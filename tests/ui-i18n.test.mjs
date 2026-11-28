// UI i18n checks: dictionaries (src/i18n/*.js DICT exports + src/i18n.js), runtime API and t('literal.key') call sites.
// Run:  node --test tests/ui-i18n.test.mjs
// If src/i18n.js does not exist yet, the runtime/API tests are skipped; catalog coverage tests always run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BANNED_MODERATION_TERMS, LANGS } from '../src/contracts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const abs = rel => path.join(ROOT, rel);
const LANG_LIST = Array.from(LANGS); // ['en','zh-CN']
const [EN, ZH] = LANG_LIST;

// ---------------------------------------------------------------- load
const i18nPath = abs('src/i18n.js');
const HAVE_I18N = fs.existsSync(i18nPath);
const loadErrors = [];
let i18n = null;
if (HAVE_I18N) {
  try { i18n = await import(pathToFileURL(i18nPath).href); } catch (e) { loadErrors.push('src/i18n.js: ' + (e && e.message)); }
}

const dictFiles = fs.existsSync(abs('src/i18n'))
  ? fs.readdirSync(abs('src/i18n')).filter(f => f.endsWith('.js')).sort().map(f => 'src/i18n/' + f)
  : [];
const fileDicts = []; // [{rel, DICT}]
for (const rel of dictFiles) {
  try {
    const mod = await import(pathToFileURL(abs(rel)).href);
    if (mod.DICT) fileDicts.push({ rel, DICT: mod.DICT });
  } catch (e) { loadErrors.push(rel + ': ' + (e && e.message)); }
}
if (i18n && typeof i18n.registerDict === 'function') for (const d of fileDicts) i18n.registerDict(d.DICT);

// values straight from the DICT files (merged)
const fileValues = { [EN]: {}, [ZH]: {} };
for (const { DICT } of fileDicts) for (const lang of LANG_LIST) Object.assign(fileValues[lang], DICT[lang] || {});

function snapshotKeys() {
  const out = { [EN]: new Set(), [ZH]: new Set() };
  if (i18n && typeof i18n.allKeys === 'function') {
    const k = i18n.allKeys();
    for (const lang of LANG_LIST) for (const key of (k[lang] || [])) out[lang].add(key);
  } else {
    for (const lang of LANG_LIST) for (const key of Object.keys(fileValues[lang])) out[lang].add(key);
  }
  return out;
}
const KEYS = snapshotKeys(); // snapshot BEFORE any test registers temporary keys

function valueOf(lang, key) {
  if (Object.prototype.hasOwnProperty.call(fileValues[lang], key)) return fileValues[lang][key];
  if (i18n && typeof i18n.t === 'function' && typeof i18n.setLang === 'function') {
    const prev = i18n.getLang();
    i18n.setLang(lang);
    const v = i18n.t(key);
    i18n.setLang(prev);
    return v === key ? undefined : v;
  }
  return undefined;
}

function fail(rule, items) {
  if (!items.length) return;
  const more = items.length > 15 ? `\n  ... and ${items.length - 15} more` : '';
  assert.fail(`${rule}: ${items.length} problem(s)\n  ${items.slice(0, 15).join('\n  ')}${more}`);
}
const placeholders = s => Array.from(new Set((String(s).match(/\{[A-Za-z_][\w]*\}/g) || []))).sort().join(',');

// same banned-term rule as ui-lint (ASCII terms need word-ish boundaries so "Demon" is fine; case-sensitive)
function bannedIn(text) {
  const out = [];
  for (const term of BANNED_MODERATION_TERMS) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      from = at + term.length;
      if (/^[\x20-\x7e]+$/.test(term) && (/[A-Za-z]/.test(text[at - 1] || '') || /[a-z]/.test(text[at + term.length] || ''))) continue;
      out.push(term);
    }
  }
  return out;
}

test('load: src/i18n.js and src/i18n/*.js import without errors', () => { fail('import errors', loadErrors); });

// ---------------------------------------------------------------- catalog coverage (ui-catalog.js)
const catalogPath = abs('src/i18n/ui-catalog.js');
let catalog = null;
if (fs.existsSync(catalogPath)) { try { catalog = await import(pathToFileURL(catalogPath).href); } catch (e) { loadErrors.push('src/i18n/ui-catalog.js: ' + (e && e.message)); } }

test('ui-catalog: DICT has en + zh-CN and covers every catalog id', { skip: !catalog && 'no ui-catalog.js' }, () => {
  const problems = [];
  for (const lang of LANG_LIST) if (!catalog.DICT[lang]) problems.push('DICT missing language ' + lang);
  for (const key of catalog.catalogKeys()) {
    for (const lang of LANG_LIST) if (!catalog.DICT[lang] || typeof catalog.DICT[lang][key] !== 'string') problems.push(`${lang} missing ${key}`);
  }
  fail('catalog coverage', problems);
  const ids = catalog.catalogIds();
  assert.equal(ids.kind.length, 43);
  assert.equal(ids.beh.length, 42);
  for (const g of ['kind', 'beh', 'tile', 'shape', 'theme', 'weather', 'cam', 'keycolor', 'cat']) assert.ok(ids[g] && ids[g].length > 0, 'catalogIds().' + g);
});

test('ui-catalog: no stray keys (every key maps to a catalog id)', { skip: !catalog && 'no ui-catalog.js' }, () => {
  const known = new Set(catalog.catalogKeys());
  const stray = [];
  for (const lang of LANG_LIST) for (const key of Object.keys(catalog.DICT[lang])) if (!known.has(key)) stray.push(`${lang} ${key}`);
  fail('stray catalog keys', stray);
});

test('ui-catalog: v1 English wording matches src/model.js; behavior hints <= 40 chars', { skip: !catalog && 'no ui-catalog.js' }, async () => {
  const model = await import(pathToFileURL(abs('src/model.js')).href);
  const problems = [];
  for (const [id, b] of Object.entries(model.BEHAVIORS)) {
    if (catalog.DICT[EN]['beh.' + id + '.name'] !== b.name) problems.push(`beh.${id}.name en "${catalog.DICT[EN]['beh.' + id + '.name']}" != model.js "${b.name}"`);
    if (catalog.DICT[EN]['beh.' + id + '.hint'] !== b.hint) problems.push(`beh.${id}.hint en differs from model.js`);
  }
  for (const [id, c] of Object.entries(model.CAMERA_PRESETS)) {
    if (catalog.DICT[EN]['cam.' + id] !== c.name) problems.push(`cam.${id} en "${catalog.DICT[EN]['cam.' + id]}" != model.js "${c.name}"`);
    if (!catalogCamIds().includes(id)) problems.push(`cam.${id} not in catalogIds().cam`);
  }
  for (const lang of LANG_LIST) {
    for (const [key, v] of Object.entries(catalog.DICT[lang])) {
      if (key.endsWith('.hint') && Array.from(v).length > 40) problems.push(`${lang} ${key} is ${Array.from(v).length} chars`);
    }
  }
  fail('v1 wording / hint length', problems);
  function catalogCamIds() { return catalog.catalogIds().cam; }
});

test('ui-catalog: zh-CN values contain Chinese, en values do not', { skip: !catalog && 'no ui-catalog.js' }, () => {
  const problems = [];
  const han = /[\u4e00-\u9fff]/;
  for (const [key, v] of Object.entries(catalog.DICT[ZH])) {
    if (key.startsWith('beh.') && key.endsWith('.hint') && v === catalog.DICT[EN][key]) continue;
    if (!han.test(v) && !/^[A-Za-z0-9 ·]+$/.test(v)) problems.push(`zh-CN ${key} "${v}" has no Chinese`);
  }
  for (const [key, v] of Object.entries(catalog.DICT[EN])) if (han.test(v)) problems.push(`en ${key} "${v}" contains Chinese`);
  fail('language sanity', problems);
});

// ---------------------------------------------------------------- dictionaries
test('dict: en and zh-CN have identical key sets', () => {
  const problems = [];
  for (const k of KEYS[EN]) if (!KEYS[ZH].has(k)) problems.push(`missing in zh-CN: ${k}`);
  for (const k of KEYS[ZH]) if (!KEYS[EN].has(k)) problems.push(`missing in en: ${k}`);
  fail('key sets', problems);
});

test('dict: no empty / non-string values', () => {
  const problems = [];
  for (const lang of LANG_LIST) {
    for (const key of KEYS[lang]) {
      const v = valueOf(lang, key);
      if (typeof v !== 'string' || !v.trim()) problems.push(`${lang} ${key} is empty or not a string`);
    }
  }
  fail('empty values', problems);
});

test('dict: {placeholders} match between en and zh-CN', () => {
  const problems = [];
  for (const key of KEYS[EN]) {
    if (!KEYS[ZH].has(key)) continue;
    const a = placeholders(valueOf(EN, key));
    const b = placeholders(valueOf(ZH, key));
    if (a !== b) problems.push(`${key}: en {${a}} vs zh-CN {${b}}`);
  }
  fail('placeholders', problems);
});

test('dict: no banned moderation terms in any value', () => {
  const problems = [];
  for (const lang of LANG_LIST) {
    for (const key of KEYS[lang]) {
      const v = valueOf(lang, key);
      if (typeof v !== 'string') continue;
      for (const term of bannedIn(v)) problems.push(`${lang} ${key}: "${term}" in "${v}"`);
    }
  }
  fail('banned terms', problems);
});

// ---------------------------------------------------------------- runtime API (needs src/i18n.js)
const apiSkip = (!HAVE_I18N && 'src/i18n.js not written yet') || (!i18n && 'src/i18n.js failed to load (see load test)');

test('api: t() interpolates, falls back to en then to the key', { skip: apiSkip }, () => {
  const { t, setLang, getLang, registerDict } = i18n;
  const prev = getLang();
  try {
    registerDict({ [EN]: { '__t.param': 'Hi {name}!', '__t.onlyen': 'only english' }, [ZH]: { '__t.param': '你好 {name}!' } });
    setLang(EN);
    assert.equal(t('__t.param', { name: 'Z' }), 'Hi Z!');
    assert.equal(t('__t.onlyen'), 'only english');
    setLang(ZH);
    assert.equal(t('__t.param', { name: 'Z' }), '你好 Z!');
    assert.equal(t('__t.onlyen'), 'only english', 'zh-CN falls back to en');
    assert.equal(t('__t.nowhere.at.all'), '__t.nowhere.at.all', 'unknown key returns the key');
    setLang(EN);
    assert.equal(t('__t.nowhere.at.all'), '__t.nowhere.at.all');
  } finally { setLang(prev); }
});

test('api: tn() honors the current language', { skip: apiSkip }, () => {
  const { tn, setLang, getLang } = i18n;
  const prev = getLang();
  try {
    setLang(EN);
    assert.equal(tn({ en: 'a', 'zh-CN': 'b' }), 'a');
    setLang(ZH);
    assert.equal(tn({ en: 'a', 'zh-CN': 'b' }), 'b');
    assert.equal(tn({ en: 'a' }), 'a', 'missing zh-CN falls back to en');
  } finally { setLang(prev); }
});

test('api: setLang / toggleLang / onLang', { skip: apiSkip }, () => {
  const { setLang, getLang, toggleLang, onLang } = i18n;
  const prev = getLang();
  try {
    setLang(EN);
    assert.equal(getLang(), EN);
    const seen = [];
    const off = onLang(l => seen.push(l));
    setLang(ZH);
    assert.equal(getLang(), ZH);
    assert.ok(seen.includes(ZH), 'onLang callback fires with the new language');
    toggleLang();
    assert.equal(getLang(), EN);
    toggleLang();
    assert.equal(getLang(), ZH);
    if (typeof off === 'function') {
      off();
      const n = seen.length;
      setLang(EN);
      assert.equal(seen.length, n, 'unsubscribe stops callbacks');
    }
  } finally { setLang(prev); }
});

test('api: allKeys() is exported and includes every catalog key', { skip: apiSkip }, () => {
  assert.equal(typeof i18n.allKeys, 'function', 'src/i18n.js must export allKeys()');
  if (!catalog) return;
  const problems = [];
  for (const key of catalog.catalogKeys()) for (const lang of LANG_LIST) if (!KEYS[lang].has(key)) problems.push(`${lang} ${key} not registered in i18n`);
  fail('catalog registered', problems);
});

// ---------------------------------------------------------------- call-site scan
const SCAN_FILES = ['src/app.js', 'src/workbench.js', 'src/storage.js', 'src/export-file.js', 'src/i18n.js', ...dictFiles, ...(fs.existsSync(abs('src/ui')) ? fs.readdirSync(abs('src/ui')).filter(f => f.endsWith('.js')).sort().map(f => 'src/ui/' + f) : [])]
  .filter(rel => fs.existsSync(abs(rel)));

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\'"`])\/\/[^\n]*/g, (m, p) => p);
}
const lineAt = (text, idx) => text.slice(0, idx).split('\n').length;

test("call sites: every t('literal.key') refers to an existing key", () => {
  const problems = [];
  const CALL = /(?<![\w$])t\(\s*(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1/g;
  const PREFIX = /(?<![\w$])t\(\s*(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)*\.)(?:\1\s*\+|\$\{)/g;
  for (const rel of SCAN_FILES) {
    const text = stripComments(fs.readFileSync(abs(rel), 'utf8'));
    let m;
    while ((m = CALL.exec(text))) {
      if (!KEYS[EN].has(m[2])) problems.push(`${rel}:${lineAt(text, m.index)}  t('${m[2]}') has no en entry`);
      else if (!KEYS[ZH].has(m[2])) problems.push(`${rel}:${lineAt(text, m.index)}  t('${m[2]}') has no zh-CN entry`);
    }
    while ((m = PREFIX.exec(text))) {
      const prefix = m[2];
      if (!Array.from(KEYS[EN]).some(k => k.startsWith(prefix))) problems.push(`${rel}:${lineAt(text, m.index)}  dynamic t('${prefix}…') matches no key`);
    }
  }
  fail('t() call sites', problems);
});

test('Phase 1: RedNote lang preference reads/writes platform storage cache without touching localStorage', async () => {
  if (!HAVE_I18N) return;
  const { XHS_STORAGE_KEYS, getPlatform, registerPlatform } = await import('../src/contracts.js');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevPlatform = getPlatform();
  const prevLang = i18n.getLang();
  const mem = new Map();
  let lsCalls = 0;

  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { xhs: { miniTool: {} } },
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem() { lsCalls += 1; throw new Error('localStorage blocked in RedNote >=9.46'); },
        setItem() { lsCalls += 1; throw new Error('localStorage blocked in RedNote >=9.46'); },
      },
    });
    registerPlatform({
      storage: {
        getCached: (k) => (mem.has(k) ? mem.get(k) : null),
        setItemCachedSync: (k, v) => { mem.set(k, v); return true; },
      },
    });

    i18n.setLang('en');
    assert.equal(mem.get(XHS_STORAGE_KEYS.LANG), 'en');
    assert.equal(i18n.detectLang(), 'en');
    assert.equal(lsCalls, 0, 'Must never touch localStorage inside RedNote');
  } finally {
    if (prevPlatform.storage) registerPlatform({ storage: prevPlatform.storage });
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else delete globalThis.window;
    if (prevLs) Object.defineProperty(globalThis, 'localStorage', prevLs);
    else delete globalThis.localStorage;
    i18n.setLang(prevLang, { persist: false, silent: true });
  }
});

