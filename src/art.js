// Clean inline SVG icon & 2D toy art engine for SoulCode v2.0.
// Zero external URL or XML namespace literals anywhere (100% RedNote scanner & HTML5 safe).

const paths = {
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'm6 6 12 12M6 18 18 6',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  search: 'm21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  play: 'm8 5 11 7-11 7Z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6Z',
  box: 'm12 3 9 5v9l-9 5-9-5V8Zm0 10v9M3 8l9 5 9-5M7.5 5.5l9 5',
  cube: 'm12 3 9 5v9l-9 5-9-5V8Zm0 10v9M3 8l9 5 9-5',
  voxel: 'm12 2 8 4.5v9L12 20l-8-4.5v-9ZM12 11v9M4 6.5 12 11l8-4.5M8 4.25l8 4.5',
  diamond: 'm12 3 8 9-8 9-8-9ZM4 12h16M12 3l-3 9 3 9 3-9Z',
  bolt: 'm13 2-9 12h7l-1 8 10-12h-7Z',
  image: 'M4 4h16v16H4ZM4 17l6-6 4 4 3-3 3 3M16 8h.01',
  music: 'M9 18V5l11-2v13M9 7l11-2M9 18a3 3 0 1 1-3-3h3M20 16a3 3 0 1 1-3-3h3',
  note: 'M9 18V5l10-2v12M9 18a3 3 0 1 1-3-3h3M19 15a3 3 0 1 1-3-3h3',
  drum: 'M4 8c0-2.2 3.6-4 8-4s8 1.8 8 4-3.6 4-8 4-8-1.8-8-4Zm0 0v8c0 2.2 3.6 4 8 4s8-1.8 8-4V8M9 3l3 4 3-4',
  layers: 'm12 3 10 6-10 6L2 9Zm-10 11 10 6 10-6M2 19l10 6 10-6',
  slice: 'M3 12h18M6 7h12M6 17h12M12 3v3m0 12v3',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6',
  download: 'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5',
  undo: 'M3 10h11a6 6 0 1 1 0 12M3 10l6-6M3 10l6 6',
  redo: 'M21 10H10a6 6 0 1 0 0 12M21 10l-6-6M21 10l-6 6',
  expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  grid: 'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',
  mouse: 'm4 3 7 18 2-8 8-2Z',
  hand: 'M8 11V5a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v9a7 7 0 0 1-13 4l-4-6a2 2 0 0 1 3-2l2 2',
  move: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4',
  rotate: 'M20 7A9 9 0 1 0 21 15M20 2v5h-5',
  copy: 'M8 8h13v13H8ZM16 8V3H3v13h5',
  trash: 'M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3M10 10v7m4-7v7',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  onion: 'M8 12a5 5 0 1 0 10 0 5 5 0 0 0-10 0ZM3 12a5 5 0 0 1 7-4.6M3 12a5 5 0 0 0 7 4.6',
  mirror: 'M12 3v18M4 7l5 5-5 5V7Zm16 0-5 5 5 5V7Z',
  flipH: 'M12 4v16M4 8l5 4-5 4V8Zm16 0-5 4 5 4V8Z',
  flipV: 'M4 12h16M8 4l4 5 4-5H8Zm0 16 4-5 4 5H8Z',
  eyedropper: 'm14 6 4 4M5 19l4-1 9-9-3-3-9 9-1 4Zm11-15 4 4-2 2-4-4 2-2Z',
  film: 'M3 5h18v14H3ZM7 5v14M17 5v14M3 9h4m10 0h4M3 15h4m10 0h4',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  help: 'M9 9a3 3 0 1 1 4 3v2m-1 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  check: 'm5 12 4 4 10-10',
  folder: 'M3 5h6l2 3h10v12H3Z',
  cloud: 'M7 18a5 5 0 1 1 1-10 6 6 0 0 1 11 3 3.5 3.5 0 0 1-1 7Z',
  heart: 'M12 21 3 12a5 5 0 0 1 9-6 5 5 0 0 1 9 6Z',
  sparkles: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3ZM3 3v4M1 5h4m15 14v4m-2-2h4',
  wand: 'm4 20 11-11m0 0 3-3 2 2-3 3-2-2ZM15 4v2m5 3h-2M9 5l1 1m9 9 1 1',
  gamepad: 'M7 7h10l4 11c1 3-3 4-5 0l-1-1H9l-1 1c-2 4-6 3-5 0ZM7 10v6m-3-3h6m6-2h.01m2 3h.01',
  jump: 'M5 19c0-11 14-11 14 0M5 19v-5m0 5h5M12 3v4',
  follow: 'M4 18a3 3 0 1 1 6 0M7 15V4m-3 3 3-3 3 3M14 6h5v13m-3-3 3 3 3-3',
  route: 'M5 5a2 2 0 1 1 0 .01M5 7v10a3 3 0 0 0 6 0V7a4 4 0 0 1 8 0v10m-3-3 3 3 3-3',
  shuffle: 'M3 5h3c6 0 6 14 12 14h3m-4-4 4 4-4 4M3 19h3c6 0 6-14 12-14h3m-4-4 4 4-4 4',
  waves: 'M2 8c4-8 6 8 10 0s6 8 10 0M2 16c4-8 6 8 10 0s6 8 10 0',
  flag: 'M5 22V3h14l-3 5 3 5H5',
  door: 'M5 21V3h14v18M3 21h18M14 12h.01',
  message: 'M3 3h18v14H8l-5 4ZM7 8h10M7 12h6',
  rocket: 'm14 3 7-1-1 7-9 9-5-5ZM6 13H2l5-7h4m0 12v4l7-5v-4M4 17l-2 5 5-2',
  book: 'M12 5C8 2 4 3 2 4v16c4-2 7-1 10 1 3-2 6-3 10-1V4c-2-1-6-2-10 1Zm0 0v16',
  volume: 'M3 9h4l5-5v16l-5-5H3ZM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3Zm13 0 6 6m0-6-6 6',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
  screen: 'M3 3h18v14H3ZM8 21h8m-4-4v4',
  save: 'M4 3h13l4 4v14H3V3Zm3 0v6h9V3M7 21v-8h10v8',
  star: 'm12 2 3 7 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z',
  world: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-6 7-6 13 0 20 6-7 6-13 0-20',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-6 7-6 13 0 20 6-7 6-13 0-20',
  edit: 'm4 16 12-12 4 4L8 20H4Zm9-9 4 4',
  sword: 'm14.5 17.5-11-11V3h3.5l11 11m-5 5 6-6M16 16l4 4m-1 1 2-2',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
  key: 'M15 7a4 4 0 1 1-2.8 6.8L7 19H4v-3l5.2-5.2A4 4 0 0 1 15 7Zm1-1h.01',
  chest: 'M3 9h18v10H3ZM3 9l2-4h14l2 4M10 12h4v3h-4Z',
  coin: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12v8m-2-6h3a1.5 1.5 0 0 1 0 3h-2a1.5 1.5 0 0 0 0 3h3',
  fruit: 'M12 7c-4.5 0-7 3.2-7 7.2C5 18.5 8.2 21 12 21s7-2.5 7-6.8C19 10.2 16.5 7 12 7Zm0 0c0-2.5 1.5-4 4-4M10 4c1.2.6 2 1.7 2 3',
  crown: 'm3 18 2-11 4.5 4L12 5l2.5 6L19 7l2 11H3Z',
  share: 'M4 12v7h16v-7M12 15V3m-4 4 4-4 4 4',
  wheel: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0-12v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6',
  cards: 'M4 5h13v10H4Zm3 4h13v10H7Z',
  home: 'm3 11 9-8 9 8v9H3v-9Zm6 9v-6h6v6',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0V4Zm-3 1h3v3a3 3 0 0 1-3-3Zm13 0h3a3 3 0 0 1-3 3V5Zm-5 9v4m-4 2h8',
  planet: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM3 15c2.5 2 15.5-4 18-6',
  mountain: 'm3 19 6.5-11 4.5 7 3-4.5L21 19H3Z',
  gamepad2: 'M6 8h12a4 4 0 0 1 3.8 5.2l-1.3 4.2a2.5 2.5 0 0 1-4.3.8L14.5 16h-5l-1.7 2.2a2.5 2.5 0 0 1-4.3-.8L2.2 13.2A4 4 0 0 1 6 8Zm2 4h3m-1.5-1.5v3m6.5-2h.01M17 13h.01',
  eye2: 'M3 7V5a2 2 0 0 1 2-2h2m10 0h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M5 12s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5Zm9 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  infinity: 'M18.2 8c5.1 0 5.1 8 0 8-5.1 0-7.1-8-12.7-8-4.6 0-4.6 8 0 8 5.6 0 7.6-8 12.7-8Z',
};

export const ICON_PATHS = paths;

export function icon(name, cls = '') {
  const safeCls = cls ? ' ' + cls : '';
  return `<svg class="icon${safeCls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.box}"/></svg>`;
}

export function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// Returns array of vector shape primitives in 80x80 viewBox for all 44 KINDS
function kindShapes(kind, color = '#5cdeed') {
  if (kind === 'explorer') {
    return [
      { t: 'ellipse', cx: 40, cy: 70, rx: 19, ry: 5, fill: '#000000', op: 0.2 },
      // Cozy backpack peeking behind shoulders
      { t: 'rect', x: 20, y: 42, w: 40, h: 18, rx: 6, fill: '#8c6239' },
      // Boots & legs
      { t: 'rect', x: 29, y: 60, w: 8, h: 10, rx: 3, fill: '#4e3729' },
      { t: 'rect', x: 43, y: 60, w: 8, h: 10, rx: 3, fill: '#4e3729' },
      // Planetfolk traveler tunic + belt
      { t: 'path', d: 'M25 42h30l4 20H21Z', fill: color },
      { t: 'rect', x: 24, y: 51, w: 32, h: 4, rx: 1.5, fill: '#5b3f2b' },
      { t: 'rect', x: 37, y: 50, w: 6, h: 6, rx: 1.5, fill: '#ffd166' },
      // Sleeved arms
      { t: 'path', d: 'M24 46l-6 11m38-11 6 11', stroke: color, sw: 7, cap: 'round' },
      // Coral scarf + tail
      { t: 'rect', x: 25, y: 39, w: 30, h: 7, rx: 3.5, fill: '#ff5a4f' },
      { t: 'path', d: 'M46 44q10 3 13 11l-7 3q-4-6-8-10Z', fill: '#ff5a4f' },
      // Planetfolk chibi head, side-swept hair & bright eyes (no saucer hat)
      { t: 'circle', cx: 40, cy: 29, r: 14, fill: '#5e3c2c' },
      { t: 'circle', cx: 40, cy: 31, r: 12, fill: '#ffe1be' },
      { t: 'path', d: 'M27 28c1-10 9-15 15-15c7 0 12 6 11 14c-4-5-8-6-13-4c-4 2-8 2-13 5Z', fill: '#6e4734' },
      { t: 'circle', cx: 35, cy: 31, r: 2.3, fill: '#222b38' },
      { t: 'circle', cx: 45, cy: 31, r: 2.3, fill: '#222b38' },
      { t: 'circle', cx: 35.8, cy: 30, r: 0.9, fill: '#ffffff' },
      { t: 'circle', cx: 45.8, cy: 30, r: 0.9, fill: '#ffffff' },
      { t: 'circle', cx: 30.5, cy: 34.5, r: 2.2, fill: '#ff96a6', op: 0.7 },
      { t: 'circle', cx: 49.5, cy: 34.5, r: 2.2, fill: '#ff96a6', op: 0.7 },
      { t: 'path', d: 'M37.5 36.5q2.5 2.5 5 0', stroke: '#8b4f3a', sw: 1.8, cap: 'round' },
    ];
  }
  if (kind === 'hero') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 19, ry: 5, fill: '#000000', op: 0.22 },
      // MASQUE Chibi Satyr: hooves/legs + fur pants
      { t: 'rect', x: 28, y: 57, w: 9, h: 12, rx: 3, fill: '#4c3a62' },
      { t: 'rect', x: 43, y: 57, w: 9, h: 12, rx: 3, fill: '#4c3a62' },
      // Tunic + gold wrist cuffs
      { t: 'path', d: 'M25 40h30l3 20H22Z', fill: '#453e86' },
      { t: 'path', d: 'M24 44l-6 11m38-11 6 11', stroke: '#5d4a88', sw: 7, cap: 'round' },
      { t: 'circle', cx: 18, cy: 55, r: 3.5, fill: '#ffd166' },
      { t: 'circle', cx: 62, cy: 55, r: 3.5, fill: '#ffd166' },
      // Curled cream horns
      { t: 'path', d: 'M27 20c-8-4-10-12-2-13c4-1 7 3 8 8Z', fill: '#f6ead2' },
      { t: 'path', d: 'M53 20c8-4 10-12 2-13c-4-1-7 3-8 8Z', fill: '#f6ead2' },
      // Magenta hair & warm violet-lavender face with bright amber eyes
      { t: 'circle', cx: 40, cy: 29, r: 14, fill: '#c84b96' },
      { t: 'circle', cx: 40, cy: 31, r: 11.5, fill: '#7e65a8' },
      { t: 'path', d: 'M28 26c3-7 9-10 14-10c6 0 10 4 11 11c-4-4-9-4-14-2c-4 1-7 1-11 1Z', fill: '#d6529e' },
      { t: 'circle', cx: 35, cy: 32, r: 2.5, fill: '#ffb84d' },
      { t: 'circle', cx: 45, cy: 32, r: 2.5, fill: '#ffb84d' },
      { t: 'circle', cx: 35, cy: 32, r: 1.1, fill: '#221830' },
      { t: 'circle', cx: 45, cy: 32, r: 1.1, fill: '#221830' },
      { t: 'path', d: 'M37.5 37q2.5 2 5 0', stroke: '#ffd1e3', sw: 1.6, cap: 'round' },
    ];
  }
  if (kind === 'npc') {
    return [
      { t: 'ellipse', cx: 40, cy: 68, rx: 18, ry: 5, fill: '#000000', op: 0.2 },
      { t: 'rect', x: 27, y: 42, w: 26, h: 21, rx: 9, fill: color },
      { t: 'rect', x: 18, y: 16, w: 44, h: 33, rx: 13, fill: color },
      { t: 'rect', x: 24, y: 25, w: 32, h: 15, rx: 7, fill: '#153748' },
      { t: 'rect', x: 30, y: 29, w: 5, h: 7, rx: 2, fill: '#dbffff' },
      { t: 'rect', x: 45, y: 29, w: 5, h: 7, rx: 2, fill: '#dbffff' },
      { t: 'path', d: 'M22 49v7m36-7v7M31 62v5m18-5v5', stroke: color, sw: 8, cap: 'round' },
      { t: 'path', d: 'M40 16V9', stroke: color, sw: 3 },
      { t: 'circle', cx: 40, cy: 8, r: 4, fill: kind === 'npc' ? '#ffe59e' : '#e3fcff' },
    ];
  }
  if (kind === 'puppy') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 20, ry: 5, fill: '#000000', op: 0.2 },
      { t: 'rect', x: 24, y: 40, w: 32, h: 24, rx: 10, fill: color },
      { t: 'path', d: 'M16 20c-5 8-4 18 2 20l6-14ZM64 20c5 8 4 18-2 20l-6-14Z', fill: '#6e4c36' },
      { t: 'rect', x: 20, y: 16, w: 40, h: 30, rx: 14, fill: color },
      { t: 'ellipse', cx: 40, cy: 36, rx: 10, ry: 7, fill: '#fff5e6' },
      { t: 'circle', cx: 31, cy: 29, r: 3.5, fill: '#1f2438' },
      { t: 'circle', cx: 49, cy: 29, r: 3.5, fill: '#1f2438' },
      { t: 'ellipse', cx: 40, cy: 34, rx: 4, ry: 2.8, fill: '#2a1d1d' },
      { t: 'path', d: 'M56 50q10-6 9-14', stroke: color, sw: 6, cap: 'round' },
    ];
  }
  if (kind === 'knight') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 19, ry: 5, fill: '#000000', op: 0.22 },
      { t: 'path', d: 'M34 6c6-4 14 2 14 10H32Z', fill: '#ef5b70' },
      { t: 'rect', x: 25, y: 42, w: 30, h: 23, rx: 7, fill: color },
      { t: 'rect', x: 21, y: 15, w: 38, h: 30, rx: 10, fill: '#c5d4e2' },
      { t: 'rect', x: 26, y: 26, w: 28, h: 8, rx: 3, fill: '#182636' },
      { t: 'path', d: 'M40 15v30', stroke: '#8ea3b8', sw: 3 },
      { t: 'rect', x: 31, y: 29, w: 5, h: 3, rx: 1, fill: '#7ef3ff' },
      { t: 'rect', x: 44, y: 29, w: 5, h: 3, rx: 1, fill: '#7ef3ff' },
    ];
  }
  if (kind === 'tree') {
    return [
      { t: 'ellipse', cx: 40, cy: 70, rx: 24, ry: 5, fill: '#000000', op: 0.2 },
      { t: 'rect', x: 36, y: 53, w: 8, h: 16, rx: 1, fill: '#9c7b5a' },
      { t: 'path', d: 'm40 19 26 38H14Z', fill: color },
      { t: 'path', d: 'm40 7 21 34H19Z', fill: color },
      { t: 'path', d: 'm40 7 21 34H40Zm0 34v16h26Z', fill: '#173c40', op: 0.25 },
    ];
  }
  if (kind === 'bush') {
    return [
      { t: 'ellipse', cx: 40, cy: 66, rx: 28, ry: 5, fill: '#000000', op: 0.18 },
      { t: 'circle', cx: 26, cy: 52, r: 14, fill: color },
      { t: 'circle', cx: 54, cy: 52, r: 14, fill: color },
      { t: 'circle', cx: 40, cy: 42, r: 18, fill: color },
      { t: 'circle', cx: 33, cy: 40, r: 3, fill: '#ff85a1' },
      { t: 'circle', cx: 48, cy: 48, r: 3, fill: '#ffd972' },
    ];
  }
  if (kind === 'crystal') {
    return [
      { t: 'ellipse', cx: 40, cy: 70, rx: 16, ry: 4, fill: color, op: 0.16 },
      { t: 'path', d: 'm40 10 20 22v18L40 68 20 50V32Z', fill: color },
      { t: 'path', d: 'M40 10 31 34l9 34 20-18V32Z', fill: '#c2ffff', op: 0.35 },
      { t: 'path', d: 'm20 32 11 2 9 34-20-18Z', fill: '#126b87', op: 0.4 },
      { t: 'path', d: 'm40 10 7 23-16 1Z', fill: '#eaffff', op: 0.6 },
    ];
  }
  if (kind === 'coin') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 16, ry: 4, fill: '#000000', op: 0.2 },
      { t: 'circle', cx: 40, cy: 40, r: 24, fill: color },
      { t: 'circle', cx: 40, cy: 40, r: 18, fill: '#fff3b0', op: 0.35 },
      { t: 'rect', x: 37, y: 28, w: 6, h: 24, rx: 3, fill: '#fff9d6' },
    ];
  }
  if (kind === 'heart') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 16, ry: 4, fill: '#000000', op: 0.18 },
      { t: 'path', d: 'M40 64 16 40a14 14 0 0 1 24-10 14 14 0 0 1 24 10Z', fill: color },
      { t: 'circle', cx: 28, cy: 31, r: 5, fill: '#ffffff', op: 0.35 },
    ];
  }
  if (kind === 'key') {
    return [
      { t: 'circle', cx: 28, cy: 32, r: 14, fill: 'none', stroke: color, sw: 7 },
      { t: 'path', d: 'M38 38 64 64M54 54l-6 6M61 61l-6 6', stroke: color, sw: 7, cap: 'round' },
      { t: 'circle', cx: 25, cy: 29, r: 3, fill: '#ffffff', op: 0.6 },
    ];
  }
  if (kind === 'door') {
    return [
      { t: 'path', d: 'M18 68V28a22 22 0 0 1 44 0v40Z', fill: '#5b4232', stroke: color, sw: 5 },
      { t: 'path', d: 'M40 10v58', stroke: '#3c291e', sw: 3 },
      { t: 'circle', cx: 49, cy: 44, r: 4, fill: '#ffd86b' },
    ];
  }
  if (kind === 'chest') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 26, ry: 5, fill: '#000000', op: 0.22 },
      { t: 'rect', x: 14, y: 24, w: 52, h: 40, rx: 8, fill: color },
      { t: 'rect', x: 14, y: 38, w: 52, h: 6, rx: 1, fill: '#4e3320' },
      { t: 'rect', x: 35, y: 35, w: 10, h: 13, rx: 3, fill: '#ffe074' },
    ];
  }
  if (kind === 'slime') {
    return [
      { t: 'ellipse', cx: 40, cy: 64, rx: 27, ry: 6, fill: '#000000', op: 0.2 },
      { t: 'path', d: 'M13 53c0-49 54-49 54 0 0 17-12 8-18 12-7 4-10-3-16-1-12 5-20 0-20-11Z', fill: color },
      { t: 'ellipse', cx: 29, cy: 44, rx: 4, ry: 6, fill: '#24243f' },
      { t: 'ellipse', cx: 49, cy: 44, rx: 4, ry: 6, fill: '#24243f' },
      { t: 'path', d: 'M35 54q5 5 10 0', stroke: '#493d65', sw: 2 },
      { t: 'ellipse', cx: 26, cy: 28, rx: 8, ry: 4, fill: '#ffffff', op: 0.3, rot: -30 },
    ];
  }
  if (kind === 'boss') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 28, ry: 6, fill: '#000000', op: 0.28 },
      { t: 'path', d: 'M20 24 12 8l16 10M60 24 68 8 52 18', fill: '#ffd166' },
      { t: 'rect', x: 15, y: 20, w: 50, h: 44, rx: 16, fill: color },
      { t: 'path', d: 'm25 34 10 5-10 4Zm30 0-10 5 10 4Z', fill: '#fff59d' },
      { t: 'path', d: 'M26 52h28l-4-5-5 5-5-5-5 5-5-5Z', fill: '#ffffff' },
    ];
  }
  if (kind === 'bat') {
    return [
      { t: 'path', d: 'M40 34 10 20c2 16 10 24 22 22Zm0 0 30-14c-2 16-10 24-22 22Z', fill: color },
      { t: 'circle', cx: 40, cy: 38, r: 12, fill: color },
      { t: 'path', d: 'm32 28 3-9 5 7 5-7 3 9', fill: color },
      { t: 'circle', cx: 36, cy: 37, r: 2.5, fill: '#ffef8a' },
      { t: 'circle', cx: 44, cy: 37, r: 2.5, fill: '#ffef8a' },
    ];
  }
  if (kind === 'ghost') {
    return [
      { t: 'path', d: 'M20 64V34a20 20 0 0 1 40 0v30l-7-6-6 6-7-6-7 6-6-6Z', fill: color, op: 0.9 },
      { t: 'circle', cx: 33, cy: 35, r: 3.5, fill: '#1b2438' },
      { t: 'circle', cx: 47, cy: 35, r: 3.5, fill: '#1b2438' },
      { t: 'ellipse', cx: 40, cy: 45, rx: 4, ry: 5, fill: '#1b2438' },
    ];
  }
  if (kind === 'turret') {
    return [
      { t: 'rect', x: 20, y: 48, w: 40, h: 18, rx: 5, fill: '#475a6b' },
      { t: 'circle', cx: 40, cy: 38, r: 16, fill: color },
      { t: 'rect', x: 40, y: 32, w: 26, h: 11, rx: 4, fill: '#243746' },
      { t: 'circle', cx: 38, cy: 36, r: 5, fill: '#ff7b89' },
    ];
  }
  if (kind === 'portal') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 28, ry: 6, fill: color, op: 0.2 },
      { t: 'path', d: 'M17 65V33a23 23 0 0 1 46 0v32', fill: '#302b56', stroke: color, sw: 7 },
      { t: 'path', d: 'M26 64V34a14 14 0 0 1 28 0v30', fill: color, op: 0.25 },
      { t: 'path', d: 'm40 28 3 9 9 3-9 3-3 9-3-9-9-3 9-3Z', fill: '#c7c7ff' },
    ];
  }
  if (kind === 'rock') {
    return [
      { t: 'path', d: 'm13 55 8-26 25-8 20 23-7 18-32 4Z', fill: color },
      { t: 'path', d: 'm21 29 17 18 8-26Z', fill: '#ffffff', op: 0.2 },
      { t: 'path', d: 'm38 47 28-3-7 18-32 4Z', fill: '#000000', op: 0.17 },
    ];
  }
  if (kind === 'crate') {
    return [
      { t: 'path', d: 'm15 25 25-12 25 12v34L40 71 15 59Z', fill: color },
      { t: 'path', d: 'm40 37 25-12v34L40 71Z', fill: '#000000', op: 0.2 },
      { t: 'path', d: 'm15 25 25 12 25-12M40 37v34M20 31l15 31m0-24L20 55m25-13 15 13m0-23L45 62', stroke: '#764a33', sw: 3 },
    ];
  }
  if (kind === 'barrel') {
    return [
      { t: 'ellipse', cx: 40, cy: 68, rx: 20, ry: 5, fill: '#000000', op: 0.22 },
      { t: 'rect', x: 20, y: 18, w: 40, h: 48, rx: 14, fill: color },
      { t: 'rect', x: 19, y: 27, w: 42, h: 5, rx: 2, fill: '#4c5b68' },
      { t: 'rect', x: 19, y: 51, w: 42, h: 5, rx: 2, fill: '#4c5b68' },
    ];
  }
  if (kind === 'spring') {
    return [
      { t: 'rect', x: 16, y: 56, w: 48, h: 10, rx: 4, fill: '#485b6e' },
      { t: 'path', d: 'M24 56 56 46 24 36 56 26', stroke: '#cfdbe6', sw: 5, cap: 'round' },
      { t: 'rect', x: 14, y: 18, w: 52, h: 11, rx: 5, fill: color },
    ];
  }
  if (kind === 'spike') {
    return [
      { t: 'path', d: 'm12 64 10-32 10 32Zm18 0 10-40 10 40Zm18 0 10-32 10 32Z', fill: color },
      { t: 'rect', x: 10, y: 62, w: 60, h: 7, rx: 3, fill: '#3d4c5c' },
    ];
  }
  if (kind === 'lever') {
    return [
      { t: 'rect', x: 18, y: 54, w: 44, h: 12, rx: 5, fill: '#4f6272' },
      { t: 'path', d: 'M40 56 56 22', stroke: '#d8e4ef', sw: 6, cap: 'round' },
      { t: 'circle', cx: 56, cy: 20, r: 8, fill: color },
    ];
  }
  if (kind === 'checkpoint') {
    return [
      { t: 'path', d: 'M24 68V14', stroke: '#d9e6f2', sw: 5, cap: 'round' },
      { t: 'path', d: 'm26 16 32 11-32 11Z', fill: color },
      { t: 'ellipse', cx: 24, cy: 68, rx: 12, ry: 4, fill: '#526577' },
    ];
  }
  if (kind === 'sign') {
    return [
      { t: 'rect', x: 36, y: 42, w: 8, h: 26, rx: 2, fill: '#8a6242' },
      { t: 'rect', x: 14, y: 18, w: 52, h: 28, rx: 6, fill: color },
      { t: 'path', d: 'M24 28h32M24 36h22', stroke: '#4e3522', sw: 3, cap: 'round' },
    ];
  }
  if (kind === 'torch') {
    return [
      { t: 'rect', x: 35, y: 38, w: 10, h: 30, rx: 3, fill: '#8b6241' },
      { t: 'path', d: 'M40 10c12 10 12 24 0 28-12-4-12-18 0-28Z', fill: color },
      { t: 'path', d: 'M40 18c6 6 6 14 0 18-6-4-6-12 0-18Z', fill: '#fff3a6' },
    ];
  }
  if (kind === 'fruit') {
    return [
      { t: 'ellipse', cx: 40, cy: 68, rx: 18, ry: 4, fill: '#000000', op: 0.18 },
      { t: 'circle', cx: 40, cy: 44, r: 22, fill: color },
      { t: 'path', d: 'M40 22c0-7 5-11 11-11', stroke: '#6c4b33', sw: 4, cap: 'round' },
      { t: 'ellipse', cx: 31, cy: 20, rx: 8, ry: 4, fill: '#56c271', rot: 25 },
      { t: 'circle', cx: 32, cy: 36, r: 4, fill: '#ffffff', op: 0.35 },
    ];
  }
  if (kind === 'house') {
    return [
      { t: 'rect', x: 18, y: 36, w: 44, h: 32, rx: 4, fill: '#f4e6d2' },
      { t: 'path', d: 'm10 38 30-24 30 24Z', fill: color },
      { t: 'rect', x: 34, y: 48, w: 12, h: 20, rx: 3, fill: '#8b5e3c' },
      { t: 'rect', x: 23, y: 43, w: 8, h: 8, rx: 2, fill: '#8ce3ff' },
    ];
  }
  if (kind === 'platform') {
    return [
      { t: 'rect', x: 10, y: 32, w: 60, h: 16, rx: 6, fill: color },
      { t: 'rect', x: 14, y: 35, w: 52, h: 5, rx: 2, fill: '#ffffff', op: 0.3 },
    ];
  }
  if (kind === 'ball') {
    return [
      { t: 'ellipse', cx: 40, cy: 68, rx: 18, ry: 4, fill: '#000000', op: 0.2 },
      { t: 'circle', cx: 40, cy: 40, r: 23, fill: color },
      { t: 'path', d: 'M18 36q22 14 44 0', stroke: '#ffffff', sw: 4, op: 0.55 },
      { t: 'circle', cx: 31, cy: 29, r: 5, fill: '#ffffff', op: 0.4 },
    ];
  }
  if (kind === 'star') {
    return [
      { t: 'path', d: 'm40 10 8 18 20 3-14 14 3 20-17-9-17 9 3-20-14-14 20-3Z', fill: color },
      { t: 'circle', cx: 35, cy: 36, r: 2.5, fill: '#243042' },
      { t: 'circle', cx: 45, cy: 36, r: 2.5, fill: '#243042' },
    ];
  }
  if (kind === 'sword') {
    return [
      { t: 'path', d: 'm58 14 8 0-2 8-30 30-6-6Z', fill: '#dfeef7' },
      { t: 'path', d: 'm22 40 18 18', stroke: color, sw: 7, cap: 'round' },
      { t: 'path', d: 'm16 64 12-12', stroke: '#7b5336', sw: 6, cap: 'round' },
    ];
  }
  if (kind === 'shield') {
    return [
      { t: 'path', d: 'M40 68C22 58 16 44 16 22l24-9 24 9c0 22-6 36-24 46Z', fill: color, stroke: '#dce8f2', sw: 4 },
      { t: 'path', d: 'M40 16v48M22 34h36', stroke: '#ffffff', sw: 3, op: 0.45 },
    ];
  }
  if (kind === 'car') {
    return [
      { t: 'rect', x: 14, y: 30, w: 10, h: 17, rx: 4, fill: '#172333' },
      { t: 'rect', x: 56, y: 30, w: 10, h: 17, rx: 4, fill: '#172333' },
      { t: 'rect', x: 14, y: 53, w: 10, h: 17, rx: 4, fill: '#172333' },
      { t: 'rect', x: 56, y: 53, w: 10, h: 17, rx: 4, fill: '#172333' },
      { t: 'rect', x: 23, y: 12, w: 34, h: 59, rx: 12, fill: color },
      { t: 'path', d: 'M28 30h24l-3 18H31Z', fill: '#b1f0ff' },
      { t: 'path', d: 'M27 60h26M31 19h4m11 0h4', stroke: '#fff0c6', sw: 5, cap: 'round' },
    ];
  }
  if (kind === 'ship') {
    return [
      { t: 'path', d: 'm40 8 8 25 20 27-20-4-8 11-8-11-20 4 20-27Z', fill: color },
      { t: 'path', d: 'm40 8 8 25-8 18-8-18Z', fill: '#d4f7ff' },
      { t: 'path', d: 'm33 61 7 15 7-15', fill: '#ffc27b' },
      { t: 'path', d: 'm19 52 10-11m32 11L51 41', stroke: '#476cbd', sw: 4 },
    ];
  }
  if (kind === 'flower') {
    const petals = [0, 60, 120, 180, 240, 300].map((a) => ({
      t: 'ellipse', cx: 40, cy: 23, rx: 8, ry: 12, fill: color, rot: a, ox: 40, oy: 35,
    }));
    return [
      { t: 'path', d: 'M40 38v30m0-10q-17 2-18-10 14-2 18 10m0-7q17-1 18-12-14 0-18 12', fill: '#4dad86', stroke: '#4dad86', sw: 3 },
      ...petals,
      { t: 'circle', cx: 40, cy: 35, r: 8, fill: '#ffe3a1' },
    ];
  }
  if (kind === 'button') {
    return [
      { t: 'rect', x: 9, y: 25, w: 62, h: 34, rx: 10, fill: color },
      { t: 'path', d: 'm35 35 12 7-12 7Z', fill: '#173440' },
    ];
  }
  if (kind === 'model' || kind === 'voxel') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 22, ry: 5, fill: '#000000', op: 0.22 },
      { t: 'path', d: 'm40 12 24 13v26L40 64 16 51V25Z', fill: color },
      { t: 'path', d: 'm40 12 24 13-24 13-24-13Z', fill: '#e8ffff', op: 0.42 },
      { t: 'path', d: 'm40 38 24-13v26L40 64Z', fill: '#103645', op: 0.28 },
      ...(kind === 'voxel'
        ? [{ t: 'rect', x: 33, y: 18, w: 14, h: 10, rx: 2, fill: '#ffffff', op: 0.55 }]
        : [{ t: 'circle', cx: 40, cy: 25, r: 5, fill: '#ffffff', op: 0.55 }]),
    ];
  }
  if (kind === 'creature') {
    return [
      { t: 'ellipse', cx: 40, cy: 69, rx: 21, ry: 5, fill: '#000000', op: 0.22 },
      { t: 'circle', cx: 24, cy: 23, r: 9, fill: color },
      { t: 'circle', cx: 56, cy: 23, r: 9, fill: color },
      { t: 'circle', cx: 40, cy: 44, r: 22, fill: color },
      { t: 'circle', cx: 33, cy: 42, r: 3.5, fill: '#172836' },
      { t: 'circle', cx: 47, cy: 42, r: 3.5, fill: '#172836' },
      { t: 'circle', cx: 27, cy: 48, r: 3, fill: '#ff8da8', op: 0.65 },
      { t: 'circle', cx: 53, cy: 48, r: 3, fill: '#ff8da8', op: 0.65 },
    ];
  }
  if (kind === 'image') {
    return [
      { t: 'rect', x: 14, y: 14, w: 52, h: 52, rx: 10, fill: '#1d3444', stroke: color, sw: 4 },
      { t: 'circle', cx: 30, cy: 30, r: 6, fill: '#ffd978' },
      { t: 'path', d: 'm18 58 14-16 10 10 8-8 12 14Z', fill: color },
    ];
  }
  // sparkles & fallback
  return [
    { t: 'path', d: 'm40 8 8 23 24 9-24 8-8 24-8-24-24-8 24-9Z', fill: color },
    { t: 'circle', cx: 62, cy: 16, r: 4, fill: '#ffffff' },
    { t: 'circle', cx: 15, cy: 62, r: 3, fill: color },
  ];
}

function shapeToSvg(s) {
  const op = s.op !== undefined ? ` opacity="${s.op}"` : '';
  const fill = ` fill="${s.fill || 'none'}"`;
  const stroke = s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.sw || 2}"${s.cap ? ` stroke-linecap="${s.cap}"` : ''}` : '';
  if (s.t === 'ellipse') {
    const ox = s.ox !== undefined && s.ox !== null ? s.ox : s.cx;
    const oy = s.oy !== undefined && s.oy !== null ? s.oy : s.cy;
    const tr = s.rot ? ` transform="rotate(${s.rot} ${ox} ${oy})"` : '';
    return `<ellipse cx="${s.cx}" cy="${s.cy}" rx="${s.rx}" ry="${s.ry}"${fill}${stroke}${op}${tr}/>`;
  }
  if (s.t === 'rect') {
    const rx = s.rx ? ` rx="${s.rx}"` : '';
    return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}"${rx}${fill}${stroke}${op}/>`;
  }
  if (s.t === 'circle') {
    return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}"${fill}${stroke}${op}/>`;
  }
  return `<path d="${s.d}"${fill}${stroke}${op}/>`;
}

export function art(kind, color = '#5cdeed') {
  const safeColor = /^#[0-9a-f]{3,6}$/i.test(String(color || '')) ? color : '#5cdeed';
  const body = kindShapes(kind, safeColor).map(shapeToSvg).join('');
  return `<svg viewBox="0 0 80 80" class="asset-art" aria-hidden="true">${body}</svg>`;
}

function roundedRectPath(ctx, x, y, w, h, r = 0) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

const _artCanvasCache = new Map();

export function artCanvas(kind, color = '#5cdeed', size = 80) {
  const safeColor = /^#[0-9a-f]{3,6}$/i.test(String(color || '')) ? color : '#5cdeed';
  const pxSize = Math.max(16, Math.min(512, Math.round(size || 80)));
  const cacheKey = `${kind}:${safeColor}:${pxSize}`;
  if (_artCanvasCache.has(cacheKey)) return _artCanvasCache.get(cacheKey);

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return { width: pxSize, height: pxSize, kind, color: safeColor };
  }

  const canvas = document.createElement('canvas');
  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const scale = pxSize / 80;
  ctx.save();
  ctx.scale(scale, scale);

  const shapes = kindShapes(kind, safeColor);
  const hasPath2D = typeof Path2D !== 'undefined';

  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    ctx.save();
    ctx.globalAlpha = s.op !== undefined ? s.op : 1;
    if (s.rot) {
      const ox = s.ox !== undefined ? s.ox : (s.cx || 40);
      const oy = s.oy !== undefined ? s.oy : (s.cy || 40);
      ctx.translate(ox, oy);
      ctx.rotate((s.rot * Math.PI) / 180);
      ctx.translate(-ox, -oy);
    }

    if (s.t === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(s.cx, s.cy, s.rx, s.ry, 0, 0, Math.PI * 2);
      if (s.fill && s.fill !== 'none') {
        ctx.fillStyle = s.fill;
        ctx.fill();
      }
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.sw || 2;
        ctx.stroke();
      }
    } else if (s.t === 'circle') {
      ctx.beginPath();
      ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
      if (s.fill && s.fill !== 'none') {
        ctx.fillStyle = s.fill;
        ctx.fill();
      }
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.sw || 2;
        ctx.stroke();
      }
    } else if (s.t === 'rect') {
      roundedRectPath(ctx, s.x, s.y, s.w, s.h, s.rx || 0);
      if (s.fill && s.fill !== 'none') {
        ctx.fillStyle = s.fill;
        ctx.fill();
      }
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.sw || 2;
        ctx.stroke();
      }
    } else if (s.t === 'path' && hasPath2D) {
      const p2d = new Path2D(s.d);
      if (s.fill && s.fill !== 'none') {
        ctx.fillStyle = s.fill;
        ctx.fill(p2d);
      }
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.sw || 2;
        ctx.lineCap = s.cap || 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(p2d);
      }
    }
    ctx.restore();
  }

  ctx.restore();
  if (_artCanvasCache.size >= 256) {
    const oldest = _artCanvasCache.keys().next().value;
    _artCanvasCache.delete(oldest);
  }
  _artCanvasCache.set(cacheKey, canvas);
  return canvas;
}
