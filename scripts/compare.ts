import { Model } from '../src/engine/model.ts'
import { defaults, DT, YEAR, type Routing } from '../src/engine/fields.ts'

// Sample the same physical sites for every treatment, including cells that lose flow.
function coast(m: Model) {
  const {
    mesh: { n, xy },
    flow: { ocean },
    state: { z },
  } = m
  const radius = 5000
  const bins = new Map<number, number[]>()
  const id = (i: number) => Math.floor(xy[2 * i] / radius) + 64 * Math.floor(xy[2 * i + 1] / radius)
  for (let i = 0; i < n; i++) {
    if (!ocean[i]) continue
    const key = id(i)
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key)!.push(i)
  }
  const sites = []
  for (let i = 0; i < n; i++) {
    if (z[i] <= 0 || z[i] > 100) continue
    if (
      [-65, -64, -63, -1, 0, 1, 63, 64, 65].some((delta) =>
        bins
          .get(id(i) + delta)
          ?.some(
            (j) => (xy[2 * i] - xy[2 * j]) ** 2 + (xy[2 * i + 1] - xy[2 * j + 1]) ** 2 <= radius ** 2,
          ),
      )
    )
      sites.push(i)
  }
  return sites
}

const threshold = 0.43 * YEAR
const percent = (x: number, n: number) => (n ? ((100 * x) / n).toFixed(2) + '%' : '–')
function compare(seed: number) {
  const ref = new Model({ ...defaults, seed, routing: 'single' })
  ref.advance(200000 / DT)
  const start = ref.snapshot()
  const sites = coast(ref)
  const { mesh } = ref
  console.log('seed', seed, 'nodes', mesh.n, 'fixed coastal nodes', sites.length, 'years 200000–500000')
  function run(routing: Routing) {
    const m = new Model({ ...ref.params, routing }, mesh.n, { makeMesh: () => mesh })
    m.restore(start)
    const f = m.flow
    const last = f.receiver.slice(),
      before = last.slice().fill(-1)
    const q = f.discharge.slice(),
      w = f.weights.slice()
    let eligible = 0,
      changed = 0,
      shift = 0,
      reversals = 0,
      possible = 0,
      allShift = 0,
      allCount = 0,
      error = 0
    const t0 = performance.now()
    for (let step = 0; step < 300000 / DT; step++) {
      m.advance()
      const b = m.budget()
      error = Math.max(
        error,
        Math.abs(b.waterError) / Math.max(1, b.input),
        Math.abs(b.sedimentError) / Math.max(1, b.eroded),
      )
      for (const i of sites) {
        let moved = 0
        const valid = last[i] >= 0 && f.receiver[i] >= 0
        if (valid) {
          for (let e = mesh.offsets[i]; e < mesh.offsets[i + 1]; e++)
            moved += Math.abs(f.weights[e] - w[e]) / 2
          allShift += moved
          allCount++
        }
        if (valid && q[i] >= threshold) {
          eligible++
          if (last[i] !== f.receiver[i]) changed++
          shift += moved
          if (before[i] >= 0 && before[i] !== last[i] && f.discharge[i] >= threshold) {
            possible++
            if (before[i] === f.receiver[i]) reversals++
          }
          before[i] = last[i]
        } else before[i] = -1
      }
      last.set(f.receiver)
      q.set(f.discharge)
      w.set(f.weights)
    }
    return {
      routing,
      observations: eligible,
      switches: changed,
      switchRate: percent(changed, eligible),
      meanRedistribution: percent(shift, eligible),
      fixedSites: percent(allShift, allCount),
      ABA: reversals + '/' + possible,
      repeatRate: percent(reversals, possible),
      maxError: error.toExponential(2),
      seconds: ((performance.now() - t0) / 1000).toFixed(2),
    }
  }
  console.table([run('single'), run('multi')])
}
const seeds = process.argv.slice(2).map(Number)
for (const seed of seeds.length ? seeds : [2026, 1, 42]) compare(seed)
