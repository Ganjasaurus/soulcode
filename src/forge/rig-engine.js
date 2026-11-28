// Procedural Rigging, Skin Weights, Pose Evaluation & Compact Clip Codec for SoulCode Creature Forge.
// Chrome 61 / ES2017 safe, Node-safe, zero Three.js dependency so it runs headless in Node & Workers.

import { base64UrlEncode, base64UrlDecode } from '../codec.js';
import { FORGE_LIMITS, RIG_PRESETS, CLIP_SLOTS } from '../contracts.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeBounds(rawBounds) {
  if (rawBounds && Array.isArray(rawBounds.min) && Array.isArray(rawBounds.max)) {
    const min = [
      Number(rawBounds.min[0]) || 0,
      Number(rawBounds.min[1]) || 0,
      Number(rawBounds.min[2]) || 0,
    ];
    const max = [
      Number(rawBounds.max[0]) || 0,
      Number(rawBounds.max[1]) || 0,
      Number(rawBounds.max[2]) || 0,
    ];
    const sx = Math.max(max[0] - min[0], 0.2);
    const sy = Math.max(max[1] - min[1], 0.2);
    const sz = Math.max(max[2] - min[2], 0.2);
    return {
      min: min,
      max: max,
      size: [sx, sy, sz],
      center: [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5],
    };
  }
  return {
    min: [-0.5, 0, -0.5],
    max: [0.5, 1.4, 0.5],
    size: [1.0, 1.4, 1.0],
    center: [0, 0.7, 0],
  };
}

function finalizeBones(rawList, radiusBase) {
  const capped = rawList.slice(0, FORGE_LIMITS.maxBones);
  const out = [];
  for (let i = 0; i < capped.length; i++) {
    const b = capped[i];
    const parent = i === 0 ? -1 : clamp(Math.floor(Number(b.parent)), 0, i - 1);
    const pos = [
      Number.isFinite(Number(b.pos[0])) ? Number(b.pos[0]) : 0,
      Number.isFinite(Number(b.pos[1])) ? Number(b.pos[1]) : 0,
      Number.isFinite(Number(b.pos[2])) ? Number(b.pos[2]) : 0,
    ];
    const tip = Array.isArray(b.tip) && b.tip.length === 3
      ? [
        Number.isFinite(Number(b.tip[0])) ? Number(b.tip[0]) : pos[0],
        Number.isFinite(Number(b.tip[1])) ? Number(b.tip[1]) : pos[1] + 0.15,
        Number.isFinite(Number(b.tip[2])) ? Number(b.tip[2]) : pos[2],
      ]
      : [pos[0], pos[1] + 0.15, pos[2]];
    const localPos = parent >= 0
      ? [
        pos[0] - out[parent].pos[0],
        pos[1] - out[parent].pos[1],
        pos[2] - out[parent].pos[2],
      ]
      : [pos[0], pos[1], pos[2]];
    out.push({
      id: String(b.id || ('bone_' + i)).slice(0, 24),
      name: String(b.name || b.id || ('bone_' + i)).slice(0, 24),
      role: String(b.role || b.id || 'other').slice(0, 24),
      parent: parent,
      pos: pos,
      localPos: localPos,
      tip: tip,
      radius: Number.isFinite(Number(b.radius)) && Number(b.radius) > 0.02
        ? Number(b.radius)
        : Math.max(0.12, radiusBase),
    });
  }
  return out;
}

export function buildRigPreset(presetId, rawBounds, customBones) {
  const preset = RIG_PRESETS.indexOf(presetId) >= 0 ? presetId : 'biped';
  const b = normalizeBounds(rawBounds);
  const cx = b.center[0];
  const cz = b.center[2];
  const y0 = b.min[1];
  const sx = b.size[0];
  const sy = b.size[1];
  const sz = b.size[2];
  const rBase = Math.max(0.14, Math.min(sx, sy, sz) * 0.28);

  if (preset === 'custom' && Array.isArray(customBones) && customBones.length >= FORGE_LIMITS.minBones) {
    const clean = [];
    for (let i = 0; i < customBones.length && i < FORGE_LIMITS.maxBones; i++) {
      const cb = customBones[i];
      if (!cb || !Array.isArray(cb.pos)) continue;
      clean.push({
        id: cb.id || ('bone_' + i),
        name: cb.name || cb.id || ('bone_' + i),
        role: cb.role || cb.id || 'other',
        parent: i === 0 ? -1 : (Number.isFinite(Number(cb.parent)) ? Number(cb.parent) : i - 1),
        pos: cb.pos,
        tip: cb.tip || [cb.pos[0], cb.pos[1] + sy * 0.18, cb.pos[2]],
        radius: cb.radius || rBase,
      });
    }
    if (clean.length >= FORGE_LIMITS.minBones) {
      return finalizeBones(clean, rBase);
    }
  }

  if (preset === 'biped') {
    // 10 bones: root, spine, head, armL, handL, armR, handR, legL, legR, tail
    return finalizeBones([
      { id: 'root', role: 'root', parent: -1, pos: [cx, y0 + sy * 0.34, cz], tip: [cx, y0 + sy * 0.48, cz], radius: rBase * 1.1 },
      { id: 'spine', role: 'spine', parent: 0, pos: [cx, y0 + sy * 0.48, cz], tip: [cx, y0 + sy * 0.64, cz], radius: rBase * 1.05 },
      { id: 'head', role: 'head', parent: 1, pos: [cx, y0 + sy * 0.66, cz], tip: [cx, y0 + sy * 0.96, cz], radius: rBase * 1.25 },
      { id: 'armL', role: 'armL', parent: 1, pos: [cx - sx * 0.28, y0 + sy * 0.56, cz], tip: [cx - sx * 0.44, y0 + sy * 0.42, cz], radius: rBase * 0.75 },
      { id: 'handL', role: 'handL', parent: 3, pos: [cx - sx * 0.44, y0 + sy * 0.42, cz], tip: [cx - sx * 0.54, y0 + sy * 0.32, cz], radius: rBase * 0.65 },
      { id: 'armR', role: 'armR', parent: 1, pos: [cx + sx * 0.28, y0 + sy * 0.56, cz], tip: [cx + sx * 0.44, y0 + sy * 0.42, cz], radius: rBase * 0.75 },
      { id: 'handR', role: 'handR', parent: 5, pos: [cx + sx * 0.44, y0 + sy * 0.42, cz], tip: [cx + sx * 0.54, y0 + sy * 0.32, cz], radius: rBase * 0.65 },
      { id: 'legL', role: 'legL', parent: 0, pos: [cx - sx * 0.16, y0 + sy * 0.28, cz], tip: [cx - sx * 0.18, y0 + sy * 0.04, cz], radius: rBase * 0.8 },
      { id: 'legR', role: 'legR', parent: 0, pos: [cx + sx * 0.16, y0 + sy * 0.28, cz], tip: [cx + sx * 0.18, y0 + sy * 0.04, cz], radius: rBase * 0.8 },
      { id: 'tail', role: 'tail', parent: 0, pos: [cx, y0 + sy * 0.30, cz - sz * 0.26], tip: [cx, y0 + sy * 0.42, cz - sz * 0.48], radius: rBase * 0.65 },
    ], rBase);
  }

  if (preset === 'quadruped') {
    // 10 bones: root, chest, head, earL, earR, legFL, legFR, legBL, legBR, tail
    return finalizeBones([
      { id: 'root', role: 'root', parent: -1, pos: [cx, y0 + sy * 0.45, cz - sz * 0.10], tip: [cx, y0 + sy * 0.48, cz + sz * 0.12], radius: rBase * 1.15 },
      { id: 'chest', role: 'spine', parent: 0, pos: [cx, y0 + sy * 0.50, cz + sz * 0.16], tip: [cx, y0 + sy * 0.64, cz + sz * 0.30], radius: rBase * 1.0 },
      { id: 'head', role: 'head', parent: 1, pos: [cx, y0 + sy * 0.68, cz + sz * 0.30], tip: [cx, y0 + sy * 0.80, cz + sz * 0.50], radius: rBase * 1.1 },
      { id: 'earL', role: 'earL', parent: 2, pos: [cx - sx * 0.22, y0 + sy * 0.84, cz + sz * 0.26], tip: [cx - sx * 0.32, y0 + sy * 0.98, cz + sz * 0.24], radius: rBase * 0.55 },
      { id: 'earR', role: 'earR', parent: 2, pos: [cx + sx * 0.22, y0 + sy * 0.84, cz + sz * 0.26], tip: [cx + sx * 0.32, y0 + sy * 0.98, cz + sz * 0.24], radius: rBase * 0.55 },
      { id: 'legFL', role: 'legL', parent: 1, pos: [cx - sx * 0.22, y0 + sy * 0.36, cz + sz * 0.22], tip: [cx - sx * 0.22, y0 + sy * 0.04, cz + sz * 0.24], radius: rBase * 0.72 },
      { id: 'legFR', role: 'legR', parent: 1, pos: [cx + sx * 0.22, y0 + sy * 0.36, cz + sz * 0.22], tip: [cx + sx * 0.22, y0 + sy * 0.04, cz + sz * 0.24], radius: rBase * 0.72 },
      { id: 'legBL', role: 'legR', parent: 0, pos: [cx - sx * 0.22, y0 + sy * 0.36, cz - sz * 0.24], tip: [cx - sx * 0.22, y0 + sy * 0.04, cz - sz * 0.26], radius: rBase * 0.72 },
      { id: 'legBR', role: 'legL', parent: 0, pos: [cx + sx * 0.22, y0 + sy * 0.36, cz - sz * 0.24], tip: [cx + sx * 0.22, y0 + sy * 0.04, cz - sz * 0.26], radius: rBase * 0.72 },
      { id: 'tail', role: 'tail', parent: 0, pos: [cx, y0 + sy * 0.52, cz - sz * 0.36], tip: [cx, y0 + sy * 0.76, cz - sz * 0.52], radius: rBase * 0.6 },
    ], rBase);
  }

  if (preset === 'blob') {
    // 4 bones: root, belly, crown, wiggle
    return finalizeBones([
      { id: 'root', role: 'root', parent: -1, pos: [cx, y0 + sy * 0.14, cz], tip: [cx, y0 + sy * 0.38, cz], radius: rBase * 1.4 },
      { id: 'belly', role: 'spine', parent: 0, pos: [cx, y0 + sy * 0.42, cz], tip: [cx, y0 + sy * 0.68, cz], radius: rBase * 1.3 },
      { id: 'crown', role: 'head', parent: 1, pos: [cx, y0 + sy * 0.70, cz], tip: [cx, y0 + sy * 0.90, cz], radius: rBase * 1.1 },
      { id: 'wiggle', role: 'tail', parent: 2, pos: [cx, y0 + sy * 0.90, cz], tip: [cx, y0 + sy * 1.0, cz], radius: rBase * 0.75 },
    ], rBase);
  }

  if (preset === 'flier') {
    // 7 bones: root, head, wingL1, wingL2, wingR1, wingR2, tail
    return finalizeBones([
      { id: 'root', role: 'root', parent: -1, pos: [cx, y0 + sy * 0.48, cz], tip: [cx, y0 + sy * 0.62, cz], radius: rBase * 1.15 },
      { id: 'head', role: 'head', parent: 0, pos: [cx, y0 + sy * 0.68, cz + sz * 0.14], tip: [cx, y0 + sy * 0.94, cz + sz * 0.22], radius: rBase * 1.05 },
      { id: 'wingL1', role: 'wingL', parent: 0, pos: [cx - sx * 0.22, y0 + sy * 0.56, cz], tip: [cx - sx * 0.48, y0 + sy * 0.64, cz - sz * 0.05], radius: rBase * 0.8 },
      { id: 'wingL2', role: 'wingL', parent: 2, pos: [cx - sx * 0.48, y0 + sy * 0.64, cz - sz * 0.05], tip: [cx - sx * 0.72, y0 + sy * 0.72, cz - sz * 0.10], radius: rBase * 0.7 },
      { id: 'wingR1', role: 'wingR', parent: 0, pos: [cx + sx * 0.22, y0 + sy * 0.56, cz], tip: [cx + sx * 0.48, y0 + sy * 0.64, cz - sz * 0.05], radius: rBase * 0.8 },
      { id: 'wingR2', role: 'wingR', parent: 4, pos: [cx + sx * 0.48, y0 + sy * 0.64, cz - sz * 0.05], tip: [cx + sx * 0.72, y0 + sy * 0.72, cz - sz * 0.10], radius: rBase * 0.7 },
      { id: 'tail', role: 'tail', parent: 0, pos: [cx, y0 + sy * 0.40, cz - sz * 0.22], tip: [cx, y0 + sy * 0.34, cz - sz * 0.50], radius: rBase * 0.7 },
    ], rBase);
  }

  // Default 'custom' fallback: 4-bone spine chain
  return finalizeBones([
    { id: 'root', role: 'root', parent: -1, pos: [cx, y0 + sy * 0.18, cz], tip: [cx, y0 + sy * 0.42, cz], radius: rBase * 1.2 },
    { id: 'spine', role: 'spine', parent: 0, pos: [cx, y0 + sy * 0.44, cz], tip: [cx, y0 + sy * 0.68, cz], radius: rBase * 1.1 },
    { id: 'head', role: 'head', parent: 1, pos: [cx, y0 + sy * 0.70, cz], tip: [cx, y0 + sy * 0.94, cz], radius: rBase * 1.1 },
    { id: 'tip', role: 'tail', parent: 2, pos: [cx, y0 + sy * 0.94, cz], tip: [cx, y0 + sy * 1.0, cz], radius: rBase * 0.7 },
  ], rBase);
}

// ---------- Smooth Distance-to-Segment Skin Weighting ----------

function distToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const len2 = bax * bax + bay * bay + baz * baz;
  if (len2 < 1e-8) return Math.hypot(px - ax, py - ay, pz - az);
  const t = clamp(((px - ax) * bax + (py - ay) * bay + (pz - az) * baz) / len2, 0, 1);
  return Math.hypot(px - (ax + bax * t), py - (ay + bay * t), pz - (az + baz * t));
}

export function computeSkinWeights(positions, bones) {
  const vc = positions ? Math.floor(positions.length / 3) : 0;
  const skinIndex = new Uint16Array(vc * 4);
  const skinWeight = new Float32Array(vc * 4);
  const boneCount = Array.isArray(bones) ? Math.min(bones.length, FORGE_LIMITS.maxBones) : 0;

  if (vc === 0) return { skinIndex: skinIndex, skinWeight: skinWeight };
  if (boneCount === 0) {
    for (let i = 0; i < vc; i++) skinWeight[i * 4] = 1;
    return { skinIndex: skinIndex, skinWeight: skinWeight };
  }

  // Pre-unpack bone segments for fast inner loop.
  const bAx = new Float32Array(boneCount);
  const bAy = new Float32Array(boneCount);
  const bAz = new Float32Array(boneCount);
  const bBx = new Float32Array(boneCount);
  const bBy = new Float32Array(boneCount);
  const bBz = new Float32Array(boneCount);
  const bRad = new Float32Array(boneCount);
  const bSide = new Int8Array(boneCount); // -1 left, 0 center, +1 right

  for (let b = 0; b < boneCount; b++) {
    const bone = bones[b];
    const p = bone.pos || [0, 0, 0];
    const t = bone.tip || [p[0], p[1] + 0.15, p[2]];
    bAx[b] = p[0]; bAy[b] = p[1]; bAz[b] = p[2];
    bBx[b] = t[0]; bBy[b] = t[1]; bBz[b] = t[2];
    bRad[b] = Math.max(0.08, Number(bone.radius) || 0.25);
    const midX = (p[0] + t[0]) * 0.5;
    bSide[b] = midX < -0.08 ? -1 : midX > 0.08 ? 1 : 0;
  }

  const topIdx = new Int32Array(4);
  const topW = new Float32Array(4);

  for (let i = 0; i < vc; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];

    topIdx[0] = 0; topIdx[1] = 0; topIdx[2] = 0; topIdx[3] = 0;
    topW[0] = -1; topW[1] = -1; topW[2] = -1; topW[3] = -1;

    for (let b = 0; b < boneCount; b++) {
      let d = distToSegment(px, py, pz, bAx[b], bAy[b], bAz[b], bBx[b], bBy[b], bBz[b]);
      // Discourage cross-midline limb bleed (e.g. left arm pulling right arm vertices).
      if (bSide[b] !== 0 && ((bSide[b] < 0 && px > 0.06) || (bSide[b] > 0 && px < -0.06))) {
        d += 0.35;
      }
      const normD = Math.max(d / bRad[b], 0.04);
      const w = 1 / (normD * normD * normD);

      if (w > topW[3]) {
        let slot = 3;
        while (slot > 0 && w > topW[slot - 1]) {
          topW[slot] = topW[slot - 1];
          topIdx[slot] = topIdx[slot - 1];
          slot--;
        }
        topW[slot] = w;
        topIdx[slot] = b;
      }
    }

    const maxW = topW[0];
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      if (topW[k] <= 0 || topW[k] < maxW * 0.02 || !Number.isFinite(topW[k])) {
        topW[k] = 0;
        topIdx[k] = 0;
      } else {
        sum += topW[k];
      }
    }

    const base = i * 4;
    if (sum <= 0 || !Number.isFinite(sum)) {
      skinIndex[base] = 0;
      skinWeight[base] = 1;
      skinWeight[base + 1] = 0;
      skinWeight[base + 2] = 0;
      skinWeight[base + 3] = 0;
    } else {
      const invSum = 1 / sum;
      const w1 = topW[1] * invSum;
      const w2 = topW[2] * invSum;
      const w3 = topW[3] * invSum;
      const w0 = Math.max(0, 1 - (w1 + w2 + w3));
      skinIndex[base] = topIdx[0];
      skinIndex[base + 1] = topIdx[1];
      skinIndex[base + 2] = topIdx[2];
      skinIndex[base + 3] = topIdx[3];
      skinWeight[base] = w0;
      skinWeight[base + 1] = w1;
      skinWeight[base + 2] = w2;
      skinWeight[base + 3] = w3;
    }
  }

  return { skinIndex: skinIndex, skinWeight: skinWeight };
}

// ---------- Compact Int8 Euler Clip Codec ----------

export function encodeClip(input, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  let frames = [];
  let fps = clamp(Math.round(Number(options.fps) || FORGE_LIMITS.clipFps), 1, 60);

  if (Array.isArray(input)) {
    frames = input;
  } else if (input && typeof input === 'object' && Array.isArray(input.frames)) {
    frames = input.frames;
    if (Number.isFinite(Number(input.fps))) {
      fps = clamp(Math.round(Number(input.fps)), 1, 60);
    }
  }

  const frameCount = Math.min(frames.length, FORGE_LIMITS.maxClipFrames);
  let boneCount = 0;
  if (frameCount > 0 && Array.isArray(frames[0])) {
    boneCount = Math.min(frames[0].length, FORGE_LIMITS.maxBones);
  }
  if (boneCount === 0 && Number.isFinite(Number(options.boneCount))) {
    boneCount = clamp(Math.round(Number(options.boneCount)), 1, FORGE_LIMITS.maxBones);
  }

  const out = new Uint8Array(4 + frameCount * boneCount * 3);
  out[0] = 1; // codec version
  out[1] = fps;
  out[2] = boneCount;
  out[3] = frameCount;

  let ptr = 4;
  for (let f = 0; f < frameCount; f++) {
    const frame = Array.isArray(frames[f]) ? frames[f] : [];
    for (let b = 0; b < boneCount; b++) {
      const entry = frame[b];
      const rot = Array.isArray(entry)
        ? entry
        : (entry && Array.isArray(entry.rot) ? entry.rot : [0, 0, 0]);
      for (let a = 0; a < 3; a++) {
        const rad = Number.isFinite(Number(rot[a])) ? Number(rot[a]) : 0;
        const wrapped = clamp(rad, -Math.PI, Math.PI);
        const q = clamp(Math.round((wrapped / Math.PI) * 127), -127, 127);
        out[ptr++] = q < 0 ? q + 256 : q;
      }
    }
  }

  return base64UrlEncode(out);
}

export function decodeClip(raw) {
  if (!raw) {
    return { v: 1, fps: FORGE_LIMITS.clipFps, boneCount: 0, frameCount: 0, frames: [] };
  }
  if (typeof raw === 'object' && Array.isArray(raw.frames)) {
    const fpsObj = clamp(Math.round(Number(raw.fps) || FORGE_LIMITS.clipFps), 1, 60);
    const fCount = Math.min(raw.frames.length, FORGE_LIMITS.maxClipFrames);
    const bCount = fCount > 0 && Array.isArray(raw.frames[0])
      ? Math.min(raw.frames[0].length, FORGE_LIMITS.maxBones)
      : 0;
    const normFrames = [];
    for (let f = 0; f < fCount; f++) {
      const fr = [];
      for (let b = 0; b < bCount; b++) {
        const item = raw.frames[f][b];
        const rot = Array.isArray(item) ? item : (item && Array.isArray(item.rot) ? item.rot : [0, 0, 0]);
        fr.push([
          Number.isFinite(Number(rot[0])) ? Number(rot[0]) : 0,
          Number.isFinite(Number(rot[1])) ? Number(rot[1]) : 0,
          Number.isFinite(Number(rot[2])) ? Number(rot[2]) : 0,
        ]);
      }
      normFrames.push(fr);
    }
    return { v: 1, fps: fpsObj, boneCount: bCount, frameCount: fCount, frames: normFrames };
  }

  if (typeof raw !== 'string') {
    return { v: 1, fps: FORGE_LIMITS.clipFps, boneCount: 0, frameCount: 0, frames: [] };
  }

  const bytes = base64UrlDecode(raw);
  if (bytes.length < 4) {
    return { v: 1, fps: FORGE_LIMITS.clipFps, boneCount: 0, frameCount: 0, frames: [] };
  }
  const v = bytes[0];
  const fps = clamp(bytes[1] || FORGE_LIMITS.clipFps, 1, 60);
  const boneCount = clamp(bytes[2], 0, FORGE_LIMITS.maxBones);
  const frameCount = clamp(bytes[3], 0, FORGE_LIMITS.maxClipFrames);
  const expected = 4 + frameCount * boneCount * 3;
  if (v !== 1 || bytes.length < expected) {
    return { v: 1, fps: FORGE_LIMITS.clipFps, boneCount: 0, frameCount: 0, frames: [] };
  }

  const frames = [];
  let ptr = 4;
  for (let f = 0; f < frameCount; f++) {
    const fr = [];
    for (let b = 0; b < boneCount; b++) {
      const r0 = bytes[ptr++];
      const r1 = bytes[ptr++];
      const r2 = bytes[ptr++];
      const s0 = r0 > 127 ? r0 - 256 : r0;
      const s1 = r1 > 127 ? r1 - 256 : r1;
      const s2 = r2 > 127 ? r2 - 256 : r2;
      fr.push([
        (s0 / 127) * Math.PI,
        (s1 / 127) * Math.PI,
        (s2 / 127) * Math.PI,
      ]);
    }
    frames.push(fr);
  }

  return { v: 1, fps: fps, boneCount: boneCount, frameCount: frameCount, frames: frames };
}

// ---------- Pose Evaluation (Recorded Clip Interpolation + Procedural Fallback) ----------

function proceduralBonePose(bone, slot, t) {
  const role = bone.role || bone.id || 'other';
  let rx = 0;
  let ry = 0;
  let rz = 0;
  let oy = 0;

  if (slot === 'walk') {
    const s = Math.sin(t * 7.5);
    const c = Math.cos(t * 7.5);
    if (role === 'root') {
      oy = Math.abs(s) * 0.055;
      ry = s * 0.08;
      rz = c * 0.04;
    } else if (role === 'spine') {
      rx = 0.08 + Math.abs(s) * 0.04;
      ry = -s * 0.12;
    } else if (role === 'head') {
      rx = -0.05 + Math.sin(t * 15) * 0.03;
      ry = s * 0.07;
    } else if (role === 'armL' || role === 'handL') {
      rx = s * 0.55;
      rz = 0.08;
    } else if (role === 'armR' || role === 'handR') {
      rx = -s * 0.55;
      rz = -0.08;
    } else if (role === 'legL') {
      rx = -s * 0.65;
    } else if (role === 'legR') {
      rx = s * 0.65;
    } else if (role === 'wingL') {
      rz = 0.2 + Math.sin(t * 10) * 0.55;
    } else if (role === 'wingR') {
      rz = -0.2 - Math.sin(t * 10) * 0.55;
    } else if (role === 'tail') {
      ry = Math.sin(t * 9) * 0.35;
      rx = 0.1;
    } else if (role === 'earL' || role === 'earR') {
      rx = Math.sin(t * 7.5) * 0.14;
    }
  } else if (slot === 'jump') {
    const s = Math.sin(t * 6);
    if (role === 'root') {
      oy = 0.06 + s * 0.03;
      rx = -0.08;
    } else if (role === 'spine') {
      rx = 0.12;
    } else if (role === 'head') {
      rx = -0.15;
    } else if (role === 'armL' || role === 'handL') {
      rz = -0.75;
      rx = -0.3;
    } else if (role === 'armR' || role === 'handR') {
      rz = 0.75;
      rx = -0.3;
    } else if (role === 'legL' || role === 'legR') {
      rx = 0.42;
    } else if (role === 'wingL') {
      rz = -0.4 + Math.sin(t * 16) * 0.65;
    } else if (role === 'wingR') {
      rz = 0.4 - Math.sin(t * 16) * 0.65;
    } else if (role === 'tail') {
      rx = -0.3;
    }
  } else if (slot === 'emote') {
    const wave = Math.sin(t * 11);
    const bounce = Math.abs(Math.sin(t * 5.5));
    if (role === 'root') {
      oy = bounce * 0.07;
      rz = Math.sin(t * 5.5) * 0.08;
    } else if (role === 'spine') {
      rz = Math.sin(t * 5.5) * 0.10;
    } else if (role === 'head') {
      rz = -Math.sin(t * 5.5) * 0.16;
      ry = Math.sin(t * 3.5) * 0.22;
    } else if (role === 'armR' || role === 'handR') {
      rz = 1.05 + wave * 0.42;
      rx = -0.25;
    } else if (role === 'armL' || role === 'handL') {
      rz = -0.25 - wave * 0.15;
    } else if (role === 'wingL') {
      rz = 0.3 + wave * 0.45;
    } else if (role === 'wingR') {
      rz = -0.3 - wave * 0.45;
    } else if (role === 'tail') {
      ry = Math.sin(t * 12) * 0.55;
    } else if (role === 'earL') {
      rz = -0.15 + wave * 0.2;
    } else if (role === 'earR') {
      rz = 0.15 - wave * 0.2;
    }
  } else {
    // 'idle'
    const breath = Math.sin(t * 2.4);
    const sway = Math.sin(t * 1.5);
    if (role === 'root') {
      oy = breath * 0.018;
    } else if (role === 'spine') {
      rx = breath * 0.04;
      rz = sway * 0.03;
    } else if (role === 'head') {
      rx = -breath * 0.035;
      ry = Math.sin(t * 1.1) * 0.12;
      rz = sway * 0.05;
    } else if (role === 'armL' || role === 'handL') {
      rz = 0.06 + breath * 0.06;
    } else if (role === 'armR' || role === 'handR') {
      rz = -0.06 - breath * 0.06;
    } else if (role === 'wingL') {
      rz = 0.12 + Math.sin(t * 4.5) * 0.22;
    } else if (role === 'wingR') {
      rz = -0.12 - Math.sin(t * 4.5) * 0.22;
    } else if (role === 'tail') {
      ry = Math.sin(t * 3.2) * 0.25;
    } else if (role === 'earL' || role === 'earR') {
      rx = breath * 0.06;
    }
  }

  return {
    id: bone.id,
    rot: [rx, ry, rz],
    posOffset: [0, oy, 0],
  };
}

function lerpAngle(a, b, frac) {
  const d = b - a;
  return a + Math.atan2(Math.sin(d), Math.cos(d)) * frac;
}

function readRotTriple(entry) {
  if (Array.isArray(entry)) return entry;
  if (entry && Array.isArray(entry.rot)) return entry.rot;
  return [0, 0, 0];
}

export function evaluateRigPose(bones, clip, timeSec, fallbackSlot) {
  const list = Array.isArray(bones) ? bones : [];
  const t = Number.isFinite(Number(timeSec)) ? Number(timeSec) : 0;
  const slot = CLIP_SLOTS.indexOf(fallbackSlot) >= 0 ? fallbackSlot : 'idle';

  let frames = null;
  let fps = FORGE_LIMITS.clipFps;
  let fc = 0;
  let bc = 0;

  if (clip) {
    if (typeof clip === 'string') {
      const decoded = decodeClip(clip);
      frames = decoded.frames;
      fps = decoded.fps || FORGE_LIMITS.clipFps;
      fc = decoded.frameCount;
      bc = decoded.boneCount;
    } else if (Array.isArray(clip)) {
      frames = clip;
      fc = Math.min(clip.length, FORGE_LIMITS.maxClipFrames);
      bc = fc > 0 && Array.isArray(clip[0]) ? Math.min(clip[0].length, FORGE_LIMITS.maxBones) : 0;
    } else if (typeof clip === 'object' && Array.isArray(clip.frames)) {
      frames = clip.frames;
      fps = Number.isFinite(Number(clip.fps)) && Number(clip.fps) > 0 ? Number(clip.fps) : FORGE_LIMITS.clipFps;
      fc = Number.isFinite(Number(clip.frameCount))
        ? Math.min(Number(clip.frameCount), frames.length, FORGE_LIMITS.maxClipFrames)
        : Math.min(frames.length, FORGE_LIMITS.maxClipFrames);
      bc = Number.isFinite(Number(clip.boneCount))
        ? Math.min(Number(clip.boneCount), FORGE_LIMITS.maxBones)
        : (fc > 0 && Array.isArray(frames[0]) ? Math.min(frames[0].length, FORGE_LIMITS.maxBones) : 0);
    }
  }

  if (frames && fc > 0 && bc > 0) {
    const rawF = t * fps;
    const wrapped = ((rawF % fc) + fc) % fc;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % fc;
    const frac = wrapped - i0;
    const f0 = frames[i0];
    const f1 = frames[i1];

    const out = [];
    for (let b = 0; b < list.length; b++) {
      if (b < bc && f0 && f1) {
        const a = readRotTriple(f0[b]);
        const c = readRotTriple(f1[b]);
        out.push({
          id: list[b].id,
          rot: [
            lerpAngle(Number(a[0]) || 0, Number(c[0]) || 0, frac),
            lerpAngle(Number(a[1]) || 0, Number(c[1]) || 0, frac),
            lerpAngle(Number(a[2]) || 0, Number(c[2]) || 0, frac),
          ],
          posOffset: [0, 0, 0],
        });
      } else {
        out.push(proceduralBonePose(list[b], slot, t));
      }
    }
    return out;
  }

  const out = [];
  for (let b = 0; b < list.length; b++) {
    out.push(proceduralBonePose(list[b], slot, t));
  }
  return out;
}
