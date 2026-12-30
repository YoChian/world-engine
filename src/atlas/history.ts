import type { Series } from './epochs.ts'
import type { View } from './view.ts'
import { button, coord, dialog, download, duration, fold, format, get, label } from './dom.ts'
import { icon } from './icons.ts'

export function showHistory(view: View, name: string, s: Series) {
  const pop = dialog('history'),
    a = s.counts
  const begin = s.first_step,
    end = s.last_step
  const dt = s.years_per_step
  label(
    'series-time',
    '第 ' +
      begin +
      ' 至 ' +
      end +
      ' 步 · 每步 ' +
      duration(dt) +
      ' · 主支 ≥ ' +
      Number(s.primary_gate_m3_s.toPrecision(6)) +
      ' m³/s',
  )
  const metric = (key: string, x: number, note: string) =>
    '<div><small>' + key + '</small><strong>' + format(x) + '</strong><span>' + note + '</span></div>'
  get('series-summary').innerHTML =
    metric('主支换向', a.turned, format(a.turned_nodes) + ' 个节点') +
    metric('立即折返', a.returning, format(a.returning_nodes) + ' 个节点') +
    metric('首尾同向', a.same_receiver_at_ends, '中途换向的点') +
    metric('仅越过门槛', a.above + a.below, '河线显隐次数')
  const bars = get('series-bars')
  bars.replaceChildren()
  const peak = Math.max(1, ...s.intervals.map((r) => r.turned))
  let current: HTMLButtonElement | undefined
  for (const row of s.intervals) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.step = String(row.step)
    const text =
      '第 ' +
      (row.step - 1) +
      ' → ' +
      row.step +
      ' 步 · ' +
      format(row.turned) +
      ' 次换向 · ' +
      format(row.returning) +
      ' 次折返'
    b.setAttribute('aria-label', text)
    b.setAttribute('aria-pressed', 'false')
    b.title = text
    b.style.setProperty('--total', (100 * row.turned) / peak + '%')
    b.style.setProperty('--back', (100 * row.returning) / peak + '%')
    const choose = () => {
      if (current === b) return
      current?.setAttribute('aria-pressed', 'false')
      current = b
      current.setAttribute('aria-pressed', 'true')
      label('series-caption', text)
    }
    b.onclick = b.onfocus = choose
    b.onpointermove = (e) => {
      if (e.pointerType === 'mouse') choose()
    }
    bars.append(b)
  }
  const most = s.intervals.reduce((best, r) =>
    r.returning > best.returning || (r.returning === best.returning && r.turned > best.turned) ? r : best,
  )
  ;(bars.children[most.step - begin - 1] as HTMLButtonElement).click()
  const sites = get('series-sites')
  sites.replaceChildren()
  if (!s.sites.length) sites.textContent = '所选时段没有主支换向。'
  for (const item of s.sites.slice(0, 5)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.node = String(item.node)
    const position = { lon: item.lon, lat: item.lat }
    const first = item.return_steps[0]
    b.innerHTML =
      '<span>' +
      coord(position, view.frame!.level >= 3 ? 5 : view.frame!.level ? 4 : 2) +
      '</span><small>' +
      (first !== undefined
        ? '首次折返在第 ' + first + ' 步'
        : '首次换向在第 ' + item.first_turn + ' 步') +
      '</small><b>' +
      format(item.turns) +
      ' 次换向 · ' +
      format(item.return_steps.length) +
      ' 次折返</b>' +
      icon('right')
    b.onclick = () => {
      pop.close()
      fold()
      view.select(position, true)
    }
    sites.append(b)
  }
  label(
    'series-notes',
    '连续三期可见，且主支下游从 A 改到 B 又回到 A，计作一次折返。' +
      format(a.eligible) +
      ' 次换向能继续观察下一期。' +
      (a.returning ? '折返时有 ' + format(a.close_returns) + ' 次下游水位差小于 1 cm。' : '') +
      '点击河段可在当前地图定位。记录包含全部换向点。',
  )
  button('back-changes').onclick = () => {
    pop.close()
    button('change-bar').click()
  }
  button('save-history').onclick = () =>
    download(
      new Blob([JSON.stringify(s)], { type: 'application/json' }),
      name + '-steps-' + begin + '-' + end + '-history.json',
    )
  pop.showModal()
  pop.querySelector('.dialog-body')!.scrollTop = 0
}
