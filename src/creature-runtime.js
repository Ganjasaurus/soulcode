// SoulCode v2.0 Creature & Animation Runtime (1-draw THREE.SkinnedMesh + WebGL1 Flipnote shader composite)
// Slim runtime module: depends ONLY on THREE + contracts (studio editors and camera tracking excluded).
// Chrome 61 / ES2017 / WebGL1 / RedNote scanner safe.

import * as THREE from 'three';
import { FORGE_LIMITS, FLIP_EXPRESSIONS, CLIP_SLOTS } from './contracts.js';
import { memoryManager as defaultMemoryManager } from './memory-manager.js';
import {
  decodeClayVolume as defaultDecodeClayVolume,
  createClayVolume as defaultCreateClayVolume,
  applyClayStroke as defaultApplyClayStroke,
  buildClayMeshData as defaultBuildClayMeshData,
} from './forge/clay-engine.js';
import {
  buildRigPreset as defaultBuildRigPreset,
  computeSkinWeights as defaultComputeSkinWeights,
  evaluateRigPose as defaultEvaluateRigPose,
  decodeClip as defaultDecodeClip,
} from './forge/rig-engine.js';

// ---------------------------------------------------------------------------
// Engine DI Registry (wired to core SDF clay, rig & memory engines; overridable in tests)
// ---------------------------------------------------------------------------

const _engineDeps = {
  memoryManager: defaultMemoryManager,
  decodeClayVolume: defaultDecodeClayVolume,
  createClayVolume: defaultCreateClayVolume,
  applyClayStroke: defaultApplyClayStroke,
  buildClayMeshData: defaultBuildClayMeshData,
  buildRigPreset: defaultBuildRigPreset,
  computeSkinWeights: defaultComputeSkinWeights,
  evaluateRigPose: defaultEvaluateRigPose,
  decodeClip: defaultDecodeClip,
};

export function registerCreatureEngine(deps) {
  if (!deps || typeof deps !== 'object') return getCreatureEngine();
  const keys = Object.keys(_engineDeps);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (deps[k] !== undefined) _engineDeps[k] = deps[k];
  }
  return getCreatureEngine();
}

export function getCreatureEngine() {
  return Object.assign({}, _engineDeps);
}

// Local refcounted fallback cache used only when no external memoryManager is registered
const _localCache = new Map();
const _image2dCache = new Map();
let _fallbackTex = null;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function acquireResource(key, bytes, factory, disposer) {
  const mm = _engineDeps.memoryManager;
  if (mm && typeof mm.acquire === 'function') {
    const val = mm.acquire(key, bytes, factory, disposer);
    return {
      value: val,
      release: function () {
        if (typeof mm.release === 'function') mm.release(key);
      },
    };
  }
  let entry = _localCache.get(key);
  if (!entry) {
    entry = { value: factory(), refs: 0, disposer: disposer || null };
    _localCache.set(key, entry);
  }
  entry.refs += 1;
  return {
    value: entry.value,
    release: function () {
      const cur = _localCache.get(key);
      if (!cur) return;
      cur.refs -= 1;
      if (cur.refs <= 0) {
        _localCache.delete(key);
        if (cur.disposer) {
          try { cur.disposer(cur.value); } catch (e) { /* noop */ }
        }
      }
    },
  };
}

function getFallbackTexture() {
  if (_fallbackTex) return _fallbackTex;
  const data = new Uint8Array([0, 0, 0, 0]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  tex.userData.cachedModelTexture = true;
  _fallbackTex = tex;
  return tex;
}

// ---------------------------------------------------------------------------
// Pure Animation & Expression State Resolver (Node-testable without WebGL)
// ---------------------------------------------------------------------------

function normalizeExprRange(entry, totalFrames) {
  const maxIdx = Math.max(0, totalFrames - 1);
  if (Array.isArray(entry) && entry.length >= 2) {
    const a = clamp(Math.floor(Number(entry[0]) || 0), 0, maxIdx);
    const b = clamp(Math.floor(Number(entry[1]) || a), a, maxIdx);
    return [a, b];
  }
  if (entry && typeof entry === 'object') {
    const rawStart = entry.start !== undefined ? entry.start : entry.from;
    const rawEnd = entry.end !== undefined ? entry.end : (entry.to !== undefined ? entry.to : rawStart);
    const a = clamp(Math.floor(Number(rawStart) || 0), 0, maxIdx);
    const b = clamp(Math.floor(Number(rawEnd) || a), a, maxIdx);
    return [a, b];
  }
  if (typeof entry === 'number' && Number.isFinite(entry)) {
    const idx = clamp(Math.floor(entry), 0, maxIdx);
    return [idx, idx];
  }
  return null;
}

/**
 * Deterministically resolves clip slot, expression name, frame index, and Flipnote strip UV rect.
 * Pure helper exported for Node unit tests and runtime playback.
 */
export function resolveCreatureAnim(obj, expressions, t, flipMeta) {
  const o = obj || {};
  const meta = flipMeta || {};
  const exprs = expressions && typeof expressions === 'object' ? expressions : {};
  const time = Number.isFinite(t) && t >= 0 ? t : 0;

  const totalFrames = clamp(Math.round(Number(meta.frames) || 1), 1, FORGE_LIMITS.maxFlipFrames);
  const fps = clamp(Number(meta.fps) || 8, 1, 24);

  const state = typeof o.animState === 'string' ? o.animState : (typeof o.anim === 'string' ? o.anim : 'idle');
  const speed = Math.hypot(Number(o.vx) || 0, Number(o.vz) || 0);
  const hitFlash = Number(o.hitFlash) || Number(o.hurt) || 0;

  // 1) Clip slot selection ('idle' | 'walk' | 'jump' | 'emote')
  let slot = 'idle';
  if (state === 'jump' || state === 'fall' || state === 'dash') {
    slot = 'jump';
  } else if (state === 'run' || speed > 0.15) {
    slot = 'walk';
  } else if (state === 'emote' || state === 'talk' || state === 'attack') {
    slot = 'emote';
  }
  if (CLIP_SLOTS.indexOf(slot) < 0) slot = 'idle';

  // 2) Flipnote expression selection ('neutral' | 'happy' | 'blink' | 'talk' | 'ouch')
  let expression = 'neutral';
  if (state === 'hurt' || hitFlash > 0) {
    expression = 'ouch';
  } else if (state === 'talk') {
    expression = 'talk';
  } else if (state === 'jump' || state === 'dash' || state === 'emote') {
    expression = 'happy';
  } else {
    const blinkCycle = time % 3.6;
    if (blinkCycle >= 3.42 && normalizeExprRange(exprs.blink, totalFrames)) {
      expression = 'blink';
    }
  }
  if (FLIP_EXPRESSIONS.indexOf(expression) < 0) expression = 'neutral';

  // 3) Frame stepping within expression range
  const activeRange =
    normalizeExprRange(exprs[expression], totalFrames) ||
    normalizeExprRange(exprs.neutral, totalFrames) ||
    [0, totalFrames - 1];
  const span = Math.max(1, activeRange[1] - activeRange[0] + 1);
  const step = Math.floor(time * fps) % span;
  const frame = activeRange[0] + step;
  const scaleX = 1 / totalFrames;
  const offsetX = frame * scaleX;
  const fw = clamp(
    Math.round(Number(meta.frameWidth || meta.size) || FORGE_LIMITS.defaultFlipSize),
    1,
    FORGE_LIMITS.maxFlipSize
  );
  const uMin = fw <= 1 ? (frame + 0.5) / totalFrames : (frame + 0.5 / fw) / totalFrames;
  const uSpan = fw <= 1 ? 0 : (1 - 1 / fw) / totalFrames;

  return {
    slot: slot,
    expression: expression,
    frame: frame,
    totalFrames: totalFrames,
    frameWidth: fw,
    offsetX: offsetX,
    scaleX: scaleX,
    uMin: uMin,
    uSpan: uSpan,
  };
}

// ---------------------------------------------------------------------------
// Bone & Skinning Helpers (Strictly <= FORGE_LIMITS.maxBones = 12)
// ---------------------------------------------------------------------------

function extractBonePos(b, idx) {
  if (b && Array.isArray(b.pos) && b.pos.length >= 3) {
    return [Number(b.pos[0]) || 0, Number(b.pos[1]) || 0, Number(b.pos[2]) || 0];
  }
  if (b && Array.isArray(b.head) && b.head.length >= 3) {
    return [Number(b.head[0]) || 0, Number(b.head[1]) || 0, Number(b.head[2]) || 0];
  }
  if (b && (b.x !== undefined || b.y !== undefined || b.z !== undefined)) {
    return [Number(b.x) || 0, Number(b.y) || 0, Number(b.z) || 0];
  }
  return [0, idx * 0.28, 0];
}

function defaultBoneDefs(preset) {
  if (preset === 'blob') {
    return [
      { id: 'root', name: 'root', role: 'root', parent: -1, pos: [0, 0.08, 0], tip: [0, 0.28, 0], radius: 0.35 },
      { id: 'body', name: 'body', role: 'spine', parent: 0, pos: [0, 0.45, 0], tip: [0, 0.72, 0], radius: 0.38 },
      { id: 'head', name: 'head', role: 'head', parent: 1, pos: [0, 0.88, 0], tip: [0, 1.18, 0], radius: 0.4 },
      { id: 'crown', name: 'crown', role: 'crown', parent: 2, pos: [0, 1.24, 0], tip: [0, 1.4, 0], radius: 0.22 },
    ];
  }
  if (preset === 'flier') {
    return [
      { id: 'root', name: 'root', role: 'root', parent: -1, pos: [0, 0.35, 0], tip: [0, 0.55, 0], radius: 0.3 },
      { id: 'torso', name: 'torso', role: 'spine', parent: 0, pos: [0, 0.68, 0], tip: [0, 0.94, 0], radius: 0.32 },
      { id: 'head', name: 'head', role: 'head', parent: 1, pos: [0, 1.08, 0.08], tip: [0, 1.32, 0.14], radius: 0.34 },
      { id: 'wingL', name: 'wingL', role: 'wingL', parent: 1, pos: [-0.42, 0.78, -0.04], tip: [-0.72, 0.86, -0.08], radius: 0.24 },
      { id: 'wingR', name: 'wingR', role: 'wingR', parent: 1, pos: [0.42, 0.78, -0.04], tip: [0.72, 0.86, -0.08], radius: 0.24 },
      { id: 'tail', name: 'tail', role: 'tail', parent: 0, pos: [0, 0.52, -0.38], tip: [0, 0.48, -0.66], radius: 0.2 },
    ];
  }
  if (preset === 'quadruped') {
    return [
      { id: 'root', name: 'root', role: 'root', parent: -1, pos: [0, 0.38, 0], tip: [0, 0.52, 0], radius: 0.32 },
      { id: 'torso', name: 'torso', role: 'spine', parent: 0, pos: [0, 0.56, 0.14], tip: [0, 0.64, 0.32], radius: 0.34 },
      { id: 'head', name: 'head', role: 'head', parent: 1, pos: [0, 0.92, 0.38], tip: [0, 1.18, 0.48], radius: 0.36 },
      { id: 'legFL', name: 'legFL', role: 'legFL', parent: 1, pos: [-0.24, 0.24, 0.26], tip: [-0.24, 0.02, 0.26], radius: 0.18 },
      { id: 'legFR', name: 'legFR', role: 'legFR', parent: 1, pos: [0.24, 0.24, 0.26], tip: [0.24, 0.02, 0.26], radius: 0.18 },
      { id: 'legBL', name: 'legBL', role: 'legBL', parent: 0, pos: [-0.24, 0.24, -0.26], tip: [-0.24, 0.02, -0.26], radius: 0.18 },
      { id: 'legBR', name: 'legBR', role: 'legBR', parent: 0, pos: [0.24, 0.24, -0.26], tip: [0.24, 0.02, -0.26], radius: 0.18 },
      { id: 'tail', name: 'tail', role: 'tail', parent: 0, pos: [0, 0.62, -0.44], tip: [0, 0.72, -0.72], radius: 0.18 },
    ];
  }
  // Default 'biped' / 'custom' compact 6-bone buddy rig
  return [
    { id: 'root', name: 'root', role: 'root', parent: -1, pos: [0, 0.12, 0], tip: [0, 0.36, 0], radius: 0.3 },
    { id: 'torso', name: 'torso', role: 'spine', parent: 0, pos: [0, 0.52, 0], tip: [0, 0.84, 0], radius: 0.34 },
    { id: 'head', name: 'head', role: 'head', parent: 1, pos: [0, 1.02, 0], tip: [0, 1.36, 0], radius: 0.38 },
    { id: 'armL', name: 'armL', role: 'armL', parent: 1, pos: [-0.42, 0.66, 0], tip: [-0.58, 0.46, 0], radius: 0.2 },
    { id: 'armR', name: 'armR', role: 'armR', parent: 1, pos: [0.42, 0.66, 0], tip: [0.58, 0.46, 0], radius: 0.2 },
    { id: 'tail', name: 'tail', role: 'tail', parent: 0, pos: [0, 0.38, -0.32], tip: [0, 0.36, -0.56], radius: 0.18 },
  ];
}

export function normalizeBoneList(rawBones, preset, bounds) {
  let list = Array.isArray(rawBones) && rawBones.length >= FORGE_LIMITS.minBones ? rawBones : null;
  if (!list && _engineDeps.buildRigPreset) {
    try {
      const built = _engineDeps.buildRigPreset(preset || 'biped', bounds || { minY: 0, maxY: 1.4, width: 1.0, depth: 1.0 });
      if (Array.isArray(built) && built.length >= FORGE_LIMITS.minBones) list = built;
      else if (built && Array.isArray(built.bones) && built.bones.length >= FORGE_LIMITS.minBones) list = built.bones;
    } catch (e) { /* fallback below */ }
  }
  if (!list) list = defaultBoneDefs(preset || 'biped');

  const count = clamp(list.length, FORGE_LIMITS.minBones, FORGE_LIMITS.maxBones);
  const idToIdx = {};
  for (let i = 0; i < count; i++) {
    const b = list[i] || {};
    const id = String(b.id || b.name || ('bone_' + i));
    idToIdx[id] = i;
  }

  const out = [];
  for (let i = 0; i < count; i++) {
    const b = list[i] || {};
    const pos = extractBonePos(b, i);
    let parent = -1;
    if (i > 0) {
      if (typeof b.parent === 'number' && Number.isInteger(b.parent)) {
        parent = b.parent >= 0 && b.parent < i ? b.parent : 0;
      } else if (typeof b.parent === 'string' && idToIdx[b.parent] !== undefined && idToIdx[b.parent] < i) {
        parent = idToIdx[b.parent];
      } else {
        parent = 0;
      }
    }
    const id = String(b.id || b.name || ('bone_' + i));
    const name = String(b.name || b.id || ('bone_' + i));
    const role = String(b.role || id || 'other');
    const tip = Array.isArray(b.tip) && b.tip.length >= 3
      ? [Number(b.tip[0]) || 0, Number(b.tip[1]) || 0, Number(b.tip[2]) || 0]
      : [pos[0], pos[1] + 0.15, pos[2]];
    let localPos;
    if (Array.isArray(b.localPos) && b.localPos.length >= 3) {
      localPos = [Number(b.localPos[0]) || 0, Number(b.localPos[1]) || 0, Number(b.localPos[2]) || 0];
    } else if (parent >= 0 && out[parent]) {
      const pPos = out[parent].pos;
      localPos = [pos[0] - pPos[0], pos[1] - pPos[1], pos[2] - pPos[2]];
    } else {
      localPos = [pos[0], pos[1], pos[2]];
    }
    const entry = {
      id: id,
      name: name,
      role: role,
      parent: parent,
      pos: pos,
      localPos: localPos,
      tip: tip,
    };
    if (Number.isFinite(Number(b.radius)) && Number(b.radius) > 0) {
      entry.radius = Number(b.radius);
    }
    if (b.mirrorOf !== undefined && b.mirrorOf !== null) {
      entry.mirrorOf = b.mirrorOf;
    }
    out.push(entry);
  }
  return out;
}

function computeFallbackSkinWeights(positions, boneDefs) {
  const vc = Math.floor(positions.length / 3);
  const skinIndex = new Uint16Array(vc * 4);
  const skinWeight = new Float32Array(vc * 4);
  const nb = boneDefs.length;

  for (let v = 0; v < vc; v++) {
    const px = positions[v * 3];
    const py = positions[v * 3 + 1];
    const pz = positions[v * 3 + 2];

    let i0 = 0, i1 = 0, i2 = 0, i3 = 0;
    let w0 = 0, w1 = 0, w2 = 0, w3 = 0;

    for (let bi = 0; bi < nb; bi++) {
      const bp = boneDefs[bi].pos;
      const dx = px - bp[0];
      const dy = py - bp[1];
      const dz = pz - bp[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      const w = 1 / (d2 + 0.045);
      if (w > w0) {
        w3 = w2; i3 = i2;
        w2 = w1; i2 = i1;
        w1 = w0; i1 = i0;
        w0 = w; i0 = bi;
      } else if (w > w1) {
        w3 = w2; i3 = i2;
        w2 = w1; i2 = i1;
        w1 = w; i1 = bi;
      } else if (w > w2) {
        w3 = w2; i3 = i2;
        w2 = w; i2 = bi;
      } else if (w > w3) {
        w3 = w; i3 = bi;
      }
    }

    const sum = w0 + w1 + w2 + w3;
    const inv = sum > 1e-6 ? 1 / sum : 1;
    const base = v * 4;
    skinIndex[base] = i0;
    skinIndex[base + 1] = i1;
    skinIndex[base + 2] = i2;
    skinIndex[base + 3] = i3;
    skinWeight[base] = sum > 1e-6 ? w0 * inv : 1;
    skinWeight[base + 1] = sum > 1e-6 ? w1 * inv : 0;
    skinWeight[base + 2] = sum > 1e-6 ? w2 * inv : 0;
    skinWeight[base + 3] = sum > 1e-6 ? w3 * inv : 0;
  }

  return { skinIndex: skinIndex, skinWeight: skinWeight };
}

function buildSkeletonHierarchy(boneDefs) {
  const bones = [];
  for (let i = 0; i < boneDefs.length; i++) {
    const def = boneDefs[i];
    const bone = new THREE.Bone();
    bone.name = def.name;
    if (def.parent >= 0 && def.parent < bones.length) {
      const pPos = boneDefs[def.parent].pos;
      bone.position.set(def.pos[0] - pPos[0], def.pos[1] - pPos[1], def.pos[2] - pPos[2]);
      bones[def.parent].add(bone);
    } else {
      bone.position.set(def.pos[0], def.pos[1], def.pos[2]);
    }
    bone.userData.restPos = [bone.position.x, bone.position.y, bone.position.z];
    bones.push(bone);
  }
  const skeleton = new THREE.Skeleton(bones);
  return { rootBone: bones[0], bones: bones, skeleton: skeleton };
}

// ---------------------------------------------------------------------------
// Procedural Fallback Sculpted Clay Buddy Geometry (1.4 tall, minY = 0)
// ---------------------------------------------------------------------------

function buildFallbackClayMeshData(colorHex) {
  const parts = [];
  const baseCol = new THREE.Color(colorHex || '#ff94b8');
  const darkCol = baseCol.clone().multiplyScalar(0.75);
  const earCol = baseCol.clone().lerp(new THREE.Color('#fff1f5'), 0.28);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  function pushPart(geo, col, px, py, pz, sx, sy, sz, rx, ry, rz, isFaceZone) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    p.set(px, py, pz);
    e.set(rx || 0, ry || 0, rz || 0);
    q.setFromEuler(e);
    s.set(sx || 1, sy || 1, sz || 1);
    m4.compose(p, q, s);
    g.applyMatrix4(m4);
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position.array;
    const norm = g.attributes.normal.array;
    const vc = g.attributes.position.count;
    const cols = new Float32Array(vc * 3);
    const uvs = new Float32Array(vc * 2);
    const mask = new Float32Array(vc);
    for (let i = 0; i < vc; i++) {
      cols[i * 3] = col.r;
      cols[i * 3 + 1] = col.g;
      cols[i * 3 + 2] = col.b;
      const vx = pos[i * 3];
      const vy = pos[i * 3 + 1];
      const vz = pos[i * 3 + 2];
      const nz = norm[i * 3 + 2];
      if (isFaceZone && nz > 0.25 && vz > 0.05) {
        uvs[i * 2] = clamp((vx / 0.36) * 0.5 + 0.5, 0, 1);
        uvs[i * 2 + 1] = clamp(((vy - 0.96) / 0.34) * 0.5 + 0.5, 0, 1);
        mask[i] = clamp((nz - 0.25) * 2.2, 0, 1);
      } else {
        uvs[i * 2] = -1;
        uvs[i * 2 + 1] = -1;
        mask[i] = 0;
      }
    }
    parts.push({ pos: pos, norm: norm, col: cols, uvs: uvs, mask: mask, vc: vc, geo: g });
  }

  // Plump chibi torso
  pushPart(new THREE.SphereGeometry(0.36, 12, 10), baseCol, 0, 0.45, 0, 1.05, 1.0, 0.95, 0, 0, 0, false);
  // Sculpted rounded head (front carries Flipnote face UV)
  pushPart(new THREE.SphereGeometry(0.42, 14, 10), baseCol, 0, 0.98, 0.02, 1.06, 0.95, 1.0, 0, 0, 0, true);
  // Soft ears
  pushPart(new THREE.SphereGeometry(0.14, 8, 7), earCol, -0.28, 1.32, -0.02, 0.85, 1.25, 0.75, 0, 0, 0.25, false);
  pushPart(new THREE.SphereGeometry(0.14, 8, 7), earCol, 0.28, 1.32, -0.02, 0.85, 1.25, 0.75, 0, 0, -0.25, false);
  // Little stubby arms
  pushPart(new THREE.SphereGeometry(0.13, 8, 7), earCol, -0.42, 0.58, 0.04, 0.95, 1.15, 0.9, 0, 0, 0.35, false);
  pushPart(new THREE.SphereGeometry(0.13, 8, 7), earCol, 0.42, 0.58, 0.04, 0.95, 1.15, 0.9, 0, 0, -0.35, false);
  // Feet (minY = 0)
  pushPart(new THREE.SphereGeometry(0.14, 8, 7), darkCol, -0.17, 0.11, 0.06, 0.95, 0.78, 1.25, 0, 0, 0, false);
  pushPart(new THREE.SphereGeometry(0.14, 8, 7), darkCol, 0.17, 0.11, 0.06, 0.95, 0.78, 1.25, 0, 0, 0, false);
  // Cute bob tail
  pushPart(new THREE.SphereGeometry(0.12, 8, 6), earCol, 0, 0.36, -0.36, 1, 1, 1, 0, 0, 0, false);

  let totalVerts = 0;
  for (let i = 0; i < parts.length; i++) totalVerts += parts[i].vc;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const uvMask = new Float32Array(totalVerts);
  const indices = totalVerts <= 65535 ? new Uint16Array(totalVerts) : new Uint32Array(totalVerts);

  let pOff = 0;
  let uOff = 0;
  let mOff = 0;
  for (let i = 0; i < parts.length; i++) {
    const pt = parts[i];
    positions.set(pt.pos, pOff);
    normals.set(pt.norm, pOff);
    colors.set(pt.col, pOff);
    uvs.set(pt.uvs, uOff);
    uvMask.set(pt.mask, mOff);
    pOff += pt.vc * 3;
    uOff += pt.vc * 2;
    mOff += pt.vc;
    pt.geo.dispose();
  }
  for (let i = 0; i < totalVerts; i++) indices[i] = i;

  return { positions: positions, normals: normals, colors: colors, uvs: uvs, uvMask: uvMask, indices: indices };
}

function resolveClayMeshData(creature, fallbackColor) {
  const clay = creature && creature.clay ? creature.clay : null;
  const projection = (creature && creature.flipnote && creature.flipnote.projection) || 'face';

  if (clay && _engineDeps.buildClayMeshData) {
    try {
      let field = null;
      if (typeof clay === 'string' && _engineDeps.decodeClayVolume) {
        field = _engineDeps.decodeClayVolume(clay);
      } else if (clay && typeof clay === 'object') {
        if (clay.data && typeof clay.data === 'string' && _engineDeps.decodeClayVolume) {
          field = _engineDeps.decodeClayVolume(clay);
        } else if (clay.encoded && typeof clay.encoded === 'string' && _engineDeps.decodeClayVolume) {
          field = _engineDeps.decodeClayVolume(clay.encoded);
        } else if (clay.preset && _engineDeps.decodeClayVolume) {
          field = _engineDeps.decodeClayVolume(clay);
        } else if (clay.preset && _engineDeps.createClayVolume) {
          field = _engineDeps.createClayVolume(clay.preset, clay.gridSize || FORGE_LIMITS.defaultClayGrid, clay.palette);
          if (Array.isArray(clay.strokes) && _engineDeps.applyClayStroke) {
            for (let i = 0; i < clay.strokes.length; i++) {
              _engineDeps.applyClayStroke(field, clay.strokes[i]);
            }
          }
        } else if (clay.values && clay.size) {
          field = clay;
        }
      }
      if (field) {
        const meshData = _engineDeps.buildClayMeshData(field, projection);
        if (meshData && meshData.positions && meshData.positions.length >= 9) {
          return meshData;
        }
      }
    } catch (e) {
      // Fall back safely to procedural buddy silhouette
    }
  }
  const clayColor = (clay && typeof clay === 'object' && clay.color) || fallbackColor || '#ff94b8';
  return buildFallbackClayMeshData(clayColor);
}

function buildSkinnedClayGeometry(creature, boneDefs, fallbackColor) {
  const meshData = resolveClayMeshData(creature, fallbackColor);
  const positions = meshData.positions;
  const vc = Math.floor(positions.length / 3);
  const normals = meshData.normals && meshData.normals.length === vc * 3 ? meshData.normals : null;
  const colors = meshData.colors && meshData.colors.length === vc * 3 ? meshData.colors : null;
  const rawUv = meshData.uvs || meshData.uv;
  const uvs = rawUv && rawUv.length === vc * 2 ? rawUv : new Float32Array(vc * 2);
  const uvMask = meshData.uvMask && meshData.uvMask.length === vc ? meshData.uvMask : new Float32Array(vc).fill(rawUv ? 1 : 0);

  let skin = null;
  if (_engineDeps.computeSkinWeights) {
    try {
      const res = _engineDeps.computeSkinWeights(positions, boneDefs);
      if (res && res.skinIndex && res.skinWeight && res.skinIndex.length === vc * 4 && res.skinWeight.length === vc * 4) {
        skin = res;
      }
    } catch (e) { /* fallback */ }
  }
  if (!skin) skin = computeFallbackSkinWeights(positions, boneDefs);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) {
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  }
  if (colors) {
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else {
    const c = new THREE.Color(fallbackColor || '#ff94b8');
    const colArr = new Float32Array(vc * 3);
    for (let i = 0; i < vc; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aFlipMask', new THREE.BufferAttribute(uvMask, 1));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skin.skinWeight, 4));
  if (meshData.indices && meshData.indices.length >= 3) {
    let idxArr = meshData.indices;
    if (vc <= 65535 && !(idxArr instanceof Uint16Array)) {
      const u16 = new Uint16Array(idxArr.length);
      for (let i = 0; i < idxArr.length; i++) u16[i] = idxArr[i];
      idxArr = u16;
    } else if (vc > 65535 && !(idxArr instanceof Uint32Array)) {
      const u32 = new Uint32Array(idxArr.length);
      for (let i = 0; i < idxArr.length; i++) u32[i] = idxArr[i];
      idxArr = u32;
    }
    geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  }
  if (!normals) geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.sharedToyGeo = true;
  return geo;
}

function estimateGeometryBytes(geo) {
  let bytes = 0;
  const attrs = geo.attributes || {};
  const keys = Object.keys(attrs);
  for (let i = 0; i < keys.length; i++) {
    const a = attrs[keys[i]];
    if (a && a.array && a.array.byteLength) bytes += a.array.byteLength;
  }
  if (geo.index && geo.index.array && geo.index.array.byteLength) {
    bytes += geo.index.array.byteLength;
  }
  return Math.max(256, bytes);
}

// ---------------------------------------------------------------------------
// WebGL1-Safe Flipnote Alpha-Over Shader Composite (Zero per-frame uploads!)
// ---------------------------------------------------------------------------

function createCreatureMaterial(flipTex, totalFrames, hasFlip, onMaterial, frameWidth) {
  const safeFrames = Math.max(1, totalFrames);
  const fw = clamp(Math.round(Number(frameWidth) || FORGE_LIMITS.defaultFlipSize), 1, FORGE_LIMITS.maxFlipSize);
  const initUMin = fw <= 1 ? 0.5 / safeFrames : (0.5 / fw) / safeFrames;
  const initUSpan = fw <= 1 ? 0 : (1 - 1 / fw) / safeFrames;
  const uFlipRect = { value: new THREE.Vector4(initUMin, initUSpan, hasFlip ? 1 : 0, 1) };
  const uFlipMap = { value: flipTex || getFallbackTexture() };

  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.04,
  });
  mat.userData.uFlipRect = uFlipRect;
  mat.userData.uFlipMap = uFlipMap;
  mat.customProgramCacheKey = function () { return 'sc-creature-flip-v2'; };
  mat.onBeforeCompile = function (shader) {
    shader.uniforms.uFlipMap = uFlipMap;
    shader.uniforms.uFlipRect = uFlipRect;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float aFlipMask;',
          'varying vec2 vFlipUv;',
          'varying float vFlipMask;',
        ].join('\n')
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vFlipUv = uv;',
          'vFlipMask = aFlipMask;',
        ].join('\n')
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'uniform sampler2D uFlipMap;',
          'uniform vec4 uFlipRect;',
          'varying vec2 vFlipUv;',
          'varying float vFlipMask;',
        ].join('\n')
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'if ( uFlipRect.z > 0.5 && vFlipMask > 0.01 && vFlipUv.x >= 0.0 && vFlipUv.x <= 2.0 && vFlipUv.y >= 0.0 && vFlipUv.y <= 1.0 ) {',
          '  float scFlipWx = vFlipUv.x > 1.0 ? fract( vFlipUv.x ) : clamp( vFlipUv.x, 0.0, 1.0 );',
          '  vec2 scFlipCoord = vec2( uFlipRect.x + scFlipWx * uFlipRect.y, clamp( vFlipUv.y, 0.0, 1.0 ) );',
          '  vec4 scFlipCol = texture2D( uFlipMap, scFlipCoord );',
          '  float scFlipA = scFlipCol.a * clamp( vFlipMask, 0.0, 1.0 ) * uFlipRect.w;',
          '  diffuseColor.rgb = mix( diffuseColor.rgb, scFlipCol.rgb, scFlipA );',
          '  diffuseColor.a = 1.0;',
          '}',
        ].join('\n')
      );
  };

  if (typeof onMaterial === 'function') onMaterial(mat, false);
  return mat;
}

// ---------------------------------------------------------------------------
// Procedural Bone Pose Evaluation & Blending
// ---------------------------------------------------------------------------

function evaluateFallbackPose(boneDefs, decodedClip, timeSec, slot) {
  const poses = [];
  if (decodedClip && Array.isArray(decodedClip.frames) && decodedClip.frames.length > 0) {
    const clipFps = clamp(Number(decodedClip.fps) || FORGE_LIMITS.clipFps, 1, 30);
    const fIdx = Math.floor(Math.max(0, timeSec) * clipFps) % decodedClip.frames.length;
    const frame = decodedClip.frames[fIdx];
    if (Array.isArray(frame)) {
      for (let i = 0; i < boneDefs.length; i++) {
        const rot = frame[i];
        if (Array.isArray(rot) && rot.length >= 3) {
          poses.push([Number(rot[0]) || 0, Number(rot[1]) || 0, Number(rot[2]) || 0]);
        } else if (rot && typeof rot === 'object') {
          poses.push([Number(rot.rx) || Number(rot.x) || 0, Number(rot.ry) || Number(rot.y) || 0, Number(rot.rz) || Number(rot.z) || 0]);
        } else {
          poses.push([0, 0, 0]);
        }
      }
      return poses;
    }
  }

  for (let i = 0; i < boneDefs.length; i++) {
    const nm = String(boneDefs[i].name || '').toLowerCase();
    let rx = 0, ry = 0, rz = 0;
    if (slot === 'walk') {
      const s = Math.sin(timeSec * 9.5);
      const c = Math.cos(timeSec * 9.5);
      if (nm.indexOf('arm') >= 0 || nm.indexOf('leg') >= 0 || nm.indexOf('wing') >= 0) {
        const side = nm.indexOf('r') === nm.length - 1 ? -1 : 1;
        rx = s * 0.48 * side;
        rz = c * 0.14 * side;
      } else if (nm.indexOf('head') >= 0) {
        ry = s * 0.12;
        rx = Math.abs(s) * 0.08;
      } else if (nm.indexOf('tail') >= 0) {
        ry = s * 0.35;
      } else if (nm.indexOf('torso') >= 0 || nm.indexOf('body') >= 0) {
        rz = s * 0.08;
      }
    } else if (slot === 'jump') {
      if (nm.indexOf('arm') >= 0 || nm.indexOf('wing') >= 0) {
        const side = nm.indexOf('r') === nm.length - 1 ? -1 : 1;
        rz = 0.72 * side;
      } else if (nm.indexOf('head') >= 0) {
        rx = -0.18;
      } else if (nm.indexOf('torso') >= 0 || nm.indexOf('body') >= 0) {
        rx = 0.12;
      }
    } else if (slot === 'emote') {
      const w = Math.sin(timeSec * 12);
      if (nm.indexOf('arm') >= 0 || nm.indexOf('wing') >= 0) {
        const side = nm.indexOf('r') === nm.length - 1 ? -1 : 1;
        rz = (0.55 + w * 0.32) * side;
      } else if (nm.indexOf('head') >= 0) {
        rz = Math.sin(timeSec * 6) * 0.2;
      } else if (nm.indexOf('tail') >= 0) {
        ry = w * 0.55;
      }
    } else {
      // 'idle' gentle breathing & ear/tail sway
      const b = Math.sin(timeSec * 2.6);
      if (nm.indexOf('head') >= 0) {
        rx = b * 0.05;
        ry = Math.sin(timeSec * 1.1) * 0.08;
      } else if (nm.indexOf('arm') >= 0 || nm.indexOf('wing') >= 0) {
        const side = nm.indexOf('r') === nm.length - 1 ? -1 : 1;
        rz = (0.08 + b * 0.05) * side;
      } else if (nm.indexOf('tail') >= 0) {
        ry = Math.sin(timeSec * 3.8) * 0.22;
      }
    }
    poses.push([rx, ry, rz]);
  }
  return poses;
}

export function shortestAngleDelta(from, to) {
  const d = (Number(to) || 0) - (Number(from) || 0);
  return Math.atan2(Math.sin(d), Math.cos(d));
}

function normalizeClipFrames(rawFrames, fpsVal) {
  if (!Array.isArray(rawFrames) || rawFrames.length === 0) return null;
  const fps = clamp(Math.round(Number(fpsVal) || FORGE_LIMITS.clipFps), 1, 60);
  const fCount = Math.min(rawFrames.length, FORGE_LIMITS.maxClipFrames);
  let bCount = 0;
  if (fCount > 0 && Array.isArray(rawFrames[0])) {
    bCount = Math.min(rawFrames[0].length, FORGE_LIMITS.maxBones);
  }
  if (fCount <= 0 || bCount <= 0) return null;
  const frames = [];
  for (let f = 0; f < fCount; f++) {
    const srcFrame = Array.isArray(rawFrames[f]) ? rawFrames[f] : [];
    const fr = [];
    for (let b = 0; b < bCount; b++) {
      const item = srcFrame[b];
      if (Array.isArray(item)) {
        fr.push([
          Number.isFinite(Number(item[0])) ? Number(item[0]) : 0,
          Number.isFinite(Number(item[1])) ? Number(item[1]) : 0,
          Number.isFinite(Number(item[2])) ? Number(item[2]) : 0,
        ]);
      } else if (item && typeof item === 'object') {
        const rot = Array.isArray(item.rot) ? item.rot : null;
        if (rot) {
          fr.push([
            Number.isFinite(Number(rot[0])) ? Number(rot[0]) : 0,
            Number.isFinite(Number(rot[1])) ? Number(rot[1]) : 0,
            Number.isFinite(Number(rot[2])) ? Number(rot[2]) : 0,
          ]);
        } else {
          fr.push([
            Number.isFinite(Number(item.rx !== undefined ? item.rx : item.x)) ? Number(item.rx !== undefined ? item.rx : item.x) : 0,
            Number.isFinite(Number(item.ry !== undefined ? item.ry : item.y)) ? Number(item.ry !== undefined ? item.ry : item.y) : 0,
            Number.isFinite(Number(item.rz !== undefined ? item.rz : item.z)) ? Number(item.rz !== undefined ? item.rz : item.z) : 0,
          ]);
        }
      } else {
        fr.push([0, 0, 0]);
      }
    }
    frames.push(fr);
  }
  return { v: 1, fps: fps, boneCount: bCount, frameCount: fCount, frames: frames };
}

function decodeClipSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'string' && _engineDeps.decodeClip) {
    try {
      const dec = _engineDeps.decodeClip(raw);
      if (dec && Array.isArray(dec.frames)) {
        return normalizeClipFrames(dec.frames, dec.fps);
      }
    } catch (e) {
      return null;
    }
    return null;
  }
  if (Array.isArray(raw)) {
    return normalizeClipFrames(raw, FORGE_LIMITS.clipFps);
  }
  if (typeof raw === 'object' && Array.isArray(raw.frames)) {
    return normalizeClipFrames(raw.frames, raw.fps);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Intrinsic Image Header Parser (PNG / WebP / GIF / JPEG) for Flipnote Caps & Byte Accounting
// ---------------------------------------------------------------------------

function decodeBase64Slice(b64, maxDecodedBytes) {
  const clean = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  const maxChars = maxDecodedBytes ? Math.min(clean.length, Math.ceil(maxDecodedBytes / 3) * 4) : clean.length;
  const sub = clean.slice(0, maxChars - (maxChars % 4));
  const tail = maxChars < clean.length ? '' : clean.slice(sub.length);
  const padLen = tail ? (4 - (tail.length % 4)) % 4 : 0;
  const input = sub + tail + '==='.slice(0, padLen);
  if (!input) return new Uint8Array(0);
  if (typeof atob === 'function') {
    try {
      const bin = atob(input);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (e) {
      return new Uint8Array(0);
    }
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(input, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return new Uint8Array(0);
}

/**
 * Parses intrinsic image dimensions from PNG IHDR, WebP (VP8/VP8L/VP8X), GIF, or JPEG headers
 * without allocating pixel buffers. Returns { width, height, format } or null.
 */
export function parseImageHeaderDimensions(src) {
  if (typeof src !== 'string') return null;
  const s = src.trim();
  if (!/^data:image\//i.test(s)) return null;
  const comma = s.indexOf(',');
  if (comma < 0) return null;
  const meta = s.slice(0, comma);
  if (!/;base64/i.test(meta)) return null;
  // 64 KiB header window covers PNG/WebP/GIF headers and JPEG EXIF before SOF
  const bytes = decodeBase64Slice(s.slice(comma + 1), 65536);
  if (!bytes || bytes.length < 10) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a &&
    bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52
  ) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return { width: width, height: height, format: 'png' };
  }

  // WebP: RIFF....WEBP + VP8X / VP8L / VP8
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const c0 = bytes[12];
    const c1 = bytes[13];
    const c2 = bytes[14];
    const c3 = bytes[15];
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
      // VP8X
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width: width, height: height, format: 'webp' };
    }
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x4c && bytes[20] === 0x2f) {
      // VP8L
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return { width: width, height: height, format: 'webp' };
    }
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x20) {
      // VP8 lossy keyframe
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
        const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
        return { width: width, height: height, format: 'webp' };
      }
    }
  }

  // GIF87a / GIF89a
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
  ) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    return { width: width, height: height, format: 'gif' };
  }

  // JPEG SOF0/1/2
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < bytes.length) {
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[pos + 5] << 8) | bytes[pos + 6];
        const width = (bytes[pos + 7] << 8) | bytes[pos + 8];
        return { width: width, height: height, format: 'jpeg' };
      }
      const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
      if (segLen < 2) break;
      pos += 2 + segLen;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Complete Full-Content Fingerprinting & Main 3D Attachment (`attachCreatureToGroup`)
// ---------------------------------------------------------------------------

function hashFullString(str) {
  const s = typeof str === 'string' ? str : '';
  const len = s.length;
  if (!len) return '0';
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
  return len + '_' + ((h1 >>> 0).toString(36)) + '_' + ((h2 >>> 0).toString(36));
}

function hashFeedInt(state, v) {
  const n = v | 0;
  state.h1 ^= n & 0xffff;
  state.h1 = Math.imul(state.h1, 0x01000193);
  state.h1 ^= (n >>> 16) & 0xffff;
  state.h1 = Math.imul(state.h1, 0x01000193);
  state.h2 ^= n ^ state.idx;
  state.h2 = Math.imul(state.h2, 0x85ebca6b);
  state.idx += 1;
}

function hashFeedStr(state, str) {
  const s = typeof str === 'string' ? str : '';
  hashFeedInt(state, s.length);
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    state.h1 ^= ch;
    state.h1 = Math.imul(state.h1, 0x01000193);
    state.h2 ^= (ch + (state.idx & 255));
    state.h2 = Math.imul(state.h2, 0x85ebca6b);
    state.idx += 1;
  }
}

function hashAllStrokes(strokes) {
  if (!Array.isArray(strokes) || !strokes.length) return 'st0';
  const st = { h1: 0x811c9dc5, h2: 0x9e3779b9, idx: 0 };
  hashFeedInt(st, strokes.length);
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i] || {};
    const p = Array.isArray(s.pos) ? s.pos : [s.x, s.y, s.z];
    hashFeedStr(st, String(s.tool || s.op || ''));
    hashFeedInt(st, Math.round((Number(p[0]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(p[1]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(p[2]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(s.radius !== undefined ? s.radius : s.size) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(s.strength) || 0) * 1000));
    hashFeedInt(st, s.mirrorX ? 1 : 0);
    hashFeedInt(st, s.mirrorY ? 1 : 0);
    hashFeedInt(st, s.mirrorZ ? 1 : 0);
    hashFeedStr(st, String(s.color || ''));
    hashFeedStr(st, String(s.stamp || s.shape || ''));
    hashFeedStr(st, String(s.axis || ''));
  }
  return 'st' + strokes.length + '_' + ((st.h1 >>> 0).toString(36)) + '_' + ((st.h2 >>> 0).toString(36));
}

function checksumBones(boneDefs) {
  const st = { h1: 0x811c9dc5, h2: 0x9e3779b9, idx: 0 };
  hashFeedInt(st, boneDefs.length);
  for (let i = 0; i < boneDefs.length; i++) {
    const b = boneDefs[i] || {};
    const p = b.pos || [0, 0, 0];
    const lp = b.localPos || [0, 0, 0];
    const t = b.tip || [0, 0, 0];
    hashFeedStr(st, String(b.id || ''));
    hashFeedStr(st, String(b.name || ''));
    hashFeedStr(st, String(b.role || ''));
    hashFeedStr(st, b.mirrorOf !== undefined && b.mirrorOf !== null ? String(b.mirrorOf) : '');
    hashFeedInt(st, b.parent | 0);
    hashFeedInt(st, Math.round((Number(p[0]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(p[1]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(p[2]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(lp[0]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(lp[1]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(lp[2]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(t[0]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(t[1]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(t[2]) || 0) * 1000));
    hashFeedInt(st, Math.round((Number(b.radius) || 0) * 1000));
  }
  return boneDefs.length + '_' + ((st.h1 >>> 0).toString(36)) + '_' + ((st.h2 >>> 0).toString(36));
}

export function computeCreatureGeoKey(asset, obj, boneDefs) {
  const o = obj || { color: '#ff94b8' };
  const creature = asset && asset.creature && typeof asset.creature === 'object' ? asset.creature : null;
  const rigData = creature && creature.rig && typeof creature.rig === 'object' ? creature.rig : {};
  const flipData = creature && creature.flipnote && typeof creature.flipnote === 'object' ? creature.flipnote : null;
  const bones = Array.isArray(boneDefs) ? boneDefs : normalizeBoneList(rigData.bones, rigData.preset || 'biped', null);

  const assetKey = asset && asset.id ? String(asset.id) : ('fallback:' + String(o.color || '#ff94b8'));
  const clay = creature && creature.clay ? creature.clay : null;
  let claySig;
  if (typeof clay === 'string') {
    claySig = 'str:' + hashFullString(clay);
  } else if (clay && typeof clay === 'object') {
    const rawBlob = typeof clay.data === 'string'
      ? clay.data
      : (typeof clay.encoded === 'string' ? clay.encoded : '');
    let valSig = 'v0';
    if (clay.values && typeof clay.values.length === 'number' && clay.values.length > 0) {
      const vst = { h1: 0x811c9dc5, h2: 0x9e3779b9, idx: 0 };
      hashFeedInt(vst, clay.values.length);
      for (let i = 0; i < clay.values.length; i++) {
        hashFeedInt(vst, Math.round((Number(clay.values[i]) || 0) * 1000));
      }
      valSig = 'v' + clay.values.length + '_' + ((vst.h1 >>> 0).toString(36)) + '_' + ((vst.h2 >>> 0).toString(36));
    }
    claySig = [
      String(clay.preset || 'custom'),
      String(clay.color || ''),
      String(clay.gridSize || clay.size || ''),
      Array.isArray(clay.palette) ? hashFullString(clay.palette.join(',')) : '',
      rawBlob ? ('d:' + hashFullString(rawBlob)) : 'd:0',
      valSig,
      hashAllStrokes(clay.strokes),
    ].join('|');
  } else {
    claySig = 'col:' + String(o.color || '#ff94b8');
  }

  const proj = String((flipData && flipData.projection) || 'face');
  const rigPreset = String(rigData.preset || 'biped');
  const boneSum = checksumBones(bones);
  return 'creature:geo:' + assetKey + ':' + claySig + ':p=' + proj + ':r=' + rigPreset + ':b=' + boneSum;
}

export function computeCreatureTexKey(asset, flipData) {
  const assetKey = asset && asset.id ? String(asset.id) : 'anon';
  const src = flipData && typeof flipData.src === 'string' ? flipData.src : '';
  const frames = clamp(Math.round(Number(flipData && flipData.frames) || 1), 1, FORGE_LIMITS.maxFlipFrames);
  const size = clamp(Math.round(Number(flipData && flipData.size) || FORGE_LIMITS.defaultFlipSize), 16, FORGE_LIMITS.maxFlipSize);
  return 'creature:flip:' + assetKey + ':' + frames + 'x' + size + ':' + hashFullString(src);
}

export function attachCreatureToGroup(group, obj, asset, opts) {
  const options = opts || {};
  const onMaterial = options.onMaterial || null;
  const o = obj || { id: 'creature', color: '#ff94b8' };
  const creature = asset && asset.creature && typeof asset.creature === 'object' ? asset.creature : null;
  const rigData = creature && creature.rig && typeof creature.rig === 'object' ? creature.rig : {};
  const flipData = creature && creature.flipnote && typeof creature.flipnote === 'object' ? creature.flipnote : null;

  const boneDefs = normalizeBoneList(rigData.bones, rigData.preset || 'biped', null);
  const geoKey = computeCreatureGeoKey(asset, o, boneDefs);

  // Lease REAL GPU geometry bytes into memoryManager without rebuilding on a cache hit
  const mm = _engineDeps.memoryManager;
  const alreadyCached = Boolean(
    (mm && typeof mm.has === 'function' && mm.has(geoKey)) ||
    (!mm && _localCache.has(geoKey))
  );
  let prebuiltGeo = null;
  let realGeoBytes = undefined;
  if (!alreadyCached) {
    prebuiltGeo = buildSkinnedClayGeometry(creature, boneDefs, o.color || '#ff94b8');
    realGeoBytes = estimateGeometryBytes(prebuiltGeo);
  }
  const geoLease = acquireResource(
    geoKey,
    realGeoBytes,
    function () {
      if (prebuiltGeo) return prebuiltGeo;
      return buildSkinnedClayGeometry(creature, boneDefs, o.color || '#ff94b8');
    },
    function (g) {
      if (g && typeof g.dispose === 'function') g.dispose();
    }
  );
  const geo = geoLease.value;
  if (prebuiltGeo && geo !== prebuiltGeo) {
    prebuiltGeo.dispose();
  }

  // Flipnote texture lease: validate intrinsic header dimensions (<= 128*16 x 128) & charge actual RGBA pixel bytes
  const maxFlipW = FORGE_LIMITS.maxFlipSize * FORGE_LIMITS.maxFlipFrames;
  const maxFlipH = FORGE_LIMITS.maxFlipSize;
  let mat = null;
  let oversizedTex = false;
  let texLease = null;
  let flipTex = null;
  let hasFlip = Boolean(flipData && typeof flipData.src === 'string' && flipData.src.length > 0);
  const flipFrames = clamp(Math.round(Number(flipData && flipData.frames) || 1), 1, FORGE_LIMITS.maxFlipFrames);
  const flipSize = clamp(Math.round(Number(flipData && flipData.size) || FORGE_LIMITS.defaultFlipSize), 16, FORGE_LIMITS.maxFlipSize);
  let actualFrameWidth = flipSize;
  let parsedDims = null;

  if (hasFlip) {
    parsedDims = parseImageHeaderDimensions(flipData.src);
    if (
      parsedDims &&
      (parsedDims.width <= 0 || parsedDims.height <= 0 || parsedDims.width > maxFlipW || parsedDims.height > maxFlipH)
    ) {
      hasFlip = false;
    }
  }

  const flipMeta = {
    frames: flipFrames,
    fps: (flipData && flipData.fps) || 8,
    size: flipSize,
    frameWidth: actualFrameWidth,
  };

  if (hasFlip) {
    if (parsedDims && parsedDims.width >= flipFrames) {
      actualFrameWidth = Math.max(1, Math.round(parsedDims.width / flipFrames));
      flipMeta.frameWidth = actualFrameWidth;
    }
    const texKey = computeCreatureTexKey(asset, flipData);
    const texAlreadyCached = Boolean(
      (mm && typeof mm.has === 'function' && mm.has(texKey)) ||
      (!mm && _localCache.has(texKey))
    );
    const actualPixelBytes = parsedDims
      ? (parsedDims.width * parsedDims.height * 4)
      : Math.min(maxFlipW * maxFlipH * 4, flipFrames * flipSize * flipSize * 4);
    const leaseTexBytes = texAlreadyCached ? undefined : actualPixelBytes;

    texLease = acquireResource(
      texKey,
      leaseTexBytes,
      function () {
        let tex;
        if (typeof Image !== 'undefined' && typeof THREE.TextureLoader === 'function') {
          tex = new THREE.TextureLoader().load(flipData.src, function (loadedTex) {
            const img = loadedTex && loadedTex.image;
            const iw = (img && (img.naturalWidth || img.width)) || 0;
            const ih = (img && (img.naturalHeight || img.height)) || 0;
            if (iw > maxFlipW || ih > maxFlipH) {
              oversizedTex = true;
              loadedTex.image = { data: new Uint8Array(4), width: 1, height: 1 };
              loadedTex.needsUpdate = true;
              if (mat && mat.userData && mat.userData.uFlipRect) {
                mat.userData.uFlipRect.value.z = 0;
              }
            } else if (iw >= flipFrames) {
              flipMeta.frameWidth = Math.max(1, Math.round(iw / flipFrames));
            }
          });
        } else {
          tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
          tex.needsUpdate = true;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;
        tex.userData.cachedModelTexture = true;
        return tex;
      },
      function (t) {
        if (t && typeof t.dispose === 'function') t.dispose();
      }
    );
    flipTex = texLease.value;
    if (flipTex && flipTex.image) {
      const cachedW = flipTex.image.naturalWidth || flipTex.image.width || 0;
      const cachedH = flipTex.image.naturalHeight || flipTex.image.height || 0;
      if (cachedW > maxFlipW || cachedH > maxFlipH) {
        oversizedTex = true;
      } else if (cachedW >= flipFrames) {
        flipMeta.frameWidth = Math.max(1, Math.round(cachedW / flipFrames));
      }
    }
  }

  mat = createCreatureMaterial(flipTex, flipFrames, hasFlip && !oversizedTex, onMaterial, flipMeta.frameWidth);
  if (oversizedTex && mat && mat.userData && mat.userData.uFlipRect) {
    mat.userData.uFlipRect.value.z = 0;
  }
  const skinned = new THREE.SkinnedMesh(geo, mat);
  skinned.castShadow = true;
  skinned.receiveShadow = true;

  const skelPack = buildSkeletonHierarchy(boneDefs);
  skinned.add(skelPack.rootBone);
  skinned.bind(skelPack.skeleton);
  group.add(skinned);

  // Pre-decode & normalize recorded clips ONCE at attachment time and cache on ctrl
  const rawClips = creature && creature.clips && typeof creature.clips === 'object' ? creature.clips : {};
  const decodedClips = {
    idle: decodeClipSafe(rawClips.idle),
    walk: decodeClipSafe(rawClips.walk),
    jump: decodeClipSafe(rawClips.jump),
    emote: decodeClipSafe(rawClips.emote),
  };

  const flipExpressions = (flipData && flipData.expressions) || {};

  let disposed = false;
  const ctrl = {
    mesh: skinned,
    skeleton: skelPack.skeleton,
    bones: skelPack.bones,
    boneDefs: boneDefs,
    decodedClips: decodedClips,
    uFlipRect: mat.userData.uFlipRect,
    lastAnim: null,
    update: function (dt, t, runtimeObj) {
      if (disposed) return;
      const stepDt = Math.min(0.05, Math.max(0.001, Number(dt) || 0.016));
      const timeSec = Number.isFinite(t) ? t : 0;
      const targetObj = runtimeObj || o;
      const anim = resolveCreatureAnim(targetObj, flipExpressions, timeSec, flipMeta);
      ctrl.lastAnim = anim;

      // Update Flipnote UV strip between active frame's first and last texel centers (zero bleed!)
      mat.userData.uFlipRect.value.x = anim.uMin;
      mat.userData.uFlipRect.value.y = anim.uSpan;

      // Evaluate & smoothly blend bone Euler rotations using cached normalized clips (zero per-frame decode)
      let poses = null;
      const activeClip = ctrl.decodedClips[anim.slot] || null;
      if (_engineDeps.evaluateRigPose) {
        try {
          poses = _engineDeps.evaluateRigPose(boneDefs, activeClip, timeSec, anim.slot);
        } catch (e) { poses = null; }
      }
      if (!Array.isArray(poses) || poses.length < skelPack.bones.length) {
        poses = evaluateFallbackPose(boneDefs, activeClip, timeSec, anim.slot);
      }

      const blend = 1 - Math.exp(-12 * stepDt);
      for (let i = 0; i < skelPack.bones.length; i++) {
        const bone = skelPack.bones[i];
        const pose = poses[i];
        let tx = 0, ty = 0, tz = 0;
        let ox = 0, oy = 0, oz = 0;
        if (Array.isArray(pose)) {
          tx = Number(pose[0]) || 0;
          ty = Number(pose[1]) || 0;
          tz = Number(pose[2]) || 0;
        } else if (pose && typeof pose === 'object') {
          if (Array.isArray(pose.rot)) {
            tx = Number(pose.rot[0]) || 0;
            ty = Number(pose.rot[1]) || 0;
            tz = Number(pose.rot[2]) || 0;
          } else {
            tx = Number(pose.rx) || Number(pose.x) || 0;
            ty = Number(pose.ry) || Number(pose.y) || 0;
            tz = Number(pose.rz) || Number(pose.z) || 0;
          }
          if (Array.isArray(pose.posOffset)) {
            ox = Number(pose.posOffset[0]) || 0;
            oy = Number(pose.posOffset[1]) || 0;
            oz = Number(pose.posOffset[2]) || 0;
          }
        }
        bone.rotation.x += shortestAngleDelta(bone.rotation.x, tx) * blend;
        bone.rotation.y += shortestAngleDelta(bone.rotation.y, ty) * blend;
        bone.rotation.z += shortestAngleDelta(bone.rotation.z, tz) * blend;
        const rp = bone.userData.restPos;
        if (rp) {
          bone.position.x += (rp[0] + ox - bone.position.x) * blend;
          bone.position.y += (rp[1] + oy - bone.position.y) * blend;
          bone.position.z += (rp[2] + oz - bone.position.z) * blend;
        }
      }
    },
    dispose: function () {
      if (disposed) return;
      disposed = true;
      if (geoLease) geoLease.release();
      if (texLease) texLease.release();
      if (skelPack.skeleton && typeof skelPack.skeleton.dispose === 'function') {
        skelPack.skeleton.dispose();
      }
    },
  };

  group.userData.creatureCtrl = ctrl;
  group.userData.creatureAssetId = asset && asset.id ? asset.id : '';
  group.userData.creatureGeoKey = geoKey;
  group.traverse(function (node) {
    node.userData.objectId = o.id;
  });

  // Prime frame 0 pose & expression
  ctrl.update(0.016, 0, o);
  return ctrl;
}

// ---------------------------------------------------------------------------
// Canvas2D Fallback Renderer (`drawCreature2d`)
// ---------------------------------------------------------------------------

function getCached2dImage(src) {
  if (!src || typeof Image === 'undefined') return null;
  let im = _image2dCache.get(src);
  if (!im) {
    if (_image2dCache.size >= 48) _image2dCache.delete(_image2dCache.keys().next().value);
    im = new Image();
    im.src = src;
    _image2dCache.set(src, im);
  }
  return im;
}

export function drawCreature2d(ctx, obj, asset, t, x, y, size) {
  if (!ctx) return;
  const o = obj || {};
  const creature = asset && asset.creature && typeof asset.creature === 'object' ? asset.creature : null;
  const flip = creature && creature.flipnote && typeof creature.flipnote === 'object' ? creature.flipnote : null;
  const anim = resolveCreatureAnim(o, flip ? flip.expressions : null, t || 0, flip || { frames: 1, fps: 8 });
  const r = Math.max(8, (Number(size) || 40) * 0.5);
  const time = Number.isFinite(t) ? t : 0;

  let sx = 1;
  let sy = 1;
  let bob = 0;
  let tilt = 0;
  if (anim.slot === 'walk') {
    bob = -Math.abs(Math.sin(time * 9.5)) * r * 0.16;
    sy = 1 + Math.abs(Math.sin(time * 9.5)) * 0.08;
    sx = 1 / Math.sqrt(sy);
    tilt = Math.sin(time * 9.5) * 0.08;
  } else if (anim.slot === 'jump') {
    sy = 1.14;
    sx = 0.88;
  } else if (anim.slot === 'emote') {
    bob = -Math.abs(Math.sin(time * 7)) * r * 0.12;
  } else if (o.animState === 'hurt') {
    tilt = -0.14;
  } else {
    sy = 1 + Math.sin(time * 2.6) * 0.04;
    sx = 1 - Math.sin(time * 2.6) * 0.02;
  }

  ctx.save();
  // Grounded contact shadow (stays anchored at ground y while body bounces)
  ctx.save();
  ctx.translate(x || 0, y || 0);
  ctx.fillStyle = 'rgba(12,20,34,0.28)';
  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(0, r * 0.72, r * 0.62, r * 0.2, 0, 0, Math.PI * 2);
  } else {
    ctx.arc(0, r * 0.72, r * 0.45, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();

  ctx.translate(x || 0, (y || 0) + bob);
  const dirSign = o.facing && o.facing < 0 ? -1 : 1;
  ctx.scale(dirSign * sx, sy);
  if (tilt !== 0 && typeof ctx.rotate === 'function') ctx.rotate(tilt);

  const flipImg = flip && flip.src ? getCached2dImage(flip.src) : null;
  const flipReady = Boolean(flipImg && flipImg.complete && flipImg.naturalWidth > 0);
  const thumbImg = asset && asset.thumb ? getCached2dImage(asset.thumb) : null;
  const thumbReady = Boolean(thumbImg && thumbImg.complete && thumbImg.naturalWidth > 0);

  if (thumbReady) {
    ctx.drawImage(thumbImg, -r, -r, r * 2, r * 2);
    ctx.restore();
    return;
  }

  // Sculpted cute buddy silhouette
  const bodyColor = (creature && creature.clay && creature.clay.color) || o.color || '#ff94b8';
  ctx.fillStyle = bodyColor;

  // Ears
  ctx.beginPath();
  ctx.arc(-r * 0.44, -r * 0.56, r * 0.24, 0, Math.PI * 2);
  ctx.arc(r * 0.44, -r * 0.56, r * 0.24, 0, Math.PI * 2);
  ctx.fill();

  // Body + Head
  ctx.beginPath();
  ctx.arc(0, r * 0.14, r * 0.62, 0, Math.PI * 2);
  ctx.arc(0, -r * 0.22, r * 0.56, 0, Math.PI * 2);
  ctx.fill();

  if (flipReady) {
    const fw = flipImg.naturalWidth / anim.totalFrames;
    const fh = flipImg.naturalHeight;
    ctx.drawImage(flipImg, anim.frame * fw, 0, fw, fh, -r * 0.46, -r * 0.62, r * 0.92, r * 0.78);
  } else {
    // Expressive procedural face matching active expression
    ctx.strokeStyle = '#1b2438';
    ctx.fillStyle = '#1b2438';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    const ey = -r * 0.26;
    const ex = r * 0.2;
    if (anim.expression === 'blink') {
      ctx.beginPath();
      ctx.moveTo(-ex - r * 0.08, ey); ctx.lineTo(-ex + r * 0.08, ey);
      ctx.moveTo(ex - r * 0.08, ey); ctx.lineTo(ex + r * 0.08, ey);
      ctx.stroke();
    } else if (anim.expression === 'happy') {
      ctx.beginPath();
      ctx.arc(-ex, ey + r * 0.04, r * 0.09, Math.PI, 0, false);
      ctx.arc(ex, ey + r * 0.04, r * 0.09, Math.PI, 0, false);
      ctx.stroke();
    } else if (anim.expression === 'ouch') {
      ctx.beginPath();
      ctx.moveTo(-ex - r * 0.07, ey - r * 0.06); ctx.lineTo(-ex + r * 0.07, ey + r * 0.06);
      ctx.moveTo(-ex + r * 0.07, ey - r * 0.06); ctx.lineTo(-ex - r * 0.07, ey + r * 0.06);
      ctx.moveTo(ex - r * 0.07, ey - r * 0.06); ctx.lineTo(ex + r * 0.07, ey + r * 0.06);
      ctx.moveTo(ex + r * 0.07, ey - r * 0.06); ctx.lineTo(ex - r * 0.07, ey + r * 0.06);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(-ex, ey, r * 0.08, 0, Math.PI * 2);
      ctx.arc(ex, ey, r * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mouth
    if (anim.expression === 'talk') {
      ctx.beginPath();
      ctx.arc(0, -r * 0.06, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, -r * 0.08, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI, false);
      ctx.stroke();
    }
  }

  ctx.restore();
}
