import assert from 'node:assert/strict'
import test from 'node:test'
import { Planet, Patch, worldDefaults, Grid, recipe, Files, waterRaster, waterTypes } from '../src/api.ts'
import { SurfaceWater } from '../src/cartography/water.ts'
import { Texture } from '../src/cartography/texture.ts'
import { enter } from '../src/atlas/recipe.ts'
import { frame } from '../src/atlas/frame.ts'
import { Camera, buildTile } from '../src/atlas/camera.ts'
import { readSite } from '../src/atlas/probe.ts'

test('Sea, dry depressions, below-datum river beds and flat lakes have distinct water surfaces', () => {
  const p = new Patch(new Planet(worldDefaults, 1700), { lon: 32, lat: 20 }, 1600)
  const pixel = new SurfaceWater(p)
  const { state: s, flow: f, channel: c } = p
  s.z.set([-4, -4, -4])
  f.ocean.fill(0, 0, 3)
  f.lakeDepth.fill(0, 0, 3)
  f.lakeFraction.fill(0, 0, 3)
  c.water.fill(0, 0, 3)
  const at = (terrain: number) => pixel.sample(0, 1, 2, 0.7, 0.2, 0.1, terrain)
  assert.equal(at(-4), waterTypes.dry)
  assert.equal(pixel.depth, 0)
  f.ocean[1] = 1
  assert.equal(at(-4), waterTypes.dry)
  f.ocean[0] = 1
  assert.equal(at(-4), waterTypes.sea)
  assert.equal(pixel.depth, 4)
  // The extra depth of the reconstructed channel must not flood dry land.
  s.z.set([3, -1, 1])
  f.ocean[0] = 0
  c.water.set([5, 0, 5])
  assert.equal(at(-2.2), waterTypes.river)
  assert.equal(pixel.depth, 4)
  c.water.set([0.001, 0, 0])
  assert.equal(at(-2.2), waterTypes.dry)
  // A wet site at elevation 100 with a reservoir stage of 103.
  f.ocean.fill(0, 0, 3)
  s.z.set([100, 110, 100])
  f.lakeDepth[0] = 3
  f.lakeFraction[0] = 1
  f.level[0] = 120
  assert.equal(at(102), waterTypes.lake)
  assert.equal(pixel.depth, 1)
  assert.equal(at(103.1), waterTypes.dry)
  assert.equal(pixel.depth, 0)
  assert.equal(at(101), waterTypes.lake)
  assert.equal(pixel.depth, 2)
  c.water.set([7, 0, 0])
  assert.equal(at(101), waterTypes.river)
  assert.ok(Math.abs(pixel.depth - 4.9) < 1e-12)
  // The pre-cut spill pool lies 3 mm above the reconstructed river stage.
  f.lakeDepth[0] = 1.003
  c.water.set([21, 21, 21])
  assert.equal(at(80), waterTypes.river)
  assert.ok(Math.abs(pixel.depth - 21) < 1e-12)
})

test('Registered GeoTIFFs expose the same terrain, positive water column and discrete water classes', async () => {
  const p = new Planet(worldDefaults, 3200)
  p.advance(2)
  const r = recipe(worldDefaults, 2),
    width = 320
  const files = new Files(p, r, { width })
  async function read(fmt: 'mask' | 'depth' | 'tiff') {
    const data = Buffer.from((await files.encode(fmt)).contents as Uint8Array)
    const tag = new Map<number, number>()
    for (let i = 0; i < data.readUInt16LE(8); i++) {
      tag.set(data.readUInt16LE(10 + 12 * i), data.readUInt32LE(18 + 12 * i))
    }
    assert.equal(tag.get(256), width)
    assert.equal(tag.get(257), width / 2)
    assert.equal(tag.get(258), fmt === 'mask' ? 8 : 32)
    assert.equal(tag.get(339), fmt === 'mask' ? 1 : 3)
    assert.equal(data.readDoubleLE(tag.get(33550)!), 360 / width)
    assert.equal(data.readDoubleLE(tag.get(33922)! + 24), -180)
    return data.subarray(tag.get(273))
  }
  const [types, depth, z] = await Promise.all([read('mask'), read('depth'), read('tiff')])
  const n = (width * width) / 2
  assert.equal(types.length, n)
  assert.equal(depth.length, 4 * n)
  assert.equal(z.length, 4 * n)
  const counts = [0, 0, 0, 0]
  for (let i = 0; i < n; i++) {
    const c = types[i],
      d = depth.readFloatLE(i * 4)
    assert.ok(c >= 0 && c <= 2 && Number.isFinite(d) && d >= 0)
    counts[c]++
    assert.equal(d > 0, c !== waterTypes.dry)
    if (c === waterTypes.sea) assert.equal(d + z.readFloatLE(i * 4), 0)
  }
  assert.ok(counts[0] > 1000 && counts[1] > 1000)
  const g = files.texture.grid,
    dem = files.texture.sample(p)
  assert.deepEqual([...types], [...waterRaster(p, g, dem, 'mask')])
  assert.throws(() => waterRaster(p, g, new Float32Array(1), 'depth'))
  const other = new Grid(new Planet(worldDefaults, 1000).mesh, width)
  assert.throws(() => waterRaster(p, other, dem, 'mask'))
})

test('A mapped channel has the same footprint in the water mask and the unshaded texture overlay', () => {
  const p = new Patch(new Planet(worldDefaults, 1700), { lon: 32, lat: 20 }, 1600)
  const { channel: c } = p
  // Controlled water column over a dry field isolates the cartography test.
  p.state.z.fill(10)
  p.flow.lakeFraction.fill(0)
  p.flow.ocean.fill(0)
  c.bed.fill(10)
  c.water.fill(0)
  c.area = 1
  for (let i = 0; i < p.mesh.n; i++)
    if (p.mesh.xy[2 * i] > p.mesh.width / 2) {
      c.bed[i] = 8
      c.water[i] = 2
      p.flow.lakeFraction[i] = 1
      p.flow.lakeDepth[i] = 0.003
    }
  const g = new Grid(p.mesh, 256)
  const t = new Texture(g)
  const h = t.sample(p)
  const depth = waterRaster(p, g, h, 'depth'),
    mask = waterRaster(p, g, h, 'mask')
  const map = t.draw(p, 'natural', false)
  const { surface } = map
  assert.ok(surface)
  let dry = 0,
    river = 0
  for (let k = 0; k < h.length; k++) {
    if (mask[k] === waterTypes.river) {
      river++
      assert.ok(Math.abs(h[k] + depth[k] - 10) < 1e-5)
      if (depth[k] >= 0.02) assert.ok(surface[k * 4 + 3] > 0)
    } else {
      dry++
      assert.equal(mask[k], waterTypes.dry)
      assert.equal(surface[k * 4 + 3], 0)
    }
  }
  assert.ok(dry > 10000 && river > 10000)
  const r = enter(recipe(worldDefaults, 0), { lon: 32, lat: 20 }, 0)
  const f = frame(p, r, map, 'natural', 1, false)
  const camera = new Camera()
  camera.configure(f, true)
  const wetTile = buildTile(f, true)
  assert.equal(wetTile.min, 10)
  assert.equal(wetTile.max, 10)
  assert.equal(buildTile(f, false).min, 8)
  for (let k = 300; k < h.length; k += 733) {
    const lonlat = camera.at(((k % g.width) + 0.5) / g.width, (Math.floor(k / g.width) + 0.5) / g.height)
    const spot = readSite(f, camera, lonlat)!
    assert.equal(spot.river, mask[k] === waterTypes.river)
    assert.ok(Math.abs(spot.depth - depth[k]) < 2e-4)
    assert.ok(Math.abs(spot.z - h[k]) < 2e-4)
  }
})
