import type { Domain } from '../nesting/window.ts'
import { YEAR } from '../engine/fields.ts'

/** Fields needed for an Eulerian comparison on a fixed mesh. Preserve double
 * precision: rounded UI values can obscure small differences on a spill flat. */
export function riverEpoch(p: Domain) {
  const { mesh: m, state: s, flow: f } = p
  const branch = new Float64Array(m.n)
  const outlet = new Int32Array(m.n).fill(-1)
  const flooded = new Uint8Array(m.n)
  for (const i of f.order) {
    const j = f.receiver[i]
    if (f.ocean[i]) outlet[i] = i
    if (j >= 0 && f.discharge[i] > 0) {
      outlet[i] = outlet[j]
      branch[i] = (f.discharge[i] * f.weights[f.primaryEdge[i]]) / YEAR
    }
    flooded[i] = +(f.lakeFraction[i] > 0.5)
  }
  return {
    step: s.step,
    branch,
    outlet,
    flooded,
    receiver: f.receiver.slice(),
    ocean: f.ocean.slice(),
    head: f.level.slice(),
    z: s.z.slice(),
  }
}
export type RiverEpoch = ReturnType<typeof riverEpoch>

export const change = {
  appeared: 1,
  disappeared: 2,
  turned: 4,
  threshold: 8,
  moved: 16,
  close: 32,
  wet: 64,
} as const

/** Same counting convention as CoastSurvey, extended to an arbitrary pair
 * of dates. The caller supplies distances on the common mesh in metres. */
export function compareRivers(
  a: RiverEpoch,
  b: RiverEpoch,
  gate: number,
  spacing: number,
  distance: (i: number, j: number) => number,
) {
  if (a.z.length !== b.z.length || !(gate > 0 && spacing > 0 && Number.isFinite(gate + spacing)))
    throw Error('对比网格或河道门槛无效')
  const flags = new Uint8Array(a.z.length)
  const counts = {
    before: 0,
    after: 0,
    both: 0,
    turned: 0,
    appeared: 0,
    disappeared: 0,
    below: 0,
    above: 0,
    submerged: 0,
    marine: 0,
    moved: 0,
    nearTie: 0,
    wet: 0,
    turnSameOutlet: 0,
    turnBothMarine: 0,
  }
  for (let i = 0; i < flags.length; i++) {
    const j = a.receiver[i],
      k = b.receiver[i]
    const v = j >= 0 && !a.flooded[i] && a.branch[i] >= gate
    const w = k >= 0 && !b.flooded[i] && b.branch[i] >= gate
    if (v) counts.before++
    if (w) counts.after++
    if (v && w) {
      counts.both++
      if (j !== k) {
        flags[i] |= change.turned
        counts.turned++
        if (Math.abs(b.head[j] - b.head[k]) < 0.01) {
          flags[i] |= change.close
          counts.nearTie++
        }
        if (a.head[i] > a.z[i] || b.head[i] > b.z[i]) {
          flags[i] |= change.wet
          counts.wet++
        }
      }
      const x = a.outlet[i],
        y = b.outlet[i]
      if (x >= 0 && y >= 0) {
        counts.marine++
        if (j !== k) {
          counts.turnBothMarine++
          if (x === y) counts.turnSameOutlet++
        }
        if (x !== y && distance(x, y) > 3 * spacing) {
          flags[i] |= change.moved
          counts.moved++
        }
      }
    } else if (v) {
      flags[i] = change.disappeared
      counts.disappeared++
      if (b.flooded[i] || b.ocean[i]) counts.submerged++
      else if (j === k) {
        flags[i] |= change.threshold
        counts.below++
      }
    } else if (w) {
      flags[i] = change.appeared
      counts.appeared++
      if (!a.flooded[i] && j === k) {
        flags[i] |= change.threshold
        counts.above++
      }
    }
  }
  return { before: a.step, after: b.step, gate, spacing, counts, flags }
}
export type RiverChanges = ReturnType<typeof compareRivers>
