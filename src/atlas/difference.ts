import { type RiverEpoch, compareRivers, change } from '../analysis/difference.ts'
import type { Frame } from './frame.ts'
import { vec, place } from '../planet/geo.ts'
import { type Reference, span } from './epochs.ts'
import { interpolateArc } from '../cartography/rivers.ts'
import { shoreline } from '../planet/interpolation.ts'

export { type Reference, events, differenceData, location, span } from './epochs.ts'
export const accent = { same: '#99c6db', before: '#ffae64', after: '#50ffe0', turn: '#ff74aa' }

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
