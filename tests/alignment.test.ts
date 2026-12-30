import assert from 'node:assert/strict'
import test from 'node:test'
import { pairAngles, pairSummary } from '../src/analysis/alignment.ts'
import { RAD } from '../src/planet/geo.ts'

test('Pair angles ignore direction reversal and rotation, indices, duplicates and far samples', () => {
  const points = [
    { x: 2, y: 0, angle: 0, weight: 2 },
    { x: 8, y: 0, angle: Math.PI, weight: 3 },
    { x: 2, y: 6, angle: Math.PI / 2, weight: 5 },
  ]
  const a = pairAngles(points, 1)
  assert.equal(a.pairs, 3)
  assert.equal(a.parallel, 6 / 31)
  assert.equal(a.perpendicular, 25 / 31)
  assert.equal(a.tightPerpendicular, a.perpendicular)
  assert.deepEqual(pairAngles([...points].reverse(), 1), a)
  assert.deepEqual(
    pairAngles(
      points.map((p) => ({ ...p, angle: p.angle + 23 * RAD, x: p.x - 4, y: p.y - 3 })),
      1,
    ),
    a,
  )
  assert.equal(pairAngles([points[0], { ...points[1], x: 24 }], 1).pairs, 0)
  assert.equal(pairAngles([points[0], points[0]], 1).pairs, 0)
  assert.equal(pairSummary([a]), null)
  assert.throws(() => pairAngles(points, 0))
})

test('A nearly parallel pair can become exactly parallel under the angle quantisation control', () => {
  const a = pairAngles(
    [
      { x: 0, y: 0, angle: 3 * RAD, weight: 1 },
      { x: 0, y: 11, angle: 13 * RAD, weight: 1 },
    ],
    1,
  )
  assert.equal(a.parallel, 0)
  assert.equal(a.snapParallel, 1)
  const group = pairSummary([{ ...a, pairs: 600 }, { ...a, pairs: 900, parallel: 1 }, a])!
  assert.equal(group.windows, 2)
  assert.equal(group.parallel.mean, 0.5)
  assert.equal(group.pairs, 1500)
})
