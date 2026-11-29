import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeProject,validateProject,object,scene,KINDS,BEHAVIORS,ASSETS,makeBehavior,getTemplates,makeV1Project} from '../src/model.js';
import {KINDS as CONTRACT_KINDS,BEHAVIOR_IDS,SCENE_THEMES,STARTER_IDS} from '../src/contracts.js';
const blank=()=>makeProject('blank');
test('v1 projects migrate to a clean v2 without mutating the input',()=>{const p=makeProject('quest');p.version=1;delete p.world;const before=JSON.stringify(p);const v=validateProject(p);assert.equal(v.version,2);assert.deepEqual(v.world,{backdropAssetId:''});assert.equal(JSON.stringify(p),before);assert.deepEqual(v.scenes[0].objects[0].behaviors,p.scenes[0].objects[0].behaviors);assert.equal(v.rules.scoreMode,undefined);assert.equal(v.vars,undefined);});
test('unknown versions are rejected',()=>{const p=blank();p.version=3;assert.throws(()=>validateProject(p));});
test('makeProject emits version 2 and keeps sparse defaults',()=>{for(const id of ['quest','shooter','racing','story','platformer','blank']){const p=makeProject(id);assert.equal(p.version,2);assert.deepEqual(p.world,{backdropAssetId:''});assert.equal(validateProject(p).scenes.length,p.scenes.length);}assert.equal(getTemplates().length,6);assert.equal(makeV1Project('story').name,'The Moon Door');});
test('all 44 kinds are creatable and survive validation with their default behaviors',()=>{assert.equal(KINDS.length,44);assert.deepEqual(KINDS,CONTRACT_KINDS);const p=blank();p.scenes[0].objects=KINDS.map((k,i)=>object(k,(i%8)-4,Math.floor(i/8)-2));const v=validateProject(p);assert.equal(v.scenes[0].objects.length,44);for(let i=0;i<44;i++){assert.equal(v.scenes[0].objects[i].kind,KINDS[i]);assert.deepEqual(v.scenes[0].objects[i].behaviors,p.scenes[0].objects[i].behaviors,KINDS[i]);}for(const a of ASSETS){assert.ok(a.title.en&&a.title['zh-CN'],a.kind);}});
test('behavior catalogue covers all 44 behaviors with bilingual names, params and categories',()=>{assert.equal(Object.keys(BEHAVIORS).length,44);assert.deepEqual(Object.keys(BEHAVIORS),[...BEHAVIOR_IDS]);for(const id of BEHAVIOR_IDS){const b=BEHAVIORS[id];assert.ok(b.name&&b.icon&&b.title.en&&b.title['zh-CN']&&b.desc['zh-CN'],id);assert.ok(['move','combat','items','world','fx'].includes(b.category),id);assert.ok(b.params);}assert.equal(BEHAVIORS.control.speed,4.2);assert.equal(BEHAVIORS.jump.power,6);});
test('behavior params are clamped and string params are whitelisted',()=>{const p=blank();p.scenes[0].objects=[object('door',0,0,{behaviors:[{type:'door',color:'purple'},{type:'dash',speed:999,cooldown:-4},{type:'mover',axis:'q',distance:3},{type:'chest',gives:'javascript:x'},{type:'item',name:'<b>sword</b>'},{type:'spawner',kind:'dragon',onHit:'yes'},{type:'nope'}]})];const b=validateProject(p).scenes[0].objects[0].behaviors;assert.equal(b.length,6);assert.equal(b[0].color,'gold');assert.equal(b[1].speed,20);assert.equal(b[1].cooldown,.2);assert.equal(b[2].axis,'x');assert.equal(b[3].gives,'score:3');assert.equal(b[4].name,'bswordb');assert.equal(b[5].kind,'fruit');assert.equal(b[5].onHit,false);});
test('voxel, song and animated sprite assets validate within their budgets',()=>{const p=blank();const cells=Buffer.from(new Uint8Array(1000).fill(1)).toString('base64');const png='data:image/png;base64,'+Buffer.from('x'.repeat(40)).toString('base64');p.assets=[{id:'v1',kind:'voxel',name:'Pup',voxel:{v:1,s:10,pal:['#ff8065','bad'],cells}},{id:'v2',kind:'voxel',voxel:{s:10,pal:['#ffffff'],cells:'!!!'}},{id:'s1',kind:'song',song:{bpm:999,inst:'tuba',notes:[1,2,300],drums:[]}},{id:'i1',kind:'image',src:png,width:128,height:32,frames:4,fps:99}];const v=validateProject(p);assert.equal(v.assets.length,3);assert.deepEqual(v.assets[0].voxel.pal,['#ff8065']);assert.equal(v.assets[0].voxel.cells.length,1336);assert.equal(v.assets[1].song.bpm,160);assert.equal(v.assets[1].song.inst,'marimba');assert.equal(v.assets[1].song.notes.length,16);assert.equal(v.assets[1].song.notes[2],255);assert.equal(v.assets[2].frames,4);assert.equal(v.assets[2].fps,24);assert.equal(v.assets[2].frameWidth,32);});
test('scene v2 fields: themes, weather, timeOfDay, goal and logic',()=>{const p=blank();const s=p.scenes[0];s.theme='dungeon';s.weather='rain';s.timeOfDay=30;s.goal={score:3};s.logic=[{when:{type:'start',args:{}},if:[],do:[{type:'say',args:{text:'hi'}}]},{when:{type:'explode'},do:[]}];const v=validateProject(p).scenes[0];assert.equal(v.theme,'dungeon');assert.equal(v.weather,'rain');assert.equal(v.timeOfDay,24);assert.deepEqual(v.goal,{score:3});assert.equal(v.logic.length,1);for(const t of SCENE_THEMES){s.theme=t;assert.equal(validateProject(p).scenes[0].theme,t);}s.theme='moon';s.weather='lava';assert.equal(validateProject(p).scenes[0].theme,'forest');assert.equal(validateProject(p).scenes[0].weather,undefined);});
test('world, rules, vars and object extras stay sparse and clamped',()=>{const p=blank();p.world={backdropAssetId:'sky',gravity:999,coyote:.2,hurt:'explode'};p.rules.scoreMode='global';p.vars=[{name:'coins',value:5},{name:'coins',value:1},{name:'1bad',value:2},{name:'big',value:1e9}];p.genre='merge';p.scenes[0].objects[0].group='gate';p.scenes[0].objects[0].hp=500;p.scenes[0].objects[0].value=7;const v=validateProject(p);assert.deepEqual(v.world,{backdropAssetId:'sky',gravity:40,coyote:.2,hurt:'respawn'});assert.equal(v.rules.scoreMode,'global');assert.deepEqual(v.vars,[{name:'coins',value:5},{name:'big',value:1e6}]);assert.equal(v.genre,'merge');for(const g of STARTER_IDS){p.genre=g;assert.equal(validateProject(p).genre,g);}const o=v.scenes[0].objects[0];assert.equal(o.group,'gate');assert.equal(o.hp,99);assert.equal(o.value,7);});
test('makeBehavior fills numeric and string defaults',()=>{assert.deepEqual(makeBehavior('key'),{type:'key',enabled:true,color:'gold'});assert.deepEqual(makeBehavior('dash'),{type:'dash',enabled:true,speed:12,cooldown:.6});});
test('engine sources avoid Chrome 61 hazards, eval and URL literals',()=>{for(const f of ['model.js','terrain.js','simulation.js','codec.js','logic.js','soulscript.js']){const src=readFileSync(new URL('../src/'+f,import.meta.url),'utf8');for(const bad of ['Object.fromEntries','.flat(','.flatMap(','.matchAll(','globalThis','structuredClone','replaceAll(','queueMicrotask','eval(','new Function','http://','https://','.at('])assert.ok(!src.includes(bad),`${f} contains ${bad}`);}});
test('model hardening: Flipnote PNG/WebP headers, GLB/GLTF URIs, chest/camera prototype guards, root allowlist, rig/clip validation',()=>{
 const makePngHdr=(w,h)=>{const b=new Uint8Array(24);b.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52]);const dv=new DataView(b.buffer);dv.setUint32(16,w,false);dv.setUint32(20,h,false);return 'data:image/png;base64,'+Buffer.from(b).toString('base64');};
 const makeWebpVp8x=(w,h)=>{const b=new Uint8Array(30);b.set([0x52,0x49,0x46,0x46,22,0,0,0,0x57,0x45,0x42,0x50,0x56,0x50,0x38,0x58,10,0,0,0]);const wm=w-1,hm=h-1;b[24]=wm&255;b[25]=(wm>>8)&255;b[26]=(wm>>16)&255;b[27]=hm&255;b[28]=(hm>>8)&255;b[29]=(hm>>16)&255;return 'data:image/webp;base64,'+Buffer.from(b).toString('base64');};
 const makeGlb=jsonObj=>{const j=Buffer.from(JSON.stringify(jsonObj),'utf8');const pad=(4-(j.length%4))%4;const jLen=j.length+pad;const b=Buffer.alloc(20+jLen);b.write('glTF',0);b.writeUInt32LE(2,4);b.writeUInt32LE(20+jLen,8);b.writeUInt32LE(jLen,12);b.writeUInt32LE(0x4e4f534a,16);j.copy(b,20);b.fill(0x20,20+j.length);return 'data:model/gltf-binary;base64,'+b.toString('base64');};
 const p=blank();
 p.extraEvilRoot='dropped';
 p.camera={preset:'toString'};
 p.scenes[0].objects=[object('chest',0,0,{behaviors:[{type:'chest',gives:['score:1']},{type:'chest',gives:123}]})];
 p.assets=[
  {id:'good_glb',kind:'model',format:'glb',src:makeGlb({asset:{version:'2.0'},buffers:[{byteLength:4}],images:[{uri:'data:image/png;base64,AAAA'}]})},
  {id:'bad_glb_ext',kind:'model',format:'glb',src:makeGlb({asset:{version:'2.0'},images:[{uri:'tex.png'}]})},
  {id:'bad_gltf_ext',kind:'model',format:'gltf',src:'data:model/gltf+json;base64,'+Buffer.from(JSON.stringify({asset:{version:'2.0'},buffers:[{uri:'https://evil.test/a.bin'}]})).toString('base64')},
  {id:'ok_webp_cr',kind:'creature',creature:{clay:{preset:'orb',gridSize:28},flipnote:{src:makeWebpVp8x(128,64),frames:2,size:64}}},
  {id:'big_png_cr',kind:'creature',creature:{clay:{preset:'orb',gridSize:28},flipnote:{src:makePngHdr(256,256),frames:2,size:64}}},
  {id:'mismatch_png_cr',kind:'creature',creature:{clay:{preset:'orb',gridSize:28},flipnote:{src:makePngHdr(64,64),frames:4,size:64}}},
  {id:'rig_clip_cr',kind:'creature',creature:{
   clay:{v:1,gridSize:28,palette:['#ff9ec4'],color:'#ff9ec4',data:'AAAA',strokes:[{tool:'add',pos:[0,0,0],size:0.5}]},
   rig:{preset:'custom',bones:[{id:'r',pos:[0,0,0],parent:-1},null,{id:'c',pos:[0,1,0],parent:0},{id:'badp',pos:[0,2,0],parent:1}]},
   clips:{idle:Buffer.from([1,15,2,1,0,0,0,0,0,0]).toString('base64url'),walk:Buffer.from([1,15,2,99,0,0]).toString('base64url')}
  }}
 ];
 const v=validateProject(p);
 assert.equal('extraEvilRoot' in v,false,'unknown root keys stripped');
 assert.equal(v.camera.preset,'iso','prototype preset rejected');
 assert.equal(v.scenes[0].objects[0].behaviors[0].gives,'score:3');
 assert.equal(v.scenes[0].objects[0].behaviors[1].gives,'score:3');
 const ids=v.assets.map(a=>a.id);
 assert.deepEqual(ids,['good_glb','ok_webp_cr','rig_clip_cr']);
 const rc=v.assets.find(a=>a.id==='rig_clip_cr').creature;
 assert.equal(rc.clay.color,'#ff9ec4');
 assert.equal(rc.clay.strokes.length,1);
 assert.equal(rc.clay.strokes[0].radius,0.5);
 assert.deepEqual(rc.rig.bones.map(b=>b.parent),[-1,0,0],'rig parents remapped without skipped/self parent');
 assert.ok(rc.clips.idle,'valid string clip preserved');
 assert.equal(rc.clips.walk,undefined,'truncated/over-frame clip dropped');
});
