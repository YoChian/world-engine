import { runoff } from '../planet/climate.ts'

export type Catchment = { id: string; huc: string; p: number; pet: number; q: number }
export const heldHUC = ['03', '07', '12', '15', '17'] as const
const days = 365.25

export function catchments(csv: string) {
  const [header, ...lines] = csv.trim().split(/\r?\n/)
  if (header !== 'gauge_id,huc_02,p_mean,pet_mean,q_mean') throw Error('CAMELS 表头不匹配')
  const seen = new Set<string>()
  const missingQ: string[] = [],
    rows: Catchment[] = []
  for (const line of lines) {
    const row = line.split(',')
    const [id, huc, pr, ev, qr] = row
    if (
      row.length !== 5 ||
      !row.every(Boolean) ||
      !/^\d{8}$/.test(id) ||
      !/^(0[1-9]|1[0-8])$/.test(huc) ||
      seen.has(id)
    )
      throw Error('CAMELS 站号或分区重复或无效 ' + id)
    seen.add(id)
    const p = Number(pr) * days,
      pet = Number(ev) * days,
      q = Number(qr) * days
    if (![p, pet].every(Number.isFinite) || p <= 0 || pet < 0) throw Error('CAMELS 气候输入无效 ' + id)
    if (qr === 'NA') {
      missingQ.push(id)
      continue
    }
    if (!Number.isFinite(q) || q < 0) throw Error('CAMELS 径流无效 ' + id)
    rows.push({ id, huc, p, pet, q })
  }
  return { rows, missingQ }
}

export const partition = (rows: Catchment[], hold: readonly string[] = heldHUC) => {
  const train = rows.filter((r) => !hold.includes(r.huc)),
    test = rows.filter((r) => hold.includes(r.huc))
  if (!train.length || !test.length) throw Error('训练区或检验区缺少数据')
  return { train, test }
}

/** Minimise unweighted mean absolute annual runoff-ratio error. No area
 * weighting and no removal of observations whose discharge exceeds rainfall. */
export function fitOmega(rows: Catchment[]) {
  if (!rows.length) throw Error('缺少训练样本')
  let best = Infinity,
    omega = 0
  for (let k = 110; k <= 500; k++) {
    let error = 0
    for (const r of rows) error += Math.abs(runoff(r.p, r.pet, k / 100) - r.q) / r.p
    if (error < best) {
      best = error
      omega = k / 100
    }
  }
  return omega
}

export function estimate(rows: Catchment[], omega: number) {
  return rows.map((r) => ({
    ...r,
    constant: 0.55 * r.p,
    default: runoff(r.p, r.pet),
    fitted: runoff(r.p, r.pet, omega),
  }))
}
type Prediction = ReturnType<typeof estimate>[number]

export function scoreRunoff(rows: Prediction[]) {
  if (!rows.length) throw Error('缺少评分样本')
  const n = rows.length
  const model = (key: 'constant' | 'default' | 'fitted') => {
    let bias = 0,
      mae = 0,
      rmse = 0,
      mean = 0
    for (const r of rows) {
      const e = r[key] - r.q
      bias += e / r.p
      mae += Math.abs(e) / r.p
      rmse += e * e
      mean += e
    }
    return { maeRatio: mae / n, biasRatio: bias / n, rmseMm: Math.sqrt(rmse / n), biasMm: mean / n }
  }
  return {
    n,
    aboveP: rows.filter((r) => r.q > r.p).length,
    constant: model('constant'),
    default: model('default'),
    fitted: model('fitted'),
  }
}

export function runoffStudy(rows: Catchment[]) {
  const { train, test } = partition(rows)
  const regions = [...new Set(train.map((r) => r.huc))].sort()
  const describe = (a: Prediction[]) => ({
    all: scoreRunoff(a),
    humid: scoreRunoff(a.filter((r) => r.pet < r.p)),
    dry: scoreRunoff(a.filter((r) => r.pet >= r.p)),
  })
  const cv: Prediction[] = []
  const leaveRegionOut = regions.map((huc) => {
    const fold = partition(train, [huc])
    const omega = fitOmega(fold.train)
    const results = estimate(fold.test, omega)
    cv.push(...results)
    return { huc, omega, training: fold.train.length, score: scoreRunoff(results) }
  })
  const omega = fitOmega(train)
  const hold = estimate(test, omega)
  return {
    title: 'CAMELS-US v2.0 · water years 1990–2009',
    counts: { all: rows.length, train: train.length, test: test.length },
    heldHUC,
    omega,
    crossValidation: describe(cv),
    held: describe(hold),
    leaveRegionOut,
    heldRegions: heldHUC.map((huc) => ({ huc, score: scoreRunoff(hold.filter((r) => r.huc === huc)) })),
    aboveP: rows.filter((r) => r.q > r.p).map((r) => ({ id: r.id, huc: r.huc, ratio: r.q / r.p })),
  }
}
