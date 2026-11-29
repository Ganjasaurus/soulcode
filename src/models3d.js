// Procedural 3D toy geometries (all 42 KINDS), greedy-culled 10x10x10 voxel mesher,
// animated sprite-strip billboards, and GLB/GLTF/OBJ model loading + GLB export.
// Chrome 61 / ES2017 & RedNote scanner safe.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { OCCLUDER_KINDS, MERGE_LADDER, KEY_COLORS } from './contracts.js';
import { attachCreatureToGroup } from './creature-runtime.js';

const gltfLoader = new GLTFLoader();
const objLoader = new OBJLoader();
const modelCache = new Map();
const toyGeoCache = new Map();
const voxelGeoCache = new Map();

const MAX_MODEL_CACHE = 48;
const MAX_TOY_CACHE = 256;
const MAX_VOXEL_CACHE = 64;

const OCCLUDER_SET = new Set(OCCLUDER_KINDS);

const FRUIT_COLORS = [
  '#f05454', // 1: apple
  '#d72654', // 2: cherry
  '#5674f5', // 3: blueberry
  '#45c486', // 4: melon
  '#f7dc4f', // 5: lemon
  '#ff9436', // 6: orange
  '#ff9bb0', // 7: peach
  '#b4db4b', // 8: pear
  '#f7c234', // 9: pineapple
];

const KEY_HEX = {
  gold: '#ffd24d',
  red: '#ff5d6c',
  blue: '#58b4ff',
  green: '#52e093',
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const MODEL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'specularMap',
  'envMap',
];

function isSafeDataUri(uri) {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+(?:=[^;,]+)?)*,/i.test(trimmed)) return true;
  return /^data:(?:;base64)?,/i.test(trimmed);
}

/**
 * Full-content 64-bit dual-lane FNV-1a/Murmur digest (visits every character; zero prefix/suffix truncation).
 */
export function digestFullString(str) {
  const s = typeof str === 'string' ? str : '';
  const len = s.length;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < len; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch + (i & 255));
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0xc2b2ae35);
  h2 ^= h2 >>> 13;
  return len + ':' + (h1 >>> 0).toString(36) + ':' + (h2 >>> 0).toString(36);
}

function digestFullBytes(bytes) {
  const len = bytes ? bytes.length : 0;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < len; i++) {
    const b = bytes[i] & 255;
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (b + (i & 255));
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0xc2b2ae35);
  h2 ^= h2 >>> 13;
  return len + ':' + (h1 >>> 0).toString(36) + ':' + (h2 >>> 0).toString(36);
}

function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet(map, key, val, limit, onEvict) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    const oldVal = map.get(oldest);
    map.delete(oldest);
    if (onEvict && oldVal) onEvict(oldVal);
  }
}

export function retainToyGeometry(geo) {
  if (!geo || !geo.userData) return;
  geo.userData._poolRefs = (geo.userData._poolRefs || 0) + 1;
}

export function releaseToyGeometry(geo) {
  if (!geo || !geo.userData) return;
  const next = Math.max(0, (geo.userData._poolRefs || 0) - 1);
  geo.userData._poolRefs = next;
  if (next === 0 && geo.userData._evictedFromCache) {
    geo.userData._evictedFromCache = false;
    try { geo.dispose(); } catch (e) {}
  }
}

function lruSetPinnedGeo(map, key, geo, limit) {
  if (map.has(key)) map.delete(key);
  if (geo && geo.userData) geo.userData._evictedFromCache = false;
  map.set(key, geo);
  if (map.size <= limit) return;

  // Prefer evicting the oldest unpinned geometry so live meshes & BatchManager pools never UAF
  let evictKey = null;
  let evictVal = null;
  map.forEach((v, k) => {
    if (evictKey !== null) return;
    if (!v || !v.userData || !(v.userData._poolRefs > 0)) {
      evictKey = k;
      evictVal = v;
    }
  });
  if (evictKey !== null) {
    map.delete(evictKey);
    if (evictVal && typeof evictVal.dispose === 'function') evictVal.dispose();
    return;
  }
  // All cached entries are currently pinned: remove oldest from cache map but defer disposal until released
  const oldest = map.keys().next().value;
  const oldVal = map.get(oldest);
  map.delete(oldest);
  if (oldVal && oldVal.userData) {
    oldVal.userData._evictedFromCache = true;
  }
}

function lruSetToyGeo(key, geo) {
  lruSetPinnedGeo(toyGeoCache, key, geo, MAX_TOY_CACHE);
}

/**
 * Releases GPU VBO/VAO listeners on cached geometries (detaching dying WebGLRenderers so they can GC)
 * while keeping CPU BufferGeometry attributes intact & reusable for future Renderers.
 */
export function releaseCachedToyGpuHandles() {
  toyGeoCache.forEach((geo) => {
    if (geo && typeof geo.dispose === 'function') {
      try { geo.dispose(); } catch (e) {}
    }
  });
  voxelGeoCache.forEach((geo) => {
    if (geo && typeof geo.dispose === 'function') {
      try { geo.dispose(); } catch (e) {}
    }
  });
}

// ---------------------------------------------------------------------------
// Base64 / UTF-8 Helpers (Chrome 61 safe)
// ---------------------------------------------------------------------------

function decodeBase64(b64) {
  const clean = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '==='.slice(0, padLen);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(padded, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return new Uint8Array(0);
}

function decodeDataUrlBytes(src) {
  const comma = src.indexOf(',');
  const meta = comma >= 0 ? src.slice(0, comma) : '';
  const body = comma >= 0 ? src.slice(comma + 1) : src;
  if (/;base64/i.test(meta)) return decodeBase64(body);
  return new TextEncoder().encode(decodeURIComponent(body));
}

function parseHexColorRgb(hex) {
  const s = typeof hex === 'string' ? hex.trim() : '';
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m3) {
    const h = m3[1];
    return [
      parseInt(h[0] + h[0], 16) / 255,
      parseInt(h[1] + h[1], 16) / 255,
      parseInt(h[2] + h[2], 16) / 255,
    ];
  }
  return [0.42, 0.87, 0.94];
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// ---------------------------------------------------------------------------
// Batched 10x10x10 Voxel Mesher (Pure JS, Node-testable, interior face culling)
// ---------------------------------------------------------------------------

const VOXEL_DIRS = [
  // +X
  { d: [1, 0, 0], n: [1, 0, 0], shade: 0.9, v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  // -X
  { d: [-1, 0, 0], n: [-1, 0, 0], shade: 0.86, v: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  // +Y (top)
  { d: [0, 1, 0], n: [0, 1, 0], shade: 1.0, v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  // -Y (bottom)
  { d: [0, -1, 0], n: [0, -1, 0], shade: 0.72, v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  // +Z
  { d: [0, 0, 1], n: [0, 0, 1], shade: 0.94, v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  // -Z
  { d: [0, 0, -1], n: [0, 0, -1], shade: 0.82, v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

function decodeVoxelGrid(voxelObj) {
  const s = clamp(Math.round(Number(voxelObj && voxelObj.s) || Number(voxelObj && voxelObj.size) || 10), 2, 16);
  const total = s * s * s;
  const raw = voxelObj ? voxelObj.cells : null;
  let bytes;
  if (raw instanceof Uint8Array) {
    bytes = raw;
  } else if (Array.isArray(raw)) {
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw[i] & 255;
  } else if (typeof raw === 'string' && raw.length > 0) {
    bytes = decodeBase64(raw);
  } else {
    bytes = new Uint8Array(0);
  }

  const grid = new Uint8Array(total);
  if (bytes.length === Math.ceil(total / 2) && total > 8) {
    // Graceful nibble-packed fallback
    for (let i = 0; i < total; i++) {
      const b = bytes[i >> 1];
      grid[i] = (i & 1) === 0 ? (b >> 4) & 0x0f : b & 0x0f;
    }
  } else {
    const len = Math.min(total, bytes.length);
    for (let i = 0; i < len; i++) grid[i] = bytes[i];
  }
  return { s, grid };
}

/**
 * Lightweight isometric 2D thumbnail rasterizer for voxel assets (used when asset.thumb is absent).
 * Chrome 61 / offline-safe Canvas2D helper; zero dependency on Voxel Studio UI.
 */
export function renderVoxel2dThumb(voxelObj, size = 96) {
  if (typeof document === 'undefined' || !voxelObj) return null;
  const { s, grid } = decodeVoxelGrid(voxelObj);
  const pal = Array.isArray(voxelObj.pal || voxelObj.palette) ? (voxelObj.pal || voxelObj.palette) : ['#69dfef'];
  const px = Math.max(24, Math.min(512, Number(size) || 96));
  const c = document.createElement('canvas');
  c.width = px;
  c.height = px;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  const cy = Math.cos(0.65), sy = Math.sin(0.65);
  const cp = Math.cos(0.5), sp = Math.sin(0.5);
  const half = s * 0.5;
  const yPivot = s * 0.35;
  const sc = px / (s * 1.48);
  const cxPx = px * 0.5;
  const cyPx = px * 0.56;
  const isSolid = (x, y, z) => x >= 0 && x < s && y >= 0 && y < s && z >= 0 && z < s && grid[x + y * s + z * s * s] !== 0;
  const quads = [];

  for (let z = 0; z < s; z++) {
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const colIdx = grid[x + y * s + z * s * s];
        if (!colIdx) continue;
        const rgb = parseHexColorRgb(pal[colIdx - 1] || pal[0] || '#69dfef');
        for (let f = 0; f < 6; f++) {
          const face = VOXEL_DIRS[f];
          const [dx, dy, dz] = face.d;
          if (isSolid(x + dx, y + dy, z + dz)) continue;
          const nDotV = dx * sy * cp + dy * sp + dz * cy * cp;
          if (nDotV <= 0.01) continue;
          const pts = [];
          let depthSum = 0;
          for (let k = 0; k < 4; k++) {
            const wx = x + face.v[k][0] - half;
            const wy = y + face.v[k][1] - yPivot;
            const wz = z + face.v[k][2] - half;
            const rx = wx * cy - wz * sy;
            const rz0 = wx * sy + wz * cy;
            const ry = wy * cp - rz0 * sp;
            depthSum += wy * sp + rz0 * cp;
            pts.push([cxPx + rx * sc, cyPx - ry * sc]);
          }
          const sh = face.shade;
          const r = Math.min(255, Math.round(rgb[0] * 255 * sh));
          const g = Math.min(255, Math.round(rgb[1] * 255 * sh));
          const b = Math.min(255, Math.round(rgb[2] * 255 * sh));
          quads.push({ depth: depthSum * 0.25, pts: pts, fill: 'rgb(' + r + ',' + g + ',' + b + ')' });
        }
      }
    }
  }
  quads.sort((a, b) => a.depth - b.depth);
  for (let i = 0; i < quads.length; i++) {
    const q = quads[i];
    ctx.beginPath();
    ctx.moveTo(q.pts[0][0], q.pts[0][1]);
    ctx.lineTo(q.pts[1][0], q.pts[1][1]);
    ctx.lineTo(q.pts[2][0], q.pts[2][1]);
    ctx.lineTo(q.pts[3][0], q.pts[3][1]);
    ctx.closePath();
    ctx.fillStyle = q.fill;
    ctx.fill();
  }
  return c;
}

/**
 * Pure-JS interior-face-culled voxel mesher.
 * Canonical schema: { v: 1, s: 10, pal: [<=16 hex], cells: '<b64 Uint8Array(s^3)>' }
 * Index order: x + y*s + z*s*s; 0 = empty, 1..16 = pal[c - 1].
 * Normalized to 1.6 / maxDim, centered on X/Z, minY = 0.
 */
export function meshVoxel(voxelObj) {
  const { s, grid } = decodeVoxelGrid(voxelObj);
  const pal = Array.isArray(voxelObj && (voxelObj.pal || voxelObj.palette))
    ? (voxelObj.pal || voxelObj.palette)
    : ['#69dfef'];
  const palLinear = pal.map((hex) => {
    const rgb = parseHexColorRgb(hex);
    return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
  });

  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  let minX = s, minY = s, minZ = s;
  let maxX = 0, maxY = 0, maxZ = 0;
  let occupied = 0;

  const at = (x, y, z) => {
    if (x < 0 || y < 0 || z < 0 || x >= s || y >= s || z >= s) return 0;
    return grid[x + y * s + z * s * s];
  };

  for (let z = 0; z < s; z++) {
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const c = grid[x + y * s + z * s * s];
        if (!c) continue;
        occupied++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x + 1 > maxX) maxX = x + 1;
        if (y + 1 > maxY) maxY = y + 1;
        if (z + 1 > maxZ) maxZ = z + 1;

        const rgb = palLinear[Math.min(palLinear.length - 1, Math.max(0, c - 1))] || [0.3, 0.8, 0.9];

        for (let fi = 0; fi < 6; fi++) {
          const face = VOXEL_DIRS[fi];
          if (at(x + face.d[0], y + face.d[1], z + face.d[2]) !== 0) continue;
          const base = positions.length / 3;
          const sh = face.shade;
          for (let vi = 0; vi < 4; vi++) {
            const corner = face.v[vi];
            positions.push(x + corner[0], y + corner[1], z + corner[2]);
            normals.push(face.n[0], face.n[1], face.n[2]);
            colors.push(rgb[0] * sh, rgb[1] * sh, rgb[2] * sh);
          }
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  if (!occupied || !positions.length) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint16Array(0),
    };
  }

  // Normalize to 1.6 / maxDim, X/Z centered, minY = 0
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1);
  const scale = 1.6 / maxDim;

  const posOut = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    posOut[i] = (positions[i] - cx) * scale;
    posOut[i + 1] = (positions[i + 1] - minY) * scale;
    posOut[i + 2] = (positions[i + 2] - cz) * scale;
  }

  const vertCount = posOut.length / 3;
  const idxOut = vertCount <= 65535 ? new Uint16Array(indices) : new Uint32Array(indices);

  return {
    positions: posOut,
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: idxOut,
  };
}

/**
 * Computes a complete content-digest cache key for a voxel object (visits all cells & palette entries).
 */
export function computeVoxelCacheKey(voxelObj) {
  if (!voxelObj || typeof voxelObj !== 'object') return '';
  const palArr = Array.isArray(voxelObj.pal || voxelObj.palette)
    ? (voxelObj.pal || voxelObj.palette)
    : [];
  const palSig = digestFullString(palArr.join(','));
  const rawCells = voxelObj.cells;
  let cellSig = '';
  if (typeof rawCells === 'string' && rawCells.length > 0) {
    cellSig = 's:' + digestFullString(rawCells);
  } else if (rawCells instanceof Uint8Array || Array.isArray(rawCells)) {
    cellSig = 'b:' + digestFullBytes(rawCells);
  }
  if (!cellSig) return '';
  return String(voxelObj.s || voxelObj.size || 10) + '|' + palSig + '|' + cellSig;
}

/**
 * Builds a cached Three.js vertex-colored BufferGeometry for a 10x10x10 voxel sculpture (1 draw call).
 */
export function buildVoxelGeometry(voxelObj) {
  const cacheKey = computeVoxelCacheKey(voxelObj);

  if (cacheKey) {
    const cached = lruGet(voxelGeoCache, cacheKey);
    if (cached) return cached;
  }

  const data = meshVoxel(voxelObj);
  const geo = new THREE.BufferGeometry();
  if (data.positions.length) {
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
  geo.userData.sharedToyGeo = true;

  if (cacheKey) {
    lruSetPinnedGeo(voxelGeoCache, cacheKey, geo, MAX_VOXEL_CACHE);
  } else {
    geo.userData._evictedFromCache = true;
  }
  return geo;
}

// ---------------------------------------------------------------------------
// Procedural Geometry Merger (1-2 draw calls per toy across all 42 KINDS)
// ---------------------------------------------------------------------------

const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scl = new THREE.Vector3();
const _col = new THREE.Color();

function createPartBuilder() {
  const parts = [];
  let currentBone = -1;
  let hasSkin = false;

  function setBone(idx) {
    currentBone = idx | 0;
    if (currentBone >= 0) hasSkin = true;
  }

  function add(geo, color, x, y, z, rx, ry, rz, sx, sy, sz) {
    const px = x || 0, py = y || 0, pz = z || 0;
    const arx = rx || 0, ary = ry || 0, arz = rz || 0;
    const asx = sx === undefined ? 1 : sx;
    const asy = sy === undefined ? 1 : sy;
    const asz = sz === undefined ? 1 : sz;
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    _pos.set(px, py, pz);
    _euler.set(arx, ary, arz, 'XYZ');
    _quat.setFromEuler(_euler);
    _scl.set(asx, asy, asz);
    _m4.compose(_pos, _quat, _scl);
    g.applyMatrix4(_m4);
    if (!g.attributes.normal) g.computeVertexNormals();

    _col.set(color || '#69dfef');
    const count = g.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = _col.r;
      cols[i * 3 + 1] = _col.g;
      cols[i * 3 + 2] = _col.b;
    }
    parts.push({
      pos: g.attributes.position.array,
      norm: g.attributes.normal.array,
      col: cols,
      count,
      bone: currentBone >= 0 ? currentBone : 0,
      geo: g,
    });
  }

  function box(w, h, d, color, x, y, z, rx, ry, rz) {
    add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }
  function ball(r, color, x, y, z, sx, sy, sz, segW, segH) {
    add(new THREE.SphereGeometry(r, segW || 12, segH || 9), color, x, y, z, 0, 0, 0, sx, sy, sz);
  }
  function cyl(rt, rb, h, segs, color, x, y, z, rx, ry, rz) {
    add(new THREE.CylinderGeometry(rt, rb, h, segs || 8), color, x, y, z, rx, ry, rz);
  }
  function cone(r, h, segs, color, x, y, z, rx, ry, rz) {
    add(new THREE.ConeGeometry(r, h, segs || 7), color, x, y, z, rx, ry, rz);
  }
  function oct(r, color, x, y, z, sx, sy, sz, rx, ry, rz) {
    add(new THREE.OctahedronGeometry(r), color, x, y, z, rx, ry, rz, sx, sy, sz);
  }
  function dodec(r, color, x, y, z, sx, sy, sz, rx, ry, rz) {
    add(new THREE.DodecahedronGeometry(r), color, x, y, z, rx, ry, rz, sx, sy, sz);
  }
  function torus(r, tube, color, x, y, z, rx, ry, rz) {
    add(new THREE.TorusGeometry(r, tube, 7, 14), color, x, y, z, rx, ry, rz);
  }
  function extrude(shape, opts, color, x, y, z, rx, ry, rz, sx, sy, sz) {
    add(new THREE.ExtrudeGeometry(shape, opts), color, x, y, z, rx, ry, rz, sx, sy, sz);
  }

  function build() {
    let totalVerts = 0;
    for (let i = 0; i < parts.length; i++) totalVerts += parts[i].count;
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const skinIdx = hasSkin ? new Uint16Array(totalVerts * 4) : null;
    const skinW = hasSkin ? new Float32Array(totalVerts * 4) : null;
    let offset = 0;
    let vOffset = 0;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      positions.set(p.pos, offset);
      normals.set(p.norm, offset);
      colors.set(p.col, offset);
      if (hasSkin) {
        const bi = p.bone;
        for (let k = 0; k < p.count; k++) {
          const sOff = (vOffset + k) * 4;
          skinIdx[sOff] = bi;
          skinW[sOff] = 1;
        }
      }
      offset += p.count * 3;
      vOffset += p.count;
      p.geo.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (hasSkin) {
      merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
      merged.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    merged.userData.sharedToyGeo = true;
    return merged;
  }

  return { setBone, add, box, ball, cyl, cone, oct, dodec, torus, extrude, build };
}

function tintHex(hex, factor) {
  _col.set(hex || '#69dfef');
  _col.multiplyScalar(factor);
  return '#' + _col.getHexString();
}

function getFruitTier(o) {
  if (Number.isFinite(o.mergeTier)) return clamp(Math.round(o.mergeTier), 1, MERGE_LADDER.length);
  if (Array.isArray(o.behaviors)) {
    for (let i = 0; i < o.behaviors.length; i++) {
      const b = o.behaviors[i];
      if (b && b.type === 'merge' && Number.isFinite(b.tier)) {
        return clamp(Math.round(b.tier), 1, MERGE_LADDER.length);
      }
    }
  }
  return 1;
}

function getKeyColor(o) {
  if (Array.isArray(o.behaviors)) {
    for (let i = 0; i < o.behaviors.length; i++) {
      const b = o.behaviors[i];
      if (b && (b.type === 'key' || b.type === 'door') && b.color && KEY_HEX[b.color]) {
        return KEY_HEX[b.color];
      }
    }
  }
  if (o.keyColor && KEY_HEX[o.keyColor]) return KEY_HEX[o.keyColor];
  return o.color || KEY_HEX[KEY_COLORS[0]];
}

export function getEffectiveToyColor(o) {
  if (!o) return '#69dfef';
  const c = o.color || '#69dfef';
  return (o.kind === 'key' || o.kind === 'door') ? getKeyColor(o) : c;
}

export function getToyExtraKey(o) {
  if (!o) return '';
  return o.kind === 'fruit' ? String(getFruitTier(o)) : '';
}

export function buildMergedToyGeometry(kind, color, extraKey) {
  const c = color || '#69dfef';
  const cacheKey = kind + '|' + c + '|' + (extraKey || '');
  const cached = lruGet(toyGeoCache, cacheKey);
  if (cached) return cached;

  const b = createPartBuilder();
  const dark = tintHex(c, 0.65);
  const light = tintHex(c, 1.25);

  if (kind === 'explorer') {
    // Bone 0: body (torso, coat, belt, backpack + bedroll, collar scarf, head, face, brimmed traveler hat)
    b.setBone(0);
    // Tunic / traveler coat
    b.cyl(0.24, 0.34, 0.56, 10, c, 0, 0.66, 0);
    // Warm leather belt + gold buckle
    b.cyl(0.295, 0.305, 0.09, 10, '#6d4c33', 0, 0.58, 0);
    b.box(0.11, 0.11, 0.06, '#ffd166', 0, 0.58, 0.29);
    // Coral-red knit scarf collar
    b.torus(0.22, 0.078, '#ff5a4f', 0, 0.94, 0, Math.PI / 2, 0, 0);
    // Expedition backpack + rolled golden bedroll on back (-Z)
    b.box(0.42, 0.44, 0.22, '#8c6239', 0, 0.72, -0.26);
    b.box(0.36, 0.12, 0.06, '#6e4a2a', 0, 0.84, -0.37);
    b.cyl(0.09, 0.09, 0.48, 8, '#ffd166', 0, 0.97, -0.26, 0, 0, Math.PI / 2);
    // Warm head & friendly face (+Z front)
    b.ball(0.28, '#ffe0bd', 0, 1.18, 0.02, 1.04, 0.96, 1.0, 14, 10);
    b.ball(0.042, '#222b38', -0.1, 1.2, 0.27, 1, 1.15, 0.7, 7, 6);
    b.ball(0.042, '#222b38', 0.1, 1.2, 0.27, 1, 1.15, 0.7, 7, 6);
    b.ball(0.045, '#ff9aa2', -0.18, 1.14, 0.23, 1.1, 0.7, 0.6, 6, 5);
    b.ball(0.045, '#ff9aa2', 0.18, 1.14, 0.23, 1.1, 0.7, 0.6, 6, 5);
    b.box(0.1, 0.025, 0.03, '#8b4f3a', 0, 1.09, 0.27);
    // Warm brimmed traveler hat + crimson ribbon band
    b.cyl(0.5, 0.54, 0.06, 14, '#d68942', 0, 1.38, 0.01);
    b.cyl(0.24, 0.31, 0.26, 12, '#e59a52', 0, 1.52, 0.0);
    b.cyl(0.295, 0.315, 0.075, 12, '#d9534f', 0, 1.44, 0.0);

    // Bone 1: legL (left trouser + sturdy boot, hip pivot at -0.15, 0.42, 0)
    b.setBone(1);
    b.cyl(0.085, 0.08, 0.26, 8, dark, -0.15, 0.27, 0);
    b.box(0.17, 0.16, 0.26, '#5b3f2b', -0.15, 0.08, 0.04);

    // Bone 2: legR (right trouser + sturdy boot, hip pivot at 0.15, 0.42, 0)
    b.setBone(2);
    b.cyl(0.085, 0.08, 0.26, 8, dark, 0.15, 0.27, 0);
    b.box(0.17, 0.16, 0.26, '#5b3f2b', 0.15, 0.08, 0.04);

    // Bone 3: armL (left sleeve + warm hand, shoulder pivot at -0.34, 0.88, 0)
    b.setBone(3);
    b.cyl(0.075, 0.07, 0.32, 8, c, -0.35, 0.72, 0, 0, 0, 0.12);
    b.ball(0.085, '#ffe0bd', -0.37, 0.54, 0.02, 1, 1, 1, 8, 6);

    // Bone 4: armR (right sleeve + warm hand, shoulder pivot at 0.34, 0.88, 0)
    b.setBone(4);
    b.cyl(0.075, 0.07, 0.32, 8, c, 0.35, 0.72, 0, 0, 0, -0.12);
    b.ball(0.085, '#ffe0bd', 0.37, 0.54, 0.02, 1, 1, 1, 8, 6);

    // Bone 5: scarf (fluttering coral-red scarf tail, pivot at 0.16, 0.94, -0.16)
    b.setBone(5);
    b.box(0.15, 0.06, 0.34, '#ff5a4f', 0.17, 0.89, -0.32, -0.28, 0.15, 0);
    b.box(0.13, 0.05, 0.17, '#ff7763', 0.19, 0.83, -0.53, -0.35, 0.22, 0);
  } else if (kind === 'hero') {
    b.box(0.53, 0.56, 0.42, c, 0, 0.63, 0);
    b.box(0.83, 0.58, 0.57, c, 0, 1.19, 0);
    b.box(0.64, 0.29, 0.06, '#153649', 0, 1.23, 0.302);
    b.box(0.1, 0.14, 0.04, '#d8ffff', -0.18, 1.24, 0.335);
    b.box(0.1, 0.14, 0.04, '#d8ffff', 0.18, 1.24, 0.335);
    b.ball(0.12, c, -0.4, 0.7, 0);
    b.ball(0.12, c, 0.4, 0.7, 0);
    b.box(0.18, 0.24, 0.28, '#264650', -0.17, 0.19, 0.03);
    b.box(0.18, 0.24, 0.28, '#264650', 0.17, 0.19, 0.03);
    b.cyl(0.025, 0.025, 0.2, 6, c, 0, 1.58, 0);
    b.ball(0.07, '#d9ffff', 0, 1.71, 0);
  } else if (kind === 'npc') {
    b.box(0.52, 0.54, 0.42, c, 0, 0.61, 0);
    b.box(0.58, 0.12, 0.48, '#ff7f6e', 0, 0.9, 0); // cozy scarf
    b.box(0.8, 0.55, 0.54, c, 0, 1.19, 0);
    b.box(0.6, 0.26, 0.06, '#232e44', 0, 1.22, 0.29);
    b.ball(0.06, '#fff4c2', -0.16, 1.23, 0.325);
    b.ball(0.06, '#fff4c2', 0.16, 1.23, 0.325);
    b.ball(0.11, c, -0.39, 0.68, 0);
    b.ball(0.11, c, 0.39, 0.68, 0);
    b.box(0.17, 0.22, 0.26, '#3b4a5e', -0.16, 0.18, 0.02);
    b.box(0.17, 0.22, 0.26, '#3b4a5e', 0.16, 0.18, 0.02);
    b.ball(0.1, light, -0.34, 1.48, 0);
    b.ball(0.1, light, 0.34, 1.48, 0);
  } else if (kind === 'tree') {
    b.cyl(0.13, 0.2, 1.0, 7, '#8c7258', 0, 0.5, 0);
    b.cone(0.98, 1.55, 7, c, 0, 1.25, 0);
    b.cone(0.78, 1.4, 7, c, 0, 1.9, 0);
    b.cone(0.55, 1.2, 7, '#62c99e', 0, 2.45, 0);
  } else if (kind === 'crystal') {
    b.oct(0.43, c, 0, 0.8, 0, 0.73, 1.35, 0.73);
    b.oct(0.2, light, -0.24, 0.42, 0.12, 0.65, 1.15, 0.65, 0.2, 0.4, 0.25);
  } else if (kind === 'slime') {
    b.ball(0.58, c, 0, 0.46, 0, 1, 0.78, 1, 14, 10);
    b.ball(0.075, '#252844', -0.2, 0.56, 0.47);
    b.ball(0.075, '#252844', 0.2, 0.56, 0.47);
    b.ball(0.13, dark, -0.35, 0.13, 0.23);
    b.ball(0.13, dark, 0.35, 0.13, 0.23);
  } else if (kind === 'rock') {
    b.dodec(0.66, c, 0, 0.38, 0, 1.0, 0.75, 0.82, 0.2, 0.4, 0.1);
    b.dodec(0.32, dark, 0.48, 0.2, 0.25, 0.95, 0.7, 0.9, 0.5, 0.1, 0.3);
    b.dodec(0.24, light, -0.45, 0.16, -0.22, 1.0, 0.65, 0.85, 0.1, 0.8, 0.2);
  } else if (kind === 'crate') {
    b.box(0.9, 0.85, 0.9, c, 0, 0.425, 0);
    b.box(0.12, 0.95, 0.98, '#875b3a', -0.34, 0.44, 0);
    b.box(0.12, 0.95, 0.98, '#875b3a', 0.34, 0.44, 0);
    b.box(0.97, 0.1, 0.96, '#ba874c', 0, 0.1, 0);
    b.box(0.97, 0.1, 0.96, '#ba874c', 0, 0.73, 0);
  } else if (kind === 'portal') {
    const arch = new THREE.Shape();
    arch.moveTo(-0.85, 0);
    arch.lineTo(-0.85, 1.35);
    arch.absarc(0, 1.35, 0.85, Math.PI, 0, true);
    arch.lineTo(0.85, 0);
    arch.lineTo(0.59, 0);
    arch.lineTo(0.59, 1.35);
    arch.absarc(0, 1.35, 0.59, 0, Math.PI, false);
    arch.lineTo(-0.59, 0);
    b.extrude(arch, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, steps: 1 }, c, 0, 0, -0.15);
    b.box(2.0, 0.15, 0.8, '#62698f', 0, 0.08, 0);
  } else if (kind === 'car') {
    b.box(0.82, 0.28, 1.34, c, 0, 0.37, 0);
    b.box(0.65, 0.3, 0.65, c, 0, 0.62, -0.1);
    b.box(0.58, 0.24, 0.05, '#b8e8f4', 0, 0.64, 0.245);
    b.box(0.82, 0.07, 0.18, dark, 0, 0.68, -0.58); // spoiler
    const wx = [-0.45, 0.45];
    const wz = [-0.42, 0.42];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        b.cyl(0.21, 0.21, 0.16, 10, '#19242a', wx[i], 0.23, wz[j], 0, 0, Math.PI / 2);
      }
    }
    b.box(0.17, 0.1, 0.05, '#fff6c8', -0.23, 0.38, 0.67);
    b.box(0.17, 0.1, 0.05, '#fff6c8', 0.23, 0.38, 0.67);
  } else if (kind === 'ship') {
    b.cone(0.4, 1.4, 5, c, 0, 0.4, 0, -Math.PI / 2, 0, 0);
    b.box(1.45, 0.11, 0.45, c, 0, 0.32, 0.18);
    b.cyl(0.11, 0.13, 0.5, 7, dark, -0.68, 0.32, 0.22, Math.PI / 2, 0, 0);
    b.cyl(0.11, 0.13, 0.5, 7, dark, 0.68, 0.32, 0.22, Math.PI / 2, 0, 0);
    b.ball(0.21, '#c4f3ff', 0, 0.55, -0.1, 0.9, 0.8, 1.3);
    b.cyl(0.16, 0.12, 0.2, 8, '#ffbe66', 0, 0.38, 0.72, Math.PI / 2, 0, 0);
  } else if (kind === 'flower') {
    b.cyl(0.025, 0.035, 0.5, 5, '#71b886', 0, 0.25, 0);
    b.box(0.2, 0.04, 0.1, '#5aa975', 0.11, 0.22, 0, 0, 0, 0.3);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      b.ball(0.13, c, Math.cos(a) * 0.15, 0.53, Math.sin(a) * 0.15, 1, 0.5, 1, 8, 6);
    }
    b.ball(0.09, '#fff3ac', 0, 0.56, 0, 1, 0.8, 1, 8, 6);
  } else if (kind === 'sparkles') {
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4;
      b.oct(0.08, i % 2 === 0 ? c : '#fff6cc', Math.cos(a) * 0.58, 0.28 + i * 0.17, Math.sin(a) * 0.58, 1, 1.3, 1, 0, a, a);
    }
  } else if (kind === 'button') {
    b.box(1.5, 0.25, 0.75, c, 0, 0.2, 0);
    b.box(1.62, 0.12, 0.88, '#263847', 0, 0.06, 0);
    b.cone(0.18, 0.4, 3, '#164655', 0, 0.38, 0, 0, 0, -Math.PI / 2);
  } else if (kind === 'coin') {
    b.cyl(0.42, 0.42, 0.11, 14, c, 0, 0.58, 0, Math.PI / 2, 0, 0);
    b.cyl(0.3, 0.3, 0.14, 12, light, 0, 0.58, 0, Math.PI / 2, 0, 0);
    b.box(0.11, 0.26, 0.16, dark, 0, 0.58, 0);
  } else if (kind === 'heart') {
    const hs = new THREE.Shape();
    hs.moveTo(0, -0.35);
    hs.bezierCurveTo(0.45, -0.05, 0.55, 0.38, 0.26, 0.46);
    hs.bezierCurveTo(0.1, 0.5, 0.0, 0.34, 0, 0.26);
    hs.bezierCurveTo(0, 0.34, -0.1, 0.5, -0.26, 0.46);
    hs.bezierCurveTo(-0.55, 0.38, -0.45, -0.05, 0, -0.35);
    b.extrude(hs, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2, steps: 1 }, c, 0, 0.65, -0.09);
  } else if (kind === 'key') {
    b.torus(0.24, 0.075, c, -0.34, 0.62, 0);
    b.cyl(0.055, 0.055, 0.72, 8, c, 0.16, 0.62, 0, 0, 0, Math.PI / 2);
    b.box(0.11, 0.22, 0.08, light, 0.34, 0.49, 0);
    b.box(0.1, 0.16, 0.08, light, 0.48, 0.52, 0);
  } else if (kind === 'door') {
    b.box(1.16, 1.85, 0.26, '#50423c', 0, 0.925, 0); // frame
    b.box(0.92, 1.66, 0.3, c, 0, 0.85, 0); // door leaf
    b.box(0.84, 0.1, 0.34, '#363b47', 0, 1.38, 0); // iron band
    b.box(0.84, 0.1, 0.34, '#363b47', 0, 0.44, 0);
    b.ball(0.09, '#ffd766', 0.28, 0.86, 0.17); // knob
    b.ball(0.09, '#ffd766', 0.28, 0.86, -0.17);
  } else if (kind === 'chest') {
    b.box(0.96, 0.5, 0.68, c, 0, 0.25, 0);
    b.cyl(0.34, 0.34, 0.96, 10, dark, 0, 0.52, 0, 0, 0, Math.PI / 2);
    b.box(1.0, 0.08, 0.72, '#ffd15c', 0, 0.5, 0); // gold trim
    b.box(0.18, 0.22, 0.1, '#ffe27a', 0, 0.48, 0.36); // lock clasp
  } else if (kind === 'spring') {
    b.cyl(0.46, 0.5, 0.12, 12, '#3a4957', 0, 0.06, 0);
    b.torus(0.28, 0.055, '#b8d0dc', 0, 0.22, 0, Math.PI / 2, 0, 0);
    b.torus(0.28, 0.055, '#d5e7f0', 0, 0.38, 0, Math.PI / 2, 0, 0);
    b.cyl(0.48, 0.44, 0.16, 12, c, 0, 0.52, 0);
    b.cyl(0.3, 0.3, 0.05, 10, '#fff394', 0, 0.61, 0);
  } else if (kind === 'spike') {
    b.box(0.92, 0.1, 0.92, '#333b48', 0, 0.05, 0);
    b.cone(0.18, 0.78, 6, c, 0, 0.46, 0);
    const sx = [-0.26, 0.26];
    const sz = [-0.26, 0.26];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        b.cone(0.13, 0.55, 6, light, sx[i], 0.34, sz[j]);
      }
    }
  } else if (kind === 'lever') {
    b.box(0.64, 0.22, 0.48, '#4a5a68', 0, 0.11, 0);
    b.cyl(0.055, 0.065, 0.74, 8, '#c5d7e0', -0.14, 0.52, 0, 0, 0, 0.38);
    b.ball(0.14, c, -0.28, 0.86, 0);
  } else if (kind === 'checkpoint') {
    b.cyl(0.32, 0.38, 0.14, 10, '#5a6a78', 0, 0.07, 0);
    b.cyl(0.055, 0.065, 1.85, 8, '#dce8ee', 0, 1.0, 0);
    b.ball(0.11, '#ffe37a', 0, 1.96, 0);
    b.box(0.75, 0.44, 0.06, c, 0.38, 1.62, 0);
    b.box(0.3, 0.16, 0.08, light, 0.38, 1.62, 0);
  } else if (kind === 'sign') {
    b.cyl(0.08, 0.1, 1.2, 7, '#755336', 0, 0.6, 0);
    b.box(1.05, 0.62, 0.1, c, 0, 1.12, 0.04);
    b.box(0.74, 0.07, 0.12, '#fff5de', 0, 1.22, 0.05);
    b.box(0.56, 0.07, 0.12, '#fff5de', -0.08, 1.04, 0.05);
  } else if (kind === 'torch') {
    b.cyl(0.07, 0.055, 1.05, 7, '#7c5534', 0, 0.52, 0);
    b.cyl(0.18, 0.11, 0.22, 8, '#3d4652', 0, 1.08, 0);
    b.oct(0.2, c, 0, 1.32, 0, 0.85, 1.45, 0.85);
    b.oct(0.11, '#fff8ba', 0, 1.36, 0, 0.7, 1.25, 0.7);
  } else if (kind === 'bush') {
    b.ball(0.5, c, 0, 0.4, 0, 1.1, 0.85, 1.05, 10, 8);
    b.ball(0.38, dark, -0.36, 0.32, 0.16, 1, 0.85, 1, 9, 7);
    b.ball(0.36, light, 0.36, 0.34, -0.12, 1, 0.9, 1, 9, 7);
    b.ball(0.32, c, 0.06, 0.58, -0.1, 1, 0.8, 1, 9, 7);
    b.ball(0.07, '#ff778e', -0.22, 0.56, 0.34, 1, 1, 1, 6, 5);
    b.ball(0.07, '#ff778e', 0.26, 0.48, 0.28, 1, 1, 1, 6, 5);
  } else if (kind === 'bat') {
    b.ball(0.3, c, 0, 0.92, 0, 1, 0.95, 0.9, 10, 8);
    b.cone(0.09, 0.22, 5, dark, -0.14, 1.22, 0, 0, 0, 0.2);
    b.cone(0.09, 0.22, 5, dark, 0.14, 1.22, 0, 0, 0, -0.2);
    b.ball(0.055, '#ffe86e', -0.11, 0.98, 0.24, 1, 1, 1, 6, 5);
    b.ball(0.055, '#ffe86e', 0.11, 0.98, 0.24, 1, 1, 1, 6, 5);
    b.box(0.58, 0.28, 0.05, dark, -0.5, 0.98, -0.02, 0.15, 0.15, 0.25);
    b.box(0.58, 0.28, 0.05, dark, 0.5, 0.98, -0.02, 0.15, -0.15, -0.25);
  } else if (kind === 'ghost') {
    b.ball(0.45, c, 0, 0.96, 0, 1, 1.05, 1, 12, 9);
    b.cyl(0.45, 0.52, 0.65, 12, c, 0, 0.64, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      b.ball(0.14, c, Math.cos(a) * 0.36, 0.3, Math.sin(a) * 0.36, 1, 1.1, 1, 7, 5);
    }
    b.ball(0.08, '#1a2033', -0.16, 1.0, 0.39, 1, 1.25, 0.6, 7, 6);
    b.ball(0.08, '#1a2033', 0.16, 1.0, 0.39, 1, 1.25, 0.6, 7, 6);
    b.ball(0.06, '#ff9fb8', -0.28, 0.88, 0.36, 1, 0.6, 0.5, 6, 5);
    b.ball(0.06, '#ff9fb8', 0.28, 0.88, 0.36, 1, 0.6, 0.5, 6, 5);
  } else if (kind === 'turret') {
    b.cyl(0.42, 0.54, 0.45, 8, '#3c4c5c', 0, 0.225, 0);
    b.box(0.68, 0.46, 0.68, c, 0, 0.66, 0);
    b.cyl(0.12, 0.14, 0.72, 10, '#263442', 0, 0.68, 0.54, Math.PI / 2, 0, 0);
    b.cyl(0.15, 0.15, 0.1, 10, '#ff7d66', 0, 0.68, 0.88, Math.PI / 2, 0, 0);
    b.ball(0.16, light, 0, 0.96, 0, 1, 0.7, 1, 9, 7);
  } else if (kind === 'boss') {
    b.box(1.15, 1.0, 0.85, c, 0, 1.05, 0); // torso
    b.box(0.42, 0.42, 0.42, dark, -0.78, 1.32, 0); // left pauldron
    b.box(0.42, 0.42, 0.42, dark, 0.78, 1.32, 0); // right pauldron
    b.box(0.32, 0.54, 0.42, '#2d3748', -0.32, 0.27, 0);
    b.box(0.32, 0.54, 0.42, '#2d3748', 0.32, 0.27, 0);
    b.box(0.86, 0.68, 0.7, c, 0, 1.88, 0.04); // head
    b.box(0.68, 0.22, 0.08, '#1b1d30', 0, 1.9, 0.4); // visor
    b.box(0.16, 0.11, 0.06, '#ff4d6d', -0.18, 1.9, 0.44);
    b.box(0.16, 0.11, 0.06, '#ff4d6d', 0.18, 1.9, 0.44);
    b.cone(0.13, 0.42, 5, '#ffd452', -0.28, 2.4, 0, 0, 0, 0.25); // horns/crown
    b.cone(0.13, 0.42, 5, '#ffd452', 0.28, 2.4, 0, 0, 0, -0.25);
    b.oct(0.22, '#64f4ff', 0, 1.08, 0.46, 0.9, 1.2, 0.6); // core gem
  } else if (kind === 'fruit') {
    const tier = clamp(Number(extraKey) || 1, 1, MERGE_LADDER.length);
    const fc = FRUIT_COLORS[tier - 1] || c;
    const rad = 0.28 + tier * 0.055;
    b.ball(rad, fc, 0, rad + 0.02, 0, 1.02, tier === 9 ? 1.22 : 0.96, 1.02, 14, 10);
    if (tier === 9) {
      // Pineapple leafy crown
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        b.cone(0.12, 0.45, 5, '#4ac47b', Math.cos(a) * 0.14, rad * 2.18, Math.sin(a) * 0.14, Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      }
    } else {
      b.cyl(0.03, 0.035, 0.2, 6, '#7a5233', 0, rad * 2 + 0.06, 0, 0, 0, 0.15);
      b.box(0.22, 0.04, 0.12, '#5ad17c', 0.12, rad * 2 + 0.08, 0, 0.2, 0, 0.3);
    }
  } else if (kind === 'house') {
    b.box(1.9, 1.35, 1.7, '#f2e8d5', 0, 0.675, 0); // walls
    b.box(2.02, 0.18, 1.82, '#7d8a96', 0, 0.09, 0); // foundation
    b.cone(1.62, 1.05, 4, c, 0, 1.84, 0, 0, Math.PI / 4, 0); // pitched roof
    b.box(0.28, 0.56, 0.28, '#965a4a', 0.52, 1.98, -0.35); // chimney
    b.box(0.46, 0.78, 0.1, '#7c5338', 0, 0.42, 0.84); // door
    b.box(0.36, 0.36, 0.09, '#ffdf85', -0.56, 0.82, 0.84); // glowing window
    b.box(0.36, 0.36, 0.09, '#ffdf85', 0.56, 0.82, 0.84);
  } else if (kind === 'platform') {
    b.box(1.8, 0.28, 1.2, c, 0, 0.24, 0);
    b.box(1.65, 0.1, 1.06, light, 0, 0.07, 0);
    b.box(0.18, 0.32, 0.18, dark, -0.78, 0.24, -0.48);
    b.box(0.18, 0.32, 0.18, dark, 0.78, 0.24, -0.48);
    b.box(0.18, 0.32, 0.18, dark, -0.78, 0.24, 0.48);
    b.box(0.18, 0.32, 0.18, dark, 0.78, 0.24, 0.48);
  } else if (kind === 'ball') {
    b.ball(0.48, c, 0, 0.48, 0, 1, 1, 1, 14, 10);
    b.torus(0.47, 0.055, '#fff8e6', 0, 0.48, 0, Math.PI / 2, 0, 0);
  } else if (kind === 'star') {
    const st = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 0.52 : 0.23;
      const a = (i * Math.PI) / 5 + Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) st.moveTo(x, y);
      else st.lineTo(x, y);
    }
    st.closePath();
    b.extrude(st, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 1, steps: 1 }, c, 0, 0.72, -0.08);
  } else if (kind === 'voxel') {
    // Fallback miniature voxel cube stack when no voxel assetId is linked yet
    b.box(0.5, 0.5, 0.5, c, -0.22, 0.25, 0);
    b.box(0.5, 0.5, 0.5, light, 0.28, 0.25, 0.12);
    b.box(0.5, 0.5, 0.5, '#ffe07d', 0.02, 0.75, 0.04);
  } else if (kind === 'puppy') {
    b.box(0.52, 0.38, 0.72, c, 0, 0.42, 0); // body
    b.box(0.46, 0.42, 0.44, c, 0, 0.78, 0.36); // head
    b.box(0.24, 0.18, 0.2, light, 0, 0.7, 0.6); // snout
    b.ball(0.06, '#232836', 0, 0.75, 0.71, 1, 0.8, 0.8, 6, 5); // nose
    b.ball(0.055, '#1d2230', -0.14, 0.84, 0.57, 1, 1, 1, 6, 5);
    b.ball(0.055, '#1d2230', 0.14, 0.84, 0.57, 1, 1, 1, 6, 5);
    b.box(0.12, 0.32, 0.22, dark, -0.28, 0.74, 0.34, 0, 0, 0.18); // floppy ears
    b.box(0.12, 0.32, 0.22, dark, 0.28, 0.74, 0.34, 0, 0, -0.18);
    b.box(0.12, 0.28, 0.12, dark, -0.17, 0.14, 0.22);
    b.box(0.12, 0.28, 0.12, dark, 0.17, 0.14, 0.22);
    b.box(0.12, 0.28, 0.12, dark, -0.17, 0.14, -0.22);
    b.box(0.12, 0.28, 0.12, dark, 0.17, 0.14, -0.22);
    b.cyl(0.05, 0.06, 0.32, 6, light, 0, 0.64, -0.42, -0.65, 0, 0); // wagging tail
  } else if (kind === 'knight') {
    b.box(0.56, 0.58, 0.42, c, 0, 0.62, 0); // cuirass
    b.box(0.62, 0.12, 0.46, '#ffd257', 0, 0.44, 0); // belt
    b.box(0.54, 0.52, 0.52, '#cfdce6', 0, 1.18, 0); // helm
    b.box(0.46, 0.14, 0.08, '#1e2736', 0, 1.18, 0.27); // visor slit
    b.box(0.12, 0.34, 0.48, '#ff596c', 0, 1.54, -0.04); // plume crest
    b.box(0.18, 0.26, 0.24, '#4c5b6e', -0.17, 0.19, 0);
    b.box(0.18, 0.26, 0.24, '#4c5b6e', 0.17, 0.19, 0);
    b.box(0.14, 0.42, 0.14, '#b8cad6', -0.38, 0.68, 0);
    b.box(0.14, 0.42, 0.14, '#b8cad6', 0.38, 0.68, 0);
  } else if (kind === 'barrel') {
    b.cyl(0.42, 0.48, 0.48, 10, c, 0, 0.24, 0);
    b.cyl(0.48, 0.42, 0.48, 10, c, 0, 0.72, 0);
    b.cyl(0.47, 0.47, 0.09, 10, '#36414f', 0, 0.24, 0);
    b.cyl(0.47, 0.47, 0.09, 10, '#36414f', 0, 0.72, 0);
    b.cyl(0.36, 0.36, 0.04, 10, dark, 0, 0.96, 0);
  } else if (kind === 'sword') {
    b.cyl(0.055, 0.06, 0.32, 7, '#755033', 0, 0.24, 0); // grip
    b.ball(0.09, '#ffd252', 0, 0.08, 0); // pommel
    b.box(0.56, 0.11, 0.14, '#ffd252', 0, 0.44, 0); // crossguard
    b.box(0.17, 0.95, 0.06, c, 0, 0.97, 0); // blade
    b.cone(0.12, 0.26, 4, light, 0, 1.56, 0, 0, Math.PI / 4, 0); // tip
  } else if (kind === 'shield') {
    const sh = new THREE.Shape();
    sh.moveTo(-0.42, 0.48);
    sh.lineTo(0.42, 0.48);
    sh.lineTo(0.42, 0.02);
    sh.quadraticCurveTo(0.38, -0.34, 0, -0.52);
    sh.quadraticCurveTo(-0.38, -0.34, -0.42, 0.02);
    sh.closePath();
    b.extrude(sh, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1, steps: 1 }, c, 0, 0.74, -0.06);
    b.box(0.14, 0.66, 0.22, '#ffd75e', 0, 0.76, 0);
    b.box(0.58, 0.14, 0.22, '#ffd75e', 0, 0.88, 0);
  } else if (kind === 'creature') {
    b.ball(0.46, c, 0, 0.48, 0, 1.05, 0.95, 1.0, 12, 9);
    b.ball(0.32, c, 0, 1.02, 0.02, 1.08, 0.96, 1.0, 11, 8);
    b.ball(0.14, light, -0.24, 1.32, 0, 0.85, 1.25, 0.8, 8, 6);
    b.ball(0.14, light, 0.24, 1.32, 0, 0.85, 1.25, 0.8, 8, 6);
    b.ball(0.055, '#182433', -0.12, 1.05, 0.31, 1, 1.1, 0.7, 6, 5);
    b.ball(0.055, '#182433', 0.12, 1.05, 0.31, 1, 1.1, 0.7, 6, 5);
  } else {
    // Unknown fallback
    b.box(0.75, 0.75, 0.75, c, 0, 0.375, 0);
  }

  const geo = b.build();
  lruSetToyGeo(cacheKey, geo);
  return geo;
}

// ---------------------------------------------------------------------------
// Custom GLB / GLTF / OBJ Model Loading & Export
// ---------------------------------------------------------------------------

function detectModelFormat(asset, bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return 'glb';
  if (asset.format === 'clai' || /\.clai(?:\.json)?$/i.test(asset.name || '')) return 'clai';
  if (asset.format === 'obj' || /model\/obj/i.test(asset.src) || /\.obj$/i.test(asset.name || '')) return 'obj';
  if (asset.format === 'gltf' || /model\/gltf\+json/i.test(asset.src) || /\.gltf$/i.test(asset.name || '')) return 'gltf';
  for (let i = 0; i < Math.min(bytes.length, 64); i++) {
    const ch = bytes[i];
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) continue;
    return ch === 0x7b ? 'gltf' : 'obj';
  }
  return 'glb';
}

function validateGltfJsonUris(json) {
  if (!json || typeof json !== 'object') {
    throw new Error('Invalid glTF JSON payload');
  }
  if (json.format === 'clai') {
    throw new Error('Raw .clai JSON payload cannot be parsed directly as glTF');
  }
  if (!json.asset || typeof json.asset.version !== 'string') {
    throw new Error('Missing glTF asset version header');
  }
  if (Array.isArray(json.buffers)) {
    for (let i = 0; i < json.buffers.length; i++) {
      const b = json.buffers[i];
      if (b && b.uri !== undefined && !isSafeDataUri(b.uri)) {
        throw new Error('Rejected external or relative glTF buffer URI');
      }
    }
  }
  if (Array.isArray(json.images)) {
    for (let i = 0; i < json.images.length; i++) {
      const im = json.images[i];
      if (im && im.uri !== undefined && !isSafeDataUri(im.uri)) {
        throw new Error('Rejected external or relative glTF image URI');
      }
    }
  }
}

function buildGlbArrayBuffer(jsonObj, binParts, totalBinLen) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jLen = jsonBytes.byteLength + jPad;
  const hasBin = totalBinLen > 0;
  const total = 12 + 8 + jLen + (hasBin ? 8 + totalBinLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20;
  if (hasBin) {
    const binStart = 20 + jLen;
    dv.setUint32(binStart, totalBinLen, true);
    dv.setUint32(binStart + 4, 0x004e4942, true);
    let cur = binStart + 8;
    for (let i = 0; i < binParts.length; i++) {
      out.set(binParts[i], cur);
      cur += binParts[i].byteLength;
    }
  }
  return out.buffer;
}

/**
 * Validates GLB/glTF JSON buffer & image URIs (rejecting external/relative URIs) and decodes
 * embedded data: buffers locally into an in-memory GLB ArrayBuffer so GLTFLoader never calls network loaders.
 */
export function inspectAndPrepareGltf(bytes, format) {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Empty glTF/GLB payload');
  }
  let json = null;
  let binChunk = null;

  if (format === 'glb') {
    if (bytes.byteLength < 20) throw new Error('Truncated GLB header');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = dv.getUint32(0, true);
    const version = dv.getUint32(4, true);
    const totalLen = dv.getUint32(8, true);
    if (magic !== 0x46546c67 || version !== 2) throw new Error('Unsupported GLB header');
    if (totalLen > bytes.byteLength) throw new Error('Truncated GLB container');
    const chunk0Len = dv.getUint32(12, true);
    const chunk0Type = dv.getUint32(16, true);
    if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > bytes.byteLength) {
      throw new Error('Invalid GLB JSON chunk');
    }
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + chunk0Len)));
    const binHeader = 20 + chunk0Len;
    if (binHeader + 8 <= bytes.byteLength) {
      const chunk1Len = dv.getUint32(binHeader, true);
      const chunk1Type = dv.getUint32(binHeader + 4, true);
      if (chunk1Type === 0x004e4942 && binHeader + 8 + chunk1Len <= bytes.byteLength) {
        binChunk = bytes.subarray(binHeader + 8, binHeader + 8 + chunk1Len);
      }
    }
  } else {
    json = JSON.parse(new TextDecoder().decode(bytes));
  }

  validateGltfJsonUris(json);

  const buffers = Array.isArray(json.buffers) ? json.buffers : [];
  let hasEmbeddedDataBuf = false;
  for (let i = 0; i < buffers.length; i++) {
    if (buffers[i] && typeof buffers[i].uri === 'string') {
      hasEmbeddedDataBuf = true;
      break;
    }
  }

  if (hasEmbeddedDataBuf) {
    const binParts = [];
    const offsets = [];
    let totalBin = 0;
    for (let i = 0; i < buffers.length; i++) {
      const b = buffers[i];
      let rawBuf = null;
      if (b && typeof b.uri === 'string') {
        rawBuf = decodeDataUrlBytes(b.uri);
      } else if (i === 0 && binChunk) {
        rawBuf = binChunk;
      } else {
        throw new Error('Missing embedded glTF buffer bytes');
      }
      offsets.push(totalBin);
      binParts.push(rawBuf);
      totalBin += rawBuf.byteLength;
      const pad = (4 - (rawBuf.byteLength % 4)) % 4;
      if (pad) {
        binParts.push(new Uint8Array(pad));
        totalBin += pad;
      }
    }
    const nextJson = Object.assign({}, json);
    if (Array.isArray(json.bufferViews)) {
      nextJson.bufferViews = json.bufferViews.map((bv) => {
        if (!bv || typeof bv !== 'object') return bv;
        const idx = typeof bv.buffer === 'number' ? bv.buffer : 0;
        const baseOff = offsets[idx] || 0;
        return Object.assign({}, bv, {
          buffer: 0,
          byteOffset: (Number(bv.byteOffset) || 0) + baseOff,
        });
      });
    }
    nextJson.buffers = [{ byteLength: totalBin }];
    return buildGlbArrayBuffer(nextJson, binParts, totalBin);
  }

  if (format === 'glb') {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return JSON.stringify(json);
}

// Defensive offline plugin on gltfLoader: decode any remaining data: buffers locally and block external URIs.
gltfLoader.register((parser) => {
  if (parser && parser.fileLoader) {
    parser.fileLoader.load = function (url, onLoad, _onProgress, onError) {
      if (!isSafeDataUri(url)) {
        if (typeof onError === 'function') onError(new Error('Rejected external or relative glTF buffer URI'));
        return;
      }
      try {
        const decoded = decodeDataUrlBytes(url);
        const ab = decoded.buffer.slice(decoded.byteOffset, decoded.byteOffset + decoded.byteLength);
        Promise.resolve().then(() => {
          if (typeof onLoad === 'function') onLoad(ab);
        });
      } catch (err) {
        if (typeof onError === 'function') onError(err);
      }
    };
  }
  if (parser && parser.textureLoader) {
    const safeTexLoader = new THREE.TextureLoader(parser.options && parser.options.manager);
    const origLoad = safeTexLoader.load.bind(safeTexLoader);
    safeTexLoader.load = function (url, onLoad, onProgress, onError) {
      const s = typeof url === 'string' ? url.trim() : '';
      if (!isSafeDataUri(s) && !/^blob:/i.test(s)) {
        if (typeof onError === 'function') onError(new Error('Rejected external or relative glTF image URI'));
        return null;
      }
      return origLoad(s, onLoad, onProgress, onError);
    };
    parser.textureLoader = safeTexLoader;
  }
  return { name: 'SC_OFFLINE_SAFE_LOADER' };
});

function markCachedTextures(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((n) => {
    const mats = n.material ? (Array.isArray(n.material) ? n.material : [n.material]) : [];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      for (let k = 0; k < MODEL_TEX_KEYS.length; k++) {
        if (m[MODEL_TEX_KEYS[k]]) m[MODEL_TEX_KEYS[k]].userData.cachedModelTexture = true;
      }
    }
  });
}

/**
 * Disposes an Object3D subtree cleanly, including owned SkinnedMesh skeletons, geometries, materials,
 * and (when includeCached === true, e.g. on modelCache eviction) cached model textures.
 */
export function disposeObjectGroup(root, includeCached) {
  if (!root || typeof root.traverse !== 'function') return;
  const skeletons = new Set();
  const instancedMeshes = new Set();
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((n) => {
    n.userData.disposed = true;
    if (n.userData.mixer && typeof n.userData.mixer.stopAllAction === 'function') {
      n.userData.mixer.stopAllAction();
    }
    if (n.isInstancedMesh && typeof n.dispose === 'function') {
      instancedMeshes.add(n);
    }
    if (n.isSkinnedMesh && n.skeleton && typeof n.skeleton.dispose === 'function') {
      skeletons.add(n.skeleton);
    }
    if (n.userData && n.userData._retainedToyGeo) {
      const retainedGeo = n.userData._retainedToyGeoRef || n.geometry;
      n.userData._retainedToyGeo = false;
      n.userData._retainedToyGeoRef = null;
      if (retainedGeo) releaseToyGeometry(retainedGeo);
    }
    if (n.geometry && (includeCached || !n.geometry.userData || !n.geometry.userData.sharedToyGeo)) {
      geometries.add(n.geometry);
    }
    if (n.material) {
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m) continue;
        if (includeCached || !m.userData || !m.userData.sharedMaterial) {
          materials.add(m);
        }
        for (let k = 0; k < MODEL_TEX_KEYS.length; k++) {
          const tex = m[MODEL_TEX_KEYS[k]];
          if (tex && typeof tex.dispose === 'function' && (includeCached || !tex.userData || !tex.userData.cachedModelTexture)) {
            textures.add(tex);
          }
        }
      }
    }
  });
  skeletons.forEach((sk) => sk.dispose());
  instancedMeshes.forEach((im) => im.dispose());
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());
}

function disposeCachedModelEntry(entry) {
  if (entry && entry.scene) {
    disposeObjectGroup(entry.scene, true);
    entry.scene = null;
  }
}

export function computeModelCacheKey(asset) {
  const id = asset && asset.id ? String(asset.id) : '';
  const fmt = asset && asset.format ? String(asset.format) : '';
  const src = asset && typeof asset.src === 'string' ? asset.src : '';
  return id + '|' + fmt + '|' + digestFullString(src);
}

export function loadModelTemplate(asset, onReady, onError) {
  const key = computeModelCacheKey(asset);
  const hit = lruGet(modelCache, key);
  if (hit) {
    if (hit.status === 'ready') {
      if (typeof onReady === 'function') onReady(hit);
    } else if (hit.status === 'error') {
      const err = hit.error || new Error('Model load failed');
      if (typeof onError === 'function') onError(err, hit);
      else if (typeof onReady === 'function') onReady(hit);
    } else if (hit.status === 'pending') {
      hit.waiters.push({ onReady: onReady, onError: onError });
    }
    return hit;
  }

  const entry = {
    status: 'pending',
    scene: null,
    animations: [],
    format: 'glb',
    error: null,
    waiters: [{ onReady: onReady, onError: onError }],
  };
  lruSet(modelCache, key, entry, MAX_MODEL_CACHE, disposeCachedModelEntry);

  const finishReady = (scene, animations) => {
    entry.scene = scene || new THREE.Group();
    entry.animations = animations || [];
    markCachedTextures(entry.scene);
    entry.status = 'ready';
    const w = entry.waiters.splice(0);
    for (let i = 0; i < w.length; i++) {
      if (w[i] && typeof w[i].onReady === 'function') {
        try { w[i].onReady(entry); } catch (e) { /* noop */ }
      }
    }
  };

  const finishError = (err) => {
    const errorObj = err instanceof Error ? err : new Error(String(err || 'Model parse failed'));
    entry.status = 'error';
    entry.error = errorObj;
    const w = entry.waiters.splice(0);
    for (let i = 0; i < w.length; i++) {
      const waiter = w[i];
      if (!waiter) continue;
      if (typeof waiter.onError === 'function') {
        try { waiter.onError(errorObj, entry); } catch (e) { /* noop */ }
      } else if (typeof waiter.onReady === 'function') {
        try { waiter.onReady(entry); } catch (e) { /* noop */ }
      }
    }
  };

  try {
    if (!asset || typeof asset.src !== 'string' || !asset.src.length) {
      throw new Error('Model asset is missing source data');
    }
    const bytes = decodeDataUrlBytes(asset.src);
    if (!bytes || !bytes.byteLength) {
      throw new Error('Model asset decoded to 0 bytes');
    }
    const format = detectModelFormat(asset, bytes);
    entry.format = format;
    if (format === 'clai') {
      throw new Error('Raw .clai model must be converted to GLB before loading');
    }
    if (format === 'obj') {
      const parsed = objLoader.parse(new TextDecoder().decode(bytes));
      let hasMesh = false;
      parsed.traverse((n) => {
        if (n.isMesh && n.geometry && n.geometry.attributes && n.geometry.attributes.position && n.geometry.attributes.position.count > 0) {
          hasMesh = true;
        }
      });
      if (!hasMesh) throw new Error('OBJ payload contained no valid mesh geometry');
      finishReady(parsed, []);
    } else {
      const safeInput = inspectAndPrepareGltf(bytes, format);
      gltfLoader.parse(
        safeInput,
        '',
        (gltf) => {
          finishReady(gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group(), gltf.animations || []);
        },
        (err) => {
          finishError(err || new Error('glTF parse failed'));
        }
      );
    }
  } catch (err) {
    finishError(err);
  }
  return entry;
}

function populateModelGroup(g, o, entry, onMaterial) {
  if (g.userData.disposed || !entry || !entry.scene) return;
  while (g.children.length) {
    const ch = g.children[0];
    g.remove(ch);
    disposeObjectGroup(ch, false);
  }
  const modelRoot = cloneSkeleton(entry.scene);
  modelRoot.traverse((node) => {
    node.userData.objectId = o.id;
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    if (node.geometry) {
      node.geometry = node.geometry.clone();
      if (!node.geometry.attributes.normal) node.geometry.computeVertexNormals();
    }
    const hasVertexColors = Boolean(node.geometry && node.geometry.attributes && node.geometry.attributes.color);
    const adaptMat = (m) => {
      let mat;
      if (!m || (entry.format === 'obj' && !m.map)) {
        mat = new THREE.MeshStandardMaterial({
          color: hasVertexColors ? '#ffffff' : o.color,
          roughness: 0.78,
          vertexColors: hasVertexColors,
        });
      } else {
        mat = m.clone();
        if (hasVertexColors) {
          mat.vertexColors = true;
          mat.needsUpdate = true;
        }
      }
      if (onMaterial) onMaterial(mat, false);
      return mat;
    };
    node.material = Array.isArray(node.material) ? node.material.map(adaptMat) : adaptMat(node.material);
  });
  modelRoot.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(modelRoot);
  const wrapper = new THREE.Group();
  const offsetGroup = new THREE.Group();
  if (!bbox.isEmpty()) {
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bbox.getSize(size);
    bbox.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    offsetGroup.position.set(-center.x, -bbox.min.y, -center.z);
    wrapper.scale.setScalar(1.6 / maxDim);
  }
  offsetGroup.add(modelRoot);
  wrapper.add(offsetGroup);
  wrapper.userData.objectId = o.id;
  offsetGroup.userData.objectId = o.id;
  g.add(wrapper);
  if (entry.animations && entry.animations.length) {
    const mixer = new THREE.AnimationMixer(modelRoot);
    mixer.clipAction(entry.animations[0]).play();
    mixer.update(0);
    g.userData.mixer = mixer;
  }
}

export function exportGroupToGLB(rootGroup) {
  const meshes = [];
  rootGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  rootGroup.traverse((n) => {
    if (!n.isMesh || !n.geometry || !n.geometry.attributes || !n.geometry.attributes.position) return;
    const geo = n.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(invRoot, n.matrixWorld));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const col = geo.attributes.color;
    const vc = pos.count;
    if (!vc) {
      geo.dispose();
      return;
    }
    const positions = new Float32Array(vc * 3);
    const normals = new Float32Array(vc * 3);
    const colors = new Float32Array(vc * 3);
    const firstMat = Array.isArray(n.material) ? n.material[0] : n.material;
    const baseCol = new THREE.Color((firstMat && firstMat.color) || '#ffffff');
    for (let i = 0; i < vc; i++) {
      positions[i * 3] = pos.getX(i);
      positions[i * 3 + 1] = pos.getY(i);
      positions[i * 3 + 2] = pos.getZ(i);
      normals[i * 3] = norm.getX(i);
      normals[i * 3 + 1] = norm.getY(i);
      normals[i * 3 + 2] = norm.getZ(i);
      colors[i * 3] = col ? clamp(col.getX(i), 0, 1) : baseCol.r;
      colors[i * 3 + 1] = col ? clamp(col.getY(i), 0, 1) : baseCol.g;
      colors[i * 3 + 2] = col ? clamp(col.getZ(i), 0, 1) : baseCol.b;
    }
    const idxAttr = geo.index;
    let indices;
    if (idxAttr) {
      indices = vc <= 65535 ? new Uint16Array(idxAttr.count) : new Uint32Array(idxAttr.count);
      for (let i = 0; i < idxAttr.count; i++) indices[i] = idxAttr.getX(i);
    } else {
      indices = vc <= 65535 ? new Uint16Array(vc) : new Uint32Array(vc);
      for (let i = 0; i < vc; i++) indices[i] = i;
    }
    geo.dispose();
    meshes.push({ positions, normals, colors, indices, vc });
  });
  if (!meshes.length) return null;

  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const nodes = [];
  const chunks = [];
  let byteOffset = 0;

  const pushBytes = (u8) => {
    const pad = (4 - (u8.byteLength % 4)) % 4;
    chunks.push(u8);
    if (pad) chunks.push(new Uint8Array(pad));
    const off = byteOffset;
    byteOffset += u8.byteLength + pad;
    return off;
  };

  for (let mi = 0; mi < meshes.length; mi++) {
    const m = meshes[mi];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < m.vc; i++) {
      const x = m.positions[i * 3];
      const y = m.positions[i * 3 + 1];
      const z = m.positions[i * 3 + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const pOff = pushBytes(new Uint8Array(m.positions.buffer));
    const nOff = pushBytes(new Uint8Array(m.normals.buffer));
    const cOff = pushBytes(new Uint8Array(m.colors.buffer));
    const iBytes = new Uint8Array(m.indices.buffer);
    const iOff = pushBytes(iBytes);
    const bv = bufferViews.length;
    bufferViews.push(
      { buffer: 0, byteOffset: pOff, byteLength: m.positions.byteLength, target: 34962 },
      { buffer: 0, byteOffset: nOff, byteLength: m.normals.byteLength, target: 34962 },
      { buffer: 0, byteOffset: cOff, byteLength: m.colors.byteLength, target: 34962 },
      { buffer: 0, byteOffset: iOff, byteLength: iBytes.byteLength, target: 34963 }
    );
    const ac = accessors.length;
    accessors.push(
      {
        bufferView: bv,
        componentType: 5126,
        count: m.vc,
        type: 'VEC3',
        min: [Math.fround(minX), Math.fround(minY), Math.fround(minZ)],
        max: [Math.fround(maxX), Math.fround(maxY), Math.fround(maxZ)],
      },
      { bufferView: bv + 1, componentType: 5126, count: m.vc, type: 'VEC3' },
      { bufferView: bv + 2, componentType: 5126, count: m.vc, type: 'VEC3' },
      { bufferView: bv + 3, componentType: m.vc <= 65535 ? 5123 : 5125, count: m.indices.length, type: 'SCALAR' }
    );
    gltfMeshes.push({
      name: 'Mesh_' + mi,
      primitives: [{ attributes: { POSITION: ac, NORMAL: ac + 1, COLOR_0: ac + 2 }, indices: ac + 3, material: 0 }],
    });
    nodes.push({ name: 'Node_' + mi, mesh: mi });
  }

  const sceneNodes = [];
  for (let i = 0; i < nodes.length; i++) sceneNodes.push(i);
  const jsonBytes = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0', generator: 'Soulcode' },
      scene: 0,
      scenes: [{ nodes: sceneNodes }],
      nodes,
      meshes: gltfMeshes,
      materials: [{ name: 'Model', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.78 }, doubleSided: false }],
      accessors,
      bufferViews,
      buffers: [{ byteLength: byteOffset }],
    })
  );
  const jPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jLen = jsonBytes.byteLength + jPad;
  const total = 12 + 8 + jLen + 8 + byteOffset;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20;
  const binStart = 20 + jLen;
  dv.setUint32(binStart, byteOffset, true);
  dv.setUint32(binStart + 4, 0x004e4942, true);
  let cur = binStart + 8;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], cur);
    cur += chunks[i].byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main Toy Mesh Factory (`makeToyMesh`)
// ---------------------------------------------------------------------------

export function makeToyMesh(o, assets, opts) {
  const options = opts || {};
  const onMaterial = options.onMaterial || null;
  const list = Array.isArray(assets) ? assets : [];
  const g = new THREE.Group();
  const c = o.color || '#69dfef';
  const isOccluder = OCCLUDER_SET.has(o.kind);
  g.userData.occluder = isOccluder;

  if (o.kind === 'image') {
    const asset = list.find((a) => a.id === o.assetId);
    if (asset && asset.src) {
      const frames = clamp(Math.round(Number(asset.frames) || 1), 1, 8);
      const fps = clamp(Number(asset.fps) || 6, 1, 24);
      let sprite;
      const tex = new THREE.TextureLoader().load(asset.src, (t) => {
        if (sprite && t.image && t.image.height) {
          const fw = asset.frameWidth || t.image.width / frames;
          const fh = asset.frameHeight || t.image.height;
          const ratio = fw / Math.max(1, fh);
          sprite.scale.x = 1.5 * ratio;
        }
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = asset.pixelArt ? THREE.NearestFilter : THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      if (frames > 1) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.repeat.set(1 / frames, 1);
        tex.offset.set(0, 0);
        g.userData.spriteAnim = { tex, frames, fps };
      }

      const fw = asset.frameWidth || ((asset.width || 1) / frames);
      const fh = asset.frameHeight || (asset.height || 1);
      const ratio = fw / Math.max(1, fh);

      if (o.billboard === 'screen') {
        const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.05 });
        if (onMaterial) onMaterial(mat, false);
        sprite = new THREE.Sprite(mat);
        sprite.position.y = 0.75;
      } else if (o.billboard === 'flat') {
        const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.05, roughness: 0.9, side: THREE.DoubleSide });
        if (onMaterial) onMaterial(mat, false);
        sprite = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          mat
        );
        sprite.rotation.x = -Math.PI / 2;
        sprite.position.y = 0.028;
        sprite.receiveShadow = true;
      } else if (o.billboard === 'wall') {
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide });
        if (onMaterial) onMaterial(mat, false);
        sprite = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          mat
        );
        sprite.position.y = 0.75;
        sprite.castShadow = true;
      } else {
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide });
        if (onMaterial) onMaterial(mat, false);
        sprite = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          mat
        );
        sprite.userData.upright = true;
        sprite.position.y = 0.75;
      }
      sprite.scale.set(1.5 * ratio, 1.5, 1);
      g.add(sprite);
    }
  } else if (o.kind === 'model') {
    const asset = list.find((a) => a.id === o.assetId && a.kind === 'model');
    const phMat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, transparent: true, opacity: 0.35 });
    const ph = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), phMat);
    ph.position.y = 0.4;
    g.add(ph);
    if (asset && asset.src) {
      loadModelTemplate(
        asset,
        (entry) => {
          if (entry && entry.status === 'ready') {
            populateModelGroup(g, o, entry, onMaterial);
            g.userData.modelStatus = 'ready';
            if (typeof options.onModelReady === 'function') options.onModelReady(g, entry);
          }
        },
        (err, entry) => {
          g.userData.modelStatus = 'error';
          g.userData.modelError = err;
          if (typeof options.onModelError === 'function') options.onModelError(err, g, entry);
        }
      );
    }
  } else if (o.kind === 'voxel') {
    const asset = list.find((a) => a.id === o.assetId && a.kind === 'voxel' && a.voxel);
    const geo = asset ? buildVoxelGeometry(asset.voxel) : buildMergedToyGeometry('voxel', c, '');
    retainToyGeometry(geo);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, vertexColors: true });
    if (onMaterial) onMaterial(mat, false);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData._retainedToyGeo = true;
    mesh.userData._retainedToyGeoRef = geo;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  } else if (o.kind === 'creature') {
    const asset = list.find((a) => a.id === o.assetId && a.kind === 'creature') || null;
    attachCreatureToGroup(g, o, asset, { onMaterial: onMaterial });
  } else if (o.kind === 'explorer') {
    const geo = buildMergedToyGeometry('explorer', c, '');
    retainToyGeometry(geo);
    let mat;
    if (typeof options.getMaterial === 'function') {
      mat = options.getMaterial('matte', 0, false, false);
    } else {
      mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.76, metalness: 0.04, vertexColors: true });
      if (onMaterial) onMaterial(mat, isOccluder);
    }
    const body = new THREE.Bone();
    body.name = 'body';
    body.position.set(0, 0.56, 0);
    body.userData.restPos = [0, 0.56, 0];

    const legL = new THREE.Bone();
    legL.name = 'legL';
    legL.position.set(-0.15, -0.14, 0);
    legL.userData.restPos = [-0.15, -0.14, 0];
    body.add(legL);

    const legR = new THREE.Bone();
    legR.name = 'legR';
    legR.position.set(0.15, -0.14, 0);
    legR.userData.restPos = [0.15, -0.14, 0];
    body.add(legR);

    const armL = new THREE.Bone();
    armL.name = 'armL';
    armL.position.set(-0.34, 0.32, 0);
    armL.userData.restPos = [-0.34, 0.32, 0];
    body.add(armL);

    const armR = new THREE.Bone();
    armR.name = 'armR';
    armR.position.set(0.34, 0.32, 0);
    armR.userData.restPos = [0.34, 0.32, 0];
    body.add(armR);

    const scarf = new THREE.Bone();
    scarf.name = 'scarf';
    scarf.position.set(0.16, 0.38, -0.16);
    scarf.userData.restPos = [0.16, 0.38, -0.16];
    body.add(scarf);

    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.userData._retainedToyGeo = true;
    mesh.userData._retainedToyGeoRef = geo;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(body);
    const skeleton = new THREE.Skeleton([body, legL, legR, armL, armR, scarf]);
    mesh.updateMatrixWorld(true);
    mesh.bind(skeleton);
    g.add(mesh);
    g.userData.limbRig = { body, legL, legR, armL, armR, scarf };
  } else {
    const effectiveColor = (o.kind === 'key' || o.kind === 'door') ? getKeyColor(o) : c;
    const extraKey = o.kind === 'fruit' ? String(getFruitTier(o)) : '';
    const geo = buildMergedToyGeometry(o.kind, effectiveColor, extraKey);
    retainToyGeometry(geo);
    let mat;
    const isGem = o.kind === 'crystal' || o.kind === 'star' || o.kind === 'sparkles' || o.kind === 'torch';
    const isMetal = o.kind === 'coin' || o.kind === 'key' || o.kind === 'sword' || o.kind === 'shield' || o.kind === 'spike';
    if (typeof options.getMaterial === 'function') {
      if (isGem) {
        mat = options.getMaterial('gem', effectiveColor, isOccluder, false, o.kind === 'sparkles' ? 0.55 : 0.26);
      } else if (isMetal) {
        mat = options.getMaterial('metal', 0, isOccluder, false, 0);
      } else if (o.kind === 'portal') {
        mat = options.getMaterial('gem', effectiveColor, isOccluder, false, 0.4);
      } else if (o.kind === 'ghost') {
        mat = options.getMaterial('transparent', effectiveColor, isOccluder, false, 0.16);
      } else {
        mat = options.getMaterial('matte', 0, isOccluder, false, 0);
      }
    } else {
      const matOpts = { color: '#ffffff', roughness: 0.72, vertexColors: true };
      if (isGem) {
        matOpts.roughness = 0.3;
        matOpts.metalness = 0.2;
        matOpts.emissive = effectiveColor;
        matOpts.emissiveIntensity = o.kind === 'sparkles' ? 0.55 : 0.26;
      } else if (isMetal) {
        matOpts.metalness = 0.35;
        matOpts.roughness = 0.35;
      } else if (o.kind === 'portal') {
        matOpts.emissive = effectiveColor;
        matOpts.emissiveIntensity = 0.4;
      } else if (o.kind === 'ghost') {
        matOpts.transparent = true;
        matOpts.opacity = 0.88;
        matOpts.emissive = effectiveColor;
        matOpts.emissiveIntensity = 0.16;
      }
      mat = new THREE.MeshStandardMaterial(matOpts);
      if (onMaterial) onMaterial(mat, isOccluder);
    }
    const m = new THREE.Mesh(geo, mat);
    m.userData._retainedToyGeo = true;
    m.userData._retainedToyGeoRef = geo;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);

    // Optional single lightweight accent mesh for portal veil / crystal ring (still <= 2 draws!)
    if (o.kind === 'portal') {
      const veilMat = new THREE.MeshStandardMaterial({
        color: '#9e87ff',
        transparent: true,
        opacity: 0.38,
        side: THREE.DoubleSide,
        emissive: '#9e87ff',
        emissiveIntensity: 0.65,
      });
      if (onMaterial) onMaterial(veilMat, false);
      const veil = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.6), veilMat);
      veil.position.set(0, 0.86, 0);
      g.add(veil);
    } else if (o.kind === 'crystal') {
      const ringMat = new THREE.MeshBasicMaterial({
        color: effectiveColor,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      if (onMaterial) onMaterial(ringMat, false);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.38, 20), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      g.add(ring);
    }

    if (o.kind === 'fruit') g.userData.fruitTier = getFruitTier(o);
  }

  g.traverse((node) => {
    node.userData.objectId = o.id;
  });
  return g;
}

// ---------------------------------------------------------------------------
// 1st-Person Held Viewmodel Group (`vmSword` + `vmSpell`)
// ---------------------------------------------------------------------------

export function buildViewmodelGroup(onMaterial, aspect) {
  const root = new THREE.Group();
  root.name = 'soulcode-viewmodel';
  root.visible = false;

  const computeRestX = (ar) => {
    const safeAr = Number.isFinite(ar) && ar > 0 ? ar : 1.33;
    return clamp(safeAr * 0.056, 0.030, 0.092);
  };
  const initRestX = computeRestX(aspect);

  // Right-hand Sword + cozy sleeved forearm with signature coral-red cuff
  const swordBuilder = createPartBuilder();
  swordBuilder.cyl(0.085, 0.095, 0.42, 8, '#45b891', 0.04, -0.32, 0.24, 1.05, 0, -0.15); // sleeve
  swordBuilder.cyl(0.094, 0.094, 0.08, 8, '#ff5a4f', 0.02, -0.19, 0.12, 1.05, 0, -0.15); // signature coral-red cuff
  swordBuilder.ball(0.095, '#ffe0bd', 0.0, -0.12, 0.06, 1, 0.95, 1.05, 8, 6); // hand
  swordBuilder.cyl(0.045, 0.05, 0.3, 7, '#755033', 0, -0.08, 0); // leather grip
  swordBuilder.ball(0.072, '#ffd252', 0, -0.23, 0); // gold pommel
  swordBuilder.box(0.42, 0.09, 0.11, '#ffd252', 0, 0.08, 0); // crossguard
  swordBuilder.box(0.14, 0.86, 0.048, '#d9eefc', 0, 0.56, 0); // steel blade
  swordBuilder.box(0.05, 0.78, 0.058, '#8be9ff', 0, 0.56, 0); // rune fuller
  swordBuilder.cone(0.1, 0.22, 4, '#f0fbff', 0, 1.09, 0, 0, Math.PI / 4, 0); // blade tip
  const swordGeo = swordBuilder.build();
  swordGeo.userData.sharedToyGeo = false;
  const swordMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    emissive: '#1c3d4f',
    emissiveIntensity: 0.35,
    roughness: 0.36,
    metalness: 0.3,
  });
  if (typeof onMaterial === 'function') onMaterial(swordMat, false);
  const swordMesh = new THREE.Mesh(swordGeo, swordMat);
  swordMesh.castShadow = false;
  swordMesh.receiveShadow = false;

  const vmSword = new THREE.Group();
  vmSword.name = 'vmSword';
  vmSword.position.set(initRestX, -0.048, -0.14);
  vmSword.scale.setScalar(0.12);
  vmSword.rotation.set(-0.3, -0.22, 0.16);
  vmSword.add(swordMesh);
  vmSword.visible = false;
  root.add(vmSword);

  // Left-hand Spell hand with signature coral-red cuff + hovering elemental orb + ring
  const handBuilder = createPartBuilder();
  handBuilder.cyl(0.085, 0.095, 0.42, 8, '#45b891', -0.05, -0.26, 0.22, 1.1, 0, 0.18); // sleeve
  handBuilder.cyl(0.094, 0.094, 0.08, 8, '#ff5a4f', -0.025, -0.15, 0.1, 1.1, 0, 0.18); // signature coral-red cuff
  handBuilder.box(0.14, 0.09, 0.17, '#ffe0bd', 0, -0.09, 0.03, 0.18, 0, 0); // palm
  handBuilder.box(0.04, 0.05, 0.12, '#ffe0bd', -0.06, -0.06, -0.07, -0.25, 0, 0); // fingers
  handBuilder.box(0.04, 0.05, 0.13, '#ffe0bd', 0.0, -0.05, -0.08, -0.28, 0, 0);
  handBuilder.box(0.04, 0.05, 0.12, '#ffe0bd', 0.06, -0.06, -0.07, -0.25, 0, 0);
  const handGeo = handBuilder.build();
  handGeo.userData.sharedToyGeo = false;
  const handMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
  });
  if (typeof onMaterial === 'function') onMaterial(handMat, false);
  const handMesh = new THREE.Mesh(handGeo, handMat);
  handMesh.castShadow = false;
  handMesh.receiveShadow = false;

  const orbGeo = new THREE.OctahedronGeometry(0.14, 1);
  orbGeo.userData.sharedToyGeo = false;
  const spellOrbMat = new THREE.MeshStandardMaterial({
    color: '#ff9642',
    emissive: '#ff6422',
    emissiveIntensity: 0.85,
    roughness: 0.22,
    metalness: 0.15,
  });
  if (typeof onMaterial === 'function') onMaterial(spellOrbMat, false);
  const spellOrb = new THREE.Mesh(orbGeo, spellOrbMat);
  spellOrb.position.set(0, 0.11, -0.03);
  spellOrb.castShadow = false;
  spellOrb.receiveShadow = false;

  const ringGeo = new THREE.TorusGeometry(0.21, 0.018, 6, 16);
  ringGeo.userData.sharedToyGeo = false;
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#ffd18a',
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  if (typeof onMaterial === 'function') onMaterial(ringMat, false);
  const spellRing = new THREE.Mesh(ringGeo, ringMat);
  spellRing.position.set(0, 0.11, -0.03);
  spellRing.rotation.x = Math.PI * 0.42;
  spellRing.castShadow = false;
  spellRing.receiveShadow = false;

  const vmSpell = new THREE.Group();
  vmSpell.name = 'vmSpell';
  vmSpell.position.set(-initRestX, -0.048, -0.14);
  vmSpell.scale.setScalar(0.12);
  vmSpell.add(handMesh);
  vmSpell.add(spellOrb);
  vmSpell.add(spellRing);
  vmSpell.visible = false;
  root.add(vmSpell);

  root.vmSword = vmSword;
  root.vmSpell = vmSpell;
  root.spellOrb = spellOrb;
  root.spellOrbMat = spellOrbMat;
  root.spellRing = spellRing;
  root.spellRingMat = ringMat;
  root.userData = {
    vmSword,
    vmSpell,
    spellOrb,
    spellOrbMat,
    spellRing,
    spellRingMat: ringMat,
    swordRest: [initRestX, -0.048, -0.14],
    spellRest: [-initRestX, -0.048, -0.14],
  };
  root.setAspect = (nextAspect) => {
    const rx = computeRestX(nextAspect);
    root.userData.swordRest[0] = rx;
    root.userData.spellRest[0] = -rx;
    vmSword.position.x = rx;
    vmSpell.position.x = -rx;
  };
  return root;
}

export function disposeViewmodel(vm) {
  if (!vm) return;
  const geos = new Set();
  const mats = new Set();
  if (typeof vm.traverse === 'function') {
    vm.traverse((n) => {
      n.userData.disposed = true;
      if (n.geometry && typeof n.geometry.dispose === 'function') geos.add(n.geometry);
      if (n.material) {
        const list = Array.isArray(n.material) ? n.material : [n.material];
        for (let i = 0; i < list.length; i++) {
          if (list[i] && typeof list[i].dispose === 'function') mats.add(list[i]);
        }
      }
    });
  }
  geos.forEach((g) => { try { g.dispose(); } catch (e) {} });
  mats.forEach((m) => { try { m.dispose(); } catch (e) {} });
  if (vm.parent) vm.parent.remove(vm);
}
