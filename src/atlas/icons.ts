const icons: Record<string, string> = {
  archive: 'M3 7V3h18v4zM5 7v14h14V7m-9 5h4',
  gallery:
    'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM14 17.5h7m-3.5-3.5v7',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20Z',
  map: 'M2 5 9 2l6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17M15 5v17',
  terrain: 'm2 16 7-11 4 6 2-3 7 9-10 5-10-5Zm0 0 9-3 3 3 3-2 5 3M9 5l2 8m1 9 2-6',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2q-2 1-2 3m0 3h.01',
  upload: 'M12 16V3M7 8l5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  download: 'M12 3v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  close: 'M6 6l12 12M6 18 18 6',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  sliders:
    'M3 6h3m5 0h10M3 17h10m5 0h3M11 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  shuffle: 'M3 5h2c6 0 8 14 13 14h3M3 19h2c2 0 4-2 5-4M14 9c2-3 2-4 5-4h2M18 2l3 3-3 3m0 8 3 3-3 3',
  target:
    'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 2v4m0 12v4M2 12h4m12 0h4m-8 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  locate: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  right: 'm9 5 7 7-7 7',
  up: 'm5 15 7-7 7 7',
  peak: 'M2 19 11 4l5 8 2-3 5 10ZM7 11l3 2 2-3 2 1',
  river: 'M5 3c14 6-10 10 3 18M14 3c14 6-10 10 3 18M4 9l3 3m9 1 5-2',
  coast: 'M2 8c4-3 6 3 10 0s6 3 10 0M2 13c4-3 6 3 10 0s6 3 10 0M2 18c4-3 6 3 10 0s6 3 10 0',
  layers: 'm2 7 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5',
  in: 'M4 20 20 4M7 4h13v13',
  reset: 'M4 9a9 9 0 1 1 0 6m0-11v5h5',
  previous: 'M5 5v14m13-14L8 12l10 7Z',
  next: 'M19 5v14M6 5l10 7-10 7Z',
  play: 'M6 4q0-2 2-1l12 8q1.5 1 0 2L8 21q-2 1-2-1Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  chart: 'M4 19V9m5 10V4m6 15v-6m5 6V6',
  copy: 'M8 8h13v13H8ZM3 16V3h13',
  plants: 'M13 21V11M3 4c7 0 10 4 10 9C6 13 3 9 3 4Zm18 3c0 6-2 9-8 9 0-5 2-9 8-9Z',
  tree: 'M3 18 8 11H5l7-9 7 9h-3l5 7ZM12 18v4',
  plates: 'm3 4 9-2 2 9-11 3ZM3 17l11-3 3 6-14 2Zm14-6-2-8h6v14Z',
  temp: 'M15 13V5a3 3 0 0 0-6 0v8a5 5 0 1 0 6 0ZM12 9v9M18 5h3m-3 4h2',
  rain: 'M6 13a4 4 0 0 1-1-8 7 7 0 0 1 13 1 3.5 3.5 0 0 1 0 7ZM8 16l-1 4m6-4-1 6m6-6-1 4',
  water: 'M12 2c3 5 8 10 8 13a8 8 0 1 1-16 0c0-3 5-8 8-13ZM8 15q1 3 4 3',
  erosion: 'M2 6h6l4 7 4-7h6M2 12h5l5 8 5-8h5',
  sediment: 'm2 7 5-1 9 2 6-2M2 12l5-1 9 2 6-2M2 17l5-1 9 2 6-2',
  age: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  compare:
    'M12 2v20M9 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m6 0h5a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-5M6 10l2 2-2 2m12-4-2 2 2 2',
  uplift: 'M3 18h18M3 13l5-1 4-4 4 4 5 1M12 8V2m-4 3 4-3 4 3',
  image: 'M3 4h18v16H3ZM3 18l6-6 4 4 3-3 5 4M17 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  file: 'M5 2h9l5 5v15H5Zm9 0v6h5M9 13h6m-6 4h6',
  grid: 'M3 3h18v18H3ZM9 3v18m6-18v18M3 9h18M3 15h18',
}
export const icon = (name: string) =>
  '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[name] + '"/></svg>'
export function decorate() {
  for (const item of document.querySelectorAll<HTMLElement>('[data-icon]'))
    item.insertAdjacentHTML('afterbegin', icon(item.dataset.icon!))
  for (const item of document.querySelectorAll<HTMLElement>('[data-end]'))
    item.insertAdjacentHTML('beforeend', icon(item.dataset.end!))
}
