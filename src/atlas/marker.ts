import { type Camera, type Screen, type Tile, projector, meshHit, type MeshView } from './camera.ts'
import { type Frame } from './frame.ts'
import { type Sample, tileElevation, locateFrame } from './probe.ts'
import { EARTH, type Place, place } from '../planet/geo.ts'
import { plan, MAX_LEVEL } from '../nesting/window.ts'
export function marker(
  ctx: CanvasRenderingContext2D,
  c: Camera,
  frame: Frame,
  location: Place,
  probe: Sample,
  tile?: Tile,
  geometry?: MeshView,
) {
  const project = projector(c)
  const transform = (p: Place, sample = locateFrame(frame, c, p)) => {
    const [x, y] = c.uv(p)
    return sample && tile ? project(x, y, tileElevation(tile, sample)) : null
  }
  const center = tile ? transform(location, probe.w) : c.screen(location)
  if (!center) return
  let hidden = false
  if (geometry && 'inv' in center) {
    const hit = meshHit(geometry, center.x, center.y)
    hidden = !!hit && hit.inv > Number(center.inv) + 0.0001
  }
  const { size } = c.scene()
  ctx.save()
  ctx.strokeStyle = 'rgba(6,20,30,.89)'
  ctx.lineWidth = 3
  if (frame.level < MAX_LEVEL && !hidden) {
    const { projection: p, spec: s } = plan({ projection: c.plane, level: frame.level }, location, EARTH)
    const steps = c.mode === 'terrain' ? 6 : 12
    let prev: Screen | null = null
    ctx.beginPath()
    for (let k = 0; k <= steps * 4; k++) {
      const side = Math.floor(k / steps),
        u = k / steps - side
      const x = side === 0 ? u : side === 1 ? 1 : side === 2 ? 1 - u : 0
      const y = side === 1 ? u : side === 2 ? 1 : side === 3 ? 1 - u : 0
      const pt = place(p.fromXY(x * s.width, y * s.height))
      const q = tile ? transform(pt) : c.screen(pt)
      if (q) {
        if (!prev || Math.abs(prev.x - q.x) > size * 0.5) ctx.moveTo(q.x, q.y)
        else ctx.lineTo(q.x, q.y)
      }
      prev = q
    }
    ctx.setLineDash([4, 3])
    ctx.stroke()
    ctx.strokeStyle = '#f1ffeb'
    ctx.lineWidth = 1.25
    ctx.stroke()
    ctx.setLineDash([])
  }
  const { x, y } = center
  if (hidden) {
    ctx.setLineDash([3.5, 2.5])
    ctx.globalAlpha = 0.76
  }
  ctx.beginPath()
  ctx.arc(x, y, 7, 0, Math.PI * 2)
  ctx.lineWidth = 4.3
  ctx.strokeStyle = '#071b24cc'
  ctx.stroke()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#f8fffc'
  ctx.stroke()
  ctx.fillStyle = '#1e655dc7'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, y, 2.6, 0, 2 * Math.PI)
  ctx.fillStyle = '#8effd8'
  ctx.fill()
  ctx.restore()
}
