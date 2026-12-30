import * as portable from './math.ts'
import { type Vec, clamp, cross, dot, minus, norm, plus, scale, unit, vec } from './geo.ts'
import { type Plate, type Crust, relative } from './plates.ts'
import type { Sphere } from './sphere.ts'

export type MarginType = 'collision' | 'subduction' | 'ridge' | 'rift' | 'transform' | 'stable'
export interface Contact {
  /** Endpoints straddling the boundary. Always ordered by plate id. */
  i: number
  j: number
  a: number
  b: number
  /** Width of Voronoi interface, km. */
  width: number
  point: Vec
  normal: Vec
  /** Positive towards each other, mm/yr. */
  convergence: number
  shear: number
  kind: MarginType
  /** Descending plate id, -1 if neither. */
  lower: number
}

export function classify(convergence: number, shear: number, ca: number, cb: number): MarginType {
  if (Math.abs(convergence) + Math.abs(shear) < 0.01) return 'stable'
  if (Math.abs(convergence) < 0.36 * Math.abs(shear)) return 'transform'
  if (convergence < 0) return Math.max(ca, cb) > 0.46 ? 'rift' : 'ridge'
  return Math.min(ca, cb) > 0.53 ? 'collision' : 'subduction'
}

/** Estimate the regional interface normal by averaging the local normals of consecutive
 * pieces of the SAME plate boundary, weighted by Voronoi side length. This reduces
 * mesh-scale switches between shear and convergence along an oblique boundary. */
export function contacts(m: Sphere, g: Crust, ps: Plate[]) {
  const list: Contact[] = [],
    at = new Map<number, number[]>()
  const add = (i: number, k: number) => {
    let indices = at.get(i)
    if (!indices) {
      indices = []
      at.set(i, indices)
    }
    indices.push(k)
  }
  for (let i = 0; i < m.n; i++) {
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e],
        a = g.owner[i],
        b = g.owner[j]
      if (a >= b) continue
      const p = vec(m.xyz, i),
        q = vec(m.xyz, j)
      add(i, list.length)
      add(j, list.length)
      list.push({
        i,
        j,
        a,
        b,
        width: m.dual[e] / 1000,
        point: unit(plus(p, q)),
        normal: unit(minus(q, p)),
        convergence: 0,
        shear: 0,
        kind: 'stable',
        lower: -1,
      })
    }
  }
  for (let round = 0; round < 2; round++) {
    const averaged: Vec[] = []
    for (const c of list) {
      const v: Vec = [0, 0, 0]
      for (const i of [c.i, c.j]) {
        for (const k of at.get(i)!) {
          const d = list[k]
          if (d.a !== c.a || d.b !== c.b || dot(d.normal, c.normal) < -0.16) continue
          for (let t = 0; t < 3; t++) v[t] += d.normal[t] * d.width
        }
      }
      const tangent = cross(c.point, v)
      averaged.push(norm(tangent) > 1e-10 ? unit(cross(tangent, c.point)) : c.normal)
    }
    for (let k = 0; k < list.length; k++) list[k].normal = averaged[k]
  }
  for (const c of list) {
    const { convergence, shear } = relative(ps[c.a], ps[c.b], c.point, c.normal)
    c.convergence = convergence
    c.shear = shear
    const ca = g.continental[c.i],
      cb = g.continental[c.j]
    c.kind = classify(convergence, shear, ca, cb)
    if (c.kind === 'subduction') {
      // Dense, cold ocean lithosphere under-rides young ocean floor or continent.
      const buoyant = (i: number) => g.continental[i] * 350 - g.age[i]
      c.lower = buoyant(c.i) < buoyant(c.j) ? c.a : c.b
    }
  }
  return list
}

export function forces(n: number) {
  const values = () => new Float64Array(n)
  return {
    compression: values(),
    tension: values(),
    shear: values(),
    arc: values(),
    flexure: values(),
    ridge: values(),
    uplift: values(),
    limit: values(),
  }
}
export type Forces = ReturnType<typeof forces>

/** Integrate line sources along plate margins with width given in physical kilometres.
 * Flexure is a vertical displacement; uplift is a rate in m/Myr. Arc volcanism lies
 * inland of the trench, on the overriding side. Vertical efficiencies are parameters.
 */
export function stresses(m: Sphere, g: Crust, list: Contact[], f: Forces) {
  const { n, offsets, neighbors, xyz } = m
  const r = m.radius / 1000,
    meshWidth = r * Math.sqrt((4 * Math.PI) / n)
  const sigma = Math.max(90, 0.72 * meshWidth),
    belt = Math.max(205, sigma * 1.38)
  const queued = new Uint32Array(n),
    queue = new Uint32Array(n)
  for (const field of Object.values(f)) field.fill(0)
  for (let k = 0; k < list.length; k++) {
    const c = list[k]
    if (c.kind === 'stable' || c.width < 1e-5) continue
    const [x, y, z] = c.point,
      [nx, ny, nz] = c.normal
    const visc = c.kind === 'collision' ? belt : sigma
    const arcOffset = Math.max(195, sigma * 1.42)
    const radius = c.kind === 'subduction' ? 3.2 * visc + arcOffset : 3.2 * visc
    const maxSq = radius ** 2
    const line = c.width / (2.506628 * visc),
      inv = -0.5 / visc ** 2
    let count = 2
    queue[0] = c.i
    queue[1] = c.j
    queued[c.i] = queued[c.j] = k + 1
    for (let t = 0; t < count; t++) {
      const i = queue[t],
        id = g.owner[i]
      const dx = (xyz[3 * i] - x) * r,
        dy = (xyz[3 * i + 1] - y) * r,
        dz = (xyz[3 * i + 2] - z) * r
      const sq = dx * dx + dy * dy + dz * dz
      if (sq > maxSq) continue
      // Queue spatial neighbours regardless of plate to avoid gaps at triple junctions.
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = neighbors[e]
        if (queued[j] !== k + 1) {
          queued[j] = k + 1
          queue[count++] = j
        }
      }
      if (id !== c.a && id !== c.b) continue
      const w = line * portable.exp(sq * inv)
      const v = c.convergence
      f.shear[i] += Math.abs(c.shear) * w
      if (c.kind === 'subduction') {
        const sense = c.lower === c.a ? 1 : -1
        const inland = sense * (nx * dx + ny * dy + nz * dz)
        if (id === c.lower) {
          f.flexure[i] -= w * clamp(v / 58) * 2950
        } else {
          const arc = portable.exp((sq + arcOffset * (arcOffset - 2 * inland)) * inv) * line
          f.arc[i] += v * arc
          f.flexure[i] -= w * clamp(v / 60) * 790
        }
      } else if (c.kind === 'collision') f.compression[i] += v * w
      else if (c.kind === 'rift') f.tension[i] -= v * w
      else if (c.kind === 'ridge') f.ridge[i] -= v * w
    }
  }
  for (let i = 0; i < n; i++) {
    const land = g.continental[i],
      fold = g.fold[i]
    f.flexure[i] = Math.max(-3850, f.flexure[i]) + Math.min(790, f.ridge[i] * 12) * (1 - 0.6 * land)
    // Upper bounds encode isostatic resistance; mountains grow progressively more slowly.
    f.limit[i] = land * 5600 + (1 - land) * 7850
    const shortening = Math.min(98, f.compression[i]) * 6.7
    const volcanism = Math.min(95, f.arc[i]) * (9.6 - 4.8 * land)
    const shear = Math.min(75, f.shear[i]) * 0.33
    const rift = Math.min(85, f.tension[i]) * 2.1 * land
    f.uplift[i] = (shortening + volcanism + shear) * fold - rift
  }
}
