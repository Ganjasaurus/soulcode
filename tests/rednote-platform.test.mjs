import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  LIMITS,
  BANNED_MODERATION_TERMS,
  PLATFORM_CSS_VARS,
  PLAYER_PACK_GLOBAL,
  PLAYER_PACK_PATH,
  WORKER_RPC_TYPES,
  XHS_STORAGE_KEYS,
  SLICE_APIS,
  getPlatform,
} from '../src/contracts.js';

import '../src/xhs-polyfills.js';
import { makeProject } from '../src/model.js';
import * as consoleStub from '../src/xhs-console-stub.js';
import * as rfStub from '../src/xhs-rf-stub.js';
import * as exportStub from '../src/xhs-export-stub.js';
import { REDNOTE_I18N, tRednote } from '../src/i18n/rednote.js';
import { xhsSdk } from '../src/xhs-sdk.js';
import { xhsStorage } from '../src/xhs-storage.js';
import {
  utf8Encode,
  utf8Decode,
  crc32,
  base64UrlEncode,
  base64UrlDecode,
  encodeShareCodeFallback,
  decodeShareCodeFallback,
  zipFallback,
  unzipFallback,
  executeWorkerTask,
} from '../src/worker.js';
import { createWorkerHost, workerBridge, cloneReplayablePayload } from '../src/xhs-worker-bridge.js';
import {
  POSTER_CODE_MAX_CHARS,
  canFitFullShareCodeOnPoster,
  splitPosterShareCodeLines,
  buildCommentAndSnapshotPayload,
  renderShareCardDataUrl,
  openShareCardModal,
} from '../src/xhs-share-card.js';
import { patchCssForChrome61, sanitizeThreeAndRuntimeJs } from '../build.mjs';
import { safeResolveUnder } from '../scripts/verify-rednote.mjs';

const repoRoot = resolve(import.meta.dirname || '.', '..');

test('Chrome 61 runtime polyfills install Object.hasOwn, Object.fromEntries, flat/flatMap, finally, AbortController, ResizeObserver', () => {
  assert.equal(typeof Object.hasOwn, 'function');
  assert.equal(Object.hasOwn({ a: 1 }, 'a'), true);
  assert.equal(Object.hasOwn({ a: 1 }, 'b'), false);

  assert.equal(typeof Object.fromEntries, 'function');
  assert.deepEqual(Object.fromEntries([['x', 10], ['y', 20]]), { x: 10, y: 20 });

  assert.deepEqual([1, [2, [3]]].flat(2), [1, 2, 3]);
  assert.deepEqual([1, 2, 3].flatMap((x) => [x, x * 2]), [1, 2, 2, 4, 3, 6]);
  assert.equal([10, 20, 30].at(-1), 30);
  assert.equal('abc'.at(-1), 'c');

  assert.equal(typeof Promise.prototype.finally, 'function');
  assert.equal(typeof AbortController, 'function');
  const ac = new AbortController();
  let aborted = false;
  ac.signal.addEventListener('abort', () => { aborted = true; });
  ac.abort();
  assert.equal(ac.signal.aborted, true);
  assert.equal(aborted, true);

  assert.equal(typeof ResizeObserver, 'function');
  const ro = new ResizeObserver(() => {});
  ro.observe({});
  ro.disconnect();
});

test('RedNote console-kit, rf-bridge, and export-file stubs match SLICE_APIS contract', () => {
  for (const fnName of SLICE_APIS.render.consoleKit) {
    assert.ok(fnName in consoleStub, `Missing ${fnName} in xhs-console-stub.js`);
  }
  assert.equal(consoleStub.isConsole(), false);
  assert.equal(consoleStub.allowContextMenu(), false);
  assert.equal(consoleStub.allowPointerLock(), false);

  let lostCount = 0;
  let restoredCount = 0;
  const listeners = {};
  const fakeCanvas = {
    addEventListener(type, cb) { listeners[type] = cb; },
  };
  const tracker = consoleStub.watchContext(fakeCanvas, {
    onLost: (n) => { lostCount = n; },
    onRestored: (n) => { restoredCount = n; },
  });
  let prevented = false;
  listeners.webglcontextlost({ preventDefault() { prevented = true; } });
  listeners.webglcontextrestored();
  assert.equal(prevented, true);
  assert.equal(tracker.losses, 1);
  assert.equal(lostCount, 1);
  assert.equal(restoredCount, 1);

  assert.equal(typeof rfStub.sendToRfApp, 'function');
  assert.equal(typeof rfStub.installRfImportReceiver, 'function');
  assert.equal(typeof exportStub.exportFile, 'function');
});

test('RedNote bilingual i18n dictionary has 100% en/zh-CN parity and zero banned moderation terms or URLs', () => {
  const enKeys = Object.keys(REDNOTE_I18N.en).sort();
  const zhKeys = Object.keys(REDNOTE_I18N['zh-CN']).sort();
  assert.deepEqual(enKeys, zhKeys);
  assert.ok(enKeys.length >= 25);

  for (const lang of ['en', 'zh-CN']) {
    for (const [k, val] of Object.entries(REDNOTE_I18N[lang])) {
      assert.equal(typeof val, 'string');
      assert.ok(val.length > 0, `Empty translation for ${lang}:${k}`);
      assert.ok(!/https?:\/\//i.test(val), `External URL found in ${lang}:${k}`);
      for (const banned of BANNED_MODERATION_TERMS) {
        const re = /^[a-zA-Z ]+$/.test(banned) ? new RegExp(`\\b${banned}\\b`, 'i') : new RegExp(banned, 'i');
        assert.ok(!re.test(val), `Banned moderation term "${banned}" found in ${lang}:${k}: "${val}"`);
      }
    }
  }
  assert.equal(tRednote('share.postNote', 'zh-CN'), '发布笔记晒作品');
  assert.equal(tRednote('share.postNote', 'en'), 'Post Note with Poster');
});

test('xhsSdk & xhsStorage register into contracts.js getPlatform() and handle v9.55 mock container contracts (chunked file I/O, binary Base64, gyro, leaderboards, cloud)', async () => {
  const plat = getPlatform();
  assert.equal(plat.sdk, xhsSdk);
  assert.equal(plat.storage, xhsStorage);
  assert.equal(plat.worker, workerBridge);

  assert.equal(xhsSdk.readBuildVersion({ miniToolEnv: { buildVersion: 9550000 } }), 9550000);
  assert.equal(xhsSdk.getClientVersion(9550000), 9550);
  assert.equal(xhsSdk.isClientVersionAtLeast(9550000, 9530), true);
  assert.equal(xhsSdk.isClientVersionAtLeast(9460000, 9530), false);

  const prevWin = global.window;
  const kv = Object.create(null);
  const files = Object.create(null);
  const writeChunksLog = [];
  const readChunksLog = [];
  const notes = [];
  const album = [];
  const comments = [];
  const gyroIntervals = [];
  let gyroOffCount = 0;
  let gyroReject = false;
  let keepScreen = false;
  let retention = false;
  let rewarded = 0;
  let lastSubmitScore = null;
  let lastRankQuery = null;
  const cloudDocs = [];
  let failChunkWriteAt = -1;

  global.window = {
    innerWidth: 390,
    innerHeight: 844,
    xhs: {
      launchOptions: {
        miniToolEnv: {
          buildVersion: 9550000,
          env: 'develop',
          userDataPath: '/data/minitool/mock/files',
          windowInfo: {
            windowWidth: 390,
            windowHeight: 844,
            statusBarHeight: 44,
            safeArea: { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 },
            menuButtons: { capsule: { left: 294, top: 48, right: 378, bottom: 80, width: 84, height: 32 } },
          },
        },
      },
      miniTool: {
        async getLaunchOptions() { return global.window.xhs.launchOptions; },
        async getWindowInfo() { return global.window.xhs.launchOptions.miniToolEnv.windowInfo; },
        async setStorage({ key, data }) {
          if (typeof data !== 'string') throw { errMsg: 'setStorage:fail invalid data', errCode: 10001 };
          kv[key] = data;
          return { errMsg: 'setStorage:ok' };
        },
        async getStorage({ key }) {
          return { data: Object.prototype.hasOwnProperty.call(kv, key) ? kv[key] : '', errMsg: 'getStorage:ok' };
        },
        async removeStorage({ key }) {
          delete kv[key];
          return { errMsg: 'removeStorage:ok' };
        },
        async writeFile({ filePath, data, encoding, position, offset, append, eof }) {
          if (failChunkWriteAt >= 0 && writeChunksLog.length === failChunkWriteAt) {
            throw { errMsg: 'writeFile:fail disk full', errCode: 2002 };
          }
          const pos = position !== undefined ? position : offset;
          writeChunksLog.push({ filePath, len: data.length, encoding, position: pos, offset: pos, append, eof });
          if (append || (typeof pos === 'number' && pos > 0)) {
            files[filePath] = (files[filePath] || '') + data;
          } else {
            files[filePath] = data;
          }
          return { errMsg: 'writeFile:ok', eof: Boolean(eof) };
        },
        async appendFile({ filePath, data, encoding, position, offset, eof }) {
          if (failChunkWriteAt >= 0 && writeChunksLog.length === failChunkWriteAt) {
            throw { errMsg: 'appendFile:fail disk full', errCode: 2002 };
          }
          const pos = position !== undefined ? position : offset;
          writeChunksLog.push({ filePath, len: data.length, encoding, position: pos, offset: pos, append: true, eof });
          files[filePath] = (files[filePath] || '') + data;
          return { errMsg: 'appendFile:ok', eof: Boolean(eof) };
        },
        async readFile({ filePath, encoding, position, offset = 0, length = 262144 }) {
          const full = files[filePath] || '';
          const pos = position !== undefined ? Number(position) : Number(offset);
          const slice = full.slice(pos, pos + length);
          const isEof = pos + slice.length >= full.length;
          readChunksLog.push({ filePath, encoding, position: pos, length, gotLen: slice.length, eof: isEof });
          return { data: slice, bytesRead: slice.length, eof: isEof, errMsg: 'readFile:ok' };
        },
        async unlink({ filePath }) {
          delete files[filePath];
          return { errMsg: 'unlink:ok' };
        },
        async writeTempFile({ data }) {
          if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(data)) throw { errCode: 10001 };
          return { filePath: 'xhsfile://tmp/poster_1.jpg', errMsg: 'writeTempFile:ok' };
        },
        async saveImageToPhotosAlbum({ filePath }) {
          album.push(filePath);
          return { errMsg: 'saveImageToPhotosAlbum:ok' };
        },
        async postNote(payload) {
          notes.push(payload);
          return { errMsg: 'postNote:ok' };
        },
        async interactionOpenApi({ payload }) {
          comments.push(payload);
          return { errMsg: 'interactionOpenApi:ok' };
        },
        async share(opts) {
          return { errMsg: 'share:ok', type: opts.type };
        },
        async rewardAuthor() {
          rewarded += 1;
          return { errMsg: 'rewardAuthor:ok' };
        },
        async setCloseRetentionEnabled({ enabled }) {
          retention = enabled;
          return { errMsg: 'setCloseRetentionEnabled:ok' };
        },
        async setKeepScreenOn({ keepScreenOn }) {
          keepScreen = keepScreenOn;
          return { errMsg: 'setKeepScreenOn:ok' };
        },
        async vibrateShort({ type }) {
          return { errMsg: 'vibrateShort:ok', type };
        },
        onGyroscopeChange() {},
        offGyroscopeChange() { gyroOffCount += 1; },
        async startGyroscope({ interval }) {
          gyroIntervals.push(interval);
          if (gyroReject) throw { errMsg: 'startGyroscope:fail permission denied' };
          return { errMsg: 'startGyroscope:ok' };
        },
        async stopGyroscope() {
          return { errMsg: 'stopGyroscope:ok' };
        },
        async submitScore(req) {
          lastSubmitScore = req;
          return { errMsg: 'submitScore:ok', data: { score: req.score, board: req.board, period: req.period } };
        },
        async getRankList(req) {
          lastRankQuery = req;
          return { data: { list: [{ rank: 1, nickname: 'Orbit', score: 99, board: req.board, period: req.period }] } };
        },
        async getMyRank(req) {
          return { data: { rank: 2, score: 88, board: req.board, period: req.period } };
        },
        async addCloudStorage(req) {
          cloudDocs.push({ op: 'add', collection: req.collection, items: req.items });
          return { data: { ids: ['cloud-doc-1'], items: req.items } };
        },
        async updateCloudStorage(req) {
          cloudDocs.push({ op: 'update', collection: req.collection, id: req.id, items: req.items });
          return { data: { id: req.id, items: req.items } };
        },
        async queryCloudStorage(req) {
          return {
            data: {
              collection: req.collection,
              items: [{ id: 'cloud-doc-1', name: 'Cloud World' }],
              nextCursor: 'cursor-page-2',
            },
          };
        },
        async removeCloudStorage(req) {
          cloudDocs.push({ op: 'remove', collection: req.collection, ids: req.ids });
          return { data: { removed: req.ids.length } };
        },
      },
    },
  };

  try {
    assert.equal(xhsSdk.isXhsEnv(), true);
    await xhsStorage.hydrate();
    assert.equal(xhsStorage.mode(), 'xhs');
    assert.equal(await xhsStorage.getItem('sc.missing.key'), null);

    await xhsStorage.setItem(XHS_STORAGE_KEYS.LANG, 'zh-CN');
    assert.equal(typeof kv[XHS_STORAGE_KEYS.LANG], 'string');
    assert.equal(await xhsStorage.getItem(XHS_STORAGE_KEYS.LANG), 'zh-CN');

    // 1. Chunked large project (> 800 KB) offload through eof (multiple 256 KB chunks)
    const hugeProject = {
      id: 'huge01',
      name: 'Large Voxel Kingdom',
      genre: 'dungeon',
      mode: '3d',
      updated: 1700000000000,
      scenes: [{ id: 's1', name: 'Dungeon', objects: [], blobPad: 'X'.repeat(820 * 1024) }],
    };
    const okSave = await xhsStorage.saveLargeProject('huge01', hugeProject);
    assert.equal(okSave, true);
    // 820 KB project takes 4 chunks of 256 KB, ending with eof: true
    assert.ok(writeChunksLog.length >= 4, `Expected >=4 chunks, got ${writeChunksLog.length}`);
    assert.equal(writeChunksLog[0].offset, 0);
    assert.equal(writeChunksLog[0].append, false);
    assert.equal(writeChunksLog[0].eof, false);
    assert.equal(writeChunksLog[writeChunksLog.length - 1].append, true);
    assert.equal(writeChunksLog[writeChunksLog.length - 1].eof, true);

    const pointerRaw = JSON.parse(kv[XHS_STORAGE_KEYS.PROJ_PREFIX + 'huge01']);
    assert.ok(pointerRaw.__xhsFile && pointerRaw.__xhsFile.includes('/sc_proj_huge01'));

    const loadedHuge = await xhsStorage.loadLargeProject('huge01');
    assert.equal(loadedHuge.name, 'Large Voxel Kingdom');
    assert.equal(loadedHuge.scenes[0].blobPad.length, 820 * 1024);
    assert.ok(readChunksLog.length >= 4, `Expected >=4 read chunks, got ${readChunksLog.length}`);
    assert.equal(readChunksLog[readChunksLog.length - 1].eof, true);

    // 2. Durable pointer must NOT be committed if chunked file write fails mid-way
    writeChunksLog.length = 0;
    failChunkWriteAt = 1; // fail on 2nd chunk
    const failedSave = await xhsStorage.saveLargeProject('hugeFail', hugeProject);
    assert.equal(failedSave, false);
    assert.equal(kv[XHS_STORAGE_KEYS.PROJ_PREFIX + 'hugeFail'], undefined, 'Pointer must not commit when file write fails');
    failChunkWriteAt = -1;

    await xhsStorage.deleteLargeProject('huge01');
    assert.equal(files[pointerRaw.__xhsFile], undefined);

    // 3. Binary file Base64 round-trip (preserving non-UTF-8 bytes 0x80, 0xFF, 0xFE without EF BF BD corruption!)
    const rawBinary = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x80, 0xff, 0xfe, 0xc0, 0x00, 0x7f]);
    const binPath = '/data/minitool/mock/files/creature.glb';
    await xhsSdk.writeBinaryFile(binPath, rawBinary, { chunkSize: 8 });
    const decodedBinary = await xhsSdk.readBinaryFile(binPath, { chunkSize: 8 });
    assert.deepEqual(Array.from(decodedBinary), Array.from(rawBinary));

    // Also test exportFile with binary Uint8Array
    const expRes = await xhsSdk.exportFile(rawBinary, 'avatar.glb');
    assert.equal(expRes.ok, true);
    assert.equal(expRes.method, 'writeFile');
    const expReadBack = await xhsSdk.readBinaryFile(expRes.filePath);
    assert.deepEqual(Array.from(expReadBack), Array.from(rawBinary));

    // 4. Gyroscope: normalizes 'game' -> 'ui' and unregisters listener if startGyroscope rejects
    const unsub1 = xhsSdk.startGyro(() => {}, 'game');
    assert.equal(gyroIntervals[0], 'ui');
    unsub1();

    gyroReject = true;
    const prevOff = gyroOffCount;
    xhsSdk.startGyro(() => {}, 'normal');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(gyroIntervals[1], 'normal');
    assert.ok(gyroOffCount > prevOff, 'Should unregister offGyroscopeChange when startGyroscope rejects');
    gyroReject = false;

    // 5. setKeepScreenOn & setCloseRetentionEnabled unwrap object args so { keepScreenOn: false } never becomes true!
    await xhsSdk.setKeepScreenOn(true);
    assert.equal(keepScreen, true);
    await xhsSdk.setKeepScreenOn({ keepScreenOn: false });
    assert.equal(keepScreen, false, 'Passing { keepScreenOn: false } must turn keepScreenOn OFF, not ON');

    await xhsSdk.setCloseRetentionEnabled(true);
    assert.equal(retention, true);
    await xhsSdk.setCloseRetentionEnabled({ enabled: false });
    assert.equal(retention, false);

    // 6. Leaderboards: numeric board & period + res.data reading
    const subRes = await xhsSdk.submitScore({ board: 2, period: 1, score: 150 });
    assert.equal(subRes.ok, true);
    assert.equal(lastSubmitScore.board, 2);
    assert.equal(lastSubmitScore.period, 1);
    assert.equal(lastSubmitScore.score, 150);

    const ranks = await xhsSdk.getRankList({ board: 2, period: 1 });
    assert.equal(lastRankQuery.board, 2);
    assert.equal(lastRankQuery.period, 1);
    assert.equal(ranks.length, 1);
    assert.equal(ranks[0].score, 99);

    const myRank = await xhsSdk.getMyRank({ board: 2, period: 1 });
    assert.equal(myRank.rank, 2);
    assert.equal(myRank.score, 88);

    // 7. CloudStorage: collection, items/ids, nextCursor
    const cloudAdd = await xhsStorage.cloudSaveProjectMeta({
      collection: 'sc_worlds',
      id: 'w1',
      name: 'Sky Island',
      shareCode: 'SOUL1:abc',
    });
    assert.equal(cloudAdd.ok, true);
    assert.equal(cloudAdd.collection, 'sc_worlds');
    assert.equal(cloudAdd.id, 'cloud-doc-1');

    const cloudList = await xhsStorage.cloudListProjects({ collection: 'sc_worlds', cursor: 'c0' });
    assert.equal(Array.isArray(cloudList), true);
    assert.equal(cloudList.length, 1);
    assert.equal(cloudList.items[0].id, 'cloud-doc-1');
    assert.equal(cloudList.nextCursor, 'cursor-page-2');

    const cloudDel = await xhsStorage.cloudRemoveProject({ collection: 'sc_worlds', ids: ['cloud-doc-1'] });
    assert.equal(cloudDel, true);
    assert.deepEqual(cloudDocs[cloudDocs.length - 1], { op: 'remove', collection: 'sc_worlds', ids: ['cloud-doc-1'] });

    // 8. Media & Share Card loops
    const dummyJpeg = 'data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const noteRes = await xhsSdk.postNoteWithImage({
      title: '这是一个超过二十个字符长度限制的测试标题用于验证截断',
      content: '在灵码工坊搭建了3D世界',
      imageDataUri: dummyJpeg,
    });
    assert.equal(noteRes.ok, true);
    assert.equal(notes.length, 1);
    assert.equal(Array.from(notes[0].title).length, LIMITS.xhsPostTitleChars);
    assert.equal(notes[0].pageType, 'photo_publish');

    const albumRes = await xhsSdk.saveImageDataUriToAlbum(dummyJpeg);
    assert.equal(albumRes.ok, true);
    assert.equal(album[0], 'xhsfile://tmp/poster_1.jpg');

    const commentRes = await xhsSdk.openCommentComposer({
      content: '附上我的作品口令',
      imageDataUri: dummyJpeg,
      snapshotInfo: { id: 'p1', name: '晶石奇旅', genre: 'quest', mode: '3d', scenes: 2, shareCode: 'SOUL1:short' },
    });
    assert.equal(commentRes.ok, true);
    assert.equal(comments[0].action, 'post_comment');
    const parsedSnap = JSON.parse(comments[0].miniToolSnapshotInfo);
    assert.equal(parsedSnap.format, 'soulcode-snapshot');
    assert.equal(parsedSnap.shareCode, 'SOUL1:short');

    await xhsSdk.rewardAuthor();
    assert.equal(rewarded, 1);

    // 9. Fail versioned capabilities closed when buildVersion is unknown/0 inside XHS
    global.window.xhs.launchOptions.miniToolEnv.buildVersion = 0;
    assert.equal(xhsSdk.getClientVersion(), 0);
    assert.equal(await xhsSdk.getMiniToolForClient(9490, ['getWindowInfo']), null);
    assert.equal(await xhsSdk.canShare(), false);
    assert.equal(await xhsSdk.setKeepScreenOn(true), false);
  } finally {
    global.window = prevWin;
  }
});

test('Worker RPC bridge: keeps replayable Uint8Array copy before transferable ArrayBuffer detachment and rejects inflight calls on terminate()', async () => {
  const sampleBytes = new Uint8Array([1, 2, 3, 4, 0x80, 0xff]);
  const cloned = cloneReplayablePayload({ bytes: sampleBytes });
  assert.notEqual(cloned.bytes, sampleBytes);
  assert.notEqual(cloned.bytes.buffer, sampleBytes.buffer);
  assert.deepEqual(Array.from(cloned.bytes), Array.from(sampleBytes));

  // Simulate a Worker that detaches/zeros the transferred buffer on first postMessage, then gets reclaimed after 30s hidden
  const prevWin = global.window;
  const prevDoc = global.document;
  const prevWorker = global.Worker;
  let workerInstances = [];

  class FakeTransferWorker {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this.terminateFn = null;
      this.posted = [];
      workerInstances.push(this);
    }
    onTerminate(fn) { this.terminateFn = fn; }
    offTerminate() { this.terminateFn = null; }
    terminate() {}
    postMessage(msg, transfer) {
      // Simulate browser detaching/neuter-ing transferred ArrayBuffer
      const receivedBytes = Array.from(msg.payload.bytes);
      if (transfer && transfer[0] instanceof ArrayBuffer) {
        new Uint8Array(transfer[0]).fill(0);
      }
      this.posted.push({ id: msg.id, receivedBytes });
      // Only respond on the 2nd worker instance (after 30s background reclamation & respawn!)
      if (workerInstances.length >= 2 && typeof this.onmessage === 'function') {
        const self = this;
        setTimeout(() => {
          self.onmessage({ data: { id: msg.id, ok: true, result: { echoed: receivedBytes } } });
        }, 10);
      }
    }
  }

  global.Worker = FakeTransferWorker;
  global.document = {
    visibilityState: 'visible',
    hidden: false,
    addEventListener() {},
  };
  global.window = {
    Worker: FakeTransferWorker,
    xhs: {
      launchOptions: { miniToolEnv: { buildVersion: 9550000 } },
      miniTool: {},
    },
  };

  try {
    const host = createWorkerHost({ timeoutMs: 2000 });
    const callerBuf = new Uint8Array([10, 20, 30, 0x80, 0xff]);
    const rpcPromise = host.call('custom:binary', { bytes: callerBuf }, [callerBuf.buffer]);

    assert.equal(workerInstances.length, 1);
    assert.deepEqual(workerInstances[0].posted[0].receivedBytes, [10, 20, 30, 0x80, 0xff]);

    // Simulate 30s background worker reclamation and foreground recovery replay
    host.reclaimForTest();
    assert.equal(host.getMode(), 'worker-reclaimed');
    host.recoverFromReclaimForTest();
    assert.equal(workerInstances.length, 2);

    const res = await rpcPromise;
    assert.deepEqual(res.echoed, [10, 20, 30, 0x80, 0xff]);
    // Caller's original Uint8Array was ALSO not detached because cloneReplayablePayload snapshotted it first!
    assert.deepEqual(Array.from(callerBuf), [10, 20, 30, 0x80, 0xff]);

    // Verify terminate() immediately rejects any pending in-flight call
    const neverResolvingPromise = host.call('custom:hang', { bytes: callerBuf });
    host.terminate();
    await assert.rejects(() => neverResolvingPromise, /Worker terminated/);
  } finally {
    global.Worker = prevWorker;
    global.window = prevWin;
    global.document = prevDoc;
  }
});

test('Share Card poster & snapshot metadata: only draws SOUL1: code when full code fits and emits complete byte-bounded JSON', () => {
  const shortCode = 'SOUL1:' + 'A'.repeat(200);
  const exactMaxCode = 'SOUL1:' + 'B'.repeat(POSTER_CODE_MAX_CHARS - 6);
  const oversizedCode = 'SOUL1:' + 'C'.repeat(POSTER_CODE_MAX_CHARS + 10);

  assert.equal(canFitFullShareCodeOnPoster(shortCode), true);
  assert.equal(splitPosterShareCodeLines(shortCode).join(''), shortCode);

  assert.equal(canFitFullShareCodeOnPoster(exactMaxCode), true);
  assert.equal(splitPosterShareCodeLines(exactMaxCode).join(''), exactMaxCode);

  // Oversized code must NEVER be truncated on the poster
  assert.equal(canFitFullShareCodeOnPoster(oversizedCode), false);
  assert.deepEqual(splitPosterShareCodeLines(oversizedCode), []);

  // Comment & snapshot metadata builder
  const metaFit = buildCommentAndSnapshotPayload({
    project: { id: 'p1', name: '治愈小镇', genre: 'village', mode: '3d', scenes: [{}, {}] },
    shareCode: shortCode,
    baseContent: '来玩我的3D小世界！',
  });
  assert.equal(metaFit.codeIncludedInComment, true);
  assert.ok(metaFit.content.endsWith(shortCode));
  assert.ok(metaFit.snapshotBytes > 0 && metaFit.snapshotBytes <= 2048);
  const parsedFit = JSON.parse(metaFit.snapshotInfo);
  assert.equal(parsedFit.shareCode, shortCode);

  // When shareCode exceeds 2048-byte snapshot limit or 1000-char comment limit, omit shareCode cleanly instead of truncating!
  const hugeShareCode = 'SOUL1:' + 'Z'.repeat(2400);
  const metaHuge = buildCommentAndSnapshotPayload({
    project: { id: 'p2', name: '超大世界', genre: 'quest', mode: '3d', scenes: [{}] },
    shareCode: hugeShareCode,
    baseContent: '来玩我的超大世界！',
  });
  assert.equal(metaHuge.codeIncludedInComment, false);
  assert.equal(metaHuge.content, '来玩我的超大世界！');
  assert.ok(metaHuge.snapshotBytes > 0 && metaHuge.snapshotBytes <= 2048);
  const parsedHuge = JSON.parse(metaHuge.snapshotInfo);
  assert.equal(parsedHuge.format, 'soulcode-snapshot');
  assert.equal(parsedHuge.shareCode, undefined, 'Oversized shareCode must be omitted rather than truncated');
});

test('build.mjs CSS lowering, Three.js offline data: URI decoder, and verify-rednote.mjs path traversal guard', async () => {
  // 1. Two-value padding-inline and @supports inside enclosing @media
  const rawCss =
    '@media (max-width:899px){.pill{padding-inline:10px 24px;margin-inline:4px 8px;aspect-ratio:3/4;color:#11223380}}';
  const lowered = patchCssForChrome61(rawCss);
  assert.ok(lowered.includes('padding-left:10px;padding-right:24px'), `Bad padding-inline lowering: ${lowered}`);
  assert.ok(lowered.includes('margin-left:4px;margin-right:8px'), `Bad margin-inline lowering: ${lowered}`);
  // @supports must stay INSIDE the @media block (before the final closing brace of @media)
  assert.ok(
    /^@media\s*\(max-width:899px\)\{\.pill\{[^}]+\}@supports\s*\(aspect-ratio:1\)\{\.pill\{aspect-ratio:3\/4\}\}\}$/.test(lowered.trim()),
    `Expected @supports inside @media, got: ${lowered}`
  );

  // 2. Three.js offline data: URI decoder in sanitizeThreeAndRuntimeJs
  const sampleThreeLoader = 'function loadBuf(url, req, options) { return fetch(req); }';
  const patchedThree = sanitizeThreeAndRuntimeJs(sampleThreeLoader, '/node_modules/three/build/three.module.js');
  assert.ok(!/\bfetch\s*\(/.test(patchedThree), 'Must eliminate network fetch() call');
  const fn = new Function('url', 'req', 'options', patchedThree + '; return loadBuf(url, req, options);');
  const dataUri = 'data:application/octet-stream;base64,' + Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x80, 0xff]).toString('base64');
  const resp = await fn(dataUri, { url: dataUri }, {});
  assert.equal(resp.ok, true);
  assert.equal(resp.status, 200);
  const ab = await resp.arrayBuffer();
  assert.deepEqual(Array.from(new Uint8Array(ab)), [0x67, 0x6c, 0x54, 0x46, 0x80, 0xff]);
  await assert.rejects(() => fn('./external.bin', { url: './external.bin' }, {}), /Offline container/);

  // 3. safeResolveUnder path-traversal guard
  const baseDir = resolve(repoRoot, 'dist-rednote', 'unpacked-worker');
  assert.equal(safeResolveUnder(baseDir, 'index.html'), resolve(baseDir, 'index.html'));
  assert.equal(safeResolveUnder(baseDir, '/assets/player-pack.js'), resolve(baseDir, 'assets', 'player-pack.js'));
  assert.equal(safeResolveUnder(baseDir, '../soulcode-rednote-xhs.zip'), null);
  assert.equal(safeResolveUnder(baseDir, '..\\soulcode-rednote-xhs.zip'), null);
  assert.equal(safeResolveUnder(baseDir, '..'), null);
  assert.equal(safeResolveUnder(baseDir, 'D:/outside.txt'), null);
  assert.equal(safeResolveUnder(baseDir, 'index.html\0.png'), null);
});

test('Worker RPC tasks: SOUL1 share code, ZIP/UNZIP, and CLAI marching-tetrahedra meshing round-trip', async () => {
  const sampleProj = {
    format: 'soulcode',
    version: 2,
    id: 'test01',
    name: '果果合成岛 · Fruit Merge',
    genre: 'merge',
    mode: '3d',
    world: { backdropAssetId: '' },
    rules: { lives: 3, timeLimit: 0, targetScore: 10 },
    camera: { preset: 'iso', height: 5, distance: 8, angle: 35, yaw: 0, follow: true },
    sound: true,
    music: null,
    updated: 12345,
    assets: [{ id: 'a1', kind: 'image', name: 'strip.png', src: 'data:image/png;base64,AAAA' }],
    scenes: [{ id: 's1', name: '阳光海滩', theme: 'sand', transition: 'fade', story: { title: '开始', text: '合成水果', choices: [] }, map: { width: 18, depth: 12, base: true, tileset: 'sand', tiles: [], blocks: [] }, objects: [] }],
  };

  const fullCode = encodeShareCodeFallback(sampleProj, { stripAssets: false });
  assert.ok(fullCode.startsWith('SOUL1:'));
  const decodedFull = decodeShareCodeFallback(fullCode);
  assert.equal(decodedFull.name, sampleProj.name);
  assert.equal(decodedFull.assets.length, 1);

  const strippedCode = encodeShareCodeFallback(sampleProj, { stripAssets: true });
  const decodedStripped = decodeShareCodeFallback(strippedCode);
  assert.equal(decodedStripped.assets.length, 0);

  assert.throws(() => decodeShareCodeFallback(strippedCode.slice(0, -2) + 'ff'), /CRC32|mismatch/i);

  const zipBytes = zipFallback([
    { name: 'index.html', data: '<!doctype html><title>Test</title>' },
    { name: 'data.json', data: JSON.stringify({ hello: '世界' }) },
  ]);
  const unzipped = unzipFallback(zipBytes);
  assert.equal(utf8Decode(unzipped['index.html']), '<!doctype html><title>Test</title>');
  assert.deepEqual(JSON.parse(utf8Decode(unzipped['data.json'])), { hello: '世界' });

  const claiJson = JSON.stringify({
    format: 'clai',
    version: 2,
    name: 'TinyTetra',
    meshes: [
      {
        name: 'Part1',
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        indices: [0, 1, 2],
        color: '#ff8065',
      },
    ],
  });
  const meshRes = executeWorkerTask(WORKER_RPC_TYPES.CLAI_MESH, utf8Encode(claiJson));
  assert.ok(meshRes.glbBytes instanceof Uint8Array);
  assert.equal(meshRes.glbBytes[0], 0x67);
  assert.equal(meshRes.glbBytes[1], 0x6c);
  assert.equal(meshRes.glbBytes[2], 0x54);
  assert.equal(meshRes.glbBytes[3], 0x46);

  const host = createWorkerHost();
  const pong = await host.call(WORKER_RPC_TYPES.PING, {});
  assert.equal(pong.pong, true);
  host.terminate();

  assert.equal(typeof renderShareCardDataUrl, 'function');
  assert.equal(typeof openShareCardModal, 'function');
  assert.equal(PLAYER_PACK_GLOBAL, '__SC_PLAYER_PACK__');
  assert.equal(PLAYER_PACK_PATH, './assets/player-pack.js');
  assert.equal(PLATFORM_CSS_VARS.length, 6);
});

test('RedNote build artifacts pass all 4 stages of audit-rednote.py with 0 blockers, 0 errors, 0 warnings and ZIP <= 2.0 MiB', (t) => {
  const workerZip = resolve(repoRoot, 'dist-rednote', 'soulcode-rednote-xhs.zip');
  const singleZip = resolve(repoRoot, 'dist-rednote', 'soulcode-rednote-xhs-singlethread.zip');
  const workerDir = resolve(repoRoot, 'dist-rednote', 'unpacked-worker');
  const singleDir = resolve(repoRoot, 'dist-rednote', 'unpacked-singlethread');
  const auditScript = resolve(repoRoot, 'rednote-kit', 'audit-rednote.py');

  // Guarded so unit test runs never spawn build.mjs while parallel workers edit files
  if (!existsSync(workerZip) || !existsSync(singleZip) || !existsSync(workerDir) || !existsSync(singleDir)) {
    t.skip('dist-rednote artifacts not built yet; skipping artifact audit check during unit test pass');
    return;
  }

  const workerStat = statSync(workerZip);
  const singleStat = statSync(singleZip);
  assert.ok(workerStat.size > 50000 && workerStat.size <= LIMITS.xhsZipWarnBytes, `ZIP size ${workerStat.size} exceeds 2 MiB budget`);
  assert.ok(singleStat.size > 50000 && singleStat.size <= LIMITS.xhsZipWarnBytes);

  const packText = readFileSync(resolve(workerDir, 'assets', 'player-pack.js'), 'utf8');
  assert.ok(packText.startsWith('self.__SC_PLAYER_PACK__={version:2,js:'));

  const outWorker = execFileSync(
    'python',
    [auditScript, '--dir', workerDir, '--zip', workerZip, '--allow-worker'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.ok(outWorker.includes('OVERALL VERDICT: PASS (0 blockers/errors)'));

  const outSingle = execFileSync(
    'python',
    [auditScript, '--dir', singleDir, '--zip', singleZip, '--no-worker'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.ok(outSingle.includes('OVERALL VERDICT: PASS (0 blockers/errors)'));
});

test('Phase 1: Share Card translates Chinese genre pill & awaits async onImportProject before closing', async () => {
  const realDoc = globalThis.document;
  const drawnText = [];
  const children = [];
  const nodes = {};

  function makeEl(tag, id = '') {
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      value: '',
      src: '',
      open: false,
      hidden: false,
      style: {},
      attributes: {},
      children: [],
      listeners: {},
      parentNode: null,
      appendChild(ch) {
        ch.parentNode = el;
        el.children.push(ch);
        if (el === fakeBody) children.push(ch);
        if (ch.id) nodes[ch.id] = ch;
        return ch;
      },
      removeChild(ch) {
        ch.parentNode = null;
        const i = el.children.indexOf(ch);
        if (i >= 0) el.children.splice(i, 1);
      },
      addEventListener(ev, fn) {
        el.listeners[ev] = fn;
      },
      setAttribute(k, v) {
        el.attributes[k] = String(v);
        if (k === 'open') el.open = true;
      },
      removeAttribute(k) {
        delete el.attributes[k];
        if (k === 'open') el.open = false;
      },
      showModal() {
        el.open = true;
      },
      close() {
        el.open = false;
        if (el.listeners.close) el.listeners.close();
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return nodes[sel.slice(1)] || null;
        return null;
      },
      set innerHTML(html) {
        for (const m of html.matchAll(/id="([^"]+)"/g)) {
          if (!nodes[m[1]]) nodes[m[1]] = makeEl('div', m[1]);
        }
      },
    };
    return el;
  }

  const fakeHead = makeEl('head');
  const fakeBody = makeEl('body');
  const fakeCtx2d = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    clip() {},
    drawImage() {},
    measureText: (s) => ({ width: String(s || '').length * 14 }),
    fillText(txt) { drawnText.push(String(txt)); },
  };

  globalThis.document = {
    documentElement: { lang: 'zh-CN' },
    head: fakeHead,
    body: fakeBody,
    getElementById: (id) => nodes[id] || null,
    createElement(tag) {
      if (tag === 'canvas') {
        return { width: 0, height: 0, getContext: () => fakeCtx2d, toDataURL: () => 'data:image/jpeg;base64,AA==' };
      }
      return makeEl(tag);
    },
  };

  try {
    const toasts = [];
    const proj = makeProject('quest', 'zh-CN');
    proj.id = 'p1';
    proj.name = 'Cozy Town';
    proj.genre = 'village';
    proj.mode = '3d';
    proj.rules.targetScore = 5;
    const code = encodeShareCodeFallback(proj, { stripAssets: true });
    let importResult = false;
    const dlg = openShareCardModal({
      project: proj,
      lang: 'zh-CN',
      toast: (m) => toasts.push(m),
      onImportProject: async () => importResult,
    });
    assert.ok(drawnText.includes('3D · 小镇'), `Expected translated genre '3D · 小镇', got: ${drawnText.join(', ')}`);
    assert.equal(dlg.open, true);

    nodes['xhs-import-code-input'].value = code;
    await nodes['xhs-import-code-btn'].onclick();
    assert.equal(dlg.open, true, 'Modal must stay open when async onImportProject returns false');
    assert.equal(toasts.length, 0, 'Must not fire false share.importSuccess toast on failed async import');

    importResult = true;
    await nodes['xhs-import-code-btn'].onclick();
    assert.equal(dlg.open, false, 'Modal closes cleanly once async onImportProject returns truthy');

    drawnText.length = 0;
    const dlgBlank = openShareCardModal({
      project: Object.assign({}, proj, { genre: 'blank' }),
      lang: 'zh-CN',
      toast: () => {},
      onImportProject: async () => false,
    });
    assert.ok(drawnText.includes('3D · 空白'), `Expected translated genre '3D · 空白', got: ${drawnText.join(', ')}`);
    dlgBlank.close();
  } finally {
    globalThis.document = realDoc;
  }
});
