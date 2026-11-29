// Unified bilingual dictionary + language switch for the whole studio.
// Dictionary modules (src/i18n/*.js) each export DICT = {en:{key:text}, 'zh-CN':{key:text}}.
import {LANGS, XHS_STORAGE_KEYS, getPlatform} from './contracts.js';
import {ALL_DICTS} from './i18n/all.js';

const EN = LANGS[0], ZH = LANGS[1];
const dicts = {en: {}, 'zh-CN': {}};
const listeners = [];
let lang = EN;

export const V32_DICT = {
  en: {
    'place.uploadSub': 'Import 3D (.glb/.clai/.obj), textures & audio',
    'starter.tactics.name': 'Starlight Tactics',
    'starter.tactics.tag': 'Isometric turn-based tactics',
    'build.groundTexture': 'Ground Texture',
    'build.groundTextured': 'Textured',
    'build.groundPlain': 'Plain',
    'build.groundDefault': 'Default Theme Texture',
    'build.groundImport': '+ Import Texture',
    'build.groundScale': 'Tile Scale',
    'toast.groundTexApplied': 'Ground texture applied',
    'world.cameraTitle': 'Camera · {preset}',
    'world.openCamera': 'Full camera settings…',
    'cam.handTitle': '1st-Person Hands',
    'cam.handDefault': 'Default Sculpted Arms',
    'cam.handImport': '+ Import Hand 3D',
    'cam.handNote': 'Used in 1st-Person view to hold your blade and spell orb.',
    'toast.handModelApplied': 'Custom 1st-person hand model equipped',
    'insp.surfaceTex': 'Surface Texture',
    'insp.texNone': 'None',
    'insp.texImport': '+ Texture',
    'toast.surfaceTexApplied': 'Surface texture applied',
    'forge.clip.wave': 'Wave',
    'forge.mocap.sourceTitle': 'MOTION SOURCE',
    'forge.mocap.trainer': 'Virtual Trainer',
    'forge.mocap.touchPuppet': 'Touch Puppet',
    'forge.mocap.camStart': 'Start Camera',
    'forge.mocap.camStop': 'Stop Camera',
    'forge.mocap.cameraNote': 'Runs 100% on-device at 80×60. Video never leaves your screen.',
    'forge.mocap.trainerStart': 'Virtual Trainer',
    'forge.mocap.trainerStop': 'Stop Trainer',
    'forge.mocap.startTrainer': 'Virtual Trainer',
    'forge.mocap.stopTrainer': 'Stop Trainer',
    'forge.mocap.trainerTitle': 'Virtual Pose Trainer',
    'forge.mocap.trainerNote': 'Virtual Trainer active — creature mirrors waves, cheers & stretches live. 100% offline.',
    'forge.mocap.trainerHint': 'Offline studio athlete drives live waves, stretches & expressions.',
    'forge.mocap.trainerActive': 'Virtual Trainer · 60Hz',
    'forge.mocap.livePill': 'MOCAP · 60Hz'
  },
  'zh-CN': {
    'place.uploadSub': '导入任意 3D 模型 (.glb/.clai/.obj)、贴图或音效',
    'starter.tactics.name': '星光战棋',
    'starter.tactics.tag': '等距回合制战棋',
    'build.groundTexture': '地面纹理',
    'build.groundTextured': '纹理质感',
    'build.groundPlain': '纯色积木',
    'build.groundDefault': '默认主题纹理',
    'build.groundImport': '+ 导入地面贴图',
    'build.groundScale': '平铺密度',
    'toast.groundTexApplied': '已应用地面贴图',
    'world.cameraTitle': '游戏镜头 · {preset}',
    'world.openCamera': '打开完整镜头设置…',
    'cam.handTitle': '第一人称手臂模型',
    'cam.handDefault': '默认雕塑手臂',
    'cam.handImport': '+ 导入自定义手臂模型',
    'cam.handNote': '在第一人称视角中握持刀剑与法术光球。',
    'toast.handModelApplied': '已切换自定义第一人称手臂模型',
    'insp.surfaceTex': '表面贴图',
    'insp.texNone': '默认着色',
    'insp.texImport': '+ 导入表面贴图',
    'toast.surfaceTexApplied': '已应用物体表面贴图',
    'forge.clip.wave': '挥手',
    'forge.mocap.sourceTitle': '动捕驱动来源',
    'forge.mocap.trainer': '虚拟动作示范',
    'forge.mocap.touchPuppet': '触控木偶',
    'forge.mocap.camStart': '开启摄像头',
    'forge.mocap.camStop': '关闭摄像头',
    'forge.mocap.cameraNote': '100% 本地 80×60 轻量追踪，画面绝不上传。',
    'forge.mocap.trainerStart': '虚拟动作示范',
    'forge.mocap.trainerStop': '停止动作示范',
    'forge.mocap.startTrainer': '虚拟动作示范',
    'forge.mocap.stopTrainer': '停止动作示范',
    'forge.mocap.trainerTitle': '虚拟替身动捕',
    'forge.mocap.trainerNote': '虚拟动作示范运行中：角色实时同步挥手、欢呼与拉伸，100% 本地离线。',
    'forge.mocap.trainerHint': '内置虚拟教练实时驱动挥手、伸展与表情。',
    'forge.mocap.trainerActive': '实时动捕 · 60Hz',
    'forge.mocap.livePill': '实时动捕'
  }
};

function applyDict(dict) {
  if (!dict) return;
  for (const l of LANGS) {
    const src = dict[l];
    if (!src) continue;
    const dst = dicts[l];
    for (const k in src) if (Object.prototype.hasOwnProperty.call(src, k)) dst[k] = src[k];
  }
}

export function registerDict(dict) {
  if (!dict) return;
  applyDict(dict);
  if (ALL_DICTS.indexOf(dict) >= 0) applyDict(V32_DICT);
}

for (let i = 0; i < ALL_DICTS.length; i++) applyDict(ALL_DICTS[i]);
applyDict(V32_DICT);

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
