import { YEAR } from '../engine/fields.ts'
import type { Patch } from './patch.ts'
import type { Anchor, Reach } from './transfer.ts'
import { place } from '../planet/geo.ts'
import { nodePosition, type Domain } from './window.ts'

/** Choose a strong river well inside the domain if possible, away from a lake. */
export function riverSite(p: Domain) {
  const { mesh: m, flow: f, state: s } = p
  let best = -Infinity,
    id = -1
  for (let i = 0; i < m.n; i++) {
    if (m.boundary[i] || f.receiver[i] < 0 || s.z[i] <= 0 || f.lakeFraction[i] > 0.5) continue
    let score = Math.log1p(f.discharge[i] / f.activation)
    if (p.projection) {
      const x = m.xy[2 * i] / m.width,
        y = m.xy[2 * i + 1] / m.height
      const edge = Math.min(x, 1 - x, y, 1 - y)
      score *= Math.min(1, edge / 0.19) * Math.max(0.1, 1 - 1.3 * Math.hypot(x - 0.5, y - 0.5))
    }
    if (score > best) {
      best = score
      id = i
    }
  }
  return id < 0 ? null : place(nodePosition(p, id))
}

export function transit(p: Patch) {
  const { flow: f, mesh: m, reaches } = p
  const next = new Map<Anchor, Reach>()
  let segments = 0,
    connected = 0,
    water = 0,
    linked = 0,
    furthest = 0
  const traces = []
  const check = (a: Anchor, b: Anchor) => {
    let i = a.site,
      steps = 0,
      distance = 0
    while (i >= 0 && i !== b.site) {
      if (++steps > m.n) throw Error('河网出现循环')
      if (f.discharge[i] <= 0) break
      distance += f.length[i]
      i = f.receiver[i]
    }
    return { arrived: i === b.site, distance, steps, end: i }
  }
  for (const r of reaches)
    if (r.trunk) {
      next.set(r.a, r)
      segments++
      if (check(r.a, r.b).arrived) connected++
    }
  for (const r of reaches)
    if (r.incoming && (r.trunk || next.has(r.a))) {
      let target = r.trunk ? r.b : r.a,
        count = 0
      while (next.has(target)) {
        target = next.get(target)!.b
        if (++count > reaches.length) throw Error('父图河道出现循环')
      }
      const diagnostic = check(r.a, target)
      const q = r.q / YEAR
      water += q
      if (diagnostic.arrived) linked += q
      furthest = Math.max(furthest, diagnostic.distance)
      traces.push({ q, start: r.a.site, expected: target.site, ...diagnostic })
    }
  traces.sort((a, b) => b.q - a.q)
  return { segments, connected, water, linked, furthest, traces }
}
