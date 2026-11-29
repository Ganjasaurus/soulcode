// Safe When / If / Do logic VM for SoulCode v2.
// Frozen dispatch tables, zero eval / Function constructor / timers / Math.random.
// Chrome 61 / ES2017 safe, no DOM access.
import {
  LIMITS,
  LOGIC_WHEN,
  LOGIC_IF,
  LOGIC_DO,
  LOGIC_OPS,
  VAR_NAME_RE,
  KINDS,
  KEY_COLORS,
  SFX_IDS,
} from './contracts.js';

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) deepFreeze(value[keys[i]]);
  return value;
}

// ---------------------------------------------------------------------------
// Argument specification (shared with soulscript.js for positional parse/print)
// ---------------------------------------------------------------------------

export const RULE_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
// Group tags: no whitespace, quotes, separators, operator chars, sigils or slashes.
export const GROUP_RE = /^[^\s"\u201c\u201d;\uff1b<>=!#@$\/\\]{1,24}$/;
export const PRESS_BUTTONS = deepFreeze(['action', 'interact', 'attack', 'spell']);
export const TEXT_MAX = 200;

const VA = LIMITS.varAbs;
const P = {
  op: (k) => ({ k: k, t: 'op' }),
  num: (k, min, max, def, extra) => Object.assign({ k: k, t: 'num', min: min, max: max, def: def }, extra || {}),
  val: (k, min, max, def, extra) => Object.assign({ k: k, t: 'val', min: min, max: max, def: def }, extra || {}),
  name: (k) => ({ k: k, t: 'name' }),
  enumOf: (k, vals, err, def) => ({ k: k, t: 'enum', vals: vals, err: err, def: def }),
  kind: (k) => ({ k: k, t: 'kind' }),
  sel: () => ({ k: '', t: 'sel' }),
  group: (k, opt) => ({ k: k, t: 'group', opt: !!opt }),
  text: (k) => ({ k: k, t: 'text' }),
  scene: (k, allowNext) => ({ k: k, t: 'scene', next: !!allowNext }),
  keyitem: () => ({ k: '', t: 'keyitem' }),
  xz: () => ({ k: '', t: 'xz', min: -1000, max: 1000 }),
};

const CMP_VAL = () => P.val('value', -VA, VA, 0);

export const WHEN_ARGS = deepFreeze({
  start: [],
  tick: [P.num('every', 0.1, 3600, 1)],
  touch: [P.sel()],
  collect: [P.sel()],
  defeat: [P.sel()],
  press: [P.enumOf('button', PRESS_BUTTONS, 'unknownButton', 'action')],
  enterScene: [],
  score: [P.op('op'), CMP_VAL()],
  timer: [P.name('name')],
  var: [P.name('name'), P.op('op'), CMP_VAL()],
  hurt: [],
  lose: [],
  win: [],
  switch: [P.group('group', true)],
});

export const IF_ARGS = deepFreeze({
  var: [P.name('name'), P.op('op'), CMP_VAL()],
  score: [P.op('op'), CMP_VAL()],
  lives: [P.op('op'), CMP_VAL()],
  has: [P.keyitem(), P.num('n', 1, 99, 1, { int: true, omitDef: true })],
  chance: [P.num('p', 0, 1, 0.5)],
  near: [P.kind('kind'), P.num('dist', 0, 100, 2)],
  sceneIs: [P.scene('id', false)],
  timeLeft: [P.op('op'), CMP_VAL()],
});

export const DO_ARGS = deepFreeze({
  say: [P.text('text')],
  story: [],
  add: [P.name('var'), P.val('value', -VA, VA, 1)],
  set: [P.name('var'), P.val('value', -VA, VA, 0)],
  score: [P.val('value', -10000, 10000, 1)],
  heal: [P.val('n', 1, 99, 1, { int: true })],
  hurt: [],
  win: [],
  lose: [],
  goto: [P.scene('scene', true)],
  spawn: [P.kind('kind'), P.xz()],
  remove: [P.group('group', true)],
  show: [P.group('group')],
  hide: [P.group('group')],
  open: [P.group('group')],
  give: [P.keyitem(), P.val('n', 1, 99, 1, { int: true, omitDef: true })],
  take: [P.keyitem(), P.val('n', 1, 99, 1, { int: true, omitDef: true })],
  sound: [P.enumOf('preset', SFX_IDS, 'unknownSound')],
  shake: [],
  wait: [P.val('s', 0, 30, 1)],
  startTimer: [P.name('name'), P.val('s', 0, 3600, 1)],
  toggle: [P.group('group')],
  move: [P.group('group'), P.val('dx', -100, 100, 0), P.val('dz', -100, 100, 0)],
});

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

export function cleanNumber(v, min, max, def, int) {
  let n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  if (!isFinite(n)) n = def;
  if (n < min) n = min;
  if (n > max) n = max;
  n = int ? Math.round(n) : Math.round(n * 1e4) / 1e4;
  if (n < min) n = min;
  if (n > max) n = max;
  return n === 0 ? 0 : n;
}

const RESERVED = ['__proto__', 'constructor', 'prototype'];
function isName(v) {
  return typeof v === 'string' && VAR_NAME_RE.test(v) && RESERVED.indexOf(v) < 0;
}
export { isName as isVarName };

function cleanValue(v, spec) {
  if (v && typeof v === 'object' && has(v, 'var')) {
    return isName(v.var) ? { var: v.var } : spec.def;
  }
  return cleanNumber(v, spec.min, spec.max, spec.def, spec.int);
}

function cleanText(v) {
  if (typeof v !== 'string') v = v == null ? '' : String(v);
  // eslint-disable-next-line no-control-regex
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, TEXT_MAX);
}

function cleanArgs(specs, raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const v = a[s.k];
    switch (s.t) {
      case 'op':
        out[s.k] = v === '=' ? '==' : (LOGIC_OPS.indexOf(v) >= 0 ? v : '>=');
        break;
      case 'num':
        out[s.k] = cleanNumber(v, s.min, s.max, s.def, s.int);
        break;
      case 'val':
        out[s.k] = cleanValue(v, s);
        break;
      case 'name':
        if (!isName(v)) return null;
        out[s.k] = v;
        break;
      case 'enum':
        if (s.vals.indexOf(v) >= 0) out[s.k] = v;
        else if (s.def !== undefined) out[s.k] = s.def;
        else return null;
        break;
      case 'kind':
        if (KINDS.indexOf(v) < 0) return null;
        out[s.k] = v;
        break;
      case 'sel': {
        const hasAny = has(a, 'id') || has(a, 'group') || has(a, 'kind');
        if (typeof a.id === 'string' && RULE_ID_RE.test(a.id)) out.id = a.id;
        else if (typeof a.group === 'string' && GROUP_RE.test(a.group)) out.group = a.group;
        else if (KINDS.indexOf(a.kind) >= 0) out.kind = a.kind;
        else if (hasAny && (a.id != null || a.group != null || a.kind != null)) return null;
        break;
      }
      case 'group':
        if (typeof v === 'string' && GROUP_RE.test(v)) out[s.k] = v;
        else if (!s.opt || v != null) return null;
        break;
      case 'text':
        out[s.k] = cleanText(v);
        break;
      case 'scene':
        if (s.next && (v === 'next' || v == null)) out[s.k] = 'next';
        else if (typeof v === 'string' && RULE_ID_RE.test(v)) out[s.k] = v;
        else return null;
        break;
      case 'keyitem':
        if (KEY_COLORS.indexOf(a.key) >= 0) out.key = a.key;
        else if (isName(a.item)) out.item = a.item;
        else return null;
        break;
      case 'xz': {
        const present = (k) => has(a, k) && a[k] != null;
        if (present('x') || present('z')) {
          const xs = { min: s.min, max: s.max, def: 0 };
          out.x = cleanValue(a.x, xs);
          out.z = cleanValue(a.z, xs);
        }
        break;
      }
      default:
        return null;
    }
  }
  return out;
}

function cleanPart(table, raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string' || !has(table, raw.type)) return null;
  const args = cleanArgs(table[raw.type], raw.args);
  return args ? { type: raw.type, args: args } : null;
}

function cleanRule(raw, L) {
  if (!raw || typeof raw !== 'object') return null;
  const when = cleanPart(WHEN_ARGS, raw.when);
  if (!when) return null;
  const conds = [];
  const ifs = Array.isArray(raw.if) ? raw.if : [];
  for (let i = 0; i < ifs.length && conds.length < L.condsPerRule; i++) {
    const c = cleanPart(IF_ARGS, ifs[i]);
    if (!c) continue;
    if (ifs[i].not) c.not = true;
    conds.push(c);
  }
  const acts = [];
  const dos = Array.isArray(raw.do) ? raw.do : [];
  for (let i = 0; i < dos.length && acts.length < L.actionsPerRule; i++) {
    const d = cleanPart(DO_ARGS, dos[i]);
    if (d) acts.push(d);
  }
  const rule = { id: typeof raw.id === 'string' ? raw.id : '', when: when, if: conds, do: acts };
  if (raw.once) rule.once = true;
  if (raw.enabled === false) rule.enabled = false;
  return rule;
}

function assignIds(rules) {
  const used = Object.create(null);
  const need = [];
  for (let i = 0; i < rules.length; i++) {
    const id = rules[i].id;
    if (id && RULE_ID_RE.test(id) && !has(used, id)) used[id] = true;
    else need.push(rules[i]);
  }
  let n = 1;
  for (let i = 0; i < need.length; i++) {
    while (has(used, 'r' + n)) n++;
    need[i].id = 'r' + n;
    used['r' + n] = true;
  }
  return rules;
}

/** Validate & canonicalise rule arrays. Never throws. */
export function validateRules(raw, opts) {
  const o = opts || {};
  const L = Object.assign({}, LIMITS, o.limits || {});
  const max = typeof o.max === 'number' && o.max >= 0 ? Math.floor(o.max) : L.rulesPerScene;
  const out = [];
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < raw.length && out.length < max; i++) {
    let r = null;
    try {
      r = cleanRule(raw[i], L);
    } catch (e) {
      r = null;
    }
    if (!r) continue;
    if (o.keepOwner && raw[i].owner && typeof raw[i].owner === 'object') r.owner = raw[i].owner;
    out.push(r);
  }
  return assignIds(out);
}

// ---------------------------------------------------------------------------
// VM
// ---------------------------------------------------------------------------

const OPS = deepFreeze({
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
});

function cmp(a, op, b) {
  const f = OPS[op];
  return f ? f(Number(a) || 0, b) : false;
}

const SEL_WHEN = { touch: true, collect: true, defeat: true };
const EDGE_WHEN = { score: true, var: true };
const SELF_HANDLED = { add: true, set: true, wait: true, startTimer: true };

const IF_EVAL = deepFreeze({
  var: (vm, a) => cmp(vm._var(a.name), a.op, vm._num(a.value, IF_ARGS.var[2])),
  score: (vm, a) => cmp(vm.host.score, a.op, vm._num(a.value, IF_ARGS.score[1])),
  lives: (vm, a) => cmp(vm.host.lives, a.op, vm._num(a.value, IF_ARGS.lives[1])),
  has: (vm, a) => {
    const inv = vm.host.inventory || {};
    const bag = a.key ? inv.keys : inv.items;
    const n = bag && Number(bag[a.key || a.item]) || 0;
    return n >= a.n;
  },
  chance: (vm, a) => {
    const r = typeof vm.host.rng === 'function' ? Number(vm.host.rng()) : 0;
    return r < a.p;
  },
  near: (vm, a, ctx) => {
    const ref = ctx.owner || vm.host.player;
    if (!ref || typeof vm.host.findObjects !== 'function') return false;
    const list = vm.host.findObjects({ kind: a.kind }) || [];
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o || o.removed || o === ref) continue;
      const dx = (Number(o.x) || 0) - (Number(ref.x) || 0);
      const dz = (Number(o.z) || 0) - (Number(ref.z) || 0);
      if (dx * dx + dz * dz <= a.dist * a.dist) return true;
    }
    return false;
  },
  sceneIs: (vm, a) => vm.host.sceneId === a.id,
  timeLeft: (vm, a) => {
    const lim = Number(vm.host.timeLimit) || 0;
    const left = lim > 0 ? lim - (Number(vm.host.time) || 0) : Infinity;
    return cmp(left, a.op, vm._num(a.value, IF_ARGS.timeLeft[1]));
  },
});

export class LogicVM {
  constructor(host, rules, opts) {
    this.host = host || {};
    this.opts = opts || {};
    this.L = Object.assign({}, LIMITS, this.opts.limits || {});
    const max = typeof this.opts.maxRules === 'number'
      ? this.opts.maxRules
      : this.L.rulesPerScene + this.L.rulesPerObject * this.L.objectsPerScene;
    this.rules = validateRules(rules, { max: max, keepOwner: true, limits: this.L });
    this.byWhen = Object.create(null);
    for (let i = 0; i < LOGIC_WHEN.length; i++) this.byWhen[LOGIC_WHEN[i]] = [];
    for (let i = 0; i < this.rules.length; i++) this.byWhen[this.rules[i].when.type].push(this.rules[i]);
    this.dropped = 0;
    this.errors = 0;
    this.reset();
  }

  reset(firstLoad) {
    this.firstLoad = firstLoad === undefined ? this.opts.firstLoad !== false : !!firstLoad;
    this.queue = [];
    this.deferred = [];
    this.resumes = [];
    this.waits = [];
    this.timers = Object.create(null);
    this.timerCount = 0;
    this.fired = Object.create(null);
    this.tickAcc = Object.create(null);
    this.edge = Object.create(null);
    this.started = false;
    this.budget = 0;
    this.depth = -1;
    this.actions = 0;
  }

  // --- host helpers -------------------------------------------------------
  _var(name) {
    const vars = this.host.vars;
    const v = vars && has(vars, name) ? Number(vars[name]) : 0;
    return isFinite(v) ? v : 0;
  }

  _num(v, spec) {
    let n = v && typeof v === 'object' ? this._var(v.var) : Number(v);
    if (!isFinite(n)) n = spec ? spec.def : 0;
    if (spec) {
      if (n < spec.min) n = spec.min;
      if (n > spec.max) n = spec.max;
      if (spec.int) n = Math.round(n);
    }
    return n;
  }

  _setVar(name, value, ctx) {
    const vars = this.host.vars || (this.host.vars = {});
    if (!has(vars, name) && Object.keys(vars).length >= this.L.vars) return;
    let v = Number(value);
    if (!isFinite(v)) v = 0;
    if (v > this.L.varAbs) v = this.L.varAbs;
    if (v < -this.L.varAbs) v = -this.L.varAbs;
    vars[name] = v;
    this._act('var', { name: name, value: v }, ctx);
  }

  _act(type, args, ctx) {
    if (typeof this.host.act !== 'function') return;
    try {
      this.host.act(type, args, ctx);
    } catch (e) {
      this.errors++;
    }
  }

  // --- event queue --------------------------------------------------------
  _push(entry) {
    if (entry.depth > this.L.cascadeDepth) {
      // Exhausted cascade chain: drop cleanly instead of re-seeding an infinite loop on the next tick.
      this.dropped++;
      return false;
    }
    if (this.queue.length >= this.L.eventQueue) { this.dropped++; return false; }
    this.queue.push(entry);
    return true;
  }

  /** Queue a trigger. payload: {object?, kind?, id?, group?, button?, name?} */
  emit(type, payload) {
    if (typeof type !== 'string' || !has(this.byWhen, type) || type === 'tick') return false;
    const p = payload && typeof payload === 'object' ? payload : {};
    return this._push({ type: type, payload: p, depth: this.depth >= 0 ? this.depth + 1 : 0 });
  }

  // --- matching -----------------------------------------------------------
  _matches(rule, type, p) {
    const a = rule.when.args;
    const owner = rule.owner;
    if (owner && owner.removed && type !== 'defeat' && type !== 'collect') return false;
    const obj = p.object || null;
    if (SEL_WHEN[type]) {
      if (a.id) return (obj && obj.id === a.id) || p.id === a.id;
      if (a.group) return (obj && obj.group === a.group) || p.group === a.group;
      if (a.kind) return (obj && obj.kind === a.kind) || p.kind === a.kind;
      if (owner) return obj === owner || (!obj && p.id != null && p.id === owner.id);
      return true;
    }
    if (type === 'press') return p.button === a.button;
    if (type === 'timer') return p.name === a.name;
    if (type === 'switch') return !a.group || p.group === a.group || (obj && obj.group === a.group);
    return true;
  }

  _ready(rule) {
    if (rule.enabled === false) return false;
    if (rule.once && this.fired[rule.id]) return false;
    if (rule.owner && rule.owner.removed && rule.when.type !== 'defeat' && rule.when.type !== 'collect') return false;
    return true;
  }

  _conds(rule, ctx) {
    for (let i = 0; i < rule.if.length; i++) {
      const c = rule.if[i];
      const f = IF_EVAL[c.type];
      let ok = false;
      try {
        ok = f ? !!f(this, c.args, ctx) : false;
      } catch (e) {
        this.errors++;
        ok = false;
      }
      if (c.not) ok = !ok;
      if (!ok) return false;
    }
    return true;
  }

  _edgeState(rule) {
    const a = rule.when.args;
    if (rule.when.type === 'score') return cmp(this.host.score, a.op, this._num(a.value, WHEN_ARGS.score[1]));
    return cmp(this._var(a.name), a.op, this._num(a.value, WHEN_ARGS.var[2]));
  }

  _checkEdges(depth) {
    const lists = [this.byWhen.score, this.byWhen.var];
    for (let l = 0; l < 2; l++) {
      const list = lists[l];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        const now = this._edgeState(r);
        const was = !!this.edge[r.id];
        this.edge[r.id] = now;
        if (now && !was && this._ready(r)) this._push({ rule: r, payload: {}, depth: depth });
      }
    }
  }

  // --- execution ----------------------------------------------------------
  _fire(rule, payload, depth) {
    if (!this._ready(rule)) return;
    const ctx = {
      rule: rule,
      object: payload.object || null,
      owner: rule.owner || null,
      self: rule.owner || payload.object || null,
    };
    if (!this._conds(rule, ctx)) return;
    if (rule.once) this.fired[rule.id] = true;
    this._run({ rule: rule, ctx: ctx, index: 0, depth: depth });
  }

  /** Runs a continuation; returns false when budget ran out (continuation saved). */
  _run(cont) {
    const acts = cont.rule.do;
    const prevDepth = this.depth;
    this.depth = cont.depth;
    let i = cont.index;
    let ranAny = false;
    try {
      for (; i < acts.length; i++) {
        if (this.budget <= 0) {
          this.resumes.push({ rule: cont.rule, ctx: cont.ctx, index: i, depth: cont.depth });
          return false;
        }
        this.budget--;
        this.actions++;
        ranAny = true;
        const act = acts[i];
        if (act.type === 'wait') {
          const s = this._num(act.args.s, DO_ARGS.wait[0]);
          if (i + 1 < acts.length) {
            const nextDepth = s > 0 ? 0 : cont.depth + 1;
            if (nextDepth > this.L.cascadeDepth) {
              this.dropped++;
            } else if (this.waits.length < this.L.pendingWaits) {
              this.waits.push({ t: s, rule: cont.rule, ctx: cont.ctx, index: i + 1, depth: nextDepth });
            } else {
              this.dropped++;
            }
          }
          return true;
        }
        this._exec(act, cont.ctx);
      }
      return true;
    } finally {
      if (ranAny) this._checkEdges(cont.depth + 1);
      this.depth = prevDepth;
    }
  }

  _exec(act, ctx) {
    const a = act.args;
    const specs = DO_ARGS[act.type];
    if (act.type === 'add') {
      this._setVar(a.var, this._var(a.var) + this._num(a.value, specs[1]), ctx);
      return;
    }
    if (act.type === 'set') {
      this._setVar(a.var, this._num(a.value, specs[1]), ctx);
      return;
    }
    if (act.type === 'startTimer') {
      const s = this._num(a.s, specs[1]);
      if (!has(this.timers, a.name)) {
        if (this.timerCount >= this.L.timers) { this.dropped++; return; }
        this.timerCount++;
      }
      this.timers[a.name] = s;
      return;
    }
    // Resolve values to plain numbers before calling the host.
    const out = {};
    const keys = Object.keys(a);
    for (let k = 0; k < keys.length; k++) {
      const v = a[keys[k]];
      if (v && typeof v === 'object' && has(v, 'var')) {
        let spec = null;
        for (let s = 0; s < specs.length; s++) {
          if (specs[s].k === keys[k]) spec = specs[s];
          else if (specs[s].t === 'xz' && (keys[k] === 'x' || keys[k] === 'z')) spec = { min: specs[s].min, max: specs[s].max, def: 0 };
        }
        out[keys[k]] = this._num(v, spec);
      } else {
        out[keys[k]] = v;
      }
    }
    this._act(act.type, out, ctx);
  }

  _process(entry) {
    if (entry.rule) {
      this._fire(entry.rule, entry.payload || {}, entry.depth);
      return;
    }
    const list = this.byWhen[entry.type];
    if (!list) return;
    if (EDGE_WHEN[entry.type]) { this._checkEdges(entry.depth); return; }
    for (let i = 0; i < list.length; i++) {
      if (this._matches(list[i], entry.type, entry.payload)) this._fire(list[i], entry.payload, entry.depth);
    }
  }

  /** Advance logic time by dt seconds. */
  update(dt) {
    let d = Number(dt);
    if (!isFinite(d) || d < 0) d = 0;
    if (d > 1) d = 1;
    this.budget = this.L.actionsPerTick;
    this.actions = 0;

    if (!this.started) {
      this.started = true;
      if (this.firstLoad) this._push({ type: 'start', payload: {}, depth: 0 });
      this._push({ type: 'enterScene', payload: {}, depth: 0 });
    }

    // Deferred (cascade overflow) events go first.
    if (this.deferred.length) {
      const def = this.deferred;
      this.deferred = [];
      const room = this.L.eventQueue - this.queue.length;
      if (def.length > room) this.dropped += def.length - Math.max(0, room);
      this.queue = def.slice(0, Math.max(0, room)).concat(this.queue);
    }

    // Timers.
    const names = Object.keys(this.timers);
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      this.timers[n] -= d;
      if (this.timers[n] <= 1e-9) {
        delete this.timers[n];
        this.timerCount--;
        this._push({ type: 'timer', payload: { name: n }, depth: 0 });
      }
    }

    // Waits.
    const ready = [];
    if (this.waits.length) {
      const keep = [];
      for (let i = 0; i < this.waits.length; i++) {
        const w = this.waits[i];
        w.t -= d;
        if (w.t <= 1e-9) ready.push(w);
        else keep.push(w);
      }
      this.waits = keep;
    }

    // Tick rules.
    const ticks = this.byWhen.tick;
    for (let i = 0; i < ticks.length; i++) {
      const r = ticks[i];
      if (!this._ready(r)) continue;
      const every = r.when.args.every;
      let acc = (this.tickAcc[r.id] || 0) + d;
      if (acc + 1e-9 >= every) {
        acc -= every;
        if (acc > every) acc = every;
        if (acc < 0) acc = 0;
        this._push({ rule: r, payload: {}, depth: 0 });
      }
      this.tickAcc[r.id] = acc;
    }

    this._checkEdges(0);

    // Resume budget-interrupted continuations, then finished waits.
    const pending = this.resumes.concat(ready);
    this.resumes = [];
    for (let i = 0; i < pending.length; i++) {
      if (this.budget <= 0) {
        // Keep the rest for next update.
        for (let j = i; j < pending.length; j++) this.resumes.push(pending[j]);
        return;
      }
      this._run(pending[i]);
    }

    // Drain queue.
    while (this.queue.length && this.budget > 0) {
      this._process(this.queue.shift());
    }
  }
}
