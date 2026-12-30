import * as portable from '../planet/math.ts'
import { YEAR } from '../engine/fields.ts'
import type { Mesh } from '../engine/mesh.ts'
import { clamp, smooth } from '../planet/geo.ts'
import { blend, mix } from '../planet/sphere.ts'
import { type Domain, type WindowPlan, clip, planarLocator } from './window.ts'

/** Mean-flow geometry in metres. See docs/hydraulic.md for sample provenance,
 * spatial validation and extrapolation limits. Depth is cross-section mean. */
export const widthScale = 8.66319505156653
export const widthExponent = 0.506641077920582
export const supported = (q: number) => q >= 0.00043 && q <= 20402.14615
export function section(q: number) {
  if (!(q > 0)) return { width: 0, depth: 0 }
  return { width: widthScale * portable.pow(q, widthExponent), depth: 0.39 * portable.pow(q, 0.36) }
}
/** Unit area in the transverse mean. At the water edge r = ±1. */
export const profile = (r: number) => 1.25 * Math.max(0, 1 - r * r * (r * r))
export interface ChannelLine {
  x: number
  y: number
  h: number
  u: number
  v: number
  z: number
  q: number
}
export interface ChannelTerrain {
  mesh: Mesh
  step: number
  bed: Float64Array
  change: Float64Array
  water: Float64Array
  flux: Float64Array
  lines: ChannelLine[]
  area: number
  volume: number
}
function segments(p: Domain) {
  const { mesh: m, flow: f } = p
  const lines: ChannelLine[] = []
  // Also retain the corridors needed by a finer tile whose river centre is
  // just outside its bounds. This limit does not depend on the display gate.
  const minimum = YEAR * portable.pow((0.038 * p.spacing) / widthScale, 1 / widthExponent)
  for (let i = 0; i < m.n; i++) {
    if (f.discharge[i] < minimum || f.receiver[i] < 0) continue
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const q = f.weights[e] * f.discharge[i]
      if (q < minimum) continue
      const j = m.neighbors[e],
        h = f.level[i],
        z = f.level[j]
      const x = m.xy[2 * i],
        y = m.xy[2 * i + 1]
      const t = f.ocean[j] && p.state.z[j] < 0 ? h / (h - p.state.z[j]) : 1
      if (t > 0)
        lines.push({
          x,
          y,
          h,
          u: x + t * (m.xy[2 * j] - x),
          v: y + t * (m.xy[2 * j + 1] - y),
          z,
          q: q / YEAR,
        })
    }
  }
  return lines
}

/** A channel with its axis outside the child may still cover part of it.
 * Crop out the interior section, already simulated on the refined mesh. */
export function outside(parent: ChannelLine[], win: WindowPlan) {
  const {
    x0,
    y0,
    spec: { width: w, height: h },
  } = win
  const lines: ChannelLine[] = []
  for (const a of parent) {
    const x = a.x - x0,
      y = a.y - y0,
      u = a.u - x0,
      v = a.v - y0,
      r = section(a.q).width * 0.5
    if (Math.min(x, u) > w + r || Math.max(x, u) < -r || Math.min(y, v) > h + r || Math.max(y, v) < -r)
      continue
    const add = (s: number, t: number) => {
      if (t - s < 1e-8) return
      lines.push({
        x: x + (u - x) * s,
        y: y + (v - y) * s,
        h: a.h + (a.z - a.h) * s,
        u: x + (u - x) * t,
        v: y + (v - y) * t,
        z: a.h + (a.z - a.h) * t,
        q: a.q,
      })
    }
    const span = clip(x, y, u, v, w, h)
    if (!span) add(0, 1)
    else {
      add(0, span[0])
      add(span[1], 1)
    }
  }
  return lines
}

/** Controls for the confluence experiment. Only 'joint' is used by the atlas. */
export type BedJoin = 'priority' | 'lower' | 'joint'

/** Diagnostic bathymetry, distinct from the effective heights used by the
 * channel/landscape solver. No accumulation across time steps or zooms. */
export function channelTerrain(
  p: Domain,
  win: WindowPlan,
  parent?: ChannelTerrain,
  locals = segments(p),
  join: BedJoin = 'joint',
): ChannelTerrain {
  const { mesh: m, state: s, flow: f, spacing } = p
  const { n, width, height, xy } = m
  const lines = parent ? locals.concat(outside(parent.lines, win)) : locals
  const change = new Float64Array(n),
    water = new Float64Array(n),
    flux = new Float64Array(n)
  const bed = s.z.slice()
  const best = new Float64Array(n).fill(Infinity)
  const grid = spacing * 4
  const nx = Math.floor(width / grid) + 1,
    ny = Math.floor(height / grid) + 1
  const head = new Int32Array(nx * ny).fill(-1),
    next = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const k = Math.floor(xy[2 * i] / grid) + nx * Math.floor(xy[2 * i + 1] / grid)
    next[i] = head[k]
    head[k] = i
  }
  function visit(line: ChannelLine, extra?: Float64Array) {
    const { x, y, u, v, h, z, q } = line
    const { width: b, depth: d } = section(q)
    const strength = smooth(0.85, 2.1, b / spacing)
    if (!strength) return
    const radius = b * 0.5,
      rad2 = radius * radius
    const top = Math.max(0, Math.floor((Math.min(y, v) - radius) / grid))
    const bottom = Math.min(ny - 1, Math.floor((Math.max(y, v) + radius) / grid))
    const left = Math.max(0, Math.floor((Math.min(x, u) - radius) / grid))
    const right = Math.min(nx - 1, Math.floor((Math.max(x, u) + radius) / grid))
    const dx = u - x,
      dy = v - y,
      len = dx * dx + dy * dy
    if (len < 1e-12) return
    for (let row = top; row <= bottom; row++)
      for (let col = left; col <= right; col++) {
        for (let i = head[row * nx + col]; i >= 0; i = next[i]) {
          if (f.ocean[i] || (extra && !water[i])) continue
          const ex = xy[i * 2] - x,
            ey = xy[i * 2 + 1] - y,
            t = clamp((ex * dx + ey * dy) / len)
          const r = ((ex - t * dx) ** 2 + (ey - t * dy) ** 2) / rad2
          if (r >= 1) continue
          // First select the controlling reach for stage and discharge.
          if (!extra && (flux[i] > q * 2 || (best[i] <= r && flux[i] * 2 >= q))) continue
          const stage = h + t * (z - h),
            height = s.z[i],
            rise = height - stage
          // On level ground the depth is exactly the transverse profile.
          // Blend back to the *actual* side slope at the banks. In a raised
          // floodplain the shoreline retreats to the intersection with stage.
          const cut = d * profile(Math.sqrt(r)) + rise * (1 - r)
          const mask = strength * (1 - smooth(1.5 * d, 4 * d, Math.abs(rise)))
          if (!mask) continue
          if (f.lakeFraction[i] > 0.5 && f.lakeDepth[i] > 0.35 * d) continue
          const delta = -Math.max(0, cut) * mask
          const depth = Math.max(0, mask * (stage - height) - delta)
          if (extra) {
            if (depth < 1e-6) continue
            // A second wet profile can continue through an otherwise
            // shallow bank. It must supply both the lower bed AND the
            // water column over it. Never combine the cut of one reach
            // with the depth of another, or add cuts along the same axis.
            const lower = change[i] - delta
            const shared = join === 'lower' ? lower : Math.min(lower, depth - water[i])
            extra[i] = Math.max(extra[i], shared)
            continue
          }
          if (depth < 1e-6) {
            if (water[i] === 0) change[i] = Math.min(change[i], delta)
            continue
          }
          best[i] = r
          change[i] = delta
          water[i] = depth
          flux[i] = q
        }
      }
  }
  for (const line of lines) visit(line)
  if (join !== 'priority') {
    const extra = new Float64Array(n)
    for (const line of lines) visit(line, extra)
    for (let i = 0; i < n; i++) {
      change[i] -= extra[i]
      water[i] += extra[i]
    }
  }
  // Match the already reconstructed parent bed and non-negative water
  // depth along the actual perimeter. Never excavate a second time.
  if (parent) {
    const sample = planarLocator(parent.mesh),
      w = blend()
    for (let i = 0; i < n; i++) {
      const x = xy[2 * i],
        y = xy[2 * i + 1],
        a = smooth(0, 4 * spacing, Math.min(x, y, width - x, height - y))
      if (a === 1) continue
      if (!sample(x + win.x0, y + win.y0, w)) throw Error('父层河床未覆盖当前边缘')
      change[i] = a * change[i] + (1 - a) * mix(w, parent.change)
      const inherited = (1 - a) * mix(w, parent.water)
      const depth = a * water[i] + inherited
      const q = (j: number) => parent.water[j] * parent.flux[j]
      const fromParent = (1 - a) * (w.a * q(w.i) + w.b * q(w.j) + w.c * q(w.k))
      flux[i] = depth > 0 ? (a * water[i] * flux[i] + fromParent) / depth : 0
      water[i] = depth
    }
  }
  let volume = 0,
    area = 0
  for (let i = 0; i < n; i++) {
    bed[i] += change[i]
    if (water[i] > 0.01) area += m.area[i]
    volume -= change[i] * m.area[i]
  }
  return { mesh: m, step: s.step, bed, change, water, flux, lines, area, volume }
}
