import { type Recipe, decode } from './recipe.ts'
import type { Mode } from './camera.ts'
import { get, button, dialog } from './dom.ts'
import { scaleNames } from '../nesting/window.ts'
import { extent } from './details.ts'

export type Sample = { recipe: Recipe; mode: Mode }
type Card = Sample & { id: string; title: string; hint: string; src: string }
declare const SAMPLES: Card[]

/** Only the preview pixels and recipes are bundled. The selected world is
 * recomputed by the same worker as an imported file. */
export function gallery(open: (item?: Sample) => void) {
  const sheet = dialog('gallery'),
    grid = get('gallery-grid')
  for (const sample of SAMPLES) {
    const r = decode(sample.recipe),
      level = r.windows.length
    const el = document.createElement('button')
    el.dataset.example = sample.id
    const img = document.createElement('img')
    img.alt = ''
    img.src = sample.src
    const title = document.createElement('strong'),
      info = document.createElement('span'),
      hint = document.createElement('small')
    title.textContent = sample.title
    info.textContent = scaleNames[level] + ' · ' + (level ? extent(level) : '种子 ' + r.config.seed)
    hint.textContent = sample.hint
    el.append(img, title, info, hint)
    el.onclick = () => {
      sheet.close()
      open({ recipe: r, mode: sample.mode })
    }
    grid.append(el)
  }
  button('previous-map').onclick = () => {
    sheet.close()
    open()
  }
  return (previous?: Recipe) => {
    const back = button('previous-map')
    back.hidden = !previous
    if (previous)
      back.textContent =
        '返回原地图 · ' + previous.config.seed + ' / ' + scaleNames[previous.windows.length]
    sheet.showModal()
  }
}
