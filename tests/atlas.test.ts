import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recipe, enter, back, seek, decode, currentStep, openRecipe } from '../src/atlas/recipe.ts'
import { version } from '../src/version.ts'
import { Atlas } from '../src/atlas/session.ts'
import { worldDefaults } from '../src/planet/settings.ts'
import { riverSite } from '../src/nesting/inspect.ts'
import { elevation, depthLabel, format } from '../src/atlas/dom.ts'

test('A shoreline readout distinguishes small real depths, the datum and rounding noise', () => {
  assert.equal(elevation(-0.00000000001), '≈0')
  assert.equal(elevation(-0), '0')
  assert.equal(elevation(-0.37), '-0.37')
  assert.equal(elevation(0), '0')
  assert.equal(elevation(1704.77, 1), '1,704.8')
  assert.equal(depthLabel(0.00000000001), '＜0.01')
  assert.equal(depthLabel(0.021), '0.02')
  assert.equal(depthLabel(0), '0')
  assert.equal(format(-0.00002, 3), '0')
  assert.equal(format(-0.00052, 3), '-0.001')
})

test('Recipe schema and generating engine are separate, with an explicit warning on conversion', () => {
  const s = recipe()
  assert.equal(s.engineVersion, version)
  assert.equal(openRecipe(s).warning, null)
  const older = { ...s, engineVersion: '0.0.1' }
  const read = openRecipe(older)
  assert.deepEqual(read.recipe, s)
  assert.equal(older.engineVersion, '0.0.1')
  assert.ok(read.warning?.includes(older.engineVersion) && read.warning.includes(version))
  for (const engineVersion of [undefined, 1, '<img>', '2\u001b[0m', 'a'.repeat(320)]) {
    const result = openRecipe({ ...s, engineVersion })
    assert.equal(result.recipe.engineVersion, version)
    assert.match(result.warning!, /^配方未记录有效/)
  }
  assert.throws(() => openRecipe({ ...s, version: 2 }))
})

test('Portable recipes whitelist all budgets, coordinates, descendants and versions', () => {
  const s = recipe()
  assert.deepEqual(decode({ ...s, adHoc: true, config: { ...s.config, other: 42 } }), s)
  for (const r of [
    undefined,
    null,
    {},
    [s],
    { ...s, version: 2 },
    { ...s, windows: null },
    { ...s, worldStep: 1.25 },
    seek(s, 31),
    enter(s, { lon: 181, lat: 0 }),
    enter(s, { lon: 123, lat: 91 }),
    enter(s, { lon: 1, lat: 1 }, 65),
    enter(enter(s, { lon: 0, lat: 0 }), { lon: 40, lat: 40 }),
  ]) {
    assert.throws(() => decode(r))
  }
  for (const bad of [
    { seed: NaN },
    { seed: 2 ** 33 },
    { motion: -1 },
    { sea: Infinity },
    { pattern: '__proto__' },
    { plates: 31 },
    { quality: 'constructor' },
    { quality: ['fine'] },
  ]) {
    assert.throws(() => decode({ ...s, config: { ...s.config, ...bad } }))
  }
  let a = s
  const site = { lon: -180, lat: -88 }
  for (let i = 0; i < 4; i++) a = enter(a, site)
  assert.deepEqual(decode(JSON.parse(JSON.stringify(a))), a)
  assert.throws(() => decode(enter(a, site)))
  assert.equal(currentStep(seek(a, 56)), 56)
  assert.equal(currentStep(back(a, 0)), 12)
  assert.throws(() => back(s, -1))
})
test('The final selection stays distinct from the generation anchor, and is bounded', () => {
  const a = enter(recipe(), { lon: 179.9, lat: 8 })
  const focus = { lon: -179.9, lat: 8.1 }
  assert.deepEqual(decode({ ...a, focus: { ...focus, extra: true } }).focus, focus)
  assert.deepEqual(decode(a), a)
  for (const pos of [
    null,
    false,
    { lat: 0, lon: 0 },
    { lat: '8', lon: 179.9 },
    { lat: 91, lon: 179.9 },
    { lat: 8, lon: Infinity },
  ])
    assert.throws(() => decode({ ...a, focus: pos }))
  const b = enter({ ...a, focus }, { lon: 178, lat: 6 })
  assert.deepEqual(decode(b).focus, { lon: 178, lat: 6 })
})
test('Checkpoints reproduce globe and child, and invalidate changed ancestors', () => {
  const atlas = new Atlas()
  const root = recipe({ ...worldDefaults, quality: 'quick' }, 6)
  assert.throws(() => atlas.model)
  const progress = [...atlas.select(root)]
  assert.equal(progress.length, 7)
  const planet = atlas.model
  const before = planet.snapshot()
  const where = riverSite(planet)!
  const child = enter(root, where, 11)
  assert.ok([...atlas.select(child)][0].building)
  const patch = atlas.model
  const expected = patch.snapshot()
  assert.deepEqual(planet.snapshot(), before)
  assert.equal([...atlas.select(child)].length, 0)
  assert.equal([...atlas.select(seek(child, 3))].length, 3)
  assert.equal([...atlas.select(child)].length, 1)
  assert.deepEqual(patch.snapshot(), expected)
  assert.equal([...atlas.select({ ...child, worldStep: 7 })].filter((e) => e.building).length, 1)
  assert.notEqual(atlas.model, patch)
  assert.equal([...atlas.select(root)].length, 1)
  assert.equal(atlas.model, planet)
  assert.deepEqual(planet.snapshot(), before)
  assert.equal(atlas.history.length, 1)
  const other = recipe({ ...root.config, seed: 77 }, 1)
  ;[...atlas.select(other)]
  assert.notEqual(atlas.model, planet)
  assert.deepEqual(atlas.active, other)
})
