import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, statSync, lstatSync, mkdirSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { Atlas, type Model } from '../src/atlas/session.ts'
import { decode, enter, filename, recipe, openRecipe, seek } from '../src/atlas/recipe.ts'
import { version } from '../src/version.ts'
import { type Layer, layers } from '../src/cartography/colors.ts'
import { assets, Files, type Asset, validateOptions } from '../src/export/files.ts'
import { type Place, place } from '../src/planet/geo.ts'
import { statistics } from '../src/planet/world.ts'
import { type Quality, type Pattern, worldDefaults, LAST_STEP } from '../src/planet/settings.ts'
import { SPINUP, MAX_LOCAL_STEP } from '../src/nesting/patch.ts'
import { MAX_LEVEL, nodePosition, scaleNames } from '../src/nesting/window.ts'
import { bankSite, riverSite } from '../src/nesting/inspect.ts'
import { mouth } from '../src/analysis/coast.ts'
import { manifest } from '../src/export/manifest.ts'
import { compareDates, riverHistory } from '../src/atlas/epochs.ts'
export * from '../src/api.ts'

const help = `World Engine v${version} · 离线批量生成
node world-engine.mjs --out 目录 [--recipe 文件.world.json] [选项]
  --seed 2026 --quality quick|standard|fine --step 12 --pattern continents|islands|supercontinent
  --at=经度,纬度[,步数] 或 --at peak|river|mouth|bank    可重复，最多进入四层
  --seek 48  改变最终输出层的步数，保留全部父层的时间与位置
  --formats texture,tiff,rivers,glb  可加 png16,depth,mask,fields 或指定 all、recipe
  --width 2048  --layer natural  --density 1  --flat-shading
  --compare-step 8  将最后一级的第 8 步作为参照，额外导出河网变化
  --history-from 8  逐步检查参照与当前之间的换向和折返，至少相隔两步
支持的图层为 ${Object.keys(layers).join(', ')}
必须提供新的输出目录。默认生成世界配方及文件清单。
导入配方时沿用其中的世界设置和时间。可用 --at 进入子窗口，--seek 最后生效。`

const symbolSites = {
  peak: (p: Model) => place(nodePosition(p, statistics(p).peak)),
  river: riverSite,
  mouth,
  bank: bankSite,
}
type Site = { where: Place | keyof typeof symbolSites; step: number }
function parseSite(arg: string): Site {
  if (Object.hasOwn(symbolSites, arg)) return { where: arg as keyof typeof symbolSites, step: SPINUP }
  const parts = arg.split(',')
  const [lon, lat, step = SPINUP] = parts.map(Number)
  if (
    ![2, 3].includes(parts.length) ||
    parts.some((t) => !t.trim()) ||
    !(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) ||
    !Number.isInteger(step) ||
    step < 0 ||
    step > MAX_LOCAL_STEP
  )
    throw Error('选点须为经度,纬度[,步数] 或 peak、river、mouth、bank')
  return { where: { lon, lat }, step }
}
function loadRecipe(file: string) {
  if (statSync(file).size > 1024 * 1024) throw Error('请提供小于 1 MiB 的世界配方文件')
  const { recipe, warning } = openRecipe(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
  if (warning) console.warn(warning)
  return recipe
}
async function generate() {
  const opt = { type: 'string' } as const
  const { values: v } = parseArgs({
    options: {
      out: opt,
      recipe: opt,
      seed: opt,
      quality: opt,
      pattern: opt,
      step: opt,
      seek: opt,
      at: { ...opt, multiple: true },
      formats: opt,
      width: opt,
      density: opt,
      'compare-step': opt,
      'history-from': opt,
      layer: opt,
      'flat-shading': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })
  if (v.version) {
    console.log(version)
    return
  }
  if (v.help) {
    console.log(help)
    return
  }
  if (!v.out?.trim()) throw Error('使用 --out 提供新的输出目录')
  const out = resolve(v.out)
  if (lstatSync(out, { throwIfNoEntry: false })) throw Error('输出目录已存在，未覆盖任何文件 ' + out)
  if (v.recipe !== undefined && [v.seed, v.quality, v.step, v.pattern].some((x) => x !== undefined))
    throw Error('导入配方时不能覆盖初始参数。调整最终输出时间请用 --seek')
  if ([v.seed, v.step, v.width, v.density].some((x) => x !== undefined && !x.trim()))
    throw Error('数字参数不能为空')
  let r =
    v.recipe !== undefined
      ? loadRecipe(v.recipe)
      : decode(
          recipe(
            {
              ...worldDefaults,
              seed: Number(v.seed ?? worldDefaults.seed),
              quality: (v.quality ?? worldDefaults.quality) as Quality,
              pattern: (v.pattern ?? worldDefaults.pattern) as Pattern,
            },
            Number(v.step ?? 12),
          ),
        )
  const visits = (v.at ?? []).map(parseSite)
  const reference = v['compare-step']
  const from = v['history-from']
  const depth = r.windows.length + visits.length
  if (depth > MAX_LEVEL) throw Error('窗口层数过多')
  const last = depth ? MAX_LOCAL_STEP : LAST_STEP
  for (const [label, value] of [
    ['参照', reference],
    ['参照', from],
    ['输出', v.seek],
  ]) {
    if (value === undefined) continue
    if (!value.trim() || !Number.isInteger(Number(value))) throw Error(label + '步数须为整数')
    if (Number(value) < 0 || Number(value) > last) throw Error(label + '步数须在 0 至 ' + last + ' 之间')
  }
  if (v.seek !== undefined) {
    const visit = visits.at(-1)
    if (visit) visit.step = Number(v.seek)
    else r = seek(r, Number(v.seek))
  }
  const finalStep = visits.at(-1)?.step ?? r.windows.at(-1)?.step ?? r.worldStep
  if (from !== undefined && Math.abs(finalStep - Number(from)) < 2)
    throw Error('逐步检查需要至少两个时间步')
  const options = {
    layer: (v.layer ?? 'natural') as Layer,
    width: Number(v.width ?? 2048),
    density: Number(v.density ?? 1),
    relief: !v['flat-shading'],
  }
  validateOptions(options, depth)
  const formats =
    v.formats === 'all'
      ? assets
      : v.formats === 'recipe'
        ? []
        : [...new Set((v.formats ?? 'texture,tiff,rivers,glb').split(',').map((f) => f.trim() as Asset))]
  for (const f of formats) if (!assets.includes(f)) throw Error('未知文件格式 ' + f)
  const sim = new Atlas()
  function run() {
    for (const progress of sim.select(r)) {
      if (progress.building) console.log(scaleNames[progress.level] + ' · ' + progress.target + ' 步')
    }
  }
  run()
  for (const { where, step } of visits) {
    const site = typeof where === 'string' ? symbolSites[where](sim.model) : where
    if (!site) throw Error('当前地图没有可用选点 ' + where)
    r = decode({ ...enter(r, site, step), focus: site })
    run()
  }
  const change = reference === undefined ? null : compareDates(r, Number(reference), options.density, sim)
  const series = from === undefined ? null : riverHistory(r, Number(from), options.density, sim)
  const p = sim.model
  const files = new Files(p, r, options),
    prefix = filename(r)
  const entries: { name: string; bytes: number; sha256: string }[] = []
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out)
  const record = (suffix: string, data: string | Uint8Array) => {
    const name = prefix + suffix
    writeFileSync(join(out, name), data, { flag: 'wx' })
    entries.push({
      name,
      bytes: Buffer.byteLength(data),
      sha256: createHash('sha256').update(data).digest('hex'),
    })
    console.log(name)
  }
  record('.world.json', JSON.stringify(r, null, 2))
  if (change) record('-from-' + Number(reference) + '-changes.json', JSON.stringify(change))
  if (series)
    record(
      '-steps-' + series.first_step + '-' + series.last_step + '-history.json',
      JSON.stringify(series),
    )
  for (const f of formats) {
    const item = await files.encode(f)
    record(item.suffix, item.contents)
  }
  const report = manifest(files, entries)
  if (report.connections?.warnings.length) console.warn('请核对跨界河网', ...report.connections.warnings)
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  })
  console.log('生成完毕 ' + out)
}
if (
  import.meta.main ??
  (!!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
)
  generate().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
