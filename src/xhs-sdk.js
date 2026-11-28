// Authoritative Xiaohongshu (RedNote) MiniTool v9.55 (2026-11-25) JSBridge Adapter for SoulCode v2.0.
// Uses only whitelisted 2026-11-25 window.xhs.miniTool APIs. Zero external URLs, zero sunset APIs.

import { LIMITS, registerPlatform } from './contracts.js';

export function getRawXhs() {
  return typeof window !== 'undefined' && window.xhs ? window.xhs : null;
}

export function isXhsEnv() {
  return Boolean(getRawXhs());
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
var buildVersionResolved = false;

export async function getBuildVersion() {
  var sync = getSyncBuildVersion();
  if (sync !== null) {
    cachedBuildVersion = sync;
    buildVersionResolved = true;
    return sync;
  }
  if (buildVersionResolved) return cachedBuildVersion;
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.getLaunchOptions !== 'function') {
    buildVersionResolved = true;
    cachedBuildVersion = null;
    return null;
  }
  try {
    var opts = await mt.getLaunchOptions();
    cachedBuildVersion = readBuildVersion(opts);
  } catch (e) {
    cachedBuildVersion = null;
  }
  buildVersionResolved = true;
  return cachedBuildVersion;
}

export function getClientVersion(buildVersionArg) {
  if (buildVersionArg !== undefined) {
    return computeClientVersion(buildVersionArg);
  }
  var syncCv = getSyncClientVersion();
  if (syncCv !== null) return syncCv;
  if (cachedBuildVersion !== null) return computeClientVersion(cachedBuildVersion);
  return isXhsEnv() ? 9550 : 0;
}

export async function getMiniToolForClient(minimumClientVersion, methodNames) {
  var xhs = getRawXhs();
  if (!xhs || !xhs.miniTool) return null;
  var buildVersion = await getBuildVersion();
  if (buildVersion !== null && !isClientVersionAtLeast(buildVersion, minimumClientVersion)) {
    return null;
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
  if (!opts && xhs.miniTool && typeof xhs.miniTool.getLaunchOptions !== 'undefined') {
    try { opts = await xhs.miniTool.getLaunchOptions(); } catch (e) { opts = null; }
  }
  var bv = readBuildVersion(opts);
  var mtEnv = (opts && opts.miniToolEnv) || {};
  return {
    env: mtEnv.env || 'develop',
    buildVersion: bv,
    clientVersion: computeClientVersion(bv) || 9550,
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
  if (bv === null || isClientVersionAtLeast(bv, 9430)) {
    payload.pageType = 'photo_publish';
  }
  await mt.postNote(payload);
  return { ok: true, filePath: imgUrl };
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
  if (typeof opts.snapshotInfo === 'string' && opts.snapshotInfo) {
    payload.miniToolSnapshotInfo = opts.snapshotInfo.slice(0, 1800);
  }
  var res = await mt.interactionOpenApi({ payload: payload });
  return { ok: true, result: res };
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
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt || typeof mt.vibrateLong !== 'function') return;
  try {
    var res = mt.vibrateLong({});
    if (res && typeof res.catch === 'function') res.catch(function () {});
  } catch (e) {}
}

var lastKeepScreenOn = null;

export async function setKeepScreenOn(keepOn) {
  var flag = Boolean(keepOn);
  if (flag === lastKeepScreenOn) return true;
  var mt = await getMiniToolForClient(9550, ['setKeepScreenOn']);
  if (!mt) return false;
  lastKeepScreenOn = flag;
  try {
    await mt.setKeepScreenOn({ keepScreenOn: flag });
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
  var mt = await getMiniToolForClient(9533, ['setCloseRetentionEnabled']);
  if (!mt) return false;
  try {
    await mt.setCloseRetentionEnabled({ enabled: Boolean(enabled) });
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
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.startGyroscope === 'function' && !gyroActive) {
    gyroActive = true;
    boundGyroHandler = function (res) {
      var gx = clampUnit(res && (res.x !== undefined ? res.x : res.gamma));
      var gy = clampUnit(res && (res.y !== undefined ? res.y : res.beta));
      var payload = { gyroX: gx, gyroY: gy, raw: res };
      for (var i = 0; i < gyroListeners.length; i++) {
        try { gyroListeners[i](payload); } catch (e) {}
      }
    };
    try {
      if (typeof mt.onGyroscopeChange === 'function') {
        mt.onGyroscopeChange(boundGyroHandler);
      }
      var p = mt.startGyroscope({ interval: interval || 'game' });
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }
  return function unsubscribeGyro() {
    var idx = gyroListeners.indexOf(callback);
    if (idx !== -1) gyroListeners.splice(idx, 1);
    if (!gyroListeners.length) stopGyro();
  };
}

export function stopGyro() {
  gyroListeners.length = 0;
  if (!gyroActive) return;
  gyroActive = false;
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (!mt) return;
  try {
    if (typeof mt.offGyroscopeChange === 'function' && boundGyroHandler) {
      mt.offGyroscopeChange(boundGyroHandler);
    }
  } catch (e) {}
  boundGyroHandler = null;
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

export async function submitScore(options) {
  var opts = options || {};
  var rankType = String(opts.rankType || 'default');
  var score = Math.max(0, Math.round(Number(opts.score) || 0));
  if (!localScores[rankType] || score > localScores[rankType]) {
    localScores[rankType] = score;
  }
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.submitScore === 'function') {
    try {
      await mt.submitScore({ rankType: rankType, score: score });
      return { ok: true, rankType: rankType, score: score };
    } catch (e) {
      return { ok: false, rankType: rankType, score: score, simulated: true };
    }
  }
  return { ok: true, rankType: rankType, score: score, simulated: true };
}

export async function getRankList(options) {
  var opts = options || {};
  var rankType = String(opts.rankType || 'default');
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.getRankList === 'function') {
    try {
      var res = await mt.getRankList({
        rankType: rankType,
        pageNum: Number(opts.pageNum) || 1,
        pageSize: Number(opts.pageSize) || 10,
      });
      return (res && res.rankList) || [];
    } catch (e) {}
  }
  var myBest = localScores[rankType];
  return myBest !== undefined ? [{ rank: 1, nickname: 'You', score: myBest }] : [];
}

export async function getMyRank(options) {
  var opts = options || {};
  var rankType = String(opts.rankType || 'default');
  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.getMyRank === 'function') {
    try {
      return await mt.getMyRank({ rankType: rankType });
    } catch (e) {}
  }
  var myBest = localScores[rankType];
  return myBest !== undefined ? { rank: 1, score: myBest } : null;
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

function blobToText(blob) {
  if (blob && typeof blob.text === 'function') return blob.text();
  return new Promise(function (resolve, reject) {
    if (typeof FileReader !== 'function') {
      reject(new Error('FileReader unavailable'));
      return;
    }
    var reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { reject(reader.error || new Error('FileReader failed')); };
    reader.readAsText(blob);
  });
}

export async function exportFile(blob, name) {
  var filename = String(name || 'soulcode-export');
  var mime = (blob && blob.type) || '';
  var isImage = /^image\/(png|jpeg|webp|gif)/i.test(mime) || /\.(png|jpe?g|webp|gif)$/i.test(filename);

  if (isImage && blob) {
    try {
      var dataUri = typeof blob === 'string' ? blob : await blobToDataUrl(blob);
      var saved = await saveImageDataUriToAlbum(dataUri);
      if (saved && saved.ok) return { ok: true, method: 'album', filePath: saved.filePath };
    } catch (e) {}
  }

  var xhs = getRawXhs();
  var mt = xhs && xhs.miniTool;
  if (mt && typeof mt.writeFile === 'function' && blob) {
    try {
      var envInfo = await getLaunchEnvInfo();
      var baseDir = envInfo.userDataPath || '/data/minitool/files';
      var safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      var targetPath = baseDir + '/' + safeName;
      var textData = typeof blob === 'string' ? blob : await blobToText(blob);
      await mt.writeFile({ filePath: targetPath, data: textData, encoding: 'utf8' });
      return { ok: true, method: 'writeFile', filePath: targetPath };
    } catch (e) {}
  }

  if (mt && typeof mt.saveFile === 'function' && blob) {
    try {
      var uri = typeof blob === 'string' ? blob : await blobToDataUrl(blob);
      var tmp = await writeTempDataUri(uri);
      if (tmp && tmp.filePath) {
        var res = await mt.saveFile({ tempFilePath: tmp.filePath });
        return { ok: true, method: 'saveFile', filePath: (res && res.savedFilePath) || tmp.filePath };
      }
    } catch (e) {}
  }

  if (typeof shareModalHandler === 'function') {
    shareModalHandler({ filename: filename, blob: blob });
    return { ok: true, method: 'shareModal' };
  }

  return { ok: false, reason: 'unsupported' };
}

export var xhsSdk = {
  getRawXhs: getRawXhs,
  isXhsEnv: isXhsEnv,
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
  writeTempDataUri: writeTempDataUri,
  saveImageDataUriToAlbum: saveImageDataUriToAlbum,
  postNoteWithImage: postNoteWithImage,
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
  registerShareCardModalHandler: registerShareCardModalHandler,
  openShareCardModal: openShareCardModal,
  exportFile: exportFile,
};

registerPlatform({ sdk: xhsSdk });

if (typeof window !== 'undefined') {
  window.__xhsSdk = xhsSdk;
}

export default xhsSdk;
