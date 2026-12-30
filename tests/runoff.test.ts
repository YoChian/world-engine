import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runoff } from '../src/planet/climate.ts'
import {
  catchments,
  fitOmega,
  partition,
  scoreRunoff,
  estimate,
  heldHUC,
} from '../src/analysis/runoff.ts'

test('CAMELS preserves off-domain observations and station identifiers. Validation regions never enter fitting.', () => {
  const csv = readFileSync(new URL('../validation/data/camels.csv', import.meta.url), 'utf8')
  const data = catchments(csv)
  assert.deepEqual(data.missingQ, ['03281100'])
  assert.equal(data.rows[0].id, '01013500')
  assert.equal(data.rows.filter((r) => r.q > r.p).length, 12)
  const { train, test } = partition(data.rows)
  assert.equal(train.length, 398)
  assert.equal(test.length, 272)
  assert.ok(new Set(train.map((r) => r.huc)).size === 13)
  assert.deepEqual([...new Set(test.map((r) => r.huc))].sort(), heldHUC)
  const omega = fitOmega(train)
  assert.equal(omega, 2.6)
  const hold = scoreRunoff(estimate(test, omega))
  assert.ok(Math.abs(hold.default.maeRatio - 0.10978451481343587) < 1e-10)
  assert.ok(hold.fitted.maeRatio < hold.default.maeRatio)
  assert.ok(hold.fitted.rmseMm > hold.default.rmseMm)
  const perturbed = data.rows.map((r) => (test.includes(r) ? { ...r, q: r.q + 1000 } : r))
  assert.deepEqual(partition(perturbed).train, train)
  const sample = csv.split(/\r?\n/).slice(0, 2)
  assert.throws(() => catchments([...sample, sample[1]].join('\n')))
  assert.throws(() => catchments(sample.join('\n').replace(/,[0-9.]+$/, ',-1')))
})

test('Fu runoff is homogeneous and the search recovers a known coefficient', () => {
  const rows = [0.14, 0.5, 1, 1.6, 3].map((pet, i) => ({
    id: String(i),
    huc: '01',
    p: 700,
    pet: pet * 700,
    q: runoff(700, pet * 700, 2.13),
  }))
  assert.equal(fitOmega(rows), 2.13)
  for (const r of rows) assert.ok(Math.abs(r.q - 700 * runoff(1, r.pet / 700, 2.13)) < 1e-8)
})
