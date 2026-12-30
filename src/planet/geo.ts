import * as portable from './math.ts'
/** Cartesian X points at longitude zero, Y at +90°, Z at the north pole. */
export type Vec = [number, number, number]
export interface Place {
  lon: number
  lat: number
}
export const RAD = Math.PI / 180
export const EARTH = 6371008.8
export const TAU = 2 * Math.PI
export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const vec = (p: ArrayLike<number>, i: number): Vec => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
export const norm = (a: Vec) => Math.sqrt(dot(a, a))
export function unit(a: Vec): Vec {
  const l = norm(a)
  if (!(l > 0)) throw Error('方向向量不可为零')
  return scale(a, 1 / l)
}
export const arc = (a: Vec, b: Vec) => portable.atan2(norm(cross(a, b)), dot(a, b))
export const wrap = (lon: number) => lon - 360 * Math.floor((lon + 180) / 360)
export function direction({ lon, lat }: Place): Vec {
  const h = portable.cos(lat * RAD)
  return [h * portable.cos(lon * RAD), h * portable.sin(lon * RAD), portable.sin(lat * RAD)]
}
export const place = ([x, y, z]: Vec): Place => ({
  lon: wrap(portable.atan2(y, x) / RAD),
  lat: portable.atan2(z, portable.hypot(x, y)) / RAD,
})
export function basis(center: Place) {
  const up = direction(center)
  const east: Vec = [-portable.sin(center.lon * RAD), portable.cos(center.lon * RAD), 0]
  return { up, east, north: cross(up, east) }
}
export type Basis = ReturnType<typeof basis>
export function randomUnit(random: () => number): Vec {
  const z = 2 * random() - 1,
    l = TAU * random(),
    r = Math.sqrt(Math.max(0, 1 - z * z))
  return [r * portable.cos(l), r * portable.sin(l), z]
}
/** Row-major rotation matrix for a finite right-handed rotation in radians. */
export function rotation(axis: Vec, angle: number): Float64Array {
  const [x, y, z] = unit(axis),
    c = portable.cos(angle),
    s = portable.sin(angle),
    d = 1 - c
  return Float64Array.of(
    c + d * x * x,
    d * x * y - s * z,
    d * x * z + s * y,
    d * y * x + s * z,
    c + d * y * y,
    d * y * z - s * x,
    d * z * x - s * y,
    d * z * y + s * x,
    c + d * z * z,
  )
}
export function rotate(r: ArrayLike<number>, [x, y, z]: Vec): Vec {
  return [r[0] * x + r[1] * y + r[2] * z, r[3] * x + r[4] * y + r[5] * z, r[6] * x + r[7] * y + r[8] * z]
}
/** Gnomonic plane. Straight lines represent great circles. Coordinates in metres, y increases south. */
export interface WindowSpec extends Place {
  width: number
  height: number
  radius: number
  offsetX?: number
  offsetY?: number
}
export function windowProjection(spec: WindowSpec) {
  const { width, height, radius, offsetX = 0, offsetY = 0 } = spec
  const { up, east, north } = basis(spec)
  const fromXY = (x: number, y: number): Vec =>
    unit(
      plus(
        scale(up, radius),
        plus(scale(east, x - width / 2 + offsetX), scale(north, height / 2 - y - offsetY)),
      ),
    )
  const toXY = (p: Vec): [number, number] => {
    const d = dot(up, p)
    if (d <= 0) return [Infinity, Infinity]
    const k = radius / d
    return [width / 2 + dot(p, east) * k - offsetX, height / 2 - dot(p, north) * k - offsetY]
  }
  return { spec, up, east, north, toXY, fromXY }
}
export type Projection = ReturnType<typeof windowProjection>
