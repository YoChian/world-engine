import { YEAR } from '../engine/fields.ts'
import { type Domain, nodePosition } from '../nesting/window.ts'
import { type Place, arc, place } from '../planet/geo.ts'
import type { Sphere } from '../planet/sphere.ts'
import { shoreline } from '../planet/interpolation.ts'
import { interpolateArc } from '../cartography/rivers.ts'

/** Dependence on a single gauge. Fractional upstream area follows ALL paths.
 * Delivery also apportions losses in the current, already solved flow state.
 * Water volumes below use m³/yr. No new flow or topography is computed here. */
export function upstream(p: Domain, gauge: number) {
  const { mesh: m, flow: f, state: s, waterInput } = p
  if (!Number.isInteger(gauge) || gauge < 0 || gauge >= m.n) throw Error('汇水节点不存在')
  const fraction = new Float64Array(m.n),
    delivery = new Float64Array(m.n)
  let area = 0,
    local = 0,
    external = 0,
    potential = 0,
    contributors = 0
  for (const i of f.order) {
    let share = 0,
      pass = 0
    if (i === gauge) share = pass = 1
    else
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
        const w = f.weights[e]
        if (!w) continue
        const j = m.neighbors[e]
        share += w * fraction[j]
        pass += w * delivery[j]
      }
    if (!share) continue
    if (f.absorbed[i]) pass *= f.discharge[i] / (f.discharge[i] + f.absorbed[i])
    fraction[i] = share
    delivery[i] = pass
    const contributing = !m.boundary[i] && !f.ocean[i]
    const cell = contributing ? m.area[i] : 0
    const input = waterInput?.[i] ?? 0
    if (contributing) contributors++
    area += share * cell
    local += pass * cell * s.runoff[i]
    external += pass * input
    potential += share * (cell * s.runoff[i] + input)
  }
  const measured = f.discharge[gauge]
  const residual = local + external - measured
  if (Math.abs(residual) > Math.max(1, measured) * 1e-8) throw Error('上游来水与节点流量不吻合')
  return {
    gauge,
    fraction,
    delivery,
    contributors,
    area,
    local,
    external,
    measured,
    residual,
    absorbed: Math.max(0, potential - measured),
  }
}

export type Station = Place & {
  node: number
  distance: number
  surface: number
  terrain: number
  flux: number
  branch: number
  tidal: boolean
}
export type Destination = 'sea' | 'border' | 'terminal' | 'dry'
/** A *representative* path for the long profile. At each junction follow
 * the largest inflowing branch upstream and the actual receiver downstream.
 * Unlike area and discharge accounting, this deliberately shows one line. */
export function profile(p: Domain, gauge: number) {
  const { mesh: m, flow: f, state: s } = p
  if (!Number.isInteger(gauge) || gauge < 0 || gauge >= m.n) throw Error('剖面节点不存在')
  const bed = p.channel?.bed ?? s.z
  const from = new Int32Array(m.n).fill(-1),
    by = new Int32Array(m.n).fill(-1)
  const load = new Float64Array(m.n)
  for (let i = 0; i < m.n; i++)
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const q = f.weights[e] * f.discharge[i],
        j = m.neighbors[e]
      if (q > load[j]) {
        load[j] = q
        from[j] = i
        by[j] = e
      }
    }
  const ids = [gauge]
  for (let i = from[gauge]; i >= 0; i = from[i]) {
    ids.push(i)
    if (ids.length > m.n) throw Error('上游追踪出现循环')
  }
  ids.reverse()
  const selected = ids.length - 1
  for (let i = gauge; f.receiver[i] >= 0 && f.discharge[i] > 0; i = f.receiver[i]) {
    ids.push(f.receiver[i])
    if (ids.length > m.n) throw Error('下游追踪出现循环')
  }
  const last = ids.at(-1)!
  const destination: Destination = f.ocean[last]
    ? 'sea'
    : f.absorbed[last] && f.discharge[last] === 0
      ? 'terminal'
      : m.boundary[last]
        ? 'border'
        : 'dry'
  const stations: Station[] = []
  const points = new Float32Array(Math.max(0, ids.length - 1) * 4)
  let distance = 0
  for (let k = 0; k < ids.length; k++) {
    const i = ids[k],
      j = ids[k + 1],
      has = k < ids.length - 1
    const edge = !has ? -1 : k < selected ? by[j] : f.primaryEdge[i]
    let at = place(nodePosition(p, i))
    const tidal = k > 0 && !!f.ocean[i]
    if (tidal) {
      const a = ids[k - 1],
        e = k <= selected ? by[i] : f.primaryEdge[a]
      const h = f.level[a],
        z = s.z[i]
      const t = z < 0 ? (p.projection ? h / (h - z) : shoreline(h, z)) : 1
      let u: number, v: number
      if (p.projection) {
        const x = m.xy[a * 2] + t * (m.xy[i * 2] - m.xy[a * 2]),
          y = m.xy[a * 2 + 1] + t * (m.xy[i * 2 + 1] - m.xy[a * 2 + 1])
        u = x / m.width
        v = y / m.height
        at = place(p.projection.fromXY(x, y))
        distance -= (1 - t) * m.lengths[e]
      } else {
        const start = nodePosition(p, a),
          where = interpolateArc(start, nodePosition(p, i), t)
        at = place(where)
        u = 0.5 + at.lon / 360
        v = 0.5 - at.lat / 180
        distance += arc(start, where) * (m as Sphere).radius - m.lengths[e]
      }
      points[k * 4 - 2] = u
      points[k * 4 - 1] = v
    }
    const q = f.discharge[i] / YEAR
    const branch = has ? q * f.weights[edge] : 0
    stations.push({
      ...at,
      node: i,
      distance,
      surface: tidal ? 0 : s.z[i],
      terrain: tidal ? 0 : bed[i],
      flux: tidal && k > selected ? stations[k - 1].branch : q,
      branch,
      tidal,
    })
    if (has) {
      points.set(
        [
          m.xy[2 * i] / m.width,
          m.xy[2 * i + 1] / m.height,
          m.xy[2 * j] / m.width,
          m.xy[2 * j + 1] / m.height,
        ],
        4 * k,
      )
      distance += m.lengths[edge]
    }
  }
  return {
    stations,
    points,
    selected,
    destination,
    distance,
    downstream: distance - stations[selected].distance,
  }
}
export function drainage(p: Domain, gauge: number) {
  return { ...upstream(p, gauge), ...profile(p, gauge) }
}
export type Drainage = ReturnType<typeof drainage>
