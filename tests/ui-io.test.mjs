// Tests for src/ui/export.js, src/ui/import.js and src/i18n/ui-io.js (no browser).
// Run:  node --test tests/ui-io.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import '../src/starters.js';
import {BANNED_MODERATION_TERMS, registerPlatform} from '../src/contracts.js';
import {makeProject, validateProject, imageHeaderDims} from '../src/model.js';
import {decodeShareCode} from '../src/codec.js';
import {DICT} from '../src/i18n/ui-io.js';
import * as exp from '../src/ui/export.js';
import * as imp from '../src/ui/import.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EN = DICT.en, ZH = DICT['zh-CN'];
const fill = (text, params) => text.replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (params && params[k] !== undefined ? String(params[k]) : m));
const t = (key, params) => fill(EN[key] !== undefined ? EN[key] : key, params);
const tZh = (key, params) => fill(ZH[key] !== undefined ? ZH[key] : key, params);
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const placeholders = s => (s.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort().join(',');

test('dictionary: identical key sets and placeholders', () => {
  assert.deepEqual(Object.keys(EN).sort(), Object.keys(ZH).sort());
  for (const k of Object.keys(EN)) {
    assert.equal(typeof EN[k], 'string', k);
    assert.ok(EN[k].length > 0 && ZH[k].length > 0, k);
    assert.equal(placeholders(ZH[k]), placeholders(EN[k]), 'placeholders differ: ' + k);
  }
  for (const k of Object.keys(EN)) assert.ok(/^(export|import)\./.test(k), k);
});

test('dictionary: banned moderation terms never appear', () => {
  const terms = Array.from(BANNED_MODERATION_TERMS);
  const bad = [];
  for (const lang of [EN, ZH]) {
    for (const k of Object.keys(lang)) {
      for (const term of terms) {
        const at = lang[k].indexOf(term);
        if (at < 0) continue;
        if (/^[\x20-\x7e]+$/.test(term) && (/[A-Za-z]/.test(lang[k][at - 1] || '') || /[a-z]/.test(lang[k][at + term.length] || ''))) continue;
        bad.push(k + ': ' + term);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('dictionary: english keeps the original wording', () => {
  assert.equal(EN['export.game.done'], 'Your game is ready. Open the downloaded HTML file to play.');
  assert.equal(EN['import.project.ok'], 'Welcome back to your world.');
  assert.equal(t('import.err.maxAssets', {max: 60}), 'You can keep up to 60 uploaded assets in a project.');
  assert.equal(t('import.err.tooLarge', {name: 'a.png', mb: 8}), 'a.png is too large. Try a file smaller than 8 MB.');
  assert.equal(t('import.err.tooDetailed', {name: 'x', mb: 12}), 'x is too detailed (> 12 MB GLB). Simplify the clay sculpture first.');
  assert.equal(t('import.err.full', {mb: 40}), 'This project’s assets are full (40 MB limit). Try smaller files.');
  assert.equal(EN['import.rf.song'], 'Added song & set as world music!');
  assert.equal(t('import.added.many', {n: 3}), '3 assets added. Yours to play with.');
});

test('slug', () => {
  assert.equal(exp.slug('My Cool Game!'), 'my-cool-game');
  assert.equal(exp.slug('  --Hi--  '), 'hi');
  assert.equal(exp.slug(''), 'my-game');
  assert.equal(exp.slug('!!!'), 'my-game');
  assert.equal(exp.slug('小小冒险'), '小小冒险');
});

test('dataUrlToBlob round-trips bytes and mime without any network API', async () => {
  const bytes = new Uint8Array(70000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255;
  const url = 'data:application/octet-stream;base64,' + imp.bytesToBase64(bytes);
  const blob = exp.dataUrlToBlob(url);
  assert.equal(blob.type, 'application/octet-stream');
  assert.equal(blob.size, bytes.length);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.equal(exp.dataUrlToBlob('data:image/png;base64,AAEC').type, 'image/png');
  assert.deepEqual(Array.from(exp.dataUrlToUint8('data:;base64,AAEC')), [0, 1, 2]);
  assert.deepEqual(Array.from(exp.dataUrlToUint8('AA EC')), [0, 1, 2]);
});

test('mime / extension helpers', () => {
  assert.equal(exp.dataUrlMime('data:audio/wav;base64,AA'), 'audio/wav');
  assert.equal(exp.dataUrlMime('nothing', 'audio/mpeg'), 'audio/mpeg');
  assert.equal(exp.audioExt('audio/wav'), 'wav');
  assert.equal(exp.audioExt('audio/ogg'), 'ogg');
  assert.equal(exp.audioExt('audio/mp4'), 'm4a');
  assert.equal(exp.audioExt('audio/mpeg'), 'mp3');
  assert.equal(exp.audioFileName('Song', 'audio/ogg'), 'song.ogg');
  assert.equal(exp.audioFileName('hello.wav', 'audio/mpeg'), 'hello.wav');
  assert.ok(exp.isGlbBytes(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2])));
  assert.ok(!exp.isGlbBytes(new Uint8Array([1, 2, 3, 4])));
  assert.equal(imp.modelFormat('a.obj', '', false), 'obj');
  assert.equal(imp.modelFormat('a.gltf', '', false), 'gltf');
  assert.equal(imp.modelFormat('a.bin', 'model/gltf+json', false), 'gltf');
  assert.equal(imp.modelFormat('a.obj', '', true), 'glb');
  assert.equal(imp.modelFormat('a.glb', '', false), 'glb');
  assert.equal(imp.modelMime('obj'), 'model/obj');
  assert.equal(imp.modelMime('glb'), 'model/gltf-binary');
  assert.equal(imp.audioMimeForExt('x.m4a'), 'audio/mp4');
  assert.equal(imp.audioMimeForExt('x.unknown'), 'audio/mpeg');
  assert.equal(imp.fixAudioDataUrl('data:application/octet-stream;base64,AA', 'a.wav'), 'data:audio/wav;base64,AA');
  assert.equal(imp.fixAudioDataUrl('data:audio/ogg;base64,AA', 'a.wav'), 'data:audio/ogg;base64,AA');
  assert.equal(imp.rfAudioMime('audio/x-wav', 'a.wav'), 'audio/x-wav');
  assert.equal(imp.rfAudioMime('', 'a.ogg'), 'audio/ogg');
});

test('importer classification of files', () => {
  const c = (name, type = '', o) => imp.classifyFile({name, type}, o);
  assert.equal(c('a.png', 'image/png'), 'image');
  assert.equal(c('a.jpg', 'image/jpeg'), 'image');
  assert.equal(c('a.svg', 'image/svg+xml'), 'unknown');
  assert.equal(c('bunny.clai'), 'clai');
  assert.equal(c('bunny.clai.json'), 'clai');
  assert.equal(c('data.json', '', {clai: true}), 'clai');
  assert.equal(c('data.json'), 'unknown');
  assert.equal(c('m.glb'), 'model');
  assert.equal(c('m.obj'), 'model');
  assert.equal(c('m.gltf'), 'model');
  assert.equal(c('m.bin', 'model/gltf-binary'), 'model');
  assert.equal(c('s.mp3'), 'audio');
  assert.equal(c('s.bin', 'audio/ogg'), 'audio');
  assert.equal(c('readme.txt', 'text/plain'), 'unknown');
  assert.ok(imp.isProjectFilename('x.SOULCODE'));
  assert.ok(imp.isProjectFilename('x.json'));
  assert.ok(!imp.isProjectFilename('x.glb'));
});

const project = {id: 'p1', name: 'Cat <Quest> & "Co"', sound: true, camera: {preset: 'iso'}, assets: [], scenes: [{id: 's', name: 'S', objects: []}]};

test('buildGameHtml: structure, language, escaping', () => {
  const code = 'var a="</script><b>";console.log(1);';
  const html = exp.buildGameHtml({project, code, t, esc});
  assert.ok(html.startsWith('<!doctype html><html lang="en">'));
  assert.ok(html.includes('<script type="application/json" id="soulcode-project">'));
  for (const id of ['start-play', 'mute-game', 'start-screen', 'game', 'game-name']) assert.ok(html.includes('id="' + id + '"'), id);
  assert.ok(html.includes('<title>Cat &lt;Quest&gt; &amp; &quot;Co&quot; · Soulcode</title>'));
  assert.ok(html.includes('Let’s play →') && html.includes('>Sound on<'));
  // embedded JSON has no raw '<'; player code cannot close its own script tag
  const json = html.split('id="soulcode-project">')[1].split('</script>')[0];
  assert.ok(!json.includes('<'));
  assert.equal(JSON.parse(json).name, project.name);
  assert.ok(html.includes('<\\/script><b>'));
  assert.equal(html.split('</script>').length, 3);
  const zh = exp.buildGameHtml({project: {...project, sound: false}, code: '1', t: tZh, esc});
  assert.ok(zh.includes('<html lang="zh-CN">') && zh.includes('开始玩 →') && zh.includes('>声音：关<'));
  assert.ok(!zh.includes('Let’s play'));
});

test('buildGameHtml: Chrome-61-safe and scanner-safe template', () => {
  for (const tr of [t, tZh]) {
    const html = exp.buildGameHtml({project, code: '', t: tr, esc});
    assert.ok(!/(?<![\w-])inset\s*:/.test(html), 'inset');
    assert.ok(!/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{4})(?![0-9a-zA-Z_-])/.test(html), 'alpha hex');
    assert.ok(!/(?<![\w.$-])(?:min|max|clamp)\(/.test(html), 'min/max/clamp');
    assert.ok(!/\bgap\s*:/.test(html), 'gap');
    assert.ok(!/https?:\/\//i.test(html), 'absolute url');
    assert.ok(!/<form\b/i.test(html), 'form');
    for (const term of BANNED_MODERATION_TERMS) assert.ok(!html.includes(term) || /^[\x20-\x7e]+$/.test(term), term);
    for (const w of ['Beta', 'Demo', 'GitHub', 'WeChat', 'Discord']) assert.ok(!html.includes(w), w);
  }
});

test('source files: no fetch / XMLHttpRequest / post-ES2017 helpers', () => {
  for (const rel of ['src/ui/export.js', 'src/ui/import.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\/\/[^\n]*/g, '');
    assert.ok(!/\bfetch\s*\(/.test(src), rel + ' fetch');
    assert.ok(!/XMLHttpRequest/.test(src), rel + ' xhr');
    assert.ok(!/\.finally\s*\(/.test(src), rel + ' .finally');
    for (const bad of ['replaceAll', 'fromEntries', '.flat(', '.at(', 'queueMicrotask', 'globalThis', 'data:image/svg+xml', 'http://', 'https://']) {
      assert.ok(!src.includes(bad), rel + ' ' + bad);
    }
  }
});

function fakeApi(extra) {
  const toasts = [];
  const api = {
    $: () => null, $$: () => [], t, tn: o => (typeof o === 'string' ? o : o.en), esc, icon: n => '[' + n + ']', uid: () => 'id1', clone: o => JSON.parse(JSON.stringify(o)),
    getProject: () => project, getScene: () => project.scenes[0], getSelected: () => undefined, getRenderer: () => null, getSession: () => null,
    toast: m => toasts.push(m), showModal() {}, closeModal() {}, change(fn) { fn(); }, finishBuild() {}, finishPath() {},
    saveNow: async () => true, activateProject() {}, stopGame() {}, setUiState() {}, renderAll() {}
  };
  return Object.assign(api, extra || {}, {toasts});
}

test('createExporter / createImporter expose the documented API', () => {
  const e = exp.createExporter(fakeApi());
  assert.deepEqual(Object.keys(e).sort(), ['exportAsset', 'exportGame', 'showExport', 'slug']);
  for (const k of ['exportAsset', 'exportGame', 'showExport', 'slug']) assert.equal(typeof e[k], 'function');
  const i = imp.createImporter(fakeApi());
  assert.deepEqual(Object.keys(i).sort(), ['fileData', 'handleRfImport', 'importAssets', 'importProject']);
  for (const k of Object.keys(i)) assert.equal(typeof i[k], 'function');
});

test('exportGame hands an .html Blob to exportFile (injected player pack)', async () => {
  const saved = [];
  const created = [];
  const realCreate = URL.createObjectURL;
  URL.createObjectURL = blob => { created.push(blob); return 'blob:test'; };
  const realDoc = globalThis.document, realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0; // exportFile schedules a 60s URL revoke; don't keep node alive
  globalThis.document = {body: null, createElement: () => ({setAttribute(k, v) { if (k === 'download') saved.push(v); }, click() {}, remove() {}})};
  try {
    const api = fakeApi({loadPlayerPack: async () => 'console.log("player");'});
    await exp.createExporter(api).exportGame();
    assert.deepEqual(saved.slice(0, 1), ['cat-quest-co.html']);
    assert.equal(created.length, 1);
    assert.equal(created[0].type, 'text/html');
    assert.ok((await created[0].text()).includes('soulcode-project'));
    assert.deepEqual(api.toasts, [EN['export.game.done']]);
  } finally {
    URL.createObjectURL = realCreate;
    globalThis.document = realDoc;
    globalThis.setTimeout = realTimeout;
    }
});

test('exportGame reports a missing player pack through t()', async () => {
  const api = fakeApi({loadPlayerPack: async () => { throw new Error('nope'); }});
  await exp.createExporter(api).exportGame();
  assert.deepEqual(api.toasts, [EN['export.err.pack']]);
});

test('importAssets / importProject / handleRfImport guard paths', async () => {
  const busy = fakeApi({getSession: () => ({})});
  await imp.createImporter(busy).importAssets([{name: 'a.png', type: 'image/png', size: 1}]);
  assert.deepEqual(busy.toasts, [EN['import.err.playing']]);
  const odd = fakeApi();
  await imp.createImporter(odd).importAssets([{name: 'notes.txt', type: 'text/plain', size: 10}]);
  assert.deepEqual(odd.toasts, [EN['import.err.unsupported']]);
  const big = fakeApi();
  await imp.createImporter(big).importAssets([{name: 'huge.wav', type: 'audio/wav', size: 9 * 1024 * 1024}]);
  assert.deepEqual(big.toasts, ['huge.wav is too large. Try a file smaller than 8 MB.']);
  const proj = fakeApi();
  await imp.createImporter(proj).importProject({name: 'x.soulcode', size: 65 * 1024 * 1024, text: async () => ''});
  assert.deepEqual(proj.toasts, ['Choose a project file smaller than 64 MB.']);
  const rf = fakeApi();
  await imp.createImporter(rf).handleRfImport({name: 'big.png', kind: 'image', bytes: {byteLength: 9 * 1024 * 1024}, blob: null});
  assert.deepEqual(rf.toasts, ['big.png is larger than 8 MB.']);
});

test('Phase 1: selectedArtPayload / exportAsset exports custom creature thumbnails instead of generic SVG', async () => {
  const thumbPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
  const saved = [];
  const loadedSrcs = [];
  const realCreate = URL.createObjectURL;
  const realDoc = globalThis.document;
  const realImg = globalThis.Image;
  const realTimeout = globalThis.setTimeout;
  URL.createObjectURL = () => 'blob:creature-thumb';
  globalThis.setTimeout = () => 0;
  globalThis.Image = function MockImage() {
    this.onload = null;
    this.onerror = null;
    Object.defineProperty(this, 'src', {
      set(v) {
        loadedSrcs.push(v);
        this.naturalWidth = 96;
        this.naturalHeight = 96;
        if (this.onload) this.onload();
      },
    });
  };
  globalThis.document = {
    body: null,
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() {} }),
          toBlob: (cb) => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
        };
      }
      return { setAttribute(k, v) { if (k === 'download') saved.push(v); }, click() {}, remove() {} };
    },
  };
  try {
    const proj = {
      id: 'p-cr',
      name: 'Creature World',
      mode: '3d',
      scenes: [{ id: 's1', name: 'S1', objects: [{ id: 'o1', kind: 'creature', assetId: 'cr1', name: 'Mochi', color: '#ff94b8' }] }],
      assets: [{ id: 'cr1', kind: 'creature', name: 'Mochi', thumb: thumbPng }],
    };
    const api = fakeApi({
      getProject: () => proj,
      getSelected: () => proj.scenes[0].objects[0],
    });
    await exp.createExporter(api).exportAsset();
    assert.deepEqual(loadedSrcs, [thumbPng]);
    assert.deepEqual(saved, ['mochi.png']);
    assert.deepEqual(api.toasts, [EN['export.asset.done']]);
  } finally {
    URL.createObjectURL = realCreate;
    globalThis.document = realDoc;
    globalThis.Image = realImg;
    globalThis.setTimeout = realTimeout;
  }
});

test('Pass 2: imageHeaderDims blocks oversized headers, saveFile surfaces failure, encodeShareCode keeps Village assets & import guards structured bytes/project switch', async () => {
  // 1. Oversized PNG & WebP intrinsic header bomb check
  const bigPng = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bigPng, 0);
  bigPng.writeUInt32BE(13, 8);
  bigPng.write('IHDR', 12, 'ascii');
  bigPng.writeUInt32BE(5000, 16);
  bigPng.writeUInt32BE(5000, 20);
  const bigWebp = Buffer.alloc(32);
  bigWebp.write('RIFF', 0, 'ascii');
  bigWebp.write('WEBP', 8, 'ascii');
  bigWebp.write('VP8X', 12, 'ascii');
  bigWebp.writeUIntLE(7999, 24, 3);
  bigWebp.writeUIntLE(7999, 27, 3);
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';

  assert.deepEqual(imageHeaderDims('data:image/png;base64,' + bigPng.toString('base64')), {w: 5000, h: 5000});
  assert.deepEqual(imageHeaderDims('data:image/webp;base64,' + bigWebp.toString('base64')), {w: 8000, h: 8000});
  assert.deepEqual(imageHeaderDims(tinyPng), {w: 1, h: 1});

  const validated = validateProject({
    format: 'soulcode', id: 'p-dims', version: 2, name: 'Test', mode: '2d',
    scenes: [{id: 's1', name: 'S1', theme: 'forest', objects: []}],
    assets: [
      {id: 'bad1', kind: 'image', name: 'Bomb PNG', src: 'data:image/png;base64,' + bigPng.toString('base64'), width: 32, height: 32},
      {id: 'bad2', kind: 'image', name: 'Bomb WebP', src: 'data:image/webp;base64,' + bigWebp.toString('base64'), width: 32, height: 32},
      {id: 'good1', kind: 'image', name: 'Ok', src: tinyPng, width: 1, height: 1},
    ],
  });
  assert.deepEqual(validated.assets.map(a => a.id), ['good1']);

  // 2. Cozy Village showExport emits complete share code with creature + voxel assets & saveFile res.ok===false errors cleanly
  const village = makeProject('village', 'en');
  const controls = {};
  let modalHtml = '';
  const api = fakeApi({
    getProject: () => village,
    getScene: () => village.scenes[0],
    showModal(_eyebrow, html) { modalHtml = html; },
    $: sel => controls[sel] || (controls[sel] = {onclick: null, disabled: false}),
  });
  registerPlatform({sdk: {isXhsEnv: () => true, exportFile: async () => ({ok: false, error: 'cancelled'})}});
  try {
    exp.createExporter(api).showExport();
    const m = /id="export-share-code"[^>]*>([^<]+)</.exec(modalHtml);
    assert.ok(m && m[1].startsWith('SOUL1:'), 'Expected populated SOUL1 share code');
    const roundTripped = validateProject(decodeShareCode(m[1]));
    assert.ok(roundTripped.assets.some(a => a.kind === 'voxel'), 'Complete share code keeps voxel asset');
    assert.ok(roundTripped.assets.some(a => a.kind === 'creature'), 'Complete share code keeps creature asset');

    await controls['#export-project'].onclick();
    await new Promise(r => setTimeout(r, 15));
    assert.ok(api.toasts.includes(EN['export.err.file']), 'res.ok===false triggers export error toast instead of saved');
  } finally {
    registerPlatform({sdk: null});
  }

  // 3. Importer structured asset byte accounting & async project-switch guard
  const fullProj = {
    id: 'p-full', name: 'Full', scenes: [{id: 's1', name: 'S1', objects: [], map: {width: 16, depth: 16, tileset: 'forest', blocks: [], tiles: []}}],
    camera: {preset: 'iso'},
    assets: [{id: 'c1', kind: 'creature', src: '', creature: {clay: {data: 'A'.repeat(40 * 1024 * 1024 - 80)}}}],
  };
  const apiFull = fakeApi({getProject: () => fullProj, getScene: () => fullProj.scenes[0]});
  const impFull = imp.createImporter(apiFull);
  await impFull.handleRfImport({kind: 'audio', name: 'beep.wav', mime: 'audio/wav', bytes: new Uint8Array(200).buffer, blob: new Blob([new Uint8Array(200)])});
  assert.ok(apiFull.toasts.some(msg => msg.includes('full') || msg.includes('40 MB')), 'Structured creature bytes count toward 40 MB budget');

  let liveProj = {id: 'proj-A', name: 'A', scenes: [{id: 's1', name: 'S1', objects: [], map: {width: 16, depth: 16, tileset: 'forest', blocks: [], tiles: []}}], camera: {preset: 'iso'}, assets: []};
  let changeCalls = 0;
  const apiSwitch = fakeApi({
    getProject: () => liveProj,
    getScene: () => liveProj.scenes[0],
    change(fn) { changeCalls += 1; fn(); },
  });
  await imp.createImporter(apiSwitch).handleRfImport({
    kind: 'audio', name: 'late.wav', mime: 'audio/wav', bytes: new Uint8Array(32).buffer,
    blob: { async text() { return ''; }, async arrayBuffer() { return new Uint8Array(32).buffer; } },
  });
  assert.equal(changeCalls, 1);

  liveProj = {id: 'proj-A', name: 'A', scenes: [{id: 's1', name: 'S1', objects: [], map: {width: 16, depth: 16, tileset: 'forest', blocks: [], tiles: []}}], camera: {preset: 'iso'}, assets: []};
  let lateCalls = 0;
  const apiSwitch2 = fakeApi({
    getProject: () => liveProj,
    getScene: () => liveProj.scenes[0],
    change(fn) { lateCalls += 1; fn(); },
  });
  const realFileReader = globalThis.FileReader;
  globalThis.FileReader = function MockFR() {
    this.onload = null;
    this.readAsDataURL = () => {
      liveProj = {id: 'proj-B', name: 'B', scenes: [{id: 's2', name: 'S2', objects: [], map: {width: 16, depth: 16, tileset: 'forest', blocks: [], tiles: []}}], camera: {preset: 'iso'}, assets: []};
      this.result = 'data:image/png;base64,' + 'A'.repeat(20);
      setTimeout(() => this.onload && this.onload(), 5);
    };
  };
  const realDoc2 = globalThis.document;
  const realImg2 = globalThis.Image;
  globalThis.Image = function MockIm() { Object.defineProperty(this, 'src', {set() { this.width = 4; this.height = 4; setTimeout(() => this.onload && this.onload(), 5); }}); };
  globalThis.document = {createElement: () => ({width: 4, height: 4, getContext: () => ({drawImage() {}}), toDataURL: () => tinyPng})};
  try {
    await imp.createImporter(apiSwitch2).handleRfImport({kind: 'image', name: 'pic.png', mime: 'image/png', bytes: new Uint8Array(32).buffer, blob: new Blob([new Uint8Array(32)])});
    assert.equal(lateCalls, 0, 'Async project switch aborts RF import commit without mutating proj-B');
  } finally {
    globalThis.FileReader = realFileReader;
    globalThis.document = realDoc2;
    globalThis.Image = realImg2;
  }
});
