import { atlasMap, colors, key } from './map.ts'
import type { Atlas } from '../../scripts/basin-view.ts'

const get = (id: string) => document.getElementById(id)!
const data: Atlas = JSON.parse(get('dataset').textContent!)
const report = data.report
const map = atlasMap(data)
const names = ['单流向', '多流向', '河槽约束']
const groups = ['views', 'modes', 'cuts', 'background', 'tabs']
const options = [0, 2, 1, 0, 0]
const pct = (n: number) => (100 * n).toFixed(1) + '%'
const num = (n: number) => n.toFixed(2)
const dl = (rows: string[][]) =>
  '<dl>' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>'
const kpi = (label: string, val: string, color: string, n?: number) =>
  '<div><label>' +
  label +
  '</label><b style="color:' +
  color +
  '">' +
  val +
  '</b>' +
  (n === undefined
    ? ''
    : '<div class="bar"><i style="background:' + color + ';width:' + pct(n) + '"></i></div>') +
  '</div>'
get('cuts').innerHTML = report.results[0].tests
  .map((v) => '<button>' + v.cutoff.toFixed(v.cutoff === 0.215 ? 3 : 2) + '</button>')
  .join('')
groups.forEach((id, i) =>
  get(id)
    .querySelectorAll('button')
    .forEach((button, index) => {
      button.onclick = () => {
        options[i] = index
        refresh()
      }
    }),
)
function table(labels: string[], rows: string[][]) {
  return (
    '<table><thead><tr>' +
    labels.map((v) => '<th>' + v + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (cells, i) =>
          '<tr aria-current="' +
          (i === options[1]) +
          '">' +
          cells.map((v) => '<td>' + v + '</td>').join('') +
          '</tr>',
      )
      .join('') +
    '</tbody></table>'
  )
}
function chart() {
  const { annual } = report.results[options[1]]
  const x = (i: number) => 23 + 9.42 * i,
    y = (q: number) => 119 - q * 1.53
  let svg =
    '<svg class="chart" role="img" aria-label="1991 至 2020 年观测及模拟年均流量，右侧底色区为后十年验证期" viewBox="0 0 306 141"><rect x="207" width="94" height="119" fill="#74e7ca0e"/><text x="212" y="11" fill="#85cebb">验证期</text>'
  for (const q of [0, 20, 40, 60])
    svg +=
      '<path stroke="#344650" d="M22 ' +
      y(q) +
      'h278"/><text fill="#9cabb3" y="' +
      (y(q) + 3) +
      '" x="3">' +
      q +
      '</text>'
  for (const i of [0, 10, 20, 29])
    svg +=
      '<text text-anchor="middle" fill="#9cabb3" x="' +
      (x(i) - (i === 29 ? 5 : 0)) +
      '" y="134">' +
      annual[i].year +
      '</text>'
  for (const [field, color] of [
    ['raw', colors.sim],
    ['fitted', colors.near],
    ['flow', colors.ref],
  ] as const) {
    svg +=
      '<polyline stroke-width="1.8" stroke-linejoin="round" fill="none" stroke="' +
      color +
      '" points="' +
      annual.map((a, i) => x(i) + ',' + y(a[field])).join(' ') +
      '"/>'
  }
  return (
    svg +
    '<path id="cursor" stroke="#a5bcc9" stroke-dasharray="2 3" d="M0 14V119"/></svg><output id="annual"></output>'
  )
}
function enableChart() {
  const svg = document.querySelector<SVGSVGElement>('.chart')!
  const records = report.results[options[1]].annual
  svg.setAttribute('tabindex', '0')
  svg.setAttribute('role', 'slider')
  svg.setAttribute('aria-valuemin', '1991')
  svg.setAttribute('aria-valuemax', '2020')
  let index = 29
  function show(i: number) {
    index = Math.min(29, Math.max(0, i))
    const v = records[index]
    get('cursor').setAttribute('transform', 'translate(' + (23 + index * 9.42) + ' 0)')
    svg.setAttribute('aria-valuenow', String(v.year))
    svg.setAttribute(
      'aria-valuetext',
      v.year +
        ' 年，观测 ' +
        num(v.flow) +
        '，原参数 ' +
        num(v.raw) +
        '，标定后 ' +
        num(v.fitted) +
        ' 立方米每秒',
    )
    get('annual').innerHTML =
      '<span>' +
      v.year +
      '</span>' +
      [
        [v.flow, colors.ref],
        [v.raw, colors.sim],
        [v.fitted, colors.near],
      ]
        .map(([val, c]) => '<span style="color:' + c + '">' + num(Number(val)) + '</span>')
        .join('') +
      ' m³/s'
  }
  svg.onpointermove = svg.onpointerdown = (e) => {
    const b = svg.getBoundingClientRect()
    show(Math.round((((e.clientX - b.left) / b.width) * 306 - 23) / 9.42))
  }
  svg.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      show(index + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  }
  show(index)
}
function refresh() {
  groups.forEach((id, i) =>
    get(id)
      .querySelectorAll('button')
      .forEach((b, j) => b.setAttribute('aria-pressed', String(options[i] === j))),
  )
  const [view, mode, cut, bg, tab] = options
  const run = report.results[mode],
    v = run.tests[cut]
  get('note').textContent =
    ['探索低流量支流', '汇流图常规显示门槛', '中等流量门槛', '地形图淡线下限', '地形图常规显示门槛'][
      cut
    ] + '，仅影响河线提取。'
  map(view, mode, cut, bg)
  if (tab === 0) {
    get('results').innerHTML =
      '<div class="three">' +
      kpi('参考覆盖率', pct(v.recall), colors.ref, v.recall) +
      kpi('模拟吻合率', pct(v.precision), colors.sim, v.precision) +
      kpi('F1 得分', v.f1.toFixed(3), colors.near, v.f1) +
      '</div>' +
      table(
        ['汇流方式', '覆盖率', '吻合率', 'F1'],
        report.results.map((r, i) => {
          const m = r.tests[cut]
          return [names[i], pct(m.recall), pct(m.precision), m.f1.toFixed(3)]
        }),
      ) +
      dl([
        ['主干覆盖率', pct(v.mainCoverage)],
        ['参考 / 模拟河长', v.refKm.toFixed(1) + ' / ' + v.simKm.toFixed(1) + ' km'],
        ['参考河段平均偏距', Math.round(v.mean) + ' m'],
        ['模拟汇水面积', num(v.area) + ' km²'],
        ['流域面积交并比', pct(v.iou)],
      ]) +
      '<p class="hint">按河长统计。参考与模拟河线相距不超过 300 m 计为吻合。可切到「距离偏差」定位缺失支流。</p>'
  } else {
    const { holdout: h, factor } = run
    get('results').innerHTML =
      '<div class="three">' +
      kpi('测站观测', num(h.observed), colors.ref) +
      kpi('原参数', num(h.raw.q), colors.sim) +
      kpi('标定后', num(h.fitted.q), colors.near) +
      '</div>' +
      '<div class="keys">' +
      key(colors.ref, '观测') +
      key(colors.sim, '径流系数 55%') +
      key(colors.near, '标定 ' + pct(factor)) +
      '</div>' +
      chart() +
      '<h3>2011–2020 年验证期 <small> · m³/s</small></h3>' +
      dl([
        ['均值偏差', pct(h.raw.bias) + ' → ' + pct(h.fitted.bias)],
        ['年均流量绝对误差', num(h.raw.mae) + ' → ' + num(h.fitted.mae)],
      ]) +
      '<p class="hint">仅用 1991–2010 年的水量与降水估计径流系数。地图固定使用 55%，方便对比汇流算法。</p>'
    enableChart()
  }
}
const modal = get('modal') as HTMLDialogElement
function dialog(title: string, body: string) {
  get('title').textContent = title
  get('detail').innerHTML = body
  modal.showModal()
}
get('close').onclick = () => modal.close()
modal.onclick = (e) => {
  if (e.target === modal) modal.close()
}
get('help').onclick = () =>
  dialog(
    '如何读这张图',
    '<p><b>真实地形上的静态汇流</b><br/>同一地形、同一降水，分别运行三种算法。河槽约束从空白历史开始。这里检验河网的空间位置，不能测出长期改道频率。</p>' +
      '<p><b>偏差与河网门槛</b><br/>河线间距按 300 m 判定。覆盖率以参考河长为分母，吻合率以模拟河长为分母。F1 为两者调和平均。指标按不超过 50 m 的子段统计，偏差图按各绘制线段中点着色。调整流量门槛会改变提取出的支流数量。</p>' +
      '<p><b>测站与边界</b><br/>以测站为中心，用 450 m 窗口捕获首次到达的流量。测站公布面积 ' +
      num(report.reportedArea) +
      ' km²。参考边界采用整段 NHDPlusV2 汇水单元（' +
      num(report.referenceArea) +
      ' km²）。模拟独立划分汇水范围，边界按 50% 贡献比例绘制。交并比按实际贡献加权。</p>' +
      '<p><b>数据来源</b><br/><a href="https://waterdata.usgs.gov/monitoring-location/USGS-14306500/" target="_blank" rel="noopener">USGS 14306500</a> · 10,958 个日均流量值，含 16 个估算日。地形采用 USGS 3DEP，参考河网来自 <a href="https://waterdata.usgs.gov/blog/nldi-intro" target="_blank" rel="noopener">NLDI</a>。<br/>' +
      report.prism +
      ' ，访问于 ' +
      report.accessed +
      '。年降水栅格约 4 km。滚轮或双指缩放，拖动平移。</p>',
  )
function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  modal.close()
}
get('export').onclick = () => {
  dialog(
    '导出验证结果',
    '<button id="png">当前地图 · PNG</button><button id="md">完整对照报告 · Markdown</button><button id="json">逐年结果和全部指标 · JSON</button><p>报告包含三种汇流方式、五档流量门槛和网格分辨率实验。</p>',
  )
  get('json').onclick = () =>
    download(
      'alsea-results.json',
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    )
  get('md').onclick = () =>
    download('alsea-report.md', new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' }))
  get('png').onclick = () => {
    const src = get('map') as HTMLCanvasElement,
      out = document.createElement('canvas')
    const ratio = Math.min(2.5, Math.max(1.5, devicePixelRatio))
    out.width = src.width
    const narrow = src.width / ratio < 555
    const extra = narrow ? 25 : 0
    out.height = src.height + Math.ceil((68 + extra) * ratio)
    const g = out.getContext('2d')!
    g.fillStyle = '#101d25'
    g.fillRect(0, 0, out.width, out.height)
    g.drawImage(src, 0, 0)
    g.scale(ratio, ratio)
    const y = src.height / ratio
    g.font = '600 12px "Segoe UI","Microsoft YaHei",sans-serif'
    g.fillStyle = '#fff'
    g.fillText(
      'Alsea River   /   ' +
        names[options[1]] +
        ' · ' +
        report.results[options[1]].tests[options[2]].cutoff +
        ' m³/s   /   ' +
        get('views').children[options[0]].textContent,
      12,
      y + 18,
      out.width / ratio - 24,
    )
    let x = 12,
      legendY = y + 36
    if (narrow) g.font = '11px "Segoe UI","Microsoft YaHei",sans-serif'
    for (const k of get('legend').querySelectorAll<HTMLElement>('.key')) {
      g.fillStyle = k.querySelector('i')!.style.color
      const txt = k.textContent!
      if (x + g.measureText(txt).width > out.width / ratio - 8) {
        x = 12
        legendY += 15
      }
      g.fillText(txt, x, legendY)
      x += g.measureText(txt).width + 14
    }
    g.fillStyle = '#aac2ca'
    g.font = '11px "Segoe UI",sans-serif'
    g.fillText(
      'USGS 3DEP · NHDPlusV2 · ' + report.prism + ' · ' + report.accessed,
      12,
      y + 56 + extra,
      out.width / ratio - 24,
    )
    out.toBlob((blob) => {
      if (blob) download('Alsea-' + report.results[options[1]].mode + '.png', blob)
    })
  }
}
refresh()
