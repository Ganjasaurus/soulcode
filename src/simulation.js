import { clone, clamp, has, behavior, param, object as makeObject } from './model.js';
import { TerrainIndex, TILESETS, SHAPES, ROT_VECTORS, bounds } from './terrain.js';
import { PHYSICS, LIMITS, MERGE_LADDER } from './contracts.js';
import { LogicVM } from './logic.js';
import { rodriguesRotate, planetStep, tangentBasisFromCam, expMapFlatToPlanet } from './world-geo.js';

// Deterministic PRNG: the simulation never calls Math.random.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FRUIT_COLORS = ['#ff5a4f', '#c2185b', '#4f6dff', '#5bd16a', '#ffe14d', '#ff9a2e', '#ffb59a', '#c8e05a', '#ffc93c'];
const DASH_TIME = 0.18;
const ATTACK_TIME = 0.15;
const CAST_TIME = 0.25;
const SWIM_JUMP = 3.5;
const STOMP_BOUNCE = 7;
const KNOCKBACK = 6;
const GROUND_TOLERANCE = 0.13;
const GRAVITY_BEHAVIORS = ['jump', 'control', 'drive', 'aiDrive', 'follow', 'wander', 'patrol', 'chase', 'flee', 'push', 'merge'];
const BEHAVIOR_MAX_TIER = MERGE_LADDER.length;

function hasPlayerController(o) {
  return has(o, 'control') || (has(o, 'drive') && !has(o, 'aiDrive'));
}

// Flat contacts use a horizontal disc. Pickups also require overlap in height.
// On a planet the existing contact volume is a sphere in world coordinates.
function touchesSegment(from, to, target, radius, planet, pickup) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const x = target.x - from.x, y = target.y - from.y, z = target.z - from.z;
  let lo = 0, hi = 1;
  if (pickup && !planet) {
    if (!dy) {
      if (Math.abs(y) >= radius) return false;
    } else {
      const t0 = (y - radius) / dy, t1 = (y + radius) / dy;
      lo = Math.max(lo, Math.min(t0, t1));
      hi = Math.min(hi, Math.max(t0, t1));
      if (lo >= hi) return false;
    }
  }
  const toward = x * dx + z * dz + (planet ? y * dy : 0);
  if (!pickup && toward <= 0) return false; // Allow escape from an initial overlap.
  const lengthSq = dx * dx + dz * dz + (planet ? dy * dy : 0);
  const t = lengthSq ? clamp(toward / lengthSq, lo, hi) : lo;
  return Math.hypot(x - t * dx, planet ? y - t * dy : 0, z - t * dz) < radius;
}

// The end of this step is blocked. Find the last clear point along the same direction.
function lastClearFraction(blockedAt) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (blockedAt(mid)) hi = mid;
    else lo = mid;
  }
  return lo;
}

function normVec3(x, y, z, fx = 0, fy = 1, fz = 0) {
  const len = Math.hypot(x, y, z);
  return len > 1e-8 ? { x: x / len, y: y / len, z: z / len } : { x: fx, y: fy, z: fz };
}

function crossVec3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function lerpAngle(cur, target, alpha) {
  const c = Number.isFinite(cur) ? cur : 0;
  const diff = Math.atan2(Math.sin(target - c), Math.cos(target - c));
  return c + diff * alpha;
}

function turnPlanetFwd(curFwd, wantFwd, up, alpha) {
  if (!curFwd) return wantFwd;
  const cDot = curFwd.x * up.x + curFwd.y * up.y + curFwd.z * up.z;
  const cf = normVec3(curFwd.x - up.x * cDot, curFwd.y - up.y * cDot, curFwd.z - up.z * cDot, wantFwd.x, wantFwd.y, wantFwd.z);
  const cosA = clamp(cf.x * wantFwd.x + cf.y * wantFwd.y + cf.z * wantFwd.z, -1, 1);
  const cr = crossVec3(cf, wantFwd);
  const sinA = cr.x * up.x + cr.y * up.y + cr.z * up.z;
  const diff = Math.atan2(sinA, cosA);
  const rot = rodriguesRotate(cf, up, diff * alpha);
  const rDot = rot.x * up.x + rot.y * up.y + rot.z * up.z;
  return normVec3(rot.x - up.x * rDot, rot.y - up.y * rDot, rot.z - up.z * rDot, wantFwd.x, wantFwd.y, wantFwd.z);
}

function isSlopeShape(block) {
  if (!block) return false;
  const s = SHAPES[block.shape];
  return !!(s && (s.profile === 'ramp' || s.profile === 'stairs'));
}

export class Simulation {
  constructor(project, sceneIndex = 0, onEvent = () => {}, opts = {}) {
    this.project = project;
    this.onEvent = onEvent;
    this.rng = opts.rng || mulberry32(opts.seed === undefined ? 1 : opts.seed);
    const w = project.world || {};
    this.gravity = Number.isFinite(w.gravity) ? w.gravity : PHYSICS.gravity;
    this.coyote = Number.isFinite(w.coyote) ? w.coyote : PHYSICS.coyote;
    this.jumpBuffer = Number.isFinite(w.jumpBuffer) ? w.jumpBuffer : PHYSICS.jumpBuffer;
    this.knockback = w.hurt === 'knockback';
    this.score = 0;
    this.lives = project.rules.lives;
    this.maxLives = Math.max(project.rules.lives, 1);
    this.time = 0;
    this.won = false;
    this.lost = false;
    this.endFlushed = false;
    this.particles = [];
    this.bullets = [];
    this.side = project.camera && project.camera.preset === 'side';
    this.vars = {};
    for (const v of (Array.isArray(project.vars) ? project.vars : [])) this.vars[v.name] = v.value;
    this.inventory = { keys: {}, items: {} };
    this.boss = null;
    this.raceInfo = null;
    this.terrainVersion = 0;
    this.started = false;
    this.spawnSeq = 0;
    this.load(sceneIndex);
  }

  get sceneScore() {
    return this.score - this.sceneStart;
  }

  load(index) {
    this.sceneIndex = clamp(index, 0, this.project.scenes.length - 1);
    this.scene = this.project.scenes[this.sceneIndex];
    // Terrain gets its own copy so crumbling blocks never touch the edited scene.
    this.terrain = new TerrainIndex({ map: this.scene.map ? clone(this.scene.map) : undefined, theme: this.scene.theme });
    this.isPlanet = !!this.terrain.isPlanet;
    this.planetR = this.isPlanet && this.terrain.planet ? this.terrain.planet.radius : 0;
    this.limits = bounds(this.scene);
    this.objects = clone(this.scene.objects).filter(o => o.visible !== false || o.group);
    this.player = this.objects.find(o => o.visible !== false && hasPlayerController(o));
    this.objects.forEach(o => this.prepare(o));
    this.bullets = [];
    this.invincible = 0;
    this.talkCooldown = 1;
    this.actionWasDown = false;
    this.jumpWasDown = false;
    this.attackWasDown = false;
    this.spellWasDown = false;
    this.dashWasDown = false;
    this.interactWasDown = false;
    this.jumpBufferT = 0;
    this.coyoteT = 0;
    this.checkpoint = null;
    this.crumbling = [];
    this.spawned = 0;
    this.pendingGoto = null;
    this.groupsOff = {};
    this.sceneStart = this.score;
    this.computeGoal();
    this.updateBoss();
    this.updateRaceInfo();
    const rules = [];
    for (const r of (this.scene.logic || [])) rules.push(r);
    for (const o of this.objects) for (const r of (o.logic || [])) rules.push(Object.assign({}, r, { owner: o }));
    this.vm = new LogicVM(this.host(), rules, { limits: LIMITS });
    const first = !this.started;
    this.started = true;
    if (typeof this.vm.reset === 'function') this.vm.reset(first);
    this.onEvent({ type: 'scene', index: this.sceneIndex });
  }

  prepare(o) {
    o.home = { x: o.x, z: o.z, y: o.y };
    o.angle = o.rotation || 0;
    o.velocity = 0;
    o._diagLatchT = 0;
    o._wasDiag = false;
    o.vy = 0;
    o.vx = 0;
    o.vz = 0;
    o.ix = 0;
    o.iz = 0;
    o.target = 0;
    o.cooldown = 0;
    o.spellCd = 0;
    o.castT = 0;
    o.chillT = 0;
    o.boostT = 0;
    o.steerLean = 0;
    o.lap = 1;
    o._halfLap = false;
    o._lapSector = 0;
    o.raceProgress = 0;
    o.grounded = false;
    o.animState = 'idle';
    o.hitFlash = 0;
    if (o.visible === false) {
      o.removed = true;
      o.hiddenByLogic = true;
    }
    const hb = behavior(o, 'health');
    const br = behavior(o, 'breakable');
    if (hb || br) {
      o.maxHp = Number.isFinite(o.hp) ? o.hp : param(hb || br, 'hp');
      o.hp = o.maxHp;
    }
    const mb = behavior(o, 'merge');
    if (mb) {
      o.mergeTier = Math.round(param(mb, 'tier'));
      if (o.kind === 'fruit') o.color = FRUIT_COLORS[o.mergeTier - 1] || o.color;
      o.fruit = MERGE_LADDER[o.mergeTier - 1];
    }
    const mv = behavior(o, 'mover');
    if (mv) {
      o.moveS = 0;
      o.moveDir = 1;
    }
    if (has(o, 'door')) o.open = false;

    if (this.isPlanet) {
      if (Math.hypot(o.x, o.y, o.z) < this.planetR * 0.45) {
        const ep = expMapFlatToPlanet(o.x, o.z, this.planetR);
        const dir = normVec3(ep.x, ep.y, ep.z);
        const sr = this.terrain.planet ? this.terrain.planet.sampleRadius(dir.x, dir.y, dir.z) : this.planetR;
        const r0 = sr + Math.max(0, o.y || 0);
        o.x = dir.x * r0;
        o.y = dir.y * r0;
        o.z = dir.z * r0;
      } else if (!has(o, 'fly') && !has(o, 'mover') && this.terrain.map.base !== false) {
        const rObj = Math.hypot(o.x, o.y, o.z);
        const dir = normVec3(o.x, o.y, o.z);
        const sr = this.terrain.planet ? this.terrain.planet.sampleRadius(dir.x, dir.y, dir.z) : this.planetR;
        if (rObj < sr) {
          o.x = dir.x * sr;
          o.y = dir.y * sr;
          o.z = dir.z * sr;
        }
      }
      const up = normVec3(o.x, o.y, o.z);
      const baseBasis = tangentBasisFromCam(up, { x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
      const rotFwd = rodriguesRotate(baseBasis.forward, up, o.angle || 0);
      o._up = up;
      o._fwd = normVec3(rotFwd.x, rotFwd.y, rotFwd.z, 0, 0, 1);
      o._vel3 = { x: 0, y: 0, z: 0 };
      o._imp3 = { x: 0, y: 0, z: 0 };
      o._homeR = Math.hypot(o.x, o.y, o.z);
      o.home = { x: o.x, y: o.y, z: o.z };
    } else if (this.terrain.hasHeightfield && !has(o, 'fly') && !has(o, 'mover') && this.terrain.baseAt(o.x, o.z)) {
      const sy = this.terrain.surfaceY(o.x, o.z);
      const scale = o.scale || 1;
      if (o.y < sy || (o.y === 0 && sy < -0.005 && !this.terrain.support(o.x, o.z, 0.12, 0.28 * scale).block)) {
        o.y = sy;
        o.home.y = sy;
      }
    }
  }

  host() {
    const sim = this;
    return {
      get vars() { return sim.vars; },
      set vars(v) { sim.vars = v; },
      get score() { return sim.score; },
      get lives() { return sim.lives; },
      get time() { return sim.time; },
      get timeLimit() { return sim.project.rules.timeLimit; },
      get inventory() { return sim.inventory; },
      get sceneId() { return sim.scene.id; },
      get player() { return sim.player; },
      rng: () => sim.rng(),
      findObjects: sel => sim.find(sel),
      act: (type, args, ctx) => sim.act(type, args || {}, ctx || {}),
    };
  }

  // ---- scoring & goals (P2: scene-local portal goal) ----
  computeGoal() {
    const rules = this.project.rules;
    const g = this.scene.goal;
    if (g && g.score !== null && g.score !== undefined) {
      this.goalMode = 'scene';
      this.sceneGoal = g.score;
      return;
    }
    if (rules.scoreMode === 'global') {
      this.goalMode = 'global';
      this.sceneGoal = rules.targetScore;
      return;
    }
    const combat = this.objects.some(o => has(o, 'shoot') || has(o, 'melee') || has(o, 'spell'));
    const count = this.objects.filter(o => !o.removed && (has(o, 'collect') || (combat && (has(o, 'hazard') || has(o, 'health')) && o !== this.player))).length;
    if (count > 0) {
      this.goalMode = 'scene';
      this.sceneGoal = Math.min(rules.targetScore, count);
    } else if (rules.scoreMode === 'scene') {
      this.goalMode = 'scene';
      this.sceneGoal = rules.targetScore;
    } else {
      this.goalMode = 'global';
      this.sceneGoal = rules.targetScore;
    }
  }

  goalProgress() {
    return this.goalMode === 'scene' ? this.score - this.sceneStart : this.score;
  }

  goalMet() {
    return !this.boss && this.goalProgress() >= this.sceneGoal;
  }

  goalRemaining() {
    return Math.max(0, this.sceneGoal - this.goalProgress());
  }

  addScore(n) {
    this.score = clamp(this.score + n, -LIMITS.varAbs, LIMITS.varAbs);
  }

  emit(type, o, extra) {
    const ev = { type, object: o };
    if (extra) Object.assign(ev, extra);
    this.onEvent(ev);
  }

  trigger(type, payload) {
    if (this.vm) this.vm.emit(type, payload || {});
  }

  burst(x, z, color = '#68edff', count = 18, y = 0.5) {
    const r = this.rng;
    for (let i = 0; i < count && this.particles.length < 240; i++) {
      this.particles.push({
        x,
        z,
        y,
        vx: (r() - 0.5) * 4,
        vz: (r() - 0.5) * 4,
        vy: r() * 3,
        life: 0.6 + r() * 0.6,
        color,
      });
    }
  }

  next(target = 'next') {
    if (target === 'close') return;
    if (target === 'next') {
      if (this.sceneIndex + 1 < this.project.scenes.length) this.load(this.sceneIndex + 1);
      else this.win();
    } else {
      const i = this.project.scenes.findIndex(s => s.id === target);
      if (i >= 0) this.load(i);
    }
  }

  win() {
    if (this.won || this.lost) return;
    this.won = true;
    this.emit('win');
    this.trigger('win');
  }

  lose() {
    if (this.lost || this.won) return;
    this.lost = true;
    this.emit('lose');
    this.trigger('lose');
  }

  flushEndVm() {
    if ((this.won || this.lost) && this.vm && !this.endFlushed) {
      this.endFlushed = true;
      this.vm.update(0);
    }
  }

  _voidY(x, z) {
    if (!this.terrain.hasHeightfield && !this.terrain.isLarge && !this.terrain.isInfinite) {
      return -6;
    }
    const minY = this.terrain.isInfinite ? -16 : -8;
    const sy = this.terrain.hasHeightfield ? this.terrain.surfaceY(x, z) : 0;
    return Math.min(minY - 8, sy - 8);
  }

  respawnPoint() {
    return this.checkpoint ? { x: this.checkpoint.x, z: this.checkpoint.z, y: this.checkpoint.y } : this.player.home;
  }

  hit(source) {
    if (this.invincible > 0 || this.won || this.lost) return;
    this.lives--;
    this.invincible = PHYSICS.iframes;
    this.emit('hurt');
    this.trigger('hurt');
    const p = this.player;
    if (p) {
      this.burst(p.x, p.z, '#ff929c', 18, p.y + 0.5);
      if (this.isPlanet) {
        if (this.knockback && source) {
          const up = p._up || normVec3(p.x, p.y, p.z);
          const rx = p.x - source.x;
          const ry = p.y - source.y;
          const rz = p.z - source.z;
          const dot = rx * up.x + ry * up.y + rz * up.z;
          const t = normVec3(rx - up.x * dot, ry - up.y * dot, rz - up.z * dot, 1, 0, 0);
          p._imp3 = { x: t.x * KNOCKBACK, y: t.y * KNOCKBACK, z: t.z * KNOCKBACK };
          p.vy = 5;
          p.grounded = false;
        } else {
          Object.assign(p, this.respawnPoint(), {
            vy: 0, velocity: 0, vx: 0, vz: 0, ix: 0, iz: 0,
            dashT: 0, carrier: null, grounded: false,
            _trackIdx: undefined, _halfLap: false, _lapSector: 0,
          });
          p._up = normVec3(p.x, p.y, p.z);
          p._fwd = tangentBasisFromCam(p._up, p._fwd, { x: 0, y: 0, z: 1 }).forward;
          p._vel3 = { x: 0, y: 0, z: 0 };
          p._imp3 = { x: 0, y: 0, z: 0 };
          p._dash3 = null;
        }
      } else {
        if (this.knockback && source && p.y > this._voidY(p.x, p.z) + 1) {
          const dx = p.x - source.x;
          const dz = this.side ? 0 : p.z - source.z;
          const d = Math.hypot(dx, dz) || 1;
          p.ix = (dx / d) * KNOCKBACK;
          p.iz = (dz / d) * KNOCKBACK;
          p.vy = 5;
          p.grounded = false;
        } else {
          Object.assign(p, this.respawnPoint(), {
            vy: 0, velocity: 0, vx: 0, vz: 0, ix: 0, iz: 0,
            dashT: 0, dashVX: 0, dashVZ: 0, carrier: null, grounded: false,
            _trackIdx: undefined, _halfLap: false, _lapSector: 0,
          });
        }
      }
      p.hitFlash = 0.3;
    }
    if (this.lives <= 0) this.lose();
  }

  // ---- object queries used by the Logic VM ----
  find(sel) {
    sel = sel || {};
    return this.objects.filter(o =>
      (sel.all || !o.removed) &&
      (!sel.kind || o.kind === sel.kind) &&
      (!sel.id || o.id === sel.id) &&
      (!sel.group || o.group === sel.group)
    );
  }

  inGroup(group) {
    return group ? this.objects.filter(o => o.group === group) : [];
  }

  nextSpawnId() {
    let id;
    do {
      id = 'spawn-' + (++this.spawnSeq);
    } while (this.objects.some(existing => existing.id === id));
    return id;
  }

  spawn(kind, x, z, extra) {
    if (this.spawned >= LIMITS.spawnsPerScene || this.objects.filter(o => !o.removed).length >= LIMITS.objectsRuntime) return null;
    const id = this.nextSpawnId();
    const sx = this.isPlanet ? x : clamp(x, this.limits.minX, this.limits.maxX);
    const sz = this.isPlanet ? z : clamp(z, this.limits.minZ, this.limits.maxZ);
    const o = makeObject(kind, sx, sz, Object.assign({}, extra || {}, { id }));
    this.prepare(o);
    this.objects.push(o);
    this.spawned++;
    this.emit('spawn', o);
    return o;
  }

  setGroup(group, on) {
    for (const o of this.inGroup(group)) {
      if (has(o, 'door')) {
        if (on === o.open) continue;
        o.open = on;
        o.removed = on;
        if (on) this.emit('doorOpen', o);
      } else if (has(o, 'mover')) {
        this.groupsOff[group] = !on;
      } else if (!has(o, 'switch')) {
        if (o.removed && !o.hiddenByLogic) continue;
        o.removed = !on;
        o.hiddenByLogic = !on;
        o.visible = on;
      }
    }
  }

  toggleGroup(group) {
    if (!group) return;
    const items = this.inGroup(group);
    const door = items.find(o => has(o, 'door'));
    if (door) {
      this.setGroup(group, !door.open);
    } else {
      this.groupsOff[group] = !this.groupsOff[group];
      for (const o of items) {
        if (!has(o, 'mover') && !has(o, 'switch')) {
          if (o.removed && !o.hiddenByLogic) continue;
          o.removed = !o.removed;
          o.hiddenByLogic = o.removed;
          o.visible = !o.removed;
        }
      }
    }
    this.emit('toggle', null, { group });
    this.trigger('switch', { group });
  }

  act(type, a, ctx) {
    const self = ctx.owner || ctx.object || null;
    const p = this.player;
    switch (type) {
      case 'say': this.emit('message', self, { text: String(a.text || '').slice(0, 200) }); break;
      case 'story': this.emit('talk', self); break;
      case 'score': this.addScore(Number(a.value) || 0); break;
      case 'heal':
        this.lives = Math.min(Math.max(this.maxLives, this.lives), this.lives + Math.max(1, Number(a.n) || 1));
        this.emit('pickup', self, { value: a.n });
        break;
      case 'hurt': this.hit(self); break;
      case 'win': this.win(); break;
      case 'lose': this.lose(); break;
      case 'goto': this.pendingGoto = a.scene || 'next'; break;
      case 'spawn': {
        const at = self || p || { x: 0, z: 0, y: 0 };
        if (this.isPlanet && !Number.isFinite(a.x)) {
          const atPos = Math.hypot(at.x || 0, at.y || 0, at.z || 0) > 1e-6 ? at : { x: 0, y: this.planetR || 18, z: 0 };
          const up = atPos._up || normVec3(atPos.x, atPos.y, atPos.z);
          const b = tangentBasisFromCam(up, atPos._fwd, null);
          const ox = this.rng() - 0.5;
          const oz = this.rng() - 0.5;
          const ps = planetStep(
            { x: atPos.x, y: atPos.y, z: atPos.z },
            { x: b.right.x * ox + b.forward.x * oz, y: b.right.y * ox + b.forward.y * oz, z: b.right.z * ox + b.forward.z * oz },
            b.forward,
            this.planetR
          );
          this.spawn(a.kind, ps.pos.x, ps.pos.z, { y: ps.pos.y });
        } else {
          const extra = Number.isFinite(a.y) ? { y: a.y } : (this.isPlanet && Number.isFinite(at.y) ? { y: at.y } : undefined);
          this.spawn(a.kind, Number.isFinite(a.x) ? a.x : at.x + (this.rng() - 0.5), Number.isFinite(a.z) ? a.z : at.z + (this.rng() - 0.5), extra);
        }
        break;
      }
      case 'remove': {
        const list = a.group ? this.inGroup(a.group) : (self ? [self] : []);
        for (const o of list) if (o !== p) { o.removed = true; o.hiddenByLogic = false; }
        this.updateBoss();
        break;
      }
      case 'show':
        for (const o of this.inGroup(a.group)) {
          if (has(o, 'mover')) {
            this.groupsOff[a.group] = false;
          } else if (!has(o, 'door') && !has(o, 'switch')) {
            if (o.removed && !o.hiddenByLogic) continue;
            o.removed = false;
            o.hiddenByLogic = false;
            o.visible = true;
          }
        }
        this.updateBoss();
        break;
      case 'hide':
        for (const o of this.inGroup(a.group)) {
          if (o !== p && !has(o, 'door') && !has(o, 'switch') && !(o.removed && !o.hiddenByLogic)) {
            o.removed = true;
            o.hiddenByLogic = true;
            o.visible = false;
          }
        }
        this.updateBoss();
        break;
      case 'open': this.setGroup(a.group, true); break;
      case 'toggle': this.toggleGroup(a.group); break;
      case 'give':
      case 'take': {
        const sign = type === 'give' ? 1 : -1;
        const n = Math.max(1, Math.round(Number(a.n) || 1));
        if (a.key) {
          this.inventory.keys[a.key] = Math.max(0, (this.inventory.keys[a.key] || 0) + sign * n);
          if (sign > 0) this.emit('keyPickup', self, { color: a.key });
        } else if (a.item) {
          this.inventory.items[a.item] = Math.max(0, (this.inventory.items[a.item] || 0) + sign * n);
          if (sign > 0) this.grantItem(a.item);
        }
        break;
      }
      case 'sound': this.emit('sfx', self, { preset: a.preset }); break;
      case 'shake': this.emit('shake', self); break;
      case 'move': {
        const dx = Number(a.dx) || 0;
        const dz = Number(a.dz) || 0;
        for (const o of this.inGroup(a.group)) {
          if (this.isPlanet) {
            const up = o._up || normVec3(o.x, o.y, o.z);
            const b = tangentBasisFromCam(up, o._fwd || { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
            const ps = planetStep(
              { x: o.x, y: o.y, z: o.z },
              { x: b.right.x * dx - b.forward.x * dz, y: b.right.y * dx - b.forward.y * dz, z: b.right.z * dx - b.forward.z * dz },
              o._fwd || b.forward,
              this.planetR
            );
            o.x = ps.pos.x;
            o.y = ps.pos.y;
            o.z = ps.pos.z;
            o._up = ps.up;
            o._fwd = ps.fwd;
            o._homeR = Math.hypot(o.x, o.y, o.z);
            if (o.home) {
              o.home.x = o.x;
              o.home.y = o.y;
              o.home.z = o.z;
            }
          } else {
            o.x = clamp(o.x + dx, this.limits.minX, this.limits.maxX);
            o.z = clamp(o.z + dz, this.limits.minZ, this.limits.maxZ);
            if (o.home) {
              o.home.x = o.x;
              o.home.z = o.z;
            }
          }
          o._planetPatrol = null;
          o.wanderTo = null;
        }
        break;
      }
      case 'var': this.emit('var', null, { name: a.name, value: a.value }); break;
    }
  }

  grantItem(name) {
    const p = this.player;
    if (!p) return;
    const give = name === 'sword' ? 'melee'
      : name === 'shield' ? 'parry'
        : name === 'boots' ? 'doubleJump'
          : name === 'wings' ? 'dash'
            : null;
    if (give && !has(p, give)) p.behaviors = p.behaviors.concat([{ type: give, enabled: true }]);
  }

  // ---- collision ----
  isBlocker(b) {
    return !b.removed && (has(b, 'solid') || (has(b, 'door') && !b.open));
  }

  blockedByObject(o, end, sweep) {
    if (o !== this.player) return false;
    const feet = this.isPlanet ? Math.hypot(end.x, end.y, end.z) : o.y;
    return this.objects.some(b => {
      if (b === o || !this.isBlocker(b)) return false;
      const base = this.isPlanet ? Math.hypot(b.x, b.y, b.z) : b.y;
      if (feet >= base + (b.kind === 'tree' ? 2 : 1) * b.scale || feet + 1.15 * o.scale <= base + 0.1) return false;
      const radius = 0.48 * (o.scale + b.scale);
      if (sweep) return touchesSegment(o, end, b, radius, this.isPlanet, false);
      return Math.hypot(end.x - b.x, this.isPlanet ? end.y - b.y : 0, end.z - b.z) < radius;
    });
  }

  blocked(o, x, z, step = 0, sweep = false) {
    return this.terrain.blocked(x, z, o.y, 1.15 * o.scale, 0.3 * o.scale, step, sweep ? o : null) ||
      this.blockedByObject(o, { x, y: o.y, z }, sweep);
  }

  blockedPlanet(o, px, py, pz, step = 0, sweep = false) {
    return this.terrain.planetBlocked(px, py, pz, 0.3 * o.scale, 1.15 * o.scale, step, sweep ? o : null) ||
      this.blockedByObject(o, { x: px, y: py, z: pz }, sweep);
  }

  move(o, dx, dz, sweep = false) {
    const b = this.limits;
    const x = clamp(o.x + dx, b.minX, b.maxX);
    const z = clamp(o.z + dz, b.minZ, b.maxZ);
    const wasGrounded = !!o.grounded;
    const step = wasGrounded ? PHYSICS.stepUp : 0;
    let travel = 1;
    if (sweep) {
      const sx = x - o.x, sz = z - o.z;
      if (this.blocked(o, x, z, step, true)) {
        travel = lastClearFraction(t => this.blocked(o, o.x + t * sx, o.z + t * sz, step, true));
      }
      o.x += sx * travel;
      o.z += sz * travel;
    } else {
      if (!this.blocked(o, x, o.z, step)) o.x = x;
      if (!this.blocked(o, o.x, z, step)) o.z = z;
    }
    if (step) {
      const sup = this.terrain.support(o.x, o.z, o.y + step - 0.12, 0.28 * o.scale);
      const top = sup.top;
      if (top > o.y + 0.001 && top <= o.y + step) {
        o.y = top;
      } else if (wasGrounded && !o.carrier && (o.vy || 0) <= 0 && Number.isFinite(top) && o.y > top) {
        const downMax = Math.max(step, Math.hypot(dx, dz) * 1.15 + 0.16);
        if (o.y - top <= downMax) {
          const supDown = this.terrain.support(o.x, o.z, o.y + 0.12, 0.28 * o.scale);
          if (Number.isFinite(supDown.top) && o.y - supDown.top <= downMax && (!supDown.block || isSlopeShape(supDown.block))) {
            o.y = supDown.top;
          }
        }
      }
    }
    return travel === 1;
  }

  movePlanet(o, sx, sy, sz, sweep = false) {
    const wasGrounded = !!o.grounded;
    const step = wasGrounded ? PHYSICS.stepUp : 0;
    const r0 = Math.hypot(o.x, o.y, o.z) || this.planetR;
    const advance = t => planetStep(o, { x: sx * t, y: sy * t, z: sz * t }, o._fwd, this.planetR);
    const blocked = ({ pos }) => this.blockedPlanet(o, pos.x, pos.y, pos.z, step, sweep);
    let res = advance(1);
    const fullStep = !blocked(res);
    if (!fullStep) res = advance(sweep ? lastClearFraction(t => blocked(advance(t))) : 0.4);
    if (fullStep || sweep || !blocked(res)) {
      o.x = res.pos.x;
      o.y = res.pos.y;
      o.z = res.pos.z;
      o._up = res.up;
      o._fwd = res.fwd;
    }
    if (step > 0) {
      const sup = this.terrain.planetSupport(o.x, o.y, o.z, 0.28 * o.scale, step);
      const u = o._up || { x: 0, y: 1, z: 0 };
      const downMax = Math.max(step, Math.hypot(sx, sy, sz) * 1.15 + 0.16);
      if (sup.top > r0 + 0.001 && sup.top <= r0 + step) {
        o.x = u.x * sup.top;
        o.y = u.y * sup.top;
        o.z = u.z * sup.top;
        o._r = sup.top;
      } else if (wasGrounded && (o.vy || 0) <= 0 && Number.isFinite(sup.top) && r0 > sup.top && r0 - sup.top <= downMax && (!sup.block || isSlopeShape(sup.block))) {
        o.x = u.x * sup.top;
        o.y = u.y * sup.top;
        o.z = u.z * sup.top;
        o._r = sup.top;
      }
    }
    return fullStep;
  }

  moveDash(o, dx, dy, dz) {
    // Keep terrain steps inside the player's footprint as it follows slopes or a globe.
    const stride = clamp(0.3 * o.scale, 0.06, 0.25);
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / stride));
    const path = [{ x: o.x, y: o.y, z: o.z }];
    for (let i = 0; i < steps; i++) {
      const clear = this.isPlanet
        ? this.movePlanet(o, dx / steps, dy / steps, dz / steps, true)
        : this.move(o, dx / steps, dz / steps, true);
      path.push({ x: o.x, y: o.y, z: o.z });
      if (!clear) break;
    }
    return path;
  }

  carrierTop(o, feet) {
    let best = -Infinity;
    let carrier = null;
    for (const c of this.objects) {
      if (c === o || c.removed || !has(c, 'carry')) continue;
      const half = 0.5 * c.scale + 0.2 * o.scale;
      if (Math.abs(o.x - c.x) < half && (this.side || Math.abs(o.z - c.z) < half)) {
        const top = c.y + 0.3 * c.scale;
        if (top <= feet + 0.12 && top > best) {
          best = top;
          carrier = c;
        }
      }
    }
    return { top: best, carrier };
  }

  support(o, feet) {
    const r = 0.28 * o.scale;
    const s = this.terrain.support(o.x, o.z, feet, r);
    const c = this.carrierTop(o, feet);
    if (c.top > s.top) return { top: c.top, block: null, tile: null, carrier: c.carrier };
    s.carrier = null;
    return s;
  }

  groundedSupport(o) {
    if (!o.grounded || o.vy > 0) return null;
    const feet = this.isPlanet ? Math.hypot(o.x, o.y, o.z) : o.y;
    const sup = this.isPlanet ? this.terrain.planetSupport(o.x, o.y, o.z, 0.28 * o.scale) : this.support(o, feet + 0.08);
    return Math.abs(feet - sup.top) < GROUND_TOLERANCE ? sup : null;
  }

  refreshDriveBoost(o) {
    const sup = this.groundedSupport(o);
    if (sup && (sup.tile === 'conveyor' || sup.tile === 'bounce')) o.boostT = 0.9;
  }

  surface(o, sup) {
    const isPlayer = o === this.player;
    if (!sup || !sup.tile) return;
    const spec = TILESETS[sup.tile] || {};
    if (spec.hazard && isPlayer) this.hit();
    if (spec.crumble && sup.block && this.crumbling.every(c => c.block !== sup.block)) {
      this.crumbling.push({ block: sup.block, t: spec.crumble });
    }
  }

  _applyLanding(o, prevH, floorH, tile, carrier, isPlayer) {
    o.vy = 0;
    o.grounded = true;
    o.carrier = carrier || null;
    const spec = tile && TILESETS[tile];
    if (spec && spec.bounce && prevH > floorH + 0.02) {
      o.vy = spec.bounce;
      o.grounded = false;
      o.jumpCut = true;
      this.emit('spring', o);
    } else if (isPlayer && prevH > floorH + 0.3) {
      this.emit('land', o);
    }
    return floorH;
  }

  vertical(o, dt, jumpReq) {
    if (this.isPlanet) return this.verticalPlanet(o, dt, jumpReq);
    const isPlayer = o === this.player;
    const old = o.y;
    const h = 1.15 * o.scale;
    const r = 0.28 * o.scale;
    const fluid = this.terrain.fluidAt(o.x, o.y + 0.1, o.z);
    if (isPlayer && fluid && !o.inFluid) this.emit('splash', o);
    o.inFluid = !!fluid;
    let sup = this.support(o, o.y + 0.08);
    let floor = sup.top;
    o.grounded = Number.isFinite(floor) && Math.abs(o.y - floor) < GROUND_TOLERANCE && o.vy <= 0;
    o.carrier = o.grounded ? sup.carrier : null;
    if (o.grounded) {
      o.y = floor;
      o.vy = 0;
      this.surface(o, sup);
      if (isPlayer) {
        this.coyoteT = this.coyote;
        const dj = behavior(o, 'doubleJump');
        o.airJumps = dj ? Math.round(param(dj, 'count')) : 0;
        o.jumpCut = false;
      }
    } else if (isPlayer) {
      this.coyoteT = Math.max(0, this.coyoteT - dt);
    }

    let jumped = false;
    if (jumpReq) {
      const jb = behavior(o, 'jump');
      const power = param(jb || { type: 'jump' }, 'power');
      if (o.grounded || (isPlayer && this.coyoteT > 0)) {
        o.vy = power;
        o.grounded = false;
        jumped = true;
        this.coyoteT = 0;
        this.emit('jump', o);
      } else if (fluid) {
        o.vy = SWIM_JUMP;
        jumped = true;
        this.emit('jump', o);
      } else if (isPlayer && has(o, 'wallJump') && this.touchingWall(o)) {
        const f = this.facing(o);
        o.vy = param(behavior(o, 'wallJump'), 'power');
        o.ix = -f.x * KNOCKBACK;
        o.iz = -f.z * KNOCKBACK;
        if (o.facing) o.facing = -o.facing;
        o.angle += Math.PI;
        jumped = true;
        this.emit('wallJump', o);
      } else if (isPlayer && o.airJumps > 0) {
        o.airJumps--;
        o.vy = power * 0.9;
        jumped = true;
        this.emit('doubleJump', o);
      }
      if (jumped && isPlayer) this.jumpBufferT = 0;
    }

    if (o.dashT > 0) {
      o.vy = 0;
    } else {
      o.vy -= this.gravity * (fluid ? TILESETS.water.gravity : 1) * dt;
      if (fluid) o.vy = Math.max(o.vy, -2.5);
    }

    let next = o.y + o.vy * dt;
    if (o.vy > 0) {
      const ceiling = this.terrain.ceiling(o.x, o.z, old + h - 0.01, next + h, r);
      if (Number.isFinite(ceiling)) {
        next = ceiling - h;
        o.vy = 0;
      }
    }
    const hasBase = this.terrain.hasHeightfield && this.terrain.baseAt(o.x, o.z);
    const baseY = hasBase ? this.terrain.surfaceY(o.x, o.z) : -Infinity;
    if (o.vy <= 0) {
      sup = this.support(o, old + 0.04);
      floor = sup.top;
      const isOverhang = !!(sup.block || sup.carrier);
      if (isOverhang && Number.isFinite(floor) && next <= floor && old >= floor - 0.1) {
        next = this._applyLanding(o, old, floor, sup.tile, sup.carrier, isPlayer);
      } else if (hasBase && next <= baseY) {
        const baseTile = this.terrain.tileAt(o.x, o.z) || this.terrain.map.tileset;
        next = this._applyLanding(o, old, baseY, baseTile, null, isPlayer);
      } else if (!isOverhang && !hasBase && Number.isFinite(floor) && next <= floor && old >= floor - 0.1) {
        next = this._applyLanding(o, old, floor, sup.tile, null, isPlayer);
      }
    }
    if (hasBase && next < baseY) {
      next = baseY;
      if (o.vy < 0) o.vy = 0;
    }

    o.y = next;
    const voidY = this._voidY(o.x, o.z);
    if (o.y < voidY) {
      if (isPlayer) this.hit();
      else Object.assign(o, o.home, { vy: 0 });
    }
    return jumped;
  }

  verticalPlanet(o, dt, jumpReq) {
    const isPlayer = o === this.player;
    const r0 = Math.hypot(o.x, o.y, o.z) || this.planetR;
    const up = normVec3(o.x, o.y, o.z);
    o._up = up;
    const sc = 0.28 * o.scale;
    const fluid = this.terrain.planetFluidAt(o.x, o.y, o.z);
    if (isPlayer && fluid && !o.inFluid) this.emit('splash', o);
    o.inFluid = !!fluid;

    let sup = this.terrain.planetSupport(o.x, o.y, o.z, sc);
    let floorR = sup.top;
    o.grounded = Number.isFinite(floorR) && Math.abs(r0 - floorR) < GROUND_TOLERANCE && o.vy <= 0;
    o.carrier = null;

    let r = r0;
    if (o.grounded) {
      r = floorR;
      o.vy = 0;
      this.surface(o, sup);
      if (isPlayer) {
        this.coyoteT = this.coyote;
        const dj = behavior(o, 'doubleJump');
        o.airJumps = dj ? Math.round(param(dj, 'count')) : 0;
        o.jumpCut = false;
      }
    } else if (isPlayer) {
      this.coyoteT = Math.max(0, this.coyoteT - dt);
    }

    let jumped = false;
    if (jumpReq) {
      const jb = behavior(o, 'jump');
      const power = param(jb || { type: 'jump' }, 'power');
      if (o.grounded || (isPlayer && this.coyoteT > 0)) {
        o.vy = power;
        o.grounded = false;
        jumped = true;
        this.coyoteT = 0;
        this.emit('jump', o);
      } else if (fluid) {
        o.vy = SWIM_JUMP;
        jumped = true;
        this.emit('jump', o);
      } else if (isPlayer && has(o, 'wallJump') && this.touchingWall(o)) {
        const f3 = o._fwd || { x: 0, y: 0, z: 1 };
        o.vy = param(behavior(o, 'wallJump'), 'power');
        o._imp3 = { x: -f3.x * KNOCKBACK, y: -f3.y * KNOCKBACK, z: -f3.z * KNOCKBACK };
        o._fwd = { x: -f3.x, y: -f3.y, z: -f3.z };
        jumped = true;
        this.emit('wallJump', o);
      } else if (isPlayer && o.airJumps > 0) {
        o.airJumps--;
        o.vy = power * 0.9;
        jumped = true;
        this.emit('doubleJump', o);
      }
      if (jumped && isPlayer) this.jumpBufferT = 0;
    }

    if (o.dashT > 0) {
      o.vy = 0;
    } else {
      o.vy -= this.gravity * (fluid ? TILESETS.water.gravity : 1) * dt;
      if (fluid) o.vy = Math.max(o.vy, -2.5);
    }

    const hasGround = this.terrain.map.base !== false && !!this.terrain.planet;
    const groundR = hasGround ? this.terrain.planet.sampleRadius(up.x, up.y, up.z) : -Infinity;
    const h = 1.15 * o.scale;
    let rNext = r + o.vy * dt;
    if (o.vy > 0) {
      const ceilingR = this.terrain.planetCeiling(o.x, o.y, o.z, sc, r + h - 0.01, rNext + h);
      if (Number.isFinite(ceilingR)) {
        rNext = ceilingR - h;
        o.vy = 0;
      }
    }
    if (o.vy <= 0) {
      const isOverhang = !!sup.block;
      if (isOverhang && Number.isFinite(floorR) && rNext <= floorR && r >= floorR - 0.15) {
        rNext = this._applyLanding(o, r, floorR, sup.tile, null, isPlayer);
      } else if (hasGround && rNext <= groundR) {
        const baseTile = this.terrain.planet.sampleBiome(up.x, up.y, up.z);
        rNext = this._applyLanding(o, r, groundR, baseTile, null, isPlayer);
      }
    }
    if (hasGround && rNext < groundR) {
      rNext = groundR;
      if (o.vy < 0) o.vy = 0;
    }

    if (rNext < this.planetR * 0.4) {
      if (isPlayer) {
        this.hit();
        return jumped;
      }
      Object.assign(o, o.home, { vy: 0 });
      o._up = normVec3(o.x, o.y, o.z);
      o._r = Math.hypot(o.x, o.y, o.z);
      return jumped;
    }

    o.x = up.x * rNext;
    o.y = up.y * rNext;
    o.z = up.z * rNext;
    o._r = rNext;
    return jumped;
  }

  facing(o) {
    if (this.isPlanet && o._fwd) return { x: o._fwd.x, z: o._fwd.z, y: o._fwd.y };
    if (this.side) return { x: o.facing || 1, z: 0 };
    return { x: Math.sin(o.angle || 0), z: Math.cos(o.angle || 0) };
  }

  touchingWall(o) {
    if (this.isPlanet) {
      const f = o._fwd || { x: 0, y: 0, z: 1 };
      return this.terrain.planetBlocked(o.x + f.x * 0.15, o.y + f.y * 0.15, o.z + f.z * 0.15, 0.3 * o.scale, 1.1 * o.scale, 0.05);
    }
    const f = this.facing(o);
    return this.terrain.blocked(o.x + f.x * 0.15, o.z + f.z * 0.15, o.y + 0.05, 1.1 * o.scale, 0.3 * o.scale);
  }

  // ---- combat ----
  damage(o, amount, source) {
    if (o.removed || o === this.player) return;
    if (o.hp !== undefined) {
      if (o.hurtT > 0) return;
      o.hp -= amount;
      o.hurtT = PHYSICS.enemyIframes;
      o.hitFlash = 0.2;
      if (source) {
        if (this.isPlanet) {
          const up = o._up || normVec3(o.x, o.y, o.z);
          const rx = o.x - source.x;
          const ry = o.y - source.y;
          const rz = o.z - source.z;
          const dot = rx * up.x + ry * up.y + rz * up.z;
          const t = normVec3(rx - up.x * dot, ry - up.y * dot, rz - up.z * dot, 1, 0, 0);
          o._imp3 = { x: t.x * KNOCKBACK * 0.6, y: t.y * KNOCKBACK * 0.6, z: t.z * KNOCKBACK * 0.6 };
        } else {
          const dx = o.x - source.x;
          const dz = this.side ? 0 : o.z - source.z;
          const d = Math.hypot(dx, dz) || 1;
          o.ix = (dx / d) * KNOCKBACK * 0.6;
          o.iz = (dz / d) * KNOCKBACK * 0.6;
        }
      }
      this.emit('hit', o, { value: amount });
      this.updateBoss();
      if (o.hp > 0) return;
    }
    this.defeat(o);
  }

  defeat(o) {
    o.removed = true;
    this.addScore(Number.isFinite(o.value) ? o.value : 1);
    this.burst(o.x, o.z, o.color, 18, o.y + 0.5);
    this.emit('enemyDefeat', o);
    this.trigger('defeat', { object: o });
    this.updateBoss();
  }

  updateBoss() {
    const b = this.objects.find(o => !o.removed && has(o, 'boss'));
    if (!b) {
      this.boss = null;
      return;
    }
    const phases = Math.round(param(behavior(b, 'boss'), 'phases'));
    const max = b.maxHp || 1;
    const hp = Math.max(0, b.hp === undefined ? max : b.hp);
    const phase = Math.min(phases, 1 + Math.floor((1 - hp / max) * phases));
    if (this.boss && this.boss.id === b.id && phase > this.boss.phase) {
      this.emit('bossPhase', b, { value: phase });
    }
    this.boss = { id: b.id, name: b.name, hp, max, phase };
  }

  attackable(o) {
    return has(o, 'health') || has(o, 'hazard') || has(o, 'breakable') || (has(o, 'spawner') && behavior(o, 'spawner').onHit);
  }

  _planetAimDir(o, input, isFirst) {
    const up = o._up || normVec3(o.x, o.y, o.z);
    const camF = input && (input.camFwd || input.camForward);
    if (isFirst && camF) {
      return normVec3(camF.x, camF.y, camF.z);
    }
    let dir = o._fwd || { x: 0, y: 0, z: 1 };
    if (isFirst && input && Number.isFinite(input.lookPitch)) {
      const right = crossVec3(dir, up);
      const rN = normVec3(right.x, right.y, right.z, 1, 0, 0);
      const tilted = rodriguesRotate(dir, rN, -(input.lookPitch || 0));
      dir = normVec3(tilted.x, tilted.y, tilted.z);
    }
    return dir;
  }

  _projSpawn(o, isFirst, isPlanet) {
    const camH = (this.project.camera && Number.isFinite(this.project.camera.height)) ? this.project.camera.height : 1.35;
    const sc = o.scale || 1;
    return {
      hOff: (isFirst ? Math.min(0.95, camH * 0.68) : 0.65) * sc,
      fwdOff: isFirst ? (isPlanet ? 1.0 : 0.95) : 0.5,
    };
  }

  melee(p, input = {}) {
    const mb = behavior(p, 'melee');
    const range = param(mb, 'range') * p.scale + 0.3;
    const dmg = param(mb, 'damage');
    const isFirst = !!(this.project.camera && this.project.camera.preset === 'first');
    p.attackT = ATTACK_TIME;
    p.cooldown = param(mb, 'cooldown');
    this.emit('attack', p);

    if (this.isPlanet) {
      let f3 = p._fwd || { x: 0, y: 0, z: 1 };
      if (isFirst && input) {
        const up = p._up || normVec3(p.x, p.y, p.z);
        const camF = input.camFwd || input.camForward;
        if (camF) {
          const dot = (camF.x || 0) * up.x + (camF.y || 0) * up.y + (camF.z || 0) * up.z;
          f3 = normVec3((camF.x || 0) - up.x * dot, (camF.y || 0) - up.y * dot, (camF.z || 0) - up.z * dot, f3.x, f3.y, f3.z);
        } else if (Number.isFinite(input.moveYaw)) {
          f3 = tangentBasisFromCam(up, { x: -Math.sin(input.moveYaw), y: 0, z: -Math.cos(input.moveYaw) }, { x: 0, y: 1, z: 0 }, f3).forward;
        }
      }
      for (const o of this.objects) {
        if (o === p || o.removed || !this.attackable(o)) continue;
        const dx = o.x - p.x;
        const dy = o.y - p.y;
        const dz = o.z - p.z;
        const d = Math.hypot(dx, dy, dz);
        if (d > range + 0.3 * o.scale) continue;
        if (d > 0.6 && (dx * f3.x + dy * f3.y + dz * f3.z) / d < 0.2) continue;
        const sp = behavior(o, 'spawner');
        if (sp && sp.onHit) {
          this.spawnFrom(o, sp);
          this.emit('hit', o);
          continue;
        }
        this.damage(o, dmg, p);
      }
      for (const b of this.bullets) {
        if (b.from === 'enemy' && Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) < range) {
          b.from = 'player';
          b.dx = -b.dx;
          b.dy = -(b.dy || 0);
          b.dz = -b.dz;
          b.life = 2;
          this.emit('parry', p);
        }
      }
      return;
    }

    let f = this.facing(p);
    if (isFirst && !this.side && input) {
      if (Number.isFinite(input.moveYaw)) {
        f = { x: -Math.sin(input.moveYaw), z: -Math.cos(input.moveYaw) };
      } else if (input.camFwd || input.camForward) {
        const cf = input.camFwd || input.camForward;
        const fl = Math.hypot(cf.x || 0, cf.z || 0);
        if (fl > 1e-6) f = { x: cf.x / fl, z: cf.z / fl };
      }
    }
    for (const o of this.objects) {
      if (o === p || o.removed || !this.attackable(o)) continue;
      const dx = o.x - p.x;
      const dz = this.side ? 0 : o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > range + 0.3 * o.scale || Math.abs(o.y - p.y) > 1.4) continue;
      if (d > 0.6 && (dx * f.x + dz * f.z) / d < 0.2) continue;
      const sp = behavior(o, 'spawner');
      if (sp && sp.onHit) {
        this.spawnFrom(o, sp);
        this.emit('hit', o);
        continue;
      }
      this.damage(o, dmg, p);
    }
    for (const b of this.bullets) {
      if (b.from === 'enemy' && Math.hypot(b.x - p.x, b.z - p.z) < range) {
        b.from = 'player';
        b.dx = -b.dx;
        b.dz = -b.dz;
        b.life = 2;
        this.emit('parry', p);
      }
    }
  }

  castSpell(o, input) {
    const sb = behavior(o, 'spell');
    if (!sb) return;
    const element = sb.element || 'fire';
    const speed = param(sb, 'speed') || 11;
    const range = param(sb, 'range') || 14;
    const dmg = param(sb, 'damage') || 2;
    const cd = param(sb, 'cooldown') || 0.55;
    const isFirst = !!(this.project.camera && this.project.camera.preset === 'first');
    const spOff = this._projSpawn(o, isFirst, this.isPlanet);
    let dx = 0;
    let dy = 0;
    let dz = -1;
    let bx = o.x;
    let by = o.y;
    let bz = o.z;

    if (this.isPlanet) {
      const up = o._up || normVec3(o.x, o.y, o.z);
      const dir = this._planetAimDir(o, input, isFirst);
      dx = dir.x;
      dy = dir.y;
      dz = dir.z;
      bx = o.x + dx * spOff.fwdOff + up.x * spOff.hOff;
      by = o.y + dy * spOff.fwdOff + up.y * spOff.hOff;
      bz = o.z + dz * spOff.fwdOff + up.z * spOff.hOff;
    } else {
      if (this.side) {
        dx = o.facing || 1;
        dz = 0;
        dy = 0;
      } else if (isFirst) {
        const yaw = (input && input.moveYaw) || 0;
        const pitch = (input && input.lookPitch) || 0;
        dx = -Math.sin(yaw) * Math.cos(pitch);
        dz = -Math.cos(yaw) * Math.cos(pitch);
        dy = -Math.sin(pitch);
      } else {
        const f = this.facing(o);
        dx = f.x;
        dz = f.z;
        dy = 0;
      }
      bx = o.x + dx * spOff.fwdOff;
      bz = o.z + dz * spOff.fwdOff;
      by = o.y + spOff.hOff;
    }

    this.bullets.push({
      x: bx,
      y: by,
      z: bz,
      dx,
      dy,
      dz,
      speed,
      life: range / Math.max(1, speed),
      from: 'player',
      isSpell: true,
      element,
      damage: dmg,
      pierceLeft: element === 'arcane' ? 1 : 0,
      hitIds: element === 'arcane' ? [] : null,
      isPlanet: this.isPlanet,
    });
    o.castT = CAST_TIME;
    o.spellCd = cd;
    this.emit('spell', o, { element });
  }

  spawnFrom(o, sp) {
    const alive = this.objects.filter(s => !s.removed && s.spawnedBy === o.id).length;
    if (alive >= Math.round(param(sp, 'max'))) return null;
    const a = this.rng() * Math.PI * 2;
    const r = 0.9 + 0.6 * this.rng();
    let sx = o.x + Math.cos(a) * r;
    let sz = this.side ? o.z : o.z + Math.sin(a) * r;
    let sy = o.y;
    if (this.isPlanet) {
      const up = o._up || normVec3(o.x, o.y, o.z);
      const b = tangentBasisFromCam(up, o._fwd, null);
      const stepV = {
        x: (b.right.x * Math.cos(a) + b.forward.x * Math.sin(a)) * r,
        y: (b.right.y * Math.cos(a) + b.forward.y * Math.sin(a)) * r,
        z: (b.right.z * Math.cos(a) + b.forward.z * Math.sin(a)) * r,
      };
      const ps = planetStep({ x: o.x, y: o.y, z: o.z }, stepV, b.forward, this.planetR);
      sx = ps.pos.x;
      sy = ps.pos.y;
      sz = ps.pos.z;
    }
    const s = this.spawn(sp.kind || 'fruit', sx, sz, { y: sy });
    if (s) {
      s.spawnedBy = o.id;
    }
    return s;
  }

  _checkScoreWin(hasLiveGoal) {
    if (
      this.project.rules.targetScore > 0 &&
      this.score >= this.project.rules.targetScore &&
      !this.boss &&
      !this.raceInfo &&
      !hasLiveGoal &&
      ['racing', 'shooter', 'grandprix'].indexOf(this.project.genre) >= 0
    ) {
      this.win();
    }
  }

  _updateRacerProgress(racer, rawPts) {
    if (!racer || !rawPts || rawPts.length < 3) return;
    let pts = rawPts;
    if (rawPts.length === 3) {
      if (!rawPts._dense) {
        const dense = [];
        for (let i = 0; i < 3; i++) {
          const a = rawPts[i];
          const b = rawPts[(i + 1) % 3];
          dense.push(a, {
            x: (a.x + b.x) * 0.5,
            y: ((a.y || 0) + (b.y || 0)) * 0.5,
            z: (a.z + b.z) * 0.5,
          });
        }
        rawPts._dense = dense;
      }
      pts = rawPts._dense;
    }
    const N = pts.length;
    let bestIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < N; i++) {
      const dx = pts[i].x - racer.x;
      const dy = this.isPlanet ? ((pts[i].y || 0) - racer.y) : 0;
      const dz = pts[i].z - racer.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    const prevIdx = racer._trackIdx;
    const preStartIdx = N >= 6 ? N - 2 : N - 1;
    let sector = racer._lapSector || 0;
    const s1Min = Math.floor(N * 0.25);
    const s1Max = Math.floor(N * 0.65);
    const s2Min = Math.floor(N * 0.55);
    if (prevIdx !== undefined) {
      if (sector === 0 && bestIdx >= s1Min && bestIdx <= s1Max) sector = 1;
      if (sector === 1 && bestIdx >= s2Min && bestIdx < preStartIdx) sector = 2;
      if (prevIdx >= preStartIdx && bestIdx <= 1 && sector === 2) {
        racer.lap = (racer.lap || 1) + 1;
        sector = 0;
      } else if (prevIdx <= 1 && bestIdx >= preStartIdx && (racer.lap || 1) > 1) {
        racer.lap--;
        sector = 2;
      }
    }
    racer._lapSector = sector;
    racer._halfLap = sector >= 2;
    racer._trackIdx = bestIdx;

    const nextPt = pts[(bestIdx + 1) % N];
    const sdx = nextPt.x - pts[bestIdx].x;
    const sdy = this.isPlanet ? ((nextPt.y || 0) - (pts[bestIdx].y || 0)) : 0;
    const sdz = nextPt.z - pts[bestIdx].z;
    const segLen = Math.hypot(sdx, sdy, sdz) || 1;
    const tx = sdx / segLen;
    const ty = sdy / segLen;
    const tz = sdz / segLen;
    const rdx = racer.x - pts[bestIdx].x;
    const rdy = this.isPlanet ? (racer.y - (pts[bestIdx].y || 0)) : 0;
    const rdz = racer.z - pts[bestIdx].z;
    const proj = clamp((rdx * tx + rdy * ty + rdz * tz) / segLen, 0, 1);
    const preStartGate = Math.min(preStartIdx, Math.ceil(N * 0.75));
    const preStartOffset = ((racer.lap || 1) === 1 && sector === 0 && bestIdx >= preStartGate) ? -N : 0;
    racer.raceProgress = ((racer.lap || 1) - 1) + (bestIdx + preStartOffset + proj) / N;
  }

  updateRaceInfo() {
    const aiRacers = this.objects.filter(o => !o.removed && has(o, 'aiDrive'));
    if (!aiRacers.length) {
      this.raceInfo = null;
      return;
    }
    const trackCar = aiRacers.find(o => o.path && o.path.length >= 3);
    const pts = trackCar ? trackCar.path : null;
    if (this.player && pts) {
      this._updateRacerProgress(this.player, pts);
    }
    for (let i = 0; i < aiRacers.length; i++) {
      const ai = aiRacers[i];
      const aiPts = (ai.path && ai.path.length >= 3) ? ai.path : pts;
      if (aiPts) this._updateRacerProgress(ai, aiPts);
    }
    const racers = this.objects.filter(o => !o.removed && (has(o, 'drive') || has(o, 'aiDrive')));
    const sorted = racers.slice().sort((a, b) => {
      const diff = (b.raceProgress || 0) - (a.raceProgress || 0);
      if (Math.abs(diff) > 1e-9) return diff;
      if (a === this.player && b !== this.player) return -1;
      if (b === this.player && a !== this.player) return 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const p = this.player;
    const rank = p ? Math.max(1, sorted.indexOf(p) + 1) : 1;
    const totalLaps = Number.isFinite(Number(this.scene.totalLaps)) && this.scene.totalLaps > 0
      ? Math.round(this.scene.totalLaps)
      : (this.project.rules && Number.isFinite(Number(this.project.rules.laps)) && this.project.rules.laps > 0
        ? Math.round(this.project.rules.laps)
        : 3);
    this.raceInfo = {
      lap: Math.min(totalLaps, (p && p.lap) || 1),
      totalLaps,
      rank,
      totalRacers: racers.length,
    };
    if (this.started && p && p.lap > totalLaps && !this.won && !this.lost) {
      if (rank === 1) this.win();
      else this.lose();
    }
  }

  // ---- main loop ----
  update(dt, input = {}) {
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.05) : 0;
    this.invincible = Math.max(0, this.invincible - dt);
    this.talkCooldown = Math.max(0, this.talkCooldown - dt);
    this.particles = this.particles.filter(pt => {
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.z += pt.vz * dt;
      pt.y += pt.vy * dt;
      pt.vy -= 6 * dt;
      return pt.life > 0;
    });
    if (this.won || this.lost) return;
    this.time += dt;
    if (this.project.rules.timeLimit && this.time >= this.project.rules.timeLimit) {
      this.lose();
      this.flushEndVm();
      return;
    }

    const p = this.player;
    const jumpHeld = input.jump !== undefined ? !!input.jump : !!input.action;
    let dashPath;
    const attackHeld = input.attack !== undefined ? (!!input.attack || !!input.parry) : (!!input.action && !(p && has(p, 'jump')));
    const spellHeld = !!input.spell;
    const pressed = input.action && !this.actionWasDown;
    this.actionWasDown = !!input.action;
    const jumpPressed = jumpHeld && !this.jumpWasDown;
    this.jumpWasDown = jumpHeld;
    const attackPressed = attackHeld && !this.attackWasDown;
    this.attackWasDown = attackHeld;
    const spellPressed = spellHeld && !this.spellWasDown;
    this.spellWasDown = spellHeld;
    const dashPressed = !!input.dash && !this.dashWasDown;
    this.dashWasDown = !!input.dash;
    const interactPressed = !!input.interact && !this.interactWasDown;
    this.interactWasDown = !!input.interact;

    if (jumpPressed) this.jumpBufferT = this.jumpBuffer;
    else this.jumpBufferT = Math.max(0, this.jumpBufferT - dt);

    if (pressed) this.trigger('press', { button: 'action' });
    if (attackPressed) this.trigger('press', { button: 'attack' });
    if (spellPressed) this.trigger('press', { button: 'spell' });
    if (interactPressed) this.trigger('press', { button: 'interact' });

    for (let i = 0; i < this.crumbling.length; i++) {
      const c = this.crumbling[i];
      c.t -= dt;
      if (c.t <= 0) {
        if (this.terrain.remove(c.block)) {
          this.terrainVersion++;
          this.emit('terrainDirty', null, { block: c.block });
        }
        this.crumbling.splice(i--, 1);
      }
    }

    for (const o of this.objects) {
      if (o.removed) continue;
      o.cooldown = Math.max(0, o.cooldown - dt);
      o.spellCd = Math.max(0, (o.spellCd || 0) - dt);
      o.castT = Math.max(0, (o.castT || 0) - dt);
      o.chillT = Math.max(0, (o.chillT || 0) - dt);
      o.boostT = Math.max(0, (o.boostT || 0) - dt);
      o.hitFlash = Math.max(0, (o.hitFlash || 0) - dt);
      o.hurtT = Math.max(0, (o.hurtT || 0) - dt);
      o.attackT = Math.max(0, (o.attackT || 0) - dt);
      o.dashT = Math.max(0, (o.dashT || 0) - dt);
      o.dashCd = Math.max(0, (o.dashCd || 0) - dt);
      o.parryT = Math.max(0, (o.parryT || 0) - dt);

      const ox = o.x;
      const oy = o.y;
      const oz = o.z;

      if (o === p && has(o, 'control')) {
        let x = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        let z = this.side ? 0 : (input.down ? 1 : 0) - (input.up ? 1 : 0);
        if (!x && !z && (input.moveX || input.moveZ)) {
          x = clamp(Number(input.moveX) || 0, -1, 1);
          z = this.side ? 0 : clamp(Number(input.moveZ) || 0, -1, 1);
        }
        const len = Math.max(1, Math.hypot(x, z));
        let speed = param(behavior(o, 'control'), 'speed') || 4;
        if (o.chillT > 0) speed *= 0.5;
        const inMag = Math.hypot(x, z);
        const isMove = inMag > 0.15;
        const isDiag = isMove && Math.abs(x) > 0.25 && Math.abs(z) > 0.25;
        if (o._diagLatchT > 0) o._diagLatchT = Math.max(0, o._diagLatchT - dt);
        let allowTurn = false;
        if (isDiag) {
          o._wasDiag = true;
          o._diagLatchT = 0;
          allowTurn = true;
        } else if (isMove) {
          if (o._wasDiag) {
            o._diagLatchT = 0.045;
            o._wasDiag = false;
          }
          if (!(o._diagLatchT > 0)) allowTurn = true;
        } else {
          o._wasDiag = false;
          o._diagLatchT = 0;
        }

        if (this.isPlanet) {
          const up = o._up || normVec3(o.x, o.y, o.z);
          o._up = up;
          const sup = this.groundedSupport(o);
          const spec = (sup && TILESETS[sup.tile]) || {};
          if (o.inFluid) speed *= TILESETS.water.drag;
          else if (sup && sup.tile === 'water') speed *= TILESETS.water.drag;

          const camFwdIn = input.camFwd || input.camForward;
          let basis;
          if (camFwdIn) {
            basis = tangentBasisFromCam(up, camFwdIn, input.camUp, o._fwd);
          } else if (input.camRight) {
            const rf = crossVec3(up, input.camRight);
            basis = tangentBasisFromCam(up, rf, input.camUp, o._fwd);
          } else {
            const yaw = input.moveYaw || 0;
            basis = tangentBasisFromCam(up, { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) }, { x: 0, y: 1, z: 0 }, o._fwd);
          }

          const mx = x / len;
          const mz = -z / len;
          const tvx = (basis.right.x * mx + basis.forward.x * mz) * speed;
          const tvy = (basis.right.y * mx + basis.forward.y * mz) * speed;
          const tvz = (basis.right.z * mx + basis.forward.z * mz) * speed;
          const f = o.grounded && Number.isFinite(spec.friction) ? spec.friction : 1;
          const v3 = o._vel3 || (o._vel3 = { x: 0, y: 0, z: 0 });
          const curMag3 = Math.hypot(v3.x, v3.y, v3.z);
          const tgtMag3 = Math.hypot(tvx, tvy, tvz);
          if (f >= 1) {
            if (curMag3 <= 0.05) {
              v3.x = tvx; v3.y = tvy; v3.z = tvz;
            } else {
              const k = 1 - Math.exp(-24 * dt);
              v3.x += (tvx - v3.x) * k;
              v3.y += (tvy - v3.y) * k;
              v3.z += (tvz - v3.z) * k;
              if (tgtMag3 < 0.05 && Math.hypot(v3.x, v3.y, v3.z) < 0.03) {
                v3.x = 0; v3.y = 0; v3.z = 0;
              }
            }
          } else {
            const k = 1 - Math.exp(-30 * f * dt);
            v3.x += (tvx - v3.x) * k;
            v3.y += (tvy - v3.y) * k;
            v3.z += (tvz - v3.z) * k;
          }

          let cpx = 0;
          let cpy = 0;
          let cpz = 0;
          if (o.grounded && spec.push && sup && sup.block) {
            const blk = sup.block;
            const rB = Math.hypot(blk.x, blk.y, blk.z) || 1;
            const bux = blk.x / rB;
            const buy = blk.y / rB;
            const buz = blk.z / rB;
            const refY = Math.abs(buy) < 0.9 ? 1 : 0;
            const refZ = Math.abs(buy) < 0.9 ? 0 : -1;
            let btx = refY * buz - refZ * buy;
            let bty = refZ * bux;
            let btz = -refY * bux;
            const btl = Math.hypot(btx, bty, btz) || 1;
            btx /= btl; bty /= btl; btz /= btl;
            let bzx = bty * buz - btz * buy;
            let bzy = btz * bux - btx * buz;
            let bzz = btx * buy - bty * bux;
            const bzl = Math.hypot(bzx, bzy, bzz) || 1;
            bzx /= bzl; bzy /= bzl; bzz /= bzl;
            const rv = ROT_VECTORS[(blk.rot || 0) & 3];
            cpx = (btx * rv.x + bzx * rv.z) * spec.push;
            cpy = (bty * rv.x + bzy * rv.z) * spec.push;
            cpz = (btz * rv.x + bzz * rv.z) * spec.push;
          }

          if (dashPressed && has(o, 'dash') && o.dashCd <= 0) {
            const db = behavior(o, 'dash');
            const dir = (x || z) ? normVec3(tvx, tvy, tvz) : (o._fwd || basis.forward);
            const dsp = param(db, 'speed');
            o.dashT = DASH_TIME;
            o.dashCd = param(db, 'cooldown');
            o._dash3 = { x: dir.x * dsp, y: dir.y * dsp, z: dir.z * dsp };
            this.emit('dash', o);
          }

          const decay = Math.exp(-8 * dt);
          const imp = o._imp3 || (o._imp3 = { x: 0, y: 0, z: 0 });
          imp.x *= decay; imp.y *= decay; imp.z *= decay;
          if (Math.hypot(imp.x, imp.y, imp.z) < 0.01) { imp.x = 0; imp.y = 0; imp.z = 0; }

          if (o.dashT > 0 && o._dash3) {
            dashPath = this.moveDash(o, o._dash3.x * dt, o._dash3.y * dt, o._dash3.z * dt);
          } else {
            const nSub = dt > 1 / 30 ? 2 : 1;
            const subDt = dt / nSub;
            for (let si = 0; si < nSub; si++) this.movePlanet(o, (v3.x + cpx + imp.x) * subDt, (v3.y + cpy + imp.y) * subDt, (v3.z + cpz + imp.z) * subDt);
          }
          if (allowTurn) {
            const nu = o._up || up;
            const dDot = tvx * nu.x + tvy * nu.y + tvz * nu.z;
            const tx3 = tvx - nu.x * dDot;
            const ty3 = tvy - nu.y * dDot;
            const tz3 = tvz - nu.z * dDot;
            if (Math.hypot(tx3, ty3, tz3) > 1e-4) {
              const wantFwd = normVec3(tx3, ty3, tz3, 0, 0, 1);
              o._fwd = turnPlanetFwd(o._fwd, wantFwd, nu, 1 - Math.exp(-18 * dt));
            }
          }
        } else {
          let yaw = input.moveYaw || 0;
          if (input.moveYaw === undefined && (input.camFwd || input.camForward)) {
            const cf = input.camFwd || input.camForward;
            yaw = Math.atan2(-cf.x, -cf.z);
          }
          const dx = (x * Math.cos(yaw) + z * Math.sin(yaw)) / len;
          const dz = (z * Math.cos(yaw) - x * Math.sin(yaw)) / len;
          const sup = this.groundedSupport(o);
          const spec = (sup && TILESETS[sup.tile]) || {};
          if (o.inFluid) speed *= TILESETS.water.drag;
          else if (sup && sup.tile === 'water') speed *= TILESETS.water.drag;
          const tvx = dx * speed;
          const tvz = dz * speed;
          const f = o.grounded && Number.isFinite(spec.friction) ? spec.friction : 1;
          const curMag = Math.hypot(o.vx, o.vz);
          const tgtMag = Math.hypot(tvx, tvz);
          if (f >= 1) {
            if (curMag <= 0.05) {
              o.vx = tvx;
              o.vz = tvz;
            } else {
              const k = 1 - Math.exp(-24 * dt);
              o.vx += (tvx - o.vx) * k;
              o.vz += (tvz - o.vz) * k;
              if (tgtMag < 0.05 && Math.hypot(o.vx, o.vz) < 0.03) {
                o.vx = 0;
                o.vz = 0;
              }
            }
          } else {
            const k = 1 - Math.exp(-30 * f * dt);
            o.vx += (tvx - o.vx) * k;
            o.vz += (tvz - o.vz) * k;
          }
          let px = 0;
          let pz = 0;
          if (o.grounded && spec.push) {
            const v = ROT_VECTORS[(sup.block && sup.block.rot) || sup.tileRot || 0];
            px = v.x * spec.push;
            pz = this.side ? 0 : v.z * spec.push;
          }
          if (dashPressed && has(o, 'dash') && o.dashCd <= 0) {
            const db = behavior(o, 'dash');
            const fv = x || z ? { x: dx, z: dz } : this.facing(o);
            const fl = Math.hypot(fv.x, fv.z) || 1;
            o.dashT = DASH_TIME;
            o.dashCd = param(db, 'cooldown');
            o.dashVX = (fv.x / fl) * param(db, 'speed');
            o.dashVZ = this.side ? 0 : (fv.z / fl) * param(db, 'speed');
            this.emit('dash', o);
          }
          const decay = Math.exp(-8 * dt);
          o.ix *= decay;
          o.iz *= decay;
          if (Math.abs(o.ix) < 0.01) o.ix = 0;
          if (Math.abs(o.iz) < 0.01) o.iz = 0;
          if (o.dashT > 0) dashPath = this.moveDash(o, o.dashVX * dt, 0, o.dashVZ * dt);
          else this.move(o, (o.vx + px + o.ix) * dt, (o.vz + pz + o.iz) * dt);
          if (allowTurn) {
            o.angle = lerpAngle(o.angle || 0, Math.atan2(dx, dz), 1 - Math.exp(-18 * dt));
            if (Math.abs(x) > 0.15) o.facing = Math.sign(x);
          }
        }

        if (attackPressed && has(o, 'parry')) o.parryT = PHYSICS.parryWindow;
        if (attackPressed && has(o, 'melee') && o.cooldown <= 0) this.melee(o, input);
      }

      if (has(o, 'drive') && o === p && !has(o, 'aiDrive')) {
        const max = param(behavior(o, 'drive'), 'speed') || 6;
        const fwd = clamp((input.up ? 1 : 0) + (input.moveZ < 0 ? -input.moveZ : 0), 0, 1);
        const rev = clamp((input.down ? 1 : 0) + (input.moveZ > 0 ? input.moveZ : 0), 0, 1);
        const steer = (input.left || input.right) ? ((input.left ? 1 : 0) - (input.right ? 1 : 0)) : clamp(-(input.moveX || 0), -1, 1);
        this.refreshDriveBoost(o);
        const boostMul = o.boostT > 0 ? 1.4 : 1;

        const nSub = dt > 1 / 30 ? 2 : 1;
        const subDt = dt / nSub;
        for (let si = 0; si < nSub; si++) {
          let v = o.velocity || 0;
          if ((rev > 0 && v > 0.1) || (fwd > 0 && v < -0.1)) {
            if (v > 0) v = Math.max(0, v - 14.0 * subDt);
            else v = Math.min(0, v + 14.0 * subDt);
          } else if (fwd > 0 && rev === 0 && v >= -0.2) {
            const targetV = fwd * max * boostMul;
            const kAcc = Math.abs(v) < max * 0.5 ? 5.2 : 3.6;
            v += (targetV - v) * (1 - Math.exp(-kAcc * subDt));
          } else if (rev > 0 && fwd === 0 && v <= 0.1) {
            const targetRev = -rev * max * 0.45;
            v += (targetRev - v) * (1 - Math.exp(-3.8 * subDt));
          } else {
            v *= Math.exp(-2.2 * subDt);
            if (Math.abs(v) < 0.03) v = 0;
          }
          o.velocity = clamp(v, -max * 0.45, max * boostMul);

          const spdRatio = clamp(Math.abs(o.velocity) / Math.max(1, max), 0, 1);
          const steerGate = clamp(Math.abs(o.velocity) / 0.8, 0, 1);
          const turnRate = 3.0 - 0.75 * spdRatio;
          const dAng = steer * subDt * turnRate * steerGate * (o.velocity < -0.05 ? -1 : 1);
          o.angle = (o.angle || 0) + dAng;
          const targetLean = clamp(-steer * spdRatio * steerGate * 0.24, -0.3, 0.3);
          o.steerLean = (o.steerLean || 0) + (targetLean - (o.steerLean || 0)) * (1 - Math.exp(-12 * subDt));

          if (this.isPlanet) {
            const up = o._up || normVec3(o.x, o.y, o.z);
            const f3 = rodriguesRotate(o._fwd || { x: 0, y: 0, z: 1 }, up, dAng);
            o._fwd = normVec3(f3.x, f3.y, f3.z);
            const sp = o.velocity * subDt;
            this.movePlanet(o, o._fwd.x * sp, o._fwd.y * sp, o._fwd.z * sp);
          } else {
            this.move(o, Math.sin(o.angle) * o.velocity * subDt, Math.cos(o.angle) * o.velocity * subDt);
          }
        }
      }

      const inactiveController = o !== p && hasPlayerController(o);
      if (has(o, 'shoot') && !inactiveController && input.action && o.cooldown <= 0 && this.bullets.length < 100) {
        const isFirst = !!(this.project.camera && this.project.camera.preset === 'first');
        const spOff = this._projSpawn(o, isFirst, this.isPlanet);
        if (this.isPlanet) {
          const up = o._up || normVec3(o.x, o.y, o.z);
          const f3 = this._planetAimDir(o, input, isFirst);
          this.bullets.push({
            x: o.x + f3.x * spOff.fwdOff + up.x * spOff.hOff,
            y: o.y + f3.y * spOff.fwdOff + up.y * spOff.hOff,
            z: o.z + f3.z * spOff.fwdOff + up.z * spOff.hOff,
            dx: f3.x,
            dy: f3.y,
            dz: f3.z,
            life: 3,
            speed: param(behavior(o, 'shoot'), 'speed') || 8,
            from: 'player',
            isPlanet: true,
          });
        } else {
          const yaw = input.moveYaw || 0;
          const pitch = this.side ? 0 : input.lookPitch || 0;
          const dx = this.side ? (o.facing || 1) : -Math.sin(yaw) * Math.cos(pitch);
          const dz = this.side ? 0 : -Math.cos(yaw) * Math.cos(pitch);
          const dy = this.side ? 0 : -Math.sin(pitch);
          this.bullets.push({
            x: o.x + dx * spOff.fwdOff,
            z: o.z + dz * spOff.fwdOff,
            y: o.y + spOff.hOff,
            dx,
            dz,
            dy,
            life: 3,
            speed: param(behavior(o, 'shoot'), 'speed') || 8,
            from: 'player',
          });
        }
        o.cooldown = 0.23;
        this.emit('shoot', o);
      }

      if (has(o, 'spell') && o === p && spellHeld && o.spellCd <= 0 && this.bullets.length < 100) {
        this.castSpell(o, input);
      }

      this.think(o, dt);

      const fly = has(o, 'fly');
      const gravity = !fly && !has(o, 'mover') && GRAVITY_BEHAVIORS.some(t => has(o, t));
      if (gravity) {
        const jumpReq = o === p
          ? has(o, 'jump') && (jumpPressed || this.jumpBufferT > 0)
          : !inactiveController && has(o, 'jump') && pressed;
        this.vertical(o, dt, jumpReq);
        if (o === p) {
          const jb = behavior(o, 'jump');
          if (jb && param(jb, 'variable') >= 0.5 && !jumpHeld && o.vy > 0 && !o.jumpCut) {
            o.vy *= 0.5;
            o.jumpCut = true;
          }
        }
      }

      if (has(o, 'spin')) {
        const dRot = dt * (param(behavior(o, 'spin'), 'speed') || 1.5);
        o.angle += dRot;
        if (this.isPlanet && o._up && o._fwd) {
          o._fwd = rodriguesRotate(o._fwd, o._up, dRot);
        }
      }
      if (has(o, 'bounce') && !gravity) {
        const off = 0.2 + Math.sin(this.time * (param(behavior(o, 'bounce'), 'speed') || 2)) * 0.2;
        if (this.isPlanet) {
          const up = o._up || normVec3(o.x, o.y, o.z);
          const nr = (o._homeR || this.planetR) + off;
          o.x = up.x * nr;
          o.y = up.y * nr;
          o.z = up.z * nr;
        } else {
          o.y = o.home.y + off;
        }
      }
      if (has(o, 'particles') && this.rng() < dt * 6) this.burst(o.x, o.z, o.color, 1, o.y + 0.5);

      let dist;
      if (this.isPlanet) {
        const dx = o.x - ox;
        const dy = o.y - oy;
        const dz = o.z - oz;
        const u = o._up || normVec3(o.x, o.y, o.z);
        const rad = dx * u.x + dy * u.y + dz * u.z;
        dist = Math.hypot(dx - u.x * rad, dy - u.y * rad, dz - u.z * rad);
      } else {
        dist = Math.hypot(o.x - ox, o.z - oz);
      }
      const moved = (dist / Math.max(dt, 1e-4)) > 0.18;

      o.animState = o.hitFlash > 0 ? 'hurt'
        : o.dashT > 0 ? 'dash'
          : o.castT > 0 ? 'cast'
            : o.attackT > 0 ? 'attack'
              : o.inFluid ? 'swim'
                : gravity && !o.grounded ? (o.vy > 0 ? 'jump' : 'fall')
                  : moved ? 'run' : 'idle';
    }

    this.separateVehicles();
    this.updateRaceInfo();
    if (this.won || this.lost) {
      this.flushEndVm();
      return;
    }
    this.mergePass();
    const hasLiveGoal = this.objects.some(g => !g.removed && has(g, 'goal'));

    if (p) {
      let talkTarget = null;
      let talkDist = Infinity;
      for (const o of this.objects) {
        if (o === p || o.removed) continue;
        let planar, vertical;
        if (this.isPlanet) {
          const d3 = Math.hypot(p.x - o.x, p.y - o.y, p.z - o.z);
          const rDiff = Math.abs(Math.hypot(p.x, p.y, p.z) - Math.hypot(o.x, o.y, o.z));
          planar = d3;
          vertical = rDiff;
        } else {
          planar = Math.hypot(p.x - o.x, p.z - o.z);
          vertical = Math.abs(p.y - o.y);
        }
        const reach = 0.6 * (p.scale + o.scale);
        let near = planar < reach && vertical < reach;
        if (!near && dashPath && (has(o, 'collect') || has(o, 'key') || has(o, 'item') || has(o, 'heal') || has(o, 'chest'))) {
          near = dashPath.some((end, i) => i > 0 && touchesSegment(dashPath[i - 1], end, o, reach, this.isPlanet, true));
        }
        const wasTouching = !!o.touching;
        if (near && !wasTouching) {
          const sp = behavior(o, 'spawner');
          if (sp && sp.onHit) this.spawnFrom(o, sp);
          if (o.vfx && o.vfx.trigger === 'onTouch') this.emit('touch', o);
          this.trigger('touch', { object: o });
        }
        o.touching = near;

        if (near && has(o, 'chest') && !o.opened) {
          o.opened = true;
          this.openChest(o);
        }
        if (near && has(o, 'collect')) {
          o.removed = true;
          this.addScore(Number.isFinite(o.value) ? o.value : 1);
          this.burst(o.x, o.z, o.color, 18, o.y + 0.5);
          this.emit('collect', o);
          this.trigger('collect', { object: o });
          this._checkScoreWin(hasLiveGoal);
          continue;
        }
        if (near && has(o, 'stomp') && p.vy < 0 && (this.isPlanet ? (Math.hypot(p.x, p.y, p.z) > Math.hypot(o.x, o.y, o.z) + 0.35 * o.scale) : (p.y > o.y + 0.35 * o.scale))) {
          this.damage(o, 1, p);
          p.vy = STOMP_BOUNCE;
          p.jumpCut = true;
          this.emit('hit', o);
          continue;
        }
        if (near && has(o, 'hazard') && vertical < 0.7) this.hit(o);
        if (near && has(o, 'goal')) {
          if (this.goalMet()) {
            this.next();
            this.flushEndVm();
            return;
          } else if (this.talkCooldown <= 0) {
            this.emit('locked', o, { value: this.goalRemaining() });
            this.talkCooldown = 2;
          }
        }
        if (has(o, 'talk') && planar < 2.2 && vertical < 2 && interactPressed && this.talkCooldown <= 0 && planar < talkDist) {
          talkDist = planar;
          talkTarget = o;
        }
        if (near && has(o, 'key')) {
          const color = behavior(o, 'key').color || 'gold';
          o.removed = true;
          this.inventory.keys[color] = (this.inventory.keys[color] || 0) + 1;
          this.emit('keyPickup', o, { color });
          this.trigger('collect', { object: o });
          continue;
        }
        if (has(o, 'door') && !o.open && planar < 0.75 * (p.scale + o.scale) && vertical < 1.5) {
          const color = behavior(o, 'door').color || 'gold';
          if (this.inventory.keys[color] > 0) {
            this.inventory.keys[color]--;
            o.open = true;
            o.removed = true;
            this.burst(o.x, o.z, o.color, 14, o.y + 0.8);
            this.emit('doorOpen', o, { color });
          } else if (this.talkCooldown <= 0) {
            this.emit('locked', o, { color });
            this.talkCooldown = 2;
          }
        }
        if (near && has(o, 'item')) {
          const name = behavior(o, 'item').name || 'gem';
          o.removed = true;
          this.inventory.items[name] = (this.inventory.items[name] || 0) + 1;
          this.grantItem(name);
          this.emit('pickup', o, { item: name });
          this.trigger('collect', { object: o });
          continue;
        }
        if (near && has(o, 'heal')) {
          o.removed = true;
          this.lives = Math.min(Math.max(this.maxLives, this.lives), this.lives + Math.round(param(behavior(o, 'heal'), 'value')));
          this.emit('pickup', o, { value: 1 });
          this.trigger('collect', { object: o });
          continue;
        }
        if (near && has(o, 'spring') && p.vy <= 0 && (this.isPlanet || p.y >= o.y - 0.2)) {
          p.vy = param(behavior(o, 'spring'), 'power');
          p.grounded = false;
          p.jumpCut = true;
          if (has(p, 'drive') || has(p, 'aiDrive')) p.boostT = 0.9;
          this.emit('spring', o);
        }
        if (near && has(o, 'checkpoint') && this.checkpoint !== o) {
          this.checkpoint = o;
          o.active = true;
          this.emit('checkpoint', o);
        }
        if (near && has(o, 'switch') && (interactPressed || attackPressed)) {
          this.toggleGroup(behavior(o, 'switch').group || o.group);
        }
        if (near && !wasTouching && has(o, 'teleport') && !(p.tpT > this.time)) {
          const g = behavior(o, 'teleport').group || o.group;
          const dest = this.objects.find(d => d !== o && !d.removed && has(d, 'teleport') && (behavior(d, 'teleport').group || d.group) === g);
          if (dest) {
            if (this.isPlanet) {
              const up = normVec3(dest.x, dest.y, dest.z);
              const f = dest._fwd || tangentBasisFromCam(up, { x: 0, y: 0, z: 1 }).forward;
              const ps = planetStep({ x: dest.x, y: dest.y, z: dest.z }, { x: f.x * 0.9, y: f.y * 0.9, z: f.z * 0.9 }, f, this.planetR);
              p.x = ps.pos.x; p.y = ps.pos.y; p.z = ps.pos.z;
              p._up = ps.up; p._fwd = ps.fwd;
            } else {
              p.x = dest.x + (this.side ? 0.9 : 0);
              p.z = dest.z + (this.side ? 0 : 0.9);
              p.y = dest.y;
            }
            p.vy = 0;
            p.tpT = this.time + 1;
            this.emit('teleport', dest);
          }
        }
        if (has(o, 'push') && planar < 0.55 * (p.scale + o.scale) && vertical < 0.8 && planar > 1e-4) {
          const push = 0.55 * (p.scale + o.scale) - planar;
          if (this.isPlanet) {
            const nx = (o.x - p.x) / planar;
            const ny = (o.y - p.y) / planar;
            const nz = (o.z - p.z) / planar;
            this.movePlanet(o, nx * push, ny * push, nz * push);
          } else {
            const nx = (o.x - p.x) / planar;
            const nz = this.side ? 0 : (o.z - p.z) / planar;
            this.move(o, nx * push, nz * push);
          }
        }
      }
      if (talkTarget) {
        this.emit('talk', talkTarget);
        this.talkCooldown = 0.6;
      }
    }

    for (const b of this.bullets) {
      if (b.isSpell && b.element === 'arcane' && b.from === 'player') {
        let bestTarget = null;
        let bestD = 8;
        for (const o of this.objects) {
          if (o.removed || o === p) continue;
          if (!has(o, 'hazard') && !has(o, 'health') && !has(o, 'breakable')) continue;
          if (b.hitIds && b.hitIds.indexOf(o.id) >= 0) continue;
          const tx = o.x - b.x;
          const ty = (o.y + 0.5 * o.scale) - b.y;
          const tz = o.z - b.z;
          const d = Math.hypot(tx, ty, tz);
          if (d < 0.1 || d > bestD) continue;
          const dot = (tx * b.dx + ty * (b.dy || 0) + tz * (b.dz === undefined ? -1 : b.dz)) / d;
          if (dot > 0.25) {
            bestD = d;
            bestTarget = { tx: tx / d, ty: ty / d, tz: tz / d };
          }
        }
        if (bestTarget) {
          const turn = Math.min(1, 3.5 * dt);
          const nd = normVec3(
            b.dx + (bestTarget.tx - b.dx) * turn,
            (b.dy || 0) + (bestTarget.ty - (b.dy || 0)) * turn,
            (b.dz === undefined ? -1 : b.dz) + (bestTarget.tz - (b.dz === undefined ? -1 : b.dz)) * turn
          );
          b.dx = nd.x;
          b.dy = nd.y;
          b.dz = nd.z;
        }
      }

      if (b.isPlanet) {
        const up = normVec3(b.x, b.y, b.z);
        const vel = { x: (b.dx || 0) * b.speed * dt, y: (b.dy || 0) * b.speed * dt, z: (b.dz || 0) * b.speed * dt };
        const radDot = vel.x * up.x + vel.y * up.y + vel.z * up.z;
        const ps = planetStep(b, vel, { x: b.dx || 0, y: b.dy || 0, z: b.dz || 0 }, this.planetR);
        const rCur = Math.hypot(ps.pos.x, ps.pos.y, ps.pos.z) + radDot;
        b.x = ps.up.x * rCur;
        b.y = ps.up.y * rCur;
        b.z = ps.up.z * rCur;
        if (ps.theta > 1e-6) {
          const rotated = rodriguesRotate({ x: b.dx || 0, y: b.dy || 0, z: b.dz || 0 }, ps.axis, ps.theta);
          b.dx = rotated.x;
          b.dy = rotated.y;
          b.dz = rotated.z;
        }
        b.life -= dt;
        if (this.terrain.planetBlocked(b.x, b.y, b.z, 0.08, 0.1, 0)) {
          b.life = 0;
          if (b.from === 'player') {
            const rBpt = Math.hypot(b.x, b.y, b.z);
            const hitEntry = this.terrain._planetNearby(b.x, b.y, b.z).find(entry => {
              const blk = entry.block;
              if (!blk || blk.tile !== 'breakable') return false;
              const rx = b.x - entry.up.x * entry.rB;
              const ry = b.y - entry.up.y * entry.rB;
              const rz = b.z - entry.up.z * entry.rB;
              const lx = rx * entry.tx.x + ry * entry.tx.y + rz * entry.tx.z + 0.5;
              const lz = rx * entry.tz.x + ry * entry.tz.y + rz * entry.tz.z + 0.5;
              const ly = rBpt - entry.rB;
              return lx >= -0.15 && lx <= 1.15 && lz >= -0.15 && lz <= 1.15 && ly >= -0.1 && ly <= 1.1;
            });
            if (hitEntry && this.terrain.remove(hitEntry.block)) {
              this.terrainVersion++;
              this.emit('terrainDirty', null, { block: hitEntry.block });
            }
          }
        }
      } else {
        b.x += (b.dx || 0) * b.speed * dt;
        b.z += (b.dz === undefined ? -1 : b.dz) * b.speed * dt;
        b.y += (b.dy || 0) * b.speed * dt;
        b.life -= dt;
        if (this.terrain.blocked(b.x, b.z, b.y, 0.1, 0.08)) {
          b.life = 0;
          const blk = this.terrain.nearby(b.x, b.z, 0.08).find(k => k.tile === 'breakable' && b.y >= k.y - 0.1 && b.y <= k.y + 1.1);
          if (blk && this.terrain.remove(blk)) {
            this.terrainVersion++;
            this.emit('terrainDirty', null, { block: blk });
          }
        }
      }

      if (b.life <= 0) continue;
      if (b.from === 'enemy') {
        let hitP = false;
        if (p) {
          if (this.isPlanet) {
            const pUp = p._up || normVec3(p.x, p.y, p.z);
            const torsoOff = 0.55 * p.scale;
            hitP = Math.hypot(
              b.x - (p.x + pUp.x * torsoOff),
              b.y - (p.y + pUp.y * torsoOff),
              b.z - (p.z + pUp.z * torsoOff)
            ) < 0.75 * p.scale;
          } else {
            hitP = Math.hypot(b.x - p.x, b.z - p.z) < 0.5 * p.scale && b.y > p.y - 0.1 && b.y < p.y + 1.3 * p.scale;
          }
        }
        if (hitP) {
          if (p.parryT > 0) {
            b.from = 'player';
            b.dx = -b.dx;
            b.dy = -(b.dy || 0);
            b.dz = -b.dz;
            b.life = 2;
            p.parryT = 0;
            this.emit('parry', p);
          } else {
            b.life = 0;
            this.hit(b);
          }
        }
        continue;
      }

      for (const o of this.objects) {
        if (o.removed || o === p) continue;
        if (!has(o, 'hazard') && !has(o, 'health') && !has(o, 'breakable')) continue;
        if (b.hitIds && b.hitIds.indexOf(o.id) >= 0) continue;
        const oScale = o.scale || 1;
        const oUp = this.isPlanet ? (o._up || normVec3(o.x, o.y, o.z)) : null;
        const torsoOff = 0.55 * oScale;
        const hitObj = this.isPlanet
          ? Math.hypot(b.x - (o.x + oUp.x * torsoOff), b.y - (o.y + oUp.y * torsoOff), b.z - (o.z + oUp.z * torsoOff)) < 0.95 * oScale
          : (Math.hypot(b.x - o.x, b.z - o.z) < 0.7 * oScale && Math.abs(b.y - (o.y + torsoOff)) < 0.95 * oScale);
        if (!hitObj) continue;

        const dmg = b.damage || 1;
        this.damage(o, dmg, b);

        if (b.isSpell) {
          if (b.element === 'fire') {
            this.burst(b.x, b.z, '#ff6d3a', 14, b.y);
            for (const other of this.objects) {
              if (other === o || other === p || other.removed) continue;
              if (!has(other, 'hazard') && !has(other, 'health') && !has(other, 'breakable')) continue;
              const dSplash = this.isPlanet
                ? Math.hypot(other.x - b.x, other.y - b.y, other.z - b.z)
                : Math.hypot(other.x - b.x, other.z - b.z);
              if (dSplash <= 1.6) {
                this.damage(other, Math.max(1, Math.round(dmg * 0.6)), b);
              }
            }
            b.life = 0;
          } else if (b.element === 'frost') {
            o.chillT = 2.0;
            this.burst(b.x, b.z, '#8ce8ff', 10, b.y);
            b.life = 0;
          } else if (b.element === 'arcane' && b.pierceLeft > 0) {
            b.pierceLeft--;
            if (b.hitIds) b.hitIds.push(o.id);
          } else {
            b.life = 0;
          }
        } else {
          b.life = 0;
        }

        this._checkScoreWin(hasLiveGoal);
        if (b.life <= 0) break;
      }
    }

    this.bullets = this.bullets.filter(b => {
      if (b.life <= 0) return false;
      if (this.isPlanet) return Math.hypot(b.x, b.y, b.z) <= this.planetR + 48;
      return b.x >= this.limits.minX - 1 && b.x <= this.limits.maxX + 1 && b.z >= this.limits.minZ - 1 && b.z <= this.limits.maxZ + 1;
    });

    if (this.vm) {
      if (!this.won && !this.lost) {
        this.vm.update(dt);
        if (this.won || this.lost) this.endFlushed = true;
      } else {
        this.flushEndVm();
      }
    }
    if (this.pendingGoto && !this.won && !this.lost) {
      const t = this.pendingGoto;
      this.pendingGoto = null;
      this.next(t);
      this.flushEndVm();
    }
  }

  openChest(o) {
    const g = behavior(o, 'chest').gives || 'score:3';
    const parts = g.split(':');
    if (parts[0] === 'score') this.addScore(Number(parts[1]) || 1);
    else if (parts[0] === 'key') this.inventory.keys[parts[1]] = (this.inventory.keys[parts[1]] || 0) + 1;
    else if (parts[0] === 'item') {
      this.inventory.items[parts[1]] = (this.inventory.items[parts[1]] || 0) + 1;
      this.grantItem(parts[1]);
    }
    this.burst(o.x, o.z, '#ffd24a', 20, o.y + 0.8);
    this.emit('pickup', o, { gives: g });
  }

  separateVehicles() {
    const vehicles = this.objects.filter(o => !o.removed && (has(o, 'drive') || has(o, 'aiDrive')));
    if (vehicles.length < 2) return;
    for (let i = 0; i < vehicles.length; i++) {
      const a = vehicles[i];
      for (let j = i + 1; j < vehicles.length; j++) {
        const b = vehicles[j];
        const minD = 0.58 * ((a.scale || 1) + (b.scale || 1));
        if (this.isPlanet) {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dz = b.z - a.z;
          const d = Math.hypot(dx, dy, dz);
          if (d >= minD) continue;
          const rDiff = Math.abs(Math.hypot(a.x, a.y, a.z) - Math.hypot(b.x, b.y, b.z));
          if (rDiff > 1.2) continue;
          const overlap = minD - d;
          let nx, ny, nz;
          if (d > 1e-4) {
            nx = dx / d; ny = dy / d; nz = dz / d;
          } else {
            const up = a._up || normVec3(a.x, a.y, a.z);
            const tb = tangentBasisFromCam(up, a._fwd || { x: 0, y: 0, z: 1 }, null);
            nx = tb.right.x; ny = tb.right.y; nz = tb.right.z;
          }
          const push = 0.5 * overlap;
          this.movePlanet(a, -nx * push, -ny * push, -nz * push);
          this.movePlanet(b, nx * push, ny * push, nz * push);
        } else {
          if (Math.abs((a.y || 0) - (b.y || 0)) > 1.2) continue;
          const dx = b.x - a.x;
          const dz = this.side ? 0 : b.z - a.z;
          const planar = Math.hypot(dx, dz);
          if (planar >= minD) continue;
          const overlap = minD - planar;
          const nx = planar > 1e-4 ? dx / planar : 1;
          const nz = planar > 1e-4 ? dz / planar : 0;
          const push = 0.5 * overlap;
          this.move(a, -nx * push, -nz * push);
          this.move(b, nx * push, nz * push);
        }
      }
    }
  }

  stepAiDrive(o, dt) {
    const ad = behavior(o, 'aiDrive');
    if (!ad) return;
    let pts = (o.path && o.path.length >= 2) ? o.path : null;
    if (!pts) {
      if (this.isPlanet) {
        if (!o._planetAiSquare) {
          const hPos = { x: o.home.x, y: o.home.y, z: o.home.z };
          const hUp = normVec3(hPos.x, hPos.y, hPos.z);
          const hb = tangentBasisFromCam(hUp, o._fwd, null);
          const s1 = planetStep(hPos, { x: hb.right.x * 6, y: hb.right.y * 6, z: hb.right.z * 6 }, hb.forward, this.planetR);
          const s2 = planetStep(s1.pos, { x: s1.fwd.x * 6, y: s1.fwd.y * 6, z: s1.fwd.z * 6 }, s1.fwd, this.planetR);
          const s3 = planetStep(hPos, { x: hb.forward.x * 6, y: hb.forward.y * 6, z: hb.forward.z * 6 }, hb.forward, this.planetR);
          o._planetAiSquare = [hPos, s1.pos, s2.pos, s3.pos];
        }
        pts = o._planetAiSquare;
      } else {
        pts = [
          { x: o.home.x, z: o.home.z },
          { x: o.home.x + 6, z: o.home.z },
          { x: o.home.x + 6, z: o.home.z + 6 },
          { x: o.home.x, z: o.home.z + 6 },
        ];
      }
    }
    const N = pts.length;
    o.target = ((o.target || 0) % N + N) % N;
    const cur = pts[o.target];
    const dCur = this.isPlanet
      ? Math.hypot(o.x - cur.x, o.y - (cur.y || 0), o.z - cur.z)
      : Math.hypot(o.x - cur.x, o.z - cur.z);
    if (dCur < 2.8) {
      o.target = (o.target + 1) % N;
    }

    const wp = pts[o.target];
    const nextWp = pts[(o.target + 1) % N];
    const prevWp = pts[(o.target - 1 + N) % N];
    const up = this.isPlanet ? (o._up || normVec3(o.x, o.y, o.z)) : null;
    let tx, ty, tz, rx, ry, rz;
    if (this.isPlanet) {
      const segDx = wp.x - prevWp.x;
      const segDy = (wp.y || 0) - (prevWp.y || 0);
      const segDz = wp.z - prevWp.z;
      const segDot = segDx * up.x + segDy * up.y + segDz * up.z;
      const segDir = normVec3(segDx - up.x * segDot, segDy - up.y * segDot, segDz - up.z * segDot, 0, 0, 1);
      const rCross = crossVec3(segDir, up);
      const rDir = normVec3(rCross.x, rCross.y, rCross.z, 1, 0, 0);
      tx = segDir.x; ty = segDir.y; tz = segDir.z;
      rx = rDir.x; ry = rDir.y; rz = rDir.z;
    } else {
      const segDx = wp.x - prevWp.x;
      const segDz = wp.z - prevWp.z;
      const segLen = Math.hypot(segDx, segDz) || 1;
      tx = segDx / segLen; ty = 0; tz = segDz / segLen;
      rx = -tz; ry = 0; rz = tx;
    }

    const baseLane = param(ad, 'laneOffset') || 0;
    if (o.activeLane === undefined) o.activeLane = baseLane;
    let laneTarget = baseLane;
    for (const other of this.objects) {
      if (other === o || other.removed) continue;
      if (!has(other, 'drive') && !has(other, 'aiDrive')) continue;
      const dx = other.x - o.x;
      const dy = this.isPlanet ? (other.y - o.y) : 0;
      const dz = other.z - o.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 3.8) continue;
      const along = dx * tx + dy * ty + dz * tz;
      const lateral = dx * rx + dy * ry + dz * rz;
      if (along > 0 && Math.abs(lateral) < 1.35) {
        laneTarget = clamp(baseLane + (lateral >= 0 ? -1.4 : 1.4), -3.5, 3.5);
        break;
      }
    }
    o.activeLane += (laneTarget - o.activeLane) * (1 - Math.exp(-6 * dt));

    const spdBase = param(ad, 'speed') || 6.2;
    const skill = param(ad, 'skill') || 0.75;
    const boostParam = param(ad, 'boost') || 1.35;
    const lookahead = clamp(2.2 + Math.abs(o.velocity || spdBase) * 0.35, 2.2, 6.5);
    const nDx = nextWp.x - wp.x;
    const nDy = this.isPlanet ? ((nextWp.y || 0) - (wp.y || 0)) : 0;
    const nDz = nextWp.z - wp.z;
    const nLen = Math.hypot(nDx, nDy, nDz) || 1;
    const distToWp = Math.hypot(wp.x - o.x, this.isPlanet ? ((wp.y || 0) - o.y) : 0, wp.z - o.z);
    let aimX, aimY, aimZ;
    if (distToWp >= lookahead) {
      const f = lookahead / distToWp;
      aimX = o.x + (wp.x - o.x) * f;
      aimY = o.y + (((wp.y || 0) - o.y) * f);
      aimZ = o.z + (wp.z - o.z) * f;
    } else {
      const rem = Math.min(nLen, lookahead - distToWp);
      aimX = wp.x + (nDx / nLen) * rem;
      aimY = (wp.y || 0) + (nDy / nLen) * rem;
      aimZ = wp.z + (nDz / nLen) * rem;
    }
    aimX += rx * o.activeLane;
    aimY += ry * o.activeLane;
    aimZ += rz * o.activeLane;

    this.refreshDriveBoost(o);

    const pProg = this.player ? (this.player.raceProgress || 0) : (o.raceProgress || 0);
    const diff = pProg - (o.raceProgress || 0);
    const rubber = 1 + clamp(diff * 0.25, -0.06, 0.06) * skill;
    const boostMul = o.boostT > 0 ? boostParam : 1;

    let err;
    if (this.isPlanet) {
      const fwd = o._fwd || tangentBasisFromCam(up, { x: 0, y: 0, z: 1 }).forward;
      const left = crossVec3(up, fwd);
      const toX = aimX - o.x;
      const toY = aimY - o.y;
      const toZ = aimZ - o.z;
      err = Math.atan2(
        toX * left.x + toY * left.y + toZ * left.z,
        toX * fwd.x + toY * fwd.y + toZ * fwd.z
      );
    } else {
      const want = Math.atan2(aimX - o.x, aimZ - o.z);
      err = want - (o.angle || 0);
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
    }
    const maxTurn = (2.2 + skill * 2.4) * dt;
    const dAng = clamp(err, -maxTurn, maxTurn);
    o.angle = (o.angle || 0) + dAng;

    const steerNorm = clamp(err / 0.8, -1, 1);
    const targetLean = clamp(-steerNorm * 0.24, -0.3, 0.3);
    o.steerLean = (o.steerLean || 0) + (targetLean - (o.steerLean || 0)) * (1 - Math.exp(-12 * dt));

    let targetSpd = spdBase * rubber * boostMul * (1 - Math.min(0.25, Math.abs(err) * 0.15));
    if (this.time < 1.4) {
      targetSpd *= clamp((this.time - 0.15) / 1.1, 0, 1);
    }
    const accelRate = this.time < 1.4 ? 2.6 : 4.0;
    o.velocity = (o.velocity || 0) + (targetSpd - (o.velocity || 0)) * (1 - Math.exp(-accelRate * dt));

    if (this.isPlanet) {
      const f3 = rodriguesRotate(o._fwd || { x: 0, y: 0, z: 1 }, up, dAng);
      o._fwd = normVec3(f3.x, f3.y, f3.z);
      const stepL = o.velocity * dt;
      this.movePlanet(o, o._fwd.x * stepL, o._fwd.y * stepL, o._fwd.z * stepL);
    } else {
      this.move(o, Math.sin(o.angle) * o.velocity * dt, Math.cos(o.angle) * o.velocity * dt);
    }
  }

  // AI and kinematic behaviors for one object.
  think(o, dt) {
    if (has(o, 'aiDrive') && o !== this.player) {
      const nSub = dt > 1 / 30 ? 2 : 1;
      const subDt = dt / nSub;
      for (let si = 0; si < nSub; si++) this.stepAiDrive(o, subDt);
    }

    const p = this.player;
    const boss = has(o, 'boss') && this.boss && this.boss.id === o.id ? 1 + 0.25 * (this.boss.phase - 1) : 1;
    const chill = o.chillT > 0 ? 0.5 : 1;
    const follow = behavior(o, 'follow');
    const chase = behavior(o, 'chase');
    const flee = behavior(o, 'flee');
    const patrol = behavior(o, 'patrol');
    const wander = behavior(o, 'wander');
    let target = null;
    let speed = 0;
    let away = false;
    const dist = p && o !== p
      ? (this.isPlanet ? Math.hypot(p.x - o.x, p.y - o.y, p.z - o.z) : Math.hypot(p.x - o.x, this.side ? 0 : p.z - o.z))
      : Infinity;

    if (follow && p && o !== p) {
      target = p;
      speed = (param(follow, 'speed') || 1.6) * chill;
    } else if (chase && dist < param(chase, 'range')) {
      target = p;
      speed = param(chase, 'speed') * boss * chill;
    } else if (flee && dist < param(flee, 'range')) {
      target = p;
      speed = param(flee, 'speed') * chill;
      away = true;
    } else if (patrol) {
      let points = o.path && o.path.length ? o.path : null;
      if (!points) {
        if (this.isPlanet) {
          if (!o._planetPatrol) {
            const hUp = normVec3(o.home.x, o.home.y, o.home.z);
            const hb = tangentBasisFromCam(hUp, o._fwd, null);
            const p1 = planetStep(o.home, { x: -hb.right.x * 1.4, y: -hb.right.y * 1.4, z: -hb.right.z * 1.4 }, hb.forward, this.planetR).pos;
            const p2 = planetStep(o.home, { x: hb.right.x * 1.4, y: hb.right.y * 1.4, z: hb.right.z * 1.4 }, hb.forward, this.planetR).pos;
            o._planetPatrol = [p1, p2];
          }
          points = o._planetPatrol;
        } else {
          points = [{ x: o.home.x - 1.4, z: o.home.z, y: o.home.y }, { x: o.home.x + 1.4, z: o.home.z, y: o.home.y }];
        }
      }
      o.target %= points.length;
      target = points[o.target];
      speed = (param(patrol, 'speed') || 2) * chill;
      let dPat;
      if (this.isPlanet) {
        const oUp = o._up || normVec3(o.x, o.y, o.z);
        const tUp = normVec3(target.x, target.y || 0, target.z);
        const dot = clamp(oUp.x * tUp.x + oUp.y * tUp.y + oUp.z * tUp.z, -1, 1);
        const rCur = Math.hypot(o.x, o.y, o.z) || this.planetR;
        dPat = Math.acos(dot) * rCur;
      } else {
        dPat = Math.hypot(o.x - target.x, o.z - target.z);
      }
      if (dPat < (this.isPlanet ? 0.25 : 0.15)) o.target = (o.target + 1) % points.length;
    } else if (wander) {
      if (this.isPlanet) {
        let needWander = !o.wanderTo;
        if (!needWander) {
          const oUp = o._up || normVec3(o.x, o.y, o.z);
          const wUp = normVec3(o.wanderTo.x, o.wanderTo.y || 0, o.wanderTo.z);
          const dot = clamp(oUp.x * wUp.x + oUp.y * wUp.y + oUp.z * wUp.z, -1, 1);
          const rCur = Math.hypot(o.x, o.y, o.z) || this.planetR;
          needWander = Math.acos(dot) * rCur < 0.35;
        }
        if (needWander) {
          const up = o._up || normVec3(o.x, o.y, o.z);
          const b = tangentBasisFromCam(up, o._fwd, null);
          const wx = (this.rng() - 0.5) * 4;
          const wz = (this.rng() - 0.5) * 4;
          const ps = planetStep({ x: o.x, y: o.y, z: o.z }, {
            x: b.right.x * wx + b.forward.x * wz,
            y: b.right.y * wx + b.forward.y * wz,
            z: b.right.z * wx + b.forward.z * wz,
          }, b.forward, this.planetR);
          o.wanderTo = ps.pos;
        }
      } else {
        if (!o.wanderTo || Math.hypot(o.x - o.wanderTo.x, o.z - o.wanderTo.z) < 0.2) {
          o.wanderTo = {
            x: clamp(o.home.x + (this.rng() - 0.5) * 5, this.limits.minX, this.limits.maxX),
            z: this.side ? o.home.z : clamp(o.home.z + (this.rng() - 0.5) * 5, this.limits.minZ, this.limits.maxZ),
          };
        }
      }
      target = o.wanderTo;
      speed = (param(wander, 'speed') || 1.2) * chill;
    }

    if (this.isPlanet) {
      if (o._imp3 && (o !== p || !has(o, 'control')) && (o._imp3.x || o._imp3.y || o._imp3.z)) {
        this.movePlanet(o, o._imp3.x * dt, o._imp3.y * dt, o._imp3.z * dt);
        const decay = Math.exp(-8 * dt);
        o._imp3.x *= decay; o._imp3.y *= decay; o._imp3.z *= decay;
        if (Math.hypot(o._imp3.x, o._imp3.y, o._imp3.z) < 0.01) { o._imp3.x = 0; o._imp3.y = 0; o._imp3.z = 0; }
      }
      if (target && o !== p) {
        const up = o._up || normVec3(o.x, o.y, o.z);
        const rCur = Math.hypot(o.x, o.y, o.z) || this.planetR;
        const tUp = normVec3(target.x, target.y !== undefined ? target.y : o.y, target.z);
        let dx = tUp.x * rCur - o.x;
        let dy = tUp.y * rCur - o.y;
        let dz = tUp.z * rCur - o.z;
        if (away) { dx = -dx; dy = -dy; dz = -dz; }
        const dot = dx * up.x + dy * up.y + dz * up.z;
        const tx = dx - up.x * dot;
        const ty = dy - up.y * dot;
        const tz = dz - up.z * dot;
        const d = Math.hypot(tx, ty, tz);
        if (d > 0.15 || away) {
          const stepLen = away ? speed * dt : Math.min(speed * dt, d);
          const inv = d > 1e-6 ? stepLen / d : 0;
          if (d > 0.05) {
            const wantFwd = normVec3(tx, ty, tz, 0, 0, 1);
            o._fwd = turnPlanetFwd(o._fwd, wantFwd, up, 1 - Math.exp(-10 * dt));
          }
          this.movePlanet(o, tx * inv, ty * inv, tz * inv);
        }
      }
    } else {
      if ((o.ix || o.iz) && (o !== p || !has(o, 'control'))) {
        this.move(o, o.ix * dt, o.iz * dt);
        const decay = Math.exp(-8 * dt);
        o.ix *= decay;
        o.iz *= decay;
        if (Math.abs(o.ix) < 0.01) o.ix = 0;
        if (Math.abs(o.iz) < 0.01) o.iz = 0;
      }
      if (target && o !== p) {
        let dx = target.x - o.x;
        let dz = this.side ? 0 : target.z - o.z;
        if (away) {
          dx = -dx;
          dz = -dz;
        }
        const d = Math.hypot(dx, dz);
        if (d > 0.15 || away) {
          const stepLen = away ? speed * dt : Math.min(speed * dt, d);
          this.move(o, (dx / (d || 1)) * stepLen, (dz / (d || 1)) * stepLen);
          if (d > 0.05) {
            o.angle = lerpAngle(o.angle || 0, Math.atan2(dx, dz), 1 - Math.exp(-10 * dt));
            if (Math.abs(dx) > 0.02) o.facing = Math.sign(dx);
          }
        }
      }
    }

    const proj = behavior(o, 'projectile');
    if (proj && p && o !== p && dist < param(proj, 'range') && o.cooldown <= 0 && this.bullets.length < 100) {
      if (this.isPlanet) {
        const up = o._up || normVec3(o.x, o.y, o.z);
        const dx = p.x - o.x;
        const dy = p.y - o.y;
        const dz = p.z - o.z;
        const dot = dx * up.x + dy * up.y + dz * up.z;
        const t = normVec3(dx - up.x * dot, dy - up.y * dot, dz - up.z * dot);
        this.bullets.push({
          x: o.x + t.x * 0.6 + up.x * 0.6 * o.scale,
          y: o.y + t.y * 0.6 + up.y * 0.6 * o.scale,
          z: o.z + t.z * 0.6 + up.z * 0.6 * o.scale,
          dx: t.x,
          dy: t.y,
          dz: t.z,
          life: 3,
          speed: param(proj, 'speed'),
          from: 'enemy',
          isPlanet: true,
        });
      } else {
        const dx = p.x - o.x;
        const dz = this.side ? 0 : p.z - o.z;
        const d = Math.hypot(dx, dz) || 1;
        this.bullets.push({
          x: o.x + (dx / d) * 0.6,
          z: o.z + (dz / d) * 0.6,
          y: o.y + 0.6 * o.scale,
          dx: dx / d,
          dz: dz / d,
          dy: 0,
          life: 3,
          speed: param(proj, 'speed'),
          from: 'enemy',
        });
      }
      o.cooldown = param(proj, 'cooldown') / boss;
      this.emit('shoot', o);
    }

    const mv = behavior(o, 'mover');
    if (mv && !(o.group && this.groupsOff[o.group])) {
      const dist2 = param(mv, 'distance');
      const axis = mv.axis || 'x';
      const ox = o.x;
      const oy = o.y;
      const oz = o.z;
      o.moveS += o.moveDir * param(mv, 'speed') * dt;
      if (o.moveS >= dist2) {
        o.moveS = dist2;
        o.moveDir = -1;
      } else if (o.moveS <= 0) {
        o.moveS = 0;
        o.moveDir = 1;
      }
      if (this.isPlanet) {
        const hUp = normVec3(o.home.x, o.home.y, o.home.z);
        if (axis === 'y') {
          o.x = o.home.x + hUp.x * o.moveS;
          o.y = o.home.y + hUp.y * o.moveS;
          o.z = o.home.z + hUp.z * o.moveS;
          o._up = hUp;
        } else {
          const hb = o._moverBasis || (o._moverBasis = tangentBasisFromCam(hUp, o._fwd || { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }));
          const dir = axis === 'z' ? hb.forward : hb.right;
          const ps = planetStep(
            { x: o.home.x, y: o.home.y, z: o.home.z },
            { x: dir.x * o.moveS, y: dir.y * o.moveS, z: dir.z * o.moveS },
            hb.forward,
            this.planetR
          );
          o.x = ps.pos.x;
          o.y = ps.pos.y;
          o.z = ps.pos.z;
          o._up = ps.up;
          o._fwd = ps.fwd;
        }
      } else {
        if (axis === 'y') o.y = o.home.y + o.moveS;
        else if (axis === 'z' && !this.side) o.z = o.home.z + o.moveS;
        else o.x = o.home.x + o.moveS;
        if (p && p.carrier === o) {
          p.x = clamp(p.x + o.x - ox, this.limits.minX, this.limits.maxX);
          p.z = clamp(p.z + o.z - oz, this.limits.minZ, this.limits.maxZ);
          if (o.y !== oy) p.y += o.y - oy;
        }
      }
    }

    const sp = behavior(o, 'spawner');
    if (sp && !sp.onHit) {
      o.spawnT = (o.spawnT || 0) + dt;
      if (o.spawnT >= param(sp, 'every')) {
        o.spawnT = 0;
        this.spawnFrom(o, sp);
      }
    }
  }

  // Dog Balls-style merging: two touching objects of the same kind and tier become one, one tier up.
  mergePass() {
    const list = this.objects.filter(o => !o.removed && o.mergeTier && has(o, 'merge') && !(o.mergeCd > this.time));
    if (list.length < 2) return;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.removed) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.removed || b.kind !== a.kind || b.mergeTier !== a.mergeTier) continue;
        const touch = this.isPlanet
          ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.5 * (a.scale + b.scale)
          : (Math.hypot(a.x - b.x, a.z - b.z) < 0.5 * (a.scale + b.scale) && Math.abs(a.y - b.y) < 0.8);
        if (touch) {
          const mb = behavior(a, 'merge');
          const max = BEHAVIOR_MAX_TIER;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const mz = (a.z + b.z) / 2;
          if (a.mergeTier >= max && mb.nextKind) {
            if (this.spawned >= LIMITS.spawnsPerScene || this.objects.filter(o => !o.removed).length >= LIMITS.objectsRuntime) continue;
            let sx = mx;
            let sy = this.isPlanet ? my : a.y;
            let sz = mz;
            if (this.isPlanet) {
              const up = normVec3(mx, my, mz);
              const sr = (this.terrain.map.base !== false && this.terrain.planet)
                ? this.terrain.planet.sampleRadius(up.x, up.y, up.z)
                : (this.planetR || Math.hypot(a.x, a.y, a.z) || 18);
              sx = up.x * sr;
              sy = up.y * sr;
              sz = up.z * sr;
            }
            const n = this.spawn(mb.nextKind, sx, sz, { y: sy });
            if (!n) continue;
            b.removed = true;
            a.removed = true;
            this.addScore(max + 1);
            this.emit('merge', n, { tier: max + 1 });
            this.trigger('collect', { object: a });
            break;
          }
          b.removed = true;
          if (this.isPlanet) {
            const up = normVec3(mx, my, mz);
            const sr = (this.terrain.map.base !== false && this.terrain.planet)
              ? this.terrain.planet.sampleRadius(up.x, up.y, up.z)
              : (this.planetR || Math.hypot(a.x, a.y, a.z) || 18);
            a.x = up.x * sr;
            a.y = up.y * sr;
            a.z = up.z * sr;
            a._up = up;
            a._fwd = tangentBasisFromCam(up, a._fwd, { x: 0, y: 0, z: 1 }).forward;
            a._homeR = sr;
            if (a.home) {
              a.home.x = a.x;
              a.home.y = a.y;
              a.home.z = a.z;
            }
          } else {
            a.x = mx;
            a.z = mz;
          }
          a.mergeTier = Math.min(max, a.mergeTier + 1);
          mb.tier = a.mergeTier;
          a.scale = Math.min(3, a.scale * 1.15);
          if (a.kind === 'fruit') {
            a.color = FRUIT_COLORS[a.mergeTier - 1] || a.color;
            a.fruit = MERGE_LADDER[a.mergeTier - 1];
          }
          a.mergeCd = this.time + 0.3;
          this.addScore(a.mergeTier);
          this.burst(a.x, a.z, a.color, 16, a.y + 0.5);
          this.emit('merge', a, { tier: a.mergeTier });
          break;
        }
      }
    }
  }
}
