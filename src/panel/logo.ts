// The Task Launcher logo in brushed metal, beside the project in the header. The metal's
// colours are the `--metal-*` variables, so it reads on both themes. One per page: its fills go by id.

const BODY = 'M22.2 1.8C14.5 1.6 9.2 6 7.5 13.2L10.8 16.5C18 14.8 22.4 9.5 22.2 1.8Z'
const FINS =
  'M10.2 7.5L6.6 7.6C5.4 7.7 4.7 8.1 4.1 9.1L2.5 11.8C2.2 12.5 2.5 13 3.2 13L7.5 13.2L11 10.5Z' +
  'M16.5 13.8L16.4 17.4C16.3 18.6 15.9 19.3 14.9 19.9L12.2 21.5C11.5 21.8 11 21.5 11 20.8L10.8 16.5L13.5 13Z'
const FLAME = 'M1.4 22.6C1 18.95 2.45 16.1 5.2 16.1C6.85 16.1 7.9 17.15 7.9 18.85C7.9 21.55 5.05 23 1.4 22.6Z'

// The grain: hairlines of uneven place, width and strength, along the rocket. Above zero is a light one.
const GRAIN = [[0.1, 0.16, 0.5], [0.42, 0.12, -0.42], [0.7, 0.22, 0.28], [1.05, 0.14, -0.5], [1.3, 0.1, 0.6], [1.62, 0.2, -0.26], [1.95, 0.12, 0.46], [2.2, 0.16, -0.46], [2.55, 0.14, 0.34], [2.8, 0.1, -0.3]] as const

const stops = (...list: (readonly [number, string])[]): string => list.map(([at, name]) => `<stop offset="${at}" style="stop-color:var(--metal-${name})"/>`).join('')
/** A gradient across the rocket, so the light falls in bands along it as on a turned cylinder. */
const across = (id: string, inner: string): string => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="7.5" y1="4.5" x2="18.5" y2="15.5">${inner}</linearGradient>`
/** One piece: its metal, the grain over it, then its edge, so no grain crosses an edge. */
const piece = (fill: string, d: string): string =>
  `<path fill="url(#metal-${fill})" d="${d}"/><path class="grain" fill="url(#metal-grain)" d="${d}"/><path fill="none" stroke="url(#metal-edge)" stroke-width=".5" stroke-linejoin="round" d="${d}"/>`

export const appLogo = (): string => `<svg class="app-logo" width="32" height="32" viewBox="0 0 24 24" aria-hidden="true"><defs>
  ${across('metal-body', stops([0, 'mid'], [0.2, 'light'], [0.34, 'shine'], [0.5, 'mid'], [0.68, 'dark'], [0.84, 'light'], [1, 'mid']))}
  ${across('metal-fins', stops([0, 'light'], [0.3, 'dark'], [0.7, 'deep'], [0.88, 'mid'], [1, 'dark']))}
  ${across('metal-edge', stops([0, 'shine'], [0.45, 'dark'], [1, 'deep']))}
  <linearGradient id="metal-flame" x1="0" y1="0" x2="1" y2="1">${stops([0, 'light'], [0.4, 'shine'], [0.65, 'dark'], [1, 'mid'])}</linearGradient>
  <pattern id="metal-grain" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45) scale(.62)">${GRAIN.map(([x, width, strength]) => `<rect x="${x}" width="${width}" height="3" fill="${strength > 0 ? '#fff' : '#000'}" opacity="${Math.abs(strength)}"/>`).join('')}</pattern>
</defs>
${piece('fins', FINS)}${piece('flame', FLAME)}${piece('body', BODY)}
<circle class="window" cx="14.7" cy="9.3" r="2.3" stroke="url(#metal-edge)" stroke-width=".7"/></svg>`
