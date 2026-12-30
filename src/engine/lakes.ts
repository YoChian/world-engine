import type { Mesh } from './mesh.ts'
import type { Flow } from './hydrology.ts'

interface Reservoir {
  cells: number[]
  floor: number
  spill: number
  demand: number
}
/** Each connected subtree on the priority-flood flat feeds one sill. The spill
 * elevation is a topological upper bound, distinct from the water surface. */
export function reservoirs(m: Mesh, f: Flow, z: Float64Array, deficit: Float64Array) {
  if (deficit.length !== m.n) throw Error('湖面蒸发场大小不符')
  const root = new Int32Array(m.n).fill(-1)
  const table = new Map<number, Reservoir>()
  const rim = new Float64Array(m.n)
  const { level, receiver, ocean } = f
  for (const i of f.order) {
    if (ocean[i] || level[i] <= z[i] || receiver[i] < 0 || f.lakeDepth[i] > 0) continue
    const j = receiver[i]
    root[i] = root[j] >= 0 && level[j] === level[i] ? root[j] : i
    if (root[i] === i) table.set(i, { cells: [], floor: z[i], spill: level[i], demand: 0 })
    const r = table.get(root[i])!
    r.floor = Math.min(z[i], r.floor)
    r.cells.push(i)
    // Approximate inundated fraction within a Voronoi cell by a sloping bowl.
    let rise = 0,
      count = 0
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const dz = z[m.neighbors[e]] - z[i]
      if (dz > 0) {
        rise += dz
        count++
      }
    }
    rim[i] = Math.max(0.01, count ? (0.5 * rise) / count : 0.01)
    if (!Number.isFinite(deficit[i]) || deficit[i] < 0) throw Error('无效的湖面蒸发亏缺')
    r.demand += m.area[i] * deficit[i] * Math.min(1, (level[i] - z[i]) / rim[i])
  }
  // Called once per receiving sill AFTER all its contributors have been visited.
  return (i: number) => {
    const r = table.get(i)
    if (!r) return
    const q = f.discharge[i]
    const loss = Math.min(q, r.demand)
    f.absorbed[i] = loss
    f.lakeLoss += loss
    f.discharge[i] -= loss
    let stage = r.spill
    if (!q) stage = r.floor
    else if (q < r.demand) {
      let low = r.floor,
        high = r.spill
      for (let t = 0; t < 32; t++) {
        const h = 0.5 * (low + high)
        let demand = 0
        for (const j of r.cells)
          demand += m.area[j] * deficit[j] * Math.min(1, Math.max(0, (h - z[j]) / rim[j]))
        if (demand > q) high = h
        else low = h
      }
      stage = (low + high) * 0.5
    }
    for (const j of r.cells) {
      const d = (f.lakeDepth[j] = Math.max(0, stage - z[j]))
      f.lakeFraction[j] = Math.min(1, d / rim[j])
    }
  }
}
