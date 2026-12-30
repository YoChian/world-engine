import * as portable from '../planet/math.ts'
import { erode, scratch } from '../engine/erosion.ts'
import { YEAR } from '../engine/fields.ts'
import { clamp, dot, vec } from '../planet/geo.ts'
import type { Sphere } from '../planet/sphere.ts'
import { littoral, shoreline } from '../planet/interpolation.ts'
import { clip, type Domain, type WindowPlan } from './window.ts'

/** Map extraction gates, m³/s. Water and sediments are transferred at every
 * crossing independent of this visual threshold. */
export const gates = [460, 3, 0.052, 0.00081, 0.000013]
export interface Anchor {
  x: number
  y: number
  /** Parent routing head, metres. */
  z: number
  /** Parent node id or -1 for a crossing or interpolated coast. */
  source: number
  /** Assigned child site. */
  site: number
}
export interface Reach {
  a: Anchor
  b: Anchor
  incoming: boolean
  outgoing: boolean
  q: number
  sediment: number
  trunk: boolean
  /** Last point coincides with the parent shoreline. */
  marine?: boolean
  /** The projected estuary is shorter than the anchor merge tolerance. */
  collapsedMouth?: boolean
  submerged?: boolean
  /** Parent basin consumes the incoming flux before it can cross a sill. */
  terminal?: boolean
  edge: number
  /** Lateral displacement samples for the finer valley, in metres. */
  bends: Float64Array
}

/** Include endpoints of sub-grid reaches even when no full edge remains. */
export function marineTargets(reaches: Reach[]) {
  const mouths = new Set<number>()
  for (const r of reaches)
    if (r.marine && (r.trunk || r.collapsedMouth)) {
      if (r.b.site < 0) throw Error('入海段缺少细网格端点')
      mouths.add(r.b.site)
    }
  return mouths
}

/** Diagnose the sediment passing through current edges. Use copies of all writable
 * stores so an exploration click does not advance erosion on the parent. */
export function sedimentRates(parent: Domain) {
  const { mesh, state: s, params, dt, flow, sedimentInput, locked } = parent
  const t = { ...s, bed: s.bed.slice(), eroded: s.eroded.slice(), sediment: s.sediment.slice() }
  const work = scratch(mesh.n)
  erode(mesh, t, params, flow, dt, work, {
    exp: portable.exp,
    source: sedimentInput,
    shelf: true,
    locked,
    grade: parent.grade,
  })
  return work.outgoing.map((v) => v / dt)
}

/** The flow graph lives on spherical great circles or in the common tangent
 * plane. Both project to straight lines. Clip with direction preserved. */
export function crossings(parent: Domain, win: WindowPlan) {
  const { mesh: m, state: s, flow: f } = parent
  const { width, height } = win.spec
  const coords = new Float64Array(2 * m.n),
    d = new Float64Array(m.n).fill(1)
  for (let i = 0; i < m.n; i++) {
    if (parent.projection) {
      coords[2 * i] = m.xy[2 * i] - win.x0
      coords[2 * i + 1] = m.xy[2 * i + 1] - win.y0
    } else {
      const p = vec((m as Sphere).xyz, i)
      d[i] = dot(p, win.projection.up)
      if (d[i] < 0.35) {
        coords[2 * i] = coords[2 * i + 1] = Infinity
        continue
      }
      const [x, y] = win.projection.toXY(p)
      coords[2 * i] = x
      coords[2 * i + 1] = y
    }
  }
  const level = parent.level ?? 0,
    cut = gates[level] * YEAR
  const result: Reach[] = []
  // Once a main stem is selected, follow it all the way to its terminal node.
  // A split can momentarily push the strongest branch below the extraction gate.
  const selected = new Uint8Array(m.n)
  for (let k = m.n - 1; k >= 0; k--) {
    const i = f.order[k],
      e = f.primaryEdge[i]
    if (e < 0 || f.discharge[i] <= 0) continue
    if (selected[i] || f.discharge[i] * f.weights[e] >= cut * 0.65) {
      selected[i] = 1
      selected[m.neighbors[e]] = 1
    }
  }
  const junctions = new Map<number, Anchor>()
  // Break ties on a parent spill flat with an upstream-first hydraulic head.
  // This tiny offset is never added to the solid bed of a submerged reach.
  const head = f.level.slice()
  for (const i of f.order) {
    const j = f.receiver[i]
    if (j >= 0 && !f.ocean[j]) head[i] = Math.max(head[i], head[j] + 1e-5)
  }
  // A child touching its parent's rim also contains point sources ON that rim.
  // Transfer them once as point sources. No incoming edge crosses this shared side.
  if (parent.waterInput)
    for (let i = 0; i < m.n; i++) {
      const q = parent.waterInput[i],
        sediment = parent.sedimentInput?.[i] ?? 0
      if (!q && !sediment) continue
      const x = coords[2 * i],
        y = coords[2 * i + 1]
      if (x < -1e-6 || x > width + 1e-6 || y < -1e-6 || y > height + 1e-6) continue
      const a = { x: clamp(x, 0, width), y: clamp(y, 0, height), z: head[i], source: i, site: -1 }
      junctions.set(i, a)
      result.push({
        a,
        b: a,
        incoming: true,
        outgoing: false,
        q,
        sediment,
        trunk: false,
        edge: -1,
        bends: new Float64Array(),
      })
    }
  let rates: Float64Array | undefined
  // Downstream first. A shared vertex is one junction, also after refinement.
  for (const i of f.order) {
    if (f.receiver[i] < 0 || !f.discharge[i]) continue
    const x = coords[2 * i],
      y = coords[2 * i + 1]
    if (!Number.isFinite(x)) continue
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e],
        w = f.weights[e],
        q = w * f.discharge[i]
      if (!(q > 0)) continue
      const u = coords[2 * j],
        v = coords[2 * j + 1]
      if (Math.min(x, u) > width || Math.max(x, u) < 0 || Math.min(y, v) > height || Math.max(y, v) < 0)
        continue
      const span = clip(x, y, u, v, width, height)
      if (!span) continue
      const [a, to] = span
      // Flow terminates at the zero crossing, not at the center of an offshore site.
      const h = head[i],
        z = f.ocean[j] ? s.z[j] : head[j]
      const end = z < 0 ? (parent.projection ? h / (h - z) : shoreline(h, z)) : 1
      const coast = (end * d[j]) / ((1 - end) * d[i] + end * d[j])
      const b = Math.min(coast, to)
      const marine = !!f.ocean[j] && b === coast
      if (b - a < 1e-9 && !(marine && a === 0 && b > 0)) continue
      const incoming = a > 1e-9,
        outgoing = b < coast - 1e-9
      const trunk = e === f.primaryEdge[i] && !!selected[i] && h > z
      if (!incoming && !outgoing && !trunk) continue
      const anchor = (t: number): Anchor => {
        const source = t === 0 ? i : t === 1 ? j : -1
        if (source >= 0 && junctions.has(source)) return junctions.get(source)!
        const time = (t * d[i]) / ((1 - t) * d[j] + t * d[i])
        const value = {
          x: clamp(x + t * (u - x), 0, width),
          y: clamp(y + t * (v - y), 0, height),
          z:
            marine && t === b
              ? 0
              : Math.max(0, z < 0 && !parent.projection ? littoral(h, z, time) : h + (z - h) * time),
          site: -1,
          source,
        }
        if (source >= 0) junctions.set(source, value)
        return value
      }
      if (incoming && !rates) rates = sedimentRates(parent)
      result.push({
        a: anchor(a),
        b: anchor(b),
        incoming,
        outgoing,
        q,
        sediment: incoming ? rates![i] * w : 0,
        trunk,
        marine,
        submerged: h > s.z[i] + 1e-7 || (!f.ocean[j] && z > s.z[j] + 1e-7),
        terminal: b === 1 && f.absorbed[j] > 0 && f.discharge[j] === 0,
        edge: e,
        bends: new Float64Array(),
      })
    }
  }
  return result
}
export function atBend(r: Reach, t: number) {
  const { bends } = r
  if (bends.length < 2) return 0
  const pos = clamp(t) * (bends.length - 1),
    i = Math.min(bends.length - 2, Math.floor(pos))
  return bends[i] + (bends[i + 1] - bends[i]) * (pos - i)
}

/** A broad bend and smaller alternating bends. Displacement vanishes at the
 * ends of each segment and near the window edge, preserving crossing positions. */
export function sketch(reaches: Reach[], width: number, height: number, spacing: number, seed: number) {
  const guides: number[] = []
  for (const r of reaches) {
    if (!r.trunk) continue
    const { a, b } = r
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = portable.hypot(dx, dy)
    // The segment may be too short to represent, but the marine outlet is
    // topological. Transfer it to the shared upstream anchor in that case.
    if (r.marine && len < 0.016 * spacing) {
      r.collapsedMouth = true
      r.trunk = false
      if (!r.incoming) a.z = 0
      continue
    }
    if (len < 1e-5 * spacing) {
      r.trunk = false
      continue
    }
    const count = Math.max(3, Math.ceil(len / (spacing * 0.35)))
    const samples = (r.bends = new Float64Array(count + 1))
    const phase = portable.phaseSin((r.edge + 1) * 0.3824 + seed * 0.0073) * 6
    const size =
      Math.min(len * 0.104, width * 0.025) / Math.sqrt(1 + Math.max(0, (a.z - b.z) / len) * 155)
    for (let i = 0; i <= count; i++) {
      const t = i / count,
        x = a.x + t * dx,
        y = a.y + t * dy
      const bend =
        portable.sin(t * 8 + phase) * 0.72 +
        0.48 * portable.sin(t * 17 - 1.7 * phase) +
        0.23 * portable.sin(31 * t + phase)
      const envelope = portable.sin(Math.PI * t)
      const margin = Math.max(0, Math.min(x, y, width - x, height - y))
      const offset = (samples[i] = clamp(bend * size * envelope, -0.74 * margin, 0.74 * margin))
      guides.push(x - (offset * dy) / len, y + (offset * dx) / len)
    }
  }
  return guides
}
