import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const target = resolve(process.env.WORLD_DIR || '.')
const output = resolve('.preview', 'browser-' + Date.now())
await mkdir(output, { recursive: true })
const channel = process.env.BROWSER_CHANNEL || 'chrome'
const url = (file) => pathToFileURL(join(target, file)).toString()
console.log('Offline test artifacts', output)
const errors = []
let comparisonDensity
let historyDensity
async function check({ mobile = false, cpu = false } = {}) {
  const browser = await chromium.launch({ channel, headless: true, args: cpu ? ['--disable-webgl'] : [] })
  const context = await browser.newContext({
    hasTouch: mobile,
    isMobile: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    acceptDownloads: true,
    offline: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(80000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('Unexpected network access ' + r.url())
  })
  const el = (sel) => page.locator(sel)
  const click = async (sel) => (mobile ? el(sel).tap() : el(sel).click())
  const text = (sel) => el(sel).innerText()
  const ready = async () => {
    await page.waitForFunction(
      () => !document.querySelector('#export').disabled && document.querySelector('#loading').hidden,
    )
    assert.deepEqual(errors, [])
  }
  const act = async (sel) => {
    await click(sel)
    await ready()
  }
  const visual = async (name) => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const file = join(output, (mobile ? 'mobile-' : '') + name + '.png')
    await page.screenshot({ path: file, animations: 'disabled' })
    assert.ok((await stat(file)).size > 22000)
  }
  async function save(fmt, prefix, width = '1024') {
    await click('#export')
    await el('#export-width').selectOption(width)
    const incoming = page.waitForEvent('download')
    await click('[data-format=' + fmt + ']')
    const item = await incoming,
      file = join(output, prefix + '-' + item.suggestedFilename())
    await item.saveAs(file)
    await ready()
    const length = (await stat(file)).size
    assert.ok(length >= 100)
    console.log(fmt, item.suggestedFilename(), length)
    return file
  }
  try {
    await page.goto(url('index.html'))
    await ready()
    await visual('globe')
    if (mobile) {
      await click('#help')
      await click('#guide-examples')
      await visual('gallery')
      await act('[data-example=estuary]')
      assert.equal(await el('#trail button').count(), 2)
      assert.match(await text('#seed'), /46/)
      await click('#compare')
      await el('#timeline').fill('48')
      await ready()
      historyDensity = Number(await el('#density').inputValue())
      const time = await text('#time')
      await click('#change-bar')
      await click('#scan-history')
      await el('#history').waitFor()
      assert.equal(await text('#time'), time)
      assert.equal(await el('#series-bars button').count(), 32)
      await visual('history')
      await click('#series-bars button:first-child')
      assert.match(await text('#series-caption'), /16 → 17/)
      const receipt = page.waitForEvent('download')
      await click('#save-history')
      const download = await receipt
      const path = join(output, download.suggestedFilename())
      await download.saveAs(path)
      const history = JSON.parse(await readFile(path, 'utf8'))
      assert.equal(history.density_multiplier, historyDensity)
      assert.equal(history.intervals.length, 32)
      assert.ok(history.counts.returning > 0)
      assert.equal(
        history.counts.returning,
        history.sites.reduce((n, r) => n + r.return_steps.length, 0),
      )
      assert.equal(
        history.counts.turned,
        history.intervals.reduce((n, r) => n + r.turned, 0),
      )
      assert.equal(
        await el('#series-sites button:first-child').getAttribute('data-node'),
        String(history.sites[0].node),
      )
      await click('#back-changes')
      await click('#scan-history')
      const loc = await text('#series-sites button:first-child span')
      await click('#series-sites button:first-child')
      assert.equal((await text('#coord')).replace(/\s+/g, ' '), loc.replace(/\s+/g, ' '))
      await click('#compare')
      await click('#examples')
      await act('#previous-map')
      assert.match(await text('#seed'), /2026/)
      assert.equal(await el('body').getAttribute('data-mode'), 'globe')
      await click('#compare')
      for (const [width, height] of [
        [320, 580],
        [360, 770],
        [510, 340],
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        const obstructed = await page.evaluate(() => {
          const items = document.querySelectorAll(
            '#navigation button, #mobile-bar button, #timeline, footer button, header button',
          )
          return [...items]
            .filter((b) => {
              if (!b.offsetWidth) return false
              const { left, right, top, bottom } = b.getBoundingClientRect()
              const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
              return left < 0 || right > innerWidth || bottom > innerHeight || !b.contains(hit)
            })
            .map((b) => b.id || b.dataset.mode)
        })
        assert.deepEqual(obstructed, [], 'Obstructed control at ' + width + '×' + height)
      }
      await act('#next')
      await click('#change-bar')
      await visual('changes')
      await click('#changes .dismiss')
      await act('#previous')
      assert.ok(await el('#change-bar').isDisabled())
      await click('#toggle-tools')
      await act('[data-layer=rain]')
      await act('#mobile-enter')
      assert.equal(await el('#compare').getAttribute('aria-pressed'), 'false')
      assert.equal(await el('#change-bar').isVisible(), false)
      await click('[data-mode=terrain]')
      await visual('terrain')
      await click('#summary')
      assert.match(await text('#data'), /CPU/)
      await click('#report .dismiss')
      await click('#toggle-info')
      await click('[data-site=river]')
      await click('[data-mode=flat]')
      await page.touchscreen.tap(192, 329)
      await click('#toggle-tools')
      await click('#settings')
      await el('#seed-input').fill('711')
      await el('[name=quality]').selectOption('quick')
      await act('#editor button[type=submit]')
      assert.match(await text('#seed'), /711/)
      await page.setViewportSize({ width: 844, height: 390 })
      await visual('landscape')
      return
    }
    assert.match(await text('#coord'), /\d+\.\d+°[NS]\s+\d+\.\d+°[EW]/)
    const peak = await text('#coord')
    const old = await text('#metrics')
    await click('[data-site=river]')
    await act('#trace')
    assert.match(await text('#metrics'), /加权汇水面积/)
    await visual('watershed')
    const basinInfo = await text('#metrics')
    await act('#next')
    await act('#previous')
    assert.equal(await text('#metrics'), basinInfo)
    await click('#more')
    await el('#profile-field').selectOption('flux')
    await visual('profile')
    const jsonDownload = page.waitForEvent('download')
    await click('#save-trace')
    const traceFile = await jsonDownload,
      tracePath = join(output, traceFile.suggestedFilename())
    await traceFile.saveAs(tracePath)
    const trace = JSON.parse(await readFile(tracePath, 'utf8'))
    assert.equal(trace.profile[trace.selected_index].node, trace.gauge)
    assert.ok(trace.area_m2 > 0 && trace.profile.length > 2 && trace.nodes.length > 1)
    assert.ok(Math.abs(trace.local_m3_s + trace.external_m3_s - trace.measured_m3_s) < 1e-6)
    await el('#station').fill('1')
    await act('#go-station')
    assert.notEqual(await text('#metrics'), basinInfo)
    await save('map', 'basin')
    await act('#trace')
    const original = await text('#coord'),
      when = await text('#time')
    await act('[data-layer=rain]')
    await click('#examples')
    assert.equal(await el('#previous-map').isVisible(), false)
    assert.equal(await el('[data-example]').count(), 6)
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-example] img')).every(
        (i) => i.complete && i.naturalWidth > 0,
      ),
    )
    await visual('gallery')
    await act('[data-example=range]')
    assert.equal(await el('body').getAttribute('data-mode'), 'terrain')
    assert.equal(await el('#trail button').count(), 1)
    await visual('range')
    await click('#examples')
    await act('#previous-map')
    assert.equal(await text('#coord'), original)
    assert.equal(await text('#time'), when)
    assert.equal(await el('[data-layer=rain]').getAttribute('aria-pressed'), 'true')
    assert.equal(await el('body').getAttribute('data-mode'), 'globe')
    await act('[data-layer=natural]')
    await click('[data-site=peak]')
    assert.equal(await text('#metrics'), old)
    await click('#compare')
    assert.ok(await el('#change-bar').isDisabled())
    await act('#next')
    await visual('comparison')
    await click('#change-bar')
    await visual('changes')
    assert.ok(await el('#scan-history').isDisabled())
    const comparisonDownload = page.waitForEvent('download')
    await click('#save-changes')
    const comparison = await comparisonDownload
    const destination = join(output, comparison.suggestedFilename())
    await comparison.saveAs(destination)
    const delta = JSON.parse(await readFile(destination, 'utf8'))
    assert.equal(delta.format, 'world-engine-river-comparison')
    assert.equal(delta.reference.worldStep, 12)
    assert.equal(delta.current.worldStep, 13)
    comparisonDensity = Number(await el('#density').inputValue())
    assert.equal(delta.density_multiplier, comparisonDensity)
    const shown = (await el('#comparison-counts strong').allTextContents()).map((s) =>
      Number(s.replaceAll(',', '')),
    )
    assert.deepEqual(
      shown,
      ['turned', 'moved', 'appeared', 'disappeared'].map((k) => delta.counts[k]),
    )
    assert.ok(shown.every((x) => x > 0))
    assert.equal(shown[0], delta.changes.filter((x) => x.state === 'turn').length)
    assert.equal(
      shown[1],
      delta.changes.filter(
        (x) =>
          x.outlet_distance_m > delta.outlet_shift_over_m &&
          x.before.primary_m3_s >= delta.primary_gate_m3_s &&
          x.after.primary_m3_s >= delta.primary_gate_m3_s &&
          !x.before.lake_over_half &&
          !x.after.lake_over_half,
      ).length,
    )
    await el('#event-type').selectOption('8')
    const threshold = delta.changes.find((x) => x.threshold_only)
    assert.equal(
      await el('#event-list button:first-child').getAttribute('data-event'),
      String(threshold.node),
    )
    await el('#event-type').selectOption('4')
    const nextSite = await text('#event-list button:first-child span')
    await click('#event-list button:first-child')
    assert.equal(await text('#coord'), nextSite)
    await act('#next')
    await click('#change-bar')
    await click('#scan-history')
    await el('#history').waitFor()
    assert.equal(await el('#series-bars button').count(), 2)
    await visual('history')
    await click('#history .dismiss')
    await act('#previous')
    await click('#change-bar')
    await click('#unpin')
    assert.equal(await el('#change-bar').isVisible(), false)
    await act('#previous')
    await click('[data-site=peak]')
    assert.equal(await text('#metrics'), old)
    const clock = await text('#time')
    await click('#play')
    await page.waitForFunction((start) => document.getElementById('time').innerText !== start, clock)
    await click('#play')
    await ready()
    await el('#timeline').fill('12')
    await ready()
    assert.equal(await text('#time'), clock)
    // Change the target while preview computation is in flight. The last
    // value must survive the queued frame and receive a full-size render.
    await click('#play')
    await el('#timeline').fill('8')
    await el('#timeline').fill('11')
    await ready()
    assert.equal(await el('#timeline').inputValue(), '11')
    assert.equal(await el('#play').getAttribute('title'), '播放')
    await el('#timeline').fill('12')
    await ready()
    assert.equal(await text('#time'), clock)
    await save('screenshot', 'planet')
    await save('glb', 'planet')
    await save('tiff', 'planet')
    await save('depth', 'planet')
    await save('mask', 'planet')
    await save('rivers', 'planet')
    await save('png16', 'planet')
    await save('map', 'planet')
    await click('[data-mode=flat]')
    for (const layer of [
      'height',
      'plates',
      'age',
      'uplift',
      'rock',
      'temperature',
      'rain',
      'water',
      'biome',
      'erosion',
      'sediment',
      'natural',
    ]) {
      await act('[data-layer=' + layer + ']')
      assert.equal(await el('[data-layer=' + layer + ']').getAttribute('aria-pressed'), 'true')
      if (layer === 'plates') {
        assert.equal(await el('#o-rivers').isChecked(), false)
        await click('#o-borders')
        assert.match(await text('#legend'), /1.*2/s)
        await click('#o-borders')
        await click('#o-velocity')
        await visual(layer)
      }
    }
    await click('#o-grid')
    await click('#o-wind')
    for (const density of ['0.25', '12', '4', '1']) {
      await el('#density').selectOption(density)
      await ready()
      assert.equal(await el('#density').inputValue(), density)
    }
    await visual('flat')
    await click('#o-grid')
    await click('#o-wind')
    await click('[data-mode=globe]')
    await page.mouse.move(711, 432)
    await page.mouse.down()
    await page.mouse.move(570, 473, { steps: 8 })
    await page.mouse.up()
    await page.mouse.wheel(0, -350)
    await page.mouse.click(680, 411)
    assert.notEqual(await text('#metrics'), old)
    await click('#reset')
    await click('[data-site=peak]')
    assert.equal(await text('#coord'), peak)
    await act('[data-layer=plates]')
    await act('#enter')
    assert.equal(await el('#o-rivers').isChecked(), true)
    assert.equal(await el('[data-layer=natural]').getAttribute('aria-pressed'), 'true')
    await visual('province')
    await click('[data-mode=terrain]')
    await visual('terrain')
    await click('#water')
    await el('#height-factor').fill('3')
    const point = await text('#coord')
    await page.mouse.click(674, 410)
    assert.notEqual(await text('#coord'), point)
    await click('[data-mode=flat]')
    await act('#trail button:first-child')
    await click('[data-site=river]')
    for (let level = 1; level <= 4; level++) {
      await act('#enter')
      assert.equal(await el('#trail button').count(), level)
      await visual('river-' + level)
      if (level === 2) {
        await act('#trace')
        assert.match(await text('#metrics'), /跨界贡献/)
        await visual('tributaries')
        await act('#trace')
      }
      if (level < 4) await click('[data-site=river]')
    }
    await click('#summary')
    assert.match(await text('#data'), /跨界河道/)
    await click('#report .dismiss')
    await click('#more')
    assert.match(await text('#data'), /节点/)
    assert.match(await text('#data'), /河床高程/)
    assert.match(await text('#data'), /水深加权/)
    assert.match(await text('#data'), /外推/)
    await click('#report .dismiss')
    await page.mouse.click(595, 355)
    const focus = await text('#coord')
    await click('#export')
    assert.equal(await el('#exporter .dialog-body').evaluate((node) => node.scrollTop), 0)
    await visual('export')
    await click('#exporter .dismiss')
    const archive = await save('archive', 'tile')
    const zip = await readFile(archive)
    assert.equal(zip.readUInt32LE(0), 0x04034b50)
    assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50)
    assert.equal(zip.readUInt16LE(zip.length - 12), 10)
    const recipe = await save('recipe', 'tile')
    const raster = await save('tiff', 'tile')
    await save('depth', 'tile')
    await save('mask', 'tile')
    await save('png16', 'tile')
    await save('texture', 'tile')
    await save('map', 'tile', '2048')
    await save('rivers', 'tile')
    await save('glb', 'tile')
    const mesh = JSON.parse(await readFile(await save('fields', 'tile'), 'utf8'))
    assert.equal(mesh.domain.level, 4)
    assert.equal(mesh.fields.height_m.length, mesh.domain.n)
    assert.equal(mesh.fields.terrain_m.length, mesh.domain.n)
    assert.ok(mesh.channel.diagnostic_cut_m3 > 0)
    assert.ok(mesh.fields.river_depth_m.some((d) => d > 10))
    assert.deepEqual(mesh.recipe, JSON.parse(await readFile(recipe, 'utf8')))
    await act('#trail button:last-of-type')
    await click('[data-site=bank]')
    assert.equal(await text('#habitat'), '河道')
    await act('#enter')
    await visual('river-bank')
    await click('[data-mode=terrain]')
    await visual('bed')
    await click('#water')
    await visual('bank-surface')
    await click('[data-mode=flat]')
    await click('#o-surface')
    await click('#o-surface')
    await act('#trail button:first-child')
    await el('#file').setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    })
    await page.waitForFunction(() =>
      document.getElementById('toast').textContent.includes('世界配方 JSON'),
    )
    const saved = JSON.parse(await readFile(recipe, 'utf8'))
    assert.equal(await text('#engine-version'), 'v' + saved.engineVersion)
    await el('#file').setInputFiles({
      name: 'legacy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...saved, engineVersion: '0.0.1', windows: [] })),
    })
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('v0.0.1'))
    await ready()
    await el('#file').setInputFiles(recipe)
    await page.waitForFunction(() => document.querySelectorAll('#trail button').length === 4)
    await ready()
    assert.equal(await text('#coord'), focus)
    const restored = await save('tiff', 'restored')
    assert.ok((await readFile(restored)).equals(await readFile(raster)), 'Reconstructed DEM changed')
    await act('#trail button:first-child')
    await click('#goto')
    await el('[name=lon]').fill('179.999')
    await el('[name=lat]').fill('90')
    await click('#coordinates button[type=submit]')
    await act('#enter')
    assert.match(await text('#coord'), /90.0+°N/)
    await visual('pole')
    await click('#help')
    assert.equal(await el('#guide a').count(), 2)
    await click('#guide .dismiss')
    for (const name of ['region', 'alsea']) {
      await page.goto(url(name + '.html'))
      await page.waitForFunction(() => document.querySelectorAll('canvas,svg').length > 0)
      await page.waitForTimeout(900)
      await visual(name)
    }
  } finally {
    assert.deepEqual(errors, [])
    await context.close()
    await browser.close()
  }
}
// A PNG's deflate stream depends on the runtime. Compare its header,
// metadata and uncompressed scanlines. Both encoders use fixed filters.
function pngBytes(bytes) {
  const header = [],
    compressed = []
  for (let i = 8; i < bytes.length; ) {
    const length = bytes.readUInt32BE(i)
    const data = bytes.subarray(i + 8, i + 8 + length)
    if (bytes.toString('ascii', i + 4, i + 8) === 'IDAT') compressed.push(data)
    else header.push(data)
    i += 12 + length
  }
  return Buffer.concat([...header, inflateSync(Buffer.concat(compressed))])
}
async function compareCLI() {
  const file = (await readdir(output)).find((x) => x.startsWith('tile-') && x.endsWith('.world.json'))
  assert.ok(file)
  const dest = join(output, 'cli')
  execFileSync(
    process.execPath,
    [
      join(target, 'world-engine.mjs'),
      '--recipe',
      join(output, file),
      '--out',
      dest,
      '--width',
      '1024',
      '--formats',
      'all',
    ],
    { stdio: 'inherit' },
  )
  const read = async (p) => JSON.parse(await readFile(p, 'utf8'))
  const manifest = await read(join(dest, 'manifest.json'))
  const { version, decode, filename, compareDates } = await import(url('world-engine.mjs'))
  assert.equal(manifest.version, version)
  assert.equal(manifest.recipe.engineVersion, version)
  assert.equal('tile-' + filename(decode(manifest.recipe)) + '.world.json', file)
  assert.deepEqual(manifest.recipe, await read(join(output, file)))
  assert.equal(manifest.files.length, 9)
  assert.deepEqual(manifest.connections.warnings, [])
  assert.equal(manifest.connections.connected, manifest.connections.trunks)
  assert.equal(manifest.connections.arrived, manifest.connections.entries)
  assert.equal(manifest.connections.isolated, 0)
  for (const item of manifest.files) {
    const [a, b] = await Promise.all([
      readFile(join(dest, item.name)),
      readFile(join(output, 'tile-' + item.name)),
    ])
    assert.equal(item.bytes, a.length)
    assert.equal(item.sha256, createHash('sha256').update(a).digest('hex'))
    const matches = item.name.endsWith('.png') ? pngBytes(a).equals(pngBytes(b)) : a.equals(b)
    assert.ok(matches, 'Node and browser differ for ' + item.name)
  }
  console.log('The CLI reproduced all nine browser exports')
  const saved = (await readdir(output)).find((x) => x.endsWith('-changes.json'))
  const expected = await readFile(join(output, saved), 'utf8')
  const { current, reference } = JSON.parse(expected)
  const result = compareDates(current, reference.worldStep, comparisonDensity)
  assert.ok(JSON.stringify(result) === expected, 'Node and browser differ for ' + saved)
  console.log('Node reproduced the river comparison byte for byte')
  const historyName = (await readdir(output)).find((x) => x.endsWith('-history.json'))
  const historyText = await readFile(join(output, historyName), 'utf8')
  const report = JSON.parse(historyText)
  const { riverHistory } = await import(url('world-engine.mjs'))
  assert.ok(
    JSON.stringify(riverHistory(report.current, report.reference.windows.at(-1).step, historyDensity)) ===
      historyText,
    'History changed when replayed in Node',
  )
  console.log('Node reproduced the 32-step river history byte for byte')
}
await check()
await check({ mobile: true, cpu: true })
await compareCLI()
console.log('Offline atlas checks passed')
