// Unified RAM Budget, LRU Resource Cache & TypedArray Buffer Pool for SoulCode Creature Forge.
// Chrome 61 / ES2017 safe, Node-safe (all DOM access guarded), zero external dependencies.

import { FORGE_LIMITS } from './contracts.js';

const MIB = 1024 * 1024;
const PRESSURE_RATIO = 0.85;
const MAX_POOLED_PER_KIND = 16;
const MAX_SINGLE_POOL_BYTES = 4 * MIB;

const BUFFER_CTORS = {
  f32: Float32Array,
  Float32Array: Float32Array,
  f64: Float64Array,
  Float64Array: Float64Array,
  u8: Uint8Array,
  Uint8Array: Uint8Array,
  i8: Int8Array,
  Int8Array: Int8Array,
  u16: Uint16Array,
  Uint16Array: Uint16Array,
  i16: Int16Array,
  Int16Array: Int16Array,
  u32: Uint32Array,
  Uint32Array: Uint32Array,
  i32: Int32Array,
  Int32Array: Int32Array,
};

function normKind(kind) {
  if (kind === 'Float32Array' || kind === 'f32') return 'f32';
  if (kind === 'Float64Array' || kind === 'f64') return 'f64';
  if (kind === 'Uint8Array' || kind === 'u8') return 'u8';
  if (kind === 'Int8Array' || kind === 'i8') return 'i8';
  if (kind === 'Uint16Array' || kind === 'u16') return 'u16';
  if (kind === 'Int16Array' || kind === 'i16') return 'i16';
  if (kind === 'Uint32Array' || kind === 'u32') return 'u32';
  if (kind === 'Int32Array' || kind === 'i32') return 'i32';
  return 'f32';
}

function detectKindOfBuffer(buf) {
  if (buf instanceof Float32Array) return 'f32';
  if (buf instanceof Uint8Array) return 'u8';
  if (buf instanceof Int8Array) return 'i8';
  if (buf instanceof Uint16Array) return 'u16';
  if (buf instanceof Uint32Array) return 'u32';
  if (buf instanceof Int32Array) return 'i32';
  if (buf instanceof Int16Array) return 'i16';
  if (buf instanceof Float64Array) return 'f64';
  return null;
}

export function detectMemoryTier() {
  if (typeof window !== 'undefined' && window && window.xhs) {
    return 'low';
  }
  if (typeof navigator !== 'undefined' && navigator) {
    const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
    if (/xhs|rednote|micromessenger|iphone|ipad|ipod|android|mobile/i.test(ua)) {
      return 'low';
    }
    const dm = Number(navigator.deviceMemory);
    if (Number.isFinite(dm) && dm > 0) {
      if (dm <= 4) return 'low';
      if (dm <= 8) return 'standard';
      return 'high';
    }
    const touchPoints = Number(navigator.maxTouchPoints) || 0;
    if (touchPoints > 0 && typeof screen !== 'undefined' && screen) {
      const minSide = Math.min(Number(screen.width) || 9999, Number(screen.height) || 9999);
      if (minSide <= 900) return 'low';
    }
  }
  return 'standard';
}

export function createMemoryManager(opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const budgets = FORGE_LIMITS.ramBudgetsMiB;
  const requestedTier = options.tier;
  const tier = requestedTier && budgets[requestedTier] ? requestedTier : detectMemoryTier();
  const budgetBytes = Number.isFinite(options.budgetBytes) && options.budgetBytes > 0
    ? Math.floor(options.budgetBytes)
    : (budgets[tier] || budgets.standard) * MIB;
  const maxPoolBytes = Math.max(2 * MIB, Math.floor(budgetBytes * 0.2));

  const cache = new Map();
  const pools = Object.create(null);
  const pooledBuffers = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  const listeners = [];
  let usedBytes = 0;
  let pooledBytes = 0;
  let tick = 0;

  function getStats() {
    const totalBytes = usedBytes + pooledBytes;
    return {
      usedBytes: usedBytes,
      budgetBytes: budgetBytes,
      ratio: budgetBytes > 0 ? totalBytes / budgetBytes : 0,
      tier: tier,
      entries: cache.size,
      pooledBytes: pooledBytes,
    };
  }

  function notifyPressure(reason) {
    if (!listeners.length) return;
    const stats = getStats();
    stats.reason = reason || 'budget';
    const snapshot = listeners.slice();
    for (let i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](stats);
      } catch (e) {
        // Ignore listener errors so cleanup always completes.
      }
    }
  }

  function disposeEntry(entry) {
    if (!entry) return;
    cache.delete(entry.key);
    usedBytes = Math.max(0, usedBytes - entry.bytes);
    if (typeof entry.disposer === 'function') {
      try {
        entry.disposer(entry.value);
      } catch (e) {
        // Safe disposal even if WebGL context is already lost.
      }
    }
  }

  function clearPools() {
    let cleared = 0;
    const kinds = Object.keys(pools);
    for (let i = 0; i < kinds.length; i++) {
      const list = pools[kinds[i]];
      if (list) {
        for (let j = 0; j < list.length; j++) {
          const buf = list[j];
          cleared += buf.byteLength;
          if (pooledBuffers && buf && buf.buffer) pooledBuffers.delete(buf.buffer);
        }
        list.length = 0;
      }
    }
    pooledBytes = 0;
    return cleared;
  }

  function evictToBudget(targetRatio) {
    const rawRatio = Number.isFinite(targetRatio) ? targetRatio : PRESSURE_RATIO;
    const clampedRatio = Math.max(0, Math.min(1, rawRatio));
    const targetBytes = Math.floor(budgetBytes * clampedRatio);
    let evictedCount = 0;
    let evictedBytes = 0;

    if (usedBytes + pooledBytes > targetBytes && pooledBytes > 0) {
      clearPools();
    }

    if (usedBytes + pooledBytes > targetBytes) {
      const candidates = [];
      cache.forEach(function collect(entry) {
        if (entry.refs <= 0) candidates.push(entry);
      });
      candidates.sort(function byLru(a, b) {
        return a.lastUsed - b.lastUsed;
      });
      for (let i = 0; i < candidates.length && usedBytes + pooledBytes > targetBytes; i++) {
        const entry = candidates[i];
        evictedCount++;
        evictedBytes += entry.bytes;
        disposeEntry(entry);
      }
    }

    return {
      evictedCount: evictedCount,
      evictedBytes: evictedBytes,
      usedBytes: usedBytes,
    };
  }

  function isTempKey(k) {
    return k.indexOf('temp:') === 0;
  }

  function purgeTemp() {
    let evictedCount = 0;
    let evictedBytes = 0;
    const toRemove = [];
    cache.forEach(function checkTemp(entry) {
      if (entry.temp === true || isTempKey(entry.key)) {
        toRemove.push(entry);
      }
    });
    for (let i = 0; i < toRemove.length; i++) {
      toRemove[i].refs = 0;
      evictedCount++;
      evictedBytes += toRemove[i].bytes;
      disposeEntry(toRemove[i]);
    }
    const clearedPoolBytes = clearPools();
    return {
      evictedCount: evictedCount,
      evictedBytes: evictedBytes,
      clearedPoolBytes: clearedPoolBytes,
    };
  }

  function acquire(key, bytes, factory, disposer, acquireOpts) {
    const k = String(key);
    const hasBytes = bytes !== undefined && bytes !== null && Number.isFinite(Number(bytes));
    const size = hasBytes ? Math.max(0, Math.round(Number(bytes))) : 0;
    const existing = cache.get(k);
    if (existing) {
      existing.refs++;
      existing.lastUsed = ++tick;
      existing.temp = Boolean(existing.temp || (acquireOpts && acquireOpts.temp) || isTempKey(k));
      if (hasBytes) {
        const delta = size - existing.bytes;
        if (delta !== 0) {
          existing.bytes = size;
          usedBytes = Math.max(0, usedBytes + delta);
          if (usedBytes + pooledBytes > budgetBytes) {
            evictToBudget(PRESSURE_RATIO);
          }
          if (budgetBytes > 0 && (usedBytes + pooledBytes) / budgetBytes >= PRESSURE_RATIO) {
            notifyPressure('acquire');
          }
        }
      }
      return existing.value;
    }

    if (usedBytes + pooledBytes + size > budgetBytes) {
      const desiredRatio = budgetBytes > 0 ? Math.max(0, Math.min(PRESSURE_RATIO, (budgetBytes - size) / budgetBytes)) : 0;
      evictToBudget(desiredRatio);
    }

    const value = typeof factory === 'function' ? factory() : factory;
    const isTemp = Boolean((acquireOpts && acquireOpts.temp) || isTempKey(k));
    cache.set(k, {
      key: k,
      bytes: size,
      value: value,
      disposer: typeof disposer === 'function' ? disposer : null,
      refs: 1,
      lastUsed: ++tick,
      temp: isTemp,
    });
    usedBytes += size;

    if (budgetBytes > 0 && (usedBytes + pooledBytes) / budgetBytes >= PRESSURE_RATIO) {
      notifyPressure('acquire');
    }
    return value;
  }

  function retain(key) {
    const entry = cache.get(String(key));
    if (!entry) return null;
    entry.refs++;
    entry.lastUsed = ++tick;
    return entry.value;
  }

  function release(key) {
    const entry = cache.get(String(key));
    if (!entry) return false;
    entry.refs = Math.max(0, entry.refs - 1);
    entry.lastUsed = ++tick;
    if (entry.refs === 0 && usedBytes + pooledBytes > budgetBytes) {
      evictToBudget(PRESSURE_RATIO);
    }
    return true;
  }

  function poolBuffer(kind, len) {
    const nk = normKind(kind);
    const Ctor = BUFFER_CTORS[nk] || Float32Array;
    const length = Math.max(0, Math.floor(Number(len) || 0));
    const list = pools[nk];
    if (list && list.length) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].length === length) {
          const buf = list.splice(i, 1)[0];
          pooledBytes = Math.max(0, pooledBytes - buf.byteLength);
          if (pooledBuffers && buf.buffer) pooledBuffers.delete(buf.buffer);
          buf.fill(0);
          return buf;
        }
      }
    }
    return new Ctor(length);
  }

  function releaseBuffer(buf) {
    if (!buf || !ArrayBuffer.isView(buf)) return false;
    const nk = detectKindOfBuffer(buf);
    if (!nk) return false;
    // Only pool whole backing buffers (never subarrays that pin huge buffers).
    if (buf.byteOffset !== 0 || buf.byteLength !== buf.buffer.byteLength) return false;
    if (buf.byteLength <= 0 || buf.byteLength > MAX_SINGLE_POOL_BYTES) return false;
    if (pooledBuffers && pooledBuffers.has(buf.buffer)) return false;
    if (pooledBytes + buf.byteLength > maxPoolBytes) return false;
    if (usedBytes + pooledBytes + buf.byteLength > budgetBytes) return false;
    if (!pools[nk]) pools[nk] = [];
    if (pools[nk].length >= MAX_POOLED_PER_KIND) return false;
    pools[nk].push(buf);
    if (pooledBuffers) pooledBuffers.add(buf.buffer);
    pooledBytes += buf.byteLength;
    return true;
  }

  function onPressure(cb) {
    if (typeof cb !== 'function') return function noop() {};
    listeners.push(cb);
    return function unsubscribe() {
      const idx = listeners.indexOf(cb);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document && document.visibilityState === 'hidden') {
      evictToBudget(0.5);
      purgeTemp();
      notifyPressure('visibilitychange');
    }
  }

  function onMemoryTrim() {
    evictToBudget(0.5);
    purgeTemp();
    notifyPressure('memory-trim');
  }

  let boundDoc = false;
  let boundWin = false;
  if (options.autoBind !== false) {
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      boundDoc = true;
    }
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('soulcode:memory-trim', onMemoryTrim);
      boundWin = true;
    }
  }

  function destroy() {
    if (boundDoc && typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      boundDoc = false;
    }
    if (boundWin && typeof window !== 'undefined' && window && typeof window.removeEventListener === 'function') {
      window.removeEventListener('soulcode:memory-trim', onMemoryTrim);
      boundWin = false;
    }
    const allEntries = [];
    cache.forEach(function snapAll(entry) {
      allEntries.push(entry);
    });
    for (let i = 0; i < allEntries.length; i++) {
      allEntries[i].refs = 0;
      disposeEntry(allEntries[i]);
    }
    usedBytes = 0;
    clearPools();
    listeners.length = 0;
  }

  return {
    acquire: acquire,
    retain: retain,
    release: release,
    has: function hasKey(key) { return cache.has(String(key)); },
    evictToBudget: evictToBudget,
    purgeTemp: purgeTemp,
    poolBuffer: poolBuffer,
    releaseBuffer: releaseBuffer,
    onPressure: onPressure,
    getStats: getStats,
    destroy: destroy,
  };
}

export const memoryManager = createMemoryManager();
