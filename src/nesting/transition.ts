import type { Mesh } from '../engine/mesh.ts'
import { faceWidths } from '../engine/hillslopes.ts'
import { exp } from '../planet/math.ts'

/** Taper fine and coarse features on their own scales. The low pass is
 * three simultaneous relaxations on the undirected Voronoi conductance
 * graph. All detail removed by the low pass goes into the fine band. */
export function blendRelief(m: Mesh, spacing: number, raw: Float64Array) {
  const { n, xy, width, height, neighbors, offsets, lengths } = m
  const faces = faceWidths(m)
  let low = raw.slice(),
    next = new Float64Array(n)
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      let sum = 0,
        weight = 0
      for (let k = offsets[i]; k < offsets[i + 1]; k++) {
        const w = faces[k] / lengths[k]
        sum += w * low[neighbors[k]]
        weight += w
      }
      next[i] = weight > 0 ? low[i] * 0.35 + (sum / weight) * 0.65 : low[i]
    }
    ;[low, next] = [next, low]
  }
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i],
      y = xy[2 * i + 1]
    const d = Math.max(0, Math.min(x, width - x, y, height - y) / spacing)
    if (d >= 21) continue // both Gaussian tails round away in double precision
    const coarse = 1 - exp(-Math.PI * (d / 6) ** 2)
    const fine = 1 - exp(-Math.PI * (d / 3) ** 2)
    raw[i] = low[i] * coarse + (raw[i] - low[i]) * fine
  }
}
