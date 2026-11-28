import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {readFileSync} from 'node:fs';
import {deflateRaw,inflateRaw,crc32,utf8Encode,utf8Decode,base64UrlEncode,base64UrlDecode,encodeShareCode,decodeShareCode,zip,unzip,CodecError,SHARE_PREFIX,SOUL1_DICTIONARY} from '../src/codec.js';
import {makeProject} from '../src/model.js';
const rnd=(n,seed=1)=>{const u=new Uint8Array(n);let s=seed;for(let i=0;i<n;i++){s=(s*1103515245+12345)>>>0;u[i]=s>>>24;}return u;};
const samples=()=>[new Uint8Array(0),new Uint8Array([1]),utf8Encode('hello hello hello hello'),utf8Encode('晶石奇旅 🌙 '.repeat(500)),rnd(70000),new Uint8Array(200000).fill(7),readFileSync(new URL('../src/model.js',import.meta.url))];
test('deflateRaw output is standard DEFLATE at every level',()=>{for(const s of samples())for(const level of [0,1,6,9]){const d=deflateRaw(s,{level});assert.deepEqual(new Uint8Array(zlib.inflateRawSync(d)),new Uint8Array(s));assert.deepEqual(inflateRaw(d),new Uint8Array(s));}});
test('inflateRaw decodes zlib dynamic-Huffman streams',()=>{for(const s of samples())for(const level of [1,9])assert.deepEqual(inflateRaw(zlib.deflateRawSync(s,{level})),new Uint8Array(s));});
test('text compresses well',()=>{const src=readFileSync(new URL('../src/simulation.js',import.meta.url));assert.ok(deflateRaw(src).length<src.length*.45);});
test('preset dictionary streams are zlib-compatible and shrink small projects',()=>{const dict=Buffer.from(SOUL1_DICTIONARY,'utf8');const json=utf8Encode(JSON.stringify(makeProject('blank')));const d=deflateRaw(json,{level:9,dictionary:dict});assert.deepEqual(new Uint8Array(zlib.inflateRawSync(d,{dictionary:dict})),json);assert.deepEqual(inflateRaw(zlib.deflateRawSync(json,{dictionary:dict}),{dictionary:dict}),json,'decodes zlib dictionary output');assert.deepEqual(inflateRaw(d,{dictionary:dict}),json);assert.ok(d.length<deflateRaw(json,{level:9}).length/3);assert.ok(!/https?:/.test(SOUL1_DICTIONARY));});
test('crc32, utf8 and base64url match platform implementations',()=>{assert.equal(crc32(utf8Encode('123456789')),0xcbf43926);const str='a€𝄞中\u0000';assert.equal(utf8Decode(utf8Encode(str)),str);for(const n of [0,1,2,3,4,5,100,1000]){const u=rnd(n,n+3);assert.equal(base64UrlEncode(u),Buffer.from(u).toString('base64url'));assert.deepEqual(base64UrlDecode(base64UrlEncode(u)),u);}assert.deepEqual(base64UrlDecode(Buffer.from([250,251,252]).toString('base64')),new Uint8Array([250,251,252]));});
test('SOUL1 share codes round trip through validateProject',()=>{const p=makeProject('quest');p.name='晶石 Quest 🌙';const code=encodeShareCode(p);assert.ok(code.startsWith(SHARE_PREFIX));assert.match(code,/^SOUL1:[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);const back=decodeShareCode('  '+code+'\n');assert.equal(back.version,2);assert.equal(back.name,p.name);assert.equal(back.scenes[0].objects.length,p.scenes[0].objects.length);assert.deepEqual(decodeShareCode(code,{raw:true}),JSON.parse(JSON.stringify(p)));});
test('share codes can strip assets and stay small',()=>{const p=makeProject('blank');p.assets=[{id:'a',kind:'image',src:'data:image/png;base64,'+'A'.repeat(4000)}];const full=encodeShareCode(p),lean=encodeShareCode(p,{stripAssets:true});assert.ok(lean.length<full.length);assert.equal(decodeShareCode(lean).assets.length,0);assert.ok(lean.length<600,'fits on a share poster');});
test('bad share codes throw CodecError with i18n keys and never hang',()=>{const code=encodeShareCode(makeProject('blank'));const key=f=>{try{f();}catch(e){assert.ok(e instanceof CodecError,String(e));return e.key;}return null;};assert.equal(key(()=>decodeShareCode('hello')),'share.err.prefix');assert.equal(key(()=>decodeShareCode(code.slice(0,-1)+(code.endsWith('0')?'1':'0'))),'share.err.checksum');assert.equal(key(()=>decodeShareCode(code.replace('.','x'))),'share.err.corrupt');const junk=SHARE_PREFIX+base64UrlEncode(deflateRaw(utf8Encode('{"format":"nope"}'),{dictionary:SOUL1_DICTIONARY}))+'.'+crc32(utf8Encode('{"format":"nope"}')).toString(16).padStart(8,'0');assert.equal(key(()=>decodeShareCode(junk)),'share.err.invalid');for(let k=0;k<300;k++){const g=rnd(30+k,k);try{inflateRaw(g,{maxOut:1e5});}catch(e){assert.ok(e instanceof CodecError,String(e));}}});
test('decompression bombs are refused',()=>{const bomb=deflateRaw(new Uint8Array(5e6));assert.ok(bomb.length<50000);assert.throws(()=>inflateRaw(bomb,{maxOut:1e6}),e=>e.key==='share.err.tooBig');});
test('zip writer produces archives zlib-compatible readers accept, unzip round trips',()=>{const html='<html>你好</html>'.repeat(200),png=rnd(3000);const z=zip([{name:'index.html',data:html},{name:'assets/a.png',data:png},{name:'empty.txt',data:''}]);const files=unzip(z);assert.deepEqual(files.map(f=>f.name),['index.html','assets/a.png','empty.txt']);assert.equal(utf8Decode(files[0].data),html);assert.deepEqual(files[1].data,png);
 const dv=new DataView(z.buffer,z.byteOffset);assert.equal(dv.getUint32(0,true),0x04034b50);assert.equal(dv.getUint16(8,true),8,'html deflated');const nameLen=dv.getUint16(26,true),csize=dv.getUint32(18,true);assert.equal(utf8Decode(zlib.inflateRawSync(z.subarray(30+nameLen,30+nameLen+csize))),html);const off2=30+nameLen+csize;assert.equal(dv.getUint16(off2+8,true),0,'png stored');
 const bad=z.slice();bad[40]^=255;assert.throws(()=>unzip(bad),CodecError);});
test('codec stays dependency free',()=>{const src=readFileSync(new URL('../src/codec.js',import.meta.url),'utf8');const imports=src.match(/from '([^']+)'/g)||[];assert.deepEqual(imports.sort(),["from './contracts.js'","from './model.js'"]);});
test('zip EOCD cdSize matches actual central directory, caps enforce limits, and unzip validates stored csize & maxOut===0',()=>{
 const z=zip([{name:'a.txt',data:'hello world'.repeat(20)},{name:'b.png',data:rnd(128)}]);
 const dv=new DataView(z.buffer,z.byteOffset,z.byteLength);
 const eocd=z.length-22;
 assert.equal(dv.getUint32(eocd,true),0x06054b50);
 const cdSize=dv.getUint32(eocd+12,true),cdStart=dv.getUint32(eocd+16,true);
 assert.equal(cdStart+cdSize,eocd,'EOCD cdSize must equal exact central directory byte length');
 // Entry count & byte caps before packing
 const tooMany=Array.from({length:201},(_,i)=>({name:`f${i}.txt`,data:'x'}));
 assert.throws(()=>zip(tooMany),e=>e instanceof CodecError&&e.key==='zip.err.tooMany');
 assert.throws(()=>zip([{name:'big.bin',data:new Uint8Array(1000)}],{maxBytes:500}),e=>e instanceof CodecError&&e.key==='zip.err.tooBig');
 // Stored method 0 with mismatched csize !== usize must throw zip.err.corrupt before slicing
 const stored=zip([{name:'x.bin',data:new Uint8Array([1,2,3,4]),store:true}]);
 const sdv=new DataView(stored.buffer,stored.byteOffset,stored.byteLength);
 const cdOff=sdv.getUint32(stored.length-22+16,true);
 sdv.setUint32(cdOff+24,10,true); // inflate usize 4 -> 10 while csize remains 4
 assert.throws(()=>unzip(stored),e=>e instanceof CodecError&&e.key==='zip.err.corrupt');
 // Explicit maxOut === 0 honored in inflateRaw
 const emptyDeflated=deflateRaw(new Uint8Array(0));
 assert.deepEqual(inflateRaw(emptyDeflated,{maxOut:0}),new Uint8Array(0));
 const oneByte=deflateRaw(new Uint8Array([65]));
 assert.throws(()=>inflateRaw(oneByte,{maxOut:0}),e=>e instanceof CodecError&&e.key==='share.err.tooBig');
 // Exact usize bound passed to inflateRaw in unzip (forged smaller usize rejects)
 const deflatedZip=zip([{name:'t.txt',data:'A'.repeat(200)}]);
 const ddv=new DataView(deflatedZip.buffer,deflatedZip.byteOffset,deflatedZip.byteLength);
 const dCdOff=ddv.getUint32(deflatedZip.length-22+16,true);
 ddv.setUint32(dCdOff+24,100,true); // claim usize=100 while stream actually expands to 200
 assert.throws(()=>unzip(deflatedZip),e=>e instanceof CodecError&&e.key==='share.err.tooBig');
});
