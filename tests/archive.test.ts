import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { crc32, inflateRawSync } from 'node:zlib'
import { Planet, recipe, worldDefaults, Files, version, terrainArchive, assets } from '../src/api.ts'

test('Archive validates every central entry against local bytes, independent checksums and the replay manifest', async () => {
  const r = recipe({ ...worldDefaults, quality: 'quick' }, 1)
  const p = new Planet(r.config)
  p.advance()
  const files = new Files(p, r, { width: 128 })
  const counter: number[] = []
  const blob = await terrainArchive(files, (i, n) => {
    counter.push(i)
    assert.equal(n, assets.length + 2)
  })
  assert.deepEqual(
    counter,
    Array.from({ length: assets.length + 2 }, (_, i) => i + 1),
  )
  assert.equal(blob.type, 'application/zip')
  const data = Buffer.from(await blob.arrayBuffer())
  const end = data.length - 22
  const u16 = (p: number) => data.readUInt16LE(p),
    u32 = (p: number) => data.readUInt32LE(p)
  assert.equal(u32(end), 0x06054b50)
  assert.equal(u16(end + 10), assets.length + 2)
  assert.equal(u32(end + 16) + u32(end + 12), end)
  let index = u32(end + 16),
    cursor = 0
  const extracted = new Map<string, Buffer>()
  while (index < end) {
    assert.equal(u32(index), 0x02014b50)
    assert.equal(u32(index + 42), cursor)
    assert.equal(u32(cursor), 0x04034b50)
    assert.equal(u16(index + 8), 0)
    const n = u16(index + 28),
      method = u16(index + 10)
    const name = data.toString('utf8', index + 46, index + 46 + n)
    assert.match(name, /^[a-zA-Z0-9_.-]+$/)
    assert.ok(!extracted.has(name))
    assert.equal(data.toString('utf8', cursor + 30, cursor + 30 + n), name)
    assert.equal(u16(cursor + 8), method)
    for (const j of [14, 18, 22]) assert.equal(u32(cursor + j), u32(index + j + 2))
    const start = cursor + 30 + n + u16(cursor + 28)
    const payload = data.subarray(start, start + u32(index + 20))
    assert.ok(method === 0 || method === 8)
    const raw = method === 8 ? inflateRawSync(payload) : payload
    assert.equal(raw.length, u32(index + 24))
    assert.equal(crc32(raw), u32(index + 16))
    extracted.set(name, raw)
    index += 46 + n + u16(index + 30) + u16(index + 32)
    cursor = start + payload.length
  }
  assert.equal(index, end)
  assert.equal(cursor, u32(end + 16))
  assert.equal(extracted.size, assets.length + 2)
  const manifest = JSON.parse(extracted.get('manifest.json')!.toString())
  assert.equal(manifest.version, version)
  assert.deepEqual(manifest.recipe, r)
  assert.equal(manifest.nodes, p.mesh.n)
  assert.equal(manifest.connections, null)
  assert.equal(manifest.files.length, assets.length + 1)
  for (const entry of manifest.files) {
    const bytes = extracted.get(entry.name)!
    assert.equal(bytes.length, entry.bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256)
    if (entry.name.endsWith('.world.json')) assert.deepEqual(JSON.parse(bytes.toString()), r)
    if (entry.name.endsWith('-elevation.tif'))
      assert.deepEqual(bytes, Buffer.from((await files.encode('tiff')).contents as Uint8Array))
  }
})
