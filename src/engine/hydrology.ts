import type { Mesh } from './mesh.ts'
import { reservoirs } from './lakes.ts'
import { gradeFlats } from './flats.ts'
import type { Routing, State } from './fields.ts'
import { planChannels, partition, channelThreshold, channelDepth } from './channels.ts'

export interface RoutingOptions {
  /** The atlas shares one numerical implementation with the CLI. */
  pow?: typeof Math.pow
  /** Resolve flats with virtual drainage gradients instead of flood insertion order. */
  gradedFlats?: boolean
  /** A shoreline pinned exactly to datum is a receiving coast, not a strait. */
  strictSea?: boolean
  /** Downhill trunk and inherited component of discharge on that trunk. */
  guide?: { to: Int32Array; carried: Float64Array }
  /** Exogenous supply at each receiving node, m³/yr. */
  inflow?: Float64Array
  /** Additional evaporation demand of open water over actual land ET, m/yr. */
  lakeDeficit?: Float64Array
  /** Prescribed water levels in inherited lakes, including throughflow paths. */
  stage?: Float64Array
  terminal?: Uint8Array
  activation?: number
  depth?: number
}

export function flowState(n: number, edges = 0) {
  return {
    // CSR aligned with mesh.neighbors. receiver is only the largest outgoing share.
    weights: new Float64Array(edges),
    primaryEdge: new Int32Array(n),
    channelEdge: new Int32Array(n),
    distance: new Float64Array(n),
    avulsed: new Uint8Array(n),
    receiver: new Int32Array(n),
    length: new Float64Array(n),
    order: new Int32Array(n),
    level: new Float64Array(n),
    discharge: new Float64Array(n),
    ocean: new Uint8Array(n),
    lakeFraction: new Float64Array(n),
    lakeDepth: new Float64Array(n),
    absorbed: new Float64Array(n),
    guided: new Float64Array(n),
    lakeLoss: 0,
    terminalLoss: 0,
    heap: new Int32Array(n),
    visited: new Uint8Array(n),
    input: 0,
    external: 0,
    activation: channelThreshold,
    depth: channelDepth,
    output: 0,
  }
}
export type Flow = ReturnType<typeof flowState>

/** Priority flood alone cannot distinguish a lagoon spilling at sea level
 * from a strait. On nested coasts propagate seawater through strictly wet
 * sites only. An adjacent zero-depth endpoint may receive a river but may
 * not convey marine connectivity to the far side of a sill. */
function marineMask(m: Mesh, z: Float64Array, f: Flow) {
  const { offsets, neighbors, boundary } = m
  const { ocean, level, heap: queue, order } = f
  ocean.fill(0)
  let tail = 0
  for (const i of order) {
    if (level[i] > 0) break
    if (boundary[i] && z[i] < 0) {
      ocean[i] = 1
      queue[tail++] = i
    }
  }
  for (let k = 0; k < tail; k++) {
    const i = queue[k]
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      if (level[j] > 0 || ocean[j]) continue
      ocean[j] = 1
      if (z[j] < 0) queue[tail++] = j
    }
  }
}

/** Priority flood from the open perimeter. The spill surface is virtual: the bed is never filled here.
 * order is downstream-first. On a flat, an earlier flood parent is always a valid receiver.
 */
export function route(
  m: Mesh,
  z: Float64Array,
  runoff: Float64Array,
  f: Flow,
  routing: Routing = 'single',
  state?: State,
  options: RoutingOptions = {},
) {
  const { n, boundary, area, offsets, neighbors, lengths } = m
  f.activation = options.activation ?? channelThreshold
  f.depth = options.depth ?? channelDepth
  const incoming = options.inflow
  const pow = options.pow ?? Math.pow
  if (!(f.activation > 0 && f.depth > 0) || (incoming && incoming.length !== n))
    throw Error('无效的汇流边界条件')
  if (f.weights.length !== neighbors.length) f.weights = new Float64Array(neighbors.length)
  const weights = f.weights
  weights.fill(0)
  f.primaryEdge.fill(-1)
  f.channelEdge.fill(-1)
  f.avulsed.fill(0)
  f.guided.fill(0)
  const { heap, receiver, length, order, level, discharge, ocean, visited } = f
  let size = 0
  const push = (i: number) => {
    let k = size++
    while (k > 0) {
      const p = (k - 1) >> 1
      if (level[heap[p]] <= level[i]) break
      heap[k] = heap[p]
      k = p
    }
    heap[k] = i
  }
  const pop = () => {
    const top = heap[0],
      last = heap[--size]
    let k = 0
    while (k * 2 + 1 < size) {
      let child = k * 2 + 1
      if (child + 1 < size && level[heap[child + 1]] < level[heap[child]]) child++
      if (level[last] <= level[heap[child]]) break
      heap[k] = heap[child]
      k = child
    }
    heap[k] = last
    return top
  }
  visited.fill(0)
  receiver.fill(-1)
  length.fill(0)
  for (let i = 0; i < n; i++)
    if (boundary[i]) {
      visited[i] = 1
      level[i] = Math.max(0, z[i], options.stage?.[i] ?? 0)
      push(i)
    }
  let count = 0
  while (size) {
    const i = pop()
    order[count++] = i
    for (let k = offsets[i]; k < offsets[i + 1]; k++) {
      const j = neighbors[k]
      if (visited[j]) continue
      visited[j] = 1
      receiver[j] = i
      length[j] = lengths[k]
      level[j] = Math.max(z[j], level[i], options.stage?.[j] ?? 0)
      push(j)
    }
  }
  if (count !== n) throw Error('网格与开边界不连通')
  if (options.strictSea) marineMask(m, z, f)
  f.input = 0
  f.external = 0
  for (let i = 0; i < n; i++) {
    const extra = incoming ? incoming[i] : 0
    if (!(extra >= 0 && Number.isFinite(extra))) throw Error('来水必须是有限非负值')
    f.external += extra
    // Only below-datum sites connected to open sea are marine.
    if (!options.strictSea) ocean[i] = Number(level[i] <= 0)
    if (ocean[i] || boundary[i]) {
      receiver[i] = -1
      length[i] = 0
      discharge[i] = extra
      f.input += extra
      continue
    }
    discharge[i] = runoff[i] * area[i] + extra
    f.input += discharge[i]
    let best = 0,
      edge = -1
    for (let k = offsets[i]; k < offsets[i + 1]; k++) {
      const j = neighbors[k]
      const slope = (level[i] - level[j]) / lengths[k]
      if (slope > best || (best === 0 && j === receiver[i])) {
        best = Math.max(best, slope)
        edge = k
      }
    }
    if (edge < 0) throw Error('陆地节点缺少下游邻点')
    if (routing === 'single' || best === 0) {
      // Initial flood tree. Optional flat grading below resolves equal-height ties.
      weights[edge] = 1
    } else {
      // Qin-style adaptive exponent with goSPL's drop^p / distance on irregular edges.
      const exponent = 1.1 + 5 * Math.min(best, 1)
      let sum = 0
      for (let k = offsets[i]; k < offsets[i + 1]; k++) {
        const drop = level[i] - level[neighbors[k]]
        if (drop <= 0) continue
        const raw = pow(drop, exponent) / lengths[k]
        weights[k] = raw
        sum += raw
        if (raw > weights[edge] || (raw === weights[edge] && neighbors[k] < neighbors[edge])) edge = k
      }
      for (let k = offsets[i]; k < offsets[i + 1]; k++) weights[k] /= sum
    }
    receiver[i] = neighbors[edge]
    length[i] = lengths[edge]
    f.primaryEdge[i] = edge
  }
  if (options.gradedFlats) gradeFlats(m, z, f, routing !== 'single')
  if (routing === 'channels') {
    if (!state) throw Error('河道模式需要历史状态')
    planChannels(m, state, f, options.guide)
  }
  f.output = 0
  f.lakeLoss = 0
  f.terminalLoss = 0
  f.lakeDepth.fill(0)
  f.lakeFraction.fill(0)
  if (options.stage)
    for (let i = 0; i < n; i++)
      if (options.stage[i] > 0 && options.stage[i] > z[i] && !ocean[i]) {
        f.lakeDepth[i] = options.stage[i] - z[i]
        f.lakeFraction[i] = 1
      }
  f.absorbed.fill(0)
  const solve = options.lakeDeficit ? reservoirs(m, f, z, options.lakeDeficit) : undefined
  for (let p = n - 1; p >= 0; p--) {
    const i = order[p]
    if (solve && level[i] > z[i] && !ocean[i]) solve(i)
    if (receiver[i] < 0 && options.terminal?.[i]) {
      // The parent solution already closes this basin. Transfer the flux to
      // that unresolved lake budget rather than inventing a new outlet.
      f.terminalLoss += discharge[i]
      f.lakeLoss += discharge[i]
      f.absorbed[i] = discharge[i]
      discharge[i] = 0
    } else if (receiver[i] < 0) f.output += discharge[i]
    else {
      if (routing === 'channels') partition(m, f, i)
      for (let k = offsets[i]; k < offsets[i + 1]; k++) {
        if (weights[k]) discharge[neighbors[k]] += discharge[i] * weights[k]
      }
    }
  }
}
