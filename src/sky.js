// Planetfolk-inspired single-draw dynamic sky dome (sun/moon discs, horizon glow,
// precomputed seamless 3D FBM cloud CubeTexture, twinkling stars) + 2D canvas sky mirror.
// WebGL1 + Chrome 61 + Xbox One (SraKmd) safe: 1 draw call, zero GLSL noise compile stall, zero textureLod.

import * as THREE from 'three';
import { SKYBOX_PRESETS } from './contracts.js';

export { SKYBOX_PRESETS };

const CLOUD_FACE = 64;
const STAR_SIZE = 128;

// ---------------------------------------------------------------------------
// Deterministic 3D Value Noise for Seamless Cloud CubeTexture (runs once on boot)
// ---------------------------------------------------------------------------

function hash3(ix, iy, iz, seed) {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function noise3(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const fz = smooth(z - iz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return (y0 + (y1 - y0) * fz) * 2 - 1;
}

function fbm3(x, y, z, octaves, lacunarity, gain, seed) {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x * freq, y * freq, z * freq, seed + i * 31) * amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum;
}

function toByte(v) {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

let cachedCloudFaces = null;
let cachedStarPixels = null;

function buildCloudFace(face, size) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (2 * (x + 0.5)) / size - 1;
      const v = (2 * (y + 0.5)) / size - 1;
      let dx, dy, dz;
      if (face === 0) { dx = 1; dy = -v; dz = -u; }
      else if (face === 1) { dx = -1; dy = -v; dz = u; }
      else if (face === 2) { dx = u; dy = 1; dz = v; }
      else if (face === 3) { dx = u; dy = -1; dz = -v; }
      else if (face === 4) { dx = u; dy = -v; dz = 1; }
      else { dx = -u; dy = -v; dz = -1; }
      const inv = 1 / Math.hypot(dx, dy, dz);
      dx *= inv; dy *= inv; dz *= inv;
      const big = fbm3(dx * 2.1, dy * 2.9, dz * 2.1, 3, 2.05, 0.5, 4177);
      const fine = fbm3(dx * 5.2 + 11.3, dy * 6.4 - 4.1, dz * 5.2 + 7.7, 2, 2.1, 0.55, 9203);
      const where = fbm3(dx * 0.9 - 3.7, dy * 0.9 + 9.2, dz * 0.9 + 1.4, 2, 2.0, 0.5, 1337);
      const o = (y * size + x) * 4;
      out[o] = toByte(0.5 + big * 0.68);
      out[o + 1] = toByte(0.5 + fine * 0.64);
      out[o + 2] = toByte(0.5 + where * 0.72);
      out[o + 3] = 255;
    }
  }
  return out;
}

function getCloudCube() {
  if (!cachedCloudFaces) {
    cachedCloudFaces = [];
    for (let f = 0; f < 6; f++) cachedCloudFaces.push(buildCloudFace(f, CLOUD_FACE));
  }
  const faces = [];
  for (let f = 0; f < 6; f++) {
    const tex = new THREE.DataTexture(cachedCloudFaces[f], CLOUD_FACE, CLOUD_FACE, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.needsUpdate = true;
    faces.push(tex);
  }
  const cube = new THREE.CubeTexture(faces);
  cube.format = THREE.RGBAFormat;
  cube.type = THREE.UnsignedByteType;
  cube.colorSpace = THREE.NoColorSpace;
  cube.magFilter = THREE.LinearFilter;
  cube.minFilter = THREE.LinearFilter;
  cube.generateMipmaps = false;
  cube.needsUpdate = true;
  return cube;
}

function getStarTexture() {
  if (!cachedStarPixels) {
    const data = new Uint8Array(STAR_SIZE * STAR_SIZE * 4);
    let s = 2463534242;
    const next = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967295;
    };
    for (let i = 0; i < STAR_SIZE * STAR_SIZE; i++) {
      const o = i * 4;
      data[o] = Math.floor(next() * 255);
      data[o + 1] = Math.floor(next() * 255);
      data[o + 2] = Math.floor(next() * 255);
      data[o + 3] = Math.floor(next() * 255);
    }
    cachedStarPixels = data;
  }
  const tex = new THREE.DataTexture(cachedStarPixels, STAR_SIZE, STAR_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Theme & Time-of-Day Palettes (all 9 SCENE_THEMES)
// ---------------------------------------------------------------------------

export const SKY_PALETTES = {
  forest: {
    zenith: [0.16, 0.48, 0.72],
    horizon: [0.58, 0.85, 0.86],
    glow: [0.95, 0.82, 0.56],
    cloudLit: [0.98, 0.99, 0.97],
    cloudDark: [0.64, 0.78, 0.84],
    cover: 0.34,
    stars: 0.0,
    sunDisc: 0.95,
    moon: 0.0,
    sunDir: [-0.42, 0.76, 0.49],
    sunHex: '#fff5dc',
    sunInt: 2.4,
    hemiSky: '#c4edf5',
    hemiGround: '#24453d',
    hemiInt: 1.75,
    fogHex: '#7fb9b8',
  },
  night: {
    zenith: [0.04, 0.07, 0.2],
    horizon: [0.16, 0.22, 0.42],
    glow: [0.35, 0.42, 0.72],
    cloudLit: [0.34, 0.4, 0.62],
    cloudDark: [0.12, 0.16, 0.32],
    cover: 0.28,
    stars: 0.92,
    sunDisc: 0.0,
    moon: 1.0,
    sunDir: [0.38, -0.58, -0.72],
    sunHex: '#a5c2ff',
    sunInt: 1.35,
    hemiSky: '#6d82c4',
    hemiGround: '#1a2038',
    hemiInt: 1.35,
    fogHex: '#232b4a',
  },
  space: {
    zenith: [0.02, 0.03, 0.09],
    horizon: [0.08, 0.14, 0.28],
    glow: [0.24, 0.46, 0.78],
    cloudLit: [0.22, 0.35, 0.56],
    cloudDark: [0.06, 0.1, 0.22],
    cover: 0.12,
    stars: 1.0,
    sunDisc: 0.0,
    moon: 0.6,
    sunDir: [-0.45, -0.4, 0.8],
    sunHex: '#b4e1ff',
    sunInt: 1.8,
    hemiSky: '#6da8e0',
    hemiGround: '#12192b',
    hemiInt: 1.45,
    fogHex: '#101b30',
  },
  race: {
    zenith: [0.11, 0.26, 0.44],
    horizon: [0.78, 0.52, 0.46],
    glow: [1.0, 0.62, 0.35],
    cloudLit: [0.98, 0.78, 0.66],
    cloudDark: [0.34, 0.38, 0.56],
    cover: 0.38,
    stars: 0.25,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.62, 0.32, 0.71],
    sunHex: '#ffd7ad',
    sunInt: 2.35,
    hemiSky: '#b7d4ec',
    hemiGround: '#243a40',
    hemiInt: 1.65,
    fogHex: '#596b78',
  },
  sand: {
    zenith: [0.22, 0.55, 0.84],
    horizon: [0.95, 0.82, 0.62],
    glow: [1.0, 0.84, 0.5],
    cloudLit: [1.0, 0.96, 0.88],
    cloudDark: [0.78, 0.74, 0.72],
    cover: 0.18,
    stars: 0.0,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.35, 0.84, 0.41],
    sunHex: '#fff0c8',
    sunInt: 2.6,
    hemiSky: '#f5e2ba',
    hemiGround: '#6b563c',
    hemiInt: 1.75,
    fogHex: '#d4ba92',
  },
  dungeon: {
    zenith: [0.06, 0.04, 0.11],
    horizon: [0.22, 0.12, 0.24],
    glow: [0.76, 0.34, 0.22],
    cloudLit: [0.28, 0.2, 0.34],
    cloudDark: [0.1, 0.07, 0.15],
    cover: 0.45,
    stars: 0.15,
    sunDisc: 0.0,
    moon: 0.2,
    sunDir: [-0.3, 0.7, 0.64],
    sunHex: '#ffbe8f',
    sunInt: 1.55,
    hemiSky: '#7d6c99',
    hemiGround: '#241826',
    hemiInt: 1.3,
    fogHex: '#24182b',
  },
  sky: {
    zenith: [0.16, 0.5, 0.94],
    horizon: [0.72, 0.92, 1.0],
    glow: [1.0, 0.92, 0.72],
    cloudLit: [1.0, 1.0, 1.0],
    cloudDark: [0.72, 0.82, 0.96],
    cover: 0.52,
    stars: 0.0,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.4, 0.82, 0.41],
    sunHex: '#fff9e6',
    sunInt: 2.55,
    hemiSky: '#d6f2ff',
    hemiGround: '#59829e',
    hemiInt: 1.9,
    fogHex: '#b4dff2',
  },
  snow: {
    zenith: [0.26, 0.52, 0.78],
    horizon: [0.84, 0.92, 0.98],
    glow: [0.95, 0.92, 0.85],
    cloudLit: [0.96, 0.98, 1.0],
    cloudDark: [0.7, 0.78, 0.88],
    cover: 0.56,
    stars: 0.0,
    sunDisc: 0.65,
    moon: 0.0,
    sunDir: [-0.48, 0.65, 0.58],
    sunHex: '#eef6ff',
    sunInt: 2.25,
    hemiSky: '#dcf0ff',
    hemiGround: '#6d8299',
    hemiInt: 1.85,
    fogHex: '#c8deed',
  },
  village: {
    zenith: [0.24, 0.48, 0.82],
    horizon: [0.98, 0.78, 0.58],
    glow: [1.0, 0.68, 0.36],
    cloudLit: [1.0, 0.92, 0.82],
    cloudDark: [0.68, 0.6, 0.72],
    cover: 0.36,
    stars: 0.08,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.66, 0.4, 0.63],
    sunHex: '#ffe2ba',
    sunInt: 2.4,
    hemiSky: '#f5dfc8',
    hemiGround: '#4a5440',
    hemiInt: 1.75,
    fogHex: '#d8b496',
  },
};

export const SKYBOX_PALETTES = {
  meadow: {
    zenith: [0.14, 0.52, 0.88],
    horizon: [0.66, 0.89, 0.94],
    glow: [1.0, 0.88, 0.58],
    cloudLit: [1.0, 1.0, 0.98],
    cloudDark: [0.68, 0.82, 0.92],
    cover: 0.42,
    stars: 0.0,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.44, 0.75, 0.49],
    sunHex: '#fff6de',
    sunInt: 2.55,
    hemiSky: '#ccf0ff',
    hemiGround: '#2f5440',
    hemiInt: 1.85,
    fogHex: '#8bcad0',
    fx: [0.0, 0.0, 0.0, 0.0],
  },
  sunset: {
    zenith: [0.13, 0.17, 0.43],
    horizon: [0.98, 0.48, 0.38],
    glow: [1.0, 0.58, 0.24],
    cloudLit: [1.0, 0.76, 0.56],
    cloudDark: [0.36, 0.24, 0.48],
    cover: 0.44,
    stars: 0.32,
    sunDisc: 1.0,
    moon: 0.0,
    sunDir: [-0.76, 0.21, 0.61],
    sunHex: '#ffbe82',
    sunInt: 2.35,
    hemiSky: '#f5b092',
    hemiGround: '#3d2a3d',
    hemiInt: 1.65,
    fogHex: '#cf745c',
    fx: [0.0, 0.0, 0.85, 0.1],
  },
  aurora: {
    zenith: [0.02, 0.05, 0.15],
    horizon: [0.07, 0.23, 0.32],
    glow: [0.18, 0.62, 0.58],
    cloudLit: [0.22, 0.54, 0.56],
    cloudDark: [0.06, 0.13, 0.24],
    cover: 0.14,
    stars: 0.96,
    sunDisc: 0.0,
    moon: 1.0,
    sunDir: [0.42, -0.52, -0.74],
    sunHex: '#92f0dc',
    sunInt: 1.55,
    hemiSky: '#58bfa8',
    hemiGround: '#142436',
    hemiInt: 1.48,
    fogHex: '#153242',
    fx: [1.0, 0.0, 0.0, 0.4],
  },
  nebula: {
    zenith: [0.015, 0.02, 0.08],
    horizon: [0.09, 0.07, 0.22],
    glow: [0.68, 0.28, 0.82],
    cloudLit: [0.46, 0.28, 0.66],
    cloudDark: [0.09, 0.06, 0.2],
    cover: 0.08,
    stars: 1.0,
    sunDisc: 0.92,
    moon: 0.95,
    sunDir: [-0.45, 0.68, 0.58],
    sunHex: '#fff0d6',
    sunInt: 2.35,
    hemiSky: '#98c4ff',
    hemiGround: '#1c2b48',
    hemiInt: 1.68,
    fogHex: '#181436',
    fx: [0.0, 1.0, 0.0, 1.0],
  },
  midnight: {
    zenith: [0.015, 0.03, 0.11],
    horizon: [0.08, 0.14, 0.28],
    glow: [0.28, 0.4, 0.74],
    cloudLit: [0.3, 0.38, 0.58],
    cloudDark: [0.08, 0.11, 0.22],
    cover: 0.24,
    stars: 1.0,
    sunDisc: 0.0,
    moon: 1.0,
    sunDir: [0.36, -0.58, -0.73],
    sunHex: '#b2ccff',
    sunInt: 1.45,
    hemiSky: '#6a86cc',
    hemiGround: '#141a30',
    hemiInt: 1.38,
    fogHex: '#14203b',
    fx: [0.0, 0.0, 0.0, 0.65],
  },
};

const TOD_KEYS = [
  { at: -0.35, zenith: [0.03, 0.05, 0.17], horizon: [0.11, 0.18, 0.37], glow: [0.18, 0.24, 0.48], cloudLit: [0.26, 0.32, 0.52], cloudDark: [0.09, 0.12, 0.26] },
  { at: -0.06, zenith: [0.16, 0.18, 0.46], horizon: [0.85, 0.47, 0.52], glow: [1.0, 0.44, 0.36], cloudLit: [0.96, 0.58, 0.56], cloudDark: [0.32, 0.26, 0.48] },
  { at: 0.14, zenith: [0.27, 0.45, 0.82], horizon: [1.0, 0.76, 0.54], glow: [1.0, 0.64, 0.34], cloudLit: [1.0, 0.89, 0.74], cloudDark: [0.68, 0.56, 0.68] },
  { at: 0.46, zenith: [0.17, 0.48, 0.9], horizon: [0.64, 0.86, 0.97], glow: [0.76, 0.68, 0.48], cloudLit: [1.0, 1.0, 0.98], cloudDark: [0.7, 0.78, 0.93] },
];

function lerp3(out, a, b, t) {
  out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  return out;
}

// ---------------------------------------------------------------------------
// Single-Draw Sky Shader (WebGL1 & WebGL2 safe, no textureLod, no flat varying)
// ---------------------------------------------------------------------------

const SKY_VERT = [
  'uniform mat4 uInvProj;',
  'uniform mat4 uCamWorld;',
  'varying vec3 vDir;',
  'void main() {',
  '  vec4 v = uInvProj * vec4(position.xy, 0.0, 1.0);',
  '  vDir = mat3(uCamWorld) * (v.xyz / max(0.0001, abs(v.z)));',
  '  gl_Position = vec4(position.xy, 0.9999, 1.0);',
  '}',
].join('\n');

const SKY_FRAG = [
  'uniform vec3 uSkySun;',
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uGlow;',
  'uniform vec4 uSkyP;',
  'uniform sampler2D uNoise;',
  'uniform float uSkyTime;',
  'uniform samplerCube uCloud;',
  'uniform mat3 uCloudA;',
  'uniform mat3 uCloudB;',
  'uniform vec4 uCloudP;',
  'uniform vec3 uCloudLit;',
  'uniform vec3 uCloudDark;',
  'uniform vec4 uSkyFx;',
  'uniform float uStyleMode;',
  'uniform vec4 uStyleP1;',
  'uniform vec4 uStyleP2;',
  'varying vec3 vDir;',
  'void main() {',
  '  vec3 d = normalize(vDir);',
  '  float h = d.y;',
  '  float t = smoothstep(-0.14, 0.78, h);',
  '  vec3 col = mix(uHorizon, uZenith, 1.0 - (1.0 - t) * (1.0 - t));',
  '  if (uSkyFx.z > 0.01) {',
  '    float alp = exp(-abs(h - 0.03) * 7.5) * uSkyFx.z;',
  '    col += vec3(0.46, 0.16, 0.14) * alp;',
  '  }',
  '  float sd = max(dot(d, uSkySun), 0.0);',
  '  float sd2 = sd * sd;',
  '  float sd8 = sd2 * sd2 * sd2 * sd2;',
  '  col += uGlow * (sd2 * sd * (1.0 - t) * 0.5 + sd8 * sd8 * 0.32);',
  '  col = mix(col, vec3(1.0, 0.97, 0.85), smoothstep(0.9985, 0.9993, sd) * uSkyP.z);',
  '  float md = max(dot(d, -uSkySun), 0.0);',
  '  float m8 = md * md; m8 *= m8; m8 *= m8;',
  '  col += vec3(0.48, 0.56, 0.82) * (m8 * m8 * 0.35 * uSkyP.w);',
  '  col = mix(col, vec3(0.93, 0.96, 1.0), smoothstep(0.9988, 0.9995, md) * uSkyP.w);',
  '  if (uSkyFx.y > 0.01) {',
  '    float gPlane = abs(dot(d, normalize(vec3(0.58, 0.42, -0.70))));',
  '    float band = exp(-gPlane * gPlane * 6.0);',
  '    vec4 nebA = textureCube(uCloud, uCloudA * d);',
  '    vec4 nebB = textureCube(uCloud, uCloudB * normalize(d + vec3(0.2, -0.15, 0.25)));',
  '    float swirl = clamp(nebA.r * 0.65 + nebB.g * 0.55 - 0.20, 0.0, 1.0);',
  '    vec3 nebCol = mix(vec3(0.14, 0.68, 0.98), vec3(0.92, 0.24, 0.76), nebB.b);',
  '    nebCol = mix(nebCol, vec3(0.54, 0.26, 0.96), smoothstep(0.32, 0.78, nebA.b));',
  '    nebCol = mix(nebCol, vec3(0.98, 0.78, 0.44), smoothstep(0.54, 0.92, nebA.g) * band);',
  '    col += nebCol * (band * swirl * 0.82 + swirl * swirl * 0.24) * uSkyFx.y;',
  '    vec3 pAxis = normalize(vec3(0.66, 0.42, 0.62));',
  '    float pCos = dot(d, pAxis);',
  '    if (pCos > 0.982) {',
  '      vec3 pPerp = d - pAxis * pCos;',
  '      float pLimb = smoothstep(0.056, 0.048, length(pPerp));',
  '      float pShade = smoothstep(-0.025, 0.045, dot(normalize(pPerp + vec3(0.0001)), normalize(vec3(-0.6, 0.5, 0.6))));',
  '      col = mix(col, mix(vec3(0.14, 0.16, 0.34), vec3(0.76, 0.84, 1.0), pShade), pLimb * 0.85 * uSkyFx.y);',
  '    }',
  '    vec3 rPlane = normalize(vec3(-0.32, 0.92, 0.22));',
  '    float rDist = abs(dot(d - pAxis * pCos, rPlane));',
  '    float rRad = length(d - pAxis * pCos);',
  '    float ringMask = smoothstep(0.007, 0.001, rDist) * smoothstep(0.052, 0.062, rRad) * smoothstep(0.115, 0.095, rRad);',
  '    col += vec3(0.65, 0.85, 1.0) * (ringMask * 0.52 * uSkyFx.y);',
  '  }',
  '  if (uSkyFx.x > 0.01 && h > -0.02) {',
  '    vec3 aDir = normalize(vec3(d.x, max(h, 0.05) * 0.8 + 0.2, d.z));',
  '    vec4 cN = textureCube(uCloud, uCloudA * aDir);',
  '    vec4 cN2 = textureCube(uCloud, uCloudB * normalize(vec3(d.x + 0.18, max(h, 0.05) * 0.85 + 0.22, d.z - 0.14)));',
  '    vec2 p = d.xz / (h + 0.45);',
  '    float warp1 = (cN.r - 0.5) * 2.2 + (cN2.g - 0.5) * 1.1;',
  '    float warp2 = (cN.g - 0.5) * 2.0 + (cN2.r - 0.5) * 1.2;',
  '    float arc1 = p.x * 1.45 + p.y * 0.65 + sin(p.y * 1.35 - uSkyTime * 0.24 + warp1) * 0.85 + uSkyTime * 0.18;',
  '    float arc2 = p.x * 1.15 + p.y * 0.85 + cos(p.y * 1.1 - uSkyTime * 0.19 + warp2) * 0.95 - uSkyTime * 0.14 + 1.25;',
  '    float cur1 = exp(-abs(sin(arc1)) * 4.6);',
  '    float cur2 = exp(-abs(sin(arc2)) * 5.2);',
  '    float rays = 0.58 + 0.42 * sin(p.x * 7.5 - p.y * 3.8 + uSkyTime * 0.85 + cN.g * 4.5 + cN2.b * 2.2);',
  '    float shimmer = 0.78 + 0.22 * cN.b;',
  '    float elevMask = smoothstep(0.02, 0.20, h) * mix(1.0, 0.72, smoothstep(0.75, 1.0, h));',
  '    float ramp = smoothstep(0.14, 0.78, h);',
  '    vec3 aCol1 = mix(vec3(0.10, 0.96, 0.62), vec3(0.18, 0.78, 0.98), smoothstep(0.0, 0.55, ramp));',
  '    aCol1 = mix(aCol1, vec3(0.58, 0.30, 0.96), smoothstep(0.45, 1.0, ramp));',
  '    vec3 aCol2 = mix(vec3(0.16, 0.90, 0.76), vec3(0.68, 0.28, 0.96), ramp);',
  '    col += (aCol1 * cur1 + aCol2 * cur2 * 0.72) * rays * shimmer * elevMask * 0.74 * uSkyFx.x;',
  '  }',
  '  vec4 na = textureCube(uCloud, uCloudA * d);',
  '  vec4 nb = textureCube(uCloud, uCloudB * d);',
  '  float dens = na.r * 0.62 + nb.g * 0.38 + (nb.b - 0.5) * 0.24;',
  '  float cloud = clamp((dens - uCloudP.x) * uCloudP.y, 0.0, 1.0);',
  '  cloud *= cloud * (3.0 - 2.0 * cloud) * uCloudP.z * smoothstep(-0.12, 0.22, h);',
  '  vec3 lightDir = uSkySun * uCloudP.w;',
  '  float toward = textureCube(uCloud, uCloudA * normalize(d + lightDir * 0.075)).r;',
  '  float bright = clamp((na.r - toward) * 8.5 + 0.55, 0.0, 1.0);',
  '  vec3 cc = mix(uCloudDark, uCloudLit, bright);',
  '  cc = mix(cc, uCloudLit, (1.0 - cloud) * 0.42);',
  '  cc += uGlow * (sd8 * 0.28);',
  '  cc = mix(cc, uHorizon, (1.0 - smoothstep(-0.08, 0.3, h)) * 0.45);',
  '  col = mix(col, cc, cloud);',
  '  if (uSkyP.x > 0.01) {',
  '    vec3 a = abs(d);',
  '    vec2 suv;',
  '    vec2 fOff;',
  '    if (a.x >= a.y && a.x >= a.z) {',
  '      suv = d.yz / max(0.0001, a.x);',
  '      fOff = d.x > 0.0 ? vec2(0.0, 0.0) : vec2(0.171875, 0.3125);',
  '    } else if (a.y >= a.z) {',
  '      suv = d.xz / max(0.0001, a.y);',
  '      fOff = d.y > 0.0 ? vec2(0.375, 0.109375) : vec2(0.546875, 0.421875);',
  '    } else {',
  '      suv = d.xy / max(0.0001, a.z);',
  '      fOff = d.z > 0.0 ? vec2(0.71875, 0.21875) : vec2(0.859375, 0.640625);',
  '    }',
  '    vec2 u01 = suv * 0.5 + 0.5;',
  '    vec2 g1 = u01 * 36.0;',
  '    vec4 sh1 = texture2D(uNoise, (floor(g1) + 0.5) * (1.0 / 128.0) + fOff);',
  '    float rad1 = mix(0.055, 0.13, fract(sh1.b * 13.7));',
  '    float core1 = smoothstep(rad1, rad1 * 0.12, length(fract(g1) - (0.22 + 0.56 * sh1.rg)));',
  '    float tw1 = 0.62 + 0.38 * sin(uSkyTime * (1.8 + sh1.a * 2.4) + sh1.a * 6.28318);',
  '    float br1 = smoothstep(0.83, 0.985, sh1.b) * core1 * tw1;',
  '    vec3 sCol = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.93, 0.78), sh1.r) * br1;',
  '    if (uSkyFx.w > 0.01) {',
  '      vec2 g2 = u01 * 60.0;',
  '      vec4 sh2 = texture2D(uNoise, (floor(g2) + 0.5) * (1.0 / 128.0) + fOff + vec2(0.2734375, 0.5390625));',
  '      float rad2 = mix(0.055, 0.12, fract(sh2.g * 17.3));',
  '      float core2 = smoothstep(rad2, rad2 * 0.12, length(fract(g2) - (0.22 + 0.56 * sh2.rb)));',
  '      float tw2 = 0.62 + 0.38 * sin(uSkyTime * (2.2 + sh2.a * 2.6) + sh2.a * 6.28318);',
  '      float br2 = smoothstep(0.84, 0.99, sh2.g) * core2 * tw2 * uSkyFx.w * 0.82;',
  '      sCol += mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.93, 0.78), sh2.r) * br2;',
  '    }',
  '    float starMask = smoothstep(-0.08, 0.22, h) * (1.0 - cloud);',
  '    if (uSkyFx.y > 0.01) starMask = 1.0 - cloud * 0.7;',
  '    col += sCol * (uSkyP.x * starMask);',
  '  }',
  '  if (uStyleMode > 0.5 || abs(uStyleP1.y - 1.0) > 0.02 || abs(uStyleP1.z) > 0.02 || abs(uStyleP2.x - 1.0) > 0.02) {',
  '    float lum = dot(col, vec3(0.299, 0.587, 0.114));',
  '    if (uStyleMode > 0.5 && uStyleMode < 1.5) {',
  '      vec3 cel = floor(col * 9.0 + 0.45) / 9.0;',
  '      col = mix(col, mix(vec3(lum), cel, 1.24), 0.72);',
  '    } else if (uStyleMode >= 1.5 && uStyleMode < 2.5) {',
  '      vec2 bp = mod(floor(gl_FragCoord.xy), 4.0);',
  '      vec2 bq = floor(bp * 0.5);',
  '      float bay = fract(bp.x * 0.5 + bp.y * bp.y * 0.75) + fract(bq.x * 0.5 + bq.y * bq.y * 0.75) * 0.25;',
  '      float lv = uStyleP2.w > 0.5 ? uStyleP2.w : 16.0;',
  '      col = floor(col * lv + (bay - 0.5) * 0.85) / lv;',
  '    } else if (uStyleMode >= 2.5 && uStyleMode < 3.5) {',
  '      vec2 bp = mod(floor(gl_FragCoord.xy), 4.0);',
  '      vec2 bq = floor(bp * 0.5);',
  '      float bay = fract(bp.x * 0.5 + bp.y * bp.y * 0.75) + fract(bq.x * 0.5 + bq.y * bq.y * 0.75) * 0.25;',
  '      float ql = clamp(floor((lum + (bay - 0.5) * 0.24) * 3.99), 0.0, 3.0);',
  '      vec3 g0 = vec3(0.059, 0.220, 0.059);',
  '      vec3 g1 = vec3(0.188, 0.384, 0.188);',
  '      vec3 g2 = vec3(0.545, 0.675, 0.059);',
  '      vec3 g3 = vec3(0.608, 0.737, 0.059);',
  '      col = ql < 0.5 ? g0 : (ql < 1.5 ? g1 : (ql < 2.5 ? g2 : g3));',
  '    } else if (uStyleMode >= 3.5 && uStyleMode < 4.5) {',
  '      float hb = 1.0 - smoothstep(0.0, 0.32, abs(h));',
  '      col = col * vec3(0.32, 0.22, 0.58) + vec3(0.75, 0.14, 0.68) * hb * 0.52 + vec3(0.08, 0.72, 0.92) * (1.0 - t) * 0.26;',
  '    } else if (uStyleMode >= 4.5 && uStyleMode < 5.5) {',
  '      col = mix(col, vec3(0.98, 0.94, 0.88), 0.26);',
  '    } else if (uStyleMode >= 5.5 && uStyleMode < 6.5) {',
  '      float nl = smoothstep(0.08, 0.92, lum);',
  '      col = mix(vec3(0.09, 0.10, 0.13), vec3(0.84, 0.87, 0.92), nl);',
  '    } else if (uStyleMode >= 6.5) {',
  '      col = mix(col, vec3(0.98, 0.82, 0.94), 0.28) + vec3(0.12, 0.08, 0.16) * (1.0 - t);',
  '    }',
  '    float gLum = dot(col, vec3(0.299, 0.587, 0.114));',
  '    if (uStyleMode < 2.5 || uStyleMode > 3.5) {',
  '      col = mix(vec3(gLum), col, uStyleP1.y);',
  '      col += vec3(uStyleP1.z * 0.14, uStyleP1.z * 0.04, -uStyleP1.z * 0.14);',
  '    }',
  '    col = clamp((col - 0.5) * max(0.5, uStyleP2.x) + 0.5, 0.0, 1.0);',
  '  }',
  "  gl_FragColor = vec4(col, 1.0);",
  "}",
].join('\n');

const AXIS_A = new THREE.Vector3(0.2, 1.0, 0.12).normalize();
const AXIS_B = new THREE.Vector3(-0.45, 0.8, 0.4).normalize();

export class SkyDome {
  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    this.uniforms = {
      uInvProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uSkySun: { value: new THREE.Vector3(-0.42, 0.76, 0.49).normalize() },
      uZenith: { value: new THREE.Vector3(0.16, 0.48, 0.72) },
      uHorizon: { value: new THREE.Vector3(0.58, 0.85, 0.86) },
      uGlow: { value: new THREE.Vector3(0.95, 0.82, 0.56) },
      uSkyP: { value: new THREE.Vector4(0, 0, 1, 0) },
      uNoise: { value: (this._starTex = getStarTexture()) },
      uSkyTime: { value: 0 },
      uCloud: { value: (this._cloudCube = getCloudCube()) },
      uCloudA: { value: new THREE.Matrix3() },
      uCloudB: { value: new THREE.Matrix3() },
      uCloudP: { value: new THREE.Vector4(0.55, 9, 1, 1) },
      uCloudLit: { value: new THREE.Vector3(1, 1, 1) },
      uCloudDark: { value: new THREE.Vector3(0.7, 0.78, 0.86) },
      uSkyFx: { value: new THREE.Vector4(0, 0, 0, 0) },
      uStyleMode: { value: 0 },
      uStyleP1: { value: new THREE.Vector4(0, 1, 0, 1) },
      uStyleP2: { value: new THREE.Vector4(1, 0, 0, 0) },
    };

    this.material = new THREE.ShaderMaterial({
      name: 'soulcode-sky',
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._aspect = 1.33;
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = 'soulcode-sky';
    this.mesh.onBeforeRender = (_r, _s, cam) => {
      if (cam) this.setCamera(cam, this._aspect);
    };

    this._m4 = new THREE.Matrix4();
    this._synProj = new THREE.PerspectiveCamera(58, 1.33, 0.1, 100);
    this._tmp = new THREE.Vector3();
    this._todTmp = new THREE.Vector3();
    this._fogCol = new THREE.Color();
    this.theme = 'forest';
    this.weather = 'clear';
    this.timeOfDay = null;
    this.styleMode = 0;
  }

  setStyle(modeIndex, contrast = 1, vignette = 0, glow = 0, posterize = 0, sat = 1, warmth = 0) {
    this.styleMode = Number(modeIndex) || 0;
    this.uniforms.uStyleMode.value = this.styleMode;
    this.uniforms.uStyleP1.value.set(0, Number.isFinite(Number(sat)) ? Number(sat) : 1, Number.isFinite(Number(warmth)) ? Number(warmth) : 0, 1);
    this.uniforms.uStyleP2.value.set(contrast, vignette, glow, posterize);
  }

  setCamera(camera, aspect) {
    const u = this.uniforms;
    if (Number.isFinite(aspect) && aspect > 0) this._aspect = aspect;
    if (camera && typeof camera.updateMatrixWorld === 'function') {
      camera.updateMatrixWorld();
    }
    if (camera && camera.isPerspectiveCamera) {
      if (camera.projectionMatrixInverse.elements[0] === 0 && typeof camera.updateProjectionMatrix === 'function') {
        camera.updateProjectionMatrix();
      }
      u.uInvProj.value.copy(camera.projectionMatrixInverse);
    } else {
      this._synProj.aspect = Math.max(0.25, this._aspect || 1.33);
      this._synProj.updateProjectionMatrix();
      u.uInvProj.value.copy(this._synProj.projectionMatrixInverse);
    }
    if (camera) u.uCamWorld.value.copy(camera.matrixWorld);
  }

  apply(theme, opts) {
    const o = opts || {};
    const time = Number.isFinite(o.time) ? o.time : 0;
    const weather = o.weather || 'clear';
    const tod = Number.isFinite(o.timeOfDay) ? o.timeOfDay : null;
    const skybox = typeof o.skybox === 'string' && SKYBOX_PALETTES[o.skybox] ? o.skybox : 'auto';
    this.theme = SKY_PALETTES[theme] ? theme : 'forest';
    this.weather = weather;
    this.timeOfDay = tod;
    this.skybox = skybox;

    const pal = skybox !== 'auto' ? SKYBOX_PALETTES[skybox] : SKY_PALETTES[this.theme];
    const u = this.uniforms;

    let cover = pal.cover;
    let stars = pal.stars;
    let sunDisc = pal.sunDisc;
    let moon = pal.moon;
    const fx = pal.fx || [0, 0, 0, 0];

    if (tod !== null && skybox === 'auto') {
      // Continuous 0..24h cycle (12 = noon, 0/24 = midnight)
      const angle = ((tod - 6) / 24) * Math.PI * 2;
      const elev = Math.sin(angle);
      const horiz = Math.cos(angle);
      u.uSkySun.value.set(-horiz * 0.85, elev, 0.52).normalize();
      let k = 0;
      while (k < TOD_KEYS.length - 2 && elev > TOD_KEYS[k + 1].at) k++;
      const ka = TOD_KEYS[k];
      const kb = TOD_KEYS[k + 1];
      let f = (elev - ka.at) / Math.max(0.001, kb.at - ka.at);
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      f = f * f * (3 - 2 * f);
      lerp3(u.uZenith.value, ka.zenith, kb.zenith, f);
      lerp3(u.uHorizon.value, ka.horizon, kb.horizon, f);
      lerp3(u.uGlow.value, ka.glow, kb.glow, f);
      lerp3(u.uCloudLit.value, ka.cloudLit, kb.cloudLit, f);
      lerp3(u.uCloudDark.value, ka.cloudDark, kb.cloudDark, f);
      stars = elev > 0.05 ? 0 : elev < -0.22 ? 0.95 : ((0.05 - elev) / 0.27) * 0.95;
      sunDisc = elev > -0.1 ? 1.0 : 0.0;
      moon = elev < 0.05 ? 0.95 : 0.0;
      u.uSkyFx.value.set(0, 0, elev > -0.12 && elev < 0.16 ? 0.45 : 0, 0);
    } else {
      u.uSkySun.value.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
      u.uZenith.value.set(pal.zenith[0], pal.zenith[1], pal.zenith[2]);
      u.uHorizon.value.set(pal.horizon[0], pal.horizon[1], pal.horizon[2]);
      u.uGlow.value.set(pal.glow[0], pal.glow[1], pal.glow[2]);
      u.uCloudLit.value.set(pal.cloudLit[0], pal.cloudLit[1], pal.cloudLit[2]);
      u.uCloudDark.value.set(pal.cloudDark[0], pal.cloudDark[1], pal.cloudDark[2]);
      u.uSkyFx.value.set(fx[0], fx[1], fx[2], fx[3]);
      if (tod !== null) {
        // Blend timeOfDay subtly into preset skyboxes while preserving preset atmosphere
        const angle = ((tod - 6) / 24) * Math.PI * 2;
        const elev = Math.sin(angle);
        const horiz = Math.cos(angle);
        let k = 0;
        while (k < TOD_KEYS.length - 2 && elev > TOD_KEYS[k + 1].at) k++;
        const ka = TOD_KEYS[k];
        const kb = TOD_KEYS[k + 1];
        let f = (elev - ka.at) / Math.max(0.001, kb.at - ka.at);
        f = f < 0 ? 0 : f > 1 ? 1 : f;
        f = f * f * (3 - 2 * f);
        const blend = 0.32;
        this._todTmp.set(-horiz * 0.85, elev, 0.52).normalize();
        u.uSkySun.value.lerp(this._todTmp, blend);
        if (u.uSkySun.value.lengthSq() > 1e-6) u.uSkySun.value.normalize();
        else u.uSkySun.value.copy(this._todTmp);
        lerp3(this._todTmp, ka.zenith, kb.zenith, f);
        u.uZenith.value.lerp(this._todTmp, blend);
        lerp3(this._todTmp, ka.horizon, kb.horizon, f);
        u.uHorizon.value.lerp(this._todTmp, blend);
        lerp3(this._todTmp, ka.glow, kb.glow, f);
        u.uGlow.value.lerp(this._todTmp, blend);
        lerp3(this._todTmp, ka.cloudLit, kb.cloudLit, f);
        u.uCloudLit.value.lerp(this._todTmp, blend);
        lerp3(this._todTmp, ka.cloudDark, kb.cloudDark, f);
        u.uCloudDark.value.lerp(this._todTmp, blend);
        const todStars = elev > 0.05 ? 0 : elev < -0.22 ? 0.95 : ((0.05 - elev) / 0.27) * 0.95;
        stars = stars + (todStars - stars) * blend;
      }
    }

    // Weather atmosphere modulation
    let overcast = 0;
    if (weather === 'rain') overcast = 0.72;
    else if (weather === 'snow') overcast = 0.58;
    else if (weather === 'fog') overcast = 0.65;
    else if (weather === 'stars') stars = Math.max(stars, 0.95);

    if (overcast > 0) {
      const lum = weather === 'snow' ? 0.72 : weather === 'fog' ? 0.62 : 0.36;
      this._tmp.set(lum * 0.88, lum * 0.94, lum);
      u.uZenith.value.lerp(this._tmp, overcast * 0.8);
      u.uHorizon.value.lerp(this._tmp, overcast * 0.75);
      u.uCloudLit.value.lerp(this._tmp, overcast * 0.65);
      u.uCloudDark.value.lerp(this._tmp, overcast * 0.8).multiplyScalar(1 - overcast * 0.25);
      u.uGlow.value.multiplyScalar(1 - overcast * 0.75);
      u.uSkyFx.value.multiplyScalar(1 - overcast * 0.65);
      cover = Math.min(0.95, cover + overcast * 0.5);
      sunDisc *= 1 - overcast * 0.85;
      stars *= 1 - overcast * 0.9;
    }

    u.uSkyP.value.set(stars, 0, sunDisc, moon);
    u.uSkyTime.value = time;

    const speed = this.theme === 'race' ? 0.022 : 0.011;
    u.uCloudA.value.setFromMatrix4(this._m4.makeRotationAxis(AXIS_A, time * speed));
    u.uCloudB.value.setFromMatrix4(this._m4.makeRotationAxis(AXIS_B, time * -speed * 1.45));
    const bySun = u.uSkySun.value.y > -0.1 ? 1 : -1;
    const cloudVis = (skybox === 'nebula' || (skybox === 'auto' && this.theme === 'space')) ? 0.22 : (skybox === 'aurora' ? 0.55 : 0.95);
    u.uCloudP.value.set(0.61 - cover * 0.27, 1 / (0.085 + cover * 0.06), cloudVis, bySun);

    // Sync lighting recommendation for Renderer (SkyDome uHorizon is in sRGB)
    this._fogCol.setRGB(u.uHorizon.value.x, u.uHorizon.value.y, u.uHorizon.value.z, THREE.SRGBColorSpace);
    return {
      sunDir: u.uSkySun.value,
      sunColor: pal.sunHex,
      sunIntensity: pal.sunInt * (1 - overcast * 0.45),
      hemiSky: pal.hemiSky,
      hemiGround: pal.hemiGround,
      hemiIntensity: pal.hemiInt * (1 - overcast * 0.15),
      fogColor: this._fogCol,
      fogDensity: weather === 'fog' ? 0.048 : weather === 'rain' ? 0.02 : 0.008,
    };
  }

  reupload() {
    if (this._cloudCube) {
      this._cloudCube.needsUpdate = true;
      const imgs = this._cloudCube.image;
      if (Array.isArray(imgs)) {
        for (let i = 0; i < imgs.length; i++) if (imgs[i]) imgs[i].needsUpdate = true;
      }
    }
    if (this._starTex) this._starTex.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    if (this._cloudCube) {
      const imgs = this._cloudCube.image;
      if (Array.isArray(imgs)) {
        for (let i = 0; i < imgs.length; i++) if (imgs[i] && typeof imgs[i].dispose === 'function') imgs[i].dispose();
      }
      this._cloudCube.dispose();
      this._cloudCube = null;
    }
    if (this._starTex) {
      this._starTex.dispose();
      this._starTex = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Canvas2D Sky Mirror (gradient, sun/moon, drifting clouds, twinkling stars)
// ---------------------------------------------------------------------------

function rgbCss(arr, alpha) {
  const r = Math.round(Math.min(1, Math.max(0, arr[0])) * 255);
  const g = Math.round(Math.min(1, Math.max(0, arr[1])) * 255);
  const b = Math.round(Math.min(1, Math.max(0, arr[2])) * 255);
  return alpha === undefined ? 'rgb(' + r + ',' + g + ',' + b + ')' : 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

export function drawSky2D(ctx, w, h, theme, opts) {
  const o = opts || {};
  const time = Number.isFinite(o.time) ? o.time : 0;
  const weather = o.weather || 'clear';
  const style = o.style || 'planetfolk';
  const skybox = typeof o.skybox === 'string' && SKYBOX_PALETTES[o.skybox] ? o.skybox : 'auto';
  const pal = skybox !== 'auto' ? SKYBOX_PALETTES[skybox] : (SKY_PALETTES[theme] || SKY_PALETTES.forest);

  let zCol = pal.zenith;
  let hCol = pal.horizon;
  let clCol = pal.cloudLit;
  if (style === 'gameboy') {
    zCol = [0.188, 0.384, 0.188];
    hCol = [0.545, 0.675, 0.059];
    clCol = [0.608, 0.737, 0.059];
  } else if (style === 'noir') {
    const zl = zCol[0] * 0.299 + zCol[1] * 0.587 + zCol[2] * 0.114;
    const hl = hCol[0] * 0.299 + hCol[1] * 0.587 + hCol[2] * 0.114;
    zCol = [zl * 0.72, zl * 0.74, zl * 0.78];
    hCol = [hl * 0.9, hl * 0.92, hl * 0.95];
    clCol = [0.88, 0.9, 0.93];
  } else if (style === 'neon') {
    zCol = [0.05, 0.04, 0.18];
    hCol = [0.34, 0.09, 0.42];
    clCol = [0.35, 0.88, 0.98];
  } else if (style === 'watercolor') {
    zCol = [zCol[0] * 0.78 + 0.21, zCol[1] * 0.78 + 0.19, zCol[2] * 0.78 + 0.17];
    hCol = [hCol[0] * 0.76 + 0.23, hCol[1] * 0.76 + 0.21, hCol[2] * 0.76 + 0.19];
    clCol = [0.98, 0.96, 0.92];
  } else if (style === 'dreamy') {
    zCol = [zCol[0] * 0.7 + 0.26, zCol[1] * 0.7 + 0.18, zCol[2] * 0.7 + 0.28];
    hCol = [0.98, 0.78, 0.88];
    clCol = [1, 0.92, 0.98];
  }

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, rgbCss(zCol));
  grad.addColorStop(1, rgbCss(hCol));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Special skybox atmosphere overlays in 2D
  if (skybox === 'sunset') {
    const ag = ctx.createLinearGradient(0, h * 0.55, 0, h);
    ag.addColorStop(0, 'rgba(255,148,88,0)');
    ag.addColorStop(0.65, 'rgba(255,112,78,0.28)');
    ag.addColorStop(1, 'rgba(255,176,102,0.18)');
    ctx.fillStyle = ag;
    ctx.fillRect(0, h * 0.55, w, h * 0.45);
  } else if (skybox === 'aurora') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let k = 0; k < 2; k++) {
      const ag = ctx.createLinearGradient(0, h * 0.06, 0, h * 0.48);
      ag.addColorStop(0, k === 0 ? 'rgba(130,72,245,0.02)' : 'rgba(60,210,245,0.02)');
      ag.addColorStop(0.55, k === 0 ? 'rgba(38,242,168,0.34)' : 'rgba(148,96,255,0.24)');
      ag.addColorStop(1, 'rgba(24,200,175,0)');
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.48);
      for (let i = 0; i <= 10; i++) {
        const px = (i / 10) * w;
        const py = h * (0.16 + k * 0.08) + Math.sin(i * 0.9 + time * (0.7 + k * 0.3) + k * 2) * h * 0.055;
        ctx.lineTo(px, py);
      }
      ctx.lineTo(w, h * 0.48);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (skybox === 'nebula') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const ng = ctx.createLinearGradient(0, h * 0.08, w, h * 0.65);
    ng.addColorStop(0, 'rgba(42,160,245,0.06)');
    ng.addColorStop(0.45, 'rgba(224,68,186,0.28)');
    ng.addColorStop(0.75, 'rgba(64,196,248,0.22)');
    ng.addColorStop(1, 'rgba(255,176,96,0.08)');
    ctx.fillStyle = ng;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Stars
  const stars = weather === 'stars' ? 1 : pal.stars;
  if (stars > 0.05) {
    const starCount = skybox === 'nebula' || skybox === 'midnight' ? 56 : 36;
    for (let i = 0; i < starCount; i++) {
      const sx = ((i * 197 + 53) % 1000) * 0.001 * w;
      const sy = ((i * 131 + 29) % 620) * 0.001 * h;
      const tw = 0.45 + 0.55 * Math.sin(time * 2.4 + i * 3.1);
      ctx.fillStyle = 'rgba(232,244,255,' + (stars * tw * 0.85).toFixed(2) + ')';
      ctx.fillRect(sx, sy, i % 4 === 0 ? 2.5 : 1.5, i % 4 === 0 ? 2.5 : 1.5);
    }
  }

  // Sun / Moon disc
  if (pal.sunDisc > 0.2 && weather !== 'rain') {
    const sx = w * 0.78;
    const sy = h * 0.18;
    ctx.fillStyle = 'rgba(255,245,204,' + (pal.sunDisc * 0.25).toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(sx, sy, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,250,224,' + (pal.sunDisc * 0.92).toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(sx, sy, 16, 0, Math.PI * 2);
    ctx.fill();
  } else if (pal.moon > 0.2) {
    const mx = w * 0.76;
    const my = h * 0.18;
    ctx.fillStyle = 'rgba(220,235,255,' + (pal.moon * 0.2).toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(mx, my, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(238,245,255,' + (pal.moon * 0.92).toFixed(2) + ')';
    ctx.beginPath();
    ctx.arc(mx, my, 13, 0, Math.PI * 2);
    ctx.fill();
  }

  // Drifting clouds
  if (theme !== 'space' && pal.cover > 0.1) {
    ctx.fillStyle = rgbCss(clCol, weather === 'rain' ? 0.34 : 0.24);
    for (let i = 0; i < 5; i++) {
      const cx = (((i * 230 + time * (10 + i * 3)) % (w + 180)) - 90);
      const cy = h * (0.1 + (i % 3) * 0.08);
      const cw = 68 + (i % 3) * 28;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, 16 + (i % 2) * 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
