import { writeFileSync } from 'node:fs'
import { readData, terrain, type Terrain } from '../src/validation/data.ts'
import {
  baseline,
  cutoffs,
  gauge,
  modes,
  names,
  network,
  series,
  simulate,
  radius,
} from '../src/validation/analysis.ts'
import { tolerance } from '../src/validation/metrics.ts'

const input = readData(),
  d = input.meta
const t = terrain(input)

// Cross-check the gauge footprint at coarser sampling and with new Lloyd point sets.
// Deliberately retain failed captures. Enlarging the window would hide resolution effects.
function sensitivity(model: Terrain) {
  return modes.map((mode) => {
    simulate(model, mode, model.average)
    const { area, iou } = gauge(model)
    return {
      spacing: model.spacing,
      seed: model.seed,
      mode,
      area,
      iou,
      areaAt1320m: gauge(model, 1320).area,
    }
  })
}
const checks = [...sensitivity(t)]
for (const [spacing, seed] of [
  [660, 2026],
  [300, 2026],
  [150, 1],
  [150, 42],
  [100, 2026],
])
  checks.push(...sensitivity(terrain(input, spacing, seed)))

const results = modes.map((mode) => {
  const tests = cutoffs.map((c) => network(t, mode, c).metrics)
  return { mode, tests, ...series(t, mode) }
})
const report = {
  station: d.station,
  name: d.name,
  accessed: d.accessed,
  prism: d.prism,
  reportedArea: d.reportedArea,
  referenceArea: d.basinArea,
  days: d.years.reduce((a, y) => a + y.days, 0),
  estimatedDays: d.estimatedDays,
  meanRain: d.years.reduce((a, y) => a + y.rain, 0) / d.years.length,
  spacing: t.spacing,
  seed: t.seed,
  nodes: t.m.n,
  radius,
  tolerance,
  baseline,
  cutoffUnit: 'm3/s',
  flowUnit: 'm3/s',
  areaUnit: 'km2',
  distanceUnit: 'm',
  train: [1991, 2010],
  test: [2011, 2020],
  results,
  checks,
}
export type Report = typeof report
function save(path: string, data: string) {
  writeFileSync(new URL('../' + path, import.meta.url), data + '\n')
}
save('validation/report.json', JSON.stringify(report, null, 2))

const p = (v: number) => (v * 100).toFixed(2) + '%'
const n = (v: number) => v.toFixed(2)
const table = (heads: string[], rows: (number | string)[][]) =>
  [
    '| ' + heads.join(' | ') + ' |',
    '| ' + heads.map(() => '---').join(' | ') + ' |',
    ...rows.map((row) => '| ' + row.join(' | ') + ' |'),
  ].join('\n')
const head = results[0].tests[0]
const md = [
  '# Alsea River 实测对照报告',
  '美国俄勒冈州 · USGS ' +
    d.station +
    ' · 1991–2020 年。由 npm run validate:alsea 自动生成。[数据来源与格式](README.md) · [完整数值](report.json)。',
  d.prism + ' ，数据访问日期 ' + d.accessed + '。地形、测站和参考河网来自 USGS。',
  '## 流域与水量',
  '测站公布面积 ' +
    n(d.reportedArea) +
    ' km²。NLDI 整段汇水边界 ' +
    n(d.basinArea) +
    ' km²，未在测站处切分。参考河线已在距测站 ' +
    n(d.snapMetres) +
    ' m 处截断，移除下游 ' +
    n(d.excludedMetres / 1000) +
    ' km。参考河网长 ' +
    n(head.refKm) +
    ' km，主干长 ' +
    n(head.refMainKm) +
    ' km。',
  '30 年共 ' +
    report.days +
    ' 个日均流量值，含 ' +
    d.estimatedDays +
    ' 个估算日。平均年降水 ' +
    n(report.meanRain) +
    ' mm，观测均值 ' +
    n(head.observed) +
    ' m³/s。下表固定径流系数 55%，输入逐格多年平均降水。',
  table(
    ['算法', '汇水面积 km²', '面积交并比', '流量 m³/s', '流量偏差', '相对水量误差'],
    results.map(({ mode, tests: [v] }) => [
      names[mode],
      n(v.area),
      p(v.iou),
      n(v.q),
      p(v.bias),
      v.waterError.toExponential(2),
    ]),
  ),
  '## 河网位置对照',
  '参考覆盖率表示参考河线长度中距模拟河线不超过 ' +
    tolerance +
    ' m 的比例。模拟吻合率反向计算。F1 为两者的调和平均值。主干覆盖仅统计 NLDI 主干。偏距均值和 P90 均为从参考到模拟的距离。每段按不超过 50 m 划分，在子段中点量至对方最近线段的距离，按子段长度加权。',
  table(
    [
      '算法',
      '门槛 m³/s',
      '长度 km',
      '密度 km/km²',
      '主支最高级',
      '参考覆盖率',
      '模拟吻合率',
      'F1',
      '主干覆盖',
      '均距 m',
      'P90 m',
    ],
    results.flatMap(({ mode, tests }) =>
      tests.map((v) => [
        names[mode],
        v.cutoff,
        n(v.simKm),
        n(v.density),
        v.order,
        p(v.recall),
        p(v.precision),
        v.f1.toFixed(3),
        p(v.mainCoverage),
        n(v.mean),
        n(v.p90),
      ]),
    ),
  ),
  '参考密度 ' +
    n(head.refDensity) +
    ' km/km²，参考 Strahler 最高级 ' +
    Math.max(...d.reaches.map((r) => r.order)) +
    '。统计两端汇水贡献比例均 ≥ 0.5、起点在测站窗口外且分支流量达标的边。长度包括分支，Strahler 级次仅统计可见最大权重边组成的树。0.43 是原地形图常规显示线，0.215 是淡线下限，0.05 是汇流图常规显示线。其余为敏感度测试。改变门槛只改变提取的河网。',
  '## 只用前 20 年标定径流系数',
  '1991–2010 年的测站总水量除以同期流域降水体积，得到同一个系数 ' +
    p(results[0].factor) +
    '。降水体积按参考边界内平均年降水乘测站公布面积计算。对 2011–2020 年逐年独立输入降水，观测均值 ' +
    n(results[0].holdout.observed) +
    ' m³/s。各期均值按实际日数加权，MAE 按十个自然年的年均流量等权计算。',
  table(
    ['算法', '原流量', '标定后流量', '原偏差', '标定后偏差', '原 MAE', '标定后 MAE'],
    results.map(({ mode, holdout: { raw, fitted } }) => [
      names[mode],
      n(raw.q),
      n(fitted.q),
      p(raw.bias),
      p(fitted.bias),
      n(raw.mae),
      n(fitted.mae),
    ]),
  ),
  '流量及 MAE 单位为 m³/s。这里只检验同一流域的留出年份。年尺度等效径流系数综合了未建模的蓄水、蒸散等过程，不直接移植到虚构世界。',
  '## 测站捕获与分辨率',
  '局部投影为 UTM 10N。默认网格含 ' +
    t.m.n +
    ' 个不规则单元，平均间距约 ' +
    t.spacing +
    ' m。独立在矩形 DEM 上汇流，未按参考边界裁切也未沿参考河线刻槽。以测站为中心、半径 ' +
    radius +
    ' m 的窗口统计首次进入的水量。按下游优先顺序递推每个节点到达窗口的流量比例，汇水面积按该比例加权。交并比按贡献比例与参考网格掩膜逐格取最小值和最大值后，以单元面积加权求比。',
  table(
    ['间距 m', '种子', '算法', '450 m 窗口 km²', '交并比', '1320 m 窗口 km²'],
    checks.map((v) => [v.spacing, v.seed, names[v.mode], n(v.area), p(v.iou), n(v.areaAt1320m)]),
  ),
  '粗网格可能错过测站窗口。大窗口仅供诊断，也会接纳更多附近支流。原模拟器约 663 m 的尺度不能直接套用 150 m 结果。',
  '## 适用范围',
  '这是静态汇流验证。三种算法都调用原引擎的路由函数，关闭地表演化。河槽约束从空白历史开始，只检验流量集中效应。观测河线不参与选路。未检验河道改道、地质年代的侵蚀和沉积，也未用这个流域改变原模拟器默认值。参考河网有制图尺度限制，低覆盖可能同时来自位置偏移、河源定义与流量门槛。',
].join('\n\n')
save('validation/report.md', md)
console.table(
  results.map(({ mode, tests, holdout }) => ({
    mode,
    area: n(tests[0].area),
    iou: p(tests[0].iou),
    at005: p(tests[1].recall),
    at043: p(tests[4].recall),
    testMAE: n(holdout.fitted.mae),
  })),
)
