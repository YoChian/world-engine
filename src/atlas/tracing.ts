import { drainage, upstream } from '../analysis/drainage.ts'
import type { Domain } from '../nesting/window.ts'
import type { Grid } from '../cartography/grid.ts'
import type { Recipe } from './recipe.ts'
import { YEAR } from '../engine/fields.ts'

export type Trace = ReturnType<typeof traceAt>
function mask(g: Grid, fraction: Float64Array) {
  const raw = g.field(fraction)
  return Uint8ClampedArray.from(raw, (v) => 255 * v)
}
export function traceAt(p: Domain, g: Grid, i: number) {
  const basin = drainage(p, i)
  return { ...basin, mask: mask(g, basin.fraction) }
}
export const traceMask = (p: Domain, g: Grid, i: number) => mask(g, upstream(p, i).fraction)
export function traceRecord(t: Trace, recipe: Recipe) {
  const nodes = []
  for (let i = 0; i < t.fraction.length; i++)
    if (t.fraction[i] > 0) nodes.push({ node: i, fraction: t.fraction[i], delivery: t.delivery[i] })
  return {
    format: 'world-engine/catchment',
    version: 1,
    recipe,
    gauge: t.gauge,
    area_m2: t.area,
    local_m3_s: t.local / YEAR,
    external_m3_s: t.external / YEAR,
    measured_m3_s: t.measured / YEAR,
    absorbed_m3_s: t.absorbed / YEAR,
    closure_m3_s: t.residual / YEAR,
    destination: t.destination,
    selected_index: t.selected,
    profile: t.stations.map((s) => ({
      node: s.node,
      lon: s.lon,
      lat: s.lat,
      chainage_m: s.distance,
      terrain_m: s.terrain,
      surface_m: s.surface,
      flow_m3_s: s.flux,
      branch_m3_s: s.branch,
      shore: s.tidal,
    })),
    nodes,
  }
}
