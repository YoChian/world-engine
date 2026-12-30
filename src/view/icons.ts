const paths: Record<string, string> = {
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.4 9a2.7 2.7 0 1 1 4.3 2.3Q12 12.3 12 14m0 3h.01"/>',
  download: '<path d="M4 15v5h16v-5m-8-12v12m-5-5 5 5 5-5"/>',
  mountain: '<path d="m2 20 8-16 6 11 3-6 4 11ZM7 10l3 2 2.6-2"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><path stroke-width="3" d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>',
  reset: '<path d="M3 4v6h6M3 10a9 9 0 1 1 1 7"/>',
  refresh: '<path d="M3 4v6h6M3 10a9 9 0 0 1 16-4m2 14v-6h-6m6 0a9 9 0 0 1-16 4"/>',
  sliders:
    '<path d="M3 6h4m5 0h9M3 12h10m5 0h3M3 18h2m5 0h11"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
  relief: '<path d="m2 18 6-11 4 7 4-10 6 14Zm11-7 3 2 3-2"/>',
  rain: '<path d="M6 14a4 4 0 1 1 .2-8A6 6 0 0 1 17 8a3.5 3.5 0 1 1 1 7M9 13l-2 5m6-4-3 7m6-4-1 3"/>',
  rock: '<path d="m2 8 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5"/>',
  water: '<path d="M12 2S5 11 5 15a7 7 0 0 0 14 0c0-4-7-13-7-13Z M8 15q0 3 3 3"/>',
  erosion: '<path d="M2 5h5l6 8 9 1M2 11h4l6 7 10 2m-20-3h2l4 4m10-18v7m-3-3 3 3 3-3"/>',
  deposit: '<path d="M2 7q5-4 10 0t10 0M2 12q5-4 10 0t10 0M2 17q5-4 10 0t10 0"/>',
  river: '<path d="M6 3c-8 9 18 8 5 18M16 3c-9 9 12 8 3 18M4 11l5 3M16 9l5-3"/>',
  tri: '<path d="M3 5 17 2l5 15-10 5-9-5Zm0 0 9 17 5-20M3 5l19 12H3"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  focus: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5"/><circle cx="12" cy="12" r="3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  first: '<path d="M5 5v14m13-13L9 12l9 6Z" fill="currentColor"/>',
  next: '<path d="M19 5v14M6 6l9 6-9 6Z" fill="currentColor"/>',
  play: '<path fill="currentColor" d="m7 4 13 8-13 8Z"/>',
  pause: '<path stroke-width="4" d="M8 5v14M16 5v14"/>',
}
export function icon(id: string) {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    paths[id] +
    '</svg>'
  )
}
