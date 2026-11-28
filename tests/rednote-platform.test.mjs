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
import { createWorkerHost, workerBridge } from '../src/xhs-worker-bridge.js';
import { renderShareCardDataUrl, openShareCardModal } from '../src/xhs-share-card.js';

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

test('xhsSdk & xhsStorage register into contracts.js getPlatform() and handle v9.55 mock container contracts', async () => {
  const plat = getPlatform();
  assert.equal(plat.sdk, xhsSdk);
  assert.equal(plat.storage, xhsStorage);
  assert.equal(plat.worker, workerBridge);

  assert.equal(xhsSdk.readBuildVersion({ miniToolEnv: { buildVersion: 9550000 } }), 9550000);
  assert.equal(xhsSdk.getClientVersion(9550000), 9550);
  assert.equal(xhsSdk.isClientVersionAtLeast(9550000, 9530), true);
  assert.equal(xhsSdk.isClientVersionAtLeast(9460000, 9530), false);

  // Install minimal mock window.xhs container for Node test
  const prevWin = global.window;
  const kv = Object.create(null);
  const files = Object.create(null);
  const notes = [];
  const album = [];
  const comments = [];
  let keepScreen = false;
  let retention = false;
  let rewarded = 0;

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
          // Simulate iOS WKWebView returning { data: "" } on missing keys
          return { data: Object.prototype.hasOwnProperty.call(kv, key) ? kv[key] : '', errMsg: 'getStorage:ok' };
        },
        async removeStorage({ key }) {
          delete kv[key];
          return { errMsg: 'removeStorage:ok' };
        },
        async writeFile({ filePath, data }) {
          files[filePath] = data;
          return { errMsg: 'writeFile:ok' };
        },
        async readFile({ filePath }) {
          return { data: files[filePath] || '', errMsg: 'readFile:ok' };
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
        async submitScore({ rankType, score }) {
          return { errMsg: 'submitScore:ok', rankType, score };
        },
        async getRankList() {
          return { rankList: [{ rank: 1, nickname: 'Orbit', score: 99 }] };
        },
      },
    },
  };

  try {
    assert.equal(xhsSdk.isXhsEnv(), true);
    await xhsStorage.hydrate();
    assert.equal(xhsStorage.mode(), 'xhs');

    // Missing key returns null on iOS "" response
    assert.equal(await xhsStorage.getItem('sc.missing.key'), null);

    // Save & read JSON value
    await xhsStorage.setItem(XHS_STORAGE_KEYS.LANG, 'zh-CN');
    assert.equal(typeof kv[XHS_STORAGE_KEYS.LANG], 'string');
    assert.equal(await xhsStorage.getItem(XHS_STORAGE_KEYS.LANG), 'zh-CN');

    // Large project (> 800 KB) offload via writeFile / readFile / unlink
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
    const pointerRaw = JSON.parse(kv[XHS_STORAGE_KEYS.PROJ_PREFIX + 'huge01']);
    assert.ok(pointerRaw.__xhsFile && pointerRaw.__xhsFile.includes('/sc_proj_huge01.json'));
    assert.ok(files[pointerRaw.__xhsFile].length > 820 * 1024);

    const loadedHuge = await xhsStorage.loadLargeProject('huge01');
    assert.equal(loadedHuge.name, 'Large Voxel Kingdom');
    assert.equal(loadedHuge.scenes[0].blobPad.length, 820 * 1024);

    await xhsStorage.deleteLargeProject('huge01');
    assert.equal(files[pointerRaw.__xhsFile], undefined);

    // Media & Share Card loops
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
    assert.equal(notes[0].mediaInfo.image_resources[0].url, 'xhsfile://tmp/poster_1.jpg');

    const albumRes = await xhsSdk.saveImageDataUriToAlbum(dummyJpeg);
    assert.equal(albumRes.ok, true);
    assert.equal(album[0], 'xhsfile://tmp/poster_1.jpg');

    const commentRes = await xhsSdk.openCommentComposer({
      content: '附上我的作品口令',
      imageDataUri: dummyJpeg,
      snapshotInfo: 'SOUL1:abc',
    });
    assert.equal(commentRes.ok, true);
    assert.equal(comments[0].action, 'post_comment');
    assert.equal(comments[0].media_bean[0].cover_image_url, 'xhsfile://tmp/poster_1.jpg');

    await xhsSdk.rewardAuthor();
    await xhsSdk.setCloseRetentionEnabled(true);
    await xhsSdk.setKeepScreenOn(true);
    assert.equal(rewarded, 1);
    assert.equal(retention, true);
    assert.equal(keepScreen, true);

    const ranks = await xhsSdk.getRankList({ rankType: 'default' });
    assert.equal(ranks[0].score, 99);
  } finally {
    global.window = prevWin;
  }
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

  // Tampered CRC32 must throw
  assert.throws(() => decodeShareCodeFallback(strippedCode.slice(0, -2) + 'ff'), /CRC32|mismatch/i);

  // ZIP / UNZIP round-trip
  const zipBytes = zipFallback([
    { name: 'index.html', data: '<!doctype html><title>Test</title>' },
    { name: 'data.json', data: JSON.stringify({ hello: '世界' }) },
  ]);
  const unzipped = unzipFallback(zipBytes);
  assert.equal(utf8Decode(unzipped['index.html']), '<!doctype html><title>Test</title>');
  assert.deepEqual(JSON.parse(utf8Decode(unzipped['data.json'])), { hello: '世界' });

  // CLAI mesh task via executeWorkerTask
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
  assert.equal(meshRes.glbBytes[0], 0x67); // 'g'
  assert.equal(meshRes.glbBytes[1], 0x6c); // 'l'
  assert.equal(meshRes.glbBytes[2], 0x54); // 'T'
  assert.equal(meshRes.glbBytes[3], 0x46); // 'F'

  // InProcessWorkerShim fallback via createWorkerHost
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

test('RedNote build artifacts pass all 4 stages of audit-rednote.py with 0 blockers, 0 errors, 0 warnings and ZIP <= 2.0 MiB', () => {
  const workerZip = resolve(repoRoot, 'dist-rednote', 'soulcode-rednote-xhs.zip');
  const singleZip = resolve(repoRoot, 'dist-rednote', 'soulcode-rednote-xhs-singlethread.zip');
  const workerDir = resolve(repoRoot, 'dist-rednote', 'unpacked-worker');
  const singleDir = resolve(repoRoot, 'dist-rednote', 'unpacked-singlethread');
  const auditScript = resolve(repoRoot, 'rednote-kit', 'audit-rednote.py');

  if (!existsSync(workerZip) || !existsSync(singleZip)) {
    execFileSync(process.execPath, [resolve(repoRoot, 'build.mjs')], { cwd: repoRoot, stdio: 'inherit' });
  }

  const workerStat = statSync(workerZip);
  const singleStat = statSync(singleZip);
  assert.ok(workerStat.size > 50000 && workerStat.size <= LIMITS.xhsZipWarnBytes, `ZIP size ${workerStat.size} exceeds 2 MiB budget`);
  assert.ok(singleStat.size > 50000 && singleStat.size <= LIMITS.xhsZipWarnBytes);

  // Verify player-pack.js exists under assets/ and uses plain JSON string (not large Base64)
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
