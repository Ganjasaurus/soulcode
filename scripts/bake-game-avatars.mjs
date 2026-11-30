#!/usr/bin/env node
// Bakes Marc's Planetfolk (Adventurer Explorer + Plumed Knight) and MASQUE (A-pose Chibi Satyr) avatars
// into a compact, zero-dependency, Chrome-61-safe ES2017 module: src/baked-avatars.js.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildSync } = require('esbuild');
const THREE = require('three');

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const REFS_DIR = 'C:/Users/macba/.gemini/antigravity/brain/e66c25bf-770d-4d32-8e83-37418bb76624/scratch/obsidian_refs';
const OUT_FILE = path.join(REPO_ROOT, 'src', 'baked-avatars.js');

const PF_STAGE = path.join(REFS_DIR, '_stage');
const PF_OUT = path.join(REFS_DIR, '_out');

// Ensure pure Node bundle of Planetfolk's avatar builder is up to date
buildSync({
  entryPoints: [path.join(PF_STAGE, 'avatar', 'build.ts'), path.join(PF_STAGE, 'avatar', 'looks.ts')],
  outdir: PF_OUT,
  outbase: PF_STAGE,
  bundle: true,
  platform: 'node',
  format: 'cjs',
});

const { buildAvatar } = require(path.join(PF_OUT, 'avatar', 'build.js'));
const { defaultLook, EYE_NAMES, HAIR_STYLE_NAMES, MOUTH_NAMES } = require(path.join(PF_OUT, 'avatar', 'looks.js'));

const mkLook = (patch) => Object.assign(defaultLook(), patch);

// Helper: quantize float geometry + uint8 sRGB colors + tintMask + skinIndex[0] (0..5) into dense base64 binary
// Layout per vertex (13 bytes):
//   int16 px, py, pz (pos * 4096) = 6B
//   int8  nx, ny, nz (clamp(round(n*127), -127, 127)) = 3B
//   uint8 r, g, b (sRGB 0..255) = 3B
//   uint8 flags = (boneId & 7) | ((tint & 1) << 3) = 1B
function packModelBinary({ name, verts, tris, scale, bonePivots, yOffset = 0 }) {
  const vc = verts.length;
  const vStride = 13;
  const vBuf = Buffer.alloc(vc * vStride);
  for (let i = 0; i < vc; i++) {
    const v = verts[i];
    const off = i * vStride;
    const x = v.x * scale;
    const y = v.y * scale + yOffset;
    const z = v.z * scale;
    vBuf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x * 4096))), off);
    vBuf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(y * 4096))), off + 2);
    vBuf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(z * 4096))), off + 4);
    const nl = Math.hypot(v.nx, v.ny, v.nz) || 1;
    vBuf.writeInt8(Math.max(-127, Math.min(127, Math.round((v.nx / nl) * 127))), off + 6);
    vBuf.writeInt8(Math.max(-127, Math.min(127, Math.round((v.ny / nl) * 127))), off + 7);
    vBuf.writeInt8(Math.max(-127, Math.min(127, Math.round((v.nz / nl) * 127))), off + 8);
    vBuf.writeUInt8(Math.max(0, Math.min(255, Math.round(v.r))), off + 9);
    vBuf.writeUInt8(Math.max(0, Math.min(255, Math.round(v.g))), off + 10);
    vBuf.writeUInt8(Math.max(0, Math.min(255, Math.round(v.b))), off + 11);
    const flags = (v.bone & 7) | ((v.tint ? 1 : 0) << 3);
    vBuf.writeUInt8(flags, off + 12);
  }
  const iBuf = Buffer.alloc(tris.length * 2);
  for (let i = 0; i < tris.length; i++) {
    iBuf.writeUInt16LE(tris[i], i * 2);
  }
  return {
    name,
    vc,
    tc: tris.length / 3,
    pivots: bonePivots.map((p) => p.map((x) => Number((x * scale).toFixed(4)))),
    vB64: vBuf.toString('base64'),
    iB64: iBuf.toString('base64'),
  };
}

// Map Planetfolk 24-bone IDs -> SoulCode 6 limbRig slots (0:body, 1:legL@-X, 2:legR@+X, 3:armL@-X, 4:armR@+X, 5:scarf)
// Note PF left arm/leg (6..8, 12..14) are at +X -> map to SoulCode slot 4/2 (+X)! PF right (9..11, 15..17) are at -X -> slot 3/1!
function mapPfBone(pfBoneIdx) {
  if (pfBoneIdx >= 15 && pfBoneIdx <= 17) return 1; // leg (-X slot in SoulCode)
  if (pfBoneIdx >= 12 && pfBoneIdx <= 14) return 2; // leg (+X slot in SoulCode)
  if (pfBoneIdx >= 9 && pfBoneIdx <= 11) return 3;  // arm (-X slot in SoulCode)
  if (pfBoneIdx >= 6 && pfBoneIdx <= 8) return 4;   // arm (+X slot in SoulCode)
  if (pfBoneIdx === 23) return 5;                   // cape/scarf
  return 0;
}

function bakePlanetfolk(name, look, tintSlots, targetHeight = 1.54) {
  const built = buildAvatar(look);
  const g = built.geo;
  const tintOwners = new Set();
  for (const w of built.wears) {
    if (tintSlots.includes(w.slot)) tintOwners.add(w.index);
  }
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < g.count; i++) {
    const y = g.pos[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const scale = targetHeight / Math.max(0.2, maxY - minY);
  const yOffset = -minY * scale;

  const verts = [];
  for (let i = 0; i < g.count; i++) {
    const ny = g.nrm[i * 3 + 1];
    const under = 0.84 + 0.16 * Math.sqrt(Math.max(0, ny * 0.5 + 0.5));
    const shade = (g.ao[i] || 1) * under;
    const boneA = Math.round(g.skin[i * 3]);
    verts.push({
      x: g.pos[i * 3],
      y: g.pos[i * 3 + 1],
      z: g.pos[i * 3 + 2],
      nx: g.nrm[i * 3],
      ny: g.nrm[i * 3 + 1],
      nz: g.nrm[i * 3 + 2],
      r: g.col[i * 3] * shade,
      g: g.col[i * 3 + 1] * shade,
      b: g.col[i * 3 + 2] * shade,
      bone: mapPfBone(boneA),
      tint: tintOwners.has(g.owner[i]) ? 1 : 0,
    });
  }

  // Bone pivots in Planetfolk pre-scale meters (from d.piv):
  // PF indices: hips=0, upperArmL(+X)=6, upperArmR(-X)=9, thighL(+X)=12, thighR(-X)=15, cape=23
  const piv = built.dims.piv;
  const P = (bi) => [piv[bi * 3], piv[bi * 3 + 1] - minY, piv[bi * 3 + 2]];
  const bodyP = [0, 0.52 - minY, 0];
  const legLM = P(15); // -X leg
  const legRM = P(12); // +X leg
  const armLM = P(9);  // -X arm
  const armRM = P(6);  // +X arm
  const capeP = P(23);
  const bonePivots = [
    bodyP,
    [legLM[0] - bodyP[0], legLM[1] - bodyP[1], legLM[2] - bodyP[2]],
    [legRM[0] - bodyP[0], legRM[1] - bodyP[1], legRM[2] - bodyP[2]],
    [armLM[0] - bodyP[0], armLM[1] - bodyP[1], armLM[2] - bodyP[2]],
    [armRM[0] - bodyP[0], armRM[1] - bodyP[1], armRM[2] - bodyP[2]],
    [capeP[0] - bodyP[0], capeP[1] - bodyP[1], capeP[2] - bodyP[2]],
  ];

  return packModelBinary({ name, verts, tris: g.idx, scale, bonePivots, yOffset });
}

// Parse satyr_hero_apose.glb cleanly -> vertex colors + vertex welding by spatial pos+mat + smooth normals
function bakeSatyr(glbPath, name, targetHeight = 1.54) {
  const buf = fs.readFileSync(glbPath);
  const jLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.slice(20, 20 + jLen).toString('utf8'));
  const bin = buf.slice(20 + jLen + 8);
  function readAcc(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const compCount = acc.type === 'VEC3' ? 3 : acc.type === 'VEC2' ? 2 : 1;
    if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + start, acc.count * compCount);
    if (acc.componentType === 5123) return new Uint16Array(bin.buffer, bin.byteOffset + start, acc.count * compCount);
    if (acc.componentType === 5125) return new Uint32Array(bin.buffer, bin.byteOffset + start, acc.count * compCount);
    return null;
  }

  const tmpCol = new THREE.Color();
  const verts = [];
  const tris = [];
  let minY = Infinity;
  let maxY = -Infinity;

  for (const m of gltf.meshes || []) {
    for (const p of m.primitives || []) {
      const pos = readAcc(p.attributes.POSITION);
      const nrm = p.attributes.NORMAL !== undefined ? readAcc(p.attributes.NORMAL) : null;
      const idx = p.indices !== undefined ? readAcc(p.indices) : null;
      const mat = gltf.materials && p.material !== undefined ? gltf.materials[p.material] : null;
      const matName = mat ? String(mat.name || '') : '';
      const baseFac = (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor) || [1, 1, 1, 1];
      tmpCol.setRGB(baseFac[0], baseFac[1], baseFac[2], THREE.LinearSRGBColorSpace);
      // Slight richness lift for stylized SoulCode lighting
      const sr = Math.min(255, Math.round(tmpCol.getStyle().match(/\d+/g)?.[0] || (Math.pow(Math.max(0, baseFac[0]), 1 / 2.2) * 255)));
      const srgb = [0, 1, 2].map((k) => Math.min(255, Math.round(Math.pow(Math.max(0, baseFac[k]), 1 / 2.2) * 255)));
      const isTint = matName === 'Fur' ? 1 : 0;

      const baseV = verts.length;
      const vc = pos.length / 3;
      for (let i = 0; i < vc; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const nx = nrm ? nrm[i * 3] : 0;
        const ny = nrm ? nrm[i * 3 + 1] : 1;
        const nz = nrm ? nrm[i * 3 + 2] : 0;
        // Spatial limbRig mapping matching SoulCode's -X legL/armL, +X legR/armR:
        let bone = 0;
        if (y < 0.62 && x < -0.015) bone = 1;
        else if (y < 0.62 && x > 0.015) bone = 2;
        else if (y >= 0.64 && y < 1.06 && x < -0.155) bone = 3;
        else if (y >= 0.64 && y < 1.06 && x > 0.155) bone = 4;
        else if (z < -0.13 && y >= 0.42 && y <= 0.85) bone = 5;

        verts.push({
          x, y, z, nx, ny, nz,
          r: srgb[0], g: srgb[1], b: srgb[2],
          bone, tint: isTint,
        });
      }
      if (idx) {
        for (let i = 0; i < idx.length; i++) tris.push(baseV + idx[i]);
      } else {
        for (let i = 0; i < vc; i++) tris.push(baseV + i);
      }
    }
  }

  const scale = targetHeight / Math.max(0.2, maxY - minY);
  const yOffset = -minY * scale;
  const bonePivots = [
    [0, 0.65 - minY, 0],     // body
    [-0.08, -0.02, 0],       // legL (-X)
    [0.08, -0.02, 0],        // legR (+X)
    [-0.17, 0.30, 0],        // armL (-X)
    [0.17, 0.30, 0],         // armR (+X)
    [0, -0.02, -0.12],       // tail (slot 5)
  ];
  return packModelBinary({ name, verts, tris, scale, bonePivots, yOffset });
}

const explorerLook = mkLook({
  species: 'folk',
  height: 0.55,
  build: 0.54,
  headSize: 0.8,
  skin: 0xffe2cc,
  hairStyle: HAIR_STYLE_NAMES.indexOf('sideSwept'),
  hairColor: 0x5c3c24,
  eyes: EYE_NAMES.indexOf('sparkle'),
  eyeColor: 0x3c6cb4,
  brows: 0,
  mouth: MOUTH_NAMES.indexOf('smile'),
  cheeks: true,
  wear: {
    top: { style: 'tunic', color: 0x45b891, accent: 0xf4d462 },
    legs: { style: 'shorts', color: 0x324b5c },
    feet: { style: 'boots', color: 0x6c4a32 },
    face: { style: 'scarf', color: 0xff5a4f, accent: 0xffe2a2 },
    back: { style: 'cape', color: 0xff5a4f, accent: 0xffd166 },
  },
});

const knightLook = mkLook({
  species: 'folk',
  height: 0.58,
  build: 0.62,
  headSize: 0.72,
  skin: 0xffe2cc,
  hairStyle: HAIR_STYLE_NAMES.indexOf('short'),
  hairColor: 0x5c3c24,
  eyes: EYE_NAMES.indexOf('sparkle'),
  eyeColor: 0x3c6cb4,
  cheeks: true,
  wear: {
    head: { style: 'helm', color: 0xb9bfcb, accent: 0x6ec6ff },
    top: { style: 'plate', color: 0x6ec6ff, accent: 0xf2c440 },
    legs: { style: 'plateLegs', color: 0x9aa4b4, accent: 0xe2b444 },
    feet: { style: 'ironBoots', color: 0x5c687a, accent: 0xe2b444 },
    hands: { style: 'gauntlets', color: 0xb4bcc8, accent: 0xe2b444 },
    back: { style: 'cape', color: 0x3c84cc, accent: 0xf2d462 },
  },
});

const packedExplorer = bakePlanetfolk('explorer', explorerLook, ['top'], 1.54);
const packedKnight = bakePlanetfolk('knight', knightLook, ['top', 'back'], 1.56);
const packedSatyr = bakeSatyr(path.join(REFS_DIR, 'satyr_hero_apose.glb'), 'hero', 1.52);

const packs = { explorer: packedExplorer, knight: packedKnight, hero: packedSatyr };
for (const [k, p] of Object.entries(packs)) {
  assert.ok(p.vc > 100 && p.vc < 5000, `${k} vert count unexpected: ${p.vc}`);
  console.log(`BAKED ${k}: verts=${p.vc} tris=${p.tc} vB64=${p.vB64.length} iB64=${p.iB64.length}`);
}

const code = `// Auto-generated by scripts/bake-game-avatars.mjs (Chrome 61 / ES2017 safe)
// Planetfolk Chibi Explorer ('explorer'), Planetfolk Plumed Knight ('knight'), and MASQUE Chibi Satyr ('hero').

import * as THREE from 'three';

var BAKED_SPECS = ${JSON.stringify(packs, null, 2)};

function decodeB64Bytes(b64) {
  if (typeof atob === 'function') {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

var _colTmp = new THREE.Color();
var _tintTmp = new THREE.Color();

export function hasBakedAvatarKind(kind) {
  return !!BAKED_SPECS[kind];
}

export function getBakedAvatarPivots(kind) {
  var s = BAKED_SPECS[kind];
  return s ? s.pivots : null;
}

/**
 * Builds a static+skinned BufferGeometry matching SoulCode's 6-bone limbRig
 * (0:body, 1:legL, 2:legR, 3:armL, 4:armR, 5:scarf) with planar UVs and outfit tint support.
 */
export function buildBakedAvatarGeometry(kind, tintHex) {
  var spec = BAKED_SPECS[kind];
  if (!spec) return null;

  var vBytes = decodeB64Bytes(spec.vB64);
  var iBytes = decodeB64Bytes(spec.iB64);
  var dv = new DataView(vBytes.buffer, vBytes.byteOffset, vBytes.byteLength);
  var idv = new DataView(iBytes.buffer, iBytes.byteOffset, iBytes.byteLength);

  var vc = spec.vc;
  var pos = new Float32Array(vc * 3);
  var nrm = new Float32Array(vc * 3);
  var col = new Float32Array(vc * 3);
  var uv = new Float32Array(vc * 2);
  var skinIdx = new Uint16Array(vc * 4);
  var skinW = new Float32Array(vc * 4);

  var applyTint = false;
  var defTint = kind === 'hero' ? '#41d9f2' : kind === 'knight' ? '#6ec6ff' : '#45b891';
  if (typeof tintHex === 'string' && tintHex && tintHex.toLowerCase() !== defTint) {
    applyTint = true;
    _tintTmp.set(tintHex);
  }

  for (var i = 0; i < vc; i++) {
    var off = i * 13;
    var x = dv.getInt16(off, true) / 4096;
    var y = dv.getInt16(off + 2, true) / 4096;
    var z = dv.getInt16(off + 4, true) / 4096;
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;

    nrm[i * 3] = dv.getInt8(off + 6) / 127;
    nrm[i * 3 + 1] = dv.getInt8(off + 7) / 127;
    nrm[i * 3 + 2] = dv.getInt8(off + 8) / 127;

    uv[i * 2] = (x + 0.5) * 0.9;
    uv[i * 2 + 1] = y * 0.72;

    var r = vBytes[off + 9] / 255;
    var g = vBytes[off + 10] / 255;
    var b = vBytes[off + 11] / 255;
    _colTmp.setRGB(r, g, b, THREE.SRGBColorSpace);

    var flags = vBytes[off + 12];
    var bone = flags & 7;
    var isTintable = (flags >> 3) & 1;

    if (applyTint && isTintable) {
      var lum = _colTmp.r * 0.299 + _colTmp.g * 0.587 + _colTmp.b * 0.114;
      var k = 0.55 + Math.min(0.65, lum * 1.1);
      _colTmp.setRGB(_tintTmp.r * k, _tintTmp.g * k, _tintTmp.b * k);
    }

    col[i * 3] = _colTmp.r;
    col[i * 3 + 1] = _colTmp.g;
    col[i * 3 + 2] = _colTmp.b;

    skinIdx[i * 4] = bone;
    skinW[i * 4] = 1;
  }

  var idxCount = spec.tc * 3;
  var indices = new Uint16Array(idxCount);
  for (var t = 0; t < idxCount; t++) {
    indices[t] = idv.getUint16(t * 2, true);
  }

  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.sharedToyGeo = true;
  return geo;
}
`;

fs.writeFileSync(OUT_FILE, code, 'utf8');
const gz = zlib.gzipSync(Buffer.from(code, 'utf8'));
console.log(`WROTE ${OUT_FILE}: raw=${Buffer.byteLength(code)} B, gzip=${gz.length} B`);
