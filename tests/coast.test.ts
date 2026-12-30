import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CoastSurvey, lowlands, mouth } from '../src/analysis/coast.ts'
import { flowState } from '../src/engine/hydrology.ts'
import { frame } from '../src/atlas/frame.ts'
import { recipe, enter } from '../src/atlas/recipe.ts'
import { Grid } from '../src/cartography/grid.ts'
import { Texture } from '../src/cartography/texture.ts'
import { rivers, segmentEnds } from '../src/cartography/rivers.ts'
import { place } from '../src/planet/geo.ts'
import { YEAR } from '../src/engine/fields.ts'
import type { Mesh } from '../src/engine/mesh.ts'
import { Planet } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { Patch } from '../src/nesting/patch.ts'

test('Coastal sample matches an exhaustive metric distance search', () => {
  const w = new Planet(worldDefaults, 2600)
  w.advance(2)
  const p = new Patch(w, mouth(w)!, 1800)
  const { mesh: m, state: s, flow: f } = p
  const sites = lowlands(m, s.z, f, 52000, 570)
  assert.ok(sites.length > 0)
  const brute: number[] = []
  for (let i = 0; i < m.n; i++) {
    if (m.boundary[i] || s.z[i] <= 0 || s.z[i] > 570 || f.lakeFraction[i] > 0.5) continue
    for (let j = 0; j < m.n; j++)
      if (
        f.ocean[j] &&
        Math.hypot(m.xy[2 * i] - m.xy[2 * j], m.xy[2 * i + 1] - m.xy[2 * j + 1]) <= 52000
      ) {
        brute.push(i)
        break
      }
  }
  assert.deepEqual(sites, brute)
  assert.throws(() => lowlands(w.mesh, w.state.z, w.flow, 52000, 500))
})
test('Quick links in the atlas and CLI select the same shoreline intersection and skip dry rivers', () => {
  const w = new Planet(worldDefaults, 2600)
  w.advance(2)
  const focus = mouth(w)!
  assert.ok(focus)
  const r = recipe(worldDefaults, 2)
  const child = new Patch(w, focus, 1800)
  for (const p of [w, child]) {
    const map = new Texture(new Grid(p.mesh, 128)).draw(p, 'natural')
    const f = frame(p, p === w ? r : enter(r, focus, 0), map, 'natural', 1, true)
    assert.deepEqual(f.sites.coast, mouth(p))
    const candidates = rivers(p, Number.MIN_VALUE).filter((v) => v.primary && p.flow.ocean[v.j])
    const score = (v: (typeof candidates)[number]) => {
      if (!p.projection) return v.q
      const x = p.mesh.xy[v.i * 2] / p.mesh.width,
        y = p.mesh.xy[v.i * 2 + 1] / p.mesh.height
      return v.q * Math.min(1, Math.min(x, y, 1 - x, 1 - y) / 0.09)
    }
    const best = candidates.sort((a, b) => score(b) - score(a))[0]
    assert.ok(best && score(best) > 0)
    assert.deepEqual(f.sites.coast, place(segmentEnds(p, best)[1]))
  }
  const dry = new Planet({ ...worldDefaults, humidity: 0 }, 2200)
  const f = frame(
    dry,
    recipe(dry.config, 0),
    new Texture(new Grid(dry.mesh, 128)).draw(dry, 'height'),
    'height',
    1,
    true,
  )
  assert.equal(f.sites.coast, null)
  assert.equal(f.sites.river, null)
})
test('The survey separates reversion, remote mouth displacement and threshold disappearance', () => {
  const m: Mesh = {
    n: 3,
    width: 100,
    height: 10,
    offsets: Uint32Array.of(0, 2, 2, 2),
    xy: Float64Array.of(49, 0, 0, 8, 100, 8),
    neighbors: Uint32Array.of(1, 2),
    lengths: Float64Array.of(50, 52),
    area: Float64Array.of(500, 250, 250),
    triangles: Uint32Array.of(0, 1, 2),
    boundary: Uint8Array.of(0, 1, 1),
  }
  const f = flowState(3, 2),
    z = Float64Array.of(10, -2, -3)
  f.order.set([1, 2, 0])
  f.ocean.set([0, 1, 1])
  f.level.set([10, 0, 0])
  const survey = new CoastSurvey(m, [0], 1)
  const look = (edge: number, flow: number) => {
    f.weights.fill(0)
    f.weights[edge] = 1
    f.primaryEdge.set([edge, -1, -1])
    f.receiver.set([edge + 1, -1, -1])
    f.discharge[0] = flow * YEAR
    survey.observe(m, z, f)
  }
  look(0, 2)
  look(1, 2)
  look(0, 1.1)
  look(0, 0.8)
  look(0, 1.1)
  assert.equal(survey.result.active, 3)
  assert.equal(survey.result.repeated, 2)
  assert.equal(survey.result.switched, 2)
  assert.equal(survey.result.newMouth, 2)
  assert.equal(survey.result.returning, 1)
  assert.equal(survey.result.ended, 1)
  assert.equal(survey.result.visible, 3)
  assert.equal(survey.result.dropped, 3)
  assert.equal(survey.result.thresholdOnly, 1)
})
