import type { Mesh } from '../engine/mesh.ts'
import { type State, surface } from '../engine/fields.ts'
import * as portable from '../planet/math.ts'
import type { Inherited } from './fields.ts'
import { type Reach, marineTargets } from './transfer.ts'
import type { Valleys } from './valleys.ts'
import { Frontier } from './frontier.ts'
import { type Domain, type WindowPlan, clip, nodePosition } from './window.ts'

/** Extend only inherited marine boundary conditions to an actual receiving
 * body of water. A point fixed at z=0 can otherwise become an isolated sink
 * when relief, valley banks, littoral deposition or uplift close the shelf. */
export function keepInlets(
  m: Mesh,
  s: State,
  base: Inherited,
  b: Valleys,
  rim: Uint8Array,
  reaches: Reach[],
  stage: Float64Array,
  spacing: number,
) {
  const mouths = marineTargets(reaches)
  const report = {
    outlets: mouths.size,
    linked: 0,
    protected: 0,
    lowered: 0,
    volume: 0,
    maxCut: 0,
    resampled: 0,
  }
  if (!mouths.size) return report
  const { n, offsets, neighbors, lengths } = m
  const next = new Int32Array(n).fill(-1),
    cost = new Float64Array(n).fill(Infinity)
  const queue = new Frontier(n),
    settled = new Uint8Array(n)
  const scale = Math.max(0.012 * spacing, 1.2 * portable.pow(spacing / 10, 0.655))
  const depth = Math.min(4, Math.max(0.05, spacing * 0.0006))
  // As on the sphere, deep inherited marine basins may be entirely in frame.
  for (let i = 0; i < n; i++) {
    if (
      s.z[i] >= 0 ||
      stage[i] > 0 ||
      !((rim[i] && m.boundary[i]) || (base.parentSea[i] && base.height[i] < -1650))
    )
      continue
    cost[i] = 0
    queue.push(i, 0)
  }
  // Multi-source least-cost breaching on the metric graph. Prefer an
  // existing submerged route. Do not cross other channels, lakes, rim
  // terrain or topographic divides outside the unresolved relief band.
  while (queue.size) {
    const i = queue.pop()
    settled[i] = 1
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      if (settled[j] || b.fixed[j] || rim[j] || stage[j] > 0 || base.lakeCover[j] > 0.26 || mouths.has(j))
        continue
      const cut = Math.max(0, s.z[j] + depth)
      const land = Math.max(0, base.height[j])
      if (cut > 1.5 * scale || land > scale) continue
      const penalty = (cut * s.resistance[j] + land * 2) / scale
      const d = cost[i] + lengths[e] * (1 + 120 * penalty)
      if (cost[j] <= d) continue
      cost[j] = d
      next[j] = i
      queue.push(j, d)
    }
  }
  const held = new Uint8Array(n)
  for (const i of mouths) {
    if (s.z[i] > 0 || stage[i] > 0) continue
    let via = -1,
      best = Infinity
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      if (cost[j] + lengths[e] < best) {
        via = j
        best = cost[j] + lengths[e]
      }
    }
    if (via < 0) continue
    report.linked++
    for (let j = via; j >= 0 && !held[j]; j = next[j]) {
      held[j] = 1
      if (next[j] < 0) m.boundary[j] = 1
      if (rim[j]) break
      // Treat the selected submarine line like other inherited hydraulic
      // anchors. All other marine cells remain free to evolve.
      b.fixed[j] = b.lock[j] = 1
      report.protected++
      if (s.z[j] >= 0) {
        const cut = s.z[j] + depth
        s.bed[j] = -depth - s.sediment[j]
        report.volume += cut * m.area[j]
        report.maxCut = Math.max(report.maxCut, cut)
        report.lowered++
      }
    }
  }
  surface(s)
  return report
}
/** Retry only when a thin, already open parent estuary disappears during
 * resampling. Follow a submerged chain of parent edges, including the exact
 * rim crossing. Samples carry coordinates, never invented depth or discharge. */
export interface InletSample {
  x: number
  y: number
  rim: boolean
}
export function inletSamples(parent: Domain, win: WindowPlan, reaches: Reach[], spacing: number) {
  const { mesh: m, state: s, flow: f } = parent
  const next = new Int32Array(m.n).fill(-2),
    q: number[] = []
  for (let i = 0; i < m.n; i++)
    if (
      f.ocean[i] &&
      s.z[i] < 0 &&
      (s.z[i] < -1650 || (parent.projection && (parent.rim ?? m.boundary)[i]))
    ) {
      next[i] = -1
      q.push(i)
    }
  for (let k = 0; k < q.length; k++) {
    const i = q[k]
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      if (next[j] !== -2 || !f.ocean[j]) continue
      next[j] = i
      if (s.z[j] < 0) q.push(j)
    }
  }
  const position = (i: number): [number, number] =>
    parent.projection
      ? [m.xy[i * 2] - win.x0, m.xy[i * 2 + 1] - win.y0]
      : win.projection.toXY(nodePosition(parent, i))
  const { width, height } = win.spec
  const points: InletSample[] = []
  const snap = (x: number, w: number) => (x < 1e-6 ? 0 : x > w - 1e-6 ? w : x)
  const included = new Set<number>()
  for (const r of reaches) {
    if (!r.marine || (!r.trunk && !r.collapsedMouth)) continue
    let x = r.b.x,
      y = r.b.y
    for (let i = m.neighbors[r.edge]; i >= 0 && next[i] !== -2; i = next[i]) {
      const [u, v] = position(i)
      if (!Number.isFinite(u)) break
      const part = clip(x, y, u, v, width, height)
      if (!part) break
      const end = part[1],
        dx = (u - x) * end,
        dy = (v - y) * end
      const len = portable.hypot(dx, dy)
      const count = Math.ceil(len / (spacing * 0.28))
      for (let t = 1; t <= count; t++) {
        const a = snap(x + (dx * t) / count, width)
        const b = snap(y + (dy * t) / count, height)
        const margin = Math.min(a, width - a, b, height - b)
        if (margin < 1e-6 || margin > 0.04 * spacing) points.push({ x: a, y: b, rim: margin < 1e-6 })
      }
      if (end < 1 || included.has(i)) break
      included.add(i)
      x = u
      y = v
    }
  }
  return points
}
