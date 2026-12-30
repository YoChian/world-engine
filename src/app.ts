import { defaults, DT, INITIAL_STEP, MAX_STEP, type Params, type Preset } from './engine/fields.ts'
import { MapView } from './view/map.ts'
import { icon } from './view/icons.ts'
import { legends, type Layer } from './view/layers.ts'
import type { Reply, Request, Frame } from './protocol.ts'
declare const WORKER_JS: string

const get = (id: string) => document.getElementById(id)!
const input = (id: string) => get(id) as HTMLInputElement
const button = (id: string) => get(id) as HTMLButtonElement
const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const setFill = (el: HTMLInputElement) =>
  el.style.setProperty('--fill', (100 * (+el.value - Number(el.min))) / (+el.max - Number(el.min)) + '%')
document
  .querySelectorAll<HTMLElement>('[data-i]')
  .forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.i!)))
const map = new MapView()
const timeline = input('time')
const routing = get('routing') as HTMLSelectElement
const source = URL.createObjectURL(new Blob([WORKER_JS], { type: 'text/javascript' }))
const modal = get('modal') as HTMLDialogElement

type Numeric = Exclude<keyof Params, 'preset' | 'seed' | 'routing'>
const settings: [Numeric, string, number, number, number, string][] = [
  ['uplift', '构造抬升率', 0, 4, 0.1, 'mm/年'],
  ['rain', '基准年降水', 0, 3000, 50, 'mm'],
  ['gradient', '降水梯度', -90, 90, 5, '%'],
  ['erodibility', '侵蚀强度', 0, 3, 0.05, '×'],
  ['contrast', '岩性差异', 0, 100, 5, '%'],
  ['settling', '沉积强度', 0, 3, 0.05, '×'],
]

let worker: Worker
let active = { ...defaults },
  draft = { ...defaults }
let playing = false,
  busy = false,
  exporting = false
let layer: Layer = 'relief'
let target = INITIAL_STEP
let timer = 0,
  notice = 0,
  seekTimer = 0
let inflight = INITIAL_STEP

function tip(text: string) {
  get('tip').textContent = text
  get('tip').hidden = false
  clearTimeout(notice)
  notice = window.setTimeout(() => (get('tip').hidden = true), 3000)
}
function changed() {
  return Object.keys(active).some((k) => active[k as keyof Params] !== draft[k as keyof Params])
}
function updateApply() {
  button('apply').innerHTML = icon('refresh') + (changed() ? '应用并重算' : '重新计算')
}
function renderSettings() {
  input('seed').value = String(draft.seed)
  routing.value = draft.routing
  document
    .querySelectorAll<HTMLElement>('[data-terrain]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.terrain === draft.preset)))
  for (const [key, , , , step, unit] of settings) {
    const el = input(key)
    el.value = String(draft[key])
    setFill(el)
    const n = draft[key]
    const value =
      key === 'gradient'
        ? n === 0
          ? '无梯度'
          : (n > 0 ? '西侧偏湿 ' : '东侧偏湿 ') + Math.abs(n)
        : step >= 1
          ? fmt(n)
          : n.toFixed(step < 0.1 ? 2 : 1)
    get(key + 'Val').innerHTML =
      value + (n === 0 && key === 'gradient' ? '' : '<small>' + unit + '</small>')
  }
  updateApply()
}
for (const [key, name, min, max, step] of settings) {
  get('controls').insertAdjacentHTML(
    'beforeend',
    '<label class="control"><span class="row">' +
      name +
      '<output id="' +
      key +
      'Val" for="' +
      key +
      '"></output></span><input type="range" id="' +
      key +
      '" aria-label="' +
      name +
      '" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '"></label>',
  )
  input(key).oninput = () => {
    draft[key] = +input(key).value
    renderSettings()
  }
}
get('presets')
  .querySelectorAll('button')
  .forEach(
    (b) =>
      (b.onclick = () => {
        draft.preset = b.dataset.terrain as Preset
        renderSettings()
      }),
  )
get('dice').onclick = () => {
  draft.seed = Math.floor(Math.random() * 2147483648)
  renderSettings()
}
input('seed').oninput = () => {
  draft.seed = Math.max(0, Math.min(2147483647, Math.floor(Number(input('seed').value))))
  updateApply()
}
input('seed').onchange = renderSettings
routing.onchange = () => {
  draft.routing = routing.value as Params['routing']
  updateApply()
}
input('seed').onkeydown = (e) => {
  if (e.key === 'Enter') button('apply').click()
}
get('reset').onclick = () => {
  draft = { ...defaults }
  renderSettings()
}
get('drawer').onclick = () => document.body.classList.add('open')
function closePanel() {
  document.body.classList.remove('open')
}
get('scrim').onclick = get('closePanel').onclick = closePanel
renderSettings()

function setPlaying(on: boolean) {
  playing = on
  clearTimeout(timer)
  const b = button('play')
  b.innerHTML = icon(on ? 'pause' : 'play')
  b.title = on ? '暂停' : '播放'
  b.setAttribute('aria-label', b.title)
  status()
  if (on && !busy) tick()
}
function status() {
  const box = get('status')
  box.classList.toggle('working', busy || exporting)
  box.querySelector('span')!.textContent = exporting
    ? '导出中'
    : playing
      ? '演化中'
      : busy
        ? '计算中'
        : '已暂停'
  button('export').disabled = !map.frame || busy || exporting || playing
}
function updateClock() {
  timeline.value = String(target)
  setFill(timeline)
  get('years').textContent = fmt(target * DT)
}
function message(r: Request) {
  worker.postMessage(r)
}
function fail(message: string) {
  setPlaying(false)
  busy = false
  exporting = false
  get('loading').hidden = true
  get('status').querySelector('span')!.textContent = '计算失败'
  console.error(message)
  tip('计算失败，请重新计算。' + message)
  button('export').disabled = true
}
function start() {
  closePanel()
  setPlaying(false)
  clearTimeout(seekTimer)
  active = { ...draft }
  updateApply()
  worker?.terminate()
  busy = true
  exporting = false
  inflight = target
  get('loading').hidden = false
  get('loading').lastElementChild!.textContent = '生成地形与河网…'
  get('inspect').hidden = true
  map.pin = -1
  worker = new Worker(source)
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.kind === 'error') {
      fail(data.message)
      return
    }
    if (data.kind === 'file') {
      exporting = false
      status()
      const url = URL.createObjectURL(new Blob([data.json], { type: 'application/json' }))
      download(url, 'json')
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
      return
    }
    if (data.kind === 'progress') {
      get('loading').lastElementChild!.textContent = '演化至 ' + fmt(data.step * DT) + ' 年…'
      return
    }
    busy = false
    map.set(data)
    updateBudget(data)
    get('loading').hidden = true
    status()
    if (data.step !== target || data.layer !== layer) {
      request()
      return
    }
    updateClock()
    if (playing) {
      if (target === MAX_STEP) setPlaying(false)
      else timer = window.setTimeout(tick, 45)
    }
  }
  worker.onerror = (e) => fail(e.message || '后台线程启动失败')
  message({ kind: 'start', params: active, step: target, layer })
  updateClock()
  status()
}
function request() {
  updateClock()
  if (busy || !map.frame) return
  if (map.frame.step === target && map.frame.layer === layer) {
    if (playing) timer = window.setTimeout(tick, 45)
    status()
    return
  }
  busy = true
  inflight = target
  status()
  if (Math.abs(map.frame.step - inflight) > 25) {
    get('loading').lastElementChild!.textContent = '更新地貌…'
    get('loading').hidden = false
  }
  message({ kind: 'seek', step: target, layer })
}
function tick() {
  if (!playing || busy) return
  target = target === MAX_STEP ? 0 : Math.min(MAX_STEP, target + Number(input('speed').value))
  request()
}
function updateBudget(frame: Frame) {
  const b = frame.budget
  get('summary').innerHTML = [
    ['最高海拔', fmt(b.peak) + ' m'],
    ['陆地面积', fmt(b.land / 1e6) + ' km²'],
    ['沉积存量', (b.stored / 1e9).toFixed(1) + ' km³'],
    ['网格数', fmt(frame.z.length)],
  ]
    .map(([k, v]) => '<span>' + k + '<b>' + v + '</b></span>')
    .join('')
}
get('apply').onclick = start
get('play').onclick = () => setPlaying(!playing)
get('next').onclick = () => {
  setPlaying(false)
  target = Math.min(MAX_STEP, target + 1)
  request()
}
get('first').onclick = () => {
  setPlaying(false)
  target = 0
  request()
}
timeline.max = String(MAX_STEP)
timeline.oninput = () => {
  setPlaying(false)
  target = Number(timeline.value)
  updateClock()
  clearTimeout(seekTimer)
  seekTimer = window.setTimeout(request, 90)
}
timeline.onchange = () => {
  clearTimeout(seekTimer)
  request()
}
for (const [id, l] of Object.entries(legends)) {
  const el = document.createElement('button')
  el.innerHTML = icon(id) + l.name
  el.setAttribute('aria-pressed', String(layer === id))
  el.onclick = () => {
    layer = id as Layer
    get('layers')
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b === el)))
    clearTimeout(timer)
    request()
  }
  get('layers').append(el)
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePanel()
  if (
    e.code === 'Space' &&
    !modal.open &&
    ['BODY', 'CANVAS'].includes((e.target as HTMLElement).tagName)
  ) {
    e.preventDefault()
    setPlaying(!playing)
  }
})

function dialog(title: string, html: string) {
  modal.querySelector('h2')!.textContent = title
  get('dialogContent').innerHTML = html
  modal.showModal()
}
get('close').onclick = () => modal.close()
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.close()
})
get('help').onclick = () => {
  setPlaying(false)
  const b = map.frame?.budget
  dialog(
    '区域地貌演化模型',
    '<p><b>模拟范围</b><br>120 × 90 km，24,576 个不规则网格。海平面固定在 0 m，四周为开放边界。默认从 20 万年处预览，左侧回到起点按钮可看初始地形。</p>' +
      '<p><b>时间与地形</b><br>每步 2,500 年。抬升场模拟地壳垂直运动，裂谷中心可沉降。降水由东西梯度和地形修正，55% 形成径流。按坡降汇流，洼地按溢流高度连通。河水先移走沉积层，再切削基岩，泥沙在下游沉积或离开区域。</p>' +
      '<p><b>汇流方式</b><br>原版将水流全部送往最陡下坡。多流向按高差和距离分配水与泥沙，平坦洼地沿溢流路径排出。蓝线按各分支的流量绘制，金线逐段追踪分流占比最大的路径。</p>' +
      '<p><b>河槽约束</b><br>默认模式让大流量更集中。达到 0.06 m³/s 后记录河槽，淤高满 1 m 且河床不低于侧方平原时，才允许更强且路径更短的分支接替。旧路受阻时立即重新分流。淤高以本河槽扣除构造运动后的最低河床为基准。阈值是实验设定。</p>' +
      '<p><b>查看与对比</b><br>滚轮或双指缩放，拖动平移。点选节点查看数据及下游路径。修改参数后点击应用，将从第 0 年重算至当前时刻。播放倍率表示每帧步数。颜色超出图例时按上限显示。</p>' +
      '<p><b>模型边界</b><br>这是简化的区域实验，尚未模拟板块漂移、真实大气环流、湖泊蓄水和海底沉积。地形纹理只用于渲染。</p>' +
      (b
        ? '<p><b>当前收支</b></p><dl>' +
          [
            ['年径流输入', fmt(b.input) + ' m³/年'],
            ['年径流输出', fmt(b.output) + ' m³/年'],
            ['基岩损失', (b.eroded / 1e9).toFixed(3) + ' km³'],
            ['区域沉积', (b.stored / 1e9).toFixed(3) + ' km³'],
            ['边界输出', (b.exported / 1e9).toFixed(3) + ' km³'],
            ['泥沙相对误差', (Math.abs(b.sedimentError) / Math.max(1, b.eroded)).toExponential(2)],
            ...(active.routing === 'channels'
              ? [
                  ['淤高改道（累计网格次数）', fmt(b.avulsions)],
                  ['旧路受阻（累计网格次数）', fmt(b.blocked)],
                ]
              : []),
          ]
            .map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>')
            .join('') +
          '</dl>'
        : ''),
  )
}
function download(url: string, format: string) {
  const a = document.createElement('a')
  a.href = url
  a.download =
    ['world', active.seed, active.routing, map.frame!.step * DT, map.frame!.layer].join('-') +
    '.' +
    format
  a.click()
}
get('export').onclick = () => {
  dialog(
    '导出当前时刻',
    '<p>种子 ' +
      active.seed +
      ' · ' +
      fmt(map.frame!.step * DT) +
      ' 年 · ' +
      legends[map.frame!.layer].name +
      '图层</p>' +
      '<button id="saveMap" class="primary">保存全域地图 · PNG</button><button id="saveData" class="outline">导出网格与模拟数据 · JSON</button>' +
      '<p>PNG 包含当前河网显示设置。JSON 保留未插值的高程、各物理场、汇流关系与收支。</p>',
  )
  get('saveMap').onclick = () => {
    download(map.png(), 'png')
    modal.close()
  }
  get('saveData').onclick = () => {
    exporting = true
    status()
    message({ kind: 'export' })
    modal.close()
  }
}
start()
