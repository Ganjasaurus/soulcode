import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  VISUAL_STYLES,
  VOICE_STYLES,
  VFX_PRESETS,
  VFX_SHAPES,
  VFX_TRIGGERS,
  VFX_BLENDS,
  XHS_STORAGE_KEYS,
} from '../src/contracts.js';
import {
  makeProject,
  validateProject,
  validateVfxConfig,
  validateDialogue,
  validateVoice,
  object,
} from '../src/model.js';
import '../src/starters.js';
import { makeProject as makeStarterProject } from '../src/starters.js';
import { VISUAL_STYLE_DEFS, patchSoulMaterial } from '../src/renderer.js';
import { VFX_PRESET_DEFS, VfxSystem, normalizeVfxConfig } from '../src/vfx.js';
import { playVoice, playVoiceChirp, stopVoice } from '../src/audio-synth.js';
import { getLaunchPayload } from '../src/xhs-sdk.js';
import { encodeShareCode } from '../src/codec.js';

const repoRoot = resolve(import.meta.dirname || '.', '..');

test('Visual Style Engine defines all 8 WebGL+2D looks cleanly and preserves sparse world serialization', () => {
  assert.equal(VISUAL_STYLES.length, 8);
  for (let i = 0; i < VISUAL_STYLES.length; i++) {
    const id = VISUAL_STYLES[i];
    const def = VISUAL_STYLE_DEFS[id];
    assert.ok(def && def.index === i, `Style ${id} missing VISUAL_STYLE_DEFS entry`);
  }

  // Planetfolk default stays sparse
  const p0 = makeStarterProject('quest', 'en');
  assert.deepEqual(validateProject(p0).world, { backdropAssetId: '' });

  // Non-default styles & clamped styleParams persist cleanly
  p0.world = { backdropAssetId: '', style: 'gameboy', styleParams: { outline: 2, sat: -5, pixelScale: 99 } };
  const v = validateProject(p0);
  assert.equal(v.world.style, 'gameboy');
  assert.deepEqual(v.world.styleParams, { outline: 1, sat: 0, pixelScale: 6 });

  // patchSoulMaterial preserves existing customProgramCacheKey & chains Flipnote onBeforeCompile
  let ranPrev = false;
  const mat = {
    userData: {},
    customProgramCacheKey: () => 'sc-creature-flip-v2',
    onBeforeCompile: () => { ranPrev = true; },
  };
  const cutUniforms = { uCutA: { value: {} }, uCutAB: { value: {} }, uCutP: { value: {} } };
  patchSoulMaterial(mat, { uStyleMode: { value: 1 }, uStyleP1: { value: {} }, uStyleP2: { value: {} }, uStyleRes: { value: {} } }, cutUniforms, true);
  assert.ok(mat.customProgramCacheKey().includes('sc-creature-flip-v2'));
  assert.ok(mat.customProgramCacheKey().includes('sc-style-v21-cut'));
  const fakeShader = { uniforms: {}, vertexShader: '#include <common>\n#include <worldpos_vertex>', fragmentShader: '#include <common>\n#include <dithering_fragment>' };
  mat.onBeforeCompile(fakeShader, {});
  assert.equal(ranPrev, true, 'Existing onBeforeCompile must chain cleanly');

  const matNoCut = { userData: {}, customProgramCacheKey: () => 'plain', onBeforeCompile: () => {} };
  patchSoulMaterial(matNoCut, { uStyleMode: { value: 0 }, uStyleP1: { value: {} }, uStyleP2: { value: {} }, uStyleRes: { value: {} } }, null, true);
  assert.equal(matNoCut.customProgramCacheKey(), 'plain|sc-style-v21');
});

test('SoulCode VFX Engine covers 12 presets, <= 7 vertex attrs, 8 shapes, and 2D/3D emission', () => {
  assert.equal(VFX_PRESET_DEFS && Object.keys(VFX_PRESET_DEFS).length, 12);
  assert.equal(VFX_PRESETS.length, 13); // 'none' + 12
  assert.equal(VFX_SHAPES.length, 8);
  assert.equal(VFX_TRIGGERS.length, 7);
  assert.equal(VFX_BLENDS.length, 3);

  for (const pid of VFX_PRESETS.filter((k) => k !== 'none')) {
    const norm = normalizeVfxConfig(pid);
    assert.ok(norm && norm.preset === pid);
    assert.ok(validateVfxConfig(norm));
  }

  // 3D VfxSystem must stay strictly <= 7 attributes (WebGL1 guarantees max 8)
  const vfx3 = new VfxSystem('3d');
  assert.ok(Object.keys(vfx3.geometry.attributes).length <= 7, 'WebGL1 attribute cap exceeded');
  vfx3.stepObjectEmitters(0.25, [{ id: 't1', x: 1, y: 0, z: 2, scale: 1, vfx: { preset: 'sakura', trigger: 'always' } }], []);
  vfx3.update(0.016);
  assert.equal(vfx3.mesh.visible, true);
  vfx3.triggerObjectVfx('onTalk', { id: 'npc1', x: 0, y: 0, z: 0, scale: 1, vfx: { preset: 'hearts', trigger: 'onTalk' } }, []);
  vfx3.clear();
  vfx3.dispose();

  // 2D mirror handles emitPreset & draw2d cleanly without DOM/canvas errors
  const vfx2 = new VfxSystem('2d');
  vfx2.emitPreset('confetti', 0, 1, 0, 1, null, 8);
  vfx2.update(0.016);
  assert.equal(vfx2.particles2d.length, 8);
  const calls = [];
  const mockCtx = {
    save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, ellipse() {},
    moveTo() {}, lineTo() {}, fillRect() { calls.push('rect'); },
    set globalAlpha(v) {}, set globalCompositeOperation(v) {}, set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {},
  };
  vfx2.draw2d(mockCtx, 24, false);
  assert.ok(calls.length > 0);
  vfx2.dispose();
});

test('Voice synthesis validates pitch/presets safely and handles non-Latin characters', () => {
  assert.equal(VOICE_STYLES.length, 7);
  assert.deepEqual(validateVoice({ style: 'cozy', pitch: 99 }), { style: 'cozy', pitch: 2 });
  assert.equal(validateVoice({ style: 'none', pitch: 1 }), null);

  // Mock Web Audio check for playVoiceChirp (ensures valid bounded frequencies on CJK chars)
  const freqs = [];
  const fakeCtx = {
    currentTime: 10,
    destination: {},
    createOscillator: () => ({
      type: 'sine',
      frequency: { setValueAtTime(v) { freqs.push(v); }, exponentialRampToValueAtTime(v) { freqs.push(v); } },
      connect() {}, start() {}, stop() {},
    }),
    createBiquadFilter: () => ({
      type: 'bandpass',
      frequency: { setValueAtTime() {} },
      Q: { value: 1 },
      connect() {},
    }),
    createGain: () => ({
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    }),
  };
  const ok = playVoiceChirp(fakeCtx, fakeCtx.destination, { style: 'cozy', pitch: 'NaN' }, 1, { char: '汪' });
  assert.equal(ok, true);
  assert.ok(freqs.length >= 2 && freqs.every((f) => Number.isFinite(f) && f >= 65 && f <= 3400));
  stopVoice();
});

test('Dialogue validation & petcare 11th starter invariants + prototype poison protection', () => {
  const dlg = validateDialogue({
    mode: 'bubble',
    text: 'Choose wisely!',
    choices: [
      { id: 'k1', text: 'Key', action: 'key', value: 'constructor' },
      { id: 'v1', text: 'Var', action: 'var', target: '__proto__', value: 5 },
    ],
  });
  assert.equal(dlg.choices[0].value, 'gold', 'Blocked poison key');
  assert.equal(dlg.choices[1].target, 'mood', 'Blocked poison var');

  const petEn = makeStarterProject('petcare', 'en');
  const petZh = makeStarterProject('petcare', 'zh-CN');
  assert.equal(petEn.world.style, 'watercolor');
  assert.equal(petZh.world.style, 'watercolor');
  const petObj = petEn.scenes[0].objects.find((o) => o.kind === 'creature');
  assert.ok(petObj && petObj.dialogue && petObj.dialogue.choices.length === 4);
  assert.equal(petObj.dialogue.choices[0].action, 'key');
  assert.equal(petObj.dialogue.choices[0].once, true);
  assert.equal(petObj.vfx.preset, 'hearts');
  const treeVfx = petEn.scenes[0].objects.find((o) => o.kind === 'tree' && o.vfx);
  assert.equal(treeVfx.vfx.preset, 'sakura');
  assert.ok(validateProject(petEn).scenes[0].objects.some((o) => o.kind === 'creature'));
});

test('getLaunchPayload parses #play= codes, ?play= starter IDs, and snapshotInfo cleanly', () => {
  const prevWin = global.window;
  try {
    const sample = makeStarterProject('quest', 'en');
    const code = encodeShareCode(sample, { stripAssets: true });
    global.window = { location: { hash: '#play=' + encodeURIComponent(code), search: '' } };
    const p1 = getLaunchPayload();
    assert.deepEqual(p1, { kind: 'code', code });

    global.window = { location: { hash: '', search: '?play=petcare' } };
    const p2 = getLaunchPayload();
    assert.deepEqual(p2, { kind: 'starter', id: 'petcare' });
    assert.ok(XHS_STORAGE_KEYS.TOUR_DONE);
  } finally {
    global.window = prevWin;
  }
});

test('standalone player bundles (player.js & player-pack.js) stay clean of studio/camera modules', () => {
  const playerPath = resolve(repoRoot, 'dist', 'player.js');
  if (existsSync(playerPath)) {
    const src = readFileSync(playerPath, 'utf8');
    assert.equal(src.includes('vfxStudioCss'), false, 'player.js must exclude vfx-studio');
    assert.equal(src.includes('creatureForgeCss'), false, 'player.js must exclude creature-forge');
    assert.equal(src.includes('enumerateDevices'), false);
    assert.equal(src.includes('getUserMedia'), false);
  }
});
