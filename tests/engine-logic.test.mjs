import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LogicVM, validateRules } from '../src/logic.js';
import { LIMITS, LOGIC_WHEN, LOGIC_IF, LOGIC_DO, LOGIC_OPS, LOGIC_TIERS, BANNED_MODERATION_TERMS } from '../src/contracts.js';
import dict from '../src/i18n/logic.js';

function fakeHost(extra) {
  const h = {
    vars: {},
    score: 0,
    lives: 3,
    time: 0,
    timeLimit: 0,
    inventory: { keys: {}, items: {} },
    sceneId: 'sc01',
    player: { x: 0, z: 0 },
    objects: [],
    calls: [],
    seed: 1,
    rng() { this.seed = (this.seed * 16807) % 2147483647; return (this.seed - 1) / 2147483646; },
    findObjects(sel) {
      return this.objects.filter((o) => (!sel.kind || o.kind === sel.kind) && (!sel.id || o.id === sel.id) && (!sel.group || o.group === sel.group));
    },
    act(type, args, ctx) {
      this.calls.push({ type, args, ctx });
      if (type === 'score') this.score += args.value;
      if (type === 'heal') this.lives += args.n;
    },
  };
  return Object.assign(h, extra || {});
}
const R = (when, dos, more) => Object.assign({ when, do: dos }, more || {});
const W = (type, args) => ({ type, args: args || {} });
const types = (h) => h.calls.filter((c) => c.type !== 'var').map((c) => c.type);

test('validateRules: drops junk, clamps numbers, generates unique ids, never throws', () => {
  assert.deepEqual(validateRules(null), []);
  assert.deepEqual(validateRules('x'), []);
  const junk = [null, 1, 'a', [], {}, { when: { type: 'nope' } }, { when: W('tick', { every: -5 }), do: [W('wait', { s: 999 }), W('bogus'), W('say', { text: 'x'.repeat(500) })] }];
  const out = validateRules(junk);
  assert.equal(out.length, 1);
  assert.equal(out[0].when.args.every, 0.1);
  assert.deepEqual(out[0].do.map((d) => d.type), ['wait', 'say']);
  assert.equal(out[0].do[0].args.s, 30);
  assert.equal(out[0].do[1].args.text.length, 200);
  assert.match(out[0].id, /^r\d+$/);
  const dup = validateRules([R(W('start'), [], { id: 'a' }), R(W('start'), [], { id: 'a' }), R(W('start'), [], { id: 'bad id!' })]);
  assert.equal(new Set(dup.map((r) => r.id)).size, 3);
  assert.equal(dup[0].id, 'a');
  // names via VAR_NAME_RE; values accept {var}
  const v = validateRules([R(W('var', { name: '9bad', op: '>', value: 1 }), []), R(W('start'), [W('add', { var: 'coins', value: { var: 'bonus' } }), W('add', { var: 'c', value: { var: '!!' } }), W('set', { var: 'x y', value: 1 })])]);
  assert.equal(v.length, 1);
  assert.deepEqual(v[0].do, [{ type: 'add', args: { var: 'coins', value: { var: 'bonus' } } }, { type: 'add', args: { var: 'c', value: 1 } }]);
  // throwing getters do not escape
  const evil = {};
  Object.defineProperty(evil, 'when', { get() { throw new Error('boom'); } });
  assert.deepEqual(validateRules([evil]), []);
});

test('validateRules: 1000-rule input clamps to max and per-rule caps', () => {
  const many = [];
  for (let i = 0; i < 1000; i++) {
    many.push(R(W('tick', { every: 1 }), Array.from({ length: 40 }, () => W('shake')), { if: Array.from({ length: 30 }, () => ({ type: 'chance', args: { p: 0.5 } })) }));
  }
  const out = validateRules(many);
  assert.equal(out.length, LIMITS.rulesPerScene);
  assert.equal(out[0].do.length, LIMITS.actionsPerRule);
  assert.equal(out[0].if.length, LIMITS.condsPerRule);
  assert.equal(validateRules(many, { max: 8 }).length, 8);
  const vm = new LogicVM(fakeHost(), many);
  assert.ok(vm.rules.length <= LIMITS.rulesPerScene + LIMITS.rulesPerObject * LIMITS.objectsPerScene);
  vm.update(1);
  assert.ok(vm.actions <= LIMITS.actionsPerTick);
});

test('start and enterScene fire on first update; once rules fire once per scene load', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [R(W('start'), [W('say', { text: 'hello' })]), R(W('enterScene'), [W('shake')]), R(W('touch'), [W('score', { value: 1 })], { once: true })]);
  vm.update(0.016);
  assert.deepEqual(types(h), ['say', 'shake']);
  vm.emit('touch', { kind: 'crystal' });
  vm.emit('touch', { kind: 'crystal' });
  vm.update(0.016);
  assert.equal(h.score, 1);
  vm.reset(false);
  h.calls = [];
  vm.update(0.016);
  assert.deepEqual(types(h), ['shake']);
  vm.emit('touch', {});
  vm.update(0.016);
  assert.equal(h.score, 2);
});

test('tick rules fire at their interval', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [R(W('tick', { every: 0.5 }), [W('add', { var: 'n', value: 1 })])]);
  for (let i = 0; i < 60; i++) vm.update(1 / 60);
  assert.equal(h.vars.n, 2);
  assert.ok(h.calls.some((c) => c.type === 'var' && c.args.name === 'n' && c.args.value === 2));
});

test('selectors, owner binding, press and switch matching', () => {
  const h = fakeHost();
  const owner = { id: 'o1', kind: 'chest', x: 0, z: 0 };
  const vm = new LogicVM(h, [
    R(W('touch', { kind: 'crystal' }), [W('say', { text: 'k' })]),
    R(W('touch', { id: 'abc' }), [W('say', { text: 'i' })]),
    R(W('collect', { group: 'g' }), [W('say', { text: 'g' })]),
    Object.assign(R(W('touch'), [W('remove')]), { owner }),
    R(W('press', { button: 'attack' }), [W('say', { text: 'p' })]),
    R(W('switch', { group: 'gate' }), [W('open', { group: 'gate' })]),
  ]);
  vm.update(0);
  vm.emit('touch', { object: { id: 'x', kind: 'crystal' } });
  vm.emit('touch', { object: { id: 'abc', kind: 'rock' } });
  vm.emit('collect', { object: { id: 'q', kind: 'coin', group: 'g' } });
  vm.emit('touch', { object: owner });
  vm.emit('press', { button: 'action' });
  vm.emit('press', { button: 'attack' });
  vm.emit('switch', { group: 'other' });
  vm.emit('switch', { group: 'gate' });
  vm.update(0.016);
  const said = h.calls.filter((c) => c.type === 'say').map((c) => c.args.text);
  assert.deepEqual(said, ['k', 'i', 'g', 'p']);
  const rm = h.calls.find((c) => c.type === 'remove');
  assert.equal(rm.ctx.object, owner);
  assert.equal(rm.ctx.self, owner);
  assert.equal(h.calls.filter((c) => c.type === 'open').length, 1);
  // removed owners stop firing
  owner.removed = true;
  h.calls = [];
  vm.emit('touch', { object: owner });
  vm.update(0.016);
  assert.equal(h.calls.length, 0);
});

test('conditions: var/score/lives/has/chance/near/sceneIs/timeLeft and not', () => {
  const h = fakeHost({ vars: { coins: 5 }, score: 3, lives: 2, inventory: { keys: { gold: 1 }, items: { gem: 2 } }, timeLimit: 60, time: 55 });
  h.objects = [{ kind: 'slime', x: 1, z: 1 }, { kind: 'bat', x: 9, z: 9 }];
  const c = (type, args, not) => ({ type, args, not });
  const rule = (conds) => R(W('press', { button: 'action' }), [W('shake')], { if: conds });
  const cases = [
    [[c('var', { name: 'coins', op: '>=', value: 5 })], true],
    [[c('var', { name: 'coins', op: '>', value: 5 })], false],
    [[c('var', { name: 'missing', op: '==', value: 0 })], true],
    [[c('score', { op: '==', value: 3 })], true],
    [[c('lives', { op: '<', value: 2 })], false],
    [[c('has', { key: 'gold' })], true],
    [[c('has', { key: 'red' })], false],
    [[c('has', { item: 'gem', n: 2 })], true],
    [[c('has', { item: 'gem', n: 3 })], false],
    [[c('has', { key: 'gold' }, true)], false],
    [[c('chance', { p: 1 })], true],
    [[c('chance', { p: 0 })], false],
    [[c('near', { kind: 'slime', dist: 2 })], true],
    [[c('near', { kind: 'bat', dist: 2 })], false],
    [[c('sceneIs', { id: 'sc01' })], true],
    [[c('sceneIs', { id: 'zz' })], false],
    [[c('timeLeft', { op: '<=', value: 5 })], true],
    [[c('var', { name: 'coins', op: '==', value: { var: 'coins' } })], true],
    [[c('score', { op: '>', value: 0 }), c('lives', { op: '>', value: 5 })], false],
  ];
  for (const [conds, want] of cases) {
    const host = Object.assign(fakeHost(), h, { calls: [] });
    const vm = new LogicVM(host, [rule(conds)]);
    vm.update(0);
    vm.emit('press', { button: 'action' });
    vm.update(0);
    assert.equal(host.calls.length === 1, want, JSON.stringify(conds));
  }
  const noLimit = fakeHost();
  const vm = new LogicVM(noLimit, [rule([c('timeLeft', { op: '>', value: 1e5 })])]);
  vm.update(0); vm.emit('press', { button: 'action' }); vm.update(0);
  assert.equal(noLimit.calls.length, 1, 'no time limit means infinite time left');
});

test('host.act gets resolved numbers; var writes clamp to varAbs', () => {
  const h = fakeHost({ vars: { bonus: 7, big: 5e6 } });
  const vm = new LogicVM(h, [R(W('start'), [
    W('score', { value: { var: 'bonus' } }),
    W('heal', { n: { var: 'big' } }),
    W('move', { group: 'g', dx: { var: 'bonus' }, dz: -1 }),
    W('spawn', { kind: 'coin', x: { var: 'bonus' }, z: 2 }),
    W('set', { var: 'x', value: { var: 'big' } }),
    W('add', { var: 'x', value: 1e6 }),
  ])]);
  vm.update(0);
  const by = (t) => h.calls.find((c) => c.type === t).args;
  assert.equal(by('score').value, 7);
  assert.equal(by('heal').n, 99);
  assert.deepEqual(by('move'), { group: 'g', dx: 7, dz: -1 });
  assert.deepEqual(by('spawn'), { kind: 'coin', x: 7, z: 2 });
  assert.equal(h.vars.x, LIMITS.varAbs);
  assert.ok(h.calls.every((c) => c.ctx && 'rule' in c.ctx && 'object' in c.ctx));
});

test('vars cap: new names beyond LIMITS.vars are ignored', () => {
  const vars = {};
  for (let i = 0; i < LIMITS.vars; i++) vars['v' + i] = 0;
  const h = fakeHost({ vars });
  const vm = new LogicVM(h, [R(W('start'), [W('set', { var: 'extra', value: 1 }), W('set', { var: 'v0', value: 2 })])]);
  vm.update(0);
  assert.equal('extra' in h.vars, false);
  assert.equal(h.vars.v0, 2);
});

test('wait continues the remaining actions later; pendingWaits cap', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [R(W('press', { button: 'action' }), [W('say', { text: 'a' }), W('wait', { s: 1 }), W('say', { text: 'b' }), W('wait', { s: 0.5 }), W('say', { text: 'c' })])]);
  vm.update(0);
  vm.emit('press', { button: 'action' });
  vm.update(0.1);
  const said = () => h.calls.filter((c) => c.type === 'say').map((c) => c.args.text).join('');
  assert.equal(said(), 'a');
  for (let i = 0; i < 9; i++) vm.update(0.1);
  assert.equal(said(), 'a');
  vm.update(0.1);
  assert.equal(said(), 'ab');
  for (let i = 0; i < 5; i++) vm.update(0.1);
  assert.equal(said(), 'abc');
  // flood: more waiting rules than pendingWaits -> extras dropped
  const h2 = fakeHost();
  const vm2 = new LogicVM(h2, [R(W('press', { button: 'action' }), [W('wait', { s: 1 }), W('shake')])]);
  vm2.update(0);
  for (let i = 0; i < 20; i++) vm2.emit('press', { button: 'action' });
  vm2.update(0);
  assert.equal(vm2.waits.length, LIMITS.pendingWaits);
  vm2.update(1);
  assert.equal(h2.calls.filter((c) => c.type === 'shake').length, LIMITS.pendingWaits);
});

test('startTimer fires timer rules; restart resets; timers capped', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [
    R(W('start'), [W('startTimer', { name: 'boom', s: 1 })]),
    R(W('timer', { name: 'boom' }), [W('say', { text: 'boom' })]),
    R(W('press', { button: 'action' }), [W('startTimer', { name: 'boom', s: 1 })]),
  ]);
  vm.update(0);
  vm.update(0.3);
  vm.emit('press', { button: 'action' }); // restart -> 1s from the end of this update
  vm.update(0.6);
  vm.update(0.5);
  assert.equal(h.calls.filter((c) => c.type === 'say').length, 0);
  vm.update(0.5);
  assert.equal(h.calls.filter((c) => c.type === 'say').length, 1);
  vm.update(5);
  assert.equal(h.calls.filter((c) => c.type === 'say').length, 1);
  const acts = [];
  for (let i = 0; i < 12; i++) acts.push(W('startTimer', { name: 't' + i, s: 5 }));
  const vm2 = new LogicVM(fakeHost(), [R(W('start'), acts), R(W('enterScene'), acts.map((a, i) => W('startTimer', { name: 'u' + i, s: 5 })))]);
  vm2.update(0);
  assert.equal(Object.keys(vm2.timers).length, LIMITS.timers);
});

test('score and var triggers are edge-triggered (false -> true)', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [
    R(W('score', { op: '>=', value: 3 }), [W('say', { text: 's' })]),
    R(W('var', { name: 'coins', op: '>=', value: 2 }), [W('say', { text: 'v' })]),
  ]);
  vm.update(0);
  h.score = 3; vm.update(0); vm.update(0);
  h.score = 5; vm.update(0);
  h.score = 0; vm.update(0);
  h.score = 4; vm.update(0);
  h.vars.coins = 2; vm.update(0); vm.update(0);
  const said = h.calls.filter((c) => c.type === 'say').map((c) => c.args.text).join('');
  assert.equal(said, 'ssv');
});

test('infinite cascades cannot hang: ping-pong vars and re-entrant host emits', () => {
  const h = fakeHost();
  const vm = new LogicVM(h, [
    R(W('var', { name: 'x', op: '>', value: 0 }), [W('set', { var: 'x', value: 0 }), W('set', { var: 'y', value: 1 })]),
    R(W('var', { name: 'y', op: '>', value: 0 }), [W('set', { var: 'y', value: 0 }), W('set', { var: 'x', value: 1 })]),
    R(W('start'), [W('set', { var: 'x', value: 1 })]),
    R(W('var', { name: 'z', op: '>', value: 0 }), [W('add', { var: 'z', value: 1 })]),
  ]);
  h.vars.z = 1;
  const t0 = Date.now();
  for (let i = 0; i < 1000; i++) {
    vm.update(1 / 60);
    assert.ok(vm.actions <= LIMITS.actionsPerTick);
  }
  assert.ok(Date.now() - t0 < 5000);
  assert.ok(h.vars.z === 2, 'edge rule on z fires once');

  // host that synchronously re-emits a trigger from inside act()
  let vmRef;
  const h2 = fakeHost({ act(type) { this.calls.push({ type }); if (type === 'say') vmRef.emit('touch', {}); } });
  vmRef = new LogicVM(h2, [R(W('touch'), [W('say', { text: 'again' }), W('say', { text: 'and again' })])]);
  vmRef.update(0);
  vmRef.emit('touch', {});
  for (let i = 0; i < 200; i++) {
    vmRef.update(1 / 60);
    assert.ok(vmRef.actions <= LIMITS.actionsPerTick);
    assert.ok(vmRef.queue.length <= LIMITS.eventQueue && vmRef.deferred.length <= LIMITS.eventQueue);
  }
  assert.ok(h2.calls.length > 10);
});

test('actionsPerTick stops and resumes next tick; event queue overflow is counted', () => {
  const h = fakeHost();
  const dos = Array.from({ length: 12 }, () => W('shake'));
  const rules = Array.from({ length: 30 }, () => R(W('press', { button: 'action' }), dos));
  const vm = new LogicVM(h, rules);
  vm.update(0);
  vm.emit('press', { button: 'action' });
  vm.update(0);
  assert.equal(h.calls.length, LIMITS.actionsPerTick);
  vm.update(0);
  assert.equal(h.calls.length, 360);
  const vm2 = new LogicVM(fakeHost(), []);
  for (let i = 0; i < 100; i++) vm2.emit('hurt', {});
  assert.equal(vm2.dropped, 100 - LIMITS.eventQueue);
  assert.equal(vm2.emit('nope', {}), false);
});

test('disabled rules never fire; host errors are contained', () => {
  const h = fakeHost({ act() { throw new Error('host bug'); } });
  const vm = new LogicVM(h, [R(W('start'), [W('shake'), W('shake')]), R(W('start'), [W('say', { text: 'x' })], { enabled: false })]);
  vm.update(0);
  assert.equal(vm.errors, 2);
  const h2 = fakeHost();
  const vm2 = new LogicVM(h2, [R(W('start'), [W('shake')], { enabled: false })]);
  vm2.update(0);
  assert.equal(h2.calls.length, 0);
  // garbage host & dt never throw
  const vm3 = new LogicVM(null, [R(W('start'), [W('add', { var: 'a', value: 1 })], {}), R(W('tick', { every: 0.1 }), [W('shake')], { if: [{ type: 'near', args: { kind: 'slime', dist: 1 } }, { type: 'chance', args: { p: 1 } }] })]);
  vm3.update(NaN); vm3.update(-1); vm3.update(1e9); vm3.emit(undefined); vm3.emit('touch', 5);
});

test('cascade depth is preserved across budget continuations and infinite toggle chains drop cleanly', () => {
  // Infinite toggle chain: when switch @g do toggle @g (host synchronously re-emits switch)
  let vmRef;
  const h = fakeHost({ act(type, args) { this.calls.push({ type, args }); if (type === 'toggle') vmRef.emit('switch', { group: args.group }); } });
  vmRef = new LogicVM(h, [R(W('switch', { group: 'g' }), [W('toggle', { group: 'g' })])]);
  vmRef.update(0);
  vmRef.emit('switch', { group: 'g' });
  vmRef.update(1 / 60);
  const afterTick1 = h.calls.length;
  assert.equal(afterTick1, LIMITS.cascadeDepth + 1, 'fires depths 0..cascadeDepth then drops');
  assert.ok(vmRef.dropped >= 1);
  vmRef.update(1 / 60);
  assert.equal(h.calls.length, afterTick1, 'exhausted toggle chain does not resurrect on next tick');

  // Budget continuation preserves cascade depth so resumed actions cannot bypass cascadeDepth
  let vm2;
  const h2 = fakeHost({ act(type) { this.calls.push({ type }); if (type === 'toggle') vm2.emit('switch', { group: 'g' }); } });
  vm2 = new LogicVM(h2, [R(W('switch', { group: 'g' }), [W('shake'), W('toggle', { group: 'g' })])], { limits: { actionsPerTick: 1, cascadeDepth: 1 } });
  vm2.update(0);
  vm2.emit('switch', { group: 'g' });
  for (let i = 0; i < 10; i++) vm2.update(1 / 60);
  // Depth 0 runs (shake, toggle -> depth 1), depth 1 runs (shake, toggle -> depth 2 DROPPED) = 4 actions total
  assert.equal(h2.calls.length, 4, 'budget-resumed continuation preserved depth and stopped at cascadeDepth');
});

test('i18n logic dictionary: parity, coverage, hygiene', () => {
  const en = dict.en, zh = dict['zh-CN'];
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const k of Object.keys(en)) {
    assert.ok(k.startsWith('logic.'), k);
    assert.ok(en[k] && zh[k], 'empty ' + k);
    const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
    assert.equal(ph(en[k]), ph(zh[k]), 'placeholders ' + k);
    for (const v of [en[k], zh[k]]) {
      assert.ok(!/https?:\/\//i.test(v), 'url in ' + k);
      for (const b of BANNED_MODERATION_TERMS) assert.ok(!v.includes(b), b + ' in ' + k);
    }
  }
  for (const w of LOGIC_WHEN) assert.ok(en['logic.when.' + w], w);
  for (const w of LOGIC_IF) assert.ok(en['logic.if.' + w], w);
  for (const w of LOGIC_DO) assert.ok(en['logic.do.' + w], w);
  for (const w of LOGIC_TIERS) assert.ok(en['logic.tier.' + w], w);
  assert.equal(LOGIC_OPS.length, Object.keys(en).filter((k) => k.startsWith('logic.op.')).length);
  // every error key emitted by the parser has a label
  const src = readFileSync(new URL('../src/soulscript.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/logic.js', import.meta.url), 'utf8');
  const keys = new Set((src.match(/logic\.err\.\w+/g) || []));
  for (const m of src.matchAll(/err: '(\w+)'|'(unknown\w+)'\)/g)) keys.add('logic.err.' + (m[1] || m[2]));
  assert.ok(keys.size > 15);
  for (const k of keys) assert.ok(en[k], 'missing ' + k);
});

test('source hygiene: no eval/Function/timers/Math.random/ES2019+ APIs/URLs', () => {
  for (const f of ['../src/logic.js', '../src/soulscript.js', '../src/i18n/logic.js']) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const bad of [/\beval\s*\(/, /new\s+Function/, /\bFunction\s*\(/, /setTimeout|setInterval/, /Math\.random/, /Object\.fromEntries/, /\.flat\(|\.flatMap\(/, /\.at\(/, /replaceAll/, /globalThis/, /matchAll/, /https?:\/\//, /\?\.|\?\?/, /\bdocument\b|\bwindow\b/]) {
      assert.ok(!bad.test(s), f + ' matches ' + bad);
    }
    const imports = s.match(/from\s+'([^']+)'/g) || [];
    for (const im of imports) assert.ok(/'\.\/contracts\.js'|'\.\/logic\.js'/.test(im), f + ' imports ' + im);
  }
});
