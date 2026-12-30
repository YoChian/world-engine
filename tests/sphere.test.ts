import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prng } from '../src/engine/mesh.ts'
import {
  EARTH,
  arc,
  basis,
  cross,
  direction,
  dot,
  minus,
  norm,
  place,
  plus,
  randomUnit,
  rotate,
  rotation,
  scale,
  unit,
  vec,
  windowProjection,
} from '../src/planet/geo.ts'
import { makeSphere, closest, blend, locate, mix } from '../src/planet/sphere.ts'
import { bands } from '../src/planet/noise.ts'

test('Spherical Voronoi cells close, have metric duals and oriented paired facets', () => {
  for (const n of [64, 4627]) {
    const m = makeSphere(1, n)
    assert.equal(m.triangles.length, 6 * n - 12)
    assert.equal(
      m.boundary.reduce((s, x) => s + x, 0),
      0,
    )
    assert.ok(Math.abs(m.area.reduce((s, x) => s + x, 0) / (4 * Math.PI * EARTH ** 2) - 1) < 1e-12)
    for (let i = 0; i < n; i++) {
      assert.ok(m.area[i] > 0)
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
        const j = m.neighbors[e]
        const k = m.neighbors.indexOf(i, m.offsets[j])
        assert.ok(k >= 0 && k < m.offsets[j + 1])
        assert.equal(m.lengths[k], m.lengths[e])
        assert.equal(m.dual[k], m.dual[e])
        assert.ok(m.dual[k] > 0)
        const f = m.left[e] * 3,
          a = vec(m.xyz, m.triangles[f]),
          b = vec(m.xyz, m.triangles[f + 1]),
          c = vec(m.xyz, m.triangles[f + 2])
        assert.ok(dot(a, cross(b, c)) > 0)
      }
    }
  }
})

test('Barycentric queries across ±180 and both poles agree with the input ray', () => {
  const m = makeSphere(18, 1500),
    r = prng(73),
    w = blend()
  let face = -1
  const p = (i: number) => vec(m.xyz, i)
  const probes = [
    ...Array.from({ length: 180 }, () => randomUnit(r)),
    p(541),
    p(78),
    direction({ lat: 0, lon: -180 }),
    direction({ lat: 0, lon: 180 }),
    direction({ lat: 90, lon: 79 }),
    direction({ lat: -90, lon: 21 }),
  ]
  for (const query of probes) {
    face = locate(m, query, w, face)
    const actual = unit(plus(plus(scale(p(w.i), w.a), scale(p(w.j), w.b)), scale(p(w.k), w.c)))
    assert.ok(arc(query, actual) < 1e-11)
    assert.ok(Math.min(w.a, w.b, w.c) >= 0)
    assert.ok(Math.abs(mix(w, m.area) - w.a * m.area[w.i] - w.b * m.area[w.j] - w.c * m.area[w.k]) < 0.01)
    const nearest = closest(m, query)
    for (let j = 0; j < m.n; j++) assert.ok(dot(p(nearest), query) >= dot(p(j), query) - 1e-13)
  }
})

test('Euler rotations are reversible; local map coordinates survive high latitudes and wrap', () => {
  const r = prng(19)
  const f = bands(42, 6)
  for (const lon of [-179.99, 179.99, 0, 42])
    for (const lat of [-90, -87, 0, 41.3, 90]) {
      const g = windowProjection({ lon, lat, radius: EARTH, width: 1200000, height: 900000 })
      for (let i = 0; i < 10; i++) {
        const x = r() * g.spec.width,
          y = r() * g.spec.height,
          p = g.fromXY(x, y)
        const a = randomUnit(r),
          angle = r() * 6
        const q = rotate(rotation(a, -angle), rotate(rotation(a, angle), p))
        assert.ok(norm(minus(p, q)) < 1e-13)
        const [u, v] = g.toXY(direction(place(q)))
        assert.ok(Math.abs(x - u) < 1e-6 && Math.abs(y - v) < 1e-6)
        assert.ok(Math.abs(f(p, 4) - f(q, 4)) < 1e-10)
      }
    }
  assert.ok(
    Math.abs(f(direction({ lon: -180, lat: 37 }), 23) - f(direction({ lon: 180, lat: 37 }), 23)) < 1e-10,
  )
})
test('Local tangent edge bearings do not prefer square or hexagonal grid directions', () => {
  const m = makeSphere(2026, 12000)
  for (const polar of [true, false]) {
    const sums = [4, 6, 8].map((k) => ({ k, x: 0, y: 0 }))
    let n = 0
    for (let i = 0; i < m.n; i++) {
      const p = vec(m.xyz, i)
      if (Math.abs(p[2]) > 0.78 !== polar) continue
      const { east, north } = basis(place(p))
      for (let e = m.offsets[i]; e < m.offsets[i + 1]; e++) {
        const q = vec(m.xyz, m.neighbors[e]),
          angle = Math.atan2(dot(q, east), dot(q, north))
        n++
        for (const s of sums) {
          s.x += Math.cos(angle * s.k)
          s.y += Math.sin(angle * s.k)
        }
      }
    }
    for (const s of sums) assert.ok(Math.hypot(s.x, s.y) / n < 0.045)
  }
})
