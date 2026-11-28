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

const VFX_VERT = [
  'attribute vec4 aA;', // xyz start pos, w size
  'attribute vec4 aB;', // xyz vel, w bornTime
  'attribute vec4 aC;', // rgb color, a cover (0=glow, 1=solid)
  'attribute vec4 aD;', // x life (0=kept), y code (face*8+shape), z gravity, w flicker
  'uniform highp float uTime;',
  'varying vec2 vUv;',
  'varying vec4 vCol;',
  'varying float vShape;',
  'void main() {',
  '  float life = aD.x;',
  '  float t = uTime - aB.w;',
  '  float age = life > 0.0 ? t / life : 0.0;',
  '  float code = floor(aD.y + 0.5);',
  '  float face = floor(code / 8.0);',
  '  vShape = code - face * 8.0;',
  '  vec3 vel = aB.xyz;',
  '  if (life <= 0.0) t = 0.0;',
  '  vec3 p = aA.xyz + vel * t - vec3(0.0, 0.5 * aD.z * t * t, 0.0);',
  '  float size = aA.w;',
  '  float fade = 1.0;',
  '  if (life > 0.0) {',
  '    fade = smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.55, 1.0, age));',
  '    if (vShape > 0.5 && vShape < 1.5) size *= 0.2 + 0.8 * age;',
  '    if (age < 0.0 || age > 1.0) fade = 0.0;',
  '  }',
  '  fade *= 1.0 - aD.w * (0.5 + 0.5 * sin(uTime * 6.5 + aB.w * 15.0 + aA.x * 3.0));',
  '  vec2 c = position.xy;',
  '  vec4 mv;',
  '  if (face > 0.5 && face < 1.5) {',
  '    mv = viewMatrix * vec4(p + vec3(c.x * size, 0.03, c.y * size), 1.0);',
  '  } else if (face > 1.5) {',
  '    vec3 axis = normalize(vel - vec3(0.0, aD.z * t, 0.0) + vec3(0.0001));',
  '    vec3 toCam = normalize(cameraPosition - p);',
  '    vec3 side = normalize(cross(axis, toCam) + vec3(0.0001));',
  '    mv = viewMatrix * vec4(p + axis * (c.y * size) + side * (c.x * size * 0.08), 1.0);',
  '  } else {',
  '    mv = viewMatrix * vec4(p, 1.0);',
  '    mv.xy += c * size;',
  '  }',
  '  vUv = c;',
  '  vCol = vec4(aC.rgb, aC.a) * fade;',
  '  gl_Position = (fade > 0.002 && size > 0.001) ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);',
  '}',
].join('\n');

const VFX_FRAG = [
  'precision mediump float;',
  'varying vec2 vUv;',
  'varying vec4 vCol;',
  'varying float vShape;',
  'void main() {',
  '  float r2 = dot(vUv, vUv);',
  '  float a;',
  '  if (vShape < 0.5) {',
  '    a = max(0.0, 1.0 - r2);',
  '    a *= a;',
  '  } else if (vShape < 1.5) {',
  '    float r = sqrt(r2);',
  '    a = smoothstep(0.6, 0.78, r) * (1.0 - smoothstep(0.85, 1.0, r));',
  '  } else if (vShape < 2.5) {',
  '    vec2 q = vec2(abs(vUv.x), vUv.y * 1.15 + 0.2);',
  '    float d = length(q - vec2(0.3, 0.32)) - 0.36;',
  '    d = min(d, max(q.x + q.y * 0.9 - 0.45, -q.y - 0.75));',
  '    a = 1.0 - smoothstep(-0.06, 0.03, d);',
  '  } else if (vShape < 3.5) {',
  '    vec2 q = abs(vUv);',
  '    a = max(0.0, 1.0 - (q.x * q.y * 24.0 + r2 * 0.9));',
  '    a *= a;',
  '  } else {',
  '    a = 1.0 - smoothstep(0.55, 0.95, r2);',
  '  }',
  '  gl_FragColor = vec4(vCol.rgb * a, vCol.a * a);',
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

    if (this.mode === '3d') {
      this._init3d();
    }
  }

  _init3d() {
    this.a = new Float32Array(TOTAL * 4);
    this.b = new Float32Array(TOTAL * 4);
    this.c = new Float32Array(TOTAL * 4);
    this.d = new Float32Array(TOTAL * 4);
    this.lo = TOTAL;
    this.hi = -1;

    for (let i = 0; i < TOTAL; i++) {
      this.d[i * 4] = 1;
      this.b[i * 4 + 3] = -1e5;
    }

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

    const names = ['aA', 'aB', 'aC', 'aD'];
    const arrays = [this.a, this.b, this.c, this.d];
    this.attrs = [];
    for (let i = 0; i < 4; i++) {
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

  _write(slot, x, y, z, size, vx, vy, vz, born, r, g, bl, cover, life, code, gravity, flicker) {
    if (!this.a) return;
    const o = slot * 4;
    this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = size;
    this.b[o] = vx; this.b[o + 1] = vy; this.b[o + 2] = vz; this.b[o + 3] = born;
    this.c[o] = r; this.c[o + 1] = g; this.c[o + 2] = bl; this.c[o + 3] = cover;
    this.d[o] = life; this.d[o + 1] = code; this.d[o + 2] = gravity; this.d[o + 3] = flicker;
    this._touch(slot);
  }

  /** Updates Xbox/low-end blob shadows into KEPT slots (0..KEPT-1) in 1 draw call. */
  setShadows(list) {
    if (!this.a) return;
    const prev = this.keptCount;
    const n = Array.isArray(list) ? Math.min(KEPT, list.length) : 0;
    for (let i = 0; i < n; i++) {
      const s = list[i];
      this._write(i, s.x, s.y || 0, s.z, s.radius || 0.5, 0, 0, 0, 0, 0.02, 0.03, 0.08, s.alpha || 0.34, 0, FACE_GROUND * 8 + SHAPE_SOFT, 0, 0);
    }
    for (let i = n; i < prev; i++) {
      this._write(i, 0, -999, 0, 0, 0, 0, 0, -1e5, 0, 0, 0, 0, 1, 0, 0, 0);
    }
    this.keptCount = n;
  }

  emit(x, y, z, vx, vy, vz, size, color, cover, life, gravity, face, shape, flicker, bright) {
    const rgb = parseHex(color);
    const br = bright === undefined ? 1 : bright;
    const f = face === undefined ? FACE_CAMERA : face;
    const sh = shape === undefined ? SHAPE_SOFT : shape;
    const fl = flicker || 0;
    const end = this.clock + life;
    if (end > this.activeUntil) this.activeUntil = end;

    if (this.mode === '3d') {
      const slot = KEPT + this.cursor;
      this.cursor = (this.cursor + 1) % SHORT;
      this._write(slot, x, y, z, size, vx, vy, vz, this.clock, rgb[0] * br, rgb[1] * br, rgb[2] * br, cover, life, f * 8 + sh, gravity, fl);
    } else {
      if (this.particles2d.length >= 256) this.particles2d.shift();
      this.particles2d.push({
        x, y, z, vx, vy, vz, size,
        color: typeof color === 'string' ? color : '#74ecff',
        life, maxLife: life, gravity, shape: sh, face: f,
      });
    }
  }

  ring(x, y, z, radius, color, life) {
    this.emit(x, y, z, 0, 0, 0, radius || 0.9, color || '#80eeff', 0.2, life || 0.55, 0, FACE_GROUND, SHAPE_RING, 0, 1.2);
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

  /** Syncs simulation-owned particles & bullets into short-lived display slots (bullets prioritized). */
  syncSimItems(particles, bullets) {
    if (this.mode !== '3d') return;
    const pList = Array.isArray(particles) ? particles : [];
    const bList = Array.isArray(bullets) ? bullets : [];
    const bCount = Math.min(180, bList.length);
    for (let i = 0; i < bCount; i++) {
      const b = bList[i];
      const col = b.from === 'enemy' ? '#ff7084' : (b.color || '#d8ff99');
      this.emit(b.x, b.y || 0.5, b.z, 0, 0, 0, 0.18, col, 0.1, 0.06, 0, FACE_CAMERA, SHAPE_STAR, 0, 1.6);
    }
    const pCount = Math.min(180 - bCount, pList.length);
    for (let i = 0; i < pCount; i++) {
      const p = pList[i];
      this.emit(p.x, p.y || 0.3, p.z, 0, 0, 0, p.size || 0.12, p.color || '#8ef2ff', 0.25, 0.06, 0, FACE_CAMERA, SHAPE_SOFT, 0, 1.2);
    }
  }

  // --- Juice: Screen Shake, Flash, Hitstop, Floating Numbers ---

  shake(intensity, duration) {
    const amt = Math.min(1, Math.max(0, Number(intensity) || 0.4));
    this.trauma = Math.min(1, this.trauma + amt);
    if (duration && duration > 0.05) this.shakeDecay = Math.min(this.shakeDecay, 1 / duration);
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
    this.trauma = Math.max(0, this.trauma - this.shakeDecay * dt);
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
      if (this.hi >= this.lo) {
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
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      const sx = p.x * k;
      const sy = (side ? -p.y : p.z - p.y) * k;
      const r = Math.max(2, p.size * k * 0.45);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.shape === SHAPE_RING) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, r * (1.8 - alpha), 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.face === FACE_STREAK) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - p.vx * 0.6, sy + 10);
        ctx.stroke();
      } else {
        ctx.fillRect(sx - r * 0.5, sy - r * 0.5, r, r);
      }
    }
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
    this.flashTimer = 0;
    this.hitstopTimer = 0;
    this.floats.length = 0;
    this.particles2d.length = 0;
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
