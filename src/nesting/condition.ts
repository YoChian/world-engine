import * as portable from '../planet/math.ts'
import { type State, surface } from '../engine/fields.ts'
import { type Flow, route } from '../engine/hydrology.ts'
import type { Mesh } from '../engine/mesh.ts'
import type { Inherited } from './fields.ts'
import { Frontier } from './frontier.ts'
import type { Valleys } from './valleys.ts'
import type { Reach } from './transfer.ts'
import { keepInlets } from './inlets.ts'

/** Only during initial synthesis. Resolve pits invented by sub-grid detail with
 * short low-cost cuts. Use a graded floor in residual bowls, preserving inherited
 * lake depressions, ocean, all trunk anchors and the original perimeter. */
export function condition(
  m: Mesh,
  s: State,
  f: Flow,
  base: Inherited,
  b: Valleys,
  spacing: number,
  rim: Uint8Array,
  reaches: Reach[],
) {
  const { n, offsets, neighbors, lengths } = m
  const stage = new Float64Array(n),
    wet = new Uint8Array(n)
  const { z } = s
  for (let i = 0; i < n; i++) {
    const head = base.height[i] + base.parentLake[i]
    if (b.submerged[i]) {
      stage[i] = Math.max(0, b.reference[i])
      wet[i] = 1
      continue
    }
    if (
      base.lakeCover[i] > 0.48 &&
      base.parentLake[i] > 0.001 &&
      head > z[i] &&
      b.to[i] < 0 &&
      !b.inflow[i]
    ) {
      // The inherited stage is a hydraulic constraint, not a terminal outlet.
      stage[i] = Math.max(0.0001, head)
      wet[i] = 1
    }
  }
  const sea = keepInlets(m, s, base, b, rim, reaches, stage, spacing)
  const solve = () => route(m, z, s.runoff, f, 'single', s, { stage, strictSea: true })
  solve()
  const pits: number[] = []
  const keep = (i: number) => b.fixed[i] || wet[i] || f.ocean[i] || base.lakeCover[i] > 0.26
  for (let i = 0; i < n; i++) {
    if (keep(i) || f.level[i] <= z[i] + 0.001 || z[i] < 0) continue
    let minimum = true
    for (let e = offsets[i]; e < offsets[i + 1]; e++)
      if (z[neighbors[e]] < z[i]) {
        minimum = false
        break
      }
    if (minimum) pits.push(i)
  }
  const queue = new Frontier(n),
    previous = new Int32Array(n),
    seen = new Uint32Array(n)
  const distance = new Float64Array(n),
    cost = new Float64Array(n)
  let breached = 0,
    raised = 0,
    cutVolume = 0,
    fillVolume = 0
  pits.sort((a, b) => z[a] - z[b])
  const set = (i: number, h: number) => {
    if (h > z[i]) fillVolume += (h - z[i]) * m.area[i]
    else cutVolume += (z[i] - h) * m.area[i]
    z[i] = h
    s.bed[i] = h - s.sediment[i]
  }
  for (let k = 0; k < pits.length; k++) {
    const i = pits[k],
      depth = f.level[i] - z[i]
    if (depth < 0.001) continue
    // Search for a downhill exit within twelve typical spacings. The cost
    // combines cut volume, material resistance and extra path length.
    const head = z[i] + 0.16 * depth,
      grade = Math.min(0.00032, depth / (32 * spacing))
    const limit = 12 * spacing
    queue.clear()
    queue.push(i, 0)
    seen[i] = k + 1
    cost[i] = distance[i] = 0
    let end = -1
    while (queue.size) {
      const u = queue.pop()
      if (u !== i && f.level[u] < head - grade * distance[u]) {
        end = u
        break
      }
      for (let e = offsets[u]; e < offsets[u + 1]; e++) {
        const v = neighbors[e],
          d = distance[u] + lengths[e]
        if (d > limit) continue
        const h = head - d * grade
        if (keep(v) && f.level[v] >= h) continue
        const cut = Math.max(0, z[v] - h)
        if (cut > 1.55 * depth + spacing * 0.00035) continue
        const value = cost[u] + lengths[e] * (cut * s.resistance[v] + depth * 0.034)
        if (seen[v] === k + 1 && cost[v] <= value) continue
        seen[v] = k + 1
        cost[v] = value
        previous[v] = u
        distance[v] = d
        queue.push(v, value)
      }
    }
    if (end === -1) continue
    breached++
    for (let j = previous[end]; j !== i; j = previous[j]) {
      const h = head - grade * distance[j]
      if (z[j] > h) set(j, h)
    }
  }
  if (breached) solve()
  for (const i of f.order) {
    if (keep(i) || f.level[i] <= z[i] || f.receiver[i] < 0) continue
    // Keep genuine deep closed basins. The height budget scales with the
    // unresolved band rather than imposing the same metre threshold at all levels.
    const maxRise = 1.6 * portable.pow(spacing / 10, 0.655) * (1 + base.exposure[i])
    if (f.level[i] - base.height[i] > maxRise) continue
    const parent = f.receiver[i]
    const eps = f.length[i] * 0.000038
    set(i, Math.max(f.level[i], z[parent]) + eps)
    raised++
  }
  surface(s)
  return { stage, sea, pits: pits.length, breached, raised, cutVolume, fillVolume }
}
