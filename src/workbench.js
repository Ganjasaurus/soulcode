import {TILESETS,SHAPES,MAX_BLOCKS,resizeMap,TerrainIndex} from './terrain.js';
import {CAMERA_PRESETS,cameraDefaults,has as hasBeh,clamp} from './model.js';
import {PlanetField,baseHeightAt,expMapFlatToPlanet,dirToFaceUV,tileToIndex} from './world-geo.js';
import {icon,esc} from './art.js';
import {t,has} from './i18n.js';

// Catalog names: dictionary first (bilingual), engine/model English name as the fallback.
export function nameOf(prefix,id,fallback){const key=prefix+'.'+id;return has(key)?t(key):(fallback||id);}

const SCULPT_TOOLS=['raise','lower','smooth','flatten','biome'];

export function prefersSculpt(m){
  if(!m||typeof m!=='object')return false;
  const ws=m.worldShape||'flat';
  if(ws==='planet'||ws==='infinite'||ws==='large')return true;
  if(m.hills&&typeof m.hills==='object'&&Number(m.hills.amp)>0)return true;
  if(m.chunks&&typeof m.chunks==='object'&&Object.keys(m.chunks).length>0)return true;
  return false;
}

function capturePlanetAnchorSnapshot(scene,oldPf,oldBase){
  const m=scene.map;
  const cap3D=(px,py,pz)=>{
    const r=Math.hypot(px||0,py||0,pz||0);
    const nx=r>1e-6?(px||0)/r:0;
    const ny=r>1e-6?(py||0)/r:1;
    const nz=r>1e-6?(pz||0)/r:0;
    const oldSurf=oldBase?oldPf.sampleRadius(nx,ny,nz):oldPf.radius;
    const alt=r>1e-6?(r-oldSurf):0;
    return {nx,ny,nz,alt};
  };
  return {
    objects:(scene.objects||[]).map(o=>({
      o,
      anchor:cap3D(o.x,o.y,o.z),
      path:Array.isArray(o.path)?o.path.filter(Boolean).map(pt=>cap3D(pt.x,pt.y,pt.z)):null
    })),
    blocks:Array.isArray(m.blocks)?m.blocks.filter(Boolean).map(b=>({
      anchor:cap3D(b.x,b.y,b.z),
      shape:b.shape,
      tile:b.tile,
      rot:b.rot
    })):null
  };
}

function applyPlanetAnchorSnapshot(scene,snap,newPf){
  const m=scene.map;
  const newBase=m.base!==false;
  const proj=a=>{
    const newSurf=newBase?newPf.sampleRadius(a.nx,a.ny,a.nz):newPf.radius;
    const sr=Math.max(1,newSurf+a.alt);
    return {
      x:Math.round(a.nx*sr*100)/100,
      y:Math.round(a.ny*sr*100)/100,
      z:Math.round(a.nz*sr*100)/100
    };
  };
  for(let i=0;i<snap.objects.length;i++){
    const it=snap.objects[i],o=it.o;
    const p3=proj(it.anchor);
    o.x=p3.x;o.y=p3.y;o.z=p3.z;
    if(it.path){
      o.path=it.path.map(proj);
    }
  }
  if(snap.blocks&&snap.blocks.length){
    m.blocks=snap.blocks.map(b=>{
      const p3=proj(b.anchor);
      const nb={x:p3.x,y:p3.y,z:p3.z,shape:b.shape,tile:b.tile};
      if(b.rot)nb.rot=b.rot;
      return nb;
    });
  }
}

function resamplePlanetAnchors(scene,oldPf,newPf,oldBase){
  const snap=capturePlanetAnchorSnapshot(scene,oldPf,oldBase);
  applyPlanetAnchorSnapshot(scene,snap,newPf);
}

export function convertSceneToPlanet(scene,radius){
  const m=scene.map;
  const wasPlanet=m.worldShape==='planet';
  const oldBase=m.base!==false;
  const oldSeed=m.seed||108;
  const oldPf=wasPlanet?new PlanetField(m.planet||{radius:18,res:24},oldSeed):null;
  const oldTi=!wasPlanet?new TerrainIndex({theme:scene.theme,map:m}):null;
  const unmapScale=(!wasPlanet&&Number(m.planetUnmapScale)>0.01&&Number(m.planetUnmapScale)<=1)?Number(m.planetUnmapScale):1;
  const flatGroundY=(px,pz)=>{
    if(!oldBase)return 0;
    if(oldTi)return oldTi.surfaceY(px,pz);
    return baseHeightAt(m,px,pz);
  };

  const R=Math.max(14,Math.min(32,Math.round(Number(radius)||18)));
  if(!m.seed)m.seed=108;
  m.worldShape='planet';
  delete m.planetUnmapScale;
  const nextPlanet={radius:R,res:(m.planet&&m.planet.res)||24};
  if(wasPlanet&&m.planet){
    if(m.planet.seaLevel)nextPlanet.seaLevel=m.planet.seaLevel;
    if(m.planet.h)nextPlanet.h=m.planet.h;
    if(m.planet.t)nextPlanet.t=m.planet.t;
  }
  m.planet=nextPlanet;
  delete m.hills;
  delete m.chunks;
  delete m.skirt;
  const pf=new PlanetField(m.planet,m.seed);

  if(wasPlanet&&oldPf){
    resamplePlanetAnchors(scene,oldPf,pf,oldBase);
    return;
  }

  if(Array.isArray(m.tiles)&&m.tiles.length&&pf.tiles){
    const subOffsets=[[0.5,0.5],[0.25,0.25],[0.75,0.25],[0.25,0.75],[0.75,0.75]];
    let paintedAny=false;
    for(let i=0;i<m.tiles.length;i++){
      const ti=m.tiles[i];
      if(!ti||!ti.tile)continue;
      const code=tileToIndex(ti.tile);
      if(!code)continue;
      const tx=Number(ti.x)||0,tz=Number(ti.z)||0;
      for(let s=0;s<subOffsets.length;s++){
        const sx=(tx+subOffsets[s][0])/unmapScale;
        const sz=(tz+subOffsets[s][1])/unmapScale;
        const tp=expMapFlatToPlanet(sx,sz,R);
        const uv=dirToFaceUV(tp.x,tp.y,tp.z);
        const ix=Math.min(pf.res-1,Math.floor(uv.u*pf.res));
        const iy=Math.min(pf.res-1,Math.floor(uv.v*pf.res));
        pf.tiles[(uv.face*pf.res+iy)*pf.res+ix]=code;
        paintedAny=true;
      }
    }
    if(paintedAny){
      m.planet=pf.serialize();
    }
  }

  const mapPoint=(px,pz,alt)=>{
    const p3=expMapFlatToPlanet(px/unmapScale,pz/unmapScale,R);
    const len=Math.hypot(p3.x,p3.y,p3.z)||1;
    const nx=p3.x/len,ny=p3.y/len,nz=p3.z/len;
    const baseR=m.base!==false?pf.sampleRadius(nx,ny,nz):R;
    const sr=Math.max(1,baseR+(Number(alt)||0));
    return {
      x:Math.round(nx*sr*100)/100,
      y:Math.round(ny*sr*100)/100,
      z:Math.round(nz*sr*100)/100
    };
  };

  (scene.objects||[]).forEach(o=>{
    const ox=o.x||0,oz=o.z||0;
    const alt=(o.y||0)-flatGroundY(ox,oz);
    const p3=mapPoint(ox,oz,alt);
    o.x=p3.x;o.y=p3.y;o.z=p3.z;
    if(Array.isArray(o.path)){
      o.path=o.path.map(pt=>{
        if(!pt)return null;
        const qx=pt.x||0,qz=pt.z||0;
        const qAlt=pt.y!==undefined?(Number(pt.y)-flatGroundY(qx,qz)):0;
        return mapPoint(qx,qz,qAlt);
      }).filter(Boolean);
    }
  });

  if(Array.isArray(m.blocks)&&m.blocks.length){
    m.blocks=m.blocks.map(b=>{
      const bx=Number(b.x)||0,bz=Number(b.z)||0;
      const bAlt=(Number(b.y)||0)-flatGroundY(bx+0.5,bz+0.5);
      const p3=mapPoint(bx+0.5,bz+0.5,bAlt);
      const nb={x:p3.x,y:p3.y,z:p3.z,shape:b.shape,tile:b.tile};
      if(b.rot)nb.rot=b.rot;
      return nb;
    });
  }
}

export function convertPlanetToFlat(scene,targetShape){
  const m=scene.map;
  const oldBase=m.base!==false;
  const oldPf=new PlanetField(m.planet||{radius:18,res:24},m.seed||108);
  const oldR=oldPf.radius||18;
  const maxTheta=Math.PI-0.12;
  const knee=maxTheta*0.75;
  const span=maxTheta-knee;

  const invertTheta=theta=>{
    if(theta<=knee)return theta;
    const tClamped=Math.min(theta-knee,span*0.92);
    return knee+(tClamped*span)/Math.max(1e-6,span-tClamped);
  };

  const rawUnmap=(px,py,pz)=>{
    const r=Math.hypot(px||0,py||0,pz||0);
    const nx=r>1e-6?(px||0)/r:0;
    const ny=r>1e-6?(py||0)/r:1;
    const nz=r>1e-6?(pz||0)/r:0;
    const oldSurf=oldBase?oldPf.sampleRadius(nx,ny,nz):oldR;
    const alt=r>1e-6?(r-oldSurf):0;
    const horiz=Math.hypot(nx,nz);
    if(horiz<1e-5){
      return {x:0,z:ny>=0?0:-invertTheta(maxTheta)*oldR,alt};
    }
    const theta=Math.atan2(horiz,ny);
    const d=invertTheta(theta)*oldR;
    return {x:(nx/horiz)*d,z:(nz/horiz)*d,alt};
  };

  let maxAbsX=0,maxAbsZ=0;
  const trackSpan=u=>{
    if(Math.abs(u.x)>maxAbsX)maxAbsX=Math.abs(u.x);
    if(Math.abs(u.z)>maxAbsZ)maxAbsZ=Math.abs(u.z);
  };
  (scene.objects||[]).forEach(o=>{
    trackSpan(rawUnmap(o.x,o.y,o.z));
    if(Array.isArray(o.path))o.path.forEach(pt=>{if(pt)trackSpan(rawUnmap(pt.x,pt.y,pt.z));});
  });
  if(Array.isArray(m.blocks)){
    m.blocks.forEach(b=>{if(b)trackSpan(rawUnmap(b.x,b.y,b.z));});
  }

  delete m.planet;
  if(targetShape==='flat'){
    delete m.worldShape;
    delete m.hills;
    delete m.chunks;
    const wantW=2*Math.ceil(Math.min(32,Math.max((m.width||18)/2,maxAbsX+2)));
    const wantD=2*Math.ceil(Math.min(32,Math.max((m.depth||12)/2,maxAbsZ+2)));
    m.width=Math.min(64,Math.max(18,wantW));
    m.depth=Math.min(64,Math.max(12,wantD));
  }else if(targetShape==='large'){
    m.worldShape='large';
    m.width=128;m.depth=128;
    if(!m.hills)m.hills={amp:2.2,freq:0.045,octaves:3,flatRadius:6};
  }else{
    m.worldShape='infinite';
    if(!m.seed)m.seed=4201;
    if(!m.hills)m.hills={amp:3.0,freq:0.035,octaves:4,flatRadius:6};
  }

  const halfW=targetShape==='infinite'?240:(m.width/2-1);
  const halfD=targetShape==='infinite'?240:(m.depth/2-1);
  const fitScale=Math.min(1,halfW/Math.max(1,maxAbsX),halfD/Math.max(1,maxAbsZ));
  if(fitScale<0.9999){
    m.planetUnmapScale=Math.round(fitScale*100000)/100000;
  }else{
    delete m.planetUnmapScale;
  }
  const newTi=new TerrainIndex({theme:scene.theme,map:m});
  const groundAt=(px,pz)=>(m.base===false?0:newTi.surfaceY(px,pz));
  const minObjY=targetShape==='infinite'?-16:targetShape==='large'?-8:0;
  const maxObjY=targetShape==='infinite'?48:targetShape==='large'?32:20;
  const minBlkY=targetShape==='infinite'?-16:targetShape==='large'?-8:0;
  const maxBlkY=targetShape==='infinite'?48:targetShape==='large'?32:15;

  const projectFlat=(px,py,pz)=>{
    const u=rawUnmap(px,py,pz);
    const fx=clamp(u.x*fitScale,-halfW,halfW);
    const fz=clamp(u.z*fitScale,-halfD,halfD);
    return {x:fx,z:fz,alt:u.alt};
  };

  (scene.objects||[]).forEach(o=>{
    const p2=projectFlat(o.x,o.y,o.z);
    o.x=Math.round(p2.x*10)/10;
    o.z=Math.round(p2.z*10)/10;
    const gY=groundAt(o.x,o.z);
    o.y=clamp(Math.round((gY+p2.alt)*100)/100,minObjY,maxObjY);
    if(Array.isArray(o.path)){
      o.path=o.path.map(pt=>{
        if(!pt)return null;
        const q=projectFlat(pt.x,pt.y,pt.z);
        const qx=Math.round(q.x*10)/10;
        const qz=Math.round(q.z*10)/10;
        const qg=groundAt(qx,qz);
        return {x:qx,z:qz,y:clamp(Math.round((qg+q.alt)*100)/100,minObjY,maxObjY)};
      }).filter(Boolean);
    }
  });

  if(Array.isArray(m.blocks)&&m.blocks.length){
    const minCellX=targetShape==='infinite'?-4096:(-m.width/2);
    const maxCellX=targetShape==='infinite'?4095:(m.width/2-1);
    const minCellZ=targetShape==='infinite'?-4096:(-m.depth/2);
    const maxCellZ=targetShape==='infinite'?4095:(m.depth/2-1);
    const placed=new Map();
    for(let i=0;i<m.blocks.length;i++){
      const b=m.blocks[i];
      if(!b)continue;
      const p2=projectFlat(b.x,b.y,b.z);
      const ix=clamp(Math.floor(p2.x),minCellX,maxCellX);
      const iz=clamp(Math.floor(p2.z),minCellZ,maxCellZ);
      const gY=groundAt(ix+0.5,iz+0.5);
      const iy=clamp(Math.round(gY+p2.alt),minBlkY,maxBlkY);
      const nb={x:ix,y:iy,z:iz,shape:b.shape,tile:b.tile};
      if(b.rot)nb.rot=b.rot;
      placed.set(ix+','+iy+','+iz,nb);
    }
    m.blocks=Array.from(placed.values());
  }else{
    m.blocks=[];
  }
}

export function reprojectNonPlanetTerrain(scene,targetShape,nextSeed){
  const m=scene.map;
  const oldTi=new TerrainIndex({theme:scene.theme,map:m});
  const oldGround=(px,pz)=>(m.base===false?0:oldTi.surfaceY(px,pz));
  let maxAbsX=0,maxAbsZ=0;
  const trackXZ=(px,pz)=>{
    const ax=Math.abs(Number(px)||0),az=Math.abs(Number(pz)||0);
    if(ax>maxAbsX)maxAbsX=ax;
    if(az>maxAbsZ)maxAbsZ=az;
  };

  const objStates=(scene.objects||[]).map(o=>{
    const ox=Number(o.x)||0,oz=Number(o.z)||0;
    trackXZ(ox,oz);
    const lift=(Number(o.y)||0)-oldGround(ox,oz);
    const pathStates=Array.isArray(o.path)?o.path.map(pt=>{
      if(!pt)return null;
      const qx=Number(pt.x)||0,qz=Number(pt.z)||0;
      trackXZ(qx,qz);
      const qLift=pt.y!==undefined?(Number(pt.y)-oldGround(qx,qz)):0;
      return {x:qx,z:qz,lift:qLift};
    }).filter(Boolean):null;
    return {o,lift,pathStates};
  });

  const blockStates=Array.isArray(m.blocks)?m.blocks.map(b=>{
    if(!b)return null;
    const bx=Math.floor(Number(b.x)||0),bz=Math.floor(Number(b.z)||0);
    trackXZ(bx,bz);
    trackXZ(bx+1,bz+1);
    const bLift=(Number(b.y)||0)-oldGround(bx+0.5,bz+0.5);
    return {x:bx,z:bz,lift:bLift,shape:b.shape,tile:b.tile,rot:b.rot};
  }).filter(Boolean):[];

  const isSeedReroll=nextSeed!==undefined;
  if(isSeedReroll){
    m.seed=nextSeed;
  }

  if(targetShape==='flat'){
    if(!isSeedReroll){
      delete m.worldShape;
      delete m.hills;
      delete m.chunks;
      delete m.planetUnmapScale;
      const wantW=2*Math.ceil(Math.min(32,Math.max((m.width||18)/2,maxAbsX+1.5)));
      const wantD=2*Math.ceil(Math.min(32,Math.max((m.depth||12)/2,maxAbsZ+1.5)));
      m.width=Math.min(64,Math.max(8,wantW));
      m.depth=Math.min(64,Math.max(4,wantD));
    }
  }else if(targetShape==='large'){
    m.worldShape='large';
    if((m.width||0)<64)m.width=128;
    if((m.depth||0)<64)m.depth=128;
    if(!m.hills)m.hills={amp:2.2,freq:0.045,octaves:3,flatRadius:6};
  }else if(targetShape==='infinite'){
    m.worldShape='infinite';
    if(!m.seed)m.seed=4201;
    if(!m.hills)m.hills={amp:3.0,freq:0.035,octaves:4,flatRadius:6};
  }

  const newTi=new TerrainIndex({theme:scene.theme,map:m});
  const newGround=(px,pz)=>(m.base===false?0:newTi.surfaceY(px,pz));
  const hasChunks=Boolean(m.chunks&&Object.keys(m.chunks).length>0);
  const minObjY=targetShape==='infinite'?-16:(targetShape==='large'||hasChunks)?-8:0;
  const maxObjY=targetShape==='infinite'?48:targetShape==='large'?32:20;
  const minBlkY=minObjY;
  const maxBlkY=targetShape==='infinite'?48:targetShape==='large'?32:15;
  const isBounded=targetShape!=='infinite';
  const halfW=isBounded?Math.max(0.5,(m.width||18)/2-0.5):4095.5;
  const halfD=isBounded?Math.max(0.5,(m.depth||12)/2-0.5):4095.5;

  for(let i=0;i<objStates.length;i++){
    const st=objStates[i],o=st.o;
    if(isBounded){
      o.x=Math.round(clamp(Number(o.x)||0,-halfW,halfW)*100)/100;
      o.z=Math.round(clamp(Number(o.z)||0,-halfD,halfD)*100)/100;
    }
    const gy=newGround(o.x||0,o.z||0);
    o.y=clamp(Math.round((gy+st.lift)*100)/100,minObjY,maxObjY);
    if(st.pathStates){
      o.path=st.pathStates.map(ps=>{
        const qx=isBounded?Math.round(clamp(ps.x,-halfW,halfW)*100)/100:ps.x;
        const qz=isBounded?Math.round(clamp(ps.z,-halfD,halfD)*100)/100:ps.z;
        const qg=newGround(qx,qz);
        return {x:qx,z:qz,y:clamp(Math.round((qg+ps.lift)*100)/100,minObjY,maxObjY)};
      });
    }
  }

  if(blockStates.length){
    const minCellX=targetShape==='infinite'?-4096:(-m.width/2);
    const maxCellX=targetShape==='infinite'?4095:(m.width/2-1);
    const minCellZ=targetShape==='infinite'?-4096:(-m.depth/2);
    const maxCellZ=targetShape==='infinite'?4095:(m.depth/2-1);
    const placed=new Map();
    for(let i=0;i<blockStates.length;i++){
      const bs=blockStates[i];
      const ix=clamp(bs.x,minCellX,maxCellX);
      const iz=clamp(bs.z,minCellZ,maxCellZ);
      const gY=newGround(ix+0.5,iz+0.5);
      const iy=clamp(Math.round(gY+bs.lift),minBlkY,maxBlkY);
      const nb={x:ix,y:iy,z:iz,shape:bs.shape,tile:bs.tile};
      if(bs.rot)nb.rot=bs.rot;
      placed.set(ix+','+iy+','+iz,nb);
    }
    m.blocks=Array.from(placed.values());
  }

  if(isBounded&&Array.isArray(m.tiles)&&m.tiles.length){
    const minCellX=-m.width/2,maxCellX=m.width/2-1;
    const minCellZ=-m.depth/2,maxCellZ=m.depth/2-1;
    m.tiles=m.tiles.filter(ti=>ti&&ti.x>=minCellX&&ti.x<=maxCellX&&ti.z>=minCellZ&&ti.z<=maxCellZ);
  }
}

export function syncTerrainSubtab(scene,brush){
  if(!scene||!brush)return;
  const m=scene.map||{};
  const sceneKey=scene.id||'default';
  if(!brush.tabByScene||typeof brush.tabByScene!=='object')brush.tabByScene={};
  const isFirstVisit=!Object.prototype.hasOwnProperty.call(brush.tabByScene,sceneKey);
  if(isFirstVisit){
    const wantSculpt=prefersSculpt(m);
    brush.tabByScene[sceneKey]=wantSculpt?'sculpt':'blocks';
    brush.activeSceneId=sceneKey;
    if(wantSculpt&&SCULPT_TOOLS.indexOf(brush.tool)<0){
      brush.tool=brush.lastSculptTool||'raise';
      brush.erase=false;
    }else if(!wantSculpt&&SCULPT_TOOLS.indexOf(brush.tool)>=0){
      brush.tool=brush.lastBlockTool||'floor';
    }
  }else if(brush.activeSceneId!==sceneKey){
    brush.activeSceneId=sceneKey;
    const savedTab=brush.tabByScene[sceneKey];
    if(savedTab==='sculpt'&&SCULPT_TOOLS.indexOf(brush.tool)<0){
      brush.tool=brush.lastSculptTool||'raise';
      brush.erase=false;
    }else if(savedTab==='blocks'&&SCULPT_TOOLS.indexOf(brush.tool)>=0){
      brush.tool=brush.lastBlockTool||'floor';
    }
  }
}

export function buildShelf(api){
  const {scene,brush,libraryShell,change,render,renderer,slider}=api,m=scene.map;
  syncTerrainSubtab(scene,brush);
  const sceneKey=scene.id||'default';
  const isSculpt=SCULPT_TOOLS.indexOf(brush.tool)>=0;
  const wShape=m.worldShape||'flat';
  const tiles=Object.entries(TILESETS),shapes=Object.entries(SHAPES);
  const tileBtn=([id,ti])=>`<button type="button" data-tile="${id}" class="${brush.tile===id?'active':''}" style="--tile:${ti.color};--tile-light:${ti.light};--tile-dark:${ti.dark}"><span class="tile-sample tile-${id}"></span><span>${nameOf('tile',id,ti.name)}</span></button>`;
  const shapeBtn=([id,s])=>`<button type="button" data-shape="${id}" class="${brush.shape===id?'active':''}">${nameOf('shape',id,s.name)}</button>`;
  const rot=brush.rot||0;
  const bRad=Number.isFinite(Number(brush.radius))?Number(brush.radius):3;
  const bStr=Number.isFinite(Number(brush.strength))?Number(brush.strength):0.6;
  const maxDim=wShape==='large'?128:64;
  const pRad=(m.planet&&m.planet.radius)||18;

  const subtabsHtml=`<div class="build-subtabs"><button type="button" data-build-tab="sculpt" class="${isSculpt?'active':''}">${icon('mountain')}${t('build.tabSculpt')}</button><button type="button" data-build-tab="blocks" class="${!isSculpt?'active':''}">${icon('box')}${t('build.tabBlocks')}</button></div>`;

  const sculptBodyHtml=`<div class="sculpt-modes">${[
    ['raise','mountain','build.raise'],
    ['lower','down','build.lower'],
    ['smooth','waves','build.smooth'],
    ['flatten','slice','build.flatten'],
    ['biome','grid','build.biome']
  ].map(([id,ic,key])=>`<button type="button" data-build-tool="${id}" class="${brush.tool===id?'active':''}">${icon(ic)}${t(key)}</button>`).join('')}</div>`+
  `<div style="margin-top:12px">${slider('sculpt-radius',t('build.brushSize'),bRad,1,12,.5)}${slider('sculpt-strength',t('build.brushStrength'),bStr,.1,2,.1)}</div>`+
  (brush.tool==='biome'?`<div class="section-label" style="margin-top:14px">${t('build.tileset')}</div><div class="tile-palette">${tiles.slice(0,6).map(tileBtn).join('')}</div>${tiles.length>6?`<details class="more-details"><summary>${t('common.more')} ${icon('down')}</summary><div class="tile-palette">${tiles.slice(6).map(tileBtn).join('')}</div></details>`:''}`:'')+
  `<p class="build-note">${t('build.sculptNote')}</p>`+
  `<div class="build-actions"><span></span><button type="button" id="finish-build" class="quiet-button">${icon('check')}${t('common.done')}</button></div>`;

  const blocksBodyHtml=`<div class="build-modes">${[['floor','grid','build.floor'],['block','box','build.blocks'],['wall','layers','build.wall']].map(([id,ic,key])=>`<button type="button" data-build-tool="${id}" class="${brush.tool===id?'active':''}">${icon(ic)}${t(key)}</button>`).join('')}</div>`+
  `<div class="section-label" style="margin-top:14px">${t('build.tileset')}</div><div class="tile-palette">${tiles.slice(0,6).map(tileBtn).join('')}</div>${tiles.length>6?`<details class="more-details"><summary>${t('common.more')} ${icon('down')}</summary><div class="tile-palette">${tiles.slice(6).map(tileBtn).join('')}</div></details>`:''}`+
  (brush.tool==='block'?`<div class="section-label" style="margin-top:14px">${t('build.shape')}</div><div class="shape-chips" id="build-shape">${shapes.slice(0,4).map(shapeBtn).join('')}</div>${shapes.length>4?`<details class="more-details"><summary>${t('common.more')} ${icon('down')}</summary><div class="shape-chips">${shapes.slice(4).map(shapeBtn).join('')}</div></details>`:''}<button type="button" id="build-rotate" class="quiet-button">${icon('rotate')}${t('build.rotate')} · ${rot*90}°</button>`:'')+
  (brush.tool!=='floor'?`${slider('build-layer',t('build.layer'),brush.layer,0,15,1)}<p class="build-note">${t('build.layerNote')}</p>`:`<button type="button" id="apply-floor" class="button wide-button">${icon('grid')}${t('build.applyFloor')}</button>`)+
  `<div class="build-actions"><button type="button" id="build-erase" class="toggle" aria-pressed="${brush.erase}"><i></i>${t('build.eraser')}</button><button type="button" id="finish-build" class="quiet-button">${icon('check')}${t('common.done')}</button></div>`;

  const shapeCards=[
    ['flat','grid','build.shapeFlat'],
    ['large','expand','build.shapeLarge'],
    ['infinite','infinity','build.shapeInfinite'],
    ['planet','planet','build.shapePlanet']
  ];
  const isPlainGround=m.groundStyle==='plain';
  const curGroundTex=m.groundTextureAssetId||'';
  const curGroundScale=(m.groundTextureScale!==undefined&&Number.isFinite(Number(m.groundTextureScale)))?clamp(Number(m.groundTextureScale),0.25,4):1;
  const groundAssets=((api.project&&api.project.assets)||[]).filter(a=>a&&(a.kind==='image'||a.kind==='creature'||a.id===curGroundTex));
  const groundOpen=brush.groundOpen!==false;
  const groundTexHtml=`<details class="build-ground-settings" id="terrain-ground-details" ${groundOpen?'open':''}><summary>${t('build.groundTexture')} ${icon('down')}</summary>`+
    `<div class="seg-row" id="terrain-ground-style" role="group" aria-label="${esc(t('build.groundTexture'))}">`+
      `<button type="button" data-ground-style="textured" class="${!isPlainGround?'active':''}" aria-pressed="${!isPlainGround}">${esc(t('build.groundTextured'))}</button>`+
      `<button type="button" data-ground-style="plain" class="${isPlainGround?'active':''}" aria-pressed="${isPlainGround}">${esc(t('build.groundPlain'))}</button>`+
    `</div>`+
    `<div class="insp-mini-row" style="margin-top:8px">`+
      `<select id="terrain-ground-tex" aria-label="${esc(t('build.groundTexture'))}">`+
        `<option value="" ${!curGroundTex?'selected':''}>${esc(t('build.groundDefault'))}</option>`+
        groundAssets.map(a=>`<option value="${esc(a.id)}" ${curGroundTex===a.id?'selected':''}>${esc(a.name)}</option>`).join('')+
      `</select>`+
      `<button type="button" id="terrain-ground-import" class="button compact-import-btn">${esc(t('build.groundImport'))}</button>`+
      `<input id="terrain-ground-file" type="file" accept="image/*" hidden>`+
    `</div>`+
    `<div style="margin-top:6px">${slider('terrain-ground-scale',t('build.groundScale'),curGroundScale,0.25,4,0.25,'×')}</div>`+
  `</details>`;

  const mapSettingsHtml=`<details class="build-map-settings"><summary>${t('build.worldShape')} ${icon('down')}</summary>`+
    `<div class="world-shape-grid">${shapeCards.map(([id,ic,key])=>`<button type="button" class="world-shape-btn ${wShape===id?'active':''}" data-world-shape="${id}">${icon(ic)}<span>${t(key)}</span></button>`).join('')}</div>`+
    (wShape==='flat'||wShape==='large'?`<div class="transform-row" style="margin-top:12px"><label class="number-field"><span>W</span><input id="map-width" type="number" min="8" max="${maxDim}" step="2" value="${m.width}" aria-label="${esc(t('build.width'))}"></label><label class="number-field"><span>D</span><input id="map-depth" type="number" min="4" max="${maxDim}" step="2" value="${m.depth}" aria-label="${esc(t('build.depth'))}"></label></div><button type="button" id="resize-map" class="button wide-button">${icon('expand')}${t('build.resize')}</button>`:'')+
    (wShape==='planet'?`<div style="margin-top:10px">${slider('planet-radius',t('build.planetRadius'),pRad,14,32,1)}</div>`:'')+
    (wShape!=='flat'?`<button type="button" id="reroll-seed" class="quiet-button" style="margin-top:8px">${icon('wand')}${t('build.rerollSeed')}</button>`:'')+
    (wShape!=='planet'?`<button type="button" id="map-skirt" class="toggle" style="margin-top:8px" aria-pressed="${m.skirt!==false}"><i></i>${t('build.skirt')}</button>`:'')+
    `<button type="button" id="map-base" class="toggle" style="margin-top:6px" aria-pressed="${m.base}"><i></i>${t('build.base')}</button><p class="build-note">${t('build.baseNote')}</p></details>`;

  const dimLabel=wShape==='planet'?('R '+pRad):wShape==='infinite'?'∞':(`${m.width} × ${m.depth}`);
  libraryShell(
    t('build.title'),
    t('build.sub'),
    subtabsHtml+(isSculpt?sculptBodyHtml:blocksBodyHtml)+groundTexHtml+mapSettingsHtml+`<div class="build-meter"><span>${t('build.blockCount',{n:m.blocks.length.toLocaleString()})}</span><span>${dimLabel}</span><i style="--used:${m.blocks.length/MAX_BLOCKS*100}%"></i></div>`,
    `<div class="pill-note">${icon('hand')}${t('build.tip')}</div>`
  );

  const root=document.querySelector('#library'),q=s=>root.querySelector(s);
  root.querySelectorAll('[data-build-tab]').forEach(b=>b.onclick=()=>{
    const tab=b.dataset.buildTab;
    brush.tabByScene[sceneKey]=tab==='sculpt'?'sculpt':'blocks';
    if(tab==='sculpt'){
      brush.tool=brush.lastSculptTool||'raise';
      brush.erase=false;
    }else{
      brush.tool=brush.lastBlockTool||'floor';
    }
    api.start();
    render();
  });
  root.querySelectorAll('[data-build-tool]').forEach(b=>b.onclick=()=>{
    const nextTool=b.dataset.buildTool;
    brush.tool=nextTool;
    if(SCULPT_TOOLS.indexOf(nextTool)>=0){brush.lastSculptTool=nextTool;brush.erase=false;brush.tabByScene[sceneKey]='sculpt';}
    else{brush.lastBlockTool=nextTool;brush.tabByScene[sceneKey]='blocks';}
    api.start();
    render();
  });
  root.querySelectorAll('[data-tile]').forEach(b=>b.onclick=()=>{brush.tile=b.dataset.tile;api.start();render();});
  root.querySelectorAll('[data-shape]').forEach(b=>b.onclick=()=>{brush.shape=b.dataset.shape;brush.tool='block';brush.lastBlockTool='block';brush.tabByScene[sceneKey]='blocks';api.start();render();});
  if(q('#build-rotate'))q('#build-rotate').onclick=()=>{brush.rot=((brush.rot||0)+1)%4;api.start();render();};
  if(q('#build-layer')){const e=q('#build-layer');e.oninput=()=>{brush.layer=Number(e.value);e.style.setProperty('--fill',`${(Number(e.value)-Number(e.min))/(Number(e.max)-Number(e.min))*100}%`);q('#build-layer-value').textContent=e.value;api.start();};}
  if(q('#sculpt-radius')){const e=q('#sculpt-radius');e.oninput=()=>{brush.radius=Number(e.value);e.style.setProperty('--fill',`${(Number(e.value)-Number(e.min))/(Number(e.max)-Number(e.min))*100}%`);q('#sculpt-radius-value').textContent=Number(e.value).toFixed(1);api.start();};}
  if(q('#sculpt-strength')){const e=q('#sculpt-strength');e.oninput=()=>{brush.strength=Number(e.value);e.style.setProperty('--fill',`${(Number(e.value)-Number(e.min))/(Number(e.max)-Number(e.min))*100}%`);q('#sculpt-strength-value').textContent=Number(e.value).toFixed(1);api.start();};}
  if(q('#build-erase'))q('#build-erase').onclick=()=>{brush.erase=!brush.erase;api.start();render();};
  if(q('#finish-build'))q('#finish-build').onclick=()=>{api.finish();};
  if(q('#apply-floor'))q('#apply-floor').onclick=()=>{change(()=>{m.tileset=brush.tile;m.decorated=false;m.tiles=m.tiles.filter(ti=>ti.tile==='void');},'terrain');render();};

  root.querySelectorAll('[data-world-shape]').forEach(b=>b.onclick=()=>{
    const target=b.dataset.worldShape;
    if(target===wShape)return;
    change(()=>{
      if(target==='planet'){
        convertSceneToPlanet(scene,(m.planet&&m.planet.radius)||18);
      }else if(wShape==='planet'){
        convertPlanetToFlat(scene,target);
      }else{
        reprojectNonPlanetTerrain(scene,target);
      }
      if(target==='planet'&&brush.tool==='floor'){
        brush.tool=brush.lastSculptTool||'raise';
        brush.erase=false;
        brush.tabByScene[sceneKey]='sculpt';
      }
      if(api.resetTerrain)api.resetTerrain();
    });
    renderer.reset();
    const labelKey=target==='planet'?'build.shapePlanet':target==='infinite'?'build.shapeInfinite':target==='large'?'build.shapeLarge':'build.shapeFlat';
    api.toast(t('toast.worldShapeChanged',{shape:t(labelKey)}));
    render();
  });

  if(q('#planet-radius')){
    const pr=q('#planet-radius');
    let armed=true;
    let dragSnap=null;
    const rearm=()=>{armed=true;dragSnap=null;};
    pr.onpointerdown=rearm;
    pr.onpointerup=rearm;
    pr.onchange=rearm;
    pr.oninput=()=>{
      const nextR=Math.max(14,Math.min(32,Math.round(Number(pr.value)||18)));
      pr.style.setProperty('--fill',`${(nextR-14)/(32-14)*100}%`);
      q('#planet-radius-value').textContent=String(nextR);
      const dimSpan=q('.build-meter span + span');
      if(dimSpan)dimSpan.textContent='R '+nextR;
      const prevR=(m.planet&&m.planet.radius)||18;
      if(prevR===nextR)return;
      if(armed||!dragSnap){
        const seed0=m.seed||108;
        const oldPf0=new PlanetField(m.planet||{radius:prevR,res:24},seed0);
        dragSnap=capturePlanetAnchorSnapshot(scene,oldPf0,m.base!==false);
      }
      const scaleObjs=()=>{
        const seed=m.seed||108;
        if(!m.planet)m.planet={radius:nextR,res:24};
        else m.planet.radius=nextR;
        const newPf=new PlanetField(m.planet,seed);
        applyPlanetAnchorSnapshot(scene,dragSnap,newPf);
        if(api.resetTerrain)api.resetTerrain();
      };
      if(armed){armed=false;change(scaleObjs);}
      else{scaleObjs();if(api.changed)api.changed(true);}
    };
  }

  if(q('#reroll-seed'))q('#reroll-seed').onclick=()=>{
    change(()=>{
      const oldSeed=m.seed||100;
      const nextSeed=(oldSeed+137)%99991+1;
      if(m.worldShape==='planet'&&m.planet){
        const oldPf=new PlanetField(m.planet,oldSeed);
        m.seed=nextSeed;
        const newPf=new PlanetField(m.planet,m.seed);
        resamplePlanetAnchors(scene,oldPf,newPf,m.base!==false);
      }else{
        reprojectNonPlanetTerrain(scene,m.worldShape||'flat',nextSeed);
      }
      if(api.resetTerrain)api.resetTerrain();
    });
    render();
  };

  if(q('#resize-map'))q('#resize-map').onclick=()=>{
    const wEl=q('#map-width'),dEl=q('#map-depth');
    const rawW=wEl?String(wEl.value).trim():'',rawD=dEl?String(dEl.value).trim():'';
    if(!rawW||!rawD)return;
    const numW=Number(rawW),numD=Number(rawD);
    if(!Number.isFinite(numW)||!Number.isFinite(numD)||numW<=0||numD<=0)return;
    const w=Math.max(8,Math.min(128,Math.round(numW/2)*2)),d=Math.max(4,Math.min(128,Math.round(numD/2)*2));
    if(w===m.width&&d===m.depth){wEl.value=String(m.width);dEl.value=String(m.depth);return;}
    change(()=>{if((w>64||d>64)&&!m.worldShape)m.worldShape='large';resizeMap(scene,w,d);if(api.resetTerrain)api.resetTerrain();},'terrain');
    renderer.reset();
    api.toast(t('build.resized',{w:m.width,d:m.depth}));
    render();
  };
  const syncRendererGround=()=>{
    if(renderer&&typeof renderer.setGroundTexture==='function'){
      renderer.setGroundTexture(m.groundTextureAssetId||'',m.groundTextureScale||1,m.groundStyle);
    }
  };
  if(q('#terrain-ground-details'))q('#terrain-ground-details').ontoggle=e=>{brush.groundOpen=e.target.open;};
  root.querySelectorAll('[data-ground-style]').forEach(b=>b.onclick=()=>{
    const wantPlain=b.dataset.groundStyle==='plain';
    if(wantPlain===(m.groundStyle==='plain'))return;
    change(()=>{
      if(wantPlain)m.groundStyle='plain';
      else delete m.groundStyle;
      syncRendererGround();
    },'terrain');
    syncRendererGround();
    render();
  });
  if(q('#terrain-ground-tex'))q('#terrain-ground-tex').onchange=e=>{
    const val=e.target.value||'';
    change(()=>{
      if(val){m.groundTextureAssetId=val;delete m.groundStyle;}
      else delete m.groundTextureAssetId;
      syncRendererGround();
    },'terrain');
    syncRendererGround();
    render();
  };
  if(q('#terrain-ground-import')&&q('#terrain-ground-file')){
    const fIn=q('#terrain-ground-file');
    q('#terrain-ground-import').onclick=()=>fIn.click();
    fIn.onchange=e=>{
      const files=e.target.files;
      if(files&&files.length&&typeof api.importSlot==='function'){
        api.importSlot(files,a=>a.kind==='image',added=>{
          m.groundTextureAssetId=added.id;
          delete m.groundStyle;
          syncRendererGround();
          if(api.changed)api.changed('terrain');
          if(api.toast)api.toast(t('toast.groundTexApplied'));
        });
      }
      fIn.value='';
    };
  }
  if(q('#terrain-ground-scale')){
    if(typeof api.bindSlider==='function'){
      api.bindSlider('terrain-ground-scale',v=>{
        const nv=clamp(Math.round(Number(v)*100)/100,0.25,4);
        if(Math.abs(nv-1)<1e-6)delete m.groundTextureScale;
        else m.groundTextureScale=nv;
        syncRendererGround();
      },'×',false);
    }else{
      const scEl=q('#terrain-ground-scale');
      scEl.oninput=()=>{
        const nv=clamp(Math.round(Number(scEl.value)*100)/100,0.25,4);
        scEl.style.setProperty('--fill',`${(nv-0.25)/(4-0.25)*100}%`);
        const outEl=q('#terrain-ground-scale-value');
        if(outEl)outEl.textContent=nv.toFixed(2)+'×';
        change(()=>{
          if(Math.abs(nv-1)<1e-6)delete m.groundTextureScale;
          else m.groundTextureScale=nv;
          syncRendererGround();
        },false);
      };
    }
  }
  if(q('#map-skirt'))q('#map-skirt').onclick=()=>{change(()=>{if(m.skirt===false)delete m.skirt;else m.skirt=false;},'terrain');render();};
  if(q('#map-base'))q('#map-base').onclick=()=>{change(()=>{m.base=!m.base;m.decorated=false;if(api.resetTerrain)api.resetTerrain();},'terrain');render();};
}

export function renderHandPickerHtml(project,ids){
  const cfg=ids||{};
  const selId=cfg.selectId||'cam-hand-asset';
  const impId=cfg.importId||'cam-hand-import';
  const fileId=cfg.fileId||'cam-hand-file';
  const curHand=(project&&project.camera&&project.camera.handAssetId)||'';
  const handAssets=((project&&project.assets)||[]).filter(a=>a&&(a.kind==='model'||a.kind==='creature'||a.id===curHand));
  return `<div class="cam-hand-row">`+
    `<label class="field-label" for="${selId}">${t('cam.handTitle')}</label>`+
    `<div class="insp-mini-row">`+
      `<select id="${selId}" aria-label="${esc(t('cam.handTitle'))}">`+
        `<option value="" ${!curHand?'selected':''}>${esc(t('cam.handDefault'))}</option>`+
        handAssets.map(a=>`<option value="${esc(a.id)}" ${curHand===a.id?'selected':''}>${esc(a.name)}</option>`).join('')+
      `</select>`+
      `<button type="button" id="${impId}" class="button compact-import-btn">${esc(t('cam.handImport'))}</button>`+
      `<input id="${fileId}" type="file" accept=".glb,.gltf,.obj,.clai,.clai.json" hidden>`+
    `</div>`+
    `<p class="dialog-note">${t('cam.handNote')}</p>`+
  `</div>`;
}

export function bindHandPicker(root,api,ids){
  if(!root||!api||!api.project)return;
  const cfg=ids||{};
  const selEl=root.querySelector('#'+(cfg.selectId||'cam-hand-asset'));
  const impEl=root.querySelector('#'+(cfg.importId||'cam-hand-import'));
  const fileEl=root.querySelector('#'+(cfg.fileId||'cam-hand-file'));
  if(selEl){
    selEl.onchange=e=>{
      const val=e.target.value||'';
      api.change(()=>{
        if(val)api.project.camera.handAssetId=val;
        else delete api.project.camera.handAssetId;
        if(api.renderer&&typeof api.renderer.configure==='function')api.renderer.configure(api.project.camera);
      },false);
      if(api.renderer&&typeof api.renderer.configure==='function')api.renderer.configure(api.project.camera);
      if(api.onUpdated)api.onUpdated();
    };
  }
  if(impEl&&fileEl){
    impEl.onclick=()=>fileEl.click();
    fileEl.onchange=e=>{
      const files=e.target.files;
      if(files&&files.length&&typeof api.importSlot==='function'){
        api.importSlot(files,a=>a.kind==='model'||a.kind==='creature',added=>{
          api.project.camera.handAssetId=added.id;
          if(api.renderer&&typeof api.renderer.configure==='function')api.renderer.configure(api.project.camera);
          if(api.changed)api.changed(false);
          if(api.toast)api.toast(t('toast.handModelApplied'));
          if(api.onUpdated)api.onUpdated();
        });
      }
      fileEl.value='';
    };
  }
}

export function renderSurfaceTexHtml(project,obj){
  if(!obj)return '';
  const curTex=obj.textureAssetId||'';
  const imgAssets=((project&&project.assets)||[]).filter(a=>a&&(a.kind==='image'||a.id===curTex));
  return `<div class="insp-tex-block">`+
    `<label class="field-label insp-tex-label" for="insp-tex-asset">${t('insp.surfaceTex')}</label>`+
    `<div class="insp-mini-row">`+
      `<select id="insp-tex-asset" aria-label="${esc(t('insp.surfaceTex'))}">`+
        `<option value="" ${!curTex?'selected':''}>${esc(t('insp.texNone'))}</option>`+
        imgAssets.map(a=>`<option value="${esc(a.id)}" ${curTex===a.id?'selected':''}>${esc(a.name)}</option>`).join('')+
      `</select>`+
      `<button type="button" id="insp-tex-import" class="button compact-import-btn">${esc(t('insp.texImport'))}</button>`+
      `<input id="insp-tex-file" type="file" accept="image/*" hidden>`+
    `</div>`+
  `</div>`;
}

export function bindSurfaceTex(root,api){
  if(!root||!api)return;
  const selEl=root.querySelector('#insp-tex-asset');
  const impEl=root.querySelector('#insp-tex-import');
  const fileEl=root.querySelector('#insp-tex-file');
  if(selEl){
    selEl.onchange=e=>{
      const val=e.target.value||'';
      const o=api.getSelected?api.getSelected():null;
      if(!o)return;
      api.change(()=>{
        if(val)o.textureAssetId=val;
        else delete o.textureAssetId;
      },true);
      if(api.onUpdated)api.onUpdated();
    };
  }
  if(impEl&&fileEl){
    impEl.onclick=()=>fileEl.click();
    fileEl.onchange=e=>{
      const files=e.target.files;
      if(files&&files.length&&typeof api.importSlot==='function'){
        api.importSlot(files,a=>a.kind==='image',added=>{
          const o=api.getSelected?api.getSelected():null;
          if(!o)return;
          o.textureAssetId=added.id;
          if(api.changed)api.changed(true);
          if(api.toast)api.toast(t('toast.surfaceTexApplied'));
          if(api.onUpdated)api.onUpdated();
        });
      }
      fileEl.value='';
    };
  }
}

export function cameraDialog(api){
  const {project,showModal,change,slider,bindSlider}=api;
  let config=project.camera;
  const dlg=document.querySelector('#modal');
  let refreshedOnClose=false;
  const finishCameraDialog=()=>{
    if(refreshedOnClose)return;
    refreshedOnClose=true;
    if(api.refresh)api.refresh();
  };
  if(dlg&&typeof dlg.addEventListener==='function'){
    const onDlgClose=()=>{
      dlg.removeEventListener('close',onDlgClose);
      finishCameraDialog();
    };
    dlg.addEventListener('close',onDlgClose);
  }

  function show(){
    const p=config.preset,perspective=p==='first'||p==='third';
    const sc=(api.scene)||(project.scenes&&project.scenes[0])||{objects:[]};
    const candidates=(sc.objects||[]).filter(o=>o&&o.visible!==false&&!(hasBeh(o,'control')||hasBeh(o,'drive')));
    const curWatch=config.secondMode==='vantage'?'vantage':(config.observerId?('obs:'+config.observerId):'auto');
    const curFrame=config.controlFrame==='player'?'player':'camera';
    const hasShelfHand=Boolean(document.querySelector('#library #cam-hand-asset'));
    const handIds=hasShelfHand?{selectId:'modal-cam-hand-asset',importId:'modal-cam-hand-import',fileId:'modal-cam-hand-file'}:undefined;

    let settingsHtml='';
    if(p==='flat'||p==='side'){
      settingsHtml=`<div class="pill-note">${icon('hand')}${p==='side'?t('cam.sideNote'):t('cam.flatNote')}</div>${p==='flat'?`<button type="button" id="camera-follow" class="toggle" aria-pressed="${config.follow}" style="margin-top:16px"><i></i>${t('cam.follow')}</button>`:''}`;
    }else if(p==='second'){
      settingsHtml=`<label class="field-label" for="camera-watch-from">${t('cam.watchFrom')}</label>`+
        `<select id="camera-watch-from">`+
        `<option value="auto" ${curWatch==='auto'?'selected':''}>${esc(t('cam.watchAuto'))}</option>`+
        candidates.map(o=>`<option value="obs:${esc(o.id)}" ${curWatch==='obs:'+o.id?'selected':''}>${esc(t('cam.watchNpc',{name:o.name}))}</option>`).join('')+
        `<option value="vantage" ${curWatch==='vantage'?'selected':''}>${esc(t('cam.watchVantage'))}</option>`+
        `</select>`+
        `<label class="field-label">${t('cam.controlFrame')}</label>`+
        `<div class="seg-row">`+
        `<button type="button" data-cam-frame="camera" class="${curFrame==='camera'?'active':''}">${esc(t('cam.ctrlCamera'))}</button>`+
        `<button type="button" data-cam-frame="player" class="${curFrame==='player'?'active':''}">${esc(t('cam.ctrlPlayer'))}</button>`+
        `</div>`+
        `<div style="margin-top:12px">${slider('camera-height',t('cam.height'),config.height,.5,10,.1)}${slider('camera-distance',t('cam.distance'),config.distance,2,18,.5)}</div>`+
        `<div class="pill-note">${icon('eye2')}${t('cam.secondNote')}</div>`;
    }else{
      settingsHtml=`${slider('camera-height',p==='first'?t('cam.eye'):t('cam.height'),config.height,.5,p==='first'?3:12,.1)}${p!=='first'?slider('camera-distance',t('cam.distance'),config.distance,2,24,.5):''}${slider('camera-angle',t('cam.angle'),config.angle,p==='first'?-60:0,p==='first'?60:75,1,'°')}${slider('camera-yaw',t('cam.yaw'),config.yaw,-180,180,5,'°')}${p==='first'?renderHandPickerHtml(project,handIds):''}<div class="pill-note" style="margin-top:10px">${icon('waves')}${t('cam.smooth')} ${perspective?t('cam.dragLook'):t('cam.followNote')}</div>`;
    }

    showModal(
      t('cam.eyebrow'),
      `<h2>${t('cam.title')}</h2><p class="subtitle">${t('cam.sub')}</p>`+
      `<div class="camera-presets">${Object.entries(CAMERA_PRESETS).map(([id,c])=>`<button type="button" data-camera-preset="${id}" class="${p===id?'active':''}"><span class="camera-illustration ${id}">${icon(id==='first'?'eye':id==='second'?'eye2':id==='third'?'gamepad':id==='side'?'jump':id==='iso'?'box':'grid')}</span><strong>${nameOf('cam',id,c.name)}</strong></button>`).join('')}</div>`+
      `<div class="camera-settings">${settingsHtml}</div>`+
      `<div class="modal-actions"><button type="button" id="camera-done" class="button primary">${icon('check')}${t('cam.done')}</button></div>`
    );

    document.querySelectorAll('[data-camera-preset]').forEach(b=>b.onclick=()=>{
      if(b.dataset.cameraPreset===config.preset)return;
      change(()=>{
        const prevHand=project.camera&&project.camera.handAssetId;
        project.camera=cameraDefaults(b.dataset.cameraPreset);
        if(prevHand)project.camera.handAssetId=prevHand;
        project.mode=CAMERA_PRESETS[b.dataset.cameraPreset].mode;
      },false);
      config=project.camera;
      if(api.refresh)api.refresh();
      show();
    });
    if(p==='first'&&dlg){
      bindHandPicker(dlg,{project,change,changed:api.changed,renderer:api.renderer,importSlot:api.importSlot,toast:api.toast,onUpdated:()=>show()},handIds);
    }
    if(document.querySelector('#camera-follow'))document.querySelector('#camera-follow').onclick=()=>{change(()=>config.follow=!config.follow,false);show();};
    const watchSel=document.querySelector('#camera-watch-from');
    if(watchSel)watchSel.onchange=e=>{
      const val=e.target.value;
      change(()=>{
        if(val==='vantage'){config.secondMode='vantage';config.observerId='';}
        else if(val.indexOf('obs:')===0){config.secondMode='observer';config.observerId=val.slice(4);}
        else{config.secondMode='observer';config.observerId='';}
      },false);
      if(api.refresh)api.refresh();
      show();
    };
    document.querySelectorAll('[data-cam-frame]').forEach(b=>b.onclick=()=>{
      change(()=>{config.controlFrame=b.dataset.camFrame==='player'?'player':'camera';},false);
      show();
    });
    for(const field of ['height','distance','angle','yaw'])if(document.querySelector('#camera-'+field))bindSlider('camera-'+field,v=>{config[field]=v;},['angle','yaw'].includes(field)?'°':'');
    document.querySelector('#camera-done').onclick=()=>{if(dlg&&dlg.open)dlg.close();else finishCameraDialog();};
  }
  show();
}
