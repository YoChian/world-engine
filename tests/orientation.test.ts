import assert from 'node:assert/strict'
import test from 'node:test'
import { makeMesh } from '../src/engine/mesh.ts'
import { Planet } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { Bearings, combine, crestAngles, orientation } from '../src/analysis/orientation.ts'
import { RAD } from '../src/planet/geo.ts'

test('Directional moments separate four, six and eight axes from isotropic samples', () => {
  for (const sides of [4, 6, 8, 360]) {
    const b = new Bearings()
    for (let k = 0; k < sides; k++) b.add((2 * Math.PI * k) / sides, 2)
    const stats = combine([b], 8)!
    for (const m of stats.moments) assert.ok(Math.abs(m.r - (m.k % sides === 0 ? 1 : 0)) < 1e-10)
    if (sides === 8) assert.equal(stats.near8, 1)
    if (sides === 360) assert.ok(Math.abs(stats.near8 - 6 / 45) < 0.024)
  }
  assert.equal(combine([new Bearings()]), null)
  const rows = Array.from({ length: 48 }, (_, i) => {
    const b = new Bearings()
    for (let j = 0; j < 30; j++) b.add((i * Math.PI) / 48)
    return b
  })
  for (const m of combine(rows, 128)!.moments) {
    assert.ok(m.r < 1e-10 && m.within > 0.99 && m.rotated95 > 0.1)
  }
})
test('Quadratic crest detection is invariant to terrain rotation and rejects flats and troughs', () => {
  const m = makeMesh(412, 2304, 48, 48)
  const land = new Uint8Array(m.n).fill(1)
  for (const angle of [0, 16, 45, 72, 90, 137, 178]) {
    const a = angle * RAD
    const z = Float64Array.from(land, (_, i) => {
      const x = m.xy[2 * i] - 24,
        y = m.xy[2 * i + 1] - 24
      const u = x * Math.cos(a) + y * Math.sin(a),
        v = -x * Math.sin(a) + y * Math.cos(a)
      return 100 + 0.1 * u - 0.25 * v * v
    })
    const peaks = crestAngles(m, z, land, 1)
    assert.ok(peaks.count > 14)
    for (const { cos, sin, k } of peaks.moments) {
      assert.ok(Math.abs(cos / peaks.weight - Math.cos(k * a)) < 1e-10)
      assert.ok(Math.abs(sin / peaks.weight - Math.sin(k * a)) < 1e-10)
    }
    assert.equal(
      crestAngles(
        m,
        z.map((v) => -v),
        land,
        1,
      ).count,
      0,
    )
  }
  assert.equal(crestAngles(m, new Float64Array(m.n), land, 1).count, 0)
})
test('An eight-bearing positive control recovers the snapped network on the sphere', () => {
  const p = new Planet({ ...worldDefaults, quality: 'quick' })
  p.advance(2)
  const { channels, ridges, snapped, bends, right } = orientation(p)
  assert.ok(ridges.count > 25 && channels.count > 250)
  assert.equal(snapped.count, channels.count)
  assert.equal(snapped.weight, channels.weight)
  assert.equal(snapped.near8, snapped.weight)
  assert.ok(channels.near8 < 0.24 * channels.weight)
  assert.ok(bends > 100 && right < bends)
})
