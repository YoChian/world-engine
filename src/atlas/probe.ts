import type { Frame } from './frame.ts'
import type { Camera, Tile } from './camera.ts'
import { type Place, direction, clamp, dot, cross, vec } from '../planet/geo.ts'
import { type Blend, dominant, mix } from '../planet/sphere.ts'
import { globeHeight } from '../planet/interpolation.ts'

/** Locate a point in the actual mesh. Continuous values are interpolated,
 * channel and plate attributes always refer to one named site. */
export function locateFrame(
  frame: Frame,
  camera: Camera,
  site: Place,
): (Blend & { nearest?: number }) | null {
  if (!(Math.abs(site.lon) <= 180 && Math.abs(site.lat) <= 90)) return null
  const t = frame.triangles
  if (frame.xyz) {
    const p = direction(site),
      xyz = frame.xyz
    let near = 0,
      dist = -Infinity
    for (let i = 0; i < xyz.length; i += 3) {
      const d = xyz[i] * p[0] + xyz[i + 1] * p[1] + xyz[i + 2] * p[2]
      if (d > dist) {
        near = i / 3
        dist = d
      }
    }
    for (let pass = 0; pass < 2; pass++)
      for (let f = 0; f < t.length; f += 3) {
        const i = t[f],
          j = t[f + 1],
          k = t[f + 2]
        if (pass === 0 && i !== near && j !== near && k !== near) continue
        const u = vec(xyz, i),
          v = vec(xyz, j),
          w = vec(xyz, k)
        const a = dot(p, cross(v, w)),
          b = dot(p, cross(w, u)),
          c = dot(p, cross(u, v))
        if (Math.min(a, b, c) < -1e-12) continue
        const sum = a + b + c
        if (sum > 1e-12) return { i, j, k, a: a / sum, b: b / sum, c: c / sum, nearest: near }
      }
    return null
  }
  const uv = frame.positions
  const [x, y] = camera.uv(site)
  for (let f = 0; f < t.length; f += 3) {
    const i = t[f],
      j = t[f + 1],
      k = t[f + 2]
    const u = uv[2 * i],
      v = uv[2 * i + 1],
      bx = uv[2 * j] - u,
      by = uv[2 * j + 1] - v,
      cx = uv[2 * k] - u,
      cy = uv[2 * k + 1] - v
    const det = bx * cy - by * cx
    if (Math.abs(det) < 1e-16) continue
    const b = ((x - u) * cy - (y - v) * cx) / det,
      c = ((y - v) * bx - (x - u) * by) / det,
      a = 1 - b - c
    if (Math.min(a, b, c) >= -1e-5) {
      const sum = clamp(b) + clamp(c) + clamp(a)
      return { i, j, k, a: clamp(a) / sum, b: clamp(b) / sum, c: clamp(c) / sum }
    }
  }
  return null
}
export function readSite(f: Frame, c: Camera, site: Place) {
  const w = locateFrame(f, c, site)
  if (!w) return null
  const i = dominant(w),
    cell = w.nearest ?? i,
    s = f.fields,
    t = f.tectonics
  const z = f.xyz ? globeHeight(w, s.z) : mix(w, s.z)
  const orig = s.solverZ ?? s.z
  const solverZ = s.solverZ ? mix(w, orig) : z
  const above = (orig[w.i] > 0 ? w.a : 0) + (orig[w.j] > 0 ? w.b : 0) + (orig[w.k] > 0 ? w.c : 0)
  const marine = solverZ <= 0 && mix(w, s.ocean) > 0 && 2 * mix(w, s.ocean) >= 1 - above
  const d = s.riverDepth,
    q = s.riverFlow
  const water = d ? mix(w, d) : 0
  const river = !marine && water > 0.01
  const lake = !marine && !river && mix(w, s.lake) > 0.5
  const channelQ =
    river && d && q ? (w.a * d[w.i] * q[w.i] + w.b * d[w.j] * q[w.j] + w.c * d[w.k] * q[w.k]) / water : 0
  const land = [w.i, w.j, w.k].find((j) => s.biome[j] > 0 && s.biome[j] < 12)
  const bi = marine
    ? 0
    : lake
      ? 12
      : s.biome[i] === 0 || s.biome[i] === 12
        ? s.biome[land ?? i]
        : s.biome[i]
  return {
    i,
    w,
    z,
    bi,
    marine,
    lake,
    river,
    solverZ,
    channelQ,
    depth: marine ? -z : lake ? mix(w, s.depth) + solverZ - z : river ? water : 0,
    temperature: mix(w, s.temperature),
    rain: mix(w, s.rain),
    runoff: mix(w, s.runoff),
    q: s.q[i],
    fraction: s.share[i],
    directed: s.receiver[i] >= 0,
    evap: mix(w, s.evap),
    rock: mix(w, s.rock),
    eroded: mix(w, s.eroded),
    sediment: mix(w, s.sediment),
    uplift: mix(w, s.uplift),
    wind: Math.hypot(f.wind[2 * i], f.wind[2 * i + 1]),
    plate: t ? t.plate[cell] + 1 : null,
    age: t && mix(w, t.continental) < 0.5 ? mix(w, t.age) : null,
    speed: t ? Math.hypot(t.motion[2 * cell], t.motion[2 * cell + 1]) : null,
  }
}
export type Sample = NonNullable<ReturnType<typeof readSite>>
export function tileElevation(t: Tile, w: Blend) {
  const v = t.vertices
  return w.a * v[3 * w.i + 2] + w.b * v[3 * w.j + 2] + w.c * v[3 * w.k + 2]
}
