import type { Camera, MeshView } from './camera.ts'
import { basis, clamp } from '../planet/geo.ts'

// Offline fallback for systems with WebGL disabled. Triangles are projected
// individually and depth-tested, with perspective-correct texture coordinates.
export class Software {
  source?: HTMLCanvasElement
  pixels?: ImageData
  paint(
    ctx: CanvasRenderingContext2D,
    c: Camera,
    surface: HTMLCanvasElement,
    ratio: number,
    light: number,
    mesh?: MeshView,
  ) {
    if (surface !== this.source) {
      this.source = surface
      this.pixels = surface.getContext('2d')!.getImageData(0, 0, surface.width, surface.height)
    }
    const { width: w, height: h } = ctx.canvas,
      buf = ctx.createImageData(w, h)
    if (mesh) this.terrain(buf, this.pixels!, mesh, ratio, light)
    else this.globe(buf, this.pixels!, c, ratio, light)
    ctx.putImageData(buf, 0, 0)
  }
  private globe(target: ImageData, image: ImageData, c: Camera, ratio: number, light: number) {
    const { width: w, height: h, data: out } = target
    const { cx, cy, size } = c.scene(),
      { up, east, north } = basis(c.center)
    const { width: tw, height: th, data } = image
    const r = size * ratio * 0.5,
      x0 = cx * ratio,
      y0 = cy * ratio
    const top = Math.max(0, Math.floor(y0 - r)),
      bottom = Math.min(h, Math.ceil(y0 + r))
    for (let j = top; j < bottom; j++) {
      const y = (y0 - j - 0.5) / r
      if (Math.abs(y) > 1) continue
      const half = r * Math.sqrt(1 - y * y),
        left = Math.max(0, Math.floor(x0 - half)),
        right = Math.min(w, Math.ceil(x0 + half))
      for (let i = left; i < right; i++) {
        const x = (i + 0.5 - x0) / r
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
        const a = east[0] * x + north[0] * y + up[0] * z,
          b = east[1] * x + north[1] * y + up[1] * z,
          d = east[2] * x + north[2] * y + up[2] * z
        const u = (Math.atan2(b, a) / (2 * Math.PI) + 0.5) * tw - 0.5
        const v = clamp((0.5 - Math.asin(clamp(d, -1, 1)) / Math.PI) * th - 0.5, 0, th - 1.00001)
        const col = Math.floor(u),
          row = Math.floor(v)
        const p = 4 * (((col + tw) % tw) + tw * row),
          q = 4 * (((col + 1) % tw) + tw * row)
        const fx = u - col,
          fy = v - row
        const sun = clamp(-0.31 * x + 0.41 * y + 0.87 * z)
        const limb = (1 - z) ** 3 * (0.37 + 0.29 * sun)
        const mult = 1 + light * ((0.69 + 0.39 * sun) * (1 - limb) - 1)
        const at = (j * w + i) * 4
        for (let k = 0; k < 3; k++) {
          const s = data[p + k] + (data[q + k] - data[p + k]) * fx
          const t = data[p + k + tw * 4] + (data[q + k + tw * 4] - data[p + k + tw * 4]) * fx
          out[at + k] = (s + fy * (t - s)) * mult + light * limb * (k === 0 ? 108 : k === 1 ? 218 : 255)
        }
        out[at + 3] = 255 * clamp(half - Math.abs(i + 0.5 - x0) + 0.5)
      }
    }
  }
  private terrain(
    target: ImageData,
    image: ImageData,
    { points: p, vertices: v, indices: t }: MeshView,
    ratio: number,
    light: number,
  ) {
    const { width: w, height: h, data: out } = target,
      { width: tw, height: th, data } = image
    const depth = new Float32Array(w * h)
    for (let k = 0; k < t.length; k += 3) {
      const a = 3 * t[k],
        b = 3 * t[k + 1],
        c = 3 * t[k + 2]
      const ax = p[a] * ratio,
        ay = p[a + 1] * ratio,
        bx = p[b] * ratio,
        by = p[b + 1] * ratio,
        cx = p[c] * ratio,
        cy = p[c + 1] * ratio
      const lo = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
        hi = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)))
      const top = Math.max(0, Math.floor(Math.min(ay, by, cy))),
        bot = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)))
      if (hi < lo || bot < top) continue
      const dx = bx - ax,
        dy = by - ay,
        ex = cx - ax,
        ey = cy - ay,
        det = dx * ey - dy * ex
      if (Math.abs(det) < 1e-12) continue
      const delta = clamp(1 + (p[a + 2] - 1) * 0.17 * light, 0.78, 1.16)
      for (let j = top; j <= bot; j++)
        for (let i = lo; i <= hi; i++) {
          const x = i + 0.5 - ax,
            y = j + 0.5 - ay
          const r = (x * ey - y * ex) / det,
            s = (dx * y - dy * x) / det
          if (r < -1e-7 || s < -1e-7 || r + s > 1.0000001) continue
          const wa = p[a + 2] * (1 - r - s),
            wb = p[b + 2] * r,
            wc = p[c + 2] * s,
            z = wa + wb + wc
          const at = j * w + i
          if (depth[at] >= z) continue
          depth[at] = z
          const u = clamp((v[a] * wa + v[b] * wb + v[c] * wc) / z, 0, 0.999999)
          const yv = clamp((v[a + 1] * wa + v[b + 1] * wb + v[c + 1] * wc) / z, 0, 0.999999)
          const pix = (Math.floor(u * tw) + Math.floor(yv * th) * tw) * 4
          for (let l = 0; l < 3; l++) out[4 * at + l] = data[pix + l] * delta
          out[4 * at + 3] = 255
        }
    }
  }
}
