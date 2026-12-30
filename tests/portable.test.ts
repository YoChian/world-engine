import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { prng } from '../src/engine/mesh.ts'
import * as portable from '../src/planet/math.ts'

test('World geometry and flow use the same arithmetic across JS engines', () => {
  for (const dir of ['planet', 'nesting', 'cartography']) {
    const path = 'src/' + dir
    for (const file of readdirSync(path))
      if (file.endsWith('.ts')) {
        const code = readFileSync(path + '/' + file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/[^\n]*/g, '')
        assert.doesNotMatch(
          code,
          /Math\.(?:sin|cos|tan|a(?:sin|cos|tan)|exp|pow|hypot|log|random)|\*\*(?!\s*2\b)/,
          file,
        )
      }
  }
})

test('Portable angle and climate functions stay accurate over the full seed range', () => {
  const rng = prng(401)
  for (let i = 0; i < 20000; i++) {
    const x = rng() * 4e7 - 2e7,
      y = rng() * 2 - 1,
      z = rng() * 40 - 20
    assert.ok(Math.abs(Math.sin(x) - portable.phaseSin(x)) < 2e-15)
    assert.ok(Math.abs(Math.acos(y) - portable.acos(y)) < 2e-15)
    assert.ok(Math.abs(Math.atan(z) - portable.atan(z)) < 2e-15)
    assert.ok(Math.abs(Math.log1p(y) - portable.log1p(y)) < 4e-15)
    assert.ok(Math.abs(Math.tanh(z) - portable.tanh(z)) < 2e-15)
    assert.ok(Math.abs(portable.pow(Math.abs(y), 3.5) - Math.abs(y) ** 3.5) < 2e-15)
  }
  assert.equal(portable.acos(1), 0)
  assert.equal(portable.acos(-1), Math.PI)
  assert.equal(portable.tanh(0), 0)
  assert.equal(portable.pow(0, 2.6), 0)
  for (const v of [1e-10, -1e-10, 1e-7, -1e-7, 0]) {
    assert.ok(Math.abs(portable.tanh(v) - Math.tanh(v)) < 1e-21)
    assert.ok(Math.abs(portable.log1p(v) - Math.log1p(v)) < 1e-21)
  }
})
