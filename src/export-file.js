// Single place that hands a file to the user. The RedNote build aliases this module to the
// SDK-backed exporter, so nothing else in the app touches <a download>.
import {getPlatform} from './contracts.js';

export function exportFile(blob, name) {
  try {
    const sdk = getPlatform().sdk;
    const inMiniTool = sdk && (typeof sdk.isXhsEnv !== 'function' || sdk.isXhsEnv());
    if (inMiniTool && typeof sdk.exportFile === 'function') return Promise.resolve(sdk.exportFile(blob, name));
  } catch (e) { /* fall back to the browser path */ }
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url;
    a.setAttribute('download', name);
    if (document.body) document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    resolve(true);
  });
}

export async function copyText(text) {
  const value = String(text || '');
  if (!value) return { ok: false, reason: 'empty' };
  try {
    const sdk = getPlatform().sdk;
    const inMiniTool = sdk && (typeof sdk.isXhsEnv !== 'function' || sdk.isXhsEnv());
    if (inMiniTool && typeof sdk.copyTextCompat === 'function') {
      return await sdk.copyTextCompat(value);
    }
  } catch (e) { /* fall back to browser clipboard */ }
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return { ok: true, method: 'clipboard' };
    } catch (e) { /* fall back to execCommand */ }
  }
  if (typeof document !== 'undefined' && document.body) {
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, value.length);
      const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
      if (ta.parentNode) ta.parentNode.removeChild(ta);
      if (ok) return { ok: true, method: 'execCommand' };
    } catch (e) {}
  }
  return { ok: false, reason: 'unsupported' };
}
