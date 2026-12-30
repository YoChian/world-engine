import { type Result, type Job, type Settings } from './protocol.ts'
import { gallery, type Sample } from './gallery.ts'
import { compareReport, compareState } from './comparison.ts'
import { showHistory } from './history.ts'
import type { Series } from './epochs.ts'
import {
  type Recipe,
  recipe,
  enter,
  back,
  decode,
  openRecipe,
  currentStep,
  seek,
  filename as recipeName,
} from './recipe.ts'
import { type Place } from '../planet/geo.ts'
import { version } from '../version.ts'
import { type Layer, globalOnly } from '../cartography/colors.ts'
import { LAST_STEP } from '../planet/settings.ts'
import { MAX_LOCAL_STEP } from '../nesting/patch.ts'
import { MAX_LEVEL, scaleNames } from '../nesting/window.ts'
import { type Frame } from './frame.ts'
import { type Mode } from './camera.ts'
import { compose } from './overlays.ts'
import { View } from './view.ts'
import { openProfile } from './profile.ts'
import { icon, decorate } from './icons.ts'
import { inspector, legend, detailReport, summaryReport } from './details.ts'
import { makeLayers, modes, names, scaleBar, hover, syncOptions, time, timeScale, trail } from './ui.ts'
import { editor, randomSeed, modalActions, exportDialog, type Format } from './forms.ts'
import {
  get,
  input,
  button,
  select,
  dialog,
  fold,
  label,
  sheet,
  toast,
  download,
  canvasFile,
} from './dom.ts'

declare const WORKER_JS: string
const source = URL.createObjectURL(new Blob([WORKER_JS], { type: 'text/javascript' }))
decorate()
get('engine-version').textContent = 'v' + version
modalActions()
const view = new View(get('stage'))
const frame = () => view.frame!
const slider = input('timeline')
let counter = 0,
  playing = false,
  timer = 0
let busy: Job | undefined, worker: Worker | undefined
const histories = new WeakMap<object, Series>()
let reset = false,
  target: Place | undefined
let cinematic = false
type Bookmark = Sample & { layer: Layer }
let previous: Bookmark | undefined
let galleryRequest: { target: Mode; keep?: Bookmark } | undefined
let tracing = false
let overlayBackup: Pick<View['overlays'], 'rivers' | 'borders' | 'velocity' | 'wind'> | undefined
let pendingStep: number | undefined,
  scrubbing = false
const mode = () => (frame().level ? MAX_LOCAL_STEP : LAST_STEP)
const current = () => currentStep(frame().recipe)

function refresh() {
  const ready = !!view.frame,
    locked = !ready || !!busy || playing
  document.body.dataset.busy = String(!!busy)
  for (const id of [
    'settings',
    'random',
    'export',
    'import',
    'enter',
    'mobile-enter',
    'examples',
    'guide-examples',
    'compare',
  ])
    button(id).disabled = locked
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-layer],#trail button'))
    b.disabled = locked
  for (const id of ['summary', 'more', 'goto', 'trace']) button(id).disabled = !ready || !!busy
  if (ready && !busy && !tracing && view.probe?.marine) button('trace').disabled = true
  button('previous').disabled = locked || !current()
  button('next').disabled = locked || current() === mode()
  button('change-bar').disabled = locked || !view.difference
  slider.disabled = !ready || (!!busy && (busy.kind !== 'render' || reset))
  select('density').disabled = locked
  input('o-relief').disabled = locked
  button('play').disabled = !ready || (!!busy && !playing)
  const title = playing ? '暂停' : '播放'
  const play = button('play')
  if (play.title !== title) {
    play.title = title
    play.setAttribute('aria-label', title)
    play.innerHTML = icon(playing ? 'pause' : 'play')
  }
  get('loading').hidden = ready
  const pending = !!busy && ready && (!playing || busy.kind === 'export')
  get('pending').hidden = !pending
  get('trail').hidden = pending
  get('cancel').hidden = !!busy || ready
  document.body.classList.toggle('starting', !ready)
}
function halt(full = true) {
  clearTimeout(timer)
  const was = playing
  playing = false
  refresh()
  if (full && was && cinematic && !busy) render(frame().recipe)
}
function complete() {
  busy = undefined
  refresh()
}
function fail(e: unknown) {
  galleryRequest = undefined
  const msg = e instanceof Error ? e.message : String(e)
  playing = false
  pendingStep = undefined
  scrubbing = false
  reset = false
  target = undefined
  clearTimeout(timer)
  worker?.terminate()
  worker = undefined
  busy = undefined
  if (view.frame) {
    tracing = !!frame().trace
    syncOptions(view)
    timeScale(frame())
    toast(msg, 6000)
  } else {
    label('phase', '暂时无法生成')
    label('phase-note', msg)
    label('cancel', '使用快速档重试')
  }
  refresh()
}
function progress(m: Result) {
  const el = get('pending').querySelector('span')!
  if (m.kind === 'scanning') {
    el.textContent = '逐步检查河网 · ' + m.index + ' / ' + m.total
  } else if (m.kind === 'packing') {
    el.textContent = '打包地形数据 · ' + m.index + ' / ' + m.total
    label('phase-note', el.textContent)
    get('fill').style.width = (100 * m.index) / m.total + '%'
  } else if (m.kind === 'progress') {
    const a = m.progress,
      name = scaleNames[a.level]
    const desc = a.building
      ? a.level
        ? '细化地形与跨界河道'
        : '建立球面和板块'
      : '计算' + name + '演化 · ' + (a.step + 1) + ' / ' + a.target
    el.textContent = desc
    label('phase', '正在生成' + name)
    label('phase-note', desc)
    get('fill').style.width = (a.building ? 6 : 11 + (76 * (a.step + 1)) / Math.max(a.target, 1)) + '%'
  } else {
    el.textContent = busy?.kind === 'export' ? '正在导出文件' : '正在绘制地图'
    label('phase-note', '绘制地表与河流水系')
    get('fill').style.width = '94%'
  }
}
function nextFrame() {
  clearTimeout(timer)
  if (!playing || busy || !view.frame) return
  if (current() >= mode()) {
    halt()
    return
  }
  timer = window.setTimeout(() => {
    if (playing && !busy) render(seek(frame().recipe, current() + 1), false, undefined, true)
  }, 130)
}
function ready(f: Frame, job: Job) {
  const entered = reset
  if (entered) tracing = false
  cinematic = job.kind === 'render' && job.preview
  // Automatic plate styling lives only on the two global plate layers.
  // Apply it on success so cancellation never alters the displayed map.
  if (globalOnly(f.layer) && !overlayBackup) {
    const { rivers, borders, velocity, wind } = view.overlays
    overlayBackup = { rivers, borders, velocity, wind }
    view.overlays.borders = true
    view.overlays.rivers = false
  } else if (!globalOnly(f.layer) && overlayBackup) {
    Object.assign(view.overlays, overlayBackup)
    overlayBackup = undefined
  }
  if (galleryRequest) {
    previous = galleryRequest.keep
    view.camera.mode = galleryRequest.target
    galleryRequest = undefined
  }
  view.show(f, reset, target)
  target = undefined
  reset = false
  trail(f, goBack)
  syncOptions(view)
  names(f)
  if (!scrubbing && pendingStep === undefined) timeScale(f)
  compareState(view)
  legend(view)
  modes(view)
  hover(view)
  complete()
  const warnings = f.coverage?.warnings
  if (warnings?.includes('disconnected_trunk') || warnings?.includes('missed_destination'))
    toast('部分上层河道没有接通，可在概览查看。', 6800)
  else if (warnings?.includes('isolated_mouth')) toast('部分继承河口未连接至外海，可在概览查看。', 6800)
  else if (warnings?.includes('missing_channel'))
    toast('部分干流没有单独的河槽，主支仍接通。可在概览查看。', 6800)
  else if (entered && f.level === MAX_LEVEL && f.terrain.area > f.summary.total * 0.9)
    toast('这片地块大多在河中。返回局部选「河岸」，或切到三维关闭水面看河床。', 7200)
  continueRender()
}
function continueRender() {
  if (scrubbing) return
  if (pendingStep !== undefined) {
    const step = pendingStep
    pendingStep = undefined
    if (step !== current() || cinematic) {
      render(seek(frame().recipe, step))
      return
    }
    timeScale(frame())
  }
  if (playing) nextFrame()
  else if (cinematic) render(frame().recipe)
  else if (tracing && view.probe && frame().trace?.gauge !== view.probe.i) requestTrace()
}
async function receive(msg: Result) {
  if (busy?.id !== msg.id) return
  try {
    switch (msg.kind) {
      case 'progress':
      case 'scanning':
      case 'packing':
      case 'drawing':
        return progress(msg)
      case 'error':
        return fail(msg.message)
      case 'ready':
        return ready(msg.frame, busy)
      case 'history':
        complete()
        if (view.difference) {
          histories.set(view.difference, msg.series)
          showHistory(view, filename(), msg.series)
        }
        return
      case 'trace':
        if (tracing && view.probe?.i === msg.trace.gauge) {
          frame().trace = msg.trace
          view.redraw()
          inspector(view)
          legend(view)
        }
        complete()
        continueRender()
        return
      case 'file':
        download(msg.file, filename() + msg.suffix)
        complete()
        toast('文件已生成')
        return
      case 'image': {
        const id = busy.id,
          blob = await canvasFile(compose(frame(), view.overlays, msg.map, msg.mask, view.difference))
        if (busy?.id !== id) return
        download(blob, filename() + '-' + frame().layer + '.png')
        complete()
        toast('地图已生成')
        return
      }
    }
  } catch (e) {
    fail(e)
  }
}
function submit(job: Job) {
  if (busy) return
  busy = job
  get('pending').querySelector('span')!.textContent =
    job.kind === 'export' ? '正在导出文件' : job.kind === 'trace' ? '追踪各支流贡献' : '正在生成地形'
  refresh()
  try {
    if (!worker) {
      worker = new Worker(source)
      worker.onmessage = ({ data }: MessageEvent<Result>) => void receive(data)
      worker.onerror = (e) => {
        e.preventDefault()
        fail(e.message || '无法启动计算线程，请在新版浏览器中打开页面')
      }
      worker.onmessageerror = () => fail('无法读取计算结果')
    }
    worker.postMessage(job)
  } catch (e) {
    fail(e)
  }
}
function settings(r: Recipe, l: Layer = frame()?.layer ?? 'natural'): Settings {
  return {
    recipe: r,
    layer: r.windows.length && globalOnly(l) ? 'natural' : l,
    relief: input('o-relief').checked,
    density: Number(select('density').value),
  }
}
function render(r: Recipe, recenter = false, site?: Place, preview = false, l?: Layer) {
  if (busy) return
  reset = recenter
  target = site
  submit({
    kind: 'render',
    id: ++counter,
    ...settings(r, l),
    preview,
    gauge: tracing && !recenter ? view.probe?.i : undefined,
  })
}
function goBack(level: number) {
  if (busy || playing) return
  const f = frame()
  if (level >= f.level) return
  fold()
  render(back(f.recipe, level), true, f.recipe.windows[level])
}
function enterPlace() {
  if (busy || playing || !view.selected) return
  fold()
  if (frame().level >= MAX_LEVEL) {
    openExport(frame())
    return
  }
  render(enter(frame().recipe, view.selected), true, view.selected)
}
function filename() {
  return recipeName(frame().recipe)
}
async function save(format: Format, width: number) {
  if (busy || !view.frame) return
  const f = frame()
  const saved = decode({ ...f.recipe, focus: view.selected })
  if (format === 'recipe') {
    download(
      new Blob([JSON.stringify(saved, null, 2)], { type: 'application/json' }),
      filename() + '.world.json',
    )
    toast('世界配方已生成')
    return
  }
  if (format === 'screenshot') {
    const name = filename() + '-' + view.camera.mode + '.png'
    download(await canvasFile(view.capture()), name)
    toast('当前视角已生成')
    return
  }
  submit({
    kind: 'export',
    id: ++counter,
    format,
    width,
    gauge: f.trace?.gauge,
    recipe: saved,
    layer: f.layer,
    density: f.density,
    relief: f.relief,
  })
}
const openExport = exportDialog((format, width) => void save(format, width).catch(fail))
const openEditor = editor((c) => {
  fold()
  render(recipe(c, frame().recipe.worldStep), true)
})
function changeLayer(l: Layer) {
  if (!view.frame || busy || playing) return
  fold()
  const old = frame().layer
  if (l === old) return
  render(frame().recipe, false, undefined, false, l)
}
makeLayers(view, changeLayer, () => {
  if (view.frame) render(frame().recipe)
})
for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
  b.onclick = () => {
    view.switchMode(b.dataset.mode as Mode)
    modes(view)
    hover(view)
  }
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-site]')) {
  b.onclick = () => {
    if (!view.frame) return
    const site = frame().sites[b.dataset.site as keyof Frame['sites']]
    if (site) {
      fold()
      view.select(site, true)
    }
  }
}
function requestTrace() {
  const p = view.probe
  if (!p || busy || playing || !tracing || frame().trace?.gauge === p.i) return
  submit({
    kind: 'trace',
    id: ++counter,
    ...settings(frame().recipe),
    gauge: p.i,
    width: frame().map.width,
  })
}
view.onPick = () => {
  if (!view.frame || !view.probe) return
  if (tracing && frame().trace && frame().trace?.gauge !== view.probe.i) {
    frame().trace = null
    view.redraw()
    legend(view)
  }
  inspector(view)
  if (!busy) button('trace').disabled = !tracing && view.probe.marine
  requestTrace()
}
button('trace').onclick = () => {
  if (busy || !view.probe) return
  halt(false)
  tracing = !tracing
  if (tracing) {
    fold()
    if (cinematic) render(frame().recipe)
    else requestTrace()
  } else {
    frame().trace = null
    view.redraw()
    legend(view)
    inspector(view)
    if (cinematic) render(frame().recipe)
    else refresh()
  }
}
view.onMove = () => {
  scaleBar(view)
  if (view.tile && input('height-factor').valueAsNumber !== view.camera.vertical) modes(view)
}
view.onHover = (p) => hover(view, p)
button('focus').onclick = () => {
  if (view.selected) view.select(view.selected, true)
}
button('reset').onclick = () => view.reset()
button('plus').onclick = () => view.zoom(1.25)
button('minus').onclick = () => view.zoom(0.8)
input('water').onchange = () => {
  view.seaSurface(input('water').checked)
  modes(view)
}
input('height-factor').oninput = () => {
  view.camera.vertical = input('height-factor').valueAsNumber
  modes(view)
  view.draw()
}
button('settings').onclick = () => openEditor(frame().recipe.config)
button('random').onclick = () => {
  fold()
  const r = frame().recipe
  render(recipe({ ...r.config, seed: randomSeed() }, r.worldStep), true)
}
button('help').onclick = () => {
  halt()
  dialog('guide').showModal()
}
button('summary').onclick = () => {
  halt()
  summaryReport(view)
}
button('compare').onclick = () => {
  if (busy || playing || !view.frame) return
  fold()
  if (!view.reference && tracing) {
    tracing = false
    frame().trace = null
    inspector(view)
  }
  view.toggleComparison()
  compareState(view)
  legend(view)
  refresh()
}
button('change-bar').onclick = () => {
  if (!busy && !playing && view.difference) compareReport(view, filename())
}
button('scan-history').onclick = () => {
  const d = view.difference
  if (!d || busy || playing) return
  dialog('changes').close()
  const cached = histories.get(d)
  if (cached) return showHistory(view, filename(), cached)
  const f = frame()
  submit({
    id: ++counter,
    kind: 'history',
    recipe: f.recipe,
    referenceStep: d.before,
    density: f.density,
    layer: f.layer,
    relief: f.relief,
  })
}
button('more').onclick = () => {
  halt()
  if (frame().trace) openProfile(view, filename())
  else if (view.probe && view.selected) detailReport(frame(), view.probe, view.selected)
}
button('enter').onclick = button('mobile-enter').onclick = enterPlace
button('export').onclick = () => openExport(frame())
const openGallery = gallery((item) => {
  const next = item ? { ...item, layer: 'natural' as const } : previous
  if (!next || busy || playing) return
  const f = frame()
  galleryRequest = {
    target: next.mode,
    keep: item
      ? (previous ?? {
          recipe: decode({ ...f.recipe, focus: view.selected }),
          mode: view.camera.mode,
          layer: f.layer,
        })
      : undefined,
  }
  const r = next.recipe
  render(r, true, r.focus ?? r.windows.at(-1), false, next.layer)
})
button('examples').onclick = button('guide-examples').onclick = () => {
  fold()
  dialog('guide').close()
  openGallery(previous?.recipe)
}
button('import').onclick = () => input('file').click()
input('file').onchange = async () => {
  const file = input('file').files?.[0]
  input('file').value = ''
  if (!file) return
  try {
    if (file.size > 65000) throw Error('请选择导出的世界配方，原始网格文件无法作为配方导入')
    const { recipe: r, warning } = openRecipe(JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
    fold()
    render(r, true, r.focus ?? r.windows.at(-1), false, 'natural')
    if (warning) toast(warning, 8000)
  } catch (e) {
    toast(e instanceof SyntaxError ? '文件不是有效的 JSON 配方' : (e as Error).message, 5700)
  }
}
button('abort').onclick = () => fail('已取消，本次结果未应用')
button('cancel').onclick = () => {
  const r = recipe()
  r.config.quality = 'quick'
  render(r, true)
}
button('toggle-tools').onclick = () => sheet('tools')
button('toggle-info').onclick = () => sheet('inspector')
get('scrim').onclick = fold
for (const b of document.querySelectorAll<HTMLButtonElement>('.close-panel')) b.onclick = fold
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') fold()
})
const form = get('coordinates') as HTMLFormElement
const lon = form.elements.namedItem('lon') as HTMLInputElement,
  lat = form.elements.namedItem('lat') as HTMLInputElement
button('goto').onclick = () => {
  halt()
  lon.value = String(view.selected!.lon)
  lat.value = String(view.selected!.lat)
  label('coord-error', '')
  dialog('jump').showModal()
}
form.onsubmit = (e) => {
  e.preventDefault()
  try {
    view.select({ lon: lon.valueAsNumber, lat: lat.valueAsNumber }, true)
    dialog('jump').close()
    fold()
  } catch (e) {
    label('coord-error', (e as Error).message)
  }
}
button('copy-coords').onclick = async () => {
  const value = lon.value + ', ' + lat.value
  try {
    await navigator.clipboard.writeText(value)
    label('coord-error', '已复制经度和纬度')
  } catch {
    label('coord-error', value)
  }
}
button('previous').onclick = () => render(seek(frame().recipe, current() - 1))
button('next').onclick = () => render(seek(frame().recipe, current() + 1))
button('play').onclick = () => {
  if (playing) {
    halt()
    return
  }
  if (busy || !view.frame) return
  playing = true
  refresh()
  render(seek(frame().recipe, current() >= mode() ? 0 : current() + 1), false, undefined, true)
}
slider.oninput = () => {
  if (!view.frame) return
  scrubbing = true
  pendingStep = undefined
  if (playing) halt(false)
  time(frame(), slider.valueAsNumber)
}
function finishSeek() {
  if (!scrubbing || !view.frame) return
  scrubbing = false
  pendingStep = slider.valueAsNumber
  if (!busy) continueRender()
}
slider.onchange = slider.onpointercancel = slider.onblur = finishSeek
slider.onpointerup = () => {
  // A drag back to the original value need not dispatch change.
  setTimeout(finishSeek, 0)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) halt()
})
render(recipe(), true)
