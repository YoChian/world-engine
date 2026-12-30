import { type Place } from '../planet/geo.ts'
export const get = (id: string) => document.getElementById(id)!
export const button = (id: string) => get(id) as HTMLButtonElement
export const input = (id: string) => get(id) as HTMLInputElement
export const select = (id: string) => get(id) as HTMLSelectElement
export const dialog = (id: string) => get(id) as HTMLDialogElement
export const label = (id: string, text: string) => {
  get(id).textContent = text
}
export const format = (x: number, digits = 0) =>
  x.toLocaleString('en-US', { maximumFractionDigits: digits })
export const precise = (x: number) =>
  Math.abs(x) < 1e-8 ? '0' : Math.abs(x) < 0.01 ? x.toPrecision(2) : format(x, 2)
export const coord = (p: Place, digits = 2) =>
  Math.abs(p.lat).toFixed(digits) +
  '°' +
  (p.lat < 0 ? 'S' : 'N') +
  '  ' +
  Math.abs(p.lon).toFixed(digits) +
  '°' +
  (p.lon < 0 ? 'W' : 'E')
export const distance = (m: number) => (m >= 1000 ? format(m / 1000, 2) + ' km' : format(m, 2) + ' m')
export const duration = (years: number) =>
  years && years >= 10000 ? format(years / 10000, 2) + ' 万年' : format(years) + ' 年'
export function range(el: HTMLInputElement) {
  el.style.setProperty(
    '--value',
    (100 * (el.valueAsNumber - (Number(el.min) || 0))) / (Number(el.max) - Number(el.min)) + '%',
  )
}
export function fold() {
  for (const item of document.querySelectorAll('.panel')) item.classList.remove('shown')
  get('scrim').hidden = true
}
export function sheet(id: string) {
  fold()
  get(id).classList.add('shown')
  get('scrim').hidden = false
}
let timer = 0
export function toast(message: string, ms = 3400) {
  clearTimeout(timer)
  const panel = get('toast')
  panel.hidden = false
  panel.textContent = message
  timer = window.setTimeout(() => (panel.hidden = true), ms)
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a'),
    url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export const canvasFile = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((ok, fail) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : fail(Error('图像编码失败'))), 'image/png'),
  )
