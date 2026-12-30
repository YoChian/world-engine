import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contains, readData, sample, terrain } from '../src/validation/data.ts'
import { calibrate, gauge, modes, network, simulate, upstream } from '../src/validation/analysis.ts'
import { match, nearest, type Line } from '../src/validation/metrics.ts'
import { flowState } from '../src/engine/hydrology.ts'
import type { Mesh } from '../src/engine/mesh.ts'

test('Alsea inputs are aligned and daily flow contains leap days', () => {
  const { meta: d, elevation, rainfall } = readData()
  assert.equal(d.station, '14306500')
  assert.equal(
    d.years.reduce((sum, y) => sum + y.days, 0),
    10958,
  )
  assert.equal(d.estimatedDays, 16)
  assert.ok(contains(d.basin)(...d.gauge))
  assert.equal(d.reaches.length, 205)
  assert.equal(new Set(d.reaches.map((r) => r.id)).size, 205)
  assert.ok(elevation.every((z) => z > -1000 && z < 20000))
  assert.ok(rainfall.every((p) => p > 0 && p < 10000))
  assert.ok(d.excludedMetres > 4000 && d.snapMetres < 100)
  const grid = Int16Array.of(1, 2, 3, 4, 10, 20, 30, 40)
  assert.equal(sample(grid, 4, 4, 2, 1, 1), 1)
  assert.equal(sample(grid, 4, 4, 2, 2, 2, 1), 25)
  assert.equal(sample(grid, 4, 4, 2, 4, 4), 4)
})

test('gauge counts first arrivals once even on a branching and rejoining graph', () => {
  // 0 splits to 1 (inside window) and 2. 1 drains to 3 (inside), 2 half reaches 3, half exits.
  const m = {
    n: 5,
    offsets: Uint32Array.of(0, 2, 3, 5, 6, 6),
    neighbors: Uint32Array.of(1, 2, 3, 3, 4, 4),
  } as Mesh
  const f = flowState(5, 6)
  f.order.set([4, 3, 2, 1, 0])
  f.weights.set([0.4, 0.6, 1, 0.5, 0.5, 1])
  assert.deepEqual([...upstream(m, f, Float64Array.of(10, 0, 10, 0, 10), 1)], [0.7, 1, 0.5, 1, 0])
})

test('distance compares line interiors and weights by length, not vertex counts', () => {
  const a: Line = [0, 0, 1000, 0, 1, 1, 1],
    b: Line = [0, 0, 500, 0, 1, 1, 1]
  assert.equal(nearest([a])(123, 42), 42)
  assert.equal(nearest([a])(1300, 400), 500)
  const r = match([b], [a]).metrics
  assert.equal(r.recall, 0.8)
  assert.equal(r.precision, 1)
  assert.equal(r.mean, 125)
})

test('holdout data cannot alter the fitted coefficient', () => {
  const { meta: d } = readData()
  const before = calibrate(d.years, d.reportedArea)
  for (const y of d.years)
    if (y.year >= 2011) {
      y.rain = 1
      y.flow = 0
    }
  assert.equal(before, calibrate(d.years, d.reportedArea))
  assert.ok(Math.abs(before - 0.676052) < 1e-5)
})

test('real terrain routes without using the reference network or clipping by the reference divide', () => {
  const t = terrain(readData())
  for (const mode of modes) {
    const r = network(t, mode, 0.05).metrics
    assert.ok(r.iou > 0.96 && r.waterError < 1e-10)
    assert.ok(r.recall > 0.8 && r.precision > 0.85)
    assert.ok(r.area > 840 && r.area < 870 && r.edgeKm2 === 0)
    assert.ok(Math.abs(r.observed - 39.20487) < 1e-4)
    assert.ok(r.q > 30 && r.q < 32)
    const initial = gauge(t)
    const mask = t.reference.slice(),
      ref = t.d.reaches
    t.reference.fill(0)
    t.d.reaches = []
    simulate(t, mode, t.average)
    const after = gauge(t)
    assert.equal(after.area, initial.area)
    assert.equal(after.volume, initial.volume)
    assert.equal(after.iou, 0)
    t.reference.set(mask)
    t.d.reaches = ref
  }
})
