import { writeFileSync } from 'node:fs'
import { prng, makeMesh } from '../src/engine/mesh.ts'
import { refineNear, channelSites } from '../src/engine/refine.ts'
import { readData, terrain, type Terrain } from '../src/validation/data.ts'
import { gauge, lines, radius, simulate } from '../src/validation/analysis.ts'
import { referenceLines, nearest, tolerance, type Line } from '../src/validation/metrics.ts'

const input = readData(),
  ref = referenceLines(input.meta.reaches),
  refDistance = nearest(ref)
function coverage(source: Line[], distance: ReturnType<typeof nearest>) {
  let hit = 0,
    len = 0,
    main = 0,
    mainHit = 0
  for (const [x, y, a, b, , trunk] of source) {
    const l = Math.hypot(a - x, b - y),
      n = Math.ceil(l / 50),
      w = l / n
    len += l
    if (trunk) main += l
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      if (distance(x + (a - x) * t, y + (b - y) * t, tolerance) <= tolerance) {
        hit += w
        if (trunk) mainHit += w
      }
    }
  }
  return { all: hit / (len || 1), trunk: mainHit / (main || 1) }
}
function run(t: Terrain, mode: string) {
  simulate(t, 'channels', t.average)
  const hasSite = t.distance.some((d) => d <= radius)
  const { share, area, iou } = hasSite ? gauge(t) : { share: new Float64Array(t.m.n), area: 0, iou: 0 }
  return [0.05, 0.43].map((cutoff) => {
    const sim = lines(t, share, cutoff),
      precision = coverage(sim, refDistance).all,
      { all: recall, trunk } = coverage(ref, nearest(sim))
    return {
      mode,
      seed: t.seed,
      n: t.m.n,
      cutoff,
      hasSite,
      area,
      iou,
      precision,
      recall,
      trunk,
      f1: (2 * precision * recall) / (precision + recall || 1),
      relativeWaterError: Math.abs(t.f.input - t.f.output) / t.f.input,
    }
  })
}
const rows: ReturnType<typeof run> = []
const rand = prng(971517)
const seeds = Array.from({ length: 20 }, () => Math.floor(rand() * 2147483647))
for (const seed of seeds) {
  const plain = terrain(input, 660, seed)
  rows.push(...run(plain, 'coarse'))
  const guides = channelSites(plain.m, plain.f, 2, 400)
  const refined = refineNear(plain.m, guides, seed, 150, 550, 1250)
  const { n, width, height } = refined
  const make = (count: number) => makeMesh(seed, count, width, height)
  const same = (mesh: typeof refined) => terrain(input, Math.sqrt((width * height) / mesh.n), seed, mesh)
  const mixed = refineNear(make(Math.floor(n * 0.75)), guides, seed, 150, 350, 950, n)
  rows.push(
    ...run(same(refined), 'refine'),
    ...run(same(make(n)), 'uniform'),
    ...run(same(mixed), 'mixed'),
  )
}
for (const seed of seeds.slice(0, 3)) rows.push(...run(terrain(input, 150, seed), 'fine'))
const summary = []
for (const mode of ['coarse', 'refine', 'mixed', 'uniform', 'fine']) {
  for (const cutoff of [0.05, 0.43]) {
    const group = rows.filter((r) => r.mode === mode && r.cutoff === cutoff)
    const mean = (key: keyof (typeof rows)[number]) =>
      +(group.reduce((a, b) => a + Number(b[key]), 0) / group.length).toFixed(4)
    summary.push({
      mode,
      cutoff,
      count: group.length,
      n: mean('n'),
      empty: group.filter((g) => !g.hasSite).length,
      missed: group.filter((g) => g.iou < 0.5).length,
      area: mean('area'),
      iou: mean('iou'),
      precision: mean('precision'),
      recall: mean('recall'),
      main: mean('trunk'),
      f1: mean('f1'),
    })
  }
}
console.table(summary)
writeFileSync(
  new URL('../validation/scale.json', import.meta.url),
  JSON.stringify({ radius, tolerance, summary, rows }, null, 2) + '\n',
)
