import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialState } from '../src/engine/fields.ts'
import { EARTH, arc, dot, unit, plus, minus, rotate, vec } from '../src/planet/geo.ts'
import { makeSphere, closest } from '../src/planet/sphere.ts'
import {
  type Plate,
  PlateAtlas,
  crustState,
  relative,
  turn,
  oceanDepth,
  plates,
} from '../src/planet/plates.ts'
import { checkConfig, worldDefaults } from '../src/planet/settings.ts'
import { Tectonics } from '../src/planet/tectonics.ts'
import { type Contact, classify, forces, stresses } from '../src/planet/margins.ts'

test('Euler velocity conventions distinguish convergence, spreading and transform', () => {
  const a: Plate = { id: 0, origin: [0, 1, 0], axis: [0, 0, 1], speed: 32, bias: 0 }
  const b: Plate = { ...a, id: 1, speed: -27 }
  const rel = relative(a, b, [1, 0, 0], [0, 1, 0])
  assert.equal(rel.convergence, 59)
  assert.equal(rel.shear, 0)
  assert.equal(classify(59, 0, 1, 1), 'collision')
  assert.equal(classify(59, 0, 1, 0.1), 'subduction')
  assert.equal(classify(-59, 0, 0.1, 0), 'ridge')
  assert.equal(classify(-59, 0, 1, 0), 'rift')
  assert.equal(classify(8, 59, 1, 1), 'transform')
  assert.equal(classify(0, 0, 1, 1), 'stable')
  const p = rotate(turn(a, EARTH, 10), [1, 0, 0])
  assert.ok(Math.abs(arc(p, [1, 0, 0]) * EARTH - 320000) < 1e-6)
  assert.ok(oceanDepth(100) > oceanDepth(30) && oceanDepth(30) > oceanDepth(0))
  assert.ok(Math.abs(oceanDepth(70) - oceanDepth(69.99999)) < 2)
})

test('Subduction flexes the descending side and places arc volcanism across the trench', () => {
  const m = makeSphere(63, 4096),
    g = crustState(m.n),
    f = forces(m.n)
  const i = 358,
    j = m.neighbors[m.offsets[i]],
    p = vec(m.xyz, i),
    q = vec(m.xyz, j)
  const mid = unit(plus(p, q)),
    normal = unit(minus(q, p))
  for (let k = 0; k < m.n; k++) g.owner[k] = Number(dot(vec(m.xyz, k), normal) > 0)
  g.fold.fill(1)
  const b: Contact = {
    i,
    j,
    a: 0,
    b: 1,
    width: 300,
    point: mid,
    normal,
    convergence: 45,
    shear: 0,
    kind: 'subduction',
    lower: 0,
  }
  stresses(m, g, [b], f)
  assert.ok(f.flexure[i] < f.flexure[j] && f.flexure[j] < 0)
  assert.ok(f.arc[j] > 0)
  for (let k = 0; k < m.n; k++) if (g.owner[k] === 0) assert.equal(f.arc[k], 0)
})

test('Quiescent plates keep their outlines and do not grow orogens', () => {
  const c = { ...worldDefaults, motion: 0 }
  const m = makeSphere(41, 2200),
    t = new Tectonics(new PlateAtlas(m, c)),
    s = initialState(m.n)
  t.start(s)
  const old = t.crust.owner.slice(),
    continuity = t.crust.continental.slice()
  t.advance(s, 24)
  assert.deepEqual(t.crust.owner, old)
  assert.deepEqual(t.crust.continental, continuity)
  assert.ok(t.root.every((z) => z === 0))
  assert.ok(t.edges.every((e) => e.kind === 'stable'))
})
test('Rigid collective rotation transports the interior, including over longitude wraps', () => {
  const c = worldDefaults
  const m = makeSphere(41, 4400)
  const ps = plates(c).map((p) => ({ ...p, speed: 61, axis: [0, 0, 1] as [number, number, number] }))
  const atlas = new PlateAtlas(m, c, ps)
  const a = crustState(m.n),
    b = crustState(m.n)
  atlas.evaluate(0, a)
  atlas.evaluate(52, b)
  const r = turn(ps[0], m.radius, 52)
  let hit = 0,
    count = 0
  for (let i = 0; i < m.n; i++) {
    if (a.margin[i] < 1000) continue
    const j = closest(m, rotate(r, vec(m.xyz, i)), i)
    count++
    if (a.owner[i] === b.owner[j] && Math.abs(a.continental[i] - b.continental[j]) < 0.25) hit++
  }
  assert.ok(hit / count > 0.78)
  // Seeking does not diffuse the underlying plate mask.
  const again = crustState(m.n)
  atlas.evaluate(0, again)
  assert.deepEqual(a, again)
})

test('Moving lithosphere generates ocean floor, relief and accounts for all transported sediment', () => {
  const c = worldDefaults,
    m = makeSphere(2026, 4096),
    s = initialState(m.n),
    t = new Tectonics(new PlateAtlas(m, c))
  t.start(s)
  const initial = t.crust.owner.slice()
  for (let i = 0; i < m.n; i++) s.sediment[i] = 5 + (i % 21)
  const volume = () => s.sediment.reduce((sum, h, i) => sum + h * m.area[i], 0)
  const original = volume()
  let loss = 0
  for (let k = 0; k < 10; k++) loss += t.advance(s, 2)
  assert.ok(Math.abs(original - volume() - loss) < original * 1e-11 && loss > 0)
  assert.ok(t.root.some((h) => h > 1600))
  assert.ok(t.crust.owner.filter((id, i) => id !== initial[i]).length > m.n * 0.05)
  assert.ok(t.crust.newFloor.some((v, i) => v > 0.95 && t.crust.age[i] < 5))
  assert.ok(s.z.every(Number.isFinite))
})
test('Malformed generation settings fail early', () => {
  checkConfig(worldDefaults)
  assert.throws(() => checkConfig({ ...worldDefaults, sea: NaN }))
  assert.throws(() => checkConfig({ ...worldDefaults, plates: 1000 }))
  assert.throws(() => checkConfig({ ...worldDefaults, quality: 'toString' as 'quick' }))
})
