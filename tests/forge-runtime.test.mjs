import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { FORGE_LIMITS } from '../src/contracts.js';
import {
  registerCreatureEngine,
  attachCreatureToGroup,
  resolveCreatureAnim,
  drawCreature2d,
  normalizeBoneList,
  computeCreatureGeoKey,
} from '../src/creature-runtime.js';
import { buildRigPreset, evaluateRigPose } from '../src/forge/rig-engine.js';
import { createMemoryManager } from '../src/memory-manager.js';
import { makeToyMesh } from '../src/models3d.js';
import { Renderer } from '../src/renderer.js';

function createMockMemoryManager() {
  const entries = new Map();
  let usedBytes = 0;
  let disposeCount = 0;
  return {
    acquire(key, bytes, factory, disposer) {
      let e = entries.get(key);
      if (!e) {
        const val = factory();
        e = { value: val, bytes: bytes, refs: 0, disposer: disposer };
        entries.set(key, e);
        usedBytes += bytes;
      }
      e.refs += 1;
      return e.value;
    },
    release(key) {
      const e = entries.get(key);
      if (!e) return;
      e.refs -= 1;
      if (e.refs <= 0) {
        entries.delete(key);
        usedBytes = Math.max(0, usedBytes - e.bytes);
        if (typeof e.disposer === 'function') {
          e.disposer(e.value);
          disposeCount += 1;
        }
      }
    },
    getStats() {
      return { usedBytes: usedBytes, entries: entries.size, disposeCount: disposeCount };
    },
  };
}

function resetEngine() {
  registerCreatureEngine({
    memoryManager: null,
    decodeClayVolume: null,
    createClayVolume: null,
    applyClayStroke: null,
    buildClayMeshData: null,
    buildRigPreset: null,
    computeSkinWeights: null,
    evaluateRigPose: null,
    decodeClip: null,
  });
}

test('attachCreatureToGroup clamps skeleton strictly to <= 12 bones and produces 1-draw SkinnedMesh', () => {
  resetEngine();
  const rawBones = [];
  for (let i = 0; i < 20; i++) {
    rawBones.push({ id: 'b' + i, name: 'bone_' + i, parent: i === 0 ? -1 : i - 1, pos: [0, i * 0.08, 0] });
  }
  const asset = {
    id: 'cr-clamp',
    kind: 'creature',
    creature: {
      clay: { preset: 'chibi', color: '#ff94b8' },
      rig: { preset: 'custom', bones: rawBones },
      flipnote: {
        src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
        frames: 8,
        fps: 8,
        size: 64,
        expressions: { neutral: [0, 1], happy: [2, 3], blink: [4, 4], talk: [5, 6], ouch: [7, 7] },
      },
    },
  };

  const g = new THREE.Group();
  const obj = { id: 'obj-cr-1', kind: 'creature', color: '#ff94b8', assetId: 'cr-clamp' };
  const ctrl = attachCreatureToGroup(g, obj, asset);

  assert.ok(ctrl.mesh instanceof THREE.SkinnedMesh, 'Must produce a THREE.SkinnedMesh');
  assert.equal(ctrl.skeleton.bones.length, FORGE_LIMITS.maxBones, 'Bones clamped to FORGE_LIMITS.maxBones (12)');
  assert.ok(ctrl.skeleton.bones.length <= 12);

  // Verify 1 draw call (exactly 1 Mesh inside group) and objectId tagging on all children
  let meshCount = 0;
  let allTagged = true;
  g.traverse((n) => {
    if (n.userData.objectId !== obj.id) allTagged = false;
    if (n.isMesh) meshCount += 1;
  });
  assert.equal(meshCount, 1, 'Creature must be rendered in 1 draw call');
  assert.equal(allTagged, true, 'All nodes tagged with objectId');

  // Verify skinIndex bounds and skinWeight normalization (~1.0 per vertex)
  const si = ctrl.mesh.geometry.attributes.skinIndex;
  const sw = ctrl.mesh.geometry.attributes.skinWeight;
  assert.ok(si && sw && si.count > 0);
  for (let v = 0; v < Math.min(80, si.count); v++) {
    let wSum = 0;
    for (let k = 0; k < 4; k++) {
      const idx = si.array[v * 4 + k];
      const w = sw.array[v * 4 + k];
      assert.ok(idx >= 0 && idx < FORGE_LIMITS.maxBones, 'skinIndex within bone bounds');
      assert.ok(Number.isFinite(w) && w >= 0, 'skinWeight finite non-negative');
      wSum += w;
    }
    assert.ok(Math.abs(wSum - 1) < 1e-3, 'skinWeight sums to 1.0');
  }

  // Verify material caches & shared flags
  assert.equal(ctrl.mesh.geometry.userData.sharedToyGeo, true);
  assert.equal(ctrl.mesh.material.userData.uFlipMap.value.userData.cachedModelTexture, true);

  ctrl.dispose();
});

test('resolveCreatureAnim computes Flipnote UV offsetX/scaleX and expression stepping deterministically', () => {
  const exprs = {
    neutral: [0, 1],
    happy: [2, 3],
    blink: [4, 4],
    talk: [5, 6],
    ouch: [7, 7],
  };
  const meta = { frames: 8, fps: 8 };

  const a0 = resolveCreatureAnim({ animState: 'idle' }, exprs, 0.0, meta);
  assert.equal(a0.slot, 'idle');
  assert.equal(a0.expression, 'neutral');
  assert.equal(a0.frame, 0);
  assert.equal(a0.scaleX, 0.125);
  assert.equal(a0.offsetX, 0);

  const a1 = resolveCreatureAnim({ animState: 'idle' }, exprs, 0.13, meta);
  assert.equal(a1.frame, 1);
  assert.equal(a1.offsetX, 0.125);

  // Periodic blink during neutral idle
  const blink = resolveCreatureAnim({ animState: 'idle' }, exprs, 3.5, meta);
  assert.equal(blink.expression, 'blink');
  assert.equal(blink.frame, 4);
  assert.equal(blink.offsetX, 0.5);

  // Jump -> jump clip + happy expression
  const jmp = resolveCreatureAnim({ animState: 'jump' }, exprs, 0.0, meta);
  assert.equal(jmp.slot, 'jump');
  assert.equal(jmp.expression, 'happy');
  assert.equal(jmp.frame, 2);
  assert.equal(jmp.offsetX, 0.25);

  // Talk -> emote clip + talk expression
  const tlk = resolveCreatureAnim({ animState: 'talk' }, exprs, 0.14, meta);
  assert.equal(tlk.slot, 'emote');
  assert.equal(tlk.expression, 'talk');
  assert.equal(tlk.frame, 6);
  assert.equal(tlk.offsetX, 0.75);

  // Hurt / hitFlash -> ouch expression
  const ouch = resolveCreatureAnim({ animState: 'run', hitFlash: 0.5 }, exprs, 0.2, meta);
  assert.equal(ouch.slot, 'walk');
  assert.equal(ouch.expression, 'ouch');
  assert.equal(ouch.frame, 7);
  assert.equal(ouch.offsetX, 0.875);

  // Velocity triggers walk even when animState is idle
  const velWalk = resolveCreatureAnim({ animState: 'idle', vx: 2.2, vz: 0 }, exprs, 0.1, meta);
  assert.equal(velWalk.slot, 'walk');
});

test('controller.update steps Flipnote uFlipRect and blends bone rotations cleanly', () => {
  resetEngine();
  const asset = {
    id: 'cr-anim',
    kind: 'creature',
    creature: {
      clay: { preset: 'blob', color: '#7ce8ff' },
      rig: { preset: 'biped' },
      flipnote: {
        src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
        frames: 4,
        fps: 8,
        size: 64,
        expressions: { neutral: [0, 0], happy: [1, 1], talk: [2, 2], ouch: [3, 3] },
      },
    },
  };
  const g = makeToyMesh({ id: 'obj-anim', kind: 'creature', color: '#7ce8ff', assetId: 'cr-anim' }, [asset]);
  const ctrl = g.userData.creatureCtrl;
  assert.ok(ctrl, 'makeToyMesh attaches creatureCtrl for kind=creature');

  ctrl.update(0.05, 0.2, { id: 'obj-anim', animState: 'jump' });
  assert.equal(ctrl.uFlipRect.value.x, 0.25);
  assert.equal(ctrl.uFlipRect.value.y, 0.25);

  ctrl.update(0.05, 0.4, { id: 'obj-anim', animState: 'hurt' });
  assert.equal(ctrl.uFlipRect.value.x, 0.75);

  for (let i = 0; i < ctrl.bones.length; i++) {
    assert.ok(Number.isFinite(ctrl.bones[i].rotation.x));
    assert.ok(Number.isFinite(ctrl.bones[i].rotation.y));
    assert.ok(Number.isFinite(ctrl.bones[i].rotation.z));
  }
  ctrl.dispose();
});

test('dispose() releases memoryManager leases back to 0 usedBytes with refcounted sharing', () => {
  const mm = createMockMemoryManager();
  registerCreatureEngine({ memoryManager: mm });

  const asset = {
    id: 'cr-shared',
    kind: 'creature',
    creature: {
      clay: { preset: 'pet', color: '#ffd166' },
      rig: { preset: 'quadruped' },
      flipnote: {
        src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
        frames: 4,
        fps: 8,
        size: 64,
      },
    },
  };

  const g1 = new THREE.Group();
  const g2 = new THREE.Group();
  const c1 = attachCreatureToGroup(g1, { id: 'c1', kind: 'creature', color: '#ffd166' }, asset);
  const bytesAfter1 = mm.getStats().usedBytes;
  assert.ok(bytesAfter1 > 0, 'Acquiring creature allocates geometry + texture leases');
  assert.equal(mm.getStats().entries, 2, '1 geo lease + 1 flipnote texture lease');

  const c2 = attachCreatureToGroup(g2, { id: 'c2', kind: 'creature', color: '#ffd166' }, asset);
  assert.equal(mm.getStats().usedBytes, bytesAfter1, 'Second instance shares cached leases without doubling RAM');

  // Releasing first instance keeps shared leases alive
  c1.dispose();
  assert.equal(mm.getStats().usedBytes, bytesAfter1);
  // Double-dispose is safe and does not double-decrement
  c1.dispose();
  assert.equal(mm.getStats().usedBytes, bytesAfter1);

  // Releasing second instance drops refcounts to 0 and returns usedBytes to 0
  c2.dispose();
  assert.equal(mm.getStats().usedBytes, 0, 'All memoryManager leases released back to 0 usedBytes');
  assert.equal(mm.getStats().entries, 0);
  assert.equal(mm.getStats().disposeCount, 2);

  resetEngine();
});

test('registerCreatureEngine delegates clay, rig, skin, and pose hooks cleanly', () => {
  const calls = { decode: 0, mesh: 0, skin: 0, pose: 0 };
  registerCreatureEngine({
    decodeClayVolume(str) {
      calls.decode += 1;
      return { tag: str };
    },
    buildClayMeshData() {
      calls.mesh += 1;
      return {
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        colors: new Float32Array([1, 0.5, 0.5, 1, 0.5, 0.5, 1, 0.5, 0.5]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
        uvMask: new Float32Array([1, 1, 1]),
        indices: new Uint16Array([0, 1, 2]),
      };
    },
    computeSkinWeights(pos) {
      calls.skin += 1;
      const vc = pos.length / 3;
      const si = new Uint16Array(vc * 4);
      const sw = new Float32Array(vc * 4);
      for (let i = 0; i < vc; i++) sw[i * 4] = 1;
      return { skinIndex: si, skinWeight: sw };
    },
    evaluateRigPose(bones) {
      calls.pose += 1;
      return bones.map((b, i) => ({
        id: b.id,
        rot: [0.3, -0.2, 0.1],
        posOffset: i === 0 ? [0, 0.08, 0] : [0, 0, 0],
      }));
    },
  });

  const g = new THREE.Group();
  const ctrl = attachCreatureToGroup(
    g,
    { id: 'c-di', kind: 'creature', color: '#ff8080' },
    { id: 'a-di', kind: 'creature', creature: { clay: 'encoded-stub', rig: { preset: 'blob' } } }
  );
  assert.equal(calls.decode, 1);
  assert.equal(calls.mesh, 1);
  assert.equal(calls.skin, 1);
  assert.ok(calls.pose >= 1);
  ctrl.update(0.05, 0.1, { id: 'c-di', animState: 'walk' });
  assert.ok(ctrl.bones[0].rotation.x > 0.05, 'Blends rig-engine pose.rot[0]');
  assert.ok(ctrl.bones[0].rotation.y < -0.02, 'Blends rig-engine pose.rot[1]');
  assert.ok(ctrl.bones[0].position.y > ctrl.bones[0].userData.restPos[1] + 0.01, 'Applies rig-engine pose.posOffset');
  ctrl.dispose();
  resetEngine();
});

test('drawCreature2d renders cleanly across expressions and clip slots on mock 2D context', () => {
  let depth = 0;
  let drawOps = 0;
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save() { depth += 1; },
    restore() { depth -= 1; },
    translate(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    scale(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    beginPath() {},
    arc(x, y, r) { assert.ok(Number.isFinite(x) && Number.isFinite(y) && r >= 0); },
    ellipse(x, y, rx, ry) { assert.ok(Number.isFinite(x) && Number.isFinite(y) && rx >= 0 && ry >= 0); },
    moveTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    lineTo(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); },
    fill() { drawOps += 1; },
    stroke() { drawOps += 1; },
    drawImage() { drawOps += 1; },
  };

  const states = ['idle', 'run', 'jump', 'talk', 'hurt', 'emote'];
  for (let i = 0; i < states.length; i++) {
    drawCreature2d(mockCtx, { id: 'cr2d', kind: 'creature', color: '#ff94b8', animState: states[i] }, null, i * 0.6, 120, 80, 48);
  }
  // Test periodic blink
  drawCreature2d(
    mockCtx,
    { id: 'cr2d', kind: 'creature', color: '#ff94b8', animState: 'idle' },
    { id: 'a2', kind: 'creature', creature: { flipnote: { frames: 4, expressions: { blink: [2, 2] } } } },
    3.5,
    120,
    80,
    48
  );
  assert.equal(depth, 0, 'Canvas save/restore stack must remain balanced');
  assert.ok(drawOps >= states.length * 3, 'Should issue 2D draw operations');
});

test('normalizeBoneList preserves role, tip, radius, mirrorOf, localPos and quadruped legs animate non-zero', () => {
  const quadBones = buildRigPreset('quadruped');
  quadBones[3].mirrorOf = quadBones[4].id;
  const norm = normalizeBoneList(quadBones, 'quadruped');
  assert.equal(norm.length, quadBones.length);

  for (let i = 0; i < quadBones.length; i++) {
    assert.equal(norm[i].role, quadBones[i].role, 'Preserves role on ' + quadBones[i].id);
    assert.deepEqual(norm[i].tip, quadBones[i].tip, 'Preserves tip on ' + quadBones[i].id);
    assert.equal(norm[i].radius, quadBones[i].radius, 'Preserves radius on ' + quadBones[i].id);
    assert.deepEqual(norm[i].localPos, quadBones[i].localPos, 'Preserves localPos on ' + quadBones[i].id);
  }
  assert.equal(norm[3].mirrorOf, quadBones[4].id, 'Preserves mirrorOf');

  registerCreatureEngine({
    buildRigPreset: buildRigPreset,
    evaluateRigPose: evaluateRigPose,
  });
  const g = new THREE.Group();
  const asset = {
    id: 'cr-quad-anim',
    kind: 'creature',
    creature: {
      clay: { preset: 'pet', color: '#ffae66' },
      rig: { preset: 'quadruped', bones: quadBones },
    },
  };
  const ctrl = attachCreatureToGroup(g, { id: 'q1', kind: 'creature', color: '#ffae66' }, asset);
  ctrl.update(0.05, 0.2, { id: 'q1', animState: 'run' });
  ctrl.update(0.05, 0.25, { id: 'q1', animState: 'run' });
  const legFL = ctrl.bones.find((b) => b.name === 'legFL');
  const legBL = ctrl.bones.find((b) => b.name === 'legBL');
  assert.ok(legFL && legBL, 'Quadruped skeleton has legFL and legBL');
  assert.ok(Math.abs(legFL.rotation.x) + Math.abs(legFL.rotation.z) > 0.01, 'Quadruped legFL animates non-zero');
  assert.ok(Math.abs(legBL.rotation.x) + Math.abs(legBL.rotation.z) > 0.01, 'Quadruped legBL animates non-zero');
  ctrl.dispose();
  resetEngine();
});

test('computeCreatureGeoKey invalidates on clay.data/strokes/projection/rig edits under same asset.id and leases real GPU bytes', () => {
  const mm = createMockMemoryManager();
  registerCreatureEngine({ memoryManager: mm });

  const makeAsset = (overrides) => ({
    id: 'same-asset-id',
    kind: 'creature',
    creature: Object.assign(
      {
        clay: {
          preset: 'chibi',
          color: '#ff94b8',
          data: 'AAAA_BBBB_CCCC_DDDD_EEEE_FFFF_1111_2222_3333',
          strokes: [{ tool: 'add', x: 0.1, y: 0.5, z: 0.2, radius: 0.25, color: '#ff94b8' }],
        },
        flipnote: { projection: 'face' },
        rig: { preset: 'biped', bones: buildRigPreset('biped') },
      },
      overrides || {}
    ),
  });

  const aBase = makeAsset();
  const kBase = computeCreatureGeoKey(aBase, { color: '#ff94b8' });

  // Same-length mid-string mutation in clay.data must change key
  const aDataEdit = makeAsset({
    clay: Object.assign({}, aBase.creature.clay, {
      data: 'AAAA_BBBB_CCCC_XXXX_EEEE_FFFF_1111_2222_3333',
    }),
  });
  assert.notEqual(computeCreatureGeoKey(aDataEdit, { color: '#ff94b8' }), kBase, 'clay.data mid mutation changes geoKey');

  // Adding a sculpt stroke must change key
  const aStrokeEdit = makeAsset({
    clay: Object.assign({}, aBase.creature.clay, {
      strokes: aBase.creature.clay.strokes.concat([{ tool: 'carve', x: -0.2, y: 0.7, z: 0.1, radius: 0.3 }]),
    }),
  });
  assert.notEqual(computeCreatureGeoKey(aStrokeEdit, { color: '#ff94b8' }), kBase, 'clay.strokes edit changes geoKey');

  // Changing Flipnote projection must change key
  const aProjEdit = makeAsset({ flipnote: { projection: 'wrap' } });
  assert.notEqual(computeCreatureGeoKey(aProjEdit, { color: '#ff94b8' }), kBase, 'flipnote.projection change changes geoKey');

  // Changing rig preset / bone pos must change key
  const movedBones = buildRigPreset('biped');
  movedBones[2].pos = [movedBones[2].pos[0], movedBones[2].pos[1] + 0.25, movedBones[2].pos[2]];
  const aBoneEdit = makeAsset({ rig: { preset: 'biped', bones: movedBones } });
  assert.notEqual(computeCreatureGeoKey(aBoneEdit, { color: '#ff94b8' }), kBase, 'bone position edit changes geoKey');

  // Verify real GPU attribute byte sum is leased into memoryManager (NOT hardcoded 12 KiB)
  const g1 = new THREE.Group();
  const c1 = attachCreatureToGroup(g1, { id: 'o1', kind: 'creature', color: '#ff94b8' }, aBase);
  const geo = c1.mesh.geometry;
  let expectedBytes = 0;
  for (const attrName of ['position', 'normal', 'color', 'uv', 'aFlipMask', 'skinIndex', 'skinWeight']) {
    const attr = geo.attributes[attrName];
    assert.ok(attr && attr.array, 'Geometry has attribute ' + attrName);
    expectedBytes += attr.array.byteLength;
  }
  if (geo.index && geo.index.array) expectedBytes += geo.index.array.byteLength;
  assert.equal(mm.getStats().usedBytes, expectedBytes, 'Leased bytes equal exact GPU geometry byteLength');

  // Saving edited clay under same asset.id builds fresh geometry instead of serving stale cached geo
  const g2 = new THREE.Group();
  const c2 = attachCreatureToGroup(g2, { id: 'o2', kind: 'creature', color: '#ff94b8' }, aDataEdit);
  assert.notEqual(c2.mesh.geometry, c1.mesh.geometry, 'Edited creature under same asset.id gets fresh geometry');
  assert.equal(mm.getStats().entries, 2);

  c1.dispose();
  c2.dispose();
  assert.equal(mm.getStats().usedBytes, 0);

  // Verify real MemoryManager preserves exact leased GPU bytes on cache hit (2nd shared creature)
  const realMm = createMemoryManager({ tier: 'low' });
  registerCreatureEngine({ memoryManager: realMm });
  const r1 = attachCreatureToGroup(new THREE.Group(), { id: 'r1', kind: 'creature', color: '#ff94b8' }, aBase);
  const bytesOnMiss = realMm.getStats().usedBytes;
  assert.equal(bytesOnMiss, expectedBytes);
  const r2 = attachCreatureToGroup(new THREE.Group(), { id: 'r2', kind: 'creature', color: '#ff94b8' }, aBase);
  assert.equal(realMm.getStats().usedBytes, bytesOnMiss, 'Real MemoryManager preserves exact GPU bytes on cache hit');
  r1.dispose();
  r2.dispose();
  realMm.evictToBudget(0);
  assert.equal(realMm.getStats().usedBytes, 0);
  realMm.destroy();
  resetEngine();
});

test('Renderer._disposeWebGLResources disposes sun shadow map, renderLists, renderer, and forces context loss', () => {
  const order = [];
  const fakeRendererInstance = Object.create(Renderer.prototype);
  fakeRendererInstance.sun = {
    shadow: {
      map: { dispose() { order.push('shadowMap'); } },
      mapPass: { dispose() { order.push('shadowMapPass'); } },
    },
  };
  fakeRendererInstance.renderer = {
    renderLists: { dispose() { order.push('renderLists'); } },
    dispose() { order.push('renderer.dispose'); },
    forceContextLoss() { order.push('forceContextLoss'); },
  };
  fakeRendererInstance._disposeWebGLResources();
  assert.deepEqual(order, ['shadowMap', 'shadowMapPass', 'renderLists', 'renderer.dispose', 'forceContextLoss']);
  assert.equal(fakeRendererInstance.renderer, null);
  assert.equal(fakeRendererInstance.sun.shadow.map, null);
});

test('creature-runtime.js obeys Chrome 61 / WebGL1 / RedNote & standalone isolation hygiene', () => {
  const src = readFileSync(new URL('../src/creature-runtime.js', import.meta.url), 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'No http(s):// literals');
  assert.equal(/\beval\s*\(/.test(src), false, 'No eval');
  assert.equal(/\bnew\s+Function\b/.test(src), false, 'No new Function');
  assert.equal(/\bfetch\s*\(/.test(src), false, 'No fetch');
  assert.equal(/\bOffscreenCanvas\b/.test(src), false, 'No OffscreenCanvas');
  assert.equal(/getUserMedia|mocap-engine|creature-forge/.test(src), false, 'Must stay slim without forge/mocap imports');
  assert.equal(/\.replaceAll\s*\(|\bqueueMicrotask\b|\bObject\.fromEntries\b|\bglobalThis\b|\bstructuredClone\b/.test(src), false, 'No ES2019+ APIs');
  assert.equal(/\?\.|\?\?/.test(src), false, 'No optional chaining or nullish coalescing');
});
