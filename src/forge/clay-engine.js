// Sculptable SDF Clay Engine for SoulCode Creature Forge.
// Reuses restoreVolume() & meshVolume() from ../clai-loader.js (zero duplicated marching tetrahedra).
// Chrome 61 / ES2017 safe, Node-safe, zero external URLs or eval.

import { restoreVolume, meshVolume } from '../clai-loader.js';
import { deflateRaw, inflateRaw, base64UrlEncode, base64UrlDecode } from '../codec.js';
import { FORGE_LIMITS, CLAY_STARTERS, CLAY_TOOLS, CLAY_STAMPS, FLIP_PROJECTIONS } from '../contracts.js';

export const DEFAULT_CLAY_PALETTE = [
  '#ff9ec4', // mochi pink
  '#fff5e8', // cream
  '#6ee7d8', // mint cyan
  '#ffd166', // butter yellow
  '#a78bfa', // lavender
  '#ff7b5c', // coral
  '#69b8ff', // sky blue
  '#7ee081', // leaf green
  '#f4a261', // apricot
  '#e76f51', // terracotta
  '#9fb4c8', // steel
  '#52657a', // slate
  '#352f44', // ink dark
  '#8d5b4c', // cocoa
  '#f7aef8', // lilac
  '#ffffff', // pure white
];

const CLAY_EXTENT = 1.6;
// Narrow-band SDF quantization (+/-0.55 covers ~5 full voxel steps on each side of the surface
// at 4x higher precision while letting empty air & deep interior compress to tiny DEFLATE runs).
const SDF_ENCODE_SCALE = 0.55;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v, lo, hi, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  const r = Math.round(n);
  return r < lo ? lo : r > hi ? hi : r;
}

export function hexToRgb255(color) {
  if (Array.isArray(color) && color.length >= 3) {
    return [
      clampInt(color[0], 0, 255, 255),
      clampInt(color[1], 0, 255, 158),
      clampInt(color[2], 0, 255, 196),
    ];
  }
  if (typeof color === 'string') {
    const s = color.trim();
    const m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6) {
      const n = parseInt(m6[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3) {
      const h = m3[1];
      return [
        parseInt(h.charAt(0) + h.charAt(0), 16),
        parseInt(h.charAt(1) + h.charAt(1), 16),
        parseInt(h.charAt(2) + h.charAt(2), 16),
      ];
    }
  }
  return [255, 158, 196];
}

function rgb255ToHex(r, g, b) {
  const rr = ('0' + clampInt(r, 0, 255, 0).toString(16)).slice(-2);
  const gg = ('0' + clampInt(g, 0, 255, 0).toString(16)).slice(-2);
  const bb = ('0' + clampInt(b, 0, 255, 0).toString(16)).slice(-2);
  return '#' + rr + gg + bb;
}

function normalizePalette(paletteInput) {
  const out = [];
  if (typeof paletteInput === 'string' && /^#[0-9a-f]{6}$/i.test(paletteInput.trim())) {
    out.push(paletteInput.trim().toLowerCase());
  } else if (Array.isArray(paletteInput)) {
    for (let i = 0; i < paletteInput.length && out.length < FORGE_LIMITS.maxClayPalette; i++) {
      const c = paletteInput[i];
      if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim())) {
        const hex = c.trim().toLowerCase();
        if (out.indexOf(hex) < 0) out.push(hex);
      }
    }
  }
  for (let i = 0; i < DEFAULT_CLAY_PALETTE.length && out.length < FORGE_LIMITS.maxClayPalette; i++) {
    if (out.indexOf(DEFAULT_CLAY_PALETTE[i]) < 0) {
      out.push(DEFAULT_CLAY_PALETTE[i]);
    }
  }
  return out;
}

// ---------- SDF Primitives & Smooth Booleans ----------

function smin(a, b, k) {
  if (k <= 0.0001) return a < b ? a : b;
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

function smax(a, b, k) {
  return -smin(-a, -b, k);
}

function sdSphere(px, py, pz, cx, cy, cz, r) {
  return Math.hypot(px - cx, py - cy, pz - cz) - r;
}

function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
  const dx = (px - cx) / rx;
  const dy = (py - cy) / ry;
  const dz = (pz - cz) / rz;
  const k0 = Math.hypot(dx, dy, dz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(dx / rx, dy / ry, dz / rz);
  return (k0 * (k0 - 1)) / Math.max(k1, 1e-6);
}

function sdCapsule(px, py, pz, ax, ay, az, bx, by, bz, r) {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baDot = bax * bax + bay * bay + baz * baz;
  const h = baDot > 1e-8 ? clamp((pax * bax + pay * bay + paz * baz) / baDot, 0, 1) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdRoundBox(px, py, pz, cx, cy, cz, bx, by, bz, r) {
  const qx = Math.abs(px - cx) - bx;
  const qy = Math.abs(py - cy) - by;
  const qz = Math.abs(pz - cz) - bz;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  const outside = Math.hypot(ox, oy, oz);
  const inside = Math.min(Math.max(qx, qy, qz), 0);
  return outside + inside - r;
}

function evalStarter(starterId, x, y, z) {
  const ax = Math.abs(x);
  if (starterId === 'orb') {
    const body = sdSphere(x, y, z, 0, 0, 0, 0.86);
    const cheeks = sdEllipsoid(ax, y, z, 0.42, -0.06, 0.32, 0.28, 0.22, 0.25);
    return { d: smin(body, cheeks, 0.16), accent: 0 };
  }
  if (starterId === 'blob') {
    const base = sdEllipsoid(x, y, z, 0, -0.32, 0, 0.92, 0.62, 0.86);
    const dome = sdSphere(x, y, z, 0, 0.28, 0.04, 0.62);
    const nub = sdSphere(ax, y, z, 0.34, 0.78, 0.02, 0.22);
    let d = smin(base, dome, 0.28);
    d = smin(d, nub, 0.16);
    d = smax(d, -0.92 - y, 0.12);
    return { d: d, accent: nub < base ? 1 : 0 };
  }
  if (starterId === 'chibi') {
    // Rounded Chibi Clai Bunny: plump cheeks, tall curved ears, soft belly, stubby rounded limbs & fluffy tail
    const head = sdEllipsoid(x, y, z, 0, 0.38, 0.02, 0.60, 0.50, 0.52);
    const cheeks = sdEllipsoid(ax, y, z, 0.25, 0.25, 0.21, 0.22, 0.17, 0.20);
    const earLow = sdCapsule(ax, y, z, 0.25, 0.74, -0.01, 0.33, 1.06, -0.04, 0.14);
    const earTop = sdCapsule(ax, y, z, 0.33, 1.06, -0.04, 0.37, 1.32, 0.01, 0.125);
    const ear = smin(earLow, earTop, 0.06);
    const torso = sdEllipsoid(x, y, z, 0, -0.35, 0, 0.45, 0.44, 0.40);
    const arm = sdCapsule(ax, y, z, 0.36, -0.25, 0.02, 0.64, -0.50, 0.10, 0.14);
    const leg = sdCapsule(ax, y, z, 0.21, -0.66, 0.02, 0.23, -0.96, 0.05, 0.155);
    const foot = sdEllipsoid(ax, y, z, 0.23, -0.98, 0.14, 0.16, 0.12, 0.22);
    const tail = sdSphere(x, y, z, 0, -0.52, -0.40, 0.16);
    let d = smin(head, cheeks, 0.12);
    d = smin(d, torso, 0.12);
    d = smin(d, ear, 0.10);
    d = smin(d, arm, 0.06);
    d = smin(d, smin(leg, foot, 0.08), 0.09);
    d = smin(d, tail, 0.08);
    const isBelly = sdSphere(x, y, z, 0, -0.37, 0.28, 0.28) < 0.02;
    const isInnerEar = ear < 0.03 && z > 0.02 && y > 0.78 && ax > 0.18;
    const isTail = tail < 0.03 && z < -0.34;
    return { d: d, accent: (isBelly || isInnerEar || isTail) ? 1 : 0 };
  }
  if (starterId === 'pet') {
    const body = sdCapsule(x, y, z, 0, -0.18, -0.42, 0, -0.14, 0.36, 0.42);
    const head = sdSphere(x, y, z, 0, 0.34, 0.52, 0.46);
    const snout = sdEllipsoid(x, y, z, 0, 0.22, 0.88, 0.22, 0.16, 0.20);
    const ear = sdCapsule(ax, y, z, 0.32, 0.66, 0.46, 0.44, 0.36, 0.42, 0.14);
    const frontLeg = sdCapsule(ax, y, z, 0.26, -0.40, 0.32, 0.26, -0.92, 0.36, 0.14);
    const backLeg = sdCapsule(ax, y, z, 0.26, -0.40, -0.38, 0.26, -0.92, -0.42, 0.15);
    const tail = sdCapsule(x, y, z, 0, 0.02, -0.70, 0, 0.42, -0.98, 0.12);
    let d = smin(body, head, 0.16);
    d = smin(d, snout, 0.12);
    d = smin(d, ear, 0.10);
    d = smin(d, frontLeg, 0.08);
    d = smin(d, backLeg, 0.08);
    d = smin(d, tail, 0.10);
    return { d: d, accent: snout < 0.05 || ear < 0.02 ? 1 : 0 };
  }
  if (starterId === 'robot') {
    const head = sdRoundBox(x, y, z, 0, 0.52, 0, 0.44, 0.36, 0.38, 0.12);
    const ant = sdCapsule(ax, y, z, 0.24, 0.88, 0, 0.28, 1.16, 0, 0.07);
    const body = sdRoundBox(x, y, z, 0, -0.24, 0, 0.40, 0.38, 0.32, 0.10);
    const arm = sdCapsule(ax, y, z, 0.54, -0.06, 0, 0.72, -0.48, 0.06, 0.13);
    const leg = sdRoundBox(ax, y, z, 0.24, -0.84, 0.02, 0.14, 0.22, 0.18, 0.06);
    let d = smin(head, body, 0.06);
    d = smin(d, ant, 0.05);
    d = smin(d, arm, 0.06);
    d = smin(d, leg, 0.06);
    const isVisor = z > 0.28 && y > 0.34 && y < 0.70 && ax < 0.42;
    return { d: d, accent: isVisor ? 2 : 0 };
  }
  // 'ghost'
  const dome = sdSphere(x, y, z, 0, 0.36, 0, 0.62);
  const skirtR = 0.60 + 0.12 * clamp((0.2 - y) / 1.1, 0, 1);
  const wave = 0.12 * Math.sin(Math.atan2(z, x) * 5);
  const radial = Math.hypot(x, z) - skirtR;
  const skirt = Math.max(radial, Math.max(y - 0.36, -0.86 + wave - y));
  const arm = sdCapsule(ax, y, z, 0.48, 0.06, 0.06, 0.86, 0.18, 0.22, 0.16);
  let d = smin(dome, skirt, 0.14);
  d = smin(d, arm, 0.12);
  return { d: d, accent: 0 };
}

export function createClayVolume(starterId, gridSize, paletteInput) {
  const starter = CLAY_STARTERS.indexOf(starterId) >= 0 ? starterId : 'chibi';
  const n = clampInt(gridSize, FORGE_LIMITS.minClayGrid, FORGE_LIMITS.maxClayGrid, FORGE_LIMITS.defaultClayGrid);
  const palette = normalizePalette(paletteInput);
  const rgb0 = hexToRgb255(palette[0]);
  const rgb1 = hexToRgb255(palette[1] || '#fff5e8');
  const rgb2 = hexToRgb255(palette[2] || '#6ee7d8');

  const count = n * n * n;
  const values = new Float32Array(count);
  const pigment = new Uint8Array(count * 3);
  const extent = CLAY_EXTENT;
  const origin = [-extent, -extent, -extent];
  const step = (extent * 2) / (n - 1);
  const nn = n * n;

  for (let iz = 0; iz < n; iz++) {
    const pz = origin[2] + iz * step;
    for (let iy = 0; iy < n; iy++) {
      const py = origin[1] + iy * step;
      for (let ix = 0; ix < n; ix++) {
        const px = origin[0] + ix * step;
        const idx = ix + iy * n + iz * nn;
        const res = evalStarter(starter, px, py, pz);
        values[idx] = res.d;
        const rgb = res.accent === 2 ? rgb2 : res.accent === 1 ? rgb1 : rgb0;
        pigment[idx * 3] = rgb[0];
        pigment[idx * 3 + 1] = rgb[1];
        pigment[idx * 3 + 2] = rgb[2];
      }
    }
  }

  const field = restoreVolume({
    extent: extent,
    size: [n, n, n],
    origin: origin,
    step: step,
    encloseBoundary: false,
    values: values,
    pigment: pigment,
  });

  field.gridSize = n;
  field.starter = starter;
  field.palette = palette;
  field.baseColor = palette[0];
  return field;
}

// ---------- Chunk Dirty Tracking & Stamp SDF ----------

function markDirtyBbox(field, x0, y0, z0, x1, y1, z1) {
  const cxCount = field.chunks[0];
  const cyCount = field.chunks[1];
  const czCount = field.chunks[2];
  // Shared boundary sample at multiple of 8 belongs to both chunk c-1 and c.
  const cx0 = clamp(Math.floor((x0 - 1) / 8), 0, cxCount - 1);
  const cy0 = clamp(Math.floor((y0 - 1) / 8), 0, cyCount - 1);
  const cz0 = clamp(Math.floor((z0 - 1) / 8), 0, czCount - 1);
  const cx1 = clamp(Math.floor(x1 / 8), 0, cxCount - 1);
  const cy1 = clamp(Math.floor(y1 / 8), 0, cyCount - 1);
  const cz1 = clamp(Math.floor(z1 / 8), 0, czCount - 1);
  for (let cz = cz0; cz <= cz1; cz++) {
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        field.dirty[cx + cy * cxCount + cz * cxCount * cyCount] = 1;
      }
    }
  }
}

function evalStampSdf(stampId, lx, ly, lz, r) {
  // Local coordinates centered at stroke point, scaled by r.
  if (stampId === 'ear') {
    return sdCapsule(lx, ly, lz, 0, -r * 0.25, 0, 0, r * 0.75, 0, r * 0.36);
  }
  if (stampId === 'horn') {
    const base = sdCapsule(lx, ly, lz, 0, -r * 0.2, 0, r * 0.15, r * 0.85, -r * 0.15, r * 0.24);
    const tip = sdSphere(lx, ly, lz, r * 0.18, r * 0.9, -r * 0.18, r * 0.14);
    return smin(base, tip, r * 0.12);
  }
  if (stampId === 'tail') {
    const seg1 = sdCapsule(lx, ly, lz, 0, 0, 0, 0, r * 0.3, -r * 0.65, r * 0.24);
    const seg2 = sdCapsule(lx, ly, lz, 0, r * 0.3, -r * 0.65, 0, r * 0.72, -r * 0.85, r * 0.18);
    return smin(seg1, seg2, r * 0.12);
  }
  if (stampId === 'wing') {
    const main = sdEllipsoid(lx, ly, lz, 0, r * 0.1, -r * 0.1, r * 0.85, r * 0.45, r * 0.16);
    const tip = sdEllipsoid(lx, ly, lz, r * 0.38, r * 0.36, -r * 0.14, r * 0.45, r * 0.24, r * 0.12);
    return smin(main, tip, r * 0.15);
  }
  if (stampId === 'snout') {
    const muzzle = sdEllipsoid(lx, ly, lz, 0, 0, r * 0.2, r * 0.52, r * 0.38, r * 0.48);
    const nose = sdSphere(lx, ly, lz, 0, r * 0.12, r * 0.66, r * 0.16);
    return smin(muzzle, nose, r * 0.10);
  }
  // 'paw'
  const palm = sdEllipsoid(lx, ly, lz, 0, 0, 0, r * 0.48, r * 0.32, r * 0.52);
  const toeM = sdSphere(lx, ly, lz, 0, -r * 0.05, r * 0.48, r * 0.18);
  const toeS = sdSphere(Math.abs(lx), ly, lz, r * 0.26, -r * 0.05, r * 0.40, r * 0.16);
  return smin(palm, smin(toeM, toeS, r * 0.08), r * 0.10);
}

function captureBox(field, x0, y0, z0, x1, y1, z1) {
  const nx = field.size[0];
  const ny = field.size[1];
  const nn = nx * ny;
  const dx = x1 - x0 + 1;
  const dy = y1 - y0 + 1;
  const dz = z1 - z0 + 1;
  const total = dx * dy * dz;
  const vals = new Float32Array(total);
  const pigs = new Uint8Array(total * 3);
  let k = 0;
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = x + y * nx + z * nn;
        vals[k] = field.values[idx];
        pigs[k * 3] = field.pigment[idx * 3];
        pigs[k * 3 + 1] = field.pigment[idx * 3 + 1];
        pigs[k * 3 + 2] = field.pigment[idx * 3 + 2];
        k++;
      }
    }
  }
  return { values: vals, pigment: pigs };
}

function restoreBox(field, bbox, vals, pigs) {
  const x0 = bbox[0];
  const y0 = bbox[1];
  const z0 = bbox[2];
  const x1 = bbox[3];
  const y1 = bbox[4];
  const z1 = bbox[5];
  const nx = field.size[0];
  const ny = field.size[1];
  const nn = nx * ny;
  let k = 0;
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = x + y * nx + z * nn;
        field.values[idx] = vals[k];
        field.pigment[idx * 3] = pigs[k * 3];
        field.pigment[idx * 3 + 1] = pigs[k * 3 + 1];
        field.pigment[idx * 3 + 2] = pigs[k * 3 + 2];
        k++;
      }
    }
  }
  markDirtyBbox(field, x0, y0, z0, x1, y1, z1);
}

function sampleTrilinear(values, nx, ny, nz, fx, fy, fz) {
  const cx = clamp(fx, 0, nx - 1.0001);
  const cy = clamp(fy, 0, ny - 1.0001);
  const cz = clamp(fz, 0, nz - 1.0001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const z0 = Math.floor(cz);
  const x1 = Math.min(nx - 1, x0 + 1);
  const y1 = Math.min(ny - 1, y0 + 1);
  const z1 = Math.min(nz - 1, z0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const tz = cz - z0;
  const nn = nx * ny;
  const c000 = values[x0 + y0 * nx + z0 * nn];
  const c100 = values[x1 + y0 * nx + z0 * nn];
  const c010 = values[x0 + y1 * nx + z0 * nn];
  const c110 = values[x1 + y1 * nx + z0 * nn];
  const c001 = values[x0 + y0 * nx + z1 * nn];
  const c101 = values[x1 + y0 * nx + z1 * nn];
  const c011 = values[x0 + y1 * nx + z1 * nn];
  const c111 = values[x1 + y1 * nx + z1 * nn];
  const c00 = c000 + (c100 - c000) * tx;
  const c10 = c010 + (c110 - c010) * tx;
  const c01 = c001 + (c101 - c001) * tx;
  const c11 = c011 + (c111 - c011) * tx;
  const c0 = c00 + (c10 - c00) * ty;
  const c1 = c01 + (c11 - c01) * ty;
  return c0 + (c1 - c0) * tz;
}

function clayBoundaryDistance(field, px, py, pz) {
  const h = field.step;
  const o = field.origin;
  const s = field.size;
  return Math.max(
    o[1] + h - py,
    o[0] + h - px,
    px - o[0] - (s[0] - 2) * h,
    o[2] + h - pz,
    pz - o[2] - (s[2] - 2) * h,
    py - o[1] - (s[1] - 2) * h
  );
}

function setPigmentChanged(pigs, idx3, r, g, b) {
  if (pigs[idx3] !== r || pigs[idx3 + 1] !== g || pigs[idx3 + 2] !== b) {
    pigs[idx3] = r;
    pigs[idx3 + 1] = g;
    pigs[idx3 + 2] = b;
    return true;
  }
  return false;
}

export function applyClayStroke(field, stroke) {
  if (!field || !field.values || !stroke || typeof stroke !== 'object') {
    return { changed: false, bbox: [0, 0, 0, 0, 0, 0] };
  }
  const tool = CLAY_TOOLS.indexOf(stroke.tool) >= 0 ? stroke.tool : 'add';
  const rawR = stroke.radius !== undefined && stroke.radius !== null ? Number(stroke.radius) : Number(stroke.size);
  const radius = clamp(Number.isFinite(rawR) ? rawR : 0.36, 0.06, 1.2);
  const strength = clamp(Number.isFinite(Number(stroke.strength)) ? Number(stroke.strength) : 0.65, 0.05, 1.0);
  const mirrorX = !!stroke.mirrorX;
  const stampId = CLAY_STAMPS.indexOf(stroke.stamp) >= 0 ? stroke.stamp : 'ear';
  const rgb = hexToRgb255(stroke.color || field.baseColor || '#ff9ec4');

  const p = Array.isArray(stroke.pos) ? stroke.pos : [stroke.x, stroke.y, stroke.z];
  const cx = Number.isFinite(Number(p[0])) ? Number(p[0]) : 0;
  const cy = Number.isFinite(Number(p[1])) ? Number(p[1]) : 0;
  const cz = Number.isFinite(Number(p[2])) ? Number(p[2]) : 0;

  const dirIn = Array.isArray(stroke.dir) ? stroke.dir : Array.isArray(stroke.normal) ? stroke.normal : null;
  let dirX = dirIn && Number.isFinite(Number(dirIn[0])) ? Number(dirIn[0]) : 0;
  let dirY = dirIn && Number.isFinite(Number(dirIn[1])) ? Number(dirIn[1]) : 0;
  let dirZ = dirIn && Number.isFinite(Number(dirIn[2])) ? Number(dirIn[2]) : 1;
  const dirLen = Math.hypot(dirX, dirY, dirZ) || 1;
  dirX /= dirLen;
  dirY /= dirLen;
  dirZ /= dirLen;

  const points = [{ x: cx, y: cy, z: cz, signX: 1 }];
  if (mirrorX && Math.abs(cx) > 0.001) {
    points.push({ x: -cx, y: cy, z: cz, signX: -1 });
  }

  const nx = field.size[0];
  const ny = field.size[1];
  const nz = field.size[2];
  const nn = nx * ny;
  const ox = field.origin[0];
  const oy = field.origin[1];
  const oz = field.origin[2];
  const step = field.step;

  // Reach covers smoothing blend margin or hole tunnel length.
  const reach = tool === 'hole' ? radius * 2.2 : tool === 'stamp' ? radius * 1.45 : radius * 1.35 + step;
  let x0 = nx - 2;
  let y0 = ny - 2;
  let z0 = nz - 2;
  let x1 = 1;
  let y1 = 1;
  let z1 = 1;

  for (let pi = 0; pi < points.length; pi++) {
    const pt = points[pi];
    const rx = tool === 'hole' ? Math.max(radius * 1.3, Math.abs(dirX) * reach + radius) : reach;
    const ry = tool === 'hole' ? Math.max(radius * 1.3, Math.abs(dirY) * reach + radius) : reach;
    const rz = tool === 'hole' ? Math.max(radius * 1.3, Math.abs(dirZ) * reach + radius) : reach;
    x0 = Math.min(x0, clamp(Math.floor((pt.x - rx - ox) / step), 1, nx - 2));
    x1 = Math.max(x1, clamp(Math.ceil((pt.x + rx - ox) / step), 1, nx - 2));
    y0 = Math.min(y0, clamp(Math.floor((pt.y - ry - oy) / step), 1, ny - 2));
    y1 = Math.max(y1, clamp(Math.ceil((pt.y + ry - oy) / step), 1, ny - 2));
    z0 = Math.min(z0, clamp(Math.floor((pt.z - rz - oz) / step), 1, nz - 2));
    z1 = Math.max(z1, clamp(Math.ceil((pt.z + rz - oz) / step), 1, nz - 2));
  }

  if (x0 > x1 || y0 > y1 || z0 > z1) {
    return { changed: false, bbox: [0, 0, 0, 0, 0, 0] };
  }

  const before = captureBox(field, x0, y0, z0, x1, y1, z1);
  // Snapshot full values when smooth or pinch needs clean neighbor sampling.
  const snapshot = tool === 'smooth' || tool === 'pinch' ? new Float32Array(field.values) : null;
  const pigSnap = tool === 'smooth' ? new Uint8Array(field.pigment) : null;

  let changed = false;
  const vals = field.values;
  const pigs = field.pigment;

  if (tool === 'hole') {
    // Combine primary + mirrored tunnel SDF symmetrically before smooth subtraction.
    const halfLen = radius * 1.9;
    const k = radius * 0.2 * strength;
    for (let z = z0; z <= z1; z++) {
      const pz = oz + z * step;
      for (let y = y0; y <= y1; y++) {
        const py = oy + y * step;
        for (let x = x0; x <= x1; x++) {
          const px = ox + x * step;
          const idx = x + y * nx + z * nn;
          const oldVal = vals[idx];
          let dTunnel = Infinity;
          for (let pi = 0; pi < points.length; pi++) {
            const pt = points[pi];
            const pDirX = dirX * pt.signX;
            const dPart = sdCapsule(
              px, py, pz,
              pt.x - pDirX * halfLen, pt.y - dirY * halfLen, pt.z - dirZ * halfLen,
              pt.x + pDirX * halfLen, pt.y + dirY * halfLen, pt.z + dirZ * halfLen,
              radius * 0.65
            );
            if (dPart < dTunnel) dTunnel = dPart;
          }
          const enclosed = Math.max(smax(oldVal, -dTunnel, k), clayBoundaryDistance(field, px, py, pz));
          const clamped = clamp(enclosed, -8, 8);
          const safe = Math.abs(clamped) < 0.00001 ? (clamped < 0 ? -0.00001 : 0.00001) : clamped;
          if (Math.abs(safe - oldVal) > 1e-6) {
            vals[idx] = safe;
            changed = true;
          }
        }
      }
    }
  } else {
    for (let pi = 0; pi < points.length; pi++) {
      const pt = points[pi];
      for (let z = z0; z <= z1; z++) {
        const pz = oz + z * step;
        for (let y = y0; y <= y1; y++) {
          const py = oy + y * step;
          for (let x = x0; x <= x1; x++) {
            const px = ox + x * step;
            const lx = px - pt.x;
            const ly = py - pt.y;
            const lz = pz - pt.z;
            const dist = Math.hypot(lx, ly, lz);
            const idx = x + y * nx + z * nn;
            const oldVal = vals[idx];
            let newVal = oldVal;

            if (tool === 'add') {
              const dSphere = dist - radius;
              const k = radius * 0.45 * strength;
              newVal = smin(oldVal, dSphere, k);
              if (dist < radius * 1.15) {
                const t = clamp(1 - dist / (radius * 1.15), 0, 1) * strength;
                const r1 = Math.round(pigs[idx * 3] + (rgb[0] - pigs[idx * 3]) * t);
                const g1 = Math.round(pigs[idx * 3 + 1] + (rgb[1] - pigs[idx * 3 + 1]) * t);
                const b1 = Math.round(pigs[idx * 3 + 2] + (rgb[2] - pigs[idx * 3 + 2]) * t);
                if (setPigmentChanged(pigs, idx * 3, r1, g1, b1)) changed = true;
              }
            } else if (tool === 'carve') {
              const dSphere = dist - radius;
              const k = radius * 0.35 * strength;
              newVal = smax(oldVal, -dSphere, k);
            } else if (tool === 'inflate') {
              if (dist < radius) {
                const falloff = 1 - dist / radius;
                const smoothF = falloff * falloff * (3 - 2 * falloff);
                newVal = oldVal - smoothF * radius * 0.42 * strength;
              }
            } else if (tool === 'pinch') {
              if (dist < radius && dist > 1e-4) {
                const falloff = 1 - dist / radius;
                const pull = falloff * falloff * 0.45 * strength;
                const sx = (px + lx * pull - ox) / step;
                const sy = (py + ly * pull - oy) / step;
                const sz = (pz + lz * pull - oz) / step;
                newVal = sampleTrilinear(snapshot, nx, ny, nz, sx, sy, sz);
              }
            } else if (tool === 'smooth') {
              if (dist < radius) {
                const falloff = 1 - dist / radius;
                const w = falloff * strength * 0.65;
                const avg = (
                  snapshot[idx - 1] + snapshot[idx + 1] +
                  snapshot[idx - nx] + snapshot[idx + nx] +
                  snapshot[idx - nn] + snapshot[idx + nn]
                ) / 6;
                newVal = oldVal + (avg - oldVal) * w;
                const rAvg = (
                  pigSnap[(idx - 1) * 3] + pigSnap[(idx + 1) * 3] +
                  pigSnap[(idx - nx) * 3] + pigSnap[(idx + nx) * 3] +
                  pigSnap[(idx - nn) * 3] + pigSnap[(idx + nn) * 3]
                ) / 6;
                const gAvg = (
                  pigSnap[(idx - 1) * 3 + 1] + pigSnap[(idx + 1) * 3 + 1] +
                  pigSnap[(idx - nx) * 3 + 1] + pigSnap[(idx + nx) * 3 + 1] +
                  pigSnap[(idx - nn) * 3 + 1] + pigSnap[(idx + nn) * 3 + 1]
                ) / 6;
                const bAvg = (
                  pigSnap[(idx - 1) * 3 + 2] + pigSnap[(idx + 1) * 3 + 2] +
                  pigSnap[(idx - nx) * 3 + 2] + pigSnap[(idx + nx) * 3 + 2] +
                  pigSnap[(idx - nn) * 3 + 2] + pigSnap[(idx + nn) * 3 + 2]
                ) / 6;
                const r1 = Math.round(pigSnap[idx * 3] + (rAvg - pigSnap[idx * 3]) * w * 0.5);
                const g1 = Math.round(pigSnap[idx * 3 + 1] + (gAvg - pigSnap[idx * 3 + 1]) * w * 0.5);
                const b1 = Math.round(pigSnap[idx * 3 + 2] + (bAvg - pigSnap[idx * 3 + 2]) * w * 0.5);
                if (setPigmentChanged(pigs, idx * 3, r1, g1, b1)) changed = true;
              }
            } else if (tool === 'paint') {
              if (dist < radius) {
                const falloff = 1 - dist / radius;
                const t = falloff * falloff * (3 - 2 * falloff) * strength;
                const r1 = Math.round(pigs[idx * 3] + (rgb[0] - pigs[idx * 3]) * t);
                const g1 = Math.round(pigs[idx * 3 + 1] + (rgb[1] - pigs[idx * 3 + 1]) * t);
                const b1 = Math.round(pigs[idx * 3 + 2] + (rgb[2] - pigs[idx * 3 + 2]) * t);
                if (setPigmentChanged(pigs, idx * 3, r1, g1, b1)) changed = true;
              }
            } else if (tool === 'stamp') {
              const dStamp = evalStampSdf(stampId, lx * pt.signX, ly, lz, radius);
              const k = radius * 0.25 * strength;
              newVal = smin(oldVal, dStamp, k);
              if (dStamp < radius * 0.25) {
                const t = clamp(1 - Math.max(0, dStamp) / (radius * 0.25), 0, 1) * strength;
                const r1 = Math.round(pigs[idx * 3] + (rgb[0] - pigs[idx * 3]) * t);
                const g1 = Math.round(pigs[idx * 3 + 1] + (rgb[1] - pigs[idx * 3 + 1]) * t);
                const b1 = Math.round(pigs[idx * 3 + 2] + (rgb[2] - pigs[idx * 3 + 2]) * t);
                if (setPigmentChanged(pigs, idx * 3, r1, g1, b1)) changed = true;
              }
            }

            if (tool !== 'paint') {
              const enclosed = Math.max(newVal, clayBoundaryDistance(field, px, py, pz));
              const clamped = clamp(enclosed, -8, 8);
              const safe = Math.abs(clamped) < 0.00001 ? (clamped < 0 ? -0.00001 : 0.00001) : clamped;
              if (Math.abs(safe - oldVal) > 1e-6) {
                vals[idx] = safe;
                changed = true;
              }
            }
          }
        }
      }
    }
  }

  const bbox = [x0, y0, z0, x1, y1, z1];
  if (changed) {
    markDirtyBbox(field, x0, y0, z0, x1, y1, z1);
  }
  const after = captureBox(field, x0, y0, z0, x1, y1, z1);

  return {
    changed: changed,
    bbox: bbox,
    beforeValues: before.values,
    beforePigment: before.pigment,
    afterValues: after.values,
    afterPigment: after.pigment,
  };
}

export function createClayHistory(maxSteps) {
  const limit = clampInt(maxSteps, 1, 32, FORGE_LIMITS.maxUndoSteps);
  const undoStack = [];
  const redoStack = [];

  return {
    push: function push(delta) {
      if (!delta || !delta.changed || !delta.bbox || !delta.beforeValues) return;
      undoStack.push(delta);
      if (undoStack.length > limit) undoStack.shift();
      redoStack.length = 0;
    },
    undo: function undo(field) {
      if (!undoStack.length || !field) return false;
      const delta = undoStack.pop();
      restoreBox(field, delta.bbox, delta.beforeValues, delta.beforePigment);
      redoStack.push(delta);
      return true;
    },
    redo: function redo(field) {
      if (!redoStack.length || !field) return false;
      const delta = redoStack.pop();
      restoreBox(field, delta.bbox, delta.afterValues, delta.afterPigment);
      undoStack.push(delta);
      return true;
    },
    canUndo: function canUndo() { return undoStack.length > 0; },
    canRedo: function canRedo() { return redoStack.length > 0; },
    clear: function clear() { undoStack.length = 0; redoStack.length = 0; },
    size: function size() { return undoStack.length; },
    byteLength: function byteLength() {
      let bytes = 0;
      for (let i = 0; i < undoStack.length; i++) {
        bytes += undoStack[i].beforeValues.byteLength * 2 + undoStack[i].beforePigment.byteLength * 2;
      }
      for (let i = 0; i < redoStack.length; i++) {
        bytes += redoStack[i].beforeValues.byteLength * 2 + redoStack[i].beforePigment.byteLength * 2;
      }
      return bytes;
    },
  };
}

// ---------- Mesh Extraction, Manifold SDF Resampling LOD & UV Projection ----------

function resampleClayVolume(field, targetN) {
  const n = clampInt(targetN, 12, FORGE_LIMITS.maxClayGrid, 24);
  const nx = field.size[0];
  const ny = field.size[1];
  const nz = field.size[2];
  const srcNn = nx * ny;
  const extent = field.extent || CLAY_EXTENT;
  const origin = [-extent, -extent, -extent];
  const step = (extent * 2) / (n - 1);
  const count = n * n * n;
  const nn = n * n;
  const values = new Float32Array(count);
  const pigment = new Uint8Array(count * 3);
  const scaleX = (nx - 1) / (n - 1);
  const scaleY = (ny - 1) / (n - 1);
  const scaleZ = (nz - 1) / (n - 1);

  for (let iz = 0; iz < n; iz++) {
    const fz = iz * scaleZ;
    const sz = clamp(Math.round(fz), 0, nz - 1);
    for (let iy = 0; iy < n; iy++) {
      const fy = iy * scaleY;
      const sy = clamp(Math.round(fy), 0, ny - 1);
      for (let ix = 0; ix < n; ix++) {
        const fx = ix * scaleX;
        const sx = clamp(Math.round(fx), 0, nx - 1);
        const dstIdx = ix + iy * n + iz * nn;
        const srcIdx = sx + sy * nx + sz * srcNn;
        values[dstIdx] = sampleTrilinear(field.values, nx, ny, nz, fx, fy, fz);
        pigment[dstIdx * 3] = field.pigment[srcIdx * 3];
        pigment[dstIdx * 3 + 1] = field.pigment[srcIdx * 3 + 1];
        pigment[dstIdx * 3 + 2] = field.pigment[srcIdx * 3 + 2];
      }
    }
  }

  return restoreVolume({
    extent: extent,
    size: [n, n, n],
    origin: origin,
    step: step,
    encloseBoundary: false,
    values: values,
    pigment: pigment,
  });
}

export function buildClayMeshData(field, projection, fixedTransform) {
  const proj = FLIP_PROJECTIONS.indexOf(projection) >= 0 ? projection : 'face';
  const hasFixed = Boolean(
    fixedTransform &&
    typeof fixedTransform === 'object' &&
    Number.isFinite(Number(fixedTransform.scale)) &&
    Number(fixedTransform.scale) > 0 &&
    Number.isFinite(Number(fixedTransform.cx)) &&
    Number.isFinite(Number(fixedTransform.minY)) &&
    Number.isFinite(Number(fixedTransform.cz))
  );
  let raw = meshVolume(field);

  // Enforce FORGE_LIMITS.maxClayVertices (headroom when 'wrap' splits rear seam vertices) and maxClayTriangles
  const vertLimit = proj === 'wrap' ? Math.floor(FORGE_LIMITS.maxClayVertices * 0.9) : FORGE_LIMITS.maxClayVertices;
  let curN = field && field.size ? field.size[0] : FORGE_LIMITS.defaultClayGrid;
  let guard = 0;
  while (
    (raw.positions.length / 3 > vertLimit || raw.indices.length / 3 > FORGE_LIMITS.maxClayTriangles) &&
    curN > 12 &&
    guard < 8
  ) {
    curN = Math.max(12, Math.floor(curN * 0.8));
    const coarse = resampleClayVolume(field, curN);
    raw = meshVolume(coarse);
    guard++;
  }

  let positions = raw.positions;
  let normals = raw.normals;
  let colors = raw.colors;
  let indices = raw.indices;

  if (!positions.length || !indices.length) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      uvs: new Float32Array(0),
      uvMask: new Float32Array(0),
      indices: new Uint32Array(0),
      bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1.4, 0.5], size: [1, 1.4, 1], center: [0, 0.7, 0] },
      transform: hasFixed
        ? {
          cx: Number(fixedTransform.cx),
          minY: Number(fixedTransform.minY),
          cz: Number(fixedTransform.cz),
          scale: Number(fixedTransform.scale),
        }
        : { cx: 0, minY: -1.08, cz: 0, scale: 0.65 },
      vertexCount: 0,
      triangleCount: 0,
      projection: proj,
    };
  }

  // Normalize upright toy height ~1.4 with minY = 0 and X/Z centered (or preserve frozen sculpt transform).
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const rawVc = positions.length / 3;
  for (let i = 0; i < rawVc; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }

  const rawW = maxX - minX;
  const rawH = maxY - minY;
  const rawD = maxZ - minZ;
  const maxSpan = Math.max(rawW, rawH, rawD, 0.001);
  const scale = hasFixed ? Number(fixedTransform.scale) : (1.4 / Math.max(rawH, maxSpan * 0.65, 0.001));
  const cx = hasFixed ? Number(fixedTransform.cx) : ((minX + maxX) * 0.5);
  const fitMinY = hasFixed ? Number(fixedTransform.minY) : minY;
  const cz = hasFixed ? Number(fixedTransform.cz) : ((minZ + maxZ) * 0.5);
  const transform = { cx: cx, minY: fitMinY, cz: cz, scale: scale };

  for (let i = 0; i < rawVc; i++) {
    positions[i * 3] = (positions[i * 3] - cx) * scale;
    positions[i * 3 + 1] = (positions[i * 3 + 1] - fitMinY) * scale;
    positions[i * 3 + 2] = (positions[i * 3 + 2] - cz) * scale;
  }

  // Final hard triangle clamp if a contrived shape still exceeds triangle limit even at 12^3.
  if (indices.length / 3 > FORGE_LIMITS.maxClayTriangles) {
    indices = indices.subarray(0, FORGE_LIMITS.maxClayTriangles * 3);
  }

  // Recompute normalized post-decimation bounds.
  minX = Infinity; minY = Infinity; minZ = Infinity;
  maxX = -Infinity; maxY = -Infinity; maxZ = -Infinity;
  const vc = positions.length / 3;
  for (let i = 0; i < vc; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  const sx = Math.max(maxX - minX, 0.001);
  const sy = Math.max(maxY - minY, 0.001);
  const sz = Math.max(maxZ - minZ, 0.001);
  const bounds = {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [sx, sy, sz],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
  };

  // Compute UVs + uvMask for Flipnote projection ('face', 'wrap', 'triplanar').
  const uvs = new Float32Array(vc * 2);
  const uvMask = new Float32Array(vc);
  const faceHalfX = 0.36;
  const faceW = faceHalfX * 2;
  const faceNormY0 = 0.50;
  const faceNormY1 = 0.94;
  const faceNormH = faceNormY1 - faceNormY0;

  for (let i = 0; i < vc; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];

    if (proj === 'wrap') {
      const theta = Math.atan2(px - bounds.center[0], pz - bounds.center[2]);
      uvs[i * 2] = 0.5 + theta / (Math.PI * 2);
      uvs[i * 2 + 1] = clamp((py - minY) / sy, 0, 1);
      uvMask[i] = 1;
    } else if (proj === 'triplanar') {
      const anx = Math.abs(nx);
      const any = Math.abs(ny);
      const anz = Math.abs(nz);
      if (anz >= anx && anz >= any) {
        uvs[i * 2] = clamp((px - minX) / sx, 0, 1);
        uvs[i * 2 + 1] = clamp((py - minY) / sy, 0, 1);
      } else if (anx >= any) {
        uvs[i * 2] = clamp((pz - minZ) / sz, 0, 1);
        uvs[i * 2 + 1] = clamp((py - minY) / sy, 0, 1);
      } else {
        uvs[i * 2] = clamp((px - minX) / sx, 0, 1);
        uvs[i * 2 + 1] = clamp((pz - minZ) / sz, 0, 1);
      }
      uvMask[i] = 1;
    } else {
      // 'face': tight front-head window (normY in [0.50..0.94], |x| <= 0.36, front z > center & nz > 0.15).
      // Keeps lower body, belly, arms, and back strictly masked to 0.
      const normY = (py - minY) / sy;
      const u = 0.5 + (px - bounds.center[0]) / faceW;
      const v = (normY - faceNormY0) / faceNormH;
      const isFront = pz > bounds.center[2] && nz > 0.15;
      if (isFront && u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        uvs[i * 2] = u;
        uvs[i * 2 + 1] = v;
        uvMask[i] = 1;
      } else if (isFront) {
        uvs[i * 2] = u;
        uvs[i * 2 + 1] = v;
        uvMask[i] = 0;
      } else {
        uvs[i * 2] = -2;
        uvs[i * 2 + 1] = -2;
        uvMask[i] = 0;
      }
    }
  }

  if (proj === 'wrap') {
    const seamMap = new Map();
    const extraPos = [];
    const extraNorm = [];
    const extraCol = [];
    const extraUv = [];
    const extraMask = [];
    let extraVc = 0;
    const outIndices = new Uint32Array(indices);
    for (let t = 0; t < outIndices.length; t += 3) {
      const a = outIndices[t];
      const b = outIndices[t + 1];
      const c = outIndices[t + 2];
      const ua = uvs[a * 2];
      const ub = uvs[b * 2];
      const uc = uvs[c * 2];
      const sorted = [ua, ub, uc].sort(function (x, y) { return x - y; });
      const gap01 = sorted[1] - sorted[0];
      const gap12 = sorted[2] - sorted[1];
      const gap20 = (sorted[0] + 1.0) - sorted[2];
      // Optimal S^1 unwrap skips the largest cyclic gap; if gap20 isn't largest, shift vertices below the largest gap by +1.0
      let cutoff = -1;
      if (gap01 >= gap12 && gap01 > gap20) cutoff = (sorted[0] + sorted[1]) * 0.5;
      else if (gap12 > gap01 && gap12 > gap20) cutoff = (sorted[1] + sorted[2]) * 0.5;
      if (cutoff >= 0 && (sorted[2] - sorted[0]) > 0.5) {
        for (let corner = 0; corner < 3; corner++) {
          const vi = outIndices[t + corner];
          if (uvs[vi * 2] < cutoff) {
            let mapped = seamMap.get(vi);
            if (mapped === undefined) {
              if (vc + extraVc >= FORGE_LIMITS.maxClayVertices) continue;
              mapped = vc + extraVc;
              extraVc++;
              seamMap.set(vi, mapped);
              extraPos.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
              extraNorm.push(normals[vi * 3], normals[vi * 3 + 1], normals[vi * 3 + 2]);
              extraCol.push(colors[vi * 3], colors[vi * 3 + 1], colors[vi * 3 + 2]);
              extraUv.push(uvs[vi * 2] + 1.0, uvs[vi * 2 + 1]);
              extraMask.push(uvMask[vi]);
            }
            outIndices[t + corner] = mapped;
          }
        }
      }
    }
    if (extraVc > 0) {
      const totalVc = vc + extraVc;
      const nextPos = new Float32Array(totalVc * 3);
      nextPos.set(positions); nextPos.set(extraPos, positions.length);
      const nextNorm = new Float32Array(totalVc * 3);
      nextNorm.set(normals); nextNorm.set(extraNorm, normals.length);
      const nextCol = new Float32Array(totalVc * 3);
      nextCol.set(colors); nextCol.set(extraCol, colors.length);
      const nextUv = new Float32Array(totalVc * 2);
      nextUv.set(uvs); nextUv.set(extraUv, uvs.length);
      const nextMask = new Float32Array(totalVc);
      nextMask.set(uvMask); nextMask.set(extraMask, uvMask.length);
      positions = nextPos;
      normals = nextNorm;
      colors = nextCol;
      indices = outIndices;
      return {
        positions: positions,
        normals: normals,
        colors: colors,
        uvs: nextUv,
        uvMask: nextMask,
        indices: indices,
        bounds: bounds,
        transform: transform,
        vertexCount: totalVc,
        triangleCount: Math.floor(indices.length / 3),
        projection: proj,
      };
    }
  }

  return {
    positions: positions,
    normals: normals,
    colors: colors,
    uvs: uvs,
    uvMask: uvMask,
    indices: indices,
    bounds: bounds,
    transform: transform,
    vertexCount: vc,
    triangleCount: Math.floor(indices.length / 3),
    projection: proj,
  };
}

// ---------- Compact Codec Encoding / Decoding (<= 24 KiB Typical) ----------

function extractPaletteAndIndices(pigment, count, hintPalette) {
  // Count quantized color frequencies so painted custom colors always get palette slots (<= 16).
  const freq = new Map();
  for (let i = 0; i < count; i++) {
    const r = pigment[i * 3];
    const g = pigment[i * 3 + 1];
    const b = pigment[i * 3 + 2];
    const key = (r << 16) | (g << 8) | b;
    freq.set(key, (freq.get(key) || 0) + 1);
  }

  const palRgb = [];
  const palHex = [];
  const entries = [];
  freq.forEach(function pushFreq(cnt, key) {
    entries.push({ key: key, cnt: cnt });
  });
  entries.sort(function byFreq(a, b) { return b.cnt - a.cnt; });

  for (let i = 0; i < entries.length && palRgb.length < FORGE_LIMITS.maxClayPalette; i++) {
    const key = entries[i].key;
    const r = (key >> 16) & 255;
    const g = (key >> 8) & 255;
    const b = key & 255;
    // Skip near-duplicate gradient blend colors while keeping distinct tones.
    let tooClose = false;
    if (entries.length > FORGE_LIMITS.maxClayPalette) {
      for (let j = 0; j < palRgb.length; j++) {
        const dr = r - palRgb[j][0];
        const dg = g - palRgb[j][1];
        const db = b - palRgb[j][2];
        if (dr * dr + dg * dg + db * db < 600) {
          tooClose = true;
          break;
        }
      }
    }
    if (!tooClose) {
      palRgb.push([r, g, b]);
      palHex.push(rgb255ToHex(r, g, b));
    }
  }

  if (!palRgb.length) {
    const seed = normalizePalette(hintPalette);
    palHex.push(seed[0]);
    palRgb.push(hexToRgb255(seed[0]));
  }

  const indices = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const r = pigment[i * 3];
    const g = pigment[i * 3 + 1];
    const b = pigment[i * 3 + 2];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let p = 0; p < palRgb.length; p++) {
      const dr = r - palRgb[p][0];
      const dg = g - palRgb[p][1];
      const db = b - palRgb[p][2];
      const d2 = dr * dr + dg * dg + db * db;
      if (d2 < bestDist) {
        bestDist = d2;
        bestIdx = p;
        if (d2 === 0) break;
      }
    }
    indices[i] = bestIdx;
  }

  return { palette: palHex, indices: indices };
}

export function encodeClayVolume(field) {
  if (!field || !field.values || !field.size) {
    throw new Error('Cannot encode an empty clay volume.');
  }
  const n = field.size[0];
  const count = field.size[0] * field.size[1] * field.size[2];
  const packed = new Uint8Array(count * 2);

  for (let i = 0; i < count; i++) {
    const d = field.values[i];
    let q = clamp(Math.round((d / SDF_ENCODE_SCALE) * 127), -127, 127);
    if (d < 0) q = Math.min(-1, q);
    else if (q < 0) q = 0;
    packed[i] = q < 0 ? q + 256 : q;
  }

  const palData = extractPaletteAndIndices(field.pigment, count, field.palette);
  // Exterior voxels far outside the surface never form mesh edges; zeroing their pigment index improves DEFLATE ratio.
  const bandAir = SDF_ENCODE_SCALE * 0.85;
  for (let i = 0; i < count; i++) {
    packed[count + i] = field.values[i] > bandAir ? 0 : palData.indices[i];
  }

  const compressed = deflateRaw(packed, { level: 6 });
  return {
    v: 1,
    gridSize: n,
    extent: field.extent || CLAY_EXTENT,
    sdfScale: SDF_ENCODE_SCALE,
    palette: palData.palette,
    data: base64UrlEncode(compressed),
  };
}

export function decodeClayVolume(encoded) {
  if (!encoded) {
    return createClayVolume('chibi', FORGE_LIMITS.defaultClayGrid);
  }
  const obj = typeof encoded === 'string' ? JSON.parse(encoded) : encoded;
  if (!obj || typeof obj !== 'object') {
    return createClayVolume('chibi', FORGE_LIMITS.defaultClayGrid);
  }

  // Lazy preset descriptor (< 1 KiB for starter templates): { preset, color, gridSize, palette, strokes }
  if (!obj.data && typeof obj.preset === 'string') {
    const palSeed = Array.isArray(obj.palette) && obj.palette.length
      ? obj.palette
      : (typeof obj.color === 'string' ? [obj.color] : null);
    const field = createClayVolume(obj.preset, obj.gridSize || FORGE_LIMITS.defaultClayGrid, palSeed);
    if (Array.isArray(obj.strokes)) {
      const cap = Math.min(obj.strokes.length, 96);
      for (let i = 0; i < cap; i++) {
        applyClayStroke(field, obj.strokes[i]);
      }
    }
    return field;
  }

  if (typeof obj.data !== 'string' || !obj.data.length) {
    return createClayVolume('chibi', FORGE_LIMITS.defaultClayGrid);
  }

  const n = clampInt(obj.gridSize, FORGE_LIMITS.minClayGrid, FORGE_LIMITS.maxClayGrid, FORGE_LIMITS.defaultClayGrid);
  const count = n * n * n;
  const maxBytes = FORGE_LIMITS.maxClayGrid * FORGE_LIMITS.maxClayGrid * FORGE_LIMITS.maxClayGrid * 2 + 1024;
  const compressed = base64UrlDecode(obj.data);
  const packed = inflateRaw(compressed, { maxOut: maxBytes });
  if (packed.length < count * 2) {
    throw new Error('Clay volume data is truncated.');
  }

  const sdfScale = Number.isFinite(Number(obj.sdfScale)) && Number(obj.sdfScale) > 0 ? Number(obj.sdfScale) : SDF_ENCODE_SCALE;
  const extent = Number.isFinite(Number(obj.extent)) && Number(obj.extent) > 0.1 ? Number(obj.extent) : CLAY_EXTENT;
  const palette = normalizePalette(obj.palette);
  const palRgb = [];
  for (let i = 0; i < palette.length; i++) {
    palRgb.push(hexToRgb255(palette[i]));
  }

  const values = new Float32Array(count);
  const pigment = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) {
    const rawByte = packed[i];
    const signed = rawByte > 127 ? rawByte - 256 : rawByte;
    values[i] = signed === 0 ? 0.00001 : (signed / 127) * sdfScale;
    const pIdx = packed[count + i];
    const rgb = palRgb[pIdx] || palRgb[0];
    pigment[i * 3] = rgb[0];
    pigment[i * 3 + 1] = rgb[1];
    pigment[i * 3 + 2] = rgb[2];
  }

  const origin = [-extent, -extent, -extent];
  const step = (extent * 2) / (n - 1);
  const field = restoreVolume({
    extent: extent,
    size: [n, n, n],
    origin: origin,
    step: step,
    encloseBoundary: false,
    values: values,
    pigment: pigment,
  });

  field.gridSize = n;
  field.starter = obj.preset || 'custom';
  field.palette = palette;
  field.baseColor = palette[0];
  return field;
}
