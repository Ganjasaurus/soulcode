// Export dialog + file/asset/app exports, extracted from the studio monolith.
// createExporter(api) -> { showExport, exportGame, exportAsset, slug }. Pure helpers are exported for tests.
// Files reach the user only through exportFile(blob, name); the player source comes from the lazy pack.
import {exportGroupToGLB} from '../renderer.js';
import {renderVoxel2dThumb} from '../models3d.js';
import {RF_APPS, sendToRfApp} from '../rf-bridge.js';
import * as artMod from '../art.js';
import {exportFile, copyText} from '../export-file.js';
import {loadPlayerPack} from './pack-loader.js';
import {encodeShareCode, decodeShareCode} from '../codec.js';
import {validateProject} from '../model.js';
import {getPlatform} from '../contracts.js';

const ART_CANVAS_KEY = 'artCanvas';

// ---------------------------------------------------------------- pure helpers
export function slug(s) {
  return String(s === undefined || s === null ? '' : s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '') || 'my-game';
}

export function dataUrlToUint8(src) {
  const comma = src.indexOf(',');
  const b64 = (comma >= 0 ? src.slice(comma + 1) : src).replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function dataUrlMime(src, fallback) {
  const comma = src.indexOf(',');
  const header = comma >= 0 ? src.slice(0, comma) : '';
  const m = header.match(/^data:([^;,]+)/i);
  return m ? m[1] : (fallback || 'application/octet-stream');
}

// data URL -> Blob without any network API (atob -> Uint8Array -> Blob).
export function dataUrlToBlob(src, fallbackMime) {
  const bytes = dataUrlToUint8(src);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Blob([ab], {type: dataUrlMime(src, fallbackMime)});
}

export function audioExt(mime) {
  return /wav/i.test(mime) ? 'wav' : /ogg/i.test(mime) ? 'ogg' : /mp4|m4a/i.test(mime) ? 'm4a' : 'mp3';
}

export function audioFileName(name, mime) {
  return /\.[a-z0-9]{2,4}$/i.test(name) ? name : slug(name) + '.' + audioExt(mime);
}

export function isGlbBytes(raw) {
  return raw.length >= 4 && raw[0] === 0x67 && raw[1] === 0x6c && raw[2] === 0x54 && raw[3] === 0x46;
}

// The standalone game page. Chrome-61-safe CSS, no absolute URLs, no forms; text follows the current language.
export function buildGameHtml(opts) {
  const t = opts.t, esc = opts.esc || artMod.esc, project = opts.project;
  const code = String(opts.code).replace(/<\/script/gi, '<\\/script');
  const data = JSON.stringify(project).replace(/</g, '\\u003c');
  const name = esc(project.name);
  const css = '*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;font-family:system-ui;color:#e5f7ff;background:#101e28}'
    + '#game{position:absolute;top:0;right:0;bottom:0;left:0;background:radial-gradient(ellipse,#27444d,#101b26);touch-action:none}'
    + 'canvas{display:block;width:100%;height:100%}'
    + '#start-screen{position:fixed;top:0;right:0;bottom:0;left:0;z-index:50;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 40%,#234557,#0f1b28)}'
    + '#start-screen[hidden]{display:none}.welcome{max-width:480px;text-align:center;padding:32px}.welcome .spark{font-size:64px;color:#74e4ff}'
    + '.welcome h1{font-size:44px;letter-spacing:-2px;margin:20px 0}.welcome p{color:#a0bdcc;font-size:14px;line-height:1.7}'
    + 'button{cursor:pointer;background:#64dff4;border:0;border-radius:12px;color:#153c4b;font:700 16px system-ui;padding:14px 35px}'
    + '#mute-game{position:fixed;right:20px;bottom:14px;padding:7px 10px;background:rgba(25,55,68,.79);color:#abd9e8;font-size:10px;z-index:30}'
    + '.credit{position:absolute;left:20px;bottom:18px;color:#7092a8;font-size:10px;z-index:20}'
    + '.scene-fade canvas{animation:fade .7s}.scene-slide canvas{animation:slide .7s}'
    + '@keyframes fade{from{opacity:0}to{opacity:1}}@keyframes slide{from{opacity:0;transform:translateX(50px)}to{opacity:1;transform:none}}';
  return '<!doctype html><html lang="' + esc(t('export.html.lang')) + '"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(t('export.html.title', {name: project.name})) + '</title><style>' + css + '</style></head>'
    + '<body><main id="game"></main><div id="start-screen"><div class="welcome"><span class="spark">✦</span>'
    + '<h1 id="game-name">' + name + '</h1><p>' + esc(t('export.html.tagline')) + '</p>'
    + '<button id="start-play">' + esc(t('export.html.play')) + '</button>'
    + '<p>' + esc(t('export.html.keys')) + '<br>' + esc(t('export.html.touch')) + '</p></div></div>'
    + '<span class="credit">' + esc(t('export.html.credit')) + '</span>'
    + '<button id="mute-game" data-on="' + esc(t('export.html.sound.on')) + '" data-off="' + esc(t('export.html.sound.off')) + '">' + esc(t(project.sound ? 'export.html.sound.on' : 'export.html.sound.off')) + '</button>'
    + '<script type="application/json" id="soulcode-project">' + data + '</script>'
    + '<script>' + code + '</script></body></html>';
}

function loadImage(src) {
  return new Promise(function (resolve, reject) {
    const im = new Image();
    im.onload = function () { resolve(im); };
    im.onerror = function () { reject(new Error('image')); };
    im.src = src;
  });
}

function canvasToBlob(c) {
  return new Promise(function (resolve, reject) {
    const viaUrl = function () {
      try { resolve(dataUrlToBlob(c.toDataURL('image/png'), 'image/png')); } catch (e) { reject(e); }
    };
    if (typeof c.toBlob !== 'function') { viaUrl(); return; }
    c.toBlob(function (blob) { if (blob) resolve(blob); else viaUrl(); }, 'image/png');
  });
}

function drawToCanvas(im, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c;
}

// Fallback used only when art.js has no artCanvas(): rasterize the SVG art through an object URL image.
async function svgArtToCanvas(kind, color, size) {
  const url = URL.createObjectURL(new Blob([artMod.art(kind, color)], {type: 'image/svg+xml'}));
  try {
    const im = await loadImage(url);
    return drawToCanvas(im, size, size);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function artToCanvas(kind, color, size) {
  const fn = artMod[ART_CANVAS_KEY];
  if (typeof fn === 'function') {
    const c = fn(kind, color, size);
    if (c) return c;
  }
  return svgArtToCanvas(kind, color, size);
}

export function createExporter(api) {
  const t = api.t, toast = api.toast;
  const sendPack = api.sendToRfApp || sendToRfApp;

  const saveFile = function (blob, name) {
    return Promise.resolve(exportFile(blob, name)).then(function (res) {
      if (res && res.ok === false) {
        throw new Error((res && res.error) || 'export failed');
      }
      return res;
    });
  };

  async function captureScreenshotPayload() {
    const renderer = api.getRenderer(), project = api.getProject();
    let src;
    if (typeof renderer.captureFrame === 'function') {
      src = renderer.captureFrame();
    } else {
      renderer.draw(api.getScene().objects, performance.now() / 1000);
      src = renderer.canvas;
    }
    const c = document.createElement('canvas');
    c.width = Math.max(1, (src && src.width) || 800);
    c.height = Math.max(1, (src && src.height) || 600);
    const ct = c.getContext('2d');
    ct.fillStyle = '#14222b';
    ct.fillRect(0, 0, c.width, c.height);
    if (src) ct.drawImage(src, 0, 0, c.width, c.height);
    const blob = await canvasToBlob(c);
    return {blob: blob, mime: 'image/png', name: slug(project.name) + '-screenshot.png'};
  }

  async function selectedArtPayload(o) {
    const project = api.getProject();
    const asset = o.assetId ? project.assets.find(function (a) { return a.id === o.assetId; }) : null;
    let canvas;
    if (o.kind === 'image') {
      const im = await loadImage((asset && asset.src) || '');
      canvas = drawToCanvas(im, im.naturalWidth, im.naturalHeight);
    } else if ((o.kind === 'model' || o.kind === 'creature' || o.kind === 'voxel') && asset && asset.thumb) {
      canvas = drawToCanvas(await loadImage(asset.thumb), 512, 512);
    } else if (o.kind === 'voxel' && asset && asset.voxel) {
      canvas = renderVoxel2dThumb(asset.voxel, 512) || (await artToCanvas(o.kind, o.color, 512));
    } else {
      canvas = await artToCanvas(o.kind, o.color, 512);
    }
    const blob = await canvasToBlob(canvas);
    return {blob: blob, mime: 'image/png', name: slug(o.name) + '.png'};
  }

  function selectedModelPayload(o) {
    const project = api.getProject();
    const asset = project.assets.find(function (a) { return a.id === o.assetId && a.kind === 'model'; });
    if (!asset) throw new Error(t('export.err.model'));
    const raw = dataUrlToUint8(asset.src);
    const renderer = api.getRenderer();
    const out = isGlbBytes(raw) ? raw : (exportGroupToGLB(renderer.meshes.get(o.id)) || raw);
    const bytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    return {blob: new Blob([bytes], {type: 'model/gltf-binary'}), bytes: bytes, mime: 'model/gltf-binary', name: slug(o.name) + '.glb'};
  }

  function audioPayload(audioAsset) {
    const mime = dataUrlMime(audioAsset.src, 'audio/mpeg');
    const bytes = dataUrlToUint8(audioAsset.src);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return {blob: new Blob([ab], {type: mime}), bytes: ab, mime: mime, name: audioFileName(audioAsset.name, mime)};
  }

  function showExport() {
    const project = api.getProject(), sel = api.getSelected(), esc = api.esc, icon = api.icon, $ = api.$, $$ = api.$$;
    const selModelAsset = sel && sel.kind === 'model' ? project.assets.find(function (a) { return a.id === sel.assetId && a.kind === 'model'; }) : null;
    const activeAudio = (sel && sel.soundId && project.assets.find(function (a) { return a.id === sel.soundId && a.kind === 'audio'; }))
      || (project.music && project.assets.find(function (a) { return a.id === project.music && a.kind === 'audio'; }))
      || project.assets.find(function (a) { return a.kind === 'audio'; }) || null;
    const chip = function (attr, id) {
      return '<button type="button" class="send-chip" ' + attr + '="' + id + '">' + icon('sparkles') + esc((RF_APPS[id] && RF_APPS[id].name) || id) + ' →</button>';
    };
    const chips = function (attr, ids) { return ids.map(function (id) { return chip(attr, id); }).join(''); };
    const group = function (label, inner) {
      return '<div class="send-bridge-group"><span class="send-bridge-label">' + label + '</span><div class="send-bridge-chips">' + inner + '</div></div>';
    };
    const card = function (id, ic, title, note) {
      return '<button class="export-card" id="' + id + '">' + icon(ic) + '<span><strong>' + title + '</strong><small>' + note + '</small></span>' + icon('chevron', 'chev') + '</button>';
    };
    let shareCode = '';
    try {
      shareCode = encodeShareCode(project);
    } catch (e) {
      try { shareCode = encodeShareCode(project, {stripAssets: true}); } catch (e2) { shareCode = ''; }
    }
    const hasRfApps = Object.keys(RF_APPS).length > 0;
    const inXhs = getPlatform().sdk && typeof getPlatform().sdk.isXhsEnv === 'function' && getPlatform().sdk.isXhsEnv();
    const html = '<h2>' + esc(t('export.title')) + '</h2><p class="subtitle">' + esc(t('export.subtitle')) + '</p>'
      + card('export-share-card', 'sparkles', esc(t('export.card.poster')), esc(t('export.card.poster.note')))
      + card('export-html', 'gamepad', esc(t('export.card.game')), esc(t('export.card.game.l1')) + '<br>' + esc(t('export.card.game.l2')))
      + card('export-project', 'folder', esc(t('export.card.project')), esc(t('export.card.project.note')))
      + (sel ? card('export-asset', 'image', esc(t('export.card.asset', {name: sel.name})), esc(t('export.card.asset.note'))) : '')
      + '<div class="send-bridge-section"><div class="section-label">' + esc(t('export.code.label')) + '</div>'
      + '<textarea id="export-share-code" class="text-input" rows="2" readonly aria-label="' + esc(t('export.code.label')) + '">' + esc(shareCode) + '</textarea>'
      + '<div class="inline-row" style="margin-top:8px"><button type="button" class="button" id="export-copy-code">' + esc(t('export.code.copy')) + '</button>'
      + (!inXhs ? '<button type="button" class="button" id="export-copy-link">' + esc(t('export.code.copyLink')) + '</button>' : '')
      + '</div>'
      + '<div class="inline-row" style="margin-top:8px"><input id="import-share-code-input" class="text-input" placeholder="' + esc(t('export.code.placeholder')) + '" aria-label="' + esc(t('export.code.placeholder')) + '"><button type="button" class="button" id="import-share-code-btn">' + esc(t('export.code.load')) + '</button></div></div>'
      + (hasRfApps
        ? '<div class="send-bridge-section"><div class="section-label">' + esc(t('export.send.label')) + '</div>'
          + group(esc(t('export.send.screenshot')), chips('data-send-screenshot', ['fotoe', 'ripperclip', 'littleloop']))
          + (sel ? group(esc(t('export.send.sprite', {name: sel.name})), chips('data-send-sprite', ['fotoe', 'flipbook', 'zaypen', 'masque', 'ripperclip'])) : '')
          + (selModelAsset ? group(esc(t('export.send.model', {name: sel.name})), chip('data-send-model', 'masque')) : '')
          + (activeAudio ? group(esc(t('export.send.audio', {name: activeAudio.name})), chips('data-send-audio', ['ripperclip', 'flipbook', 'glyphnote'])) : '')
          + '</div>'
        : '')
      + '<p class="dialog-note">' + esc(t('export.note')) + '</p>';
    api.showModal(t('export.eyebrow'), html);
    const shareCardBtn = $('#export-share-card');
    if (shareCardBtn) {
      shareCardBtn.onclick = function () {
        const sdk = getPlatform().sdk;
        if (sdk && typeof sdk.openShareCardModal === 'function') {
          if (api.closeModal) api.closeModal();
          const curScene = api.getScene();
          const sIdx = Math.max(0, project.scenes.indexOf(curScene));
          sdk.openShareCardModal({
            project: project,
            renderer: api.getRenderer(),
            sceneIndex: sIdx,
            lang: t('export.html.lang'),
            toast: toast,
            onImportProject: function (raw) {
              return activateImportedShareProjectLocal(raw);
            },
          });
        }
      };
    }
    const shareCodeEl = $('#export-share-code');
    if (shareCodeEl) {
      shareCodeEl.onclick = function () { try { shareCodeEl.select(); } catch (e) {} };
    }
    const copyCodeBtn = $('#export-copy-code');
    if (copyCodeBtn) {
      copyCodeBtn.onclick = function () {
        if (shareCodeEl) { try { shareCodeEl.select(); } catch (e) {} }
        void copyText(shareCode).then(function (r) {
          toast(r && r.ok ? t('export.code.copied') : t('export.err.asset'));
        });
      };
    }
    const copyLinkBtn = $('#export-copy-link');
    if (copyLinkBtn) {
      copyLinkBtn.onclick = function () {
        if (typeof window === 'undefined' || !window.location) return;
        const base = String(window.location.href || '').split('#')[0].split('?')[0];
        const link = shareCode ? base + '#play=' + encodeURIComponent(shareCode) : base;
        void copyText(link).then(function (r) {
          toast(r && r.ok ? t('export.code.linkCopied') : t('export.err.asset'));
        });
      };
    }
    const loadCodeBtn = $('#import-share-code-btn');
    if (loadCodeBtn) {
      loadCodeBtn.onclick = function () {
        const inp = $('#import-share-code-input');
        const raw = inp ? inp.value.trim() : '';
        if (!raw) return;
        void importShareCodeLocal(raw);
      };
    }
    $('#export-project').onclick = function () {
      const p = api.getProject();
      saveFile(new Blob([JSON.stringify(p, null, 2)], {type: 'application/json'}), slug(p.name) + '.soulcode')
        .then(function () { toast(t('export.project.done')); })
        .catch(function () { toast(t('export.err.file')); });
    };
    $('#export-html').onclick = exportGame;
    if ($('#export-asset')) $('#export-asset').onclick = exportAsset;
    $$('[data-send-screenshot]').forEach(function (b) {
      b.onclick = function () { void sendPack({from: 'soulcode', to: b.dataset.sendScreenshot, kind: 'image', role: 'screenshot', producePayload: function () { return captureScreenshotPayload(); }, onStatus: toast}); };
    });
    $$('[data-send-sprite]').forEach(function (b) {
      b.onclick = function () { if (!sel) return; void sendPack({from: 'soulcode', to: b.dataset.sendSprite, kind: 'image', role: 'sprite', producePayload: function () { return selectedArtPayload(sel); }, onStatus: toast}); };
    });
    $$('[data-send-model]').forEach(function (b) {
      b.onclick = function () { if (!sel || !selModelAsset) return; void sendPack({from: 'soulcode', to: b.dataset.sendModel, kind: 'model3d', role: 'avatar', producePayload: function () { return selectedModelPayload(sel); }, onStatus: toast}); };
    });
    $$('[data-send-audio]').forEach(function (b) {
      b.onclick = function () { if (!activeAudio) return; void sendPack({from: 'soulcode', to: b.dataset.sendAudio, kind: 'audio', role: 'music', producePayload: function () { return audioPayload(activeAudio); }, onStatus: toast}); };
    });
  }

  async function activateImportedShareProjectLocal(rawProject) {
    return activateImportedShareProject(api, rawProject);
  }

  async function importShareCodeLocal(rawCode) {
    return importShareCode(api, rawCode);
  }

  async function exportGame() {
    const btn = api.$('#export-html');
    if (btn) btn.disabled = true;
    try {
      let code;
      try {
        code = await (api.loadPlayerPack || loadPlayerPack)();
      } catch (e) {
        toast(t('export.err.pack'));
        return;
      }
      const project = api.getProject();
      const html = buildGameHtml({project: project, code: code, t: t, esc: api.esc});
      await saveFile(new Blob([html], {type: 'text/html'}), slug(project.name) + '.html');
      toast(t('export.game.done'));
    } catch (e) {
      toast(t('export.err.game', {msg: (e && e.message) || ''}));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function exportAsset() {
    const o = api.getSelected();
    if (!o) return;
    try {
      const payload = await selectedArtPayload(o);
      await saveFile(payload.blob, payload.name);
      toast(t('export.asset.done'));
    } catch (e) {
      toast(t('export.err.asset'));
    }
  }

  return {
    showExport: showExport,
    exportGame: exportGame,
    exportAsset: exportAsset,
    slug: slug,
  };
}

export async function activateImportedShareProject(api, rawProject) {
  const t = api && api.t ? api.t : function (k) { return k; };
  const toast = api && api.toast ? api.toast : function () {};
  try {
    const p = validateProject(rawProject);
    if (api && api.saveNow && !(await api.saveNow())) return false;
    p.id = api && api.uid ? api.uid() : String(Date.now());
    p.updated = Date.now();
    if (api && api.activateProject) api.activateProject(p);
    if (api && api.closeModal) api.closeModal();
    toast(t('import.project.ok'));
    return true;
  } catch (e) {
    toast(t('export.code.invalid'));
    return false;
  }
}

export async function importShareCode(api, rawCode) {
  const t = api && api.t ? api.t : function (k) { return k; };
  const toast = api && api.toast ? api.toast : function () {};
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) return false;
  let decoded;
  try {
    decoded = decodeShareCode(trimmed);
  } catch (e) {
    toast(t('export.code.invalid'));
    return false;
  }
  return activateImportedShareProject(api, decoded);
}
