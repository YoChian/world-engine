import type { Patch } from '../nesting/patch.ts'
import { marineTargets } from '../nesting/transfer.ts'
import { YEAR } from '../engine/fields.ts'

/** Independent audit, using the solved water mask. A zero-altitude point
 * source on land alone never qualifies as receiving sea. */
export function estuaries(p: Patch) {
  const { mesh: m, state: s, flow: f, rim, inherited: base } = p
  const mouths = marineTargets(p.reaches)
  if (!mouths.size) return { outlets: 0, isolated: 0, flux: 0, disconnected: 0, peak: 0 }
  const open = new Uint8Array(m.n),
    queue: number[] = []
  for (let i = 0; i < m.n; i++)
    if (f.ocean[i] && s.z[i] < 0 && (rim[i] || (base.parentSea[i] && base.height[i] < -1650))) {
      open[i] = 1
      queue.push(i)
    }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k]
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      if (f.ocean[j] && s.z[j] < 0 && !open[j]) {
        open[j] = 1
        queue.push(j)
      }
    }
  }
  let isolated = 0,
    flux = 0,
    disconnected = 0,
    peak = 0
  for (const i of mouths) {
    const q = f.discharge[i] / YEAR
    flux += q
    let ok = !!open[i]
    if (f.ocean[i])
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) if (open[m.neighbors[e]]) ok = true
    if (!ok) {
      isolated++
      disconnected += q
      peak = Math.max(q, peak)
    }
  }
  return { outlets: mouths.size, isolated, flux, disconnected, peak }
}
