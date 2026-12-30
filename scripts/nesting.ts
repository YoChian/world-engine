import { writeFileSync } from 'node:fs'
import { type Place, place } from '../src/planet/geo.ts'
import { Planet, statistics, checkBalance } from '../src/planet/world.ts'
import { worldDefaults, type WorldConfig } from '../src/planet/settings.ts'
import { Patch, SPINUP } from '../src/nesting/patch.ts'
import { nodePosition, type Domain } from '../src/nesting/window.ts'
import { transit, riverSite } from '../src/nesting/inspect.ts'
import { prng } from '../src/engine/mesh.ts'

const cases: Partial<WorldConfig>[] = [
  { seed: 2026 },
  { seed: 0 },
  { seed: 42 },
  { seed: 88 },
  { seed: 4242 },
  { seed: 65537 },
  { seed: 17, pattern: 'islands', crust: 31 },
  { seed: 127, pattern: 'supercontinent', crust: 56 },
  { seed: 973, plates: 23 },
  { seed: 11, plates: 6 },
  { seed: 1042, sea: 400 },
  { seed: 287, sea: -420 },
]
const extended = process.argv.includes('--extended')
if (extended) {
  const random = prng(8894523)
  for (let i = 0; i < 36; i++)
    cases.push({
      seed: Math.floor(random() * 2147483647),
      pattern: (['continents', 'islands', 'supercontinent'] as const)[i % 3],
      sea: Math.floor(random() * 900 - 450),
      plates: 5 + Math.floor(random() * 23),
      crust: 25 + Math.floor(33 * random()),
    })
}
const rows = []
for (const config of cases) {
  const root = new Planet({ ...worldDefaults, quality: 'quick', ...config })
  root.advance(12)
  let parent: Domain = root
  for (let level = 1; level <= 4; level++) {
    const target: Place = riverSite(parent) ?? place(nodePosition(parent, statistics(parent).peak))
    const p = new Patch(parent, target)
    const initial = transit(p)
    p.advance(SPINUP)
    const stats = statistics(p),
      audit = p.audit()
    checkBalance(stats)
    if (
      audit.margin > 1e-6 ||
      audit.rainError > 1e-10 ||
      Math.abs(audit.water - stats.external) > Math.max(stats.external, 1) * 1e-10
    )
      throw Error('嵌套边界误差超限')
    const t = transit(p)
    rows.push({
      config,
      level,
      target,
      n: p.mesh.n,
      initialConnected: initial.connected,
      ...audit,
      connected: t.connected,
      incoming: t.traces.length,
      arrived: t.traces.filter((v) => v.arrived).length,
      q: t.water,
      linked: t.linked,
      main: t.traces[0] ?? null,
      waterError: Math.abs(stats.waterError) / Math.max(1, stats.input),
      solidsError: Math.abs(stats.sedimentError) / Math.max(1, stats.initial + stats.rock + stats.supply),
    })
    parent = p
  }
}
const summary = []
for (let level = 1; level <= 4; level++) {
  const r = rows.filter((x) => x.level === level)
  const sum = (key: keyof (typeof r)[number]) => r.reduce((a, b) => a + Number(b[key]), 0)
  summary.push({
    level,
    scenes: r.length,
    segments: sum('trunks'),
    routed: sum('routed'),
    connected: sum('connected'),
    edges: sum('proposed'),
    active: sum('active'),
    incoming: sum('incoming'),
    arrived: sum('arrived'),
    fraction: sum('linked') / (sum('q') || 1),
    mainMiss: r.filter((x) => x.main && !x.main.arrived).length,
  })
}
console.table(summary)
writeFileSync(
  new URL(
    extended ? '../validation/nesting-extended.json' : '../validation/nesting.json',
    import.meta.url,
  ),
  JSON.stringify({ summary, rows }, null, 2) + '\n',
)
