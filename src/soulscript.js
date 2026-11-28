// SoulScript: a tiny bilingual text language for When / If / Do rules.
// Hand-written tokenizer + recursive descent parser. Never throws.
// Chrome 61 / ES2017 safe, no DOM, no eval.
import { LIMITS, LOGIC_WHEN, LOGIC_IF, LOGIC_DO, KINDS, KEY_COLORS, SOULSCRIPT_KEYWORDS } from './contracts.js';
import { validateRules, WHEN_ARGS, IF_ARGS, DO_ARGS, RULE_ID_RE, GROUP_RE, isVarName } from './logic.js';

const EXTRA_KW = {
  en: { once: 'once', off: 'off', key: 'key', item: 'item' },
  'zh-CN': { once: '一次', off: '停用', key: '钥匙', item: '物品' },
};

// keyword role -> list of accepted spellings (both languages, lowercase)
const KW = {};
(function buildKw() {
  const langs = Object.keys(SOULSCRIPT_KEYWORDS);
  const roles = ['when', 'if', 'do', 'and', 'not'];
  for (let r = 0; r < roles.length; r++) {
    KW[roles[r]] = [];
    for (let l = 0; l < langs.length; l++) KW[roles[r]].push(String(SOULSCRIPT_KEYWORDS[langs[l]][roles[r]]).toLowerCase());
  }
  const extra = ['once', 'off', 'key', 'item'];
  for (let r = 0; r < extra.length; r++) {
    KW[extra[r]] = [EXTRA_KW.en[extra[r]], EXTRA_KW['zh-CN'][extra[r]]];
  }
})();
const STRUCT_ROLES = ['when', 'if', 'do', 'and', 'not', 'once', 'off'];
// CJK keywords that may be glued to the following word ("当touch").
const GLUE_KW = [];
(function buildGlue() {
  const all = [];
  const roles = Object.keys(KW);
  for (let i = 0; i < roles.length; i++) {
    for (let j = 0; j < KW[roles[i]].length; j++) {
      const w = KW[roles[i]][j];
      if (/[^\x00-\x7f]/.test(w) && roles[i] !== 'key' && roles[i] !== 'item') all.push(w);
    }
  }
  all.sort((a, b) => b.length - a.length);
  for (let i = 0; i < all.length; i++) GLUE_KW.push(all[i]);
})();

function lowerMap(list) {
  const m = Object.create(null);
  for (let i = 0; i < list.length; i++) m[String(list[i]).toLowerCase()] = list[i];
  return m;
}
const WHEN_MAP = lowerMap(LOGIC_WHEN);
const IF_MAP = lowerMap(LOGIC_IF);
IF_MAP.scene = 'sceneIs';
const DO_MAP = lowerMap(LOGIC_DO);
const KIND_MAP = lowerMap(KINDS);
const KEY_MAP = lowerMap(KEY_COLORS);

const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

function utf8Bytes(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i++; } else n += 3;
    } else n += 3;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------
// Token types: str, num, word, id (#x), group (@x), var ($x), op, semi, err

function isSpace(c) {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\u3000' || c === '\ufeff';
}
function isDelim(c) {
  return isSpace(c) || c === '"' || c === '\u201c' || c === '\u201d' || c === ';' || c === '\uff1b' || c === '<' || c === '>' || c === '=' || c === '!';
}

function tokenize(text, errors) {
  const toks = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = text.length;
  const adv = () => {
    if (text[i] === '\n') { line++; col = 1; } else col++;
    i++;
  };
  while (i < n) {
    const c = text[i];
    if (isSpace(c)) { adv(); continue; }
    const tl = line;
    const tc = col;
    // comments: "//" anywhere, "#" followed by whitespace / end
    if ((c === '/' && text[i + 1] === '/') || (c === '#' && (i + 1 >= n || isSpace(text[i + 1])))) {
      while (i < n && text[i] !== '\n') adv();
      continue;
    }
    if (c === '"' || c === '\u201c') {
      const close = c === '"' ? '"' : '\u201d';
      adv();
      let s = '';
      let closed = false;
      while (i < n) {
        const d = text[i];
        if (d === close) { adv(); closed = true; break; }
        if (d === '\n') break;
        if (d === '\\' && close === '"' && i + 1 < n && text[i + 1] !== '\n') {
          adv();
          const e = text[i];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          adv();
          continue;
        }
        s += d;
        adv();
      }
      if (!closed) errors.push({ line: tl, col: tc, key: 'logic.err.unterminatedString', params: {} });
      toks.push({ t: 'str', v: s, line: tl, col: tc });
      continue;
    }
    if (c === ';' || c === '\uff1b') { adv(); toks.push({ t: 'semi', v: ';', line: tl, col: tc }); continue; }
    if (c === '<' || c === '>' || c === '=' || c === '!') {
      let op = c;
      adv();
      if (text[i] === '=') { op += '='; adv(); }
      if (op === '!') {
        errors.push({ line: tl, col: tc, key: 'logic.err.unexpected', params: { word: '!' } });
        toks.push({ t: 'err', v: '!', line: tl, col: tc });
        continue;
      }
      if (op === '=') op = '==';
      if (op === '==' && text[i] === '=') adv(); // tolerate "==="
      toks.push({ t: 'op', v: op, line: tl, col: tc });
      continue;
    }
    let w = '';
    while (i < n && !isDelim(text[i]) && !(text[i] === '/' && text[i + 1] === '/')) { w += text[i]; adv(); }
    if (!w) {
      // stray delimiter (e.g. a closing curly quote) — report and skip it
      adv();
      errors.push({ line: tl, col: tc, key: 'logic.err.unexpected', params: { word: c } });
      toks.push({ t: 'err', v: c, line: tl, col: tc });
      continue;
    }
    const s0 = w[0];
    if (s0 === '#' || s0 === '@' || s0 === '$') {
      toks.push({ t: s0 === '#' ? 'id' : s0 === '@' ? 'group' : 'var', v: w.slice(1), raw: w, line: tl, col: tc });
      continue;
    }
    if (NUM_RE.test(w)) { toks.push({ t: 'num', v: Number(w), raw: w, line: tl, col: tc }); continue; }
    // split glued CJK keywords
    let rest = w;
    let cc = tc;
    let split = true;
    while (split && rest) {
      split = false;
      for (let k = 0; k < GLUE_KW.length; k++) {
        const kw = GLUE_KW[k];
        if (rest.length > kw.length && rest.slice(0, kw.length) === kw) {
          toks.push({ t: 'word', v: kw, line: tl, col: cc });
          rest = rest.slice(kw.length);
          cc += kw.length;
          split = true;
          break;
        }
      }
    }
    if (rest) {
      if (NUM_RE.test(rest)) toks.push({ t: 'num', v: Number(rest), raw: rest, line: tl, col: cc });
      else toks.push({ t: 'word', v: rest, line: tl, col: cc });
    }
  }
  return toks;
}

function isKw(tok, role) {
  return !!tok && tok.t === 'word' && KW[role].indexOf(tok.v.toLowerCase()) >= 0;
}
function isStructKw(tok) {
  for (let i = 0; i < STRUCT_ROLES.length; i++) if (isKw(tok, STRUCT_ROLES[i])) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

function ParseError(tok, key, params) {
  this.tok = tok;
  this.key = key;
  this.params = params || {};
}

function tokText(tok) {
  if (!tok) return '';
  if (tok.t === 'str') return '"' + tok.v + '"';
  return String(tok.raw != null ? tok.raw : tok.v).slice(0, 40);
}

function Parser(toks, endTok) {
  this.toks = toks;
  this.i = 0;
  this.end = endTok;
}
Parser.prototype.peek = function (o) { return this.toks[this.i + (o || 0)]; };
Parser.prototype.next = function () { return this.toks[this.i++]; };
Parser.prototype.fail = function (key, params, tok) {
  const t = tok || this.peek() || this.end;
  throw new ParseError(t, key, Object.assign({ word: tokText(this.peek()) }, params || {}));
};

function isValTok(t) { return !!t && (t.t === 'num' || t.t === 'var'); }

function readValue(p, spec) {
  const t = p.peek();
  if (t && t.t === 'num') { p.next(); return t.v; }
  if (t && t.t === 'var') {
    if (!isVarName(t.v)) p.fail('logic.err.badName');
    p.next();
    return { var: t.v };
  }
  return p.fail(spec.t === 'val' ? 'logic.err.expectedValue' : 'logic.err.expectedNumber');
}

function readName(p) {
  const t = p.peek();
  if (t && (t.t === 'word' || t.t === 'var')) {
    if (!isVarName(t.v)) p.fail('logic.err.badName');
    p.next();
    return t.v;
  }
  return p.fail('logic.err.expectedName');
}

function readGroupTok(p, allowWord) {
  const t = p.peek();
  if (t && (t.t === 'group' || (allowWord && t.t === 'word' && !isStructKw(t)))) {
    if (!GROUP_RE.test(t.v)) p.fail('logic.err.badGroup');
    p.next();
    return t.v;
  }
  return p.fail('logic.err.expectedGroup');
}

function readArgs(p, specs) {
  const args = {};
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const t = p.peek();
    switch (s.t) {
      case 'op':
        if (!t || t.t !== 'op') p.fail('logic.err.expectedOp');
        p.next();
        args[s.k] = t.v;
        break;
      case 'num':
      case 'val':
        if (s.omitDef && !(s.t === 'num' ? t && t.t === 'num' : isValTok(t))) break;
        if (s.t === 'num' && t && t.t === 'var') p.fail('logic.err.expectedNumber');
        args[s.k] = readValue(p, s);
        break;
      case 'name':
        args[s.k] = readName(p);
        break;
      case 'enum': {
        if (!t || t.t !== 'word') p.fail('logic.err.' + s.err);
        const m = lowerMap(s.vals)[t.v.toLowerCase()];
        if (!m) p.fail('logic.err.' + s.err);
        p.next();
        args[s.k] = m;
        break;
      }
      case 'kind': {
        if (!t || t.t !== 'word') p.fail('logic.err.expectedKind');
        const k = KIND_MAP[t.v.toLowerCase()];
        if (!k) p.fail('logic.err.unknownKind');
        p.next();
        args[s.k] = k;
        break;
      }
      case 'sel':
        if (t && t.t === 'id') {
          if (!RULE_ID_RE.test(t.v)) p.fail('logic.err.badId');
          p.next();
          args.id = t.v;
        } else if (t && t.t === 'group') {
          args.group = readGroupTok(p, false);
        } else if (t && t.t === 'word' && !isStructKw(t)) {
          const k = KIND_MAP[t.v.toLowerCase()];
          if (!k) p.fail('logic.err.unknownKind');
          p.next();
          args.kind = k;
        }
        break;
      case 'group':
        if (s.opt) {
          if (t && t.t === 'group') args[s.k] = readGroupTok(p, false);
        } else {
          args[s.k] = readGroupTok(p, true);
        }
        break;
      case 'text':
        if (!t || t.t !== 'str') p.fail('logic.err.expectedText');
        p.next();
        args[s.k] = t.v;
        break;
      case 'scene': {
        if (!t || (t.t !== 'word' && t.t !== 'num' && t.t !== 'id')) p.fail('logic.err.expectedScene');
        const v = t.t === 'num' ? String(t.raw) : t.v;
        if (s.next && t.t === 'word' && v.toLowerCase() === 'next') { p.next(); args[s.k] = 'next'; break; }
        if (!RULE_ID_RE.test(v)) p.fail('logic.err.expectedScene');
        p.next();
        args[s.k] = v;
        break;
      }
      case 'keyitem':
        if (isKw(t, 'key')) {
          p.next();
          const c = p.peek();
          const col = c && c.t === 'word' ? KEY_MAP[c.v.toLowerCase()] : null;
          if (!col) p.fail('logic.err.unknownKey');
          p.next();
          args.key = col;
        } else if (isKw(t, 'item')) {
          p.next();
          args.item = readName(p);
        } else {
          p.fail('logic.err.expectedKeyOrItem');
        }
        break;
      case 'xz':
        if (isValTok(t)) {
          args.x = readValue(p, { t: 'val' });
          args.z = readValue(p, { t: 'val' });
        }
        break;
      default:
        break;
    }
  }
  return args;
}

function readPart(p, map, table, errKey) {
  const t = p.peek();
  if (!t || t.t !== 'word') return p.fail(errKey);
  const type = map[t.v.toLowerCase()];
  if (!type) return p.fail(errKey);
  p.next();
  return { type: type, args: readArgs(p, table[type]) };
}

function parseRule(p, L, errors) {
  const start = p.next(); // the `when` keyword
  const rule = { when: readPart(p, WHEN_MAP, WHEN_ARGS, 'logic.err.unknownWhen'), if: [], do: [] };
  for (;;) {
    if (isKw(p.peek(), 'once')) { p.next(); rule.once = true; continue; }
    if (isKw(p.peek(), 'off')) { p.next(); rule.enabled = false; continue; }
    break;
  }
  if (isKw(p.peek(), 'if')) {
    p.next();
    for (;;) {
      let neg = false;
      while (isKw(p.peek(), 'not')) { p.next(); neg = !neg; }
      const c = readPart(p, IF_MAP, IF_ARGS, 'logic.err.unknownIf');
      if (neg) c.not = true;
      if (rule.if.length >= L.condsPerRule) {
        if (rule.if.length === L.condsPerRule) errors.push({ line: start.line, col: start.col, key: 'logic.err.tooManyConds', params: { max: L.condsPerRule } });
        rule.if.length = L.condsPerRule + 1; // marker
      } else rule.if.push(c);
      if (isKw(p.peek(), 'and')) { p.next(); continue; }
      break;
    }
    if (rule.if.length > L.condsPerRule) rule.if.length = L.condsPerRule;
  }
  if (isKw(p.peek(), 'do')) {
    p.next();
    let over = false;
    for (;;) {
      const t = p.peek();
      if (!t || isKw(t, 'when')) break;
      if (t.t === 'semi') { p.next(); continue; }
      const a = readPart(p, DO_MAP, DO_ARGS, 'logic.err.unknownDo');
      if (rule.do.length < L.actionsPerRule) rule.do.push(a);
      else if (!over) {
        over = true;
        errors.push({ line: start.line, col: start.col, key: 'logic.err.tooManyActions', params: { max: L.actionsPerRule } });
      }
      const nx = p.peek();
      if (!nx || isKw(nx, 'when')) break;
      if (nx.t === 'semi') { p.next(); continue; }
      if (nx.t === 'word' && DO_MAP[nx.v.toLowerCase()]) continue; // lenient: missing ';'
      p.fail('logic.err.unexpected');
    }
  }
  const nx = p.peek();
  if (nx && !isKw(nx, 'when')) p.fail('logic.err.unexpected');
  return rule;
}

/** parseSoulScript(text, {lang}) -> {ok, rules, errors:[{line,col,key,params}]}. Never throws. */
export function parseSoulScript(text, opts) {
  const errors = [];
  const o = opts || {};
  try {
    const L = Object.assign({}, LIMITS, o.limits || {});
    const src = typeof text === 'string' ? text : (text == null ? '' : String(text));
    if (utf8Bytes(src) > L.soulScriptBytes) {
      return { ok: false, rules: [], errors: [{ line: 1, col: 1, key: 'logic.err.tooLong', params: { max: L.soulScriptBytes } }] };
    }
    const toks = tokenize(src, errors);
    const last = toks.length ? toks[toks.length - 1] : null;
    const endTok = { t: 'eof', v: '', line: last ? last.line : 1, col: last ? last.col + 1 : 1 };
    const p = new Parser(toks, endTok);
    const raw = [];
    let tooMany = false;
    while (p.i < toks.length) {
      const t = p.peek();
      if (!isKw(t, 'when')) {
        errors.push({ line: t.line, col: t.col, key: 'logic.err.expectedWhen', params: { word: tokText(t) } });
        p.i++;
        while (p.i < toks.length && !isKw(p.peek(), 'when')) p.i++;
        continue;
      }
      const startIdx = p.i;
      try {
        const r = parseRule(p, L, errors);
        if (raw.length < L.rulesPerScene) raw.push(r);
        else if (!tooMany) {
          tooMany = true;
          errors.push({ line: t.line, col: t.col, key: 'logic.err.tooManyRules', params: { max: L.rulesPerScene } });
        }
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        const et = e.tok || endTok;
        errors.push({ line: et.line, col: et.col, key: e.key, params: e.params });
        if (p.i <= startIdx) p.i = startIdx + 1;
        while (p.i < toks.length && !isKw(p.peek(), 'when')) p.i++;
      }
    }
    const rules = validateRules(raw, { max: L.rulesPerScene, limits: L });
    return { ok: errors.length === 0, rules: rules, errors: errors };
  } catch (e) {
    errors.push({ line: 1, col: 1, key: 'logic.err.internal', params: {} });
    return { ok: false, rules: [], errors: errors };
  }
}

// ---------------------------------------------------------------------------
// Printer
// ---------------------------------------------------------------------------

function numStr(n) {
  const v = typeof n === 'number' && isFinite(n) ? n : 0;
  return String(v === 0 ? 0 : v);
}
function valStr(v) {
  return v && typeof v === 'object' ? '$' + v.var : numStr(v);
}
function strLit(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

function printArgs(specs, a, kx) {
  const out = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const v = a[s.k];
    switch (s.t) {
      case 'op': out.push(v); break;
      case 'num':
      case 'val':
        if (s.omitDef && v === s.def) break;
        out.push(valStr(v));
        break;
      case 'name': case 'enum': case 'kind': case 'scene': out.push(String(v)); break;
      case 'sel':
        if (a.id) out.push('#' + a.id);
        else if (a.group) out.push('@' + a.group);
        else if (a.kind) out.push(a.kind);
        break;
      case 'group': if (v) out.push('@' + v); break;
      case 'text': out.push(strLit(v)); break;
      case 'keyitem':
        if (a.key) out.push(kx.key, a.key);
        else out.push(kx.item, a.item);
        break;
      case 'xz': if (a.x !== undefined) out.push(valStr(a.x), valStr(a.z)); break;
      default: break;
    }
  }
  return out;
}

function partStr(name, specs, args, kx) {
  return [name].concat(printArgs(specs, args || {}, kx)).join(' ');
}

/** printSoulScript(rules, {lang='en'}) -> string */
export function printSoulScript(rules, opts) {
  const lang = opts && opts.lang === 'zh-CN' ? 'zh-CN' : 'en';
  const kw = SOULSCRIPT_KEYWORDS[lang];
  const kx = EXTRA_KW[lang];
  const list = validateRules(rules, { max: (opts && opts.max) || LIMITS.rulesPerScene });
  const blocks = [];
  for (let r = 0; r < list.length; r++) {
    const rule = list[r];
    let head = kw.when + ' ' + partStr(rule.when.type, WHEN_ARGS[rule.when.type], rule.when.args, kx);
    if (rule.once) head += ' ' + kx.once;
    if (rule.enabled === false) head += ' ' + kx.off;
    const lines = [head];
    if (rule.if.length) {
      const cs = rule.if.map((c) => (c.not ? kw.not + ' ' : '') + partStr(c.type === 'sceneIs' ? 'scene' : c.type, IF_ARGS[c.type], c.args, kx));
      lines.push('  ' + kw.if + ' ' + cs.join(' ' + kw.and + ' '));
    }
    if (rule.do.length) {
      const ds = rule.do.map((d) => partStr(d.type, DO_ARGS[d.type], d.args, kx));
      lines.push('  ' + kw.do + ' ' + ds.join('; '));
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.length ? blocks.join('\n\n') + '\n' : '';
}
