import type { Mesh } from '../engine/mesh.ts'
import {
  type Place,
  type Vec,
  type Projection,
  type WindowSpec,
  clamp,
  direction,
  place,
  vec,
  windowProjection,
} from '../planet/geo.ts'
import { type Sphere, type Blend, blend, locate, dominant } from '../planet/sphere.ts'
import type { Landscape } from '../planet/world.ts'
import type { ChannelTerrain } from './section.ts'

export interface Domain extends Landscape {
  rim?: Uint8Array
  readonly channel?: ChannelTerrain
  projection?: Projection
  level?: number
  locked?: Uint8Array
  grade?: { floor: Float64Array; ceiling: Float64Array }
  sedimentInput?: Float64Array
  waterInput?: Float64Array
}
export const widths = [0, 1_200_000, 120_000, 12_000, 1200]
export const scaleNames = ['星球', '大区', '区域', '局部', '地块']
export const MAX_LEVEL = widths.length - 1
export interface WindowPlan {
  level: number
  spec: WindowSpec
  projection: Projection
  /** Upper left position in parent metres for a planar parent. */
  x0: number
  y0: number
  center: Place
}

/** Descendants retain the same tangent plane and axes. A clipped centre keeps
 * the complete child inside its parent, including when the user selects a corner. */
export function plan(
  parent: Pick<Domain, 'projection' | 'level'>,
  where: Place,
  radius: number,
): WindowPlan {
  const level = (parent.level ?? 0) + 1
  if (level > MAX_LEVEL || !Number.isFinite(where.lon) || !(Math.abs(where.lat) <= 90))
    throw Error('定位坐标或地图层级无效')
  const width = widths[level],
    height = 0.75 * width
  let spec: WindowSpec,
    x0 = 0,
    y0 = 0
  if (!parent.projection) spec = { lon: where.lon, lat: where.lat, width, height, radius }
  else {
    const p = parent.projection.spec
    const [x, y] = parent.projection.toXY(direction(where))
    if (x < -1e-5 || x > p.width + 1e-5 || y < -1e-5 || y > p.height + 1e-5) throw Error('选点超出父地图')
    x0 = clamp(x - width * 0.5, 0, p.width - width)
    y0 = clamp(y - height * 0.5, 0, p.height - height)
    spec = {
      ...p,
      width,
      height,
      offsetX: (p.offsetX ?? 0) + x0 + (width - p.width) * 0.5,
      offsetY: (p.offsetY ?? 0) + y0 + (height - p.height) * 0.5,
    }
  }
  const projection = windowProjection(spec)
  return { level, spec, projection, x0, y0, center: place(projection.fromXY(width / 2, height / 2)) }
}
export function nodePosition(domain: Domain, i: number): Vec {
  const m = domain.mesh
  return domain.projection
    ? domain.projection.fromXY(m.xy[2 * i], m.xy[2 * i + 1])
    : vec((m as Sphere).xyz, i)
}

/** Index triangles in bins for random access. The rectangular mesh has constrained
 * perimeter sites and exactly covers its window, so lookup never clamps to a corner. */
export function planarLocator(m: Pick<Mesh, 'width' | 'height' | 'n' | 'triangles' | 'xy'>) {
  const { width, height, n, triangles: t, xy } = m
  const cell = Math.sqrt((width * height) / n) * 2.2
  const cols = Math.ceil(width / cell) + 1,
    rows = Math.ceil(height / cell) + 1
  const bins = Array.from({ length: cols * rows }, () => [] as number[])
  const xf = (i: number) => xy[2 * i],
    yf = (i: number) => xy[2 * i + 1]
  for (let k = 0; k < t.length; k += 3) {
    const a = t[k],
      b = t[k + 1],
      c = t[k + 2]
    const left = Math.floor(Math.min(xf(a), xf(b), xf(c)) / cell),
      right = Math.floor(Math.max(xf(a), xf(b), xf(c)) / cell)
    const top = Math.floor(Math.min(yf(a), yf(b), yf(c)) / cell),
      bottom = Math.floor(Math.max(yf(a), yf(b), yf(c)) / cell)
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) bins[i + cols * j].push(k)
  }
  return (x: number, y: number, w: Blend) => {
    if (x < -1e-5 || y < -1e-5 || x > width + 1e-5 || y > height + 1e-5) return false
    x = clamp(x, 0, width)
    y = clamp(y, 0, height)
    const list = bins[Math.floor(x / cell) + cols * Math.floor(y / cell)]
    for (const t0 of list) {
      const a = t[t0],
        b = t[t0 + 1],
        c = t[t0 + 2]
      const u = xf(a) - xf(c),
        v = yf(a) - yf(c),
        r = xf(b) - xf(c),
        s = yf(b) - yf(c)
      const det = u * s - v * r,
        dx = x - xf(c),
        dy = y - yf(c)
      const pa = (dx * s - dy * r) / det,
        pb = (u * dy - v * dx) / det,
        pc = 1 - pa - pb
      if (Math.min(pa, pb, pc) >= -1e-8) {
        w.i = a
        w.j = b
        w.k = c
        const total = Math.max(0, pa) + Math.max(0, pb) + Math.max(0, pc)
        w.a = Math.max(0, pa) / total
        w.b = Math.max(0, pb) / total
        w.c = Math.max(0, pc) / total
        return true
      }
    }
    return false
  }
}

export function sampler(parent: Domain, win: WindowPlan) {
  const planar = parent.projection ? planarLocator(parent.mesh) : undefined
  const w = blend()
  let hint = -1
  return (x: number, y: number) => {
    if (planar) {
      if (!planar(x + win.x0, y + win.y0, w)) throw Error('父图未覆盖子图采样点')
    } else hint = locate(parent.mesh as Sphere, win.projection.fromXY(x, y), w, hint)
    return w
  }
}

export function nodeAt(parent: Domain, where: Place) {
  const p = direction(where),
    w = blend()
  if (parent.projection) {
    const [x, y] = parent.projection.toXY(p)
    if (!planarLocator(parent.mesh)(x, y, w)) return -1
  } else locate(parent.mesh as Sphere, p, w)
  return dominant(w)
}

/** Clip a directed segment to the closed rectangle. Return original parameters. */
export function clip(
  x: number,
  y: number,
  u: number,
  v: number,
  width: number,
  height: number,
): [number, number] | null {
  if (!Number.isFinite(x + y + u + v)) return null
  let a = 0,
    b = 1
  for (let k = 0; k < 2; k++) {
    const p = k ? y : x,
      d = k ? v - y : u - x,
      max = k ? height : width
    if (Math.abs(d) < 1e-12) {
      if (p < 0 || p > max) return null
      continue
    }
    const s = -p / d,
      t = (max - p) / d
    a = Math.max(a, Math.min(s, t))
    b = Math.min(b, Math.max(s, t))
    if (a >= b - 1e-11) return null
  }
  return [a, b]
}
