import assert from 'node:assert/strict'
import { Model, operators } from '../src/engine/model.ts'
import { defaults, DT, INITIAL_STEP } from '../src/engine/fields.ts'
import { channelThreshold } from '../src/engine/channels.ts'

// A separate convergence experiment. All branches start from the same mesh and initial terrain.
const base = new Model(defaults)
const mesh = base.mesh
function instrument(divisions: number) {
  const stats = { observed: 0, inverted: 0, limit: 1 }
  const model = new Model(
    defaults,
    mesh.n,
    {
      makeMesh: () => mesh,
      erode(m, s, p, f, dt, work) {
        operators.erode(m, s, p, f, dt, work)
        // s.z is the pre-incision surface after uplift. Compare it to the final bed + sediment
        // on the same primary edges, excluding outlets, submerged beds and flat spill links.
        stats.observed = 0
        stats.inverted = 0
        stats.limit = 1
        for (let i = 0; i < m.n; i++) {
          const j = f.receiver[i]
          if (
            j < 0 ||
            f.ocean[j] ||
            f.discharge[i] < channelThreshold ||
            s.z[i] !== f.level[i] ||
            s.z[j] !== f.level[j]
          )
            continue
          const drop = s.z[i] - s.z[j]
          if (drop <= 0) continue
          stats.observed++
          const next = s.bed[i] + s.sediment[i] - (s.bed[j] + s.sediment[j])
          if (next <= 0) stats.inverted++
          // Estimate time to flatten from the trial increment with a 20% margin.
          if (next < drop) stats.limit = Math.min(stats.limit, (0.8 * drop) / (drop - next))
        }
      },
    },
    DT / divisions,
  )
  return { model, stats, divisions }
}

function run(divisions: 1 | 2 | 4 | 'adaptive') {
  const levels = [instrument(1), instrument(2), instrument(4)]
  let current = levels[0]
  let inverted = 0,
    observed = 0,
    accepted = 0,
    rejected = 0,
    intervals = 0
  const t0 = performance.now()
  for (let step = 0; step < INITIAL_STEP; step++) {
    const adaptive = divisions === 'adaptive'
    const saved = adaptive || !step ? current.model.snapshot() : undefined
    let solver = levels[divisions === 4 ? 2 : divisions === 2 ? 1 : 0]
    // One coarse trial per adaptive interval. Retry with two or four full physical substeps.
    // Restore all stores and counters, translating the clock to the chosen model's units.
    if (saved && current !== solver) solver.model.restore({ ...saved, step: step * solver.divisions })
    if (adaptive) {
      solver.model.advance()
      if (solver.stats.limit < 1) {
        rejected++
        solver = levels[solver.stats.limit < 0.5 ? 2 : 1]
        solver.model.restore({ ...saved!, step: step * solver.divisions })
      }
    }
    const before = inverted
    for (let k = 0; k < solver.divisions; k++) {
      if (!adaptive || solver.divisions > 1) solver.model.advance()
      observed += solver.stats.observed
      inverted += solver.stats.inverted
      accepted++
    }
    if (inverted !== before) intervals++
    current = solver
    assert.equal(current.model.state.step * current.model.dtYears, (step + 1) * DT)
  }
  const b = current.model.budget()
  const error = Math.max(Math.abs(b.sedimentError) / b.eroded, Math.abs(b.waterError) / b.input)
  assert.ok(error < 1e-10)
  return {
    z: current.model.state.z,
    results: {
      step: divisions === 'adaptive' ? 'adaptive' : DT / divisions,
      accepted,
      rejected,
      intervals,
      inverted,
      observed,
      per10k: +((10000 * inverted) / observed).toFixed(2),
      error: error.toExponential(2),
      seconds: +((performance.now() - t0) / 1000).toFixed(2),
    },
  }
}

const runs = [run(1), run(2), run('adaptive'), run(4)]
const reference = runs[3].z
console.log('seed', defaults.seed, 'nodes', mesh.n, 'years', INITIAL_STEP * DT)
console.table(
  runs.map(({ z, results }) => {
    let diff = 0,
      area = 0
    for (let i = 0; i < mesh.n; i++) {
      if (reference[i] <= 0) continue
      diff += Math.abs(z[i] - reference[i]) * mesh.area[i]
      area += mesh.area[i]
    }
    return { ...results, meanAbsDz_m_vs625yr: +(diff / area).toFixed(3) }
  }),
)
