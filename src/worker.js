// Headless Classic Dedicated Worker (./worker.js) for SoulCode v2.0 (XHS v9.53+ & Web).
// Offloads CPU-intensive tasks:
// - clai:mesh (Marching-tetrahedra .clai volume -> binary glTF 2.0 .glb)
// - codec:encode / codec:decode (SOUL1:<b64url>.<crc32hex> share codes)
// - codec:zip / codec:unzip (Pure-JS ZIP archive creation & extraction)
// Zero DOM access, zero fetch(), Chrome 61 / ES2017 compatible.

import { WORKER_RPC_TYPES, SHARE_PREFIX, CODEC_LIMITS } from './contracts.js';
import { convertClaiBytesToGlb } from './clai-loader.js';
import * as engineCodec from './codec.js';

// ---------------------------------------------------------------------------
// Built-in Chrome 61-safe UTF-8, CRC32, Base64URL, SOUL1 & Stored-ZIP Codec
// (Delegates to self.__scCodec when engine's full raw-DEFLATE codec is injected)
// ---------------------------------------------------------------------------

var CRC_TABLE = (function () {
  var table = new Uint32Array(256);
  for (var i = 0; i < 256; i++) {
    var c = i;
    for (var k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function utf8Encode(str) {
  var s = String(str || '');
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(s);
  }
  var raw = unescape(encodeURIComponent(s));
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function utf8Decode(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (typeof TextDecoder === 'function') {
    return new TextDecoder('utf-8').decode(u8);
  }
  var bin = '';
  var chunk = 0x8000;
  for (var i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return decodeURIComponent(escape(bin));
}

export function crc32(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  var crc = 0xffffffff;
  for (var i = 0; i < u8.length; i++) {
    crc = CRC_TABLE[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function crc32Hex(bytes) {
  return ('00000000' + crc32(bytes).toString(16)).slice(-8);
}

export function base64UrlEncode(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  var bin = '';
  var chunk = 0x8000;
  for (var i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str) {
  var clean = String(str || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  var pad = clean + '==='.slice((clean.length + 3) % 4);
  var bin = atob(pad);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Wrap raw bytes in a valid RFC 1951 Stored (uncompressed) DEFLATE stream so both
// engine's inflateRaw() and our fallback decoder handle it seamlessly.
function deflateStoredRaw(u8) {
  var total = u8.length;
  var blocks = Math.max(1, Math.ceil(total / 65535));
  var out = new Uint8Array(total + blocks * 5);
  var inOff = 0;
  var outOff = 0;
  for (var b = 0; b < blocks; b++) {
    var rem = total - inOff;
    var len = Math.min(65535, rem);
    var isFinal = b === blocks - 1 ? 1 : 0;
    var nlen = ~len & 0xffff;
    out[outOff++] = isFinal;
    out[outOff++] = len & 0xff;
    out[outOff++] = (len >>> 8) & 0xff;
    out[outOff++] = nlen & 0xff;
    out[outOff++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(u8.subarray(inOff, inOff + len), outOff);
      inOff += len;
      outOff += len;
    }
  }
  return out;
}

function inflateStoredOrJsonRaw(u8) {
  if (!u8 || !u8.length) throw new Error('Empty payload');
  // Direct UTF-8 JSON check
  if (u8[0] === 0x7b) return u8;
  // Parse RFC 1951 Stored blocks (BFINAL + BTYPE=00)
  var chunks = [];
  var totalLen = 0;
  var pos = 0;
  while (pos < u8.length) {
    var hdr = u8[pos++];
    var bfinal = hdr & 1;
    var btype = (hdr >>> 1) & 3;
    if (btype !== 0) {
      throw new Error('Dynamic DEFLATE requires codec.inflateRaw');
    }
    if (pos + 4 > u8.length) throw new Error('Truncated DEFLATE stored header');
    var len = u8[pos] | (u8[pos + 1] << 8);
    var nlen = u8[pos + 2] | (u8[pos + 3] << 8);
    pos += 4;
    if ((len ^ nlen) !== 0xffff) throw new Error('Corrupt DEFLATE stored block length');
    if (pos + len > u8.length) throw new Error('Truncated DEFLATE stored block');
    if (totalLen + len > CODEC_LIMITS.inflateBytes) throw new Error('DEFLATE payload exceeds limit');
    chunks.push(u8.subarray(pos, pos + len));
    totalLen += len;
    pos += len;
    if (bfinal) break;
  }
  var out = new Uint8Array(totalLen);
  var offset = 0;
  for (var i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return out;
}

function getRootScope() {
  return typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : {};
}

function getCodecImpl() {
  var root = getRootScope();
  if (root && root.__scCodec) return root.__scCodec;
  if (engineCodec && typeof engineCodec.encodeShareCode === 'function') return engineCodec;
  return null;
}

export function encodeShareCodeFallback(project, options) {
  var impl = getCodecImpl();
  if (impl && typeof impl.encodeShareCode === 'function') {
    return impl.encodeShareCode(project, options);
  }
  if (!project || typeof project !== 'object') {
    throw new Error('Invalid project for share code');
  }
  var opts = options || {};
  var copy = JSON.parse(JSON.stringify(project));
  if (opts.stripAssets) {
    copy.assets = [];
  }
  var jsonBytes = utf8Encode(JSON.stringify(copy));
  var compressed = deflateStoredRaw(jsonBytes);
  return SHARE_PREFIX + base64UrlEncode(compressed) + '.' + crc32Hex(jsonBytes);
}

export function decodeShareCodeFallback(codeStr, options) {
  var impl = getCodecImpl();
  if (impl && typeof impl.decodeShareCode === 'function') {
    try {
      return impl.decodeShareCode(codeStr, options);
    } catch (err) {
      if (err && err.key === 'share.err.checksum') {
        var ce = new Error('Share code CRC32 checksum mismatch');
        ce.key = err.key;
        throw ce;
      }
      throw err;
    }
  }
  if (typeof codeStr !== 'string') throw new Error('Share code must be a string');
  var trimmed = codeStr.trim();
  if (trimmed.length > CODEC_LIMITS.shareChars) throw new Error('Share code exceeds maximum length');
  var idx = trimmed.indexOf(SHARE_PREFIX);
  if (idx === -1) throw new Error('Missing SOUL1: prefix');
  var body = trimmed.slice(idx + SHARE_PREFIX.length).replace(/\s+/g, '');
  var dotIdx = body.lastIndexOf('.');
  var b64Part = dotIdx !== -1 ? body.slice(0, dotIdx) : body;
  var expectedCrc = dotIdx !== -1 ? body.slice(dotIdx + 1).toLowerCase() : '';
  var rawBytes = base64UrlDecode(b64Part);
  var jsonBytes = inflateStoredOrJsonRaw(rawBytes);
  if (expectedCrc && crc32Hex(jsonBytes) !== expectedCrc) {
    throw new Error('Share code CRC32 checksum mismatch');
  }
  var parsed = JSON.parse(utf8Decode(jsonBytes));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.scenes)) {
    throw new Error('Invalid SoulCode project structure');
  }
  return parsed;
}

export function zipFallback(entries) {
  var list = Array.isArray(entries)
    ? entries
    : Object.keys(entries || {}).map(function (name) { return { name: name, data: entries[name] }; });
  var impl = getCodecImpl();
  if (impl && typeof impl.zip === 'function') {
    return impl.zip(list);
  }
  if (list.length > CODEC_LIMITS.zipEntries) throw new Error('Too many ZIP entries');

  var localParts = [];
  var centralParts = [];
  var localOffset = 0;

  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    var nameBytes = utf8Encode(String(item.name || 'file'));
    var rawData = item.data;
    var dataBytes = typeof rawData === 'string'
      ? utf8Encode(rawData)
      : rawData instanceof Uint8Array
        ? rawData
        : new Uint8Array(rawData || 0);
    var crc = crc32(dataBytes);
    var size = dataBytes.length;

    var lfh = new Uint8Array(30 + nameBytes.length);
    var ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, 0, true); // Store method (0)
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    var cdh = new Uint8Array(46 + nameBytes.length);
    var cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, localOffset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, dataBytes);
    centralParts.push(cdh);
    localOffset += lfh.length + dataBytes.length;
  }

  var cdSize = 0;
  for (var c = 0; c < centralParts.length; c++) cdSize += centralParts[c].length;

  var eocd = new Uint8Array(22);
  var edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, list.length, true);
  edv.setUint16(10, list.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, localOffset, true);

  var totalBytes = localOffset + cdSize + 22;
  var out = new Uint8Array(totalBytes);
  var pos = 0;
  for (var l = 0; l < localParts.length; l++) {
    out.set(localParts[l], pos);
    pos += localParts[l].length;
  }
  for (var k = 0; k < centralParts.length; k++) {
    out.set(centralParts[k], pos);
    pos += centralParts[k].length;
  }
  out.set(eocd, pos);
  return out;
}

export function unzipFallback(zipBytes) {
  var impl = getCodecImpl();
  if (impl && typeof impl.unzip === 'function') {
    var u8In = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes || 0);
    var unpacked = impl.unzip(u8In);
    if (Array.isArray(unpacked)) {
      var mapOut = {};
      for (var m = 0; m < unpacked.length; m++) {
        mapOut[unpacked[m].name] = unpacked[m].data;
      }
      return mapOut;
    }
    return unpacked;
  }
  var u8 = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes || 0);
  var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  var files = {};
  var pos = 0;
  while (pos + 30 <= u8.length) {
    var sig = dv.getUint32(pos, true);
    if (sig !== 0x04034b50) break;
    var method = dv.getUint16(pos + 8, true);
    var compSize = dv.getUint32(pos + 18, true);
    var nameLen = dv.getUint16(pos + 26, true);
    var extraLen = dv.getUint16(pos + 28, true);
    var nameStart = pos + 30;
    var dataStart = nameStart + nameLen + extraLen;
    var name = utf8Decode(u8.subarray(nameStart, nameStart + nameLen));
    var rawSlice = u8.subarray(dataStart, dataStart + compSize);
    files[name] = method === 0 ? new Uint8Array(rawSlice) : inflateStoredOrJsonRaw(rawSlice);
    pos = dataStart + compSize;
  }
  return files;
}

export function executeWorkerTask(type, payload) {
  if (type === WORKER_RPC_TYPES.PING) {
    return { pong: true, ts: Date.now() };
  }
  if (type === WORKER_RPC_TYPES.CLAI_MESH) {
    var bytes = payload && payload.bytes ? payload.bytes : payload;
    var glbBytes = convertClaiBytesToGlb(bytes);
    return { glbBytes: glbBytes };
  }
  if (type === WORKER_RPC_TYPES.CODEC_ENCODE) {
    var proj = payload && payload.project ? payload.project : payload;
    var opts = (payload && payload.options) || {};
    return { code: encodeShareCodeFallback(proj, opts) };
  }
  if (type === WORKER_RPC_TYPES.CODEC_DECODE) {
    var codeStr = payload && payload.code ? payload.code : payload;
    return { project: decodeShareCodeFallback(codeStr) };
  }
  if (type === WORKER_RPC_TYPES.CODEC_ZIP) {
    var entries = payload && payload.entries ? payload.entries : payload;
    return { zipBytes: zipFallback(entries) };
  }
  if (type === WORKER_RPC_TYPES.CODEC_UNZIP) {
    var zBytes = payload && payload.bytes ? payload.bytes : payload;
    return { files: unzipFallback(zBytes) };
  }
  throw new Error('Unknown worker task type: ' + String(type));
}

// Install Dedicated Worker message handler when running inside a Worker global scope
if (
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof document === 'undefined'
) {
  self.onmessage = function (ev) {
    var data = (ev && ev.data) || {};
    var id = data.id;
    var type = data.type;
    try {
      var result = executeWorkerTask(type, data.payload);
      var transfer = [];
      if (result && result.glbBytes instanceof Uint8Array && result.glbBytes.buffer) {
        transfer.push(result.glbBytes.buffer);
      } else if (result && result.zipBytes instanceof Uint8Array && result.zipBytes.buffer) {
        transfer.push(result.zipBytes.buffer);
      }
      self.postMessage({ id: id, ok: true, type: type, result: result }, transfer);
    } catch (err) {
      self.postMessage({
        id: id,
        ok: false,
        type: type,
        error: (err && err.message) || String(err),
      });
    }
  };
}
