import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { prng } from '../src/engine/mesh.ts'
import { Planet, statistics } from '../src/planet/world.ts'
import { place } from '../src/planet/geo.ts'
import { worldDefaults, type WorldConfig } from '../src/planet/settings.ts'
import { type Domain, nodePosition } from '../src/nesting/window.ts'
import { bankSite, riverSite } from '../src/nesting/inspect.ts'
import { Patch, SPINUP } from '../src/nesting/patch.ts'
import { channelTerrain, type ChannelTerrain } from '../src/nesting/section.ts'
import { trials } from './joins.ts'

type AxisCase = Pick<WorldConfig, 'seed' | 'pattern'> & { target: 'river' | 'peak' }
function scenarios(name: string) {
  const { cases } = JSON.parse(readFileSync('validation/' + name + '.json', 'utf8')) as {
    cases: AxisCase[]
  }
  return cases
    .filter((c) => c.target === 'river')
    .map((c) => ({
      ...c,
      group: name,
      quality: name === 'orientation' ? ('quick' as const) : ('standard' as const),
    }))
}
const random = prng(0x384c1c07)
const fresh = Array.from({ length: 36 }, (_, i) => ({
  seed: Math.floor(random() * 0x80000000),
  pattern: (['continents', 'islands', 'supercontinent'] as const)[i % 3],
  quality: 'standard' as const,
  group: 'transitions-new',
})).filter((_, i) => i % 2 === 0)
const cases = [
  ...scenarios('orientation-standard'),
  ...scenarios('alignment'),
  ...scenarios('orientation'),
  ...fresh,
]
const methods = ['priority', 'lower', 'joint'] as const
type Method = (typeof methods)[number]
const sample = () => ({ steep: 0, high: 0, maxStep: 0, maxSlope: 0 })
const edge = () => ({ pairs: 0, priority: sample(), lower: sample(), joint: sample() })
function record(row: ReturnType<typeof edge>, dh: number, length: number, method: Method) {
  const stats = row[method],
    slope = dh / length
  stats.maxStep = Math.max(stats.maxStep, dh)
  stats.maxSlope = Math.max(stats.maxSlope, slope)
  if (slope > 0.5) stats.steep++
  if (dh > 2) stats.high++
}
/** Select edges once on the reference mesh. Use that same population even
 * where the one-centimetre visual threshold changes in a newer method. */
function measure(p: Patch, priority: ChannelTerrain, lower: ChannelTerrain) {
  const { mesh: m, channel: joint } = p
  const model = { priority, lower, joint }
  const all = edge(),
    wet = edge(),
    meeting = edge()
  let maxStageError = 0,
    changed = 0,
    maxDrop = 0,
    visibility = 0,
    wetMask = 0
  let focus: { x: number; y: number; length: number; oldStep: number; newStep: number } | undefined
  for (let i = 0; i < m.n; i++) {
    const sink = priority.bed[i] - joint.bed[i]
    if (sink > 1e-6) changed++
    maxDrop = Math.max(maxDrop, sink)
    assert.ok(sink >= -1e-8 && lower.bed[i] <= joint.bed[i] + 1e-8 && joint.bed[i] <= p.state.z[i])
    assert.ok(joint.water[i] >= 0 && Number.isFinite(joint.water[i]))
    if (priority.water[i] > 0 !== joint.water[i] > 0) wetMask++
    if (priority.water[i] > 0.01 !== joint.water[i] > 0.01) visibility++
    const stage = priority.bed[i] + priority.water[i]
    maxStageError = Math.max(maxStageError, Math.abs(stage - joint.bed[i] - joint.water[i]))
    for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
      const j = m.neighbors[e]
      if (j <= i) continue
      const length = m.lengths[e],
        active = priority.water[i] > 0.01 && priority.water[j] > 0.01
      const q = priority.flux[i],
        r = priority.flux[j]
      const overlap =
        active &&
        Math.abs(stage - (priority.bed[j] + priority.water[j])) <= 0.05 &&
        Math.max(q, r) > 2 * Math.min(q, r)
      all.pairs++
      if (active) wet.pairs++
      if (overlap) meeting.pairs++
      for (const key of methods) {
        const b = model[key].bed,
          dh = Math.abs(b[i] - b[j])
        record(all, dh, length, key)
        if (active) record(wet, dh, length, key)
        if (overlap) record(meeting, dh, length, key)
      }
      if (
        overlap &&
        (!focus || focus.oldStep / focus.length < Math.abs(priority.bed[i] - priority.bed[j]) / length)
      )
        focus = {
          x: m.xy[2 * i],
          y: m.xy[2 * i + 1],
          length,
          oldStep: Math.abs(priority.bed[i] - priority.bed[j]),
          newStep: Math.abs(joint.bed[i] - joint.bed[j]),
        }
    }
  }
  assert.ok(maxStageError < 1e-7)
  assert.equal(wetMask, 0)
  const volume = { priority: priority.volume, lower: lower.volume, joint: joint.volume }
  return {
    level: p.level,
    n: m.n,
    volume,
    changed,
    maxDrop,
    maxStageError,
    visibility,
    wetMask,
    all,
    wet,
    meeting,
    focus,
  }
}

// Check that an apparent change in slope is not the result of selecting
// another tile. Also replay the old edge interpolation used for transitions.
function inspect(root: Planet, legacy: boolean) {
  let parent: Domain = root
  let priority: ChannelTerrain | undefined, lower: ChannelTerrain | undefined
  const levels = []
  let bank = null
  for (let level = 1; level <= (legacy ? 3 : 4); level++) {
    const target =
      (level === 4 ? bankSite(parent) : null) ??
      riverSite(parent) ??
      place(nodePosition(parent, statistics(parent).peak))
    const p = new Patch(parent, target, undefined, legacy ? trials.legacy : undefined)
    p.advance(SPINUP)
    priority = channelTerrain(p, p.window, priority, undefined, 'priority')
    if (level === 3) {
      const before = bankSite({ ...p, channel: priority }),
        after = bankSite(p)
      bank = { before, after, shifted: JSON.stringify(before) !== JSON.stringify(after) }
    }
    if (!legacy) {
      lower = channelTerrain(p, p.window, lower, undefined, 'lower')
      levels.push(measure(p, priority, lower))
    }
    parent = p
  }
  return { levels, bank: bank! }
}
const out = []
const test = process.argv.includes('--smoke')
for (const [k, c] of cases.slice(0, test ? 1 : cases.length).entries()) {
  const { seed, pattern, quality, group } = c
  const root = new Planet({ ...worldDefaults, seed, quality, pattern })
  root.advance(12)
  const { levels, bank } = inspect(root, false)
  const legacy = quality === 'standard' ? inspect(root, true).bank : null
  out.push({ seed, pattern, quality, group, levels, bank, legacy })
  console.log(
    k + 1,
    '/',
    cases.length,
    seed,
    levels[3].changed,
    levels[3].wet.priority.steep,
    levels[3].wet.joint.steep,
    bank.shifted || legacy?.shifted ? 'SHIFT' : 'ok',
  )
  if (test) console.log(JSON.stringify(levels.at(-1)))
}
if (!test) writeFileSync('validation/confluences.json', JSON.stringify({ cases: out }, null, 2) + '\n')
