import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { prng } from '../src/engine/mesh.ts'

type Vector = [number, number, number]
type Sample = { seed: number; trial: string; level: number; outer: [Vector, Vector] }
type Summary = {
  trial: string
  level: number
  profiles: { n: number; r4: { r: number } }[]
  rms: { gradient: number }[]
}
type Data = { limit: number; summary: Summary[]; samples: Sample[] }

function read(name: string): Data {
  return JSON.parse(readFileSync('validation/transitions' + name + '.json', 'utf8'))
}

function arrange(s: Sample[], name: string, seeds: number[]) {
  const rows = s.filter((r) => r.trial === name)
  return seeds.map((seed) => {
    const levels = rows.filter((r) => r.seed === seed).sort((a, b) => a.level - b.level)
    assert.deepEqual(
      levels.map((r) => r.level),
      [1, 2, 3, 4],
    )
    const v = levels.flatMap((r) => r.outer.flat())
    assert.equal(v.length, 24)
    assert.ok(v.every(Number.isFinite))
    return Float64Array.from(v)
  })
}

// Pool the weighted vectors inside each layer/band before measuring their
// resultant lengths. Resample a whole world with all its layers at once.
function rms(worlds: Float64Array[], pick: number[]) {
  const sum = new Float64Array(24)
  for (const id of pick) for (let j = 0; j < 24; j++) sum[j] += worlds[id][j]
  let r = 0
  for (let j = 0; j < 24; j += 3) {
    assert.ok(sum[j + 2] > 0)
    r += (sum[j] ** 2 + sum[j + 1] ** 2) / sum[j + 2] ** 2
  }
  return Math.sqrt(r / 8)
}

const repeats = 4096
function paired(a: Float64Array[], b: Float64Array[]) {
  const draw = prng(0x66433)
  const values = new Float64Array(repeats)
  const pick = a.map((_, i) => i)
  const observed = rms(a, pick) - rms(b, pick)
  for (let i = 0; i < repeats; i++) {
    for (let k = 0; k < a.length; k++) pick[k] = Math.floor(draw() * a.length)
    values[i] = rms(a, pick) - rms(b, pick)
  }
  values.sort()
  return { observed, low: values[Math.floor(repeats * 0.025)], high: values[Math.floor(repeats * 0.975)] }
}

function compare(data: Data) {
  const { samples, summary } = data
  const seeds = Array.from(new Set(samples.map((r) => r.seed)))
  assert.equal(seeds.length, data.limit)
  const names = Array.from(new Set(summary.map((r) => r.trial)))
  const rows = (name: string) => summary.filter((r) => r.trial === name).sort((a, b) => a.level - b.level)
  const baseline = rows('legacy'),
    old = arrange(samples, 'legacy', seeds)
  const wider = arrange(samples, 'wider', seeds)
  return names.map((trial) => {
    const layers = rows(trial)
    const vectors = arrange(samples, trial, seeds)
    function metric(start: number, end: number) {
      const r = layers.flatMap((l) => l.profiles.slice(start, end).map((p) => p.r4.r ** 2))
      assert.equal(r.length, 4 * (end - start))
      return Math.sqrt(r.reduce((a, b) => a + b, 0) / r.length)
    }
    const overall = metric(0, 2)
    assert.ok(
      Math.abs(
        overall -
          rms(
            vectors,
            seeds.map((_, i) => i),
          ),
      ) < 1e-12,
    )
    const maxRim = Math.max(...layers.map((l, i) => l.rms[4].gradient / baseline[i].rms[4].gradient))
    const minCount = Math.min(
      ...layers.flatMap((l, i) => l.profiles.slice(0, 2).map((p, k) => p.n / baseline[i].profiles[k].n)),
    )
    const minSlope = [0, 1].map((k) =>
      Math.min(...layers.map((l, i) => l.rms[k].gradient / baseline[i].rms[k].gradient)),
    )
    return {
      trial,
      overall,
      byBand: [0, 1, 2, 3].map((i) => metric(i, i + 1)),
      minCount,
      maxRim,
      minSlope,
      fromLegacy: paired(old, vectors),
      fromWider: paired(wider, vectors),
    }
  })
}

const sources = ['', '-holdout', '-new']
const data = sources.map(read)
const all = data.flatMap((group) => Array.from(new Set(group.samples.map((r) => r.seed))))
assert.equal(new Set(all).size, all.length)
const results = data.map((group, i) => ({
  source: 'transitions' + sources[i] + '.json',
  count: group.limit,
  stats: compare(group),
}))
for (const group of results) {
  console.log(group.source)
  for (const row of group.stats) {
    const { trial, overall, byBand, minCount, maxRim, fromLegacy } = row
    console.log(
      trial,
      ...[overall, ...byBand, minCount, maxRim, fromLegacy.low, fromLegacy.high].map((x) => x.toFixed(4)),
    )
  }
}
writeFileSync('validation/transitions-score.json', JSON.stringify({ repeats, results }, null, 2) + '\n')
