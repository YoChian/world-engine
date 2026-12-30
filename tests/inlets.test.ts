import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Mesh } from '../src/engine/mesh.ts'
import { initialState } from '../src/engine/fields.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { Planet, Patch, mouth, worldDefaults, statistics, checkBalance, transit } from '../src/api.ts'

test('A shoreline sill receives water without flooding an inland lagoon with seawater', () => {
  // hill -> depression -> sea-level inlet -> open sea
  const m: Mesh = {
    n: 4,
    width: 4,
    height: 2,
    xy: Float64Array.of(0, 1, 1, 1, 2, 1, 3, 1),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 1, 3, 5, 6),
    neighbors: Uint32Array.of(1, 0, 2, 1, 3, 2),
    lengths: new Float64Array(6).fill(1),
    area: new Float64Array(4).fill(1),
    boundary: Uint8Array.of(0, 0, 1, 1),
  }
  const s = initialState(m.n),
    f = flowState(m.n)
  s.z.set([1, -1, 0, -3])
  const solve = () =>
    route(m, s.z, s.runoff, f, 'channels', s, {
      strictSea: true,
      gradedFlats: true,
      lakeDeficit: Float64Array.of(0, 2, 0, 0),
      inflow: Float64Array.of(5, 0, 0, 0),
    })
  solve()
  assert.deepEqual([...f.ocean], [0, 0, 1, 1])
  assert.equal(f.lakeDepth[1], 1)
  assert.equal(f.lakeLoss, 2)
  assert.equal(f.output, 3)
  assert.equal(f.discharge[2], 3)
  s.z[2] = -0.01
  solve()
  assert.deepEqual([...f.ocean], [0, 1, 1, 1])
  assert.equal(f.lakeLoss, 0)
  assert.equal(f.output, 5)
  s.z[2] = 0.01
  solve()
  assert.deepEqual([...f.ocean], [0, 0, 0, 1])
  assert.equal(f.lakeDepth[1], 1.01)
})
test('A bend from another river cannot occupy the last submerged lane of a long-lived coastal window', () => {
  const globe = new Planet({
    ...worldDefaults,
    seed: 960184092,
    quality: 'quick',
    pattern: 'supercontinent',
    sea: -572,
    plates: 23,
    crust: 63,
    warmth: 24,
    motion: 64,
    humidity: 69,
    incision: 25,
  })
  globe.advance(9)
  const province = new Patch(globe, mouth(globe)!)
  province.advance(64)
  const p = new Patch(province, mouth(province)!)
  assert.ok(p.preparation.sea.resampled > 0)
  for (const t of [0, 16, 64]) {
    if (t) p.advance(t - p.state.step)
    const a = p.audit()
    assert.equal(a.inlets.linked, a.inlets.outlets)
    assert.equal(a.estuaries.isolated, 0)
    assert.equal(a.routed, a.trunks)
    assert.equal(transit(p).connected, a.trunks)
    assert.ok(a.margin < 1e-7)
    checkBalance(statistics(p))
  }
})

test('A thin parent inlet keeps its submerged outlet after resampling and erosion', () => {
  const root = new Planet({
    ...worldDefaults,
    seed: 815775139,
    quality: 'quick',
    pattern: 'supercontinent',
  })
  root.advance(12)
  let parent: Planet | Patch = root
  for (let l = 1; l <= 3; l++) {
    const pos = mouth(parent)!
    assert.ok(pos)
    const p: Patch = new Patch(parent, pos)
    if (l === 3) assert.ok(p.preparation.sea.resampled > 0)
    for (const t of l === 3 ? [0, 16, 32, 64] : [0, 16]) {
      if (t) p.advance(t - p.state.step)
      const a = p.audit(),
        water = transit(p)
      assert.ok(a.inlets.outlets > 0)
      assert.equal(a.inlets.linked, a.inlets.outlets)
      assert.equal(a.estuaries.isolated, 0)
      assert.equal(a.routed, a.trunks)
      assert.equal(water.connected, water.segments)
      assert.ok(a.margin < 1e-7)
      checkBalance(statistics(p))
    }
    parent = p
  }
})
