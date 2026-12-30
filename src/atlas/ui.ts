import type { View } from './view.ts'
import type { Frame } from './frame.ts'
import type { Mode } from './camera.ts'
import type { Overlays } from './overlays.ts'
import { layers, type Layer, globalOnly } from '../cartography/colors.ts'
import { WORLD_DT, LAST_STEP } from '../planet/settings.ts'
import { MAX_LOCAL_STEP } from '../nesting/patch.ts'
import { scaleNames } from '../nesting/window.ts'
import { currentStep } from './recipe.ts'
import { patterns, qualities, legend } from './details.ts'
import { icon } from './icons.ts'
import { get, input, select, button, coord, label, format, range, distance, duration } from './dom.ts'
import type { Place } from '../planet/geo.ts'
const swatches: Record<Layer, [string, string, string]> = {
  natural: ['自然', 'plants', '#87d9aa'],
  height: ['高程', 'peak', '#edc897'],
  plates: ['板块', 'plates', '#d39ffa'],
  age: ['洋壳年龄', 'age', '#9db5e6'],
  uplift: ['抬升', 'uplift', '#ee946c'],
  rock: ['岩性', 'layers', '#ddad9d'],
  temperature: ['气温', 'temp', '#f3b278'],
  rain: ['降水', 'rain', '#7abbed'],
  water: ['径流', 'water', '#5dd2dc'],
  biome: ['群系', 'tree', '#98c972'],
  erosion: ['剥蚀', 'erosion', '#e29a74'],
  sediment: ['沉积', 'sediment', '#d1bc8c'],
}
const options = {
  rivers: '河流水系',
  relief: '地形阴影',
  borders: '板块边界',
  velocity: '板块运动',
  wind: '风向',
  grid: '经纬网',
  surface: '河道水面',
}
type Toggle = keyof typeof options
export function makeLayers(view: View, swap: (l: Layer) => void, render: () => void) {
  const overlays = view.overlays
  for (const layer of Object.keys(layers) as Layer[]) {
    const [name, pic, color] = swatches[layer]
    const b = document.createElement('button')
    b.type = 'button'
    b.title = layers[layer]
    b.dataset.layer = layer
    b.style.setProperty('--swatch', color)
    b.setAttribute('aria-pressed', String(layer === 'natural'))
    b.innerHTML = icon(pic) + name
    b.onclick = () => swap(layer)
    get('layers').append(b)
  }
  for (const key of Object.keys(options) as Toggle[]) {
    const l = document.createElement('label')
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.id = 'o-' + key
    el.checked = key === 'relief' || overlays[key as keyof Overlays]
    const text = document.createElement('span')
    text.textContent = options[key]
    l.append(el, text)
    el.onchange = () => {
      if (key === 'relief') {
        render()
        return
      }
      overlays[key] = el.checked
      if (key === 'wind' && el.checked) overlays.velocity = false
      if (key === 'velocity' && el.checked) overlays.wind = false
      if (view.frame) {
        syncOptions(view)
        view.redraw()
        legend(view)
      }
    }
    get('options').append(l)
  }
  select('density').onchange = render
}
export function syncOptions(view: View) {
  const { level, layer, relief, density } = view.frame!
  for (const el of document.querySelectorAll<HTMLButtonElement>('[data-layer]')) {
    const key = el.dataset.layer as Layer
    el.hidden = level > 0 && globalOnly(key)
    el.setAttribute('aria-pressed', String(key === layer))
  }
  label('count-layers', level ? '10' : '12')
  for (const key of Object.keys(options) as Toggle[]) {
    const el = input('o-' + key)
    el.checked = key === 'relief' ? relief : view.overlays[key]
    el.parentElement!.hidden =
      (level > 0 && (key === 'borders' || key === 'velocity')) ||
      (key === 'surface' && (!level || layer !== 'natural'))
    if (key === 'grid') el.nextElementSibling!.textContent = level ? '方格网' : '经纬网'
  }
  select('density').value = String(density)
  get('river-controls').hidden = !view.overlays.rivers
  input('o-surface').disabled = !view.frame?.map.surface
}
export function trail(f: Frame, back: (level: number) => void) {
  const el = get('trail')
  el.replaceChildren()
  for (let k = 0; k <= f.level; k++) {
    if (k) el.insertAdjacentHTML('beforeend', icon('right'))
    const item = document.createElement(k === f.level ? 'span' : 'button')
    item.innerHTML = (k ? '' : icon('globe')) + scaleNames[k]
    if (k < f.level) item.onclick = () => back(k)
    el.append(item)
  }
}
export function time(f: Frame, step = currentStep(f.recipe)) {
  label('time', duration(step * f.dt))
  range(input('timeline'))
}
export function timeScale(f: Frame) {
  const slider = input('timeline'),
    max = f.level ? MAX_LOCAL_STEP : LAST_STEP
  slider.max = String(max)
  slider.value = String(currentStep(f.recipe))
  const count = f.level ? 4 : 6
  const years = f.level ? f.dt * max : WORLD_DT * max
  const unit = years >= 10000 ? '万年' : '年'
  const rangeMax = years >= 10000 ? years / 1e4 : years
  get('ticks').innerHTML = Array.from(
    { length: count + 1 },
    (_, i) => '<span>' + format((rangeMax * i) / count, 2) + (i === count ? ' ' + unit : '') + '</span>',
  ).join('')
  label('timeline-title', f.level ? scaleNames[f.level] + '演化' : '行星演化')
  time(f)
}
export function names(f: Frame) {
  const { pattern, quality, seed } = f.recipe.config
  label('world-type', patterns[pattern] + ' · ' + qualities[quality])
  label('seed', '世界 ' + seed)
  button('settings').title = '编辑生成参数 · 种子 ' + seed
  const s = f.summary
  const showRiver = f.terrain.area > s.total * 0.02
  button('summary').querySelector('span')!.innerHTML =
    scaleNames[f.level] +
    '概览<small>' +
    (showRiver ? '河面 ' : '陆域 ') +
    format((100 * (showRiver ? f.terrain.area : s.land)) / s.total, 1) +
    '% · ' +
    format(f.terrain.max) +
    ' m</small>'
}
export function modes(view: View) {
  const c = view.camera
  document.body.dataset.mode = c.mode
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
    const m = b.dataset.mode as Mode
    b.hidden = (!!c.plane && m === 'globe') || (!c.plane && m === 'terrain')
    b.setAttribute('aria-pressed', String(c.mode === m))
  }
  get('terrain-tools').hidden = !view.tile
  if (view.tile) {
    const slider = input('height-factor')
    slider.max = String(view.tile.limit)
    slider.value = String(c.vertical)
    slider.disabled = view.tile.limit === 1
    if (slider.disabled) slider.style.setProperty('--value', '0%')
    else range(slider)
    label('height-factor-label', c.vertical + '×')
  }
}
export function hover(view: View, p?: Place) {
  if (p) label('position', coord(p, view.frame?.level ? 5 : 2))
  else
    label(
      'position',
      view.tile
        ? '拖动旋转 · 右键平移 · 滚轮缩放'
        : (view.camera.mode === 'globe' ? '拖动旋转' : '拖动平移') + ' · 滚轮缩放 · 点击选点',
    )
}
export function scaleBar(view: View) {
  const c = view.camera,
    el = get('mapscale')
  const zoom = format(c.zoom, 2) + '×'
  if (!view.frame?.extent || view.tile) {
    el.textContent = zoom + ' · ' + distance(view.frame?.spacing ?? 0) + ' 网格'
    return
  }
  const px = c.scene().size / view.frame.extent.width
  const raw = 86 / px
  const step = 10 ** Math.floor(Math.log10(raw))
  const m = (raw / step >= 5 ? 5 : raw / step >= 2 ? 2 : 1) * step
  const html = '<i style="width:' + Math.round(m * px) + 'px"></i> ' + distance(m)
  if (el.innerHTML !== html) el.innerHTML = html
}
