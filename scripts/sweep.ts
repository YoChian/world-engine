import { writeFileSync } from 'node:fs'
import {
  type Model,
  type Place,
  type WorldConfig,
  LIMITS,
  Planet,
  Patch,
  checkBalance,
  mouth,
  riverSite,
  bankSite,
  place,
  nodePosition,
  statistics,
  transit,
} from '../src/api.ts'
import { prng } from '../src/engine/mesh.ts'

/** Independent of the fixed regression seeds. Include arbitrary coastlines,
 * edge-clamped projections, extreme settings, and ages other than 24 Myr. */
// Keep the first cases as regressions. A separate deterministic draw can be
// run without changing either the scenario mix or the acceptance criteria.
const holdout = process.argv.includes('--holdout')
const random = prng(holdout ? 156595303 : 918359142)
function draw(name: keyof typeof LIMITS) {
  const [a, b] = LIMITS[name]
  return a + Math.floor(random() * (b - a + 1))
}
type Kind = 'mouth' | 'river' | 'bank' | 'corner' | 'polar' | 'peak'
type Case = { id: number; config: WorldConfig; kind: Kind; worldStep: number; steps: number[] }
const cases: Case[] = []
for (let i = 0; i < 54; i++) {
  const id = i + 1
  const kind: Kind =
    i < 36 ? 'mouth' : i < 42 ? 'river' : i < 46 ? 'bank' : i < 50 ? 'corner' : i < 52 ? 'polar' : 'peak'
  const config: WorldConfig = {
    seed: draw('seed'),
    quality: [6, 16, 24, 38].includes(id) ? 'standard' : [30, 44].includes(id) ? 'fine' : 'quick',
    pattern: (['islands', 'continents', 'supercontinent'] as const)[i % 3],
    plates: draw('plates'),
    sea: draw('sea'),
    crust: draw('crust'),
    warmth: draw('warmth'),
    motion: draw('motion'),
    humidity: Math.max(25, draw('humidity')),
    incision: draw('incision'),
  }
  // Boundary cases explicitly cover a dry world, deep inundation, rapid
  // motion and a low sea. A dry case is allowed to have no river at all.
  if (id === 1) Object.assign(config, { sea: 750, motion: 180, crust: 18, incision: 180, humidity: 180 })
  if (id === 2) Object.assign(config, { sea: -750, motion: 0, crust: 70, incision: 0, plates: 4 })
  if (id === 3) Object.assign(config, { warmth: 38, plates: 30, humidity: 180, incision: 180 })
  if (id === 53) Object.assign(config, { humidity: 0, warmth: 38, motion: 180, incision: 180 })
  if (id === 54) Object.assign(config, { warmth: 12, sea: 750, crust: 18 })
  const worldStep = i % 11 === 0 ? 30 : i % 11 === 1 ? 0 : Math.floor(31 * random())
  const steps = Array.from({ length: 4 }, (_, l) => [0, 8, 16, 32, 64][(id + l) % 5])
  cases.push({ id, config, kind, worldStep, steps })
}
function focus(p: Model, c: Case): Place {
  const typ = c.kind
  if (typ === 'polar' || typ === 'corner') {
    if (!p.projection)
      return typ === 'polar'
        ? { lon: 179.9999, lat: c.id % 2 ? 90 : -90 }
        : { lon: c.id % 2 ? 180 : -180, lat: [-73, 7, 51, -11][c.id - 47] }
    const { width: w, height: h } = p.mesh
    return place(p.projection.fromXY((c.id + p.level) % 2 ? w : 0, c.id % 2 ? h : 0))
  }
  if (typ === 'mouth') {
    const pick = mouth(p)
    if (pick) return pick
  }
  if (typ === 'bank' && p.level >= 2) {
    const pick = bankSite(p)
    if (pick) return pick
  }
  if (typ !== 'peak') {
    const pick = riverSite(p)
    if (pick) return pick
  }
  return place(nodePosition(p, statistics(p).peak))
}
function check(p: Model) {
  const { mesh: m, flow: f, state: s } = p
  const v = statistics(p)
  checkBalance(v)
  const seen = new Uint8Array(m.n)
  let worst = 0
  for (const i of f.order) {
    if (
      seen[i] ||
      !Number.isFinite(m.area[i]) ||
      !(m.area[i] > 0) ||
      !Number.isFinite(s.z[i]) ||
      !Number.isFinite(s.sediment[i]) ||
      s.sediment[i] < -1e-8 ||
      !Number.isFinite(f.discharge[i]) ||
      f.discharge[i] < 0
    )
      throw Error('节点状态或面积异常 ' + i)
    let sum = 0
    for (let k = m.offsets[i]; k < m.offsets[i + 1]; k++) {
      const w = f.weights[k]
      if (!Number.isFinite(w) || w < 0 || w > 1 + 1e-9 || (w > 0 && !seen[m.neighbors[k]]))
        throw Error('流向权重或拓扑异常 ' + k)
      sum += w
    }
    worst = Math.max(worst, Math.abs(sum - Number(f.receiver[i] >= 0)))
    seen[i] = 1
  }
  if (worst > 1e-8) throw Error('分流权重不守恒')
  return {
    weights: worst,
    water: Math.abs(v.waterError) / Math.max(1, v.input),
    solid: Math.abs(v.sedimentError) / Math.max(1, v.initial + v.supply + v.rock),
  }
}
function assess(p: Patch, t: number) {
  const { trunks, routed, margin, rainError, water, estuaries: e } = p.audit(),
    delivery = transit(p)
  if (margin > 1e-6 || rainError > 1e-9 || Math.abs(water - p.flow.external) > 1e-9 * Math.max(water, 1))
    throw Error('窗口传递或边界异常')
  const { bed, water: depth } = p.channel
  for (let i = 0; i < p.mesh.n; i++)
    if (!Number.isFinite(bed[i]) || !Number.isFinite(depth[i]) || depth[i] < 0) throw Error('河床异常')
  return {
    step: t,
    ...check(p),
    margin,
    rainError,
    trunks,
    missed: trunks - routed,
    broken: trunks - delivery.connected,
    incoming: delivery.traces.length,
    lost: delivery.traces.filter((x) => !x.arrived).length,
    mouths: e.outlets,
    isolated: e.isolated,
    qLost: e.disconnected,
  }
}
function run(c: Case) {
  let p: Model = new Planet(c.config)
  p.advance(c.worldStep)
  const globe = check(p)
  const windows = []
  for (const step of c.steps) {
    const at = focus(p, c)
    const a: Patch = new Patch(p, at)
    const history = [assess(a, 0)]
    if (step) {
      a.advance(step)
      history.push(assess(a, step))
    }
    if (step < 64) {
      const selected = a.snapshot()
      a.advance(64 - step)
      history.push(assess(a, 64))
      a.restore(selected)
    }
    const worst = (k: keyof (typeof history)[number]) => Math.max(...history.map((v) => v[k]))
    const errors = {
      weights: worst('weights'),
      water: worst('water'),
      solid: worst('solid'),
      margin: worst('margin'),
      rain: worst('rainError'),
    }
    const { trunks, mouths, incoming } = history[0]
    const issues = history.filter((h) => h.isolated || h.broken || h.lost || h.missed)
    windows.push({
      level: a.level,
      at,
      n: a.mesh.n,
      samples: history.length,
      trunks,
      incoming,
      mouths,
      errors,
      issues,
    })
    p = a
  }
  return { globe, windows }
}
function batch() {
  const ids = process.argv
    .slice(2)
    .filter((a) => a !== '--holdout')
    .map(Number)
  const selected = ids.length ? cases.filter((c) => ids.includes(c.id)) : cases
  if (!selected.length || (ids.length && selected.length !== ids.length))
    throw Error('请输入不同的案例编号 1–54')
  const good = [],
    failed = []
  for (const c of selected) {
    try {
      const a = run(c)
      const issues = a.windows.flatMap((r) => r.issues)
      console.log(
        c.id,
        c.kind,
        c.config.seed,
        c.config.quality,
        c.worldStep,
        issues.length ? 'REVIEW ' + JSON.stringify(issues) : 'ok',
      )
      good.push({ ...c, ...a })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      console.error(c.id, 'ERROR', String(e))
      failed.push({ ...c, error })
    }
  }
  const windows = good.flatMap((c) => c.windows)
  const total = (f: (s: (typeof windows)[number]) => number) => windows.reduce((v, s) => v + f(s), 0)
  const summary = {
    done: good.length,
    failed: failed.length,
    windows: windows.length,
    samples: total((w) => w.samples),
    trunks: total((w) => w.trunks),
    incoming: total((w) => w.incoming),
    mouths: total((w) => w.mouths),
    flagged: total((w) => +!!w.issues.length),
  }
  console.log(summary)
  if (!ids.length)
    writeFileSync(
      holdout ? 'validation/sweep-holdout.json' : 'validation/sweep.json',
      JSON.stringify({ summary, failed, good }, null, 2) + '\n',
    )
  if (failed.length || summary.flagged) process.exitCode = 1
}
batch()
