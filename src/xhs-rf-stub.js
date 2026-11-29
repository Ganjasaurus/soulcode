// RedNote MiniTool offline sandbox stub for src/rf-bridge.js.
// Eliminates external retrofleshed.com URLs, window.open, location.replace,
// history.replaceState, and anchor .download while keeping full export parity.

import { xhsSdk } from './xhs-sdk.js';

export var RF_APPS = Object.freeze({});
export var RF_HASH_MAX_BYTES = 768 * 1024;
export var RF_HASH_MAX_CHARS = 2 * 1024 * 1024;

export function isTrustedRfOrigin() {
  return false;
}

export function openRfInboxDb() {
  return Promise.resolve(null);
}

export function readAndDeleteRfInbox() {
  return Promise.resolve(null);
}

export function resolveRfAppUrl() {
  return '';
}

export function bytesToBase64Url(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  var bin = '';
  var chunk = 0x8000;
  for (var i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(str) {
  var pad = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  var bin = atob(pad + '==='.slice((pad.length + 3) % 4));
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function hasPendingRfImport() {
  return false;
}

export function parseRfHashMeta() {
  return null;
}

export async function sendToRfApp(opts) {
  var cfg = opts || {};
  if (typeof cfg.producePayload === 'function') {
    try {
      var raw = await cfg.producePayload();
      if (raw && raw.blob) {
        await xhsSdk.exportFile(raw.blob, raw.name || 'soulcode-export');
        if (typeof cfg.onStatus === 'function') {
          cfg.onStatus('已通过小工具导出');
        }
        return { delivered: true, fallback: true };
      }
    } catch (e) {}
  }
  return { delivered: false, fallback: true };
}

export function triggerDownload(blob, filename) {
  void xhsSdk.exportFile(blob, filename || 'soulcode-export');
}

export function installRfImportReceiver() {
  return function stopReceiver() {};
}

export function clearPlayLaunchUrl() {}

export function targetsForKind() {
  return [];
}
