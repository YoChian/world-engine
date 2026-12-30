import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Camera, meshHit, projectedMesh, projector, type Tile } from '../src/atlas/camera.ts'
import { frame } from '../src/atlas/frame.ts'
import { recipe } from '../src/atlas/recipe.ts'
import { readSite } from '../src/atlas/probe.ts'
import { Grid } from '../src/cartography/grid.ts'
import { Texture } from '../src/cartography/texture.ts'
import { direction, place, arc, EARTH, windowProjection } from '../src/planet/geo.ts'
import { Planet } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'

const box = { x: 105, y: 42, width: 625, height: 490 }
test('Globe selection, back face rejection, anchored zoom near poles and the date line', () => {
  const c = new Camera()
  c.box = box
  for (const center of [
    { lon: 127, lat: 90 },
    { lon: 18, lat: -89.5 },
    { lon: -179, lat: 72 },
    { lon: 179.999, lat: 8 },
  ]) {
    c.reset()
    c.center = { ...center }
    const { cx, cy, size } = c.scene()
    const opposite = place(direction(center).map((x) => -x) as [number, number, number])
    assert.equal(c.screen(opposite), null)
    assert.equal(c.pick({ x: cx + 0.6 * size, y: cy }), null)
    for (const [u, v] of [
      [0.15, 0.2],
      [0, 0],
      [-0.25, -0.12],
      [0.41, 0.06],
    ]) {
      c.center = { ...center }
      c.zoom = 1
      const screen = { x: cx + u * size, y: cy + v * size }
      const a = c.pick(screen)!
      const p = c.screen(a)!
      assert.ok(Math.hypot(p.x - screen.x, p.y - screen.y) < 1e-7)
      c.changeZoom(1.5, screen)
      const b = c.pick(screen)!
      assert.ok(arc(direction(a), direction(b)) < 1e-9, JSON.stringify({ center, u, v, a, b }))
    }
  }
})
test('Planar inverse, edge picks and cursor-centred zoom use the active projection', () => {
  const c = new Camera()
  c.mode = 'flat'
  c.box = box
  for (const p of [
    undefined,
    windowProjection({ lon: 175, lat: 85, width: 1200000, height: 900000, radius: EARTH }),
  ]) {
    c.plane = p
    c.reset()
    const { cx, cy, size, aspect } = c.scene()
    for (const [u, v] of [
      [0, 0],
      [0.29, 0.8],
      [0.5, 0.5],
      [0.995, 0.005],
    ]) {
      const sample = c.at(u, v),
        q = c.screen(sample)!
      assert.ok(Math.abs(q.x - (cx + (u - 0.5) * size)) < 1e-6)
      assert.ok(Math.abs(q.y - (cy + ((v - 0.5) * size) / aspect)) < 1e-6)
    }
    const anchor = { x: cx - size * 0.17, y: cy + size * 0.14 }
    const target = c.pick(anchor)!
    c.changeZoom(2, anchor)
    assert.ok(arc(direction(target), direction(c.pick(anchor)!)) < 1e-9)
  }
})
test('Perspective picks use the nearest triangle and undo perspective for barycentric interpolation', () => {
  const c = new Camera()
  c.box = box
  c.mode = 'terrain'
  c.yaw = 0
  c.tilt = 0.9
  c.vertical = 1
  const tile: Tile = {
    vertices: Float32Array.of(0.1, 0.1, -0.1, 0.85, 0.1, 0, 0.45, 0.95, 0.2),
    min: -10,
    max: 20,
    water: false,
    zero: 0,
    scale: 0.01,
    limit: 3,
  }
  const g = projectedMesh(c, tile, Uint32Array.of(0, 1, 2))
  const target = projector(c)(
    0.1 * 0.2 + 0.85 * 0.35 + 0.45 * 0.45,
    0.1 * 0.55 + 0.95 * 0.45,
    0.2 * 0.45 - 0.1 * 0.2,
  )
  const hit = meshHit(g, target.x, target.y)!
  assert.ok(Math.abs(hit.x - (0.1 * 0.2 + 0.85 * 0.35 + 0.45 * 0.45)) < 1e-6)
  assert.ok(Math.abs(hit.y - (0.1 * 0.55 + 0.95 * 0.45)) < 1e-6)
  const same = {
    ...g,
    points: Float32Array.of(0, 0, 1, 2, 0, 1, 0, 2, 1, 0, 0, 2, 2, 0, 2, 0, 2, 2),
    vertices: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0.5, 0.1, 1, 0.5, 0.1, 0.5, 1, 0.1),
    indices: Uint32Array.of(3, 4, 5, 0, 1, 2),
  }
  const front = meshHit(same, 0.5, 0.5)!
  assert.equal(front.inv, 2)
  assert.equal(front.x, 0.625)
  assert.equal(meshHit(same, 3, 3), null)
})
test('Plate colours, point lookup and Voronoi ownership agree with exhaustive spherical distance', () => {
  const p = new Planet(worldDefaults, 1800),
    grid = new Grid(p.mesh, 160)
  const map = new Texture(grid).draw(p, 'plates', false),
    f = frame(p, recipe(worldDefaults, 0), map, 'plates', 1, false)
  const c = new Camera(),
    cells = grid.voronoi(),
    m = p.mesh
  assert.equal(cells, grid.voronoi())
  for (let k = 2; k < cells.length; k += 177) {
    const site = c.at(
      ((k % grid.width) + 0.5) / grid.width,
      (Math.floor(k / grid.width) + 0.5) / grid.height,
    )
    const v = direction(site)
    let near = 0,
      best = -Infinity
    for (let i = 0; i < m.n; i++) {
      const d = m.xyz[i * 3] * v[0] + m.xyz[i * 3 + 1] * v[1] + m.xyz[i * 3 + 2] * v[2]
      if (d > best) {
        near = i
        best = d
      }
    }
    assert.equal(cells[k], near)
    assert.equal(readSite(f, c, site)?.plate, p.tectonics.crust.owner[near] + 1)
  }
  assert.equal(readSite(f, c, { lon: NaN, lat: 0 }), null)
})
