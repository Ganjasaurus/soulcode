import {createServer} from 'node:http';
import {existsSync,readdirSync} from 'node:fs';
import {readFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {chromium} from '@playwright/test';

const MIME={
 '.html':'text/html; charset=utf-8',
 '.js':'text/javascript; charset=utf-8',
 '.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8',
 '.json':'application/json; charset=utf-8',
 '.svg':'image/svg+xml',
 '.png':'image/png',
 '.woff2':'font/woff2',
 '.txt':'text/plain; charset=utf-8',
};

function pwBases(){
 return [
  process.env.PLAYWRIGHT_BROWSERS_PATH,
  process.env.LOCALAPPDATA?path.join(process.env.LOCALAPPDATA,'ms-playwright'):'',
  process.env.USERPROFILE?path.join(process.env.USERPROFILE,'AppData','Local','ms-playwright'):'',
  'H:\\AI\\cache\\ms-playwright',
 ].filter(Boolean);
}

function findHeadlessShell(){
 for(const base of pwBases()){
  if(!existsSync(base))continue;
  try{
   const dirs=readdirSync(base).filter(d=>d.startsWith('chromium_headless_shell-')).sort().reverse();
   for(const dir of dirs){
    for(const sub of [
     ['chrome-headless-shell-win64','chrome-headless-shell.exe'],
     ['chrome-win','headless_shell.exe'],
     ['chrome-headless-shell-linux64','chrome-headless-shell'],
     ['chrome-linux','headless_shell'],
    ]){
     const full=path.join(base,dir,...sub);
     if(existsSync(full))return full;
    }
   }
  }catch{}
 }
 return '';
}

function ensurePlaywrightHeadlessShell(){
 let shell=findHeadlessShell();
 if(shell)return shell;
 if(process.platform==='linux'&&existsSync('/usr/bin/chromium'))return '/usr/bin/chromium';
 const cli=path.resolve('node_modules','playwright','cli.js');
 if(existsSync(cli)){
  console.log('Installing Playwright chromium-headless-shell for SwiftShader WebGL...');
  const res=spawnSync(process.execPath,[cli,'install','chromium-headless-shell'],{stdio:'inherit'});
  if(res.status===0){
   shell=findHeadlessShell();
   if(shell)return shell;
  }
 }
 return '';
}

function resolveBrowserExecutable(){
 if(process.env.SOULCODE_BROWSER&&existsSync(process.env.SOULCODE_BROWSER))return process.env.SOULCODE_BROWSER;
 const shell=findHeadlessShell();
 if(shell)return shell;
 const candidates=[
  (()=>{try{return chromium.executablePath();}catch{return '';}})(),
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  process.env.PROGRAMFILES?path.join(process.env.PROGRAMFILES,'Google','Chrome','Application','chrome.exe'):'',
  process.env['PROGRAMFILES(X86)']?path.join(process.env['PROGRAMFILES(X86)'],'Google','Chrome','Application','chrome.exe'):'',
  process.env.LOCALAPPDATA?path.join(process.env.LOCALAPPDATA,'Google','Chrome','Application','chrome.exe'):'',
  process.env['PROGRAMFILES(X86)']?path.join(process.env['PROGRAMFILES(X86)'],'Microsoft','Edge','Application','msedge.exe'):'',
  process.env.PROGRAMFILES?path.join(process.env.PROGRAMFILES,'Microsoft','Edge','Application','msedge.exe'):'',
 ].filter(Boolean);
 const found=candidates.find(p=>existsSync(p));
 if(found)return found;
 return ensurePlaywrightHeadlessShell();
}

async function checkPort(port){
 try{
  const res=await fetch(`http://127.0.0.1:${port}/`,{signal:AbortSignal.timeout(800)});
  if(!res.ok)return 'error:'+res.status;
  const txt=await res.text();
  return txt.includes('Soulcode')?'soulcode':'other:'+txt.slice(0,80).replace(/\s+/g,' ');
 }catch{return 'closed';}
}

async function startStaticServer(rootDir,port){
 const rootLower=(rootDir+path.sep).toLowerCase();
 const server=createServer(async(req,res)=>{
  try{
   const u=new URL(req.url||'/','http://127.0.0.1');
   const rel=decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname);
   const full=path.resolve(rootDir,'.'+rel);
   const fullLower=full.toLowerCase();
   if(fullLower!==rootDir.toLowerCase()&&!fullLower.startsWith(rootLower)){res.writeHead(403);res.end();return;}
   const st=await stat(full);
   const target=st.isDirectory()?path.join(full,'index.html'):full;
   const data=await readFile(target);
   res.writeHead(200,{'Content-Type':MIME[path.extname(target).toLowerCase()]||'application/octet-stream','Cache-Control':'no-store'});
   res.end(data);
  }catch{
   res.writeHead(404);res.end('Not found');
  }
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(port,'127.0.0.1',resolve);
 });
 return server;
}

function runScript(scriptPath,env){
 return new Promise((resolve,reject)=>{
  console.log(`\n--- Running ${scriptPath} ---`);
  const child=spawn(process.execPath,[scriptPath],{stdio:['ignore','pipe','pipe'],env});
  child.stdout.on('data',d=>process.stdout.write(d));
  child.stderr.on('data',d=>process.stdout.write('[stderr] '+d.toString()));
  child.on('exit',code=>code===0?resolve():reject(new Error(`${scriptPath} exited with code ${code}`)));
  child.on('error',reject);
 });
}

const exe=resolveBrowserExecutable();
console.log('Browser executable:',exe||'(not found)');
const env={...process.env,...(exe?{SOULCODE_BROWSER:exe}:{})};
const distDir=path.resolve('dist');
let server=null;
const portState=await checkPort(4173);
console.log('Port 4173 state:',portState);
if(portState==='closed'){
 server=await startStaticServer(distDir,4173);
}
try{
 for(const script of [
  'tests/browser.mjs',
  'tests/browser3d.mjs',
  'tests/browser-world.mjs',
  'tests/browser-renderer.mjs',
  'tests/browser-bridge.mjs',
 ]){
  await runScript(script,env);
 }
}catch(err){
 console.log('BROWSER SUITE ERROR:',err?.stack||err);
 process.exitCode=1;
}finally{
 if(server){
  server.closeAllConnections?.();
  await new Promise(res=>server.close(()=>res()));
 }
 await rm('qa',{recursive:true,force:true});
}
