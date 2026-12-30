import { writeFileSync } from 'node:fs'
import { Planet, statistics, checkBalance } from '../src/planet/world.ts'
import { type WorldConfig, worldDefaults, WORLD_DT } from '../src/planet/settings.ts'

const cases: [string, Partial<WorldConfig>, number?][] = [
  ['standard', {}],
  ['no-motion', { motion: 0 }],
  ['no-erosion', { incision: 0 }],
  ['half-step', {}, WORLD_DT / 2],
  ['quick', { quality: 'quick' }],
  ['fine', { quality: 'fine' }],
  ['islands', { seed: 17, quality: 'quick', plates: 23, pattern: 'islands', crust: 31 }],
  ['supercontinent', { seed: 127, quality: 'quick', plates: 9, pattern: 'supercontinent', crust: 56 }],
  ['dry', { seed: 492, quality: 'quick', humidity: 0, warmth: 35, crust: 60 }],
  ['polar', { seed: 4261, quality: 'quick', warmth: 12, sea: 380 }],
]
const samples = []
for (const [name, settings, dt = WORLD_DT] of cases) {
  const config = { ...worldDefaults, ...settings }
  const p = new Planet(config, undefined, dt),
    steps = []
  let worstWater = 0,
    worstSolids = 0
  for (let k = 0; k <= 60e6 / dt; k++) {
    if (k) p.advance()
    const v = statistics(p)
    checkBalance(v)
    worstWater = Math.max(worstWater, Math.abs(v.waterError) / Math.max(1, v.input))
    worstSolids = Math.max(worstSolids, Math.abs(v.sedimentError) / Math.max(1, v.rock))
    if ((k * dt) % 10e6 === 0) {
      const area = p.mesh.area
      const fraction = (key: Float64Array) => key.reduce((s, x, i) => s + x * area[i], 0) / v.total
      steps.push({
        myr: k * dt,
        land: v.land / v.total,
        lakes: v.lakes / Math.max(1, v.land),
        high: v.high / v.total,
        continental: fraction(p.tectonics.crust.continental),
        newFloor: fraction(p.tectonics.crust.newFloor),
        meanRain: v.meanRain,
        meanHeight: v.meanZ,
        highPoint: v.max,
        lowPoint: v.min,
        qMax: v.qMax,
        lakeLoss: v.lakeLoss / Math.max(1, v.input),
        erodedKm3: v.rock / 1e9,
        storedKm3: v.stored / 1e9,
        shelfKm3: v.marine / 1e9,
        exportedKm3: v.exported / 1e9,
        recycledKm3: v.recycled / 1e9,
      })
    }
  }
  console.log(
    name,
    p.mesh.n,
    steps.at(-1)!.highPoint.toFixed(0) + ' m',
    worstWater.toExponential(2),
    worstSolids.toExponential(2),
  )
  samples.push({ name, config, dt, n: p.mesh.n, worstWater, worstSolids, steps })
}
writeFileSync(
  new URL('../validation/planet.json', import.meta.url),
  JSON.stringify(samples, null, 2) + '\n',
)
