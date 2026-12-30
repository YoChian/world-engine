import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeMesh, type Mesh } from '../src/engine/mesh.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { defaults, DT } from '../src/engine/fields.ts'
import { Model } from '../src/engine/model.ts'

function near(a: number, b: number, tolerance = 1e-10) {
  assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), a + ' ≠ ' + b)
}

test('clipped cells tile the region; undirected metric edges', () => {
  const m = makeMesh(12, 2500)
  near(
    m.area.reduce((a, b) => a + b),
    m.width * m.height,
  )
  for (let i = 0; i < m.n; i++) {
    assert.ok(m.area[i] > 0)
    for (let k = m.offsets[i]; k < m.offsets[i + 1]; k++) {
      const j = m.neighbors[k]
      assert.ok(m.lengths[k] > 0 && m.neighbors.subarray(m.offsets[j], m.offsets[j + 1]).includes(i))
    }
  }
})

test('three-metre pass uplift reroutes both upstream tributaries', () => {
  const m: Mesh = {
    n: 9,
    width: 6,
    height: 2,
    xy: new Float64Array(18),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 1, 3, 5, 9, 11, 13, 14, 15, 16),
    neighbors: Uint32Array.of(1, 0, 2, 1, 3, 2, 4, 7, 8, 3, 5, 4, 6, 5, 3, 3),
    lengths: new Float64Array(16).fill(1),
    area: new Float64Array(9).fill(1),
    boundary: Uint8Array.of(1, 0, 0, 0, 0, 0, 1, 0, 0),
  }
  const f = flowState(9),
    z = Float64Array.of(0, 20, 99, 110, 101, 20, 0, 120, 120)
  const r = new Float64Array(9).fill(1)
  route(m, z, r, f)
  assert.deepEqual([f.discharge[0], f.discharge[6]], [5, 2])
  z[2] += 3
  route(m, z, r, f)
  assert.deepEqual([f.discharge[0], f.discharge[6]], [2, 5])
  z[3] = -5
  route(m, z, r, f)
  assert.equal(z[3], -5)
  assert.equal(f.ocean[3], 0)
  assert.equal(f.level[3], 101)
  near(f.output, 7)
})

test('acyclic routing, sediment, water and height balance on all presets', () => {
  for (const preset of ['range', 'dome', 'rift'] as const) {
    const m = new Model({ ...defaults, preset }, 2000)
    const old = m.state.bed.slice()
    m.advance(120)
    const b = m.budget()
    near(b.output, b.input)
    near(b.eroded, b.stored + b.exported)
    assert.ok(b.eroded > 0 && b.stored > 0 && b.exported > 0)
    const { state: s, flow: f } = m,
      seen = new Set<number>()
    for (const i of f.order) {
      const j = f.receiver[i]
      assert.ok(j < 0 ? f.ocean[i] || m.mesh.boundary[i] : seen.has(j))
      if (j >= 0) assert.ok(f.level[j] <= f.level[i])
      seen.add(i)
      near(s.z[i], old[i] + s.uplifted[i] - s.eroded[i] + s.sediment[i], 1e-9)
      assert.ok(s.sediment[i] >= 0 && s.eroded[i] >= 0)
    }
    assert.equal(seen.size, m.mesh.n)
  }
})

test('zero rain disables fluvial transport; custom forcing replaces one module', () => {
  const m = new Model({ ...defaults, rain: 0 }, 1200, {
    uplift: (_mesh, s, _p, dt) => {
      s.bed[1] += dt * 0.001
    },
  })
  const h = m.state.bed[1]
  m.advance(5)
  near(m.state.z[1], h + 5 * DT * 0.001)
  assert.equal(m.budget().eroded, 0)
  assert.equal(m.budget().input, 0)
})

test('seed, checkpoint and batched stepping are reproducible', () => {
  const a = new Model(defaults, 700),
    b = new Model(defaults, 700)
  a.advance(7)
  const checkpoint = a.snapshot()
  a.advance(13)
  b.advance(20)
  assert.deepEqual(a.state.z, b.state.z)
  a.restore(checkpoint)
  a.advance(13)
  assert.deepEqual(a.snapshot(), b.snapshot())
  assert.deepEqual(a.flow.receiver, b.flow.receiver)
})

test('halving time steps keeps elapsed uplift with runoff disabled', () => {
  const a = new Model({ ...defaults, rain: 0 }, 1500),
    b = new Model({ ...defaults, rain: 0 }, 1500, {}, DT / 2)
  a.advance(10)
  b.advance(20)
  for (let i = 0; i < a.mesh.n; i++) near(a.state.z[i], b.state.z[i])
})

test('rock resistance modulates incision, settling switches off cleanly', () => {
  const soft = new Model({ ...defaults, settling: 0 }, 1800)
  const hard = new Model({ ...defaults, settling: 0 }, 1800)
  soft.state.lithology.fill(-1)
  hard.state.lithology.fill(1)
  soft.advance()
  hard.advance()
  const b = soft.budget()
  assert.ok(hard.budget().eroded < b.eroded)
  near(b.stored, 0)
  near(b.eroded, b.exported)
})

test('high forcing in the rift stays finite and balanced through a million years', () => {
  const m = new Model(
    {
      ...defaults,
      preset: 'rift',
      rain: 3000,
      gradient: -90,
      uplift: 4,
      erodibility: 3,
      contrast: 100,
      settling: 3,
    },
    2500,
  )
  m.advance(400)
  assert.ok(m.state.z.every(Number.isFinite))
  const b = m.budget()
  near(b.input, b.output)
  near(b.eroded, b.stored + b.exported)
})

test('radial cone: watch for locked 45° directions across seeds', () => {
  for (const seed of [1, 42, 2026]) {
    const m = makeMesh(seed, 12500, 100000, 100000)
    const z = Float64Array.from(
      m.area,
      (_, i) => 42000 - Math.hypot(m.xy[i * 2] - 50000, m.xy[i * 2 + 1] - 50000),
    )
    const f = flowState(m.n)
    route(m, z, new Float64Array(m.n).fill(1), f)
    let x = 0,
      y = 0,
      n = 0
    for (let i = 0; i < m.n; i++) {
      const j = f.receiver[i]
      if (j < 0 || z[j] <= 0) continue
      const angle = Math.atan2(m.xy[2 * j + 1] - m.xy[2 * i + 1], m.xy[2 * j] - m.xy[2 * i])
      x += Math.cos(8 * angle)
      y += Math.sin(8 * angle)
      n++
    }
    const bias = Math.hypot(x, y) / n
    console.log('seed', seed, '8th harmonic', bias.toFixed(4))
    assert.ok(n > 5000 && bias < 0.05)
  }
})
