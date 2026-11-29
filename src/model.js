import {defaultMap,normalizeMap,bounds} from './terrain.js';
import {KINDS as KIND_IDS,BEHAVIOR_PARAMS,STARTER_IDS,SCENE_THEMES,WEATHER,TRANSITIONS,BILLBOARDS,LIMITS,KEY_COLORS,MODEL_FORMATS,SCORE_MODES,LANGS,VAR_NAME_RE,SONG_INSTRUMENTS,SONG_SCALES,PHYSICS,FORGE_LIMITS,CLAY_STARTERS,CLAY_TOOLS,CLAY_STAMPS,FLIP_PROJECTIONS,FLIP_EXPRESSIONS,RIG_PRESETS,CLIP_SLOTS,VISUAL_STYLES,VOICE_STYLES,VFX_PRESETS,VFX_SHAPES,VFX_TRIGGERS,VFX_BLENDS,DIALOGUE_MODES,DIALOGUE_ACTIONS,SPELL_ELEMENTS,SKYBOX_PRESETS,CONTROL_LAYOUTS,CONTROL_SLOTS,getRegisteredStarters} from './contracts.js';
import {validateRules,GROUP_RE} from './logic.js';
export const clone = v => JSON.parse(JSON.stringify(v));
export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const KINDS = KIND_IDS;
export const MAX_MODEL_BYTES = LIMITS.modelBytes;
export const MAX_MEDIA_BYTES = LIMITS.mediaBytes;
export const MAX_TOTAL_ASSET_BYTES = LIMITS.totalAssetBytes;
export function dataUrlBytes(src){
 if(typeof src!=='string')return 0;
 const comma=src.indexOf(',');if(comma<0)return src.length;
 const b64=src.slice(comma+1);
 const pad=b64.endsWith('==')?2:b64.endsWith('=')?1:0;
 return Math.max(0,Math.floor(b64.length*3/4)-pad);
}
export function imageHeaderDims(src){
 if(typeof src!=='string')return null;
 const comma=src.indexOf(',');if(comma<0)return null;
 const head=src.slice(0,comma).toLowerCase();
 if(head.indexOf('base64')<0)return null;
 const b64=src.slice(comma+1,comma+65).replace(/\s+/g,'');
 const usable=b64.slice(0,Math.floor(b64.length/4)*4);
 if(usable.length<12)return null;
 let bin='';
 try{
  if(typeof atob==='function')bin=atob(usable);
  else if(typeof Buffer!=='undefined')bin=Buffer.from(usable,'base64').toString('binary');
 }catch(e){return null;}
 if(bin.length<10)return null;
 const c=(i)=>bin.charCodeAt(i)&0xff;
 // PNG IHDR
 if(bin.length>=24&&c(0)===0x89&&c(1)===0x50&&c(2)===0x4e&&c(3)===0x47&&bin.slice(12,16)==='IHDR'){
  const w=((c(16)<<24)|(c(17)<<16)|(c(18)<<8)|c(19))>>>0;
  const h=((c(20)<<24)|(c(21)<<16)|(c(22)<<8)|c(23))>>>0;
  return {w,h};
 }
 // GIF87a / GIF89a
 if(bin.slice(0,4)==='GIF8'&&(bin[4]==='7'||bin[4]==='9')&&bin[5]==='a'){
  return {w:c(6)|(c(7)<<8),h:c(8)|(c(9)<<8)};
 }
 // WebP (RIFF....WEBP)
 if(bin.length>=30&&bin.slice(0,4)==='RIFF'&&bin.slice(8,12)==='WEBP'){
  const tag=bin.slice(12,16);
  if(tag==='VP8X')return {w:1+(c(24)|(c(25)<<8)|(c(26)<<16)),h:1+(c(27)|(c(28)<<8)|(c(29)<<16))};
  if(tag==='VP8L'&&c(20)===0x2f){
   const val=(c(21)|(c(22)<<8)|(c(23)<<16)|(c(24)<<24))>>>0;
   return {w:(val&0x3fff)+1,h:((val>>>14)&0x3fff)+1};
  }
  if(tag==='VP8 '&&c(23)===0x9d&&c(24)===0x01&&c(25)===0x2a){
   return {w:(c(26)|(c(27)<<8))&0x3fff,h:(c(28)|(c(29)<<8))&0x3fff};
  }
 }
 return null;
}
// Behavior catalogue: v1 fields (name, icon, hint, speed/power defaults) + v2 bilingual title/desc, category and params table.
// Categories (<= 5 for the chip picker): move, combat, items, world, fx.
const B=(name,icon,hint,category,zhName,zhHint)=>({name,icon,hint,category,title:{en:name,'zh-CN':zhName},desc:{en:hint,'zh-CN':zhHint}});
const CATALOG={
 control:B('You control it','gamepad','Arrow keys or WASD','move','由你操控','方向键或 WASD'),
 jump:B('Jump','jump','Press Space','move','跳跃','按空格键'),
 collect:B('Collect me','diamond','Touch to earn a point','items','收集我','碰到就得分'),
 follow:B('Follow','follow','Follow the player','move','跟随','跟着玩家走'),
 patrol:B('Follow a path','route','Visit each path point','move','巡逻路线','依次走过路径点'),
 wander:B('Wander','shuffle','Explore on your own','move','闲逛','自己四处走走'),
 spin:B('Spin','rotate','Round and round','fx','旋转','转呀转'),
 bounce:B('Float','waves','A little up and down','fx','漂浮','轻轻上下浮动'),
 solid:B('Solid','box','Players cannot walk through','world','实体','玩家无法穿过'),
 hazard:B('Watch out!','bolt','Bumps cost one heart','combat','小心！','碰到会掉一颗心'),
 shoot:B('Shoot stars','sparkles','Space or tap to shoot','combat','发射星星','空格或点击发射'),
 drive:B('Drive','flag','↑ go · ← → steer','move','驾驶','↑ 前进 · ← → 转向'),
 goal:B('Next scene','door','Touch to open the next scene','world','下一场景','碰到进入下一场景'),
 talk:B('Tell a story','message','Get close and press E','world','讲故事','靠近后按 E'),
 particles:B('Sparkle','sparkles','A little everyday magic','fx','闪光','一点小魔法'),
 doubleJump:B('Double jump','jump','Jump again in the air','move','二段跳','空中再跳一次'),
 wallJump:B('Wall jump','jump','Kick off walls','move','蹬墙跳','贴墙时再跳'),
 dash:B('Dash','bolt','Quick burst forward','move','冲刺','向前快速冲刺'),
 melee:B('Sword swing','sword','Attack enemies up close','combat','挥剑','近身攻击敌人'),
 parry:B('Parry','shield','Bounce shots back','combat','格挡','把子弹弹回去'),
 health:B('Health','heart','Takes several hits','combat','生命值','能承受多次攻击'),
 projectile:B('Fire at player','sparkles','Shoots when you are near','combat','射击玩家','你靠近时会开火'),
 chase:B('Chase','follow','Hunts you when close','combat','追击','靠近时追着你'),
 flee:B('Run away','shuffle','Scurries off when close','move','逃跑','靠近时会跑开'),
 boss:B('Boss','crown','Big fight in phases','combat','首领','分阶段的大战'),
 merge:B('Merge','merge','Two alike become one bigger','items','合成','两个相同的变成更大的'),
 item:B('Item','gift','Pick up and keep','items','道具','捡起来收好'),
 key:B('Key','key','Opens a door of its color','items','钥匙','打开同色的门'),
 door:B('Locked door','door','Needs a matching key','world','上锁的门','需要同色钥匙'),
 chest:B('Chest','chest','Open for a reward','items','宝箱','打开有奖励'),
 spring:B('Spring','jump','Launches you upward','world','弹簧','把你弹上天'),
 push:B('Pushable','box','Shove it around','world','可推动','可以推着走'),
 breakable:B('Breakable','crack','Smash it to pieces','world','可破坏','可以打碎'),
 checkpoint:B('Checkpoint','flag','Respawn here','world','存档点','从这里重生'),
 switch:B('Switch','lever','Toggles a group','world','开关','切换一组物体'),
 mover:B('Moving','route','Slides back and forth','world','移动平台','来回移动'),
 teleport:B('Teleport','portal','Jump to its partner','world','传送','传送到另一处'),
 heal:B('Heal','heart','Gives back a heart','items','回血','恢复一颗心'),
 fly:B('Fly','wing','Ignores gravity','move','飞行','不受重力影响'),
 stomp:B('Stompable','jump','Jump on it to defeat it','combat','可踩踏','跳到头上击败它'),
 carry:B('Ride on top','box','Carries whoever stands on it','world','可站立','站上去会带着走'),
 spawner:B('Spawner','plus','Makes new things','world','生成器','不断生成新东西'),
 spell:B('Cast spell','sparkles','Cast elemental magic','combat','施放法术','施放元素魔法'),
 aiDrive:B('Rival racer','flag','CPU opponent follows track','move','智能车手','电脑对手沿赛道竞速')
};
const STRING_DEFAULTS={key:{color:'gold'},door:{color:'gold'},item:{name:'gem'},chest:{gives:'score:3'},switch:{group:'gate'},teleport:{group:'portal'},mover:{axis:'x'},spawner:{kind:'fruit'},spell:{element:'fire'}};
export const BEHAVIORS={};
for(const id of Object.keys(BEHAVIOR_PARAMS)){
 const entry=Object.assign({},CATALOG[id]||B(id,'sparkles','','fx',id,''),{params:BEHAVIOR_PARAMS[id]});
 const ps=BEHAVIOR_PARAMS[id];for(const k of Object.keys(ps))if(ps[k][0])entry[k]=ps[k][0];
 if(STRING_DEFAULTS[id]){for(const k of Object.keys(STRING_DEFAULTS[id]))if(k!=='name')entry[k]=STRING_DEFAULTS[id][k];}
 BEHAVIORS[id]=entry;
}
const A=(kind,name,category,color,zh)=>({kind,name,category,color,title:{en:name,'zh-CN':zh}});
export const ASSETS=[
 A('explorer','Folk Explorer','Characters','#45b891','森系旅人'),A('hero','Orbit','Characters','#41d9f2','小轨'),A('slime','Jelly','Characters','#ab8cff','果冻'),A('npc','A friend','Characters','#ffca76','朋友'),
 A('tree','Pine tree','Nature','#45b891','松树'),A('flower','Moonflower','Nature','#eca3dc','月光花'),A('rock','Rock','Nature','#8b9eac','石头'),
 A('crystal','Crystal','Objects','#50e9e5','水晶'),A('portal','Portal','Objects','#9b82ff','传送门'),A('crate','Crate','Objects','#dc9e5c','木箱'),
 A('car','Speedster','Characters','#ff8065','飞车'),A('ship','Starship','Characters','#83b7ff','星舰'),A('sparkles','Stardust','Effects','#6beaff','星尘'),A('button','Story button','UI','#48d8e8','故事按钮'),
 A('coin','Coin','Objects','#ffd24a','金币'),A('heart','Heart','Objects','#ff6b8a','爱心'),A('key','Key','Objects','#ffd24a','钥匙'),A('door','Door','Objects','#c08552','门'),
 A('chest','Chest','Objects','#c9853f','宝箱'),A('spring','Spring','Objects','#ff7ac8','弹簧'),A('spike','Spikes','Objects','#b8c4d0','尖刺'),A('lever','Lever','Objects','#8fd16a','拉杆'),
 A('checkpoint','Checkpoint','Objects','#5be3a0','存档点'),A('sign','Sign','UI','#d9b27c','路牌'),A('torch','Torch','Effects','#ffa040','火把'),A('bush','Bush','Nature','#4fa86a','灌木'),
 A('bat','Bat','Characters','#7a5cff','蝙蝠'),A('ghost','Ghost','Characters','#e6ecff','幽灵'),A('turret','Turret','Characters','#8c9bb0','炮台'),A('boss','Big boss','Characters','#ff5d5d','大首领'),
 A('fruit','Fruit','Nature','#ff7b5c','水果'),A('house','House','Objects','#f2b36b','小屋'),A('platform','Moving platform','Objects','#7fb8d8','移动平台'),A('ball','Ball','Objects','#ff9f43','球'),
 A('star','Star','Effects','#fff07a','星星'),A('puppy','Puppy','Characters','#f0c08a','小狗'),A('knight','Knight','Characters','#9fb4c8','骑士'),A('barrel','Barrel','Objects','#a86f3c','木桶'),
 A('sword','Sword','Objects','#d7e4f0','宝剑'),A('shield','Shield','Objects','#6fa8ff','盾牌')
];
const KIND_DEFAULTS={explorer:['control','jump'],hero:['control','jump'],tree:['solid'],rock:['solid'],crate:['solid'],crystal:['collect','spin','bounce'],slime:['wander','hazard'],portal:['goal','particles'],car:['drive'],ship:['control','shoot'],npc:['talk'],sparkles:['particles'],button:['talk'],
 coin:['collect','spin'],heart:['heal','bounce'],key:['key','spin','bounce'],door:['door'],chest:['chest','solid'],spring:['spring'],spike:['hazard'],lever:['switch'],checkpoint:['checkpoint'],sign:['talk'],torch:['particles'],house:['solid'],
 bat:['chase','hazard','fly','health'],ghost:['wander','hazard','fly'],turret:['projectile','solid','health'],boss:['boss','health','chase','hazard','projectile'],fruit:['merge','push'],platform:['mover','carry'],ball:['push'],star:['collect','spin','particles'],
 puppy:['follow'],knight:['chase','hazard','health'],barrel:['solid','breakable'],sword:['item','spin','bounce'],shield:['item','spin','bounce']};
const KIND_PARAMS={sword:{item:{name:'sword'}},shield:{item:{name:'shield'}},boss:{health:{hp:20}},bat:{health:{hp:1}},knight:{health:{hp:3}},turret:{health:{hp:3}}};
export function makeBehavior(type,extra){
 const def=BEHAVIORS[type],out={type,enabled:true};if(!def)return out;
 for(const k of Object.keys(def.params))if(def.params[k][0])out[k]=def.params[k][0];
 if(STRING_DEFAULTS[type])Object.assign(out,STRING_DEFAULTS[type]);
 return Object.assign(out,extra||{});
}
export function object(kind,x=0,z=0,extra={}) {
 const asset=ASSETS.find(a=>a.kind===kind)||(kind==='model'?{name:'3D model',color:'#69dfef'}:kind==='voxel'?{name:'Voxel toy',color:'#69dfef'}:kind==='creature'?{name:'Creature',color:'#ff9ec4'}:{name:'My image',color:'#69dfef'});
 const params=KIND_PARAMS[kind]||{};
 return Object.assign({id:(extra&&extra.id)?extra.id:uid(),kind,name:asset.name,x,z,y:0,scale:1,rotation:0,color:asset.color,visible:true,billboard:'upright',behaviors:(KIND_DEFAULTS[kind]||[]).map(type=>makeBehavior(type,params[type]))},extra);
}
export function scene(name='A new world', theme='forest',objects=[]) { return {id:uid(),name,theme,map:defaultMap(theme),objects,transition:'fade',story:{title:name,text:'Your story starts here. What happens next?',choices:[{text:'Keep exploring',target:'close'}]}}; }
export const TEMPLATES=[
 {id:'quest',name:'Crystal Quest',tag:'Explore & collect',icon:'diamond',color:'#51dbb7',mode:'3d',title:{en:'Crystal Quest','zh-CN':'晶石奇旅'},subtitle:{en:'Explore & collect','zh-CN':'探索与收集'}},
 {id:'shooter',name:'Star Patrol',tag:'Space shooter',icon:'rocket',color:'#a89bff',mode:'2d',title:{en:'Star Patrol','zh-CN':'星际巡航'},subtitle:{en:'Space shooter','zh-CN':'太空射击'}},
 {id:'racing',name:'Neon Rally',tag:'Race to the finish',icon:'flag',color:'#ffaf77',mode:'3d',title:{en:'Neon Rally','zh-CN':'霓虹拉力'},subtitle:{en:'Race to the finish','zh-CN':'冲向终点'}},
 {id:'story',name:'The Moon Door',tag:'Choose your adventure',icon:'book',color:'#e69fdc',mode:'2d',title:{en:'The Moon Door','zh-CN':'月之门'},subtitle:{en:'Choose your adventure','zh-CN':'选择你的冒险'}},
 {id:'platformer',name:'Sky Steps',tag:'Jump & run',icon:'jump',color:'#8dd5a4',mode:'2d',title:{en:'Sky Steps','zh-CN':'云端阶梯'},subtitle:{en:'Jump & run','zh-CN':'跳跃奔跑'}},
 {id:'blank',name:'Your next big idea',tag:'An empty playground',icon:'plus',color:'#59d8f0',mode:'3d',title:{en:'Your next big idea','zh-CN':'下一个好点子'},subtitle:{en:'An empty playground','zh-CN':'空白游乐场'}}
];
// Starter templates come from studios' starters.js when registered (registerStarters in contracts.js); this is the built-in fallback.
export function getTemplates(){const reg=getRegisteredStarters();return reg&&Array.isArray(reg.TEMPLATES)&&reg.TEMPLATES.length?reg.TEMPLATES:TEMPLATES;}
export function makeProject(type='quest',lang='en'){const reg=getRegisteredStarters();if(reg&&typeof reg.makeProject==='function'){const p=reg.makeProject(type,lang);if(p)return p;}return makeV1Project(type);}
// Built-in v1 starters (never delegates; safe for starters.js to call as a base).
export function makeV1Project(type='quest') {
 const t=TEMPLATES.find(t=>t.id===type)||TEMPLATES[0];
 const p={format:'soulcode',version:2,id:uid(),name:t.name,genre:t.id,mode:t.mode,scenes:[],assets:[],world:{backdropAssetId:''},rules:{lives:3,timeLimit:0,targetScore:t.id==='blank'?0:5},camera:cameraDefaults(t.mode==='2d'?'flat':'iso'),sound:true,music:null,updated:Date.now()};
 type=t.id;
 if(type==='quest'){
 const objs=[object('hero',-2.8,2.2),object('portal',5,-3.7),object('npc',-5,-3.7),object('slime',4,2.5,{behaviors:[{type:'patrol',enabled:true,speed:1.4},{type:'hazard',enabled:true}],path:[{x:3,z:1.5},{x:5,z:1.5},{x:5,z:3.5},{x:3,z:3.5}]})];
 [[-6,-1,1.15],[-6.5,3.6,.9],[-3.3,-4.2,1],[-1.4,-4.8,.85],[6,-.5,1.1],[6.6,3.4,.8],[2.3,-4.8,.7]].forEach(([x,z,scale])=>objs.push(object('tree',x,z,{scale})));
 [[-1,1.3],[.5,-.5],[2,-2],[3.6,-3.5],[-3.8,-1.6]].forEach(([x,z])=>objs.push(object('crystal',x,z)));
 [[-4.5,3.7,.9],[4.8,-1.7,.65],[-.4,-3.8,.6]].forEach(([x,z,scale])=>objs.push(object('rock',x,z,{scale})));
 [[-4,2.8],[1,3.8],[4.4,-4.5],[-2,-3.3]].forEach(([x,z])=>objs.push(object('flower',x,z,{scale:.7})));
 p.scenes=[scene('The little forest','forest',objs),scene('Beyond the portal','night',[object('hero',-4,0),object('npc',0,-2),object('crystal',-1,1),object('crystal',2,-1),object('crystal',4,2),object('portal',5,-3),object('tree',-5,-4),object('tree',5,4)])];
 p.scenes[0].story={title:'Hello, explorer!',text:'These crystals power the moon door. Find five, then step into the glowing portal.',choices:[{text:'Let’s explore!',target:'close'}]};
 p.scenes[1].story={title:'Beyond the portal',text:'Three more crystals glow in the dark. Gather them to open the last portal.',choices:[{text:'Onward!',target:'close'}]};
 }else if(type==='shooter'){
 p.rules.targetScore=6;
 p.scenes=[scene('The star field','space',[object('ship',0,4.2),...[-5,-3,-1,1,3,5].map((x,i)=>object('slime',x,-3+(i%2),{name:'Space jelly',color:'#bd97ff',behaviors:[{type:'patrol',enabled:true,speed:1.4},{type:'hazard',enabled:true}],path:[{x:x-1,z:-3},{x:x+1,z:-3},{x:x+1,z:0}]}))])];
 }else if(type==='racing'){
 p.rules.targetScore=4;p.rules.timeLimit=90;
 p.scenes=[scene('Cyan circuit','race',[object('car',-5,3,{rotation:Math.PI/2}),...[[0,3],[5,0],[0,-3],[-5,0]].map(([x,z],i)=>object('crystal',x,z,{name:`Checkpoint ${i+1}`,scale:1.2})),...[-2,0,2].map(x=>object('tree',x,0,{scale:.8})),object('rock',-1,1,{scale:.8})])];
 }else if(type==='story'){
 p.rules.targetScore=0;
 const a=scene('A mysterious door','night',[object('hero',-3,2),object('npc',-1,-1),object('portal',4,-2),object('tree',-5,-3),object('tree',5,3)]);
 const b=scene('The moon garden','forest',[object('hero',-4,2),object('npc',0,0),object('flower',-2,-2),object('flower',2,2),object('crystal',4,-3)]);
 const c=scene('A sea of stars','space',[object('hero',-3,0),object('npc',1,-1),object('sparkles',3,2)]);
 a.story={title:'The Moon Door',text:'A tiny voice whispers: “One door leads to the moon garden. The other leads to the stars.” Which will you choose?',choices:[{text:'🌙 The moon garden',target:b.id},{text:'✦ Follow the stars',target:c.id}]};
 b.story={title:'A garden in the sky',text:'The moonflowers begin to glow. A small friend gives you a crystal. You have found a place to call home.',choices:[{text:'Play again',target:a.id},{text:'Explore the garden',target:'close'}]};
 c.story={title:'A sea of stars',text:'You leap from star to star, leaving a trail of light. The universe is bigger than you imagined. Your adventure has just begun.',choices:[{text:'Try the other door',target:a.id},{text:'Keep exploring',target:'close'}]};p.scenes=[a,b,c];
 }else if(type==='platformer'){
 p.camera=cameraDefaults('side');p.rules.targetScore=4;const s=scene('A hop into the sky','forest',[object('hero',-17,.5,{y:1,behaviors:[{type:'control',speed:4.2,enabled:true},{type:'jump',power:8,enabled:true}]}),...[-12,-4,5,13].map((x,i)=>object('crystal',x,.5,{y:i%2?3:2})),object('portal',17,.5,{y:1})]);s.map=Object.assign(defaultMap('forest'),{width:40,depth:8,base:false,decorated:false});for(let x=-20;x<20;x++){if((x>-10&&x< -7)||(x>2&&x<5))continue;s.map.blocks.push({x,y:0,z:0,shape:'cube',tile:'grass'});}for(const x of [-5,-4,-3,12,13,14])s.map.blocks.push({x,y:2,z:0,shape:'slab',tile:'brick'});p.scenes=[s];
 }else p.scenes=[scene('My first world','forest',[object('hero',0,0)])];
 if(type==='shooter')p.scenes[0].story={title:'Welcome to Star Patrol',text:'Fly through the star field and clear the six space jellies.',choices:[{text:'Ready for takeoff',target:'close'}]};
 if(type==='racing')p.scenes[0].story={title:'Welcome to Neon Rally',text:'Collect four checkpoints before the timer ends.',choices:[{text:'Let’s race',target:'close'}]};
 return p;
}
export const CAMERA_PRESETS={flat:{name:'2D · top down',mode:'2d',title:{en:'2D · top down','zh-CN':'2D · 俯视'}},side:{name:'2D · platformer',mode:'2d',title:{en:'2D · platformer','zh-CN':'2D · 横版'}},iso:{name:'Isometric',mode:'3d',title:{en:'Isometric','zh-CN':'等距视角'}},third:{name:'Third person',mode:'3d',title:{en:'Third person','zh-CN':'第三人称'}},first:{name:'First person',mode:'3d',title:{en:'First person','zh-CN':'第一人称'}},second:{name:'Second person',mode:'3d',title:{en:'Second person','zh-CN':'第二人称'}}};
export function cameraDefaults(preset='iso'){
 if(preset==='third')return {preset:'third',height:3.4,distance:6.8,angle:22,yaw:0,follow:true};
 if(preset==='second')return {preset:'second',height:2.2,distance:5.5,angle:12,yaw:0,follow:true,secondMode:'observer',observerId:'',controlFrame:'camera'};
 return {preset,height:preset==='first'?1.35:5,distance:8,angle:preset==='first'?0:35,yaw:0,follow:preset!=='flat'};
}
const num=(v,def,a,b)=>v!==null&&v!==''&&Number.isFinite(Number(v))?clamp(Number(v),a,b):def;
const has_=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const cleanGroup=v=>typeof v==='string'&&GROUP_RE.test(v)?v:'';
const SAFE_HEX_RE=/^#[0-9a-f]{6}$/i;
const BAD_PROP_KEYS=new Set(['__proto__','constructor','prototype','toString','valueOf']);
export function normalizeCamera(c,mode='3d'){
 c=c||{};
 const preset=has_(CAMERA_PRESETS,c.preset)?c.preset:mode==='2d'?'flat':'iso';
 const def=cameraDefaults(preset);
 const out={preset,height:num(c.height,def.height,.5,15),distance:num(c.distance,def.distance,2,24),angle:num(c.angle,def.angle,-60,80),yaw:num(c.yaw,def.yaw,-180,180),follow:c.follow===undefined?def.follow:c.follow!==false};
 if(preset==='second'){
  out.secondMode=c.secondMode==='vantage'?'vantage':'observer';
  out.observerId=typeof c.observerId==='string'&&!BAD_PROP_KEYS.has(c.observerId)?c.observerId.slice(0,40):'';
  out.controlFrame=c.controlFrame==='player'?'player':'camera';
 }
 if(c&&typeof c.handAssetId==='string'&&/^[a-z0-9_-]{1,60}$/i.test(c.handAssetId))out.handAssetId=c.handAssetId;
 return out;
}
const B64_RE=/^[A-Za-z0-9+/=_-]*$/;
const B64_ALPHA='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
let B64_DEC=null;
function b64Lookup(){
 if(B64_DEC)return B64_DEC;
 B64_DEC=new Int16Array(128).fill(-1);
 for(let i=0;i<64;i++)B64_DEC[B64_ALPHA.charCodeAt(i)]=i;
 B64_DEC[45]=62;B64_DEC[95]=63; // '-' and '_' for base64url
 return B64_DEC;
}
function decodeBase64Bytes(b64,maxBytes){
 const tbl=b64Lookup();
 const cap=maxBytes>0?maxBytes:0x7fffffff;
 const out=[];let acc=0,bits=0;
 for(let i=0;i<b64.length&&out.length<cap;i++){
  const ch=b64.charCodeAt(i);
  if(ch===61||ch<=32)continue; // '=' or whitespace
  const v=ch<128?tbl[ch]:-1;if(v<0)return null;
  acc=(acc<<6)|v;bits+=6;
  if(bits>=8){bits-=8;out.push((acc>>bits)&255);}
 }
 return new Uint8Array(out);
}
function utf8ByteLength(str){
 str=String(str);let bytes=0;
 for(let i=0;i<str.length;i++){
  const c=str.charCodeAt(i);
  if(c<0x80)bytes+=1;
  else if(c<0x800)bytes+=2;
  else if(c>=0xd800&&c<0xdc00&&i+1<str.length){bytes+=4;i++;}
  else bytes+=3;
 }
 return bytes;
}
function utf8ToString(u8){
 if(typeof TextDecoder!=='undefined')return new TextDecoder('utf-8').decode(u8);
 let s='';for(let i=0;i<u8.length;i++)s+=String.fromCharCode(u8[i]);return s;
}
function parseImageHeader(mimePng,b64){
 const b=decodeBase64Bytes(b64,48);
 if(!b||b.length<24)return null;
 if(mimePng){
  if(b[0]!==0x89||b[1]!==0x50||b[2]!==0x4e||b[3]!==0x47||b[4]!==0x0d||b[5]!==0x0a||b[6]!==0x1a||b[7]!==0x0a)return null;
  if(b[12]!==0x49||b[13]!==0x48||b[14]!==0x44||b[15]!==0x52)return null;
  const w=((b[16]<<24)|(b[17]<<16)|(b[18]<<8)|b[19])>>>0;
  const h=((b[20]<<24)|(b[21]<<16)|(b[22]<<8)|b[23])>>>0;
  return w>0&&h>0?{w,h}:null;
 }
 // WebP: RIFF....WEBP + VP8X / VP8L / VP8
 if(b[0]!==0x52||b[1]!==0x49||b[2]!==0x46||b[3]!==0x46||b[8]!==0x57||b[9]!==0x45||b[10]!==0x42||b[11]!==0x50)return null;
 const tag=String.fromCharCode(b[12],b[13],b[14],b[15]);
 if(tag==='VP8X'){
  if(b.length<30)return null;
  const w=1+(b[24]|(b[25]<<8)|(b[26]<<16));
  const h=1+(b[27]|(b[28]<<8)|(b[29]<<16));
  return w>0&&h>0?{w,h}:null;
 }
 if(tag==='VP8L'){
  if(b.length<25||b[20]!==0x2f)return null;
  const bits=(b[21]|(b[22]<<8)|(b[23]<<16)|(b[24]<<24))>>>0;
  const w=(bits&0x3fff)+1,h=((bits>>>14)&0x3fff)+1;
  return w>0&&h>0?{w,h}:null;
 }
 if(tag==='VP8 '){
  if(b.length<30||b[23]!==0x9d||b[24]!==0x01||b[25]!==0x2a)return null;
  const w=(b[26]|(b[27]<<8))&0x3fff,h=(b[28]|(b[29]<<8))&0x3fff;
  return w>0&&h>0?{w,h}:null;
 }
 return null;
}
const SAFE_GLTF_DATA_URI=/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp|gif))?(;base64)?,[A-Za-z0-9+/=\s%_-]*$/i;
function inspectGltfJsonUris(jsonText){
 let doc;
 try{doc=JSON.parse(jsonText);}catch(e){return false;}
 if(!doc||typeof doc!=='object')return false;
 const lists=[doc.buffers,doc.images];
 for(let li=0;li<lists.length;li++){
  const arr=lists[li];if(!Array.isArray(arr))continue;
  for(let i=0;i<arr.length;i++){
   const item=arr[i];if(!item||typeof item!=='object'||item.uri===undefined)continue;
   if(typeof item.uri!=='string'||!SAFE_GLTF_DATA_URI.test(item.uri.trim()))return false;
  }
 }
 return true;
}
function validateModelPayload(src,format){
 const comma=src.indexOf(',');if(comma<0)return false;
 const b64=src.slice(comma+1);
 const head=decodeBase64Bytes(b64,24);
 if(!head||!head.length)return false;
 const isGlbMagic=head.length>=12&&head[0]===0x67&&head[1]===0x6c&&head[2]===0x54&&head[3]===0x46;
 if(isGlbMagic){
  if(head.length<20)return true; // minimal header-only GLB has no JSON chunk
  const totalLen=((head[8])|(head[9]<<8)|(head[10]<<16)|(head[11]<<24))>>>0;
  const chunkLen=((head[12])|(head[13]<<8)|(head[14]<<16)|(head[15]<<24))>>>0;
  const chunkType=((head[16])|(head[17]<<8)|(head[18]<<16)|(head[19]<<24))>>>0;
  if(chunkType===0x4e4f534a){ // 'JSON'
   if(chunkLen===0||20+chunkLen>totalLen||chunkLen>MAX_MODEL_BYTES)return false;
   const fullHead=decodeBase64Bytes(b64,20+chunkLen);
   if(!fullHead||fullHead.length<20+chunkLen)return false;
   return inspectGltfJsonUris(utf8ToString(fullHead.subarray(20,20+chunkLen)));
  }
  return true;
 }
 const isGltfMime=/^data:model\/gltf\+json;base64,/i.test(src)||format==='gltf';
 if(isGltfMime){
  const bytes=decodeBase64Bytes(b64,MAX_MODEL_BYTES);
  if(!bytes)return false;
  return inspectGltfJsonUris(utf8ToString(bytes));
 }
 return true;
}
function validateBehavior(b){
 const def=BEHAVIOR_PARAMS[b.type],out={type:b.type,enabled:b.enabled!==false};
 for(const k of Object.keys(def))if(b[k]!==undefined)out[k]=num(b[k],def[k][0],def[k][1],def[k][2]);
 if(b.type==='key'||b.type==='door'){if(b.color!==undefined)out.color=KEY_COLORS.indexOf(b.color)>=0?b.color:'gold';}
 if(b.type==='item'&&b.name!==undefined)out.name=String(b.name).replace(/[^\w\u4e00-\u9fff -]/g,'').slice(0,24)||'gem';
 if(b.type==='chest'&&b.gives!==undefined)out.gives=typeof b.gives==='string'&&/^(score:\d{1,3}|key:(gold|red|blue|green)|item:[\w-]{1,24})$/.test(b.gives)?b.gives:'score:3';
 if((b.type==='switch'||b.type==='teleport')&&b.group!==undefined)out.group=cleanGroup(b.group)||(b.type==='switch'?'gate':'portal');
 if(b.type==='mover'&&b.axis!==undefined)out.axis=['x','y','z'].indexOf(b.axis)>=0?b.axis:'x';
 if(b.type==='spawner'){if(b.kind!==undefined)out.kind=KINDS.indexOf(b.kind)>=0?b.kind:'fruit';if(b.onHit!==undefined)out.onHit=b.onHit===true;}
 if(b.type==='merge'&&b.nextKind!==undefined&&KINDS.indexOf(b.nextKind)>=0)out.nextKind=b.nextKind;
 if(b.type==='spell'&&b.element!==undefined)out.element=SPELL_ELEMENTS.indexOf(b.element)>=0?b.element:'fire';
 return out;
}
function validateVoxel(v){
 if(!v||typeof v!=='object')return null;
 const s=Math.round(num(v.s,10,1,LIMITS.voxelGridSize));
 const pal=(Array.isArray(v.pal)?v.pal:[]).filter(c=>/^#[0-9a-f]{6}$/i.test(c)).slice(0,LIMITS.voxelPaletteMax);
 const cells=typeof v.cells==='string'&&B64_RE.test(v.cells)&&v.cells.length<=Math.ceil(s*s*s/3)*4+4?v.cells:null;
 if(!cells||!pal.length)return null;
 const out={v:1,s,pal,cells};
 return utf8ByteLength(JSON.stringify(out))<=LIMITS.voxelBytes?out:null;
}
function validateSong(g){
 if(!g||typeof g!=='object')return null;
 const lane=a=>{const r=[];for(let i=0;i<16;i++)r.push(Math.round(num(Array.isArray(a)?a[i]:0,0,0,255)));return r;};
 return {v:1,bpm:Math.round(num(g.bpm,120,72,160)),inst:SONG_INSTRUMENTS.indexOf(g.inst)>=0?g.inst:SONG_INSTRUMENTS[0],scale:SONG_SCALES.indexOf(g.scale)>=0?g.scale:SONG_SCALES[0],notes:lane(g.notes),drums:lane(g.drums)};
}
function cleanVec3(v,lo,hi){
 if(!Array.isArray(v)||v.length<3)return [0,0,0];
 return [num(v[0],0,lo,hi),num(v[1],0,lo,hi),num(v[2],0,lo,hi)];
}
function validateClayStroke(s){
 if(!s||typeof s!=='object')return null;
 const rawR=s.radius!==undefined&&s.radius!==null?s.radius:s.size;
 const out={tool:CLAY_TOOLS.indexOf(s.tool)>=0?s.tool:'add',pos:Array.isArray(s.pos)?cleanVec3(s.pos,-4,4):[num(s.x,0,-4,4),num(s.y,0,-4,4),num(s.z,0,-4,4)],radius:num(rawR,.36,.06,1.2),strength:num(s.strength,.65,.05,1)};
 if(typeof s.color==='string'&&/^#[0-9a-f]{6}$/i.test(s.color))out.color=s.color.toLowerCase();
 if(s.mirrorX===true)out.mirrorX=true;
 if(out.tool==='stamp'&&CLAY_STAMPS.indexOf(s.stamp)>=0)out.stamp=s.stamp;
 if(Array.isArray(s.dir)&&s.dir.length>=3)out.dir=cleanVec3(s.dir,-1,1);
 return out;
}
function validateClayStrokes(list){
 const strokes=[];
 for(let i=0;i<list.length&&strokes.length<96;i++){const st=validateClayStroke(list[i]);if(st)strokes.push(st);}
 return strokes;
}
function validateClay(clay){
 if(!clay||typeof clay!=='object')return null;
 const gridSize=Math.round(num(clay.gridSize,FORGE_LIMITS.defaultClayGrid,FORGE_LIMITS.minClayGrid,FORGE_LIMITS.maxClayGrid));
 const palette=(Array.isArray(clay.palette)?clay.palette:[]).filter(c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)).slice(0,FORGE_LIMITS.maxClayPalette).map(c=>c.toLowerCase());
 if(typeof clay.data==='string'&&clay.data.length>0){
  if(!B64_RE.test(clay.data)||clay.data.length>FORGE_LIMITS.maxCreatureBytes)return null;
  const out={v:1,gridSize,palette,data:clay.data};
  if(clay.extent!==undefined)out.extent=num(clay.extent,1.6,.2,8);
  if(clay.sdfScale!==undefined)out.sdfScale=num(clay.sdfScale,.55,.1,8);
  if(typeof clay.preset==='string'&&CLAY_STARTERS.indexOf(clay.preset)>=0)out.preset=clay.preset;
  if(typeof clay.color==='string'&&/^#[0-9a-f]{6}$/i.test(clay.color))out.color=clay.color.toLowerCase();
  if(Array.isArray(clay.strokes))out.strokes=validateClayStrokes(clay.strokes);
  return out;
 }
 if(typeof clay.preset==='string'&&CLAY_STARTERS.indexOf(clay.preset)>=0){
  const out={preset:clay.preset,gridSize};
  if(typeof clay.color==='string'&&/^#[0-9a-f]{6}$/i.test(clay.color))out.color=clay.color.toLowerCase();
  if(palette.length)out.palette=palette;
  if(Array.isArray(clay.strokes))out.strokes=validateClayStrokes(clay.strokes);
  return out;
 }
 return null;
}
function validateFlipnote(f){
 if(!f||typeof f!=='object')return null;
 const frames=Math.round(num(f.frames,1,1,FORGE_LIMITS.maxFlipFrames));
 const fps=Math.round(num(f.fps,6,1,24));
 const size=Math.round(num(f.size,FORGE_LIMITS.defaultFlipSize,16,FORGE_LIMITS.maxFlipSize));
 const out={frames,fps,size,projection:FLIP_PROJECTIONS.indexOf(f.projection)>=0?f.projection:'face'};
 const rawSrc=typeof f.src==='string'&&f.src?f.src:(typeof f.strip==='string'&&f.strip?f.strip:'');
 if(rawSrc){
  const comma=rawSrc.indexOf(',');
  const mimeMatch=/^data:image\/(png|webp);base64,/i.exec(rawSrc);
  if(comma<0||!mimeMatch||/[^A-Za-z0-9+/=\s]/.test(rawSrc.slice(comma+1)))return false;
  const bytes=dataUrlBytes(rawSrc);
  if(bytes<=0||bytes>FORGE_LIMITS.maxFlipBytes)return false;
  const hdr=parseImageHeader(mimeMatch[1].toLowerCase()==='png',rawSrc.slice(comma+1));
  if(!hdr||hdr.h>FORGE_LIMITS.maxFlipSize||hdr.w>FORGE_LIMITS.maxFlipSize*FORGE_LIMITS.maxFlipFrames)return false;
  if(hdr.w%frames!==0||(hdr.w/frames)>FORGE_LIMITS.maxFlipSize)return false;
  const fw=hdr.w/frames;
  if(f.width!==undefined&&Math.round(Number(f.width))!==hdr.w)return false;
  if(f.height!==undefined&&Math.round(Number(f.height))!==hdr.h)return false;
  if(f.frameWidth!==undefined&&Math.round(Number(f.frameWidth))!==fw)return false;
  if(f.frameHeight!==undefined&&Math.round(Number(f.frameHeight))!==hdr.h)return false;
  if(f.size!==undefined&&(Math.round(Number(f.size))!==hdr.h||(f.frameWidth===undefined&&Math.round(Number(f.size))!==fw)))return false;
  out.src=rawSrc;out.size=hdr.h;out.width=hdr.w;out.height=hdr.h;out.frameWidth=fw;out.frameHeight=hdr.h;
 }else{
  if(f.width!==undefined)out.width=Math.round(num(f.width,size*frames,16,FORGE_LIMITS.maxFlipSize*FORGE_LIMITS.maxFlipFrames));
  if(f.height!==undefined)out.height=Math.round(num(f.height,size,16,FORGE_LIMITS.maxFlipSize));
  if(f.frameWidth!==undefined)out.frameWidth=Math.round(num(f.frameWidth,size,16,FORGE_LIMITS.maxFlipSize));
  if(f.frameHeight!==undefined)out.frameHeight=Math.round(num(f.frameHeight,size,16,FORGE_LIMITS.maxFlipSize));
 }
 if(f.expressions&&typeof f.expressions==='object'){
  const exprs={};let any=false;
  for(let i=0;i<FLIP_EXPRESSIONS.length;i++){
   const k=FLIP_EXPRESSIONS[i],ev=f.expressions[k];if(ev===undefined||ev===null)continue;
   if(Array.isArray(ev)&&ev.length>=2){exprs[k]=[Math.round(num(ev[0],0,0,frames-1)),Math.round(num(ev[1],0,0,frames-1))];any=true;}
   else if(typeof ev==='object'){exprs[k]={start:Math.round(num(ev.start,0,0,frames-1)),end:Math.round(num(ev.end,0,0,frames-1))};any=true;}
   else if(Number.isFinite(Number(ev))){const idx=Math.round(num(ev,0,0,frames-1));exprs[k]=[idx,idx];any=true;}
  }
  if(any)out.expressions=exprs;
 }
 return out;
}
function validateRig(rig){
 if(!rig||typeof rig!=='object')return {preset:'biped'};
 const out={preset:RIG_PRESETS.indexOf(rig.preset)>=0?rig.preset:'biped'};
 if(Array.isArray(rig.bones)&&rig.bones.length){
  const bones=[],indexMap=Object.create(null);
  for(let i=0;i<rig.bones.length&&bones.length<FORGE_LIMITS.maxBones;i++){
   const b=rig.bones[i];if(!b||typeof b!=='object')continue;
   const newIdx=bones.length;
   indexMap[i]=newIdx;
   let parent=-1;
   if(newIdx>0){
    const rawP=Number(b.parent);
    if(Number.isInteger(rawP)&&rawP>=0&&rawP<i&&indexMap[rawP]!==undefined)parent=indexMap[rawP];
    else parent=0;
   }
   const entry={id:String(b.id||('bone_'+newIdx)).slice(0,24),name:String(b.name||b.id||('bone_'+newIdx)).slice(0,24),role:String(b.role||b.id||'other').slice(0,24),parent,pos:cleanVec3(b.pos,-8,8)};
   if(Array.isArray(b.tip)&&b.tip.length>=3)entry.tip=cleanVec3(b.tip,-8,8);
   if(Array.isArray(b.localPos)&&b.localPos.length>=3)entry.localPos=cleanVec3(b.localPos,-8,8);
   if(b.radius!==undefined)entry.radius=num(b.radius,.25,.02,4);
   bones.push(entry);
  }
  if(bones.length>=FORGE_LIMITS.minBones)out.bones=bones;
 }
 return out;
}
function validateClips(clips){
 const out={};
 if(!clips||typeof clips!=='object')return out;
 const allowedSlots=CLIP_SLOTS.concat(['wave']);
 for(let i=0;i<allowedSlots.length;i++){
  const slot=allowedSlots[i],val=clips[slot];
  if(!val)continue;
  if(typeof val==='string'){
   if(val.length>8192||!B64_RE.test(val))continue;
   const bytes=decodeBase64Bytes(val,8192);
   if(!bytes||bytes.length<4)continue;
   const v=bytes[0],fps=bytes[1],boneCount=bytes[2],frameCount=bytes[3];
   const maxF=Math.min(FORGE_LIMITS.maxClipFrames,Math.max(1,Math.floor(FORGE_LIMITS.maxClipSeconds*fps)));
   if(v!==1||fps<1||fps>60||boneCount>FORGE_LIMITS.maxBones||frameCount>maxF)continue;
   if(bytes.length!==4+frameCount*boneCount*3)continue;
   out[slot]=val;
  }else if(typeof val==='object'&&Array.isArray(val.frames)){
   const fps=Math.round(num(val.fps,FORGE_LIMITS.clipFps,1,60));
   const maxF=Math.min(FORGE_LIMITS.maxClipFrames,Math.max(1,Math.floor(FORGE_LIMITS.maxClipSeconds*fps)));
   const frames=[];
   for(let f=0;f<val.frames.length&&frames.length<maxF;f++){
    if(!Array.isArray(val.frames[f]))continue;
    const fr=[];
    for(let b=0;b<val.frames[f].length&&b<FORGE_LIMITS.maxBones;b++){
     const item=val.frames[f][b],rot=Array.isArray(item)?item:(item&&Array.isArray(item.rot)?item.rot:[0,0,0]);
     fr.push([num(rot[0],0,-Math.PI,Math.PI),num(rot[1],0,-Math.PI,Math.PI),num(rot[2],0,-Math.PI,Math.PI)]);
    }
    frames.push(fr);
   }
   if(frames.length)out[slot]={v:1,fps,frames};
  }
 }
 return out;
}
function cleanSafeToken(v,maxLen=24){const s=String(v||'').replace(/[^\w-]/g,'').slice(0,maxLen);return !s||BAD_PROP_KEYS.has(s)?'':s;}
export function validateStyleParams(sp){
 if(!sp||typeof sp!=='object')return null;
 const out={};
 if(sp.outline!==undefined)out.outline=num(sp.outline,.4,0,1);
 if(sp.sat!==undefined)out.sat=num(sp.sat,1,0,2);
 if(sp.warmth!==undefined)out.warmth=num(sp.warmth,0,-1,1);
 if(sp.pixelScale!==undefined)out.pixelScale=Math.round(num(sp.pixelScale,1,1,6));
 if(sp.contrast!==undefined)out.contrast=num(sp.contrast,1,.5,2);
 if(sp.vignette!==undefined)out.vignette=num(sp.vignette,0,0,1);
 if(sp.glow!==undefined)out.glow=num(sp.glow,.3,0,1);
 if(sp.posterize!==undefined)out.posterize=Math.round(num(sp.posterize,0,0,16));
 return Object.keys(out).length?out:null;
}
export function validateVoice(v){
 if(!v)return null;
 if(typeof v==='string'){return VOICE_STYLES.indexOf(v)>=0&&v!=='none'?{style:v,pitch:1}:null;}
 if(typeof v!=='object')return null;
 const st=VOICE_STYLES.indexOf(v.style)>=0?v.style:'none';
 if(st==='none')return null;
 return {style:st,pitch:Math.round(num(v.pitch,1,.5,2)*100)/100};
}
export function validateVfxConfig(raw){
 if(!raw)return null;
 if(typeof raw==='string'){
  const s=String(raw).slice(0,60);
  if(s==='none'||!s)return null;
  if(VFX_PRESETS.indexOf(s)>=0)return {preset:s,trigger:'always'};
  if(/^[a-z0-9_-]{1,60}$/i.test(s))return {preset:'sparkle',assetId:s,trigger:'always'};
  return null;
 }
 if(typeof raw!=='object')return null;
 const preset=VFX_PRESETS.indexOf(raw.preset)>=0?raw.preset:'sparkle';
 const trigger=VFX_TRIGGERS.indexOf(raw.trigger)>=0?raw.trigger:'always';
 const hasCustom=Boolean(raw.assetId||raw.shape||raw.color||raw.rate!==undefined||raw.speed!==undefined);
 if(preset==='none'&&!hasCustom)return null;
 const out={preset,trigger};
 if(typeof raw.assetId==='string'&&/^[a-z0-9_-]{1,60}$/i.test(raw.assetId))out.assetId=raw.assetId;
 if(VFX_SHAPES.indexOf(raw.shape)>=0)out.shape=raw.shape;
 if(VFX_BLENDS.indexOf(raw.blend)>=0)out.blend=raw.blend;
 if(SAFE_HEX_RE.test(raw.color))out.color=raw.color;
 if(SAFE_HEX_RE.test(raw.colorEnd))out.colorEnd=raw.colorEnd;
 if(raw.rate!==undefined)out.rate=Math.round(num(raw.rate,12,0,80)*10)/10;
 if(raw.speed!==undefined)out.speed=Math.round(num(raw.speed,2.4,0,16)*10)/10;
 if(raw.size!==undefined)out.size=Math.round(num(raw.size,.24,.04,2)*100)/100;
 if(raw.sizeEnd!==undefined)out.sizeEnd=Math.round(num(raw.sizeEnd,.04,0,2)*100)/100;
 if(raw.life!==undefined)out.life=Math.round(num(raw.life,.9,.15,4)*100)/100;
 if(raw.gravity!==undefined)out.gravity=Math.round(num(raw.gravity,0,-12,12)*10)/10;
 if(raw.wind!==undefined)out.wind=Math.round(num(raw.wind,0,-8,8)*10)/10;
 if(raw.swirl!==undefined)out.swirl=Math.round(num(raw.swirl,0,-6,6)*10)/10;
 if(raw.spread!==undefined)out.spread=Math.round(num(raw.spread,.7,0,3)*100)/100;
 return out;
}
export function validateDialogue(d){
 if(!d||typeof d!=='object')return null;
 const text=typeof d.text==='string'?d.text.slice(0,LIMITS.dialogueTextChars):'';
 const hasChoices=Array.isArray(d.choices)&&d.choices.length>0;
 if(!text&&!hasChoices)return null;
 const out={mode:DIALOGUE_MODES.indexOf(d.mode)>=0?d.mode:'bubble',text};
 if(typeof d.speaker==='string'&&d.speaker.trim())out.speaker=d.speaker.trim().slice(0,40);
 const voice=validateVoice(d.voice);if(voice)out.voice=voice;
 const rawChoices=Array.isArray(d.choices)?d.choices.slice(0,LIMITS.dialogueMaxChoices):[];
 if(rawChoices.length){
  out.choices=rawChoices.map((c,idx)=>{
   const cc=c&&typeof c==='object'?c:{};
   const act=DIALOGUE_ACTIONS.indexOf(cc.action)>=0?cc.action:'close';
   const item={id:cleanSafeToken(cc.id,16)||('c'+(idx+1)),text:String(cc.text||'OK').slice(0,LIMITS.dialogueChoiceChars),action:act};
   if(cc.once!==undefined)item.once=cc.once===true;
   if(act==='score'||act==='heal')item.value=Math.round(num(cc.value,1,-50,100));
   else if(act==='key'||act==='item')item.value=cleanSafeToken(cc.value,24)||'gold';
   else if(act==='var'){item.target=(VAR_NAME_RE.test(cc.target)&&!BAD_PROP_KEYS.has(cc.target))?cc.target:'mood';item.value=Math.round(num(cc.value,1,-LIMITS.varAbs,LIMITS.varAbs));}
   else if(act==='goto')item.target=typeof cc.target==='string'?cc.target.slice(0,40):'next';
   if(typeof cc.reply==='string'&&cc.reply)item.reply=cc.reply.slice(0,LIMITS.dialogueTextChars);
   return item;
  });
 }
 return out;
}
export function validateCreature(c){
 if(!c||typeof c!=='object')return null;
 const clay=validateClay(c.clay);
 if(!clay)return null;
 const out={v:1,clay,rig:validateRig(c.rig),clips:validateClips(c.clips)};
 if(c.flipnote!==undefined&&c.flipnote!==null){
  const flip=validateFlipnote(c.flipnote);
  if(flip===false)return null;
  if(flip)out.flipnote=flip;
 }
 const voice=validateVoice(c.voice);if(voice)out.voice=voice;
 if(utf8ByteLength(JSON.stringify(out))>FORGE_LIMITS.maxCreatureBytes)return null;
 return out;
}
function validateAssets(list){
 let totalAssetBytes=0;const validAssets=[];
 for(const a of (Array.isArray(list)?list:[])){
  if(validAssets.length>=LIMITS.assets||!a)continue;
  if(a.kind==='voxel'){
   const voxel=validateVoxel(a.voxel);if(!voxel)continue;
   const thumb=typeof a.thumb==='string'&&/^data:image\/png;base64,/i.test(a.thumb)&&dataUrlBytes(a.thumb)<=LIMITS.thumbBytes?a.thumb:null;
   const vBytes=utf8ByteLength(JSON.stringify(voxel))+(thumb?dataUrlBytes(thumb):0);
   if(totalAssetBytes+vBytes>MAX_TOTAL_ASSET_BYTES)continue;
   totalAssetBytes+=vBytes;
   const e={id:String(a.id||uid()),name:String(a.name||'Voxel toy').slice(0,60),kind:'voxel',voxel};
   if(thumb)e.thumb=thumb;
   validAssets.push(e);continue;
  }
  if(a.kind==='song'){
   const song=validateSong(a.song);if(!song)continue;
   const sBytes=utf8ByteLength(JSON.stringify(song));
   if(totalAssetBytes+sBytes>MAX_TOTAL_ASSET_BYTES)continue;
   totalAssetBytes+=sBytes;
   validAssets.push({id:String(a.id||uid()),name:String(a.name||'My song').slice(0,60),kind:'song',song});continue;
  }
  if(a.kind==='creature'){
   const creature=validateCreature(a.creature);if(!creature)continue;
   const thumb=typeof a.thumb==='string'&&/^data:image\/(png|webp);base64,/i.test(a.thumb)&&dataUrlBytes(a.thumb)<=LIMITS.thumbBytes?a.thumb:null;
   const cBytes=utf8ByteLength(JSON.stringify(creature))+(thumb?dataUrlBytes(thumb):0);
   if(cBytes<=0||cBytes>FORGE_LIMITS.maxCreatureBytes+LIMITS.thumbBytes||totalAssetBytes+cBytes>MAX_TOTAL_ASSET_BYTES)continue;
   totalAssetBytes+=cBytes;
   const e={id:String(a.id||uid()),name:String(a.name||'Creature').slice(0,60),kind:'creature',creature};
   if(thumb)e.thumb=thumb;
   validAssets.push(e);continue;
  }
  if(a.kind==='vfx'){
   const vfx=validateVfxConfig(a.vfx);if(!vfx)continue;
   const vBytes=utf8ByteLength(JSON.stringify(vfx));
   if(vBytes>LIMITS.vfxBytes||totalAssetBytes+vBytes>MAX_TOTAL_ASSET_BYTES)continue;
   totalAssetBytes+=vBytes;
   validAssets.push({id:String(a.id||uid()),name:String(a.name||'FX').slice(0,60),kind:'vfx',vfx});continue;
  }
  if(typeof a.src!=='string')continue;
  const comma=a.src.indexOf(',');if(comma<0||/[^A-Za-z0-9+/=\s]/.test(a.src.slice(comma+1)))continue;
  const isImage=/^data:image\/(png|jpeg|webp|gif);base64,/i.test(a.src);
  const isAudio=/^data:audio\/[a-z0-9.+-]+;base64,/i.test(a.src);
  const isModel=(a.kind==='model'||/^data:model\/(gltf-binary|gltf\+json|obj);base64,/i.test(a.src))&&/^data:(model\/(gltf-binary|gltf\+json|obj)|application\/octet-stream);base64,/i.test(a.src);
  if(!isImage&&!isAudio&&!isModel)continue;
  const bytes=dataUrlBytes(a.src);
  if(bytes<=0||bytes>(isModel?MAX_MODEL_BYTES:MAX_MEDIA_BYTES))continue;
  if(isImage){const dims=imageHeaderDims(a.src);if(dims&&(dims.w<=0||dims.h<=0||dims.w>4096||dims.h>4096||(dims.w*dims.h)>16777216))continue;}
  if(isModel&&!validateModelPayload(a.src,a.format))continue;
  const thumb=isModel&&typeof a.thumb==='string'&&/^data:image\/png;base64,/i.test(a.thumb)&&dataUrlBytes(a.thumb)<=LIMITS.thumbBytes?a.thumb:null;
  const thumbBytes=thumb?dataUrlBytes(thumb):0;
  if(totalAssetBytes+bytes+thumbBytes>MAX_TOTAL_ASSET_BYTES)continue;
  totalAssetBytes+=bytes+thumbBytes;
  const kind=isModel?'model':isImage?'image':'audio';
  const entry={id:String(a.id||uid()),name:String(a.name||(isModel?'3D model':'My asset')).slice(0,60),kind,src:a.src,width:num(a.width,1,1,4096),height:num(a.height,1,1,4096),pixelArt:!isModel&&a.pixelArt===true};
  if(isModel){
   if(MODEL_FORMATS.indexOf(a.format)>=0)entry.format=a.format;
   if(thumb)entry.thumb=thumb;
  }
  if(isImage){const frames=Math.round(num(a.frames,1,1,LIMITS.spriteMaxFrames));if(frames>1){entry.frames=frames;entry.fps=Math.round(num(a.fps,6,1,LIMITS.spriteMaxFps));entry.frameWidth=Math.round(num(a.frameWidth,entry.width/frames,1,4096));entry.frameHeight=Math.round(num(a.frameHeight,entry.height,1,4096));}}
  validAssets.push(entry);
 }
 return validAssets;
}
function validateWorld(w){
 w=w&&typeof w==='object'?w:{};
 const out={backdropAssetId:typeof w.backdropAssetId==='string'&&/^[a-z0-9_-]{0,60}$/i.test(w.backdropAssetId)?w.backdropAssetId:''};
 if(w.gravity!==undefined)out.gravity=num(w.gravity,PHYSICS.gravity,4,40);
 if(w.coyote!==undefined)out.coyote=num(w.coyote,PHYSICS.coyote,0,.3);
 if(w.jumpBuffer!==undefined)out.jumpBuffer=num(w.jumpBuffer,PHYSICS.jumpBuffer,0,.3);
 if(w.gyro!==undefined)out.gyro=w.gyro===true;
 if(w.hurt!==undefined)out.hurt=w.hurt==='knockback'?'knockback':'respawn';
 if(VISUAL_STYLES.indexOf(w.style)>=0&&w.style!=='planetfolk')out.style=w.style;
 const sp=validateStyleParams(w.styleParams);if(sp)out.styleParams=sp;
 if(SKYBOX_PRESETS.indexOf(w.skybox)>=0&&w.skybox!=='auto')out.skybox=w.skybox;
 if(w.batching===false)out.batching=false;
 if(w.perfHud===true)out.perfHud=true;
 return out;
}
function validateControls(c){
 if(!c||typeof c!=='object'||Array.isArray(c))return null;
 const keys=Object.keys(c);
 if(!keys.length)return null;
 const layout=CONTROL_LAYOUTS.indexOf(c.layout)>=0?c.layout:'dpad';
 const out={layout};
 if(c.opacity!==undefined)out.opacity=Math.round(num(c.opacity,1,.25,1)*100)/100;
 if(c.scale!==undefined)out.scale=Math.round(num(c.scale,1,.75,1.35)*100)/100;
 if(c.buttons&&typeof c.buttons==='object'&&!Array.isArray(c.buttons)){
  const btns={};let btnCount=0;
  for(let i=0;i<CONTROL_SLOTS.length;i++){
   const slot=CONTROL_SLOTS[i];
   if(!has_(c.buttons,slot))continue;
   const raw=c.buttons[slot];
   if(!raw||typeof raw!=='object')continue;
   const b={};let hasProp=false;
   if(typeof raw.icon==='string'&&raw.icon.trim()){b.icon=Array.from(raw.icon.replace(/[<>]/g,'').trim()).slice(0,8).join('');if(b.icon)hasProp=true;}
   if(typeof raw.label==='string'&&raw.label.trim()){b.label=Array.from(raw.label.replace(/[<>]/g,'').trim()).slice(0,12).join('');if(b.label)hasProp=true;}
   if(typeof raw.color==='string'&&SAFE_HEX_RE.test(raw.color)){b.color=raw.color.toLowerCase();hasProp=true;}
   if(typeof raw.assetId==='string'&&/^[a-z0-9_-]{1,60}$/i.test(raw.assetId)){b.assetId=raw.assetId;hasProp=true;}
   if(raw.visible===true||raw.visible===false||raw.visible==='auto'){b.visible=raw.visible;hasProp=true;}
   if(hasProp){btns[slot]=b;btnCount++;}
  }
  if(btnCount>0)out.buttons=btns;
 }
 if(out.layout==='dpad'&&out.opacity===undefined&&out.scale===undefined&&!out.buttons&&c.layout===undefined)return null;
 return out;
}
function validateVars(list){
 if(!Array.isArray(list))return null;const seen={},out=[];
 for(const v of list){if(out.length>=LIMITS.vars)break;if(!v||!VAR_NAME_RE.test(v.name)||BAD_PROP_KEYS.has(v.name)||seen[v.name])continue;seen[v.name]=1;out.push({name:v.name,value:num(v.value,0,-LIMITS.varAbs,LIMITS.varAbs)});}
 return out.length?out:null;
}
// Accepts v1 or v2 (never mutates input) and always returns a clean allowlisted version 2 project.
export function validateProject(raw){
 if(!raw||raw.format!=='soulcode'||(raw.version!==1&&raw.version!==2)||!Array.isArray(raw.scenes)||!raw.scenes.length||raw.scenes.length>LIMITS.scenes)throw new Error('Choose a Soulcode project file with 1–30 scenes.');
 const src=clone(raw);
 const rawMode=src.mode==='2d'?'2d':'3d';
 const camera=normalizeCamera(src.camera,rawMode);
 const mode=CAMERA_PRESETS[camera.preset].mode;
 const r=src.rules&&typeof src.rules==='object'?src.rules:{};
 const rules={lives:Math.round(num(r.lives,3,1,10)),timeLimit:num(r.timeLimit,0,0,600),targetScore:num(r.targetScore,5,0,100)};
 if(SCORE_MODES.indexOf(r.scoreMode)>=0)rules.scoreMode=r.scoreMode;
 if(r.laps!==undefined&&r.laps!==null&&r.laps!==''&&Number.isFinite(Number(r.laps)))rules.laps=Math.round(num(r.laps,3,1,20));
 const vars=validateVars(src.vars);
 const sceneIds=new Set(),objectIds=new Set();
 const scenes=src.scenes.map(s=>{
  if(!s||!Array.isArray(s.objects)||s.objects.length>LIMITS.objectsPerScene)throw new Error('Each scene can hold up to 200 objects.');
  const map=normalizeMap(s.map,s.theme),limit=bounds({map},.1);
  const wShape=map.worldShape||'flat';
  const hasChunks=!!(map.chunks&&Object.keys(map.chunks).length>0);
  const yMin=wShape==='planet'?-64:wShape==='infinite'?-16:(wShape==='large'||hasChunks)?-8:0;
  const yMax=wShape==='planet'?64:wShape==='infinite'?48:wShape==='large'?32:20;
  const id=typeof s.id==='string'&&s.id&&s.id.length<=64&&!BAD_PROP_KEYS.has(s.id)&&!sceneIds.has(s.id)?s.id:uid();sceneIds.add(id);
  const story=s.story&&typeof s.story==='object'?s.story:{};
  const out={id,map,name:String(s.name||'My world').slice(0,50),theme:SCENE_THEMES.indexOf(s.theme)>=0?s.theme:'forest',transition:TRANSITIONS.indexOf(s.transition)>=0?s.transition:'fade',story:{title:String(story.title||'Hello!').slice(0,100),text:String(story.text||'Your story starts here.').slice(0,1500),choices:(Array.isArray(story.choices)?story.choices:[{text:'Explore',target:'close'}]).filter(c=>c&&typeof c==='object').slice(0,4).map(c=>({text:String(c.text||'Continue').slice(0,80),target:String(c.target||'close')}))},objects:s.objects.filter(o=>o&&KINDS.indexOf(o.kind)>=0).map(o=>{
   const oid=typeof o.id==='string'&&o.id&&o.id.length<=64&&!BAD_PROP_KEYS.has(o.id)&&!objectIds.has(o.id)?o.id:uid();objectIds.add(oid);
   const obj=Object.assign(object(o.kind),{id:oid,name:String(o.name||o.kind).slice(0,50),x:num(o.x,0,limit.minX,limit.maxX),z:num(o.z,0,limit.minZ,limit.maxZ),y:num(o.y,0,yMin,yMax),scale:num(o.scale,1,.2,3),rotation:num(o.rotation,0,-100,100),color:/^#[0-9a-f]{6}$/i.test(o.color)?o.color:'#50ddeb',visible:o.visible!==false,billboard:BILLBOARDS.indexOf(o.billboard)>=0?o.billboard:'upright',assetId:String(o.assetId||''),soundId:String(o.soundId||''),path:(Array.isArray(o.path)?o.path:[]).filter(pt=>pt&&typeof pt==='object').slice(0,LIMITS.pathPoints).map(pt=>({x:num(pt.x,0,limit.minX,limit.maxX),z:num(pt.z,0,limit.minZ,limit.maxZ),y:num(pt.y,0,yMin,yMax)})),behaviors:(Array.isArray(o.behaviors)?o.behaviors:[]).filter(b=>b&&BEHAVIOR_PARAMS[b.type]).slice(0,LIMITS.behaviorsPerObject).map(validateBehavior)});
   if(o.group!==undefined){const g=cleanGroup(o.group);if(g)obj.group=g;}
   if(typeof o.textureAssetId==='string'&&/^[a-z0-9_-]{1,60}$/i.test(o.textureAssetId))obj.textureAssetId=o.textureAssetId;
   if(o.hp!==undefined)obj.hp=Math.round(num(o.hp,3,1,99));
   if(o.value!==undefined)obj.value=num(o.value,1,0,100);
   const voice=validateVoice(o.voice);if(voice)obj.voice=voice;
   const vfx=validateVfxConfig(o.vfx);if(vfx)obj.vfx=vfx;
   const dlg=validateDialogue(o.dialogue);if(dlg)obj.dialogue=dlg;
   if(Array.isArray(o.logic)&&o.logic.length){const lRules=validateRules(o.logic,{max:LIMITS.rulesPerObject});if(lRules.length)obj.logic=lRules;}
   return obj;})};
  if(WEATHER.indexOf(s.weather)>=0)out.weather=s.weather;
  if(SKYBOX_PRESETS.indexOf(s.skybox)>=0&&s.skybox!=='auto')out.skybox=s.skybox;
  if(s.totalLaps!==undefined&&s.totalLaps!==null&&s.totalLaps!==''&&Number.isFinite(Number(s.totalLaps)))out.totalLaps=Math.round(num(s.totalLaps,3,1,20));
  if(s.timeOfDay!==undefined&&s.timeOfDay!==null&&Number.isFinite(Number(s.timeOfDay)))out.timeOfDay=num(s.timeOfDay,12,0,24);
  if(s.goal&&typeof s.goal==='object')out.goal={score:s.goal.score===null||s.goal.score===undefined?null:num(s.goal.score,0,0,100)};
  if(Array.isArray(s.logic)&&s.logic.length){const lRules=validateRules(s.logic,{max:LIMITS.rulesPerScene});if(lRules.length)out.logic=lRules;}
  return out;
 });
 const p={
  format:'soulcode',
  version:2,
  id:typeof src.id==='string'&&src.id&&src.id.length<=64&&!BAD_PROP_KEYS.has(src.id)?src.id:uid(),
  name:String(src.name||'My game').slice(0,60),
  genre:STARTER_IDS.indexOf(src.genre)>=0?src.genre:'blank',
  mode,
  scenes,
  assets:validateAssets(src.assets),
  world:validateWorld(src.world),
  rules,
  camera,
  sound:src.sound!==false,
  music:typeof src.music==='string'?src.music.slice(0,80):null,
  updated:Number.isFinite(Number(src.updated))?Number(src.updated):Date.now()
 };
 const controls=validateControls(src.controls);
 if(LANGS.indexOf(src.lang)>=0)p.lang=src.lang;
 if(vars)p.vars=vars;
 if(controls)p.controls=controls;
 return p;
}
export const migrateProject=validateProject;
export function has(o,type){return !!(o.behaviors&&o.behaviors.some(b=>b.type===type&&b.enabled!==false));}
export function behavior(o,type){return o.behaviors&&o.behaviors.find(b=>b.type===type&&b.enabled!==false);}
// Default numeric parameter of a behavior instance (falls back to BEHAVIOR_PARAMS default).
export function param(b,key){const def=b&&BEHAVIOR_PARAMS[b.type]&&BEHAVIOR_PARAMS[b.type][key];if(b&&Number.isFinite(b[key]))return b[key];return def?def[0]:0;}
