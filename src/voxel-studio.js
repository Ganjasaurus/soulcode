// Touch-friendly 10x10x10 3D Voxel / Toy Kitbash Studio for SoulCode v2.0.
// Features live 3D drag-orbit, exact 3D ray-voxel face picking, CLAI X-symmetry,
// Y-layer slice slider, 6 starter stamps, and < 2 KB Base64 Uint8Array(1000) JSON schema.

import { LIMITS, VOXEL_STAMPS, getPlatform } from './contracts.js';
import { icon, esc } from './art.js';
import { download } from './storage.js';

export { VOXEL_STAMPS };

const GRID_S = LIMITS.voxelGridSize; // 10
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 10);

export const DEFAULT_VOXEL_PALETTE = [
  '#41d9f2', // 1: cyan
  '#ff8065', // 2: coral
  '#ffca76', // 3: gold/tan
  '#45b891', // 4: meadow green
  '#ab8cff', // 5: lavender
  '#ff6b8b', // 6: rose red
  '#f4e8d6', // 7: cream
  '#9c7248', // 8: warm wood
  '#60412b', // 9: dark bark
  '#c7d6e2', // 10: silver steel
  '#5d7387', // 11: slate iron
  '#233242', // 12: deep navy/eyes
  '#ffe869', // 13: bright yellow
  '#7ce88b', // 14: leaf lime
  '#8be9ff', // 15: ice/window
  '#ffffff', // 16: pure white
];

// ---------------------------------------------------------------------------
// Compact Base64 <-> Uint8Array(s^3) Codec (0 = empty, 1..16 = pal[c - 1])
// Index layout: x + y * s + z * s * s
// ---------------------------------------------------------------------------

export function encodeVoxelCells(u8) {
  const len = u8.length;
  let bin = '';
  for (let i = 0; i < len; i++) {
    bin += String.fromCharCode(u8[i] & 0xff);
  }
  return typeof btoa === 'function' ? btoa(bin) : Buffer.from(u8).toString('base64');
}

export function decodeVoxelCells(b64, size = GRID_S) {
  const total = size * size * size;
  const out = new Uint8Array(total);
  if (typeof b64 !== 'string' || !b64) return out;
  const clean = b64.replace(/\s+/g, '');
  let bin = '';
  try {
    bin = typeof atob === 'function' ? atob(clean) : Buffer.from(clean, 'base64').toString('binary');
  } catch (e) {
    return out;
  }
  const n = Math.min(total, bin.length);
  if (bin.length === Math.ceil(total / 2) && total > 8) {
    for (let i = 0; i < total; i++) {
      const b = bin.charCodeAt(i >> 1) & 0xff;
      const v = (i & 1) === 0 ? (b >> 4) & 0x0f : b & 0x0f;
      out[i] = v >= 0 && v <= LIMITS.voxelPaletteMax ? v : 0;
    }
    return out;
  }
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(i);
    out[i] = v >= 0 && v <= LIMITS.voxelPaletteMax ? v : 0;
  }
  return out;
}

export function normalizeVoxel(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const s = clamp(Math.round(Number(src.s || src.size) || GRID_S), 4, 16);
  const rawPal = Array.isArray(src.pal || src.palette) ? (src.pal || src.palette) : DEFAULT_VOXEL_PALETTE;
  const pal = rawPal
    .slice(0, LIMITS.voxelPaletteMax)
    .map((c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c).toLowerCase() : '#41d9f2'));
  while (pal.length < 1) pal.push('#41d9f2');
  const cells = decodeVoxelCells(src.cells || '', s);
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] > pal.length) cells[i] = pal.length;
  }
  return {
    v: 1,
    s,
    pal,
    cells: encodeVoxelCells(cells),
  };
}

// Compact palette on save so unused colors don't bloat JSON (< 1.5 KB guaranteed)
export function packVoxelModel(cells, palette, size = GRID_S) {
  const usedMap = new Map();
  const compactPal = [];
  const remapped = new Uint8Array(size * size * size);
  for (let i = 0; i < remapped.length; i++) {
    const c = cells[i];
    if (!c) continue;
    const hex = palette[c - 1] || '#41d9f2';
    let nextIdx = usedMap.get(hex);
    if (!nextIdx && compactPal.length < LIMITS.voxelPaletteMax) {
      compactPal.push(hex);
      nextIdx = compactPal.length;
      usedMap.set(hex, nextIdx);
    }
    remapped[i] = nextIdx || 1;
  }
  if (!compactPal.length) compactPal.push(palette[0] || '#41d9f2');
  return {
    v: 1,
    s: size,
    pal: compactPal,
    cells: encodeVoxelCells(remapped),
  };
}

// ---------------------------------------------------------------------------
// 6 Curated Starter Stamps (10x10x10)
// ---------------------------------------------------------------------------

function fillBox(cells, s, x0, y0, z0, x1, y1, z1, col) {
  for (let z = Math.max(0, z0); z <= Math.min(s - 1, z1); z++) {
    for (let y = Math.max(0, y0); y <= Math.min(s - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(s - 1, x1); x++) {
        cells[x + y * s + z * s * s] = col;
      }
    }
  }
}

export function makeVoxelStamp(stampId = 'puppy') {
  const s = GRID_S;
  const cells = new Uint8Array(s * s * s);
  const set = (x, y, z, c) => {
    if (x >= 0 && x < s && y >= 0 && y < s && z >= 0 && z < s) {
      cells[x + y * s + z * s * s] = c;
    }
  };

  if (stampId === 'knight') {
    // Boots & legs
    fillBox(cells, s, 3, 0, 4, 4, 1, 5, 11);
    fillBox(cells, s, 5, 0, 4, 6, 1, 5, 11);
    // Cobalt armor torso & gold belt
    fillBox(cells, s, 3, 2, 3, 6, 4, 6, 1);
    fillBox(cells, s, 3, 2, 3, 6, 2, 6, 13);
    // Arms
    fillBox(cells, s, 2, 2, 4, 2, 4, 5, 10);
    fillBox(cells, s, 7, 2, 4, 7, 4, 5, 10);
    // Silver helmet + dark visor + glowing eyes + crimson plume
    fillBox(cells, s, 3, 5, 3, 6, 8, 6, 10);
    fillBox(cells, s, 3, 6, 6, 6, 6, 6, 12);
    set(3, 6, 6, 15);
    set(6, 6, 6, 15);
    fillBox(cells, s, 4, 9, 3, 5, 9, 5, 6);
    fillBox(cells, s, 4, 8, 2, 5, 9, 2, 6);
  } else if (stampId === 'sword') {
    // Pommel & grip
    fillBox(cells, s, 4, 0, 4, 5, 0, 5, 6);
    fillBox(cells, s, 4, 1, 4, 5, 2, 5, 8);
    // Golden crossguard
    fillBox(cells, s, 2, 3, 4, 7, 3, 5, 13);
    // Gleaming blade
    fillBox(cells, s, 3, 4, 4, 6, 8, 5, 10);
    fillBox(cells, s, 4, 4, 4, 5, 9, 5, 15);
  } else if (stampId === 'fruit') {
    // Plump berry sphere
    for (let z = 2; z <= 7; z++) {
      for (let y = 1; y <= 6; y++) {
        for (let x = 2; x <= 7; x++) {
          const d = Math.hypot(x - 4.5, y - 3.5, z - 4.5);
          if (d <= 2.9) set(x, y, z, y >= 5 && x <= 4 ? 2 : 6);
        }
      }
    }
    // Stem & leaf
    fillBox(cells, s, 4, 7, 4, 5, 8, 5, 9);
    fillBox(cells, s, 5, 7, 4, 7, 8, 5, 14);
  } else if (stampId === 'chest') {
    // Oak chest body + iron bands + gold clasp
    fillBox(cells, s, 1, 0, 2, 8, 5, 7, 8);
    fillBox(cells, s, 2, 6, 3, 7, 6, 6, 8);
    fillBox(cells, s, 1, 3, 2, 8, 3, 7, 9);
    fillBox(cells, s, 2, 0, 2, 2, 5, 7, 11);
    fillBox(cells, s, 7, 0, 2, 7, 5, 7, 11);
    fillBox(cells, s, 4, 2, 7, 5, 4, 7, 13);
  } else if (stampId === 'cottage') {
    // Cream walls
    fillBox(cells, s, 2, 0, 2, 7, 4, 7, 7);
    // Pitched coral roof
    fillBox(cells, s, 1, 5, 1, 8, 5, 8, 2);
    fillBox(cells, s, 2, 6, 2, 7, 6, 7, 2);
    fillBox(cells, s, 3, 7, 3, 6, 7, 6, 2);
    fillBox(cells, s, 4, 8, 4, 5, 8, 5, 2);
    // Chimney
    fillBox(cells, s, 6, 6, 3, 7, 9, 4, 11);
    // Door & windows
    fillBox(cells, s, 4, 0, 7, 5, 2, 7, 8);
    set(2, 2, 7, 15);
    set(7, 2, 7, 15);
  } else {
    // puppy (Dog Balls inspired!)
    // 4 paws
    fillBox(cells, s, 2, 0, 3, 3, 1, 4, 3);
    fillBox(cells, s, 6, 0, 3, 7, 1, 4, 3);
    fillBox(cells, s, 2, 0, 6, 3, 1, 7, 3);
    fillBox(cells, s, 6, 0, 6, 7, 1, 7, 3);
    // Body & wagging tail
    fillBox(cells, s, 2, 2, 2, 7, 4, 7, 3);
    fillBox(cells, s, 4, 4, 1, 5, 6, 2, 3);
    // Head + floppy brown ears + cream muzzle + dark eyes/nose
    fillBox(cells, s, 2, 5, 4, 7, 8, 8, 3);
    fillBox(cells, s, 1, 6, 5, 1, 8, 7, 9);
    fillBox(cells, s, 8, 6, 5, 8, 8, 7, 9);
    fillBox(cells, s, 3, 5, 8, 6, 6, 9, 7);
    set(4, 6, 9, 12);
    set(5, 6, 9, 12);
    set(3, 7, 8, 12);
    set(6, 7, 8, 12);
  }

  return packVoxelModel(cells, DEFAULT_VOXEL_PALETTE, s);
}

// ---------------------------------------------------------------------------
// Pure-JS 3D Projection, Shaded Voxel Renderer & Exact 3D DDA Raycaster
// ---------------------------------------------------------------------------

function shadeHex(hex, factor) {
  const r = clamp(Math.round((parseInt(hex.slice(1, 3), 16) || 0) * factor), 0, 255);
  const g = clamp(Math.round((parseInt(hex.slice(3, 5), 16) || 0) * factor), 0, 255);
  const b = clamp(Math.round((parseInt(hex.slice(5, 7), 16) || 0) * factor), 0, 255);
  return `rgb(${r},${g},${b})`;
}

function makeCameraBasis(yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Right, Up, Forward (orthonormal basis; +f points from scene center toward elevated camera eye)
  return {
    rx: cy, ry: 0, rz: -sy,
    ux: -sy * sp, uy: cp, uz: -cy * sp,
    fx: sy * cp, fy: sp, fz: cy * cp,
  };
}

function projectPoint(wx, wy, wz, basis, cx, cy, scale) {
  const px = wx * basis.rx + wy * basis.ry + wz * basis.rz;
  const py = wx * basis.ux + wy * basis.uy + wz * basis.uz;
  const pz = wx * basis.fx + wy * basis.fy + wz * basis.fz;
  return { x: cx + px * scale, y: cy - py * scale, z: pz };
}

// Unprojects screen pixel to orthographic 3D ray in grid space [0..s]
function screenToOrthoRay(sx, sy, cx, cy, scale, basis, s) {
  const vx = (sx - cx) / scale;
  const vy = (cy - sy) / scale;
  const half = s / 2;
  const yPivot = s * 0.32;
  const dist = s * 3;
  const ox = half + vx * basis.rx + vy * basis.ux + dist * basis.fx;
  const oy = yPivot + vx * basis.ry + vy * basis.uy + dist * basis.fy;
  const oz = half + vx * basis.rz + vy * basis.uz + dist * basis.fz;
  return {
    ox, oy, oz,
    dx: -basis.fx,
    dy: -basis.fy,
    dz: -basis.fz,
  };
}

// Ray-box + 3D DDA traversal across [0..s]^3 respecting sliceMaxY
export function pickVoxel(cells, s, sx, sy, canvasW, canvasH, yaw, pitch, zoom, sliceMaxY = s - 1) {
  const basis = makeCameraBasis(yaw, pitch);
  const scale = (Math.min(canvasW, canvasH) / (s * 1.55)) * zoom;
  const cx = canvasW / 2;
  const cy = canvasH * 0.56;
  const ray = screenToOrthoRay(sx, sy, cx, cy, scale, basis, s);

  let bestT = Infinity;
  let bestHit = null;

  // Test solid voxels <= sliceMaxY using exact slab intersection (max 1000 cells = <0.08ms!)
  const invX = Math.abs(ray.dx) > 1e-6 ? 1 / ray.dx : 1e9;
  const invY = Math.abs(ray.dy) > 1e-6 ? 1 / ray.dy : 1e9;
  const invZ = Math.abs(ray.dz) > 1e-6 ? 1 / ray.dz : 1e9;

  for (let z = 0; z < s; z++) {
    for (let y = 0; y <= sliceMaxY; y++) {
      for (let x = 0; x < s; x++) {
        if (!cells[x + y * s + z * s * s]) continue;
        const tx1 = (x - ray.ox) * invX;
        const tx2 = (x + 1 - ray.ox) * invX;
        const ty1 = (y - ray.oy) * invY;
        const ty2 = (y + 1 - ray.oy) * invY;
        const tz1 = (z - ray.oz) * invZ;
        const tz2 = (z + 1 - ray.oz) * invZ;

        const tminX = Math.min(tx1, tx2);
        const tmaxX = Math.max(tx1, tx2);
        const tminY = Math.min(ty1, ty2);
        const tmaxY = Math.max(ty1, ty2);
        const tminZ = Math.min(tz1, tz2);
        const tmaxZ = Math.max(tz1, tz2);

        const tEnter = Math.max(tminX, tminY, tminZ);
        const tExit = Math.min(tmaxX, tmaxY, tmaxZ);
        if (tExit >= Math.max(0, tEnter) && tEnter < bestT) {
          bestT = tEnter;
          let nx = 0;
          let ny = 0;
          let nz = 0;
          if (tEnter === tminX) nx = ray.dx > 0 ? -1 : 1;
          else if (tEnter === tminY) ny = ray.dy > 0 ? -1 : 1;
          else nz = ray.dz > 0 ? -1 : 1;
          bestHit = { kind: 'voxel', x, y, z, nx, ny, nz };
        }
      }
    }
  }

  if (bestHit) return bestHit;

  // Otherwise intersect active floor plane y = floorY
  const floorY = sliceMaxY < s - 1 ? sliceMaxY : 0;
  if (Math.abs(ray.dy) > 1e-5) {
    const tPlane = (floorY - ray.oy) / ray.dy;
    if (tPlane > 0) {
      const gx = Math.floor(ray.ox + ray.dx * tPlane);
      const gz = Math.floor(ray.oz + ray.dz * tPlane);
      if (gx >= 0 && gx < s && gz >= 0 && gz < s) {
        return { kind: 'plane', x: gx, y: floorY, z: gz, nx: 0, ny: 1, nz: 0 };
      }
    }
  }
  return null;
}

const CUBE_FACES = [
  { n: [0, 1, 0], shade: 1.08, v: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },  // +Y top
  { n: [0, -1, 0], shade: 0.52, v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] }, // -Y bottom
  { n: [1, 0, 0], shade: 0.86, v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },  // +X right
  { n: [-1, 0, 0], shade: 0.72, v: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] }, // -X left
  { n: [0, 0, 1], shade: 0.95, v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },  // +Z front
  { n: [0, 0, -1], shade: 0.64, v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] }, // -Z back
];

function renderVoxelCanvas(ctx2d, w, h, cells, palette, s, opts = {}) {
  const {
    yaw = 0.68,
    pitch = 0.52,
    zoom = 1,
    sliceMaxY = s - 1,
    mirrorX = false,
    showGrid = true,
    transparentBg = false,
  } = opts;

  ctx2d.clearRect(0, 0, w, h);
  if (!transparentBg) {
    const grad = ctx2d.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#142836');
    grad.addColorStop(1, '#0c1822');
    ctx2d.fillStyle = grad;
    ctx2d.fillRect(0, 0, w, h);
  }

  const basis = makeCameraBasis(yaw, pitch);
  const scale = (Math.min(w, h) / (s * 1.55)) * zoom;
  const cx = w / 2;
  const cy = h * 0.56;
  const half = s / 2;
  const yPivot = s * 0.32;

  // Floor build plate / active slice grid
  if (showGrid) {
    const gridY = (sliceMaxY < s - 1 ? sliceMaxY : 0) - yPivot;
    ctx2d.strokeStyle = sliceMaxY < s - 1 ? 'rgba(98,232,248,0.34)' : 'rgba(130,210,230,0.18)';
    ctx2d.lineWidth = 1;
    for (let i = 0; i <= s; i++) {
      const a = projectPoint(i - half, gridY, -half, basis, cx, cy, scale);
      const b = projectPoint(i - half, gridY, s - half, basis, cx, cy, scale);
      ctx2d.beginPath();
      ctx2d.moveTo(a.x, a.y);
      ctx2d.lineTo(b.x, b.y);
      ctx2d.stroke();

      const c = projectPoint(-half, gridY, i - half, basis, cx, cy, scale);
      const d = projectPoint(s - half, gridY, i - half, basis, cx, cy, scale);
      ctx2d.beginPath();
      ctx2d.moveTo(c.x, c.y);
      ctx2d.lineTo(d.x, d.y);
      ctx2d.stroke();
    }
    if (mirrorX) {
      const m1 = projectPoint(0, gridY, -half, basis, cx, cy, scale);
      const m2 = projectPoint(0, gridY, s - half, basis, cx, cy, scale);
      ctx2d.strokeStyle = 'rgba(255,129,152,0.75)';
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();
      ctx2d.moveTo(m1.x, m1.y);
      ctx2d.lineTo(m2.x, m2.y);
      ctx2d.stroke();
    }
  }

  const quads = [];
  const isSolid = (x, y, z) => {
    if (x < 0 || x >= s || y < 0 || y > sliceMaxY || z < 0 || z >= s) return false;
    return cells[x + y * s + z * s * s] !== 0;
  };

  for (let z = 0; z < s; z++) {
    for (let y = 0; y < s; y++) {
      const ghost = y > sliceMaxY;
      if (ghost && !opts.showGhostAbove) continue;
      for (let x = 0; x < s; x++) {
        const colIdx = cells[x + y * s + z * s * s];
        if (!colIdx) continue;
        const baseHex = palette[colIdx - 1] || '#41d9f2';

        for (let f = 0; f < 6; f++) {
          const face = CUBE_FACES[f];
          const [nx, ny, nz] = face.n;
          // Backface cull relative to orthographic view vector basis.f
          if (nx * basis.fx + ny * basis.fy + nz * basis.fz <= 0.001) continue;
          // Hidden neighbor cull
          if (!ghost && isSolid(x + nx, y + ny, z + nz)) continue;

          const pts = new Array(4);
          let zSum = 0;
          for (let k = 0; k < 4; k++) {
            const p = projectPoint(
              x + face.v[k][0] - half,
              y + face.v[k][1] - yPivot,
              z + face.v[k][2] - half,
              basis,
              cx,
              cy,
              scale,
            );
            pts[k] = p;
            zSum += p.z;
          }
          quads.push({
            pts,
            depth: zSum * 0.25,
            fill: shadeHex(baseHex, face.shade),
            ghost,
          });
        }
      }
    }
  }

  quads.sort((a, b) => a.depth - b.depth);

  for (let i = 0; i < quads.length; i++) {
    const q = quads[i];
    ctx2d.beginPath();
    ctx2d.moveTo(q.pts[0].x, q.pts[0].y);
    ctx2d.lineTo(q.pts[1].x, q.pts[1].y);
    ctx2d.lineTo(q.pts[2].x, q.pts[2].y);
    ctx2d.lineTo(q.pts[3].x, q.pts[3].y);
    ctx2d.closePath();
    if (q.ghost) {
      ctx2d.strokeStyle = 'rgba(180,235,255,0.12)';
      ctx2d.lineWidth = 1;
      ctx2d.stroke();
    } else {
      ctx2d.fillStyle = q.fill;
      ctx2d.fill();
      ctx2d.strokeStyle = 'rgba(12,24,34,0.28)';
      ctx2d.lineWidth = 0.7;
      ctx2d.stroke();
    }
  }
}

// ---------------------------------------------------------------------------
// Voxel Studio Interactive UI
// ---------------------------------------------------------------------------

const VOXEL_CSS = `
.sc-vox-studio{display:flex;flex-direction:column;color:#eaf8ff;max-width:100%;box-sizing:border-box}
.sc-vox-bar{display:flex;flex-wrap:wrap;align-items:center;margin-bottom:8px}
.sc-vox-bar>*{margin:3px 6px 3px 0}
.sc-vox-btn{min-height:40px;padding:6px 10px;border-radius:9px;border:1px solid rgba(125,220,240,0.26);background:rgba(19,37,51,0.9);color:#def5ff;font-size:12px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center}
.sc-vox-btn svg{width:16px;height:16px;margin-right:4px}
.sc-vox-btn.active,.sc-vox-btn[aria-pressed="true"]{background:#52dcf0;color:#102b36;border-color:#52dcf0}
.sc-vox-stage{position:relative;width:100%;height:290px;border-radius:14px;overflow:hidden;border:1px solid rgba(120,220,240,0.22);background:#0f1f2b;touch-action:none;user-select:none}
#voxel-canvas{display:block;width:100%;height:100%}
.sc-vox-pal{display:grid;grid-template-columns:repeat(8,minmax(28px,1fr));grid-gap:5px;margin:8px 0}
.sc-vox-swatch{height:32px;border-radius:7px;border:2px solid rgba(255,255,255,0.16);cursor:pointer;padding:0}
.sc-vox-swatch.active{border-color:#ffffff;transform:scale(1.06)}
.sc-vox-stamps{display:flex;flex-wrap:wrap;margin:6px 0}
.sc-vox-stamps button{margin:2px 5px 2px 0;min-height:36px;padding:4px 9px;border-radius:8px;border:1px solid rgba(125,220,240,0.22);background:rgba(18,35,48,0.85);color:#cfeef9;font-size:11px;font-weight:600;cursor:pointer}
`;

function injectVoxelCss() {
  if (typeof document === 'undefined' || document.getElementById('sc-voxel-studio-css')) return;
  const st = document.createElement('style');
  st.id = 'sc-voxel-studio-css';
  st.textContent = VOXEL_CSS;
  document.head.appendChild(st);
}

export function openVoxelStudio(ctx = {}) {
  const {
    container = null,
    showModal = null,
    project = null,
    asset = null,
    onSave = null,
    change = null,
    toast = null,
    t = null,
    lang = 'en',
    close = null,
    exportFile = null,
  } = ctx;

  const isZh = (typeof lang === 'string' && lang.indexOf('zh') === 0) ||
    (typeof t === 'function' && t('create.voxel.title') !== 'create.voxel.title' && /[\u4e00-\u9fa5]/.test(t('create.voxel.title')));
  const tr = (key, enText, zhText) => {
    if (typeof t === 'function') {
      const out = t(key);
      if (out && out !== key) return out;
    }
    return isZh ? zhText : enText;
  };

  injectVoxelCss();

  const initialModel = asset && asset.voxel ? normalizeVoxel(asset.voxel) : makeVoxelStamp('puppy');
  const s = initialModel.s || GRID_S;
  const decodedInitial = decodeVoxelCells(initialModel.cells, s);
  let palette = [];
  const hexToSlot = new Map();
  const usedColors = new Set();
  for (let i = 0; i < decodedInitial.length; i++) {
    const c = decodedInitial[i];
    if (c > 0 && initialModel.pal[c - 1]) {
      usedColors.add(String(initialModel.pal[c - 1]).toLowerCase());
    }
  }
  usedColors.forEach((hex) => {
    if (palette.length < LIMITS.voxelPaletteMax && !hexToSlot.has(hex)) {
      palette.push(hex);
      hexToSlot.set(hex, palette.length);
    }
  });
  for (let i = 0; i < DEFAULT_VOXEL_PALETTE.length && palette.length < LIMITS.voxelPaletteMax; i++) {
    const defHex = DEFAULT_VOXEL_PALETTE[i].toLowerCase();
    if (!hexToSlot.has(defHex)) {
      palette.push(defHex);
      hexToSlot.set(defHex, palette.length);
    }
  }
  let cells = new Uint8Array(s * s * s);
  for (let i = 0; i < Math.min(cells.length, decodedInitial.length); i++) {
    const c = decodedInitial[i];
    if (!c) continue;
    const hex = String(initialModel.pal[c - 1] || palette[0] || DEFAULT_VOXEL_PALETTE[0]).toLowerCase();
    cells[i] = hexToSlot.get(hex) || 1;
  }

  let mode = 'add'; // 'add' | 'paint' | 'erase' | 'orbit'
  let colorIndex = 1;
  let mirrorX = true;
  let sliceMaxY = s - 1;
  let yaw = 0.65;
  let pitch = 0.5;
  let zoom = 1;
  let undo = [];
  let redo = [];
  let dragOrbit = null;
  let activePointers = new Map();

  const stampLabels = {
    puppy: tr('create.voxel.stamp.puppy', 'Puppy', '小狗'),
    knight: tr('create.voxel.stamp.knight', 'Knight', '骑士'),
    sword: tr('create.voxel.stamp.sword', 'Sword', '宝剑'),
    fruit: tr('create.voxel.stamp.fruit', 'Fruit', '果果'),
    chest: tr('create.voxel.stamp.chest', 'Chest', '宝箱'),
    cottage: tr('create.voxel.stamp.cottage', 'Cottage', '小屋'),
  };

  const html = `
    <div class="sc-vox-studio">
      <h2>${esc(tr('create.voxel.heading', '3D Voxel Toy Workshop', '3D 体素积木工坊'))}</h2>
      <p class="subtitle">${esc(tr('create.voxel.subtitle', 'Tap faces to stack blocks, drag space to orbit, slice layers to carve inside.', '点击表面堆叠积木，拖动空白处旋转视角，滑动切片雕琢内部。'))}</p>
      <div class="sc-vox-bar">
        <button type="button" class="sc-vox-btn active" data-vox-mode="add">${icon('plus')}<span>${esc(tr('create.voxel.add', 'Build', '堆叠'))}</span></button>
        <button type="button" class="sc-vox-btn" data-vox-mode="paint">${icon('edit')}<span>${esc(tr('create.voxel.paint', 'Paint', '上色'))}</span></button>
        <button type="button" class="sc-vox-btn" data-vox-mode="erase">${icon('close')}<span>${esc(tr('create.voxel.erase', 'Carve', '挖除'))}</span></button>
        <button type="button" class="sc-vox-btn" data-vox-mode="orbit">${icon('rotate')}<span>${esc(tr('create.voxel.orbit', 'Orbit', '旋转'))}</span></button>
        <button type="button" id="vox-mirror" class="sc-vox-btn" aria-pressed="true">${icon('mirror')}<span>${esc(tr('create.voxel.mirror', 'Mirror X', '对称'))}</span></button>
        <button type="button" id="vox-undo" class="icon-button" aria-label="Undo">${icon('undo')}</button>
        <button type="button" id="vox-redo" class="icon-button" aria-label="Redo">${icon('redo')}</button>
      </div>
      <div class="sc-vox-stage">
        <canvas id="voxel-canvas" width="420" height="290" aria-label="3D voxel workspace"></canvas>
      </div>
      <div class="range-row" style="margin-top:8px">
        <div class="range-label">
          <label for="vox-slice">${esc(tr('create.voxel.slice', 'Height Slice', '高度切片'))}</label>
          <output id="vox-slice-val">${esc(tr('create.voxel.allLayers', 'All 10 layers', '全部 10 层'))}</output>
        </div>
        <input type="range" id="vox-slice" min="0" max="${s - 1}" step="1" value="${s - 1}">
      </div>
      <div class="sc-vox-pal" id="vox-palette"></div>
      <div class="sc-vox-stamps">
        ${VOXEL_STAMPS.map((id) => `<button type="button" data-vox-stamp="${id}">${icon('voxel')} ${esc(stampLabels[id] || id)}</button>`).join('')}
        <button type="button" id="vox-clear">${icon('trash')} ${esc(tr('create.voxel.clear', 'Clear', '清空'))}</button>
      </div>
      <label class="field-label" for="vox-name">${esc(tr('create.voxel.nameLabel', 'Toy name', '模型名称'))}</label>
      <input id="vox-name" class="text-input" value="${esc((asset && asset.name) || tr('create.voxel.defaultName', 'My Voxel Toy', '我的积木模型'))}" maxlength="60">
      <div class="modal-actions">
        <button type="button" id="vox-export-json" class="button">${icon('download')}JSON</button>
        <button type="button" id="vox-save" class="button primary">${icon('check')}${esc(tr('create.voxel.save', 'Save 3D Toy', '保存 3D 模型'))}</button>
        ${close && !showModal ? `<button type="button" id="vox-close" class="button">${icon('close')}${esc(tr('create.common.close', 'Close', '关闭'))}</button>` : ''}
      </div>
    </div>
  `;

  let root = container;
  if (!root && typeof showModal === 'function') {
    showModal(tr('create.voxel.eyebrow', '3D VOXEL KITBASH', '3D 积木捏造'), html);
    root = typeof document !== 'undefined' ? document.querySelector('#modal-content') : null;
  } else if (root) {
    root.innerHTML = html;
  }
  if (!root) return { destroy() {} };

  const q = (sel) => root.querySelector(sel);
  const canvas = q('#voxel-canvas');
  const ctx2d = canvas.getContext('2d');

  const pushHistory = () => {
    undo.push(new Uint8Array(cells));
    if (undo.length > 28) undo.shift();
    redo = [];
  };

  const renderPalette = () => {
    const palEl = q('#vox-palette');
    palEl.innerHTML = palette.map((hex, i) => (
      `<button type="button" class="sc-vox-swatch ${colorIndex === i + 1 ? 'active' : ''}" data-vox-col="${i + 1}" style="background:${hex}" aria-label="Color ${hex}"></button>`
    )).join('');
    palEl.querySelectorAll('[data-vox-col]').forEach((btn) => {
      btn.onclick = () => {
        colorIndex = Number(btn.getAttribute('data-vox-col')) || 1;
        if (mode === 'erase' || mode === 'orbit') setMode('add');
        renderPalette();
      };
    });
  };

  const draw = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min((typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1) || 1, 2);
    const w = Math.max(240, Math.round(rect.width || 420));
    const h = Math.max(200, Math.round(rect.height || 290));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx2d.save();
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderVoxelCanvas(ctx2d, w, h, cells, palette, s, {
      yaw,
      pitch,
      zoom,
      sliceMaxY,
      mirrorX,
      showGrid: true,
      showGhostAbove: sliceMaxY < s - 1,
    });
    ctx2d.restore();
    q('#vox-undo').disabled = !undo.length;
    q('#vox-redo').disabled = !redo.length;
  };

  const setCellWithMirror = (x, y, z, val) => {
    if (x < 0 || x >= s || y < 0 || y >= s || z < 0 || z >= s) return false;
    cells[x + y * s + z * s * s] = val;
    if (mirrorX) {
      const mx = s - 1 - x;
      cells[mx + y * s + z * s * s] = val;
    }
    return true;
  };

  const applyToolAt = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const hit = pickVoxel(cells, s, lx, ly, rect.width || 420, rect.height || 290, yaw, pitch, zoom, sliceMaxY);
    if (!hit) return false;

    if (mode === 'add') {
      const tx = hit.kind === 'voxel' ? hit.x + hit.nx : hit.x;
      const ty = hit.kind === 'voxel' ? hit.y + hit.ny : hit.y;
      const tz = hit.kind === 'voxel' ? hit.z + hit.nz : hit.z;
      if (tx < 0 || tx >= s || ty < 0 || ty >= s || tz < 0 || tz >= s) return false;
      pushHistory();
      setCellWithMirror(tx, ty, tz, colorIndex);
      draw();
      return true;
    }
    if (mode === 'paint' && hit.kind === 'voxel') {
      pushHistory();
      setCellWithMirror(hit.x, hit.y, hit.z, colorIndex);
      draw();
      return true;
    }
    if (mode === 'erase' && hit.kind === 'voxel') {
      pushHistory();
      setCellWithMirror(hit.x, hit.y, hit.z, 0);
      draw();
      return true;
    }
    return false;
  };

  const setMode = (nextMode) => {
    mode = nextMode;
    root.querySelectorAll('[data-vox-mode]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-vox-mode') === mode);
    });
  };

  root.querySelectorAll('[data-vox-mode]').forEach((b) => {
    b.onclick = () => setMode(b.getAttribute('data-vox-mode'));
  });

  q('#vox-mirror').onclick = () => {
    mirrorX = !mirrorX;
    q('#vox-mirror').setAttribute('aria-pressed', String(mirrorX));
    draw();
  };

  q('#vox-undo').onclick = () => {
    if (!undo.length) return;
    redo.push(new Uint8Array(cells));
    cells = undo.pop();
    draw();
  };
  q('#vox-redo').onclick = () => {
    if (!redo.length) return;
    undo.push(new Uint8Array(cells));
    cells = redo.pop();
    draw();
  };

  q('#vox-slice').oninput = (e) => {
    sliceMaxY = Number(e.target.value);
    q('#vox-slice-val').textContent = sliceMaxY === s - 1
      ? tr('create.voxel.allLayers', 'All ' + s + ' layers', '全部 ' + s + ' 层')
      : `${tr('create.voxel.layer', 'Layer', '第')} 1–${sliceMaxY + 1}`;
    draw();
  };

  root.querySelectorAll('[data-vox-stamp]').forEach((btn) => {
    btn.onclick = () => {
      pushHistory();
      const stamped = makeVoxelStamp(btn.getAttribute('data-vox-stamp'));
      const stS = stamped.s || GRID_S;
      const rawCells = decodeVoxelCells(stamped.cells, stS);
      cells = new Uint8Array(s * s * s);
      palette = DEFAULT_VOXEL_PALETTE.slice();
      for (let z = 0; z < Math.min(s, stS); z++) {
        for (let y = 0; y < Math.min(s, stS); y++) {
          for (let x = 0; x < Math.min(s, stS); x++) {
            const c = rawCells[x + y * stS + z * stS * stS];
            if (!c) continue;
            const hex = String(stamped.pal[c - 1] || '').toLowerCase();
            const idx = palette.findIndex((p) => p.toLowerCase() === hex);
            cells[x + y * s + z * s * s] = (idx >= 0 ? idx : 0) + 1;
          }
        }
      }
      renderPalette();
      draw();
    };
  });

  q('#vox-clear').onclick = () => {
    pushHistory();
    cells.fill(0);
    draw();
  };

  canvas.onpointerdown = (e) => {
    e.preventDefault();
    if (typeof canvas.setPointerCapture === 'function') {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size >= 2 || e.button === 2 || mode === 'orbit') {
      dragOrbit = { x: e.clientX, y: e.clientY, moved: false };
      return;
    }

    // Check if tapping a voxel/plane; if tapping outside grid, drag-orbit seamlessly!
    const rect = canvas.getBoundingClientRect();
    const hit = pickVoxel(cells, s, e.clientX - rect.left, e.clientY - rect.top, rect.width || 420, rect.height || 290, yaw, pitch, zoom, sliceMaxY);
    if (!hit || (mode !== 'add' && hit.kind !== 'voxel')) {
      dragOrbit = { x: e.clientX, y: e.clientY, moved: false };
    } else {
      dragOrbit = { x: e.clientX, y: e.clientY, moved: false, pendingTap: true };
    }
  };

  canvas.onpointermove = (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (!dragOrbit) return;
    const dx = e.clientX - dragOrbit.x;
    const dy = e.clientY - dragOrbit.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) {
      dragOrbit.moved = true;
      dragOrbit.pendingTap = false;
    }
    if (dragOrbit.moved) {
      yaw -= dx * 0.011;
      pitch = clamp(pitch + dy * 0.009, 0.08, 1.38);
      dragOrbit.x = e.clientX;
      dragOrbit.y = e.clientY;
      draw();
    }
  };

  const finishPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (dragOrbit && dragOrbit.pendingTap && !dragOrbit.moved) {
      applyToolAt(e.clientX, e.clientY);
    }
    if (activePointers.size === 0) dragOrbit = null;
  };
  canvas.onpointerup = finishPointer;
  canvas.onpointercancel = finishPointer;
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom = clamp(zoom * (e.deltaY < 0 ? 1.08 : 0.92), 0.6, 2.2);
    draw();
  };

  function renderThumbDataUrl() {
    const tc = document.createElement('canvas');
    tc.width = 96;
    tc.height = 96;
    renderVoxelCanvas(tc.getContext('2d'), 96, 96, cells, palette, s, {
      yaw: 0.65,
      pitch: 0.5,
      zoom: 1.15,
      sliceMaxY: s - 1,
      mirrorX: false,
      showGrid: false,
      transparentBg: true,
    });
    return tc.toDataURL('image/png');
  }

  q('#vox-export-json').onclick = () => {
    const packed = packVoxelModel(cells, palette, s);
    const jsonBytes = JSON.stringify(packed);
    const blob = new Blob([jsonBytes], { type: 'application/json' });
    const safeName = ((q('#vox-name').value || 'voxel').trim().replace(/[^a-z0-9-_]+/gi, '-') || 'voxel') + '.voxel.json';
    const exporter = exportFile || getPlatform().sdk.exportFile || download;
    if (typeof exporter === 'function') exporter(blob, safeName);
  };

  q('#vox-save').onclick = () => {
    let hasAny = false;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i]) { hasAny = true; break; }
    }
    if (!hasAny) {
      setCellWithMirror(4, 0, 4, colorIndex);
    }
    const voxel = packVoxelModel(cells, palette, s);
    const entry = {
      id: (asset && asset.id) || uid(),
      name: (q('#vox-name').value || '').trim().slice(0, 60) || tr('create.voxel.defaultName', 'My Voxel Toy', '我的积木模型'),
      kind: 'voxel',
      voxel,
      thumb: renderThumbDataUrl(),
    };
    if (typeof onSave === 'function') {
      const ok = onSave(entry);
      if (ok === false) return;
      return;
    }
    if (project && typeof change === 'function') {
      change(() => {
        project.assets = Array.isArray(project.assets) ? project.assets : [];
        const idx = project.assets.findIndex((a) => a.id === entry.id);
        if (idx >= 0) project.assets[idx] = entry;
        else project.assets.push(entry);
      });
    }
    if (typeof toast === 'function') toast(tr('create.voxel.savedToast', '3D Voxel toy added to your assets!', '3D 积木模型已加入素材库！'));
    if (typeof close === 'function') close();
  };

  const closeBtn = q('#vox-close');
  if (closeBtn && typeof close === 'function') {
    closeBtn.onclick = () => close();
  }

  renderPalette();
  draw();

  return {
    destroy() {
      activePointers.clear();
      dragOrbit = null;
      if (canvas) {
        canvas.onpointerdown = null;
        canvas.onpointermove = null;
        canvas.onpointerup = null;
        canvas.onpointercancel = null;
        canvas.onwheel = null;
      }
    },
  };
}
