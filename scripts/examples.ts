import { writeFileSync, mkdirSync } from 'node:fs'
import {
  type Recipe,
  type Model,
  Atlas,
  recipe,
  worldDefaults,
  enter,
  mouth,
  riverSite,
  bankSite,
  statistics,
  nodePosition,
  place,
  Files,
  checkBalance,
  transit,
} from '../src/api.ts'
import { pngTexture } from '../src/export/elevation.ts'

const folder = 'examples/preview'
mkdirSync(folder, { recursive: true })
const active = new Atlas()
function select(r: Recipe) {
  for (const _ of active.select(r)) {
  }
  return active.model
}
const peak = (p: Model) => place(nodePosition(p, statistics(p).peak))
function visit(find: (p: Model) => { lon: number; lat: number } | null) {
  const focus = find(active.model)
  if (!focus) throw Error('未找到示例选点')
  select({ ...enter(active.active!, focus), focus })
}
async function save(id: string) {
  const p = active.model,
    r = active.active!
  const stats = statistics(p)
  checkBalance(stats)
  if (p.level && 'boundary' in p) {
    const audit = p.audit()
    if (audit.estuaries.isolated > 0 || transit(p).connected !== audit.trunks)
      throw Error('示例水系未接通 ' + id)
  }
  const { texture } = new Files(p, r, { width: p.level ? 200 : 272 })
  const rendered = texture.draw(p, 'natural')
  const { surface, rgb } = rendered
  if (surface)
    for (let i = 0; i < rgb.length; i += 4) {
      const a = surface[i + 3] / 255
      for (let c = i; c < i + 3; c++) rgb[c] = Math.round((1 - a) * rgb[c] + a * surface[c])
    }
  const image = await pngTexture(rendered, { id })
  writeFileSync(folder + '/' + id + '.png', image)
  writeFileSync('examples/' + id + '.world.json', JSON.stringify(r, null, 2) + '\n')
  console.log(id, p.level, p.mesh.n, Math.round(stats.max), image.length)
}
select(recipe())
visit(peak)
await save('range')
select(recipe())
visit(() => ({ lon: -75, lat: -89.5 }))
await save('south')
select(recipe())
visit(riverSite)
visit(riverSite)
visit(riverSite)
await save('channel')
visit(bankSite)
await save('bank')
select(recipe({ ...worldDefaults, seed: 46, quality: 'quick' }))
visit(mouth)
visit(mouth)
await save('estuary')
const world = select(
  recipe({ ...worldDefaults, seed: 17, quality: 'quick', pattern: 'islands', crust: 31 }),
)
select({ ...active.active!, focus: peak(world) })
await save('islands')
