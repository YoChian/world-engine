import * as portable from '../planet/math.ts'
import { estuaries } from '../analysis/estuary.ts'
import { type InletSample, inletSamples } from './inlets.ts'
import { initialState, surface, type Params, type State } from '../engine/fields.ts'
import type { Mesh } from '../engine/mesh.ts'
import { erode, scratch } from '../engine/erosion.ts'
import { hillslopes, slopeWork } from '../engine/hillslopes.ts'
import { flowState, route, type Flow, type RoutingOptions } from '../engine/hydrology.ts'
import { rememberChannels } from '../engine/channels.ts'
import { climateState, type Climate, diagnose } from '../planet/climate.ts'
import { type Projection, type Place, EARTH } from '../planet/geo.ts'
import { levels, type WorldConfig } from '../planet/settings.ts'
import { balance, routingScale, surfaceParams } from '../planet/world.ts'
import { type WindowPlan, type Domain, plan } from './window.ts'
import { type Reach, crossings } from './transfer.ts'
import { patchMesh } from './mesh.ts'
import { inherit, type Inherited, type ReliefJoin, localClimate } from './fields.ts'
import { valleys, type Valleys } from './valleys.ts'
import { condition } from './condition.ts'
import { channelTerrain, type ChannelTerrain } from './section.ts'

export const localDt = [0, 12500, 1250, 100, 8]
export const SPINUP = 16
export const MAX_LOCAL_STEP = 64

export class Patch implements Domain {
  /** Immutable inputs to the child solve. The parent may later rewind or
   * advance independently, so keep only coordinates and its original date. */
  readonly path: readonly (Place & { parentStep: number })[]
  readonly gradedFlats: boolean
  config: WorldConfig
  projection: Projection
  window: WindowPlan
  level: number
  mesh: Mesh
  state: State
  flow: Flow
  climate: Climate
  spacing: number
  params: Params
  dt: number
  rim: Uint8Array
  locked: Uint8Array
  grade: Valleys['grade']
  sedimentInput: Float64Array
  waterInput: Float64Array
  boundary: Valleys
  preparation: ReturnType<typeof condition>
  reaches: Reach[]
  inherited: Inherited
  balance = balance()
  private work: ReturnType<typeof scratch>
  private slope: ReturnType<typeof slopeWork>
  readonly routing: Readonly<RoutingOptions>
  private parentChannel?: ChannelTerrain
  private channelCache?: ChannelTerrain
  get channel() {
    if (!this.channelCache || this.channelCache.step !== this.state.step)
      this.channelCache = channelTerrain(this, this.window, this.parentChannel)
    return this.channelCache
  }
  constructor(parent: Domain, where: Place, n?: number, join?: ReliefJoin) {
    this.path = [
      ...(parent instanceof Patch ? parent.path : []),
      { lon: where.lon, lat: where.lat, parentStep: parent.state.step },
    ]
    this.gradedFlats = parent.gradedFlats ?? true
    this.parentChannel = parent.channel
    const win = (this.window = plan(parent, where, parent.projection?.spec.radius ?? EARTH))
    this.level = win.level
    this.projection = win.projection
    this.config = { ...parent.config }
    const seed =
      parent.config.seed ^
      Math.imul(0x37421be7, win.level) ^
      Math.round(win.center.lon * 10000) ^
      Math.imul(0x7fc541, Math.round(win.center.lat * 10000))
    const build = (reinforce: Reach[], sea: InletSample[] = []) => {
      const reaches = crossings(parent, win)
      const { m, spacing, rim, inserted, inlets } = patchMesh(
        win,
        seed,
        n ?? levels[this.config.quality].patch,
        reaches,
        reinforce,
        sea,
      )
      const state = initialState(m.n),
        climate = climateState(m.n)
      const inherited = inherit(parent, win, m, state, climate, spacing, join)
      const boundary = valleys(m, state, inherited, reaches, rim, spacing, reinforce.length > 0, inlets)
      const flow = flowState(m.n, m.neighbors.length)
      const preparation = condition(m, state, flow, inherited, boundary, spacing, rim, reaches)
      preparation.sea.resampled = inserted
      return {
        m,
        spacing,
        rim,
        reaches,
        state,
        climate,
        inherited,
        boundary,
        flow,
        preparation,
        reinforce,
      }
    }
    let result = build([])
    if (result.boundary.missed.length) {
      const refined = build(result.boundary.missed)
      if (refined.boundary.missed.length < result.boundary.missed.length) result = refined
    }
    // At a crowded confluence the successful adjacent branch can occupy
    // the last approach to a junction. Give both branches alternative edges.
    if (result.boundary.missed.length) {
      const { missed } = result.boundary
      const near = (a: Reach['a'], b: Reach['a']) =>
        (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= (3 * result.spacing) ** 2
      const group = result.reaches.filter(
        (r) =>
          r.trunk &&
          missed.some((t) => near(t.a, r.a) || near(t.a, r.b) || near(t.b, r.a) || near(t.b, r.b)),
      )
      if (group.length > missed.length) {
        const refined = build(group)
        if (refined.boundary.missed.length < missed.length) result = refined
      }
    }
    const outlets = result.preparation.sea
    if (outlets.linked < outlets.outlets) {
      const samples = inletSamples(parent, win, result.reaches, result.spacing)
      if (samples.length) {
        const retry = build(result.reinforce, samples)
        if (
          retry.preparation.sea.linked > outlets.linked &&
          retry.boundary.missed.length <= result.boundary.missed.length
        )
          result = retry
      }
    }
    const { m, spacing, rim } = result
    this.reaches = result.reaches
    this.mesh = m
    this.spacing = spacing
    this.rim = rim
    this.dt = localDt[win.level]
    this.state = result.state
    this.flow = result.flow
    this.climate = result.climate
    this.inherited = result.inherited
    this.boundary = result.boundary
    this.preparation = result.preparation
    this.locked = this.boundary.lock
    this.grade = this.boundary.grade
    this.sedimentInput = this.boundary.sediment
    this.waterInput = this.boundary.inflow
    this.routing = {
      ...routingScale(spacing, this.gradedFlats),
      strictSea: true,
      guide: this.boundary,
      stage: this.preparation.stage,
      terminal: this.boundary.terminal,
      inflow: this.boundary.inflow,
      lakeDeficit: this.climate.deficit,
    }
    this.params = surfaceParams(this.config, spacing)
    this.slope = slopeWork(m)
    this.work = scratch(m.n)
    this.balance.initial = this.state.sediment.reduce((v, h, i) => v + h * m.area[i], 0)
    this.refresh()
  }
  refresh() {
    this.channelCache = undefined
    const { mesh: m, state: s, climate: w, flow: f } = this
    surface(s)
    localClimate(m, s, w, this.inherited)
    route(m, s.z, s.runoff, f, 'channels', s, this.routing)
    // Classify open water from the actual local spill connectivity.
    let reroute = false
    for (let i = 0; i < m.n; i++) {
      if (!f.ocean[i] && !w.biome[i]) {
        diagnose(s, w, i, false)
        reroute = true
      } else if (f.ocean[i] && w.biome[i]) diagnose(s, w, i, true)
    }
    if (reroute) route(m, s.z, s.runoff, f, 'channels', s, this.routing)
    for (let i = 0; i < m.n; i++) if (f.lakeFraction[i] > 0.5) w.biome[i] = 12
  }
  advance(steps = 1) {
    if (!Number.isInteger(steps) || steps < 0) throw Error('步数必须为非负整数')
    const { state: s, mesh: m, dt, flow: f, boundary: b, work, balance: ledger } = this
    for (let k = 0; k < steps; k++) {
      rememberChannels(m, s, f)
      erode(m, s, this.params, f, dt, work, {
        exp: portable.exp,
        source: this.sedimentInput,
        shelf: true,
        locked: this.locked,
        grade: this.grade,
      })
      ledger.fluvial += work.rock
      ledger.marine += work.marine
      ledger.supply += work.external
      surface(s)
      ledger.creep += hillslopes(
        m,
        s,
        dt,
        this.slope,
        (0.016 * this.config.incision) / 100,
        0.78,
        b.fixed,
      )
      for (let i = 0; i < m.n; i++) {
        if (b.fixed[i]) continue
        const dz = s.forcing[i] * 0.001 * dt * this.inherited.fade[i]
        s.bed[i] += dz
        s.uplifted[i] += dz
      }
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
    }
  }
  restore(checkpoint: ReturnType<Patch['snapshot']>) {
    const s = this.state
    for (const k of ['step', 'exported', 'avulsions', 'blocked'] as const) s[k] = checkpoint[k]
    for (const k of ['bed', 'sediment', 'eroded', 'uplifted', 'channelTo', 'channelLow'] as const)
      s[k].set(checkpoint[k])
    this.balance = { ...checkpoint.balance }
    this.refresh()
  }
  audit() {
    const { boundary: b, flow: f, mesh: m, state: s, inherited: base, rim } = this
    let proposed = 0,
      active = 0,
      drop = 0,
      water = 0,
      sediment = 0,
      margin = 0,
      integral = 0,
      target = 0
    for (const reach of this.reaches)
      if (reach.incoming) {
        water += reach.q
        sediment += reach.sediment
      }
    for (let i = 0; i < m.n; i++) {
      if (b.to[i] >= 0) {
        proposed++
        if (f.guided[i] > 0 && f.receiver[i] === b.to[i]) active++
        if (f.level[b.to[i]] >= f.level[i]) drop++
      }
      if (rim[i]) margin = Math.max(margin, Math.abs(s.z[i] - base.height[i]))
      target += base.rain[i] * m.area[i]
      integral += s.rainfall[i] * m.area[i]
    }
    return {
      trunks: b.accepted.length + b.missed.length,
      routed: b.accepted.length,
      proposed,
      active,
      drop,
      water,
      sediment,
      margin,
      estuaries: estuaries(this),
      inlets: this.preparation.sea,
      rainError: Math.abs(integral - target) / Math.max(1, target),
    }
  }
}
