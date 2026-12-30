import { type Mesh, prng } from '../engine/mesh.ts'
import { type Sphere } from '../planet/sphere.ts'
import { type Domain } from '../nesting/window.ts'
import { basis, place, dot, vec, RAD } from '../planet/geo.ts'
import { rivers } from '../cartography/rivers.ts'

// All azimuths below are measured clockwise from local east (radians).
const orders = [4, 6, 8]
const snap8 = (a: number) => Math.round(a / (Math.PI / 4)) * (Math.PI / 4)

export class Bearings {
  count = 0
  weight = 0
  near8 = 0
  moments = orders.map((k) => ({ k, cos: 0, sin: 0 }))
  add(angle: number, weight = 1) {
    if (!Number.isFinite(angle) || !Number.isFinite(weight) || weight <= 0) throw Error('无效方位或权重')
    this.count++
    this.weight += weight
    if (Math.abs(angle - snap8(angle)) <= 3 * RAD) this.near8 += weight
    for (const m of this.moments) {
      m.cos += weight * Math.cos(m.k * angle)
      m.sin += weight * Math.sin(m.k * angle)
    }
  }
}

// Treat the whole window as a cluster. Rotating individual reaches would
// discard natural correlation between successive bends and nearby ridges.
export function combine(samples: Bearings[], repeats = 2048) {
  const windows = samples.filter((b) => b.weight > 0),
    count = windows.reduce((s, w) => s + w.count, 0)
  if (!count) return null
  const weight = windows.reduce((s, w) => s + w.weight, 0)
  const near8 = windows.reduce((s, w) => s + w.near8, 0) / weight
  const rng = prng(9446)
  const moments = orders.map((k, index) => {
    let x = 0,
      y = 0,
      local = 0
    const lengths = []
    for (const w of windows) {
      const m = w.moments[index]
      const r = Math.hypot(m.cos, m.sin)
      x += m.cos
      y += m.sin
      local += r
      lengths.push(r)
    }
    const rotations = new Float64Array(repeats)
    for (let t = 0; t < repeats; t++) {
      let u = 0,
        v = 0
      for (const length of lengths) {
        const theta = rng() * 2 * Math.PI
        u += Math.cos(theta) * length
        v += Math.sin(theta) * length
      }
      rotations[t] = Math.hypot(u, v) / weight
    }
    rotations.sort()
    return {
      k,
      cos: x / weight,
      sin: y / weight,
      r: Math.hypot(x, y) / weight,
      within: local / weight,
      rotated50: rotations[Math.floor(repeats * 0.5)],
      rotated95: rotations[Math.floor(repeats * 0.95)],
    }
  })
  return { count, windows: windows.length, weight, near8, moments }
}

// Solve symmetric positive definite normal equations for the 5 unknowns.
// Skip singular neighbourhoods. The coordinates have already been normalised.
function solve(a: Float64Array) {
  for (let col = 0; col < 5; col++) {
    const pivot = a[6 * col + col]
    if (!(pivot > 1e-8)) return false
    for (let j = col + 1; j <= 5; j++) a[6 * col + j] /= pivot
    for (let i = 0; i < 5; i++)
      if (i !== col) {
        const factor = a[6 * i + col]
        for (let j = col + 1; j <= 5; j++) a[6 * i + j] -= factor * a[6 * col + j]
      }
  }
  return true
}

function interior(m: Mesh, i: number, buffer: number) {
  if ('xyz' in m) return true
  const x = m.xy[i * 2],
    y = m.xy[i * 2 + 1]
  return Math.min(x, m.width - x, y, m.height - y) > buffer
}

/** Fit a continuous quadratic to each site's two rings, anchored at the site.
 * Returns one tangent per resolved crest neighbourhood, not skeleton pixels.
 * Negative transverse curvature, weak along-axis curvature and a nearby
 * transverse maximum are all required. The test is rotation invariant. */
export type AxisVisitor = (i: number, angle: number, weight: number) => void
export function crestAngles(
  m: Mesh,
  z: ArrayLike<number>,
  land: Uint8Array,
  spacing: number,
  visit?: AxisVisitor,
  buffer = 3,
) {
  const bearings = new Bearings()
  const seen = new Uint32Array(m.n),
    queue = new Uint32Array(m.n)
  const normal = new Float64Array(30),
    row = new Float64Array(5)
  const sphere = 'xyz' in m ? (m as Sphere) : null
  for (let i = 0; i < m.n; i++) {
    if (!land[i] || !interior(m, i, buffer * spacing)) continue
    seen[i] = i + 1
    queue[0] = i
    const ring = 1 + m.offsets[i + 1] - m.offsets[i]
    let end = 1
    for (let k = 0; k < ring; k++) {
      const a = queue[k]
      for (let e = m.offsets[a]; e < m.offsets[a + 1]; e++) {
        const j = m.neighbors[e]
        if (seen[j] === i + 1) continue
        queue[end++] = j
        seen[j] = i + 1
      }
    }
    normal.fill(0)
    const frame = sphere ? basis(place(vec(sphere.xyz, i))) : null
    let n = 0
    for (let k = 1; k < end; k++) {
      const j = queue[k]
      if (!land[j]) continue
      let x: number, y: number
      if (frame && sphere) {
        const q = vec(sphere.xyz, j)
        x = (dot(frame.east, q) * sphere.radius) / spacing
        y = (-dot(frame.north, q) * sphere.radius) / spacing
      } else {
        x = (m.xy[j * 2] - m.xy[i * 2]) / spacing
        y = (m.xy[j * 2 + 1] - m.xy[i * 2 + 1]) / spacing
      }
      const w = 1 / (1 + x * x + y * y)
      const dz = (z[j] - z[i]) / spacing
      row[0] = x
      row[1] = y
      row[2] = 0.5 * x * x
      row[3] = x * y
      row[4] = 0.5 * y * y
      for (let c = 0; c < 5; c++) {
        for (let d = 0; d < 5; d++) normal[6 * c + d] += w * row[c] * row[d]
        normal[6 * c + 5] += w * row[c] * dz
      }
      n++
    }
    if (n < Math.max(8, 0.8 * (end - 1)) || !solve(normal)) continue
    const xx = normal[17],
      xy = normal[23],
      yy = normal[29]
    const trace = xx + yy,
      gap = Math.hypot(xx - yy, 2 * xy)
    const transverse = (trace - gap) / 2,
      along = (trace + gap) / 2
    if (transverse >= -1e-4 || Math.abs(along) > -0.5 * transverse) continue
    // The larger Hessian eigenvalue gives the tangent of the crest.
    const a = 0.5 * Math.atan2(2 * xy, xx - yy)
    const slope = -Math.sin(a) * normal[5] + Math.cos(a) * normal[11]
    if (Math.abs(slope) > -0.5 * transverse) continue
    bearings.add(a, m.area[i])
    visit?.(i, a, m.area[i])
  }
  return bearings
}
function bearing(m: Mesh, i: number, e: number) {
  if (m.tangent) return Math.atan2(m.tangent[e * 2 + 1], m.tangent[e * 2])
  const j = m.neighbors[e]
  return Math.atan2(m.xy[j * 2 + 1] - m.xy[i * 2 + 1], m.xy[j * 2] - m.xy[i * 2])
}
export function orientation(p: Domain, collect?: { ridge: AxisVisitor; river: AxisVisitor }) {
  const { mesh: m, flow: f, state: s, spacing } = p
  const land = Uint8Array.from(f.ocean, (v, i) => (v === 0 && f.lakeFraction[i] < 0.5 ? 1 : 0))
  const ridges = crestAngles(m, s.z, land, spacing, collect?.ridge)
  const channels = new Bearings(),
    snapped = new Bearings()
  const out = new Int32Array(m.n).fill(-1)
  for (const { i, j, primary, edge } of rivers(p)) {
    if (!primary || !land[i] || !land[j] || !interior(m, i, 3 * spacing) || !interior(m, j, 3 * spacing))
      continue
    const a = bearing(m, i, edge)
    channels.add(a, m.lengths[edge])
    collect?.river(i, a, m.lengths[edge])
    snapped.add(snap8(a), m.lengths[edge])
    out[i] = edge
  }
  let bends = 0,
    right = 0,
    snappedRight = 0
  for (let i = 0; i < m.n; i++) {
    if (out[i] < 0) continue
    const j = m.neighbors[out[i]]
    if (out[j] < 0) continue
    // Both bearings in the same tangent plane, also at the poles.
    let back = m.offsets[j]
    while (back < m.offsets[j + 1] && m.neighbors[back] !== i) back++
    if (back === m.offsets[j + 1]) throw Error('单边邻接')
    const a = bearing(m, j, back),
      b = bearing(m, j, out[j])
    bends++
    if (Math.abs(Math.cos(a - b)) <= Math.sin(3 * RAD)) right++
    if (Math.abs(Math.cos(snap8(a) - snap8(b))) < 1e-8) snappedRight++
  }
  return { ridges, channels, snapped, bends, right, snappedRight }
}
