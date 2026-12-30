import { Model } from '../src/engine/model.ts'
import { riverThreshold } from '../src/view/layers.ts'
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

const threshold = riverThreshold * YEAR
const percent = (x: number, n: number) => (n ? ((100 * x) / n).toFixed(2) + '%' : '–')
function compare(seed: number) {
  const ref = new Model({ ...defaults, seed, routing: 'single' })
  ref.advance(200000 / DT)
  const start = ref.snapshot()
  const sites = coast(ref)
  const { mesh } = ref
  console.log(
    'seed',
    seed,
    'nodes',
    mesh.n,
    'fixed coastal nodes',
    sites.length,
    'years 200000–500000',
    fresh ? 'each from year 0' : 'shared snapshot',
  )
  const common = new Uint8Array(sites.length * (300000 / DT)).fill(1)
  function run(routing: Routing, memory = true) {
    const m = new Model({ ...ref.params, routing }, mesh.n, {
      makeMesh: () => mesh,
      ...(!memory && { rememberChannels: () => {} }),
    })
    if (fresh && routing !== 'single') m.advance(200000 / DT)
    else m.restore(start)
    const avulsions = m.state.avulsions,
      blocked = m.state.blocked
    const flips = new Uint8Array(common.length)
    const shifts = new Float64Array(common.length)
    let index = 0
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
      brightEdges = 0,
      dimmer = 0,
      disappear = 0,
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
          for (let e = mesh.offsets[i]; e < mesh.offsets[i + 1]; e++) {
            moved += Math.abs(f.weights[e] - w[e]) / 2
            if (w[e] * q[i] >= threshold) {
              brightEdges++
              const next = f.weights[e] * f.discharge[i]
              if (next < threshold) dimmer++
              if (next < threshold / 2) disappear++
            }
          }
          allShift += moved
          allCount++
        }
        if (valid && q[i] >= threshold) {
          eligible++
          if (last[i] !== f.receiver[i]) {
            changed++
            flips[index] = 1
          }
          shifts[index] = moved
          shift += moved
          if (before[i] >= 0 && before[i] !== last[i] && f.discharge[i] >= threshold) {
            possible++
            if (before[i] === f.receiver[i]) reversals++
          }
          before[i] = last[i]
        } else {
          before[i] = -1
          common[index] = 0
        }
        index++
      }
      last.set(f.receiver)
      q.set(f.discharge)
      w.set(f.weights)
    }
    const name = memory ? routing : 'noHistory'
    if (!(error < 1e-10)) throw Error('水量或泥沙收支超出容差')
    return {
      flips,
      shifts,
      summary: {
        routing: name,
        observations: eligible,
        switches: changed,
        switchRate: percent(changed, eligible),
        meanRedistribution: percent(shift, eligible),
        fixedSites: percent(allShift, allCount),
        ABA: reversals + '/' + possible,
        repeatRate: percent(reversals, possible),
      },
      diagnostics: {
        routing: name,
        brightEdges,
        belowCutoff: percent(dimmer, brightEdges),
        disappear,
        disappearanceRate: percent(disappear, brightEdges),
        avulsions: m.state.avulsions - avulsions,
        blocked: m.state.blocked - blocked,
        maxError: error.toExponential(2),
        seconds: ((performance.now() - t0) / 1000).toFixed(2),
      },
    }
  }
  const runs = [run('single'), run('multi'), run('channels', false), run('channels')]
  console.table(runs.map((r) => r.summary))
  console.log('Full-intensity coastal edges, regional events and maximum relative budget error')
  console.table(runs.map((r) => r.diagnostics))
  const observations = common.reduce((a, b) => a + b, 0)
  console.log('Paired sites and years above the threshold in all four runs')
  console.table(
    runs.map(({ flips, shifts, summary }) => {
      const switches = flips.reduce((a, v, k) => a + v * common[k], 0)
      const shift = shifts.reduce((a, v, k) => a + v * common[k], 0)
      return {
        routing: summary.routing,
        observations,
        switches,
        switchRate: percent(switches, observations),
        meanRedistribution: percent(shift, observations),
      }
    }),
  )
}
const fresh = process.argv.includes('--fresh')
const seeds = process.argv
  .slice(2)
  .filter((v) => v !== '--fresh')
  .map(Number)
if (seeds.some((s) => !Number.isSafeInteger(s) || s < 0 || s > 2147483647))
  throw Error('请指定有效的种子整数')
for (const seed of seeds.length ? seeds : [2026, 1, 42]) compare(seed)
