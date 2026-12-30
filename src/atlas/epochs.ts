import {
  type RiverEpoch,
  type RiverChanges,
  riverEpoch,
  compareRivers,
  change,
} from '../analysis/difference.ts'
import { type Recipe, decode, seek } from './recipe.ts'
import { Atlas, type Model } from './session.ts'
import { EARTH, arc, place, vec, windowProjection } from '../planet/geo.ts'
import { hypot } from '../planet/math.ts'
import { gates } from '../nesting/transfer.ts'
import { validateOptions } from '../export/files.ts'

export type Reference = { recipe: Recipe; epoch: RiverEpoch }
export type Comparison = RiverChanges & { reference: Reference }
export function riverFrame(model: Model, recipe: Recipe) {
  const m = model.mesh
  const positions = new Float64Array(2 * m.n)
  for (let i = 0; i < m.n; i++) {
    positions[2 * i] = m.xy[2 * i] / m.width
    positions[2 * i + 1] = m.xy[2 * i + 1] / m.height
  }
  return {
    recipe,
    epoch: riverEpoch(model),
    spacing: model.spacing,
    positions,
    extent: model.projection?.spec,
    xyz: 'xyz' in m ? Float64Array.from(m.xyz as Float64Array) : null,
  }
}
type EpochFrame = ReturnType<typeof riverFrame>

export function location(f: EpochFrame, i: number) {
  if (f.xyz) return place(vec(f.xyz, i))
  const e = f.extent!
  return place(
    windowProjection(e).fromXY(f.positions[2 * i] * e.width, f.positions[2 * i + 1] * e.height),
  )
}
export function span(f: EpochFrame, i: number, j: number) {
  if (f.xyz) return EARTH * arc(vec(f.xyz, i), vec(f.xyz, j))
  const e = f.extent!,
    p = f.positions
  return hypot((p[i * 2] - p[j * 2]) * e.width, (p[i * 2 + 1] - p[j * 2 + 1]) * e.height)
}

export function events(f: EpochFrame, d: Comparison) {
  const a = d.reference.epoch,
    b = f.epoch
  const nodes = []
  for (let i = 0; i < d.flags.length; i++) if (d.flags[i]) nodes.push(i)
  return nodes.sort(
    (i, j) => Math.max(a.branch[j], b.branch[j]) - Math.max(a.branch[i], b.branch[i]) || i - j,
  )
}
export function differenceData(f: EpochFrame, d: Comparison) {
  const a = d.reference.epoch,
    b = f.epoch
  const end = (e: RiverEpoch, i: number) => ({
    receiver: e.receiver[i],
    outlet: e.outlet[i],
    primary_m3_s: e.branch[i],
    ocean: !!e.ocean[i],
    lake_over_half: !!e.flooded[i],
    surface_m: e.z[i],
    routing_head_m: e.head[i],
  })
  return {
    format: 'world-engine-river-comparison',
    version: 1,
    reference: d.reference.recipe,
    current: f.recipe,
    primary_gate_m3_s: d.gate,
    outlet_shift_over_m: 3 * f.spacing,
    head_tie_under_m: 0.01,
    counts: d.counts,
    changes: events(f, d).map((i) => {
      const flag = d.flags[i],
        j = a.receiver[i],
        k = b.receiver[i]
      return {
        node: i,
        ...location(f, i),
        before: end(a, i),
        after: end(b, i),
        state:
          flag & change.turned
            ? 'turn'
            : flag & change.appeared
              ? 'appeared'
              : flag & change.disappeared
                ? 'disappeared'
                : 'unchanged',
        threshold_only: !!(flag & change.threshold),
        outlet_moved: !!(flag & change.moved),
        outlet_distance_m:
          a.outlet[i] >= 0 && b.outlet[i] >= 0 ? span(f, a.outlet[i], b.outlet[i]) : null,
        receiver_head_difference_m: j >= 0 && k >= 0 ? Math.abs(b.head[j] - b.head[k]) : null,
      }
    }),
  }
}

/** Pin one time on the exact same mesh, then seek to the requested recipe.
 * Reusing an Atlas preserves all ancestors. The current epoch remains selected. */
export function compareDates(value: Recipe, referenceStep: number, density = 1, atlas = new Atlas()) {
  const current = decode(value)
  const previous = decode(seek(current, referenceStep))
  validateOptions({ density }, current.windows.length)
  for (const _ of atlas.select(previous)) {
  }
  const mesh = atlas.model.mesh
  const reference = { recipe: previous, epoch: riverEpoch(atlas.model) }
  for (const _ of atlas.select(current)) {
  }
  if (mesh !== atlas.model.mesh) throw Error('河网对比两期必须使用同一网格')
  const f = riverFrame(atlas.model, current)
  const pair = compareRivers(
    reference.epoch,
    f.epoch,
    gates[atlas.model.level] * density,
    f.spacing,
    (i, j) => span(f, i, j),
  )
  return differenceData(f, { ...pair, reference })
}
