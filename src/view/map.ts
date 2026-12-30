import type { Frame } from '../protocol.ts'
import { YEAR, SEA, legends, riverThreshold } from './layers.ts'

const get = (id: string) => document.getElementById(id)!
const context = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!
const makeCanvas = () => document.createElement('canvas')
function share(w: number) {
  if (w > 0 && w < 0.001) return '&lt;0.1%'
  if (w > 0.999 && w < 1) return '&gt;99.9%'
  return (w * 100).toFixed(1) + '%'
}
export class MapView {
  canvas = get('map') as HTMLCanvasElement
  ctx = context(this.canvas)
  base = makeCanvas()
  rivers = makeCanvas()
  private wire?: HTMLCanvasElement
  terrain?: NonNullable<Frame['geometry']>
  frame?: Frame
  centerX = 0.5
  centerY = 0.5
  zoom = 1
  pin = -1
  showRivers = true
  showMesh = false
  pointers = new Map<number, { x: number; y: number }>()
  private moved = false
  private dragStart = [0, 0]

  constructor() {
    const c = this.canvas
    new ResizeObserver(() => this.draw()).observe(c)
    get('plus').onclick = () => this.zoomBy(1.4)
    get('minus').onclick = () => this.zoomBy(1 / 1.4)
    get('fit').onclick = () => this.fit()
    get('river').onclick = () => {
      this.showRivers = !this.showRivers
      get('river').setAttribute('aria-pressed', String(this.showRivers))
      this.draw()
    }
    get('mesh').onclick = () => {
      this.showMesh = !this.showMesh
      get('mesh').setAttribute('aria-pressed', String(this.showMesh))
      this.draw()
    }
    get('unpin').onclick = () => {
      this.pin = -1
      this.draw()
    }
    c.onwheel = (e) => {
      e.preventDefault()
      this.zoomBy(Math.exp(-0.0015 * e.deltaY), e.offsetX, e.offsetY)
    }
    c.onkeydown = (e) => {
      if (e.key === '+' || e.key === '=') this.zoomBy(1.2)
      if (e.key === '-') this.zoomBy(0.83)
      if (e.key === 'Escape') {
        this.pin = -1
        this.draw()
      }
    }
    c.onpointerdown = (e) => {
      c.setPointerCapture(e.pointerId)
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY })
      this.moved = this.pointers.size > 1
      this.dragStart = [e.offsetX, e.offsetY]
      c.style.cursor = 'grabbing'
    }
    c.onpointermove = (e) => {
      const last = this.pointers.get(e.pointerId)
      const { x, y, w, h } = this.box()
      if (!last) {
        const i = this.nearest((e.offsetX - x) / w, (e.offsetY - y) / h)
        get('readout').textContent =
          i >= 0 && this.frame
            ? '高程 ' + Math.round(this.frame.z[i]) + ' m   ·   点击查看详情'
            : '点选地图查看网格'
        return
      }
      const dx = e.offsetX - last.x,
        dy = e.offsetY - last.y
      if (Math.hypot(e.offsetX - this.dragStart[0], e.offsetY - this.dragStart[1]) > 3) this.moved = true
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)?.[1]
      if (other) {
        const d = Math.hypot(last.x - other.x, last.y - other.y)
        if (d > 0)
          this.zoomBy(
            Math.hypot(e.offsetX - other.x, e.offsetY - other.y) / d,
            (other.x + e.offsetX) / 2,
            (other.y + e.offsetY) / 2,
          )
      } else if (this.moved) {
        this.centerX -= dx / w
        this.centerY -= dy / h
        this.draw()
      }
      last.x = e.offsetX
      last.y = e.offsetY
    }
    c.onpointerleave = () => (get('readout').textContent = '点选地图查看网格')
    c.onpointerup = (e) => {
      this.pointers.delete(e.pointerId)
      c.style.cursor = 'crosshair'
      if (!this.moved) {
        const { x, y, w, h } = this.box()
        this.pin = this.nearest((e.offsetX - x) / w, (e.offsetY - y) / h)
        this.draw()
      }
    }
    c.onpointercancel = (e) => {
      this.pointers.delete(e.pointerId)
      c.style.cursor = 'crosshair'
    }
  }
  fit() {
    this.zoom = 1
    this.centerX = this.centerY = 0.5
    this.draw()
  }
  box() {
    const { clientWidth: W, clientHeight: H } = this.canvas
    const w = Math.min(W, (H * 4) / 3) * this.zoom * 1.035,
      h = w * 0.75
    return { w, h, x: W * 0.5 - this.centerX * w, y: H * 0.5 - this.centerY * h }
  }
  zoomBy(factor: number, px = this.canvas.clientWidth * 0.5, py = this.canvas.clientHeight * 0.5) {
    const { x, y, w, h } = this.box()
    const beforeX = (px - x) / w,
      beforeY = (py - y) / h
    this.zoom = Math.min(12, Math.max(0.8, this.zoom * factor))
    const after = this.box()
    this.centerX += beforeX - (px - after.x) / after.w
    this.centerY += beforeY - (py - after.y) / after.h
    this.draw()
  }
  nearest(u: number, v: number) {
    if (!this.terrain || u < 0 || u > 1 || v < 0 || v > 1) return -1
    const { xy, w, h } = this.terrain
    let best = Infinity,
      index = -1
    const x = u * w,
      y = v * h
    for (let i = 0; i < xy.length; i += 2) {
      const d = (xy[i] - x) ** 2 + (xy[i + 1] - y) ** 2
      if (d < best) {
        best = d
        index = i >> 1
      }
    }
    return index
  }
  set(f: Frame) {
    if (f.geometry) {
      this.terrain = f.geometry
      this.wire = undefined
      this.pin = -1
      this.base.width = this.rivers.width = f.width
      this.base.height = this.rivers.height = f.height
    }
    this.frame = f
    context(this.base).putImageData(new ImageData(f.pixels, f.width, f.height), 0, 0)
    this.paintRivers()
    const l = legends[f.layer]
    get('legend').querySelector('strong')!.textContent = l.unit
    get('legendAux').textContent = '上限 ' + l.max
    get('legendRamp').style.background = 'linear-gradient(90deg,' + l.colors.join(',') + ')'
    get('legend').querySelector('.ticks')!.innerHTML = [0, 1, 2, 3, 4]
      .map((n) => '<span>' + (l.max * n) / 4 + '</span>')
      .join('')
    this.draw()
  }
  paintRivers() {
    const f = this.frame!,
      { xy, w, offsets, neighbors } = this.terrain!,
      ctx = context(this.rivers),
      scale = f.width / w
    ctx.clearRect(0, 0, f.width, f.height)
    const water = f.layer === 'water'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const paths = Array.from({ length: 9 }, () => new Path2D())
    const cutoff = water ? 0.05 : riverThreshold
    for (let i = 0; i < f.receiver.length; i++) {
      const q = f.discharge[i] / YEAR
      if (q < cutoff * 0.5) continue
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = neighbors[e],
          relative = (q * f.weights[e]) / cutoff
        if (relative < 0.5) continue
        const bin =
          relative < 1
            ? Math.floor(6 * (relative - 0.5))
            : 3 + Math.min(5, Math.floor(Math.log2(relative)))
        const p = paths[bin]
        // Terminate a reach at sea level on the final edge.
        const t = f.ocean[j] && f.z[i] > 0 ? f.z[i] / (f.z[i] - f.z[j]) : 1
        p.moveTo(xy[2 * i] * scale, xy[2 * i + 1] * scale)
        p.lineTo(
          (xy[2 * i] + t * (xy[2 * j] - xy[2 * i])) * scale,
          (xy[2 * i + 1] + t * (xy[2 * j + 1] - xy[2 * i + 1])) * scale,
        )
      }
    }
    for (let pass = 0; pass < 2; pass++)
      paths.forEach((p, k) => {
        ctx.strokeStyle = pass ? (water ? '#99f6ff' : '#77d6ee') : '#155477'
        ctx.lineWidth = 0.88 + Math.max(0, k - 3) * 0.42 + (pass ? 0 : 0.95)
        ctx.globalAlpha =
          Math.min(1, (water ? 0.72 : 0.55) + Math.max(0, k - 3) * 0.08) * Math.min(1, (k + 1) / 4)
        ctx.stroke(p)
      })
  }
  // Rasterize once per mesh. Large intersecting canvas paths can stall software renderers.
  private meshOverlay() {
    if (this.wire) return this.wire
    const canvas = makeCanvas()
    const { xy, w, triangles } = this.terrain!
    canvas.width = this.base.width
    canvas.height = this.base.height
    const ctx = context(canvas),
      scale = canvas.width / w
    ctx.strokeStyle = '#d6fffc'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let k = 0; k < triangles.length; k++) {
      const a = triangles[k],
        b = triangles[k % 3 === 2 ? k - 2 : k + 1]
      if (a < b) {
        ctx.moveTo(xy[a * 2] * scale, xy[a * 2 + 1] * scale)
        ctx.lineTo(xy[b * 2] * scale, xy[b * 2 + 1] * scale)
      }
      if ((k & 511) === 511) {
        ctx.stroke()
        ctx.beginPath()
      }
    }
    ctx.stroke()
    this.wire = canvas
    return canvas
  }
  draw() {
    const c = this.canvas,
      ctx = this.ctx,
      W = c.clientWidth,
      H = c.clientHeight
    const f = this.frame,
      geo = this.terrain
    if (!f || !geo || !W || !H) return
    const ratio = Math.min(2, devicePixelRatio || 1)
    if (c.width !== Math.round(W * ratio) || c.height !== Math.round(H * ratio)) {
      c.width = Math.round(W * ratio)
      c.height = Math.round(H * ratio)
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.fillStyle = SEA
    ctx.fillRect(0, 0, W, H)
    this.centerX = Math.min(1, Math.max(0, this.centerX))
    this.centerY = Math.min(1, Math.max(0, this.centerY))
    const { x, y, w, h } = this.box(),
      s = w / geo.w
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.base, x, y, w, h)
    if (this.showRivers) ctx.drawImage(this.rivers, x, y, w, h)
    const { xy } = geo
    const X = (i: number) => x + xy[i * 2] * s,
      Y = (i: number) => y + xy[i * 2 + 1] * s
    if (this.showMesh) {
      ctx.globalAlpha = 0.48
      ctx.drawImage(this.meshOverlay(), x, y, w, h)
      ctx.globalAlpha = 1
    }
    const inspector = get('inspect')
    inspector.hidden = this.pin < 0
    if (this.pin >= 0) {
      const i = this.pin
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(X(i), Y(i))
      for (let j = f.receiver[i]; j !== -1; j = f.receiver[j]) ctx.lineTo(X(j), Y(j))
      ctx.strokeStyle = '#042437a8'
      ctx.lineWidth = 5
      ctx.stroke()
      ctx.strokeStyle = '#ffe5a0'
      ctx.lineWidth = 2.5
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(X(i), Y(i), 6, 0, Math.PI * 2)
      ctx.fillStyle = '#10303d'
      ctx.fill()
      ctx.strokeStyle = '#fff1a2'
      ctx.stroke()
      inspector.querySelector('b')!.textContent = '网格 #' + i + (f.ocean[i] ? ' · 海域' : '')
      const branches: number[] = []
      for (let e = geo.offsets[i]; e < geo.offsets[i + 1]; e++) {
        if (f.weights[e] > 0) branches.push(e)
      }
      branches.sort((a, b) => f.weights[b] - f.weights[a] || geo.neighbors[a] - geo.neighbors[b])
      const rows = [
        ['高程', f.z[i].toFixed(1) + ' m'],
        ['降水', f.rainfall[i].toFixed(0) + ' mm/yr'],
        ['相对抗蚀性', f.resistance[i].toFixed(2)],
        ['径流量', (f.discharge[i] / YEAR).toFixed(3) + ' m³/s'],
        ['基岩侵蚀', f.eroded[i].toFixed(2) + ' m'],
        ['沉积厚度', f.sediment[i].toFixed(2) + ' m'],
        [
          '主流向',
          f.receiver[i] < 0 ? '出口' : '#' + f.receiver[i] + ' · ' + share(f.weights[branches[0]]),
        ],
      ]
      if (branches.length > 1)
        rows.push(['次流向', '#' + geo.neighbors[branches[1]] + ' · ' + share(f.weights[branches[1]])])
      if (branches.length > 2)
        rows.push([
          '其余 ' + (branches.length - 2) + ' 支',
          share(branches.slice(2).reduce((total, e) => total + f.weights[e], 0)),
        ])
      if (f.aggradation && f.aggradation[i] >= 0)
        rows.push(['河床淤高', f.aggradation[i].toFixed(2) + ' m'])
      inspector.querySelector('dl')!.innerHTML = rows
        .map(([name, v]) => '<dt>' + name + '</dt><dd>' + v + '</dd>')
        .join('')
    }
    const km = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].filter((t) => t * s * 1000 <= 110).at(-1) ?? 0.1
    get('scaleText').textContent = km + ' km'
    get('scaleLine').style.width = km * s * 1000 + 'px'
  }
  png() {
    const c = makeCanvas()
    c.width = this.base.width
    c.height = this.base.height
    const ctx = context(c)
    ctx.drawImage(this.base, 0, 0)
    if (this.showRivers) ctx.drawImage(this.rivers, 0, 0)
    return c.toDataURL('image/png')
  }
}
