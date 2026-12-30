import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import * as current from '../src/api.ts'
import { prng } from '../src/engine/mesh.ts'
import { estuaries } from '../src/analysis/estuary.ts'
const baseline = process.argv.includes('--baseline')
async function reference(): Promise<typeof current> {
  // Read the archived, self-contained engine without switching branches or
  // running the current implementation under a misleading baseline label.
  const file = execFileSync('git', ['show', 'bc8d9e2228703adc5ce02327b1c5e3bb684cd621:world-engine.mjs'])
  if (
    createHash('sha256').update(file).digest('hex') !==
    'c278ef309567aed2c9984d72aabfd1ced8235988ac42de2640b5a3339f2e3cd0'
  )
    throw Error('基准版内容校验失败')
  return import('data:text/javascript;base64,' + file.toString('base64'))
}
const api = baseline ? await reference() : current
const { Planet, Patch, worldDefaults, mouth, SPINUP, MAX_LOCAL_STEP, statistics, checkBalance, transit } =
  api
const seeds = [2026, 1297, 4718, 8801, 46, 2718, 78898, 30305, 120220, 725, 16701, 2137]
const random = prng(724680)
for (let i = 0; i < 24; i++) seeds.push(Math.floor(2147483648 * random()))
type Row = {
  seed: number
  quality: string
  pattern: string
  level: number
  lon: number
  lat: number
  initial: ReturnType<typeof estuaries>
  at16: ReturnType<typeof estuaries>
  worst: number
  maxLost: number
  failedSteps: number
  disjoint: number
  water: number
  solid: number
  inlets?: current.Patch['preparation']['sea']
  n?: number
}
const rows: Row[] = []
for (const [k, seed] of seeds.entries()) {
  const quality = k < 4 ? 'standard' : 'quick'
  const pattern = k < 12 ? 'continents' : (['continents', 'supercontinent', 'islands'] as const)[k % 3]
  const root = new Planet({ ...worldDefaults, seed, quality, pattern })
  root.advance(12)
  let parent: current.Model = root
  for (let level = 1; level <= 4; level++) {
    const pos = mouth(parent)
    if (!pos) break
    const p: current.Patch = new Patch(parent, pos)
    const row = {
      seed,
      quality,
      pattern,
      level,
      lon: pos.lon,
      lat: pos.lat,
      n: baseline ? undefined : p.mesh.n,
      inlets: p.preparation.sea,
      initial: estuaries(p),
      at16: estuaries(p),
      worst: 0,
      maxLost: 0,
      failedSteps: 0,
      disjoint: 0,
      water: 0,
      solid: 0,
    }
    let checkpoint
    for (let t = 0; t <= MAX_LOCAL_STEP; t++) {
      if (t) p.advance()
      if (t === SPINUP) checkpoint = p.snapshot()
      const v = estuaries(p)
      if (t === SPINUP) row.at16 = v
      if (v.isolated) row.failedSteps++
      row.worst = Math.max(row.worst, v.isolated)
      row.maxLost = Math.max(row.maxLost, v.peak)
      const a = transit(p)
      row.disjoint = Math.max(row.disjoint, a.segments - a.connected)
      const stats = statistics(p)
      checkBalance(stats)
      row.water = Math.max(row.water, Math.abs(stats.waterError) / Math.max(1, stats.input))
      row.solid = Math.max(
        row.solid,
        Math.abs(stats.sedimentError) / Math.max(1, stats.initial + stats.supply + stats.rock),
      )
    }
    p.restore(checkpoint!)
    rows.push(row)
    parent = p
    console.log(
      k + 1,
      seed,
      level,
      row.at16.outlets,
      row.worst,
      row.failedSteps,
      row.disjoint,
      Math.round(row.maxLost),
    )
  }
}
const summary = [1, 2, 3, 4].map((level) => {
  const group = rows.filter((r) => r.level === level)
  const sum = (f: (r: (typeof rows)[number]) => number) => group.reduce((s, r) => s + f(r), 0)
  return {
    level,
    windows: group.length,
    outlets: sum((r) => r.at16.outlets),
    isolated: sum((r) => r.at16.isolated),
    failedWindows: sum((r) => Number(r.failedSteps > 0)),
    failedSteps: sum((r) => r.failedSteps),
    broken: sum((r) => r.disjoint),
    peakLost: Math.max(...group.map((r) => r.maxLost)),
  }
})
console.table(summary)
writeFileSync(
  'validation/estuaries' + (baseline ? '-baseline' : '') + '.json',
  JSON.stringify({ baseline, steps: MAX_LOCAL_STEP + 1, summary, rows }, null, 2) + '\n',
)
