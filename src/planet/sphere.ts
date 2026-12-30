import * as portable from './math.ts'
import Delaunator from 'delaunator'
import { prng, type Mesh } from '../engine/mesh.ts'
import {
  type Vec,
  EARTH,
  TAU,
  arc,
  basis,
  cross,
  dot,
  minus,
  norm,
  place,
  randomUnit,
  unit,
  vec,
} from './geo.ts'

/** Area is spherical Voronoi area. xy is for display only. Each arc i→j has its left face. */
export interface Sphere extends Mesh {
  radius: number
  xyz: Float64Array
  dual: Float64Array
  left: Uint32Array
  across: Uint32Array
}

function faces(xyz: Float64Array) {
  const n = xyz.length / 3,
    p = n - 1,
    up = vec(xyz, p)
  const { east, north } = basis(place(up))
  const projection = new Float64Array(2 * p)
  for (let i = 0; i < p; i++) {
    const v = vec(xyz, i),
      d = minus(v, up),
      k = 2 / dot(d, d)
    projection[2 * i] = dot(east, v) * k
    projection[2 * i + 1] = dot(north, v) * k
  }
  const { triangles, hull } = new Delaunator(projection)
  const result = new Uint32Array(6 * n - 12)
  result.set(triangles)
  let t = triangles.length
  for (let i = 0; i < hull.length; i++) {
    result[t++] = hull[i]
    result[t++] = hull[(i + 1) % hull.length]
    result[t++] = p
  }
  if (t !== result.length) throw Error('球面三角网存在重复节点')
  for (let k = 0; k < t; k += 3) {
    const a = vec(xyz, result[k]),
      b = vec(xyz, result[k + 1]),
      c = vec(xyz, result[k + 2])
    if (dot(a, cross(minus(b, a), minus(c, a))) < 0) {
      const hold = result[k + 1]
      result[k + 1] = result[k + 2]
      result[k + 2] = hold
    }
  }
  return result
}

function connect(xyz: Float64Array) {
  const n = xyz.length / 3,
    triangles = faces(xyz)
  const offsets = new Uint32Array(n + 1)
  for (let k = 0; k < triangles.length; k++) offsets[triangles[k] + 1]++
  for (let i = 1; i <= n; i++) offsets[i] += offsets[i - 1]
  const cursor = offsets.slice()
  const neighbors = new Uint32Array(triangles.length),
    left = new Uint32Array(triangles.length)
  const opposite = new Uint32Array(triangles.length)
  const centers = new Float64Array(triangles.length)
  for (let k = 0; k < triangles.length; k += 3) {
    const a = vec(xyz, triangles[k]),
      b = vec(xyz, triangles[k + 1]),
      c = vec(xyz, triangles[k + 2])
    // Spherical circumcentre, equidistant from the three sites.
    centers.set(unit(cross(minus(b, a), minus(c, a))), k)
    for (let p = 0; p < 3; p++) {
      const e = cursor[triangles[k + p]]++
      neighbors[e] = triangles[k + ((p + 1) % 3)]
      left[e] = k / 3
      opposite[e] = k + ((p + 2) % 3)
    }
  }
  const across = new Uint32Array(triangles.length)
  for (let i = 0; i < n; i++)
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      let twin = offsets[j]
      while (twin < offsets[j + 1] && neighbors[twin] !== i) twin++
      if (twin === offsets[j + 1]) throw Error('球面三角网不闭合')
      across[opposite[e]] = left[twin]
    }
  return { triangles, offsets, neighbors, left, across, opposite, centers }
}

/** Solid angle of a spherical triangle via van Oosterom & Strackee, in steradians. */
export function angleArea(p: Vec, a: Vec, b: Vec) {
  return (
    2 *
    portable.atan2(
      Math.abs(dot(p, cross(minus(a, p), minus(b, p)))),
      1 + dot(p, a) + dot(a, b) + dot(b, p),
    )
  )
}

// Morton order affects data locality only. The three-dimensional code avoids a
// longitude seam and keeps neighbouring sites in nearby memory for transport.
function ordered(xyz: Float64Array) {
  const code = (x: number) => {
    let a = Math.min(1023, Math.max(0, Math.floor(512 * (x + 1))))
    a = (a | (a << 16)) & 0x030000ff
    a = (a | (a << 8)) & 0x0300f00f
    a = (a | (a << 4)) & 0x030c30c3
    return (a | (a << 2)) & 0x09249249
  }
  const n = xyz.length / 3
  const keys = Uint32Array.from(
    { length: n },
    (_, i) => code(xyz[3 * i]) | (code(xyz[3 * i + 1]) << 1) | (code(xyz[3 * i + 2]) << 2),
  )
  const ids = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => keys[a] - keys[b])
  return Float64Array.from({ length: xyz.length }, (_, k) => xyz[3 * ids[Math.floor(k / 3)] + (k % 3)])
}
export function makeSphere(seed: number, n = 24576, radius = EARTH, passes = 2): Sphere {
  if (
    !Number.isInteger(n) ||
    n < 32 ||
    !Number.isInteger(passes) ||
    passes < 0 ||
    !(radius > 0 && Number.isFinite(radius))
  )
    throw Error('无效的球面参数')
  const random = prng(seed ^ 0x39ab65d)
  let xyz = new Float64Array(3 * n)
  for (let i = 0; i < n; i++) xyz.set(randomUnit(random), i * 3)
  for (let pass = 0; ; pass++) {
    if (pass === passes) xyz = ordered(xyz)
    const { triangles, offsets, neighbors, left, across, opposite, centers } = connect(xyz)
    if (pass < passes) {
      // Vector area integral of each great-circle polygon. On arc a→b the contribution
      // is (a×b) times arc/sin(arc). The common factor 1/2 disappears on normalisation.
      const next = new Float64Array(n * 3)
      for (let i = 0; i < n; i++) {
        const sum: Vec = [0, 0, 0]
        for (let e = offsets[i]; e < offsets[i + 1]; e++) {
          const a = vec(centers, across[opposite[e]]),
            b = vec(centers, left[e])
          const normal = cross(a, b),
            l = norm(normal),
            k = l > 0 ? portable.atan2(l, dot(a, b)) / l : 1
          for (let j = 0; j < 3; j++) sum[j] += normal[j] * k
        }
        next.set(unit(sum), 3 * i)
      }
      xyz = next
      continue
    }
    const area = new Float64Array(n),
      lengths = new Float64Array(neighbors.length),
      dual = new Float64Array(neighbors.length)
    const xy = new Float64Array(n * 2)
    const tangent = new Float32Array(neighbors.length * 2)
    for (let i = 0; i < n; i++) {
      const v = vec(xyz, i)
      const { east, north } = basis(place(v))
      xy[i * 2] = radius * (Math.PI + portable.atan2(v[1], v[0]))
      xy[i * 2 + 1] = radius * portable.acos(Math.min(1, Math.max(-1, v[2])))
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const a = vec(centers, across[opposite[e]]),
          b = vec(centers, left[e])
        const target = vec(xyz, neighbors[e])
        lengths[e] = radius * arc(v, target)
        const dx = dot(target, east),
          dy = -dot(target, north),
          factor = 1 / Math.sqrt(dx * dx + dy * dy)
        tangent[2 * e] = dx * factor
        tangent[2 * e + 1] = dy * factor
        dual[e] = radius * arc(a, b)
        area[i] += angleArea(v, a, b) * radius * radius
      }
    }
    return {
      radius,
      n,
      width: TAU * radius,
      height: Math.PI * radius,
      xyz,
      xy,
      area,
      lengths,
      dual,
      tangent,
      triangles,
      offsets,
      neighbors,
      left,
      across,
      boundary: new Uint8Array(n),
    }
  }
}

/** Greedy nearest-site walk on the spherical Delaunay graph. */
export function closest(m: Sphere, p: Vec, hint = 0) {
  const { offsets, neighbors, xyz } = m
  const [x, y, z] = p
  let i = hint,
    best = x * xyz[3 * i] + y * xyz[3 * i + 1] + z * xyz[3 * i + 2]
  for (;;) {
    let next = i
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e],
        a = j * 3,
        d = x * xyz[a] + y * xyz[a + 1] + z * xyz[a + 2]
      if (d > best) {
        best = d
        next = j
      }
    }
    if (next === i) return i
    i = next
  }
}

export interface Blend {
  i: number
  j: number
  k: number
  a: number
  b: number
  c: number
}

export function blend(): Blend {
  return { i: 0, j: 0, k: 0, a: 1, b: 0, c: 0 }
}
export function mix(w: Blend, v: ArrayLike<number>) {
  return w.a * v[w.i] + w.b * v[w.j] + w.c * v[w.k]
}
export function dominant(w: Blend) {
  return w.a >= w.b && w.a >= w.c ? w.i : w.b >= w.c ? w.j : w.k
}

/** Intersect the unit ray with the inscribed triangle. Negative coordinates tell us which
 * neighboring face to try. Provide the last face as a hint for coherent texture/patch sampling.
 */
export function locate(m: Sphere, p: Vec, w: Blend, face = -1) {
  const { triangles: t, xyz: v, left, offsets, across } = m
  if (face < 0) face = left[offsets[closest(m, p)]]
  const [x, y, z] = p
  for (let tries = 0; tries < 40; tries++) {
    if (tries === 8) face = left[offsets[closest(m, p, t[face * 3])]]
    const f = face * 3,
      i = t[f] * 3,
      j = t[f + 1] * 3,
      k = t[f + 2] * 3
    // Use (vertex - query) to retain precision close to a site.
    const ax = v[i] - x,
      ay = v[i + 1] - y,
      az = v[i + 2] - z
    const bx = v[j] - x,
      by = v[j + 1] - y,
      bz = v[j + 2] - z
    const cx = v[k] - x,
      cy = v[k + 1] - y,
      cz = v[k + 2] - z
    const a = x * (by * cz - bz * cy) + y * (bz * cx - bx * cz) + z * (bx * cy - by * cx)
    const b = x * (cy * az - cz * ay) + y * (cz * ax - cx * az) + z * (cx * ay - cy * ax)
    const c = x * (ay * bz - az * by) + y * (az * bx - ax * bz) + z * (ax * by - ay * bx)
    const low = Math.min(a, b, c)
    if (low >= -1e-15 && a + b + c > 0) {
      const u = Math.max(0, a),
        v1 = Math.max(0, b),
        v2 = Math.max(0, c),
        s = 1 / (u + v1 + v2)
      w.i = i / 3
      w.j = j / 3
      w.k = k / 3
      w.a = u * s
      w.b = v1 * s
      w.c = v2 * s
      return face
    }
    face = across[f + (a === low ? 0 : b === low ? 1 : 2)]
  }
  throw Error('球面查询未收敛')
}
