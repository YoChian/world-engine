import type { Atlas } from '../../scripts/basin-view.ts'
const el = (id: string) => document.getElementById(id)!
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const colors = {
  ref: '#60dbff',
  sim: '#ffbe66',
  near: '#66e1c7',
  far: '#ff8469',
  extra: '#ffce68',
  edge: '#d4e0df',
}
export const key = (color: string, text: string, dash = false) =>
  '<span class="key"><i class="' +
  (dash ? 'boundary' : '') +
  '" style="color:' +
  color +
  '"></i>' +
  text +
  '</span>'
export function atlasMap(data: Atlas) {
  const canvas = el('map') as HTMLCanvasElement,
    ctx = canvas.getContext('2d')!
  const { width: w, height: h, demStep: step, rainStep: rs, gauge, basin } = data
  const cols = w / step,
    rows = h / step
  const z = new Int16Array(Uint8Array.from(atob(data.elevation), (c) => c.charCodeAt(0)).buffer)
  function ppt(x: number, y: number) {
    return data.rain[
      (clamp(Math.floor(y / rs), 0, h / rs - 1) * w) / rs + clamp(Math.floor(x / rs), 0, w / rs - 1)
    ]
  }
  function raster(rain: boolean) {
    const c = document.createElement('canvas')
    c.width = cols
    c.height = rows
    const g = c.getContext('2d')!,
      im = g.createImageData(cols, rows)
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const k = y * cols + x
        const dx = (z[k + (x + 1 < cols ? 1 : 0)] - z[k - (x ? 1 : 0)]) / (20 * step)
        const dy = (z[k + (y + 1 < rows ? cols : 0)] - z[k - (y ? cols : 0)]) / (20 * step)
        const illum = (0.61 + 1.4 * dx + 1.3 * dy) / Math.sqrt(1 + 3.8 * (dx * dx + dy * dy))
        const shade = clamp(0.53 + illum * 0.72, 0.36, 1.5)
        const v = rain ? clamp((ppt(x * step, y * step) - 1200) / 1750, 0, 1) : clamp(z[k] / 10000, 0, 1)
        const edge = clamp(Math.min(x, y, cols - x, rows - y) / 56, 0, 1)
        const tint = rain
          ? [74 - 44 * v, 75 + 63 * v, 71 + 119 * v]
          : [43 + 102 * v, 78 + 57 * v, 73 + 37 * v]
        for (let j = 0; j < 3; j++) im.data[k * 4 + j] = tint[j] * shade
        im.data[k * 4 + 3] = 255 * edge
      }
    g.putImageData(im, 0, 0)
    return c
  }
  const base = raster(false),
    rain = raster(true)
  const outline = new Path2D()
  outline.moveTo(basin[0], basin[1])
  for (let k = 2; k < basin.length; k += 2) outline.lineTo(basin[k], basin[k + 1])
  outline.closePath()
  const outside = new Path2D(outline)
  outside.rect(0, 0, w, h)
  let view = 0,
    mode = 2,
    threshold = 1,
    bg = 0,
    zoom = 1,
    cx = w / 2,
    cy = h / 2
  function box() {
    const W = canvas.clientWidth,
      H = canvas.clientHeight
    const mobile = W < 620
    const unit = Math.min((W - 20) / (w - 2400), (H - (mobile ? 132 : 68)) / (h - 1800)) * zoom
    return { W, H, unit, x: W / 2 - cx * unit, y: H / 2 + (mobile ? -20 : 6) - cy * unit }
  }
  function draw() {
    const { W, H, unit: s, x, y } = box(),
      ratio = clamp(devicePixelRatio, 1.5, 2.5)
    if (!(s > 0)) return
    if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) {
      canvas.width = Math.round(W * ratio)
      canvas.height = Math.round(H * ratio)
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = '#0b1820'
    ctx.fillRect(0, 0, W, H)
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(s, s)
    ctx.drawImage(bg === 1 ? rain : base, 0, 0, w, h)
    ctx.fillStyle = '#0b1820bb'
    ctx.fill(outside, 'evenodd')
    ctx.beginPath()
    for (let i = -50000; i <= 100000; i += 5000) {
      ctx.moveTo(i, -50000)
      ctx.lineTo(i, 100000)
      ctx.moveTo(-50000, i)
      ctx.lineTo(100000, i)
    }
    ctx.strokeStyle = '#c5e3e711'
    ctx.lineWidth = 0.75 / s
    ctx.stroke()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    const layers = data.layers[mode],
      f = layers[threshold]
    function stroke(p: Path2D, color: string, width: number) {
      ctx.lineWidth = width / s
      ctx.strokeStyle = color
      ctx.stroke(p)
    }
    if (bg === 2) {
      const path = new Path2D(),
        edge = layers[0].edge!
      for (let i = 0; i < edge.length; i += 4) {
        path.moveTo(edge[i], edge[i + 1])
        path.lineTo(edge[i + 2], edge[i + 3])
      }
      stroke(path, '#111e28', 4)
      stroke(path, colors.sim, 2.5)
    }
    ctx.setLineDash([4 / s, 4 / s])
    stroke(outline, colors.edge, bg === 2 ? 1.8 : 1)
    ctx.setLineDash([])
    const paint = (lines: number[][], reference: boolean) => {
      const groups = new Map<string, { path: Path2D; color: string; size: number }>()
      lines.forEach((a, i) => {
        const kind = reference
          ? Math.max(0, a[4] - 1)
          : clamp(Math.floor(Math.log2(a[4] / 0.05) * 0.6), 0, 5)
        const error = reference ? f.refError[i] : a[5]
        const matched = error <= data.report.tolerance
        if (view === 3 && !reference && matched) return
        const color =
          view === 3
            ? matched
              ? colors.near
              : reference
                ? colors.far
                : colors.extra
            : reference
              ? colors.ref
              : colors.sim
        const size =
          (view === 3 ? 1.4 : reference ? 1.28 : 1.05) + kind * (view === 0 && reference ? 0.52 : 0.31)
        const id = color + kind
        if (!groups.has(id)) groups.set(id, { path: new Path2D(), color, size })
        const path = groups.get(id)!.path
        path.moveTo(a[0], a[1])
        path.lineTo(a[2], a[3])
      })
      const multiplier = Math.min(1.85, zoom ** 0.3) * (W < 620 ? 0.78 : 1)
      for (const o of groups.values()) stroke(o.path, '#06171f8c', (o.size + 1.4) * multiplier)
      for (const o of groups.values()) stroke(o.path, o.color, o.size * multiplier)
    }
    ctx.globalAlpha = bg === 2 ? 0.44 : 1
    if (view !== 2) paint(data.ref, true)
    if (view !== 1) paint(f.sim, false)
    ctx.globalAlpha = 1
    ctx.restore()
    const X = x + gauge[0] * s,
      Y = y + gauge[1] * s
    ctx.beginPath()
    ctx.arc(X, Y, Math.max(data.report.radius * s, 7), 0, Math.PI * 2)
    ctx.fillStyle = '#f4fff532'
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = '#f4fff5af'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(X, Y, 5.5, 0, Math.PI * 2)
    ctx.fillStyle = '#10222b'
    ctx.fill()
    ctx.lineWidth = 2.8
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    if (X > 0 && X < W && Y >= 0 && Y < H) {
      const mobile = W < 620,
        label = mobile ? '测站' : 'Tidewater 测站',
        lw = mobile ? 45 : 111
      const tx = X > lw + 18 ? X - lw - 12 : X + 12
      ctx.fillStyle = '#0a1823ee'
      ctx.beginPath()
      ctx.roundRect(tx, Y - 13, lw, 26, 5)
      ctx.fill()
      ctx.font = '600 12px "Segoe UI","Microsoft YaHei",sans-serif'
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.fillText(label, tx + lw / 2, Y + 4)
    }
    const km =
      [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].filter((k) => k * 1000 * s < (W < 620 ? 80 : 120)).at(-1) ?? 0.1
    el('scaleValue').textContent = km + ' km'
    el('scaleBar').style.width = km * 1000 * s + 'px'
    el('legend').innerHTML =
      (view === 3
        ? key(colors.near, '参考与模拟相距 ≤ 300 m') +
          key(colors.far, '未覆盖的参考河段') +
          key(colors.extra, '偏离的模拟河段')
        : (view !== 2 ? key(colors.ref, '参考河网 · USGS') : '') +
          (view !== 1 ? key(colors.sim, '模拟河网') : '')) +
      key(colors.edge, '参考流域边界', true) +
      (bg === 2 ? key(colors.sim, '模拟汇水边界 · 50%') : '') +
      (bg === 1
        ? '<span style="height:5px;background:linear-gradient(90deg,#494c47,#1e8abe)"></span>1,200 – 2,950 mm/年'
        : '')
  }
  const pointers = new Map<number, [number, number]>()
  function zoomTo(factor: number, X = canvas.clientWidth / 2, Y = canvas.clientHeight / 2) {
    const before = box(),
      wx = (X - before.x) / before.unit,
      wy = (Y - before.y) / before.unit
    zoom = clamp(zoom * factor, 0.85, 12)
    const b = box()
    cx = clamp(cx + wx - (X - b.x) / b.unit, 0, w)
    cy = clamp(cy + wy - (Y - b.y) / b.unit, 0, h)
    draw()
  }
  el('plus').onclick = () => zoomTo(1.45)
  el('minus').onclick = () => zoomTo(1 / 1.45)
  function reset() {
    cx = w / 2
    cy = h / 2
    zoom = 1
    draw()
  }
  el('fit').onclick = reset
  canvas.ondblclick = (e) => zoomTo(1.6, e.offsetX, e.offsetY)
  canvas.onkeydown = (e) => {
    if (e.key === '+' || e.key === '=') zoomTo(1.3)
    if (e.key === '-') zoomTo(1 / 1.3)
    if (e.key === 'Escape') reset()
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoomTo(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY)
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, [e.offsetX, e.offsetY])
    canvas.style.cursor = 'grabbing'
  }
  canvas.onpointermove = (e) => {
    const px = e.offsetX,
      py = e.offsetY,
      id = e.pointerId
    const b = box(),
      x = (px - b.x) / b.unit,
      y = (py - b.y) / b.unit
    el('coords').textContent =
      x >= 0 && x < w && y >= 0 && y < h
        ? '高程 ' +
          Math.round(z[Math.floor(y / step) * cols + Math.floor(x / step)] / 10) +
          ' m · 降水 ' +
          ppt(x, y) +
          ' mm/年'
        : 'UTM 10N · 48 × 42 km'
    const old = pointers.get(id)
    if (!old) return
    pointers.set(id, [px, py])
    const other = [...pointers.entries()].find(([i]) => i !== id)?.[1]
    if (other) {
      const dist = Math.hypot(old[0] - other[0], old[1] - other[1])
      if (dist > 0)
        zoomTo(Math.hypot(px - other[0], py - other[1]) / dist, (px + other[0]) / 2, (py + other[1]) / 2)
    } else {
      cx = clamp(cx - (px - old[0]) / b.unit, 0, w)
      cy = clamp(cy - (py - old[1]) / b.unit, 0, h)
      draw()
    }
  }
  canvas.onpointercancel = canvas.onpointerup = (e) => {
    pointers.delete(e.pointerId)
    canvas.style.cursor = 'crosshair'
  }
  new ResizeObserver(draw).observe(canvas)
  return (v: number, m: number, k: number, back: number) => {
    view = v
    mode = m
    threshold = k
    bg = back
    draw()
  }
}
