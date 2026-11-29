// RedNote 1080x1440 (3:4) Share Card Poster Generator & Viral Loop Modal for SoulCode v2.0.
// - Synchronously captures WebGL/2D frame via renderer.captureFrame() so preserveDrawingBuffer:false never blanks
// - Composites a 1080x1440 (3:4) bilingual poster (game screenshot + title + metrics + optional <=600-char SOUL1: code)
// - Only draws SOUL1: code onto poster when the FULL code fits (never draws truncated unimportable code)
// - Emits complete byte-bounded JSON for snapshot/comment metadata
// - Connects writeTempFile -> postNote, saveImageToPhotosAlbum, share, interactionOpenApi (post_comment), and rewardAuthor.
// Zero external URLs, zero navigator.clipboard, zero <form>, Chrome 61 compatible.

import { CODEC_LIMITS, LIMITS } from './contracts.js';
import { tRednote } from './i18n/rednote.js';
import {
  xhsSdk,
  utf8ByteLength,
  buildBoundedSnapshotInfo,
  postNoteWithImage,
  saveImageDataUriToAlbum,
  shareMiniTool,
  openCommentComposer,
  rewardAuthor,
  canRewardAuthor,
  registerShareCardModalHandler,
} from './xhs-sdk.js';
import { copyText } from './export-file.js';
import { encodeShareCode, decodeShareCode } from './codec.js';

export var POSTER_CODE_LINE_LEN = 75;
export var POSTER_CODE_MAX_LINES = 8;
export var POSTER_CODE_MAX_CHARS = Math.min(
  CODEC_LIMITS.posterMaxShareChars,
  POSTER_CODE_LINE_LEN * POSTER_CODE_MAX_LINES
);

export function canFitFullShareCodeOnPoster(shareCode) {
  return typeof shareCode === 'string' && shareCode.length > 0 && shareCode.length <= POSTER_CODE_MAX_CHARS;
}

export function splitPosterShareCodeLines(shareCode) {
  if (!canFitFullShareCodeOnPoster(shareCode)) return [];
  var lines = [];
  for (var idx = 0; idx < shareCode.length; idx += POSTER_CODE_LINE_LEN) {
    lines.push(shareCode.slice(idx, idx + POSTER_CODE_LINE_LEN));
  }
  return lines;
}

export function buildCommentAndSnapshotPayload(options) {
  var opts = options || {};
  var project = opts.project || { id: 'p1', name: 'SoulCode', genre: 'quest', mode: '3d', scenes: [] };
  var shareCode = typeof opts.shareCode === 'string' ? opts.shareCode : '';
  var baseComment = String(opts.baseContent || '').trim();
  var maxCommentChars = Number(opts.maxCommentChars) > 0 ? Number(opts.maxCommentChars) : LIMITS.xhsPostContentChars;
  var defaultSnapMax = (LIMITS && LIMITS.xhsSnapshotInfoBytes) || 2048;
  var maxSnapshotBytes = Number(opts.maxSnapshotBytes) > 0 ? Number(opts.maxSnapshotBytes) : defaultSnapMax;

  if (baseComment.length > maxCommentChars) {
    baseComment = baseComment.slice(0, maxCommentChars);
  }

  // Only append shareCode to comment text if the FULL shareCode fits within maxCommentChars (never truncate SOUL1:!)
  var commentContent = baseComment;
  var codeIncludedInComment = false;
  if (shareCode) {
    var candidateComment = baseComment ? (baseComment + '\n' + shareCode) : shareCode;
    if (candidateComment.length <= maxCommentChars) {
      commentContent = candidateComment;
      codeIncludedInComment = true;
    }
  }

  var snapshotJson = buildBoundedSnapshotInfo(
    {
      id: project.id || 'p1',
      name: project.name || 'SoulCode',
      genre: project.genre || 'quest',
      mode: project.mode || '3d',
      scenes: Array.isArray(project.scenes) ? project.scenes.length : 1,
      shareCode: shareCode,
    },
    maxSnapshotBytes
  );

  return {
    content: commentContent,
    codeIncludedInComment: codeIncludedInComment,
    snapshotInfo: snapshotJson,
    snapshotBytes: utf8ByteLength(snapshotJson),
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  var rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function captureRendererCanvas(renderer, project, sceneIndex) {
  if (!renderer) return null;
  if (typeof renderer.captureFrame === 'function') {
    try {
      var cap = renderer.captureFrame();
      if (cap) return cap;
    } catch (e) {}
  }
  try {
    var idx = Number(sceneIndex) || 0;
    var sc = project && Array.isArray(project.scenes) ? project.scenes[idx] || project.scenes[0] : null;
    if (sc && typeof renderer.draw === 'function') {
      renderer.draw(sc.objects || [], (typeof performance !== 'undefined' ? performance.now() : 0) / 1000);
    }
  } catch (e) {}
  return renderer.canvas || null;
}

export function renderShareCardDataUrl(options) {
  var opts = options || {};
  var project = opts.project || { name: 'SoulCode World', mode: '3d', genre: 'quest', scenes: [{ objects: [] }], rules: { targetScore: 5 } };
  var lang = opts.lang || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang === 'en' ? 'en' : 'zh-CN');
  var shareCode = typeof opts.shareCode === 'string' ? opts.shareCode : '';
  if (!shareCode && opts.shareCode === undefined) {
    try {
      shareCode = encodeShareCode(project);
    } catch (e) {
      try {
        shareCode = encodeShareCode(project, { stripAssets: true });
      } catch (e2) {
        shareCode = '';
      }
    }
  }

  if (typeof document === 'undefined') return '';
  var card = document.createElement('canvas');
  card.width = 1080;
  card.height = 1440;
  var ctx = card.getContext('2d');
  if (!ctx) return '';

  // 1. Deep Studio Radial Gradient Background
  var bg = ctx.createLinearGradient(0, 0, 1080, 1440);
  bg.addColorStop(0, '#101d29');
  bg.addColorStop(0.55, '#152836');
  bg.addColorStop(1, '#0c151e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1440);

  // Subtle decorative glow
  var glow = ctx.createRadialGradient(540, 480, 60, 540, 480, 580);
  glow.addColorStop(0, 'rgba(97, 223, 243, 0.22)');
  glow.addColorStop(1, 'rgba(97, 223, 243, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 1440);

  // 2. Outer Card Border
  drawRoundedRect(ctx, 36, 36, 1008, 1368, 42);
  ctx.strokeStyle = 'rgba(110, 225, 245, 0.32)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // 3. Header Pill & Mode Badge
  ctx.fillStyle = '#61dff3';
  ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.fillText(lang === 'en' ? 'SOULCODE STUDIO' : '灵码工坊 · SOULCODE', 78, 108);

  var XHS_GENRE_ZH = {
    quest: '冒险',
    arcane: '秘法',
    grandprix: '大奖赛',
    planetfolk: '小星球',
    wilds: '旷野',
    village: '小镇',
    petcare: '萌宠',
    platformer: '跑酷',
    racing: '竞速',
    shooter: '射击',
    dungeon: '地牢',
    merge: '合成',
    duel: '首领战',
    story: '剧情',
    sandbox: '沙盒',
    blank: '空白',
    world: '世界',
  };
  var genreKey = String(project.genre || 'world').toLowerCase();
  var genreLabel = lang === 'en'
    ? String(project.genre || 'WORLD').toUpperCase()
    : (XHS_GENRE_ZH[genreKey] || String(project.genre || '世界').toUpperCase());
  var modeLabel = String((project.mode || '3d')).toUpperCase() + ' · ' + genreLabel;
  ctx.font = '700 24px system-ui, sans-serif';
  var mWidth = Math.max(160, ctx.measureText(modeLabel).width + 44);
  drawRoundedRect(ctx, 1002 - mWidth, 72, mWidth, 48, 24);
  ctx.fillStyle = 'rgba(97, 223, 243, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(97, 223, 243, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#d8f8ff';
  ctx.fillText(modeLabel, 1002 - mWidth + 22, 104);

  // 4. Framed Game Viewport Snapshot (924 x 720)
  var snapX = 78;
  var snapY = 148;
  var snapW = 924;
  var snapH = 720;

  ctx.save();
  drawRoundedRect(ctx, snapX, snapY, snapW, snapH, 28);
  ctx.fillStyle = '#172c38';
  ctx.fill();
  ctx.clip();

  var srcCanvas = opts.sourceCanvas || captureRendererCanvas(opts.renderer, project, opts.sceneIndex);
  var drewSnapshot = false;
  if (srcCanvas && srcCanvas.width > 0 && srcCanvas.height > 0) {
    try {
      var sw = srcCanvas.width;
      var sh = srcCanvas.height;
      var scale = Math.max(snapW / sw, snapH / sh);
      var dw = sw * scale;
      var dh = sh * scale;
      ctx.drawImage(srcCanvas, snapX + (snapW - dw) / 2, snapY + (snapH - dh) / 2, dw, dh);
      drewSnapshot = true;
    } catch (e) {}
  }

  if (!drewSnapshot) {
    var fallbackGrad = ctx.createRadialGradient(540, 500, 40, 540, 500, 460);
    fallbackGrad.addColorStop(0, '#2b5868');
    fallbackGrad.addColorStop(1, '#132530');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(snapX, snapY, snapW, snapH);
    ctx.fillStyle = '#7be6f8';
    ctx.font = '700 84px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✦', 540, 530);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  drawRoundedRect(ctx, snapX, snapY, snapW, snapH, 28);
  ctx.strokeStyle = 'rgba(138, 232, 248, 0.48)';
  ctx.lineWidth = 4;
  ctx.stroke();

  // 5. Project Title & Metric Pills
  var title = String(project.name || 'Crystal Quest').slice(0, 28);
  ctx.fillStyle = '#f2fbff';
  ctx.font = '700 54px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.fillText(title, 78, 952);

  var scenesCount = Array.isArray(project.scenes) ? project.scenes.length : 1;
  var objectsCount = 0;
  if (Array.isArray(project.scenes)) {
    for (var s = 0; s < project.scenes.length; s++) {
      var scObjs = project.scenes[s] && project.scenes[s].objects;
      if (Array.isArray(scObjs)) objectsCount += scObjs.length;
    }
  }
  var goalScore = (project.rules && project.rules.targetScore) || 0;

  var badges = [
    tRednote('xhs.badgeScenes', lang) + ' ' + scenesCount,
    tRednote('xhs.badgeObjects', lang) + ' ' + objectsCount,
    tRednote('xhs.badgeGoal', lang) + ' ' + (opts.score !== undefined ? opts.score : goalScore),
  ];
  var styleId = project && project.world && project.world.style;
  if (styleId && styleId !== 'planetfolk') {
    badges.push(tRednote('xhs.style.' + styleId, lang));
  }

  var bx = 78;
  var by = 988;
  ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  for (var b = 0; b < badges.length; b++) {
    var bText = badges[b];
    var bw = ctx.measureText(bText).width + 36;
    if (bx + bw > 1002) break;
    drawRoundedRect(ctx, bx, by, bw, 54, 16);
    ctx.fillStyle = 'rgba(30, 55, 70, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(105, 206, 226, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#bceff9';
    ctx.fillText(bText, bx + 18, by + 35);
    bx += bw + 14;
  }

  // 6. Compact SOUL1: Code Box — ONLY rendered when the FULL code fits without truncation
  drawRoundedRect(ctx, 78, 1076, 924, 210, 22);
  ctx.fillStyle = 'rgba(15, 28, 38, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(97, 223, 243, 0.3)';
  ctx.lineWidth = 2;
  ctx.stroke();

  var codeLines = splitPosterShareCodeLines(shareCode);
  if (codeLines.length > 0) {
    ctx.fillStyle = '#7adceb';
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillText('SOUL1 GAME CODE', 108, 1110);
    ctx.fillStyle = '#d8eff6';
    ctx.font = '500 16px monospace';
    for (var lineIdx = 0; lineIdx < codeLines.length; lineIdx++) {
      ctx.fillText(codeLines[lineIdx], 108, 1136 + lineIdx * 19);
    }
  } else {
    ctx.fillStyle = '#7adceb';
    ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText(lang === 'en' ? 'Interactive 2D/3D World' : '互动 2D/3D 创想世界', 108, 1145);
    ctx.fillStyle = '#a9cad8';
    ctx.font = '500 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText(
      lang === 'en'
        ? 'Built with custom scenes, rules & behaviors in SoulCode Studio.'
        : '包含自定义场景、地形方块与互动规则，打开小工具即可畅玩与改编。',
      108,
      1198
    );
  }

  // 7. URL-free / QR-free Footer
  ctx.fillStyle = '#89b4c4';
  ctx.font = '600 26px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('✦  ' + tRednote('xhs.posterFooter', lang) + '  ✦', 540, 1352);
  ctx.textAlign = 'left';

  var dataUrl = '';
  try {
    dataUrl = card.toDataURL('image/jpeg', 0.92);
  } catch (e) {
    dataUrl = '';
  }
  card.width = 0;
  card.height = 0;
  return dataUrl;
}

export function openShareCardModal(ctx) {
  if (typeof document === 'undefined') return null;
  if (document.head && !document.getElementById('xhs-share-inline-css')) {
    var st = document.createElement('style');
    st.id = 'xhs-share-inline-css';
    st.textContent =
      'dialog.xhs-share-modal{width:92vw;max-width:520px;max-height:85vh;padding:20px;border:1px solid rgba(97,223,243,0.35);border-radius:20px;background:#14222e;color:#edf7fc;overflow-y:auto}' +
      '.xhs-share-layout{display:flex;flex-direction:column}.xhs-share-layout > * + *{margin-top:12px}' +
      '.xhs-lead{margin:0;font-size:12.5px;line-height:1.55;color:#9bb8c9}' +
      '.xhs-card-preview-wrap{position:relative;width:210px;max-width:60vw;margin:0 auto;border-radius:14px;overflow:hidden;background:#101d28;border:2px solid rgba(97,223,243,0.45)}' +
      '.xhs-card-preview-wrap::before{content:"";display:block;padding-top:133.3333%}' +
      '.xhs-card-preview{position:absolute;top:0;right:0;bottom:0;left:0;width:100%;height:100%;display:block;object-fit:cover}' +
      '.xhs-share-fields{display:flex;flex-direction:column}.xhs-share-fields > * + *{margin-top:10px}' +
      '.xhs-field-group{display:flex;align-items:stretch;flex-direction:column}.xhs-field-label{display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;font-size:11px;font-weight:600;color:#9ab5c5}' +
      '.xhs-input,.xhs-textarea{width:100%;padding:10px 12px;border:1px solid #355063;border-radius:10px;background:#0f1a24;color:#e4f4fc;font-size:12.5px;line-height:1.45}' +
      '.xhs-code-textarea{font-family:monospace;font-size:11px;background:#0c141c;color:#7ee4f7;word-break:break-all}' +
      '.xhs-modal-actions{display:flex;flex-wrap:wrap;align-items:center;margin:-4px}.xhs-modal-actions > button{margin:4px;flex:1 1 130px;min-height:44px}' +
      '.xhs-tip-btn{min-height:44px;background:rgba(239,196,95,0.16);border:1px solid rgba(239,196,95,0.55);color:#ffe39e}';
    document.head.appendChild(st);
  }
  var opts = ctx || {};
  var project = opts.project || { name: 'Crystal Quest', mode: '3d', genre: 'quest', scenes: [{ objects: [] }], rules: { targetScore: 5 } };
  var lang = typeof opts.getLang === 'function'
    ? opts.getLang()
    : (opts.lang || (document.documentElement && document.documentElement.lang === 'en' ? 'en' : 'zh-CN'));
  var toast = typeof opts.toast === 'function' ? opts.toast : function () {};

  var shareCode = '';
  try {
    shareCode = encodeShareCode(project);
  } catch (e) {
    try {
      shareCode = encodeShareCode(project, { stripAssets: true });
    } catch (e2) {
      shareCode = '';
    }
  }

  var posterDataUrl = renderShareCardDataUrl({
    project: project,
    renderer: opts.renderer,
    sceneIndex: opts.sceneIndex,
    lang: lang,
    shareCode: shareCode,
    score: opts.score,
  });

  var existing = document.getElementById('xhs-share-modal');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  var dlg = document.createElement('dialog');
  dlg.id = 'xhs-share-modal';
  dlg.className = 'xhs-modal xhs-share-modal';

  var defaultTitle = Array.from(project.name || tRednote('share.defaultNoteTitle', lang))
    .slice(0, LIMITS.xhsPostTitleChars)
    .join('');
  var defaultContent = tRednote('share.defaultNoteContent', lang);

  dlg.innerHTML =
    '<div class="modal-top">' +
      '<span class="tiny-label">' + tRednote('share.title', lang) + '</span>' +
      '<button type="button" class="icon-button" id="xhs-share-close" aria-label="' + tRednote('xhs.close', lang) + '">✕</button>' +
    '</div>' +
    '<div class="xhs-share-layout">' +
      '<p class="xhs-lead">' + tRednote('share.subtitle', lang) + '</p>' +
      '<div class="xhs-card-preview-wrap">' +
        '<img id="xhs-card-preview-img" class="xhs-card-preview" alt="Share Card Preview" />' +
      '</div>' +
      '<div class="xhs-share-fields">' +
        '<div class="xhs-field-group">' +
          '<label class="xhs-field-label" for="xhs-note-title"><span>' + tRednote('share.noteTitleLabel', lang) + '</span></label>' +
          '<input id="xhs-note-title" class="xhs-input" type="text" maxlength="20" />' +
        '</div>' +
        '<div class="xhs-field-group">' +
          '<label class="xhs-field-label" for="xhs-note-content"><span>' + tRednote('share.noteContentLabel', lang) + '</span></label>' +
          '<textarea id="xhs-note-content" class="xhs-textarea" maxlength="1000"></textarea>' +
        '</div>' +
      '</div>' +
      '<div class="xhs-modal-actions">' +
        '<button type="button" class="button primary xhs-action-primary" id="xhs-post-note-btn">' + tRednote('share.postNote', lang) + '</button>' +
        '<button type="button" class="button xhs-action-secondary" id="xhs-save-album-btn">' + tRednote('share.saveAlbum', lang) + '</button>' +
        '<button type="button" class="button xhs-action-secondary" id="xhs-share-card-btn">' + tRednote('share.shareFriend', lang) + '</button>' +
        '<button type="button" class="button xhs-action-secondary" id="xhs-comment-btn">' + tRednote('share.postComment', lang) + '</button>' +
      '</div>' +
      '<button type="button" class="button wide-button xhs-tip-btn" id="xhs-reward-btn">' + tRednote('xhs.rewardAuthor', lang) + '</button>' +
      '<div class="xhs-field-group">' +
        '<label class="xhs-field-label" for="xhs-share-code-text"><span>' + tRednote('share.copyCodeHint', lang) + '</span><button type="button" class="button xhs-action-secondary" id="xhs-copy-code-btn">' + tRednote('share.copyBtn', lang) + '</button></label>' +
        '<textarea id="xhs-share-code-text" class="xhs-textarea xhs-code-textarea" readonly></textarea>' +
      '</div>' +
      '<div class="xhs-field-group">' +
        '<textarea id="xhs-import-code-input" class="xhs-textarea xhs-code-textarea" placeholder="' + tRednote('share.importPlaceholder', lang) + '"></textarea>' +
        '<button type="button" class="button wide-button" id="xhs-import-code-btn">' + tRednote('share.importCode', lang) + '</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(dlg);

  var previewImg = dlg.querySelector('#xhs-card-preview-img');
  if (previewImg && posterDataUrl) previewImg.src = posterDataUrl;

  var titleInput = dlg.querySelector('#xhs-note-title');
  if (titleInput) titleInput.value = defaultTitle;

  var contentInput = dlg.querySelector('#xhs-note-content');
  if (contentInput) contentInput.value = defaultContent;

  var codeBox = dlg.querySelector('#xhs-share-code-text');
  if (codeBox) {
    codeBox.value = shareCode;
    codeBox.onclick = function () {
      try { codeBox.select(); } catch (e) {}
    };
  }
  var copyCodeBtn = dlg.querySelector('#xhs-copy-code-btn');
  if (copyCodeBtn) {
    copyCodeBtn.onclick = async function () {
      if (codeBox) { try { codeBox.select(); } catch (e) {} }
      var res = await copyText(shareCode);
      toast(res && res.ok ? tRednote('share.copiedCode', lang) : tRednote('share.copyFallback', lang));
    };
  }

  var closeBtn = dlg.querySelector('#xhs-share-close');
  var closeModal = function () {
    if (typeof dlg.close === 'function' && dlg.open) {
      try { dlg.close(); } catch (e) {}
    }
    dlg.removeAttribute('open');
    if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
  };
  if (closeBtn) closeBtn.onclick = closeModal;
  dlg.addEventListener('close', function () {
    if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
  });
  dlg.addEventListener('click', function (e) {
    if (e.target === dlg) {
      var r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
        closeModal();
      }
    }
  });

  var postNoteBtn = dlg.querySelector('#xhs-post-note-btn');
  if (postNoteBtn) {
    postNoteBtn.onclick = async function () {
      var res = await postNoteWithImage({
        title: titleInput ? titleInput.value : defaultTitle,
        content: contentInput ? contentInput.value : defaultContent,
        imageDataUri: posterDataUrl,
      });
      toast(res && res.ok ? tRednote('share.noteOpened', lang) : tRednote('share.unsupported', lang));
    };
  }

  var saveAlbumBtn = dlg.querySelector('#xhs-save-album-btn');
  if (saveAlbumBtn) {
    saveAlbumBtn.onclick = async function () {
      var res = await saveImageDataUriToAlbum(posterDataUrl);
      toast(res && res.ok ? tRednote('share.albumSaved', lang) : tRednote('share.unsupported', lang));
    };
  }

  var shareBtn = dlg.querySelector('#xhs-share-card-btn');
  if (shareBtn) {
    shareBtn.onclick = async function () {
      var res = await shareMiniTool({ type: 'image', imageDataUri: posterDataUrl });
      toast(res && res.ok ? tRednote('share.sharedOk', lang) : tRednote('share.unsupported', lang));
    };
  }

  var commentBtn = dlg.querySelector('#xhs-comment-btn');
  if (commentBtn) {
    commentBtn.onclick = async function () {
      var meta = buildCommentAndSnapshotPayload({
        project: project,
        shareCode: shareCode,
        baseContent: contentInput ? contentInput.value : defaultContent,
      });
      var res = await openCommentComposer({
        content: meta.content,
        imageDataUri: posterDataUrl,
        snapshotInfo: meta.snapshotInfo,
      });
      toast(res && res.ok ? tRednote('share.commentOpened', lang) : tRednote('share.unsupported', lang));
    };
  }

  var rewardBtn = dlg.querySelector('#xhs-reward-btn');
  if (rewardBtn) {
    canRewardAuthor().then(function (supported) {
      if (!supported && xhsSdk.isXhsEnv()) {
        rewardBtn.hidden = true;
      }
    });
    rewardBtn.onclick = async function () {
      var res = await rewardAuthor();
      toast(res && res.ok ? tRednote('xhs.rewardThanks', lang) : tRednote('share.unsupported', lang));
    };
  }

  var importBtn = dlg.querySelector('#xhs-import-code-btn');
  var importInput = dlg.querySelector('#xhs-import-code-input');
  if (importBtn && importInput) {
    importBtn.onclick = async function () {
      try {
        var rawCode = importInput.value.trim();
        var decoded = decodeShareCode(rawCode);
        if (typeof opts.onImportProject === 'function') {
          var ok = await opts.onImportProject(decoded);
          if (ok !== false) closeModal();
        } else {
          toast(tRednote('share.importSuccess', lang));
          closeModal();
        }
      } catch (e) {
        toast(tRednote('share.importError', lang));
      }
    };
  }

  if (typeof dlg.showModal === 'function') {
    dlg.showModal();
  } else {
    dlg.setAttribute('open', '');
  }
  return dlg;
}

registerShareCardModalHandler(openShareCardModal);

export default {
  POSTER_CODE_LINE_LEN: POSTER_CODE_LINE_LEN,
  POSTER_CODE_MAX_LINES: POSTER_CODE_MAX_LINES,
  POSTER_CODE_MAX_CHARS: POSTER_CODE_MAX_CHARS,
  canFitFullShareCodeOnPoster: canFitFullShareCodeOnPoster,
  splitPosterShareCodeLines: splitPosterShareCodeLines,
  buildCommentAndSnapshotPayload: buildCommentAndSnapshotPayload,
  renderShareCardDataUrl: renderShareCardDataUrl,
  openShareCardModal: openShareCardModal,
};
