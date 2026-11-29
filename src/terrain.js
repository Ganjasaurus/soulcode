// Terrain stays data-only. Rendering batches cells; collision visits nearby columns.
import {SHAPES as SHAPE_DEFS,TILESETS_V2,PHYSICS,LIMITS} from './contracts.js';
const V1_TILES={grass:{name:'Meadow',color:'#378e68',light:'#67b87d',dark:'#267655'},brick:{name:'Brick',color:'#b26d59',light:'#de9e7e',dark:'#704b4b'},stone:{name:'Stone',color:'#718997',light:'#a0b4bf',dark:'#536875'},sand:{name:'Sand',color:'#c5a475',light:'#e3c795',dark:'#ac8c5f'},wood:{name:'Wood',color:'#98724f',light:'#c49c6a',dark:'#6b4c36'},ice:{name:'Ice',color:'#79b7cc',light:'#c3edf3',dark:'#4f8fae'},metal:{name:'Neon',color:'#263e50',light:'#61dff3',dark:'#1a2d3e'}};
const V2_TILES={water:{name:'Water',color:'#2f7fc1',light:'#7cc7f2',dark:'#1d5a8f'},lava:{name:'Lava',color:'#e2552b',light:'#ffb347',dark:'#9c2a17'},bounce:{name:'Bounce',color:'#e86bb4',light:'#ffb1dc',dark:'#a4417c'},breakable:{name:'Crumble',color:'#a88a6a',light:'#d1b591',dark:'#6f5a44'},conveyor:{name:'Conveyor',color:'#3b4652',light:'#f3c74e',dark:'#232b33'}};
const ZH={grass:'草地',brick:'砖块',stone:'石头',sand:'沙子',wood:'木头',ice:'冰面',metal:'霓虹',water:'水',lava:'岩浆',bounce:'弹跳',breakable:'易碎',conveyor:'传送带'};
export const TILESETS={};
for(const id of Object.keys(V1_TILES).concat(Object.keys(V2_TILES))){const base=V1_TILES[id]||V2_TILES[id];TILESETS[id]=Object.assign({},base,TILESETS_V2[id]||{},{title:{en:base.name,'zh-CN':ZH[id]}});}
const SHAPE_NAMES={cube:['Block','方块'],slab:['Platform','平台'],pillar:['Pillar','柱子'],ramp:['Ramp','斜坡'],stairs:['Stairs','台阶'],fence:['Fence','栅栏'],arch:['Arch','拱门']};
export const SHAPES={};
for(const id of Object.keys(SHAPE_DEFS)){const d=SHAPE_DEFS[id];SHAPES[id]=Object.assign({},d,{name:SHAPE_NAMES[id][0],title:{en:SHAPE_NAMES[id][0],'zh-CN':SHAPE_NAMES[id][1]},height:d.height});}
export const STAIR_STEPS=4; // stairs rise in 4 steps of .25 so every step is below PHYSICS.stepUp
export const FLUID_TILES=['water'];
export const MAX_BLOCKS=LIMITS.blocks;
// Directional blocks: ramps/stairs/fences/arches by shape, conveyors by tile.
export const rotatable=(shape,tile)=>!!((SHAPES[shape]&&SHAPES[shape].rot)||tile==='conveyor');
const MAX_Y=LIMITS.mapHeight-1;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));const number=(v,d,a,b)=>Number.isFinite(Number(v))?clamp(Number(v),a,b):d;
export const defaultMap=theme=>({width:18,depth:12,base:true,tileset:theme==='sand'?'sand':theme==='space'||theme==='race'?'metal':theme==='night'||theme==='dungeon'?'stone':theme==='snow'?'ice':theme==='village'?'grass':'grass',tiles:[],blocks:[],decorated:true});
export function normalizeMap(value,theme='forest'){
 const m=Object.assign({},defaultMap(theme),value||{});m.width=Math.round(number(m.width,18,LIMITS.mapMinWidth,LIMITS.mapMax)/2)*2;m.depth=Math.round(number(m.depth,12,LIMITS.mapMinDepth,LIMITS.mapMax)/2)*2;m.base=m.base!==false;m.decorated=m.decorated!==false;m.tileset=TILESETS[m.tileset]?m.tileset:'grass';
 const cells=new Map(),blocks=new Map();
 for(const t of (Array.isArray(m.tiles)?m.tiles:[]).slice(0,4096)){if(!t)continue;const x=Math.floor(number(t.x,0,-m.width/2,m.width/2-1)),z=Math.floor(number(t.z,0,-m.depth/2,m.depth/2-1));if(TILESETS[t.tile]||t.tile==='void')cells.set(`${x},${z}`,{x,z,tile:t.tile});}
 for(const b of (Array.isArray(m.blocks)?m.blocks:[]).slice(0,MAX_BLOCKS)){if(!b)continue;const x=Math.floor(number(b.x,0,-m.width/2,m.width/2-1)),z=Math.floor(number(b.z,0,-m.depth/2,m.depth/2-1)),y=Math.floor(number(b.y,0,0,MAX_Y));const shape=SHAPES[b.shape]?b.shape:'cube';const out={x,y,z,shape,tile:TILESETS[b.tile]?b.tile:m.tileset};const rot=Math.floor(number(b.rot,0,0,3));if(rot&&rotatable(shape,out.tile))out.rot=rot;blocks.set(`${x},${y},${z}`,out);}
 return {width:m.width,depth:m.depth,base:m.base,tileset:m.tileset,decorated:m.decorated,tiles:Array.from(cells.values()),blocks:Array.from(blocks.values())};
}
export function bounds(scene,margin=.35){const m=scene.map||defaultMap(scene.theme);return {minX:-m.width/2+margin,maxX:m.width/2-margin,minZ:-m.depth/2+margin,maxZ:m.depth/2-margin};}
export function paintCell(map,cell,brush){
 const x=Math.floor(cell.x),z=Math.floor(cell.z),y=Math.max(0,Math.min(MAX_Y,Math.floor(cell.y||0)));
 if(x< -map.width/2||x>=map.width/2||z< -map.depth/2||z>=map.depth/2)return false;
 if(brush.tool==='floor'){
  const old=map.tiles.find(t=>t.x===x&&t.z===z),tile=brush.erase?'void':brush.tile;if(old&&old.tile===tile)return false;
  map.tiles=map.tiles.filter(t=>t.x!==x||t.z!==z);map.tiles.push({x,z,tile});map.decorated=false;return true;
 }
 if(brush.erase){const before=map.blocks.length;map.blocks=map.blocks.filter(b=>b.x!==x||b.z!==z||b.y!==y);return before!==map.blocks.length;}
 let changed=false;for(let i=0;i<(brush.tool==='wall'?3:1);i++){const by=y+i;if(by>MAX_Y)break;const old=map.blocks.find(b=>b.x===x&&b.z===z&&b.y===by),shape=brush.tool==='wall'?'cube':(SHAPES[brush.shape]?brush.shape:'cube');const rot=rotatable(shape,brush.tile)?Math.floor(number(brush.rot,0,0,3)):0;if(old&&old.tile===brush.tile&&old.shape===shape&&(old.rot||0)===rot)continue;if(!old&&map.blocks.length>=MAX_BLOCKS)break;map.blocks=map.blocks.filter(b=>b!==old);const block={x,y:by,z,shape,tile:brush.tile};if(rot)block.rot=rot;map.blocks.push(block);changed=true;}
 map.decorated=false;return changed;
}
export function resizeMap(scene,width,depth){const m=scene.map; // Grow freely; shrinking never silently deletes existing work.
 const occupied=m.blocks.concat(m.tiles,scene.objects.map(o=>({x:o.x,z:o.z})));
 const neededW=Math.max(8,...occupied.map(b=>2*Math.ceil(Math.abs(b.x+.5)+.5))),neededD=Math.max(4,...occupied.map(b=>2*Math.ceil(Math.abs(b.z+.5)+.5)));
 m.width=Math.max(Math.min(64,width),Math.min(64,neededW));m.depth=Math.max(Math.min(64,depth),Math.min(64,neededD));return {width:m.width,depth:m.depth};
}
// Direction a rotatable block "faces" (ramps rise toward it): 0 = north (-z), 1 = east (+x), 2 = south (+z), 3 = west (-x).
export const ROT_VECTORS=[{x:0,z:-1},{x:1,z:0},{x:0,z:1},{x:-1,z:0}];
// Progress (0..1) across a cell toward the rot direction.
function along(b,x,z){const lx=clamp(x-b.x,0,1),lz=clamp(z-b.z,0,1);switch(b.rot||0){case 1:return lx;case 2:return lz;case 3:return 1-lx;default:return 1-lz;}}
// Solid boxes of a block in world space. Ramps and stairs are surfaces (see surfaceTop) instead of boxes.
export function blockBoxes(b){
 const s=SHAPES[b.shape]||SHAPES.cube,p=s.profile;
 if(FLUID_TILES.indexOf(b.tile)>=0)return [];
 if(p==='post'){const r=s.r||.3;return [{x0:b.x+.5-r,x1:b.x+.5+r,z0:b.z+.5-r,z1:b.z+.5+r,y0:b.y,y1:b.y+s.height}];}
 if(p==='arch'){const ns=(b.rot||0)%2===0,leg=.1,top=b.y+(s.open||1.5),out=[{x0:b.x,x1:b.x+1,z0:b.z,z1:b.z+1,y0:top,y1:b.y+s.height}];
  if(ns){out.push({x0:b.x,x1:b.x+leg,z0:b.z,z1:b.z+1,y0:b.y,y1:top},{x0:b.x+1-leg,x1:b.x+1,z0:b.z,z1:b.z+1,y0:b.y,y1:top});}
  else{out.push({x0:b.x,x1:b.x+1,z0:b.z,z1:b.z+leg,y0:b.y,y1:top},{x0:b.x,x1:b.x+1,z0:b.z+1-leg,z1:b.z+1,y0:b.y,y1:top});}
  return out;}
 if(p==='ramp'||p==='stairs')return [];
 return [{x0:b.x,x1:b.x+1,z0:b.z,z1:b.z+1,y0:b.y,y1:b.y+s.height,oneWay:!!s.oneWay}];
}
// Height of a ramp/stairs surface at (x,z).
export function surfaceTop(b,x,z){const t=along(b,x,z);if(b.shape==='stairs')return b.y+Math.min(STAIR_STEPS,Math.floor(t*STAIR_STEPS)+1)/STAIR_STEPS;return b.y+t*(SHAPES[b.shape]||SHAPES.cube).height;}
const overlaps=(x,z,r,bx)=>x+r>bx.x0&&x-r<bx.x1&&z+r>bx.z0&&z-r<bx.z1;
export class TerrainIndex{
 constructor(scene){this.map=scene.map||defaultMap(scene.theme);this.columns=new Map();this.tiles=new Map(this.map.tiles.map(t=>[`${t.x},${t.z}`,t.tile]));for(const b of this.map.blocks)this.add(b);this.lastChecks=0;this.version=0;}
 add(b){const key=`${b.x},${b.z}`;if(!this.columns.has(key))this.columns.set(key,[]);this.columns.get(key).push(b);}
 remove(b){const col=this.columns.get(`${b.x},${b.z}`);if(!col)return false;const i=col.indexOf(b);if(i<0)return false;col.splice(i,1);const j=this.map.blocks.indexOf(b);if(j>=0)this.map.blocks.splice(j,1);this.version++;return true;}
 nearby(x,z,r=.32){this.lastChecks=0;const result=[];for(let gx=Math.floor(x-r);gx<=Math.floor(x+r);gx++)for(let gz=Math.floor(z-r);gz<=Math.floor(z+r);gz++){this.lastChecks++;const col=this.columns.get(`${gx},${gz}`);if(col)for(const b of col)result.push(b);}return result;}
 tileAt(x,z){return this.tiles.get(`${Math.floor(x)},${Math.floor(z)}`);}
 baseAt(x,z){const t=this.tileAt(x,z);return t==='void'?false:!!(this.map.base||t);}
 // Highest supporting surface at or below feet(+.12). Returns {top, block|null, tile}.
 support(x,z,feet=0,r=.28){
  let top=this.baseAt(x,z)?0:-Infinity,block=null;
  for(const b of this.nearby(x,z,r)){
   if(FLUID_TILES.indexOf(b.tile)>=0)continue;
   const s=SHAPES[b.shape]||SHAPES.cube;let h=-Infinity;
   if(s.profile==='ramp'||s.profile==='stairs'){if(x+r>b.x&&x-r<b.x+1&&z+r>b.z&&z-r<b.z+1)h=surfaceTop(b,x,z);}
   else for(const bx of blockBoxes(b))if(overlaps(x,z,r,bx)&&bx.y1>h&&bx.y1<=feet+.12)h=bx.y1;
   if(h<=feet+.12&&h>top){top=h;block=b;}
  }
  const tile=block?block.tile:(this.tileAt(x,z)||this.map.tileset);
  return {top,block,tile};
 }
 floor(x,z,feet=0,r=.28){return this.support(x,z,feet,r).top;}
 blocked(x,z,feet,height=1.1,r=.28,step=0){
  for(const b of this.nearby(x,z,r)){
   if(FLUID_TILES.indexOf(b.tile)>=0)continue;
   const s=SHAPES[b.shape]||SHAPES.cube;
   if(s.profile==='ramp'||s.profile==='stairs'){if(x+r>b.x&&x-r<b.x+1&&z+r>b.z&&z-r<b.z+1){const top=surfaceTop(b,x,z);if(feet+Math.max(step,PHYSICS.stepUp)<top-.03&&feet+height>b.y+.04)return true;}continue;}
   for(const bx of blockBoxes(b)){if(bx.oneWay)continue;if(overlaps(x,z,r,bx)&&feet+step<bx.y1-.03&&feet+height>bx.y0+.04)return true;}
  }
  return false;
 }
 ceiling(x,z,previousHead,nextHead,r=.28){let bottom=Infinity;for(const b of this.nearby(x,z,r)){if(FLUID_TILES.indexOf(b.tile)>=0)continue;const s=SHAPES[b.shape]||SHAPES.cube;if(s.profile==='ramp'||s.profile==='stairs'){if(b.y>=previousHead-.001&&b.y<=nextHead&&x+r>b.x&&x-r<b.x+1&&z+r>b.z&&z-r<b.z+1)bottom=Math.min(bottom,b.y);continue;}for(const bx of blockBoxes(b))if(!bx.oneWay&&overlaps(x,z,r,bx)&&bx.y0>=previousHead-.001&&bx.y0<=nextHead)bottom=Math.min(bottom,bx.y0);}return bottom;}
 // Fluid block containing point (feet height y), or null.
 fluidAt(x,y,z){const col=this.columns.get(`${Math.floor(x)},${Math.floor(z)}`);if(!col)return null;for(const b of col)if(FLUID_TILES.indexOf(b.tile)>=0&&y>=b.y-.05&&y<b.y+(SHAPES[b.shape]||SHAPES.cube).height)return b;return null;}
}
export function tileCanvas(tile){const spec=TILESETS[tile]||TILESETS.grass,c=document.createElement('canvas');c.width=c.height=32;const ctx=c.getContext('2d');ctx.fillStyle=spec.color;ctx.fillRect(0,0,32,32);ctx.strokeStyle=spec.dark;ctx.lineWidth=1;
 if(tile==='brick'||tile==='stone'||tile==='breakable'){for(let y=0;y<32;y+=8){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(32,y);ctx.stroke();for(let x=(y%16?0:8);x<32;x+=16){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+8);ctx.stroke();}}if(tile==='breakable'){ctx.strokeStyle=spec.light;ctx.beginPath();ctx.moveTo(6,4);ctx.lineTo(14,14);ctx.lineTo(10,22);ctx.lineTo(20,28);ctx.stroke();}}
 else if(tile==='wood'){for(let y=0;y<32;y+=8){ctx.fillStyle=spec.dark;ctx.fillRect(0,y,32,1);ctx.fillStyle=spec.light;ctx.fillRect((y*7)%25,y+3,10,1);}}
 else if(tile==='metal'){ctx.strokeStyle=spec.light;ctx.globalAlpha=.35;ctx.strokeRect(.5,.5,31,31);ctx.fillStyle=spec.light;ctx.fillRect(3,3,2,2);ctx.fillRect(27,27,2,2);ctx.globalAlpha=1;}
 else if(tile==='conveyor'){ctx.fillStyle=spec.light;for(let y=4;y<32;y+=10){ctx.beginPath();ctx.moveTo(16,y);ctx.lineTo(24,y+6);ctx.lineTo(8,y+6);ctx.closePath();ctx.fill();}}
 else if(tile==='bounce'){ctx.strokeStyle=spec.light;ctx.lineWidth=2;for(let y=6;y<32;y+=10){ctx.beginPath();ctx.moveTo(2,y);ctx.lineTo(8,y-4);ctx.lineTo(16,y);ctx.lineTo(24,y-4);ctx.lineTo(30,y);ctx.stroke();}}
 else if(tile==='water'||tile==='lava'){ctx.strokeStyle=spec.light;ctx.globalAlpha=.6;for(let y=5;y<32;y+=9){ctx.beginPath();ctx.moveTo(0,y);ctx.quadraticCurveTo(8,y-3,16,y);ctx.quadraticCurveTo(24,y+3,32,y);ctx.stroke();}ctx.globalAlpha=1;}
 else{for(let i=0;i<24;i++){ctx.fillStyle=i%3===0?spec.dark:spec.light;ctx.globalAlpha=.4;ctx.fillRect((i*13)%32,(i*23)%32,1+i%3,1);}ctx.globalAlpha=1;if(tile==='ice'){ctx.strokeStyle=spec.light;ctx.beginPath();ctx.moveTo(2,25);ctx.lineTo(25,2);ctx.stroke();}}
 return c;
}
