import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialState, surface } from '../src/engine/fields.ts'
import { makeMesh, type Mesh } from '../src/engine/mesh.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { hillslopes, slopeWork } from '../src/engine/hillslopes.ts'
import { Planet, statistics, checkBalance } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { place, vec } from '../src/planet/geo.ts'
import { makeSphere } from '../src/planet/sphere.ts'
import { Atmosphere, runoff } from '../src/planet/climate.ts'

test('A ridge increases windward precipitation and casts a rain shadow in the westerlies', () => {
  const m = makeSphere(500, 8192),
    s = initialState(m.n),
    atm = new Atmosphere(m, worldDefaults)
  const coords = Array.from({ length: m.n }, (_, i) => place(vec(m.xyz, i)))
  const measure = (alt: number) => {
    for (let i = 0; i < m.n; i++) {
      const { lon } = coords[i]
      s.z[i] = Math.abs(lon) > 28 ? -3000 : 100 + alt * Math.exp(-((lon / 2.8) ** 2))
    }
    atm.solve(s)
    const band = (a: number, b: number) => {
      const rain = coords.flatMap(({ lon, lat }, i) =>
        lon > a && lon < b && lat > 40 && lat < 55 ? [s.rainfall[i]] : [],
      )
      return rain.reduce((sum, r) => sum + r, 0) / rain.length
    }
    return [band(-5, 0), band(8, 18)]
  }
  const [up, dn] = measure(0),
    [wet, dry] = measure(2200)
  assert.ok(wet > 1.45 * up && dry < 0.85 * dn)
  for (const p of [0, 10, 300, 900, 2400]) {
    let prior = p
    for (const e of [0, 150, 450, 1800, 3000]) {
      const r = runoff(p, e)
      assert.ok(r >= 0 && r <= prior)
      prior = r
    }
  }
})

test('Reservoir demand can dry a basin, close the outlet or leave a positive spill', () => {
  // 0 → 1 (basin) → 2 (sill) → 3 (ocean).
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
    boundary: Uint8Array.of(0, 0, 0, 1),
  }
  const s = initialState(4),
    f = flowState(4)
  s.z.set([13, 3, 10, -1])
  const limit = Float64Array.of(0, 3, 0, 0)
  const run = (q: number) => {
    const inflow = Float64Array.of(q, 0, 0, 0)
    route(m, s.z, s.runoff, f, 'channels', s, { lakeDeficit: limit, inflow })
    assert.equal(f.input, q)
    assert.equal(f.external, q)
    assert.ok(Math.abs(q - f.output - f.lakeLoss) < 1e-10)
    assert.equal(f.level[1], 10)
  }
  run(0)
  assert.equal(f.lakeDepth[1], 0)
  run(1)
  assert.ok(f.lakeDepth[1] > 0 && f.lakeDepth[1] < 7)
  assert.equal(f.output, 0)
  assert.ok(Math.abs(f.lakeFraction[1] - 1 / 3) < 1e-8)
  run(5)
  assert.equal(f.output, 2)
  assert.equal(f.lakeLoss, 3)
  assert.equal(f.lakeDepth[1], 7)
})
test('Symmetric slope exchange is conservative and stable with very large time steps', () => {
  const m = makeMesh(34, 820, 1300, 1000),
    s = initialState(m.n)
  const w = slopeWork(m)
  for (let i = 0; i < m.n; i++) {
    s.bed[i] = i % 2 ? 85 : 205
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e],
        k = m.neighbors.indexOf(i, m.offsets[j])
      assert.equal(w.faces[e], w.faces[k])
      assert.ok(w.faces[e] >= 0 && Number.isFinite(w.faces[e]))
    }
  }
  surface(s)
  const sum = () => s.z.reduce((v, z, i) => v + z * m.area[i], 0)
  const before = sum()
  for (let k = 0; k < 5; k++) {
    const rock = hillslopes(m, s, 1e9, w)
    assert.ok(rock >= 0)
    assert.ok(s.z.every((z) => z >= 85 - 1e-9 && z <= 205 + 1e-9))
    assert.ok(s.sediment.every((h) => h >= 0))
    assert.ok(Math.abs(sum() / before - 1) < 1e-11)
  }
})
test('Planet replay reproduces plates, water, air and erosion; checking a frame has no effect', () => {
  const p = new Planet(worldDefaults, 3072)
  p.advance(3)
  const c = p.snapshot()
  p.advance(4)
  const end = p.snapshot(),
    rain = p.state.rainfall.slice(),
    q = p.flow.discharge.slice()
  checkBalance(statistics(p))
  p.restore(c)
  p.refresh()
  assert.deepEqual(c, p.snapshot())
  p.advance(4)
  assert.deepEqual(end, p.snapshot())
  assert.deepEqual(rain, p.state.rainfall)
  assert.deepEqual(q, p.flow.discharge)
  assert.ok(p.balance.fluvial > 0 && p.balance.marine > 0 && p.state.exported > 0)
})
test('Rainless and ocean-heavy worlds stay finite. Halving geologic steps preserves motion.', () => {
  const c = {
    ...worldDefaults,
    seed: 42,
    pattern: 'islands' as const,
    humidity: 0,
    sea: 420,
    crust: 22,
    incision: 0,
  }
  const a = new Planet(c, 2016),
    b = new Planet(c, 2016, 1e6)
  a.advance(4)
  b.advance(8)
  assert.deepEqual(a.tectonics.crust, b.tectonics.crust)
  for (const p of [a, b]) {
    const v = statistics(p)
    checkBalance(v)
    assert.equal(v.input, 0)
    assert.equal(v.rock, 0)
    assert.ok(p.flow.lakeDepth.every((x) => !x))
    assert.ok(p.flow.ocean.every((v, i) => v === p.air.sea[i]))
  }
})
