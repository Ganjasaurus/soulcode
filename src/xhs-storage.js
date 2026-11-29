// RedNote MiniTool v9.55 Storage Layer for SoulCode v2.0:
// - Strictly enforces JSON.stringify string values for miniTool.setStorage({ key, data })
// - Handles iOS WKWebView empty-string ("") cache misses on miniTool.getStorage({ key })
// - Never falls back to localStorage on >= 9460 (or unknown version inside XHS)
// - Offloads large projects (> 800 KB) via chunked miniTool.writeFile/appendFile/readFile/unlink through eof
// - Encodes/decodes binary file payloads using Base64 (never UTF-8 string decode)
// - Gives saveLargeProject sole ownership of the native project index (Array format, migrating legacy JSON string index)
// - Integrates CloudStorage (collection, items/ids, nextCursor)

import { LIMITS, XHS_STORAGE_KEYS, registerPlatform } from './contracts.js';
import {
  FILE_CHUNK_BYTES,
  getRawXhs,
  getBuildVersion,
  isClientVersionAtLeast,
  getLaunchEnvInfo,
  utf8ByteLength,
  uint8ToBase64,
  base64ToUint8,
  writeChunkedNativeFile,
  readChunkedNativeFile,
  writeBinaryFile,
  readBinaryFile,
  addCloudStorage,
  updateCloudStorage,
  queryCloudStorage,
  removeCloudStorage,
} from './xhs-sdk.js';

var PRELOAD_KEYS = [
  XHS_STORAGE_KEYS.LANG,
  XHS_STORAGE_KEYS.LAST_ID,
  XHS_STORAGE_KEYS.INDEX,
  XHS_STORAGE_KEYS.ACHIEVEMENTS,
  XHS_STORAGE_KEYS.TOUR_DONE,
];

var cache = Object.create(null);
var filePointers = Object.create(null);
var fileStoreMem = Object.create(null);
var storageMode = 'memory';
var lastError = null;
var hydrated = false;
var hydratedForXhsRef = null;
var hydratePromise = null;
var fileGenSeq = 0;
var storageOpChain = Promise.resolve();

function isXhsCompiledBuild() {
  return typeof __XHS_BUILD__ !== 'undefined' && Boolean(__XHS_BUILD__);
}

function enqueueStorageOp(fn) {
  var next = storageOpChain.then(fn, fn);
  storageOpChain = next.catch(function () {});
  return next;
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

export function normalizeIndexArray(raw) {
  var cur = raw;
  var depth = 0;
  while (typeof cur === 'string' && cur.length > 0 && depth < 4) {
    try {
      cur = JSON.parse(cur);
    } catch (e) {
      break;
    }
    depth++;
  }
  if (!Array.isArray(cur)) return [];
  var out = [];
  for (var i = 0; i < cur.length; i++) {
    var item = cur[i];
    if (item && typeof item === 'object' && item.id) {
      out.push(item);
    }
  }
  return out;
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

export function allowsBrowserFallback() {
  var xhs = getRawXhs();
  if (!xhs) return !isXhsCompiledBuild();
  return storageMode === 'local';
}

async function resolveStorageMode() {
  var xhs = getRawXhs();
  if (!xhs) {
    if (isXhsCompiledBuild()) {
      return 'memory';
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return 'local';
    } catch (e) {}
    return 'memory';
  }
  var bv = await getBuildVersion();
  // Only confirmed < 9.46 client inside XHS is permitted to use browser localStorage
  if (bv !== null && bv > 0 && !isClientVersionAtLeast(bv, 9460)) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return 'local';
    } catch (e) {}
    return 'memory';
  }
  var mt = xhs.miniTool;
  if (mt && typeof mt.getStorage === 'function' && typeof mt.setStorage === 'function') {
    return 'xhs';
  }
  // Inside XHS >= 9.46 (or unknown version), never fall back to localStorage
  return 'xhs';
}

export async function hydrate() {
  var currentXhs = getRawXhs();
  if (hydrated && hydratedForXhsRef === currentXhs) return storageMode;
  if (hydratePromise && hydratedForXhsRef === currentXhs) return hydratePromise;

  hydratedForXhsRef = currentXhs;
  cache = Object.create(null);
  hydrated = false;

  hydratePromise = (async function () {
    storageMode = await resolveStorageMode();
    if (storageMode === 'xhs') {
      var xhs = getRawXhs();
      var mt = xhs && xhs.miniTool;
      if (mt && typeof mt.getStorage === 'function') {
        for (var i = 0; i < PRELOAD_KEYS.length; i++) {
          var key = PRELOAD_KEYS[i];
          try {
            var res = await mt.getStorage({ key: key });
            var raw = res && res.data;
            // iOS WKWebView resolves { data: "" } for absent keys
            if (raw === '' || raw === null || raw === undefined) {
              cache[key] = null;
            } else {
              var parsed = safeParseRaw(raw);
              cache[key] = key === XHS_STORAGE_KEYS.INDEX ? normalizeIndexArray(parsed) : parsed;
            }
          } catch (e) {
            lastError = (e && (e.errMsg || e.message)) || 'getStorage failed';
            cache[key] = null;
          }
        }
      }
    } else if (storageMode === 'local') {
      for (var j = 0; j < PRELOAD_KEYS.length; j++) {
        var k = PRELOAD_KEYS[j];
        var val = lsRead(k);
        cache[k] = k === XHS_STORAGE_KEYS.INDEX ? normalizeIndexArray(val) : val;
      }
    }
    hydrated = true;
    hydratePromise = null;
    return storageMode;
  })();
  return hydratePromise;
}

export function getCached(key) {
  var currentXhs = getRawXhs();
  if (hydrated && hydratedForXhsRef === currentXhs && Object.prototype.hasOwnProperty.call(cache, key)) {
    return cache[key];
  }
  if (!currentXhs && !isXhsCompiledBuild() && (storageMode === 'local' || !hydrated)) {
    var v = lsRead(key);
    cache[key] = key === XHS_STORAGE_KEYS.INDEX ? normalizeIndexArray(v) : v;
    return cache[key];
  }
  if (Object.prototype.hasOwnProperty.call(cache, key)) {
    return cache[key];
  }
  return null;
}

export async function getItem(key) {
  if (!hydrated || hydratedForXhsRef !== getRawXhs()) await hydrate();
  if (Object.prototype.hasOwnProperty.call(cache, key) && cache[key] !== undefined && cache[key] !== null) {
    if (key === XHS_STORAGE_KEYS.INDEX) {
      cache[key] = normalizeIndexArray(cache[key]);
    }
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
      if (key === XHS_STORAGE_KEYS.INDEX) {
        parsed = normalizeIndexArray(parsed);
      }
      cache[key] = parsed;
      return parsed;
    } catch (e) {
      lastError = (e && (e.errMsg || e.message)) || 'getStorage failed';
      return null;
    }
  }
  if (storageMode === 'local') {
    var val = lsRead(key);
    if (key === XHS_STORAGE_KEYS.INDEX && val !== null) {
      val = normalizeIndexArray(val);
    }
    cache[key] = val;
    return val;
  }
  return Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : null;
}

export async function setItem(key, value) {
  if (!hydrated || hydratedForXhsRef !== getRawXhs()) {
    try { await hydrate(); } catch (e) {}
  }
  var normalizedVal = key === XHS_STORAGE_KEYS.INDEX ? normalizeIndexArray(value) : value;
  var serialized = JSON.stringify(normalizedVal);

  if (storageMode === 'xhs') {
    var mt = getRawXhs() && getRawXhs().miniTool;
    if (!mt || typeof mt.setStorage !== 'function') {
      lastError = 'setStorage unavailable';
      return false;
    }
    try {
      await mt.setStorage({ key: key, data: serialized });
      cache[key] = normalizedVal;
      lastError = null;
      return true;
    } catch (e) {
      // Strictly never fall back to localStorage on >= 9460 errors
      lastError = (e && (e.errMsg || e.message)) || 'setStorage failed';
      return false;
    }
  }
  if (storageMode === 'local') {
    var ok = lsWrite(key, serialized);
    if (ok) cache[key] = normalizedVal;
    return ok;
  }
  cache[key] = normalizedVal;
  return true;
}

export function setItemCachedSync(key, value) {
  var normalizedVal = key === XHS_STORAGE_KEYS.INDEX ? normalizeIndexArray(value) : value;
  cache[key] = normalizedVal;
  void setItem(key, normalizedVal);
}

export async function removeItem(key) {
  delete cache[key];
  if (!hydrated || hydratedForXhsRef !== getRawXhs()) await hydrate();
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
  var trackedPaths = [];
  var fpKeys = Object.keys(filePointers);
  for (var fi = 0; fi < fpKeys.length; fi++) {
    if (filePointers[fpKeys[fi]]) trackedPaths.push(filePointers[fpKeys[fi]]);
  }
  try {
    var idx = normalizeIndexArray(cache[XHS_STORAGE_KEYS.INDEX] || (await getItem(XHS_STORAGE_KEYS.INDEX)));
    for (var ii = 0; ii < idx.length; ii++) {
      var entry = idx[ii];
      if (!entry || !entry.id) continue;
      var rec = await getItem(XHS_STORAGE_KEYS.PROJ_PREFIX + entry.id);
      if (rec && typeof rec === 'object' && rec.__xhsFile && trackedPaths.indexOf(rec.__xhsFile) < 0) {
        trackedPaths.push(rec.__xhsFile);
      }
    }
  } catch (e) {}
  for (var pi = 0; pi < trackedPaths.length; pi++) {
    try { await unlinkProjectFile(trackedPaths[pi]); } catch (e) {}
  }
  cache = Object.create(null);
  fileStoreMem = Object.create(null);
  filePointers = Object.create(null);
  if (!hydrated || hydratedForXhsRef !== getRawXhs()) await hydrate();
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
  if (!hydrated || hydratedForXhsRef !== getRawXhs()) await hydrate();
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
// Large Project & Binary Offload (> 800 KB via chunked writeFile / readFile / unlink)
// ---------------------------------------------------------------------------

async function writeProjectFile(id, payload, options) {
  var opts = options || {};
  var isBinary = Boolean(opts.binary) || (payload instanceof Uint8Array) || (typeof ArrayBuffer !== 'undefined' && payload instanceof ArrayBuffer);
  var encoding = isBinary ? 'base64' : (opts.encoding || 'utf8');
  var envInfo = await getLaunchEnvInfo();
  var baseDir = envInfo.userDataPath || '/data/minitool/files';
  var safeId = String(id || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  var ext = isBinary ? '.bin' : '.json';
  var filePath = opts.filePath || (baseDir + '/sc_proj_' + safeId + ext);
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;

  var encodedStr = isBinary
    ? (typeof payload === 'string' ? payload : uint8ToBase64(payload))
    : (typeof payload === 'string' ? payload : JSON.stringify(payload));

  if (mt && typeof mt.writeFile === 'function') {
    await writeChunkedNativeFile(filePath, encodedStr, {
      encoding: encoding,
      chunkSize: opts.chunkSize || FILE_CHUNK_BYTES,
      miniTool: mt,
    });
    return filePath;
  }
  if (mt && typeof mt.saveFile === 'function' && typeof mt.writeTempFile === 'function') {
    var b64 = isBinary ? encodedStr : btoa(unescape(encodeURIComponent(encodedStr)));
    var dataUri = 'data:image/png;base64,' + b64;
    var tmp = await mt.writeTempFile({ data: dataUri });
    if (tmp && tmp.filePath) {
      var saved = await mt.saveFile({ tempFilePath: tmp.filePath, filePath: filePath });
      return (saved && saved.savedFilePath) || filePath;
    }
  }
  if (xhs && storageMode === 'xhs') {
    throw new Error('Native file writer unavailable in XHS container');
  }
  fileStoreMem[filePath] = { data: encodedStr, encoding: encoding };
  return filePath;
}

async function readProjectFile(filePath, options) {
  var opts = options || {};
  var isBinary = Boolean(opts.binary) || /\.bin$/i.test(String(filePath || '')) || opts.encoding === 'base64';
  var encoding = isBinary ? 'base64' : (opts.encoding || 'utf8');
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;

  if (mt && typeof mt.readFile === 'function') {
    var joined = await readChunkedNativeFile(filePath, {
      encoding: encoding,
      chunkSize: opts.chunkSize || FILE_CHUNK_BYTES,
      miniTool: mt,
    });
    if (isBinary) {
      return base64ToUint8(joined);
    }
    return safeParseRaw(joined);
  }
  if (Object.prototype.hasOwnProperty.call(fileStoreMem, filePath)) {
    var entry = fileStoreMem[filePath];
    var rawStr = entry && typeof entry === 'object' && entry.data !== undefined ? entry.data : entry;
    if (isBinary || (entry && entry.encoding === 'base64')) {
      return base64ToUint8(rawStr);
    }
    return safeParseRaw(rawStr);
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

export async function saveLargeProject(id, projectObj, options) {
  return enqueueStorageOp(async function () {
    if (!projectObj || typeof projectObj !== 'object') return false;
    var opts = options || {};
    var projId = String(id || projectObj.id || 'default');
    var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
    var isBinaryPayload = (projectObj instanceof Uint8Array) || (typeof ArrayBuffer !== 'undefined' && projectObj instanceof ArrayBuffer);

    // Read and normalize existing index (migrating any legacy JSON string index to Array)
    var rawIndex = await getItem(XHS_STORAGE_KEYS.INDEX);
    var indexList = normalizeIndexArray(rawIndex);

    var existingRec = await getItem(key);
    var prevFilePath = filePointers[projId] || (existingRec && typeof existingRec === 'object' && existingRec.__xhsFile) || '';

    var metaEntry = {
      id: projId,
      name: projectObj.name || 'Untitled',
      genre: projectObj.genre || 'quest',
      mode: projectObj.mode || '3d',
      updated: projectObj.updated || Date.now(),
      scenesCount: Array.isArray(projectObj.scenes) ? projectObj.scenes.length : 1,
    };

    var jsonStr = isBinaryPayload ? '' : JSON.stringify(projectObj);
    var byteLen = isBinaryPayload
      ? (projectObj.byteLength || projectObj.length || 0)
      : (utf8ByteLength(key) + utf8ByteLength(jsonStr));

    var savedOk = false;
    var writtenFilePath = '';

    if (isBinaryPayload || byteLen > LIMITS.xhsStorageKeyBytes) {
      try {
        var envInfo = await getLaunchEnvInfo();
        var baseDir = envInfo.userDataPath || '/data/minitool/files';
        var safeId = projId.replace(/[^a-zA-Z0-9_-]/g, '_');
        var ext = isBinaryPayload ? '.bin' : '.json';
        var genPath = baseDir + '/sc_proj_' + safeId + '_g' + (++fileGenSeq) + '_' + Date.now() + ext;
        // 1. Write new generation file FIRST so previous committed save stays intact on error
        writtenFilePath = await writeProjectFile(projId, isBinaryPayload ? projectObj : jsonStr, {
          binary: isBinaryPayload,
          chunkSize: opts.chunkSize || FILE_CHUNK_BYTES,
          filePath: genPath,
        });
        // 2. Commit pointer key ONLY after durable file write succeeds
        var pointer = Object.assign(
          {
            __xhsFile: writtenFilePath,
            __xhsEncoding: isBinaryPayload ? 'base64' : 'utf8',
            byteLength: byteLen,
          },
          metaEntry
        );
        savedOk = await setItem(key, pointer);
        if (!savedOk && writtenFilePath && writtenFilePath !== prevFilePath) {
          await unlinkProjectFile(writtenFilePath);
        }
      } catch (e) {
        lastError = (e && (e.errMsg || e.message)) || 'writeProjectFile failed';
        savedOk = false;
      }
    } else {
      savedOk = await setItem(key, projectObj);
    }

    if (!savedOk) {
      return false;
    }

    // Sole ownership of native project index (Array format); BOTH project & index writes must succeed
    var filtered = indexList.filter(function (item) { return item && item.id !== projId; });
    filtered.unshift(metaEntry);
    var nextIndex = filtered.slice(0, 30);
    var indexOk = await setItem(XHS_STORAGE_KEYS.INDEX, nextIndex);
    if (!indexOk) {
      if (writtenFilePath && writtenFilePath !== prevFilePath) {
        await unlinkProjectFile(writtenFilePath);
      }
      if (existingRec !== null && existingRec !== undefined) {
        try { await setItem(key, existingRec); } catch (e) {}
      }
      return false;
    }

    if (writtenFilePath) {
      filePointers[projId] = writtenFilePath;
      if (prevFilePath && prevFilePath !== writtenFilePath) {
        await unlinkProjectFile(prevFilePath);
      }
    } else if (prevFilePath) {
      await unlinkProjectFile(prevFilePath);
      delete filePointers[projId];
    }

    await setItem(XHS_STORAGE_KEYS.LAST_ID, projId);
    return true;
  });
}

export async function loadLargeProject(id, options) {
  var projId = String(id || '');
  if (!projId) return null;
  var opts = options || {};
  var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
  var raw = await getItem(key);
  if (!raw || typeof raw !== 'object') return null;
  var targetFile = raw.__xhsFile || filePointers[projId];
  if (targetFile) {
    try {
      var isBin = raw.__xhsEncoding === 'base64' || Boolean(opts.binary);
      var fromFile = await readProjectFile(targetFile, {
        binary: isBin,
        encoding: isBin ? 'base64' : 'utf8',
        chunkSize: opts.chunkSize || FILE_CHUNK_BYTES,
      });
      if (fromFile !== null && fromFile !== undefined) {
        return fromFile;
      }
      return null;
    } catch (e) {
      return null;
    }
  }
  return raw;
}

export async function deleteLargeProject(id) {
  return enqueueStorageOp(async function () {
    var projId = String(id || '');
    if (!projId) return false;
    var key = XHS_STORAGE_KEYS.PROJ_PREFIX + projId;
    var existing = await getItem(key);
    var targetFile = (existing && typeof existing === 'object' && existing.__xhsFile) || filePointers[projId];
    var allOk = true;
    if (targetFile) {
      var unlinkOk = await unlinkProjectFile(targetFile);
      if (!unlinkOk && storageMode === 'xhs') allOk = false;
    }
    delete filePointers[projId];
    var remOk = await removeItem(key);
    if (!remOk && storageMode === 'xhs') allOk = false;
    var indexList = normalizeIndexArray(await getItem(XHS_STORAGE_KEYS.INDEX));
    var next = indexList.filter(function (item) { return item && item.id !== projId; });
    var idxOk = await setItem(XHS_STORAGE_KEYS.INDEX, next);
    if (!idxOk && storageMode === 'xhs') allOk = false;
    return allOk;
  });
}

export async function allProjects() {
  var indexList = normalizeIndexArray(await getItem(XHS_STORAGE_KEYS.INDEX));
  if (!indexList.length) return [];
  var out = [];
  for (var i = 0; i < indexList.length; i++) {
    var entry = indexList[i];
    if (!entry || !entry.id) continue;
    var loaded = await loadLargeProject(entry.id);
    if (loaded && typeof loaded === 'object' && Array.isArray(loaded.scenes)) {
      out.push(loaded);
    }
  }
  out.sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); });
  return out;
}

// ---------------------------------------------------------------------------
// CloudStorage (v9.53+ aligned on collection, items/ids, nextCursor)
// ---------------------------------------------------------------------------

export async function cloudSaveProjectMeta(meta) {
  var opts = meta || {};
  var collection = String(opts.collection || 'soulcode_projects');
  var rawShareCode = String(opts.shareCode || '');
  var record = {
    id: String(opts.cloudId || opts.id || 'default'),
    projectId: String(opts.id || 'default'),
    name: String(opts.name || 'SoulCode World').slice(0, 60),
    shareCode: rawShareCode.length <= 1800 ? rawShareCode : '',
    updated: opts.updated || Date.now(),
  };
  var items = Array.isArray(opts.items) ? opts.items : [record];
  try {
    if (opts.cloudId) {
      return await updateCloudStorage({
        collection: collection,
        id: String(opts.cloudId),
        items: items,
        data: JSON.stringify(record),
      });
    }
    return await addCloudStorage({
      collection: collection,
      items: items,
      data: JSON.stringify(record),
    });
  } catch (e) {
    return { ok: false, reason: (e && (e.errMsg || e.message)) || 'cloudStorage failed' };
  }
}

export async function cloudListProjects(options) {
  try {
    var res = await queryCloudStorage(options || {});
    var list = Array.isArray(res && res.items) ? res.items.slice() : [];
    list.items = list;
    list.collection = (res && res.collection) || String((options && options.collection) || 'soulcode_projects');
    list.nextCursor = (res && res.nextCursor) || null;
    list.ok = Boolean(res && res.ok);
    return list;
  } catch (e) {
    var empty = [];
    empty.items = empty;
    empty.nextCursor = null;
    empty.ok = false;
    return empty;
  }
}

export async function cloudRemoveProject(cloudIdOrOptions) {
  try {
    var res = await removeCloudStorage(cloudIdOrOptions);
    return Boolean(res && res.ok);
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
  FILE_CHUNK_BYTES: FILE_CHUNK_BYTES,
  isAvailable: function () { return Boolean(getRawXhs()); },
  allowsBrowserFallback: allowsBrowserFallback,
  normalizeIndexArray: normalizeIndexArray,
  hydrate: hydrate,
  hydrateStorage: hydrate,
  getCached: getCached,
  getItem: getItem,
  setItem: setItem,
  setItemCachedSync: setItemCachedSync,
  removeItem: removeItem,
  clear: clear,
  getStorageInfo: getStorageInfo,
  writeProjectFile: writeProjectFile,
  readProjectFile: readProjectFile,
  unlinkProjectFile: unlinkProjectFile,
  writeBinaryFile: writeBinaryFile,
  readBinaryFile: readBinaryFile,
  uint8ToBase64: uint8ToBase64,
  base64ToUint8: base64ToUint8,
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
  addCloudStorage: addCloudStorage,
  updateCloudStorage: updateCloudStorage,
  queryCloudStorage: queryCloudStorage,
  removeCloudStorage: removeCloudStorage,
  mode: mode,
  backend: mode,
  getStorageStatus: getStorageStatus,
};

registerPlatform({ storage: xhsStorage });

if (typeof window !== 'undefined') {
  window.__xhsStorage = xhsStorage;
}

export default xhsStorage;
