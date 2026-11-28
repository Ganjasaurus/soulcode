import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  FORGE_LIMITS,
  CLAY_STARTERS,
  CLAY_TOOLS,
  CLAY_STAMPS,
  FLIP_PROJECTIONS,
  RIG_PRESETS,
  CLIP_SLOTS,
} from '../src/contracts.js';
import { detectMemoryTier, createMemoryManager, memoryManager } from '../src/memory-manager.js';
import {
  createClayVolume,
  applyClayStroke,
  createClayHistory,
  buildClayMeshData,
  encodeClayVolume,
  decodeClayVolume,
} from '../src/forge/clay-engine.js';
import {
  buildRigPreset,
  computeSkinWeights,
  evaluateRigPose,
  encodeClip,
  decodeClip,
} from '../src/forge/rig-engine.js';
import {
  MOCAP_WIDTH,
  MOCAP_HEIGHT,
  createOneEuroFilter,
  createOpticalFlowTracker,
  mapTrackingToPose,
  createClipRecorder,
  createMocapEngine,
} from '../src/forge/mocap-engine.js';
import { makeProject, object, validateProject, validateCreature } from '../src/model.js';

// ---------- 1. MemoryManager ----------

test('MemoryManager detects valid tier, tracks LRU + refcounts, and invokes disposers cleanly', () => {
  const tier = detectMemoryTier();
  assert.ok(['low', 'standard', 'high'].indexOf(tier) >= 0);
  assert.ok(memoryManager && typeof memoryManager.getStats === 'function');

  const disposed = [];
  const pressureHits = [];
  const mm = createMemoryManager({ budgetBytes: 1000, autoBind: false });
  const unsub = mm.onPressure((s) => pressureHits.push(s));

  const a = mm.acquire('clay:a', 400, () => ({ id: 'a' }), (v) => disposed.push(v.id));
  const b = mm.acquire('clay:b', 400, () => ({ id: 'b' }), (v) => disposed.push(v.id));
  assert.equal(a.id, 'a');
  assert.equal(b.id, 'b');
  assert.equal(mm.getStats().usedBytes, 800);

  // Retain 'a' (refs=2), release 'a' once (still refs=1), release 'b' (refs=0) -> 'b' is evictable, 'a' is NOT.
  mm.retain('clay:a');
  mm.release('clay:a');
  mm.release('clay:b');

  // Acquiring 'c' (500 bytes) exceeds 1000 budget -> must evict 'b' (unreferenced), never 'a'.
  mm.acquire('clay:c', 500, () => ({ id: 'c' }), (v) => disposed.push(v.id));
  assert.deepEqual(disposed, ['b']);
  assert.equal(mm.has('clay:a'), true);
  assert.equal(mm.has('clay:b'), false);
  assert.equal(mm.has('clay:c'), true);
  assert.ok(pressureHits.length >= 1, 'pressure callback fires above 85%');

  // Temp entries & pooled buffers cleared by purgeTemp()
  mm.acquire('temp:scratch', 100, () => ({ id: 't' }), (v) => disposed.push(v.id));
  mm.release('temp:scratch');
  const buf = mm.poolBuffer('f32', 64);
  buf[0] = 42;
  assert.equal(mm.releaseBuffer(buf), true);
  assert.equal(mm.getStats().pooledBytes, 256);
  const reused = mm.poolBuffer('f32', 64);
  assert.equal(reused, buf);
  assert.equal(reused[0], 0, 'pooled buffer zero-filled on reuse');
  mm.releaseBuffer(reused);

  const purged = mm.purgeTemp();
  assert.equal(purged.evictedCount, 1);
  assert.equal(mm.getStats().pooledBytes, 0);
  assert.ok(disposed.indexOf('t') >= 0);

  // Release everything -> evictToBudget(0) drops usedBytes back to 0
  mm.release('clay:a');
  mm.release('clay:c');
  mm.evictToBudget(0);
  assert.equal(mm.getStats().usedBytes, 0);
  assert.equal(mm.getStats().entries, 0);

  unsub();
  mm.destroy();
});

// ---------- 2. Clay Engine ----------

test('all 6 CLAY_STARTERS build watertight normalized meshes within FORGE_LIMITS', () => {
  for (let i = 0; i < CLAY_STARTERS.length; i++) {
    const id = CLAY_STARTERS[i];
    const field = createClayVolume(id, 32, ['#ff9ec4', '#fff5e8', '#6ee7d8']);
    assert.equal(field.gridSize, 32);
    const mesh = buildClayMeshData(field, 'face');
    assert.ok(mesh.vertexCount > 50, id + ' should have vertices');
    assert.ok(mesh.triangleCount > 50, id + ' should have triangles');
    assert.ok(mesh.vertexCount <= FORGE_LIMITS.maxClayVertices, id + ' vertex cap');
    assert.ok(mesh.triangleCount <= FORGE_LIMITS.maxClayTriangles, id + ' triangle cap');
    assert.ok(Math.abs(mesh.bounds.min[1]) < 0.02, id + ' minY normalized to 0');
    assert.ok(mesh.bounds.max[1] > 0.7 && mesh.bounds.max[1] <= 1.45, id + ' height ~1.4');
    assert.ok(Math.abs(mesh.bounds.center[0]) < 0.05, id + ' centered on X');
    assert.equal(mesh.uvs.length, mesh.vertexCount * 2);
    assert.equal(mesh.uvMask.length, mesh.vertexCount);
    // Face projection must mask front vertices to 1 and back vertices to 0
    let ones = 0;
    let zeros = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      if (mesh.uvMask[v] > 0.5) ones++;
      else zeros++;
    }
    assert.ok(ones > 0 && zeros > 0, id + ' face uvMask separates front/back');
  }

  // Verify 48^3 high-res volume triggers spatial vertex-weld decimation within FORGE_LIMITS
  const hiRes = createClayVolume('blob', FORGE_LIMITS.maxClayGrid);
  const hiMesh = buildClayMeshData(hiRes, 'face');
  assert.ok(hiMesh.vertexCount > 100 && hiMesh.vertexCount <= FORGE_LIMITS.maxClayVertices, '48^3 decimated vertex cap');
  assert.ok(hiMesh.triangleCount > 100 && hiMesh.triangleCount <= FORGE_LIMITS.maxClayTriangles, '48^3 decimated triangle cap');

  // Verify wrap & triplanar projections fill UVs in [0, 1] with uvMask = 1
  const chibi = createClayVolume('chibi', 28);
  for (let p = 0; p < FLIP_PROJECTIONS.length; p++) {
    const proj = FLIP_PROJECTIONS[p];
    const m = buildClayMeshData(chibi, proj);
    assert.equal(m.projection, proj);
    if (proj !== 'face') {
      for (let v = 0; v < m.vertexCount; v++) {
        assert.equal(m.uvMask[v], 1);
        assert.ok(m.uvs[v * 2] >= -0.01 && m.uvs[v * 2] <= 1.01);
        assert.ok(m.uvs[v * 2 + 1] >= -0.01 && m.uvs[v * 2 + 1] <= 1.01);
      }
    }
  }
});

test('all 8 CLAY_TOOLS, mirrorX, all 6 CLAY_STAMPS, and undo/redo history work accurately', () => {
  const field = createClayVolume('orb', 28, '#ff9ec4');
  const history = createClayHistory(FORGE_LIMITS.maxUndoSteps);
  const initialVals = new Float32Array(field.values);
  const initialPigs = new Uint8Array(field.pigment);

  // Apply every tool
  for (let i = 0; i < CLAY_TOOLS.length; i++) {
    const tool = CLAY_TOOLS[i];
    const stroke = {
      tool: tool,
      pos: tool === 'add' || tool === 'stamp' ? [0.5, 0.55, 0.1] : [0, 0, 0.55],
      radius: 0.38,
      strength: 0.75,
      color: '#44dd99',
      mirrorX: tool === 'add' || tool === 'stamp',
      stamp: 'ear',
      dir: [0, 0, 1],
    };
    const delta = applyClayStroke(field, stroke);
    assert.equal(delta.changed, true, 'tool ' + tool + ' must modify volume');
    history.push(delta);
  }
  assert.equal(history.size(), FORGE_LIMITS.maxUndoSteps);

  // Snapshot after all 8 strokes
  const afterVals = new Float32Array(field.values);
  const afterPigs = new Uint8Array(field.pigment);

  // Undo all 8 strokes -> exact bit-for-bit restoration!
  for (let i = 0; i < CLAY_TOOLS.length; i++) {
    assert.equal(history.undo(field), true);
  }
  assert.equal(history.canUndo(), false);
  assert.deepEqual(field.values, initialVals);
  assert.deepEqual(field.pigment, initialPigs);

  // Redo all 8 strokes -> exact restoration back to sculpted state!
  for (let i = 0; i < CLAY_TOOLS.length; i++) {
    assert.equal(history.redo(field), true);
  }
  assert.equal(history.canRedo(), false);
  assert.deepEqual(field.values, afterVals);
  assert.deepEqual(field.pigment, afterPigs);

  // Exercise all 6 stamps
  for (let s = 0; s < CLAY_STAMPS.length; s++) {
    const f2 = createClayVolume('orb', 24);
    const d = applyClayStroke(f2, {
      tool: 'stamp',
      stamp: CLAY_STAMPS[s],
      pos: [0.45, 0.45, 0.1],
      radius: 0.35,
      strength: 0.8,
      mirrorX: true,
      color: '#ffd166',
    });
    assert.equal(d.changed, true, 'stamp ' + CLAY_STAMPS[s] + ' must sculpt');
  }
});

test('encodeClayVolume / decodeClayVolume roundtrips under 24 KiB and supports lazy preset descriptors', () => {
  const field = createClayVolume('chibi', 32, '#ff9ec4');
  applyClayStroke(field, { tool: 'paint', pos: [0, 0.4, 0.5], radius: 0.45, strength: 1, color: '#22aaee' });
  applyClayStroke(field, { tool: 'add', pos: [0.45, 0.85, 0], radius: 0.3, strength: 0.8, color: '#ffd166', mirrorX: true });

  const encoded = encodeClayVolume(field);
  const jsonBytes = JSON.stringify(encoded).length;
  assert.ok(jsonBytes < 24 * 1024, 'encoded clay must stay < 24 KiB, got ' + jsonBytes);

  const decoded = decodeClayVolume(encoded);
  assert.equal(decoded.gridSize, 32);
  assert.equal(decoded.values.length, field.values.length);
  // Check SDF accuracy inside the active surface band (within Int8 narrow-band quantization error < 0.006)
  let maxErr = 0;
  for (let i = 0; i < field.values.length; i++) {
    if (Math.abs(field.values[i]) < 0.45) {
      const err = Math.abs(decoded.values[i] - field.values[i]);
      if (err > maxErr) maxErr = err;
    }
  }
  assert.ok(maxErr < 0.01, 'SDF quantization error small: ' + maxErr);
  const meshBack = buildClayMeshData(decoded, 'face');
  assert.ok(meshBack.vertexCount > 100);

  // Lazy preset descriptor (< 1 KiB) hydrates cleanly with stroke replay
  const lazyDesc = {
    preset: 'chibi',
    color: '#ff9ec4',
    gridSize: 28,
    strokes: [{ tool: 'stamp', stamp: 'horn', pos: [0.3, 0.9, 0], radius: 0.28, mirrorX: true, color: '#ffd166' }],
  };
  assert.ok(JSON.stringify(lazyDesc).length < 1024);
  const hydrated = decodeClayVolume(lazyDesc);
  assert.equal(hydrated.gridSize, 28);
  assert.ok(buildClayMeshData(hydrated, 'face').vertexCount > 100);
});

// ---------- 3. Rig Engine ----------

test('buildRigPreset, computeSkinWeights (sum=1.0), evaluateRigPose, and encodeClip/decodeClip', () => {
  const field = createClayVolume('chibi', 28);
  const mesh = buildClayMeshData(field, 'face');

  const expectedCounts = { biped: 10, quadruped: 10, blob: 4, flier: 7, custom: 4 };
  for (let i = 0; i < RIG_PRESETS.length; i++) {
    const preset = RIG_PRESETS[i];
    const bones = buildRigPreset(preset, mesh.bounds);
    assert.equal(bones.length, expectedCounts[preset], preset + ' bone count');
    assert.ok(bones.length >= FORGE_LIMITS.minBones && bones.length <= FORGE_LIMITS.maxBones);
    for (let b = 0; b < bones.length; b++) {
      if (b === 0) assert.equal(bones[b].parent, -1);
      else assert.ok(bones[b].parent >= 0 && bones[b].parent < b, preset + ' valid parent DAG');
    }

    const skin = computeSkinWeights(mesh.positions, bones);
    assert.equal(skin.skinIndex.length, mesh.vertexCount * 4);
    assert.equal(skin.skinWeight.length, mesh.vertexCount * 4);
    for (let v = 0; v < mesh.vertexCount; v++) {
      const base = v * 4;
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const idx = skin.skinIndex[base + k];
        const w = skin.skinWeight[base + k];
        assert.ok(idx < bones.length, 'bone index in bounds');
        assert.ok(Number.isFinite(w) && w >= 0 && w <= 1.0001, 'finite weight');
        sum += w;
      }
      assert.ok(Math.abs(sum - 1.0) < 1e-4, 'vertex ' + v + ' weights sum to 1.0, got ' + sum);
    }

    // Procedural fallback poses for every CLIP_SLOT
    for (let s = 0; s < CLIP_SLOTS.length; s++) {
      const pose = evaluateRigPose(bones, null, 0.45, CLIP_SLOTS[s]);
      assert.equal(pose.length, bones.length);
      for (let b = 0; b < bones.length; b++) {
        assert.equal(pose[b].rot.length, 3);
        assert.ok(Number.isFinite(pose[b].rot[0]) && Number.isFinite(pose[b].rot[1]) && Number.isFinite(pose[b].rot[2]));
      }
    }
  }

  // Clip codec round-trip (<= 60 frames)
  const bones = buildRigPreset('biped', mesh.bounds);
  const frames = [];
  for (let f = 0; f < 80; f++) { // intentionally > 60 to test clamp
    frames.push(bones.map((b, bi) => [Math.sin(f * 0.2 + bi) * 0.8, Math.cos(f * 0.15) * 0.5, 0.25]));
  }
  const encoded = encodeClip(frames, { fps: 15 });
  assert.equal(typeof encoded, 'string');
  const decoded = decodeClip(encoded);
  assert.equal(decoded.fps, 15);
  assert.equal(decoded.boneCount, 10);
  assert.equal(decoded.frameCount, FORGE_LIMITS.maxClipFrames);
  assert.ok(Math.abs(decoded.frames[5][2][0] - frames[5][2][0]) < 0.03);

  const sampled = evaluateRigPose(bones, encoded, 0.2, 'idle');
  assert.equal(sampled.length, 10);
  assert.ok(Math.abs(sampled[2].rot[0] - decoded.frames[3][2][0]) < 0.05);
});

// ---------- 4. Mocap Engine ----------

test('One-Euro filter smooths jitter, optical flow tracks synthetic luma motion, recorder caps at 60 frames', () => {
  const flt = createOneEuroFilter({ minCutoff: 1.0, beta: 0.05 });
  const noisy = [0, 0.08, -0.07, 0.06, -0.05, 0.04, -0.04];
  let maxOut = 0;
  for (let i = 0; i < noisy.length; i++) {
    const v = Math.abs(flt.filter(noisy[i], 1 / 30));
    if (i > 0 && v > maxOut) maxOut = v;
  }
  assert.ok(maxOut < 0.06, 'One-Euro reduces jitter');
  flt.reset();
  assert.equal(flt.filter(0.9, 1 / 30), 0.9);

  // Build synthetic 80x60 luma frames with a high-contrast textured face patch shifting right
  const makeFaceFrame = (shiftX, shiftY, mouthBright) => {
    const buf = new Uint8Array(MOCAP_WIDTH * MOCAP_HEIGHT);
    buf.fill(20);
    for (let y = 10; y < 50; y++) {
      for (let x = 18; x < 62; x++) {
        const dx = x - (40 + shiftX);
        const dy = y - (30 + shiftY);
        if (dx * dx + dy * dy < 16 * 16) {
          // Checker texture so SAD block matching locks cleanly onto translation
          const tex = ((dx + dy) & 4) ? 210 : 140;
          buf[y * MOCAP_WIDTH + x] = tex;
        }
      }
    }
    if (mouthBright) {
      for (let y = 34; y < 46; y++) {
        for (let x = 32; x < 48; x++) {
          buf[y * MOCAP_WIDTH + x] = 255;
        }
      }
    }
    return buf;
  };

  const tracker = createOpticalFlowTracker(MOCAP_WIDTH, MOCAP_HEIGHT);
  tracker.processLuma(makeFaceFrame(0, 0, false), 1 / 15);
  let last = null;
  for (let s = 1; s <= 4; s++) {
    last = tracker.processLuma(makeFaceFrame(s * 2, 0, false), 1 / 15);
  }
  assert.ok(last.flowX > 0.05, 'positive horizontal optical flow detected, got ' + last.flowX);
  assert.ok(last.bodyX > 0.05, 'bodyX shifts positive, got ' + last.bodyX);
  assert.ok(last.headYaw < -0.05, 'mirrored selfie yaw responds to rightward shift, got ' + last.headYaw);

  // Mouth activity spike
  const mouthFrame = tracker.processLuma(makeFaceFrame(8, 0, true), 1 / 15);
  assert.ok(mouthFrame.mouthOpen > 0.05, 'mouth region activity detected');

  // Map tracking -> rig pose + record <= 60 frames
  const bones = buildRigPreset('biped');
  const pose = mapTrackingToPose(bones, last);
  assert.equal(pose.length, bones.length);

  const rec = createClipRecorder(bones, 15, 4);
  rec.start();
  for (let i = 0; i < 90; i++) {
    rec.pushPose(pose, 1 / 15);
  }
  assert.equal(rec.isRecording(), false, 'auto-stops at 4s / 60 frames');
  const clip = rec.stop();
  assert.equal(clip.frameCount, FORGE_LIMITS.maxClipFrames);
  assert.equal(decodeClip(clip.encoded).frameCount, FORGE_LIMITS.maxClipFrames);
});

test('createMocapEngine requests camera ONLY on startCamera(), stops all tracks on stopCamera(), and supports offline puppet/gyro', async () => {
  const bones = buildRigPreset('biped');
  const poses = [];
  const statuses = [];
  let gumCalls = 0;
  let trackStopped = 0;

  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const mockMedia = {
    getUserMedia: async (constraints) => {
      gumCalls++;
      assert.equal(constraints.audio, false);
      assert.equal(constraints.video.facingMode, 'user');
      return {
        getTracks: () => [
          { stop: () => { trackStopped++; } },
          { stop: () => { trackStopped++; } },
        ],
      };
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: mockMedia },
  });

  try {
    const engine = createMocapEngine({
      bones: bones,
      onPose: (p) => poses.push(p),
      onStatus: (s) => statuses.push(s),
    });

    // Construction MUST NOT request camera
    assert.equal(gumCalls, 0);

    // Offline touch puppet works immediately
    engine.setPuppetInput(0.6, -0.3, 0.8);
    assert.equal(poses.length, 1);
    assert.equal(poses[0].source, 'puppet');
    assert.equal(poses[0].expression, 'happy');
    assert.equal(gumCalls, 0);

    // Offline gyro works via SDK hook
    let gyroCb = null;
    let gyroStopped = false;
    const stopGyro = engine.bindGyro({
      startGyro: (cb) => {
        gyroCb = cb;
        return () => { gyroStopped = true; };
      },
    });
    gyroCb({ gyroX: 0.5, gyroY: -0.2 });
    assert.equal(poses.length, 2);
    assert.equal(poses[1].source, 'gyro');
    stopGyro();
    assert.equal(gyroStopped, true);

    // Explicit camera start & track cleanup on stopCamera()
    const res = await engine.startCamera();
    assert.equal(res.ok, true);
    assert.equal(gumCalls, 1);
    assert.equal(engine.getStatus(), 'camera');

    engine.stopCamera();
    assert.equal(trackStopped, 2, 'all MediaStreamTracks stopped on stopCamera()');
    assert.equal(engine.getStatus(), 'idle');
    engine.destroy();
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    else delete globalThis.navigator;
  }
});

// ---------- 5. model.js Creature Validation ----------

test('validateProject accepts valid encoded & lazy-preset creature assets and rejects over-budget or untrusted ones', () => {
  const field = createClayVolume('chibi', 28, '#ff9ec4');
  const encodedClay = encodeClayVolume(field);
  const clipStr = encodeClip([buildRigPreset('biped').map(() => [0.2, -0.1, 0.05])], { fps: 15 });
  const tinyPng = 'data:image/png;base64,' + Buffer.from('PNGDATA1234567890').toString('base64');

  const p = makeProject('blank');
  p.assets = [
    {
      id: 'cr_encoded',
      name: 'Sculpted Mochi',
      kind: 'creature',
      thumb: tinyPng,
      creature: {
        clay: encodedClay,
        flipnote: {
          src: tinyPng,
          frames: 4,
          fps: 6,
          size: 64,
          projection: 'face',
          expressions: { neutral: [0, 0], blink: [1, 1], happy: [2, 3] },
        },
        rig: { preset: 'biped', bones: buildRigPreset('biped') },
        clips: { idle: clipStr, badSlot: clipStr },
      },
    },
    {
      id: 'cr_lazy',
      name: 'Mochi Starter',
      kind: 'creature',
      creature: {
        clay: { preset: 'chibi', color: '#ff9ec4', gridSize: 32, strokes: [] },
        flipnote: { frames: 4, fps: 6, size: 64, projection: 'face' },
        rig: { preset: 'biped' },
        clips: {},
      },
    },
    {
      id: 'cr_evil_url',
      name: 'Bad Flipnote URL',
      kind: 'creature',
      creature: {
        clay: { preset: 'orb', gridSize: 28 },
        flipnote: { src: 'https://evil.example/face.png', frames: 2 },
      },
    },
    {
      id: 'cr_too_big_flip',
      name: 'Huge Flipnote',
      kind: 'creature',
      creature: {
        clay: { preset: 'orb', gridSize: 28 },
        flipnote: { src: 'data:image/png;base64,' + 'A'.repeat(300 * 1024), frames: 4 },
      },
    },
  ];
  p.scenes[0].objects.push(object('creature', 1, 2, { assetId: 'cr_encoded', name: 'Mochi' }));

  const v = validateProject(p);
  assert.equal(v.assets.length, 2, 'only the 2 valid creatures survive validation');
  assert.equal(v.assets[0].id, 'cr_encoded');
  assert.equal(v.assets[0].kind, 'creature');
  assert.equal(v.assets[0].creature.rig.bones.length, 10);
  assert.equal(v.assets[0].creature.clips.idle, clipStr);
  assert.equal(v.assets[0].creature.clips.badSlot, undefined);
  assert.equal(v.assets[1].id, 'cr_lazy');
  assert.equal(v.assets[1].creature.clay.preset, 'chibi');

  const placed = v.scenes[0].objects.find((o) => o.kind === 'creature');
  assert.ok(placed);
  assert.equal(placed.assetId, 'cr_encoded');

  // Direct validateCreature checks: over-budget total rejected
  const huge = validateCreature({ clay: { v: 1, gridSize: 32, data: 'A'.repeat(FORGE_LIMITS.maxCreatureBytes + 100) } });
  assert.equal(huge, null);
});

// ---------- 5b. Step 4b QA Regression Tests ----------

test('MemoryManager acquire updates existing entry bytes delta and purgeTemp evicts temp:, -temp:, and {temp:true}', () => {
  const disposed = [];
  const mm = createMemoryManager({ budgetBytes: 4 * 1024 * 1024, autoBind: false });

  // Re-acquire same key with updated byte size (512 KiB -> 1024 KiB -> 256 KiB)
  mm.acquire('forge-temp:preview', 512000, () => ({ id: 'p' }), (v) => disposed.push(v.id));
  assert.equal(mm.getStats().usedBytes, 512000);
  mm.acquire('forge-temp:preview', 1024000, () => ({ id: 'p2' }), () => {});
  assert.equal(mm.getStats().usedBytes, 1024000);
  mm.acquire('forge-temp:preview', 256000, () => ({ id: 'p3' }), () => {});
  assert.equal(mm.getStats().usedBytes, 256000);

  // Add temp: prefix and explicit { temp: true } entries, plus a persistent non-temp entry
  mm.acquire('temp:scratch-a', 100000, () => ({ id: 'a' }), (v) => disposed.push(v.id));
  mm.acquire('custom-preview', 200000, () => ({ id: 'b' }), (v) => disposed.push(v.id), { temp: true });
  mm.acquire('clay:keep', 300000, () => ({ id: 'keep' }), (v) => disposed.push(v.id));
  assert.equal(mm.getStats().usedBytes, 856000);

  // purgeTemp() must evict all 3 temp entries (even with active refcounts) and preserve non-temp entry
  const res = mm.purgeTemp();
  assert.equal(res.evictedCount, 3);
  assert.equal(res.evictedBytes, 556000);
  assert.equal(mm.has('forge-temp:preview'), false);
  assert.equal(mm.has('temp:scratch-a'), false);
  assert.equal(mm.has('custom-preview'), false);
  assert.equal(mm.has('clay:keep'), true);
  assert.equal(mm.getStats().usedBytes, 300000);
  assert.ok(disposed.indexOf('p') >= 0 && disposed.indexOf('a') >= 0 && disposed.indexOf('b') >= 0);

  // Separate temp-only manager drops cleanly back to 0 bytes
  const mm2 = createMemoryManager({ budgetBytes: 2 * 1024 * 1024, autoBind: false });
  mm2.acquire('forge-temp:preview', 306128, () => ({}), () => {});
  mm2.acquire('temp:scratch', 12000, () => ({}), () => {});
  mm2.acquire('ephemeral', 8000, () => ({}), () => {}, { temp: true });
  mm2.purgeTemp();
  assert.equal(mm2.getStats().usedBytes, 0);
  assert.equal(mm2.getStats().entries, 0);
  mm.destroy();
  mm2.destroy();
});

test('applyClayStroke respects both stroke.size and stroke.radius when scaling brush impact', () => {
  const countChanged = (delta) => {
    let n = 0;
    for (let i = 0; i < delta.beforeValues.length; i++) {
      if (Math.abs(delta.afterValues[i] - delta.beforeValues[i]) > 1e-6) n++;
    }
    return n;
  };

  const fSmall = createClayVolume('orb', 28);
  const fLarge = createClayVolume('orb', 28);
  const fRadius = createClayVolume('orb', 28);

  const dSmall = applyClayStroke(fSmall, { tool: 'carve', pos: [0, 0, 0.75], size: 0.22, strength: 0.8 });
  const dLarge = applyClayStroke(fLarge, { tool: 'carve', pos: [0, 0, 0.75], size: 0.85, strength: 0.8 });
  const dRadius = applyClayStroke(fRadius, { tool: 'carve', pos: [0, 0, 0.75], radius: 0.85, strength: 0.8 });

  const cSmall = countChanged(dSmall);
  const cLarge = countChanged(dLarge);
  const cRadius = countChanged(dRadius);

  assert.ok(cSmall > 0, 'small size stroke modifies voxels');
  assert.ok(cLarge > cSmall * 3, 'larger stroke.size affects significantly more voxels (' + cLarge + ' vs ' + cSmall + ')');
  assert.equal(cLarge, cRadius, 'stroke.size matches equivalent stroke.radius');
});

test('buildClayMeshData(field, "face") masks lower body & back to 0 and maps uvMask=1 only on front head', () => {
  for (let s = 0; s < CLAY_STARTERS.length; s++) {
    const id = CLAY_STARTERS[s];
    const field = createClayVolume(id, 32);
    const mesh = buildClayMeshData(field, 'face');
    const minY = mesh.bounds.min[1];
    const sy = mesh.bounds.size[1];
    const centerX = mesh.bounds.center[0];
    const centerZ = mesh.bounds.center[2];

    let frontHeadOnes = 0;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const px = mesh.positions[v * 3];
      const py = mesh.positions[v * 3 + 1];
      const pz = mesh.positions[v * 3 + 2];
      const nz = mesh.normals[v * 3 + 2];
      const normY = (py - minY) / sy;
      const mask = mesh.uvMask[v];

      if (normY < 0.45) {
        assert.equal(mask, 0, id + ' lower body (normY=' + normY.toFixed(2) + ') must have uvMask === 0');
      }
      if (pz <= centerZ || nz <= 0.15) {
        assert.equal(mask, 0, id + ' back-facing vertex must have uvMask === 0');
      }
      if (Math.abs(px - centerX) > 0.37) {
        assert.equal(mask, 0, id + ' side/arm vertex (|dx|>0.36) must have uvMask === 0');
      }
      if (mask === 1) {
        frontHeadOnes++;
        assert.ok(normY >= 0.499 && normY <= 0.941, id + ' masked vertex in head band');
        assert.ok(mesh.uvs[v * 2] >= 0 && mesh.uvs[v * 2] <= 1, id + ' masked u in [0,1]');
        assert.ok(mesh.uvs[v * 2 + 1] >= 0 && mesh.uvs[v * 2 + 1] <= 1, id + ' masked v in [0,1]');
      }
    }
    assert.ok(frontHeadOnes > 15, id + ' must map front head vertices to uvMask=1, got ' + frontHeadOnes);
  }
});

// ---------- 6. Chrome 61 / RedNote Hygiene Scan ----------

test('forge-core sources have zero Chrome 61, RedNote, or privacy hazards', () => {
  const files = [
    '../src/memory-manager.js',
    '../src/forge/clay-engine.js',
    '../src/forge/rig-engine.js',
    '../src/forge/mocap-engine.js',
    '../src/model.js',
  ];
  const forbidden = [
    'eval(',
    'new Function',
    'fetch(',
    'enumerateDevices',
    'OffscreenCanvas',
    'Object.fromEntries',
    '.flat(',
    '.flatMap(',
    '.matchAll(',
    'globalThis',
    'structuredClone',
    'replaceAll(',
    'queueMicrotask',
    '.at(',
    '?.',
    '??',
    'http://',
    'https://',
  ];
  for (let i = 0; i < files.length; i++) {
    const src = readFileSync(new URL(files[i], import.meta.url), 'utf8');
    for (let j = 0; j < forbidden.length; j++) {
      assert.ok(src.indexOf(forbidden[j]) < 0, files[i] + ' must not contain ' + forbidden[j]);
    }
  }
});
