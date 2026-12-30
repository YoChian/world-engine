import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Planet } from '../src/planet/world.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { blend, mix } from '../src/planet/sphere.ts'
import { type Domain, planarLocator, nodePosition } from '../src/nesting/window.ts'
import { place } from '../src/planet/geo.ts'
import { Patch } from '../src/nesting/patch.ts'
import { riverSite, bankSite } from '../src/nesting/inspect.ts'
import {
  channelTerrain,
  outside,
  profile,
  section,
  supported,
  widthScale,
  widthExponent,
} from '../src/nesting/section.ts'
import { frame } from '../src/atlas/frame.ts'
import { recipe, enter } from '../src/atlas/recipe.ts'
import { Camera, buildTile } from '../src/atlas/camera.ts'
import { readSite } from '../src/atlas/probe.ts'
import { Grid } from '../src/cartography/grid.ts'
import { Texture } from '../src/cartography/texture.ts'
import { terrainGLB } from '../src/export/mesh.ts'
import { vertexColors } from '../src/cartography/colors.ts'

function sample() {
  let model: Planet | Patch = new Planet(worldDefaults, 2500)
  model.advance(2)
  let r = recipe(worldDefaults, 2)
  const levels: Patch[] = []
  for (let level = 1; level <= 4; level++) {
    const where = level === 4 ? bankSite(model)! : riverSite(model)!
    assert.ok(where)
    r = enter(r, where, 2)
    const child: Patch = new Patch(model, where, 1400)
    child.advance(2)
    levels.push(child)
    model = child
  }
  return { parent: levels[2], tile: levels[3], r }
}
const { parent, tile, r } = sample()
test('Width reproduces the selected station calibration and flags extrapolation', () => {
  const fit = JSON.parse(readFileSync(new URL('../validation/hydraulic.json', import.meta.url), 'utf8'))
  assert.equal(widthScale, Math.exp(fit.selected.width[0]))
  assert.equal(widthExponent, fit.selected.width[1])
  const [lo, hi] = fit.trainRange_m3_s
  assert.ok(supported(lo) && supported(hi) && !supported(lo * 0.99) && !supported(hi * 1.01))
  assert.deepEqual(section(0), { width: 0, depth: 0 })
  const n = 10000
  let mean = 0
  for (let k = 0; k < n; k++) mean += profile((k + 0.5) / n) / n
  assert.ok(Math.abs(mean - 1) < 1e-7)
  assert.ok(profile(-1) === 0 && profile(1) === 0 && profile(1.1) === 0)
})
function flatChannel() {
  const n = tile.mesh.n,
    blank = () => new Float64Array(n),
    z = blank().fill(100)
  const p: Domain = {
    ...tile,
    state: { ...tile.state, z },
    flow: { ...tile.flow, ocean: new Uint8Array(n), lakeDepth: blank(), lakeFraction: blank() },
  }
  return p
}
test('Synthetic straight reach respects width, depth, stage, banks and dry ground', () => {
  const { mesh: m, window: win } = tile
  const p = flatChannel()
  const { n } = m
  const { z } = p.state
  const line = { x: -200, u: m.width + 200, h: 100, z: 100, y: 450, v: 450, q: 600 }
  const { width, depth } = section(line.q)
  const terrain = channelTerrain(p, win, undefined, [line])
  let wet = 0
  for (let i = 0; i < n; i++) {
    const y = m.xy[2 * i + 1]
    const ideal = depth * profile((y - 450) / (width * 0.5))
    assert.ok(Math.abs(terrain.water[i] - ideal) < 1e-6)
    assert.ok(Math.abs(terrain.bed[i] + terrain.water[i] - 100) < 1e-8)
    assert.equal(z[i], 100)
    if (ideal > 0) wet++
  }
  assert.ok(wet > 100 && wet < n / 2)
  assert.ok(Math.abs(terrain.area / (width * m.width) - 1) < 0.08)
  assert.ok(Math.abs(terrain.volume / (width * m.width * depth) - 1) < 0.08)
  const twice = channelTerrain(p, win, undefined, [line, line])
  assert.deepEqual(terrain.bed, twice.bed)
  assert.equal(terrain.volume, twice.volume)
  z.fill(100 + depth)
  const walls = channelTerrain(p, win, undefined, [line])
  assert.ok(walls.area < terrain.area && walls.area > terrain.area * 0.5)
  p.flow.ocean.fill(1)
  assert.equal(channelTerrain(p, win, undefined, [line]).area, 0)
})
test('A lower tributary bed remains open through a shallow main-stem bank, independent of line order', () => {
  const p = flatChannel(),
    win = tile.window
  const main = { x: -200, u: 1400, h: 100, z: 100, y: 500, v: 500, q: 5000 }
  const side = { x: 600, u: 600, h: 100, z: 100, y: -200, v: 500, q: 480 }
  const tr = (lines: (typeof main)[]) => channelTerrain(p, win, undefined, lines)
  const a = tr([main]),
    b = tr([side]),
    c = tr([main, side])
  const old = channelTerrain(p, win, undefined, [main, side], 'priority')
  const reverse = tr([side, main, side])
  let cut = 0,
    former = 0
  for (let i = 0; i < p.mesh.n; i++) {
    const lowest = Math.min(a.bed[i], b.bed[i])
    assert.ok(Math.abs(c.bed[i] - lowest) < 1e-7)
    assert.ok(Math.abs(c.bed[i] + c.water[i] - 100) < 1e-7)
    assert.equal(c.flux[i], old.flux[i])
    assert.equal(c.water[i] > 0, old.water[i] > 0)
    if (c.bed[i] < old.bed[i] - 1e-6) cut++
    former = Math.max(former, old.bed[i] - lowest)
  }
  assert.ok(cut > 0 && former > 1)
  assert.deepEqual(reverse.bed, c.bed)
  assert.deepEqual(reverse.water, c.water)
  assert.ok(c.volume <= a.volume + b.volume + 1e-6)
})
test('Incision and water depth must be supported by the same incoming section', () => {
  const p = flatChannel()
  const { n, xy } = p.mesh
  let i = 0
  for (let k = 0; k < n; k++) if (Math.abs(xy[k * 2 + 1] - 450) < Math.abs(xy[i * 2 + 1] - 450)) i = k
  const y = xy[i * 2 + 1]
  const line = (q: number, h: number, offset = 0) => ({
    x: -200,
    u: 1400,
    y: y + offset,
    v: y + offset,
    h,
    z: h,
    q,
  })
  const main = line(5000, 100, 0.497 * section(5000).width)
  const shallow = line(60, 100 - section(60).depth * 1.25)
  const high = line(300, 100 + section(300).depth * 1.2)
  const lines = [main, shallow, high]
  const at = (...swaths: typeof lines) => channelTerrain(p, tile.window, undefined, swaths)
  const a = at(shallow),
    b = at(high),
    c = at(...lines)
  assert.ok(a.bed[i] < b.bed[i] && a.water[i] < b.water[i])
  const separate = Math.min(100 - a.bed[i], b.water[i])
  assert.ok(separate > c.water[i] + 1)
  assert.ok(Math.abs(c.water[i] - a.water[i]) < 1e-7)
  assert.ok(Math.abs(c.bed[i] + c.water[i] - 100) < 1e-7)
  assert.equal(c.flux[i], 5000)
  p.flow.lakeFraction[i] = 1
  p.flow.lakeDepth[i] = 20
  const protectedBed = at(...lines)
  assert.equal(protectedBed.bed[i], 100)
  assert.equal(protectedBed.water[i], 0)
})
test('Splitting a sloping reach does not import artificially deep water from a downstream slice', () => {
  const p = flatChannel(),
    win = tile.window
  const h = (x: number) => 110 - 0.02 * x
  const make = (x: number, u: number) => ({ x, u, y: 450, v: 450, h: h(x), z: h(u), q: 1600 })
  for (let i = 0; i < p.mesh.n; i++) p.state.z[i] = h(p.mesh.xy[2 * i])
  const ideal = channelTerrain(p, win, undefined, [make(-200, 1400)])
  const parts = Array.from({ length: 32 }, (_, i) => make(50 * i - 200, 50 * i - 150))
  const actual = channelTerrain(p, win, undefined, parts)
  const simple = channelTerrain(p, win, undefined, parts, 'lower')
  let max = 0,
    lower = 0
  for (let i = 0; i < p.mesh.n; i++) {
    max = Math.max(
      max,
      Math.abs(actual.water[i] - ideal.water[i]),
      Math.abs(actual.bed[i] - ideal.bed[i]),
    )
    lower = Math.max(lower, ideal.bed[i] - simple.bed[i])
  }
  assert.ok(max < 1e-7, 'split grade changed by ' + max)
  assert.ok(lower > 0.1)
})
test('Centreline beyond a tile can still cover the bank, interior axes are not duplicated', () => {
  const win = tile.window,
    {
      x0,
      y0,
      spec: { width: w, height: h },
    } = win
  const a = { x: x0 - 10, u: x0 - 10, y: y0 - 1, v: y0 + h + 1, h: 112, z: 96, q: 700 }
  assert.equal(outside([a], win).length, 1)
  assert.equal(outside([{ ...a, x: x0 - 5000, u: x0 - 5000 }], win).length, 0)
  const pieces = outside([{ ...a, x: x0 + w / 2, u: x0 + w / 2 }], win)
  assert.equal(pieces.length, 2)
  assert.ok(Math.abs(pieces[0].v) < 1e-7 && Math.abs(pieces[1].y - h) < 1e-7)
  assert.ok(pieces[0].z > pieces[1].h)
  assert.deepEqual(outside([{ ...a, x: x0 + 300, u: x0 + 500, y: y0 + 100, v: y0 + 400 }], win), [])
})
test('Refinement preserves parent bed and depth on every rim point and leaves mass budgets untouched', () => {
  const find = planarLocator(parent.mesh),
    w = blend()
  const snapshot = tile.snapshot()
  const {
    mesh: m,
    rim,
    window: { x0, y0 },
  } = tile
  const copy = tile.channel
  let wet = 0
  for (let i = 0; i < m.n; i++) {
    assert.ok(copy.bed[i] <= tile.state.z[i] && copy.water[i] >= 0)
    if (!rim[i]) continue
    assert.ok(find(x0 + m.xy[2 * i], y0 + m.xy[2 * i + 1], w))
    assert.ok(Math.abs(mix(w, parent.channel.bed) - copy.bed[i]) < 1e-7)
    assert.ok(Math.abs(mix(w, parent.channel.water) - copy.water[i]) < 1e-7)
    if (copy.water[i] > 0.01) wet++
  }
  assert.ok(wet > 0)
  assert.deepEqual(tile.snapshot(), snapshot)
  tile.advance()
  assert.notEqual(tile.channel, copy)
  tile.restore(snapshot)
  assert.deepEqual(tile.channel.bed, copy.bed)
  assert.deepEqual(tile.channel.water, copy.water)
})
test('Bank map, probe, DEM, 3D surface switch and GLB agree on reconstructed bed', () => {
  const { mesh: m, channel } = tile
  const texture = new Texture(new Grid(m, 256))
  const map = texture.draw(tile, 'natural')
  assert.ok(map.surface?.some((value) => value > 0))
  assert.equal(texture.draw(tile, 'height').surface, null)
  assert.deepEqual(texture.sample(tile), texture.grid.heightmap(channel.bed))
  const view = frame(tile, r, map, 'natural', 1, true),
    camera = new Camera()
  camera.configure(view, true)
  assert.ok(view.sites.bank)
  assert.equal(readSite(view, camera, view.sites.bank!)!.river, true)
  const bottom = buildTile(view, false),
    surface = buildTile(view, true)
  const glb = Buffer.from(terrainGLB(tile, vertexColors(tile, 'natural')))
  const start = 28 + glb.readUint32LE(12)
  const i = channel.water.indexOf(Math.max(...channel.water))
  const h = channel.bed[i]
  assert.ok(Math.abs(bottom.zero + bottom.vertices[3 * i + 2] / bottom.scale - h) < 0.001)
  assert.ok(
    Math.abs(surface.zero + surface.vertices[3 * i + 2] / surface.scale - h - channel.water[i]) < 0.001,
  )
  assert.ok(Math.abs(glb.readFloatLE(start + 12 * i + 4) - h) < 0.001)
  const probe = readSite(view, camera, place(nodePosition(tile, i)))!
  assert.ok(probe.river && !probe.marine && !probe.lake)
  assert.ok(Math.abs(probe.z - h) < 0.001 && Math.abs(probe.channelQ / channel.flux[i] - 1) < 0.0001)
  assert.ok(Math.abs(probe.depth - channel.water[i]) < 0.001)
})
