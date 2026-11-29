// Leaf pure-math geometry, procedural noise, infinite chunk store, and cube-sphere planet field.
// Zero DOM, zero Three.js, zero Math.random, Chrome 61 / ES2017 safe.

import { LIMITS } from './contracts.js';

export const CHUNK_SIZE = LIMITS.chunkSize || 16;
const CHUNK_STRIDE = CHUNK_SIZE + 1;
const HEIGHT_QUANT = 256; // 1/256 m (~3.9 mm) precision in Int16Array

// Append-only frozen palette order for chunk/planet serialization so adding TILE_IDS never shifts saved codes.
export const CHUNK_TILE_ORDER = Object.freeze([
  'grass',
  'brick',
  'stone',
  'sand',
  'wood',
  'ice',
  'metal',
  'water',
  'lava',
  'bounce',
  'breakable',
  'conveyor',
  'snow',
  'void',
]);

const CHUNK_TILE_INDEX = Object.create(null);
for (let i = 0; i < CHUNK_TILE_ORDER.length; i++) {
  CHUNK_TILE_INDEX[CHUNK_TILE_ORDER[i]] = i + 1;
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function tileToIndex(tile) {
  if (!tile || tile === 'auto') return 0;
  return CHUNK_TILE_INDEX[tile] || 0;
}

export function indexToTile(idx) {
  if (!idx || idx <= 0 || idx > CHUNK_TILE_ORDER.length) return null;
  const i = idx | 0;
  return i === idx ? CHUNK_TILE_ORDER[i - 1] : null;
}

// ---------------------------------------------------------------------------
// 1. Deterministic 2D & 3D Gradient Noise + FBM
// ---------------------------------------------------------------------------

const GRAD2_X = [1, -1, 1, -1, 1, -1, 0, 0];
const GRAD2_Z = [1, 1, -1, -1, 0, 0, 1, -1];

const GRAD3_X = [1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, -1, 0, 0];
const GRAD3_Y = [1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, 1, -1, -1];
const GRAD3_Z = [0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 0, 1, -1];

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hash2(ix, iz, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function hash3(ix, iy, iz, seed) {
  let h = (
    Math.imul(ix | 0, 374761393) +
    Math.imul(iy | 0, 668265263) +
    Math.imul(iz | 0, 1597334677) +
    Math.imul(seed | 0, 1442695041)
  ) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function worldNoise2D(x, z, seed) {
  const s = (seed === undefined ? 1 : seed) | 0;
  const px = x + 0.371;
  const pz = z + 0.619;
  const ix = Math.floor(px);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fz = pz - iz;
  const u = fade(fx);
  const v = fade(fz);

  const g00 = hash2(ix, iz, s) & 7;
  const g10 = hash2(ix + 1, iz, s) & 7;
  const g01 = hash2(ix, iz + 1, s) & 7;
  const g11 = hash2(ix + 1, iz + 1, s) & 7;

  const n00 = GRAD2_X[g00] * fx + GRAD2_Z[g00] * fz;
  const n10 = GRAD2_X[g10] * (fx - 1) + GRAD2_Z[g10] * fz;
  const n01 = GRAD2_X[g01] * fx + GRAD2_Z[g01] * (fz - 1);
  const n11 = GRAD2_X[g11] * (fx - 1) + GRAD2_Z[g11] * (fz - 1);

  return clamp(lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.15, -1, 1);
}

export function fbm2D(x, z, seed, octaves, lacunarity, gain) {
  const s = (seed === undefined ? 1 : seed) | 0;
  const oct = Math.max(1, Math.min(6, Math.round(octaves === undefined ? 3 : octaves)));
  const lac = lacunarity === undefined ? 2.0 : lacunarity;
  const g = gain === undefined ? 0.5 : gain;
  let freq = 1;
  let amp = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += worldNoise2D(x * freq, z * freq, (s + i * 1013) | 0) * amp;
    norm += amp;
    freq *= lac;
    amp *= g;
  }
  return norm > 0 ? clamp(sum / norm, -1, 1) : 0;
}

export function worldNoise3D(x, y, z, seed) {
  const s = (seed === undefined ? 1 : seed) | 0;
  const px = x + 0.371;
  const py = y + 0.619;
  const pz = z + 0.837;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);

  const g000 = hash3(ix, iy, iz, s) & 15;
  const g100 = hash3(ix + 1, iy, iz, s) & 15;
  const g010 = hash3(ix, iy + 1, iz, s) & 15;
  const g110 = hash3(ix + 1, iy + 1, iz, s) & 15;
  const g001 = hash3(ix, iy, iz + 1, s) & 15;
  const g101 = hash3(ix + 1, iy, iz + 1, s) & 15;
  const g011 = hash3(ix, iy + 1, iz + 1, s) & 15;
  const g111 = hash3(ix + 1, iy + 1, iz + 1, s) & 15;

  const n000 = GRAD3_X[g000] * fx + GRAD3_Y[g000] * fy + GRAD3_Z[g000] * fz;
  const n100 = GRAD3_X[g100] * (fx - 1) + GRAD3_Y[g100] * fy + GRAD3_Z[g100] * fz;
  const n010 = GRAD3_X[g010] * fx + GRAD3_Y[g010] * (fy - 1) + GRAD3_Z[g010] * fz;
  const n110 = GRAD3_X[g110] * (fx - 1) + GRAD3_Y[g110] * (fy - 1) + GRAD3_Z[g110] * fz;
  const n001 = GRAD3_X[g001] * fx + GRAD3_Y[g001] * fy + GRAD3_Z[g001] * (fz - 1);
  const n101 = GRAD3_X[g101] * (fx - 1) + GRAD3_Y[g101] * fy + GRAD3_Z[g101] * (fz - 1);
  const n011 = GRAD3_X[g011] * fx + GRAD3_Y[g011] * (fy - 1) + GRAD3_Z[g011] * (fz - 1);
  const n111 = GRAD3_X[g111] * (fx - 1) + GRAD3_Y[g111] * (fy - 1) + GRAD3_Z[g111] * (fz - 1);

  const nx00 = lerp(n000, n100, u);
  const nx10 = lerp(n010, n110, u);
  const nx01 = lerp(n001, n101, u);
  const nx11 = lerp(n011, n111, u);
  const nxy0 = lerp(nx00, nx10, v);
  const nxy1 = lerp(nx01, nx11, v);

  return clamp(lerp(nxy0, nxy1, w) * 1.15, -1, 1);
}

export function fbm3D(x, y, z, seed, octaves, lacunarity, gain) {
  const s = (seed === undefined ? 1 : seed) | 0;
  const oct = Math.max(1, Math.min(6, Math.round(octaves === undefined ? 3 : octaves)));
  const lac = lacunarity === undefined ? 2.0 : lacunarity;
  const g = gain === undefined ? 0.5 : gain;
  let freq = 1;
  let amp = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += worldNoise3D(x * freq, y * freq, z * freq, (s + i * 1013) | 0) * amp;
    norm += amp;
    freq *= lac;
    amp *= g;
  }
  return norm > 0 ? clamp(sum / norm, -1, 1) : 0;
}

// ---------------------------------------------------------------------------
// 2. Procedural Heightfield & Biomes
// ---------------------------------------------------------------------------

const DEFAULT_HILLS = { amp: 2.2, freq: 0.045, octaves: 3, flatRadius: 6 };
const DEFAULT_INF_HILLS = { amp: 4.2, freq: 0.028, octaves: 4, flatRadius: 6 };

function readFiniteNum(v, fallback) {
  if (v === null || v === '' || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function resolveHills(map) {
  if (!map || map.base === false || map.hills === false) return null;
  const shape = map.worldShape || 'flat';
  if (shape === 'planet') return null;
  const raw = map.hills;
  const seed = readFiniteNum(map.seed, 1337) >>> 0;
  if (!raw || typeof raw !== 'object') {
    if (shape !== 'infinite') return null;
    return {
      amp: DEFAULT_INF_HILLS.amp,
      freq: DEFAULT_INF_HILLS.freq,
      octaves: DEFAULT_INF_HILLS.octaves,
      flatRadius: DEFAULT_INF_HILLS.flatRadius,
      seed,
    };
  }
  const def = shape === 'infinite' ? DEFAULT_INF_HILLS : DEFAULT_HILLS;
  return {
    amp: readFiniteNum(raw.amp, def.amp),
    freq: readFiniteNum(raw.freq, def.freq),
    octaves: Math.max(1, Math.min(6, Math.round(readFiniteNum(raw.octaves, def.octaves)))),
    flatRadius: Math.max(0, readFiniteNum(raw.flatRadius, def.flatRadius)),
    seed,
  };
}

function baseHeightFromHills(h, wx, wz) {
  if (!h || h.amp === 0) return 0;
  let mask = 1;
  if (h.flatRadius > 0) {
    const r = Math.hypot(wx, wz);
    if (r <= h.flatRadius) return 0;
    const ramp = Math.max(4, h.flatRadius);
    const t = clamp((r - h.flatRadius) / ramp, 0, 1);
    mask = t * t * (3 - 2 * t);
  }
  return fbm2D(wx * h.freq, wz * h.freq, h.seed, h.octaves) * h.amp * mask;
}

export function baseHeightAt(map, wx, wz) {
  if (!map || map.base === false || map.hills === false) return 0;
  const h = resolveHills(map);
  return baseHeightFromHills(h, wx, wz);
}

export function baseBiomeAt(map, wx, wz) {
  const fallbackTile = (map && map.tileset) || 'grass';
  if (!map || map.base === false || map.hills === false || (map.worldShape || 'flat') !== 'infinite') {
    return fallbackTile;
  }
  const h = resolveHills(map);
  if (!h || h.amp === 0) return fallbackTile;

  let mask = 1;
  if (h.flatRadius > 0) {
    const r = Math.hypot(wx, wz);
    if (r <= h.flatRadius) return fallbackTile;
    const ramp = Math.max(4, h.flatRadius);
    const t = clamp((r - h.flatRadius) / ramp, 0, 1);
    mask = t * t * (3 - 2 * t);
  }

  const elev = fbm2D(wx * h.freq, wz * h.freq, h.seed, h.octaves) * mask * (h.amp < 0 ? -1 : 1);
  const moist = fbm2D(wx * h.freq * 0.72 + 17.3, wz * h.freq * 0.72 - 11.7, (h.seed + 7919) | 0, 3);

  if (elev < -0.20) return 'water';
  if (elev < -0.10) return 'sand';
  if (elev > 0.34) return 'snow';
  if (elev > 0.20) return 'stone';
  if (moist < -0.22) return 'sand';
  return 'grass';
}

// ---------------------------------------------------------------------------
// 3. Compact Base64url + RLE Typed-Array Serialization
// ---------------------------------------------------------------------------

const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
let B64_REV = null;

function b64DecodeTable() {
  if (B64_REV) return B64_REV;
  B64_REV = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) B64_REV[B64_ALPHA.charCodeAt(i)] = i;
  B64_REV[43] = 62; // '+'
  B64_REV[47] = 63; // '/'
  return B64_REV;
}

function b64Encode(u8) {
  const parts = [];
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i];
    const b = i + 1 < u8.length ? u8[i + 1] : 0;
    const c = i + 2 < u8.length ? u8[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    s += B64_ALPHA[(n >> 18) & 63] + B64_ALPHA[(n >> 12) & 63];
    if (i + 1 < u8.length) s += B64_ALPHA[(n >> 6) & 63];
    if (i + 2 < u8.length) s += B64_ALPHA[n & 63];
    if (s.length >= 4096) {
      parts.push(s);
      s = '';
    }
  }
  parts.push(s);
  return parts.join('');
}

function b64Decode(str) {
  if (typeof str !== 'string') return null;
  const clean = str.replace(/[=\s]/g, '');
  if (!clean.length) return new Uint8Array(0);
  if (clean.length % 4 === 1) return null;
  const tbl = b64DecodeTable();
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    const v = ch < 128 ? tbl[ch] : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, o);
}

export function packInt16(arr) {
  const n = arr ? arr.length : 0;
  if (!n) return '';
  const raw = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = clamp(Math.round(arr[i] || 0), -32768, 32767) | 0;
    raw[i * 2] = v & 255;
    raw[i * 2 + 1] = (v >> 8) & 255;
  }
  if (n <= 65535) {
    const rle = [0x7f, 0x52, 0x4c, 0x31, n & 255, (n >> 8) & 255];
    let i = 0;
    while (i < n && rle.length < raw.length) {
      const val = (raw[i * 2] | (raw[i * 2 + 1] << 8)) << 16 >> 16;
      let run = 1;
      while (i + run < n && run < 65535) {
        const next = (raw[(i + run) * 2] | (raw[(i + run) * 2 + 1] << 8)) << 16 >> 16;
        if (next !== val) break;
        run++;
      }
      if (run >= 3) {
        if (run <= 128) {
          rle.push(0x80 | (run - 2));
        } else {
          rle.push(0xff, run & 255, (run >> 8) & 255);
        }
        rle.push(val & 255, (val >> 8) & 255);
        i += run;
      } else {
        let lit = 1;
        while (lit < 128 && i + lit < n) {
          const cur = (raw[(i + lit) * 2] | (raw[(i + lit) * 2 + 1] << 8)) << 16 >> 16;
          let ahead = 1;
          while (i + lit + ahead < n && ahead < 3) {
            const nxt = (raw[(i + lit + ahead) * 2] | (raw[(i + lit + ahead) * 2 + 1] << 8)) << 16 >> 16;
            if (nxt !== cur) break;
            ahead++;
          }
          if (ahead >= 3) break;
          lit++;
        }
        rle.push(lit - 1);
        for (let k = 0; k < lit; k++) {
          rle.push(raw[(i + k) * 2], raw[(i + k) * 2 + 1]);
        }
        i += lit;
      }
    }
    if (rle.length < raw.length) {
      return b64Encode(new Uint8Array(rle));
    }
  }
  return b64Encode(raw);
}

export function unpackInt16(str, expectedLen) {
  const hasLen = typeof expectedLen === 'number' && expectedLen >= 0;
  const u8 = b64Decode(str);
  if (!u8 || !u8.length) return new Int16Array(hasLen ? expectedLen : 0);

  if (hasLen && u8.length === expectedLen * 2) {
    const out = new Int16Array(expectedLen);
    for (let i = 0; i < expectedLen; i++) {
      out[i] = ((u8[i * 2] | (u8[i * 2 + 1] << 8)) << 16) >> 16;
    }
    return out;
  }

  if (u8.length >= 6 && u8[0] === 0x7f && u8[1] === 0x52 && u8[2] === 0x4c && u8[3] === 0x31) {
    const outLen = u8[4] | (u8[5] << 8);
    if (hasLen && outLen !== expectedLen) return new Int16Array(expectedLen);
    const out = new Int16Array(outLen);
    let p = 6;
    let idx = 0;
    while (p < u8.length && idx < outLen) {
      const tag = u8[p++];
      if (tag < 0x80) {
        const cnt = tag + 1;
        for (let k = 0; k < cnt && idx < outLen && p + 1 < u8.length; k++) {
          out[idx++] = ((u8[p] | (u8[p + 1] << 8)) << 16) >> 16;
          p += 2;
        }
      } else {
        let cnt = 0;
        if (tag < 0xff) {
          cnt = (tag - 0x80) + 2;
        } else {
          if (p + 1 >= u8.length) break;
          cnt = u8[p] | (u8[p + 1] << 8);
          p += 2;
        }
        if (p + 1 >= u8.length) break;
        const val = ((u8[p] | (u8[p + 1] << 8)) << 16) >> 16;
        p += 2;
        for (let k = 0; k < cnt && idx < outLen; k++) out[idx++] = val;
      }
    }
    return out;
  }

  if (!hasLen && (u8.length % 2 === 0)) {
    const n = u8.length >> 1;
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = ((u8[i * 2] | (u8[i * 2 + 1] << 8)) << 16) >> 16;
    }
    return out;
  }
  return new Int16Array(hasLen ? expectedLen : 0);
}

export function packUint8(arr) {
  const n = arr ? arr.length : 0;
  if (!n) return '';
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i++) raw[i] = (arr[i] || 0) & 255;

  if (n <= 65535) {
    const rle = [0x7f, 0x52, 0x4c, 0x32, n & 255, (n >> 8) & 255];
    let i = 0;
    while (i < n && rle.length < raw.length) {
      const val = raw[i];
      let run = 1;
      while (i + run < n && run < 65535 && raw[i + run] === val) run++;
      if (run >= 3) {
        if (run <= 128) {
          rle.push(0x80 | (run - 2));
        } else {
          rle.push(0xff, run & 255, (run >> 8) & 255);
        }
        rle.push(val);
        i += run;
      } else {
        let lit = 1;
        while (lit < 128 && i + lit < n) {
          const cur = raw[i + lit];
          if (i + lit + 2 < n && raw[i + lit + 1] === cur && raw[i + lit + 2] === cur) break;
          lit++;
        }
        rle.push(lit - 1);
        for (let k = 0; k < lit; k++) rle.push(raw[i + k]);
        i += lit;
      }
    }
    if (rle.length < raw.length) {
      return b64Encode(new Uint8Array(rle));
    }
  }
  return b64Encode(raw);
}

export function unpackUint8(str, expectedLen) {
  const hasLen = typeof expectedLen === 'number' && expectedLen >= 0;
  const u8 = b64Decode(str);
  if (!u8 || !u8.length) return new Uint8Array(hasLen ? expectedLen : 0);

  if (hasLen && u8.length === expectedLen) {
    return u8.slice(0);
  }

  if (u8.length >= 6 && u8[0] === 0x7f && u8[1] === 0x52 && u8[2] === 0x4c && u8[3] === 0x32) {
    const outLen = u8[4] | (u8[5] << 8);
    if (hasLen && outLen !== expectedLen) return new Uint8Array(expectedLen);
    const out = new Uint8Array(outLen);
    let p = 6;
    let idx = 0;
    while (p < u8.length && idx < outLen) {
      const tag = u8[p++];
      if (tag < 0x80) {
        const cnt = tag + 1;
        for (let k = 0; k < cnt && idx < outLen && p < u8.length; k++) {
          out[idx++] = u8[p++];
        }
      } else {
        let cnt = 0;
        if (tag < 0xff) {
          cnt = (tag - 0x80) + 2;
        } else {
          if (p + 1 >= u8.length) break;
          cnt = u8[p] | (u8[p + 1] << 8);
          p += 2;
        }
        if (p >= u8.length) break;
        const val = u8[p++];
        for (let k = 0; k < cnt && idx < outLen; k++) out[idx++] = val;
      }
    }
    return out;
  }

  if (!hasLen) return u8.slice(0);
  return new Uint8Array(expectedLen);
}

function isValidRleStream(u8, expectedLen, magic4, elemBytes) {
  if (!u8 || !u8.length) return false;
  if (u8.length === expectedLen * elemBytes) return true;
  if (u8.length < 6 || u8[0] !== 0x7f || u8[1] !== 0x52 || u8[2] !== 0x4c || u8[3] !== magic4) {
    return false;
  }
  const outLen = u8[4] | (u8[5] << 8);
  if (outLen !== expectedLen) return false;
  let p = 6;
  let idx = 0;
  while (p < u8.length && idx < outLen) {
    const tag = u8[p++];
    if (tag < 0x80) {
      const cnt = tag + 1;
      const bytes = cnt * elemBytes;
      if (idx + cnt > outLen || p + bytes > u8.length) return false;
      p += bytes;
      idx += cnt;
    } else {
      let cnt = 0;
      if (tag < 0xff) {
        cnt = (tag - 0x80) + 2;
      } else {
        if (p + 2 > u8.length) return false;
        cnt = u8[p] | (u8[p + 1] << 8);
        p += 2;
      }
      if (cnt <= 0 || idx + cnt > outLen || p + elemBytes > u8.length) return false;
      p += elemBytes;
      idx += cnt;
    }
  }
  return idx === outLen && p === u8.length;
}

export function isValidPackedInt16(str, expectedLen) {
  if (typeof str !== 'string' || !str.length || !(expectedLen > 0)) return false;
  return isValidRleStream(b64Decode(str), expectedLen, 0x31, 2);
}

export function isValidPackedUint8(str, expectedLen) {
  if (typeof str !== 'string' || !str.length || !(expectedLen > 0)) return false;
  return isValidRleStream(b64Decode(str), expectedLen, 0x32, 1);
}

// ---------------------------------------------------------------------------
// 4. Sparse 16x16 ChunkStore
// ---------------------------------------------------------------------------

function hasNonZero(typed) {
  for (let i = 0; i < typed.length; i++) {
    if (typed[i] !== 0) return true;
  }
  return false;
}

function hasOwnAny(obj) {
  if (!obj) return false;
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) return true;
  }
  return false;
}

function chunkIntKey(cx, cz) {
  if (cx >= -1048576 && cx < 1048576 && cz >= -1048576 && cz < 1048576) {
    return (cx + 1048576) * 2097152 + (cz + 1048576);
  }
  return cx + ',' + cz;
}

export class ChunkStore {
  constructor(map) {
    this.map = map || {};
    this._cache = new Map();
    this._baseCache = new Map();
    this._empty = new Set();
    this._pending = new Set();
    this._baseState = null;
  }

  chunkKey(cx, cz) {
    return cx + ',' + cz;
  }

  invalidate(cx, cz) {
    if (cx === undefined) {
      this._cache.clear();
      this._baseCache.clear();
      this._empty.clear();
      this._pending.clear();
      this._baseState = null;
      return;
    }
    const ik = chunkIntKey(cx, cz);
    this._cache.delete(ik);
    this._baseCache.delete(ik);
    this._empty.delete(ik);
    this._pending.delete(this.chunkKey(cx, cz));
  }

  _syncBaseState() {
    const m = this.map;
    const h = m && m.hills;
    const s = this._baseState;
    const b = m ? m.base !== false : false;
    const sh = m ? (m.worldShape || 'flat') : 'flat';
    const seed = m && Number.isFinite(Number(m.seed)) ? (Number(m.seed) >>> 0) : 1337;
    const amp = h && typeof h === 'object' ? h.amp : (h === false ? false : undefined);
    const freq = h && typeof h === 'object' ? h.freq : undefined;
    const oct = h && typeof h === 'object' ? h.octaves : undefined;
    const flatR = h && typeof h === 'object' ? h.flatRadius : undefined;
    if (s && s.b === b && s.sh === sh && s.seed === seed && s.amp === amp && s.freq === freq && s.oct === oct && s.flatR === flatR) {
      return s.resolved;
    }
    this._baseCache.clear();
    const resolved = resolveHills(m);
    this._baseState = { b, sh, seed, amp, freq, oct, flatR, resolved };
    return resolved;
  }

  _getBaseGrid(cx, cz, resolved) {
    const ik = chunkIntKey(cx, cz);
    let grid = this._baseCache.get(ik);
    if (grid) return grid;
    grid = new Float32Array(CHUNK_STRIDE * CHUNK_STRIDE);
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_STRIDE; lz++) {
      const wz = z0 + lz;
      const row = lz * CHUNK_STRIDE;
      for (let lx = 0; lx < CHUNK_STRIDE; lx++) {
        grid[row + lx] = baseHeightFromHills(resolved, x0 + lx, wz);
      }
    }
    if (this._baseCache.size >= 1024) {
      const oldest = this._baseCache.keys().next().value;
      if (oldest !== undefined) this._baseCache.delete(oldest);
    }
    this._baseCache.set(ik, grid);
    return grid;
  }

  getBaseHeightAtGrid(ix, iz) {
    const resolved = this._syncBaseState();
    if (!resolved || resolved.amp === 0) return 0;
    const cx = Math.floor(ix / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const grid = this._getBaseGrid(cx, cz, resolved);
    const lx = ix - cx * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;
    return grid[lz * CHUNK_STRIDE + lx];
  }

  getChunk(cx, cz, create) {
    const ik = chunkIntKey(cx, cz);
    const cached = this._cache.get(ik);
    if (cached) return cached;
    if (!create && this._empty.has(ik)) return null;
    const chunksObj = this.map && this.map.chunks;
    if (!create && !hasOwnAny(chunksObj)) {
      this._empty.add(ik);
      return null;
    }
    const key = this.chunkKey(cx, cz);
    const src = chunksObj && Object.prototype.hasOwnProperty.call(chunksObj, key) ? chunksObj[key] : null;
    if (!src && !create) {
      this._empty.add(ik);
      return null;
    }
    if (!src && create) {
      const chunkCount = chunksObj ? Object.keys(chunksObj).length : 0;
      if (chunkCount + this._pending.size >= LIMITS.maxDeltaChunks) return null;
    }
    const len = CHUNK_SIZE * CHUNK_SIZE;
    const h = src && src.h ? unpackInt16(src.h, len) : new Int16Array(len);
    const t = src && src.t ? unpackUint8(src.t, len) : new Uint8Array(len);
    const chunk = { cx, cz, key, ik, h, t };
    this._empty.delete(ik);
    this._cache.set(ik, chunk);
    if (!src && create) this._pending.add(key);
    return chunk;
  }

  getHeightDelta(ix, iz) {
    const cx = Math.floor(ix / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const chunk = this.getChunk(cx, cz, false);
    if (!chunk) return 0;
    const lx = ix - cx * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;
    return chunk.h[lz * CHUNK_SIZE + lx] / HEIGHT_QUANT;
  }

  getHeightAtGrid(ix, iz) {
    return this.getBaseHeightAtGrid(ix, iz) + this.getHeightDelta(ix, iz);
  }

  sampleHeight(wx, wz) {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const fx = wx - ix;
    const fz = wz - iz;
    const cx = Math.floor(ix / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const lx = ix - cx * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;

    const resolved = this._syncBaseState();
    let b00 = 0;
    let b10 = 0;
    let b01 = 0;
    let b11 = 0;
    if (resolved && resolved.amp !== 0) {
      const grid = this._getBaseGrid(cx, cz, resolved);
      const bi = lz * CHUNK_STRIDE + lx;
      b00 = grid[bi];
      b10 = grid[bi + 1];
      b01 = grid[bi + CHUNK_STRIDE];
      b11 = grid[bi + CHUNK_STRIDE + 1];
    }

    let d00 = 0;
    let d10 = 0;
    let d01 = 0;
    let d11 = 0;
    const chunk = this.getChunk(cx, cz, false);
    if (lx < CHUNK_SIZE - 1 && lz < CHUNK_SIZE - 1) {
      if (chunk) {
        const di = lz * CHUNK_SIZE + lx;
        d00 = chunk.h[di] / HEIGHT_QUANT;
        d10 = chunk.h[di + 1] / HEIGHT_QUANT;
        d01 = chunk.h[di + CHUNK_SIZE] / HEIGHT_QUANT;
        d11 = chunk.h[di + CHUNK_SIZE + 1] / HEIGHT_QUANT;
      }
    } else {
      d00 = chunk ? (chunk.h[lz * CHUNK_SIZE + lx] / HEIGHT_QUANT) : 0;
      d10 = this.getHeightDelta(ix + 1, iz);
      d01 = this.getHeightDelta(ix, iz + 1);
      d11 = this.getHeightDelta(ix + 1, iz + 1);
    }

    const h00 = b00 + d00;
    const h10 = b10 + d10;
    const h01 = b01 + d01;
    const h11 = b11 + d11;
    const hx0 = h00 + (h10 - h00) * fx;
    const hx1 = h01 + (h11 - h01) * fx;
    return hx0 + (hx1 - hx0) * fz;
  }

  sampleNormal(wx, wz) {
    const e = 0.5;
    const dx = this.sampleHeight(wx - e, wz) - this.sampleHeight(wx + e, wz);
    const dz = this.sampleHeight(wx, wz - e) - this.sampleHeight(wx, wz + e);
    const len = Math.hypot(dx, 1, dz) || 1;
    return { x: dx / len, y: 1 / len, z: dz / len };
  }

  getPaintedTile(wx, wz) {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const cx = Math.floor(ix / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const chunk = this.getChunk(cx, cz, false);
    if (!chunk) return null;
    const lx = ix - cx * CHUNK_SIZE;
    const lz = iz - cz * CHUNK_SIZE;
    const tIdx = chunk.t[lz * CHUNK_SIZE + lx];
    if (tIdx > 0) {
      const name = indexToTile(tIdx);
      if (name) return name;
    }
    return null;
  }

  getTile(wx, wz) {
    const painted = this.getPaintedTile(wx, wz);
    if (painted) return painted;
    return baseBiomeAt(this.map, Math.floor(wx), Math.floor(wz));
  }

  flushChunk(cx, cz) {
    const ik = chunkIntKey(cx, cz);
    const key = this.chunkKey(cx, cz);
    this._pending.delete(key);
    const chunk = this._cache.get(ik);
    if (!chunk) return;
    if (!this.map.chunks) this.map.chunks = {};
    const hasH = hasNonZero(chunk.h);
    const hasT = hasNonZero(chunk.t);
    if (!hasH && !hasT) {
      delete this.map.chunks[key];
      return;
    }
    const entry = {};
    if (hasH) entry.h = packInt16(chunk.h);
    if (hasT) entry.t = packUint8(chunk.t);
    this.map.chunks[key] = entry;
  }

  flushAll() {
    this._cache.forEach((chunk) => {
      this.flushChunk(chunk.cx, chunk.cz);
    });
  }

  sculpt(wx, wz, brush, state) {
    brush = brush || {};
    const tool = brush.tool || 'raise';
    const R = clamp(Number.isFinite(Number(brush.radius)) ? Number(brush.radius) : 2.5, 0.5, 16);
    const S = clamp(Number.isFinite(Number(brush.strength)) ? Number(brush.strength) : 0.5, 0.05, 4);
    const shape = (this.map && this.map.worldShape) || 'flat';
    const isInf = shape === 'infinite';
    const hasBounds = !isInf && this.map && Number.isFinite(Number(this.map.width)) && Number.isFinite(Number(this.map.depth));
    const minX = hasBounds ? -Math.floor(this.map.width / 2) : -LIMITS.infiniteExtent;
    const maxX = hasBounds ? Math.floor(this.map.width / 2) : LIMITS.infiniteExtent;
    const minZ = hasBounds ? -Math.floor(this.map.depth / 2) : -LIMITS.infiniteExtent;
    const maxZ = hasBounds ? Math.floor(this.map.depth / 2) : LIMITS.infiniteExtent;
    const minH = isInf ? -16 : -8;
    const maxH = isInf ? 48 : 32;

    const dirtyData = new Map();
    const dirtyRender = new Set();

    const markDirty = (chunk, cx, cz, lx, lz) => {
      dirtyData.set(chunk.ik, chunk);
      dirtyRender.add(chunk.key);
      if (lx <= 1) dirtyRender.add(this.chunkKey(cx - 1, cz));
      if (lz <= 1) dirtyRender.add(this.chunkKey(cx, cz - 1));
      if (lx <= 1 && lz <= 1) dirtyRender.add(this.chunkKey(cx - 1, cz - 1));
      if (lx === CHUNK_SIZE - 1) dirtyRender.add(this.chunkKey(cx + 1, cz));
      if (lz === CHUNK_SIZE - 1) dirtyRender.add(this.chunkKey(cx, cz + 1));
      if (lx === CHUNK_SIZE - 1 && lz === CHUNK_SIZE - 1) dirtyRender.add(this.chunkKey(cx + 1, cz + 1));
      if (lx === 0 && lz === CHUNK_SIZE - 1) dirtyRender.add(this.chunkKey(cx - 1, cz + 1));
      if (lx === CHUNK_SIZE - 1 && lz === 0) dirtyRender.add(this.chunkKey(cx + 1, cz - 1));
    };

    if (tool === 'biome') {
      const tileCode = tileToIndex(brush.tile || 'grass');
      const x0 = Math.max(minX, Math.floor(wx - R));
      const x1 = Math.min(maxX, Math.floor(wx + R));
      const z0 = Math.max(minZ, Math.floor(wz - R));
      const z1 = Math.min(maxZ, Math.floor(wz + R));
      let painted = 0;
      for (let iz = z0; iz <= z1; iz++) {
        for (let ix = x0; ix <= x1; ix++) {
          const d = Math.hypot(ix + 0.5 - wx, iz + 0.5 - wz);
          if (d > R) continue;
          const cx = Math.floor(ix / CHUNK_SIZE);
          const cz = Math.floor(iz / CHUNK_SIZE);
          const chunk = this.getChunk(cx, cz, tileCode !== 0);
          if (!chunk) continue;
          const lx = ix - cx * CHUNK_SIZE;
          const lz = iz - cz * CHUNK_SIZE;
          const idx = lz * CHUNK_SIZE + lx;
          if (chunk.t[idx] !== tileCode) {
            chunk.t[idx] = tileCode;
            markDirty(chunk, cx, cz, lx, lz);
            painted++;
          }
        }
      }
      if (!painted && R < 0.75) {
        const ix = clamp(Math.floor(wx), minX, maxX);
        const iz = clamp(Math.floor(wz), minZ, maxZ);
        const cx = Math.floor(ix / CHUNK_SIZE);
        const cz = Math.floor(iz / CHUNK_SIZE);
        const chunk = this.getChunk(cx, cz, tileCode !== 0);
        if (chunk) {
          const lx = ix - cx * CHUNK_SIZE;
          const lz = iz - cz * CHUNK_SIZE;
          const idx = lz * CHUNK_SIZE + lx;
          if (chunk.t[idx] !== tileCode) {
            chunk.t[idx] = tileCode;
            markDirty(chunk, cx, cz, lx, lz);
          }
        }
      }
      dirtyData.forEach((c) => {
        this.flushChunk(c.cx, c.cz);
      });
      return { dirtyChunks: Array.from(dirtyRender), dirty: dirtyData.size > 0 };
    }

    let targetY = 0;
    if (tool === 'flatten') {
      if (state && Number.isFinite(state.targetY)) {
        targetY = state.targetY;
      } else {
        targetY = this.sampleHeight(wx, wz);
        if (state && typeof state === 'object') state.targetY = targetY;
      }
    }

    const x0 = Math.max(minX, Math.floor(wx - R));
    const x1 = Math.min(maxX, Math.ceil(wx + R));
    const z0 = Math.max(minZ, Math.floor(wz - R));
    const z1 = Math.min(maxZ, Math.ceil(wz + R));

    let snap = null;
    const sw = x1 - x0 + 3;
    const sh = z1 - z0 + 3;
    if (tool === 'smooth') {
      snap = new Float32Array(sw * sh);
      for (let iz = z0 - 1; iz <= z1 + 1; iz++) {
        for (let ix = x0 - 1; ix <= x1 + 1; ix++) {
          snap[(iz - (z0 - 1)) * sw + (ix - (x0 - 1))] = this.getHeightAtGrid(ix, iz);
        }
      }
    }

    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const d = Math.hypot(ix - wx, iz - wz);
        if (d > R) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, d / R));
        const base = this.getBaseHeightAtGrid(ix, iz);
        const curDelta = this.getHeightDelta(ix, iz);
        const curH = base + curDelta;
        let nextH = curH;

        if (tool === 'raise') {
          nextH = curH + w * S * 0.5;
        } else if (tool === 'lower') {
          nextH = curH - w * S * 0.5;
        } else if (tool === 'flatten') {
          const factor = clamp(w * S * 0.65, 0, 1);
          nextH = curH + (targetY - curH) * factor;
        } else if (tool === 'smooth') {
          const sx = ix - (x0 - 1);
          const sz = iz - (z0 - 1);
          const avg = 0.25 * (
            snap[sz * sw + (sx - 1)] +
            snap[sz * sw + (sx + 1)] +
            snap[(sz - 1) * sw + sx] +
            snap[(sz + 1) * sw + sx]
          );
          const factor = clamp(w * S * 0.65, 0, 1);
          nextH = curH + (avg - curH) * factor;
        } else {
          continue;
        }

        nextH = clamp(nextH, minH, maxH);
        const nextQ = clamp(Math.round((nextH - base) * HEIGHT_QUANT), -32767, 32767);
        const cx = Math.floor(ix / CHUNK_SIZE);
        const cz = Math.floor(iz / CHUNK_SIZE);
        const lx = ix - cx * CHUNK_SIZE;
        const lz = iz - cz * CHUNK_SIZE;
        const idx = lz * CHUNK_SIZE + lx;
        const chunk = this.getChunk(cx, cz, nextQ !== 0);
        if (!chunk) continue;
        if (chunk.h[idx] !== nextQ) {
          chunk.h[idx] = nextQ;
          markDirty(chunk, cx, cz, lx, lz);
        }
      }
    }

    dirtyData.forEach((c) => {
      this.flushChunk(c.cx, c.cz);
    });
    return { dirtyChunks: Array.from(dirtyRender), dirty: dirtyData.size > 0 };
  }
}

// ---------------------------------------------------------------------------
// 5. Spherical Cube-Sphere PlanetField & Geodesic Math
// ---------------------------------------------------------------------------

// Faces: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z. u,v in [0, 1].
export function dirToFaceUV(nx, ny, nz) {
  const len = Math.hypot(nx, ny, nz);
  let x = 0, y = 1, z = 0;
  if (len > 1e-9) {
    x = nx / len;
    y = ny / len;
    z = nz / len;
  }
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face = 0;
  let sx = 0;
  let sy = 0;

  if (ax >= ay && ax >= az) {
    if (x >= 0) {
      face = 0;
      sx = -z / ax;
      sy = y / ax;
    } else {
      face = 1;
      sx = z / ax;
      sy = y / ax;
    }
  } else if (ay >= ax && ay >= az) {
    if (y >= 0) {
      face = 2;
      sx = x / ay;
      sy = -z / ay;
    } else {
      face = 3;
      sx = x / ay;
      sy = z / ay;
    }
  } else {
    if (z >= 0) {
      face = 4;
      sx = x / az;
      sy = y / az;
    } else {
      face = 5;
      sx = -x / az;
      sy = y / az;
    }
  }

  return {
    face,
    u: clamp(0.5 * (sx + 1), 0, 1),
    v: clamp(0.5 * (sy + 1), 0, 1),
  };
}

export function faceUVToDir(face, u, v) {
  const sx = 2 * clamp(u, 0, 1) - 1;
  const sy = 2 * clamp(v, 0, 1) - 1;
  let x = 0, y = 0, z = 0;
  switch (face | 0) {
    case 0: x = 1; y = sy; z = -sx; break;
    case 1: x = -1; y = sy; z = sx; break;
    case 2: x = sx; y = 1; z = -sy; break;
    case 3: x = sx; y = -1; z = sy; break;
    case 4: x = sx; y = sy; z = 1; break;
    default: x = -sx; y = sy; z = -1; break;
  }
  const len = Math.hypot(x, y, z) || 1;
  return { x: x / len, y: y / len, z: z / len };
}

export class PlanetField {
  constructor(opts, seedOverride) {
    this.radius = LIMITS.planetDefaultRadius || 18;
    this.res = 24;
    this.seed = 1337;
    this.seaLevel = 0;
    this.stride = 25;
    this.deltas = null;
    this.tiles = null;
    this._dirs = null;
    this._seamGroups = null;
    this.deserialize(opts || {}, seedOverride);
  }

  _initGrid(res) {
    this.res = Math.max(8, Math.min(LIMITS.planetMaxRes || 32, Math.round(res)));
    this.stride = this.res + 1;
    const vCount = 6 * this.stride * this.stride;
    this._dirs = new Float32Array(vCount * 3);
    const seamMap = new Map();

    for (let f = 0; f < 6; f++) {
      for (let iy = 0; iy < this.stride; iy++) {
        const v = iy / this.res;
        for (let ix = 0; ix < this.stride; ix++) {
          const u = ix / this.res;
          const idx = (f * this.stride + iy) * this.stride + ix;
          const d = faceUVToDir(f, u, v);
          this._dirs[idx * 3] = d.x;
          this._dirs[idx * 3 + 1] = d.y;
          this._dirs[idx * 3 + 2] = d.z;

          if (ix === 0 || ix === this.res || iy === 0 || iy === this.res) {
            const key = Math.round(d.x * 1e4) + ',' + Math.round(d.y * 1e4) + ',' + Math.round(d.z * 1e4);
            let list = seamMap.get(key);
            if (!list) {
              list = [];
              seamMap.set(key, list);
            }
            list.push(idx);
          }
        }
      }
    }

    const groups = [];
    seamMap.forEach((list) => {
      if (list.length > 1) groups.push(list);
    });
    this._seamGroups = groups;
  }

  deserialize(data, seedOverride) {
    const d = data && typeof data === 'object' ? data : {};
    this.radius = clamp(
      Number.isFinite(Number(d.radius)) ? Number(d.radius) : (LIMITS.planetDefaultRadius || 18),
      LIMITS.planetMinRadius || 10,
      LIMITS.planetMaxRadius || 36
    );
    const res = Number.isFinite(Number(d.res)) ? Math.round(Number(d.res)) : 24;
    this.seaLevel = Number.isFinite(Number(d.seaLevel)) ? clamp(Number(d.seaLevel), -8, 8) : 0;
    const rawSeed = seedOverride !== undefined ? seedOverride : d.seed;
    this.seed = Number.isFinite(Number(rawSeed)) ? (Number(rawSeed) >>> 0) : 1337;

    if (!this._dirs || this.res !== Math.max(8, Math.min(LIMITS.planetMaxRes || 32, res))) {
      this._initGrid(res);
    }

    const vCount = 6 * this.stride * this.stride;
    const cCount = 6 * this.res * this.res;
    this.deltas = typeof d.h === 'string' && d.h ? unpackInt16(d.h, vCount) : new Int16Array(vCount);
    this.tiles = typeof d.t === 'string' && d.t ? unpackUint8(d.t, cCount) : new Uint8Array(cCount);
    if (this.deltas.length !== vCount) this.deltas = new Int16Array(vCount);
    if (this.tiles.length !== cCount) this.tiles = new Uint8Array(cCount);
    this.syncSeams();
    return this;
  }

  serialize() {
    const out = {
      radius: this.radius,
      res: this.res,
    };
    if (this.seaLevel !== 0) out.seaLevel = this.seaLevel;
    if (hasNonZero(this.deltas)) out.h = packInt16(this.deltas);
    if (hasNonZero(this.tiles)) out.t = packUint8(this.tiles);
    return out;
  }

  syncSeams() {
    if (!this._seamGroups || !this.deltas) return;
    for (let g = 0; g < this._seamGroups.length; g++) {
      const grp = this._seamGroups[g];
      let sum = 0;
      for (let i = 0; i < grp.length; i++) sum += this.deltas[grp[i]];
      const avg = Math.round(sum / grp.length);
      for (let i = 0; i < grp.length; i++) this.deltas[grp[i]] = avg;
    }
  }

  vertexDir(face, iy, ix) {
    const idx = (face * this.stride + iy) * this.stride + ix;
    const base = idx * 3;
    return {
      x: this._dirs[base],
      y: this._dirs[base + 1],
      z: this._dirs[base + 2],
    };
  }

  vertexRadius(face, iy, ix) {
    const idx = (face * this.stride + iy) * this.stride + ix;
    const base = idx * 3;
    const dx = this._dirs[base];
    const dy = this._dirs[base + 1];
    const dz = this._dirs[base + 2];
    return this.radius + this.baseElevation(dx, dy, dz) + this.deltas[idx] / HEIGHT_QUANT;
  }

  cellTile(face, iy, ix) {
    const idx = (face * this.res + iy) * this.res + ix;
    const code = this.tiles[idx];
    if (code > 0) {
      const name = indexToTile(code);
      if (name) return name;
    }
    const d = faceUVToDir(face, (ix + 0.5) / this.res, (iy + 0.5) / this.res);
    return this.sampleBiome(d.x, d.y, d.z, true);
  }

  baseElevation(nx, ny, nz) {
    const len = Math.hypot(nx, ny, nz);
    let x = 0, y = 1, z = 0;
    if (len > 1e-9) {
      x = nx / len;
      y = ny / len;
      z = nz / len;
    }
    const n = fbm3D(x * 2.1, y * 2.1, z * 2.1, this.seed, 4);
    const ridge = fbm3D(x * 4.4 + 11.3, y * 4.4 - 7.1, z * 4.4 + 3.7, (this.seed + 503) | 0, 2);
    return n * 1.45 + ridge * 0.3;
  }

  sampleDelta(nx, ny, nz) {
    const uv = dirToFaceUV(nx, ny, nz);
    const fx = uv.u * this.res;
    const fy = uv.v * this.res;
    const ix = Math.min(this.res - 1, Math.floor(fx));
    const iy = Math.min(this.res - 1, Math.floor(fy));
    const tx = fx - ix;
    const ty = fy - iy;
    const base = uv.face * this.stride;
    const i00 = (base + iy) * this.stride + ix;
    const i10 = i00 + 1;
    const i01 = i00 + this.stride;
    const i11 = i01 + 1;
    const d00 = this.deltas[i00] / HEIGHT_QUANT;
    const d10 = this.deltas[i10] / HEIGHT_QUANT;
    const d01 = this.deltas[i01] / HEIGHT_QUANT;
    const d11 = this.deltas[i11] / HEIGHT_QUANT;
    const d0 = d00 + (d10 - d00) * tx;
    const d1 = d01 + (d11 - d01) * tx;
    return d0 + (d1 - d0) * ty;
  }

  sampleElevation(nx, ny, nz) {
    return this.baseElevation(nx, ny, nz) + this.sampleDelta(nx, ny, nz);
  }

  sampleRadius(nx, ny, nz) {
    return this.radius + this.sampleElevation(nx, ny, nz);
  }

  sampleBiome(nx, ny, nz, skipTileLookup) {
    const len = Math.hypot(nx, ny, nz);
    let x = 0, y = 1, z = 0;
    if (len > 1e-9) {
      x = nx / len;
      y = ny / len;
      z = nz / len;
    }

    if (!skipTileLookup) {
      const uv = dirToFaceUV(x, y, z);
      const ix = Math.min(this.res - 1, Math.floor(uv.u * this.res));
      const iy = Math.min(this.res - 1, Math.floor(uv.v * this.res));
      const code = this.tiles[(uv.face * this.res + iy) * this.res + ix];
      if (code > 0) {
        const name = indexToTile(code);
        if (name) return name;
      }
    }

    const elev = this.sampleElevation(x, y, z);
    if (elev < this.seaLevel - 0.15) return 'water';
    if (elev < this.seaLevel + 0.08) return 'sand';
    if (elev > this.seaLevel + 1.1) return 'snow';
    if (elev > this.seaLevel + 0.68) return 'stone';
    const moist = fbm3D(x * 2.5 + 31, y * 2.5 - 17, z * 2.5 + 9, (this.seed + 997) | 0, 2);
    if (moist < -0.35) return 'sand';
    return 'grass';
  }

  sculpt(hitDir, brush, state) {
    brush = brush || {};
    const tool = brush.tool || 'raise';
    const hxRaw = Array.isArray(hitDir) ? hitDir[0] : (hitDir ? hitDir.x : 0);
    const hyRaw = Array.isArray(hitDir) ? hitDir[1] : (hitDir ? hitDir.y : 1);
    const hzRaw = Array.isArray(hitDir) ? hitDir[2] : (hitDir ? hitDir.z : 0);
    const hLen = Math.hypot(hxRaw, hyRaw, hzRaw);
    const hx = hLen > 1e-8 ? hxRaw / hLen : 0;
    const hy = hLen > 1e-8 ? hyRaw / hLen : 1;
    const hz = hLen > 1e-8 ? hzRaw / hLen : 0;

    const R = clamp(Number.isFinite(Number(brush.radius)) ? Number(brush.radius) : 2.5, 0.5, 16);
    const S = clamp(Number.isFinite(Number(brush.strength)) ? Number(brush.strength) : 0.5, 0.05, 4);
    const angR = Math.min(Math.PI, R / Math.max(1, this.radius));
    const cosMax = Math.cos(angR);

    if (tool === 'biome') {
      const code = tileToIndex(brush.tile || 'grass');
      let changed = false;
      for (let f = 0; f < 6; f++) {
        for (let iy = 0; iy < this.res; iy++) {
          for (let ix = 0; ix < this.res; ix++) {
            const d = faceUVToDir(f, (ix + 0.5) / this.res, (iy + 0.5) / this.res);
            if (d.x * hx + d.y * hy + d.z * hz >= cosMax) {
              const ci = (f * this.res + iy) * this.res + ix;
              if (this.tiles[ci] !== code) {
                this.tiles[ci] = code;
                changed = true;
              }
            }
          }
        }
      }
      if (!changed) {
        const uv = dirToFaceUV(hx, hy, hz);
        const ix = Math.min(this.res - 1, Math.floor(uv.u * this.res));
        const iy = Math.min(this.res - 1, Math.floor(uv.v * this.res));
        const ci = (uv.face * this.res + iy) * this.res + ix;
        if (this.tiles[ci] !== code) {
          this.tiles[ci] = code;
          changed = true;
        }
      }
      return { dirty: changed };
    }

    let targetY = 0;
    if (tool === 'flatten') {
      if (state && Number.isFinite(state.targetY)) {
        targetY = state.targetY;
      } else {
        targetY = this.sampleElevation(hx, hy, hz);
        if (state && typeof state === 'object') state.targetY = targetY;
      }
    }

    const vCount = 6 * this.stride * this.stride;
    let snap = null;
    if (tool === 'smooth') {
      snap = new Float32Array(vCount);
      for (let i = 0; i < vCount; i++) {
        const b = i * 3;
        snap[i] = this.baseElevation(this._dirs[b], this._dirs[b + 1], this._dirs[b + 2]) + this.deltas[i] / HEIGHT_QUANT;
      }
    }

    const minE = -this.radius * 0.4;
    const maxE = this.radius * 0.6;
    const touched = [];
    let bestIdx = -1;
    let bestDot = -2;

    for (let i = 0; i < vCount; i++) {
      const b = i * 3;
      const dot = this._dirs[b] * hx + this._dirs[b + 1] * hy + this._dirs[b + 2] * hz;
      if (dot > bestDot) {
        bestDot = dot;
        bestIdx = i;
      }
      if (dot >= cosMax) {
        const ang = Math.acos(clamp(dot, -1, 1));
        const dist = ang * this.radius;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, dist / R));
        touched.push(i, w);
      }
    }

    if (!touched.length && bestIdx >= 0) {
      touched.push(bestIdx, 1);
      if (this._seamGroups) {
        for (let g = 0; g < this._seamGroups.length; g++) {
          const grp = this._seamGroups[g];
          if (grp.indexOf(bestIdx) >= 0) {
            for (let k = 0; k < grp.length; k++) {
              if (grp[k] !== bestIdx) touched.push(grp[k], 1);
            }
            break;
          }
        }
      }
    }

    let changed = false;
    const stepUV = 1 / this.res;
    const stepAng = stepUV * Math.PI * 0.5;
    const smoothOut = tool === 'smooth' ? [] : null;
    const sampleSnap = tool === 'smooth' ? (dir) => {
      const uv = dirToFaceUV(dir.x, dir.y, dir.z);
      const fx = uv.u * this.res;
      const fy = uv.v * this.res;
      const sx = Math.min(this.res - 1, Math.floor(fx));
      const sy = Math.min(this.res - 1, Math.floor(fy));
      const tx = fx - sx;
      const ty = fy - sy;
      const b0 = uv.face * this.stride;
      const i00 = (b0 + sy) * this.stride + sx;
      const v0 = snap[i00] + (snap[i00 + 1] - snap[i00]) * tx;
      const v1 = snap[i00 + this.stride] + (snap[i00 + this.stride + 1] - snap[i00 + this.stride]) * tx;
      return v0 + (v1 - v0) * ty;
    } : null;
    for (let ti = 0; ti < touched.length; ti += 2) {
      const i = touched[ti];
      const w = touched[ti + 1];
      const b = i * 3;
      const dx = this._dirs[b];
      const dy = this._dirs[b + 1];
      const dz = this._dirs[b + 2];
      const base = this.baseElevation(dx, dy, dz);
      const cur = base + this.deltas[i] / HEIGHT_QUANT;
      let next = cur;

      if (tool === 'raise') {
        next = cur + w * S * 0.45;
      } else if (tool === 'lower') {
        next = cur - w * S * 0.45;
      } else if (tool === 'flatten') {
        next = cur + (targetY - cur) * clamp(w * S * 0.65, 0, 1);
      } else if (tool === 'smooth') {
        const ref = Math.abs(dy) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
        const c1 = cross3(ref.x, ref.y, ref.z, dx, dy, dz);
        const t1 = norm3(c1.x, c1.y, c1.z, 1, 0, 0);
        const c2 = cross3(dx, dy, dz, t1.x, t1.y, t1.z);
        const t2 = norm3(c2.x, c2.y, c2.z, 0, 0, 1);
        const d1 = { x: dx + t1.x * stepAng, y: dy + t1.y * stepAng, z: dz + t1.z * stepAng };
        const d2 = { x: dx - t1.x * stepAng, y: dy - t1.y * stepAng, z: dz - t1.z * stepAng };
        const d3 = { x: dx + t2.x * stepAng, y: dy + t2.y * stepAng, z: dz + t2.z * stepAng };
        const d4 = { x: dx - t2.x * stepAng, y: dy - t2.y * stepAng, z: dz - t2.z * stepAng };
        const avg = 0.25 * (sampleSnap(d1) + sampleSnap(d2) + sampleSnap(d3) + sampleSnap(d4));
        next = snap[i] + (avg - snap[i]) * clamp(w * S * 0.65, 0, 1);
      } else {
        continue;
      }

      next = clamp(next, minE, maxE);
      const q = clamp(Math.round((next - base) * HEIGHT_QUANT), -32767, 32767);
      if (smoothOut) {
        smoothOut.push(i, q);
      } else if (this.deltas[i] !== q) {
        this.deltas[i] = q;
        changed = true;
      }
    }
    if (smoothOut) {
      for (let si = 0; si < smoothOut.length; si += 2) {
        const idx = smoothOut[si];
        const q = smoothOut[si + 1];
        if (this.deltas[idx] !== q) {
          this.deltas[idx] = q;
          changed = true;
        }
      }
    }

    if (changed) this.syncSeams();
    return { dirty: changed };
  }
}

// ---------------------------------------------------------------------------
// 6. Parallel Transport & Geodesic Planet Kinematics
// ---------------------------------------------------------------------------

function norm3(x, y, z, fx, fy, fz) {
  const len = Math.hypot(x, y, z);
  if (len > 1e-8) return { x: x / len, y: y / len, z: z / len };
  return { x: fx === undefined ? 0 : fx, y: fy === undefined ? 1 : fy, z: fz === undefined ? 0 : fz };
}

function cross3(ax, ay, az, bx, by, bz) {
  return {
    x: ay * bz - az * by,
    y: az * bx - ax * bz,
    z: ax * by - ay * bx,
  };
}

// Supports both rodriguesRotate(vObj, axisObj, theta) and rodriguesRotate(vx, vy, vz, ax, ay, az, theta).
export function rodriguesRotate(vx, vy, vz, ax, ay, az, theta) {
  let x, y, z, kx, ky, kz, ang;
  if (typeof vx === 'object' && vx !== null) {
    x = vx.x || 0;
    y = vx.y || 0;
    z = vx.z || 0;
    const axis = vy || { x: 0, y: 1, z: 0 };
    kx = axis.x || 0;
    ky = axis.y || 0;
    kz = axis.z || 0;
    ang = Number(vz) || 0;
  } else {
    x = vx || 0;
    y = vy || 0;
    z = vz || 0;
    kx = ax || 0;
    ky = ay || 0;
    kz = az || 0;
    ang = Number(theta) || 0;
  }
  const kLen = Math.hypot(kx, ky, kz);
  if (kLen < 1e-9 || Math.abs(ang) < 1e-12) {
    return { x, y, z };
  }
  kx /= kLen;
  ky /= kLen;
  kz /= kLen;

  const cosT = Math.cos(ang);
  const sinT = Math.sin(ang);
  const dot = kx * x + ky * y + kz * z;
  const cx = ky * z - kz * y;
  const cy = kz * x - kx * z;
  const cz = kx * y - ky * x;
  const oneMinus = 1 - cosT;

  return {
    x: x * cosT + cx * sinT + kx * dot * oneMinus,
    y: y * cosT + cy * sinT + ky * dot * oneMinus,
    z: z * cosT + cz * sinT + kz * dot * oneMinus,
  };
}

function orthogonalize(vec, up) {
  if (!vec) {
    const ref = Math.abs(up.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const c = cross3(ref.x, ref.y, ref.z, up.x, up.y, up.z);
    return norm3(c.x, c.y, c.z, 0, 0, 1);
  }
  const d = (vec.x || 0) * up.x + (vec.y || 0) * up.y + (vec.z || 0) * up.z;
  const tx = (vec.x || 0) - up.x * d;
  const ty = (vec.y || 0) - up.y * d;
  const tz = (vec.z || 0) - up.z * d;
  const len = Math.hypot(tx, ty, tz);
  if (len > 1e-6) return { x: tx / len, y: ty / len, z: tz / len };
  const ref = Math.abs(up.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const c = cross3(ref.x, ref.y, ref.z, up.x, up.y, up.z);
  return norm3(c.x, c.y, c.z, 0, 0, 1);
}

export function planetStep(pos, step, fwd, radiusHint) {
  const px = pos ? (pos.x || 0) : 0;
  const py = pos ? (pos.y || 0) : 0;
  const pz = pos ? (pos.z || 0) : 0;
  const r = Math.hypot(px, py, pz) || radiusHint || (LIMITS.planetDefaultRadius || 18);
  const oldUp = Math.hypot(px, py, pz) > 1e-8
    ? { x: px / r, y: py / r, z: pz / r }
    : { x: 0, y: 1, z: 0 };

  const sx = step ? (step.x || 0) : 0;
  const sy = step ? (step.y || 0) : 0;
  const sz = step ? (step.z || 0) : 0;
  const dot = sx * oldUp.x + sy * oldUp.y + sz * oldUp.z;
  const tx = sx - oldUp.x * dot;
  const ty = sy - oldUp.y * dot;
  const tz = sz - oldUp.z * dot;
  const L = Math.hypot(tx, ty, tz);

  if (L <= 1e-7) {
    return {
      pos: { x: oldUp.x * r, y: oldUp.y * r, z: oldUp.z * r },
      up: oldUp,
      fwd: orthogonalize(fwd, oldUp),
      theta: 0,
      axis: { x: 0, y: 1, z: 0 },
    };
  }

  const rawAxis = cross3(oldUp.x, oldUp.y, oldUp.z, tx, ty, tz);
  let axis;
  const rawLen = Math.hypot(rawAxis.x, rawAxis.y, rawAxis.z);
  if (rawLen > 1e-8) {
    axis = { x: rawAxis.x / rawLen, y: rawAxis.y / rawLen, z: rawAxis.z / rawLen };
  } else {
    const fallbackRef = Math.abs(oldUp.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const fbCross = cross3(oldUp.x, oldUp.y, oldUp.z, fallbackRef.x, fallbackRef.y, fallbackRef.z);
    axis = norm3(fbCross.x, fbCross.y, fbCross.z, 1, 0, 0);
  }
  const theta = L / r;

  const newUpRaw = rodriguesRotate(oldUp, axis, theta);
  const newUp = norm3(newUpRaw.x, newUpRaw.y, newUpRaw.z, oldUp.x, oldUp.y, oldUp.z);

  const curFwd = fwd ? orthogonalize(fwd, oldUp) : { x: tx / L, y: ty / L, z: tz / L };
  const rotFwd = rodriguesRotate(curFwd, axis, theta);
  const newFwd = orthogonalize(rotFwd, newUp);

  return {
    pos: { x: newUp.x * r, y: newUp.y * r, z: newUp.z * r },
    up: newUp,
    fwd: newFwd,
    theta,
    axis,
  };
}

export function tangentBasisFromCam(up, camForward, camUp, fallbackFwd) {
  const u = norm3(up ? up.x : 0, up ? up.y : 1, up ? up.z : 0, 0, 1, 0);
  let fx = 0, fy = 0, fz = 0;
  let found = false;

  if (camForward) {
    const d = (camForward.x || 0) * u.x + (camForward.y || 0) * u.y + (camForward.z || 0) * u.z;
    fx = (camForward.x || 0) - u.x * d;
    fy = (camForward.y || 0) - u.y * d;
    fz = (camForward.z || 0) - u.z * d;
    if (Math.hypot(fx, fy, fz) > 1e-4) found = true;
  }
  if (!found && camUp) {
    const d = (camUp.x || 0) * u.x + (camUp.y || 0) * u.y + (camUp.z || 0) * u.z;
    fx = (camUp.x || 0) - u.x * d;
    fy = (camUp.y || 0) - u.y * d;
    fz = (camUp.z || 0) - u.z * d;
    if (Math.hypot(fx, fy, fz) > 1e-4) found = true;
  }

  const forward = found ? norm3(fx, fy, fz, 0, 0, -1) : orthogonalize(fallbackFwd, u);
  const rightRaw = cross3(forward.x, forward.y, forward.z, u.x, u.y, u.z);
  const right = norm3(rightRaw.x, rightRaw.y, rightRaw.z, 1, 0, 0);

  return { forward, right, up: u };
}

export function expMapFlatToPlanet(x, z, radius) {
  const R = Number.isFinite(Number(radius)) && Number(radius) > 0 ? Number(radius) : (LIMITS.planetDefaultRadius || 18);
  const px = Number(x) || 0;
  const pz = Number(z) || 0;
  const d = Math.hypot(px, pz);
  if (d < 1e-8) return { x: 0, y: R, z: 0 };
  const maxTheta = Math.PI - 0.12;
  const knee = maxTheta * 0.75;
  const span = maxTheta - knee;
  const rawTheta = d / R;
  const theta = rawTheta > knee
    ? knee + span * ((rawTheta - knee) / (span + (rawTheta - knee)))
    : rawTheta;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const ux = px / d;
  const uz = pz / d;
  return {
    x: R * sinT * ux,
    y: R * cosT,
    z: R * sinT * uz,
  };
}
