// SoulCode v3.0 3D (WebGL Three.js) & 2D (Canvas) Renderer:
// - 44 procedural toy kinds + Explorer SkinnedMesh rig + 1st-person viewmodel + 10x10x10 voxels + .clai/.glb/.obj (models3d.js)
// - Shared MaterialPool + auto InstancedMesh BatchManager (<25 draws on dense worlds)
// - Annular Horizon Skirt + 16x16 Infinite ChunkMeshManager + 6-face Cube-Sphere Planet Mesh
// - Default angled 3D perspective editor cam + ISO toggle + planet trackball
// - All 6 play perspectives: 1st (viewmodel), 2nd (observer/vantage), 3rd (pole-free planet), iso, side, flat
// - Single-draw dynamic SkyDome presets (auto/meadow/sunset/aurora/nebula/midnight) + pooled VFX
// - 3D Dither Occlusion Cutaway + <= 2M pixel cap + Xbox One budget + webglcontextlost recovery + capped 2D fallback
// - Chrome 61 / ES2017 / WebGL1 / RedNote v9.55 safe.

import * as THREE from 'three';
import { isConsole, watchContext, CONSOLE_TIER } from './console-kit.js';
import * as artMod from './art.js';
import { clamp, cameraDefaults } from './model.js';
import { defaultMap, TILESETS, SHAPES as TERRAIN_SHAPES, tileCanvas, bounds, TerrainIndex } from './terrain.js';
import { LIMITS, SHAPES as CONTRACT_SHAPES, TILE_IDS, OCCLUDER_KINDS } from './contracts.js';
import {
  CHUNK_SIZE,
  ChunkStore,
  PlanetField,
  baseHeightAt,
  baseBiomeAt,
  worldNoise2D,
  rodriguesRotate,
  tangentBasisFromCam,
  indexToTile,
} from './world-geo.js';
import {
  makeToyMesh,
  buildMergedToyGeometry,
  buildViewmodelGroup,
  setViewmodelCustomHand,
  disposeViewmodel,
  loadModelTemplate,
  retainToyGeometry,
  releaseToyGeometry,
  releaseCachedToyGpuHandles,
  getEffectiveToyColor,
  getToyExtraKey,
  exportGroupToGLB,
  renderVoxel2dThumb,
} from './models3d.js';
import { drawCreature2d, attachCreatureToGroup } from './creature-runtime.js';
import { decodeClip } from './forge/rig-engine.js';
import { SkyDome, drawSky2D } from './sky.js';
import { VfxSystem } from './vfx.js';
import { memoryManager, detectMemoryTier } from './memory-manager.js';
import { renderTranslate } from './i18n/render.js';

export { exportGroupToGLB };

const EXTRA_TILE_COLORS = {
  water: { color: '#2b88c6', light: '#7ad8ff', dark: '#1a5f96' },
  lava: { color: '#e65325', light: '#ffbe42', dark: '#942111' },
  bounce: { color: '#d4429e', light: '#ff9fe0', dark: '#852263' },
  breakable: { color: '#9c7858', light: '#c9a684', dark: '#543c2c' },
  conveyor: { color: '#22e5ff', light: '#c4ffff', dark: '#0b4a61' },
  snow: { color: '#dcebf5', light: '#ffffff', dark: '#9eb8cf' },
};

const HEIGHTFIELD_TILE_COLORS = {
  conveyor: '#22e5ff',
};

const PALETTES = {
  forest: { top: '#347c65', side: '#203f3b', path: '#78a184', fog: '#142529' },
  night: { top: '#39445f', side: '#242b43', path: '#6a7191', fog: '#1b2034' },
  space: { top: '#28384a', side: '#192338', path: '#465b73', fog: '#101727' },
  race: { top: '#32675d', side: '#233e3e', path: '#364451', fog: '#15292d' },
  sand: { top: '#c5a87b', side: '#816e55', path: '#e3cba3', fog: '#2d2923' },
  dungeon: { top: '#4a3c59', side: '#281e33', path: '#6e5c7f', fog: '#1a1221' },
  sky: { top: '#5fa4d6', side: '#3d6f9e', path: '#a8dcff', fog: '#7cc2eb' },
  snow: { top: '#c8e0f0', side: '#7d9db8', path: '#eef8ff', fog: '#b4d0e6' },
  village: { top: '#568c61', side: '#355c40', path: '#bfa07a', fog: '#403830' },
};

const ALL_SHAPES = Object.assign({}, CONTRACT_SHAPES, TERRAIN_SHAPES);
const OCCLUDER_SET = new Set(OCCLUDER_KINDS);
const SCULPT_TOOLS = { raise: 1, lower: 1, smooth: 1, flatten: 1, biome: 1 };

// Kinds kept as individual Groups (rigged, sprites, custom models, animated veils, vehicles, heroes/bosses, transparent ghosts)
const UNBATCHED_KINDS = {
  image: 1,
  model: 1,
  creature: 1,
  explorer: 1,
  knight: 1,
  voxel: 1,
  portal: 1,
  car: 1,
  hero: 1,
  boss: 1,
  ghost: 1,
};

const SPELL_ORB_PALETTE = {
  fire: { color: '#ff9e42', emissive: '#ff551a', ring: '#ffd482' },
  arcane: { color: '#c98cff', emissive: '#9b4dff', ring: '#70f0ff' },
  frost: { color: '#9ef3ff', emissive: '#3bc8ff', ring: '#e6fbff' },
};

const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
const _tmpV4 = new THREE.Vector3();
const _tmpV5 = new THREE.Vector3();
const _tmpV6 = new THREE.Vector3();
const _tmpV7 = new THREE.Vector3();
const _tmpV8 = new THREE.Vector3();
const _tmpQ1 = new THREE.Quaternion();
const _tmpQ2 = new THREE.Quaternion();
const _tmpE1 = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpM1 = new THREE.Matrix4();
const _tmpM2 = new THREE.Matrix4();
const _tmpS1 = new THREE.Vector3();
const _tmpCol = new THREE.Color();
const _tmpCol2 = new THREE.Color();
const _tmpBox = new THREE.Box3();
const _unitY = new THREE.Vector3(0, 1, 0);

function nextPow2(n) {
  let c = 4;
  while (c < n) c <<= 1;
  return c;
}

const _tileLinearRgbCache = new Map();

function tileBaseHex(tile) {
  if (HEIGHTFIELD_TILE_COLORS[tile]) return HEIGHTFIELD_TILE_COLORS[tile];
  const t = TILESETS[tile] || EXTRA_TILE_COLORS[tile];
  return (t && t.color) || '#4ca875';
}

function getTileLinearRgb(tile) {
  const key = tile || 'grass';
  let rgb = _tileLinearRgbCache.get(key);
  if (!rgb) {
    _tmpCol.set(tileBaseHex(key));
    rgb = [_tmpCol.r, _tmpCol.g, _tmpCol.b];
    _tileLinearRgbCache.set(key, rgb);
  }
  return rgb;
}

function hasBeh(o, type) {
  if (!o || !Array.isArray(o.behaviors)) return false;
  for (let i = 0; i < o.behaviors.length; i++) {
    if (o.behaviors[i] && o.behaviors[i].type === type && o.behaviors[i].enabled !== false) return true;
  }
  return false;
}

function getBeh(o, type) {
  if (!o || !Array.isArray(o.behaviors)) return null;
  for (let i = 0; i < o.behaviors.length; i++) {
    if (o.behaviors[i] && o.behaviors[i].type === type && o.behaviors[i].enabled !== false) return o.behaviors[i];
  }
  return null;
}

function hashChunk2(ix, iz, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Computes orthonormal world orientation matrix for an object standing radially on a spherical planet.
 * Local front is +Z, local up is +Y: basis columns = [X = cross(up, fwd), Y = up, Z = fwd].
 */
function buildPlanetBasisQuat(outQuat, posX, posY, posZ, fwdVec, yawAngle, spinDelta) {
  const len = Math.hypot(posX, posY, posZ);
  let ux = 0, uy = 1, uz = 0;
  if (len > 0.001) {
    ux = posX / len;
    uy = posY / len;
    uz = posZ / len;
  }
  let fx = 0, fy = 0, fz = 0;
  if (fwdVec && Math.hypot(fwdVec.x || 0, fwdVec.y || 0, fwdVec.z || 0) > 1e-4) {
    const dot = (fwdVec.x || 0) * ux + (fwdVec.y || 0) * uy + (fwdVec.z || 0) * uz;
    fx = (fwdVec.x || 0) - ux * dot;
    fy = (fwdVec.y || 0) - uy * dot;
    fz = (fwdVec.z || 0) - uz * dot;
    const fl = Math.hypot(fx, fy, fz);
    if (fl > 1e-4) {
      fx /= fl; fy /= fl; fz /= fl;
      if (spinDelta) {
        const rot = rodriguesRotate(fx, fy, fz, ux, uy, uz, spinDelta);
        fx = rot.x; fy = rot.y; fz = rot.z;
      }
    } else {
      fx = 0; fy = 0; fz = 0;
    }
  }
  if (Math.hypot(fx, fy, fz) <= 1e-4) {
    // Match Simulation.prepare tangentBasisFromCam(up, +Z, +X) so editor & play orientations agree
    const basis = tangentBasisFromCam({ x: ux, y: uy, z: uz }, { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
    const totalYaw = (yawAngle || 0) + (spinDelta || 0);
    if (totalYaw) {
      const rot = rodriguesRotate(basis.forward.x, basis.forward.y, basis.forward.z, ux, uy, uz, totalYaw);
      fx = rot.x; fy = rot.y; fz = rot.z;
    } else {
      fx = basis.forward.x; fy = basis.forward.y; fz = basis.forward.z;
    }
  }
  // X = cross(up, fwd)
  let xx = uy * fz - uz * fy;
  let xy = uz * fx - ux * fz;
  let xz = ux * fy - uy * fx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  _tmpM2.makeBasis(
    _tmpV1.set(xx, xy, xz),
    _tmpV2.set(ux, uy, uz),
    _tmpV3.set(fx, fy, fz)
  );
  outQuat.setFromRotationMatrix(_tmpM2);
  return outQuat;
}

/**
 * Pure helper enforcing LIMITS.webglMaxPixels (<= 2,000,000 pixels) and Xbox pixelRatio cap.
 */
export function computeCappedPixelRatio(w, h, rawDpr, consoleMode) {
  const safeW = Math.max(1, Number(w) || 1);
  const safeH = Math.max(1, Number(h) || 1);
  const maxDpr = consoleMode ? CONSOLE_TIER.pixelRatio : 2;
  const pixelCap = Math.sqrt(LIMITS.webglMaxPixels / (safeW * safeH));
  const target = Math.min(Number(rawDpr) || 1, maxDpr, pixelCap);
  return clamp(target, 0.25, maxDpr);
}

/**
 * Builds procedural unit BufferGeometry for all 7 SoulCode v2 terrain shapes:
 * cube, slab, pillar, ramp, stairs, fence, arch.
 * Centered at X/Z = 0, Y in [-h/2, +h/2] so InstancedMesh places cleanly at (x+0.5, y+h/2, z+0.5) with rotY.
 */
export function buildTerrainGeometry(shape) {
  const spec = ALL_SHAPES[shape] || ALL_SHAPES.cube;
  const h = spec.height || spec.h || 1;

  if (shape === 'floor') {
    return new THREE.BoxGeometry(1, 0.3, 1);
  }
  if (shape === 'pillar') {
    return new THREE.CylinderGeometry(0.42, 0.44, h, 10);
  }
  if (shape === 'ramp') {
    // Slopes upward toward -Z (rot=0 faces North: +Z low entry ascending to -Z high edge, matching terrain.js)
    const s = new THREE.Shape();
    s.moveTo(-0.5, -h * 0.5);
    s.lineTo(0.5, -h * 0.5);
    s.lineTo(-0.5, h * 0.5);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -0.5);
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }
  if (shape === 'stairs') {
    // 4-step staircase ascending toward -Z inside 1x1x1 unit cell (matching terrain.js surfaceTop)
    const s = new THREE.Shape();
    s.moveTo(-0.5, -0.5);
    s.lineTo(0.5, -0.5);
    s.lineTo(0.5, -0.25);
    s.lineTo(0.25, -0.25);
    s.lineTo(0.25, 0.0);
    s.lineTo(0.0, 0.0);
    s.lineTo(0.0, 0.25);
    s.lineTo(-0.25, 0.25);
    s.lineTo(-0.25, 0.5);
    s.lineTo(-0.5, 0.5);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -0.5);
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }
  if (shape === 'fence') {
    // Slatted rail fence along X axis (rotates with rot*PI/2)
    return mergeSimpleBoxes([
      [0.16, h, 0.16, -0.38, 0, 0],
      [0.16, h, 0.16, 0.38, 0, 0],
      [1.0, 0.14, 0.1, 0, h * 0.24, 0],
      [1.0, 0.14, 0.1, 0, -h * 0.12, 0],
    ]);
  }
  if (shape === 'arch') {
    // 2.0 tall gateway with 1.5 walk-through opening
    return mergeSimpleBoxes([
      [0.22, h, 0.5, -0.39, 0, 0],
      [0.22, h, 0.5, 0.39, 0, 0],
      [1.0, 0.48, 0.54, 0, h * 0.5 - 0.24, 0],
    ]);
  }
  return new THREE.BoxGeometry(1, h, 1);
}

function mergeSimpleBoxes(specs) {
  const parts = [];
  let totalVerts = 0;
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const g = new THREE.BoxGeometry(sp[0], sp[1], sp[2]).toNonIndexed();
    g.translate(sp[3], sp[4], sp[5]);
    parts.push(g);
    totalVerts += g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  let pOff = 0;
  let uOff = 0;
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i];
    const vc = g.attributes.position.count;
    pos.set(g.attributes.position.array, pOff);
    norm.set(g.attributes.normal.array, pOff);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, uOff);
    pOff += vc * 3;
    uOff += vc * 2;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function makeTileCanvasSafe(tile) {
  if (TILESETS[tile] && typeof tileCanvas === 'function') {
    try { return tileCanvas(tile); } catch (e) { /* fallback */ }
  }
  if (typeof document === 'undefined') return null;
  const spec = TILESETS[tile] || EXTRA_TILE_COLORS[tile] || TILESETS.grass;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = spec.color;
  ctx.fillRect(0, 0, 32, 32);
  if (tile === 'water') {
    ctx.fillStyle = spec.light;
    ctx.globalAlpha = 0.45;
    for (let y = 4; y < 32; y += 8) ctx.fillRect((y % 16) ? 2 : 10, y, 14, 2);
    ctx.globalAlpha = 1;
  } else if (tile === 'lava') {
    ctx.fillStyle = spec.light;
    ctx.fillRect(4, 5, 10, 4);
    ctx.fillRect(16, 17, 11, 5);
    ctx.fillStyle = spec.dark;
    ctx.fillRect(2, 24, 14, 3);
  } else if (tile === 'bounce') {
    ctx.strokeStyle = spec.light;
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 24, 24);
    ctx.fillStyle = spec.light;
    ctx.beginPath();
    ctx.arc(16, 16, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile === 'breakable') {
    ctx.strokeStyle = spec.dark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(4, 4); ctx.lineTo(15, 14); ctx.lineTo(12, 27);
    ctx.moveTo(15, 14); ctx.lineTo(27, 18);
    ctx.stroke();
  } else if (tile === 'conveyor') {
    ctx.strokeStyle = spec.light;
    ctx.lineWidth = 2;
    for (let y = 8; y <= 24; y += 8) {
      ctx.beginPath();
      ctx.moveTo(8, y + 4); ctx.lineTo(16, y - 2); ctx.lineTo(24, y + 4);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = spec.light;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(4, 4, 8, 8);
    ctx.globalAlpha = 1;
  }
  return c;
}

function makeBoostChevronCanvas() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  // Sleek translucent dark-teal track strip so multi-lane boost pads look seamless (no thick cell box walls)
  ctx.fillStyle = '#072233';
  ctx.fillRect(0, 0, 64, 64);
  // Subtle speed lane ticks on outer edges
  ctx.fillStyle = 'rgba(56, 224, 255, 0.28)';
  ctx.fillRect(0, 6, 2, 18);
  ctx.fillRect(62, 6, 2, 18);
  ctx.fillRect(0, 38, 2, 18);
  ctx.fillRect(62, 38, 2, 18);
  // Seamless scrolling electric-cyan & white-gold forward chevrons pointing North (-Z / v -> 1 / y -> 0)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let y = -16; y <= 80; y += 32) {
    // Wide outer neon cyan aura
    ctx.strokeStyle = '#18d8ff';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(11, y + 13);
    ctx.lineTo(32, y - 3);
    ctx.lineTo(53, y + 13);
    ctx.stroke();
    // Crisp white-gold hot core chevron
    ctx.strokeStyle = '#e8ffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(13, y + 12);
    ctx.lineTo(32, y - 2);
    ctx.lineTo(51, y + 12);
    ctx.stroke();
  }
  return c;
}

// ---------------------------------------------------------------------------
// Procedural Tileable 256x256 Ground Detail Textures, World-XZ UV Patch & Toy UV Projection
// ---------------------------------------------------------------------------

const SPECIAL_FLAT_TILES = { water: 1, lava: 1, bounce: 1, breakable: 1, conveyor: 1 };

function makeTexRng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function isSafeImageDataUri(src) {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  if (!s) return false;
  return /^data:image\//i.test(s) || /^blob:/i.test(s);
}

export function resolveGroundDetailKind(theme, tileset) {
  const th = typeof theme === 'string' ? theme : '';
  const ts = typeof tileset === 'string' ? tileset : '';
  if (ts === 'brick') return 'brick';
  if (ts === 'wood') return 'wood';
  if (ts === 'sand') return 'sand';
  if (ts === 'ice' || ts === 'snow') return 'snow';
  if (ts === 'tactics') return 'metal';
  if (th === 'race' && (ts === 'metal' || ts === 'stone' || ts === 'grass' || !ts)) return 'race';
  if (ts === 'metal') return 'metal';
  if (ts === 'stone' || ts === 'dungeon' || ts === 'night') return 'stone';
  if (ts === 'race') return 'race';
  if (ts === 'grass') return 'grass';
  if (th === 'dungeon' || th === 'night') return 'stone';
  if (th === 'sand') return 'sand';
  if (th === 'snow') return 'snow';
  if (th === 'space' || th === 'tactics') return 'metal';
  if (th === 'race') return 'race';
  return 'grass';
}

function wrapOffsets(v, pad, size) {
  const out = [0];
  if (v < pad) out.push(size);
  if (v > size - pad) out.push(-size);
  return out;
}

function drawWrapped(x, y, pad, size, fn) {
  const oxs = wrapOffsets(x, pad, size);
  const oys = wrapOffsets(y, pad, size);
  for (let i = 0; i < oxs.length; i++) {
    for (let j = 0; j < oys.length; j++) {
      fn(x + oxs[i], y + oys[j]);
    }
  }
}

export function makeProceduralGroundCanvas(kind) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  const S = 256;
  c.width = S;
  c.height = S;
  const ctx = c && typeof c.getContext === 'function' ? c.getContext('2d') : null;
  if (!ctx || typeof ctx.fillRect !== 'function') return null;
  const hasPath = typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function';
  const style = resolveGroundDetailKind('', kind);

  try {
    if (style === 'stone') {
      // Carved mossy stone flagstones & subtle cracks (high-key neutral for vertex-color modulation)
      const rng = makeTexRng(314159);
      ctx.fillStyle = '#c8d2dc';
      ctx.fillRect(0, 0, S, S);
      const rows = [
        { y: 0, h: 64, off: 0, ws: [74, 58, 68, 56] },
        { y: 64, h: 64, off: 32, ws: [62, 72, 54, 68] },
        { y: 128, h: 64, off: 14, ws: [68, 54, 76, 58] },
        { y: 192, h: 64, off: 44, ws: [56, 70, 62, 68] },
      ];
      const tones = ['#e9eef3', '#f2f5f8', '#dfe6ee', '#edf1f5', '#e4ebf2'];
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        let curX = row.off;
        for (let b = 0; b < row.ws.length; b++) {
          const w = row.ws[b];
          const tone = tones[(r * 5 + b * 3) % tones.length];
          for (let wrap = -S; wrap <= 0; wrap += S) {
            const x = curX + wrap;
            if (x + w < 0 || x > S) continue;
            const ix = x + 2.5;
            const iy = row.y + 2.5;
            const iw = w - 5;
            const ih = row.h - 5;
            ctx.fillStyle = tone;
            ctx.fillRect(ix, iy, iw, ih);
            ctx.fillStyle = 'rgba(255,255,255,0.62)';
            ctx.fillRect(ix, iy, iw, 2.5);
            ctx.fillRect(ix, iy, 2.5, ih);
            ctx.fillStyle = 'rgba(130,145,162,0.45)';
            ctx.fillRect(ix, iy + ih - 2.5, iw, 2.5);
            ctx.fillRect(ix + iw - 2.5, iy, 2.5, ih);
          }
          curX = (curX + w) % S;
        }
      }
      if (hasPath) {
        ctx.lineCap = 'round';
        for (let i = 0; i < 10; i++) {
          const sx = rng() * S;
          const sy = rng() * S;
          const dx1 = (rng() - 0.5) * 26;
          const dy1 = (rng() - 0.5) * 22;
          const dx2 = dx1 + (rng() - 0.5) * 18;
          const dy2 = dy1 + (rng() - 0.5) * 18;
          drawWrapped(sx, sy, 30, S, function (px, py) {
            ctx.strokeStyle = 'rgba(116,130,146,0.52)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + dx1, py + dy1);
            ctx.lineTo(px + dx2, py + dy2);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,0.42)';
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.moveTo(px + 1, py + 1);
            ctx.lineTo(px + dx1 + 1, py + dy1 + 1);
            ctx.stroke();
          });
        }
        for (let i = 0; i < 20; i++) {
          const mx = rng() * S;
          const my = (Math.floor(rng() * 4) * 64 + (rng() - 0.5) * 7 + S) % S;
          const rad = 2.4 + rng() * 3.8;
          drawWrapped(mx, my, 10, S, function (px, py) {
            ctx.fillStyle = 'rgba(166,198,158,0.42)';
            ctx.beginPath();
            ctx.arc(px, py, rad, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      }
      for (let i = 0; i < 260; i++) {
        const gx = Math.floor(rng() * S);
        const gy = Math.floor(rng() * S);
        const sz = 1 + (rng() < 0.35 ? 1 : 0);
        ctx.fillStyle = rng() < 0.5 ? 'rgba(140,154,168,0.24)' : 'rgba(255,255,255,0.28)';
        ctx.fillRect(gx, gy, sz, sz);
      }
    } else if (style === 'race') {
      // Racing asphalt aggregate + fine tarmac grain (clean neutral luminance, zero cyan conflict)
      const rng = makeTexRng(271828);
      ctx.fillStyle = '#e2e6ea';
      ctx.fillRect(0, 0, S, S);
      if (hasPath) {
        for (let i = 0; i < 24; i++) {
          const cx = rng() * S;
          const cy = rng() * S;
          const r = 14 + rng() * 24;
          const light = rng() < 0.5;
          drawWrapped(cx, cy, r + 2, S, function (px, py) {
            ctx.fillStyle = light ? 'rgba(250,252,255,0.16)' : 'rgba(146,154,164,0.16)';
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      }
      for (let i = 0; i < 42; i++) {
        const bx = Math.floor(rng() * S);
        ctx.fillStyle = rng() < 0.5 ? 'rgba(168,176,186,0.13)' : 'rgba(252,254,255,0.13)';
        ctx.fillRect(bx, 0, 2 + Math.floor(rng() * 3), S);
      }
      for (let i = 0; i < 460; i++) {
        const ax = rng() * S;
        const ay = rng() * S;
        const w = 1.6 + rng() * 2.2;
        const h = 1.4 + rng() * 2.0;
        const pick = rng();
        const col = pick < 0.42
          ? 'rgba(122,130,140,0.46)'
          : pick < 0.72
            ? 'rgba(162,170,180,0.38)'
            : 'rgba(255,255,255,0.52)';
        drawWrapped(ax, ay, 5, S, function (px, py) {
          ctx.fillStyle = col;
          ctx.fillRect(px, py, w, h);
        });
      }
      for (let i = 0; i < 540; i++) {
        const gx = Math.floor(rng() * S);
        const gy = Math.floor(rng() * S);
        ctx.fillStyle = rng() < 0.55 ? 'rgba(108,116,126,0.34)' : 'rgba(246,249,252,0.36)';
        ctx.fillRect(gx, gy, 1.2, 1.2);
      }
    } else if (style === 'sand') {
      // Wind-carved desert sand ripples & rounded pebbles
      const rng = makeTexRng(161803);
      ctx.fillStyle = '#f3ece0';
      ctx.fillRect(0, 0, S, S);
      if (hasPath) {
        const waves = 6;
        const stepY = S / waves;
        for (let w = -1; w <= waves; w++) {
          const baseY = w * stepY + stepY * 0.5;
          ctx.strokeStyle = 'rgba(196,172,138,0.38)';
          ctx.lineWidth = 10;
          ctx.beginPath();
          for (let x = 0; x <= S; x += 8) {
            const ang = (x / S) * Math.PI * 2;
            const wy = baseY + 11 + Math.sin(ang * 2 + w * 0.8) * 6.5 + Math.sin(ang * 4) * 2.0;
            if (x === 0) ctx.moveTo(x, wy);
            else ctx.lineTo(x, wy);
          }
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,253,244,0.62)';
          ctx.lineWidth = 7;
          ctx.beginPath();
          for (let x = 0; x <= S; x += 8) {
            const ang = (x / S) * Math.PI * 2;
            const wy = baseY + Math.sin(ang * 2 + w * 0.8) * 6.5 + Math.sin(ang * 4) * 2.0;
            if (x === 0) ctx.moveTo(x, wy);
            else ctx.lineTo(x, wy);
          }
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,250,0.66)';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
        for (let i = 0; i < 24; i++) {
          const cx = rng() * S;
          const cy = rng() * S;
          const r = 2.0 + rng() * 3.4;
          drawWrapped(cx, cy, 8, S, function (px, py) {
            ctx.fillStyle = 'rgba(166,142,108,0.4)';
            ctx.beginPath();
            ctx.arc(px + 1, py + 1.4, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(222,204,174,0.72)';
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,253,245,0.74)';
            ctx.beginPath();
            ctx.arc(px - r * 0.28, py - r * 0.28, r * 0.36, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      }
      for (let i = 0; i < 320; i++) {
        const gx = Math.floor(rng() * S);
        const gy = Math.floor(rng() * S);
        ctx.fillStyle = rng() < 0.5 ? 'rgba(182,158,122,0.3)' : 'rgba(255,252,240,0.46)';
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    } else if (style === 'snow') {
      // Sparkling crystalline frost swirl & packed snow texture
      const rng = makeTexRng(141421);
      ctx.fillStyle = '#f1f7fc';
      ctx.fillRect(0, 0, S, S);
      if (hasPath) {
        for (let i = 0; i < 26; i++) {
          const cx = rng() * S;
          const cy = rng() * S;
          const r = 16 + rng() * 28;
          const bright = rng() < 0.55;
          drawWrapped(cx, cy, r + 2, S, function (px, py) {
            ctx.fillStyle = bright ? 'rgba(255,255,255,0.44)' : 'rgba(198,224,244,0.34)';
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          });
        }
        ctx.lineCap = 'round';
        for (let i = 0; i < 18; i++) {
          const sx = rng() * S;
          const sy = rng() * S;
          const rad = 12 + rng() * 18;
          const a0 = rng() * Math.PI * 2;
          const sweep = 1.4 + rng() * 1.8;
          drawWrapped(sx, sy, rad + 6, S, function (px, py) {
            ctx.strokeStyle = 'rgba(182,218,242,0.44)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(px, py, rad, a0, a0 + sweep);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,0.68)';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(px - 1, py - 1, rad, a0, a0 + sweep * 0.85);
            ctx.stroke();
          });
        }
        for (let i = 0; i < 38; i++) {
          const sx = rng() * S;
          const sy = rng() * S;
          const arm = 2.6 + rng() * 3.8;
          drawWrapped(sx, sy, 8, S, function (px, py) {
            ctx.fillStyle = 'rgba(176,222,250,0.45)';
            ctx.beginPath();
            ctx.arc(px, py, arm * 0.55, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.92)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(px - arm, py);
            ctx.lineTo(px + arm, py);
            ctx.moveTo(px, py - arm);
            ctx.lineTo(px, py + arm);
            ctx.stroke();
          });
        }
      }
      for (let i = 0; i < 180; i++) {
        ctx.fillStyle = rng() < 0.6 ? 'rgba(255,255,255,0.6)' : 'rgba(174,210,236,0.34)';
        ctx.fillRect(Math.floor(rng() * S), Math.floor(rng() * S), 1.5, 1.5);
      }
    } else if (style === 'brick') {
      // Warm courtyard running-bond masonry
      const rng = makeTexRng(777331);
      ctx.fillStyle = '#c8beb6';
      ctx.fillRect(0, 0, S, S);
      const bw = 64;
      const bh = 32;
      const tones = ['#f0e7df', '#e5d9ce', '#f5ede5', '#dfd2c6', '#ece1d7'];
      for (let row = 0; row < 8; row++) {
        const y = row * bh;
        const off = (row & 1) ? 32 : 0;
        for (let col = -1; col <= 4; col++) {
          const x = col * bw + off;
          if (x + bw < 0 || x > S) continue;
          const idx = ((row * 7) + ((col + 4) % 4) * 3) % tones.length;
          ctx.fillStyle = tones[idx];
          ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);
          ctx.fillStyle = 'rgba(255,250,244,0.62)';
          ctx.fillRect(x + 2, y + 2, bw - 4, 2);
          ctx.fillRect(x + 2, y + 2, 2, bh - 4);
          ctx.fillStyle = 'rgba(144,126,114,0.44)';
          ctx.fillRect(x + 2, y + bh - 4, bw - 4, 2);
          ctx.fillRect(x + bw - 4, y + 2, 2, bh - 4);
        }
      }
      for (let i = 0; i < 240; i++) {
        ctx.fillStyle = rng() < 0.5 ? 'rgba(150,132,118,0.24)' : 'rgba(255,252,246,0.28)';
        ctx.fillRect(Math.floor(rng() * S), Math.floor(rng() * S), 2, 1.5);
      }
    } else if (style === 'wood') {
      // Warm courtyard deck / wood plank grain
      const rng = makeTexRng(554433);
      const plankH = 64;
      const tones = ['#f2eae0', '#e8ddce', '#efe6d9', '#e3d7c6'];
      const joints = [52, 168, 96, 212];
      for (let p = 0; p < 4; p++) {
        const py = p * plankH;
        ctx.fillStyle = tones[p];
        ctx.fillRect(0, py, S, plankH);
        if (hasPath) {
          for (let g = 0; g < 9; g++) {
            const gy = py + 5 + g * 6.4;
            const amp = 1.5 + rng() * 2.2;
            const ph = rng() * Math.PI * 2;
            ctx.strokeStyle = g % 2 === 0 ? 'rgba(170,148,122,0.34)' : 'rgba(255,250,242,0.32)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let x = 0; x <= S; x += 8) {
              const ang = (x / S) * Math.PI * 2;
              const y = gy + Math.sin(ang + ph) * amp + Math.sin(ang * 2 + ph) * (amp * 0.35);
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }
        ctx.fillStyle = 'rgba(255,250,242,0.58)';
        ctx.fillRect(0, py + 2, S, 2);
        ctx.fillStyle = 'rgba(136,118,98,0.58)';
        ctx.fillRect(0, py, S, 2);
        const jx = joints[p];
        ctx.fillStyle = 'rgba(136,118,98,0.52)';
        ctx.fillRect(jx, py, 2, plankH);
        if (hasPath) {
          ctx.fillStyle = 'rgba(140,120,98,0.5)';
          const pegs = [jx - 7, jx + 9];
          for (let k = 0; k < pegs.length; k++) {
            const px = (pegs[k] + S) % S;
            ctx.beginPath();
            ctx.arc(px, py + 14, 2.1, 0, Math.PI * 2);
            ctx.arc(px, py + plankH - 14, 2.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    } else if (style === 'metal') {
      // Crisp 4x4 grid of 64x64 beveled tactical / futuristic tiles (= exact 1x1m squares at uvScale 0.25)
      const rng = makeTexRng(909091);
      ctx.fillStyle = '#c2ceda';
      ctx.fillRect(0, 0, S, S);
      const cell = 64;
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 4; gx++) {
          const x = gx * cell;
          const y = gy * cell;
          const alt = ((gx + gy) & 1) === 0;
          ctx.fillStyle = alt ? '#f3f7fb' : '#e6eef5';
          ctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.fillRect(x + 2, y + 2, cell - 4, 2);
          ctx.fillRect(x + 2, y + 2, 2, cell - 4);
          ctx.fillStyle = 'rgba(132,148,166,0.56)';
          ctx.fillRect(x + 2, y + cell - 4, cell - 4, 2);
          ctx.fillRect(x + cell - 4, y + 2, 2, cell - 4);
          if (typeof ctx.strokeRect === 'function') {
            ctx.strokeStyle = alt ? 'rgba(164,182,200,0.34)' : 'rgba(148,168,188,0.38)';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 7.5, y + 7.5, cell - 15, cell - 15);
          }
          ctx.fillStyle = 'rgba(146,166,186,0.46)';
          ctx.fillRect(x + 5, y + 5, 2, 2);
          ctx.fillRect(x + cell - 7, y + 5, 2, 2);
          ctx.fillRect(x + 5, y + cell - 7, 2, 2);
          ctx.fillRect(x + cell - 7, y + cell - 7, 2, 2);
        }
      }
      for (let i = 0; i < 200; i++) {
        const bx = Math.floor(rng() * S);
        const by = Math.floor(rng() * S);
        ctx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(142,158,176,0.18)';
        ctx.fillRect(bx, by, 4, 1);
      }
    } else {
      // 'grass' (default): Painterly meadow blades, clover tufts & soft organic soil stipple
      const rng = makeTexRng(424242);
      ctx.fillStyle = '#edf3e8';
      ctx.fillRect(0, 0, S, S);
      if (hasPath) {
        for (let i = 0; i < 40; i++) {
          const cx = rng() * S;
          const cy = rng() * S;
          const r = 16 + rng() * 26;
          const warm = rng() < 0.5;
          drawWrapped(cx, cy, r + 2, S, function (px, py) {
            ctx.fillStyle = warm ? 'rgba(255,255,242,0.24)' : 'rgba(190,212,182,0.25)';
            ctx.beginPath();
            ctx.arc(px, py, r, 0, Math.PI * 2);
            ctx.fill();
          });
        }
        ctx.lineCap = 'round';
        for (let i = 0; i < 78; i++) {
          const gx = rng() * S;
          const gy = rng() * S;
          const blades = 3 + (rng() < 0.45 ? 1 : 0);
          const lean = (rng() - 0.5) * 5;
          const darkTuft = rng() < 0.56;
          drawWrapped(gx, gy, 16, S, function (px, py) {
            ctx.strokeStyle = darkTuft ? 'rgba(154,186,144,0.46)' : 'rgba(255,255,238,0.56)';
            ctx.lineWidth = darkTuft ? 1.8 : 1.5;
            for (let b = 0; b < blades; b++) {
              const bx = px + (b - (blades - 1) * 0.5) * 3.2;
              const h = 7 + ((b * 3 + i) % 6);
              const tipX = bx + lean + (b - (blades - 1) * 0.5) * 2.2;
              ctx.beginPath();
              ctx.moveTo(bx, py);
              if (typeof ctx.quadraticCurveTo === 'function') {
                ctx.quadraticCurveTo(bx + lean * 0.4, py - h * 0.55, tipX, py - h);
              } else {
                ctx.lineTo(tipX, py - h);
              }
              ctx.stroke();
            }
          });
        }
        for (let i = 0; i < 16; i++) {
          const cx = rng() * S;
          const cy = rng() * S;
          const r = 3.0 + rng() * 1.6;
          const rot = rng() * Math.PI * 2;
          drawWrapped(cx, cy, 12, S, function (px, py) {
            ctx.fillStyle = 'rgba(158,192,150,0.44)';
            for (let k = 0; k < 3; k++) {
              const a = rot + (k * Math.PI * 2) / 3;
              ctx.beginPath();
              ctx.arc(px + Math.cos(a) * (r * 0.88), py + Math.sin(a) * (r * 0.88), r, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = 'rgba(250,255,238,0.58)';
            ctx.beginPath();
            ctx.arc(px, py, r * 0.45, 0, Math.PI * 2);
            ctx.fill();
          });
        }
        for (let i = 0; i < 8; i++) {
          const fx = rng() * S;
          const fy = rng() * S;
          drawWrapped(fx, fy, 6, S, function (px, py) {
            ctx.fillStyle = 'rgba(255,250,224,0.62)';
            ctx.beginPath();
            ctx.arc(px, py, 2.2, 0, Math.PI * 2);
            ctx.fill();
          });
        }
      }
      for (let i = 0; i < 280; i++) {
        const sx = Math.floor(rng() * S);
        const sy = Math.floor(rng() * S);
        const pick = rng();
        ctx.fillStyle = pick < 0.48
          ? 'rgba(176,184,158,0.28)'
          : pick < 0.8
            ? 'rgba(255,253,238,0.34)'
            : 'rgba(148,176,142,0.26)';
        ctx.fillRect(sx, sy, 1.8, 1.8);
      }
    }
  } catch (e) { /* keep partial canvas in minimal headless mocks */ }
  return c;
}

function patchWorldGroundUV(material) {
  if (!material || (material.userData && material.userData.usesWorldUv)) return material;
  const own = (k) => Object.prototype.hasOwnProperty.call(material, k);
  const prevCompile = own('onBeforeCompile') && typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
  const prevKeyFn = own('customProgramCacheKey') && typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey : null;
  let prevKeyStr = '';
  if (prevKeyFn) {
    try { prevKeyStr = String(prevKeyFn.call(material)); } catch (e) { prevKeyStr = ''; }
  }
  material.userData = material.userData || {};
  material.userData.usesWorldUv = true;
  material.customProgramCacheKey = () => prevKeyStr + '|sc-world-ground-uv-v1';
  material.onBeforeCompile = (shader, glRenderer) => {
    if (prevCompile) {
      try { prevCompile.call(material, shader, glRenderer); } catch (e) { /* keep base */ }
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      [
        '#include <worldpos_vertex>',
        '#ifdef USE_MAP',
        '  vec4 scFloorWp = vec4( transformed, 1.0 );',
        '  #ifdef USE_INSTANCING',
        '    scFloorWp = instanceMatrix * scFloorWp;',
        '  #endif',
        '  scFloorWp = modelMatrix * scFloorWp;',
        '  vec2 scFloorUv = abs( normal.y ) > 0.5 ? scFloorWp.xz : vec2( scFloorWp.x + scFloorWp.z, scFloorWp.y );',
        '  vMapUv = ( mapTransform * vec3( scFloorUv * 0.25, 1.0 ) ).xy;',
        '#endif',
      ].join('\n')
    );
  };
  return material;
}

function ensureGeometryUVs(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return geo;
  const pos = geo.attributes.position;
  const vc = pos.count;
  if (vc <= 0) return geo;
  if (geo.attributes.uv && geo.attributes.uv.count === vc) return geo;

  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const minX = bb ? bb.min.x : 0;
  const minY = bb ? bb.min.y : 0;
  const minZ = bb ? bb.min.z : 0;
  const szX = bb ? (bb.max.x - bb.min.x) : 1;
  const szY = bb ? (bb.max.y - bb.min.y) : 1;
  const szZ = bb ? (bb.max.z - bb.min.z) : 1;
  const maxDim = Math.max(szX, szY, szZ, 0.25);
  const uvScale = maxDim <= 1.4 ? (1 / maxDim) : (1 / Math.min(maxDim, 2.0));
  const norm = geo.attributes.normal;
  const uvs = new Float32Array(vc * 2);

  for (let i = 0; i < vc; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nx = 0, ny = 1, nz = 0;
    if (norm && i < norm.count) {
      nx = Math.abs(norm.getX(i));
      ny = Math.abs(norm.getY(i));
      nz = Math.abs(norm.getZ(i));
    }
    let u, v;
    if (ny >= nx && ny >= nz) {
      u = (x - minX) * uvScale;
      v = (z - minZ) * uvScale;
    } else if (nx >= nz) {
      u = (z - minZ) * uvScale;
      v = (y - minY) * uvScale;
    } else {
      u = (x - minX) * uvScale;
      v = (y - minY) * uvScale;
    }
    uvs[i * 2] = Number.isFinite(u) ? u : 0;
    uvs[i * 2 + 1] = Number.isFinite(v) ? v : 0;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// ---------------------------------------------------------------------------
// Planetfolk/Dog Balls 4x4 Bayer Dither Occlusion Cutaway & 8-Style Shader Engine
// ---------------------------------------------------------------------------

export const VISUAL_STYLE_DEFS = {
  planetfolk: { index: 0, outline: 0.0, sat: 1.0, warmth: 0.0, pixelScale: 1, contrast: 1.0, vignette: 0.0, glow: 0.0, posterize: 0, exposure: 1.08 },
  anime:      { index: 1, outline: 0.65, sat: 1.28, warmth: 0.06, pixelScale: 1, contrast: 1.08, vignette: 0.08, glow: 0.28, posterize: 4, exposure: 1.14 },
  retro64:    { index: 2, outline: 0.0, sat: 1.12, warmth: 0.05, pixelScale: 3, contrast: 1.08, vignette: 0.16, glow: 0.0, posterize: 12, exposure: 1.06 },
  gameboy:    { index: 3, outline: 0.25, sat: 0.0, warmth: 0.0, pixelScale: 4, contrast: 1.14, vignette: 0.14, glow: 0.0, posterize: 4, exposure: 1.04 },
  neon:       { index: 4, outline: 0.45, sat: 1.42, warmth: -0.1, pixelScale: 1, contrast: 1.24, vignette: 0.34, glow: 0.72, posterize: 0, exposure: 1.12 },
  watercolor: { index: 5, outline: 0.32, sat: 0.88, warmth: 0.18, pixelScale: 1, contrast: 0.94, vignette: 0.22, glow: 0.18, posterize: 0, exposure: 1.14 },
  noir:       { index: 6, outline: 0.48, sat: 0.0, warmth: 0.02, pixelScale: 1, contrast: 1.38, vignette: 0.46, glow: 0.12, posterize: 0, exposure: 1.05 },
  dreamy:     { index: 7, outline: 0.18, sat: 1.08, warmth: 0.22, pixelScale: 1, contrast: 0.96, vignette: 0.24, glow: 0.68, posterize: 0, exposure: 1.18 },
};

export function createStyleUniforms() {
  return {
    uStyleMode: { value: 0 },
    uStyleP1: { value: new THREE.Vector4(0, 1, 0, 1) },
    uStyleP2: { value: new THREE.Vector4(1, 0, 0, 0) },
    uStyleRes: { value: new THREE.Vector4(1 / 800, 1 / 600, 800, 600) },
  };
}

const _soulPatchState = new WeakMap();

export function patchSoulMaterial(material, styleUniforms, cutUniforms, enableCutaway = false) {
  if (!material) return material;
  let state = _soulPatchState.get(material);
  if (state) {
    if (enableCutaway && cutUniforms && !state.cut) {
      state.cut = true;
      state.cutUniforms = cutUniforms;
      material.needsUpdate = true;
    }
    if (styleUniforms && !state.styleUniforms) {
      state.styleUniforms = styleUniforms;
      material.needsUpdate = true;
    }
    return material;
  }

  const own = (k) => Object.prototype.hasOwnProperty.call(material, k);
  const prevCompile = own('onBeforeCompile') && typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
  const prevKeyFn = own('customProgramCacheKey') && typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey : null;
  let prevKeyStr = '';
  if (prevKeyFn) {
    try { prevKeyStr = String(prevKeyFn.call(material)); } catch (e) { prevKeyStr = ''; }
  }
  state = {
    prevKeyStr,
    prevCompile,
    styleUniforms: styleUniforms || null,
    cutUniforms: cutUniforms || null,
    cut: Boolean(enableCutaway && cutUniforms),
  };
  _soulPatchState.set(material, state);

  material.customProgramCacheKey = () => (
    state.prevKeyStr + '|sc-style-v21' + (state.styleUniforms ? '' : '-ns') + (state.cut ? '-cut' : '')
  );

  material.onBeforeCompile = (shader, glRenderer) => {
    if (state.prevCompile) {
      try { state.prevCompile.call(material, shader, glRenderer); } catch (e) { /* keep base compile */ }
    }
    const sUnif = state.styleUniforms;
    const cUnif = state.cut ? state.cutUniforms : null;
    const useCut = Boolean(state.cut && cUnif);
    if (sUnif) {
      shader.uniforms.uStyleMode = sUnif.uStyleMode;
      shader.uniforms.uStyleP1 = sUnif.uStyleP1;
      shader.uniforms.uStyleP2 = sUnif.uStyleP2;
      shader.uniforms.uStyleRes = sUnif.uStyleRes;
    }
    if (useCut) {
      shader.uniforms.uCutA = cUnif.uCutA;
      shader.uniforms.uCutAB = cUnif.uCutAB;
      shader.uniforms.uCutP = cUnif.uCutP;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec4 uCutA;',
            'uniform vec4 uCutAB;',
            'varying vec4 vCut;',
          ].join('\n')
        )
        .replace(
          '#include <worldpos_vertex>',
          [
            '#include <worldpos_vertex>',
            'vec4 scCutWp = vec4( transformed, 1.0 );',
            '#ifdef USE_INSTANCING',
            '  scCutWp = instanceMatrix * scCutWp;',
            '#endif',
            'scCutWp = modelMatrix * scCutWp;',
            'vec3 scCutRel = scCutWp.xyz - uCutA.xyz;',
            'float scCutAlong = dot( scCutRel, uCutAB.xyz ) * uCutA.w;',
            'vCut = vec4( scCutRel - uCutAB.xyz * scCutAlong, scCutAlong );',
          ].join('\n')
        );
    }

    const cutDecl = useCut
      ? [
          'uniform vec4 uCutAB;',
          'uniform vec4 uCutP;',
          'varying vec4 vCut;',
        ].join('\n')
      : '';

    const cutFrag = useCut
      ? [
          'if ( uCutP.z > 0.01 ) {',
          '  float cutT = clamp( vCut.w, 0.0, 1.0 );',
          '  vec3 cutV = vCut.xyz + uCutAB.xyz * ( vCut.w - cutT );',
          '  float hole = 1.0 - clamp( ( dot( cutV, cutV ) - uCutP.x ) * uCutP.y, 0.0, 1.0 );',
          '  hole *= clamp( ( 1.0 - vCut.w ) * uCutAB.w * 2.0, 0.0, 1.0 );',
          '  float gone = hole * uCutP.z;',
          '  if ( gone > 0.01 ) {',
          '    vec2 cutP = mod( floor( gl_FragCoord.xy / max( uCutP.w, 1.0 ) ), 4.0 );',
          '    vec2 cutQ = floor( cutP * 0.5 );',
          '    float bayer = fract( cutP.x * 0.5 + cutP.y * cutP.y * 0.75 ) + fract( cutQ.x * 0.5 + cutQ.y * cutQ.y * 0.75 ) * 0.25 + 0.03125;',
          '    if ( gone > bayer ) discard;',
          '  }',
          '}',
        ].join('\n')
      : '';

    const styleFrag = sUnif
      ? [
          'if ( uStyleMode > 0.5 || abs( uStyleP1.y - 1.0 ) > 0.02 || abs( uStyleP1.z ) > 0.02 || abs( uStyleP2.x - 1.0 ) > 0.02 || uStyleP2.y > 0.01 ) {',
          '  vec3 scCol = clamp( gl_FragColor.rgb, 0.0, 1.0 );',
          '  float scLum = dot( scCol, vec3( 0.299, 0.587, 0.114 ) );',
          '  float scRim = 0.0;',
          '  #if defined(STANDARD)',
          '    vec3 scN = normalize( normal );',
          '    vec3 scV = normalize( vViewPosition );',
          '    scRim = 1.0 - clamp( abs( dot( scN, scV ) ), 0.0, 1.0 );',
          '  #endif',
          '  if ( uStyleMode > 0.5 && uStyleMode < 1.5 ) {',
          '    float celQ = clamp( floor( scLum * max( 2.0, uStyleP2.w ) + 0.35 ) / max( 2.0, uStyleP2.w ), 0.05, 1.0 );',
          '    scCol = scCol * ( mix( scLum, celQ, 0.65 ) / max( 0.04, scLum ) );',
          '    scCol += vec3( 0.12, 0.14, 0.18 ) * smoothstep( 0.52, 0.78, scRim ) * uStyleP2.z;',
          '    scCol = mix( scCol, vec3( 0.08, 0.06, 0.13 ), smoothstep( 0.72, 0.90, scRim ) * uStyleP1.x );',
          '  } else if ( uStyleMode >= 1.5 && uStyleMode < 2.5 ) {',
          '    vec2 scBp = mod( floor( gl_FragCoord.xy ), 4.0 );',
          '    vec2 scBq = floor( scBp * 0.5 );',
          '    float scBay = fract( scBp.x * 0.5 + scBp.y * scBp.y * 0.75 ) + fract( scBq.x * 0.5 + scBq.y * scBq.y * 0.75 ) * 0.25;',
          '    float lv = max( 4.0, uStyleP2.w );',
          '    scCol = floor( scCol * lv + ( scBay - 0.5 ) * 0.85 ) / lv;',
          '  } else if ( uStyleMode >= 2.5 && uStyleMode < 3.5 ) {',
          '    vec2 scBp = mod( floor( gl_FragCoord.xy ), 4.0 );',
          '    vec2 scBq = floor( scBp * 0.5 );',
          '    float scBay = fract( scBp.x * 0.5 + scBp.y * scBp.y * 0.75 ) + fract( scBq.x * 0.5 + scBq.y * scBq.y * 0.75 ) * 0.25;',
          '    float ql = clamp( floor( ( scLum + ( scBay - 0.5 ) * 0.24 ) * 3.99 ), 0.0, 3.0 );',
          '    vec3 gb0 = vec3( 0.059, 0.220, 0.059 );',
          '    vec3 gb1 = vec3( 0.188, 0.384, 0.188 );',
          '    vec3 gb2 = vec3( 0.545, 0.675, 0.059 );',
          '    vec3 gb3 = vec3( 0.608, 0.737, 0.059 );',
          '    vec3 gb = ql < 0.5 ? gb0 : ( ql < 1.5 ? gb1 : ( ql < 2.5 ? gb2 : gb3 ) );',
          '    gb = mix( gb, gb0, smoothstep( 0.75, 0.92, scRim ) * uStyleP1.x );',
          '    scCol = gb;',
          '  } else if ( uStyleMode >= 3.5 && uStyleMode < 4.5 ) {',
          '    float scan = 0.94 + 0.06 * sin( gl_FragCoord.y * 1.6 );',
          '    vec3 rimCol = mix( vec3( 0.06, 0.92, 1.0 ), vec3( 1.0, 0.22, 0.82 ), scRim );',
          '    scCol = ( scCol * vec3( 0.68, 0.64, 0.92 ) + rimCol * ( smoothstep( 0.38, 0.85, scRim ) * uStyleP2.z * 0.9 ) ) * scan;',
          '  } else if ( uStyleMode >= 4.5 && uStyleMode < 5.5 ) {',
          '    float paper = fract( sin( dot( floor( gl_FragCoord.xy * 0.5 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );',
          '    scCol = mix( scCol, vec3( 0.98, 0.95, 0.88 ), 0.16 ) * ( 0.95 + paper * 0.09 );',
          '    scCol *= 1.0 - smoothstep( 0.56, 0.90, scRim ) * uStyleP1.x * 0.45;',
          '  } else if ( uStyleMode >= 5.5 && uStyleMode < 6.5 ) {',
          '    float ink = smoothstep( 0.06, 0.92, scLum );',
          '    float grain = fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );',
          '    scCol = mix( vec3( 0.07, 0.08, 0.11 ), vec3( 0.90, 0.92, 0.95 ), ink ) * ( 0.95 + grain * 0.08 );',
          '    scCol = mix( scCol, vec3( 0.03, 0.03, 0.04 ), smoothstep( 0.72, 0.92, scRim ) * uStyleP1.x );',
          '  } else if ( uStyleMode >= 6.5 ) {',
          '    scCol = mix( scCol, vec3( 0.99, 0.86, 0.95 ), 0.18 );',
          '    scCol += vec3( 0.96, 0.76, 0.98 ) * smoothstep( 0.42, 0.86, scRim ) * uStyleP2.z * 0.45;',
          '  }',
          '  float gLum = dot( scCol, vec3( 0.299, 0.587, 0.114 ) );',
          '  if ( uStyleMode < 2.5 || uStyleMode > 3.5 ) {',
          '    scCol = mix( vec3( gLum ), scCol, uStyleP1.y );',
          '    scCol += vec3( uStyleP1.z * 0.14, uStyleP1.z * 0.04, -uStyleP1.z * 0.14 );',
          '  }',
          '  scCol = clamp( ( scCol - 0.5 ) * uStyleP2.x + 0.5, 0.0, 1.0 );',
          '  if ( uStyleP2.y > 0.01 ) {',
          '    vec2 vigUv = gl_FragCoord.xy * uStyleRes.xy - 0.5;',
          '    float vig = 1.0 - dot( vigUv, vigUv ) * uStyleP2.y * 1.45;',
          '    scCol *= clamp( vig, 0.35, 1.0 );',
          '  }',
          '  gl_FragColor.rgb = scCol;',
          '}',
        ].join('\n')
      : '';

    let frag = shader.fragmentShader.replace(
      '#include <common>',
      [
        '#include <common>',
        sUnif ? 'uniform float uStyleMode;\nuniform vec4 uStyleP1;\nuniform vec4 uStyleP2;\nuniform vec4 uStyleRes;' : '',
        cutDecl,
      ].join('\n')
    );
    if (frag.indexOf('#include <dithering_fragment>') >= 0) {
      frag = frag.replace('#include <dithering_fragment>', [cutFrag, '#include <dithering_fragment>', styleFrag].join('\n'));
    } else if (frag.indexOf('#include <fog_fragment>') >= 0) {
      frag = frag.replace('#include <fog_fragment>', [cutFrag, '#include <fog_fragment>', styleFrag].join('\n'));
    }
    shader.fragmentShader = frag;
  };
  return material;
}

function createCutawayUniforms() {
  return {
    uCutA: { value: new THREE.Vector4(0, 6, 0, 1) },
    uCutAB: { value: new THREE.Vector4(0, -1, 0, 1) },
    uCutP: { value: new THREE.Vector4(0.75, 0.5, 0, 1) },
  };
}

// ---------------------------------------------------------------------------
// Shared MaterialPool (vertex-colored pooled materials, patched once)
// ---------------------------------------------------------------------------

class MaterialPool {
  constructor(styleUniforms, cutUniforms) {
    this.styleUniforms = styleUniforms;
    this.cutUniforms = cutUniforms;
    this.cache = new Map();
    this._groundTexCache = new Map();
  }

  getProceduralGroundTexture(kind) {
    const key = resolveGroundDetailKind('', kind);
    const cached = this._groundTexCache.get(key);
    if (cached) return cached;
    const cv = makeProceduralGroundCanvas(key);
    let tex;
    if (cv) {
      tex = new THREE.CanvasTexture(cv);
    } else {
      const data = new Uint8Array(64);
      for (let i = 0; i < 64; i += 4) {
        data[i] = 240; data[i + 1] = 242; data[i + 2] = 238; data[i + 3] = 255;
      }
      tex = new THREE.DataTexture(data, 4, 4, THREE.RGBAFormat, THREE.UnsignedByteType);
    }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.userData.cachedModelTexture = true;
    tex.userData.isProceduralGround = true;
    tex.userData.groundKind = key;
    tex.needsUpdate = true;
    this._groundTexCache.set(key, tex);
    return tex;
  }

  get(bucket, emissiveHex, isOccluder, doubleSided, emissiveIntensity, mapTex, texKey) {
    const emHex = emissiveHex ? String(emissiveHex).toLowerCase() : '0';
    const emInt = emissiveHex ? Math.round((Number(emissiveIntensity) || 0.26) * 100) : 0;
    const tKey = mapTex ? String(texKey || mapTex.uuid || 'tex') : '0';
    const key = bucket + '|' + emHex + '|' + emInt + '|' + (isOccluder ? 1 : 0) + '|' + (doubleSided ? 1 : 0) + '|' + tKey;
    const existing = this.cache.get(key);
    if (existing) {
      if (mapTex && existing.map !== mapTex) {
        existing.map = mapTex;
        existing.needsUpdate = true;
      }
      return existing;
    }

    let mat;
    if (bucket === 'water') {
      mat = new THREE.MeshStandardMaterial({
        color: '#2c93d1',
        roughness: 0.2,
        metalness: 0.14,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
    } else if (bucket === 'skirt') {
      mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        vertexColors: true,
        fog: true,
        toneMapped: false,
        side: THREE.FrontSide,
      });
    } else if (bucket === 'terrain') {
      mat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.02,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
    } else {
      const opts = {
        color: '#ffffff',
        vertexColors: true,
        roughness: bucket === 'metal' ? 0.35 : bucket === 'gem' ? 0.3 : 0.74,
        metalness: bucket === 'metal' ? 0.35 : bucket === 'gem' ? 0.2 : 0.04,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      };
      if (mapTex) {
        opts.map = mapTex;
      }
      if (bucket === 'transparent') {
        opts.transparent = true;
        opts.opacity = 0.88;
      }
      if (emissiveHex && emHex !== '0') {
        opts.emissive = new THREE.Color(emissiveHex);
        opts.emissiveIntensity = emInt / 100;
      }
      mat = new THREE.MeshStandardMaterial(opts);
    }

    patchSoulMaterial(mat, this.styleUniforms, this.cutUniforms, Boolean(isOccluder));
    mat.userData.sharedMaterial = true;
    this.cache.set(key, mat);
    return mat;
  }

  getForToyKind(kind, effectiveColor, isOccluder, mapTex, texKey) {
    if (kind === 'crystal' || kind === 'star' || kind === 'sparkles' || kind === 'torch') {
      return this.get('gem', effectiveColor, isOccluder, false, kind === 'sparkles' ? 0.55 : 0.26, mapTex, texKey);
    }
    if (kind === 'coin' || kind === 'key' || kind === 'sword' || kind === 'shield' || kind === 'spike') {
      return this.get('metal', 0, isOccluder, false, 0, mapTex, texKey);
    }
    if (kind === 'ghost') {
      return this.get('transparent', effectiveColor, isOccluder, false, 0.16, mapTex, texKey);
    }
    return this.get('matte', 0, isOccluder, false, 0, mapTex, texKey);
  }

  dispose() {
    this.cache.forEach((m) => { try { m.dispose(); } catch (e) {} });
    this.cache.clear();
    if (this._groundTexCache) {
      this._groundTexCache.forEach((t) => { try { t.dispose(); } catch (e) {} });
      this._groundTexCache.clear();
    }
  }
}

// ---------------------------------------------------------------------------
// Auto-Batching InstancedMesh Manager (Power-of-Two Pools + Picking + Bounds)
// ---------------------------------------------------------------------------

class BatchManager {
  constructor(parentGroup, materialPool, isXbox) {
    this.root = new THREE.Group();
    this.root.name = 'soulcode-batches';
    if (parentGroup) parentGroup.add(this.root);
    this.materialPool = materialPool;
    this.isXbox = Boolean(isXbox);
    this.pools = new Map(); // key -> { mesh, capacity, geo, mat, ids, activeCount, isStatic }
    this.objectMap = new Map(); // id -> { pool, instanceId, geo }
    this._instMat = new THREE.Matrix4();
    this.batchedCount = 0;
    this.activeBatches = 0;
    this._ringPool = null;
    this._ringGeo = null;
    this._ringMat = null;
  }

  canBatch(o) {
    if (!o || !o.kind) return false;
    return !UNBATCHED_KINDS[o.kind];
  }

  _ensurePool(key, kind, effectiveColor, extraKey, needed, mapTex, texKey) {
    const isOccluder = OCCLUDER_SET.has(kind);
    let entry = this.pools.get(key);
    const reqCap = nextPow2(Math.max(4, needed));
    if (entry && entry.capacity >= needed) {
      if (mapTex && entry.geo) ensureGeometryUVs(entry.geo);
      return entry;
    }

    const isNewPool = !entry;
    const geo = entry ? entry.geo : buildMergedToyGeometry(kind, effectiveColor, extraKey);
    if (mapTex) ensureGeometryUVs(geo);
    if (isNewPool) retainToyGeometry(geo);
    const mat = entry ? entry.mat : this.materialPool.getForToyKind(kind, effectiveColor, isOccluder, mapTex, texKey);
    if (entry && entry.mesh) {
      this.root.remove(entry.mesh);
      entry.mesh.dispose();
    }
    const mesh = new THREE.InstancedMesh(geo, mat, reqCap);
    mesh.castShadow = !this.isXbox;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // Prevent stale origin-sphere culling on dynamic instances
    mesh.userData.batched = true;
    mesh.userData.batchKey = key;
    mesh.userData.instanceIds = [];
    mesh.count = 0;
    mesh.visible = false;
    this.root.add(mesh);

    entry = {
      key,
      kind,
      mesh,
      capacity: reqCap,
      geo,
      mat,
      ids: mesh.userData.instanceIds,
      activeCount: 0,
    };
    this.pools.set(key, entry);
    return entry;
  }

  _ensureCrystalRingPool(needed) {
    if (this._ringPool && this._ringPool.capacity >= needed) return this._ringPool;
    const reqCap = nextPow2(Math.max(4, needed));
    if (!this._ringGeo) {
      this._ringGeo = new THREE.RingGeometry(0.28, 0.38, 18);
      this._ringGeo.rotateX(-Math.PI / 2);
      this._ringGeo.userData.sharedToyGeo = true;
    }
    if (!this._ringMat) {
      this._ringMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      patchSoulMaterial(this._ringMat, this.materialPool.styleUniforms, this.materialPool.cutUniforms, false);
      this._ringMat.userData.sharedMaterial = true;
    }
    if (this._ringPool && this._ringPool.mesh) {
      this.root.remove(this._ringPool.mesh);
      this._ringPool.mesh.dispose();
    }
    const mesh = new THREE.InstancedMesh(this._ringGeo, this._ringMat, reqCap);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    this.root.add(mesh);
    this._ringPool = { mesh, capacity: reqCap };
    return this._ringPool;
  }

  syncObjects(objects, t, simulation, isPlanet, hiddenIds, resolveTexture) {
    this.objectMap.clear();
    this.batchedCount = 0;
    this.activeBatches = 0;

    // Group visible eligible objects by (kind, effectiveColor, extraKey, textureAssetId, isOccluder)
    const buckets = new Map();
    const crystalRings = [];

    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (!o || o.removed || o.visible === false) continue;
      if (hiddenIds && hiddenIds.has(o.id)) continue;
      if (!this.canBatch(o)) continue;

      const effCol = getEffectiveToyColor(o);
      const extraKey = getToyExtraKey(o);
      const isOcc = OCCLUDER_SET.has(o.kind) ? 1 : 0;
      const rawTexId = (o.textureAssetId && typeof o.textureAssetId === 'string') ? o.textureAssetId : '';
      const mapTex = (rawTexId && typeof resolveTexture === 'function') ? resolveTexture(rawTexId) : null;
      const texKey = mapTex ? (rawTexId + '@' + (mapTex.userData && mapTex.userData._ver ? mapTex.userData._ver : 0)) : '';
      const key = o.kind + '|' + effCol + '|' + extraKey + '|' + texKey + '|' + isOcc;
      let list = buckets.get(key);
      if (!list) {
        list = { kind: o.kind, effCol, extraKey, mapTex, texKey, items: [] };
        buckets.set(key, list);
      }
      list.items.push(o);
    }

    // Hide pools not used this frame
    this.pools.forEach((entry, key) => {
      if (!buckets.has(key)) {
        entry.activeCount = 0;
        entry.ids.length = 0;
        entry.mesh.count = 0;
        entry.mesh.visible = false;
        entry.mesh.boundingBox = null;
        entry.mesh.boundingSphere = null;
      }
    });

    // Populate active instance matrices + accurate bounding volumes
    buckets.forEach((bkt, key) => {
      const items = bkt.items;
      const entry = this._ensurePool(key, bkt.kind, bkt.effCol, bkt.extraKey, items.length, bkt.mapTex, bkt.texKey);
      const mesh = entry.mesh;
      const ids = entry.ids;
      ids.length = items.length;

      if (!entry.geo.boundingBox) entry.geo.computeBoundingBox();
      if (!entry.geo.boundingSphere) entry.geo.computeBoundingSphere();
      const geoBox = entry.geo.boundingBox;
      const geoR = (entry.geo.boundingSphere && entry.geo.boundingSphere.radius) || 1.2;
      if (!mesh.boundingBox) mesh.boundingBox = new THREE.Box3();
      mesh.boundingBox.makeEmpty();

      for (let idx = 0; idx < items.length; idx++) {
        const o = items[idx];
        const baseScale = o.scale || 1;
        const px = o.x;
        const py = o.y || 0;
        const pz = o.z;
        let sx = baseScale;
        let sy = baseScale;
        let sz = baseScale;
        const baseRotY = o.angle !== undefined ? o.angle : (o.rotation || 0);
        let spinDelta = 0;
        let bobOffset = 0;

        if (o.kind === 'crystal') {
          if (simulation) {
            bobOffset = Math.sin(t * 1.6 + px + pz) * 0.12;
            spinDelta = t * 0.5;
          }
          crystalRings.push({ x: o.x, y: o.y || 0, z: o.z, scale: baseScale, color: bkt.effCol });
        } else if (simulation && (o.kind === 'coin' || o.kind === 'star')) {
          spinDelta = t * 1.5;
          bobOffset = Math.sin(t * 2.4 + px + pz) * 0.06;
        } else if (simulation && (o.kind === 'heart' || o.kind === 'key')) {
          spinDelta = t * 0.9;
          bobOffset = Math.sin(t * 2.0 + px) * 0.05;
        }

        if (o.kind === 'slime') {
          sy = baseScale * (1 + Math.sin(t * 3 + o.x) * 0.05);
        } else if (o.animState === 'jump' || o.animState === 'dash') {
          sy = baseScale * 1.12;
          sx = sz = baseScale * 0.92;
        } else if (o.animState === 'run') {
          sy = baseScale * (1 + Math.abs(Math.sin(t * 12)) * 0.06);
        } else if (o.animState === 'hurt' || (o.hitFlash && o.hitFlash > 0)) {
          sx = sz = baseScale * 1.1;
          sy = baseScale * 0.88;
        }

        if (isPlanet) {
          buildPlanetBasisQuat(_tmpQ1, px, py, pz, o._fwd, baseRotY, spinDelta);
          if (bobOffset !== 0) {
            const rl = Math.hypot(px, py, pz) || 1;
            _tmpV4.set(px + (px / rl) * bobOffset, py + (py / rl) * bobOffset, pz + (pz / rl) * bobOffset);
          } else {
            _tmpV4.set(px, py, pz);
          }
        } else {
          _tmpV4.set(px, py + bobOffset, pz);
          _tmpE1.set(0, baseRotY + spinDelta, 0, 'YXZ');
          _tmpQ1.setFromEuler(_tmpE1);
        }

        _tmpS1.set(sx, sy, sz);
        _tmpM1.compose(_tmpV4, _tmpQ1, _tmpS1);
        mesh.setMatrixAt(idx, _tmpM1);
        ids[idx] = o.id;

        if (geoBox && !geoBox.isEmpty()) {
          _tmpBox.copy(geoBox).applyMatrix4(_tmpM1);
          mesh.boundingBox.union(_tmpBox);
        } else {
          const pad = geoR * Math.max(sx, sy, sz) + 0.5;
          _tmpBox.min.set(_tmpV4.x - pad, _tmpV4.y - pad, _tmpV4.z - pad);
          _tmpBox.max.set(_tmpV4.x + pad, _tmpV4.y + pad, _tmpV4.z + pad);
          mesh.boundingBox.union(_tmpBox);
        }

        this.objectMap.set(o.id, {
          pool: entry,
          instanceId: idx,
          geo: entry.geo,
        });
      }

      mesh.count = items.length;
      mesh.visible = items.length > 0;
      mesh.instanceMatrix.needsUpdate = true;

      // Update boundingBox & boundingSphere so Raycaster picking never early-rejects tall/scaled instances!
      if (mesh.boundingBox.isEmpty()) {
        mesh.boundingBox.min.set(0, 0, 0);
        mesh.boundingBox.max.set(0, 0, 0);
      }
      if (!mesh.boundingSphere) mesh.boundingSphere = new THREE.Sphere();
      mesh.boundingBox.getBoundingSphere(mesh.boundingSphere);

      entry.activeCount = items.length;
      this.batchedCount += items.length;
      this.activeBatches += 1;
    });

    // Update optional single shared InstancedMesh for all crystal ground rings
    if (crystalRings.length > 0) {
      const rp = this._ensureCrystalRingPool(crystalRings.length);
      const rMesh = rp.mesh;
      for (let i = 0; i < crystalRings.length; i++) {
        const cr = crystalRings[i];
        if (isPlanet) {
          const rl = Math.hypot(cr.x, cr.y, cr.z) || 1;
          const up = _tmpV2.set(cr.x / rl, cr.y / rl, cr.z / rl);
          _tmpQ1.setFromUnitVectors(_unitY, up);
          _tmpV4.set(cr.x + up.x * 0.03, cr.y + up.y * 0.03, cr.z + up.z * 0.03);
        } else {
          _tmpQ1.identity();
          _tmpV4.set(cr.x, cr.y + 0.025, cr.z);
        }
        _tmpS1.set(cr.scale, cr.scale, cr.scale);
        _tmpM1.compose(_tmpV4, _tmpQ1, _tmpS1);
        rMesh.setMatrixAt(i, _tmpM1);
        _tmpCol.set(cr.color || '#69dfef');
        rMesh.setColorAt(i, _tmpCol);
      }
      rMesh.count = crystalRings.length;
      rMesh.visible = true;
      rMesh.instanceMatrix.needsUpdate = true;
      if (rMesh.instanceColor) rMesh.instanceColor.needsUpdate = true;
      rMesh.boundingBox = null;
      rMesh.boundingSphere = null;
      this.activeBatches += 1;
    } else if (this._ringPool && this._ringPool.mesh) {
      this._ringPool.mesh.count = 0;
      this._ringPool.mesh.visible = false;
      this._ringPool.mesh.boundingBox = null;
      this._ringPool.mesh.boundingSphere = null;
    }
  }

  getActiveMeshes() {
    const out = [];
    this.pools.forEach((entry) => {
      if (entry.mesh && entry.mesh.visible && entry.activeCount > 0) out.push(entry.mesh);
    });
    return out;
  }

  getSelectionBox(objectId, outBox) {
    const info = this.objectMap.get(objectId);
    if (!info || !info.geo || !info.pool || !info.pool.mesh) return false;
    if (!info.geo.boundingBox) info.geo.computeBoundingBox();
    info.pool.mesh.getMatrixAt(info.instanceId, this._instMat);
    outBox.copy(info.geo.boundingBox).applyMatrix4(this._instMat).expandByScalar(0.07);
    return true;
  }

  clearAll() {
    this.objectMap.clear();
    this.batchedCount = 0;
    this.activeBatches = 0;
    this.pools.forEach((entry) => {
      if (entry.mesh) {
        entry.mesh.count = 0;
        entry.mesh.visible = false;
        entry.mesh.boundingBox = null;
        entry.mesh.boundingSphere = null;
        entry.ids.length = 0;
        entry.activeCount = 0;
      }
    });
    if (this._ringPool && this._ringPool.mesh) {
      this._ringPool.mesh.count = 0;
      this._ringPool.mesh.visible = false;
      this._ringPool.mesh.boundingBox = null;
      this._ringPool.mesh.boundingSphere = null;
    }
  }

  shrinkUnused() {
    const toDelete = [];
    this.pools.forEach((entry, key) => {
      if (entry.activeCount === 0) toDelete.push(key);
    });
    for (let i = 0; i < toDelete.length; i++) {
      const entry = this.pools.get(toDelete[i]);
      if (entry) {
        if (entry.mesh) {
          this.root.remove(entry.mesh);
          entry.mesh.dispose();
        }
        if (entry.geo) releaseToyGeometry(entry.geo);
      }
      this.pools.delete(toDelete[i]);
    }
  }

  dispose() {
    this.pools.forEach((entry) => {
      if (entry.mesh) {
        this.root.remove(entry.mesh);
        entry.mesh.dispose();
      }
      if (entry.geo) releaseToyGeometry(entry.geo);
    });
    this.pools.clear();
    this.objectMap.clear();
    if (this._ringPool && this._ringPool.mesh) {
      this.root.remove(this._ringPool.mesh);
      this._ringPool.mesh.dispose();
      this._ringPool = null;
    }
    if (this._ringGeo) { this._ringGeo.dispose(); this._ringGeo = null; }
    if (this._ringMat) { this._ringMat.dispose(); this._ringMat = null; }
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

// ---------------------------------------------------------------------------
// ChunkMeshManager (16x16 Heightfield Chunks + Shared Border + Ambient Scatter)
// ---------------------------------------------------------------------------

const CHUNK_STRIDE = CHUNK_SIZE + 1; // 17x17 vertices
const CHUNK_VERTS = CHUNK_STRIDE * CHUNK_STRIDE; // 289
let _sharedChunkIndexArray = null;

function getSharedChunkIndexArray() {
  if (_sharedChunkIndexArray) return _sharedChunkIndexArray;
  const idx = new Uint16Array(CHUNK_SIZE * CHUNK_SIZE * 6);
  let p = 0;
  for (let z = 0; z < CHUNK_SIZE; z++) {
    for (let x = 0; x < CHUNK_SIZE; x++) {
      const a = z * CHUNK_STRIDE + x;
      const b = a + 1;
      const c = a + CHUNK_STRIDE;
      const d = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b;
      idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
  }
  _sharedChunkIndexArray = idx;
  return _sharedChunkIndexArray;
}

class ChunkMeshManager {
  constructor(terrainGroup, scatterRoot, materialPool, isXbox) {
    this.terrainGroup = terrainGroup;
    this.scatterRoot = scatterRoot;
    this.materialPool = materialPool;
    this.isXbox = Boolean(isXbox);
    this.chunks = new Map(); // key -> { cx, cz, key, mesh, posArr, normArr, colArr, idxArr, scatter, hasVoidCells }
    this.scatterPools = new Map(); // kind -> { mesh, capacity, geo, mat }
    this.scatterDirty = false;
    this.map = null;
    this.chunkStore = null;
    this.theme = 'forest';
    this.occupiedCells = new Set();
    this.tileOverrides = new Map();
    this.sceneObjectPts = [];
    this._baseStreamR = (detectMemoryTier() === 'low' || this.isXbox || isConsole()) ? 2 : 3;
    this._streamR = this._baseStreamR;
    this._lastAnchorKey = '';
  }

  configure(scene, map, chunkStore) {
    this.clear();
    this.map = map;
    this.chunkStore = chunkStore || new ChunkStore(map);
    this.theme = (scene && scene.theme) || 'forest';
    this._baseStreamR = (detectMemoryTier() === 'low' || this.isXbox || isConsole()) ? 2 : 3;
    const memStats = memoryManager.getStats();
    if (!memStats || memStats.ratio < 0.85) {
      this._streamR = this._baseStreamR;
    } else {
      this._streamR = Math.min(this._streamR || this._baseStreamR, this._baseStreamR);
    }
    this._lastAnchorKey = '';

    this.occupiedCells.clear();
    this.tileOverrides.clear();
    const tiles = (map && map.tiles) || [];
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const key = Math.floor(t.x) + ',' + Math.floor(t.z);
      this.occupiedCells.add(key);
      this.tileOverrides.set(key, t.tile);
    }
    const blocks = (map && map.blocks) || [];
    for (let i = 0; i < blocks.length; i++) {
      this.occupiedCells.add(Math.floor(blocks[i].x) + ',' + Math.floor(blocks[i].z));
    }
    this.sceneObjectPts = [];
    const objs = (scene && scene.objects) || [];
    for (let i = 0; i < objs.length; i++) {
      this.sceneObjectPts.push({ x: objs[i].x || 0, z: objs[i].z || 0 });
    }
  }

  _resolveTile(ix, iz) {
    const store = this.chunkStore;
    if (store) {
      if (typeof store.getPaintedTile === 'function') {
        const painted = store.getPaintedTile(ix, iz);
        if (painted) return painted;
      } else {
        const tcx = Math.floor(ix / CHUNK_SIZE);
        const tcz = Math.floor(iz / CHUNK_SIZE);
        const ch = store.getChunk(tcx, tcz, false);
        if (ch) {
          const tlx = ix - tcx * CHUNK_SIZE;
          const tlz = iz - tcz * CHUNK_SIZE;
          const tIdx = ch.t[tlz * CHUNK_SIZE + tlx];
          if (tIdx > 0) {
            const painted = indexToTile(tIdx);
            if (painted) return painted;
          }
        }
      }
    }
    const ov = this.tileOverrides.get(ix + ',' + iz);
    if (ov) return ov;
    return (store ? store.getTile(ix, iz) : null) || (this.map && this.map.tileset) || 'grass';
  }

  _buildChunkData(cx, cz, reuse) {
    const pos = (reuse && reuse.posArr) || memoryManager.poolBuffer('f32', CHUNK_VERTS * 3);
    const norm = (reuse && reuse.normArr) || memoryManager.poolBuffer('f32', CHUNK_VERTS * 3);
    const col = (reuse && reuse.colArr) || memoryManager.poolBuffer('f32', CHUNK_VERTS * 3);
    const uv = (reuse && reuse.uvArr) || memoryManager.poolBuffer('f32', CHUNK_VERTS * 2);
    const idxArr = (reuse && reuse.idxArr) || memoryManager.poolBuffer('u16', CHUNK_SIZE * CHUNK_SIZE * 6);

    const store = this.chunkStore;
    const map = this.map;
    const isInf = map && map.worldShape === 'infinite';
    const halfW = map ? map.width * 0.5 : 32;
    const halfD = map ? map.depth * 0.5 : 32;
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const seed = (map && Number.isFinite(Number(map.seed)) ? (Number(map.seed) >>> 0) : 1337);
    const fallbackTile = (map && map.tileset) || 'grass';
    const uvScale = 0.25;

    const stoneCol = _tmpCol2.set('#74838d');

    for (let lz = 0; lz < CHUNK_STRIDE; lz++) {
      const wz = z0 + lz;
      const czClamped = isInf ? wz : clamp(wz, -halfD, halfD);
      for (let lx = 0; lx < CHUNK_STRIDE; lx++) {
        const wx = x0 + lx;
        const cxClamped = isInf ? wx : clamp(wx, -halfW, halfW);
        const vi = lz * CHUNK_STRIDE + lx;
        const o3 = vi * 3;
        const o2 = vi * 2;

        const h = store.getHeightAtGrid(cxClamped, czClamped);
        pos[o3] = cxClamped;
        pos[o3 + 1] = h;
        pos[o3 + 2] = czClamped;
        uv[o2] = cxClamped * uvScale;
        uv[o2 + 1] = czClamped * uvScale;

        // Shared-border seamless normal from neighbor grid samples
        const hL = store.getHeightAtGrid(cxClamped - 1, czClamped);
        const hR = store.getHeightAtGrid(cxClamped + 1, czClamped);
        const hD = store.getHeightAtGrid(cxClamped, czClamped - 1);
        const hU = store.getHeightAtGrid(cxClamped, czClamped + 1);
        const nx = (hL - hR) * 0.5;
        const ny = 1.0;
        const nz = (hD - hU) * 0.5;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        const nyn = ny / nLen;
        norm[o3] = nx / nLen;
        norm[o3 + 1] = nyn;
        norm[o3 + 2] = nz / nLen;

        const resolvedTile = this._resolveTile(Math.floor(cxClamped), Math.floor(czClamped));
        const colorTile = resolvedTile === 'void' ? fallbackTile : resolvedTile;
        const rgb = getTileLinearRgb(colorTile);
        _tmpCol.setRGB(rgb[0], rgb[1], rgb[2]);

        // Organic micro-variation & gentle slope rock blend
        const micro = worldNoise2D(cxClamped * 0.19, czClamped * 0.19, seed + 17) * 0.06;
        const elevShade = clamp(h * 0.025, -0.06, 0.08);
        _tmpCol.offsetHSL(micro * 0.15, micro * 0.2, micro + elevShade);
        if (nyn < 0.86) {
          const slopeMix = clamp((0.86 - nyn) * 3.2, 0, 0.65);
          _tmpCol.lerp(stoneCol, slopeMix);
        }
        col[o3] = _tmpCol.r;
        col[o3 + 1] = _tmpCol.g;
        col[o3 + 2] = _tmpCol.b;
      }
    }

    // Check for 'void' cells in this chunk so holes are discarded via drawRange + in-place index mutation (zero EBO leak)
    let hasVoid = false;
    for (let lz = 0; lz < CHUNK_SIZE && !hasVoid; lz++) {
      const wz = z0 + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        if (this._resolveTile(x0 + lx, wz) === 'void') {
          hasVoid = true;
          break;
        }
      }
    }
    let drawCount = CHUNK_SIZE * CHUNK_SIZE * 6;
    let indexDirty = false;
    if (hasVoid) {
      let p = 0;
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const wz = z0 + lz;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          if (this._resolveTile(x0 + lx, wz) === 'void') continue;
          const a = lz * CHUNK_STRIDE + lx;
          const b = a + 1;
          const c = a + CHUNK_STRIDE;
          const d = c + 1;
          idxArr[p++] = a; idxArr[p++] = c; idxArr[p++] = b;
          idxArr[p++] = b; idxArr[p++] = c; idxArr[p++] = d;
        }
      }
      drawCount = p;
      indexDirty = true;
    } else if (!reuse || reuse.hasVoidCells) {
      idxArr.set(getSharedChunkIndexArray());
      indexDirty = true;
    }

    // Deterministic ambient scatter (trees, flowers, rocks, bushes)
    const scatter = [];
    if (map && map.decorated !== false && (map.worldShape === 'infinite' || map.worldShape === 'large')) {
      const flatR = (map.hills && Number.isFinite(Number(map.hills.flatRadius))) ? Number(map.hills.flatRadius) : 6;
      const chunkDelta = store.getChunk(cx, cz, false);
      const count = map.worldShape === 'infinite' ? 5 : 3;
      for (let i = 0; i < count; i++) {
        const rx = hashChunk2(cx * 31 + i * 7, cz * 17 + i * 13, seed + 91);
        const rz = hashChunk2(cx * 19 + i * 11, cz * 29 + i * 5, seed + 211);
        const lx = Math.floor(rx * CHUNK_SIZE);
        const lz = Math.floor(rz * CHUNK_SIZE);
        const wx = x0 + lx + 0.5;
        const wz = z0 + lz + 0.5;
        if (!isInf && (wx < -halfW + 1.5 || wx > halfW - 1.5 || wz < -halfD + 1.5 || wz > halfD - 1.5)) continue;
        if (Math.hypot(wx, wz) < Math.max(flatR + 2, 7.5)) continue;
        if (this.occupiedCells.has((x0 + lx) + ',' + (z0 + lz))) continue;
        if (chunkDelta) {
          const ci = lz * CHUNK_SIZE + lx;
          if (chunkDelta.h[ci] !== 0 || chunkDelta.t[ci] !== 0) continue;
        }
        // Avoid colliding with scene objects
        let nearObj = false;
        for (let oi = 0; oi < this.sceneObjectPts.length; oi++) {
          const op = this.sceneObjectPts[oi];
          if (Math.hypot(op.x - wx, op.z - wz) < 2.4) { nearObj = true; break; }
        }
        if (nearObj) continue;

        const biome = this._resolveTile(x0 + lx, z0 + lz) || 'grass';
        if (biome === 'water' || biome === 'lava' || biome === 'void') continue;
        const wy = store.sampleHeight(wx, wz);
        const pick = hashChunk2(cx * 13 + i, cz * 23 + i, seed + 409);
        let kind = 'tree';
        let color = biome === 'snow' ? '#589c8a' : biome === 'sand' ? '#6db36b' : '#3ea875';
        let scale = 0.72 + pick * 0.42;
        if (biome === 'stone') {
          kind = 'rock';
          color = '#8798a6';
          scale = 0.55 + pick * 0.45;
        } else if (biome === 'sand') {
          kind = pick < 0.65 ? 'rock' : 'bush';
          color = kind === 'rock' ? '#b89f7c' : '#6ea86a';
          scale = 0.55 + pick * 0.35;
        } else {
          if (pick < 0.42) {
            kind = 'tree';
            color = biome === 'snow' ? '#649e96' : '#3ca874';
          } else if (pick < 0.72) {
            kind = 'flower';
            color = pick < 0.56 ? '#ff8fb8' : '#ffd86b';
            scale = 0.75 + (pick - 0.42) * 0.8;
          } else if (pick < 0.88) {
            kind = 'bush';
            color = '#48b37b';
            scale = 0.65 + (pick - 0.72) * 1.4;
          } else {
            kind = 'rock';
            color = '#8899a6';
            scale = 0.55 + (pick - 0.88) * 2.0;
          }
        }
        scatter.push({ kind, color, x: wx, y: wy, z: wz, scale, rot: rx * Math.PI * 2 });
      }
    }

    return { pos, norm, col, uv, idxArr, scatter, hasVoid, drawCount, indexDirty };
  }

  buildChunk(cx, cz) {
    const key = cx + ',' + cz;
    const existing = this.chunks.get(key);
    const data = this._buildChunkData(cx, cz, existing);
    const hasVoidCells = Boolean(data.hasVoid);
    if (existing && existing.mesh) {
      const geo = existing.mesh.geometry;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.normal.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
      if (geo.attributes.uv) geo.attributes.uv.needsUpdate = true;
      else geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
      if (data.indexDirty && geo.index) {
        geo.index.needsUpdate = true;
      }
      geo.setDrawRange(0, data.drawCount);
      existing.hasVoidCells = hasVoidCells;
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      existing.scatter = data.scatter;
      this.scatterDirty = true;
      return existing;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.norm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(data.col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(data.idxArr, 1));
    geo.setDrawRange(0, data.drawCount);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const mat = this.materialPool.get('terrain', 0, false, false, 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.userData.terrain = true;
    mesh.userData.isTerrainChunk = true;
    mesh.userData.chunkKey = key;
    this.terrainGroup.add(mesh);

    const entry = {
      cx, cz, key, mesh,
      posArr: data.pos,
      normArr: data.norm,
      colArr: data.col,
      uvArr: data.uv,
      idxArr: data.idxArr,
      scatter: data.scatter,
      hasVoidCells,
    };
    this.chunks.set(key, entry);
    this.scatterDirty = true;
    return entry;
  }

  evictChunk(key) {
    const entry = this.chunks.get(key);
    if (!entry) return;
    if (entry.mesh) {
      this.terrainGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    if (entry.posArr) memoryManager.releaseBuffer(entry.posArr);
    if (entry.normArr) memoryManager.releaseBuffer(entry.normArr);
    if (entry.colArr) memoryManager.releaseBuffer(entry.colArr);
    if (entry.uvArr) memoryManager.releaseBuffer(entry.uvArr);
    if (entry.idxArr) memoryManager.releaseBuffer(entry.idxArr);
    this.chunks.delete(key);
    this.scatterDirty = true;
  }

  rebuildDirty(keys) {
    if (!Array.isArray(keys) || !keys.length) return;
    for (let i = 0; i < keys.length; i++) {
      const k = String(keys[i]);
      const parts = k.split(',');
      if (parts.length !== 2) continue;
      const cx = parseInt(parts[0], 10);
      const cz = parseInt(parts[1], 10);
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) continue;
      if (this.chunks.has(k)) {
        this.buildChunk(cx, cz);
      }
    }
    if (this.scatterDirty) this._rebuildScatterBatches();
  }

  updateStream(anchorX, anchorZ, maxPerFrame) {
    if (!this.map || !this.chunkStore) return;
    const isInf = this.map.worldShape === 'infinite';
    const budget = maxPerFrame === undefined ? 2 : maxPerFrame;
    const acx = Math.floor(anchorX / CHUNK_SIZE);
    const acz = Math.floor(anchorZ / CHUNK_SIZE);
    const R = this._streamR;
    const RUnload = R + 1;

    let minCx = acx - R;
    let maxCx = acx + R;
    let minCz = acz - R;
    let maxCz = acz + R;

    if (!isInf) {
      const halfW = this.map.width * 0.5;
      const halfD = this.map.depth * 0.5;
      const bMinCx = Math.floor(-halfW / CHUNK_SIZE);
      const bMaxCx = Math.ceil(halfW / CHUNK_SIZE) - 1;
      const bMinCz = Math.floor(-halfD / CHUNK_SIZE);
      const bMaxCz = Math.ceil(halfD / CHUNK_SIZE) - 1;
      if ((bMaxCx - bMinCx + 1) * (bMaxCz - bMinCz + 1) <= 25) {
        minCx = bMinCx; maxCx = bMaxCx; minCz = bMinCz; maxCz = bMaxCz;
      } else {
        minCx = Math.max(bMinCx, minCx);
        maxCx = Math.min(bMaxCx, maxCx);
        minCz = Math.max(bMinCz, minCz);
        maxCz = Math.min(bMaxCz, maxCz);
      }
    }

    // Evict far chunks (only on infinite or very large maps)
    if (isInf || (this.map.width > 64 || this.map.depth > 64)) {
      const toEvict = [];
      this.chunks.forEach((entry, key) => {
        if (Math.abs(entry.cx - acx) > RUnload || Math.abs(entry.cz - acz) > RUnload) {
          toEvict.push(key);
        }
      });
      for (let i = 0; i < toEvict.length; i++) this.evictChunk(toEvict[i]);
    }

    // Collect missing chunks sorted nearest-first
    const needed = [];
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = cx + ',' + cz;
        if (!this.chunks.has(key)) {
          const dx = cx - acx;
          const dz = cz - acz;
          needed.push({ cx, cz, d2: dx * dx + dz * dz });
        }
      }
    }
    if (needed.length) {
      needed.sort((a, b) => a.d2 - b.d2);
      const buildCount = budget <= 0 ? needed.length : Math.min(budget, needed.length);
      for (let i = 0; i < buildCount; i++) {
        this.buildChunk(needed[i].cx, needed[i].cz);
      }
    }
    if (this.scatterDirty) this._rebuildScatterBatches();
  }

  _rebuildScatterBatches() {
    this.scatterDirty = false;
    const grouped = new Map();
    this.chunks.forEach((entry) => {
      const list = entry.scatter;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const k = s.kind + '|' + s.color;
        let arr = grouped.get(k);
        if (!arr) {
          arr = { kind: s.kind, color: s.color, items: [] };
          grouped.set(k, arr);
        }
        arr.items.push(s);
      }
    });

    this.scatterPools.forEach((p, k) => {
      if (!grouped.has(k)) {
        p.mesh.count = 0;
        p.mesh.visible = false;
        p.mesh.boundingBox = null;
        p.mesh.boundingSphere = null;
      }
    });

    grouped.forEach((grp, key) => {
      let pool = this.scatterPools.get(key);
      const n = grp.items.length;
      if (!pool || pool.capacity < n) {
        const cap = nextPow2(Math.max(8, n));
        const isNewPool = !pool;
        const geo = pool ? pool.geo : buildMergedToyGeometry(grp.kind, grp.color, '');
        if (isNewPool) retainToyGeometry(geo);
        const mat = pool ? pool.mat : this.materialPool.get('matte', 0, OCCLUDER_SET.has(grp.kind), false, 0);
        if (pool && pool.mesh) {
          this.scatterRoot.remove(pool.mesh);
          pool.mesh.dispose();
        }
        const mesh = new THREE.InstancedMesh(geo, mat, cap);
        mesh.castShadow = !this.isXbox && grp.kind === 'tree';
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.ambientScatter = true;
        this.scatterRoot.add(mesh);
        pool = { mesh, capacity: cap, geo, mat };
        this.scatterPools.set(key, pool);
      }
      const mesh = pool.mesh;
      for (let i = 0; i < n; i++) {
        const s = grp.items[i];
        _tmpV4.set(s.x, s.y, s.z);
        _tmpE1.set(0, s.rot, 0, 'YXZ');
        _tmpQ1.setFromEuler(_tmpE1);
        _tmpS1.set(s.scale, s.scale, s.scale);
        _tmpM1.compose(_tmpV4, _tmpQ1, _tmpS1);
        mesh.setMatrixAt(i, _tmpM1);
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingBox = null;
      mesh.boundingSphere = null;
    });
  }

  trimDistant(anchorX, anchorZ, shrinkRadius) {
    if (shrinkRadius !== false && this._streamR > 1) {
      this._streamR = Math.max(1, this._streamR - 1);
    }
    const acx = Math.floor(anchorX / CHUNK_SIZE);
    const acz = Math.floor(anchorZ / CHUNK_SIZE);
    const keepR = this._streamR;
    const toEvict = [];
    this.chunks.forEach((entry, key) => {
      if (Math.abs(entry.cx - acx) > keepR || Math.abs(entry.cz - acz) > keepR) {
        toEvict.push(key);
      }
    });
    for (let i = 0; i < toEvict.length; i++) this.evictChunk(toEvict[i]);
    if (this.scatterDirty) this._rebuildScatterBatches();
  }

  clear() {
    const keys = Array.from(this.chunks.keys());
    for (let i = 0; i < keys.length; i++) this.evictChunk(keys[i]);
    this.scatterPools.forEach((p) => {
      if (p.mesh) {
        this.scatterRoot.remove(p.mesh);
        p.mesh.dispose();
      }
      if (p.geo) releaseToyGeometry(p.geo);
    });
    this.scatterPools.clear();
    this.scatterDirty = false;
  }
}

// ---------------------------------------------------------------------------
// Spherical Planet Mesh Builder (Single 6-face Cube-Sphere + Seam-Synced Normals)
// ---------------------------------------------------------------------------

function buildPlanetGeometry(planet) {
  const res = planet.res;
  const stride = planet.stride;
  const vCount = 6 * stride * stride;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const colors = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices = new Uint16Array(6 * res * res * 6);
  const faceRep = Math.max(2, Math.round(((planet.radius || 18) * Math.PI * 0.5) / 4));

  for (let f = 0; f < 6; f++) {
    for (let iy = 0; iy < stride; iy++) {
      for (let ix = 0; ix < stride; ix++) {
        const vi = (f * stride + iy) * stride + ix;
        uvs[vi * 2] = (ix / res) * faceRep;
        uvs[vi * 2 + 1] = (iy / res) * faceRep;
      }
    }
  }

  let ip = 0;
  for (let f = 0; f < 6; f++) {
    const fBase = f * stride * stride;
    for (let iy = 0; iy < res; iy++) {
      for (let ix = 0; ix < res; ix++) {
        const a = fBase + iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // Outward CCW winding matching faceUVToDir
        indices[ip++] = a; indices[ip++] = b; indices[ip++] = c;
        indices[ip++] = b; indices[ip++] = d; indices[ip++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  updatePlanetGeometryAttributes(geo, planet);
  return geo;
}

function updatePlanetGeometryAttributes(geo, planet) {
  const res = planet.res;
  const stride = planet.stride;
  const posAttr = geo.attributes.position;
  const normAttr = geo.attributes.normal;
  const colAttr = geo.attributes.color;
  const pos = posAttr.array;
  const norm = normAttr.array;
  const col = colAttr.array;
  const dirs = planet._dirs;
  const vCount = 6 * stride * stride;

  // 1) Displaced vertex positions & biome vertex colors
  for (let f = 0; f < 6; f++) {
    for (let iy = 0; iy < stride; iy++) {
      for (let ix = 0; ix < stride; ix++) {
        const vi = (f * stride + iy) * stride + ix;
        const b3 = vi * 3;
        const dx = dirs[b3];
        const dy = dirs[b3 + 1];
        const dz = dirs[b3 + 2];
        const r = planet.vertexRadius(f, iy, ix);
        pos[b3] = dx * r;
        pos[b3 + 1] = dy * r;
        pos[b3 + 2] = dz * r;

        const cix = Math.min(res - 1, ix);
        const ciy = Math.min(res - 1, iy);
        const tile = planet.cellTile(f, ciy, cix);
        const rgb = getTileLinearRgb(tile);
        const elev = r - planet.radius;
        const shade = 1 + clamp(elev * 0.07, -0.14, 0.16);
        col[b3] = clamp(rgb[0] * shade, 0, 1);
        col[b3 + 1] = clamp(rgb[1] * shade, 0, 1);
        col[b3 + 2] = clamp(rgb[2] * shade, 0, 1);
      }
    }
  }

  // 2) Accumulate triangle normals & average normals + vertex colors across all 12 cube seams + 8 corners
  norm.fill(0);
  const idx = geo.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i] * 3;
    const i1 = idx[i + 1] * 3;
    const i2 = idx[i + 2] * 3;
    const ax = pos[i1] - pos[i0], ay = pos[i1 + 1] - pos[i0 + 1], az = pos[i1 + 2] - pos[i0 + 2];
    const bx = pos[i2] - pos[i0], by = pos[i2 + 1] - pos[i0 + 1], bz = pos[i2 + 2] - pos[i0 + 2];
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    // Ensure outward orientation relative to radial direction
    if (nx * dirs[i0] + ny * dirs[i0 + 1] + nz * dirs[i0 + 2] < 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    norm[i0] += nx; norm[i0 + 1] += ny; norm[i0 + 2] += nz;
    norm[i1] += nx; norm[i1 + 1] += ny; norm[i1 + 2] += nz;
    norm[i2] += nx; norm[i2 + 1] += ny; norm[i2 + 2] += nz;
  }

  const seams = planet._seamGroups || [];
  for (let g = 0; g < seams.length; g++) {
    const grp = seams[g];
    const invG = 1 / Math.max(1, grp.length);
    let sx = 0, sy = 0, sz = 0;
    let cr = 0, cg = 0, cb = 0;
    for (let k = 0; k < grp.length; k++) {
      const o = grp[k] * 3;
      sx += norm[o]; sy += norm[o + 1]; sz += norm[o + 2];
      cr += col[o]; cg += col[o + 1]; cb += col[o + 2];
    }
    cr *= invG; cg *= invG; cb *= invG;
    for (let k = 0; k < grp.length; k++) {
      const o = grp[k] * 3;
      norm[o] = sx; norm[o + 1] = sy; norm[o + 2] = sz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    }
  }

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const len = Math.hypot(norm[o], norm[o + 1], norm[o + 2]) || 1;
    norm[o] /= len;
    norm[o + 1] /= len;
    norm[o + 2] /= len;
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

// ---------------------------------------------------------------------------
// Annular Horizon Skirt Builder (1 draw call, zero floating-void edge)
// ---------------------------------------------------------------------------

function isStreamedTerrainMap(map, hasHeightfield) {
  if (!map || map.worldShape === 'planet') return false;
  if (map.worldShape === 'infinite') return true;
  if (!hasHeightfield || map.base === false) return false;
  const halfW = Math.max(8, (map.width || 18) * 0.5);
  const halfD = Math.max(6, (map.depth || 12) * 0.5);
  const cols = Math.ceil(halfW / CHUNK_SIZE) - Math.floor(-halfW / CHUNK_SIZE);
  const rows = Math.ceil(halfD / CHUNK_SIZE) - Math.floor(-halfD / CHUNK_SIZE);
  return cols * rows > 25;
}

function computeStreamedSkirtBounds(map, streamR, anchorXRaw, anchorZRaw) {
  const acx = Math.floor((anchorXRaw || 0) / CHUNK_SIZE);
  const acz = Math.floor((anchorZRaw || 0) / CHUNK_SIZE);
  if (map && map.worldShape === 'infinite') {
    const halfSpan = streamR * CHUNK_SIZE + 8.0;
    return {
      acx,
      acz,
      centerX: acx * CHUNK_SIZE + CHUNK_SIZE * 0.5,
      centerZ: acz * CHUNK_SIZE + CHUNK_SIZE * 0.5,
      rx: halfSpan,
      rz: halfSpan,
    };
  }
  const halfW = Math.max(8, (map && map.width ? map.width : 18) * 0.5);
  const halfD = Math.max(6, (map && map.depth ? map.depth : 12) * 0.5);
  const bMinCx = Math.floor(-halfW / CHUNK_SIZE);
  const bMaxCx = Math.ceil(halfW / CHUNK_SIZE) - 1;
  const bMinCz = Math.floor(-halfD / CHUNK_SIZE);
  const bMaxCz = Math.ceil(halfD / CHUNK_SIZE) - 1;
  const minCx = Math.max(bMinCx, acx - streamR);
  const maxCx = Math.min(bMaxCx, acx + streamR);
  const minCz = Math.max(bMinCz, acz - streamR);
  const maxCz = Math.min(bMaxCz, acz + streamR);
  const loadMinX = Math.max(-halfW, minCx * CHUNK_SIZE);
  const loadMaxX = Math.min(halfW, (maxCx + 1) * CHUNK_SIZE);
  const loadMinZ = Math.max(-halfD, minCz * CHUNK_SIZE);
  const loadMaxZ = Math.min(halfD, (maxCz + 1) * CHUNK_SIZE);
  return {
    acx,
    acz,
    centerX: (loadMinX + loadMaxX) * 0.5,
    centerZ: (loadMinZ + loadMaxZ) * 0.5,
    rx: Math.max(4, (loadMaxX - loadMinX) * 0.5),
    rz: Math.max(4, (loadMaxZ - loadMinZ) * 0.5),
  };
}

function buildHorizonSkirtMesh(map, theme, materialPool, horizonColor, opts) {
  const options = opts || {};
  const halfW = Math.max(8, (map && map.width ? map.width : 18) * 0.5);
  const halfD = Math.max(6, (map && map.depth ? map.depth : 12) * 0.5);
  const isInf = Boolean(map && map.worldShape === 'infinite');
  const hasHills = Boolean(map && (map.hills || isInf || (map.chunks && Object.keys(map.chunks).length > 0)));
  const isStreamed = options.isStreamed !== undefined
    ? Boolean(options.isStreamed)
    : isStreamedTerrainMap(map, hasHills);
  const streamR = Number.isFinite(Number(options.streamR)) && Number(options.streamR) > 0
    ? Math.round(Number(options.streamR))
    : 2;

  let rx = halfW;
  let rz = halfD;
  let anchorX = 0;
  let anchorZ = 0;
  if (isStreamed) {
    if (Number.isFinite(Number(options.rx)) && Number.isFinite(Number(options.rz))) {
      rx = Math.max(4, Number(options.rx));
      rz = Math.max(4, Number(options.rz));
      anchorX = Number.isFinite(Number(options.anchorX)) ? Number(options.anchorX) : 0;
      anchorZ = Number.isFinite(Number(options.anchorZ)) ? Number(options.anchorZ) : 0;
    } else {
      const sb = computeStreamedSkirtBounds(map, streamR, options.anchorX || 0, options.anchorZ || 0);
      rx = sb.rx;
      rz = sb.rz;
      anchorX = sb.centerX;
      anchorZ = sb.centerZ;
    }
  }

  const cornerExtent = Math.hypot(rx, rz);
  const rOuter = Math.max(240, cornerExtent + 140);
  const segs = 64;
  const perSide = segs / 4; // 16 per side -> hits all 4 exact rectangle corners at si = 0, 16, 32, 48, 64
  const rings = 4; // 0 = inner seam, 1..2 = distant rolling hills, 3..4 = outer horizon fade
  const outFracs = [0.0, 0.14, 0.38, 0.68, 1.0];

  const vCount = (rings + 1) * (segs + 1);
  const pos = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const shadeArr = new Float32Array(vCount);
  const ri1Wave = new Float32Array(segs + 1);
  const idx = new Uint16Array(rings * segs * 6);

  const innerHex = tileBaseHex((map && map.tileset) || 'grass');
  const baseInnerCol = new THREE.Color(innerHex);
  const litInnerCol = new THREE.Color();
  const _hemiTintCol = new THREE.Color();
  const _sunTintCol = new THREE.Color();
  const computeLitInner = (out, lightLook) => {
    out.copy(baseInnerCol);
    if (lightLook) {
      const hInt = Number.isFinite(lightLook.hemiIntensity) ? lightLook.hemiIntensity : 1.7;
      const sInt = Number.isFinite(lightLook.sunIntensity) ? lightLook.sunIntensity : 2.2;
      const lum = clamp(hInt * 0.35 + sInt * 0.25, 0.26, 1.05);
      if (lightLook.hemiSky) {
        _hemiTintCol.set(lightLook.hemiSky);
        if (lightLook.sunColor) {
          _sunTintCol.set(lightLook.sunColor);
          const tr = clamp(_hemiTintCol.r * (hInt * 0.28) + _sunTintCol.r * (sInt * 0.22), 0.14, 1.05);
          const tg = clamp(_hemiTintCol.g * (hInt * 0.28) + _sunTintCol.g * (sInt * 0.22), 0.14, 1.05);
          const tb = clamp(_hemiTintCol.b * (hInt * 0.28) + _sunTintCol.b * (sInt * 0.22), 0.14, 1.05);
          out.setRGB(out.r * tr, out.g * tg, out.b * tb);
        } else {
          out.multiplyScalar(lum);
          _tmpCol2.copy(_hemiTintCol).multiply(baseInnerCol);
          out.lerp(_tmpCol2, 0.45);
        }
      } else {
        out.multiplyScalar(lum);
      }
    }
    return out;
  };
  const innerCol = computeLitInner(litInnerCol, options.lightLook || null);
  const outerCol = horizonColor ? horizonColor.clone() : new THREE.Color((PALETTES[theme] && PALETTES[theme].fog) || '#7fb9b8');
  const midCol = innerCol.clone().lerp(outerCol, 0.48);
  const seed = (map && Number.isFinite(Number(map.seed)) ? (Number(map.seed) >>> 0) : 1337);
  const chunkStore = options.chunkStore || null;

  const sampleEdgeY = (wx, wz) => {
    if (chunkStore && typeof chunkStore.sampleHeight === 'function') {
      return chunkStore.sampleHeight(wx, wz);
    }
    return baseHeightAt(map, wx, wz);
  };

  // Exact clockwise XZ perimeter along the 4 rectangle edges (+X -> +Z -> -X -> -Z)
  const edgeBx = new Float32Array(segs + 1);
  const edgeBz = new Float32Array(segs + 1);
  const edgeDx = new Float32Array(segs + 1);
  const edgeDz = new Float32Array(segs + 1);
  const edgeR = new Float32Array(segs + 1);
  const edgeYArr = new Float32Array(segs + 1);

  for (let si = 0; si <= segs; si++) {
    let bx, bz;
    if (si < perSide) {
      const u = si / perSide;
      bx = rx;
      bz = -rz + u * 2 * rz;
    } else if (si < perSide * 2) {
      const u = (si - perSide) / perSide;
      bx = rx - u * 2 * rx;
      bz = rz;
    } else if (si < perSide * 3) {
      const u = (si - perSide * 2) / perSide;
      bx = -rx;
      bz = rz - u * 2 * rz;
    } else {
      const u = (si - perSide * 3) / perSide;
      bx = -rx + u * 2 * rx;
      bz = -rz;
    }
    const rBase = Math.hypot(bx, bz) || 1;
    edgeBx[si] = bx;
    edgeBz[si] = bz;
    edgeDx[si] = bx / rBase;
    edgeDz[si] = bz / rBase;
    edgeR[si] = rBase;
    edgeYArr[si] = hasHills ? sampleEdgeY(anchorX + bx, anchorZ + bz) : 0;
  }

  for (let ri = 0; ri <= rings; ri++) {
    const t = ri / rings;
    const blend = t * t * (3 - 2 * t);
    for (let si = 0; si <= segs; si++) {
      const bx = edgeBx[si];
      const bz = edgeBz[si];
      const dx = edgeDx[si];
      const dz = edgeDz[si];
      const rBase = edgeR[si];
      const edgeY = edgeYArr[si];

      let wx = bx;
      let wz = bz;
      if (ri > 0) {
        const ext = outFracs[ri] * Math.max(40, rOuter - rBase);
        wx = bx + dx * ext;
        wz = bz + dz * ext;
      }

      let wy = -0.32;
      let shade = 1.0;
      if (ri === 0) {
        if (isStreamed) {
          wy = edgeY - 0.12;
        } else if (hasHills) {
          wy = edgeY - 0.04;
        } else {
          wy = -0.32;
        }
      } else {
        const hillWave = worldNoise2D((anchorX + wx) * 0.022, (anchorZ + wz) * 0.022, seed + 55) * 4.8 +
          worldNoise2D((anchorX + wx) * 0.055, (anchorZ + wz) * 0.055, seed + 131) * 1.6;
        if (ri === rings) {
          wy = -1.6;
        } else if (ri === 1) {
          const waveTerm = Math.max(-2.0, hillWave * 0.45);
          ri1Wave[si] = waveTerm;
          if (isStreamed) {
            wy = (edgeY - 0.2) + waveTerm;
          } else {
            wy = (hasHills ? Math.min(edgeY - 0.15, 0.4) : -0.45) + waveTerm;
          }
        } else {
          const ampFactor = ri === 2 ? 1.0 : 0.65;
          wy = (isStreamed ? -0.35 : (hasHills ? 0.5 : -0.45)) + Math.max(-2.2, hillWave * ampFactor);
        }
        shade = 1 + clamp(hillWave * 0.03, -0.1, 0.12) * (1 - blend);
      }

      const vi = ri * (segs + 1) + si;
      pos[vi * 3] = wx;
      pos[vi * 3 + 1] = wy;
      pos[vi * 3 + 2] = wz;
      uv[vi * 2] = (anchorX + wx) * 0.25;
      uv[vi * 2 + 1] = (anchorZ + wz) * 0.25;
      shadeArr[vi] = shade;

      if (ri === 0) {
        _tmpCol.copy(innerCol).multiplyScalar(0.92);
      } else if (ri === 1) {
        _tmpCol.copy(innerCol).lerp(midCol, 0.65).multiplyScalar(shade);
      } else if (ri === rings) {
        // Outer edge matches _horizonColor cleanly (unlit)
        _tmpCol.copy(outerCol);
      } else {
        _tmpCol.copy(midCol).lerp(outerCol, blend).multiplyScalar(shade);
      }
      col[vi * 3] = clamp(_tmpCol.r, 0, 1);
      col[vi * 3 + 1] = clamp(_tmpCol.g, 0, 1);
      col[vi * 3 + 2] = clamp(_tmpCol.b, 0, 1);
    }
  }

  let ip = 0;
  for (let ri = 0; ri < rings; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = ri * (segs + 1) + si;
      const b = a + 1;
      const c = a + (segs + 1);
      const d = c + 1;
      idx[ip++] = a; idx[ip++] = b; idx[ip++] = c;
      idx[ip++] = b; idx[ip++] = d; idx[ip++] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mat = materialPool.get('skirt', 0, false, false, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.terrain = false;
  mesh.userData.isHorizonSkirt = true;
  mesh.userData.rInner = Math.min(rx, rz);
  mesh.userData.rx = rx;
  mesh.userData.rz = rz;
  mesh.userData.isStreamed = isStreamed;

  const updateInnerHeights = (ax, az) => {
    const posAttr = geo.attributes.position;
    const arr = posAttr.array;
    const uvAttr = geo.attributes.uv;
    const uvArr = uvAttr ? uvAttr.array : null;
    const baseAx = Number.isFinite(ax) ? ax : 0;
    const baseAz = Number.isFinite(az) ? az : 0;
    const ring1Offset = (segs + 1) * 3;
    for (let si = 0; si <= segs; si++) {
      const o3 = si * 3;
      const edgeY = hasHills ? sampleEdgeY(baseAx + edgeBx[si], baseAz + edgeBz[si]) : 0;
      if (isStreamed) {
        arr[o3 + 1] = edgeY - 0.12;
        arr[ring1Offset + o3 + 1] = (edgeY - 0.2) + ri1Wave[si];
      } else {
        arr[o3 + 1] = hasHills ? (edgeY - 0.04) : -0.32;
        arr[ring1Offset + o3 + 1] = (hasHills ? Math.min(edgeY - 0.15, 0.4) : -0.45) + ri1Wave[si];
      }
    }
    if (uvArr) {
      for (let i = 0; i < vCount; i++) {
        uvArr[i * 2] = (baseAx + arr[i * 3]) * 0.25;
        uvArr[i * 2 + 1] = (baseAz + arr[i * 3 + 2]) * 0.25;
      }
      uvAttr.needsUpdate = true;
    }
    posAttr.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  };
  mesh.userData.updateInnerHeights = updateInnerHeights;
  mesh.userData.updateInfiniteInner = updateInnerHeights;

  mesh.userData.updateHorizonColor = (nextHorizonColor, lightLook) => {
    if (!nextHorizonColor) return;
    if (lightLook) computeLitInner(innerCol, lightLook);
    const nextOuter = nextHorizonColor.clone();
    const nextMid = innerCol.clone().lerp(nextOuter, 0.48);
    const colAttr = geo.attributes.color;
    const colArr = colAttr.array;
    for (let ri = 0; ri <= rings; ri++) {
      const t = ri / rings;
      const blend = t * t * (3 - 2 * t);
      for (let si = 0; si <= segs; si++) {
        const vi = ri * (segs + 1) + si;
        const shade = shadeArr[vi];
        if (ri === 0) {
          _tmpCol.copy(innerCol).multiplyScalar(0.92);
        } else if (ri === 1) {
          _tmpCol.copy(innerCol).lerp(nextMid, 0.65).multiplyScalar(shade);
        } else if (ri === rings) {
          _tmpCol.copy(nextOuter);
        } else {
          _tmpCol.copy(nextMid).lerp(nextOuter, blend).multiplyScalar(shade);
        }
        colArr[vi * 3] = clamp(_tmpCol.r, 0, 1);
        colArr[vi * 3 + 1] = clamp(_tmpCol.g, 0, 1);
        colArr[vi * 3 + 2] = clamp(_tmpCol.b, 0, 1);
      }
    }
    colAttr.needsUpdate = true;
  };
  return mesh;
}

// ---------------------------------------------------------------------------
// Renderer Class
// ---------------------------------------------------------------------------

export class Renderer {
  constructor(host, mode = '3d', opts = {}) {
    this.host = host;
    this.mode = mode === '2d' ? '2d' : '3d';
    this.onContextChange = opts.onContextChange || null;
    this.zoom = 1;
    this.editorProj = this.mode === '3d' ? 'perspective' : 'ortho';
    this.angle = 0.54;
    this.elevation = 0.44;
    this.showGrid = false;
    this.selected = null;
    this.path = [];
    this.meshes = new Map();
    this.images = new Map();
    this.assetSources = new Map();
    this.assets = [];
    this.map = defaultMap();
    this.pan = { x: 0, y: 0, z: 0 };
    this.camConfig = cameraDefaults(this.mode === '3d' ? 'iso' : 'flat');
    this.followPoint = new THREE.Vector3();
    this.worldConfig = { backdropAssetId: '' };
    this.lang = opts.lang || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en';
    this.contextLost = false;
    this.cutStrength = 0;
    this._cutUniforms = createCutawayUniforms();
    this._styleUniforms = createStyleUniforms();
    this.style = 'planetfolk';
    this.styleParams = {};
    this._pixelScale = 1;
    this._terrainGeoCache = new Map();
    this._tileTexCache = new Map();
    this._groundAssetTexCache = new Map();
    this._objectAssetTexCache = new Map();
    this._groundTexState = { assetId: '', scale: 1, groundStyle: 'textured' };
    this._texVerSeq = 0;
    this._handLoadGen = 0;
    this._appliedHandSig = '';
    this._lastTerrainVersion = -1;
    this._lastObjects = [];
    this._lastSim = null;
    this._contextTimer = 0;
    this._isXbox = isConsole();
    this._batchingEnabled = true;

    // v3 camera, planet, & telemetry state
    this.secondObserverPos = null;
    this._activeObserverId = null;
    this._secondVantageYaw = null;
    this._camBasePos = new THREE.Vector3();
    this.lookAtPoint = new THREE.Vector3();
    this._lastSkirtChunkKey = '';
    this._lastSkirtHorizonHex = null;
    this._lastSkirtLightKey = '';
    this._lastLightLook = null;
    this._conveyorMesh = null;
    this._conveyorTex = null;
    this._lastDrawPerfMs = undefined;
    this._terrainBaseSig = '';
    this._lastPressureShrinkTime = -999;
    this._terrain2dBuf = null;
    this._planet2dDisc = null;
    this._planet2dSig = '';
    this._sunDir = new THREE.Vector3(-7, 15, 8).normalize();
    this._lastShadowExtent = 0;
    this._lastShadowFar = 0;
    this._planetOrbitQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.32, 0.54, 0, 'YXZ'));
    this._planetCamUp = new THREE.Vector3(0, 1, 0);
    this._planetCamRefFwd = new THREE.Vector3(0, 0, -1);
    this._fpsSmooth = 60;
    this._lastStatsDrawCalls = 0;
    this._lastStatsTris = 0;
    this._terrain2dOrigin = { x: 0, z: 0 };
    this._horizonColor = new THREE.Color('#7fb9b8');
    this._vmSwordAnim = 0;
    this._vmSpellAnim = 0;
    this._vmPrevAtk = 0;
    this._vmPrevCast = 0;
    this._vmLastYaw = 0;
    this._vmSwayX = 0;
    this._vmSwayY = 0;

    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-label', this.mode === '3d' ? '3D game world' : '2D game world');
    host.prepend(this.canvas);

    this.selectionLabel = document.createElement('div');
    this.selectionLabel.className = 'selection-tag';
    this.selectionLabel.hidden = true;
    host.append(this.selectionLabel);

    this.tiles = new Map();
    const tileKeys = TILE_IDS.slice();
    Object.keys(TILESETS).forEach((k) => { if (tileKeys.indexOf(k) < 0) tileKeys.push(k); });
    for (let i = 0; i < tileKeys.length; i++) {
      const k = tileKeys[i];
      const tc = makeTileCanvasSafe(k);
      if (tc) this.tiles.set(k, tc);
    }

    if (this.mode === '3d') {
      try {
        this._initWebGL();
      } catch (e) {
        if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
        if (this.selectionLabel && this.selectionLabel.parentNode) this.selectionLabel.parentNode.removeChild(this.selectionLabel);
        throw e;
      }
    } else {
      this.ctx = this.canvas.getContext('2d');
      this.vfx = new VfxSystem('2d');
    }

    this._unsubPressure = memoryManager.onPressure((stats) => this._handleMemoryPressure(stats));
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document && document.visibilityState === 'visible') {
        this._maybeRecoverStreamR(true);
      }
    };
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    this._onResize = () => this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(this._onResize);
      this.ro.observe(host);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize);
      window.addEventListener('orientationchange', this._onResize);
    }
    this.resize();
  }

  _initWebGL() {
    const isXbox = this._isXbox;
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !isXbox,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch (e) {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        alpha: true,
        powerPreference: 'default',
      });
    }

    this.renderer.shadowMap.enabled = !isXbox;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.world = new THREE.Scene();
    this.ortho = new THREE.OrthographicCamera(-12, 12, 8, -8, -150, 650);
    this.perspective = new THREE.PerspectiveCamera(52, 1, 0.05, 650);
    this.world.add(this.perspective);
    this.camera = this.editorProj === 'perspective' ? this.perspective : this.ortho;

    const onStyleMat = (mat, isOcc) => {
      patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOcc));
    };
    this.viewmodel = buildViewmodelGroup(onStyleMat, (this.w || 800) / Math.max(1, this.h || 600));
    this._patchViewmodelDepthHooks();
    this.perspective.add(this.viewmodel);

    this.hemi = new THREE.HemisphereLight('#c0e6f0', '#243d3e', 1.8);
    this.world.add(this.hemi);

    const sun = new THREE.DirectionalLight('#fff6e1', 2.45);
    sun.position.set(-7, 15, 8);
    sun.castShadow = !isXbox;
    const shadowSize = (typeof window !== 'undefined' && window.innerWidth < 600) ? 512 : 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.03;
    this.world.add(sun);
    this.world.add(sun.target);
    this.sun = sun;

    const rim = new THREE.DirectionalLight('#73bdff', 0.8);
    rim.position.set(8, 5, -6);
    this.world.add(rim);
    this.rimLight = rim;

    this.sky = new SkyDome();
    this.world.add(this.sky.mesh);

    this.materialPool = new MaterialPool(this._styleUniforms, this._cutUniforms);

    this.content = new THREE.Group();
    this.world.add(this.content);
    this.batchManager = new BatchManager(this.world, this.materialPool, isXbox);

    this.terrainGroup = new THREE.Group();
    this.world.add(this.terrainGroup);

    // Separate groups for ambient scatter & horizon skirt so terrainGroup.children.length stays exact on flat maps
    this.scatterGroup = new THREE.Group();
    this.world.add(this.scatterGroup);
    this.skirtGroup = new THREE.Group();
    this.world.add(this.skirtGroup);

    this.chunkManager = new ChunkMeshManager(this.terrainGroup, this.scatterGroup, this.materialPool, isXbox);
    this.planetMesh = null;
    this.planetWaterMesh = null;
    this.planetAtmoMesh = null;

    this.vfx = new VfxSystem('3d');
    if (isXbox) this.vfx.density = 0.7;
    this.world.add(this.vfx.mesh);

    this.ray = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.v = new THREE.Vector2();

    this.selectionBox = new THREE.Box3();
    this.selection = new THREE.Box3Helper(this.selectionBox, '#80eaff');
    this.selection.material.depthTest = false;
    this.selection.material.depthWrite = false;
    this.selection.material.transparent = true;
    this.selection.material.opacity = 0.95;
    this.selection.renderOrder = 999;
    this.selection.visible = false;
    this.world.add(this.selection);

    this.brushPreview = new THREE.Box3Helper(new THREE.Box3(), '#8ff5cd');
    this.brushPreview.material.depthTest = false;
    this.brushPreview.material.depthWrite = false;
    this.brushPreview.renderOrder = 998;
    this.brushPreview.visible = false;
    this.world.add(this.brushPreview);

    // Normal-aligned cyan 3D sculpt ring
    const ringGeo = new THREE.RingGeometry(0.86, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#5ef2ff',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this.brushRing = new THREE.Mesh(ringGeo, ringMat);
    this.brushRing.renderOrder = 998;
    this.brushRing.visible = false;
    this.world.add(this.brushRing);

    this._ctxWatch = watchContext(this.canvas, {
      onLost: (losses) => {
        this.contextLost = true;
        this._lastTerrainVersion = -1;
        clearTimeout(this._contextTimer);
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
          try { window.dispatchEvent(new Event('soulcode:memory-trim')); } catch (err) { /* noop */ }
        }
        if (this.onContextChange) this.onContextChange('lost', losses);
        if (losses >= 2) {
          this.fallbackTo2D();
        } else {
          this._contextTimer = setTimeout(() => {
            if (this.contextLost && !this._destroyed) this.fallbackTo2D();
          }, 4000);
        }
      },
      onRestored: (losses) => {
        clearTimeout(this._contextTimer);
        this.contextLost = false;
        this._lastTerrainVersion = -1;
        this._appliedHandSig = '';
        if (this.sky) this.sky.reupload();
        if (this.vfx) this.vfx.reupload();
        if (this.scene) {
          this.setScene(this.scene, this.assets, this.worldConfig);
          const liveMap = this._lastSim && this._lastSim.terrain && this._lastSim.terrain.map;
          if (liveMap && liveMap !== this.scene.map) {
            this.setTerrain(this.scene, liveMap);
          }
          this._lastTerrainVersion = -1;
        }
        if (this.onContextChange) this.onContextChange('restored', losses);
      },
    });
  }

  _handleMemoryPressure(stats) {
    if (this._destroyed) return;
    const reason = stats && stats.reason ? stats.reason : 'budget';
    if (this.chunkManager && this.map && (this.map.worldShape === 'infinite' || this.map.width > 64 || this.map.depth > 64)) {
      const prevR = this.chunkManager._streamR;
      const ax = this.playing ? this.followPoint.x : this.pan.x;
      const az = this.playing ? this.followPoint.z : this.pan.z;
      // Ignore transient tab-hidden soft notifications for _streamR decrement (still trim beyond current R)
      const shrinkRadius = reason !== 'visibilitychange';
      this.chunkManager.trimDistant(ax, az, shrinkRadius);
      if (this.chunkManager._streamR !== prevR) {
        this._lastPressureShrinkTime = this.lastDrawTime || 0;
        if (this._usesStreamedSkirt()) {
          this._rebuildHorizonSkirt();
        }
      }
    }
    if (this.batchManager) {
      this.batchManager.shrinkUnused();
    }
  }

  _maybeRecoverStreamR(forceCheck) {
    if (this._destroyed || !this.renderer || !this.chunkManager) return;
    const baseR = this.chunkManager._baseStreamR || 2;
    if (this.chunkManager._streamR >= baseR) return;
    const nowT = this.lastDrawTime || 0;
    if (!forceCheck && nowT - (this._lastPressureShrinkTime || 0) < 3.0) return;
    const st = memoryManager.getStats();
    if (st && st.ratio < 0.65) {
      this.chunkManager._streamR = Math.min(baseR, this.chunkManager._streamR + 1);
      this._lastPressureShrinkTime = nowT;
      if (this._usesStreamedSkirt()) {
        this._rebuildHorizonSkirt();
      }
    }
  }

  _disposeWebGLResources() {
    if (this._ctxWatch && typeof this._ctxWatch.dispose === 'function') {
      try { this._ctxWatch.dispose(); } catch (e) { /* noop */ }
    }
    if (this.batchManager) {
      try { this.batchManager.dispose(); } catch (e) { /* noop */ }
      this.batchManager = null;
    }
    if (this.chunkManager) {
      try { this.chunkManager.clear(); } catch (e) { /* noop */ }
      this.chunkManager = null;
    }
    if (this.materialPool) {
      try { this.materialPool.dispose(); } catch (e) { /* noop */ }
      this.materialPool = null;
    }
    if (this._terrainGeoCache) {
      this._terrainGeoCache.forEach((g) => { try { g.dispose(); } catch (e) {} });
      this._terrainGeoCache.clear();
    }
    if (this._tileTexCache) {
      this._tileTexCache.forEach((t) => { try { t.dispose(); } catch (e) {} });
      this._tileTexCache.clear();
    }
    if (this._groundAssetTexCache) {
      this._groundAssetTexCache.forEach((entry) => {
        if (entry && entry.tex) { try { entry.tex.dispose(); } catch (e) {} }
      });
      this._groundAssetTexCache.clear();
    }
    if (this._objectAssetTexCache) {
      this._objectAssetTexCache.forEach((entry) => {
        if (entry && entry.tex) { try { entry.tex.dispose(); } catch (e) {} }
      });
      this._objectAssetTexCache.clear();
    }
    this._handLoadGen = (this._handLoadGen || 0) + 1;
    this._appliedHandSig = '';
    // Detach this dying renderer's dispose listeners from module-level cached toy/voxel geometries
    // (geometries stay intact & reusable for future Renderers without pinning old WebGL contexts)
    try { releaseCachedToyGpuHandles(); } catch (e) { /* noop */ }
    if (this.sun && this.sun.shadow && this.sun.shadow.map) {
      try { this.sun.shadow.map.dispose(); } catch (e) { /* noop */ }
      this.sun.shadow.map = null;
    }
    if (this.sun && this.sun.shadow && this.sun.shadow.mapPass) {
      try { this.sun.shadow.mapPass.dispose(); } catch (e) { /* noop */ }
      this.sun.shadow.mapPass = null;
    }
    if (this.renderer) {
      try {
        if (this.renderer.renderLists && typeof this.renderer.renderLists.dispose === 'function') {
          this.renderer.renderLists.dispose();
        }
        this.renderer.dispose();
        if (typeof this.renderer.forceContextLoss === 'function') {
          this.renderer.forceContextLoss();
        }
      } catch (e) { /* lost ctx */ }
      this.renderer = null;
    }
  }

  /**
   * Graceful 2D fallback after unrecovered/repeated WebGL context loss.
   * Creates a fresh canvas instead of calling getContext('2d') on the lost WebGL canvas.
   */
  fallbackTo2D() {
    if (this.mode === '2d' || this._destroyed) return;
    clearTimeout(this._contextTimer);
    this.contextLost = false;
    const lossCount = this._ctxWatch ? this._ctxWatch.losses : 1;
    if (typeof this._unsubPressure === 'function') {
      try { this._unsubPressure(); } catch (e) { /* noop */ }
      this._unsubPressure = null;
    }
    if (this._onVisibilityChange && typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
      this._onVisibilityChange = null;
    }
    this._clearConveyorOverlay();
    if (this.sky) { this.sky.dispose(); this.sky = null; }
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
    if (this.viewmodel) { disposeViewmodel(this.viewmodel); this.viewmodel = null; }
    if (this.world) this.disposeTree(this.world);
    this._disposeWebGLResources();
    this._ctxWatch = null;
    if (this.content) { this.content.clear(); this.content = null; }
    if (this.terrainGroup) { this.terrainGroup.clear(); this.terrainGroup = null; }
    if (this.scatterGroup) { this.scatterGroup.clear(); this.scatterGroup = null; }
    if (this.skirtGroup) { this.skirtGroup.clear(); this.skirtGroup = null; }
    if (this.pathGroup) { this.pathGroup.clear(); this.pathGroup = null; }
    if (this.meshes) this.meshes.clear();
    this.planetMesh = null;
    this.planetWaterMesh = null;
    this.planetAtmoMesh = null;
    this.viewmodel = null;
    this.grid = null;
    this.selection = null;
    this.brushPreview = null;
    this.brushRing = null;
    this.lastPath = '';
    this._lastTerrainVersion = -1;
    this._terrainBaseSig = '';
    this._lastSkirtHorizonHex = null;
    this._lastSkirtLightKey = '';
    this._lastLightLook = null;
    this._lastSkirtChunkKey = '';
    this.sun = null;
    this.hemi = null;
    this.rimLight = null;
    this.world = null;
    this.ortho = null;
    this.perspective = null;
    this.camera = null;

    const oldCanvas = this.canvas;
    const fresh = document.createElement('canvas');
    fresh.setAttribute('aria-label', '2D game world');
    if (oldCanvas.parentNode) oldCanvas.parentNode.replaceChild(fresh, oldCanvas);
    else this.host.prepend(fresh);
    this.canvas = fresh;
    this.mode = '2d';
    this.ctx = this.canvas.getContext('2d');
    this.vfx = new VfxSystem('2d');
    this.backdropSrc = '';
    this.resize();
    if (this.scene) {
      this.setBackdrop(this.worldConfig.backdropAssetId || '', this.assets);
      this.cacheTerrain2d();
    }
    if (this.onContextChange) this.onContextChange('fallback2d', lossCount);
  }

  get side() { return this.camConfig.preset === 'side'; }

  get isPlanet() { return Boolean(this.map && this.map.worldShape === 'planet'); }

  get isInfinite() { return Boolean(this.map && this.map.worldShape === 'infinite'); }

  setEditorProj(proj) {
    this.editorProj = proj === 'ortho' ? 'ortho' : 'perspective';
    this.updateCamera();
    return this.editorProj;
  }

  setBatching(enabled) {
    const next = enabled !== false;
    if (this._batchingEnabled === next) return;
    this._batchingEnabled = next;
    if (this.worldConfig) {
      this.worldConfig = Object.assign({}, this.worldConfig, { batching: next });
    }
    if (!next && this.batchManager) {
      this.batchManager.clearAll();
      this.batchManager.shrinkUnused();
    }
    if (this.scene && this.renderer && !this.playing) {
      this.setScene(this.scene, this.assets, this.worldConfig);
    }
  }

  setSkybox(skybox) {
    if (this.worldConfig) {
      this.worldConfig = Object.assign({}, this.worldConfig, { skybox: skybox || 'auto' });
    }
    if (this.renderer && this.scene) {
      this._applyAtmosphere(this.lastDrawTime || 0);
      this._rebuildHorizonSkirt();
    }
  }

  configure(config) {
    const prevPreset = this.camConfig ? this.camConfig.preset : '';
    this.camConfig = Object.assign({}, cameraDefaults(this.mode === '3d' ? 'iso' : 'flat'), config || {});
    if (this.camConfig.preset === 'second' && prevPreset !== 'second') {
      this._secondVantageYaw = null;
    }
    if (this.viewmodel && this.camConfig.preset !== 'first') {
      this.viewmodel.visible = false;
    }
    this._syncCustomViewmodelHand();
    this.sideCenter = 4;
    if (this.scene) this.cacheTerrain2d();
  }

  _patchViewmodelDepthHooks() {
    if (!this.viewmodel || typeof this.viewmodel.traverse !== 'function') return;
    this.viewmodel.renderOrder = 999;
    this.viewmodel.traverse((node) => {
      if (node.isMesh) {
        node.renderOrder = 999;
        node.onBeforeRender = (glRenderer) => {
          const gl = glRenderer && typeof glRenderer.getContext === 'function' ? glRenderer.getContext() : null;
          if (gl && typeof gl.depthRange === 'function') gl.depthRange(0, 0.1);
        };
        node.onAfterRender = (glRenderer) => {
          const gl = glRenderer && typeof glRenderer.getContext === 'function' ? glRenderer.getContext() : null;
          if (gl && typeof gl.depthRange === 'function') gl.depthRange(0, 1);
        };
      }
    });
  }

  _syncCustomViewmodelHand() {
    if (!this.renderer || !this.viewmodel || this._destroyed) return;
    const rawId = this.camConfig && typeof this.camConfig.handAssetId === 'string'
      ? this.camConfig.handAssetId.trim()
      : '';
    const list = Array.isArray(this.assets) ? this.assets : [];
    const asset = rawId
      ? list.find((a) => a && a.id === rawId && (a.kind === 'model' || a.kind === 'creature' || a.kind === 'voxel'))
      : null;

    let sig = '';
    if (asset) {
      let payloadSig = '';
      if (asset.kind === 'model') {
        const s = typeof asset.src === 'string' ? asset.src : '';
        payloadSig = (asset.format || '') + '|' + s.length + ':' + s.slice(0, 32) + ':' + s.slice(-32);
      } else if (asset.kind === 'creature') {
        const cl = asset.creature && asset.creature.clay ? asset.creature.clay : null;
        payloadSig = cl
          ? (cl.preset || '') + '|' + (cl.color || '') + '|' + (cl.data ? cl.data.length + ':' + cl.data.slice(-16) : '') + '|' + (Array.isArray(cl.strokes) ? cl.strokes.length : 0)
          : '';
      } else if (asset.kind === 'voxel') {
        const vx = asset.voxel;
        payloadSig = vx ? (String(vx.cells || '') + '|' + (Array.isArray(vx.pal) ? vx.pal.join(',') : '')) : '0';
      }
      sig = asset.id + '|' + asset.kind + '|' + payloadSig;
    }

    if (sig === this._appliedHandSig) return;
    this._appliedHandSig = sig;
    const gen = ++this._handLoadGen;

    const onStyleMat = (mat, isOcc) => {
      patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOcc));
    };
    const apply = (customObj) => {
      if (this._destroyed || !this.viewmodel || gen !== this._handLoadGen) return;
      if (typeof setViewmodelCustomHand === 'function') {
        setViewmodelCustomHand(this.viewmodel, customObj || null, onStyleMat);
        this._patchViewmodelDepthHooks();
      }
    };

    if (!asset) {
      apply(null);
      return;
    }

    if (asset.kind === 'model') {
      if (!asset.src) {
        apply(null);
        return;
      }
      loadModelTemplate(
        asset,
        (entry) => {
          if (this._destroyed || !this.viewmodel || gen !== this._handLoadGen) return;
          if (entry && entry.status === 'ready' && entry.scene) {
            apply(entry.scene);
          } else {
            apply(null);
          }
        },
        () => {
          apply(null);
        }
      );
      return;
    }

    if (asset.kind === 'creature') {
      const tmp = new THREE.Group();
      try {
        attachCreatureToGroup(
          tmp,
          { id: 'vm-custom-hand', kind: 'creature', assetId: asset.id, color: '#ff9ec4' },
          asset,
          { onMaterial: onStyleMat }
        );
        const staticWrap = new THREE.Group();
        const tmpMats = [];
        tmp.traverse((n) => {
          if (n.isMesh && n.geometry) {
            const hasCol = Boolean(n.geometry.attributes && n.geometry.attributes.color);
            const mat = new THREE.MeshStandardMaterial({
              color: '#ffffff',
              vertexColors: hasCol,
              roughness: 0.72,
              metalness: 0.04,
            });
            tmpMats.push(mat);
            staticWrap.add(new THREE.Mesh(n.geometry, mat));
          }
        });
        apply(staticWrap.children.length ? staticWrap : null);
        for (let i = 0; i < tmpMats.length; i++) {
          try { tmpMats[i].dispose(); } catch (e) {}
        }
      } catch (e) {
        apply(null);
      } finally {
        this.disposeTree(tmp);
      }
      return;
    }

    if (asset.kind === 'voxel' && asset.voxel) {
      const tmp = makeToyMesh(
        { id: 'vm-custom-hand', kind: 'voxel', assetId: asset.id, color: '#69dfef' },
        list,
        { onMaterial: onStyleMat }
      );
      try {
        apply(tmp);
      } finally {
        this.disposeTree(tmp);
      }
      return;
    }

    apply(null);
  }

  _resolveAssetImageSource(assetId) {
    if (!assetId || typeof assetId !== 'string') return null;
    const list = Array.isArray(this.assets) ? this.assets : [];
    const asset = list.find((a) => a && a.id === assetId);
    if (!asset) return null;
    let src = '';
    let frames = 1;
    let pixelArt = false;
    if (asset.kind === 'image' && typeof asset.src === 'string' && isSafeImageDataUri(asset.src)) {
      src = asset.src;
      frames = clamp(Math.round(Number(asset.frames) || 1), 1, 16);
      pixelArt = Boolean(asset.pixelArt);
    } else if (asset.kind === 'creature') {
      const flip = asset.creature && asset.creature.flipnote ? asset.creature.flipnote : null;
      if (flip && typeof flip.src === 'string' && isSafeImageDataUri(flip.src)) {
        src = flip.src;
        frames = clamp(Math.round(Number(flip.frames) || 1), 1, 16);
        pixelArt = true;
      } else if (typeof asset.thumb === 'string' && isSafeImageDataUri(asset.thumb)) {
        src = asset.thumb;
        frames = 1;
        pixelArt = true;
      }
    }
    if (!src) return null;
    const srcSig = src.length + ':' + src.slice(0, 48) + ':' + src.slice(-48) + '|f=' + frames + '|p=' + (pixelArt ? 1 : 0);
    return { src, frames, pixelArt, srcSig };
  }

  _buildPotAssetTexture(cacheMap, assetId) {
    if (!cacheMap || !assetId) return null;
    const info = this._resolveAssetImageSource(assetId);
    if (!info) return null;

    const existing = cacheMap.get(assetId);
    if (existing && existing.srcSig === info.srcSig && existing.tex) {
      return existing.tex;
    }
    if (existing && existing.tex) {
      try { existing.tex.dispose(); } catch (e) {}
      cacheMap.delete(assetId);
    }

    const ver = ++this._texVerSeq;
    let tex = null;
    const hasDom = typeof document !== 'undefined' && typeof document.createElement === 'function';
    if (hasDom) {
      const cv = document.createElement('canvas');
      cv.width = 256;
      cv.height = 256;
      const ctx = cv && typeof cv.getContext === 'function' ? cv.getContext('2d') : null;
      if (ctx && typeof ctx.fillRect === 'function') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 256, 256);
        tex = new THREE.CanvasTexture(cv);
        if (typeof Image !== 'undefined') {
          const im = new Image();
          im.onload = () => {
            if (this._destroyed) return;
            const cur = cacheMap.get(assetId);
            if (!cur || cur.tex !== tex) return;
            const iw = im.naturalWidth || im.width || 0;
            const ih = im.naturalHeight || im.height || 0;
            if (!iw || !ih) return;
            const sw = info.frames > 1 ? Math.max(1, iw / info.frames) : iw;
            const sh = ih;
            const dim = Math.max(sw, sh) >= 384 ? 512 : 256;
            if (cv.width !== dim || cv.height !== dim) {
              cv.width = dim;
              cv.height = dim;
            }
            const g2 = cv.getContext('2d');
            if (!g2) return;
            g2.fillStyle = '#ffffff';
            g2.fillRect(0, 0, dim, dim);
            g2.imageSmoothingEnabled = !info.pixelArt;
            g2.drawImage(im, 0, 0, sw, sh, 0, 0, dim, dim);
            tex.needsUpdate = true;
          };
          im.src = info.src;
        }
      }
    }
    if (!tex) {
      const px = new Uint8Array([255, 255, 255, 255]);
      tex = new THREE.DataTexture(px, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.needsUpdate = true;
    }

    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = info.pixelArt ? THREE.NearestFilter : THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.userData.cachedModelTexture = true;
    tex.userData.isCustomAssetTexture = true;
    tex.userData.assetId = assetId;
    tex.userData._ver = ver;
    tex.needsUpdate = true;

    cacheMap.set(assetId, { tex, srcSig: info.srcSig, ver });
    return tex;
  }

  _getGroundAssetTexture(assetId) {
    return this._buildPotAssetTexture(this._groundAssetTexCache, assetId);
  }

  _getObjectAssetTexture(assetId) {
    return this._buildPotAssetTexture(this._objectAssetTexCache, assetId);
  }

  _refreshCustomAssetTextures(assets) {
    const list = Array.isArray(assets) ? assets : [];
    const ids = new Set();
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].id) ids.add(list[i].id);
    }
    const caches = [this._groundAssetTexCache, this._objectAssetTexCache];
    for (let ci = 0; ci < caches.length; ci++) {
      const cacheMap = caches[ci];
      if (!cacheMap) continue;
      const toRemove = [];
      cacheMap.forEach((entry, aid) => {
        if (!ids.has(aid)) {
          toRemove.push(aid);
        } else {
          const info = this._resolveAssetImageSource(aid);
          if (!info || info.srcSig !== entry.srcSig) toRemove.push(aid);
        }
      });
      for (let i = 0; i < toRemove.length; i++) {
        const old = cacheMap.get(toRemove[i]);
        if (old && old.tex) { try { old.tex.dispose(); } catch (e) {} }
        cacheMap.delete(toRemove[i]);
      }
    }
  }

  setGroundTexture(assetId, scale, groundStyle) {
    const m = this.map || {};
    const resolvedId = assetId !== undefined
      ? (typeof assetId === 'string' ? assetId.trim() : '')
      : (typeof m.groundTextureAssetId === 'string' ? m.groundTextureAssetId.trim() : '');
    const rawScale = scale !== undefined ? scale : m.groundTextureScale;
    const safeScale = (rawScale !== undefined && rawScale !== null && rawScale !== '' && Number.isFinite(Number(rawScale)))
      ? clamp(Number(rawScale), 0.25, 8)
      : 1;
    const resolvedStyle = groundStyle !== undefined
      ? (groundStyle === 'plain' ? 'plain' : 'textured')
      : (m.groundStyle === 'plain' ? 'plain' : 'textured');

    this._groundTexState = {
      assetId: resolvedId,
      scale: safeScale,
      groundStyle: resolvedStyle,
    };
    if (!this.renderer || !this.materialPool) return this._groundTexState;

    const isPlain = resolvedStyle === 'plain';
    const customTex = (!isPlain && resolvedId) ? this._getGroundAssetTexture(resolvedId) : null;
    if (customTex) {
      customTex.repeat.set(safeScale, safeScale);
    }
    const sceneTheme = this.scene && this.scene.theme ? this.scene.theme : '';
    const mapTileset = (this.map && this.map.tileset) || 'grass';
    const procKind = resolveGroundDetailKind(sceneTheme, mapTileset);
    const procTex = isPlain ? null : this.materialPool.getProceduralGroundTexture(procKind);
    if (procTex) {
      procTex.repeat.set(safeScale, safeScale);
    }
    const activeTex = isPlain ? null : (customTex || procTex);

    // 1) Streamed heightfield chunks (ChunkMeshManager) & Spherical planetMesh
    const terrainMat = this.materialPool.get('terrain', 0, false, false, 0);
    if (terrainMat) {
      const wantVCol = !customTex;
      const matChanged = terrainMat.map !== activeTex || terrainMat.vertexColors !== wantVCol;
      terrainMat.map = activeTex || null;
      terrainMat.vertexColors = wantVCol;
      terrainMat.color.set('#ffffff');
      if (matChanged) terrainMat.needsUpdate = true;
    }

    // 2) Annular horizon skirt (always keeps vertexColors for horizon fade!)
    const skirtMat = this.materialPool.get('skirt', 0, false, false, 0);
    if (skirtMat) {
      const wantSkirtMap = isPlain ? null : activeTex;
      const skirtChanged = skirtMat.map !== wantSkirtMap;
      skirtMat.map = wantSkirtMap;
      skirtMat.vertexColors = true;
      if (skirtChanged) skirtMat.needsUpdate = true;
    }

    // 3) Flat base floor batches & race road overlay inside terrainGroup
    if (this.terrainGroup && Array.isArray(this.terrainGroup.children)) {
      const ch = this.terrainGroup.children;
      for (let i = 0; i < ch.length; i++) {
        const node = ch[i];
        if (!node || !node.material || !node.userData) continue;
        if (node.userData.isFlatFloor) {
          const mat = node.material;
          const tile = node.userData.tile || mapTileset;
          const isSpecial = Boolean(SPECIAL_FLAT_TILES[tile]);
          let wantMap = null;
          let wantColorHex = tileBaseHex(tile);
          if (isPlain) {
            wantMap = null;
            wantColorHex = tileBaseHex(tile);
          } else if (customTex && (!isSpecial || tile === mapTileset)) {
            wantMap = customTex;
            wantColorHex = tile === mapTileset ? '#ffffff' : tileBaseHex(tile);
          } else if (isSpecial) {
            wantMap = this._tileTexCache.get(tile) || null;
            wantColorHex = wantMap ? '#ffffff' : tileBaseHex(tile);
          } else {
            const tileProc = this.materialPool.getProceduralGroundTexture(resolveGroundDetailKind(sceneTheme, tile));
            if (tileProc) tileProc.repeat.set(safeScale, safeScale);
            wantMap = tileProc;
            wantColorHex = tileBaseHex(tile);
          }
          const changed = mat.map !== wantMap;
          mat.map = wantMap;
          mat.color.set(wantColorHex);
          if (changed) mat.needsUpdate = true;
        } else if (node.userData.isRaceRoadOverlay) {
          const mat = node.material;
          const roadTex = isPlain ? null : (customTex || this.materialPool.getProceduralGroundTexture('race'));
          if (roadTex) roadTex.repeat.set(safeScale, safeScale);
          const changed = mat.map !== roadTex;
          mat.map = roadTex;
          mat.color.set(customTex ? '#ffffff' : '#344653');
          if (changed) mat.needsUpdate = true;
        }
      }
    }

    return this._groundTexState;
  }

  _applyGroundTextureFromMap() {
    const m = this.map || {};
    const aid = typeof m.groundTextureAssetId === 'string' ? m.groundTextureAssetId : '';
    const sc = (m.groundTextureScale !== undefined && m.groundTextureScale !== null && Number.isFinite(Number(m.groundTextureScale)))
      ? Number(m.groundTextureScale)
      : 1;
    const st = m.groundStyle === 'plain' ? 'plain' : 'textured';
    this.setGroundTexture(aid, sc, st);
  }

  _applyTextureToUnsharedMeshes(root, tex, kind) {
    if (!root || !tex || typeof root.traverse !== 'function') return;
    root.traverse((node) => {
      if (!node.isMesh || !node.geometry) return;
      if (kind !== 'creature') {
        ensureGeometryUVs(node.geometry);
      }
      const mats = node.material ? (Array.isArray(node.material) ? node.material : [node.material]) : [];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m || (m.userData && m.userData.sharedMaterial)) continue;
        // Preserve translucent accent rings/veils (portal veil, crystal ground halo)
        if (m.transparent && m.opacity !== undefined && m.opacity < 0.5) continue;
        if (m.map !== tex) {
          m.map = tex;
          m.needsUpdate = true;
        }
      }
    });
  }

  _attachCreatureWaveClip(g, o) {
    if (!g || !o || o.kind !== 'creature') return;
    const ctrl = g.userData && g.userData.creatureCtrl;
    if (!ctrl || !ctrl.decodedClips) return;
    const list = Array.isArray(this.assets) ? this.assets : [];
    const asset = o.assetId ? list.find((a) => a && a.id === o.assetId && a.kind === 'creature') : null;
    const rawWave = asset && asset.creature && asset.creature.clips ? asset.creature.clips.wave : null;
    g.userData._origIdleClip = ctrl.decodedClips.idle || null;
    g.userData._waveClip = null;
    if (!rawWave) return;
    try {
      const dec = decodeClip(rawWave);
      if (dec && Array.isArray(dec.frames) && dec.frames.length > 0 && dec.boneCount > 0) {
        g.userData._waveClip = dec;
        if (!g.userData._origIdleClip) {
          ctrl.decodedClips.idle = dec;
        }
      }
    } catch (e) { /* keep procedural idle fallback */ }
  }

  _makeObjectGroup(o, onMaterial) {
    const texId = (o && typeof o.textureAssetId === 'string') ? o.textureAssetId.trim() : '';
    const objTex = (texId && o.kind !== 'image') ? this._getObjectAssetTexture(texId) : null;
    const texKey = objTex ? (texId + '@' + (objTex.userData && objTex.userData._ver ? objTex.userData._ver : 0)) : '';
    const getMaterial = (bucket, emHex, isOcc, dbl, emInt) => (
      this.materialPool.get(bucket, emHex, isOcc, dbl, emInt, objTex, texKey)
    );
    const g = makeToyMesh(o, this.assets, {
      onMaterial,
      getMaterial,
      onModelReady: (grp) => {
        if (objTex && grp && !grp.userData.disposed) {
          this._applyTextureToUnsharedMeshes(grp, objTex, o.kind);
        }
      },
    });
    if (objTex) {
      g.traverse((node) => {
        if (node.isMesh && node.geometry && o.kind !== 'creature') {
          ensureGeometryUVs(node.geometry);
        }
      });
      this._applyTextureToUnsharedMeshes(g, objTex, o.kind);
    }
    g.userData.textureAssetId = texId;
    g.userData._texKey = texKey;
    if (o.kind === 'creature') {
      this._attachCreatureWaveClip(g, o);
    }
    return g;
  }

  resize() {
    this.w = this.host.clientWidth || 800;
    this.h = this.host.clientHeight || 600;
    const rawDpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    const pxScale = Math.max(1, Number(this._pixelScale) || 1);
    if (this.renderer) {
      let dpr = computeCappedPixelRatio(this.w, this.h, rawDpr, this._isXbox);
      if (pxScale > 1) {
        const block = Math.max(Math.round(pxScale * 0.5 * rawDpr), Math.ceil(Math.sqrt((this.w * this.h * rawDpr * rawDpr) / 230400)));
        dpr = clamp(rawDpr / Math.max(1, block), 0.15, 2);
        if (this.canvas && this.canvas.style) this.canvas.style.imageRendering = 'pixelated';
      } else if (this.canvas && this.canvas.style) {
        this.canvas.style.imageRendering = '';
      }
      this.pixelRatio = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(this.w, this.h, false);
      const bufW = Math.max(1, this.w * dpr);
      const bufH = Math.max(1, this.h * dpr);
      this._styleUniforms.uStyleRes.value.set(1 / bufW, 1 / bufH, bufW, bufH);
      const ar = this.w / Math.max(1, this.h);
      this.perspective.aspect = ar;
      this.perspective.updateProjectionMatrix();
      if (this.sky) this.sky._aspect = ar;
      if (this.viewmodel && typeof this.viewmodel.setAspect === 'function') {
        this.viewmodel.setAspect(ar);
      }
      this._cutUniforms.uCutP.value.w = Math.max(1, Math.round(dpr));
      this.updateCamera();
    } else if (this.ctx) {
      let dpr = Math.min(rawDpr, 2);
      if (pxScale > 1) {
        const block = Math.max(Math.round(pxScale * 0.5 * rawDpr), Math.ceil(Math.sqrt((this.w * this.h * rawDpr * rawDpr) / 129600)));
        dpr = clamp(rawDpr / Math.max(1, block), 0.2, 2);
        if (this.canvas && this.canvas.style) this.canvas.style.imageRendering = 'pixelated';
      } else if (this.canvas && this.canvas.style) {
        this.canvas.style.imageRendering = '';
      }
      this.pixelRatio = dpr;
      this.canvas.width = Math.max(1, Math.round(this.w * dpr));
      this.canvas.height = Math.max(1, Math.round(this.h * dpr));
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  _groundYAt(x, z) {
    if (this.terrainIndex && typeof this.terrainIndex.surfaceY === 'function' && !this.isPlanet) {
      return this.terrainIndex.surfaceY(x, z);
    }
    return 0;
  }

  updateCamera() {
    if (this.viewmodel) this.viewmodel.visible = false;
    if (!this.ortho || !this.perspective || this.playing) return;
    const ar = this.w / Math.max(1, this.h);

    if (this.isPlanet) {
      const pR = (this.terrainIndex && this.terrainIndex.planet && this.terrainIndex.planet.radius) ||
        (this.map && this.map.planet && this.map.planet.radius) || 18;
      if (this.editorProj === 'ortho') {
        this.camera = this.ortho;
        const h = clamp((pR * 1.45) / this.zoom, 4, 48);
        this.ortho.left = -h * ar;
        this.ortho.right = h * ar;
        this.ortho.top = h;
        this.ortho.bottom = -h;
        _tmpV1.set(0, 0, pR + 48).applyQuaternion(this._planetOrbitQuat);
        _tmpV2.set(0, 1, 0).applyQuaternion(this._planetOrbitQuat);
        this.ortho.position.copy(_tmpV1);
        this.ortho.up.copy(_tmpV2);
        this.ortho.lookAt(0, 0, 0);
        this.ortho.updateProjectionMatrix();
        this.ortho.updateMatrixWorld();
      } else {
        this.camera = this.perspective;
        this.perspective.fov = 52;
        this.perspective.near = 0.1;
        this.perspective.far = 650;
        this.perspective.aspect = ar;
        const dist = pR + clamp(16 / this.zoom, 4.5, 85);
        _tmpV1.set(0, 0, dist).applyQuaternion(this._planetOrbitQuat);
        _tmpV2.set(0, 1, 0).applyQuaternion(this._planetOrbitQuat);
        this.perspective.position.copy(_tmpV1);
        this.perspective.up.copy(_tmpV2);
        this.perspective.lookAt(0, 0, 0);
        this.perspective.updateProjectionMatrix();
        this.perspective.updateMatrixWorld();
      }
      return;
    }

    if (this.editorProj === 'perspective') {
      this.camera = this.perspective;
      this.perspective.fov = 52;
      this.perspective.near = 0.1;
      this.perspective.far = 650;
      this.perspective.aspect = ar;
      const dist = clamp(20 / this.zoom, 3.5, 180);
      const gy = this._groundYAt(this.pan.x, this.pan.z);
      const ty = gy + 0.9 + this.pan.y;
      const cElev = Math.cos(this.elevation);
      this.perspective.position.set(
        this.pan.x + Math.sin(this.angle) * dist * cElev,
        ty + Math.sin(this.elevation) * dist,
        this.pan.z + Math.cos(this.angle) * dist * cElev
      );
      this.perspective.up.set(0, 1, 0);
      this.perspective.lookAt(this.pan.x, ty, this.pan.z);
      this.perspective.updateProjectionMatrix();
      this.perspective.updateMatrixWorld();
    } else {
      this.camera = this.ortho;
      const rawH = Math.max(8.2, this.map.depth * 0.65, (this.map.width / ar) * 0.6);
      const focusSpan = Math.min(24, rawH);
      const h = focusSpan / this.zoom;
      this.ortho.left = -h * ar;
      this.ortho.right = h * ar;
      this.ortho.top = h;
      this.ortho.bottom = -h;
      const gy = this._groundYAt(this.pan.x, this.pan.z);
      const ty = gy + 0.2 + this.pan.y;
      this.ortho.position.set(
        this.pan.x + Math.sin(this.angle) * 70 * Math.cos(this.elevation),
        ty + Math.sin(this.elevation) * 70,
        this.pan.z + Math.cos(this.angle) * 70 * Math.cos(this.elevation)
      );
      this.ortho.up.set(0, 1, 0);
      this.ortho.lookAt(this.pan.x, ty, this.pan.z);
      this.ortho.updateProjectionMatrix();
      this.ortho.updateMatrixWorld();
    }
  }

  orbit(dx, dy) {
    if (this.isPlanet) {
      // Incremental trackball quaternion around planet center (0,0,0) -> zero pole lock!
      const localUp = _tmpV1.set(0, 1, 0).applyQuaternion(this._planetOrbitQuat).normalize();
      const localRight = _tmpV2.set(1, 0, 0).applyQuaternion(this._planetOrbitQuat).normalize();
      _tmpQ1.setFromAxisAngle(localUp, -dx * 0.0075);
      _tmpQ2.setFromAxisAngle(localRight, -dy * 0.0075);
      this._planetOrbitQuat.premultiply(_tmpQ1).premultiply(_tmpQ2).normalize();
      this.updateCamera();
      return;
    }
    this.angle += dx * 0.008;
    this.elevation = clamp(this.elevation + dy * 0.005, 0.14, 1.48);
    this.updateCamera();
  }

  panPixels(dx, dy) {
    if (this.renderer) {
      if (this.isPlanet) {
        this.orbit(dx, dy);
        return;
      }
      let units;
      if (this.editorProj === 'perspective') {
        const dist = clamp(20 / this.zoom, 3.5, 180);
        units = (2 * dist * Math.tan((52 * Math.PI) / 360)) / Math.max(1, this.h);
      } else {
        units = (this.ortho.top - this.ortho.bottom) / Math.max(1, this.h);
      }
      this.pan.x -= dx * units * Math.cos(this.angle) + (dy * units * Math.sin(this.angle)) / Math.max(0.28, Math.sin(this.elevation));
      this.pan.z += dx * units * Math.sin(this.angle) - (dy * units * Math.cos(this.angle)) / Math.max(0.28, Math.sin(this.elevation));
    } else {
      const k = this.scale2d();
      this.pan.x -= dx / k;
      if (this.side) this.pan.y += dy / k;
      else this.pan.z -= dy / k;
    }
    this.updateCamera();
  }

  setZoom(z) {
    this.zoom = clamp(z, 0.25, 5);
    this.updateCamera();
  }

  reset() {
    this.angle = 0.54;
    this.elevation = 0.44;
    this.pan = { x: 0, y: 0, z: 0 };
    this._planetOrbitQuat.setFromEuler(new THREE.Euler(-0.32, 0.54, 0, 'YXZ'));
    this.setZoom(1);
  }

  getCameraBasis() {
    if (this.camera) {
      this.camera.updateMatrixWorld();
      const fwd = new THREE.Vector3();
      this.camera.getWorldDirection(fwd);
      const up = this.camera.up.clone().normalize();
      const right = new THREE.Vector3().crossVectors(fwd, up);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();
      return {
        forward: { x: fwd.x, y: fwd.y, z: fwd.z },
        right: { x: right.x, y: right.y, z: right.z },
        up: { x: up.x, y: up.y, z: up.z },
      };
    }
    return {
      forward: { x: 0, y: 0, z: -1 },
      right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    };
  }

  beginPlay(config, player) {
    this.configure(config);
    if (!this.playing) this.savedView = { pan: Object.assign({}, this.pan), zoom: this.zoom };
    this.playing = true;
    const px = (player && player.x) || 0;
    const py = (player && player.y) || 0;
    const pz = (player && player.z) || 0;
    this.followPoint.set(px, py, pz);
    if (player && hasBeh(player, 'drive')) {
      const pAng = player.angle != null ? player.angle : (player.rotation || 0);
      this.cameraYaw = pAng + Math.PI;
    } else {
      this.cameraYaw = ((config && config.yaw) || 0) * Math.PI / 180;
    }
    this.cameraPitch = ((config && config.angle) || 0) * Math.PI / 180;
    this.cameraReady = false;
    this.secondObserverPos = null;
    this._activeObserverId = null;
    this._secondVantageYaw = (player && player.angle !== undefined)
      ? player.angle
      : ((player && player.rotation) || 0);
    this._lastTerrainVersion = -1;
    if (this.viewmodel && this.camConfig.preset !== 'first') {
      this.viewmodel.visible = false;
    }

    if (this.isPlanet) {
      const len = Math.hypot(px, py, pz);
      if (len > 0.1) this._planetCamUp.set(px / len, py / len, pz / len);
      else this._planetCamUp.set(0, 1, 0);
      const tb = tangentBasisFromCam(
        { x: this._planetCamUp.x, y: this._planetCamUp.y, z: this._planetCamUp.z },
        (player && player._fwd) || { x: 0, y: 0, z: 1 },
        null
      );
      this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z).normalize();
    }

    if (this.vfx) this.vfx.clear();
  }

  endPlay() {
    this.playing = false;
    this.cutStrength = 0;
    this.secondObserverPos = null;
    this._vmSwordAnim = 0;
    this._vmSpellAnim = 0;
    this._vmPrevAtk = 0;
    this._vmPrevCast = 0;
    this._activeObserverId = null;
    this._secondVantageYaw = null;
    this._cutUniforms.uCutP.value.z = 0;
    if (this.viewmodel) this.viewmodel.visible = false;
    if (this.vfx) this.vfx.clear();
    if (this.savedView) {
      this.pan = this.savedView.pan;
      this.zoom = this.savedView.zoom;
    }
    if (this.scene && this.scene.map && this.map !== this.scene.map) {
      this.map = this.scene.map;
      this.terrainIndex = new TerrainIndex({ theme: this.scene.theme, map: this.map });
      this._rebuildBlockBatches(this.map, this.terrainIndex);
    }
    if (this.ortho && this.perspective) {
      this.camera = this.editorProj === 'perspective' ? this.perspective : this.ortho;
      this.updateCamera();
    }
  }

  _resolveSecondObserver(player, objects, c) {
    if (!Array.isArray(objects) || !player) return null;
    if (c.secondMode === 'vantage') return null;
    const isPlanet = this.isPlanet;
    let pUx = 0, pUy = 1, pUz = 0;
    if (isPlanet) {
      const pLen = Math.hypot(player.x || 0, player.y || 0, player.z || 0);
      if (pLen > 1e-4) {
        pUx = (player.x || 0) / pLen;
        pUy = (player.y || 0) / pLen;
        pUz = (player.z || 0) / pLen;
      }
    }
    const live = (o) => {
      if (!o || o.removed || o.visible === false || o === player) return false;
      if (isPlanet) {
        const oLen = Math.hypot(o.x || 0, o.y || 0, o.z || 0);
        if (oLen <= 1e-4) return false;
        const dot = (pUx * (o.x || 0) + pUy * (o.y || 0) + pUz * (o.z || 0)) / oLen;
        if (dot < 0.68) return false;
      }
      return true;
    };
    if (c.observerId) {
      for (let i = 0; i < objects.length; i++) {
        if (objects[i] && objects[i].id === c.observerId && live(objects[i])) return objects[i];
      }
    }
    // Auto priority: 1) live boss -> 2) nearest aiDrive rival -> 3) nearest chase/patrol/talk NPC
    let bestBoss = null;
    let bestRival = null;
    let bestRivalD2 = Infinity;
    let bestNpc = null;
    let bestNpcD2 = Infinity;
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (!live(o)) continue;
      const dx = o.x - player.x;
      const dy = (o.y || 0) - (player.y || 0);
      const dz = o.z - player.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (o.kind === 'boss' || hasBeh(o, 'boss')) {
        if (!bestBoss) bestBoss = o;
      } else if (hasBeh(o, 'aiDrive')) {
        if (d2 < bestRivalD2) { bestRivalD2 = d2; bestRival = o; }
      } else if (hasBeh(o, 'chase') || hasBeh(o, 'patrol') || hasBeh(o, 'talk') || o.kind === 'npc') {
        if (d2 < bestNpcD2) { bestNpcD2 = d2; bestNpc = o; }
      }
    }
    return bestBoss || bestRival || bestNpc || null;
  }

  _updateViewmodel(player, t, dt) {
    if (!this.renderer || !this.viewmodel) return;
    const vm = this.viewmodel;
    const show = Boolean(this.playing && this.camConfig.preset === 'first' && player && !player.removed);
    vm.visible = show;
    if (!show) {
      this._vmSwordAnim = 0;
      this._vmSpellAnim = 0;
      this._vmPrevAtk = 0;
      this._vmPrevCast = 0;
      this._vmSwayX = 0;
      this._vmSwayY = 0;
      return;
    }

    if (typeof vm.setAspect === 'function') {
      vm.setAspect(this.w / Math.max(1, this.h));
    }

    const showSword = hasBeh(player, 'melee') || player.kind === 'sword' || player.kind === 'knight';
    const spellBeh = getBeh(player, 'spell');
    const showSpell = Boolean(spellBeh) || hasBeh(player, 'shoot');
    vm.vmSword.visible = showSword;
    vm.vmSpell.visible = showSpell;

    const safeDt = clamp(dt || 0.016, 0.001, 0.05);
    const curYaw = this.cameraYaw || 0;
    let dYaw = curYaw - (this._vmLastYaw || 0);
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    this._vmLastYaw = curYaw;
    const swayDecay = 1 - Math.exp(-12 * safeDt);
    this._vmSwayX += (clamp(-dYaw * 0.25, -0.012, 0.012) - this._vmSwayX) * swayDecay;
    const spd = this.isPlanet
      ? Math.hypot(player.vx || 0, player.vy || 0, player.vz || 0)
      : Math.hypot(player.vx || 0, player.vz || 0);
    const moving = player.animState === 'run' || spd > 0.25;
    const bobAmp = moving ? 0.0038 : 0.0011;
    const bobFreq = moving ? 10.0 : 2.1;
    const bobX = Math.cos(t * bobFreq * 0.5) * bobAmp;
    const bobY = Math.abs(Math.sin(t * bobFreq * 0.5)) * bobAmp;
    const smooth01 = (v) => {
      const c = clamp(v, 0, 1);
      return c * c * (3 - 2 * c);
    };

    if (showSword) {
      const rest = vm.userData.swordRest;
      const rRot = vm.userData.swordRestRot || [-0.22, -0.18, 0.14];
      const atk = Math.max(0, Number(player.attackT) || 0);
      if (atk > this._vmPrevAtk + 0.02 || (atk > 0 && this._vmSwordAnim <= 0 && this._vmPrevAtk <= 0)) {
        this._vmSwordAnim = 1;
      }
      this._vmPrevAtk = atk;
      if (this._vmSwordAnim > 0) {
        this._vmSwordAnim = Math.max(0, this._vmSwordAnim - safeDt / 0.32);
        const u = 1 - this._vmSwordAnim;
        const wind = u < 0.22 ? smooth01(u / 0.22) : (1 - smooth01((u - 0.22) / 0.30));
        const slash = u < 0.18 ? 0 : (u < 0.58 ? smooth01((u - 0.18) / 0.40) : (1 - smooth01((u - 0.58) / 0.42)));
        vm.vmSword.position.set(
          rest[0] + bobX + this._vmSwayX + wind * 0.010 - slash * 0.042,
          rest[1] - bobY + wind * 0.015 - slash * 0.012,
          rest[2] + wind * 0.012 - slash * 0.032
        );
        vm.vmSword.rotation.set(
          rRot[0] + bobY * 5 + wind * 0.24 - slash * 1.02,
          rRot[1] + this._vmSwayX * 1.4 - wind * 0.12 - slash * 0.32,
          rRot[2] - bobX * 4 - wind * 0.26 + slash * 0.58
        );
      } else {
        vm.vmSword.position.set(rest[0] + bobX + this._vmSwayX, rest[1] - bobY, rest[2]);
        vm.vmSword.rotation.set(rRot[0] + bobY * 5, rRot[1] + this._vmSwayX * 1.4, rRot[2] - bobX * 4);
      }
    }

    if (showSpell) {
      const rest = vm.userData.spellRest;
      const sRot = vm.userData.spellRestRot || [-0.10, 0.16, -0.08];
      const elem = (spellBeh && spellBeh.element && SPELL_ORB_PALETTE[spellBeh.element]) ? spellBeh.element : 'fire';
      const pal = SPELL_ORB_PALETTE[elem];
      vm.spellOrbMat.color.set(pal.color);
      vm.spellOrbMat.emissive.set(pal.emissive);
      if (vm.spellRingMat) vm.spellRingMat.color.set(pal.ring);

      const cast = Math.max(0, Number(player.castT) || 0);
      if (cast > this._vmPrevCast + 0.02 || (cast > 0 && this._vmSpellAnim <= 0 && this._vmPrevCast <= 0)) {
        this._vmSpellAnim = 1;
      }
      this._vmPrevCast = cast;
      let flare = 0;
      if (this._vmSpellAnim > 0) {
        this._vmSpellAnim = Math.max(0, this._vmSpellAnim - safeDt / 0.36);
        const u = 1 - this._vmSpellAnim;
        const charge = u < 0.24 ? smooth01(u / 0.24) : (1 - smooth01((u - 0.24) / 0.26));
        const thrust = u < 0.20 ? 0 : (u < 0.58 ? smooth01((u - 0.20) / 0.38) : (1 - smooth01((u - 0.58) / 0.42)));
        flare = clamp(charge * 0.55 + thrust, 0, 1.15);
        vm.vmSpell.position.set(
          rest[0] - bobX + this._vmSwayX - charge * 0.008 + thrust * 0.016,
          rest[1] - bobY - charge * 0.006 + thrust * 0.014,
          rest[2] + charge * 0.010 - thrust * 0.044
        );
        vm.vmSpell.rotation.set(
          sRot[0] + charge * 0.14 - thrust * 0.42,
          sRot[1] + this._vmSwayX * 1.4 + thrust * 0.18,
          sRot[2] + bobX * 3 - thrust * 0.08
        );
      } else {
        vm.vmSpell.position.set(rest[0] - bobX + this._vmSwayX, rest[1] - bobY, rest[2]);
        vm.vmSpell.rotation.set(sRot[0] + bobY * 4, sRot[1] + this._vmSwayX * 1.4, sRot[2] + bobX * 3);
      }
      vm.spellOrb.rotation.y = t * 2.6 + flare * 3.5;
      vm.spellOrb.rotation.x = t * 1.8;
      vm.spellOrb.scale.setScalar(1 + flare * 0.52 + Math.sin(t * 5) * 0.05);
      vm.spellOrbMat.emissiveIntensity = 0.85 + flare * 1.15;
      if (vm.spellRing) {
        vm.spellRing.rotation.z = t * 3.2;
        vm.spellRing.scale.setScalar(1 + flare * 0.35);
      }
    }
  }

  updatePlayCamera(player, dt, shakeOffset, objects) {
    if (!player) return;
    const c = this.camConfig;
    const aXZ = 1 - Math.exp(-18 * dt);
    const aY = 1 - Math.exp(-14 * dt);
    const aCam = 1 - Math.exp(-12 * dt);
    const aPull = 1 - Math.exp(-24 * dt);
    const target = _tmpV1.set(player.x, player.y || 0, player.z);
    if (c.follow || c.preset === 'first' || c.preset === 'third' || c.preset === 'second' || c.preset === 'side') {
      if (!this.cameraReady || this.followPoint.distanceToSquared(target) > 64) {
        this.followPoint.copy(target);
        this.cameraReady = false;
      } else if (this.isPlanet) {
        const curLen = this.followPoint.length();
        const tgtLen = target.length();
        if (tgtLen > 1e-4 && curLen > 1e-4) {
          const smoothR = curLen + (tgtLen - curLen) * aY;
          if (c.preset === 'first') {
            this.followPoint.copy(target).multiplyScalar(smoothR / tgtLen);
          } else {
            _tmpV5.copy(this.followPoint).multiplyScalar(1 / curLen);
            _tmpV6.copy(target).multiplyScalar(1 / tgtLen);
            _tmpV5.lerp(_tmpV6, aXZ);
            if (_tmpV5.lengthSq() > 1e-8) _tmpV5.normalize();
            else _tmpV5.copy(_tmpV6);
            this.followPoint.copy(_tmpV5).multiplyScalar(smoothR);
          }
        } else {
          this.followPoint.lerp(target, c.preset === 'first' ? 1 : aXZ);
        }
      } else if (c.preset === 'first') {
        this.followPoint.x = target.x;
        this.followPoint.z = target.z;
        this.followPoint.y += (target.y - this.followPoint.y) * aY;
      } else {
        this.followPoint.x += (target.x - this.followPoint.x) * aXZ;
        this.followPoint.z += (target.z - this.followPoint.z) * aXZ;
        this.followPoint.y += (target.y - this.followPoint.y) * aY;
      }
    } else {
      this.followPoint.set(0, 0, 0);
    }
    if (!this.renderer) return;

    const sx = shakeOffset ? shakeOffset.x : 0;
    const sy = shakeOffset ? shakeOffset.y : 0;
    const sz = shakeOffset ? shakeOffset.z : 0;
    const ar = this.w / Math.max(1, this.h);

    if (this.viewmodel && c.preset !== 'first') {
      this.viewmodel.visible = false;
    }

    const prevObserverId = this._activeObserverId;
    this.secondObserverPos = null;
    this._activeObserverId = null;

    if (c.preset === 'first') {
      this.camera = this.perspective;
      this.perspective.fov = 72;
      this.perspective.near = 0.05;
      this.perspective.far = 450;
      this.perspective.aspect = ar;
      this.perspective.updateProjectionMatrix();

      const f = this.followPoint;
      const yaw = this.cameraYaw || 0;
      const pitch = clamp(this.cameraPitch || 0, -1.35, 1.35);
      this.cameraPitch = pitch;
      const eyeH = (Number.isFinite(Number(c.height)) ? Number(c.height) : 1.35) * (player.scale || 1);

      if (this.isPlanet) {
        const len = Math.hypot(f.x, f.y, f.z) || 1;
        const U = _tmpV2.set(f.x / len, f.y / len, f.z / len);
        // Parallel-transport camera reference forward across sphere surface (pole-free)
        if (this._planetCamUp.dot(U) < 0.999999) {
          _tmpQ1.setFromUnitVectors(this._planetCamUp, U);
          this._planetCamRefFwd.applyQuaternion(_tmpQ1);
        }
        this._planetCamRefFwd.addScaledVector(U, -this._planetCamRefFwd.dot(U));
        if (this._planetCamRefFwd.lengthSq() < 1e-6) {
          const tb = tangentBasisFromCam({ x: U.x, y: U.y, z: U.z }, player._fwd || { x: 0, y: 0, z: 1 }, null);
          this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z);
        } else {
          this._planetCamRefFwd.normalize();
        }
        this._planetCamUp.copy(U);

        const fwdRot = rodriguesRotate(this._planetCamRefFwd.x, this._planetCamRefFwd.y, this._planetCamRefFwd.z, U.x, U.y, U.z, yaw);
        const fwd = _tmpV3.set(fwdRot.x, fwdRot.y, fwdRot.z).normalize();
        const right = _tmpV4.crossVectors(fwd, U).normalize();
        const lookRot = rodriguesRotate(fwd.x, fwd.y, fwd.z, right.x, right.y, right.z, -pitch);
        const lookDir = _tmpV3.set(lookRot.x, lookRot.y, lookRot.z).normalize();
        const localUp = _tmpV1.crossVectors(right, lookDir).normalize();

        this.camera.position.set(
          f.x + U.x * eyeH + sx * 0.25,
          f.y + U.y * eyeH + sy * 0.25,
          f.z + U.z * eyeH + sz * 0.25
        );
        _tmpV5.copy(lookDir).negate();
        _tmpM1.makeBasis(right, localUp, _tmpV5);
        this.camera.quaternion.setFromRotationMatrix(_tmpM1);
        if (sx !== 0 || sy !== 0) {
          _tmpE1.set(sy * 0.06, sx * 0.06, sx * 0.04, 'YXZ');
          _tmpQ2.setFromEuler(_tmpE1);
          this.camera.quaternion.multiply(_tmpQ2);
        }
        this.camera.up.copy(localUp);
      } else {
        this.camera.up.set(0, 1, 0);
        this.camera.position.set(f.x + sx * 0.25, f.y + eyeH + sy * 0.25, f.z + sz * 0.25);
        _tmpE1.set(-pitch + sy * 0.06, yaw + sx * 0.06, sx * 0.04, 'YXZ');
        this.camera.quaternion.setFromEuler(_tmpE1);
      }
      this.cameraReady = true;
    } else if (c.preset === 'second') {
      this.camera = this.perspective;
      this.perspective.fov = 62;
      this.perspective.near = 0.08;
      this.perspective.far = 450;
      this.perspective.aspect = ar;
      this.perspective.updateProjectionMatrix();

      const f = this.followPoint;
      const pScale = player.scale || 1;
      const obs = this._resolveSecondObserver(player, objects || this._lastObjects, c);
      let desiredPos;
      let lookTarget;
      const desiredUp = _tmpV4.set(0, 1, 0);

      if (this.isPlanet) {
        const pLen = Math.hypot(f.x, f.y, f.z) || 1;
        const pUp = _tmpV2.set(f.x / pLen, f.y / pLen, f.z / pLen);
        lookTarget = _tmpV3.set(f.x + pUp.x * 0.9 * pScale, f.y + pUp.y * 0.9 * pScale, f.z + pUp.z * 0.9 * pScale);
        if (obs) {
          this._activeObserverId = obs.id;
          const oLen = Math.hypot(obs.x, obs.y || 0, obs.z) || 1;
          const oUp = _tmpV5.set(obs.x / oLen, (obs.y || 0) / oLen, obs.z / oLen);
          const oSc = obs.scale || 1;
          const eye = _tmpV6.set(obs.x + oUp.x * 1.25 * oSc, (obs.y || 0) + oUp.y * 1.25 * oSc, obs.z + oUp.z * 1.25 * oSc);
          const toP = _tmpV7.copy(lookTarget).sub(eye);
          if (toP.lengthSq() > 1e-4) toP.normalize();
          desiredPos = eye.addScaledVector(toP, 0.35 * oSc);
          desiredUp.copy(oUp);
          // Track tangent direction toward observer (un-rotated by -cameraYaw so observer-death/horizon failover stays seamless)
          const toObs = _tmpV8.copy(desiredPos).sub(f);
          toObs.addScaledVector(pUp, -toObs.dot(pUp));
          if (toObs.lengthSq() > 1e-6) {
            toObs.normalize();
            const unYaw = -(this.cameraYaw || 0);
            if (unYaw) {
              const rot = rodriguesRotate(toObs.x, toObs.y, toObs.z, pUp.x, pUp.y, pUp.z, unYaw);
              this._planetCamRefFwd.set(rot.x, rot.y, rot.z).normalize();
            } else {
              this._planetCamRefFwd.copy(toObs);
            }
            this._planetCamUp.copy(pUp);
          }
        } else {
          // Front Vantage on planet: parallel-transport stable vantage direction (NEVER tied to player._fwd)
          if (this._planetCamUp.dot(pUp) < 0.999999) {
            if (this._planetCamUp.dot(pUp) < -0.95) {
              const tb = tangentBasisFromCam({ x: pUp.x, y: pUp.y, z: pUp.z }, { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
              this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z);
            } else {
              _tmpQ1.setFromUnitVectors(this._planetCamUp, pUp);
              this._planetCamRefFwd.applyQuaternion(_tmpQ1);
            }
          }
          this._planetCamRefFwd.addScaledVector(pUp, -this._planetCamRefFwd.dot(pUp));
          if (this._planetCamRefFwd.lengthSq() < 1e-6) {
            const tb = tangentBasisFromCam({ x: pUp.x, y: pUp.y, z: pUp.z }, { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
            this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z);
          } else {
            this._planetCamRefFwd.normalize();
          }
          this._planetCamUp.copy(pUp);
          const yawOff = this.cameraYaw || 0;
          const vDir = yawOff
            ? rodriguesRotate(this._planetCamRefFwd.x, this._planetCamRefFwd.y, this._planetCamRefFwd.z, pUp.x, pUp.y, pUp.z, yawOff)
            : this._planetCamRefFwd;
          const dist = Math.max(3.5, Number(c.distance) || 6.2);
          const h = Math.max(1.2, Number(c.height) || 2.6);
          desiredPos = _tmpV6.set(
            f.x + vDir.x * dist + pUp.x * h,
            f.y + vDir.y * dist + pUp.y * h,
            f.z + vDir.z * dist + pUp.z * h
          );
          desiredUp.copy(pUp);
        }
        // Clamp 2nd-person cam strictly above planet terrain surface
        if (this.terrainIndex && this.terrainIndex.planet) {
          const pl = desiredPos.length() || 1;
          const minR = this.terrainIndex.planet.sampleRadius(desiredPos.x / pl, desiredPos.y / pl, desiredPos.z / pl) + 0.6;
          if (pl < minR) desiredPos.multiplyScalar(minR / pl);
        }
      } else {
        lookTarget = _tmpV3.set(f.x, f.y + 0.95 * pScale, f.z);
        if (obs) {
          this._activeObserverId = obs.id;
          const oSc = obs.scale || 1;
          const eye = _tmpV6.set(obs.x, (obs.y || 0) + 1.25 * oSc, obs.z);
          const toP = _tmpV7.copy(lookTarget).sub(eye);
          if (toP.lengthSq() > 1e-4) toP.normalize();
          desiredPos = eye.addScaledVector(toP, 0.35 * oSc);
        } else {
          // Dramatic front-vantage chase locked to stable/damped vantage yaw (NEVER instantaneous player.angle!)
          if (prevObserverId && this.cameraReady) {
            const fdx = this._camBasePos.x - f.x;
            const fdz = this._camBasePos.z - f.z;
            if (Math.hypot(fdx, fdz) > 1e-3) {
              this._secondVantageYaw = Math.atan2(fdx, fdz) - (this.cameraYaw || 0);
            }
          }
          if (this._secondVantageYaw === null || !Number.isFinite(this._secondVantageYaw)) {
            this._secondVantageYaw = player.angle !== undefined ? player.angle : (player.rotation || 0);
          }
          const ang = this._secondVantageYaw + (this.cameraYaw || 0);
          const dist = Math.max(3.5, Number(c.distance) || 6.2);
          const h = Math.max(1.2, Number(c.height) || 2.6);
          desiredPos = _tmpV6.set(
            f.x + Math.sin(ang) * dist,
            Math.max(f.y + 0.6, f.y + h),
            f.z + Math.cos(ang) * dist
          );
        }
        // Clamp 2nd-person cam above sculpted hills (>= surfaceY + 0.6)
        const camGround = this._groundYAt(desiredPos.x, desiredPos.z);
        if (desiredPos.y < camGround + 0.6) desiredPos.y = camGround + 0.6;
      }

      if (desiredUp.lengthSq() < 1e-8) desiredUp.set(0, 1, 0);
      else desiredUp.normalize();

      const baseFinite = Number.isFinite(this._camBasePos.x) && Number.isFinite(this._camBasePos.y) && Number.isFinite(this._camBasePos.z);
      if (!this.cameraReady || !baseFinite) {
        this._camBasePos.copy(desiredPos);
        this.lookAtPoint.copy(lookTarget);
        this.camera.up.copy(desiredUp);
        this.cameraReady = true;
      } else if (this.camera.up.dot(desiredUp) < -0.95) {
        // Antipode switch guard: snap cleanly instead of lerping through zero
        this._camBasePos.copy(desiredPos);
        this.lookAtPoint.copy(lookTarget);
        this.camera.up.copy(desiredUp);
      } else {
        this._camBasePos.lerp(desiredPos, aCam);
        this.lookAtPoint.lerp(lookTarget, aCam);
        this.camera.up.lerp(desiredUp, aCam);
        if (this.camera.up.length() < 1e-4) {
          this.camera.up.copy(desiredUp);
        } else {
          this.camera.up.normalize();
        }
      }
      // Apply shake strictly AFTER smoothing so camera.position never feeds shake back into lerp
      this.camera.position.set(this._camBasePos.x + sx, this._camBasePos.y + sy, this._camBasePos.z + sz);
      this.camera.lookAt(this.lookAtPoint.x + sx * 0.3, this.lookAtPoint.y + sy * 0.3, this.lookAtPoint.z + sz * 0.3);
      this.secondObserverPos = {
        x: this._camBasePos.x,
        y: this._camBasePos.y,
        z: this._camBasePos.z,
      };
    } else if (c.preset === 'third') {
      this.camera = this.perspective;
      this.perspective.fov = 58;
      this.perspective.near = 0.08;
      this.perspective.far = 550;
      this.perspective.aspect = ar;
      this.perspective.updateProjectionMatrix();

      const f = this.followPoint;
      const yaw = this.cameraYaw || 0;
      const pitch = clamp(this.cameraPitch || 0, -0.55, 1.15);
      this.cameraPitch = pitch;

      if (this.isPlanet) {
        const len = Math.hypot(f.x, f.y, f.z) || 1;
        const U = _tmpV2.set(f.x / len, f.y / len, f.z / len);
        // Parallel-transport tangent north N' without pole lock
        if (this._planetCamUp.dot(U) < 0.999999) {
          if (this._planetCamUp.dot(U) < -0.95) {
            const tb = tangentBasisFromCam({ x: U.x, y: U.y, z: U.z }, player._fwd || { x: 0, y: 0, z: 1 }, null);
            this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z);
          } else {
            _tmpQ1.setFromUnitVectors(this._planetCamUp, U);
            this._planetCamRefFwd.applyQuaternion(_tmpQ1);
          }
        }
        this._planetCamRefFwd.addScaledVector(U, -this._planetCamRefFwd.dot(U));
        if (this._planetCamRefFwd.lengthSq() < 1e-6) {
          const tb = tangentBasisFromCam({ x: U.x, y: U.y, z: U.z }, player._fwd || { x: 0, y: 0, z: 1 }, null);
          this._planetCamRefFwd.set(tb.forward.x, tb.forward.y, tb.forward.z);
        } else {
          this._planetCamRefFwd.normalize();
        }
        this._planetCamUp.copy(U);

        const N = this._planetCamRefFwd;
        const E = _tmpV3.crossVectors(N, U).normalize();
        const look = _tmpV4.copy(f).addScaledVector(U, 0.9 * (player.scale || 1));
        const radialOffset = _tmpV5.set(0, 0, 0)
          .addScaledVector(E, Math.sin(yaw))
          .addScaledVector(N, Math.cos(yaw))
          .multiplyScalar(c.distance * Math.cos(pitch));
        const position = _tmpV6.copy(look)
          .add(radialOffset)
          .addScaledVector(U, c.height + c.distance * Math.sin(pitch) * 0.45);

        // Clamp camera strictly above planet surface
        if (this.terrainIndex && this.terrainIndex.planet) {
          const pl = position.length() || 1;
          const minR = this.terrainIndex.planet.sampleRadius(position.x / pl, position.y / pl, position.z / pl) + 0.55;
          if (pl < minR) position.multiplyScalar(minR / pl);
        }

        if (!this.cameraReady || this._camBasePos.distanceToSquared(position) > 64) {
          this._camBasePos.copy(position);
          this.lookAtPoint.copy(look);
          this.camera.up.copy(U);
          this.cameraReady = true;
        } else if (this.camera.up.dot(U) < -0.95) {
          this._camBasePos.copy(position);
          this.lookAtPoint.copy(look);
          this.camera.up.copy(U);
        } else {
          this._camBasePos.lerp(position, aCam);
          this.lookAtPoint.lerp(look, aCam);
          this.camera.up.lerp(U, aCam);
          if (this.camera.up.length() < 1e-4) {
            this.camera.up.copy(U);
          } else {
            this.camera.up.normalize();
          }
        }
        this.camera.position.set(this._camBasePos.x + sx, this._camBasePos.y + sy, this._camBasePos.z + sz);
        this.camera.lookAt(this.lookAtPoint.x + sx * 0.3, this.lookAtPoint.y + sy * 0.3, this.lookAtPoint.z + sz * 0.3);
      } else {
        const look = _tmpV2.set(f.x, f.y + 0.9, f.z);
        const position = _tmpV3.set(
          f.x + Math.sin(yaw) * c.distance * Math.cos(pitch),
          Math.max(f.y + 0.25, f.y + c.height + Math.sin(pitch) * c.distance * 0.45),
          f.z + Math.cos(yaw) * c.distance * Math.cos(pitch)
        );
        const direction = _tmpV5.copy(position).sub(look);
        const distance = direction.length();
        let occluded = false;
        if (distance > 0.001) {
          direction.normalize();
          for (let d = 0.5; d < distance; d += 0.25) {
            const point = _tmpV6.copy(look).addScaledVector(direction, d);
            if (this.terrainIndex && this.terrainIndex.blocked(point.x, point.z, point.y, 0.15, 0.12)) {
              position.copy(look).addScaledVector(direction, Math.max(0.4, d - 0.3));
              occluded = true;
              break;
            }
          }
        }
        // Keep above sculpted hills
        const camGround = this._groundYAt(position.x, position.z);
        if (position.y < camGround + 0.45) position.y = camGround + 0.45;

        this.camera.up.set(0, 1, 0);
        if (!this.cameraReady || this._camBasePos.distanceToSquared(position) > 64) {
          this._camBasePos.copy(position);
          this.lookAtPoint.copy(look);
          this.cameraReady = true;
        } else {
          const pullingIn = occluded && position.distanceToSquared(look) < this._camBasePos.distanceToSquared(look);
          this._camBasePos.lerp(position, pullingIn ? aPull : aCam);
          this.lookAtPoint.lerp(look, aCam);
        }
        this.camera.position.set(this._camBasePos.x + sx, this._camBasePos.y + sy, this._camBasePos.z + sz);
        this.camera.lookAt(this.lookAtPoint.x + sx * 0.3, this.lookAtPoint.y + sy * 0.3, this.lookAtPoint.z + sz * 0.3);
      }
    } else {
      this.camera = this.ortho;
      const h = c.distance * 0.95;
      Object.assign(this.ortho, { left: -h * ar, right: h * ar, top: h, bottom: -h });
      const f = this.followPoint;
      this.camera.up.set(0, 1, 0);
      this.camera.position.set(
        f.x + Math.sin(0.62 + (this.cameraYaw || 0)) * c.distance * 3 + sx,
        f.y + c.height + Math.sin(c.angle * Math.PI / 180) * c.distance * 3 + sy,
        f.z + Math.cos(0.62 + (this.cameraYaw || 0)) * c.distance * 3 + sz
      );
      this.camera.lookAt(f.x + sx * 0.3, f.y + 0.3 + sy * 0.3, f.z + sz * 0.3);
      this.camera.updateProjectionMatrix();
      this.cameraReady = true;
    }
    this.camera.updateMatrixWorld();
  }

  updateCutaway(player, dt) {
    const preset = this.camConfig.preset;
    const isSecondVantage = preset === 'second' && !this._activeObserverId;
    const active = Boolean(this.playing && player && this.camera && (preset === 'third' || preset === 'iso' || isSecondVantage));
    const target = active ? 0.95 : 0;
    const rate = 1 - Math.exp(-10 * dt);
    this.cutStrength += (target - this.cutStrength) * rate;
    if (this.cutStrength < 0.005) this.cutStrength = 0;

    const u = this._cutUniforms;
    u.uCutP.value.z = this.cutStrength;
    if (!active || this.cutStrength <= 0.005) return;

    const camPos = this.camera.position;
    let bx = player.x;
    let by = (player.y || 0) + 0.9 * (player.scale || 1);
    let bz = player.z;
    if (this.isPlanet) {
      const rl = Math.hypot(player.x, player.y || 0, player.z) || 1;
      const off = 0.9 * (player.scale || 1);
      bx = player.x + (player.x / rl) * off;
      by = (player.y || 0) + ((player.y || 0) / rl) * off;
      bz = player.z + (player.z / rl) * off;
    }
    const abx = bx - camPos.x;
    const aby = by - camPos.y;
    const abz = bz - camPos.z;
    const dist2 = Math.max(0.01, abx * abx + aby * aby + abz * abz);
    const dist = Math.sqrt(dist2);

    u.uCutA.value.set(camPos.x, camPos.y, camPos.z, 1 / dist2);
    u.uCutAB.value.set(abx, aby, abz, dist);
    const rInner = 0.85;
    const rOuter = 1.65;
    u.uCutP.value.x = rInner * rInner;
    u.uCutP.value.y = 1 / Math.max(0.01, rOuter * rOuter - rInner * rInner);
  }

  disposeTree(root) {
    if (!root || typeof root.traverse !== 'function') return;
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const instancedMeshes = new Set();
    const skeletons = new Set();
    const disposedSkeletons = new Set();
    const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];
    root.traverse((o) => {
      o.userData.disposed = true;
      if (o.userData.creatureCtrl && o.userData.creatureCtrl.dispose) {
        if (o.userData.creatureCtrl.skeleton) disposedSkeletons.add(o.userData.creatureCtrl.skeleton);
        o.userData.creatureCtrl.dispose();
        o.userData.creatureCtrl = null;
      }
      if (o.userData.mixer && o.userData.mixer.stopAllAction) o.userData.mixer.stopAllAction();
      if (o.isInstancedMesh && typeof o.dispose === 'function') instancedMeshes.add(o);
      if (o.isSkinnedMesh && o.skeleton && typeof o.skeleton.dispose === 'function') skeletons.add(o.skeleton);
      if (o.userData && o.userData._retainedToyGeo) {
        const retainedGeo = o.userData._retainedToyGeoRef || o.geometry;
        o.userData._retainedToyGeo = false;
        o.userData._retainedToyGeoRef = null;
        if (retainedGeo) releaseToyGeometry(retainedGeo);
      }
      if (o.geometry && (!o.geometry.userData || !o.geometry.userData.sharedToyGeo)) geometries.add(o.geometry);
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (m && (!m.userData || !m.userData.sharedMaterial)) {
          materials.add(m);
        }
        if (m) {
          for (let k = 0; k < texKeys.length; k++) {
            const tex = m[texKeys[k]];
            if (tex && (!tex.userData || !tex.userData.cachedModelTexture)) textures.add(tex);
          }
        }
      }
    });
    skeletons.forEach((sk) => { if (!disposedSkeletons.has(sk)) sk.dispose(); });
    instancedMeshes.forEach((im) => im.dispose());
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }

  setLang(lang) {
    this.lang = lang || 'en';
  }

  setWorldStyle(style = 'planetfolk', styleParams = null) {
    const def = VISUAL_STYLE_DEFS[style] || VISUAL_STYLE_DEFS.planetfolk;
    const sp = styleParams && typeof styleParams === 'object' ? styleParams : {};
    const numOpt = (v, fb) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? fb : Number(v));
    this.style = VISUAL_STYLE_DEFS[style] ? style : 'planetfolk';
    this.styleParams = sp;

    const outline = clamp(numOpt(sp.outline, def.outline), 0, 1);
    const sat = clamp(numOpt(sp.sat, def.sat), 0, 2);
    const warmth = clamp(numOpt(sp.warmth, def.warmth), -1, 1);
    const pixelScale = Math.round(clamp(numOpt(sp.pixelScale, def.pixelScale), 1, 6));
    const contrast = clamp(numOpt(sp.contrast, def.contrast), 0.5, 2);
    const vignette = clamp(numOpt(sp.vignette, def.vignette), 0, 1);
    const glow = clamp(numOpt(sp.glow, def.glow), 0, 1);
    const posterize = Math.round(clamp(numOpt(sp.posterize, def.posterize), 0, 16));

    this._styleUniforms.uStyleMode.value = def.index;
    this._styleUniforms.uStyleP1.value.set(outline, sat, warmth, pixelScale);
    this._styleUniforms.uStyleP2.value.set(contrast, vignette, glow, posterize);

    if (this.sky && typeof this.sky.setStyle === 'function') {
      this.sky.setStyle(def.index, contrast, vignette, glow, posterize, sat, warmth);
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = def.exposure;
    }
    if (this.worldConfig) {
      this.worldConfig = Object.assign({}, this.worldConfig, { style: this.style, styleParams: sp });
    }
    const prevPx = this._pixelScale;
    this._pixelScale = pixelScale;
    if (prevPx !== pixelScale) {
      this.resize();
    }
  }

  setBackdrop(backdropAssetId = '', assets = this.assets) {
    this.worldConfig = Object.assign({}, this.worldConfig, { backdropAssetId: backdropAssetId || '' });
    const asset = this.worldConfig.backdropAssetId
      ? assets.find((a) => a.id === this.worldConfig.backdropAssetId && a.kind === 'image')
      : null;
    const src = (asset && asset.src) || '';
    if (this.renderer) {
      if (!src) {
        if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
        this.backdropSrc = '';
        this.world.background = null;
        if (this.sky) this.sky.mesh.visible = true;
      } else if (src !== this.backdropSrc) {
        this.backdropSrc = src;
        const tex = new THREE.TextureLoader().load(src, () => {
          if (this.backdropSrc === src && this.world) this.world.background = tex;
        });
        tex.colorSpace = THREE.SRGBColorSpace;
        if (this.backdropTex) this.backdropTex.dispose();
        this.backdropTex = tex;
        this.world.background = tex;
        if (this.sky) this.sky.mesh.visible = false;
      } else if (this.sky) {
        this.sky.mesh.visible = !this.world.background;
      }
    } else if (src !== this.backdropSrc) {
      this.backdropSrc = src;
      if (src) {
        const im = new Image();
        im.src = src;
        this.backdropImage = im;
      } else {
        this.backdropImage = null;
      }
    }
  }

  setScene(s, assets = [], worldConfig = this.worldConfig) {
    this.scene = s;
    this.map = s.map || defaultMap(s.theme);
    this.assets = assets;
    this.worldConfig = Object.assign({ backdropAssetId: '' }, worldConfig || {});
    this._batchingEnabled = this.worldConfig.batching !== false;
    this.palette = PALETTES[s.theme] || PALETTES.forest;
    if (this.host && this.host.dataset) this.host.dataset.theme = s.theme;

    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      const sig = (a.src || '') + '|' + (a.thumb || '') + '|' + (a.voxel && a.voxel.cells ? a.voxel.cells : '');
      if (this.assetSources.get(a.id) !== sig) {
        const keys = Array.from(this.images.keys());
        for (let j = 0; j < keys.length; j++) {
          if (keys[j].endsWith('|' + a.id)) this.images.delete(keys[j]);
        }
        this.assetSources.set(a.id, sig);
      }
    }

    this._refreshCustomAssetTextures(assets);
    this.setBackdrop(this.worldConfig.backdropAssetId || '', assets);
    this.setWorldStyle(this.worldConfig.style || 'planetfolk', this.worldConfig.styleParams);
    this._applyAtmosphere(0);
    this.setTerrain(s);
    if (!this.renderer) return;

    this._syncCustomViewmodelHand();

    this.disposeTree(this.content);
    this.content.clear();
    this.meshes.clear();
    if (this.batchManager) this.batchManager.clearAll();

    const onMaterial = (mat, isOccluder) => {
      patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOccluder));
    };
    const resolveObjTex = (texId) => this._getObjectAssetTexture(texId);

    const objs = s.objects || [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (this._batchingEnabled && this.batchManager && this.batchManager.canBatch(o)) {
        continue;
      }
      const g = this._makeObjectGroup(o, onMaterial);
      this.content.add(g);
      this.meshes.set(o.id, g);
    }

    if (this._batchingEnabled && this.batchManager) {
      this.batchManager.syncObjects(objs, 0, null, this.isPlanet, null, resolveObjTex);
      this.batchManager.shrinkUnused();
    } else if (this.batchManager) {
      this.batchManager.shrinkUnused();
    }

    this.updateCamera();
  }

  _usesStreamedSkirt() {
    const m = this.map;
    if (!m || m.worldShape === 'planet') return false;
    const hasHf = Boolean(
      (this.terrainIndex && this.terrainIndex.hasHeightfield) ||
      m.worldShape === 'infinite' ||
      m.hills ||
      (m.chunks && Object.keys(m.chunks).length > 0)
    );
    return isStreamedTerrainMap(m, hasHf);
  }

  _updateSunShadow() {
    if (!this.renderer || !this.sun || !this.sun.shadow || !this.sun.shadow.camera || !this.map) return;
    const cam = this.sun.shadow.camera;
    const dir = this._sunDir;
    if (this.isPlanet) {
      const pR = (this.terrainIndex && this.terrainIndex.planet && this.terrainIndex.planet.radius) ||
        (this.map.planet && Number(this.map.planet.radius)) || 18;
      const dist = Math.max(24, pR + 18);
      const extent = Math.min(64, Math.max(20, pR * 1.35));
      const far = dist + pR + 24;
      this.sun.target.position.set(0, 0, 0);
      this.sun.position.set(dir.x * dist, dir.y * dist, dir.z * dist);
      if (Math.abs(this._lastShadowExtent - extent) > 0.05 || Math.abs(this._lastShadowFar - far) > 0.5) {
        cam.left = -extent;
        cam.right = extent;
        cam.top = extent;
        cam.bottom = -extent;
        cam.near = 1;
        cam.far = far;
        cam.updateProjectionMatrix();
        this._lastShadowExtent = extent;
        this._lastShadowFar = far;
      }
      this.sun.target.updateMatrixWorld();
      return;
    }

    const m = this.map;
    const isLargeOrInf = this.isInfinite || m.width > 48 || m.depth > 48;
    const followTarget = isLargeOrInf || (this.playing && (m.width > 36 || m.depth > 36));
    let fx = 0;
    let fy = 0;
    let fz = 0;
    if (followTarget) {
      const rawX = this.playing ? this.followPoint.x : this.pan.x;
      const rawZ = this.playing ? this.followPoint.z : this.pan.z;
      const rawY = this.playing ? this.followPoint.y : (this._groundYAt(rawX, rawZ) + this.pan.y);
      // Quantize shadow target to a 2m grid to avoid shadow swimming while moving
      fx = Math.round(rawX * 0.5) * 2;
      fz = Math.round(rawZ * 0.5) * 2;
      fy = Math.round(rawY * 0.5) * 2;
    }
    const gridSpan = this.isInfinite ? 48 : Math.min(128, Math.max(m.width || 18, m.depth || 12));
    const extent = this.playing
      ? Math.min(24, Math.max(16, gridSpan * 0.65))
      : (this.isInfinite ? 34 : Math.min(44, Math.max(18, gridSpan * 0.65)));
    const dist = Math.max(28, extent * 1.15);
    const far = dist * 2.5 + 32;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx + dir.x * dist, fy + dir.y * dist, fz + dir.z * dist);
    if (Math.abs(this._lastShadowExtent - extent) > 0.05 || Math.abs(this._lastShadowFar - far) > 0.5) {
      cam.left = -extent;
      cam.right = extent;
      cam.top = extent;
      cam.bottom = -extent;
      cam.near = 1;
      cam.far = far;
      cam.updateProjectionMatrix();
      this._lastShadowExtent = extent;
      this._lastShadowFar = far;
    }
    this.sun.target.updateMatrixWorld();
  }

  _applyAtmosphere(t) {
    if (!this.renderer || !this.sky || !this.scene) return;
    const skybox = (this.scene && this.scene.skybox) || (this.worldConfig && this.worldConfig.skybox) || 'auto';
    const look = this.sky.apply(this.scene.theme, {
      time: t,
      weather: this.scene.weather || 'clear',
      timeOfDay: this.scene.timeOfDay,
      skybox,
    });
    if (look && look.sunDir) {
      const sd = look.sunDir;
      const sign = sd.y < -0.05 ? -1 : 1;
      this._sunDir.set(sd.x * sign, Math.max(0.28, sd.y * sign), sd.z * sign);
      if (this._sunDir.lengthSq() > 1e-6) this._sunDir.normalize();
      else this._sunDir.set(-0.42, 0.76, 0.49).normalize();
    }
    if (this.sun && look) {
      this.sun.color.set(look.sunColor);
      this.sun.intensity = look.sunIntensity;
    }
    if (this.hemi && look) {
      this.hemi.color.set(look.hemiSky);
      this.hemi.groundColor.set(look.hemiGround);
      this.hemi.intensity = look.hemiIntensity;
    }
    if (look) {
      this._lastLightLook = {
        hemiSky: look.hemiSky,
        hemiIntensity: look.hemiIntensity,
        sunColor: look.sunColor,
        sunIntensity: look.sunIntensity,
      };
    }
    if (look && look.fogColor) {
      this._horizonColor.copy(look.fogColor);
      const nextHex = this._horizonColor.getHex();
      const lightKey = nextHex + '|' + (look.hemiSky || '') + '|' + Math.round((look.hemiIntensity || 0) * 100) + '|' + Math.round((look.sunIntensity || 0) * 100);
      if ((this._lastSkirtHorizonHex !== nextHex || this._lastSkirtLightKey !== lightKey) && this.skirtGroup && this.skirtGroup.children[0]) {
        const skirtMesh = this.skirtGroup.children[0];
        if (skirtMesh.userData && typeof skirtMesh.userData.updateHorizonColor === 'function') {
          skirtMesh.userData.updateHorizonColor(this._horizonColor, this._lastLightLook);
        }
        this._lastSkirtHorizonHex = nextHex;
        this._lastSkirtLightKey = lightKey;
      }
      const suppressFog = this.isPlanet || this.scene.theme === 'space' || skybox === 'nebula';
      if (suppressFog) {
        this.world.fog = null;
      } else {
        const w = this.scene.weather || 'clear';
        const density = w === 'fog' ? 0.028 : w === 'rain' ? 0.011 : 0.0042;
        if (this.world.fog && this.world.fog.isFogExp2) {
          this.world.fog.color.copy(look.fogColor);
          this.world.fog.density = density;
        } else {
          this.world.fog = new THREE.FogExp2(look.fogColor.getHex(), density);
        }
      }
    }
  }

  _rebuildHorizonSkirt() {
    if (!this.renderer || !this.skirtGroup) return;
    this.disposeTree(this.skirtGroup);
    this.skirtGroup.clear();
    this._lastSkirtChunkKey = '';
    this._lastSkirtHorizonHex = null;
    this._lastSkirtLightKey = '';
    const m = this.map;
    const s = this.scene;
    if (!m || !s) return;
    const skybox = s.skybox || (this.worldConfig && this.worldConfig.skybox) || 'auto';
    const wantSkirt = (
      m.worldShape !== 'planet' &&
      m.base !== false &&
      m.skirt !== false &&
      s.theme !== 'space' &&
      skybox !== 'nebula'
    );
    if (!wantSkirt) return;
    const isStreamed = this._usesStreamedSkirt();
    const streamR = this.chunkManager ? this.chunkManager._streamR : 2;
    const rawAx = this.playing ? this.followPoint.x : this.pan.x;
    const rawAz = this.playing ? this.followPoint.z : this.pan.z;
    const sb = isStreamed ? computeStreamedSkirtBounds(m, streamR, rawAx, rawAz) : null;
    const anchorX = sb ? sb.centerX : 0;
    const anchorZ = sb ? sb.centerZ : 0;
    const skirt = buildHorizonSkirtMesh(m, s.theme, this.materialPool, this._horizonColor, {
      streamR,
      isStreamed,
      rx: sb ? sb.rx : undefined,
      rz: sb ? sb.rz : undefined,
      chunkStore: this.terrainIndex ? this.terrainIndex.chunkStore : null,
      anchorX,
      anchorZ,
      lightLook: this._lastLightLook,
    });
    if (isStreamed && sb) {
      skirt.position.set(anchorX, 0, anchorZ);
      this._lastSkirtChunkKey = sb.acx + ',' + sb.acz + '|' + sb.rx + ',' + sb.rz;
    }
    this._lastSkirtHorizonHex = this._horizonColor.getHex();
    if (this._lastLightLook) {
      this._lastSkirtLightKey = this._lastSkirtHorizonHex + '|' + (this._lastLightLook.hemiSky || '') + '|' +
        Math.round((this._lastLightLook.hemiIntensity || 0) * 100) + '|' +
        Math.round((this._lastLightLook.sunIntensity || 0) * 100);
    }
    this.skirtGroup.add(skirt);
  }

  _clearConveyorOverlay() {
    if (this._conveyorMesh) {
      if (this.scatterGroup) this.scatterGroup.remove(this._conveyorMesh);
      if (this._conveyorMesh.geometry) this._conveyorMesh.geometry.dispose();
      if (this._conveyorMesh.material) this._conveyorMesh.material.dispose();
      if (typeof this._conveyorMesh.dispose === 'function') this._conveyorMesh.dispose();
      this._conveyorMesh = null;
    }
    if (this._conveyorTex) {
      this._conveyorTex.dispose();
      this._conveyorTex = null;
    }
  }

  _rebuildConveyorOverlay() {
    if (!this.renderer || !this.scatterGroup || !this.map || this.isPlanet) {
      this._clearConveyorOverlay();
      return;
    }
    const m = this.map;
    const store = this.terrainIndex ? this.terrainIndex.chunkStore : null;
    if (!store || m.base === false) {
      this._clearConveyorOverlay();
      return;
    }
    const cellMap = new Map();
    const tiles = Array.isArray(m.tiles) ? m.tiles : [];
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (!t || t.tile !== 'conveyor') continue;
      const ix = Math.floor(t.x);
      const iz = Math.floor(t.z);
      const resolved = this.chunkManager ? this.chunkManager._resolveTile(ix, iz) : 'conveyor';
      if (resolved !== 'conveyor') continue;
      cellMap.set(ix + ',' + iz, { x: ix, z: iz, rot: Number(t.rot) || Number(t.dir) || 0 });
    }
    if (store.chunks && typeof store.chunks.forEach === 'function') {
      store.chunks.forEach((ch) => {
        if (!ch || !ch.t) return;
        const baseX = ch.cx * CHUNK_SIZE;
        const baseZ = ch.cz * CHUNK_SIZE;
        for (let ci = 0; ci < ch.t.length; ci++) {
          const tIdx = ch.t[ci];
          if (tIdx > 0 && indexToTile(tIdx) === 'conveyor') {
            const ix = baseX + (ci % CHUNK_SIZE);
            const iz = baseZ + Math.floor(ci / CHUNK_SIZE);
            const key = ix + ',' + iz;
            if (!cellMap.has(key)) cellMap.set(key, { x: ix, z: iz, rot: 0 });
          }
        }
      });
    }
    if (!cellMap.size) {
      if (this._conveyorMesh) {
        this._conveyorMesh.count = 0;
        this._conveyorMesh.visible = false;
      }
      return;
    }

    const list = Array.from(cellMap.values());
    if (!this._conveyorTex) {
      const cv = makeBoostChevronCanvas();
      if (!cv) return;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      this._conveyorTex = tex;
    }

    const reqCap = nextPow2(Math.max(8, list.length));
    if (!this._conveyorMesh || this._conveyorMesh.userData.capacity < list.length) {
      let geo = this._conveyorMesh ? this._conveyorMesh.geometry : null;
      let mat = this._conveyorMesh ? this._conveyorMesh.material : null;
      if (this._conveyorMesh) {
        this.scatterGroup.remove(this._conveyorMesh);
        if (typeof this._conveyorMesh.dispose === 'function') this._conveyorMesh.dispose();
        this._conveyorMesh = null;
      }
      if (!geo) {
        geo = new THREE.PlaneGeometry(1.0, 1.0);
        geo.rotateX(-Math.PI / 2);
      }
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          map: this._conveyorTex,
          color: '#ffffff',
          emissive: '#38eeff',
          emissiveMap: this._conveyorTex,
          emissiveIntensity: 0.95,
          roughness: 0.24,
          metalness: 0.1,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, false);
      }
      const mesh = new THREE.InstancedMesh(geo, mat, reqCap);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.isConveyorOverlay = true;
      mesh.userData.capacity = reqCap;
      this.scatterGroup.add(mesh);
      this._conveyorMesh = mesh;
    }

    const mesh = this._conveyorMesh;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const wx = c.x + 0.5;
      const wz = c.z + 0.5;
      const wy = store.sampleHeight(wx, wz);
      const hL = store.sampleHeight(wx - 0.5, wz);
      const hR = store.sampleHeight(wx + 0.5, wz);
      const hD = store.sampleHeight(wx, wz - 0.5);
      const hU = store.sampleHeight(wx, wz + 0.5);
      _tmpV1.set(hL - hR, 1.0, hD - hU).normalize();
      _tmpQ1.setFromUnitVectors(_unitY, _tmpV1);
      if (c.rot) {
        _tmpQ2.setFromAxisAngle(_unitY, -((c.rot & 3) * Math.PI * 0.5));
        _tmpQ1.multiply(_tmpQ2);
      }
      _tmpV2.set(wx, wy + 0.035, wz);
      _tmpS1.set(1, 1, 1);
      _tmpM1.compose(_tmpV2, _tmpQ1, _tmpS1);
      mesh.setMatrixAt(i, _tmpM1);
    }
    mesh.count = list.length;
    mesh.visible = true;
    mesh.instanceMatrix.needsUpdate = true;
  }

  _terrainBaseSignature(m) {
    if (!m) return '';
    const pR = m.planet && Number.isFinite(Number(m.planet.radius)) ? Number(m.planet.radius) : 0;
    const pRes = m.planet && Number.isFinite(Number(m.planet.res)) ? Number(m.planet.res) : 0;
    const hasHills = m.hills ? 1 : 0;
    const chunkCount = m.chunks ? Object.keys(m.chunks).length : 0;
    return [
      m.worldShape || 'flat',
      m.width || 0,
      m.depth || 0,
      m.seed || 0,
      m.base !== false ? 1 : 0,
      m.tileset || '',
      pR,
      pRes,
      hasHills,
      chunkCount > 0 ? 1 : 0,
    ].join('|');
  }

  _rebuildBlockBatches(mapOverride, terrainOverride) {
    if (mapOverride) this.map = mapOverride;
    if (terrainOverride) this.terrainIndex = terrainOverride;
    const m = this.map;
    if (!m) return;
    if (!this.renderer) {
      if (m.worldShape !== 'planet') {
        const cx = this.playing ? this.followPoint.x : this.pan.x;
        const cz = this.playing ? this.followPoint.z : this.pan.z;
        this.cacheTerrain2d(cx, cz);
      }
      return;
    }
    if (!this.terrainGroup) return;
    const toRemove = [];
    const ch = this.terrainGroup.children;
    for (let i = 0; i < ch.length; i++) {
      if (ch[i] && ch[i].userData && ch[i].userData.isPlacedBlock) {
        toRemove.push(ch[i]);
      }
    }
    for (let i = 0; i < toRemove.length; i++) {
      this.terrainGroup.remove(toRemove[i]);
      this.disposeTree(toRemove[i]);
    }
    this._addPlacedBlocks(m);
  }

  _addPlacedBlocks(m) {
    const groups = new Map();
    const add = (tile, shape, cell) => {
      const key = tile + ':' + shape;
      if (!groups.has(key)) groups.set(key, { tile, shape, cells: [] });
      groups.get(key).cells.push(cell);
    };

    const blocks = m.blocks || [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || b.broken) continue;
      add(b.tile, b.shape || 'cube', b);
    }

    const isPlanet = m.worldShape === 'planet';
    const textures = new Map();
    const baseOptsMap = new Map();
    const wallMaterials = new Map();
    const matrix = new THREE.Matrix4();
    const rotY = new THREE.Matrix4();

    groups.forEach(({ tile, shape, cells }) => {
      if (!textures.has(tile)) {
        let tc = this.tiles.get(tile);
        if (!tc) {
          tc = makeTileCanvasSafe(tile);
          if (tc) this.tiles.set(tile, tc);
        }
        let texture = tc ? this._tileTexCache.get(tile) : null;
        if (texture && texture.image !== tc) {
          texture.dispose();
          this._tileTexCache.delete(tile);
          texture = null;
        }
        if (!texture) {
          texture = new THREE.CanvasTexture(tc || this.tiles.get('grass'));
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.magFilter = THREE.NearestFilter;
          texture.userData.cachedModelTexture = true;
          if (tc) this._tileTexCache.set(tile, texture);
        }
        textures.set(tile, texture);
        const isGlow = tile === 'lava' || tile === 'bounce';
        const baseOpts = {
          map: texture,
          roughness: tile === 'ice' ? 0.28 : tile === 'water' ? 0.25 : 0.85,
          transparent: tile === 'water',
          opacity: tile === 'water' ? 0.82 : 1,
        };
        if (isGlow) {
          baseOpts.emissive = tile === 'lava' ? '#ff6a22' : '#d4429e';
          baseOpts.emissiveIntensity = 0.28;
        }
        baseOptsMap.set(tile, baseOpts);
      }

      const spec = ALL_SHAPES[shape] || ALL_SHAPES.cube;
      const height = spec.height || spec.h || 1;
      let geo = this._terrainGeoCache.get(shape);
      if (!geo) {
        geo = buildTerrainGeometry(shape);
        if (geo) {
          geo.userData.sharedToyGeo = true;
          this._terrainGeoCache.set(shape, geo);
        }
      }
      let material = wallMaterials.get(tile);
      if (!material) {
        material = new THREE.MeshStandardMaterial(baseOptsMap.get(tile));
        patchSoulMaterial(material, this._styleUniforms, this._cutUniforms, true);
        wallMaterials.set(tile, material);
      }
      const batch = new THREE.InstancedMesh(geo, material, cells.length);

      for (let i = 0; i < cells.length; i++) {
        const b = cells[i];
        const r = ((Number(b.rot) || Number(b.dir) || 0) & 3) * (Math.PI * 0.5);
        if (isPlanet) {
          const rB = Math.hypot(b.x, b.y, b.z) || 1;
          const ux = b.x / rB, uy = b.y / rB, uz = b.z / rB;
          const refX = Math.abs(uy) < 0.9 ? 0 : 0;
          const refY = Math.abs(uy) < 0.9 ? 1 : 0;
          const refZ = Math.abs(uy) < 0.9 ? 0 : -1;
          let tx = refY * uz - refZ * uy;
          let ty = refZ * ux - refX * uz;
          let tz = refX * uy - refY * ux;
          const tl = Math.hypot(tx, ty, tz) || 1;
          tx /= tl; ty /= tl; tz /= tl;
          let zx = ty * uz - tz * uy;
          let zy = tz * ux - tx * uz;
          let zz = tx * uy - ty * ux;
          const zl = Math.hypot(zx, zy, zz) || 1;
          zx /= zl; zy /= zl; zz /= zl;
          matrix.makeBasis(
            _tmpV1.set(tx, ty, tz),
            _tmpV2.set(ux, uy, uz),
            _tmpV3.set(zx, zy, zz)
          );
          if (r) {
            rotY.makeRotationY(-r);
            matrix.multiply(rotY);
          }
          matrix.setPosition(b.x + ux * height * 0.5, b.y + uy * height * 0.5, b.z + uz * height * 0.5);
        } else {
          matrix.makeTranslation(b.x + 0.5, b.y + height * 0.5, b.z + 0.5);
          if (r) {
            rotY.makeRotationY(-r);
            matrix.multiply(rotY);
          }
        }
        batch.setMatrixAt(i, matrix);
      }
      batch.castShadow = !this._isXbox;
      batch.receiveShadow = true;
      batch.frustumCulled = false;
      batch.instanceMatrix.needsUpdate = true;
      batch.userData.terrain = true;
      batch.userData.isPlacedBlock = true;
      batch.userData.shape = shape;
      batch.userData.cells = cells;
      batch.computeBoundingBox();
      batch.computeBoundingSphere();
      this.terrainGroup.add(batch);
    });
  }

  setTerrain(s, mapOverride) {
    this.scene = s;
    this.map = mapOverride || s.map || defaultMap(s.theme);
    this.terrainIndex = new TerrainIndex({ theme: s.theme, map: this.map });
    this._terrainBaseSig = this._terrainBaseSignature(this.map);
    this.cacheTerrain2d();
    if (!this.renderer) return;

    if (this.chunkManager) this.chunkManager.clear();
    this._clearConveyorOverlay();
    this.disposeTree(this.terrainGroup);
    this.terrainGroup.clear();
    this.planetMesh = null;
    this.planetWaterMesh = null;
    this.planetAtmoMesh = null;

    const m = this.map;
    const isPlanet = m.worldShape === 'planet';
    const hasHeightfield = !isPlanet && Boolean(
      this.terrainIndex.hasHeightfield ||
      m.worldShape === 'infinite' ||
      m.hills ||
      (m.chunks && Object.keys(m.chunks).length > 0)
    );

    if (isPlanet) {
      // Single merged 6-face Cube-Sphere Planet Mesh
      const planet = this.terrainIndex.planet || new PlanetField(m.planet || {}, m.seed);
      const pGeo = buildPlanetGeometry(planet);
      const pMat = this.materialPool.get('terrain', 0, false, false, 0);
      const pMesh = new THREE.Mesh(pGeo, pMat);
      pMesh.receiveShadow = true;
      pMesh.castShadow = false;
      pMesh.userData.terrain = true;
      pMesh.userData.isPlanetMesh = true;
      this.terrainGroup.add(pMesh);
      this.planetMesh = pMesh;

      // Translucent ocean water sphere
      const waterR = Math.max(1, planet.radius + (planet.seaLevel || 0) - 0.08);
      const wGeo = new THREE.SphereGeometry(waterR, 32, 24);
      const wMat = this.materialPool.get('water', 0, false, false, 0);
      const wMesh = new THREE.Mesh(wGeo, wMat);
      wMesh.renderOrder = 2;
      wMesh.castShadow = false;
      wMesh.receiveShadow = true;
      wMesh.userData.terrain = false;
      wMesh.userData.isPlanetWater = true;
      this.terrainGroup.add(wMesh);
      this.planetWaterMesh = wMesh;

      // 1-draw Planetary Atmosphere Fresnel Rim Halo (additive BackSide sphere)
      const atmoGeo = new THREE.SphereGeometry(planet.radius * 1.085, 32, 24);
      const atmoMat = new THREE.ShaderMaterial({
        uniforms: {
          uAtmoColor: { value: new THREE.Color('#5ce6ff') },
        },
        vertexShader: [
          'varying vec3 vWorldPos;',
          'varying vec3 vWorldNormal;',
          'void main() {',
          '  vec4 wp = modelMatrix * vec4(position, 1.0);',
          '  vWorldPos = wp.xyz;',
          '  vWorldNormal = normalize(mat3(modelMatrix) * normal);',
          '  gl_Position = projectionMatrix * viewMatrix * wp;',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 uAtmoColor;',
          'varying vec3 vWorldPos;',
          'varying vec3 vWorldNormal;',
          'void main() {',
          '  vec3 N = normalize(vWorldNormal);',
          '  vec3 V = normalize(cameraPosition - vWorldPos);',
          '  float limb = clamp(-dot(N, V), 0.0, 1.0);',
          '  float rim = pow(clamp(limb / 0.42, 0.0, 1.0), 1.65) * smoothstep(0.0, 0.16, limb) * (1.0 - smoothstep(0.36, 0.65, limb));',
          '  gl_FragColor = vec4(uAtmoColor * rim * 0.92, rim * 0.72);',
          '}',
        ].join('\n'),
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const aMesh = new THREE.Mesh(atmoGeo, atmoMat);
      aMesh.renderOrder = 3;
      aMesh.castShadow = false;
      aMesh.receiveShadow = false;
      aMesh.userData.terrain = false;
      aMesh.userData.isPlanetAtmo = true;
      this.terrainGroup.add(aMesh);
      this.planetAtmoMesh = aMesh;

      this._addPlacedBlocks(m);
      this._rebuildHorizonSkirt();
      this._applyGroundTextureFromMap();

      if (this.grid) {
        this.world.remove(this.grid);
        this.disposeTree(this.grid);
        this.grid = null;
      }
      this._lastShadowExtent = 0;
      this._updateSunShadow();
      this.updateCamera();
      return;
    }

    if (hasHeightfield && m.base !== false) {
      // Chunked heightfield terrain ('large' with hills/chunks, 'infinite', or sculpted)
      this.chunkManager.configure(s, m, this.terrainIndex.chunkStore);
      const anchorX = this.playing ? this.followPoint.x : this.pan.x;
      const anchorZ = this.playing ? this.followPoint.z : this.pan.z;
      const isSmallBounded = m.worldShape !== 'infinite' && m.width <= 64 && m.depth <= 64;
      // Build full bounded <=64x64 meadow immediately (<=16 chunks, <3ms), or 9 center chunks on infinite/128x128
      this.chunkManager.updateStream(anchorX, anchorZ, isSmallBounded ? 0 : 9);
      this._rebuildConveyorOverlay();
      this._addPlacedBlocks(m);
    } else {
      // Exact legacy InstancedMesh floor + blocks path (preserves terrainBatches === 2 on flat 64x64!)
      const groups = new Map();
      const overrides = new Map();
      for (let i = 0; i < m.tiles.length; i++) {
        const t = m.tiles[i];
        overrides.set(t.x + ',' + t.z, t.tile);
      }
      const add = (tile, shape, cell) => {
        const key = tile + ':' + shape;
        if (!groups.has(key)) groups.set(key, { tile, shape, cells: [] });
        groups.get(key).cells.push(cell);
      };
      for (let x = -m.width / 2; x < m.width / 2; x++) {
        for (let z = -m.depth / 2; z < m.depth / 2; z++) {
          const tile = overrides.get(x + ',' + z);
          if (tile === 'void' || (!m.base && !tile)) continue;
          add(tile || m.tileset, 'floor', { x, y: -0.3, z, rot: 0 });
        }
      }
      for (let i = 0; i < m.blocks.length; i++) {
        const b = m.blocks[i];
        if (!b || b.broken) continue;
        add(b.tile, b.shape || 'cube', b);
      }

      const textures = new Map();
      const baseOptsMap = new Map();
      const floorMaterials = new Map();
      const wallMaterials = new Map();
      const matrix = new THREE.Matrix4();
      const rotY = new THREE.Matrix4();

      groups.forEach(({ tile, shape, cells }) => {
        if (!textures.has(tile)) {
          let tc = this.tiles.get(tile);
          if (!tc) {
            tc = makeTileCanvasSafe(tile);
            if (tc) this.tiles.set(tile, tc);
          }
          let texture = tc ? this._tileTexCache.get(tile) : null;
          if (texture && texture.image !== tc) {
            texture.dispose();
            this._tileTexCache.delete(tile);
            texture = null;
          }
          if (!texture) {
            texture = new THREE.CanvasTexture(tc || this.tiles.get('grass'));
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.magFilter = THREE.NearestFilter;
            texture.userData.cachedModelTexture = true;
            if (tc) this._tileTexCache.set(tile, texture);
          }
          textures.set(tile, texture);
          const isGlow = tile === 'lava' || tile === 'bounce';
          const baseOpts = {
            map: texture,
            roughness: tile === 'ice' ? 0.28 : tile === 'water' ? 0.25 : 0.85,
            transparent: tile === 'water',
            opacity: tile === 'water' ? 0.82 : 1,
          };
          if (isGlow) {
            baseOpts.emissive = tile === 'lava' ? '#ff6a22' : '#d4429e';
            baseOpts.emissiveIntensity = 0.28;
          }
          baseOptsMap.set(tile, baseOpts);
        }

        const spec = ALL_SHAPES[shape] || ALL_SHAPES.cube;
        const height = shape === 'floor' ? 0.3 : (spec.height || spec.h || 1);
        let geo = this._terrainGeoCache.get(shape);
        if (!geo) {
          geo = buildTerrainGeometry(shape);
          if (geo) {
            geo.userData.sharedToyGeo = true;
            this._terrainGeoCache.set(shape, geo);
          }
        }
        let material;
        if (shape === 'floor') {
          material = floorMaterials.get(tile);
          if (!material) {
            const isSpecial = Boolean(SPECIAL_FLAT_TILES[tile]);
            const floorOpts = Object.assign({}, baseOptsMap.get(tile));
            if (m.groundStyle === 'plain') {
              floorOpts.map = null;
              floorOpts.color = tileBaseHex(tile);
            } else if (!isSpecial) {
              const initProc = this.materialPool.getProceduralGroundTexture(resolveGroundDetailKind(s.theme, tile));
              floorOpts.map = initProc;
              floorOpts.color = tileBaseHex(tile);
            }
            material = new THREE.MeshStandardMaterial(floorOpts);
            if (!isSpecial) {
              patchWorldGroundUV(material);
            }
            patchSoulMaterial(material, this._styleUniforms, this._cutUniforms, false);
            material.userData.isFlatFloorMat = true;
            material.userData.tile = tile;
            material.userData.isSpecialFlatTile = isSpecial;
            floorMaterials.set(tile, material);
          }
        } else {
          material = wallMaterials.get(tile);
          if (!material) {
            material = new THREE.MeshStandardMaterial(baseOptsMap.get(tile));
            patchSoulMaterial(material, this._styleUniforms, this._cutUniforms, true);
            wallMaterials.set(tile, material);
          }
        }
        const batch = new THREE.InstancedMesh(geo, material, cells.length);

        for (let i = 0; i < cells.length; i++) {
          const b = cells[i];
          const r = ((Number(b.rot) || Number(b.dir) || 0) & 3) * (Math.PI * 0.5);
          matrix.makeTranslation(b.x + 0.5, b.y + height * 0.5, b.z + 0.5);
          if (r) {
            rotY.makeRotationY(-r);
            matrix.multiply(rotY);
          }
          batch.setMatrixAt(i, matrix);
        }
        batch.castShadow = shape !== 'floor' && !this._isXbox;
        batch.receiveShadow = true;
        batch.instanceMatrix.needsUpdate = true;
        batch.userData.terrain = true;
        batch.userData.isFlatFloor = shape === 'floor';
        batch.userData.tile = tile;
        batch.userData.isPlacedBlock = shape !== 'floor';
        batch.userData.shape = shape;
        batch.userData.cells = cells;
        batch.computeBoundingBox();
        batch.computeBoundingSphere();
        this.terrainGroup.add(batch);
      });
    }

    if (m.decorated && m.base && s.theme === 'race' && !hasHeightfield) {
      const roadMat = new THREE.MeshStandardMaterial({ color: '#344653', roughness: 0.78, side: THREE.DoubleSide });
      patchWorldGroundUV(roadMat);
      patchSoulMaterial(roadMat, this._styleUniforms, this._cutUniforms, false);
      const road = new THREE.Mesh(
        new THREE.RingGeometry(2.9, 5.1, 4, 1, Math.PI / 4),
        roadMat
      );
      road.rotation.x = -Math.PI / 2;
      road.position.y = 0.018;
      road.scale.set(1.35, 0.9, 1);
      road.userData.isRaceRoadOverlay = true;
      this.terrainGroup.add(road);
    }

    this._rebuildHorizonSkirt();
    this._applyGroundTextureFromMap();

    if (this.grid) {
      this.world.remove(this.grid);
      this.disposeTree(this.grid);
    }
    const gridSpan = m.worldShape === 'infinite' ? 48 : Math.min(128, Math.max(m.width, m.depth));
    this.grid = new THREE.GridHelper(gridSpan, gridSpan, '#86dfde', '#87bcc0');
    this.grid.position.y = 0.025;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.15;
    this.world.add(this.grid);

    this._lastShadowExtent = 0;
    this._updateSunShadow();
    this.updateCamera();
  }

  rebuildDirtyChunks(keys) {
    if (!this.renderer || !this.chunkManager) return;
    if (!this.chunkManager.chunks.size && this.scene && !this.isPlanet) {
      // Transitioned from flat to sculpted heightfield on first sculpt stroke!
      this.setTerrain(this.scene, this.map);
      return;
    }
    if (this.terrainIndex && this.terrainIndex.chunkStore) {
      this.chunkManager.chunkStore = this.terrainIndex.chunkStore;
    }
    this.chunkManager.rebuildDirty(keys);
    if (Array.isArray(keys) && keys.length) {
      this._rebuildConveyorOverlay();
      if (this.skirtGroup && this.skirtGroup.children[0]) {
        const skirtMesh = this.skirtGroup.children[0];
        if (skirtMesh.userData && typeof skirtMesh.userData.updateInnerHeights === 'function') {
          skirtMesh.userData.updateInnerHeights(skirtMesh.position.x, skirtMesh.position.z);
        }
      }
    }
  }

  refreshPlanetGeometry() {
    if (!this.renderer || !this.isPlanet || !this.planetMesh || !this.terrainIndex || !this.terrainIndex.planet) return;
    updatePlanetGeometryAttributes(this.planetMesh.geometry, this.terrainIndex.planet);
    if (this.planetWaterMesh) {
      const planet = this.terrainIndex.planet;
      const waterR = Math.max(1, planet.radius + (planet.seaLevel || 0) - 0.08);
      const curR = (this.planetWaterMesh.geometry && this.planetWaterMesh.geometry.parameters && this.planetWaterMesh.geometry.parameters.radius) || waterR;
      if (Math.abs(curR - waterR) > 0.05) {
        this.planetWaterMesh.geometry.dispose();
        this.planetWaterMesh.geometry = new THREE.SphereGeometry(waterR, 32, 24);
      }
    }
  }

  _resolveTile2d(m, store, overrides, wx, wz) {
    if (store) {
      if (typeof store.getPaintedTile === 'function') {
        const painted = store.getPaintedTile(wx, wz);
        if (painted) return painted;
      } else {
        const tcx = Math.floor(wx / CHUNK_SIZE);
        const tcz = Math.floor(wz / CHUNK_SIZE);
        const ch = store.getChunk(tcx, tcz, false);
        if (ch) {
          const tlx = wx - tcx * CHUNK_SIZE;
          const tlz = wz - tcz * CHUNK_SIZE;
          const tIdx = ch.t[tlz * CHUNK_SIZE + tlx];
          if (tIdx > 0) {
            const painted = indexToTile(tIdx);
            if (painted) return painted;
          }
        }
      }
    }
    if (overrides) {
      const ov = overrides.get(wx + ',' + wz);
      if (ov) return ov;
    }
    if (store) {
      const proc = store.getTile(wx, wz);
      if (proc) return proc;
    }
    return m && m.worldShape === 'infinite' ? baseBiomeAt(m, wx, wz) : null;
  }

  _buildPlanet2dDisc(planet) {
    if (typeof document === 'undefined' || !planet) return null;
    const size = 256;
    let c = this._planet2dDisc;
    if (!c) {
      c = document.createElement('canvas');
      this._planet2dDisc = c;
    }
    if (c.width !== size || c.height !== size) {
      c.width = size;
      c.height = size;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#247cb8';
    ctx.fillRect(0, 0, size, size);

    const grid = 28;
    const step = size / grid;
    for (let gy = 0; gy < grid; gy++) {
      const ny = -((gy + 0.5) / grid * 2 - 1);
      for (let gx = 0; gx < grid; gx++) {
        const nx = (gx + 0.5) / grid * 2 - 1;
        const r2 = nx * nx + ny * ny;
        if (r2 > 1) continue;
        const nz = Math.sqrt(Math.max(0, 1 - r2));
        const biome = planet.sampleBiome(nx, ny, nz);
        if (biome === 'water') continue;
        ctx.fillStyle = tileBaseHex(biome);
        ctx.fillRect(gx * step, gy * step, step + 1, step + 1);
      }
    }

    const shade = ctx.createRadialGradient(half * 0.7, half * 0.7, half * 0.1, half, half, half);
    shade.addColorStop(0, 'rgba(255,255,255,0.12)');
    shade.addColorStop(0.7, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(6,16,32,0.45)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
    ctx.restore();
    return c;
  }

  cacheTerrain2d(centerX, centerZ) {
    if (this.renderer || !this.scene || typeof document === 'undefined') return;
    const m = this.map;
    if (m.worldShape === 'planet') {
      // Cache shaded planet hemisphere disc once instead of re-sampling 484 biomes every frame
      const planet = (this.terrainIndex && this.terrainIndex.planet) || new PlanetField((m && m.planet) || {}, m && m.seed);
      this._buildPlanet2dDisc(planet);
      this._planet2dSig = this._terrainBaseSignature(m);
      this.terrainCanvas = null;
      return;
    }

    const getTile = (name) => {
      let tc = this.tiles.get(name);
      if (!tc) {
        tc = makeTileCanvasSafe(name);
        if (tc) this.tiles.set(name, tc);
      }
      return tc || this.tiles.get('grass');
    };

    const overrides = new Map();
    const mTiles = m.tiles || [];
    for (let i = 0; i < mTiles.length; i++) {
      const t = mTiles[i];
      overrides.set(t.x + ',' + t.z, t.tile);
    }

    if (m.worldShape === 'infinite') {
      const span = 48;
      const cell = 24; // 48*24 = 1152px (well below 2048px cap)
      const ox = Math.round((centerX || 0) / 8) * 8;
      const oz = Math.round((centerZ || 0) / 8) * 8;
      this._terrain2dOrigin = { x: ox, z: oz };
      const wPx = span * cell;
      const hPx = span * cell;
      let c = this._terrain2dBuf;
      if (!c) {
        c = document.createElement('canvas');
        this._terrain2dBuf = c;
      }
      if (c.width !== wPx || c.height !== hPx) {
        c.width = wPx;
        c.height = hPx;
      }
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, wPx, hPx);
      const half = span / 2;
      const store = this.terrainIndex && this.terrainIndex.chunkStore;
      for (let gx = -half; gx < half; gx++) {
        for (let gz = -half; gz < half; gz++) {
          const wx = ox + gx;
          const wz = oz + gz;
          const t = this._resolveTile2d(m, store, overrides, wx, wz);
          if (t === 'void') continue;
          ctx.drawImage(getTile(t || m.tileset), (gx + half) * cell, (gz + half) * cell, cell, cell);
        }
      }
      const blocks = (m.blocks || []).slice().sort((a, b) => a.y - b.y);
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.broken) continue;
        const lx = b.x - ox + half;
        const lz = b.z - oz + half;
        if (lx < 0 || lx >= span || lz < 0 || lz >= span) continue;
        ctx.drawImage(getTile(b.tile), lx * cell, lz * cell, cell, cell);
      }
      this.terrainCanvas = c;
      return;
    }

    // Bounded flat / large map: strictly cap Canvas2D size <= 2048px & reuse backing canvas
    const maxDim = Math.max(m.width, this.side ? 20 : m.depth);
    const cell = Math.max(4, Math.min(32, Math.floor(2048 / Math.max(1, maxDim))));
    const wPx = Math.min(2048, m.width * cell);
    const hPx = Math.min(2048, (this.side ? 20 : m.depth) * cell);
    let c = this._terrain2dBuf;
    if (!c) {
      c = document.createElement('canvas');
      this._terrain2dBuf = c;
    }
    if (c.width !== wPx || c.height !== hPx) {
      c.width = wPx;
      c.height = hPx;
    }
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, wPx, hPx);
    const store = this.terrainIndex && this.terrainIndex.hasHeightfield ? this.terrainIndex.chunkStore : null;

    if (this.side) {
      for (let x = -m.width / 2; x < m.width / 2; x++) {
        const tile = this._resolveTile2d(m, store, overrides, x, 0);
        if (tile === 'void' || (!m.base && !tile)) continue;
        ctx.fillStyle = (this.palette && this.palette.side) || '#24564d';
        ctx.fillRect((x + m.width / 2) * cell, 16 * cell, cell, 4 * cell);
        ctx.drawImage(getTile(tile || m.tileset), (x + m.width / 2) * cell, 16 * cell, cell, cell);
      }
      const sorted = m.blocks.slice().sort((a, b) => b.z - a.z);
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.broken) continue;
        const spec = ALL_SHAPES[b.shape] || ALL_SHAPES.cube;
        const h = spec.height || spec.h || 1;
        ctx.drawImage(getTile(b.tile), (b.x + m.width / 2) * cell, (16 - b.y - h) * cell, cell, h * cell);
      }
    } else {
      for (let x = -m.width / 2; x < m.width / 2; x++) {
        for (let z = -m.depth / 2; z < m.depth / 2; z++) {
          const t = this._resolveTile2d(m, store, overrides, x, z);
          if (t === 'void' || (!m.base && !t)) continue;
          ctx.drawImage(getTile(t || m.tileset), (x + m.width / 2) * cell, (z + m.depth / 2) * cell, cell, cell);
        }
      }
      const sorted = m.blocks.slice().sort((a, b) => a.y - b.y);
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.broken) continue;
        const x = (b.x + m.width / 2) * cell;
        const y = (b.z + m.depth / 2) * cell;
        ctx.drawImage(getTile(b.tile), x, y, cell, cell);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(x, y + cell - 3, cell, 3);
        ctx.strokeStyle = 'rgba(212,246,255,0.34)';
        ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
    this.terrainCanvas = c;
  }

  rayAt(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    this.v.set(((clientX - r.left) / this.w) * 2 - 1, -((clientY - r.top) / this.h) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.world.updateMatrixWorld(true);
    this.ray.setFromCamera(this.v, this.camera);
  }

  screenToWorld(clientX, clientY, height = 0) {
    const r = this.canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const b = bounds(this.scene || { map: this.map }, 0.1);
    if (this.renderer) {
      if (this.isPlanet) {
        const th = this.terrainHit(clientX, clientY);
        if (th && th.point) return { x: th.point.x, y: th.point.y, z: th.point.z };
        return null;
      }
      this.rayAt(clientX, clientY);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
      const pt = new THREE.Vector3();
      if (!this.ray.ray.intersectPlane(plane, pt)) return { x: 0, y: height, z: 0 };
      return { x: clamp(pt.x, b.minX, b.maxX), y: height, z: clamp(pt.z, b.minZ, b.maxZ) };
    }
    const k = this.scale2d();
    if (this.isPlanet) {
      const pR = (this.terrainIndex && this.terrainIndex.planet && this.terrainIndex.planet.radius) ||
        (this.map && this.map.planet && this.map.planet.radius) || 18;
      const dx = (x - this.w * 0.5) / k;
      const dy = -(y - this.h * 0.5) / k;
      const r2 = dx * dx + dy * dy;
      if (r2 > pR * pR) return null;
      const dz = Math.sqrt(Math.max(0, pR * pR - r2));
      const len = Math.hypot(dx, dy, dz) || 1;
      const sr = (this.terrainIndex && this.terrainIndex.planet)
        ? this.terrainIndex.planet.sampleRadius(dx / len, dy / len, dz / len)
        : pR;
      return { x: (dx / len) * sr, y: (dy / len) * sr, z: (dz / len) * sr };
    }
    const center = this.center2d();
    return this.side
      ? { x: clamp((x - this.w / 2) / k + center.x, b.minX, b.maxX), y: clamp(center.y - (y - this.h / 2) / k, 0, 20), z: 0.5 }
      : { x: clamp((x - this.w / 2) / k + center.x, b.minX, b.maxX), y: height, z: clamp((y - this.h / 2) / k + center.z + height, b.minZ, b.maxZ) };
  }

  /**
   * Unified raycast for terrain sculpting, block placement, and planet interaction.
   */
  terrainHit(clientX, clientY, brush) {
    if (!this.renderer) {
      const p = this.screenToWorld(clientX, clientY);
      if (!p) return null;
      if (this.isPlanet) {
        const len = Math.hypot(p.x, p.y, p.z) || 1;
        const dir = { x: p.x / len, y: p.y / len, z: p.z / len };
        return { point: p, normal: dir, dir, isPlanet: true, isBlock: false };
      }
      return {
        point: { x: p.x, y: p.y, z: p.z },
        normal: { x: 0, y: 1, z: 0 },
        dir: null,
        isPlanet: false,
        isBlock: false,
      };
    }

    this.rayAt(clientX, clientY);
    const targets = [];
    const children = this.terrainGroup ? this.terrainGroup.children : [];
    const wantSculpt = Boolean(brush && brush.tool && SCULPT_TOOLS[brush.tool]);
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (!ch.userData || !ch.userData.terrain) continue;
      if (wantSculpt && ch.isInstancedMesh && !ch.userData.isTerrainChunk && !ch.userData.isPlanetMesh && this.terrainIndex && (this.terrainIndex.hasHeightfield || this.isPlanet)) {
        continue;
      }
      targets.push(ch);
    }

    const hits = targets.length ? this.ray.intersectObjects(targets, false) : [];
    if (hits.length) {
      const h = hits[0];
      const pt = h.point;
      let n = _tmpV1.set(0, 1, 0);
      if (h.face && h.face.normal) {
        n.copy(h.face.normal);
        if (h.object.isInstancedMesh && typeof h.instanceId === 'number') {
          h.object.getMatrixAt(h.instanceId, _tmpM1);
          n.transformDirection(_tmpM1);
        } else {
          n.transformDirection(h.object.matrixWorld);
        }
        n.normalize();
      }
      if (this.isPlanet) {
        const len = Math.hypot(pt.x, pt.y, pt.z) || 1;
        return {
          point: { x: pt.x, y: pt.y, z: pt.z },
          normal: { x: n.x, y: n.y, z: n.z },
          dir: { x: pt.x / len, y: pt.y / len, z: pt.z / len },
          isPlanet: true,
          isBlock: Boolean(h.object.isInstancedMesh),
          object: h.object,
        };
      }
      return {
        point: { x: pt.x, y: pt.y, z: pt.z },
        normal: { x: n.x, y: n.y, z: n.z },
        dir: null,
        isPlanet: false,
        isBlock: Boolean(h.object.isInstancedMesh && h.object.userData.shape !== 'floor'),
        object: h.object,
      };
    }

    // Fallback analytical hit
    if (this.isPlanet) {
      const pR = (this.terrainIndex && this.terrainIndex.planet && this.terrainIndex.planet.radius) || 18;
      const sph = new THREE.Sphere(new THREE.Vector3(0, 0, 0), pR);
      const pt = new THREE.Vector3();
      if (this.ray.ray.intersectSphere(sph, pt)) {
        const len = pt.length() || 1;
        const dir = { x: pt.x / len, y: pt.y / len, z: pt.z / len };
        return { point: { x: pt.x, y: pt.y, z: pt.z }, normal: dir, dir, isPlanet: true, isBlock: false };
      }
      return null;
    }

    const pt = new THREE.Vector3();
    if (this.ray.ray.intersectPlane(this.groundPlane, pt)) {
      const b = bounds(this.scene || { map: this.map }, 0.1);
      const cx = clamp(pt.x, b.minX, b.maxX);
      const cz = clamp(pt.z, b.minZ, b.maxZ);
      const cy = this._groundYAt(cx, cz);
      return { point: { x: cx, y: cy, z: cz }, normal: { x: 0, y: 1, z: 0 }, dir: null, isPlanet: false, isBlock: false };
    }
    return null;
  }

  _terrainMinY() {
    const m = this.map;
    if (!m) return 0;
    if (m.worldShape === 'planet') return -64;
    if (m.worldShape === 'infinite') return -16;
    const hasChunks = Boolean(m.chunks && Object.keys(m.chunks).length > 0);
    if (m.worldShape === 'large' || hasChunks || (this.terrainIndex && this.terrainIndex.hasHeightfield)) return -8;
    return 0;
  }

  /**
   * Updates 3D brush cursor: cyan normal-aligned ring for sculpt tools, Box3Helper for block placement.
   */
  setBrushPreview(hit, brush) {
    if (!this.renderer) {
      this.brushCell = hit && hit.point ? { x: Math.floor(hit.point.x), y: Math.floor(hit.point.y || 0), z: Math.floor(hit.point.z) } : null;
      return;
    }
    if (!hit || !hit.point || !brush) {
      this.brushCell = null;
      if (this.brushRing) this.brushRing.visible = false;
      if (this.brushPreview) this.brushPreview.visible = false;
      return;
    }
    if (SCULPT_TOOLS[brush.tool]) {
      this.brushCell = null;
      if (this.brushPreview) this.brushPreview.visible = false;
      if (this.brushRing) {
        const r = clamp(Number(brush.radius) || 2.5, 0.5, 16);
        const nx = (hit.normal && hit.normal.x) || 0;
        const ny = (hit.normal && hit.normal.y) !== undefined ? hit.normal.y : 1;
        const nz = (hit.normal && hit.normal.z) || 0;
        const nVec = _tmpV1.set(nx, ny, nz).normalize();
        this.brushRing.position.set(
          hit.point.x + nVec.x * 0.08,
          hit.point.y + nVec.y * 0.08,
          hit.point.z + nVec.z * 0.08
        );
        this.brushRing.quaternion.setFromUnitVectors(_unitY, nVec);
        this.brushRing.scale.set(r, 1, r);
        this.brushRing.visible = true;
      }
    } else {
      if (this.brushRing) this.brushRing.visible = false;
      const spec = ALL_SHAPES[brush.shape] || ALL_SHAPES.cube;
      this.brushHeight = brush.tool === 'wall' ? 3 : (brush.tool === 'floor' ? 0.3 : (spec.height || spec.h || 1));
      if (this.isPlanet) {
        this.brushCell = { x: hit.point.x - 0.5, y: hit.point.y, z: hit.point.z - 0.5 };
      } else {
        const minY = this._terrainMinY();
        this.brushCell = {
          x: Math.floor(hit.point.x),
          y: brush.tool === 'floor' ? 0 : Math.max(minY, Math.round(hit.point.y)),
          z: Math.floor(hit.point.z),
        };
      }
    }
  }

  placementPoint(x, y) {
    if (!this.renderer) return this.screenToWorld(x, y);
    if (this.isPlanet) {
      const th = this.terrainHit(x, y);
      return (th && th.point) ? { x: th.point.x, y: th.point.y, z: th.point.z } : null;
    }
    this.rayAt(x, y);
    const hit = this.ray.intersectObjects(this.terrainGroup.children, true).find((h) => h.object.userData.terrain);
    if (hit && hit.face) {
      const n = _tmpV1.copy(hit.face.normal);
      if (hit.object.isInstancedMesh && typeof hit.instanceId === 'number') {
        hit.object.getMatrixAt(hit.instanceId, _tmpM1);
        n.transformDirection(_tmpM1);
      } else {
        n.transformDirection(hit.object.matrixWorld);
      }
      n.normalize();
      if (n.y > 0.35 || hit.object.userData.isTerrainChunk) {
        const minY = this._terrainMinY();
        return { x: hit.point.x, y: hit.object.userData.isTerrainChunk ? hit.point.y : Math.max(minY, hit.point.y), z: hit.point.z };
      }
    }
    return this.screenToWorld(x, y);
  }

  terrainCell(x, y, brush) {
    if (!this.renderer) {
      const p = this.screenToWorld(x, y);
      if (!p) return null;
      if (this.isPlanet) return { x: p.x, y: p.y, z: p.z };
      return { x: Math.floor(p.x), y: this.side ? Math.floor(p.y) : (brush.layer || 0), z: this.side ? 0 : Math.floor(p.z) };
    }
    if (this.isPlanet) {
      const th = this.terrainHit(x, y, brush);
      if (th && th.point) {
        return { x: th.point.x, y: th.point.y, z: th.point.z };
      }
      return null;
    }
    this.rayAt(x, y);
    const minY = this._terrainMinY();
    if (brush.tool !== 'floor' && brush.layer === 0) {
      const hit = this.ray.intersectObjects(this.terrainGroup.children, true).find((h) => h.object.userData.terrain);
      if (hit && hit.face) {
        if (hit.object.userData.isTerrainChunk) {
          return {
            x: Math.floor(hit.point.x),
            y: Math.max(minY, Math.round(hit.point.y)),
            z: Math.floor(hit.point.z),
          };
        }
        const n = _tmpV1.copy(hit.face.normal);
        if (hit.object.isInstancedMesh && typeof hit.instanceId === 'number') {
          hit.object.getMatrixAt(hit.instanceId, _tmpM1);
          n.transformDirection(_tmpM1);
        } else {
          n.transformDirection(hit.object.matrixWorld);
        }
        n.normalize();
        const point = hit.point.clone().addScaledVector(n, brush.erase ? -0.015 : 0.015);
        return { x: Math.floor(point.x), y: Math.max(minY, Math.floor(point.y)), z: Math.floor(point.z) };
      }
    }
    const p = this.screenToWorld(x, y, brush.tool === 'floor' ? 0 : (brush.layer || 0));
    if (!p) return null;
    return { x: Math.floor(p.x), y: brush.layer || 0, z: Math.floor(p.z) };
  }

  hit(clientX, clientY, objects) {
    if (this.renderer) {
      this.rayAt(clientX, clientY);
      const valid = new Set(objects.filter((o) => o.visible !== false && !o.removed).map((o) => o.id));
      const targets = [];
      this.meshes.forEach((g, id) => { if (valid.has(id)) targets.push(g); });
      if (this._batchingEnabled && this.batchManager) {
        const batchMeshes = this.batchManager.getActiveMeshes();
        for (let i = 0; i < batchMeshes.length; i++) targets.push(batchMeshes[i]);
      }
      const hits = this.ray.intersectObjects(targets, true);
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        if (h.object && h.object.userData && h.object.userData.batched && typeof h.instanceId === 'number') {
          const ids = h.object.userData.instanceIds;
          const id = ids && ids[h.instanceId];
          if (id && valid.has(id)) return id;
        } else if (h.object && h.object.userData && h.object.userData.objectId && valid.has(h.object.userData.objectId)) {
          return h.object.userData.objectId;
        }
      }
      return null;
    }
    const r = this.canvas.getBoundingClientRect();
    const k = this.scale2d();
    const px = clientX - r.left;
    const py = clientY - r.top;
    if (this.isPlanet) {
      const cx = this.w * 0.5;
      const cy = this.h * 0.5;
      const front = objects
        .filter((o) => o && o.visible !== false && !o.removed && o.z >= -2)
        .sort((a, b) => b.z - a.z);
      const foundP = front.find((o) => {
        const sx = cx + o.x * k;
        const sy = cy - (o.y || 0) * k;
        const size = Math.max(12, k * 1.6 * (o.scale || 1));
        return Math.abs(px - sx) < size * 0.55 && Math.abs(py - sy) < size * 0.55;
      });
      return (foundP && foundP.id) || null;
    }
    const center = this.center2d();
    const sorted = objects.slice().sort((a, b) => (this.side ? a.z - b.z : b.z - a.z));
    const found = sorted.find((o) => {
      if (o.visible === false || o.removed) return false;
      const sx = this.w / 2 + (o.x - center.x) * k;
      const sy = this.h / 2 + (this.side ? center.y - o.y - 0.8 * o.scale : o.z - center.z - o.y) * k;
      const size = k * 1.8 * o.scale;
      const im = this.getImage(o);
      const asset = o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const frames = (asset && asset.frames) || 1;
      const ratio = o.kind === 'image' && im && im.naturalHeight
        ? ((im.naturalWidth / frames) / im.naturalHeight)
        : 1;
      return Math.abs(px - sx) < size * ratio * 0.5 && Math.abs(py - sy) < size * 0.5;
    });
    return (found && found.id) || null;
  }

  getStats() {
    return {
      drawCalls: this._lastStatsDrawCalls,
      triangles: this._lastStatsTris,
      instancedBatches: this.batchManager ? this.batchManager.activeBatches : 0,
      batchedObjects: this.batchManager ? this.batchManager.batchedCount : 0,
      activeChunks: this.chunkManager ? this.chunkManager.chunks.size : 0,
      fps: Math.round(this._fpsSmooth),
      batching: this._batchingEnabled,
    };
  }

  scale2d() {
    if (this.isPlanet) {
      const pR = (this.map && this.map.planet && this.map.planet.radius) || 18;
      return (Math.min(this.w, this.h) * 0.42 / pR) * this.zoom;
    }
    if (this.isInfinite) {
      return Math.min(this.w / 28, this.h / 20) * this.zoom;
    }
    if (this.playing && (this.camConfig.follow || this.side)) return Math.min(this.w / 20, this.h / 13);
    const spanW = Math.min(32, this.map.width + 2);
    const spanD = Math.min(24, this.side ? 13 : this.map.depth + 2);
    return Math.min(this.w / spanW, this.h / spanD) * this.zoom;
  }

  center2d() {
    if (this.playing && (this.camConfig.follow || this.side)) {
      return { x: this.followPoint.x, y: this.followPoint.y + 3, z: this.followPoint.z };
    }
    return { x: this.pan.x, y: (this.sideCenter || 4) + this.pan.y, z: this.pan.z };
  }

  getImage(o) {
    const key = o.kind + '|' + (o.color || '') + '|' + (o.assetId || '');
    if (!this.images.has(key)) {
      const asset = o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const artCanvasKey = 'artCanvas';
      const artCanvasFn = artMod[artCanvasKey];
      if (o.kind === 'image' && asset && asset.src) {
        const im = new Image();
        im.src = asset.src;
        this.images.set(key, im);
      } else if ((o.kind === 'model' || o.kind === 'voxel') && asset && asset.thumb) {
        const im = new Image();
        im.src = asset.thumb;
        this.images.set(key, im);
      } else if (o.kind === 'voxel' && asset && asset.voxel) {
        const vc = renderVoxel2dThumb(asset.voxel, 96);
        if (vc) {
          this.images.set(key, vc);
        } else if (typeof artCanvasFn === 'function') {
          this.images.set(key, artCanvasFn(o.kind, o.color, 80));
        }
      } else if (typeof artCanvasFn === 'function') {
        this.images.set(key, artCanvasFn(o.kind, o.color, 80));
      } else {
        const im = new Image();
        if (typeof artMod.art === 'function') {
          im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(artMod.art(o.kind, o.color));
        }
        this.images.set(key, im);
      }
    }
    return this.images.get(key);
  }

  showSelection(o, x, y) {
    this.selectionLabel.hidden = !o || this.playing;
    if (!o || this.playing) return;
    const lang = this.lang || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en';
    this.selectionLabel.textContent = o.name + (o.visible === false ? renderTranslate(lang, 'hud.hidden') : '');
    this.selectionLabel.style.left = clamp(x, 45, this.w - 45) + 'px';
    this.selectionLabel.style.top = clamp(y, 26, this.h - 30) + 'px';
    this.canvas.dataset.selectedId = o.id;
  }

  projectToScreen(x, y, z) {
    if (this.renderer && this.camera) {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      if (p.z > 1) return null;
      return { x: (p.x + 1) * this.w * 0.5, y: (1 - p.y) * this.h * 0.5 };
    }
    const k = this.scale2d();
    if (this.isPlanet) {
      return {
        x: this.w * 0.5 + x * k,
        y: this.h * 0.5 - y * k,
      };
    }
    const center = this.center2d();
    return {
      x: this.w * 0.5 + (x - center.x) * k,
      y: this.h * 0.5 + (this.side ? center.y - y : z - y - center.z) * k,
    };
  }

  /**
   * Synchronous frame capture for RedNote 1080x1440 Share Cards & screenshots.
   * Forces an immediate render right before drawImage() so WebGL never returns a cleared black frame.
   */
  captureFrame(width, height) {
    const prevSelVis = this.selection ? this.selection.visible : false;
    const prevBrushVis = this.brushPreview ? this.brushPreview.visible : false;
    const prevRingVis = this.brushRing ? this.brushRing.visible : false;
    const prevPathVis = this.pathGroup ? this.pathGroup.visible : true;
    const prevGridVis = this.grid ? this.grid.visible : false;
    const prevShowGrid = this.showGrid;
    const prevSelected = this.selected;
    const prevBrushCell = this.brushCell;
    const prevPath = this.path;
    const prevLabelHidden = this.selectionLabel ? this.selectionLabel.hidden : true;
    const prevDatasetSel = (this.canvas && this.canvas.dataset) ? this.canvas.dataset.selectedId : undefined;
    try {
      if (this.selection) this.selection.visible = false;
      if (this.brushPreview) this.brushPreview.visible = false;
      if (this.brushRing) this.brushRing.visible = false;
      if (this.pathGroup) this.pathGroup.visible = false;
      if (this.grid) this.grid.visible = false;
      this.showGrid = false;
      this.selected = null;
      this.brushCell = null;
      this.path = [];
      if (this.scene && !this.contextLost) {
        if (this.renderer && this.world && this.camera) {
          this.renderer.render(this.world, this.camera);
        } else if (this.ctx) {
          this.draw(this._lastObjects || this.scene.objects || [], this.lastDrawTime || 0, this._lastSim);
        }
      }
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(width || this.canvas.width || this.w || 640));
      out.height = Math.max(1, Math.round(height || this.canvas.height || this.h || 480));
      const ctx = out.getContext('2d');
      if (ctx && this.canvas && this.canvas.width > 0 && this.canvas.height > 0) {
        ctx.imageSmoothingEnabled = !(this._pixelScale > 1);
        ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
      }
      return out;
    } finally {
      if (this.selection) this.selection.visible = prevSelVis;
      if (this.brushPreview) this.brushPreview.visible = prevBrushVis;
      if (this.brushRing) this.brushRing.visible = prevRingVis;
      if (this.pathGroup) this.pathGroup.visible = prevPathVis;
      if (this.grid) this.grid.visible = prevGridVis;
      this.showGrid = prevShowGrid;
      this.selected = prevSelected;
      this.brushCell = prevBrushCell;
      this.path = prevPath;
      if (this.selectionLabel) this.selectionLabel.hidden = prevLabelHidden;
      if (this.canvas && this.canvas.dataset) {
        if (prevDatasetSel !== undefined) this.canvas.dataset.selectedId = prevDatasetSel;
        else delete this.canvas.dataset.selectedId;
      }
      try {
        if (this.scene && !this.contextLost) {
          if (this.renderer && this.world && this.camera) {
            this.renderer.render(this.world, this.camera);
          } else if (this.ctx) {
            this.draw(this._lastObjects || this.scene.objects || [], this.lastDrawTime || 0, this._lastSim);
          }
        }
      } catch (e) { /* keep capture return intact */ }
    }
  }

  _animateLimbRig(rig, o, t, dt = 1 / 60) {
    if (!rig) return;
    const state = o.animState || 'idle';
    const atk = Number(o.attackT) || 0;
    const cast = Number(o.castT) || 0;
    const safeDt = Math.min(0.05, Math.max(0.001, Number.isFinite(dt) ? dt : (1 / 60)));

    let spd;
    if (this.isPlanet) {
      const vx = o.vx || 0;
      const vy = o.vy || 0;
      const vz = o.vz || 0;
      const rLen = Math.hypot(o.x || 0, o.y || 0, o.z || 0);
      if (rLen > 1e-4) {
        const ux = (o.x || 0) / rLen;
        const uy = (o.y || 0) / rLen;
        const uz = (o.z || 0) / rLen;
        const vRad = vx * ux + vy * uy + vz * uz;
        spd = Math.hypot(vx - ux * vRad, vy - uy * vRad, vz - uz * vRad);
      } else {
        spd = Math.hypot(vx, vy, vz);
      }
    } else {
      spd = Math.hypot(o.vx || 0, o.vz || 0);
    }

    const isAir = state === 'jump' || state === 'fall' || state === 'dash';
    const isRun = !isAir && (state === 'run' || (state === 'idle' && spd > 0.25));
    const runTarget = isRun ? clamp(spd / 3.2, 0.45, 1.0) : 0;
    if (!Number.isFinite(rig._phase)) rig._phase = 0;
    if (!Number.isFinite(rig._runBlend)) rig._runBlend = 0;
    rig._runBlend += (runTarget - rig._runBlend) * (1 - Math.exp(-14 * safeDt));
    if (isRun || rig._runBlend > 0.02) {
      rig._phase += safeDt * clamp(spd * 2.4, 5.5, 13.5);
    }

    const restY = (rig.body.userData.restPos && rig.body.userData.restPos[1]) || 0.56;
    const b = Math.sin(t * 2.8);
    let bodyY = restY + b * 0.018;
    let bodyRX = 0;
    let bodyRY = 0;
    let bodyRZ = 0;
    let legLRX = 0;
    let legRRX = 0;
    let armLRX = 0;
    let armLRZ = -0.06 - b * 0.03;
    let armRRX = 0;
    let armRRZ = 0.06 + b * 0.03;
    let scarfRX = 0.06 + Math.cos(t * 2.4) * 0.08;
    let scarfRY = Math.sin(t * 3.1) * 0.15;

    if (isAir) {
      legLRX = -0.46;
      legRRX = 0.36;
      armLRX = -0.35;
      armLRZ = -0.52;
      armRRX = -0.35;
      armRRZ = 0.52;
      bodyY = restY;
      bodyRX = state === 'dash' ? 0.24 : 0.08;
      scarfRX = 0.62 + Math.sin(t * 16) * 0.18;
      scarfRY = Math.cos(t * 11) * 0.16;
    } else if (rig._runBlend > 0.01) {
      const rb = rig._runBlend;
      const invRb = 1 - rb;
      const s = Math.sin(rig._phase);
      const bounce = Math.abs(s);
      legLRX = s * 0.65 * rb;
      legRRX = -s * 0.65 * rb;
      armLRX = -s * 0.58 * rb;
      armRRX = s * 0.58 * rb;
      armLRZ *= invRb;
      armRRZ *= invRb;
      bodyY = restY + (b * 0.018) * invRb + (bounce * 0.055) * rb;
      bodyRX = 0.08 * rb;
      bodyRZ = s * 0.04 * rb;
      scarfRX = scarfRX * invRb + (0.34 + Math.sin(t * 14) * 0.22) * rb;
      scarfRY = scarfRY * invRb + (Math.cos(t * 9.5) * 0.22) * rb;
    }

    // Overlay right-arm sword slash or left-arm spell cast
    const isAttack = atk > 0 || state === 'attack';
    const isCast = cast > 0 || state === 'cast';
    if (isAttack) {
      const p = atk > 0 ? clamp(1 - atk / 0.15, 0, 1) : ((t * 4) % 1);
      const slash = Math.sin(p * Math.PI);
      armRRX = -1.35 + p * 1.45;
      armRRZ = 0.32 * slash;
      bodyRY = -0.22 * slash;
    }
    if (isCast) {
      const p = cast > 0 ? clamp(1 - cast / 0.25, 0, 1) : ((t * 3) % 1);
      const thrust = Math.sin(p * Math.PI);
      armLRX = -1.35 * thrust - 0.3;
      armLRZ = -0.25 * thrust;
      scarfRX += 0.35 * thrust;
    }

    const kBase = 1 - Math.exp(-16 * safeDt);
    const kAct = 1 - Math.exp(-24 * safeDt);
    const kArmR = isAttack ? kAct : kBase;
    const kArmL = isCast ? kAct : kBase;
    const kBody = (isAttack || isCast) ? kAct : kBase;

    if (!rig._initPose) {
      rig._initPose = true;
      rig.body.position.y = bodyY;
      rig.body.rotation.set(bodyRX, bodyRY, bodyRZ);
      rig.legL.rotation.set(legLRX, 0, 0);
      rig.legR.rotation.set(legRRX, 0, 0);
      rig.armL.rotation.set(armLRX, 0, armLRZ);
      rig.armR.rotation.set(armRRX, 0, armRRZ);
      rig.scarf.rotation.set(scarfRX, scarfRY, 0);
    } else {
      rig.body.position.y += (bodyY - rig.body.position.y) * kBase;
      rig.body.rotation.x += (bodyRX - rig.body.rotation.x) * kBody;
      rig.body.rotation.y += (bodyRY - rig.body.rotation.y) * kBody;
      rig.body.rotation.z += (bodyRZ - rig.body.rotation.z) * kBody;
      rig.legL.rotation.x += (legLRX - rig.legL.rotation.x) * kBase;
      rig.legL.rotation.y += (0 - rig.legL.rotation.y) * kBase;
      rig.legL.rotation.z += (0 - rig.legL.rotation.z) * kBase;
      rig.legR.rotation.x += (legRRX - rig.legR.rotation.x) * kBase;
      rig.legR.rotation.y += (0 - rig.legR.rotation.y) * kBase;
      rig.legR.rotation.z += (0 - rig.legR.rotation.z) * kBase;
      rig.armL.rotation.x += (armLRX - rig.armL.rotation.x) * kArmL;
      rig.armL.rotation.y += (0 - rig.armL.rotation.y) * kArmL;
      rig.armL.rotation.z += (armLRZ - rig.armL.rotation.z) * kArmL;
      rig.armR.rotation.x += (armRRX - rig.armR.rotation.x) * kArmR;
      rig.armR.rotation.y += (0 - rig.armR.rotation.y) * kArmR;
      rig.armR.rotation.z += (armRRZ - rig.armR.rotation.z) * kArmR;
      rig.scarf.rotation.x += (scarfRX - rig.scarf.rotation.x) * kBase;
      rig.scarf.rotation.y += (scarfRY - rig.scarf.rotation.y) * kBase;
      rig.scarf.rotation.z += (0 - rig.scarf.rotation.z) * kBase;
    }
  }

  draw(objects, t = 0, simulation = null, explicitDt) {
    if (!this.scene) return;
    this._lastObjects = objects;
    this._lastSim = simulation;

    const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
    let rawDt;
    if (Number.isFinite(explicitDt) && explicitDt > 0) {
      rawDt = explicitDt;
    } else if (this.lastDrawTime !== undefined && t > this.lastDrawTime) {
      rawDt = t - this.lastDrawTime;
    } else if (this._lastDrawPerfMs !== undefined) {
      rawDt = (nowMs - this._lastDrawPerfMs) * 0.001;
    } else {
      rawDt = 1 / 60;
    }
    const dt = Math.min(0.05, Math.max(0.001, Number.isFinite(rawDt) ? rawDt : (1 / 60)));
    this.lastDrawTime = t;
    this._lastDrawPerfMs = nowMs;
    if (rawDt > 0.0005 && rawDt < 0.5) {
      this._fpsSmooth = this._fpsSmooth * 0.9 + (1 / rawDt) * 0.1;
    }

    // Incremental block-only rebuild when Simulation signals breakable/door terrain mutation (never wipes streamed chunks or planet!)
    if (simulation && typeof simulation.terrainVersion === 'number' && simulation.terrainVersion !== this._lastTerrainVersion) {
      this._lastTerrainVersion = simulation.terrainVersion;
      if (simulation.terrain && simulation.terrain.map) {
        const liveMap = simulation.terrain.map;
        const liveSig = this._terrainBaseSignature(liveMap);
        if (this._terrainBaseSig && liveSig === this._terrainBaseSig) {
          this._rebuildBlockBatches(liveMap, simulation.terrain);
        } else {
          this.setTerrain(this.scene, liveMap);
        }
      }
    }

    // Weather emission & per-object continuous VFX emitters
    if (this.vfx) {
      if (this.scene.weather && this.scene.weather !== 'clear') {
        const center = (simulation && simulation.player) || this.pan;
        this.vfx.updateWeather(dt, this.scene.weather, center, Math.max(8, Math.min(32, this.map.width * 0.55)));
      }
      this.vfx.stepObjectEmitters(dt, objects, this.assets);
    }

    // Sync simulation particles, elemental spell trails, bullets & boosted car exhaust
    if (this.vfx && simulation) {
      const hasParts = simulation.particles && simulation.particles.length;
      const hasBullets = simulation.bullets && simulation.bullets.length;
      if (hasParts || hasBullets || (Array.isArray(objects) && objects.length)) {
        this.vfx.syncSimItems(simulation.particles, simulation.bullets, objects);
      }
    }

    const shakeOffset = this.vfx ? this.vfx.update(dt) : { x: 0, y: 0, z: 0 };

    if (simulation) {
      this.updatePlayCamera(simulation.player, dt, shakeOffset, objects);
      if (this.renderer) {
        this._updateViewmodel(simulation.player, t, dt);
      }
    } else if (this.viewmodel) {
      this.viewmodel.visible = false;
    }

    const selected = objects.find((o) => o.id === this.selected);
    if (!selected) {
      delete this.canvas.dataset.selectedId;
      this.selectionLabel.hidden = true;
    }

    if (this.renderer) {
      if (this.contextLost) return;
      this._maybeRecoverStreamR(false);

      // Stream heightfield chunks around player/pan anchor (<=2 chunks/frame)
      if (this.chunkManager && this.map && !this.isPlanet && (this.isInfinite || this.map.width > 64 || this.map.depth > 64)) {
        if (this.terrainIndex && this.terrainIndex.hasHeightfield && this.map.base !== false) {
          const ax = simulation && simulation.player ? simulation.player.x : this.pan.x;
          const az = simulation && simulation.player ? simulation.player.z : this.pan.z;
          this.chunkManager.updateStream(ax, az, 2);
          // Re-center streamed horizon skirt (infinite & 128x128) around loaded chunk bounds & refresh inner seam Y
          if (this._usesStreamedSkirt() && this.skirtGroup && this.skirtGroup.children[0]) {
            const sb = computeStreamedSkirtBounds(this.map, this.chunkManager._streamR, ax, az);
            const sKey = sb.acx + ',' + sb.acz + '|' + sb.rx + ',' + sb.rz;
            if (sKey !== this._lastSkirtChunkKey) {
              const skirtMesh = this.skirtGroup.children[0];
              if (skirtMesh.userData && (skirtMesh.userData.rx !== sb.rx || skirtMesh.userData.rz !== sb.rz)) {
                this._rebuildHorizonSkirt();
              } else {
                skirtMesh.position.set(sb.centerX, 0, sb.centerZ);
                if (skirtMesh.userData && typeof skirtMesh.userData.updateInnerHeights === 'function') {
                  skirtMesh.userData.updateInnerHeights(sb.centerX, sb.centerZ);
                }
                this._lastSkirtChunkKey = sKey;
              }
            }
          }
        }
      }

      const onMaterial = (mat, isOccluder) => {
        patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOccluder));
      };
      const resolveObjTex = (texId) => this._getObjectAssetTexture(texId);

      // Hide player in 1st-person and active observer in 2nd-person
      const hiddenIds = new Set();
      if (simulation && simulation.player && this.camConfig.preset === 'first') {
        hiddenIds.add(simulation.player.id);
      }
      if (this.playing && this.camConfig.preset === 'second' && this._activeObserverId) {
        hiddenIds.add(this._activeObserverId);
      }

      const xboxShadows = this._isXbox && objects.length > 0 ? [] : null;
      const isPlanet = this.isPlanet;
      const pushXboxShadow = (o, scaleVal) => {
        if (!xboxShadows || xboxShadows.length >= 128) return;
        if (isPlanet) {
          let ux = o._up ? o._up.x : o.x;
          let uy = o._up ? o._up.y : (o.y || 0);
          let uz = o._up ? o._up.z : o.z;
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          xboxShadows.push({
            x: o.x + ux * 0.01,
            y: (o.y || 0) + uy * 0.01,
            z: o.z + uz * 0.01,
            radius: 0.55 * scaleVal,
            alpha: 0.3,
            up: { x: ux, y: uy, z: uz },
          });
        } else {
          xboxShadows.push({ x: o.x, y: (o.y || 0) + 0.01, z: o.z, radius: 0.55 * scaleVal, alpha: 0.3 });
        }
      };

      // 1) Update auto-batched objects in InstancedMesh pools
      if (this._batchingEnabled && this.batchManager) {
        this.batchManager.syncObjects(objects, t, simulation, isPlanet, hiddenIds, resolveObjTex);
      } else if (this.batchManager && (this.batchManager.batchedCount > 0 || this.batchManager.activeBatches > 0)) {
        this.batchManager.clearAll();
        this.batchManager.shrinkUnused();
      }

      // 2) Update unbatched individual objects (explorer, hero, car, boss, ghost, model, image, creature, voxel, portal, or all when batching===false)
      for (let i = 0; i < objects.length; i++) {
        const o = objects[i];
        const isBatched = this._batchingEnabled && this.batchManager && this.batchManager.canBatch(o);
        if (isBatched) {
          // Ensure stale individual mesh is cleaned up if batching toggled on
          const stale = this.meshes.get(o.id);
          if (stale) {
            this.content.remove(stale);
            this.disposeTree(stale);
            this.meshes.delete(o.id);
          }
          if (xboxShadows && !o.removed && o.visible !== false && !hiddenIds.has(o.id)) {
            pushXboxShadow(o, o.scale || 1);
          }
          continue;
        }

        const wantTexId = (o && typeof o.textureAssetId === 'string') ? o.textureAssetId.trim() : '';
        const wantTex = (wantTexId && o.kind !== 'image') ? this._getObjectAssetTexture(wantTexId) : null;
        const wantTexKey = wantTex ? (wantTexId + '@' + (wantTex.userData && wantTex.userData._ver ? wantTex.userData._ver : 0)) : '';

        let g = this.meshes.get(o.id);
        if (
          !g ||
          (o.kind === 'fruit' && Number.isFinite(o.mergeTier) && g.userData.fruitTier !== o.mergeTier) ||
          (o.kind === 'creature' && (g.userData.creatureAssetId || '') !== (o.assetId || '')) ||
          (g.userData._texKey || '') !== wantTexKey
        ) {
          if (g) {
            this.content.remove(g);
            this.disposeTree(g);
          }
          g = this._makeObjectGroup(o, onMaterial);
          this.content.add(g);
          this.meshes.set(o.id, g);
        }

        const isVisible = o.visible !== false && !o.removed && !hiddenIds.has(o.id);
        g.position.set(o.x, o.y || 0, o.z);
        g.visible = isVisible;
        if (!isVisible) continue;
        const baseScale = o.scale || 1;
        let sx = baseScale;
        let sy = baseScale;
        let sz = baseScale;
        const rotY = o.angle !== undefined ? o.angle : (o.rotation || 0);
        let spinDelta = 0;
        let bobOffset = 0;
        if (simulation) {
          if (o.kind === 'crystal') {
            bobOffset = Math.sin(t * 1.6 + o.x + o.z) * 0.12;
            spinDelta = t * 0.5;
          } else if (o.kind === 'coin' || o.kind === 'star') {
            bobOffset = Math.sin(t * 2.4 + o.x + o.z) * 0.06;
            spinDelta = t * 1.5;
          } else if (o.kind === 'heart' || o.kind === 'key') {
            bobOffset = Math.sin(t * 2.0 + o.x) * 0.05;
            spinDelta = t * 0.9;
          }
        }

        if (isPlanet) {
          buildPlanetBasisQuat(g.quaternion, o.x, o.y || 0, o.z, o._fwd, rotY, spinDelta);
          if (bobOffset !== 0) {
            const rl = Math.hypot(o.x, o.y || 0, o.z) || 1;
            g.position.set(o.x + (o.x / rl) * bobOffset, (o.y || 0) + ((o.y || 0) / rl) * bobOffset, o.z + (o.z / rl) * bobOffset);
          }
          if (o.kind === 'car') {
            const lean = -(Number(o.steerLean) || 0);
            const squat = o.boostT > 0 ? -0.06 : 0;
            if (lean || squat) {
              _tmpE1.set(squat, 0, lean, 'YXZ');
              _tmpQ2.setFromEuler(_tmpE1);
              g.quaternion.multiply(_tmpQ2);
            }
          }
        } else {
          if (bobOffset !== 0) g.position.y += bobOffset;
          if (o.kind === 'car') {
            g.rotation.order = 'YXZ';
            g.rotation.set(o.boostT > 0 ? -0.06 : 0, rotY, -(Number(o.steerLean) || 0));
          } else {
            g.rotation.set(0, rotY + spinDelta, 0);
          }
        }

        // Procedural squash & stretch (smooth damped transitions during gameplay)
        if (o.kind === 'slime') {
          sy = baseScale * (1 + Math.sin(t * 3 + o.x) * 0.05);
        } else if (o.animState === 'jump' || o.animState === 'dash') {
          sy = baseScale * 1.1;
          sx = sz = baseScale * 0.94;
        } else if (o.animState === 'run' && !g.userData.limbRig) {
          sy = baseScale * (1 + Math.abs(Math.sin(t * 12)) * 0.06);
        } else if (o.animState === 'hurt' || (o.hitFlash && o.hitFlash > 0)) {
          sx = sz = baseScale * 1.1;
          sy = baseScale * 0.88;
        }
        if (!simulation || !g.userData._scaleInit || Math.abs((g.userData._lastBaseScale || 0) - baseScale) > 0.001) {
          g.scale.set(sx, sy, sz);
          g.userData._scaleInit = true;
          g.userData._lastBaseScale = baseScale;
        } else {
          const sk = 1 - Math.exp(-16 * dt);
          g.scale.set(
            g.scale.x + (sx - g.scale.x) * sk,
            g.scale.y + (sy - g.scale.y) * sk,
            g.scale.z + (sz - g.scale.z) * sk
          );
        }

        // Animate Folk Explorer articulated limbRig (legL/legR/armL/armR/scarf/body)
        if (g.userData.limbRig) {
          this._animateLimbRig(g.userData.limbRig, o, t, dt);
        }

        // Animated sprite strip UV advance
        if (g.userData.spriteAnim) {
          const sa = g.userData.spriteAnim;
          const frame = Math.floor(t * sa.fps) % sa.frames;
          sa.tex.offset.x = frame / sa.frames;
        }

        if (g.userData.mixer) g.userData.mixer.update(dt);
        if (g.userData.creatureCtrl && g.userData.creatureCtrl.update) {
          if (g.userData._waveClip && g.userData.creatureCtrl.decodedClips) {
            const wantWave = o.animState === 'wave' || !g.userData._origIdleClip;
            g.userData.creatureCtrl.decodedClips.idle = wantWave ? g.userData._waveClip : g.userData._origIdleClip;
          }
          g.userData.creatureCtrl.update(dt, t, o);
        }

        if (o.kind === 'image') {
          for (let j = 0; j < g.children.length; j++) {
            const s = g.children[j];
            if (s.userData.upright) {
              s.rotation.y = Math.atan2(this.camera.position.x - o.x, this.camera.position.z - o.z) - g.rotation.y;
            }
          }
        }

        if (xboxShadows) {
          pushXboxShadow(o, baseScale);
        }
      }

      if (this._isXbox && this.vfx) {
        this.vfx.setShadows(xboxShadows || []);
      }

      if (this._conveyorTex && this._conveyorMesh && this._conveyorMesh.visible) {
        this._conveyorTex.offset.y = -((t * 1.4) % 1);
      }

      this.updateCutaway(simulation && simulation.player, dt);
      this._applyAtmosphere(t);
      this._updateSunShadow();
      this.world.updateMatrixWorld(true);
      if (this.camera && typeof this.camera.updateMatrixWorld === 'function') {
        this.camera.updateMatrixWorld(true);
      }
      if (this.sky) {
        this.sky.mesh.visible = !this.world.background;
        if (this.sky.mesh.visible) this.sky.setCamera(this.camera, this.w / Math.max(1, this.h));
      }
      this.selection.visible = Boolean(selected && !simulation);
      this.selectionLabel.hidden = Boolean(simulation || !selected);
      if (selected && !simulation) {
        let hasBox = false;
        const g = this.meshes.get(selected.id);
        if (g) {
          this.selectionBox.setFromObject(g).expandByScalar(0.07);
          hasBox = true;
        } else if (this.batchManager && this.batchManager.getSelectionBox(selected.id, this.selectionBox)) {
          hasBox = true;
        } else {
          const ox = selected.x || 0;
          const oy = selected.y || 0;
          const oz = selected.z || 0;
          const sc = selected.scale || 1;
          this.selectionBox.min.set(ox - 0.55 * sc, oy - 0.05 * sc, oz - 0.55 * sc);
          this.selectionBox.max.set(ox + 0.55 * sc, oy + 1.25 * sc, oz + 0.55 * sc);
          this.selectionBox.expandByScalar(0.07);
          hasBox = true;
        }
        if (hasBox) {
          const p = _tmpV1;
          this.selectionBox.getCenter(p);
          p.y = this.selectionBox.max.y + 0.2;
          p.project(this.camera);
          this.showSelection(selected, ((p.x + 1) * this.w) / 2, ((1 - p.y) * this.h) / 2);
        } else {
          this.selection.visible = false;
          this.selectionLabel.hidden = true;
        }
      }

      if (this.brushCell && !simulation && !(this.brushRing && this.brushRing.visible)) {
        const p = this.brushCell;
        this.brushPreview.visible = true;
        this.brushPreview.box.min.set(p.x, p.y, p.z);
        this.brushPreview.box.max.set(p.x + 1, p.y + (this.brushHeight || 1), p.z + 1);
      } else {
        this.brushPreview.visible = false;
      }
      if (simulation && this.brushRing) this.brushRing.visible = false;

      if (this.grid) this.grid.visible = Boolean(this.showGrid && !simulation && !isPlanet);
      this.drawPath3d();
      this.renderer.render(this.world, this.camera);
      if (this.renderer.info && this.renderer.info.render) {
        this._lastStatsDrawCalls = this.renderer.info.render.calls || 0;
        this._lastStatsTris = this.renderer.info.render.triangles || 0;
      }
    } else {
      this.draw2d(objects, t, simulation, selected, shakeOffset);
    }
  }

  drawPath3d() {
    const str = JSON.stringify(this.path);
    if (str === this.lastPath) return;
    this.lastPath = str;
    if (this.pathGroup) {
      this.disposeTree(this.pathGroup);
      this.world.remove(this.pathGroup);
    }
    this.pathGroup = new THREE.Group();
    this.world.add(this.pathGroup);
    if (!this.path.length) return;
    const isPlanet = this.isPlanet;
    const pts = this.path.map((p) => {
      if (isPlanet) {
        const len = Math.hypot(p.x, p.y || 0, p.z) || 1;
        return new THREE.Vector3(p.x + (p.x / len) * 0.25, (p.y || 0) + ((p.y || 0) / len) * 0.25, p.z + (p.z / len) * 0.25);
      }
      const gy = (p.y !== undefined ? p.y : this._groundYAt(p.x, p.z));
      return new THREE.Vector3(p.x, gy + 0.14, p.z);
    });
    if (pts.length > 1) pts.push(pts[0].clone());
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: '#8beaff', dashSize: 0.2, gapSize: 0.13, depthTest: false })
    );
    line.computeLineDistances();
    this.pathGroup.add(line);
    const dotGeo = new THREE.SphereGeometry(0.1, 8, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: '#abf5ff' });
    for (let i = 0; i < this.path.length; i++) {
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.position.copy(pts[i]);
      this.pathGroup.add(dot);
    }
  }

  _drawPlanet2d(c, objects, t, sim, selected) {
    const planet = (this.terrainIndex && this.terrainIndex.planet) || new PlanetField((this.map && this.map.planet) || {}, this.map && this.map.seed);
    const k = this.scale2d();
    const cx = this.w * 0.5;
    const cy = this.h * 0.5;
    const R = planet.radius * k;

    // Atmosphere rim glow
    const atm = c.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.18);
    atm.addColorStop(0, 'rgba(116,222,255,0.28)');
    atm.addColorStop(1, 'rgba(116,222,255,0)');
    c.fillStyle = atm;
    c.beginPath();
    c.arc(cx, cy, R * 1.18, 0, Math.PI * 2);
    c.fill();

    // Cached shaded planet disc (zero per-frame 484-cell biome resampling!)
    const sig = this._terrainBaseSignature(this.map);
    if (!this._planet2dDisc || this._planet2dSig !== sig) {
      this._buildPlanet2dDisc(planet);
      this._planet2dSig = sig;
    }
    if (this._planet2dDisc) {
      c.drawImage(this._planet2dDisc, cx - R, cy - R, R * 2, R * 2);
    } else {
      c.save();
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.fillStyle = '#247cb8';
      c.fill();
      c.restore();
    }

    // Show back-hemisphere player (or selected object) faintly so player never vanishes on far side
    const player = sim && sim.player;
    const backTrack = [];
    if (player && !player.removed && player.visible !== false && player.z < -2) backTrack.push(player);
    if (selected && selected !== player && !selected.removed && selected.visible !== false && selected.z < -2) backTrack.push(selected);
    for (let i = 0; i < backTrack.length; i++) {
      const o = backTrack[i];
      const sx = cx + o.x * k;
      const sy = cy - (o.y || 0) * k;
      const size = Math.max(12, k * 1.5 * (o.scale || 1));
      const im = this.getImage(o);
      const isCanvas = im && typeof im.getContext === 'function';
      const ready = isCanvas || (im && im.complete && im.naturalWidth > 0);
      c.save();
      c.globalAlpha = 0.42;
      if (ready) c.drawImage(im, sx - size * 0.5, sy - size * 0.5, size, size);
      c.setLineDash([4, 3]);
      c.strokeStyle = '#92f0ff';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(sx, sy, size * 0.52, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // Project front-hemisphere objects (z >= -2)
    const front = objects.filter((o) => o && !o.removed && o.visible !== false && o.z >= -2).sort((a, b) => a.z - b.z);
    for (let i = 0; i < front.length; i++) {
      const o = front[i];
      const sx = cx + o.x * k;
      const sy = cy - (o.y || 0) * k;
      const size = Math.max(12, k * 1.6 * (o.scale || 1));
      const im = this.getImage(o);
      const isCanvas = im && typeof im.getContext === 'function';
      const ready = isCanvas || (im && im.complete && im.naturalWidth > 0);
      if (ready) c.drawImage(im, sx - size * 0.5, sy - size * 0.5, size, size);
      if (selected === o && !sim) {
        c.strokeStyle = '#8decff';
        c.lineWidth = 2;
        c.strokeRect(sx - size * 0.55, sy - size * 0.55, size * 1.1, size * 1.1);
        this.showSelection(selected, sx, sy - size * 0.6);
      }
    }
  }

  draw2d(objects, t, sim, selected, shakeOffset) {
    const c = this.ctx;
    if (!c) return;
    const k = this.scale2d();
    const m = this.map;
    const center = this.center2d();
    const skybox = (this.scene && this.scene.skybox) || (this.worldConfig && this.worldConfig.skybox) || 'auto';
    c.clearRect(0, 0, this.w, this.h);

    if (this.backdropImage && this.backdropImage.complete && this.backdropImage.naturalWidth) {
      const iw = this.backdropImage.naturalWidth;
      const ih = this.backdropImage.naturalHeight;
      const sc = Math.max(this.w / iw, this.h / ih);
      c.drawImage(this.backdropImage, (this.w - iw * sc) / 2, (this.h - ih * sc) / 2, iw * sc, ih * sc);
    } else {
      drawSky2D(c, this.w, this.h, this.scene.theme, { time: t, weather: this.scene.weather || 'clear', style: this.style, skybox });
    }

    if (this.isPlanet) {
      this._drawPlanet2d(c, objects, t, sim, selected);
      this._apply2dStyleOverlay(c);
      return;
    }

    // Re-center infinite 2D terrain window smoothly when panning far
    if (this.isInfinite) {
      if (!this.terrainCanvas || Math.hypot(center.x - this._terrain2dOrigin.x, center.z - this._terrain2dOrigin.z) > 6) {
        this.cacheTerrain2d(center.x, center.z);
      }
    }

    const sxOff = (shakeOffset ? shakeOffset.x : 0) * k * 0.4;
    const syOff = (shakeOffset ? shakeOffset.y : 0) * k * 0.4;

    c.save();
    c.translate(this.w / 2 - center.x * k + sxOff, this.h / 2 + (this.side ? center.y * k : -center.z * k) + syOff);
    c.imageSmoothingEnabled = false;

    if (this.terrainCanvas) {
      if (this.isInfinite) {
        c.drawImage(this.terrainCanvas, (this._terrain2dOrigin.x - 24) * k, (this._terrain2dOrigin.z - 24) * k, 48 * k, 48 * k);
      } else {
        c.drawImage(this.terrainCanvas, (-m.width / 2) * k, (this.side ? -16 : -m.depth / 2) * k, m.width * k, (this.side ? 20 : m.depth) * k);
      }
    }

    if (m.decorated && this.scene.theme === 'race' && !this.side && !this.isInfinite) {
      c.strokeStyle = '#344453';
      c.lineWidth = k * 2.2;
      c.strokeRect(-k * 4.6, -k * 2.8, k * 9.2, k * 5.6);
      c.strokeStyle = '#d3dbb9';
      c.lineWidth = 1;
      c.setLineDash([10, 10]);
      c.strokeRect(-k * 4.6, -k * 2.8, k * 9.2, k * 5.6);
      c.setLineDash([]);
    }

    if (this.showGrid && !sim) {
      c.strokeStyle = 'rgba(155,199,187,0.2)';
      c.lineWidth = 1;
      const gx0 = this.isInfinite ? Math.floor(center.x - 24) : -m.width / 2;
      const gx1 = this.isInfinite ? Math.ceil(center.x + 24) : m.width / 2;
      const gz0 = this.side ? -16 : (this.isInfinite ? Math.floor(center.z - 24) : -m.depth / 2);
      const gz1 = this.side ? 0 : (this.isInfinite ? Math.ceil(center.z + 24) : m.depth / 2);
      for (let x = gx0; x <= gx1; x++) {
        c.beginPath();
        c.moveTo(x * k, gz0 * k);
        c.lineTo(x * k, gz1 * k);
        c.stroke();
      }
      for (let y = gz0; y <= gz1; y++) {
        c.beginPath();
        c.moveTo(gx0 * k, y * k);
        c.lineTo(gx1 * k, y * k);
        c.stroke();
      }
    }

    if (this.path.length && !sim) {
      c.strokeStyle = '#85ecff';
      c.lineWidth = 2;
      c.setLineDash([5, 5]);
      c.beginPath();
      for (let i = 0; i < this.path.length; i++) {
        const p = this.path[i];
        const px = p.x * k;
        const py = (this.side ? -(p.y || 0) : p.z) * k;
        if (i) c.lineTo(px, py);
        else c.moveTo(px, py);
      }
      c.closePath();
      c.stroke();
      c.setLineDash([]);
    }

    const sorted = objects.slice().sort((a, b) => (this.side ? b.z - a.z : a.z - b.z));
    for (let i = 0; i < sorted.length; i++) {
      const o = sorted[i];
      if (o.removed || o.visible === false) continue;
      const size = k * 1.8 * o.scale;
      if (o.kind === 'creature') {
        const creatureAsset = o.assetId ? this.assets.find((a) => a.id === o.assetId && a.kind === 'creature') : null;
        drawCreature2d(c, o, creatureAsset, t, o.x * k, (this.side ? -o.y - 0.8 * o.scale : o.z - o.y) * k, size);
        continue;
      }
      const im = this.getImage(o);
      const asset = o.kind === 'image' && o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const frames = clamp(Math.round(Number(asset && asset.frames) || 1), 1, 8);
      const fps = clamp(Number(asset && asset.fps) || 6, 1, 24);
      const isCanvas = im && typeof im.getContext === 'function';
      const ready = isCanvas || (im && im.complete && im.naturalWidth > 0);
      const imgW = isCanvas ? im.width : (im ? im.naturalWidth : 1);
      const imgH = isCanvas ? im.height : (im ? im.naturalHeight : 1);
      const frameW = imgW / frames;
      const ratio = o.kind === 'image' && imgH ? frameW / imgH : 1;

      c.save();
      c.translate(o.x * k, (this.side ? -o.y - 0.8 * o.scale : o.z - o.y) * k);
      if (o.kind === 'car' || o.kind === 'ship') {
        c.rotate(-(o.angle !== undefined ? o.angle : (o.rotation || 0)) + Math.PI);
      }
      if (ready) {
        if (frames > 1) {
          const fi = Math.floor(t * fps) % frames;
          c.drawImage(im, fi * frameW, 0, frameW, imgH, (-size * ratio) / 2, -size / 2, size * ratio, size);
        } else {
          c.drawImage(im, (-size * ratio) / 2, -size / 2, size * ratio, size);
        }
      }
      c.restore();
    }

    if (selected && !sim) {
      const size = k * 1.8 * selected.scale;
      const im = this.getImage(selected);
      const asset = selected.kind === 'image' && selected.assetId ? this.assets.find((a) => a.id === selected.assetId) : null;
      const frames = (asset && asset.frames) || 1;
      const ratio = selected.kind === 'image' && im && im.naturalHeight ? ((im.naturalWidth / frames) / im.naturalHeight) : 1;
      const x = selected.x * k;
      const y = (this.side ? -selected.y - 0.8 * selected.scale : selected.z - selected.y) * k;
      c.strokeStyle = '#8decff';
      c.lineWidth = 2;
      c.setLineDash([5, 3]);
      c.strokeRect(x - size * ratio * 0.55, y - size * 0.55, size * ratio * 1.1, size * 1.1);
      c.setLineDash([]);
      const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
      for (let i = 0; i < 4; i++) {
        const dx = corners[i][0];
        const dy = corners[i][1];
        c.fillStyle = '#c7f7ff';
        c.fillRect(x + dx * size * ratio * 0.55 - 3, y + dy * size * 0.55 - 3, 6, 6);
      }
      this.showSelection(
        selected,
        this.w / 2 + (selected.x - center.x) * k,
        this.h / 2 + (this.side ? center.y - selected.y - 0.8 * selected.scale : selected.z - selected.y - center.z) * k - size * 0.6
      );
    }

    if (this.brushCell && !sim) {
      const p = this.brushCell;
      c.strokeStyle = '#a4f3c4';
      c.lineWidth = 2;
      c.strokeRect(p.x * k, (this.side ? -p.y - 1 : p.z) * k, k, this.side ? k * (this.brushHeight || 1) : k);
    }

    if (this.vfx) this.vfx.draw2d(c, k, this.side);

    const simParts = (sim && sim.particles) || [];
    for (let i = 0; i < simParts.length; i++) {
      const p = simParts[i];
      c.globalAlpha = Math.min(1, p.life);
      c.fillStyle = p.color;
      c.fillRect(p.x * k, (this.side ? -p.y : p.z - p.y) * k, 4, 4);
    }
    c.globalAlpha = 1;
    const simBullets = (sim && sim.bullets) || [];
    for (let i = 0; i < simBullets.length; i++) {
      const b = simBullets[i];
      c.fillStyle = b.element === 'fire' ? '#ff9638' : b.element === 'arcane' ? '#c98aff' : b.element === 'frost' ? '#92efff' : (b.from === 'enemy' ? '#ff768e' : '#e3ffbc');
      c.fillRect(b.x * k - 2, (this.side ? -b.y : b.z - b.y) * k - 5, 5, 10);
    }
    c.restore();
    this._apply2dStyleOverlay(c);
  }

  _apply2dStyleOverlay(c) {
    const st = this.style;
    if (!st || st === 'planetfolk' || !c) return;
    c.save();
    if (st === 'gameboy') {
      c.globalCompositeOperation = 'color';
      c.fillStyle = '#8bac0f';
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = 'rgba(155,188,15,0.28)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'noir') {
      c.globalCompositeOperation = 'saturation';
      c.fillStyle = '#000000';
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = 'rgba(185,192,204,0.22)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'neon') {
      c.globalCompositeOperation = 'screen';
      const g = c.createLinearGradient(0, 0, this.w, this.h);
      g.addColorStop(0, 'rgba(30,220,255,0.16)');
      g.addColorStop(1, 'rgba(255,40,180,0.18)');
      c.fillStyle = g;
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = 'rgba(0,0,0,0.08)';
      for (let y = 0; y < this.h; y += 4) c.fillRect(0, y, this.w, 1);
    } else if (st === 'watercolor') {
      c.globalCompositeOperation = 'screen';
      c.fillStyle = 'rgba(255,244,226,0.16)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'dreamy') {
      c.globalCompositeOperation = 'screen';
      c.fillStyle = 'rgba(255,212,240,0.22)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'anime') {
      c.globalCompositeOperation = 'overlay';
      c.fillStyle = 'rgba(255,248,236,0.12)';
      c.fillRect(0, 0, this.w, this.h);
    }
    const def = VISUAL_STYLE_DEFS[st];
    const vig = (this.styleParams && this.styleParams.vignette !== undefined) ? Number(this.styleParams.vignette) : (def ? def.vignette : 0);
    if (vig > 0.02) {
      c.globalCompositeOperation = 'source-over';
      const rg = c.createRadialGradient(this.w * 0.5, this.h * 0.5, Math.min(this.w, this.h) * 0.3, this.w * 0.5, this.h * 0.5, Math.max(this.w, this.h) * 0.72);
      rg.addColorStop(0, 'rgba(0,0,0,0)');
      rg.addColorStop(1, 'rgba(0,0,0,' + (vig * 0.55).toFixed(2) + ')');
      c.fillStyle = rg;
      c.fillRect(0, 0, this.w, this.h);
    }
    c.restore();
  }

  destroy() {
    this._destroyed = true;
    clearTimeout(this._contextTimer);
    if (typeof this._unsubPressure === 'function') {
      try { this._unsubPressure(); } catch (e) { /* noop */ }
      this._unsubPressure = null;
    }
    if (this._onVisibilityChange && typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
      this._onVisibilityChange = null;
    }
    if (this.ro) {
      this.ro.disconnect();
    } else if (typeof window !== 'undefined' && this._onResize) {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
    }
    this._clearConveyorOverlay();
    if (this.sky) { this.sky.dispose(); this.sky = null; }
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
    if (this.viewmodel) { disposeViewmodel(this.viewmodel); this.viewmodel = null; }
    if (this.world) this.disposeTree(this.world);
    this._disposeWebGLResources();
    this._ctxWatch = null;
    if (this.content) { this.content.clear(); this.content = null; }
    if (this.terrainGroup) { this.terrainGroup.clear(); this.terrainGroup = null; }
    if (this.scatterGroup) { this.scatterGroup.clear(); this.scatterGroup = null; }
    if (this.skirtGroup) { this.skirtGroup.clear(); this.skirtGroup = null; }
    if (this.pathGroup) { this.pathGroup.clear(); this.pathGroup = null; }
    if (this.meshes) this.meshes.clear();
    this.planetMesh = null;
    this.planetWaterMesh = null;
    this.planetAtmoMesh = null;
    this.viewmodel = null;
    this.grid = null;
    this.selection = null;
    this.brushPreview = null;
    this.brushRing = null;
    this.sun = null;
    this.hemi = null;
    this.rimLight = null;
    this.world = null;
    this.terrainCanvas = null;
    this._terrain2dBuf = null;
    this._planet2dDisc = null;
    this._terrainBaseSig = '';
    this._lastSkirtHorizonHex = null;
    this._lastSkirtLightKey = '';
    this._lastLightLook = null;
    if (this.canvas) this.canvas.remove();
    if (this.selectionLabel) this.selectionLabel.remove();
  }
}
