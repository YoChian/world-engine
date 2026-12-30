import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type RiverEpoch, riverEpoch, change, compareRivers } from '../src/analysis/difference.ts'
import { CoastSurvey } from '../src/analysis/coast.ts'
import { changes, differenceData, location, span } from '../src/atlas/difference.ts'
import {
  Atlas,
  compareDates,
  Grid,
  Patch,
  Planet,
  worldDefaults,
  mouth,
  enter,
  recipe,
  seek,
} from '../src/api.ts'
import { Texture } from '../src/cartography/texture.ts'
import { frame } from '../src/atlas/frame.ts'
import { arc, direction } from '../src/planet/geo.ts'
import { nodePosition } from '../src/nesting/window.ts'
import { gates } from '../src/nesting/transfer.ts'

test('Turn, short reconnection, shifted outlet, inundation and crossing a visibility gate are distinct', () => {
  const a: RiverEpoch = {
    step: 3,
    z: Float64Array.of(5, 4, 4, 3, 0, 1, 0, 1),
    head: Float64Array.of(5, 4, 4, 3, 0, 1, 0, 1),
    receiver: Int32Array.of(2, 7, 4, 4, -1, 4, -1, 4),
    branch: Float64Array.of(2, 2, 2, 0.4, 0, 2, 0, 0.4),
    outlet: Int32Array.of(4, 4, 4, 4, 4, 4, 6, 4),
    ocean: Uint8Array.of(0, 0, 0, 0, 1, 0, 1, 0),
    flooded: new Uint8Array(8),
  }
  const b: RiverEpoch = {
    ...a,
    step: 4,
    receiver: Int32Array.of(3, 7, 4, 4, -1, 4, -1, 6),
    outlet: Int32Array.of(4, 6, 4, 4, 4, 4, 6, 6),
    head: Float64Array.of(5, 4, 3.004, 3, 0, 1.03, 0, 1),
    flooded: Uint8Array.of(0, 0, 0, 0, 0, 1, 0, 0),
    branch: Float64Array.of(2, 2, 0.4, 1, 0, 2, 0, 0.4),
  }
  const c = compareRivers(a, b, 1, 10, () => 31)
  assert.deepEqual(
    [...c.flags],
    [
      change.turned | change.close,
      change.moved,
      change.threshold | change.disappeared,
      change.threshold | change.appeared,
      0,
      change.disappeared,
      0,
      0,
    ],
  )
  assert.equal(c.counts.turnSameOutlet, 1)
  assert.equal(c.counts.submerged, 1)
  assert.equal(c.counts.below, 1)
  assert.equal(c.counts.above, 1)
  assert.equal(compareRivers(a, b, 1, 10, () => 30).counts.moved, 0)
  assert.equal(compareRivers(a, b, 0.1, 10, () => 30).counts.below, 0)
  assert.throws(() => compareRivers(a, b, 0, 10, () => 0))
})
test('Map comparison matches the independent coastal survey through three dates on a fixed irregular grid', () => {
  const root = new Planet(worldDefaults, 2900)
  root.advance(2)
  const at = mouth(root)!
  const p = new Patch(root, at, 3000)
  const r = enter(recipe(root.config, 2), at, 0)
  const { mesh: m, flow: f, state: s } = p
  const all = Array.from({ length: m.n }, (_, i) => i)
  const gate = gates[p.level]
  const survey = new CoastSurvey(m, all, gate)
  const record = () => survey.observe(m, s.z, f)
  const prior = riverEpoch(p)
  const copy = structuredClone(prior)
  record()
  p.advance(8)
  record()
  const texture = new Texture(new Grid(m, 128))
  const b = frame(p, seek(r, 8), texture.draw(p, 'natural'), 'natural', 1, true)
  const delta = changes(b, { recipe: r, epoch: prior })
  const obs = survey.result
  assert.deepEqual(prior, copy)
  assert.equal(delta.counts.before, obs.active)
  assert.equal(delta.counts.both, obs.repeated)
  assert.equal(delta.counts.turned, obs.switched)
  assert.equal(delta.counts.disappeared, obs.ended)
  assert.equal(delta.counts.marine, obs.marine)
  assert.equal(delta.counts.moved, obs.newMouth)
  const json = differenceData(b, delta)
  assert.equal(json.changes.length, delta.flags.filter(Boolean).length)
  assert.ok(json.changes.length)
  assert.equal(delta.turns.length, 2 * delta.counts.turned)
  for (const item of json.changes.slice(0, 20)) {
    assert.ok(arc(direction(item), nodePosition(p, item.node)) < 1e-7)
    assert.equal(item.before.receiver, prior.receiver[item.node])
    assert.equal(item.after.receiver, f.receiver[item.node])
  }
  p.advance(9)
  record()
  const more = compareRivers(b.epoch, riverEpoch(p), gate, p.spacing, (i, j) => span(b, i, j))
  assert.equal(more.counts.turned + delta.counts.turned, obs.switched)
  assert.equal(more.counts.both + delta.counts.both, obs.repeated)
  const g = new Texture(new Grid(root.mesh, 128))
  const globe = frame(root, recipe(worldDefaults, 2), g.draw(root, 'natural'), 'natural', 1, true)
  assert.ok(arc(direction(location(globe, 0)), nodePosition(root, 0)) < 1e-8)
  assert.ok(span(globe, 0, 1) > 1)
})

test('Batch comparisons keep ancestors and work in either direction, including equal dates', () => {
  const atlas = new Atlas()
  const root = recipe({ ...worldDefaults, quality: 'quick' }, 1)
  const now = enter(root, { lon: -33, lat: 20 }, 3)
  const snapshot = structuredClone(now)
  const f = compareDates(now, 0, 0.25, atlas)
  assert.deepEqual(atlas.active, now)
  const live = atlas.model
  const parent = atlas.history[0].model
  const b = compareDates(seek(now, 0), 3, 0.25, atlas)
  assert.equal(live, atlas.model)
  assert.equal(parent, atlas.history[0].model)
  assert.equal(parent.state.step, 1)
  assert.equal(live.state.step, 0)
  assert.deepEqual(f.current, b.reference)
  assert.deepEqual(f.reference, b.current)
  assert.equal(f.primary_gate_m3_s, 0.25 * gates[1])
  assert.equal(f.counts.turned, b.counts.turned)
  assert.equal(f.counts.appeared, b.counts.disappeared)
  assert.equal(f.counts.disappeared, b.counts.appeared)
  assert.ok(f.changes.length)
  assert.deepEqual(
    f.changes.map((x) => x.before),
    b.changes.map((x) => x.after),
  )
  assert.deepEqual(compareDates(now, 3, 1, atlas).changes, [])
  assert.deepEqual(now, snapshot)
  for (const s of [-1, 0.25, 65, NaN]) assert.throws(() => compareDates(now, s, 1, atlas))
  assert.throws(() => compareDates(root, 31, 1, atlas))
  assert.throws(() => compareDates(now, 2, 0, atlas))
  assert.deepEqual(atlas.active, now)
})
