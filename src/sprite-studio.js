// Upgraded Animated Sprite Studio (1-8 frames, Flipbook onion skinning, X-mirror, flip H/V, FPS preview).
// Preserves 100% of v1 Playwright #pixel-* / [data-pixel-*] selectors & single-frame PNG compatibility.

import {
  PixelSurface,
  rgba,
  rgbaToHex,
  packHorizontalStrip,
  unpackHorizontalStrip,
  tintOnionSkin,
} from './pixels.js';
import { icon, esc } from './art.js';
import { download } from './storage.js';
import { LIMITS, getPlatform } from './contracts.js';

const SWATCHES = [
  '#60ddf2', '#ab8cff', '#ffca76', '#45b891',
  '#ff8198', '#ff965a', '#ffe97d', '#7ce88b',
  '#6ea8ff', '#e594ff', '#d49b6a', '#8b9eac',
  '#ffffff', '#cbd8e2', '#172837', '#000000',
];

const SPRITE_V2_CSS = `
.sc-sprite-paper-stack{position:relative;max-width:100%}
#pixel-onion-canvas{position:absolute;top:0;left:0;width:100%;height:100%;z-index:0;pointer-events:none;image-rendering:pixelated}
#pixel-canvas{position:absolute;top:0;left:0;width:100%;height:100%;z-index:1;image-rendering:pixelated}
.sc-sprite-anim-bar{display:flex;flex-wrap:wrap;align-items:center;margin:10px 0;padding:8px;border-radius:12px;background:rgba(15,29,40,0.82);border:1px solid rgba(115,218,240,0.2);max-width:100%;box-sizing:border-box}
.sc-sprite-anim-bar>*{margin:3px 6px 3px 0}
.sc-frame-strip{display:flex;align-items:center;overflow-x:auto;max-width:100%;padding:2px 0}
.sc-frame-btn{min-width:38px;height:38px;margin-right:5px;border-radius:8px;border:1px solid rgba(125,220,240,0.28);background:rgba(22,42,56,0.9);color:#d9f4ff;font-size:11px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:2px;flex-shrink:0}
.sc-frame-btn.active{border-color:#5ee2f5;background:rgba(94,226,245,0.22);color:#ffffff;box-shadow:0 0 0 1px #5ee2f5}
.sc-anim-chip{min-height:36px;padding:5px 9px;border-radius:8px;border:1px solid rgba(125,220,240,0.25);background:rgba(22,42,56,0.88);color:#d7f2fc;font-size:11px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center}
.sc-anim-chip svg{width:15px;height:15px;margin-right:4px}
.sc-anim-chip[aria-pressed="true"]{background:#52dcf0;color:#102b36;border-color:#52dcf0}
.sc-anim-preview-wrap{display:inline-flex;align-items:center;padding:4px 8px;border-radius:8px;background:rgba(10,20,28,0.85);border:1px solid rgba(125,220,240,0.18)}
#pixel-anim-preview{width:36px;height:36px;image-rendering:pixelated;margin-right:6px;border-radius:4px}
.sc-sym-row{display:flex;flex-wrap:wrap;margin:6px 0}
.sc-sym-row button{margin:2px 4px 2px 0}
`;

function injectSpriteCss() {
  if (typeof document === 'undefined' || document.getElementById('sc-sprite-v2-css')) return;
  const st = document.createElement('style');
  st.id = 'sc-sprite-v2-css';
  st.textContent = SPRITE_V2_CSS;
  document.head.appendChild(st);
}

export function openSpriteStudio(ctx = {}) {
  const {
    container = null,
    showModal = null,
    onSave = null,
    project = null,
    change = null,
    toast = null,
    t = null,
    lang = 'en',
    close = null,
    exportFile = null,
    asset = null,
  } = ctx;

  const isZh = (typeof lang === 'string' && lang.indexOf('zh') === 0) ||
    (typeof t === 'function' && t('create.sprite.title') !== 'create.sprite.title' && /[\u4e00-\u9fa5]/.test(t('create.sprite.title')));
  const tr = (key, enText, zhText) => {
    if (typeof t === 'function') {
      const out = t(key);
      if (out && out !== key) return out;
    }
    return isZh ? zhText : enText;
  };

  injectSpriteCss();

  let frames = [new PixelSurface(32)];
  let frameIndex = 0;
  let tool = 'pencil';
  let color = '#60ddf2';
  let brush = 1;
  let transparent = true;
  let background = '#ffffff';
  let filled = true;
  let mirrorX = false;
  let onionSkin = true;
  let fps = Math.max(1, Math.min(LIMITS.spriteMaxFps, Number(asset && asset.fps) || 6));
  let animPlaying = false;
  let animTimer = null;
  let animTickFrame = 0;
  let undo = [];
  let redo = [];
  let stroke = null;
  let destroyed = false;

  const surface = () => frames[frameIndex];

  const toolsDef = [
    ['pencil', 'edit', tr('create.sprite.draw', 'Draw', '画笔')],
    ['eraser', 'close', tr('create.sprite.erase', 'Erase', '橡皮')],
    ['fill', 'waves', tr('create.sprite.fill', 'Fill', '填充')],
    ['line', 'route', tr('create.sprite.line', 'Line', '直线')],
    ['rect', 'box', tr('create.sprite.box', 'Box', '矩形')],
    ['ellipse', 'sun', tr('create.sprite.circle', 'Circle', '圆形')],
    ['eyedropper', 'eyedropper', tr('create.sprite.pick', 'Pick', '取色')],
  ];

  const html = `
    <h2>${esc(tr('create.sprite.heading', 'Make a little somebody.', '绘制你的像素精灵'))}</h2>
    <p class="subtitle">${esc(tr('create.sprite.subtitle', 'Draw 1 to 8 frames, onion-skin, mirror, and bring it to life.', '支持 1–8 帧逐帧动画、洋葱皮透视与镜像对称。'))}</p>
    <div class="sprite-toolbar">
      <div class="sprite-tools">
        ${toolsDef.map(([id, ic, label]) => `<button type="button" class="sprite-tool ${id === 'pencil' ? 'active' : ''}" data-pixel-tool="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(ic)}<span>${esc(label)}</span></button>`).join('')}
      </div>
      <div class="sprite-history">
        <button type="button" class="icon-button" id="pixel-undo" aria-label="Undo drawing">${icon('undo')}</button>
        <button type="button" class="icon-button" id="pixel-redo" aria-label="Redo drawing">${icon('redo')}</button>
      </div>
    </div>
    <div class="sprite-workspace">
      <div class="sprite-paper checkerboard sc-sprite-paper-stack">
        <canvas id="pixel-onion-canvas" width="32" height="32" aria-hidden="true"></canvas>
        <canvas id="pixel-canvas" width="32" height="32" aria-label="Sprite drawing canvas" tabindex="0"></canvas>
      </div>
      <aside class="sprite-options">
        <div class="pixel-field pixel-color-field">
          <label class="field-label" for="pixel-color">${esc(tr('create.sprite.color', 'Your color', '画笔颜色'))}</label>
          <input id="pixel-color" type="color" value="${color}" aria-label="Drawing color">
          <div class="pixel-swatches">
            ${SWATCHES.map((c) => `<button type="button" data-pixel-color="${c}" style="--swatch:${c};background:${c}" aria-label="Draw with ${c}"></button>`).join('')}
          </div>
        </div>
        <div class="sc-sym-row">
          <button type="button" id="pixel-mirror" class="sc-anim-chip" aria-pressed="false">${icon('mirror')}<span>${esc(tr('create.sprite.mirror', 'Mirror', '镜像'))}</span></button>
          <button type="button" id="pixel-flip-h" class="sc-anim-chip" title="${esc(tr('create.sprite.flipHTip', 'Flip horizontal', '水平镜像翻转'))}">${icon('flipH')}<span>${esc(tr('create.sprite.flipH', 'Flip H', '水平翻转'))}</span></button>
          <button type="button" id="pixel-flip-v" class="sc-anim-chip" title="${esc(tr('create.sprite.flipVTip', 'Flip vertical', '垂直镜像翻转'))}">${icon('flipV')}<span>${esc(tr('create.sprite.flipV', 'Flip V', '垂直翻转'))}</span></button>
        </div>
        <div class="pixel-field">
          <label class="field-label" for="pixel-brush">${esc(tr('create.sprite.brush', 'Brush size', '笔刷大小'))}</label>
          <input id="pixel-brush" type="range" min="1" max="8" value="1" aria-label="Brush size">
        </div>
        <div class="pixel-field">
          <label class="field-label" for="pixel-size">${esc(tr('create.sprite.size', 'Canvas size', '画布尺寸'))}</label>
          <select id="pixel-size">
            ${[16, 32, 64, 128].map((n) => `<option ${n === 32 ? 'selected' : ''} value="${n}">${n} × ${n}</option>`).join('')}
          </select>
        </div>
        <button type="button" id="pixel-filled" class="toggle" aria-pressed="true"><i></i>${esc(tr('create.sprite.filled', 'Filled shapes', '实心图形'))}</button>
        <button type="button" id="pixel-transparent" class="toggle" aria-pressed="true"><i></i>${esc(tr('create.sprite.transparent', 'Transparent', '透明背景'))}</button>
        <div class="pixel-field">
          <label class="field-label" for="pixel-background">${esc(tr('create.sprite.bg', 'Background color', '背景颜色'))}</label>
          <input id="pixel-background" type="color" value="#ffffff" aria-label="Background color">
        </div>
        <button id="pixel-import" class="quiet-button" type="button">${icon('image')}${esc(tr('create.sprite.import', 'Import image', '导入图片'))}</button>
        <input id="pixel-import-input" type="file" accept="image/*" hidden>
        <button type="button" id="pixel-clear" class="quiet-button">${icon('trash')}${esc(tr('create.sprite.clear', 'Clear drawing', '清空当前帧'))}</button>
      </aside>
    </div>
    <div class="sc-sprite-anim-bar">
      <div class="sc-frame-strip" id="pixel-frame-strip"></div>
      <button type="button" id="pixel-frame-add" class="sc-anim-chip" title="Add frame">${icon('plus')}<span>${esc(tr('create.sprite.addFrame', 'Frame', '加帧'))}</span></button>
      <button type="button" id="pixel-frame-dup" class="sc-anim-chip" title="Duplicate frame">${icon('copy')}<span>${esc(tr('create.sprite.dupFrame', 'Copy', '复制帧'))}</span></button>
      <button type="button" id="pixel-frame-del" class="sc-anim-chip" title="Delete frame">${icon('trash')}</button>
      <button type="button" id="pixel-onion" class="sc-anim-chip" aria-pressed="true">${icon('onion')}<span>${esc(tr('create.sprite.onion', 'Onion', '洋葱皮'))}</span></button>
      <div class="sc-anim-preview-wrap">
        <canvas id="pixel-anim-preview" width="32" height="32"></canvas>
        <button type="button" id="pixel-anim-play" class="sc-anim-chip" aria-pressed="false">${icon('play')}</button>
        <label style="font-size:11px;margin-left:6px;color:#b8dce8">
          <input id="pixel-fps" type="range" min="1" max="16" value="${fps}" style="width:54px;vertical-align:middle">
          <span id="pixel-fps-label">${fps}fps</span>
        </label>
      </div>
    </div>
    <label class="field-label" for="pixel-name">${esc(tr('create.sprite.nameLabel', 'Give it a name', '精灵名称'))}</label>
    <input id="pixel-name" class="text-input" value="${esc((asset && asset.name) || tr('create.sprite.defaultName', 'My little sprite', '我的小精灵'))}" maxlength="60">
    <div class="modal-actions">
      <button type="button" id="pixel-download" class="button">${icon('download')}PNG</button>
      <button type="button" id="pixel-save" class="button primary">${icon('plus')}${esc(asset ? tr('create.sprite.save', 'Save sprite', '保存精灵') : tr('create.sprite.add', 'Add to my assets', '添加到素材库'))}</button>
      ${close && !showModal ? `<button type="button" id="pixel-close-sheet" class="button">${icon('close')}${esc(tr('create.common.close', 'Close', '关闭'))}</button>` : ''}
    </div>
    <p class="dialog-note">${esc(tr('create.sprite.note', 'Checkerboard means see-through. Multi-frame sprites animate automatically in 2D & 3D!', '棋盘格代表透明区域。多帧精灵会在 2D 和 3D 世界中自动播放动画！'))}</p>
  `;

  let root = container;
  if (!root && typeof showModal === 'function') {
    showModal(tr('create.sprite.eyebrow', 'A LITTLE PIXEL MAGIC', '像素动画工坊'), html);
    root = typeof document !== 'undefined' ? document.querySelector('#modal-content') : null;
  } else if (root) {
    root.innerHTML = html;
  }
  if (!root) return { destroy() {} };

  const q = (s) => root.querySelector(s);
  const canvas = q('#pixel-canvas');
  const onionCanvas = q('#pixel-onion-canvas');
  const previewCanvas = q('#pixel-anim-preview');
  const ctx2d = canvas.getContext('2d');
  const onionCtx = onionCanvas.getContext('2d');
  const previewCtx = previewCanvas.getContext('2d');
  const paper = q('.sprite-paper');

  const stopAnimTimer = () => {
    if (animTimer !== null) {
      clearInterval(animTimer);
      animTimer = null;
    }
  };

  const renderPreviewFrame = (idx) => {
    const f = frames[idx % frames.length] || frames[0];
    previewCanvas.width = f.width;
    previewCanvas.height = f.height;
    if (!transparent) {
      previewCtx.fillStyle = background;
      previewCtx.fillRect(0, 0, f.width, f.height);
    } else {
      previewCtx.clearRect(0, 0, f.width, f.height);
    }
    const tmp = document.createElement('canvas');
    tmp.width = f.width;
    tmp.height = f.height;
    tmp.getContext('2d').putImageData(new ImageData(f.data, f.width, f.height), 0, 0);
    previewCtx.drawImage(tmp, 0, 0);
  };

  const syncAnimTimer = () => {
    stopAnimTimer();
    if (!animPlaying || frames.length < 2) {
      renderPreviewFrame(frameIndex);
      return;
    }
    animTimer = setInterval(() => {
      if (!canvas.isConnected) {
        stopAnimTimer();
        return;
      }
      animTickFrame = (animTickFrame + 1) % frames.length;
      renderPreviewFrame(animTickFrame);
    }, Math.max(40, Math.round(1000 / Math.max(1, fps))));
  };

  const renderFrameStrip = () => {
    const strip = q('#pixel-frame-strip');
    if (!strip) return;
    strip.innerHTML = frames.map((_, i) => (
      `<button type="button" class="sc-frame-btn ${i === frameIndex ? 'active' : ''}" data-frame-idx="${i}" aria-label="Frame ${i + 1}">#${i + 1}</button>`
    )).join('');
    strip.querySelectorAll('[data-frame-idx]').forEach((btn) => {
      btn.onclick = () => {
        frameIndex = Number(btn.getAttribute('data-frame-idx')) || 0;
        draw();
      };
    });
    q('#pixel-frame-add').disabled = frames.length >= LIMITS.spriteMaxFrames;
    q('#pixel-frame-dup').disabled = frames.length >= LIMITS.spriteMaxFrames;
    q('#pixel-frame-del').disabled = frames.length <= 1;
  };

  const drawOnion = () => {
    const cur = surface();
    onionCanvas.width = cur.width;
    onionCanvas.height = cur.height;
    onionCtx.clearRect(0, 0, cur.width, cur.height);
    if (!onionSkin || frames.length < 2 || !transparent) return;

    const compositeTint = (surf, r, g, b, alpha) => {
      const tinted = tintOnionSkin(surf, r, g, b, alpha);
      const tc = document.createElement('canvas');
      tc.width = surf.width;
      tc.height = surf.height;
      tc.getContext('2d').putImageData(new ImageData(tinted, surf.width, surf.height), 0, 0);
      onionCtx.drawImage(tc, 0, 0);
    };

    if (frameIndex > 0) {
      compositeTint(frames[frameIndex - 1], 255, 108, 150, 78); // Rose previous frame
    }
    if (frameIndex + 1 < frames.length) {
      compositeTint(frames[frameIndex + 1], 88, 238, 178, 62); // Mint next frame
    }
  };

  const draw = () => {
    const cur = surface();
    canvas.width = cur.width;
    canvas.height = cur.height;
    ctx2d.putImageData(new ImageData(cur.data, cur.width, cur.height), 0, 0);
    canvas.style.background = transparent ? 'transparent' : background;
    paper.classList.toggle('checkerboard', transparent);
    q('#pixel-undo').disabled = !undo.length;
    q('#pixel-redo').disabled = !redo.length;
    drawOnion();
    renderFrameStrip();
    if (!animPlaying) renderPreviewFrame(frameIndex);
  };

  const pushHistory = () => {
    undo.push({
      frameIndex,
      w: surface().width,
      h: surface().height,
      frames: frames.map((f) => f.snapshot()),
    });
    if (undo.length > 32) undo.shift();
    redo = [];
  };

  const restoreHistory = (from, to) => {
    if (!from.length) return;
    to.push({
      frameIndex,
      w: surface().width,
      h: surface().height,
      frames: frames.map((f) => f.snapshot()),
    });
    const snap = from.pop();
    frames = snap.frames.map((d) => new PixelSurface(snap.w, snap.h, d));
    frameIndex = Math.max(0, Math.min(frames.length - 1, snap.frameIndex));
    q('#pixel-size').value = String(snap.w);
    draw();
  };

  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    const cur = surface();
    return {
      x: Math.max(0, Math.min(cur.width - 1, Math.floor(((e.clientX - r.left) / Math.max(1, r.width)) * cur.width))),
      y: Math.max(0, Math.min(cur.height - 1, Math.floor(((e.clientY - r.top) / Math.max(1, r.height)) * cur.height))),
    };
  };

  root.querySelectorAll('[data-pixel-tool]').forEach((b) => {
    b.onclick = () => {
      tool = b.getAttribute('data-pixel-tool');
      root.querySelectorAll('[data-pixel-tool]').forEach((x) => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
    };
  });

  root.querySelectorAll('[data-pixel-color]').forEach((b) => {
    b.onclick = () => {
      color = b.getAttribute('data-pixel-color');
      q('#pixel-color').value = color;
    };
  });
  q('#pixel-color').oninput = (e) => { color = e.target.value; };
  q('#pixel-brush').oninput = (e) => { brush = Number(e.target.value) || 1; };

  q('#pixel-filled').onclick = () => {
    filled = !filled;
    q('#pixel-filled').setAttribute('aria-pressed', String(filled));
  };
  q('#pixel-transparent').onclick = () => {
    transparent = !transparent;
    q('#pixel-transparent').setAttribute('aria-pressed', String(transparent));
    draw();
  };
  q('#pixel-background').oninput = (e) => {
    background = e.target.value;
    transparent = false;
    q('#pixel-transparent').setAttribute('aria-pressed', 'false');
    draw();
  };

  q('#pixel-mirror').onclick = () => {
    mirrorX = !mirrorX;
    q('#pixel-mirror').setAttribute('aria-pressed', String(mirrorX));
  };
  q('#pixel-flip-h').onclick = () => {
    pushHistory();
    surface().flipHorizontal();
    draw();
  };
  q('#pixel-flip-v').onclick = () => {
    pushHistory();
    surface().flipVertical();
    draw();
  };
  q('#pixel-onion').onclick = () => {
    onionSkin = !onionSkin;
    q('#pixel-onion').setAttribute('aria-pressed', String(onionSkin));
    drawOnion();
  };

  q('#pixel-frame-add').onclick = () => {
    if (frames.length >= LIMITS.spriteMaxFrames) return;
    pushHistory();
    const cur = surface();
    frames.splice(frameIndex + 1, 0, new PixelSurface(cur.width, cur.height));
    frameIndex += 1;
    draw();
    syncAnimTimer();
  };
  q('#pixel-frame-dup').onclick = () => {
    if (frames.length >= LIMITS.spriteMaxFrames) return;
    pushHistory();
    frames.splice(frameIndex + 1, 0, surface().clone());
    frameIndex += 1;
    draw();
    syncAnimTimer();
  };
  q('#pixel-frame-del').onclick = () => {
    if (frames.length <= 1) return;
    pushHistory();
    frames.splice(frameIndex, 1);
    frameIndex = Math.max(0, Math.min(frames.length - 1, frameIndex));
    draw();
    syncAnimTimer();
  };

  q('#pixel-anim-play').onclick = () => {
    animPlaying = !animPlaying;
    q('#pixel-anim-play').setAttribute('aria-pressed', String(animPlaying));
    q('#pixel-anim-play').innerHTML = icon(animPlaying ? 'pause' : 'play');
    syncAnimTimer();
  };
  q('#pixel-fps').oninput = (e) => {
    fps = Math.max(1, Math.min(LIMITS.spriteMaxFps, Number(e.target.value) || 6));
    q('#pixel-fps-label').textContent = `${fps}fps`;
    syncAnimTimer();
  };

  canvas.onpointerdown = (e) => {
    e.preventDefault();
    if (typeof canvas.setPointerCapture === 'function') {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    const p = point(e);
    const cur = surface();
    if (tool === 'eyedropper') {
      const px = cur.getPixel(p.x, p.y);
      if (px[3] > 0) {
        color = rgbaToHex(px);
        q('#pixel-color').value = color;
      }
      tool = 'pencil';
      root.querySelectorAll('[data-pixel-tool]').forEach((x) => {
        const isPen = x.getAttribute('data-pixel-tool') === 'pencil';
        x.classList.toggle('active', isPen);
        x.setAttribute('aria-pressed', String(isPen));
      });
      return;
    }

    pushHistory();
    stroke = { start: p, last: p, before: cur.snapshot() };
    if (tool === 'fill') {
      cur.fill(p.x, p.y, rgba(color));
      if (mirrorX) cur.fill(cur.width - 1 - p.x, p.y, rgba(color));
      stroke = null;
    } else {
      const col = tool === 'eraser' ? [0, 0, 0, 0] : rgba(color);
      const sz = ['pencil', 'eraser', 'line'].indexOf(tool) >= 0 ? brush : 1;
      cur.pixelSym(p.x, p.y, col, sz, mirrorX);
    }
    draw();
  };

  canvas.onpointermove = (e) => {
    if (!stroke) return;
    const p = point(e);
    const cur = surface();
    const c = rgba(color);
    if (tool === 'pencil' || tool === 'eraser') {
      cur.lineSym(stroke.last.x, stroke.last.y, p.x, p.y, tool === 'eraser' ? [0, 0, 0, 0] : c, brush, mirrorX);
    } else {
      cur.restore(stroke.before);
      if (tool === 'rect') cur.rectSym(stroke.start.x, stroke.start.y, p.x, p.y, c, filled, mirrorX);
      else if (tool === 'ellipse') cur.ellipseSym(stroke.start.x, stroke.start.y, p.x, p.y, c, filled, mirrorX);
      else cur.lineSym(stroke.start.x, stroke.start.y, p.x, p.y, c, brush, mirrorX);
    }
    stroke.last = p;
    draw();
  };

  canvas.onpointerup = () => { stroke = null; };
  canvas.onpointercancel = () => { stroke = null; };

  q('#pixel-undo').onclick = () => restoreHistory(undo, redo);
  q('#pixel-redo').onclick = () => restoreHistory(redo, undo);
  q('#pixel-clear').onclick = () => {
    pushHistory();
    surface().clear();
    draw();
  };

  q('#pixel-import').onclick = () => q('#pixel-import-input').click();
  q('#pixel-import-input').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        if (!canvas.isConnected) return;
        pushHistory();
        const cur = surface();
        const w = cur.width;
        const h = cur.height;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ct = c.getContext('2d');
        ct.imageSmoothingEnabled = w >= 64;
        const ratio = Math.min(w / Math.max(1, im.width), h / Math.max(1, im.height));
        ct.drawImage(im, (w - im.width * ratio) / 2, (h - im.height * ratio) / 2, im.width * ratio, im.height * ratio);
        frames[frameIndex] = new PixelSurface(w, h, ct.getImageData(0, 0, w, h).data);
        const nameInput = q('#pixel-name');
        const defEn = 'My little sprite';
        const defZh = '我的小精灵';
        if (nameInput && (!nameInput.value.trim() || nameInput.value === defEn || nameInput.value === defZh)) {
          nameInput.value = file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'Imported sprite';
        }
        draw();
      };
      im.onerror = () => {
        if (canvas.isConnected) {
          q('.dialog-note').textContent = tr('create.sprite.importErr', 'Could not open that image file. Try PNG, JPG, or WebP.', '无法打开该图片文件，请尝试 PNG、JPG 或 WebP。');
        }
      };
      im.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  q('#pixel-size').onchange = (e) => {
    pushHistory();
    const size = Number(e.target.value) || 32;
    frames = frames.map((f) => f.resizeNearest(size, size));
    draw();
  };

  function buildOutputCanvas() {
    const strip = packHorizontalStrip(frames);
    const out = document.createElement('canvas');
    out.width = strip.width;
    out.height = strip.height;
    const ct = out.getContext('2d');
    if (!transparent) {
      ct.fillStyle = background;
      ct.fillRect(0, 0, out.width, out.height);
    }
    const raw = document.createElement('canvas');
    raw.width = strip.width;
    raw.height = strip.height;
    raw.getContext('2d').putImageData(new ImageData(strip.data, strip.width, strip.height), 0, 0);
    ct.drawImage(raw, 0, 0);
    return out;
  }

  q('#pixel-download').onclick = () => {
    const out = buildOutputCanvas();
    const filename = ((q('#pixel-name').value.trim() || 'my-sprite').replace(/[^a-z0-9-]/gi, '-') || 'my-sprite') + '.png';
    const exporter = exportFile || getPlatform().sdk.exportFile || download;
    out.toBlob((blob) => {
      if (blob && typeof exporter === 'function') exporter(blob, filename);
    }, 'image/png');
  };

  q('#pixel-save').onclick = () => {
    const wasPlaying = animPlaying;
    stopAnimTimer();
    const out = buildOutputCanvas();
    const fw = surface().width;
    const fh = surface().height;
    const nFrames = frames.length;
    const saved = {
      id: asset && asset.id,
      name: q('#pixel-name').value.trim() || tr('create.sprite.defaultName', 'My little sprite', '我的小精灵'),
      kind: 'image',
      src: out.toDataURL('image/png'),
      width: out.width,
      height: out.height,
      pixelArt: true,
    };
    if (nFrames > 1) {
      saved.frames = nFrames;
      saved.fps = fps;
      saved.frameWidth = fw;
      saved.frameHeight = fh;
    }
    if (typeof onSave === 'function') {
      const ok = onSave(saved);
      if (ok === false) {
        if (wasPlaying) syncAnimTimer();
        return;
      }
      return;
    }
    if (project && typeof change === 'function') {
      change(() => {
        project.assets = Array.isArray(project.assets) ? project.assets : [];
        const idx = saved.id ? project.assets.findIndex((a) => a.id === saved.id) : -1;
        if (idx >= 0) project.assets[idx] = saved;
        else {
          saved.id = saved.id || Math.random().toString(36).slice(2, 10);
          project.assets.push(saved);
        }
      });
    }
    if (typeof toast === 'function') {
      toast(tr('create.sprite.savedToast', 'Sprite saved!', '精灵已保存！'));
    }
    if (typeof close === 'function' && !showModal) close();
  };

  const closeSheetBtn = q('#pixel-close-sheet');
  if (closeSheetBtn && typeof close === 'function') {
    closeSheetBtn.onclick = () => {
      stopAnimTimer();
      close();
    };
  }

  if (asset && asset.src) {
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button,input,select').forEach((el) => { el.disabled = true; });
    canvas.style.pointerEvents = 'none';
    const im = new Image();
    im.onload = () => {
      if (destroyed || !canvas.isConnected) return;
      root.removeAttribute('aria-busy');
      root.querySelectorAll('button,input,select').forEach((el) => { el.disabled = false; });
      canvas.style.pointerEvents = '';

      const nFrames = Math.max(1, Math.min(LIMITS.spriteMaxFrames, Number(asset.frames) || 1));
      const rawFrameW = nFrames > 1 ? Math.max(1, Math.floor(im.width / nFrames)) : im.width;
      const rawFrameH = im.height;
      const targetSize = [16, 32, 64, 128].find((n) => n >= Math.max(rawFrameW, rawFrameH)) || 128;

      if (nFrames > 1) {
        const useDirectTarget = rawFrameW > targetSize || rawFrameH > targetSize;
        const sampleW = useDirectTarget ? targetSize : rawFrameW;
        const sampleH = useDirectTarget ? targetSize : rawFrameH;
        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = sampleW;
        frameCanvas.height = sampleH;
        const fctx = frameCanvas.getContext('2d');
        fctx.imageSmoothingEnabled = false;
        frames = [];
        for (let fi = 0; fi < nFrames; fi++) {
          fctx.clearRect(0, 0, sampleW, sampleH);
          fctx.drawImage(im, fi * rawFrameW, 0, rawFrameW, rawFrameH, 0, 0, sampleW, sampleH);
          const surf = new PixelSurface(sampleW, sampleH, fctx.getImageData(0, 0, sampleW, sampleH).data);
          frames.push(sampleW === targetSize && sampleH === targetSize ? surf : surf.resizeNearest(targetSize, targetSize));
        }
      } else {
        const c = document.createElement('canvas');
        c.width = targetSize;
        c.height = targetSize;
        const ct = c.getContext('2d');
        ct.imageSmoothingEnabled = false;
        const ratio = Math.min(targetSize / Math.max(1, im.width), targetSize / Math.max(1, im.height));
        ct.drawImage(im, (targetSize - im.width * ratio) / 2, (targetSize - im.height * ratio) / 2, im.width * ratio, im.height * ratio);
        frames = [new PixelSurface(targetSize, targetSize, ct.getImageData(0, 0, targetSize, targetSize).data)];
      }

      frameIndex = 0;
      q('#pixel-size').value = String(targetSize);
      draw();
    };
    im.onerror = () => {
      if (destroyed || !canvas.isConnected) return;
      root.removeAttribute('aria-busy');
      q('.dialog-note').textContent = tr('create.sprite.loadErr', 'This image could not open. Close this window and choose another image.', '无法加载该图片，请关闭窗口并选择其他素材。');
    };
    im.src = asset.src;
  }

  draw();

  return {
    destroy() {
      destroyed = true;
      animPlaying = false;
      stroke = null;
      stopAnimTimer();
      if (canvas) {
        canvas.onpointerdown = null;
        canvas.onpointermove = null;
        canvas.onpointerup = null;
        canvas.onpointercancel = null;
      }
    },
  };
}
