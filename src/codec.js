// SoulCode codec: zero-dependency, Chrome 61 safe (typed arrays only, no APIs newer than ES2017).
// Raw DEFLATE (RFC 1951) encoder/decoder, CRC32, base64url, SOUL1 share codes and a ZIP writer/reader.
import {SHARE_PREFIX,CODEC_LIMITS} from './contracts.js';
import {validateProject} from './model.js';
export {SHARE_PREFIX};
export class CodecError extends Error{constructor(key,params){super(key);this.name='CodecError';this.key=key;this.params=params||{};}}
export const MAX_SHARE_CHARS=CODEC_LIMITS.shareChars;
export const MAX_INFLATE_BYTES=CODEC_LIMITS.inflateBytes;

// ---------- UTF-8 ----------
export function utf8Encode(str){
 str=String(str);
 if(typeof TextEncoder!=='undefined')return new TextEncoder().encode(str);
 const out=[];
 for(let i=0;i<str.length;i++){
  let c=str.charCodeAt(i);
  if(c>=0xd800&&c<0xdc00&&i+1<str.length){const d=str.charCodeAt(i+1);if(d>=0xdc00&&d<0xe000){c=0x10000+((c-0xd800)<<10)+(d-0xdc00);i++;}else c=0xfffd;}
  else if(c>=0xd800&&c<0xe000)c=0xfffd;
  if(c<0x80)out.push(c);else if(c<0x800)out.push(0xc0|c>>6,0x80|c&63);else if(c<0x10000)out.push(0xe0|c>>12,0x80|c>>6&63,0x80|c&63);else out.push(0xf0|c>>18,0x80|c>>12&63,0x80|c>>6&63,0x80|c&63);
 }
 return new Uint8Array(out);
}
export function utf8Decode(u8){
 if(typeof TextDecoder!=='undefined')return new TextDecoder('utf-8').decode(u8);
 let s='',i=0;const parts=[];
 while(i<u8.length){
  const a=u8[i++];let c;
  if(a<0x80)c=a;
  else if(a>=0xc2&&a<0xe0&&i<u8.length)c=(a&31)<<6|u8[i++]&63;
  else if(a>=0xe0&&a<0xf0&&i+1<u8.length){c=(a&15)<<12|(u8[i]&63)<<6|u8[i+1]&63;i+=2;}
  else if(a>=0xf0&&a<0xf5&&i+2<u8.length){c=(a&7)<<18|(u8[i]&63)<<12|(u8[i+1]&63)<<6|u8[i+2]&63;i+=3;}
  else c=0xfffd;
  if(c>0xffff){c-=0x10000;s+=String.fromCharCode(0xd800+(c>>10),0xdc00+(c&1023));}else s+=String.fromCharCode(c);
  if(s.length>8192){parts.push(s);s='';}
 }
 parts.push(s);return parts.join('');
}

// ---------- CRC32 ----------
let CRC_TABLE=null;
export function crc32(u8,crc=0){
 if(!CRC_TABLE){CRC_TABLE=new Int32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^c>>>1:c>>>1;CRC_TABLE[n]=c;}}
 crc=~crc;for(let i=0;i<u8.length;i++)crc=CRC_TABLE[(crc^u8[i])&255]^crc>>>8;return ~crc>>>0;
}

// ---------- base64url ----------
const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
let B64_REV=null;
export function base64UrlEncode(u8){
 const parts=[];let s='';
 for(let i=0;i<u8.length;i+=3){
  const a=u8[i],b=i+1<u8.length?u8[i+1]:0,c=i+2<u8.length?u8[i+2]:0,n=a<<16|b<<8|c;
  s+=B64[n>>18&63]+B64[n>>12&63]+(i+1<u8.length?B64[n>>6&63]:'')+(i+2<u8.length?B64[n&63]:'');
  if(s.length>=8192){parts.push(s);s='';}
 }
 parts.push(s);return parts.join('');
}
export function base64UrlDecode(str){
 if(!B64_REV){B64_REV=new Int16Array(128).fill(-1);for(let i=0;i<64;i++)B64_REV[B64.charCodeAt(i)]=i;B64_REV[43]=62;B64_REV[47]=63;}
 str=String(str).replace(/[=\s]/g,'');
 if(str.length%4===1)throw new CodecError('share.err.corrupt');
 const out=new Uint8Array(Math.floor(str.length*3/4));let o=0,acc=0,bits=0;
 for(let i=0;i<str.length;i++){
  const ch=str.charCodeAt(i),v=ch<128?B64_REV[ch]:-1;if(v<0)throw new CodecError('share.err.corrupt');
  acc=acc<<6|v;bits+=6;if(bits>=8){bits-=8;out[o++]=acc>>bits&255;}
 }
 return out.subarray(0,o);
}

// ---------- DEFLATE tables ----------
const LEN_BASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CL_ORDER=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
let LEN_SYM=null,FIXED_CODE=null,FIXED_BITS=null;
function initEncTables(){
 if(LEN_SYM)return;
 LEN_SYM=new Uint16Array(259);
 for(let s=0;s<29;s++){const top=s===28?258:LEN_BASE[s]+(1<<LEN_EXTRA[s])-1;for(let l=LEN_BASE[s];l<=top&&l<=258;l++)if(!LEN_SYM[l]||s===28)LEN_SYM[l]=s;}
 LEN_SYM[258]=28;
 FIXED_CODE=new Uint16Array(288);FIXED_BITS=new Uint8Array(288);
 const rev=(c,n)=>{let r=0;for(let i=0;i<n;i++){r=r<<1|c&1;c>>=1;}return r;};
 for(let s=0;s<288;s++){
  let code,bits;
  if(s<144){code=0x30+s;bits=8;}else if(s<256){code=0x190+s-144;bits=9;}else if(s<280){code=s-256;bits=7;}else{code=0xc0+s-280;bits=8;}
  FIXED_CODE[s]=rev(code,bits);FIXED_BITS[s]=bits;
 }
}
function distSym(d){let lo=0,hi=29;while(lo<hi){const m=(lo+hi+1)>>1;if(DIST_BASE[m]<=d)lo=m;else hi=m-1;}return lo;}

class BitWriter{
 constructor(size){this.buf=new Uint8Array(Math.max(64,size));this.pos=0;this.acc=0;this.n=0;}
 grow(){const b=new Uint8Array(this.buf.length*2);b.set(this.buf);this.buf=b;}
 bits(v,n){this.acc|=v<<this.n;this.n+=n;while(this.n>=8){if(this.pos>=this.buf.length)this.grow();this.buf[this.pos++]=this.acc&255;this.acc>>>=8;this.n-=8;}}
 align(){if(this.n>0)this.bits(0,8-this.n);}
 bytes(u8){this.align();while(this.pos+u8.length>this.buf.length)this.grow();this.buf.set(u8,this.pos);this.pos+=u8.length;}
 done(){this.align();return this.buf.slice(0,this.pos);}
}

function writeStored(w,data){
 if(!data.length){w.bits(1,1);w.bits(0,2);w.align();w.bytes(new Uint8Array([0,0,255,255]));return;}
 for(let i=0;i<data.length;i+=65535){
  const chunk=data.subarray(i,Math.min(data.length,i+65535)),last=i+65535>=data.length;
  w.bits(last?1:0,1);w.bits(0,2);w.align();
  const n=chunk.length;w.bytes(new Uint8Array([n&255,n>>8,~n&255,(~n>>8)&255]));w.bytes(chunk);
 }
}

// opts.dictionary: preset dictionary (zlib-compatible raw deflate 'dictionary' option) priming the LZ77 window.
export function deflateRaw(input,opts={}){
 const payload=input instanceof Uint8Array?input:utf8Encode(input);
 const level=Math.max(0,Math.min(9,opts.level===undefined?6:opts.level|0));
 if(level===0||payload.length<16){const w=new BitWriter(payload.length+16);writeStored(w,payload);return w.done();}
 const dict=opts.dictionary?(opts.dictionary instanceof Uint8Array?opts.dictionary:utf8Encode(opts.dictionary)).subarray(-32768):null,start=dict?dict.length:0;
 let data=payload;if(dict){data=new Uint8Array(start+payload.length);data.set(dict);data.set(payload,start);}
 initEncTables();
 const maxChain=[0,4,8,16,32,64,128,256,1024,4096][level],WIN=32768,HB=15,HSIZE=1<<HB,HMASK=HSIZE-1;
 const head=new Int32Array(HSIZE).fill(-1),prev=new Int32Array(WIN);
 const w=new BitWriter((data.length>>1)+64);
 w.bits(1,1);w.bits(1,2); // final, fixed Huffman
 const put=s=>w.bits(FIXED_CODE[s],FIXED_BITS[s]);
 const hash=i=>((data[i]<<10)^(data[i+1]<<5)^data[i+2])&HMASK;
 const insert=i=>{if(i+2<data.length){const h=hash(i);prev[i&(WIN-1)]=head[h];head[h]=i;}};
 const n=data.length;let i=0;for(;i<start;i++)insert(i);
 while(i<n){
  let bestLen=0,bestDist=0;
  if(i+2<n){
   let cand=head[hash(i)],chain=maxChain;const limit=Math.min(258,n-i);
   while(cand>=0&&i-cand<=WIN&&chain-->0){
    if(data[cand+bestLen]===data[i+bestLen]&&data[cand]===data[i]){
     let l=0;while(l<limit&&data[cand+l]===data[i+l])l++;
     if(l>bestLen){bestLen=l;bestDist=i-cand;if(l>=limit)break;}
    }
    const nx=prev[cand&(WIN-1)];if(nx>=cand)break;cand=nx;
   }
  }
  if(bestLen>=3){
   const ls=LEN_SYM[bestLen];put(257+ls);if(LEN_EXTRA[ls])w.bits(bestLen-LEN_BASE[ls],LEN_EXTRA[ls]);
   const ds=distSym(bestDist);w.bits(revBits(ds,5),5);if(DIST_EXTRA[ds])w.bits(bestDist-DIST_BASE[ds],DIST_EXTRA[ds]);
   const end=i+bestLen;for(;i<end;i++)insert(i);
  }else{put(data[i]);insert(i);i++;}
 }
 put(256);
 const out=w.done();
 if(out.length>payload.length+5+5*Math.ceil(payload.length/65535)){const s=new BitWriter(payload.length+16);writeStored(s,payload);return s.done();}
 return out;
}
function revBits(c,n){let r=0;for(let i=0;i<n;i++){r=r<<1|c&1;c>>=1;}return r;}

// ---------- INFLATE (stored, fixed and dynamic blocks) ----------
function buildHuff(lengths,off,n){
 const count=new Uint16Array(16),symbol=new Uint16Array(n);
 for(let i=0;i<n;i++)count[lengths[off+i]]++;
 count[0]=0;const offs=new Uint16Array(16);
 for(let i=1;i<16;i++)offs[i]=offs[i-1]+count[i-1];
 for(let i=0;i<n;i++)if(lengths[off+i])symbol[offs[lengths[off+i]]++]=i;
 return {count,symbol};
}
let FIXED_LIT=null,FIXED_DIST=null;
export function inflateRaw(src,opts={}){
 const dict=opts.dictionary?(opts.dictionary instanceof Uint8Array?opts.dictionary:utf8Encode(opts.dictionary)).subarray(-32768):null,base=dict?dict.length:0;
 const limit=opts&&opts.maxOut!==undefined?Math.max(0,Math.floor(Number(opts.maxOut))):MAX_INFLATE_BYTES;
 const maxOut=limit+base;
 let out=new Uint8Array(Math.min(maxOut,Math.max(1024+base,src.length*4+base))),op=base;if(dict)out.set(dict);
 let ip=0,bitbuf=0,bitcnt=0;
 const need=n=>{while(bitcnt<n){if(ip>=src.length)throw new CodecError('share.err.corrupt');bitbuf|=src[ip++]<<bitcnt;bitcnt+=8;}};
 const bits=n=>{if(!n)return 0;need(n);const v=bitbuf&((1<<n)-1);bitbuf>>>=n;bitcnt-=n;return v;};
 const ensure=k=>{if(op+k<=out.length)return;if(op+k>maxOut)throw new CodecError('share.err.tooBig');let len=Math.max(1,out.length);while(len<op+k)len*=2;const b=new Uint8Array(Math.min(maxOut,len));b.set(out.subarray(0,op));out=b;};
 const decode=h=>{let code=0,first=0,index=0;for(let len=1;len<16;len++){code|=bits(1);const c=h.count[len];if(code-c<first)return h.symbol[index+(code-first)];index+=c;first+=c;first<<=1;code<<=1;}throw new CodecError('share.err.corrupt');};
 let last=0;
 do{
  last=bits(1);const type=bits(2);
  if(type===0){
   bitbuf=0;bitcnt=0;if(ip+4>src.length)throw new CodecError('share.err.corrupt');
   const len=src[ip]|src[ip+1]<<8,nlen=src[ip+2]|src[ip+3]<<8;ip+=4;
   if((len^0xffff)!==nlen||ip+len>src.length)throw new CodecError('share.err.corrupt');
   ensure(len);out.set(src.subarray(ip,ip+len),op);op+=len;ip+=len;continue;
  }
  let lit,dist;
  if(type===1){
   if(!FIXED_LIT){const l=new Uint8Array(320);for(let i=0;i<144;i++)l[i]=8;for(let i=144;i<256;i++)l[i]=9;for(let i=256;i<280;i++)l[i]=7;for(let i=280;i<288;i++)l[i]=8;for(let i=288;i<320;i++)l[i]=5;FIXED_LIT=buildHuff(l,0,288);FIXED_DIST=buildHuff(l,288,30);}
   lit=FIXED_LIT;dist=FIXED_DIST;
  }else if(type===2){
   const nlen=bits(5)+257,ndist=bits(5)+1,ncode=bits(4)+4;
   if(nlen>286||ndist>30)throw new CodecError('share.err.corrupt');
   const lengths=new Uint8Array(320);
   for(let i=0;i<ncode;i++)lengths[CL_ORDER[i]]=bits(3);
   const clh=buildHuff(lengths,0,19);const ll=new Uint8Array(nlen+ndist);
   for(let i=0;i<nlen+ndist;){
    const sym=decode(clh);
    if(sym<16)ll[i++]=sym;
    else{let rep=0,val=0;if(sym===16){if(!i)throw new CodecError('share.err.corrupt');val=ll[i-1];rep=3+bits(2);}else if(sym===17)rep=3+bits(3);else rep=11+bits(7);if(i+rep>nlen+ndist)throw new CodecError('share.err.corrupt');while(rep--)ll[i++]=val;}
   }
   if(!ll[256])throw new CodecError('share.err.corrupt');
   lit=buildHuff(ll,0,nlen);dist=buildHuff(ll,nlen,ndist);
  }else throw new CodecError('share.err.corrupt');
  for(;;){
   const sym=decode(lit);
   if(sym<256){ensure(1);out[op++]=sym;}
   else if(sym===256)break;
   else{
    const ls=sym-257;if(ls>=29)throw new CodecError('share.err.corrupt');
    const len=LEN_BASE[ls]+bits(LEN_EXTRA[ls]);const ds=decode(dist);if(ds>=30)throw new CodecError('share.err.corrupt');
    const d=DIST_BASE[ds]+bits(DIST_EXTRA[ds]);if(d>op)throw new CodecError('share.err.corrupt');
    ensure(len);for(let k=0;k<len;k++,op++)out[op]=out[op-d];
   }
  }
 }while(!last);
 return out.slice(base,op);
}

// ---------- SOUL1 share codes ----------
// FROZEN preset dictionary for SOUL1 (changing a single byte breaks every existing code: bump to SOUL2 instead).
// Most frequent fragments sit at the end (shortest LZ77 distances).
export const SOUL1_DICTIONARY=[
 '"weather":"clear","timeOfDay":null,"goal":{"score":null},"logic":[{"id":"","when":{"type":"touch","args":{}},"if":[{"type":"var","args":{"name":"","op":">=","value":1}}],"do":[{"type":"say","args":{"text":""}}],"once":true}],',
 '"vars":[{"name":"","value":0}],"group":"","hp":3,"value":1,"lang":"zh-CN","frames":4,"fps":6,"frameWidth":32,"frameHeight":32,"kind":"voxel","voxel":{"v":1,"s":10,"pal":["#ffffff"],"cells":""},"kind":"song","song":{"v":1,"bpm":120,"inst":"marimba","scale":"majorPent","notes":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"drums":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},',
 '"kind":"image","src":"data:image/png;base64,","width":32,"height":32,"pixelArt":true},"kind":"model","format":"glb","src":"data:model/gltf-binary;base64,","thumb":"data:image/png;base64,',
 '{"type":"melee","enabled":true},{"type":"health","enabled":true,"hp":3},{"type":"key","enabled":true,"color":"gold"},{"type":"door","enabled":true,"color":"gold"},{"type":"merge","enabled":true,"tier":1},{"type":"push","enabled":true},{"type":"chase","enabled":true,"speed":2.4,"range":5},{"type":"fly","enabled":true},',
 '"shape":"slab","tile":"brick"},{"x":0,"y":0,"z":0,"shape":"cube","tile":"grass"},{"x":0,"y":1,"z":0,"shape":"ramp","tile":"stone","rot":1},',
 '"theme":"night","theme":"space","theme":"race","theme":"sand","theme":"dungeon","theme":"sky","theme":"snow","theme":"village","tileset":"stone","tileset":"metal","camera":{"preset":"side","preset":"flat","preset":"third","preset":"first",',
 '"story":{"title":"Hello, explorer!","text":"Your story starts here. What happens next?","choices":[{"text":"Keep exploring","target":"close"}]},"transition":"fade",',
 '"assets":[],"world":{"backdropAssetId":""},"rules":{"lives":3,"timeLimit":0,"targetScore":5},"camera":{"preset":"iso","height":5,"distance":8,"angle":35,"yaw":0,"follow":true},"sound":true,"music":null,"updated":17',
 '"assetId":"","soundId":"","path":[{"x":0,"z":0,"y":0}]},{"type":"wander","enabled":true,"speed":1.2},{"type":"patrol","enabled":true,"speed":2},{"type":"hazard","enabled":true}',
 '{"type":"collect","enabled":true},{"type":"spin","enabled":true,"speed":1.5},{"type":"bounce","enabled":true,"speed":2}]},{"type":"goal","enabled":true},{"type":"particles","enabled":true,"speed":2}]},{"type":"talk","enabled":true}]},{"type":"solid","enabled":true}]},',
 '{"format":"soulcode","version":2,"id":"","name":"","genre":"quest","mode":"3d","scenes":[{"id":"","name":"","theme":"forest","map":{"width":18,"depth":12,"base":true,"tileset":"grass","tiles":[],"blocks":[],"decorated":true},"objects":[',
 '{"id":"","kind":"hero","name":"Orbit","x":0,"z":0,"y":0,"scale":1,"rotation":0,"color":"#41d9f2","visible":true,"billboard":"upright","behaviors":[{"type":"control","enabled":true,"speed":4.2},{"type":"jump","enabled":true,"power":6}]},',
 '{"id":"","kind":"crystal","name":"Crystal","x":0,"z":0,"y":0,"scale":1,"rotation":0,"color":"#50e9e5","visible":true,"billboard":"upright","behaviors":[{"type":"collect","enabled":true},{"type":"spin","enabled":true,"speed":1.5},{"type":"bounce","enabled":true,"speed":2}]},',
 '{"id":"","kind":"tree","name":"Pine tree","x":0,"z":0,"y":0,"scale":1,"rotation":0,"color":"#45b891","visible":true,"billboard":"upright","behaviors":[{"type":"solid","enabled":true}]},{"id":"","kind":"'
].join('');
const DICT_BYTES=()=>SOUL1_DICT_U8||(SOUL1_DICT_U8=utf8Encode(SOUL1_DICTIONARY));
let SOUL1_DICT_U8=null;
export function encodeShareCode(project,opts={}){
 let p=project;
 if(opts.stripAssets&&p&&Array.isArray(p.assets)){p=Object.assign({},p,{assets:[]});}
 const raw=utf8Encode(JSON.stringify(p));
 if(raw.length>MAX_INFLATE_BYTES)throw new CodecError('share.err.tooBig');
 const code=SHARE_PREFIX+base64UrlEncode(deflateRaw(raw,{level:9,dictionary:DICT_BYTES()}))+'.'+('00000000'+crc32(raw).toString(16)).slice(-8);
 if(code.length>MAX_SHARE_CHARS)throw new CodecError('share.err.tooBig');
 return code;
}
export function decodeShareCode(text,opts={}){
 const s=String(text||'').replace(/\s+/g,'');
 const at=s.indexOf(SHARE_PREFIX);
 if(at<0)throw new CodecError('share.err.prefix');
 if(s.length>MAX_SHARE_CHARS)throw new CodecError('share.err.tooBig');
 const body=s.slice(at+SHARE_PREFIX.length),dot=body.lastIndexOf('.');
 if(dot<1||!/^[0-9a-f]{8}$/.test(body.slice(dot+1)))throw new CodecError('share.err.corrupt');
 const maxOut=opts&&opts.maxOut!==undefined?opts.maxOut:MAX_INFLATE_BYTES;
 const raw=inflateRaw(base64UrlDecode(body.slice(0,dot)),{maxOut:maxOut,dictionary:DICT_BYTES()});
 if(crc32(raw)!==parseInt(body.slice(dot+1),16))throw new CodecError('share.err.checksum');
 let parsed;
 try{parsed=JSON.parse(utf8Decode(raw));}catch(e){throw new CodecError('share.err.corrupt');}
 if(opts.raw)return parsed;
 try{return validateProject(parsed);}catch(e){throw new CodecError('share.err.invalid',{message:String(e&&e.message||e)});}
}

// ---------- ZIP ----------
const STORE_EXT=/\.(png|jpe?g|gif|webp|glb|mp3|m4a|ogg|woff2?|zip|gz)$/i;
function dosTime(d){return {time:(d.getHours()<<11|d.getMinutes()<<5|d.getSeconds()>>1)&0xffff,date:((d.getFullYear()-1980)<<9|(d.getMonth()+1)<<5|d.getDate())&0xffff};}
export function zip(entries,opts={}){
 const list=Array.isArray(entries)?entries:[];
 const maxEntries=opts&&opts.maxEntries!==undefined?opts.maxEntries:CODEC_LIMITS.zipEntries;
 const maxBytes=opts&&opts.maxBytes!==undefined?opts.maxBytes:CODEC_LIMITS.zipBytes;
 if(list.length>maxEntries)throw new CodecError('zip.err.tooMany');
 const files=[];let total=0,rawTotal=0;
 for(const e of list){
  const name=utf8Encode(String(e.name).replace(/\\/g,'/').replace(/^\/+/,''));
  const data=e.data instanceof Uint8Array?e.data:utf8Encode(e.data==null?'':e.data);
  rawTotal+=data.length;
  if(rawTotal>maxBytes)throw new CodecError('zip.err.tooBig');
  const store=e.store===true||STORE_EXT.test(e.name)||opts.level===0;
  let body=store?data:deflateRaw(data,{level:opts.level===undefined?6:opts.level}),method=store?0:8;
  if(method===8&&body.length>=data.length){body=data;method=0;}
  const t=dosTime(e.mtime instanceof Date?e.mtime:new Date(1980,0,1));
  files.push({name,data,body,method,crc:crc32(data),t,offset:total});total+=30+name.length+body.length;
 }
 let cdSize=0;for(const f of files)cdSize+=46+f.name.length;
 if(total+cdSize+22>maxBytes)throw new CodecError('zip.err.tooBig');
 const out=new Uint8Array(total+cdSize+22),dv=new DataView(out.buffer);let p=0;
 const u16=v=>{dv.setUint16(p,v,true);p+=2;},u32=v=>{dv.setUint32(p,v>>>0,true);p+=4;};
 for(const f of files){
  u32(0x04034b50);u16(20);u16(0x0800);u16(f.method);u16(f.t.time);u16(f.t.date);u32(f.crc);u32(f.body.length);u32(f.data.length);u16(f.name.length);u16(0);
  out.set(f.name,p);p+=f.name.length;out.set(f.body,p);p+=f.body.length;
 }
 const cdStart=p;
 for(const f of files){
  u32(0x02014b50);u16(20);u16(20);u16(0x0800);u16(f.method);u16(f.t.time);u16(f.t.date);u32(f.crc);u32(f.body.length);u32(f.data.length);u16(f.name.length);u16(0);u16(0);u16(0);u16(0);u32(0);u32(f.offset);
  out.set(f.name,p);p+=f.name.length;
 }
 u32(0x06054b50);u16(0);u16(0);u16(files.length);u16(files.length);u32(cdSize);u32(cdStart);u16(0);
 return out;
}
export function unzip(u8,opts={}){
 const maxEntries=opts&&opts.maxEntries!==undefined?opts.maxEntries:CODEC_LIMITS.zipEntries;
 const maxOut=opts&&opts.maxOut!==undefined?opts.maxOut:CODEC_LIMITS.zipBytes;
 const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
 let e=-1;for(let i=u8.length-22;i>=Math.max(0,u8.length-22-65535);i--)if(dv.getUint32(i,true)===0x06054b50){e=i;break;}
 if(e<0)throw new CodecError('zip.err.corrupt');
 const count=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);
 if(count>maxEntries)throw new CodecError('zip.err.tooMany');
 const result=[];let total=0;
 for(let k=0;k<count;k++){
  if(p+46>u8.length||dv.getUint32(p,true)!==0x02014b50)throw new CodecError('zip.err.corrupt');
  const method=dv.getUint16(p+10,true),crc=dv.getUint32(p+16,true),csize=dv.getUint32(p+20,true),usize=dv.getUint32(p+24,true);
  const nlen=dv.getUint16(p+28,true),xlen=dv.getUint16(p+30,true),clen=dv.getUint16(p+32,true),off=dv.getUint32(p+42,true);
  const name=utf8Decode(u8.subarray(p+46,p+46+nlen));p+=46+nlen+xlen+clen;
  if(off+30>u8.length||dv.getUint32(off,true)!==0x04034b50)throw new CodecError('zip.err.corrupt');
  const start=off+30+dv.getUint16(off+26,true)+dv.getUint16(off+28,true);
  if(start+csize>u8.length)throw new CodecError('zip.err.corrupt');
  if(method===0&&csize!==usize)throw new CodecError('zip.err.corrupt');
  total+=usize;if(total>maxOut)throw new CodecError('zip.err.tooBig');
  const raw=u8.subarray(start,start+csize);
  let data;if(method===0)data=raw.slice();else if(method===8)data=inflateRaw(raw,{maxOut:usize});else throw new CodecError('zip.err.method');
  if(data.length!==usize||crc32(data)!==crc)throw new CodecError('zip.err.checksum');
  if(!/\/$/.test(name))result.push({name,data});
 }
 return result;
}
