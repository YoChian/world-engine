import * as portable from '../planet/math.ts'
import { type Mesh } from '../engine/mesh.ts'
import { type State, surface } from '../engine/fields.ts'
import { clamp, smooth } from '../planet/geo.ts'
import { type Reach, atBend } from './transfer.ts'
import { Frontier } from './frontier.ts'
import type { Inherited } from './fields.ts'

function pathfinder(
  m: Mesh,
  s: State,
  rim: Uint8Array,
  reserved: Uint8Array,
  spacing: number,
  constrained: boolean,
  inlets?: Uint8Array,
) {
  const { n, xy, neighbors, offsets, lengths } = m
  const queue = new Frontier(n),
    dist = new Float64Array(n),
    previous = new Int32Array(n)
  const visits = new Uint32Array(n)
  // Keep the neighbourhood of every unrelated junction accessible. An earlier
  // path wrapping tightly around a confluence can consume all of its neighbours.
  const junction = new Int32Array(n).fill(-1)
  for (let i = 0; i < n; i++)
    if (reserved[i] && !rim[i]) {
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = neighbors[e]
        if (lengths[e] < 1.8 * spacing) junction[j] = i
      }
    }
  let token = 0
  return (line: Reach, joins?: Set<number>) => {
    const { a, b } = line
    const start = a.site,
      goal = b.site,
      dx = b.x - a.x,
      dy = b.y - a.y,
      len = portable.hypot(dx, dy)
    if (start === goal || !len) return []
    token++
    queue.clear()
    queue.push(start, 0)
    dist[start] = 0
    visits[start] = token
    const spread = (constrained ? 0.24 : 1.5) * spacing
    while (queue.size) {
      const i = queue.pop()
      if (i === goal || joins?.has(i)) {
        const path = [i]
        while (path.at(-1) !== start) path.push(previous[path.at(-1)!])
        return path.reverse()
      }
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = neighbors[e]
        if (j !== goal && (rim[j] || reserved[j] || inlets?.[j]) && !joins?.has(j)) continue
        const x = xy[2 * j],
          y = xy[2 * j + 1]
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (len * len))
        const bend = atBend(line, t) * (constrained ? 0.16 : 1)
        const crossTrack = portable.hypot(
          x - a.x - t * dx + (bend * dy) / len,
          y - a.y - t * dy - (bend * dx) / len,
        )
        if (crossTrack > spacing * 9 && j !== goal) continue
        const grade = a.z + (b.z - a.z) * t
        const excavation = Math.max(0, s.z[j] - grade)
        const rise = Math.max(0, s.z[j] - s.z[i])
        const close = junction[j]
        const obstruction =
          close >= 0 && close !== start && close !== goal && j !== goal && !joins?.has(j) ? 45 : 0
        const cost =
          lengths[e] *
          (1 +
            obstruction +
            (crossTrack / spread) ** 2 +
            (constrained ? 0.05 : 1) *
              ((0.71 * excavation) / (0.018 * spacing + 1) + (0.4 * rise) / (0.008 * spacing + 1)))
        const next = dist[i] + cost
        if (visits[j] === token && next >= dist[j]) continue
        visits[j] = token
        dist[j] = next
        previous[j] = i
        queue.push(j, next + portable.hypot(xy[2 * goal] - x, xy[2 * goal + 1] - y))
      }
    }
    return []
  }
}

/** A multi-source distance field connects the incised bed to its valley sides.
 * Blend into the parent surface at the perimeter and avoid cutting sea cliffs. */
function valleySides(
  m: Mesh,
  s: State,
  base: Inherited,
  rim: Uint8Array,
  spacing: number,
  pathZ: Float64Array,
  submerged: Uint8Array,
  to: Int32Array,
) {
  const { n, xy, offsets, neighbors, lengths } = m
  const dist = new Float64Array(n).fill(Infinity),
    near = new Int32Array(n).fill(-1),
    before = new Int32Array(n).fill(-1)
  const heap = new Frontier(n)
  for (let i = 0; i < n; i++)
    if (Number.isFinite(pathZ[i])) {
      if (to[i] >= 0) before[to[i]] = i
      near[i] = i
      dist[i] = 0
      heap.push(i, 0)
    }
  while (heap.size) {
    const i = heap.pop()
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e],
        d = dist[i] + lengths[e]
      if (d >= dist[j] || d > spacing * 7) continue
      dist[j] = d
      near[j] = near[i]
      heap.push(j, d)
    }
  }
  for (let i = 0; i < n; i++) {
    const center = near[i]
    if (center < 0 || rim[i]) continue
    let adjusted = pathZ[center]
    if (submerged[center] && s.z[i] <= adjusted) continue
    if (i !== center) {
      // Near a low coast the parent vertex with the largest barycentric
      // weight can be dry even on the seaward side of the interpolated
      // shoreline. Never raise an inherited shelf to form a valley bank.
      if (base.height[i] < 0 || (base.parentSea[i] && s.z[i] <= 0)) continue
      const j = to[center] >= 0 ? to[center] : before[center]
      if (j >= 0) {
        const dx = xy[j * 2] - xy[2 * center],
          dy = xy[2 * j + 1] - xy[2 * center + 1]
        const along =
          ((xy[2 * i] - xy[2 * center]) * dx + (xy[2 * i + 1] - xy[2 * center + 1]) * dy) /
          (dx * dx + dy * dy)
        adjusted += clamp(along, -1, 1) * (pathZ[j] - pathZ[center])
      }
      const t = dist[i] / spacing
      const floor = adjusted + dist[i] * (0.00075 + 0.0072 * base.exposure[i])
      const blended = adjusted + (s.z[i] - adjusted) * smooth(0, 3.5, t)
      const change = (Math.max(blended, floor) - s.z[i]) * (1 - smooth(2.2, 6.7, t)) * base.fade[i]
      adjusted = s.z[i] + change
    }
    s.bed[i] = adjusted - s.sediment[i]
  }
  surface(s)
}

/** Route each inherited trunk on the actual Delaunay graph, with finite-width
 * valleys and junctions. Edge cells use the unmodified parent bed. */
export function valleys(
  m: Mesh,
  s: State,
  base: Inherited,
  reaches: Reach[],
  rim: Uint8Array,
  spacing: number,
  constrained = false,
  inlets?: Uint8Array,
) {
  const { n } = m
  const inflow = new Float64Array(n),
    sediment = new Float64Array(n)
  const to = new Int32Array(n).fill(-1),
    carried = new Float64Array(n)
  const reference = new Float64Array(n).fill(NaN)
  const submerged = new Uint8Array(n)
  const terminal = new Uint8Array(n)
  const reserved = new Uint8Array(n)
  const lock = rim.slice(),
    fixed = rim.slice()
  const floor = new Float64Array(n).fill(-Infinity),
    ceiling = new Float64Array(n).fill(Infinity)
  const accepted: Reach[] = [],
    missed: Reach[] = []
  for (const r of reaches) {
    if (r.incoming) {
      const i = r.a.site
      inflow[i] += r.q
      sediment[i] += r.sediment
      m.boundary[i] = 0
    }
    if (r.trunk) {
      reserved[r.a.site] = 1
      reserved[r.b.site] = 1
    }
  }
  for (const r of reaches)
    if (r.trunk) {
      if (r.outgoing || r.terminal) m.boundary[r.b.site] = 1
      if (r.terminal) terminal[r.b.site] = 1
    } else if (r.collapsedMouth) {
      const i = r.a.site
      m.boundary[i] = reserved[i] = lock[i] = fixed[i] = 1
      reference[i] = rim[i] ? s.z[i] : 0
    }
  // Reserve the largest discharge first, always building the downstream
  // continuation before an upstream tributary joins it.
  const wanted = reaches.filter((r) => r.trunk).sort((a, b) => b.q - a.q)
  const outgoing = new Map(wanted.map((r) => [r.a, r]))
  const order: Reach[] = [],
    seen = new Set<Reach>()
  for (const item of wanted) {
    let r: Reach | undefined = item
    const stack: Reach[] = []
    while (r && !seen.has(r)) {
      seen.add(r)
      stack.push(r)
      r = outgoing.get(r.b)
    }
    order.push(...stack.reverse())
  }
  const route = pathfinder(m, s, rim, reserved, spacing, constrained, inlets)
  const incoming = new Map<number, number[]>()
  for (const r of order) {
    const { a, b } = r
    const z0 = rim[a.site] ? Math.max(s.z[a.site], r.submerged ? a.z : -Infinity) : a.z
    let z1 = Number.isFinite(reference[b.site])
      ? reference[b.site]
      : rim[b.site]
        ? Math.max(s.z[b.site], r.submerged ? b.z : -Infinity)
        : b.z
    if (z0 <= z1 || to[a.site] >= 0 || m.boundary[a.site]) {
      missed.push(r)
      continue
    }
    let path = route(r)
    if (path.length < 2) {
      // An existing branch that still passes through this exact destination can
      // share its last few edges. Never join a tributary to a different outlet.
      const joins = new Set<number>()
      const upstream = [b.site]
      for (let pos = 0; pos < upstream.length; pos++) {
        for (const id of incoming.get(upstream[pos]) ?? []) {
          if (reference[id] >= z0 || rim[id]) continue
          joins.add(id)
          upstream.push(id)
        }
      }
      if (joins.size) path = route(r, joins)
      if (path.length >= 2) {
        let id = path[path.length - 1]
        z1 = reference[id]
        while (id !== b.site && id >= 0) {
          carried[id] += r.q
          id = to[id]
        }
      }
    }
    if (path.length < 2) {
      missed.push(r)
      continue
    }
    const distance = new Float64Array(path.length)
    for (let k = 1; k < path.length; k++) {
      const i = path[k - 1],
        j = path[k]
      distance[k] =
        distance[k - 1] + portable.hypot(m.xy[2 * j] - m.xy[2 * i], m.xy[2 * j + 1] - m.xy[2 * i + 1])
    }
    const length = distance[path.length - 1]
    for (let k = 0; k < path.length; k++) {
      const i = path[k]
      reserved[i] = 1
      fixed[i] = 1
      const h = k === path.length - 1 ? z1 : z0 + ((z1 - z0) * distance[k]) / length
      reference[i] = h
      if (r.submerged) submerged[i] = 1
      if (k === 0 || k === path.length - 1 || r.submerged) lock[i] = 1
      else {
        // The profile may incise or aggrade, within a strictly downhill envelope.
        const room =
          (0.42 * (z0 - z1) * Math.min(distance[k] - distance[k - 1], distance[k + 1] - distance[k])) /
          length
        floor[i] = h - room
        ceiling[i] = h + room
      }
      if (k < path.length - 1) {
        to[i] = path[k + 1]
        if (!incoming.has(to[i])) incoming.set(to[i], [])
        incoming.get(to[i])!.push(i)
        carried[i] = r.q
      }
    }
    if (z1 < 1e-6) m.boundary[path.at(-1)!] = 1
    accepted.push(r)
  }
  valleySides(m, s, base, rim, spacing, reference, submerged, to)
  return {
    inflow,
    sediment,
    to,
    carried,
    reference,
    submerged,
    terminal,
    lock,
    fixed,
    grade: { floor, ceiling },
    accepted,
    missed,
  }
}
export type Valleys = ReturnType<typeof valleys>
