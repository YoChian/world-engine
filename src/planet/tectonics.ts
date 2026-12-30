import * as portable from './math.ts'
import { type State, surface } from '../engine/fields.ts'
import { rotate, vec, clamp } from './geo.ts'
import { type Crust, PlateAtlas, crustState, turn } from './plates.ts'
import { type Contact, contacts, forces, stresses } from './margins.ts'
import { type Sphere, locate, blend, closest } from './sphere.ts'

function tracer(n: number) {
  const arr = () => new Float64Array(n)
  return {
    root: arr(),
    sediment: arr(),
    eroded: arr(),
    uplifted: arr(),
    channelTo: new Int32Array(n),
    channelLow: arr(),
  }
}

/** Geologic forcing for the surface solver. The reference crust moves rigidly. Only
 * the accumulated deformation and surface history need per-step remapping. */
export class Tectonics {
  atlas: PlateAtlas
  m: Sphere
  age = 0
  crust: Crust
  private spare: Crust
  root: Float64Array
  edges: Contact[] = []
  forces: ReturnType<typeof forces>
  private scratch: ReturnType<typeof tracer>
  constructor(atlas: PlateAtlas) {
    const { m } = atlas
    this.atlas = atlas
    this.m = m
    this.crust = crustState(m.n)
    this.spare = crustState(m.n)
    this.root = new Float64Array(m.n)
    this.forces = forces(m.n)
    this.scratch = tracer(m.n)
  }
  private update(time: number) {
    this.atlas.evaluate(time, this.crust)
    this.edges = contacts(this.m, this.crust, this.atlas.ps)
    stresses(this.m, this.crust, this.edges, this.forces)
  }
  /** Recompute derived diagnostics on checkpoint restore without integrating another step. */
  diagnostics(s: State, time: number) {
    this.age = time
    this.update(time)
    this.apply(s)
  }
  private apply(s: State) {
    const { crust, forces } = this
    for (let i = 0; i < this.m.n; i++) {
      s.lithology[i] = crust.rock[i]
      s.resistance[i] = portable.exp(0.9 * crust.rock[i])
      s.forcing[i] = forces.uplift[i] / 1000
    }
    surface(s)
  }
  start(s: State) {
    this.age = 0
    this.root.fill(0)
    this.update(0)
    for (let i = 0; i < this.m.n; i++) s.bed[i] = this.crust.base[i] + this.forces.flexure[i]
    this.apply(s)
  }
  advance(s: State, dtMyr: number) {
    if (!(dtMyr > 0 && Number.isFinite(dtMyr))) throw Error('构造步长必须为正')
    const older = this.crust
    this.crust = this.spare
    this.spare = older
    this.age += dtMyr
    this.update(this.age)
    const { m, crust: g, atlas, forces: f, scratch: t } = this
    const { n, xyz, area } = m
    const backward = atlas.ps.map((p) => turn(p, m.radius, -dtMyr))
    const forward = atlas.ps.map((p) => turn(p, m.radius, dtMyr))
    const w = blend()
    t.sediment.fill(0)
    t.channelTo.fill(-1)
    t.channelLow.fill(0)
    let recycled = 0
    // Extensive quantity: scatter the solid volume forward without duplicating it, even
    // as plates overlap. Sediment lost below another plate goes to the recycling budget.
    for (let i = 0; i < n; i++) {
      const thickness = s.sediment[i]
      if (!thickness) continue
      const a = older.owner[i],
        mass = area[i] * thickness
      if (!atlas.ps[a].speed) {
        t.sediment[i] += thickness
        continue
      }
      locate(m, rotate(forward[a], vec(xyz, i)), w, m.left[m.offsets[i]])
      for (let k = 0; k < 3; k++) {
        const j = k === 0 ? w.i : k === 1 ? w.j : w.k
        const volume = mass * (k === 0 ? w.a : k === 1 ? w.b : w.c)
        if (g.owner[j] === a) t.sediment[j] += volume / area[j]
        else recycled += volume
      }
    }
    // Intensive quantities: backtrace into the preceding frame. Restrict the stencil
    // to the current plate to keep trenches out of the overriding plate.
    for (let i = 0; i < n; i++) {
      const a = g.owner[i]
      if (!atlas.ps[a].speed) {
        w.i = w.j = w.k = i
        w.a = 1
        w.b = w.c = 0
      } else locate(m, rotate(backward[a], vec(xyz, i)), w, m.left[m.offsets[i]])
      const p = w.i,
        q = w.j,
        r = w.k
      const A = older.owner[p] === a ? w.a : 0,
        B = older.owner[q] === a ? w.b : 0,
        C = older.owner[r] === a ? w.c : 0
      const total = A + B + C
      const combine = (v: Float64Array) => (A * v[p] + B * v[q] + C * v[r]) / total
      // A thinning edge loses its inherited continental relief as new floor spreads.
      const inheritance = total > 0.01 ? clamp(1 - g.newFloor[i] + combine(older.newFloor)) : 0
      const oldRoot = inheritance ? inheritance * combine(this.root) : 0
      const cut = inheritance ? inheritance * combine(s.eroded) : 0
      const oldUplift = inheritance ? inheritance * combine(s.uplifted) : 0
      // The relief approaches its equilibrium limit as convergence shortens the crust.
      const rate = f.uplift[i]
      const target = rate >= 0 ? f.limit[i] : -1350
      const root = target + (oldRoot - target) * portable.exp(-Math.abs(rate / target) * dtMyr)
      const prior = total > 0.01 ? combine(s.bed) : g.base[i]
      t.root[i] = root
      t.eroded[i] = cut
      // Partial unloading response. This increment, including thermal and flexural
      // displacement, is kept separate from mass removed by the erosion solver.
      const next = g.base[i] + f.flexure[i] + root - 0.58 * cut
      t.uplifted[i] = oldUplift + (next - prior)
      const source = A >= B && A >= C ? p : B >= C ? q : r
      const dst = s.channelTo[source]
      if (inheritance > 0.5 && dst >= 0 && older.owner[dst] === a) {
        const moved = atlas.ps[a].speed ? closest(m, rotate(forward[a], vec(xyz, dst)), dst) : dst
        if (moved !== i && g.owner[moved] === a) {
          for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++)
            if (m.neighbors[e] === moved) {
              t.channelTo[i] = moved
              t.channelLow[i] = s.channelLow[source]
              break
            }
        }
      }
    }
    // Complete the intensive gather before overwriting the old material.
    for (let i = 0; i < n; i++) s.bed[i] = g.base[i] + f.flexure[i] + t.root[i] - 0.58 * t.eroded[i]
    s.sediment.set(t.sediment)
    s.eroded.set(t.eroded)
    s.uplifted.set(t.uplifted)
    s.channelTo.set(t.channelTo)
    s.channelLow.set(t.channelLow)
    this.root.set(t.root)
    this.apply(s)
    return recycled
  }
}
