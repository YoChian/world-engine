import * as portable from '../planet/math.ts'
import { type State, surface } from '../engine/fields.ts'
import type { Mesh } from '../engine/mesh.ts'
import { type Climate, diagnose, lapse } from '../planet/climate.ts'
import { type Vec, basis, clamp, dot, place, plus, scale, smooth } from '../planet/geo.ts'
import { dominant, mix } from '../planet/sphere.ts'
import { globeHeight } from '../planet/interpolation.ts'
import { noise, type Noise } from '../planet/noise.ts'
import { type Domain, type WindowPlan, sampler } from './window.ts'
import { blendRelief } from './transition.ts'

/** Non-overlapping physical wavelengths. All detail is evaluated in the same
 * planet-fixed frame, not in viewport pixels or region-relative coordinates. */
function spectrum(seed: number, radius: number, coarse: number, fine: number) {
  const terms: { freq: number; amp: number; f: Noise; g: Noise }[] = []
  for (let k = 0; k < 20; k++) {
    const size = 512000 / portable.pow(2, k)
    if (size > coarse * 2.3 || size <= fine * 2.3) continue
    terms.push({
      freq: (0.56 * radius) / size,
      amp: 810 * portable.pow(size / 1e5, 0.655),
      f: noise(seed ^ Math.imul(0x5b147c93, k + 1)),
      g: noise(seed ^ Math.imul(0x73a214cd, k + 1)),
    })
  }
  return ([x, y, z]: Vec, roughness: number) => {
    let height = 0,
      texture = 0,
      warp = 0
    for (const { freq, amp, f, g } of terms) {
      const h = f(x * freq + warp, y * freq - warp * 0.67, z * freq + 0.43 * warp)
      const detail = g(x * freq, y * freq, z * freq)
      const ridge = 0.26 - Math.abs(h)
      const v = detail * 0.67 + h * 0.33
      height += amp * (v + (ridge * 1.72 - v) * roughness)
      warp = 0.53 * detail + 0.31 * h
      texture += h / terms.length
    }
    return { height, texture }
  }
}

function roughness(parent: Domain) {
  const { mesh: m, state: s } = parent
  const out = new Float64Array(m.n)
  for (let i = 0; i < m.n; i++) {
    let sum = 0,
      weight = 0
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      if (s.z[i] < 0 !== s.z[j] < 0) continue
      sum += Math.abs(s.z[i] - s.z[j]) / m.lengths[e]
      weight++
    }
    out[i] = sum / (weight || 1)
  }
  return out
}

/** Smooth only the reconstructed deep continental slope at the first
 * refinement. Two opposite Laplacian passes attenuate the sharpest folds
 * without blunting broad relief. Coarse samples and shallow water are pinned.
 * This modifies initial bedrock before any sediment or flow budget starts. */
export function basinFloor(m: Mesh, height: Float64Array, freedom: Float64Array) {
  const { n, offsets, neighbors, lengths } = m
  const kernel = new Float32Array(neighbors.length)
  const active: number[] = []
  for (let i = 0; i < n; i++) {
    if (!freedom[i] || height[i] >= -40) continue
    let weight = 0
    for (let e = offsets[i]; e < offsets[i + 1]; e++) {
      if (height[neighbors[e]] >= 0) continue
      weight += kernel[e] = 1 / lengths[e]
    }
    if (weight === 0) continue
    active.push(i)
    for (let e = offsets[i]; e < offsets[i + 1]; e++) kernel[e] /= weight
  }
  const out = height.slice(),
    stage = height.slice()
  const pass = (source: Float64Array, target: Float64Array, gain: number) => {
    for (const i of active) {
      let shift = 0
      for (let e = offsets[i]; e < offsets[i + 1]; e++)
        shift += kernel[e] * (source[neighbors[e]] - source[i])
      const max = -0.23 * height[i]
      target[i] = height[i] + clamp(source[i] - height[i] + gain * shift * freedom[i], -max, max)
    }
  }
  for (let j = 0; j < 9; j++) {
    pass(out, stage, 0.525)
    pass(stage, out, -0.45)
  }
  return out
}
export type ReliefJoin = (mesh: Mesh, spacing: number, raw: Float64Array, anchors: Float64Array) => void
/** Use the two-band blend in live windows. For controlled comparisons
 * false disables attenuation and true reproduces the earlier cubic ramp. */
export function inherit(
  parent: Domain,
  win: WindowPlan,
  m: Mesh,
  s: State,
  w: Climate,
  spacing: number,
  taper: boolean | ReliefJoin = blendRelief,
) {
  const sample = sampler(parent, win)
  const field = spectrum(parent.config.seed, win.spec.radius, parent.spacing, spacing)
  const rough = roughness(parent)
  const arr = () => new Float64Array(m.n)
  const height = arr(),
    rain = arr(),
    temp = arr(),
    fade = arr(),
    exposure = arr()
  const windX = arr(),
    windY = arr(),
    parentLake = arr(),
    lakeCover = arr(),
    parentSea = arr()
  const upwind = new Float32Array(m.neighbors.length)
  const marine = arr(),
    raw = arr(),
    anchors = arr()
  const { width, height: h } = m
  const { state: base, climate: air } = parent
  for (let i = 0; i < m.n; i++) {
    const x = m.xy[i * 2],
      y = m.xy[i * 2 + 1],
      p = win.projection.fromXY(x, y)
    const loc = sample(x, y)
    const z = (height[i] = parent.projection ? mix(loc, base.z) : globeHeight(loc, base.z))
    fade[i] = taper ? smooth(0, 3.6 * spacing, Math.min(x, width - x, y, h - y)) : 1
    rain[i] = mix(loc, base.rainfall)
    temp[i] = mix(loc, air.temp)
    parentLake[i] = mix(loc, parent.flow.lakeDepth)
    lakeCover[i] = mix(loc, parent.flow.lakeFraction)
    parentSea[i] = parent.flow.ocean[dominant(loc)]
    w.vapor[i] = mix(loc, air.vapor)
    w.windE[i] = mix(loc, air.windE)
    w.windN[i] = mix(loc, air.windN)
    const local = basis(place(p))
    const velocity = plus(scale(local.east, w.windE[i]), scale(local.north, w.windN[i]))
    windX[i] = dot(velocity, win.projection.east)
    windY[i] = -dot(velocity, win.projection.north)
    const slope = mix(loc, rough),
      force = (s.forcing[i] = mix(loc, base.forcing))
    const rugged = smooth(0.0005, 0.009, slope * portable.pow(parent.spacing / 130000, 0.32))
    const mountains = smooth(120, 1850, z)
    const young = smooth(0.012, 0.23, Math.abs(force))
    const expression = clamp(0.14 + 0.4 * mountains + 0.23 * rugged + 0.24 * young, 0.1, 0.8)
    const detail = field(p, expression)
    const material = mix(loc, base.lithology)
    s.lithology[i] = clamp(material + 0.46 * detail.texture * fade[i], -1, 1)
    s.resistance[i] = portable.exp(0.9 * s.lithology[i])
    const intensity =
      z > 0 ? 0.109 + 0.4 * rugged + 0.59 * mountains + 0.32 * young : 0.17 + 0.18 * rugged + 0.24 * young
    const anchor = (anchors[i] = smooth(0, 0.21, 1 - Math.max(loc.a, loc.b, loc.c)))
    if (!parent.projection && z < -40) marine[i] = fade[i] * anchor * smooth(40, 360, -z)
    raw[i] = detail.height * intensity * (1 + 0.23 * material)
    s.sediment[i] = Math.max(0, mix(loc, base.sediment))
    exposure[i] = intensity
  }
  if (typeof taper === 'function') taper(m, spacing, raw, anchors)
  else for (let i = 0; i < m.n; i++) raw[i] *= fade[i]
  for (let i = 0; i < m.n; i++) {
    const z = height[i],
      rel = raw[i] * anchors[i]
    // Damp new relief close to the datum unless a margin is tectonically active.
    const coastal = spacing * 0.009
    const dz = z > 0 ? Math.max(rel, -0.7 * z - coastal) : Math.min(rel, -0.7 * z + coastal)
    s.bed[i] = z - s.sediment[i] + dz
  }
  if (!parent.projection) {
    const basin = basinFloor(m, height, marine)
    for (let i = 0; i < m.n; i++)
      if (marine[i]) {
        const z = s.bed[i] + s.sediment[i]
        if (z < -40) s.bed[i] += clamp(basin[i] - height[i], 0.23 * z, -0.23 * z) * smooth(40, 180, -z)
      }
  }
  for (let i = 0; i < m.n; i++) {
    let sum = 0
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      const dx = m.xy[2 * i] - m.xy[2 * j],
        dy = m.xy[2 * i + 1] - m.xy[2 * j + 1]
      const facing = Math.max(0, (dx * windX[i] + dy * windY[i]) / m.lengths[e])
      const weight = (facing * facing * facing) / m.lengths[e]
      upwind[e] = weight
      sum += weight
    }
    if (sum > 0) for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) upwind[e] /= sum
  }
  surface(s)
  return { height, rain, temp, fade, windX, windY, upwind, parentLake, lakeCover, parentSea, exposure }
}
export type Inherited = ReturnType<typeof inherit>

/** Re-distribute the inherited annual precipitation according to local upwind
 * relief without changing its area integral or the prescribed boundary values. */
export function localClimate(m: Mesh, s: State, w: Climate, base: Inherited) {
  const { height, rain, temp, fade, upwind } = base
  let target = 0,
    actual = 0
  for (let i = 0; i < m.n; i++) {
    const dz = Math.max(0, s.z[i]) - Math.max(0, height[i])
    w.temp[i] = temp[i] - lapse * dz
    let gradient = 0
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      if (!upwind[e]) continue
      const j = m.neighbors[e]
      gradient += (upwind[e] * (dz - Math.max(0, s.z[j]) + Math.max(0, height[j]))) / m.lengths[e]
    }
    const orographic = 0.49 * portable.tanh((0.7 * gradient * Math.sqrt(m.area[i]) + dz * 0.32) / 210)
    s.rainfall[i] = Math.max(0, rain[i] * (1 + orographic))
    target += rain[i] * fade[i] * m.area[i]
    actual += s.rainfall[i] * fade[i] * m.area[i]
  }
  const norm = actual ? target / actual : 1
  for (let i = 0; i < m.n; i++) {
    s.rainfall[i] = rain[i] * (1 - fade[i]) + s.rainfall[i] * fade[i] * norm
    diagnose(s, w, i, s.z[i] <= 0 && base.parentSea[i] > 0)
  }
}
