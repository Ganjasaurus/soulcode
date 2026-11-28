// UI lint: static rules for UI-owned sources (RedNote WebView = Chrome 61-ish, offline, no forms, no moderation-sensitive words).
// Run:  node --test tests/ui-lint.test.mjs
// Every rule is a separate test(); failures list the first 15 hits as file:line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BANNED_MODERATION_TERMS } from '../src/contracts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------- tokenizer
// Splits JS source into three same-length views (newlines preserved so offsets/lines line up):
//   noComments : comments blanked, everything else intact
//   code       : comments AND string/template/regex contents blanked (quotes kept)
//   strings    : only string/template-text contents kept, all else blanked
// plus `literals`: [{text, start}] each string literal (template `${}` replaced by \u0001).
export function tokenizeJs(src) {
  const n = src.length;
  const nc = src.split('');
  const code = src.split('');
  const str = src.split('');
  const literals = [];
  const blank = (arr, i) => { if (arr[i] !== '\n' && arr[i] !== '\r') arr[i] = ' '; };
  const stack = []; // templates currently inside a ${ } expression: {depth, tpl}
  let i = 0;
  let prevSig = ''; // last significant (non-space) code char, for regex detection
  let prevWord = '';
  const regexAllowed = () => prevSig === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prevSig) || ['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new'].includes(prevWord);
  function readString(quote) {
    const start = i;
    blank(str, i);
    i++;
    let text = '';
    while (i < n && src[i] !== quote) {
      if (src[i] === '\\') { text += src[i]; blank(code, i); i++; if (i < n) { text += src[i]; blank(code, i); i++; } continue; }
      if (src[i] === '\n') break; // unterminated
      text += src[i]; blank(code, i); i++;
    }
    blank(str, i);
    literals.push({ text, start: start + 1 });
    i++;
  }
  // reads template text from i; returns 'expr' when stopped at a ${ (template stays open), else 'done'
  function readTemplate(tpl) {
    while (i < n) {
      const c = src[i];
      if (c === '\\') { tpl.text += c; blank(code, i); i++; if (i < n) { tpl.text += src[i]; blank(code, i); i++; } continue; }
      if (c === '`') { blank(str, i); literals.push(tpl); i++; return 'done'; }
      if (c === '$' && src[i + 1] === '{') {
        blank(str, i); blank(str, i + 1); tpl.text += '\u0001'; i += 2; stack.push({ depth: 1, tpl });
        return 'expr';
      }
      tpl.text += c; blank(code, i); i++;
    }
    literals.push(tpl);
    return 'done';
  }
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { blank(nc, i); blank(code, i); blank(str, i); i++; }
      continue;
    }
    if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { blank(nc, i); blank(code, i); blank(str, i); i++; }
      for (let k = 0; k < 2 && i < n; k++) { blank(nc, i); blank(code, i); blank(str, i); i++; }
      continue;
    }
    if (c === '"' || c === "'") { // string
      for (let k = i; k <= i; k++) blank(str, k);
      readString(c);
      prevSig = c; prevWord = '';
      continue;
    }
    if (c === '`') {
      blank(str, i); i++;
      const r = readTemplate({ text: '', start: i });
      if (r !== 'expr') { prevSig = '`'; prevWord = ''; }
      continue;
    }
    if (stack.length) {
      if (c === '{') stack[stack.length - 1].depth++;
      else if (c === '}') {
        stack[stack.length - 1].depth--;
        if (stack[stack.length - 1].depth === 0) { const tpl = stack.pop().tpl; blank(str, i); i++; const r = readTemplate(tpl); if (r !== 'expr') { prevSig = '`'; prevWord = ''; } continue; }
      }
    }
    if (c === '/' && regexAllowed()) { // regex literal
      let k = i + 1; let inClass = false; let ok = false;
      while (k < n && src[k] !== '\n') {
        if (src[k] === '\\') { k += 2; continue; }
        if (src[k] === '[') inClass = true; else if (src[k] === ']') inClass = false;
        else if (src[k] === '/' && !inClass) { ok = true; break; }
        k++;
      }
      if (ok) {
        for (let m = i + 1; m < k; m++) { blank(code, m); blank(str, m); }
        blank(str, i); blank(str, k);
        i = k + 1;
        while (i < n && /[a-z]/i.test(src[i])) { blank(str, i); i++; }
        prevSig = '/'; prevWord = '';
        continue;
      }
    }
    if (/\s/.test(c)) { blank(str, i); i++; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let k = i; while (k < n && /[\w$]/.test(src[k])) k++;
      prevWord = src.slice(i, k); prevSig = 'a';
      for (let m = i; m < k; m++) blank(str, m);
      i = k; continue;
    }
    prevSig = c; prevWord = '';
    blank(str, i); i++;
  }
  return { noComments: nc.join(''), code: code.join(''), strings: str.join(''), literals };
}

export function stripCss(src) { return src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')); }
export function stripHtmlComments(src) { return stripCss(src).replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' ')); }

export function lineOf(text, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// ---------------------------------------------------------------- rule helpers (pure; self-tested below)
// 8-digit / 4-digit hex colours (#RRGGBBAA, #RGBA). Preceded by ':' ',' '(' whitespace or quote; not a selector `#abcd {`.
export const HEX_ALPHA_RE = /(?<=[:,(\s'"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{4})(?![0-9a-zA-Z_-])(?!\s*\{)/g;

// Chrome-61-unsafe CSS tokens: [id, regex]
export const CSS_BAN = [
  ['inset shorthand', /(?<![\w-])inset\s*:/g],
  ['aspect-ratio', /aspect-ratio/g],
  ['min()', /(?<![\w.$-])min\(\s*(?![a-z]{1,2}\))/g],
  ['max()', /(?<![\w.$-])max\(\s*(?![a-z]{1,2}\))/g],
  ['clamp()', /(?<![\w.$-])clamp\(\s*(?![a-z]{1,2}\))/g],
  ['dvh', /(?<=[\d.])dvh\b/g], ['svh', /(?<=[\d.])svh\b/g], ['lvh', /(?<=[\d.])lvh\b/g],
  [':is()', /:is\(/g], [':where()', /:where\(/g], [':has()', /:has\(/g],
  ['overflow:clip', /overflow(?:-[xy])?\s*:\s*clip/g],
  ['padding-inline', /padding-inline/g], ['margin-inline', /margin-inline/g]
];

export const JS_BAN = [
  ['replaceAll(', /\breplaceAll\(/g], ['queueMicrotask', /\bqueueMicrotask\b/g], ['globalThis', /\bglobalThis\b/g],
  ['Object.fromEntries', /\bObject\s*\.\s*fromEntries\b/g], ['.flat(', /\.flat\(/g], ['.flatMap(', /\.flatMap\(/g],
  ['structuredClone', /\bstructuredClone\b/g], ['.at(', /\.at\(/g]
];

// Returns offsets of `gap`-ish declarations inside a rule (or declaration list) that also has display:flex/inline-flex.
export function flexGapHits(css) {
  const hits = [];
  let s = css.replace(/\r/g, '');
  const check = (body, base) => {
    if (!/(?:^|[;\s{])display\s*:\s*(?:inline-)?flex\b/.test(body)) return;
    const re = /(?<![\w-])(?:grid-|column-|row-)?gap\s*:/g;
    let m;
    while ((m = re.exec(body))) hits.push(base + m.index);
  };
  const re = /\{([^{}]*)\}/g;
  for (let guard = 0; guard < 20000; guard++) {
    re.lastIndex = 0;
    const m = re.exec(s);
    if (!m) break;
    check(m[1], m.index + 1);
    s = s.slice(0, m.index) + m[0].replace(/[^\n]/g, ' ') + s.slice(m.index + m[0].length);
  }
  // remainder: style="..."-like chunks (split on tag/quote delimiters)
  const chunk = /[^<>"'`]+/g;
  let m;
  while ((m = chunk.exec(s))) check(m[0], m.index);
  return hits;
}

const ASCII_TERM = /^[\x20-\x7e]+$/;
export function bannedHits(text, terms) {
  const hits = [];
  for (const term of terms) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      from = at + term.length;
      if (ASCII_TERM.test(term)) {
        const before = text[at - 1] || '';
        const after = text[at + term.length] || '';
        if (/[A-Za-z]/.test(before) || /[a-z]/.test(after)) continue; // e.g. "Demon", "Betamax" are fine
      }
      hits.push({ term, index: at });
    }
  }
  return hits;
}

// ---------------------------------------------------------------- file loading
const FILE_LIST = ['src/app.js', 'src/workbench.js', 'src/storage.js', 'src/export-file.js', 'src/i18n.js', 'dist/index.html', 'dist/style.css'];
function listDir(dir, ext) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter(f => f.endsWith(ext)).sort().map(f => dir + '/' + f);
}
export function uiFiles() {
  const rel = [...FILE_LIST, ...listDir('src/i18n', '.js'), ...listDir('src/ui', '.js')];
  return rel.filter(r => fs.existsSync(path.join(ROOT, r))).map(r => {
    const raw = fs.readFileSync(path.join(ROOT, r), 'utf8');
    const kind = r.endsWith('.js') ? 'js' : r.endsWith('.css') ? 'css' : 'html';
    const v = kind === 'js' ? tokenizeJs(raw)
      : { noComments: kind === 'css' ? stripCss(raw) : stripHtmlComments(raw), literals: [] };
    if (kind !== 'js') { v.code = v.noComments; v.strings = v.noComments; }
    return { rel: r, kind, raw, ...v };
  });
}
const FILES = uiFiles();
const jsFiles = () => FILES.filter(f => f.kind === 'js');
const byRel = rel => FILES.find(f => f.rel === rel);

function failIfAny(rule, hits) {
  if (!hits.length) return;
  const lines = hits.slice(0, 15).map(h => `  ${h.file}:${h.line}  ${h.msg}`);
  const more = hits.length > 15 ? `\n  ... and ${hits.length - 15} more` : '';
  assert.fail(`${rule}: ${hits.length} violation(s)\n${lines.join('\n')}${more}`);
}

function scan(view, regexes, filter) {
  const hits = [];
  for (const f of FILES) {
    if (filter && !filter(f)) continue;
    const text = view(f);
    for (const [id, re] of regexes) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        hits.push({ file: f.rel, line: lineOf(text, m.index), msg: id });
        if (m[0].length === 0) re.lastIndex++;
      }
    }
  }
  return hits;
}

// CSS-ish text of a file: whole text for css/html, string-literal contents for js.
const cssView = f => (f.kind === 'js' ? f.strings : f.noComments);

// ---------------------------------------------------------------- self-tests of the helpers
test('self-test: HEX_ALPHA_RE flags only 4/8-digit hex colours', () => {
  const pos = ['color:#ff000080;', 'background: #0f08', 'linear-gradient(#fff0,#000)', "x='#11223344'", 'a,#abcd;', '"#AABBCCDD"', 'box-shadow:0 0 4px #00000033'];
  const neg = ['color:#fff;', 'color:#ffffff;', '#asset-input{display:none}', 'a,#dead{x:1}', '&#39;', '&#x27;', 'href="#abcde"', 'color:#abcdef', 'x#abcd', '#toolbar-btn', 'url(#clip)', 'color:#12345', 'c:#abcd-efg'];
  for (const s of pos) { HEX_ALPHA_RE.lastIndex = 0; assert.ok(HEX_ALPHA_RE.test(s), 'should flag: ' + s); }
  for (const s of neg) { HEX_ALPHA_RE.lastIndex = 0; assert.ok(!HEX_ALPHA_RE.test(s), 'should not flag: ' + s); }
});

test('self-test: flexGapHits only flags gap inside flex rules', () => {
  assert.equal(flexGapHits('.a{display:flex;gap:4px}').length, 1);
  assert.equal(flexGapHits('.a{display:inline-flex; gap : 4px}').length, 1);
  assert.equal(flexGapHits('.a{display:flex;column-gap:4px;row-gap:2px}').length, 2);
  assert.equal(flexGapHits('.a{gap:4px;display:flex}').length, 1);
  assert.equal(flexGapHits('@media (max-width:600px){.a{display:flex;gap:4px}}').length, 1);
  assert.equal(flexGapHits('.g{display:grid;gap:4px}').length, 0);
  assert.equal(flexGapHits('.g{display:grid;column-gap:4px;grid-gap:2px}').length, 0);
  assert.equal(flexGapHits('.a{display:flex}.b{gap:3px}').length, 0);
  assert.equal(flexGapHits('<div style="display:flex;gap:4px"></div><div style="gap:1px"></div>').length, 1);
  assert.equal(flexGapHits('<div style="display:flex"></div><div style="gap:1px"></div>').length, 0);
  assert.equal(flexGapHits('.a{display:flex;margin:0 4px 0 0}').length, 0);
  assert.equal(flexGapHits('.a{display:flex;align-gap:1}').length, 0);
});

test('self-test: CSS_BAN regexes', () => {
  const hit = (id, s) => { const re = CSS_BAN.find(r => r[0] === id)[1]; re.lastIndex = 0; return re.test(s); };
  assert.ok(hit('inset shorthand', 'position:absolute;inset:0'));
  assert.ok(!hit('inset shorthand', 'box-shadow:inset 0 0 4px #000'));
  assert.ok(!hit('inset shorthand', 'border-inset:1'));
  assert.ok(hit('aspect-ratio', 'aspect-ratio:1/1'));
  assert.ok(hit('min()', 'width:min(100%,300px)'));
  assert.ok(hit('min()', 'width:calc(min(1px,2px))'));
  assert.ok(!hit('min()', 'Math.min(1,2)'));
  assert.ok(!hit('min()', 'admin(1)'));
  assert.ok(!hit('min()', '@media (min-width:600px)'));
  assert.ok(hit('max()', 'height:max(1px,2px)'));
  assert.ok(hit('clamp()', 'font-size:clamp(1px,2vw,3px)'));
  assert.ok(!hit('clamp()', 'const clamp=(v)=>v; clamp'));
  assert.ok(hit('dvh', 'height:100dvh'));
  assert.ok(!hit('dvh', 'height:100vh'));
  assert.ok(hit('svh', 'height:50svh') && hit('lvh', 'height:50.5lvh'));
  assert.ok(hit(':is()', 'a:is(.b,.c)') && hit(':where()', ':where(a)') && hit(':has()', 'a:has(b)'));
  assert.ok(!hit(':is()', 'this(x)'));
  assert.ok(hit('overflow:clip', 'overflow: clip') && hit('overflow:clip', 'overflow-x:clip'));
  assert.ok(!hit('overflow:clip', 'overflow:hidden'));
  assert.ok(hit('padding-inline', 'padding-inline-start:1px') && hit('margin-inline', 'margin-inline:0'));
});

test('self-test: tokenizer separates comments, strings and code', () => {
  const src = "const a = 'x // y'; // fetch(1)\n/* globalThis */ const b = `t ${ fn('in') } u`; const r = /'\\//g; const c = a / 2 / 3;\nfoo.at(0)";
  const t = tokenizeJs(src);
  assert.equal(t.noComments.length, src.length);
  assert.ok(!t.noComments.includes('fetch(1)') && !t.noComments.includes('globalThis'));
  assert.ok(t.noComments.includes("'x // y'"));
  assert.ok(!t.code.includes('x // y') && t.code.includes('fn(') && t.code.includes('.at(0)'));
  assert.ok(t.strings.includes('x // y') && t.strings.includes('t ') && t.strings.includes(' u') && t.strings.includes('in'));
  assert.ok(!t.strings.includes('fn'));
  assert.ok(t.literals.some(l => l.text === 't \u0001 u'));
  assert.equal((t.noComments.match(/\n/g) || []).length, 2);
  // template text with a comment-like url
  const t2 = tokenizeJs("const u = `http://x` + 1; // c");
  assert.ok(t2.strings.includes('http://x') && !t2.noComments.includes('// c'));
});

test('self-test: bannedHits word rules', () => {
  const terms = ['Beta', 'Demo', '内测'];
  assert.equal(bannedHits('Join the Beta now', terms).length, 1);
  assert.equal(bannedHits('Demo mode', terms).length, 1);
  assert.equal(bannedHits('Demonstrate a Demon, Betamax', terms).length, 0);
  assert.equal(bannedHits('限时内测中', terms).length, 1);
  assert.equal(bannedHits('beta demo', terms).length, 0); // case-sensitive
  assert.equal(bannedHits('(Beta)', terms).length, 1);
});

// ---------------------------------------------------------------- (a) network APIs
test('(a) no fetch( / XMLHttpRequest in JS', () => {
  failIfAny('(a)', scan(f => f.code, [['fetch(', /\bfetch\s*\(/g], ['XMLHttpRequest', /\bXMLHttpRequest\b/g]], f => f.kind === 'js'));
});

// ---------------------------------------------------------------- (b) forms
test('(b) no <form anywhere', () => {
  failIfAny('(b)', scan(f => f.noComments, [['<form', /<form\b/gi]]));
});

// ---------------------------------------------------------------- (c) alpha hex colours
test('(c) no #RRGGBBAA / #RGBA hex colours', () => {
  failIfAny('(c)', scan(f => f.noComments, [['alpha hex colour (use rgba())', HEX_ALPHA_RE]]));
});

// ---------------------------------------------------------------- (d) flex gap
test('(d) no gap in display:flex rules (grid gap is fine)', () => {
  const hits = [];
  for (const f of FILES) {
    if (f.kind === 'js') {
      for (const lit of f.literals) {
        for (const off of flexGapHits(lit.text)) hits.push({ file: f.rel, line: lineOf(f.noComments, lit.start) + (lit.text.slice(0, off).match(/\n/g) || []).length, msg: 'gap in flex container (use margins)' });
      }
    } else {
      for (const off of flexGapHits(f.noComments)) hits.push({ file: f.rel, line: lineOf(f.noComments, off), msg: 'gap in flex container (use margins)' });
    }
  }
  failIfAny('(d)', hits);
});

// ---------------------------------------------------------------- (e) unsupported CSS
test('(e) no Chrome-61-unsafe CSS (inset, aspect-ratio, min()/max()/clamp(), dvh/svh/lvh, :is/:where/:has, overflow:clip, *-inline)', () => {
  failIfAny('(e)', scan(cssView, CSS_BAN));
});

// ---------------------------------------------------------------- (f) absolute URLs
test('(f) no http:// or https:// in UI files', () => {
  failIfAny('(f)', scan(f => f.noComments, [['absolute URL', /https?:\/\//gi]]));
});

// ---------------------------------------------------------------- (g) JS APIs
test('(g) no post-Chrome-61 JS APIs', () => {
  const hits = scan(f => f.code, JS_BAN, f => f.kind === 'js');
  for (const f of jsFiles()) {
    const codeLines = f.code.split('\n');
    const ncLines = f.noComments.split('\n');
    codeLines.forEach((ln, i) => {
      if (/\bResizeObserver\b/.test(ln) && !/typeof\s+(?:window\.|self\.)?ResizeObserver/.test(ncLines[i])) hits.push({ file: f.rel, line: i + 1, msg: 'ResizeObserver without typeof guard on the same line' });
      if (/\bnew\s+AbortController\b/.test(ln) && !/typeof\s+(?:window\.|self\.)?AbortController/.test(ncLines[i])) hits.push({ file: f.rel, line: i + 1, msg: 'new AbortController without typeof guard on the same line' });
    });
  }
  hits.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  failIfAny('(g)', hits);
});

// ---------------------------------------------------------------- (h) banned moderation terms
test('(h) no banned moderation terms in index.html text, i18n strings, src/ui strings', () => {
  const hits = [];
  const terms = Array.from(BANNED_MODERATION_TERMS);
  for (const f of FILES) {
    let text;
    if (f.rel === 'dist/index.html') text = f.noComments;
    else if (f.kind === 'js' && (f.rel === 'src/i18n.js' || f.rel.startsWith('src/i18n/') || f.rel.startsWith('src/ui/'))) text = f.strings;
    else continue;
    for (const h of bannedHits(text, terms)) hits.push({ file: f.rel, line: lineOf(text, h.index), msg: `banned term "${h.term}"` });
  }
  failIfAny('(h)', hits);
});

// ---------------------------------------------------------------- (i) index.html structure
test('(i) index.html: no inline handlers, no inline/module scripts, no <a href="./"> / <a download>', () => {
  const f = byRel('dist/index.html');
  if (!f) return;
  const t = f.noComments;
  const hits = [];
  const add = (re, msg) => { re.lastIndex = 0; let m; while ((m = re.exec(t))) hits.push({ file: f.rel, line: lineOf(t, m.index), msg }); };
  add(/<[a-zA-Z][^>]*\s(on[a-z]+)\s*=/g, 'inline event-handler attribute');
  add(/\shref\s*=\s*["']\s*javascript:/gi, 'javascript: URL');
  add(/<a\b[^>]*\bhref\s*=\s*["']\.\/?["']/gi, '<a href="./"> (use a button)');
  add(/<a\b[^>]*\sdownload\b/gi, '<a download> (use export-file.js)');
  const sre = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = sre.exec(t))) {
    const attrs = m[1];
    const line = lineOf(t, m.index);
    if (m[2].trim()) hits.push({ file: f.rel, line, msg: 'inline <script> body' });
    if (!/\bsrc\s*=/.test(attrs)) { if (!m[2].trim()) hits.push({ file: f.rel, line, msg: '<script> without src' }); }
    else if (!/\bdefer\b/.test(attrs)) hits.push({ file: f.rel, line, msg: '<script src> must be defer' });
    if (/type\s*=\s*["']?module/i.test(attrs)) hits.push({ file: f.rel, line, msg: 'type="module" script' });
  }
  hits.sort((a, b) => a.line - b.line);
  failIfAny('(i)', hits);
});

