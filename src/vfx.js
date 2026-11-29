// Pooled 3D (single-draw InstancedBufferGeometry) & 2D VFX system:
// bursts, trails, weather (rain/snow/fog/stars), Xbox blob shadows,
// trauma^2 camera shake, screen flash, hitstop, and pooled floating numbers.
// WebGL1 + Chrome 61 safe: zero flat varyings, auto-hides when active count is 0.

import * as THREE from 'three';

const KEPT = 128; // persistent slots: soft ground blob shadows & ground auras
const SHORT = 1024; // ring-buffer short-lived particles + weather
const TOTAL = KEPT + SHORT;
const MAX_FLOAT_TEXT = 24;

const FACE_CAMERA = 0;
const FACE_GROUND = 1;
const FACE_STREAK = 2;

const SHAPE_SOFT = 0;
const SHAPE_RING = 1;
const SHAPE_HEART = 2;
const SHAPE_STAR = 3;
const SHAPE_DOT = 4;
const SHAPE_SPARKLE = 5;
const SHAPE_PETAL = 6;
const SHAPE_SQUARE = 7;

export const VFX_SHAPE_INDEX = {
  soft: SHAPE_SOFT,
  ring: SHAPE_RING,
  heart: SHAPE_HEART,
  star: SHAPE_STAR,
  circle: SHAPE_DOT,
  sparkle: SHAPE_SPARKLE,
  petal: SHAPE_PETAL,
  square: SHAPE_SQUARE,
};

export const VFX_PRESET_DEFS = {
  fire:      { preset: 'fire',      shape: 'soft',    blend: 'glow',  trigger: 'always',    color: '#ff9e3b', colorEnd: '#ff3b24', rate: 26, speed: 2.8, size: 0.34, sizeEnd: 0.06, life: 0.72, gravity: -2.2, wind: 0.2,  swirl: 1.4, spread: 0.45 },
  sparkle:   { preset: 'sparkle',   shape: 'sparkle', blend: 'glow',  trigger: 'always',    color: '#9ef7ff', colorEnd: '#ffd978', rate: 14, speed: 1.5, size: 0.24, sizeEnd: 0.03, life: 0.85, gravity: -0.4, wind: 0.0,  swirl: 2.2, spread: 0.9 },
  sakura:    { preset: 'sakura',    shape: 'petal',   blend: 'soft',  trigger: 'always',    color: '#ffc4dc', colorEnd: '#ff8fb8', rate: 10, speed: 1.1, size: 0.22, sizeEnd: 0.16, life: 2.4,  gravity: 0.65, wind: 1.2,  swirl: 1.8, spread: 1.4 },
  hearts:    { preset: 'hearts',    shape: 'heart',   blend: 'soft',  trigger: 'onTalk',    color: '#ff82ab', colorEnd: '#ffc6de', rate: 14, speed: 2.1, size: 0.28, sizeEnd: 0.08, life: 1.15, gravity: -1.4, wind: 0.1,  swirl: 1.2, spread: 0.7 },
  rain:      { preset: 'rain',      shape: 'soft',    blend: 'soft',  trigger: 'always',    color: '#a8dcff', colorEnd: '#5aa6e8', rate: 36, speed: 7.5, size: 0.28, sizeEnd: 0.22, life: 0.8,  gravity: 8.0,  wind: -0.6, swirl: 0.0, spread: 1.6 },
  snow:      { preset: 'snow',      shape: 'circle',  blend: 'soft',  trigger: 'always',    color: '#ffffff', colorEnd: '#ccebff', rate: 18, speed: 0.9, size: 0.15, sizeEnd: 0.10, life: 2.8,  gravity: 0.55, wind: 0.45, swirl: 1.1, spread: 1.8 },
  magic:     { preset: 'magic',     shape: 'star',    blend: 'glow',  trigger: 'always',    color: '#c48aff', colorEnd: '#68f2ff', rate: 18, speed: 2.2, size: 0.24, sizeEnd: 0.04, life: 1.05, gravity: -0.6, wind: 0.0,  swirl: 3.4, spread: 0.8 },
  confetti:  { preset: 'confetti',  shape: 'square',  blend: 'solid', trigger: 'onCollect', color: '#ffd94d', colorEnd: '#ff6ba8', rate: 28, speed: 4.6, size: 0.18, sizeEnd: 0.14, life: 1.3,  gravity: 5.5,  wind: 0.3,  swirl: 2.6, spread: 1.1 },
  smoke:     { preset: 'smoke',     shape: 'soft',    blend: 'soft',  trigger: 'always',    color: '#dce8f0', colorEnd: '#7f93a3', rate: 12, speed: 1.4, size: 0.30, sizeEnd: 0.75, life: 1.45, gravity: -0.9, wind: 0.5,  swirl: 0.8, spread: 0.4 },
  bubbles:   { preset: 'bubbles',   shape: 'ring',    blend: 'soft',  trigger: 'always',    color: '#b8f7ff', colorEnd: '#79d2ff', rate: 12, speed: 1.8, size: 0.18, sizeEnd: 0.32, life: 1.5,  gravity: -1.1, wind: 0.2,  swirl: 1.5, spread: 0.8 },
  shockwave: { preset: 'shockwave', shape: 'ring',    blend: 'glow',  trigger: 'onHit',     color: '#7ef2ff', colorEnd: '#ffffff', rate: 6,  speed: 0.5, size: 0.35, sizeEnd: 1.9,  life: 0.55, gravity: 0.0,  wind: 0.0,  swirl: 0.0, spread: 0.15 },
  portal:    { preset: 'portal',    shape: 'star',    blend: 'glow',  trigger: 'always',    color: '#a98bff', colorEnd: '#5cf2ff', rate: 20, speed: 1.8, size: 0.26, sizeEnd: 0.05, life: 1.25, gravity: -0.2, wind: 0.0,  swirl: 4.5, spread: 0.9 },
};

export function normalizeVfxConfig(raw, assets) {
  if (!raw) return null;
  let obj = typeof raw === 'string' ? { preset: raw } : raw;
  if (!obj || obj.preset === 'none') return null;
  if (obj.assetId) {
    const found = Array.isArray(assets) ? assets.find((a) => a && a.id === obj.assetId && a.kind === 'vfx' && a.vfx) : null;
    if (!found) return null;
    obj = Object.assign({}, found.vfx, { trigger: obj.trigger || found.vfx.trigger });
  }
  const hasOwn = Object.prototype.hasOwnProperty;
  const presetKey = (typeof obj.preset === 'string' && hasOwn.call(VFX_PRESET_DEFS, obj.preset)) ? obj.preset : 'sparkle';
  const base = VFX_PRESET_DEFS[presetKey] || VFX_PRESET_DEFS.sparkle;
  const n = (v, fb, lo, hi) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fb;
  };
  return {
    preset: presetKey,
    shape: (typeof obj.shape === 'string' && hasOwn.call(VFX_SHAPE_INDEX, obj.shape)) ? obj.shape : base.shape,
    blend: obj.blend === 'glow' || obj.blend === 'soft' || obj.blend === 'solid' ? obj.blend : base.blend,
    trigger: obj.trigger || base.trigger || 'always',
    color: typeof obj.color === 'string' && /^#[0-9a-f]{6}$/i.test(obj.color) ? obj.color : base.color,
    colorEnd: typeof obj.colorEnd === 'string' && /^#[0-9a-f]{6}$/i.test(obj.colorEnd) ? obj.colorEnd : base.colorEnd,
    rate: n(obj.rate, base.rate, 0, 80),
    speed: n(obj.speed, base.speed, 0, 16),
    size: n(obj.size, base.size, 0.04, 2),
    sizeEnd: n(obj.sizeEnd, base.sizeEnd, 0, 2),
    life: n(obj.life, base.life, 0.15, 4),
    gravity: n(obj.gravity, base.gravity, -12, 12),
    wind: n(obj.wind, base.wind, -8, 8),
    swirl: n(obj.swirl, base.swirl, -6, 6),
    spread: n(obj.spread, base.spread, 0, 3),
  };
}

const VFX_VERT = [
  'attribute vec4 aA;', // xyz start pos, w sizeStart
  'attribute vec4 aB;', // xyz vel, w bornTime
  'attribute vec4 aC;', // rgb colorStart, w cover (0=glow, 1=solid)
  'attribute vec4 aD;', // x life (0=kept), y code (face*8+shape), z gravity, w flicker
  'attribute vec4 aE;', // rgb colorEnd, w sizeEnd
  'attribute vec4 aF;', // x wind, y swirl, z spin, w drag
  'uniform highp float uTime;',
  'varying vec2 vUv;',
  'varying vec4 vCol;',
  'varying float vShape;',
  'varying float vCover;',
  'void main() {',
  '  float life = aD.x;',
  '  float t = life > 0.0 ? (uTime - aB.w) : 0.0;',
  '  float age = life > 0.0 ? clamp(t / max(life, 0.001), 0.0, 1.001) : 0.0;',
  '  float code = floor(aD.y + 0.5);',
  '  float face = floor(code / 8.0);',
  '  vShape = code - face * 8.0;',
  '  vec3 vel = aB.xyz;',
  '  if (life <= 0.0) t = 0.0;',
  '  vec3 p = aA.xyz;',
  '  if (face < 0.5 || face > 1.5) {',
  '    float damp = max(0.35, 1.0 - min(0.6, aF.w * age));',
  '    vec3 lin = vel * (t * damp);',
  '    float sw = aF.y * t;',
  '    float cs = cos(sw);',
  '    float sn = sin(sw);',
  '    vec2 rotXZ = vec2(lin.x * cs - lin.z * sn, lin.x * sn + lin.z * cs);',
  '    p = aA.xyz + vec3(rotXZ.x, lin.y, rotXZ.y) + vec3(aF.x * 0.5 * t * t, -0.5 * aD.z * t * t, 0.0);',
  '  }',
  '  float size = life > 0.0 ? mix(aA.w, aE.w, age) : aA.w;',
  '  float fade = 1.0;',
  '  if (life > 0.0) {',
  '    fade = smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.55, 1.0, age));',
  '    if (vShape > 0.5 && vShape < 1.5 && aE.w <= aA.w + 0.01) size *= 0.2 + 0.8 * age;',
  '    if (age < 0.0 || age > 1.0) fade = 0.0;',
  '  }',
  '  fade *= 1.0 - aD.w * (0.5 + 0.5 * sin(uTime * 6.5 + aB.w * 15.0 + aA.x * 3.0));',
  '  vec2 c = position.xy;',
  '  float sp = aF.z * t;',
  '  float spC = cos(sp);',
  '  float spS = sin(sp);',
  '  vec2 uvR = vec2(c.x * spC - c.y * spS, c.x * spS + c.y * spC);',
  '  vec4 mv;',
  '  if (face > 0.5 && face < 1.5) {',
  '    float nLen = length(vel);',
  '    vec3 gUp = nLen > 0.01 ? (vel / nLen) : vec3(0.0, 1.0, 0.0);',
  '    vec3 gRef = abs(gUp.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);',
  '    vec3 gT = normalize(cross(gRef, gUp));',
  '    vec3 gB = cross(gUp, gT);',
  '    mv = viewMatrix * vec4(p + gUp * 0.03 + (gT * c.x + gB * c.y) * size, 1.0);',
  '  } else if (face > 1.5) {',
  '    vec3 axis = normalize(vel - vec3(0.0, aD.z * t, 0.0) + vec3(0.0001));',
  '    vec3 toCam = normalize(cameraPosition - p);',
  '    vec3 side = normalize(cross(axis, toCam) + vec3(0.0001));',
  '    mv = viewMatrix * vec4(p + axis * (c.y * size) + side * (c.x * size * 0.08), 1.0);',
  '  } else {',
  '    mv = viewMatrix * vec4(p, 1.0);',
  '    float vDist = max(0.05, -mv.z);',
  '    float effSize = min(size, vDist * 0.24);',
  '    fade *= smoothstep(0.35, 1.25, vDist);',
  '    mv.xy += c * effSize;',
  '  }',
  '  vUv = (face > 0.5) ? c : uvR;',
  '  vec3 rgb = mix(aC.rgb, aE.rgb, age);',
  '  vCol = vec4(rgb, fade);',
  '  vCover = aC.a;',
  '  gl_Position = (fade > 0.002 && size > 0.001) ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);',
  '}',
].join('\n');

const VFX_FRAG = [
  'precision mediump float;',
  'varying vec2 vUv;',
  'varying vec4 vCol;',
  'varying float vShape;',
  'varying float vCover;',
  'void main() {',
  '  float r2 = dot(vUv, vUv);',
  '  float a = 0.0;',
  '  if (vShape < 0.5) {',
  '    a = max(0.0, 1.0 - r2);',
  '    a *= a;',
  '  } else if (vShape < 1.5) {',
  '    float r = sqrt(r2);',
  '    a = smoothstep(0.55, 0.76, r) * (1.0 - smoothstep(0.84, 1.0, r));',
  '  } else if (vShape < 2.5) {',
  '    vec2 q = vec2(abs(vUv.x), vUv.y * 1.15 + 0.2);',
  '    float d = length(q - vec2(0.3, 0.32)) - 0.36;',
  '    d = min(d, max(q.x + q.y * 0.9 - 0.45, -q.y - 0.75));',
  '    a = 1.0 - smoothstep(-0.06, 0.04, d);',
  '  } else if (vShape < 3.5) {',
  '    vec2 q = abs(vUv);',
  '    a = max(0.0, 1.0 - (q.x * q.y * 20.0 + r2 * 0.85));',
  '    a *= a;',
  '  } else if (vShape < 4.5) {',
  '    a = 1.0 - smoothstep(0.55, 0.95, r2);',
  '  } else if (vShape < 5.5) {',
  '    vec2 q = abs(vUv);',
  '    float crossS = max(0.0, 1.0 - min(q.x * 5.0 + q.y * 0.9, q.y * 5.0 + q.x * 0.9));',
  '    a = clamp(crossS * crossS + max(0.0, 1.0 - r2 * 3.0) * 0.6, 0.0, 1.0);',
  '  } else if (vShape < 6.5) {',
  '    vec2 q = vec2(vUv.x * 1.5, vUv.y * 0.9 + 0.05);',
  '    a = 1.0 - smoothstep(0.45, 0.82, dot(q, q));',
  '  } else {',
  '    vec2 q = abs(vUv);',
  '    a = (q.x < 0.72 && q.y < 0.72) ? 1.0 : 0.0;',
  '  }',
  '  float finalA = a * vCol.a;',
  '  gl_FragColor = vec4(vCol.rgb * finalA, finalA * vCover);',
  '}',
].join('\n');

function parseHex(hex) {
  if (typeof hex === 'number') {
    return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
  }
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
  return [0.45, 0.92, 1.0];
}

export class VfxSystem {
  constructor(mode) {
    this.mode = mode === '2d' ? '2d' : '3d';
    this.clock = 0;
    this.cursor = 0;
    this.activeUntil = -1;
    this.keptCount = 0;
    this.density = 1;

    // Screen feel state
    this.trauma = 0;
    this.shakeDecay = 2.6;
    this.flashColor = '#ff4d6d';
    this.flashAlpha = 0;
    this.flashTimer = 0;
    this.flashDuration = 0.22;
    this.hitstopTimer = 0;

    // Pooled floating numbers
    this.floats = [];
    // 2D particle ring mirror
    this.particles2d = [];
    this._weatherAcc = 0;
    this._emitState = new WeakMap();

    if (this.mode === '3d') {
      this._init3d();
    }
  }

  _init3d() {
    this.a = new Float32Array(TOTAL * 4);
    this.b = new Float32Array(TOTAL * 4);
    this.c = new Float32Array(TOTAL * 4);
    this.d = new Float32Array(TOTAL * 4);
    this.e = new Float32Array(TOTAL * 4);
    this.f = new Float32Array(TOTAL * 4);
    this.lo = TOTAL;
    this.hi = -1;

    for (let i = 0; i < TOTAL; i++) {
      this.d[i * 4] = 1;
      this.b[i * 4 + 3] = -1e5;
    }

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

    const names = ['aA', 'aB', 'aC', 'aD', 'aE', 'aF'];
    const arrays = [this.a, this.b, this.c, this.d, this.e, this.f];
    this.attrs = [];
    for (let i = 0; i < 6; i++) {
      const attr = new THREE.InstancedBufferAttribute(arrays[i], 4);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(names[i], attr);
      this.attrs.push(attr);
    }
    geo.instanceCount = TOTAL;
    this.geometry = geo;

    this.uniforms = { uTime: { value: 0 } };
    this.material = new THREE.ShaderMaterial({
      name: 'soulcode-vfx',
      vertexShader: VFX_VERT,
      fragmentShader: VFX_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 900;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false; // stays hidden when 0 particles/shadows are active!
    this.mesh.name = 'soulcode-vfx';
  }

  _touch(slot) {
    if (slot < this.lo) this.lo = slot;
    if (slot > this.hi) this.hi = slot;
  }

  _write(slot, x, y, z, size, vx, vy, vz, born, r, g, bl, cover, life, code, gravity, flicker, r2, g2, b2, sizeEnd, wind, swirl, spin, drag) {
    if (!this.a) return;
    const o = slot * 4;
    this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = size;
    this.b[o] = vx; this.b[o + 1] = vy; this.b[o + 2] = vz; this.b[o + 3] = born;
    this.c[o] = r; this.c[o + 1] = g; this.c[o + 2] = bl; this.c[o + 3] = cover;
    this.d[o] = life; this.d[o + 1] = code; this.d[o + 2] = gravity; this.d[o + 3] = flicker;
    this.e[o] = r2 !== undefined ? r2 : r;
    this.e[o + 1] = g2 !== undefined ? g2 : g;
    this.e[o + 2] = b2 !== undefined ? b2 : bl;
    this.e[o + 3] = sizeEnd !== undefined ? sizeEnd : size;
    this.f[o] = wind || 0;
    this.f[o + 1] = swirl || 0;
    this.f[o + 2] = spin || 0;
    this.f[o + 3] = drag || 0;
    this._touch(slot);
  }

  /** Updates Xbox/low-end blob shadows into KEPT slots (0..KEPT-1) in 1 draw call. */
  setShadows(list) {
    if (!this.a) return;
    const prev = this.keptCount;
    const n = Array.isArray(list) ? Math.min(KEPT, list.length) : 0;
    for (let i = 0; i < n; i++) {
      const s = list[i];
      const up = s.up || s._up || null;
      const ux = up ? (up.x || 0) : (s.nx || 0);
      const uy = up ? (up.y || 0) : (s.ny || 0);
      const uz = up ? (up.z || 0) : (s.nz || 0);
      this._write(i, s.x, s.y || 0, s.z, s.radius || 0.5, ux, uy, uz, 0, 0.02, 0.03, 0.08, s.alpha || 0.34, 0, FACE_GROUND * 8 + SHAPE_SOFT, 0, 0);
    }
    for (let i = n; i < prev; i++) {
      this._write(i, 0, -999, 0, 0, 0, 0, 0, -1e5, 0, 0, 0, 0, 1, 0, 0, 0);
    }
    this.keptCount = n;
  }

  emit(x, y, z, vx, vy, vz, size, color, cover, life, gravity, face, shape, flicker, bright, extra) {
    const rgb = parseHex(color);
    const ex = extra || null;
    const rgb2 = ex && ex.colorEnd ? parseHex(ex.colorEnd) : rgb;
    const br = bright === undefined ? 1 : bright;
    const f = face === undefined ? FACE_CAMERA : face;
    const sh = shape === undefined ? SHAPE_SOFT : shape;
    const fl = flicker || 0;
    const end = this.clock + life;
    if (end > this.activeUntil) this.activeUntil = end;

    if (this.mode === '3d') {
      const slot = KEPT + this.cursor;
      this.cursor = (this.cursor + 1) % SHORT;
      this._write(
        slot, x, y, z, size, vx, vy, vz, this.clock,
        rgb[0] * br, rgb[1] * br, rgb[2] * br, cover, life, f * 8 + sh, gravity, fl,
        rgb2[0] * br, rgb2[1] * br, rgb2[2] * br, ex && ex.sizeEnd !== undefined ? ex.sizeEnd : size,
        ex && ex.wind ? ex.wind : 0, ex && ex.swirl ? ex.swirl : 0, ex && ex.spin ? ex.spin : 0, ex && ex.drag ? ex.drag : 0
      );
    } else {
      if (this.particles2d.length >= 256) this.particles2d.shift();
      this.particles2d.push({
        x, y, z, vx, vy, vz, size, sizeEnd: ex && ex.sizeEnd !== undefined ? ex.sizeEnd : size,
        color: typeof color === 'string' ? color : '#74ecff',
        colorEnd: ex && ex.colorEnd ? ex.colorEnd : (typeof color === 'string' ? color : '#74ecff'),
        cover, life, maxLife: life, gravity, shape: sh, face: f,
        wind: ex && ex.wind ? ex.wind : 0,
        swirl: ex && ex.swirl ? ex.swirl : 0,
        spin: ex && ex.spin ? ex.spin : 0,
      });
    }
  }

  emitPreset(rawCfg, x, y, z, scale = 1, assets = null, countOverride = null) {
    const cfg = normalizeVfxConfig(rawCfg, assets);
    if (!cfg) return;
    const count = countOverride || Math.max(1, Math.round(cfg.rate * 0.45 * this.density));
    const sh = VFX_SHAPE_INDEX[cfg.shape] !== undefined ? VFX_SHAPE_INDEX[cfg.shape] : SHAPE_SPARKLE;
    const face = cfg.preset === 'shockwave' ? FACE_GROUND : (cfg.preset === 'rain' ? FACE_STREAK : FACE_CAMERA);
    const cover = cfg.blend === 'glow' ? 0.0 : (cfg.blend === 'solid' ? 0.95 : 0.65);
    const br = cfg.blend === 'glow' ? 1.35 : 1.0;

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * cfg.spread * 0.65 * scale;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const py = y + 0.35 * scale + (cfg.preset === 'rain' || cfg.preset === 'snow' || cfg.preset === 'sakura' ? 1.6 * scale : Math.random() * 0.4 * scale);
      let vx = (Math.random() - 0.5) * cfg.speed * 0.7;
      let vz = (Math.random() - 0.5) * cfg.speed * 0.7;
      let vy = cfg.preset === 'rain' || cfg.preset === 'snow' || cfg.preset === 'sakura'
        ? -Math.abs(cfg.speed) * (0.4 + Math.random() * 0.4)
        : cfg.speed * (0.35 + Math.random() * 0.65);
      if (cfg.preset === 'shockwave') {
        vx = 0; vy = 0; vz = 0;
      }
      this.emit(
        px, py, pz, vx, vy, vz,
        cfg.size * scale * (0.8 + Math.random() * 0.4),
        cfg.color, cover, cfg.life * (0.75 + Math.random() * 0.45), cfg.gravity,
        face, sh, cfg.blend === 'glow' ? 0.25 : 0, br,
        {
          colorEnd: cfg.colorEnd,
          sizeEnd: cfg.sizeEnd * scale,
          wind: cfg.wind,
          swirl: cfg.swirl,
          spin: sh === SHAPE_STAR || sh === SHAPE_SPARKLE || sh === SHAPE_PETAL || sh === SHAPE_SQUARE ? (Math.random() - 0.5) * 4.5 : 0,
          drag: 0.2,
        }
      );
    }
  }

  stepObjectEmitters(dt, objects, assets) {
    if (!Array.isArray(objects) || !objects.length) return;
    const assetsLen = Array.isArray(assets) ? assets.length : 0;
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (!o || o.removed || o.visible === false || !o.vfx || typeof o !== 'object') continue;
      let st = this._emitState.get(o);
      if (!st || st.vfxRef !== o.vfx || st.assetsRef !== assets || st.assetsLen !== assetsLen) {
        st = {
          vfxRef: o.vfx,
          assetsRef: assets,
          assetsLen,
          cfg: normalizeVfxConfig(o.vfx, assets),
          acc: st ? st.acc : 0,
        };
        this._emitState.set(o, st);
      }
      const cfg = st.cfg;
      if (!cfg || (cfg.trigger && cfg.trigger !== 'always') || cfg.rate <= 0) continue;
      st.acc = Math.min(8, st.acc + dt * cfg.rate * this.density);
      const stepN = Math.min(8, Math.floor(st.acc));
      if (stepN > 0) {
        st.acc -= stepN;
        this.emitPreset(cfg, o.x, (o.y || 0) + 0.3 * (o.scale || 1), o.z, o.scale || 1, assets, stepN);
      }
    }
  }

  triggerObjectVfx(trigger, obj, assets) {
    if (!obj || !obj.vfx) return false;
    const cfg = normalizeVfxConfig(obj.vfx, assets);
    if (!cfg || (cfg.trigger || 'always') !== trigger) return false;
    this.emitPreset(cfg, obj.x, (obj.y || 0) + 0.45 * (obj.scale || 1), obj.z, obj.scale || 1, assets, Math.max(6, Math.round(cfg.rate * 0.85)));
    return true;
  }

  ring(x, y, z, radius, color, life, up) {
    const ux = up ? (up.x || 0) : 0;
    const uy = up ? (up.y || 0) : 0;
    const uz = up ? (up.z || 0) : 0;
    this.emit(x, y, z, ux, uy, uz, radius || 0.9, color || '#80eeff', 0.2, life || 0.55, 0, FACE_GROUND, SHAPE_RING, 0, 1.2);
  }

  burst(kind, x, y, z, color, count) {
    const col = color || '#74ecff';
    const base = count || (kind === 'explode' ? 24 : kind === 'merge' ? 20 : kind === 'hurt' ? 16 : 12);
    const n = Math.max(1, Math.round(base * this.density));

    if (kind === 'collect' || kind === 'merge' || kind === 'unlock' || kind === 'parry') {
      this.ring(x, Math.max(0.05, y - 0.25), z, kind === 'merge' ? 1.4 : 0.95, col, 0.5);
    }

    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (kind === 'explode' ? 3.8 : kind === 'parry' ? 3.2 : 2.1) * (0.45 + Math.random() * 0.85);
      const vx = Math.cos(a) * sp;
      const vz = Math.sin(a) * sp;
      const vy = (kind === 'jump' || kind === 'dash' ? 1.1 : 2.6) + Math.random() * 2.2;
      if (kind === 'collect' || kind === 'sparkle' || kind === 'merge') {
        this.emit(x, y, z, vx, vy, vz, 0.14 + Math.random() * 0.12, col, 0.05, 0.55 + Math.random() * 0.4, 4.2, FACE_CAMERA, SHAPE_STAR, 0.5, 1.5);
      } else if (kind === 'hurt' || kind === 'heart') {
        this.emit(x, y, z, vx * 0.8, vy, vz * 0.8, 0.18 + Math.random() * 0.08, col, 0.85, 0.65 + Math.random() * 0.35, 3.5, FACE_CAMERA, kind === 'heart' ? SHAPE_HEART : SHAPE_DOT, 0, 1.1);
      } else if (kind === 'jump' || kind === 'doubleJump' || kind === 'dash' || kind === 'land') {
        this.emit(x, y, z, vx * 0.7, 0.6 + Math.random() * 0.8, vz * 0.7, 0.18 + Math.random() * 0.14, col, 0.55, 0.38 + Math.random() * 0.25, 1.2, FACE_CAMERA, SHAPE_SOFT, 0, 0.9);
      } else if (kind === 'splash') {
        this.emit(x, y, z, vx * 0.85, 3.0 + Math.random() * 2.0, vz * 0.85, 0.1 + Math.random() * 0.07, '#a8efff', 0.55, 0.45 + Math.random() * 0.3, 9.5, FACE_CAMERA, SHAPE_DOT, 0, 1.0);
      } else {
        this.emit(x, y, z, vx, vy, vz, 0.14 + Math.random() * 0.1, col, 0.4, 0.55 + Math.random() * 0.35, 5.5, FACE_CAMERA, SHAPE_DOT, 0.2, 1.3);
      }
    }
  }

  updateWeather(dt, weather, center, radius) {
    if (!weather || weather === 'clear') return;
    const r = radius || 10;
    const cx = center ? center.x : 0;
    const cy = center ? center.y : 0;
    const cz = center ? center.z : 0;
    const rate = weather === 'rain' ? 60 : weather === 'snow' ? 28 : weather === 'stars' ? 10 : weather === 'fog' ? 7 : 0;
    this._weatherAcc += dt * rate * this.density;
    const count = Math.min(12, Math.floor(this._weatherAcc));
    this._weatherAcc -= count;

    for (let i = 0; i < count; i++) {
      const px = cx + (Math.random() - 0.5) * r * 2;
      const pz = cz + (Math.random() - 0.5) * r * 2;
      if (weather === 'rain') {
        this.emit(px, cy + 7 + Math.random() * 3, pz, -0.6, -13.5, 0.2, 0.55, '#b8dcff', 0.32, 0.75, 0, FACE_STREAK, SHAPE_SOFT, 0, 0.8);
      } else if (weather === 'snow') {
        this.emit(px, cy + 6 + Math.random() * 3, pz, (Math.random() - 0.5) * 0.9, -1.5 - Math.random() * 0.6, (Math.random() - 0.5) * 0.9, 0.08 + Math.random() * 0.05, '#eef8ff', 0.85, 3.8, 0, FACE_CAMERA, SHAPE_DOT, 0, 1.0);
      } else if (weather === 'fog') {
        this.emit(px, cy + 0.6 + Math.random() * 1.4, pz, (Math.random() - 0.5) * 0.5, 0.08, (Math.random() - 0.5) * 0.5, 1.3 + Math.random() * 0.8, '#d2e2ec', 0.16, 4.2, 0, FACE_CAMERA, SHAPE_SOFT, 0, 0.65);
      } else if (weather === 'stars') {
        this.emit(px, cy + 0.6 + Math.random() * 4.5, pz, (Math.random() - 0.5) * 0.25, 0.3 + Math.random() * 0.25, (Math.random() - 0.5) * 0.25, 0.12 + Math.random() * 0.07, '#fff2a8', 0, 2.4, 0, FACE_CAMERA, SHAPE_STAR, 0.8, 1.5);
      }
    }
  }

  /** Emits car turbo boost exhaust flames & sparks from twin rear pipes. */
  emitCarBoost(o) {
    if (!o || o.removed || o.visible === false) return;
    const sc = o.scale || 1;
    const speed = Math.max(2.5, Math.abs(Number(o.velocity) || 0) * 0.65);

    const hasUp = Boolean(o._up && Math.hypot(o._up.x || 0, o._up.y || 0, o._up.z || 0) > 0.01);
    let ux = 0, uy = 1, uz = 0;
    let fx, fy, fz;
    let rx, ry, rz;

    if (hasUp) {
      const ul = Math.hypot(o._up.x || 0, o._up.y || 0, o._up.z || 0) || 1;
      ux = (o._up.x || 0) / ul;
      uy = (o._up.y || 0) / ul;
      uz = (o._up.z || 0) / ul;
      if (o._fwd && Math.hypot(o._fwd.x || 0, o._fwd.y || 0, o._fwd.z || 0) > 1e-4) {
        const dot = (o._fwd.x || 0) * ux + (o._fwd.y || 0) * uy + (o._fwd.z || 0) * uz;
        fx = (o._fwd.x || 0) - ux * dot;
        fy = (o._fwd.y || 0) - uy * dot;
        fz = (o._fwd.z || 0) - uz * dot;
        const fl = Math.hypot(fx, fy, fz) || 1;
        fx /= fl; fy /= fl; fz /= fl;
      } else {
        const rfx = Math.abs(uy) < 0.9 ? 0 : 1;
        const rfy = Math.abs(uy) < 0.9 ? 1 : 0;
        fx = rfy * uz;
        fy = -rfx * uz;
        fz = rfx * uy - rfy * ux;
        const fl = Math.hypot(fx, fy, fz) || 1;
        fx /= fl; fy /= fl; fz /= fl;
      }
      rx = uy * fz - uz * fy;
      ry = uz * fx - ux * fz;
      rz = ux * fy - uy * fx;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl; ry /= rl; rz /= rl;
    } else {
      const ang = o.angle !== undefined ? o.angle : (o.rotation || 0);
      fx = Math.sin(ang);
      fy = 0;
      fz = Math.cos(ang);
      rx = fz;
      ry = 0;
      rz = -fx;
    }

    const bx = o.x + ux * 0.26 * sc;
    const by = (o.y || 0) + uy * 0.26 * sc;
    const bz = o.z + uz * 0.26 * sc;

    for (let side = -1; side <= 1; side += 2) {
      const px = bx - fx * 0.72 * sc + rx * side * 0.22 * sc;
      const py = by - fy * 0.72 * sc + ry * side * 0.22 * sc;
      const pz = bz - fz * 0.72 * sc + rz * side * 0.22 * sc;
      const jR = (Math.random() - 0.5) * 0.9;
      const jF = (Math.random() - 0.5) * 0.9;
      const upCore = 0.35 + Math.random() * 0.6;
      // Bright nitro-orange exhaust core
      this.emit(
        px, py, pz,
        -fx * speed + rx * jR + fx * jF * 0.3 + ux * upCore,
        -fy * speed + ry * jR + fy * jF * 0.3 + uy * upCore,
        -fz * speed + rz * jR + fz * jF * 0.3 + uz * upCore,
        0.2 * sc, '#fff099', 0.0, 0.18 + Math.random() * 0.1, hasUp ? 0 : -0.4,
        FACE_CAMERA, SHAPE_SOFT, 0.2, 1.45,
        { colorEnd: '#ff4f1f', sizeEnd: 0.04 * sc }
      );
      // Occasional hot blue-gold boost spark
      if (Math.random() < 0.65 * this.density) {
        const sR = (Math.random() - 0.5) * 1.8;
        const sF = (Math.random() - 0.5) * 1.8;
        const upSpk = 0.9 + Math.random() * 1.2;
        this.emit(
          px + ux * 0.04, py + uy * 0.04, pz + uz * 0.04,
          -fx * (speed * 1.35) + rx * sR + fx * sF * 0.3 + ux * upSpk,
          -fy * (speed * 1.35) + ry * sR + fy * sF * 0.3 + uy * upSpk,
          -fz * (speed * 1.35) + rz * sR + fz * sF * 0.3 + uz * upSpk,
          0.11 * sc, Math.random() < 0.35 ? '#7ef4ff' : '#ffd266',
          0.0, 0.24 + Math.random() * 0.14, hasUp ? 0 : 4.5,
          FACE_CAMERA, SHAPE_SPARKLE, 0.4, 1.5,
          { colorEnd: '#ff642e', sizeEnd: 0.02 * sc }
        );
      }
    }
  }

  /** Syncs simulation-owned particles, bullets (including fire/arcane/frost spell trails) & boosted vehicles. */
  syncSimItems(particles, bullets, objects) {
    const pList = Array.isArray(particles) ? particles : [];
    const bList = Array.isArray(bullets) ? bullets : [];
    const bCount = Math.min(180, bList.length);
    for (let i = 0; i < bCount; i++) {
      const b = bList[i];
      if (!b) continue;
      const elem = typeof b.element === 'string' ? b.element : (b.spell === true ? 'fire' : '');
      const bx = b.x;
      const by = b.y !== undefined ? b.y : 0.5;
      const bz = b.z;
      if (elem === 'fire') {
        if (this.mode === '3d') {
          this.emit(bx, by, bz, 0, 0, 0, 0.14, '#fff2a6', 0.0, 0.04, 0, FACE_CAMERA, SHAPE_SOFT, 0.2, 1.75, { colorEnd: '#ff621f', sizeEnd: 0.08 });
        }
        this.emit(
          bx + (Math.random() - 0.5) * 0.1,
          by + (Math.random() - 0.5) * 0.08,
          bz + (Math.random() - 0.5) * 0.1,
          (Math.random() - 0.5) * 0.7, 0.55 + Math.random() * 0.7, (Math.random() - 0.5) * 0.7,
          0.14, '#ff9838', 0.0, 0.16 + Math.random() * 0.1, -1.4,
          FACE_CAMERA, SHAPE_SOFT, 0.25, 1.35,
          { colorEnd: '#e62e1a', sizeEnd: 0.03 }
        );
      } else if (elem === 'arcane') {
        if (this.mode === '3d') {
          this.emit(bx, by, bz, 0, 0, 0, 0.16, '#e2baff', 0.0, 0.045, 0, FACE_CAMERA, SHAPE_STAR, 0.3, 1.75, { colorEnd: '#6ef2ff', sizeEnd: 0.09 });
        }
        this.emit(
          bx + (Math.random() - 0.5) * 0.12,
          by + (Math.random() - 0.5) * 0.1,
          bz + (Math.random() - 0.5) * 0.12,
          (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.8,
          0.14, '#c48aff', 0.0, 0.2 + Math.random() * 0.12, -0.3,
          FACE_CAMERA, SHAPE_SPARKLE, 0.45, 1.5,
          { colorEnd: '#5cf2ff', sizeEnd: 0.03, swirl: 4.2, spin: 3.5 }
        );
      } else if (elem === 'frost') {
        if (this.mode === '3d') {
          this.emit(bx, by, bz, 0, 0, 0, 0.16, '#ffffff', 0.05, 0.045, 0, FACE_CAMERA, SHAPE_SPARKLE, 0.2, 1.65, { colorEnd: '#74e6ff', sizeEnd: 0.09 });
        }
        this.emit(
          bx + (Math.random() - 0.5) * 0.12,
          by + (Math.random() - 0.5) * 0.1,
          bz + (Math.random() - 0.5) * 0.12,
          (Math.random() - 0.5) * 0.65, 0.2 + Math.random() * 0.35, (Math.random() - 0.5) * 0.65,
          0.13, '#d9faff', 0.25, 0.22 + Math.random() * 0.12, 1.4,
          FACE_CAMERA, SHAPE_DOT, 0.2, 1.35,
          { colorEnd: '#5ab8ff', sizeEnd: 0.03, swirl: 1.5 }
        );
      } else if (this.mode === '3d') {
        const col = b.from === 'enemy' ? '#ff7084' : (b.color || '#d8ff99');
        this.emit(bx, by, bz, 0, 0, 0, 0.16, col, 0.1, 0.05, 0, FACE_CAMERA, SHAPE_STAR, 0, 1.6);
      }
    }
    if (this.mode === '3d') {
      const pCount = Math.min(180 - bCount, pList.length);
      for (let i = 0; i < pCount; i++) {
        const p = pList[i];
        this.emit(p.x, p.y || 0.3, p.z, 0, 0, 0, p.size || 0.12, p.color || '#8ef2ff', 0.25, 0.06, 0, FACE_CAMERA, SHAPE_SOFT, 0, 1.2);
      }
    }
    if (Array.isArray(objects)) {
      for (let i = 0; i < objects.length; i++) {
        const o = objects[i];
        if (o && !o.removed && o.visible !== false && o.kind === 'car' && o.boostT > 0) {
          this.emitCarBoost(o);
        }
      }
    }
  }

  // --- Juice: Screen Shake, Flash, Hitstop, Floating Numbers ---

  shake(intensity, duration) {
    const amt = Math.min(1, Math.max(0, Number(intensity) || 0.4));
    const hadTrauma = this.trauma > 0 && this.shakeDecay > 0;
    this.trauma = Math.min(1, this.trauma + amt);
    if (duration && duration > 0.05) {
      const reqDecay = 1 / duration;
      this.shakeDecay = hadTrauma ? Math.min(this.shakeDecay, reqDecay) : reqDecay;
    } else if (!hadTrauma) {
      this.shakeDecay = 2.6;
    }
  }

  flash(color, alpha, duration) {
    this.flashColor = color || '#ff5272';
    this.flashAlpha = Math.min(0.75, Math.max(0.05, Number(alpha) || 0.32));
    this.flashDuration = Math.max(0.08, Number(duration) || 0.22);
    this.flashTimer = this.flashDuration;
  }

  triggerHitstop(duration) {
    const d = Math.min(0.08, Math.max(0.02, Number(duration) || 0.045));
    if (d > this.hitstopTimer) this.hitstopTimer = d;
  }

  consumeHitstop(dt) {
    if (this.hitstopTimer <= 0) return false;
    this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
    return true;
  }

  floatText(text, x, y, z, color) {
    if (this.floats.length >= MAX_FLOAT_TEXT) this.floats.shift();
    this.floats.push({
      text: String(text),
      x: x || 0,
      y: (y || 0) + 1.1,
      z: z || 0,
      vy: 1.5,
      life: 0.85,
      maxLife: 0.85,
      color: color || '#fff494',
    });
  }

  update(dt) {
    this.clock += dt;

    // Trauma^2 shake decay
    const decay = this.shakeDecay > 0 ? this.shakeDecay : 2.6;
    this.trauma = Math.max(0, this.trauma - decay * dt);
    if (this.trauma <= 0) this.shakeDecay = 0;
    const mag = this.trauma * this.trauma;
    const shakeOffset = mag > 0.001
      ? {
          x: (Math.sin(this.clock * 67.3) * 0.65 + Math.cos(this.clock * 113.1) * 0.35) * mag * 0.38,
          y: (Math.cos(this.clock * 79.1) * 0.65 + Math.sin(this.clock * 97.7) * 0.35) * mag * 0.3,
          z: Math.sin(this.clock * 53.7) * mag * 0.24,
        }
      : { x: 0, y: 0, z: 0 };

    // Flash decay
    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
    }

    // Floating numbers update
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life -= dt;
      f.y += f.vy * dt;
      f.vy *= Math.pow(0.25, dt);
      if (f.life <= 0) this.floats.splice(i, 1);
    }

    // 2D particles integration
    if (this.mode === '2d') {
      for (let i = this.particles2d.length - 1; i >= 0; i--) {
        const p = this.particles2d[i];
        p.life -= dt;
        p.vx += (p.wind || 0) * dt;
        if (p.swirl) {
          const sa = p.swirl * dt;
          const sc = Math.cos(sa);
          const ss = Math.sin(sa);
          const nvx = p.vx * sc - p.vz * ss;
          const nvz = p.vx * ss + p.vz * sc;
          p.vx = nvx; p.vz = nvz;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy -= p.gravity * dt;
        if (p.life <= 0) this.particles2d.splice(i, 1);
      }
    }

    // 3D uniform + dirty attribute upload
    if (this.mode === '3d' && this.mesh) {
      this.uniforms.uTime.value = this.clock;
      const active = this.keptCount > 0 || this.clock <= this.activeUntil + 0.05;
      this.mesh.visible = active;
      if (active && this.hi >= this.lo) {
        const start = this.lo * 4;
        const count = (this.hi - this.lo + 1) * 4;
        for (let i = 0; i < this.attrs.length; i++) {
          this.attrs[i].clearUpdateRanges();
          this.attrs[i].addUpdateRange(start, count);
          this.attrs[i].needsUpdate = true;
        }
        this.lo = TOTAL;
        this.hi = -1;
      }
    }

    return shakeOffset;
  }

  getFlashState() {
    if (this.flashTimer <= 0) return null;
    return {
      color: this.flashColor,
      alpha: this.flashAlpha * (this.flashTimer / this.flashDuration),
    };
  }

  draw2d(ctx, k, side) {
    if (!this.particles2d.length) return;
    ctx.save();
    for (let i = 0; i < this.particles2d.length; i++) {
      const p = this.particles2d[i];
      const age = 1 - Math.max(0, Math.min(1, p.life / Math.max(0.001, p.maxLife)));
      const alpha = Math.max(0, Math.min(1, p.life / Math.max(0.001, p.maxLife)));
      const sx = p.x * k;
      const sy = (side ? -p.y : p.z - p.y) * k;
      const curSize = p.sizeEnd !== undefined ? (p.size + (p.sizeEnd - p.size) * age) : p.size;
      const r = Math.max(2, curSize * k * 0.45);
      ctx.globalCompositeOperation = p.cover === 0 ? 'lighter' : 'source-over';
      ctx.globalAlpha = alpha;
      const col = age > 0.55 && p.colorEnd ? p.colorEnd : p.color;
      ctx.fillStyle = col;
      if (p.shape === SHAPE_RING) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(2, r * (p.sizeEnd > p.size ? 1 : (1.8 - alpha))), 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.face === FACE_STREAK) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - p.vx * 0.6, sy + 10);
        ctx.stroke();
      } else if (p.shape === SHAPE_DOT || p.shape === SHAPE_SOFT) {
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === SHAPE_HEART) {
        const hs = r * 0.55;
        ctx.beginPath();
        ctx.arc(sx - hs * 0.38, sy - hs * 0.18, hs * 0.42, 0, Math.PI * 2);
        ctx.arc(sx + hs * 0.38, sy - hs * 0.18, hs * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(sx - hs * 0.8, sy - hs * 0.18);
        ctx.lineTo(sx + hs * 0.8, sy - hs * 0.18);
        ctx.lineTo(sx, sy + hs * 0.8);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === SHAPE_STAR || p.shape === SHAPE_SPARKLE) {
        ctx.fillRect(sx - r * 0.65, sy - r * 0.16, r * 1.3, r * 0.32);
        ctx.fillRect(sx - r * 0.16, sy - r * 0.65, r * 0.32, r * 1.3);
      } else if (p.shape === SHAPE_PETAL) {
        ctx.beginPath();
        ctx.ellipse(sx, sy, r * 0.55, r * 0.32, (p.spin || 0.6) * age, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(sx - r * 0.5, sy - r * 0.5, r, r);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  reupload() {
    if (this.mode !== '3d' || !this.attrs) return;
    for (let i = 0; i < this.attrs.length; i++) {
      this.attrs[i].clearUpdateRanges();
      this.attrs[i].needsUpdate = true;
    }
  }

  clear() {
    this.trauma = 0;
    this.shakeDecay = 0;
    this.flashTimer = 0;
    this.hitstopTimer = 0;
    this.floats.length = 0;
    this.particles2d.length = 0;
    this._emitState = new WeakMap();
    this.activeUntil = -1;
    this.keptCount = 0;
    if (this.a) {
      for (let i = 0; i < TOTAL; i++) {
        this.d[i * 4] = 1;
        this.b[i * 4 + 3] = -1e5;
      }
      this.lo = 0;
      this.hi = TOTAL - 1;
      if (this.mesh) this.mesh.visible = false;
    }
  }

  dispose() {
    if (this.geometry) this.geometry.dispose();
    if (this.material) this.material.dispose();
  }
}
