import { EARTH, type WindowSpec } from '../planet/geo.ts'

export interface Elevation {
  width: number
  height: number
  values: Float32Array
  window?: WindowSpec
}
const encoder = new TextEncoder()
const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
export function join(buffers: Uint8Array[]) {
  const out = new Uint8Array(buffers.reduce((s, a) => s + a.length, 0))
  let pos = 0
  for (const b of buffers) {
    out.set(b, pos)
    pos += b.length
  }
  return out
}
type Raster = Omit<Elevation, 'values'> & { values: Float32Array | Uint8Array }
function check({ width, height, values }: Raster) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width * height !== values.length ||
    width < 1 ||
    height < 1 ||
    !values.every(Number.isFinite)
  )
    throw Error('高程数据无效')
}

/** Float32 or categorical byte, single-band, PixelIsArea, explicit spherical datum.
 * The plane is expressed in easting/northing relative to the first tangent point. */
export function geotiff(input: Raster, description = 'World Engine elevation in metres') {
  check(input)
  const { width, height, values, window: p } = input
  const radius = p?.radius ?? EARTH
  const modelScale = p ? [p.width / width, p.height / height, 0] : [360 / width, 180 / height, 0]
  const origin = p ? [(p.offsetX ?? 0) - p.width / 2, p.height / 2 - (p.offsetY ?? 0)] : [-180, 90]
  const shorts: number[] = [],
    doubles: number[] = []
  let ascii = ''
  function key(code: number, value: number | string, real = false) {
    if (typeof value === 'string') {
      shorts.push(code, 34737, value.length + 1, ascii.length)
      ascii += value + '|'
    } else if (real) {
      shorts.push(code, 34736, 1, doubles.length)
      doubles.push(value)
    } else shorts.push(code, 0, 1, value)
  }
  key(1024, p ? 1 : 2)
  key(1025, 1)
  key(1026, p ? 'World Engine Gnomonic' : 'World Engine Sphere')
  key(2048, 32767)
  key(2049, 'World Engine sphere')
  key(2050, 32767)
  key(2051, 8901)
  key(2052, 9001)
  key(2054, 9102)
  key(2056, 32767)
  key(2057, radius, true)
  key(2058, radius, true)
  if (p) {
    key(3072, 32767)
    key(3073, 'World Engine Gnomonic')
    key(3074, 32767)
    key(3075, 19)
    key(3076, 9001)
    key(3082, 0, true)
    key(3083, 0, true)
    key(3088, p.lon, true)
    key(3089, p.lat, true)
  }
  const tags: { id: number; type: number; value: Uint8Array; count: number; offset: number }[] = []
  const add = (id: number, type: number, v: number[] | string) => {
    const data =
      typeof v === 'string'
        ? encoder.encode(v + '\0')
        : type === 3
          ? Uint16Array.from(v)
          : type === 4
            ? Uint32Array.from(v)
            : Float64Array.from(v)
    tags.push({ id, type, value: bytes(data), count: data.length, offset: 0 })
  }
  add(256, 4, [width])
  add(257, 4, [height])
  add(258, 3, [8 * values.BYTES_PER_ELEMENT])
  add(259, 3, [1])
  add(262, 3, [1])
  add(270, 2, description.replace(/[^\x20-\x7e]/g, ' '))
  add(273, 4, [0])
  add(277, 3, [1])
  add(278, 4, [height])
  add(279, 4, [values.byteLength])
  add(284, 3, [1])
  add(305, 2, 'World Engine')
  add(339, 3, [values instanceof Uint8Array ? 1 : 3])
  add(33550, 12, modelScale)
  add(33922, 12, [0, 0, 0, ...origin, 0])
  add(34735, 3, [1, 1, 0, shorts.length / 4, ...shorts])
  add(34736, 12, doubles)
  add(34737, 2, ascii)
  const align = (x: number) => Math.ceil(x / 8) * 8
  let size = align(14 + 12 * tags.length)
  for (const t of tags)
    if (t.value.length > 4) {
      t.offset = size
      size = align(size + t.value.length)
    }
  const buffer = new Uint8Array(size + values.byteLength),
    d = new DataView(buffer.buffer)
  buffer.set([73, 73, 42, 0, 8, 0, 0, 0])
  d.setUint16(8, tags.length, true)
  for (let i = 0; i < tags.length; i++) {
    const k = 10 + i * 12,
      t = tags[i]
    d.setUint16(k, t.id, true)
    d.setUint16(k + 2, t.type, true)
    d.setUint32(k + 4, t.count, true)
    if (t.id === 273) d.setUint32(k + 8, size, true)
    else if (t.offset) {
      d.setUint32(k + 8, t.offset, true)
      buffer.set(t.value, t.offset)
    } else buffer.set(t.value, k + 8)
  }
  buffer.set(bytes(values), size)
  return buffer
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})
export function crc32(data: Uint8Array) {
  let crc = -1
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 255] ^ (crc >>> 8)
  return ~crc >>> 0
}
function chunk(type: string, value: Uint8Array) {
  const data = new Uint8Array(12 + value.length),
    view = new DataView(data.buffer)
  view.setUint32(0, value.length)
  data.set(encoder.encode(type), 4)
  data.set(value, 8)
  view.setUint32(data.length - 4, crc32(data.subarray(4, data.length - 4)))
  return data
}

/** True unsigned 16-bit grayscale PNG. No canvas conversion through 8-bit RGBA. */
export async function pngHeight(input: Elevation) {
  check(input)
  const { width, height, values } = input
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < values.length; i++) {
    min = Math.min(min, values[i])
    max = Math.max(max, values[i])
  }
  const step = (max - min) / 65535
  const raw = new Uint8Array((2 * width + 1) * height)
  for (let y = 0, k = 0; y < height; y++)
    for (let x = 0; x < width; x++, k++) {
      const v = step ? Math.round((values[k] - min) / step) : 0
      raw[2 * k + y + 1] = v >>> 8
      raw[2 * k + y + 2] = v & 255
    }
  const data = await encode(width, height, raw, 16, 0, {
    unit: 'metre',
    min,
    max,
    metresPerUnit: step,
    projection: input.window ?? 'lon-lat',
  })
  return { data, min, max, step }
}

/** A complete opaque colour texture for headless export. Subtracting the
 * preceding pixel (PNG filter 1) keeps broad gradients compact. */
export function pngTexture(
  { width, height, rgb }: { width: number; height: number; rgb: Uint8ClampedArray },
  description: object,
) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    4 * width * height !== rgb.length
  )
    throw Error('彩色纹理尺寸无效')
  const raw = new Uint8Array((width * 3 + 1) * height)
  for (let y = 0, i = 0, k = 0; y < height; y++) {
    raw[k++] = 1
    for (let x = 0; x < width; x++, i += 4) {
      for (let c = 0; c < 3; c++) raw[k++] = rgb[i + c] - (x ? rgb[i + c - 4] : 0)
    }
  }
  return encode(width, height, raw, 8, 2, description)
}

async function encode(
  width: number,
  height: number,
  raw: Uint8Array<ArrayBuffer>,
  depth: number,
  type: number,
  description: object,
) {
  const hdr = new Uint8Array(13),
    view = new DataView(hdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  hdr[8] = depth
  hdr[9] = type
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))
  const packed = new Uint8Array(await new Response(stream).arrayBuffer())
  const info = encoder.encode('Description\0' + JSON.stringify(description))
  return join([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', hdr),
    chunk('tEXt', info),
    chunk('IDAT', packed),
    chunk('IEND', new Uint8Array()),
  ])
}
