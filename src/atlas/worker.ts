import { type Job, type Result } from './protocol.ts'
import { Atlas } from './session.ts'
import { frame } from './frame.ts'
import { traceAt, traceMask } from './tracing.ts'
import { Grid } from '../cartography/grid.ts'
import { Texture } from '../cartography/texture.ts'
import { Files, validateOptions } from '../export/files.ts'
import { terrainArchive } from '../export/archive.ts'
import { riverHistory } from './epochs.ts'

const sim = new Atlas()
let cache: Texture | undefined
const transfer = (o: unknown, set = new Set<ArrayBuffer>()) => {
  if (ArrayBuffer.isView(o) && o.buffer instanceof ArrayBuffer) set.add(o.buffer)
  else if (o && typeof o === 'object' && !(o instanceof Blob))
    for (const v of Object.values(o)) transfer(v, set)
  return set
}
function send(message: Result) {
  self.postMessage(message, { transfer: [...transfer(message)] })
}
async function run(job: Job) {
  const { id, layer, relief, density } = job
  validateOptions({ density, layer }, job.recipe.windows.length)
  if (job.kind === 'history') {
    const series = riverHistory(job.recipe, job.referenceStep, density, sim, (index, total) =>
      send({ id, kind: 'scanning', index, total }),
    )
    send({ id, kind: 'history', series })
    return
  }
  for (const progress of sim.select(job.recipe)) send({ kind: 'progress', progress, id })
  const p = sim.model,
    r = sim.active!
  if (cache?.grid.mesh !== p.mesh) cache = undefined
  if (job.kind === 'trace') {
    if (!cache || cache.grid.width !== job.width) cache = new Texture(new Grid(p.mesh, job.width))
    send({ id, kind: 'trace', trace: traceAt(p, cache.grid, job.gauge) })
    return
  }
  send({ kind: 'drawing', id })
  if (job.kind === 'render') {
    const width = job.preview ? (p.level ? 896 : 1280) : p.level ? 1536 : 2048
    if (!cache || cache.grid.width !== width) cache = new Texture(new Grid(p.mesh, width))
    const map = cache.draw(p, layer, relief)
    const trace = job.gauge === undefined ? null : traceAt(p, cache.grid, job.gauge)
    send({ id, kind: 'ready', frame: frame(p, r, map, layer, density, relief, trace) })
    return
  }
  const { width, format } = job
  if (![1024, 2048, 3072, 4096].includes(width)) throw Error('导出尺寸无效')
  const files = new Files(p, r, { width, layer, density, relief }, cache)
  if (format === 'archive') {
    const file = await terrainArchive(files, (index, total) =>
      send({ id, kind: 'packing', index, total }),
    )
    return send({ id, kind: 'file', file, suffix: '-terrain.zip' })
  }
  if (format === 'map') {
    const t = files.texture
    return send({
      id,
      kind: 'image',
      map: t.draw(p, layer, relief),
      mask: job.gauge === undefined ? undefined : traceMask(p, t.grid, job.gauge),
    })
  }
  const { contents, type, suffix } = await files.encode(format)
  const part = typeof contents === 'string' ? contents : (contents as Uint8Array<ArrayBuffer>)
  send({ id, kind: 'file', suffix, file: new Blob([part], { type }) })
}
self.onmessage = ({ data }: MessageEvent<Job>) => {
  run(data).catch((e) =>
    send({ kind: 'error', id: data.id, message: e instanceof Error ? e.message : String(e) }),
  )
}
