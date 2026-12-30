import type { Mesh } from './mesh.ts'
import type { Flow } from './hydrology.ts'

/** Resolve equal spill levels independently of Priority-Flood heap insertion.
 * Adaptation of Barnes, Lehman & Mulla (2014) to the undirected mesh graph.
 * Use a virtual potential 2*distance_to_outlet - distance_from_high_edge,
 * measured in graph steps. It never changes elevation, slope or lake volume.
 * For neighbours the latter distance differs by at most one. Every non-outlet
 * thus has a lower-potential neighbour on a shortest path to an outlet.
 */
export function gradeFlats(m: Mesh, z: Float64Array, f: Flow, split: boolean) {
  const { n, neighbors, offsets, lengths } = m
  const { order, level, receiver, primaryEdge, length, weights, heap: queue } = f
  // Reuse two scratch fields before planChannels computes its own diagnostics.
  const low = f.distance,
    high = f.channelEdge
  const flood = (field: Float64Array | Int32Array, last: number, h: number) => {
    for (let pos = 0; pos < last; pos++) {
      const i = queue[pos]
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = neighbors[e]
        if (level[j] !== h || field[j] >= 0) continue
        field[j] = field[i] + 1
        queue[last++] = j
      }
    }
  }
  let first = 0
  while (first < n) {
    const h = level[order[first]]
    let end = first + 1
    while (end < n && level[order[end]] === h) end++
    if (h > 0 && end - first >= 3) {
      let tail = 0
      for (let k = first; k < end; k++) {
        const i = order[k],
          j = receiver[i]
        const exit = j < 0 || level[j] < h
        low[i] = exit ? 0 : -1
        if (exit) queue[tail++] = i
      }
      if (tail < end - first) {
        flood(low, tail, h)
        tail = 0
        for (let k = first; k < end; k++) {
          const i = order[k]
          high[i] = -1
          for (let e = offsets[i]; e < offsets[i + 1]; e++)
            if (level[neighbors[e]] > h) {
              queue[tail++] = i
              high[i] = 0
              break
            }
        }
        flood(high, tail, h)
        for (let k = first; k < end; k++) {
          const i = order[k]
          if (low[i] < 0) throw Error('等高溢流面缺少出口')
          low[i] = 2 * low[i] - Math.max(0, high[i])
        }
        for (let k = first; k < end; k++) {
          const i = order[k]
          if (receiver[i] < 0 || level[receiver[i]] < h) continue
          // A submerged path shares one sill budget in reservoirs(). Dry flats
          // may partition among all descending virtual edges of the same stage.
          const multi = split && z[i] === h
          let best = -1,
            max = 0,
            total = 0
          for (let e = offsets[i]; e < offsets[i + 1]; e++) {
            weights[e] = 0
            const j = neighbors[e]
            if (level[j] !== h || low[j] >= low[i]) continue
            const w = (low[i] - low[j]) / lengths[e]
            if (multi) {
              weights[e] = w
              total += w
            }
            if (w > max || (w === max && j < neighbors[best])) {
              best = e
              max = w
            }
          }
          if (best < 0) throw Error('无法解析等高区流向')
          if (multi) for (let e = offsets[i]; e < offsets[i + 1]; e++) weights[e] /= total
          else weights[best] = 1
          primaryEdge[i] = best
          receiver[i] = neighbors[best]
          length[i] = lengths[best]
        }
        order.subarray(first, end).sort((a, b) => low[a] - low[b] || a - b)
      }
    }
    first = end
  }
  low.fill(0)
  high.fill(-1)
}
