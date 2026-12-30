import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync, crc32 } from 'node:zlib'
import { Grid } from '../src/cartography/grid.ts'
import { Texture } from '../src/cartography/texture.ts'
import { type Layer, layers, globalOnly, vertexColors } from '../src/cartography/colors.ts'
import { geoLine, rivers, riverCollection, section } from '../src/cartography/rivers.ts'
import { geotiff, pngHeight } from '../src/export/elevation.ts'
import { terrainGLB } from '../src/export/mesh.ts'
import { records } from '../src/export/records.ts'
import { recipe, enter } from '../src/atlas/recipe.ts'
import { globeHeight } from '../src/planet/interpolation.ts'
import { blend, locate } from '../src/planet/sphere.ts'
import { direction, EARTH } from '../src/planet/geo.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { Planet } from '../src/planet/world.ts'
import { Patch } from '../src/nesting/patch.ts'
import { riverSite } from '../src/nesting/inspect.ts'

const world = new Planet(worldDefaults, 2500)
world.advance(2)
const where = riverSite(world)!,
  patch = new Patch(world, where, 1900)
patch.advance(3)

test('Spherical raster samples the pixel centres across poles and longitude wrap', () => {
  const p = world,
    g = new Grid(p.mesh, 256),
    values = g.heightmap(p.state.z),
    c = blend()
  for (const x of [0, 1, 63, 127, 180, 232, 254, 255])
    for (const y of [0, 1, 32, 64, 99, 126, 127]) {
      locate(
        p.mesh,
        direction({ lon: ((x + 0.5) * 360) / 256 - 180, lat: 90 - ((y + 0.5) * 180) / 128 }),
        c,
      )
      assert.ok(Math.abs(globeHeight(c, p.state.z) - values[x + y * 256]) < 0.01)
    }
  assert.throws(() => new Grid(p.mesh, Number.NaN))
  assert.throws(() => new Grid(p.mesh, 9000))
})
test('Planar raster preserves a sloped plane through the rim and adaptive mesh', () => {
  const m = patch.mesh,
    g = new Grid(m, 218)
  const a = Float64Array.from({ length: m.n }, (_, i) => m.xy[2 * i] + 0.38 * m.xy[2 * i + 1])
  const z = g.heightmap(a)
  for (let y = 0; y < g.height; y++)
    for (let x = 0; x < g.width; x++) {
      assert.ok(
        Math.abs(
          z[x + y * g.width] -
            (((x + 0.5) * m.width) / g.width + (0.38 * (y + 0.5) * m.height) / g.height),
        ) < 0.08,
      )
    }
})
test('All map layers remain deterministic and leave physical height untouched', () => {
  for (const p of [world, patch]) {
    const t = new Texture(new Grid(p.mesh, 192))
    const z = p.state.z.slice(),
      initial = t.draw(p, 'natural')
    for (const layer of Object.keys(layers) as Layer[]) {
      if (p.level && globalOnly(layer)) {
        assert.throws(() => t.draw(p, layer))
        continue
      }
      const image = t.draw(p, layer)
      assert.equal(image.rgb.length, 4 * image.width * image.height)
      assert.ok(image.rgb.every((v, i) => i % 4 !== 3 || v === 255))
      assert.ok(image.legend.labels.length === image.legend.colors.length)
      assert.ok(image.legend.colors.every((s) => /^#[\da-f]{6}$/i.test(s)))
      const colors = vertexColors(p, layer)
      assert.equal(colors.length, p.mesh.n * 4)
      assert.ok(colors.every((v, i) => i % 4 !== 3 || v === 255))
    }
    assert.deepEqual(t.draw(p, 'natural'), initial)
    assert.deepEqual(p.state.z, z)
  }
})
test('River geometry, continuous downstream traces, hydraulic estimates and date line split', () => {
  const crossing = geoLine(direction({ lon: 179, lat: 1 }), direction({ lon: -179, lat: 1 }))
  assert.equal(crossing.type, 'MultiLineString')
  const parts = crossing.coordinates as number[][][]
  assert.deepEqual(parts[0][1], [180, parts[1][0][1]])
  assert.ok(parts[0][1][1] > 1)
  assert.deepEqual(section(0), { width: 0, depth: 0 })
  assert.ok(Math.abs(section(100).width - 89.32237) < 1e-4)
  for (const p of [world, patch]) {
    const q = 120,
      network = rivers(p, q),
      map = riverCollection(p, q)
    const sources = new Set(network.map((e) => e.i))
    assert.ok(network.length > 0)
    assert.equal(map.features.length, network.length)
    for (const [i, e] of network.entries()) {
      assert.ok(e.q > 0 && e.t > 0 && e.t <= 1)
      assert.ok(e.q >= q || e.primary)
      assert.ok(e.primary ? e.rank >= 1 : e.rank === 0)
      if (p.flow.receiver[e.j] >= 0 && p.flow.discharge[e.j] > 0) assert.ok(sources.has(e.j))
      const f = map.features[i]
      assert.ok(f.properties.length_m > 0 && f.properties.length_m <= p.mesh.lengths[e.edge] * 1.00001)
      for (const path of f.geometry.type === 'LineString'
        ? [f.geometry.coordinates as number[][]]
        : (f.geometry.coordinates as number[][][])) {
        assert.ok(Math.abs(path[0][0] - path[1][0]) <= 180)
      }
    }
  }
})
test('16-bit PNG decodes with valid chunks, metre scale and bounded quantisation on flat and mixed terrain', async () => {
  for (const values of [Float32Array.of(-3100, 0, 0.01, 3842, 8, 343), new Float32Array(6).fill(810)]) {
    const { data, min, step } = await pngHeight({ width: 3, height: 2, values })
    const b = Buffer.from(data)
    assert.equal(b.subarray(1, 4).toString(), 'PNG')
    assert.equal(b[24], 16)
    assert.equal(b[25], 0)
    for (let i = 8; i < b.length; ) {
      const n = b.readUInt32BE(i),
        name = b.subarray(i + 4, i + 8).toString()
      const payload = b.subarray(i + 8, i + 8 + n)
      assert.equal(b.readUInt32BE(i + n + 8), crc32(b.subarray(i + 4, i + n + 8)))
      if (name === 'tEXt') assert.equal(JSON.parse(payload.toString().split('\0')[1]).metresPerUnit, step)
      if (name === 'IDAT') {
        const z = inflateSync(payload)
        for (let j = 0; j < 6; j++) {
          const value = z.readUInt16BE(2 * j + 1 + Math.floor(j / 3)) * step + min
          assert.ok(Math.abs(value - values[j]) <= step * 0.5 + 1e-8)
        }
      }
      i += 12 + n
    }
  }
})
test('Float32 GeoTIFF stores exact elevations, the correct orientation and projected offsets', () => {
  for (const window of [
    undefined,
    { lon: 20, lat: -50, width: 600, height: 450, offsetX: 39, offsetY: -876, radius: EARTH },
  ]) {
    const values = Float32Array.of(-8045, 352.625, 0.0012, 583.42)
    const b = Buffer.from(geotiff({ width: 2, height: 2, values, window }))
    assert.equal(b.readUInt16LE(2), 42)
    const tags = new Map<number, number>()
    for (let k = 0; k < b.readUInt16LE(8); k++) {
      tags.set(b.readUInt16LE(10 + k * 12), b.readUInt32LE(18 + k * 12))
    }
    assert.equal(tags.get(339), 3)
    assert.equal(tags.get(258), 32)
    assert.ok(tags.has(34735))
    assert.deepEqual(b.subarray(tags.get(273)), Buffer.from(values.buffer))
    assert.equal(b.readDoubleLE(tags.get(33550)!), window ? 300 : 180)
    assert.equal(b.readDoubleLE(tags.get(33922)! + 24), window ? -261 : -180)
    assert.equal(b.readDoubleLE(tags.get(33922)! + 32), window ? 1101 : 90)
  }
  assert.throws(() => geotiff({ width: 1, height: 1, values: Float32Array.of(NaN) }))
})
test('Metric GLB mesh and diagnostic JSON preserve physical geometry and multi-flow fractions', () => {
  for (const p of [world, patch]) {
    const b = Buffer.from(terrainGLB(p, vertexColors(p, 'natural')))
    assert.equal(b.subarray(0, 4).toString(), 'glTF')
    assert.equal(b.readUInt32LE(4), 2)
    assert.equal(b.readUInt32LE(8), b.length)
    const n = b.readUInt32LE(12),
      json = JSON.parse(b.subarray(20, 20 + n).toString())
    assert.equal(json.accessors[0].count, p.mesh.n)
    assert.equal(json.accessors[3].count, p.mesh.triangles.length)
    assert.equal(json.buffers[0].byteLength, b.length - n - 28)
    const at = n + 28,
      point = [0, 1, 2].map((j) => b.readFloatLE(at + j * 4))
    assert.ok(
      Math.abs(
        (p.level ? point[1] : Math.hypot(...point) - EARTH) -
          ('channel' in p ? p.channel.bed : p.state.z)[0],
      ) < 0.6,
    )
    const r = recipe(worldDefaults, 2)
    const d = JSON.parse(records(p, p.level ? enter(r, where, 3) : r))
    assert.deepEqual(d.fields.height_m, Array.from(p.state.z))
    if ('channel' in p) {
      assert.deepEqual(d.fields.terrain_m, Array.from(p.channel.bed))
      assert.deepEqual(d.fields.river_depth_m, Array.from(p.channel.water))
    }
    assert.deepEqual(d.graph.fraction, Array.from(p.flow.weights))
    assert.equal(d.domain.indexBase, 0)
  }
})
