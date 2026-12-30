import { YEAR } from '../engine/fields.ts'
import { clamp } from '../planet/geo.ts'
import { type Destination } from '../analysis/drainage.ts'
import {
  coord,
  dialog,
  distance,
  format,
  get,
  button,
  input,
  select,
  range,
  download,
  label,
  precise,
  fold,
} from './dom.ts'
import { traceRecord } from './tracing.ts'
import type { View } from './view.ts'

export const destinations: Record<Destination, string> = {
  sea: '入海',
  border: '流出窗口',
  terminal: '湖盆消耗',
  dry: '断流',
}
export const shortArea = (a: number) =>
  a >= 1e12
    ? format(a / 1e10, 1) + ' 万 km²'
    : a >= 1e6
      ? format(a / 1e6, 2) + ' km²'
      : a >= 10000
        ? format(a / 10000, 2) + ' ha'
        : format(a, 1) + ' m²'
const volume = (q: number) => (q > 0 && q < 0.1 ? precise(q * 1000) + ' L/s' : precise(q) + ' m³/s')

export function openProfile(view: View, name: string) {
  const f = view.frame!,
    t = f.trace!
  const d = dialog('profile-dialog')
  const a = t.stations,
    selected = t.selected
  const stats = [
    ['图内加权汇水', shortArea(t.area)],
    ['选点流量', volume(t.measured / YEAR)],
    ['下游主支', distance(t.downstream) + ' · ' + destinations[t.destination]],
    ['本地贡献', volume(t.local / YEAR)],
    ['跨界贡献', volume(t.external / YEAR)],
    ['上游湖盆损耗', volume(t.absorbed / YEAR)],
  ]
  get('basin-stats').innerHTML = stats
    .map(
      ([k, v]) => '<div class="metric"><small>' + k + '</small><b title="' + v + '">' + v + '</b></div>',
    )
    .join('')
  label(
    'trace-note',
    '黄色竖线为选点。以供水最多的上游支路和流量最大的下游支路绘制剖面，面积按所有分支加权。汇水范围限于当前网格。' +
      (view.probe?.river ? '这里追踪附近的网格节点，重建水深和断面流量不参与汇流。' : '') +
      (t.destination === 'sea' ? '最后一段截到海岸，河口显示该支路流量。' : ''),
  )
  const axis = select('profile-field'),
    el = get('long-profile'),
    slider = input('station')
  const width = 506,
    left = 55,
    right = width - 12,
    top = 12,
    bottom = 136
  let at = selected
  slider.max = String(Math.max(1, a.length - 1))
  slider.disabled = a.length < 2
  const px = (k: number) => left + (right - left) * (t.distance ? a[k].distance / t.distance : 0.5)
  const draw = () => {
    const field = axis.value as 'terrain' | 'surface' | 'flux'
    let lo = Infinity,
      hi = -Infinity
    for (const s of a) {
      lo = Math.min(lo, s[field])
      hi = Math.max(hi, s[field])
    }
    if (lo === hi) {
      hi += 0.5
      lo -= 0.5
    }
    if (field === 'flux') lo = 0
    const y = (h: number) => bottom - ((bottom - top) * (h - lo)) / (hi - lo)
    const tick = (x: number, y: number, anchor: string, v: string) =>
      '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '" fill="#abc1d0">' + v + '</text>'
    const round = (v: number) => Math.round(v * 100) / 100
    const path = a.map((v, k) => (k ? 'L' : 'M') + round(px(k)) + ' ' + round(y(v[field]))).join('')
    const line = (x: number, c: string) =>
      '<path d="M' +
      x +
      ' ' +
      top +
      'V' +
      bottom +
      '" stroke="' +
      c +
      '" stroke-width="1.6" stroke-dasharray="4 3"/>'
    let ticks = ''
    for (let j = 0; j <= 4; j++) {
      const v = lo + (j / 4) * (hi - lo)
      ticks +=
        '<path d="M' +
        left +
        ' ' +
        y(v) +
        'H' +
        right +
        '" stroke="#365164"/>' +
        tick(
          left - 9,
          y(v) + 4,
          'end',
          Math.abs(v) > 9999 ? format(v / 1e3, 1) + 'k' : format(v, hi - lo < 10 ? 2 : 0),
        )
    }
    const h = y(a[at][field])
    const c = field === 'flux' ? '#66d7fa' : '#8be3bf'
    el.innerHTML =
      '<svg viewBox="0 0 ' +
      width +
      ' 163" role="img" aria-label="沿程剖面，黄色竖线标出选点" font-size="12">' +
      ticks +
      '<path d="' +
      path +
      'L' +
      px(a.length - 1) +
      ' ' +
      bottom +
      'H' +
      px(0) +
      'Z" fill="' +
      c +
      '" opacity=".12"/>' +
      '<path d="' +
      path +
      '" fill="none" stroke="' +
      c +
      '" stroke-width="2.2" stroke-linejoin="round"/>' +
      line(px(selected), '#ffd173') +
      (at === selected ? '' : line(px(at), '#e4fbf9')) +
      '<circle cx="' +
      px(at) +
      '" cy="' +
      h +
      '" r="4.6" fill="#123344" stroke="' +
      c +
      '" stroke-width="2.6"/>' +
      tick(left, 157, 'start', '0') +
      tick((left + right) / 2, 157, 'middle', '沿河距离') +
      tick(right, 157, 'end', distance(t.distance)) +
      '</svg>'
    slider.value = String(at)
    range(slider)
    const s = a[at]
    get('station-value').innerHTML =
      '<b>' +
      (at === selected ? '选点 · ' : s.tidal ? '河口 · ' : '') +
      '节点 ' +
      s.node +
      '</b>　' +
      coord(s, f.level >= 3 ? 5 : 3) +
      '<br>沿程 ' +
      distance(s.distance) +
      '　地形 ' +
      precise(s.terrain) +
      ' m　流量 ' +
      volume(s.flux)
  }
  slider.oninput = () => {
    at = slider.valueAsNumber
    draw()
  }
  axis.onchange = draw
  const sample = (e: PointerEvent) => {
    const b = el.getBoundingClientRect(),
      x = ((e.clientX - b.left) * width) / b.width
    const target = clamp((x - left) / (right - left)) * t.distance
    let next = 0
    for (let i = 1; i < a.length; i++)
      if (Math.abs(a[i].distance - target) < Math.abs(a[next].distance - target)) next = i
    if (next !== at) {
      at = next
      draw()
    }
  }
  el.onpointerdown = sample
  el.onpointermove = (e) => {
    if (e.buttons === 1) sample(e)
  }
  button('save-trace').onclick = () =>
    download(
      new Blob([JSON.stringify(traceRecord(t, { ...f.recipe, focus: view.selected }))], {
        type: 'application/json',
      }),
      name + '-basin-' + t.gauge + '.json',
    )
  button('go-station').onclick = () => {
    d.close()
    fold()
    const { lon, lat } = a[at]
    view.select({ lon, lat }, true)
  }
  draw()
  d.showModal()
}
