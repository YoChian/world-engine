import { Model } from '../src/engine/model.ts'
import { defaults, DT, type Params } from '../src/engine/fields.ts'

// Hold initial geometry, seed, relief and elapsed time fixed. Compare in physical units.
const years = 200000
function run(params: Partial<Params> = {}, dt = DT) {
  const m = new Model({ ...defaults, ...params }, undefined, {}, dt)
  m.advance(years / dt)
  return m
}
const base = run()
function measure(name: string, m: Model) {
  const b = m.budget()
  let delta = 0,
    area = 0
  for (let i = 0; i < m.mesh.n; i++) {
    if (base.flow.ocean[i]) continue
    const a = m.mesh.area[i]
    delta += Math.abs(m.state.z[i] - base.state.z[i]) * a
    area += a
  }
  return {
    case: name,
    step_yr: m.dtYears,
    peak_m: Math.round(b.peak),
    bedrock_loss_km3: +(b.eroded / 1e9).toFixed(2),
    stored_km3: +(b.stored / 1e9).toFixed(2),
    export_km3: +(b.exported / 1e9).toFixed(2),
    mean_abs_dz_m: +(delta / area).toFixed(2),
    relative_error: Math.max(
      Math.abs(b.waterError) / Math.max(1, b.input),
      Math.abs(b.sedimentError) / Math.max(1, b.eroded),
    ).toExponential(2),
  }
}
console.log('seed', defaults.seed, 'nodes', base.mesh.n, 'years', years)
console.table([
  measure('baseline', base),
  measure('no uplift', run({ uplift: 0 })),
  measure('no rain', run({ rain: 0 })),
  measure('half rain', run({ rain: defaults.rain / 2 })),
  measure('uniform rock', run({ contrast: 0 })),
  measure('no settling', run({ settling: 0 })),
  measure('half timestep', run({}, DT / 2)),
])
