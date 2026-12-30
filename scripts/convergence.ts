import { writeFileSync } from 'node:fs'
import { Planet, worldDefaults, Patch, SPINUP, checkBalance, statistics, transit } from '../src/api.ts'
import { YEAR } from '../src/engine/fields.ts'
import { CoastSurvey, lowlands, mouth } from '../src/analysis/coast.ts'
import { gates } from '../src/nesting/transfer.ts'

const seeds = [2026, 1297, 4718, 8801, 46, 2718, 78898, 30305, 120220, 725, 16701, 2137]
const rows: ReturnType<typeof compare>[] = []
function compare(p: Patch, seed: number) {
  const { mesh: m, flow: f, state: s, dt, level } = p
  const sites = lowlands(m, s.z, f, level === 2 ? 5000 : 500, level === 2 ? 100 : 10)
  const threshold = gates[level] * YEAR
  const saved = p.snapshot()
  const observations = 32
  const runs = [1, 2, 4].map((slices) => {
    p.restore(saved)
    p.dt = dt / slices
    const tracker = new CoastSurvey(m, sites, gates[level])
    let lost = 0,
      isolated = 0,
      water = 0,
      solid = 0
    const repeated = new Map<number, number>()
    let reversals = 0,
      small = 0,
      wet = 0,
      first
    const seen = new Int32Array(m.n).fill(-1)
    const was = new Int32Array(m.n).fill(-1)
    const wetBefore = new Uint8Array(m.n)
    for (let k = 0; k <= observations; k++) {
      if (k) p.advance(slices)
      const v = statistics(p)
      checkBalance(v)
      water = Math.max(water, Math.abs(v.waterError) / Math.max(1, v.input))
      solid = Math.max(solid, Math.abs(v.sedimentError) / Math.max(1, v.initial + v.rock + v.supply))
      const t = transit(p)
      lost += t.segments - t.connected
      isolated += p.audit().estuaries.isolated
      tracker.observe(m, s.z, f)
      for (const i of sites) {
        const j = f.receiver[i]
        const to =
          j >= 0 && f.lakeFraction[i] <= 0.5 && f.discharge[i] * f.weights[f.primaryEdge[i]] >= threshold
            ? j
            : -1
        const prev = seen[i]
        if (prev >= 0 && to >= 0 && prev !== to && was[i] === to) {
          reversals++
          const w = f.level[i] > s.z[i] || wetBefore[i]
          const delta = Math.abs(f.level[prev] - f.level[to])
          if (w) wet++
          if (delta < 0.01) small++
          repeated.set(i, (repeated.get(i) ?? 0) + 1)
          if (!first) first = { i, k, from: prev, to, delta, depth: f.level[i] - s.z[i] }
        }
        was[i] = prev
        seen[i] = to
        wetBefore[i] = +(f.level[i] > s.z[i])
      }
    }
    if (reversals !== tracker.result.returning) throw Error('换向计数不一致')
    const { switched, returning, active, repeated: count, newMouth, marine, dropped } = tracker.result
    return {
      slices,
      dt: p.dt,
      switched,
      returning,
      active,
      count,
      newMouth,
      marine,
      dropped,
      unstableNodes: repeated.size,
      worst: Math.max(0, ...repeated.values()),
      wet,
      small,
      first,
      water,
      solid,
      lost,
      isolated,
      z: s.z.slice(),
      to: seen,
    }
  })
  p.dt = dt
  p.restore(saved)
  const comparisons = runs.slice(0, 2).map((a, k) => {
    const b = runs[k + 1]
    let squared = 0,
      area = 0,
      visible = 0,
      both = 0,
      same = 0
    for (const i of sites) {
      squared += m.area[i] * (a.z[i] - b.z[i]) ** 2
      area += m.area[i]
      if (a.to[i] >= 0 || b.to[i] >= 0) {
        visible++
        if (a.to[i] >= 0 && b.to[i] >= 0) both++
        if (a.to[i] === b.to[i]) same++
      }
    }
    return {
      from: a.dt,
      to: b.dt,
      area,
      squared,
      rmse: area ? Math.sqrt(squared / area) : null,
      visible,
      both,
      same,
    }
  })
  return { seed, level, sites: sites.length, runs: runs.map(({ z, to, ...r }) => r), comparisons }
}
for (const [k, seed] of seeds.entries()) {
  const globe = new Planet({ ...worldDefaults, seed, quality: k < 4 ? 'standard' : 'quick' })
  globe.advance(12)
  let tile = new Patch(globe, mouth(globe)!)
  tile.advance(SPINUP)
  for (let l = 2; l <= 3; l++) {
    tile = new Patch(tile, mouth(tile)!)
    tile.advance(SPINUP)
    const row = compare(tile, seed)
    rows.push(row)
    console.log(
      seed,
      l,
      ...row.runs.map((r) => r.switched + '/' + r.returning + '~' + r.small),
      row.comparisons.map((c) => c.rmse?.toPrecision(3)),
    )
  }
}
const summary = [2, 3].map((level) => {
  const cases = rows.filter((r) => r.level === level)
  return {
    level,
    runs: [0, 1, 2].map((i) => {
      const a = cases.map((r) => r.runs[i])
      const sum = (f: (r: (typeof a)[number]) => number) => a.reduce((v, x) => v + f(x), 0)
      return {
        dt: a[0].dt,
        switched: sum((r) => r.switched),
        repeated: sum((r) => r.count),
        returning: sum((r) => r.returning),
        small: sum((r) => r.small),
        wet: sum((r) => r.wet),
        worst: Math.max(...a.map((r) => r.worst)),
        nodes: sum((r) => r.unstableNodes),
        shift: sum((r) => r.newMouth),
        marine: sum((r) => r.marine),
        lost: sum((r) => r.lost),
        isolated: sum((r) => r.isolated),
      }
    }),
    comparisons: [0, 1].map((i) => {
      const a = cases.map((r) => r.comparisons[i])
      const sum = (k: 'area' | 'squared' | 'visible' | 'both' | 'same') => a.reduce((s, r) => s + r[k], 0)
      return {
        from: a[0].from,
        to: a[0].to,
        rmse: Math.sqrt(sum('squared') / sum('area')),
        visible: sum('visible'),
        both: sum('both'),
        same: sum('same'),
      }
    }),
  }
})
writeFileSync('validation/convergence.json', JSON.stringify({ summary, rows }, null, 2) + '\n')
