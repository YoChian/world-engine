import { writeFileSync } from 'node:fs'
import {
  type Model,
  type Place,
  type WorldConfig,
  Planet,
  Patch,
  worldDefaults,
  SPINUP,
  riverSite,
  bankSite,
  statistics,
  place,
  nodePosition,
} from '../src/api.ts'
import { readData, contains, sample } from '../src/validation/data.ts'
import { referenceLines } from '../src/validation/metrics.ts'
import { makeMesh, prng } from '../src/engine/mesh.ts'
import { pairAngles, localAxes, pairSummary, type Axis } from '../src/analysis/alignment.ts'
import { combine, crestAngles } from '../src/analysis/orientation.ts'

function alsea() {
  const { meta: d, elevation } = readData()
  const { width, height, demStep } = d
  const spacing = 150
  const inside = contains(d.basin)
  const graph = referenceLines(d.reaches).map(([x, y, u, v]) => ({
    x: (x + u) / 2,
    y: (y + v) / 2,
    angle: Math.atan2(v - y, u - x),
    weight: Math.hypot(u - x, v - y),
  }))
  const meshes = [2026, 6204, 15007, 47155].map((seed) => {
    const m = makeMesh(seed, Math.round((width * height) / (spacing * spacing)), width, height)
    const insideMask = new Uint8Array(m.n),
      z = new Float64Array(m.n)
    for (let i = 0; i < m.n; i++) {
      const x = m.xy[2 * i],
        y = m.xy[2 * i + 1]
      insideMask[i] = Number(inside(x, y))
      z[i] = sample(elevation, width, height, demStep, x, y) / 10
    }
    const measure = (heights: Float64Array) => {
      const axes: Axis[] = []
      crestAngles(m, heights, insideMask, spacing, (i, angle, weight) =>
        axes.push({ x: m.xy[i * 2], y: m.xy[i * 2 + 1], angle, weight }),
      )
      return pairAngles(axes, spacing)
    }
    return { seed, ridge: measure(z), trough: measure(Float64Array.from(z, (h) => -h)) }
  })
  return { spacing, meshes, river: pairAngles(graph, spacing) }
}
const reference = alsea()
const random = prng(49672023)
const cases = Array.from({ length: 36 }, (_, i) => ({
  seed: Math.floor(random() * 0x80000000),
  pattern: (['continents', 'islands', 'supercontinent'] as const)[i % 3],
  target: i % 2 ? 'river' : 'peak',
}))
const rows: { level: number; seed: number; data: ReturnType<typeof localAxes> }[] = []
for (const { seed, pattern, target } of cases) {
  const config: WorldConfig = { ...worldDefaults, quality: 'standard', seed, pattern }
  let p: Model = new Planet(config)
  p.advance(12)
  for (let level = 1; level <= 4; level++) {
    const at: Place | null =
      target === 'river' ? ((level === 4 ? bankSite(p) : null) ?? riverSite(p)) : null
    p = new Patch(p, at ?? place(nodePosition(p, statistics(p).peak)))
    p.advance(SPINUP)
    rows.push({ seed, level, data: localAxes(p) })
  }
  console.log(rows.length / 4, '/', cases.length, seed, target)
}
const summary = [1, 2, 3, 4].flatMap((level) => {
  const selected = rows.filter((r) => r.level === level)
  return (['ridge', 'trough', 'river'] as const).map((type) => ({
    level,
    type,
    local: pairSummary(selected.map((r) => r.data[type].pairs)),
    orientation: combine(selected.map((r) => r.data[type].bearings)),
  }))
})
console.table(
  summary.map(({ level, type, local: d }) => ({
    level,
    type,
    n: d?.windows,
    parallel: d?.parallel.mean,
    perpendicular: d?.perpendicular.mean,
    quantized: d?.snapParallel.mean,
  })),
)
const windows = rows.map(({ level, seed, data }) => ({
  level,
  seed,
  ridge: data.ridge.pairs,
  trough: data.trough.pairs,
  river: data.river.pairs,
}))
writeFileSync(
  'validation/alignment.json',
  JSON.stringify({ reference, cases, summary, windows }, null, 2) + '\n',
)
