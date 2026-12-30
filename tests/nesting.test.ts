import assert from 'node:assert/strict'
import { test } from 'node:test'
import { relaxMesh } from '../src/engine/mesh.ts'
import { initialState, surface, YEAR, defaults } from '../src/engine/fields.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { Planet, balance, statistics, checkBalance } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { climateState } from '../src/planet/climate.ts'
import { EARTH, place, arc, direction, windowProjection } from '../src/planet/geo.ts'
import { littoral, globeHeight, shoreline } from '../src/planet/interpolation.ts'
import { type Domain, clip, planarLocator, nodePosition, plan } from '../src/nesting/window.ts'
import { blend, mix } from '../src/planet/sphere.ts'
import { Patch } from '../src/nesting/patch.ts'
import { transit } from '../src/nesting/inspect.ts'
import { crossings } from '../src/nesting/transfer.ts'
import { basinFloor } from '../src/nesting/fields.ts'

function through(): Domain {
  const w = 1200000,
    h = 900000
  const m = relaxMesh(
    Float64Array.of(0, 0, w, 0, w, h, 0, h, 0.4 * w, 0.5 * h, 0.6 * w, 0.5 * h, w, 0.5 * h, 0, 0.5 * h),
    w,
    h,
    0,
  )
  m.boundary.fill(1)
  m.boundary[4] = m.boundary[5] = 0
  const state = initialState(m.n),
    climate = climateState(m.n),
    flow = flowState(m.n)
  state.bed.set([610, 650, 685, 630, 240, 120, 4, 510])
  state.rainfall.fill(600)
  state.resistance.fill(1)
  surface(state)
  climate.temp.fill(18)
  climate.windE.fill(3)
  const waterInput = new Float64Array(m.n),
    sedimentInput = new Float64Array(m.n)
  waterInput[4] = 850 * YEAR
  sedimentInput[4] = 45670
  route(m, state.z, state.runoff, flow, 'channels', state, { inflow: waterInput })
  assert.equal(flow.receiver[4], 5)
  return {
    mesh: m,
    state,
    flow,
    climate,
    waterInput,
    sedimentInput,
    dt: 12500,
    level: 1,
    projection: windowProjection({ lon: 179.9, lat: 62, radius: EARTH, width: w, height: h }),
    spacing: 240000,
    params: { ...defaults, erodibility: 0 },
    balance: balance(),
    config: worldDefaults,
  }
}
test('A subgrid estuary keeps the marine outlet at its merged anchor for every time step', () => {
  const parent = through()
  const { state: s, mesh: m, flow: f } = parent
  s.bed[5] = 0.0000069
  s.bed[6] = -2900
  surface(s)
  route(m, s.z, s.runoff, f, 'channels', s, { inflow: parent.waterInput })
  assert.equal(f.receiver[5], 6)
  const p = new Patch(parent, place(nodePosition(parent, 5)), 1600)
  const mouth = p.reaches.find((r) => r.collapsedMouth)!
  assert.ok(mouth && mouth.a.site === mouth.b.site && !mouth.trunk)
  assert.equal(p.mesh.boundary[mouth.a.site], 1)
  assert.ok(p.audit().estuaries.outlets > 0)
  assert.ok(transit(p).segments > 0)
  for (let k = 0; k <= 64; k++) {
    if (k) p.advance()
    const result = transit(p)
    assert.equal(result.connected, result.segments)
    assert.ok(result.traces.every((t) => t.arrived))
    assert.equal(p.flow.ocean[mouth.a.site], 1)
    assert.equal(p.audit().estuaries.isolated, 0)
    assert.equal(p.audit().drop, 0)
    checkBalance(statistics(p))
  }
  // The old single-point outlet would have passed the receiver and ocean
  // checks above. Breaking the negative-depth corridor must fail this one.
  const k = mouth.b.site
  for (let e = p.mesh.offsets[k]; e < p.mesh.offsets[k + 1]; e++) p.state.z[p.mesh.neighbors[e]] = 1
  assert.equal(p.flow.ocean[k], 1)
  assert.ok(p.audit().estuaries.isolated >= 1)
})
test('Directed clipping, dateline window and shelf model preserve endpoints', () => {
  assert.deepEqual(clip(15, 3, -5, 3, 10, 10), [0.25, 0.75])
  assert.deepEqual(clip(-2, -2, 2, 2, 10, 10), [0.5, 1])
  assert.equal(clip(15, 5, 16, 4, 10, 10), null)
  assert.ok(shoreline(150, -4000) > 0.2)
  assert.ok(Math.abs(littoral(150, -4000, 1 - 1e-5) + 4000) < 1e-5)
  assert.ok(Math.abs(littoral(150, -4000, shoreline(150, -4000))) < 1e-10)
  const w = blend()
  w.j = 1
  for (const f of [0, 0.1, 0.5, 0.84, 1]) {
    w.a = 1 - f
    w.b = f
    assert.ok(Math.abs(globeHeight(w, [150, -4000]) - littoral(150, -4000, f)) < 1e-9)
  }
})

test('Seafloor interpolation removes narrow spikes but holds the rim, coast and coarse anchors', () => {
  const m = through().mesh
  const h = Float64Array.of(-1000, -1000, -1000, -1000, -1700, -1000, 50, -25)
  const pin = Float64Array.of(0, 0, 0, 0, 1, 0, 1, 1)
  const z = basinFloor(m, h, pin)
  assert.ok(z[4] > h[4] && z[4] < -1000)
  for (let i = 0; i < h.length; i++) if (i !== 4) assert.equal(z[i], h[i])
})

test('A through river reaches its prescribed exit after erosion, with no extra upstream supply', () => {
  const parent = through()
  const seed = parent.state.bed.slice()
  const origin = { lon: 179.9, lat: 62 }
  const p = new Patch(parent, origin, 3600)
  assert.equal(p.reaches.filter((r) => r.trunk).length, 1)
  assert.equal(p.flow.external, 850 * YEAR)
  assert.ok(p.audit().sediment > 0)
  assert.deepEqual(seed, parent.state.bed)
  const c = p.snapshot()
  for (const steps of [0, 8, 12]) {
    p.advance(steps)
    checkBalance(statistics(p))
    const t = transit(p)
    assert.equal(t.traces.length, 1)
    assert.equal(t.traces[0].arrived, true)
    assert.ok(t.furthest >= p.mesh.width)
    assert.equal(p.audit().active, p.audit().proposed)
    assert.ok(p.audit().margin < 1e-8 && p.audit().rainError < 1e-11)
  }
  const end = p.snapshot()
  p.restore(c)
  p.advance(20)
  assert.deepEqual(p.snapshot(), end)
  const at = transit(p).traces[0].start
  const child = new Patch(p, place(nodePosition(p, at)), 3000)
  const points = child.reaches.filter((r) => r.edge === -1)
  assert.equal(points.length, 1)
  assert.equal(points[0].q, 850 * YEAR)
  assert.equal(points[0].sediment, p.sedimentInput[at])
  assert.ok(transit(child).traces[0].arrived)
  child.advance(3)
  checkBalance(statistics(child))
})
test('Polar child windows cover every corner, including a selected boundary point', () => {
  const p = new Planet({ ...worldDefaults, seed: 814 }, 2400)
  for (const where of [
    { lon: 13, lat: 90 },
    { lon: -179.99, lat: -89.8 },
  ]) {
    const region = new Patch(p, where, 1400)
    const { width, height } = region.mesh
    const w = blend(),
      get = planarLocator(region.mesh)
    for (const x of [0, width])
      for (const y of [0, height]) {
        assert.ok(get(x, y, w))
        assert.ok(Number.isFinite(mix(w, region.state.z)))
        const a = region.projection.fromXY(x, y)
        const child = plan(region, place(a), EARTH)
        const [u, v] = child.projection.toXY(a)
        assert.ok(
          u >= -1e-6 && v >= -1e-6 && u <= child.spec.width + 1e-6 && v <= child.spec.height + 1e-6,
        )
        assert.ok(arc(child.projection.fromXY(u, v), a) < 1e-11)
      }
    checkBalance(statistics(region))
  }
})
test('A large river crosses its inherited lake to the coast instead of immediately leaking out', () => {
  const p = new Planet({ ...worldDefaults, quality: 'quick' })
  p.advance(12)
  const site = { lon: 83.69935387579032, lat: 6.570296962787334 }
  const win = plan(p, site, EARTH)
  const before = p.snapshot()
  const reaches = crossings(p, win)
  assert.deepEqual(p.snapshot(), before)
  assert.ok(reaches.some((r) => r.trunk && r.submerged && r.incoming && r.q > 40000 * YEAR))
  const a = new Patch(p, site)
  a.advance(16)
  const main = transit(a).traces[0]
  assert.ok(main.arrived && main.distance > 600000 && main.q > 40000)
  assert.ok(a.flow.ocean[main.expected] || a.state.z[main.expected] < 1e-5)
  assert.ok(arc(direction(site), a.projection.fromXY(600000, 450000)) < 1e-12)
  checkBalance(statistics(a))
})
