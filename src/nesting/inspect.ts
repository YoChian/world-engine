import * as portable from '../planet/math.ts'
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
    if (
      m.boundary[i] ||
      f.receiver[i] < 0 ||
      s.z[i] <= 0 ||
      f.lakeFraction[i] > 0.5 ||
      f.discharge[i] <= 0
    )
      continue
    let score = portable.log1p(f.discharge[i] / f.activation)
    if (p.projection) {
      const x = m.xy[2 * i] / m.width,
        y = m.xy[2 * i + 1] / m.height
      const edge = Math.min(x, 1 - x, y, 1 - y)
      score *= Math.min(1, edge / 0.19) * Math.max(0.1, 1 - 1.3 * portable.hypot(x - 0.5, y - 0.5))
    }
    if (score > best) {
      best = score
      id = i
    }
  }
  return id < 0 ? null : place(nodePosition(p, id))
}

/** Pick the wet end of a wet/dry edge on a well-resolved major channel.
 * The selected edge must have an actual land neighbour, not a lake or sea. */
export function bankSite(p: Domain) {
  const { channel, mesh: m, flow: f } = p
  if (!channel || !channel.area) return null
  const { water, flux } = channel
  let best = 0,
    id = -1
  for (let i = 0; i < m.n; i++) {
    if (water[i] <= 0.01 || f.ocean[i] || m.boundary[i]) continue
    const x = m.xy[2 * i] / m.width,
      y = m.xy[2 * i + 1] / m.height
    const edge = Math.min(x, y, 1 - x, 1 - y)
    const score =
      Math.sqrt(flux[i]) * Math.min(1, edge / 0.13) * (1 - 0.82 * portable.hypot(x - 0.5, y - 0.5))
    if (score <= best) continue
    for (let a = m.offsets[i]; a < m.offsets[i + 1]; a++) {
      const j = m.neighbors[a]
      if (water[j] > 0.01 || f.ocean[j] || f.lakeFraction[j] > 0.5 || m.boundary[j]) continue
      best = score
      id = i
      break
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

/** Evaluate the solved graph as well as the planned centreline. A lost
 * dedicated channel does not necessarily imply that the river was cut. */
export function connections(p: Patch) {
  const a = p.audit(),
    t = transit(p)
  const arrived = t.traces.filter((r) => r.arrived).length
  const warnings: string[] = []
  if (t.connected < t.segments) warnings.push('disconnected_trunk')
  if (arrived < t.traces.length) warnings.push('missed_destination')
  if (a.estuaries.isolated) warnings.push('isolated_mouth')
  if (a.routed < a.trunks) warnings.push('missing_channel')
  return {
    ...a,
    connected: t.connected,
    arrived,
    entries: t.traces.length,
    linked: t.linked,
    traced: t.water,
    warnings,
  }
}
