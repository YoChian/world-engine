import assert from 'node:assert/strict'
import test from 'node:test'
import { trials, distances } from '../scripts/joins.ts'
import { relaxMesh } from '../src/engine/mesh.ts'
import { Planet, Patch, worldDefaults } from '../src/api.ts'
import { inherit } from '../src/nesting/fields.ts'
import { initialState } from '../src/engine/fields.ts'
import { climateState } from '../src/planet/climate.ts'

function grid(step: number) {
  const samples: number[] = []
  for (let y = 0; y <= 24; y++)
    for (let x = 0; x <= 32; x++) {
      const fixed = !y || y === 24 || !x || x === 32
      samples.push(
        step * (x + (fixed ? 0 : 0.08 * Math.sin(x * 0.7 + y))),
        step * (y + (fixed ? 0 : 0.06 * Math.cos(y * 1.7 + x))),
      )
    }
  return relaxMesh(Float64Array.from(samples), 32 * step, 24 * step, 0)
}
test('Transition variants preserve the perimeter, scale with the map and respect signed amplitudes', () => {
  const a = grid(1),
    b = grid(8)
  const d = distances(a, 1)
  for (const [name, join] of Object.entries(trials)) {
    const constant = new Float64Array(a.n).fill(2)
    const x = Float64Array.from(d, (_, i) => Math.sin(i / 11) - 0.3)
    const y = x.slice()
    const v = Float64Array.from(x, (h) => -h)
    const pinned = new Float64Array(a.n).fill(1)
    join(a, 1, constant, pinned)
    join(a, 1, x, pinned)
    join(a, 1, v, pinned)
    join(b, 8, y, pinned)
    for (let i = 0; i < d.length; i++) {
      assert.ok(constant[i] >= -1e-12 && constant[i] <= 2 + 1e-12, name)
      if (!d[i]) assert.ok(Math.abs(x[i]) < 1e-12 && Math.abs(constant[i]) < 1e-12, name)
      assert.ok(Math.abs(x[i] + v[i]) < 1e-11, name)
      assert.ok(Math.abs(x[i] - y[i]) < 1e-10, name)
      if (d[i] >= 11) assert.ok(constant[i] > 1.9, name)
      assert.equal(pinned[i], 1)
    }
  }
})
test('Explicit legacy boundary formula reproduces the original residual and leaves parent data untouched', () => {
  const p = new Planet(worldDefaults, 2200)
  const before = p.state.z.slice()
  const a = new Patch(p, { lon: -156, lat: -32 }, 1700, trials.legacy)
  const make = (legacy: boolean) => {
    const s = initialState(a.mesh.n)
    const h = inherit(
      p,
      a.window,
      a.mesh,
      s,
      climateState(a.mesh.n),
      a.spacing,
      legacy ? trials.legacy : true,
    )
    return { z: s.bed, h }
  }
  assert.deepEqual(make(false), make(true))
  assert.deepEqual(p.state.z, before)
})
