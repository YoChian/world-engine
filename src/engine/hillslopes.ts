import { type State, surface } from './fields.ts'
import type { Mesh } from './mesh.ts'

/** Intersect each planar bisector with the domain and the other bisectors of
 * its owner. Zero-length faces arise on the hull of a clipped triangulation. */
export function faceWidths(m: Mesh) {
  if (m.dual) return m.dual
  const { xy, width, height, offsets, neighbors, lengths } = m
  const result = new Float64Array(neighbors.length)
  for (let i = 0; i < m.n; i++) {
    const x = xy[2 * i],
      y = xy[2 * i + 1]
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      if (j < i) continue
      const px = 0.5 * (xy[2 * j] - x),
        py = 0.5 * (xy[2 * j + 1] - y)
      const u = (-2 * py) / lengths[e],
        v = (2 * px) / lengths[e]
      let low = -Infinity,
        high = Infinity
      const clip = (a: number, b: number) => {
        if (a > 1e-12) high = Math.min(high, b / a)
        else if (a < -1e-12) low = Math.max(low, b / a)
        else if (b < 0) high = -Infinity
      }
      clip(-u, x + px)
      clip(u, width - x - px)
      clip(-v, y + py)
      clip(v, height - y - py)
      for (let k = offsets[i]; k < offsets[i + 1]; k++)
        if (k !== e) {
          const t = neighbors[k],
            dx = xy[2 * t] - x,
            dy = xy[2 * t + 1] - y
          clip(u * dx + v * dy, 0.5 * (dx * dx + dy * dy) - dx * px - dy * py)
        }
      const w = Math.max(0, high - low)
      result[e] = w
      for (let k = offsets[j]; k < offsets[j + 1]; k++)
        if (neighbors[k] === i) {
          result[k] = w
          break
        }
    }
  }
  m.dual = result
  return result
}

export function slopeWork(m: Mesh) {
  const arr = () => new Float64Array(m.n)
  return {
    faces: faceWidths(m),
    factor: new Float64Array(m.neighbors.length),
    sum: arr(),
    gain: arr(),
    loss: arr(),
  }
}

/** Nonlinear creep plus failure above a threshold. Every pair exchanges the same
 * volume. A local row-sum limiter keeps the update in the neighboring height range.
 */
export function hillslopes(
  m: Mesh,
  s: State,
  dt: number,
  work: ReturnType<typeof slopeWork>,
  diffusivity = 0.016,
  critical = 0.78,
  locked?: Uint8Array,
) {
  if (!(dt > 0 && critical > 0 && diffusivity >= 0)) throw Error('无效的坡面参数')
  if (!diffusivity) return 0
  const { neighbors, offsets, lengths, n, area } = m
  const { sum, gain, loss, factor, faces } = work
  const { z } = s
  sum.fill(0)
  gain.fill(0)
  loss.fill(0)
  factor.fill(0)
  for (let i = 0; i < n; i++) {
    if (locked?.[i]) continue
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      const j = neighbors[e]
      if (j <= i || locked?.[j] || !faces[e] || Math.max(z[i], z[j]) <= 0) continue
      const slope = Math.abs(z[i] - z[j]) / lengths[e]
      const relative = slope / critical
      const regular = (diffusivity * dt * faces[e]) / lengths[e] / Math.max(0.04, 1 - relative * relative)
      const failure = relative > 1 ? 0.38 * (1 - 1 / relative) * Math.min(area[i], area[j]) : 0
      const value = regular + failure
      factor[e] = value
      sum[i] += value
      sum[j] += value
    }
  }
  for (let i = 0; i < n; i++) sum[i] = Math.min(1, (0.44 * area[i]) / (sum[i] || 1))
  for (let i = 0; i < n; i++)
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      if (!factor[e]) continue
      const j = neighbors[e]
      const volume = factor[e] * Math.min(sum[i], sum[j]) * Math.abs(z[i] - z[j])
      if (z[i] > z[j]) {
        gain[j] += volume
        loss[i] += volume
      } else {
        gain[i] += volume
        loss[j] += volume
      }
    }
  let rock = 0
  for (let i = 0; i < n; i++) {
    const removed = loss[i] / area[i],
      loose = Math.min(removed, s.sediment[i])
    const fresh = removed - loose
    s.bed[i] -= fresh
    s.eroded[i] += fresh
    s.sediment[i] = s.sediment[i] - loose + gain[i] / area[i]
    rock += fresh * area[i]
  }
  surface(s)
  return rock
}
