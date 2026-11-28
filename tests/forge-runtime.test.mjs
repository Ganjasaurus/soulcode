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
  computeCreatureTexKey,
  parseImageHeaderDimensions,
  shortestAngleDelta,
} from '../src/creature-runtime.js';
import { buildRigPreset, evaluateRigPose, encodeClip, decodeClip } from '../src/forge/rig-engine.js';
import { createMemoryManager } from '../src/memory-manager.js';
import { makeToyMesh, renderVoxel2dThumb, meshVoxel } from '../src/models3d.js';
import { createClayVolume, buildClayMeshData } from '../src/forge/clay-engine.js';
import { decodeVoxelCells } from '../src/voxel-studio.js';
import { mountFlipnoteCanvas } from '../src/forge/flipnote-canvas.js';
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
  // Frame 1 of 4 at fw=64 maps strictly between first & last texel centers: (1 + 0.5/64)/4 .. (2 - 0.5/64)/4
  assert.ok(Math.abs(ctrl.uFlipRect.value.x - (1 + 0.5 / 64) / 4) < 1e-7);
  assert.ok(Math.abs(ctrl.uFlipRect.value.y - (1 - 1 / 64) / 4) < 1e-7);
  assert.ok(ctrl.uFlipRect.value.x + ctrl.uFlipRect.value.y < 0.5, 'u=1 never bleeds into frame 2');

  ctrl.update(0.05, 0.4, { id: 'obj-anim', animState: 'hurt' });
  assert.ok(Math.abs(ctrl.uFlipRect.value.x - (3 + 0.5 / 64) / 4) < 1e-7);
  assert.ok(ctrl.uFlipRect.value.x + ctrl.uFlipRect.value.y < 1.0, 'u=1 never samples past last texel center');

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

function makePngHeaderDataUri(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(16, width, false);
  dv.setUint32(20, height, false);
  return 'data:image/png;base64,' + Buffer.from(bytes).toString('base64');
}

function makeWebpVp8xDataUri(width, height) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const w1 = width - 1;
  const h1 = height - 1;
  bytes[24] = w1 & 0xff; bytes[25] = (w1 >> 8) & 0xff; bytes[26] = (w1 >> 16) & 0xff;
  bytes[27] = h1 & 0xff; bytes[28] = (h1 >> 8) & 0xff; bytes[29] = (h1 >> 16) & 0xff;
  return 'data:image/webp;base64,' + Buffer.from(bytes).toString('base64');
}

test('Step 4d: emits Uint16Array index buffer when vc <= 65535 and uses shortest-path bone rotation smoothing across +/-PI', () => {
  registerCreatureEngine({
    buildClayMeshData() {
      return {
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        colors: new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
        uvMask: new Float32Array([1, 1, 1]),
        indices: new Uint32Array([0, 1, 2]), // intentionally pass Uint32Array for small mesh
      };
    },
    evaluateRigPose(bones) {
      return bones.map((b) => ({ id: b.id, rot: [0, -Math.PI + 0.02, 0], posOffset: [0, 0, 0] }));
    },
  });

  const g = new THREE.Group();
  const ctrl = attachCreatureToGroup(
    g,
    { id: 'u16-test', kind: 'creature', color: '#ff94b8' },
    { id: 'a-u16', kind: 'creature', creature: { clay: { preset: 'blob' }, rig: { preset: 'blob' } } }
  );
  assert.ok(ctrl.mesh.geometry.index.array instanceof Uint16Array, 'Must emit Uint16Array index buffer when vc <= 65535');

  // Shortest-path smoothing: +178.85 deg -> -178.85 deg must step +2.3 deg across +PI, NOT flip through 0!
  const delta = shortestAngleDelta(Math.PI - 0.02, -Math.PI + 0.02);
  assert.ok(delta > 0 && delta < 0.06, 'Shortest delta across +/-PI is tiny positive angle');
  ctrl.bones[0].rotation.y = Math.PI - 0.02;
  ctrl.update(0.05, 0.2, { id: 'u16-test', animState: 'idle' });
  assert.ok(ctrl.bones[0].rotation.y > Math.PI - 0.02, 'Bone rotation steps forward across +PI instead of whipping through 0');

  ctrl.dispose();
  resetEngine();
});

test('Step 4d: full-content hashes catch mid-blob clay, earlier stroke mirrorX, and full flipnote.src edits', () => {
  const longA = 'A'.repeat(1000) + 'X' + 'A'.repeat(1000);
  const longB = 'A'.repeat(1000) + 'Y' + 'A'.repeat(1000);
  const makeA = (clayOverrides, flipSrc) => ({
    id: 'full-hash-id',
    kind: 'creature',
    creature: {
      clay: Object.assign(
        {
          preset: 'chibi',
          color: '#ff94b8',
          data: longA,
          strokes: [
            { tool: 'add', pos: [0.1, 0.4, 0.2], radius: 0.2, mirrorX: false, color: '#ff94b8' },
            { tool: 'carve', pos: [-0.1, 0.6, 0.1], radius: 0.15, mirrorX: false, color: '#ff94b8' },
            { tool: 'paint', pos: [0, 0.9, 0.3], radius: 0.12, mirrorX: false, color: '#ffffff' },
          ],
        },
        clayOverrides || {}
      ),
      rig: { preset: 'biped', bones: buildRigPreset('biped') },
      flipnote: { projection: 'face', frames: 4, size: 64, src: flipSrc || ('data:image/png;base64,' + longA) },
    },
  });

  const base = makeA();
  const kBase = computeCreatureGeoKey(base, { color: '#ff94b8' });

  // Mid-blob edit on >2000 char clay.data
  const kMid = computeCreatureGeoKey(makeA({ data: longB }), { color: '#ff94b8' });
  assert.notEqual(kMid, kBase, 'Full clay.data hash catches single-char mid-blob mutation');

  // Earlier stroke (index 0 of 3!) mirrorX flag flip
  const mirrorStrokes = base.creature.clay.strokes.map((s, idx) => (idx === 0 ? Object.assign({}, s, { mirrorX: true }) : s));
  const kMirror = computeCreatureGeoKey(makeA({ strokes: mirrorStrokes }), { color: '#ff94b8' });
  assert.notEqual(kMirror, kBase, 'Full stroke hash catches mirrorX flip on earlier stroke');

  // Full flipnote.src edit in middle of >2000 char data URI
  const tkA = computeCreatureTexKey(base, { frames: 4, size: 64, src: 'data:image/png;base64,' + longA });
  const tkB = computeCreatureTexKey(base, { frames: 4, size: 64, src: 'data:image/png;base64,' + longB });
  assert.notEqual(tkA, tkB, 'Full flipnote.src hash catches mid-string pixel mutation');
});

test('Step 4d: charges actual decoded pixel bytes (width*height*4), rejects oversized Flipnote (> 128*16 x 128), and caches decoded clips', () => {
  // 1) Header dimension parser + actual byte accounting
  const validPng256x64 = makePngHeaderDataUri(256, 64);
  assert.deepEqual(parseImageHeaderDimensions(validPng256x64), { width: 256, height: 64, format: 'png' });

  const overWidthPng = makePngHeaderDataUri(128 * 16 + 1, 64);
  const overHeightPng = makePngHeaderDataUri(256, 129);
  const overWebp = makeWebpVp8xDataUri(128 * 16 + 1, 64);
  assert.deepEqual(parseImageHeaderDimensions(overWebp), { width: 2049, height: 64, format: 'webp' });

  const mm = createMemoryManager({ tier: 'low' });
  let decodeCalls = 0;
  const bipedBones = buildRigPreset('biped');
  const sampleFrames = [
    bipedBones.map(() => [0.1, 0.2, 0]),
    bipedBones.map(() => [0.3, -0.2, 0.1]),
  ];
  const encodedWalk = encodeClip({ fps: 12, frames: sampleFrames });

  registerCreatureEngine({
    memoryManager: mm,
    decodeClip(raw) {
      decodeCalls += 1;
      return decodeClip(raw);
    },
    evaluateRigPose: evaluateRigPose,
  });

  // Deliberately pass misleading flipnote.size: 128 while actual PNG header is 256x64 (= 65536 bytes!)
  const assetOk = {
    id: 'actual-bytes-cr',
    kind: 'creature',
    creature: {
      clay: { preset: 'chibi', color: '#ff94b8' },
      rig: { preset: 'biped', bones: bipedBones },
      flipnote: { src: validPng256x64, frames: 4, fps: 8, size: 128 },
      clips: { walk: encodedWalk },
    },
  };
  const cOk = attachCreatureToGroup(new THREE.Group(), { id: 'o-ok', kind: 'creature', color: '#ff94b8' }, assetOk);
  const geo = cOk.mesh.geometry;
  let geoBytes = 0;
  for (const attr of Object.values(geo.attributes)) geoBytes += attr.array.byteLength;
  if (geo.index) geoBytes += geo.index.array.byteLength;
  const expectedTexBytes = 256 * 64 * 4;
  assert.equal(mm.getStats().usedBytes, geoBytes + expectedTexBytes, 'Charges actual width*height*4 pixel bytes to memoryManager');
  assert.equal(cOk.uFlipRect.value.z, 1);

  // Verify decoded clip is cached on ctrl and NEVER re-decoded across 20 updates!
  assert.equal(decodeCalls, 1, 'Encoded clip decoded once at attachment time');
  assert.ok(cOk.decodedClips && cOk.decodedClips.walk && cOk.decodedClips.walk.frameCount === 2);
  for (let i = 0; i < 20; i++) {
    cOk.update(0.016, i * 0.05, { id: 'o-ok', animState: 'run' });
  }
  assert.equal(decodeCalls, 1, 'Zero per-frame clip re-decoding across 20 updates');

  // Verify oversized strips (PNG width > 2048, PNG height > 128, WebP width > 2048) are rejected with 0 texture bytes
  for (const [tag, src] of [['overW-png', overWidthPng], ['overH-png', overHeightPng], ['overW-webp', overWebp]]) {
    const mm2 = createMemoryManager({ tier: 'low' });
    registerCreatureEngine({ memoryManager: mm2 });
    const cBad = attachCreatureToGroup(
      new THREE.Group(),
      { id: tag, kind: 'creature', color: '#ff94b8' },
      {
        id: 'id-' + tag,
        kind: 'creature',
        creature: {
          clay: { preset: 'blob', color: '#ff94b8' },
          rig: { preset: 'blob' },
          flipnote: { src, frames: 16, fps: 8, size: 128 },
        },
      }
    );
    assert.equal(cBad.uFlipRect.value.z, 0, tag + ' oversized Flipnote disabled cleanly');
    assert.equal(mm2.getStats().entries, 1, tag + ' must only lease geometry, 0 oversized texture leases');
    cBad.dispose();
    mm2.destroy();
  }

  cOk.dispose();
  mm.destroy();
  resetEngine();
});

test('Phase 1: synchronous TextureLoader.load callback handles oversized Flipnote without TDZ ReferenceError', () => {
  const mm = createMemoryManager({ tier: 'low' });
  registerCreatureEngine({ memoryManager: mm });
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
  const origImage = globalThis.Image;
  const origLoad = THREE.TextureLoader.prototype.load;

  globalThis.Image = function MockImage() {};
  THREE.TextureLoader.prototype.load = function (_url, onLoad) {
    const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.image = { width: 4096, height: 128, naturalWidth: 4096, naturalHeight: 128 };
    if (typeof onLoad === 'function') onLoad(tex);
    return tex;
  };

  try {
    const cSync = attachCreatureToGroup(
      new THREE.Group(),
      { id: 'o-sync', kind: 'creature', color: '#ff94b8' },
      {
        id: 'sync-tdz-test',
        kind: 'creature',
        creature: {
          clay: { preset: 'blob', color: '#ff94b8' },
          rig: { preset: 'blob' },
          flipnote: { src: tinyPng, frames: 2, fps: 8, size: 32 },
        },
      }
    );
    assert.equal(cSync.uFlipRect.value.z, 0, 'Synchronously rejected oversized Flipnote disables shader composite');
    cSync.dispose();
  } finally {
    THREE.TextureLoader.prototype.load = origLoad;
    if (origImage === undefined) delete globalThis.Image;
    else globalThis.Image = origImage;
    mm.destroy();
    resetEngine();
  }
});

test('Pass 2: seam-split wrap vertex cap, nibble voxel decode, renderVoxel2dThumb, Flipnote hydrating lock & drawCreature2d thumb anim', () => {
  // 1. High-res 'pet' wrap mesh stays <= maxClayVertices even after seam splitting
  const petWrap = buildClayMeshData(createClayVolume('pet', FORGE_LIMITS.maxClayGrid), 'wrap');
  assert.ok(petWrap.vertexCount > 100 && petWrap.vertexCount <= FORGE_LIMITS.maxClayVertices);

  // 2. Nibble-packed voxel decode + renderVoxel2dThumb
  const packed = new Uint8Array(500);
  packed[0] = (1 << 4) | 2; // cell 0 = 1, cell 1 = 2
  packed[499] = (0 << 4) | 3; // cell 999 = 3
  const b64 = Buffer.from(packed).toString('base64');
  const decoded = decodeVoxelCells(b64, 10);
  assert.equal(decoded[0], 1);
  assert.equal(decoded[1], 2);
  assert.equal(decoded[999], 3);
  const vm = meshVoxel({ s: 10, pal: ['#ff0000', '#00ff00', '#0000ff'], cells: b64 });
  assert.ok(vm.positions && vm.positions.length > 0);

  // 3. Flipnote hydrating brushstroke lock + initStrip preservation on decode error
  const realDoc = globalThis.document;
  const realImg = globalThis.Image;
  const realImageData = globalThis.ImageData;
  const webpBuf = Buffer.alloc(32);
  webpBuf.write('RIFF', 0, 'ascii');
  webpBuf.write('WEBP', 8, 'ascii');
  webpBuf.write('VP8X', 12, 'ascii');
  webpBuf.writeUIntLE(31, 24, 3); // width = 32
  webpBuf.writeUIntLE(15, 27, 3); // height = 16
  const webpSrc = 'data:image/webp;base64,' + webpBuf.toString('base64');
  const nodes = {};
  const makeNode = (id) => {
    const el = {
      id, value: '', disabled: false, dataset: {},
      style: {},
      classList: { toggle() {} },
      setAttribute() {},
      querySelectorAll: () => [],
      getContext: () => ({
        fillStyle: '',
        putImageData() {}, clearRect() {}, fillRect() {}, drawImage() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
        imageSmoothingEnabled: false,
      }),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 64, height: 64 }),
    };
    if (id) nodes['#' + id] = el;
    return el;
  };
  const fakeContainer = {
    innerHTML: '',
    querySelector: (s) => nodes[s] || makeNode(s.replace(/^#/, '')),
    querySelectorAll: () => [],
  };
  let spawnedImg = null;
  globalThis.ImageData = class MockImageData { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
  globalThis.document = {
    getElementById: () => ({}),
    head: { appendChild() {} },
    createElement: (tag) => makeNode(tag === 'canvas' ? '' : tag),
  };
  globalThis.Image = function MockFlipImg() {
    this.onload = null;
    this.onerror = null;
    Object.defineProperty(this, 'src', {
      set(v) { this._src = v; spawnedImg = this; },
      get() { return this._src; },
    });
  };
  try {
    const thumbCanvas = renderVoxel2dThumb({ s: 10, pal: ['#ff8844'], cells: b64 }, 64);
    assert.ok(thumbCanvas && thumbCanvas.width === 64);

    const handle = mountFlipnoteCanvas(fakeContainer, {
      initialFlipnote: { src: webpSrc, frames: 2, size: 16, width: 32, height: 16 },
    });
    const mc = nodes['#fn-main-canvas'];
    assert.equal(mc.dataset.hydrating, 'true');
    mc.onpointerdown({ preventDefault() {}, clientX: 8, clientY: 8 });
    assert.equal(handle.isDirty(), false, 'Brushstrokes locked while hydrating');
    assert.ok(spawnedImg && typeof spawnedImg.onerror === 'function');
    spawnedImg.onerror();
    assert.equal(mc.dataset.hydrating, 'false');
    assert.equal(handle.bake().src, webpSrc, 'Preserves initial WebP strip when decode fails');
    handle.destroy();
  } finally {
    globalThis.document = realDoc;
    globalThis.Image = realImg;
    globalThis.ImageData = realImageData;
  }

  // 4. drawCreature2d animates asset.thumb even when flipnote strip has also loaded
  const realImg2 = globalThis.Image;
  const imgCache = {};
  globalThis.Image = function CachedImg() {
    this.complete = true;
    this.naturalWidth = 64;
    this.naturalHeight = 64;
    Object.defineProperty(this, 'src', {
      set(v) { this._s = v; imgCache[v] = this; },
      get() { return this._s; },
    });
  };
  const drewImgs = [];
  const translates = [];
  const mockCtx2 = {
    fillStyle: '',
    save() {}, restore() {},
    translate(x, y) { translates.push([x, y]); },
    scale() {}, rotate() {},
    beginPath() {}, ellipse() {}, arc() {}, fill() {},
    drawImage(im) { drewImgs.push(im._s); },
  };
  try {
    const fakeThumb = 'data:image/png;base64,THUMB';
    const fakeFlip = 'data:image/png;base64,FLIP';
    drawCreature2d(
      mockCtx2,
      { id: 'cr-t', kind: 'creature', animState: 'run', facing: -1 },
      { id: 'a-t', kind: 'creature', thumb: fakeThumb, creature: { flipnote: { src: fakeFlip, frames: 2, fps: 8 } } },
      0.5,
      100,
      80,
      48
    );
    assert.ok(drewImgs.includes(fakeThumb), 'drawCreature2d continues drawing animated asset.thumb even after flipnote strip loads');
    assert.ok(translates[0][1] === 80 && translates[1][1] < 80, 'Ground shadow stays anchored at y=80 while creature body bounces');
  } finally {
    globalThis.Image = realImg2;
  }
});
