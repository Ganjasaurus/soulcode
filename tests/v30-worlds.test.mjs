import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  KINDS,
  BEHAVIOR_IDS,
  STARTER_IDS,
  WORLD_SHAPES,
  TERRAIN_BRUSH_TOOLS,
  SKYBOX_PRESETS,
  CONTROL_LAYOUTS,
  SPELL_ELEMENTS,
} from '../src/contracts.js';
import {
  CHUNK_SIZE,
  worldNoise2D,
  fbm2D,
  worldNoise3D,
  fbm3D,
  baseHeightAt,
  baseBiomeAt,
  packInt16,
  unpackInt16,
  packUint8,
  unpackUint8,
  ChunkStore,
  dirToFaceUV,
  faceUVToDir,
  PlanetField,
  planetStep,
  expMapFlatToPlanet,
} from '../src/world-geo.js';
import { TerrainIndex, normalizeMap } from '../src/terrain.js';
import { makeProject, validateProject, object } from '../src/model.js';
import { Simulation } from '../src/simulation.js';
import { TEMPLATES, makeProject as makeStarterProject } from '../src/starters.js';
import * as THREE from 'three';
import { SkyDome } from '../src/sky.js';
import { buildClayMeshData, createClayVolume } from '../src/forge/clay-engine.js';
import { buildCroguelHandGeometry } from '../src/croguel-hands.js';
import { buildViewmodelGroup, setViewmodelCustomHand, disposeViewmodel } from '../src/models3d.js';
import { buildBakedAvatarGeometry, getBakedAvatarPivots, hasBakedAvatarKind } from '../src/baked-avatars.js';
import { makeDefaultFlipnote } from '../src/forge/flipnote-canvas.js';
import { createMocapEngine } from '../src/forge/mocap-engine.js';
import { buildFallbackRigPreset } from '../src/forge/creature-forge.js';

test('v3.0 world-geo: deterministic noise, packed arrays, negative ChunkStore seams, and PlanetField pole-free math', () => {
  assert.equal(CHUNK_SIZE, 16);
  // Deterministic 2D/3D noise without floating anomalies
  assert.equal(worldNoise2D(-17.25, 42.5, 1337), worldNoise2D(-17.25, 42.5, 1337));
  assert.equal(worldNoise3D(0.5, -0.7, 0.25, 99), worldNoise3D(0.5, -0.7, 0.25, 99));
  assert.ok(Number.isFinite(fbm2D(-250, 310, 4201, 4)));
  assert.ok(Number.isFinite(fbm3D(0.3, 0.7, -0.5, 4201, 3)));

  // Packed Int16 + Uint8 round-trips
  const i16 = new Int16Array([-32000, -512, 0, 0, 0, 0, 256, 12345]);
  const u8 = new Uint8Array([0, 0, 0, 0, 0, 3, 5, 5, 5, 12]);
  assert.deepEqual(Array.from(unpackInt16(packInt16(i16), i16.length)), Array.from(i16));
  assert.deepEqual(Array.from(unpackUint8(packUint8(u8), u8.length)), Array.from(u8));

  // ChunkStore negative coordinates & border dirty marking
  const infMap = {
    worldShape: 'infinite',
    seed: 4201,
    tileset: 'grass',
    hills: { amp: 3.5, freq: 0.04, octaves: 3, flatRadius: 6 },
    chunks: {},
  };
  assert.equal(baseHeightAt(infMap, 0, 0), 0, 'spawn flatRadius keeps origin flat');
  assert.equal(baseBiomeAt(infMap, 0, 0), 'grass');
  const cs = new ChunkStore(infMap);
  const sculptRes = cs.sculpt(-16, -16, { tool: 'raise', radius: 1.8, strength: 0.8 });
  assert.equal(sculptRes.dirty, true);
  assert.ok(sculptRes.dirtyChunks.includes('-1,-1'), 'sculpt at (-16,-16) marks chunk (-1,-1)');
  assert.ok(sculptRes.dirtyChunks.includes('-2,-1'), 'edge vertex at lx=0 marks neighbor (-2,-1)');
  assert.ok(sculptRes.dirtyChunks.includes('-1,-2'), 'edge vertex at lz=0 marks neighbor (-1,-2)');
  cs.flushAll();
  assert.ok(Object.keys(infMap.chunks).length >= 1);

  // Cube-sphere dirToFaceUV <-> faceUVToDir round trip & seam parity
  for (let f = 0; f < 6; f++) {
    const dir = faceUVToDir(f, 0.27, 0.73);
    assert.ok(Math.abs(Math.hypot(dir.x, dir.y, dir.z) - 1) < 1e-6);
    const uv = dirToFaceUV(dir.x, dir.y, dir.z);
    assert.equal(uv.face, f);
    assert.ok(Math.abs(uv.u - 0.27) < 1e-4 && Math.abs(uv.v - 0.73) < 1e-4);
  }

  const pf = new PlanetField({ radius: 18, res: 16 }, 77);
  pf.sculpt({ x: 0, y: 1, z: 0 }, { tool: 'raise', radius: 5, strength: 1.5 });
  pf.sculpt({ x: 0.57, y: 0.57, z: 0.57 }, { tool: 'smooth', radius: 4, strength: 0.8 });
  pf.syncSeams();
  const north = pf.sampleRadius(0, 1, 0);
  const south = pf.sampleRadius(0, -1, 0);
  assert.ok(north > south, 'raised north pole exceeds unedited south pole');

  // Parallel-transport stepping across north pole & antipodes never yields NaN
  let pos = { x: 0, y: 18, z: 0 };
  let fwd = { x: 0, y: 0, z: -1 };
  for (let i = 0; i < 60; i++) {
    const res = planetStep(pos, { x: fwd.x * 0.5, y: fwd.y * 0.5, z: fwd.z * 0.5 }, fwd, 18);
    pos = res.pos;
    fwd = res.fwd;
    assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z));
    assert.ok(Math.abs(Math.hypot(pos.x, pos.y, pos.z) - 18) < 1e-4);
  }

  const mapped = expMapFlatToPlanet(0, 0, 18);
  assert.deepEqual(mapped, { x: 0, y: 18, z: 0 });
});

test('v3.0 model & TerrainIndex support planet coordinates, second cam, controls, spell & aiDrive', () => {
  assert.deepEqual(WORLD_SHAPES, ['flat', 'large', 'infinite', 'planet']);
  assert.deepEqual(TERRAIN_BRUSH_TOOLS, ['floor', 'block', 'wall', 'raise', 'lower', 'smooth', 'flatten', 'biome']);
  assert.ok(SKYBOX_PRESETS.includes('aurora') && SKYBOX_PRESETS.includes('nebula'));
  assert.ok(CONTROL_LAYOUTS.includes('rpg-bar') && CONTROL_LAYOUTS.includes('joystick'));
  assert.deepEqual(SPELL_ELEMENTS, ['fire', 'arcane', 'frost']);
  assert.ok(KINDS.includes('explorer'));
  assert.ok(BEHAVIOR_IDS.includes('spell') && BEHAVIOR_IDS.includes('aiDrive'));

  const p = makeProject('blank');
  p.scenes[0].map = {
    worldShape: 'planet',
    tileset: 'grass',
    planet: { radius: 20, res: 16 },
    tiles: [],
    blocks: [],
  };
  p.camera = {
    preset: 'second',
    observerId: 'boss-1',
    secondMode: 'observer',
    controlFrame: 'camera',
    follow: true,
    shake: true,
  };
  p.controls = {
    layout: 'rpg-bar',
    opacity: 0.72,
    scale: 1.15,
    buttons: {
      spell: { icon: '<✨>', label: '<b>Cast</b>', color: '#7b5cff', visible: true },
    },
  };
  p.scenes[0].objects = [
    object('explorer', 0, 0, {
      y: 20,
      behaviors: [
        { type: 'control', speed: 5 },
        { type: 'spell', element: 'frost', damage: 4, cooldown: 0.8, speed: 12 },
      ],
    }),
    object('car', 5, 0, {
      y: -18,
      behaviors: [{ type: 'aiDrive', speed: 9.5, laneOffset: 1.2, boostMult: 1.6, laps: 3 }],
    }),
  ];

  const v = validateProject(p);
  assert.equal(v.scenes[0].map.worldShape, 'planet');
  assert.equal(v.scenes[0].objects[0].y, 20);
  assert.equal(v.scenes[0].objects[1].y, -18, 'planet negative southern hemisphere Y preserved');
  assert.equal(v.camera.preset, 'second');
  assert.equal(v.camera.secondMode, 'observer');
  assert.equal(v.camera.controlFrame, 'camera');
  assert.equal(v.controls.layout, 'rpg-bar');
  assert.ok(!v.controls.buttons.spell.label.includes('<'), 'HTML brackets stripped from control slot labels');

  const ti = new TerrainIndex(v.scenes[0]);
  assert.equal(ti.isPlanet, true);
  const sculpt = ti.sculptAt({ dir: { x: 0, y: 1, z: 0 } }, { tool: 'raise', radius: 4, strength: 1 });
  assert.equal(sculpt.dirty, true);
  assert.ok(ti.planetSupport(0, 22, 0).radius > 19.5);
});

test('v3.0 simulation: spherical globe motion/combat, 3 spell elements, and deterministic aiDrive racing', () => {
  // 1. Spherical planet movement & 3D proximity collection
  const gp = makeStarterProject('planetfolk', 'en');
  const simP = new Simulation(gp);
  assert.equal(simP.isPlanet, true);
  const startPos = { x: simP.player.x, y: simP.player.y, z: simP.player.z };
  for (let i = 0; i < 45; i++) {
    simP.update(1 / 60, { up: true });
  }
  const movedDist = Math.hypot(simP.player.x - startPos.x, simP.player.y - startPos.y, simP.player.z - startPos.z);
  assert.ok(movedDist > 0.5, 'player moves radially across curved globe surface');
  assert.ok(Number.isFinite(simP.player.y) && Math.hypot(simP.player.x, simP.player.y, simP.player.z) > 10);

  // 2. Spell casting + Frost chill effect
  const spellProj = makeProject('blank');
  spellProj.scenes[0].objects = [
    object('explorer', 0, 0, {
      behaviors: [
        { type: 'control', speed: 4 },
        { type: 'spell', element: 'frost', damage: 2, cooldown: 0.4, speed: 10 },
      ],
    }),
    object('slime', 0, 2.5, {
      hp: 6,
      behaviors: [{ type: 'health', hp: 6 }, { type: 'patrol', speed: 3 }],
    }),
  ];
  const spellEvents = [];
  const simS = new Simulation(spellProj, 0, (e) => spellEvents.push(e));
  simS.update(1 / 60, { spell: true });
  assert.ok(spellEvents.some((e) => e.type === 'spell'), 'spell input emits spell event');
  assert.equal(simS.player.animState, 'cast');
  for (let i = 0; i < 30; i++) simS.update(1 / 60, {});
  const enemy = simS.objects.find((o) => o.kind === 'slime');
  assert.ok(enemy && enemy.hp <= 4, 'frost projectile hits slime ahead');
  assert.ok(enemy.chillT > 0, 'frost spell chills target');

  // 3. Grand Prix racing with CPU rivals and deterministic tie-break
  const raceProj = makeStarterProject('grandprix', 'en');
  const simR = new Simulation(raceProj);
  for (let i = 0; i < 120; i++) {
    simR.update(1 / 60, { up: true });
  }
  assert.ok(simR.raceInfo, 'raceInfo populated when checkpoints and racers exist');
  assert.equal(simR.raceInfo.totalRacers, 4);
  assert.ok(simR.raceInfo.rank >= 1 && simR.raceInfo.rank <= 4);
  const rivals = simR.objects.filter((o) => o.behaviors.some((b) => b.type === 'aiDrive'));
  assert.equal(rivals.length, 3);
  assert.ok(rivals.some((r) => (r.velocity || 0) > 1 && Math.hypot(r.x - r.home.x, r.z - r.home.z) > 1), 'CPU rivals actively drive along track');
});

test('v3.0 starters: all 16 starters validate bilingually with zero AI copy and upgraded default quest', () => {
  assert.equal(TEMPLATES.length, 16);
  assert.deepEqual(TEMPLATES.map((t) => t.id), [...STARTER_IDS]);

  const quest = makeStarterProject('quest', 'en');
  assert.equal(quest.camera.preset, 'third', 'default starter opens in 3rd-person 3D perspective');
  assert.equal(quest.scenes[0].map.worldShape, 'large');
  assert.equal(quest.scenes[0].map.width, 64);
  assert.equal(quest.scenes[0].objects.length, 23, 'quest starter keeps exact 23 objects');
  assert.equal(quest.scenes[0].objects[0].kind, 'explorer', 'default hero upgraded to Folk Explorer');

  const standaloneAiRe = /\bAI\b/;
  for (const id of STARTER_IDS) {
    for (const lang of ['en', 'zh-CN']) {
      const proj = makeStarterProject(id, lang);
      const val = validateProject(proj);
      assert.equal(val.genre, id);
      const copyCheck = JSON.stringify({ name: val.name, scenes: val.scenes.map((s) => ({ name: s.name, story: s.story, objects: s.objects.map((o) => ({ name: o.name, behaviors: o.behaviors })) })) });
      assert.ok(!standaloneAiRe.test(copyCheck), `starter ${id} (${lang}) must not mention AI in visible copy`);
    }
  }
});

test('Wave 1 P0 regressions: flat sculpt persistence, anti-tunneling, grandprix laps, 1st-person aim & model hardening', () => {
  // 1. Flat sculpt persists chunks + baseBiomeAt stays map.tileset
  const dungeonFlat = makeProject('blank');
  dungeonFlat.scenes[0].theme = 'dungeon';
  dungeonFlat.scenes[0].map = { width: 20, depth: 20, base: true, tileset: 'stone', tiles: [], blocks: [], decorated: true };
  assert.equal(baseBiomeAt(dungeonFlat.scenes[0].map, 3, -4), 'stone');
  const tiFlat = new TerrainIndex(dungeonFlat.scenes[0]);
  const resFlat = tiFlat.sculptAt({ point: { x: 2, z: -2 } }, { tool: 'lower', radius: 3, strength: 1.5 });
  assert.equal(resFlat.dirty, true);
  if (tiFlat.chunkStore) tiFlat.chunkStore.flushAll();
  const reval = validateProject(dungeonFlat);
  assert.ok(reval.scenes[0].map.chunks && Object.keys(reval.scenes[0].map.chunks).length > 0, 'flat sculpted chunks survive validateProject');
  assert.ok(new TerrainIndex(reval.scenes[0]).surfaceY(2, -2) < 0, 'carved valley depth survives round-trip');

  // 2. Airborne heightfield anti-tunneling on steep ridge
  const hillProj = makeProject('blank');
  hillProj.scenes[0].map = { worldShape: 'large', width: 64, depth: 64, base: true, tileset: 'grass', tiles: [], blocks: [], hills: { amp: 4.5, freq: 0.08, octaves: 3, flatRadius: 2 } };
  hillProj.scenes[0].objects = [
    object('explorer', 0, 0, { behaviors: [{ type: 'control', speed: 6 }, { type: 'jump', power: 7 }] }),
  ];
  const simHill = new Simulation(hillProj);
  simHill.player.x = 6; simHill.player.z = 6;
  const gY = simHill.terrain.surfaceY(6, 6);
  simHill.player.y = gY + 1.8;
  for (let i = 0; i < 90; i++) simHill.update(1 / 60, { up: true });
  assert.ok(simHill.player.y >= simHill.terrain.surfaceY(simHill.player.x, simHill.player.z) - 0.05, 'player lands cleanly on heightfield without tunneling');

  // 3. Grand Prix lap stays 1 during early forward drive, totalLaps survives validateProject, and null path/choice items don't crash
  const gp = makeStarterProject('grandprix', 'en');
  gp.scenes[0].story.choices = [null, { text: 'Race', target: 'close' }];
  gp.scenes[0].objects[0].path = [null, { x: 0, z: 0, y: 0 }];
  const gpVal = validateProject(gp);
  assert.equal(gpVal.scenes[0].totalLaps, 3);
  assert.equal(gpVal.scenes[0].story.choices.length, 1);
  assert.equal(gpVal.scenes[0].objects[0].path.length, 1);
  const simGP = new Simulation(makeStarterProject('grandprix', 'en'));
  for (let i = 0; i < 120; i++) simGP.update(1 / 60, { up: true });
  assert.equal(simGP.raceInfo.lap, 1, 'crossing start arch should not falsely jump to Lap 2');
  assert.ok(simGP.objects.filter((o) => o.behaviors.some((b) => b.type === 'aiDrive')).every((o) => !o.behaviors.some((b) => b.type === 'drive')));

  // 4. First-person level spell (lookPitch=0) hits scale=1 ground slime
  const fpsProj = makeProject('blank');
  fpsProj.camera = { preset: 'first', height: 1.35, distance: 4, angle: 0, yaw: 0, follow: true };
  fpsProj.scenes[0].objects = [
    object('explorer', 0, 0, { behaviors: [{ type: 'control', speed: 4 }, { type: 'spell', element: 'fire', damage: 3, cooldown: 0.3, speed: 12 }] }),
    object('slime', 0, -4, { hp: 5, behaviors: [{ type: 'health', hp: 5 }, { type: 'hazard', damage: 1 }] }),
  ];
  const simFPS = new Simulation(fpsProj);
  simFPS.update(1 / 60, { spell: true, moveYaw: 0, lookPitch: 0 });
  for (let i = 0; i < 40; i++) simFPS.update(1 / 60, { moveYaw: 0, lookPitch: 0 });
  const targetSlime = simFPS.objects.find((o) => o.kind === 'slime');
  assert.ok(targetSlime && targetSlime.hp < 5, 'level 1st-person spell hits ground enemy cleanly');
});

test('Wave 2 P0 regressions: base:false, bridge support, hills:false, grandprix reverse lap, tile priority, and planet torso hit', () => {
  // 1. base: false with hills must not create a phantom heightfield floor
  const noFloorScene = {
    id: 's-no-floor',
    name: 'No Floor',
    map: { worldShape: 'large', width: 64, depth: 64, base: false, hills: { amp: 3.5, freq: 0.05, octaves: 2, flatRadius: 0 }, tileset: 'grass', tiles: [], blocks: [] },
    objects: [],
  };
  const tiNoFloor = new TerrainIndex(noFloorScene);
  assert.equal(tiNoFloor.hasHeightfield, false, 'base:false disables heightfield even when hills is set');
  assert.equal(tiNoFloor.surfaceY(12, -8), 0, 'base:false surfaceY returns 0 without heightfield');

  // 2. Simulation.prepare() preserves object standing on y=0 bridge block above carved valley (sy < 0)
  const bridgeProj = makeProject('blank');
  bridgeProj.scenes[0].map = {
    worldShape: 'flat',
    width: 24,
    depth: 24,
    base: true,
    tileset: 'grass',
    tiles: [],
    blocks: [{ id: 'bridge-1', x: 2, y: -1, z: 2, tile: 'wood', shape: 'cube' }],
  };
  const bridgeTi = new TerrainIndex(bridgeProj.scenes[0]);
  bridgeTi.sculptAt({ point: { x: 2.5, z: 2.5 } }, { tool: 'lower', radius: 3, strength: 1.5 });
  if (bridgeTi.chunkStore) bridgeTi.chunkStore.flushAll();
  bridgeProj.scenes[0].objects = [
    object('explorer', 0, 0, { behaviors: [{ type: 'control', speed: 4 }] }),
    object('crate', 2.5, 2.5, { y: 0, behaviors: [] }),
  ];
  const bridgeSim = new Simulation(bridgeProj);
  const crate = bridgeSim.objects.find((o) => o.kind === 'crate');
  assert.ok(bridgeSim.terrain.surfaceY(2.5, 2.5) < -0.1, 'valley carved beneath bridge block');
  assert.equal(crate.y, 0, 'object resting on y=0 bridge block must not be pulled into valley');

  // 3. hills: false returns 0 elevation and map.tileset biome
  const flatHillsMap = { worldShape: 'infinite', seed: 123, tileset: 'stone', hills: false, chunks: {} };
  assert.equal(baseHeightAt(flatHillsMap, 27, -33), 0, 'hills:false returns flat 0 elevation');
  assert.equal(baseBiomeAt(flatHillsMap, 27, -33), 'stone', 'hills:false returns map.tileset biome');

  // 4. grandprix reversing backward from start line and crossing forward does not award Lap 2
  const simGPRev = new Simulation(makeStarterProject('grandprix', 'en'));
  for (let i = 0; i < 45; i++) simGPRev.update(1 / 60, { down: true });
  for (let i = 0; i < 90; i++) simGPRev.update(1 / 60, { up: true });
  assert.equal(simGPRev.raceInfo.lap, 1, 'reversing behind start line and driving forward must stay on Lap 1');

  // 5. ChunkStore.getPaintedTile priority matches TerrainIndex.tileAt over map.tiles
  const tileProj = makeProject('blank');
  tileProj.scenes[0].map = { worldShape: 'flat', width: 24, depth: 24, base: true, tileset: 'grass', tiles: ['2,2:stone'], blocks: [] };
  const tileTi = new TerrainIndex(tileProj.scenes[0]);
  tileTi.sculptAt({ point: { x: 2.5, z: 2.5 } }, { tool: 'biome', tile: 'sand', radius: 0.9 });
  assert.equal(tileTi.chunkStore.getPaintedTile(2.5, 2.5), 'sand', 'chunk painted tile overrides flat grass');
  assert.equal(tileTi.tileAt(2, 2), 'sand', 'TerrainIndex.tileAt respects chunk.t over map.tiles');

  // 6. Planet enemy projectile hits scale=1.5 Boss target at torso height (p + pUp * 0.55 * scale)
  const pProj = makeProject('blank');
  const pR = 16;
  pProj.scenes[0].map = { worldShape: 'planet', planetRadius: pR, base: true, tileset: 'grass', planet: { faceSize: 16, r: pR, seed: 77, amp: 0, faces: {} }, blocks: [] };
  pProj.scenes[0].objects = [
    object('explorer', 0, pR, { y: 0, scale: 1.5, behaviors: [{ type: 'control', speed: 4 }, { type: 'health', hp: 5 }] }),
    object('slime', 3, 0, { scale: 1.5, behaviors: [{ type: 'projectile', range: 12, speed: 12, cooldown: 0.2 }, { type: 'hazard', damage: 1 }] }),
  ];
  // Put explorer at (0, pR, 0) and slime at tangent (2.8, Math.sqrt(pR*pR - 2.8*2.8), 0)
  pProj.scenes[0].objects[0].x = 0;
  pProj.scenes[0].objects[0].y = pR;
  pProj.scenes[0].objects[0].z = 0;
  pProj.scenes[0].objects[1].x = 2.8;
  pProj.scenes[0].objects[1].y = Math.sqrt(pR * pR - 2.8 * 2.8);
  pProj.scenes[0].objects[1].z = 0;
  const pSim = new Simulation(pProj);
  pSim.invuln = 0;
  const startHp = pSim.lives;
  let hitObserved = false;
  for (let i = 0; i < 60; i++) {
    pSim.update(1 / 60, {});
    if (pSim.lives < startHp) { hitObserved = true; break; }
  }
  assert.equal(hitObserved, true, 'planet enemy projectile hits scale=1.5 target torso instead of missing over feet');
});

test('Phase 2 v3.1 regressions: grandprix launch pace, skybox matrix sync, and clay transform metadata', () => {
  // 1. Grand Prix launch velocity reaches >= 6.5 m/s within 0.5s and covers > 15m in 2.5s without ghost-piling or premature Lap 2
  const gp = makeStarterProject('grandprix', 'en');
  const simGP = new Simulation(gp);
  const startX = simGP.player.x;
  const startZ = simGP.player.z;
  for (let i = 0; i < 30; i++) simGP.update(1 / 60, { up: true }); // 0.5s
  assert.ok((simGP.player.velocity || 0) >= 6.5, `grandprix player launch velocity at 0.5s expected >= 6.5, got ${simGP.player.velocity}`);
  for (let i = 0; i < 120; i++) simGP.update(1 / 60, { up: true }); // +2.0s = 2.5s total
  const distTraveled = Math.hypot(simGP.player.x - startX, simGP.player.z - startZ);
  assert.ok(distTraveled > 15, `grandprix player expected > 15m traveled in 2.5s, got ${distTraveled}`);
  assert.equal(simGP.raceInfo.lap, 1, 'grandprix remains on Lap 1 along first straight');

  // 2. SkyDome.setCamera updates stale camera matrices automatically and SKY_VERT stays free of /v.w overflow
  const sky = new SkyDome();
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
  cam.position.set(12, 5, -9);
  cam.rotation.set(0.65, -0.8, 0, 'YXZ');
  // Intentionally omit cam.updateMatrixWorld()
  sky.setCamera(cam, 16 / 9);
  assert.equal(sky.uniforms.uCamWorld.value.elements[12], 12);
  assert.equal(sky.uniforms.uCamWorld.value.elements[13], 5);
  assert.equal(sky.uniforms.uCamWorld.value.elements[14], -9);
  assert.ok(typeof sky.material.vertexShader === 'string' && !sky.material.vertexShader.includes('/ v.w'), 'SKY_VERT avoids /v.w fp16 overflow');
  sky.dispose();

  // 3. buildClayMeshData exposes frozen transform metadata
  const vol = createClayVolume('chibi');
  const meshData = buildClayMeshData(vol, 'face');
  assert.ok(meshData.transform && Number.isFinite(meshData.transform.scale) && meshData.transform.scale > 0);
  const frozenData = buildClayMeshData(vol, 'face', meshData.transform);
  assert.deepEqual(frozenData.transform, meshData.transform);
});

test('Phase 2 v3.2 regressions: CROGUEL hands, custom hand swap, sparse textures, Virtual Trainer mocap, and tactics starter', () => {
  // 1. src/croguel-hands.js module size, geometry indices, outward normals & non-NaN bounds
  const croguelSrc = readFileSync(resolve(process.cwd(), 'src/croguel-hands.js'), 'utf8');
  assert.ok(Buffer.byteLength(croguelSrc, 'utf8') < 55 * 1024, 'src/croguel-hands.js stays under 55 KB');
  for (const side of ['right', 'left']) {
    const geo = buildCroguelHandGeometry(side);
    const pos = geo.getAttribute('position');
    const norm = geo.getAttribute('normal');
    const col = geo.getAttribute('color');
    const idx = geo.getIndex();
    assert.ok(pos && pos.count >= 250, `${side} hand has baked vertices`);
    assert.ok(norm && norm.count === pos.count);
    assert.ok(col && col.count === pos.count);
    assert.ok(idx && idx.count >= 600);
    for (let i = 0; i < pos.array.length; i++) {
      assert.ok(Number.isFinite(pos.array[i]), `${side} pos finite`);
      assert.ok(Number.isFinite(norm.array[i]), `${side} norm finite`);
    }
    for (let i = 0; i < idx.array.length; i++) {
      assert.ok(idx.array[i] < pos.count, `${side} index in bounds`);
    }
    geo.dispose();
  }

  // 2. buildViewmodelGroup + setViewmodelCustomHand custom hand swap & restore
  const vm = buildViewmodelGroup(null, 16 / 9);
  assert.ok(vm.vmSword && vm.vmSword.userData.defaultHand);
  assert.ok(vm.vmSpell && vm.vmSpell.userData.defaultHand);
  const customGroup = new THREE.Group();
  customGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.8, 0.4), new THREE.MeshStandardMaterial()));
  setViewmodelCustomHand(vm, customGroup, null);
  assert.ok(vm.vmSword.userData.customHand && vm.vmSword.userData.defaultHand.visible === false);
  assert.ok(vm.vmSpell.userData.customHand && vm.vmSpell.userData.defaultHand.visible === false);
  setViewmodelCustomHand(vm, null, null);
  assert.equal(vm.vmSword.userData.customHand, null);
  assert.equal(vm.vmSword.userData.defaultHand.visible, true);
  disposeViewmodel(vm);

  // 3. Sparse groundTextureAssetId / groundTextureScale / groundStyle / camera.handAssetId / object.textureAssetId
  const p = makeProject('blank');
  const cleanVal = validateProject(p);
  assert.equal(cleanVal.camera.handAssetId, undefined);
  assert.equal(cleanVal.scenes[0].map.groundTextureAssetId, undefined);
  assert.equal(cleanVal.scenes[0].map.groundStyle, undefined);
  assert.equal(cleanVal.scenes[0].objects[0].textureAssetId, undefined);

  p.camera.handAssetId = 'customHand1';
  p.scenes[0].map.groundTextureAssetId = 'texGround1';
  p.scenes[0].map.groundTextureScale = 2.5;
  p.scenes[0].map.groundStyle = 'plain';
  p.scenes[0].objects[0].textureAssetId = 'texObj1';
  const richVal = validateProject(p);
  assert.equal(richVal.camera.handAssetId, 'customHand1');
  assert.equal(richVal.scenes[0].map.groundTextureAssetId, 'texGround1');
  assert.equal(richVal.scenes[0].map.groundTextureScale, 2.5);
  assert.equal(richVal.scenes[0].map.groundStyle, 'plain');
  assert.equal(richVal.scenes[0].objects[0].textureAssetId, 'texObj1');

  // 4. Virtual Trainer offline mocap engine wave emission + clean stop
  const poses = [];
  const mc = createMocapEngine({
    bones: buildFallbackRigPreset('biped'),
    onPose: (ev) => poses.push(ev),
  });
  mc.startPoseTrainer(null);
  mc.stepTrainerFrame(0.35);
  mc.stepTrainerFrame(2.0);
  assert.ok(poses.length >= 3 && poses.every((e) => e.source === 'trainer'));
  assert.ok(Math.max(...poses.map((e) => e.tracking.rightArm)) > 0.4, 'Virtual Trainer raises waving arm');
  mc.stopPoseTrainer();
  assert.equal(mc.getStatus(), 'idle');
  mc.destroy();

  // 5. Starlight Tactics (16th starter) & Sky Steps 8-bit invariants
  const tac = makeStarterProject('tactics', 'zh-CN');
  assert.equal(tac.camera.preset, 'iso');
  assert.ok(tac.assets.some((a) => a.kind === 'creature'));
  const plat = makeStarterProject('platformer', 'en');
  assert.equal(plat.scenes[0].map.width, 40);
  assert.equal(plat.world.style, 'retro64');
});

test('v3.3 regressions: rotated flat conveyor push, grandprix boost directions, planetfolk nebula + stars, calm 2fps flipnote & baked game avatars', () => {
  // 1. normalizeMap preserves rot ONLY for flat conveyor tiles, strips rot from normal flat tiles
  const norm = normalizeMap({
    width: 16,
    depth: 16,
    tiles: [
      { x: 0, z: 0, tile: 'conveyor', rot: 1 },
      { x: 1, z: 0, tile: 'conveyor', rot: 0 },
      { x: 2, z: 0, tile: 'stone', rot: 2 },
    ],
    blocks: [],
  });
  assert.equal(norm.tiles[0].rot, 1, 'flat conveyor rot=1 preserved');
  assert.equal('rot' in norm.tiles[1], false, 'conveyor rot=0 stays omitted/sparse');
  assert.equal('rot' in norm.tiles[2], false, 'non-conveyor flat tile does not keep rot');

  // 2. TerrainIndex.support returns tileRot and Simulation pushes East (+X) on flat conveyor rot=1
  const pushProj = makeProject('blank');
  pushProj.scenes[0].map = normalizeMap({
    width: 16,
    depth: 16,
    base: true,
    tileset: 'grass',
    tiles: [{ x: 0, z: 0, tile: 'conveyor', rot: 1 }],
    blocks: [],
  });
  pushProj.scenes[0].objects = [object('explorer', 0.5, 0.5, { behaviors: [{ type: 'control', speed: 4 }] })];
  const idx = new TerrainIndex(pushProj.scenes[0]);
  assert.equal(idx.support(0.5, 0.5, 0).tileRot, 1);
  const sim = new Simulation(pushProj);
  for (let i = 0; i < 30; i++) sim.update(1 / 60, {});
  assert.ok(sim.player.x > 0.75, 'flat rotated conveyor rot=1 pushes player East (+X)');
  assert.ok(Math.abs(sim.player.z - 0.5) < 0.05, 'flat rotated conveyor rot=1 does not drift Z');

  // 3. grandprix boost strip orientations (West=0/-Z, North=1/+X, South=3/-X)
  const gp = makeStarterProject('grandprix', 'en');
  const gpTiles = gp.scenes[0].map.tiles;
  const westCell = gpTiles.find((t) => t.tile === 'conveyor' && t.x === -19 && t.z === 1);
  const northCell = gpTiles.find((t) => t.tile === 'conveyor' && t.z === -13 && t.x === 1);
  const southCell = gpTiles.find((t) => t.tile === 'conveyor' && t.z === 13 && t.x === -1);
  assert.ok(westCell && !westCell.rot, 'West straight boost points North (-Z / rot 0)');
  assert.ok(northCell && northCell.rot === 1, 'North straight boost points East (+X / rot 1)');
  assert.ok(southCell && southCell.rot === 3, 'South straight boost points West (-X / rot 3)');

  // 4. planetfolk uses cosmic nebula skybox & golden Power Star pickups
  const pf = makeStarterProject('planetfolk', 'zh-CN');
  assert.equal(pf.world.skybox, 'nebula');
  const pfStars = pf.scenes[0].objects.filter((o) => o.kind === 'star');
  assert.ok(pfStars.length >= 5, 'planetfolk has 5 golden Power Star pickups');

  // 5. Flipnote default fps calmed to 2 fps
  assert.equal(makeDefaultFlipnote('mochi', 64).fps, 2);

  // 6. Baked Planetfolk & MASQUE avatars validate cleanly with 0 NaNs, grounded minY, and 6-bone pivots
  for (const kind of ['explorer', 'knight', 'hero']) {
    assert.equal(hasBakedAvatarKind(kind), true);
    const pivots = getBakedAvatarPivots(kind);
    assert.equal(pivots.length, 6);
    const geo = buildBakedAvatarGeometry(kind, '#45b891');
    const pos = geo.getAttribute('position');
    const idxAttr = geo.getIndex();
    assert.ok(pos && pos.count >= 500 && idxAttr && idxAttr.count >= 1000);
    for (let i = 0; i < pos.array.length; i++) {
      assert.ok(Number.isFinite(pos.array[i]), `${kind} vertex finite`);
    }
    geo.computeBoundingBox();
    assert.ok(geo.boundingBox.min.y >= -0.02, `${kind} grounded minY=${geo.boundingBox.min.y}`);
    geo.dispose();
  }
});
