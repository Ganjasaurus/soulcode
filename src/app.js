import './starters.js';
import {ASSETS,BEHAVIORS,getTemplates,clone,uid,clamp,object,scene,makeBehavior,makeProject,validateProject,has,cameraDefaults,CAMERA_PRESETS} from './model.js';
import {bounds,paintCell,SHAPES,MAX_BLOCKS,TerrainIndex} from './terrain.js';
import {baseHeightAt} from './world-geo.js';
import {buildShelf,cameraDialog,nameOf,syncTerrainSubtab} from './workbench.js';
import * as spriteMod from './sprite-studio.js';
import * as voxelMod from './voxel-studio.js';
import * as audioMod from './audio-synth.js';
import * as vfxStudioMod from './vfx-studio.js';
import * as forgeMod from './forge/creature-forge.js';
import {memoryManager} from './memory-manager.js';
import * as clayEngine from './forge/clay-engine.js';
import * as rigEngine from './forge/rig-engine.js';
import * as mocapEngine from './forge/mocap-engine.js';
forgeMod.initCreatureForgeDeps({memoryManager,clayEngine,rigEngine,mocapEngine});
import {Renderer,VISUAL_STYLE_DEFS} from './renderer.js';
import {VFX_PRESET_DEFS} from './vfx.js';
import {decodeShareCode} from './codec.js';
import {getLaunchPayload} from './xhs-sdk.js';
import {GameSession,playerStyles,renderTouchControlsMarkup} from './runtime.js';
import {icon,art,esc} from './art.js';
import * as storage from './storage.js';
import {installRfImportReceiver,clearPlayLaunchUrl} from './rf-bridge.js';
import {isConsole,start as startConsoleKit,allowContextMenu} from './console-kit.js';
import {parseSoulScript,printSoulScript} from './soulscript.js';
import {t,tn,getLang,toggleLang,onLang,initLang,has as hasKey} from './i18n.js';
import {createExporter,dataUrlToBlob} from './ui/export.js';
import {exportFile} from './export-file.js';
import {createImporter} from './ui/import.js';
import * as logicMod from './ui/logic-editor.js';
import {createWheel} from './ui/wheel.js';
import {getPlatform,UI_PANEL_MAP,VISUAL_STYLES,VOICE_STYLES,VFX_PRESETS,VFX_TRIGGERS,DIALOGUE_ACTIONS,XHS_STORAGE_KEYS,SKYBOX_PRESETS,CONTROL_LAYOUTS,CONTROL_SLOTS,SPELL_ELEMENTS} from './contracts.js';

const {saveProject,allProjects,loadProject,lastId,backend,persistent,isHydrating,whenHydrated}=storage;
initLang();
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const MOBILE_QUERY='(max-width:899px)',isMobile=()=>matchMedia(MOBILE_QUERY).matches;
const SWATCHES=['#41d9f2','#ab8cff','#ffca76','#45b891','#f08d9f','#f1f5f2'];
const SCULPT_TOOLS=['raise','lower','smooth','flatten','biome'];
const isSculptBrush=()=>SCULPT_TOOLS.indexOf(brush.tool)>=0;
let project=null,viewMode='3d',sceneIndex=0,selectedId=null,renderer,session=null,panel='assets',libraryTab='library',category='All',search='',tool='select',pathMode=false,history=[],future=[],saveTimer,toastTimer,previewAudio,saveRevision=0,buildMode=false,switching=false,touched=false,bootReady=false,editorPaused=false,logicHandle=null,activeStudioHandle=null;
let ctrlPreviewOn=false,activeCtrlSlot='action',ctrlDetailsOpen=false,ctrlCustOpen=false,perfDetailsOpen=false,lastPerfUiT=0,lastSaveKey='';
let fallbackTerrain=null,fallbackMapRef=null;
const brush={tool:'floor',shape:'cube',tile:'grass',layer:0,erase:false,rot:0,radius:3,strength:0.6,lastSculptTool:'raise',lastBlockTool:'floor',tabByScene:{},activeSceneId:''};
const viewport=$('#viewport'),modal=$('#modal');
function resetEditorTerrain(){fallbackTerrain=null;fallbackMapRef=null;}
function getEditorTerrain(){const sc=currentScene();if(renderer&&renderer.terrainIndex&&renderer.map===sc.map)return renderer.terrainIndex;if(!fallbackTerrain||fallbackMapRef!==sc.map){fallbackTerrain=new TerrainIndex({theme:sc.theme,map:sc.map});fallbackMapRef=sc.map;}return fallbackTerrain;}
function syncCtrlPreviewOverlay(){let host=$('#studio-ctrl-preview');if(!ctrlPreviewOn||session||!project){if(host)host.remove();return;}if(!host){host=document.createElement('div');host.id='studio-ctrl-preview';host.setAttribute('aria-hidden','true');viewport.appendChild(host);}const html=renderTouchControlsMarkup(project,t,{studioPreview:true,viewportWidth:viewport.clientWidth||innerWidth});if(host._lastHtml!==html){host.innerHTML=html;host._lastHtml=html;host.querySelectorAll('button').forEach(b=>{b.tabIndex=-1;b.disabled=true;});}}
function formatPerfStats(){const s=(renderer&&typeof renderer.getStats==='function')?renderer.getStats():{drawCalls:0,triangles:0,batchedObjects:0,activeChunks:0,fps:0};return t('world.perfStats',{draws:s.drawCalls||0,tris:s.triangles||0,batched:s.batchedObjects||0,chunks:s.activeChunks||0})+(s.fps?' · '+s.fps+' fps':'');}
function syncPerfHudOverlay(){let pill=$('#perf-hud-pill');const show=Boolean(project&&project.world&&project.world.perfHud&&!document.hidden);if(!show){if(pill)pill.hidden=true;return;}if(!pill){pill=document.createElement('div');pill.id='perf-hud-pill';pill.className='perf-hud-pill';viewport.appendChild(pill);}pill.hidden=false;pill.textContent=formatPerfStats();}
function injectCss(){const k='studios'+'Css',parts=[playerStyles,spriteMod[k],voxelMod[k],audioMod[k],vfxStudioMod.vfxStudioCss,logicMod.logicEditorCss,forgeMod.creatureForgeCss].filter(s=>typeof s==='string'&&s);const style=document.createElement('style');style.textContent=parts.join('\n');document.head.appendChild(style);}
const currentScene=()=>project.scenes[sceneIndex];const selected=()=>currentScene().objects.find(o=>o.id===selectedId);
function destroyActiveStudio(){if(!activeStudioHandle)return;const h=activeStudioHandle;activeStudioHandle=null;if(typeof h.destroy==='function'){try{h.destroy();}catch(e){}}}
function flushLogic(){if(logicHandle&&typeof logicHandle.flushPending==='function'){try{logicHandle.flushPending();}catch(e){}}}
function hydrate(root=document){root.querySelectorAll('[data-icon]').forEach(e=>{e.innerHTML=icon(e.dataset.icon);});}
function toast(msg){$('#toast').textContent=msg;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3000);}
function snapshot(){return {...clone({...project,assets:[]}),assets:project.assets.slice()};}
function makeSnapshotEntry(){return {project:snapshot(),sceneIndex,selectedId};}
function commitSnapshot(entry){if(!entry)return;touched=true;history.push(entry);if(history.length>35)history.shift();future=[];updateHistory();}
function checkpoint(){commitSnapshot(makeSnapshotEntry());}
function change(fn,rebuild=true){if(session)return;checkpoint();fn();changed(rebuild);}
function changed(rebuild=true){project.updated=Date.now();if(renderer&&typeof renderer.configure==='function')renderer.configure(project.camera);renderer.setBackdrop((project.world&&project.world.backdropAssetId)||'',project.assets);if(renderer.setWorldStyle)renderer.setWorldStyle((project.world&&project.world.style)||'planetfolk',project.world&&project.world.styleParams);if(renderer.setSkybox)renderer.setSkybox((project.world&&project.world.skybox)||'auto');if(renderer.setBatching)renderer.setBatching(!project.world||project.world.batching!==false);if(rebuild==='terrain'){resetEditorTerrain();renderer.setTerrain(currentScene());}else if(rebuild){resetEditorTerrain();renderer.setScene(currentScene(),project.assets,project.world);}renderer.selected=selectedId;const sel=selected();renderer.path=(sel&&sel.path)||[];syncCtrlPreviewOverlay();syncPerfHudOverlay();updateTop();renderScenes();saveSoon();}
function setSaveState(key){lastSaveKey=key;$('#save-state').innerHTML=key==='save.failed'?esc(t(key)):('<i></i> '+esc(t(key)));}
function savedKey(){return persistent()?'save.saved':'save.memory';}
function saveSoon(){if(!bootReady)return;clearTimeout(saveTimer);const revision=++saveRevision;setSaveState('save.saving');saveTimer=setTimeout(async()=>{try{await saveProject(clone(project));if(revision===saveRevision)setSaveState(savedKey());}catch(e){if(revision===saveRevision){setSaveState('save.failed');toast(t('save.full'));}}},500);}
async function saveNow(){flushLogic();clearTimeout(saveTimer);const revision=++saveRevision;setSaveState('save.saving');try{await saveProject(clone(project));if(revision===saveRevision)setSaveState(savedKey());return true;}catch(e){if(revision===saveRevision)setSaveState('save.failed');toast(t('save.couldNot'));return false;}}
function updateHistory(){$('#undo-button').disabled=!history.length;$('#redo-button').disabled=!future.length;}
function restore(dir){if(session)return;flushLogic();const from=dir==='undo'?history:future,to=dir==='undo'?future:history;if(!from.length)return;to.push({project:snapshot(),sceneIndex,selectedId});const state=from.pop();project=state.project;viewMode=project.mode;sceneIndex=state.sceneIndex;selectedId=state.selectedId;resetEditorTerrain();resetRenderer();renderAll();saveSoon();}
function resetRenderer(){resetEditorTerrain();const want=viewMode||project.mode;if(!renderer||renderer.mode!==want||renderer.contextLost){if(renderer)renderer.destroy();try{renderer=new Renderer(viewport,want);}catch(e){viewMode='2d';viewport.querySelectorAll('canvas').forEach(c=>c.remove());renderer=new Renderer(viewport,'2d');toast(t('toast.use2d'));}}viewMode=renderer.mode;if(renderer.setLang)renderer.setLang(getLang());renderer.configure(project.camera);renderer.setScene(currentScene(),project.assets,project.world);if(renderer.setSkybox)renderer.setSkybox((project.world&&project.world.skybox)||'auto');if(renderer.setBatching)renderer.setBatching(!project.world||project.world.batching!==false);renderer.selected=selectedId;const sel=selected();renderer.path=(sel&&sel.path)||[];}
function updateTop(){$('#project-label').textContent=project.name;$('#scene-heading').textContent=currentScene().name;$('#object-count').textContent=t('hud.objects',{n:currentScene().objects.length});$$('[data-mode]').forEach(b=>{const on=b.dataset.mode===viewMode;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on);});const pt=$('#proj-toggle');if(pt){pt.hidden=viewMode!=='3d';const isOrtho=Boolean(renderer&&renderer.editorProj==='ortho');pt.textContent=isOrtho?'ISO':'3D°';pt.classList.toggle('is-ortho',isOrtho);const pLbl=t('act.proj');pt.setAttribute('aria-label',pLbl);pt.setAttribute('title',pLbl);}const o=selected();$('#pos-x').textContent=o?o.x.toFixed(1):'0';$('#pos-z').textContent=o?o.z.toFixed(1):'0';const st=$('#sound-toggle');if(st){st.innerHTML='<i></i>'+esc(t(project.sound?'world.soundOn':'world.soundOff'));st.setAttribute('aria-pressed',!!project.sound);}updateHistory();syncChrome();}
function toggleEditorProj(){if(session||viewMode!=='3d'||!renderer||typeof renderer.setEditorProj!=='function')return;const next=renderer.editorProj==='ortho'?'perspective':'ortho';renderer.setEditorProj(next);updateTop();toast(t(next==='ortho'?'toast.projOrtho':'toast.projPersp'));}
function renderAll(){syncTabs();updateTop();renderLibrary();renderInspector();renderScenes();hydrate();setPlayLabel(!!session);}
function activeTab(){return panel==='sounds'?'create':panel;}
function syncTabs(){$$('[data-panel]').forEach(b=>{const on=b.dataset.panel===activeTab();b.classList.toggle('active',on);b.setAttribute('aria-pressed',on);});document.body.setAttribute('data-active-panel',panel);}
// Floating chrome that depends on selection / which sheet is open (mobile only; desktop shows panels side by side).
function syncChrome(){const bar=$('#selection-bar'),o=selected(),sheetOpen=$('#library').classList.contains('mobile-open')||$('#inspector').classList.contains('mobile-open');const show=isMobile()&&!!o&&!sheetOpen&&!session;bar.hidden=!show;if(show){$('#selection-name').textContent=o.name;$('#selection-art').innerHTML=art(o.kind,o.color);}document.body.classList.toggle('sheet-open',sheetOpen);}
function closeSheets(){$('#library').classList.remove('mobile-open');$('#inspector').classList.remove('mobile-open');syncChrome();}
function openInspectorSheet(){if(!isMobile()||!selected())return;$('#library').classList.remove('mobile-open');$('#inspector').classList.add('mobile-open');syncChrome();}
function setPanel(name){if(name!=='build')finishBuild(false);else{buildMode=true;tool='select';$$('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===tool));finishPath();syncTerrainSubtab(currentScene(),brush);renderer.showGrid=true;}const lib=$('#library');if(isMobile()){if(panel===name&&lib.classList.contains('mobile-open'))lib.classList.remove('mobile-open');else{lib.classList.add('mobile-open');$('#inspector').classList.remove('mobile-open');}}else{lib.style.display='';document.body.classList.remove('shelf-hidden');}panel=name;syncTabs();renderLibrary();syncChrome();}
function libraryShell(title,sub,content,footer=''){const sp=$('#scenes-panel');if(sp)$('#stage').appendChild(sp);if(logicHandle){logicHandle.destroy();logicHandle=null;}$('#library').innerHTML=`<div class="sheet-grip" aria-hidden="true"></div><div class="library-header"><div class="panel-heading"><h2>${title}</h2><button type="button" class="icon-button" id="library-close" aria-label="${esc(t('common.closeShelf'))}">${icon('close')}</button></div><p class="panel-subtitle">${sub}</p>${panel==='assets'?`<label class="search-field">${icon('search')}<input id="asset-search" aria-label="${esc(t('place.search'))}" placeholder="${esc(t('place.search'))}" value="${esc(search)}"></label>`:''}</div>${panel==='assets'?`<div class="library-tabs"><button type="button" data-lib-tab="library" class="${libraryTab==='library'?'active':''}">${t('place.tabLibrary')}</button><button type="button" data-lib-tab="scene" class="${libraryTab==='scene'?'active':''}">${t('place.tabScene')} <span class="count">${currentScene().objects.length}</span></button></div>`:''}<div class="library-scroll" id="library-scroll">${content}</div>${footer?`<div class="library-footer">${footer}</div>`:''}`;
  $('#library-close').onclick=()=>{if(isMobile()){$('#library').classList.remove('mobile-open');syncChrome();}else{document.body.classList.toggle('shelf-hidden');$('#library').style.display='none';}};
  const input=$('#asset-search');if(input)input.oninput=e=>{search=e.target.value;renderLibraryContent();};$$('[data-lib-tab]').forEach(b=>b.onclick=()=>{libraryTab=b.dataset.libTab;renderLibrary();});}
function placeScenes(){const sp=$('#scenes-panel'),scroll=$('#library-scroll');if(isMobile()&&panel==='world'&&scroll)scroll.appendChild(sp);}
function audioAssets(){return project.assets.filter(a=>a.kind==='audio'||a.kind==='song');}
function renderLibrary(){
  if(panel==='assets'){libraryShell(t('place.title'),t('place.sub'),'',`<button type="button" class="upload-zone" id="upload-assets">${icon('upload')}<span>${t('place.upload')}</span><small>${t('place.uploadSub')}</small></button><button type="button" class="quiet-button wide-quiet" id="new-sprite-inline">${icon('edit')}${t('place.drawSprite')}</button>`);$('#upload-assets').onclick=()=>$('#asset-input').click();$('#new-sprite-inline').onclick=()=>spriteStudio();renderLibraryContent();}
  else if(panel==='behaviors'){libraryShell(t('logic.title'),selected()?t('logic.subSelected',{name:esc(selected().name)}):t('logic.subNone'),'');renderLibraryContent();}
  else if(panel==='create'){libraryShell(t('create.title'),t('create.sub'),`<div class="create-grid">${[['creature','sparkles','create.creature','create.creatureSub'],['vfx','sparkles','create.vfx','create.vfxSub'],['sprite','edit','create.sprite','create.spriteSub'],['voxel','box','create.voxel','create.voxelSub'],['audio','music','create.audio','create.audioSub'],['starters','gamepad','create.starters','create.startersSub'],['sounds','volume','create.sounds','create.soundsSub']].map(([id,ic,k,ks])=>`<button type="button" class="create-card" data-create="${id}">${icon(ic)}<span><strong>${t(k)}</strong><small>${t(ks)}</small></span></button>`).join('')}</div>`);
    $$('[data-create]').forEach(b=>b.onclick=()=>{const id=b.dataset.create;if(id==='creature')openStudio('creature');else if(id==='vfx')openStudio('vfx');else if(id==='sprite')spriteStudio();else if(id==='voxel')openStudio('voxel');else if(id==='audio')openStudio('audio');else if(id==='starters')showTemplates();else{panel='sounds';syncTabs();renderLibrary();}});}
  else if(panel==='sounds'){const themes=['meadow','sky','starfield','circuit','dungeon','moonlight'].map(id=>[id,t('create.music.'+id)]);const myAudio=project.assets.filter(a=>a.kind==='audio');const mySongs=project.assets.filter(a=>a.kind==='song');const waveBars=Array.from({length:22},(_,i)=>`<i style="--h:${5+Math.sin(i*2.3)**2*14}px"></i>`).join('');const soundRows=[...myAudio.map(a=>`<div class="audio-row"><button type="button" class="icon-button" data-audio="${esc(a.id)}" aria-label="${esc(t('sounds.preview',{name:a.name}))}">${icon('play')}</button><div><strong>${esc(a.name)}</strong><div class="waveform">${waveBars}</div></div><button type="button" class="icon-button" data-download-asset="${esc(a.id)}" aria-label="${esc(t('sounds.download'))}">${icon('download')}</button></div>`),...mySongs.map(a=>`<div class="audio-row"><button type="button" class="icon-button" data-edit-song="${esc(a.id)}" aria-label="${esc(t('sounds.editSong'))}" title="${esc(t('sounds.editSong'))}">${icon('edit')}</button><div><strong>${esc(a.name)}</strong><div class="waveform">${waveBars}</div></div></div>`)].join('');libraryShell(t('sounds.title'),t('sounds.sub'),`<button type="button" class="quiet-button" id="sounds-back">${icon('chevron','flip')}${t('common.back')}</button><div class="section-label">${t('sounds.gameSounds')}</div><button type="button" id="sound-library-toggle" class="toggle" aria-pressed="${!!project.sound}"><i></i>${t('sounds.builtIn')}</button><label class="field-label" for="music-select">${t('sounds.music')}</label><select id="music-select"><option value="">${t('sounds.quiet')}</option>${themes.map(([id,label])=>`<option value="theme:${id}" ${project.music==='theme:'+id?'selected':''}>✦ ${esc(label)}</option>`).join('')}${audioAssets().map(a=>`<option value="${esc(a.id)}" ${project.music===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select><p class="dialog-note">${t('sounds.note')}</p><div class="section-label" style="margin-top:25px">${t('sounds.yours')}</div>${soundRows||`<div class="empty-state">${icon('music')}${t('sounds.empty')}</div>`}`,`<button type="button" class="upload-zone" id="upload-assets">${icon('upload')}<span>${t('sounds.add')}</span><small>${t('sounds.addSub')}</small></button>`);
    $('#sounds-back').onclick=()=>{panel='create';syncTabs();renderLibrary();};$('#upload-assets').onclick=()=>$('#asset-input').click();$('#sound-library-toggle').onclick=()=>{change(()=>project.sound=!project.sound,false);renderLibrary();};$('#music-select').onchange=e=>change(()=>project.music=e.target.value||null,false);$$('[data-audio]').forEach(b=>b.onclick=()=>{if(previewAudio)previewAudio.pause();const a=project.assets.find(a=>a.id===b.dataset.audio);previewAudio=new Audio(a.src);previewAudio.volume=.4;previewAudio.play().catch(()=>toast(t('sounds.cannotPlay')));});$$('[data-edit-song]').forEach(b=>b.onclick=()=>{const a=project.assets.find(x=>x.id===b.dataset.editSong);if(a)openStudio('audio',a);});bindAssetDownload();}
  else if(panel==='build'){buildShelf({project,scene:currentScene(),brush,libraryShell,change,changed,resetTerrain:resetEditorTerrain,render:renderLibrary,renderer,slider,bindSlider,start:()=>{buildMode=true;tool='select';renderer.showGrid=true;},finish:()=>finishBuild(),toast});}
  else if(panel==='world'){const sc=currentScene(),themes=[['forest','#3f8c72'],['night','#635f93'],['space','#3f527e'],['race','#2f6970'],['sand','#af9468'],['dungeon','#5a4768'],['sky','#5aa9d6'],['snow','#8ab6cc'],['village','#88a86c']],curStyle=(project.world&&project.world.style)||'planetfolk',sDef=VISUAL_STYLE_DEFS[curStyle]||VISUAL_STYLE_DEFS.planetfolk,sp=(project.world&&project.world.styleParams)||{},styleSwatches={planetfolk:'#4cdcf2',anime:'#ff7bb8',retro64:'#ffb44d',gameboy:'#8bac0f',neon:'#d04aff',watercolor:'#f5b5c8',noir:'#9aa5b1',dreamy:'#f7b8ff'};
    const curSkybox=(project.world&&project.world.skybox)||'auto';
    const curLayout=(project.controls&&project.controls.layout)||'dpad';
    const curCtrlOpacity=(project.controls&&project.controls.opacity!==undefined)?project.controls.opacity:0.68;
    const curCtrlScale=(project.controls&&project.controls.scale!==undefined)?project.controls.scale:1;
    const slotCfg=(project.controls&&project.controls.buttons&&project.controls.buttons[activeCtrlSlot])||{};
    const slotVis=slotCfg.visible===true?'show':(slotCfg.visible===false?'hide':'auto');
    const batchOn=!project.world||project.world.batching!==false;
    const perfHudOn=Boolean(project.world&&project.world.perfHud);
    const imgAssets=project.assets.filter(a=>a.kind==='image');
    const emojiChips=['✦','⚔','🔥','❄','⚡','🛡','💬','🚀'];
    libraryShell(t('world.title'),t('world.sub'),
      `<div class="section-label">${t('world.styleTitle')}</div><div class="style-grid">${VISUAL_STYLES.map(sid=>`<button type="button" class="style-card ${curStyle===sid?'active':''}" data-style-choice="${sid}"><i style="--st-swatch:${styleSwatches[sid]||'#4cdcf2'}"></i><span>${t('world.style.'+sid)}</span></button>`).join('')}</div>`+
      `<details class="inspector-details" style="margin-top:8px"><summary>${icon('sparkles')}${t('world.styleTune')} ${icon('chevron')}</summary><div>${slider('style-outline',t('world.style.outline'),sp.outline!==undefined?sp.outline:sDef.outline,0,1,.05)}${slider('style-sat',t('world.style.sat'),sp.sat!==undefined?sp.sat:sDef.sat,0,2,.05)}${slider('style-warmth',t('world.style.warmth'),sp.warmth!==undefined?sp.warmth:sDef.warmth,-1,1,.05)}${slider('style-pixel',t('world.style.pixelScale'),sp.pixelScale!==undefined?sp.pixelScale:sDef.pixelScale,1,6,1)}</div></details>`+
      `<div class="section-label" style="margin-top:18px">${t('world.atmosphere')}</div><div class="world-colors">${themes.map(([id,c])=>`<button type="button" class="theme-card ${sc.theme===id?'active':''}" style="--theme:${c}" data-theme-choice="${id}">${nameOf('theme',id,id)}</button>`).join('')}</div>`+
      `<label class="field-label" for="world-skybox">${t('world.skybox')}</label><select id="world-skybox">${SKYBOX_PRESETS.map(sk=>`<option value="${sk}" ${curSkybox===sk?'selected':''}>${esc(t('world.skybox.'+sk))}</option>`).join('')}</select>`+
      `<label class="field-label" for="world-backdrop">${t('world.backdrop')}</label><select id="world-backdrop"><option value="">${t('world.backdropDefault')}</option>${imgAssets.map(a=>`<option value="${esc(a.id)}" ${(project.world&&project.world.backdropAssetId)===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select>`+
      `<details class="inspector-details" id="world-controls-details" style="margin-top:14px" ${ctrlDetailsOpen?'open':''}><summary>${icon('gamepad2')}${esc(t('world.controlsTitle',{layout:t('world.ctrl.'+curLayout)}))} ${icon('chevron')}</summary><div>`+
        `<div class="style-grid">${CONTROL_LAYOUTS.map(lid=>`<button type="button" class="style-card ${curLayout===lid?'active':''}" data-ctrl-layout="${lid}"><span>${esc(t('world.ctrl.'+lid))}</span></button>`).join('')}</div>`+
        `<button type="button" id="ctrl-preview-toggle" class="toggle" style="margin-top:8px" aria-pressed="${ctrlPreviewOn}"><i></i>${t('world.ctrlPreview')}</button>`+
        `<div style="margin-top:8px">${slider('ctrl-opacity',t('world.ctrlOpacity'),curCtrlOpacity,0.25,1,0.05)}${slider('ctrl-scale',t('world.ctrlScale'),curCtrlScale,0.75,1.35,0.05,'×')}</div>`+
        `<details class="more-details" id="world-ctrl-cust" ${ctrlCustOpen?'open':''}><summary>${t('world.ctrlCustomize')} ${icon('down')}</summary><div>`+
          `<label class="field-label" for="ctrl-slot-select">${t('world.ctrlSlot')}</label><select id="ctrl-slot-select">${CONTROL_SLOTS.map(sl=>`<option value="${sl}" ${activeCtrlSlot===sl?'selected':''}>${esc(t('world.slot.'+sl))}</option>`).join('')}</select>`+
          `<label class="field-label" for="ctrl-slot-icon">${t('world.ctrlIcon')}</label><input id="ctrl-slot-icon" class="text-input" value="${esc(slotCfg.icon||'')}" maxlength="4"><div class="emoji-chips">${emojiChips.map(em=>`<button type="button" data-ctrl-emoji="${em}">${em}</button>`).join('')}</div>`+
          `<label class="field-label" for="ctrl-slot-label">${t('world.ctrlLabel')}</label><input id="ctrl-slot-label" class="text-input" value="${esc(slotCfg.label||'')}" maxlength="12">`+
          `<label class="field-label" for="ctrl-slot-vis">${t('world.ctrlVis')}</label><select id="ctrl-slot-vis"><option value="auto" ${slotVis==='auto'?'selected':''}>${t('world.ctrlVisAuto')}</option><option value="show" ${slotVis==='show'?'selected':''}>${t('world.ctrlVisShow')}</option><option value="hide" ${slotVis==='hide'?'selected':''}>${t('world.ctrlVisHide')}</option></select>`+
          `<label class="field-label">${t('world.ctrlColor')}</label><div class="color-row">${SWATCHES.map(c=>`<button type="button" class="swatch ${slotCfg.color===c?'active':''}" style="--swatch:${c}" data-ctrl-swatch="${c}" aria-label="${esc(t('insp.color',{c}))}"></button>`).join('')}<label class="custom-color" title="${esc(t('insp.anyColor'))}">${icon('plus')}<input id="ctrl-slot-color" type="color" value="${esc(slotCfg.color||'#41d9f2')}" aria-label="${esc(t('world.ctrlColor'))}"></label></div>`+
          `<label class="field-label" for="ctrl-slot-sprite">${t('world.ctrlSprite')}</label><select id="ctrl-slot-sprite"><option value="">${t('world.ctrlSpriteNone')}</option>${imgAssets.map(a=>`<option value="${esc(a.id)}" ${slotCfg.assetId===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select>`+
          `<button type="button" id="ctrl-draw-sprite" class="quiet-button wide-quiet" style="margin-top:6px">${icon('edit')}${t('world.ctrlDrawSprite')}</button>`+
        `</div></details>`+
        `<button type="button" id="ctrl-reset" class="quiet-button wide-quiet" style="margin-top:8px">${t('world.ctrlReset')}</button>`+
      `</div></details>`+
      `<details class="inspector-details" id="world-perf-details" style="margin-top:8px" ${perfDetailsOpen?'open':''}><summary>${icon('bolt')}${t('world.perfTitle')} ${icon('chevron')}</summary><div>`+
        `<button type="button" id="world-batching" class="toggle" aria-pressed="${batchOn}"><i></i>${t('world.batching')}</button>`+
        `<button type="button" id="world-perf-hud" class="toggle" style="margin-top:6px" aria-pressed="${perfHudOn}"><i></i>${t('world.perfHud')}</button>`+
        `<div class="perf-stats-box" id="world-perf-stats">${esc(formatPerfStats())}</div>`+
        `<p class="dialog-note">${t('world.perfNote')}</p>`+
      `</div></details>`+
      `<div class="section-label" style="margin-top:25px">${t('world.rules')}</div>${slider('target-score',t('world.points'),project.rules.targetScore,0,30,1)}${slider('lives',t('world.hearts'),project.rules.lives,1,10,1)}${slider('time-limit',t('world.time'),project.rules.timeLimit,0,300,15,'s')}<p class="dialog-note">${t('world.rulesNote')}</p><button type="button" class="button wide-button" id="world-story">${icon('book')}${t('world.story')}</button><div class="section-label" style="margin-top:25px">${t('world.studio')}</div><div class="settings-grid"><button type="button" id="sound-toggle" class="toggle" aria-pressed="${!!project.sound}"><i></i>${t(project.sound?'world.soundOn':'world.soundOff')}</button><button type="button" id="projects-button" class="quiet-button">${icon('folder')}${t('world.projects')}</button><button type="button" id="help-button" class="quiet-button">${icon('help')}${t('world.help')}</button><button type="button" id="focus-button" class="quiet-button" aria-pressed="${document.body.classList.contains('focus')}">${icon('expand')}${t('world.focus')}</button></div>`);
    const ensureWorld=()=>{if(!project.world)project.world={backdropAssetId:''};return project.world;};
    const ensureControls=()=>{if(!project.controls)project.controls={layout:'dpad'};return project.controls;};
    const ensureCtrlSlot=()=>{const c=ensureControls();if(!c.buttons)c.buttons={};if(!c.buttons[activeCtrlSlot])c.buttons[activeCtrlSlot]={};return c.buttons[activeCtrlSlot];};
    if($('#world-controls-details'))$('#world-controls-details').ontoggle=e=>{ctrlDetailsOpen=e.target.open;};
    if($('#world-ctrl-cust'))$('#world-ctrl-cust').ontoggle=e=>{ctrlCustOpen=e.target.open;};
    if($('#world-perf-details'))$('#world-perf-details').ontoggle=e=>{perfDetailsOpen=e.target.open;};
    $$('[data-style-choice]').forEach(b=>b.onclick=()=>{change(()=>{const w=ensureWorld();const sid=b.dataset.styleChoice;if(sid==='planetfolk')delete w.style;else w.style=sid;delete w.styleParams;},false);advanceTour(1);renderLibrary();});
    const setSp=(k,v)=>{const w=ensureWorld();if(!w.styleParams)w.styleParams={};w.styleParams[k]=v;};
    bindSlider('style-outline',v=>setSp('outline',v),'',false);bindSlider('style-sat',v=>setSp('sat',v),'',false);bindSlider('style-warmth',v=>setSp('warmth',v),'',false);bindSlider('style-pixel',v=>setSp('pixelScale',v),'',false);
    $$('[data-theme-choice]').forEach(b=>b.onclick=()=>{change(()=>currentScene().theme=b.dataset.themeChoice);renderLibrary();});
    $('#world-skybox').onchange=e=>{const sk=e.target.value||'auto';change(()=>{const w=ensureWorld();if(sk==='auto')delete w.skybox;else w.skybox=sk;},false);renderLibrary();};
    $('#world-backdrop').onchange=e=>{change(()=>{ensureWorld().backdropAssetId=e.target.value||'';});renderLibrary();};
    $$('[data-ctrl-layout]').forEach(b=>b.onclick=()=>{change(()=>{ensureControls().layout=b.dataset.ctrlLayout;},false);renderLibrary();});
    $('#ctrl-preview-toggle').onclick=()=>{ctrlPreviewOn=!ctrlPreviewOn;syncCtrlPreviewOverlay();renderLibrary();};
    bindSlider('ctrl-opacity',v=>{ensureControls().opacity=v;},'',false);
    bindSlider('ctrl-scale',v=>{ensureControls().scale=v;},'×',false);
    $('#ctrl-slot-select').onchange=e=>{activeCtrlSlot=e.target.value;ctrlCustOpen=true;renderLibrary();};
    $('#ctrl-slot-icon').onchange=e=>{change(()=>{const s=ensureCtrlSlot();const v=e.target.value.trim();if(v)s.icon=v;else delete s.icon;},false);renderLibrary();};
    $$('[data-ctrl-emoji]').forEach(b=>b.onclick=()=>{change(()=>{ensureCtrlSlot().icon=b.dataset.ctrlEmoji;},false);renderLibrary();});
    $('#ctrl-slot-label').onchange=e=>{change(()=>{const s=ensureCtrlSlot();const v=e.target.value.trim();if(v)s.label=v;else delete s.label;},false);renderLibrary();};
    $('#ctrl-slot-vis').onchange=e=>{const v=e.target.value;change(()=>{const s=ensureCtrlSlot();if(v==='show')s.visible=true;else if(v==='hide')s.visible=false;else delete s.visible;},false);renderLibrary();};
    $$('[data-ctrl-swatch]').forEach(b=>b.onclick=()=>{change(()=>{ensureCtrlSlot().color=b.dataset.ctrlSwatch;},false);renderLibrary();});
    $('#ctrl-slot-color').onchange=e=>{change(()=>{ensureCtrlSlot().color=e.target.value;},false);renderLibrary();};
    $('#ctrl-slot-sprite').onchange=e=>{const v=e.target.value;change(()=>{const s=ensureCtrlSlot();if(v)s.assetId=v;else delete s.assetId;},false);renderLibrary();};
    $('#ctrl-draw-sprite').onclick=()=>{const curId=slotCfg.assetId,existing=curId?project.assets.find(a=>a.id===curId):null;spriteStudio(existing||null,saved=>{const s=ensureCtrlSlot();s.assetId=saved.id;changed(false);});};
    $('#ctrl-reset').onclick=()=>{change(()=>{delete project.controls;},false);renderLibrary();};
    $('#world-batching').onclick=()=>{change(()=>{const w=ensureWorld();if(w.batching===false)delete w.batching;else w.batching=false;});renderLibrary();};
    $('#world-perf-hud').onclick=()=>{change(()=>{const w=ensureWorld();if(w.perfHud)delete w.perfHud;else w.perfHud=true;},false);renderLibrary();};
    bindSlider('target-score',v=>project.rules.targetScore=v);bindSlider('lives',v=>project.rules.lives=v);bindSlider('time-limit',v=>project.rules.timeLimit=v,'s');$('#world-story').onclick=showSceneSettings;
    $('#sound-toggle').onclick=()=>{project.sound=!project.sound;if(session)session.setMuted(!project.sound);updateTop();saveSoon();};$('#projects-button').onclick=showProjects;$('#help-button').onclick=showHelp;$('#focus-button').onclick=()=>{document.body.classList.toggle('focus');closeSheets();};placeScenes();}
  const lib=$('#library');lib.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();lib.classList.add('drop-highlight');}};lib.ondragleave=()=>lib.classList.remove('drop-highlight');lib.ondrop=e=>{lib.classList.remove('drop-highlight');if(e.dataTransfer.files.length){e.preventDefault();importer.importAssets(e.dataTransfer.files);}};
}
function behaviorList(){return Object.entries(BEHAVIORS).map(([id,b])=>({id,name:nameOf('beh',id+'.name',b.name),hint:nameOf('beh',id+'.hint',b.hint||''),icon:b.icon}));}
function logicCtx(){const mountProjId=project.id,mountScene=currentScene(),mountSceneId=mountScene.id,mountObj=selected(),mountObjId=mountObj?mountObj.id:null;return {t,tn,lang:getLang,icon,esc,uid,onLang,parseSoulScript,printSoulScript,
  getTarget(){const sc=currentScene(),o=selected();if(o)return {projectId:project.id,sceneId:sc.id,objectId:o.id,kind:'object',id:o.id,name:o.name,rules:o.logic||[]};return {projectId:project.id,sceneId:sc.id,objectId:null,kind:'scene',id:sc.id,name:sc.name,rules:sc.logic||[]};},
  setRules(rules,bound){const pId=bound&&bound.projectId?bound.projectId:mountProjId;if(project.id!==pId)return;const sId=bound&&bound.sceneId?bound.sceneId:mountSceneId;const sc=project.scenes.find(s=>s.id===sId);if(!sc)return;const wantObj=bound?bound.kind==='object':Boolean(mountObjId);const oId=bound&&bound.objectId!==undefined?bound.objectId:mountObjId;if(wantObj){const obj=oId?sc.objects.find(x=>x.id===oId):null;if(!obj)return;change(()=>{obj.logic=rules;},false);}else{change(()=>{sc.logic=rules;},false);}},
  behaviors:{list:behaviorList,has:id=>!!selected()&&selected().behaviors.some(b=>b.type===id),add:id=>addBehavior(id),remove:id=>removeBehavior(id)},
  sceneIds:()=>project.scenes.map(s=>({id:s.id,name:s.name})),vars:()=>Array.isArray(project.vars)?project.vars.map(v=>v.name):Object.keys(project.vars||{}),sceneRuleCount:()=>(currentScene().logic||[]).length};}
function renderLibraryContent(){const target=$('#library-scroll');if(!target)return;
  if(panel==='behaviors'){logicHandle=logicMod.mountLogicEditor(target,logicCtx());bindBehaviorCards(target);return;}
  const q=search.trim().toLowerCase();
  if(libraryTab==='scene'){target.innerHTML=currentScene().objects.filter(o=>!q||o.name.toLowerCase().includes(q)).map(o=>`<div class="audio-row ${o.id===selectedId?'selected-row':''}"><button type="button" class="row-select" data-select-object="${esc(o.id)}"><span class="row-art">${art(o.kind,o.color)}</span><strong>${esc(o.name)}</strong></button><button type="button" class="icon-button" data-visibility="${esc(o.id)}" aria-label="${esc(t(o.visible?'place.hide':'place.show',{name:o.name}))}" style="opacity:${o.visible?1:.35}">${icon('eye')}</button></div>`).join('')||`<div class="empty-state">${t('place.noObjects')}</div>`;$$('[data-select-object]').forEach(b=>b.onclick=()=>selectObject(b.dataset.selectObject,true));$$('[data-visibility]').forEach(b=>b.onclick=()=>{change(()=>{const o=currentScene().objects.find(o=>o.id===b.dataset.visibility);o.visible=!o.visible;},false);renderLibraryContent();});return;}
  const catName=c=>t('cat.'+c.toLowerCase());
  const list=[...ASSETS,...project.assets.filter(a=>a.kind==='image'||a.kind==='model'||a.kind==='voxel'||a.kind==='creature').map(a=>({...a,category:'Yours',color:'#62d8eb'}))].filter(a=>(category==='All'||a.category===category)&&(!q||assetName(a).toLowerCase().includes(q)||(a.name||'').toLowerCase().includes(q)));
  target.innerHTML=`<div class="category-chips">${['All','Nature','Objects','Yours'].map(c=>`<button type="button" data-category="${c}" class="${category===c?'active':''}">${catName(c)}</button>`).join('')}</div>${['Characters','Nature','Objects','Effects','UI','Yours'].map(cat=>{const rows=list.filter(a=>a.category===cat);return rows.length?`<div class="asset-section-title"><span>${esc(catName(cat).toUpperCase())}</span><span>${rows.length}</span></div><div class="asset-grid">${rows.map(a=>`<button type="button" class="asset-card" draggable="true" data-asset="${esc(a.id||a.kind)}" title="${esc(t('place.addTitle',{name:assetName(a)}))}">${a.kind==='image'&&a.src?`<img alt="" src="${esc(a.src)}">`:a.thumb?`<img alt="" src="${esc(a.thumb)}">`:art(a.kind,a.color)}<span class="asset-name">${esc(assetName(a))}</span></button>`).join('')}</div>`:'';}).join('')}${!list.length?`<div class="empty-state">${t('place.nothing')}</div>`:''}`;
  $$('[data-category]').forEach(b=>b.onclick=()=>{category=b.dataset.category;renderLibraryContent();});$$('[data-asset]').forEach(b=>{b.onclick=()=>addAsset(b.dataset.asset);b.ondragstart=e=>{e.dataTransfer.setData('application/soulcode',JSON.stringify({type:'asset',id:b.dataset.asset}));e.dataTransfer.effectAllowed='copy';};});
}
function assetName(a){return a.id?a.name:nameOf('kind',a.kind,a.name);}
function bindBehaviorCards(root){root.querySelectorAll('[data-add-behavior]').forEach(b=>{b.ondragstart=e=>{e.dataTransfer.setData('application/soulcode',JSON.stringify({type:'behavior',id:b.dataset.addBehavior}));e.dataTransfer.effectAllowed='copy';};});}
function bindAssetDownload(){$$('[data-download-asset]').forEach(b=>b.onclick=()=>{const a=project.assets.find(a=>a.id===b.dataset.downloadAsset);if(a)exportFile(dataUrlToBlob(a.src),a.name);});}
function defaultPlacementSpot(){
  const sc=currentScene(),m=sc.map;
  if(m&&m.worldShape==='planet'){
    if(renderer&&typeof renderer.placementPoint==='function'){
      const targetEl=(renderer.canvas&&typeof renderer.canvas.getBoundingClientRect==='function')?renderer.canvas:viewport;
      const rect=targetEl.getBoundingClientRect();
      if(rect.width>0&&rect.height>0){
        const pp=renderer.placementPoint(rect.left+rect.width*0.5,rect.top+rect.height*0.5);
        if(pp&&Math.hypot(pp.x||0,pp.y||0,pp.z||0)>4){
          return {x:Math.round(pp.x*100)/100,y:Math.round((pp.y||0)*100)/100,z:Math.round(pp.z*100)/100};
        }
      }
    }
    const ti=getEditorTerrain();
    const r=(m.base!==false&&ti&&ti.planet)?ti.planet.sampleRadius(0,1,0):((m.planet&&m.planet.radius)||18);
    return {x:0,y:Math.round(r*100)/100,z:0};
  }
  const lim=bounds(sc,0.5);
  const side=Boolean(project.camera&&project.camera.preset==='side');
  const pan=(renderer&&renderer.pan)||{x:0,z:0};
  const rx=clamp(Math.round(((pan.x||0)+(Math.random()-.5)*5)*2)/2,lim.minX,lim.maxX);
  const rz=side?0.5:clamp(Math.round(((pan.z||0)+(Math.random()-.5)*3)*2)/2,lim.minZ,lim.maxZ);
  const ti=getEditorTerrain();
  const sy=(!side&&sc.map&&sc.map.base!==false&&ti&&ti.hasHeightfield)?Math.round(ti.surfaceY(rx,rz)*100)/100:0;
  return {x:rx,y:sy,z:rz};
}
function placeZForScene(sc,zVal){
  const isPlanet=Boolean(sc&&sc.map&&sc.map.worldShape==='planet');
  return (!isPlanet&&project.camera&&project.camera.preset==='side')?0.5:zVal;
}
function addAsset(id,pos){if(session)return;const sc=currentScene();if(sc.objects.length>=200){toast(t('toast.sceneFull'));return;}const a=ASSETS.find(a=>a.kind===id)||project.assets.find(a=>a.id===id);if(!a)return;const spot=pos||defaultPlacementSpot();const label=assetName(a);change(()=>{const o=object(a.kind,spot.x,placeZForScene(sc,spot.z),{y:spot.y||0,name:label,...(a.id?{assetId:a.id}:{})});sc.objects.push(o);selectedId=o.id;});renderInspector();renderLibraryContent();closeSheets();toast(t('toast.joined',{name:label}));}
function addBehavior(type){const o=selected();if(!o){toast(t('toast.pickObject'));return;}const def=BEHAVIORS[type];if(!def)return;const label=nameOf('beh',type+'.name',def.name);if(o.behaviors.some(b=>b.type===type)){toast(t('toast.hasBehavior',{name:o.name}));return;}change(()=>{o.behaviors.push(makeBehavior(type));},false);renderInspector();if(logicHandle)logicHandle.refresh();if(modal.open)modal.close();toast(t('toast.behaviorAdded',{name:label}));}
function removeBehavior(type){const o=selected();if(!o)return;const i=o.behaviors.findIndex(b=>b.type===type);if(i<0)return;change(()=>o.behaviors.splice(i,1),false);renderInspector();if(logicHandle)logicHandle.refresh();}
function slider(id,label,value,min,max,step=1,suffix=''){return `<div class="range-row"><div class="range-label"><label for="${id}">${label}</label><output id="${id}-value">${Number(value).toFixed(step<1?1:0)}${suffix}</output></div><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" style="--fill:${(value-min)/(max-min)*100}%" aria-label="${esc(label)}"></div>`;}
function bindSlider(id,set,suffix='',rebuild=false){const el=$('#'+id);if(!el)return;let armed=true;el.onpointerdown=()=>{armed=true;};el.onpointerup=()=>{armed=false;};el.onkeydown=e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))armed=true;};el.onkeyup=()=>{armed=false;};el.onchange=()=>{armed=true;};el.oninput=()=>{if(armed){checkpoint();armed=false;}const v=Number(el.value);set(v);el.style.setProperty('--fill',`${(v-el.min)/(el.max-el.min)*100}%`);$('#'+id+'-value').textContent=v.toFixed(Number(el.step)<1?1:0)+suffix;changed(rebuild);};}
function selectObject(id,mobile=false){if(session)return;flushLogic();selectedId=id;renderer.selected=id;const sel=selected();renderer.path=(sel&&sel.path)||[];updateTop();renderInspector();if(libraryTab==='scene'&&panel==='assets')renderLibraryContent();if(panel==='behaviors'){renderLibrary();}if(mobile&&id)openInspectorSheet();}
function roleKey(o){return has(o,'control')||has(o,'drive')?'insp.rolePlayer':has(o,'collect')?'insp.roleCollect':has(o,'hazard')?'insp.roleHazard':'insp.roleWorld';}
function renderInspector(){const o=selected(),sc=currentScene(),limits=bounds(sc,.1),side=project.camera.preset==='side',root=$('#inspector'),desktop=!isMobile();
  if(!o){root.innerHTML=`<div class="sheet-grip" aria-hidden="true"></div><div class="inspector-top"><span>${icon('settings')}${t('insp.title')}</span></div><div class="empty-state">${icon('mouse')}${t('insp.empty')}</div><div class="mini-tip">${icon('sparkles')}${t('insp.tipEmpty')}</div>`;return;}
  const wShape=(sc.map&&sc.map.worldShape)||'flat';
  const isPlanetInsp=wShape==='planet';
  const useSideInsp=side&&!isPlanetInsp;
  const liftMin=isPlanetInsp?-8:wShape==='infinite'?-16:wShape==='large'?-8:0;
  const liftMax=isPlanetInsp?24:wShape==='infinite'?48:wShape==='large'?32:20;
  const planetLiftVal=(()=>{
    if(!isPlanetInsp)return o.y||0;
    const rO=Math.hypot(o.x||0,o.y||0,o.z||0);
    const nx=rO>1e-6?(o.x||0)/rO:0,ny=rO>1e-6?(o.y||0)/rO:1,nz=rO>1e-6?(o.z||0)/rO:0;
    const ti=getEditorTerrain();
    const defR=(sc.map.planet&&sc.map.planet.radius)||18;
    const surfR=(sc.map.base===false||!ti||!ti.planet)?defR:ti.planet.sampleRadius(nx,ny,nz);
    return rO>1e-6?Math.round((rO-surfR)*10)/10:0;
  })();
  const objAsset=o.assetId?project.assets.find(a=>a.id===o.assetId):null;
  const portrait=o.kind==='image'?`<img class="portrait-img" src="${esc((objAsset&&objAsset.src)||'')}" alt="">`:((o.kind==='model'||o.kind==='voxel'||o.kind==='creature')&&objAsset&&objAsset.thumb)?`<img class="portrait-img" src="${esc(objAsset.thumb)}" alt="">`:art(o.kind,o.color);
  root.innerHTML=`<div class="sheet-grip" aria-hidden="true"></div><div class="inspector-top"><span>${icon('settings')}${t('insp.title')}</span><div class="inline-row"><button type="button" class="icon-button" id="duplicate-object" title="${esc(t('insp.duplicate'))}" aria-label="${esc(t('insp.duplicate'))}">${icon('copy')}</button><button type="button" class="icon-button" id="delete-object" title="${esc(t('insp.delete'))}" aria-label="${esc(t('insp.delete'))}">${icon('trash')}</button><button type="button" class="icon-button" id="close-inspector" aria-label="${esc(t('insp.close'))}">${icon('close')}</button></div></div>
  <div class="object-identity"><div class="object-portrait">${portrait}</div><div><input id="object-name" class="object-name" value="${esc(o.name)}" maxlength="50" aria-label="${esc(t('insp.name'))}"><div class="object-role">${t(roleKey(o))}</div></div></div>
  <section class="inspector-section">${slider('object-size',t('insp.size'),o.scale,.2,3,.1,'×')}<div class="color-row">${SWATCHES.map(c=>`<button type="button" class="swatch ${o.color===c?'active':''}" style="--swatch:${c}" data-color="${c}" aria-label="${esc(t('insp.color',{c}))}"></button>`).join('')}<label class="custom-color" title="${esc(t('insp.anyColor'))}">${icon('plus')}<input id="custom-color" type="color" value="${esc(o.color)}" aria-label="${esc(t('insp.customColor'))}"></label></div></section>
  <section class="inspector-section"><div class="section-label">${t('insp.behaviors')} <span class="count">${o.behaviors.length}</span></div>${o.behaviors.map((b,i)=>{const def=BEHAVIORS[b.type]||{name:b.type,hint:'',icon:'bolt',params:{}};const pEntries=Object.entries(def.params||{}).filter(([,sp])=>Array.isArray(sp)&&sp.length>=3);const pHtml=pEntries.map(([pk,sp],pi)=>{const sid=pi===0?`behavior-${i}`:`behavior-${i}-${pk}`;const step=(sp[2]-sp[1])<=5?0.1:(sp[2]-sp[1])<=15?0.2:1;const val=b[pk]!==undefined?b[pk]:sp[0];const lbl=pk==='speed'?t('insp.speed'):pk==='power'?t('insp.jump'):nameOf('behp',pk,pk);return slider(sid,lbl,val,sp[1],sp[2],step);}).join('');const spellElHtml=b.type==='spell'?`<label class="field-label" for="beh-spell-el-${i}">${nameOf('behp','element','Spell element')}</label><select id="beh-spell-el-${i}" data-spell-el="${i}">${SPELL_ELEMENTS.map(el=>`<option value="${el}" ${(b.element||'fire')===el?'selected':''}>${esc(t('spell.'+el))}</option>`).join('')}</select>`:'';return `<details class="behavior-card" ${i===0?'open':''}><summary><span class="behavior-symbol">${icon(def.icon||'bolt')}</span><span class="behavior-title">${nameOf('beh',b.type+'.name',def.name)}<small>${nameOf('beh',b.type+'.hint',def.hint||'')}</small></span><span class="behavior-chevron">${icon('chevron')}</span></summary><div class="behavior-settings">${pHtml}${spellElHtml}${b.type==='patrol'?`<button type="button" class="button wide-button" id="draw-path">${icon('route')}${(o.path&&o.path.length)?t('insp.editPath',{n:o.path.length}):t('insp.drawPath')}</button><button type="button" class="quiet-button" id="clear-path">${t('insp.clearPath')}</button>`:''}<div class="behavior-actions"><button type="button" class="toggle" data-toggle-behavior="${i}" aria-pressed="${b.enabled!==false}"><i></i>${t(b.enabled!==false?'common.on':'common.off')}</button><button type="button" class="behavior-remove" data-remove-behavior="${i}">${t('common.remove')}</button></div></div></details>`;}).join('')}<button type="button" class="add-behavior" id="add-behavior">${icon('plus')}${t('insp.addBehavior')}</button></section>
  <details class="inspector-details" id="vfx-details"><summary>${icon('sparkles')}${t('insp.vfxTitle')} ${icon('chevron')}</summary><div><div class="insp-mini-row"><select id="obj-vfx-preset" aria-label="${esc(t('insp.vfxPreset'))}"><option value="">${t('insp.vfxNone')}</option>${VFX_PRESETS.filter(p=>p!=='none').map(p=>`<option value="${p}" ${o.vfx&&!o.vfx.assetId&&o.vfx.preset===p?'selected':''}>${t('vfx.preset.'+p)}</option>`).join('')}${project.assets.filter(a=>a.kind==='vfx').map(a=>`<option value="asset:${esc(a.id)}" ${o.vfx&&o.vfx.assetId===a.id?'selected':''}>✦ ${esc(a.name)}</option>`).join('')}</select><select id="obj-vfx-trigger" aria-label="${esc(t('insp.vfxTrigger'))}">${VFX_TRIGGERS.map(tr=>`<option value="${tr}" ${((o.vfx&&o.vfx.trigger)||'always')===tr?'selected':''}>${t('vfx.trigger.'+tr)}</option>`).join('')}</select></div><button type="button" id="open-obj-vfx" class="button wide-button" style="margin-top:8px">${icon('sparkles')}${t('insp.vfxStudio')}</button></div></details>
  <details class="inspector-details" id="voice-details"><summary>${icon('book')}${t('insp.voiceTitle')} ${icon('chevron')}</summary><div><div class="insp-mini-row"><select id="obj-voice-style" aria-label="${esc(t('insp.voiceStyle'))}">${VOICE_STYLES.map(vs=>`<option value="${vs}" ${((o.voice&&o.voice.style)||'none')===vs?'selected':''}>${t('voice.'+vs)}</option>`).join('')}</select><button type="button" id="obj-voice-test" class="quiet-button">${t('insp.voiceTest')}</button></div>${slider('obj-voice-pitch',t('insp.voicePitch'),(o.voice&&o.voice.pitch)||1,.5,2,.05)}<label class="field-label" for="obj-dlg-mode">${t('insp.dlgMode')}</label><select id="obj-dlg-mode"><option value="bubble" ${(!o.dialogue||o.dialogue.mode!=='card')?'selected':''}>${t('insp.dlgBubble')}</option><option value="card" ${o.dialogue&&o.dialogue.mode==='card'?'selected':''}>${t('insp.dlgCard')}</option></select><label class="field-label" for="obj-dlg-text">${t('insp.dlgText')}</label><textarea id="obj-dlg-text" rows="2" maxlength="240" placeholder="${esc(t('insp.dlgPlaceholder'))}">${esc((o.dialogue&&o.dialogue.text)||'')}</textarea><div class="section-label" style="margin-top:8px">${t('insp.dlgChoices')}</div><div id="obj-dlg-choices">${((o.dialogue&&o.dialogue.choices)||[]).map((ch,ci)=>{const valStr=ch.action==='say'?(ch.reply||''):(ch.action==='goto'||ch.action==='var')?(ch.target||''):(ch.action==='close'?'':(ch.value!==undefined?ch.value:''));return `<div class="choice-row-mini" data-dlg-row="${ci}"><input class="text-input" data-dlg-ch-text="${ci}" value="${esc(ch.text)}" maxlength="48"><div class="insp-mini-row"><select data-dlg-ch-act="${ci}">${DIALOGUE_ACTIONS.map(ak=>`<option value="${ak}" ${ch.action===ak?'selected':''}>${t('insp.dlgAct.'+ak)}</option>`).join('')}</select><input class="text-input" data-dlg-ch-val="${ci}" value="${esc(valStr)}" maxlength="80" placeholder="${ch.action==='var'?'mood':ch.action==='goto'?'next':ch.action==='key'?'gold':'1'}" ${ch.action==='close'?'hidden':''}><button type="button" class="icon-button" data-dlg-ch-del="${ci}" aria-label="${esc(t('common.remove'))}">${icon('close')}</button></div></div>`;}).join('')}</div>${((o.dialogue&&o.dialogue.choices&&o.dialogue.choices.length)||0)<4?`<button type="button" id="obj-dlg-add-ch" class="quiet-button wide-quiet" style="margin-top:6px">${icon('plus')}${t('insp.dlgAddChoice')}</button>`:''}</div></details>
  <details class="inspector-details" id="pos-details" ${desktop?'open':''}><summary>${icon('move')}${t('insp.position')} ${icon('chevron')}</summary><div><div class="transform-row"><label class="number-field"><span>X</span><input id="object-x" type="number" step=".1" min="${limits.minX}" max="${limits.maxX}" value="${o.x.toFixed(1)}" aria-label="${esc(t('insp.posX'))}"></label><label class="number-field z"><span>Y</span><input id="object-z" type="number" step=".1" min="${useSideInsp?0:limits.minZ}" max="${useSideInsp?20:limits.maxZ}" value="${(useSideInsp?o.y:o.z).toFixed(1)}" aria-label="${esc(t('insp.posY'))}"></label></div></div></details>
  <details class="inspector-details" id="more-details"><summary>${icon('settings')}${t('insp.more')} ${icon('chevron')}</summary><div>${slider('object-rotation',t('insp.turn'),Math.round(o.rotation*180/Math.PI),0,360,1,'°')}${slider('object-lift',t('insp.lift'),clamp(planetLiftVal,liftMin,liftMax),liftMin,liftMax,.1)}<button type="button" class="toggle" id="object-visible" aria-pressed="${o.visible}"><i></i>${t('insp.visible')}</button><label class="field-label" for="object-sound">${t('insp.sound')}</label><select class="sound-select" id="object-sound" aria-label="${esc(t('insp.sound'))}"><option value="">${t('insp.builtInSound')}</option>${audioAssets().map(a=>`<option value="${esc(a.id)}" ${o.soundId===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select><p class="dialog-note">${t('insp.soundNote')}</p></div></details>
  ${o.kind==='image'?`<section class="inspector-section sprite-inspector"><div class="section-label">${t('insp.yourSprite')}</div><select id="sprite-facing" aria-label="${esc(t('insp.facing'))}"><option value="upright" ${!['screen','flat','wall'].includes(o.billboard)?'selected':''}>${t('insp.faceUpright')}</option><option value="screen" ${o.billboard==='screen'?'selected':''}>${t('insp.faceScreen')}</option><option value="flat" ${o.billboard==='flat'?'selected':''}>${t('insp.faceFlat')}</option><option value="wall" ${o.billboard==='wall'?'selected':''}>${t('insp.faceWall')}</option></select><button type="button" id="edit-sprite" class="button wide-button">${icon('edit')}${t('insp.editSprite')}</button><p class="build-note">${t('insp.spriteNote')}</p></section>`:''}
  ${o.kind==='creature'?`<section class="inspector-section sprite-inspector"><div class="section-label">${t('insp.yourCreature')}</div><button type="button" id="edit-creature" class="button wide-button">${icon('sparkles')}${t('insp.editCreature')}</button><p class="build-note">${t('insp.creatureNote')}</p></section>`:''}
  ${o.kind==='voxel'&&objAsset?`<section class="inspector-section sprite-inspector"><div class="section-label">${t('insp.yourVoxel')}</div><button type="button" id="edit-voxel" class="button wide-button">${icon('box')}${t('insp.editVoxel')}</button><p class="build-note">${t('insp.voxelNote')}</p></section>`:''}
  ${o.kind==='model'?`<section class="inspector-section sprite-inspector"><div class="section-label">${t('insp.yourModel')}</div><p class="build-note">${t('insp.modelNote',{name:esc((objAsset&&objAsset.name)||t('insp.customMesh')),fmt:esc(((objAsset&&objAsset.format)||'glb').toUpperCase())})}</p></section>`:''}<div class="mini-tip">${icon('sparkles')}${t('insp.tip')}</div>`;
  if(o.kind==='creature'&&$('#edit-creature')){$('#edit-creature').onclick=()=>openStudio('creature',project.assets.find(a=>a.id===o.assetId));}
  if(o.kind==='voxel'&&$('#edit-voxel')){$('#edit-voxel').onclick=()=>openStudio('voxel',project.assets.find(a=>a.id===o.assetId));}
  if(o.kind==='image'){$('#edit-sprite').onclick=()=>spriteStudio(project.assets.find(a=>a.id===o.assetId));$('#sprite-facing').onchange=e=>{change(()=>o.billboard=e.target.value);};}
  $('#object-name').onchange=e=>{change(()=>o.name=e.target.value.trim()||t('insp.defaultName'),false);renderInspector();if(libraryTab==='scene'&&panel==='assets')renderLibraryContent();updateTop();};
  for(const key of ['x','z'])$('#object-'+key).onchange=e=>{const raw=String(e.target.value).trim();if(!raw){renderInspector();return;}const n=Number(raw);if(!Number.isFinite(n)){renderInspector();return;}change(()=>{const field=key==='z'&&useSideInsp?'y':key;const ti=getEditorTerrain();const hasHf=Boolean(!isPlanetInsp&&!useSideInsp&&ti&&ti.hasHeightfield&&sc.map.base!==false);const prevClear=hasHf?((o.y||0)-ti.surfaceY(o.x||0,o.z||0)):0;o[field]=clamp(n,key==='x'?limits.minX:useSideInsp?0:limits.minZ,key==='x'?limits.maxX:useSideInsp?20:limits.maxZ);if(hasHf){const nextSurf=ti.surfaceY(o.x||0,o.z||0);o.y=clamp(Math.round((nextSurf+prevClear)*100)/100,liftMin,liftMax);}},false);renderInspector();};
  bindSlider('object-size',v=>o.scale=v,'×');bindSlider('object-rotation',v=>o.rotation=v*Math.PI/180,'°');
  bindSlider('object-lift',v=>{
    if(isPlanetInsp){
      const rO=Math.hypot(o.x||0,o.y||0,o.z||0);
      const nx=rO>1e-6?(o.x||0)/rO:0,ny=rO>1e-6?(o.y||0)/rO:1,nz=rO>1e-6?(o.z||0)/rO:0;
      const ti=getEditorTerrain();
      const defR=(sc.map.planet&&sc.map.planet.radius)||18;
      const surfR=(sc.map.base===false||!ti||!ti.planet)?defR:ti.planet.sampleRadius(nx,ny,nz);
      const nr=Math.max(1,surfR+v);
      o.x=Math.round(nx*nr*100)/100;
      o.y=Math.round(ny*nr*100)/100;
      o.z=Math.round(nz*nr*100)/100;
    }else{
      o.y=v;
    }
  });
  $$('[data-color]').forEach(b=>b.onclick=()=>{change(()=>o.color=b.dataset.color);renderInspector();});$('#custom-color').onchange=e=>{change(()=>o.color=e.target.value);renderInspector();};$('#object-visible').onclick=()=>{change(()=>o.visible=!o.visible,false);renderInspector();};$('#object-sound').onchange=e=>change(()=>o.soundId=e.target.value,false);
  o.behaviors.forEach((b,i)=>{const def=BEHAVIORS[b.type]||{};const pEntries=Object.entries(def.params||{}).filter(([,sp])=>Array.isArray(sp)&&sp.length>=3);pEntries.forEach(([pk],pi)=>{const sid=pi===0?`behavior-${i}`:`behavior-${i}-${pk}`;bindSlider(sid,v=>b[pk]=v);});});
  $$('[data-spell-el]').forEach(el=>el.onchange=()=>{const bi=Number(el.dataset.spellEl);change(()=>{if(o.behaviors[bi])o.behaviors[bi].element=el.value;},false);});
  $$('[data-toggle-behavior]').forEach(b=>b.onclick=()=>{change(()=>{const beh=o.behaviors[Number(b.dataset.toggleBehavior)];beh.enabled=beh.enabled===false;},false);renderInspector();});$$('[data-remove-behavior]').forEach(b=>b.onclick=()=>{change(()=>o.behaviors.splice(Number(b.dataset.removeBehavior),1),false);renderInspector();if(logicHandle)logicHandle.refresh();});
  $('#add-behavior').onclick=showBehaviors;$('#duplicate-object').onclick=duplicateObject;$('#delete-object').onclick=deleteObject;$('#close-inspector').onclick=()=>{if(isMobile()){$('#inspector').classList.remove('mobile-open');syncChrome();}else selectObject(null);};
  const syncVfx=()=>{const ps=$('#obj-vfx-preset').value,tr=$('#obj-vfx-trigger').value;change(()=>{if(!ps){delete o.vfx;}else if(ps.indexOf('asset:')===0){const aid=ps.slice(6),a=project.assets.find(x=>x.id===aid);o.vfx={preset:(a&&a.vfx&&a.vfx.preset)||'sparkle',assetId:aid,trigger:tr};}else{o.vfx={preset:ps,trigger:tr};}},false);renderInspector();};
  if($('#obj-vfx-preset'))$('#obj-vfx-preset').onchange=syncVfx;if($('#obj-vfx-trigger'))$('#obj-vfx-trigger').onchange=syncVfx;
  if($('#open-obj-vfx'))$('#open-obj-vfx').onclick=()=>{const a=o.vfx&&o.vfx.assetId?project.assets.find(x=>x.id===o.vfx.assetId):null;openStudio('vfx',a);};
  const ensureDlg=()=>{if(!o.dialogue)o.dialogue={mode:'bubble',text:'',choices:[]};if(!o.behaviors.some(b=>b.type==='talk'))o.behaviors.push(makeBehavior('talk'));};
  if($('#obj-voice-style'))$('#obj-voice-style').onchange=e=>{const vs=e.target.value;change(()=>{if(vs==='none'){delete o.voice;if(o.dialogue)delete o.dialogue.voice;if(o.kind==='creature'&&o.assetId){const a=project.assets.find(x=>x.id===o.assetId);if(a&&a.creature)delete a.creature.voice;}}else{o.voice={style:vs,pitch:(o.voice&&o.voice.pitch)||1};if(o.dialogue)o.dialogue.voice=clone(o.voice);}},false);if(vs!=='none')audioMod.playVoice(o.voice,{force:true});};
  if($('#obj-voice-test'))$('#obj-voice-test').onclick=()=>{if(o.voice&&o.voice.style&&o.voice.style!=='none')audioMod.playVoice(o.voice,{force:true});};
  bindSlider('obj-voice-pitch',v=>{if(!o.voice)o.voice={style:'cozy',pitch:1};o.voice.pitch=v;if(o.dialogue)o.dialogue.voice=clone(o.voice);},'',false);
  if($('#obj-dlg-mode'))$('#obj-dlg-mode').onchange=e=>{change(()=>{ensureDlg();o.dialogue.mode=e.target.value;},false);};
  if($('#obj-dlg-text'))$('#obj-dlg-text').onchange=e=>{change(()=>{ensureDlg();o.dialogue.text=e.target.value;},false);};
  if($('#obj-dlg-add-ch'))$('#obj-dlg-add-ch').onclick=()=>{change(()=>{ensureDlg();if(!Array.isArray(o.dialogue.choices))o.dialogue.choices=[];if(o.dialogue.choices.length<4)o.dialogue.choices.push({id:uid(),text:t('story.newChoice'),action:'score',value:1});},false);renderInspector();};
  $$('[data-dlg-ch-text]').forEach(el=>el.onchange=()=>{const ci=Number(el.dataset.dlgChText);change(()=>{if(o.dialogue&&o.dialogue.choices&&o.dialogue.choices[ci])o.dialogue.choices[ci].text=el.value;},false);});
  $$('[data-dlg-ch-act]').forEach(el=>el.onchange=()=>{const ci=Number(el.dataset.dlgChAct);change(()=>{const ch=o.dialogue&&o.dialogue.choices&&o.dialogue.choices[ci];if(!ch)return;const act=el.value;ch.action=act;if(act==='score'||act==='heal'){ch.value=Number(ch.value)||1;delete ch.target;delete ch.reply;}else if(act==='key'||act==='item'){ch.value=(typeof ch.value==='string'&&ch.value.trim())?ch.value:'gold';delete ch.target;delete ch.reply;}else if(act==='var'){ch.target=(typeof ch.target==='string'&&ch.target.trim())?ch.target:'mood';ch.value=Number(ch.value)||1;delete ch.reply;}else if(act==='goto'){ch.target=(typeof ch.target==='string'&&ch.target.trim())?ch.target:'next';delete ch.value;delete ch.reply;}else if(act==='say'){ch.reply=(typeof ch.reply==='string')?ch.reply:'';delete ch.value;delete ch.target;}else{delete ch.value;delete ch.target;delete ch.reply;}},false);renderInspector();});
  $$('[data-dlg-ch-val]').forEach(el=>el.onchange=()=>{const ci=Number(el.dataset.dlgChVal);change(()=>{const ch=o.dialogue&&o.dialogue.choices&&o.dialogue.choices[ci];if(!ch)return;if(ch.action==='score'||ch.action==='heal')ch.value=Number(el.value)||1;else if(ch.action==='goto'||ch.action==='var'){ch.target=el.value;if(ch.action==='var'&&ch.value===undefined)ch.value=1;}else if(ch.action==='say'){ch.reply=el.value;}else ch.value=el.value;},false);});
  $$('[data-dlg-ch-del]').forEach(el=>el.onclick=()=>{const ci=Number(el.dataset.dlgChDel);change(()=>{if(o.dialogue&&o.dialogue.choices)o.dialogue.choices.splice(ci,1);},false);renderInspector();});
  if($('#draw-path'))$('#draw-path').onclick=()=>startPath();if($('#clear-path'))$('#clear-path').onclick=()=>{change(()=>o.path=[],false);renderInspector();};
  root.ondragover=e=>{if(e.dataTransfer.types.includes('application/soulcode')){e.preventDefault();root.classList.add('drop-highlight');}};root.ondragleave=()=>root.classList.remove('drop-highlight');root.ondrop=e=>{e.preventDefault();root.classList.remove('drop-highlight');try{const d=JSON.parse(e.dataTransfer.getData('application/soulcode'));if(d.type==='behavior')addBehavior(d.id);}catch(err){}};
}
function duplicateObject(){flushLogic();const o=selected();if(!o||currentScene().objects.length>=200)return;change(()=>{const copy=clone(o);copy.id=uid();copy.name=t('insp.copyName',{name:o.name});const sc=currentScene(),m=sc.map;if(m&&m.worldShape==='planet'){const defR=(m.planet&&m.planet.radius)||18;const rO=Math.hypot(o.x||0,o.y||0,o.z||0);const ux=rO>1e-6?(o.x||0)/rO:0,uy=rO>1e-6?(o.y||0)/rO:1,uz=rO>1e-6?(o.z||0)/rO:0;const ti=getEditorTerrain();const srcSurf=(m.base===false||!ti||!ti.planet)?defR:ti.planet.sampleRadius(ux,uy,uz);const alt=rO>1e-6?(rO-srcSurf):0;const ref=Math.abs(uy)<0.9?{x:0,y:1,z:0}:{x:1,y:0,z:0};const c1x=ref.y*uz-ref.z*uy,c1y=ref.z*ux-ref.x*uz,c1z=ref.x*uy-ref.y*ux;const c1Len=Math.hypot(c1x,c1y,c1z)||1;const t1x=c1x/c1Len,t1y=c1y/c1Len,t1z=c1z/c1Len;const t2x=uy*t1z-uz*t1y,t2y=uz*t1x-ux*t1z,t2z=ux*t1y-uy*t1x;const stepDist=Math.hypot(1.1,0.6);const dx=(1.1*t1x+0.6*t2x)/stepDist,dy=(1.1*t1y+0.6*t2y)/stepDist,dz=(1.1*t1z+0.6*t2z)/stepDist;const theta=stepDist/Math.max(1,defR);let nx=ux*Math.cos(theta)+dx*Math.sin(theta),ny=uy*Math.cos(theta)+dy*Math.sin(theta),nz=uz*Math.cos(theta)+dz*Math.sin(theta);const nl=Math.hypot(nx,ny,nz)||1;nx/=nl;ny/=nl;nz/=nl;const dstSurf=(m.base===false||!ti||!ti.planet)?defR:ti.planet.sampleRadius(nx,ny,nz);const dstR=Math.max(1,dstSurf+alt);copy.x=Math.round(nx*dstR*100)/100;copy.y=Math.round(ny*dstR*100)/100;copy.z=Math.round(nz*dstR*100)/100;}else{copy.x=clamp(o.x+1,bounds(sc).minX,bounds(sc).maxX);copy.z=clamp(o.z+.5,bounds(sc).minZ,bounds(sc).maxZ);const ti=getEditorTerrain();if(ti&&ti.hasHeightfield&&sc.map&&sc.map.base!==false&&project.camera.preset!=='side'){const lift=(o.y||0)-ti.surfaceY(o.x,o.z);copy.y=Math.round((ti.surfaceY(copy.x,copy.z)+lift)*100)/100;}}sc.objects.push(copy);selectedId=copy.id;});renderInspector();if(panel==='assets')renderLibraryContent();if(panel==='behaviors')renderLibrary();toast(t('toast.duplicated'));}
function deleteObject(){flushLogic();const o=selected();if(!o)return;change(()=>{currentScene().objects=currentScene().objects.filter(x=>x.id!==o.id);selectedId=null;});renderInspector();if(panel==='assets')renderLibraryContent();if(panel==='behaviors')renderLibrary();closeSheets();toast(t('toast.removed'));}
function showBehaviors(){if(!selected()){toast(t('toast.chooseFirst'));return;}showModal(t('beh.eyebrow'),`<h2>${t('beh.title',{name:esc(selected().name)})}</h2><p class="subtitle">${t('beh.sub')}</p><div class="template-grid behavior-palette">${behaviorList().filter(b=>!selected().behaviors.some(x=>x.type===b.id)).map(b=>`<button type="button" class="palette-item" data-add-behavior="${b.id}">${icon(b.icon||'bolt')}<span><strong>${b.name}</strong><small>${b.hint}</small></span></button>`).join('')}</div>`);$$('#modal-content [data-add-behavior]').forEach(b=>b.onclick=()=>addBehavior(b.dataset.addBehavior));}
function startPath(){if(!selected())return;finishBuild(false);pathMode=true;document.body.classList.add('path-mode');tool='select';$('#path-done').hidden=false;$('#canvas-hint').textContent=t('hint.path');closeSheets();toast(t('toast.pathHelp'));}
function finishPath(){pathMode=false;document.body.classList.remove('path-mode');$('#path-done').hidden=true;setHint();renderInspector();}
function setHint(){$('#canvas-hint').innerHTML=icon('hand')+esc(t('hint.pan'));}
function renderScenes(){$('#scene-count').textContent=project.scenes.length;$('#scene-strip').innerHTML=project.scenes.map((s,i)=>`<button type="button" class="scene-card ${i===sceneIndex?'active':''}" data-scene="${i}" title="${esc(t('scenes.open',{name:s.name}))}">${i===sceneIndex?'<span class="scene-active-dot"></span>':''}<div class="scene-thumb ${s.theme}">${s.objects.filter(o=>o.visible).slice(0,3).map(o=>art(o.kind,o.color)).join('')}</div><div class="scene-caption"><b>${String(i+1).padStart(2,'0')}</b>${esc(s.name)}</div></button>`).join('')+`<button type="button" id="add-scene" class="new-scene">${icon('plus')}${t('scenes.new')}</button>`;$$('[data-scene]').forEach(b=>b.onclick=()=>{if(session)return;flushLogic();finishPath();finishBuild(false);sceneIndex=Number(b.dataset.scene);resetEditorTerrain();const firstObj=currentScene().objects[0];selectedId=(firstObj&&firstObj.id)||null;renderer.configure(project.camera);renderer.setScene(currentScene(),project.assets,project.world);renderer.selected=selectedId;const sel=selected();renderer.path=(sel&&sel.path)||[];renderAll();});$('#add-scene').onclick=()=>{if(project.scenes.length>=30){toast(t('toast.sceneLimit'));return;}flushLogic();change(()=>{project.scenes.push(scene(t('scenes.newName'),'forest',[object('hero',-3,2)]));sceneIndex=project.scenes.length-1;selectedId=currentScene().objects[0].id;});renderAll();toast(t('toast.newChapter'));};}
function showModal(eyebrow,html){destroyActiveStudio();$('#modal-eyebrow').textContent=eyebrow;$('#modal-content').innerHTML=html;document.body.classList.add('modal-open');if(!modal.open)modal.showModal();}
function closeModal(){if(modal.open)modal.close();}
function starterTitle(x){return x.title?tn(x.title):x.name;}
function starterTag(x){return x.subtitle?tn(x.subtitle):(x.tag||'');}
function showTemplates(){const tplList=getTemplates();showModal(t('tpl.eyebrow'),`<h2>${t('tpl.title')}</h2><p class="subtitle">${t('tpl.sub')}</p><div class="template-grid">${tplList.map(x=>`<button type="button" class="template-card" data-template="${x.id}"><div class="template-art" style="--template-color:${esc(x.color)}"><span class="template-art-inner">${((Array.isArray(x.artKinds)&&x.artKinds.length)?x.artKinds:(x.id==='quest'?['tree','hero','crystal']:x.id==='shooter'?['ship','slime']:x.id==='racing'?['car','crystal']:x.id==='story'?['npc','portal']:x.id==='platformer'?['hero','crystal']:x.id==='dungeon'?['knight','key','door']:x.id==='merge'?['tree','fruit','house']:x.id==='duel'?['knight','sword','boss']:x.id==='village'?['house','puppy','flower']:['sparkles'])).map(k=>{const defA=ASSETS.find(a=>a.kind===k);return art(k,(defA&&defA.color)||x.color);}).join('')}</span></div><div class="template-content"><span><strong>${esc(starterTitle(x))}</strong><small>${esc(starterTag(x)||x.tag||'')} · ${x.mode.toUpperCase()}</small></span>${icon('chevron')}</div></button>`).join('')}</div><p class="dialog-note">${t('tpl.note')}</p>`);
  $$('[data-template]').forEach(b=>b.onclick=async()=>{if(switching)return;switching=true;$$('[data-template]').forEach(x=>x.disabled=true);try{if(!(await saveNow()))return;activateProject(makeProject(b.dataset.template,getLang()));closeModal();toast(t('toast.freshGame'));}finally{switching=false;$$('[data-template]').forEach(x=>x.disabled=false);}});}
async function showProjects(){await saveNow();let projects=[];try{projects=await allProjects();}catch(e){}const tplList=getTemplates();showModal(t('proj.eyebrow'),`<h2>${t('proj.title')}</h2><label class="field-label" for="project-name">${t('proj.nameLabel')}</label><div class="inline-row"><input id="project-name" class="text-input" value="${esc(project.name)}" maxlength="60"><button type="button" id="rename-project" class="button">${icon('check')}${t('common.save')}</button></div><div style="margin-top:20px">${projects.map(p=>{const tpl=tplList.find(x=>x.id===p.genre);return `<button type="button" class="project-row" data-open-project="${esc(p.id)}">${icon((tpl&&tpl.icon)||'gamepad')}<span><strong>${esc(p.name)}</strong><small>${t(p.scenes.length===1?'proj.sceneOne':'proj.sceneMany',{n:p.scenes.length})} · ${p.mode.toUpperCase()} · ${new Date(p.updated).toLocaleDateString()}</small></span>${icon('chevron','chev')}</button>`;}).join('')}</div><div class="modal-actions"><button type="button" id="import-project-modal" class="button">${icon('download')}${t('proj.open')}</button><button type="button" id="new-project-modal" class="button primary">${icon('plus')}${t('proj.new')}</button></div><p class="dialog-note">${t(persistent()?'proj.note':'proj.noteMemory')}</p>`);
  $('#rename-project').onclick=()=>{const name=$('#project-name').value.trim();if(!name)return;change(()=>project.name=name,false);toast(t('toast.renamed'));showProjects();};$$('[data-open-project]').forEach(b=>b.onclick=()=>{const p=projects.find(p=>p.id===b.dataset.openProject);if(!p)return;activateProject(validateProject(p));closeModal();});$('#import-project-modal').onclick=()=>$('#project-input').click();$('#new-project-modal').onclick=showTemplates;
}
function showSceneSettings(){const s=currentScene();showModal(t('story.eyebrow'),`<h2>${t('story.title')}</h2><div class="scene-settings-grid"><div><label class="field-label" for="scene-name">${t('story.sceneName')}</label><input id="scene-name" class="text-input" value="${esc(s.name)}" maxlength="50"></div><div><label class="field-label" for="scene-transition">${t('story.enterWith')}</label><select id="scene-transition"><option value="fade" ${s.transition==='fade'?'selected':''}>${t('story.fade')}</option><option value="slide" ${s.transition==='slide'?'selected':''}>${t('story.slide')}</option><option value="none" ${s.transition==='none'?'selected':''}>${t('story.none')}</option></select></div></div><label class="field-label" for="story-title">${t('story.storyTitle')}</label><input id="story-title" class="text-input" value="${esc(s.story.title)}" maxlength="100"><label class="field-label" for="story-text">${t('story.what')}</label><textarea id="story-text" maxlength="1500">${esc(s.story.text)}</textarea><label class="field-label">${t('story.choices')}</label><div id="story-choices"></div><button type="button" id="add-story-choice" class="quiet-button">${icon('plus')}${t('story.addChoice')}</button><p class="dialog-note">${t('story.note')}</p><div class="modal-actions"><button type="button" id="duplicate-scene" class="button">${icon('copy')}${t('story.duplicate')}</button><button type="button" id="delete-scene" class="button danger" ${project.scenes.length<2?'disabled':''}>${icon('trash')}${t('common.delete')}</button><button type="button" id="save-scene-settings" class="button primary">${icon('check')}${t('common.done')}</button></div>`);
  let choices=clone(s.story.choices);const readChoices=()=>{choices=$$('#story-choices .choice-editor').map(row=>({text:row.querySelector('input').value||t('story.continue'),target:row.querySelector('select').value}));};
  function choicesUI(){$('#story-choices').innerHTML=choices.map((c,i)=>`<div class="choice-editor"><input class="text-input" aria-label="${esc(t('story.choiceText',{n:i+1}))}" value="${esc(c.text)}" maxlength="80"><select aria-label="${esc(t('story.choiceDest',{n:i+1}))}">${[{id:'close',name:t('story.keepExploring')},{id:'next',name:t('story.nextScene')},...project.scenes].map(x=>`<option value="${esc(x.id)}" ${c.target===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select><button type="button" class="icon-button" data-remove-choice="${i}" aria-label="${esc(t('story.removeChoice',{n:i+1}))}">${icon('close')}</button></div>`).join('');$$('[data-remove-choice]').forEach(b=>b.onclick=()=>{readChoices();if(choices.length>1)choices.splice(Number(b.dataset.removeChoice),1);choicesUI();});$('#add-story-choice').disabled=choices.length>=4;}
  choicesUI();$('#add-story-choice').onclick=()=>{readChoices();if(choices.length<4)choices.push({text:t('story.newChoice'),target:'close'});choicesUI();};
  $('#save-scene-settings').onclick=()=>{readChoices();change(()=>{s.name=$('#scene-name').value.trim()||t('story.defaultScene');s.transition=$('#scene-transition').value;s.story={title:$('#story-title').value||t('story.defaultStory'),text:$('#story-text').value,choices};},false);closeModal();toast(t('toast.storyReady'));};
  $('#duplicate-scene').onclick=()=>{if(project.scenes.length>=30)return;flushLogic();change(()=>{const copy=clone(s);copy.id=uid();copy.name=t('insp.copyName',{name:s.name});copy.objects.forEach(o=>o.id=uid());project.scenes.push(copy);sceneIndex=project.scenes.length-1;selectedId=(copy.objects[0]&&copy.objects[0].id)||null;});renderAll();closeModal();};
  $('#delete-scene').onclick=()=>{if(project.scenes.length<2)return;flushLogic();change(()=>{const removed=s.id;project.scenes.splice(sceneIndex,1);project.scenes.forEach(x=>{x.story.choices.forEach(c=>{if(c.target===removed)c.target='next';});(x.objects||[]).forEach(ob=>{if(ob&&ob.dialogue&&Array.isArray(ob.dialogue.choices))ob.dialogue.choices.forEach(c=>{if(c.action==='goto'&&c.target===removed)c.target='next';});});});sceneIndex=clamp(sceneIndex,0,project.scenes.length-1);const firstObj=currentScene().objects[0];selectedId=(firstObj&&firstObj.id)||null;});renderAll();closeModal();toast(t('toast.sceneRemoved'));};
}
function showHelp(){showModal(t('help.eyebrow'),`<h2>${t('help.title')}</h2><div class="help-steps"><div class="help-step">${icon('box')}<div><strong>${t('help.s1')}</strong><p>${t('help.s1d')}</p></div></div><div class="help-step">${icon('bolt')}<div><strong>${t('help.s2')}</strong><p>${t('help.s2d')}</p></div></div><div class="help-step">${icon('play')}<div><strong>${t('help.s3')}</strong><p>${t('help.s3d')}</p></div></div></div><div class="pill-note">${icon('heart')}${t('help.love')}</div><p class="dialog-note">${t('help.keys1')}<br>${t('help.keys2')}<br>${t('help.keys3')}</p><button type="button" id="help-replay-tour" class="quiet-button wide-button" style="margin-bottom:10px">${t('help.replayTour')}</button><button type="button" id="help-start" class="button primary wide-button">${t('help.start')} ${icon('sparkles')}</button>`);$('#help-replay-tour').onclick=()=>{closeModal();replayTour();};$('#help-start').onclick=closeModal;}
function studioCtx(extra){return {showModal,container:null,exportFile,project,onSave:null,change,toast,t,tn,lang:getLang(),close:closeModal,icon,esc,...extra};}
function saveStudioAsset(data,doneKey,place){const existing=data.id?project.assets.findIndex(a=>a.id===data.id):-1;if(existing<0&&project.assets.length>=60){toast(t('toast.shelfFull'));return false;}const total=project.assets.filter(a=>a.id!==data.id).reduce((n,a)=>n+assetBytes(a),0)+assetBytes(data);if(total>40*1024*1024){toast(t('toast.shelfFull2'));return false;}change(()=>{if(existing>=0){project.assets[existing]=data;if(data.kind==='vfx'){const np=(data.vfx&&data.vfx.preset)||'sparkle',nt=(data.vfx&&data.vfx.trigger)||'always';project.scenes.forEach(sc=>(sc.objects||[]).forEach(ob=>{if(ob&&ob.vfx&&ob.vfx.assetId===data.id){ob.vfx.preset=np;ob.vfx.trigger=nt;}}));}else if(data.kind==='creature'&&data.creature){const nv=data.creature.voice?clone(data.creature.voice):null;project.scenes.forEach(sc=>(sc.objects||[]).forEach(ob=>{if(ob&&ob.assetId===data.id){if(nv){ob.voice=clone(nv);if(ob.dialogue&&ob.dialogue.voice)ob.dialogue.voice=clone(nv);}else{delete ob.voice;if(ob.dialogue)delete ob.dialogue.voice;}}}));}}else{data.id=data.id||uid();project.assets.push(data);const sc=currentScene();if(data.kind==='vfx'){const curSel=selected();if(curSel){curSel.vfx={preset:data.vfx.preset||'sparkle',assetId:data.id,trigger:data.vfx.trigger||'always'};}else if(sc.objects.length<200){const spot=defaultPlacementSpot();const o=object('sparkles',spot.x,placeZForScene(sc,spot.z),{y:spot.y||0,name:data.name||'FX',vfx:{preset:data.vfx.preset||'sparkle',assetId:data.id,trigger:data.vfx.trigger||'always'}});sc.objects.push(o);selectedId=o.id;}}else if(place&&data.kind!=='song'&&sc.objects.length<200){const placedKind=data.kind==='creature'?'creature':data.kind==='voxel'?'voxel':'image';const spot=defaultPlacementSpot();const o=object(placedKind,spot.x,placeZForScene(sc,spot.z),{y:spot.y||0,assetId:data.id,name:data.name||(data.kind==='creature'?'Mochi':'Voxel')});sc.objects.push(o);selectedId=o.id;}}if(data.kind==='song')project.music=data.id;});advanceTour(2);finishBuild(false);finishPath();panel=data.kind==='song'?'sounds':(data.kind==='vfx'?panel:'assets');libraryTab='library';category='Yours';search='';renderAll();closeModal();toast(t(doneKey));return true;}
function b64UrlBytes(s){if(!s)return 0;const i=s.indexOf(',');return i<0?s.length:Math.floor((s.length-i-1)*3/4);}
function utf8Bytes(s){if(typeof TextEncoder!=='undefined')return new TextEncoder().encode(s).byteLength;return s.length;}
function assetBytes(a){return b64UrlBytes(a.src||'')+(a.src&&a.thumb?b64UrlBytes(a.thumb):(!a.src?b64UrlBytes(a.thumb||''):0))+(a.creature?utf8Bytes(JSON.stringify(a.creature)):0)+(a.voxel?utf8Bytes(JSON.stringify(a.voxel)):0)+(a.song?utf8Bytes(JSON.stringify(a.song)):0)+(a.vfx?utf8Bytes(JSON.stringify(a.vfx)):0);}
function spriteStudio(asset=null,afterSave=null){if(session)return;activeStudioHandle=spriteMod.openSpriteStudio(studioCtx({asset,onSave:data=>{if(typeof afterSave==='function'){const prevPanel=panel;const ok=saveStudioAsset(data,'toast.spriteReady',false);if(ok){panel=prevPanel;syncTabs();afterSave(data);renderLibrary();}return ok;}return saveStudioAsset(data,'toast.spriteReady',false);}}))||null;markStudio();}
function openStudio(kind,asset=null){if(session)return;const fn=kind==='creature'?forgeMod.openCreatureForge:kind==='voxel'?voxelMod.openVoxelStudio:kind==='vfx'?vfxStudioMod.openVfxStudio:audioMod.openAudioStudio;if(typeof fn!=='function'){toast(t('toast.unavailable'));return;}const doneKey=kind==='creature'?'toast.creatureReady':kind==='voxel'?'toast.voxelReady':kind==='vfx'?'toast.vfxReady':'toast.songReady';const curSel=kind==='vfx'?selected():null;try{activeStudioHandle=fn(studioCtx({asset,initialConfig:curSel&&curSel.vfx?curSel.vfx:null,onSave:data=>saveStudioAsset(data,doneKey,kind!=='audio')}))||null;markStudio();}catch(e){closeModal();toast((e&&e.message)||t('toast.unavailable'));}}
function markStudio(){modal.classList.add('modal-full');editorPaused=true;}
function setPlayLabel(playing){$('#play-button').innerHTML=icon(playing?'stop':'play')+`<span>${esc(t(playing?'act.stop':'act.play'))}</span>`;}
function syncPauseBtn(paused){const b=$('#pause-button');if(!b)return;const ic=paused?'play':'pause';const lbl=t(paused?'act.resume':'act.pause');b.dataset.icon=ic;b.innerHTML=icon(ic);b.setAttribute('aria-label',lbl);b.setAttribute('title',lbl);}
function startGame(opts){if(session){stopGame();return;}flushLogic();if(!currentScene().objects.some(o=>o.visible&&(has(o,'control')||has(o,'drive')))){toast(t('toast.addCharacter'));return;}advanceTour(3);finishPath();finishBuild(false);if(previewAudio)previewAudio.pause();clearTimeout(toastTimer);$('#toast').classList.remove('show');closeModal();wheel.close();document.body.classList.add('playing');closeSheets();['#library','#inspector','#dock'].forEach(s=>{$(s).inert=true;});setPlayLabel(true);syncPauseBtn(false);$('#pause-button').hidden=false;$('#stop-button').hidden=true;const o=(opts&&typeof opts==='object')?opts:{};const onStopHandler=o.onRemix?()=>{stopGame();o.onRemix();}:stopGame;session=new GameSession({host:viewport,project:clone(project),sceneIndex,renderer,onStop:onStopHandler,onRemix:o.onRemix||stopGame,remixMode:Boolean(o.remixMode),onPauseChange:paused=>syncPauseBtn(paused),t,lang:getLang()});syncCtrlPreviewOverlay();$('#viewport').focus();syncChrome();}
function stopGame(){if(!session)return;session.destroy();session=null;document.body.classList.remove('playing');['#library','#inspector','#dock'].forEach(s=>{$(s).inert=false;});setPlayLabel(false);$('#pause-button').hidden=true;$('#stop-button').hidden=true;syncPauseBtn(false);renderer.setScene(currentScene(),project.assets,project.world);renderer.selected=selectedId;const sel=selected();renderer.path=(sel&&sel.path)||[];syncCtrlPreviewOverlay();syncChrome();}
function activateProject(next){stopGame();flushLogic();if(previewAudio)previewAudio.pause();clearTimeout(saveTimer);saveRevision++;touched=true;project=next;viewMode=project.mode;sceneIndex=0;resetEditorTerrain();const firstObj=currentScene().objects[0];selectedId=(firstObj&&firstObj.id)||null;history=[];future=[];$$('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool==='select'));viewport.style.cursor='default';panel='assets';libraryTab='library';category='All';search='';pathMode=false;buildMode=false;tool='select';terrainDirty=false;drag=null;pointers.clear();gesture=null;Object.assign(brush,{tool:'floor',shape:'cube',tile:currentScene().map.tileset,layer:0,erase:false,rot:0,radius:3,strength:0.6,lastSculptTool:'raise',lastBlockTool:'floor',tabByScene:{},activeSceneId:''});$('#path-done').hidden=true;document.body.classList.remove('focus','shelf-hidden','path-mode');$('#library').style.display='';closeSheets();resetRenderer();syncCtrlPreviewOverlay();syncPerfHudOverlay();renderAll();updateZoom();saveSoon();}
function finishBuild(rerender=true){buildMode=false;if(renderer){renderer.brushCell=null;if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(null,null);}setHint();if(rerender){setPanel('assets');toast(t('toast.backToCharacters'));}}
let drag=null,gesture=null,terrainDirty=false,pressTimer=0;const pointers=new Map();
function touchPair(){return [...pointers.values()].filter(p=>p.type==='touch').slice(0,2);}
function gestureState(){const a=touchPair();return a.length<2?null:{x:(a[0].x+a[1].x)/2,y:(a[0].y+a[1].y)/2,d:Math.max(5,Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y))};}
function sculptStrokeAt(e){
  const th=typeof renderer.terrainHit==='function'?renderer.terrainHit(e.clientX,e.clientY,brush):null;
  if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(th,brush);
  if(!drag||!th||!th.point)return;
  const now=performance.now();
  const qKey=th.isPlanet?`${Math.round(th.point.x*4)},${Math.round(th.point.y*4)},${Math.round(th.point.z*4)}`:`${Math.round(th.point.x*2)},${Math.round(th.point.z*2)}`;
  if(drag.lastSculptKey===qKey&&now-(drag.lastSculptT||0)<35)return;
  drag.lastSculptKey=qKey;drag.lastSculptT=now;
  if(!drag.sculptState)drag.sculptState={};
  if(!drag.pendingSnap)drag.pendingSnap=makeSnapshotEntry();
  const sc=currentScene(),objs=sc.objects||[];
  const ti=getEditorTerrain();
  const isPlanet=Boolean(th.isPlanet||(sc.map&&sc.map.worldShape==='planet'));
  const bRad=(Number.isFinite(Number(brush.radius))?Number(brush.radius):3)+1;
  const preSeated=[];
  if(brush.tool!=='biome'){
    if(isPlanet&&ti&&ti.planet){
      const R=ti.planet.radius||((sc.map.planet&&sc.map.planet.radius)||18);
      const dSrc=th.dir||th.point;
      const hLen=Math.hypot(dSrc.x||0,dSrc.y||0,dSrc.z||0)||1;
      const hx=(dSrc.x||0)/hLen,hy=(dSrc.y||0)/hLen,hz=(dSrc.z||0)/hLen;
      for(let i=0;i<objs.length;i++){
        const o=objs[i];
        const rO=Math.hypot(o.x||0,o.y||0,o.z||0);
        if(rO<=1e-4)continue;
        const nx=(o.x||0)/rO,ny=(o.y||0)/rO,nz=(o.z||0)/rO;
        const arcD=Math.acos(clamp(nx*hx+ny*hy+nz*hz,-1,1))*R;
        if(arcD<=bRad){
          const preSurf=sc.map.base===false?R:ti.planet.sampleRadius(nx,ny,nz);
          preSeated.push({o,nx,ny,nz,rO,clearance:rO-preSurf});
        }
      }
    }else if(!isPlanet&&project.camera.preset!=='side'){
      const groundBefore=(px,pz)=>(sc.map.base===false?0:(ti.hasHeightfield?ti.surfaceY(px,pz):baseHeightAt(sc.map,px,pz)));
      for(let i=0;i<objs.length;i++){
        const o=objs[i];
        const d=Math.hypot((o.x||0)-th.point.x,(o.z||0)-th.point.z);
        if(d<=bRad){
          preSeated.push({o,clearance:(o.y||0)-groundBefore(o.x||0,o.z||0)});
        }
      }
    }
  }
  const res=ti.sculptAt(th,brush,drag.sculptState);
  if(res&&res.dirty){
    drag.mutated=true;
    if(ti.chunkStore)ti.chunkStore.flushAll();
    if(preSeated.length){
      let movedAny=false;
      if(isPlanet&&ti&&ti.planet){
        const R=ti.planet.radius||((sc.map.planet&&sc.map.planet.radius)||18);
        for(let i=0;i<preSeated.length;i++){
          const it=preSeated[i],o=it.o;
          const postSurf=sc.map.base===false?R:ti.planet.sampleRadius(it.nx,it.ny,it.nz);
          if(has(o,'fly')){
            const wantClear=Math.max(0.8,it.clearance);
            if(it.rO<postSurf+wantClear||it.clearance<=2.5){
              const nr=Math.max(1,postSurf+wantClear);
              o.x=Math.round(it.nx*nr*100)/100;
              o.y=Math.round(it.ny*nr*100)/100;
              o.z=Math.round(it.nz*nr*100)/100;
              movedAny=true;
            }
          }else if(Math.abs(it.clearance)<=0.65){
            const keep=Math.abs(it.clearance)<0.05?0:it.clearance;
            const nr=Math.max(1,postSurf+keep);
            o.x=Math.round(it.nx*nr*100)/100;
            o.y=Math.round(it.ny*nr*100)/100;
            o.z=Math.round(it.nz*nr*100)/100;
            movedAny=true;
          }else if(it.rO<postSurf){
            o.x=Math.round(it.nx*postSurf*100)/100;
            o.y=Math.round(it.ny*postSurf*100)/100;
            o.z=Math.round(it.nz*postSurf*100)/100;
            movedAny=true;
          }
        }
      }else{
        for(let i=0;i<preSeated.length;i++){
          const it=preSeated[i],o=it.o;
          const postY=sc.map.base===false?0:ti.surfaceY(o.x||0,o.z||0);
          if(has(o,'fly')){
            const wantClear=Math.max(0.8,it.clearance);
            if((o.y||0)<postY+wantClear||it.clearance<=2.5){
              o.y=Math.round((postY+wantClear)*100)/100;
              movedAny=true;
            }
          }else if(Math.abs(it.clearance)<=0.65){
            const keep=Math.abs(it.clearance)<0.05?0:it.clearance;
            o.y=Math.round((postY+keep)*100)/100;
            movedAny=true;
          }else if((o.y||0)<postY){
            o.y=Math.round(postY*100)/100;
            movedAny=true;
          }
        }
      }
      if(movedAny&&renderer&&typeof renderer.invalidateBatches==='function'){
        renderer.invalidateBatches();
      }
    }
    if(th.isPlanet||res.worldShape==='planet'){
      if(typeof renderer.refreshPlanetGeometry==='function')renderer.refreshPlanetGeometry();
      else terrainDirty=true;
    }else if(typeof renderer.rebuildDirtyChunks==='function'){
      renderer.rebuildDirtyChunks(res.dirtyChunks||[]);
    }else{
      terrainDirty=true;
    }
    if(renderer.mode==='2d'&&typeof renderer.cacheTerrain2d==='function'){
      renderer.cacheTerrain2d(renderer.pan?renderer.pan.x:0,renderer.pan?renderer.pan.z:0);
    }
    updateTop();
  }
}
function paintAt(e){
  if(isSculptBrush()){sculptStrokeAt(e);return;}
  if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(null,null);
  const cell=renderer.terrainCell(e.clientX,e.clientY,brush);
  renderer.brushCell=cell;renderer.brushHeight=brush.tool==='wall'?3:brush.tool==='floor'?0.05:SHAPES[brush.shape].height;
  if(!drag||!cell)return;
  const isPlanet=currentScene().map.worldShape==='planet';
  const key=isPlanet?`${Math.round(cell.x)},${Math.round(cell.y)},${Math.round(cell.z)}`:`${cell.x},${cell.y},${cell.z}`;
  if(drag.cell===key)return;
  const column=(!isPlanet&&renderer.mode==='3d'&&brush.layer===0&&brush.tool!=='floor')?`${cell.x},${cell.z}`:key;
  if(!drag.visited)drag.visited=new Set();
  if(drag.visited.has(column))return;
  drag.visited.add(column);
  if(!drag.pendingSnap)drag.pendingSnap=makeSnapshotEntry();
  let any=false;
  if(isPlanet){
    any=paintCell(currentScene().map,cell,brush);
  }else{
    const previous=drag.lastCell||cell,steps=Math.min(80,Math.max(Math.abs(cell.x-previous.x),Math.abs(cell.z-previous.z),Math.abs(cell.y-previous.y)));
    for(let i=0;i<=steps;i++){const f=steps?i/steps:1;any=paintCell(currentScene().map,{x:Math.round(previous.x+(cell.x-previous.x)*f),z:Math.round(previous.z+(cell.z-previous.z)*f),y:Math.round(previous.y+(cell.y-previous.y)*f)},brush)||any;}
  }
  if(any){drag.mutated=true;resetEditorTerrain();terrainDirty=true;}else if(currentScene().map.blocks.length>=MAX_BLOCKS&&!brush.erase)toast(t('toast.blockLimit'));
  drag.cell=key;drag.lastCell=cell;
}
// Quick-Wheel: long-press / right-click release / left pill. 5 slots on an object, 3 on empty ground.
const wheel=createWheel({root:$('#wheel'),icon,t,onPick:id=>wheelPick(id)});
function wheelSlots(){return selected()?['move','duplicate','logic','color','delete']:['place','paint','undo'];}
function openWheel(x,y){if(session||modal.open)return;wheel.open(x,y,wheelSlots());}
function wheelPick(id){wheel.close();if(id==='move'){tool='select';$$('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool==='select'));toast(t('wheel.moveHint'));}else if(id==='duplicate')duplicateObject();else if(id==='delete')deleteObject();else if(id==='logic')setPanelOpen('behaviors');else if(id==='color'){const o=selected();if(o){const i=SWATCHES.indexOf(o.color);change(()=>o.color=SWATCHES[(i+1)%SWATCHES.length]);renderInspector();}}else if(id==='place')setPanelOpen('assets');else if(id==='paint')setPanelOpen('build');else if(id==='undo')restore('undo');}
function setPanelOpen(name){if(isMobile()){const lib=$('#library');if(panel!==name||!lib.classList.contains('mobile-open'))setPanel(name);}else setPanel(name);}
viewport.addEventListener('contextmenu',e=>{if(!allowContextMenu())e.preventDefault();});
viewport.addEventListener('pointerdown',e=>{if(session||e.target.closest('button'))return;e.preventDefault();viewport.focus();wheel.close();pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,type:e.pointerType});viewport.setPointerCapture(e.pointerId);
  if(touchPair().length===2){clearTimeout(pressTimer);if(drag&&drag.mutated&&drag.pendingSnap){const prior=drag.pendingSnap;project=prior.project;viewMode=project.mode;sceneIndex=prior.sceneIndex;selectedId=prior.selectedId;resetEditorTerrain();resetRenderer();renderAll();}drag=null;terrainDirty=false;gesture=gestureState();renderer.brushCell=null;if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(null,null);return;}
  const hit=renderer.hit(e.clientX,e.clientY,currentScene().objects),action=e.button===1||tool==='pan'||e.shiftKey?'pan':e.button===2||tool==='orbit'||e.altKey?'orbit':buildMode?'build':pathMode?'path':'select';
  drag={id:action==='select'?hit:null,action,startX:e.clientX,startY:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false,mutated:false,pendingSnap:null,oldSelected:selectedId,time:performance.now(),touch:e.pointerType==='touch',button:e.button,sculptState:null};
  if(hit&&action==='select'){selectObject(hit);const o=selected(),sc=currentScene(),p=renderer.screenToWorld(e.clientX,e.clientY,o.y);drag.offset=p?{x:o.x-p.x,y:o.y-p.y,z:o.z-p.z}:{x:0,y:0,z:0};const ti=getEditorTerrain();if(sc.map&&sc.map.worldShape==='planet'){const rO=Math.hypot(o.x||0,o.y||0,o.z||0);const nx=rO>1e-6?(o.x||0)/rO:0,ny=rO>1e-6?(o.y||0)/rO:1,nz=rO>1e-6?(o.z||0)/rO:0;const defR=(sc.map.planet&&sc.map.planet.radius)||18;const surfR=(sc.map.base===false||!ti||!ti.planet)?defR:ti.planet.sampleRadius(nx,ny,nz);drag.planetAlt=rO>1e-6?(rO-surfR):0;}else{drag.liftOffset=(ti&&ti.hasHeightfield&&renderer.mode==='3d'&&project.camera.preset!=='side')?((o.y||0)-ti.surfaceY(o.x,o.z)):0;}}
  if(action==='build'&&!drag.touch)paintAt(e);
  if(action==='select'&&e.button===0){const px=e.clientX,py=e.clientY;clearTimeout(pressTimer);pressTimer=setTimeout(()=>{if(drag&&!drag.moved&&!gesture&&drag.action==='select'){drag=null;openWheel(px,py);}},450);}
});
viewport.addEventListener('pointermove',e=>{if(session)return;if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,type:e.pointerType});const pair=gestureState();if(pair){if(gesture){renderer.panPixels(pair.x-gesture.x,pair.y-gesture.y);renderer.setZoom(renderer.zoom*pair.d/gesture.d);updateZoom();}gesture=pair;return;}
  if(buildMode&&!drag){
    if(isSculptBrush()){
      const th=typeof renderer.terrainHit==='function'?renderer.terrainHit(e.clientX,e.clientY,brush):null;
      if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(th,brush);
    }else{
      if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(null,null);
      renderer.brushCell=renderer.terrainCell(e.clientX,e.clientY,brush);
      renderer.brushHeight=brush.tool==='wall'?3:brush.tool==='floor'?0.05:SHAPES[brush.shape].height;
    }
  }
  if(!drag||gesture)return;const dx=e.clientX-drag.lastX,dy=e.clientY-drag.lastY;if(drag.touch&&performance.now()-drag.time<100)return;
  if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>(drag.touch?8:4)){drag.moved=true;clearTimeout(pressTimer);if(drag.id&&!drag.pendingSnap)drag.pendingSnap=makeSnapshotEntry();}
  if(drag.moved){if(drag.action==='orbit')renderer.orbit(dx,dy);else if(drag.action==='pan')renderer.panPixels(dx,dy);else if(drag.action==='build')paintAt(e);else if(drag.id){const o=selected(),sc=currentScene();if(o){if(!drag.pendingSnap)drag.pendingSnap=makeSnapshotEntry();if(sc.map&&sc.map.worldShape==='planet'&&renderer.mode==='3d'){const pt=renderer.screenToWorld(e.clientX,e.clientY,o.y);if(pt){const pLen=Math.hypot(pt.x,pt.y,pt.z)||1;const targetR=Math.max(1,pLen+(drag.planetAlt||0));o.x=Math.round((pt.x/pLen)*targetR*100)/100;o.y=Math.round((pt.y/pLen)*targetR*100)/100;o.z=Math.round((pt.z/pLen)*targetR*100)/100;drag.mutated=true;updateTop();}}else{const point=renderer.screenToWorld(e.clientX,e.clientY,o.y);if(point){const b=bounds(sc,.1);o.x=clamp(point.x+drag.offset.x,b.minX,b.maxX);if(project.camera.preset==='side'&&!(sc.map&&sc.map.worldShape==='planet'))o.y=clamp(point.y+drag.offset.y,0,20);else{o.z=clamp(point.z+drag.offset.z,b.minZ,b.maxZ);const ti=getEditorTerrain();if(ti&&ti.hasHeightfield&&sc.map&&sc.map.base!==false&&renderer.mode==='3d')o.y=Math.round((ti.surfaceY(o.x,o.z)+(drag.liftOffset||0))*100)/100;}drag.mutated=true;updateTop();}}}}}
  drag.lastX=e.clientX;drag.lastY=e.clientY;
});
function pointerEnd(e,cancelled=false){clearTimeout(pressTimer);pointers.delete(e.pointerId);if(gesture){if(!pointers.size)gesture=null;drag=null;return;}if(!drag)return;
  if(!cancelled&&!drag.moved){if(drag.action==='build')paintAt(e);else if(drag.action==='path'){const p=(typeof renderer.placementPoint==='function')?renderer.placementPoint(e.clientX,e.clientY):renderer.screenToWorld(e.clientX,e.clientY);if(p){const sc=currentScene(),isPlanet=Boolean(sc.map&&sc.map.worldShape==='planet');const pt=isPlanet?{x:Math.round(p.x*100)/100,y:Math.round((p.y||0)*100)/100,z:Math.round(p.z*100)/100}:{x:Math.round(p.x*100)/100,z:Math.round(p.z*100)/100,...(p.y!==undefined?{y:Math.round(p.y*100)/100}:{})};change(()=>{const o=selected();if(o){if(!o.path)o.path=[];if(o.path.length<40)o.path.push(pt);}},false);}}else if(drag.action==='select'){if(drag.id&&drag.oldSelected===drag.id)openInspectorSheet();else if(!drag.id)selectObject(null);}else if(drag.action==='orbit'&&drag.button===2&&!allowContextMenu()){const x=e.clientX,y=e.clientY;drag=null;openWheel(x,y);return;}}
  if(drag.mutated){if(drag.pendingSnap){commitSnapshot(drag.pendingSnap);drag.pendingSnap=null;}changed(false);renderInspector();if(panel==='build')renderLibrary();}drag=null;
}
viewport.addEventListener('pointerup',e=>pointerEnd(e));viewport.addEventListener('pointercancel',e=>pointerEnd(e,true));viewport.addEventListener('pointerleave',()=>{if(!drag){renderer.brushCell=null;if(typeof renderer.setBrushPreview==='function')renderer.setBrushPreview(null,null);}});
viewport.addEventListener('wheel',e=>{if(session)return;e.preventDefault();if(e.ctrlKey||e.metaKey){renderer.setZoom(renderer.zoom*Math.exp(-e.deltaY*.007));updateZoom();}else if(e.shiftKey||Math.abs(e.deltaX)>1||(e.deltaMode===0&&Math.abs(e.deltaY)<50)){renderer.panPixels(-e.deltaX,-e.deltaY);}else{renderer.setZoom(renderer.zoom*(e.deltaY>0?0.94:1.06));updateZoom();}},{passive:false});
viewport.addEventListener('dragover',e=>{if(session)return;e.preventDefault();viewport.classList.add('drop-highlight');e.dataTransfer.dropEffect='copy';});viewport.addEventListener('dragleave',()=>viewport.classList.remove('drop-highlight'));
viewport.addEventListener('drop',e=>{e.preventDefault();viewport.classList.remove('drop-highlight');if(session)return;const pos=renderer.placementPoint(e.clientX,e.clientY)||defaultPlacementSpot();if(e.dataTransfer.files.length){importer.importAssets(e.dataTransfer.files,pos);return;}try{const d=JSON.parse(e.dataTransfer.getData('application/soulcode'));if(d.type==='asset'){finishBuild(false);addAsset(d.id,pos);}else if(d.type==='behavior'){const hit=renderer.hit(e.clientX,e.clientY,currentScene().objects);if(hit)selectObject(hit);addBehavior(d.id);}}catch(err){}});
function updateZoom(){$('#zoom-reset').innerHTML=Math.round(renderer.zoom*100)+'<span>%</span>';}
// Shared services handed to the extracted export / import modules.
const api={$,$$,t,tn,esc,icon,uid,clone,getProject:()=>project,getScene:currentScene,getSelected:selected,getRenderer:()=>renderer,getSession:()=>session,defaultPlacementSpot,toast,showModal,closeModal,change,finishBuild,finishPath,saveNow,activateProject,stopGame,setUiState(p){if(p.panel!==undefined)panel=p.panel;if(p.libraryTab!==undefined)libraryTab=p.libraryTab;if(p.category!==undefined)category=p.category;if(p.selectedId!==undefined)selectedId=p.selectedId;},renderAll};
const exporter=createExporter(api),importer=createImporter(api);
function applyChrome(){setSaveState(lastSaveKey||savedKey());setPlayLabel(!!session);setHint();$$('[data-icon]').forEach(e=>{e.innerHTML=icon(e.dataset.icon);});$('#lang-toggle').textContent='中 / EN';$('#lang-toggle').setAttribute('aria-pressed',getLang()==='zh-CN');}
function setAppHeight(){const vv=self.visualViewport,h=Math.round((vv&&vv.height)||innerHeight);document.documentElement.style.setProperty('--app-h',h+'px');document.body.classList.toggle('kb-open',!!vv&&screen.height>0&&vv.height<screen.height*.72&&isMobile());}
function bindUI(){hydrate();$$('[data-panel]').forEach(b=>b.onclick=()=>{if(session)return;setPanel(b.dataset.panel);});$('#modal-close').onclick=closeModal;modal.addEventListener('close',()=>{destroyActiveStudio();document.body.classList.remove('modal-open');modal.classList.remove('modal-full');editorPaused=false;});modal.addEventListener('click',e=>{if(!modal.classList.contains('modal-full')&&e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();}});
  $('#templates-button').onclick=showTemplates;$('#sprite-button').onclick=()=>spriteStudio();$('#camera-button').onclick=()=>{if(session)return;cameraDialog({project,scene:currentScene(),showModal,change,slider,bindSlider,refresh:()=>{viewMode=project.mode;resetRenderer();renderAll();}});};$('#project-menu').onclick=showProjects;$('#export-button').onclick=()=>{stopGame();exporter.showExport();};$('#play-button').onclick=startGame;$('#stop-button').onclick=stopGame;$('#pause-button').onclick=()=>{if(session){syncPauseBtn(session.togglePause());}};
  if($('#proj-toggle'))$('#proj-toggle').onclick=toggleEditorProj;
  $('#lang-toggle').onclick=()=>{touched=true;toggleLang();};$('#wheel-button').onclick=()=>{const r=$('#wheel-button').getBoundingClientRect();openWheel(r.right+60,r.top+r.height/2);};$('#selection-bar').onclick=()=>openInspectorSheet();
  $('#scene-settings').onclick=showSceneSettings;$('#path-done').onclick=finishPath;$('#undo-button').onclick=()=>restore('undo');$('#redo-button').onclick=()=>restore('redo');
  $$('[data-mode]').forEach(b=>b.onclick=()=>{if(session||(project.mode===b.dataset.mode&&viewMode===b.dataset.mode))return;change(()=>{project.mode=b.dataset.mode;viewMode=project.mode;project.camera=cameraDefaults(project.mode==='2d'?'flat':'third');},false);resetRenderer();updateTop();toast(t('toast.mode',{mode:project.mode.toUpperCase()}));});$$('[data-tool]').forEach(b=>b.onclick=()=>{finishBuild(false);tool=b.dataset.tool;$$('[data-tool]').forEach(x=>x.classList.toggle('active',x===b));viewport.style.cursor=tool==='orbit'||tool==='pan'?'grab':'default';});$('#zoom-in').onclick=()=>{renderer.setZoom(renderer.zoom+.1);updateZoom();};$('#zoom-out').onclick=()=>{renderer.setZoom(renderer.zoom-.1);updateZoom();};$('#zoom-reset').onclick=()=>{renderer.reset();updateZoom();};
  $('#asset-input').onchange=e=>{importer.importAssets(e.target.files);e.target.value='';};$('#project-input').onchange=e=>{if(e.target.files[0])importer.importProject(e.target.files[0]);e.target.value='';};
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&wheel.isOpen()){wheel.close();return;}if(session||modal.open||e.target.matches('input,textarea,select'))return;const mod=e.ctrlKey||e.metaKey;if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();restore(e.shiftKey?'redo':'undo');}else if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();restore('redo');}else if(mod&&e.key.toLowerCase()==='d'){e.preventDefault();duplicateObject();}else if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();saveNow().then(ok=>ok&&toast(t('toast.saved')));}else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();deleteObject();}else if(e.key==='Enter'){e.preventDefault();startGame();}else if(e.key==='Escape'){finishPath();closeSheets();}else if(!mod&&e.key.toLowerCase()==='h')$('[data-tool="pan"]').click();else if(!mod&&e.key.toLowerCase()==='v')$('[data-tool="select"]').click();else if(!mod&&e.key.toLowerCase()==='o')toggleEditorProj();});
  $('#app').addEventListener('contextmenu',e=>{if(allowContextMenu()||e.target.closest('input,textarea'))return;e.preventDefault();});
  window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});window.addEventListener('drop',e=>{if(e.dataTransfer.files.length)e.preventDefault();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){if(bootReady)void saveNow();if(previewAudio)previewAudio.pause();}});
  let resizeTimer=0,wasMobile=isMobile();const onResize=()=>{setAppHeight();const m=isMobile();if(m!==wasMobile){wasMobile=m;closeSheets();renderAll();return;}clearTimeout(resizeTimer);resizeTimer=setTimeout(syncChrome,120);};window.addEventListener('resize',onResize);window.addEventListener('orientationchange',onResize);if(self.visualViewport)self.visualViewport.addEventListener('resize',setAppHeight);
  onLang(()=>{setSaveState(lastSaveKey||savedKey());if(renderer&&typeof renderer.setLang==='function')renderer.setLang(getLang());applyChrome();renderAll();syncCtrlPreviewOverlay();syncPerfHudOverlay();renderTour();if(modal.open)closeModal();});
}
let tourStep=0;
function tourStoreGet(){const p=getPlatform().storage;try{if(p&&typeof p.getCached==='function'){const v=p.getCached(XHS_STORAGE_KEYS.TOUR_DONE);if(v!==undefined&&v!==null&&v!=='')return String(v);}}catch(e){}try{if(p&&typeof p.allowsBrowserFallback==='function'&&!p.allowsBrowserFallback())return '';return localStorage.getItem(XHS_STORAGE_KEYS.TOUR_DONE)||'';}catch(e){return '';}}
function tourStoreSet(val){const p=getPlatform().storage;try{if(val===null){if(p&&typeof p.removeItem==='function')void p.removeItem(XHS_STORAGE_KEYS.TOUR_DONE);}else{if(p&&typeof p.setItemCachedSync==='function')p.setItemCachedSync(XHS_STORAGE_KEYS.TOUR_DONE,val);else if(p&&typeof p.setItem==='function')void p.setItem(XHS_STORAGE_KEYS.TOUR_DONE,val);}}catch(e){}try{if(p&&typeof p.allowsBrowserFallback==='function'&&!p.allowsBrowserFallback())return;if(val===null)localStorage.removeItem(XHS_STORAGE_KEYS.TOUR_DONE);else localStorage.setItem(XHS_STORAGE_KEYS.TOUR_DONE,val);}catch(e){}}
function isTourDone(){if(typeof window!=='undefined'&&window.location&&/[?&]notour=1(?:&|$)/.test(String(window.location.search||'')))return true;return tourStoreGet()==='1';}
function markTourDone(){tourStep=0;const el=$('#first-spark-tour');if(el)el.hidden=true;tourStoreSet('1');}
function renderTour(){let el=$('#first-spark-tour');if(!tourStep||session){if(el)el.hidden=true;return;}if(!el){el=document.createElement('div');el.id='first-spark-tour';el.className='tour-pill';document.body.appendChild(el);}el.hidden=false;const stepMsg=tourStep===1?t('tour.step1'):tourStep===2?t('tour.step2'):t('tour.step3');el.innerHTML=`<span>${esc(stepMsg)}</span><button type="button" id="tour-skip">${esc(t('tour.skip'))}</button>`;$('#tour-skip').onclick=markTourDone;}
function advanceTour(fromStep){if(!tourStep||tourStep!==fromStep)return;if(tourStep>=3){markTourDone();}else{tourStep+=1;renderTour();}}
function replayTour(){tourStoreSet(null);tourStep=1;renderTour();}
async function loadLast(){const id=lastId();if(!id)return null;return await loadProject(id);}
function decodeLaunchProject(payload){if(!payload)return null;if(payload.kind==='code'){try{return validateProject(decodeShareCode(payload.code));}catch(e){return null;}}if(payload.kind==='starter'){try{return makeProject(payload.id,getLang());}catch(e){return null;}}return null;}
async function init(){initLang();injectCss();setAppHeight();setupConsole();if(typeof storage.hydrate==='function'){try{await storage.hydrate();}catch(e){}}const stillHydrating=typeof isHydrating==='function'&&isHydrating();const prevLang=getLang();initLang();const langChanged=getLang()!==prevLang;const launchPayload=getLaunchPayload();const launchProj=decodeLaunchProject(launchPayload);let boot=null,first=null;if(launchProj){project=launchProj;viewMode=project.mode;selectedId=(project.scenes[0].objects[0]&&project.scenes[0].objects[0].id)||null;}else{boot=stillHydrating?Promise.resolve(null):loadLast().catch(()=>null);first=await Promise.race([boot,new Promise(r=>setTimeout(()=>r('late'),700))]);if(first&&first!=='late'){try{project=validateProject(first);viewMode=project.mode;selectedId=(project.scenes[0].objects[0]&&project.scenes[0].objects[0].id)||null;}catch(e){}}if(!project){project=makeProject('quest',getLang());viewMode=project.mode;selectedId=(project.scenes[0].objects[0]&&project.scenes[0].objects[0].id)||null;}}
  if(isMobile()){closeSheets();}resetRenderer();bindUI();applyChrome();renderAll();updateZoom();installRfImportReceiver({appId:'soulcode',accepts:['image','model3d','clai','audio'],onImport:importer.handleRfImport});
  if(launchProj){let promoted=false;const promoteRemix=()=>{if(promoted)return;promoted=true;if(session)stopGame();project.id=uid();bootReady=true;clearPlayLaunchUrl();saveSoon();toast(t('toast.remixReady'));if(!isTourDone()){tourStep=1;renderTour();}};toast(t('toast.remixLoaded'));startGame({remixMode:true,onRemix:promoteRemix});if(!session)promoteRemix();}else{bootReady=true;if(!stillHydrating&&first!=='late')saveSoon();if(!isTourDone()){tourStep=1;renderTour();}}
  if(!launchProj&&stillHydrating&&typeof whenHydrated==='function'){whenHydrated().then(async()=>{if(touched||session||modal.open||editorPaused)return;const prevL=getLang();initLang();const lChanged=getLang()!==prevL;const p=await loadLast().catch(()=>null);if(touched||session||modal.open||editorPaused)return;if(p){try{if(lChanged)applyChrome();activateProject(validateProject(p));return;}catch(e){}}if(lChanged){project=makeProject('quest',getLang());sceneIndex=0;viewMode=project.mode;selectedId=(project.scenes[0].objects[0]&&project.scenes[0].objects[0].id)||null;resetRenderer();applyChrome();renderAll();updateZoom();}saveSoon();});}else if(!launchProj&&first==='late'){boot.then(p=>{if(p&&!touched&&!session&&!modal.open&&!editorPaused){try{activateProject(validateProject(p));}catch(e){}}else if(!touched){saveSoon();}});}
  function loop(ts){if(terrainDirty){terrainDirty=false;resetEditorTerrain();renderer.setTerrain(currentScene());}if(!session&&!editorPaused&&!modal.open&&!document.hidden)renderer.draw(currentScene().objects,ts/1000);if(ts-lastPerfUiT>250){lastPerfUiT=ts;if(project&&project.world&&project.world.perfHud)syncPerfHudOverlay();const ps=$('#world-perf-stats');if(ps&&perfDetailsOpen)ps.textContent=formatPerfStats();}requestAnimationFrame(loop);}requestAnimationFrame(loop);}
// Xbox One: the studio works there but is made for a mouse and keyboard. TV-size text (html.console-kit CSS), a note that
// can be hidden for good, and B (Escape) closes a dialog, the play preview or a path instead of leaving the page.
function setupConsole(){if(!isConsole())return;startConsoleKit({card:false});consoleNote();window.addEventListener('keydown',e=>{if(e.key!=='Escape'||!(session||modal.open||pathMode))return;e.preventDefault();if(modal.open&&!session)closeModal();},true);}
function consoleNote(){try{if(localStorage.getItem('soulcode-console-note'))return;}catch(e){}const note=document.createElement('div');note.className='console-note';note.setAttribute('role','note');const text=document.createElement('span');text.textContent=t('console.note');const ok=document.createElement('button');ok.type='button';ok.textContent=t('console.ok');ok.onclick=()=>{note.remove();try{localStorage.setItem('soulcode-console-note','1');}catch(e){}};note.append(text,ok);document.body.append(note);}

init().catch(e=>{console.error(e);toast(t('toast.startFail'));});
