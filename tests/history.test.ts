import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareRivers, riverEpoch, type RiverEpoch } from '../src/analysis/difference.ts'
import { History } from '../src/analysis/history.ts'
import { CoastSurvey } from '../src/analysis/coast.ts'
import { Atlas, riverHistory, mouth, Planet, Patch, recipe, seek, worldDefaults } from '../src/api.ts'
import { gates } from '../src/nesting/transfer.ts'

const distance = (i: number, j: number) => Math.abs(i - j)
function snapshot(step: number, receiver: number, q = 1, flood = 0): RiverEpoch {
  return {
    step,
    branch: Float64Array.of(q, 0, 0),
    z: Float64Array.of(4, 1, 1.001),
    head: Float64Array.of(4.4, 1, 1.001),
    receiver: Int32Array.of(receiver, -1, -1),
    outlet: Int32Array.of(receiver, 1, 2),
    ocean: Uint8Array.of(0, 1, 1),
    flooded: Uint8Array.of(flood, 0, 0),
  }
}
test('A turn hidden by equal endpoints appears in a chronological history, including overlapping triplets', () => {
  const start = snapshot(5, 1),
    b = snapshot(7, 1)
  assert.equal(compareRivers(start, b, 1, 1, distance).counts.turned, 0)
  const study = new History(start, 1, 1, distance)
  assert.throws(() => study.append(b))
  study.append(snapshot(6, 2))
  study.append(b)
  const a = study.result()
  assert.equal(a.counts.same_receiver_at_ends, 1)
  assert.equal(a.counts.turned, 2)
  assert.equal(a.counts.returning, 1)
  assert.equal(a.counts.close_returns, 1)
  assert.equal(a.counts.wet_returns, 1)
  study.append(snapshot(8, 2))
  study.append(snapshot(9, 2))
  assert.equal(study.counts.eligible, 3)
  assert.equal(study.counts.returning, 2)
  assert.deepEqual(study.result().sites[0].return_steps, [7, 8])
  assert.deepEqual(a.sites[0].return_steps, [7])
  assert.equal(a.counts.returning, 1)
  assert.equal(a.intervals.length, 2)
})
test('Submergence, threshold crossings and missing receivers break the three-epoch observation', () => {
  for (const gap of [snapshot(2, 1, 0.99), snapshot(2, 1, 1, 1), snapshot(2, -1)]) {
    const study = new History(snapshot(0, 1), 1, 1, distance)
    study.append(snapshot(1, 2))
    study.append(gap)
    study.append(snapshot(3, 1))
    assert.equal(study.counts.eligible, 0)
    assert.equal(study.counts.returning, 0)
    assert.equal(study.counts.turned, 1)
    assert.equal(study.counts.disappeared, 1)
    assert.equal(study.counts.appeared, 1)
  }
})
test('Each successive interval agrees with an independent coast survey of the same evolving catchment', () => {
  const world = new Planet(worldDefaults, 3000)
  world.advance(3)
  const p = new Patch(world, mouth(world)!, 3100)
  const { mesh: m } = p
  const gate = gates[p.level]
  const survey = new CoastSurvey(
    m,
    Array.from({ length: m.n }, (_, i) => i),
    gate,
  )
  const d = (i: number, j: number) =>
    Math.hypot(m.xy[i * 2] - m.xy[j * 2], m.xy[i * 2 + 1] - m.xy[j * 2 + 1])
  const history = new History(riverEpoch(p), gate, p.spacing, d)
  survey.observe(m, p.state.z, p.flow)
  for (let k = 0; k < 10; k++) {
    p.advance()
    survey.observe(m, p.state.z, p.flow)
    history.append(riverEpoch(p))
    const { counts: c } = history.result()
    assert.equal(c.turned, survey.result.switched)
    assert.equal(c.both, survey.result.repeated)
    assert.equal(c.eligible, survey.result.discoverable)
    assert.equal(c.returning, survey.result.returning)
  }
  assert.ok(history.counts.both > 0)
  assert.ok(history.counts.turned > 0)
})
test('Scrubbing backward still scans forward and restores the requested date and physical fields', () => {
  const session = new Atlas(),
    current = recipe({ ...worldDefaults, quality: 'quick' }, 3)
  const updates: number[] = []
  const a = riverHistory(current, 0, 1, session, (n, total) => {
    assert.equal(total, 3)
    updates.push(n)
  })
  assert.deepEqual(updates, [0, 1, 2, 3])
  assert.equal(session.model.state.step, 3)
  const start = seek(current, 0)
  const b = riverHistory(start, 3, 1, session)
  assert.deepEqual(a.intervals, b.intervals)
  assert.deepEqual(a.sites, b.sites)
  assert.deepEqual(a.counts, b.counts)
  assert.equal(
    a.counts.turned,
    a.sites.reduce((s, p) => s + p.turns, 0),
  )
  assert.equal(
    a.counts.returning,
    a.sites.reduce((s, p) => s + p.return_steps.length, 0),
  )
  assert.equal(session.model.state.step, 0)
  assert.deepEqual(session.active, start)
  assert.deepEqual((session.model as Planet).state.z, new Planet(current.config).state.z)
  for (const bad of [1.5, 2, 3, 4, 31]) assert.throws(() => riverHistory(current, bad, 1, session))
  assert.throws(() => riverHistory(current, 1, 2, session))
  assert.deepEqual(session.active, start)
})
