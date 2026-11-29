// RedNote MiniTool offline sandbox stub for src/console-kit.js.
// Preserves full 12-symbol export parity + WebGL context-loss recovery (watchContext)
// while omitting external URLs, sessionStorage, location.assign, and requestFullscreen.

export var CONSOLE_TIER = Object.freeze({
  maxDraws: 300,
  pixelRatio: 1,
  msaa: false,
  shadows: false,
  pointLights: false,
  bloom: false,
  maxTexture: 2048,
});

export function isConsole() {
  return false;
}

export function allowPointerLock() {
  return false;
}

export function isCursorLocked() {
  return false;
}

export function lockCursor() {
  return false;
}

export function unlockCursor() {}

export function allowContextMenu() {
  return false;
}

export function padConnected() {
  return false;
}

export function start() {}

export function readGamepads() {
  return [];
}

export function syncPadState() {}

export function audio(ctx) {
  return ctx;
}

export function pad() {
  return null;
}

export function onPad() {
  return function stopPadSub() {};
}

export function exit() {}

export function watchContext(canvas, hooks) {
  var cfg = hooks || {};
  var lostHandler = null;
  var restoredHandler = null;
  var w = {
    losses: 0,
    dispose: function () {
      if (canvas && typeof canvas.removeEventListener === 'function') {
        if (lostHandler) canvas.removeEventListener('webglcontextlost', lostHandler, false);
        if (restoredHandler) canvas.removeEventListener('webglcontextrestored', restoredHandler, false);
      }
      lostHandler = null;
      restoredHandler = null;
    },
  };
  if (canvas && typeof canvas.addEventListener === 'function') {
    lostHandler = function (e) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      w.losses += 1;
      if (typeof cfg.onLost === 'function') cfg.onLost(w.losses);
    };
    restoredHandler = function () {
      if (typeof cfg.onRestored === 'function') cfg.onRestored(w.losses);
    };
    canvas.addEventListener('webglcontextlost', lostHandler, false);
    canvas.addEventListener('webglcontextrestored', restoredHandler, false);
  }
  return w;
}

export function menu() {
  return function stopMenu() {};
}
