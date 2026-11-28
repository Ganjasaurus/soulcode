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
