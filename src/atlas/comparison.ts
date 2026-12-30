import { change } from '../analysis/difference.ts'
import { differenceData, events, location, span } from './difference.ts'
import {
  button,
  get,
  dialog,
  select,
  input,
  format,
  coord,
  precise,
  distance,
  download,
  duration,
  fold,
} from './dom.ts'
import type { View } from './view.ts'
import { icon } from './icons.ts'

export function compareState(view: View) {
  const ref = view.reference,
    d = view.difference
  const action = button('compare'),
    bar = button('change-bar')
  const title = ref ? '结束河网对比' : '固定时间对比河网'
  action.setAttribute('aria-pressed', String(!!ref))
  action.title = title
  action.setAttribute('aria-label', title)
  action.querySelector('span')!.textContent = ref ? '结束' : '对比'
  bar.hidden = !ref
  const mark = get('reference-mark')
  mark.hidden = !ref
  if (!ref) return
  const pc = ref.epoch.step / Number(input('timeline').max)
  mark.style.left = 'calc(' + pc * 100 + '% + ' + (7 - pc * 14) + 'px)'
  const t = duration(ref.epoch.step * view.frame!.dt)
  bar.querySelector('span')!.textContent = d
    ? '参照 ' + t + ' · ' + format(d.counts.turned) + ' 处换向 · 详情'
    : '已固定 ' + t + ' · 拖动时间轴对比'
  bar.classList.toggle('pinned', !d)
  bar.title = d ? '查看变化和定位河段' : '拖动时间轴或播放以对比其他时刻'
}
export function compareReport(view: View, name: string) {
  const f = view.frame!,
    d = view.difference
  if (!d) return
  const a = d.reference.epoch,
    b = f.epoch
  const counts = d.counts
  const pop = dialog('changes')
  const count = Math.abs(b.step - a.step)
  button('scan-history').disabled = count < 2
  get('scan-hint').textContent =
    count < 2 ? '相隔至少两步可查中途折返' : '按时间先后检查这 ' + count + ' 步的折返'
  get('comparison-times').innerHTML =
    '<span>参照 <b>' +
    duration(a.step * f.dt) +
    '</b></span>' +
    icon('right') +
    '<span>当前 <b>' +
    duration(b.step * f.dt) +
    '</b></span>'
  const metric = (title: string, large: number, desc: string) =>
    '<div><small>' +
    title +
    '</small><strong>' +
    format(large) +
    '</strong><span>' +
    desc +
    '</span></div>'
  get('comparison-counts').innerHTML =
    metric('主流向改变', counts.turned, '两期可见 ' + format(counts.both)) +
    metric('入海终点偏移', counts.moved, '两期入海 ' + format(counts.marine)) +
    metric('进入显示范围', counts.appeared, '仅流量上穿 ' + format(counts.above)) +
    metric('退出显示范围', counts.disappeared, '仅流量下穿 ' + format(counts.below))
  get('change-notes').textContent =
    '按主支流量 ≥ ' +
    Number(d.gate.toPrecision(6)) +
    ' m³/s 和湖面占比 ≤ 50% 统计。两期都入海的换向点中，' +
    format(counts.turnSameOutlet) +
    ' / ' +
    format(counts.turnBothMarine) +
    ' 仍到同一终点。入海偏移按终点节点相距超过 ' +
    distance(d.spacing * 3) +
    ' 计算，同一河口可对应多个上游点。' +
    (counts.turned ? '换向中有 ' + format(counts.nearTie) + ' 处候选下游的当前水位差小于 1 cm。' : '') +
    '列表按两期较大主支流量取前五项，单位为 m³/s。'
  const nodes = events(f, d)
  const options = select('event-type')
  for (const o of options.options) o.disabled = !nodes.some((i) => d.flags[i] & Number(o.value))
  options.selectedIndex = Math.max(
    0,
    Array.from(options.options).findIndex((o) => !o.disabled),
  )
  options.disabled = !nodes.length
  const list = get('event-list')
  function update() {
    list.replaceChildren()
    const filtered = nodes.filter((i) => d!.flags[i] & Number(options.value))
    if (!filtered.length) {
      list.textContent = '没有符合条件的变化，可调整对比时刻或河网密度。'
      return
    }
    for (const i of filtered.slice(0, 5)) {
      const site = location(f, i)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.dataset.event = String(i)
      const x = a.outlet[i],
        y = b.outlet[i]
      const bits = d!.flags[i]
      const label =
        Number(options.value) === change.moved
          ? distance(span(f, x, y))
          : bits & change.turned
            ? bits & change.close
              ? '水位接近'
              : x >= 0 && x === y
                ? '同一终点'
                : '换向'
            : bits & change.threshold
              ? '门槛变化'
              : bits & change.appeared
                ? '新增'
                : '退出'
      const q = (v: number) => (v > 0 && v < 0.01 ? v.toPrecision(2) : precise(v))
      btn.innerHTML =
        '<span>' +
        coord(site, f.level >= 2 ? 5 : 2) +
        '</span><small>' +
        label +
        '</small><b>' +
        q(a.branch[i]) +
        ' → ' +
        q(b.branch[i]) +
        '</b>' +
        icon('right')
      btn.onclick = () => {
        pop.close()
        fold()
        view.select(site, true)
      }
      list.append(btn)
    }
  }
  options.onchange = update
  update()
  button('save-changes').onclick = () => {
    const file = new Blob([JSON.stringify(differenceData(f, d!))], { type: 'application/json' })
    download(file, name + '-from-' + a.step + '-changes.json')
  }
  button('unpin').onclick = () => {
    pop.close()
    button('compare').click()
  }
  pop.showModal()
  pop.querySelector('.dialog-body')!.scrollTop = 0
}
