// SoulCode v2.0 GameSession Runtime & Input Architecture
// - P0 Fix: 4 isolated input channels (keyboard, touch, gamepad, gyro) merged per frame (idle pad never wipes keys/touch!)
// - P1 Fix: Gamepad card navigation (auto-focus, D-pad/stick, A confirm, B back), Menu pause card, right-stick vertical pitch
// - Chrome 61 safe: zero queueMicrotask, zero replaceAll, zero globalThis, zero #RRGGBBAA/inset/flex-gap/min() in playerStyles
// - RedNote safe: HUD clears --cap-b / --safe-t / --safe-b, integrates xhsSdk haptics/gyro/wakelock/leaderboard via getPlatform()

import { Simulation } from './simulation.js';
import { has, clamp } from './model.js';
import { Renderer } from './renderer.js';
import { esc } from './art.js';
import {
  EVENT_SFX,
  KEY_COLORS,
  getPlatform,
  createRegisteredSoundPlayer,
} from './contracts.js';
import { audio as registerConsoleAudio } from './console-kit.js';
import { renderTranslate } from './i18n/render.js';

export const playerStyles = [
  '.game-hud{position:absolute;top:var(--cap-b,calc(var(--safe-t,0px) + 16px));left:16px;right:16px;display:flex;pointer-events:none;z-index:8;align-items:center;font:600 13px system-ui,sans-serif;color:#ecfbff}',
  '.game-hud > * + *{margin-left:8px}',
  '.hud-pill{padding:9px 14px;border:1px solid rgba(91,188,197,0.22);border-radius:12px;background:rgba(16,30,43,0.86);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);white-space:nowrap}',
  '.hud-pill[hidden]{display:none}',
  '.hud-spacer{flex:1}',
  '.hud-boss{position:absolute;top:calc(var(--cap-b,calc(var(--safe-t,0px) + 16px)) + 48px);left:50%;transform:translateX(-50%);width:86%;max-width:340px;padding:7px 12px;border-radius:12px;background:rgba(20,16,34,0.88);border:1px solid rgba(255,112,140,0.45);color:#ffeef2;font:600 12px system-ui,sans-serif;z-index:8;pointer-events:none}',
  '.hud-boss[hidden]{display:none}',
  '.hud-boss-bar{height:8px;margin-top:5px;border-radius:6px;background:rgba(255,255,255,0.14);overflow:hidden}',
  '.hud-boss-fill{height:100%;background:#ff5c7c;transition:width 0.14s ease}',
  '.game-hint{position:absolute;bottom:calc(var(--safe-b,0px) + 16px);left:50%;transform:translateX(-50%);padding:9px 16px;color:#d5eaf0;font:12px system-ui,sans-serif;background:rgba(18,32,43,0.85);border:1px solid rgba(255,255,255,0.1);border-radius:10px;white-space:nowrap;z-index:8;max-width:92%;overflow:hidden;text-overflow:ellipsis;pointer-events:none;transition:opacity 0.35s ease}',
  '.game-hint.hint-hidden{opacity:0}',
  '.game-overlay{position:absolute;top:0;right:0;bottom:0;left:0;display:flex;align-items:center;justify-content:center;z-index:12;background:rgba(11,19,44,0.52);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}',
  '.game-overlay[hidden]{display:none}',
  '.game-card{width:90%;max-width:440px;padding:28px;background:rgba(21,34,46,0.95);border:1px solid rgba(109,224,239,0.35);border-radius:22px;box-shadow:0 24px 80px rgba(0,0,0,0.55);text-align:center;color:#f0fbff;font:14px system-ui,sans-serif}',
  '.game-card h2{font-size:26px;letter-spacing:-0.6px;margin:10px 0}',
  '.game-card p{line-height:1.65;color:#adc3ce;margin:0 0 14px}',
  '.game-card .game-big{font-size:40px;display:block}',
  '.game-card button{display:block;background:#4cdef1;border:2px solid transparent;border-radius:12px;padding:13px 18px;width:100%;min-height:46px;color:#10313b;font:700 14px system-ui,sans-serif;cursor:pointer;margin-top:10px;outline:none}',
  '.game-card button.secondary{background:#263847;color:#d4eff6}',
  '.game-card button.pad-focus,.game-card button:focus{border-color:#ffd54a;box-shadow:0 0 0 3px rgba(255,213,74,0.35)}',
  '.touch-controls{position:absolute;bottom:calc(var(--safe-b,0px) + 28px);left:20px;right:20px;display:flex;justify-content:space-between;align-items:flex-end;pointer-events:none;z-index:10;opacity:0.62}',
  '.touch-controls:hover{opacity:1}',
  '.touch-controls .dpad{display:grid;grid-template-columns:repeat(3,46px);grid-template-rows:repeat(2,44px);grid-gap:5px}',
  '.touch-controls button{pointer-events:auto;background:rgba(34,56,72,0.82);border:1px solid rgba(136,217,232,0.38);color:#effaff;font:700 19px system-ui,sans-serif;border-radius:12px;touch-action:none;-webkit-user-select:none;user-select:none;min-width:44px;min-height:44px}',
  '.touch-controls .touch-action{height:60px;width:60px}',
  '.touch-controls .touch-interact{height:46px;width:46px;margin-right:8px}',
  '.touch-controls .touch-dash{height:46px;width:46px;margin-right:8px}',
  '.touch-controls .touch-dash[hidden]{display:none}',
  '.touch-controls .touch-attack,.touch-controls .touch-parry{height:46px;width:46px;margin-right:8px}',
  '.touch-controls .touch-attack[hidden],.touch-controls .touch-parry[hidden]{display:none}',
  '.touch-controls .up{grid-column:2}',
  '.touch-controls .left{grid-row:2}',
  '.touch-controls .down{grid-row:2}',
  '.touch-controls .right{grid-row:2}',
  '.touch-controls .actions{display:flex;align-items:flex-end}',
  '.game-note{position:absolute;left:50%;top:calc(var(--cap-b,calc(var(--safe-t,0px) + 16px)) + 52px);transform:translateX(-50%);background:#172d3e;color:#c1f5ff;padding:11px 16px;border:1px solid rgba(84,205,219,0.42);border-radius:12px;z-index:11;font:13px system-ui,sans-serif;text-align:center;max-width:88%}',
  '.game-note[hidden]{display:none}',
  '.hud-remix-btn{pointer-events:auto;cursor:pointer;background:#4cdef1;color:#0f2e3a;border:1px solid #96f3ff;font-weight:800}',
  '.game-speech{position:absolute;z-index:13;width:88%;max-width:340px;padding:12px 14px;border-radius:16px;background:rgba(16,30,42,0.95);border:1.5px solid rgba(114,228,248,0.55);color:#effaff;font:14px system-ui,sans-serif;box-shadow:0 14px 40px rgba(0,0,0,0.48)}',
  '.game-speech[hidden]{display:none}',
  '.game-speech.docked{left:50%;bottom:calc(var(--safe-b,0px) + 128px);transform:translateX(-50%)}',
  '.game-speech-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;font-size:12px;font-weight:800;color:#72e7f7}',
  '.game-speech-text{margin:0;line-height:1.5;min-height:22px;color:#eaf8ff;word-break:break-word;cursor:pointer}',
  '.game-speech-choices{display:flex;flex-direction:column;margin-top:8px}',
  '.game-speech-choices > button + button{margin-top:6px}',
  '.game-speech-btn{display:block;width:100%;text-align:left;padding:9px 12px;min-height:40px;border-radius:10px;border:1px solid rgba(122,226,248,0.35);background:rgba(32,54,70,0.92);color:#eaf8ff;font:600 13px system-ui,sans-serif;cursor:pointer}',
  '.game-speech-btn.pad-focus,.game-speech-btn:focus{border-color:#ffd54a;background:rgba(56,92,118,0.96);outline:none}',
  '.game-speech-btn[disabled]{opacity:0.45}',
  '.game-flash{position:absolute;top:0;right:0;bottom:0;left:0;pointer-events:none;z-index:9;opacity:0;transition:opacity 0.06s linear}',
  '.game-floats{position:absolute;top:0;right:0;bottom:0;left:0;pointer-events:none;z-index:10;overflow:hidden}',
  '.game-float-num{position:absolute;font:800 15px system-ui,sans-serif;text-shadow:0 2px 6px rgba(0,0,0,0.75);white-space:nowrap;transform:translate(-50%,-50%)}',
  '@media (pointer:fine) and (min-width:900px){.touch-controls{display:none}}',
  '@media (max-width:899px), (pointer:coarse){.game-hint{bottom:calc(var(--safe-b,0px) + 136px);font-size:11px;padding:7px 12px}}',
  '@media (max-width:899px){.game-note,.hud-boss{top:calc(var(--cap-b,calc(var(--safe-t,0px) + 16px)) + 114px)}}',
  '@media (max-width:600px){.hud-pill{padding:7px 10px;font-size:12px}.hud-title{min-width:0;max-width:110px;overflow:hidden;text-overflow:ellipsis}}',
].join('');

// ---------------------------------------------------------------------------
// Pure, Unit-Testable 4-Channel Input Merger & Gamepad Poller (P0 + P1 Fixes)
// ---------------------------------------------------------------------------

const BOOL_KEYS = [
  'up',
  'down',
  'left',
  'right',
  'turnLeft',
  'turnRight',
  'action',
  'jump',
  'attack',
  'dash',
  'parry',
  'interact',
];

function emptyChannel() {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    turnLeft: false,
    turnRight: false,
    action: false,
    jump: false,
    attack: false,
    dash: false,
    parry: false,
    interact: false,
    moveX: 0,
    moveZ: 0,
    lookX: 0,
    lookY: 0,
    gyroX: 0,
    gyroY: 0,
  };
}

export function createInputChannels() {
  return {
    keyboard: emptyChannel(),
    touch: emptyChannel(),
    gamepad: emptyChannel(),
    gyro: emptyChannel(),
  };
}

export function clearChannel(ch) {
  if (!ch) return;
  for (let i = 0; i < BOOL_KEYS.length; i++) ch[BOOL_KEYS[i]] = false;
  ch.moveX = 0;
  ch.moveZ = 0;
  ch.lookX = 0;
  ch.lookY = 0;
  ch.gyroX = 0;
  ch.gyroY = 0;
}

/**
 * Merges 4 isolated input sources cleanly.
 * An idle gamepad NEVER clears held keyboard, touch, or gyro inputs (P0 fix!).
 */
export function mergeInputChannels(channels) {
  const k = channels.keyboard || emptyChannel();
  const t = channels.touch || emptyChannel();
  const p = channels.gamepad || emptyChannel();
  const g = channels.gyro || emptyChannel();

  const out = {
    up: Boolean(k.up || t.up || p.up || g.up),
    down: Boolean(k.down || t.down || p.down || g.down),
    left: Boolean(k.left || t.left || p.left || g.left),
    right: Boolean(k.right || t.right || p.right || g.right),
    turnLeft: Boolean(k.turnLeft || t.turnLeft || p.turnLeft),
    turnRight: Boolean(k.turnRight || t.turnRight || p.turnRight),
    action: Boolean(k.action || t.action || p.action),
    jump: Boolean(k.jump || t.jump || p.jump || k.action || t.action),
    attack: Boolean(k.attack || t.attack || p.attack),
    dash: Boolean(k.dash || t.dash || p.dash),
    parry: Boolean(k.parry || t.parry || p.parry),
    interact: Boolean(k.interact || t.interact || p.interact),
    moveX: 0,
    moveZ: 0,
    moveYaw: 0,
    lookPitch: 0,
    gyroX: clamp(g.gyroX || 0, -1, 1),
    gyroY: clamp(g.gyroY || 0, -1, 1),
    lookX: clamp((p.lookX || 0) + (t.lookX || 0), -1, 1),
    lookY: clamp((p.lookY || 0) + (t.lookY || 0), -1, 1),
  };

  // Combine discrete + analog horizontal movement smoothly
  const discX = (out.right ? 1 : 0) - (out.left ? 1 : 0);
  const discZ = (out.down ? 1 : 0) - (out.up ? 1 : 0);
  const analogX = (p.moveX || 0) + (t.moveX || 0) + (g.gyroX || 0);
  const analogZ = (p.moveZ || 0) + (t.moveZ || 0) + (g.gyroY || 0);
  let mx = discX !== 0 ? discX : analogX;
  let mz = discZ !== 0 ? discZ : analogZ;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }
  out.moveX = mx;
  out.moveZ = mz;
  return out;
}

export function readGamepads() {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
    const raw = navigator.getGamepads();
    return raw ? Array.from(raw) : [];
  } catch (e) {
    return [];
  }
}

export function selectPrimaryGamepad(pads) {
  const list = Array.isArray(pads) ? pads : [];
  return list.find((p) => p && p.connected !== false && p.mapping === 'standard') ||
    list.find((p) => p && p.connected !== false) ||
    null;
}

const PAD_BUTTON_MAP = [
  ['a', 0],
  ['b', 1],
  ['x', 2],
  ['y', 3],
  ['lb', 4],
  ['rb', 5],
  ['lt', 6],
  ['rt', 7],
  ['menu', 9],
];

export function createPadSuppressState() {
  return { a: false, b: false, x: false, y: false, lb: false, rb: false, lt: false, rt: false, menu: false };
}

export function captureHeldPadButtons(gp) {
  const held = createPadSuppressState();
  if (!gp || gp.connected === false) return held;
  for (let i = 0; i < PAD_BUTTON_MAP.length; i++) {
    held[PAD_BUTTON_MAP[i][0]] = btnPressed(gp, PAD_BUTTON_MAP[i][1]);
  }
  return held;
}

function applyPadChannelButtons(padChannel, raw, suppress, rx) {
  const sup = suppress || null;
  const effA = Boolean(raw.a && !(sup && sup.a));
  const effB = Boolean(raw.b && !(sup && sup.b));
  const effX = Boolean(raw.x && !(sup && sup.x));
  const effY = Boolean(raw.y && !(sup && sup.y));
  const effLB = Boolean(raw.lb && !(sup && sup.lb));
  const effRB = Boolean(raw.rb && !(sup && sup.rb));
  const effLT = Boolean(raw.lt && !(sup && sup.lt));
  const effRT = Boolean(raw.rt && !(sup && sup.rt));

  padChannel.turnLeft = (rx || 0) < 0 || effLB;
  padChannel.turnRight = (rx || 0) > 0 || effRB;
  padChannel.action = effA || effRT;
  padChannel.jump = effA;
  padChannel.attack = effX || effRT;
  padChannel.dash = effB || effRB;
  padChannel.parry = effLT || effLB;
  padChannel.interact = effY || effX;
}

function btnPressed(gp, idx) {
  const b = gp && gp.buttons && gp.buttons[idx];
  if (!b) return false;
  return typeof b === 'object' ? Boolean(b.pressed || b.value > 0.5) : b > 0.5;
}

function deadzoneAxis(val, dz) {
  const v = Number(val) || 0;
  if (Math.abs(v) < dz) return 0;
  const sign = v < 0 ? -1 : 1;
  return sign * ((Math.abs(v) - dz) / (1 - dz));
}

/**
 * Reads a standard Gamepad into the isolated `padChannel` and computes rising edges
 * for Menu pause, card navigation (D-pad / Left Stick / A / B), and Right Stick lookX/lookY.
 * Reserves digital directional flags strictly for D-pad so analog sticks preserve graded walk speed,
 * and supports per-button release suppression without blocking independent bumper/trigger bindings.
 */
export function pollGamepadState(gp, padChannel, prevState, dz = 0.25, suppressState = null) {
  const prev = prevState || { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
  const raw = createPadSuppressState();
  const edges = { a: false, b: false, menu: false, navUp: false, navDown: false, active: false, raw: raw, rx: 0 };

  if (!gp || gp.connected === false) {
    clearChannel(padChannel);
    prev.a = prev.b = prev.menu = prev.up = prev.down = prev.left = prev.right = false;
    if (suppressState) {
      for (let i = 0; i < PAD_BUTTON_MAP.length; i++) suppressState[PAD_BUTTON_MAP[i][0]] = false;
    }
    return edges;
  }

  const lx = deadzoneAxis(gp.axes && gp.axes[0], dz);
  const ly = deadzoneAxis(gp.axes && gp.axes[1], dz);
  const rx = deadzoneAxis(gp.axes && gp.axes[2], 0.2);
  const ry = deadzoneAxis(gp.axes && gp.axes[3], 0.2);

  const dUp = btnPressed(gp, 12);
  const dDown = btnPressed(gp, 13);
  const dLeft = btnPressed(gp, 14);
  const dRight = btnPressed(gp, 15);
  raw.a = btnPressed(gp, 0);
  raw.b = btnPressed(gp, 1);
  raw.x = btnPressed(gp, 2);
  raw.y = btnPressed(gp, 3);
  raw.lb = btnPressed(gp, 4);
  raw.rb = btnPressed(gp, 5);
  raw.lt = btnPressed(gp, 6);
  raw.rt = btnPressed(gp, 7);
  raw.menu = btnPressed(gp, 9);

  if (suppressState) {
    for (let i = 0; i < PAD_BUTTON_MAP.length; i++) {
      const k = PAD_BUTTON_MAP[i][0];
      if (!raw[k]) suppressState[k] = false;
    }
  }

  // Reserve digital directional flags strictly for D-pad; keep analog stick magnitude in moveX/moveZ.
  padChannel.left = dLeft;
  padChannel.right = dRight;
  padChannel.up = dUp;
  padChannel.down = dDown;
  const dpadX = (dRight ? 1 : 0) - (dLeft ? 1 : 0);
  const dpadZ = (dDown ? 1 : 0) - (dUp ? 1 : 0);
  padChannel.moveX = dpadX !== 0 ? dpadX : lx;
  padChannel.moveZ = dpadZ !== 0 ? dpadZ : ly;
  padChannel.lookX = rx;
  padChannel.lookY = ry;

  applyPadChannelButtons(padChannel, raw, suppressState, rx);

  const navUpNow = dUp || ly < -0.5;
  const navDownNow = dDown || ly > 0.5;

  edges.a = raw.a && !prev.a && !(suppressState && suppressState.a);
  edges.b = raw.b && !prev.b && !(suppressState && suppressState.b);
  edges.menu = raw.menu && !prev.menu && !(suppressState && suppressState.menu);
  edges.navUp = navUpNow && !prev.up;
  edges.navDown = navDownNow && !prev.down;
  edges.rx = rx;
  edges.active = Boolean(
    lx || ly || rx || ry || dUp || dDown || dLeft || dRight ||
    raw.a || raw.b || raw.x || raw.y || raw.lb || raw.rb || raw.lt || raw.rt || raw.menu
  );

  prev.a = raw.a;
  prev.b = raw.b;
  prev.menu = raw.menu;
  prev.up = navUpNow;
  prev.down = navDownNow;
  prev.left = dLeft || lx < -0.5;
  prev.right = dRight || lx > 0.5;
  return edges;
}

export function syncMuteButtonState(btn, muted, tFn) {
  if (!btn) return;
  const tr = typeof tFn === 'function' ? tFn : (k) => renderTranslate('en', k);
  btn.textContent = tr(muted ? 'play.soundOff' : 'play.soundOn');
  btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
}

// ---------------------------------------------------------------------------
// GameSession Class
// ---------------------------------------------------------------------------

export class GameSession {
  constructor({
    host,
    project,
    sceneIndex = 0,
    renderer = null,
    muted = undefined,
    lang = undefined,
    t = null,
    soundPlayer = null,
    platform = null,
    onStop = () => {},
    onPauseChange = null,
    suppressPadButtons = null,
    remixMode = false,
    onRemix = null,
  }) {
    this.host = host;
    this.project = project;
    this.startIndex = sceneIndex;
    this.onStop = onStop;
    this.onRemix = typeof onRemix === 'function' ? onRemix : onStop;
    this.remixMode = Boolean(remixMode);
    this.onPauseChange = typeof onPauseChange === 'function' ? onPauseChange : null;
    this.ownsRenderer = !renderer;
    this.lang = lang || project.lang || (typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || '') ? 'zh-CN' : 'en');
    this.t = typeof t === 'function' ? t : (key, params) => renderTranslate(this.lang, key, params);
    this.platform = platform || getPlatform().sdk;

    if (renderer) {
      this.renderer = renderer;
    } else {
      try {
        this.renderer = new Renderer(host, project.mode, {
          onContextChange: (status) => this._handleContextChange(status),
        });
      } catch (e) {
        host.querySelectorAll('canvas').forEach((c) => c.remove());
        this.renderer = new Renderer(host, '2d');
      }
    }
    this.renderer.configure(project.camera);

    this.channels = createInputChannels();
    this.input = mergeInputChannels(this.channels);
    this.lastInputSource = 'keyboard';
    this._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
    this._padSuppress = createPadSuppressState();
    this._padRaw = createPadSuppressState();
    this._padLastRx = 0;
    this._activePadKey = '';
    this._suppressPadActionUntilRelease = false;
    this._seedHeldGamepadButtons(suppressPadButtons);
    this._cardButtons = [];
    this._cardActions = [];
    this._cardIndex = 0;
    this._isPauseCard = false;
    this._creatureAnims = new Map();
    this._prevCreaturePos = new Map();
    this._spentChoices = new Set();
    this._dialogueState = null;

    this.paused = false;
    this.muted = muted !== undefined ? Boolean(muted) : !project.sound;
    this.audioCtx = null;
    this.activeAudio = new Set();
    this.soundPlayer = soundPlayer || createRegisteredSoundPlayer();
    if (this.soundPlayer && typeof this.soundPlayer.setMuted === 'function') {
      this.soundPlayer.setMuted(this.muted);
    }
    this.destroyed = false;

    const showDash = this._projectHasBehavior('dash');
    const showAttack = this._projectHasBehavior('melee');
    const showParry = this._projectHasBehavior('parry');
    this.ui = document.createElement('div');
    this.ui.className = 'player-ui';
    this.ui.innerHTML = [
      '<div class="game-hud">',
      '<div class="hud-pill hud-title"></div>',
      '<div class="hud-spacer"></div>',
      '<div class="hud-pill hud-keys" hidden></div>',
      '<div class="hud-pill hud-score"></div>',
      '<div class="hud-pill hud-hearts"></div>',
      '<div class="hud-pill hud-time" hidden></div>',
      (this.remixMode ? '<button type="button" id="hud-remix-btn" class="hud-pill hud-remix-btn">' + esc(this.t('play.remixBtn')) + '</button>' : ''),
      '</div>',
      '<div class="hud-boss" hidden><div class="hud-boss-name"></div><div class="hud-boss-bar"><div class="hud-boss-fill" style="width:100%"></div></div></div>',
      '<div class="game-hint">' + esc(this._hintText()) + '</div>',
      '<div class="touch-controls">',
      '<div class="dpad">',
      '<button type="button" class="up" data-key="up" aria-label="' + esc(this.t('hud.moveUp')) + '">↑</button>',
      '<button type="button" class="left" data-key="left" aria-label="' + esc(this.t('hud.moveLeft')) + '">←</button>',
      '<button type="button" class="down" data-key="down" aria-label="' + esc(this.t('hud.moveDown')) + '">↓</button>',
      '<button type="button" class="right" data-key="right" aria-label="' + esc(this.t('hud.moveRight')) + '">→</button>',
      '</div>',
      '<div class="actions">',
      '<button type="button" class="touch-parry" data-key="parry"' + (showParry ? '' : ' hidden') + ' aria-label="' + esc(this.t('hud.parry')) + '">🛡</button>',
      '<button type="button" class="touch-attack" data-key="attack"' + (showAttack ? '' : ' hidden') + ' aria-label="' + esc(this.t('hud.attack')) + '">⚔</button>',
      '<button type="button" class="touch-dash" data-key="dash"' + (showDash ? '' : ' hidden') + ' aria-label="' + esc(this.t('hud.dash')) + '">»</button>',
      '<button type="button" class="touch-interact" data-key="interact" aria-label="' + esc(this.t('hud.talk')) + '">E</button>',
      '<button type="button" class="touch-action" data-key="action" aria-label="' + esc(this.t('hud.action')) + '">✦</button>',
      '</div>',
      '</div>',
      '<div class="game-flash"></div>',
      '<div class="game-floats"></div>',
      '<div class="game-overlay" hidden></div>',
      '<div class="game-speech" hidden role="dialog" aria-modal="false"></div>',
      '<div class="game-note" hidden></div>',
    ].join('');
    host.append(this.ui);

    this.overlay = this.ui.querySelector('.game-overlay');
    this.speechEl = this.ui.querySelector('.game-speech');
    const remixBtn = this.ui.querySelector('#hud-remix-btn');
    if (remixBtn) remixBtn.onclick = () => this.onRemix();
    this.flashEl = this.ui.querySelector('.game-flash');
    this.floatsEl = this.ui.querySelector('.game-floats');
    this._floatPool = [];

    this.keymap = {
      q: 'turnLeft', Q: 'turnLeft',
      r: 'turnRight', R: 'turnRight',
      ArrowUp: 'up', w: 'up', W: 'up',
      ArrowDown: 'down', s: 'down', S: 'down',
      ArrowLeft: 'left', a: 'left', A: 'left',
      ArrowRight: 'right', d: 'right', D: 'right',
      ' ': 'action',
      e: 'interact', E: 'interact', f: 'interact', F: 'interact',
      Shift: 'dash', k: 'dash', K: 'dash', x: 'dash', X: 'dash',
      j: 'attack', J: 'attack', z: 'attack', Z: 'attack',
      c: 'parry', C: 'parry', l: 'parry', L: 'parry',
    };

    this.keydown = (e) => {
      this._unlockAudio();
      if (this._dialogueState) {
        const ds = this._dialogueState;
        const nCh = ds.choiceBtns ? ds.choiceBtns.length : 0;
        if (e.key === 'Escape') {
          e.preventDefault();
          this._closeDialogue();
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
          if (nCh > 1) {
            e.preventDefault();
            this._moveDialogueFocus(-1);
          }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
          if (nCh > 1) {
            e.preventDefault();
            this._moveDialogueFocus(1);
          }
          return;
        }
        if (e.key >= '1' && e.key <= '4') {
          if (e.repeat) return;
          const di = Number(e.key) - 1;
          if (di < nCh && ds.choiceBtns[di] && !ds.choiceBtns[di].disabled && performance.now() >= ds.guardUntil) {
            e.preventDefault();
            this._pickDialogueChoice(di);
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'e' || e.key === 'E') {
          if (e.repeat) return;
          e.preventDefault();
          if (ds.pos < ds.chars.length) {
            this._finishTypewriter();
          } else if (performance.now() >= ds.guardUntil) {
            if (nCh > 0) this._pickDialogueChoice(ds.focusIndex);
            else this._closeDialogue();
          }
          return;
        }
        return;
      }
      if (e.key === 'Escape') {
        if (this._isPauseCard && !this.overlay.hidden) {
          this._closePauseCard();
          return;
        }
        this.onStop();
        return;
      }
      if ((e.key === 'p' || e.key === 'P') && (this.overlay.hidden || this._isPauseCard)) {
        e.preventDefault();
        this.togglePauseMenu();
        return;
      }
      if (!this.overlay.hidden && this._cardButtons.length) {
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
          e.preventDefault();
          this._moveCardFocus(-1);
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
          e.preventDefault();
          this._moveCardFocus(1);
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this._activateCardIndex(this._cardIndex);
          return;
        }
      }
      const key = this.keymap[e.key];
      if (key) {
        e.preventDefault();
        this.channels.keyboard[key] = true;
        if (!this.paused && this._tapLatch && Object.prototype.hasOwnProperty.call(this._tapLatch, key)) {
          this._tapLatch[key] = true;
        }
        this.lastInputSource = 'keyboard';
        this._dismissHint();
      }
    };

    this.keyup = (e) => {
      const key = this.keymap[e.key];
      if (key) {
        e.preventDefault();
        this.channels.keyboard[key] = false;
      }
    };

    this.blur = () => {
      clearChannel(this.channels.keyboard);
      clearChannel(this.channels.touch);
    };

    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', this.keyup);
    window.addEventListener('blur', this.blur);

    const touchBtns = this.ui.querySelectorAll('[data-key]');
    for (let i = 0; i < touchBtns.length; i++) {
      const b = touchBtns[i];
      b.onpointerdown = (e) => {
        e.preventDefault();
        this._unlockAudio();
        this._dismissHint();
        try { b.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.channels.touch[b.dataset.key] = true;
        if (!this.paused && this._tapLatch && Object.prototype.hasOwnProperty.call(this._tapLatch, b.dataset.key)) {
          this._tapLatch[b.dataset.key] = true;
        }
        this.lastInputSource = 'touch';
      };
      b.onpointerup = b.onpointercancel = () => {
        this.channels.touch[b.dataset.key] = false;
      };
    }

    this.worldClick = (e) => {
      this._unlockAudio();
      if (this.paused || !this.sim || this.lookMoved || e.target !== this.renderer.canvas) {
        this.lookMoved = false;
        return;
      }
      const id = this.renderer.hit(e.clientX, e.clientY, this.sim.objects);
      const o = this.sim.objects.find((obj) => obj.id === id);
      const p = this.sim.player;
      const inRange = o && p && (this.sim.side
        ? (Math.abs(o.x - p.x) < 2.2 && Math.abs(o.y - p.y) < 2.2)
        : (Math.hypot(o.x - p.x, o.z - p.z) < 2.2 && Math.abs(o.y - p.y) < 2.2));
      if (o && has(o, 'talk') && (o.kind === 'button' || inRange)) {
        this._handleTalk(o);
      }
    };
    host.addEventListener('pointerup', this.worldClick);

    this.lookDown = (e) => {
      this._unlockAudio();
      this.lookMoved = false;
      const preset = this.project.camera && this.project.camera.preset;
      if (this.paused || (preset !== 'first' && preset !== 'third') || e.target !== this.renderer.canvas) return;
      this.lookDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { this.host.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    };
    this.lookMove = (e) => {
      if (!this.lookDrag || this.lookDrag.id !== e.pointerId) return;
      const dx = e.clientX - this.lookDrag.x;
      const dy = e.clientY - this.lookDrag.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.lookMoved = true;
      this.renderer.cameraYaw -= dx * 0.005;
      this.renderer.cameraPitch = clamp(this.renderer.cameraPitch + dy * 0.004, -1.2, 1.2);
      this.lookDrag.x = e.clientX;
      this.lookDrag.y = e.clientY;
    };
    this.lookUp = () => { this.lookDrag = null; };

    host.addEventListener('pointerdown', this.lookDown);
    host.addEventListener('pointermove', this.lookMove);
    host.addEventListener('pointerup', this.lookUp);
    host.addEventListener('pointercancel', this.lookUp);

    // Optional RedNote v9.55 wake-lock & gyroscope hooks
    if (this.platform && typeof this.platform.setKeepScreenOn === 'function') {
      try { this.platform.setKeepScreenOn(true); } catch (e) { /* noop */ }
    }
    this._stopGyro = null;
    if (project.world && project.world.gyro && this.platform && typeof this.platform.startGyro === 'function') {
      try {
        this._stopGyro = this.platform.startGyro((g) => {
          if (!g || this.destroyed) return;
          this.channels.gyro.gyroX = clamp(Number(g.gyroX) || 0, -1, 1);
          this.channels.gyro.gyroY = clamp(Number(g.gyroY) || 0, -1, 1);
        });
      } catch (e) { /* noop */ }
    }

    this.reset();
    this.playMusic();
    this.last = performance.now();
    this.frame = requestAnimationFrame((ts) => this.loop(ts));
  }

  _projectHasBehavior(type) {
    const scenes = (this.project && this.project.scenes) || [];
    for (let i = 0; i < scenes.length; i++) {
      const objs = scenes[i].objects || [];
      for (let j = 0; j < objs.length; j++) {
        if (has(objs[j], type)) return true;
      }
    }
    return false;
  }

  _dismissHint() {
    if (this._hintDismissed) return;
    this._hintDismissed = true;
    const hintEl = this.ui && this.ui.querySelector('.game-hint');
    if (hintEl) hintEl.classList.add('hint-hidden');
  }

  _hintText() {
    const isTouchOrNarrow =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width:899px), (pointer:coarse)').matches;
    if (isTouchOrNarrow) return this.t('play.hint.touch');
    const preset = this.project.camera && this.project.camera.preset;
    if (preset === 'side') return this.t('play.hint.side');
    if (preset === 'first' || preset === 'third') return this.t('play.hint.fps');
    if (this.project.genre === 'racing') return this.t('play.hint.racing');
    if (this.project.genre === 'shooter') return this.t('play.hint.shooter');
    return this.t('play.hint.default');
  }

  _handleContextChange(status) {
    if (status === 'lost') this.note(this.t('play.contextLost'));
    else if (status === 'restored') this.note(this.t('play.contextRestored'));
    else if (status === 'fallback2d') this.note(this.t('play.contextFallback'));
  }

  _unlockAudio() {
    if (this.soundPlayer && typeof this.soundPlayer.unlock === 'function') {
      this.soundPlayer.unlock();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  _haptic(type) {
    if (this.platform && typeof this.platform.vibrateShort === 'function') {
      try { this.platform.vibrateShort({ type: type || 'light' }); } catch (e) { /* noop */ }
    }
  }

  setPaused(nextPaused) {
    const next = Boolean(nextPaused);
    const changed = this.paused !== next;
    this.paused = next;
    if (changed && this.onPauseChange) {
      try { this.onPauseChange(this.paused); } catch (e) { /* noop */ }
    }
    return this.paused;
  }

  _seedHeldGamepadButtons(extraSuppressed) {
    if (!this._padSuppress) this._padSuppress = createPadSuppressState();
    if (!this._padPrev) {
      this._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
    }
    const pads = readGamepads();
    const gp = selectPrimaryGamepad(pads);
    this._activePadKey = gp ? ((gp.index !== undefined ? gp.index : 0) + '|' + (gp.id || '')) : '';
    if (gp) {
      const held = captureHeldPadButtons(gp);
      for (let i = 0; i < PAD_BUTTON_MAP.length; i++) {
        const k = PAD_BUTTON_MAP[i][0];
        if (held[k]) this._padSuppress[k] = true;
      }
      const lx = deadzoneAxis(gp.axes && gp.axes[0], 0.25);
      const ly = deadzoneAxis(gp.axes && gp.axes[1], 0.25);
      if (held.a) this._padPrev.a = true;
      if (held.b) this._padPrev.b = true;
      if (held.menu) this._padPrev.menu = true;
      if (btnPressed(gp, 12) || ly < -0.5) this._padPrev.up = true;
      if (btnPressed(gp, 13) || ly > 0.5) this._padPrev.down = true;
      if (btnPressed(gp, 14) || lx < -0.5) this._padPrev.left = true;
      if (btnPressed(gp, 15) || lx > 0.5) this._padPrev.right = true;
    }
    if (Array.isArray(extraSuppressed)) {
      for (let i = 0; i < extraSuppressed.length; i++) {
        const key = extraSuppressed[i];
        if (Object.prototype.hasOwnProperty.call(this._padSuppress, key)) {
          this._padSuppress[key] = true;
          if (Object.prototype.hasOwnProperty.call(this._padPrev, key)) this._padPrev[key] = true;
        }
      }
    } else if (extraSuppressed && typeof extraSuppressed === 'object') {
      const keys = Object.keys(extraSuppressed);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (extraSuppressed[key] && Object.prototype.hasOwnProperty.call(this._padSuppress, key)) {
          this._padSuppress[key] = true;
          if (Object.prototype.hasOwnProperty.call(this._padPrev, key)) this._padPrev[key] = true;
        }
      }
    }
    this._suppressPadActionUntilRelease = Boolean(this._padSuppress.a);
  }

  _consumePadButton(btnKey) {
    if (!this._padSuppress) this._padSuppress = createPadSuppressState();
    const key = btnKey === true ? 'a' : btnKey;
    if (key && Object.prototype.hasOwnProperty.call(this._padSuppress, key)) {
      this._padSuppress[key] = true;
    }
    this._suppressPadActionUntilRelease = Boolean(this._padSuppress.a);
    if (this._padRaw) {
      applyPadChannelButtons(this.channels.gamepad, this._padRaw, this._padSuppress, this._padLastRx || 0);
    } else if (key === 'a') {
      this.channels.gamepad.action = false;
      this.channels.gamepad.jump = false;
    } else if (key === 'b') {
      this.channels.gamepad.dash = false;
    }
  }

  reset() {
    this.setPaused(false);
    this._isPauseCard = false;
    this._seedHeldGamepadButtons(null);
    if (this._padPrev && this._padPrev.a) this._padSuppress.a = true;
    if (this._padPrev && this._padPrev.b) this._padSuppress.b = true;
    if (this._padPrev && this._padPrev.menu) this._padSuppress.menu = true;
    this._suppressPadActionUntilRelease = Boolean(this._padSuppress.a);
    this.overlay.hidden = true;
    this._cardButtons = [];
    this._cardActions = [];
    this._creatureAnims.clear();
    this._prevCreaturePos.clear();
    this._spentChoices.clear();
    this._closeDialogue();
    clearChannel(this.channels.keyboard);
    clearChannel(this.channels.touch);
    clearChannel(this.channels.gamepad);
    this._tapLatch = { action: false, interact: false, attack: false, dash: false };
    this.input = mergeInputChannels(this.channels);

    this.sim = new Simulation(this.project, this.startIndex, (e) => this.event(e));
    this.renderer.selected = null;
    this.renderer.path = [];
    this.renderer.setScene(this.sim.scene, this.project.assets, this.project.world);
    this.renderer.beginPlay(this.project.camera, this.sim.player);
    if (this.renderer && this.renderer.vfx && this.sim && Array.isArray(this.sim.objects)) {
      for (let i = 0; i < this.sim.objects.length; i++) {
        this.renderer.vfx.triggerObjectVfx('onSpawn', this.sim.objects[i], this.project.assets);
      }
    }
    this.hudCache = null;
    this.updateHud();
    if (this.project.genre === 'story') this.showStory();
  }

  event(e) {
    if (!e || this.destroyed) return;
    const vfx = this.renderer && this.renderer.vfx;
    const obj = e.object || (this.sim && this.sim.player);
    const ox = obj ? obj.x : 0;
    const oy = obj ? (obj.y || 0) + 0.5 : 0.5;
    const oz = obj ? obj.z : 0;

    // Trigger semantic procedural SFX (audio-synth.js) or fallback tone
    this._playEventSfx(e);

    if (e.type === 'scene') {
      const scene = this.project.scenes[e.index];
      if (!scene) return;
      this.renderer.setScene(scene, this.project.assets, this.project.world);
      const titleEl = this.ui.querySelector('.hud-title');
      if (titleEl) titleEl.textContent = scene.name;
      if (this.sim) {
        this.renderer.followPoint.set(
          (this.sim.player && this.sim.player.x) || 0,
          (this.sim.player && this.sim.player.y) || 0,
          (this.sim.player && this.sim.player.z) || 0
        );
        this.renderer.cameraReady = false;
        this.host.classList.remove('scene-fade', 'scene-slide');
        void this.host.offsetWidth;
        if (scene.transition && scene.transition !== 'none') this.host.classList.add('scene-' + scene.transition);
        if (this.project.genre === 'story') {
          // Chrome 61 safe replacement for queueMicrotask!
          Promise.resolve().then(() => {
            if (!this.destroyed) this.showStory();
          });
        }
      }
      return;
    }

    if (e.type === 'collect') {
      if (vfx) {
        vfx.burst('collect', ox, oy, oz, (obj && obj.color) || '#68edff', 14);
        vfx.triggerObjectVfx('onCollect', obj, this.project.assets);
        vfx.floatText('+' + (e.value || 1), ox, oy, oz, '#8effe0');
      }
      this._triggerCreatureAnim(this.sim && this.sim.player, 'emote', 0.75);
      this._haptic('light');
    } else if (e.type === 'jump' || e.type === 'doubleJump' || e.type === 'wallJump' || e.type === 'dash') {
      if (vfx) {
        vfx.burst(e.type === 'wallJump' ? 'jump' : e.type, ox, Math.max(0.1, oy - 0.3), oz, '#d8f6ff', 8);
        if (e.type !== 'dash') vfx.triggerObjectVfx('onJump', obj, this.project.assets);
      }
    } else if (e.type === 'hurt') {
      if (vfx) {
        vfx.burst('hurt', ox, oy, oz, '#ff687c', 16);
        vfx.triggerObjectVfx('onHit', obj, this.project.assets);
        vfx.shake(0.55, 0.3);
        vfx.flash('#ff385c', 0.36, 0.24);
        vfx.triggerHitstop(0.045);
        vfx.floatText('-1', ox, oy, oz, '#ff8095');
      }
      this._triggerCreatureAnim(this.sim && this.sim.player, 'hurt', 0.6);
      this._haptic('heavy');
    } else if (e.type === 'enemyDefeat' || e.type === 'hit') {
      if (vfx) {
        vfx.burst('explode', ox, oy, oz, (obj && obj.color) || '#ffbe66', e.type === 'enemyDefeat' ? 22 : 10);
        vfx.triggerObjectVfx('onHit', obj, this.project.assets);
        vfx.shake(e.type === 'enemyDefeat' ? 0.45 : 0.25, 0.22);
        vfx.triggerHitstop(e.type === 'enemyDefeat' ? 0.05 : 0.03);
        if (e.type === 'enemyDefeat') vfx.floatText('+' + (e.value || 1), ox, oy, oz, '#ffe378');
      }
      this._haptic('medium');
    } else if (e.type === 'touch') {
      if (vfx && obj) vfx.triggerObjectVfx('onTouch', obj, this.project.assets);
    } else if (e.type === 'spawn') {
      if (vfx && obj) vfx.triggerObjectVfx('onSpawn', obj, this.project.assets);
    } else if (e.type === 'parry') {
      if (vfx) {
        vfx.burst('parry', ox, oy, oz, '#fff4a6', 18);
        vfx.flash('#ffffff', 0.28, 0.14);
        vfx.triggerHitstop(0.06);
        vfx.floatText(this.t('play.parryPop'), ox, oy, oz, '#fff280');
      }
      this._haptic('medium');
    } else if (e.type === 'merge') {
      if (vfx) {
        vfx.burst('merge', ox, oy, oz, (obj && obj.color) || '#ffd666', 20);
        vfx.shake(0.32, 0.2);
        vfx.floatText('★' + (e.tier || ''), ox, oy, oz, '#ffe875');
      }
      this._haptic('medium');
    } else if (e.type === 'keyPickup') {
      if (vfx) {
        vfx.burst('collect', ox, oy, oz, '#ffd24d', 14);
        vfx.floatText('🔑', ox, oy, oz, '#ffd24d');
      }
      this.note(this.t('play.keyGot'));
      this._haptic('light');
    } else if (e.type === 'doorOpen') {
      if (vfx) vfx.burst('unlock', ox, oy, oz, '#95f5c8', 16);
      this.note(this.t('play.doorUnlocked'));
      this._haptic('medium');
    } else if (e.type === 'checkpoint') {
      if (vfx) vfx.burst('sparkle', ox, oy, oz, '#82f5ce', 16);
      this.note(this.t('play.checkpoint'));
    } else if (e.type === 'splash') {
      if (vfx) vfx.burst('splash', ox, oy, oz, '#98ecff', 10);
    } else if (e.type === 'shake') {
      if (vfx) vfx.shake(e.value || 0.4, 0.28);
    } else if (e.type === 'hitstop') {
      if (vfx) vfx.triggerHitstop(e.value || 0.045);
    } else if (e.type === 'vfx' && vfx) {
      vfx.burst(e.kind || 'sparkle', e.x !== undefined ? e.x : ox, e.y !== undefined ? e.y : oy, e.z !== undefined ? e.z : oz, e.color || '#78f0ff', e.count || 12);
      if (e.text) vfx.floatText(e.text, e.x !== undefined ? e.x : ox, e.y !== undefined ? e.y : oy, e.z !== undefined ? e.z : oz, e.color || '#fff494');
    } else if (e.type === 'message' && e.text) {
      this.note(e.text);
    } else if (e.type === 'locked') {
      if (e.color) {
        const keyColorKey = 'key.' + e.color;
        const colorName = this.t(keyColorKey);
        const colorLabel = colorName === keyColorKey ? e.color : colorName;
        this.note(this.t('play.lockedKey', { color: colorLabel }));
      } else {
        const rem = typeof this.sim.goalRemaining === 'function'
          ? this.sim.goalRemaining()
          : Math.max(0, (this.project.rules.targetScore || 0) - this.sim.score);
        this.note(this.t('play.locked', { n: rem }));
      }
    } else if (e.type === 'talk') {
      this._handleTalk(e.object, e.story);
    } else if (e.type === 'win') {
      this._triggerCreatureAnim(this.sim && this.sim.player, 'emote', 1.2);
      if (vfx) vfx.burst('sparkle', ox, oy + 0.4, oz, '#ffe878', 28);
      this._haptic('medium');
      if (this.platform && typeof this.platform.submitScore === 'function') {
        try { this.platform.submitScore({ rankType: this.project.genre || 'default', score: this.sim.score }); } catch (err) { /* noop */ }
      }
      this.showCard(
        '✦',
        this.t('play.winTitle'),
        this.t('play.winBody', { score: this.sim.score }),
        [
          { label: this.t('play.playAgain'), action: () => this.reset() },
          { label: this.t('play.backToStudio'), action: this.onStop, secondary: true },
        ]
      );
    } else if (e.type === 'lose') {
      this.showCard(
        '♡',
        this.t('play.loseTitle'),
        this.t('play.loseBody'),
        [
          { label: this.t('play.tryAgain'), action: () => this.reset() },
          { label: this.t('play.backToStudio'), action: this.onStop, secondary: true },
        ]
      );
    }
  }

  _playEventSfx(e) {
    if (this.muted || this.destroyed) return;
    const customId = (e.object && e.object.soundId) || e.soundId;
    const preset = e.type === 'sfx' ? e.preset : EVENT_SFX[e.type];

    if (this.soundPlayer && typeof this.soundPlayer.playSfx === 'function') {
      if (customId) {
        this.soundPlayer.playSfx(customId, { tier: e.tier }, this.project.assets);
        return;
      }
      if (preset) {
        this.soundPlayer.playSfx('sfx:' + preset, { tier: e.tier }, this.project.assets);
        return;
      }
    }

    // Lightweight built-in Web Audio fallback (when audio-synth.js isn't registered)
    if (customId) {
      this.playSound(customId);
      return;
    }
    if (e.type === 'collect' || e.type === 'keyPickup') {
      this.tone(660, 0.13, 'sine');
      setTimeout(() => this.tone(990, 0.15, 'sine'), 70);
    } else if (e.type === 'shoot') {
      this.tone(300, 0.07, 'triangle', 100);
    } else if (e.type === 'hurt') {
      this.tone(140, 0.18, 'triangle', 80);
    } else if (e.type === 'jump' || e.type === 'doubleJump') {
      this.tone(320, 0.1, 'sine', 540);
    } else if (e.type === 'merge') {
      const f = 440 * Math.pow(2, ((e.tier || 1) - 1) / 12);
      this.tone(f, 0.16, 'sine', f * 1.25);
    } else if (e.type === 'win') {
      this.tone(880, 0.3, 'sine');
    }
  }

  showCard(mark, title, text, buttons, opts = {}) {
    this._closeDialogue();
    this.setPaused(true);
    this._isPauseCard = Boolean(opts.isPause);
    clearChannel(this.channels.keyboard);
    clearChannel(this.channels.touch);
    clearChannel(this.channels.gamepad);
    this.overlay.hidden = false;
    const list = Array.isArray(buttons) && buttons.length ? buttons : [{ label: this.t('play.resume'), action: () => {} }];
    this._cardActions = list;
    this.overlay.innerHTML = [
      '<div class="game-card" role="dialog" aria-modal="true">',
      '<span class="game-big">' + esc(mark) + '</span>',
      '<h2>' + esc(title) + '</h2>',
      '<p>' + esc(text) + '</p>',
      list.map((b, i) => '<button type="button" class="' + (b.secondary ? 'secondary' : '') + '" data-choice="' + i + '">' + esc(b.label) + '</button>').join(''),
      '</div>',
    ].join('');

    this._cardButtons = Array.from(this.overlay.querySelectorAll('button'));
    this._cardIndex = 0;
    for (let i = 0; i < this._cardButtons.length; i++) {
      const btn = this._cardButtons[i];
      btn.onclick = () => this._activateCardIndex(i);
    }
    this._applyCardFocus();
  }

  _applyCardFocus() {
    for (let i = 0; i < this._cardButtons.length; i++) {
      const b = this._cardButtons[i];
      b.classList.toggle('pad-focus', i === this._cardIndex);
    }
    const target = this._cardButtons[this._cardIndex];
    if (target && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }
  }

  _moveCardFocus(delta) {
    if (!this._cardButtons.length) return;
    const n = this._cardButtons.length;
    this._cardIndex = (this._cardIndex + delta + n) % n;
    this._applyCardFocus();
  }

  _activateCardIndex(index, consumedPadBtn) {
    const entry = this._cardActions[index];
    this.overlay.hidden = true;
    this._isPauseCard = false;
    this._cardButtons = [];
    this._cardActions = [];
    if (consumedPadBtn) {
      this._consumePadButton(consumedPadBtn);
    }
    this.setPaused(false);
    if (entry && typeof entry.action === 'function') entry.action();
  }

  _closePauseCard(consumedPadBtn) {
    if (!this._isPauseCard) return;
    this.overlay.hidden = true;
    this._isPauseCard = false;
    this._cardButtons = [];
    this._cardActions = [];
    if (consumedPadBtn) {
      this._consumePadButton(consumedPadBtn);
    }
    this.setPaused(false);
    this.note(this.t('play.resumed'));
  }

  togglePauseMenu(consumedPadBtn) {
    if (!this.overlay.hidden) {
      if (this._isPauseCard) this._closePauseCard(consumedPadBtn);
      return;
    }
    if (consumedPadBtn) {
      this._consumePadButton(consumedPadBtn);
    }
    this.showCard(
      '❚❚',
      this.t('play.pauseTitle'),
      this.t('play.pauseBody'),
      [
        { label: this.t('play.resume'), action: () => this.note(this.t('play.resumed')) },
        { label: this.t('play.restart'), action: () => this.reset(), secondary: true },
        { label: this.t('play.backToStudio'), action: this.onStop, secondary: true },
      ],
      { isPause: true }
    );
  }

  showStory(customStory) {
    const s = customStory || (this.sim && this.sim.scene && this.sim.scene.story);
    if (!s) return;
    const choices = Array.isArray(s.choices) && s.choices.length ? s.choices : [{ text: this.t('play.resume'), target: 'close' }];
    this.showCard(
      '☾',
      s.title,
      s.text,
      choices.map((c) => ({
        label: c.text,
        action: () => { if (this.sim) this.sim.next(c.target); },
      }))
    );
  }

  _resolveVoice(obj) {
    if (!obj) return null;
    if (obj.dialogue && obj.dialogue.voice) return obj.dialogue.voice;
    if (obj.voice) return obj.voice;
    if (obj.kind === 'creature' && obj.assetId && this.project && Array.isArray(this.project.assets)) {
      const a = this.project.assets.find((it) => it && it.id === obj.assetId && it.creature);
      if (a && a.creature && a.creature.voice) return a.creature.voice;
    }
    return null;
  }

  _handleTalk(obj, customStory) {
    if (obj) {
      this._triggerCreatureAnim(obj, 'talk', 1.6);
      if (this.renderer && this.renderer.vfx) {
        this.renderer.vfx.triggerObjectVfx('onTalk', obj, this.project.assets);
      }
      if (obj.soundId) this.playSound(obj.soundId);
      const dlg = obj.dialogue;
      if (!customStory && dlg && (dlg.text || (Array.isArray(dlg.choices) && dlg.choices.length))) {
        this.showDialogue(obj, dlg);
        return;
      }
      const v = this._resolveVoice(obj);
      if (v && this.soundPlayer && typeof this.soundPlayer.playVoice === 'function') {
        this.soundPlayer.playVoice(v, 0, { force: true });
      }
    }
    this.showStory(customStory);
  }

  showDialogue(obj, customDlg) {
    const dlg = customDlg || (obj && obj.dialogue);
    if (!dlg || !this.speechEl) {
      this.showStory();
      return;
    }

    this._closeDialogue();
    this.setPaused(true);
    clearChannel(this.channels.keyboard);
    clearChannel(this.channels.touch);
    clearChannel(this.channels.gamepad);

    const token = (this._dlgToken = (this._dlgToken || 0) + 1);
    const voice = dlg.voice || this._resolveVoice(obj) || { style: 'none', pitch: 1.0 };
    const speaker = dlg.speaker || (obj && obj.name) || '';
    const fullText = String(dlg.text || '');
    const chars = Array.from(fullText);
    const choices = Array.isArray(dlg.choices) ? dlg.choices : [];
    const objId = (obj && obj.id) || 'npc';

    this.speechEl.hidden = false;
    this.speechEl.classList.toggle('docked', dlg.mode === 'card' || !obj);
    this.speechEl.innerHTML = [
      '<div class="game-speech-head"><span>' + esc(speaker) + '</span><button type="button" class="touch-dash" data-dlg-close="1" aria-label="' + esc(this.t('play.resume')) + '" style="min-width:28px;min-height:28px;padding:2px 8px;border-radius:8px;border:1px solid rgba(114,228,248,0.35);background:transparent;color:#9edce9;cursor:pointer">✕</button></div>',
      '<p class="game-speech-text"></p>',
      '<div class="game-speech-choices" hidden>',
      choices.length
        ? choices.map((c, i) => {
            const spentKey = objId + ':' + (c.id || i);
            const used = c.once && this._spentChoices.has(spentKey);
            return '<button type="button" class="game-speech-btn" data-dlg-choice="' + i + '"' + (used ? ' disabled' : '') + '>' + esc(c.text || 'OK') + '</button>';
          }).join('')
        : '<button type="button" class="game-speech-btn" data-dlg-close="1">' + esc(this.t('play.resume')) + '</button>',
      '</div>',
    ].join('');

    const textEl = this.speechEl.querySelector('.game-speech-text');
    const choicesEl = this.speechEl.querySelector('.game-speech-choices');
    const choiceBtns = Array.from(choicesEl.querySelectorAll('button'));
    const closeTopBtn = this.speechEl.querySelector('[data-dlg-close]');
    if (closeTopBtn) closeTopBtn.onclick = () => this._closeDialogue();
    textEl.onclick = () => this._finishTypewriter();

    choiceBtns.forEach((btn) => {
      const ci = btn.dataset.dlgChoice;
      if (ci !== undefined) {
        btn.onclick = () => this._pickDialogueChoice(Number(ci));
      } else {
        btn.onclick = () => this._closeDialogue();
      }
    });

    let firstEnabled = 0;
    for (let i = 0; i < choiceBtns.length; i++) {
      if (!choiceBtns[i].disabled) { firstEnabled = i; break; }
    }
    const ds = {
      token,
      obj,
      objId,
      voice,
      chars,
      fullText,
      pos: 0,
      choices,
      choiceBtns,
      focusIndex: firstEnabled,
      textEl,
      choicesEl,
      guardUntil: performance.now() + 260,
      timer: 0,
      mode: dlg.mode || 'bubble',
    };
    this._dialogueState = ds;
    this._positionSpeechBubble();

    if (!chars.length) {
      this._finishTypewriter();
      return;
    }

    ds.timer = setInterval(() => {
      if (!this._dialogueState || this._dialogueState.token !== token || this.destroyed) {
        clearInterval(ds.timer);
        return;
      }
      ds.pos += 1;
      textEl.textContent = ds.chars.slice(0, ds.pos).join('');
      if (ds.pos % 2 === 1 && !this.muted && this.soundPlayer && typeof this.soundPlayer.playVoice === 'function') {
        this.soundPlayer.playVoice(voice, ds.pos, { char: ds.chars[ds.pos - 1] });
      }
      if (ds.pos >= ds.chars.length) {
        this._finishTypewriter();
      }
    }, 28);
  }

  _finishTypewriter() {
    const ds = this._dialogueState;
    if (!ds) return;
    if (ds.timer) {
      clearInterval(ds.timer);
      ds.timer = 0;
    }
    ds.pos = ds.chars.length;
    if (ds.textEl) ds.textEl.textContent = ds.fullText;
    if (ds.choicesEl) ds.choicesEl.hidden = false;
    if (this.soundPlayer && typeof this.soundPlayer.stopVoice === 'function') {
      this.soundPlayer.stopVoice();
    }
    this._applySpeechFocus();
    this._positionSpeechBubble();
    ds.guardUntil = Math.max(ds.guardUntil || 0, performance.now() + 240);
  }

  _applySpeechFocus() {
    const ds = this._dialogueState;
    if (!ds || !ds.choiceBtns || !ds.choiceBtns.length) return;
    for (let i = 0; i < ds.choiceBtns.length; i++) {
      ds.choiceBtns[i].classList.toggle('pad-focus', i === ds.focusIndex);
    }
    const target = ds.choiceBtns[ds.focusIndex];
    if (target && !target.disabled && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }
  }

  _pickDialogueChoice(index, consumedPadBtn) {
    const ds = this._dialogueState;
    if (!ds) return;
    if (ds.pos < ds.chars.length) {
      this._finishTypewriter();
      return;
    }
    if (consumedPadBtn) this._consumePadButton(consumedPadBtn);
    const choice = ds.choices[index];
    if (!choice) {
      this._closeDialogue();
      return;
    }
    const spentKey = ds.objId + ':' + (choice.id || index);
    if (choice.once && this._spentChoices.has(spentKey)) {
      this._closeDialogue();
      return;
    }
    if (choice.once) this._spentChoices.add(spentKey);

    const obj = ds.obj;
    const voice = ds.voice;
    const sim = this.sim;
    const vfx = this.renderer && this.renderer.vfx;
    const BAD = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']);

    let didReward = false;
    if (sim && choice.action === 'score') {
      sim.addScore(Number(choice.value) || 1);
      didReward = true;
    } else if (sim && choice.action === 'heal') {
      const hv = Number(choice.value);
      const delta = Number.isFinite(hv) ? Math.round(hv) : 1;
      sim.lives = Math.max(0, Math.min(sim.maxLives || 10, sim.lives + delta));
      if (sim.lives <= 0 && typeof sim.lose === 'function') sim.lose();
      didReward = true;
    } else if (sim && choice.action === 'key') {
      const kCol = String(choice.value || 'gold');
      if (!BAD.has(kCol)) {
        sim.inventory.keys[kCol] = (sim.inventory.keys[kCol] || 0) + 1;
        this.note(this.t('play.keyGot'));
        didReward = true;
      }
    } else if (sim && choice.action === 'item') {
      const itName = String(choice.value || 'gem');
      if (!BAD.has(itName)) {
        sim.inventory.items[itName] = (sim.inventory.items[itName] || 0) + 1;
        if (typeof sim.grantItem === 'function') sim.grantItem(itName);
        didReward = true;
      }
    } else if (sim && choice.action === 'var' && choice.target && !BAD.has(choice.target)) {
      sim.vars[choice.target] = (Number(sim.vars[choice.target]) || 0) + (Number(choice.value) || 1);
      didReward = true;
    }

    if (didReward) {
      if (vfx && obj) vfx.emitPreset('hearts', obj.x, (obj.y || 0) + 0.8 * (obj.scale || 1), obj.z, obj.scale || 1, this.project.assets, 14);
      this._triggerCreatureAnim(obj, 'emote', 1.2);
      this.updateHud();
    }

    const reply = choice.reply;
    const gotoTarget = choice.action === 'goto' ? (choice.target || 'next') : null;
    this._closeDialogue();
    if (didReward && voice && voice.style !== 'none' && this.soundPlayer && typeof this.soundPlayer.playVoice === 'function') {
      this.soundPlayer.playVoice(voice, 0, { force: true });
    }

    if (gotoTarget && sim) {
      sim.next(gotoTarget);
    } else if (reply) {
      this.showDialogue(obj, {
        mode: ds.mode,
        speaker: (obj && obj.name) || '',
        text: reply,
        voice,
        choices: [],
      });
    }
  }

  _closeDialogue(consumedPadBtn) {
    if (this._tapLatch) {
      this._tapLatch.action = false;
      this._tapLatch.interact = false;
      this._tapLatch.attack = false;
      this._tapLatch.dash = false;
    }
    const ds = this._dialogueState;
    if (!ds) {
      if (this.speechEl) this.speechEl.hidden = true;
      return;
    }
    this._dialogueState = null;
    if (ds.timer) clearInterval(ds.timer);
    if (this.soundPlayer && typeof this.soundPlayer.stopVoice === 'function') {
      this.soundPlayer.stopVoice();
    }
    if (this.speechEl) {
      this.speechEl.hidden = true;
      this.speechEl.innerHTML = '';
    }
    if (consumedPadBtn) this._consumePadButton(consumedPadBtn);
    clearChannel(this.channels.keyboard);
    clearChannel(this.channels.touch);
    clearChannel(this.channels.gamepad);
    if (this.overlay && this.overlay.hidden) {
      this.setPaused(false);
    }
  }

  _moveDialogueFocus(delta) {
    const ds = this._dialogueState;
    if (!ds || !ds.choiceBtns || !ds.choiceBtns.length) return;
    const nCh = ds.choiceBtns.length;
    for (let step = 1; step <= nCh; step++) {
      const idx = (ds.focusIndex + delta * step + nCh * step) % nCh;
      if (!ds.choiceBtns[idx].disabled) {
        ds.focusIndex = idx;
        this._applySpeechFocus();
        return;
      }
    }
  }

  _positionSpeechBubble() {
    const ds = this._dialogueState;
    if (!ds || !this.speechEl || !this.renderer) return;
    const vw = this.renderer.w || 400;
    const vh = this.renderer.h || 500;
    if (ds.mode === 'card' || !ds.obj || (ds.choices && ds.choices.length >= 2 && vh < 760)) {
      this.speechEl.classList.add('docked');
      this.speechEl.style.left = '';
      this.speechEl.style.top = '';
      this.speechEl.style.transform = '';
      return;
    }
    const o = ds.obj;
    const pt = this.renderer.projectToScreen(o.x, (o.y || 0) + 1.35 * (o.scale || 1), o.z);
    if (!pt || pt.x < -40 || pt.x > vw + 40 || pt.y < -40 || pt.y > vh + 40) {
      this.speechEl.classList.add('docked');
      this.speechEl.style.left = '';
      this.speechEl.style.top = '';
      this.speechEl.style.transform = '';
      return;
    }
    this.speechEl.classList.remove('docked');
    const bh = this.speechEl.offsetHeight || 120;
    const minTop = vw < 640 ? 148 : 96;
    if (pt.y - 24 - bh < minTop) {
      this.speechEl.classList.add('docked');
      this.speechEl.style.left = '';
      this.speechEl.style.top = '';
      this.speechEl.style.transform = '';
      return;
    }
    const bw = Math.min(340, vw * 0.88);
    const cx = clamp(pt.x, bw * 0.5 + 12, Math.max(bw * 0.5 + 12, vw - bw * 0.5 - 12));
    const cy = clamp(pt.y - 24, minTop + bh, Math.max(minTop + bh, vh - 96));
    this.speechEl.style.left = cx.toFixed(0) + 'px';
    this.speechEl.style.top = cy.toFixed(0) + 'px';
    this.speechEl.style.transform = 'translate(-50%, -100%)';
  }

  note(msg) {
    const n = this.ui.querySelector('.game-note');
    if (!n) return;
    n.textContent = msg;
    n.hidden = false;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { n.hidden = true; }, 2400);
  }

  updateHud() {
    if (!this.sim) return;
    const boss = this.sim.boss || null;
    const invKeys = this.sim.inventory && this.sim.inventory.keys ? this.sim.inventory.keys : null;
    let keySig = '';
    if (invKeys) {
      for (let i = 0; i < KEY_COLORS.length; i++) {
        const kc = KEY_COLORS[i];
        if (invKeys[kc] > 0) keySig += kc + ':' + invKeys[kc] + ',';
      }
    }
    const goal = typeof this.sim.sceneGoal === 'number' ? this.sim.sceneGoal : this.project.rules.targetScore;
    const dispScore = typeof this.sim.sceneScore === 'number' && this.project.rules.scoreMode !== 'global' && goal > 0
      ? this.sim.sceneScore
      : this.sim.score;

    const key = [
      this.sim.sceneIndex,
      this.sim.score,
      dispScore,
      goal,
      this.sim.lives,
      Math.ceil(this.sim.time),
      boss ? boss.hp + '/' + boss.max : '',
      keySig,
    ].join(':');
    if (key === this.hudCache) return;
    this.hudCache = key;

    this.ui.querySelector('.hud-title').textContent = this.sim.scene.name;
    this.ui.querySelector('.hud-score').textContent = '◆ ' + this.sim.score + (goal ? ' / ' + goal : '');
    this.ui.querySelector('.hud-hearts').textContent = '♥ '.repeat(Math.max(0, this.sim.lives)).trim();

    const timeEl = this.ui.querySelector('.hud-time');
    timeEl.hidden = !this.project.rules.timeLimit;
    timeEl.textContent = '◷ ' + Math.max(0, Math.ceil(this.project.rules.timeLimit - this.sim.time)) + 's';

    const keysEl = this.ui.querySelector('.hud-keys');
    if (keysEl) {
      let totalKeys = 0;
      if (invKeys) {
        for (let i = 0; i < KEY_COLORS.length; i++) totalKeys += invKeys[KEY_COLORS[i]] || 0;
      }
      keysEl.hidden = totalKeys <= 0;
      if (totalKeys > 0) keysEl.textContent = '🔑 ' + totalKeys;
    }

    const bossEl = this.ui.querySelector('.hud-boss');
    if (bossEl) {
      bossEl.hidden = !boss || boss.hp <= 0;
      if (boss && boss.hp > 0) {
        bossEl.querySelector('.hud-boss-name').textContent = (boss.name || this.t('hud.boss')) + ' · ' + boss.hp + '/' + boss.max;
        const pct = clamp((boss.hp / Math.max(1, boss.max)) * 100, 0, 100);
        bossEl.querySelector('.hud-boss-fill').style.width = pct.toFixed(1) + '%';
      }
    }
  }

  _updateOverlays() {
    this._positionSpeechBubble();
    const vfx = this.renderer && this.renderer.vfx;
    if (!vfx) return;

    // Flash overlay
    const fl = vfx.getFlashState();
    if (this.flashEl) {
      if (fl) {
        this.flashEl.style.background = fl.color;
        this.flashEl.style.opacity = fl.alpha.toFixed(3);
      } else if (this.flashEl.style.opacity !== '0') {
        this.flashEl.style.opacity = '0';
      }
    }

    // Pooled floating numbers
    if (this.floatsEl) {
      const list = vfx.floats;
      while (this._floatPool.length < list.length) {
        const span = document.createElement('span');
        span.className = 'game-float-num';
        this.floatsEl.append(span);
        this._floatPool.push(span);
      }
      for (let i = 0; i < this._floatPool.length; i++) {
        const span = this._floatPool[i];
        if (i < list.length) {
          const f = list[i];
          const pt = this.renderer.projectToScreen(f.x, f.y, f.z);
          if (pt) {
            span.hidden = false;
            span.textContent = f.text;
            span.style.color = f.color;
            span.style.left = pt.x.toFixed(1) + 'px';
            span.style.top = pt.y.toFixed(1) + 'px';
            span.style.opacity = Math.min(1, (f.life / f.maxLife) * 1.4).toFixed(2);
          } else {
            span.hidden = true;
          }
        } else {
          span.hidden = true;
        }
      }
    }
  }

  togglePause() {
    if (this._dialogueState) return this.paused;
    if (!this.overlay.hidden && !this._isPauseCard) return this.paused;
    if (this._isPauseCard && !this.overlay.hidden) {
      this._closePauseCard();
      return false;
    }
    this.setPaused(!this.paused);
    clearChannel(this.channels.keyboard);
    clearChannel(this.channels.touch);
    clearChannel(this.channels.gamepad);
    this.note(this.paused ? this.t('play.paused') : this.t('play.resumed'));
    return this.paused;
  }

  _triggerCreatureAnim(obj, state, duration) {
    if (!obj || obj.kind !== 'creature' || !obj.id) return;
    this._creatureAnims.set(obj.id, { state: state, timer: duration || 0.75 });
  }

  _syncCreatureAnimStates(dt) {
    if (!this.sim || !Array.isArray(this.sim.objects)) return;
    const objs = this.sim.objects;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (!o || o.kind !== 'creature' || o.removed) continue;
      const prev = this._prevCreaturePos.get(o.id);
      const dx = prev ? o.x - prev.x : 0;
      const dz = prev ? o.z - prev.z : 0;
      const speed = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      this._prevCreaturePos.set(o.id, { x: o.x, y: o.y || 0, z: o.z });

      const ov = this._creatureAnims.get(o.id);
      if (ov) {
        ov.timer -= dt;
        if (ov.timer > 0) {
          o.animState = ov.state;
          continue;
        }
        this._creatureAnims.delete(o.id);
      }

      if (o.hitFlash && o.hitFlash > 0) {
        o.animState = 'hurt';
      } else if (o.dashT && o.dashT > 0) {
        o.animState = 'dash';
      } else if (o.attackT && o.attackT > 0) {
        o.animState = 'attack';
      } else if (o.inFluid) {
        o.animState = 'swim';
      } else if (!o.grounded && Math.abs(o.vy || 0) > 0.35) {
        o.animState = 'jump';
      } else if (speed > 0.25 || Math.hypot(o.vx || 0, o.vz || 0) > 0.2) {
        o.animState = 'run';
      } else if (!o.animState || o.animState === 'run' || o.animState === 'jump' || o.animState === 'hurt' || o.animState === 'talk' || o.animState === 'emote') {
        o.animState = 'idle';
      }
    }
  }

  loop(t) {
    if (this.destroyed) return;
    const dt = Math.min((t - this.last) / 1000, 0.05);
    this.last = t;

    if (!this._padSuppress) this._padSuppress = createPadSuppressState();
    const pads = readGamepads();
    const gp = selectPrimaryGamepad(pads);
    const prevPadKey = this._activePadKey || '';
    const nextPadKey = gp ? ((gp.index !== undefined ? gp.index : 0) + '|' + (gp.id || '')) : '';
    if (nextPadKey !== prevPadKey) {
      this._activePadKey = nextPadKey;
      this._padPrev = { a: false, b: false, menu: false, up: false, down: false, left: false, right: false };
      this._padSuppress = createPadSuppressState();
      if (prevPadKey && gp && typeof this._seedHeldGamepadButtons === 'function') {
        this._seedHeldGamepadButtons();
      }
    }
    const padEdges = pollGamepadState(gp, this.channels.gamepad, this._padPrev, 0.25, this._padSuppress);
    this._padRaw = padEdges.raw || createPadSuppressState();
    this._padLastRx = padEdges.rx || 0;
    if (padEdges.active) {
      this._unlockAudio();
      this.lastInputSource = 'gamepad';
      this._dismissHint();
    }

    // P1 Fix: Gamepad Menu toggles Pause Card; D-pad/stick + A/B navigate cards cleanly.
    // Every button consumed by Start, Card confirm (A), or Pause close (B/Menu) is suppressed
    // individually until physically released while preserving independent bumper/trigger bindings.
    if (padEdges.menu) {
      this.togglePauseMenu('menu');
    } else if (this._dialogueState) {
      const ds = this._dialogueState;
      const nCh = ds.choiceBtns ? ds.choiceBtns.length : 0;
      if (padEdges.navUp && nCh > 1) {
        this._moveDialogueFocus(-1);
      } else if (padEdges.navDown && nCh > 1) {
        this._moveDialogueFocus(1);
      } else if (padEdges.a) {
        if (ds.pos < ds.chars.length) {
          this._finishTypewriter();
        } else if (performance.now() >= ds.guardUntil) {
          if (nCh > 0) this._pickDialogueChoice(ds.focusIndex, 'a');
          else this._closeDialogue('a');
        }
      } else if (padEdges.b) {
        this._closeDialogue('b');
      }
    } else if (!this.overlay.hidden && this._cardButtons.length) {
      if (padEdges.navUp) this._moveCardFocus(-1);
      else if (padEdges.navDown) this._moveCardFocus(1);
      else if (padEdges.a) this._activateCardIndex(this._cardIndex, 'a');
      else if (padEdges.b) {
        if (this._isPauseCard) this._closePauseCard('b');
        else if (this._cardButtons.length > 1) this._activateCardIndex(this._cardButtons.length - 1, 'b');
      }
    }

    this._suppressPadActionUntilRelease = Boolean(this._padSuppress.a);

    // P0 Fix: Merge isolated channels cleanly every frame
    const merged = mergeInputChannels(this.channels);
    this.input = merged;

    const hitstopped = this.renderer && this.renderer.vfx && this.renderer.vfx.consumeHitstop(dt);

    if (!this.paused && !hitstopped) {
      if (this._tapLatch) {
        if (this._tapLatch.action) {
          merged.action = true;
          merged.jump = true;
        }
        if (this._tapLatch.interact) merged.interact = true;
        if (this._tapLatch.attack) merged.attack = true;
        if (this._tapLatch.dash) merged.dash = true;
        this._tapLatch.action = false;
        this._tapLatch.interact = false;
        this._tapLatch.attack = false;
        this._tapLatch.dash = false;
      }
      const preset = this.project.camera && this.project.camera.preset;
      if (preset === 'first' || preset === 'third') {
        const yawTurn = (merged.turnLeft ? 1 : 0) - (merged.turnRight ? 1 : 0);
        const rx = merged.lookX || 0;
        const ry = merged.lookY || 0;
        this.renderer.cameraYaw += (rx !== 0 ? -rx * 2.0 : yawTurn * 1.7) * dt;
        if (ry !== 0) {
          this.renderer.cameraPitch = clamp(this.renderer.cameraPitch + ry * 1.6 * dt, -1.2, 1.2);
        }
        merged.moveYaw = this.renderer.cameraYaw;
        merged.lookPitch = this.renderer.cameraPitch;
      }
      this.sim.update(dt, merged);
      this._syncCreatureAnimStates(dt);
    }

    this.renderer.draw(this.sim.objects, t / 1000, this.sim);
    this._updateOverlays();
    this.updateHud();
    this.frame = requestAnimationFrame((ts) => this.loop(ts));
  }

  tone(freq, duration = 0.1, type = 'sine', end = freq) {
    if (this.muted || this.destroyed) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.audioCtx) {
        this.audioCtx = new AC();
        registerConsoleAudio(this.audioCtx);
      }
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
      const o = this.audioCtx.createOscillator();
      const g = this.audioCtx.createGain();
      const now = this.audioCtx.currentTime;
      o.type = type;
      o.frequency.setValueAtTime(freq, now);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, end), now + duration);
      g.gain.setValueAtTime(0.065, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + duration);
      o.connect(g);
      g.connect(this.audioCtx.destination);
      o.start(now);
      o.stop(now + duration);
    } catch (e) { /* audio blocked */ }
  }

  playSound(id) {
    if (this.muted || !id) return;
    if (this.soundPlayer && typeof this.soundPlayer.playSfx === 'function') {
      this.soundPlayer.playSfx(id, {}, this.project.assets);
      return;
    }
    const a = this.project.assets.find((item) => item.id === id && item.kind === 'audio');
    if (!a) return;
    const au = new Audio(a.src);
    au.volume = 0.4;
    this.activeAudio.add(au);
    au.onended = () => this.activeAudio.delete(au);
    au.play().catch(() => {});
  }

  playMusic() {
    if (!this.project.music) return;
    if (this.soundPlayer && typeof this.soundPlayer.startMusic === 'function') {
      this.soundPlayer.startMusic(this.project.music, this.project.assets);
      this.soundPlayer.setMuted(this.muted);
      return;
    }
    const a = this.project.assets.find((item) => item.id === this.project.music && item.kind === 'audio');
    if (a) {
      this.music = new Audio(a.src);
      this.music.loop = true;
      this.music.volume = 0.2;
      this.music.muted = this.muted;
      this.music.play().catch(() => {});
    }
  }

  setMuted(v) {
    this.muted = Boolean(v);
    if (this.soundPlayer && typeof this.soundPlayer.setMuted === 'function') {
      this.soundPlayer.setMuted(this.muted);
    }
    if (this.music) this.music.muted = this.muted;
    this.activeAudio.forEach((a) => { a.muted = this.muted; });
  }

  destroy() {
    this.destroyed = true;
    this._closeDialogue();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.noteTimer);
    window.removeEventListener('keydown', this.keydown);
    window.removeEventListener('keyup', this.keyup);
    window.removeEventListener('blur', this.blur);
    this.host.removeEventListener('pointerup', this.worldClick);
    this.host.removeEventListener('pointerdown', this.lookDown);
    this.host.removeEventListener('pointermove', this.lookMove);
    this.host.removeEventListener('pointerup', this.lookUp);
    this.host.removeEventListener('pointercancel', this.lookUp);

    if (typeof this._stopGyro === 'function') {
      try { this._stopGyro(); } catch (e) { /* noop */ }
    } else if (this.platform && typeof this.platform.stopGyro === 'function') {
      try { this.platform.stopGyro(); } catch (e) { /* noop */ }
    }
    if (this.platform && typeof this.platform.setKeepScreenOn === 'function') {
      try { this.platform.setKeepScreenOn(false); } catch (e) { /* noop */ }
    }

    this._creatureAnims.clear();
    this._prevCreaturePos.clear();
    this._spentChoices.clear();
    this._closeDialogue();
    this.renderer.endPlay();
    if (this.soundPlayer && typeof this.soundPlayer.destroy === 'function') {
      this.soundPlayer.destroy();
    }
    if (this.music) this.music.pause();
    this.activeAudio.forEach((a) => a.pause());
    if (this.audioCtx && typeof this.audioCtx.close === 'function') {
      try { this.audioCtx.close(); } catch (e) { /* noop */ }
    }
    this.ui.remove();
    if (this.ownsRenderer) this.renderer.destroy();
  }
}
