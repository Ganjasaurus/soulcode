import {clone,clamp,has,behavior,param,object as makeObject} from './model.js';
import {TerrainIndex,TILESETS,ROT_VECTORS,bounds} from './terrain.js';
import {PHYSICS,LIMITS,MERGE_LADDER} from './contracts.js';
import {LogicVM} from './logic.js';
// Deterministic PRNG: the simulation never calls Math.random.
export function mulberry32(seed){let a=seed>>>0;return function(){a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const FRUIT_COLORS=['#ff5a4f','#c2185b','#4f6dff','#5bd16a','#ffe14d','#ff9a2e','#ffb59a','#c8e05a','#ffc93c'];
const DASH_TIME=.18,ATTACK_TIME=.15,SWIM_JUMP=3.5,STOMP_BOUNCE=7,KNOCKBACK=6;
const GRAVITY_BEHAVIORS=['jump','control','drive','follow','wander','patrol','chase','flee','push','merge'];
export class Simulation {
 constructor(project,sceneIndex=0,onEvent=()=>{},opts={}){
  this.project=project;this.onEvent=onEvent;this.rng=opts.rng||mulberry32(opts.seed===undefined?1:opts.seed);
  const w=project.world||{};this.gravity=Number.isFinite(w.gravity)?w.gravity:PHYSICS.gravity;this.coyote=Number.isFinite(w.coyote)?w.coyote:PHYSICS.coyote;this.jumpBuffer=Number.isFinite(w.jumpBuffer)?w.jumpBuffer:PHYSICS.jumpBuffer;this.knockback=w.hurt==='knockback';
  this.score=0;this.lives=project.rules.lives;this.maxLives=Math.max(project.rules.lives,1);this.time=0;this.won=false;this.lost=false;this.endFlushed=false;this.particles=[];this.bullets=[];this.side=project.camera&&project.camera.preset==='side';
  this.vars={};for(const v of (Array.isArray(project.vars)?project.vars:[]))this.vars[v.name]=v.value;
  this.inventory={keys:{},items:{}};this.boss=null;this.terrainVersion=0;this.started=false;this.spawnSeq=0;
  this.load(sceneIndex);
 }
 get sceneScore(){return this.score-this.sceneStart;}
 load(index){
  this.sceneIndex=clamp(index,0,this.project.scenes.length-1);this.scene=this.project.scenes[this.sceneIndex];
  // Terrain gets its own copy so crumbling blocks never touch the edited scene.
  this.terrain=new TerrainIndex({map:this.scene.map?clone(this.scene.map):undefined,theme:this.scene.theme});this.limits=bounds(this.scene);
  this.objects=clone(this.scene.objects).filter(o=>o.visible!==false||o.group);
  this.player=this.objects.find(o=>o.visible!==false&&(has(o,'control')||has(o,'drive')));
  this.objects.forEach(o=>this.prepare(o));
  this.bullets=[];this.invincible=0;this.talkCooldown=1;this.actionWasDown=false;this.jumpWasDown=false;this.attackWasDown=false;this.dashWasDown=false;this.interactWasDown=false;
  this.jumpBufferT=0;this.coyoteT=0;this.checkpoint=null;this.crumbling=[];this.spawned=0;this.pendingGoto=null;this.groupsOff={};
  this.sceneStart=this.score;this.computeGoal();this.updateBoss();
  const rules=[];for(const r of (this.scene.logic||[]))rules.push(r);
  for(const o of this.objects)for(const r of (o.logic||[]))rules.push(Object.assign({},r,{owner:o}));
  this.vm=new LogicVM(this.host(),rules,{limits:LIMITS});
  const first=!this.started;this.started=true;
  if(typeof this.vm.reset==='function')this.vm.reset(first);
  this.onEvent({type:'scene',index:this.sceneIndex});
 }
 prepare(o){
  o.home={x:o.x,z:o.z,y:o.y};o.angle=o.rotation||0;o.vy=0;o.vx=0;o.vz=0;o.ix=0;o.iz=0;o.target=0;o.cooldown=0;o.grounded=false;o.animState='idle';o.hitFlash=0;
  if(o.visible===false){o.removed=true;o.hiddenByLogic=true;}
  const hb=behavior(o,'health'),br=behavior(o,'breakable');if(hb||br){o.maxHp=Number.isFinite(o.hp)?o.hp:param(hb||br,'hp');o.hp=o.maxHp;}
  const mb=behavior(o,'merge');if(mb){o.mergeTier=Math.round(param(mb,'tier'));if(o.kind==='fruit')o.color=FRUIT_COLORS[o.mergeTier-1]||o.color;o.fruit=MERGE_LADDER[o.mergeTier-1];}
  const mv=behavior(o,'mover');if(mv){o.moveS=0;o.moveDir=1;}
  if(has(o,'door'))o.open=false;
 }
 host(){const sim=this;return {get vars(){return sim.vars;},set vars(v){sim.vars=v;},get score(){return sim.score;},get lives(){return sim.lives;},get time(){return sim.time;},get timeLimit(){return sim.project.rules.timeLimit;},get inventory(){return sim.inventory;},get sceneId(){return sim.scene.id;},get player(){return sim.player;},rng:()=>sim.rng(),findObjects:sel=>sim.find(sel),act:(type,args,ctx)=>sim.act(type,args||{},ctx||{})};}
 // ---- scoring & goals (P2: scene-local portal goal) ----
 computeGoal(){
  const rules=this.project.rules,g=this.scene.goal;
  if(g&&g.score!==null&&g.score!==undefined){this.goalMode='scene';this.sceneGoal=g.score;return;}
  if(rules.scoreMode==='global'){this.goalMode='global';this.sceneGoal=rules.targetScore;return;}
  const combat=this.objects.some(o=>has(o,'shoot')||has(o,'melee'));
  const count=this.objects.filter(o=>!o.removed&&(has(o,'collect')||(combat&&(has(o,'hazard')||has(o,'health'))&&o!==this.player))).length;
  if(count>0){this.goalMode='scene';this.sceneGoal=Math.min(rules.targetScore,count);}
  else if(rules.scoreMode==='scene'){this.goalMode='scene';this.sceneGoal=rules.targetScore;}
  else{this.goalMode='global';this.sceneGoal=rules.targetScore;}
 }
 goalProgress(){return this.goalMode==='scene'?this.score-this.sceneStart:this.score;}
 goalMet(){return this.goalProgress()>=this.sceneGoal;}
 goalRemaining(){return Math.max(0,this.sceneGoal-this.goalProgress());}
 addScore(n){this.score=clamp(this.score+n,-LIMITS.varAbs,LIMITS.varAbs);}
 emit(type,o,extra){const ev={type,object:o};if(extra)Object.assign(ev,extra);this.onEvent(ev);}
 trigger(type,payload){if(this.vm)this.vm.emit(type,payload||{});}
 burst(x,z,color='#68edff',count=18,y=.5){const r=this.rng;for(let i=0;i<count&&this.particles.length<240;i++)this.particles.push({x,z,y,vx:(r()-.5)*4,vz:(r()-.5)*4,vy:r()*3,life:.6+r()*.6,color});}
 next(target='next'){if(target==='close')return;if(target==='next'){if(this.sceneIndex+1<this.project.scenes.length)this.load(this.sceneIndex+1);else this.win();}else{const i=this.project.scenes.findIndex(s=>s.id===target);if(i>=0)this.load(i);}}
 win(){if(this.won||this.lost)return;this.won=true;this.emit('win');this.trigger('win');}
 lose(){if(this.lost||this.won)return;this.lost=true;this.emit('lose');this.trigger('lose');}
 flushEndVm(){if((this.won||this.lost)&&this.vm&&!this.endFlushed){this.endFlushed=true;this.vm.update(0);}}
 respawnPoint(){return this.checkpoint?{x:this.checkpoint.x,z:this.checkpoint.z,y:this.checkpoint.y}:this.player.home;}
 hit(source){
  if(this.invincible>0||this.won||this.lost)return;this.lives--;this.invincible=PHYSICS.iframes;this.emit('hurt');this.trigger('hurt');
  const p=this.player;
  if(p){this.burst(p.x,p.z,'#ff929c',18,p.y+.5);
   if(this.knockback&&source&&p.y>-5){const dx=p.x-source.x,dz=this.side?0:p.z-source.z,d=Math.hypot(dx,dz)||1;p.ix=dx/d*KNOCKBACK;p.iz=dz/d*KNOCKBACK;p.vy=5;p.grounded=false;}
   else Object.assign(p,this.respawnPoint(),{vy:0,velocity:0,vx:0,vz:0,ix:0,iz:0});
   p.hitFlash=.3;}
  if(this.lives<=0)this.lose();
 }
 // ---- object queries used by the Logic VM ----
 find(sel){sel=sel||{};return this.objects.filter(o=>(sel.all||!o.removed)&&(!sel.kind||o.kind===sel.kind)&&(!sel.id||o.id===sel.id)&&(!sel.group||o.group===sel.group));}
 inGroup(group){return group?this.objects.filter(o=>o.group===group):[];}
 nextSpawnId(){let id;do{id='spawn-'+(++this.spawnSeq);}while(this.objects.some(existing=>existing.id===id));return id;}
 spawn(kind,x,z,extra){
  if(this.spawned>=LIMITS.spawnsPerScene||this.objects.filter(o=>!o.removed).length>=LIMITS.objectsRuntime)return null;
  const id=this.nextSpawnId();
  const o=makeObject(kind,clamp(x,this.limits.minX,this.limits.maxX),clamp(z,this.limits.minZ,this.limits.maxZ),Object.assign({},extra||{},{id}));
  this.prepare(o);this.objects.push(o);this.spawned++;this.emit('spawn',o);return o;
 }
 setGroup(group,on){for(const o of this.inGroup(group)){if(has(o,'door')){if(on===o.open)continue;o.open=on;o.removed=on;if(on)this.emit('doorOpen',o);}else if(has(o,'mover')){this.groupsOff[group]=!on;}else if(!has(o,'switch')){o.removed=!on;o.hiddenByLogic=!on;o.visible=on;}}}
 toggleGroup(group){if(!group)return;const items=this.inGroup(group);const door=items.find(o=>has(o,'door'));
  if(door)this.setGroup(group,!door.open);else{this.groupsOff[group]=!this.groupsOff[group];for(const o of items)if(!has(o,'mover')&&!has(o,'switch')){o.removed=!o.removed;o.hiddenByLogic=o.removed;o.visible=!o.removed;}}
  this.emit('toggle',null,{group});this.trigger('switch',{group});}
 act(type,a,ctx){
  const self=ctx.owner||ctx.object||null,p=this.player;
  switch(type){
   case 'say':this.emit('message',self,{text:String(a.text||'').slice(0,200)});break;
   case 'story':this.emit('talk',self);break;
   case 'score':this.addScore(Number(a.value)||0);break;
   case 'heal':this.lives=Math.min(Math.max(this.maxLives,this.lives),this.lives+Math.max(1,Number(a.n)||1));this.emit('pickup',self,{value:a.n});break;
   case 'hurt':this.hit(self);break;
   case 'win':this.win();break;
   case 'lose':this.lose();break;
   case 'goto':this.pendingGoto=a.scene||'next';break;
   case 'spawn':{const at=self||p||{x:0,z:0};this.spawn(a.kind,Number.isFinite(a.x)?a.x:at.x+(this.rng()-.5),Number.isFinite(a.z)?a.z:at.z+(this.rng()-.5));break;}
   case 'remove':{const list=a.group?this.inGroup(a.group):(self?[self]:[]);for(const o of list)if(o!==p){o.removed=true;}break;}
   case 'show':this.setGroup(a.group,true);for(const o of this.inGroup(a.group))if(!has(o,'door')){o.removed=false;o.hiddenByLogic=false;o.visible=true;}break;
   case 'hide':for(const o of this.inGroup(a.group))if(o!==p){o.removed=true;o.hiddenByLogic=true;o.visible=false;}break;
   case 'open':this.setGroup(a.group,true);break;
   case 'toggle':this.toggleGroup(a.group);break;
   case 'give':case 'take':{const sign=type==='give'?1:-1,n=Math.max(1,Math.round(Number(a.n)||1));if(a.key){this.inventory.keys[a.key]=Math.max(0,(this.inventory.keys[a.key]||0)+sign*n);if(sign>0)this.emit('keyPickup',self,{color:a.key});}else if(a.item){this.inventory.items[a.item]=Math.max(0,(this.inventory.items[a.item]||0)+sign*n);if(sign>0)this.grantItem(a.item);}break;}
   case 'sound':this.emit('sfx',self,{preset:a.preset});break;
   case 'shake':this.emit('shake',self);break;
   case 'move':for(const o of this.inGroup(a.group)){o.x=clamp(o.x+(Number(a.dx)||0),this.limits.minX,this.limits.maxX);o.z=clamp(o.z+(Number(a.dz)||0),this.limits.minZ,this.limits.maxZ);}break;
   case 'var':this.emit('var',null,{name:a.name,value:a.value});break;
  }
 }
 grantItem(name){const p=this.player;if(!p)return;const give=name==='sword'?'melee':name==='shield'?'parry':name==='boots'?'doubleJump':name==='wings'?'dash':null;if(give&&!has(p,give))p.behaviors=p.behaviors.concat([{type:give,enabled:true}]);}
 // ---- collision ----
 isBlocker(b){return !b.removed&&(has(b,'solid')||(has(b,'door')&&!b.open));}
 blocked(o,x,z,step=0){const r=.3*o.scale,h=1.15*o.scale;if(this.terrain.blocked(x,z,o.y,h,r,step))return true;if(o!==this.player)return false;return this.objects.some(b=>b!==o&&this.isBlocker(b)&&Math.hypot(x-b.x,z-b.z)<.48*(o.scale+b.scale)&&o.y<b.y+(b.kind==='tree'?2:1)*b.scale&&o.y+h>b.y+.1);}
 move(o,dx,dz){const b=this.limits;const x=clamp(o.x+dx,b.minX,b.maxX),z=clamp(o.z+dz,b.minZ,b.maxZ);const step=o.grounded?PHYSICS.stepUp:0;if(!this.blocked(o,x,o.z,step))o.x=x;if(!this.blocked(o,o.x,z,step))o.z=z;
  if(step){const top=this.terrain.floor(o.x,o.z,o.y+step-.12,.28*o.scale);if(top>o.y+.001&&top<=o.y+step)o.y=top;}}
 carrierTop(o,feet){let best=-Infinity,carrier=null;for(const c of this.objects){if(c===o||c.removed||!has(c,'carry'))continue;const half=.5*c.scale+.2*o.scale;if(Math.abs(o.x-c.x)<half&&(this.side||Math.abs(o.z-c.z)<half)){const top=c.y+.3*c.scale;if(top<=feet+.12&&top>best){best=top;carrier=c;}}}return {top:best,carrier};}
 support(o,feet){const r=.28*o.scale,s=this.terrain.support(o.x,o.z,feet,r),c=this.carrierTop(o,feet);if(c.top>s.top)return {top:c.top,block:null,tile:null,carrier:c.carrier};s.carrier=null;return s;}
 surface(o,sup){const isPlayer=o===this.player;if(!sup||!sup.tile)return;const spec=TILESETS[sup.tile]||{};
  if(spec.hazard&&isPlayer)this.hit();
  if(spec.crumble&&sup.block&&this.crumbling.every(c=>c.block!==sup.block))this.crumbling.push({block:sup.block,t:spec.crumble});
 }
 vertical(o,dt,jumpReq){
  const isPlayer=o===this.player,old=o.y,h=1.15*o.scale,r=.28*o.scale;
  const fluid=this.terrain.fluidAt(o.x,o.y+.1,o.z);if(isPlayer&&fluid&&!o.inFluid)this.emit('splash',o);o.inFluid=!!fluid;
  let sup=this.support(o,o.y+.08),floor=sup.top;
  o.grounded=Number.isFinite(floor)&&Math.abs(o.y-floor)<.13&&o.vy<=0;o.carrier=o.grounded?sup.carrier:null;
  if(o.grounded){o.y=floor;o.vy=0;this.surface(o,sup);if(isPlayer){this.coyoteT=this.coyote;const dj=behavior(o,'doubleJump');o.airJumps=dj?Math.round(param(dj,'count')):0;o.jumpCut=false;}}
  else if(isPlayer)this.coyoteT=Math.max(0,this.coyoteT-dt);
  let jumped=false;
  if(jumpReq){
   const jb=behavior(o,'jump'),power=param(jb||{type:'jump'},'power');
   if(o.grounded||(isPlayer&&this.coyoteT>0)){o.vy=power;o.grounded=false;jumped=true;this.coyoteT=0;this.emit('jump',o);}
   else if(fluid){o.vy=SWIM_JUMP;jumped=true;this.emit('jump',o);}
   else if(isPlayer&&has(o,'wallJump')&&this.touchingWall(o)){const f=this.facing(o);o.vy=param(behavior(o,'wallJump'),'power');o.ix=-f.x*KNOCKBACK;o.iz=-f.z*KNOCKBACK;if(o.facing)o.facing=-o.facing;o.angle+=Math.PI;jumped=true;this.emit('wallJump',o);}
   else if(isPlayer&&o.airJumps>0){o.airJumps--;o.vy=power*.9;jumped=true;this.emit('doubleJump',o);}
   if(jumped&&isPlayer)this.jumpBufferT=0;
  }
  if(o.dashT>0){o.vy=0;}
  else{o.vy-=this.gravity*(fluid?TILESETS.water.gravity:1)*dt;if(fluid)o.vy=Math.max(o.vy,-2.5);}
  let next=o.y+o.vy*dt;
  if(o.vy>0){const ceiling=this.terrain.ceiling(o.x,o.z,old+h-.01,next+h,r);if(Number.isFinite(ceiling)){next=ceiling-h;o.vy=0;}}
  if(o.vy<=0){sup=this.support(o,old+.04);floor=sup.top;if(Number.isFinite(floor)&&next<=floor&&old>=floor-.1){next=floor;o.vy=0;o.grounded=true;o.carrier=sup.carrier;
   const spec=sup.tile&&TILESETS[sup.tile];if(spec&&spec.bounce&&old>floor+.02){o.vy=spec.bounce;o.grounded=false;this.emit('spring',o);}else if(isPlayer&&old>floor+.3)this.emit('land',o);}}
  o.y=next;if(o.y< -6){if(isPlayer)this.hit();else Object.assign(o,o.home,{vy:0});}
  return jumped;
 }
 facing(o){if(this.side)return {x:o.facing||1,z:0};return {x:Math.sin(o.angle||0),z:Math.cos(o.angle||0)};}
 touchingWall(o){const f=this.facing(o);return this.terrain.blocked(o.x+f.x*.15,o.z+f.z*.15,o.y+.05,1.1*o.scale,.3*o.scale);}
 // ---- combat ----
 damage(o,amount,source){
  if(o.removed||o===this.player)return;
  if(o.hp!==undefined){if(o.hurtT>0)return;o.hp-=amount;o.hurtT=PHYSICS.enemyIframes;o.hitFlash=.2;if(source){const dx=o.x-source.x,dz=this.side?0:o.z-source.z,d=Math.hypot(dx,dz)||1;o.ix=dx/d*KNOCKBACK*.6;o.iz=dz/d*KNOCKBACK*.6;}this.emit('hit',o,{value:amount});this.updateBoss();if(o.hp>0)return;}
  this.defeat(o);
 }
 defeat(o){o.removed=true;this.addScore(Number.isFinite(o.value)?o.value:1);this.burst(o.x,o.z,o.color,18,o.y+.5);this.emit('enemyDefeat',o);this.trigger('defeat',{object:o});this.updateBoss();}
 updateBoss(){const b=this.objects.find(o=>!o.removed&&has(o,'boss'));if(!b){this.boss=null;return;}const phases=Math.round(param(behavior(b,'boss'),'phases')),max=b.maxHp||1,hp=Math.max(0,b.hp===undefined?max:b.hp);const phase=Math.min(phases,1+Math.floor((1-hp/max)*phases));if(this.boss&&this.boss.id===b.id&&phase>this.boss.phase)this.emit('bossPhase',b,{value:phase});this.boss={id:b.id,name:b.name,hp,max,phase};}
 attackable(o){return has(o,'health')||has(o,'hazard')||has(o,'breakable')||(has(o,'spawner')&&behavior(o,'spawner').onHit);}
 melee(p){
  const mb=behavior(p,'melee'),range=param(mb,'range')*p.scale+.3,dmg=param(mb,'damage'),f=this.facing(p);p.attackT=ATTACK_TIME;p.cooldown=param(mb,'cooldown');this.emit('attack',p);
  for(const o of this.objects){if(o===p||o.removed||!this.attackable(o))continue;const dx=o.x-p.x,dz=this.side?0:o.z-p.z,d=Math.hypot(dx,dz);if(d>range+.3*o.scale||Math.abs(o.y-p.y)>1.4)continue;if(d>.6&&(dx*f.x+dz*f.z)/d<.2)continue;
   const sp=behavior(o,'spawner');if(sp&&sp.onHit){this.spawnFrom(o,sp);this.emit('hit',o);continue;}this.damage(o,dmg,p);}
  for(const b of this.bullets)if(b.from==='enemy'&&Math.hypot(b.x-p.x,b.z-p.z)<range){b.from='player';b.dx=-b.dx;b.dz=-b.dz;b.life=2;this.emit('parry',p);}
 }
 spawnFrom(o,sp){const alive=this.objects.filter(s=>!s.removed&&s.spawnedBy===o.id).length;if(alive>=Math.round(param(sp,'max')))return null;const a=this.rng()*Math.PI*2,r=.9+.6*this.rng();const s=this.spawn(sp.kind||'fruit',o.x+Math.cos(a)*r,this.side?o.z:o.z+Math.sin(a)*r,{y:o.y});if(s){s.spawnedBy=o.id;if(s.vfx&&s.vfx.trigger==='onSpawn')this.emit('spawn',s);}return s;}
 // ---- main loop ----
 update(dt,input={}){
  dt=clamp(dt,0,.05);this.invincible=Math.max(0,this.invincible-dt);this.talkCooldown=Math.max(0,this.talkCooldown-dt);
  this.particles=this.particles.filter(p=>{p.life-=dt;p.x+=p.vx*dt;p.z+=p.vz*dt;p.y+=p.vy*dt;p.vy-=6*dt;return p.life>0;});if(this.won||this.lost)return;this.time+=dt;
  if(this.project.rules.timeLimit&&this.time>=this.project.rules.timeLimit){this.lose();this.flushEndVm();return;}
  const p=this.player;
  const jumpHeld=input.jump!==undefined?!!input.jump:!!input.action;
  const attackHeld=input.attack!==undefined?!!input.attack||!!input.parry:(!!input.action&&!(p&&has(p,'jump')));
  const pressed=input.action&&!this.actionWasDown;this.actionWasDown=!!input.action;
  const jumpPressed=jumpHeld&&!this.jumpWasDown;this.jumpWasDown=jumpHeld;
  const attackPressed=attackHeld&&!this.attackWasDown;this.attackWasDown=attackHeld;
  const dashPressed=!!input.dash&&!this.dashWasDown;this.dashWasDown=!!input.dash;
  const interactPressed=!!input.interact&&!this.interactWasDown;this.interactWasDown=!!input.interact;
  if(jumpPressed)this.jumpBufferT=this.jumpBuffer;else this.jumpBufferT=Math.max(0,this.jumpBufferT-dt);
  if(pressed)this.trigger('press',{button:'action'});if(attackPressed)this.trigger('press',{button:'attack'});if(interactPressed)this.trigger('press',{button:'interact'});
  for(let i=0;i<this.crumbling.length;i++){const c=this.crumbling[i];c.t-=dt;if(c.t<=0){if(this.terrain.remove(c.block)){this.terrainVersion++;this.emit('terrainDirty',null,{block:c.block});}this.crumbling.splice(i--,1);}}
  for(const o of this.objects){if(o.removed)continue;o.cooldown=Math.max(0,o.cooldown-dt);o.hitFlash=Math.max(0,(o.hitFlash||0)-dt);o.hurtT=Math.max(0,(o.hurtT||0)-dt);o.attackT=Math.max(0,(o.attackT||0)-dt);o.dashT=Math.max(0,(o.dashT||0)-dt);o.dashCd=Math.max(0,(o.dashCd||0)-dt);o.parryT=Math.max(0,(o.parryT||0)-dt);
   const ox=o.x,oz=o.z;
   if(has(o,'control')){let x=(input.right?1:0)-(input.left?1:0),z=this.side?0:(input.down?1:0)-(input.up?1:0);
    if(!x&&!z&&(input.moveX||input.moveZ)){x=clamp(Number(input.moveX)||0,-1,1);z=this.side?0:clamp(Number(input.moveZ)||0,-1,1);}
    const len=Math.max(1,Math.hypot(x,z)),yaw=input.moveYaw||0;const dx=(x*Math.cos(yaw)+z*Math.sin(yaw))/len,dz=(z*Math.cos(yaw)-x*Math.sin(yaw))/len;
    let speed=param(behavior(o,'control'),'speed')||4;
    const sup=o.grounded?this.terrain.support(o.x,o.z,o.y+.08,.28*o.scale):null,spec=sup&&TILESETS[sup.tile]||{};
    if(o.inFluid)speed*=TILESETS.water.drag;else if(sup&&sup.tile==='water')speed*=TILESETS.water.drag;
    const tvx=dx*speed,tvz=dz*speed,f=o.grounded&&Number.isFinite(spec.friction)?spec.friction:1;
    if(f>=1){o.vx=tvx;o.vz=tvz;}else{const k=1-Math.exp(-30*f*dt);o.vx+=(tvx-o.vx)*k;o.vz+=(tvz-o.vz)*k;}
    let px=0,pz=0;if(o.grounded&&spec.push){const v=ROT_VECTORS[(sup.block&&sup.block.rot)||0];px=v.x*spec.push;pz=this.side?0:v.z*spec.push;}
    if(o===p&&dashPressed&&has(o,'dash')&&o.dashCd<=0){const db=behavior(o,'dash'),fv=x||z?{x:dx,z:dz}:this.facing(o),fl=Math.hypot(fv.x,fv.z)||1;o.dashT=DASH_TIME;o.dashCd=param(db,'cooldown');o.dashVX=fv.x/fl*param(db,'speed');o.dashVZ=this.side?0:fv.z/fl*param(db,'speed');this.emit('dash',o);}
    const decay=Math.exp(-8*dt);o.ix*=decay;o.iz*=decay;if(Math.abs(o.ix)<.01)o.ix=0;if(Math.abs(o.iz)<.01)o.iz=0;
    if(o.dashT>0)this.move(o,o.dashVX*dt,o.dashVZ*dt);else this.move(o,(o.vx+px+o.ix)*dt,(o.vz+pz+o.iz)*dt);
    if(x||z){o.angle=Math.atan2(dx,dz);if(x)o.facing=Math.sign(x);}
    if(o===p){if(attackPressed&&has(o,'parry'))o.parryT=PHYSICS.parryWindow;if(attackPressed&&has(o,'melee')&&o.cooldown<=0)this.melee(o);}}
   if(has(o,'drive')){const max=param(behavior(o,'drive'),'speed')||6,fwd=clamp((input.up?1:0)+(input.moveZ<0?-input.moveZ:0),0,1),rev=clamp((input.down?1:0)+(input.moveZ>0?input.moveZ:0),0,1),steer=input.left||input.right?((input.left?1:0)-(input.right?1:0)):clamp(-(input.moveX||0),-1,1);o.velocity=(o.velocity||0)+(fwd*6-rev*7)*dt;o.velocity*=Math.pow(.72,dt);o.velocity=clamp(o.velocity,-max*.45,max);o.angle+=steer*dt*2*Math.sign(o.velocity||1);this.move(o,Math.sin(o.angle)*o.velocity*dt,Math.cos(o.angle)*o.velocity*dt);}
   if(has(o,'shoot')&&input.action&&o.cooldown<=0&&this.bullets.length<100){const yaw=input.moveYaw||0,pitch=this.side?0:input.lookPitch||0;const dx=this.side?(o.facing||1):-Math.sin(yaw)*Math.cos(pitch),dz=this.side?0:-Math.cos(yaw)*Math.cos(pitch),dy=this.side?0:-Math.sin(pitch);this.bullets.push({x:o.x+dx*.5,z:o.z+dz*.5,y:o.y+(this.project.camera&&this.project.camera.preset==='first'?this.project.camera.height:.65),dx,dz,dy,life:3,speed:param(behavior(o,'shoot'),'speed')||8,from:'player'});o.cooldown=.23;this.emit('shoot',o);}
   this.think(o,dt);
   const fly=has(o,'fly'),gravity=!fly&&!has(o,'mover')&&GRAVITY_BEHAVIORS.some(t=>has(o,t));
   if(gravity){const jumpReq=o===p?has(o,'jump')&&(jumpPressed||this.jumpBufferT>0):has(o,'jump')&&pressed;this.vertical(o,dt,jumpReq);
    if(o===p){const jb=behavior(o,'jump');if(jb&&param(jb,'variable')>=.5&&!jumpHeld&&o.vy>0&&!o.jumpCut){o.vy*=.5;o.jumpCut=true;}}}
   if(has(o,'spin'))o.angle+=dt*(param(behavior(o,'spin'),'speed')||1.5);
   if(has(o,'bounce')&&!gravity)o.y=o.home.y+.2+Math.sin(this.time*(param(behavior(o,'bounce'),'speed')||2))*.2;
   if(has(o,'particles')&&this.rng()<dt*6)this.burst(o.x,o.z,o.color,1,o.y+.5);
   const moved=Math.hypot(o.x-ox,o.z-oz)>.002;
   o.animState=o.hitFlash>0?'hurt':o.dashT>0?'dash':o.attackT>0?'attack':o.inFluid?'swim':gravity&&!o.grounded?(o.vy>0?'jump':'fall'):moved?'run':'idle';
  }
  this.mergePass();
  if(p){let talkTarget=null,talkDist=Infinity;for(const o of this.objects){if(o===p||o.removed)continue;const planar=Math.hypot(p.x-o.x,p.z-o.z),vertical=Math.abs(p.y-o.y),near=planar<.6*(p.scale+o.scale)&&vertical<1.2*(p.scale+o.scale)/2;
   if(near&&!o.touching){const sp=behavior(o,'spawner');if(sp&&sp.onHit)this.spawnFrom(o,sp);if(o.vfx&&o.vfx.trigger==='onTouch')this.emit('touch',o);this.trigger('touch',{object:o});}o.touching=near;
   if(near&&has(o,'chest')&&!o.opened){o.opened=true;this.openChest(o);}
   if(near&&has(o,'collect')){o.removed=true;this.addScore(Number.isFinite(o.value)?o.value:1);this.burst(o.x,o.z,o.color,18,o.y+.5);this.emit('collect',o);this.trigger('collect',{object:o});if(this.project.rules.targetScore>0&&this.score>=this.project.rules.targetScore&&!this.boss&&['racing','shooter'].indexOf(this.project.genre)>=0)this.win();continue;}
   if(near&&has(o,'stomp')&&p.vy<0&&p.y>o.y+.35*o.scale){this.damage(o,1,p);p.vy=STOMP_BOUNCE;this.emit('hit',o);continue;}
   if(near&&has(o,'hazard')&&vertical<.7)this.hit(o);
   if(near&&has(o,'goal')){if(this.goalMet()){this.next();this.flushEndVm();return;}else if(this.talkCooldown<=0){this.emit('locked',o,{value:this.goalRemaining()});this.talkCooldown=2;}}
   if(has(o,'talk')&&planar<2.2&&vertical<2&&interactPressed&&this.talkCooldown<=0&&planar<talkDist){talkDist=planar;talkTarget=o;}
   if(near&&has(o,'key')){const color=behavior(o,'key').color||'gold';o.removed=true;this.inventory.keys[color]=(this.inventory.keys[color]||0)+1;this.emit('keyPickup',o,{color});this.trigger('collect',{object:o});continue;}
   if(has(o,'door')&&!o.open&&planar<.75*(p.scale+o.scale)&&vertical<1.5){const color=behavior(o,'door').color||'gold';if(this.inventory.keys[color]>0){this.inventory.keys[color]--;o.open=true;o.removed=true;this.burst(o.x,o.z,o.color,14,o.y+.8);this.emit('doorOpen',o,{color});}else if(this.talkCooldown<=0){this.emit('locked',o,{color});this.talkCooldown=2;}}
   if(near&&has(o,'item')){const name=behavior(o,'item').name||'gem';o.removed=true;this.inventory.items[name]=(this.inventory.items[name]||0)+1;this.grantItem(name);this.emit('pickup',o,{item:name});this.trigger('collect',{object:o});continue;}
   if(near&&has(o,'heal')){o.removed=true;this.lives=Math.min(Math.max(this.maxLives,this.lives),this.lives+Math.round(param(behavior(o,'heal'),'value')));this.emit('pickup',o,{value:1});this.trigger('collect',{object:o});continue;}
   if(near&&has(o,'spring')&&p.vy<=0&&p.y>=o.y-.2){p.vy=param(behavior(o,'spring'),'power');p.grounded=false;this.emit('spring',o);}
   if(near&&has(o,'checkpoint')&&this.checkpoint!==o){this.checkpoint=o;o.active=true;this.emit('checkpoint',o);}
   if(near&&has(o,'switch')&&(interactPressed||attackPressed))this.toggleGroup(behavior(o,'switch').group||o.group);
   if(near&&has(o,'teleport')&&!(p.tpT>this.time)){const g=behavior(o,'teleport').group||o.group,dest=this.objects.find(d=>d!==o&&!d.removed&&has(d,'teleport')&&(behavior(d,'teleport').group||d.group)===g);if(dest){p.x=dest.x+(this.side?0.9:0);p.z=dest.z+(this.side?0:0.9);p.y=dest.y;p.vy=0;p.tpT=this.time+1;this.emit('teleport',dest);}}
   if(has(o,'push')&&planar<.55*(p.scale+o.scale)&&vertical<.8&&planar>1e-4){const push=.55*(p.scale+o.scale)-planar,nx=(o.x-p.x)/planar,nz=this.side?0:(o.z-p.z)/planar;this.move(o,nx*push,nz*push);}
  }if(talkTarget){this.emit('talk',talkTarget);this.talkCooldown=.6;}}
  for(const b of this.bullets){b.x+=(b.dx||0)*b.speed*dt;b.z+=(b.dz===undefined?-1:b.dz)*b.speed*dt;b.y+=(b.dy||0)*b.speed*dt;b.life-=dt;
   if(this.terrain.blocked(b.x,b.z,b.y,.1,.08)){b.life=0;const blk=this.terrain.nearby(b.x,b.z,.08).find(k=>k.tile==='breakable'&&b.y>=k.y-.1&&b.y<=k.y+1.1);if(blk&&this.terrain.remove(blk)){this.terrainVersion++;this.emit('terrainDirty',null,{block:blk});}}
   if(b.life<=0)continue;
   if(b.from==='enemy'){if(p&&Math.hypot(b.x-p.x,b.z-p.z)<.5*p.scale&&b.y>p.y-.1&&b.y<p.y+1.3*p.scale){if(p.parryT>0){b.from='player';b.dx=-b.dx;b.dz=-b.dz;b.life=2;p.parryT=0;this.emit('parry',p);}else{b.life=0;this.hit(b);}}continue;}
   for(const o of this.objects){if(!o.removed&&o!==p&&(has(o,'hazard')||has(o,'health')||has(o,'breakable'))&&Math.hypot(b.x-o.x,b.z-o.z)<.7*o.scale&&Math.abs(b.y-(o.y+.5))<.8*o.scale){b.life=0;this.damage(o,1,b);if(this.project.rules.targetScore>0&&this.score>=this.project.rules.targetScore&&!this.boss)this.win();break;}}}
  this.bullets=this.bullets.filter(b=>b.life>0&&Math.abs(b.x)<this.terrain.map.width/2&&Math.abs(b.z)<this.terrain.map.depth/2);
  if(this.vm){if(!this.won&&!this.lost){this.vm.update(dt);if(this.won||this.lost)this.endFlushed=true;}else this.flushEndVm();}
  if(this.pendingGoto&&!this.won&&!this.lost){const t=this.pendingGoto;this.pendingGoto=null;this.next(t);this.flushEndVm();}
 }
 openChest(o){const g=behavior(o,'chest').gives||'score:3',parts=g.split(':');if(parts[0]==='score')this.addScore(Number(parts[1])||1);else if(parts[0]==='key')this.inventory.keys[parts[1]]=(this.inventory.keys[parts[1]]||0)+1;else if(parts[0]==='item'){this.inventory.items[parts[1]]=(this.inventory.items[parts[1]]||0)+1;this.grantItem(parts[1]);}this.burst(o.x,o.z,'#ffd24a',20,o.y+.8);this.emit('pickup',o,{gives:g});}
 // AI and kinematic behaviors for one object.
 think(o,dt){
  const p=this.player,boss=has(o,'boss')&&this.boss&&this.boss.id===o.id?1+.25*(this.boss.phase-1):1;
  const follow=behavior(o,'follow'),chase=behavior(o,'chase'),flee=behavior(o,'flee'),patrol=behavior(o,'patrol'),wander=behavior(o,'wander');let target=null,speed=0,away=false;
  const dist=p&&o!==p?Math.hypot(p.x-o.x,this.side?0:p.z-o.z):Infinity;
  if(follow&&p&&o!==p){target=p;speed=param(follow,'speed')||1.6;}
  else if(chase&&dist<param(chase,'range')){target=p;speed=param(chase,'speed')*boss;}
  else if(flee&&dist<param(flee,'range')){target=p;speed=param(flee,'speed');away=true;}
  else if(patrol){const points=o.path&&o.path.length?o.path:[{x:o.home.x-1.4,z:o.home.z},{x:o.home.x+1.4,z:o.home.z}];o.target%=points.length;target=points[o.target];speed=param(patrol,'speed')||2;if(Math.hypot(o.x-target.x,o.z-target.z)<.15)o.target=(o.target+1)%points.length;}
  else if(wander){if(!o.wanderTo||Math.hypot(o.x-o.wanderTo.x,o.z-o.wanderTo.z)<.2)o.wanderTo={x:clamp(o.home.x+(this.rng()-.5)*5,this.limits.minX,this.limits.maxX),z:this.side?o.home.z:clamp(o.home.z+(this.rng()-.5)*5,this.limits.minZ,this.limits.maxZ)};target=o.wanderTo;speed=param(wander,'speed')||1.2;}
  if((o.ix||o.iz)&&!has(o,'control')){this.move(o,o.ix*dt,o.iz*dt);const decay=Math.exp(-8*dt);o.ix*=decay;o.iz*=decay;if(Math.abs(o.ix)<.01)o.ix=0;if(Math.abs(o.iz)<.01)o.iz=0;}
  if(target&&o!==p){let dx=target.x-o.x,dz=this.side?0:target.z-o.z;if(away){dx=-dx;dz=-dz;}const d=Math.hypot(dx,dz);if(d>.15||away){const stepLen=away?speed*dt:Math.min(speed*dt,d);this.move(o,dx/(d||1)*stepLen,dz/(d||1)*stepLen);o.angle=Math.atan2(dx,dz);if(dx)o.facing=Math.sign(dx);}}
  const proj=behavior(o,'projectile');
  if(proj&&p&&o!==p&&dist<param(proj,'range')&&o.cooldown<=0&&this.bullets.length<100){const dx=p.x-o.x,dz=this.side?0:p.z-o.z,d=Math.hypot(dx,dz)||1;this.bullets.push({x:o.x+dx/d*.6,z:o.z+dz/d*.6,y:o.y+.6*o.scale,dx:dx/d,dz:dz/d,dy:0,life:3,speed:param(proj,'speed'),from:'enemy'});o.cooldown=param(proj,'cooldown')/boss;this.emit('shoot',o);}
  const mv=behavior(o,'mover');
  if(mv&&!(o.group&&this.groupsOff[o.group])){const dist2=param(mv,'distance'),axis=mv.axis||'x',ox=o.x,oy=o.y,oz=o.z;o.moveS+=o.moveDir*param(mv,'speed')*dt;if(o.moveS>=dist2){o.moveS=dist2;o.moveDir=-1;}else if(o.moveS<=0){o.moveS=0;o.moveDir=1;}
   if(axis==='y')o.y=o.home.y+o.moveS;else if(axis==='z'&&!this.side)o.z=o.home.z+o.moveS;else o.x=o.home.x+o.moveS;
   if(p&&p.carrier===o){p.x=clamp(p.x+o.x-ox,this.limits.minX,this.limits.maxX);p.z=clamp(p.z+o.z-oz,this.limits.minZ,this.limits.maxZ);if(o.y!==oy)p.y+=o.y-oy;}}
  const sp=behavior(o,'spawner');
  if(sp&&!sp.onHit){o.spawnT=(o.spawnT||0)+dt;if(o.spawnT>=param(sp,'every')){o.spawnT=0;this.spawnFrom(o,sp);}}
 }
 // Dog Balls-style merging: two touching objects of the same kind and tier become one, one tier up.
 mergePass(){
  const list=this.objects.filter(o=>!o.removed&&o.mergeTier&&has(o,'merge')&&!(o.mergeCd>this.time));if(list.length<2)return;
  for(let i=0;i<list.length;i++){const a=list[i];if(a.removed)continue;for(let j=i+1;j<list.length;j++){const b=list[j];if(b.removed||b.kind!==a.kind||b.mergeTier!==a.mergeTier)continue;
   if(Math.hypot(a.x-b.x,a.z-b.z)<.5*(a.scale+b.scale)&&Math.abs(a.y-b.y)<.8){
    const mb=behavior(a,'merge'),max=BEHAVIOR_MAX_TIER,mx=(a.x+b.x)/2,mz=(a.z+b.z)/2;
    if(a.mergeTier>=max&&mb.nextKind){
     if(this.spawned>=LIMITS.spawnsPerScene||this.objects.filter(o=>!o.removed).length>=LIMITS.objectsRuntime)continue;
     const n=this.spawn(mb.nextKind,mx,mz,{y:a.y});if(!n)continue;
     b.removed=true;a.removed=true;this.addScore(max+1);this.emit('merge',n,{tier:max+1});this.trigger('collect',{object:a});break;
    }
    b.removed=true;a.x=mx;a.z=mz;
    a.mergeTier=Math.min(max,a.mergeTier+1);mb.tier=a.mergeTier;a.scale=Math.min(3,a.scale*1.15);if(a.kind==='fruit'){a.color=FRUIT_COLORS[a.mergeTier-1]||a.color;a.fruit=MERGE_LADDER[a.mergeTier-1];}a.mergeCd=this.time+.3;
    this.addScore(a.mergeTier);this.burst(a.x,a.z,a.color,16,a.y+.5);this.emit('merge',a,{tier:a.mergeTier});break;}}}
 }
}
const BEHAVIOR_MAX_TIER=MERGE_LADDER.length;
