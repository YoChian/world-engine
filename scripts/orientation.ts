import { writeFileSync } from 'node:fs'
import { prng } from '../src/engine/mesh.ts'
import { Planet, statistics } from '../src/planet/world.ts'
import { place } from '../src/planet/geo.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { nodePosition, type Domain, scaleNames } from '../src/nesting/window.ts'
import { riverSite, bankSite } from '../src/nesting/inspect.ts'
import { Patch, SPINUP } from '../src/nesting/patch.ts'
import { orientation, combine } from '../src/analysis/orientation.ts'

const random = prng(123417)
const standard = process.argv.includes('--standard')
const quality = standard ? 'standard' : 'quick'
const cases = Array.from({ length: 36 }, (_, k) => ({
  seed: k === 0 ? 2026 : Math.floor(random() * 0x80000000),
  pattern: (['continents', 'islands', 'supercontinent'] as const)[k % 3],
  target: k % 2 ? 'peak' : 'river',
}))
const groups = scaleNames.map(() => [] as ReturnType<typeof orientation>[])
for (const { seed, pattern, target } of cases) {
  const root = new Planet({ ...worldDefaults, quality, seed, pattern })
  root.advance(12)
  let p: Domain = root
  for (let level = 0; level < scaleNames.length; level++) {
    if (level) {
      const site = target === 'river' ? ((level === 4 ? bankSite(p) : null) ?? riverSite(p)) : null
      const child = new Patch(p, site ?? place(nodePosition(p, statistics(p).peak)))
      child.advance(SPINUP)
      p = child
    }
    const data = orientation(p)
    groups[level].push(data)
  }
  console.log(groups[0].length, '/', cases.length, seed, pattern, target)
}

const summary = groups.map((rows, level) => ({
  level,
  channels: combine(rows.map((d) => d.channels)),
  ridges: combine(rows.map((d) => d.ridges)),
  control: combine(rows.map((d) => d.snapped)),
  bends: rows.reduce((s, d) => s + d.bends, 0),
  right: rows.reduce((s, d) => s + d.right, 0),
  controlRight: rows.reduce((s, d) => s + d.snappedRight, 0),
}))
for (const s of summary) {
  const nums = (b: typeof s.channels) =>
    b &&
    [
      b.count,
      b.near8.toFixed(4),
      ...b.moments.map((m) => [m.r, m.rotated95].map((v) => v.toFixed(4)).join('/')),
    ].join(' ')
  console.log(
    scaleNames[s.level],
    '河道',
    nums(s.channels),
    '山脊',
    nums(s.ridges),
    '近直角',
    s.right,
    s.bends,
    '吸附后',
    s.controlRight,
  )
}
const name = 'validation/orientation' + (standard ? '-standard' : '') + '.json'
writeFileSync(name, JSON.stringify({ quality, steps: [12, SPINUP], cases, summary }, null, 2) + '\n')
