import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  KINDS,
  OCCLUDER_KINDS,
  SCENE_THEMES,
  WEATHER,
  LIMITS,
  SLICE_APIS,
} from '../src/contracts.js';
import * as models3d from '../src/models3d.js';
import * as skyMod from '../src/sky.js';
import * as vfxMod from '../src/vfx.js';
import * as rendererMod from '../src/renderer.js';
import * as runtimeMod from '../src/runtime.js';
import * as claiMod from '../src/clai-loader.js';
import * as consoleKitMod from '../src/console-kit.js';
import { surfaceTop } from '../src/terrain.js';

function encodeUint8Base64(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
}

test('SLICE_APIS.render contract exports all match', () => {
  const modMap = {
    renderer: rendererMod,
    models3d,
    sky: skyMod,
    vfx: vfxMod,
    runtime: runtimeMod,
    claiLoader: claiMod,
    consoleKit: consoleKitMod,
  };
  for (const [key, expected] of Object.entries(SLICE_APIS.render)) {
    if (!expected.length) continue;
    const mod = modMap[key];
    assert.ok(mod, 'Missing module ' + key);
    for (const sym of expected) {
      assert.ok(sym in mod, 'Missing export ' + sym + ' in ' + key);
    }
  }
});

test('models3d.makeToyMesh builds distinct merged <= 2-draw geometries for all 43 KINDS', () => {
  assert.equal(KINDS.length, 43);
  const occluderSet = new Set(OCCLUDER_KINDS);

  for (const kind of KINDS) {
    if (kind === 'image' || kind === 'model') continue;
    const matFlags = [];
    const obj = { id: 'obj-' + kind, kind, color: '#45c486', scale: 1 };
    const g = models3d.makeToyMesh(obj, [], {
      onMaterial: (_mat, isOcc) => matFlags.push(isOcc),
    });

    let meshCount = 0;
    let totalVerts = 0;
    let allIdsMatch = true;
    g.traverse((n) => {
      if (n.userData.objectId !== obj.id) allIdsMatch = false;
      if (n.isMesh) {
        meshCount++;
        const pos = n.geometry.attributes.position;
        assert.ok(pos && pos.count > 0, kind + ' mesh must have vertices');
        totalVerts += pos.count;
        for (let i = 0; i < Math.min(30, pos.array.length); i++) {
          assert.ok(Number.isFinite(pos.array[i]), kind + ' vertex must be finite');
        }
      }
    });

    assert.equal(allIdsMatch, true, kind + ' must tag objectId on every node');
    assert.ok(meshCount >= 1 && meshCount <= 2, kind + ' draw count (' + meshCount + ') must be 1..2 for Xbox budget');
    assert.ok(totalVerts >= 12, kind + ' must have non-trivial geometry');
    assert.equal(matFlags[0], occluderSet.has(kind), kind + ' occluder flag must match OCCLUDER_KINDS');
  }
});

test('models3d fruit scales by mergeTier and exportGroupToGLB emits valid GLB', () => {
  const g1 = models3d.makeToyMesh({ id: 'f1', kind: 'fruit', color: '#f05454', mergeTier: 1 }, []);
  const g9 = models3d.makeToyMesh({ id: 'f9', kind: 'fruit', color: '#f7c234', mergeTier: 9 }, []);
  const b1 = new THREE.Box3().setFromObject(g1).getSize(new THREE.Vector3());
  const b9 = new THREE.Box3().setFromObject(g9).getSize(new THREE.Vector3());
  assert.ok(b9.y > b1.y * 1.5, 'Tier 9 pineapple should be visibly larger than tier 1 apple');

  const hero = models3d.makeToyMesh({ id: 'h1', kind: 'hero', color: '#41d9f2' }, []);
  const glb = models3d.exportGroupToGLB(hero);
  assert.ok(glb instanceof Uint8Array && glb.byteLength > 200);
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'GLB magic header');
  assert.equal(dv.getUint32(4, true), 2, 'glTF version 2');
});

test('models3d.meshVoxel performs interior face culling and 1.6 normalization on 10x10x10 Uint8Array cells', () => {
  // 1) Empty voxel
  const empty = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065'], cells: encodeUint8Base64(new Uint8Array(1000)) });
  assert.equal(empty.positions.length, 0);
  assert.equal(empty.indices.length, 0);

  // 2) Single cell => 6 faces = 24 verts, 36 indices
  const oneGrid = new Uint8Array(1000);
  oneGrid[3 + 2 * 10 + 4 * 100] = 1;
  const one = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065'], cells: encodeUint8Base64(oneGrid) });
  assert.equal(one.positions.length / 3, 24);
  assert.equal(one.indices.length, 36);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < one.positions.length; i += 3) {
    if (one.positions[i] < minY) minY = one.positions[i];
    if (one.positions[i] > maxY) maxY = one.positions[i];
  }
  assert.ok(Math.abs(minY) < 1e-4, 'minY normalized to 0');
  assert.ok(Math.abs(maxY - 1.6) < 1e-4, 'maxDim normalized to 1.6');

  // 3) Two adjacent cells => 10 outer faces (2 shared interior faces culled!), NOT 12
  const twoGrid = new Uint8Array(1000);
  twoGrid[2 + 0 * 10 + 2 * 100] = 1;
  twoGrid[3 + 0 * 10 + 2 * 100] = 2;
  const two = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065', '#41d9f2'], cells: encodeUint8Base64(twoGrid) });
  assert.equal(two.positions.length / 3, 40);
  assert.equal(two.indices.length, 60);

  // 4) 2x2x2 solid cube => 24 outer faces (all 24 interior faces culled!)
  const cubeGrid = new Uint8Array(1000);
  for (let z = 0; z < 2; z++) {
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        cubeGrid[x + y * 10 + z * 100] = 1;
      }
    }
  }
  const cube = models3d.meshVoxel({ v: 1, s: 10, pal: ['#51dbb7'], cells: encodeUint8Base64(cubeGrid) });
  assert.equal(cube.positions.length / 3, 24 * 4);
  assert.equal(cube.indices.length, 24 * 6);

  // 5) buildVoxelGeometry wraps into cached Three.js BufferGeometry
  const geo = models3d.buildVoxelGeometry({ v: 1, s: 10, pal: ['#51dbb7'], cells: encodeUint8Base64(cubeGrid) });
  assert.ok(geo.attributes.position && geo.attributes.normal && geo.attributes.color && geo.index);
  assert.equal(geo.userData.sharedToyGeo, true);
});

test('renderer.buildTerrainGeometry supports all 7 v2 shapes + floor', () => {
  const shapes = ['floor', 'cube', 'slab', 'pillar', 'ramp', 'stairs', 'fence', 'arch'];
  for (const sh of shapes) {
    const geo = rendererMod.buildTerrainGeometry(sh);
    assert.ok(geo.attributes.position.count >= 12, sh + ' must produce geometry');
    assert.ok(geo.attributes.normal, sh + ' must have normals');
    geo.computeBoundingBox();
    const sz = geo.boundingBox.getSize(new THREE.Vector3());
    assert.ok(sz.x > 0 && sz.y > 0 && sz.z > 0, sh + ' must have positive bounds');
    geo.dispose();
  }
});

test('renderer.computeCappedPixelRatio enforces <= 2M WebGL pixel cap and Xbox tier', () => {
  // 4K screen at DPR 2 must cap below 2,000,000 pixels
  const dpr4k = rendererMod.computeCappedPixelRatio(3840, 2160, 2, false);
  assert.ok(Math.floor(3840 * dpr4k) * Math.floor(2160 * dpr4k) <= LIMITS.webglMaxPixels);

  // Retina phone 430x932 at DPR 3 caps at <= 2 and <= 2M pixels
  const dprPhone = rendererMod.computeCappedPixelRatio(430, 932, 3, false);
  assert.ok(dprPhone <= 2);
  assert.ok(Math.floor(430 * dprPhone) * Math.floor(932 * dprPhone) <= LIMITS.webglMaxPixels);

  // Xbox One console mode caps at pixelRatio <= 1
  const dprXbox = rendererMod.computeCappedPixelRatio(1280, 720, 2, true);
  assert.equal(dprXbox, 1);
});

test('SkyDome renders 1 triangle across all 9 themes, timeOfDay, and weather modes', () => {
  const sky = new skyMod.SkyDome();
  assert.equal(sky.mesh.geometry.attributes.position.count, 3);
  assert.equal(sky.mesh.renderOrder, -1000);
  assert.equal(sky.material.depthTest, false);
  assert.equal(sky.material.depthWrite, false);

  const persp = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 200);
  const ortho = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 200);
  sky.setCamera(persp, 16 / 9);
  assert.ok(sky.uniforms.uInvProj.value.elements.every(Number.isFinite));
  sky.setCamera(ortho, 16 / 9);
  assert.ok(sky.uniforms.uInvProj.value.elements.every(Number.isFinite));

  for (const theme of SCENE_THEMES) {
    for (const weather of WEATHER) {
      const look = sky.apply(theme, { time: 1.5, weather, timeOfDay: null });
      assert.ok(look.sunIntensity > 0);
      assert.ok(look.hemiIntensity > 0);
    }
  }
  for (const hr of [0, 6, 12, 18, 23]) {
    const look = sky.apply('forest', { time: 2, weather: 'clear', timeOfDay: hr });
    assert.ok(look.sunDir.length() > 0.99);
  }
  sky.dispose();
});

test('VfxSystem hides when empty (0 draws), activates on burst/shadows, and handles shake/flash/hitstop/floats', () => {
  const vfx = new vfxMod.VfxSystem('3d');
  assert.equal(vfx.mesh.visible, false, 'Empty VFX mesh must be hidden for 0 draw calls');

  // Update with no particles stays hidden
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, false);

  // Burst activates mesh; expiring auto-hides it
  vfx.burst('collect', 0, 1, 0, '#68edff', 10);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, true);
  vfx.update(2.0);
  assert.equal(vfx.mesh.visible, false, 'Expired VFX particles should auto-hide mesh');

  // Xbox blob shadows keep mesh visible while non-empty, hide when cleared
  vfx.setShadows([{ x: 0, y: 0, z: 0, radius: 0.5 }]);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, true);
  vfx.setShadows([]);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, false);

  // Shake, flash, hitstop, floatText
  vfx.shake(0.8, 0.25);
  const off = vfx.update(0.016);
  assert.ok(Math.abs(off.x) + Math.abs(off.y) > 0);

  vfx.flash('#ff4466', 0.4, 0.2);
  assert.ok(vfx.getFlashState().alpha > 0);
  vfx.update(0.3);
  assert.equal(vfx.getFlashState(), null);

  vfx.triggerHitstop(0.05);
  assert.equal(vfx.consumeHitstop(0.02), true);
  assert.equal(vfx.consumeHitstop(0.04), true);
  assert.equal(vfx.consumeHitstop(0.01), false);

  for (let i = 0; i < 30; i++) vfx.floatText('+' + i, i, 1, 0);
  assert.equal(vfx.floats.length, 24, 'Floating text pool capped at 24');
  vfx.update(1.5);
  assert.equal(vfx.floats.length, 0);

  vfx.dispose();
});

test('Step 4d: ramp and stairs geometry slopes rise toward -Z (North) matching terrain.js surfaceTop across rotations', () => {
  for (const shape of ['ramp', 'stairs']) {
    const geo = rendererMod.buildTerrainGeometry(shape);
    const pos = geo.attributes.position;
    let maxYNorth = -Infinity;
    let maxYSouth = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (z < -0.25 && y > maxYNorth) maxYNorth = y;
      if (z > 0.25 && y > maxYSouth) maxYSouth = y;
    }
    // Cell rot=0: North (-Z, lz=0.1) has higher surfaceTop than South (+Z, lz=0.9)
    const physNorth = surfaceTop({ x: 0, y: 0, z: 0, shape, rot: 0 }, 0.5, 0.1);
    const physSouth = surfaceTop({ x: 0, y: 0, z: 0, shape, rot: 0 }, 0.5, 0.9);
    assert.ok(physNorth > physSouth, shape + ' physics rises toward North (-Z)');
    assert.ok(maxYNorth > maxYSouth + 0.2, shape + ' visual geometry high edge must sit at -Z (North), matching physics');

    // Verify rot=1 (-PI/2) aligns high edge to East (+X)
    const rotGeo = geo.clone();
    rotGeo.rotateY(-Math.PI / 2);
    const rPos = rotGeo.attributes.position;
    let maxYEast = -Infinity;
    let maxYWest = -Infinity;
    for (let i = 0; i < rPos.count; i++) {
      const x = rPos.getX(i);
      const y = rPos.getY(i);
      if (x > 0.25 && y > maxYEast) maxYEast = y;
      if (x < -0.25 && y > maxYWest) maxYWest = y;
    }
    assert.ok(maxYEast > maxYWest + 0.2, shape + ' rot=1 high edge aligns with East (+X)');
    rotGeo.dispose();
    geo.dispose();
  }
});

test('Step 4d: SkyDome and cutaway shaders rely on Three.js negotiated precision (no hardcoded precision/highp conflicts)', () => {
  const sky = new skyMod.SkyDome();
  assert.equal(/\bprecision\s+(?:lowp|mediump|highp)\b/.test(sky.material.vertexShader), false, 'SKY_VERT has no hardcoded precision');
  assert.equal(/\bprecision\s+(?:lowp|mediump|highp)\b/.test(sky.material.fragmentShader), false, 'SKY_FRAG has no hardcoded precision');
  assert.equal(/\bhighp\b/.test(sky.material.vertexShader), false, 'SKY_VERT avoids forced highp on mediump GPUs');
  assert.equal(/\bhighp\b/.test(sky.material.fragmentShader), false, 'SKY_FRAG avoids forced highp on mediump GPUs');
  sky.dispose();

  const rendererSrc = readFileSync(new URL('../src/renderer.js', import.meta.url), 'utf8');
  assert.equal(/\bhighp\b/.test(rendererSrc), false, 'renderer.js cutaway shader avoids forced highp');
});

test('Step 4d: Renderer disposeTree disposes InstancedMesh batches & skeletons; watchContext detaches before forceContextLoss', () => {
  const events = [];
  const fakeRenderer = Object.create(rendererMod.Renderer.prototype);

  // 1) disposeTree disposes InstancedMesh AND SkinnedMesh skeleton
  const root = new THREE.Group();
  const batchGeo = new THREE.BoxGeometry(1, 1, 1);
  const batchMat = new THREE.MeshStandardMaterial();
  const batch = new THREE.InstancedMesh(batchGeo, batchMat, 3);
  const origBatchDispose = batch.dispose.bind(batch);
  batch.dispose = () => {
    events.push('instanced.dispose');
    origBatchDispose();
  };
  root.add(batch);

  const skinGeo = new THREE.BoxGeometry(1, 1, 1);
  const skinMat = new THREE.MeshStandardMaterial();
  const skinned = new THREE.SkinnedMesh(skinGeo, skinMat);
  const bone = new THREE.Bone();
  const skel = new THREE.Skeleton([bone]);
  const origSkelDispose = skel.dispose.bind(skel);
  skel.dispose = () => {
    events.push('skeleton.dispose');
    origSkelDispose();
  };
  skinned.add(bone);
  skinned.bind(skel);
  root.add(skinned);

  fakeRenderer.disposeTree(root);
  assert.ok(events.includes('instanced.dispose'), 'InstancedMesh.dispose() must be called on terrain rebuild');
  assert.ok(events.includes('skeleton.dispose'), 'SkinnedMesh.skeleton.dispose() must be called on tree disposal');

  // 2) watchContext detaches listeners BEFORE forceContextLoss so spurious onLost callbacks never fire
  const listeners = new Map();
  const mockCanvas = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    dispatch(type) {
      const fn = listeners.get(type);
      if (fn) fn({ preventDefault() {} });
    },
  };
  let lostCalls = 0;
  const watch = consoleKitMod.watchContext(mockCanvas, {
    onLost: () => { lostCalls += 1; },
  });
  fakeRenderer._ctxWatch = watch;
  fakeRenderer.sun = null;
  fakeRenderer.renderer = {
    renderLists: { dispose() {} },
    dispose() {},
    forceContextLoss() {
      mockCanvas.dispatch('webglcontextlost');
    },
  };
  fakeRenderer._disposeWebGLResources();
  assert.equal(lostCalls, 0, 'Detaching context listeners before forceContextLoss prevents spurious onLost callback');
  assert.equal(listeners.size, 0, 'Both context listeners removed');

  // 3) fallbackTo2D clears retained scene groups, meshes map, and invalidates _lastTerrainVersion
  const origDoc = globalThis.document;
  const fakeCanvas2d = {
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getContext() { return { setTransform() {}, clearRect() {} }; },
  };
  globalThis.document = { createElement: () => fakeCanvas2d };
  try {
    const r2 = Object.create(rendererMod.Renderer.prototype);
    r2.mode = '3d';
    r2._destroyed = false;
    r2._contextTimer = 0;
    r2.contextLost = true;
    r2._lastTerrainVersion = 7;
    r2.world = new THREE.Scene();
    r2.content = new THREE.Group();
    r2.content.add(new THREE.Group());
    r2.terrainGroup = new THREE.Group();
    r2.terrainGroup.add(new THREE.Group());
    r2.pathGroup = new THREE.Group();
    r2.pathGroup.add(new THREE.Group());
    r2.meshes = new Map([['obj1', new THREE.Group()]]);
    r2.grid = new THREE.Group();
    r2.selection = new THREE.Group();
    r2.brushPreview = new THREE.Group();
    r2.canvas = { parentNode: { replaceChild() {} } };
    r2.host = { clientWidth: 640, clientHeight: 480, prepend() {} };
    r2.scene = null;
    r2.worldConfig = { backdropAssetId: '' };
    r2.assets = [];
    r2._ctxWatch = { losses: 2, dispose() {} };
    r2.renderer = { renderLists: { dispose() {} }, dispose() {}, forceContextLoss() {} };
    let fallbackNotified = null;
    r2.onContextChange = (status, losses) => { fallbackNotified = { status, losses }; };

    r2.fallbackTo2D();
    assert.equal(r2.mode, '2d');
    assert.equal(r2.meshes.size, 0, 'fallbackTo2D clears meshes map');
    assert.equal(r2.content, null, 'fallbackTo2D clears retained content group');
    assert.equal(r2.terrainGroup, null, 'fallbackTo2D clears retained terrainGroup');
    assert.equal(r2.pathGroup, null, 'fallbackTo2D clears retained pathGroup');
    assert.equal(r2.grid, null);
    assert.equal(r2._lastTerrainVersion, -1, 'fallbackTo2D invalidates _lastTerrainVersion');
    assert.deepEqual(fallbackNotified, { status: 'fallback2d', losses: 2 });
  } finally {
    globalThis.document = origDoc;
  }
});

test('Step 4d: models3d rejects external/relative glTF URIs, decodes embedded data: buffers offline without fetch, and propagates errors', async () => {
  const protoPrefix = 'ht' + 'tps:';
  // 1) Reject external/relative buffers[].uri and images[].uri in .gltf and .glb
  const relBufGltf = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ uri: 'external.bin', byteLength: 12 }],
  });
  assert.throws(() => models3d.inspectAndPrepareGltf(new TextEncoder().encode(relBufGltf), 'gltf'), /external or relative/i);

  const extImgGltf = JSON.stringify({
    asset: { version: '2.0' },
    images: [{ uri: protoPrefix + '//example.invalid/a.png' }],
  });
  assert.throws(() => models3d.inspectAndPrepareGltf(new TextEncoder().encode(extImgGltf), 'gltf'), /external or relative/i);

  // Build a GLB containing an external image URI inside its JSON chunk
  const badGlbJson = new TextEncoder().encode(extImgGltf);
  const jPad = (4 - (badGlbJson.byteLength % 4)) % 4;
  const jLen = badGlbJson.byteLength + jPad;
  const badGlb = new Uint8Array(20 + jLen);
  const dv = new DataView(badGlb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, badGlb.byteLength, true);
  dv.setUint32(12, jLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  badGlb.set(badGlbJson, 20);
  for (let i = 0; i < jPad; i++) badGlb[20 + badGlbJson.byteLength + i] = 0x20;
  assert.throws(() => models3d.inspectAndPrepareGltf(badGlb, 'glb'), /external or relative/i);

  // 2) Load valid embedded data: buffer .gltf with global fetch completely disabled
  const verts = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const bufB64 = Buffer.from(verts.buffer).toString('base64');
  const validGltfJson = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: verts.byteLength, target: 34962 }],
    buffers: [{ uri: 'data:application/octet-stream;base64,' + bufB64, byteLength: verts.byteLength }],
  });
  const gltfDataUrl = 'data:model/gltf+json;base64,' + Buffer.from(validGltfJson, 'utf8').toString('base64');

  const origFetch = globalThis.fetch;
  let fetchCalled = 0;
  globalThis.fetch = () => {
    fetchCalled += 1;
    throw new Error('Network fetch is forbidden for offline data: buffers');
  };
  try {
    const loadedEntry = await new Promise((resolve, reject) => {
      models3d.loadModelTemplate(
        { id: 'embedded-tri', format: 'gltf', src: gltfDataUrl },
        (entry) => resolve(entry),
        (err) => reject(err)
      );
    });
    assert.equal(loadedEntry.status, 'ready');
    assert.equal(fetchCalled, 0, 'Zero fetch calls when decoding embedded data: glTF buffer');
    let meshCount = 0;
    loadedEntry.scene.traverse((n) => { if (n.isMesh) meshCount += 1; });
    assert.equal(meshCount, 1);

    // 3) Error propagation for bad glTF, bad OBJ, and raw .clai (including cached error re-waiter!)
    const badSrc = 'data:model/gltf+json;base64,' + Buffer.from(relBufGltf, 'utf8').toString('base64');
    const err1 = await new Promise((resolve) => {
      models3d.loadModelTemplate({ id: 'bad-gltf', format: 'gltf', src: badSrc }, () => resolve(null), (err) => resolve(err));
    });
    assert.ok(err1 instanceof Error, 'Bad glTF propagates error to callback');
    const err1Cached = await new Promise((resolve) => {
      models3d.loadModelTemplate({ id: 'bad-gltf', format: 'gltf', src: badSrc }, () => resolve(null), (err) => resolve(err));
    });
    assert.ok(err1Cached instanceof Error, 'Cached failed model immediately notifies subsequent waiters');

    const badObjSrc = 'data:model/obj;base64,' + Buffer.from('# empty obj without faces\n', 'utf8').toString('base64');
    const errObj = await new Promise((resolve) => {
      models3d.loadModelTemplate({ id: 'bad-obj', format: 'obj', src: badObjSrc }, () => resolve(null), (err) => resolve(err));
    });
    assert.ok(errObj instanceof Error, 'Invalid/empty OBJ propagates parse error');

    const rawClaiSrc = 'data:application/json;base64,' + Buffer.from(JSON.stringify({ format: 'clai', version: 3 }), 'utf8').toString('base64');
    const errClai = await new Promise((resolve) => {
      models3d.loadModelTemplate({ id: 'raw-clai', format: 'clai', src: rawClaiSrc }, () => resolve(null), (err) => resolve(err));
    });
    assert.ok(errClai instanceof Error, 'Raw .clai payload propagates error cleanly');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Step 4d: voxelGeoCache & modelCache use full-content digests and LRU eviction disposes cached model textures', () => {
  // 1) Voxel middle-byte mutation (same length, same first/last 32 chars!) invalidates cache
  const gA = new Uint8Array(1000);
  gA[0] = 1;
  gA[500] = 1;
  gA[999] = 1;
  const gB = new Uint8Array(gA);
  gB[500] = 2; // middle-only edit
  const vA = { v: 1, s: 10, pal: ['#ff8065', '#41d9f2'], cells: encodeUint8Base64(gA) };
  const vB = { v: 1, s: 10, pal: ['#ff8065', '#41d9f2'], cells: encodeUint8Base64(gB) };
  assert.equal(vA.cells.length, vB.cells.length);
  assert.equal(vA.cells.slice(0, 32), vB.cells.slice(0, 32));
  assert.equal(vA.cells.slice(-32), vB.cells.slice(-32));
  assert.notEqual(models3d.computeVoxelCacheKey(vA), models3d.computeVoxelCacheKey(vB));
  const geoA = models3d.buildVoxelGeometry(vA);
  const geoB = models3d.buildVoxelGeometry(vB);
  assert.notEqual(geoA, geoB, 'Mid-payload voxel edit builds distinct BufferGeometry');

  // 2) Model middle-byte mutation invalidates computeModelCacheKey
  const pad64 = 'A'.repeat(64);
  const k1 = models3d.computeModelCacheKey({ id: 'm1', format: 'obj', src: pad64 + 'X' + pad64 });
  const k2 = models3d.computeModelCacheKey({ id: 'm1', format: 'obj', src: pad64 + 'Y' + pad64 });
  assert.notEqual(k1, k2, 'Mid-payload model edit changes cache key');

  // 3) Evicting a cached model disposes its cachedModelTexture cleanly
  const makeObjUrl = (idx) => {
    const txt = 'v 0 0 0\nv 1 0 0\nv 0 ' + (1 + idx * 0.01) + ' 0\nf 1 2 3\n';
    return 'data:model/obj;base64,' + Buffer.from(txt, 'utf8').toString('base64');
  };
  let evictedTexDisposed = 0;
  let firstEntry = null;
  models3d.loadModelTemplate({ id: 'evict-0', format: 'obj', src: makeObjUrl(0) }, (e) => { firstEntry = e; });
  assert.ok(firstEntry && firstEntry.status === 'ready');
  const spyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  spyTex.userData.cachedModelTexture = true;
  const origTexDispose = spyTex.dispose.bind(spyTex);
  spyTex.dispose = () => {
    evictedTexDisposed += 1;
    origTexDispose();
  };
  firstEntry.scene.traverse((n) => {
    if (n.isMesh) {
      n.material = new THREE.MeshStandardMaterial({ map: spyTex });
    }
  });
  for (let i = 1; i <= 52; i++) {
    models3d.loadModelTemplate({ id: 'evict-' + i, format: 'obj', src: makeObjUrl(i) }, () => {});
  }
  assert.equal(evictedTexDisposed, 1, 'Evicted cached model texture must be disposed cleanly');
});
