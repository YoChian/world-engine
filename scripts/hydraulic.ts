import { readFileSync, writeFileSync } from 'node:fs'

type Station = { id: string; basin: string; q: number; width: number; depth: number }
type Fit = { knots: number[]; width: number[]; depth: number[] }
const response = ['width', 'depth'] as const
const held = new Set(['03', '07', '12', '15', '17'])
const source = readFileSync(new URL('../validation/data/hyg.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
const data: Station[] = source.slice(1).map((s) => {
  const [id, huc4, q, w, d] = s.split(',')
  if (!/^\d{4}$/.test(huc4) || ![q, w, d].every((n) => Number.isFinite(+n) && +n > 0))
    throw Error('Invalid station ' + id)
  return { id, basin: huc4.slice(0, 2), q: +q, width: +w, depth: +d }
})
const train = data.filter((s) => !held.has(s.basin)),
  test = data.filter((s) => held.has(s.basin))
const regions = [...new Set(train.map((s) => s.basin))].sort()
const features = (q: number, knots: number[]) => [
  1,
  Math.log(q),
  ...knots.map((k) => Math.max(0, Math.log(q / k))),
]
function solve(input: number[][]) {
  const a = input.map((r) => r.slice()),
    n = a.length
  for (let i = 0; i < n; i++) {
    let pivot = i
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[pivot][i])) pivot = r
    ;[a[i], a[pivot]] = [a[pivot], a[i]]
    const norm = a[i][i]
    if (Math.abs(norm) < 1e-9) throw Error('Insufficient observations')
    for (let j = i; j < n + 1; j++) a[i][j] /= norm
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const h = a[r][i]
      for (let j = i; j < n + 1; j++) a[r][j] -= h * a[i][j]
    }
  }
  return a.map((row) => row[n])
}
function fit(rows: Station[], knots: number[]): Fit {
  const n = 2 + knots.length
  const coefficients = (key: 'width' | 'depth') => {
    const system = Array.from({ length: n }, () => new Array(n + 1).fill(0))
    for (const s of rows) {
      const f = features(s.q, knots)
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) system[i][j] += f[i] * f[j]
        system[i][n] += f[i] * Math.log(s[key])
      }
    }
    return solve(system)
  }
  return { knots, width: coefficients('width'), depth: coefficients('depth') }
}
function estimate(s: Station, model: Fit) {
  const x = features(s.q, model.knots)
  const solve = (a: number[]) => Math.exp(a.reduce((acc, k, j) => acc + k * x[j], 0))
  return { width: solve(model.width), depth: solve(model.depth) }
}
const legacy = { knots: [], width: [Math.log(5.6), 0.5], depth: [Math.log(0.39), 0.36] }
function scores(rows: Station[], model: Fit) {
  const score = (key: 'width' | 'depth') => {
    const d = rows.map((s) => Math.log(estimate(s, model)[key] / s[key]))
    const abs = d.map(Math.abs).sort((a, b) => a - b)
    const q = (p: number) => Math.exp(abs[Math.floor(p * (abs.length - 1))])
    return {
      logRmse: Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length),
      medianFactor: q(0.5),
      p90Factor: q(0.9),
      withinTwo: abs.filter((x) => x <= Math.log(2)).length / abs.length,
      biasFactor: Math.exp(d.reduce((a, x) => a + x, 0) / d.length),
    }
  }
  return { n: rows.length, width: score('width'), depth: score('depth') }
}
// Fit on the remaining HUC2s each time. Do not inspect the final five HUC2s
// until the predictive family is selected and coefficients are frozen.
function cv(knots: number[]) {
  let rss = 0
  for (const basin of regions) {
    const model = fit(
      train.filter((s) => s.basin !== basin),
      knots,
    )
    for (const s of train)
      if (s.basin === basin) {
        const p = estimate(s, model)
        for (const key of response) rss += Math.log(p[key] / s[key]) ** 2
      }
  }
  return { knots, jointLogRMSE: Math.sqrt(rss / (train.length * 2)) }
}
const crossValidation = [cv([]), cv([1, 100])]
const choice = crossValidation[1].jointLogRMSE < 0.99 * crossValidation[0].jointLogRMSE ? 1 : 0
const selected = fit(train, crossValidation[choice].knots)
const range = (rows: Station[]) => [Math.min(...rows.map((s) => s.q)), Math.max(...rows.map((s) => s.q))]
console.log({
  training: train.length,
  holdout: test.length,
  range: range(train),
  crossValidation,
  selected,
})
if (!process.argv.includes('--fit-only')) {
  const evaluate = (rows: Station[]) => ({ legacy: scores(rows, legacy), model: scores(rows, selected) })
  const alsea = test.find((s) => s.id === '14306500')!
  const results = {
    source: 'https://doi.org/10.5281/zenodo.10425392',
    trainHUC2: regions,
    testHUC2: [...held],
    trainRange_m3_s: range(train),
    testRange_m3_s: range(test),
    crossValidation,
    selected,
    training: evaluate(train),
    holdout: evaluate(test),
    perRegion: [...held].map((basin) => ({ basin, ...evaluate(test.filter((s) => s.basin === basin)) })),
    perBand: [
      [0, 0.1],
      [0.1, 1],
      [1, 10],
      [10, 100],
      [100, 1000],
      [1000, Infinity],
    ].map(([lo, hi]) => ({
      min: lo,
      max: Number.isFinite(hi) ? hi : null,
      ...evaluate(test.filter((s) => s.q >= lo && s.q < hi)),
    })),
    alsea: { reference: alsea, legacy: estimate(alsea, legacy), model: estimate(alsea, selected) },
  }
  writeFileSync(
    new URL('../validation/hydraulic.json', import.meta.url),
    JSON.stringify(results, null, 2) + '\n',
  )
  console.log(results.holdout, results.alsea)
}
