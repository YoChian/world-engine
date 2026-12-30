import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Mesh } from '../src/engine/mesh.ts'
import { defaults, initialState, YEAR } from '../src/engine/fields.ts'
import { flowState, route } from '../src/engine/hydrology.ts'
import { channelDepth, rememberChannels } from '../src/engine/channels.ts'
import { Model } from '../src/engine/model.ts'

// 0 → 1 → 3 is the old course (300 m). 0 → 2 → 4 is lower and normally shorter (150 m).
function valley() {
  const m: Mesh = {
    n: 5,
    width: 300,
    height: 150,
    xy: Float64Array.of(0, 0, 100, 0, 0, 50, 300, 0, 0, 150),
    triangles: new Uint32Array(),
    offsets: Uint32Array.of(0, 2, 4, 6, 7, 8),
    neighbors: Uint32Array.of(1, 2, 0, 3, 0, 4, 1, 2),
    lengths: Float64Array.of(100, 50, 100, 200, 50, 100, 200, 100),
    boundary: Uint8Array.of(0, 0, 0, 1, 1),
    area: new Float64Array(5).fill(1),
  }
  const s = initialState(5),
    f = flowState(5)
  s.z.set([10, 9, 8, 0, 0])
  s.runoff[0] = YEAR
  s.channelTo[0] = 1
  s.channelLow[0] = 10
  function update() {
    route(m, s.z, s.runoff, f, 'channels', s)
    assert.ok(Math.abs(f.input - f.output) < 1e-6)
    assert.ok(Math.abs(f.weights[0] + f.weights[1] - 1) < 1e-12)
  }
  return { m, s, f, update }
}

test('an open channel persists through a steeper shortcut until the bed aggrades', () => {
  const { m, s, f, update } = valley()
  update()
  assert.equal(f.receiver[0], 1)
  assert.ok(f.weights[0] > 0.5 && f.weights[1] > 0)
  assert.equal(f.distance[0], 300)
  s.channelLow[0] -= channelDepth
  s.uplifted[0] = channelDepth
  update()
  assert.equal(f.receiver[0], 1, 'tectonic uplift alone is not sediment accumulation')
  s.uplifted[0] = 0
  update()
  assert.equal(f.receiver[0], 2)
  assert.equal(f.distance[0], 150)
  assert.equal(f.avulsed[0], 1)
  assert.equal(s.avulsions, 0)
  rememberChannels(m, s, f)
  assert.equal(s.avulsions, 1)
  assert.equal(s.blocked, 0)
  assert.equal(s.channelLow[0], 10)
  update()
  assert.equal(f.avulsed[0], 0)
})

test('a shorter first edge alone is insufficient, and sea cells do not represent floodplains', () => {
  const { m, s, f, update } = valley()
  s.channelLow[0] -= 2 * channelDepth
  m.xy[9] = 450
  m.lengths[5] = m.lengths[7] = 400
  update()
  assert.equal(f.receiver[0], 1)
  assert.equal(f.distance[2], 400)
  s.z[2] = -1
  update()
  assert.equal(f.ocean[2], 1)
  assert.equal(f.receiver[0], 1)
  assert.equal(f.avulsed[0], 0)
})

test('a blocked channel is abandoned immediately, with no uphill leakage or false avulsion', () => {
  const { m, s, f, update } = valley()
  s.z[1] = 11
  update()
  assert.equal(f.receiver[0], 2)
  assert.equal(f.weights[0], 0)
  rememberChannels(m, s, f)
  assert.equal(s.avulsions, 0)
  assert.equal(s.blocked, 1)
  s.runoff.fill(0)
  update()
  rememberChannels(m, s, f)
  assert.ok(s.channelTo.every((j) => j === -1))
  assert.equal(f.output, 0)
})

test('channel history survives seeks and inspection has no side effects', () => {
  const m = new Model({ ...defaults, routing: 'channels' }, 3500)
  m.advance(35)
  const before = m.snapshot()
  assert.ok(before.channelTo.some((j) => j >= 0))
  m.refresh()
  m.refresh()
  assert.deepEqual(m.snapshot(), before)
  m.advance(50)
  const after = m.snapshot(),
    weights = m.flow.weights.slice()
  m.restore(before)
  for (let k = 0; k < 50; k++) m.advance()
  assert.deepEqual(m.snapshot(), after)
  assert.deepEqual(m.flow.weights, weights)
  const { mesh: g, flow: f } = m
  const seen = new Set<number>()
  for (const i of f.order) {
    let sum = 0
    for (let e = g.offsets[i]; e < g.offsets[i + 1]; e++) {
      if (!f.weights[e]) continue
      assert.ok(seen.has(g.neighbors[e]))
      assert.ok(f.weights[e] <= f.weights[f.primaryEdge[i]])
      sum += f.weights[e]
    }
    assert.ok(Math.abs(sum - (f.receiver[i] < 0 ? 0 : 1)) < 1e-12)
    seen.add(i)
  }
})
