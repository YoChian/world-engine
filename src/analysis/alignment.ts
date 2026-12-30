import { RAD } from '../planet/geo.ts'
import type { Domain } from '../nesting/window.ts'
import { Bearings, crestAngles, orientation, type AxisVisitor } from './orientation.ts'

export type Axis = { x: number; y: number; angle: number; weight: number }

/** Unordered pairs in an annulus. Four typical spacings exclude immediately
 * connected samples on most axes. Each window is normalised separately. */
export function pairAngles(axes: Axis[], spacing: number) {
  if (!(spacing > 0 && Number.isFinite(spacing))) throw Error('无效的抽样间距')
  const span = 12 * spacing,
    lo = 16 * spacing ** 2,
    hi = span ** 2
  const bins = new Map<string, Axis[]>()
  let sum = 0,
    pairs = 0
  const counts = {
    parallel: 0,
    perpendicular: 0,
    tightParallel: 0,
    tightPerpendicular: 0,
    snapParallel: 0,
    snapPerpendicular: 0,
  }
  const unit = Math.PI / 4
  for (const a of axes) {
    if (!(a.weight > 0) || ![a.x, a.y, a.angle, a.weight].every(Number.isFinite))
      throw Error('无效的方向样本')
    const x = Math.floor(a.x / span),
      y = Math.floor(a.y / span)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const group = bins.get(x + dx + ',' + (y + dy))
        if (!group) continue
        for (const b of group) {
          const r = (a.x - b.x) ** 2 + (a.y - b.y) ** 2
          if (r < lo || r > hi) continue
          const w = a.weight * b.weight
          sum += w
          pairs++
          const q = Math.abs(Math.cos(a.angle - b.angle))
          if (q >= Math.cos(3 * RAD)) counts.parallel += w
          if (q <= Math.sin(3 * RAD)) counts.perpendicular += w
          if (q >= Math.cos(RAD)) counts.tightParallel += w
          if (q <= Math.sin(RAD)) counts.tightPerpendicular += w
          const rounded = Math.abs(Math.round(a.angle / unit) - Math.round(b.angle / unit)) % 4
          if (rounded === 0) counts.snapParallel += w
          if (rounded === 2) counts.snapPerpendicular += w
        }
      }
    const key = x + ',' + y
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key)!.push(a)
  }
  for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] /= sum || 1
  return { n: axes.length, pairs, ...counts }
}
type Result = ReturnType<typeof pairAngles>
export function pairSummary(rows: Result[]) {
  const good = rows.filter((r) => r.pairs >= 500)
  if (!good.length) return null
  const distribution = (key: keyof Result) => {
    const v = good.map((r) => r[key]).sort((a, b) => a - b)
    return {
      mean: v.reduce((x, y) => x + y, 0) / v.length,
      median: v[Math.floor(v.length / 2)],
      p90: v[Math.ceil(v.length * 0.9) - 1],
      max: v[v.length - 1],
    }
  }
  return {
    windows: good.length,
    pairs: good.reduce((s, d) => s + d.pairs, 0),
    parallel: distribution('parallel'),
    perpendicular: distribution('perpendicular'),
    tightParallel: distribution('tightParallel'),
    tightPerpendicular: distribution('tightPerpendicular'),
    snapParallel: distribution('snapParallel'),
    snapPerpendicular: distribution('snapPerpendicular'),
  }
}
export function localAxes(p: Domain) {
  if (!p.projection) throw Error('需要平面窗口')
  const { mesh: m, spacing, flow: f, state: s } = p
  const ridge: Axis[] = [],
    trough: Axis[] = [],
    river: Axis[] = []
  const collect =
    (group: Axis[], line = false): AxisVisitor =>
    (i, angle, weight) => {
      const j = line ? f.receiver[i] : i
      group.push({
        x: (m.xy[i * 2] + m.xy[j * 2]) * 0.5,
        y: (m.xy[i * 2 + 1] + m.xy[j * 2 + 1]) * 0.5,
        angle,
        weight,
      })
    }
  const { ridges, channels } = orientation(p, { ridge: collect(ridge), river: collect(river, true) })
  const land = Uint8Array.from(f.ocean, (v, i) => (!v && f.lakeFraction[i] < 0.5 ? 1 : 0))
  const valleys = crestAngles(
    m,
    Float64Array.from(s.z, (z) => -z),
    land,
    spacing,
    collect(trough),
  )
  const record = (points: Axis[], b: Bearings) => ({ pairs: pairAngles(points, spacing), bearings: b })
  return { ridge: record(ridge, ridges), trough: record(trough, valleys), river: record(river, channels) }
}
