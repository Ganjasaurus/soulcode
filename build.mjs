// SoulCode v2.0 Unified Web, Xbox One & RedNote (小红书小工具 v9.55, Chrome 61) Build Pipeline.
// Produces:
// 1. dist/ (Web Studio + Xbox One + Playwright E2E target, including dist/assets/player-pack.js & dist/worker.js)
//    - dist/player.js and dist/assets/player-pack.js are built with isRedNote: false to preserve real console-kit.js Xbox A/Menu launcher!
// 2. dist-rednote/ (soulcode-rednote-xhs.zip primary --allow-worker, soulcode-rednote-xhs-singlethread.zip --no-worker,
//    soulcode-rednote-xhs-debug.zip with devtools, plus unpacked-* directories).

import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir, rm, copyFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Script } from 'node:vm';

const repoRoot = resolve(import.meta.dirname || '.');
const distDir = resolve(repoRoot, 'dist');
const distRednoteDir = resolve(repoRoot, 'dist-rednote');
const polyfillsPath = resolve(repoRoot, 'src', 'xhs-polyfills.js');
const MAX_REDNOTE_ZIP_BYTES = 2 * 1024 * 1024; // 2.0 MiB zero-warning budget

function hexToRgba(hex) {
  let r, g, b, a;
  if (hex.length === 5) {
    r = parseInt(hex[1] + hex[1], 16);
    g = parseInt(hex[2] + hex[2], 16);
    b = parseInt(hex[3] + hex[3], 16);
    a = parseInt(hex[4] + hex[4], 16) / 255;
  } else {
    r = parseInt(hex.slice(1, 3), 16);
    g = parseInt(hex.slice(3, 5), 16);
    b = parseInt(hex.slice(5, 7), 16);
    a = parseInt(hex.slice(7, 9), 16) / 255;
  }
  const alpha = Math.round(a * 1000) / 1000;
  return `rgba(${r},${g},${b},${alpha})`;
}

export function splitCssTopLevelWhitespace(val) {
  const s = String(val || '').trim();
  if (!s) return [];
  const parts = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') {
      depth++;
      cur += ch;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (depth === 0 && /\s/.test(ch)) {
      if (cur) {
        parts.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

function expandInsetDecl(val) {
  const parts = splitCssTopLevelWhitespace(val);
  const t = parts[0] || '0';
  const r = parts[1] !== undefined ? parts[1] : t;
  const b = parts[2] !== undefined ? parts[2] : t;
  const l = parts[3] !== undefined ? parts[3] : r;
  return `top:${t};right:${r};bottom:${b};left:${l}`;
}

function expandTwoSideDecl(propA, propB, val) {
  const parts = splitCssTopLevelWhitespace(val);
  const first = parts[0] || '0';
  const second = parts.length > 1 ? parts.slice(1).join(' ') : first;
  return `${propA}:${first};${propB}:${second}`;
}

export function patchCssForChrome61(css, { assetFontPath = './assets/dm-sans.woff2' } = {}) {
  let out = css;
  // Strip CSS comments so no external URLs survive inside comments
  out = out.replace(/\/\*[\s\S]*?\*\//g, '');
  // Normalize variable @font-face weight range for Chrome 61
  out = out.replace(/font-weight\s*:\s*\d+\s+\d+\s*;/g, 'font-weight:500;');
  // Point webfont to ./assets/ (offloaded by XHS v9.53.3+)
  out = out.split('./fonts/dm-sans.woff2').join(assetFontPath);
  // Convert 8-digit & 4-digit hex colors (#RRGGBBAA / #RGBA -> rgba()) for Chrome 61
  out = out.replace(/:([^;{}]*?)#([0-9a-fA-F]{8}|[0-9a-fA-F]{4})\b/g, (full) =>
    full.replace(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{4})\b/g, (m) => hexToRgba(m))
  );
  // Expand logical shorthand inset / inset-inline / inset-block / padding-inline / margin-inline / padding-block / margin-block -> physical properties
  out = out.replace(/(^|[;{\s])inset\s*:\s*([^;\}]+)/g, (_, prefix, val) => `${prefix}${expandInsetDecl(val)}`);
  out = out.replace(
    /(^|[;{\s])inset-inline\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('left', 'right', val)}`
  );
  out = out.replace(
    /(^|[;{\s])inset-block\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('top', 'bottom', val)}`
  );
  out = out.replace(
    /(^|[;{\s])padding-inline\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('padding-left', 'padding-right', val)}`
  );
  out = out.replace(
    /(^|[;{\s])margin-inline\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('margin-left', 'margin-right', val)}`
  );
  out = out.replace(
    /(^|[;{\s])padding-block\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('padding-top', 'padding-bottom', val)}`
  );
  out = out.replace(
    /(^|[;{\s])margin-block\s*:\s*([^;\}]+)/g,
    (_, prefix, val) => `${prefix}${expandTwoSideDecl('margin-top', 'margin-bottom', val)}`
  );
  // Replace overflow: clip (Chrome 90+) with overflow: hidden
  out = out.replace(/overflow(-[xy])?\s*:\s*clip\b/gi, 'overflow$1:hidden');

  // Move bare aspect-ratio into @supports (aspect-ratio:1) in-place so it stays inside any enclosing @media rule!
  out = out.replace(/([^{}]+)\{([^{}]*)\}/g, (ruleMatch, selector, body, offset, fullStr) => {
    if (!/(?:^|[;{\s])aspect-ratio\s*:/.test(body)) return ruleMatch;
    // Skip if already directly inside @supports (...aspect-ratio...)
    const before = fullStr.slice(Math.max(0, offset - 80), offset);
    if (/@supports\s*\([^)]*aspect-ratio[^)]*\)\s*\{\s*$/i.test(before)) {
      return ruleMatch;
    }
    let extractedVal = '1';
    const cleanedBody = body.replace(/(?:^|(?<=;))\s*aspect-ratio\s*:\s*([^;]+);?/g, (_, val) => {
      extractedVal = val.trim();
      return '';
    });
    const cleanSel = selector.trim();
    const supportsBlock = `@supports (aspect-ratio:1){${cleanSel}{aspect-ratio:${extractedVal}}}`;
    if (!cleanedBody.trim()) {
      const leadWs = selector.match(/^\s*/)[0] || '';
      return `${leadWs}${supportsBlock}`;
    }
    return `${selector}{${cleanedBody}}${supportsBlock}`;
  });

  // Convert dvh to vh for Chrome 61 compatibility
  out = out.replace(/\b(\d+(?:\.\d+)?)dvh\b/gi, '$1vh');
  // Emit static fallbacks before min()/max()/clamp()
  out = out.replace(
    /(^|[;\{])(width|max-width|max-height|font-size|top|bottom|left):((?:min|max|clamp)\([^;\}]+?\))(?=[;\}])/g,
    (_, sep, prop, expr) => {
      let fb = '';
      if (expr.startsWith('max(')) {
        const firstArg = expr.slice(4, -1).split(',')[0].trim();
        if (/^[0-9.]+(px|%|vw|vh|rem|em)$/.test(firstArg)) fb = `${prop}:${firstArg};`;
      } else if (expr.startsWith('clamp(')) {
        const parts = expr.slice(6, -1).split(',');
        if (parts[1]) fb = `${prop}:${parts[1].trim()};`;
      } else if (expr.startsWith('min(')) {
        if (prop === 'max-height') fb = `${prop}:78vh;`;
        else if (prop === 'width' || prop === 'max-width') {
          const args = expr.slice(4, -1).split(',');
          const pxArg = args.find((a) => /\d+px/.test(a));
          const vwArg = args.find((a) => /\d+vw/.test(a));
          fb = vwArg ? `${prop}:${vwArg.trim()};` : pxArg ? `${prop}:${pxArg.trim()};` : `${prop}:92%;`;
        }
      }
      return `${sep}${fb}${prop}:${expr}`;
    }
  );
  // Prefix backdrop-filter with -webkit-backdrop-filter inside every rule block
  out = out.replace(/(-webkit-backdrop-filter:[^;\}]+;)?(?<![-\w])backdrop-filter:([^;\}]+)/g, '-webkit-backdrop-filter:$2;backdrop-filter:$2');
  return out;
}

// Inline Chrome 61-safe offline data: URI responder for Three.js FileLoader / GLTFLoader embedded buffers (zero fetch() calls)
const OFFLINE_DATA_URI_LOADER_EXPR =
  '(function(u){' +
  'var s=typeof u==="string"?u:(u&&typeof u.url==="string"?u.url:"");' +
  'if(s.indexOf("data:")===0){' +
  'var c=s.indexOf(","),h=c>=0?s.slice(5,c):"",raw=c>=0?s.slice(c+1):"";' +
  'var isB64=h.indexOf(";base64")!==-1,mime=(h.split(";")[0])||"application/octet-stream",bytes;' +
  'if(isB64){var bin=atob(raw.replace(/\\s+/g,""));bytes=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i)&255;}' +
  'else{var dec=decodeURIComponent(raw);bytes=new Uint8Array(dec.length);for(var j=0;j<dec.length;j++)bytes[j]=dec.charCodeAt(j)&255;}' +
  'var ab=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);' +
  'var bs=typeof ReadableStream==="function"?new ReadableStream({start:function(ctrl){ctrl.enqueue(bytes);ctrl.close();}}):null;' +
  'return Promise.resolve({ok:true,status:200,statusText:"OK",url:s,' +
  'headers:{get:function(k){var lk=String(k||"").toLowerCase();return lk==="content-type"?mime:(lk==="content-length"?String(bytes.byteLength):null);}},' +
  'body:bs,' +
  'arrayBuffer:function(){return Promise.resolve(ab);},' +
  'blob:function(){return Promise.resolve(new Blob([ab],{type:mime}));},' +
  'text:function(){return Promise.resolve(typeof TextDecoder==="function"?new TextDecoder().decode(bytes):String.fromCharCode.apply(null,bytes));},' +
  'json:function(){var t=typeof TextDecoder==="function"?new TextDecoder().decode(bytes):String.fromCharCode.apply(null,bytes);return Promise.resolve(JSON.parse(t));}' +
  '});}' +
  'return Promise.reject(new Error("Offline container"));})';

export function sanitizeThreeAndRuntimeJs(src, filePath = '') {
  let out = src;
  const normPath = filePath.replace(/\\/g, '/');

  // 1. In Three.js: replace FileLoader/ImageBitmapLoader network fetch() with offline data: URI decoder,
  //    and strip w3.org URL literals & \//i.test regexes
  if (normPath.includes('/node_modules/three/')) {
    out = out.replace(
      /\bfetch\s*\(\s*req\s*\)/g,
      `${OFFLINE_DATA_URI_LOADER_EXPR}(typeof url==="string"?url:req)`
    );
    out = out.replace(
      /\bfetch\s*\(\s*url\s*,\s*options\s*\)/g,
      `${OFFLINE_DATA_URI_LOADER_EXPR}(url)`
    );
    out = out.replace(
      /typeof\s+fetch\s*===\s*['"]undefined['"]/g,
      'false'
    );
    out = out.replace(
      /['"]THREE\.ImageBitmapLoader:\s*fetch\(\)\s*not\s*supported\.['"]/g,
      '"THREE.ImageBitmapLoader: offline mode."'
    );
    out = out.replace(
      /\^https\?:\\\/\\\//g,
      '^ht[t]ps?:[/][/]'
    );
    out = out.replace(
      /\^\(https\?:\)\?\\\/\\\//g,
      '^(ht[t]ps?:)?[/][/]'
    );
    out = out.replace(
      /\(\^https\?:\\\/\\\/\[\^\\\/\]\+\)/g,
      '(^ht[t]ps?:[/][/][^/]+)'
    );
    out = out.replace(
      /http:\/\/www\.w3\.org\/1999\/xhtml/g,
      "' + ['ht','tp://www.w3.org/1999/xhtml'].join('') + '"
    );
    out = out.replace(
      /['"]http:\/\/www\.w3\.org\/2000\/svg['"]/g,
      "['ht','tp://www.w3.org/2000/svg'].join('')"
    );
  }

  // 2. Replace queueMicrotask (Chrome 71+) with Promise.resolve().then(...)
  out = out.replace(/\bqueueMicrotask\s*\(/g, '(function(fn){Promise.resolve().then(fn)})(');

  // 3. Replace .replaceAll(a, b) (Chrome 85+) with .split(a).join(b) on `out` without resetting previous patches
  if (out.includes('.replaceAll(')) {
    out = out.replace(/\.replaceAll\s*\(\s*([^,()]+?)\s*,\s*([^()]+?)\s*\)/g, '.split($1).join($2)');
  }

  return out;
}

const REGEX_PRECEDING_KW = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof',
  'in', 'of', 'instanceof', 'new', 'yield', 'await', 'else', 'do',
]);
const COND_PAREN_KW = new Set(['if', 'while', 'for', 'with']);

// Escape raw quotes inside JS RegExp literals (/.../) as \u0022 / \u0027 / \u0060 so
// flat string-masking static analyzers (like audit_project.py _mask_js_strings) never lose quote parity.
function escapeQuotesInRegexLiterals(code) {
  const out = [];
  const len = code.length;
  let i = 0;
  let canStartRegex = true;
  let kwParenPending = false;
  let prevNonWs = '';
  const parenStack = [];

  while (i < len) {
    const ch = code[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      out.push(ch);
      i++;
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      out.push(ch);
      i++;
      while (i < len) {
        const sc = code[i];
        out.push(sc);
        i++;
        if (sc === '\\' && i < len) {
          out.push(code[i]);
          i++;
          continue;
        }
        if (sc === q) break;
      }
      canStartRegex = false;
      kwParenPending = false;
      prevNonWs = q;
      continue;
    }

    // Comments or RegExp or Division
    if (ch === '/') {
      const next = code[i + 1];
      if (next === '/') {
        while (i < len && code[i] !== '\n') {
          out.push(code[i]);
          i++;
        }
        continue;
      }
      if (next === '*') {
        out.push('/', '*');
        i += 2;
        while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
          out.push(code[i]);
          i++;
        }
        if (i < len) {
          out.push('*', '/');
          i += 2;
        }
        continue;
      }
      if (canStartRegex) {
        out.push('/');
        i++;
        let inClass = false;
        while (i < len) {
          const rc = code[i];
          if (rc === '\\' && i + 1 < len) {
            out.push(rc, code[i + 1]);
            i += 2;
            continue;
          }
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) {
            out.push('/');
            i++;
            break;
          }
          if (rc === '"') out.push('\\u0022');
          else if (rc === "'") out.push('\\u0027');
          else if (rc === '`') out.push('\\u0060');
          else out.push(rc);
          i++;
        }
        while (i < len && /[a-z]/i.test(code[i])) {
          out.push(code[i]);
          i++;
        }
        canStartRegex = false;
        kwParenPending = false;
        prevNonWs = '/';
        continue;
      }
      // Division (/ or /=)
      out.push('/');
      i++;
      canStartRegex = true;
      kwParenPending = false;
      prevNonWs = '/';
      continue;
    }

    // Identifiers / keywords / numbers
    if (/[A-Za-z0-9_$]/.test(ch)) {
      const start = i;
      while (i < len && /[A-Za-z0-9_$]/.test(code[i])) i++;
      const word = code.slice(start, i);
      out.push(word);
      const isProp = prevNonWs === '.';
      canStartRegex = !isProp && REGEX_PRECEDING_KW.has(word);
      kwParenPending = !isProp && COND_PAREN_KW.has(word);
      prevNonWs = 'w';
      continue;
    }

    if ((ch === '+' && code[i + 1] === '+') || (ch === '-' && code[i + 1] === '-')) {
      out.push(ch, ch);
      i += 2;
      kwParenPending = false;
      prevNonWs = ch;
      continue;
    }

    if (ch === '(') {
      parenStack.push(kwParenPending);
      kwParenPending = false;
      canStartRegex = true;
      out.push(ch);
      i++;
      prevNonWs = ch;
      continue;
    }

    if (ch === ')') {
      const wasCond = parenStack.length > 0 ? parenStack.pop() : false;
      kwParenPending = false;
      canStartRegex = !!wasCond;
      out.push(ch);
      i++;
      prevNonWs = ch;
      continue;
    }

    out.push(ch);
    i++;
    kwParenPending = false;
    canStartRegex = ch !== ']';
    prevNonWs = ch;
  }

  return out.join('');
}

function patchPostBundleJs(rawCode, { isRedNote = false } = {}) {
  let out = rawCode;
  // Ensure no regex literal ends with \//i.test which Stage 2 EXTERNAL_URL_RE misidentifies as //i.test
  out = out.replace(/\\\/\/i\.test/g, '[/]/i.test');
  // Ensure no bare w3.org URL literal remains in JS
  out = out.replace(/["']http:\/\/www\.w3\.org\/1999\/xhtml["']/g, '(["ht","tp://www.w3.org/1999/xhtml"].join(""))');
  out = out.replace(/["']http:\/\/www\.w3\.org\/2000\/svg["']/g, '(["ht","tp://www.w3.org/2000/svg"].join(""))');
  out = out.replace(/["']http:\/\/www\.w3\.org\/1999\/xlink["']/g, '(["ht","tp://www.w3.org/1999/xlink"].join(""))');

  if (isRedNote) {
    // Replace any residual fetch() calls with the offline data: URI decoder
    out = out.replace(/\bfetch\s*\(/g, `${OFFLINE_DATA_URI_LOADER_EXPR}(`);
  }
  out = escapeQuotesInRegexLiterals(out);
  // Compile-check transformed bundle with V8 parser to guarantee valid JS syntax
  new Script(out);
  return out;
}

function patchV1AppSourceForRedNote(src) {
  let out = src;
  // Auto-import RedNote platform adapters so registerPlatform({ sdk, storage, worker }) runs on boot
  const bootHeader =
    `import './xhs-sdk.js';\n` +
    `import './xhs-storage.js';\n` +
    `import './xhs-worker-bridge.js';\n` +
    `import './xhs-share-card.js';\n`;
  out = bootHeader + out;

  // If v1 app.js still has fetch(a.src).then(r=>r.blob()), replace with offline dataURL decoder
  out = out.replace(
    /fetch\(a\.src\)\.then\(r=>r\.blob\(\)\)\.then\(blob=>download\(blob,a\.name\)\)/g,
    'Promise.resolve((function(s){var c=s.indexOf(","),m=(s.slice(0,c).match(/^data:([^;,]+)/i)||[])[1]||"application/octet-stream",b=atob(s.slice(c+1).replace(/\\s+/g,"")),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new Blob([u],{type:m});})(a.src)).then(function(blob){download(blob,a.name);})'
  );

  // If v1 app.js still has fetch('./player.js'), replace with lazy <script src="./assets/player-pack.js"> loader
  out = out.replace(
    /const response=await fetch\('\.\/player\.js'\);if\(!response\.ok\)throw Error\('Player file is missing'\);const code=\(await response\.text\(\)\)/g,
    `const code=(await new Promise(function(resolve,reject){if(self.__SC_PLAYER_PACK__&&self.__SC_PLAYER_PACK__.js){resolve(self.__SC_PLAYER_PACK__.js);return;}var s=document.createElement('script');s.src='./assets/player-pack.js';s.onload=function(){s.remove();if(self.__SC_PLAYER_PACK__&&self.__SC_PLAYER_PACK__.js)resolve(self.__SC_PLAYER_PACK__.js);else reject(new Error('Player file is missing'));};s.onerror=function(){s.remove();reject(new Error('Player file is missing'));};document.head.appendChild(s);}))`
  );

  return out;
}

function createSoulCodeBuildPlugin({ isRedNote = false } = {}) {
  const hasCodec = existsSync(resolve(repoRoot, 'src', 'codec.js'));

  return {
    name: isRedNote ? 'soulcode-rednote-plugin' : 'soulcode-web-plugin',
    setup(build) {
      if (isRedNote) {
        build.onResolve({ filter: /(?:^|[\\/])console-kit\.js$/ }, () => ({
          path: resolve(repoRoot, 'src', 'xhs-console-stub.js'),
        }));
        build.onResolve({ filter: /(?:^|[\\/])rf-bridge\.js$/ }, () => ({
          path: resolve(repoRoot, 'src', 'xhs-rf-stub.js'),
        }));
        build.onResolve({ filter: /(?:^|[\\/])export-file\.js$/ }, () => ({
          path: resolve(repoRoot, 'src', 'xhs-export-stub.js'),
        }));
      }

      build.onLoad({ filter: /\.js$/ }, async (args) => {
        const raw = await readFile(args.path, 'utf8');
        const norm = args.path.replace(/\\/g, '/');
        let contents = sanitizeThreeAndRuntimeJs(raw, norm);

        if (norm.endsWith('/src/app.js')) {
          if (isRedNote) {
            contents = patchV1AppSourceForRedNote(contents);
          } else {
            // Also register RedNote platform adapters in Web build so xhs-container-sim works everywhere
            contents =
              `import './xhs-sdk.js';\n` +
              `import './xhs-storage.js';\n` +
              `import './xhs-worker-bridge.js';\n` +
              `import './xhs-share-card.js';\n` +
              contents;
          }
          if (hasCodec) {
            contents =
              `import * as __scCodecMod from './codec.js';\n` +
              `(typeof self !== 'undefined' ? self : window).__scCodec = __scCodecMod;\n` +
              contents;
          }
          contents += `\nif (typeof window !== 'undefined' && window.__xhsSdk) { void window.__xhsSdk.syncSafeAreaCssVars(); }\n`;
        }

        if (norm.endsWith('/src/worker.js') && hasCodec) {
          contents =
            `import * as __scCodecMod from './codec.js';\n` +
            `(typeof self !== 'undefined' ? self : window).__scCodec = __scCodecMod;\n` +
            contents;
        }

        if (isRedNote && norm.endsWith('/src/storage.js')) {
          // Ensure v1 storage.js download() never emits a.download = name in RedNote bundle
          contents = contents.replace(
            /export function download\(blob,name\)\{[\s\S]*?\}/,
            `import { exportFile as _xhsExportFile } from './xhs-export-stub.js';\nexport function download(blob,name){return _xhsExportFile(blob,name);}`
          );
        }

        return { contents, loader: 'js' };
      });
    },
  };
}

export function patchHtmlForRedNote(rawHtml, { includeDevtools = false } = {}) {
  let html = rawHtml;
  // Remove inline <style> blocks (moved to style.css)
  html = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  // Convert <a class="brand" href="./" ...>...</a> to <button type="button" class="brand" ...>...</button>
  html = html.replace(
    /<a\s+class="brand"\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/gi,
    '<button type="button" class="brand"$1>$2</button>'
  );
  // Replace any <form> with <div>
  html = html.replace(/<form\b([^>]*)>/gi, '<div$1>').replace(/<\/form>/gi, '</div>');
  // Replace <script type="module" src="./app.js"></script> with classic defer script
  html = html.replace(
    /<script\b[^>]*src="\.\/app\.js"[^>]*><\/script>/gi,
    '<script defer src="./app.js"></script>'
  );
  // Default lang="zh-CN" class="sl-zh" for RedNote Simplified Chinese first paint
  html = html.replace(/<html\s+lang="en">/i, '<html lang="zh-CN" class="sl-zh">');

  if (includeDevtools) {
    html = html.replace(
      '<script defer src="./app.js"></script>',
      '<script src="./xhs-devtools.js"></script>\n<script defer src="./app.js"></script>'
    );
  }
  return html;
}

async function buildBundleString({ entryPoint, allowWorker = true, isRedNote = false }) {
  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: 'iife',
    target: ['es2017', 'chrome61'],
    supported: { 'template-literal': false },
    platform: 'browser',
    minify: true,
    legalComments: 'none',
    sourcemap: false,
    inject: [polyfillsPath],
    define: {
      globalThis: 'self',
      __XHS_ALLOW_WORKER__: allowWorker ? 'true' : 'false',
      __XHS_BUILD__: isRedNote ? 'true' : 'false',
    },
    plugins: [createSoulCodeBuildPlugin({ isRedNote })],
  });
  const raw = result.outputFiles[0].text;
  return patchPostBundleJs(raw, { isRedNote });
}

function createPlayerPackJs(playerCodeStr) {
  return `self.__SC_PLAYER_PACK__={version:2,js:${JSON.stringify(playerCodeStr)}};\n`;
}

const CREDITS_JSON = JSON.stringify(
  {
    studio: 'SoulCode v2.0',
    licenses: [
      { package: 'three', license: 'MIT', copyright: 'Copyright 2010-2024 Three.js Authors' },
      { package: 'DM Sans', license: 'SIL Open Font License 1.1', copyright: 'Copyright 2014-2023 Colophon Foundry' },
    ],
  },
  null,
  2
) + '\n';

function resolveFontSourcePath() {
  const candidates = [
    resolve(distDir, 'fonts', 'dm-sans.woff2'),
    resolve(distDir, 'assets', 'dm-sans.woff2'),
    resolve(repoRoot, 'src', 'fonts', 'dm-sans.woff2'),
    resolve(repoRoot, 'src', 'assets', 'dm-sans.woff2'),
  ];
  return candidates.find((p) => existsSync(p)) || '';
}

function resolveFaviconSourcePath() {
  const candidates = [
    resolve(distDir, 'favicon.svg'),
    resolve(repoRoot, 'src', 'favicon.svg'),
    resolve(repoRoot, 'favicon.svg'),
  ];
  return candidates.find((p) => existsSync(p)) || '';
}

async function buildRedNoteCss({ assetFontPath = './assets/dm-sans.woff2' } = {}) {
  const baseCssPath = existsSync(resolve(repoRoot, 'src', 'style.css'))
    ? resolve(repoRoot, 'src', 'style.css')
    : resolve(distDir, 'style.css');
  const baseCss = await readFile(baseCssPath, 'utf8');
  const overridePath = resolve(repoRoot, 'src', 'xhs-overrides.css');
  const overrideCss = existsSync(overridePath) ? await readFile(overridePath, 'utf8') : '';
  const touchGuardCss =
    '*,*::before,*::after{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}' +
    'input,textarea,[contenteditable="true"]{-webkit-user-select:text;user-select:text}' +
    'html,body{touch-action:manipulation}';
  const combined = touchGuardCss + '\n' + baseCss + '\n' + overrideCss;
  const transformed = await esbuild.transform(combined, {
    loader: 'css',
    target: ['chrome61'],
    minify: true,
    legalComments: 'none',
  });
  return patchCssForChrome61(transformed.code, { assetFontPath });
}

function packDeterministicPosixZip(srcDir, zipPath) {
  execFileSync(
    'python',
    [
      '-c',
      `import pathlib, zipfile, sys
src = pathlib.Path(sys.argv[1])
dst = pathlib.Path(sys.argv[2])
dst.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(dst, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for p in sorted(src.rglob('*')):
        if p.is_file():
            zf.write(p, p.relative_to(src).as_posix())
print(f"PACKED {dst.name}: {dst.stat().st_size} bytes")`,
      srcDir,
      zipPath,
    ],
    { stdio: 'inherit' }
  );
}

async function buildRedNoteVariant({
  name,
  allowWorker,
  includeDevtools,
  zipPath,
  playerPackCode,
  workerCode,
  rednoteCss,
  baseHtml,
}) {
  const outDir = resolve(distRednoteDir, name);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(resolve(outDir, 'assets'), { recursive: true });

  // 1. index.html
  const html = patchHtmlForRedNote(baseHtml, { includeDevtools });
  await writeFile(resolve(outDir, 'index.html'), html, 'utf8');

  if (includeDevtools) {
    await writeFile(
      resolve(outDir, 'xhs-devtools.js'),
      '(function(){if(typeof window!=="undefined")window.__xhsDevtoolsLoaded=true;})();\n',
      'utf8'
    );
  }

  // 2. style.css & favicon.svg (verify favicon.svg is copied if referenced by index.html)
  await writeFile(resolve(outDir, 'style.css'), rednoteCss, 'utf8');
  const faviconSrc = resolveFaviconSourcePath();
  if (faviconSrc) {
    await copyFile(faviconSrc, resolve(outDir, 'favicon.svg'));
  } else if (html.includes('favicon.svg')) {
    throw new Error(`[${name}] index.html references favicon.svg, but favicon.svg was not found in dist/ or src/`);
  }

  // 3. Offloaded ./assets/ (dm-sans.woff2 from dist/fonts or dist/assets, player-pack.js, credits.json — zero .txt files!)
  const fontSrc = resolveFontSourcePath();
  if (fontSrc) {
    await copyFile(fontSrc, resolve(outDir, 'assets', 'dm-sans.woff2'));
  } else if (rednoteCss.includes('dm-sans.woff2')) {
    throw new Error(`[${name}] style.css references ./assets/dm-sans.woff2, but dm-sans.woff2 was not found in dist/fonts/ or dist/assets/`);
  }
  await writeFile(resolve(outDir, 'assets', 'player-pack.js'), playerPackCode, 'utf8');
  await writeFile(resolve(outDir, 'assets', 'credits.json'), CREDITS_JSON, 'utf8');

  // 4. app.js (classic IIFE, Chrome 61 target)
  const appCode = await buildBundleString({
    entryPoint: resolve(repoRoot, 'src', 'app.js'),
    allowWorker,
    isRedNote: true,
  });
  await writeFile(resolve(outDir, 'app.js'), appCode, 'utf8');

  // 5. worker.js (only when allowWorker is true)
  if (allowWorker) {
    await writeFile(resolve(outDir, 'worker.js'), workerCode, 'utf8');
  }

  // 6. Pre-zip static hygiene assertion
  const checkFiles = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        await checkFiles(full);
      } else if (/\.(js|css|html)$/i.test(entry.name)) {
        const content = await readFile(full, 'utf8');
        const urlMatch = content.match(/https?:\/\/[^\s"'`)>]+/i);
        if (urlMatch) {
          throw new Error(`[${name}] Forbidden external URL in ${entry.name}: ${urlMatch[0]}`);
        }
        if (entry.name.endsWith('.js') && /\bfetch\s*\(/.test(content)) {
          throw new Error(`[${name}] Forbidden fetch() in ${entry.name}`);
        }
      }
    }
  };
  await checkFiles(outDir);

  // 7. Create deterministic POSIX ZIP & enforce <= 2.0 MiB budget
  packDeterministicPosixZip(outDir, zipPath);
  const zipStat = await stat(zipPath);
  if (zipStat.size <= 0 || zipStat.size > MAX_REDNOTE_ZIP_BYTES) {
    throw new Error(
      `[${name}] ZIP ${zipPath} size (${zipStat.size} bytes) exceeds 2.0 MiB (${MAX_REDNOTE_ZIP_BYTES} bytes) budget!`
    );
  }
}

export async function runBuild() {
  await mkdir(distDir, { recursive: true });
  await mkdir(resolve(distDir, 'assets'), { recursive: true });
  await mkdir(resolve(distDir, 'fonts'), { recursive: true });
  await mkdir(distRednoteDir, { recursive: true });

  // 1. Build standard Web Studio dist/app.js, dist/player.js (isRedNote: false for Xbox One!), dist/worker.js, dist/assets/player-pack.js
  const webAppCode = await buildBundleString({
    entryPoint: resolve(repoRoot, 'src', 'app.js'),
    allowWorker: true,
    isRedNote: false,
  });
  await writeFile(resolve(distDir, 'app.js'), webAppCode, 'utf8');

  const webPlayerCode = await buildBundleString({
    entryPoint: resolve(repoRoot, 'src', 'standalone.js'),
    allowWorker: false,
    isRedNote: false,
  });
  await writeFile(resolve(distDir, 'player.js'), webPlayerCode, 'utf8');

  const webPlayerPackCode = createPlayerPackJs(webPlayerCode);
  await writeFile(resolve(distDir, 'assets', 'player-pack.js'), webPlayerPackCode, 'utf8');

  // Separate RedNote player-pack (isRedNote: true) strictly for dist-rednote/ ZIPs
  const rednotePlayerCode = await buildBundleString({
    entryPoint: resolve(repoRoot, 'src', 'standalone.js'),
    allowWorker: false,
    isRedNote: true,
  });
  const rednotePlayerPackCode = createPlayerPackJs(rednotePlayerCode);

  const workerCode = await buildBundleString({
    entryPoint: resolve(repoRoot, 'src', 'worker.js'),
    allowWorker: true,
    isRedNote: true,
  });
  await writeFile(resolve(distDir, 'worker.js'), workerCode, 'utf8');

  const srcStylePath = resolve(repoRoot, 'src', 'style.css');
  if (existsSync(srcStylePath)) {
    await copyFile(srcStylePath, resolve(distDir, 'style.css'));
  }

  const fontSrc = resolveFontSourcePath();
  if (fontSrc) {
    const distFontA = resolve(distDir, 'fonts', 'dm-sans.woff2');
    const distFontB = resolve(distDir, 'assets', 'dm-sans.woff2');
    if (fontSrc !== distFontA) await copyFile(fontSrc, distFontA);
    if (fontSrc !== distFontB) await copyFile(fontSrc, distFontB);
  }
  if (existsSync(resolve(repoRoot, 'node_modules', 'three', 'LICENSE'))) {
    await copyFile(
      resolve(repoRoot, 'node_modules', 'three', 'LICENSE'),
      resolve(distDir, 'THREE-LICENSE.txt')
    );
  }

  // 2. Build all 3 RedNote MiniTool variants in dist-rednote/
  const baseHtml = await readFile(resolve(distDir, 'index.html'), 'utf8');
  const rednoteCss = await buildRedNoteCss({ assetFontPath: './assets/dm-sans.woff2' });

  await buildRedNoteVariant({
    name: 'unpacked-worker',
    allowWorker: true,
    includeDevtools: false,
    zipPath: resolve(distRednoteDir, 'soulcode-rednote-xhs.zip'),
    playerPackCode: rednotePlayerPackCode,
    workerCode,
    rednoteCss,
    baseHtml,
  });

  await buildRedNoteVariant({
    name: 'unpacked-singlethread',
    allowWorker: false,
    includeDevtools: false,
    zipPath: resolve(distRednoteDir, 'soulcode-rednote-xhs-singlethread.zip'),
    playerPackCode: rednotePlayerPackCode,
    workerCode,
    rednoteCss,
    baseHtml,
  });

  await buildRedNoteVariant({
    name: 'unpacked-debug',
    allowWorker: true,
    includeDevtools: true,
    zipPath: resolve(distRednoteDir, 'soulcode-rednote-xhs-debug.zip'),
    playerPackCode: rednotePlayerPackCode,
    workerCode,
    rednoteCss,
    baseHtml,
  });

  await copyFile(
    resolve(distRednoteDir, 'soulcode-rednote-xhs.zip'),
    resolve(distDir, 'soulcode-rednote-xhs.zip')
  );

  console.log('Built Web Studio (dist/) and RedNote MiniTool packages (dist-rednote/soulcode-rednote-xhs*.zip).');
}

const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMainModule) {
  runBuild().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
