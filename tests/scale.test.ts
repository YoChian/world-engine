import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeMesh } from '../src/engine/mesh.ts'
import { refineNear, channelSites } from '../src/engine/refine.ts'
import { nearest } from '../src/validation/metrics.ts'
import { flowState } from '../src/engine/hydrology.ts'
import { YEAR } from '../src/engine/fields.ts'

test('Local refinement is deterministic, bounded and conserves the domain area', () => {
  const m = makeMesh(14, 512, 1500, 1000),
    path = [720, 350, 720, 500, 720, 650]
  const a = refineNear(m, path, 125, 14, 150, 300, 1275)
  assert.equal(a.n, 1275)
  assert.deepEqual(a.xy, refineNear(m, path, 125, 14, 150, 300, 1275).xy)
  const total = a.area.reduce((sum, area) => sum + area, 0)
  assert.ok(Math.abs(total - 1500000) < 1e-6)
  let center = 0
  for (let i = 0; i < a.n; i++) if (Math.abs(a.xy[2 * i] - 720) < 225) center++
  assert.ok(center > a.n * 0.57)
  assert.equal(refineNear(m, [], 42, 15, 0, 500), m)
  assert.throws(() => refineNear(m, path, 25, 0, 0, 0))
})
test('Only branches exceeding the specified flux guide refinement', () => {
  const m = makeMesh(14, 512, 1500, 1000),
    f = flowState(m.n, m.lengths.length)
  f.discharge[0] = YEAR * 2
  f.weights[0] = 0.9
  f.weights[1] = 0.1
  assert.equal(channelSites(m, f, 1, 10).length, 2 * Math.ceil(m.lengths[0] / 10))
  assert.equal(channelSites(m, f, 2, 10).length, 0)
  assert.throws(() => channelSites(m, f, 1, 0))
})
test('Thresholded point to segment tests match exact searches, including endpoints', () => {
  const d = nearest([
    [100, 50, 820, 630, 1, 1, 1],
    [470, 840, 780, 1100, 2, 1, 1],
  ])
  for (let i = -300; i < 1750; i += 53)
    for (let j = -200; j < 1650; j += 39)
      for (const r of [0, 300, 550]) {
        const v = d(i, j)
        assert.equal(d(i, j, r), v <= r ? v : Infinity)
      }
})
