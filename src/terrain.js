// Terrain stays data-only. Rendering batches cells; collision visits nearby columns.
import { SHAPES as SHAPE_DEFS, TILESETS_V2, PHYSICS, LIMITS, WORLD_SHAPES } from './contracts.js';
import { CHUNK_SIZE, ChunkStore, PlanetField, dirToFaceUV, baseBiomeAt, isValidPackedInt16, isValidPackedUint8 } from './world-geo.js';

const V1_TILES = {
  grass: { name: 'Meadow', color: '#378e68', light: '#67b87d', dark: '#267655' },
  brick: { name: 'Brick', color: '#b26d59', light: '#de9e7e', dark: '#704b4b' },
  stone: { name: 'Stone', color: '#718997', light: '#a0b4bf', dark: '#536875' },
  sand: { name: 'Sand', color: '#c5a475', light: '#e3c795', dark: '#ac8c5f' },
  wood: { name: 'Wood', color: '#98724f', light: '#c49c6a', dark: '#6b4c36' },
  ice: { name: 'Ice', color: '#79b7cc', light: '#c3edf3', dark: '#4f8fae' },
  metal: { name: 'Neon', color: '#263e50', light: '#61dff3', dark: '#1a2d3e' },
};
const V2_TILES = {
  water: { name: 'Water', color: '#2f7fc1', light: '#7cc7f2', dark: '#1d5a8f' },
  lava: { name: 'Lava', color: '#e2552b', light: '#ffb347', dark: '#9c2a17' },
  bounce: { name: 'Bounce', color: '#e86bb4', light: '#ffb1dc', dark: '#a4417c' },
  breakable: { name: 'Crumble', color: '#a88a6a', light: '#d1b591', dark: '#6f5a44' },
  conveyor: { name: 'Conveyor', color: '#3b4652', light: '#f3c74e', dark: '#232b33' },
};
const ZH = {
  grass: '草地', brick: '砖块', stone: '石头', sand: '沙子', wood: '木头', ice: '冰面', metal: '霓虹',
  water: '水', lava: '岩浆', bounce: '弹跳', breakable: '易碎', conveyor: '传送带',
};
export const TILESETS = {};
for (const id of Object.keys(V1_TILES).concat(Object.keys(V2_TILES))) {
  const base = V1_TILES[id] || V2_TILES[id];
  TILESETS[id] = Object.assign({}, base, TILESETS_V2[id] || {}, { title: { en: base.name, 'zh-CN': ZH[id] } });
}
const SHAPE_NAMES = {
  cube: ['Block', '方块'], slab: ['Platform', '平台'], pillar: ['Pillar', '柱子'],
  ramp: ['Ramp', '斜坡'], stairs: ['Stairs', '台阶'], fence: ['Fence', '栅栏'], arch: ['Arch', '拱门'],
};
export const SHAPES = {};
for (const id of Object.keys(SHAPE_DEFS)) {
  const d = SHAPE_DEFS[id];
  SHAPES[id] = Object.assign({}, d, {
    name: SHAPE_NAMES[id][0],
    title: { en: SHAPE_NAMES[id][0], 'zh-CN': SHAPE_NAMES[id][1] },
    height: d.height,
  });
}
export const STAIR_STEPS = 4; // stairs rise in 4 steps of .25 so every step is below PHYSICS.stepUp
export const FLUID_TILES = ['water'];
export const MAX_BLOCKS = LIMITS.blocks;
// Directional blocks: ramps/stairs/fences/arches by shape, conveyors by tile.
export const rotatable = (shape, tile) => !!((SHAPES[shape] && SHAPES[shape].rot) || tile === 'conveyor');
const MAX_Y = LIMITS.mapHeight - 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const number = (v, d, a, b) => Number.isFinite(Number(v)) ? clamp(Number(v), a, b) : d;

const CHUNK_KEY_RE = /^-?\d+,-?\d+$/;
const PACKED_B64_RE = /^[A-Za-z0-9_-]{1,32768}$/;

export const defaultMap = theme => ({
  width: 18,
  depth: 12,
  base: true,
  tileset: theme === 'sand' ? 'sand'
    : theme === 'space' || theme === 'race' ? 'metal'
      : theme === 'night' || theme === 'dungeon' ? 'stone'
        : theme === 'snow' ? 'ice'
          : 'grass',
  tiles: [],
  blocks: [],
  decorated: true,
});

function normalizeHills(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    amp: Math.round(number(raw.amp, 2.2, 0, 16) * 100) / 100,
    freq: Math.round(number(raw.freq, 0.045, 0.005, 0.3) * 10000) / 10000,
    octaves: Math.round(number(raw.octaves, 3, 1, 6)),
    flatRadius: Math.round(number(raw.flatRadius, 6, 0, 32) * 100) / 100,
  };
}

function normalizeChunks(raw, minCx, maxCx, minCz, maxCz) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let count = 0;
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length && count < LIMITS.maxDeltaChunks; i++) {
    const k = keys[i];
    if (!CHUNK_KEY_RE.test(k)) continue;
    const parts = k.split(',');
    const cx = parseInt(parts[0], 10);
    const cz = parseInt(parts[1], 10);
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) continue;
    const ncx = cx === 0 ? 0 : cx;
    const ncz = cz === 0 ? 0 : cz;
    if (ncx < minCx || ncx > maxCx || ncz < minCz || ncz > maxCz) continue;
    const ck = ncx + ',' + ncz;
    if (Object.prototype.hasOwnProperty.call(out, ck)) continue;
    const c = raw[k];
    if (!c || typeof c !== 'object') continue;
    const entry = {};
    const chunkLen = CHUNK_SIZE * CHUNK_SIZE;
    if (typeof c.h === 'string' && PACKED_B64_RE.test(c.h) && c.h.length <= 2048 && isValidPackedInt16(c.h, chunkLen)) entry.h = c.h;
    if (typeof c.t === 'string' && PACKED_B64_RE.test(c.t) && c.t.length <= 2048 && isValidPackedUint8(c.t, chunkLen)) entry.t = c.t;
    if (entry.h || entry.t) {
      out[ck] = entry;
      count++;
    }
  }
  return count > 0 ? out : null;
}

function normalizePlanet(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const out = {
    radius: Math.round(number(d.radius, LIMITS.planetDefaultRadius, LIMITS.planetMinRadius, LIMITS.planetMaxRadius) * 100) / 100,
    res: Math.round(number(d.res, 24, 8, LIMITS.planetMaxRes)),
  };
  const sea = number(d.seaLevel, 0, -8, 8);
  if (sea !== 0) out.seaLevel = Math.round(sea * 100) / 100;
  const vCount = 6 * (out.res + 1) * (out.res + 1);
  const cCount = 6 * out.res * out.res;
  if (typeof d.h === 'string' && PACKED_B64_RE.test(d.h) && isValidPackedInt16(d.h, vCount)) out.h = d.h;
  if (typeof d.t === 'string' && PACKED_B64_RE.test(d.t) && isValidPackedUint8(d.t, cCount)) out.t = d.t;
  return out;
}

export function normalizeMap(value, theme = 'forest') {
  const m = Object.assign({}, defaultMap(theme), value || {});
  const worldShape = WORLD_SHAPES.indexOf(m.worldShape) >= 0 ? m.worldShape : 'flat';
  const maxDim = worldShape === 'flat' ? LIMITS.mapMax : LIMITS.mapLargeMax;
  m.width = Math.round(number(m.width, 18, LIMITS.mapMinWidth, maxDim) / 2) * 2;
  m.depth = Math.round(number(m.depth, 12, LIMITS.mapMinDepth, maxDim) / 2) * 2;
  m.base = m.base !== false;
  m.decorated = m.decorated !== false;
  m.tileset = TILESETS[m.tileset] ? m.tileset : 'grass';

  const isInf = worldShape === 'infinite';
  const isPlanet = worldShape === 'planet';
  const isLarge = worldShape === 'large';
  const minX = isInf ? -LIMITS.infiniteExtent : isPlanet ? -64 : -m.width / 2;
  const maxX = isInf ? LIMITS.infiniteExtent - 1 : isPlanet ? 64 : m.width / 2 - 1;
  const minZ = isInf ? -LIMITS.infiniteExtent : isPlanet ? -64 : -m.depth / 2;
  const maxZ = isInf ? LIMITS.infiniteExtent - 1 : isPlanet ? 64 : m.depth / 2 - 1;
  const minCx = Math.floor(minX / CHUNK_SIZE);
  const maxCx = Math.floor((isInf ? maxX : m.width / 2) / CHUNK_SIZE);
  const minCz = Math.floor(minZ / CHUNK_SIZE);
  const maxCz = Math.floor((isInf ? maxZ : m.depth / 2) / CHUNK_SIZE);
  const normChunks = !isPlanet && value && value.chunks
    ? normalizeChunks(value.chunks, minCx, maxCx, minCz, maxCz)
    : null;
  const hasChunks = !!normChunks;
  const minY = isPlanet ? -64 : isInf ? -16 : (isLarge || hasChunks) ? -8 : 0;
  const maxY = isPlanet ? 64 : isInf ? 48 : isLarge ? 32 : MAX_Y;

  const cells = new Map();
  const blocks = new Map();
  for (const t of (Array.isArray(m.tiles) ? m.tiles : []).slice(0, 4096)) {
    if (!t) continue;
    const x = Math.floor(number(t.x, 0, minX, maxX));
    const z = Math.floor(number(t.z, 0, minZ, maxZ));
    if (TILESETS[t.tile] || t.tile === 'void') {
      const entry = { x, z, tile: t.tile };
      const rot = Math.floor(number(t.rot, 0, 0, 3));
      if (t.tile === 'conveyor' && rot) entry.rot = rot;
      cells.set(x + ',' + z, entry);
    }
  }
  for (const b of (Array.isArray(m.blocks) ? m.blocks : []).slice(0, MAX_BLOCKS)) {
    if (!b) continue;
    const x = isPlanet ? number(b.x, 0, -64, 64) : Math.floor(number(b.x, 0, minX, maxX));
    const z = isPlanet ? number(b.z, 0, -64, 64) : Math.floor(number(b.z, 0, minZ, maxZ));
    const y = isPlanet ? number(b.y, 0, -64, 64) : Math.floor(number(b.y, 0, minY, maxY));
    const shape = SHAPES[b.shape] ? b.shape : 'cube';
    const out = { x, y, z, shape, tile: TILESETS[b.tile] ? b.tile : m.tileset };
    const rot = Math.floor(number(b.rot, 0, 0, 3));
    if (rot && rotatable(shape, out.tile)) out.rot = rot;
    const key = isPlanet
      ? (Math.round(x * 100) + ',' + Math.round(y * 100) + ',' + Math.round(z * 100))
      : (x + ',' + y + ',' + z);
    blocks.set(key, out);
  }

  const out = {
    width: m.width,
    depth: m.depth,
    base: m.base,
    tileset: m.tileset,
    decorated: m.decorated,
    tiles: Array.from(cells.values()),
    blocks: Array.from(blocks.values()),
  };
  if (worldShape !== 'flat') out.worldShape = worldShape;
  const hasSeed = value && value.seed !== undefined && value.seed !== null && value.seed !== '' && Number.isFinite(Number(value.seed));
  if (hasSeed) out.seed = (Number(value.seed) >>> 0);
  else if (worldShape !== 'flat') out.seed = 1337;
  if (value && value.hills) {
    const h = normalizeHills(value.hills);
    if (h) out.hills = h;
  } else if (value && value.hills === false) {
    out.hills = false;
  }
  if (value && value.skirt === false) out.skirt = false;
  if (value && typeof value.groundTextureAssetId === 'string' && /^[a-z0-9_-]{1,60}$/i.test(value.groundTextureAssetId)) {
    out.groundTextureAssetId = value.groundTextureAssetId;
  }
  if (
    value &&
    value.groundTextureScale !== undefined &&
    value.groundTextureScale !== null &&
    value.groundTextureScale !== '' &&
    typeof value.groundTextureScale !== 'boolean' &&
    Number.isFinite(Number(value.groundTextureScale))
  ) {
    const gts = Math.round(clamp(Number(value.groundTextureScale), 0.25, 8) * 1000) / 1000;
    if (gts !== 1) out.groundTextureScale = gts;
  }
  if (value && value.groundStyle === 'plain') {
    out.groundStyle = 'plain';
  }
  if (value && value.planetUnmapScale !== undefined && value.planetUnmapScale !== null && value.planetUnmapScale !== '' && Number.isFinite(Number(value.planetUnmapScale))) {
    out.planetUnmapScale = Math.round(clamp(Number(value.planetUnmapScale), 0.05, 5) * 10000) / 10000;
  }
  if (normChunks) {
    out.chunks = normChunks;
  }
  if (isPlanet) {
    out.planet = normalizePlanet(value && value.planet);
  }
  return out;
}

export function bounds(scene, margin = 0.35) {
  const m = (scene && scene.map) || defaultMap(scene && scene.theme);
  const shape = m.worldShape || 'flat';
  if (shape === 'infinite') {
    const ext = (LIMITS.infiniteExtent || 4096) - margin;
    return { minX: -ext, maxX: ext, minZ: -ext, maxZ: ext };
  }
  if (shape === 'planet') {
    const ext = 64 - margin;
    return { minX: -ext, maxX: ext, minZ: -ext, maxZ: ext };
  }
  return {
    minX: -m.width / 2 + margin,
    maxX: m.width / 2 - margin,
    minZ: -m.depth / 2 + margin,
    maxZ: m.depth / 2 - margin,
  };
}

export function paintCell(map, cell, brush) {
  if (!map || !cell || !brush) return false;
  if (brush.tool !== 'floor' && brush.tool !== 'block' && brush.tool !== 'wall') return false;
  const rx = Number(cell.x);
  const rz = Number(cell.z);
  const ry = cell.y === undefined ? 0 : Number(cell.y);
  if (!Number.isFinite(rx) || !Number.isFinite(rz) || !Number.isFinite(ry)) return false;

  const shapeMode = map.worldShape || 'flat';
  const isInf = shapeMode === 'infinite';
  const isPlanet = shapeMode === 'planet';
  const isLarge = shapeMode === 'large';
  const minY = isPlanet ? -64 : isInf ? -16 : (isLarge || (map.chunks && Object.keys(map.chunks).length > 0)) ? -8 : 0;
  const maxY = isPlanet ? 64 : isInf ? 48 : isLarge ? 32 : MAX_Y;
  const x = isPlanet ? rx : Math.floor(rx);
  const z = isPlanet ? rz : Math.floor(rz);
  const y = isPlanet ? clamp(ry, minY, maxY) : Math.max(minY, Math.min(maxY, Math.floor(ry)));

  if (isInf) {
    const ext = LIMITS.infiniteExtent || 4096;
    if (x < -ext || x >= ext || z < -ext || z >= ext) return false;
  } else if (isPlanet) {
    if (Math.abs(x) > 64 || Math.abs(y) > 64 || Math.abs(z) > 64) return false;
  } else {
    if (x < -map.width / 2 || x >= map.width / 2 || z < -map.depth / 2 || z >= map.depth / 2) return false;
  }

  if (brush.tool === 'floor') {
    const old = map.tiles.find(t => t.x === x && t.z === z);
    const tile = brush.erase ? 'void' : brush.tile;
    let chunkCleared = false;
    if (!isPlanet && map.chunks && typeof map.chunks === 'object') {
      const cx = Math.floor(x / CHUNK_SIZE);
      const cz = Math.floor(z / CHUNK_SIZE);
      const ck = cx + ',' + cz;
      if (map.chunks[ck] && map.chunks[ck].t) {
        const cs = new ChunkStore(map);
        const ch = cs.getChunk(cx, cz, false);
        if (ch) {
          const lx = x - cx * CHUNK_SIZE;
          const lz = z - cz * CHUNK_SIZE;
          const idx = lz * CHUNK_SIZE + lx;
          if (ch.t[idx] !== 0) {
            ch.t[idx] = 0;
            cs.flushChunk(cx, cz);
            chunkCleared = true;
          }
        }
      }
    }
    if (!chunkCleared && old && old.tile === tile) return false;
    map.tiles = map.tiles.filter(t => t.x !== x || t.z !== z);
    map.tiles.push({ x, z, tile });
    map.decorated = false;
    return true;
  }
  if (brush.erase) {
    const before = map.blocks.length;
    if (isPlanet) {
      map.blocks = map.blocks.filter(b => {
        const len = Math.hypot(b.x, b.y, b.z) || 1;
        const cx = b.x + (b.x / len) * 0.5;
        const cy = b.y + (b.y / len) * 0.5;
        const cz = b.z + (b.z / len) * 0.5;
        return Math.hypot(cx - x, cy - y, cz - z) > 0.85;
      });
    } else {
      map.blocks = map.blocks.filter(b => b.x !== x || b.z !== z || b.y !== y);
    }
    return before !== map.blocks.length;
  }
  let changed = false;
  for (let i = 0; i < (brush.tool === 'wall' ? 3 : 1); i++) {
    let bx = x, by = y + i, bz = z;
    if (isPlanet) {
      const len = Math.hypot(x, y, z) || 1;
      bx = x + (x / len) * i;
      by = y + (y / len) * i;
      bz = z + (z / len) * i;
    } else if (by > maxY) {
      break;
    }
    const old = isPlanet
      ? map.blocks.find(b => Math.hypot(b.x - bx, b.y - by, b.z - bz) < 0.45)
      : map.blocks.find(b => b.x === bx && b.z === bz && b.y === by);
    const shape = brush.tool === 'wall' ? 'cube' : (SHAPES[brush.shape] ? brush.shape : 'cube');
    const rot = rotatable(shape, brush.tile) ? Math.floor(number(brush.rot, 0, 0, 3)) : 0;
    if (old && old.tile === brush.tile && old.shape === shape && (old.rot || 0) === rot) continue;
    if (!old && map.blocks.length >= MAX_BLOCKS) break;
    map.blocks = map.blocks.filter(b => b !== old);
    const block = { x: bx, y: by, z: bz, shape, tile: brush.tile };
    if (rot) block.rot = rot;
    map.blocks.push(block);
    changed = true;
  }
  map.decorated = false;
  return changed;
}

export function resizeMap(scene, width, depth) {
  const m = scene.map; // Grow freely; shrinking never silently deletes existing work.
  if (m.worldShape === 'infinite' || m.worldShape === 'planet') {
    return { width: m.width, depth: m.depth };
  }
  const maxDim = m.worldShape === 'large' ? LIMITS.mapLargeMax : LIMITS.mapMax;
  const occupied = m.blocks.concat(m.tiles, scene.objects.map(o => ({ x: o.x, z: o.z })));
  const neededW = Math.max(8, ...occupied.map(b => 2 * Math.ceil(Math.abs(b.x + 0.5) + 0.5)));
  const neededD = Math.max(4, ...occupied.map(b => 2 * Math.ceil(Math.abs(b.z + 0.5) + 0.5)));
  m.width = Math.max(Math.min(maxDim, width), Math.min(maxDim, neededW));
  m.depth = Math.max(Math.min(maxDim, depth), Math.min(maxDim, neededD));
  return { width: m.width, depth: m.depth };
}

// Direction a rotatable block "faces" (ramps rise toward it): 0 = north (-z), 1 = east (+x), 2 = south (+z), 3 = west (-x).
export const ROT_VECTORS = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];
// Progress (0..1) across a cell toward the rot direction.
function along(b, x, z) {
  const lx = clamp(x - b.x, 0, 1);
  const lz = clamp(z - b.z, 0, 1);
  switch (b.rot || 0) {
    case 1: return lx;
    case 2: return lz;
    case 3: return 1 - lx;
    default: return 1 - lz;
  }
}

// Solid boxes of a block in world space. Ramps and stairs are surfaces (see surfaceTop) instead of boxes.
export function blockBoxes(b) {
  const s = SHAPES[b.shape] || SHAPES.cube;
  const p = s.profile;
  if (FLUID_TILES.indexOf(b.tile) >= 0) return [];
  if (p === 'post') {
    const r = s.r || 0.3;
    return [{ x0: b.x + 0.5 - r, x1: b.x + 0.5 + r, z0: b.z + 0.5 - r, z1: b.z + 0.5 + r, y0: b.y, y1: b.y + s.height }];
  }
  if (p === 'arch') {
    const ns = (b.rot || 0) % 2 === 0;
    const leg = 0.1;
    const top = b.y + (s.open || 1.5);
    const out = [{ x0: b.x, x1: b.x + 1, z0: b.z, z1: b.z + 1, y0: top, y1: b.y + s.height }];
    if (ns) {
      out.push(
        { x0: b.x, x1: b.x + leg, z0: b.z, z1: b.z + 1, y0: b.y, y1: top },
        { x0: b.x + 1 - leg, x1: b.x + 1, z0: b.z, z1: b.z + 1, y0: b.y, y1: top }
      );
    } else {
      out.push(
        { x0: b.x, x1: b.x + 1, z0: b.z, z1: b.z + leg, y0: b.y, y1: top },
        { x0: b.x, x1: b.x + 1, z0: b.z + 1 - leg, z1: b.z + 1, y0: b.y, y1: top }
      );
    }
    return out;
  }
  if (p === 'ramp' || p === 'stairs') return [];
  return [{ x0: b.x, x1: b.x + 1, z0: b.z, z1: b.z + 1, y0: b.y, y1: b.y + s.height, oneWay: !!s.oneWay }];
}

// Height of a ramp/stairs surface at (x,z).
export function surfaceTop(b, x, z) {
  const t = along(b, x, z);
  if (b.shape === 'stairs') return b.y + Math.min(STAIR_STEPS, Math.floor(t * STAIR_STEPS) + 1) / STAIR_STEPS;
  return b.y + t * (SHAPES[b.shape] || SHAPES.cube).height;
}

const overlaps = (x, z, r, bx) => x + r > bx.x0 && x - r < bx.x1 && z + r > bx.z0 && z - r < bx.z1;

// Clip a segment against the block footprint expanded by the mover's radius.
// The open interval matches overlaps() at faces and corners.
function footprintInterval(x0, z0, x, z, r, bx) {
  let enter = 0, leave = 1;
  const dx = x - x0, dz = z - z0;
  if (dx) {
    const a = (bx.x0 - r - x0) / dx, b = (bx.x1 + r - x0) / dx;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  } else if (x0 + r <= bx.x0 || x0 - r >= bx.x1) return null;
  if (dz) {
    const a = (bx.z0 - r - z0) / dz, b = (bx.z1 + r - z0) / dz;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  } else if (z0 + r <= bx.z0 || z0 - r >= bx.z1) return null;
  return enter < leave ? [enter, leave] : null;
}

function blockStopsMove(b, x, z, feet, height, r, step, fromX, fromZ) {
  if (FLUID_TILES.indexOf(b.tile) >= 0) return false;
  const sweep = fromX !== x || fromZ !== z;
  const profile = (SHAPES[b.shape] || SHAPES.cube).profile;
  if (profile === 'ramp' || profile === 'stairs') {
    if (feet + height <= b.y + 0.04) return false;
    const cell = { x0: b.x, x1: b.x + 1, z0: b.z, z1: b.z + 1 };
    const maxTop = feet + Math.max(step, PHYSICS.stepUp) + 0.03;
    if (!sweep) return overlaps(x, z, r, cell) && surfaceTop(b, x, z) > maxTop;
    const interval = footprintInterval(fromX, fromZ, x, z, r, cell);
    if (!interval) return false;
    // Both profiles are monotone along their rise, so their maximum is at an interval end.
    return interval.some(t => surfaceTop(b, fromX + (x - fromX) * t, fromZ + (z - fromZ) * t) > maxTop);
  }
  for (const bx of blockBoxes(b)) {
    if (bx.oneWay || feet + step >= bx.y1 - 0.03 || feet + height <= bx.y0 + 0.04) continue;
    if (sweep ? footprintInterval(fromX, fromZ, x, z, r, bx) : overlaps(x, z, r, bx)) return true;
  }
  return false;
}

function planetBlockFrame(b) {
  const rB = Math.hypot(b.x, b.y, b.z);
  const up = rB > 1e-6 ? { x: b.x / rB, y: b.y / rB, z: b.z / rB } : { x: 0, y: 1, z: 0 };
  const ref = Math.abs(up.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: -1 };
  let tx = ref.y * up.z - ref.z * up.y;
  let ty = ref.z * up.x - ref.x * up.z;
  let tz = ref.x * up.y - ref.y * up.x;
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl; ty /= tl; tz /= tl;
  // Re-compute full cross: tangentZ = tangentX x up
  const zx = ty * up.z - tz * up.y;
  const zy = tz * up.x - tx * up.z;
  const zz = tx * up.y - ty * up.x;
  const zl = Math.hypot(zx, zy, zz) || 1;
  return {
    block: b,
    rB,
    up,
    tx: { x: tx, y: ty, z: tz },
    tz: { x: zx / zl, y: zy / zl, z: zz / zl },
    local: { x: 0, y: 0, z: 0, shape: b.shape, tile: b.tile, rot: b.rot },
  };
}

export class TerrainIndex {
  constructor(scene) {
    this.map = (scene && scene.map) || defaultMap(scene && scene.theme);
    this.worldShape = WORLD_SHAPES.indexOf(this.map.worldShape) >= 0 ? this.map.worldShape : 'flat';
    this.isPlanet = this.worldShape === 'planet';
    this.isInfinite = this.worldShape === 'infinite';
    this.isLarge = this.worldShape === 'large';
    this.hasHeightfield = !this.isPlanet && this.map.base !== false && (
      this.isInfinite ||
      !!this.map.hills ||
      !!(this.map.chunks && Object.keys(this.map.chunks).length > 0)
    );
    const rawUnmapScale = this.map.planetUnmapScale;
    if (rawUnmapScale !== undefined && rawUnmapScale !== null && rawUnmapScale !== '' && Number.isFinite(Number(rawUnmapScale))) {
      this.planetUnmapScale = clamp(Number(rawUnmapScale), 0.05, 5);
    }
    this.chunkStore = !this.isPlanet ? new ChunkStore(this.map) : null;
    this.planet = this.isPlanet ? new PlanetField(this.map.planet || {}, this.map.seed) : null;
    this.planetField = this.planet;
    this.columns = new Map();
    this.planetBuckets = this.isPlanet ? new Map() : null;
    this.tiles = new Map((this.map.tiles || []).map(t => [t.x + ',' + t.z, t.tile]));
    this.tileRots = new Map();
    for (const t of (this.map.tiles || [])) {
      if (t && t.tile === 'conveyor') {
        const rot = (Number(t.rot) || 0) & 3;
        if (rot) this.tileRots.set(t.x + ',' + t.z, rot);
      }
    }
    for (const b of (this.map.blocks || [])) this.add(b);
    this.lastChecks = 0;
    this.version = 0;
  }

  add(b) {
    if (this.isPlanet) {
      const entry = planetBlockFrame(b);
      const uv = dirToFaceUV(entry.up.x, entry.up.y, entry.up.z);
      const bx = Math.max(0, Math.min(5, Math.floor(uv.u * 6)));
      const by = Math.max(0, Math.min(5, Math.floor(uv.v * 6)));
      const key = uv.face + ',' + bx + ',' + by;
      if (!this.planetBuckets.has(key)) this.planetBuckets.set(key, []);
      this.planetBuckets.get(key).push(entry);
      return;
    }
    const key = b.x + ',' + b.z;
    if (!this.columns.has(key)) this.columns.set(key, []);
    this.columns.get(key).push(b);
  }

  remove(b) {
    if (this.isPlanet) {
      const j = this.map.blocks.indexOf(b);
      if (j < 0) return false;
      this.map.blocks.splice(j, 1);
      this.planetBuckets.forEach((list) => {
        const idx = list.findIndex(e => e.block === b);
        if (idx >= 0) list.splice(idx, 1);
      });
      this.version++;
      return true;
    }
    const col = this.columns.get(b.x + ',' + b.z);
    if (!col) return false;
    const i = col.indexOf(b);
    if (i < 0) return false;
    col.splice(i, 1);
    const j = this.map.blocks.indexOf(b);
    if (j >= 0) this.map.blocks.splice(j, 1);
    this.version++;
    return true;
  }

  nearby(x, z, r = 0.32) {
    this.lastChecks = 0;
    const result = [];
    for (let gx = Math.floor(x - r); gx <= Math.floor(x + r); gx++) {
      for (let gz = Math.floor(z - r); gz <= Math.floor(z + r); gz++) {
        this.lastChecks++;
        const col = this.columns.get(gx + ',' + gz);
        if (col) for (const b of col) result.push(b);
      }
    }
    return result;
  }

  _planetNearby(px, py, pz) {
    this.lastChecks = 0;
    if (!this.planetBuckets || !this.planetBuckets.size) return [];
    const uv = dirToFaceUV(px, py, pz);
    const bx = Math.max(0, Math.min(5, Math.floor(uv.u * 6)));
    const by = Math.max(0, Math.min(5, Math.floor(uv.v * 6)));
    const seen = new Set();
    const out = [];
    const collect = (face, cx, cy) => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx > 5 || ny < 0 || ny > 5) continue;
          this.lastChecks++;
          const list = this.planetBuckets.get(face + ',' + nx + ',' + ny);
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const entry = list[i];
            if (!seen.has(entry)) {
              seen.add(entry);
              out.push(entry);
            }
          }
        }
      }
    };
    collect(uv.face, bx, by);
    if (uv.u < 0.22 || uv.u > 0.78 || uv.v < 0.22 || uv.v > 0.78) {
      const len = Math.hypot(px, py, pz) || 1;
      const eps = len * 0.2;
      const probes = [
        [px + eps, py, pz], [px - eps, py, pz],
        [px, py + eps, pz], [px, py - eps, pz],
        [px, py, pz + eps], [px, py, pz - eps],
      ];
      for (let i = 0; i < probes.length; i++) {
        const puv = dirToFaceUV(probes[i][0], probes[i][1], probes[i][2]);
        if (puv.face !== uv.face) {
          collect(
            puv.face,
            Math.max(0, Math.min(5, Math.floor(puv.u * 6))),
            Math.max(0, Math.min(5, Math.floor(puv.v * 6)))
          );
        }
      }
    }
    return out;
  }

  surfaceY(x, z) {
    if (this.isPlanet || this.map.base === false || !this.hasHeightfield || !this.chunkStore) return 0;
    return this.chunkStore.sampleHeight(x, z);
  }

  tileAt(x, z) {
    if (this.hasHeightfield && this.chunkStore) {
      const painted = this.chunkStore.getPaintedTile(x, z);
      if (painted) return painted;
      const key = Math.floor(x) + ',' + Math.floor(z);
      if (this.tiles.has(key)) return this.tiles.get(key);
      return baseBiomeAt(this.map, Math.floor(x), Math.floor(z));
    }
    const key = Math.floor(x) + ',' + Math.floor(z);
    if (this.tiles.has(key)) return this.tiles.get(key);
    return undefined;
  }

  tileRotAt(x, z) {
    if (!this.tileRots) return 0;
    const key = Math.floor(x) + ',' + Math.floor(z);
    return this.tileRots.get(key) || 0;
  }

  setTile(x, z, tile, rot = 0) {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const key = ix + ',' + iz;
    if (tile === null || tile === undefined || tile === 'auto') {
      this.tiles.delete(key);
      if (this.tileRots) this.tileRots.delete(key);
    } else {
      this.tiles.set(key, tile);
      if (this.tileRots) {
        const cleanRot = tile === 'conveyor' ? ((Number(rot) || 0) & 3) : 0;
        if (cleanRot) this.tileRots.set(key, cleanRot);
        else this.tileRots.delete(key);
      }
    }
    if (this.chunkStore) {
      const cx = Math.floor(ix / CHUNK_SIZE);
      const cz = Math.floor(iz / CHUNK_SIZE);
      const ch = this.chunkStore.getChunk(cx, cz, false);
      if (ch) {
        const lx = ix - cx * CHUNK_SIZE;
        const lz = iz - cz * CHUNK_SIZE;
        const idx = lz * CHUNK_SIZE + lx;
        if (ch.t[idx] !== 0) {
          ch.t[idx] = 0;
          this.chunkStore.flushChunk(cx, cz);
        }
      }
    }
  }

  baseAt(x, z) {
    const t = this.tileAt(x, z);
    return t === 'void' ? false : !!(this.map.base || t);
  }

  // Highest supporting surface at or below feet(+.12). Returns {top, block|null, tile}.
  support(x, z, feet = 0, r = 0.28) {
    let top = this.baseAt(x, z) ? this.surfaceY(x, z) : -Infinity;
    let block = null;
    for (const b of this.nearby(x, z, r)) {
      if (FLUID_TILES.indexOf(b.tile) >= 0) continue;
      const s = SHAPES[b.shape] || SHAPES.cube;
      let h = -Infinity;
      if (s.profile === 'ramp' || s.profile === 'stairs') {
        if (x + r > b.x && x - r < b.x + 1 && z + r > b.z && z - r < b.z + 1) h = surfaceTop(b, x, z);
      } else {
        for (const bx of blockBoxes(b)) {
          if (overlaps(x, z, r, bx) && bx.y1 > h && bx.y1 <= feet + 0.12) h = bx.y1;
        }
      }
      if (h <= feet + 0.12 && h > top) {
        top = h;
        block = b;
      }
    }
    const tile = block ? block.tile : (this.tileAt(x, z) || this.map.tileset);
    const tileRot = block ? ((Number(block.rot) || 0) & 3) : this.tileRotAt(x, z);
    return { top, block, tile, tileRot };
  }

  floor(x, z, feet = 0, r = 0.28) {
    return this.support(x, z, feet, r).top;
  }

  blocked(x, z, feet, height = 1.1, r = 0.28, step = 0, from = null) {
    const fromX = from ? from.x : x, fromZ = from ? from.z : z;
    const margin = Math.max(Math.abs(x - fromX), Math.abs(z - fromZ)) * 0.5;
    for (const b of this.nearby((x + fromX) * 0.5, (z + fromZ) * 0.5, r + margin)) {
      if (blockStopsMove(b, x, z, feet, height, r, step, fromX, fromZ)) return true;
    }
    if (this.hasHeightfield && this.baseAt(x, z)) {
      const sy = this.surfaceY(x, z);
      if (sy > feet + Math.max(step, PHYSICS.stepUp) + 0.05) return true;
    }
    return false;
  }

  ceiling(x, z, previousHead, nextHead, r = 0.28) {
    let bottom = Infinity;
    for (const b of this.nearby(x, z, r)) {
      if (FLUID_TILES.indexOf(b.tile) >= 0) continue;
      const s = SHAPES[b.shape] || SHAPES.cube;
      if (s.profile === 'ramp' || s.profile === 'stairs') {
        if (b.y >= previousHead - 0.001 && b.y <= nextHead && x + r > b.x && x - r < b.x + 1 && z + r > b.z && z - r < b.z + 1) {
          bottom = Math.min(bottom, b.y);
        }
        continue;
      }
      for (const bx of blockBoxes(b)) {
        if (!bx.oneWay && overlaps(x, z, r, bx) && bx.y0 >= previousHead - 0.001 && bx.y0 <= nextHead) {
          bottom = Math.min(bottom, bx.y0);
        }
      }
    }
    return bottom;
  }

  // Fluid block containing point (feet height y), or null.
  fluidAt(x, y, z) {
    const col = this.columns.get(Math.floor(x) + ',' + Math.floor(z));
    if (col) {
      for (const b of col) {
        if (FLUID_TILES.indexOf(b.tile) >= 0 && y >= b.y - 0.05 && y < b.y + (SHAPES[b.shape] || SHAPES.cube).height) {
          return b;
        }
      }
    }
    if (this.hasHeightfield) {
      const t = this.tileAt(x, z);
      if (t && FLUID_TILES.indexOf(t) >= 0 && y <= this.surfaceY(x, z) + 0.25) {
        return { tile: t };
      }
    }
    return null;
  }

  planetSupport(px, py, pz, r = 0.28, maxStep = 0.12) {
    if (!this.planet) return { top: -Infinity, block: null, tile: this.map.tileset, radius: -Infinity, up: { x: 0, y: 1, z: 0 } };
    const rP = Math.hypot(px, py, pz) || this.planet.radius;
    const len = Math.hypot(px, py, pz);
    const up = len > 1e-8 ? { x: px / len, y: py / len, z: pz / len } : { x: 0, y: 1, z: 0 };
    let top = this.map.base !== false ? this.planet.sampleRadius(up.x, up.y, up.z) : -Infinity;
    let block = null;
    const tileBase = this.planet.sampleBiome(up.x, up.y, up.z);
    const stepLim = Number.isFinite(Number(maxStep)) ? Number(maxStep) : 0.12;

    for (const entry of this._planetNearby(px, py, pz)) {
      const b = entry.block;
      if (FLUID_TILES.indexOf(b.tile) >= 0) continue;
      const rx = px - entry.up.x * entry.rB;
      const ry = py - entry.up.y * entry.rB;
      const rz = pz - entry.up.z * entry.rB;
      const lx = rx * entry.tx.x + ry * entry.tx.y + rz * entry.tx.z + 0.5;
      const lz = rx * entry.tz.x + ry * entry.tz.y + rz * entry.tz.z + 0.5;
      const feetL = rP - entry.rB;
      const s = SHAPES[b.shape] || SHAPES.cube;
      let h = -Infinity;
      if (s.profile === 'ramp' || s.profile === 'stairs') {
        if (lx + r > 0 && lx - r < 1 && lz + r > 0 && lz - r < 1) {
          h = surfaceTop(entry.local, lx, lz);
        }
      } else {
        for (const bx of blockBoxes(entry.local)) {
          if (overlaps(lx, lz, r, bx) && bx.y1 > h && bx.y1 <= feetL + stepLim) h = bx.y1;
        }
      }
      const worldR = entry.rB + h;
      if (h > -Infinity && worldR <= rP + stepLim && worldR > top) {
        top = worldR;
        block = b;
      }
    }
    return {
      top,
      radius: top,
      block,
      tile: block ? block.tile : (tileBase || this.map.tileset),
      up,
    };
  }

  planetCeiling(px, py, pz, r = 0.28, prevHead, nextHead) {
    if (!this.planet || !Number.isFinite(prevHead) || !Number.isFinite(nextHead)) return Infinity;
    let bottom = Infinity;
    for (const entry of this._planetNearby(px, py, pz)) {
      const b = entry.block;
      if (FLUID_TILES.indexOf(b.tile) >= 0) continue;
      const rx = px - entry.up.x * entry.rB;
      const ry = py - entry.up.y * entry.rB;
      const rz = pz - entry.up.z * entry.rB;
      const lx = rx * entry.tx.x + ry * entry.tx.y + rz * entry.tx.z + 0.5;
      const lz = rx * entry.tz.x + ry * entry.tz.y + rz * entry.tz.z + 0.5;
      const s = SHAPES[b.shape] || SHAPES.cube;
      if (s.profile === 'ramp' || s.profile === 'stairs') {
        if (lx + r > 0 && lx - r < 1 && lz + r > 0 && lz - r < 1) {
          const worldY0 = entry.rB;
          if (worldY0 >= prevHead - 0.001 && worldY0 <= nextHead) {
            bottom = Math.min(bottom, worldY0);
          }
        }
        continue;
      }
      for (const bx of blockBoxes(entry.local)) {
        if (bx.oneWay) continue;
        const worldY0 = entry.rB + bx.y0;
        if (overlaps(lx, lz, r, bx) && worldY0 >= prevHead - 0.001 && worldY0 <= nextHead) {
          bottom = Math.min(bottom, worldY0);
        }
      }
    }
    return bottom;
  }

  planetBlocked(px, py, pz, r = 0.28, height = 1.1, step = 0, from = null) {
    if (!this.planet) return false;
    const rP = Math.hypot(px, py, pz) || this.planet.radius;
    const len = Math.hypot(px, py, pz);
    const up = len > 1e-8 ? { x: px / len, y: py / len, z: pz / len } : { x: 0, y: 1, z: 0 };

    for (const entry of this._planetNearby(px, py, pz)) {
      const rx = px - entry.up.x * entry.rB;
      const ry = py - entry.up.y * entry.rB;
      const rz = pz - entry.up.z * entry.rB;
      const lx = rx * entry.tx.x + ry * entry.tx.y + rz * entry.tx.z + 0.5;
      const lz = rx * entry.tz.x + ry * entry.tz.y + rz * entry.tz.z + 0.5;
      const feetL = rP - entry.rB;
      const fromX = from ? lx + (from.x - px) * entry.tx.x + (from.y - py) * entry.tx.y + (from.z - pz) * entry.tx.z : lx;
      const fromZ = from ? lz + (from.x - px) * entry.tz.x + (from.y - py) * entry.tz.y + (from.z - pz) * entry.tz.z : lz;
      if (blockStopsMove(entry.local, lx, lz, feetL, height, r, step, fromX, fromZ)) return true;
    }

    if (this.map.base !== false) {
      const groundR = this.planet.sampleRadius(up.x, up.y, up.z);
      if (groundR > rP + Math.max(step, PHYSICS.stepUp) + 0.05) return true;
    }
    return false;
  }

  planetFluidAt(px, py, pz) {
    if (!this.planet) return null;
    const rP = Math.hypot(px, py, pz) || this.planet.radius;
    const len = Math.hypot(px, py, pz);
    const up = len > 1e-8 ? { x: px / len, y: py / len, z: pz / len } : { x: 0, y: 1, z: 0 };
    const biome = this.planet.sampleBiome(up.x, up.y, up.z);
    if (biome === 'water' && rP <= this.planet.radius + this.planet.seaLevel + 0.35) {
      return { tile: 'water' };
    }
    return null;
  }

  sculptAt(hit, brush, state) {
    if (!hit) return { dirtyChunks: [], dirty: false, worldShape: this.worldShape };
    if (this.isPlanet && this.planet) {
      const dir = hit.dir || hit.point || hit;
      const res = this.planet.sculpt(dir, brush, state);
      if (res && res.dirty) {
        this.map.planet = this.planet.serialize();
        this.version++;
      }
      return { dirtyChunks: [], dirty: !!(res && res.dirty), worldShape: this.worldShape };
    }
    if (this.chunkStore) {
      const pt = hit.point || hit;
      const wx = pt.x !== undefined ? pt.x : (pt.wx || 0);
      const wz = pt.z !== undefined ? pt.z : (pt.wz || 0);
      const res = this.chunkStore.sculpt(wx, wz, brush, state);
      if (res && res.dirty) {
        if (this.map.base !== false) this.hasHeightfield = true;
        this.version++;
      }
      return {
        dirtyChunks: (res && res.dirtyChunks) || [],
        dirty: !!(res && res.dirty),
        worldShape: this.worldShape,
      };
    }
    return { dirtyChunks: [], dirty: false, worldShape: this.worldShape };
  }
}

export function tileCanvas(tile) {
  const spec = TILESETS[tile] || TILESETS.grass;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = spec.color;
  ctx.fillRect(0, 0, 32, 32);
  ctx.strokeStyle = spec.dark;
  ctx.lineWidth = 1;
  if (tile === 'brick' || tile === 'stone' || tile === 'breakable') {
    for (let y = 0; y < 32; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(32, y);
      ctx.stroke();
      for (let x = (y % 16 ? 0 : 8); x < 32; x += 16) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 8);
        ctx.stroke();
      }
    }
    if (tile === 'breakable') {
      ctx.strokeStyle = spec.light;
      ctx.beginPath();
      ctx.moveTo(6, 4);
      ctx.lineTo(14, 14);
      ctx.lineTo(10, 22);
      ctx.lineTo(20, 28);
      ctx.stroke();
    }
  } else if (tile === 'wood') {
    for (let y = 0; y < 32; y += 8) {
      ctx.fillStyle = spec.dark;
      ctx.fillRect(0, y, 32, 1);
      ctx.fillStyle = spec.light;
      ctx.fillRect((y * 7) % 25, y + 3, 10, 1);
    }
  } else if (tile === 'metal') {
    ctx.strokeStyle = spec.light;
    ctx.globalAlpha = 0.35;
    ctx.strokeRect(0.5, 0.5, 31, 31);
    ctx.fillStyle = spec.light;
    ctx.fillRect(3, 3, 2, 2);
    ctx.fillRect(27, 27, 2, 2);
    ctx.globalAlpha = 1;
  } else if (tile === 'conveyor') {
    ctx.fillStyle = spec.light;
    for (let y = 4; y < 32; y += 10) {
      ctx.beginPath();
      ctx.moveTo(16, y);
      ctx.lineTo(24, y + 6);
      ctx.lineTo(8, y + 6);
      ctx.closePath();
      ctx.fill();
    }
  } else if (tile === 'bounce') {
    ctx.strokeStyle = spec.light;
    ctx.lineWidth = 2;
    for (let y = 6; y < 32; y += 10) {
      ctx.beginPath();
      ctx.moveTo(2, y);
      ctx.lineTo(8, y - 4);
      ctx.lineTo(16, y);
      ctx.lineTo(24, y - 4);
      ctx.lineTo(30, y);
      ctx.stroke();
    }
  } else if (tile === 'water' || tile === 'lava') {
    ctx.strokeStyle = spec.light;
    ctx.globalAlpha = 0.6;
    for (let y = 5; y < 32; y += 9) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(8, y - 3, 16, y);
      ctx.quadraticCurveTo(24, y + 3, 32, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = i % 3 === 0 ? spec.dark : spec.light;
      ctx.globalAlpha = 0.4;
      ctx.fillRect((i * 13) % 32, (i * 23) % 32, 1 + (i % 3), 1);
    }
    ctx.globalAlpha = 1;
    if (tile === 'ice') {
      ctx.strokeStyle = spec.light;
      ctx.beginPath();
      ctx.moveTo(2, 25);
      ctx.lineTo(25, 2);
      ctx.stroke();
    }
  }
  return c;
}
