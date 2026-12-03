import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeV1Project, object, validateProject } from '../src/model.js';
import { makeProject as makeStarter } from '../src/starters.js';
import { ROT_VECTORS } from '../src/terrain.js';
import { Simulation } from '../src/simulation.js';
import { GameSession } from '../src/runtime.js';
import { Renderer } from '../src/renderer.js';
import {
  buildViewmodelGroup, disposeObjectGroup, disposeViewmodel, exportGroupToGLB,
  loadModelTemplate, makeToyMesh, setViewmodelCustomHand,
} from '../src/models3d.js';
import { createImporter } from '../src/ui/import.js';
import { installRfImportReceiver } from '../src/rf-bridge.js';

const noop = () => {};
const xyz = o => new THREE.Vector3(o.x, o.y, o.z);
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${actual} within ${tolerance} of ${expected}`);

function flatProject(objects) {
  const p = makeV1Project('blank');
  p.scenes[0].objects = objects;
  p.scenes[0].map.decorated = false;
  p.rules.targetScore = 100;
  return p;
}

function modelPacket(role = 'prop') {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const bytes = exportGroupToGLB(mesh);
  disposeObjectGroup(mesh, true);
  return { kind: 'model3d', role, name: 'Traveler.glb', mime: 'model/gltf-binary', bytes };
}

function importerFor(project, overrides = {}) {
  let seq = 0;
  return createImporter({
    getProject: () => project, getScene: () => project.scenes[0], getSession: () => null,
    getRenderer: () => null, uid: () => 'import-' + ++seq, change: fn => fn(),
    t: key => key, toast: noop, closeModal: noop, renderAll: noop, setUiState: noop,
    finishBuild: noop, finishPath: noop, ...overrides,
  });
}

function bridge(t, onImport) {
  const acknowledgements = [];
  let receive;
  const targetWindow = {
    location: new URL('https://soulcode.retrofleshed.com/'),
    addEventListener(_type, cb) { receive = cb; },
  };
  t.after(installRfImportReceiver({ appId: 'soulcode', accepts: ['model3d'], targetWindow, onImport }));
  const source = { postMessage(msg, origin) { acknowledgements.push([msg.type, msg.token, origin]); } };
  const deliver = async data => {
    receive({ origin: 'https://masque.retrofleshed.com', source, data });
    await new Promise(resolve => setImmediate(resolve));
  };
  return { deliver, acknowledgements };
}

test('RF acknowledges insertion once a slot is free and re-acknowledges successful redelivery', async t => {
  const p = flatProject([]);
  p.assets = Array.from({ length: 60 }, (_, i) => ({ id: 'existing-' + i }));
  const importer = importerFor(p);
  const results = [];
  const { deliver, acknowledgements } = bridge(t, async pkt => {
    const inserted = await importer.handleRfImport(pkt);
    results.push(inserted);
    return inserted;
  });
  const packet = { ...modelPacket(), type: 'rf:import', to: 'soulcode', token: 'same-token' };
  const ack = ['rf:ack', packet.token, 'https://masque.retrofleshed.com'];
  await deliver(packet);
  assert.deepEqual(acknowledgements, []);
  assert.deepEqual(results, [false]);
  assert.equal(p.scenes[0].objects.length, 0);
  p.assets.pop();
  await deliver(packet);
  assert.deepEqual(acknowledgements, [ack]);
  assert.equal(p.assets.length, 60);
  assert.equal(p.scenes[0].objects[0].assetId, p.assets[59].id);
  await deliver(packet);
  assert.deepEqual(results, [false, true]);
  assert.deepEqual(acknowledgements, [ack, ack]);
  assert.equal(p.scenes[0].objects.length, 1);
});

test('concurrent RF Blob deliveries reserve the token during the read and release it after a declined edit', async t => {
  const p = flatProject([]);
  let allowEdit = false, reads = 0, release;
  const read = new Promise(resolve => { release = resolve; });
  class PendingBlob extends Blob {
    async arrayBuffer() { reads++; await read; return super.arrayBuffer(); }
  }
  const { bytes, ...meta } = modelPacket();
  const packet = { ...meta, blob: new PendingBlob([bytes]), type: 'rf:import', token: 'blob-retry' };
  const importer = importerFor(p, { change(fn) { if (allowEdit) fn(); } });
  const { deliver, acknowledgements } = bridge(t, importer.handleRfImport);
  const first = deliver(packet), duplicate = deliver(packet);
  release();
  await Promise.all([first, duplicate]);
  assert.equal(reads, 1);
  assert.equal(p.assets.length, 0);
  assert.deepEqual(acknowledgements, []);
  allowEdit = true;
  await deliver(packet);
  assert.equal(p.assets.length, 1);
  assert.equal(acknowledgements.length, 1);
});

const dasher = () => object('hero', 0, 0, {
  scale: 0.2, behaviors: [{ type: 'control' }, { type: 'dash', speed: 20 }],
});

test('a 50 ms dash sweeps the small pickups and stops at the first crate in either direction', () => {
  for (const [dx, dz] of [[1, 0], [-1, 0], [Math.SQRT1_2, -Math.SQRT1_2]]) {
    const at = (kind, distance, id) => object(kind, dx * distance, dz * distance, { scale: 0.2, id });
    const before = at('coin', 0.31, 'before'), behind = at('coin', 0.99, 'behind');
    const p = flatProject([dasher(), behind, at('crate', 1.3, 'far'), before, at('crate', 0.85, 'first')]);
    const events = [];
    const sim = new Simulation(p, 0, event => events.push(event));
    sim.update(0.05, { dash: true, right: dx > 0, left: dx < 0, up: dz < 0 });
    const contact = 0.85 - 0.48 * (0.2 + 0.2);
    close(sim.player.x, dx * contact, 0.001);
    close(sim.player.z, dz * contact, 0.001);
    assert.deepEqual(events.filter(e => e.type === 'collect').map(e => e.object.id), ['before']);
    assert.equal(sim.score, 1);
    assert.ok(!sim.objects.find(o => o.id === 'behind').removed);
    sim.update(0.05, {});
    assert.equal(sim.score, 1);
  }
});

test('an unobstructed dash collects crossed coins and keys within reach and ignores other heights', () => {
  const p = flatProject([
    dasher(), object('coin', 0.48, 0, { scale: 0.2 }),
    object('key', 0.53, 0, { scale: 0.2, behaviors: [{ type: 'key', color: 'blue' }] }),
    object('crate', 0.5, 0, { y: 1, scale: 0.2 }),
    object('coin', 0.5, 0, { y: 1, scale: 0.2 }), object('coin', 0.5, 0.25, { scale: 0.2 }),
  ]);
  const sim = new Simulation(p);
  sim.update(0.05, { dash: true, right: true });
  close(sim.player.x, 1);
  assert.equal(sim.score, 1);
  assert.equal(sim.inventory.keys.blue, 1);
  assert.equal(sim.objects.filter(o => !o.removed && o.kind === 'coin').length, 2);
});

test('a diagonal dash stops on a terrain corner crossed between two clear samples', () => {
  const hero = dasher();
  // At the midpoint the player's footprint overlaps the upper left corner by 0.001 units.
  hero.x = -0.059 - Math.SQRT1_2 / 2;
  hero.z = 1.059 - Math.SQRT1_2 / 2;
  const p = flatProject([hero, object('coin', hero.x + Math.SQRT1_2, hero.z + Math.SQRT1_2, { scale: 0.2 })]);
  p.scenes[0].map.blocks = [{ x: 0, y: 0, z: 0, shape: 'cube', tile: 'stone' }];
  const sim = new Simulation(p);
  sim.update(0.05, { dash: true, right: true, down: true });
  close(sim.player.x, -0.06, 0.001);
  close(sim.player.z, 1.058, 0.001);
  assert.equal(sim.score, 0);
});

test('a planet dash sweeps pickups only along the arc reached before a solid', () => {
  const radius = 18;
  const along = (kind, s) => object(kind, radius * Math.sin(s / radius), 0, { scale: 0.2, y: radius * Math.cos(s / radius) });
  const hero = dasher();
  hero.y = radius;
  const p = flatProject([hero, along('coin', 0.99), along('crate', 0.73), along('coin', 0.27)]);
  Object.assign(p.scenes[0].map, { worldShape: 'planet', base: false, planet: { radius, res: 16 } });
  const sim = new Simulation(p);
  sim.update(0.05, { dash: true, right: true });
  close(sim.player.x, 0.73 - 0.48 * 0.4, 0.001);
  close(xyz(sim.player).length(), radius);
  assert.equal(sim.score, 1);
  assert.ok(!sim.objects[1].removed);
});

// Exercise GameSession's real event bindings, input sampling, simulation and camera initialization.
// DOM painting, animation scheduling and the GPU are outside these input tests.
function startSession(t, project, buttonKeys = []) {
  const buttons = Object.fromEntries(buttonKeys.map(key => [key, { dataset: { key }, setPointerCapture: noop }]));
  const ui = {
    querySelector: s => ['.game-overlay', '.game-speech'].includes(s) ? { hidden: true } : null,
    querySelectorAll: s => s === '[data-key]' ? Object.values(buttons) : [],
    remove: noop,
  };
  const win = new EventTarget();
  const globals = {
    window: win, document: Object.assign(new EventTarget(), { createElement: () => ui }),
    requestAnimationFrame: () => 1, cancelAnimationFrame: noop,
  };
  const previous = new Map();
  let session;
  t.after(() => {
    try { if (session) session.destroy(); } finally {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  class HeadlessSession extends GameSession {
    event() {}
    updateHud() {}
    _updateOverlays() {}
  }
  const renderer = Object.assign(Object.create(Renderer.prototype), {
    followPoint: new THREE.Vector3(), _planetCamUp: new THREE.Vector3(), _planetCamRefFwd: new THREE.Vector3(),
    setScene(s) { this.map = s.map; }, draw: noop, endPlay: noop,
  });
  const host = Object.assign(new EventTarget(), { append: noop });
  session = new HeadlessSession({ host, project, renderer, lang: 'en', muted: true, soundPlayer: {} });
  return { session, buttons, win };
}

test('imported Tiny Planetfolk avatar owns movement and the camera after a save/load', async t => {
  const p = makeStarter('planetfolk', 'en');
  const explorerId = p.scenes[0].objects.find(o => o.kind === 'explorer').id;
  const importer = importerFor(p);
  await importer.handleRfImport(modelPacket('avatar'));
  const avatarId = p.scenes[0].objects.find(o => o.assetId === p.assets[p.assets.length - 1].id).id;
  await importer.handleRfImport(modelPacket('prop'));
  const { session } = startSession(t, validateProject(JSON.parse(JSON.stringify(p))));
  const sim = session.sim, explorer = sim.objects.find(o => o.id === explorerId);
  assert.equal(sim.player.id, avatarId);
  assert.deepEqual(session.renderer.followPoint, xyz(sim.player));
  sim.update(1 / 60, {});
  const start = xyz(sim.player), oldStart = xyz(explorer);
  for (let i = 0; i < 5; i++) sim.update(1 / 60, { up: true });
  assert.ok(start.distanceTo(xyz(sim.player)) > 0.25);
  close(oldStart.distanceTo(xyz(explorer)), 0);
  sim.update(1 / 60, { action: true });
  assert.ok(sim.player.vy > 0);
  close(explorer.vy, 0);
});

function hipsOnlyGlb() {
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Hips' }],
  }));
  const glb = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, 0x20);
  glb.write('glTF');
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(glb.length - 20, 12);
  glb.write('JSON', 16);
  json.copy(glb, 20);
  return glb;
}

test('a node-only GLB reports a model error and retains the visible placeholder', async () => {
  const asset = { id: 'empty-rig', kind: 'model', format: 'glb', src: 'data:model/gltf-binary;base64,' + hipsOnlyGlb().toString('base64') };
  let settle;
  const loaded = new Promise(resolve => { settle = resolve; });
  const group = makeToyMesh(object('model', 0, 0, { assetId: asset.id }), [asset], {
    onModelReady: settle, onModelError: settle,
  });
  const placeholder = group.children[0];
  await loaded;
  assert.equal(group.userData.modelStatus, 'error');
  assert.match(group.userData.modelError.message, /mesh geometry/i);
  assert.equal(loadModelTemplate(asset).status, 'error');
  assert.equal(group.children[0], placeholder);
  assert.ok(placeholder.isMesh && placeholder.visible && placeholder.geometry.getAttribute('position').count > 0);
  disposeObjectGroup(group, false);
});

test('all flat conveyor instance arrows point in the simulated direction of travel', () => {
  const p = flatProject([]), scene = p.scenes[0];
  scene.map.base = false;
  scene.map.tiles = ROT_VECTORS.map((_, rot) => ({ x: rot, z: 0, tile: 'conveyor', rot }));
  const r = Object.assign(Object.create(Renderer.prototype), {
    renderer: {}, terrainGroup: new THREE.Group(), world: new THREE.Scene(),
    _terrainGeoCache: new Map(), _tileTexCache: new Map(), tiles: new Map([['conveyor', {}]]),
    cacheTerrain2d: noop, _applyGroundTextureFromMap: noop, updateCamera: noop,
  });
  r.setTerrain(scene);
  const batch = r.terrainGroup.children.find(b => b.userData.tile === 'conveyor');
  assert.equal(batch.count, 4);
  batch.userData.cells.forEach((cell, i) => {
    const matrix = new THREE.Matrix4();
    batch.getMatrixAt(i, matrix);
    const arrow = new THREE.Vector3(0, 0, -1).transformDirection(matrix);
    scene.objects = [object('explorer', cell.x + 0.5, 0.5)];
    const sim = new Simulation(p);
    sim.update(0.05, {});
    const start = xyz(sim.player);
    sim.update(0.05, {});
    const push = xyz(sim.player).sub(start);
    assert.ok(push.length() > 0.05);
    close(push.normalize().dot(arrow), 1);
  });
  r.disposeTree(r.terrainGroup);
  r.disposeTree(r.grid);
  r._tileTexCache.forEach(tex => tex.dispose());
  r._terrainGeoCache.forEach(geo => geo.dispose());
});

for (const driver of ['drive', 'aiDrive']) {
  test(driver + ' boost follows the supporting platform or tile under the wheels', () => {
    for (const tile of ['conveyor', 'bounce']) {
      const car = object('car', 0.5, 0.5, { y: 3.3, behaviors: [{ type: driver }] });
      const deck = object('platform', 0.5, 0.5, { y: 3, behaviors: [{ type: 'carry' }] });
      const p = flatProject([deck, car]);
      p.scenes[0].map.tiles = [{ x: 0, z: 0, tile }];
      const sim = new Simulation(p);
      const vehicle = sim.objects.find(o => o.id === car.id);
      sim.update(0.05, {});
      assert.equal(vehicle.carrier.id, deck.id);
      vehicle.boostT = 0.3;
      sim.update(0.05, {});
      close(vehicle.boostT, 0.25);
      close(vehicle.y, 3.3);
      sim.objects.find(o => o.id === deck.id).removed = true;
      sim.update(0.05, {});
      close(vehicle.boostT, 0.2, 0.0001); // Falling toward a pad still does not refresh the boost.
      vehicle.y = 0;
      sim.update(0.05, {});
      sim.update(0.05, {});
      assert.equal(vehicle.grounded, true);
      assert.equal(vehicle.boostT, 0.9);
    }
  });
}

test('replacing a same-ID, same-length OBJ updates both first-person hand meshes', () => {
  const src = x => 'data:model/obj;base64,' + Buffer.from(
    '# identical prefix for both model payloads\nv 0 0 0\nv ' + x + ' 0 0\nv 0 1 0\nf 1 2 3\n# identical suffix for both model payloads\n'
  ).toString('base64');
  const first = src(1), second = src(2);
  assert.equal(first.length, second.length);
  assert.equal(first.slice(0, 32), second.slice(0, 32));
  assert.equal(first.slice(-32), second.slice(-32));
  const asset = { id: 'right-hand', kind: 'model', format: 'obj', src: first };
  const vm = buildViewmodelGroup(null, 16 / 9);
  const r = Object.assign(Object.create(Renderer.prototype), { renderer: {}, viewmodel: vm, assets: [asset], _handLoadGen: 0 });
  const camera = { preset: 'first', handAssetId: asset.id };
  const mounts = [vm.vmSword, vm.vmSpell];
  const widths = () => mounts.map(mount => {
    const mesh = mount.userData.customHand.getObjectByProperty('isMesh', true);
    mesh.geometry.computeBoundingBox();
    return mesh.geometry.boundingBox.max.x - mesh.geometry.boundingBox.min.x;
  });
  r.configure(camera);
  assert.deepEqual(widths(), [1, 1]);
  asset.src = second;
  r.configure(camera);
  assert.deepEqual(widths(), [2, 2]);
  const mounted = vm.vmSword.userData.customHand;
  r.configure(camera);
  assert.equal(vm.vmSword.userData.customHand, mounted);
  disposeViewmodel(vm);
});

function observeDisposals(texture) {
  let count = 0;
  texture.addEventListener('dispose', () => count++);
  return () => count;
}

test('both tree disposers release physical material textures once and respect cache ownership', () => {
  for (const dispose of [root => disposeObjectGroup(root, false), root => Renderer.prototype.disposeTree(root)]) {
    const maps = Array.from({ length: 4 }, () => new THREE.Texture());
    const [base, coat, transmission, cached] = maps;
    cached.userData.cachedModelTexture = true;
    const counts = maps.map(observeDisposals);
    const first = new THREE.MeshPhysicalMaterial({
      map: base, clearcoatMap: coat, clearcoatRoughnessMap: coat, transmissionMap: transmission, sheenColorMap: cached,
    });
    const second = new THREE.MeshPhysicalMaterial({ map: coat, thicknessMap: transmission });
    const root = new THREE.Mesh(new THREE.BoxGeometry(), [first, second]);
    root.add(new THREE.Mesh(root.geometry, first));
    dispose(root);
    assert.deepEqual(counts.map(count => count()), [1, 1, 1, 0]);
    cached.dispose();
  }
});

test('physical maps shared by cloned hands live until their source is disposed', () => {
  const tex = new THREE.Texture(), count = observeDisposals(tex);
  const source = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({ clearcoatMap: tex, transmissionMap: tex }));
  const vm = buildViewmodelGroup(null, 16 / 9);
  setViewmodelCustomHand(vm, source);
  disposeViewmodel(vm);
  assert.equal(count(), 0);
  disposeObjectGroup(source, true);
  assert.equal(count(), 1);
});

test('touch cancel drops only that queued press, blur drops all, and normal quick taps still fire once', t => {
  const keys = ['action', 'interact', 'attack', 'spell', 'dash', 'parry'];
  const { session, buttons, win } = startSession(t, flatProject([dasher()]), keys);
  const pointer = { pointerId: 7, preventDefault: noop, stopPropagation: noop };
  const frame = () => session.loop(session.last + 16);
  const press = key => buttons[key].onpointerdown(pointer);
  const release = key => { buttons[key].onpointerup(pointer); buttons[key].onlostpointercapture(pointer); };
  press('dash');
  press('attack');
  release('attack');
  buttons.dash.onpointercancel(pointer);
  frame();
  assert.equal(session.input.dash, false);
  assert.equal(session.input.attack, true);
  assert.ok(!session.sim.player.dashT);

  for (const key of keys) { press(key); release(key); }
  session.setPaused(true);
  win.dispatchEvent(new Event('blur'));
  session.setPaused(false);
  frame();
  for (const key of keys) assert.equal(session.input[key], false, key);
  assert.ok(!session.sim.player.dashT);

  session.keydown({ key: 'k', preventDefault: noop });
  session.keyup({ key: 'k', preventDefault: noop });
  press('dash');
  buttons.dash.onpointercancel(pointer);
  frame();
  assert.equal(session.input.dash, true, 'an independent keyboard tap survives touch cancellation');
  assert.ok(session.sim.player.dashT > 0);
  frame();
  assert.equal(session.input.dash, false);
  press('dash');
  release('dash');
  frame();
  assert.equal(session.input.dash, true);
  frame();
  assert.equal(session.input.dash, false);
});

test('Tiny Planetfolk explorer gait tracks simulated tangent speed and ignores radial velocity', () => {
  const p = makeStarter('planetfolk', 'en'), sim = new Simulation(p);
  const dt = 1 / 60;
  sim.update(dt, {});
  const start = xyz(sim.player);
  sim.update(dt, { up: true });
  close(start.distanceTo(xyz(sim.player)) / dt, 4.8, 0.05);
  const player = sim.player, up = xyz(player).normalize();
  const v = xyz(player._vel3), tangentSpeed = v.clone().addScaledVector(up, -v.dot(up)).length();
  const r = Object.assign(Object.create(Renderer.prototype), { map: sim.scene.map });
  const phase = o => {
    const group = makeToyMesh(player, []), rig = group.userData.limbRig;
    r._animateLimbRig(rig, o, dt, dt);
    disposeObjectGroup(group, false);
    return rig._phase;
  };
  const expected = dt * tangentSpeed * 2.4;
  close(phase(player), expected);
  close(phase({ ...player, _vel3: v.addScaledVector(up, 30) }), expected);
  close(phase({ ...player, animState: 'idle', _vel3: up.multiplyScalar(30) }), 0);
});
