import type { Mesh } from './mesh.ts'
import type { Flow } from './hydrology.ts'
import type { State, Params } from './fields.ts'

export function scratch(n: number) {
  const array = () => new Float64Array(n)
  return { load: array(), cutSurface: array(), outgoing: array(), rock: 0, marine: 0, external: 0 }
}

export interface SedimentOptions {
  exp?: typeof Math.exp
  /** Solid volume carried across a parent window edge, m³/yr. */
  source?: Float64Array
  /** Settle a portion of the river plume into shallow receiving water. */
  shelf?: boolean
  /** Preserve externally prescribed rim heights. */
  locked?: Uint8Array
  grade?: { floor: Float64Array; ceiling: Float64Array }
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
  options: SedimentOptions = {},
) {
  const { load, cutSurface } = work
  const exp = options.exp ?? Math.exp
  const { z, bed, sediment, eroded, resistance } = s
  const { order, discharge, receiver, length, level, weights } = f
  const { offsets, neighbors, lengths } = m
  const single = p.routing === 'single'
  load.fill(0)
  work.outgoing.fill(0)
  work.rock = work.external = work.marine = 0
  if (options.source) {
    if (options.source.length !== m.n) throw Error('泥沙边界长度不符')
    for (let i = 0; i < m.n; i++) {
      if (!Number.isFinite(options.source[i]) || options.source[i] < 0) throw Error('输入泥沙必须非负')
      load[i] = options.source[i] * dt
      work.external += load[i]
    }
  }
  // Implicit downstream elevation avoids cutting a channel below its own receiver.
  for (let k = 0; k < m.n; k++) {
    const i = order[k],
      j = receiver[i]
    cutSurface[i] = z[i]
    if (j < 0 || level[i] > z[i] || discharge[i] === 0 || options.locked?.[i]) continue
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
    const allowance = options.grade ? Math.max(0, z[i] - options.grade.floor[i]) : Infinity
    const loose = Math.min(sediment[i], (fall * r) / (1 + r), allowance)
    // Spend only the remaining fraction of the timestep on exposed bedrock.
    const used = loose === 0 ? 0 : loose / Math.max(1e-12, (fall - loose) * r)
    const b = (r * Math.max(0, 1 - used)) / resistance[i]
    const rock = loose < sediment[i] ? 0 : Math.min(allowance - loose, ((fall - loose) * b) / (1 + b))
    bed[i] -= rock
    eroded[i] += rock
    sediment[i] -= loose
    cutSurface[i] = z[i] - rock - loose
    work.rock += rock * m.area[i]
    load[i] += (rock + loose) * m.area[i]
  }
  // Move material downstream. Low gradients promote settling; submerged outlets export the rest.
  for (let k = m.n - 1; k >= 0; k--) {
    const i = order[k],
      j = receiver[i]
    if (j < 0) {
      let settled = 0
      if (options.shelf && f.ocean[i] && load[i] > 0 && !options.locked?.[i]) {
        // The rest of the plume leaves the resolved near-shore system. No vertical
        // spike can rise through sea level in a single step.
        const rate = 1 - exp((-1.5 * p.settling) / (1 + Math.abs(z[i]) / 280))
        const space = Math.min(Math.max(0, -z[i]), dt * 0.0008)
        settled = Math.min(space * m.area[i], load[i] * rate)
        sediment[i] += settled / m.area[i]
        work.marine += settled
      }
      s.exported += load[i] - settled
      work.outgoing[i] = load[i] - settled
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
    let fraction =
      1 - exp((-p.settling * 0.35) / (1 + (slope / 0.025) ** 2) / (1 + Math.sqrt(discharge[i] / 15e6)))
    if (f.lakeDepth[i] > 0) {
      // Fraction settling in the impoundment, from effective settling velocity
      // times inundated area divided by throughflow. A filled basin can overspill.
      const settling = 2.4 * p.settling * f.lakeFraction[i] * m.area[i]
      fraction = 1 - (1 - fraction) * exp(-settling / Math.max(1, discharge[i]))
    }
    if (f.absorbed[i] > 0 && discharge[i] === 0) fraction = 1
    const capacity = options.grade ? Math.max(0, options.grade.ceiling[i] - cutSurface[i]) : Infinity
    const space = Math.min(capacity, Math.max(0, level[i] - z[i]) + Math.min(20, dt * 0.004))
    const trapped = options.locked?.[i] ? 0 : Math.min(load[i] * fraction, space * m.area[i])
    sediment[i] += trapped / m.area[i]
    const outbound = load[i] - trapped
    work.outgoing[i] = outbound
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      if (weights[e]) load[neighbors[e]] += outbound * weights[e]
    }
  }
}
