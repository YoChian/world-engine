import * as portable from './math.ts'
import type { State } from '../engine/fields.ts'
import { type Vec, basis, clamp, place, plus, scale, smooth, unit, vec } from './geo.ts'
import { type Sphere, locate, blend } from './sphere.ts'
import { bands } from './noise.ts'
import type { WorldConfig } from './settings.ts'

export const biomes = [
  '海洋',
  '冰原',
  '苔原',
  '寒带林',
  '温带雨林',
  '温带林',
  '草原',
  '荒漠',
  '稀树草原',
  '热带季林',
  '热带雨林',
  '高山草甸',
  '湖泊',
]
export const lapse = 0.0061

export function climateState(n: number) {
  const arr = () => new Float64Array(n)
  return {
    temp: arr(),
    windE: arr(),
    windN: arr(),
    vapor: arr(),
    pet: arr(),
    evap: arr(),
    deficit: arr(),
    biome: new Uint8Array(n),
  }
}
export type Climate = ReturnType<typeof climateState>

/** Long-term water balance. Fu-Budyko runoff P−ET in mm/yr. */
export function runoff(rain: number, demand: number, omega = 2.45) {
  if (rain <= 0) return 0
  if (demand <= 0) return rain
  return clamp(
    portable.pow(portable.pow(rain, omega) + portable.pow(demand, omega), 1 / omega) - demand,
    0,
    rain,
  )
}

export function diagnose(s: State, w: Climate, i: number, marine: boolean) {
  const temp = w.temp[i],
    rain = s.rainfall[i]
  const demand = (w.pet[i] = clamp(825 * portable.exp(0.047 * (temp - 12)), 58, 2650))
  const out = marine ? 0 : runoff(rain, demand)
  s.runoff[i] = out / 1000
  w.evap[i] = marine ? demand : rain - out
  w.deficit[i] = marine ? 0 : Math.max(0, 1.12 * demand - w.evap[i]) / 1000
  const moisture = rain / demand
  let b
  if (marine) b = 0
  else if (temp < -10) b = 1
  else if (s.z[i] > 3150 && temp < 5) b = 11
  else if (temp < -2) b = 2
  else if (moisture < 0.22) b = 7
  else if (temp < 5) b = moisture < 0.46 ? 6 : 3
  else if (temp < 19) b = moisture < 0.61 ? 6 : rain > 1650 ? 4 : 5
  else b = moisture < 0.62 ? 8 : rain > 1860 ? 10 : 9
  w.biome[i] = b
}

// The two seasonal circulation fields use mirrored shifts of the convergence zones.
// Positive components are wind blowing east and north, in m/s.
export function circulation(lat: number, season: number, distortion = 0) {
  const l = lat - season * 6.5 - distortion * 12
  const a = Math.abs(l),
    itcz = portable.exp(-((a / 12) ** 2)),
    front = portable.exp(-(((a - 51) / 14.5) ** 2))
  const westerly = smooth(23, 39, a) * (1 - smooth(54, 70, a))
  const e = -3.95 + 9.4 * westerly + 1.35 * distortion
  const north = portable.tanh(l / 8) * (-1.77 + 3.73 * westerly) + 1.2 * distortion
  // Base fraction of the atmospheric column condensed in a 1.35 day step.
  const wet = 0.035 + itcz * 0.211 + front * 0.242 + 0.058 * smooth(61, 77, a)
  return { e, north, wet }
}
const days = 1.35
const annual = 365.25 / days
const branches = 2

function seasonTable(m: Sphere, c: WorldConfig, season: number, w: Climate) {
  const { n, xyz } = m
  const ids = new Uint32Array(3 * n * branches),
    weights = new Float32Array(ids.length)
  const mean = new Float64Array(n),
    amplitude = new Float64Array(n),
    wet = new Float64Array(n)
  const weather = bands(c.seed ^ 8471, 3, 0.61),
    marineTemp = bands(c.seed ^ 117753, 4)
  const hint = blend()
  for (let i = 0; i < n; i++) {
    const p = vec(xyz, i),
      coord = place(p),
      { east, north } = basis(coord)
    const wave = weather(p, 1.9)
    const wind = circulation(coord.lat, season, wave)
    w.windE[i] += 0.5 * wind.e
    w.windN[i] += 0.5 * wind.north
    wet[i] = wind.wet
    const sin = p[2]
    mean[i] = c.warmth - 47 * sin * sin + marineTemp(p, 1.52) * 5
    amplitude[i] = season * 12.5 * sin
    for (let k = 0; k < branches; k++) {
      // Split the stencil by ±17° to include some cross-wind mixing.
      const side = k === 0 ? -0.3 : 0.3
      const v: Vec = plus(
        scale(east, wind.e + side * wind.north),
        scale(north, wind.north - side * wind.e),
      )
      const q = unit(plus(p, scale(v, (-days * 86400) / m.radius)))
      locate(m, q, hint, m.left[m.offsets[i]])
      const j = 3 * (i * branches + k)
      ids[j] = hint.i
      ids[j + 1] = hint.j
      ids[j + 2] = hint.k
      weights[j] = hint.a / branches
      weights[j + 1] = hint.b / branches
      weights[j + 2] = hint.c / branches
    }
  }
  return { ids, weights, mean, amplitude, wet }
}

export function oceanMask(m: Sphere, s: State, wet: Uint8Array, queue: Int32Array) {
  // All deep-water components count as sea. Route inland depressions to a spill
  // level later. A dry planet still needs one lowest terminal basin for drainage.
  wet.fill(0)
  m.boundary.fill(0)
  let low = 0,
    count = 0
  for (let i = 0; i < m.n; i++) {
    if (s.z[i] < s.z[low]) low = i
    if (s.z[i] < -1650) {
      wet[i] = 1
      queue[count++] = i
    }
  }
  if (!count && s.z[low] <= 0) {
    wet[low] = 1
    queue[count++] = low
  }
  for (let at = 0; at < count; at++) {
    const i = queue[at]
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      if (!wet[j] && s.z[j] <= 0) {
        wet[j] = 1
        queue[count++] = j
      }
    }
  }
  // Seed the flood at the coastline only. An entirely submerged sphere has no coast.
  let edges = 0
  for (let at = 0; at < count; at++) {
    const i = queue[at]
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      if (!wet[m.neighbors[e]]) {
        m.boundary[i] = 1
        edges++
        break
      }
    }
  }
  if (!edges) m.boundary[low] = 1
}

/** Two annual half-seasons of semi-Lagrangian near-surface moisture transport.
 * Each solve starts from the same columns for a given elevation, independent of
 * the playback/inspection history. Vapour is measured in equivalent mm of water.
 */
export class Atmosphere {
  m: Sphere
  config: WorldConfig
  state: Climate
  sea: Uint8Array
  private queue: Int32Array
  private wind: ReturnType<typeof seasonTable>[]
  private column: Float64Array
  private out: Float64Array
  private remain: Float64Array
  private source: Float64Array
  private recharge: Float64Array
  private capacity: Float64Array
  constructor(m: Sphere, c: WorldConfig) {
    this.m = m
    this.config = c
    this.state = climateState(m.n)
    this.sea = new Uint8Array(m.n)
    this.queue = new Int32Array(m.n)
    this.wind = [seasonTable(m, c, -1, this.state), seasonTable(m, c, 1, this.state)]
    this.column = new Float64Array(m.n)
    this.out = new Float64Array(m.n)
    this.remain = new Float64Array(m.n)
    this.source = new Float64Array(m.n)
    this.recharge = new Float64Array(m.n)
    this.capacity = new Float64Array(m.n)
  }
  solve(s: State, cycles = 20) {
    const { m, sea, queue, wind, state: w, config, remain, source, capacity, recharge } = this
    const { n } = m
    oceanMask(m, s, sea, queue)
    s.rainfall.fill(0)
    w.temp.fill(0)
    w.vapor.fill(0)
    for (const { mean, amplitude, ids, weights, wet } of wind) {
      let col = this.column,
        out = this.out
      for (let i = 0; i < n; i++) {
        const height = Math.max(s.z[i], 0)
        const t = mean[i] + amplitude[i] * (sea[i] ? 0.38 : 1) - lapse * height
        w.temp[i] += 0.5 * t
        const capacityHere = (capacity[i] = 38 * portable.exp(0.055 * (t - 27)))
        let prev = 0
        for (let j = 6 * i; j < 6 * i + 6; j++) prev += weights[j] * Math.max(0, s.z[ids[j]])
        // Orographic condensation removes water on ascent. Descent does not restore it.
        remain[i] = (1 - wet[i]) * portable.exp(-Math.max(height - prev, 0) / 2110)
        const refill = sea[i] ? 0.43 : 0.022
        recharge[i] = 1 - refill
        source[i] = capacityHere * refill * (sea[i] ? 0.88 : 0.45)
        col[i] = capacityHere * (sea[i] ? 0.84 : 0.42)
      }
      for (let step = 0; step < cycles; step++) {
        const last = step === cycles - 1
        for (let i = 0; i < n; i++) {
          let incoming = 0
          for (let j = 6 * i; j < 6 * i + 6; j++) incoming += weights[j] * col[ids[j]]
          const after = Math.min(capacity[i] * 0.97, remain[i] * incoming)
          const rain = incoming - after
          // Some intercepted water re-evaporates locally. The sea replenishes vapour
          // rapidly, a dry continent much more slowly.
          const recycled = sea[i] ? 0 : Math.min(0.31 * rain, 0.012 * capacity[i])
          out[i] = Math.min(capacity[i], after * recharge[i] + source[i] + recycled)
          if (last) {
            s.rainfall[i] += (Math.max(0, rain) * 0.5 * annual * config.humidity) / 100
            w.vapor[i] += (0.5 * incoming * config.humidity) / 100
          }
        }
        const previous = col
        col = out
        out = previous
      }
    }
    for (let i = 0; i < n; i++) diagnose(s, w, i, !!sea[i])
  }
}
