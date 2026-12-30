import type { Mesh } from './mesh.ts'
import { prng } from './mesh.ts'

export type Preset = 'range' | 'dome' | 'rift'
export type Routing = 'single' | 'multi' | 'channels'
export type Params = {
  seed: number
  preset: Preset
  routing: Routing
  uplift: number // mm/yr at unit tectonic forcing
  rain: number // mm/yr before spatial weighting
  gradient: number // signed west-east rainfall contrast, %
  erodibility: number // dimensionless multiplier
  contrast: number // rock resistance contrast, %
  settling: number // dimensionless sediment settling multiplier
}
export const defaults: Params = {
  seed: 2026,
  preset: 'range',
  routing: 'channels',
  uplift: 1.6,
  rain: 1400,
  gradient: 45,
  erodibility: 1,
  contrast: 65,
  settling: 1,
}
export const DT = 2500
export const YEAR = 365.25 * 86400
export const INITIAL_STEP = 80
export const MAX_STEP = 400

export type State = ReturnType<typeof initialState>
export function initialState(n: number) {
  const array = () => new Float64Array(n)
  return {
    // Persistent stores in m. Positive net elevation is above the sea datum.
    bed: array(),
    sediment: array(),
    eroded: array(),
    uplifted: array(),
    channelTo: new Int32Array(n).fill(-1),
    channelLow: array(), // minimum bed elevation minus cumulative uplift on the current route
    avulsions: 0,
    blocked: 0,
    // Unit fields fixed to this region, followed by diagnostics recomputed as needed.
    forcing: array(),
    lithology: array(),
    rainfall: array(),
    runoff: array(),
    resistance: array(),
    z: array(),
    step: 0,
    exported: 0,
  }
}

function noiseSource(seed: number) {
  const random = prng(seed ^ 0x1f7985)
  const table = Float64Array.from({ length: 65536 }, () => 2 * random() - 1)
  const at = (x: number, y: number) => table[(x & 255) + 256 * (y & 255)]
  const fade = (u: number) => u * u * (3 - 2 * u)
  const noise = (x: number, y: number) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = fade(x - i),
      v = fade(y - j)
    return (
      (1 - v) * ((1 - u) * at(i, j) + u * at(i + 1, j)) +
      v * ((1 - u) * at(i, j + 1) + u * at(i + 1, j + 1))
    )
  }
  return (x: number, y: number, octaves: number, decay = 0.52) => {
    let value = 0,
      amp = 1
    for (let k = 0; k < octaves; k++) {
      value += amp * noise(x, y)
      const t = x
      x = 1.74 * x - 1.09 * y + 31.3
      y = 1.09 * t + 1.74 * y + 18.7
      amp *= decay
    }
    return value
  }
}
const sq = (v: number) => v * v
const clamp = (x: number) => Math.max(0, Math.min(1, x))

/** Synthetic initial relief and separate, time-independent forcing. No pre-cut channels. */
export function seedTerrain(mesh: Mesh, s: State, p: Params) {
  const noise = noiseSource(p.seed)
  const turn = (prng(p.seed)() - 0.5) * 0.72 - 0.26
  for (let i = 0; i < mesh.n; i++) {
    const x = (mesh.xy[i * 2] / mesh.width) * 2 - 1,
      y = (mesh.xy[i * 2 + 1] / mesh.height) * 2 - 1
    const u = x * Math.cos(turn) + y * Math.sin(turn) * 0.75
    const v = y * Math.cos(turn) - (x * Math.sin(turn)) / 0.75
    const w = noise(2.1 * u + 11, 2.3 * v - 5, 5)
    const a = u + 0.102 * w,
      b = v + 0.13 * noise(1.9 * u + 3, 2 * v, 5)
    const small = noise(6 * a + 19, 5 * b + 32, 6, 0.59)
    const r = Math.hypot(a, b)
    const axis = b - 0.17 * Math.sin(5 * a) - 0.09 * w
    const coast = 1.025 - Math.hypot(0.96 * x, 0.97 * y) + 0.135 * noise(3 * x + 31, 3 * y + 23, 6, 0.66)
    const rim = clamp(coast / 0.25) * clamp((1 - Math.max(Math.abs(x), Math.abs(y))) / 0.065)
    let base: number, force: number
    if (p.preset === 'dome') {
      base = 1.25 * Math.exp(-2.1 * r * r)
      force = Math.exp(-3 * (x * x + y * y))
    } else if (p.preset === 'rift') {
      base =
        0.78 * Math.exp(-1.2 * sq(a) - 4 * sq(Math.abs(b) - 0.4)) + 0.16 - 0.36 * Math.exp(-55 * sq(axis))
      force = Math.exp(-sq(a) - 12 * sq(Math.abs(axis) - 0.34)) - 0.32 * Math.exp(-44 * sq(axis))
    } else {
      const range = Math.exp(-1.55 * sq(a + 0.08) - 9 * sq(axis))
      const branch = Math.exp(-5 * sq(a - 0.23) - 14 * sq(b + 0.48 + 0.28 * a))
      const south = Math.exp(-9 * sq(a + 0.35) - 12 * sq(b - 0.44))
      base = 0.455 - 0.36 * r * r + 0.62 * range + 0.39 * branch + 0.34 * south
      force = range + 0.68 * branch + 0.45 * south
    }
    const mass = base + 0.165 * w + 0.08 * small
    const crags = 0.5 - Math.abs(noise(6 * u + w, 5 * v, 5))
    s.bed[i] = rim * (mass * 1390 + force * (165 * crags + 160 * small)) - 310
    s.forcing[i] = rim * force
    s.lithology[i] = Math.tanh(1.8 * noise(2.8 * u + 7, 5 * v + w, 4))
  }
}

export function surface(s: State) {
  for (let i = 0; i < s.z.length; i++) s.z[i] = s.bed[i] + s.sediment[i]
}

export function uplift(mesh: Mesh, s: State, p: Params, dt: number) {
  for (let i = 0; i < mesh.n; i++) {
    if (mesh.boundary[i]) continue
    const dz = s.forcing[i] * p.uplift * 0.001 * dt
    s.bed[i] += dz
    s.uplifted[i] += dz
  }
}

/** Prescribed precipitation gradient, plus a small, bounded elevation response. */
export function climate(mesh: Mesh, s: State, p: Params) {
  for (let i = 0; i < mesh.n; i++) {
    const x = mesh.xy[2 * i] / mesh.width
    const weight = (1 + p.gradient * 0.01 * (1 - 2 * x)) * (1 + 0.22 * clamp(s.z[i] / 1600))
    s.rainfall[i] = p.rain * weight
    s.runoff[i] = 0.55 * s.rainfall[i] * 0.001 // m/yr
    s.resistance[i] = Math.exp(s.lithology[i] * p.contrast * 0.012)
  }
}
