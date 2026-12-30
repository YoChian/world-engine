import assert from 'node:assert/strict'
import test from 'node:test'
import { inflateSync, crc32 } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, existsSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs'
import { recipe, enter, filename, seek } from '../src/atlas/recipe.ts'
import { Files, validateOptions } from '../src/export/files.ts'
import { Planet } from '../src/planet/world.ts'
import { Patch } from '../src/nesting/patch.ts'
import { pngTexture } from '../src/export/elevation.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { connections, mouth } from '../src/api.ts'
import { manifest } from '../src/export/manifest.ts'

test('A terrain manifest distinguishes a cut channel and a closed mouth from a successful replay', () => {
  const p = new Planet(worldDefaults, 3200)
  p.advance(2)
  const at = mouth(p)!
  const child = new Patch(p, at, 3200)
  const r = enter(recipe(p.config, 2), at, 0)
  const files = new Files(child, r)
  const before = connections(child)
  assert.ok(before.trunks > 0 && before.estuaries.outlets > 0)
  assert.deepEqual(before.warnings, [])
  const report = manifest(files, []).connections!
  assert.equal(report.trunks, before.trunks)
  assert.equal(report.arrived_m3_s, before.linked)
  assert.equal(report.mouths, before.estuaries.outlets)
  // Damaging the solved graph must be detectable even if all the planned
  // centrelines still exist. The synthetic damage stays on this test model.
  child.flow.receiver.fill(-1)
  child.flow.ocean.fill(0)
  const broken = manifest(files, []).connections!
  assert.ok(broken.warnings.includes('disconnected_trunk'))
  assert.ok(broken.warnings.includes('isolated_mouth'))
  assert.ok(!broken.warnings.includes('missing_channel'))
  assert.equal(broken.isolated, report.mouths)
  assert.equal(broken.routed, report.routed)
  assert.ok(broken.connected < report.connected)
})

test('An RGB basemap encodes every pixel and preserves its independent description', async () => {
  const width = 7,
    height = 5
  const rgb = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i * 41) % 256)
  const bytes = Buffer.from(await pngTexture({ width, height, rgb }, { layer: 'rain' }))
  assert.equal(bytes[24], 8)
  assert.equal(bytes[25], 2)
  for (let k = 8; k < bytes.length; ) {
    const length = bytes.readUInt32BE(k),
      name = bytes.toString('ascii', k + 4, k + 8)
    assert.equal(bytes.readUInt32BE(k + length + 8), crc32(bytes.subarray(k + 4, k + length + 8)))
    const contents = bytes.subarray(k + 8, k + 8 + length)
    if (name === 'tEXt') assert.equal(JSON.parse(contents.toString().split('\0')[1]).layer, 'rain')
    if (name === 'IDAT') {
      const decoded = inflateSync(contents)
      assert.equal(decoded.length, height * (1 + 3 * width))
      for (let j = 0, p = 0, i = 0; j < height; j++) {
        assert.equal(decoded[p++], 1)
        for (let x = 0; x < width; x++, i += 4)
          for (let c = 0; c < 3; c++, p++) {
            if (x) decoded[p] += decoded[p - 3]
            assert.equal(decoded[p], rgb[i + c])
          }
      }
    }
    k += 12 + length
  }
  assert.throws(() => pngTexture({ width, height: 2, rgb }, {}))
})

test('Atlas and CLI exporters enforce the same layer, scale and size rules', async () => {
  const p = new Planet(worldDefaults, 2304)
  const files = new Files(p, recipe(worldDefaults, 0), { width: 256 })
  assert.equal((await files.encode('glb')).type, 'model/gltf-binary')
  assert.equal((await files.encode('texture')).suffix, '-natural-texture.png')
  const original = await files.encode('tiff')
  assert.deepEqual((await files.encode('tiff')).contents, original.contents)
  assert.equal(filename(enter(recipe(), { lon: 123, lat: 33 }, 0)), 'world-2026-t12-L1s0')
  for (const width of [63, 256.5, 222, 4100]) assert.throws(() => validateOptions({ width }, 0))
  assert.throws(() => validateOptions({ density: 0 }, 3))
  assert.throws(() => validateOptions({ layer: 'plates' }, 1))
})

test('Nested exports reject a swapped location or parent epoch even if depth and leaf time match', async () => {
  const root = new Planet(worldDefaults, 2304)
  const at = { lon: -50, lat: 23 }
  const region = new Patch(root, at, 1600)
  region.advance(2)
  const leaf = new Patch(region, at, 1200)
  const r = enter(enter(recipe(worldDefaults, 0), at, 2), at, 0)
  await new Files(leaf, r, { width: 128 }).encode('tiff')
  for (const depth of [0, 1]) {
    const bad = structuredClone(r)
    bad.windows[depth].lon += 0.01
    assert.throws(() => new Files(leaf, bad), /不匹配/)
  }
  assert.throws(() => new Files(leaf, { ...r, worldStep: 1 }), /不匹配/)
  const earlier = structuredClone(r)
  earlier.windows[0].step = 1
  assert.throws(() => new Files(leaf, earlier), /不匹配/)
  root.advance()
  region.advance()
  await new Files(leaf, r, { width: 128 }).encode('tiff')
})

test('Command line writes only new output directories and accepts repeatable visits', () => {
  const folder = mkdtempSync(join(tmpdir(), 'world-engine-test-'))
  const out = join(folder, 't')
  const cli = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/generate.ts', '--out', out, ...args],
      { encoding: 'utf8', timeout: 30000 },
    )
  try {
    const invalid = cli('--at=182,10')
    assert.equal(invalid.status, 1)
    assert.ok(!existsSync(out))
    const gap = cli('--history-from', '11')
    assert.equal(gap.status, 1)
    assert.match(gap.stderr, /至少两个时间步/)
    assert.ok(!existsSync(out))
    const made = cli(
      '--seed',
      '0',
      '--quality',
      'quick',
      '--step',
      '0',
      '--at=-24,45,0',
      '--at=-24,45,2',
      '--seek',
      '0',
      '--width',
      '128',
      '--formats',
      'tiff,png16',
      '--compare-step',
      '2',
      '--history-from',
      '2',
    )
    assert.equal(made.status, 0, made.stderr)
    const name = join(out, 'manifest.json')
    const original = readFileSync(name, 'utf8')
    const manifest = JSON.parse(original)
    assert.equal(manifest.level, 2)
    const link = manifest.connections
    assert.deepEqual(link.warnings, [])
    assert.equal(link.connected, link.trunks)
    assert.equal(link.arrived, link.entries)
    assert.equal(link.isolated, 0)
    assert.ok(link.max_rim_error_m < 1e-7 && link.relative_rain_error < 1e-7)
    assert.equal(manifest.files.length, 5)
    const study = JSON.parse(
      readFileSync(join(out, filename(manifest.recipe) + '-steps-0-2-history.json'), 'utf8'),
    )
    assert.deepEqual(study.current, manifest.recipe)
    assert.deepEqual(
      study.intervals.map((r: { step: number }) => r.step),
      [1, 2],
    )
    assert.equal(study.reference.windows[1].step, 2)
    const delta = JSON.parse(
      readFileSync(join(out, filename(manifest.recipe) + '-from-2-changes.json'), 'utf8'),
    )
    assert.deepEqual(delta.current, manifest.recipe)
    assert.equal(delta.reference.windows[1].step, 2)
    assert.equal(delta.reference.windows[0].step, 0)
    assert.equal(delta.reference.worldStep, 0)
    assert.equal(manifest.recipe.focus.lon, -24)
    assert.equal(manifest.recipe.windows[1].step, 0)
    const overwrite = cli('--seed', '45')
    assert.equal(overwrite.status, 1)
    assert.match(overwrite.stderr, /已存在/)
    assert.equal(original, readFileSync(name, 'utf8'))
  } finally {
    if (existsSync(out)) {
      for (const n of readdirSync(out)) unlinkSync(join(out, n))
      rmdirSync(out)
    }
    rmdirSync(folder)
  }
})

test('Command line replays the same saved window at another date without rewriting its parents', () => {
  const folder = mkdtempSync(join(tmpdir(), 'world-engine-replay-'))
  const out = join(folder, 't')
  const cli = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/generate.ts', '--out', out, '--formats', 'recipe', ...args],
      { encoding: 'utf8', timeout: 30000 },
    )
  const path = 'examples/estuary.world.json'
  const raw = readFileSync(path, 'utf8')
  const source = JSON.parse(raw)
  try {
    for (const args of [
      ['--seek', '31'],
      ['--seek', '0.5'],
      ['--recipe', path, '--seek', '65'],
      ['--recipe', path, '--seek', '48', '--history-from', '47'],
    ]) {
      const invalid = cli(...args)
      assert.equal(invalid.status, 1)
      assert.match(invalid.stderr, /输出步数|至少两个时间步/)
      assert.ok(!existsSync(out))
    }
    const replay = cli('--recipe', path, '--seek', '18', '--history-from', '16')
    assert.equal(replay.status, 0, replay.stderr)
    const target = seek(source, 18)
    const read = (file: string) => JSON.parse(readFileSync(join(out, file), 'utf8'))
    assert.deepEqual(read('manifest.json').recipe, target)
    assert.deepEqual(read(filename(target) + '.world.json'), target)
    const history = read(filename(target) + '-steps-16-18-history.json')
    assert.deepEqual(history.reference, source)
    assert.deepEqual(history.current, target)
    assert.equal(history.intervals.length, 2)
    assert.equal(readFileSync(path, 'utf8'), raw)
  } finally {
    if (existsSync(out)) {
      for (const n of readdirSync(out)) unlinkSync(join(out, n))
      rmdirSync(out)
    }
    rmdirSync(folder)
  }
})
