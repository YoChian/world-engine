import { margins } from '../cartography/colors.ts'
import { section } from '../cartography/rivers.ts'
import { clamp, smooth } from '../planet/geo.ts'
import type { Frame, MapImage } from './frame.ts'
import { accent, type Difference } from './difference.ts'
export type Overlays = {
  rivers: boolean
  borders: boolean
  wind: boolean
  grid: boolean
  surface: boolean
  velocity: boolean
}
export const initialOverlays: Overlays = {
  rivers: true,
  borders: false,
  wind: false,
  grid: false,
  surface: true,
  velocity: false,
}
type Ctx = CanvasRenderingContext2D

/** Add a segment to a current path in texture coordinates. Across the date
 * line both parts are drawn under canvas clipping, never across the interior. */
function strokeUV(ctx: Ctx, p: Float32Array, k: number, w: number, h: number, wrap: boolean) {
  const x = p[k] * w,
    y = p[k + 1] * h,
    a = p[k + 2] * w,
    b = p[k + 3] * h
  if (wrap && Math.abs(x - a) > w / 2) {
    const d = x < a ? w : -w
    ctx.moveTo(x, y)
    ctx.lineTo(a - d, b)
    ctx.moveTo(x + d, y)
    ctx.lineTo(a, b)
  } else {
    ctx.moveTo(x, y)
    ctx.lineTo(a, b)
  }
}
function plates(ctx: Ctx, f: Frame, w: number, h: number) {
  if (!f.tectonics) return
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const { kind, points } of f.tectonics.lines) {
    ctx.beginPath()
    for (let k = 0; k < points.length; k += 4) strokeUV(ctx, points, k, w, h, true)
    ctx.strokeStyle = 'rgba(9,20,31,.77)'
    ctx.lineWidth = w / 400
    ctx.stroke()
    ctx.strokeStyle = margins[kind][1]
    ctx.lineWidth = w / 780
    ctx.stroke()
  }
  ctx.restore()
}
function streams(ctx: Ctx, f: Frame, w: number, h: number) {
  const { rivers: r, level, layer } = f
  const factor = w / (level ? 1536 : 2048)
  const scale = f.extent ? w / f.extent.width : 0
  const groups = new Map<number, number[]>()
  for (let i = 0; i < r.q.length; i++) {
    if (r.flags[i] & 2 && layer === 'natural') continue
    const q = r.q[i],
      primary = r.flags[i] & 1
    const order = clamp(Math.log2(q / r.gate), 0, 26)
    const normal = ((level ? 0.56 : 0.82) + (level ? 0.21 : 0.34) * order) * (primary ? 1 : 0.7) * factor
    const simulated = scale * section(q).width
    const width = Math.max(normal, Math.min(simulated, 5.5 * factor))
    const band = Math.max(1, Math.round(4 * width))
    // Only headwaters and non-dominant branches fade near the threshold.
    // Keep reaches that continue mapped channels legible, even below it.
    const fade = r.flags[i] & 8 ? 5 : Math.round(5 * smooth(1, 1.6, q / r.gate))
    const key = band * 32 + ((primary ? 1 : 0) + (order >= 1.65 ? 2 : 0)) + (fade << 2)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(i * 4)
  }
  const sorted = [...groups.keys()].sort((a, b) => a - b)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const hydro = layer === 'natural' || layer === 'height' || layer === 'biome'
  for (let pass = 0; pass < 2; pass++)
    for (const key of sorted) {
      const px = Math.floor(key / 32) * 0.25,
        major = !!(key & 2),
        primary = !!(key & 1)
      if (!pass && (!primary || !major)) continue
      ctx.beginPath()
      for (const i of groups.get(key)!) strokeUV(ctx, r.points, i, w, h, !level)
      ctx.lineWidth = px + (pass ? 0 : 1.35 * factor)
      ctx.globalAlpha =
        (0.15 + 0.17 * ((key >> 2) & 7)) *
        (!pass ? 0.39 : primary ? (major ? 0.98 : 0.76) : major ? 0.72 : 0.47)
      ctx.strokeStyle = !pass
        ? '#143948'
        : px > factor * 7
          ? '#448da7'
          : hydro
            ? major
              ? '#67c5df'
              : '#449fbd'
            : '#b6ebff'
      ctx.stroke()
    }
  ctx.restore()
}
function vectors(ctx: Ctx, f: Frame, w: number, h: number, plates: boolean) {
  const data = plates ? f.tectonics?.motion : f.wind
  if (!data) return
  // Choose one site per equal map cell, closest to its centre.
  const cols = f.level ? 16 : 35,
    rows = Math.round((cols * h) / w)
  const ids = new Int32Array(rows * cols).fill(-1),
    dist = new Float32Array(ids.length).fill(0.35)
  for (let i = 0; i < f.positions.length; i += 2) {
    const x = f.positions[i] * cols,
      y = f.positions[i + 1] * rows
    if (x >= cols || y >= rows || x < 0 || y < 0) continue
    const k = Math.floor(x) + Math.floor(y) * cols
    const d = ((x % 1) - 0.5) ** 2 + ((y % 1) - 0.5) ** 2
    if (d < dist[k]) {
      dist[k] = d
      ids[k] = i
    }
  }
  ctx.save()
  ctx.beginPath()
  for (const i of ids) {
    if (i < 0) continue
    const x = f.positions[i] * w,
      y = f.positions[i + 1] * h
    const ex = data[i],
      ey = -data[i + 1],
      len = Math.hypot(ex, ey)
    if (len < 0.01) continue
    const u = ex / len,
      v = ey / len
    const d = (w / cols) * (0.1 + 0.19 * clamp(len / (plates ? 70 : 6)))
    const tx = x + u * d,
      ty = y + v * d
    ctx.moveTo(x - u * d, y - v * d)
    ctx.lineTo(tx, ty)
    ctx.moveTo(tx - (u * 0.61 + v * 0.33) * d, ty - (v * 0.61 - u * 0.33) * d)
    ctx.lineTo(tx, ty)
    ctx.lineTo(tx - (u * 0.61 - v * 0.33) * d, ty - (v * 0.61 + u * 0.33) * d)
  }
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(7,24,33,.62)'
  ctx.lineWidth = w / 500
  ctx.stroke()
  ctx.strokeStyle = plates ? '#ffefc2' : '#ddeffc'
  ctx.lineWidth = w / 930
  ctx.stroke()
  ctx.restore()
}
function graticule(ctx: Ctx, f: Frame, w: number, h: number) {
  const count = f.level ? 12 : 24
  const rows = Math.round((count * h) / w)
  ctx.save()
  for (const major of [false, true]) {
    ctx.beginPath()
    for (let j = 0; j <= rows; j++)
      if (((j - rows / 2) % 3 === 0) === major) {
        ctx.moveTo(0, (h * j) / rows)
        ctx.lineTo(w, (h * j) / rows)
      }
    for (let i = 0; i <= count; i++)
      if (((i - count / 2) % 3 === 0) === major) {
        ctx.moveTo((w * i) / count, 0)
        ctx.lineTo((w * i) / count, h)
      }
    ctx.strokeStyle = 'rgba(6,32,43,.3)'
    ctx.lineWidth = w / 950
    ctx.stroke()
    ctx.strokeStyle = major ? 'rgba(232,247,250,.69)' : 'rgba(232,247,250,.4)'
    ctx.lineWidth = w / 1680
    ctx.stroke()
  }
  ctx.restore()
}
function watershed(ctx: Ctx, f: Frame, w: number, h: number, mask: Uint8ClampedArray) {
  const { trace: t } = f
  if (!t) return
  if (mask.length !== w * h) throw Error('汇水范围与地图像素不一致')
  const ink = document.createElement('canvas')
  ink.width = w
  ink.height = h
  const brush = ink.getContext('2d')!,
    image = brush.createImageData(w, h)
  const data = image.data
  for (let k = 0; k < mask.length; k++) {
    const amount = mask[k]
    if (amount) {
      data[4 * k] = 255
      data[4 * k + 1] = 181
      data[4 * k + 2] = 51
      data[4 * k + 3] = Math.round(143 * Math.sqrt(amount / 255))
    }
  }
  brush.putImageData(image, 0, 0)
  ctx.drawImage(ink, 0, 0)
  ctx.save()
  const { points, selected } = t
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const size = w / (f.level ? 1536 : 2048)
  for (const under of [true, false])
    for (const before of [true, false]) {
      ctx.beginPath()
      for (let k = before ? 0 : selected * 4; k < (before ? selected * 4 : points.length); k += 4)
        strokeUV(ctx, points, k, w, h, !f.level)
      ctx.lineWidth = (under ? 8 : 4.5) * size
      ctx.strokeStyle = under ? '#102832' : before ? '#fff4b8' : '#63fcff'
      ctx.stroke()
    }
  ctx.beginPath()
  ctx.arc(w * f.positions[2 * t.gauge], h * f.positions[2 * t.gauge + 1], 5.5 * size, 0, Math.PI * 2)
  ctx.fillStyle = '#fff9dd'
  ctx.fill()
  ctx.strokeStyle = '#153340'
  ctx.lineWidth = 2 * size
  ctx.stroke()
  ctx.restore()
}
function comparison(ctx: Ctx, d: Difference, w: number, h: number, wrap: boolean, background: boolean) {
  const k = w / (wrap ? 2048 : 1536)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.fillStyle = 'rgba(5,16,29,.34)'
  ctx.fillRect(0, 0, w, h)
  const draw = (array: Float32Array, color: string, width: number, opacity: number) => {
    ctx.beginPath()
    for (let i = 0; i < array.length; i += 4) strokeUV(ctx, array, i, w, h, wrap)
    ctx.strokeStyle = color
    ctx.globalAlpha = opacity
    ctx.lineWidth = width * k
    ctx.stroke()
  }
  if (background) draw(d.same, accent.same, wrap ? 1.9 : 1.35, 0.7)
  for (const paths of [d.beforeLine, d.afterLine]) draw(paths, '#09243b', wrap ? 6.4 : 4.8, 0.72)
  draw(d.beforeLine, accent.before, wrap ? 4 : 2.9, 1)
  draw(d.afterLine, accent.after, wrap ? 4 : 2.9, 1)
  ctx.beginPath()
  const radius = (wrap ? 5.2 : 3.6) * k
  for (let i = 0; i < d.turns.length; i += 2) {
    const x = d.turns[i] * w,
      y = d.turns[i + 1] * h
    ctx.moveTo(x + radius, y)
    ctx.arc(x, y, radius, 0, Math.PI * 2)
  }
  ctx.lineWidth = 1.9 * k
  ctx.strokeStyle = '#371629'
  ctx.stroke()
  ctx.fillStyle = accent.turn
  ctx.fill()
  ctx.restore()
}
export function compose(
  f: Frame,
  overlays: Overlays,
  map: MapImage = f.map,
  mask: Uint8ClampedArray | undefined = f.trace?.mask,
  difference?: Difference,
) {
  const canvas = document.createElement('canvas')
  const { width: w, height: h, rgb } = map
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(rgb, w, h), 0, 0)
  const diff = mask ? undefined : difference
  if (overlays.rivers && !diff) streams(ctx, f, w, h)
  if (overlays.surface && map.surface) {
    const water = document.createElement('canvas')
    water.width = w
    water.height = h
    water.getContext('2d')!.putImageData(new ImageData(map.surface, w, h), 0, 0)
    ctx.drawImage(water, 0, 0)
  }
  if (overlays.grid) graticule(ctx, f, w, h)
  if (overlays.borders) plates(ctx, f, w, h)
  if (overlays.velocity) vectors(ctx, f, w, h, true)
  if (overlays.wind) vectors(ctx, f, w, h, false)
  if (diff) comparison(ctx, diff, w, h, !f.level, overlays.rivers)
  if (mask) watershed(ctx, f, w, h, mask)
  return canvas
}
