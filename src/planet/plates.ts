import * as portable from './math.ts'
import { prng } from '../engine/mesh.ts'
import {
  type Vec,
  clamp,
  cross,
  dot,
  minus,
  plus,
  randomUnit,
  rotate,
  rotation,
  scale,
  smooth,
  unit,
  vec,
} from './geo.ts'
import { type Sphere, blend, locate, mix } from './sphere.ts'
import { type WorldConfig } from './settings.ts'
import { bands } from './noise.ts'

/** Rigid plate. Axis is the Euler pole. Speed is the equatorial angular velocity
 * expressed as km per million years (numerically equal to mm/year). */
export interface Plate {
  id: number
  origin: Vec
  axis: Vec
  speed: number
  bias: number
}
export function plates(c: WorldConfig): Plate[] {
  const rand = prng(c.seed ^ 0x761362b5),
    out: Plate[] = []
  for (let id = 0; id < c.plates; id++) {
    let best = -Infinity,
      origin = randomUnit(rand)
    for (let t = 0; t < 6 + Math.floor(c.plates / 4); t++) {
      const trial = randomUnit(rand)
      let d = 2
      for (const other of out) d = Math.min(d, 1 - dot(other.origin, trial))
      if (d > best) {
        best = d
        origin = trial
      }
    }
    const axis = randomUnit(rand)
    out.push({
      id,
      origin,
      axis,
      speed: ((15 + rand() * 59) * c.motion) / 100,
      bias: (rand() - 0.5) * 0.22,
    })
  }
  return out
}

export function turn(plate: Plate, radius: number, myr: number) {
  return rotation(plate.axis, (plate.speed * 1000 * myr) / radius)
}
export const velocity = (p: Plate, v: Vec) => scale(cross(p.axis, v), p.speed)
export function relative(a: Plate, b: Plate, position: Vec, towardB: Vec) {
  const delta = minus(velocity(a, position), velocity(b, position))
  const tangent = unit(cross(position, towardB)),
    normal = cross(tangent, position)
  return { convergence: dot(delta, normal), shear: dot(delta, tangent) }
}

/** Depth in metres, using a square-root cooling regime with an asymptote for old crust. */
export function oceanDepth(age: number) {
  return age < 70 ? 2500 + 350 * Math.sqrt(Math.max(0, age)) : 6400 - 970 * portable.exp(-(age - 70) / 62)
}
export function materialGrid(m: Sphere, c: WorldConfig, ps: Plate[]) {
  const { n, xyz, radius } = m
  const array = () => new Float64Array(n)
  const core = array(),
    age = array(),
    fold = array(),
    rock = array(),
    relief = array(),
    basin = array()
  // Signed support of each plate in its own coordinates, positive inside, km.
  const support = ps.map(() => new Float32Array(n))
  const dist = new Float64Array(ps.length)
  const warp = [
    bands(c.seed ^ 417, 4, 0.58),
    bands(c.seed ^ 761904, 4, 0.58),
    bands(c.seed ^ 130764, 4, 0.58),
  ]
  const continent = bands(c.seed ^ 38591, 6, 0.61)
  const hills = bands(c.seed ^ 0x12454, 5, 0.53),
    lith = bands(c.seed ^ 0x28fc, 4, 0.65)
  const belts = bands(c.seed ^ 66213, 3, 0.47),
    rocky = bands(c.seed ^ 79231, 4, 0.63)
  const crustAge = bands(c.seed ^ 92731, 3),
    trough = bands(c.seed ^ 922712, 4)
  const pivot = randomUnit(prng(c.seed ^ 71823))
  const radial = c.pattern === 'islands' ? 3.22 : c.pattern === 'supercontinent' ? 1.32 : 1.62
  const warpScale = 0.26
  const spacing = Math.sqrt((4 * Math.PI) / n)
  for (let i = 0; i < n; i++) {
    const v = vec(xyz, i),
      w = unit(plus(v, scale([warp[0](v, 2.9), warp[1](v, 2.9), warp[2](v, 2.9)], warpScale)))
    let first = Infinity,
      second = Infinity,
      owner = -1,
      runner = -1
    for (const p of ps) {
      const d = portable.acos(clamp(dot(p.origin, w), -1, 1)) - p.bias
      dist[p.id] = d
      if (d < first) {
        second = first
        runner = owner
        first = d
        owner = p.id
      } else if (d < second) {
        second = d
        runner = p.id
      }
    }
    for (let j = 0; j < ps.length; j++)
      support[j][i] = (((j === owner ? second : first) - dist[j]) * radius) / 2000
    const a = ps[owner],
      b = ps[runner]
    const { convergence } = relative(a, b, v, minus(b.origin, a.origin))
    const gap = support[owner][i]
    const ridge = smooth(1, 27, -convergence)
    // Young oceanic crust near initial spreading centres, older abyssal plain elsewhere.
    const old = clamp(96 + crustAge(v, 2.2) * 108 + 48 * (gap / 3300 - 0.5), 20, 177)
    age[i] = old * (1 - ridge) + Math.min(old, (2 * gap) / Math.max(8, -convergence)) * ridge
    const superBias = c.pattern === 'supercontinent' ? dot(v, pivot) * 0.39 : 0
    core[i] = continent(w, radial) + superBias + 0.038 * rocky(v, Math.min(14, 1 / spacing))
    const hill = hills(w, 3.4)
    // Inherited eroded belts give the initial continental interiors relief. New orogens
    // are an independent dynamic field integrated from convergence at each time step.
    const ridge0 = Math.max(0, 1 - 4.9 * Math.abs(belts(w, 3.7)))
    const ancient = ridge0 ** 2 * smooth(-0.08, 0.31, hill)
    const ridges = rocky(w, Math.min(18, 0.44 / spacing))
    fold[i] = clamp(0.73 + Math.abs(ridges) * 1.47 + 0.6 * Math.max(0, hill), 0.65, 1.56)
    rock[i] = clamp(2.25 * lith(v, 4.4) + 0.35 * ridges + 0.28 * ancient, -1, 1)
    relief[i] = Math.max(8, 420 + hill * 1100 + ridges * 450 + ancient * 1720)
    basin[i] = trough(w, 4.6) * 990 + ridges * 500
  }
  // Area-weighted continental coverage, before geologic evolution or a sea-level adjustment.
  const ids = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => core[b] - core[a])
  let area = 0,
    cut = 0
  const goal = (4 * Math.PI * radius * radius * c.crust) / 100
  for (const i of ids) {
    area += m.area[i]
    cut = core[i]
    if (area >= goal) break
  }
  for (let i = 0; i < n; i++) {
    const d = core[i] - cut
    core[i] = d
    // Shelf transition and low coastal plains. Keep young interior ranges out of the margin.
    relief[i] *= 0.25 + 0.75 * smooth(-0.012, 0.13, d)
  }
  return { support, core, age, rock, fold, relief, basin }
}
export type MaterialGrid = ReturnType<typeof materialGrid>

export function crustState(n: number) {
  const array = () => new Float64Array(n)
  return {
    owner: new Uint8Array(n),
    continental: array(),
    age: array(),
    rock: array(),
    fold: array(),
    base: array(),
    newFloor: array(),
    margin: array(),
  }
}
export type Crust = ReturnType<typeof crustState>

/** Evaluate an analytic rotation of all original plate masks. Old continental material
 * is re-sampled from its reference frame, avoiding cumulative diffusion of the coast.
 * When plates overlap, buoyant material takes precedence. Gaps start as stretched
 * continental margins, then admit young ocean floor from a moving spreading axis.
 */
export class PlateAtlas {
  m: Sphere
  c: WorldConfig
  ps: Plate[]
  input: MaterialGrid
  private hints: Uint32Array[]
  private bounds: Float64Array
  constructor(m: Sphere, c: WorldConfig, ps = plates(c)) {
    this.m = m
    this.c = c
    this.ps = ps
    this.input = materialGrid(m, c, ps)
    this.hints = ps.map(() => Uint32Array.from({ length: m.n }, (_, i) => m.left[m.offsets[i]]))
    // Cap stores the furthest supported site and a halo for gaps.
    this.bounds = new Float64Array(ps.length).fill(1)
    for (const p of ps) {
      for (let i = 0; i < m.n; i++)
        if (this.input.support[p.id][i] >= -1300) {
          this.bounds[p.id] = Math.min(this.bounds[p.id], dot(p.origin, vec(m.xyz, i)))
        }
      this.bounds[p.id] = portable.cos(Math.min(Math.PI, portable.acos(this.bounds[p.id]) + 0.11))
    }
  }
  evaluate(myr: number, g: Crust) {
    const { m, ps, input, c } = this
    const back = ps.map((p) => turn(p, m.radius, -myr))
    const origins = ps.map((p) => rotate(turn(p, m.radius, myr), p.origin))
    const w = blend(),
      pick = blend()
    for (let i = 0; i < m.n; i++) {
      const v = vec(m.xyz, i)
      let score = -Infinity,
        depth = -Infinity,
        second = -Infinity,
        id = -1
      for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < ps.length; j++) {
          if (dot(origins[j], v) < this.bounds[j] !== (pass === 1)) continue
          if (myr === 0 || !ps[j].speed) {
            w.i = w.j = w.k = i
            w.a = 1
            w.b = w.c = 0
          } else {
            this.hints[j][i] = locate(m, rotate(back[j], v), w, this.hints[j][i])
          }
          const d = mix(w, input.support[j])
          const buoyancy =
            d > 0 ? 640 * smooth(-0.063, 0.067, mix(w, input.core)) - 0.72 * mix(w, input.age) : 0
          const rank = d + smooth(0, 145, d) * buoyancy
          if (rank > score) {
            second = Math.max(second, depth)
            score = rank
            depth = d
            id = j
            pick.i = w.i
            pick.j = w.j
            pick.k = w.k
            pick.a = w.a
            pick.b = w.b
            pick.c = w.c
          } else second = Math.max(second, d)
        }
        if (depth >= 0 || second > -1150) break
      }
      if (id < 0) throw Error('无法识别板块')
      const separation = Math.max(0, -depth)
      const gap = clamp(1 - (2 * separation) / Math.max(1, separation - second))
      const opened = smooth(0, 240, separation)
      const continental = smooth(-0.063, 0.067, mix(pick, input.core)) * (1 - opened)
      const originalAge = mix(pick, input.age) + myr
      const mantleAge = gap * myr
      const age = originalAge + (mantleAge - originalAge) * smooth(0, 85, separation)
      const land = mix(pick, input.relief)
      const ocean = -oceanDepth(age) + mix(pick, input.basin)
      const shelf = smooth(0.025, 0.55, continental)
      const interior = smooth(0.5, 0.99, continental)
      const height = ocean * (1 - shelf) + shelf * (-185 * (1 - interior) + land * interior)
      g.owner[i] = id
      g.age[i] = age
      g.continental[i] = continental
      g.rock[i] = mix(pick, input.rock)
      g.fold[i] = mix(pick, input.fold)
      g.newFloor[i] = opened
      g.margin[i] = depth
      g.base[i] = height - c.sea
    }
  }
}
