import { type Mesh, prng, relaxMesh } from './mesh.ts'
import type { Flow } from './hydrology.ts'
import { YEAR } from './fields.ts'

/** Discharge-selected guide samples in XY metres. No observed channel geometry is used. */
export function channelSites(m: Mesh, flow: Flow, thresholdM3s: number, maxInterval: number) {
  if (!(maxInterval > 0 && thresholdM3s > 0)) throw Error('无效的河流筛选参数')
  const xy: number[] = []
  for (let i = 0; i < m.n; i++) {
    if (flow.discharge[i] < thresholdM3s * YEAR) continue
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      if (flow.discharge[i] * flow.weights[e] < thresholdM3s * YEAR) continue
      const j = m.neighbors[e]
      const n = Math.max(1, Math.ceil(m.lengths[e] / maxInterval))
      for (let a = 0; a < n; a++) {
        const t = (a + 0.5) / n
        xy.push(m.xy[i * 2] * (1 - t) + m.xy[j * 2] * t, m.xy[i * 2 + 1] * (1 - t) + m.xy[j * 2 + 1] * t)
      }
    }
  }
  return xy
}

/** Density thinning around guide points in a local projection. The bin grid is only an index.
 * Emit sites at uniform random positions, then relax, avoiding lattice alignment in drainage.
 */
export function refineNear(
  mesh: Mesh,
  guides: ArrayLike<number>,
  seed: number,
  fine: number,
  inner: number,
  outer: number,
  maxNodes = Infinity,
) {
  const { width, height, n } = mesh
  if (
    !Number.isFinite(fine) ||
    fine <= 0 ||
    !(outer > inner && inner >= 0) ||
    guides.length % 2 !== 0 ||
    !(maxNodes >= n)
  )
    throw Error('无效的网格加密设置')
  const columns = Math.ceil(width / outer) + 3
  const bins = new Map<number, number[]>()
  const key = (x: number, y: number) => Math.floor(x / outer) + columns * Math.floor(y / outer)
  for (let g = 0; g < guides.length; g += 2) {
    const k = key(guides[g], guides[g + 1])
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k)!.push(g)
  }
  if (!bins.size) return mesh
  const extra = Math.round((width * height) / (fine * fine) - n)
  if (extra <= 0 || maxNodes === n) return mesh
  if (extra > 5e6) throw Error('细化采样范围过大')
  const rand = prng(seed ^ 0x71245c93)
  const xy = Array.from(mesh.xy)
  const offsets = [-1 - columns, -columns, 1 - columns, -1, 0, 1, columns - 1, columns, columns + 1]
  for (let p = 0; p < extra && xy.length < maxNodes * 2; p++) {
    const x = rand() * width,
      y = rand() * height,
      k = key(x, y)
    let d2 = outer ** 2
    for (const dk of offsets) {
      const group = bins.get(k + dk)
      if (!group) continue
      for (const g of group) {
        d2 = Math.min(d2, (guides[g] - x) ** 2 + (guides[g + 1] - y) ** 2)
        if (d2 <= inner * inner) break
      }
      if (d2 <= inner * inner) break
    }
    const v = Math.min(1, (outer - Math.sqrt(d2)) / (outer - inner))
    if (rand() < v * v * (3 - 2 * v)) xy.push(x, y)
  }
  if (xy.length === n * 2) return mesh
  return relaxMesh(Float64Array.from(xy), width, height)
}
