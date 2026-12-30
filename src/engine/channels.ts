import type { Mesh } from './mesh.ts'
import type { Flow, RoutingOptions } from './hydrology.ts'
import { YEAR, type State } from './fields.ts'

// Regional-scale closure, not measured bankfull hydraulics. Qc in m³/yr, depth in metres.
export const channelThreshold = 0.06 * YEAR
export const channelDepth = 1

// Compare banks across the old channel, not against the much lower valley downstream.
// Project the flanking nodes back to the same longitudinal station using the bed slope.
function aboveFloodplain(m: Mesh, s: State, f: Flow, i: number, old: number) {
  const { xy, neighbors, lengths, offsets, tangent } = m
  const to = neighbors[old]
  const dx = tangent ? tangent[2 * old] : (xy[2 * to] - xy[2 * i]) / lengths[old]
  const dy = tangent ? tangent[2 * old + 1] : (xy[2 * to + 1] - xy[2 * i + 1]) / lengths[old]
  const slope = (f.level[i] - f.level[to]) / lengths[old]
  for (let e = offsets[i]; e < offsets[i + 1]; e++) {
    const j = neighbors[e]
    if (e === old || f.ocean[j]) continue
    const along = tangent
      ? lengths[e] * (tangent[2 * e] * dx + tangent[2 * e + 1] * dy)
      : (xy[2 * j] - xy[2 * i]) * dx + (xy[2 * j + 1] - xy[2 * i + 1]) * dy
    if (Math.abs(along) > Math.SQRT1_2 * lengths[e]) continue
    const floodplain = f.level[j] + along * slope
    if (s.z[i] >= floodplain) return true
  }
  return false
}

// Estimate alternative path lengths through downstream preferred routes. These are not straight-line
// distances. All choices must already be on the acyclic flood graph. No changes to physical state here.
export function planChannels(m: Mesh, s: State, f: Flow, guide?: RoutingOptions['guide']) {
  const { offsets, neighbors, lengths } = m
  const { order, channelEdge, distance, weights, receiver } = f
  for (let p = 0; p < m.n; p++) {
    const i = order[p]
    if (receiver[i] < 0) {
      distance[i] = 0
      continue
    }
    const best = f.primaryEdge[i]
    let chosen = best
    if (s.channelTo[i] >= 0 && f.level[i] === s.z[i]) {
      let old = -1
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        if (neighbors[e] === s.channelTo[i] && weights[e] > 0) old = e
      }
      if (old >= 0 && old !== best) {
        const aggradation = s.z[i] - s.uplifted[i] - s.channelLow[i]
        const shortcut =
          lengths[best] + distance[neighbors[best]] < lengths[old] + distance[neighbors[old]]
        if (
          aggradation >= f.depth &&
          shortcut &&
          weights[best] > weights[old] &&
          aboveFloodplain(m, s, f, i, old)
        ) {
          f.avulsed[i] = 1
        } else chosen = old
      }
    }
    if (guide && guide.to[i] >= 0) {
      // A valley constraint is eligible only when already downhill in the flood DAG.
      for (let e = offsets[i]; e < offsets[i + 1]; e++)
        if (neighbors[e] === guide.to[i] && weights[e] > 0) {
          f.guided[i] = guide.carried[i]
          f.avulsed[i] = 0
          chosen = e
          break
        }
    }
    channelEdge[i] = chosen
    distance[i] = lengths[chosen] + distance[neighbors[chosen]]
  }
}

// Smooth transition from diffuse hillslope runoff to a dominant channel as discharge increases.
// Local runoff retains a non-zero fraction on every downhill edge. An imposed
// upstream discharge is kept in its channel while that edge is physically open.
export function partition(m: Mesh, f: Flow, i: number) {
  const q = f.discharge[i]
  const edge = q < f.activation && !f.guided[i] ? f.primaryEdge[i] : f.channelEdge[i]
  if (q < f.activation) f.avulsed[i] = 0
  const carried = q > 0 ? Math.min(1, f.guided[i] / q) : 0
  const capture = carried + (1 - carried) * (q / (q + f.activation))
  for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) f.weights[e] *= 1 - capture
  f.weights[edge] += capture
  f.primaryEdge[i] = edge
  f.receiver[i] = m.neighbors[edge]
  f.length[i] = m.lengths[edge]
}

// Called once per physical step before incision. Seeking, viewing and sampling cannot age a channel.
export function rememberChannels(m: Mesh, s: State, f: Flow) {
  for (let i = 0; i < m.n; i++) {
    const next = f.discharge[i] >= f.activation && s.z[i] === f.level[i] ? f.receiver[i] : -1
    const old = s.channelTo[i]
    const h = s.z[i] - s.uplifted[i]
    s.channelLow[i] = next < 0 ? 0 : old === next ? Math.min(h, s.channelLow[i]) : h
    if (old >= 0 && next >= 0 && old !== next) {
      if (f.avulsed[i]) s.avulsions++
      else s.blocked++
    }
    s.channelTo[i] = next
  }
}
