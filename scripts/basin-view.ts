import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import type { Report } from './validate.ts'
import { readData, terrain } from '../src/validation/data.ts'
import { network, modes, cutoffs } from '../src/validation/analysis.ts'
import { referenceLines } from '../src/validation/metrics.ts'
import type { Mesh } from '../src/engine/mesh.ts'

const path = (s: string) => new URL('../' + s, import.meta.url)
const read = (s: string) => readFileSync(path(s), 'utf8')
const report: Report = JSON.parse(read('validation/report.json'))
const input = readData(),
  t = terrain(input),
  d = input.meta

// Piecewise-linear 50% contribution contour over simulation triangles.
function contour(m: Mesh, share: Float64Array) {
  const edges: number[] = []
  const { xy, triangles: a } = m
  for (let k = 0; k < a.length; k += 3)
    for (let b = 0; b < 3; b++) {
      const i = a[k + b],
        j = a[k + ((b + 1) % 3)]
      const inside = share[i] >= 0.5
      if (inside === share[j] >= 0.5) continue
      const v = (0.5 - share[i]) / (share[j] - share[i])
      for (const c of [0, 1]) edges.push(Math.round((1 - v) * xy[2 * i + c] + v * xy[2 * j + c]))
    }
  return edges
}
const rain = Array.from({ length: (d.width * d.height) / d.rainStep ** 2 }, (_, i) => {
  let sum = 0
  for (let k = i; k < input.rainfall.length; k += (d.width * d.height) / d.rainStep ** 2)
    sum += input.rainfall[k]
  return Math.round(sum / d.years.length)
})
const layers = modes.map((mode, i) => {
  const frames = cutoffs.map((c, k) => {
    const v = network(t, mode, c)
    const expected = report.results[i].tests[k]
    const metricKeys = Object.keys(v.metrics) as (keyof typeof v.metrics)[]
    if (
      metricKeys.some((key) => {
        const value = v.metrics[key],
          saved = expected[key]
        if (typeof value === 'number' && typeof saved === 'number')
          return !(Math.abs(value - saved) <= 1e-9 * Math.max(1, Math.abs(saved)))
        return value !== saved
      })
    )
      throw Error('请先运行 npm run validate:alsea 刷新数据')
    return {
      sim: v.sim.map((line, j) => [
        Math.round(line[0]),
        Math.round(line[1]),
        Math.round(line[2]),
        Math.round(line[3]),
        +line[6].toFixed(4),
        v.predictedError[j],
      ]),
      refError: v.observedError,
      edge: k === 0 ? contour(t.m, v.share) : undefined,
    }
  })
  return frames
})
const data = {
  report,
  layers,
  rain,
  width: d.width,
  height: d.height,
  demStep: d.demStep,
  rainStep: d.rainStep,
  basin: d.basin,
  gauge: d.gauge,
  ref: referenceLines(d.reaches),
  elevation: Buffer.from(input.elevation.buffer).toString('base64'),
  markdown: read('validation/report.md'),
}
export type Atlas = typeof data
const bundle = await build({
  entryPoints: ['src/validation/view.ts'],
  write: false,
  bundle: true,
  minify: true,
  charset: 'utf8',
  target: 'es2022',
  format: 'iife',
})
const page = read('validation/view.html')
  .replace('/*STYLES*/', () => read('validation/view.css'))
  .replace('<!--DATA-->', () => JSON.stringify(data).replace(/</g, '\\u003c'))
  .replace('/*APP*/', () => bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
writeFileSync(path('alsea.html'), page)
console.log('Offline Alsea comparison built, ' + Math.round(Buffer.byteLength(page) / 1024) + ' KiB')
