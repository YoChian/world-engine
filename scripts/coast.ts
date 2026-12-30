import { writeFileSync } from 'node:fs'
import { Planet, checkBalance, statistics, routingScale } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { Patch, SPINUP } from '../src/nesting/patch.ts'
import { gates } from '../src/nesting/transfer.ts'
import { CoastSurvey, lowlands, mouth, tally } from '../src/analysis/coast.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { transit } from '../src/nesting/inspect.ts'

function run(p: Patch) {
  const { mesh: m, flow: f, state: s, level, spacing } = p
  const sites = lowlands(m, s.z, f, level === 2 ? 5000 : 500, level === 2 ? 100 : 10)
  const gate = gates[level]
  const snapshot = p.snapshot()
  const noMemory = { ...s, channelTo: new Int32Array(m.n).fill(-1) }
  const split = flowState(m.n, m.neighbors.length)
  const options = {
    ...routingScale(spacing),
    guide: p.boundary,
    stage: p.preparation.stage,
    terminal: p.boundary.terminal,
    inflow: p.waterInput,
    lakeDeficit: p.climate.deficit,
  }
  const modes = {
    channel: new CoastSurvey(m, sites, gate),
    instant: new CoastSurvey(m, sites, gate),
    flood: new CoastSurvey(m, sites, gate),
  }
  let missed = 0
  for (let k = 0; k <= 32; k++) {
    if (k) p.advance()
    checkBalance(statistics(p))
    const a = transit(p)
    missed += a.segments - a.connected
    const original = p.gradedFlats ? modes.channel : modes.flood
    original.observe(m, s.z, f)
    route(m, s.z, s.runoff, split, 'channels', noMemory, options)
    if (Math.abs(split.input - split.output - split.lakeLoss) > 1e-9 * Math.max(1, split.input))
      throw Error('对照水量误差过大')
    modes.instant.observe(m, s.z, split)
    // Retain the same landscape and channel history, vary *only* the
    // equal-stage resolver. No experimental route feeds back into the state.
    route(m, s.z, s.runoff, split, 'channels', s, { ...options, gradedFlats: !p.gradedFlats })
    if (Math.abs(split.input - split.output - split.lakeLoss) > 1e-9 * Math.max(1, split.input))
      throw Error('等高区对照水量误差过大')
    const alternative = p.gradedFlats ? modes.flood : modes.channel
    alternative.observe(m, s.z, split)
  }
  p.restore(snapshot)
  return {
    level,
    dt: p.dt,
    spacing,
    gate,
    sites: sites.length,
    missed,
    channel: modes.channel.result,
    instant: modes.instant.result,
    flood: modes.flood.result,
  }
}
const rows = []
const cases = [2026, 1297, 4718, 8801, 46, 2718, 78898, 30305, 120220, 725, 16701, 2137]
const short = process.argv.includes('--short')
const legacy = process.argv.includes('--flood')
for (const seed of short ? cases.slice(0, 2) : cases) {
  const quality = seed === 2026 || seed === 1297 || seed === 4718 || seed === 8801 ? 'standard' : 'quick'
  const world = new Planet({ ...worldDefaults, seed, quality }, undefined, undefined, {
    gradedFlats: !legacy,
  })
  world.advance(12)
  const focus = mouth(world)
  if (!focus) throw Error('行星上未找到河口')
  let p = new Patch(world, focus)
  p.advance(SPINUP)
  for (let k = 2; k <= 3; k++) {
    const pos = mouth(p)
    if (!pos) break
    p = new Patch(p, pos)
    p.advance(SPINUP)
    const row = { seed, quality, pos, ...run(p) }
    console.log(
      seed,
      quality,
      k,
      row.sites,
      row.channel.repeated,
      row.channel.switched,
      row.instant.switched,
    )
    rows.push(row)
  }
}
const summary = []
for (const level of [2, 3])
  for (const quality of ['standard', 'quick', 'all'])
    for (const mode of ['channel', 'instant', 'flood'] as const) {
      const group = rows.filter((x) => x.level === level && (quality === 'all' || x.quality === quality))
      const sum = tally()
      for (const x of group)
        for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += x[mode][k]
      summary.push({
        level,
        quality,
        mode,
        windows: group.length,
        sites: group.reduce((v, x) => v + x.sites, 0),
        ...sum,
      })
    }
console.table(summary.filter((x) => x.quality === 'all'))
if (!short)
  writeFileSync(
    legacy ? 'validation/coast-flood.json' : 'validation/coast.json',
    JSON.stringify({ startStep: SPINUP, steps: 32, summary, rows }, null, 2) + '\n',
  )
