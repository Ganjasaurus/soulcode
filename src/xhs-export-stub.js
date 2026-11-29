// RedNote MiniTool offline sandbox stub for src/export-file.js.
// Routes file/image/project exports through window.xhs.miniTool (saveImageToPhotosAlbum,
// writeFile/saveFile, or Share Card modal) with zero programmatic <a download> attributes.

import { xhsSdk } from './xhs-sdk.js';

export function exportFile(blob, name) {
  return xhsSdk.exportFile(blob, name);
}

export function copyText(text) {
  return xhsSdk.copyTextCompat(text);
}

export default exportFile;
