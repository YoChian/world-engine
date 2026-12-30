import type { Reach } from './data.ts'
export type Line = [number, number, number, number, number, number, number] // x0, y0, x1, y1, stream order, main, discharge
export const tolerance = 300
const length = ([x, y, a, b]: Line) => Math.hypot(a - x, b - y)

export function referenceLines(reaches: Reach[]) {
  const result: Line[] = []
  for (const r of reaches)
    for (let k = 2; k < r.xy.length; k += 2) {
      const p = r.xy
      if (p[k] !== p[k - 2] || p[k + 1] !== p[k - 1])
        result.push([p[k - 2], p[k - 1], p[k], p[k + 1], r.order, Number(r.main), 0])
    }
  return result
}

// Exact point-to-segment distance. Stop once the nearest unsearched bin is further away.
export function nearest(lines: Line[]) {
  const cell = 500,
    bins = new Map<number, Line[]>()
  const bin = (x: number) => Math.floor(x / cell)
  let span = 0
  for (const line of lines) {
    const [x, y, a, b] = line
    span = Math.max(span, bin(Math.max(x, y, a, b)))
    for (let i = bin(Math.min(x, a)); i <= bin(Math.max(x, a)); i++)
      for (let j = bin(Math.min(y, b)); j <= bin(Math.max(y, b)); j++) {
        const k = i + j * 10000
        if (!bins.has(k)) bins.set(k, [])
        bins.get(k)!.push(line)
      }
  }
  return (px: number, py: number, limit = Infinity) => {
    let best = Infinity
    const ix = bin(px),
      iy = bin(py)
    if (!lines.length) return best
    for (let r = 0; r <= span + Math.abs(ix) + Math.abs(iy) + 1; r++) {
      for (let i = ix - r; i <= ix + r; i++)
        for (let j = iy - r; j <= iy + r; j++) {
          if (Math.max(Math.abs(i - ix), Math.abs(j - iy)) !== r) continue
          const bucket = bins.get(i + 10000 * j)
          if (!bucket) continue
          for (const [x, y, a, b] of bucket) {
            const dx = a - x,
              dy = b - y
            const t = Math.max(0, Math.min(1, ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy || 1)))
            best = Math.min(best, (px - x - t * dx) ** 2 + (py - y - t * dy) ** 2)
          }
        }
      if (best <= (r * cell) ** 2 || r * cell >= limit) break
    }
    return best <= limit * limit ? Math.sqrt(best) : Infinity
  }
}

export function score(source: Line[], target: Line[]) {
  const distance = nearest(target)
  let total = 0,
    near = 0,
    weighted = 0,
    main = 0,
    mainNear = 0
  const samples: [number, number][] = []
  // Browser also receives the midpoint distances for the discrepancy layer.
  const errors: number[] = []
  for (const line of source) {
    const [x, y, a, b, , trunk] = line
    const len = length(line),
      n = Math.ceil(len / 50),
      w = len / n
    errors.push(Math.round(distance((x + a) / 2, (y + b) / 2)))
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n,
        d = distance(x + (a - x) * t, y + (b - y) * t)
      samples.push([d, w])
      total += w
      weighted += w * d
      if (trunk) main += w
      if (d <= tolerance) {
        near += w
        if (trunk) mainNear += w
      }
    }
  }
  let sum = 0,
    p90 = Infinity
  for (const [d, w] of samples.sort((a, b) => a[0] - b[0])) {
    sum += w
    if (sum >= total * 0.9) {
      p90 = d
      break
    }
  }
  return {
    metres: total,
    coverage: total ? near / total : 0,
    mean: total ? weighted / total : Infinity,
    p90,
    main,
    mainCoverage: main ? mainNear / main : 0,
    errors,
  }
}
export function match(sim: Line[], ref: Line[]) {
  const predicted = score(sim, ref),
    observed = score(ref, sim)
  const precision = predicted.coverage,
    recall = observed.coverage
  return {
    metrics: {
      precision,
      recall,
      f1: (2 * precision * recall) / (precision + recall || 1),
      refKm: observed.metres / 1e3,
      simKm: predicted.metres / 1e3,
      refMainKm: observed.main / 1e3,
      mainCoverage: observed.mainCoverage,
      mean: observed.mean,
      p90: observed.p90,
      extraMean: predicted.mean,
    },
    predictedError: predicted.errors,
    observedError: observed.errors,
  }
}
