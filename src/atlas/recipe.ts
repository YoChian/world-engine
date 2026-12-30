import { MAX_LEVEL, plan, type Domain } from '../nesting/window.ts'
import { MAX_LOCAL_STEP, SPINUP } from '../nesting/patch.ts'
import { type Place, EARTH, direction } from '../planet/geo.ts'
import { type WorldConfig, worldDefaults, checkConfig, LAST_STEP } from '../planet/settings.ts'

export type Visit = Place & { step: number }
export interface Recipe {
  format: 'world-engine'
  version: 1
  config: WorldConfig
  worldStep: number
  windows: Visit[]
  /** Optional last geographic selection, independent of the physical cache key. */
  focus?: Place
}
export function recipe(config: WorldConfig = worldDefaults, worldStep = 12): Recipe {
  return { format: 'world-engine', version: 1, config: { ...config }, worldStep, windows: [] }
}
export function currentStep(r: Recipe) {
  return r.windows.at(-1)?.step ?? r.worldStep
}
export function filename(r: Recipe) {
  return (
    'world-' +
    r.config.seed +
    '-t' +
    r.worldStep +
    r.windows.map((w, i) => '-L' + (i + 1) + 's' + w.step).join('')
  )
}
export function seek(r: Recipe, step: number) {
  const result = structuredClone(r)
  if (result.windows.length) result.windows.at(-1)!.step = step
  else result.worldStep = step
  return result
}
export function enter(r: Recipe, where: Place, step = SPINUP): Recipe {
  const focus = { lon: where.lon, lat: where.lat }
  return { ...r, ...(r.focus ? { focus } : {}), windows: [...r.windows, { ...focus, step }] }
}
export function back(r: Recipe, level: number): Recipe {
  if (!Number.isInteger(level) || level < 0 || level > r.windows.length) throw Error('无法返回该层级')
  return { ...r, windows: r.windows.slice(0, level) }
}
/** Whitelist every input prior to using it as a compute or memory budget. */
export function decode(data: unknown): Recipe {
  const r = data as Recipe
  if (
    !r ||
    r.format !== 'world-engine' ||
    r.version !== 1 ||
    !Array.isArray(r.windows) ||
    r.windows.length > MAX_LEVEL
  )
    throw Error('请使用此版本导出的世界配方 JSON')
  checkConfig(r.config)
  const config = Object.fromEntries(
    Object.keys(worldDefaults).map((key) => [key, r.config[key as keyof WorldConfig]]),
  ) as unknown as WorldConfig
  if (!Number.isInteger(r.worldStep) || r.worldStep < 0 || r.worldStep > LAST_STEP)
    throw Error('行星演化进度无效')
  const result = recipe(config, r.worldStep)
  let parent: Pick<Domain, 'projection' | 'level'> = {}
  for (const visit of r.windows) {
    if (
      !visit ||
      !Number.isFinite(visit.lon) ||
      !Number.isFinite(visit.lat) ||
      Math.abs(visit.lon) > 180 ||
      Math.abs(visit.lat) > 90 ||
      !Number.isInteger(visit.step) ||
      visit.step < 0 ||
      visit.step > MAX_LOCAL_STEP
    )
      throw Error('嵌套位置或时间无效')
    parent = plan(parent, visit, EARTH)
    result.windows.push({ lon: visit.lon, lat: visit.lat, step: visit.step })
  }
  if (r.focus !== undefined) {
    const focus = r.focus
    if (
      !focus ||
      !Number.isFinite(focus.lon) ||
      !Number.isFinite(focus.lat) ||
      Math.abs(focus.lon) > 180 ||
      Math.abs(focus.lat) > 90
    )
      throw Error('保存的选点坐标无效')
    if (parent.projection) {
      const { width, height } = parent.projection.spec
      const [x, y] = parent.projection.toXY(direction(focus))
      if (x < -0.00001 || y < -0.00001 || x > width + 0.00001 || y > height + 0.00001)
        throw Error('保存的选点在窗口外')
    }
    result.focus = { lon: focus.lon, lat: focus.lat }
  }
  return result
}
