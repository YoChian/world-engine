import { YEAR } from '../engine/fields.ts'
import type { Mesh } from '../engine/mesh.ts'
import type { Flow } from '../engine/hydrology.ts'
import { place } from '../planet/geo.ts'
import { type Domain } from '../nesting/window.ts'
import { onshore, segmentEnds } from '../cartography/rivers.ts'

/** Focus near the modelled shoreline, not at the upstream end of the last edge.
 * In an inset, prefer a mouth away from the window boundary. */
export function mouth(p: Domain) {
  const { mesh: m, flow: f } = p
  let out = null,
    best = 0
  // Match the traversal order and edge flux in rivers() without allocating
  // the complete network just to locate one coastline crossing per frame.
  for (let k = m.n - 1; k >= 0; k--) {
    const i = f.order[k],
      j = f.receiver[i]
    if (j < 0 || !f.ocean[j] || f.discharge[i] <= 0) continue
    let score = (f.weights[f.primaryEdge[i]] * f.discharge[i]) / YEAR
    if (p.projection) {
      const x = m.xy[2 * i] / m.width,
        y = m.xy[2 * i + 1] / m.height
      score *= Math.min(1, Math.min(x, 1 - x, y, 1 - y) / 0.09)
    }
    if (score > best) {
      const t = onshore(p, i, j)
      if (!(t > 0)) continue
      best = score
      out = place(segmentEnds(p, { i, j, t })[1])
    }
  }
  return out
}

/** Fixed Eulerian sample of low, initially dry coastal cells, metric distance.
 * Keep this set even if their elevation, flow or ocean connectivity changes. */
export function lowlands(m: Mesh, z: ArrayLike<number>, f: Flow, radius: number, ceiling: number) {
  if (!(radius > 0 && ceiling > 0) || 'xyz' in m) throw Error('需要局部网格和正的沿海采样范围')
  const bins = new Map<number, number[]>(),
    stride = 3 + Math.ceil(m.width / radius)
  const { xy, n } = m
  const key = (i: number) => Math.floor(xy[2 * i] / radius) + stride * Math.floor(xy[2 * i + 1] / radius)
  for (let i = 0; i < n; i++)
    if (f.ocean[i]) {
      const k = key(i)
      if (!bins.has(k)) bins.set(k, [])
      bins.get(k)!.push(i)
    }
  const near = [-stride - 1, -stride, 1 - stride, -1, 0, 1, stride - 1, stride, stride + 1]
  const sites: number[] = []
  for (let i = 0; i < n; i++) {
    if (m.boundary[i] || f.ocean[i] || z[i] <= 0 || z[i] > ceiling || f.lakeFraction[i] > 0.5) continue
    if (
      near.some((d) =>
        bins
          .get(key(i) + d)
          ?.some(
            (j) => (xy[2 * i] - xy[2 * j]) ** 2 + (xy[2 * i + 1] - xy[2 * j + 1]) ** 2 <= radius ** 2,
          ),
      )
    )
      sites.push(i)
  }
  return sites
}

export function tally() {
  return {
    active: 0,
    ended: 0,
    repeated: 0,
    switched: 0,
    aggradation: 0,
    closed: 0,
    flat: 0,
    guided: 0,
    guidedSwitch: 0,
    discoverable: 0,
    returning: 0,
    far: 0,
    marine: 0,
    newMouth: 0,
    visible: 0,
    dropped: 0,
    thresholdOnly: 0,
  }
}
/** Compare successive states on one fixed mesh. The counting unit is one
 * primary branch at one step. A switch is not necessarily an avulsion. */
export class CoastSurvey {
  result = tally()
  prior: Int32Array
  before: Int32Array
  outlets: Int32Array
  priorOutlet: Int32Array
  sea: Uint8Array
  previous: Uint8Array
  sites: number[]
  threshold: number
  constructor(m: Mesh, sites: number[], gate: number) {
    this.sites = sites
    this.threshold = gate * YEAR
    this.prior = new Int32Array(m.n).fill(-1)
    this.before = this.prior.slice()
    this.outlets = this.prior.slice()
    this.priorOutlet = this.prior.slice()
    this.previous = new Uint8Array(m.neighbors.length)
    this.sea = new Uint8Array(m.n)
  }
  observe(m: Mesh, z: ArrayLike<number>, f: Flow) {
    const s = this.result,
      { neighbors, xy } = m
    const limit = this.threshold
    for (let k = 0; k < m.n; k++) {
      const i = f.order[k],
        j = f.receiver[i]
      this.outlets[i] = j < 0 || f.discharge[i] <= 0 ? i : this.outlets[j]
    }
    const dist = (a: number, b: number) =>
      Math.hypot(xy[2 * a] - xy[2 * b], xy[2 * a + 1] - xy[2 * b + 1])
    const spacing = Math.sqrt((m.width * m.height) / m.n)
    for (const i of this.sites) {
      const j = f.receiver[i],
        e = f.primaryEdge[i]
      const next = j >= 0 && f.lakeFraction[i] <= 0.5 && f.discharge[i] * f.weights[e] >= limit ? j : -1
      const a = this.prior[i],
        b = this.before[i],
        out = this.outlets[i],
        old = this.priorOutlet[i]
      if (a >= 0) {
        s.active++
        if (next < 0) s.ended++
        else {
          s.repeated++
          if (f.guided[i]) s.guided++
          if (b >= 0 && a !== b) {
            s.discoverable++
            if (b === next) s.returning++
          }
          const shift = dist(old, out)
          if (this.sea[i] && f.ocean[out]) {
            s.marine++
            if (shift > 3 * spacing) s.newMouth++
          }
          if (a !== next) {
            s.switched++
            if (shift > 3 * spacing) s.far++
            if (f.guided[i]) s.guidedSwitch++
            if (f.avulsed[i]) s.aggradation++
            else if (f.level[i] !== z[i] || f.level[i] === f.level[a]) s.flat++
            else if (f.level[i] < f.level[a]) s.closed++
          }
        }
      }
      this.before[i] = a
      this.prior[i] = next
      this.priorOutlet[i] = out
      this.sea[i] = f.ocean[out]
      for (let edge = m.offsets[i]; edge < m.offsets[i + 1]; edge++) {
        const show = f.weights[edge] * f.discharge[i] >= limit && j >= 0 && f.lakeFraction[i] <= 0.5
        if (this.previous[edge]) {
          s.visible++
          if (!show) {
            s.dropped++
            if (j === neighbors[edge] && j >= 0 && f.lakeFraction[i] <= 0.5) s.thresholdOnly++
          }
        }
        this.previous[edge] = Number(show)
      }
    }
  }
}
