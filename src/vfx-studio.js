// SoulCode v2.1 VFX Studio Modal (ES2017 / Chrome 61 safe, Planetfolk styling).
// Excluded from standalone/player-pack bundles so standalone exports stay tiny.

import { VFX_PRESETS, VFX_SHAPES, VFX_TRIGGERS, VFX_BLENDS } from './contracts.js';
import { VFX_PRESET_DEFS, VfxSystem, normalizeVfxConfig } from './vfx.js';

const PRESET_LIST = VFX_PRESETS.filter((p) => p !== 'none');

const PRESET_LABELS = {
  fire: ['Fire', '火焰'],
  sparkle: ['Sparkle', '星辉'],
  sakura: ['Sakura', '樱花'],
  hearts: ['Hearts', '爱心'],
  rain: ['Rain', '细雨'],
  snow: ['Snow', '飘雪'],
  magic: ['Magic', '魔法'],
  confetti: ['Confetti', '彩带'],
  smoke: ['Smoke', '云烟'],
  bubbles: ['Bubbles', '泡泡'],
  shockwave: ['Shockwave', '冲击波'],
  portal: ['Portal', '漩涡'],
};

const SHAPE_LABELS = {
  circle: ['Dot', '圆点'],
  soft: ['Glow', '柔光'],
  ring: ['Ring', '光环'],
  sparkle: ['Flash', '十字星'],
  star: ['Star', '星星'],
  heart: ['Heart', '爱心'],
  petal: ['Petal', '花瓣'],
  square: ['Pixel', '方块'],
};

const TRIGGER_LABELS = {
  always: ['Always', '持续发射'],
  onTalk: ['On Talk', '对话时'],
  onCollect: ['On Collect', '收集时'],
  onTouch: ['On Touch', '触碰时'],
  onJump: ['On Jump', '跳跃时'],
  onHit: ['On Hit', '受击时'],
  onSpawn: ['On Spawn', '生成时'],
};

const BLEND_LABELS = {
  glow: ['Glow', '发光'],
  soft: ['Soft', '柔和'],
  solid: ['Solid', '实心'],
};

export const vfxStudioCss = [
  '.sc-vfx-studio{display:flex;flex-direction:column;color:#eaf8ff;font-family:inherit}',
  '.sc-vfx-preview-wrap{position:relative;border-radius:16px;overflow:hidden;border:1px solid rgba(110,224,245,0.28);background:#0c1722;height:185px;flex-shrink:0;margin-bottom:12px}',
  '.sc-vfx-preview{display:block;width:100%;height:100%}',
  '.sc-vfx-burst-btn{position:absolute;right:10px;bottom:10px;min-height:36px;padding:6px 12px;border-radius:18px;border:1px solid rgba(120,228,245,0.45);background:rgba(16,32,44,0.88);color:#c8f6ff;font-weight:700;font-size:12px;cursor:pointer}',
  '.sc-vfx-presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));grid-gap:6px;margin-bottom:10px}',
  '.sc-vfx-chip{min-height:38px;padding:6px 8px;border-radius:10px;border:1px solid rgba(120,210,235,0.22);background:rgba(20,36,48,0.88);color:#cfe9f5;font-size:12px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;text-align:center}',
  '.sc-vfx-chip.active{background:#4cdcf2;color:#0e2a36;border-color:#98f2ff}',
  '.sc-vfx-deep{border:1px solid rgba(120,210,235,0.22);border-radius:12px;background:rgba(14,26,36,0.72);padding:10px 12px;margin-bottom:12px}',
  '.sc-vfx-deep summary{cursor:pointer;font-weight:700;font-size:13px;color:#b8e8f8;list-style:none}',
  '.sc-vfx-deep summary::-webkit-details-marker{display:none}',
  '.sc-vfx-row{display:flex;flex-wrap:wrap;align-items:center;margin-top:8px}',
  '.sc-vfx-row > *{margin:3px 6px 3px 0}',
  '.sc-vfx-sliders{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));grid-gap:8px;margin-top:10px}',
  '.sc-vfx-slider-box{background:rgba(22,38,50,0.65);border-radius:9px;padding:6px 9px;font-size:11px;color:#b8dce8}',
  '.sc-vfx-slider-box label{display:flex;justify-content:space-between;margin-bottom:4px;font-weight:600}',
  '.sc-vfx-slider-box input[type=range]{width:100%}',
  '.sc-vfx-input,.sc-vfx-select{min-height:38px;padding:6px 10px;border-radius:9px;border:1px solid rgba(120,210,235,0.28);background:#10202c;color:#eaf8ff;font-size:12px}',
  '.sc-vfx-footer{display:flex;justify-content:flex-end;align-items:center;margin-top:6px}',
  '.sc-vfx-footer > button + button{margin-left:8px}',
].join('\n');

export function openVfxStudio(ctx = {}) {
  const {
    showModal = null,
    asset = null,
    initialConfig = null,
    onSave = null,
    toast = null,
    lang = 'en',
    close = null,
    esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  } = ctx;

  const isZh = typeof lang === 'string' && lang.indexOf('zh') === 0;
  const pick = (pair) => (pair ? (isZh ? pair[1] : pair[0]) : '');

  const assets = (ctx.project && Array.isArray(ctx.project.assets)) ? ctx.project.assets : (Array.isArray(ctx.assets) ? ctx.assets : null);
  const mergedInput = (asset && asset.vfx && initialConfig && typeof initialConfig === 'object')
    ? Object.assign({}, asset.vfx, initialConfig)
    : ((initialConfig && typeof initialConfig === 'object') ? initialConfig : (asset && asset.vfx));
  const seedCfg = normalizeVfxConfig(
    mergedInput || VFX_PRESET_DEFS.sparkle,
    assets
  ) || Object.assign({}, VFX_PRESET_DEFS.sparkle);

  const state = Object.assign({}, seedCfg);
  let assetName = (asset && asset.name) || (isZh ? pick(PRESET_LABELS[state.preset]) + '特效' : pick(PRESET_LABELS[state.preset]) + ' FX');
  let nameDirty = Boolean(asset && asset.name);
  let triggerDirty = Boolean((asset && asset.vfx && asset.vfx.trigger) || (initialConfig && initialConfig.trigger));

  const html = [
    `<div class="sc-vfx-studio">`,
    `  <h2>${esc(isZh ? '粒子特效工坊' : 'SoulCode VFX Studio')}</h2>`,
    `  <p class="subtitle">${esc(isZh ? '一点切换梦幻特效，也可展开精调色带与物理风场。' : 'Tap a preset for instant magic, or expand to fine-tune gradients & physics.')}</p>`,
    `  <div class="sc-vfx-preview-wrap">`,
    `    <canvas id="sc-vfx-canvas" class="sc-vfx-preview"></canvas>`,
    `    <button type="button" id="sc-vfx-burst" class="sc-vfx-burst-btn">${esc(isZh ? '✦ 点放烟花测试' : '✦ Test Burst')}</button>`,
    `  </div>`,
    `  <div class="sc-vfx-presets" id="sc-vfx-preset-grid">`,
    PRESET_LIST.map((pid) => (
      `<button type="button" class="sc-vfx-chip${state.preset === pid ? ' active' : ''}" data-vfx-preset="${pid}">${esc(pick(PRESET_LABELS[pid]) || pid)}</button>`
    )).join(''),
    `  </div>`,
    `  <details class="sc-vfx-deep" id="sc-vfx-deep">`,
    `    <summary>${esc(isZh ? '⚙ 展开精调（颜色渐变 / 形状 / 风场重力）' : '⚙ Deep Tune (Colors, Shape, Physics)')}</summary>`,
    `    <div class="sc-vfx-row">`,
    `      <input id="sc-vfx-name" class="sc-vfx-input" maxlength="40" value="${esc(assetName)}" aria-label="${esc(isZh ? '特效名称' : 'Effect name')}">`,
    `      <select id="sc-vfx-shape" class="sc-vfx-select" aria-label="${esc(isZh ? '粒子形状' : 'Shape')}">`,
    VFX_SHAPES.map((s) => `<option value="${s}"${state.shape === s ? ' selected' : ''}>${esc(pick(SHAPE_LABELS[s]) || s)}</option>`).join(''),
    `      </select>`,
    `      <select id="sc-vfx-blend" class="sc-vfx-select" aria-label="${esc(isZh ? '混合模式' : 'Blend')}">`,
    VFX_BLENDS.map((b) => `<option value="${b}"${state.blend === b ? ' selected' : ''}>${esc(pick(BLEND_LABELS[b]) || b)}</option>`).join(''),
    `      </select>`,
    `      <select id="sc-vfx-trigger" class="sc-vfx-select" aria-label="${esc(isZh ? '触发时机' : 'Trigger')}">`,
    VFX_TRIGGERS.map((t) => `<option value="${t}"${state.trigger === t ? ' selected' : ''}>${esc(pick(TRIGGER_LABELS[t]) || t)}</option>`).join(''),
    `      </select>`,
    `    </div>`,
    `    <div class="sc-vfx-row">`,
    `      <label>${esc(isZh ? '起始色' : 'Start')} <input id="sc-vfx-c1" type="color" value="${esc(state.color)}"></label>`,
    `      <label>${esc(isZh ? '渐变末色' : 'End')} <input id="sc-vfx-c2" type="color" value="${esc(state.colorEnd)}"></label>`,
    `    </div>`,
    `    <div class="sc-vfx-sliders" id="sc-vfx-sliders"></div>`,
    `  </details>`,
    `  <div class="sc-vfx-footer">`,
    `    <button type="button" id="sc-vfx-cancel" class="button">${esc(isZh ? '取消' : 'Cancel')}</button>`,
    `    <button type="button" id="sc-vfx-save" class="button primary">${esc(isZh ? '保存并应用' : 'Save & Apply')}</button>`,
    `  </div>`,
    `</div>`,
  ].join('\n');

  if (typeof showModal === 'function') {
    showModal(isZh ? 'SoulCode VFX 工坊' : 'VFX STUDIO', html);
  }

  const root = document.querySelector('#modal-content .sc-vfx-studio');
  if (!root) return { destroy() {} };

  const SLIDER_SPECS = [
    ['rate', isZh ? '发射频率' : 'Rate', 0, 80, 1],
    ['speed', isZh ? '初速度' : 'Speed', 0, 16, 0.2],
    ['size', isZh ? '初始大小' : 'Size Start', 0.04, 2.0, 0.04],
    ['sizeEnd', isZh ? '结束大小' : 'Size End', 0, 2.0, 0.05],
    ['life', isZh ? '持续时间(s)' : 'Life (s)', 0.15, 4.0, 0.05],
    ['gravity', isZh ? '重力' : 'Gravity', -12, 12, 0.2],
    ['wind', isZh ? '风力' : 'Wind', -8, 8, 0.2],
    ['swirl', isZh ? '旋转漩涡' : 'Swirl', -6, 6, 0.2],
  ];

  const slidersBox = root.querySelector('#sc-vfx-sliders');
  const renderSliders = () => {
    slidersBox.innerHTML = SLIDER_SPECS.map(([key, label, lo, hi, step]) => (
      `<div class="sc-vfx-slider-box"><label for="vfx-sl-${key}"><span>${esc(label)}</span><strong id="vfx-val-${key}">${Number(state[key]).toFixed(step < 1 ? 2 : 0)}</strong></label><input id="vfx-sl-${key}" type="range" min="${lo}" max="${hi}" step="${step}" value="${state[key]}"></div>`
    )).join('');
    SLIDER_SPECS.forEach(([key, , , , step]) => {
      const inp = slidersBox.querySelector('#vfx-sl-' + key);
      if (!inp) return;
      inp.oninput = () => {
        state[key] = Number(inp.value);
        const out = slidersBox.querySelector('#vfx-val-' + key);
        if (out) out.textContent = Number(state[key]).toFixed(step < 1 ? 2 : 0);
      };
    });
  };
  renderSliders();

  const syncControlsFromState = () => {
    const sh = root.querySelector('#sc-vfx-shape');
    const bl = root.querySelector('#sc-vfx-blend');
    const tr = root.querySelector('#sc-vfx-trigger');
    const c1 = root.querySelector('#sc-vfx-c1');
    const c2 = root.querySelector('#sc-vfx-c2');
    if (sh) sh.value = state.shape;
    if (bl) bl.value = state.blend;
    if (tr) tr.value = state.trigger;
    if (c1) c1.value = state.color;
    if (c2) c2.value = state.colorEnd;
    renderSliders();
  };

  root.querySelectorAll('[data-vfx-preset]').forEach((btn) => {
    btn.onclick = () => {
      const pid = btn.dataset.vfxPreset;
      const base = VFX_PRESET_DEFS[pid];
      if (!base) return;
      const keptTrigger = state.trigger;
      Object.assign(state, base);
      if (triggerDirty && keptTrigger) state.trigger = keptTrigger;
      root.querySelectorAll('[data-vfx-preset]').forEach((x) => x.classList.toggle('active', x.dataset.vfxPreset === pid));
      const nm = root.querySelector('#sc-vfx-name');
      if (nm && !nameDirty) {
        assetName = isZh ? pick(PRESET_LABELS[pid]) + '特效' : pick(PRESET_LABELS[pid]) + ' FX';
        nm.value = assetName;
      }
      syncControlsFromState();
      vfxPreview.emitPreset(state, 0, -0.4, 0, 1.1, null, 14);
    };
  });

  root.querySelector('#sc-vfx-shape').onchange = (e) => { state.shape = e.target.value; };
  root.querySelector('#sc-vfx-blend').onchange = (e) => { state.blend = e.target.value; };
  root.querySelector('#sc-vfx-trigger').onchange = (e) => { state.trigger = e.target.value; triggerDirty = true; };
  root.querySelector('#sc-vfx-c1').oninput = (e) => { state.color = e.target.value; };
  root.querySelector('#sc-vfx-c2').oninput = (e) => { state.colorEnd = e.target.value; };
  root.querySelector('#sc-vfx-name').oninput = (e) => { assetName = e.target.value; nameDirty = true; };

  const canvas = root.querySelector('#sc-vfx-canvas');
  const vfxPreview = new VfxSystem('2d');
  let rafId = 0;
  let lastT = performance.now();
  let acc = 0;
  let dead = false;

  const teardown = () => {
    if (dead) return;
    dead = true;
    cancelAnimationFrame(rafId);
    vfxPreview.dispose();
  };

  const tick = (now) => {
    if (dead || typeof document === 'undefined' || !document.body || !document.body.contains(canvas)) {
      teardown();
      return;
    }
    const dt = Math.min(0.05, Math.max(0.004, (now - lastT) / 1000));
    lastT = now;

    const w = canvas.clientWidth || 360;
    const h = canvas.clientHeight || 185;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    acc += dt * Math.max(0, state.rate);
    const n = Math.min(6, Math.floor(acc));
    if (n > 0) {
      acc -= n;
      vfxPreview.emitPreset(state, 0, 0.2, 0, 1.0, null, n);
    }
    vfxPreview.update(dt);

    const g = canvas.getContext('2d');
    if (g) {
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#0b1826');
      grad.addColorStop(1, '#162d3c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);

      g.save();
      g.translate(w * 0.5, h * 0.62);
      g.fillStyle = 'rgba(130, 225, 245, 0.22)';
      g.beginPath();
      g.ellipse(0, 24, 34, 8, 0, 0, Math.PI * 2);
      g.fill();
      vfxPreview.draw2d(g, 38, true);
      g.restore();
    }
    rafId = requestAnimationFrame(tick);
  };
  vfxPreview.emitPreset(state, 0, 0.2, 0, 1.1, null, 12);
  rafId = requestAnimationFrame(tick);

  root.querySelector('#sc-vfx-burst').onclick = () => {
    vfxPreview.emitPreset(state, 0, 0.2, 0, 1.25, null, Math.max(12, Math.round(state.rate * 0.9)));
  };

  root.querySelector('#sc-vfx-cancel').onclick = () => {
    teardown();
    if (typeof close === 'function') close();
  };

  root.querySelector('#sc-vfx-save').onclick = () => {
    const clean = normalizeVfxConfig(state);
    if (!clean) {
      if (toast) toast(isZh ? '无效的特效参数' : 'Invalid VFX settings');
      return;
    }
    const payload = {
      id: (asset && asset.id) || undefined,
      name: (assetName || '').trim() || (isZh ? '自定义特效' : 'Custom VFX'),
      kind: 'vfx',
      vfx: clean,
    };
    const res = typeof onSave === 'function' ? onSave(payload) : true;
    if (res !== false) teardown();
  };

  return {
    destroy: teardown,
  };
}

export default {
  vfxStudioCss,
  openVfxStudio,
};
