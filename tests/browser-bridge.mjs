import {chromium,expect} from '@playwright/test';

const browser=await chromium.launch({
 headless:true,
 executablePath:process.env.SOULCODE_BROWSER||'/usr/bin/chromium',
 args:process.platform==='linux'?['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']:['--no-sandbox','--ignore-gpu-blocklist'],
});
const ctx=await browser.newContext({viewport:{width:1440,height:960},acceptDownloads:true});
const page=await ctx.newPage();
const errors=[],checks=[];
page.on('pageerror',e=>errors.push(e.message));
const check=async(name,fn)=>{await fn();checks.push(name);console.log('PASS '+name);};

// Minimal valid binary GLB (1 triangle with POSITION, NORMAL, COLOR_0, indices)
function makeTinyGlbBytes(){
 const positions=new Float32Array([0,0,0, 1,0,0, 0,1,0]);
 const normals=new Float32Array([0,0,1, 0,0,1, 0,0,1]);
 const colors=new Float32Array([0.9,0.3,0.2, 0.2,0.8,0.4, 0.2,0.4,0.9]);
 const indices=new Uint16Array([0,1,2,0]); // 4 uint16 = 8 bytes (4-byte aligned)
 const binLen=positions.byteLength+normals.byteLength+colors.byteLength+indices.byteLength;
 const binChunk=new Uint8Array(binLen);
 let off=0;
 for(const arr of [positions,normals,colors,indices]){
  binChunk.set(new Uint8Array(arr.buffer),off);
  off+=arr.byteLength;
 }
 const json=JSON.stringify({
  asset:{version:'2.0',generator:'test'},
  scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
  meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2},indices:3,material:0}]}],
  materials:[{name:'Clay',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:0.79}}],
  accessors:[
   {bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},
   {bufferView:1,componentType:5126,count:3,type:'VEC3'},
   {bufferView:2,componentType:5126,count:3,type:'VEC3'},
   {bufferView:3,componentType:5123,count:3,type:'SCALAR'},
  ],
  bufferViews:[
   {buffer:0,byteOffset:0,byteLength:36,target:34962},
   {buffer:0,byteOffset:36,byteLength:36,target:34962},
   {buffer:0,byteOffset:72,byteLength:36,target:34962},
   {buffer:0,byteOffset:108,byteLength:6,target:34963},
  ],
  buffers:[{byteLength:binLen}],
 });
 const jb=new TextEncoder().encode(json);
 const jPad=(4-(jb.byteLength%4))%4,jLen=jb.byteLength+jPad;
 const total=12+8+jLen+8+binLen;
 const out=new Uint8Array(total),dv=new DataView(out.buffer);
 dv.setUint32(0,0x46546c67,true);dv.setUint32(4,2,true);dv.setUint32(8,total,true);
 dv.setUint32(12,jLen,true);dv.setUint32(16,0x4e4f534a,true);
 out.set(jb,20);for(let i=0;i<jPad;i++)out[20+jb.byteLength+i]=0x20;
 dv.setUint32(20+jLen,binLen,true);dv.setUint32(20+jLen+4,0x004e4942,true);
 out.set(binChunk,28+jLen);
 return [...out];
}

try{
 await page.goto('http://127.0.0.1:4173/');
 await page.waitForSelector('#object-name');

 await check('rf:import model3d spawns 3D model and enables Send to MASQUE',async()=>{
  const glbArr=makeTinyGlbBytes();
  await page.evaluate(arr=>{
   const bytes=new Uint8Array(arr).buffer;
   window.postMessage({
    type:'rf:import',version:1,token:'tok_e2e_glb',from:'clai',to:'soulcode',
    kind:'model3d',role:'prop',name:'clay-bunny.glb',mime:'model/gltf-binary',bytes,
   },window.location.origin);
  },glbArr);
  await expect(page.locator('#object-name')).toHaveValue('clay-bunny');
  await expect(page.locator('#toast')).toContainText('clay-bunny.glb');
  await page.locator('#export-button').click();
  await expect(page.locator('[data-send-model="masque"]')).toBeVisible();
  await expect(page.locator('[data-send-screenshot="fotoe"]')).toBeVisible();
  await expect(page.locator('[data-send-screenshot="ripperclip"]')).toBeVisible();
  await expect(page.locator('[data-send-screenshot="littleloop"]')).toBeVisible();
  await expect(page.locator('[data-send-sprite="masque"]')).toBeVisible();
  await page.locator('#modal-close').click();
 });

 await check('rf:import image backdrop + sprite flat/wall billboards',async()=>{
  const pngB64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
  await page.evaluate(b64=>{
   const bin=atob(b64),u8=new Uint8Array(bin.length);
   for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
   window.postMessage({
    type:'rf:import',version:1,token:'tok_e2e_bg',from:'fotoe',to:'soulcode',
    kind:'image',role:'backdrop',name:'sunset-sky.png',mime:'image/png',bytes:u8.buffer,
   },window.location.origin);
  },pngB64);
  await expect(page.locator('#toast')).toContainText('world backdrop');
  await expect(page.locator('#world-backdrop')).not.toHaveValue('');

  await page.evaluate(b64=>{
   const bin=atob(b64),u8=new Uint8Array(bin.length);
   for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
   window.postMessage({
    type:'rf:import',version:1,token:'tok_e2e_rug',from:'zaypen',to:'soulcode',
    kind:'image',role:'',name:'picnic-rug.png',mime:'image/png',bytes:u8.buffer,
   },window.location.origin);
  },pngB64);
  await expect(page.locator('#object-name')).toHaveValue('picnic-rug.png');
  await page.locator('#sprite-facing').selectOption('flat');
  await expect(page.locator('#sprite-facing')).toHaveValue('flat');
  await page.locator('#sprite-facing').selectOption('wall');
  await expect(page.locator('#sprite-facing')).toHaveValue('wall');
 });

 await check('rf:import audio sets world music and enables audio Send buttons',async()=>{
  const wav=Buffer.alloc(44+800);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);
  wav.write('data',36);wav.writeUInt32LE(800,40);wav.fill(128,44);
  await page.evaluate(arr=>{
   window.postMessage({
    type:'rf:import',version:1,token:'tok_e2e_wav',from:'glyphnote',to:'soulcode',
    kind:'audio',role:'music',name:'loop.wav',mime:'audio/wav',bytes:new Uint8Array(arr).buffer,
   },window.location.origin);
  },[...wav]);
  await expect(page.locator('#toast')).toHaveText('Added song & set as world music!');
  await expect(page.locator('#music-select')).not.toHaveValue('');
  await page.locator('#export-button').click();
  await expect(page.locator('[data-send-audio="glyphnote"]')).toBeVisible();
  await expect(page.locator('[data-send-audio="ripperclip"]')).toBeVisible();
  await expect(page.locator('[data-send-audio="flipbook"]')).toBeVisible();
  await page.locator('#modal-close').click();
 });

 await check('Sprite Studio Import image button fits PNG onto canvas with undo',async()=>{
  await page.locator('#sprite-button').click();
  await expect(page.locator('#pixel-import')).toBeVisible();
  await page.locator('#pixel-import-input').setInputFiles({
   name:'dot-art.png',
   mimeType:'image/png',
   buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=','base64'),
  });
  await expect(page.locator('#pixel-name')).toHaveValue('dot-art');
  const alphaAfter=await page.locator('#pixel-canvas').evaluate(c=>c.getContext('2d').getImageData(16,16,1,1).data[3]);
  expect(alphaAfter).toBe(255);
  await page.locator('#pixel-undo').click();
  const alphaUndo=await page.locator('#pixel-canvas').evaluate(c=>c.getContext('2d').getImageData(16,16,1,1).data[3]);
  expect(alphaUndo).toBe(0);
  await page.locator('#modal-close').click();
 });

 expect(errors).toEqual([]);
 console.log(JSON.stringify({checks,errors}));
}finally{
 await browser.close();
}
