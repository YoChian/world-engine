import * as portable from './math.ts'
import { prng } from '../engine/mesh.ts'
import { type Vec, randomUnit, rotation, TAU } from './geo.ts'

export type Noise = (x: number, y: number, z: number) => number

/** Compact gradient kernels on tetrahedra. Choose continuous random gradient
 * directions and rotate the sampling frame per seed instead of using lattice axes.
 */
export function noise(seed: number): Noise {
  const rand = prng(seed),
    grad = new Float64Array(1024 * 3)
  for (let i = 0; i < grad.length; i += 3) grad.set(randomUnit(rand), i)
  const r = rotation(randomUnit(rand), TAU * rand())
  const dx = rand() * 64,
    dy = rand() * 64,
    dz = rand() * 64
  const kernel = (i: number, j: number, k: number, x: number, y: number, z: number) => {
    const d = 0.5 - x * x - y * y - z * z
    if (d <= 0) return 0
    const h = Math.imul(i, 0x9e3779b9) ^ Math.imul(j, 0x5f356495) ^ Math.imul(k, 0x85ebca6b) ^ seed
    const g = 3 * (Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 22)
    const q = d * d
    return q * q * (x * grad[g] + y * grad[g + 1] + z * grad[g + 2])
  }
  return (u, v, w) => {
    const x = u * r[0] + v * r[1] + w * r[2] + dx
    const y = u * r[3] + v * r[4] + w * r[5] + dy
    const z = u * r[6] + v * r[7] + w * r[8] + dz
    const shift = (x + y + z) / 3,
      i = Math.floor(x + shift),
      j = Math.floor(y + shift),
      k = Math.floor(z + shift)
    const back = (i + j + k) / 6
    const a = x - i + back,
      b = y - j + back,
      c = z - k + back
    const ax = Number(a >= b) + Number(a >= c),
      ay = Number(b > a) + Number(b >= c),
      az = 3 - ax - ay
    let value = kernel(i, j, k, a, b, c) + kernel(i + 1, j + 1, k + 1, a - 0.5, b - 0.5, c - 0.5)
    for (let n = 1; n <= 2; n++) {
      const p = Number(ax >= 3 - n),
        q = Number(ay >= 3 - n),
        s = Number(az >= 3 - n),
        f = n / 6
      value += kernel(i + p, j + q, k + s, a - p + f, b - q + f, c - s + f)
    }
    return 90 * value
  }
}

/** Frequency is expressed per planetary radius. Absolute Cartesian coordinates
 * keep all levels of detail in phase, even at a pole or longitude wrap. */
export function bands(seed: number, n: number, gain = 0.52, lacunarity = 2.07) {
  const sources = Array.from({ length: n }, (_, i) => noise(seed + Math.imul(0x119de1f3, i)))
  const total = sources.reduce((s, _, i) => s + portable.pow(gain, i), 0)
  return (v: Vec, frequency: number) => {
    let result = 0,
      weight = 1
    for (const f of sources) {
      result += weight * f(v[0] * frequency, v[1] * frequency, v[2] * frequency)
      weight *= gain
      frequency *= lacunarity
    }
    return result / total
  }
}
