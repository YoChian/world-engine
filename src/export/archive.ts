import { assets, type Files } from './files.ts'
import { filename } from '../atlas/recipe.ts'
import { crc32 } from './elevation.ts'
import { type Entry, manifest } from './manifest.ts'

const encoder = new TextEncoder()

/** Single-disk ZIP32. All names are generated here and ASCII. The live set
 * holds one uncompressed asset and a list of immutable, compressed blobs.
 * Use the ZIP epoch for deterministic directory and local entry timestamps.
 * PKWARE APPNOTE 4.3.7, 4.3.12 and 4.3.16. */
class Folder {
  private files: BlobPart[] = []
  private directory: Uint8Array<ArrayBuffer>[] = []
  private offset = 0
  async add(name: string, raw: Uint8Array<ArrayBuffer>) {
    const path = encoder.encode(name)
    let payload = new Blob([raw]),
      method = 0
    if (!name.endsWith('.png') && typeof CompressionStream !== 'undefined') {
      // Older WebViews offer zlib-wrapped deflate only. ZIP permits stored
      // records alongside deflated records, but not zlib-wrapped streams.
      let stream: CompressionStream | undefined
      try {
        stream = new CompressionStream('deflate-raw')
      } catch {
        /* stored */
      }
      if (stream) {
        const deflated = await new Response(payload.stream().pipeThrough(stream)).blob()
        if (deflated.size < payload.size) {
          payload = deflated
          method = 8
        }
      }
    }
    const next = this.offset + 30 + path.byteLength + payload.size
    if (next >= 0xffffffff || raw.byteLength >= 0xffffffff) throw Error('数据包过大，请减小栅格尺寸')
    const local = new Uint8Array(30 + path.length)
    const file = new DataView(local.buffer)
    file.setUint32(0, 0x04034b50, true)
    file.setUint16(4, 20, true)
    file.setUint16(8, method, true)
    file.setUint16(12, 33, true)
    file.setUint32(14, crc32(raw), true)
    file.setUint32(18, payload.size, true)
    file.setUint32(22, raw.length, true)
    file.setUint16(26, path.length, true)
    local.set(path, 30)
    const anchor = new Uint8Array(46 + path.length)
    const index = new DataView(anchor.buffer)
    index.setUint32(0, 0x02014b50, true)
    index.setUint16(4, 20, true)
    anchor.set(local.subarray(4, 30), 6)
    index.setUint32(42, this.offset, true)
    anchor.set(path, 46)
    this.offset = next
    this.files.push(local, payload)
    this.directory.push(anchor)
  }
  close() {
    const end = new Uint8Array(22),
      d = new DataView(end.buffer)
    const bytes = this.directory.reduce((sum, record) => sum + record.length, 0)
    if (bytes + this.offset + end.length >= 0xffffffff || this.directory.length >= 65535)
      throw Error('数据包过大，请减小栅格尺寸')
    d.setUint32(0, 0x06054b50, true)
    d.setUint16(8, this.directory.length, true)
    d.setUint16(10, this.directory.length, true)
    d.setUint32(12, bytes, true)
    d.setUint32(16, this.offset, true)
    return new Blob([...this.files, ...this.directory, end], { type: 'application/zip' })
  }
}

export type ArchiveProgress = (index: number, total: number) => void
/** A complete set of unannotated assets, equivalent to CLI --formats all. */
export async function terrainArchive(files: Files, progress?: ArchiveProgress) {
  const base = filename(files.recipe)
  const folder = new Folder()
  const entries: Entry[] = []
  const count = assets.length + 2
  async function append(suffix: string, contents: Uint8Array | string) {
    const name = base + suffix
    const data =
      typeof contents === 'string'
        ? encoder.encode(contents)
        : contents.buffer instanceof ArrayBuffer
          ? (contents as Uint8Array<ArrayBuffer>)
          : Uint8Array.from(contents)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
    const sha256 = Array.from(new Uint8Array(digest), (a) => a.toString(16).padStart(2, '0')).join('')
    entries.push({ name, bytes: data.length, sha256 })
    await folder.add(name, data)
  }
  if (!globalThis.crypto?.subtle)
    throw Error('当前浏览器无法校验数据包，请用本地文件或 HTTPS 打开，也可单项导出')
  progress?.(1, count)
  await append('.world.json', JSON.stringify(files.recipe, null, 2))
  for (const asset of assets) {
    progress?.(entries.length + 1, count)
    const file = await files.encode(asset)
    await append(file.suffix, file.contents)
  }
  progress?.(count, count)
  await folder.add(
    'manifest.json',
    encoder.encode(JSON.stringify(manifest(files, entries), null, 2) + '\n'),
  )
  return folder.close()
}
