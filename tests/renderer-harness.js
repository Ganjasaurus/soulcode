import * as THREE from 'three';
import {Renderer,exportGroupToGLB} from '../src/renderer.js';
import {makeProject,cameraDefaults,object} from '../src/model.js';
import {Simulation} from '../src/simulation.js';
window.runRendererChecks=async()=>{
 const host=document.createElement('div');host.style='position:fixed;inset:0;background:#152633';document.body.append(host);
 const p=makeProject('blank'),s=p.scenes[0];s.map.width=s.map.depth=64;s.map.decorated=false;s.objects=[];
 for(let x=-32;x<32;x++)for(let z=-32;z<32;z++)s.map.blocks.push({x,y:0,z,tile:'stone',shape:'cube'});
 const r=new Renderer(host,'3d');r.configure(cameraDefaults('iso'));r.setScene(s,[]);r.draw([],0);
 const placementHeight=r.placementPoint(500,350).y;
 const terrainBatches=r.terrainGroup.children.length,blocks=r.terrainGroup.children.reduce((n,m)=>n+(m.userData.shape==='cube'?m.count:0),0),drawCalls=r.renderer.info.render.calls;
 s.objects=[object('hero',.5,.5,{y:1})];r.setScene(s,[]);p.camera=cameraDefaults('third');r.beginPlay(p.camera,s.objects[0]);const sim=new Simulation(p);
 let cameraTypes=[];for(const preset of ['first','third','iso']){r.beginPlay(cameraDefaults(preset),sim.player);r.draw(sim.objects,1,sim);cameraTypes.push(r.camera.type);}
 r.beginPlay(cameraDefaults('third'),sim.player);const times=[];let last=performance.now();for(let i=0;i<15;i++){await new Promise(requestAnimationFrame);const now=performance.now();times.push(now-last);last=now;sim.update(1/60,{right:true});r.draw(sim.objects,2+i/60,sim);}
 const finite=r.camera.position.toArray().every(Number.isFinite),medianFrameMs=times.sort((a,b)=>a-b)[Math.floor(times.length/2)];
 r.endPlay();

 // Verify custom 3D GLB/OBJ normalization, vertexColors, objectId picking, flat/wall billboards, and world backdrop
 const srcGroup=new THREE.Group();
 const boxGeo=new THREE.BoxGeometry(4,2,2);
 const count=boxGeo.attributes.position.count,cols=new Float32Array(count*3);
 for(let i=0;i<count;i++){cols[i*3]=.9;cols[i*3+1]=.4;cols[i*3+2]=.2;}
 boxGeo.setAttribute('color',new THREE.BufferAttribute(cols,3));
 const srcMesh=new THREE.Mesh(boxGeo,new THREE.MeshStandardMaterial({vertexColors:true}));
 srcMesh.position.set(10,5,-6);srcGroup.add(srcMesh);
 const glbBytes=exportGroupToGLB(srcGroup);
 let bin='';for(let i=0;i<glbBytes.length;i++)bin+=String.fromCharCode(glbBytes[i]);
 const glbSrc='data:model/gltf-binary;base64,'+btoa(bin);
 const objText='v 0 2 0 1 0 0\nv 2 2 0 0 1 0\nv 0 4 0 0 0 1\nf 1 2 3\n';
 const objSrc='data:model/obj;base64,'+btoa(objText);
 const pngSrc='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
 const testAssets=[
  {id:'a-glb',kind:'model',format:'glb',name:'clay.glb',src:glbSrc},
  {id:'a-obj',kind:'model',format:'obj',name:'tri.obj',src:objSrc},
  {id:'a-img',kind:'image',name:'sky.png',src:pngSrc,width:16,height:16},
 ];
 const mGlb=object('model',0,0,{id:'id-glb',assetId:'a-glb',scale:2});
 const mObj=object('model',3,0,{id:'id-obj',assetId:'a-obj',scale:1});
 const mFlat=object('image',-3,0,{id:'id-flat',assetId:'a-img',billboard:'flat'});
 const mWall=object('image',-3,2,{id:'id-wall',assetId:'a-img',billboard:'wall'});
 s.objects=[mGlb,mObj,mFlat,mWall];
 r.setScene(s,testAssets,{backdropAssetId:'a-img'});
 await new Promise(res=>setTimeout(res,80));
 r.draw(s.objects,3);
 const glbGroup=r.meshes.get('id-glb');
 glbGroup.updateMatrixWorld(true);
 const worldBox=new THREE.Box3().setFromObject(glbGroup);
 const worldSize=new THREE.Vector3(),worldCenter=new THREE.Vector3();
 worldBox.getSize(worldSize);worldBox.getCenter(worldCenter);
 let glbVertexColors=false,allIdsMatch=true;
 glbGroup.traverse(n=>{if(n.userData.objectId!=='id-glb')allIdsMatch=false;if(n.isMesh&&n.material?.vertexColors)glbVertexColors=true;});
 const objGroup=r.meshes.get('id-obj');
 let objVertexColors=false;objGroup.traverse(n=>{if(n.isMesh&&n.material?.vertexColors)objVertexColors=true;});
 const flatMesh=r.meshes.get('id-flat').children[0];
 const wallMesh=r.meshes.get('id-wall').children[0];
 const hasBackdrop=Boolean(r.world.background);
 r.setBackdrop('',testAssets);
 const clearedBackdrop=r.world.background===null;
 const r2=v=>Number(v.toFixed(2))||0;
 const customChecks={
  glbMaxDim:r2(Math.max(worldSize.x,worldSize.y,worldSize.z)),
  glbMinY:r2(worldBox.min.y),
  glbCenterX:r2(worldCenter.x),
  glbCenterZ:r2(worldCenter.z),
  glbVertexColors,
  objVertexColors,
  allIdsMatch,
  flatRotX:r2(flatMesh.rotation.x),
  wallUpright:Boolean(wallMesh.userData.upright),
  hasBackdrop,
  clearedBackdrop,
 };

 r.destroy();host.remove();return {terrainBatches,blocks,drawCalls,cameraTypes,finite,medianFrameMs,placementHeight,customChecks};
};
