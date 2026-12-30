import { type Job, type Result } from './protocol.ts'
import { Atlas } from './session.ts'
import { frame } from './frame.ts'
import { traceAt, traceMask } from './tracing.ts'
import { Grid } from '../cartography/grid.ts'
import { Texture } from '../cartography/texture.ts'
import { layers, vertexColors } from '../cartography/colors.ts'
import { riverCollection } from '../cartography/rivers.ts'
import { gates } from '../nesting/transfer.ts'
import { records } from '../export/records.ts'
import { terrainGLB } from '../export/mesh.ts'
import { pngHeight, geotiff } from '../export/elevation.ts'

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
  if (!Object.hasOwn(layers, layer) || ![0.25, 1, 4, 12].includes(density)) throw Error('图层设置无效')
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
  const file = (contents: Uint8Array | string, type: string, suffix: string) => {
    const part = typeof contents === 'string' ? contents : (contents as Uint8Array<ArrayBuffer>)
    send({ id, kind: 'file', suffix, file: new Blob([part], { type }) })
  }
  if (format === 'glb')
    return file(terrainGLB(p, vertexColors(p, layer)), 'model/gltf-binary', '-terrain.glb')
  if (format === 'fields') return file(records(p, r), 'application/json', '-mesh.json')
  if (format === 'rivers')
    return file(
      JSON.stringify(riverCollection(p, gates[p.level] * density)),
      'application/geo+json',
      '-rivers.geojson',
    )
  const t = cache?.grid.width === width ? cache : new Texture(new Grid(p.mesh, width))
  if (format === 'map')
    return send({
      id,
      kind: 'image',
      map: t.draw(p, layer, relief),
      mask: job.gauge === undefined ? undefined : traceMask(p, t.grid, job.gauge),
    })
  const elevation = { values: t.sample(p), width, height: t.grid.height, window: p.projection?.spec }
  if (format === 'tiff') return file(geotiff(elevation), 'image/tiff', '-elevation.tif')
  if (format !== 'png16') throw Error('不支持的文件格式')
  const { min, max, data } = await pngHeight(elevation)
  file(data, 'image/png', '-h16_' + min.toFixed(3) + '_' + max.toFixed(3) + 'm.png')
}
self.onmessage = ({ data }: MessageEvent<Job>) => {
  run(data).catch((e) =>
    send({ kind: 'error', id: data.id, message: e instanceof Error ? e.message : String(e) }),
  )
}
