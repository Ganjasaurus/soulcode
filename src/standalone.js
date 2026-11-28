// Standalone self-contained HTML Game Player entry point (bundled into dist/player.js & dist/assets/player-pack.js).
// - P3 Fix: persists mute state across game restarts and keeps #mute-game label & aria-pressed synced.
// - Xbox One ready: wires console-kit start() + menu() on #start-screen so A launches the game with a controller.
// - Chrome 61 / ES2017 & RedNote safe: zero network requests, zero globalThis, zero external URLs.

import './audio-synth.js';
import {
  GameSession,
  playerStyles,
  syncMuteButtonState,
  readGamepads,
  captureHeldPadButtons,
} from './runtime.js';
import { validateProject } from './model.js';
import {
  start as startConsoleKit,
  menu as registerConsoleMenu,
  pad as getConsolePad,
  syncPadState,
} from './console-kit.js';
import { renderTranslate } from './i18n/render.js';

const projectNode = document.getElementById('soulcode-project');
const project = validateProject(JSON.parse(projectNode ? projectNode.textContent : '{}'));

const docLang = (document.documentElement && document.documentElement.lang) || '';
const navLang = (typeof navigator !== 'undefined' && navigator.language) || '';
const lang = project.lang || (/^zh/i.test(docLang) || /^zh/i.test(navLang) ? 'zh-CN' : 'en');
const t = (key, params) => renderTranslate(lang, key, params);

const style = document.createElement('style');
style.textContent = playerStyles;
document.head.append(style);

const host = document.getElementById('game');
const startScreen = document.getElementById('start-screen');
const startPlayBtn = document.getElementById('start-play');
const gameNameEl = document.getElementById('game-name');
const muteBtn = document.getElementById('mute-game');

// P3 Fix: lift muted state outside start() so restarting preserves the user's mute toggle!
let muted = !project.sound;
let session = null;

function syncMuteUi() {
  if (muteBtn && muteBtn.dataset && (muteBtn.dataset.on || muteBtn.dataset.off)) {
    const customLabel = muted ? muteBtn.dataset.off : muteBtn.dataset.on;
    if (customLabel) {
      muteBtn.textContent = customLabel;
      muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      return;
    }
  }
  syncMuteButtonState(muteBtn, muted, t);
}

function collectHeldPadButtonsForStart() {
  const pads = readGamepads();
  const gp = pads.find((p) => p && p.connected !== false) || null;
  const held = captureHeldPadButtons(gp);
  const ckPad = getConsolePad();
  if (ckPad && (ckPad.held || ckPad.pressed)) {
    const keys = Object.keys(held);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if ((ckPad.held && ckPad.held[k]) || (ckPad.pressed && ckPad.pressed[k])) {
        held[k] = true;
      }
    }
  }
  return held;
}

function start() {
  if (session) session.destroy();
  if (startScreen) startScreen.hidden = true;
  const heldButtons = collectHeldPadButtonsForStart();
  session = new GameSession({
    host,
    project,
    muted,
    lang,
    t,
    suppressPadButtons: heldButtons,
    onStop: () => {
      if (session) {
        session.destroy();
        session = null;
      }
      syncPadState();
      if (startScreen) startScreen.hidden = false;
      if (startPlayBtn && typeof startPlayBtn.focus === 'function') {
        try { startPlayBtn.focus({ preventScroll: true }); } catch (e) { startPlayBtn.focus(); }
      }
    },
  });
  syncMuteUi();
}

if (startPlayBtn) startPlayBtn.addEventListener('click', start);
if (gameNameEl) gameNameEl.textContent = project.name;
if (muteBtn) {
  muteBtn.onclick = () => {
    muted = !muted;
    if (session) session.setMuted(muted);
    syncMuteUi();
  };
}
syncMuteUi();

// Wire Xbox One / gamepad support on standalone title screen
startConsoleKit();
if (startScreen) {
  registerConsoleMenu({
    root: () => startScreen,
    enabled: () => !startScreen.hidden,
  });
}
