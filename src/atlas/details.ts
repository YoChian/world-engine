import { type View } from './view.ts'
import { type Frame } from './frame.ts'
import { accent } from './difference.ts'
import { type Sample } from './probe.ts'
import { type Place } from '../planet/geo.ts'
import { biomes } from '../planet/climate.ts'
import { MAX_LEVEL, scaleNames, widths } from '../nesting/window.ts'
import { section, supported } from '../nesting/section.ts'
import { margins } from '../cartography/colors.ts'
import { YEAR } from '../engine/fields.ts'
import { destinations, shortArea } from './profile.ts'
import {
  coord,
  dialog,
  distance,
  duration,
  format,
  get,
  label,
  precise,
  elevation,
  depthLabel,
} from './dom.ts'

export const patterns = { continents: '多大陆', islands: '群岛', supercontinent: '超大陆' }
export const qualities = { quick: '快速', standard: '标准', fine: '精细' }
const percent = (r: number) => format(r * 100, 2) + '%'
const volume = (n: number) => (Math.abs(n) >= 1e9 ? format(n / 1e9, 3) + ' km³' : format(n, 2) + ' m³')
const area = (n: number) => format(n / 1e6, 3) + ' km²'
const error = (n: number, base: number) => (Math.abs(n) / Math.max(1, base)).toExponential(2)
export const extent = (level: number) =>
  level === 0
    ? '全球'
    : format(widths[level] / 1000, 1) + ' × ' + format((widths[level] * 0.75) / 1000, 1) + ' km'
const qLabel = (v: number) => (v > 0 && v < 0.1 ? precise(v * 1000) + ' L/s' : precise(v) + ' m³/s')
export function inspector(view: View) {
  const f = view.frame,
    p = view.probe
  if (!f || !p || !view.selected) return
  const { level } = f
  label('coord', coord(view.selected, level >= 3 ? 5 : level ? 4 : 2))
  const height = elevation(p.z, level >= 3 ? 1 : 0)
  get('elevation').innerHTML = height + ' <small>m</small>'
  const habitat = p.river ? '河道' : biomes[p.bi]
  label('habitat', habitat)
  const t = f.trace
  const list = t
    ? [
        ['加权汇水面积', shortArea(t.area), ''],
        ['节点流量', qLabel(t.measured / YEAR), ''],
        ['本地贡献', qLabel(t.local / YEAR), ''],
        ['跨界贡献', qLabel(t.external / YEAR), ''],
        ['主支去向', destinations[t.destination], ''],
        ['下游距离', distance(t.downstream), ''],
      ]
    : [
        ['年均气温', format(p.temperature, 1), '°C'],
        ['年降水量', format(p.rain), 'mm'],
        ...(p.marine || p.river || p.lake
          ? [[p.river ? '水深估值' : '水深', depthLabel(p.depth), 'm']]
          : [
              [
                '节点流量',
                p.q > 0 && p.q < 0.1 ? precise(1000 * p.q) : precise(p.q),
                p.q > 0 && p.q < 0.1 ? 'L/s' : 'm³/s',
              ],
            ]),
        p.river ? ['断面流量', precise(p.channelQ), 'm³/s'] : ['沉积厚度', precise(p.sediment), 'm'],
        [level ? '累计剥蚀' : '构造板块', level ? precise(p.eroded) : '#' + p.plate, level ? 'm' : ''],
        ['构造抬升', format(p.uplift, 3), 'mm/年'],
      ]
  get('metrics').innerHTML = list
    .map(
      ([key, value, unit]) =>
        '<div class="metric"><small>' + key + '</small><b>' + value + ' <em>' + unit + '</em></b></div>',
    )
    .join('')
  const action = level === MAX_LEVEL ? '导出地块' : '进入' + scaleNames[level + 1]
  get('more').querySelector('span')!.textContent = t ? '纵剖面' : '详细数据'
  get('trace').setAttribute('aria-pressed', String(!!t))
  get('trace').querySelector('span')!.textContent = t ? '结束追踪' : '追踪水系'
  get('enter').querySelector('span')!.textContent = action
  get('enter').querySelector('small')!.textContent =
    level < MAX_LEVEL ? extent(level + 1) : '间距约 ' + distance(f.spacing)
  get('mobile-enter').querySelector('span')!.textContent = action
  get('toggle-info').querySelector('span')!.textContent = habitat + ' · ' + height + ' m'
  for (const el of document.querySelectorAll<HTMLButtonElement>('[data-site]')) {
    const key = el.dataset.site as keyof Frame['sites']
    if (key === 'uplift') el.hidden = !!f.sites.bank
    if (key === 'bank') el.hidden = !f.sites.bank
    el.disabled = !f.sites[key] || (key === 'peak' && f.summary.land === 0)
  }
}
function table(title: string, data: [string, string][]) {
  return (
    '<h3>' +
    title +
    '</h3><dl>' +
    data.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') +
    '</dl>'
  )
}
const note = (text: string) => '<p class="note">' + text + '</p>'
export function detailReport(f: Frame, p: Sample, site: Place) {
  label('report-name', '选点详细数据')
  const flow = p.river ? p.channelQ : p.q * p.fraction
  const { width, depth } = section(flow)
  const sectionData: [string, string][] = []
  if (p.river)
    sectionData.push(
      ['河面高程', elevation(p.z + p.depth, 2) + ' m'],
      ['选点水深', depthLabel(p.depth) + ' m'],
      ['重建前地表', elevation(p.solverZ, 2) + ' m'],
    )
  if (p.river || flow >= f.rivers.gate)
    sectionData.push(
      [p.river ? '断面流量' : '主支流量', qLabel(flow)],
      ['估算河宽', precise(width) + ' m'],
      ['断面平均深度', precise(depth) + ' m'],
      ['河宽拟合范围', supported(flow) ? '样本范围内' : '超出样本范围 · 外推'],
    )
  const extra: [string, string][] = []
  if (p.plate !== null) {
    extra.push(['板块编号', '#' + p.plate], ['板块瞬时速率', format(p.speed!, 2) + ' mm/年'])
    if (p.age !== null) extra.push(['洋壳年龄', format(p.age, 1) + ' 百万年'])
  }
  get('data').innerHTML =
    table('地表与地壳', [
      ['位置', coord(site, 6)],
      ['地貌分类', p.river ? '河道' : biomes[p.bi]],
      [p.river ? '河床高程' : '地表高程', elevation(p.z, 2) + ' m'],
      ...(p.marine || p.lake ? [['水深', depthLabel(p.depth) + ' m'] as [string, string]] : []),
      ...extra,
      ['岩性指数', precise(p.rock)],
      ['构造抬升率', format(p.uplift, 4) + ' mm/年'],
      ['剥蚀记录', precise(p.eroded) + ' m'],
      ['沉积层', precise(p.sediment) + ' m'],
    ]) +
    table('气候和水量', [
      ['年均温', format(p.temperature, 2) + ' °C'],
      ['年降水量', format(p.rain, 1) + ' mm'],
      ['估算蒸散', format(p.evap, 1) + ' mm/年'],
      ['地表径流深', format(p.runoff, 2) + ' mm/年'],
      ['背景风速', precise(p.wind) + ' m/s'],
    ]) +
    (sectionData.length ? table('河流断面估计', sectionData) : '') +
    (p.river
      ? note(
          '断面流量按附近河段的水深加权，窗口边缘还会混合父层数据。核对汇流时请看下方节点的年平均流量和分流比例。',
        )
      : '') +
    table('对应网格节点 · ' + p.i, [
      ['年平均流量', qLabel(p.q)],
      ['主流向接收节点', p.directed ? String(f.fields.receiver[p.i]) : '无下游节点'],
      ['主支分流比例', p.directed ? percent(p.fraction) : '—'],
      ['使用上层河槽约束', f.fields.inherited[p.i] ? '是' : '否'],
    ]) +
    note(
      '连续地表数据由附近节点内插。节点流量与主流向来自权重最大的节点。河宽和河深是基于流量的经验估计，超出实测样本范围的误差更大。',
    )
  dialog('report').showModal()
}
export function summaryReport(view: View) {
  const f = view.frame!
  label('report-name', scaleNames[f.level] + '概览')
  const s = f.summary,
    a = f.coverage,
    c = f.recipe.config
  const data: [string, string][] = [
    ['种子与初始格局', c.seed + ' · ' + patterns[c.pattern]],
    ['行星演化时间', duration(f.recipe.worldStep * 2e6)],
  ]
  if (f.level) data.push(['本层演化时间', duration(f.recipe.windows.at(-1)!.step * f.dt)])
  data.push(
    ['时间步长', duration(f.dt)],
    ['地图范围', extent(f.level)],
    ['节点数', format(f.fields.z.length) + ' · ' + qualities[c.quality]],
    ['目标间距', distance(f.spacing)],
    ['视图绘制', view.renderer],
  )
  const ext: [string, string][] = [
    ['制图流量门槛', qLabel(f.rivers.gate)],
    ['提取河段', format(f.rivers.q.length) + ' 段'],
    ['内陆最大流量', qLabel(s.qMax)],
    ['本地入流', volume(s.input - s.external) + '/年'],
    ['外部来水', volume(s.external) + '/年'],
    ['出流', volume(s.output) + '/年'],
    ['湖泊等损耗', volume(s.lakeLoss) + '/年'],
    ['其中父层封闭盆地', volume(s.terminalLoss) + '/年'],
    ['水量相对误差', error(s.waterError, s.input)],
  ]
  get('data').innerHTML =
    table('网格与时间', data) +
    table('地形与气候', [
      ['海洋面积', area(s.ocean) + ' · ' + percent(s.ocean / s.total)],
      ['陆域面积（含湖泊）', area(s.land) + ' · ' + percent(s.land / s.total)],
      ['估算湖泊面积', area(s.lakes)],
      ['最低至最高', elevation(f.terrain.min, 1) + ' 至 ' + elevation(f.terrain.max, 1) + ' m'],
      ['陆域平均气温', s.land ? format(s.meanTemp, 1) + ' °C' : '—'],
      ['陆域平均年降水', s.land ? format(s.meanRain) + ' mm' : '—'],
    ]) +
    (f.terrain.area
      ? table('河槽重建', [
          ['河面面积估值', area(f.terrain.area) + ' · ' + percent(f.terrain.area / s.total)],
          ['下切体积估值', volume(f.terrain.volume)],
        ]) + note('重建的河床用于地图、三维和高度导出。估算的下切量不计入侵蚀和输沙。')
      : '') +
    table('当前水量收支', ext) +
    (a
      ? table('跨界河道', [
          ['单独布设的干流槽', a.routed + ' / ' + a.trunks],
          ['求解后接通的河段', a.connected + ' / ' + a.trunks],
          ['水流到达指定出口的入口', a.arrived + ' / ' + a.entries],
          ['启用的约束边', format(a.active) + ' / ' + format(a.proposed)],
          ['降雨积分相对误差', a.rainError.toExponential(2)],
          ['边界最大高程差', a.margin.toExponential(2) + ' m'],
        ]) + note('河段按当前主要流向追踪。个别相邻支流可共用河槽。局部来水、降雨和蒸发会改变河口流量。')
      : '') +
    (a && a.estuaries.outlets
      ? table('出海通道', [
          [
            '与外海连通的继承河口',
            a.estuaries.outlets - a.estuaries.isolated + ' / ' + a.estuaries.outlets,
          ],
          ['受保护的水下节点', format(a.inlets.protected)],
          ['初始化调整的节点', format(a.inlets.lowered)],
          ['最大下调高差', a.inlets.maxCut.toFixed(3) + ' m'],
        ]) +
        note(
          a.estuaries.isolated
            ? '有河口未能沿水下地形接到图边海水或继承深海，需检查局部边界。'
            : '沿水下地形复查至图边海水或继承深海。通道在初始化时设定，不参与后续冲淤。',
        )
      : '') +
    table('泥沙体积收支', [
      ['初始储量', volume(s.initial)],
      ['河流与坡面产沙', volume(s.rock)],
      ['跨界输入', volume(s.supply)],
      ['当前储量', volume(s.stored)],
      ['边界输出', volume(s.exported)],
      ['板块回收', volume(s.recycled)],
      ['泥沙相对误差', error(s.sedimentError, s.initial + s.rock + s.supply)],
    ]) +
    note(
      '面积按模拟单元计。全球采用球面面积，局部采用投影平面。水量是当前年平均通量，泥沙是本层累计体积。',
    )
  dialog('report').showModal()
}
export function legend(view: View) {
  const f = view.frame!
  const { colors, labels, discrete, unit, name } = f.map.legend
  const box = get('legend')
  box.hidden = false
  const key = (label: string, color: string) =>
    '<span class="key"><i style="background:' + color + '"></i>' + label + '</span>'
  if (f.trace) {
    box.innerHTML =
      key('汇入比例 · 越亮越高', '#f7b347') + key('上游主支', '#fff4b8') + key('下游主支', '#63fcff')
    return
  }
  if (view.difference) {
    box.innerHTML =
      (view.overlays.rivers ? key('未变', accent.same) : '') +
      key('原有', accent.before) +
      key('新增', accent.after) +
      key('换向点', accent.turn)
    return
  }
  if (view.overlays.borders && !f.level) {
    box.innerHTML = Object.values(margins)
      .map(([n, c]) => key(n, c))
      .join('')
    if (f.layer === 'plates') return
  } else box.innerHTML = ''
  if (discrete) {
    const values = labels.map((n, i) => key(n, colors[i]))
    box.innerHTML += values.join('')
  } else {
    box.innerHTML +=
      '<span>' +
      name +
      (unit ? ' · ' + unit : '') +
      '</span><div class="stretch"><i class="strip" style="background:linear-gradient(90deg,' +
      colors.join(',') +
      ')"></i><div class="labels"><span>' +
      labels[0] +
      '</span><span>' +
      labels[Math.floor(labels.length / 2)] +
      '</span><span>' +
      labels.at(-1) +
      '</span></div></div>'
  }
}
