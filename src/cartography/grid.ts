import * as portable from '../planet/math.ts'
import type { Mesh } from '../engine/mesh.ts'
import { type Vec, TAU } from '../planet/geo.ts'
import { type Blend, type Sphere, blend, locate, closest } from '../planet/sphere.ts'
import { globeHeight } from '../planet/interpolation.ts'

/** Shared numerical sampling for map textures, scalar inspection and file exports.
 * Pixel centres only. Triangular addressing is cached across physical time steps. */
export class Grid {
  width: number
  height: number
  globe: boolean
  mesh: Mesh
  face: Uint32Array
  u: Float32Array
  v: Float32Array
  private cells?: Uint32Array
  constructor(m: Mesh, width: number) {
    this.globe = 'xyz' in m
    this.mesh = m
    if (!Number.isInteger(width) || width < 4 || width > 8192) throw Error('无效的输出宽度')
    const w = (this.width = width),
      h = (this.height = Math.round(this.globe ? w / 2 : w * 0.75))
    const face = (this.face = new Uint32Array(w * h)),
      u = (this.u = new Float32Array(w * h)),
      v = (this.v = new Float32Array(w * h))
    if (this.globe) {
      const point: Vec = [0, 0, 0],
        loc = blend()
      const x = new Float64Array(w),
        y = new Float64Array(w)
      for (let i = 0; i < w; i++) {
        const lon = TAU * ((i + 0.5) / w - 0.5)
        x[i] = portable.cos(lon)
        y[i] = portable.sin(lon)
      }
      let hint = -1
      for (let j = 0, k = 0; j < h; j++) {
        const lat = Math.PI * (0.5 - (j + 0.5) / h),
          r = portable.cos(lat)
        point[2] = portable.sin(lat)
        for (let i = 0; i < w; i++, k++) {
          point[0] = x[i] * r
          point[1] = y[i] * r
          hint = locate(m as Sphere, point, loc, hint)
          face[k] = hint * 3
          u[k] = loc.b
          v[k] = loc.c
        }
      }
    } else {
      face.fill(0xffffffff)
      const { xy, triangles: t } = m
      const fx = w / m.width,
        fy = h / m.height
      for (let a = 0; a < t.length; a += 3) {
        const i = 2 * t[a],
          j = 2 * t[a + 1],
          k = 2 * t[a + 2]
        const x = xy[i] * fx - 0.5,
          y = xy[i + 1] * fy - 0.5,
          px = xy[j] * fx - 0.5,
          py = xy[j + 1] * fy - 0.5,
          qx = xy[k] * fx - 0.5,
          qy = xy[k + 1] * fy - 0.5
        const left = Math.max(0, Math.ceil(Math.min(x, px, qx))),
          right = Math.min(w - 1, Math.floor(Math.max(x, px, qx)))
        const top = Math.max(0, Math.ceil(Math.min(y, py, qy))),
          bottom = Math.min(h - 1, Math.floor(Math.max(y, py, qy)))
        const dx = px - x,
          dy = py - y,
          du = qx - x,
          dv = qy - y
        const inv = 1 / (dx * dv - du * dy)
        for (let r = top; r <= bottom; r++)
          for (let c = left; c <= right; c++) {
            const b = ((c - x) * dv - (r - y) * du) * inv,
              e = ((r - y) * dx - (c - x) * dy) * inv
            if (b < -1e-7 || e < -1e-7 || b + e > 1.0000001) continue
            const at = r * w + c
            face[at] = a
            u[at] = Math.max(0, b)
            v[at] = Math.max(0, e)
          }
      }
      if (face.includes(0xffffffff)) throw Error('局部地形没有覆盖整个输出范围')
    }
  }
  /** Nearest spherical Voronoi cell. Largest interpolation weight and
   * Euclidean-nearest generator need not select the same plate at a margin. */
  voronoi() {
    if (!this.globe) throw Error('需要球面网格')
    if (this.cells) return this.cells
    const { width: w, height: h, mesh: m, face } = this
    const ids = new Uint32Array(w * h),
      p: Vec = [0, 0, 0]
    const x = Float64Array.from({ length: w }, (_, i) => portable.cos(TAU * ((i + 0.5) / w - 0.5)))
    const y = Float64Array.from({ length: w }, (_, i) => portable.sin(TAU * ((i + 0.5) / w - 0.5)))
    for (let row = 0, k = 0; row < h; row++) {
      const lat = Math.PI * (0.5 - (row + 0.5) / h),
        r = portable.cos(lat)
      p[2] = portable.sin(lat)
      for (let col = 0; col < w; col++, k++) {
        p[0] = x[col] * r
        p[1] = y[col] * r
        ids[k] = closest(m as Sphere, p, m.triangles[face[k]])
      }
    }
    this.cells = ids
    return ids
  }
  coordinates(k: number, w: Blend) {
    const t = this.mesh.triangles,
      a = this.face[k]
    w.i = t[a]
    w.j = t[a + 1]
    w.k = t[a + 2]
    w.b = this.u[k]
    w.c = this.v[k]
    w.a = 1 - w.b - w.c
  }
  field(z: ArrayLike<number>, result = new Float32Array(this.face.length)) {
    const { face, u, v } = this,
      t = this.mesh.triangles
    for (let k = 0; k < face.length; k++) {
      const a = face[k],
        x = z[t[a]]
      result[k] = x + (z[t[a + 1]] - x) * u[k] + (z[t[a + 2]] - x) * v[k]
    }
    return result
  }
  heightmap(z: ArrayLike<number>) {
    if (!this.globe) return this.field(z)
    const result = new Float32Array(this.face.length),
      w = blend()
    for (let k = 0; k < result.length; k++) {
      this.coordinates(k, w)
      result[k] = globeHeight(w, z)
    }
    return result
  }
}
