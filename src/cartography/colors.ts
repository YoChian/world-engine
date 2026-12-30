import * as portable from '../planet/math.ts'
import { type Domain } from '../nesting/window.ts'
import type { Planet } from '../planet/world.ts'
import { smooth } from '../planet/geo.ts'
import { biomes } from '../planet/climate.ts'

export const layers = {
  natural: '自然地貌',
  height: '分层设色',
  plates: '构造板块',
  age: '洋壳年龄',
  uplift: '构造抬升',
  rock: '岩性',
  temperature: '年均气温',
  rain: '年降水量',
  water: '地表径流',
  biome: '生物群系',
  erosion: '累计剥蚀',
  sediment: '沉积厚度',
}
export type Layer = keyof typeof layers
export function globalOnly(layer: Layer) {
  return layer === 'plates' || layer === 'age'
}
export const margins = {
  collision: ['碰撞', '#ff8f65'],
  subduction: ['俯冲', '#ffcd68'],
  ridge: ['洋脊', '#66e4f9'],
  rift: ['裂谷', '#83f5b6'],
  transform: ['走滑', '#d4acff'],
  stable: ['静止', '#bfc9d0'],
}
export const biomeColors = [
  '#19446a',
  '#e6f4f9',
  '#9daaad',
  '#326f6a',
  '#2f9065',
  '#86b665',
  '#c9ca79',
  '#e6b872',
  '#d49950',
  '#53a947',
  '#116553',
  '#997e9a',
  '#6bbfda',
]
export function plateColor(n: number) {
  const k = (n * 0.61803399 + 0.08) * 6,
    i = Math.floor(k),
    f = k - i
  const v = 210 + (n % 3) * 12,
    s = (n % 4) * 0.048 + 0.48
  const a = Math.round(v * (1 - s)),
    b = Math.round(v * (1 - s * f)),
    c = Math.round(v * (1 - s * (1 - f)))
  const [r, g, blue] = [
    [v, c, a],
    [b, v, a],
    [a, v, c],
    [a, b, v],
    [c, a, v],
    [v, a, b],
  ][i % 6]
  return '#' + ((r << 16) + (g << 8) + blue).toString(16).padStart(6, '0')
}
export type Legend = {
  name: string
  unit: string
  colors: string[]
  labels: string[]
  discrete: boolean
  marks: number[]
}
function range(a: ArrayLike<number>, factor = 1) {
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < a.length; i++) {
    min = Math.min(min, a[i] * factor)
    max = Math.max(max, a[i] * factor)
  }
  return [min, max]
}
const num = (n: number) => Number(n.toPrecision(4)).toString()
function ramp(
  l: Layer,
  unit: string,
  colors: string[],
  marks: number[],
  labels = marks.map(num),
): Legend {
  return { name: layers[l], unit, colors, labels, marks, discrete: false }
}
const hex = (s: string) => parseInt(s.slice(1), 16)
export function palette(p: Domain, layer: Layer): Legend {
  const { state: s } = p
  if (globalOnly(layer) && p.level) throw Error('此图层仅支持星球尺度')
  switch (layer) {
    case 'plates':
      return {
        name: '板块编号',
        unit: '',
        colors: Array.from({ length: p.config.plates }, (_, i) => plateColor(i)),
        labels: Array.from({ length: p.config.plates }, (_, i) => String(i + 1)),
        discrete: true,
        marks: [],
      }
    case 'age':
      return ramp(
        layer,
        '百万年',
        ['#ffe7a4', '#ed9258', '#b85168', '#724687', '#3a557b', '#183449'],
        [0, 20, 50, 90, 140, 200],
      )
    case 'uplift':
      return ramp(
        layer,
        'mm/年',
        ['#345391', '#53b7c3', '#dfe5ce', '#eab768', '#bb4845', '#702449'],
        [-0.15, -0.03, 0, 0.06, 0.25, 0.8],
      )
    case 'rock':
      return ramp(
        layer,
        '',
        ['#532e42', '#ac7258', '#f2d7a1', '#80aca9', '#46496b'],
        [-1, -0.5, 0, 0.5, 1],
        ['易蚀', '', '中等', '', '抗蚀'],
      )
    case 'temperature':
      return ramp(
        layer,
        '°C',
        ['#655e9c', '#618ac2', '#92d8e2', '#fcf2c4', '#f6bc6b', '#e16d4f', '#9b354c'],
        [-30, -20, -10, 0, 10, 20, 30],
      )
    case 'rain':
      return ramp(
        layer,
        'mm/年',
        ['#d4985e', '#e5ca8f', '#dbdcac', '#8fc690', '#439981', '#28778f', '#234574', '#37284f'],
        [0, 150, 350, 650, 1000, 1600, 2500, 4000],
      )
    case 'water':
      return ramp(
        layer,
        'mm/年',
        ['#453636', '#ab8158', '#cebd88', '#afd7b1', '#5db4bd', '#3882b2', '#253869'],
        [0, 20, 60, 150, 350, 800, 2000],
      )
    case 'biome':
      return {
        name: layers[layer],
        unit: '',
        colors: biomeColors,
        labels: biomes,
        discrete: true,
        marks: [],
      }
    case 'erosion':
    case 'sediment': {
      const [, max] = range(layer === 'erosion' ? s.eroded : s.sediment)
      const top = Math.max(
        0.001,
        portable.pow(10, Math.ceil((portable.log(max || 0.001) / Math.LN10) * 2) / 2),
      )
      return ramp(
        layer,
        'm',
        layer === 'erosion'
          ? ['#18364a', '#2d7f84', '#acc781', '#f5d57b', '#da744e', '#82294e']
          : ['#1e3040', '#446484', '#658e93', '#c1b77e', '#f4bb69', '#fce6c0'],
        [0, 0.001, 0.01, 0.05, 0.25, 1].map((k) => k * top),
      )
    }
    case 'height': {
      const [min, max] = range(p.channel?.bed ?? s.z)
      if (!p.level)
        return ramp(
          layer,
          'm',
          [
            '#101f47',
            '#275388',
            '#4f9cb3',
            '#9bd8d6',
            '#719e6e',
            '#d6c280',
            '#b6774a',
            '#905751',
            '#ece6df',
          ],
          [-8000, -4000, -1000, -1, 0, 500, 1500, 3000, 5000],
        )
      if (max <= 0 || min >= 0) {
        const colors =
          max <= 0
            ? ['#0d2045', '#184067', '#2d6f91', '#56a4b1', '#b7e3cb']
            : ['#497b68', '#9eac66', '#e5bc82', '#b96d4d', '#774849', '#eee7da']
        return ramp(
          layer,
          'm',
          colors,
          colors.map((_, i) => min + ((max - min || 1) * i) / (colors.length - 1)),
        )
      }
      return ramp(
        layer,
        'm',
        ['#102349', '#337a99', '#8ed7d2', '#65a071', '#d1c47a', '#ba774e', '#8a5251', '#f1f0e7'],
        [min, min * 0.44, min * 0.0001, 0, max * 0.18, max * 0.4, max * 0.68, max],
      )
    }
    default:
      return {
        name: '自然地貌',
        unit: '',
        labels: ['深海', '浅海', '森林', '草原', '荒漠', '山岩', '冰雪'],
        colors: ['#133763', '#4da8b5', '#387752', '#9ba860', '#dbb379', '#937457', '#e5f1f6'],
        discrete: true,
        marks: [],
      }
  }
}
// Packed sRGB for texture calculations. Vertex exports convert to linear RGB.
export function tint(a: number, b: number, k: number) {
  const j = 1 - k
  return (
    ((j * (a >> 16) + k * (b >> 16) + 0.5) << 16) |
    (((j * ((a >> 8) & 255) + k * ((b >> 8) & 255) + 0.5) | 0) << 8) |
    ((j * (a & 255) + k * (b & 255) + 0.5) | 0)
  )
}
export function interpolate(marks: number[], colors: number[], n: number) {
  if (n <= marks[0]) return colors[0]
  for (let i = 1; i < marks.length; i++) {
    if (n < marks[i])
      return tint(colors[i - 1], colors[i], (n - marks[i - 1]) / (marks[i] - marks[i - 1]))
  }
  return colors.at(-1)!
}
const depths = [0, 25, 190, 950, 2500, 4300, 6500, 10500]
const seas = [0x70c9bc, 0x3eaaae, 0x238496, 0x226697, 0x184d7d, 0x123b66, 0x0b2a4d, 0x07182e]
export const oceanColor = (height: number) => interpolate(depths, seas, -height)
const riverDepths = [0, 0.25, 1.4, 4, 12, 25, 50]
const riverColors = [0xb8c79c, 0x79bba3, 0x439d9e, 0x2c8394, 0x1d687e, 0x175270, 0x113956]
export const riverColor = (depth: number) => interpolate(riverDepths, riverColors, depth)
const moist = [0, 0.16, 0.3, 0.54, 0.75, 1.03, 1.6, 2.7]
const plants = [0xc9935c, 0xe0b97e, 0xd8bf78, 0xafb368, 0x799a51, 0x548245, 0x31744e, 0x195747]
const cool = [0xb78c68, 0xcdac78, 0xb5ae72, 0x89965c, 0x588451, 0x3f7854, 0x2d6a51, 0x24584b]
export function nature(z: number, t: number, wet: number, grain: number) {
  const vegetation = tint(
    interpolate(moist, cool, wet),
    interpolate(moist, plants, wet),
    smooth(3, 21, t),
  )
  const tundra = tint(0x96916f, 0x71826c, smooth(0.16, 0.86, wet))
  const ice = 1 - smooth(-13, -5.5, t + grain * 3)
  const forest = tint(vegetation, tundra, 1 - smooth(-5, 2.5, t))
  const altitude = z + grain * 350
  const stone = tint(0xb9946c, 0x827367, smooth(1150, 3300, altitude))
  const rocky = tint(forest, stone, 0.86 * smooth(1150, 3150, altitude))
  const peaks = smooth(2300, 3900, altitude) * (1 - smooth(-8, 5, t))
  return tint(rocky, 0xeaf4f6, Math.max(peaks, ice))
}
export function fieldFor(p: Domain, l: Layer): ArrayLike<number> {
  const { climate: c, state: s } = p
  switch (l) {
    case 'rain':
      return s.rainfall
    case 'water':
      return s.runoff.map((v) => v * 1000)
    case 'rock':
      return s.lithology
    case 'temperature':
      return c.temp
    case 'uplift':
      return s.forcing
    case 'biome':
      return c.biome
    case 'age':
      return (p as Planet).tectonics.crust.age
    case 'plates':
      return (p as Planet).tectonics.crust.owner
    case 'sediment':
      return s.sediment
    case 'erosion':
      return s.eroded
    case 'natural':
      return s.rainfall.map((v, i) => v / Math.max(1, c.pet[i]))
    default:
      return p.channel?.bed ?? s.z
  }
}
export function paint(p: Domain, l: Layer, legend = palette(p, l)) {
  const colors = legend.colors.map(hex)
  return (
    value: number,
    z: number,
    sea: boolean,
    lake: boolean,
    t: number,
    grain: number,
    continent: number,
  ) => {
    if (l === 'natural') return sea ? oceanColor(z) : lake ? 0x4e9caa : nature(z, t, value, grain)
    if (l === 'plates' || l === 'biome') return colors[value] ?? 0
    if (l === 'age' && continent > 0.5) return 0x627365
    if (sea && (l === 'erosion' || l === 'water' || l === 'rock'))
      return tint(oceanColor(z), 0x172e43, 0.55)
    return interpolate(legend.marks, colors, value)
  }
}

const linear = Uint8Array.from({ length: 256 }, (_, i) => {
  const v = i / 255
  return Math.round(255 * (v <= 0.04045 ? v / 12.92 : portable.pow((v + 0.055) / 1.055, 2.4)))
})
export function vertexColors(p: Domain, l: Layer) {
  const field = fieldFor(p, l),
    color = paint(p, l),
    z = p.channel?.bed ?? p.state.z,
    water = p.channel?.water,
    out = new Uint8Array(p.mesh.n * 4)
  for (let i = 0; i < p.mesh.n; i++) {
    const continent = l === 'age' ? (p as Planet).tectonics.crust.continental[i] : 0
    const rgb =
      l === 'natural' && water && water[i] > 0.01
        ? riverColor(water[i])
        : color(
            field[i],
            z[i],
            !!p.flow.ocean[i],
            p.flow.lakeFraction[i] > 0.5,
            p.climate.temp[i],
            0,
            continent,
          )
    out[4 * i] = linear[(rgb >> 16) & 255]
    out[4 * i + 1] = linear[(rgb >> 8) & 255]
    out[4 * i + 2] = linear[rgb & 255]
    out[4 * i + 3] = 255
  }
  return out
}
