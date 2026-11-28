// Dual-Mode Dedicated Worker RPC Bridge for SoulCode v2.0 (RedNote v9.53+ & Standard Browsers).
// - On XHS >= 9.53 (clientVersion >= 9530) or desktop browsers when __XHS_ALLOW_WORKER__ is true:
//   spawns classic Dedicated Worker ('./worker.js') enforcing max-1 quota, mandatory
//   w.offTerminate() + w.terminate() on errors, hidden postMessage protection, and automatic
//   respawn + RPC replay after 30s background reclamation (w.onTerminate('system')).
// - Keeps a replayable Uint8Array copy before passing fresh cloned ArrayBuffer(s) to postMessage
//   transfer lists so 30s background reclaim replay and 8s timeout retries never hit a detached buffer.
// - On XHS < 9.53, unknown/0 version, hidden/SecurityError, QuotaExceededError, or --no-worker build:
//   seamlessly executes tasks via InProcessWorkerShim on the main thread.

import { WORKER_RPC_TYPES, registerPlatform } from './contracts.js';
import { getRawXhs, getSyncClientVersion, getBuildVersion, isClientVersionAtLeast } from './xhs-sdk.js';
import { executeWorkerTask } from './worker.js';

var ALLOW_WORKER = typeof __XHS_ALLOW_WORKER__ !== 'undefined' ? Boolean(__XHS_ALLOW_WORKER__) : true;

export function cloneReplayablePayload(val) {
  if (val === null || val === undefined || typeof val !== 'object') {
    return val;
  }
  if (val instanceof Uint8Array) {
    return new Uint8Array(val);
  }
  if (typeof ArrayBuffer !== 'undefined' && val instanceof ArrayBuffer) {
    return val.slice(0);
  }
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(val)) {
    var sliceBuf = val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength);
    return new val.constructor(sliceBuf);
  }
  if (Array.isArray(val)) {
    var arr = new Array(val.length);
    for (var i = 0; i < val.length; i++) {
      arr[i] = cloneReplayablePayload(val[i]);
    }
    return arr;
  }
  var out = {};
  var keys = Object.keys(val);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k];
    out[key] = cloneReplayablePayload(val[key]);
  }
  return out;
}

function collectTransferBuffers(val, list) {
  if (!val || typeof val !== 'object') return;
  if (typeof ArrayBuffer !== 'undefined') {
    if (val instanceof ArrayBuffer) {
      if (list.indexOf(val) === -1) list.push(val);
      return;
    }
    if (ArrayBuffer.isView && ArrayBuffer.isView(val) && val.buffer) {
      if (list.indexOf(val.buffer) === -1) list.push(val.buffer);
      return;
    }
  }
  if (Array.isArray(val)) {
    for (var i = 0; i < val.length; i++) {
      collectTransferBuffers(val[i], list);
    }
    return;
  }
  var keys = Object.keys(val);
  for (var k = 0; k < keys.length; k++) {
    collectTransferBuffers(val[keys[k]], list);
  }
}

function buildFreshTransferEnvelope(entry) {
  var clonedPayload = cloneReplayablePayload(entry.payloadSnap);
  var msg = {
    id: entry.id,
    type: entry.type,
    payload: clonedPayload,
  };
  var transfer = [];
  if (entry.useTransfer) {
    collectTransferBuffers(clonedPayload, transfer);
  }
  return { msg: msg, transfer: transfer };
}

function createInProcessShim() {
  var shim = {
    mode: 'main-thread',
    onmessage: null,
    onerror: null,
    postMessage: function (data) {
      setTimeout(function () {
        if (!data || typeof data !== 'object') return;
        try {
          var result = executeWorkerTask(data.type, data.payload);
          if (typeof shim.onmessage === 'function') {
            shim.onmessage({
              data: { id: data.id, ok: true, type: data.type, result: result },
            });
          }
        } catch (err) {
          if (typeof shim.onmessage === 'function') {
            shim.onmessage({
              data: {
                id: data.id,
                ok: false,
                type: data.type,
                error: (err && err.message) || String(err),
              },
            });
          }
        }
      }, 0);
    },
    terminate: function () {},
  };
  return shim;
}

export function createWorkerHost(opts) {
  var config = opts || {};
  var nativeWorker = null;
  var shim = null;
  var mode = 'initializing';
  var pendingRecoverOnVisible = false;
  var destroyed = false;
  var reqSeq = 0;
  var inflight = Object.create(null);
  var host;

  function notifyModeChange() {
    if (typeof window !== 'undefined') {
      window.__xhsWorkerMode = mode;
      try {
        window.dispatchEvent(new CustomEvent('xhs-worker-mode', { detail: { mode: mode } }));
      } catch (e) {}
    }
  }

  function cleanupNativeWorker() {
    if (!nativeWorker) return;
    var w = nativeWorker;
    nativeWorker = null;
    try {
      if (typeof w.offTerminate === 'function') w.offTerminate();
    } catch (e) {}
    try {
      // Mandatory in XHS v9.53+: uncaught Worker error does NOT free the 1-worker quota slot until terminate() is called
      w.terminate();
    } catch (e) {}
  }

  function handleIncomingMessage(ev) {
    var d = ev && ev.data;
    if (d && d.id !== undefined && Object.prototype.hasOwnProperty.call(inflight, d.id)) {
      var entry = inflight[d.id];
      delete inflight[d.id];
      if (entry.timer) clearTimeout(entry.timer);
      if (d.ok) {
        entry.resolve(d.result);
      } else {
        entry.reject(new Error(d.error || 'Worker task failed'));
      }
    }
    if (typeof host.onmessage === 'function') {
      host.onmessage(ev);
    }
  }

  function activateShim(reasonLabel) {
    cleanupNativeWorker();
    mode = reasonLabel || 'main-thread';
    if (!shim) {
      shim = createInProcessShim();
      shim.onmessage = handleIncomingMessage;
      shim.onerror = function (err) {
        if (typeof host.onerror === 'function') host.onerror(err);
      };
    }
    notifyModeChange();
    flushInflightToActiveTarget();
  }

  function flushInflightToActiveTarget() {
    var ids = Object.keys(inflight);
    for (var i = 0; i < ids.length; i++) {
      var entry = inflight[ids[i]];
      if (!entry || entry.sent) continue;
      dispatchEntry(entry);
    }
  }

  function replayAllInflight() {
    var ids = Object.keys(inflight);
    for (var i = 0; i < ids.length; i++) {
      var entry = inflight[ids[i]];
      if (!entry) continue;
      entry.sent = false;
      dispatchEntry(entry);
    }
  }

  function clearEntryTimer(entry) {
    if (entry && entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  function startEntryTimer(entry) {
    clearEntryTimer(entry);
    if (!entry || destroyed || !Object.prototype.hasOwnProperty.call(inflight, entry.id)) return;
    if (typeof document !== 'undefined' && (document.visibilityState === 'hidden' || Boolean(document.hidden))) {
      entry.timerPausedAt = Date.now();
      return;
    }
    var rem = Math.max(50, entry.remainingMs || (config.timeoutMs || 8000));
    entry.timerStartedAt = Date.now();
    entry.remainingMs = rem;
    entry.timer = setTimeout(function () {
      entry.timer = null;
      if (Object.prototype.hasOwnProperty.call(inflight, entry.id)) {
        if (typeof document !== 'undefined' && (document.visibilityState === 'hidden' || Boolean(document.hidden))) {
          entry.remainingMs = rem;
          return;
        }
        delete inflight[entry.id];
        try {
          resolveEntryOnMain(entry);
        } catch (err) {
          entry.reject(err);
        }
      }
    }, rem);
  }

  function resolveEntryOnMain(entry) {
    entry.resolve(executeWorkerTask(entry.type, cloneReplayablePayload(entry.payloadSnap)));
  }

  function pauseInflightTimers() {
    var now = Date.now();
    var ids = Object.keys(inflight);
    for (var i = 0; i < ids.length; i++) {
      var e = inflight[ids[i]];
      if (!e || !e.timer) continue;
      var elapsed = Math.max(0, now - (e.timerStartedAt || now));
      e.remainingMs = Math.max(100, (e.remainingMs || (config.timeoutMs || 8000)) - elapsed);
      clearEntryTimer(e);
    }
  }

  function resumeInflightTimers() {
    var ids = Object.keys(inflight);
    for (var i = 0; i < ids.length; i++) {
      var e = inflight[ids[i]];
      if (e && !e.timer) startEntryTimer(e);
    }
  }

  function bindNativeWorker(w) {
    nativeWorker = w;
    mode = 'worker';
    pendingRecoverOnVisible = false;
    notifyModeChange();

    w.onmessage = handleIncomingMessage;

    w.onerror = function (err) {
      cleanupNativeWorker();
      activateShim('main-thread-fallback');
      replayAllInflight();
      if (typeof host.onerror === 'function') {
        host.onerror(err);
      }
    };

    if (typeof w.onTerminate === 'function') {
      w.onTerminate(function (reason) {
        nativeWorker = null;
        if (reason === 'system' && !destroyed) {
          var currentlyVisible = typeof document === 'undefined' || (document.visibilityState === 'visible' && !document.hidden);
          if (currentlyVisible) {
            if (trySpawnNativeWorker()) {
              replayAllInflight();
              resumeInflightTimers();
            } else {
              activateShim('main-thread-fallback');
              replayAllInflight();
              resumeInflightTimers();
            }
          } else {
            pendingRecoverOnVisible = true;
            mode = 'worker-reclaimed';
            notifyModeChange();
          }
        }
      });
    }
  }

  function trySpawnNativeWorker() {
    if (!ALLOW_WORKER || destroyed) return false;
    if (typeof window === 'undefined' || typeof window.Worker !== 'function') return false;
    if (typeof document !== 'undefined' && (document.visibilityState === 'hidden' || document.hidden)) {
      pendingRecoverOnVisible = true;
      return false;
    }
    var xhs = getRawXhs();
    if (xhs) {
      var cv = getSyncClientVersion();
      // Fail closed on unknown/0 version or < 9530 inside XHS
      if (cv === null || cv < 9530) return false;
    }
    cleanupNativeWorker();
    try {
      var w;
      if (typeof __XHS_ALLOW_WORKER__ === 'undefined' || __XHS_ALLOW_WORKER__) {
        // Must be single dot-relative classic .js path argument for XHS v9.53+ validator
        w = new Worker('./worker.js');
      }
      if (!w) return false;
      bindNativeWorker(w);
      return true;
    } catch (e) {
      nativeWorker = null;
      if (e && e.name === 'SecurityError') {
        pendingRecoverOnVisible = true;
      }
      return false;
    }
  }

  function dispatchEntry(entry) {
    if (destroyed || !entry) return;
    var isHidden = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || Boolean(document.hidden));
    if (isHidden && (nativeWorker || pendingRecoverOnVisible)) {
      // Never call worker.postMessage while hidden in XHS container; queue until visible
      pendingRecoverOnVisible = true;
      entry.sent = false;
      return;
    }
    if (nativeWorker) {
      try {
        // Create a fresh cloned ArrayBuffer envelope from entry.payloadSnap so entry.payloadSnap is never detached
        var env = buildFreshTransferEnvelope(entry);
        entry.sent = true;
        if (env.transfer.length) nativeWorker.postMessage(env.msg, env.transfer);
        else nativeWorker.postMessage(env.msg);
        return;
      } catch (e) {
        entry.sent = false;
        activateShim('main-thread-fallback');
      }
    }
    if (shim) {
      entry.sent = true;
      shim.postMessage({
        id: entry.id,
        type: entry.type,
        payload: cloneReplayablePayload(entry.payloadSnap),
      });
      return;
    }

    var chooseAndSend = function (canTryWorker) {
      if (destroyed) return;
      if (ALLOW_WORKER && canTryWorker && trySpawnNativeWorker()) {
        dispatchEntry(entry);
        return;
      }
      if (pendingRecoverOnVisible) {
        return;
      }
      activateShim(ALLOW_WORKER ? 'main-thread-fallback' : 'single-thread');
      if (shim && !entry.sent) {
        entry.sent = true;
        shim.postMessage({
          id: entry.id,
          type: entry.type,
          payload: cloneReplayablePayload(entry.payloadSnap),
        });
      }
    };

    if (!ALLOW_WORKER) {
      chooseAndSend(false);
      return;
    }
    var xhs = getRawXhs();
    var syncCv = getSyncClientVersion();
    if (!xhs) {
      chooseAndSend(true);
    } else if (syncCv !== null) {
      chooseAndSend(syncCv >= 9530);
    } else {
      getBuildVersion().then(function (bv) {
        chooseAndSend(isClientVersionAtLeast(bv, 9530));
      });
    }
  }

  if (typeof document !== 'undefined' && ALLOW_WORKER) {
    document.addEventListener('visibilitychange', function () {
      if (destroyed) return;
      if (document.visibilityState === 'hidden' || Boolean(document.hidden)) {
        pauseInflightTimers();
      } else if (document.visibilityState === 'visible' && !document.hidden) {
        if (pendingRecoverOnVisible && !nativeWorker) {
          if (trySpawnNativeWorker()) {
            replayAllInflight();
          } else {
            activateShim('main-thread-fallback');
            replayAllInflight();
          }
        } else if (nativeWorker) {
          flushInflightToActiveTarget();
        }
        resumeInflightTimers();
      }
    });
  }

  host = {
    get mode() {
      return mode;
    },
    getMode: function () {
      return mode;
    },
    onmessage: null,
    onerror: null,
    postMessage: function (payload, transfer) {
      if (destroyed) return;
      var cloned = cloneReplayablePayload(payload);
      var entry = {
        id: (payload && payload.id) || 0,
        type: (payload && payload.type) || '',
        payloadSnap: (payload && payload.payload !== undefined) ? cloneReplayablePayload(payload.payload) : cloned,
        useTransfer: Boolean(transfer && transfer.length),
        sent: false,
      };
      if (nativeWorker) {
        var env = buildFreshTransferEnvelope(entry);
        var rawMsg = (payload && payload.type !== undefined && payload.id !== undefined) ? env.msg : cloned;
        if (env.transfer.length) nativeWorker.postMessage(rawMsg, env.transfer);
        else nativeWorker.postMessage(rawMsg);
      } else if (shim) {
        shim.postMessage(cloned);
      }
    },
    call: function (type, payload, transferList) {
      return new Promise(function (resolve, reject) {
        // Take a replayable Uint8Array snapshot BEFORE any postMessage transfer can detach caller buffers
        var payloadSnap = cloneReplayablePayload(payload);
        if (destroyed) {
          reject(new Error('Worker terminated'));
          return;
        }
        var id = ++reqSeq;
        var entry = {
          id: id,
          type: type,
          payloadSnap: payloadSnap,
          useTransfer: Boolean(transferList && transferList.length),
          sent: false,
          resolve: resolve,
          reject: reject,
          remainingMs: config.timeoutMs || 8000,
          timerStartedAt: 0,
          timer: null,
        };
        inflight[id] = entry;
        startEntryTimer(entry);
        dispatchEntry(entry);
      });
    },
    reclaimForTest: function () {
      if (nativeWorker) {
        cleanupNativeWorker();
      }
      pendingRecoverOnVisible = true;
      mode = 'worker-reclaimed';
      notifyModeChange();
    },
    recoverFromReclaimForTest: function () {
      if (destroyed) return;
      if (pendingRecoverOnVisible && !nativeWorker) {
        if (trySpawnNativeWorker()) {
          replayAllInflight();
        } else {
          activateShim('main-thread-fallback');
          replayAllInflight();
        }
      } else {
        replayAllInflight();
      }
    },
    terminate: function () {
      destroyed = true;
      cleanupNativeWorker();
      if (shim) shim.terminate();
      var currentInflight = inflight;
      inflight = Object.create(null);
      var ids = Object.keys(currentInflight);
      for (var i = 0; i < ids.length; i++) {
        var entry = currentInflight[ids[i]];
        if (!entry) continue;
        if (entry.timer) clearTimeout(entry.timer);
        if (typeof entry.reject === 'function') {
          try {
            entry.reject(new Error('Worker terminated'));
          } catch (e) {}
        }
      }
    },
  };

  return host;
}

export var workerBridge = createWorkerHost();

registerPlatform({ worker: workerBridge });

if (typeof window !== 'undefined') {
  window.__xhsWorkerBridge = workerBridge;
}

export default workerBridge;
