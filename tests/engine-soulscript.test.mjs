import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSoulScript, printSoulScript } from '../src/soulscript.js';
import { validateRules, WHEN_ARGS, IF_ARGS, DO_ARGS } from '../src/logic.js';
import { LIMITS, KINDS, KEY_COLORS, SFX_IDS, LOGIC_OPS } from '../src/contracts.js';

// Deterministic PRNG for generated cases.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(12345);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const NAMES = ['coins', 'x', 'Score_2', '_t', 'when', 'and', 'key', 'once', 'bad name', '9no', ''];
const GROUPS = ['gate', 'g1', '门', 'a-b', 'bad group', '@x', ''];
const TEXTS = ['hi', '', 'say "quoted" \\ back', 'line1\nline2', '你好，世界', 'tab\there', 'x'.repeat(250), '// not a comment', '# nope'];
function randNum() {
  const r = rnd();
  if (r < 0.1) return { var: pick(NAMES) };
  if (r < 0.15) return 'junk';
  if (r < 0.2) return NaN;
  if (r < 0.25) return 1e9 * (rnd() - 0.5);
  if (r < 0.3) return -0;
  return Math.round((rnd() - 0.4) * 2000) / (rnd() < 0.5 ? 1 : 7);
}
function randArgs(specs) {
  const a = {};
  for (const s of specs) {
    switch (s.t) {
      case 'op': a[s.k] = rnd() < 0.9 ? pick(LOGIC_OPS) : '='; break;
      case 'num': case 'val': if (rnd() < 0.9) a[s.k] = randNum(); break;
      case 'name': a[s.k] = rnd() < 0.85 ? pick(NAMES.slice(0, 5)) : pick(NAMES); break;
      case 'enum': a[s.k] = rnd() < 0.9 ? pick(s.vals) : 'nope'; break;
      case 'kind': a[s.k] = rnd() < 0.9 ? pick(KINDS) : 'dragon'; break;
      case 'sel': { const r = rnd(); if (r < 0.3) a.kind = pick(KINDS); else if (r < 0.5) a.id = pick(['abc', 'o_1', 'bad id']); else if (r < 0.7) a.group = pick(GROUPS.slice(0, 4)); break; }
      case 'group': if (rnd() < 0.9) a[s.k] = rnd() < 0.85 ? pick(GROUPS.slice(0, 4)) : pick(GROUPS); break;
      case 'text': a[s.k] = pick(TEXTS); break;
      case 'scene': a[s.k] = pick(['next', 'sc01', '123', '1e5', 'when', 'bad scene']); break;
      case 'keyitem': if (rnd() < 0.5) a.key = rnd() < 0.9 ? pick(KEY_COLORS) : 'pink'; else a.item = pick(NAMES); break;
      case 'xz': if (rnd() < 0.6) { a.x = randNum(); if (rnd() < 0.8) a.z = randNum(); } break;
      default: break;
    }
  }
  return a;
}
function randRule() {
  const wt = pick(Object.keys(WHEN_ARGS));
  const r = { when: { type: rnd() < 0.97 ? wt : 'bogus', args: randArgs(WHEN_ARGS[wt]) }, if: [], do: [] };
  const nc = Math.floor(rnd() * 4);
  for (let i = 0; i < nc; i++) {
    const t = pick(Object.keys(IF_ARGS));
    const c = { type: t, args: randArgs(IF_ARGS[t]) };
    if (rnd() < 0.3) c.not = true;
    r.if.push(c);
  }
  const nd = Math.floor(rnd() * 5);
  for (let i = 0; i < nd; i++) {
    const t = pick(Object.keys(DO_ARGS));
    r.do.push({ type: t, args: randArgs(DO_ARGS[t]) });
  }
  if (rnd() < 0.3) r.once = true;
  if (rnd() < 0.15) r.enabled = false;
  if (rnd() < 0.5) r.id = 'rule' + Math.floor(rnd() * 100);
  return r;
}
const noIds = (rules) => rules.map((r) => { const c = Object.assign({}, r); delete c.id; return c; });

test('spec examples parse', () => {
  const src = [
    '// comment line',
    '# another comment',
    '',
    'when touch crystal once',
    '  if score >= 3 and not has key gold',
    '  do say "hi \\"you\\""; add coins $bonus; give key gold; spawn coin 2 3; move @g 1 0; goto next',
    'when touch #abc do remove',
    'when touch @gate do open @gate',
    'when tick 2 do wait 1; remove',
    'when press attack if near slime 2 and scene abc do startTimer t1 5',
    'when score >= 5 do win',
    'when var coins >= 3 if has item gem 2 and chance 0.5 do sound coin',
    'when timer t1 do score 1 // trailing comment',
    'when switch @lever do toggle @door',
    'when start do set coins 0 add coins -2.5',
  ].join('\n');
  const r = parseSoulScript(src);
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  assert.equal(r.rules.length, 10);
  const first = r.rules[0];
  assert.deepEqual(first.when, { type: 'touch', args: { kind: 'crystal' } });
  assert.equal(first.once, true);
  assert.deepEqual(first.if, [{ type: 'score', args: { op: '>=', value: 3 } }, { type: 'has', args: { key: 'gold', n: 1 }, not: true }]);
  assert.deepEqual(first.do.map((d) => d.type), ['say', 'add', 'give', 'spawn', 'move', 'goto']);
  assert.equal(first.do[0].args.text, 'hi "you"');
  assert.deepEqual(first.do[1].args, { var: 'coins', value: { var: 'bonus' } });
  assert.deepEqual(first.do[3].args, { kind: 'coin', x: 2, z: 3 });
  assert.deepEqual(first.do[4].args, { group: 'g', dx: 1, dz: 0 });
  assert.deepEqual(r.rules[1].when.args, { id: 'abc' });
  assert.deepEqual(r.rules[2].when.args, { group: 'gate' });
  assert.deepEqual(r.rules[4].if[1], { type: 'sceneIs', args: { id: 'abc' } });
  assert.deepEqual(r.rules[6].if[0], { type: 'has', args: { item: 'gem', n: 2 } });
  assert.deepEqual(r.rules[9].do, [{ type: 'set', args: { var: 'coins', value: 0 } }, { type: 'add', args: { var: 'coins', value: -2.5 } }]);
});

test('zh-CN keywords accepted in either lang, even glued', () => {
  const a = parseSoulScript('当 touch crystal 如果 非 has 钥匙 gold 且 score > 1 做 say "你好"；shake');
  const b = parseSoulScript('when touch crystal if not has key gold and score > 1 do say "你好"; shake', { lang: 'zh-CN' });
  const c = parseSoulScript('当touch crystal 如果非has key gold 且score > 1 做say “你好” ; shake');
  assert.deepEqual(a.errors, []);
  assert.deepEqual(noIds(a.rules), noIds(b.rules));
  assert.deepEqual(c.errors, []);
  assert.deepEqual(noIds(c.rules), noIds(a.rules));
});

test('parse errors carry correct line/col and keys; good rules survive', () => {
  const src = [
    'hello there', // 1
    'when start do say "ok"', // 2
    'when bogus 1', // 3
    'when tick two do shake', // 4
    'when touch dragon', // 5
    '  do say "fine"', // 6
    'when press jump do shake', // 7
    'when var 9x > 1 do win', // 8
    'when score >= 1 do give key pink', // 9
    'when start do say "never closed', // 10
    'when lose do shake', // 11
    'when start do teleport', // 12
    'when start do sound nope', // 13
    'when start if near x do win', // 14
    'when win do shake extra', // 15
    'when start do move 1 2', // 16
    'when start do score x', // 17
    'when hurt do lose', // 18
  ].join('\n');
  const r = parseSoulScript(src);
  const got = r.errors.map((e) => [e.line, e.key]);
  assert.deepEqual(got, [
    [10, 'logic.err.unterminatedString'],
    [1, 'logic.err.expectedWhen'],
    [3, 'logic.err.unknownWhen'],
    [4, 'logic.err.expectedNumber'],
    [5, 'logic.err.unknownKind'],
    [7, 'logic.err.unknownButton'],
    [8, 'logic.err.badName'],
    [9, 'logic.err.unknownKey'],
    [12, 'logic.err.unknownDo'],
    [13, 'logic.err.unknownSound'],
    [14, 'logic.err.unknownKind'],
    [15, 'logic.err.unexpected'],
    [16, 'logic.err.expectedGroup'],
    [17, 'logic.err.expectedValue'],
  ]);
  assert.equal(r.ok, false);
  const e3 = r.errors.find((e) => e.line === 3);
  assert.equal(e3.col, 6);
  assert.equal(e3.params.word, 'bogus');
  // good rules on lines 2, 10 (string recovered), 11 and 18 kept
  assert.deepEqual(r.rules.map((x) => x.when.type), ['start', 'start', 'lose', 'hurt']);
  assert.equal(r.rules[1].do[0].args.text, 'never closed');
});

test('caps: input bytes, rules per scene, conds and actions per rule', () => {
  const big = 'when start do say "' + 'x'.repeat(LIMITS.soulScriptBytes) + '"';
  const r = parseSoulScript(big);
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].key, 'logic.err.tooLong');
  const many = Array.from({ length: 100 }, () => 'when start do shake').join('\n');
  const m = parseSoulScript(many);
  assert.equal(m.rules.length, LIMITS.rulesPerScene);
  assert.equal(m.errors.length, 1);
  assert.equal(m.errors[0].key, 'logic.err.tooManyRules');
  assert.equal(m.errors[0].line, LIMITS.rulesPerScene + 1);
  const conds = 'when start if ' + Array.from({ length: 12 }, () => 'chance 0.5').join(' and ') + ' do ' + Array.from({ length: 20 }, () => 'shake').join('; ');
  const c = parseSoulScript(conds);
  assert.equal(c.rules[0].if.length, LIMITS.condsPerRule);
  assert.equal(c.rules[0].do.length, LIMITS.actionsPerRule);
  assert.deepEqual(c.errors.map((e) => e.key), ['logic.err.tooManyConds', 'logic.err.tooManyActions']);
});

test('round trip invariant: parse(print(r)) == validateRules(r) minus ids (en + zh, 600 generated rules)', () => {
  for (let i = 0; i < 600; i++) {
    const raw = randRule();
    const want = noIds(validateRules([raw]));
    for (const lang of ['en', 'zh-CN']) {
      const text = printSoulScript([raw], { lang });
      const got = parseSoulScript(text, { lang });
      assert.deepEqual(got.errors, [], text);
      assert.deepEqual(noIds(got.rules), want, text);
    }
  }
  // batches, also crossing languages
  for (let i = 0; i < 40; i++) {
    const raws = Array.from({ length: 1 + Math.floor(rnd() * 10) }, randRule);
    const want = noIds(validateRules(raws));
    const zh = printSoulScript(raws, { lang: 'zh-CN' });
    const got = parseSoulScript(zh, { lang: 'en' });
    assert.ok(got.ok, zh);
    assert.deepEqual(noIds(got.rules), want);
    assert.equal(printSoulScript(got.rules), printSoulScript(raws));
  }
});

test('print is stable and readable', () => {
  const rules = [
    { when: { type: 'touch', args: { kind: 'crystal' } }, if: [{ type: 'has', args: { key: 'gold' }, not: true }], do: [{ type: 'say', args: { text: 'hi' } }, { type: 'give', args: { item: 'gem', n: 2 } }], once: true },
    { when: { type: 'start', args: {} }, if: [], do: [], enabled: false },
  ];
  assert.equal(printSoulScript(rules), 'when touch crystal once\n  if not has key gold\n  do say "hi"; give item gem 2\n\nwhen start off\n');
  assert.equal(printSoulScript(rules, { lang: 'zh-CN' }), '当 touch crystal 一次\n  如果 非 has 钥匙 gold\n  做 say "hi"; give 物品 gem 2\n\n当 start 停用\n');
  assert.equal(printSoulScript(null), '');
  assert.equal(printSoulScript('junk'), '');
});

test('prototype-ish names and stray curly quotes are safe', () => {
  const r = parseSoulScript('when var __proto__ > 1 do add constructor 1\nwhen __proto__\nwhen touch toString do win\n” when start do shake');
  assert.deepEqual(r.errors.map((e) => e.key).sort(), ['logic.err.badName', 'logic.err.unexpected', 'logic.err.unknownKind', 'logic.err.unknownWhen']);
  assert.equal(r.rules.length, 1);
  assert.deepEqual(validateRules([{ id: '__proto__', when: { type: 'start' } }, { id: '__proto__', when: { type: 'start' } }]).map((x) => x.id), ['__proto__', 'r1']);
});

test('fuzz: 500 random strings and token soups never throw', () => {
  const frag = ['when', 'if', 'do', 'and', 'not', '当', '如果', '做', '且', '非', 'touch', 'tick', 'say', 'score', 'var', 'has', 'key', 'item', 'gold', '>=', '==', '!', '!=', '<', '"', '“', '”', '\\', ';', '；', '#', '#id', '@', '@g', '$', '$v', '-', '1e', '1e999', '.5', '-0', 'NaN', 'Infinity', '\n', '\t', ' ', '//', 'once', 'off', 'spawn', 'coin', 'move', 'wait', 'goto', 'next', '\u0000', '\ud800', '🙂', '__proto__', 'constructor', 'toString'];
  for (let i = 0; i < 500; i++) {
    let s;
    if (i % 2) {
      s = '';
      const n = Math.floor(rnd() * 200);
      for (let k = 0; k < n; k++) s += String.fromCharCode(Math.floor(rnd() * (rnd() < 0.8 ? 128 : 0xffff)));
    } else {
      s = Array.from({ length: Math.floor(rnd() * 60) }, () => pick(frag)).join(rnd() < 0.5 ? ' ' : '');
    }
    const r = parseSoulScript(s);
    assert.equal(typeof r.ok, 'boolean');
    assert.ok(Array.isArray(r.rules) && Array.isArray(r.errors));
    for (const e of r.errors) {
      assert.ok(e.line >= 1 && e.col >= 1 && /^logic\.err\.\w+$/.test(e.key), JSON.stringify(e));
      assert.notEqual(e.key, 'logic.err.internal', JSON.stringify(s));
    }
    // whatever parsed must round trip
    assert.deepEqual(noIds(parseSoulScript(printSoulScript(r.rules)).rules), noIds(r.rules));
  }
  for (const bad of [null, undefined, 42, {}, [], { toString() { throw new Error('x'); } }]) {
    const r = parseSoulScript(bad);
    assert.equal(typeof r.ok, 'boolean');
  }
});

test('word scanner stops cleanly before // comments outside strings while preserving // inside strings', () => {
  const r = parseSoulScript('when touch crystal//inline comment without space\ndo say "keep // inside"//trailing comment');
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 0);
  assert.equal(r.rules.length, 1);
  assert.equal(r.rules[0].when.args.kind, 'crystal');
  assert.equal(r.rules[0].do[0].args.text, 'keep // inside');
});
