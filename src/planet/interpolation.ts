import * as portable from './math.ts'
import type { Blend } from './sphere.ts'

/** Interpolate a coarse cell that straddles a continental margin in bounded
 * vertical coordinates. This prevents one abyssal vertex at -5 km from moving
 * the shoreline right on top of a coastal plain only tens of metres high. */
export function shoreline(land: number, sea: number) {
  if (land <= 0) return 0
  if (sea >= 0) return 1
  const above = portable.atan(land / 94),
    below = portable.atan(-sea / 260)
  return above / (above + below)
}
export function littoral(land: number, sea: number, wet: number) {
  const coast = shoreline(land, sea)
  if (wet <= 0) return land
  if (wet >= 1) return sea
  if (wet < coast) return land * portable.pow(1 - wet / coast, 1.35)
  // The continental slope flattens into the deep basin. A simple power
  // law is steepest exactly on the opposite edge, drawing a false scarp
  // along each coarse triangle wherever the third vertex is dry.
  const t = (wet - coast) / (1 - coast)
  return sea * (t * t * (3 - 2 * t))
}
export function globeHeight(w: Blend, z: ArrayLike<number>) {
  const { i, j, k, a, b, c } = w
  const p = z[i],
    q = z[j],
    r = z[k]
  const height = p * a + q * b + r * c
  if ((p >= 0 && q >= 0 && r >= 0) || (p <= 0 && q <= 0 && r <= 0)) return height
  const wet = (p < 0 ? a : 0) + (q < 0 ? b : 0) + (r < 0 ? c : 0)
  if (wet < 1e-10 || wet > 1 - 1e-10) return height
  const low = (p < 0 ? p * a : 0) + (q < 0 ? q * b : 0) + (r < 0 ? r * c : 0)
  return littoral((height - low) / (1 - wet), low / wet, wet)
}
