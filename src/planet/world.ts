import * as portable from './math.ts'
import { defaults, initialState, surface, type Params, type State, YEAR } from '../engine/fields.ts'
import { type Mesh } from '../engine/mesh.ts'
import { flowState, route, type Flow, type RoutingOptions } from '../engine/hydrology.ts'
import { rememberChannels } from '../engine/channels.ts'
import { erode, scratch } from '../engine/erosion.ts'
import { slopeWork, hillslopes } from '../engine/hillslopes.ts'
import { Atmosphere, type Climate } from './climate.ts'
import { PlateAtlas } from './plates.ts'
import { Tectonics } from './tectonics.ts'
import { makeSphere, type Sphere } from './sphere.ts'
import { worldDefaults, checkConfig, levels, WORLD_DT, type WorldConfig } from './settings.ts'

export interface Landscape {
  readonly gradedFlats?: boolean
  config: WorldConfig
  mesh: Mesh
  state: State
  flow: Flow
  climate: Climate
  spacing: number
  params: Params
  dt: number
  balance: Balance
}
export function balance() {
  return { fluvial: 0, creep: 0, supply: 0, recycled: 0, marine: 0, initial: 0 }
}
export type Balance = ReturnType<typeof balance>
export function routingScale(spacing: number, gradedFlats = true): RoutingOptions {
  return {
    gradedFlats,
    pow: portable.pow,
    activation: Math.max(0.00008 * YEAR, 0.118 * spacing * spacing),
    depth: Math.min(25, Math.max(0.32, Math.sqrt(spacing / 660))),
  }
}
export function surfaceParams(config: WorldConfig, spacing: number): Params {
  // Coarse cells represent an unresolved network, only a small portion incises.
  const share = Math.min(1, 660 / spacing)
  return {
    ...defaults,
    seed: config.seed,
    routing: 'channels',
    erodibility: (config.incision / 100) * share,
    settling: 1,
  }
}
export function statistics(l: Landscape) {
  const { mesh: m, state: s, flow: f, balance: b, climate } = l
  let total = 0,
    ocean = 0,
    lakes = 0,
    land = 0,
    high = 0,
    wet = 0,
    max = -Infinity,
    min = Infinity,
    peak = 0,
    mouth = 0,
    qMax = 0
  let height = 0,
    rain = 0,
    temp = 0,
    stored = 0
  for (let i = 0; i < m.n; i++) {
    const a = m.area[i],
      z = s.z[i]
    if (z > max) {
      max = z
      peak = i
    }
    if (z < min) min = z
    total += a
    stored += s.sediment[i] * a
    if (f.ocean[i]) ocean += a
    else {
      lakes += a * f.lakeFraction[i]
      land += a
      if (z > 2000) high += a
      height += a * z
      temp += a * climate.temp[i]
      rain += a * s.rainfall[i]
      if (s.rainfall[i] > 1000) wet += a
      if (f.discharge[i] > qMax && f.receiver[i] >= 0) {
        qMax = f.discharge[i]
        mouth = i
      }
    }
  }
  const rock = b.fluvial + b.creep
  const sedimentError = b.initial + rock + b.supply - stored - s.exported - b.recycled
  return {
    total,
    ocean,
    lakes,
    land,
    high,
    wet,
    min,
    max,
    peak,
    mouth,
    qMax: qMax / YEAR,
    meanZ: height / (land || 1),
    meanRain: rain / (land || 1),
    meanTemp: temp / (land || 1),
    input: f.input,
    external: f.external,
    output: f.output,
    lakeLoss: f.lakeLoss,
    terminalLoss: f.terminalLoss,
    waterError: f.input - f.output - f.lakeLoss,
    ...b,
    rock,
    stored,
    exported: s.exported,
    sedimentError,
    avulsions: s.avulsions,
    blocked: s.blocked,
  }
}
export type Statistics = ReturnType<typeof statistics>
export function checkBalance(v: Statistics) {
  for (const x of Object.values(v)) if (!Number.isFinite(x)) throw Error('模拟产生了非有限值')
  if (Math.abs(v.waterError) > 1e-9 * Math.max(1, v.input)) throw Error('水量平衡超限')
  if (Math.abs(v.sedimentError) > 1e-9 * Math.max(1, v.initial + v.rock + v.supply))
    throw Error('泥沙体积平衡超限')
}
export class Planet implements Landscape {
  readonly level = 0
  readonly gradedFlats: boolean
  readonly projection = undefined
  config: WorldConfig
  mesh: Sphere
  state: State
  flow: Flow
  air: Atmosphere
  climate: Climate
  tectonics: Tectonics
  params: Params
  dt: number
  spacing: number
  balance = balance()
  private work: ReturnType<typeof scratch>
  private slope: ReturnType<typeof slopeWork>
  private routing: RoutingOptions
  constructor(
    settings = worldDefaults,
    n?: number,
    dt = WORLD_DT,
    options: Pick<RoutingOptions, 'gradedFlats'> = {},
  ) {
    this.gradedFlats = options.gradedFlats ?? true
    checkConfig(settings)
    if (!(Number.isFinite(dt) && dt > 0)) throw Error('地质步长必须为正')
    this.config = { ...settings }
    const m = (this.mesh = makeSphere(settings.seed, n ?? levels[settings.quality].sphere))
    this.dt = dt
    this.spacing = m.radius * Math.sqrt((4 * Math.PI) / m.n)
    this.state = initialState(m.n)
    this.flow = flowState(m.n, m.neighbors.length)
    this.tectonics = new Tectonics(new PlateAtlas(m, this.config))
    this.air = new Atmosphere(m, this.config)
    this.climate = this.air.state
    this.work = scratch(m.n)
    this.slope = slopeWork(m)
    this.routing = { ...routingScale(this.spacing, this.gradedFlats), lakeDeficit: this.climate.deficit }
    this.params = surfaceParams(this.config, this.spacing)
    this.tectonics.start(this.state)
    this.refresh()
  }
  refresh() {
    const { mesh: m, state: s, air, flow: f, routing } = this
    surface(s)
    air.solve(s)
    route(m, s.z, s.runoff, f, 'channels', s, routing)
    for (let i = 0; i < m.n; i++) if (f.lakeFraction[i] > 0.5) this.climate.biome[i] = 12
  }
  advance(steps = 1) {
    if (!Number.isInteger(steps) || steps < 0) throw Error('步数必须为非负整数')
    const { mesh: m, state: s, params, dt, work, flow: f, balance: b } = this
    for (let k = 0; k < steps; k++) {
      rememberChannels(m, s, f)
      erode(m, s, params, f, dt, work, { shelf: true, exp: portable.exp })
      b.fluvial += work.rock
      b.marine += work.marine
      surface(s)
      b.creep += hillslopes(m, s, dt, this.slope, (0.016 * this.config.incision) / 100)
      b.recycled += this.tectonics.advance(s, dt / 1e6)
      s.step++
      this.refresh()
    }
  }
  snapshot() {
    const s = this.state
    return {
      step: s.step,
      bed: s.bed.slice(),
      sediment: s.sediment.slice(),
      eroded: s.eroded.slice(),
      uplifted: s.uplifted.slice(),
      channelTo: s.channelTo.slice(),
      channelLow: s.channelLow.slice(),
      avulsions: s.avulsions,
      blocked: s.blocked,
      exported: s.exported,
      balance: { ...this.balance },
      root: this.tectonics.root.slice(),
    }
  }
  restore(checkpoint: ReturnType<Planet['snapshot']>) {
    const s = this.state
    for (const k of ['step', 'exported', 'avulsions', 'blocked'] as const) s[k] = checkpoint[k]
    for (const k of ['bed', 'sediment', 'eroded', 'uplifted', 'channelTo', 'channelLow'] as const)
      s[k].set(checkpoint[k])
    this.balance = { ...checkpoint.balance }
    this.tectonics.root.set(checkpoint.root)
    this.tectonics.diagnostics(s, (s.step * this.dt) / 1e6)
    this.refresh()
  }
}
