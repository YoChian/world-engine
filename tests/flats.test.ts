import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeMesh, type Mesh } from '../src/engine/mesh.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { initialState } from '../src/engine/fields.ts'

/** A symmetric diamond. An upper flat cell routes to a chain on each
 * side of a ridge. Reversing all neighbor lists changes flood tie order. */
function diamond(reverse: boolean) {
  const edges = [[1, 2], [0, 3], [0, 3], [1, 2, 4, 5], [3], [3]]
  if (reverse) for (const a of edges) a.reverse()
  const m: Mesh = {
    n: 6,
    width: 4,
    height: 4,
    xy: Float64Array.of(0, 1, 1, 0, 1, 2, 2, 1, 3, 1, 2, 2),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 2, 4, 6, 10, 11, 12),
    neighbors: Uint32Array.from(edges.flat()),
    lengths: new Float64Array(12).fill(1),
    area: new Float64Array(6).fill(1),
    boundary: Uint8Array.of(1, 0, 0, 0, 0, 0),
  }
  return m
}
test('Virtual grade is independent of flood visit order, splits dry flats and does not touch the physical DEM', () => {
  const z = Float64Array.of(10, 10, 10, 10, 15, 15)
  for (const reverse of [false, true]) {
    const m = diamond(reverse),
      f = flowState(6)
    route(m, z, new Float64Array(6).fill(1), f, 'multi', undefined, { gradedFlats: true })
    assert.equal(f.receiver[3], 1)
    assert.equal(f.discharge[3], 3)
    assert.equal(f.discharge[1], 2.5)
    assert.equal(f.discharge[2], 2.5)
    assert.deepEqual(z, Float64Array.of(10, 10, 10, 10, 15, 15))
    assert.deepEqual(f.level, z)
    assert.equal(f.output, 5)
  }
})
test('Each submerged subtree drains to one spill, with the same water budget in either visit order', () => {
  const z = Float64Array.of(10, 5, 5, 3, 15, 15)
  for (const reverse of [false, true]) {
    const m = diamond(reverse),
      f = flowState(6)
    route(m, z, new Float64Array(6).fill(1), f, 'multi', undefined, {
      gradedFlats: true,
      lakeDeficit: new Float64Array(6).fill(0.25),
    })
    assert.equal(f.receiver[3], 1)
    assert.equal(f.weights[f.primaryEdge[3]], 1)
    assert.equal(f.input, 5)
    assert.ok(f.lakeLoss > 0)
    assert.equal(f.output + f.lakeLoss, f.input)
    assert.ok(f.absorbed[1] > f.absorbed[2])
  }
})
test('Many flats and outlets on irregular graphs maintain reverse topological order', () => {
  for (let k = 1; k <= 12; k++) {
    const m = makeMesh(k, 1600, 5000, 4000)
    const f = flowState(m.n)
    const s = initialState(m.n)
    s.runoff.fill(0.41)
    s.z.forEach(
      (_, i) =>
        (s.z[i] =
          (Math.floor(m.xy[2 * i] / 500) + Math.floor(m.xy[2 * i + 1] / 500) + k) % 4 === 0 ? 3 : 2),
    )
    route(m, s.z, s.runoff, f, 'channels', s, { gradedFlats: true })
    const done = new Set<number>()
    for (const i of f.order) {
      let sum = 0
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++)
        if (f.weights[e]) {
          assert.ok(done.has(m.neighbors[e]))
          sum += f.weights[e]
        }
      assert.ok(Math.abs(sum - (m.boundary[i] ? 0 : 1)) < 1e-12)
      done.add(i)
    }
    assert.equal(done.size, m.n)
    assert.ok(Math.abs(f.input - f.output) < f.input * 1e-10)
  }
})
