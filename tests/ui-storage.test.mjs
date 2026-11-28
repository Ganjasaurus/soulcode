import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPlatform } from '../src/contracts.js';
import { saveProject, allProjects, loadProject, deleteProject, backend, persistent, lastId } from '../src/storage.js';
import { createWheel } from '../src/ui/wheel.js';

test('storage: falls back cleanly when indexedDB and localStorage are unavailable (never hangs)', async () => {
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
  registerPlatform({
    storage: {
      getCached(k) { return kv.get(k) || ''; },
      setItemCachedSync(k, v) { kv.set(k, String(v)); },
      async getItem(k) { return kv.get(k) || ''; },
      async setItem(k, v) { kv.set(k, String(v)); },
      async removeItem(k) { kv.delete(k); },
      async saveLargeProject(id, proj) { large.set(id, JSON.stringify(proj)); },
      async loadLargeProject(id) { return large.get(id) || ''; },
      async deleteLargeProject(id) { large.delete(id); },
    },
  });
  // Import a fresh cache-busted instance so resolveMode picks up the newly registered platform adapter
  const mod = await import('../src/storage.js?xhs=1');
  const p1 = { id: 'xhs-1', name: '晶石奇旅', updated: 200, scenes: [{ id: 's1' }] };
  await mod.saveProject(p1);
  assert.equal(mod.backend(), 'xhs');
  assert.equal(mod.persistent(), true);
  assert.equal(mod.lastId(), 'xhs-1');
  const got = await mod.loadProject('xhs-1');
  assert.equal(got.name, '晶石奇旅');
  const list = await mod.allProjects();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'xhs-1');
  await mod.deleteProject('xhs-1');
  assert.equal(await mod.loadProject('xhs-1'), null);
  registerPlatform({ storage: null });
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
  } finally {
    global.window = prevWin;
  }
});
