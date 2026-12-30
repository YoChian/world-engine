import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { Planet, statistics } from '../src/planet/world.ts'
import { place } from '../src/planet/geo.ts'
import { worldDefaults, type WorldConfig } from '../src/planet/settings.ts'
import { nodePosition, type Domain } from '../src/nesting/window.ts'
import { riverSite, bankSite } from '../src/nesting/inspect.ts'
import { Patch, SPINUP } from '../src/nesting/patch.ts'
import { initialState, surface } from '../src/engine/fields.ts'
import { climateState } from '../src/planet/climate.ts'
import { inherit } from '../src/nesting/fields.ts'
import { trials, distances } from './joins.ts'
import { Bearings, crestAngles, combine } from '../src/analysis/orientation.ts'

type Case = Pick<WorldConfig, 'pattern' | 'seed'> & { target: 'river' | 'peak' }
const split = process.argv.includes('--split')
const join = split ? trials.split : trials.legacy
const suites = ['orientation-standard', 'alignment'] as const
const samples = suites.flatMap((suite) => {
  const { cases } = JSON.parse(readFileSync('validation/' + suite + '.json', 'utf8')) as { cases: Case[] }
  return cases.map((c) => ({ ...c, suite }))
})
assert.equal(new Set(samples.map((c) => c.seed)).size, samples.length)

function ridges(p: Patch, z: Float64Array, land: Uint8Array) {
  const { mesh: m, spacing } = p
  const rim = new Bearings(),
    interior = new Bearings(),
    core = new Bearings()
  const full = crestAngles(m, z, land, spacing, (i, angle, weight) => {
    const x = m.xy[2 * i],
      y = m.xy[2 * i + 1],
      d = Math.min(x, m.width - x, y, m.height - y) / spacing
    if (d <= 6) rim.add(angle, weight)
    else interior.add(angle, weight)
    if (d > 12) core.add(angle, weight)
  })
  assert.equal(full.count, rim.count + interior.count)
  return { full, rim, interior, core }
}
function measure(parent: Domain, p: Patch) {
  const { mesh: m, flow: f } = p
  // Use one initial mask and a fixed irregular mesh for all pre-erosion
  // ablations, changing only the taper on sub-grid relief.
  const land = () => Uint8Array.from(f.ocean, (v, i) => +(!v && f.lakeFraction[i] < 0.5))
  const mask = land()
  function synthesized(taper: boolean) {
    const s = initialState(m.n)
    inherit(parent, p.window, m, s, climateState(m.n), p.spacing, taper ? join : false)
    surface(s)
    return s.z
  }
  const a = synthesized(false),
    b = synthesized(true)
  const d = distances(m, p.spacing)
  for (let i = 0; i < m.n; i++)
    if (split ? d[i] >= 21 : p.inherited.fade[i] === 1) assert.equal(a[i], b[i])
  const direct = ridges(p, p.inherited.height, mask)
  const untapered = ridges(p, a, mask)
  const tapered = ridges(p, b, mask)
  const prepared = ridges(p, p.state.z, mask)
  p.advance(SPINUP)
  const evolved = ridges(p, p.state.z, land())
  return { direct, untapered, tapered, prepared, evolved }
}
const results: { suite: string; level: number; data: ReturnType<typeof measure> }[] = []
for (const [index, { seed, pattern, target, suite }] of samples.entries()) {
  const root = new Planet({ ...worldDefaults, quality: 'standard', seed, pattern })
  root.advance(12)
  let parent: Domain = root
  for (let level = 1; level <= 4; level++) {
    const at = target === 'river' ? ((level === 4 ? bankSite(parent) : null) ?? riverSite(parent)) : null
    const p = new Patch(
      parent,
      at ?? place(nodePosition(parent, statistics(parent).peak)),
      undefined,
      join,
    )
    if (level === 4) results.push({ suite, level, data: measure(parent, p) })
    else p.advance(SPINUP)
    parent = p
  }
  console.log(index + 1, '/', samples.length, suite, seed)
}
const summary = ['all', ...suites].flatMap((suite) => {
  const rows = results.filter((r) => suite === 'all' || suite === r.suite)
  return (['direct', 'untapered', 'tapered', 'prepared', 'evolved'] as const).flatMap((stage) =>
    (['full', 'rim', 'interior', 'core'] as const).map((region) => {
      const b = combine(rows.map((r) => r.data[stage][region]))!
      return {
        suite,
        stage,
        region,
        windows: b.windows,
        count: b.count,
        weight: b.weight,
        near8: b.near8,
        fourth: b.moments[0],
      }
    }),
  )
})
console.table(
  summary
    .filter((s) => s.suite === 'all')
    .map(({ stage, region, count, fourth: m }) => ({
      stage,
      region,
      count,
      cos: m.cos,
      sin: m.sin,
      r: m.r,
      p95: m.rotated95,
    })),
)
writeFileSync(
  split ? 'validation/margins-split.json' : 'validation/margins.json',
  JSON.stringify({ samples, level: 4, windows: results.length, summary }, null, 2) + '\n',
)
