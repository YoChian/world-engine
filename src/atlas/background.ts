import { prng } from '../engine/mesh.ts'
import type { Camera } from './camera.ts'
export function space(canvas: HTMLCanvasElement, c: Camera, ratio: number) {
  const ctx = canvas.getContext('2d')!,
    w = canvas.width / ratio,
    h = canvas.height / ratio
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  const { cx, cy, size } = c.scene()
  const bg = ctx.createRadialGradient(
    w * 0.47,
    h * 0.47,
    0,
    w * 0.52,
    h * 0.54,
    Math.max(w * 0.67, h * 0.94),
  )
  bg.addColorStop(0, '#102331')
  bg.addColorStop(0.65, '#08131e')
  bg.addColorStop(1, '#050c15')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  if (c.mode === 'globe') {
    const rand = prng(13461)
    for (let i = 0; i < (w * h) / 1200; i++) {
      const x = rand() * w,
        y = rand() * h,
        b = rand() ** 3
      ctx.fillStyle = 'rgba(173,221,242,' + (0.065 + b * 0.49) + ')'
      ctx.beginPath()
      ctx.arc(x, y, 0.3 + rand() * 0.61, 0, 2 * Math.PI)
      ctx.fill()
    }
    const r = size * 0.5
    const halo = ctx.createRadialGradient(cx, cy, r * 0.985, cx, cy, r * 1.28)
    halo.addColorStop(0, 'rgba(90,190,248,.57)')
    halo.addColorStop(0.055, 'rgba(57,154,220,.23)')
    halo.addColorStop(0.21, 'rgba(37,126,195,.11)')
    halo.addColorStop(1, 'rgba(15,68,105,0)')
    ctx.fillStyle = halo
    ctx.fillRect(0, 0, w, h)
  } else {
    ctx.fillStyle = '#adc9d718'
    for (let x = 14; x < w; x += 23) for (let y = 12; y < h; y += 23) ctx.fillRect(x, y, 1, 1)
  }
}
