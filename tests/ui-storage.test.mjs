import test from 'node:test';
import assert from 'node:assert/strict';
import { XHS_STORAGE_KEYS, registerPlatform } from '../src/contracts.js';
import { saveProject, allProjects, loadProject, deleteProject, backend, persistent, lastId, isHydrating, whenHydrated } from '../src/storage.js';
import { xhsStorage } from '../src/xhs-storage.js';
import { createWheel } from '../src/ui/wheel.js';

test('storage: falls back cleanly when indexedDB and localStorage are unavailable (never hangs)', async () => {
  registerPlatform({ storage: null, sdk: null });
  const p = { id: 'p-mem-1', name: 'Crystal Quest', updated: 100, scenes: [] };
  // In Node without indexedDB or browser localStorage, saveProject degrades to memory and throws so UI warns user,
  // while keeping the project in session memory for Templates / Export / Play.
  await assert.rejects(() => saveProject(p), /Saving is not available/);
  assert.equal(backend(), 'memory');
  assert.equal(persistent(), false);
  const loaded = await loadProject('p-mem-1');
  assert.equal(loaded.name, 'Crystal Quest');
  const all = await allProjects();
  assert.ok(all.some(x => x.id === 'p-mem-1'));
  await deleteProject('p-mem-1');
  assert.equal(await loadProject('p-mem-1'), null);
});

test('storage: xhs platform storage adapter round-trips projects and large-project hooks', async () => {
  const kv = new Map();
  const large = new Map();
  let hydratedCalls = 0;
  registerPlatform({
    storage: {
      async hydrate() { hydratedCalls += 1; return 'xhs'; },
      getCached(k) { return kv.get(k) || ''; },
      setItemCachedSync(k, v) { kv.set(k, v); },
      async getItem(k) { return kv.has(k) ? kv.get(k) : null; },
      async setItem(k, v) { kv.set(k, v); return true; },
      async removeItem(k) { kv.delete(k); return true; },
      async saveLargeProject(id, proj) {
        large.set(id, JSON.stringify(proj));
        const cur = Array.isArray(kv.get(XHS_STORAGE_KEYS.INDEX)) ? kv.get(XHS_STORAGE_KEYS.INDEX) : [];
        const next = cur.filter(x => x && x.id !== id);
        next.unshift({ id: proj.id, name: proj.name, updated: proj.updated });
        kv.set(XHS_STORAGE_KEYS.INDEX, next);
        kv.set(XHS_STORAGE_KEYS.LAST_ID, id);
        return true;
      },
      async loadLargeProject(id) { return large.get(id) || ''; },
      async deleteLargeProject(id) {
        large.delete(id);
        const cur = Array.isArray(kv.get(XHS_STORAGE_KEYS.INDEX)) ? kv.get(XHS_STORAGE_KEYS.INDEX) : [];
        kv.set(XHS_STORAGE_KEYS.INDEX, cur.filter(x => x && x.id !== id));
        return true;
      },
    },
  });
  const mod = await import('../src/storage.js?xhs=1');
  const modeHydrated = await mod.hydrate();
  assert.equal(modeHydrated, 'xhs');
  assert.ok(hydratedCalls >= 1);

  const p1 = { id: 'xhs-1', name: '晶石奇旅', updated: 200, scenes: [{ id: 's1' }] };
  await mod.saveProject(p1);
  assert.equal(mod.backend(), 'xhs');
  assert.equal(mod.persistent(), true);
  assert.equal(mod.lastId(), 'xhs-1');
  // Index must remain an Array (never overwritten with a JSON string by storage.js facade)
  assert.equal(Array.isArray(kv.get(XHS_STORAGE_KEYS.INDEX)), true);

  const got = await mod.loadProject('xhs-1');
  assert.equal(got.name, '晶石奇旅');
  const list = await mod.allProjects();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'xhs-1');
  await mod.deleteProject('xhs-1');
  assert.equal(await mod.loadProject('xhs-1'), null);
  registerPlatform({ storage: null });
});

test('storage: saving Project B in XHS mode preserves Project A, migrates legacy string index, and forbids localStorage fallback on >= 9.46 errors', async () => {
  const prevWin = global.window;
  const prevLs = global.localStorage;
  const nativeKv = Object.create(null);
  const browserLsWrites = [];
  let failNextSetStorage = false;

  // Simulate legacy double-stringified index in native storage before boot
  nativeKv[XHS_STORAGE_KEYS.INDEX] = JSON.stringify(
    JSON.stringify([{ id: 'legacy-0', name: 'Legacy World', updated: 50, scenesCount: 1 }])
  );
  nativeKv[XHS_STORAGE_KEYS.PROJ_PREFIX + 'legacy-0'] = JSON.stringify({
    id: 'legacy-0',
    name: 'Legacy World',
    updated: 50,
    scenes: [{ id: 's0' }],
  });

  global.localStorage = {
    getItem() { return null; },
    setItem(k, v) { browserLsWrites.push({ k, v }); },
    removeItem() {},
  };

  global.window = {
    xhs: {
      launchOptions: { miniToolEnv: { buildVersion: 9550000, env: 'develop' } },
      miniTool: {
        async getStorage({ key }) {
          return { data: Object.prototype.hasOwnProperty.call(nativeKv, key) ? nativeKv[key] : '' };
        },
        async setStorage({ key, data }) {
          if (failNextSetStorage) {
            throw { errMsg: 'setStorage:fail quota exceeded', errCode: 2001 };
          }
          nativeKv[key] = data;
          return { errMsg: 'setStorage:ok' };
        },
        async removeStorage({ key }) {
          delete nativeKv[key];
          return { errMsg: 'removeStorage:ok' };
        },
      },
    },
  };

  registerPlatform({ storage: xhsStorage });
  try {
    const mod = await import('../src/storage.js?xhs=multi');
    await mod.hydrate();

    const projA = { id: 'proj-a', name: 'Project Alpha', updated: 100, scenes: [{ id: 'sa' }] };
    const projB = { id: 'proj-b', name: 'Project Beta', updated: 200, scenes: [{ id: 'sb' }] };

    await mod.saveProject(projA);
    await mod.saveProject(projB);

    // Zero writes to browser localStorage (neither soulcode-last nor project fallback) inside XHS >= 9.46
    assert.equal(browserLsWrites.length, 0);

    // Legacy project + Project A + Project B must all be preserved in the native Array index
    const all = await mod.allProjects();
    const ids = all.map(p => p.id);
    assert.ok(ids.includes('proj-b'), 'Missing proj-b');
    assert.ok(ids.includes('proj-a'), 'Saving proj-b must not wipe proj-a');
    assert.ok(ids.includes('legacy-0'), 'Legacy stringified index entry must be migrated and preserved');

    // Simulate native XHS setStorage quota failure: must throw visibly and NEVER touch browser localStorage
    failNextSetStorage = true;
    const projC = { id: 'proj-c', name: 'Project Gamma', updated: 300, scenes: [{ id: 'sc' }] };
    await assert.rejects(() => mod.saveProject(projC), /Saving is not available/);
    assert.equal(browserLsWrites.length, 0, 'Must never fall back to browser localStorage inside XHS >= 9.46');
  } finally {
    registerPlatform({ storage: xhsStorage });
    global.window = prevWin;
    global.localStorage = prevLs;
  }
});

test('storage: concurrent callers on blocked IndexedDB share single deadline promise and clear on rejection', async () => {
  const prevWin = global.window;
  const prevIdb = global.indexedDB;
  const prevLs = global.localStorage;
  let openCalls = 0;

  registerPlatform({ storage: null, sdk: null });
  global.window = undefined;
  global.localStorage = undefined;
  global.indexedDB = {
    open() {
      openCalls += 1;
      // Return a request that immediately fires onblocked
      const req = {};
      setTimeout(() => {
        if (typeof req.onblocked === 'function') req.onblocked();
      }, 10);
      return req;
    },
  };

  try {
    const mod = await import('../src/storage.js?idb=blocked');
    const [r1, r2] = await Promise.allSettled([
      mod.saveProject({ id: 'idb-1', name: 'One', updated: 1, scenes: [] }),
      mod.saveProject({ id: 'idb-2', name: 'Two', updated: 2, scenes: [] }),
    ]);
    assert.equal(r1.status, 'rejected');
    assert.equal(r2.status, 'rejected');
    // Both concurrent callers shared the single in-flight openDb() promise
    assert.equal(openCalls, 1);
  } finally {
    registerPlatform({ storage: xhsStorage });
    global.window = prevWin;
    global.indexedDB = prevIdb;
    global.localStorage = prevLs;
  }
});

test('wheel: clamps 5-slot object ring and 3-slot empty ring inside viewport', () => {
  const prevWin = global.window;
  global.window = { innerWidth: 390, innerHeight: 844 };
  try {
    const picked = [];
    const handlers = {};
    const fakeRoot = {
      hidden: true,
      innerHTML: '',
      addEventListener(ev, fn) { handlers[ev] = fn; },
      querySelectorAll() { return []; },
      querySelector() { return { onclick: null }; },
    };
    const w = createWheel({
      root: fakeRoot,
      icon: name => '<svg data-i="' + name + '"></svg>',
      t: k => k,
      onPick: id => picked.push(id),
    });
    assert.equal(w.isOpen(), false);
    w.open(5, 5, ['move', 'duplicate', 'logic', 'color', 'delete']);
    assert.equal(w.isOpen(), true);
    assert.equal(fakeRoot.hidden, false);
    assert.ok(fakeRoot.innerHTML.includes('data-wheel="logic"'));
    // Center clamped >= 86 + 26 + 10 = 122px from top-left edge
    assert.ok(fakeRoot.innerHTML.includes('left:122px;top:122px'));
    w.open(388, 840, ['place', 'paint', 'undo']);
    assert.ok(fakeRoot.innerHTML.includes('data-wheel="place"'));
    w.close();
    assert.equal(w.isOpen(), false);
    assert.equal(fakeRoot.hidden, true);

    // Top capsule --cap-b clearance clamp
    const prevDoc = global.document;
    const prevGCS = global.getComputedStyle;
    global.document = { documentElement: {} };
    global.getComputedStyle = () => ({ getPropertyValue: (k) => (k === '--cap-b' ? '88px' : '') });
    try {
      w.open(5, 5, ['move', 'duplicate', 'logic', 'color', 'delete']);
      assert.ok(fakeRoot.innerHTML.includes('top:210px'), 'Wheel cy clears 88px --cap-b top capsule');
    } finally {
      global.document = prevDoc;
      global.getComputedStyle = prevGCS;
    }
  } finally {
    global.window = prevWin;
  }
});

test('Pass 2: storage isHydrating and whenHydrated reflect settled platform hydration', async () => {
  await whenHydrated();
  assert.equal(isHydrating(), false);
});
