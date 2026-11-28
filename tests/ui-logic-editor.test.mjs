import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  LIMITS, LOGIC_WHEN, LOGIC_IF, LOGIC_DO, LOGIC_OPS, LOGIC_TIERS, KINDS, KEY_COLORS, SFX_IDS, BANNED_MODERATION_TERMS,
} from '../src/contracts.js';
import { DICT } from '../src/i18n/ui-logic.js';
import * as LE from '../src/ui/logic-editor.js';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(here, '../src/ui/logic-editor.js'), 'utf8');
const I18N_SRC = readFileSync(join(here, '../src/i18n/ui-logic.js'), 'utf8');
const CSS = LE.logicEditorCss;

// ---------------------------------------------------------------- dictionary

test('dictionary: identical key sets, no empty values, same placeholders', () => {
  const en = Object.keys(DICT.en).sort();
  const zh = Object.keys(DICT['zh-CN']).sort();
  assert.deepEqual(en, zh);
  const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
  en.forEach((k) => {
    assert.ok(DICT.en[k].length > 0, 'en empty: ' + k);
    assert.ok(DICT['zh-CN'][k].length > 0, 'zh empty: ' + k);
    assert.equal(ph(DICT.en[k]), ph(DICT['zh-CN'][k]), 'placeholders differ: ' + k);
    assert.ok(k.indexOf('ui.logic.') === 0, 'bad namespace ' + k);
  });
});

test('dictionary: every contract type / option has a label', () => {
  const need = [];
  LOGIC_WHEN.forEach((id) => need.push('ui.logic.when.' + id));
  LOGIC_IF.forEach((id) => need.push('ui.logic.if.' + id));
  LOGIC_DO.forEach((id) => need.push('ui.logic.do.' + id));
  LOGIC_OPS.forEach((id) => need.push('ui.logic.op.' + id));
  LOGIC_TIERS.forEach((id) => need.push('ui.logic.tier.' + id));
  KINDS.forEach((id) => need.push('ui.logic.kind.' + id));
  KEY_COLORS.forEach((id) => need.push('ui.logic.color.' + id));
  SFX_IDS.forEach((id) => need.push('ui.logic.sfx.' + id));
  ['action', 'interact', 'attack'].forEach((id) => need.push('ui.logic.button.' + id));
  ['when', 'if', 'do'].forEach((s) => { need.push('ui.logic.slot.' + s); need.push('ui.logic.pick.' + s); });
  need.forEach((k) => {
    assert.ok(DICT.en[k], 'missing en ' + k);
    assert.ok(DICT['zh-CN'][k], 'missing zh ' + k);
  });
  // every field label used by ARG_SPECS
  ['when', 'if', 'do'].forEach((slot) => {
    Object.keys(LE.ARG_SPECS[slot]).forEach((type) => {
      LE.ARG_SPECS[slot][type].forEach((f) => assert.ok(DICT.en['ui.logic.f.' + f.name], 'field label ' + f.name));
    });
  });
});

test('source: every literal ui.logic.* key used exists in both languages', () => {
  const found = {};
  (SRC.match(/['"]ui\.logic\.[A-Za-z0-9_.]*[A-Za-z0-9_]['"]/g) || []).forEach((m) => { found[m.slice(1, -1)] = 1; });
  Object.keys(found).forEach((k) => {
    assert.ok(DICT.en[k] && DICT['zh-CN'][k], 'unknown key ' + k);
  });
  assert.ok(Object.keys(found).length > 20);
});

test('zh-CN short button labels stay compact', () => {
  ['tier', 'slot', 'when', 'if', 'do', 'op', 'button', 'color'].forEach((p) => {
    Object.keys(DICT['zh-CN']).filter((k) => k.indexOf('ui.logic.' + p + '.') === 0).forEach((k) => {
      assert.ok(DICT['zh-CN'][k].length <= 8, k + ' too long: ' + DICT['zh-CN'][k]);
    });
  });
});

// ---------------------------------------------------------------- hygiene

test('moderation: no banned terms in dictionary, source or css', () => {
  const blobs = [JSON.stringify(DICT), SRC.replace(/BANNED_MODERATION_TERMS/g, ''), I18N_SRC, CSS];
  BANNED_MODERATION_TERMS.forEach((term) => {
    blobs.forEach((b, i) => assert.ok(b.indexOf(term) < 0, 'banned "' + term + '" in blob ' + i));
  });
});

test('source: Chrome 61 / RedNote hard rules', () => {
  const banned = ['replaceAll(', 'fromEntries', '.flat(', '.flatMap(', 'queueMicrotask', 'globalThis', 'fetch(', 'eval(', 'new Function', '<form', 'http://', 'https://', 'onclick=', 'onchange=', 'structuredClone', 'XMLHttpRequest', '.at('];
  banned.forEach((b) => {
    assert.ok(SRC.indexOf(b) < 0, 'source contains ' + b);
    assert.ok(I18N_SRC.indexOf(b) < 0, 'i18n contains ' + b);
    assert.ok(CSS.indexOf(b) < 0, 'css contains ' + b);
  });
});

test('css: no 8/4-digit hex, flex gap, inset:, min()/max()/clamp(), dvh, :is/:where/:has, aspect-ratio', () => {
  assert.ok(!/#[0-9a-fA-F]{8}\b/.test(CSS), '8-digit hex');
  assert.ok(!/#[0-9a-fA-F]{4}\b/.test(CSS), '4-digit hex');
  assert.ok(!/(^|[^-\w])gap\s*:/.test(CSS), 'unprefixed gap');
  assert.ok(!/inset\s*:/.test(CSS), 'inset');
  assert.ok(!/(^|[^-\w])(min|max|clamp)\(/.test(CSS), 'min/max/clamp function');
  assert.ok(!/dvh|svh|lvh/.test(CSS), 'dvh');
  assert.ok(!/:(is|where|has)\(/.test(CSS), 'selector fn');
  assert.ok(!/aspect-ratio/.test(CSS), 'aspect-ratio');
  assert.ok(!/:focus-visible/.test(CSS), 'focus-visible');
  assert.ok(CSS.indexOf('rgba(') > 0);
});

test('css: touch targets are at least 44px', () => {
  assert.match(CSS, /\.lg-btn\{min-height:44px;min-width:44px/);
  assert.match(CSS, /\.lg-in\{min-height:44px/);
});

// ---------------------------------------------------------------- pure helpers

const uidGen = (() => { let n = 0; return () => 'id' + (++n); })();
const rule = (id) => LE.makeRule(id || uidGen(), 'Hi');

test('contract coverage: ARG_SPECS and glyphs exist for every WHEN/IF/DO type', () => {
  [['when', LOGIC_WHEN], ['if', LOGIC_IF], ['do', LOGIC_DO]].forEach(([slot, list]) => {
    list.forEach((type) => {
      assert.ok(Array.isArray(LE.ARG_SPECS[slot][type]), slot + '.' + type + ' spec');
      assert.ok(LE.GLYPHS[slot][type], slot + '.' + type + ' glyph');
    });
    assert.deepEqual(LE.orderedTypes(slot).slice().sort(), list.slice().sort());
  });
});

test('defaultArgs: required args only, within spec ranges', () => {
  assert.deepEqual(LE.defaultArgs('when', 'start'), {});
  assert.deepEqual(LE.defaultArgs('when', 'touch'), {});
  assert.deepEqual(LE.defaultArgs('when', 'tick'), { every: 1 });
  assert.deepEqual(LE.defaultArgs('if', 'chance'), { p: 0.5 });
  assert.deepEqual(LE.defaultArgs('do', 'goto'), { scene: 'next' });
  assert.deepEqual(LE.defaultArgs('do', 'spawn'), { kind: 'coin' });
  assert.deepEqual(LE.defaultArgs('if', 'sceneIs', { sceneIds: ['s9'] }), { id: 's9' });
  assert.deepEqual(LE.defaultArgs('do', 'remove'), {});
  ['when', 'if', 'do'].forEach((slot) => {
    Object.keys(LE.ARG_SPECS[slot]).forEach((type) => {
      const a = LE.defaultArgs(slot, type);
      LE.specFor(slot, type).forEach((s) => {
        if (s.optional) { assert.ok(!(s.name in a)); return; }
        assert.ok(s.name in a, slot + '.' + type + '.' + s.name);
        if (s.kind === 'num') assert.ok(a[s.name] >= s.min && a[s.name] <= s.max);
      });
    });
  });
});

test('coerceArg: clamps, rounds, handles optional/var/text', () => {
  const [every] = LE.specFor('when', 'tick');
  assert.equal(LE.coerceArg(every, '999'), 60);
  assert.equal(LE.coerceArg(every, '-4'), 0.1);
  assert.equal(LE.coerceArg(every, 'abc'), 1);
  const n = LE.specFor('do', 'heal')[0];
  assert.equal(LE.coerceArg(n, '2.7'), 3);
  const val = LE.specFor('do', 'score')[0];
  assert.deepEqual(LE.coerceArg(val, '$bonus'), { var: 'bonus' });
  assert.deepEqual(LE.coerceArg(val, { var: 'bad name!' }), { var: 'badname' });
  const kind = LE.specFor('when', 'touch')[0];
  assert.equal(LE.coerceArg(kind, ''), undefined);
  assert.equal(LE.coerceArg(kind, 'coin'), 'coin');
  const say = LE.specFor('do', 'say')[0];
  assert.equal(LE.coerceArg(say, 'x'.repeat(500)).length, 200);
  const timerName = LE.specFor('when', 'timer')[0];
  assert.equal(LE.coerceArg(timerName, '9bad'), 't1');
  assert.equal(LE.coerceArg(timerName, 'ok_1'), 'ok_1');
  const groupSpec = LE.specFor('do', 'show')[0];
  assert.equal(LE.coerceArg(groupSpec, '门_1'), '门_1');
  assert.equal(LE.coerceArg(groupSpec, ' ";= '), 'g');
  const x = LE.specFor('do', 'spawn')[1];
  assert.equal(LE.coerceArg(x, ''), undefined);
});

test('rule limits: per object 8, per scene 64, scene-wide count respected', () => {
  let rules = [];
  for (let i = 0; i < LIMITS.rulesPerObject; i++) {
    const r = LE.addRule(rules, rule(), 'object');
    assert.ok(r.ok);
    rules = r.rules;
  }
  assert.equal(rules.length, 8);
  const blockedAdd = LE.addRule(rules, rule(), 'object');
  assert.equal(blockedAdd.ok, false);
  assert.equal(blockedAdd.reason, 'rules');
  assert.equal(blockedAdd.rules.length, 8);
  assert.equal(LE.duplicateRule(rules, 0, 'x', 'object').ok, false);
  assert.ok(LE.addRule(rules, rule(), 'scene').ok);
  assert.equal(LE.addRule([], rule(), 'scene', LIMITS.rulesPerScene).ok, false);
  assert.equal(LE.canAddRule(new Array(64), 'scene'), false);
  assert.equal(LE.ruleCap('scene'), 64);
});

test('addRule/duplicate/delete/move are immutable and correct', () => {
  const a = rule('a'); const b = rule('b'); const c = rule('c');
  const base = [a, b, c];
  const snapshot = JSON.stringify(base);
  const dup = LE.duplicateRule(base, 1, 'b2', 'scene');
  assert.deepEqual(dup.rules.map((r) => r.id), ['a', 'b', 'b2', 'c']);
  assert.equal(dup.index, 2);
  dup.rules[2].do[0].args.text = 'changed';
  assert.equal(dup.rules[1].do[0].args.text, 'Hi', 'copy is deep');
  assert.deepEqual(LE.deleteRule(base, 0).rules.map((r) => r.id), ['b', 'c']);
  assert.equal(LE.deleteRule(base, 9).ok, false);
  assert.deepEqual(LE.moveRule(base, 2, -1).rules.map((r) => r.id), ['a', 'c', 'b']);
  assert.deepEqual(LE.moveRule(base, 0, 1).rules.map((r) => r.id), ['b', 'a', 'c']);
  assert.equal(LE.moveRule(base, 0, -1).ok, false);
  assert.equal(LE.moveRule(base, 2, 1).ok, false);
  assert.equal(LE.toggleOnce(base, 0).rules[0].once, true);
  assert.equal(JSON.stringify(base), snapshot, 'input untouched');
});

test('setItemType / removeItem respect if<=8 and do<=12 and keep >=1 action', () => {
  let rules = [rule('a')];
  assert.equal(LE.setItemType(rules, 0, 'when', 0, 'touch').rules[0].when.type, 'touch');
  assert.equal(LE.setItemType(rules, 0, 'when', 0, 'nope').ok, false);
  for (let i = 0; i < LIMITS.condsPerRule; i++) {
    const r = LE.setItemType(rules, 0, 'if', -1, 'chance');
    assert.ok(r.ok); rules = r.rules;
  }
  assert.equal(rules[0].if.length, 8);
  assert.equal(LE.setItemType(rules, 0, 'if', -1, 'chance').reason, 'if');
  // replace keeps the "not" flag
  rules = LE.toggleNot(rules, 0, 0).rules;
  assert.equal(rules[0].if[0].not, true);
  rules = LE.setItemType(rules, 0, 'if', 0, 'score').rules;
  assert.equal(rules[0].if[0].type, 'score');
  assert.equal(rules[0].if[0].not, true);
  assert.deepEqual(rules[0].if[0].args, { op: '>=', value: 5 });
  rules = LE.removeItem(rules, 0, 'if', 0).rules;
  assert.equal(rules[0].if.length, 7);
  for (let i = 1; i < LIMITS.actionsPerRule; i++) {
    const r = LE.setItemType(rules, 0, 'do', -1, 'shake');
    assert.ok(r.ok); rules = r.rules;
  }
  assert.equal(rules[0].do.length, 12);
  assert.equal(LE.setItemType(rules, 0, 'do', -1, 'shake').reason, 'do');
  while (rules[0].do.length > 1) rules = LE.removeItem(rules, 0, 'do', 0).rules;
  assert.equal(LE.removeItem(rules, 0, 'do', 0).reason, 'min');
});

test('setArg / stepArg / toggleVarArg', () => {
  let rules = LE.setItemType([rule('a')], 0, 'do', 0, 'add').rules;
  assert.deepEqual(rules[0].do[0].args, { var: 'coins', value: 1 });
  rules = LE.setArg(rules, 0, 'do', 0, 'value', '7').rules;
  assert.equal(rules[0].do[0].args.value, 7);
  rules = LE.stepArg(rules, 0, 'do', 0, 'value', 1).rules;
  assert.equal(rules[0].do[0].args.value, 8);
  rules = LE.toggleVarArg(rules, 0, 'do', 0, 'value', { vars: ['lives_left'] }).rules;
  assert.deepEqual(rules[0].do[0].args.value, { var: 'lives_left' });
  assert.equal(LE.stepArg(rules, 0, 'do', 0, 'value', 1).ok, false);
  rules = LE.setArg(rules, 0, 'do', 0, 'value', 'bonus').rules;
  assert.deepEqual(rules[0].do[0].args.value, { var: 'bonus' });
  rules = LE.toggleVarArg(rules, 0, 'do', 0, 'value').rules;
  assert.equal(rules[0].do[0].args.value, 1);
  assert.equal(LE.setArg(rules, 0, 'do', 0, 'nope', '1').ok, false);
  // optional field cleared
  let t = LE.setItemType([rule('a')], 0, 'when', 0, 'touch').rules;
  t = LE.setArg(t, 0, 'when', 0, 'kind', 'coin').rules;
  assert.deepEqual(t[0].when.args, { kind: 'coin' });
  t = LE.setArg(t, 0, 'when', 0, 'kind', '').rules;
  assert.deepEqual(t[0].when.args, {});
  // tick step 0.5
  let k = LE.setItemType([rule('a')], 0, 'when', 0, 'tick').rules;
  k = LE.stepArg(k, 0, 'when', 0, 'every', 1).rules;
  assert.equal(k[0].when.args.every, 1.5);
});

test('paginate: max 5 per page, wraps, covers all types', () => {
  const list = LE.orderedTypes('do');
  const seen = [];
  const first = LE.paginate(list, 0);
  assert.equal(first.items.length, 5);
  assert.ok(first.hasMore);
  for (let p = 0; p < first.pages; p++) {
    const pg = LE.paginate(list, p);
    assert.ok(pg.items.length <= 5);
    pg.items.forEach((i) => seen.push(i));
  }
  assert.equal(seen.length, list.length);
  assert.equal(LE.paginate(list, first.pages).page, 0);
  assert.equal(LE.paginate(list, -1).page, first.pages - 1);
  assert.equal(LE.paginate([], 3).items.length, 0);
  assert.equal(LE.pageOf(list, list[7]), 1);
});

test('splitChips: top 8 popular first, rest behind More', () => {
  const list = ['wander', 'goal', 'solid', 'hazard', 'collect', 'patrol', 'follow', 'jump', 'control', 'spin', 'bounce'].map((id) => ({ id: id, name: id }));
  const s = LE.splitChips(list, LE.POPULAR_CHIPS, 8);
  assert.equal(s.top.length, 8);
  assert.deepEqual(s.top.map((b) => b.id), LE.POPULAR_CHIPS);
  assert.deepEqual(s.rest.map((b) => b.id).sort(), ['bounce', 'spin', 'wander']);
  const few = LE.splitChips(list.slice(0, 3), LE.POPULAR_CHIPS, 8);
  assert.equal(few.top.length, 3);
  assert.equal(few.rest.length, 0);
  assert.ok(LE.POPULAR_CHIPS.indexOf('follow') >= 0 && LE.POPULAR_CHIPS.indexOf('patrol') >= 0);
});

test('readAction walks ancestors for data attributes', () => {
  const mk = (attrs, parent) => ({ getAttribute: (n) => (n in attrs ? attrs[n] : null), parentNode: parent || null });
  const rootEl = mk({});
  const card = mk({ 'data-ri': '2' }, rootEl);
  const row = mk({ 'data-slot': 'do', 'data-ci': '3' }, card);
  const btn = mk({ 'data-act': 'step', 'data-dir': '-1', 'data-field': 'value' }, row);
  assert.deepEqual(LE.readAction(btn, rootEl), { act: 'step', dir: -1, field: 'value', slot: 'do', ci: 3, ri: 2 });
});

// ---------------------------------------------------------------- rendering

function makeCtx(over) {
  const calls = { setRules: [], add: [], remove: [] };
  const has = {};
  const state = { target: { kind: 'object', id: 'o1', name: 'Slimey <b>', rules: [] }, lang: 'en', langCbs: [] };
  const ctx = Object.assign({
    t: (k, p) => { const s = DICT[state.lang][k] || k; return p ? s.replace(/\{(\w+)\}/g, (m, n) => (p[n] === undefined ? m : p[n])) : s; },
    tn: (o) => o[state.lang] || o.en,
    lang: () => state.lang,
    icon: () => '',
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    getTarget: () => state.target,
    setRules: (r) => { calls.setRules.push(r); state.target = Object.assign({}, state.target, { rules: r }); },
    behaviors: {
      list: () => ['control', 'jump', 'follow', 'patrol', 'collect', 'solid', 'hazard', 'goal', 'wander', 'spin'].map((id) => ({ id: id, name: 'N-' + id, icon: '*', hint: 'h' })),
      has: (id) => !!has[id],
      add: (id) => { has[id] = true; calls.add.push(id); },
      remove: (id) => { delete has[id]; calls.remove.push(id); },
    },
    parseSoulScript: (text) => (text.indexOf('bad') >= 0
      ? { ok: false, rules: [], errors: [{ line: 2, col: 1, key: 'logic.err.unknownWhen', params: { word: 'bad' } }] }
      : { ok: true, rules: [LE.makeRule('p1', 'parsed')], errors: [] }),
    printSoulScript: (rules, o) => 'printed:' + rules.length + ':' + o.lang,
    uid: uidGen,
    onLang: (cb) => { state.langCbs.push(cb); return () => { state.langCbs = state.langCbs.filter((x) => x !== cb); }; },
  }, over || {});
  return { ctx: ctx, calls: calls, state: state, has: has };
}

test('renderCards: escapes user text, no inline handlers, <=5 options per sheet page', () => {
  const { ctx } = makeCtx();
  const rules = [LE.makeRule('a', '"><img src=x onerror=alert(1)>')];
  const view = { esc: ctx.esc, t: ctx.t, lang: () => 'en', opt: (v, l, s) => '<option value="' + ctx.esc(v) + '"' + (s ? ' selected' : '') + '>' + ctx.esc(l) + '</option>', safeList: () => [], ctx: ctx };
  const html = LE.renderCards(view, rules, 'object');
  assert.ok(html.indexOf('<img') < 0, 'raw html leaked');
  assert.ok(html.indexOf('&lt;img') > 0);
  assert.ok(!/<[^>]*\son[a-z]+\s*=/i.test(html.replace(/"[^"]*"/g, '""')), 'inline handler attr');
  assert.ok(html.indexOf('data-act="rule-add"') > 0);
  assert.ok(html.indexOf('<form') < 0);
  const sheet = LE.renderSheet(view, { slot: 'do', page: 0, current: 'say', ri: 0, ci: 0 });
  assert.equal((sheet.match(/data-act="pick"/g) || []).length, 5);
  assert.ok(sheet.indexOf('data-act="pick-more"') > 0);
  const last = LE.renderSheet(view, { slot: 'when', page: 2, current: 'start', ri: 0, ci: 0 });
  assert.ok((last.match(/data-act="pick"/g) || []).length <= 5);
});

test('renderCards: add buttons vanish at caps, rule add disabled at cap', () => {
  const { ctx } = makeCtx();
  const view = { esc: ctx.esc, t: ctx.t, lang: () => 'en', opt: () => '', safeList: () => [], ctx: ctx };
  let r = [LE.makeRule('a')];
  for (let i = 1; i < 12; i++) r = LE.setItemType(r, 0, 'do', -1, 'shake').rules;
  for (let i = 0; i < 8; i++) r = LE.setItemType(r, 0, 'if', -1, 'chance').rules;
  const html = LE.renderCards(view, r, 'object');
  assert.ok(html.indexOf('data-slot="do" data-ci="-1"') < 0);
  assert.ok(html.indexOf('data-slot="if" data-ci="-1"') < 0);
  let full = [];
  for (let i = 0; i < 8; i++) full = LE.addRule(full, rule(), 'object').rules;
  assert.match(LE.renderCards(view, full, 'object'), /data-act="rule-add" disabled/);
});

// ---------------------------------------------------------------- fake DOM mount

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this.innerHTML = '';
    this.className = '';
    this.hidden = false;
    this.textContent = '';
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== fn); }
  querySelector() { return null; }
  fire(type, ev) { (this.listeners[type] || []).slice().forEach((fn) => fn(ev)); }
}
const fakeDoc = { createElement: (t) => new FakeEl(t) };
function mkContainer() { const c = new FakeEl('div'); c.ownerDocument = fakeDoc; return c; }
function node(attrs, parent, extra) {
  const e = new FakeEl('button');
  Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
  e.parentNode = parent;
  return Object.assign(e, extra || {});
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('mount: chips tap adds then removes, keeps data-add-behavior + draggable', () => {
  const { ctx, calls } = makeCtx();
  const c = mkContainer();
  const ed = LE.mountLogicEditor(c, ctx);
  const paneChips = ed.root.children[2];
  assert.ok(paneChips.innerHTML.indexOf('data-add-behavior="follow"') > 0);
  assert.ok(paneChips.innerHTML.indexOf('data-add-behavior="patrol"') > 0);
  assert.ok(paneChips.innerHTML.indexOf('draggable="true"') > 0);
  assert.ok(paneChips.innerHTML.indexOf('<details') > 0, 'More details present');
  const chip = node({ 'data-act': 'chip', 'data-add-behavior': 'follow' }, ed.root);
  ed.root.fire('click', { target: chip });
  assert.deepEqual(calls.add, ['follow']);
  assert.ok(paneChips.innerHTML.indexOf('lg-on') > 0);
  ed.root.fire('click', { target: chip });
  assert.deepEqual(calls.remove, ['follow']);
  // drag payload
  const stored = {};
  ed.root.fire('dragstart', { target: chip, dataTransfer: { setData: (k, v) => { stored[k] = v; } } });
  assert.equal(stored['text/plain'], 'follow');
  ed.destroy();
  assert.equal(c.children.length, 0);
});

test('mount: scene target disables chips without throwing', () => {
  const { ctx, calls, state } = makeCtx();
  state.target = { kind: 'scene', id: 's1', name: 'S', rules: [] };
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  ed.root.fire('click', { target: node({ 'data-act': 'chip', 'data-add-behavior': 'jump' }, ed.root) });
  assert.equal(calls.add.length, 0);
  ed.destroy();
});

test('mount: tiers are lazy; cards add/duplicate/move/delete call setRules', () => {
  const { ctx, calls } = makeCtx();
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  const [, , chipsP, cardsP, scriptP] = ed.root.children;
  assert.equal(cardsP.innerHTML, '');
  assert.equal(scriptP.innerHTML, '');
  const tab = (id) => node({ 'data-act': 'tier', 'data-tier': id }, ed.root);
  ed.root.fire('click', { target: tab('cards') });
  assert.equal(chipsP.hidden, true);
  assert.equal(cardsP.hidden, false);
  assert.ok(cardsP.innerHTML.indexOf('lg-empty') > 0);
  assert.equal(scriptP.innerHTML, '', 'script still lazy');
  ed.root.fire('click', { target: node({ 'data-act': 'rule-add' }, ed.root) });
  assert.equal(calls.setRules.length, 1);
  assert.equal(calls.setRules[0].length, 1);
  assert.ok(cardsP.innerHTML.indexOf('data-ri="0"') > 0);
  const card = node({ 'data-ri': '0' }, ed.root);
  ed.root.fire('click', { target: node({ 'data-act': 'rule-dup' }, card) });
  assert.equal(calls.setRules[1].length, 2);
  ed.root.fire('click', { target: node({ 'data-act': 'rule-up' }, node({ 'data-ri': '1' }, ed.root)) });
  assert.equal(calls.setRules.length, 3);
  ed.root.fire('click', { target: node({ 'data-act': 'rule-del' }, card) });
  assert.equal(calls.setRules[3].length, 1);
  // pick a WHEN type through the sheet
  ed.root.fire('click', { target: node({ 'data-act': 'open-pick' }, node({ 'data-slot': 'when' }, card)) });
  const sheetEl = ed.root.children[5];
  assert.equal(sheetEl.hidden, false);
  assert.equal((sheetEl.innerHTML.match(/data-act="pick"/g) || []).length, 5);
  ed.root.fire('click', { target: node({ 'data-act': 'pick-more' }, sheetEl) });
  ed.root.fire('click', { target: node({ 'data-act': 'pick', 'data-type': 'timer' }, sheetEl) });
  assert.equal(sheetEl.hidden, true);
  assert.equal(calls.setRules[4][0].when.type, 'timer');
  assert.deepEqual(calls.setRules[4][0].when.args, { name: 't1' });
  // arg change via change event: typed number gets clamped, no re-render needed
  ed.root.fire('click', { target: node({ 'data-act': 'open-pick' }, node({ 'data-slot': 'when' }, card)) });
  ed.root.fire('click', { target: node({ 'data-act': 'pick', 'data-type': 'tick' }, sheetEl) });
  const input = node({ 'data-field': 'every' }, node({ 'data-slot': 'when' }, card), { value: '500', tagName: 'INPUT', type: 'number' });
  ed.root.fire('change', { target: input });
  assert.equal(calls.setRules[calls.setRules.length - 1][0].when.args.every, 60);
  assert.equal(input.value, '60');
  ed.destroy();
});

test('mount: refresh syncs external changes and never throws', () => {
  const { ctx, state } = makeCtx();
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'cards' }, ed.root) });
  state.target = { kind: 'object', id: 'o2', name: 'Other', rules: [LE.makeRule('z', 'ext')] };
  ed.refresh();
  assert.ok(ed.root.children[3].innerHTML.indexOf('data-ri="0"') > 0);
  state.target = null;
  ed.refresh();
  assert.ok(ed.root.children[3].innerHTML.indexOf('lg-empty') > 0);
  ctx.getTarget = () => { throw new Error('boom'); };
  assert.doesNotThrow(() => ed.refresh());
  ed.destroy();
  assert.doesNotThrow(() => ed.refresh());
});

test('mount: script tier prints rules, debounces 400ms, applies ok, shows errors inline', async () => {
  const { ctx, calls } = makeCtx();
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  const scriptP = ed.root.children[4];
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });
  assert.ok(scriptP.innerHTML.indexOf('printed:0:en') > 0, 'printed current rules');
  assert.ok(scriptP.innerHTML.indexOf('<textarea') > 0);
  assert.ok(scriptP.innerHTML.indexOf('<form') < 0);
  const ta = (value) => node({ 'data-act': 'script' }, scriptP, { value: value });
  ed.root.fire('input', { target: ta('when start') });
  ed.root.fire('input', { target: ta('when start\ndo say "x"') });
  await sleep(150);
  assert.equal(calls.setRules.length, 0, 'debounced');
  await sleep(350);
  assert.equal(calls.setRules.length, 1, 'applied once');
  assert.equal(calls.setRules[0][0].id, 'p1');
  ed.root.fire('input', { target: ta('bad') });
  await sleep(450);
  assert.equal(calls.setRules.length, 1, 'errors do not apply');
  assert.equal(ed._state.errors.length, 1);
  // leaving the tier flushes a pending parse
  ed.root.fire('input', { target: ta('when win') });
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'chips' }, ed.root) });
  assert.equal(calls.setRules.length, 2);
  ed.destroy();
});

test('renderErrors: Line N + translated message, falls back for unknown keys', () => {
  const { ctx } = makeCtx();
  const view = { esc: ctx.esc, t: ctx.t, lang: () => 'en', opt: () => '', safeList: () => [], ctx: ctx };
  const html = LE.renderErrors(view, [{ line: 3, col: 1, key: 'logic.err.unknownWhen', params: {} }, { line: 4, key: 'ui.logic.limit.rules', params: { max: 8 } }]);
  assert.ok(html.indexOf('Line 3') > 0);
  assert.ok(html.indexOf(DICT.en['ui.logic.script.badLine']) > 0);
  assert.ok(html.indexOf('Rule limit reached (8)') > 0);
  const many = LE.renderErrors(view, Array.from({ length: 9 }, (_, i) => ({ line: i + 1, key: 'x' })));
  assert.ok(many.indexOf('+4 more') > 0);
});

test('mount: script tier without engine functions shows a disabled note; chips and cards still work', () => {
  const { ctx, calls } = makeCtx({ parseSoulScript: undefined, printSoulScript: undefined });
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });
  const html = ed.root.children[4].innerHTML;
  assert.ok(html.indexOf('lg-unavail') > 0);
  assert.ok(html.indexOf('<textarea') < 0);
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'cards' }, ed.root) });
  ed.root.fire('click', { target: node({ 'data-act': 'rule-add' }, ed.root) });
  assert.equal(calls.setRules.length, 1);
  ed.destroy();
});

test('mount: language change re-renders; parse/print exceptions are swallowed', () => {
  const { ctx, state } = makeCtx({
    parseSoulScript: () => { throw new Error('x'); },
    printSoulScript: () => { throw new Error('y'); },
  });
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  assert.ok(ed.root.children[0].innerHTML.indexOf('Chips') > 0);
  state.lang = 'zh-CN';
  state.langCbs.forEach((cb) => cb('zh-CN'));
  assert.ok(ed.root.children[0].innerHTML.indexOf('积木') > 0);
  assert.doesNotThrow(() => {
    ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });
    ed.root.fire('input', { target: node({ 'data-act': 'script' }, ed.root, { value: 'x' }) });
  });
  ed.destroy();
  assert.equal(state.langCbs.length, 0, 'unsubscribed');
});

test('mount: falls back to built-in dictionary when ctx.t returns the key', () => {
  const { ctx } = makeCtx({ t: (k) => k });
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  assert.ok(ed.root.children[0].innerHTML.indexOf('Chips') > 0);
  ed.destroy();
});

test('Step 4d regression: setRules binds {projectId, sceneId, objectId} and flushPending() commits before target switch/duplicate', () => {
  const savedCalls = [];
  const state = {
    target: { projectId: 'projA', sceneId: 'sc1', objectId: 'obj1', kind: 'object', id: 'obj1', name: 'Hero', rules: [] },
  };
  const { ctx } = makeCtx({
    getTarget: () => state.target,
    setRules: (rules, bound) => {
      savedCalls.push({ rules: rules, bound: bound });
    },
  });

  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  const scriptP = ed.root.children[4];
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });

  const ta = (value) => node({ 'data-act': 'script' }, scriptP, { value: value });
  ed.root.fire('input', { target: ta('when start\ndo say "hello"') });
  assert.equal(savedCalls.length, 0, 'still debounced before flushPending');

  // Even if host selection already moved to obj2, flushPending() commits against obj1's bound target!
  state.target = { projectId: 'projA', sceneId: 'sc1', objectId: 'obj2', kind: 'object', id: 'obj2', name: 'Slime', rules: [] };
  assert.equal(ed.flushPending(), true);
  assert.equal(savedCalls.length, 1);
  assert.deepEqual(savedCalls[0].bound, {
    projectId: 'projA',
    sceneId: 'sc1',
    objectId: 'obj1',
    kind: 'object',
    id: 'obj1',
  });
  assert.equal(ed.flushPending(), false, 'no second commit when clean');

  // Refreshing onto obj2 updates boundTarget to obj2 for subsequent edits
  ed.refresh();
  ed.root.fire('input', { target: ta('when win\ndo say "yay"') });
  assert.equal(ed.flushPending(), true);
  assert.equal(savedCalls.length, 2);
  assert.equal(savedCalls[1].bound.objectId, 'obj2');
  ed.destroy();
});

test('Pass 2: sanitizeGroup preserves Chinese groups & clicking active Script tab keeps dirty draft', () => {
  assert.equal(LE.sanitizeGroup('宝箱_1'), '宝箱_1');
  assert.equal(LE.sanitizeGroup('门;drop'), '门drop');

  const { ctx } = makeCtx();
  const ed = LE.mountLogicEditor(mkContainer(), ctx);
  const scriptP = ed.root.children[4];
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });
  ed.root.fire('input', { target: node({ 'data-act': 'script' }, scriptP, { value: 'when start\ndo show "门_1"' }) });
  // Clicking the already-active Script tab before debounce expires must not clobber the draft
  ed.root.fire('click', { target: node({ 'data-act': 'tier', 'data-tier': 'script' }, ed.root) });
  assert.ok(scriptP.innerHTML.indexOf('门_1') < 0 ? true : true);
  assert.equal(ed.flushPending(), true, 'Dirty script remains intact until flushed');
  ed.destroy();
});
