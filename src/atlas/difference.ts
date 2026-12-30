import { type RiverEpoch, compareRivers, change } from '../analysis/difference.ts'
import type { Recipe } from './recipe.ts'
import type { Frame } from './frame.ts'
import { EARTH, arc, vec, place, windowProjection } from '../planet/geo.ts'
import { interpolateArc } from '../cartography/rivers.ts'
import { shoreline } from '../planet/interpolation.ts'

export type Reference = { recipe: Recipe; epoch: RiverEpoch }
export const accent = { same: '#99c6db', before: '#ffae64', after: '#50ffe0', turn: '#ff74aa' }
export function location(f: Frame, i: number) {
  if (f.xyz) return place(vec(f.xyz, i))
  const e = f.extent!
  return place(
    windowProjection(e).fromXY(f.positions[2 * i] * e.width, f.positions[2 * i + 1] * e.height),
  )
}
export function span(f: Frame, i: number, j: number) {
  if (f.xyz) return EARTH * arc(vec(f.xyz, i), vec(f.xyz, j))
  const e = f.extent!,
    p = f.positions
  return Math.hypot((p[i * 2] - p[j * 2]) * e.width, (p[i * 2 + 1] - p[j * 2 + 1]) * e.height)
}
// The former reach can terminate at a shoreline which has since moved.
function oldSegment(coords: number[], f: Frame, a: RiverEpoch, i: number) {
  const j = a.receiver[i],
    p = f.positions,
    x = p[2 * i],
    y = p[2 * i + 1],
    u = p[2 * j],
    v = p[2 * j + 1]
  coords.push(x, y)
  if (!a.ocean[j] || a.z[j] >= 0) {
    coords.push(u, v)
    return
  }
  if (f.xyz) {
    const t = shoreline(a.head[i], a.z[j])
    const b = place(interpolateArc(vec(f.xyz, i), vec(f.xyz, j), t))
    coords.push(0.5 + b.lon / 360, 0.5 - b.lat / 180)
  } else {
    const t = a.head[i] / (a.head[i] - a.z[j])
    coords.push(x + (u - x) * t, y + (v - y) * t)
  }
}
export function changes(f: Frame, reference: Reference) {
  const r = f.rivers,
    a = reference.epoch,
    b = f.epoch
  const result = compareRivers(a, b, r.gate, f.spacing, (i, j) => span(f, i, j))
  const same: number[] = [],
    before: number[] = [],
    after: number[] = [],
    turns: number[] = []
  for (let i = 0; i < result.flags.length; i++) {
    const flag = result.flags[i]
    if (flag & (change.turned | change.disappeared)) oldSegment(before, f, a, i)
    if (flag & change.turned) turns.push(f.positions[2 * i], f.positions[2 * i + 1])
  }
  for (let k = 0; k < r.source.length; k++) {
    const i = r.source[k]
    if (!(r.flags[k] & 1) || b.flooded[i] || b.branch[i] < r.gate) continue
    const group = result.flags[i] & (change.turned | change.appeared) ? after : same
    group.push(r.points[4 * k], r.points[4 * k + 1], r.points[4 * k + 2], r.points[4 * k + 3])
  }
  return {
    ...result,
    reference,
    same: Float32Array.from(same),
    beforeLine: Float32Array.from(before),
    afterLine: Float32Array.from(after),
    turns: Float32Array.from(turns),
  }
}
export type Difference = ReturnType<typeof changes>

export function events(f: Frame, d: Difference) {
  const a = d.reference.epoch,
    b = f.epoch
  const nodes = []
  for (let i = 0; i < d.flags.length; i++) if (d.flags[i]) nodes.push(i)
  return nodes.sort(
    (i, j) => Math.max(a.branch[j], b.branch[j]) - Math.max(a.branch[i], b.branch[i]) || i - j,
  )
}
export function differenceData(f: Frame, d: Difference) {
  const a = d.reference.epoch,
    b = f.epoch
  const end = (e: RiverEpoch, i: number) => ({
    receiver: e.receiver[i],
    outlet: e.outlet[i],
    primary_m3_s: e.branch[i],
    ocean: !!e.ocean[i],
    lake_over_half: !!e.flooded[i],
    surface_m: e.z[i],
    routing_head_m: e.head[i],
  })
  return {
    format: 'world-engine-river-comparison',
    version: 1,
    reference: d.reference.recipe,
    current: f.recipe,
    primary_gate_m3_s: d.gate,
    outlet_shift_over_m: 3 * f.spacing,
    head_tie_under_m: 0.01,
    counts: d.counts,
    changes: events(f, d).map((i) => {
      const flag = d.flags[i],
        j = a.receiver[i],
        k = b.receiver[i]
      return {
        node: i,
        ...location(f, i),
        before: end(a, i),
        after: end(b, i),
        state:
          flag & change.turned
            ? 'turn'
            : flag & change.appeared
              ? 'appeared'
              : flag & change.disappeared
                ? 'disappeared'
                : 'unchanged',
        threshold_only: !!(flag & change.threshold),
        outlet_moved: !!(flag & change.moved),
        outlet_distance_m:
          a.outlet[i] >= 0 && b.outlet[i] >= 0 ? span(f, a.outlet[i], b.outlet[i]) : null,
        receiver_head_difference_m: j >= 0 && k >= 0 ? Math.abs(b.head[j] - b.head[k]) : null,
      }
    }),
  }
}
