// Planetfolk-inspired single-draw dynamic sky dome (sun/moon discs, horizon glow,
// precomputed seamless 3D FBM cloud CubeTexture, twinkling stars) + 2D canvas sky mirror.
// WebGL1 + Chrome 61 + Xbox One (SraKmd) safe: 1 draw call, zero GLSL noise compile stall, zero textureLod.

import * as THREE from 'three';

const CLOUD_FACE = 64;
const STAR_SIZE = 64;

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

let cachedCloudCube = null;
let cachedStarTex = null;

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
  if (cachedCloudCube) return cachedCloudCube;
  const faces = [];
  for (let f = 0; f < 6; f++) {
    const tex = new THREE.DataTexture(buildCloudFace(f, CLOUD_FACE), CLOUD_FACE, CLOUD_FACE, THREE.RGBAFormat, THREE.UnsignedByteType);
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
  cachedCloudCube = cube;
  return cube;
}

function getStarTexture() {
  if (cachedStarTex) return cachedStarTex;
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
  const tex = new THREE.DataTexture(data, STAR_SIZE, STAR_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedStarTex = tex;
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
  'varying highp vec3 vDir;',
  'void main() {',
  '  vec4 v = uInvProj * vec4(position.xy, 1.0, 1.0);',
  '  vDir = mat3(uCamWorld) * (v.xyz / v.w);',
  '  gl_Position = vec4(position.xy, 1.0, 1.0);',
  '}',
].join('\n');

const SKY_FRAG = [
  'precision mediump float;',
  'uniform vec3 uSkySun;',
  'uniform vec3 uZenith;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uGlow;',
  'uniform vec4 uSkyP;',
  'uniform sampler2D uNoise;',
  'uniform highp float uSkyTime;',
  'uniform samplerCube uCloud;',
  'uniform mat3 uCloudA;',
  'uniform mat3 uCloudB;',
  'uniform vec4 uCloudP;',
  'uniform vec3 uCloudLit;',
  'uniform vec3 uCloudDark;',
  'varying highp vec3 vDir;',
  'void main() {',
  '  highp vec3 d = normalize(vDir);',
  '  float h = d.y;',
  '  float t = smoothstep(-0.14, 0.78, h);',
  '  vec3 col = mix(uHorizon, uZenith, 1.0 - (1.0 - t) * (1.0 - t));',
  '  float sd = max(dot(d, uSkySun), 0.0);',
  '  float sd2 = sd * sd;',
  '  float sd8 = sd2 * sd2 * sd2 * sd2;',
  '  col += uGlow * (sd2 * sd * (1.0 - t) * 0.5 + sd8 * sd8 * 0.32);',
  '  col = mix(col, vec3(1.0, 0.97, 0.85), smoothstep(0.9985, 0.9993, sd) * uSkyP.z);',
  '  float md = max(dot(d, -uSkySun), 0.0);',
  '  float m8 = md * md; m8 *= m8; m8 *= m8;',
  '  col += vec3(0.48, 0.56, 0.82) * (m8 * m8 * 0.35 * uSkyP.w);',
  '  col = mix(col, vec3(0.93, 0.96, 1.0), smoothstep(0.9988, 0.9995, md) * uSkyP.w);',
  '  vec4 na = textureCube(uCloud, uCloudA * d);',
  '  vec4 nb = textureCube(uCloud, uCloudB * d);',
  '  float dens = na.r * 0.62 + nb.g * 0.38 + (nb.b - 0.5) * 0.24;',
  '  float cloud = clamp((dens - uCloudP.x) * uCloudP.y, 0.0, 1.0);',
  '  cloud *= cloud * (3.0 - 2.0 * cloud) * uCloudP.z * smoothstep(-0.12, 0.22, h);',
  '  highp vec3 lightDir = uSkySun * uCloudP.w;',
  '  float toward = textureCube(uCloud, uCloudA * normalize(d + lightDir * 0.075)).r;',
  '  float bright = clamp((na.r - toward) * 8.5 + 0.55, 0.0, 1.0);',
  '  vec3 cc = mix(uCloudDark, uCloudLit, bright);',
  '  cc = mix(cc, uCloudLit, (1.0 - cloud) * 0.42);',
  '  cc += uGlow * (sd8 * 0.28);',
  '  cc = mix(cc, uHorizon, (1.0 - smoothstep(-0.08, 0.3, h)) * 0.45);',
  '  col = mix(col, cc, cloud);',
  '  if (uSkyP.x > 0.01) {',
  '    highp vec3 a = abs(d);',
  '    highp vec2 uv = a.x > a.y && a.x > a.z ? d.yz / max(0.001, a.x) : (a.y > a.z ? d.xz / max(0.001, a.y) : d.xy / max(0.001, a.z));',
  '    vec4 n = texture2D(uNoise, uv * 1.45 + a.zx * 0.33);',
  '    float star = smoothstep(0.965, 1.0, n.b) * (0.55 + 0.45 * sin(uSkyTime * 2.2 + n.a * 42.0));',
  '    col += vec3(0.9, 0.95, 1.0) * (star * uSkyP.x * smoothstep(-0.08, 0.22, h) * (1.0 - cloud));',
  '  }',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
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
      uNoise: { value: getStarTexture() },
      uSkyTime: { value: 0 },
      uCloud: { value: getCloudCube() },
      uCloudA: { value: new THREE.Matrix3() },
      uCloudB: { value: new THREE.Matrix3() },
      uCloudP: { value: new THREE.Vector4(0.55, 9, 1, 1) },
      uCloudLit: { value: new THREE.Vector3(1, 1, 1) },
      uCloudDark: { value: new THREE.Vector3(0.7, 0.78, 0.86) },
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

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = 'soulcode-sky';

    this._m4 = new THREE.Matrix4();
    this._synProj = new THREE.PerspectiveCamera(58, 1.33, 0.1, 100);
    this._tmp = new THREE.Vector3();
    this._fogCol = new THREE.Color();
    this.theme = 'forest';
    this.weather = 'clear';
    this.timeOfDay = null;
  }

  setCamera(camera, aspect) {
    const u = this.uniforms;
    if (camera && camera.isPerspectiveCamera) {
      u.uInvProj.value.copy(camera.projectionMatrixInverse);
    } else {
      this._synProj.aspect = Math.max(0.25, aspect || 1.33);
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
    this.theme = SKY_PALETTES[theme] ? theme : 'forest';
    this.weather = weather;
    this.timeOfDay = tod;

    const pal = SKY_PALETTES[this.theme];
    const u = this.uniforms;

    let cover = pal.cover;
    let stars = pal.stars;
    let sunDisc = pal.sunDisc;
    let moon = pal.moon;

    if (tod !== null) {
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
    } else {
      u.uSkySun.value.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
      u.uZenith.value.set(pal.zenith[0], pal.zenith[1], pal.zenith[2]);
      u.uHorizon.value.set(pal.horizon[0], pal.horizon[1], pal.horizon[2]);
      u.uGlow.value.set(pal.glow[0], pal.glow[1], pal.glow[2]);
      u.uCloudLit.value.set(pal.cloudLit[0], pal.cloudLit[1], pal.cloudLit[2]);
      u.uCloudDark.value.set(pal.cloudDark[0], pal.cloudDark[1], pal.cloudDark[2]);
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
    u.uCloudP.value.set(0.61 - cover * 0.27, 1 / (0.085 + cover * 0.06), this.theme === 'space' ? 0.25 : 0.95, bySun);

    // Sync lighting recommendation for Renderer
    this._fogCol.setRGB(u.uHorizon.value.x, u.uHorizon.value.y, u.uHorizon.value.z);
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
    if (cachedCloudCube) {
      cachedCloudCube.needsUpdate = true;
      const imgs = cachedCloudCube.image;
      if (Array.isArray(imgs)) {
        for (let i = 0; i < imgs.length; i++) if (imgs[i]) imgs[i].needsUpdate = true;
      }
    }
    if (cachedStarTex) cachedStarTex.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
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
  const pal = SKY_PALETTES[theme] || SKY_PALETTES.forest;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, rgbCss(pal.zenith));
  grad.addColorStop(1, rgbCss(pal.horizon));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Stars
  const stars = weather === 'stars' ? 1 : pal.stars;
  if (stars > 0.05) {
    for (let i = 0; i < 36; i++) {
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
    ctx.fillStyle = rgbCss(pal.cloudLit, weather === 'rain' ? 0.34 : 0.24);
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
