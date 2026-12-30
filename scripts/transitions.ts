import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import {
  Planet,
  Patch,
  place,
  SPINUP,
  worldDefaults,
  bankSite,
  riverSite,
  statistics,
  nodePosition,
  type Domain,
  type WorldConfig,
} from '../src/api.ts'
import { faceWidths } from '../src/engine/hillslopes.ts'
import { prng } from '../src/engine/mesh.ts'
import { Bearings, crestAngles, combine } from '../src/analysis/orientation.ts'
import { distances, trials } from './joins.ts'
import type { ReliefJoin } from '../src/nesting/fields.ts'

type Scenario = Pick<WorldConfig, 'seed' | 'pattern'> & { target: 'river' | 'peak' }
const held = process.argv.includes('--holdout')
const fresh = process.argv.includes('--new')
const path = fresh
  ? 'prng(0x384c1c07)'
  : 'validation/' + (held ? 'alignment' : 'orientation-standard') + '.json'
const random = prng(0x384c1c07)
const scenarios: Scenario[] = fresh
  ? Array.from({ length: 36 }, (_, i) => ({
      seed: Math.floor(random() * 0x80000000),
      pattern: (['continents', 'islands', 'supercontinent'] as const)[i % 3],
      target: i % 2 ? 'peak' : 'river',
    }))
  : JSON.parse(readFileSync(path, 'utf8')).cases
const limit = process.argv.includes('--smoke') ? 2 : scenarios.length
const bands = ['oneToThree', 'threeToSix', 'sixToTwelve', 'interior', 'allOverOne']
const bucket = (d: number) => (d <= 3 ? 0 : d <= 6 ? 1 : d <= 12 ? 2 : 3)

function measure(p: Patch, raw: Float64Array, anchor: Float64Array, join: ReliefJoin) {
  const { mesh: m, spacing: s, flow: f } = p
  const height = p.inherited.height
  const d = distances(m, s)
  const land = Uint8Array.from(f.ocean, (v, i) => +(!v && f.lakeFraction[i] < 0.5 && height[i] >= 0))
  const z = new Float64Array(m.n),
    delta = new Float64Array(m.n)
  const wave = raw.slice()
  join(m, s, wave, anchor)
  for (let i = 0; i < m.n; i++) {
    const h = height[i]
    // Collect only land crests before conditioning, on a fixed set of samples.
    const v = wave[i] * anchor[i]
    delta[i] = h > 0 ? Math.max(v, -0.7 * h - s * 0.009) : Math.min(v, -0.7 * h + s * 0.009)
    z[i] = h + delta[i]
    if (p.rim[i]) assert.ok(Math.abs(delta[i]) < 1e-8)
  }
  const axes = bands.map(() => new Bearings())
  axes[4] = crestAngles(m, z, land, s, (i, angle, w) => axes[bucket(d[i])].add(angle, w), 1)
  const faces = faceWidths(m)
  // Compare perturbations of actual slopes, including the first edge out
  // of the perimeter, weighted by the diamond area of each primal-dual pair.
  const residual = [0, 0, 0, 0, 0],
    area = [0, 0, 0, 0, 0]
  for (let i = 0; i < m.n; i++)
    if (land[i]) {
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
        const j = m.neighbors[e]
        if (j <= i || !land[j] || faces[e] <= 0) continue
        const k = bucket((d[i] + d[j]) / 2)
        const w = (m.lengths[e] * faces[e]) / 2
        const diff = (delta[i] - delta[j]) / m.lengths[e]
        residual[k] += diff * diff * w
        area[k] += w
        if ((p.rim[i] || p.rim[j]) && !(p.rim[i] && p.rim[j])) {
          residual[4] += diff * diff * w
          area[4] += w
        }
      }
    }
  return { axes, residual, area }
}
const data: { level: number; trial: string; stats: ReturnType<typeof measure> }[] = []
for (const [k, { seed, pattern, target }] of scenarios.slice(0, limit).entries()) {
  const root = new Planet({ ...worldDefaults, quality: 'standard', seed, pattern })
  root.advance(12)
  let parent: Domain = root
  for (let level = 1; level <= 4; level++) {
    const at = target === 'river' ? ((level === 4 ? bankSite(parent) : null) ?? riverSite(parent)) : null
    // A solver retry may choose a previous mesh. Keep the wave associated
    // with each candidate, then read only the one actually selected.
    const saved = new Map<object, [Float64Array, Float64Array]>()
    const record: ReliefJoin = (m, s, raw, anchor) => {
      saved.set(m, [raw.slice(), anchor])
      trials.legacy(m, s, raw, anchor)
    }
    const p = new Patch(
      parent,
      at ?? place(nodePosition(parent, statistics(parent).peak)),
      undefined,
      record,
    )
    const [raw, anchor] = saved.get(p.mesh)!
    for (const [trial, join] of Object.entries(trials)) {
      data.push({ level, trial, stats: measure(p, raw, anchor, join) })
    }
    p.advance(SPINUP)
    parent = p
  }
  console.log(k + 1, '/', limit, seed)
}
const summary = [1, 2, 3, 4].flatMap((level) =>
  Object.keys(trials).map((trial) => {
    const rows = data.filter((n) => n.level === level && n.trial === trial).map((n) => n.stats)
    const profiles = bands.map((band, i) => {
      const b = combine(rows.map((r) => r.axes[i]))
      return { band, n: b?.count, r4: b?.moments[0], r8: b?.moments[2], near8: b?.near8 }
    })
    const rms = ['zeroToThree', 'threeToSix', 'sixToTwelve', 'interior', 'fromRim'].map((band, i) => {
      const sum = rows.reduce((n, r) => n + r.residual[i], 0)
      const w = rows.reduce((n, r) => n + r.area[i], 0)
      return { band, gradient: Math.sqrt(sum / Math.max(1, w)) }
    })
    return { level, trial, profiles, rms }
  }),
)
// Store the weighted vector by world and band so that paired resampling
// never treats correlated crests or nested windows as independent data.
const samples = data.map(({ level, trial, stats }, i) => ({
  seed: scenarios[Math.floor(i / (4 * Object.keys(trials).length))].seed,
  level,
  trial,
  outer: stats.axes.slice(0, 2).map((b) => [b.moments[0].cos, b.moments[0].sin, b.weight]),
}))
const result = { source: path, limit, summary, samples }
for (const x of summary)
  console.log(
    x.level,
    x.trial,
    ...x.profiles.map((k) => k.r4?.cos.toFixed(4)),
    x.rms[4].gradient.toPrecision(3),
  )
if (limit === scenarios.length)
  writeFileSync(
    'validation/transitions' + (fresh ? '-new' : held ? '-holdout' : '') + '.json',
    JSON.stringify(result) + '\n',
  )
