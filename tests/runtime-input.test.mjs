import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GameSession,
  createInputChannels,
  clearChannel,
  mergeInputChannels,
  pollGamepadState,
  createPadSuppressState,
  readGamepads,
  selectPrimaryGamepad,
  syncMuteButtonState,
  playerStyles,
} from '../src/runtime.js';
import { Simulation } from '../src/simulation.js';
import { VfxSystem } from '../src/vfx.js';
import { unlockWebAudio, createSoundPlayer } from '../src/audio-synth.js';
import { makeProject } from '../src/model.js';
import {
  readGamepads as ckReadGamepads,
  syncPadState as ckSyncPadState,
} from '../src/console-kit.js';
import { DICT, renderTranslate } from '../src/i18n/render.js';
import { BANNED_MODERATION_TERMS, PLATFORM_CSS_VARS } from '../src/contracts.js';

function makePad(opts = {}) {
  const buttons = [];
  for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
  if (opts.buttons) {
    for (const [idx, val] of Object.entries(opts.buttons)) {
      buttons[Number(idx)] = { pressed: Boolean(val), value: val ? 1 : 0 };
    }
  }
  return {
    connected: opts.connected !== false,
    axes: opts.axes || [0, 0, 0, 0],
    buttons,
  };
}

test('P0 fix: idle connected gamepad NEVER overwrites held keyboard or touch inputs', () => {
  const ch = createInputChannels();
  const prev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };

  // Player holds Right + Space on keyboard while an idle Xbox controller sits plugged in
  ch.keyboard.right = true;
  ch.keyboard.action = true;

  const idlePad = makePad({ axes: [0.05, -0.08, 0.02, -0.04] });
  const edges = pollGamepadState(idlePad, ch.gamepad, prev, 0.25);
  assert.equal(edges.active, false);

  const merged = mergeInputChannels(ch);
  assert.equal(merged.right, true);
  assert.equal(merged.action, true);
  assert.equal(merged.jump, true);
  assert.equal(merged.moveX, 1);

  // Touch input also survives an idle/drifting gamepad
  clearChannel(ch.keyboard);
  ch.touch.left = true;
  ch.touch.interact = true;
  pollGamepadState(makePad({ axes: [0.18, 0.12, -0.1, 0.09] }), ch.gamepad, prev, 0.25);
  const mergedTouch = mergeInputChannels(ch);
  assert.equal(mergedTouch.left, true);
  assert.equal(mergedTouch.interact, true);
  assert.equal(mergedTouch.moveX, -1);

  // Disconnecting gamepad clears only padChannel, leaving touch intact
  pollGamepadState(null, ch.gamepad, prev, 0.25);
  const mergedAfterDisc = mergeInputChannels(ch);
  assert.equal(mergedAfterDisc.left, true);
  assert.equal(mergedAfterDisc.interact, true);
});

test('Gyro channel merges analog movement cleanly and clamps to unit circle', () => {
  const ch = createInputChannels();
  ch.gyro.gyroX = 0.8;
  ch.gyro.gyroY = 0.8;
  const merged = mergeInputChannels(ch);
  assert.ok(Math.hypot(merged.moveX, merged.moveZ) <= 1.0001);
  assert.ok(merged.moveX > 0.65 && merged.moveZ > 0.65);
  assert.equal(merged.gyroX, 0.8);
  assert.equal(merged.gyroY, 0.8);
});

test('P1 fix: gamepad right-stick vertical pitch, Menu pause edge, and card D-pad/A/B edges', () => {
  const ch = createInputChannels();
  const prev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };

  // Frame 1: Right stick tilted right + up, Menu + A + D-pad down pressed
  const gp1 = makePad({
    axes: [0, 0, 0.75, -0.6],
    buttons: { 0: true, 9: true, 13: true },
  });
  const e1 = pollGamepadState(gp1, ch.gamepad, prev, 0.25);
  assert.equal(e1.active, true);
  assert.equal(e1.a, true);
  assert.equal(e1.menu, true);
  assert.equal(e1.navDown, true);
  assert.ok(ch.gamepad.lookX > 0.5);
  assert.ok(ch.gamepad.lookY < -0.4);

  const merged1 = mergeInputChannels(ch);
  assert.ok(merged1.lookX > 0.5);
  assert.ok(merged1.lookY < -0.4);

  // Frame 2: Same buttons still held -> rising edges MUST be false (no double-trigger!)
  const e2 = pollGamepadState(gp1, ch.gamepad, prev, 0.25);
  assert.equal(e2.a, false);
  assert.equal(e2.menu, false);
  assert.equal(e2.navDown, false);

  // Frame 3: Release A/Menu, press B + Left stick up
  const gp3 = makePad({
    axes: [0, -0.8, 0, 0],
    buttons: { 1: true },
  });
  const e3 = pollGamepadState(gp3, ch.gamepad, prev, 0.25);
  assert.equal(e3.b, true);
  assert.equal(e3.navUp, true);
  assert.equal(e3.a, false);
  assert.equal(ch.gamepad.lookX, 0);
  assert.equal(ch.gamepad.lookY, 0);
});

test('P3 fix: syncMuteButtonState keeps label and aria-pressed synced in both languages', () => {
  const attrs = {};
  const fakeBtn = {
    textContent: '',
    setAttribute(k, v) { attrs[k] = v; },
  };
  syncMuteButtonState(fakeBtn, true, (k) => renderTranslate('en', k));
  assert.equal(fakeBtn.textContent, 'Sound off');
  assert.equal(attrs['aria-pressed'], 'true');

  syncMuteButtonState(fakeBtn, false, (k) => renderTranslate('en', k));
  assert.equal(fakeBtn.textContent, 'Sound on');
  assert.equal(attrs['aria-pressed'], 'false');

  syncMuteButtonState(fakeBtn, true, (k) => renderTranslate('zh-CN', k));
  assert.equal(fakeBtn.textContent, '声音关');
  assert.equal(attrs['aria-pressed'], 'true');
});

test('render i18n dictionary has 100% en/zh-CN key parity, interpolation, and zero banned terms', () => {
  const enKeys = Object.keys(DICT.en).sort();
  const zhKeys = Object.keys(DICT['zh-CN']).sort();
  assert.deepEqual(enKeys, zhKeys);
  assert.ok(enKeys.length >= 25);

  assert.equal(renderTranslate('en', 'play.locked', { n: 3 }), 'Find 3 more to open the portal.');
  assert.equal(renderTranslate('zh-CN', 'play.locked', { n: 3 }), '还需要收集 3 个才能开启传送门。');

  const combined = [...Object.values(DICT.en), ...Object.values(DICT['zh-CN'])].join('\n');
  for (const term of BANNED_MODERATION_TERMS) {
    assert.equal(combined.toLowerCase().includes(term.toLowerCase()), false, 'Found banned term: ' + term);
  }
});

test('Gamepad A activating card suppresses same-frame jump/action bleed until released and onPauseChange fires accurately', () => {
  const pauseLog = [];
  const simInputs = [];
  let cardConfirmed = 0;

  const session = Object.create(GameSession.prototype);
  session.destroyed = false;
  session.paused = true;
  session.onPauseChange = (p) => pauseLog.push(p);
  session.project = { camera: { preset: 'iso' }, rules: { targetScore: 5, timeLimit: 0 } };
  session.channels = createInputChannels();
  session.input = mergeInputChannels(session.channels);
  session._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
  session._suppressPadActionUntilRelease = false;
  session._isPauseCard = true;
  session.overlay = { hidden: false };
  session._cardButtons = [{ id: 'btn0' }];
  session._cardActions = [{ label: 'Resume', action: () => { cardConfirmed += 1; } }];
  session._cardIndex = 0;
  session._creatureAnims = new Map();
  session._prevCreaturePos = new Map();
  session.last = 0;
  session.t = (k) => k;
  session.note = () => {};
  session._unlockAudio = () => {};
  session._updateOverlays = () => {};
  session.updateHud = () => {};
  session.renderer = {
    vfx: { consumeHitstop: () => false },
    draw: () => {},
  };
  session.sim = {
    objects: [],
    update(_dt, inp) {
      simInputs.push({ action: inp.action, jump: inp.jump });
    },
  };

  let activePad = null;
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origRaf = globalThis.requestAnimationFrame;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { getGamepads: () => [activePad] },
  });
  globalThis.requestAnimationFrame = () => 1;

  try {
    // Frame 1: Button A pressed while Pause Card is open -> confirms card, resumes, NO jump/action bleed!
    activePad = makePad({ buttons: { 0: true } });
    session.loop(16);
    assert.equal(cardConfirmed, 1);
    assert.equal(session.paused, false);
    assert.deepEqual(pauseLog, [false]);
    assert.equal(simInputs.length, 1);
    assert.equal(simInputs[0].action, false, 'Frame 1: no same-frame action bleed after card A press');
    assert.equal(simInputs[0].jump, false, 'Frame 1: no same-frame jump bleed after card A press');

    // Frame 2: Button A STILL held -> suppression persists until release!
    activePad = makePad({ buttons: { 0: true } });
    session.loop(32);
    assert.equal(simInputs.length, 2);
    assert.equal(simInputs[1].action, false, 'Frame 2: action stays suppressed while A held');
    assert.equal(simInputs[1].jump, false, 'Frame 2: jump stays suppressed while A held');

    // Frame 3: Button A released -> clears suppression
    activePad = makePad({ buttons: { 0: false } });
    session.loop(48);
    assert.equal(session._suppressPadActionUntilRelease, false);

    // Frame 4: Fresh button A press -> jump/action fires normally!
    activePad = makePad({ buttons: { 0: true } });
    session.loop(64);
    assert.equal(simInputs[3].action, true, 'Frame 4: fresh A press triggers action');
    assert.equal(simInputs[3].jump, true, 'Frame 4: fresh A press triggers jump');

    // Verify togglePause / setPaused / _closePauseCard fire onPauseChange without duplicates
    session.setPaused(true);
    session.setPaused(true); // duplicate state should NOT re-fire
    session.togglePause(); // back to false
    assert.deepEqual(pauseLog, [false, true, false]);
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    globalThis.requestAnimationFrame = origRaf;
  }
});

test('Chrome 61 & RedNote static safety across all render-owned files and playerStyles', () => {
  // Check playerStyles CSS
  assert.equal(/#[0-9a-fA-F]{8}\b/.test(playerStyles), false, 'No #RRGGBBAA hex-alpha in playerStyles');
  assert.equal(/#[0-9a-fA-F]{4}\b/.test(playerStyles), false, 'No #RGBA hex-alpha in playerStyles');
  assert.equal(/\binset\s*:/.test(playerStyles), false, 'No CSS inset: in playerStyles');
  assert.equal(/(?<![a-z-])gap\s*:/.test(playerStyles), false, 'No flex gap: in playerStyles (grid-gap ok)');
  assert.equal(/\b(?:min|max|clamp)\s*\(/.test(playerStyles), false, 'No CSS min/max/clamp in playerStyles');
  assert.equal(/\bdvh\b/.test(playerStyles), false, 'No dvh in playerStyles');
  assert.ok(playerStyles.includes('--cap-b'), 'HUD respects --cap-b RedNote capsule var');
  assert.ok(playerStyles.includes('--safe-b'), 'Touch controls respect --safe-b var');
  assert.ok(PLATFORM_CSS_VARS.includes('--cap-b'));

  // Scan all render-owned JS source files for Chrome 61 & URL hazards
  const files = [
    'src/models3d.js',
    'src/sky.js',
    'src/vfx.js',
    'src/renderer.js',
    'src/runtime.js',
    'src/standalone.js',
    'src/console-kit.js',
    'src/clai-loader.js',
    'src/i18n/render.js',
    'src/creature-runtime.js',
  ];
  const strictChrome61 = new Set([
    'src/models3d.js',
    'src/sky.js',
    'src/vfx.js',
    'src/renderer.js',
    'src/runtime.js',
    'src/standalone.js',
    'src/console-kit.js',
    'src/creature-runtime.js',
  ]);
  for (const rel of files) {
    const src = readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
    assert.equal(/https?:\/\//i.test(src), false, rel + ' must not contain http(s):// literals');
    assert.equal(/\.replaceAll\s*\(/.test(src), false, rel + ' must not use String.prototype.replaceAll');
    assert.equal(/\bqueueMicrotask\s*\(/.test(src), false, rel + ' must not use queueMicrotask');
    assert.equal(/Object\.fromEntries\s*\(/.test(src), false, rel + ' must not use Object.fromEntries');
    assert.equal(/<form\b/i.test(src), false, rel + ' must not contain <form>');
    if (strictChrome61.has(rel)) {
      assert.equal(/\?\.|\?\?/.test(src), false, rel + ' must not use ?. or ??');
      assert.equal(/\.at\s*\(/.test(src), false, rel + ' must not use .at(');
      assert.equal(/\bfetch\s*\(/.test(src), false, rel + ' must not call fetch(');
      assert.equal(/\beval\s*\(/.test(src), false, rel + ' must not call eval(');
    }
  }
});

test('Step 4d: readGamepads guards SecurityError in runtime.js and console-kit.js without crashing loop', () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origRaf = globalThis.requestAnimationFrame;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      getGamepads() {
        const err = new Error('Access to Gamepad API denied by Permissions-Policy');
        err.name = 'SecurityError';
        throw err;
      },
    },
  });
  globalThis.requestAnimationFrame = () => 1;

  try {
    assert.deepEqual(readGamepads(), []);
    assert.deepEqual(ckReadGamepads(), []);
    assert.doesNotThrow(() => ckSyncPadState());

    const session = Object.create(GameSession.prototype);
    session.destroyed = false;
    session.paused = false;
    session.project = { camera: { preset: 'iso' }, rules: { targetScore: 5, timeLimit: 0 } };
    session.channels = createInputChannels();
    session.input = mergeInputChannels(session.channels);
    session._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
    session._padSuppress = createPadSuppressState();
    session.overlay = { hidden: true };
    session._cardButtons = [];
    session._cardActions = [];
    session._creatureAnims = new Map();
    session._prevCreaturePos = new Map();
    session.last = 0;
    session._unlockAudio = () => {};
    session._updateOverlays = () => {};
    session.updateHud = () => {};
    session.renderer = { vfx: { consumeHitstop: () => false }, draw: () => {} };
    let updated = 0;
    session.sim = { objects: [], update() { updated += 1; } };

    assert.doesNotThrow(() => session.loop(16));
    assert.equal(updated, 1);
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    globalThis.requestAnimationFrame = origRaf;
  }
});

test('Step 4d: analog stick preserves graded moveX/moveZ without setting digital D-pad directional flags', () => {
  const ch = createInputChannels();
  const prev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
  const sup = createPadSuppressState();

  // Slight analog stick tilt (no D-pad pressed)
  const slightPad = makePad({ axes: [0.45, -0.35, 0, 0] });
  pollGamepadState(slightPad, ch.gamepad, prev, 0.25, sup);
  assert.equal(ch.gamepad.right, false, 'Analog stick X must NOT set digital right flag');
  assert.equal(ch.gamepad.left, false);
  assert.equal(ch.gamepad.up, false, 'Analog stick Y must NOT set digital up flag');
  assert.equal(ch.gamepad.down, false);

  const mergedAnalog = mergeInputChannels(ch);
  assert.equal(mergedAnalog.right, false);
  assert.equal(mergedAnalog.up, false);
  const expectedX = (0.45 - 0.25) / 0.75;
  const expectedZ = -((0.35 - 0.25) / 0.75);
  assert.ok(Math.abs(mergedAnalog.moveX - expectedX) < 1e-6, 'Preserves graded analog moveX');
  assert.ok(Math.abs(mergedAnalog.moveZ - expectedZ) < 1e-6, 'Preserves graded analog moveZ');

  // Digital D-pad sets directional flags and full-speed axis
  const dpadPad = makePad({ buttons: { 15: true, 12: true } });
  pollGamepadState(dpadPad, ch.gamepad, prev, 0.25, sup);
  assert.equal(ch.gamepad.right, true);
  assert.equal(ch.gamepad.up, true);
  const mergedDpad = mergeInputChannels(ch);
  assert.equal(mergedDpad.right, true);
  assert.equal(mergedDpad.up, true);
});

test('Step 4d: per-button suppression blocks Start/Card(A)/Pause(B,Menu) bleed while preserving independent RT/RB bindings', () => {
  const simLog = [];
  const session = Object.create(GameSession.prototype);
  session.destroyed = false;
  session.paused = false;
  session.onPauseChange = () => {};
  session.project = { camera: { preset: 'iso' }, rules: { targetScore: 5, timeLimit: 0 } };
  session.channels = createInputChannels();
  session.input = mergeInputChannels(session.channels);
  session._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
  session._padSuppress = createPadSuppressState();
  session._padRaw = createPadSuppressState();
  session._padLastRx = 0;
  session._isPauseCard = false;
  session.overlay = { hidden: true };
  session._cardButtons = [];
  session._cardActions = [];
  session._cardIndex = 0;
  session._creatureAnims = new Map();
  session._prevCreaturePos = new Map();
  session.last = 0;
  session.t = (k) => k;
  session.note = () => {};
  session._unlockAudio = () => {};
  session._updateOverlays = () => {};
  session.updateHud = () => {};
  session.renderer = { vfx: { consumeHitstop: () => false }, draw: () => {} };
  session.sim = {
    objects: [],
    update(_dt, inp) {
      simLog.push({ action: inp.action, jump: inp.jump, dash: inp.dash });
    },
  };

  let activePad = makePad({ buttons: { 0: true, 1: true, 9: true } }); // A, B, Menu held at Start!
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origRaf = globalThis.requestAnimationFrame;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { getGamepads: () => [activePad] },
  });
  globalThis.requestAnimationFrame = () => 1;

  try {
    // Seed initial held physical buttons as GameSession constructor / standalone Start does
    session._seedHeldGamepadButtons(null);
    assert.equal(session._padSuppress.a, true);
    assert.equal(session._padSuppress.b, true);
    assert.equal(session._padSuppress.menu, true);

    // Frame 1: A, B, Menu still held -> zero jump/action/dash/pause bleed!
    session.loop(16);
    assert.equal(session.paused, false, 'Held Menu at start must NOT immediately open pause');
    assert.deepEqual(simLog[0], { action: false, jump: false, dash: false });

    // Frame 2: A and B STILL suppressed, but player presses independent RT (7) and RB (5)!
    activePad = makePad({ buttons: { 0: true, 1: true, 5: true, 7: true } });
    session.loop(32);
    assert.equal(simLog[1].action, true, 'Independent RT still triggers action while A is suppressed');
    assert.equal(simLog[1].jump, false, 'Suppressed A still blocks jump');
    assert.equal(simLog[1].dash, true, 'Independent RB still triggers dash while B is suppressed');

    // Frame 3: Release everything -> clears suppression
    activePad = makePad({});
    session.loop(48);
    assert.equal(session._padSuppress.a, false);
    assert.equal(session._padSuppress.b, false);
    assert.equal(session._padSuppress.menu, false);

    // Simulate Pause Card open, then close with B (button 1) -> B must NOT bleed dash into gameplay!
    session.paused = true;
    session._isPauseCard = true;
    session.overlay.hidden = false;
    session._cardButtons = [{ id: 'resume' }];
    session._cardActions = [{ label: 'Resume', action: () => {} }];
    activePad = makePad({ buttons: { 1: true } });
    session.loop(64);
    assert.equal(session.paused, false, 'B closed pause card');
    assert.equal(session._padSuppress.b, true, 'B is suppressed until released');
    assert.equal(simLog[simLog.length - 1].dash, false, 'Pause close B must NOT bleed dash on same frame');

    // Next frame: B still held + RB pressed -> RB still dashes!
    activePad = makePad({ buttons: { 1: true, 5: true } });
    session.loop(80);
    assert.equal(simLog[simLog.length - 1].dash, true, 'RB still dashes while B is suppressed');
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    globalThis.requestAnimationFrame = origRaf;
  }
});

test('Phase 1: key-locked doors emit localized color key hints and mobile play hint clears touch controls', () => {
  const notes = [];
  const fakeSession = {
    destroyed: false,
    t: (k, p) => renderTranslate('en', k, p),
    sim: { goalRemaining: () => 4 },
    project: { rules: { targetScore: 5 } },
    note: (msg) => notes.push(msg),
    showStory: () => {},
    _triggerCreatureAnim: () => {},
    _haptic: () => {},
    showCard: () => {},
    _playEventSfx: () => {},
    renderer: { vfx: null },
  };
  GameSession.prototype.event.call(fakeSession, { type: 'locked', color: 'blue' });
  GameSession.prototype.event.call(fakeSession, { type: 'locked', value: 4 });
  assert.equal(notes[0], 'Needs a blue key to open.');
  assert.equal(notes[1], 'Find 4 more to open the portal.');

  fakeSession.t = (k, p) => renderTranslate('zh-CN', k, p);
  GameSession.prototype.event.call(fakeSession, { type: 'locked', color: 'gold' });
  assert.equal(notes[2], '需要金色钥匙才能开门。');

  assert.ok(playerStyles.includes('@media (max-width:899px), (pointer:coarse){.game-hint{bottom:calc(var(--safe-b,0px) + 136px)'));
  assert.ok(playerStyles.includes('.game-hint.hint-hidden{opacity:0}'));
});

test('Pass 2: selectPrimaryGamepad, Simulation show/hide/chest/drive, VFX bullet priority & Audio visibility', () => {
  // 1. selectPrimaryGamepad prefers standard mapping
  const nonStd = makePad({ connected: true });
  nonStd.index = 0; nonStd.mapping = '';
  const std = makePad({ connected: true });
  std.index = 1; std.mapping = 'standard';
  assert.equal(selectPrimaryGamepad([nonStd, std]), std);

  // 2. Simulation show/hide visible sync, chest before collect, analog drive
  const proj = makeProject('quest', 'en');
  proj.scenes[0].objects = [
    { id: 'p1', kind: 'car', x: 0, y: 0, z: 0, scale: 1, visible: true, behaviors: [{ type: 'drive', enabled: true, speed: 6 }] },
    { id: 'c1', kind: 'chest', x: 0, y: 0, z: 0, scale: 1, visible: true, behaviors: [{ type: 'collect', enabled: true }, { type: 'chest', enabled: true, gives: 'score:3' }] },
    { id: 'g1', kind: 'crate', group: '门', x: 5, y: 0, z: 5, scale: 1, visible: false, behaviors: [] },
  ];
  const sim = new Simulation(proj, 0);
  const doorObj = sim.objects.find(o => o.id === 'g1');
  sim.act('show', { group: '门' }, {});
  assert.equal(doorObj.visible, true);
  sim.act('hide', { group: '门' }, {});
  assert.equal(doorObj.visible, false);

  sim.update(0.1, { up: false, down: false, left: false, right: false, moveX: 0.6, moveZ: -0.8 });
  const chestObj = sim.objects.find(o => o.id === 'c1');
  assert.equal(chestObj.opened, true, 'Chest opens before collect removes object');
  assert.ok(Math.hypot(sim.player.x, sim.player.z) > 0, 'Analog moveX/moveZ drives vehicle');

  // 3. VFX bullet-first 180 slot budget
  const vfx = new VfxSystem('3d');
  const emittedTypes = [];
  vfx.emit = (_x, _y, _z, _vx, _vy, _vz, _sz, _col, _l, _g, _d, _b, shape) => { emittedTypes.push(shape); };
  vfx.syncSimItems(new Array(220).fill({ x: 0, y: 0, z: 0 }), new Array(15).fill({ x: 1, y: 1, z: 1, from: 'player' }));
  assert.equal(emittedTypes.length, 180);
  assert.equal(emittedTypes.slice(0, 15).every(s => s === emittedTypes[0]), true, 'First 15 slots reserved for bullets');

  // 4. unlockWebAudio running short-circuit & onVisChange pauses htmlMusic even without _sharedCtx
  const realAC = globalThis.AudioContext;
  const realAudio = globalThis.Audio;
  const realDoc = globalThis.document;
  let silentBuffers = 0;
  let visCb = null;
  let pausedHtml = 0;
  globalThis.document = {
    hidden: false,
    addEventListener(ev, fn) { if (ev === 'visibilitychange') visCb = fn; },
    removeEventListener() {},
  };
  globalThis.Audio = function MockAudio() {
    this.pause = () => { pausedHtml += 1; };
    this.play = () => Promise.resolve();
  };
  const sp = createSoundPlayer({});
  sp.startMusic('a1', [{ id: 'a1', kind: 'audio', src: '/local.mp3' }]);
  globalThis.document.hidden = true;
  if (visCb) visCb();
  assert.equal(pausedHtml, 1, 'onVisChange pauses htmlMusic even before _sharedCtx exists');
  sp.destroy();

  globalThis.AudioContext = function MockAC() {
    this.state = 'running';
    this.destination = {};
    this.createBufferSource = () => { silentBuffers += 1; return { connect() {}, start() {} }; };
    this.createBuffer = () => ({});
  };
  try {
    unlockWebAudio();
    assert.equal(silentBuffers, 0, 'unlockWebAudio skips dummy buffer creation when already running');
  } finally {
    globalThis.AudioContext = realAC;
    globalThis.Audio = realAudio;
    globalThis.document = realDoc;
  }
});
