import * as portable from '../planet/math.ts'
import { makeMesh, relaxMesh } from '../engine/mesh.ts'
import { refineNear } from '../engine/refine.ts'
import { type Anchor, type Reach, sketch } from './transfer.ts'
import type { WindowPlan } from './window.ts'
import type { InletSample } from './inlets.ts'

/** Preserve exact perimeter geometry, including corners. Crossings and major
 * junctions have priority over routine sampling. Only the perimeter is pinned
 * to a straight line, interior sites are irregular with metric Voronoi areas. */
export function patchMesh(
  win: WindowPlan,
  seed: number,
  n: number,
  reaches: Reach[],
  corridors: Reach[] = [],
  sea: InletSample[] = [],
) {
  const { width, height } = win.spec
  const spacing = Math.sqrt((width * height) / n)
  const guides = sketch(reaches, width, height, spacing, seed)
  const nx = Math.ceil(width / spacing),
    ny = Math.ceil(height / spacing)
  const xy: number[] = [],
    bins = new Map<number, number[]>()
  const mark = (x: number, y: number, tolerance: number) => {
    const xi = Math.floor(x / spacing),
      yi = Math.floor(y / spacing),
      key = xi + (nx + 3) * yi
    for (let j = yi - 1; j <= yi + 1; j++)
      for (let i = xi - 1; i <= xi + 1; i++) {
        const points = bins.get(i + (nx + 3) * j)
        if (!points) continue
        for (const k of points)
          if ((x - xy[2 * k]) ** 2 + (y - xy[2 * k + 1]) ** 2 < (tolerance * spacing) ** 2) return k
      }
    const index = xy.length / 2
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key)!.push(index)
    xy.push(x, y)
    return index
  }
  for (const x of [0, width]) for (const y of [0, height]) mark(x, y, 0.1)
  const pin = (p: Anchor, threshold: number) => {
    const snap = (x: number, max: number) => (x < 1e-5 ? 0 : x > max - 1e-5 ? max : x)
    const x = snap(p.x, width),
      y = snap(p.y, height)
    const margin = Math.min(x, y, width - x, height - y)
    // Near misses must stay distinct from perimeter outlets, even when the
    // parent vertex is only a few metres inside a kilometre-scale cell.
    p.site = mark(x, y, margin > 0 ? Math.min(threshold, (0.45 * margin) / spacing) : threshold)
  }
  for (const r of reaches)
    if (r.trunk) {
      if (r.incoming) pin(r.a, 0.006)
      if (r.outgoing) pin(r.b, 0.006)
    }
  for (const r of reaches) {
    if (r.incoming && r.a.site < 0) pin(r.a, 0.25)
    if (r.outgoing && r.b.site < 0) pin(r.b, 0.25)
  }
  const preRim = xy.length
  for (const p of sea) if (p.rim) mark(p.x, p.y, 0.008)
  const addedRim = xy.length - preRim
  for (let i = 1; i < nx; i++) for (const y of [0, height]) mark((i * width) / nx, y, 0.55)
  for (let i = 1; i < ny; i++) for (const x of [0, width]) mark(x, (i * height) / ny, 0.55)
  const perimeter = xy.length / 2
  for (const r of reaches)
    if (r.trunk) {
      if (r.a.site < 0) pin(r.a, 0.016)
      if (r.b.site < 0) pin(r.b, 0.016)
    }
  for (const r of reaches)
    if (r.collapsedMouth) {
      if (r.a.site < 0) pin(r.a, 0.016)
      r.b.site = r.a.site
    }
  const preSea = xy.length
  for (const p of sea) if (!p.rim) mark(p.x, p.y, 0.08)
  const inserted = (xy.length - preSea + addedRim) / 2
  // On retry only, preserve a continuous lane of sea soundings through
  // the A* valley solve. Pinning coordinates alone still lets a bend
  // of another river occupy and raise every vertex across the inlet.
  const inletBegin = preSea / 2,
    inletEnd = xy.length / 2
  // Give consecutive branches distinct approaches at a crowded junction or inlet.
  for (const r of reaches)
    if (r.trunk) {
      const dx = r.b.x - r.a.x,
        dy = r.b.y - r.a.y
      const t = Math.min(0.3, (0.48 * spacing) / portable.hypot(dx, dy))
      for (const u of [t, 1 - t]) {
        const x = r.a.x + u * dx,
          y = r.a.y + u * dy
        if (Math.min(x, y, width - x, height - y) > 0.02 * spacing) mark(x, y, 0.115)
      }
    }
  // Retry a crowded junction with a locally denser corridor. This is confined
  // to topological conflicts found on the first pass; no observed data are used.
  for (const r of corridors) {
    const dx = r.b.x - r.a.x,
      dy = r.b.y - r.a.y,
      len = portable.hypot(dx, dy)
    const count = Math.max(2, Math.ceil(len / (0.25 * spacing)))
    for (let i = 1; i < count; i++)
      for (const lane of [-1, 0, 1]) {
        const t = i / count,
          bend = lane * Math.min(0.26 * spacing, len * 0.12)
        const x = r.a.x + t * dx - (bend * dy) / len,
          y = r.a.y + t * dy + (bend * dx) / len
        if (Math.min(x, y, width - x, height - y) > spacing * 0.01) mark(x, y, 0.09)
      }
  }
  const target = Math.max(256, n - Math.ceil(perimeter * 0.36))
  const base = makeMesh(seed, guides.length ? Math.floor(0.75 * target) : target, width, height)
  const interior = guides.length
    ? refineNear(base, guides, seed, 0.38 * spacing, 2 * spacing, 6 * spacing, target)
    : base
  for (let i = 0; i < interior.n; i++) {
    const x = interior.xy[2 * i],
      y = interior.xy[2 * i + 1]
    if (Math.min(x, y, width - x, height - y) > 0.34 * spacing) mark(x, y, 0.2)
  }
  const m = relaxMesh(Float64Array.from(xy), width, height, 0, portable.hypot)
  const rim = new Uint8Array(m.n)
  rim.fill(1, 0, perimeter)
  m.boundary.set(rim)
  const inlets = sea.length ? new Uint8Array(m.n).fill(1, inletBegin, inletEnd) : undefined
  return { m, rim, spacing, perimeter, inserted, inlets }
}
