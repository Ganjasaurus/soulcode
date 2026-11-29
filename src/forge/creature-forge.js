// SoulCode Creature & Animation Forge (4-tab Planetfolk Studio: Sculpt, Flipnote, Rig, Mocap).
// Chrome 61 / ES2017 / RedNote v9.55 compliant: zero optional-chaining, zero nullish-coalescing,
// zero OffscreenCanvas, zero enumerateDevices, zero fetch/eval, zero <form>, zero #RRGGBBAA, zero flex gap.

import * as THREE from 'three';
import {
  FORGE_LIMITS,
  CLAY_STARTERS,
  CLAY_TOOLS,
  CLAY_STAMPS,
  FLIP_BRUSHES,
  FLIP_PROJECTIONS,
  FLIP_EXPRESSIONS,
  RIG_PRESETS,
  CLIP_SLOTS,
  VOICE_STYLES,
  getPlatform,
} from '../contracts.js';
import { playVoice } from '../audio-synth.js';
import { icon as artIcon, esc as artEsc } from '../art.js';
import { validateCreature } from '../model.js';
import * as flipModDefault from './flipnote-canvas.js';
import * as mocapModDefault from './mocap-engine.js';

export const FORGE_TABS = ['sculpt', 'flipnote', 'rig', 'mocap'];

export const DEFAULT_CLAY_PALETTE = [
  '#ff9ec4', '#61dff3', '#ffca76', '#45b891',
  '#ab8cff', '#ff7a70', '#f6efe4', '#233242',
  '#9c7248', '#5d7387', '#ffe869', '#7ce88b',
  '#8be9ff', '#d8b4f8', '#f25f8c', '#ffffff',
];

// ---------------------------------------------------------------------------
// Dependency Injection Registry (wired by Step 3 merge; standalone-safe before merge)
// ---------------------------------------------------------------------------

const _deps = {
  memoryManager: null,
  clayEngine: null,
  rigEngine: null,
  mocapEngine: null,
  flipnoteMod: null,
};

export function initCreatureForgeDeps(partial) {
  if (!partial || typeof partial !== 'object') return _deps;
  if (partial.memoryManager) _deps.memoryManager = partial.memoryManager;
  if (partial.flipnoteMod) _deps.flipnoteMod = partial.flipnoteMod;
  if (partial.clayEngine) _deps.clayEngine = partial.clayEngine;
  if (partial.rigEngine) _deps.rigEngine = partial.rigEngine;
  if (partial.mocapEngine) _deps.mocapEngine = partial.mocapEngine;

  // Support flat function bag injection as well
  if (typeof partial.createClayVolume === 'function') {
    _deps.clayEngine = partial;
  }
  if (typeof partial.buildRigPreset === 'function') {
    _deps.rigEngine = partial;
  }
  if (typeof partial.createMocapEngine === 'function') {
    _deps.mocapEngine = partial;
  }
  if (typeof partial.createFlipnoteDoc === 'function') {
    _deps.flipnoteMod = partial;
  }
  return _deps;
}

export const registerCreatureForgeDeps = initCreatureForgeDeps;

// ---------------------------------------------------------------------------
// Pure Helpers (Clamp, Color, Rig Fallback, Clay Fallback, Clip Codec)
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeUid() {
  return 'cf_' + Math.random().toString(36).slice(2, 10);
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToRgb01(hex) {
  const s = String(hex || '#ff9ec4').replace('#', '');
  if (s.length !== 6) return [1, 0.35, 0.56];
  const n = parseInt(s, 16);
  if (isNaN(n)) return [1, 0.35, 0.56];
  return [
    srgbToLinear(((n >> 16) & 255) / 255),
    srgbToLinear(((n >> 8) & 255) / 255),
    srgbToLinear((n & 255) / 255),
  ];
}

function detectDefaultRamBudgetMiB() {
  if (_deps.memoryManager && typeof _deps.memoryManager.getStats === 'function') {
    const st = _deps.memoryManager.getStats();
    if (st && st.budgetBytes > 0) return Math.round(st.budgetBytes / (1024 * 1024));
  }
  let isLow = false;
  try {
    if (getPlatform().sdk.isXhsEnv()) isLow = true;
    else if (typeof window !== 'undefined' && window.xhs) isLow = true;
    else if (typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory <= 4) isLow = true;
    else if (typeof window !== 'undefined' && window.innerWidth && window.innerWidth < 900) isLow = true;
  } catch (e) { /* ignore */ }
  return isLow ? FORGE_LIMITS.ramBudgetsMiB.low : FORGE_LIMITS.ramBudgetsMiB.standard;
}

// Standalone Rig Preset Builder (used when rig-engine.js is not injected yet)
export function buildFallbackRigPreset(presetId) {
  const id = RIG_PRESETS.indexOf(presetId) >= 0 ? presetId : 'biped';
  if (id === 'blob') {
    return [
      { id: 'root', name: 'Root', parent: -1, pos: [0, 0.15, 0] },
      { id: 'belly', name: 'Belly', parent: 0, pos: [0, 0.5, 0] },
      { id: 'head', name: 'Head', parent: 1, pos: [0, 0.9, 0] },
      { id: 'crest', name: 'Crest', parent: 2, pos: [0, 1.25, 0] },
    ];
  }
  if (id === 'flier') {
    return [
      { id: 'root', name: 'Root', parent: -1, pos: [0, 0.55, 0] },
      { id: 'chest', name: 'Chest', parent: 0, pos: [0, 0.82, 0] },
      { id: 'head', name: 'Head', parent: 1, pos: [0, 1.12, 0.05] },
      { id: 'wingL', name: 'Wing L', parent: 1, pos: [-0.42, 0.88, 0] },
      { id: 'wingTipL', name: 'Tip L', parent: 3, pos: [-0.78, 0.94, -0.05] },
      { id: 'wingR', name: 'Wing R', parent: 1, pos: [0.42, 0.88, 0] },
      { id: 'wingTipR', name: 'Tip R', parent: 5, pos: [0.78, 0.94, -0.05] },
    ];
  }
  if (id === 'quadruped') {
    return [
      { id: 'root', name: 'Pelvis', parent: -1, pos: [0, 0.52, -0.2] },
      { id: 'spine', name: 'Spine', parent: 0, pos: [0, 0.58, 0.08] },
      { id: 'chest', name: 'Chest', parent: 1, pos: [0, 0.64, 0.3] },
      { id: 'head', name: 'Head', parent: 2, pos: [0, 0.94, 0.44] },
      { id: 'legFL', name: 'Front L', parent: 2, pos: [-0.22, 0.22, 0.28] },
      { id: 'legFR', name: 'Front R', parent: 2, pos: [0.22, 0.22, 0.28] },
      { id: 'legBL', name: 'Back L', parent: 0, pos: [-0.22, 0.22, -0.24] },
      { id: 'legBR', name: 'Back R', parent: 0, pos: [0.22, 0.22, -0.24] },
      { id: 'tail', name: 'Tail', parent: 0, pos: [0, 0.68, -0.44] },
      { id: 'ears', name: 'Ears', parent: 3, pos: [0, 1.2, 0.44] },
    ];
  }
  if (id === 'custom') {
    return [
      { id: 'root', name: 'Root', parent: -1, pos: [0, 0.2, 0] },
      { id: 'body', name: 'Core', parent: 0, pos: [0, 0.68, 0] },
      { id: 'head', name: 'Head', parent: 1, pos: [0, 1.12, 0] },
    ];
  }
  // Default: biped (10 bones)
  return [
    { id: 'root', name: 'Hips', parent: -1, pos: [0, 0.46, 0] },
    { id: 'spine', name: 'Spine', parent: 0, pos: [0, 0.68, 0] },
    { id: 'chest', name: 'Chest', parent: 1, pos: [0, 0.86, 0] },
    { id: 'head', name: 'Head', parent: 2, pos: [0, 1.14, 0] },
    { id: 'armL', name: 'Arm L', parent: 2, pos: [-0.34, 0.82, 0] },
    { id: 'handL', name: 'Hand L', parent: 4, pos: [-0.52, 0.62, 0.04] },
    { id: 'armR', name: 'Arm R', parent: 2, pos: [0.34, 0.82, 0] },
    { id: 'handR', name: 'Hand R', parent: 6, pos: [0.52, 0.62, 0.04] },
    { id: 'legL', name: 'Leg L', parent: 0, pos: [-0.18, 0.16, 0] },
    { id: 'legR', name: 'Leg R', parent: 0, pos: [0.18, 0.16, 0] },
  ];
}

export function computeFallbackSkinWeights(positions, bones) {
  const vc = Math.floor(positions.length / 3);
  const bc = Math.min(FORGE_LIMITS.maxBones, Math.max(1, bones.length));
  const skinIndex = new Uint16Array(vc * 4);
  const skinWeight = new Float32Array(vc * 4);
  for (let i = 0; i < vc; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    let b0 = 0, b1 = 0, w0 = 0, w1 = 0;
    for (let b = 0; b < bc; b++) {
      const bp = bones[b].pos || [0, 0.5, 0];
      const dx = px - bp[0], dy = py - bp[1], dz = pz - bp[2];
      const d2 = dx * dx + dy * dy + dz * dz + 0.015;
      const w = 1 / (d2 * d2);
      if (w > w0) {
        b1 = b0; w1 = w0;
        b0 = b; w0 = w;
      } else if (w > w1) {
        b1 = b; w1 = w;
      }
    }
    const sum = w0 + w1 || 1;
    skinIndex[i * 4] = b0;
    skinIndex[i * 4 + 1] = b1;
    skinIndex[i * 4 + 2] = 0;
    skinIndex[i * 4 + 3] = 0;
    skinWeight[i * 4] = w0 / sum;
    skinWeight[i * 4 + 1] = w1 / sum;
    skinWeight[i * 4 + 2] = 0;
    skinWeight[i * 4 + 3] = 0;
  }
  return { skinIndex: skinIndex, skinWeight: skinWeight };
}

// Standalone Procedural Clay Mesh Builder (smooth subdivided toy body + stroke sculpting + UVs)
export function buildFallbackClayMesh(clayState, projection) {
  const preset = CLAY_STARTERS.indexOf(clayState.preset) >= 0 ? clayState.preset : 'chibi';
  const baseRgb = hexToRgb01(clayState.color || '#ff9ec4');
  const proj = FLIP_PROJECTIONS.indexOf(projection) >= 0 ? projection : 'face';

  const parts = [];
  function addEllipsoid(cx, cy, cz, rx, ry, rz, segU, segV, rgb) {
    parts.push({ cx: cx, cy: cy, cz: cz, rx: rx, ry: ry, rz: rz, segU: segU, segV: segV, rgb: rgb || baseRgb });
  }

  if (preset === 'orb') {
    addEllipsoid(0, 0.72, 0, 0.56, 0.56, 0.54, 24, 18, baseRgb);
  } else if (preset === 'blob') {
    addEllipsoid(0, 0.56, 0, 0.62, 0.52, 0.58, 24, 18, baseRgb);
    addEllipsoid(0, 1.02, 0, 0.36, 0.28, 0.34, 16, 12, baseRgb);
  } else if (preset === 'pet') {
    addEllipsoid(0, 0.48, -0.05, 0.38, 0.32, 0.48, 20, 14, baseRgb);
    addEllipsoid(0, 0.92, 0.24, 0.38, 0.35, 0.36, 22, 16, baseRgb);
    addEllipsoid(-0.22, 1.24, 0.22, 0.11, 0.2, 0.08, 10, 8, baseRgb);
    addEllipsoid(0.22, 1.24, 0.22, 0.11, 0.2, 0.08, 10, 8, baseRgb);
    addEllipsoid(0, 0.62, -0.52, 0.09, 0.18, 0.16, 10, 8, baseRgb);
  } else if (preset === 'robot') {
    addEllipsoid(0, 0.52, 0, 0.36, 0.36, 0.28, 16, 12, baseRgb);
    addEllipsoid(0, 1.06, 0, 0.42, 0.34, 0.34, 20, 14, baseRgb);
    addEllipsoid(0, 1.46, 0, 0.06, 0.14, 0.06, 8, 6, [0.38, 0.87, 0.95]);
    addEllipsoid(-0.44, 0.66, 0, 0.11, 0.24, 0.11, 10, 8, baseRgb);
    addEllipsoid(0.44, 0.66, 0, 0.11, 0.24, 0.11, 10, 8, baseRgb);
  } else if (preset === 'ghost') {
    addEllipsoid(0, 0.78, 0, 0.48, 0.62, 0.46, 24, 18, baseRgb);
    addEllipsoid(-0.38, 0.72, 0.08, 0.14, 0.1, 0.1, 10, 8, baseRgb);
    addEllipsoid(0.38, 0.72, 0.08, 0.14, 0.1, 0.1, 10, 8, baseRgb);
  } else {
    // chibi (Mochi buddy)
    addEllipsoid(0, 0.46, 0, 0.34, 0.34, 0.3, 18, 14, baseRgb);
    addEllipsoid(0, 1.02, 0, 0.44, 0.4, 0.4, 24, 18, baseRgb);
    addEllipsoid(-0.42, 0.58, 0.04, 0.11, 0.2, 0.11, 10, 8, baseRgb);
    addEllipsoid(0.42, 0.58, 0.04, 0.11, 0.2, 0.11, 10, 8, baseRgb);
    addEllipsoid(-0.16, 0.14, 0.04, 0.12, 0.14, 0.15, 10, 8, baseRgb);
    addEllipsoid(0.16, 0.14, 0.04, 0.12, 0.14, 0.15, 10, 8, baseRgb);
  }

  // Add stamp parts from strokes
  const strokes = Array.isArray(clayState.strokes) ? clayState.strokes : [];
  for (let s = 0; s < strokes.length; s++) {
    const st = strokes[s];
    if (!st || st.tool !== 'stamp') continue;
    const sc = clamp(Number(st.size) || 0.18, 0.08, 0.42);
    const srgb = st.color ? hexToRgb01(st.color) : baseRgb;
    const sx = Number(st.x) || 0, sy = clamp(Number(st.y) || 1.0, 0.1, 1.6), sz = Number(st.z) || 0.2;
    const rx = st.stamp === 'wing' ? sc * 1.4 : st.stamp === 'horn' ? sc * 0.45 : sc * 0.7;
    const ry = st.stamp === 'ear' || st.stamp === 'horn' ? sc * 1.35 : sc * 0.65;
    const rz = st.stamp === 'tail' || st.stamp === 'snout' ? sc * 1.3 : sc * 0.6;
    addEllipsoid(sx, sy, sz, rx, ry, rz, 10, 8, srgb);
    if (st.mirrorX && Math.abs(sx) > 0.03) {
      addEllipsoid(-sx, sy, sz, rx, ry, rz, 10, 8, srgb);
    }
  }

  let totalV = 0, totalI = 0;
  for (let p = 0; p < parts.length; p++) {
    totalV += (parts[p].segU + 1) * (parts[p].segV + 1);
    totalI += parts[p].segU * parts[p].segV * 6;
  }

  const positions = new Float32Array(totalV * 3);
  const normals = new Float32Array(totalV * 3);
  const colors = new Float32Array(totalV * 3);
  const uvs = new Float32Array(totalV * 2);
  const uvMask = new Float32Array(totalV);
  const indices = new Uint16Array(totalI);

  let vOff = 0, iOff = 0;
  for (let p = 0; p < parts.length; p++) {
    const pt = parts[p];
    const baseV = vOff;
    for (let iv = 0; iv <= pt.segV; iv++) {
      const v = iv / pt.segV;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi), cosP = Math.cos(phi);
      for (let iu = 0; iu <= pt.segU; iu++) {
        const u = iu / pt.segU;
        const th = u * Math.PI * 2;
        const nx = Math.sin(th) * sinP;
        const ny = cosP;
        const nz = Math.cos(th) * sinP;
        let x = pt.cx + nx * pt.rx;
        let y = pt.cy + ny * pt.ry;
        let z = pt.cz + nz * pt.rz;
        if (preset === 'ghost' && y < 0.35) {
          const wave = Math.sin(th * 5) * 0.05;
          y = Math.max(0.04, y + wave);
        }
        positions[vOff * 3] = x;
        positions[vOff * 3 + 1] = Math.max(0, y);
        positions[vOff * 3 + 2] = z;
        normals[vOff * 3] = nx;
        normals[vOff * 3 + 1] = ny;
        normals[vOff * 3 + 2] = nz;
        colors[vOff * 3] = pt.rgb[0];
        colors[vOff * 3 + 1] = pt.rgb[1];
        colors[vOff * 3 + 2] = pt.rgb[2];
        vOff++;
      }
    }
    const stride = pt.segU + 1;
    for (let iv = 0; iv < pt.segV; iv++) {
      for (let iu = 0; iu < pt.segU; iu++) {
        const a = baseV + iv * stride + iu;
        const b = a + stride;
        indices[iOff++] = a;
        indices[iOff++] = b;
        indices[iOff++] = a + 1;
        indices[iOff++] = b;
        indices[iOff++] = b + 1;
        indices[iOff++] = a + 1;
      }
    }
  }

  // Apply non-stamp sculpt / paint strokes onto vertices
  for (let s = 0; s < strokes.length; s++) {
    const st = strokes[s];
    if (!st || st.tool === 'stamp') continue;
    const rad = clamp(Number(st.size) || 0.22, 0.06, 0.65);
    const str = clamp(Number(st.strength) || 0.5, 0.05, 1);
    const srgb = st.color ? hexToRgb01(st.color) : null;
    const passes = st.mirrorX && Math.abs(Number(st.x) || 0) > 0.02 ? [1, -1] : [1];
    for (let mp = 0; mp < passes.length; mp++) {
      const sx = (Number(st.x) || 0) * passes[mp];
      const sy = Number(st.y) || 0.9;
      const sz = Number(st.z) || 0.3;
      const r2 = rad * rad;
      for (let i = 0; i < totalV; i++) {
        const dx = positions[i * 3] - sx;
        const dy = positions[i * 3 + 1] - sy;
        const dz = positions[i * 3 + 2] - sz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        const w = 1 - d2 / r2;
        const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
        if (st.tool === 'add' || st.tool === 'inflate') {
          const push = w * str * (st.tool === 'inflate' ? 0.16 : 0.12);
          positions[i * 3] += nx * push;
          positions[i * 3 + 1] = Math.max(0, positions[i * 3 + 1] + ny * push);
          positions[i * 3 + 2] += nz * push;
          if (srgb && st.tool === 'add') {
            colors[i * 3] = colors[i * 3] * (1 - w * 0.75) + srgb[0] * (w * 0.75);
            colors[i * 3 + 1] = colors[i * 3 + 1] * (1 - w * 0.75) + srgb[1] * (w * 0.75);
            colors[i * 3 + 2] = colors[i * 3 + 2] * (1 - w * 0.75) + srgb[2] * (w * 0.75);
          }
        } else if (st.tool === 'carve' || st.tool === 'hole') {
          const pull = w * str * (st.tool === 'hole' ? 0.22 : 0.12);
          positions[i * 3] -= nx * pull;
          positions[i * 3 + 1] = Math.max(0, positions[i * 3 + 1] - ny * pull);
          positions[i * 3 + 2] -= nz * pull;
        } else if (st.tool === 'pinch') {
          positions[i * 3] -= dx * w * str * 0.35;
          positions[i * 3 + 1] -= dy * w * str * 0.35;
          positions[i * 3 + 2] -= dz * w * str * 0.35;
        } else if (st.tool === 'smooth') {
          positions[i * 3] -= dx * w * str * 0.12;
          positions[i * 3 + 2] -= dz * w * str * 0.12;
        } else if (st.tool === 'paint' && srgb) {
          const pw = clamp(w * str * 1.3, 0, 1);
          colors[i * 3] = colors[i * 3] * (1 - pw) + srgb[0] * pw;
          colors[i * 3 + 1] = colors[i * 3 + 1] * (1 - pw) + srgb[1] * pw;
          colors[i * 3 + 2] = colors[i * 3 + 2] * (1 - pw) + srgb[2] * pw;
        }
      }
    }
  }

  // Compute Flipnote UVs + uvMask for face / wrap / triplanar
  const faceCenterY = preset === 'orb' ? 0.74 : preset === 'blob' ? 0.64 : preset === 'pet' ? 0.94 : 1.02;
  const faceHalf = preset === 'orb' ? 0.36 : 0.3;
  for (let i = 0; i < totalV; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    if (proj === 'wrap') {
      const ang = Math.atan2(x, z);
      uvs[i * 2] = ang / (Math.PI * 2) + 0.5;
      uvs[i * 2 + 1] = clamp(y / 1.45, 0, 1);
      uvMask[i] = 1;
    } else if (proj === 'triplanar') {
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      if (az >= ax && az >= ay) {
        uvs[i * 2] = clamp(x * 0.8 + 0.5, 0, 1);
        uvs[i * 2 + 1] = clamp(y / 1.45, 0, 1);
      } else if (ax >= ay) {
        uvs[i * 2] = clamp(z * 0.8 + 0.5, 0, 1);
        uvs[i * 2 + 1] = clamp(y / 1.45, 0, 1);
      } else {
        uvs[i * 2] = clamp(x * 0.8 + 0.5, 0, 1);
        uvs[i * 2 + 1] = clamp(z * 0.8 + 0.5, 0, 1);
      }
      uvMask[i] = 1;
    } else {
      // Face decal window on front (+Z) of head
      const u = (x / (faceHalf * 2)) + 0.5;
      const v = ((y - faceCenterY) / (faceHalf * 2)) + 0.5;
      uvs[i * 2] = clamp(u, 0, 1);
      uvs[i * 2 + 1] = clamp(v, 0, 1);
      uvMask[i] = z > 0.05 && nz > 0.15 && u >= 0.02 && u <= 0.98 && v >= 0.02 && v <= 0.98 ? 1 : 0;
    }
  }

  return {
    positions: positions,
    normals: normals,
    colors: colors,
    uvs: uvs,
    uvMask: uvMask,
    indices: indices,
  };
}

// Quantized Int8 Euler Clip Codec Fallback (matches rig-engine contract <= 60 frames @ 15 Hz)
function encodeFallbackClip(frames, boneCount) {
  const fc = Math.min(FORGE_LIMITS.maxClipFrames, frames.length);
  const bc = Math.min(FORGE_LIMITS.maxBones, Math.max(1, boneCount));
  const bytes = new Uint8Array(2 + fc * bc * 3);
  bytes[0] = fc;
  bytes[1] = bc;
  let k = 2;
  for (let f = 0; f < fc; f++) {
    const pose = frames[f] || [];
    for (let b = 0; b < bc; b++) {
      const e = pose[b] || [0, 0, 0];
      bytes[k++] = (clamp(Math.round((e[0] || 0) * 64), -127, 127) + 256) & 255;
      bytes[k++] = (clamp(Math.round((e[1] || 0) * 64), -127, 127) + 256) & 255;
      bytes[k++] = (clamp(Math.round((e[2] || 0) * 64), -127, 127) + 256) & 255;
    }
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
}

function decodeFallbackClip(str) {
  if (typeof str !== 'string' || !str) return null;
  let bin = '';
  try {
    bin = typeof atob === 'function' ? atob(str) : Buffer.from(str, 'base64').toString('binary');
  } catch (e) {
    return null;
  }
  if (bin.length < 2) return null;
  const fc = bin.charCodeAt(0) & 255;
  const bc = bin.charCodeAt(1) & 255;
  if (!fc || !bc || bin.length < 2 + fc * bc * 3) return null;
  const frames = [];
  let k = 2;
  for (let f = 0; f < fc; f++) {
    const pose = [];
    for (let b = 0; b < bc; b++) {
      const rx = ((bin.charCodeAt(k++) & 255) << 24 >> 24) / 64;
      const ry = ((bin.charCodeAt(k++) & 255) << 24 >> 24) / 64;
      const rz = ((bin.charCodeAt(k++) & 255) << 24 >> 24) / 64;
      pose.push([rx, ry, rz]);
    }
    frames.push(pose);
  }
  return frames;
}

function evaluateProceduralPose(bones, slot, t, puppet) {
  const out = [];
  const px = puppet ? puppet.nx : 0;
  const py = puppet ? puppet.ny : 0;
  const boost = puppet && puppet.boost ? 1 : 0;
  for (let i = 0; i < bones.length; i++) {
    const id = bones[i].id || '';
    let rx = 0, ry = 0, rz = 0;
    if (slot === 'walk') {
      const sw = Math.sin(t * 7);
      if (id.indexOf('leg') === 0) rx = (id.indexOf('L') > 0 || id.indexOf('FL') > 0 ? sw : -sw) * 0.45;
      else if (id.indexOf('arm') === 0) rx = (id.indexOf('L') > 0 ? -sw : sw) * 0.35;
      else if (id === 'root') rz = sw * 0.06;
    } else if (slot === 'jump') {
      const jp = Math.sin(t * 5);
      if (id.indexOf('arm') === 0 || id.indexOf('wing') === 0) rz = (id.indexOf('L') > 0 ? 0.55 : -0.55) * (0.6 + 0.4 * jp);
      else if (id === 'head') rx = -0.18;
    } else if (slot === 'emote') {
      const wv = Math.sin(t * 9);
      if (id === 'armR' || id === 'wingR') { rz = -0.85 + wv * 0.32; }
      else if (id === 'head') { rz = Math.sin(t * 4.5) * 0.18; }
      else if (id === 'tail') { ry = wv * 0.45; }
    } else {
      // idle breathing
      const br = Math.sin(t * 2.6);
      if (id === 'spine' || id === 'chest' || id === 'belly') rx = br * 0.05;
      else if (id === 'head') rz = Math.sin(t * 1.7) * 0.05;
      else if (id.indexOf('wing') === 0) rz = (id.indexOf('L') > 0 ? 1 : -1) * br * 0.22;
      else if (id === 'tail') ry = Math.sin(t * 3.4) * 0.25;
    }
    // Additive puppet / mocap tracking
    if (px || py || boost) {
      if (id === 'head') {
        ry += px * 0.65;
        rx += py * 0.45;
        rz += px * -0.18;
      } else if (id === 'spine' || id === 'chest' || id === 'body' || id === 'belly') {
        ry += px * 0.25;
        rx += py * 0.2;
      } else if (id === 'armL' || id === 'wingL') {
        rz += clamp(-px * 0.4 + (boost ? 0.65 : 0), -1.1, 1.1);
      } else if (id === 'armR' || id === 'wingR') {
        rz += clamp(-px * 0.4 - (boost ? 0.65 : 0), -1.1, 1.1);
      }
    }
    out.push([rx, ry, rz]);
  }
  return out;
}

// Default 4-frame blinking Flipnote face strip (used only if flipnote-canvas.js isn't injected yet)
function makeFallbackFlipnoteStrip(size) {
  const fw = size === FORGE_LIMITS.maxFlipSize ? FORGE_LIMITS.maxFlipSize : FORGE_LIMITS.defaultFlipSize;
  if (flipModDefault && typeof flipModDefault.makeDefaultFlipnote === 'function' && typeof flipModDefault.bakeFlipnoteStrip === 'function') {
    return flipModDefault.bakeFlipnoteStrip(flipModDefault.makeDefaultFlipnote('mochi', fw));
  }
  const frames = 4;
  if (typeof document === 'undefined') {
    return {
      src: '',
      size: fw,
      width: fw * frames,
      height: fw,
      frames: frames,
      fps: 6,
      frameWidth: fw,
      frameHeight: fw,
      projection: 'face',
      expressions: { neutral: [0, 1], blink: [2, 2], happy: [3, 3], talk: [0, 3], ouch: [2, 2] },
    };
  }
  const c = document.createElement('canvas');
  c.width = fw * frames;
  c.height = fw;
  const g = c.getContext('2d');
  for (let f = 0; f < frames; f++) {
    const ox = f * fw;
    g.fillStyle = '#233242';
    if (f === 2) {
      // blink
      g.fillRect(ox + Math.round(fw * 0.24), Math.round(fw * 0.44), Math.round(fw * 0.14), Math.max(2, Math.round(fw * 0.05)));
      g.fillRect(ox + Math.round(fw * 0.62), Math.round(fw * 0.44), Math.round(fw * 0.14), Math.max(2, Math.round(fw * 0.05)));
    } else {
      const eh = f === 3 ? Math.round(fw * 0.12) : Math.round(fw * 0.16);
      g.beginPath();
      g.arc(ox + fw * 0.31, fw * 0.43, eh * 0.55, 0, Math.PI * 2);
      g.arc(ox + fw * 0.69, fw * 0.43, eh * 0.55, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.fillRect(ox + Math.round(fw * 0.29), Math.round(fw * 0.38), Math.max(2, Math.round(fw * 0.05)), Math.max(2, Math.round(fw * 0.05)));
      g.fillRect(ox + Math.round(fw * 0.67), Math.round(fw * 0.38), Math.max(2, Math.round(fw * 0.05)), Math.max(2, Math.round(fw * 0.05)));
    }
    // Rosy cheeks
    g.fillStyle = 'rgba(255,110,150,0.65)';
    g.fillRect(ox + Math.round(fw * 0.16), Math.round(fw * 0.53), Math.round(fw * 0.12), Math.round(fw * 0.06));
    g.fillRect(ox + Math.round(fw * 0.72), Math.round(fw * 0.53), Math.round(fw * 0.12), Math.round(fw * 0.06));
    // Smile
    g.strokeStyle = '#233242';
    g.lineWidth = Math.max(2, Math.round(fw * 0.045));
    g.lineCap = 'round';
    g.beginPath();
    g.arc(ox + fw * 0.5, fw * 0.53, fw * (f === 3 ? 0.12 : 0.08), 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
  }
  return {
    src: c.toDataURL('image/png'),
    width: fw * frames,
    height: fw,
    frames: frames,
    fps: 6,
    frameWidth: fw,
    frameHeight: fw,
    projection: 'face',
    expressions: { neutral: [0, 1], blink: [2, 2], happy: [3, 3], talk: [0, 3], ouch: [2, 2] },
  };
}

export function brushSizeToRadius(size) {
  const sz = Number.isFinite(Number(size)) ? Number(size) : 0.22;
  return clamp(Math.round(sz * 165) / 100, 0.08, 1.15);
}

export function computeFlipFrameUvRect(frameIdx, totalFrames, frameWidth) {
  const n = Math.max(1, Math.floor(Number(totalFrames) || 1));
  const f = clamp(Math.floor(Number(frameIdx) || 0), 0, n - 1);
  const fw = Math.max(1, Math.floor(Number(frameWidth) || 64));
  const halfTexel = 0.5 / fw;
  return [
    (f + halfTexel) / n,
    Math.max(0, 1 - 2 * halfTexel) / n,
    0,
    1,
  ];
}

export function unwrapMocapPoseEvent(evt) {
  if (!evt || typeof evt !== 'object') {
    return { nx: 0, ny: 0, boost: false, expression: null, pose: null, tracking: null, source: '' };
  }
  const trk = (evt.tracking && typeof evt.tracking === 'object') ? evt.tracking : evt;
  const rawX = trk.headYaw !== undefined ? Number(trk.headYaw) : Number(trk.bodyX);
  const rawY = trk.headPitch !== undefined ? Number(trk.headPitch) : Number(trk.bodyY);
  const nx = clamp(Number.isFinite(rawX) ? rawX : 0, -1, 1);
  const ny = clamp(Number.isFinite(rawY) ? rawY : 0, -1, 1);
  const mouth = Number(trk.mouthOpen) || 0;
  const arms = Math.max(Number(trk.leftArm) || 0, Number(trk.rightArm) || 0);
  const boost = mouth > 0.45 || arms > 0.65;
  const exprRaw = evt.expression || trk.expression || '';
  const expression = FLIP_EXPRESSIONS.indexOf(exprRaw) >= 0 ? exprRaw : null;
  const pose = Array.isArray(evt.pose) && evt.pose.length ? evt.pose : null;
  return {
    nx: nx,
    ny: ny,
    boost: boost,
    expression: expression,
    pose: pose,
    tracking: trk,
    source: typeof evt.source === 'string' ? evt.source : '',
  };
}

// ---------------------------------------------------------------------------
// Localized Label Helper (uses ctx.t('forge.*') when present, with en/zh-CN fallback)
// ---------------------------------------------------------------------------

function makeTranslator(ctx) {
  const tFn = ctx && typeof ctx.t === 'function' ? ctx.t : null;
  const isZh = (function () {
    const l = ctx && typeof ctx.lang === 'function' ? ctx.lang() : (ctx && ctx.lang ? String(ctx.lang) : '');
    return /^zh/i.test(l);
  })();
  return function tr(key, enText, zhText, params) {
    let out = '';
    if (tFn) {
      try { out = tFn(key, params); } catch (e) { out = ''; }
    }
    if (!out || out === key) out = isZh ? zhText : enText;
    if (params) {
      out = String(out).replace(/\{([a-zA-Z0-9_]+)\}/g, function (m, k) {
        return params[k] === undefined || params[k] === null ? m : String(params[k]);
      });
    }
    return out;
  };
}

const STARTER_LABELS = {
  orb: ['Orb', '圆球'],
  blob: ['Blob', '果冻团'],
  chibi: ['Chibi', '二头身'],
  pet: ['Pet', '小萌宠'],
  robot: ['Bot', '小机甲'],
  ghost: ['Sprite', '小幽灵'],
};

const TOOL_LABELS = {
  add: ['Add', '堆泥'],
  carve: ['Carve', '挖削'],
  smooth: ['Smooth', '抹平'],
  paint: ['Paint', '上色'],
  inflate: ['Inflate', '鼓起'],
  pinch: ['Pinch', '捏尖'],
  stamp: ['Stamp', '印章'],
  hole: ['Hole', '打孔'],
};

const STAMP_LABELS = {
  ear: ['Ear', '耳朵'],
  horn: ['Horn', '小角'],
  tail: ['Tail', '尾巴'],
  wing: ['Wing', '翅膀'],
  snout: ['Snout', '鼻吻'],
  paw: ['Paw', '爪垫'],
};

const PROJ_LABELS = {
  face: ['Face', '正脸贴合'],
  wrap: ['Wrap', '环绕包裹'],
  triplanar: ['Triplanar', '三面投射'],
};

const EXPR_LABELS = {
  neutral: ['Calm', '平静'],
  happy: ['Happy', '开心'],
  blink: ['Blink', '眨眼'],
  talk: ['Talk', '说话'],
  ouch: ['Ouch', '受惊'],
};

const RIG_LABELS = {
  biped: ['Biped', '双足'],
  quadruped: ['Quadruped', '四足'],
  blob: ['Blob', '软团'],
  flier: ['Flier', '飞翼'],
  custom: ['Custom', '自定义'],
};

const CLIP_LABELS = {
  idle: ['Idle', '待机'],
  walk: ['Walk', '行走'],
  jump: ['Jump', '跳跃'],
  emote: ['Wave', '招手'],
};

// ---------------------------------------------------------------------------
// Main Studio Entry: openCreatureForge(ctx)
// ---------------------------------------------------------------------------

export function openCreatureForge(ctx) {
  const opts = ctx || {};
  const icon = typeof opts.icon === 'function' ? opts.icon : artIcon;
  const esc = typeof opts.esc === 'function' ? opts.esc : artEsc;
  const tr = makeTranslator(opts);
  const existing = opts.asset && opts.asset.creature ? opts.asset : null;
  const initCreature = existing ? existing.creature : null;

  const flipMod = opts.flipnoteMod || _deps.flipnoteMod || flipModDefault;
  const clayEng = opts.clayEngine || _deps.clayEngine;
  const rigEng = opts.rigEngine || _deps.rigEngine;
  const mocapEng = opts.mocapEngine || _deps.mocapEngine || mocapModDefault;
  const memMgr = opts.memoryManager || _deps.memoryManager;

  // Editable state
  let creatureName = (existing && existing.name) || tr('forge.defaultName', 'Mochi Buddy', '团子伙伴');
  let activeTab = 'sculpt';
  let stageMode = 'act'; // 'act' | 'orbit'
  let mirrorX = true;

  // Clay state + 8-step history
  const initClay = (initCreature && initCreature.clay) || {};
  let clayState = {
    preset: CLAY_STARTERS.indexOf(initClay.preset) >= 0 ? initClay.preset : 'chibi',
    color: initClay.color || '#ff9ec4',
    gridSize: clamp(Number(initClay.gridSize) || FORGE_LIMITS.defaultClayGrid, FORGE_LIMITS.minClayGrid, FORGE_LIMITS.maxClayGrid),
    palette: Array.isArray(initClay.palette) && initClay.palette.length ? initClay.palette.slice(0, 16) : DEFAULT_CLAY_PALETTE.slice(),
    strokes: Array.isArray(initClay.strokes) ? JSON.parse(JSON.stringify(initClay.strokes)) : [],
    data: typeof initClay.data === 'string' ? initClay.data : (typeof initClay === 'string' ? initClay : ''),
  };
  let clayTool = 'add';
  let clayStamp = 'ear';
  let clayColor = clayState.color || DEFAULT_CLAY_PALETTE[0];
  let brushSize = 0.22;
  let brushStrength = 0.55;
  let clayField = null;
  let clayHistory = null;
  const fallbackUndo = [];
  const fallbackRedo = [];

  if (clayEng && typeof clayEng.createClayVolume === 'function') {
    try {
      if (clayState.data && typeof clayEng.decodeClayVolume === 'function') {
        clayField = clayEng.decodeClayVolume(initClay && initClay.data ? initClay : clayState);
      } else {
        clayField = clayEng.createClayVolume(clayState.preset, clayState.gridSize, clayState.palette);
        if (clayState.strokes.length && typeof clayEng.applyClayStroke === 'function') {
          for (let i = 0; i < clayState.strokes.length; i++) clayEng.applyClayStroke(clayField, clayState.strokes[i]);
        }
      }
      if (typeof clayEng.createClayHistory === 'function') {
        clayHistory = clayEng.createClayHistory(FORGE_LIMITS.maxUndoSteps);
      }
    } catch (e) { clayField = null; }
  }

  // Flipnote state (validate intrinsic PNG/WebP header BEFORE any decode allocation or Image load)
  const initFlip = (initCreature && initCreature.flipnote) || null;
  let projection = (initFlip && FLIP_PROJECTIONS.indexOf(initFlip.projection) >= 0) ? initFlip.projection : 'face';
  let flipDoc = null;
  let flipBaked = null;
  let flipEdited = false;
  if (initFlip && initFlip.src) {
    const hdrCheck = (flipMod && flipMod.validateFlipnoteStripHeader) || flipModDefault.validateFlipnoteStripHeader;
    if (typeof hdrCheck === 'function') {
      hdrCheck(initFlip.src, initFlip);
    }
    flipBaked = Object.assign({}, initFlip);
    if (flipMod && typeof flipMod.hydrateFlipnoteDocFromStrip === 'function') {
      flipDoc = flipMod.hydrateFlipnoteDocFromStrip(initFlip);
      if (flipDoc) flipDoc.projection = projection;
    }
  } else if (flipMod && typeof flipMod.makeDefaultFlipnote === 'function' && typeof flipMod.bakeFlipnoteStrip === 'function') {
    flipDoc = flipMod.makeDefaultFlipnote(clayState.preset, FORGE_LIMITS.defaultFlipSize);
    flipDoc.projection = projection;
    flipBaked = flipMod.bakeFlipnoteStrip(flipDoc);
  } else {
    flipBaked = makeFallbackFlipnoteStrip(FORGE_LIMITS.defaultFlipSize);
  }
  flipBaked.projection = projection;
  let flipMountHandle = null;
  let activeExpression = 'neutral';

  // Rig state
  const initRig = (initCreature && initCreature.rig) || {};
  let rigPreset = RIG_PRESETS.indexOf(initRig.preset) >= 0 ? initRig.preset : 'biped';
  let bones = Array.isArray(initRig.bones) && initRig.bones.length >= FORGE_LIMITS.minBones
    ? JSON.parse(JSON.stringify(initRig.bones)).slice(0, FORGE_LIMITS.maxBones)
    : (rigEng && typeof rigEng.buildRigPreset === 'function'
      ? rigEng.buildRigPreset(rigPreset)
      : buildFallbackRigPreset(rigPreset));
  let selectedBoneIndex = 0;
  let previewClipSlot = 'idle';

  // Clips & Mocap state
  const clips = Object.assign({}, (initCreature && initCreature.clips) || {});
  let puppet = { nx: 0, ny: 0, boost: false };
  let liveMocapPose = null;
  let gyroEnabled = false;
  let stopGyroFn = null;
  let cameraActive = false;
  let trainerActive = false;
  let cameraStream = null;
  let cameraVideo = null;
  let mocapInstance = null;
  let recordingSlot = '';
  let recordFrames = [];
  let recordTimer = 0;
  let playingRecorded = false;
  const initVoice = existing && existing.creature && existing.creature.voice;
  const creatureVoice = initVoice && typeof initVoice === 'object'
    ? { style: VOICE_STYLES.indexOf(initVoice.style) >= 0 ? initVoice.style : 'none', pitch: clamp(Number(initVoice.pitch) || 1, 0.5, 2.0) }
    : { style: 'none', pitch: 1.0 };

  // 3D / 2D Stage state
  let yaw = 0.35;
  let pitch = 0.22;
  let zoom = 1.0;
  let rafId = 0;
  let destroyed = false;
  let glRenderer = null;
  let glScene = null;
  let glCamera = null;
  let discGeo = null;
  let discMat = null;
  let skinnedMesh = null;
  let flipTexture = null;
  let flipUniforms = null;
  let previewBytes = 0;
  const budgetMiB = detectDefaultRamBudgetMiB();

  // Build HTML inside #modal or custom container
  const eyebrow = tr('forge.eyebrow', 'CLAY · FLIPNOTE · RIG · MOCAP', '泥塑 · 翻页绘 · 骨骼 · 动捕');
  const html = [
    '<div class="cf-root" id="creature-forge">',
    '  <div class="cf-header">',
    '    <div class="cf-title-row">',
    '      <span class="cf-spark">' + icon('sparkles') + '</span>',
    '      <input type="text" id="forge-name" class="cf-name-input" value="' + esc(creatureName) + '" maxlength="50" aria-label="' + esc(tr('forge.nameAria', 'Creature name', '生物名称')) + '">',
    '      <span id="forge-ram-pill" class="cf-ram-pill" role="status">RAM -- / ' + budgetMiB + ' MB</span>',
    '      <button type="button" id="forge-save" class="button primary cf-save-btn">' + icon('check') + '<span>' + esc(tr('forge.save', 'Save to World', '保存到世界')) + '</span></button>',
    (opts.close && !opts.showModal ? '<button type="button" id="forge-close" class="icon-button" aria-label="Close">' + icon('close') + '</button>' : ''),
    '    </div>',
    '    <div class="cf-tabs" role="tablist">',
    FORGE_TABS.map(function (tabId) {
      const defEn = tabId === 'sculpt' ? 'Sculpt' : tabId === 'flipnote' ? 'Flipnote' : tabId === 'rig' ? 'Rig' : 'Mocap';
      const defZh = tabId === 'sculpt' ? '塑形' : tabId === 'flipnote' ? '翻页绘' : tabId === 'rig' ? '骨骼' : '动捕';
      return '<button type="button" role="tab" class="cf-tab' + (tabId === activeTab ? ' active' : '') + '" data-forge-tab="' + tabId + '" aria-selected="' + (tabId === activeTab ? 'true' : 'false') + '">' +
        esc(tr('forge.tab.' + tabId, defEn, defZh)) + '</button>';
    }).join(''),
    '    </div>',
    '  </div>',
    '  <div class="cf-body">',
    '    <div class="cf-stage" id="forge-stage">',
    '      <canvas id="forge-preview-canvas" class="cf-canvas"></canvas>',
    '      <canvas id="forge-gizmo-canvas" class="cf-gizmo"></canvas>',
    '      <canvas id="cf-mocap-pip" class="cf-mocap-pip" width="160" height="160" hidden></canvas>',
    '      <div class="cf-stage-pills">',
    '        <button type="button" class="cf-pill active" data-stage-mode="act" id="forge-mode-act" title="' + esc(tr('forge.mode.act', 'Sculpt / Interact', '操作')) + '">' + icon('edit') + '</button>',
    '        <button type="button" class="cf-pill" data-stage-mode="orbit" id="forge-mode-orbit" title="' + esc(tr('forge.mode.orbit', 'Orbit view', '旋转视角')) + '">' + icon('rotate') + '</button>',
    '        <button type="button" class="cf-pill active" id="forge-mirror" aria-pressed="true" title="' + esc(tr('forge.mirror', 'Mirror X', '左右对称')) + '">X</button>',
    '        <button type="button" class="cf-pill" id="forge-undo" title="' + esc(tr('act.undo', 'Undo', '撤销')) + '">' + icon('undo') + '</button>',
    '        <button type="button" class="cf-pill" id="forge-redo" title="' + esc(tr('act.redo', 'Redo', '重做')) + '">' + icon('redo') + '</button>',
    '      </div>',
    '    </div>',
    '    <div class="cf-drawer" id="forge-drawer">',
    '      <div class="cf-pane" data-forge-pane="sculpt"></div>',
    '      <div class="cf-pane" data-forge-pane="flipnote" hidden></div>',
    '      <div class="cf-pane" data-forge-pane="rig" hidden></div>',
    '      <div class="cf-pane" data-forge-pane="mocap" hidden></div>',
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');

  let root = opts.container || null;
  let modalEl = null;
  if (!root && typeof opts.showModal === 'function') {
    opts.showModal(eyebrow, html);
    if (typeof document !== 'undefined') {
      root = document.querySelector('#modal-content');
      modalEl = document.querySelector('#modal');
    }
  } else if (root) {
    root.innerHTML = html;
  }

  const q = function (sel) { return root ? root.querySelector(sel) : null; };
  const qa = function (sel) { return root ? Array.prototype.slice.call(root.querySelectorAll(sel)) : []; };
  const previewCanvas = q('#forge-preview-canvas');
  const gizmoCanvas = q('#forge-gizmo-canvas');

  // -------------------------------------------------------------------------
  // Memory Manager Integration & Live RAM Pill
  // -------------------------------------------------------------------------

  function updateRamPill(meshBytes) {
    if (typeof meshBytes === 'number' && meshBytes >= 0) {
      previewBytes = meshBytes;
      if (memMgr && typeof memMgr.acquire === 'function') {
        try {
          const totalPreview = meshBytes + estimateFlipBytes();
          memMgr.acquire(
            'temp:forge-preview',
            totalPreview,
            function () { return { bytes: totalPreview }; },
            function () {},
            { temp: true }
          );
          if (typeof memMgr.release === 'function') memMgr.release('temp:forge-preview');
        } catch (e) { /* ignore */ }
      }
    }
    const pill = q('#forge-ram-pill');
    if (!pill) return;
    let usedBytes = previewBytes + estimateFlipBytes();
    let capMiB = budgetMiB;
    if (memMgr && typeof memMgr.getStats === 'function') {
      const st = memMgr.getStats();
      if (st) {
        usedBytes = Math.max(usedBytes, Number(st.usedBytes) || 0);
        if (st.budgetBytes > 0) capMiB = Math.round(st.budgetBytes / (1024 * 1024));
      }
    }
    const usedMiB = (usedBytes / (1024 * 1024)).toFixed(1);
    pill.textContent = tr('forge.ram.pill', 'RAM {used} / {budget} MB', '内存 {used} / {budget} MB', { used: usedMiB, budget: capMiB });
    pill.classList.toggle('cf-ram-warn', usedBytes > capMiB * 1024 * 1024 * 0.8);
  }

  function estimateFlipBytes() {
    const fw = Number(flipBaked && flipBaked.width) || 256;
    const fh = Number(flipBaked && flipBaked.height) || 64;
    return fw * fh * 4;
  }

  // -------------------------------------------------------------------------
  // 3D WebGL Preview + WebGL1 Flipnote Shader Composite + 2D Fallback
  // -------------------------------------------------------------------------

  function initWebGL() {
    if (!previewCanvas || typeof WebGLRenderingContext === 'undefined') return false;
    try {
      glRenderer = new THREE.WebGLRenderer({
        canvas: previewCanvas,
        antialias: false,
        alpha: false,
        powerPreference: 'low-power',
      });
      glRenderer.setClearColor(0x13202a, 1);
      glScene = new THREE.Scene();
      glCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 30);
      const amb = new THREE.HemisphereLight(0xdff6ff, 0x263847, 1.05);
      const dir = new THREE.DirectionalLight(0xffffff, 0.95);
      dir.position.set(2.2, 3.8, 2.8);
      glScene.add(amb);
      glScene.add(dir);

      // Subtle ground turntable disc
      discGeo = new THREE.CircleGeometry(0.75, 28);
      discGeo.rotateX(-Math.PI / 2);
      discMat = new THREE.MeshBasicMaterial({ color: 0x1d3140 });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.y = -0.005;
      glScene.add(disc);
      return true;
    } catch (e) {
      glRenderer = null;
      return false;
    }
  }

  const hasWebGL = initWebGL();

  function disposePreviewMesh() {
    if (!skinnedMesh) return;
    if (glScene) glScene.remove(skinnedMesh);
    if (skinnedMesh.skeleton && typeof skinnedMesh.skeleton.dispose === 'function') {
      skinnedMesh.skeleton.dispose();
    }
    if (skinnedMesh.geometry) skinnedMesh.geometry.dispose();
    if (skinnedMesh.material) skinnedMesh.material.dispose();
    skinnedMesh = null;
  }

  function applyLoadedFlipTexture(tex) {
    if (flipTexture) flipTexture.dispose();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    flipTexture = tex;
    if (flipUniforms) {
      flipUniforms.uFlipMap.value = tex;
      flipUniforms.uFlipUse.value = 1;
    }
  }

  let fallbackFlipImg = null;
  let fallbackFlipImgSrc = '';

  function refreshFlipTexture() {
    if (flipBaked && flipBaked.src) {
      const hdrCheck = (flipMod && flipMod.validateFlipnoteStripHeader) || flipModDefault.validateFlipnoteStripHeader;
      if (typeof hdrCheck === 'function') {
        try { hdrCheck(flipBaked.src, flipBaked); } catch (e) { return; }
      }
    }
    if (!hasWebGL) {
      if (flipBaked && flipBaked.src && flipBaked.src !== fallbackFlipImgSrc && typeof Image !== 'undefined') {
        const im2d = new Image();
        fallbackFlipImgSrc = flipBaked.src;
        im2d.onload = function () {
          if (destroyed) return;
          if (im2d.naturalHeight <= FORGE_LIMITS.maxFlipSize && im2d.naturalWidth <= FORGE_LIMITS.maxFlipSize * FORGE_LIMITS.maxFlipFrames) {
            fallbackFlipImg = im2d;
          }
        };
        im2d.src = flipBaked.src;
      }
      return;
    }
    const canPackDoc = flipDoc && (flipEdited || flipDoc.hydratedFromStrip || !(initFlip && initFlip.src));
    if (canPackDoc && flipMod && typeof flipMod.packFlipnoteStrip === 'function') {
      try {
        const packed = flipMod.packFlipnoteStrip(flipDoc);
        const dt = new THREE.DataTexture(new Uint8Array(packed.data.buffer), packed.width, packed.height, THREE.RGBAFormat);
        dt.flipY = true;
        applyLoadedFlipTexture(dt);
        return;
      } catch (e) { /* fall back to Image */ }
    }
    if (!flipBaked || !flipBaked.src || typeof Image === 'undefined') return;
    const img = new Image();
    img.onload = function () {
      if (destroyed) return;
      if (img.naturalHeight > FORGE_LIMITS.maxFlipSize || img.naturalWidth > FORGE_LIMITS.maxFlipSize * FORGE_LIMITS.maxFlipFrames) return;
      const tex = new THREE.Texture(img);
      applyLoadedFlipTexture(tex);
    };
    img.src = flipBaked.src;
  }

  let cachedMeshData = null;
  let activeTransform = null;
  let sculptTransformFrozen = false;

  function rebuildPreviewMesh() {
    let md = null;
    const fixedTf = sculptTransformFrozen && activeTransform ? activeTransform : null;
    if (clayField && clayEng && typeof clayEng.buildClayMeshData === 'function') {
      try { md = clayEng.buildClayMeshData(clayField, projection, fixedTf); } catch (e) { md = null; }
    }
    if (!md) {
      md = buildFallbackClayMesh(clayState, projection);
    }
    cachedMeshData = md;
    if (!sculptTransformFrozen && md && md.transform && Number.isFinite(Number(md.transform.scale)) && Number(md.transform.scale) > 0) {
      activeTransform = {
        cx: Number(md.transform.cx) || 0,
        minY: Number(md.transform.minY) || 0,
        cz: Number(md.transform.cz) || 0,
        scale: Number(md.transform.scale),
      };
    }

    const vc = Math.floor(md.positions.length / 3);
    const activeBones = bones.slice(0, FORGE_LIMITS.maxBones);
    let weights = null;
    if (rigEng && typeof rigEng.computeSkinWeights === 'function') {
      try { weights = rigEng.computeSkinWeights(md.positions, activeBones); } catch (e) { weights = null; }
    }
    if (!weights) {
      weights = computeFallbackSkinWeights(md.positions, activeBones);
    }

    const bytes = md.positions.byteLength + md.normals.byteLength + md.colors.byteLength +
      (md.uvs ? md.uvs.byteLength : 0) + (md.indices ? md.indices.byteLength : 0) +
      weights.skinIndex.byteLength + weights.skinWeight.byteLength;
    updateRamPill(bytes);

    if (!hasWebGL) return;
    disposePreviewMesh();

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(md.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(md.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(md.colors, 3));
    const uvArr = md.uvs || new Float32Array(vc * 2);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    geo.setAttribute('aFlipUv', new THREE.BufferAttribute(uvArr, 2));
    geo.setAttribute('aFlipMask', new THREE.BufferAttribute(md.uvMask || new Float32Array(vc), 1));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(weights.skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights.skinWeight, 4));
    if (md.indices) geo.setIndex(new THREE.BufferAttribute(md.indices, 1));

    const initRect = computeFlipFrameUvRect(
      0,
      Number(flipBaked && flipBaked.frames) || 1,
      Number(flipBaked && (flipBaked.frameWidth || flipBaked.size || flipBaked.height)) || 64
    );
    const uniforms = {
      uFlipMap: { value: flipTexture },
      uFlipRect: { value: new THREE.Vector4(initRect[0], initRect[1], initRect[2], initRect[3]) },
      uFlipUse: { value: flipTexture ? 1 : 0 },
    };
    flipUniforms = uniforms;

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.02,
    });
    mat.onBeforeCompile = function (shader) {
      shader.uniforms.uFlipMap = uniforms.uFlipMap;
      shader.uniforms.uFlipRect = uniforms.uFlipRect;
      shader.uniforms.uFlipUse = uniforms.uFlipUse;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aFlipUv;\nattribute float aFlipMask;\nvarying vec2 vFlipUv;\nvarying float vFlipMask;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlipUv = aFlipUv;\nvFlipMask = aFlipMask;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uFlipMap;\nuniform vec4 uFlipRect;\nuniform float uFlipUse;\nvarying vec2 vFlipUv;\nvarying float vFlipMask;')
        .replace('#include <color_fragment>', [
          '#include <color_fragment>',
          'if (uFlipUse > 0.5 && vFlipMask > 0.5) {',
          '  float fwx = vFlipUv.x > 1.0 ? fract(vFlipUv.x) : clamp(vFlipUv.x, 0.0, 1.0);',
          '  vec2 fuv = vec2(uFlipRect.x + fwx * uFlipRect.y, clamp(vFlipUv.y, 0.0, 1.0));',
          '  vec4 ft = texture2D(uFlipMap, fuv);',
          '  diffuseColor.rgb = mix(diffuseColor.rgb, ft.rgb, ft.a * uFlipRect.w);',
          '}',
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'cf-preview-v2'; };

    // Build Bone hierarchy in local space (convert world bind pos -> parent-relative offset)
    const threeBones = [];
    for (let i = 0; i < activeBones.length; i++) {
      const b = new THREE.Bone();
      b.name = activeBones[i].id || ('b' + i);
      const wp = activeBones[i].pos || [0, 0.5, 0];
      const pi = activeBones[i].parent;
      if (pi >= 0 && pi < i && activeBones[pi]) {
        const pp = activeBones[pi].pos || [0, 0, 0];
        b.position.set(wp[0] - pp[0], wp[1] - pp[1], wp[2] - pp[2]);
        threeBones[pi].add(b);
      } else {
        b.position.set(wp[0], wp[1], wp[2]);
      }
      threeBones.push(b);
    }

    const mesh = new THREE.SkinnedMesh(geo, mat);
    for (let i = 0; i < threeBones.length; i++) {
      if (activeBones[i].parent < 0 || activeBones[i].parent >= i) mesh.add(threeBones[i]);
    }
    const skel = new THREE.Skeleton(threeBones);
    mesh.bind(skel);
    glScene.add(mesh);
    skinnedMesh = mesh;
  }

  refreshFlipTexture();
  rebuildPreviewMesh();

  // -------------------------------------------------------------------------
  // Animation & Render Loop (WebGL + Canvas2D Fallback + Rig Bone Gizmos)
  // -------------------------------------------------------------------------

  function computeActiveFrameIndex(tSec) {
    const total = Math.max(1, Number(flipBaked && flipBaked.frames) || 1);
    if (activeTab === 'flipnote') {
      if (flipMountHandle && typeof flipMountHandle.getDisplayFrame === 'function') {
        return clamp(Math.floor(Number(flipMountHandle.getDisplayFrame()) || 0), 0, total - 1);
      }
      if (flipDoc && typeof flipDoc.activeFrame === 'number') {
        return clamp(Math.floor(flipDoc.activeFrame), 0, total - 1);
      }
    }
    const fps = clamp(Number(flipBaked && flipBaked.fps) || 6, 1, 24);
    const exprs = (flipBaked && flipBaked.expressions) || {};
    let expr = activeExpression;
    if (expr === 'neutral' && exprs.blink && (Math.floor(tSec * 2) % 7 === 0)) {
      expr = 'blink';
    }
    const range = exprs[expr];
    let lo = -1, hi = -1;
    if (Array.isArray(range) && range.length >= 2) {
      lo = clamp(Math.floor(Number(range[0]) || 0), 0, total - 1);
      hi = clamp(Math.floor(Number(range[1]) || 0), lo, total - 1);
    } else if (range && typeof range === 'object' && (range.start !== undefined || range.end !== undefined)) {
      lo = clamp(Math.floor(Number(range.start) || 0), 0, total - 1);
      hi = clamp(Math.floor(Number(range.end !== undefined ? range.end : range.start) || 0), lo, total - 1);
    } else if (range !== undefined && range !== null && Number.isFinite(Number(range))) {
      lo = clamp(Math.floor(Number(range) || 0), 0, total - 1);
      hi = lo;
    }
    if (lo >= 0 && hi >= lo) {
      const span = hi - lo + 1;
      return lo + (Math.floor(tSec * fps) % span);
    }
    return Math.floor(tSec * fps) % total;
  }

  function stepAnimationAndRender(nowMs) {
    if (destroyed || !previewCanvas) return;
    const tSec = (nowMs || 0) * 0.001;
    const rect = previewCanvas.getBoundingClientRect();
    const cssW = Math.max(220, Math.round(rect.width || 340));
    const cssH = Math.max(200, Math.round(rect.height || 260));
    const dpr = clamp((typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1) || 1, 1, 2);

    // Evaluate pose from recorded clip, live camera mocap, or procedural + puppet
    const activeBones = bones.slice(0, FORGE_LIMITS.maxBones);
    let pose = null;
    const encodedSlot = clips[previewClipSlot];
    if ((playingRecorded || activeTab === 'rig') && encodedSlot) {
      const decoded = rigEng && typeof rigEng.decodeClip === 'function'
        ? rigEng.decodeClip(encodedSlot)
        : decodeFallbackClip(encodedSlot);
      const framesList = decoded && Array.isArray(decoded.frames) ? decoded.frames : decoded;
      if (Array.isArray(framesList) && framesList.length) {
        const fi = Math.floor(tSec * FORGE_LIMITS.clipFps) % framesList.length;
        pose = framesList[fi];
      }
    }
    if (!pose && (cameraActive || trainerActive) && liveMocapPose && liveMocapPose.length) {
      pose = liveMocapPose;
    }
    if (!pose && rigEng && typeof rigEng.evaluateRigPose === 'function' && !puppet.nx && !puppet.ny && !puppet.boost) {
      try { pose = rigEng.evaluateRigPose(activeBones, null, tSec, previewClipSlot); } catch (e) { pose = null; }
    }
    if (!pose) {
      pose = evaluateProceduralPose(activeBones, previewClipSlot, tSec, puppet);
    }

    // Record frame at 15 Hz if recording
    if (recordingSlot) {
      const targetCount = Math.min(FORGE_LIMITS.maxClipFrames, Math.floor(((Date.now() - recordTimer) / 1000) * FORGE_LIMITS.clipFps));
      while (recordFrames.length <= targetCount && recordFrames.length < FORGE_LIMITS.maxClipFrames) {
        recordFrames.push(pose.map(function (e) {
          if (Array.isArray(e)) return [e[0] || 0, e[1] || 0, e[2] || 0];
          if (e && Array.isArray(e.rot)) return [e.rot[0] || 0, e.rot[1] || 0, e.rot[2] || 0];
          if (e && typeof e === 'object') return [e.x || 0, e.y || 0, e.z || 0];
          return [0, 0, 0];
        }));
      }
      if (recordFrames.length >= FORGE_LIMITS.maxClipFrames) {
        finishRecording();
      }
    }

    const totalFrames = Math.max(1, Number(flipBaked && flipBaked.frames) || 1);
    const frameIdx = computeActiveFrameIndex(tSec);
    if (flipUniforms) {
      const fw = Number(flipBaked && (flipBaked.frameWidth || flipBaked.size || flipBaked.height)) || 64;
      const uvR = computeFlipFrameUvRect(frameIdx, totalFrames, fw);
      flipUniforms.uFlipRect.value.set(uvR[0], uvR[1], uvR[2], uvR[3]);
    }

    if (hasWebGL && glRenderer && glCamera && glScene) {
      if (previewCanvas.width !== Math.round(cssW * dpr) || previewCanvas.height !== Math.round(cssH * dpr)) {
        glRenderer.setPixelRatio(dpr);
        glRenderer.setSize(cssW, cssH, false);
      }
      glCamera.aspect = cssW / Math.max(1, cssH);
      glCamera.updateProjectionMatrix();
      const dist = 2.65 / clamp(zoom, 0.55, 2.2);
      const cy = 0.72;
      glCamera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        cy + Math.sin(pitch) * dist,
        Math.cos(yaw) * Math.cos(pitch) * dist
      );
      glCamera.lookAt(0, cy, 0);

      if (skinnedMesh && skinnedMesh.skeleton) {
        const skBones = skinnedMesh.skeleton.bones;
        for (let i = 0; i < skBones.length && i < pose.length; i++) {
          const e = pose[i];
          if (Array.isArray(e)) skBones[i].rotation.set(e[0] || 0, e[1] || 0, e[2] || 0);
          else if (e && Array.isArray(e.rot)) skBones[i].rotation.set(e.rot[0] || 0, e.rot[1] || 0, e.rot[2] || 0);
          else if (e && typeof e === 'object') skBones[i].rotation.set(e.x || 0, e.y || 0, e.z || 0);
        }
        const rootPose = pose[0];
        if ((cameraActive || trainerActive) && rootPose && Array.isArray(rootPose.posOffset)) {
          skinnedMesh.position.set(
            clamp(Number(rootPose.posOffset[0]) || 0, -0.25, 0.25),
            clamp(Number(rootPose.posOffset[1]) || 0, -0.10, 0.22),
            clamp(Number(rootPose.posOffset[2]) || 0, -0.15, 0.15)
          );
        } else {
          skinnedMesh.position.set(0, 0, 0);
        }
      }
      glRenderer.render(glScene, glCamera);
    } else {
      drawFallback2D(previewCanvas, cssW, cssH, dpr, tSec, frameIdx);
    }

    drawGizmoOverlay(cssW, cssH, dpr, activeBones);
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(stepAnimationAndRender);
    }
  }

  let fallbackFaceCanvas = null;

  function drawFallback2D(canvas, w, h, dpr, tSec, frameIdx) {
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#13202a';
    g.fillRect(0, 0, w, h);
    const cx = w * 0.5 + puppet.nx * 18;
    const cy = h * 0.58 + Math.sin(tSec * 3) * 4 + puppet.ny * 12;
    const r = Math.min(w, h) * 0.24 * zoom;
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.beginPath();
    g.ellipse(w * 0.5, h * 0.8, r * 1.1, r * 0.28, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = clayState.color || '#ff9ec4';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();

    let drewFlip = false;
    const compFn = (flipMod && flipMod.compositeFlipnoteFrame) || flipModDefault.compositeFlipnoteFrame;
    if (flipDoc && typeof compFn === 'function' && typeof document !== 'undefined' && typeof ImageData !== 'undefined') {
      const sz = flipDoc.size || 64;
      const fIdx = clamp(Number(frameIdx) || 0, 0, Math.max(0, flipDoc.frames.length - 1));
      if (!fallbackFaceCanvas) fallbackFaceCanvas = document.createElement('canvas');
      if (fallbackFaceCanvas.width !== sz) { fallbackFaceCanvas.width = sz; fallbackFaceCanvas.height = sz; }
      const fg = fallbackFaceCanvas.getContext('2d');
      if (fg) {
        fg.putImageData(new ImageData(compFn(flipDoc, fIdx), sz, sz), 0, 0);
        g.imageSmoothingEnabled = false;
        g.drawImage(fallbackFaceCanvas, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
        drewFlip = true;
      }
    } else if (fallbackFlipImg) {
      const total = Math.max(1, Number(flipBaked && flipBaked.frames) || 1);
      const fw = Math.max(1, Math.floor(fallbackFlipImg.naturalWidth / total));
      const fh = Math.max(1, fallbackFlipImg.naturalHeight);
      const fIdx = clamp(Number(frameIdx) || 0, 0, total - 1);
      g.imageSmoothingEnabled = false;
      g.drawImage(fallbackFlipImg, fIdx * fw, 0, fw, fh, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
      drewFlip = true;
    }

    if (!drewFlip) {
      g.fillStyle = '#233242';
      g.beginPath();
      g.arc(cx - r * 0.3, cy - r * 0.1, r * 0.1, 0, Math.PI * 2);
      g.arc(cx + r * 0.3, cy - r * 0.1, r * 0.1, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  function drawGizmoOverlay(w, h, dpr, activeBones) {
    if (!gizmoCanvas) return;
    if (gizmoCanvas.width !== Math.round(w * dpr) || gizmoCanvas.height !== Math.round(h * dpr)) {
      gizmoCanvas.width = Math.round(w * dpr);
      gizmoCanvas.height = Math.round(h * dpr);
    }
    const g = gizmoCanvas.getContext('2d');
    if (!g) return;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (activeTab === 'rig' && glCamera) {
      const pts = [];
      for (let i = 0; i < activeBones.length; i++) {
        const bp = activeBones[i].pos || [0, 0.5, 0];
        const v = new THREE.Vector3(bp[0], bp[1], bp[2]).project(glCamera);
        pts.push([(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h]);
      }
      g.strokeStyle = 'rgba(97,223,243,0.75)';
      g.lineWidth = 2;
      for (let i = 0; i < activeBones.length; i++) {
        const pi = activeBones[i].parent;
        if (pi >= 0 && pi < pts.length) {
          g.beginPath();
          g.moveTo(pts[pi][0], pts[pi][1]);
          g.lineTo(pts[i][0], pts[i][1]);
          g.stroke();
        }
      }
      for (let i = 0; i < pts.length; i++) {
        const on = i === selectedBoneIndex;
        g.fillStyle = on ? '#ffca76' : '#61dff3';
        g.beginPath();
        g.arc(pts[i][0], pts[i][1], on ? 6 : 4, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }

  // -------------------------------------------------------------------------
  // Stage Pointer Interaction (Orbit + Direct 3D Clay Sculpting / Bone Pick)
  // -------------------------------------------------------------------------

  let stageDrag = null;
  let dragUndoBase = null;

  function captureClayMetaSnapshot() {
    return {
      preset: clayState.preset,
      color: clayState.color,
      data: clayState.data,
      strokes: JSON.parse(JSON.stringify(clayState.strokes)),
    };
  }

  function pushLockstepHistory(metaSnap, clayDelta) {
    if (clayDelta && clayHistory && typeof clayHistory.push === 'function') {
      try { clayHistory.push(clayDelta); } catch (e) { /* ignore */ }
    }
    fallbackUndo.push(metaSnap);
    if (fallbackUndo.length > FORGE_LIMITS.maxUndoSteps) fallbackUndo.shift();
    fallbackRedo.length = 0;
    syncHistoryButtons();
  }

  function finishSculptDrag() {
    const wasFrozen = sculptTransformFrozen;
    sculptTransformFrozen = false;
    if (!dragUndoBase) {
      if (wasFrozen && !destroyed) rebuildPreviewMesh();
      return;
    }
    const base = dragUndoBase;
    dragUndoBase = null;
    if (!base.mutated) {
      if (wasFrozen && !destroyed) rebuildPreviewMesh();
      return;
    }
    let delta = null;
    if (clayField && base.beforeValues && base.beforePigment) {
      const sz = clayField.size;
      delta = {
        changed: true,
        bbox: [0, 0, 0, sz[0] - 1, sz[1] - 1, sz[2] - 1],
        beforeValues: base.beforeValues,
        beforePigment: base.beforePigment,
        afterValues: new Float32Array(clayField.values),
        afterPigment: new Uint8Array(clayField.pigment),
      };
    }
    pushLockstepHistory(base.metaSnap, delta);
    if (wasFrozen && !destroyed) {
      rebuildPreviewMesh();
    }
  }

  function syncHistoryButtons() {
    const uBtn = q('#forge-undo');
    const rBtn = q('#forge-redo');
    const canU = Boolean(fallbackUndo.length || (clayHistory && clayHistory.canUndo && clayHistory.canUndo()));
    const canR = Boolean(fallbackRedo.length || (clayHistory && clayHistory.canRedo && clayHistory.canRedo()));
    if (uBtn) uBtn.disabled = !canU;
    if (rBtn) rBtn.disabled = !canR;
  }

  function normalizeSculptStroke(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const sz = Number.isFinite(Number(s.size)) ? clamp(Number(s.size), 0.06, 0.8) : brushSize;
    const rad = s.radius !== undefined && s.radius !== null && Number.isFinite(Number(s.radius))
      ? clamp(Number(s.radius), 0.06, 1.2)
      : brushSizeToRadius(sz);
    const wx = Number.isFinite(Number(s.x)) ? Number(s.x) : 0;
    const wy = Number.isFinite(Number(s.y)) ? Number(s.y) : 0.72;
    const wz = Number.isFinite(Number(s.z)) ? Number(s.z) : 0.34;
    const tf = activeTransform || (cachedMeshData && cachedMeshData.transform) || null;
    const tfScale = tf && Number.isFinite(Number(tf.scale)) && Number(tf.scale) > 1e-4 ? Number(tf.scale) : 0.65;
    const tfCx = tf && Number.isFinite(Number(tf.cx)) ? Number(tf.cx) : 0;
    const tfMinY = tf && Number.isFinite(Number(tf.minY)) ? Number(tf.minY) : (-0.7 / 0.65);
    const tfCz = tf && Number.isFinite(Number(tf.cz)) ? Number(tf.cz) : 0;
    const sdfPos = Array.isArray(s.pos) && s.pos.length >= 3
      ? [Number(s.pos[0]) || 0, Number(s.pos[1]) || 0, Number(s.pos[2]) || 0]
      : [
        Math.round((tfCx + wx / tfScale) * 100) / 100,
        Math.round((tfMinY + wy / tfScale) * 100) / 100,
        Math.round((tfCz + wz / tfScale) * 100) / 100,
      ];
    const out = {
      tool: CLAY_TOOLS.indexOf(s.tool) >= 0 ? s.tool : clayTool,
      stamp: CLAY_STAMPS.indexOf(s.stamp) >= 0 ? s.stamp : clayStamp,
      x: Math.round(wx * 100) / 100,
      y: Math.round(wy * 100) / 100,
      z: Math.round(wz * 100) / 100,
      pos: sdfPos,
      size: sz,
      radius: rad,
      strength: Number.isFinite(Number(s.strength)) ? clamp(Number(s.strength), 0.05, 1) : brushStrength,
      color: typeof s.color === 'string' && s.color ? s.color : clayColor,
      mirrorX: s.mirrorX !== undefined ? Boolean(s.mirrorX) : mirrorX,
    };
    if (Array.isArray(s.dir) && s.dir.length >= 3) {
      out.dir = [
        Math.round((Number(s.dir[0]) || 0) * 100) / 100,
        Math.round((Number(s.dir[1]) || 0) * 100) / 100,
        Math.round((Number(s.dir[2]) || 0) * 100) / 100,
      ];
    }
    return out;
  }

  function applySculptStroke(rawStroke) {
    finishSculptDrag();
    const stroke = normalizeSculptStroke(rawStroke);
    const metaSnap = captureClayMetaSnapshot();
    let delta = null;
    if (clayField && clayEng && typeof clayEng.applyClayStroke === 'function') {
      try { delta = clayEng.applyClayStroke(clayField, stroke); } catch (e) { delta = null; }
      if (!delta || !delta.changed) {
        return { changed: false, stroke: stroke, affectedVoxels: 0 };
      }
      clayState.strokes.push(stroke);
      if (clayState.strokes.length > 96) clayState.strokes.shift();
      pushLockstepHistory(metaSnap, delta);
    } else {
      clayState.strokes.push(stroke);
      if (clayState.strokes.length > 96) clayState.strokes.shift();
      pushLockstepHistory(metaSnap, null);
    }
    rebuildPreviewMesh();
    return {
      changed: true,
      stroke: stroke,
      affectedVoxels: delta && delta.beforeValues ? delta.beforeValues.length : 0,
    };
  }

  const _sculptRay = new THREE.Raycaster();
  const _sculptNdc = new THREE.Vector2();

  function pickStageSculptPoint(clientX, clientY) {
    if (!previewCanvas) return null;
    const rect = previewCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const nx = ((clientX - rect.left) / w) * 2 - 1;
    const ny = -(((clientY - rect.top) / h) * 2 - 1);

    if (hasWebGL && glCamera && skinnedMesh) {
      glCamera.updateMatrixWorld();
      skinnedMesh.updateMatrixWorld(true);
      _sculptNdc.set(nx, ny);
      _sculptRay.setFromCamera(_sculptNdc, glCamera);
      const hits = _sculptRay.intersectObject(skinnedMesh, false);
      if (hits && hits.length > 0 && hits[0].point) {
        const pt = hits[0].point;
        const rd = _sculptRay.ray.direction;
        return {
          x: pt.x,
          y: pt.y,
          z: pt.z,
          dir: [-rd.x, -rd.y, -rd.z],
        };
      }
      return null;
    }

    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const cx2d = w * 0.5 + puppet.nx * 18;
    const cy2d = h * 0.58 + puppet.ny * 12;
    const r2d = Math.min(w, h) * 0.24 * zoom;
    const dx2d = px - cx2d;
    const dy2d = py - cy2d;
    if (dx2d * dx2d + dy2d * dy2d > r2d * r2d * 1.35) {
      return null;
    }
    const ux = clamp(dx2d / Math.max(1, r2d), -1, 1);
    const uy = clamp(-dy2d / Math.max(1, r2d), -1, 1);
    const uz = Math.sqrt(Math.max(0.04, 1 - Math.min(0.96, ux * ux + uy * uy)));
    return {
      x: ux * 0.52,
      y: clamp(0.72 + uy * 0.56, 0.06, 1.52),
      z: uz * 0.52,
      dir: [0, 0, 1],
    };
  }

  function applyStageSculptHit(hit) {
    if (!hit) return;
    const stroke = normalizeSculptStroke({
      tool: clayTool,
      stamp: clayStamp,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      dir: hit.dir,
      size: brushSize,
      strength: brushStrength,
      color: clayColor,
      mirrorX: mirrorX,
    });

    if (clayField && clayEng && typeof clayEng.applyClayStroke === 'function') {
      let delta = null;
      try { delta = clayEng.applyClayStroke(clayField, stroke); } catch (e) { delta = null; }
      if (!delta || !delta.changed) return;
    }
    clayState.strokes.push(stroke);
    if (clayState.strokes.length > 96) clayState.strokes.shift();
    if (dragUndoBase) dragUndoBase.mutated = true;
    rebuildPreviewMesh();
  }

  function applyStageSculptAt(clientX, clientY) {
    const hit = pickStageSculptPoint(clientX, clientY);
    if (!hit) return;
    applyStageSculptHit(hit);
  }

  if (previewCanvas) {
    previewCanvas.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (previewCanvas.setPointerCapture) {
        try { previewCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
      const isOrbit = stageMode === 'orbit' || e.button === 2 || e.shiftKey || activeTab === 'flipnote' || activeTab === 'mocap';
      if (!isOrbit && activeTab === 'sculpt') {
        const hit = pickStageSculptPoint(e.clientX, e.clientY);
        if (hit) {
          finishSculptDrag();
          if (!activeTransform && cachedMeshData && cachedMeshData.transform) {
            activeTransform = {
              cx: Number(cachedMeshData.transform.cx) || 0,
              minY: Number(cachedMeshData.transform.minY) || 0,
              cz: Number(cachedMeshData.transform.cz) || 0,
              scale: Number(cachedMeshData.transform.scale) || 0.65,
            };
          }
          sculptTransformFrozen = true;
          dragUndoBase = {
            metaSnap: captureClayMetaSnapshot(),
            beforeValues: clayField && clayField.values ? new Float32Array(clayField.values) : null,
            beforePigment: clayField && clayField.pigment ? new Uint8Array(clayField.pigment) : null,
            mutated: false,
          };
          applyStageSculptHit(hit);
          stageDrag = { kind: 'sculpt', x: e.clientX, y: e.clientY, lastApply: Date.now() };
          return;
        }
      }
      if (!isOrbit && activeTab === 'rig' && glCamera) {
        // Pick closest bone in screen space
        const rect = previewCanvas.getBoundingClientRect();
        const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
        let best = -1, bestD = 900;
        for (let i = 0; i < bones.length; i++) {
          const bp = bones[i].pos || [0, 0.5, 0];
          const v = new THREE.Vector3(bp[0], bp[1], bp[2]).project(glCamera);
          const bx = (v.x * 0.5 + 0.5) * rect.width;
          const by = (-v.y * 0.5 + 0.5) * rect.height;
          const d2 = (bx - sx) * (bx - sx) + (by - sy) * (by - sy);
          if (d2 < bestD) { bestD = d2; best = i; }
        }
        if (best >= 0) {
          selectedBoneIndex = best;
          renderRigPane();
        }
      }
      stageDrag = { kind: 'orbit', x: e.clientX, y: e.clientY };
    });

    previewCanvas.addEventListener('pointermove', function (e) {
      if (!stageDrag) return;
      if (stageDrag.kind === 'orbit') {
        const dx = e.clientX - stageDrag.x;
        const dy = e.clientY - stageDrag.y;
        yaw -= dx * 0.01;
        pitch = clamp(pitch + dy * 0.008, -0.55, 0.95);
        stageDrag.x = e.clientX;
        stageDrag.y = e.clientY;
      } else if (stageDrag.kind === 'sculpt' && clayTool !== 'stamp') {
        const now = Date.now();
        if (now - stageDrag.lastApply > 55) {
          stageDrag.lastApply = now;
          applyStageSculptAt(e.clientX, e.clientY);
        }
      }
    });

    previewCanvas.addEventListener('pointerup', function () {
      stageDrag = null;
      finishSculptDrag();
    });
    previewCanvas.addEventListener('pointercancel', function () {
      stageDrag = null;
      finishSculptDrag();
    });
    previewCanvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      zoom = clamp(zoom * (e.deltaY > 0 ? 0.92 : 1.08), 0.6, 2.0);
    }, { passive: false });
  }

  // -------------------------------------------------------------------------
  // Tab 1: Sculpt Pane (Rule of 3-5 Progressive Disclosure)
  // -------------------------------------------------------------------------

  function renderSculptPane() {
    const pane = q('[data-forge-pane="sculpt"]');
    if (!pane) return;
    const primaryTools = ['add', 'carve', 'smooth', 'paint'];
    const extraTools = ['inflate', 'pinch', 'stamp', 'hole'];

    pane.innerHTML = [
      '<div class="cf-sec-label">' + esc(tr('forge.sculpt.starters', 'STARTER BODY', '基础体型')) + '</div>',
      '<div class="cf-chip-grid cf-grid-3">',
      CLAY_STARTERS.map(function (id) {
        const lb = STARTER_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (clayState.preset === id ? ' active' : '') + '" data-clay-starter="' + id + '">' +
          esc(tr('forge.starter.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<div class="cf-sec-label">' + esc(tr('forge.sculpt.tools', 'CLAY BRUSH', '泥塑笔刷')) + '</div>',
      '<div class="cf-chip-grid cf-grid-4">',
      primaryTools.map(function (id) {
        const lb = TOOL_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (clayTool === id ? ' active' : '') + '" data-clay-tool="' + id + '">' +
          esc(tr('forge.tool.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<details class="cf-details"' + (extraTools.indexOf(clayTool) >= 0 ? ' open' : '') + '>',
      '  <summary>' + esc(tr('forge.sculpt.moreTools', 'Stamps & extra brushes', '印章与更多笔刷')) + ' ' + icon('down') + '</summary>',
      '  <div class="cf-chip-grid cf-grid-4" style="margin-top:8px">',
      extraTools.map(function (id) {
        const lb = TOOL_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (clayTool === id ? ' active' : '') + '" data-clay-tool="' + id + '">' +
          esc(tr('forge.tool.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '  </div>',
      '  <div class="cf-sec-label" style="margin-top:10px">' + esc(tr('forge.sculpt.stamps', 'KITBASH STAMPS', '部件印章')) + '</div>',
      '  <div class="cf-chip-grid cf-grid-3">',
      CLAY_STAMPS.map(function (id) {
        const lb = STAMP_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (clayStamp === id && clayTool === 'stamp' ? ' active' : '') + '" data-clay-stamp="' + id + '">' +
          esc(tr('forge.stamp.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '  </div>',
      '</details>',
      '<div class="cf-sec-label">' + esc(tr('forge.sculpt.palette', 'CLAY PIGMENT', '泥料颜色')) + '</div>',
      '<div class="cf-swatches">',
      clayState.palette.map(function (hex) {
        return '<button type="button" class="cf-swatch' + (clayColor === hex ? ' active' : '') + '" data-clay-color="' + esc(hex) + '" style="background:' + esc(hex) + '" aria-label="' + esc(hex) + '"></button>';
      }).join(''),
      '</div>',
      '<details class="cf-details">',
      '  <summary>' + esc(tr('forge.sculpt.brushSettings', 'Size & strength', '笔刷大小与力度')) + ' ' + icon('down') + '</summary>',
      '  <div class="cf-slider-block">',
      '    <div class="cf-slider-row"><span>' + esc(tr('forge.sculpt.size', 'Size', '大小')) + '</span><output id="cf-size-val">' + Math.round(brushSize * 100) + '%</output></div>',
      '    <input type="range" id="cf-brush-size" min="8" max="65" step="1" value="' + Math.round(brushSize * 100) + '">',
      '    <div class="cf-slider-row"><span>' + esc(tr('forge.sculpt.strength', 'Strength', '力度')) + '</span><output id="cf-str-val">' + Math.round(brushStrength * 100) + '%</output></div>',
      '    <input type="range" id="cf-brush-str" min="10" max="100" step="5" value="' + Math.round(brushStrength * 100) + '">',
      '  </div>',
      '</details>',
    ].join('\n');

    qa('[data-clay-starter]').forEach(function (btn) {
      btn.onclick = function () {
        finishSculptDrag();
        activeTransform = null;
        const metaSnap = captureClayMetaSnapshot();
        const beforeValues = clayField && clayField.values ? new Float32Array(clayField.values) : null;
        const beforePigment = clayField && clayField.pigment ? new Uint8Array(clayField.pigment) : null;
        clayState.preset = btn.getAttribute('data-clay-starter');
        clayState.strokes = [];
        clayState.data = '';
        let delta = null;
        if (clayEng && typeof clayEng.createClayVolume === 'function') {
          try {
            const nextField = clayEng.createClayVolume(clayState.preset, clayState.gridSize, clayState.palette);
            if (clayField && beforeValues && beforePigment && nextField && nextField.values) {
              clayField.values.set(nextField.values);
              clayField.pigment.set(nextField.pigment);
              clayField.starter = nextField.starter;
              if (clayField.dirty && typeof clayField.dirty.fill === 'function') {
                clayField.dirty.fill(1);
              }
              if (clayField.active && nextField.active && clayField.active.length === nextField.active.length) {
                clayField.active.set(nextField.active);
              }
              const sz = clayField.size;
              delta = {
                changed: true,
                bbox: [0, 0, 0, sz[0] - 1, sz[1] - 1, sz[2] - 1],
                beforeValues: beforeValues,
                beforePigment: beforePigment,
                afterValues: new Float32Array(clayField.values),
                afterPigment: new Uint8Array(clayField.pigment),
              };
            } else {
              clayField = nextField;
            }
          } catch (e) { clayField = null; }
        }
        pushLockstepHistory(metaSnap, delta);
        rebuildPreviewMesh();
        renderSculptPane();
      };
    });

    qa('[data-clay-tool]').forEach(function (btn) {
      btn.onclick = function () {
        clayTool = btn.getAttribute('data-clay-tool');
        setStageMode('act');
        renderSculptPane();
      };
    });

    qa('[data-clay-stamp]').forEach(function (btn) {
      btn.onclick = function () {
        clayStamp = btn.getAttribute('data-clay-stamp');
        clayTool = 'stamp';
        setStageMode('act');
        renderSculptPane();
      };
    });

    qa('[data-clay-color]').forEach(function (btn) {
      btn.onclick = function () {
        clayColor = btn.getAttribute('data-clay-color');
        if (clayState.strokes.length === 0) {
          clayState.color = clayColor;
          rebuildPreviewMesh();
        }
        renderSculptPane();
      };
    });

    const szIn = q('#cf-brush-size');
    if (szIn) {
      szIn.oninput = function () {
        brushSize = Number(szIn.value) / 100;
        const out = q('#cf-size-val');
        if (out) out.textContent = szIn.value + '%';
      };
    }
    const stIn = q('#cf-brush-str');
    if (stIn) {
      stIn.oninput = function () {
        brushStrength = Number(stIn.value) / 100;
        const out = q('#cf-str-val');
        if (out) out.textContent = stIn.value + '%';
      };
    }
  }

  // -------------------------------------------------------------------------
  // Tab 2: Flipnote Pane (Projection + Embedded flipnote-canvas.js)
  // -------------------------------------------------------------------------

  function setProjection(nextProj) {
    if (FLIP_PROJECTIONS.indexOf(nextProj) < 0 || nextProj === projection) return;
    projection = nextProj;
    if (flipDoc) flipDoc.projection = projection;
    if (flipBaked) flipBaked.projection = projection;
    if (flipMountHandle && typeof flipMountHandle.setProjection === 'function') {
      flipMountHandle.setProjection(projection);
    }
    qa('[data-flip-proj]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-flip-proj') === projection);
    });
    rebuildPreviewMesh();
  }

  function renderFlipnotePane() {
    const pane = q('[data-forge-pane="flipnote"]');
    if (!pane) return;
    if (flipMountHandle && typeof flipMountHandle.destroy === 'function') {
      try { flipMountHandle.destroy(); } catch (e) { /* ignore */ }
      flipMountHandle = null;
    }

    pane.innerHTML = [
      '<div class="cf-sec-label">' + esc(tr('forge.flip.projection', 'UV PROJECTION', '贴图投射方式')) + '</div>',
      '<div class="cf-chip-grid cf-grid-3">',
      FLIP_PROJECTIONS.map(function (id) {
        const lb = PROJ_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (projection === id ? ' active' : '') + '" data-flip-proj="' + id + '">' +
          esc(tr('forge.proj.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<div id="forge-flip-mount" class="cf-flip-mount"></div>',
    ].join('\n');

    qa('[data-flip-proj]').forEach(function (btn) {
      btn.onclick = function () {
        setProjection(btn.getAttribute('data-flip-proj'));
      };
    });

    const mountEl = q('#forge-flip-mount');
    if (!mountEl) return;

    const mountFn = flipMod && (flipMod.mountFlipnoteCanvas || flipMod.openFlipnoteStudio || flipMod.mountFlipnoteStudio);
    if (typeof mountFn === 'function') {
      flipMountHandle = mountFn(mountEl, {
        container: mountEl,
        doc: flipDoc,
        initialFlipnote: flipBaked,
        flipnote: flipBaked,
        projection: projection,
        t: opts.t,
        lang: typeof opts.lang === 'function' ? opts.lang() : opts.lang,
        icon: icon,
        esc: esc,
        onProjectionChange: function (nextProj) {
          setProjection(nextProj);
        },
        onChange: function (baked, nextDoc) {
          if (nextDoc) flipDoc = nextDoc;
          if (flipMountHandle && typeof flipMountHandle.isDirty === 'function' && flipMountHandle.isDirty()) {
            flipEdited = true;
          }
          if (baked && baked.src) {
            if (flipEdited || !initFlip || !initFlip.src) {
              flipBaked = Object.assign({}, baked, { projection: projection });
            } else {
              flipBaked = Object.assign({}, flipBaked, {
                projection: projection,
                fps: baked.fps || flipBaked.fps,
                expressions: baked.expressions || flipBaked.expressions,
              });
            }
            refreshFlipTexture();
            updateRamPill();
          }
        },
      });
      if (flipMountHandle && typeof flipMountHandle.getDoc === 'function') {
        flipDoc = flipMountHandle.getDoc();
      }
    } else {
      mountMinimalFlipnotePad(mountEl);
    }
  }

  function mountMinimalFlipnotePad(mountEl) {
    let brush = 'pen';
    let penColor = '#233242';
    mountEl.innerHTML = [
      '<div class="cf-sec-label">' + esc(tr('forge.flip.brushes', 'FLIPNOTE BRUSH', '翻页画笔')) + '</div>',
      '<div class="cf-chip-grid cf-grid-3">',
      FLIP_BRUSHES.map(function (b) {
        return '<button type="button" class="cf-chip' + (b === brush ? ' active' : '') + '" data-fb-brush="' + b + '">' + esc(b) + '</button>';
      }).join(''),
      '</div>',
      '<canvas id="cf-fb-canvas" width="64" height="64" class="cf-fb-pad checkerboard"></canvas>',
    ].join('\n');
    const pad = mountEl.querySelector('#cf-fb-canvas');
    if (!pad) return;
    const pg = pad.getContext('2d');
    if (pg && flipBaked && flipBaked.src && typeof Image !== 'undefined') {
      const im = new Image();
      im.onload = function () { pg.drawImage(im, 0, 0, 64, 64, 0, 0, 64, 64); };
      im.src = flipBaked.src;
    }
    Array.prototype.slice.call(mountEl.querySelectorAll('[data-fb-brush]')).forEach(function (btn) {
      btn.onclick = function () {
        brush = btn.getAttribute('data-fb-brush');
        Array.prototype.slice.call(mountEl.querySelectorAll('[data-fb-brush]')).forEach(function (x) {
          x.classList.toggle('active', x === btn);
        });
      };
    });
    pad.onpointerdown = function (ev) {
      if (!pg) return;
      flipEdited = true;
      const r = pad.getBoundingClientRect();
      const px = clamp(Math.floor(((ev.clientX - r.left) / Math.max(1, r.width)) * 64), 0, 63);
      const py = clamp(Math.floor(((ev.clientY - r.top) / Math.max(1, r.height)) * 64), 0, 63);
      if (brush === 'eraser') pg.clearRect(px - 2, py - 2, 4, 4);
      else {
        pg.fillStyle = penColor;
        pg.fillRect(px - 1, py - 1, 3, 3);
      }
      flipBaked = {
        src: pad.toDataURL('image/png'),
        width: 64,
        height: 64,
        frames: 1,
        fps: 6,
        frameWidth: 64,
        frameHeight: 64,
        projection: projection,
        expressions: flipBaked.expressions || { neutral: [0, 0] },
      };
      refreshFlipTexture();
    };
  }

  // -------------------------------------------------------------------------
  // Tab 3: Rig Pane (5 Presets + Auto-Skin + Preview Clips + Joint Adjuster)
  // -------------------------------------------------------------------------

  function renderRigPane() {
    const pane = q('[data-forge-pane="rig"]');
    if (!pane) return;
    selectedBoneIndex = clamp(selectedBoneIndex, 0, Math.max(0, bones.length - 1));
    const curBone = bones[selectedBoneIndex] || { id: 'root', name: 'Root', pos: [0, 0.5, 0] };
    const bp = curBone.pos || [0, 0.5, 0];

    pane.innerHTML = [
      '<div class="cf-sec-label">' + esc(tr('forge.rig.presets', 'SKELETON PRESET', '骨架预设')) + '</div>',
      '<div class="cf-chip-grid cf-grid-3">',
      RIG_PRESETS.map(function (id) {
        const lb = RIG_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (rigPreset === id ? ' active' : '') + '" data-rig-preset="' + id + '">' +
          esc(tr('forge.rig.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<button type="button" id="forge-autoskin" class="button wide-button">' + icon('bolt') + '<span>' + esc(tr('forge.rig.autoskin', 'Auto-Skin Mesh ({n} bones)', '自动蒙皮（{n} 根骨骼）', { n: bones.length })) + '</span></button>',
      '<div class="cf-sec-label" style="margin-top:12px">' + esc(tr('forge.rig.previewClip', 'PREVIEW MOTION', '动作预览')) + '</div>',
      '<div class="cf-chip-grid cf-grid-4">',
      CLIP_SLOTS.map(function (id) {
        const lb = CLIP_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (previewClipSlot === id ? ' active' : '') + '" data-rig-clip="' + id + '">' +
          esc(tr('forge.clip.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<details class="cf-details" open>',
      '  <summary>' + esc(tr('forge.rig.joints', 'Joint positions ({name})', '关节微调（{name}）', { name: curBone.name || curBone.id })) + ' ' + icon('down') + '</summary>',
      '  <div class="cf-bone-list">',
      bones.map(function (b, idx) {
        return '<button type="button" class="cf-bone-pill' + (idx === selectedBoneIndex ? ' active' : '') + '" data-bone-idx="' + idx + '">' + esc(b.name || b.id) + '</button>';
      }).join(''),
      '  </div>',
      '  <div class="cf-slider-block">',
      '    <div class="cf-slider-row"><span>X</span><output id="cf-bx-val">' + Number(bp[0]).toFixed(2) + '</output></div>',
      '    <input type="range" id="cf-bone-x" min="-80" max="80" step="2" value="' + Math.round(bp[0] * 100) + '">',
      '    <div class="cf-slider-row"><span>Y</span><output id="cf-by-val">' + Number(bp[1]).toFixed(2) + '</output></div>',
      '    <input type="range" id="cf-bone-y" min="0" max="150" step="2" value="' + Math.round(bp[1] * 100) + '">',
      '    <div class="cf-slider-row"><span>Z</span><output id="cf-bz-val">' + Number(bp[2]).toFixed(2) + '</output></div>',
      '    <input type="range" id="cf-bone-z" min="-80" max="80" step="2" value="' + Math.round(bp[2] * 100) + '">',
      '  </div>',
      (rigPreset === 'custom' ? (
        '<div class="cf-custom-bones">' +
        '<button type="button" id="cf-bone-add" class="button"' + (bones.length >= FORGE_LIMITS.maxBones ? ' disabled' : '') + '>+ ' + esc(tr('forge.rig.addBone', 'Add Bone', '加骨骼')) + '</button>' +
        '<button type="button" id="cf-bone-del" class="button"' + (bones.length <= FORGE_LIMITS.minBones ? ' disabled' : '') + '>' + esc(tr('forge.rig.delBone', 'Remove', '移除')) + '</button>' +
        '</div>'
      ) : ''),
      '</details>',
    ].join('\n');

    qa('[data-rig-preset]').forEach(function (btn) {
      btn.onclick = function () {
        rigPreset = btn.getAttribute('data-rig-preset');
        bones = rigEng && typeof rigEng.buildRigPreset === 'function'
          ? rigEng.buildRigPreset(rigPreset)
          : buildFallbackRigPreset(rigPreset);
        bones = bones.slice(0, FORGE_LIMITS.maxBones);
        if (mocapInstance && typeof mocapInstance.setBones === 'function') mocapInstance.setBones(bones);
        selectedBoneIndex = 0;
        rebuildPreviewMesh();
        renderRigPane();
      };
    });

    const autoBtn = q('#forge-autoskin');
    if (autoBtn) {
      autoBtn.onclick = function () {
        rebuildPreviewMesh();
        if (opts.toast) opts.toast(tr('forge.rig.skinnedToast', 'Weights bound smoothly ({n} bones).', '蒙皮完成（{n} 根骨骼）。', { n: bones.length }));
      };
    }

    qa('[data-rig-clip]').forEach(function (btn) {
      btn.onclick = function () {
        previewClipSlot = btn.getAttribute('data-rig-clip');
        renderRigPane();
      };
    });

    qa('[data-bone-idx]').forEach(function (btn) {
      btn.onclick = function () {
        selectedBoneIndex = Number(btn.getAttribute('data-bone-idx')) || 0;
        renderRigPane();
      };
    });

    function bindBoneAxis(inputId, outId, axisIdx) {
      const el = q(inputId);
      if (!el) return;
      el.oninput = function () {
        const v = Number(el.value) / 100;
        if (bones[selectedBoneIndex] && bones[selectedBoneIndex].pos) {
          bones[selectedBoneIndex].pos[axisIdx] = v;
        }
        const out = q(outId);
        if (out) out.textContent = v.toFixed(2);
      };
      el.onchange = function () { rebuildPreviewMesh(); };
    }
    bindBoneAxis('#cf-bone-x', '#cf-bx-val', 0);
    bindBoneAxis('#cf-bone-y', '#cf-by-val', 1);
    bindBoneAxis('#cf-bone-z', '#cf-bz-val', 2);

    const addB = q('#cf-bone-add');
    if (addB) {
      addB.onclick = function () {
        if (bones.length >= FORGE_LIMITS.maxBones) return;
        const pIdx = clamp(selectedBoneIndex, 0, bones.length - 1);
        const pp = bones[pIdx].pos || [0, 0.6, 0];
        bones.push({
          id: 'bone' + (bones.length + 1),
          name: 'Bone ' + (bones.length + 1),
          parent: pIdx,
          pos: [pp[0], clamp(pp[1] + 0.22, 0, 1.5), pp[2]],
        });
        selectedBoneIndex = bones.length - 1;
        rebuildPreviewMesh();
        renderRigPane();
      };
    }
    const delB = q('#cf-bone-del');
    if (delB) {
      delB.onclick = function () {
        if (bones.length <= FORGE_LIMITS.minBones || selectedBoneIndex <= 0) return;
        const rem = selectedBoneIndex;
        const remParent = bones[rem].parent;
        bones.splice(rem, 1);
        for (let i = 0; i < bones.length; i++) {
          if (bones[i].parent === rem) bones[i].parent = remParent;
          else if (bones[i].parent > rem) bones[i].parent -= 1;
        }
        selectedBoneIndex = Math.max(0, rem - 1);
        rebuildPreviewMesh();
        renderRigPane();
      };
    }
  }

  // -------------------------------------------------------------------------
  // Tab 4: Mocap Pane (Virtual Trainer + Opt-in Camera + Touch/Gyro Puppet + 4s Recorder)
  // -------------------------------------------------------------------------

  function syncMocapPip() {
    const pip = q('#cf-mocap-pip');
    const stage = q('#forge-stage');
    const showPip = activeTab === 'mocap' && (trainerActive || cameraActive);
    if (pip) pip.hidden = !showPip;
    if (stage) stage.classList.toggle('cf-has-pip', showPip);
    return pip;
  }

  function ensureMocapInstance() {
    if (!mocapEng || typeof mocapEng.createMocapEngine !== 'function') return null;
    if (!mocapInstance) {
      const langVal = typeof opts.lang === 'function' ? opts.lang() : (opts.lang || 'en');
      mocapInstance = mocapEng.createMocapEngine({
        bones: bones,
        lang: langVal,
        onPose: function (evt) {
          const u = unwrapMocapPoseEvent(evt);
          if (!u.tracking) return;
          puppet.nx = u.nx;
          puppet.ny = u.ny;
          puppet.boost = u.boost;
          if (u.expression) {
            activeExpression = u.expression;
          }
          if (u.pose) {
            liveMocapPose = u.pose;
          }
          const dotEl = q('#forge-puppet-dot');
          if (dotEl) {
            dotEl.style.left = Math.round((puppet.nx * 0.5 + 0.5) * 100) + '%';
            dotEl.style.top = Math.round((-puppet.ny * 0.5 + 0.5) * 100) + '%';
          }
        },
        onError: function () {
          cameraActive = false;
          liveMocapPose = null;
          syncMocapPip();
          if (opts.toast) opts.toast(tr('forge.mocap.camUnavailable', 'Camera unavailable — Touch Puppet Pad is ready!', '摄像头不可用，请使用触控木偶板！'));
          renderMocapPane();
        },
      });
    } else if (typeof mocapInstance.setBones === 'function') {
      mocapInstance.setBones(bones);
    }
    return mocapInstance;
  }

  function stopPoseTrainerCapture() {
    const wasActive = trainerActive;
    trainerActive = false;
    if (mocapInstance && typeof mocapInstance.stopPoseTrainer === 'function') {
      try { mocapInstance.stopPoseTrainer(); } catch (e) { /* ignore */ }
    }
    if (wasActive) {
      liveMocapPose = null;
      puppet.nx = 0;
      puppet.ny = 0;
      puppet.boost = false;
      activeExpression = 'neutral';
    }
    syncMocapPip();
  }

  function startPoseTrainerCapture() {
    if (trainerActive) return true;
    stopCameraCapture();
    if (typeof stopGyroFn === 'function') {
      try { stopGyroFn(); } catch (e) { /* ignore */ }
      stopGyroFn = null;
      gyroEnabled = false;
    }
    const inst = ensureMocapInstance();
    if (!inst || typeof inst.startPoseTrainer !== 'function') return false;
    trainerActive = true;
    playingRecorded = false;
    const pip = syncMocapPip();
    const langVal = typeof opts.lang === 'function' ? opts.lang() : (opts.lang || 'en');
    inst.startPoseTrainer(pip, { lang: langVal });
    if (activeTab === 'mocap') renderMocapPane();
    return true;
  }

  function stopCameraCapture() {
    cameraActive = false;
    liveMocapPose = null;
    if (mocapInstance && typeof mocapInstance.stopCamera === 'function') {
      try { mocapInstance.stopCamera(); } catch (e) { /* ignore */ }
    }
    if (cameraStream) {
      try {
        const tracks = cameraStream.getTracks ? cameraStream.getTracks() : [];
        for (let i = 0; i < tracks.length; i++) tracks[i].stop();
      } catch (e) { /* ignore */ }
      cameraStream = null;
    }
    if (cameraVideo) {
      try { cameraVideo.pause(); cameraVideo.srcObject = null; } catch (e) { /* ignore */ }
      cameraVideo = null;
    }
    syncMocapPip();
  }

  function startCameraCapture() {
    if (cameraActive) return;
    stopPoseTrainerCapture();
    const inst = ensureMocapInstance();
    if (inst && typeof inst.startCamera === 'function') {
      cameraActive = true;
      const pip = syncMocapPip();
      Promise.resolve(inst.startCamera({ previewCanvas: pip })).then(function (res) {
        if (destroyed || trainerActive) return;
        if (!res || res === false || res.ok === false) {
          cameraActive = false;
          liveMocapPose = null;
          syncMocapPip();
        } else {
          syncMocapPip();
        }
        renderMocapPane();
      }).catch(function () {
        if (destroyed || trainerActive) return;
        cameraActive = false;
        liveMocapPose = null;
        syncMocapPip();
        renderMocapPane();
      });
      renderMocapPane();
      return;
    }

    // Standalone opt-in getUserMedia (NEVER calls enumerateDevices!)
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (opts.toast) opts.toast(tr('forge.mocap.camUnavailable', 'Camera unavailable — Touch Puppet Pad is ready!', '摄像头不可用，请使用触控木偶板！'));
      return;
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: 160, height: 120 },
      audio: false,
    }).then(function (stream) {
      if (destroyed) {
        const trks = stream.getTracks ? stream.getTracks() : [];
        for (let i = 0; i < trks.length; i++) trks[i].stop();
        return;
      }
      cameraStream = stream;
      cameraActive = true;
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.srcObject = stream;
      vid.play().catch(function () {});
      cameraVideo = vid;
      syncMocapPip();
      renderMocapPane();
      pumpCameraPreview();
    }).catch(function () {
      cameraActive = false;
      syncMocapPip();
      if (opts.toast) opts.toast(tr('forge.mocap.camUnavailable', 'Camera unavailable — Touch Puppet Pad is ready!', '摄像头不可用，请使用触控木偶板！'));
      renderMocapPane();
    });
  }

  let prevLumaX = 0.5, prevLumaY = 0.5;
  function pumpCameraPreview() {
    if (destroyed || !cameraActive || !cameraVideo) return;
    const camCv = q('#forge-cam-preview') || q('#cf-mocap-pip');
    const pipCv = q('#cf-mocap-pip');
    if (camCv && cameraVideo.readyState >= 2) {
      const cg = camCv.getContext('2d');
      if (cg) {
        const cw = camCv.width || 80;
        const ch = camCv.height || 60;
        cg.drawImage(cameraVideo, 0, 0, cw, ch);
        if (pipCv && pipCv !== camCv) {
          const pg = pipCv.getContext('2d');
          if (pg) {
            pg.save();
            pg.translate(pipCv.width || 160, 0);
            pg.scale(-1, 1);
            pg.drawImage(cameraVideo, 0, 0, pipCv.width || 160, pipCv.height || 160);
            pg.restore();
          }
        }
        try {
          const img = cg.getImageData(0, 0, Math.min(80, cw), Math.min(60, ch)).data;
          const sw = Math.min(80, cw);
          const sh = Math.min(60, ch);
          let wx = 0, wy = 0, wSum = 0;
          for (let y = 8; y < sh - 8; y += 2) {
            for (let x = 12; x < sw - 12; x += 2) {
              const k = (y * sw + x) * 4;
              const luma = (img[k] * 0.299 + img[k + 1] * 0.587 + img[k + 2] * 0.114) / 255;
              const w = Math.max(0.05, luma);
              wx += (x / sw) * w;
              wy += (y / sh) * w;
              wSum += w;
            }
          }
          if (wSum > 0) {
            const cx = 1 - (wx / wSum); // mirrored selfie
            const cy = wy / wSum;
            prevLumaX = prevLumaX * 0.72 + cx * 0.28;
            prevLumaY = prevLumaY * 0.72 + cy * 0.28;
            puppet.nx = clamp((prevLumaX - 0.5) * 3.2, -1, 1);
            puppet.ny = clamp((0.5 - prevLumaY) * 3.2, -1, 1);
          }
        } catch (e) { /* ignore tainted canvas */ }
      }
    }
    setTimeout(pumpCameraPreview, 66);
  }

  function finishRecording() {
    if (!recordingSlot) return;
    const slot = recordingSlot;
    recordingSlot = '';
    if (recordFrames.length > 0) {
      const enc = rigEng && typeof rigEng.encodeClip === 'function'
        ? rigEng.encodeClip(recordFrames)
        : encodeFallbackClip(recordFrames, bones.length);
      clips[slot] = enc;
      playingRecorded = true;
      if (opts.toast) opts.toast(tr('forge.mocap.recorded', 'Saved {n} frames to {slot}!', '已录制 {n} 帧到 {slot}！', { n: recordFrames.length, slot: slot }));
    }
    renderMocapPane();
  }

  function renderMocapPane() {
    const pane = q('[data-forge-pane="mocap"]');
    if (!pane) return;
    const hasClip = Boolean(clips[previewClipSlot]);
    const puppetModeActive = !trainerActive && !cameraActive;
    syncMocapPip();

    pane.innerHTML = [
      '<div class="cf-sec-label">' + esc(tr('forge.mocap.sourceTitle', 'MOTION SOURCE', '动捕驱动来源')) + '</div>',
      '<div class="cf-mocap-sources">',
      '  <button type="button" id="cf-mocap-trainer" class="cf-chip cf-source-btn' + (trainerActive ? ' active' : '') + '" aria-pressed="' + String(trainerActive) + '">' +
        (trainerActive ? '<span class="cf-live-dot"></span>' : '') +
        '<span>' + esc(tr('forge.mocap.trainer', 'Virtual Trainer', '虚拟动作示范')) + '</span></button>',
      (cameraActive
        ? '  <button type="button" id="forge-cam-stop" class="cf-chip cf-source-btn cf-source-danger active" aria-pressed="true"><span class="cf-live-dot"></span><span>' + esc(tr('forge.mocap.camStop', 'Stop Camera', '关闭摄像头')) + '</span></button>'
        : '  <button type="button" id="forge-cam-btn" class="cf-chip cf-source-btn" aria-pressed="false">' + icon('eye') + '<span>' + esc(tr('forge.mocap.camStart', 'Start Camera', '开启摄像头')) + '</span></button>'),
      '  <button type="button" id="cf-mocap-puppet" class="cf-chip cf-source-btn' + (puppetModeActive ? ' active' : '') + '" aria-pressed="' + String(puppetModeActive) + '"><span>' + esc(tr('forge.mocap.touchPuppet', 'Touch Puppet', '触控木偶')) + '</span></button>',
      '</div>',
      (trainerActive
        ? '<p class="cf-note cf-note-live">' + esc(tr('forge.mocap.trainerNote', 'Virtual Trainer active — creature mirrors waves, cheers & stretches live. 100% offline.', '虚拟动作示范运行中：角色实时同步挥手、欢呼与拉伸，100% 本地离线。')) + '</p>'
        : cameraActive
          ? '<p class="cf-note cf-note-live">' + esc(tr('forge.mocap.cameraNote', 'Runs 100% on-device at 80×60. Video never leaves your screen.', '100% 本地 80×60 轻量追踪，画面绝不上传。')) + '</p>'
          : ''),
      '<div class="cf-sec-label">' + esc(tr('forge.mocap.puppet', 'TOUCH & GYRO PUPPET PAD', '触控 / 陀螺仪木偶板')) + '</div>',
      '<div class="cf-puppet-pad" id="forge-puppet-pad" tabindex="0" aria-label="' + esc(tr('forge.mocap.puppetAria', 'Drag to puppet your creature', '拖动操控生物动作')) + '">',
      '  <div class="cf-puppet-cross"></div>',
      '  <div class="cf-puppet-dot" id="forge-puppet-dot" style="left:' + Math.round((puppet.nx * 0.5 + 0.5) * 100) + '%;top:' + Math.round((-puppet.ny * 0.5 + 0.5) * 100) + '%"></div>',
      '  <span class="cf-puppet-hint">' + esc(tr('forge.mocap.dragHint', 'Drag to tilt & wave · Double-tap boost', '拖动摆头挥手 · 双击欢呼')) + '</span>',
      '</div>',
      '<div class="cf-mocap-row">',
      '  <button type="button" id="forge-gyro-toggle" class="toggle" aria-pressed="' + String(gyroEnabled) + '"><i></i>' + esc(tr('forge.mocap.gyro', 'Tilt / Gyro', '手机倾斜操控')) + '</button>',
      '  <button type="button" id="forge-puppet-boost" class="cf-chip' + (puppet.boost ? ' active' : '') + '">' + esc(tr('forge.mocap.cheer', 'Cheer!', '欢呼！')) + '</button>',
      '</div>',
      '<div class="cf-sec-label">' + esc(tr('forge.mocap.expressions', 'EXPRESSIONS', '表情切换')) + '</div>',
      '<div class="cf-chip-grid cf-grid-5">',
      FLIP_EXPRESSIONS.map(function (id) {
        const lb = EXPR_LABELS[id] || [id, id];
        return '<button type="button" class="cf-chip' + (activeExpression === id ? ' active' : '') + '" data-forge-expr="' + id + '">' +
          esc(tr('forge.expr.' + id, lb[0], lb[1])) + '</button>';
      }).join(''),
      '</div>',
      '<div class="cf-sec-label">' + esc(tr('forge.mocap.voiceTitle', 'CHARACTER VOICE', '角色语音音色')) + '</div>',
      '<div class="cf-mocap-row">',
      '  <select id="forge-voice-style" class="cf-select" aria-label="' + esc(tr('forge.mocap.voiceStyle', 'Voice preset', '音色预设')) + '">',
      VOICE_STYLES.map(function (vs) {
        return '<option value="' + vs + '"' + (creatureVoice.style === vs ? ' selected' : '') + '>' + esc(tr('voice.' + vs, vs, vs)) + '</option>';
      }).join(''),
      '  </select>',
      '  <button type="button" id="forge-voice-test" class="cf-chip">' + esc(tr('forge.mocap.voiceTest', '♪ Test', '♪ 试听')) + '</button>',
      '</div>',
      '<div class="cf-sec-label">' + esc(tr('forge.mocap.recorder', '4S CLIP RECORDER', '4 秒动作录制')) + '</div>',
      '<div class="cf-chip-grid cf-grid-4">',
      CLIP_SLOTS.map(function (id) {
        const lb = CLIP_LABELS[id] || [id, id];
        const badge = clips[id] ? ' ●' : '';
        return '<button type="button" class="cf-chip' + (previewClipSlot === id ? ' active' : '') + '" data-rec-slot="' + id + '">' +
          esc(tr('forge.clip.' + id, lb[0], lb[1]) + badge) + '</button>';
      }).join(''),
      '</div>',
      '<div class="cf-rec-controls">',
      '  <button type="button" id="forge-rec-btn" class="button ' + (recordingSlot ? 'danger' : 'primary') + '">' +
        esc(recordingSlot ? tr('forge.mocap.stopRec', 'Stop Recording', '停止录制') : tr('forge.mocap.startRec', 'Record 4s Clip', '录制 4 秒动作')) + '</button>',
      '  <button type="button" id="forge-play-clip" class="button"' + (hasClip ? '' : ' disabled') + '>' +
        esc(playingRecorded ? tr('forge.mocap.playing', 'Playing Clip', '播放中') : tr('forge.mocap.playClip', 'Play Saved', '回放动作')) + '</button>',
      '</div>',
      '<details class="cf-details">',
      '  <summary>' + esc(tr('forge.mocap.cameraTitle', 'Camera Privacy & On-Device Info', '本地动捕隐私说明')) + ' ' + icon('down') + '</summary>',
      '  <p class="cf-note">' + esc(tr('forge.mocap.cameraNote', 'Runs 100% on-device at 80×60. Video never leaves your screen.', '100% 本地 80×60 轻量追踪，画面绝不上传。')) + '</p>',
      '</details>',
    ].join('\n');

    const trainerBtn = q('#cf-mocap-trainer');
    if (trainerBtn) {
      trainerBtn.onclick = function () {
        if (trainerActive) {
          stopPoseTrainerCapture();
          renderMocapPane();
        } else {
          startPoseTrainerCapture();
        }
      };
    }

    const puppetBtn = q('#cf-mocap-puppet');
    if (puppetBtn) {
      puppetBtn.onclick = function () {
        stopPoseTrainerCapture();
        stopCameraCapture();
        renderMocapPane();
      };
    }

    const pad = q('#forge-puppet-pad');
    const dot = q('#forge-puppet-dot');
    if (pad) {
      let draggingPad = false;
      const updatePad = function (clientX, clientY) {
        if (trainerActive) {
          stopPoseTrainerCapture();
          const trBtn = q('#cf-mocap-trainer');
          const ppBtn = q('#cf-mocap-puppet');
          if (trBtn) { trBtn.classList.remove('active'); trBtn.setAttribute('aria-pressed', 'false'); }
          if (ppBtn) { ppBtn.classList.add('active'); ppBtn.setAttribute('aria-pressed', 'true'); }
        }
        const r = pad.getBoundingClientRect();
        puppet.nx = clamp(((clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -1, 1);
        puppet.ny = clamp(-(((clientY - r.top) / Math.max(1, r.height)) * 2 - 1), -1, 1);
        if (mocapInstance && typeof mocapInstance.setPuppetInput === 'function') {
          mocapInstance.setPuppetInput(puppet.nx, puppet.ny, puppet.boost);
        }
        if (dot) {
          dot.style.left = Math.round((puppet.nx * 0.5 + 0.5) * 100) + '%';
          dot.style.top = Math.round((-puppet.ny * 0.5 + 0.5) * 100) + '%';
        }
      };
      pad.onpointerdown = function (e) {
        e.preventDefault();
        draggingPad = true;
        if (pad.setPointerCapture) {
          try { pad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        }
        updatePad(e.clientX, e.clientY);
      };
      pad.onpointermove = function (e) {
        if (draggingPad) updatePad(e.clientX, e.clientY);
      };
      pad.onpointerup = function () { draggingPad = false; };
      pad.onpointercancel = function () { draggingPad = false; };
      pad.ondblclick = function () {
        puppet.boost = !puppet.boost;
        renderMocapPane();
      };
    }

    const boostBtn = q('#forge-puppet-boost');
    if (boostBtn) {
      boostBtn.onclick = function () {
        puppet.boost = !puppet.boost;
        renderMocapPane();
      };
    }

    const gyroBtn = q('#forge-gyro-toggle');
    if (gyroBtn) {
      gyroBtn.onclick = function () {
        gyroEnabled = !gyroEnabled;
        if (gyroEnabled) {
          stopPoseTrainerCapture();
          try {
            stopGyroFn = getPlatform().sdk.startGyro(function (g) {
              if (!g || destroyed) return;
              puppet.nx = clamp(Number(g.gyroX) || 0, -1, 1);
              puppet.ny = clamp(Number(g.gyroY) || 0, -1, 1);
            });
          } catch (e) { gyroEnabled = false; }
        } else {
          if (typeof stopGyroFn === 'function') { try { stopGyroFn(); } catch (e) { /* ignore */ } stopGyroFn = null; }
          try { getPlatform().sdk.stopGyro(); } catch (e) { /* ignore */ }
        }
        renderMocapPane();
      };
    }

    qa('[data-forge-expr]').forEach(function (btn) {
      btn.onclick = function () {
        activeExpression = btn.getAttribute('data-forge-expr');
        if (flipMountHandle && typeof flipMountHandle.setExpression === 'function') {
          try { flipMountHandle.setExpression(activeExpression); } catch (e) { /* ignore */ }
        }
        renderMocapPane();
      };
    });

    qa('[data-rec-slot]').forEach(function (btn) {
      btn.onclick = function () {
        previewClipSlot = btn.getAttribute('data-rec-slot');
        renderMocapPane();
      };
    });

    const recBtn = q('#forge-rec-btn');
    if (recBtn) {
      recBtn.onclick = function () {
        if (recordingSlot) {
          finishRecording();
        } else {
          recordingSlot = previewClipSlot;
          recordFrames = [];
          recordTimer = Date.now();
          playingRecorded = false;
          renderMocapPane();
        }
      };
    }

    const playBtn = q('#forge-play-clip');
    if (playBtn) {
      playBtn.onclick = function () {
        playingRecorded = !playingRecorded;
        renderMocapPane();
      };
    }

    const voiceSel = q('#forge-voice-style');
    if (voiceSel) {
      voiceSel.onchange = function () {
        creatureVoice.style = voiceSel.value;
        if (creatureVoice.style !== 'none') {
          try { playVoice(creatureVoice, { force: true, step: 0 }); } catch (e) {}
        }
      };
    }
    const voiceTestBtn = q('#forge-voice-test');
    if (voiceTestBtn) {
      voiceTestBtn.onclick = function () {
        if (!creatureVoice.style || creatureVoice.style === 'none') return;
        try { playVoice(creatureVoice, { force: true, step: Math.floor(Math.random() * 6) }); } catch (e) {}
      };
    }

    const camBtn = q('#forge-cam-btn');
    if (camBtn) camBtn.onclick = startCameraCapture;
    const camStop = q('#forge-cam-stop');
    if (camStop) {
      camStop.onclick = function () {
        stopCameraCapture();
        renderMocapPane();
      };
    }
  }

  // -------------------------------------------------------------------------
  // Header, Tabs, Stage Controls & Save Serialization
  // -------------------------------------------------------------------------

  function syncStagePills() {
    const actBtn = q('#forge-mode-act');
    const orbitBtn = q('#forge-mode-orbit');
    const mirEl = q('#forge-mirror');
    const undoEl = q('#forge-undo');
    const redoEl = q('#forge-redo');
    const canAct = activeTab === 'sculpt' || activeTab === 'rig';
    const isSculpt = activeTab === 'sculpt';
    if (actBtn) actBtn.hidden = !canAct;
    if (mirEl) mirEl.hidden = !isSculpt;
    if (undoEl) undoEl.hidden = !isSculpt;
    if (redoEl) redoEl.hidden = !isSculpt;
    const effectiveOrbit = !canAct || stageMode === 'orbit';
    if (actBtn) actBtn.classList.toggle('active', canAct && !effectiveOrbit);
    if (orbitBtn) orbitBtn.classList.toggle('active', effectiveOrbit);
  }

  function setStageMode(next) {
    stageMode = next;
    syncStagePills();
  }

  function stopMocapSensors() {
    stopPoseTrainerCapture();
    stopCameraCapture();
    if (typeof stopGyroFn === 'function') {
      try { stopGyroFn(); } catch (e) { /* ignore */ }
      stopGyroFn = null;
    }
    if (gyroEnabled) {
      try { getPlatform().sdk.stopGyro(); } catch (e) { /* ignore */ }
      gyroEnabled = false;
    }
    syncMocapPip();
  }

  function setTab(tabId) {
    if (FORGE_TABS.indexOf(tabId) < 0) return;
    if (activeTab === 'mocap' && tabId !== 'mocap') {
      stopMocapSensors();
    }
    activeTab = tabId;
    qa('[data-forge-tab]').forEach(function (b) {
      const on = b.getAttribute('data-forge-tab') === activeTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    qa('[data-forge-pane]').forEach(function (p) {
      p.hidden = p.getAttribute('data-forge-pane') !== activeTab;
    });
    syncStagePills();
    if (activeTab === 'sculpt') renderSculptPane();
    else if (activeTab === 'flipnote') renderFlipnotePane();
    else if (activeTab === 'rig') renderRigPane();
    else if (activeTab === 'mocap') renderMocapPane();
  }

  function renderThumbnailDataUrl() {
    if (typeof document === 'undefined' || !previewCanvas) return '';
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 96;
    const g = c.getContext('2d');
    if (!g) return '';
    if (hasWebGL && glRenderer && glScene && glCamera) {
      glRenderer.render(glScene, glCamera);
    }
    try {
      g.clearRect(0, 0, 96, 96);
      g.drawImage(previewCanvas, 0, 0, 96, 96);
      return c.toDataURL('image/png');
    } catch (e) {
      return '';
    }
  }

  function buildAssetObject() {
    finishSculptDrag();
    if (recordingSlot) finishRecording();
    if (flipMountHandle && typeof flipMountHandle.bake === 'function') {
      const handleDirty = typeof flipMountHandle.isDirty === 'function' ? flipMountHandle.isDirty() : false;
      if (handleDirty) flipEdited = true;
      const latest = flipMountHandle.bake();
      if (latest) {
        if (flipEdited || !initFlip || !initFlip.src) {
          if (latest.src) flipBaked = Object.assign({}, latest, { projection: projection });
        } else {
          flipBaked = Object.assign({}, flipBaked, {
            projection: projection,
            fps: latest.fps || flipBaked.fps,
            expressions: latest.expressions || flipBaked.expressions,
          });
        }
      }
    } else if (flipEdited && flipDoc && flipMod && typeof flipMod.bakeFlipnoteStrip === 'function') {
      flipDoc.projection = projection;
      flipBaked = flipMod.bakeFlipnoteStrip(flipDoc);
    }
    flipBaked.projection = projection;
    const nameInput = q('#forge-name');
    const finalName = (nameInput && nameInput.value ? nameInput.value.trim() : '') || creatureName || 'Mochi Buddy';

    const clayOut = {
      preset: clayState.preset,
      color: clayState.color,
      gridSize: clayState.gridSize,
      palette: clayState.palette.slice(0, FORGE_LIMITS.maxClayPalette),
      strokes: clayState.strokes.slice(0, 96),
    };
    const shouldEncodeClay = clayState.strokes.length > 0 || Boolean(clayState.data);
    if (clayField && clayEng && typeof clayEng.encodeClayVolume === 'function' && shouldEncodeClay) {
      const enc = clayEng.encodeClayVolume(clayField);
      if (enc && typeof enc === 'object' && typeof enc.data === 'string' && enc.data.length < 140 * 1024) {
        Object.assign(clayOut, enc);
        clayOut.strokes = clayState.strokes.slice(0, 96);
      } else if (typeof enc === 'string' && enc.length < 140 * 1024) {
        clayOut.data = enc;
      } else if (enc) {
        throw new Error('Clay volume exceeds save budget');
      }
    } else if (clayState.data && !clayField) {
      clayOut.data = clayState.data;
    }

    const creaturePayload = {
      v: 1,
      clay: clayOut,
      flipnote: {
        src: flipBaked.src,
        size: Number(flipBaked.size || flipBaked.frameWidth || flipBaked.height) || 64,
        width: Number(flipBaked.width) || 256,
        height: Number(flipBaked.height) || 64,
        frames: clamp(Number(flipBaked.frames) || 1, 1, FORGE_LIMITS.maxFlipFrames),
        fps: clamp(Number(flipBaked.fps) || 6, 1, 24),
        frameWidth: Number(flipBaked.frameWidth || flipBaked.size) || 64,
        frameHeight: Number(flipBaked.frameHeight || flipBaked.size || flipBaked.height) || 64,
        projection: projection,
        expressions: flipBaked.expressions || { neutral: [0, 0] },
      },
      rig: {
        preset: rigPreset,
        bones: bones.slice(0, FORGE_LIMITS.maxBones),
      },
      clips: Object.assign({}, clips),
    };
    if (creatureVoice.style && creatureVoice.style !== 'none') {
      creaturePayload.voice = { style: creatureVoice.style, pitch: creatureVoice.pitch };
    }

    const thumb = renderThumbnailDataUrl() || (existing && existing.thumb) || flipBaked.src;
    return {
      id: (existing && existing.id) || makeUid(),
      name: finalName.slice(0, 60),
      kind: 'creature',
      creature: creaturePayload,
      thumb: thumb,
    };
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).byteLength;
    }
    let n = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
    }
    return n;
  }

  function saveCreature() {
    let assetObj = null;
    try {
      assetObj = buildAssetObject();
    } catch (e) {
      if (opts.toast) {
        opts.toast(tr('forge.err.saveFailed', 'Could not save creature — simplify strokes or animation frames.', '保存生物失败，请适当精简泥塑笔触或动画帧。'));
      }
      return false;
    }
    const validCreature = assetObj ? validateCreature(assetObj.creature) : null;
    if (!validCreature) {
      if (opts.toast) {
        opts.toast(tr('forge.err.saveFailed', 'Could not save creature — simplify strokes or animation frames.', '保存生物失败，请适当精简泥塑笔触或动画帧。'));
      }
      return false;
    }
    assetObj.creature = validCreature;
    const byteLen = utf8ByteLength(JSON.stringify(assetObj));
    if (byteLen > FORGE_LIMITS.maxCreatureBytes) {
      if (opts.toast) {
        opts.toast(tr('forge.err.tooLarge', 'Creature exceeds 384 KB budget — simplify clay or frames.', '生物体积超出 384 KB 上限，请适当精简泥塑或帧数。'));
      }
      return false;
    }
    if (typeof opts.onSave === 'function') {
      const ok = opts.onSave(assetObj);
      if (ok === false) {
        return false;
      }
    }
    cleanup();
    return assetObj;
  }

  function performUndo() {
    finishSculptDrag();
    const canClay = Boolean(clayHistory && clayField && clayHistory.canUndo && clayHistory.canUndo());
    if (!canClay && !fallbackUndo.length) return false;
    if (canClay) {
      clayHistory.undo(clayField);
    }
    if (fallbackUndo.length) {
      fallbackRedo.push(captureClayMetaSnapshot());
      const prev = fallbackUndo.pop();
      clayState.preset = prev.preset;
      clayState.color = prev.color;
      clayState.data = prev.data;
      clayState.strokes = prev.strokes;
    }
    syncHistoryButtons();
    rebuildPreviewMesh();
    if (activeTab === 'sculpt') renderSculptPane();
    return true;
  }

  function performRedo() {
    finishSculptDrag();
    const canClay = Boolean(clayHistory && clayField && clayHistory.canRedo && clayHistory.canRedo());
    if (!canClay && !fallbackRedo.length) return false;
    if (canClay) {
      clayHistory.redo(clayField);
    }
    if (fallbackRedo.length) {
      fallbackUndo.push(captureClayMetaSnapshot());
      const next = fallbackRedo.pop();
      clayState.preset = next.preset;
      clayState.color = next.color;
      clayState.data = next.data;
      clayState.strokes = next.strokes;
    }
    syncHistoryButtons();
    rebuildPreviewMesh();
    if (activeTab === 'sculpt') renderSculptPane();
    return true;
  }

  // Bind top/stage controls
  qa('[data-forge-tab]').forEach(function (b) {
    b.onclick = function () { setTab(b.getAttribute('data-forge-tab')); };
  });
  qa('[data-stage-mode]').forEach(function (b) {
    b.onclick = function () { setStageMode(b.getAttribute('data-stage-mode')); };
  });
  const mirBtn = q('#forge-mirror');
  if (mirBtn) {
    mirBtn.onclick = function () {
      mirrorX = !mirrorX;
      mirBtn.classList.toggle('active', mirrorX);
      mirBtn.setAttribute('aria-pressed', String(mirrorX));
    };
  }
  const undoBtn = q('#forge-undo');
  if (undoBtn) {
    undoBtn.onclick = function () { performUndo(); };
  }
  const redoBtn = q('#forge-redo');
  if (redoBtn) {
    redoBtn.onclick = function () { performRedo(); };
  }

  const nameEl = q('#forge-name');
  if (nameEl) {
    nameEl.oninput = function () { creatureName = nameEl.value; };
  }
  const saveBtn = q('#forge-save');
  if (saveBtn) saveBtn.onclick = saveCreature;
  const closeBtn = q('#forge-close');
  if (closeBtn) {
    closeBtn.onclick = function () {
      cleanup();
      if (typeof opts.close === 'function') opts.close();
    };
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden && (cameraActive || trainerActive || gyroEnabled)) {
      stopMocapSensors();
      if (activeTab === 'mocap') renderMocapPane();
    }
  }
  if (root && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    finishSculptDrag();
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    stopMocapSensors();
    if (mocapInstance && typeof mocapInstance.destroy === 'function') {
      try { mocapInstance.destroy(); } catch (e) { /* ignore */ }
      mocapInstance = null;
    }
    if (flipMountHandle && typeof flipMountHandle.destroy === 'function') {
      try { flipMountHandle.destroy(); } catch (e) { /* ignore */ }
      flipMountHandle = null;
    }
    disposePreviewMesh();
    if (discGeo) { discGeo.dispose(); discGeo = null; }
    if (discMat) { discMat.dispose(); discMat = null; }
    if (glScene) {
      glScene.traverse(function (node) {
        if (node && node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
        if (node && node.material && typeof node.material.dispose === 'function') node.material.dispose();
      });
      glScene = null;
    }
    if (flipTexture) { flipTexture.dispose(); flipTexture = null; }
    if (glRenderer) {
      try {
        if (glRenderer.renderLists && typeof glRenderer.renderLists.dispose === 'function') {
          glRenderer.renderLists.dispose();
        }
        glRenderer.dispose();
        if (typeof glRenderer.forceContextLoss === 'function') glRenderer.forceContextLoss();
      } catch (e) { /* ignore */ }
      glRenderer = null;
    }
    if (memMgr) {
      try {
        if (typeof memMgr.release === 'function') memMgr.release('temp:forge-preview');
        if (typeof memMgr.purgeTemp === 'function') memMgr.purgeTemp();
      } catch (e) { /* ignore */ }
    }
    if (modalEl) modalEl.removeEventListener('close', cleanup);
    if (root && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }

  if (modalEl) modalEl.addEventListener('close', cleanup);

  // Initial render
  syncStagePills();
  syncHistoryButtons();
  if (root) {
    renderSculptPane();
    stepAnimationAndRender(0);
  }

  return {
    getAsset: buildAssetObject,
    getActiveTransform: function () { return activeTransform ? Object.assign({}, activeTransform) : null; },
    setTab: setTab,
    setProjection: setProjection,
    getProjection: function () { return projection; },
    applySculptStroke: applySculptStroke,
    undo: performUndo,
    redo: performRedo,
    setExpression: function (expr) {
      if (FLIP_EXPRESSIONS.indexOf(expr) >= 0) {
        activeExpression = expr;
        if (activeTab === 'mocap') renderMocapPane();
      }
    },
    setPuppet: function (nx, ny, boost) {
      puppet.nx = clamp(Number(nx) || 0, -1, 1);
      puppet.ny = clamp(Number(ny) || 0, -1, 1);
      puppet.boost = Boolean(boost);
    },
    startPoseTrainer: startPoseTrainerCapture,
    stopPoseTrainer: stopPoseTrainerCapture,
    startRecord: function (slot) {
      recordingSlot = CLIP_SLOTS.indexOf(slot) >= 0 ? slot : previewClipSlot;
      recordFrames = [];
      recordTimer = Date.now();
    },
    stopRecord: finishRecording,
    save: saveCreature,
    close: function () {
      cleanup();
      if (typeof opts.close === 'function') opts.close();
    },
    destroy: cleanup,
  };
}

// ---------------------------------------------------------------------------
// Stylesheet (Chrome 61-clean: zero inset:, zero dvh, zero #RRGGBBAA, zero flex gap)
// ---------------------------------------------------------------------------

export const creatureForgeCss = [
  '.cf-root{display:flex;flex-direction:column;height:calc(100vh - 66px);height:calc(var(--app-h,100vh) - var(--cap-b,0px) - var(--safe-b,0px) - 66px);max-height:100%;overflow:hidden;color:#e4eef4;font-size:13px;min-width:0}',
  '@media(min-width:900px){.cf-root{height:auto;max-height:calc(92vh - 76px)}}',
  '.cf-header{flex-shrink:0;border-bottom:1px solid #273542;padding-bottom:6px;margin-bottom:8px}',
  '.cf-title-row{display:flex;align-items:center;flex-wrap:nowrap;margin-bottom:6px;min-width:0}',
  '.cf-title-row>*+*{margin-left:6px}',
  '.cf-spark{color:var(--cyan,#61dff3);display:inline-flex;align-items:center;flex-shrink:0}',
  '.cf-name-input{flex:1 1 60px;min-width:0;height:44px;border:1px solid #354c5e;border-radius:10px;background:#101b24;color:#eaf6fc;padding:0 8px;font-size:13px;font-weight:650}',
  '.cf-ram-pill{display:inline-flex;align-items:center;flex-shrink:0;height:30px;padding:0 8px;border-radius:15px;background:rgba(24,42,54,0.9);border:1px solid #355466;color:#9fdceb;font-size:11px;font-weight:700;white-space:nowrap}',
  '.cf-ram-pill.cf-ram-warn{border-color:#e08b58;color:#ffd0b0;background:rgba(68,36,24,0.9)}',
  '.cf-save-btn{height:44px;padding:0 11px;font-size:12px;flex-shrink:0}',
  '.cf-tabs{display:flex;padding:3px;border-radius:14px;background:#10171f;border:1px solid #273542}',
  '.cf-tab{flex:1 1 0;min-height:44px;border:0;border-radius:11px;background:transparent;color:#8fa6b8;font-weight:650;font-size:13px;margin:0 2px;padding:6px 4px}',
  '.cf-tab.active{background:#223846;color:var(--cyan,#61dff3);box-shadow:0 1px 4px rgba(0,0,0,0.35)}',
  '.cf-body{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden}',
  '@media(min-width:900px){.cf-body{display:grid;grid-template-columns:1.08fr 1fr;grid-gap:12px;align-items:start;overflow:visible}}',
  '.cf-stage{position:relative;flex:0 0 196px;height:196px;margin-bottom:8px;border-radius:16px;overflow:hidden;border:1px solid #334a5c;background:#13202a}',
  '@media(min-width:900px){.cf-stage{height:390px;margin-bottom:0}}',
  '.cf-canvas{position:absolute;top:0;left:0;width:100%;height:100%;display:block;touch-action:none}',
  '.cf-gizmo{position:absolute;top:0;left:0;width:100%;height:100%;display:block;pointer-events:none}',
  '.cf-mocap-pip{position:absolute;top:8px;right:8px;width:104px;height:104px;border-radius:12px;border:2px solid #2dd4bf;background:#eef7fb;box-shadow:0 6px 18px rgba(0,0,0,0.42);pointer-events:none;z-index:4;display:block}',
  '.cf-mocap-pip[hidden]{display:none}',
  '@media(min-width:900px){.cf-mocap-pip{top:10px;right:10px;width:136px;height:136px}}',
  '.cf-stage-pills{position:absolute;left:8px;bottom:8px;display:flex;padding:3px;border-radius:24px;background:rgba(15,23,31,0.86);border:1px solid rgba(120,168,192,0.28)}',
  '.cf-stage-pills>*+*{margin-left:4px}',
  '.cf-pill{width:44px;height:44px;border-radius:50%;border:1px solid transparent;background:transparent;color:#a4bccd;display:inline-flex;align-items:center;justify-content:center;font-weight:750;font-size:13px;padding:0}',
  '.cf-pill[hidden]{display:none}',
  '.cf-pill.active{background:#1f3b4a;border-color:var(--cyan,#61dff3);color:var(--cyan,#61dff3)}',
  '.cf-drawer{flex:1 1 auto;min-width:0;min-height:0;max-height:none;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-right:2px;padding-bottom:8px}',
  '@media(min-width:900px){.cf-drawer{max-height:390px}}',
  '@media (max-height:460px) and (orientation:landscape){.cf-header{padding-bottom:4px;margin-bottom:4px}.cf-title-row{margin-bottom:4px}.cf-name-input,.cf-save-btn,.cf-tab{height:38px;min-height:38px}.cf-body{flex-direction:row;align-items:stretch}.cf-stage{flex:0 0 42%;height:auto;margin-bottom:0;margin-right:10px}.cf-drawer{flex:1 1 0;height:auto;max-height:none;overflow-y:auto}}',
  '.cf-sec-label{font-size:10px;letter-spacing:0.9px;font-weight:700;color:#84a0b4;margin:8px 0 6px}',
  '.cf-chip-grid{display:grid;grid-gap:6px;margin-bottom:8px}',
  '.cf-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}',
  '.cf-grid-4{grid-template-columns:repeat(4,minmax(0,1fr))}',
  '.cf-grid-5{grid-template-columns:repeat(5,minmax(0,1fr))}',
  '.cf-chip{min-height:44px;min-width:44px;padding:6px 6px;border:1px solid #2e4252;border-radius:12px;background:#1b2833;color:#d6eaf5;font-size:12px;font-weight:600;text-align:center;word-break:break-word}',
  '.cf-chip:hover{background:#233645;border-color:#4d768c}',
  '.cf-chip.active{background:#1f3d4c;border-color:var(--cyan,#61dff3);color:#bff5ff}',
  '.cf-swatches{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));grid-gap:6px;margin-bottom:8px}',
  '.cf-swatch{min-height:34px;border-radius:8px;border:2px solid rgba(255,255,255,0.18);padding:0}',
  '.cf-swatch.active{border-color:#ffffff;outline:2px solid var(--cyan,#61dff3);outline-offset:1px}',
  '.cf-details{border:1px solid #293a48;border-radius:12px;padding:6px 10px;margin:8px 0;background:#152029}',
  '.cf-details>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;min-height:40px;font-size:12px;font-weight:650;color:#acc6d8}',
  '.cf-details>summary::-webkit-details-marker{display:none}',
  '.cf-slider-block{padding-top:6px}',
  '.cf-slider-row{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#9bb5c7;margin-top:4px}',
  '.cf-bone-list{display:flex;flex-wrap:wrap;margin:6px -3px}',
  '.cf-bone-pill{min-height:38px;min-width:44px;margin:3px;padding:4px 10px;border-radius:16px;border:1px solid #2f4454;background:#1b2935;color:#bcd5e4;font-size:11px;font-weight:600}',
  '.cf-bone-pill.active{border-color:#ffca76;color:#ffe6b3;background:#332b1e}',
  '.cf-custom-bones{display:flex;margin-top:8px}',
  '.cf-custom-bones>*+*{margin-left:8px}',
  '.cf-puppet-pad{position:relative;height:132px;border-radius:14px;border:1px dashed #467186;background:radial-gradient(circle at 50% 50%,#1d3342,#121e28);touch-action:none;overflow:hidden;margin-bottom:8px}',
  '.cf-puppet-cross{position:absolute;left:50%;top:50%;width:24px;height:24px;margin-left:-12px;margin-top:-12px;border:1px solid rgba(130,190,215,0.28);border-radius:50%;pointer-events:none}',
  '.cf-puppet-dot{position:absolute;width:28px;height:28px;margin-left:-14px;margin-top:-14px;border-radius:50%;background:var(--cyan,#61dff3);box-shadow:0 0 0 5px rgba(97,223,243,0.24);pointer-events:none}',
  '.cf-puppet-hint{position:absolute;left:8px;right:8px;bottom:6px;text-align:center;font-size:11px;color:#89a8bb;pointer-events:none}',
  '.cf-mocap-sources{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-gap:6px;margin-bottom:8px}',
  '.cf-source-btn{display:inline-flex;align-items:center;justify-content:center;padding:6px 4px;line-height:1.2}',
  '.cf-source-btn>*+*{margin-left:4px}',
  '.cf-source-btn svg{width:14px;height:14px;flex-shrink:0}',
  '.cf-source-danger.active{border-color:#ff7a70;color:#ffd0cc;background:#442326}',
  '.cf-live-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#10b981;box-shadow:0 0 6px rgba(16,185,129,0.85);flex-shrink:0}',
  '.cf-note-live{color:#9ee8dc}',
  '.cf-mocap-row,.cf-rec-controls,.cf-cam-box{display:flex;align-items:center;justify-content:space-between;margin:8px 0}',
  '.cf-rec-controls>*+*,.cf-cam-box>*+*{margin-left:8px}',
  '.cf-rec-controls .button{flex:1 1 0}',
  '.cf-cam-preview{width:80px;height:60px;border-radius:8px;border:1px solid #487589;background:#0d161e}',
  '.cf-note{font-size:11px;color:#89a4b6;line-height:1.5;margin:4px 0 8px}',
  '.cf-flip-mount{margin-top:6px}',
  '.cf-fb-pad{display:block;width:180px;height:180px;margin:8px auto;border-radius:10px;border:1px solid #456579;image-rendering:pixelated;touch-action:none}',
  (flipModDefault && typeof flipModDefault.flipnoteCss === 'string' ? flipModDefault.flipnoteCss : ''),
].filter(Boolean).join('\n');
