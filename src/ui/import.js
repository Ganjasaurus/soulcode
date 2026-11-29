// File / project / app-bridge imports, extracted from the studio monolith.
// createImporter(api) -> { importAssets, importProject, handleRfImport, fileData }. Pure helpers are exported for tests.
import {object, validateProject, clamp, MAX_MODEL_BYTES, MAX_MEDIA_BYTES, MAX_TOTAL_ASSET_BYTES, dataUrlBytes} from '../model.js';
import {bounds} from '../terrain.js';
import {MAX_CLAI_BYTES, isClaiFilename, looksLikeClaiJsonBytes, convertClaiBytesToGlb} from '../clai-loader.js';

const MAX_ASSETS = 60;
const MAX_SCENE_OBJECTS = 200;
const MAX_PROJECT_FILE_BYTES = 64 * 1024 * 1024;
const MB = 1024 * 1024;
const mbOf = function (bytes) { return Math.round(bytes / MB); };

// ---------------------------------------------------------------- pure helpers
export function bytesToBase64(u8) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(bin);
}

export function fileExt(name) {
  return (String(name || '').split('.').pop() || '').toLowerCase();
}

export function isProjectFilename(name) { return /\.(soulcode|json)$/i.test(name); }
export function isModelFilename(name) { return /\.(glb|gltf|obj)$/i.test(name); }
export function isAudioFile(name, type) { return /^audio\//.test(type || '') || /\.(mp3|wav|ogg|m4a)$/i.test(name); }
export function isImageType(type) { return /^image\/(png|jpeg|webp|gif)$/.test(type || ''); }

// Format of a model file / packet: glb | gltf | obj.
export function modelFormat(name, type, isGlb) {
  if (isGlb) return 'glb';
  const ext = fileExt(name);
  if (ext === 'obj' || /model\/obj/i.test(type || '')) return 'obj';
  if (ext === 'gltf' || /model\/gltf\+json/i.test(type || '')) return 'gltf';
  return 'glb';
}

export function modelMime(format) {
  return format === 'obj' ? 'model/obj' : format === 'gltf' ? 'model/gltf+json' : 'model/gltf-binary';
}

const AUDIO_SUBTYPE = {mp3: 'mpeg', wav: 'wav', ogg: 'ogg', m4a: 'mp4'};
export function audioMimeForExt(name) { return 'audio/' + (AUDIO_SUBTYPE[fileExt(name)] || 'mpeg'); }

// FileReader gives application/octet-stream for some audio files; force an audio/* header from the extension.
export function fixAudioDataUrl(src, name) {
  if (src.indexOf('data:audio/') === 0) return src;
  return src.replace(/^data:[^;,]*;/, 'data:' + audioMimeForExt(name) + ';');
}

export function rfAudioMime(mime, name) {
  return /^audio\/[a-z0-9.+-]+$/i.test(mime || '') ? mime : audioMimeForExt(name);
}

// What a file is, judged by name/type alone. `clai` says the content was already recognised as a CLAI snapshot.
export function classifyFile(file, opts) {
  const clai = !!(opts && opts.clai);
  const name = file.name || '', type = file.type || '';
  if (isImageType(type)) return 'image';
  if (clai || isClaiFilename(name)) return 'clai';
  if (isModelFilename(name) || /^model\/(gltf-binary|gltf\+json|obj)$/i.test(type)) return 'model';
  if (isAudioFile(name, type)) return 'audio';
  return 'unknown';
}

export function loadImage(src) {
  return new Promise(function (resolve, reject) {
    const im = new Image();
    im.onload = function () { resolve(im); };
    im.onerror = function () { reject(new Error('image')); };
    im.src = src;
  });
}

export function fileData(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error); };
    reader.readAsDataURL(file);
  });
}

export function readBlobAsText(blob) {
  if (blob && typeof blob.text === 'function') {
    try { return Promise.resolve(blob.text()); } catch (e) { /* fall back to FileReader */ }
  }
  return new Promise(function (resolve, reject) {
    if (typeof FileReader === 'undefined') { reject(new Error('FileReader unavailable')); return; }
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result == null ? '' : reader.result)); };
    reader.onerror = function () { reject(reader.error || new Error('readAsText failed')); };
    reader.readAsText(blob);
  });
}

export function readBlobAsArrayBuffer(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') {
    try { return Promise.resolve(blob.arrayBuffer()); } catch (e) { /* fall back to FileReader */ }
  }
  return new Promise(function (resolve, reject) {
    if (typeof FileReader === 'undefined') { reject(new Error('FileReader unavailable')); return; }
    const reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error || new Error('readAsArrayBuffer failed')); };
    reader.readAsArrayBuffer(blob);
  });
}

// Downscale an image data URL so its longest side is at most 1024 px; returns {src, width, height}.
async function shrinkImage(dataUrl, guardZero) {
  const im = await loadImage(dataUrl);
  const c = document.createElement('canvas');
  const ratio = Math.min(1, 1024 / Math.max(guardZero ? 1 : 0, im.width, im.height));
  c.width = Math.max(1, Math.round(im.width * ratio));
  c.height = Math.max(1, Math.round(im.height * ratio));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return {src: c.toDataURL('image/png'), width: c.width, height: c.height};
}

export function createImporter(api) {
  const t = api.t, toast = api.toast;

  const utf8Bytes = function (s) {
    if (!s) return 0;
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).byteLength;
    return s.length;
  };
  const assetBytes = function (a) {
    if (!a) return 0;
    return dataUrlBytes(a.src || '') +
      (a.src && a.thumb ? dataUrlBytes(a.thumb) : (!a.src ? dataUrlBytes(a.thumb || '') : 0)) +
      (a.creature ? utf8Bytes(JSON.stringify(a.creature)) : 0) +
      (a.voxel ? utf8Bytes(JSON.stringify(a.voxel)) : 0) +
      (a.song ? utf8Bytes(JSON.stringify(a.song)) : 0);
  };
  const totalBytes = function (list) {
    return (list || []).reduce(function (n, a) { return n + assetBytes(a); }, 0);
  };

  async function importProject(file, opts) {
    const fromAssets = !!(opts && opts.fromAssets);
    const name = file.name;
    if (isClaiFilename(name) || isModelFilename(name)) {
      if (isClaiFilename(name) && file.size > MAX_CLAI_BYTES) { toast(t('import.err.claiTooLarge', {name: name, mb: mbOf(MAX_CLAI_BYTES)})); return; }
      api.closeModal();
      if (!fromAssets) await importAssets([file], undefined, {fromProject: true, forceClai: isClaiFilename(name)});
      return;
    }
    if (file.size > MAX_PROJECT_FILE_BYTES) { toast(t('import.err.projectTooLarge', {mb: mbOf(MAX_PROJECT_FILE_BYTES)})); return; }
    try {
      const parsed = JSON.parse(await readBlobAsText(file));
      if (parsed && typeof parsed === 'object' && parsed.format === 'clai') {
        if (file.size > MAX_CLAI_BYTES) { toast(t('import.err.claiTooLarge', {name: name, mb: mbOf(MAX_CLAI_BYTES)})); return; }
        api.closeModal();
        await importAssets([file], undefined, {fromProject: true, forceClai: true});
        return;
      }
      const p = validateProject(parsed);
      if (!await api.saveNow()) return;
      p.id = api.uid();
      p.updated = Date.now();
      api.activateProject(p);
      api.closeModal();
      toast(t('import.project.ok'));
    } catch (e) {
      toast((e && e.message) || t('import.err.project'));
    }
  }

  async function importAssets(files, pos, opts) {
    const fromProject = !!(opts && opts.fromProject), forceClai = !!(opts && opts.forceClai);
    if (api.getSession()) { toast(t('import.err.playing')); return; }
    const startProjectId = api.getProject().id;
    const incoming = Array.from(files);
    if (!fromProject && !forceClai && incoming.length === 1 && isProjectFilename(incoming[0].name) && !isClaiFilename(incoming[0].name)) {
      if (incoming[0].size > MAX_CLAI_BYTES) { await importProject(incoming[0], {fromAssets: true}); return; }
      let isClaiJson = false;
      if (/\.json$/i.test(incoming[0].name)) {
        try {
          isClaiJson = looksLikeClaiJsonBytes(await readBlobAsArrayBuffer(incoming[0]));
        } catch (e) {
          isClaiJson = false;
        }
      }
      if (!isClaiJson) { await importProject(incoming[0], {fromAssets: true}); return; }
    }
    const added = [];
    for (const f of incoming) {
      if (api.getProject().assets.length + added.length >= MAX_ASSETS) { toast(t('import.err.maxAssets', {max: MAX_ASSETS})); break; }
      let claiBuf = null;
      const isClaiByName = forceClai || isClaiFilename(f.name);
      if (!isClaiByName && /\.json$/i.test(f.name) && f.size <= MAX_CLAI_BYTES) {
        try { const cand = await readBlobAsArrayBuffer(f); if (looksLikeClaiJsonBytes(cand)) claiBuf = cand; } catch (e) { /* not a CLAI file */ }
      }
      const type = classifyFile(f, {clai: isClaiByName || claiBuf !== null});
      const isClaiFile = type === 'clai';
      const isModelFile = isClaiFile || type === 'model';
      if (isClaiFile && f.size > MAX_CLAI_BYTES) { toast(t('import.err.claiTooLarge', {name: f.name, mb: mbOf(MAX_CLAI_BYTES)})); continue; }
      const maxBytes = isModelFile ? MAX_MODEL_BYTES : MAX_MEDIA_BYTES;
      if (!isClaiFile && f.size > maxBytes) { toast(t('import.err.tooLarge', {name: f.name, mb: mbOf(maxBytes)})); continue; }
      let kind, src, width = 1, height = 1, format, assetName = f.name.slice(0, 60);
      try {
        if (type === 'image') {
          kind = 'image';
          const small = await shrinkImage(await fileData(f), false);
          src = small.src; width = small.width; height = small.height;
        } else if (isClaiFile) {
          kind = 'model'; format = 'glb';
          const glbBytes = convertClaiBytesToGlb(claiBuf || await readBlobAsArrayBuffer(f));
          if (glbBytes.byteLength > MAX_MODEL_BYTES) { toast(t('import.err.tooDetailed', {name: f.name, mb: mbOf(MAX_MODEL_BYTES)})); continue; }
          src = 'data:model/gltf-binary;base64,' + bytesToBase64(glbBytes);
          assetName = f.name.replace(/\.clai\.json$/i, '.clai').slice(0, 60);
        } else if (isModelFile) {
          kind = 'model';
          format = modelFormat(f.name, f.type, false);
          const buf = await readBlobAsArrayBuffer(f);
          src = 'data:' + modelMime(format) + ';base64,' + bytesToBase64(new Uint8Array(buf));
        } else if (type === 'audio') {
          kind = 'audio';
          src = fixAudioDataUrl(await fileData(f), f.name);
          const audio = new Audio();
          if (f.type && !audio.canPlayType(f.type)) toast(t('import.err.audioFormat', {name: f.name}));
        } else {
          toast(t('import.err.unsupported'));
          continue;
        }
        const total = totalBytes(api.getProject().assets) + totalBytes(added) + dataUrlBytes(src);
        if (total > MAX_TOTAL_ASSET_BYTES) { toast(t('import.err.full', {mb: mbOf(MAX_TOTAL_ASSET_BYTES)})); continue; }
        const asset = {id: api.uid(), kind: kind, name: assetName, src: src, width: width, height: height};
        if (format) asset.format = format;
        added.push(asset);
      } catch (e) {
        toast(t('import.err.open', {name: f.name}));
      }
    }
    if (!added.length) return;
    if (api.getProject().id !== startProjectId) return;
    if (api.getSession()) { toast(t('import.err.playing')); return; }
    const liveProject = api.getProject();
    const roomCount = Math.max(0, MAX_ASSETS - liveProject.assets.length);
    let roomBytes = Math.max(0, MAX_TOTAL_ASSET_BYTES - totalBytes(liveProject.assets));
    const finalAdded = [];
    for (let i = 0; i < added.length && finalAdded.length < roomCount; i++) {
      const sz = assetBytes(added[i]);
      if (sz > roomBytes) continue;
      roomBytes -= sz;
      finalAdded.push(added[i]);
    }
    if (!finalAdded.length) { toast(t('import.err.full', {mb: mbOf(MAX_TOTAL_ASSET_BYTES)})); return; }
    added.length = 0;
    finalAdded.forEach(function (a) { added.push(a); });
    api.finishBuild(false);
    api.finishPath();
    api.change(function () {
      const project = api.getProject(), scene = api.getScene();
      added.forEach(function (a) { project.assets.push(a); });
      if (pos) {
        const placeable = added.find(function (a) { return a.kind === 'image' || a.kind === 'model'; });
        if (placeable && scene.objects.length < MAX_SCENE_OBJECTS) {
          const isPlanet = Boolean(scene.map && scene.map.worldShape === 'planet');
          const pz = (!isPlanet && project.camera.preset === 'side') ? 0.5 : pos.z;
          const o = object(placeable.kind, pos.x, pz, {y: pos.y || 0, assetId: placeable.id, name: placeable.name});
          scene.objects.push(o);
          api.setUiState({selectedId: o.id});
        }
      }
    });
    if (added.some(function (a) { return a.kind === 'image' || a.kind === 'model'; })) api.setUiState({category: 'Yours', panel: 'assets', libraryTab: 'library'});
    else api.setUiState({panel: 'sounds'});
    api.renderAll();
    toast(t(added.length === 1 ? 'import.added.one' : 'import.added.many', {n: added.length}));
  }

  async function handleRfImport(pkt) {
    if (api.getSession()) api.stopGame();
    const startProjectId = api.getProject().id;
    if (api.getProject().assets.length >= MAX_ASSETS) { toast(t('import.err.maxAssets', {max: MAX_ASSETS})); return; }
    const totalUsed = function () { return totalBytes(api.getProject().assets); };
    const fullMsg = function () { return t('import.err.fullShort', {mb: mbOf(MAX_TOTAL_ASSET_BYTES)}); };
    const larger = function (mb) { toast(t('import.rf.larger', {name: pkt.name, mb: mb})); };
    const resolveRfSpot = function () {
      const sc = api.getScene();
      const m = sc && sc.map;
      const isPlanet = Boolean(m && m.worldShape === 'planet');
      if (typeof api.defaultPlacementSpot === 'function') {
        const sp = api.defaultPlacementSpot();
        if (sp) {
          const sideCam = !isPlanet && api.getProject().camera.preset === 'side';
          return {x: sp.x, y: sp.y || 0, z: sideCam ? 0.5 : sp.z};
        }
      }
      if (isPlanet) {
        const pR = (m.planet && m.planet.radius) || 18;
        return {x: 0, y: pR, z: 0};
      }
      const lim = bounds(sc, 0.1);
      const renderer = api.getRenderer();
      const pan = (renderer && renderer.pan) || {};
      const side = api.getProject().camera.preset === 'side';
      return {x: clamp(Math.round((pan.x || 0) * 2) / 2, lim.minX, lim.maxX), y: 0, z: side ? 0.5 : clamp(Math.round((pan.z || 0) * 2) / 2, lim.minZ, lim.maxZ)};
    };
    const spot = resolveRfSpot();
    try {
      if (pkt.kind === 'image') {
        if (pkt.bytes.byteLength > MAX_MEDIA_BYTES) { larger(mbOf(MAX_MEDIA_BYTES)); return; }
        const small = await shrinkImage(await fileData(pkt.blob), true);
        if (api.getProject().id !== startProjectId) return;
        if (api.getProject().assets.length >= MAX_ASSETS) { toast(t('import.err.maxAssets', {max: MAX_ASSETS})); return; }
        if (totalUsed() + dataUrlBytes(small.src) > MAX_TOTAL_ASSET_BYTES) { toast(fullMsg()); return; }
        const asset = {id: api.uid(), kind: 'image', name: pkt.name.slice(0, 60), src: small.src, width: small.width, height: small.height, pixelArt: false};
        api.finishBuild(false); api.finishPath(); api.closeModal();
        api.change(function () {
          const project = api.getProject(), scene = api.getScene();
          project.assets.push(asset);
          if (pkt.role === 'backdrop') {
            if (!project.world) project.world = {backdropAssetId: ''};
            project.world.backdropAssetId = asset.id;
          } else if (scene.objects.length < MAX_SCENE_OBJECTS) {
            const o = object('image', spot.x, spot.z, {y: spot.y, assetId: asset.id, name: asset.name, billboard: ['screen', 'upright', 'flat', 'wall'].indexOf(pkt.role) >= 0 ? pkt.role : 'upright'});
            scene.objects.push(o);
            api.setUiState({selectedId: o.id});
          }
        });
        if (pkt.role === 'backdrop') { api.setUiState({panel: 'world'}); api.renderAll(); toast(t('import.rf.backdrop', {name: asset.name})); }
        else { api.setUiState({category: 'Yours', panel: 'assets', libraryTab: 'library'}); api.renderAll(); toast(t('import.rf.image', {name: asset.name})); }
      } else if (pkt.kind === 'model3d' || pkt.kind === 'clai') {
        const isClaiPkt = pkt.kind === 'clai' || isClaiFilename(pkt.name) || looksLikeClaiJsonBytes(pkt.bytes);
        if (isClaiPkt && pkt.bytes.byteLength > MAX_CLAI_BYTES) { larger(mbOf(MAX_CLAI_BYTES)); return; }
        const u8 = isClaiPkt ? convertClaiBytesToGlb(pkt.bytes) : new Uint8Array(pkt.bytes);
        if (u8.byteLength > MAX_MODEL_BYTES) { larger(mbOf(MAX_MODEL_BYTES)); return; }
        if (api.getProject().id !== startProjectId) return;
        if (api.getProject().assets.length >= MAX_ASSETS) { toast(t('import.err.maxAssets', {max: MAX_ASSETS})); return; }
        const isGlb = isClaiPkt || (u8.length >= 4 && u8[0] === 0x67 && u8[1] === 0x6c && u8[2] === 0x54 && u8[3] === 0x46);
        const format = modelFormat(pkt.name, pkt.mime, isGlb);
        const src = 'data:' + modelMime(format) + ';base64,' + bytesToBase64(u8);
        if (totalUsed() + dataUrlBytes(src) > MAX_TOTAL_ASSET_BYTES) { toast(fullMsg()); return; }
        const displayName = pkt.name.replace(/\.clai\.json$/i, '.clai').slice(0, 60);
        const asset = {id: api.uid(), kind: 'model', format: format, name: displayName, src: src, width: 1, height: 1, pixelArt: false};
        api.finishBuild(false); api.finishPath(); api.closeModal();
        api.change(function () {
          const project = api.getProject(), scene = api.getScene();
          project.assets.push(asset);
          if (scene.objects.length < MAX_SCENE_OBJECTS) {
            const cleanName = asset.name.replace(/\.(clai\.json|clai|glb|gltf|obj)$/i, '') || asset.name;
            const extra = pkt.role === 'avatar' || pkt.role === 'character' ? {behaviors: [{type: 'control', enabled: true, speed: 4.2}, {type: 'jump', enabled: true, power: 6}]} : {};
            const o = object('model', spot.x, spot.z, Object.assign({y: spot.y, assetId: asset.id, name: cleanName}, extra));
            scene.objects.push(o);
            api.setUiState({selectedId: o.id});
          }
        });
        api.setUiState({category: 'Yours', panel: 'assets', libraryTab: 'library'});
        api.renderAll();
        toast(t('import.rf.model', {name: asset.name}));
      } else if (pkt.kind === 'audio') {
        if (pkt.bytes.byteLength > MAX_MEDIA_BYTES) { larger(mbOf(MAX_MEDIA_BYTES)); return; }
        if (totalUsed() + pkt.bytes.byteLength > MAX_TOTAL_ASSET_BYTES) { toast(fullMsg()); return; }
        const src = 'data:' + rfAudioMime(pkt.mime, pkt.name) + ';base64,' + bytesToBase64(new Uint8Array(pkt.bytes));
        const asset = {id: api.uid(), kind: 'audio', name: pkt.name.slice(0, 60), src: src, width: 1, height: 1, pixelArt: false};
        const curMusic = api.getProject().music;
        const autoMusic = !curMusic || (pkt.role === 'music' && String(curMusic).indexOf('theme:') === 0);
        api.finishBuild(false); api.finishPath(); api.closeModal();
        api.change(function () { api.getProject().assets.push(asset); if (autoMusic) api.getProject().music = asset.id; }, false);
        api.setUiState({panel: 'sounds'});
        api.renderAll();
        toast(autoMusic ? t('import.rf.song') : t('import.rf.sound', {name: asset.name}));
      }
    } catch (e) {
      toast(t('import.rf.fail', {name: pkt.name}));
    }
  }

  return {
    importAssets: importAssets,
    importProject: importProject,
    handleRfImport: handleRfImport,
    fileData: fileData,
  };
}
