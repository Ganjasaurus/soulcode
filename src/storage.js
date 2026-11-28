// Project storage facade. NEVER hangs: every backend call has a deadline and falls through
// platform (xhs) -> IndexedDB -> localStorage -> memory. Templates / Import never depend on it.
// Inside XHS >= 9.46, browser localStorage fallback is strictly forbidden and native errors propagate visibly.
import {XHS_STORAGE_KEYS, getPlatform} from './contracts.js';
import {exportFile} from './export-file.js';

const DB_NAME = 'soulcode-studio', STORE = 'projects';
const OPEN_MS = 1500, OP_MS = 4000;
const LS_PREFIX = XHS_STORAGE_KEYS.PROJ_PREFIX, LS_INDEX = XHS_STORAGE_KEYS.INDEX;
const LEGACY_LAST = 'soulcode-last';

const memory = new Map();
let mode = '';          // '' = not resolved yet
let dbPromise = null;
let hydratePending = null;
let hydrateTimedOut = false;

function deadline(promise, ms, label) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; reject(new Error((label || 'storage') + ' timed out')); } }, ms);
    promise.then(
      v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
      e => { if (!done) { done = true; clearTimeout(timer); reject(e); } }
    );
  });
}

function platformStore() {
  try {
    const p = getPlatform();
    const s = p.storage;
    if (!s || typeof s.getItem !== 'function' || typeof s.setItem !== 'function') return null;
    if (typeof s.isAvailable === 'function' && !s.isAvailable()) return null;
    return s;
  } catch (e) { return null; }
}

function isXhsCompiledBuild() {
  return typeof __XHS_BUILD__ !== 'undefined' && Boolean(__XHS_BUILD__);
}

function isLockedXhsContainer() {
  const p = platformStore();
  if (p) {
    if (typeof p.allowsBrowserFallback === 'function') return !p.allowsBrowserFallback();
    if (typeof p.mode === 'function') {
      const pm = p.mode();
      if (pm === 'local') return false;
      if (pm === 'xhs') return true;
    }
    return true;
  }
  if (isXhsCompiledBuild()) return true;
  try {
    const sdk = getPlatform().sdk;
    if (sdk && typeof sdk.isXhsEnv === 'function' && sdk.isXhsEnv()) {
      const cv = typeof sdk.getSyncClientVersion === 'function' ? sdk.getSyncClientVersion() : null;
      if (cv !== null && cv > 0 && cv < 9460) return false;
      return true;
    }
  } catch (e) {}
  return false;
}

function openDb() {
  if (dbPromise) return dbPromise;
  const raw = new Promise((resolve, reject) => {
    let r;
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) { reject(new Error('indexedDB unavailable')); return; }
      r = indexedDB.open(DB_NAME, 1);
    } catch (e) { reject(e); return; }
    r.onupgradeneeded = () => { try { r.result.createObjectStore(STORE, {keyPath: 'id'}); } catch (e) { /* exists */ } };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('indexedDB error'));
    r.onblocked = () => reject(new Error('indexedDB blocked'));
  });
  const p = deadline(raw, OPEN_MS, 'indexedDB open');
  dbPromise = p;
  p.catch(() => { if (dbPromise === p) dbPromise = null; });
  return p;
}

function idbRequest(kind, arg) {
  return openDb().then(db => deadline(new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(STORE, kind === 'put' || kind === 'delete' ? 'readwrite' : 'readonly'); } catch (e) { reject(e); return; }
    const os = tx.objectStore(STORE);
    let req;
    if (kind === 'put') req = os.put(arg);
    else if (kind === 'delete') req = os.delete(arg);
    else if (kind === 'get') req = os.get(arg);
    else req = os.getAll();
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error || new Error('indexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('Saving was interrupted'));
  }), OP_MS, 'indexedDB ' + kind));
}

function lsRead(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function lsWrite(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }
function lsIndex() {
  const raw = lsRead(LS_INDEX);
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

function parseIndexList(raw) {
  let cur = raw;
  let depth = 0;
  while (typeof cur === 'string' && cur.length > 0 && depth < 4) {
    try { cur = JSON.parse(cur); } catch (e) { break; }
    depth++;
  }
  return Array.isArray(cur) ? cur : [];
}

async function resolveMode() {
  const p = platformStore();
  if (p) {
    if (typeof p.hydrate === 'function') {
      try {
        if (!hydratePending) {
          hydrateTimedOut = false;
          const pending = Promise.resolve(p.hydrate()).then(
            (v) => { hydratePending = null; hydrateTimedOut = false; return v; },
            (e) => { hydratePending = null; hydrateTimedOut = false; throw e; }
          );
          hydratePending = pending;
        }
        await deadline(hydratePending, OP_MS, 'xhs hydrate');
      } catch (e) {
        if (hydratePending) hydrateTimedOut = true;
      }
    }
    if (typeof p.mode === 'function' && p.mode() === 'local') {
      mode = 'local';
      return mode;
    }
    mode = 'xhs';
    return mode;
  }
  if (isLockedXhsContainer()) {
    mode = 'xhs';
    return mode;
  }
  if (mode && mode !== 'xhs') return mode;
  try { await openDb(); mode = 'idb'; } catch (e) { mode = lsWrite('sc.probe', '1') ? 'local' : 'memory'; }
  return mode;
}

export async function hydrate() {
  const p = platformStore();
  if (p && typeof p.hydrate === 'function') {
    if (!hydratePending) {
      hydrateTimedOut = false;
      const pending = Promise.resolve(p.hydrate()).then(
        (v) => { hydratePending = null; hydrateTimedOut = false; return v; },
        (e) => { hydratePending = null; hydrateTimedOut = false; throw e; }
      );
      hydratePending = pending;
    }
    try {
      await deadline(hydratePending, OP_MS, 'xhs hydrate');
    } catch (e) {
      if (hydratePending) hydrateTimedOut = true;
      throw e;
    }
  }
  return await resolveMode();
}

export function isHydrating() { return Boolean(hydrateTimedOut && hydratePending); }
export function whenHydrated() { return hydratePending ? hydratePending.catch(() => {}) : Promise.resolve(); }

export function backend() { return mode || 'memory'; }
export function persistent() { return backend() !== 'memory'; }

export function lastId() {
  const p = platformStore();
  const cached = p && typeof p.getCached === 'function' ? p.getCached(XHS_STORAGE_KEYS.LAST_ID) : '';
  if (cached) return cached;
  if (isLockedXhsContainer()) return '';
  return lsRead(LEGACY_LAST) || lsRead(XHS_STORAGE_KEYS.LAST_ID) || '';
}

function rememberLast(id) {
  if (!isLockedXhsContainer()) {
    lsWrite(LEGACY_LAST, id);
  }
  const p = platformStore();
  try {
    if (p && typeof p.setItemCachedSync === 'function') p.setItemCachedSync(XHS_STORAGE_KEYS.LAST_ID, id);
    else if (p) p.setItem(XHS_STORAGE_KEYS.LAST_ID, id);
  } catch (e) { /* ignore */ }
}

function summary(p) { return {id: p.id, name: p.name, updated: p.updated}; }

async function xhsIndex(p) {
  if (!p) return [];
  try {
    const raw = await deadline(Promise.resolve(p.getItem(XHS_STORAGE_KEYS.INDEX)), OP_MS, 'xhs index');
    return parseIndexList(raw);
  } catch (e) { return []; }
}

async function writeThrough(m, project) {
  if (m === 'xhs') {
    const p = platformStore();
    if (!p) throw new Error('Saving is not available on this device');
    if (typeof p.saveLargeProject === 'function') {
      // saveLargeProject owns the native project index (Array format) and requires both project & index writes to succeed
      const ok = await deadline(Promise.resolve(p.saveLargeProject(project.id, project)), OP_MS, 'xhs save');
      if (ok === false) throw new Error('Saving is not available on this device');
      return;
    }
    const okProj = await deadline(Promise.resolve(p.setItem(XHS_STORAGE_KEYS.PROJ_PREFIX + project.id, project)), OP_MS, 'xhs save');
    if (okProj === false) throw new Error('Saving is not available on this device');
    const idx = (await xhsIndex(p)).filter(x => x && x.id !== project.id);
    idx.unshift(summary(project));
    const okIdx = await deadline(Promise.resolve(p.setItem(XHS_STORAGE_KEYS.INDEX, idx)), OP_MS, 'xhs index save');
    if (okIdx === false) throw new Error('Saving is not available on this device');
    return;
  }
  if (m === 'idb') { await idbRequest('put', project); return; }
  if (m === 'local') {
    if (!lsWrite(LS_PREFIX + project.id, JSON.stringify(project))) throw new Error('localStorage full');
    const idx = lsIndex().filter(x => x.id !== project.id);
    idx.push(summary(project));
    if (!lsWrite(LS_INDEX, JSON.stringify(idx))) throw new Error('localStorage full');
    return;
  }
  throw new Error('memory');
}

export async function saveProject(project) {
  memory.set(project.id, project);
  let m = await resolveMode();
  try {
    await writeThrough(m, project);
    rememberLast(project.id);
  } catch (e) {
    // Strictly never fall back to localStorage inside XHS >= 9.46; propagate failure visibly
    if (m === 'xhs' || isLockedXhsContainer()) {
      throw new Error('Saving is not available on this device');
    }
    // On Web Studio or confirmed < 9.46 client, degrade idb -> local -> memory
    if (m === 'idb') {
      mode = 'local';
      try {
        await writeThrough('local', project);
        rememberLast(project.id);
        return;
      } catch (e2) { /* fall to memory */ }
    }
    mode = 'memory';
    throw new Error('Saving is not available on this device');
  }
}

export async function allProjects() {
  const m = await resolveMode();
  let list = [];
  const byId = new Map();
  const putNewer = (p) => {
    if (!p || !p.id) return;
    const prev = byId.get(p.id);
    if (!prev || (Number(p.updated) || 0) >= (Number(prev.updated) || 0)) byId.set(p.id, p);
  };
  try {
    if (m === 'xhs') {
      const p = platformStore();
      if (p && typeof p.allProjects === 'function') {
        const res = await deadline(Promise.resolve(p.allProjects()), OP_MS, 'xhs allProjects');
        if (Array.isArray(res)) list = res;
      } else if (p) {
        const idx = await xhsIndex(p);
        for (let i = 0; i < idx.length; i++) {
          const s = idx[i];
          if (!s || !s.id) continue;
          const full = await loadProject(s.id);
          if (full) list.push(full);
        }
      }
      list.forEach(putNewer);
    } else if (m === 'idb' || m === 'local') {
      try {
        const idbAll = await idbRequest('getAll');
        if (Array.isArray(idbAll)) idbAll.forEach(putNewer);
      } catch (e) {}
      if (!isLockedXhsContainer()) {
        for (const s of lsIndex()) {
          const raw = lsRead(LS_PREFIX + s.id);
          if (raw) { try { putNewer(JSON.parse(raw)); } catch (e) {} }
        }
      }
    }
  } catch (e) {}
  memory.forEach((p, id) => { if (!byId.has(id) || (Number(p.updated) || 0) >= (Number(byId.get(id).updated) || 0)) byId.set(id, p); });
  return Array.from(byId.values()).sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

export async function loadProject(id) {
  const m = await resolveMode();
  try {
    if (m === 'xhs') {
      const s = platformStore();
      if (s && typeof s.loadLargeProject === 'function') {
        const p = await deadline(Promise.resolve(s.loadLargeProject(id)), OP_MS, 'xhs load');
        if (p) return typeof p === 'string' ? JSON.parse(p) : p;
      } else if (s) {
        const raw = await deadline(Promise.resolve(s.getItem(XHS_STORAGE_KEYS.PROJ_PREFIX + id)), OP_MS, 'xhs load');
        if (raw) return typeof raw === 'string' ? JSON.parse(raw) : raw;
      }
      return memory.get(id) || null;
    }
    let best = null;
    if (m === 'idb' || !isLockedXhsContainer()) {
      try { const p = await idbRequest('get', id); if (p) best = p; } catch (e) {}
    }
    if (!isLockedXhsContainer()) {
      const raw = lsRead(LS_PREFIX + id);
      if (raw) {
        try {
          const lp = JSON.parse(raw);
          if (lp && (!best || (Number(lp.updated) || 0) > (Number(best.updated) || 0))) best = lp;
        } catch (e) {}
      }
    }
    if (best) return best;
  } catch (e) { /* fall through to memory */ }
  return memory.get(id) || null;
}

export async function deleteProject(id) {
  memory.delete(id);
  const m = await resolveMode();
  try {
    if (m === 'idb') await idbRequest('delete', id);
    else if (m === 'xhs') {
      const s = platformStore();
      if (!s) return;
      if (typeof s.deleteLargeProject === 'function') {
        await deadline(Promise.resolve(s.deleteLargeProject(id)), OP_MS, 'xhs delete');
      } else {
        if (typeof s.removeItem === 'function') {
          await deadline(Promise.resolve(s.removeItem(XHS_STORAGE_KEYS.PROJ_PREFIX + id)), OP_MS, 'xhs delete');
        }
        const idx = (await xhsIndex(s)).filter(x => x && x.id !== id);
        await deadline(Promise.resolve(s.setItem(XHS_STORAGE_KEYS.INDEX, idx)), OP_MS, 'xhs index save');
      }
    } else if (m === 'local') {
      try { localStorage.removeItem(LS_PREFIX + id); } catch (e) { /* ignore */ }
      lsWrite(LS_INDEX, JSON.stringify(lsIndex().filter(x => x.id !== id)));
    }
  } catch (e) { /* best effort */ }
}

// Back-compat re-export (the standard build downloads via an <a>; RedNote aliases export-file.js).
export const download = exportFile;
