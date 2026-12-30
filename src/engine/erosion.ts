import type { Mesh } from './mesh.ts'
import type { Flow } from './hydrology.ts'
import type { State, Params } from './fields.ts'

export function scratch(n: number) {
  return { load: new Float64Array(n), cutSurface: new Float64Array(n) }
}

/** Implicit stream power, slope exponent 1. Dissolved load and porosity are omitted.
 * Quantities sent along edges are solid volumes per substep, never thicknesses.
 */
export function erode(
  m: Mesh,
  s: State,
  p: Params,
  f: Flow,
  dt: number,
  work: ReturnType<typeof scratch>,
) {
  const { load, cutSurface } = work
  const { z, bed, sediment, eroded, resistance } = s
  const { order, discharge, receiver, length, level, weights } = f
  const { offsets, neighbors, lengths } = m
  const single = p.routing === 'single'
  load.fill(0)
  // Implicit downstream elevation avoids cutting a channel below its own receiver.
  for (let k = 0; k < m.n; k++) {
    const i = order[k],
      j = receiver[i]
    cutSurface[i] = z[i]
    if (j < 0 || level[i] > z[i] || discharge[i] === 0) continue
    let r = 0,
      fall = 0
    if (single) {
      // Retain the arithmetic of the v0.1.0 control.
      fall = z[i] - Math.max(0, cutSurface[j])
      r = (dt * 8e-6 * p.erodibility * Math.sqrt(discharge[i])) / length[i]
    } else {
      // Combine all terms before solving once for the node, never cut once per branch.
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        if (!weights[e]) continue
        const t = neighbors[e]
        const base = level[t] > z[t] ? level[t] : cutSurface[t]
        if (z[i] <= base) continue
        const factor = (dt * 8e-6 * p.erodibility * Math.sqrt(discharge[i] * weights[e])) / lengths[e]
        r += factor
        fall += factor * (z[i] - base)
      }
      if (!r) continue
      fall /= r
    }
    if (fall <= 0) continue
    const loose = Math.min(sediment[i], (fall * r) / (1 + r))
    // Spend only the remaining fraction of the timestep on exposed bedrock.
    const used = loose === 0 ? 0 : loose / Math.max(1e-12, (fall - loose) * r)
    const b = (r * Math.max(0, 1 - used)) / resistance[i]
    const rock = loose < sediment[i] ? 0 : ((fall - loose) * b) / (1 + b)
    bed[i] -= rock
    eroded[i] += rock
    sediment[i] -= loose
    cutSurface[i] = z[i] - rock - loose
    load[i] = (rock + loose) * m.area[i]
  }
  // Move material downstream. Low gradients promote settling; submerged outlets export the rest.
  for (let k = m.n - 1; k >= 0; k--) {
    const i = order[k],
      j = receiver[i]
    if (j < 0) {
      s.exported += load[i]
      continue
    }
    if (!load[i]) continue
    let slope = 0
    if (single) {
      slope = Math.max(0, cutSurface[i] - Math.max(0, cutSurface[j])) / length[i]
    } else {
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        if (!weights[e]) continue
        const t = neighbors[e]
        const base = level[t] > z[t] ? level[t] : cutSurface[t]
        slope += (weights[e] * Math.max(0, cutSurface[i] - base)) / lengths[e]
      }
    }
    const fraction =
      1 -
      Math.exp((-p.settling * 0.35) / (1 + (slope / 0.025) ** 2) / (1 + Math.sqrt(discharge[i] / 15e6)))
    const space = Math.max(0, level[i] - z[i]) + Math.min(20, dt * 0.004)
    const trapped = Math.min(load[i] * fraction, space * m.area[i])
    sediment[i] += trapped / m.area[i]
    const outbound = load[i] - trapped
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      if (weights[e]) load[neighbors[e]] += outbound * weights[e]
    }
  }
}
