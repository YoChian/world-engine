import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Mesh } from '../src/engine/mesh.ts'
import { flowState } from '../src/engine/hydrology.ts'
import { initialState, defaults } from '../src/engine/fields.ts'
import { climateState } from '../src/planet/climate.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { Planet, balance } from '../src/planet/world.ts'
import { windowProjection, EARTH } from '../src/planet/geo.ts'
import type { Domain } from '../src/nesting/window.ts'
import { Patch } from '../src/nesting/patch.ts'
import { riverSite } from '../src/nesting/inspect.ts'
import { upstream, drainage } from '../src/analysis/drainage.ts'
function fork(): Domain {
  const mesh: Mesh = {
    n: 5,
    width: 4,
    height: 4,
    xy: Float64Array.of(0, 2, 1, 1, 1, 3, 3, 2, 4, 2),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 2, 3, 5, 6, 6),
    neighbors: Uint32Array.of(1, 2, 3, 3, 4, 4),
    lengths: Float64Array.of(1.4, 1.4, 2.2, 2.2, 3.2, 1),
    area: Float64Array.of(10, 2, 4, 5, 2),
    boundary: Uint8Array.of(0, 0, 0, 0, 1),
  }
  const f = flowState(5, 6),
    s = initialState(5)
  f.order.set([4, 3, 1, 2, 0])
  f.discharge.set([20, 12, 10, 22, 27])
  f.weights.set([0.7, 0.3, 1, 0.5, 0.5, 1])
  f.receiver.set([1, 3, 3, 4, -1])
  f.primaryEdge.set([0, 2, 3, 5, -1])
  f.absorbed[1] = 4
  s.runoff.fill(1)
  s.z.set([25, 17, 18, 10, -10])
  f.level.set([25, 17, 18, 10, 0])
  f.ocean[4] = 1
  return {
    mesh,
    flow: f,
    state: s,
    climate: climateState(5),
    config: worldDefaults,
    params: defaults,
    spacing: 1,
    dt: 1,
    balance: balance(),
    waterInput: Float64Array.of(10, 0, 0, 0, 0),
    level: 1,
    projection: windowProjection({ width: 4, height: 4, radius: EARTH, lon: 0, lat: 0 }),
  }
}
const close = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), a + ' != ' + b)
test('A split, partial return and lake losses yield fractional catchment weights without double counting', () => {
  const p = fork(),
    a = drainage(p, 3)
  close(a.fraction[0], 0.85)
  close(a.delivery[0], 0.675)
  close(a.area, 17.5)
  close(a.local, 15.25)
  close(a.external, 6.75)
  close(a.absorbed, 4)
  close(a.residual, 0)
  close(a.measured, 22)
  close(upstream(p, 4).area, 21)
  close(upstream(p, 4).measured, 27)
  close(upstream(p, 1).measured, 12)
  assert.deepEqual(
    a.stations.map((x) => x.node),
    [0, 1, 3, 4],
  )
  assert.equal(a.destination, 'sea')
  assert.equal(a.selected, 2)
  close(a.downstream, 0.5)
  close(a.stations.at(-1)!.surface, 0)
  close(a.points.at(-2)!, 3.5 / 4)
  assert.throws(() => upstream(p, 9))
  assert.throws(() => upstream(p, 1.5))
})
test('Loss at a terminal lake is retained even when there is no throughflow', () => {
  const p = fork(),
    f = p.flow
  f.discharge[3] = 0
  f.absorbed[3] = 22
  f.discharge[4] = 5
  const a = drainage(p, 3)
  close(a.area, 17.5)
  close(a.absorbed, 26)
  close(a.external + a.local, 0)
  assert.equal(a.destination, 'terminal')
  assert.equal(a.downstream, 0)
  assert.equal(a.stations.at(-1)?.node, 3)
})
test('Fractional attribution reassembles observed flux including imported water across model levels', () => {
  const world = new Planet(worldDefaults, 3100)
  world.advance(4)
  let p: Planet | Patch = world
  for (let level = 0; level <= 3; level++) {
    const m: Mesh = p.mesh
    const f = p.flow
    const prior: ReturnType<Patch['snapshot']> | ReturnType<Planet['snapshot']> = p.snapshot()
    const targets: number[] = [
      0,
      Math.floor(m.n / 2),
      ...f.order.filter((i) => f.absorbed[i] > 0).slice(0, 2),
      f.discharge.indexOf(Math.max(...f.discharge)),
    ]
    for (const g of targets) {
      const a = drainage(p, g)
      close(a.local + a.external, f.discharge[g])
      assert.ok(a.area >= 0 && a.area <= m.area.reduce((a, b) => a + b, 0))
      assert.ok(a.delivery.every((v, i) => v >= 0 && v <= a.fraction[i] + 1e-12 && v <= 1 + 1e-12))
      assert.equal(a.points.length, 4 * (a.stations.length - 1))
      assert.equal(a.stations[a.selected].node, g)
      assert.ok(a.stations.every((v, i) => !i || v.distance >= a.stations[i - 1].distance))
      assert.equal(new Set(a.stations.map((v) => v.node)).size, a.stations.length)
    }
    assert.deepEqual(p.snapshot(), prior)
    if (level === 3) break
    p = new Patch(p, riverSite(p)!, 1800)
    p.advance(3)
  }
})
