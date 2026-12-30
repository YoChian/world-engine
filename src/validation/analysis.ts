import { YEAR, type Routing } from '../engine/fields.ts'
import { route, type Flow } from '../engine/hydrology.ts'
import type { Mesh } from '../engine/mesh.ts'
import { riverThreshold } from '../view/layers.ts'
import { match, referenceLines, type Line } from './metrics.ts'
import type { Terrain, Year } from './data.ts'

export const radius = 450
export const baseline = 0.55
export const modes: Routing[] = ['single', 'multi', 'channels']
export const names = { single: '单流向', multi: '多流向', channels: '河槽约束' }

// First-hit probability at a finite gauge. Node flow must not be summed across a disk:
// an upstream volume can cross multiple nodes or leave and re-enter the observation window.
export function upstream(m: Mesh, f: Flow, distance: Float64Array, r: number) {
  const share = new Float64Array(m.n)
  let count = 0
  for (const i of f.order) {
    if (distance[i] <= r) {
      share[i] = 1
      count++
      continue
    }
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      share[i] += f.weights[e] * share[m.neighbors[e]]
    }
    if (share[i] > 1 + 1e-10 || share[i] < 0) throw Error('Invalid upstream contribution')
  }
  if (!count) throw Error('No gauge nodes in the selected window')
  return share
}

export function simulate(t: Terrain, mode: Routing, rain: ArrayLike<number>, factor = baseline) {
  const { m, s, f } = t
  for (let i = 0; i < m.n; i++) s.runoff[i] = rain[i] * factor * 0.001
  // Static topography, no memory borrowed from the reference or from the preceding year.
  route(m, s.z, s.runoff, f, mode, s)
  if (!(Math.abs(f.input - f.output) < 1e-10 * f.input)) throw Error('Water budget mismatch')
}

export function gauge(t: Terrain, window = radius) {
  const { m, s, f, distance, reference } = t
  const share = upstream(m, f, distance, window)
  let area = 0,
    volume = 0,
    intersection = 0,
    union = 0,
    edge = 0
  for (let i = 0; i < m.n; i++) {
    const a = m.area[i],
      p = share[i]
    if (m.boundary[i] || f.ocean[i]) continue
    area += a * p
    volume += a * p * s.runoff[i]
    union += a * Math.max(p, reference[i])
    intersection += a * Math.min(p, reference[i])
    if (
      p > 0 &&
      Math.min(m.xy[i * 2], m.width - m.xy[i * 2], m.xy[i * 2 + 1], m.height - m.xy[i * 2 + 1]) <
        t.spacing * 2
    )
      edge += a * p
  }
  return { share, volume, area: area / 1e6, iou: intersection / union, edgeKm2: edge / 1e6 }
}

export function lines(t: Terrain, share: Float64Array, cutoff = riverThreshold) {
  const { m, f, distance } = t
  const sim: Line[] = []
  // Strahler order is defined here only on the displayed primary-edge forest.
  const order = new Uint8Array(m.n),
    highest = new Uint8Array(m.n)
  for (let k = m.n - 1; k >= 0; k--) {
    const i = f.order[k]
    if (share[i] < 0.5 || distance[i] <= radius || f.discharge[i] < cutoff * YEAR) continue
    const rank = Math.max(1, order[i])
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e],
        q = (f.discharge[i] * f.weights[e]) / YEAR
      if (q < cutoff || share[j] < 0.5) continue
      const primary = e === f.primaryEdge[i]
      if (primary) {
        if (rank > highest[j]) order[j] = highest[j] = rank
        else if (rank === highest[j]) order[j] = rank + 1
      }
      sim.push([m.xy[i * 2], m.xy[i * 2 + 1], m.xy[j * 2], m.xy[j * 2 + 1], primary ? rank : 0, 0, q])
    }
  }
  return sim
}

export function calibrate(records: Year[], areaKm2: number) {
  let water = 0,
    rain = 0
  for (const y of records) {
    if (y.year > 2010) continue
    water += y.flow * y.days * 86400
    rain += y.rain * areaKm2 * 1000
  }
  if (!rain || !water) throw Error('Missing training data')
  return water / rain
}

function meanFlow(records: Year[]) {
  return records.reduce((a, b) => a + b.flow * b.days, 0) / records.reduce((a, b) => a + b.days, 0)
}
export const cutoffs = [0.03, 0.05, 0.1, riverThreshold / 2, riverThreshold]
export function network(t: Terrain, mode: Routing, cutoff = riverThreshold) {
  simulate(t, mode, t.average)
  const { share, area, volume, iou, edgeKm2 } = gauge(t)
  const sim = lines(t, share, cutoff),
    ref = referenceLines(t.d.reaches)
  const { metrics, predictedError, observedError } = match(sim, ref)
  if (!sim.length || !Number.isFinite(metrics.mean)) throw Error('No resolvable network')
  const observed = meanFlow(t.d.years)
  const duration = t.d.years.reduce((a, y) => a + y.days * 86400, 0)
  const q = (volume * t.d.years.length) / duration
  const waterError = Math.abs(t.f.input - t.f.output) / t.f.input
  return {
    metrics: {
      mode,
      cutoff,
      ...metrics,
      area,
      iou,
      edgeKm2,
      density: metrics.simKm / area,
      refDensity: metrics.refKm / t.d.basinArea,
      order: sim.reduce((a, line) => Math.max(a, line[4]), 0),
      q,
      observed,
      bias: q / observed - 1,
      waterError,
    },
    share,
    sim,
    ref,
    predictedError,
    observedError,
  }
}

// A single volume ratio fitted independently of the routing modes. Re-run routing for each
// year's precipitation; a coefficient change also changes the channel capture fractions.
export function series(t: Terrain, mode: Routing) {
  const factor = calibrate(t.d.years, t.d.reportedArea)
  // With no discharge-dependent channel partition, routing fractions depend only on elevation.
  let fixed: Float64Array | undefined
  if (mode !== 'channels') {
    simulate(t, mode, t.average)
    fixed = gauge(t).share
  }
  const annual = t.d.years.map((year, index) => {
    const run = (coefficient: number) => {
      if (fixed) {
        let volume = 0
        for (let i = 0; i < t.m.n; i++) volume += fixed[i] * t.m.area[i] * t.rain[index][i]
        return (volume * coefficient * 0.001) / (year.days * 86400)
      }
      simulate(t, mode, t.rain[index], coefficient)
      return gauge(t).volume / (year.days * 86400)
    }
    return { ...year, raw: run(baseline), fitted: run(factor) }
  })
  const test = annual.filter((y) => y.year > 2010)
  const stats = (key: 'raw' | 'fitted') => {
    const q = meanFlow(test.map((y) => ({ ...y, flow: y[key] })))
    const mae = test.reduce((a, y) => a + Math.abs(y.flow - y[key]), 0) / test.length
    return { q, bias: q / meanFlow(test) - 1, mae }
  }
  return {
    factor,
    annual,
    holdout: { observed: meanFlow(test), raw: stats('raw'), fitted: stats('fitted') },
  }
}
