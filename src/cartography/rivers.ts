import { YEAR } from '../engine/fields.ts'
import { type Domain, nodePosition } from '../nesting/window.ts'
import { gates } from '../nesting/transfer.ts'
import { type Vec, place, unit, plus, scale, arc } from '../planet/geo.ts'
import { shoreline } from '../planet/interpolation.ts'
import { section, supported } from '../nesting/section.ts'

export { section }
export interface Segment {
  i: number
  j: number
  edge: number
  q: number
  rank: number
  primary: boolean
  /** A rendered branch upstream already flows into this node. */
  linked?: boolean
  /** Fraction of the last edge onshore. */
  t: number
}

export function onshore(domain: Domain, i: number, j: number) {
  const { state: s, flow: f } = domain
  if (!f.ocean[j] || s.z[j] >= 0) return 1
  return domain.projection ? f.level[i] / (f.level[i] - s.z[j]) : shoreline(f.level[i], s.z[j])
}

export function rivers(domain: Domain, cutoff = gates[domain.level ?? 0]) {
  if (!(cutoff > 0 && Number.isFinite(cutoff))) throw Error('河道门槛需要为正')
  const { mesh: m, flow: f } = domain
  const rank = new Uint8Array(m.n),
    prior = new Uint8Array(m.n),
    lines: Segment[] = []
  const downstream = new Uint8Array(m.n)
  for (let k = m.n - 1; k >= 0; k--) {
    const i = f.order[k]
    if (f.receiver[i] < 0 || (!downstream[i] && f.discharge[i] < cutoff * YEAR)) continue
    const order = Math.max(1, rank[i])
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const q = (f.weights[e] * f.discharge[i]) / YEAR
      const j = m.neighbors[e],
        primary = f.primaryEdge[i] === e
      // Keep a mapped branch continuous to its outlet or evaporating basin.
      // The primary flow can briefly drop below the extraction threshold at a split.
      if (q <= 0 || (q < cutoff && !(primary && downstream[i]))) continue
      downstream[j] = 1
      if (primary) {
        if (order > prior[j]) rank[j] = prior[j] = order
        else if (order === prior[j]) rank[j] = order + 1
      }
      const t = onshore(domain, i, j)
      if (t > 0)
        lines.push({
          i,
          j,
          edge: e,
          q,
          primary,
          t,
          rank: primary ? order : 0,
          linked: !!downstream[i] && primary,
        })
    }
  }
  return lines
}
export function interpolateArc(a: Vec, b: Vec, t: number) {
  return unit(plus(scale(a, 1 - t), scale(b, t)))
}
export function segmentEnds(p: Domain, seg: Pick<Segment, 'i' | 'j' | 't'>): [Vec, Vec] {
  const { i, j, t } = seg,
    m = p.mesh
  const a = nodePosition(p, i)
  if (t >= 1) return [a, nodePosition(p, j)]
  if (!p.projection) return [a, interpolateArc(a, nodePosition(p, j), t)]
  return [
    a,
    p.projection.fromXY(
      m.xy[2 * i] * (1 - t) + m.xy[2 * j] * t,
      m.xy[2 * i + 1] * (1 - t) + m.xy[2 * j + 1] * t,
    ),
  ]
}

const round = (v: number) => Math.round(v * 1e8) / 1e8
export function geoLine(a: Vec, b: Vec) {
  const A = place(a),
    B = place(b)
  const p = [round(A.lon), round(A.lat)],
    q = [round(B.lon), round(B.lat)]
  if (Math.abs(A.lon - B.lon) <= 180) return { type: 'LineString', coordinates: [p, q] }
  // The negative x half of y=0 is the antimeridian. Split at the exact
  // great-circle intersection so no mapping tool draws a chord across the map.
  const t = a[1] / (a[1] - b[1])
  const y = round(place(interpolateArc(a, b, Number.isFinite(t) ? t : 0.5)).lat)
  const x = A.lon >= 0 ? 180 : -180
  if (p[0] === x) return { type: 'LineString', coordinates: [[-x, y], q] }
  if (q[0] === -x) return { type: 'LineString', coordinates: [p, [x, y]] }
  return {
    type: 'MultiLineString',
    coordinates: [
      [p, [x, y]],
      [[-x, y], q],
    ],
  }
}
export function riverCollection(p: Domain, cutoff = gates[p.level ?? 0]) {
  const m = p.mesh
  return {
    type: 'FeatureCollection',
    name: 'World Engine',
    cutoff_m3_s: cutoff,
    syntheticSphere: true,
    features: rivers(p, cutoff).map((s) => {
      const [a, b] = segmentEnds(p, s),
        { i, j, q } = s,
        { width, depth } = section(q)
      return {
        type: 'Feature',
        id: s.edge,
        geometry: geoLine(a, b),
        properties: {
          from: i,
          to: j,
          primary: s.primary,
          discharge_m3_s: q,
          strahler: s.rank || null,
          continuation: q < cutoff,
          length_m: p.projection ? s.t * m.lengths[s.edge] : (arc(a, b) * m.width) / (2 * Math.PI),
          width_estimate_m: width,
          geometry_extrapolated: !supported(q),
          depth_estimate_m: depth,
          from_m: p.state.z[i],
          to_m: p.flow.ocean[j] ? 0 : p.state.z[j],
          inherited: p.flow.guided[i] > 0 && s.primary,
          lake: p.flow.lakeFraction[i] > 0.5,
          marine_outlet: !!p.flow.ocean[j],
        },
      }
    }),
  }
}
