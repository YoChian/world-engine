import type { Screen } from './camera.ts'

type Input = {
  drag: (dx: number, dy: number, pan: boolean) => void
  zoom: (factor: number, point?: Screen) => void
  tap: (pos: Screen) => void
  hover: (pos?: Screen) => void
  reset: () => void
}
const distance = (p: Screen, q: Screen) => Math.hypot(p.x - q.x, p.y - q.y)
export function controls(el: HTMLCanvasElement, input: Input) {
  const pos = (e: MouseEvent) => {
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const fingers = new Map<number, Screen>()
  let origin: Screen = { x: 0, y: 0 },
    moved = false
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId)
    const v = pos(e)
    if (!fingers.size) {
      origin = v
      moved = false
    } else moved = true
    fingers.set(e.pointerId, v)
    el.classList.add('dragging')
  })
  el.addEventListener('pointermove', (e) => {
    const p = pos(e),
      old = fingers.get(e.pointerId)
    if (!old) {
      if (e.pointerType === 'mouse') input.hover(p)
      return
    }
    if (fingers.size === 2) {
      const b = [...fingers].find(([id]) => id !== e.pointerId)![1]
      const from = distance(old, b),
        to = distance(p, b)
      if (from > 5 && to > 5) input.zoom(to / from, { x: (b.x + p.x) * 0.5, y: (b.y + p.y) * 0.5 })
    } else if (fingers.size === 1) {
      if (distance(p, origin) > 4) moved = true
      if (moved) input.drag(p.x - old.x, p.y - old.y, e.shiftKey || e.buttons === 2 || e.buttons === 4)
    }
    fingers.set(e.pointerId, p)
  })
  const release = (e: PointerEvent) => {
    const held = fingers.delete(e.pointerId)
    if (!fingers.size) el.classList.remove('dragging')
    if (e.type === 'pointerup' && held && !moved && e.button === 0) input.tap(pos(e))
  }
  for (const k of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    el.addEventListener(k, release)
  el.onpointerleave = () => input.hover()
  el.oncontextmenu = (e) => e.preventDefault()
  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const amount = e.deltaY * (e.deltaMode === 0 ? 1 : e.deltaMode === 1 ? 15 : 240)
      input.zoom(
        Math.exp(-Math.sign(amount) * Math.min(0.38, Math.abs(amount) * (e.ctrlKey ? 0.009 : 0.0019))),
        pos(e),
      )
    },
    { passive: false },
  )
  el.addEventListener('keydown', (e) => {
    const d = e.shiftKey ? 64 : 24
    switch (e.key) {
      case 'ArrowUp':
        input.drag(0, d, e.shiftKey)
        break
      case 'ArrowDown':
        input.drag(0, -d, e.shiftKey)
        break
      case 'ArrowLeft':
        input.drag(d, 0, e.shiftKey)
        break
      case 'ArrowRight':
        input.drag(-d, 0, e.shiftKey)
        break
      case 'Home':
      case '0':
        input.reset()
        break
      case 'Enter': {
        const r = el.getBoundingClientRect()
        input.tap({ x: r.width / 2, y: r.height / 2 })
        break
      }
      case '+':
      case '=':
        input.zoom(1.25)
        break
      case '-':
        input.zoom(0.8)
        break
      default:
        return
    }
    e.preventDefault()
  })
}
