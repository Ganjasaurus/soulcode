// Unified bilingual dictionary + language switch for the whole studio.
// Dictionary modules (src/i18n/*.js) each export DICT = {en:{key:text}, 'zh-CN':{key:text}}.
import {LANGS, XHS_STORAGE_KEYS, getPlatform} from './contracts.js';
import {ALL_DICTS} from './i18n/all.js';

const EN = LANGS[0], ZH = LANGS[1];
const dicts = {en: {}, 'zh-CN': {}};
const listeners = [];
let lang = EN;

export function registerDict(dict) {
  if (!dict) return;
  for (const l of LANGS) {
    const src = dict[l];
    if (!src) continue;
    const dst = dicts[l];
    for (const k in src) if (Object.prototype.hasOwnProperty.call(src, k)) dst[k] = src[k];
  }
}

for (let i = 0; i < ALL_DICTS.length; i++) registerDict(ALL_DICTS[i]);

export function allKeys() {
  return {en: new Set(Object.keys(dicts.en)), 'zh-CN': new Set(Object.keys(dicts['zh-CN']))};
}

function fill(text, params) {
  if (!params) return text;
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (params[k] === undefined || params[k] === null ? m : String(params[k])));
}

export function t(key, params) {
  let text = dicts[lang][key];
  if (text === undefined) text = dicts.en[key];
  if (text === undefined) text = key;
  return fill(text, params);
}

// tn: pick the active language out of a bilingual object {en, 'zh-CN'} (or pass strings through).
export function tn(obj, params) {
  if (obj === null || obj === undefined) return '';
  if (typeof obj === 'string') return fill(obj, params);
  const text = obj[lang] !== undefined ? obj[lang] : obj.en !== undefined ? obj.en : '';
  return fill(String(text), params);
}

export function has(key) { return dicts[lang][key] !== undefined || dicts.en[key] !== undefined; }
export function getLang() { return lang; }
export function onLang(cb) {
  listeners.push(cb);
  return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); };
}

function isXhsCompiledBuild() {
  return typeof __XHS_BUILD__ !== 'undefined' && Boolean(__XHS_BUILD__);
}

function safeGet(key) {
  const p = getPlatform().storage;
  const xhs = inRedNote();
  try {
    if (p && typeof p.getCached === 'function') {
      const v = p.getCached(key);
      if (v) return String(v);
    }
  } catch (e) { /* storage may be blocked */ }
  if (xhs) {
    const allowLs = p && typeof p.allowsBrowserFallback === 'function' && p.allowsBrowserFallback();
    if (!allowLs) return '';
  }
  try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
}

function safeSet(key, value) {
  const p = getPlatform().storage;
  const xhs = inRedNote();
  try {
    if (p && typeof p.setItemCachedSync === 'function') p.setItemCachedSync(key, value);
    else if (p && typeof p.setItem === 'function') p.setItem(key, value);
  } catch (e) { /* ignore */ }
  if (xhs) {
    const allowLs = p && typeof p.allowsBrowserFallback === 'function' && p.allowsBrowserFallback();
    if (!allowLs) return;
  }
  try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
}

function normalize(l) {
  if (!l) return '';
  const s = String(l);
  if (/^zh/i.test(s)) return ZH;
  if (/^en/i.test(s)) return EN;
  return '';
}

export function inRedNote() {
  if (isXhsCompiledBuild()) return true;
  try { if (typeof window !== 'undefined' && window.xhs) return true; } catch (e) { /* ignore */ }
  try { return !!getPlatform().sdk.isXhsEnv(); } catch (e) { return false; }
}

export function detectLang() {
  let forced = '';
  try { const m = /[?&]lang=([a-zA-Z-]+)/.exec(location.search || ''); if (m) forced = normalize(m[1]); } catch (e) { /* ignore */ }
  if (forced) return forced;
  const saved = normalize(safeGet(XHS_STORAGE_KEYS.LANG));
  if (saved) return saved;
  if (inRedNote()) return ZH;
  let nav = '';
  try { nav = (navigator.languages && navigator.languages[0]) || navigator.language || ''; } catch (e) { /* ignore */ }
  return normalize(nav) === ZH ? ZH : EN;
}

function applyDocument() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.setAttribute('lang', lang);
  root.classList.toggle('sl-zh', lang === ZH);
  root.classList.toggle('sl-en', lang !== ZH);
  const nodes = root.querySelectorAll('[data-i18n],[data-i18n-aria],[data-i18n-title],[data-i18n-ph]');
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.hasAttribute('data-i18n')) n.textContent = t(n.getAttribute('data-i18n'));
    if (n.hasAttribute('data-i18n-aria')) n.setAttribute('aria-label', t(n.getAttribute('data-i18n-aria')));
    if (n.hasAttribute('data-i18n-title')) n.setAttribute('title', t(n.getAttribute('data-i18n-title')));
    if (n.hasAttribute('data-i18n-ph')) n.setAttribute('placeholder', t(n.getAttribute('data-i18n-ph')));
  }
  if (document.title !== undefined) document.title = t('app.title');
}

export function setLang(next, {persist = true, silent = false} = {}) {
  const l = normalize(next) || EN;
  const changed = l !== lang;
  lang = l;
  if (persist) safeSet(XHS_STORAGE_KEYS.LANG, lang);
  applyDocument();
  if (changed && !silent) for (const cb of listeners.slice()) { try { cb(lang); } catch (e) { /* listener errors never break the switch */ } }
  return lang;
}

export function toggleLang() { return setLang(lang === ZH ? EN : ZH); }

export function initLang() { return setLang(detectLang(), {persist: false, silent: true}); }
