/** Cross-check model evidence without re-running multi-hour field experiments.
 * This is a consistency audit of saved results, separate from solver tests. */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read = (name) => JSON.parse(readFileSync(new URL('../' + name + '.json', import.meta.url), 'utf8'))
const load = (name) => read('validation/' + name)
const sum = (rows, key) => rows.reduce((n, a) => n + a[key], 0)
const limit = (value, tolerance = 1e-9) =>
  assert.ok(value >= 0 && value <= tolerance, `Unexpected residual ${value} (budget ${tolerance})`)
const groups = (rows, n) => {
  assert.equal(rows.length, n * 4)
  for (const level of [1, 2, 3, 4]) assert.equal(rows.filter((r) => r.level === level).length, n)
}

const alsea = load('report'),
  scale = load('scale')
assert.equal(alsea.station, '14306500')
assert.deepEqual(
  alsea.results.map((r) => r.mode),
  ['single', 'multi', 'channels'],
)
for (const r of alsea.results) {
  assert.equal(r.tests.length, 5)
  for (const row of r.tests) {
    assert.equal(row.mode, r.mode)
    assert.ok(row.iou >= 0 && row.iou <= 1)
    limit(Math.abs(row.f1 - (2 * row.precision * row.recall) / (row.precision + row.recall)), 1e-10)
  }
}
const mixed = scale.rows.filter((r) => r.mode === 'mixed')
assert.equal(new Set(mixed.map((r) => r.seed)).size, 20)
for (const a of mixed) {
  limit(a.relativeWaterError)
  for (const mode of ['refine', 'uniform']) {
    const b = scale.rows.find((b) => b.mode === mode && b.seed === a.seed && b.cutoff === a.cutoff)
    assert.equal(a.n, b.n)
  }
}
for (const summary of scale.summary) {
  const a = scale.rows.filter((r) => r.mode === summary.mode && r.cutoff === summary.cutoff)
  assert.equal(a.length, summary.count)
  limit(Math.abs(sum(a, 'f1') / a.length - summary.f1), 0.00005001)
}
const hyd = load('hydraulic'),
  large = load('large-rivers'),
  runoff = load('runoff')
assert.equal(runoff.counts.all, runoff.counts.train + runoff.counts.test)
assert.equal(runoff.held.all.n, runoff.counts.test)
assert.ok(hyd.trainHUC2.every((id) => !hyd.testHUC2.includes(id)))
assert.equal(hyd.holdout.model.n, hyd.holdout.legacy.n)
assert.ok(large.trainingContinents.every((id) => !large.heldContinents.includes(id)))
console.log(
  'Independent evaluation sets',
  runoff.counts.test,
  'catchments',
  hyd.holdout.model.n,
  'stations',
  large.holdout.n,
  'reaches',
)

for (const p of load('planet')) {
  limit(p.worstWater)
  limit(p.worstSolids)
  for (const s of p.steps) assert.ok(Object.values(s).every(Number.isFinite))
}
for (const [name, n] of [
  ['nesting', 12],
  ['nesting-extended', 48],
]) {
  const { rows, summary } = load(name)
  groups(rows, n)
  for (const r of rows) {
    for (const k of ['initialConnected', 'connected', 'routed'])
      assert.equal(r[k], r.trunks, name + ' ' + k)
    assert.equal(r.arrived, r.incoming)
    assert.equal(r.estuaries.isolated, 0)
    assert.equal(r.inlets.outlets, r.inlets.linked)
    limit(r.margin, 1e-6)
    limit(r.rainError)
    limit(r.waterError)
    limit(r.solidsError)
  }
  assert.equal(sum(summary, 'segments'), sum(rows, 'trunks'))
  assert.equal(sum(summary, 'incoming'), sum(rows, 'incoming'))
  console.log(
    name,
    rows.length,
    'windows',
    sum(rows, 'trunks'),
    'trunks',
    sum(rows, 'incoming'),
    'inlets',
  )
}
assert.deepEqual(
  load('nesting').rows,
  load('nesting-extended').rows.slice(0, 48),
  'The original and extended window cohorts must share their first 12 worlds',
)
const seeds = new Set()
for (const name of ['sweep', 'sweep-holdout']) {
  const { good, failed, summary } = load(name)
  assert.deepEqual(failed, [])
  assert.equal(good.length, 54)
  const windows = good.flatMap((c) => c.windows)
  groups(windows, 54)
  for (let i = 0; i < good.length; i++) {
    const { id, config, windows, steps, globe } = good[i]
    assert.equal(id, i + 1)
    assert.ok(!seeds.has(config.seed))
    seeds.add(config.seed)
    for (const e of [globe, ...windows.map((w) => w.errors)]) {
      limit(e.water)
      limit(e.solid)
      limit(e.weights, 1e-8)
    }
    assert.deepEqual(
      windows.map((w) => w.level),
      [1, 2, 3, 4],
    )
    for (const w of windows) {
      assert.deepEqual(w.issues, [], name + ' #' + id + ' level ' + w.level)
      const step = steps[w.level - 1]
      assert.equal(w.samples, new Set([0, step, 64]).size)
      limit(w.errors.margin, 1e-6)
      limit(w.errors.rain)
    }
  }
  assert.equal(summary.done, good.length)
  assert.equal(summary.flagged, 0)
  for (const k of ['trunks', 'incoming', 'samples', 'mouths']) assert.equal(summary[k], sum(windows, k))
  console.log(name, summary.done, 'worlds', summary.samples, 'states', summary.mouths, 'mouths')
}

const est = load('estuaries')
assert.equal(est.baseline, false)
assert.equal(est.steps, 65)
groups(est.rows, 36)
for (const r of est.rows) {
  assert.equal(r.worst, 0)
  assert.equal(r.failedSteps, 0)
  assert.equal(r.disjoint, 0)
  assert.equal(r.inlets.linked, r.inlets.outlets)
  assert.equal(r.initial.outlets, r.at16.outlets)
  limit(r.water)
  limit(r.solid)
}
const mouths = est.rows.reduce((s, r) => s + r.initial.outlets, 0)
assert.equal(sum(est.summary, 'outlets'), mouths)
console.log('Estuaries', mouths, 'mouths at', est.steps, 'epochs each')

const coast = load('coast'),
  substeps = load('convergence')
assert.equal(coast.rows.length, 24)
assert.equal(coast.steps, 32)
assert.equal(coast.rows.length, substeps.rows.length)
const key = (r) => r.seed + '/' + r.level
const lookup = new Map(coast.rows.map((r) => [key(r), r]))
assert.equal(lookup.size, coast.rows.length)
for (const a of substeps.rows) {
  const b = lookup.get(key(a))
  assert.ok(b && a.sites === b.sites, 'Mismatched coastal and convergence sites for ' + key(a))
  lookup.delete(key(a))
  const same = a.runs[0]
  assert.equal(same.slices, 1)
  assert.equal(same.dt, b.dt)
  assert.equal(same.count, b.channel.repeated)
  for (const k of ['switched', 'returning', 'marine', 'newMouth', 'dropped'])
    assert.equal(same[k], b.channel[k])
  for (const r of a.runs) {
    assert.equal(r.lost, 0)
    assert.equal(r.isolated, 0)
    limit(r.water)
    limit(r.solid)
  }
}
assert.equal(lookup.size, 0)
for (const study of [coast, load('coast-flood')]) {
  for (const r of study.rows) {
    assert.equal(r.missed, 0)
    for (const m of [r.channel, r.instant, r.flood]) {
      assert.equal(m.active, m.ended + m.repeated)
      assert.ok(m.switched <= m.repeated && m.thresholdOnly <= m.dropped)
    }
  }
}
console.log('Coastal observations and one-step convergence runs match for', coast.rows.length, 'windows')

const standard = load('orientation-standard'),
  alignment = load('alignment')
const samples = [
  ...standard.cases.map((c) => ({ ...c, suite: 'orientation-standard' })),
  ...alignment.cases.map((c) => ({ ...c, suite: 'alignment' })),
]
assert.equal(new Set(samples.map((s) => s.seed)).size, 72)
groups(alignment.windows, 36)
assert.deepEqual(load('margins').samples, samples)
const margins = load('margins-split')
assert.deepEqual(margins.samples, samples)
for (const [suite, ridges] of [
  ['orientation-standard', standard.summary.find((r) => r.level === 4).ridges],
  ['alignment', alignment.summary.find((r) => r.level === 4 && r.type === 'ridge').orientation],
]) {
  const edge = margins.summary.find(
    (r) => r.suite === suite && r.stage === 'evolved' && r.region === 'full',
  )
  assert.equal(
    ridges.count,
    edge.count,
    'The final ridge samples in ' + suite + ' and margins-split are different',
  )
  for (const k of ['cos', 'sin', 'r']) limit(Math.abs(edge.fourth[k] - ridges.moments[0][k]), 1e-12)
}
const studies = load('transitions-score').results
assert.equal(studies.length, 3)
const edgeSeeds = new Set()
for (const [i, s] of studies.entries()) {
  const raw = load(s.source.replace(/\.json$/, ''))
  const ids = Array.from(new Set(raw.samples.map((row) => row.seed)))
  assert.equal(ids.length, 36)
  if (i < 2)
    assert.deepEqual(
      ids,
      [standard, alignment][i].cases.map((r) => r.seed),
    )
  for (const seed of ids) {
    assert.ok(!edgeSeeds.has(seed))
    edgeSeeds.add(seed)
  }
  for (const score of s.stats) {
    const rows = raw.summary.filter((r) => r.trial === score.trial)
    const moments = rows.flatMap((r) => r.profiles.slice(0, 2).map((p) => p.r4.r))
    assert.equal(moments.length, 8)
    limit(Math.abs(Math.sqrt(moments.reduce((a, b) => a + b * b, 0) / 8) - score.overall), 1e-12)
  }
  const winner = s.stats.find((row) => row.trial === 'split')
  assert.ok(winner.maxRim <= 1.25 && winner.minCount > 0.5)
}
for (const report of [standard, load('orientation')]) {
  for (const r of report.summary) {
    assert.ok(r.right < r.controlRight && r.controlRight <= r.bends)
    for (const axis of [r.channels, r.ridges])
      for (const m of axis.moments) limit(Math.abs(m.r - Math.hypot(m.cos, m.sin)), 1e-12)
  }
}
const version = read('package').version
for (const { id } of read('examples/catalog')) {
  const recipe = read('examples/' + id + '.world')
  assert.equal(recipe.engineVersion, version)
  assert.equal(recipe.format, 'world-engine')
}
console.log('Matched direction cohorts, quantisation controls and example versions', version)
