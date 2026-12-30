import { readFileSync, writeFileSync } from 'node:fs'
import { smooth } from '../src/planet/geo.ts'

const read = (p: string) => readFileSync(new URL('../validation/' + p, import.meta.url), 'utf8')
const fitSmall = JSON.parse(read('hydraulic.json')).selected
const rows = read('data/large-rivers.csv')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [id, seg, n, q, w, wave, sinu] = line.split(',')
    if (!id || !seg || +q < 1000 || !(+w > 0) || !Number.isFinite(+q))
      throw Error('Incomplete global river table')
    return { continent: id.slice(0, 2), n: +n, q: +q, w: +w, wave: +wave, sinu: +sinu }
  })
type Rows = typeof rows
type Formula = (q: number) => number
const keep = ['AS', 'SA']
// Some "widths" are 1 m on a 30 m Landsat product. For the main check,
// require at least three bends and a median wider than three pixels.
// Report all positive values as a sensitivity analysis as well.
const resolved = rows.filter((r) => r.n >= 3 && r.w > 90)
const train = resolved.filter((r) => !keep.includes(r.continent)),
  test = resolved.filter((r) => keep.includes(r.continent))
const old = (q: number) => 5.6 * Math.sqrt(q)
const hyg = (q: number) => Math.exp(fitSmall.width[0] + fitSmall.width[1] * Math.log(q))
function fit(data: Rows) {
  let x = 0,
    y = 0,
    xx = 0,
    xy = 0
  for (const r of data) {
    const a = Math.log(r.q),
      b = Math.log(r.w)
    x += a
    y += b
    xx += a * a
    xy += a * b
  }
  const n = data.length,
    b = (n * xy - x * y) / (n * xx - x * x)
  return { scale: Math.exp((y - b * x) / n), exponent: b }
}
function transition(model: ReturnType<typeof fit>): Formula {
  return (q) => {
    const near = hyg(q),
      far = model.scale * q ** model.exponent
    return near + (far - near) * smooth(Math.log(1000), Math.log(4000), Math.log(q))
  }
}
function median(s: number[]) {
  s.sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) * 0.5 : null
}
function evalModel(group: Rows, f: Formula) {
  const d = group.map((r) => Math.log(f(r.q) / r.w))
  if (!d.length) return null
  const ratio = Math.exp(d.reduce((a, b) => a + b, 0) / d.length)
  return {
    logRMSE: Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length),
    medianFactor: Math.exp(median(d.map(Math.abs))!),
    ratio,
  }
}
function summarize(group: Rows, f: Formula) {
  return {
    n: group.length,
    meanders: group.reduce((a, r) => a + r.n, 0),
    qMedian: median(group.map((s) => s.q)),
    widthMedian: median(group.map((s) => s.w)),
    waveToWidth: median(group.filter((s) => s.wave > 0).map((s) => s.wave / s.w)),
    sinuosity: median(group.filter((s) => s.sinu >= 1).map((s) => s.sinu)),
    old: evalModel(group, old),
    hyg: evalModel(group, hyg),
    hybrid: evalModel(group, f),
  }
}
const trainContinents = [...new Set(train.map((r) => r.continent))]
const review = trainContinents.map((continent) => {
  const f = transition(fit(train.filter((r) => r.continent !== continent)))
  return {
    continent,
    ...summarize(
      train.filter((r) => r.continent === continent),
      f,
    ),
  }
})
const pooled = (k: 'old' | 'hyg' | 'hybrid') =>
  Math.sqrt(review.reduce((a, r) => a + r.n * r[k]!.logRMSE ** 2, 0) / train.length)
const cv = { old: pooled('old'), hyg: pooled('hyg'), hybrid: pooled('hybrid') }
const selected = cv.hybrid < 0.97 * cv.hyg,
  coefficients = fit(train)
console.log({ train: train.length, holdout: test.length, cv, selected, coefficients })
if (!process.argv.includes('--fit-only')) {
  const f = transition(coefficients)
  const report = {
    source: 'https://doi.org/10.5281/zenodo.2582500',
    trainingContinents: trainContinents,
    heldContinents: keep,
    trainMax: Math.max(...train.map((r) => r.q)),
    cv,
    selected,
    coefficients,
    review,
    raw: summarize(rows, f),
    sensitivity: summarize(
      rows.filter((r) => keep.includes(r.continent)),
      f,
    ),
    all: summarize(resolved, f),
    training: summarize(train, f),
    holdout: summarize(test, f),
    perContinent: keep.map((continent) => ({
      continent,
      ...summarize(
        test.filter((r) => r.continent === continent),
        f,
      ),
    })),
    perBand: [1000, 4000, 10000, 20000, 50000].map((q, i, b) => ({
      from: q,
      ...summarize(
        test.filter((r) => r.q >= q && r.q < (b[i + 1] || Infinity)),
        f,
      ),
    })),
  }
  console.log(report.holdout, report.all)
  writeFileSync(
    new URL('../validation/large-rivers.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n',
  )
}
