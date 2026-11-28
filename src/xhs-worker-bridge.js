// Dual-Mode Dedicated Worker RPC Bridge for SoulCode v2.0 (RedNote v9.53+ & Standard Browsers).
// - On XHS >= 9.53 (clientVersion >= 9530) or desktop browsers when __XHS_ALLOW_WORKER__ is true:
//   spawns classic Dedicated Worker ('./worker.js') enforcing max-1 quota, mandatory
//   w.offTerminate() + w.terminate() on errors, hidden postMessage protection, and automatic
//   respawn + RPC replay after 30s background reclamation (w.onTerminate('system')).
// - On XHS < 9.53, hidden/SecurityError, QuotaExceededError, or --no-worker singlethread build:
//   seamlessly executes tasks via InProcessWorkerShim on the main thread.

import { WORKER_RPC_TYPES, registerPlatform } from './contracts.js';
import { getRawXhs, getSyncClientVersion, getBuildVersion, isClientVersionAtLeast } from './xhs-sdk.js';
import { executeWorkerTask } from './worker.js';

var ALLOW_WORKER = typeof __XHS_ALLOW_WORKER__ !== 'undefined' ? Boolean(__XHS_ALLOW_WORKER__) : true;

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
      dispatchRaw(entry.msg, entry.transfer, entry);
    }
  }

  function replayAllInflight() {
    var ids = Object.keys(inflight);
    for (var i = 0; i < ids.length; i++) {
      var entry = inflight[ids[i]];
      if (!entry) continue;
      entry.sent = false;
      dispatchRaw(entry.msg, entry.transfer, entry);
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
          pendingRecoverOnVisible = true;
          mode = 'worker-reclaimed';
          notifyModeChange();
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
      if (cv !== null && cv < 9530) return false;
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

  function dispatchRaw(msg, transfer, entry) {
    if (destroyed) return;
    var isHidden = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || Boolean(document.hidden));
    if (isHidden && nativeWorker) {
      // Never call worker.postMessage while hidden in XHS container; queue until visible or use shim
      pendingRecoverOnVisible = true;
      return;
    }
    if (nativeWorker) {
      try {
        if (entry) entry.sent = true;
        if (transfer && transfer.length) nativeWorker.postMessage(msg, transfer);
        else nativeWorker.postMessage(msg);
        return;
      } catch (e) {
        if (entry) entry.sent = false;
        activateShim('main-thread-fallback');
      }
    }
    if (shim) {
      if (entry) entry.sent = true;
      shim.postMessage(msg);
      return;
    }

    var chooseAndSend = function (canTryWorker) {
      if (ALLOW_WORKER && canTryWorker && trySpawnNativeWorker()) {
        dispatchRaw(msg, transfer, entry);
        return;
      }
      activateShim(ALLOW_WORKER ? 'main-thread-fallback' : 'single-thread');
      if (shim) {
        if (entry) entry.sent = true;
        shim.postMessage(msg);
      }
    };

    if (!ALLOW_WORKER) {
      chooseAndSend(false);
      return;
    }
    var xhs = getRawXhs();
    var syncCv = getSyncClientVersion();
    if (!xhs || syncCv !== null) {
      chooseAndSend(!xhs || syncCv >= 9530);
    } else {
      getBuildVersion().then(function (bv) {
        chooseAndSend(bv === null || isClientVersionAtLeast(bv, 9530));
      });
    }
  }

  if (typeof document !== 'undefined' && ALLOW_WORKER) {
    document.addEventListener('visibilitychange', function () {
      if (destroyed) return;
      if (document.visibilityState === 'visible' && !document.hidden) {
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
      dispatchRaw(payload, transfer, null);
    },
    call: function (type, payload, transferList) {
      return new Promise(function (resolve, reject) {
        if (destroyed) {
          try {
            resolve(executeWorkerTask(type, payload));
          } catch (e) {
            reject(e);
          }
          return;
        }
        var id = ++reqSeq;
        var msg = { id: id, type: type, payload: payload };
        var entry = {
          id: id,
          msg: msg,
          transfer: transferList || null,
          sent: false,
          resolve: resolve,
          reject: reject,
          timer: setTimeout(function () {
            if (Object.prototype.hasOwnProperty.call(inflight, id)) {
              delete inflight[id];
              try {
                resolve(executeWorkerTask(type, payload));
              } catch (err) {
                reject(err);
              }
            }
          }, config.timeoutMs || 8000),
        };
        inflight[id] = entry;
        dispatchRaw(msg, transferList, entry);
      });
    },
    reclaimForTest: function () {
      if (nativeWorker) {
        cleanupNativeWorker();
        pendingRecoverOnVisible = true;
        mode = 'worker-reclaimed';
        notifyModeChange();
      }
    },
    terminate: function () {
      destroyed = true;
      cleanupNativeWorker();
      if (shim) shim.terminate();
      var ids = Object.keys(inflight);
      for (var i = 0; i < ids.length; i++) {
        var entry = inflight[ids[i]];
        if (entry && entry.timer) clearTimeout(entry.timer);
      }
      inflight = Object.create(null);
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
