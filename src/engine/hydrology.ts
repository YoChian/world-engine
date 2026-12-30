import type { Mesh } from './mesh.ts'
import type { Routing, State } from './fields.ts'
import { planChannels, partition } from './channels.ts'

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
    heap: new Int32Array(n),
    visited: new Uint8Array(n),
    input: 0,
    output: 0,
  }
}
export type Flow = ReturnType<typeof flowState>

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
) {
  const { n, boundary, area, offsets, neighbors, lengths } = m
  if (f.weights.length !== neighbors.length) f.weights = new Float64Array(neighbors.length)
  const weights = f.weights
  weights.fill(0)
  f.primaryEdge.fill(-1)
  f.channelEdge.fill(-1)
  f.avulsed.fill(0)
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
      level[i] = Math.max(0, z[i])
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
      level[j] = Math.max(z[j], level[i])
      push(j)
    }
  }
  if (count !== n) throw Error('网格与开边界不连通')
  f.input = 0
  for (let i = 0; i < n; i++) {
    // Only below-datum sites connected to open sea are marine.
    ocean[i] = Number(level[i] <= 0)
    if (ocean[i] || boundary[i]) {
      receiver[i] = -1
      length[i] = 0
      discharge[i] = 0
      continue
    }
    discharge[i] = runoff[i] * area[i]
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
      // Preserve the flood tree on an exactly flat spill surface, even in multi-flow mode.
      weights[edge] = 1
    } else {
      // Qin-style adaptive exponent with goSPL's drop^p / distance on irregular edges.
      const exponent = 1.1 + 5 * Math.min(best, 1)
      let sum = 0
      for (let k = offsets[i]; k < offsets[i + 1]; k++) {
        const drop = level[i] - level[neighbors[k]]
        if (drop <= 0) continue
        const raw = drop ** exponent / lengths[k]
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
  if (routing === 'channels') {
    if (!state) throw Error('河道模式需要历史状态')
    planChannels(m, state, f)
  }
  f.output = 0
  for (let p = n - 1; p >= 0; p--) {
    const i = order[p]
    if (receiver[i] < 0) f.output += discharge[i]
    else {
      if (routing === 'channels') partition(m, f, i)
      for (let k = offsets[i]; k < offsets[i + 1]; k++) {
        if (weights[k]) discharge[neighbors[k]] += discharge[i] * weights[k]
      }
    }
  }
}
