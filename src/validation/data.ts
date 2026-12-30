import { readFileSync } from 'node:fs'
import { makeMesh, type Mesh } from '../engine/mesh.ts'
import { initialState } from '../engine/fields.ts'
import { flowState } from '../engine/hydrology.ts'

export type Reach = { id: number; main: boolean; order: number; xy: number[] }
export type Year = { year: number; days: number; rain: number; flow: number }
export type Basin = {
  name: string
  station: string
  epsg: number
  left: number
  top: number
  width: number
  height: number
  demStep: number
  rainStep: number
  gauge: [number, number]
  reportedArea: number
  basinArea: number
  basin: number[]
  reaches: Reach[]
  snapMetres: number
  excludedMetres: number
  years: Year[]
  estimatedDays: number
  prism: string
  accessed: string
}

export function readData() {
  const file = (name: string) => readFileSync(new URL('../../validation/data/' + name, import.meta.url))
  const meta: Basin = JSON.parse(file('alsea.json').toString())
  const elevation = new Int16Array(Uint8Array.from(file('height.bin')).buffer)
  const rainfall = new Uint16Array(Uint8Array.from(file('rain.bin')).buffer)
  const { width, height, demStep, rainStep, years } = meta
  if (
    elevation.length !== (width * height) / demStep ** 2 ||
    rainfall.length !== ((width * height) / rainStep ** 2) * years.length
  )
    throw Error('栅格尺寸不符')
  if (years.length !== 30 || years.some((y, i) => y.year !== 1991 + i || y.flow <= 0 || y.rain <= 0))
    throw Error('年记录不完整')
  return { meta, elevation, rainfall }
}
export type Input = ReturnType<typeof readData>

export function sample(
  grid: Int16Array | Uint16Array,
  width: number,
  height: number,
  step: number,
  x: number,
  y: number,
  layer = 0,
) {
  const cols = width / step,
    rows = height / step
  const u = Math.min(cols - 1, Math.max(0, x / step - 0.5)),
    v = Math.min(rows - 1, Math.max(0, y / step - 0.5))
  const i = Math.min(cols - 2, Math.floor(u)),
    j = Math.min(rows - 2, Math.floor(v))
  const a = u - i,
    b = v - j,
    k = (layer * rows + j) * cols + i
  return (
    (grid[k] * (1 - a) + grid[k + 1] * a) * (1 - b) +
    (grid[k + cols] * (1 - a) + grid[k + cols + 1] * a) * b
  )
}

// Pre-index polygon crossings by bands to avoid an O(nodes * vertices) loop.
export function contains(poly: number[]) {
  const rows = new Map<number, number[]>()
  for (let i = 2; i < poly.length; i += 2) {
    const y0 = poly[i - 1],
      y1 = poly[i + 1]
    for (let r = Math.floor(Math.min(y0, y1) / 250); r <= Math.floor(Math.max(y0, y1) / 250); r++) {
      if (!rows.has(r)) rows.set(r, [])
      rows.get(r)!.push(i)
    }
  }
  return (x: number, y: number) => {
    let inside = false
    for (const i of rows.get(Math.floor(y / 250)) ?? []) {
      const a = poly[i - 1],
        b = poly[i + 1]
      if (a > y !== b > y && x < poly[i - 2] + ((poly[i] - poly[i - 2]) * (y - a)) / (b - a))
        inside = !inside
    }
    return inside
  }
}

export function terrain(input: Input, spacing = 150, seed = 2026, grid?: Mesh) {
  const { meta: d, elevation, rainfall } = input
  const { width, height, demStep, rainStep } = d
  const m = grid ?? makeMesh(seed, Math.round((width * height) / spacing ** 2), width, height)
  if (m.width !== width || m.height !== height) throw Error('流域范围与网格不一致')
  const s = initialState(m.n),
    f = flowState(m.n, m.neighbors.length)
  const reference = new Uint8Array(m.n),
    inBasin = contains(d.basin)
  const rain = d.years.map(() => new Float32Array(m.n))
  const average = new Float64Array(m.n)
  const distance = new Float64Array(m.n)
  for (let i = 0; i < m.n; i++) {
    const x = m.xy[2 * i],
      y = m.xy[2 * i + 1]
    distance[i] = Math.hypot(x - d.gauge[0], y - d.gauge[1])
    reference[i] = Number(inBasin(x, y))
    s.z[i] = s.bed[i] = sample(elevation, width, height, demStep, x, y) / 10
    for (let yr = 0; yr < rain.length; yr++) {
      rain[yr][i] = sample(rainfall, width, height, rainStep, x, y, yr)
      average[i] += rain[yr][i] / rain.length
    }
  }
  return { d, m, s, f, rain, average, reference, distance, seed, spacing }
}
export type Terrain = ReturnType<typeof terrain>
