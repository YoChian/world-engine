export type Quality = 'quick' | 'standard' | 'fine'
export type Pattern = 'continents' | 'islands' | 'supercontinent'
export interface WorldConfig {
  seed: number
  quality: Quality
  pattern: Pattern
  plates: number
  /** Continental material coverage at the start, in percent. Includes shelves. */
  crust: number
  /** Offset relative to the reference sea level, metres. */
  sea: number
  /** Percent of nominal rotation rate. */
  motion: number
  /** Equatorial ocean temperature in degrees Celsius. */
  warmth: number
  /** Percent of nominal humidity, weathering and incision rates. */
  humidity: number
  incision: number
}
export const worldDefaults: WorldConfig = {
  seed: 2026,
  quality: 'standard',
  pattern: 'continents',
  plates: 14,
  crust: 42,
  sea: 0,
  motion: 100,
  warmth: 27,
  humidity: 100,
  incision: 100,
}
export const levels = {
  quick: { sphere: 12288, patch: 11520 },
  standard: { sphere: 32768, patch: 27648 },
  fine: { sphere: 98304, patch: 65536 },
}
export const LIMITS = {
  seed: [0, 0x7fffffff],
  plates: [4, 30],
  crust: [18, 70],
  sea: [-750, 750],
  motion: [0, 180],
  warmth: [12, 38],
  humidity: [0, 180],
  incision: [0, 180],
} as const
export const WORLD_DT = 2_000_000
export const LAST_STEP = 30
export function checkConfig(c: WorldConfig) {
  if (
    !c ||
    typeof c.quality !== 'string' ||
    !Object.hasOwn(levels, c.quality) ||
    !['continents', 'islands', 'supercontinent'].includes(c.pattern)
  )
    throw Error('未知的世界参数')
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const [min, max] = LIMITS[key]
    if (!Number.isInteger(c[key]) || c[key] < min || c[key] > max) throw Error('参数超出范围 ' + key)
  }
}
