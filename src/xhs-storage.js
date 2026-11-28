// RedNote MiniTool v9.55 Storage Layer for SoulCode v2.0:
// - Strictly enforces JSON.stringify string values for miniTool.setStorage({ key, data })
// - Handles iOS WKWebView empty-string ("") cache misses on miniTool.getStorage({ key })
// - Never falls back to localStorage on >= 9460 errors
// - Offloads large projects (> 800 KB) to miniTool.writeFile/readFile/unlink (or saveFile)
// - Integrates CloudStorage (addCloudStorage/updateCloudStorage/queryCloudStorage/removeCloudStorage)

import { LIMITS, XHS_STORAGE_KEYS, registerPlatform } from './contracts.js';
import { getRawXhs, getBuildVersion, isClientVersionAtLeast, getLaunchEnvInfo } from './xhs-sdk.js';

var PRELOAD_KEYS = [
  XHS_STORAGE_KEYS.LANG,
  XHS_STORAGE_KEYS.LAST_ID,
  XHS_STORAGE_KEYS.INDEX,
  XHS_STORAGE_KEYS.ACHIEVEMENTS,
];

var cache = Object.create(null);
var filePointers = Object.create(null);
var fileStoreMem = Object.create(null);
var storageMode = 'memory';
var lastError = null;
var hydrated = false;
var hydratePromise = null;

function utf8Bytes(str) {
  var s = String(str || '');
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(s).length;
  }
  return unescape(encodeURIComponent(s)).length;
}

function safeParseRaw(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return raw;
  }
}

function lsRead(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    return safeParseRaw(localStorage.getItem(key));
  } catch (e) {
    return null;
  }
}

function lsWrite(key, serializedStr) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, serializedStr);
    return true;
  } catch (e) {
    return false;
  }
}

function lsRemove(key) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
    return true;
  } catch (e) {
    return false;
  }
}

async function resolveStorageMode() {
  var xhs = getRawXhs();
  if (!xhs) {
    try {
      if (typeof localStorage !== 'undefined') return 'local';
    } catch (e) {}
    return 'memory';
  }
  var bv = await getBuildVersion();
  if (bv !== null && !isClientVersionAtLeast(bv, 9460)) {
    try {
      if (typeof localStorage !== 'undefined') return 'local';
    } catch (e) {}
    return 'memory';
  }
  var mt = xhs.miniTool;
  if (mt && typeof mt.getStorage === 'function' && typeof mt.setStorage === 'function') {
    return 'xhs';
  }
  return 'memory';
}

export async function hydrate() {
  if (hydrated) return storageMode;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async function () {
    storageMode = await resolveStorageMode();
    if (storageMode === 'xhs') {
      var mt = getRawXhs().miniTool;
      for (var i = 0; i < PRELOAD_KEYS.length; i++) {
        var key = PRELOAD_KEYS[i];
        try {
          var res = await mt.getStorage({ key: key });
          var raw = res && res.data;
          // iOS resolves { data: "" } for absent keys
          if (raw === '' || raw === null || raw === undefined) {
            cache[key] = null;
          } else {
            cache[key] = safeParseRaw(raw);
          }
        } catch (e) {
          lastError = (e && (e.errMsg || e.message)) || 'getStorage failed';
          cache[key] = null;
        }
      }
    } else if (storageMode === 'local') {
      for (var j = 0; j < PRELOAD_KEYS.length; j++) {
        var k = PRELOAD_KEYS[j];
        cache[k] = lsRead(k);
      }
    }
    hydrated = true;
    return storageMode;
  })();
  return hydratePromise;
}

export function getCached(key) {
  if (Object.prototype.hasOwnProperty.call(cache, key)) {
    return cache[key];
  }
  if (storageMode === 'local' || (!getRawXhs() && !hydrated)) {
    var v = lsRead(key);
    cache[key] = v;
    return v;
  }
  return null;
}

export async function getItem(key) {
  if (!hydrated) await hydrate();
  if (Object.prototype.hasOwnProperty.call(cache, key) && cache[key] !== undefined) {
    return cache[key];
  }
  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (!mt || typeof mt.getStorage !== 'function') return null;
    try {
      var res = await mt.getStorage({ key: key });
      var raw = res && res.data;
      if (raw === '' || raw === null || raw === undefined) {
        cache[key] = null;
        return null;
      }
      var parsed = safeParseRaw(raw);
      cache[key] = parsed;
      return parsed;
    } catch (e) {
      lastError = (e && (e.errMsg || e.message)) || 'getStorage failed';
      return null;
    }
  }
  if (storageMode === 'local') {
    var val = lsRead(key);
    cache[key] = val;
    return val;
  }
  return Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : null;
}

export async function setItem(key, value) {
  cache[key] = value;
  if (!hydrated) {
    try { await hydrate(); } catch (e) {}
  }
  var serialized = JSON.stringify(value);
  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (!mt || typeof mt.setStorage !== 'function') return false;
    try {
      await mt.setStorage({ key: key, data: serialized });
      lastError = null;
      return true;
    } catch (e) {
      // Strictly never fall back to localStorage on >= 9460 errors
      lastError = (e && (e.errMsg || e.message)) || 'setStorage failed';
      return false;
    }
  }
  if (storageMode === 'local') {
    return lsWrite(key, serialized);
  }
  return true;
}

export function setItemCachedSync(key, value) {
  cache[key] = value;
  void setItem(key, value);
}

export async function removeItem(key) {
  delete cache[key];
  if (!hydrated) await hydrate();
  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (!mt || typeof mt.removeStorage !== 'function') return false;
    try {
      await mt.removeStorage({ key: key });
      return true;
    } catch (e) {
      lastError = (e && (e.errMsg || e.message)) || 'removeStorage failed';
      return false;
    }
  }
  if (storageMode === 'local') {
    return lsRemove(key);
  }
  return true;
}

export async function clear() {
  cache = Object.create(null);
  fileStoreMem = Object.create(null);
  if (!hydrated) await hydrate();
  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (mt && typeof mt.clearStorage === 'function') {
      try {
        await mt.clearStorage({});
        return true;
      } catch (e) {
        return false;
      }
    }
  }
  return true;
}

export async function getStorageInfo() {
  if (!hydrated) await hydrate();
  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (mt && typeof mt.getStorageInfo === 'function') {
      try {
        return await mt.getStorageInfo({});
      } catch (e) {}
    }
  }
  return {
    keys: Object.keys(cache),
    usedBytes: 0,
    limitBytes: 10 * 1024 * 1024,
  };
}

// ---------------------------------------------------------------------------
// Large Project Offload (> 800 KB via writeFile / readFile / unlink / saveFile)
// ---------------------------------------------------------------------------

async function writeProjectFile(id, jsonStr) {
  var envInfo = await getLaunchEnvInfo();
  var baseDir = envInfo.userDataPath || '/data/minitool/files';
  var safeId = String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  var filePath = baseDir + '/sc_proj_' + safeId + '.json';
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;

  if (mt && typeof mt.writeFile === 'function') {
    await mt.writeFile({ filePath: filePath, data: jsonStr, encoding: 'utf8' });
    return filePath;
  }
  if (mt && typeof mt.saveFile === 'function') {
    var b64 = btoa(unescape(encodeURIComponent(jsonStr)));
    var dataUri = 'data:image/png;base64,' + b64;
    if (typeof mt.writeTempFile === 'function') {
      var tmp = await mt.writeTempFile({ data: dataUri });
      if (tmp && tmp.filePath) {
        var saved = await mt.saveFile({ tempFilePath: tmp.filePath, filePath: filePath });
        return (saved && saved.savedFilePath) || filePath;
      }
    }
  }
  fileStoreMem[filePath] = jsonStr;
  return filePath;
}

async function readProjectFile(filePath) {
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.readFile === 'function') {
    var res = await mt.readFile({ filePath: filePath, encoding: 'utf8' });
    var raw = res && (res.data !== undefined ? res.data : res);
    return safeParseRaw(raw);
  }
  if (Object.prototype.hasOwnProperty.call(fileStoreMem, filePath)) {
    return safeParseRaw(fileStoreMem[filePath]);
  }
  return null;
}

async function unlinkProjectFile(filePath) {
  delete fileStoreMem[filePath];
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.unlink === 'function') {
    try {
      await mt.unlink({ filePath: filePath });
      return true;
    } catch (e) {
      return false;
    }
  }
  return true;
}

export async function saveLargeProject(id, projectObj) {
  if (!projectObj || typeof projectObj !== 'object') return false;
  var projId = String(id || projectObj.id || 'default');
  var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
  var jsonStr = JSON.stringify(projectObj);
  var byteLen = utf8Bytes(key) + utf8Bytes(jsonStr);

  var indexList = (await getItem(XHS_STORAGE_KEYS.INDEX)) || [];
  if (!Array.isArray(indexList)) indexList = [];
  var metaEntry = {
    id: projId,
    name: projectObj.name || 'Untitled',
    genre: projectObj.genre || 'quest',
    mode: projectObj.mode || '3d',
    updated: projectObj.updated || Date.now(),
    scenesCount: Array.isArray(projectObj.scenes) ? projectObj.scenes.length : 1,
  };

  var savedOk = false;
  if (byteLen > LIMITS.xhsStorageKeyBytes) {
    try {
      var filePath = await writeProjectFile(projId, jsonStr);
      var pointer = Object.assign({ __xhsFile: filePath, byteLength: byteLen }, metaEntry);
      filePointers[projId] = filePath;
      savedOk = await setItem(key, pointer);
    } catch (e) {
      lastError = (e && (e.errMsg || e.message)) || 'writeProjectFile failed';
      savedOk = false;
    }
  } else {
    delete filePointers[projId];
    savedOk = await setItem(key, projectObj);
  }

  if (savedOk) {
    var filtered = indexList.filter(function (item) { return item && item.id !== projId; });
    filtered.unshift(metaEntry);
    await setItem(XHS_STORAGE_KEYS.INDEX, filtered.slice(0, 30));
    await setItem(XHS_STORAGE_KEYS.LAST_ID, projId);
  }
  return savedOk;
}

export async function loadLargeProject(id) {
  var projId = String(id || '');
  if (!projId) return null;
  var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
  var raw = await getItem(key);
  if (!raw || typeof raw !== 'object') return null;
  var targetFile = raw.__xhsFile || filePointers[projId];
  if (targetFile) {
    try {
      var fromFile = await readProjectFile(targetFile);
      if (fromFile && typeof fromFile === 'object') {
        return fromFile;
      }
    } catch (e) {
      return null;
    }
  }
  return raw;
}

export async function deleteLargeProject(id) {
  var projId = String(id || '');
  if (!projId) return false;
  var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
  var existing = await getItem(key);
  var targetFile = (existing && typeof existing === 'object' && existing.__xhsFile) || filePointers[projId];
  if (targetFile) {
    await unlinkProjectFile(targetFile);
  }
  delete filePointers[projId];
  await removeItem(key);
  var indexList = (await getItem(XHS_STORAGE_KEYS.INDEX)) || [];
  if (Array.isArray(indexList)) {
    var next = indexList.filter(function (item) { return item && item.id !== projId; });
    await setItem(XHS_STORAGE_KEYS.INDEX, next);
  }
  return true;
}

export async function allProjects() {
  var indexList = (await getItem(XHS_STORAGE_KEYS.INDEX)) || [];
  if (!Array.isArray(indexList) || !indexList.length) return [];
  var out = [];
  for (var i = 0; i < indexList.length; i++) {
    var entry = indexList[i];
    if (!entry || !entry.id) continue;
    var loaded = await loadLargeProject(entry.id);
    if (loaded && Array.isArray(loaded.scenes)) {
      out.push(loaded);
    }
  }
  out.sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
  return out;
}

// ---------------------------------------------------------------------------
// CloudStorage (v9.53+ addCloudStorage / updateCloudStorage / queryCloudStorage / removeCloudStorage)
// ---------------------------------------------------------------------------

export async function cloudSaveProjectMeta(meta) {
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.addCloudStorage !== 'function') {
    return { ok: false, reason: 'unsupported' };
  }
  var record = {
    projectId: String((meta && meta.id) || 'default'),
    name: String((meta && meta.name) || 'SoulCode World').slice(0, 60),
    shareCode: String((meta && meta.shareCode) || '').slice(0, 1800),
    updated: Date.now(),
  };
  try {
    if (meta && meta.cloudId && typeof mt.updateCloudStorage === 'function') {
      var uRes = await mt.updateCloudStorage({ id: meta.cloudId, data: JSON.stringify(record) });
      return { ok: true, id: meta.cloudId, result: uRes };
    }
    var aRes = await mt.addCloudStorage({ data: JSON.stringify(record) });
    return { ok: true, id: (aRes && aRes.id) || null, result: aRes };
  } catch (e) {
    return { ok: false, reason: (e && e.errMsg) || 'cloudStorage failed' };
  }
}

export async function cloudListProjects() {
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.queryCloudStorage !== 'function') return [];
  try {
    var res = await mt.queryCloudStorage({});
    var list = (res && (res.list || res.data)) || [];
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

export async function cloudRemoveProject(cloudId) {
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.removeCloudStorage !== 'function' || !cloudId) return false;
  try {
    await mt.removeCloudStorage({ id: String(cloudId) });
    return true;
  } catch (e) {
    return false;
  }
}

export function mode() {
  return storageMode;
}

export function getStorageStatus() {
  return {
    mode: storageMode,
    hydrated: hydrated,
    lastError: lastError,
  };
}

export var xhsStorage = {
  KEYS: XHS_STORAGE_KEYS,
  isAvailable: function () { return Boolean(getRawXhs()); },
  hydrate: hydrate,
  hydrateStorage: hydrate,
  getCached: getCached,
  getItem: getItem,
  setItem: setItem,
  setItemCachedSync: setItemCachedSync,
  removeItem: removeItem,
  clear: clear,
  getStorageInfo: getStorageInfo,
  saveLargeProject: saveLargeProject,
  loadLargeProject: loadLargeProject,
  deleteLargeProject: deleteLargeProject,
  saveProject: function (p) { return saveLargeProject(p && p.id, p); },
  loadProject: loadLargeProject,
  deleteProject: deleteLargeProject,
  allProjects: allProjects,
  cloudSaveProjectMeta: cloudSaveProjectMeta,
  cloudListProjects: cloudListProjects,
  cloudRemoveProject: cloudRemoveProject,
  mode: mode,
  backend: mode,
  getStorageStatus: getStorageStatus,
};

registerPlatform({ storage: xhsStorage });

if (typeof window !== 'undefined') {
  window.__xhsStorage = xhsStorage;
}

export default xhsStorage;
