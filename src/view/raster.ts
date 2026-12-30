import type { Mesh } from '../engine/mesh.ts'
import type { Model } from '../engine/model.ts'
import { legends, type Layer, YEAR } from './layers.ts'

// Lookup from display pixels to triangle coordinates. The display grid never feeds the model.
export class Raster {
  w: number
  h: number
  tri: Int32Array
  u: Float32Array
  v: Float32Array
  heights: Float32Array
  channel: Float32Array
  smooth: Float32Array
  detail: Float32Array
  constructor(m: Mesh, width = 1440) {
    const w = (this.w = width),
      h = (this.h = Math.round((width * m.height) / m.width)),
      size = w * h
    this.tri = new Int32Array(size).fill(-1)
    this.u = new Float32Array(size)
    this.v = new Float32Array(size)
    this.heights = new Float32Array(size)
    this.smooth = new Float32Array(size)
    this.channel = new Float32Array(size)
    this.detail = new Float32Array(size)
    // Subpixel paper grain and rock texture, fixed for all frames and all fields.
    let state = 1921
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) | 0
      return state / 2147483648
    }
    const cache = Float32Array.from({ length: 256 * 256 }, random)
    const sample = (x: number, y: number) => cache[(x & 255) + 256 * (y & 255)]
    for (let y = 0, k = 0; y < h; y++)
      for (let x = 0; x < w; x++, k++) {
        let noise = 0
        for (let f = 2; f <= 32; f *= 2) {
          const a = (x * 0.8 + y * 0.6) / f,
            b = (y * 0.8 - x * 0.6) / f
          const i = Math.floor(a),
            j = Math.floor(b),
            fx = a - i,
            fy = b - j
          noise +=
            (1 - fy) * ((1 - fx) * sample(i, j) + fx * sample(i + 1, j)) +
            fy * ((1 - fx) * sample(i, j + 1) + fx * sample(i + 1, j + 1))
        }
        this.detail[k] = noise * 0.5 + random() * 0.5
      }
    const t = m.triangles,
      xy = m.xy,
      scale = w / m.width
    for (let p = 0; p < t.length; p += 3) {
      const a = t[p] * 2,
        b = t[p + 1] * 2,
        c = t[p + 2] * 2
      const x0 = xy[a] * scale - 0.5,
        y0 = xy[a + 1] * scale - 0.5
      const x1 = xy[b] * scale - 0.5,
        y1 = xy[b + 1] * scale - 0.5
      const x2 = xy[c] * scale - 0.5,
        y2 = xy[c + 1] * scale - 0.5
      const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2))),
        maxX = Math.min(w - 1, Math.max(x0, x1, x2))
      const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2))),
        maxY = Math.min(h - 1, Math.max(y0, y1, y2))
      const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
      for (let y = minY; y <= maxY; y++)
        for (let x = minX; x <= maxX; x++) {
          const u = ((x - x0) * (y2 - y0) - (y - y0) * (x2 - x0)) / det
          const v = ((y - y0) * (x1 - x0) - (x - x0) * (y1 - y0)) / det
          if (u >= -1e-7 && v >= -1e-7 && u + v <= 1.0000001) {
            const k = y * w + x
            this.tri[k] = p
            this.u[k] = u
            this.v[k] = v
          }
        }
    }
  }
  interpolate(m: Mesh, values: Float64Array, target: Float32Array, empty = 0) {
    const { u, v, tri } = this,
      t = m.triangles
    for (let k = 0; k < tri.length; k++) {
      const p = tri[k]
      if (p < 0) {
        target[k] = empty
        continue
      }
      const a = values[t[p]]
      target[k] = a + u[k] * (values[t[p + 1]] - a) + v[k] * (values[t[p + 2]] - a)
    }
  }
  render(model: Model, layer: Layer) {
    const { w, h, heights: z, channel: f, smooth: q, detail } = this
    const { mesh: m, state: s } = model
    // A closed sub-sea depression is still land. Only connected sea cells use the bathymetry palette.
    const terrain = s.z.map((value, i) => (model.flow.ocean[i] ? value : Math.max(0.001, value)))
    this.interpolate(m, terrain, z, -310)
    const field = {
      rain: s.rainfall,
      rock: s.resistance,
      erosion: s.eroded,
      deposit: s.sediment,
      water: model.flow.discharge,
      relief: s.z,
    }[layer]
    if (layer !== 'relief') this.interpolate(m, field, f)
    const result = new Uint8ClampedArray(w * h * 4)
    const colors = palette(legends[layer].colors)
    const sea = palette(['#0b2638', '#0d3045', '#114559', '#1e666e', '#35938e', '#62b4a0'])
    const scale = 1000 / legends[layer].max / (layer === 'water' ? YEAR : 1)
    // Soften the triangulated surface for lighting only.
    for (let k = w + 1; k < z.length - w - 1; k++) {
      q[k] =
        (z[k] * 4 +
          (z[k - 1] + z[k + 1] + z[k - w] + z[k + w]) * 2 +
          z[k - w - 1] +
          z[k - w + 1] +
          z[k + w - 1] +
          z[k + w + 1]) /
        16
    }
    const d = 1 / (m.width / w)
    for (let y = 0, k = 0; y < h; y++)
      for (let x = 0; x < w; x++, k++) {
        const height = z[k],
          off = k * 4,
          grain = detail[k]
        result[off + 3] = 255
        if (height <= 0) {
          const depth = Math.max(0, Math.min(1000, (height + 310) * 3.2258)) | 0
          const p = depth * 3
          const light = grain * depth * 0.004 + (height > -7 ? 14 : 0)
          result[off] = sea[p] + light
          result[off + 1] = sea[p + 1] + light
          result[off + 2] = sea[p + 2] + light
          continue
        }
        let shade = 1
        if (x >= 12 && y >= 12 && x < w - 12 && y < h - 12) {
          const dx =
            (0.45 * (q[k + 1] - q[k - 1]) + 0.24 * (q[k + 3] - q[k - 3]) + 0.08 * (q[k + 8] - q[k - 8])) *
            d
          const dy =
            (0.45 * (q[k + w] - q[k - w]) +
              0.24 * (q[k + 3 * w] - q[k - 3 * w]) +
              0.08 * (q[k + 8 * w] - q[k - 8 * w])) *
            d
          const bend = (4 * q[k] - q[k - 10] - q[k + 10] - q[k - 10 * w] - q[k + 10 * w]) * d
          const sun = (1.05 + 2.1 * dx + 1.65 * dy) / Math.sqrt(1 + 3 * (dx * dx + dy * dy))
          shade =
            0.44 + 0.56 * Math.max(-0.45, Math.min(2, sun)) + 0.09 * Math.max(-1.65, Math.min(1.65, bend))
        }
        let index: number
        if (layer === 'relief') {
          index = (height + grain * 27) * scale
          shade += grain * 0.065
        } else {
          index = f[k] * scale
          shade = 0.53 + 0.47 * shade + grain * 0.022
        }
        const p = 3 * (Math.max(0, Math.min(1000, index)) | 0)
        const beach = layer === 'relief' ? Math.max(0, 1 - height / 22) : 0
        const a = shade * (1 - beach)
        const shadow = Math.max(0, 1 - shade)
        result[off] = colors[p] * a + 210 * beach
        result[off + 1] = colors[p + 1] * a + 201 * beach + 10 * shadow
        result[off + 2] = colors[p + 2] * a + 152 * beach + 22 * shadow
      }
    return result
  }
}

function palette(colors: string[]) {
  const out = new Uint8Array(3003)
  const stops = colors.map((v) => parseInt(v.slice(1), 16))
  for (let i = 0; i <= 1000; i++) {
    const f = (i * (stops.length - 1)) / 1000,
      j = Math.min(stops.length - 2, Math.floor(f))
    for (let c = 0; c < 3; c++) {
      const shift = 16 - c * 8
      out[3 * i + c] = Math.round(
        ((stops[j] >> shift) & 255) * (1 - f + j) + ((stops[j + 1] >> shift) & 255) * (f - j),
      )
    }
  }
  return out
}
