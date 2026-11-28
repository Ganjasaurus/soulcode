import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GameSession,
  createInputChannels,
  clearChannel,
  mergeInputChannels,
  pollGamepadState,
  syncMuteButtonState,
  playerStyles,
} from '../src/runtime.js';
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
  ];
  for (const rel of files) {
    const src = readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
    assert.equal(/https?:\/\//i.test(src), false, rel + ' must not contain http(s):// literals');
    assert.equal(/\.replaceAll\s*\(/.test(src), false, rel + ' must not use String.prototype.replaceAll');
    assert.equal(/\bqueueMicrotask\s*\(/.test(src), false, rel + ' must not use queueMicrotask');
    assert.equal(/Object\.fromEntries\s*\(/.test(src), false, rel + ' must not use Object.fromEntries');
    assert.equal(/<form\b/i.test(src), false, rel + ' must not contain <form>');
  }
});
