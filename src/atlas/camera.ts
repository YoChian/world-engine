import { type Frame } from './frame.ts'
import {
  type Place,
  type Projection,
  RAD,
  basis,
  clamp,
  direction,
  dot,
  place,
  plus,
  scale,
  windowProjection,
  wrap,
} from '../planet/geo.ts'

export type Mode = 'globe' | 'flat' | 'terrain'
export type Screen = { x: number; y: number }
export type WindowBox = Screen & { width: number; height: number }
export type Scene = { cx: number; cy: number; size: number; aspect: number }
export type Tile = {
  zero: number
  scale: number
  min: number
  max: number
  vertices: Float32Array
  water: boolean
  limit: number
}
export const dotCamera = 2.35

export function viewport(): WindowBox {
  return { x: 0, y: 0, width: 1, height: 1 }
}
export class Camera {
  mode: Mode = 'globe'
  zoom = 1
  panX = 0
  panY = 0
  center: Place = { lon: 0, lat: 0 }
  yaw = -0.46
  tilt = 0.76
  vertical = 1
  box = viewport()
  plane?: Projection
  reset() {
    this.zoom = 1
    this.panX = this.panY = 0
    this.yaw = -0.46
    this.tilt = 0.76
  }
  configure(f: Frame, reset = false) {
    if (reset) this.reset()
    this.plane = f.extent ? windowProjection(f.extent) : undefined
    if (this.plane && this.mode === 'globe') this.mode = 'flat'
    if (!this.plane && this.mode === 'terrain') this.mode = 'globe'
  }
  scene(): Scene {
    const b = this.box
    const aspect = this.mode === 'globe' ? 1 : this.plane ? 4 / 3 : 2
    const fit =
      this.mode === 'terrain'
        ? Math.min(b.width * 0.78, b.height * 1.04)
        : Math.min(b.width, b.height * aspect)
    const size = fit * this.zoom
    return {
      size,
      cx: b.x + b.width / 2 + size * this.panX,
      cy: b.y + b.height / 2 + size * this.panY,
      aspect,
    }
  }
  move(x: number, y: number) {
    const s = this.scene()
    if (this.mode === 'globe') {
      // Arc length of a centre drag in an orthographic view.
      this.center = {
        lon: wrap(
          this.center.lon -
            (x * 118) / (s.size * Math.max(0.26, Math.cos((this.center.lat * Math.PI) / 180))),
        ),
        lat: clamp(this.center.lat + (y * 118) / s.size, -90, 90),
      }
    } else if (this.mode === 'terrain') {
      this.yaw += x * 0.008
      this.tilt = clamp(this.tilt + y * 0.006, 0.12, Math.PI * 0.496)
    } else this.pan(x, y)
  }
  pan(x: number, y: number) {
    const { size, aspect } = this.scene()
    this.panX = clamp(this.panX + x / size, -0.5, 0.5)
    this.panY = clamp(this.panY + y / size, -0.5 / aspect, 0.5 / aspect)
  }
  focus(p: Place) {
    if (this.mode === 'globe') {
      this.center = { ...p }
      return
    }
    if (this.mode === 'terrain') return
    const [u, v] = this.uv(p)
    this.panX = clamp(0.5 - u, -0.5, 0.5)
    this.panY = clamp(0.5 - v, -0.5, 0.5) / this.scene().aspect
  }
  changeZoom(factor: number, around?: Screen) {
    const s = this.scene(),
      anchor = around && this.mode === 'globe' ? this.pick(around) : null
    this.zoom = clamp(this.zoom * factor, 0.66, this.mode === 'terrain' ? 8 : 14)
    const next = this.scene()
    if (!around) return
    if (this.mode === 'globe') {
      // Express the anchor in the new orthographic camera basis. Solve for
      // its latitude first, taking the solution closest to the old centre.
      const x = (2 * (around.x - next.cx)) / next.size
      const y = (2 * (next.cy - around.y)) / next.size
      const z2 = 1 - x * x - y * y
      if (anchor && z2 > 1e-12) {
        const z = Math.sqrt(z2),
          angle = Math.atan2(y, z)
        const a = Math.asin(clamp(Math.sin(anchor.lat * RAD) / Math.hypot(y, z), -1, 1))
        const first = (a - angle) / RAD
        const second = wrap((Math.PI - a - angle) / RAD)
        const valid =
          Math.abs(second) <= 90 && Math.abs(second - this.center.lat) < Math.abs(first - this.center.lat)
        this.center.lat = clamp(valid ? second : first, -90, 90)
        const theta = this.center.lat * RAD
        this.center.lon = wrap(
          anchor.lon - Math.atan2(x, z * Math.cos(theta) - y * Math.sin(theta)) / RAD,
        )
      }
    } else
      this.pan(
        around.x - next.cx - ((around.x - s.cx) * next.size) / s.size,
        around.y - next.cy - ((around.y - s.cy) * next.size) / s.size,
      )
  }
  uv(p: Place) {
    if (!this.plane) return [0.5 + p.lon / 360, 0.5 - p.lat / 180]
    const [x, y] = this.plane.toXY(direction(p))
    return [x / this.plane.spec.width, y / this.plane.spec.height]
  }
  at(u: number, v: number): Place {
    if (!this.plane) return { lon: wrap((u - 0.5) * 360), lat: (0.5 - v) * 180 }
    const { width, height } = this.plane.spec
    return place(this.plane.fromXY(u * width, v * height))
  }
  pick({ x, y }: Screen, mesh?: MeshView): Place | null {
    const { cx, cy, size, aspect } = this.scene()
    if (this.mode === 'globe') {
      const u = (2 * (x - cx)) / size,
        v = (2 * (cy - y)) / size,
        d = 1 - u * u - v * v
      if (d < 0) return null
      const { east, north, up } = basis(this.center)
      return place(plus(plus(scale(east, u), scale(north, v)), scale(up, Math.sqrt(d))))
    }
    if (this.mode === 'flat') {
      const u = 0.5 + (x - cx) / size,
        v = 0.5 + ((y - cy) * aspect) / size
      return u >= 0 && v >= 0 && u <= 1 && v <= 1 ? this.at(u, v) : null
    }
    if (!mesh) return null
    const hit = meshHit(mesh, x, y)
    return hit ? this.at(clamp(hit.x), clamp(hit.y)) : null
  }
  screen(p: Place): Screen | null {
    const { cx, cy, size, aspect } = this.scene()
    if (this.mode === 'globe') {
      const d = direction(p),
        { east, north, up } = basis(this.center)
      if (dot(up, d) < 0) return null
      return { x: cx + (dot(d, east) * size) / 2, y: cy - (dot(d, north) * size) / 2 }
    }
    const [u, v] = this.uv(p)
    return { x: cx + (u - 0.5) * size, y: cy + ((v - 0.5) * size) / aspect }
  }
}

/** One vertex per simulated site. Include optional ocean, river or lake
 * water without changing the terrain or downloaded heights. */
export function buildTile(f: Frame, water: boolean): Tile {
  const { positions: uv, fields: s } = f
  if (!f.extent) throw Error('三维地形需要一个局部窗口')
  let min = Infinity,
    max = -Infinity
  const width = f.extent.width
  const vertices = new Float32Array(3 * s.z.length)
  for (let i = 0; i < s.z.length; i++) {
    const z = !water
      ? s.z[i]
      : s.ocean[i]
        ? 0
        : s.lake[i] > 0.5 && (s.riverDepth?.[i] ?? 0) <= 0.01
          ? (s.solverZ ?? s.z)[i] + s.depth[i]
          : s.z[i] + (s.riverDepth?.[i] ?? 0)
    min = Math.min(min, z)
    max = Math.max(max, z)
    vertices[3 * i] = uv[2 * i]
    vertices[3 * i + 1] = uv[2 * i + 1]
    vertices[3 * i + 2] = z
  }
  const zero = 0.5 * (min + max)
  const limit = clamp(Math.floor((0.7 * width) / Math.max(1, max - min)), 1, 120)
  for (let i = 0; i < s.z.length; i++) vertices[3 * i + 2] = (vertices[3 * i + 2] - zero) / width
  return { vertices, zero, min, max, scale: 1 / width, limit, water }
}
export function initialVertical(tile: Tile) {
  return clamp(
    Math.round(0.21 / Math.max(0.001, tile.scale * (tile.max - tile.min))),
    1,
    Math.min(tile.limit, 38),
  )
}
export function projector(c: Camera) {
  const { cx, cy, size } = c.scene(),
    ca = Math.cos(c.yaw),
    sa = Math.sin(c.yaw),
    cb = Math.cos(c.tilt),
    sb = Math.sin(c.tilt),
    v = c.vertical
  return (u: number, w: number, elevation: number) => {
    const x = u - 0.5,
      y = (w - 0.5) * 0.75,
      z = elevation * v
    const right = ca * x - sa * y,
      front = sa * x + ca * y
    const down = front * sb - z * cb,
      near = front * cb + z * sb,
      inv = 1 / (1 - near / dotCamera)
    return { x: cx + size * right * inv, y: cy + size * down * inv, inv }
  }
}
export interface MeshView {
  points: Float32Array
  vertices: Float32Array
  indices: Uint32Array
}
export function projectedMesh(c: Camera, tile: Tile, indices: Uint32Array): MeshView {
  const project = projector(c),
    v = tile.vertices
  const points = new Float32Array(v.length)
  for (let k = 0; k < v.length; k += 3) {
    const { x, y, inv } = project(v[k], v[k + 1], v[k + 2])
    points[k] = x
    points[k + 1] = y
    points[k + 2] = inv
  }
  return { points, vertices: v, indices }
}
export function meshHit({ points: p, vertices: v, indices: t }: MeshView, x: number, y: number) {
  let depth = 0,
    hit = null
  for (let k = 0; k < t.length; k += 3) {
    const a = 3 * t[k],
      b = 3 * t[k + 1],
      c = 3 * t[k + 2]
    const dx = x - p[a],
      dy = y - p[a + 1],
      bx = p[b] - p[a],
      by = p[b + 1] - p[a + 1],
      cx = p[c] - p[a],
      cy = p[c + 1] - p[a + 1]
    const det = bx * cy - by * cx
    if (Math.abs(det) < 1e-8) continue
    const r = (dx * cy - dy * cx) / det,
      s = (dy * bx - dx * by) / det
    if (r < -1e-5 || s < -1e-5 || r + s > 1.00001) continue
    const aa = (1 - r - s) * p[a + 2],
      bb = r * p[b + 2],
      cc = s * p[c + 2],
      d = aa + bb + cc
    if (d <= depth) continue
    depth = d
    hit = {
      x: (aa * v[a] + bb * v[b] + cc * v[c]) / d,
      y: (aa * v[a + 1] + bb * v[b + 1] + cc * v[c + 1]) / d,
      inv: d,
    }
  }
  return hit
}
