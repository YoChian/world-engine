import { type WorldConfig, LIMITS, worldDefaults, levels, checkConfig } from '../planet/settings.ts'
import { get, button, input, label, range, dialog, format, select } from './dom.ts'
import { icon } from './icons.ts'
import type { Frame } from './frame.ts'
import type { FileFormat } from './protocol.ts'
import { extent } from './details.ts'
import { scaleNames } from '../nesting/window.ts'

export const randomSeed = () => Math.floor(Math.random() * 2147483648)
const controls = {
  plates: ['板块数量', ' 块', 1],
  crust: ['陆壳比例', '%', 1],
  sea: ['相对海平面', ' m', 10],
  motion: ['板块速度', '%', 5],
  warmth: ['赤道海温', ' °C', 1],
  humidity: ['水汽供给', '%', 5],
  incision: ['侵蚀强度', '%', 5],
} as const
type Param = keyof typeof controls
export function editor(onGenerate: (config: WorldConfig) => void) {
  const form = get('editor') as HTMLFormElement
  const param = (k: keyof WorldConfig) =>
    form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement
  const keys = Object.keys(controls) as Param[]
  const display = (key: Param) => {
    const el = param(key) as HTMLInputElement
    range(el)
    label('out-' + key, format(el.valueAsNumber) + controls[key][1])
  }
  const quality = () => {
    const q = param('quality').value as WorldConfig['quality'],
      n = levels[q]
    label(
      'quality-note',
      '星球 ' +
        format(n.sphere) +
        ' 个节点，局部每层约 ' +
        format(n.patch) +
        ' 个。' +
        (q === 'fine' ? '精细档会增加计算时间与内存占用。' : ''),
    )
  }
  for (const key of keys) {
    const [name, , step] = controls[key],
      [lo, hi] = LIMITS[key]
    get('sliders').insertAdjacentHTML(
      'beforeend',
      '<label>' +
        name +
        '<input name="' +
        key +
        '" aria-label="' +
        name +
        '" type="range" min="' +
        lo +
        '" max="' +
        hi +
        '" step="' +
        step +
        '"><output id="out-' +
        key +
        '"></output></label>',
    )
    param(key).oninput = () => display(key)
  }
  param('quality').onchange = quality
  function set(c: WorldConfig) {
    for (const k of Object.keys(c) as (keyof WorldConfig)[]) param(k).value = String(c[k])
    for (const key of keys) display(key)
    quality()
  }
  button('roll').onclick = () => (input('seed-input').value = String(randomSeed()))
  button('defaults').onclick = () => set(worldDefaults)
  form.onsubmit = (e) => {
    e.preventDefault()
    const next = { ...worldDefaults }
    next.seed = input('seed-input').valueAsNumber
    for (const key of keys) next[key] = Number(param(key).value)
    next.quality = param('quality').value as WorldConfig['quality']
    next.pattern = param('pattern').value as WorldConfig['pattern']
    checkConfig(next)
    dialog('config').close()
    onGenerate(next)
  }
  return (c: WorldConfig) => {
    set(c)
    dialog('config').showModal()
  }
}
export type Format = FileFormat | 'recipe' | 'screenshot'
const formats: Record<Format, [string, string, string]> = {
  archive: ['archive', '整套地形数据 · ZIP', '配方、贴图、高程、水体、河网、三维模型、原始网格和清单'],
  recipe: ['file', '世界配方 · JSON', '记录参数、路径、演化时间与最后选点，可重新导入'],
  map: ['map', '整幅地图 · PNG', '平面投影，包含所选图层和叠加线，无界面标记'],
  screenshot: ['image', '当前视角 · PNG', '保留相机方向、缩放与背景，隐藏选点框和界面'],
  texture: ['layers', '地表贴图 · PNG', '整幅底图，保留所选地形阴影，不叠加河流线或河道水面'],
  tiff: ['layers', '浮点高程 · GeoTIFF', '32 位，含坐标系和以米计的真实模型高程'],
  png16: ['peak', '灰度高度图 · PNG', '16 位，米制范围写入文件名和描述块'],
  depth: ['river', '水深 · GeoTIFF', '32 位，干地为零。水域高程加水深得到水面高度'],
  mask: ['layers', '水体分类 · GeoTIFF', '8 位，0 干地、1 海、2 湖、3 可分辨的河道'],
  rivers: ['river', '河流线网 · GeoJSON', '有向河段、分流量、河序与河宽估值'],
  glb: ['terrain', '三维地形 · GLB', '网格、顶点颜色与法线，保留海底和重建河床，原比例'],
  fields: ['grid', '原始网格与过程场 · JSON', '降水、径流、地壳、全部流向占比等，文件较大'],
}
export function exportDialog(save: (format: Format, width: number) => void) {
  for (const [id, [pic, name, note]] of Object.entries(formats)) {
    const b = document.createElement('button')
    b.dataset.format = id
    b.innerHTML =
      icon(pic) +
      '<span><strong>' +
      name +
      '</strong><small>' +
      note +
      '</small></span>' +
      icon('download')
    b.onclick = () => {
      dialog('exporter').close()
      save(id as Format, Number(select('export-width').value))
    }
    get('formats').append(b)
  }
  const widths = select('export-width')
  return (f: Frame) => {
    const current = widths.value || '2048'
    label(
      'export-note',
      '种子 ' +
        f.recipe.config.seed +
        ' · ' +
        scaleNames[f.level] +
        ' · ' +
        extent(f.level) +
        ' · ' +
        f.map.legend.name,
    )
    widths.innerHTML = [1024, 2048, 3072, 4096]
      .map((w) => '<option value="' + w + '">' + w + ' × ' + w * (f.level ? 0.75 : 0.5) + '</option>')
      .join('')
    widths.value = current
    dialog('exporter').showModal()
    dialog('exporter').querySelector('.dialog-body')!.scrollTop = 0
  }
}
export function modalActions() {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.dismiss')) {
    btn.onclick = () => btn.closest('dialog')!.close()
  }
  for (const d of document.querySelectorAll('dialog')) {
    d.onclick = (e) => {
      if (e.target !== d) return
      const r = d.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        d.close()
    }
  }
}
