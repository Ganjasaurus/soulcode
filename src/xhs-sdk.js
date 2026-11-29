// Authoritative Xiaohongshu (RedNote) MiniTool v9.55 (2026-11-25) JSBridge Adapter for SoulCode v2.0.
// Uses only whitelisted 2026-11-25 window.xhs.miniTool APIs. Zero external URLs, zero sunset APIs.

import { LIMITS, registerPlatform } from './contracts.js';

export var FILE_CHUNK_BYTES = 256 * 1024; // 256 KiB chunk size (multiple of 4 for Base64)
export var XHS_SNAPSHOT_MAX_BYTES = (LIMITS && LIMITS.xhsSnapshotInfoBytes) || 2048;

export function getRawXhs() {
  return typeof window !== 'undefined' && window.xhs ? window.xhs : null;
}

export function isXhsEnv() {
  return Boolean(getRawXhs());
}

export function utf8ByteLength(str) {
  var s = String(str === undefined || str === null ? '' : str);
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(s).length;
  }
  return unescape(encodeURIComponent(s)).length;
}

export function readBuildVersion(launchOptions) {
  var env = launchOptions && launchOptions.miniToolEnv;
  var value = env && env.buildVersion;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^[1-9]\d{6,}$/.test(String(value))) return null;
  var version = Number(value);
  return Number.isSafeInteger(version) ? version : null;
}

export function computeClientVersion(buildVersion) {
  return Number.isSafeInteger(buildVersion) && buildVersion > 0
    ? Math.floor(buildVersion / 1000)
    : null;
}

export function isClientVersionAtLeast(buildVersion, minimumClientVersion) {
  var cv = computeClientVersion(buildVersion);
  return cv !== null && cv >= minimumClientVersion;
}

export function getSyncBuildVersion() {
  var xhs = getRawXhs();
  return readBuildVersion(xhs && xhs.launchOptions);
}

export function getSyncClientVersion() {
  return computeClientVersion(getSyncBuildVersion());
}

var cachedBuildVersion = null;
var cachedForXhsRef = null;

export async function getBuildVersion() {
  var xhs = getRawXhs();
  if (!xhs) {
    cachedBuildVersion = null;
    cachedForXhsRef = null;
    return null;
  }
  var hasSyncEnv = Boolean(xhs.launchOptions && xhs.launchOptions.miniToolEnv);
  var sync = getSyncBuildVersion();
  if (sync !== null || hasSyncEnv) {
    cachedBuildVersion = sync;
    cachedForXhsRef = xhs;
    return sync;
  }
  if (cachedForXhsRef === xhs && cachedBuildVersion !== null) {
    return cachedBuildVersion;
  }
  var mt = xhs.miniTool;
  if (!mt || typeof mt.getLaunchOptions !== 'function') {
    cachedBuildVersion = null;
    cachedForXhsRef = xhs;
    return null;
  }
  try {
    var opts = await mt.getLaunchOptions();
    cachedBuildVersion = readBuildVersion(opts);
  } catch (e) {
    cachedBuildVersion = null;
  }
  cachedForXhsRef = xhs;
  return cachedBuildVersion;
}

export function getClientVersion(buildVersionArg) {
  if (buildVersionArg !== undefined) {
    var explicitCv = computeClientVersion(buildVersionArg);
    return explicitCv !== null ? explicitCv : 0;
  }
  var xhs = getRawXhs();
  if (xhs && xhs.launchOptions && xhs.launchOptions.miniToolEnv) {
    var syncCv = getSyncClientVersion();
    return syncCv !== null ? syncCv : 0;
  }
  if (xhs && cachedForXhsRef === xhs && cachedBuildVersion !== null) {
    var cachedCv = computeClientVersion(cachedBuildVersion);
    return cachedCv !== null ? cachedCv : 0;
  }
  // Fail closed to 0 when version is unknown/0
  return 0;
}

export async function getMiniToolForClient(minimumClientVersion, methodNames) {
  var xhs = getRawXhs();
  if (!xhs || !xhs.miniTool) return null;
  var minCv = Number(minimumClientVersion) || 0;
  if (minCv > 0) {
    var buildVersion = await getBuildVersion();
    // Fail closed when buildVersion is unknown/null/0 or below minimumClientVersion
    if (!isClientVersionAtLeast(buildVersion, minCv)) {
      return null;
    }
  }
  var mt = xhs.miniTool;
  var list = Array.isArray(methodNames) ? methodNames : [];
  for (var i = 0; i < list.length; i++) {
    if (typeof mt[list[i]] !== 'function') return null;
  }
  return mt;
}

export async function getLaunchEnvInfo() {
  var xhs = getRawXhs();
  if (!xhs) return { env: 'browser', buildVersion: null, clientVersion: 0, userDataPath: '' };
  var opts = xhs.launchOptions;
  if (!opts && xhs.miniTool && typeof xhs.miniTool.getLaunchOptions === 'function') {
    try { opts = await xhs.miniTool.getLaunchOptions(); } catch (e) { opts = null; }
  }
  var bv = readBuildVersion(opts);
  var mtEnv = (opts && opts.miniToolEnv) || {};
  return {
    env: mtEnv.env || 'develop',
    buildVersion: bv,
    clientVersion: computeClientVersion(bv) || 0,
    userDataPath: mtEnv.userDataPath || '/data/minitool/files',
    launchOptions: opts || null,
  };
}

// ---------------------------------------------------------------------------
// 3-Layer Safe Area & Capsule Clearance (--safe-t, --safe-b, --cap-w, --cap-b)
// ---------------------------------------------------------------------------

var lastWindowInfo = null;

export function applyWindowInfoToCssVars(info) {
  if (typeof document === 'undefined' || !document.documentElement) return null;
  var rootStyle = document.documentElement.style;
  if (!rootStyle) return null;

  var winW = (info && Number(info.windowWidth)) || (typeof window !== 'undefined' && window.innerWidth) || 390;
  var winH = (info && Number(info.windowHeight)) || (typeof window !== 'undefined' && window.innerHeight) || 844;
  var safeArea = (info && info.safeArea) || null;
  var safeTop = safeArea && typeof safeArea.top === 'number'
    ? Math.max(0, Math.round(safeArea.top))
    : (info && typeof info.statusBarHeight === 'number' ? Math.max(0, Math.round(info.statusBarHeight)) : 0);
  var safeBottom = safeArea && typeof safeArea.bottom === 'number'
    ? Math.max(0, Math.round(winH - safeArea.bottom))
    : 0;

  var mb = (info && info.menuButtons) || {};
  var rects = [];
  if (mb.capsule && typeof mb.capsule.bottom === 'number') {
    rects.push(mb.capsule);
  } else {
    if (mb.back && typeof mb.back.bottom === 'number') rects.push(mb.back);
    if (mb.me && typeof mb.me.bottom === 'number') rects.push(mb.me);
    if (mb.share && typeof mb.share.bottom === 'number') rects.push(mb.share);
  }

  var maxChromeBottom = safeTop;
  for (var i = 0; i < rects.length; i++) {
    var b = Number(rects[i].bottom) || 0;
    if (b > maxChromeBottom) maxChromeBottom = b;
  }

  var hasXhsChrome = Boolean(isXhsEnv() || rects.length > 0);
  var navOffset = hasXhsChrome ? Math.max(44, Math.round(maxChromeBottom - safeTop + 8)) : 0;
  var capBottom = hasXhsChrome ? Math.max(safeTop + 44, Math.round(maxChromeBottom + 8)) : safeTop;
  var capWidth = 0;
  if (hasXhsChrome) {
    if (mb.capsule && typeof mb.capsule.left === 'number') {
      capWidth = Math.max(96, Math.round(winW - mb.capsule.left + 12));
    } else {
      capWidth = 108;
    }
  }

  rootStyle.setProperty('--safe-area-inset-top', safeTop + 'px');
  rootStyle.setProperty('--safe-area-inset-bottom', safeBottom + 'px');
  rootStyle.setProperty('--safe-t', safeTop + 'px');
  rootStyle.setProperty('--safe-b', safeBottom + 'px');
  rootStyle.setProperty('--xhs-nav-offset', (hasXhsChrome ? Math.max(56, navOffset) : 56) + 'px');
  rootStyle.setProperty('--cap-w', capWidth + 'px');
  rootStyle.setProperty('--cap-b', capBottom + 'px');
  rootStyle.setProperty('--content-top', capBottom + 'px');

  lastWindowInfo = {
    windowWidth: winW,
    windowHeight: winH,
    safeTop: safeTop,
    safeBottom: safeBottom,
    maxChromeBottom: maxChromeBottom,
    capWidth: capWidth,
    capBottom: capBottom,
    navOffset: navOffset,
  };
  return lastWindowInfo;
}

export async function fetchWindowInfo() {
  var mt = await getMiniToolForClient(9490, ['getWindowInfo']);
  if (!mt) return null;
  try {
    return await mt.getWindowInfo();
  } catch (e) {
    return null;
  }
}

export async function syncSafeAreaCssVars() {
  var xhs = getRawXhs();
  var syncInfo = xhs && xhs.launchOptions && xhs.launchOptions.miniToolEnv && xhs.launchOptions.miniToolEnv.windowInfo;
  if (syncInfo) {
    applyWindowInfoToCssVars(syncInfo);
  }
  var asyncInfo = await fetchWindowInfo();
  if (asyncInfo) {
    return applyWindowInfoToCssVars(asyncInfo);
  }
  if (syncInfo) return lastWindowInfo;
  return applyWindowInfoToCssVars(null);
}

// ---------------------------------------------------------------------------
// Base64 Binary Codec & Chunked Native File Read/Write Adapters
// ---------------------------------------------------------------------------

export function uint8ToBase64(input) {
  var bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else if (Array.isArray(input)) {
    bytes = new Uint8Array(input);
  } else if (typeof input === 'string') {
    var comma = input.indexOf(',');
    if (comma !== -1 && input.slice(0, comma).indexOf('base64') !== -1) {
      return input.slice(comma + 1).replace(/\s+/g, '');
    }
    return input.replace(/\s+/g, '');
  } else {
    bytes = new Uint8Array(0);
  }
  var step = 0x6000; // multiple of 3 bytes (24576)
  var parts = [];
  for (var i = 0; i < bytes.length; i += step) {
    var sub = bytes.subarray(i, Math.min(i + step, bytes.length));
    parts.push(String.fromCharCode.apply(null, sub));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8(b64Str) {
  if (b64Str instanceof Uint8Array) return new Uint8Array(b64Str);
  if (typeof ArrayBuffer !== 'undefined' && b64Str instanceof ArrayBuffer) return new Uint8Array(b64Str);
  var clean = String(b64Str || '');
  var comma = clean.indexOf(',');
  if (comma !== -1 && clean.slice(0, comma).indexOf('base64') !== -1) {
    clean = clean.slice(comma + 1);
  }
  clean = clean.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  var bin = atob(clean);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i) & 0xff;
  }
  return out;
}

async function resolveNativeChunkLimit(mt, field, fallback) {
  if (mt && typeof mt.getFileStorageInfo === 'function') {
    try {
      var info = await mt.getFileStorageInfo();
      var limit = info && Number(info[field]);
      if (Number.isFinite(limit) && limit >= 64) {
        return Math.min(fallback, Math.floor(limit));
      }
    } catch (e) {}
  }
  return fallback;
}

export async function writeChunkedNativeFile(filePath, rawPayload, options) {
  var opts = options || {};
  var encoding = opts.encoding || 'utf8';
  var xhs = getRawXhs();
  var mt = (opts.miniTool) || (xhs && xhs.miniTool);
  if (!mt || typeof mt.writeFile !== 'function') {
    throw new Error('writeFile unavailable');
  }
  var requested = Number(opts.chunkSize) > 0 ? Number(opts.chunkSize) : FILE_CHUNK_BYTES;
  var rawChunkSize = await resolveNativeChunkLimit(mt, 'writeChunkMaxBytes', requested);
  // Keep Base64 chunks aligned to 4-char boundaries
  var chunkSize = encoding === 'base64' ? Math.max(4, rawChunkSize - (rawChunkSize % 4)) : Math.max(1, rawChunkSize);
  var strData = encoding === 'base64' && typeof rawPayload !== 'string'
    ? uint8ToBase64(rawPayload)
    : String(rawPayload === undefined || rawPayload === null ? '' : rawPayload);

  var totalLen = strData.length;
  if (totalLen === 0) {
    await mt.writeFile({
      filePath: filePath,
      data: '',
      encoding: encoding,
      position: 0,
      offset: 0,
      append: false,
      eof: true,
    });
    return { filePath: filePath, chunks: 1, totalLength: 0 };
  }

  var pos = 0;
  var chunkCount = 0;
  while (pos < totalLen) {
    var nextPos = Math.min(totalLen, pos + chunkSize);
    if (encoding !== 'base64' && nextPos > pos + 1 && nextPos < totalLen) {
      var chCode = strData.charCodeAt(nextPos - 1);
      if (chCode >= 0xd800 && chCode <= 0xdbff) {
        nextPos -= 1;
      }
    }
    var chunk = strData.slice(pos, nextPos);
    var isFirst = pos === 0;
    var isLast = nextPos >= totalLen;
    var req = {
      filePath: filePath,
      data: chunk,
      encoding: encoding,
      position: pos,
      offset: pos,
      append: !isFirst,
      eof: isLast,
    };
    if (!isFirst) {
      if (typeof mt.appendFile !== 'function') {
        throw new Error('appendFile unavailable for multi-chunk write');
      }
      await mt.appendFile(req);
    } else {
      await mt.writeFile(req);
    }
    pos = nextPos;
    chunkCount++;
  }
  return { filePath: filePath, chunks: chunkCount, totalLength: totalLen };
}

export async function readChunkedNativeFile(filePath, options) {
  var opts = options || {};
  var encoding = opts.encoding || 'utf8';
  var xhs = getRawXhs();
  var mt = (opts.miniTool) || (xhs && xhs.miniTool);
  if (!mt || typeof mt.readFile !== 'function') {
    throw new Error('readFile unavailable');
  }
  var requested = Number(opts.chunkSize) > 0 ? Number(opts.chunkSize) : FILE_CHUNK_BYTES;
  var rawChunkSize = await resolveNativeChunkLimit(mt, 'readChunkMaxBytes', requested);
  var chunkSize = encoding === 'base64' ? Math.max(4, rawChunkSize - (rawChunkSize % 4)) : Math.max(1, rawChunkSize);

  var parts = [];
  var pos = 0;
  var maxLoops = 2048;
  for (var step = 0; step < maxLoops; step++) {
    var res = await mt.readFile({
      filePath: filePath,
      encoding: encoding,
      position: pos,
      offset: pos,
      length: chunkSize,
    });
    if (res === null || res === undefined) break;
    var chunk = res && typeof res === 'object' && res.data !== undefined ? res.data : res;
    if (chunk instanceof Uint8Array || (typeof ArrayBuffer !== 'undefined' && chunk instanceof ArrayBuffer)) {
      chunk = uint8ToBase64(chunk);
    }
    var chunkStr = typeof chunk === 'string' ? chunk : String(chunk || '');
    parts.push(chunkStr);
    var advanced = 0;
    if (res && typeof res === 'object' && Number.isFinite(Number(res.bytesRead)) && Number(res.bytesRead) >= 0) {
      advanced = Number(res.bytesRead);
    } else if (res && typeof res === 'object' && typeof res.nextOffset === 'number' && res.nextOffset > pos) {
      advanced = res.nextOffset - pos;
    } else {
      advanced = chunkStr.length;
    }
    pos += advanced;

    if (res && typeof res === 'object') {
      if (res.eof === true) break;
      if (advanced <= 0) {
        if (chunkStr.length === 0) break;
        throw new Error('readFile stalled with zero bytesRead');
      }
      if (res.eof === false || res.hasMore === true) {
        continue;
      }
    }
    // If reader omitted eof flag, only continue when chunk filled request
    if (chunkStr.length < chunkSize && advanced < chunkSize) {
      break;
    }
  }
  if (opts._rawChunks) return parts;
  return parts.join('');
}

export async function writeBinaryFile(filePath, binaryData, options) {
  var b64;
  if (typeof Blob !== 'undefined' && binaryData instanceof Blob) {
    b64 = await blobToBase64(binaryData);
  } else {
    b64 = uint8ToBase64(binaryData);
  }
  var opts = Object.assign({}, options || {}, { encoding: 'base64' });
  return await writeChunkedNativeFile(filePath, b64, opts);
}

export async function readBinaryFile(filePath, options) {
  var opts = Object.assign({}, options || {}, { encoding: 'base64', _rawChunks: true });
  var chunks = await readChunkedNativeFile(filePath, opts);
  if (typeof chunks === 'string') return base64ToUint8(chunks);
  var list = Array.isArray(chunks) ? chunks : [];
  if (list.length === 1) return base64ToUint8(list[0]);
  var decoded = [];
  var total = 0;
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (!s) continue;
    var u8 = base64ToUint8(s);
    decoded.push(u8);
    total += u8.length;
  }
  var out = new Uint8Array(total);
  var off = 0;
  for (var j = 0; j < decoded.length; j++) {
    out.set(decoded[j], off);
    off += decoded[j].length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Media, Temp Files, Photo Album, Post Note, Share & Comment Composer
// ---------------------------------------------------------------------------

export async function writeTempDataUri(dataUri) {
  if (typeof dataUri !== 'string' || dataUri.indexOf('data:') !== 0 || dataUri.indexOf(';base64,') === -1) {
    throw new Error('writeTempFile requires a complete data:<mime>;base64,... URI');
  }
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.writeTempFile !== 'function') {
    return { filePath: dataUri, simulated: true };
  }
  return await mt.writeTempFile({ data: dataUri });
}

export async function saveImageDataUriToAlbum(dataUri) {
  var mt = await getMiniToolForClient(9420, ['saveImageToPhotosAlbum']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var targetPath = dataUri;
  if (typeof mt.writeTempFile === 'function') {
    var tmp = await writeTempDataUri(dataUri);
    if (tmp && tmp.filePath) targetPath = tmp.filePath;
  }
  await mt.saveImageToPhotosAlbum({ filePath: targetPath });
  return { ok: true, filePath: targetPath };
}

export async function postNoteWithImage(options) {
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.postNote !== 'function') {
    return { ok: false, reason: 'unsupported' };
  }
  var opts = options || {};
  var imgUrl = opts.imageDataUri;
  if (typeof mt.writeTempFile === 'function' && imgUrl && imgUrl.indexOf('data:') === 0) {
    try {
      var tmp = await writeTempDataUri(imgUrl);
      if (tmp && tmp.filePath) imgUrl = tmp.filePath;
    } catch (e) {}
  }
  var payload = {
    mediaInfo: {
      image_resources: [{ url: imgUrl }],
    },
  };
  if (typeof opts.title === 'string' && opts.title.trim()) {
    payload.title = Array.from(opts.title.trim()).slice(0, LIMITS.xhsPostTitleChars).join('');
  }
  if (typeof opts.content === 'string' && opts.content.trim()) {
    payload.content = opts.content.trim().slice(0, LIMITS.xhsPostContentChars);
  }
  var bv = await getBuildVersion();
  // Fail closed on unknown/null version for v9.43+ pageType field
  if (isClientVersionAtLeast(bv, 9430)) {
    payload.pageType = 'photo_publish';
  }
  await mt.postNote(payload);
  return { ok: true, filePath: imgUrl };
}

export function buildBoundedSnapshotInfo(snapshotInput, maxBytes) {
  var limit = Number(maxBytes) > 0 ? Math.min(Number(maxBytes), XHS_SNAPSHOT_MAX_BYTES) : XHS_SNAPSHOT_MAX_BYTES;
  if (snapshotInput === null || snapshotInput === undefined || snapshotInput === '') return '';

  if (typeof snapshotInput === 'string') {
    if (utf8ByteLength(snapshotInput) <= limit) {
      // If it looks like JSON, ensure it parses cleanly (never emit half-sliced JSON)
      var trimmed = snapshotInput.trim();
      if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
        try {
          JSON.parse(trimmed);
          return trimmed;
        } catch (e) {
          return JSON.stringify({ format: 'soulcode-snapshot', version: 2 });
        }
      }
      return snapshotInput;
    }
    // Never slice a SOUL1: share code or JSON string mid-payload!
    return JSON.stringify({ format: 'soulcode-snapshot', version: 2, codeOmitted: true });
  }

  if (typeof snapshotInput === 'object') {
    var base = {
      format: 'soulcode-snapshot',
      version: 2,
      id: String(snapshotInput.id || 'p1').slice(0, 40),
      name: String(snapshotInput.name || 'SoulCode').slice(0, 40),
      genre: String(snapshotInput.genre || 'quest').slice(0, 24),
      mode: String(snapshotInput.mode || '3d').slice(0, 8),
      scenes: typeof snapshotInput.scenes === 'number'
        ? snapshotInput.scenes
        : (Array.isArray(snapshotInput.scenes) ? snapshotInput.scenes.length : 1),
    };
    if (typeof snapshotInput.shareCode === 'string' && snapshotInput.shareCode) {
      var fullCandidate = JSON.stringify(Object.assign({}, base, { shareCode: snapshotInput.shareCode }));
      if (utf8ByteLength(fullCandidate) <= limit) {
        return fullCandidate;
      }
    }
    var baseJson = JSON.stringify(base);
    if (utf8ByteLength(baseJson) <= limit) return baseJson;
    return JSON.stringify({ format: 'soulcode-snapshot', version: 2 });
  }
  return '';
}

export async function openCommentComposer(options) {
  var mt = await getMiniToolForClient(9490, ['interactionOpenApi']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var opts = options || {};
  var payload = { action: 'post_comment' };
  if (typeof opts.content === 'string' && opts.content) {
    payload.content = opts.content.slice(0, LIMITS.xhsPostContentChars);
  }
  if (opts.imageDataUri && typeof mt.writeTempFile === 'function') {
    var tmp = await writeTempDataUri(opts.imageDataUri);
    if (tmp && tmp.filePath) {
      payload.media_bean = [{ media_type: 'image', cover_image_url: tmp.filePath }];
    }
  }
  if (opts.snapshotInfo !== undefined && opts.snapshotInfo !== null && opts.snapshotInfo !== '') {
    var boundedSnap = buildBoundedSnapshotInfo(opts.snapshotInfo, XHS_SNAPSHOT_MAX_BYTES);
    if (boundedSnap) {
      payload.miniToolSnapshotInfo = boundedSnap;
    }
  }
  var res = await mt.interactionOpenApi({ payload: payload });
  return { ok: true, result: res, payload: payload };
}

export async function canShare() {
  var mt = await getMiniToolForClient(9530, ['share']);
  return Boolean(mt);
}

export async function shareMiniTool(options) {
  var mt = await getMiniToolForClient(9530, ['share']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var opts = options || {};
  if (opts.type === 'image' && opts.imageDataUri) {
    var target = opts.imageDataUri;
    if (typeof mt.writeTempFile === 'function') {
      try {
        var tmp = await writeTempDataUri(opts.imageDataUri);
        if (tmp && tmp.filePath) target = tmp.filePath;
      } catch (e) {}
    }
    await mt.share({ type: 'image', image_resource: target });
    return { ok: true, type: 'image' };
  }
  await mt.share({ type: 'card' });
  return { ok: true, type: 'card' };
}

// ---------------------------------------------------------------------------
// Haptics, Screen WakeLock, Author Tipping & Close Retention
// ---------------------------------------------------------------------------

var lastVibrateAt = 0;

export function vibrateShort(type) {
  var kind = type === 'heavy' || type === 'medium' ? type : 'light';
  var now = Date.now();
  if (now - lastVibrateAt < 50) return;
  lastVibrateAt = now;
  var cv = getSyncClientVersion();
  if (cv !== null && cv < 9500) return;
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.vibrateShort === 'function') {
    if (cv === null) {
      getMiniToolForClient(9500, ['vibrateShort']).then(function (okMt) {
        if (okMt) {
          var p = okMt.vibrateShort({ type: kind });
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      });
      return;
    }
    try {
      var res = mt.vibrateShort({ type: kind });
      if (res && typeof res.catch === 'function') res.catch(function () {});
    } catch (e) {}
  }
}

export function vibrateLong() {
  var cv = getSyncClientVersion();
  if (cv !== null && cv < 9500) return;
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.vibrateLong !== 'function') return;
  if (cv === null) {
    getMiniToolForClient(9500, ['vibrateLong']).then(function (okMt) {
      if (okMt) {
        var p = okMt.vibrateLong({});
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
    });
    return;
  }
  try {
    var res = mt.vibrateLong({});
    if (res && typeof res.catch === 'function') res.catch(function () {});
  } catch (e) {}
}

var lastKeepScreenOn = null;
var lastKeepScreenOnMt = null;

export async function setKeepScreenOn(keepOn) {
  var rawFlag = keepOn && typeof keepOn === 'object'
    ? (keepOn.keepScreenOn !== undefined ? keepOn.keepScreenOn : keepOn.enabled)
    : keepOn;
  var flag = Boolean(rawFlag);
  var mt = await getMiniToolForClient(9550, ['setKeepScreenOn']);
  if (!mt) return false;
  if (lastKeepScreenOnMt === mt && flag === lastKeepScreenOn) return true;
  try {
    await mt.setKeepScreenOn({ keepScreenOn: flag });
    lastKeepScreenOn = flag;
    lastKeepScreenOnMt = mt;
    return true;
  } catch (e) {
    return false;
  }
}

export async function canRewardAuthor() {
  var mt = await getMiniToolForClient(9533, ['rewardAuthor']);
  return Boolean(mt);
}

export async function rewardAuthor() {
  var mt = await getMiniToolForClient(9533, ['rewardAuthor']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  try {
    await mt.rewardAuthor();
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e && e.errMsg) || 'failed' };
  }
}

export async function setCloseRetentionEnabled(enabled) {
  var rawFlag = enabled && typeof enabled === 'object'
    ? (enabled.enabled !== undefined ? enabled.enabled : enabled.keepScreenOn)
    : enabled;
  var flag = Boolean(rawFlag);
  var mt = await getMiniToolForClient(9533, ['setCloseRetentionEnabled']);
  if (!mt) return false;
  try {
    await mt.setCloseRetentionEnabled({ enabled: flag });
    return true;
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Gyroscope (startGyroscope / stopGyroscope / onGyroscopeChange)
// ---------------------------------------------------------------------------

var gyroActive = false;
var gyroListeners = [];
var boundGyroHandler = null;

function clampUnit(v) {
  var n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1, Math.min(1, n));
}

export function startGyro(callback, interval) {
  if (typeof callback === 'function' && gyroListeners.indexOf(callback) === -1) {
    gyroListeners.push(callback);
  }
  // XHS startGyroscope interval must be 'ui' or 'normal' (never WeChat 'game')
  var safeInterval = interval === 'normal' ? 'normal' : 'ui';
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.startGyroscope === 'function' && !gyroActive) {
    gyroActive = true;
    var handler = function (res) {
      var gx = clampUnit(res && (res.x !== undefined ? res.x : res.gamma));
      var gy = clampUnit(res && (res.y !== undefined ? res.y : res.beta));
      var payload = { gyroX: gx, gyroY: gy, raw: res };
      var snap = gyroListeners.slice();
      for (var i = 0; i < snap.length; i++) {
        try { snap[i](payload); } catch (e) {}
      }
    };
    boundGyroHandler = handler;

    var rollbackGyro = function () {
      var idx = gyroListeners.indexOf(callback);
      if (idx !== -1) gyroListeners.splice(idx, 1);
      if (mt && typeof mt.offGyroscopeChange === 'function' && handler) {
        try { mt.offGyroscopeChange(handler); } catch (e) {}
      }
      if (boundGyroHandler === handler) {
        boundGyroHandler = null;
      }
      gyroActive = false;
    };

    try {
      if (typeof mt.onGyroscopeChange === 'function') {
        mt.onGyroscopeChange(handler);
      }
      var p = mt.startGyroscope({ interval: safeInterval });
      if (p && typeof p.then === 'function') {
        p.then(
          function (res) {
            if (res && typeof res.errMsg === 'string' && res.errMsg.indexOf(':fail') !== -1) {
              rollbackGyro();
            }
          },
          function () {
            rollbackGyro();
          }
        );
      }
    } catch (e) {
      rollbackGyro();
    }
  }
  return function unsubscribeGyro() {
    var idx = gyroListeners.indexOf(callback);
    if (idx !== -1) gyroListeners.splice(idx, 1);
    if (!gyroListeners.length) stopGyro();
  };
}

export function stopGyro() {
  gyroListeners.length = 0;
  if (!gyroActive && !boundGyroHandler) return;
  gyroActive = false;
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  var handler = boundGyroHandler;
  boundGyroHandler = null;
  if (!mt) return;
  try {
    if (typeof mt.offGyroscopeChange === 'function' && handler) {
      mt.offGyroscopeChange(handler);
    }
  } catch (e) {}
  try {
    if (typeof mt.stopGyroscope === 'function') {
      var p = mt.stopGyroscope({});
      if (p && typeof p.catch === 'function') p.catch(function () {});
    }
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Leaderboards (submitScore / getRankList / getMyRank)
// ---------------------------------------------------------------------------

var localScores = {};

var VALID_PERIODS = { day: 1, week: 1, month: 1, all: 1 };

function normalizeBoardAndPeriod(opts) {
  var o = opts || {};
  var rawBoard = o.board !== undefined ? Number(o.board) : Number(o.rankType);
  var board = Number.isFinite(rawBoard)
    ? Math.max(1, Math.min(5, Math.round(rawBoard)))
    : 1;
  var period = 'all';
  if (typeof o.period === 'string' && VALID_PERIODS[o.period]) {
    period = o.period;
  } else if (o.period !== undefined && Number.isFinite(Number(o.period))) {
    period = Math.max(0, Math.round(Number(o.period)));
  }
  var rankType = String(o.rankType !== undefined ? o.rankType : 'default');
  return { board: board, period: period, rankType: rankType };
}

export async function submitScore(options) {
  var opts = options || {};
  var bp = normalizeBoardAndPeriod(opts);
  var score = Math.max(0, Math.round(Number(opts.score) || 0));
  var scoreKey = bp.rankType + ':' + bp.board + ':' + bp.period;
  if (!localScores[scoreKey] || score > localScores[scoreKey]) {
    localScores[scoreKey] = score;
  }
  if (!localScores[bp.rankType] || score > localScores[bp.rankType]) {
    localScores[bp.rankType] = score;
  }
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.submitScore === 'function') {
    try {
      var res = await mt.submitScore({
        board: bp.board,
        period: bp.period,
        score: score,
        rankType: bp.rankType,
      });
      var data = res && res.data !== undefined ? res.data : res;
      return { ok: true, board: bp.board, period: bp.period, rankType: bp.rankType, score: score, data: data };
    } catch (e) {
      return { ok: false, board: bp.board, period: bp.period, rankType: bp.rankType, score: score, simulated: true };
    }
  }
  return { ok: true, board: bp.board, period: bp.period, rankType: bp.rankType, score: score, simulated: true };
}

export async function getRankList(options) {
  var opts = options || {};
  var bp = normalizeBoardAndPeriod(opts);
  var pageNum = Math.max(1, Math.round(Number(opts.pageNum) || 1));
  var pageSize = Math.max(1, Math.round(Number(opts.pageSize || opts.limit) || 10));
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.getRankList === 'function') {
    try {
      var res = await mt.getRankList({
        board: bp.board,
        period: bp.period,
        pageNum: pageNum,
        pageSize: pageSize,
        rankType: bp.rankType,
      });
      var data = res && res.data !== undefined ? res.data : res;
      if (Array.isArray(data)) return data;
      if (data && typeof data === 'object') {
        if (Array.isArray(data.rankList)) return data.rankList;
        if (Array.isArray(data.list)) return data.list;
        if (Array.isArray(data.items)) return data.items;
      }
      if (res && Array.isArray(res.rankList)) return res.rankList;
      return [];
    } catch (e) {
      return [];
    }
  }
  var scoreKey = bp.rankType + ':' + bp.board + ':' + bp.period;
  var myBest = localScores[scoreKey] !== undefined ? localScores[scoreKey] : localScores[bp.rankType];
  return myBest !== undefined ? [{ rank: 1, nickname: 'You', score: myBest, board: bp.board, period: bp.period }] : [];
}

export async function getMyRank(options) {
  var opts = options || {};
  var bp = normalizeBoardAndPeriod(opts);
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.getMyRank === 'function') {
    try {
      var res = await mt.getMyRank({
        board: bp.board,
        period: bp.period,
        rankType: bp.rankType,
      });
      return res && res.data !== undefined ? res.data : res;
    } catch (e) {
      return null;
    }
  }
  var scoreKey = bp.rankType + ':' + bp.board + ':' + bp.period;
  var myBest = localScores[scoreKey] !== undefined ? localScores[scoreKey] : localScores[bp.rankType];
  return myBest !== undefined ? { rank: 1, score: myBest, board: bp.board, period: bp.period } : null;
}

// ---------------------------------------------------------------------------
// CloudStorage (v9.53+ addCloudStorage / updateCloudStorage / queryCloudStorage / removeCloudStorage)
// ---------------------------------------------------------------------------

function checkCloudResultOk(res) {
  if (!res || typeof res !== 'object') return false;
  if (res.ok === false || res.success === false) return false;
  if (typeof res.errMsg === 'string' && /:fail\b/i.test(res.errMsg)) return false;
  if (res.status !== undefined && res.status !== 0 && res.status !== 'ok' && res.status !== true) return false;
  var items = (res.data && res.data.items) || res.items;
  if (Array.isArray(items)) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && it.status !== undefined && it.status !== 0 && it.status !== 'ok' && it.status !== true) {
        return false;
      }
    }
  }
  return true;
}

export async function addCloudStorage(options) {
  var mt = await getMiniToolForClient(9530, ['addCloudStorage']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var opts = options || {};
  var collection = String(opts.collection || 'soulcode_projects');
  var items = Array.isArray(opts.items)
    ? opts.items
    : (opts.item ? [opts.item] : (opts.data !== undefined ? [opts.data] : []));
  var firstItem = items.length === 1 ? items[0] : items;
  var firstData = typeof firstItem === 'string' ? firstItem : JSON.stringify(firstItem);
  var contentObj = items.length === 1 && firstItem && typeof firstItem === 'object' ? firstItem : { value: firstData };
  var res = await mt.addCloudStorage({
    collection: collection,
    content: contentObj,
    items: items,
    data: firstData,
  });
  var ok = checkCloudResultOk(res);
  var data = res && res.data !== undefined ? res.data : res;
  var ids = (data && data.ids) || (res && res.ids) || ((data && data.id) ? [data.id] : ((res && res.id) ? [res.id] : []));
  return {
    ok: ok,
    collection: collection,
    id: ids[0] || (data && data.id) || (res && res.id) || null,
    ids: ids,
    items: (data && data.items) || items,
    result: res,
  };
}

export async function updateCloudStorage(options) {
  var mt = await getMiniToolForClient(9530, ['updateCloudStorage']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var opts = options || {};
  var collection = String(opts.collection || 'soulcode_projects');
  var items = Array.isArray(opts.items)
    ? opts.items
    : (opts.item ? [opts.item] : (opts.data !== undefined ? [{ id: opts.id, data: opts.data }] : []));
  var id = opts.id || (items[0] && items[0].id) || '';
  var serialized = typeof opts.data === 'string'
    ? opts.data
    : JSON.stringify(opts.data !== undefined ? opts.data : (items[0] || {}));
  var contentVal = typeof opts.content === 'object' && opts.content
    ? opts.content
    : (items[0] && typeof items[0] === 'object' ? items[0] : serialized);
  var res = await mt.updateCloudStorage({
    collection: collection,
    id: id,
    content: contentVal,
    items: items,
    data: serialized,
  });
  var ok = checkCloudResultOk(res);
  var data = res && res.data !== undefined ? res.data : res;
  return {
    ok: ok,
    collection: collection,
    id: id,
    items: (data && data.items) || items,
    result: res,
  };
}

export async function queryCloudStorage(options) {
  var mt = await getMiniToolForClient(9530, ['queryCloudStorage']);
  if (!mt) return { ok: false, collection: String((options && options.collection) || 'soulcode_projects'), items: [], nextCursor: null };
  var opts = options || {};
  var collection = String(opts.collection || 'soulcode_projects');
  var req = {
    collection: collection,
  };
  if (opts.cursor !== undefined || opts.nextCursor !== undefined) {
    req.cursor = String(opts.cursor !== undefined ? opts.cursor : opts.nextCursor);
    req.nextCursor = req.cursor;
  }
  if (opts.limit !== undefined) {
    req.limit = Math.max(1, Math.round(Number(opts.limit) || 20));
  }
  if (Array.isArray(opts.ids)) {
    req.ids = opts.ids.map(String);
  }
  var res = await mt.queryCloudStorage(req);
  var body = res && res.data !== undefined ? res.data : res;
  var items = Array.isArray(body)
    ? body
    : ((body && (body.items || body.list || body.data)) || (res && (res.items || res.list)) || []);
  if (!Array.isArray(items)) items = [];
  var nextCursor = (body && (body.nextCursor !== undefined ? body.nextCursor : body.cursor))
    || (res && (res.nextCursor !== undefined ? res.nextCursor : res.cursor))
    || null;
  return {
    ok: true,
    collection: collection,
    items: items,
    nextCursor: nextCursor,
    result: res,
  };
}

export async function removeCloudStorage(options) {
  var mt = await getMiniToolForClient(9530, ['removeCloudStorage']);
  if (!mt) return { ok: false, reason: 'unsupported' };
  var opts = typeof options === 'string' || Array.isArray(options)
    ? { ids: Array.isArray(options) ? options : [options] }
    : (options || {});
  var collection = String(opts.collection || 'soulcode_projects');
  var ids = Array.isArray(opts.ids)
    ? opts.ids.map(String).filter(Boolean)
    : (opts.id ? [String(opts.id)] : []);
  if (!ids.length) return { ok: false, reason: 'missing_ids' };
  var res = await mt.removeCloudStorage({
    collection: collection,
    ids: ids,
    id: ids[0],
  });
  return {
    ok: true,
    collection: collection,
    ids: ids,
    result: res,
  };
}

// ---------------------------------------------------------------------------
// File Export & Share Card Modal Hook (Zero <a download> in RedNote container)
// ---------------------------------------------------------------------------

var shareModalHandler = null;

export function registerShareCardModalHandler(fn) {
  if (typeof fn === 'function') shareModalHandler = fn;
}

export function openShareCardModal(ctx) {
  if (typeof shareModalHandler === 'function') {
    return shareModalHandler(ctx || {});
  }
  return null;
}

function blobToDataUrl(blob) {
  return new Promise(function (resolve, reject) {
    if (typeof FileReader !== 'function') {
      reject(new Error('FileReader unavailable'));
      return;
    }
    var reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { reject(reader.error || new Error('FileReader failed')); };
    reader.readAsDataURL(blob);
  });
}

function blobToBase64(blob) {
  if (!blob) return Promise.resolve('');
  if (typeof blob === 'string') return Promise.resolve(uint8ToBase64(blob));
  if (blob instanceof Uint8Array || (typeof ArrayBuffer !== 'undefined' && (blob instanceof ArrayBuffer || (ArrayBuffer.isView && ArrayBuffer.isView(blob))))) {
    return Promise.resolve(uint8ToBase64(blob));
  }
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then(function (ab) { return uint8ToBase64(new Uint8Array(ab)); });
  }
  if (typeof FileReader === 'function') {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var res = reader.result;
        if (typeof res === 'string') {
          var c = res.indexOf(',');
          resolve(c !== -1 ? res.slice(c + 1).replace(/\s+/g, '') : res.replace(/\s+/g, ''));
        } else if (res) {
          resolve(uint8ToBase64(new Uint8Array(res)));
        } else {
          resolve('');
        }
      };
      reader.onerror = function () { reject(reader.error || new Error('FileReader failed')); };
      if (typeof reader.readAsArrayBuffer === 'function') {
        reader.readAsArrayBuffer(blob);
      } else {
        reader.readAsDataURL(blob);
      }
    });
  }
  return Promise.reject(new Error('Binary reader unavailable'));
}

export async function exportFile(blob, name) {
  var filename = String(name || 'soulcode-export');
  var mime = (blob && blob.type) || '';
  var isImage = /^image\/(png|jpeg|webp|gif)/i.test(mime) || /\.(png|jpe?g|webp|gif)$/i.test(filename);

  if (isImage && blob) {
    try {
      var dataUri;
      if (typeof blob === 'string') {
        dataUri = blob.indexOf('data:') === 0 ? blob : 'data:image/png;base64,' + blob;
      } else if (blob instanceof Uint8Array || (typeof ArrayBuffer !== 'undefined' && blob instanceof ArrayBuffer)) {
        dataUri = 'data:' + (mime || 'image/png') + ';base64,' + uint8ToBase64(blob);
      } else {
        dataUri = await blobToDataUrl(blob);
      }
      var saved = await saveImageDataUriToAlbum(dataUri);
      if (saved && saved.ok) return { ok: true, method: 'album', filePath: saved.filePath };
    } catch (e) {}
  }

  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.writeFile === 'function' && blob !== undefined && blob !== null) {
    try {
      var envInfo = await getLaunchEnvInfo();
      var baseDir = envInfo.userDataPath || '/data/minitool/files';
      var safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      var targetPath = baseDir + '/' + safeName;
      if (typeof blob === 'string') {
        await writeChunkedNativeFile(targetPath, blob, { encoding: 'utf8', miniTool: mt });
      } else {
        var b64 = await blobToBase64(blob);
        await writeChunkedNativeFile(targetPath, b64, { encoding: 'base64', miniTool: mt });
      }
      return { ok: true, method: 'writeFile', filePath: targetPath };
    } catch (e) {}
  }

  if (mt && typeof mt.saveFile === 'function' && blob) {
    try {
      var uri;
      if (typeof blob === 'string') {
        uri = blob.indexOf('data:') === 0 ? blob : 'data:image/png;base64,' + btoa(unescape(encodeURIComponent(blob)));
      } else {
        var rawB64 = await blobToBase64(blob);
        uri = 'data:image/png;base64,' + rawB64;
      }
      var tmp = await writeTempDataUri(uri);
      if (tmp && tmp.filePath) {
        var res = await mt.saveFile({ tempFilePath: tmp.filePath });
        return { ok: true, method: 'saveFile', filePath: (res && res.savedFilePath) || tmp.filePath };
      }
    } catch (e) {}
  }

  return { ok: false, reason: 'unsupported' };
}

export function getLaunchPayload() {
  var raw = '';
  try {
    var xhs = getRawXhs();
    var opts = (xhs && xhs.launchOptions) || null;
    var q = opts && opts.query;
    if (q && typeof q.play === 'string' && q.play) raw = q.play;
    else if (q && typeof q.code === 'string' && q.code) raw = q.code;
    var snap = opts && opts.snapshotInfo;
    if (!raw && snap) {
      var snapObj = typeof snap === 'string' ? JSON.parse(snap) : snap;
      if (snapObj && typeof snapObj.shareCode === 'string') raw = snapObj.shareCode;
    }
  } catch (e) {}
  if (!raw && typeof window !== 'undefined' && window.location) {
    try {
      var hash = String(window.location.hash || '');
      var mHash = hash.match(/[#&?]play=([^&]+)/);
      if (mHash && mHash[1]) raw = decodeURIComponent(mHash[1]);
    } catch (e) {}
    if (!raw) {
      try {
        var search = String(window.location.search || '');
        var mSearch = search.match(/[?&]play=([^&#]+)/);
        if (mSearch && mSearch[1]) raw = decodeURIComponent(mSearch[1]);
      } catch (e) {}
    }
  }
  raw = String(raw || '').trim();
  if (!raw) return null;
  if (raw.indexOf('SOUL1:') >= 0) {
    raw = raw.replace(/\s+/g, '');
    return { kind: 'code', code: raw };
  }
  if (/^[a-z0-9_-]{1,24}$/i.test(raw)) {
    return { kind: 'starter', id: raw };
  }
  return null;
}

export async function copyTextCompat(text) {
  var value = String(text || '');
  if (!value) return { ok: false, reason: 'empty' };
  var mt = await getMiniToolForClient(9460, ['setClipboardData']);
  if (mt && typeof mt.setClipboardData === 'function') {
    try {
      await callMiniToolAsync(mt, 'setClipboardData', { data: value });
      return { ok: true, method: 'xhs' };
    } catch (e) {}
  }
  return { ok: false, reason: 'unsupported' };
}

export var xhsSdk = {
  FILE_CHUNK_BYTES: FILE_CHUNK_BYTES,
  getRawXhs: getRawXhs,
  isXhsEnv: isXhsEnv,
  utf8ByteLength: utf8ByteLength,
  readBuildVersion: readBuildVersion,
  getBuildVersion: getBuildVersion,
  getClientVersion: getClientVersion,
  isClientVersionAtLeast: isClientVersionAtLeast,
  getSyncBuildVersion: getSyncBuildVersion,
  getSyncClientVersion: getSyncClientVersion,
  getMiniToolForClient: getMiniToolForClient,
  getLaunchEnvInfo: getLaunchEnvInfo,
  applyWindowInfoToCssVars: applyWindowInfoToCssVars,
  fetchWindowInfo: fetchWindowInfo,
  syncSafeAreaCssVars: syncSafeAreaCssVars,
  uint8ToBase64: uint8ToBase64,
  base64ToUint8: base64ToUint8,
  writeChunkedNativeFile: writeChunkedNativeFile,
  readChunkedNativeFile: readChunkedNativeFile,
  writeBinaryFile: writeBinaryFile,
  readBinaryFile: readBinaryFile,
  writeTempDataUri: writeTempDataUri,
  saveImageDataUriToAlbum: saveImageDataUriToAlbum,
  postNoteWithImage: postNoteWithImage,
  buildBoundedSnapshotInfo: buildBoundedSnapshotInfo,
  openCommentComposer: openCommentComposer,
  canShare: canShare,
  shareMiniTool: shareMiniTool,
  vibrateShort: vibrateShort,
  vibrateLong: vibrateLong,
  setKeepScreenOn: setKeepScreenOn,
  canRewardAuthor: canRewardAuthor,
  rewardAuthor: rewardAuthor,
  setCloseRetentionEnabled: setCloseRetentionEnabled,
  startGyro: startGyro,
  stopGyro: stopGyro,
  submitScore: submitScore,
  getRankList: getRankList,
  getMyRank: getMyRank,
  addCloudStorage: addCloudStorage,
  updateCloudStorage: updateCloudStorage,
  queryCloudStorage: queryCloudStorage,
  removeCloudStorage: removeCloudStorage,
  registerShareCardModalHandler: registerShareCardModalHandler,
  openShareCardModal: openShareCardModal,
  getLaunchPayload: getLaunchPayload,
  copyTextCompat: copyTextCompat,
  exportFile: exportFile,
};

registerPlatform({ sdk: xhsSdk });

if (typeof window !== 'undefined') {
  window.__xhsSdk = xhsSdk;
}

export default xhsSdk;
