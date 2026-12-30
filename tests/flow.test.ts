import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Mesh } from '../src/engine/mesh.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { erode, scratch } from '../src/engine/erosion.ts'
import { defaults, initialState } from '../src/engine/fields.ts'
import { Model } from '../src/engine/model.ts'

const params = { ...defaults, routing: 'multi' as const }
function near(actual: number, expected: number) {
  assert.ok(
    Math.abs(actual - expected) < 1e-11 * Math.max(1, Math.abs(expected)),
    actual + ' vs ' + expected,
  )
}

// A fork with two open boundaries, unequal distances, and the same slope on each branch.
function fork(): Mesh {
  return {
    n: 3,
    width: 300,
    height: 1,
    xy: Float64Array.of(0, 0, 100, 0, 300, 0),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 1, 3, 4),
    neighbors: Uint32Array.of(1, 0, 2, 1),
    lengths: Float64Array.of(100, 100, 200, 200),
    boundary: Uint8Array.of(1, 0, 1),
    area: Float64Array.of(1, 3, 5),
  }
}

test('multi-flow weights use variable exponent on drop, with lengths outside the power', () => {
  const m = fork(),
    f = flowState(3),
    z = Float64Array.of(10, 20, 0),
    r = Float64Array.of(0, 10, 0)
  route(m, z, r, f, 'multi')
  const expected = 1 / (1 + 2 ** 0.6)
  near(f.weights[1], expected)
  near(f.discharge[0], 30 * expected)
  near(f.discharge[2], 30 * (1 - expected))
  assert.equal(f.receiver[1], 2)
  m.lengths.fill(100)
  z[0] = 0
  route(m, z, r, f, 'multi')
  assert.equal(f.weights[1], 0.5)
  assert.equal(f.receiver[1], 0)
  z[1] = -1
  route(m, z, r, f, 'multi')
  assert.ok(f.weights.every((v) => v === 0))
})

test('one implicit elevation solve per fork with conservative branch loads', () => {
  const m = fork(),
    f = flowState(3),
    s = initialState(3),
    work = scratch(3),
    dt = 2500
  s.bed.set([10, 20, 0])
  s.z.set(s.bed)
  s.runoff[1] = 1e6 / 3
  s.resistance.fill(1)
  route(m, s.z, s.runoff, f, 'multi')
  erode(m, s, { ...params, settling: 0 }, f, dt, work)
  const a = (8e-6 * dt * Math.sqrt(1e6 * f.weights[1])) / 100
  const b = (8e-6 * dt * Math.sqrt(1e6 * f.weights[2])) / 200
  const z = (20 + a * 10) / (1 + a + b)
  near(s.bed[1], z)
  near(s.exported, (20 - z) * 3)
  near(work.load[0], s.exported * f.weights[1])
  near(work.load[2], s.exported * f.weights[2])
})

test('closed depression spills along one flood parent without cutting the lake floor', () => {
  const m = fork(),
    f = flowState(3),
    s = initialState(3)
  s.z.set([10, -5, 20])
  s.bed.set(s.z)
  s.runoff.fill(1)
  s.resistance.fill(1)
  route(m, s.z, s.runoff, f, 'multi')
  assert.equal(f.level[1], 10)
  assert.equal(f.weights[1], 1)
  assert.equal(f.weights[2], 0)
  near(f.output, 3)
  erode(m, s, params, f, 2500, scratch(3))
  near(s.bed[1], -5)
})

test('all positive CSR edges point downstream, sum to unity and conserve both fluxes', () => {
  for (const preset of ['range', 'dome', 'rift'] as const) {
    const m = new Model({ ...params, preset }, 1800)
    const { flow: f, mesh: g } = m
    m.advance(80)
    const seen = new Set<number>()
    let splits = 0
    for (const i of f.order) {
      let sum = 0,
        max = 0,
        primary = 0
      for (let e = g.offsets[i]; e < g.offsets[i + 1]; e++) {
        const w = f.weights[e],
          j = g.neighbors[e]
        assert.ok(w >= 0 && w <= 1)
        if (w > 0) assert.ok(seen.has(j) && f.level[j] <= f.level[i])
        sum += w
        if (f.receiver[i] === j) primary = w
        max = Math.max(max, w)
      }
      near(sum, f.receiver[i] < 0 ? 0 : 1)
      near(primary, max)
      if (max > 0 && max < 1) splits++
      seen.add(i)
    }
    assert.ok(splits > 100)
    const b = m.budget()
    near(b.input, b.output)
    near(b.eroded, b.stored + b.exported)
    assert.ok(m.state.sediment.every((v) => v >= 0))
  }
})

test('single-flow reproduces the original 20万年 reference budget', () => {
  const m = new Model({ ...defaults, routing: 'single' })
  m.advance(80)
  const b = m.budget()
  near(b.peak, 1643.3537280398434)
  near(b.eroded, 471807073815.57074)
  near(b.stored, 86785898170.72949)
  near(b.exported, 385021175644.8408)
})
