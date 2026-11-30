// Multi-layer Flipnote Animated Texture Studio & Mochi Showcase Creature Factory.
// Pure Canvas2D + pure-JS PNG strip baker: zero OffscreenCanvas, zero fetch, zero URL literals, Chrome 61 ES2017 safe.

import {
  FORGE_LIMITS,
  FLIP_BRUSHES,
  FLIP_PROJECTIONS,
  FLIP_EXPRESSIONS,
} from '../contracts.js';
import { deflateRaw, inflateRaw, crc32 } from '../codec.js';
import { rgba, rgbaToHex } from '../pixels.js';
import { icon as defaultIcon, esc as defaultEsc } from '../art.js';
import { encodeClip } from './rig-engine.js';

export { FLIP_BRUSHES, FLIP_PROJECTIONS, FLIP_EXPRESSIONS };

const clampNum = function (v, a, b) {
  return Math.max(a, Math.min(b, v));
};

const makeUid = function () {
  return Math.random().toString(36).slice(2, 10);
};

// Classic 4x4 Bayer ordered dither threshold table (0..15)
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

export const FLIP_PALETTE = [
  '#231c2e', '#ffffff', '#ff5983', '#ff9ec4',
  '#41d9f2', '#3b7cff', '#ffe066', '#ff9248',
  '#4cd495', '#a985ff', '#8f5d46', '#94a8b8',
];

export const LAYER_IDS = ['fill', 'ink', 'fx'];

// Supports both integer levels (0=empty, 1=25%, 2=50%, 3=75%, 4=100% solid) and float [0..1] density.
export function bayerDitherMask(x, y, level) {
  const lv = Number(level);
  if (!Number.isFinite(lv) || lv <= 0) return false;
  let threshold;
  if (lv > 0 && lv < 1) {
    threshold = lv * 16;
  } else if (lv >= 1 && lv <= 4) {
    threshold = lv * 4;
  } else {
    threshold = clampNum(lv, 0, 16);
  }
  if (threshold >= 16) return true;
  const idx = ((y & 3) << 2) | (x & 3);
  return BAYER_4X4[idx] < threshold;
}

function makeEmptyFrame(size) {
  const byteLen = size * size * 4;
  return {
    layers: [
      new Uint8ClampedArray(byteLen), // 0: fill
      new Uint8ClampedArray(byteLen), // 1: ink
      new Uint8ClampedArray(byteLen), // 2: fx
    ],
  };
}

function cloneFrame(frame) {
  return {
    layers: [
      new Uint8ClampedArray(frame.layers[0]),
      new Uint8ClampedArray(frame.layers[1]),
      new Uint8ClampedArray(frame.layers[2]),
    ],
  };
}

export function exprBounds(val, maxFrameIdx) {
  const hi = Math.max(0, maxFrameIdx);
  if (Array.isArray(val) && val.length >= 2) {
    const a = clampNum(Math.round(Number(val[0]) || 0), 0, hi);
    const b = clampNum(Math.round(Number(val[1] !== undefined ? val[1] : a) || 0), a, hi);
    return [a, b];
  }
  if (val && typeof val === 'object' && (val.start !== undefined || val.end !== undefined)) {
    const a = clampNum(Math.round(Number(val.start) || 0), 0, hi);
    const b = clampNum(Math.round(Number(val.end !== undefined ? val.end : a) || 0), a, hi);
    return [a, b];
  }
  if (val !== undefined && val !== null && Number.isFinite(Number(val))) {
    const a = clampNum(Math.round(Number(val) || 0), 0, hi);
    return [a, a];
  }
  return [0, 0];
}

function cloneExpressions(expr, maxFrameIdx) {
  const hi = Math.max(0, maxFrameIdx);
  const src = expr && typeof expr === 'object' ? expr : null;
  const out = {};
  if (src) {
    const keys = Object.keys(src);
    let copied = 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (FLIP_EXPRESSIONS.indexOf(k) < 0) continue;
      const raw = src[k];
      const ab = exprBounds(raw, hi);
      if (raw && !Array.isArray(raw) && typeof raw === 'object') {
        out[k] = { start: ab[0], end: ab[1] };
      } else {
        out[k] = [ab[0], ab[1]];
      }
      copied++;
    }
    if (copied > 0) return out;
  }
  for (let i = 0; i < FLIP_EXPRESSIONS.length; i++) {
    out[FLIP_EXPRESSIONS[i]] = [0, 0];
  }
  return out;
}

export function createFlipnoteDoc(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const reqSize = Number(o.size);
  const size = reqSize === FORGE_LIMITS.maxFlipSize ? FORGE_LIMITS.maxFlipSize : FORGE_LIMITS.defaultFlipSize;
  const frameCount = clampNum(Math.round(Number(o.frameCount || o.frames) || 4), 1, FORGE_LIMITS.maxFlipFrames);
  const fps = clampNum(Math.round(Number(o.fps) || 6), 1, 24);
  const projection = FLIP_PROJECTIONS.indexOf(o.projection) >= 0 ? o.projection : 'face';
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    frames.push(makeEmptyFrame(size));
  }
  return {
    size,
    fps,
    projection,
    activeFrame: 0,
    activeLayer: 1, // default to Ink layer above Fill
    layerVisible: [true, true, true],
    onionSkin: true,
    mirrorX: false,
    frames,
    expressions: cloneExpressions(o.expressions, frameCount - 1),
    undoStack: [],
    redoStack: [],
  };
}

function snapshotDocState(doc) {
  return {
    size: doc.size,
    activeFrame: doc.activeFrame,
    activeLayer: doc.activeLayer,
    frames: doc.frames.map(cloneFrame),
    expressions: cloneExpressions(doc.expressions, doc.frames.length - 1),
  };
}

function restoreDocState(doc, snap) {
  doc.size = snap.size;
  doc.frames = snap.frames.map(cloneFrame);
  doc.activeFrame = clampNum(snap.activeFrame, 0, doc.frames.length - 1);
  doc.activeLayer = clampNum(snap.activeLayer, 0, 2);
  doc.expressions = cloneExpressions(snap.expressions, doc.frames.length - 1);
}

export function flipPushHistory(doc) {
  if (!doc || !Array.isArray(doc.undoStack)) return;
  doc.undoStack.push(snapshotDocState(doc));
  if (doc.undoStack.length > FORGE_LIMITS.maxUndoSteps) {
    doc.undoStack.shift();
  }
  doc.redoStack = [];
}

export function flipUndo(doc) {
  if (!doc || !doc.undoStack || !doc.undoStack.length) return false;
  doc.redoStack.push(snapshotDocState(doc));
  if (doc.redoStack.length > FORGE_LIMITS.maxUndoSteps) doc.redoStack.shift();
  restoreDocState(doc, doc.undoStack.pop());
  return true;
}

export function flipRedo(doc) {
  if (!doc || !doc.redoStack || !doc.redoStack.length) return false;
  doc.undoStack.push(snapshotDocState(doc));
  if (doc.undoStack.length > FORGE_LIMITS.maxUndoSteps) doc.undoStack.shift();
  restoreDocState(doc, doc.redoStack.pop());
  return true;
}

function parseColorRgba(color) {
  if (Array.isArray(color) && color.length >= 4) {
    return [color[0] & 255, color[1] & 255, color[2] & 255, color[3] & 255];
  }
  if (typeof color === 'string') return rgba(color);
  return [35, 28, 46, 255];
}

function stampCircleOnLayer(buf, size, cx, cy, brushSize, col, ditherLevel, isErase) {
  const r = Math.max(0.5, brushSize / 2);
  const rSq = brushSize <= 1 ? 0.6 : r * r;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(size - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(size - 1, Math.ceil(cy + r));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - Math.round(cx);
      const dy = y - Math.round(cy);
      if (dx * dx + dy * dy > rSq) continue;
      if (!isErase && ditherLevel !== undefined && ditherLevel < 4 && !bayerDitherMask(x, y, ditherLevel)) {
        continue;
      }
      const off = (y * size + x) * 4;
      if (isErase) {
        buf[off] = 0;
        buf[off + 1] = 0;
        buf[off + 2] = 0;
        buf[off + 3] = 0;
      } else {
        buf[off] = col[0];
        buf[off + 1] = col[1];
        buf[off + 2] = col[2];
        buf[off + 3] = col[3];
      }
    }
  }
}

function drawLineOnLayer(buf, size, x0, y0, x1, y1, brushSize, col, ditherLevel, isErase) {
  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - cx);
  const sx = cx < tx ? 1 : -1;
  const dy = -Math.abs(ty - cy);
  const sy = cy < ty ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    stampCircleOnLayer(buf, size, cx, cy, brushSize, col, ditherLevel, isErase);
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; cx += sx; }
    if (e2 <= dx) { err += dx; cy += sy; }
  }
}

function drawOvalOnLayer(buf, size, x0, y0, x1, y1, brushSize, col, ditherLevel, filled) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.max(0.5, Math.abs(x1 - x0) / 2);
  const ry = Math.max(0.5, Math.abs(y1 - y0) / 2);
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - brushSize));
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + brushSize));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - brushSize));
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + brushSize));
  const innerRx = Math.max(0.1, rx - Math.max(1, brushSize));
  const innerRy = Math.max(0.1, ry - Math.max(1, brushSize));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const outerD = ((x - cx) / rx) * ((x - cx) / rx) + ((y - cy) / ry) * ((y - cy) / ry);
      if (outerD > 1.12) continue;
      if (!filled) {
        const innerD = ((x - cx) / innerRx) * ((x - cx) / innerRx) + ((y - cy) / innerRy) * ((y - cy) / innerRy);
        if (innerD < 0.92) continue;
      }
      if (ditherLevel !== undefined && ditherLevel < 4 && !bayerDitherMask(x, y, ditherLevel)) continue;
      const off = (y * size + x) * 4;
      buf[off] = col[0];
      buf[off + 1] = col[1];
      buf[off + 2] = col[2];
      buf[off + 3] = col[3];
    }
  }
}

// Supports both flipFloodFill(doc, x, y, color, ditherLevel) and flipFloodFill(layerBuf, size, x, y, color, ditherLevel)
export function flipFloodFill(targetOrDoc, sizeOrX, xOrY, yOrColor, colorOrDither, maybeDither) {
  let buf;
  let size;
  let sx;
  let sy;
  let col;
  let ditherLevel;

  if (targetOrDoc && Array.isArray(targetOrDoc.frames)) {
    const doc = targetOrDoc;
    size = doc.size;
    const fIdx = clampNum(doc.activeFrame || 0, 0, doc.frames.length - 1);
    const lIdx = clampNum(doc.activeLayer !== undefined ? doc.activeLayer : 1, 0, 2);
    buf = doc.frames[fIdx].layers[lIdx];
    sx = Math.round(sizeOrX);
    sy = Math.round(xOrY);
    col = parseColorRgba(yOrColor);
    ditherLevel = colorOrDither !== undefined ? Number(colorOrDither) : 4;
  } else {
    buf = targetOrDoc;
    size = Number(sizeOrX) || 64;
    sx = Math.round(xOrY);
    sy = Math.round(yOrColor);
    col = parseColorRgba(colorOrDither);
    ditherLevel = maybeDither !== undefined ? Number(maybeDither) : 4;
  }

  if (!buf || sx < 0 || sy < 0 || sx >= size || sy >= size) return false;
  const startOff = (sy * size + sx) * 4;
  const tr = buf[startOff];
  const tg = buf[startOff + 1];
  const tb = buf[startOff + 2];
  const ta = buf[startOff + 3];
  if (ditherLevel >= 4 && tr === col[0] && tg === col[1] && tb === col[2] && ta === col[3]) {
    return false;
  }

  const visited = new Uint8Array(size * size);
  const stack = [sy * size + sx];
  while (stack.length > 0) {
    const idx = stack.pop();
    if (visited[idx]) continue;
    visited[idx] = 1;
    const off = idx * 4;
    if (buf[off] !== tr || buf[off + 1] !== tg || buf[off + 2] !== tb || buf[off + 3] !== ta) {
      continue;
    }
    const px = idx % size;
    const py = (idx - px) / size;
    if (ditherLevel >= 4 || bayerDitherMask(px, py, ditherLevel)) {
      buf[off] = col[0];
      buf[off + 1] = col[1];
      buf[off + 2] = col[2];
      buf[off + 3] = col[3];
    }
    if (px > 0) stack.push(idx - 1);
    if (px < size - 1) stack.push(idx + 1);
    if (py > 0) stack.push(idx - size);
    if (py < size - 1) stack.push(idx + size);
  }
  return true;
}

export function flipDrawBrush(doc, op) {
  if (!doc || !op) return;
  const size = doc.size;
  const fIdx = clampNum(op.frame !== undefined ? op.frame : doc.activeFrame, 0, doc.frames.length - 1);
  const lIdx = clampNum(op.layer !== undefined ? op.layer : doc.activeLayer, 0, 2);
  const buf = doc.frames[fIdx].layers[lIdx];
  const brush = FLIP_BRUSHES.indexOf(op.brush) >= 0 ? op.brush : 'pen';
  const col = parseColorRgba(op.color || '#231c2e');
  const brushSize = clampNum(Math.round(Number(op.brushSize || op.size) || 2), 1, 16);
  const mirror = op.mirrorX !== undefined ? Boolean(op.mirrorX) : Boolean(doc.mirrorX);
  const ditherLv = brush === 'dither' ? clampNum(Number(op.ditherLevel !== undefined ? op.ditherLevel : 2), 1, 4) : 4;
  const x0 = op.x0 !== undefined ? op.x0 : op.x;
  const y0 = op.y0 !== undefined ? op.y0 : op.y;
  const x1 = op.x1 !== undefined ? op.x1 : x0;
  const y1 = op.y1 !== undefined ? op.y1 : y0;

  if (brush === 'fill') {
    flipFloodFill(buf, size, x1, y1, col, op.ditherLevel !== undefined ? op.ditherLevel : 4);
    if (mirror) flipFloodFill(buf, size, size - 1 - x1, y1, col, op.ditherLevel !== undefined ? op.ditherLevel : 4);
    return;
  }

  if (brush === 'oval') {
    const filled = Boolean(op.filled);
    drawOvalOnLayer(buf, size, x0, y0, x1, y1, brushSize, col, ditherLv, filled);
    if (mirror) {
      drawOvalOnLayer(buf, size, size - 1 - x0, y0, size - 1 - x1, y1, brushSize, col, ditherLv, filled);
    }
    return;
  }

  const isErase = brush === 'eraser';
  drawLineOnLayer(buf, size, x0, y0, x1, y1, brushSize, col, ditherLv, isErase);
  if (mirror) {
    drawLineOnLayer(buf, size, size - 1 - x0, y0, size - 1 - x1, y1, brushSize, col, ditherLv, isErase);
  }
}

// Alpha-over composite of visible layers (0 -> 1 -> 2) for a single frame
export function compositeFlipnoteFrame(doc, frameIndex) {
  const size = doc.size;
  const out = new Uint8ClampedArray(size * size * 4);
  const fIdx = clampNum(frameIndex, 0, doc.frames.length - 1);
  const frame = doc.frames[fIdx];
  const vis = doc.layerVisible || [true, true, true];

  for (let l = 0; l < 3; l++) {
    if (vis[l] === false) continue;
    const src = frame.layers[l];
    for (let i = 0; i < out.length; i += 4) {
      const sa = src[i + 3];
      if (sa === 0) continue;
      if (sa === 255 || out[i + 3] === 0) {
        out[i] = src[i];
        out[i + 1] = src[i + 1];
        out[i + 2] = src[i + 2];
        out[i + 3] = sa;
      } else {
        const sA = sa / 255;
        const dA = out[i + 3] / 255;
        const outA = sA + dA * (1 - sA);
        out[i] = Math.round((src[i] * sA + out[i] * dA * (1 - sA)) / outA);
        out[i + 1] = Math.round((src[i + 1] * sA + out[i + 1] * dA * (1 - sA)) / outA);
        out[i + 2] = Math.round((src[i + 2] * sA + out[i + 2] * dA * (1 - sA)) / outA);
        out[i + 3] = Math.round(outA * 255);
      }
    }
  }
  return out;
}

// Red/rose previous frame + cyan next frame Flipnote onion-skin composite
export function compositeFlipnoteOnion(doc, frameIndex) {
  const size = doc.size;
  const out = new Uint8ClampedArray(size * size * 4);
  if (!doc || doc.frames.length < 2) return out;

  const addTint = function (idx, tr, tg, tb, alphaCap) {
    const comp = compositeFlipnoteFrame(doc, idx);
    for (let i = 0; i < comp.length; i += 4) {
      const a = comp[i + 3];
      if (a > 0) {
        out[i] = tr;
        out[i + 1] = tg;
        out[i + 2] = tb;
        out[i + 3] = Math.max(out[i + 3], Math.round((a / 255) * alphaCap));
      }
    }
  };

  if (frameIndex > 0) addTint(frameIndex - 1, 255, 78, 108, 76);
  if (frameIndex + 1 < doc.frames.length) addTint(frameIndex + 1, 56, 224, 248, 64);
  return out;
}

export function packFlipnoteStrip(doc) {
  const size = doc.size;
  const nFrames = doc.frames.length;
  const stripW = size * nFrames;
  const data = new Uint8ClampedArray(stripW * size * 4);

  for (let f = 0; f < nFrames; f++) {
    const comp = compositeFlipnoteFrame(doc, f);
    for (let y = 0; y < size; y++) {
      const srcOff = y * size * 4;
      const dstOff = (y * stripW + f * size) * 4;
      data.set(comp.subarray(srcOff, srcOff + size * 4), dstOff);
    }
  }

  return {
    width: stripW,
    height: size,
    frameWidth: size,
    frameHeight: size,
    frames: nFrames,
    fps: doc.fps,
    projection: doc.projection,
    expressions: cloneExpressions(doc.expressions, nFrames - 1),
    data,
  };
}

// ---------------------------------------------------------------------------
// Pure-JS Spec-Compliant PNG Encoder (IHDR + zlib-wrapped deflateRaw IDAT + IEND)
// Runs identically in Node.js tests and Chrome 61 without OffscreenCanvas!
// ---------------------------------------------------------------------------

function adler32(u8) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < u8.length; i++) {
    a = (a + u8[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(typeAscii, dataBytes) {
  const len = dataBytes.length;
  const out = new Uint8Array(12 + len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, len, false);
  for (let i = 0; i < 4; i++) out[4 + i] = typeAscii.charCodeAt(i);
  if (len > 0) out.set(dataBytes, 8);
  const crcVal = crc32(out.subarray(4, 8 + len));
  dv.setUint32(8 + len, crcVal, false);
  return out;
}

export function encodeRgbaToPngBytes(width, height, rgbaData) {
  const rowStride = width * 4 + 1;
  const rawScanlines = new Uint8Array(rowStride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowStride;
    rawScanlines[rowOff] = 0; // Filter type 0 (None)
    const srcOff = y * width * 4;
    rawScanlines.set(rgbaData.subarray(srcOff, srcOff + width * 4), rowOff + 1);
  }

  const deflated = deflateRaw(rawScanlines, { level: 6 });
  const adler = adler32(rawScanlines);
  const zlibStream = new Uint8Array(2 + deflated.length + 4);
  zlibStream[0] = 0x78;
  zlibStream[1] = 0x9c;
  zlibStream.set(deflated, 2);
  const zdv = new DataView(zlibStream.buffer);
  zdv.setUint32(2 + deflated.length, adler, false);

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', zlibStream);
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const total = sig.length + cIhdr.length + cIdat.length + cIend.length;
  const png = new Uint8Array(total);
  let pos = 0;
  png.set(sig, pos); pos += sig.length;
  png.set(cIhdr, pos); pos += cIhdr.length;
  png.set(cIdat, pos); pos += cIdat.length;
  png.set(cIend, pos);
  return png;
}

function bytesToB64(u8) {
  let bin = '';
  const step = 0x4000;
  for (let i = 0; i < u8.length; i += step) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
  }
  return typeof btoa === 'function' ? btoa(bin) : Buffer.from(u8).toString('base64');
}

export function bakeFlipnoteStrip(doc) {
  const packed = packFlipnoteStrip(doc);
  const pngBytes = encodeRgbaToPngBytes(packed.width, packed.height, packed.data);
  const src = 'data:image/png;base64,' + bytesToB64(pngBytes);
  return {
    src,
    size: packed.frameWidth,
    width: packed.width,
    height: packed.height,
    frameWidth: packed.frameWidth,
    frameHeight: packed.frameHeight,
    frames: packed.frames,
    fps: packed.fps,
    projection: packed.projection,
    expressions: packed.expressions,
    bytes: pngBytes.byteLength,
    byteLength: pngBytes.byteLength,
  };
}

function decodeBase64Prefix(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string' || !dataUrl) return null;
  if (dataUrl.length > FORGE_LIMITS.maxFlipBytes * 4 + 256) {
    throw new RangeError('Flipnote strip payload exceeds byte limit');
  }
  const comma = dataUrl.indexOf(',');
  if (comma >= 0 && !/^data:image\/(png|webp);base64$/i.test(dataUrl.slice(0, comma).trim())) {
    throw new Error('Unsupported Flipnote image MIME type');
  }
  const rawSlice = comma >= 0 ? dataUrl.slice(comma + 1, comma + 1 + maxBytes * 2 + 32) : dataUrl.slice(0, maxBytes * 2 + 32);
  const clean = rawSlice.replace(/\s+/g, '');
  const quadLen = Math.floor(Math.min(clean.length, Math.ceil(maxBytes / 3) * 4) / 4) * 4;
  if (quadLen < 16) return null;
  const sub = clean.slice(0, quadLen);
  if (/[^A-Za-z0-9+/=]/.test(sub)) return null;
  try {
    if (typeof atob === 'function') {
      const bin = atob(sub);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i) & 255;
      return u8;
    }
    return new Uint8Array(Buffer.from(sub, 'base64'));
  } catch (e) {
    return null;
  }
}

// Inspects PNG IHDR or WebP (VP8 / VP8L / VP8X) intrinsic dimensions from header bytes ONLY (zero RGBA allocation).
export function validateFlipnoteStripHeader(dataUrl, stripMeta) {
  if (typeof dataUrl !== 'string' || !dataUrl) {
    throw new Error('Empty Flipnote image source');
  }
  const head = decodeBase64Prefix(dataUrl, 64);
  if (!head || head.length < 24) {
    throw new Error('Malformed Flipnote image header');
  }
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let format = '';
  let width = 0;
  let height = 0;

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR chunk at offset 8
  if (
    head[0] === 137 && head[1] === 80 && head[2] === 78 && head[3] === 71 &&
    head[4] === 13 && head[5] === 10 && head[6] === 26 && head[7] === 10
  ) {
    if (head.length < 29 || head[12] !== 73 || head[13] !== 72 || head[14] !== 68 || head[15] !== 82) {
      throw new Error('Malformed PNG IHDR chunk');
    }
    const ihdrLen = dv.getUint32(8, false);
    if (ihdrLen < 13) throw new Error('Invalid PNG IHDR length');
    width = dv.getUint32(16, false);
    height = dv.getUint32(20, false);
    format = 'png';
  } else if (
    head[0] === 82 && head[1] === 73 && head[2] === 70 && head[3] === 70 &&
    head[8] === 87 && head[9] === 69 && head[10] === 66 && head[11] === 80
  ) {
    // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
    const c0 = head[12], c1 = head[13], c2 = head[14], c3 = head[15];
    if (c0 === 86 && c1 === 80 && c2 === 56 && c3 === 32) { // 'VP8 '
      if (head.length < 30 || head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) {
        throw new Error('Malformed WebP VP8 keyframe header');
      }
      width = (head[26] | (head[27] << 8)) & 0x3fff;
      height = (head[28] | (head[29] << 8)) & 0x3fff;
      format = 'webp';
    } else if (c0 === 86 && c1 === 80 && c2 === 56 && c3 === 76) { // 'VP8L'
      if (head.length < 25 || head[20] !== 0x2f) {
        throw new Error('Malformed WebP VP8L header');
      }
      const b0 = head[21], b1 = head[22], b2 = head[23], b3 = head[24];
      width = 1 + (b0 | ((b1 & 0x3f) << 8));
      height = 1 + (((b1 >> 6) & 0x03) | (b2 << 2) | ((b3 & 0x0f) << 10));
      format = 'webp';
    } else if (c0 === 86 && c1 === 80 && c2 === 56 && c3 === 88) { // 'VP8X'
      if (head.length < 30) throw new Error('Malformed WebP VP8X header');
      width = 1 + (head[24] | (head[25] << 8) | (head[26] << 16));
      height = 1 + (head[27] | (head[28] << 8) | (head[29] << 16));
      format = 'webp';
    } else {
      throw new Error('Unsupported WebP chunk');
    }
  } else {
    throw new Error('Flipnote image must be PNG or WebP');
  }

  const maxSide = FORGE_LIMITS.maxFlipSize; // 128
  const maxStripW = maxSide * FORGE_LIMITS.maxFlipFrames; // 2048
  if (!width || !height || height > maxSide || width > maxStripW) {
    throw new RangeError('Flipnote image dimensions ' + width + 'x' + height + ' exceed ' + maxStripW + 'x' + maxSide);
  }

  const meta = stripMeta && typeof stripMeta === 'object' ? stripMeta : null;
  let frames = 0;
  if (meta && meta.frames !== undefined && meta.frames !== null) {
    frames = Number(meta.frames);
    if (!Number.isInteger(frames) || frames < 1 || frames > FORGE_LIMITS.maxFlipFrames || width % frames !== 0) {
      throw new RangeError('Flipnote strip width ' + width + ' is incompatible with frames=' + meta.frames);
    }
  } else {
    if (width % height !== 0) {
      throw new RangeError('Flipnote strip width ' + width + ' is not a multiple of frame height ' + height);
    }
    frames = width / height;
    if (frames < 1 || frames > FORGE_LIMITS.maxFlipFrames) {
      throw new RangeError('Flipnote inferred frame count ' + frames + ' exceeds ' + FORGE_LIMITS.maxFlipFrames);
    }
  }

  const frameWidth = width / frames;
  const frameHeight = height;
  if (frameWidth < 1 || frameWidth > maxSide || frameWidth !== frameHeight) {
    throw new RangeError('Flipnote frame dimensions ' + frameWidth + 'x' + frameHeight + ' must be square <= ' + maxSide);
  }

  if (meta) {
    if (meta.width !== undefined && Number(meta.width) !== width) {
      throw new RangeError('Flipnote width metadata mismatch');
    }
    if (meta.height !== undefined && Number(meta.height) !== height) {
      throw new RangeError('Flipnote height metadata mismatch');
    }
    if (meta.frameWidth !== undefined && Number(meta.frameWidth) !== frameWidth) {
      throw new RangeError('Flipnote frameWidth metadata mismatch');
    }
    if (meta.frameHeight !== undefined && Number(meta.frameHeight) !== frameHeight) {
      throw new RangeError('Flipnote frameHeight metadata mismatch');
    }
    if (meta.size !== undefined && Number(meta.size) !== frameHeight) {
      throw new RangeError('Flipnote size metadata mismatch');
    }
  }

  return {
    format: format,
    width: width,
    height: height,
    frames: frames,
    frameWidth: frameWidth,
    frameHeight: frameHeight,
  };
}

function b64ToBytes(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl) return null;
  const comma = dataUrl.indexOf(',');
  const b64 = (comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl).replace(/\s+/g, '');
  if (!b64) return null;
  try {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i) & 255;
      return u8;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  } catch (e) {
    return null;
  }
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// Pure-JS 8-bit non-interlaced RGBA/RGB PNG decoder (validates header BEFORE allocating RGBA buffers).
export function decodePngRgbaSync(dataUrl, stripMeta) {
  if (typeof dataUrl !== 'string' || !dataUrl) return null;
  const hdr = validateFlipnoteStripHeader(dataUrl, stripMeta);
  if (hdr.format !== 'png') return null;

  const bytes = b64ToBytes(dataUrl);
  if (!bytes || bytes.length < 33 || bytes.length > FORGE_LIMITS.maxFlipBytes) {
    throw new RangeError('Flipnote PNG byte size out of bounds');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idatParts = [];
  let idatTotal = 0;
  let off = 8;
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off, false);
    const t0 = bytes[off + 4], t1 = bytes[off + 5], t2 = bytes[off + 6], t3 = bytes[off + 7];
    const dataStart = off + 8;
    if (dataStart + len + 4 > bytes.length) break;
    if (t0 === 73 && t1 === 72 && t2 === 68 && t3 === 82 && len >= 13) { // IHDR
      width = dv.getUint32(dataStart, false);
      height = dv.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      interlace = bytes[dataStart + 12];
    } else if (t0 === 73 && t1 === 68 && t2 === 65 && t3 === 84 && len > 0) { // IDAT
      idatParts.push(bytes.subarray(dataStart, dataStart + len));
      idatTotal += len;
    } else if (t0 === 73 && t1 === 69 && t2 === 78 && t3 === 68) { // IEND
      break;
    }
    off = dataStart + len + 4;
  }
  if (width !== hdr.width || height !== hdr.height || !idatTotal) return null;
  if (bitDepth !== 8 || interlace !== 0) return null;
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!bpp) return null;

  const zlibBuf = new Uint8Array(idatTotal);
  let zPos = 0;
  for (let i = 0; i < idatParts.length; i++) {
    zlibBuf.set(idatParts[i], zPos);
    zPos += idatParts[i].length;
  }
  if (zlibBuf.length < 6) return null;
  const cmf = zlibBuf[0];
  const flg = zlibBuf[1];
  if ((cmf & 0x0f) !== 8) return null;
  const fdictOffset = (flg & 0x20) ? 6 : 2;
  if (zlibBuf.length <= fdictOffset + 4) return null;

  const stride = width * bpp + 1;
  const exactOutBytes = stride * height;
  let rawScanlines = null;
  try {
    rawScanlines = inflateRaw(zlibBuf.subarray(fdictOffset, zlibBuf.length - 4), {
      maxOut: exactOutBytes,
    });
  } catch (e) {
    return null;
  }
  if (!rawScanlines || rawScanlines.length !== exactOutBytes) return null;

  const unfilt = new Uint8Array(width * bpp * height);
  const rowBytes = width * bpp;
  for (let y = 0; y < height; y++) {
    const fType = rawScanlines[y * stride];
    const srcOff = y * stride + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = rawScanlines[srcOff + x];
      const left = x >= bpp ? unfilt[dstOff + x - bpp] : 0;
      const up = y > 0 ? unfilt[prevOff + x] : 0;
      const upLeft = (y > 0 && x >= bpp) ? unfilt[prevOff + x - bpp] : 0;
      let val = raw;
      if (fType === 1) val = (raw + left) & 255;
      else if (fType === 2) val = (raw + up) & 255;
      else if (fType === 3) val = (raw + ((left + up) >> 1)) & 255;
      else if (fType === 4) val = (raw + paethPredictor(left, up, upLeft)) & 255;
      unfilt[dstOff + x] = val;
    }
  }

  if (bpp === 4) {
    return { width: width, height: height, data: new Uint8ClampedArray(unfilt.buffer) };
  }
  const rgbaOut = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    rgbaOut[p * 4] = unfilt[p * 3];
    rgbaOut[p * 4 + 1] = unfilt[p * 3 + 1];
    rgbaOut[p * 4 + 2] = unfilt[p * 3 + 2];
    rgbaOut[p * 4 + 3] = 255;
  }
  return { width: width, height: height, data: rgbaOut };
}

function sliceStripRgbaIntoDoc(doc, stripRgba, stripW, stripH) {
  const sz = doc.size;
  const fCount = doc.frames.length;
  const fw = Math.max(1, Math.floor(stripW / fCount));
  const fh = Math.max(1, stripH);
  for (let f = 0; f < fCount; f++) {
    const dst = doc.frames[f].layers[1]; // Ink layer
    dst.fill(0);
    doc.frames[f].layers[0].fill(0);
    doc.frames[f].layers[2].fill(0);
    const ox = f * fw;
    for (let y = 0; y < sz; y++) {
      const sy = Math.min(fh - 1, Math.floor((y * fh) / sz));
      for (let x = 0; x < sz; x++) {
        const sx = ox + Math.min(fw - 1, Math.floor((x * fw) / sz));
        const sIdx = (sy * stripW + sx) * 4;
        const dIdx = (y * sz + x) * 4;
        dst[dIdx] = stripRgba[sIdx];
        dst[dIdx + 1] = stripRgba[sIdx + 1];
        dst[dIdx + 2] = stripRgba[sIdx + 2];
        dst[dIdx + 3] = stripRgba[sIdx + 3];
      }
    }
  }
}

export function hydrateFlipnoteDocFromStrip(stripMeta) {
  if (!stripMeta || typeof stripMeta !== 'object' || !stripMeta.src) return null;
  const hdr = validateFlipnoteStripHeader(stripMeta.src, stripMeta);
  const declaredSize = Number(stripMeta.size || stripMeta.frameWidth || stripMeta.frameHeight || hdr.frameHeight);
  const rawSize = declaredSize === FORGE_LIMITS.maxFlipSize ? FORGE_LIMITS.maxFlipSize : FORGE_LIMITS.defaultFlipSize;
  const decoded = decodePngRgbaSync(stripMeta.src, stripMeta);
  const frames = clampNum(hdr.frames, 1, FORGE_LIMITS.maxFlipFrames);
  const doc = createFlipnoteDoc({
    size: rawSize,
    frames: frames,
    fps: Number(stripMeta.fps) || 6,
    projection: stripMeta.projection || 'face',
    expressions: stripMeta.expressions,
  });
  doc.hydratedFromStrip = Boolean(decoded);
  if (decoded) {
    sliceStripRgbaIntoDoc(doc, decoded.data, decoded.width, decoded.height);
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Procedural Crisp 4-Frame Blinking / Smiling Flipnote Face Strip + Mochi Showcase
// Frame 0: neutral | Frame 1: blink | Frame 2: happy | Frame 3: talk/ouch
// ---------------------------------------------------------------------------

export function makeDefaultFlipnote(preset, rawSize) {
  const style = typeof preset === 'string' ? preset : 'mochi';
  const size = rawSize === 128 ? 128 : 64;
  const k = size / 64;
  const doc = createFlipnoteDoc({
    size,
    frames: 4,
    fps: 2,
    projection: 'face',
    expressions: {
      neutral: [0, 0],
      blink: [1, 1],
      happy: [2, 2],
      talk: [3, 3],
      ouch: [3, 3],
    },
  });

  const inkCol = style === 'robot' ? '#41d9f2' : '#231c2e';
  const irisTint = style === 'robot' ? '#a985ff' : '#5e4682';
  const cheekCol = style === 'robot' ? '#a985ff' : '#ff5983';
  const sparkleCol = '#ffe066';
  const shineCol = '#ffffff';
  const penW = Math.max(2, Math.round(2.4 * k));

  for (let f = 0; f < 4; f++) {
    // Layer 0 (Fill): Rosy dithered Flipnote blush cheeks + cute nose dot
    flipDrawBrush(doc, {
      frame: f,
      layer: 0,
      brush: 'oval',
      filled: true,
      ditherLevel: 2,
      color: cheekCol,
      brushSize: 1,
      x0: Math.round(10 * k),
      y0: Math.round(37 * k),
      x1: Math.round(20 * k),
      y1: Math.round(44 * k),
      mirrorX: true,
    });
    flipDrawBrush(doc, {
      frame: f,
      layer: 0,
      brush: 'oval',
      filled: true,
      color: '#ff6d94',
      brushSize: 1,
      x0: Math.round(30 * k),
      y0: Math.round(36 * k),
      x1: Math.round(34 * k),
      y1: Math.round(39 * k),
    });

    // Eyes on Layer 1 (Ink) + Eye sparkles on Layer 2 (FX)
    if (f === 0 || f === 3) {
      // Big expressive anime/chibi oval eyes + iris glow + dual specular highlights
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'oval',
        filled: true,
        color: inkCol,
        brushSize: 1,
        x0: Math.round(16 * k),
        y0: Math.round(23 * k),
        x1: Math.round(25 * k),
        y1: Math.round(35 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'oval',
        filled: true,
        color: irisTint,
        brushSize: 1,
        x0: Math.round(18 * k),
        y0: Math.round(30 * k),
        x1: Math.round(23 * k),
        y1: Math.round(34 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 2,
        brush: 'oval',
        filled: true,
        color: shineCol,
        brushSize: 1,
        x0: Math.round(18 * k),
        y0: Math.round(25 * k),
        x1: Math.round(22 * k),
        y1: Math.round(29 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 2,
        brush: 'oval',
        filled: true,
        color: shineCol,
        brushSize: 1,
        x0: Math.round(22 * k),
        y0: Math.round(31 * k),
        x1: Math.round(24 * k),
        y1: Math.round(33 * k),
        mirrorX: true,
      });
    } else if (f === 1) {
      // Serene curved closed blink eyes with cute eyelash flick
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(15 * k),
        y0: Math.round(30 * k),
        x1: Math.round(25 * k),
        y1: Math.round(31 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: Math.max(1, penW - 1),
        x0: Math.round(14 * k),
        y0: Math.round(28 * k),
        x1: Math.round(17 * k),
        y1: Math.round(30 * k),
        mirrorX: true,
      });
    } else if (f === 2) {
      // Happy ^ ^ arched eyes + golden starry FX sparkles
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(15 * k),
        y0: Math.round(31 * k),
        x1: Math.round(20 * k),
        y1: Math.round(25 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(20 * k),
        y0: Math.round(25 * k),
        x1: Math.round(25 * k),
        y1: Math.round(31 * k),
        mirrorX: true,
      });
      // Starry cheek sparkles (sits cleanly over cheeks, clear of ear base)
      flipDrawBrush(doc, {
        frame: f,
        layer: 2,
        brush: 'line',
        color: sparkleCol,
        brushSize: Math.max(1, Math.round(1.5 * k)),
        x0: Math.round(11 * k),
        y0: Math.round(33 * k),
        x1: Math.round(15 * k),
        y1: Math.round(33 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 2,
        brush: 'line',
        color: sparkleCol,
        brushSize: Math.max(1, Math.round(1.5 * k)),
        x0: Math.round(13 * k),
        y0: Math.round(31 * k),
        x1: Math.round(13 * k),
        y1: Math.round(35 * k),
        mirrorX: true,
      });
    }

    // Mouth per frame
    if (f === 0 || f === 1) {
      // Cheerful bunny w-smile
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(26 * k),
        y0: Math.round(41 * k),
        x1: Math.round(29 * k),
        y1: Math.round(43 * k),
        mirrorX: true,
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(29 * k),
        y0: Math.round(43 * k),
        x1: Math.round(32 * k),
        y1: Math.round(40 * k),
        mirrorX: true,
      });
    } else if (f === 2) {
      // Big cheerful grin with pink inner smile
      flipDrawBrush(doc, {
        frame: f,
        layer: 0,
        brush: 'oval',
        filled: true,
        color: '#ff7096',
        brushSize: 1,
        x0: Math.round(26 * k),
        y0: Math.round(41 * k),
        x1: Math.round(38 * k),
        y1: Math.round(47 * k),
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'line',
        color: inkCol,
        brushSize: penW,
        x0: Math.round(25 * k),
        y0: Math.round(40 * k),
        x1: Math.round(32 * k),
        y1: Math.round(46 * k),
        mirrorX: true,
      });
    } else {
      // Open talking / surprised O-mouth with pink tongue fill
      flipDrawBrush(doc, {
        frame: f,
        layer: 0,
        brush: 'oval',
        filled: true,
        color: '#ff5983',
        brushSize: 1,
        x0: Math.round(28 * k),
        y0: Math.round(40 * k),
        x1: Math.round(36 * k),
        y1: Math.round(48 * k),
      });
      flipDrawBrush(doc, {
        frame: f,
        layer: 1,
        brush: 'oval',
        filled: false,
        color: inkCol,
        brushSize: penW,
        x0: Math.round(27 * k),
        y0: Math.round(39 * k),
        x1: Math.round(37 * k),
        y1: Math.round(49 * k),
      });
    }
  }

  return doc;
}

function makeJoyfulWaveClip() {
  // 10-bone biped rig: 0:root, 1:spine, 2:head, 3:armL, 4:handL, 5:armR, 6:handR, 7:legL, 8:legR, 9:tail
  const frames = [];
  const count = 16;
  for (let f = 0; f < count; f++) {
    const a = (f / count) * Math.PI * 2;
    const wave = Math.sin(a * 2);
    const sway = Math.sin(a);
    frames.push([
      [0.04 * Math.sin(a * 2), 0, 0.06 * sway],                 // root
      [-0.04, 0, 0.1 * sway],                                   // spine
      [-0.08 + 0.04 * Math.cos(a * 2), 0.14 * sway, -0.16 * sway], // head
      [0, 0, -0.22 + 0.1 * sway],                               // armL
      [0, 0, -0.12],                                            // handL
      [-0.28, 0, 1.25 + 0.36 * wave],                           // armR (raised high & waving!)
      [-0.1, 0, 0.25 + 0.42 * Math.sin(a * 2 + 0.45)],          // handR
      [0.08 * sway, 0, 0],                                      // legL
      [-0.08 * sway, 0, 0],                                     // legR
      [0.12, 0.55 * wave, 0],                                   // tail wag
    ]);
  }
  return encodeClip(frames, { fps: 12, boneCount: 10 });
}

export function makeShowcaseCreature(lang) {
  const isZh = typeof lang === 'string' && lang.indexOf('zh') === 0;
  const doc = makeDefaultFlipnote('mochi', 64);
  const baked = bakeFlipnoteStrip(doc);

  // Build crisp 64x64 Mochi portrait thumbnail (pink chibi bunny silhouette + pink inner ear tips + frame 0 face)
  const thumbDoc = createFlipnoteDoc({ size: 64, frames: 1, fps: 2 });
  // Head
  thumbDoc.frames[0].layers[0].fill(0);
  flipDrawBrush(thumbDoc, {
    frame: 0,
    layer: 0,
    brush: 'oval',
    filled: true,
    color: '#ff9ec4',
    brushSize: 1,
    x0: 10,
    y0: 14,
    x1: 54,
    y1: 56,
  });
  // Tall bunny ears + pink inner ear tips
  flipDrawBrush(thumbDoc, {
    frame: 0,
    layer: 0,
    brush: 'oval',
    filled: true,
    color: '#ff9ec4',
    brushSize: 1,
    x0: 14,
    y0: 2,
    x1: 24,
    y1: 20,
    mirrorX: true,
  });
  flipDrawBrush(thumbDoc, {
    frame: 0,
    layer: 0,
    brush: 'oval',
    filled: true,
    color: '#ff5983',
    brushSize: 1,
    x0: 16,
    y0: 5,
    x1: 22,
    y1: 16,
    mirrorX: true,
  });
  const faceComp = compositeFlipnoteFrame(doc, 0);
  thumbDoc.frames[0].layers[1].set(faceComp);
  const thumbPng = encodeRgbaToPngBytes(64, 64, compositeFlipnoteFrame(thumbDoc, 0));
  const thumb = 'data:image/png;base64,' + bytesToB64(thumbPng);

  const waveClip = makeJoyfulWaveClip();
  const name = isZh ? '团子精灵' : 'Mochi';
  return {
    id: makeUid(),
    name,
    kind: 'creature',
    thumb,
    creature: {
      v: 1,
      name,
      clay: {
        preset: 'chibi',
        color: '#ff9ec4',
        gridSize: 32,
        palette: ['#ff9ec4', '#ffe5f0', '#ff5983', '#231c2e', '#ffffff'],
        strokes: [],
      },
      flipnote: baked,
      rig: {
        preset: 'biped',
      },
      clips: {
        wave: waveClip,
        emote: waveClip,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Interactive Flipnote Canvas Studio Mount (Chrome 61 CSS-clean, zero flex gap)
// ---------------------------------------------------------------------------

export const flipnoteCss = [
  '.fn-wrap{display:block;color:#eaf8ff;max-width:100%;box-sizing:border-box}',
  '.fn-row{display:flex;flex-wrap:wrap;align-items:center;margin-bottom:8px}',
  '.fn-row>*{margin:2px 6px 2px 0}',
  '.fn-stage-row{display:flex;flex-wrap:wrap;align-items:flex-start}',
  '.fn-paper{position:relative;width:240px;height:240px;border-radius:12px;overflow:hidden;border:2px solid rgba(110,224,245,0.32);background-color:#fdfaf4;background-image:linear-gradient(45deg,rgba(20,40,56,0.07) 25%,transparent 25%),linear-gradient(-45deg,rgba(20,40,56,0.07) 25%,transparent 25%),linear-gradient(45deg,transparent 75%,rgba(20,40,56,0.07) 75%),linear-gradient(-45deg,transparent 75%,rgba(20,40,56,0.07) 75%);background-size:16px 16px;background-position:0 0,0 8px,8px -8px,-8px 0;touch-action:none;user-select:none;margin:0 12px 10px 0;flex-shrink:0}',
  '@media(max-width:540px){.fn-paper{width:176px;height:176px;margin:0 8px 8px 0}}',
  '.fn-paper canvas{position:absolute;top:0;left:0;width:100%;height:100%;image-rendering:pixelated}',
  '.fn-side{flex:1;min-width:180px}',
  '.fn-btn{min-height:38px;padding:5px 10px;border-radius:9px;border:1px solid rgba(120,220,242,0.28);background:rgba(18,36,50,0.92);color:#dcf5ff;font-size:12px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center}',
  '.fn-btn svg{width:15px;height:15px;margin-right:4px}',
  '.fn-btn.active,.fn-btn[aria-pressed="true"]{background:#52dcf0;color:#102b36;border-color:#52dcf0}',
  '.fn-pal{display:grid;grid-template-columns:repeat(6,1fr);grid-gap:5px;margin:6px 0}',
  '.fn-swatch{height:30px;border-radius:7px;border:2px solid rgba(255,255,255,0.2);cursor:pointer;padding:0}',
  '.fn-swatch.active{border-color:#ffffff;transform:scale(1.07)}',
  '.fn-frames{display:flex;align-items:center;overflow-x:auto;padding:4px 0;margin:6px 0}',
  '.fn-fbtn{min-width:36px;height:36px;margin-right:5px;border-radius:8px;border:1px solid rgba(120,220,242,0.26);background:rgba(18,36,50,0.88);color:#d8f3ff;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0}',
  '.fn-fbtn.active{background:rgba(82,220,240,0.24);border-color:#52dcf0;color:#ffffff}',
].join('\n');

export function mountFlipnoteCanvas(container, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const iconFn = typeof o.icon === 'function' ? o.icon : defaultIcon;
  const escFn = typeof o.esc === 'function' ? o.esc : defaultEsc;
  const isZh = typeof o.lang === 'string' && o.lang.indexOf('zh') === 0;
  const tr = function (key, enTxt, zhTxt) {
    if (typeof o.t === 'function') {
      const v = o.t(key);
      if (v && v !== key) return v;
    }
    return isZh ? zhTxt : enTxt;
  };

  const initStrip = o.initialFlipnote && o.initialFlipnote.src ? o.initialFlipnote : null;
  if (initStrip) {
    validateFlipnoteStripHeader(initStrip.src, initStrip);
  }
  let dirty = false;
  let fpsEdited = false;
  let exprEdited = false;
  let doc = o.doc
    ? o.doc
    : (initStrip
      ? hydrateFlipnoteDocFromStrip(initStrip)
      : makeDefaultFlipnote('mochi', 64));
  if (!doc) {
    doc = makeDefaultFlipnote('mochi', 64);
  }
  if (o.projection && FLIP_PROJECTIONS.indexOf(o.projection) >= 0) {
    doc.projection = o.projection;
  }

  let brush = 'pen';
  let color = FLIP_PALETTE[0];
  let brushSize = 2;
  let ditherLevel = 2;
  let activeExpr = 'neutral';
  let playing = false;
  let playTimer = null;
  let playFrame = 0;
  let stroke = null;
  let destroyed = false;
  let hydrating = Boolean(initStrip && initStrip.src && doc.hydratedFromStrip === false && container && typeof Image !== 'undefined' && typeof document !== 'undefined');
  let hydrationFailed = false;

  const bakeCurrent = function () {
    if ((!dirty || hydrationFailed || (initStrip && initStrip.src && doc.hydratedFromStrip === false)) && initStrip && initStrip.src) {
      const preserved = Object.assign({}, initStrip, { projection: doc.projection });
      if (fpsEdited) preserved.fps = doc.fps;
      if (exprEdited) {
        preserved.expressions = cloneExpressions(doc.expressions, doc.frames.length - 1);
      } else if (initStrip.expressions) {
        preserved.expressions = JSON.parse(JSON.stringify(initStrip.expressions));
      }
      return preserved;
    }
    return bakeFlipnoteStrip(doc);
  };

  if (!container) {
    return {
      getDoc: function () { return doc; },
      getDisplayFrame: function () { return playing ? playFrame : doc.activeFrame; },
      isDirty: function () { return dirty; },
      bake: bakeCurrent,
      setProjection: function (nextProj) {
        if (FLIP_PROJECTIONS.indexOf(nextProj) >= 0) doc.projection = nextProj;
      },
      setExpression: function () {},
      refresh: function () {},
      destroy: function () { destroyed = true; },
    };
  }

  if (typeof document !== 'undefined' && !document.getElementById('sc-flipnote-css')) {
    const st = document.createElement('style');
    st.id = 'sc-flipnote-css';
    st.textContent = flipnoteCss;
    if (document.head) document.head.appendChild(st);
  }

  const renderMarkup = function () {
    const brushButtons = [
      ['pen', 'edit', tr('forge.brush.pen', 'Pen', '画笔')],
      ['dither', 'grid', tr('forge.brush.dither', 'Dither', '网点')],
      ['fill', 'waves', tr('forge.brush.fill', 'Fill', '填充')],
      ['eraser', 'close', tr('forge.brush.eraser', 'Erase', '橡皮')],
      ['line', 'route', tr('forge.brush.line', 'Line', '直线')],
      ['oval', 'sun', tr('forge.brush.oval', 'Oval', '椭圆')],
    ].map(function (b) {
      const cls = b[0] === brush ? ' active' : '';
      return '<button type="button" class="fn-btn' + cls + '" data-fn-brush="' + b[0] + '">' + iconFn(b[1]) + '<span>' + escFn(b[2]) + '</span></button>';
    }).join('');

    const layerButtons = [
      [0, tr('forge.layer.fill', 'Fill', '底色')],
      [1, tr('forge.layer.ink', 'Ink', '线稿')],
      [2, tr('forge.layer.fx', 'FX', '高光')],
    ].map(function (l) {
      const cls = doc.activeLayer === l[0] ? ' active' : '';
      return '<button type="button" class="fn-btn' + cls + '" data-fn-layer="' + l[0] + '">' + escFn(l[1]) + '</button>';
    }).join('');

    const projOptions = FLIP_PROJECTIONS.map(function (p) {
      const sel = doc.projection === p ? ' selected' : '';
      return '<option value="' + p + '"' + sel + '>' + escFn(tr('forge.proj.' + p, p, p)) + '</option>';
    }).join('');

    const exprButtons = FLIP_EXPRESSIONS.map(function (ex) {
      const cls = activeExpr === ex ? ' active' : '';
      const range = exprBounds(doc.expressions[ex], doc.frames.length - 1);
      const labelRange = range[0] === range[1] ? ('#' + (range[0] + 1)) : ('#' + (range[0] + 1) + '-' + (range[1] + 1));
      return '<button type="button" class="fn-btn' + cls + '" data-fn-expr="' + ex + '">' + escFn(tr('forge.expr.' + ex, ex, ex)) + ' ' + labelRange + '</button>';
    }).join('');

    container.innerHTML = [
      '<div class="fn-wrap">',
      '  <div class="fn-row">' + brushButtons,
      '    <button type="button" class="fn-btn" id="fn-undo" aria-label="Undo">' + iconFn('undo') + '</button>',
      '    <button type="button" class="fn-btn" id="fn-redo" aria-label="Redo">' + iconFn('redo') + '</button>',
      '    <button type="button" class="fn-btn" id="fn-reset" aria-label="Reset">' + escFn(tr('forge.clear', 'Reset', '重置')) + '</button>',
      '  </div>',
      '  <div class="fn-stage-row">',
      '    <div class="fn-paper">',
      '      <canvas id="fn-onion-canvas" width="' + doc.size + '" height="' + doc.size + '" aria-hidden="true"></canvas>',
      '      <canvas id="fn-main-canvas" width="' + doc.size + '" height="' + doc.size + '" aria-label="Flipnote canvas"></canvas>',
      '    </div>',
      '    <div class="fn-side">',
      '      <div class="fn-row">' + layerButtons,
      '        <button type="button" class="fn-btn" id="fn-mirror" aria-pressed="' + String(doc.mirrorX) + '">' + iconFn('mirror') + '<span>' + escFn(tr('forge.mirror', 'Mirror', '对称')) + '</span></button>',
      '        <button type="button" class="fn-btn" id="fn-onion" aria-pressed="' + String(doc.onionSkin) + '">' + iconFn('onion') + '<span>' + escFn(tr('forge.onion', 'Onion', '洋葱皮')) + '</span></button>',
      '      </div>',
      '      <div class="fn-pal" id="fn-pal">' + FLIP_PALETTE.map(function (c) {
        return '<button type="button" class="fn-swatch' + (c === color ? ' active' : '') + '" data-fn-color="' + c + '" style="background:' + c + '" aria-label="Color ' + c + '"></button>';
      }).join('') + '</div>',
      '      <div class="fn-row">',
      '        <label style="font-size:11px">' + escFn(tr('forge.dither', 'Dither', '网点密度')) + ' <input id="fn-dither" type="range" min="1" max="4" value="' + ditherLevel + '" style="width:68px;vertical-align:middle"></label>',
      '        <label style="font-size:11px">' + escFn(tr('create.sprite.brush', 'Size', '粗细')) + ' <input id="fn-size" type="range" min="1" max="10" value="' + brushSize + '" style="width:68px;vertical-align:middle"></label>',
      '        <select id="fn-proj" class="fn-btn" aria-label="UV Projection">' + projOptions + '</select>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="fn-frames" id="fn-frames"></div>',
      '  <div class="fn-row">',
      '    <button type="button" class="fn-btn" id="fn-add-frame">' + iconFn('plus') + '<span>' + escFn(tr('forge.addFrame', 'Add Frame', '加帧')) + '</span></button>',
      '    <button type="button" class="fn-btn" id="fn-dup-frame">' + iconFn('copy') + '<span>' + escFn(tr('forge.dupFrame', 'Copy', '复制')) + '</span></button>',
      '    <button type="button" class="fn-btn" id="fn-del-frame">' + iconFn('trash') + '</button>',
      '    <button type="button" class="fn-btn" id="fn-play" aria-pressed="' + String(playing) + '">' + iconFn(playing ? 'pause' : 'play') + '<span>' + doc.fps + ' fps</span></button>',
      '    <input id="fn-fps" type="range" min="1" max="24" value="' + doc.fps + '" style="width:72px">',
      '  </div>',
      '  <div class="fn-row" id="fn-expr-row">' + exprButtons + '</div>',
      '</div>',
    ].join('\n');
  };

  renderMarkup();

  const q = function (sel) { return container.querySelector(sel); };
  let mainCanvas = q('#fn-main-canvas');
  let onionCanvas = q('#fn-onion-canvas');

  const emitChange = function (markDirty) {
    if (markDirty !== false) dirty = true;
    if (typeof o.onChange === 'function') {
      o.onChange(bakeCurrent(), doc);
    }
  };

  const stopPlay = function () {
    if (playTimer !== null) {
      clearInterval(playTimer);
      playTimer = null;
    }
    playing = false;
  };

  const paintCanvases = function (displayFrameIndex) {
    if (!mainCanvas || !onionCanvas) return;
    const fIdx = displayFrameIndex !== undefined ? displayFrameIndex : doc.activeFrame;
    const sz = doc.size;
    if (mainCanvas.width !== sz) { mainCanvas.width = sz; mainCanvas.height = sz; }
    if (onionCanvas.width !== sz) { onionCanvas.width = sz; onionCanvas.height = sz; }

    const mCtx = mainCanvas.getContext('2d');
    const oCtx = onionCanvas.getContext('2d');
    const comp = compositeFlipnoteFrame(doc, fIdx);
    mCtx.putImageData(new ImageData(comp, sz, sz), 0, 0);

    if (doc.onionSkin && !playing && doc.frames.length > 1) {
      const onion = compositeFlipnoteOnion(doc, fIdx);
      oCtx.putImageData(new ImageData(onion, sz, sz), 0, 0);
    } else {
      oCtx.clearRect(0, 0, sz, sz);
    }

    const framesEl = q('#fn-frames');
    if (framesEl) {
      framesEl.innerHTML = doc.frames.map(function (_, idx) {
        const cls = idx === doc.activeFrame ? ' active' : '';
        return '<button type="button" class="fn-fbtn' + cls + '" data-fn-fidx="' + idx + '">#' + (idx + 1) + '</button>';
      }).join('');
      framesEl.querySelectorAll('[data-fn-fidx]').forEach(function (btn) {
        btn.onclick = function () {
          doc.activeFrame = Number(btn.getAttribute('data-fn-fidx')) || 0;
          paintCanvases();
        };
      });
    }
    const undoBtn = q('#fn-undo');
    const redoBtn = q('#fn-redo');
    if (undoBtn) undoBtn.disabled = doc.undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = doc.redoStack.length === 0;
  };

  const bindEvents = function () {
    mainCanvas = q('#fn-main-canvas');
    onionCanvas = q('#fn-onion-canvas');
    if (!mainCanvas) return;

    const getPt = function (e) {
      const r = mainCanvas.getBoundingClientRect();
      return {
        x: clampNum(Math.floor(((e.clientX - r.left) / Math.max(1, r.width)) * doc.size), 0, doc.size - 1),
        y: clampNum(Math.floor(((e.clientY - r.top) / Math.max(1, r.height)) * doc.size), 0, doc.size - 1),
      };
    };

    mainCanvas.onpointerdown = function (e) {
      e.preventDefault();
      if (hydrating) return;
      if (typeof mainCanvas.setPointerCapture === 'function') {
        try { mainCanvas.setPointerCapture(e.pointerId); } catch (err) {}
      }
      flipPushHistory(doc);
      const p = getPt(e);
      if (brush === 'fill') {
        flipDrawBrush(doc, { brush: 'fill', x: p.x, y: p.y, color, ditherLevel: ditherLevel });
        paintCanvases();
        emitChange();
        return;
      }
      const curLayer = doc.frames[doc.activeFrame].layers[doc.activeLayer];
      stroke = {
        start: p,
        last: p,
        beforeLayer: new Uint8ClampedArray(curLayer),
      };
      flipDrawBrush(doc, {
        brush,
        x0: p.x,
        y0: p.y,
        x1: p.x,
        y1: p.y,
        color,
        brushSize,
        ditherLevel,
      });
      paintCanvases();
    };

    mainCanvas.onpointermove = function (e) {
      if (!stroke) return;
      const p = getPt(e);
      if (brush === 'line' || brush === 'oval') {
        doc.frames[doc.activeFrame].layers[doc.activeLayer].set(stroke.beforeLayer);
        flipDrawBrush(doc, {
          brush,
          x0: stroke.start.x,
          y0: stroke.start.y,
          x1: p.x,
          y1: p.y,
          color,
          brushSize,
          ditherLevel,
          filled: false,
        });
      } else {
        flipDrawBrush(doc, {
          brush,
          x0: stroke.last.x,
          y0: stroke.last.y,
          x1: p.x,
          y1: p.y,
          color,
          brushSize,
          ditherLevel,
        });
      }
      stroke.last = p;
      paintCanvases();
    };

    const finishStroke = function () {
      if (!stroke) return;
      stroke = null;
      emitChange();
    };
    mainCanvas.onpointerup = finishStroke;
    mainCanvas.onpointercancel = finishStroke;

    container.querySelectorAll('[data-fn-brush]').forEach(function (b) {
      b.onclick = function () {
        brush = b.getAttribute('data-fn-brush');
        container.querySelectorAll('[data-fn-brush]').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
      };
    });

    container.querySelectorAll('[data-fn-layer]').forEach(function (b) {
      b.onclick = function () {
        doc.activeLayer = Number(b.getAttribute('data-fn-layer')) || 0;
        container.querySelectorAll('[data-fn-layer]').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
      };
    });

    container.querySelectorAll('[data-fn-color]').forEach(function (b) {
      b.onclick = function () {
        color = b.getAttribute('data-fn-color');
        container.querySelectorAll('[data-fn-color]').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
      };
    });

    q('#fn-mirror').onclick = function () {
      doc.mirrorX = !doc.mirrorX;
      q('#fn-mirror').setAttribute('aria-pressed', String(doc.mirrorX));
    };
    q('#fn-onion').onclick = function () {
      doc.onionSkin = !doc.onionSkin;
      q('#fn-onion').setAttribute('aria-pressed', String(doc.onionSkin));
      paintCanvases();
    };
    q('#fn-dither').oninput = function (e) { ditherLevel = Number(e.target.value) || 2; };
    q('#fn-size').oninput = function (e) { brushSize = Number(e.target.value) || 2; };
    q('#fn-proj').onchange = function (e) {
      doc.projection = e.target.value;
      if (typeof o.onProjectionChange === 'function') o.onProjectionChange(doc.projection);
      emitChange(false);
    };
    q('#fn-undo').onclick = function () {
      if (hydrating) return;
      if (flipUndo(doc)) { paintCanvases(); emitChange(); }
    };
    q('#fn-redo').onclick = function () {
      if (hydrating) return;
      if (flipRedo(doc)) { paintCanvases(); emitChange(); }
    };
    const resetBtn = q('#fn-reset');
    if (resetBtn) {
      resetBtn.onclick = function () {
        if (hydrating) return;
        flipPushHistory(doc);
        const fresh = makeDefaultFlipnote('mochi', doc.size);
        doc.frames = fresh.frames;
        doc.activeFrame = 0;
        doc.expressions = fresh.expressions;
        paintCanvases();
        emitChange(true);
      };
    }
    q('#fn-add-frame').onclick = function () {
      if (hydrating || doc.frames.length >= FORGE_LIMITS.maxFlipFrames) return;
      flipPushHistory(doc);
      doc.frames.splice(doc.activeFrame + 1, 0, makeEmptyFrame(doc.size));
      doc.activeFrame += 1;
      paintCanvases();
      emitChange();
    };
    q('#fn-dup-frame').onclick = function () {
      if (hydrating || doc.frames.length >= FORGE_LIMITS.maxFlipFrames) return;
      flipPushHistory(doc);
      doc.frames.splice(doc.activeFrame + 1, 0, cloneFrame(doc.frames[doc.activeFrame]));
      doc.activeFrame += 1;
      paintCanvases();
      emitChange();
    };
    q('#fn-del-frame').onclick = function () {
      if (hydrating || doc.frames.length <= 1) return;
      flipPushHistory(doc);
      doc.frames.splice(doc.activeFrame, 1);
      doc.activeFrame = clampNum(doc.activeFrame, 0, doc.frames.length - 1);
      doc.expressions = cloneExpressions(doc.expressions, doc.frames.length - 1);
      paintCanvases();
      emitChange();
    };
    q('#fn-play').onclick = function () {
      if (playing) {
        stopPlay();
        q('#fn-play').setAttribute('aria-pressed', 'false');
        paintCanvases();
      } else {
        playing = true;
        playFrame = doc.activeFrame;
        q('#fn-play').setAttribute('aria-pressed', 'true');
        playTimer = setInterval(function () {
          if (!mainCanvas.isConnected) { stopPlay(); return; }
          playFrame = (playFrame + 1) % doc.frames.length;
          paintCanvases(playFrame);
        }, Math.round(1000 / Math.max(1, doc.fps)));
      }
    };
    q('#fn-fps').oninput = function (e) {
      doc.fps = clampNum(Number(e.target.value) || 2, 1, 24);
      fpsEdited = true;
      if (playing) { stopPlay(); }
      q('#fn-play').innerHTML = iconFn('play') + '<span>' + doc.fps + ' fps</span>';
      emitChange(false);
    };
    container.querySelectorAll('[data-fn-expr]').forEach(function (b) {
      b.onclick = function () {
        const ex = b.getAttribute('data-fn-expr');
        activeExpr = ex;
        exprEdited = true;
        doc.expressions[ex] = [doc.activeFrame, doc.activeFrame];
        renderMarkup();
        bindEvents();
        paintCanvases();
        emitChange(false);
      };
    });
  };

  bindEvents();
  paintCanvases();

  // Browser Image -> 2D canvas pixel hydration fallback ONLY when hydrateFlipnoteDocFromStrip explicitly set hydratedFromStrip === false
  if (hydrating) {
    if (mainCanvas) mainCanvas.dataset.hydrating = 'true';
    const img = new Image();
    img.onload = function () {
      hydrating = false;
      if (mainCanvas) mainCanvas.dataset.hydrating = 'false';
      if (destroyed || dirty) return;
      const w = Math.max(1, img.naturalWidth || img.width || doc.size * doc.frames.length);
      const h = Math.max(1, img.naturalHeight || img.height || doc.size);
      if (h > FORGE_LIMITS.maxFlipSize || w > FORGE_LIMITS.maxFlipSize * FORGE_LIMITS.maxFlipFrames) {
        hydrationFailed = true;
        return;
      }
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tg = tmp.getContext('2d');
      if (!tg) { hydrationFailed = true; return; }
      tg.drawImage(img, 0, 0, w, h);
      try {
        const px = tg.getImageData(0, 0, w, h).data;
        sliceStripRgbaIntoDoc(doc, px, w, h);
        doc.hydratedFromStrip = true;
        paintCanvases();
      } catch (e) { hydrationFailed = true; }
    };
    img.onerror = function () {
      hydrating = false;
      hydrationFailed = true;
      if (mainCanvas) mainCanvas.dataset.hydrating = 'false';
    };
    img.src = initStrip.src;
  }

  return {
    getDoc: function () { return doc; },
    getDisplayFrame: function () { return playing ? playFrame : doc.activeFrame; },
    isDirty: function () { return dirty; },
    bake: bakeCurrent,
    setProjection: function (nextProj) {
      if (FLIP_PROJECTIONS.indexOf(nextProj) >= 0) {
        doc.projection = nextProj;
        const projSel = q('#fn-proj');
        if (projSel && projSel.value !== nextProj) projSel.value = nextProj;
      }
    },
    setExpression: function (expr) {
      if (FLIP_EXPRESSIONS.indexOf(expr) >= 0) {
        activeExpr = expr;
        const pair = exprBounds(doc.expressions[expr], doc.frames.length - 1);
        doc.activeFrame = clampNum(pair[0], 0, doc.frames.length - 1);
        paintCanvases();
      }
    },
    refresh: function () {
      renderMarkup();
      bindEvents();
      paintCanvases();
    },
    destroy: function () {
      destroyed = true;
      stopPlay();
    },
  };
}

export const openFlipnoteCanvas = mountFlipnoteCanvas;
export { rgbaToHex };
