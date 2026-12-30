import { type Place, clamp, wrap } from '../planet/geo.ts'
import type { Frame } from './frame.ts'
import { controls } from './events.ts'
import { Hardware } from './gpu.ts'
import { Software } from './software.ts'
import { space } from './background.ts'
import { marker } from './marker.ts'
import { compose, initialOverlays } from './overlays.ts'
import { changes, type Difference, type Reference } from './difference.ts'
import { readSite, type Sample, tileElevation } from './probe.ts'
import {
  Camera,
  type Screen,
  type Mode,
  buildTile,
  initialVertical,
  projectedMesh,
  projector,
  type Tile,
  type MeshView,
} from './camera.ts'

export class View {
  camera = new Camera()
  frame?: Frame
  reference?: Reference
  difference?: Difference
  tile?: Tile
  selected?: Place
  probe?: Sample
  overlays = { ...initialOverlays }
  water = true
  showMarker = true
  private gpu?: Hardware
  private software = new Software()
  private surface?: HTMLCanvasElement
  private backdrop: HTMLCanvasElement
  private picture: HTMLCanvasElement
  private gpuCanvas: HTMLCanvasElement
  private hud: HTMLCanvasElement
  private bounds: HTMLElement
  private geometry?: MeshView
  private pending = 0
  private backdropKey = ''
  private lastHover = 0
  private hw = false
  private ratio = 1
  onMove = () => {}
  onPick = () => {}
  onHover = (_site?: Place) => {}
  constructor(host: HTMLElement) {
    const get = (name: string) => host.querySelector<HTMLCanvasElement>('#' + name)!
    this.backdrop = get('sky')
    this.picture = get('picture')
    this.gpuCanvas = get('webgl')
    this.hud = get('hud')
    this.bounds = host.querySelector<HTMLElement>('#bounds')!
    try {
      const context = this.gpuCanvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: false,
        antialias: true,
        preserveDrawingBuffer: true,
      })
      if (context) this.gpu = new Hardware(context)
    } catch (e) {
      console.warn('切换到软件绘制', e)
    }
    this.gpuCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.gpu = undefined
      this.draw()
    })
    this.gpuCanvas.addEventListener('webglcontextrestored', () => {
      const gl = this.gpuCanvas.getContext('webgl2')
      if (gl)
        try {
          this.gpu = new Hardware(gl)
        } catch {
          this.gpu = undefined
        }
      this.draw()
    })
    const resize = new ResizeObserver(() => this.resize())
    resize.observe(this.bounds)
    resize.observe(host)
    window.addEventListener('resize', () => this.resize())
    this.resize()
    controls(this.hud, {
      drag: (dx, dy, pan) => {
        if (!this.frame) return
        if (pan && this.camera.mode === 'terrain') this.camera.pan(dx, dy)
        else this.camera.move(dx, dy)
        this.request()
      },
      tap: (pos) => {
        const site = this.pick(pos)
        if (site) this.select(site)
      },
      hover: (pos) => {
        if (!pos) {
          this.onHover()
          return
        }
        if (performance.now() - this.lastHover < 52) return
        this.lastHover = performance.now()
        this.onHover(this.pick(pos) ?? undefined)
      },
      reset: () => this.reset(),
      zoom: (factor, at) => this.zoom(factor, at),
    })
  }
  get renderer() {
    return this.camera.mode === 'flat' ? 'Canvas' : this.hw ? 'WebGL 2' : 'CPU'
  }
  private resize() {
    const d = this.hud.getBoundingClientRect(),
      b = this.bounds.getBoundingClientRect()
    this.camera.box = {
      x: b.left - d.left,
      y: b.top - d.top,
      width: Math.max(10, b.width),
      height: Math.max(10, b.height),
    }
    const max = Math.sqrt(5300000 / Math.max(1, d.width * d.height))
    const ratio = (this.ratio = Math.min(2, devicePixelRatio || 1, max))
    for (const canvas of [this.backdrop, this.gpuCanvas, this.picture, this.hud]) {
      const w = Math.max(1, Math.round(d.width * ratio)),
        h = Math.max(1, Math.round(d.height * ratio))
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
    }
    this.backdropKey = ''
    this.request()
  }
  private pick(pos: Screen) {
    if (!this.frame) return null
    return this.camera.pick(pos, this.geometry)
  }
  select(site: Place, center = false) {
    if (!this.frame) return
    const p = readSite(this.frame, this.camera, site)
    if (!p) throw Error('目标位置超出当前地形范围')
    this.selected = site
    this.probe = p
    this.showMarker = true
    if (center) {
      const c = this.camera
      if (c.mode === 'terrain') {
        c.panX = c.panY = 0
        const uv = c.uv(site)
        if (this.geometry && this.tile) {
          const { x, y } = projector(c)(uv[0], uv[1], tileElevation(this.tile, p.w))
          const scene = c.scene()
          c.pan(scene.cx - x, scene.cy - y)
        }
      } else if (c.mode === 'globe' || c.zoom > 1.05) c.focus(site)
      else c.panX = c.panY = 0
    }
    this.draw()
    this.onPick()
  }
  zoom(factor: number, around?: Screen) {
    if (!this.frame) return
    this.camera.changeZoom(factor, around)
    this.request()
  }
  private request() {
    if (!this.pending)
      this.pending = requestAnimationFrame(() => {
        this.pending = 0
        this.draw()
      })
  }
  reset() {
    const c = this.camera
    c.reset()
    if (c.mode === 'globe' && this.selected) c.center = { ...this.selected }
    if (this.tile) c.vertical = initialVertical(this.tile)
    this.draw()
  }
  private prepareTile(preset = false) {
    if (this.frame && this.camera.mode === 'terrain') {
      this.tile = buildTile(this.frame, this.water)
      this.camera.vertical = preset
        ? initialVertical(this.tile)
        : clamp(this.camera.vertical, 1, this.tile.limit)
    } else this.tile = undefined
  }
  switchMode(mode: Mode) {
    if (!this.frame) return
    const c = this.camera
    if (
      mode === c.mode ||
      (!this.frame.level && mode === 'terrain') ||
      (this.frame.level && mode === 'globe')
    )
      return
    c.mode = mode
    this.prepareTile(true)
    this.recompose()
    this.reset()
  }
  seaSurface(enabled: boolean) {
    this.water = enabled
    this.prepareTile(true)
    this.redraw()
  }
  show(frame: Frame, reset: boolean, selection?: Place) {
    const c = this.camera
    // The mesh is fixed along the local timeline. A different window,
    // parent time or recipe gets new site identities on successful entry.
    if (reset) this.reference = undefined
    this.difference =
      this.reference && this.reference.epoch.step !== frame.epoch.step
        ? changes(frame, this.reference)
        : undefined
    this.frame = frame
    c.configure(frame, reset)
    this.prepareTile(reset)
    this.recompose()
    this.selected =
      selection ??
      (!reset ? this.selected : undefined) ??
      (frame.level ? c.at(0.5, 0.5) : frame.sites.peak)
    this.probe = readSite(frame, c, this.selected) ?? undefined
    if (!this.probe) {
      this.selected = c.at(0.5, 0.5)
      this.probe = readSite(frame, c, this.selected) ?? undefined
    }
    if (reset) {
      if (c.mode === 'globe')
        c.center = { lon: wrap(this.selected.lon + 6), lat: clamp(this.selected.lat + 6, -68, 68) }
      this.showMarker = true
    }
    this.draw()
    this.onPick()
  }
  private recompose() {
    const exposed = this.camera.mode === 'terrain' && !this.water
    if (this.frame)
      this.surface = compose(
        this.frame,
        exposed ? { ...this.overlays, surface: false } : this.overlays,
        undefined,
        undefined,
        this.difference,
      )
  }
  toggleComparison() {
    const f = this.frame!
    this.reference = this.reference ? undefined : { recipe: f.recipe, epoch: f.epoch }
    this.difference = undefined
    this.redraw()
  }
  redraw() {
    if (!this.frame) return
    this.recompose()
    this.draw()
  }
  private base() {
    const { mode } = this.camera
    const { size, cx, cy } = this.camera.scene()
    const key = [mode, size, cx, cy].join('/')
    if (this.backdropKey === key) return
    this.backdropKey = key
    space(this.backdrop, this.camera, this.ratio)
  }
  draw() {
    this.base()
    const f = this.frame,
      surface = this.surface
    if (!f || !surface) return
    const c = this.camera,
      r = this.ratio
    const light = f.layer === 'natural' ? 1 : 0.31
    this.geometry = this.tile ? projectedMesh(c, this.tile, f.triangles) : undefined
    this.hw = c.mode !== 'flat' && !!this.gpu
    if (this.hw) {
      try {
        this.gpu!.draw(c, surface, r, this.tile, f.triangles, light)
      } catch (e) {
        console.warn('切换到软件绘制', e)
        this.gpu = undefined
        this.hw = false
      }
    }
    this.gpuCanvas.hidden = !this.hw
    this.picture.hidden = this.hw
    if (!this.hw) {
      const ctx = this.picture.getContext('2d')!
      if (c.mode === 'flat') {
        const { cx, cy, size, aspect } = c.scene()
        ctx.setTransform(r, 0, 0, r, 0, 0)
        ctx.clearRect(0, 0, ctx.canvas.width / r, ctx.canvas.height / r)
        const x = cx - size * 0.5,
          y = cy - (size * 0.5) / aspect
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(surface, x, y, size, size / aspect)
        ctx.strokeStyle = '#b5dfec45'
        ctx.lineWidth = 1
        ctx.strokeRect(x, y, size, size / aspect)
      } else this.software.paint(ctx, c, surface, r, light, this.geometry)
    }
    const hud = this.hud.getContext('2d')!
    hud.setTransform(r, 0, 0, r, 0, 0)
    hud.clearRect(0, 0, hud.canvas.width / r, hud.canvas.height / r)
    if (this.showMarker && this.probe && this.selected)
      marker(hud, c, f, this.selected, this.probe, this.tile, this.geometry)
    this.onMove()
  }
  capture() {
    const result = document.createElement('canvas')
    result.width = this.hud.width
    result.height = this.hud.height
    const ctx = result.getContext('2d')!
    ctx.drawImage(this.backdrop, 0, 0)
    ctx.drawImage(this.hw ? this.gpuCanvas : this.picture, 0, 0)
    return result
  }
}
