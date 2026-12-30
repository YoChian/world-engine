import * as portable from '../planet/math.ts'
import { prng } from '../engine/mesh.ts'
import type { Domain } from '../nesting/window.ts'
import type { Planet } from '../planet/world.ts'
import { clamp, smooth } from '../planet/geo.ts'
import { type Layer, palette, fieldFor, paint, tint, riverColor } from './colors.ts'
import type { Grid } from './grid.ts'

/** A band-limited pigment variation. Periodic over longitude, fading at the
 * poles. It only modulates the appearance of vegetation and relief, never
 * elevation, shore position, routing or the numerical exports. */
function pigment(w: number, h: number, seed: number, sphere: boolean) {
  const pixels = new Float32Array(w * h)
  const rnd = prng(seed ^ 0x2019b)
  const base = Float32Array.from({ length: 256 * 256 }, () => rnd() * 2 - 1)
  const u = new Float32Array(w),
    col = new Uint16Array(w)
  for (let bands = 64, gain = 0.75; bands <= w; bands *= 2, gain *= 0.78) {
    const f = bands / w,
      dx = rnd() * 256,
      dy = rnd() * 256
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) * f + dx
      col[i] = Math.floor(x) & 255
      u[i] = smooth(0, 1, x % 1)
    }
    const mask = Math.min(255, bands - 1)
    for (let j = 0, k = 0; j < h; j++) {
      const y = (j + 0.5) * f + dy
      const v = smooth(0, 1, y % 1),
        g = gain * (sphere ? smooth(0, 0.14, portable.sin((Math.PI * (j + 0.5)) / h)) : 1)
      const a = (Math.floor(y) & 255) * 256,
        b = (a + 256) & 65535
      for (let i = 0; i < w; i++, k++) {
        const x = col[i] & mask,
          t = (x + 1) & mask
        const p = base[a + x] + u[i] * (base[a + t] - base[a + x])
        const q = base[b + x] + u[i] * (base[b + t] - base[b + x])
        pixels[k] += g * (p + v * (q - p))
      }
    }
  }
  return pixels
}
export class Texture {
  grid: Grid
  grain?: Float32Array
  process?: Domain
  step = -1
  heights?: Float32Array
  constructor(grid: Grid) {
    this.grid = grid
  }
  sample(p: Domain) {
    if (this.grid.mesh !== p.mesh) throw Error('采样网格与地形不匹配')
    if (!this.heights || this.process !== p || this.step !== p.state.step) {
      this.process = p
      this.step = p.state.step
      this.heights = this.grid.heightmap(p.channel?.bed ?? p.state.z)
    }
    return this.heights
  }
  draw(p: Domain, layer: Layer, relief = true) {
    const g = this.grid,
      { width: w, height: h, face, u, v, globe } = g
    const { state: s, flow: f, mesh: m, climate: c } = p
    const level = p.level ?? 0
    const z = this.sample(p),
      legend = palette(p, layer),
      base = paint(p, layer, legend)
    const field = fieldFor(p, layer),
      natural = layer === 'natural',
      categorical = layer === 'biome' || layer === 'plates'
    const cont = layer === 'age' ? (p as Planet).tectonics.crust.continental : null
    const nearest = layer === 'plates' ? g.voronoi() : null
    if (natural && !this.grain) this.grain = pigment(w, h, p.config.seed, globe)
    const noise = this.grain
    const rgb = new Uint8ClampedArray(w * h * 4)
    const depth = natural && p.channel?.area ? p.channel.water : null
    const surface = depth ? new Uint8ClampedArray(w * h * 4) : null
    const t = m.triangles,
      px = m.width / w
    const power = [39, 10, 3.3, 2.4, 2.1][level]
    const d = Math.max(2, Math.round(w / 420))
    const shade = !relief ? 0 : natural ? 1 : layer === 'height' ? 0.79 : 0.42
    const coast =
      layer === 'plates' ||
      layer === 'temperature' ||
      layer === 'rain' ||
      layer === 'uplift' ||
      layer === 'age' ||
      layer === 'height' ||
      layer === 'sediment'
    for (let y = 0, k = 0; y < h; y++) {
      const lat = globe ? Math.max(0.065, portable.sin((Math.PI * (y + 0.5)) / h)) : 1
      const ny = y === 0 ? 0 : w,
        sy = y === h - 1 ? 0 : w
      const up = Math.min(d, y) * w,
        down = Math.min(d, h - 1 - y) * w
      for (let x = 0; x < w; x++, k++) {
        const a = face[k],
          i = t[a],
          j = t[a + 1],
          l = t[a + 2],
          r = u[k],
          q = v[k],
          o = 1 - r - q
        const elev = z[k]
        const wet = f.ocean[i] * o + f.ocean[j] * r + f.ocean[l] * q
        const sea =
          wet > 0 &&
          (globe ? elev : s.z[i] * o + s.z[j] * r + s.z[l] * q) <= 0 &&
          wet * 2 >= (s.z[i] <= 0 ? o : 0) + (s.z[j] <= 0 ? r : 0) + (s.z[l] <= 0 ? q : 0)
        const waterDepth = depth && !sea ? o * depth[i] + r * depth[j] + q * depth[l] : 0
        const lake =
          !sea &&
          waterDepth <= 0.01 &&
          f.lakeFraction[i] * o + f.lakeFraction[j] * r + f.lakeFraction[l] * q > 0.5
        let val
        if (categorical) {
          val = field[nearest ? nearest[k] : o >= r && o >= q ? i : r >= q ? j : l]
          if (layer === 'biome') {
            if (sea) val = 0
            else if (lake) val = 12
            else if (val === 0 || val === 12) {
              const bi = c.biome
              val = bi[i] > 0 && bi[i] < 12 ? bi[i] : bi[j] > 0 && bi[j] < 12 ? bi[j] : bi[l]
            }
          }
        } else val = layer === 'height' ? elev : field[i] * o + field[j] * r + field[l] * q
        const temp = natural ? c.temp[i] * o + c.temp[j] * r + c.temp[l] * q : 0
        const continent = cont ? cont[i] * o + cont[j] * r + cont[l] * q : 0
        const nx = x === 0 ? (globe ? 1 - w : 0) : 1,
          ex = x === w - 1 ? (globe ? 1 - w : 0) : 1
        const w2 = x >= d ? d : globe ? d - w : x,
          e2 = x + d < w ? d : globe ? d - w : w - x - 1
        // An abyss across the shoreline must not light the land as a cliff.
        // Keep the cross-coast derivative within its own height domain.
        const coastal = globe && wet > 0 && wet < 1
        const elevAt = (id: number) => (!coastal ? z[id] : sea ? Math.min(0, z[id]) : Math.max(0, z[id]))
        const farE = elevAt(k + e2),
          farW = elevAt(k - w2),
          farS = elevAt(k + down),
          farN = elevAt(k - up)
        const dx =
          (((elevAt(k + ex) - elevAt(k - nx)) * 0.72 + (farE - farW) * (0.28 / d)) * 0.5) / (px * lat)
        const dy = (((elevAt(k + sy) - elevAt(k - ny)) * 0.72 + (farS - farN) * (0.28 / d)) * 0.5) / px
        const gain = power * (sea ? 0.52 : 1)
        const slope = gain * gain * (dx * dx + dy * dy),
          rough = slope / (slope + 0.055)
        const grain = natural ? noise![k] : 0
        const small =
          natural && !sea ? noise![k + ex] - noise![k - nx] + noise![k + sy] - noise![k - ny] : 0
        let color = base(
          natural ? val * (1 + 0.19 * grain) : val,
          elev,
          sea,
          lake,
          temp,
          grain,
          continent,
        )
        if (waterDepth > 0.01) color = tint(0xc5b27f, 0x655e50, smooth(-1, 18, waterDepth + grain * 2))
        // Directional illumination from the north-west with a second, longer
        // baseline for ridge enhancement. Keep lakes calm and deposits readable.
        const diffuse = (0.71 + (0.54 * dx + 0.45 * dy) * gain) / Math.sqrt(1 + slope)
        const curvature = ((4 * elev - farE - farW - farS - farN) * gain) / (px * d)
        const ridge = clamp(curvature * 0.24, -0.25, 0.24)
        const texture = sea ? 0.014 * grain : 0.044 * grain + (0.03 + 0.095 * rough) * small
        const strength = natural && lake ? 0.12 : sea ? 0.55 : 1
        const light = clamp(shade * strength * ((diffuse - 0.71) * 0.73 + ridge + texture), -0.56, 0.5)
        const shoreline =
          z[k - nx] < 0 !== elev < 0 ||
          z[k + ex] < 0 !== elev < 0 ||
          z[k - ny] < 0 !== elev < 0 ||
          z[k + sy] < 0 !== elev < 0
        if (shoreline && wet > 0) {
          if (coast) color = tint(color, 0x112735, sea ? 0.49 : 0.19)
          if (natural && sea) color = tint(color, 0x90d4c3, globe ? 0.43 : 0.58)
        }
        const highlight = Math.max(light, 0)
        const shadow = Math.max(-light, 0)
        rgb[4 * k] = (color >> 16) * (1 + light) + highlight * 83
        rgb[4 * k + 1] = ((color >> 8) & 255) * (1 + light) + highlight * 70 + shadow * 7
        rgb[4 * k + 2] = (color & 255) * (1 + light) + highlight * 55 + shadow * 26
        rgb[4 * k + 3] = 255
        if (surface && waterDepth > 0.01) {
          const water = riverColor(waterDepth)
          const attenuation = 1 + grain * 0.046 + small * 0.024
          surface[4 * k] = (water >> 16) * attenuation
          surface[4 * k + 1] = ((water >> 8) & 255) * attenuation
          surface[4 * k + 2] = (water & 255) * attenuation
          surface[4 * k + 3] = 255 * smooth(0.01, 0.14, waterDepth)
        }
      }
    }
    return { width: w, height: h, rgb, legend, surface }
  }
}
