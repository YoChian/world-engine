/** Fixed geographic sample for the junction regression. Source profiles
 * are evaluated on the same solved mesh. The plot never re-samples a PNG. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { Atlas } from '../src/atlas/session.ts'
import { Patch } from '../src/nesting/patch.ts'
import { channelTerrain, type ChannelTerrain } from '../src/nesting/section.ts'
import { planarLocator } from '../src/nesting/window.ts'
import { blend, mix } from '../src/planet/sphere.ts'

const atlas = new Atlas()
const r = JSON.parse(readFileSync('examples/bank.world.json', 'utf8'))
for (const _ of atlas.select(r)) {
}
let old: ChannelTerrain | undefined
for (const { model } of atlas.history)
  if (model instanceof Patch) old = channelTerrain(model, model.window, old, undefined, 'priority')
const p = atlas.model
assert.ok(old && p instanceof Patch && p.level === 4)
const current = p.channel,
  initial = old
const find = planarLocator(p.mesh),
  w = blend()
// Local coordinates from the north-west corner. Cut across the bank at y=868 m.
const rows = Array.from({ length: 301 }, (_, i) => {
  const x = i + 100,
    y = 868
  assert.ok(find(x, y, w))
  const oldBed = mix(w, initial.bed),
    newBed = mix(w, current.bed)
  const water = oldBed + mix(w, initial.water)
  const after = newBed + mix(w, current.water)
  assert.ok(Math.abs(water - after) < 1e-8 && oldBed >= newBed - 1e-8 && water > oldBed)
  return { x, y, water, oldBed, newBed }
})
const peak = rows.reduce((a, b) => (a.oldBed - a.newBed > b.oldBed - b.newBed ? a : b))
const maximum = peak.oldBed - peak.newBed
assert.ok(maximum > 5.5 && peak.x >= 195 && peak.x <= 205)
const csv =
  [
    'east_m,south_m,stage_m,priority_bed_m,joint_bed_m',
    ...rows.map(({ x, y, water, oldBed, newBed }) =>
      [x, y, water.toFixed(7), oldBed.toFixed(7), newBed.toFixed(7)].join(','),
    ),
  ].join('\n') + '\n'
writeFileSync('validation/confluence-profile.csv', csv)

const X = (x: number) => 80 + (x - 100) * 3
const Y = (h: number) => +(409 - (h - 106) * 16).toFixed(2)
const path = (k: 'oldBed' | 'newBed' | 'water', rev = false) =>
  (rev ? rows.slice().reverse() : rows).map((r) => X(r.x) + ',' + Y(r[k])).join(' ')
const amber = '#ffb17e',
  mint = '#6be2c3',
  blue = '#65befc'
const line = (color: string, x: number, label: string, dash = '') =>
  `<g transform="translate(${x} 47)"><path d="M0,0h34" stroke="${color}" stroke-width="3" stroke-dasharray="${dash || 'none'}"/><text x="44" y="5">${label}</text></g>`
const y1 = Y(peak.oldBed),
  y2 = Y(peak.newBed),
  px = X(peak.x)
const svg = `<svg width="1030" height="514" viewBox="0 0 1030 514" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="title desc">
<title id="title">干支流交汇处的河床剖面</title>
<desc id="desc">相同水面下，沿南向 868 米取一段东西向剖面。原来的浅岸将支流槽底截断。修正后的河床经过汇合口再向主河中心下降。</desc>
<style>
text{font:16px "Microsoft YaHei","PingFang SC",sans-serif;fill:#c6d9e7}
.axis text,.hint{fill:#92adbe;font-size:15px}
.axis path{stroke:#2a4659;stroke-width:1}
.hover rect{fill:transparent}
.hover:hover rect{fill:#bce8ff;fill-opacity:.29}
</style>
<rect width="1030" height="514" rx="20" fill="#0d1b27"/>
<text x="40" y="55" style="font-size:27px;font-weight:bold;fill:#f0f7ff">干支流交汇处的河床剖面</text>
${line(blue, 603, '水面')}${line(amber, 722, '修正前', '7 5')}${line(mint, 863, '修正后')}
<text x="41" y="91" class="hint">种子 ${r.config.seed}　·　河岸剖面　·　地块第 ${p.state.step} 步　·　从西北角向南 868 m 取样</text>
<path d="M${path('water')} L${path('newBed', true)}Z" fill="#163547"/>
<g class="axis">
${[108, 112, 116, 120, 124].map((h) => `<path d="M80,${Y(h)}h900"/><text y="${Y(h) + 5}" text-anchor="end" x="67">${h}</text>`).join('\n')}
${[100, 150, 200, 250, 300, 350, 400].map((x) => `<path d="M${X(x)},121V409"/><text text-anchor="middle" x="${X(x)}" y="438">${x}</text>`).join('\n')}
</g>
<path d="M${path('oldBed')} L${path('newBed', true)}Z" fill="${amber}" fill-opacity="0.17"/>
<path d="M${path('water')}" fill="none" stroke="${blue}" stroke-width="2.4"/>
<path d="M${path('newBed')}" fill="none" stroke="${mint}" stroke-width="4"/>
<path d="M${path('oldBed')}" fill="none" stroke="${amber}" stroke-width="2" stroke-dasharray="7 6"/>
<g transform="translate(${px},0)">
<path stroke="#ffe4cb" stroke-width="1.6" stroke-dasharray="4 3" d="M0,${y1}V${y2}"/>
<circle cy="${y1}" r="5" fill="${amber}"/><circle cy="${y2}" r="5" fill="${mint}"/>
<text text-anchor="end" x="-19" y="${(y1 + y2) / 2 - 7}" style="font-size:21px;font-weight:bold;fill:#ffcfaa">相差 ${maximum.toFixed(2)} m</text>
<text text-anchor="end" x="-19" y="${(y1 + y2) / 2 + 17}" class="hint">东向 ${peak.x} m</text>
</g>
<text x="81" y="483" class="hint">横轴为向东距离 (m)　·　纵轴为高程 (m)　·　每米插值一次　·　纵向放大约 5.3 倍</text>
${rows.map((r) => `<g class="hover"><title>东向 ${r.x} m　水面 ${r.water.toFixed(3)} m　原床面 ${r.oldBed.toFixed(3)} m　新床面 ${r.newBed.toFixed(3)} m</title><rect x="${X(r.x) - 1.5}" y="121" width="3" height="288"/></g>`).join('\n')}
</svg>\n`
writeFileSync('docs/media/confluence.svg', svg)
console.log(peak, maximum)
