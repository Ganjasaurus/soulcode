// SoulCode v2 Logic Editor: 3 tiers (Chips / Cards / Script) in one mobile-first panel.
// ES2017 only, no fetch/eval/forms/inline handlers. All user text is escaped through ctx.esc.
// Pure helpers (rules add/duplicate/move/limits, arg defaults, paging) are exported and DOM-free.

import {
  LIMITS,
  LOGIC_WHEN,
  LOGIC_IF,
  LOGIC_DO,
  LOGIC_OPS,
  LOGIC_TIERS,
  KINDS,
  KEY_COLORS,
  SFX_IDS,
  VAR_NAME_RE,
} from '../contracts.js';
import { DICT } from '../i18n/ui-logic.js';
import { GROUP_RE } from '../logic.js';

// ---------------------------------------------------------------------------
// Static tables
// ---------------------------------------------------------------------------

export const POPULAR_CHIPS = ['control', 'jump', 'follow', 'patrol', 'collect', 'solid', 'hazard', 'goal'];
export const TOP_CHIPS = 8;
export const PICK_PAGE = 5;

const PREFERRED = {
  when: ['start', 'touch', 'collect', 'press', 'tick', 'defeat', 'score', 'enterScene', 'timer', 'var', 'hurt', 'win', 'lose', 'switch'],
  if: ['has', 'score', 'chance', 'lives', 'var', 'near', 'sceneIs', 'timeLeft'],
  do: ['say', 'score', 'sound', 'goto', 'spawn', 'heal', 'hurt', 'win', 'lose', 'show', 'hide', 'open', 'give', 'take', 'add', 'set', 'story', 'remove', 'shake', 'wait', 'startTimer', 'toggle', 'move'],
};

const CONTRACT = { when: LOGIC_WHEN, if: LOGIC_IF, do: LOGIC_DO };

export const GLYPHS = {
  when: {
    start: '\u25B6', tick: '\u23F1', touch: '\u270B', collect: '\uD83D\uDC8E', defeat: '\uD83D\uDC80',
    press: '\uD83D\uDD18', enterScene: '\uD83D\uDEAA', score: '\u2B50', timer: '\u23F0', var: '\uD83D\uDCE6',
    hurt: '\uD83D\uDC94', lose: '\uD83D\uDE22', win: '\uD83C\uDFC6', switch: '\uD83D\uDD00',
  },
  if: {
    var: '\uD83D\uDCE6', score: '\u2B50', lives: '\u2764', has: '\uD83D\uDD11', chance: '\uD83C\uDFB2',
    near: '\uD83D\uDCCD', sceneIs: '\uD83D\uDDFA', timeLeft: '\u231B',
  },
  do: {
    say: '\uD83D\uDCAC', story: '\uD83D\uDCD6', add: '\u2795', set: '\uD83D\uDCDD', score: '\u2B50', heal: '\uD83D\uDC96',
    hurt: '\uD83D\uDCA5', win: '\uD83C\uDFC6', lose: '\uD83D\uDE22', goto: '\uD83D\uDEAA', spawn: '\u2728',
    remove: '\uD83D\uDDD1', show: '\uD83D\uDC41', hide: '\uD83D\uDE48', open: '\uD83D\uDD13', give: '\uD83D\uDD11',
    take: '\uD83E\uDD32', sound: '\uD83D\uDD0A', shake: '\uD83D\uDCF3', wait: '\u23F3', startTimer: '\u23F0',
    toggle: '\uD83D\uDD04', move: '\u27A1',
  },
};

const BUTTONS = ['action', 'interact', 'attack', 'spell'];

function num(name, def, min, max, step, o) {
  const f = { name: name, kind: 'num', def: def, min: min, max: max, step: step };
  if (o) Object.keys(o).forEach(function (k) { f[k] = o[k]; });
  return f;
}
function sel(name, options, def, o) {
  const f = { name: name, kind: 'sel', options: options, def: def };
  if (o) Object.keys(o).forEach(function (k) { f[k] = o[k]; });
  return f;
}
function txt(name, def, maxLen, o) {
  const f = { name: name, kind: 'text', def: def, maxLen: maxLen };
  if (o) Object.keys(o).forEach(function (k) { f[k] = o[k]; });
  return f;
}
function nm(name, def, o) {
  const f = { name: name, kind: 'name', def: def, maxLen: 24 };
  if (o) Object.keys(o).forEach(function (k) { f[k] = o[k]; });
  return f;
}
const OP = function (def) { return sel('op', 'ops', def); };
const VAL = function (def, min, max) { return num('value', def, min, max, 1, { valOrVar: true }); };

// Argument specs per slot/type (engine shape: see logic.js ARGS).
export const ARG_SPECS = {
  when: {
    start: [],
    tick: [num('every', 1, 0.1, 60, 0.5)],
    touch: [sel('kind', 'kinds', '', { optional: true })],
    collect: [sel('kind', 'kinds', '', { optional: true })],
    defeat: [sel('kind', 'kinds', '', { optional: true })],
    press: [sel('button', 'buttons', 'action')],
    enterScene: [],
    score: [OP('>='), VAL(5, 0, 999999)],
    timer: [nm('name', 't1')],
    var: [nm('name', 'coins'), OP('>='), VAL(3, -1000000, 1000000)],
    hurt: [],
    lose: [],
    win: [],
    switch: [nm('group', 'g')],
  },
  if: {
    var: [nm('name', 'coins'), OP('>='), VAL(1, -1000000, 1000000)],
    score: [OP('>='), VAL(5, 0, 999999)],
    lives: [OP('>='), VAL(1, 0, 99)],
    has: [sel('key', 'colors', 'gold'), num('n', 1, 1, 99, 1, { optional: true, int: true })],
    chance: [num('p', 0.5, 0, 1, 0.05)],
    near: [sel('kind', 'kinds', 'slime'), num('dist', 2, 0.5, 30, 0.5)],
    sceneIs: [sel('id', 'scenes', '')],
    timeLeft: [OP('<='), VAL(10, 0, 99999)],
  },
  do: {
    say: [txt('text', '', 200)],
    story: [],
    add: [nm('var', 'coins'), VAL(1, -1000000, 1000000)],
    set: [nm('var', 'coins'), VAL(0, -1000000, 1000000)],
    score: [VAL(1, -999999, 999999)],
    heal: [num('n', 1, 1, 10, 1, { int: true })],
    hurt: [],
    win: [],
    lose: [],
    goto: [sel('scene', 'scenes+next', 'next')],
    spawn: [sel('kind', 'kinds', 'coin'), num('x', 0, -64, 64, 1, { optional: true }), num('z', 0, -64, 64, 1, { optional: true })],
    remove: [nm('group', '', { optional: true })],
    show: [nm('group', 'g')],
    hide: [nm('group', 'g')],
    open: [nm('group', 'g')],
    give: [sel('key', 'colors', 'gold'), num('n', 1, 1, 99, 1, { optional: true, int: true })],
    take: [sel('key', 'colors', 'gold'), num('n', 1, 1, 99, 1, { optional: true, int: true })],
    sound: [sel('preset', 'sfx', 'coin')],
    shake: [],
    wait: [num('s', 1, 0.1, 30, 0.5)],
    startTimer: [nm('name', 't1'), num('s', 3, 0.1, 3600, 0.5)],
    toggle: [nm('group', 'g')],
    move: [nm('group', 'g'), num('dx', 1, -64, 64, 1), num('dz', 0, -64, 64, 1)],
  },
};

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function orderedTypes(slot) {
  const all = CONTRACT[slot] || [];
  const pref = PREFERRED[slot] || [];
  const out = [];
  pref.forEach(function (id) { if (all.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id); });
  all.forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
  return out;
}

export function specFor(slot, type) {
  const bySlot = ARG_SPECS[slot];
  return (bySlot && bySlot[type]) || [];
}

export function cloneRules(rules) {
  try {
    return JSON.parse(JSON.stringify(Array.isArray(rules) ? rules : []));
  } catch (e) {
    return [];
  }
}

export function sanitizeName(raw, maxLen) {
  let s = String(raw == null ? '' : raw).replace(/^\$/, '').replace(/[^A-Za-z0-9_]/g, '');
  s = s.slice(0, maxLen || 24);
  return VAR_NAME_RE.test(s) ? s : '';
}

export function sanitizeGroup(raw, maxLen) {
  let s = String(raw == null ? '' : raw).replace(/[\s"\u201c\u201d;\uff1b<>=!#@$\/\\]/g, '');
  s = s.slice(0, maxLen || 24);
  return GROUP_RE.test(s) ? s : '';
}

function round(n, step) {
  const dec = String(step).indexOf('.') >= 0 ? String(step).split('.')[1].length : 0;
  const m = Math.pow(10, Math.max(dec, 2));
  return Math.round(n * m) / m;
}

// Returns the cleaned value, or undefined when an optional field was cleared.
export function coerceArg(spec, raw, env) {
  const e = env || {};
  if (spec.kind === 'num') {
    if (spec.valOrVar && raw && typeof raw === 'object') {
      const vn = sanitizeName(raw.var, 24);
      return { var: vn || 'coins' };
    }
    if (spec.valOrVar && typeof raw === 'string' && raw.charAt(0) === '$') {
      return { var: sanitizeName(raw, 24) || 'coins' };
    }
    const text = typeof raw === 'string' ? raw.trim() : raw;
    if (text === '' || text == null) return spec.optional ? undefined : spec.def;
    let n = Number(text);
    if (!isFinite(n)) return spec.optional ? undefined : spec.def;
    if (n < spec.min) n = spec.min;
    if (n > spec.max) n = spec.max;
    if (spec.int) n = Math.round(n);
    return round(n, spec.step || 1);
  }
  if (spec.kind === 'name') {
    const s = spec.name === 'group' ? sanitizeGroup(raw, spec.maxLen) : sanitizeName(raw, spec.maxLen);
    if (s) return s;
    return spec.optional ? undefined : spec.def;
  }
  if (spec.kind === 'text') {
    const s = String(raw == null ? '' : raw).slice(0, spec.maxLen || 200);
    if (s === '') return spec.optional ? undefined : spec.def;
    return s;
  }
  // sel
  const v = String(raw == null ? '' : raw);
  if (v === '') {
    if (spec.optional) return undefined;
    if (spec.options === 'scenes' && e.sceneIds && e.sceneIds.length) return e.sceneIds[0];
    return spec.def;
  }
  return v;
}

export function defaultArgs(slot, type, env) {
  const e = env || {};
  const out = {};
  specFor(slot, type).forEach(function (spec) {
    if (spec.optional) return;
    let v = spec.def;
    if (spec.options === 'scenes' && v === '' && e.sceneIds && e.sceneIds.length) v = e.sceneIds[0];
    out[spec.name] = v;
  });
  return out;
}

export function makeItem(slot, type, env) {
  return { type: type, args: defaultArgs(slot, type, env) };
}

export function makeRule(id, sayText) {
  return {
    id: id,
    when: { type: 'start', args: {} },
    if: [],
    do: [{ type: 'say', args: { text: sayText || 'Hello!' } }],
    once: false,
  };
}

export function ruleCap(targetKind) {
  return targetKind === 'object' ? LIMITS.rulesPerObject : LIMITS.rulesPerScene;
}

// sceneCount: total rules already in the scene (optional, defaults to rules.length).
export function canAddRule(rules, targetKind, sceneCount) {
  const len = Array.isArray(rules) ? rules.length : 0;
  if (len >= ruleCap(targetKind)) return false;
  if (typeof sceneCount === 'number' && sceneCount >= LIMITS.rulesPerScene) return false;
  return true;
}

function blocked(rules, reason) {
  return { ok: false, rules: rules, reason: reason };
}

export function addRule(rules, rule, targetKind, sceneCount) {
  if (!canAddRule(rules, targetKind, sceneCount)) return blocked(rules, 'rules');
  const next = cloneRules(rules);
  next.push(rule);
  return { ok: true, rules: next, index: next.length - 1 };
}

export function duplicateRule(rules, idx, newId, targetKind, sceneCount) {
  if (idx < 0 || idx >= rules.length) return blocked(rules, 'index');
  if (!canAddRule(rules, targetKind, sceneCount)) return blocked(rules, 'rules');
  const next = cloneRules(rules);
  const copy = JSON.parse(JSON.stringify(next[idx]));
  copy.id = newId;
  next.splice(idx + 1, 0, copy);
  return { ok: true, rules: next, index: idx + 1 };
}

export function deleteRule(rules, idx) {
  if (idx < 0 || idx >= rules.length) return blocked(rules, 'index');
  const next = cloneRules(rules);
  next.splice(idx, 1);
  return { ok: true, rules: next };
}

export function moveRule(rules, idx, dir) {
  const to = idx + (dir < 0 ? -1 : 1);
  if (idx < 0 || idx >= rules.length || to < 0 || to >= rules.length) return blocked(rules, 'edge');
  const next = cloneRules(rules);
  const item = next.splice(idx, 1)[0];
  next.splice(to, 0, item);
  return { ok: true, rules: next, index: to };
}

export function toggleOnce(rules, idx) {
  if (idx < 0 || idx >= rules.length) return blocked(rules, 'index');
  const next = cloneRules(rules);
  next[idx].once = !next[idx].once;
  return { ok: true, rules: next };
}

function slotList(rule, slot) {
  return slot === 'if' ? rule.if : rule.do;
}

// Replace (ci >= 0) or append (ci < 0) an item. 'when' always replaces.
export function setItemType(rules, ri, slot, ci, type, env) {
  if (ri < 0 || ri >= rules.length) return blocked(rules, 'index');
  if (CONTRACT[slot] == null || CONTRACT[slot].indexOf(type) < 0) return blocked(rules, 'type');
  const next = cloneRules(rules);
  const rule = next[ri];
  const item = makeItem(slot, type, env);
  if (slot === 'when') {
    rule.when = item;
    return { ok: true, rules: next };
  }
  if (!Array.isArray(rule[slot])) rule[slot] = [];
  const list = slotList(rule, slot);
  if (ci < 0 || ci >= list.length) {
    const cap = slot === 'if' ? LIMITS.condsPerRule : LIMITS.actionsPerRule;
    if (list.length >= cap) return blocked(rules, slot);
    list.push(item);
  } else {
    if (slot === 'if' && list[ci] && list[ci].not) item.not = true;
    list[ci] = item;
  }
  return { ok: true, rules: next };
}

export function removeItem(rules, ri, slot, ci) {
  if (ri < 0 || ri >= rules.length || (slot !== 'if' && slot !== 'do')) return blocked(rules, 'index');
  const next = cloneRules(rules);
  const list = slotList(next[ri], slot);
  if (!Array.isArray(list) || ci < 0 || ci >= list.length) return blocked(rules, 'index');
  if (slot === 'do' && list.length <= 1) return blocked(rules, 'min');
  list.splice(ci, 1);
  return { ok: true, rules: next };
}

export function toggleNot(rules, ri, ci) {
  if (ri < 0 || ri >= rules.length) return blocked(rules, 'index');
  const next = cloneRules(rules);
  const list = next[ri].if;
  if (!Array.isArray(list) || ci < 0 || ci >= list.length) return blocked(rules, 'index');
  if (list[ci].not) delete list[ci].not;
  else list[ci].not = true;
  return { ok: true, rules: next };
}

function itemAt(rule, slot, ci) {
  if (slot === 'when') return rule.when;
  const list = slotList(rule, slot);
  return Array.isArray(list) ? list[ci] : null;
}

export function setArg(rules, ri, slot, ci, field, raw, env) {
  if (ri < 0 || ri >= rules.length) return blocked(rules, 'index');
  const next = cloneRules(rules);
  const item = itemAt(next[ri], slot, ci);
  if (!item) return blocked(rules, 'index');
  const spec = specFor(slot, item.type).filter(function (s) { return s.name === field; })[0];
  if (!spec) return blocked(rules, 'field');
  if (!item.args || typeof item.args !== 'object') item.args = {};
  const curVal = item.args[field];
  if (spec.valOrVar && curVal && typeof curVal === 'object' && typeof raw === 'string') raw = { var: raw };
  const v = coerceArg(spec, raw, env);
  if (v === undefined) delete item.args[field];
  else item.args[field] = v;
  return { ok: true, rules: next, value: v };
}

// Nudges a numeric arg by one step; var-valued args are left alone.
export function stepArg(rules, ri, slot, ci, field, dir, env) {
  if (ri < 0 || ri >= rules.length) return blocked(rules, 'index');
  const item = itemAt(rules[ri], slot, ci);
  if (!item) return blocked(rules, 'index');
  const spec = specFor(slot, item.type).filter(function (s) { return s.name === field; })[0];
  if (!spec || spec.kind !== 'num') return blocked(rules, 'field');
  const raw = item.args ? item.args[field] : undefined;
  if (raw && typeof raw === 'object') return blocked(rules, 'var');
  const cur = typeof raw === 'number' ? raw : spec.def;
  return setArg(rules, ri, slot, ci, field, String(cur + (dir < 0 ? -1 : 1) * (spec.step || 1)), env);
}

// Switches a value-or-variable arg between a number and a variable reference.
export function toggleVarArg(rules, ri, slot, ci, field, env) {
  if (ri < 0 || ri >= rules.length) return blocked(rules, 'index');
  const next = cloneRules(rules);
  const item = itemAt(next[ri], slot, ci);
  if (!item) return blocked(rules, 'index');
  const spec = specFor(slot, item.type).filter(function (s) { return s.name === field; })[0];
  if (!spec || !spec.valOrVar) return blocked(rules, 'field');
  if (!item.args) item.args = {};
  const cur = item.args[field];
  if (cur && typeof cur === 'object') {
    item.args[field] = spec.def;
  } else {
    const names = env && env.vars && env.vars.length ? env.vars : null;
    item.args[field] = { var: (names && sanitizeName(names[0], 24)) || 'coins' };
  }
  return { ok: true, rules: next };
}

export function paginate(list, page, size) {
  const n = size || PICK_PAGE;
  const pages = Math.max(1, Math.ceil(list.length / n));
  const p = ((page % pages) + pages) % pages;
  return { items: list.slice(p * n, p * n + n), page: p, pages: pages, hasMore: pages > 1 };
}

export function pageOf(list, id, size) {
  const i = list.indexOf(id);
  return i < 0 ? 0 : Math.floor(i / (size || PICK_PAGE));
}

// Top popular chips first (limited to `top`), the rest go behind "More".
export function splitChips(list, popular, top) {
  const limit = top || TOP_CHIPS;
  const byId = {};
  list.forEach(function (b) { byId[b.id] = b; });
  const head = [];
  (popular || POPULAR_CHIPS).forEach(function (id) {
    if (byId[id] && head.length < limit) head.push(byId[id]);
  });
  list.forEach(function (b) {
    if (head.length < limit && head.indexOf(b) < 0) head.push(b);
  });
  const rest = list.filter(function (b) { return head.indexOf(b) < 0; });
  return { top: head, rest: rest };
}

// Reads data-* attributes from the nearest ancestors (works with any element-like object).
export function readAction(el, root) {
  const out = {};
  const keys = { act: 'data-act', ri: 'data-ri', slot: 'data-slot', ci: 'data-ci', field: 'data-field', dir: 'data-dir', type: 'data-type', tier: 'data-tier', behavior: 'data-add-behavior' };
  let node = el;
  let guard = 0;
  while (node && guard++ < 40) {
    if (node.getAttribute) {
      Object.keys(keys).forEach(function (k) {
        if (out[k] === undefined) {
          const v = node.getAttribute(keys[k]);
          if (v !== null && v !== undefined) out[k] = v;
        }
      });
    }
    if (node === root) break;
    node = node.parentNode;
  }
  ['ri', 'ci', 'dir'].forEach(function (k) {
    if (out[k] !== undefined) out[k] = parseInt(out[k], 10);
  });
  return out;
}

function escFallback(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function interpolate(s, params) {
  if (!params) return s;
  return String(s).replace(/\{(\w+)\}/g, function (m, k) {
    return params[k] === undefined ? m : String(params[k]);
  });
}

// ---------------------------------------------------------------------------
// Rendering (pure string builders)
// ---------------------------------------------------------------------------

function makeView(ctx) {
  const esc = typeof ctx.esc === 'function' ? ctx.esc : escFallback;
  function lang() {
    try { return (ctx.lang && ctx.lang()) || 'en'; } catch (e) { return 'en'; }
  }
  function t(key, params) {
    let s = '';
    try { s = ctx.t ? ctx.t(key, params) : ''; } catch (e) { s = ''; }
    if (typeof s !== 'string' || s === '' || s === key) {
      const d = DICT[lang()] || DICT.en;
      s = d[key] || DICT.en[key] || (typeof s === 'string' && s) || key;
    }
    return interpolate(s, params);
  }
  function opt(value, label, selected) {
    return '<option value="' + esc(value) + '"' + (selected ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  function safeList(fn) {
    try { const r = fn && fn(); return Array.isArray(r) ? r : []; } catch (e) { return []; }
  }
  return { esc: esc, t: t, lang: lang, opt: opt, safeList: safeList, ctx: ctx };
}

function typeLabel(v, slot, type) {
  return v.t('ui.logic.' + slot + '.' + type);
}

function glyph(slot, type) {
  return (GLYPHS[slot] && GLYPHS[slot][type]) || '\u25CF';
}

function options(v, spec, cur) {
  const html = [];
  let seen = false;
  function push(value, label) {
    const on = String(cur == null ? '' : cur) === String(value);
    if (on) seen = true;
    html.push(v.opt(value, label, on));
  }
  if (spec.optional) push('', v.t('ui.logic.any'));
  if (spec.options === 'kinds') KINDS.forEach(function (k) { push(k, v.t('ui.logic.kind.' + k)); });
  else if (spec.options === 'colors') KEY_COLORS.forEach(function (k) { push(k, v.t('ui.logic.color.' + k)); });
  else if (spec.options === 'sfx') SFX_IDS.forEach(function (k) { push(k, v.t('ui.logic.sfx.' + k)); });
  else if (spec.options === 'buttons') BUTTONS.forEach(function (k) { push(k, v.t('ui.logic.button.' + k)); });
  else if (spec.options === 'ops') LOGIC_OPS.forEach(function (k) { push(k, v.t('ui.logic.op.' + k)); });
  else {
    if (spec.options === 'scenes+next') push('next', v.t('ui.logic.next'));
    v.safeList(v.ctx.sceneIds).forEach(function (s) {
      const id = s && typeof s === 'object' ? s.id : s;
      const name = s && typeof s === 'object' && s.name ? s.name : id;
      push(id, name);
    });
  }
  if (!seen && cur != null && cur !== '') html.push(v.opt(cur, cur, true));
  return html.join('');
}

function fieldHtml(v, spec, val, uid) {
  const esc = v.esc;
  const label = v.t('ui.logic.f.' + spec.name);
  const head = '<div class="lg-f lg-f-' + esc(spec.name) + '"><span class="lg-fl">' + esc(label) + '</span>';
  let body = '';
  if (spec.kind === 'num') {
    if (spec.valOrVar && val && typeof val === 'object') {
      const names = v.safeList(v.ctx.vars);
      const dl = 'lg-vars-' + uid;
      body = '<span class="lg-vr"><span class="lg-dollar">$</span><input type="text" class="lg-in lg-in-var" data-field="' + esc(spec.name) + '" value="' + esc(val.var) + '" maxlength="24" autocapitalize="off" autocomplete="off" aria-label="' + esc(label) + '"' + (names.length ? ' list="' + dl + '"' : '') + '>' +
        (names.length ? '<datalist id="' + dl + '">' + names.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>' : '') +
        '<button type="button" class="lg-btn lg-mini" data-act="togglevar" data-field="' + esc(spec.name) + '" aria-label="' + esc(v.t('ui.logic.var.toggle')) + '" aria-pressed="true">$</button></span>';
    } else {
      const shown = val == null ? '' : val;
      body = '<span class="lg-st">' +
        '<button type="button" class="lg-btn lg-mini" data-act="step" data-dir="-1" data-field="' + esc(spec.name) + '" aria-label="' + esc(v.t('ui.logic.step.dec')) + '">\u2212</button>' +
        '<input type="number" class="lg-in lg-in-num" data-field="' + esc(spec.name) + '" inputmode="decimal" step="' + esc(spec.step || 1) + '" min="' + esc(spec.min) + '" max="' + esc(spec.max) + '" value="' + esc(shown) + '"' + (spec.optional ? ' placeholder="' + esc(spec.def) + '"' : '') + ' aria-label="' + esc(label) + '">' +
        '<button type="button" class="lg-btn lg-mini" data-act="step" data-dir="1" data-field="' + esc(spec.name) + '" aria-label="' + esc(v.t('ui.logic.step.inc')) + '">+</button>' +
        (spec.valOrVar ? '<button type="button" class="lg-btn lg-mini lg-var-on" data-act="togglevar" data-field="' + esc(spec.name) + '" aria-label="' + esc(v.t('ui.logic.var.toggle')) + '" aria-pressed="false">$</button>' : '') +
        '</span>';
    }
  } else if (spec.kind === 'sel') {
    body = '<select class="lg-in lg-in-sel" data-field="' + esc(spec.name) + '" aria-label="' + esc(label) + '">' + options(v, spec, val) + '</select>';
  } else {
    const names = spec.kind === 'name' ? v.safeList(v.ctx.vars) : [];
    const dl = 'lg-vars-' + uid + '-' + spec.name;
    body = '<input type="text" class="lg-in lg-in-text" data-field="' + esc(spec.name) + '" value="' + esc(val == null ? '' : val) + '" maxlength="' + esc(spec.maxLen || 200) + '" autocapitalize="off" autocomplete="off" aria-label="' + esc(label) + '"' +
      (names.length && (spec.name === 'name' || spec.name === 'var') ? ' list="' + dl + '"' : '') + '>' +
      (names.length && (spec.name === 'name' || spec.name === 'var') ? '<datalist id="' + dl + '">' + names.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist>' : '');
  }
  return head + body + '</div>';
}

function argsHtml(v, slot, item, uid) {
  const specs = specFor(slot, item.type);
  if (!specs.length) return '';
  const args = item.args || {};
  return '<div class="lg-args">' + specs.map(function (s) { return fieldHtml(v, s, args[s.name], uid); }).join('') + '</div>';
}

function pickButton(v, slot, type) {
  const label = typeLabel(v, slot, type);
  return '<button type="button" class="lg-btn lg-pick" data-act="open-pick" aria-label="' + v.esc(label) + '">' +
    '<span class="lg-gl" aria-hidden="true">' + glyph(slot, type) + '</span><span class="lg-pl">' + v.esc(label) + '</span><span class="lg-caret" aria-hidden="true">\u25BE</span></button>';
}

function iconBtn(v, act, labelKey, glyphChar, disabled, extra) {
  const label = v.t(labelKey);
  return '<button type="button" class="lg-btn lg-ib" data-act="' + act + '"' + (extra || '') + (disabled ? ' disabled' : '') + ' aria-label="' + v.esc(label) + '" title="' + v.esc(label) + '">' + glyphChar + '</button>';
}

export function renderCard(v, rule, ri, total, targetKind, sceneCount) {
  const uid = ri;
  const conds = Array.isArray(rule.if) ? rule.if : [];
  const acts = Array.isArray(rule.do) ? rule.do : [];
  const when = rule.when || { type: 'start', args: {} };
  const canDup = canAddRule(new Array(total), targetKind, sceneCount);
  let h = '<div class="lg-card" data-ri="' + ri + '">';
  h += '<div class="lg-card-h"><span class="lg-num">' + v.esc(v.t('ui.logic.cards.rule', { n: ri + 1 })) + '</span><span class="lg-tools">' +
    iconBtn(v, 'rule-up', 'ui.logic.cards.up', '\u2191', ri === 0) +
    iconBtn(v, 'rule-down', 'ui.logic.cards.down', '\u2193', ri === total - 1) +
    iconBtn(v, 'rule-dup', 'ui.logic.cards.dup', '\u29C9', !canDup) +
    iconBtn(v, 'rule-del', 'ui.logic.cards.del', '\u2715', false) +
    '</span></div>';
  // WHEN
  h += '<div class="lg-slot lg-s-when" data-slot="when"><div class="lg-line"><span class="lg-tag lg-tag-when">' + v.esc(v.t('ui.logic.slot.when')) + '</span>' + pickButton(v, 'when', when.type) + '</div>' + argsHtml(v, 'when', when, uid + 'w') + '</div>';
  // IF
  h += '<div class="lg-slot lg-s-if" data-slot="if">';
  conds.forEach(function (c, ci) {
    h += '<div class="lg-row" data-slot="if" data-ci="' + ci + '"><div class="lg-line"><span class="lg-tag lg-tag-if">' + v.esc(v.t(ci === 0 ? 'ui.logic.slot.if' : 'ui.logic.slot.and')) + '</span>' +
      '<button type="button" class="lg-btn lg-not' + (c.not ? ' lg-on' : '') + '" data-act="not" aria-pressed="' + (c.not ? 'true' : 'false') + '">' + v.esc(v.t('ui.logic.cards.not')) + '</button>' +
      pickButton(v, 'if', c.type) + iconBtn(v, 'row-del', 'ui.logic.cards.removeRow', '\u2715', false) + '</div>' + argsHtml(v, 'if', c, uid + 'i' + ci) + '</div>';
  });
  if (conds.length < LIMITS.condsPerRule) {
    h += '<button type="button" class="lg-btn lg-add" data-act="open-pick" data-slot="if" data-ci="-1">+ ' + v.esc(v.t('ui.logic.slot.if')) + ' \u00B7 ' + v.esc(v.t('ui.logic.cards.addIf')) + '</button>';
  } else {
    h += '<div class="lg-note">' + v.esc(v.t('ui.logic.limit.if', { max: LIMITS.condsPerRule })) + '</div>';
  }
  h += '</div>';
  // DO
  h += '<div class="lg-slot lg-s-do" data-slot="do">';
  acts.forEach(function (a, ci) {
    h += '<div class="lg-row" data-slot="do" data-ci="' + ci + '"><div class="lg-line"><span class="lg-tag lg-tag-do">' + v.esc(v.t('ui.logic.slot.do')) + '</span>' +
      pickButton(v, 'do', a.type) + iconBtn(v, 'row-del', 'ui.logic.cards.removeRow', '\u2715', acts.length <= 1) + '</div>' + argsHtml(v, 'do', a, uid + 'd' + ci) + '</div>';
  });
  if (acts.length < LIMITS.actionsPerRule) {
    h += '<button type="button" class="lg-btn lg-add" data-act="open-pick" data-slot="do" data-ci="-1">+ ' + v.esc(v.t('ui.logic.slot.do')) + ' \u00B7 ' + v.esc(v.t('ui.logic.cards.addDo')) + '</button>';
  } else {
    h += '<div class="lg-note">' + v.esc(v.t('ui.logic.limit.do', { max: LIMITS.actionsPerRule })) + '</div>';
  }
  h += '</div>';
  h += '<div class="lg-card-f"><button type="button" class="lg-btn lg-once' + (rule.once ? ' lg-on' : '') + '" data-act="once" aria-pressed="' + (rule.once ? 'true' : 'false') + '">' + v.esc(v.t('ui.logic.cards.once')) + '</button></div>';
  h += '</div>';
  return h;
}

export function renderCards(v, rules, targetKind, sceneCount) {
  const cap = ruleCap(targetKind);
  const can = canAddRule(rules, targetKind, sceneCount);
  let h = '';
  if (!rules.length) h += '<div class="lg-empty">' + v.esc(v.t('ui.logic.cards.empty')) + '</div>';
  rules.forEach(function (r, i) { h += renderCard(v, r, i, rules.length, targetKind, sceneCount); });
  h += '<div class="lg-addbar"><button type="button" class="lg-btn lg-primary" data-act="rule-add"' + (can ? '' : ' disabled') + '>+ ' + v.esc(v.t('ui.logic.cards.add')) + '</button>' +
    '<span class="lg-count">' + v.esc(v.t('ui.logic.cards.count', { n: rules.length, max: cap })) + '</span></div>';
  if (!can) h += '<div class="lg-note">' + v.esc(v.t('ui.logic.limit.rules', { max: cap })) + '</div>';
  return h;
}

export function renderSheet(v, sheet) {
  const list = orderedTypes(sheet.slot);
  const pg = paginate(list, sheet.page, PICK_PAGE);
  let h = '<div class="lg-sheet-bg" data-act="close-pick"></div><div class="lg-sheet" role="dialog" aria-label="' + v.esc(v.t('ui.logic.pick.' + sheet.slot)) + '">';
  h += '<div class="lg-sheet-h"><span>' + v.esc(v.t('ui.logic.pick.' + sheet.slot)) + '</span>' +
    (pg.hasMore ? '<span class="lg-pg">' + v.esc(v.t('ui.logic.pick.page', { a: pg.page + 1, b: pg.pages })) + '</span>' : '') + '</div>';
  pg.items.forEach(function (type) {
    h += '<button type="button" class="lg-btn lg-opt' + (type === sheet.current ? ' lg-on' : '') + '" data-act="pick" data-type="' + v.esc(type) + '">' +
      '<span class="lg-gl" aria-hidden="true">' + glyph(sheet.slot, type) + '</span><span class="lg-pl">' + v.esc(typeLabel(v, sheet.slot, type)) + '</span></button>';
  });
  h += '<div class="lg-sheet-f">' + (pg.hasMore ? '<button type="button" class="lg-btn lg-more" data-act="pick-more">' + v.esc(v.t('ui.logic.pick.more')) + ' \u203A</button>' : '') +
    '<button type="button" class="lg-btn" data-act="close-pick">' + v.esc(v.t('ui.logic.pick.close')) + '</button></div></div>';
  return h;
}

function chipHtml(v, b, on, enabled) {
  let icon = '';
  if (typeof b.icon === 'string' && b.icon.charAt(0) === '<') icon = b.icon;
  else if (b.icon && v.ctx && typeof v.ctx.icon === 'function') {
    const svg = String(v.ctx.icon(b.icon) || '');
    icon = svg.charAt(0) === '<' ? svg : v.esc(b.icon);
  } else icon = v.esc(b.icon || '');
  return '<button type="button" class="lg-btn lg-chip' + (on ? ' lg-on' : '') + (enabled ? '' : ' lg-dim') + '" data-add-behavior="' + v.esc(b.id) + '" data-act="chip" draggable="true" aria-pressed="' + (on ? 'true' : 'false') + '"' + (enabled ? '' : ' aria-disabled="true"') + (b.hint ? ' title="' + v.esc(b.hint) + '"' : '') + '>' +
    '<span class="lg-chip-i" aria-hidden="true">' + icon + '</span><span class="lg-chip-n">' + v.esc(b.name || b.id) + '</span></button>';
}

export function renderChips(v, list, hasFn, enabled) {
  const parts = splitChips(list, POPULAR_CHIPS, TOP_CHIPS);
  let h = '<div class="lg-hint">' + v.esc(v.t(enabled ? 'ui.logic.chips.hint' : 'ui.logic.chips.pickObject')) + '</div>';
  h += '<div class="lg-chips">' + parts.top.map(function (b) { return chipHtml(v, b, hasFn(b.id), enabled); }).join('') + '</div>';
  if (parts.rest.length) {
    h += '<details class="lg-more"><summary class="lg-btn">' + v.esc(v.t('ui.logic.chips.more', { n: parts.rest.length })) + '</summary><div class="lg-chips">' +
      parts.rest.map(function (b) { return chipHtml(v, b, hasFn(b.id), enabled); }).join('') + '</div></details>';
  }
  return h;
}

export function renderErrors(v, errors) {
  if (!errors || !errors.length) return '';
  const shown = errors.slice(0, 5);
  let h = '<div class="lg-err-t">' + v.esc(v.t('ui.logic.script.errors')) + '</div><ul class="lg-errs-l">';
  shown.forEach(function (e) {
    const key = e && e.key ? String(e.key) : '';
    let msg = key ? v.t(key, e.params) : '';
    if (!msg || msg === key) msg = v.t('ui.logic.script.badLine');
    h += '<li><b>' + v.esc(v.t('ui.logic.script.line', { n: e && e.line != null ? e.line : '?' })) + '</b> ' + v.esc(msg) + '</li>';
  });
  h += '</ul>';
  if (errors.length > shown.length) h += '<div class="lg-note">' + v.esc(v.t('ui.logic.script.moreErrors', { n: errors.length - shown.length })) + '</div>';
  return h;
}

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

export function mountLogicEditor(container, ctx) {
  const v = makeView(ctx);
  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const S = {
    tier: 'chips',
    rules: [],
    sig: '[]',
    targetKey: '',
    targetKind: '',
    targetName: '',
    boundTarget: null,
    built: { cards: false, script: false },
    sheet: null,
    scriptText: '',
    scriptDirty: false,
    errors: [],
    status: '',
    busy: false,
    destroyed: false,
    timer: 0,
  };
  let idCounter = 0;
  function newId() {
    try {
      const id = ctx.uid && ctx.uid();
      if (id) return id;
    } catch (e) { /* fall through */ }
    idCounter += 1;
    return 'r' + Date.now().toString(36) + idCounter;
  }
  function env() {
    const ids = v.safeList(v.ctx.sceneIds).map(function (s) { return s && typeof s === 'object' ? s.id : s; });
    return { sceneIds: ids, vars: v.safeList(v.ctx.vars) };
  }
  function sceneCount() {
    try {
      const n = ctx.sceneRuleCount && ctx.sceneRuleCount();
      return typeof n === 'number' ? n : undefined;
    } catch (e) { return undefined; }
  }
  function scriptAvailable() {
    return typeof ctx.parseSoulScript === 'function' && typeof ctx.printSoulScript === 'function';
  }
  function behaviorsApi() {
    return ctx.behaviors || { list: function () { return []; }, has: function () { return false; }, add: function () {}, remove: function () {} };
  }

  const root = doc.createElement('div');
  root.className = 'lg-root';
  const tabs = doc.createElement('div');
  tabs.className = 'lg-tabs';
  tabs.setAttribute('role', 'tablist');
  const targetEl = doc.createElement('div');
  targetEl.className = 'lg-target';
  const panes = { chips: doc.createElement('div'), cards: doc.createElement('div'), script: doc.createElement('div') };
  const sheetEl = doc.createElement('div');
  sheetEl.className = 'lg-sheet-wrap';
  sheetEl.hidden = true;
  LOGIC_TIERS.forEach(function (id) {
    panes[id].className = 'lg-pane lg-pane-' + id;
    panes[id].setAttribute('data-pane', id);
    panes[id].hidden = id !== 'chips';
  });
  root.appendChild(tabs);
  root.appendChild(targetEl);
  LOGIC_TIERS.forEach(function (id) { root.appendChild(panes[id]); });
  root.appendChild(sheetEl);
  container.appendChild(root);

  function target() {
    try { return ctx.getTarget ? ctx.getTarget() : null; } catch (e) { return null; }
  }

  function snapshotTargetMeta(tg) {
    if (!tg || typeof tg !== 'object') return null;
    const kind = tg.kind === 'object' ? 'object' : 'scene';
    return {
      projectId: tg.projectId !== undefined ? String(tg.projectId) : '',
      sceneId: tg.sceneId !== undefined ? String(tg.sceneId) : (kind === 'scene' && tg.id !== undefined ? String(tg.id) : ''),
      objectId: kind === 'object' ? (tg.objectId !== undefined ? String(tg.objectId) : String(tg.id || '')) : null,
      kind: kind,
      id: tg.id !== undefined ? String(tg.id) : '',
    };
  }

  const mountTarget = snapshotTargetMeta(target());

  function renderTabs() {
    tabs.innerHTML = LOGIC_TIERS.map(function (id) {
      const on = id === S.tier;
      return '<button type="button" class="lg-btn lg-tab' + (on ? ' lg-on' : '') + '" role="tab" data-act="tier" data-tier="' + id + '" aria-selected="' + (on ? 'true' : 'false') + '">' + v.esc(v.t('ui.logic.tier.' + id)) + '</button>';
    }).join('');
  }

  function renderTarget() {
    let text = v.t('ui.logic.target.none');
    if (S.targetKind === 'object') text = v.t('ui.logic.target.object', { name: S.targetName || '' });
    else if (S.targetKind === 'scene') text = v.t('ui.logic.target.scene');
    targetEl.innerHTML = '<span class="lg-target-t">' + v.esc(text) + '</span>';
  }

  function renderChipsPane() {
    const api = behaviorsApi();
    const list = v.safeList(api.list);
    const enabled = S.targetKind === 'object';
    panes.chips.innerHTML = renderChips(v, list, function (id) {
      try { return !!api.has(id); } catch (e) { return false; }
    }, enabled);
  }

  function renderCardsPane() {
    if (!S.built.cards) return;
    if (!S.targetKind) {
      panes.cards.innerHTML = '<div class="lg-empty">' + v.esc(v.t('ui.logic.cards.noTarget')) + '</div>';
      return;
    }
    panes.cards.innerHTML = renderCards(v, S.rules, S.targetKind, sceneCount());
  }

  function renderSheetEl() {
    if (!S.sheet) {
      sheetEl.hidden = true;
      sheetEl.innerHTML = '';
      return;
    }
    sheetEl.innerHTML = renderSheet(v, S.sheet);
    sheetEl.hidden = false;
  }

  function renderScriptPane() {
    if (!S.built.script) return;
    if (!scriptAvailable()) {
      panes.script.innerHTML = '<div class="lg-note lg-unavail">' + v.esc(v.t('ui.logic.script.unavailable')) + '</div>';
      return;
    }
    panes.script.innerHTML = '<div class="lg-hint">' + v.esc(v.t('ui.logic.script.label')) + '</div>' +
      '<textarea class="lg-script" data-act="script" rows="10" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" maxlength="' + LIMITS.soulScriptBytes + '" placeholder="' + v.esc(v.t('ui.logic.script.placeholder')) + '" aria-label="' + v.esc(v.t('ui.logic.script.label')) + '">' + v.esc(S.scriptText) + '</textarea>' +
      '<div class="lg-status" data-role="status">' + v.esc(S.status) + '</div>' +
      '<div class="lg-errs" data-role="errs">' + renderErrors(v, S.errors) + '</div>';
  }

  function updateScriptFeedback() {
    const st = panes.script.querySelector ? panes.script.querySelector('[data-role="status"]') : null;
    const er = panes.script.querySelector ? panes.script.querySelector('[data-role="errs"]') : null;
    if (st) st.textContent = S.status;
    if (er) er.innerHTML = renderErrors(v, S.errors);
  }

  function printScript() {
    if (!scriptAvailable()) return;
    let text = '';
    try { text = ctx.printSoulScript(cloneRules(S.rules), { lang: v.lang() }) || ''; } catch (e) { text = ''; }
    S.scriptText = String(text);
    S.scriptDirty = false;
    S.errors = [];
    S.status = '';
    renderScriptPane();
  }

  function commit(next) {
    S.rules = next;
    S.sig = JSON.stringify(next);
    S.busy = true;
    const targetRef = S.boundTarget || mountTarget;
    try { ctx.setRules(cloneRules(next), targetRef ? Object.assign({}, targetRef) : null); } catch (e) { /* host failure must not break the editor */ }
    S.busy = false;
  }

  function flushPending() {
    if (S.destroyed) return false;
    if (S.timer) {
      clearTimeout(S.timer);
      S.timer = 0;
      applyScript();
      return true;
    }
    return false;
  }

  function flushScript() {
    flushPending();
  }

  function applyScript() {
    S.timer = 0;
    if (!scriptAvailable() || S.destroyed) return;
    let res = null;
    try { res = ctx.parseSoulScript(S.scriptText); } catch (e) { res = null; }
    if (!res || typeof res !== 'object') {
      S.errors = [{ line: 1, key: '' }];
      S.status = '';
    } else if (res.ok) {
      const rules = Array.isArray(res.rules) ? res.rules : [];
      if (rules.length > ruleCap(S.targetKind || 'scene')) {
        S.errors = [{ line: 1, key: 'ui.logic.limit.rules', params: { max: ruleCap(S.targetKind || 'scene') } }];
        S.status = '';
      } else if (!S.targetKind) {
        S.errors = [];
        S.status = v.t('ui.logic.cards.noTarget');
      } else {
        S.errors = [];
        commit(cloneRules(rules));
        S.scriptDirty = false;
        S.status = v.t('ui.logic.script.ok', { n: rules.length });
        if (S.built.cards) renderCardsPane();
      }
    } else {
      S.errors = Array.isArray(res.errors) && res.errors.length ? res.errors : [{ line: 1, key: '' }];
      S.status = '';
    }
    updateScriptFeedback();
  }

  function setTier(id) {
    if (LOGIC_TIERS.indexOf(id) < 0 || id === S.tier) return;
    if (S.tier === 'script' && id !== 'script') flushScript();
    S.tier = id;
    if (id === 'cards' && !S.built.cards) {
      S.built.cards = true;
      renderCardsPane();
    }
    if (id === 'script' && !S.built.script) {
      S.built.script = true;
      renderScriptPane();
    }
    if (id === 'script' && !S.scriptDirty) printScript();
    LOGIC_TIERS.forEach(function (t) { panes[t].hidden = t !== id; });
    renderTabs();
  }

  function applyResult(res) {
    if (!res || !res.ok) {
      renderCardsPane();
      return false;
    }
    commit(res.rules);
    renderCardsPane();
    return true;
  }

  function openPick(info) {
    const rule = S.rules[info.ri];
    if (!rule) return;
    const slot = info.slot;
    if (slot !== 'when' && slot !== 'if' && slot !== 'do') return;
    const ci = slot === 'when' ? 0 : (isNaN(info.ci) ? -1 : info.ci);
    const item = itemAt(rule, slot, ci);
    const current = item ? item.type : '';
    const list = orderedTypes(slot);
    S.sheet = { slot: slot, ri: info.ri, ci: ci, current: current, page: pageOf(list, current, PICK_PAGE) };
    renderSheetEl();
  }

  function act(info) {
    if (S.destroyed || !info) return;
    const rules = S.rules;
    switch (info.act) {
      case 'tier':
        setTier(info.tier);
        break;
      case 'chip': {
        if (S.targetKind !== 'object' || !info.behavior) break;
        const api = behaviorsApi();
        try {
          if (api.has(info.behavior)) api.remove(info.behavior);
          else api.add(info.behavior);
        } catch (e) { /* ignore */ }
        renderChipsPane();
        break;
      }
      case 'rule-add': {
        const res = addRule(rules, makeRule(newId(), v.t('ui.logic.defaultSay')), S.targetKind, sceneCount());
        applyResult(res);
        break;
      }
      case 'rule-dup':
        applyResult(duplicateRule(rules, info.ri, newId(), S.targetKind, sceneCount()));
        break;
      case 'rule-del':
        S.sheet = null;
        renderSheetEl();
        applyResult(deleteRule(rules, info.ri));
        break;
      case 'rule-up':
        applyResult(moveRule(rules, info.ri, -1));
        break;
      case 'rule-down':
        applyResult(moveRule(rules, info.ri, 1));
        break;
      case 'once':
        applyResult(toggleOnce(rules, info.ri));
        break;
      case 'not':
        applyResult(toggleNot(rules, info.ri, info.ci));
        break;
      case 'row-del':
        applyResult(removeItem(rules, info.ri, info.slot, info.ci));
        break;
      case 'open-pick':
        openPick(info);
        break;
      case 'pick-more':
        if (S.sheet) {
          S.sheet.page += 1;
          renderSheetEl();
        }
        break;
      case 'close-pick':
        S.sheet = null;
        renderSheetEl();
        break;
      case 'pick': {
        const sh = S.sheet;
        S.sheet = null;
        renderSheetEl();
        if (sh) applyResult(setItemType(rules, sh.ri, sh.slot, sh.ci, info.type, env()));
        break;
      }
      case 'step':
        applyResult(stepArg(rules, info.ri, info.slot || 'when', isNaN(info.ci) ? 0 : info.ci, info.field, info.dir, env()));
        break;
      case 'togglevar':
        applyResult(toggleVarArg(rules, info.ri, info.slot || 'when', isNaN(info.ci) ? 0 : info.ci, info.field, env()));
        break;
      default:
        break;
    }
  }

  function onClick(ev) {
    const info = readAction(ev && ev.target, root);
    if (info.act) act(info);
  }

  function onChange(ev) {
    const el = ev && ev.target;
    const info = readAction(el, root);
    if (!info.field || isNaN(info.ri) || S.destroyed) return;
    const slot = info.slot || 'when';
    const res = setArg(S.rules, info.ri, slot, isNaN(info.ci) ? 0 : info.ci, info.field, el.value, env());
    if (res.ok) {
      commit(res.rules);
      // keep the typed widget in sync with the clamped value without rebuilding (preserves focus/taps)
      if (el.tagName === 'INPUT' && el.type === 'number') el.value = res.value === undefined ? '' : String(res.value);
      else if (el.tagName === 'INPUT' && res.value && typeof res.value === 'object') el.value = res.value.var;
      else if (el.tagName === 'INPUT' && res.value !== undefined && typeof res.value === 'string') el.value = res.value;
    }
  }

  function onInput(ev) {
    const el = ev && ev.target;
    if (!el || !el.getAttribute || el.getAttribute('data-act') !== 'script') return;
    S.scriptText = String(el.value || '');
    S.scriptDirty = true;
    S.status = '';
    if (S.timer) clearTimeout(S.timer);
    S.timer = setTimeout(applyScript, 400);
  }

  function onDragStart(ev) {
    const info = readAction(ev && ev.target, root);
    if (info.act !== 'chip' || !info.behavior || !ev.dataTransfer) return;
    try {
      ev.dataTransfer.effectAllowed = 'copy';
      ev.dataTransfer.setData('text/plain', info.behavior);
      ev.dataTransfer.setData('application/x-soulcode-behavior', info.behavior);
      ev.dataTransfer.setData('application/soulcode', JSON.stringify({ type: 'behavior', id: info.behavior }));
    } catch (e) { /* some webviews restrict custom types */ }
  }

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('dragstart', onDragStart);

  function pullTarget() {
    const tg = target();
    const meta = snapshotTargetMeta(tg);
    const key = meta ? (meta.projectId + ':' + meta.sceneId + ':' + meta.kind + ':' + meta.id) : '';
    if (S.targetKey && key !== S.targetKey) {
      flushPending();
    }
    const freshTg = (S.targetKey && key !== S.targetKey) ? target() : tg;
    const freshMeta = snapshotTargetMeta(freshTg);
    const freshKey = freshMeta ? (freshMeta.projectId + ':' + freshMeta.sceneId + ':' + freshMeta.kind + ':' + freshMeta.id) : '';
    const rules = freshTg && Array.isArray(freshTg.rules) ? cloneRules(freshTg.rules) : [];
    const sig = JSON.stringify(rules);
    const changed = freshKey !== S.targetKey || sig !== S.sig;
    const targetSwitched = freshKey !== S.targetKey;
    S.targetKey = freshKey;
    S.targetKind = freshTg ? (freshTg.kind === 'object' ? 'object' : 'scene') : '';
    S.targetName = freshTg && freshTg.name ? String(freshTg.name) : '';
    S.boundTarget = freshMeta;
    S.rules = rules;
    S.sig = sig;
    return { changed: changed, switched: targetSwitched };
  }

  function renderAll(force) {
    const r = pullTarget();
    renderTabs();
    renderTarget();
    renderChipsPane();
    if (force || r.changed) {
      if (r.switched || force) {
        S.sheet = null;
        renderSheetEl();
      }
      renderCardsPane();
      if (S.built.script) {
        if (force) renderScriptPane();
        if (S.tier === 'script' && (r.switched || (force && !S.scriptDirty))) printScript();
      }
    }
  }

  function refresh() {
    if (S.destroyed || S.busy) return;
    try { renderAll(false); } catch (e) { /* never throw into the host */ }
  }

  let unsub = null;
  if (typeof ctx.onLang === 'function') {
    try {
      unsub = ctx.onLang(function () {
        if (!S.destroyed) {
          try { renderAll(true); } catch (e) { /* ignore */ }
        }
      });
    } catch (e) { unsub = null; }
  }

  function destroy() {
    if (S.destroyed) return;
    flushScript();
    S.destroyed = true;
    if (S.timer) clearTimeout(S.timer);
    if (typeof unsub === 'function') {
      try { unsub(); } catch (e) { /* ignore */ }
    }
    root.removeEventListener('click', onClick);
    root.removeEventListener('change', onChange);
    root.removeEventListener('input', onInput);
    root.removeEventListener('dragstart', onDragStart);
    if (root.parentNode) root.parentNode.removeChild(root);
    else if (container.removeChild) container.removeChild(root);
  }

  renderAll(true);

  return { refresh: refresh, flushPending: flushPending, destroy: destroy, root: root, _act: act, _state: S };
}

// ---------------------------------------------------------------------------
// CSS (append to style.css). Chrome 61 clean: rgba() only, no flex gap, no inset/min()/max().
// ---------------------------------------------------------------------------

export const logicEditorCss = [
  '.lg-root{color:#e4eef4;font-size:13px;line-height:1.35;padding:4px 2px 12px;position:relative;box-sizing:border-box}',
  '.lg-root *{box-sizing:border-box}',
  '.lg-pane[hidden],.lg-sheet-wrap[hidden]{display:none}',
  '.lg-btn{min-height:44px;min-width:44px;padding:6px 12px;border:1px solid #2f4252;border-radius:12px;background:#1b2833;color:#d8ecf6;font:inherit;font-weight:600;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:rgba(0,0,0,0)}',
  '.lg-btn:hover{background:#233544;border-color:#4b7186}',
  '.lg-btn:focus{outline:2px solid var(--cyan,#61dff3);outline-offset:1px}',
  '.lg-btn[disabled],.lg-dim{opacity:.42}',
  '.lg-btn.lg-on{background:#1f3d4c;border-color:var(--cyan,#61dff3);color:#bff5ff;box-shadow:0 0 0 1px rgba(97,223,243,.22)}',
  '.lg-tabs{display:flex;margin:0 0 8px;padding:3px;border-radius:14px;background:#10171f;border:1px solid #273542}',
  '.lg-tab{flex:1 1 0;border:0;border-radius:11px;background:transparent;color:#8fa6b8;margin:0 2px;padding:6px 4px;min-height:38px}',
  '.lg-tab.lg-on{background:#243846;color:var(--cyan,#61dff3);box-shadow:0 1px 3px rgba(0,0,0,.35)}',
  '.lg-target{margin:0 0 6px;font-weight:700;font-size:12px;color:#9fc1d4}',
  '.lg-hint,.lg-note,.lg-empty,.lg-status{margin:6px 0;font-size:12px;color:#8aa2b4}',
  '.lg-empty{padding:18px 8px;text-align:center}',
  '.lg-chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-gap:7px;margin:8px 0}',
  '.lg-chip{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:66px;padding:6px 3px;border-radius:14px;text-align:center}',
  '.lg-chip-i{font-size:20px;line-height:1.1;height:24px;display:flex;align-items:center;justify-content:center;color:#7bd7e8}',
  '.lg-chip.lg-on .lg-chip-i{color:var(--cyan,#61dff3)}',
  '.lg-chip-i svg{width:22px;height:22px}',
  '.lg-chip-n{font-size:11px;line-height:1.2;margin-top:4px;word-break:break-word}',
  '.lg-more{margin:8px 0}',
  '.lg-more>summary{display:flex;align-items:center;justify-content:center;list-style:none}',
  '.lg-more>summary::-webkit-details-marker{display:none}',
  '.lg-card{margin:0 0 12px;padding:10px;border:1px solid #2e4150;border-radius:16px;background:#17222c;box-shadow:0 4px 14px rgba(0,0,0,.25)}',
  '.lg-card-h{display:flex;align-items:center;justify-content:space-between;margin:0 0 6px}',
  '.lg-num{font-weight:750;color:#c8e3f0}',
  '.lg-tools{display:flex}',
  '.lg-ib{padding:0;margin-left:4px;font-size:16px;min-width:38px;min-height:38px}',
  '.lg-slot{margin:6px 0;padding:8px;border-radius:12px;border:1px solid rgba(130,175,200,.14)}',
  '.lg-s-when{background:rgba(52,110,168,.2)}',
  '.lg-s-if{background:rgba(168,128,44,.18)}',
  '.lg-s-do{background:rgba(44,142,102,.2)}',
  '.lg-row{margin:0 0 6px}',
  '.lg-line{display:flex;align-items:center}',
  '.lg-tag{flex:0 0 auto;min-width:46px;margin-right:6px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#9dc4d8}',
  '.lg-pick{flex:1 1 auto;display:flex;align-items:center;justify-content:flex-start;text-align:left;margin-right:6px}',
  '.lg-gl{flex:0 0 auto;width:24px;font-size:16px;text-align:center}',
  '.lg-pl{flex:1 1 auto;margin-left:4px}',
  '.lg-caret{flex:0 0 auto;opacity:.6}',
  '.lg-not{flex:0 0 auto;margin-right:6px;font-size:12px;padding:6px 8px}',
  '.lg-args{display:flex;flex-wrap:wrap;margin:4px 0 0}',
  '.lg-f{margin:4px 8px 4px 0;min-width:96px}',
  '.lg-fl{display:block;font-size:11px;font-weight:700;color:#8ba6b8;margin:0 0 2px}',
  '.lg-st,.lg-vr{display:flex;align-items:center}',
  '.lg-mini{padding:0;font-size:16px;min-width:38px;min-height:38px}',
  '.lg-in{min-height:44px;padding:6px 8px;border:1px solid #354c5e;border-radius:10px;background:#101b24;color:#d9edf8;font:inherit}',
  '.lg-in-num{width:64px;text-align:center;margin:0 4px}',
  '.lg-in-text{width:150px}',
  '.lg-in-var{width:96px;margin:0 4px}',
  '.lg-f-text{flex:1 1 100%}',
  '.lg-f-text .lg-in-text{width:100%}',
  '.lg-dollar{font-weight:800;color:var(--cyan,#61dff3)}',
  '.lg-add{display:block;width:100%;margin:2px 0 0;border-style:dashed;background:rgba(24,40,52,.6);color:#98dae9}',
  '.lg-card-f{margin:6px 0 0}',
  '.lg-once{font-size:12px}',
  '.lg-addbar{display:flex;align-items:center;justify-content:space-between;margin:8px 0}',
  '.lg-primary{background:var(--cyan,#61dff3);border-color:var(--cyan,#61dff3);color:#0e303b}',
  '.lg-primary:hover{background:#8eeaff;color:#0e303b}',
  '.lg-count{font-size:12px;color:#88a2b4}',
  '.lg-script{display:block;width:100%;min-height:190px;padding:10px;border:1px solid #354c5e;border-radius:12px;background:#0f1821;color:#dff2fc;font-family:Menlo,Consolas,"Courier New",monospace;font-size:13px;line-height:1.5;resize:vertical;white-space:pre;overflow:auto;tab-size:2}',
  '.lg-err-t{margin:8px 0 4px;font-weight:750;color:#ff9ea8}',
  '.lg-errs-l{margin:0;padding:0 0 0 18px;font-size:12px;color:#ff9ea8}',
  '.lg-sheet-wrap{position:fixed;top:0;left:0;right:0;bottom:0;z-index:80}',
  '.lg-sheet-bg{position:absolute;top:0;left:0;right:0;bottom:0;background:rgba(4,10,16,.62)}',
  '.lg-sheet{position:absolute;left:0;right:0;bottom:0;padding:14px 14px calc(14px + var(--safe-b,0px));border-radius:20px 20px 0 0;border-top:1px solid #395365;background:#16212b;color:#e4eef4;box-shadow:0 -12px 40px rgba(0,0,0,.55)}',
  '.lg-sheet-h{display:flex;justify-content:space-between;align-items:center;margin:0 0 10px;font-weight:750;color:#d6edf8}',
  '.lg-pg{font-size:12px;color:#8aa3b4}',
  '.lg-opt{display:flex;align-items:center;width:100%;margin:0 0 6px;justify-content:flex-start;text-align:left}',
  '.lg-sheet-f{display:flex;justify-content:space-between;margin:6px 0 0}',
  '.lg-sheet-f .lg-btn{flex:1 1 0;margin:0 4px}',
].join('\n');
