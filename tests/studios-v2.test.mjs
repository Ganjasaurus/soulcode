import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildSync } from 'esbuild';

import {
  KINDS,
  STARTER_IDS,
  SFX_IDS,
  MUSIC_THEMES,
  SONG_INSTRUMENTS,
  SONG_SCALES,
  VOXEL_STAMPS,
  LIMITS,
  SLICE_APIS,
  BANNED_MODERATION_TERMS,
  createRegisteredSoundPlayer,
  getRegisteredStarters,
} from '../src/contracts.js';

import * as artMod from '../src/art.js';
import * as pixelsMod from '../src/pixels.js';
import * as spriteStudioMod from '../src/sprite-studio.js';
import * as voxelMod from '../src/voxel-studio.js';
import * as audioMod from '../src/audio-synth.js';
import * as startersMod from '../src/starters.js';
import { DICT as studiosDict } from '../src/i18n/studios.js';
import { Simulation } from '../src/simulation.js';

const STUDIOS_FILES = [
  'src/art.js',
  'src/pixels.js',
  'src/sprite-studio.js',
  'src/voxel-studio.js',
  'src/audio-synth.js',
  'src/starters.js',
  'src/i18n/studios.js',
];

test('SLICE_APIS.studios exports and DI registries match contracts.js', () => {
  for (const name of SLICE_APIS.studios.art) assert.ok(name in artMod, `art.js missing ${name}`);
  for (const name of SLICE_APIS.studios.pixels) assert.ok(name in pixelsMod, `pixels.js missing ${name}`);
  for (const name of SLICE_APIS.studios.spriteStudio) assert.ok(name in spriteStudioMod, `sprite-studio.js missing ${name}`);
  for (const name of SLICE_APIS.studios.voxelStudio) assert.ok(name in voxelMod, `voxel-studio.js missing ${name}`);
  for (const name of SLICE_APIS.studios.audioSynth) assert.ok(name in audioMod, `audio-synth.js missing ${name}`);
  for (const name of SLICE_APIS.studios.starters) assert.ok(name in startersMod, `starters.js missing ${name}`);

  const player = createRegisteredSoundPlayer();
  assert.ok(player && typeof player.playSfx === 'function' && typeof player.startMusic === 'function');
  player.destroy();

  const regStarters = getRegisteredStarters();
  assert.ok(regStarters && regStarters.TEMPLATES.length === 16 && typeof regStarters.makeProject === 'function');
});

test('art.js covers all 44 KINDS with zero URL literals and valid SVG/Canvas output', () => {
  assert.equal(KINDS.length, 44);
  for (const kind of KINDS) {
    const svg = artMod.art(kind, '#45d9f2');
    assert.ok(svg.startsWith('<svg viewBox="0 0 80 80"'), `invalid svg start for ${kind}`);
    assert.ok(svg.endsWith('</svg>'), `invalid svg end for ${kind}`);
    assert.ok(!/https?:\/\//i.test(svg), `URL literal leaked in art(${kind})`);
    assert.ok(!/xmlns/i.test(svg), `xmlns leaked in art(${kind})`);

    const fallbackCanvas = artMod.artCanvas(kind, '#45d9f2', 96);
    assert.equal(fallbackCanvas.width, 96);
    assert.equal(fallbackCanvas.height, 96);
  }
  assert.equal(artMod.esc('<a&"b\'>'), '&lt;a&amp;&quot;b&#39;&gt;');
  for (const ic of ['voxel', 'mirror', 'onion', 'drum', 'sword', 'shield', 'key', 'chest', 'fruit', 'home']) {
    const s = artMod.icon(ic);
    assert.ok(s.includes('<path d="') && !/https?:\/\//i.test(s));
  }
});

test('pixels.js supports X-symmetry, H/V flips, onion skinning, and 1..8 frame strip round-trips', () => {
  const { PixelSurface, rgba, rgbaToHex, packHorizontalStrip, unpackHorizontalStrip, tintOnionSkin } = pixelsMod;
  const surf = new PixelSurface(16, 16);
  surf.pixelSym(2, 5, rgba('#ff8065'), 1, true);
  assert.deepEqual(surf.getPixel(2, 5), [255, 128, 101, 255]);
  assert.deepEqual(surf.getPixel(13, 5), [255, 128, 101, 255]);
  assert.equal(rgbaToHex(surf.getPixel(2, 5)), '#ff8065');

  const f1 = new PixelSurface(16, 16);
  f1.pixel(1, 2, rgba('#41d9f2'));
  f1.flipHorizontal();
  assert.equal(f1.getPixel(14, 2)[3], 255);
  assert.equal(f1.getPixel(1, 2)[3], 0);
  f1.flipVertical();
  assert.equal(f1.getPixel(14, 13)[3], 255);

  const frames = Array.from({ length: 6 }, (_, idx) => {
    const f = new PixelSurface(16, 16);
    f.pixel(idx + 1, idx + 2, [10 * (idx + 1), 120, 220, 255]);
    return f;
  });
  const strip = packHorizontalStrip(frames);
  assert.equal(strip.width, 16 * 6);
  assert.equal(strip.height, 16);

  const unpacked = unpackHorizontalStrip(strip, 6);
  assert.equal(unpacked.length, 6);
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(unpacked[i].data, frames[i].data);
  }

  const tinted = tintOnionSkin(frames[0], 255, 100, 140, 80);
  assert.equal(tinted[(2 * 16 + 1) * 4 + 3], 80);
  assert.equal(tinted[3], 0);
});

test('voxel-studio.js encodes 10x10x10 stamps under 2 KB and picks 3D voxel faces accurately', () => {
  assert.equal(VOXEL_STAMPS.length, 6);
  for (const stampId of VOXEL_STAMPS) {
    const vox = voxelMod.makeVoxelStamp(stampId);
    const json = JSON.stringify(vox);
    assert.ok(json.length < LIMITS.voxelBytes, `stamp ${stampId} exceeded 2 KB: ${json.length}`);
    assert.equal(vox.v, 1);
    assert.equal(vox.s, 10);
    assert.ok(vox.pal.length >= 1 && vox.pal.length <= LIMITS.voxelPaletteMax);

    const cells = voxelMod.decodeVoxelCells(vox.cells, 10);
    assert.equal(cells.length, 1000);
    let nonZero = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] > 0) {
        nonZero++;
        assert.ok(cells[i] <= vox.pal.length);
      }
    }
    assert.ok(nonZero > 10, `stamp ${stampId} should have solid voxels`);
    assert.equal(voxelMod.encodeVoxelCells(cells), vox.cells);
  }

  // Raycast solid voxel near pivot (4,3,4) + empty floor plane
  const testCells = new Uint8Array(1000);
  testCells[4 + 3 * 10 + 4 * 100] = 1;
  const voxHit = voxelMod.pickVoxel(testCells, 10, 210, 162, 420, 290, 0.65, 0.5, 1, 9);
  assert.ok(voxHit && voxHit.kind === 'voxel', 'expected ray hit on solid voxel');
  assert.equal(voxHit.x, 4);
  assert.equal(voxHit.y, 3);
  assert.equal(voxHit.z, 4);

  const emptyCells = new Uint8Array(1000);
  const planeHit = voxelMod.pickVoxel(emptyCells, 10, 210, 205, 420, 290, 0.65, 0.5, 1, 9);
  assert.ok(planeHit && planeHit.kind === 'plane' && planeHit.y === 0, 'expected ray hit on y=0 floor plane');
});

test('audio-synth.js synthesizes all 23 SFX, 6 themes, and valid offline RIFF WAV bytes', () => {
  assert.equal(SFX_IDS.length, 23);
  assert.equal(MUSIC_THEMES.length, 6);

  for (const theme of MUSIC_THEMES) {
    const song = audioMod.makeDefaultSong(theme);
    assert.ok(JSON.stringify(song).length < LIMITS.songBytes);
    assert.ok(SONG_INSTRUMENTS.includes(song.inst));
    assert.ok(SONG_SCALES.includes(song.scale));
  }

  for (const inst of SONG_INSTRUMENTS) {
    const song = Object.assign(audioMod.makeDefaultSong('meadow'), { inst });
    const wav = audioMod.songToWavBytes(song, { loops: 1 });
    assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
    assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
    assert.ok(wav.byteLength > 10000);
    // Confirm non-silent PCM samples exist
    const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    let maxSample = 0;
    for (let off = 44; off < wav.byteLength; off += 2) {
      const a = Math.abs(dv.getInt16(off, true));
      if (a > maxSample) maxSample = a;
    }
    assert.ok(maxSample > 2000, `expected audible waveform for ${inst}`);
  }

  // Headless mock AudioContext verification for all 22 SFX presets
  const param = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  let startedNodes = 0;
  const prevWin = global.window;
  global.window = {
    AudioContext: class MockAudioContext {
      constructor() {
        this.state = 'running';
        this.currentTime = 0.5;
        this.sampleRate = 24000;
        this.destination = {};
      }
      resume() { return Promise.resolve(); }
      suspend() { return Promise.resolve(); }
      createGain() { return { gain: param(), connect() {} }; }
      createOscillator() {
        return {
          type: 'sine',
          frequency: param(),
          connect() {},
          start() { startedNodes++; },
          stop() {},
        };
      }
      createBiquadFilter() { return { type: 'lowpass', frequency: param(), Q: param(), connect() {} }; }
      createBuffer(_ch, len, rate) {
        const arr = new Float32Array(len);
        return { sampleRate: rate, getChannelData: () => arr };
      }
      createBufferSource() {
        return {
          buffer: null,
          playbackRate: param(),
          connect() {},
          start() { startedNodes++; },
          stop() {},
        };
      }
    },
  };
  try {
    const player = audioMod.createSoundPlayer();
    for (const sfxId of SFX_IDS) {
      const before = startedNodes;
      const ok = player.playSfx(sfxId, { tier: 4 });
      assert.equal(ok, true, `playSfx(${sfxId}) should return true`);
      assert.ok(startedNodes > before, `playSfx(${sfxId}) should schedule audio nodes`);
    }
    assert.equal(player.startMusic('theme:meadow'), true);
    player.setMuted(true);
    assert.equal(player.isMuted(), true);
    assert.equal(player.playSfx('jump'), false);
    player.destroy();
  } finally {
    global.window = prevWin;
  }
});

test('starters.js builds all 16 bilingual starters and preserves all v1 regression invariants', () => {
  assert.deepEqual(startersMod.TEMPLATES.map((t) => t.id), [...STARTER_IDS]);

  for (const id of STARTER_IDS) {
    const enProj = startersMod.makeProject(id, 'en');
    const zhProj = startersMod.makeProject(id, 'zh-CN');
    assert.equal(enProj.format, 'soulcode');
    assert.equal(enProj.version, 2);
    assert.equal(enProj.genre, id);
    if (id === 'petcare') {
      assert.deepEqual(enProj.world, { backdropAssetId: '', style: 'watercolor' }, 'petcare starter uses watercolor look');
    } else if (id === 'platformer') {
      assert.deepEqual(enProj.world, { backdropAssetId: '', style: 'retro64', styleParams: { pixelScale: 2, contrast: 1.08, outline: 0.35 } }, 'platformer starter uses 8-bit retro64 look');
    } else if (id === 'arcane') {
      assert.deepEqual(enProj.world, { backdropAssetId: '', skybox: 'aurora', hurt: 'knockback' }, 'arcane starter uses aurora skybox and knockback');
    } else if (id === 'grandprix') {
      assert.deepEqual(enProj.world, { backdropAssetId: '', skybox: 'sunset' }, 'grandprix starter uses sunset skybox');
    } else if (id === 'planetfolk') {
      assert.deepEqual(enProj.world, { backdropAssetId: '', skybox: 'nebula' }, 'planetfolk starter uses cosmic nebula skybox');
    } else {
      assert.deepEqual(enProj.world, { backdropAssetId: '' }, `sparse world required for ${id}`);
    }
    assert.ok(enProj.scenes.length >= 1);
    assert.ok(enProj.scenes[0].objects.length >= 1);
    assert.notEqual(enProj.scenes[0].name, zhProj.scenes[0].name, `${id} scene name must localize`);
  }

  // Exact regression guards for Playwright & Node baseline suites
  const quest = startersMod.makeProject('quest', 'en');
  assert.equal(quest.scenes[0].objects.length, 23, 'Crystal Quest scene 0 must keep exact 23 objects');
  assert.equal(quest.scenes[1].objects.filter((o) => o.kind === 'crystal').length, 3);

  const story = startersMod.makeProject('story', 'en');
  assert.equal(story.music, null, 'The Moon Door must keep music: null');
  assert.equal(story.scenes[0].story.title, 'The Moon Door');
  assert.equal(story.rules.targetScore, 0);

  const village = startersMod.makeProject('village', 'zh-CN');
  assert.equal(village.assets.length, 2);
  assert.equal(village.assets[0].kind, 'voxel');
  assert.ok(JSON.stringify(village.assets[0].voxel).length < LIMITS.voxelBytes);
  assert.equal(village.assets[1].kind, 'creature');
  assert.equal(village.assets[1].name, '团子精灵');

  // Sky Steps platformer traversability check (matches tests/world.test.mjs:21)
  const plat = startersMod.makeProject('platformer', 'en');
  assert.equal(plat.scenes[0].map.width, 40);
  assert.equal(plat.camera.preset, 'side');
  const sim = new Simulation(plat);
  const steps = (n, input = {}) => { for (let i = 0; i < n; i++) sim.update(1 / 60, input); };
  const go = (x, jump = false) => {
    let n = 0;
    while (Math.abs(sim.player.x - x) > 0.08 && n++ < 600 && !sim.lost && !sim.won) {
      sim.update(1 / 60, { right: sim.player.x < x, left: sim.player.x > x, action: jump });
    }
    assert.ok(n < 600, `platformer route stuck heading to ${x}`);
  };
  go(-12); steps(60, { action: true }); steps(1);
  go(-10.5); go(-7, true); steps(50);
  go(-6.2); go(-4, true); steps(50);
  go(-1); steps(40);
  go(1.7); go(5.8, true); steps(60);
  go(10.5); go(13, true); steps(60);
  go(17);
  assert.equal(sim.won, true);
  assert.equal(sim.score, 4);
  assert.equal(sim.lives, 3);
});

test('i18n/studios.js parity, call-site coverage, Chrome 61 esbuild target, and RedNote static rules pass', () => {
  const enKeys = Object.keys(studiosDict.en).sort();
  const zhKeys = Object.keys(studiosDict['zh-CN']).sort();
  assert.deepEqual(enKeys, zhKeys, 'en and zh-CN must have identical key sets');

  for (const k of enKeys) {
    assert.ok(studiosDict.en[k].trim().length > 0, `empty en value for ${k}`);
    assert.ok(studiosDict['zh-CN'][k].trim().length > 0, `empty zh-CN value for ${k}`);
  }

  for (const sfx of SFX_IDS) assert.ok(`create.sfx.${sfx}` in studiosDict.en, `missing sfx i18n ${sfx}`);
  for (const th of MUSIC_THEMES) assert.ok(`create.music.${th}` in studiosDict.en, `missing music i18n ${th}`);
  for (const st of VOXEL_STAMPS) assert.ok(`create.voxel.stamp.${st}` in studiosDict.en, `missing stamp i18n ${st}`);
  for (const tp of STARTER_IDS) {
    assert.ok(`starter.${tp}.name` in studiosDict.en, `missing starter name ${tp}`);
    assert.ok(`starter.${tp}.tag` in studiosDict.en, `missing starter tag ${tp}`);
  }

  // Scan all owned source files for RedNote/Chrome 61 hazards, banned moderation words & missing tr()/t() keys
  const keyCallRe = /\b(?:tr|t)\(\s*['"]((?:create|starter)\.[a-zA-Z0-9_.]+)['"]/g;

  for (const rel of STUDIOS_FILES) {
    const full = resolve(process.cwd(), rel);
    const src = readFileSync(full, 'utf8');

    assert.ok(!/https?:\/\//i.test(src), `${rel} contains external http(s):// URL literal`);
    assert.ok(!/<form\b/i.test(src), `${rel} contains forbidden <form> tag`);
    assert.ok(!/\bfetch\s*\(/.test(src), `${rel} contains forbidden fetch()`);
    assert.ok(!/\bXMLHttpRequest\b/.test(src), `${rel} contains forbidden XMLHttpRequest`);
    assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(/.test(src), `${rel} contains dynamic code eval/Function`);
    assert.ok(!/\.replaceAll\s*\(/.test(src), `${rel} contains Chrome 85+ .replaceAll()`);
    assert.ok(!/\bObject\.fromEntries\s*\(/.test(src), `${rel} contains Chrome 73+ Object.fromEntries()`);
    assert.ok(!/\bqueueMicrotask\s*\(/.test(src), `${rel} contains Chrome 71+ queueMicrotask()`);
    assert.ok(!/\bglobalThis\b/.test(src), `${rel} contains Chrome 71+ globalThis`);
    assert.ok(!/\.download\s*=/.test(src), `${rel} contains programmatic .download assignment`);
    assert.ok(!/#[0-9a-fA-F]{8}\b/.test(src), `${rel} contains Chrome 62+ 8-digit hex color`);

    for (const term of BANNED_MODERATION_TERMS) {
      const re = /^[A-Za-z ]+$/.test(term)
        ? new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}\\b`, 'i')
        : new RegExp(term);
      assert.ok(!re.test(src), `${rel} contains banned moderation term "${term}"`);
    }

    let m;
    while ((m = keyCallRe.exec(src)) !== null) {
      assert.ok(m[1] in studiosDict.en, `${rel} references missing studios i18n key "${m[1]}"`);
    }
  }

  // Verify clean Chrome 61 / ES2017 esbuild lowering across all studios modules
  const result = buildSync({
    entryPoints: STUDIOS_FILES,
    bundle: true,
    write: false,
    outdir: 'out-check',
    format: 'iife',
    target: ['es2017', 'chrome61'],
  });
  assert.equal(result.outputFiles.length, STUDIOS_FILES.length);
  for (const out of result.outputFiles) {
    assert.ok(!/https?:\/\//i.test(out.text), `compiled ${out.path} leaked http(s)://`);
  }
});
