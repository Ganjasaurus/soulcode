// Creature & Animation Forge UI, Flipnote, i18n, Starters & Chrome 61 / RedNote Safety Suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FORGE_LIMITS,
  CLAY_STARTERS,
  CLAY_TOOLS,
  CLAY_STAMPS,
  FLIP_BRUSHES,
  FLIP_PROJECTIONS,
  FLIP_EXPRESSIONS,
  RIG_PRESETS,
  CLIP_SLOTS,
  BANNED_MODERATION_TERMS,
} from '../src/contracts.js';
import { DICT as FORGE_DICT } from '../src/i18n/forge.js';
import { t, setLang, getLang, allKeys } from '../src/i18n.js';
import { makeProject } from '../src/starters.js';
import {
  bayerDitherMask,
  createFlipnoteDoc,
  flipDrawBrush,
  flipFloodFill,
  flipPushHistory,
  flipUndo,
  flipRedo,
  compositeFlipnoteFrame,
  compositeFlipnoteOnion,
  packFlipnoteStrip,
  makeDefaultFlipnote,
  bakeFlipnoteStrip,
  decodePngRgbaSync,
  hydrateFlipnoteDocFromStrip,
  mountFlipnoteCanvas,
  makeShowcaseCreature,
  flipnoteCss,
} from '../src/forge/flipnote-canvas.js';
import {
  FORGE_TABS,
  openCreatureForge,
  initCreatureForgeDeps,
  buildFallbackRigPreset,
  computeFallbackSkinWeights,
  buildFallbackClayMesh,
  brushSizeToRadius,
  unwrapMocapPoseEvent,
  creatureForgeCss,
} from '../src/forge/creature-forge.js';
import * as clayEngine from '../src/forge/clay-engine.js';
import { createMemoryManager } from '../src/memory-manager.js';
import { tokenizeJs } from './ui-lint.test.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function placeholders(s) {
  return Array.from(new Set(String(s).match(/\{[A-Za-z_][A-Za-z0-9_]*\}/g) || [])).sort().join(',');
}

function findBannedTerms(text) {
  const hits = [];
  for (let i = 0; i < BANNED_MODERATION_TERMS.length; i++) {
    const term = BANNED_MODERATION_TERMS[i];
    let pos = 0;
    for (;;) {
      const at = text.indexOf(term, pos);
      if (at < 0) break;
      pos = at + term.length;
      if (/^[\x20-\x7e]+$/.test(term)) {
        const before = text[at - 1] || '';
        const after = text[at + term.length] || '';
        if (/[A-Za-z]/.test(before) || /[a-z]/.test(after)) continue;
      }
      hits.push(term);
    }
  }
  return hits;
}

test('forge i18n: exact en / zh-CN key parity, placeholder parity, registration, and zero banned terms', () => {
  const enKeys = Object.keys(FORGE_DICT.en).sort();
  const zhKeys = Object.keys(FORGE_DICT['zh-CN']).sort();
  assert.ok(enKeys.length >= 80, 'expected full forge.* dictionary coverage');
  assert.deepEqual(enKeys, zhKeys, 'en and zh-CN key sets must be identical');

  const registered = allKeys();
  for (let i = 0; i < enKeys.length; i++) {
    const k = enKeys[i];
    const ev = FORGE_DICT.en[k];
    const zv = FORGE_DICT['zh-CN'][k];
    assert.equal(typeof ev, 'string');
    assert.equal(typeof zv, 'string');
    assert.ok(ev.trim().length > 0, 'empty en value for ' + k);
    assert.ok(zv.trim().length > 0, 'empty zh-CN value for ' + k);
    assert.equal(placeholders(ev), placeholders(zv), 'placeholder mismatch for ' + k);
    assert.deepEqual(findBannedTerms(ev), [], 'banned term in en ' + k);
    assert.deepEqual(findBannedTerms(zv), [], 'banned term in zh-CN ' + k);
    assert.ok(registered.en.has(k), k + ' must be registered in src/i18n/all.js');
    assert.ok(registered['zh-CN'].has(k), k + ' must be registered in zh-CN');
  }

  // Required app.js integration keys
  const prev = getLang();
  try {
    setLang('zh-CN');
    assert.equal(t('create.creature'), '灵码生物工坊');
    assert.ok(t('forge.ram.pill', { used: '1.2', budget: 24 }).indexOf('24') >= 0);
    setLang('en');
    assert.equal(t('create.creature'), 'Creature Forge');
  } finally {
    setLang(prev);
  }
});

test('flipnote pure math: Bayer 4x4 dither, brushes, flood fill, onion skin, undo/redo, and PNG strip baker', () => {
  // Bayer dither density monotonicity
  let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      if (bayerDitherMask(x, y, 0)) c0++;
      if (bayerDitherMask(x, y, 1)) c1++;
      if (bayerDitherMask(x, y, 2)) c2++;
      if (bayerDitherMask(x, y, 3)) c3++;
      if (bayerDitherMask(x, y, 4)) c4++;
    }
  }
  assert.equal(c0, 0);
  assert.equal(c1, 4);
  assert.equal(c2, 8);
  assert.equal(c3, 12);
  assert.equal(c4, 16);

  // Multi-layer doc + X-mirror + undo/redo + flood fill + onion skin
  const doc = createFlipnoteDoc({ size: 64, frames: 3, fps: 8, projection: 'face' });
  assert.equal(doc.frames.length, 3);
  assert.equal(doc.frames[0].layers.length, FORGE_LIMITS.maxFlipLayers);

  flipPushHistory(doc);
  flipDrawBrush(doc, {
    frame: 0,
    layer: 1,
    brush: 'pen',
    color: '#ff5983',
    brushSize: 2,
    x0: 10,
    y0: 20,
    x1: 14,
    y1: 20,
    mirrorX: true,
  });
  const inkAfter = doc.frames[0].layers[1];
  const leftAlpha = inkAfter[(20 * 64 + 10) * 4 + 3];
  const mirrorAlpha = inkAfter[(20 * 64 + (63 - 10)) * 4 + 3];
  assert.equal(leftAlpha, 255);
  assert.equal(mirrorAlpha, 255, 'mirrorX must mirror across X axis');

  assert.equal(flipUndo(doc), true);
  assert.equal(doc.frames[0].layers[1][(20 * 64 + 10) * 4 + 3], 0);
  assert.equal(flipRedo(doc), true);
  assert.equal(doc.frames[0].layers[1][(20 * 64 + 10) * 4 + 3], 255);

  // Flood fill on Fill layer (0)
  doc.activeLayer = 0;
  flipFloodFill(doc, 2, 2, '#41d9f2', 4);
  const comp0 = compositeFlipnoteFrame(doc, 0);
  assert.equal(comp0[(2 * 64 + 2) * 4 + 3], 255);
  // Ink layer stays composited over Fill layer at (10, 20)
  assert.equal(comp0[(20 * 64 + 10) * 4], 0xff);

  // Onion skin on frame 1 shows previous frame 0 tint
  const onion1 = compositeFlipnoteOnion(doc, 1);
  let nonZeroOnion = 0;
  for (let i = 3; i < onion1.length; i += 4) if (onion1[i] > 0) nonZeroOnion++;
  assert.ok(nonZeroOnion > 0, 'onion skin should show ghost of adjacent frame');

  // Horizontal strip pack & PNG bake
  const defDoc = makeDefaultFlipnote('mochi', 64);
  const packed = packFlipnoteStrip(defDoc);
  assert.equal(packed.width, 64 * 4);
  assert.equal(packed.height, 64);
  const baked = bakeFlipnoteStrip(defDoc);
  assert.ok(baked.src.indexOf('data:image/png;base64,') === 0);
  assert.ok(baked.bytes > 64 && baked.bytes <= FORGE_LIMITS.maxFlipBytes);
  const rawPng = Buffer.from(baked.src.slice('data:image/png;base64,'.length), 'base64');
  assert.deepEqual(Array.from(rawPng.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('showcase Mochi creature & starters invariants: village gets Mochi; quest=23 objs; platformer=0 assets', () => {
  const mochiEn = makeShowcaseCreature('en');
  const mochiZh = makeShowcaseCreature('zh-CN');
  assert.equal(mochiEn.kind, 'creature');
  assert.equal(mochiEn.name, 'Mochi');
  assert.equal(mochiZh.name, '团子精灵');
  assert.equal(mochiEn.creature.v, 1);
  assert.equal(mochiEn.creature.clay.preset, 'chibi');
  assert.equal(mochiEn.creature.rig.preset, 'biped');
  assert.equal(mochiEn.creature.flipnote.frames, 4);
  assert.ok(JSON.stringify(mochiEn).length <= FORGE_LIMITS.maxCreatureBytes);

  const village = makeProject('village', 'en');
  const creatureAsset = village.assets.find(a => a.kind === 'creature');
  assert.ok(creatureAsset, 'village starter must include Mochi creature asset');
  const creatureObj = village.scenes[0].objects.find(o => o.kind === 'creature');
  assert.ok(creatureObj, 'village starter must place Mochi creature companion in scene 0');
  assert.equal(creatureObj.assetId, creatureAsset.id);

  // Strict regression invariants
  const quest = makeProject('quest', 'en');
  assert.equal(quest.scenes[0].objects.length, 23, 'quest scene 0 must remain 23 objects');
  const platformer = makeProject('platformer', 'en');
  assert.equal(platformer.assets.length, 0, 'platformer must remain 0 assets');
});

test('creature-forge: rig presets, normalized skin weights, clay projections, and headless studio lifecycle', () => {
  assert.deepEqual(FORGE_TABS, ['sculpt', 'flipnote', 'rig', 'mocap']);

  for (let i = 0; i < RIG_PRESETS.length; i++) {
    const bones = buildFallbackRigPreset(RIG_PRESETS[i]);
    assert.ok(bones.length >= FORGE_LIMITS.minBones && bones.length <= FORGE_LIMITS.maxBones);
    assert.equal(bones[0].parent, -1);
  }

  for (let i = 0; i < CLAY_STARTERS.length; i++) {
    const proj = FLIP_PROJECTIONS[i % FLIP_PROJECTIONS.length];
    const mesh = buildFallbackClayMesh({
      preset: CLAY_STARTERS[i],
      color: '#61dff3',
      strokes: [
        { tool: CLAY_TOOLS[i % CLAY_TOOLS.length], stamp: CLAY_STAMPS[i % CLAY_STAMPS.length], x: 0.2, y: 0.9, z: 0.3, size: 0.2, strength: 0.5, color: '#ffca76', mirrorX: true },
      ],
    }, proj);
    const vc = mesh.positions.length / 3;
    assert.ok(vc > 50 && vc <= FORGE_LIMITS.maxClayVertices);
    assert.equal(mesh.uvs.length, vc * 2);
    assert.equal(mesh.uvMask.length, vc);

    const bones = buildFallbackRigPreset('biped');
    const weights = computeFallbackSkinWeights(mesh.positions, bones);
    assert.equal(weights.skinIndex.length, vc * 4);
    assert.equal(weights.skinWeight.length, vc * 4);
    for (let v = 0; v < vc; v++) {
      const sum = weights.skinWeight[v * 4] + weights.skinWeight[v * 4 + 1] + weights.skinWeight[v * 4 + 2] + weights.skinWeight[v * 4 + 3];
      assert.ok(Math.abs(sum - 1) < 1e-4, 'skin weights must normalize to 1.0');
    }
  }

  // Headless openCreatureForge + initCreatureForgeDeps smoke test
  initCreatureForgeDeps({});
  let saved = null;
  const handle = openCreatureForge({
    container: null,
    onSave(asset) { saved = asset; },
  });
  const built = handle.getAsset();
  assert.equal(built.kind, 'creature');
  assert.equal(built.creature.v, 1);
  assert.ok(CLIP_SLOTS.length === 4 && FLIP_EXPRESSIONS.length === 5 && FLIP_BRUSHES.length === 6);
  handle.destroy();
  assert.equal(saved, null);
});

test('Chrome 61 & RedNote lint: creatureForgeCss, flipnoteCss, and forge JS sources have zero hazards', () => {
  const combinedCss = creatureForgeCss + '\n' + flipnoteCss;
  assert.equal(/#[0-9a-fA-F]{8}\b|(:|,|\s)#[0-9a-fA-F]{4}\b/.test(combinedCss), false, 'no 4/8-digit hex alpha colors');
  assert.equal(/\binset\s*:/.test(combinedCss), false, 'no inset: shorthand');
  assert.equal(/\b\d+(?:dvh|svh|lvh)\b/.test(combinedCss), false, 'no dvh/svh/lvh units');
  assert.equal(/:(?:is|where|has)\s*\(/.test(combinedCss), false, 'no :is/:where/:has selectors');
  assert.equal(/\baspect-ratio\s*:/.test(combinedCss), false, 'no aspect-ratio');
  assert.equal(/\b(?:min|max|clamp)\s*\(/.test(combinedCss), false, 'no CSS min()/max()/clamp()');

  // Verify zero flex gap across all rules in creatureForgeCss + flipnoteCss
  const ruleBlocks = combinedCss.match(/\{[^{}]*\}/g) || [];
  for (let i = 0; i < ruleBlocks.length; i++) {
    const body = ruleBlocks[i];
    if (/display\s*:\s*(?:inline-)?flex\b/.test(body)) {
      assert.equal(/(?:^|[;\s])gap\s*:/.test(body), false, 'flex gap is banned in Chrome 61: ' + body);
    }
  }

  // Scan JS source files in src/forge/*.js + src/i18n/forge.js
  const forgeFiles = [
    'src/forge/creature-forge.js',
    'src/forge/flipnote-canvas.js',
    'src/i18n/forge.js',
  ];
  for (let i = 0; i < forgeFiles.length; i++) {
    const rel = forgeFiles[i];
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const tok = tokenizeJs(raw);
    const code = tok.code;
    const noComments = tok.noComments;

    assert.equal(/<form\b/i.test(noComments), false, rel + ': <form> is banned');
    assert.equal(/https?:\/\//i.test(noComments), false, rel + ': http(s):// URL literal is banned');
    assert.equal(/\bOffscreenCanvas\b/.test(code), false, rel + ': OffscreenCanvas is banned');
    assert.equal(/\benumerateDevices\b/.test(code), false, rel + ': enumerateDevices is banned');
    assert.equal(/\bfetch\s*\(|\bXMLHttpRequest\b/.test(code), false, rel + ': network API is banned');
    assert.equal(/\beval\s*\(|\bnew\s+Function\b/.test(code), false, rel + ': eval/Function is banned');
    assert.equal(/\?\.|\?\?/.test(code), false, rel + ': optional chaining / nullish coalescing banned');
    assert.equal(/\.at\s*\(|\.replaceAll\s*\(|\bObject\.fromEntries\b|\bglobalThis\b|\bstructuredClone\b/.test(code), false, rel + ': ES2019+ API banned');
    assert.deepEqual(findBannedTerms(tok.strings), [], rel + ': banned moderation term found');
  }
});

test('Step 4b regression: custom Flipnote strip hydration & byte-exact preservation on creature re-open', () => {
  const customDoc = createFlipnoteDoc({ size: 64, frames: 4, fps: 8, projection: 'face' });
  flipDrawBrush(customDoc, {
    frame: 0,
    layer: 1,
    brush: 'pen',
    color: '#41d9f2',
    brushSize: 1,
    x0: 12,
    y0: 18,
    x1: 12,
    y1: 18,
  });
  flipDrawBrush(customDoc, {
    frame: 2,
    layer: 1,
    brush: 'pen',
    color: '#ff5983',
    brushSize: 1,
    x0: 40,
    y0: 30,
    x1: 40,
    y1: 30,
  });
  const customFlip = bakeFlipnoteStrip(customDoc);

  // Sync PNG decode + hydration recovers custom pixels across frames
  const png = decodePngRgbaSync(customFlip.src);
  assert.ok(png && png.width === 256 && png.height === 64);
  const hydrated = hydrateFlipnoteDocFromStrip(customFlip);
  assert.ok(hydrated && hydrated.hydratedFromStrip === true);
  assert.equal(hydrated.frames.length, 4);
  const f0 = compositeFlipnoteFrame(hydrated, 0);
  const f2 = compositeFlipnoteFrame(hydrated, 2);
  assert.equal(f0[(18 * 64 + 12) * 4], 0x41);
  assert.equal(f0[(18 * 64 + 12) * 4 + 3], 255);
  assert.equal(f2[(30 * 64 + 40) * 4], 0xff);
  assert.equal(f2[(30 * 64 + 40) * 4 + 3], 255);

  // Headless mountFlipnoteCanvas preserves custom src untouched when clean
  const padHandle = mountFlipnoteCanvas(null, { initialFlipnote: customFlip, projection: 'wrap' });
  assert.equal(padHandle.isDirty(), false);
  const cleanBake = padHandle.bake();
  assert.equal(cleanBake.src, customFlip.src);
  assert.equal(cleanBake.projection, 'wrap');
  padHandle.destroy();

  // Re-opening an existing creature in Creature Forge and saving without Flipnote edits preserves custom art
  const baseAsset = makeShowcaseCreature('en');
  baseAsset.creature.flipnote = Object.assign({}, customFlip);
  const forge = openCreatureForge({ container: null, asset: baseAsset });
  const saved = forge.save();
  assert.equal(saved.creature.flipnote.src, customFlip.src);

  // Drawing a new stroke onto hydrated doc keeps original custom pixels + new stroke
  flipDrawBrush(hydrated, {
    frame: 0,
    layer: 1,
    brush: 'pen',
    color: '#ffe066',
    brushSize: 1,
    x0: 50,
    y0: 50,
    x1: 50,
    y1: 50,
  });
  const editedComp0 = compositeFlipnoteFrame(hydrated, 0);
  assert.equal(editedComp0[(18 * 64 + 12) * 4], 0x41, 'original cyan pixel must remain intact');
  assert.equal(editedComp0[(50 * 64 + 50) * 4], 0xff, 'newly drawn yellow pixel must be present');
});

test('Step 4b regression: Sculpt brush size radius scaling, lockstep Undo/Redo, Mocap envelope, and temp RAM purge', () => {
  // 1. Brush size -> SDF radius monotonicity & voxel reach
  assert.ok(brushSizeToRadius(0.10) < brushSizeToRadius(0.25));
  assert.ok(brushSizeToRadius(0.25) < brushSizeToRadius(0.55));

  const fSmall = openCreatureForge({ container: null, clayEngine });
  const rSmall = fSmall.applySculptStroke({ tool: 'add', pos: [0, 0.4, 0.52], size: 0.10, strength: 0.85, mirrorX: false });
  fSmall.destroy();

  const fLarge = openCreatureForge({ container: null, clayEngine });
  const rLarge = fLarge.applySculptStroke({ tool: 'add', pos: [0, 0.4, 0.52], size: 0.52, strength: 0.85, mirrorX: false });
  fLarge.destroy();

  assert.equal(rSmall.changed, true);
  assert.equal(rLarge.changed, true);
  assert.ok(rLarge.affectedVoxels > rSmall.affectedVoxels * 2, 'larger brush size must affect significantly more SDF voxels');

  // 2. Sculpt 2 strokes -> Undo 1 -> Save keeps stroke 1 in both clay.strokes and clay.data; Redo restores stroke 2
  const mem = createMemoryManager({ tier: 'low' });
  assert.equal(mem.getStats().usedBytes, 0);

  const forge = openCreatureForge({ container: null, clayEngine, memoryManager: mem });
  assert.ok(mem.getStats().usedBytes > 0, 'temp:forge-preview lease must register preview bytes');
  assert.equal(mem.getStats().entries, 1);

  const s1 = forge.applySculptStroke({ tool: 'add', pos: [0.28, 0.42, 0.45], size: 0.26, strength: 0.85 });
  assert.equal(s1.changed, true);
  assert.equal(mem.getStats().entries, 1, 'updating preview mesh must update temp:forge-preview in place');
  const afterS1 = forge.getAsset();
  assert.equal(afterS1.creature.clay.strokes.length, 1);
  assert.ok(typeof afterS1.creature.clay.data === 'string' && afterS1.creature.clay.data.length > 20);

  const s2 = forge.applySculptStroke({ tool: 'carve', pos: [0, 0.1, 0.52], size: 0.30, strength: 0.9, mirrorX: false });
  assert.equal(s2.changed, true);
  const afterS2 = forge.getAsset();
  assert.equal(afterS2.creature.clay.strokes.length, 2);
  assert.notEqual(afterS2.creature.clay.data, afterS1.creature.clay.data);

  // Undo once -> must revert SDF field AND strokes back to S1
  assert.equal(forge.undo(), true);
  const undoneOnce = forge.getAsset();
  assert.equal(undoneOnce.creature.clay.strokes.length, 1);
  assert.equal(undoneOnce.creature.clay.data, afterS1.creature.clay.data);

  // Redo once -> must restore S2
  assert.equal(forge.redo(), true);
  const redone = forge.getAsset();
  assert.equal(redone.creature.clay.strokes.length, 2);
  assert.equal(redone.creature.clay.data, afterS2.creature.clay.data);

  // Undo twice -> 0 strokes, clean preset without clay.data bloat, then destroy purges temp RAM to 0
  assert.equal(forge.undo(), true);
  assert.equal(forge.undo(), true);
  assert.equal(forge.undo(), false);
  const cleanAgain = forge.getAsset();
  assert.equal(cleanAgain.creature.clay.strokes.length, 0);
  assert.equal(Boolean(cleanAgain.creature.clay.data), false);

  forge.destroy();
  assert.equal(mem.getStats().usedBytes, 0, 'destroy() must purge temp:forge-preview back to 0 bytes');
  assert.equal(mem.getStats().entries, 0);

  // 3. Mocap onPose envelope unwrapping
  const env = unwrapMocapPoseEvent({
    tracking: { headYaw: 0.42, headPitch: -0.31, mouthOpen: 0.72, expression: 'talk' },
    pose: [[0.1, 0.2, 0]],
    expression: 'happy',
    source: 'camera',
  });
  assert.equal(env.nx, 0.42);
  assert.equal(env.ny, -0.31);
  assert.equal(env.boost, true);
  assert.equal(env.expression, 'happy');
  assert.deepEqual(env.pose, [[0.1, 0.2, 0]]);
  assert.equal(env.source, 'camera');

  const flat = unwrapMocapPoseEvent({ headYaw: -0.2, headPitch: 0.15, mouthOpen: 0.1, expression: 'blink' });
  assert.equal(flat.nx, -0.2);
  assert.equal(flat.ny, 0.15);
  assert.equal(flat.boost, false);
  assert.equal(flat.expression, 'blink');
  assert.equal(flat.pose, null);
});
