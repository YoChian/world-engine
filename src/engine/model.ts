import { makeMesh, type Mesh } from './mesh.ts'
import {
  initialState,
  seedTerrain,
  surface,
  climate,
  uplift,
  defaults,
  DT,
  type Params,
  type State,
} from './fields.ts'
import { route, flowState, type Flow } from './hydrology.ts'
import { erode, scratch } from './erosion.ts'

// Implementations share the same units, grid and single-receiver contract.
// Operators with incompatible topology must be exchanged together.
export const operators = { makeMesh, seedTerrain, uplift, climate, route, erode }
export type Operators = typeof operators

export class Model {
  readonly params: Params
  readonly mesh: Mesh
  readonly state: State
  readonly flow: Flow
  readonly dtYears: number
  private readonly work: ReturnType<typeof scratch>
  private readonly ops: Operators
  constructor(params: Params = defaults, n?: number, overrides: Partial<Operators> = {}, dtYears = DT) {
    if (!Number.isFinite(dtYears) || dtYears <= 0) throw Error('时间步长必须为正数')
    this.dtYears = dtYears
    this.ops = { ...operators, ...overrides }
    this.params = { ...params }
    this.mesh = this.ops.makeMesh(params.seed, n)
    this.state = initialState(this.mesh.n)
    this.flow = flowState(this.mesh.n)
    this.work = scratch(this.mesh.n)
    this.ops.seedTerrain(this.mesh, this.state, this.params)
    this.refresh()
  }
  /** Derivatives must match the exact surface seen by their consumer. */
  refresh() {
    surface(this.state)
    this.ops.climate(this.mesh, this.state, this.params)
    this.ops.route(this.mesh, this.state.z, this.state.runoff, this.flow)
  }
  advance(steps = 1) {
    if (!Number.isInteger(steps) || steps < 0) throw Error('步数必须是非负整数')
    for (let i = 0; i < steps; i++) {
      this.ops.uplift(this.mesh, this.state, this.params, this.dtYears)
      this.refresh()
      this.ops.erode(this.mesh, this.state, this.params, this.flow, this.dtYears, this.work)
      this.state.step++
    }
    if (steps) this.refresh()
  }
  budget() {
    let eroded = 0,
      stored = 0,
      peak = 0,
      land = 0
    const s = this.state,
      f = this.flow
    for (let i = 0; i < this.mesh.n; i++) {
      const a = this.mesh.area[i]
      eroded += s.eroded[i] * a
      stored += s.sediment[i] * a
      peak = Math.max(peak, s.z[i])
      if (!f.ocean[i]) land += a
    }
    return {
      eroded,
      stored,
      exported: s.exported,
      sedimentError: eroded - stored - s.exported,
      input: f.input,
      output: f.output,
      waterError: f.input - f.output,
      peak,
      land,
    }
  }
  snapshot() {
    const s = this.state
    return {
      step: s.step,
      exported: s.exported,
      bed: s.bed.slice(),
      sediment: s.sediment.slice(),
      eroded: s.eroded.slice(),
      uplifted: s.uplifted.slice(),
    }
  }
  restore(saved: ReturnType<Model['snapshot']>) {
    const s = this.state
    s.step = saved.step
    s.exported = saved.exported
    for (const k of ['bed', 'sediment', 'eroded', 'uplifted'] as const) s[k].set(saved[k])
    this.refresh()
  }
}
