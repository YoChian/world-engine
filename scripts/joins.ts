/** Competing boundary conditions used by scripts/transitions.ts.
 * Inputs are unconstrained sub-grid relief in metres. */
import type { Mesh } from '../src/engine/mesh.ts'
import { faceWidths } from '../src/engine/hillslopes.ts'
import { smooth } from '../src/planet/geo.ts'
import { exp } from '../src/planet/math.ts'
import type { ReliefJoin } from '../src/nesting/fields.ts'
import { blendRelief } from '../src/nesting/transition.ts'

export function distances(m: Mesh, s: number) {
  return Float64Array.from(m.area, (_, i) => {
    const x = m.xy[2 * i],
      y = m.xy[2 * i + 1]
    return Math.max(0, Math.min(x, y, m.width - x, m.height - y) / s)
  })
}
function envelope(g: (d: number) => number): ReliefJoin {
  return (m, s, r) => {
    const d = distances(m, s)
    for (let i = 0; i < r.length; i++) r[i] *= g(d[i])
  }
}

// Screened extension of the mismatch on the perimeter. The mass term
// penalises changes to interior elevations. Use dual face / edge length
// conductances, non-negative on a clipped Voronoi tessellation.
function screen(radius: number, soften: boolean): ReliefJoin {
  return (m, s, r) => {
    const d = distances(m, s),
      f = faceWidths(m)
    const diag = new Float64Array(m.n),
      u = new Float64Array(m.n)
    const e = Float64Array.from(f, (v, k) => v / m.lengths[k])
    const active: number[] = []
    for (let i = 0; i < m.n; i++) {
      if (d[i] < 1e-8) {
        u[i] = r[i]
        continue
      }
      if (d[i] > 9 * radius) continue
      active.push(i)
      let weight = m.area[i] / (s * radius) ** 2
      for (let k = m.offsets[i]; k < m.offsets[i + 1]; k++) weight += e[k]
      diag[i] = 1 / weight
    }
    for (let step = 0; step < 60; step++) {
      let delta = 0
      for (let a = 0; a < active.length; a++) {
        const i = active[step % 2 ? a : active.length - 1 - a]
        let source = 0
        for (let k = m.offsets[i]; k < m.offsets[i + 1]; k++) source += e[k] * u[m.neighbors[k]]
        const v = source * diag[i]
        delta = Math.max(delta, Math.abs(u[i] - v))
        u[i] = v
      }
      if (delta < 1e-7) break
    }
    for (let i = 0; i < m.n; i++) r[i] = (r[i] - u[i]) * (soften ? smooth(0, 1.8, d[i]) : 1)
  }
}

export const trials: Record<string, ReliefJoin> = {
  legacy: (m, s, r) => {
    for (let i = 0; i < m.n; i++) {
      const x = m.xy[i * 2],
        y = m.xy[i * 2 + 1]
      r[i] *= smooth(0, 3.6 * s, Math.min(x, m.width - x, y, m.height - y))
    }
  },
  gaussian: envelope((d) => 1 - exp((-(d * d) * Math.PI) / 3.6 ** 2)),
  exponential: envelope((d) => (1 - exp(-d / 1.2)) ** 2),
  screened: screen(2.4, false),
  softened: screen(2.4, true),
  wider: envelope((d) => 1 - exp(-Math.PI * (d / 5) ** 2)),
  split: blendRelief,
}
