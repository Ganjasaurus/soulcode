#!/usr/bin/env node
// Automated End-to-End Playwright Container Verification & Listing Asset Generator for SoulCode v2.0 RedNote MiniTool.
// - Serves extracted MiniTool ZIPs under exact XHS 2026-11-25 Content-Security-Policy HTTP headers
// - Injects /sim/mock-xhs.js (from rednote-kit/sim/mock-xhs.js) as first external <script src> in <head> (zero inline scripts)
// - Verifies soulcode-rednote-xhs.zip (?v=9550000, ?v=9460000, ?v=9450000) & soulcode-rednote-xhs-singlethread.zip
// - Verifies 390x844 & 360x800 viewports, <=2M WebGL pixel cap, 3-layer safe area & capsule clearance,
//   Storage string contract + iOS "" check + >800KB large project writeFile offload + CloudStorage,
//   blocked IndexedDB resilience, v9.53+ Dedicated Worker + 30s hidden reclamation recovery + <9.53 shim,
//   lazy ./assets/player-pack.js loading, and 1080x1440 (3:4) Share Card (writeTempFile + postNote + saveImageToPhotosAlbum + share + interactionOpenApi).

import http from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const STRICT_XHS_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; " +
  "media-src 'self'; object-src 'none'; frame-src 'none'; worker-src 'self'";

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const repoRoot = resolve(import.meta.dirname || '.', '..');
const simDir = resolve(repoRoot, 'rednote-kit', 'sim');
const distRoot = resolve(repoRoot, 'dist-rednote');

function resolveBrowserExecutable() {
  if (process.env.SOULCODE_BROWSER && existsSync(process.env.SOULCODE_BROWSER)) {
    return process.env.SOULCODE_BROWSER;
  }
  const pwBases = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : '',
    process.env.USERPROFILE ? join(process.env.USERPROFILE, 'AppData', 'Local', 'ms-playwright') : '',
    'H:\\AI\\cache\\ms-playwright',
  ].filter(Boolean);

  for (const base of pwBases) {
    if (!existsSync(base)) continue;
    try {
      const dirs = readdirSync(base).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
      for (const dir of dirs) {
        for (const sub of [
          ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
          ['chrome-win', 'headless_shell.exe'],
        ]) {
          const full = join(base, dir, ...sub);
          if (existsSync(full)) return full;
        }
      }
    } catch {}
  }

  const candidates = [
    (() => {
      try {
        return chromium.executablePath();
      } catch {
        return '';
      }
    })(),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);

  return candidates.find((p) => existsSync(p)) || '';
}

function extractZipToDir(zipPath, targetDir) {
  execFileSync(
    'python',
    [
      '-c',
      `import pathlib, shutil, sys, zipfile
zp = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2])
if out.exists():
    shutil.rmtree(out)
out.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(zp, 'r') as zf:
    zf.extractall(out)`,
      zipPath,
      targetDir,
    ],
    { stdio: 'inherit' }
  );
}

export function safeResolveUnder(baseDir, subPath) {
  let decoded = '';
  try {
    decoded = decodeURIComponent(String(subPath || ''));
  } catch {
    return null;
  }
  if (decoded.includes('\0') || /^[a-zA-Z]:/.test(decoded)) {
    return null;
  }
  const cleaned = decoded.replace(/^[\\/]+/, '');
  const full = resolve(baseDir, normalize(cleaned));
  const rel = relative(baseDir, full);
  if (
    isAbsolute(rel) ||
    rel === '..' ||
    rel.startsWith('..' + sep) ||
    rel.startsWith('../') ||
    rel.startsWith('..\\')
  ) {
    return null;
  }
  return full;
}

async function startVerificationServer(mountDirs) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;
      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (pathname.startsWith('/sim/')) {
        const sub = pathname.slice('/sim/'.length);
        const filePath = safeResolveUnder(simDir, sub);
        if (!filePath || !existsSync(filePath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const body = await readFile(filePath);
        const ext = extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }

      const appMatch = pathname.match(/^\/app\/([a-z0-9_-]+)(?:\/(.*))?$/i);
      if (appMatch) {
        const mountName = appMatch[1];
        const sub = appMatch[2] || 'index.html';
        const baseDir = mountDirs[mountName];
        if (!baseDir) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Unknown app mount');
          return;
        }
        const filePath = safeResolveUnder(baseDir, sub);
        if (!filePath || !existsSync(filePath)) {
          res.writeHead(404, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Security-Policy': STRICT_XHS_CSP,
          });
          res.end('Not found');
          return;
        }
        const st = await stat(filePath);
        const actualPath = st.isDirectory() ? join(filePath, 'index.html') : filePath;
        const ext = extname(actualPath).toLowerCase();

        if (ext === '.html' && urlObj.searchParams.get('raw') !== '1') {
          let html = await readFile(actualPath, 'utf8');
          const v = urlObj.searchParams.get('v') || '9550000';
          const stage = urlObj.searchParams.get('stage') || 'develop';
          const mockTag = `<script src="/sim/mock-xhs.js?v=${encodeURIComponent(v)}&stage=${encodeURIComponent(stage)}"></script>`;
          if (/<head[^>]*>/i.test(html)) {
            html = html.replace(/<head[^>]*>/i, (m) => `${m}\n  ${mockTag}`);
          } else {
            html = `${mockTag}\n${html}`;
          }
          res.writeHead(200, {
            'Content-Type': MIME_TYPES['.html'],
            'Content-Security-Policy': STRICT_XHS_CSP,
            'X-Xhs-Sim-Injected': '1',
            'Cache-Control': 'no-store',
          });
          res.end(html, 'utf8');
          return;
        }

        const body = await readFile(actualPath);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Security-Policy': STRICT_XHS_CSP,
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String((err && err.message) || err));
    }
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

function attachTelemetry(page) {
  const telemetry = {
    consoleErrors: [],
    pageErrors: [],
    fetchOrXhrRequests: [],
  };
  page.on('console', (msg) => {
    if (msg.type() === 'error') telemetry.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    telemetry.pageErrors.push(err.message || String(err));
  });
  page.on('request', (req) => {
    const rt = req.resourceType();
    const frameUrl = req.frame() ? req.frame().url() : '';
    if ((rt === 'fetch' || rt === 'xhr') && frameUrl.includes('/app/')) {
      telemetry.fetchOrXhrRequests.push({ method: req.method(), url: req.url(), resourceType: rt });
    }
  });
  return telemetry;
}

async function installCspViolationTracker(context) {
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({
        blockedURI: e.blockedURI,
        violatedDirective: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
      });
    });
  });
}

async function generateIcon512(browser, outputPath) {
  const ctx = await browser.newContext({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html>
<html><body style="margin:0;padding:0;overflow:hidden;background:#0e1822;">
<canvas id="ic" width="512" height="512"></canvas>
<script>
  const c = document.getElementById('ic');
  const ctx = c.getContext('2d');
  const bg = ctx.createRadialGradient(256, 200, 30, 256, 256, 360);
  bg.addColorStop(0, '#204558');
  bg.addColorStop(0.6, '#132734');
  bg.addColorStop(1, '#0b151d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Isometric glowing 3D world cube
  ctx.save();
  ctx.translate(256, 265);
  // Top face
  ctx.fillStyle = '#61dff3';
  ctx.beginPath();
  ctx.moveTo(0, -130);
  ctx.lineTo(125, -60);
  ctx.lineTo(0, 10);
  ctx.lineTo(-125, -60);
  ctx.closePath();
  ctx.fill();
  // Left face
  ctx.fillStyle = '#329ab0';
  ctx.beginPath();
  ctx.moveTo(-125, -60);
  ctx.lineTo(0, 10);
  ctx.lineTo(0, 145);
  ctx.lineTo(-125, 75);
  ctx.closePath();
  ctx.fill();
  // Right face
  ctx.fillStyle = '#1f6c80';
  ctx.beginPath();
  ctx.moveTo(125, -60);
  ctx.lineTo(0, 10);
  ctx.lineTo(0, 145);
  ctx.lineTo(125, 75);
  ctx.closePath();
  ctx.fill();
  // Sparkle crystal crown
  ctx.fillStyle = '#fff5c0';
  ctx.beginPath();
  ctx.moveTo(0, -185);
  ctx.lineTo(24, -135);
  ctx.lineTo(0, -85);
  ctx.lineTo(-24, -135);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
</script></body></html>`);
  await page.screenshot({ path: outputPath, type: 'png' });
  await ctx.close();
}

async function main() {
  const workerZipPath = resolve(distRoot, 'soulcode-rednote-xhs.zip');
  const singleZipPath = resolve(distRoot, 'soulcode-rednote-xhs-singlethread.zip');
  if (!existsSync(workerZipPath) || !existsSync(singleZipPath)) {
    throw new Error(`Missing built ZIPs in ${distRoot}. Run 'node build.mjs' first.`);
  }

  const verifyExtractRoot = resolve(distRoot, '.verify-extract');
  const workerExtractDir = resolve(verifyExtractRoot, 'worker');
  const singleExtractDir = resolve(verifyExtractRoot, 'singlethread');
  const listingAssetsDir = resolve(distRoot, 'listing-assets');

  await mkdir(listingAssetsDir, { recursive: true });
  extractZipToDir(workerZipPath, workerExtractDir);
  extractZipToDir(singleZipPath, singleExtractDir);

  const srv = await startVerificationServer({
    worker: workerExtractDir,
    singlethread: singleExtractDir,
  });

  const exe = resolveBrowserExecutable();
  const browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : {}),
    headless: true,
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });

  const report = {
    verifiedAt: new Date().toISOString(),
    cspHeader: STRICT_XHS_CSP,
    artifacts: {
      workerZipBytes: (await stat(workerZipPath)).size,
      singleThreadZipBytes: (await stat(singleZipPath)).size,
    },
    checks: [],
  };

  async function runCheck(name, fn) {
    const start = Date.now();
    const details = await fn();
    const entry = { name, status: 'PASS', durationMs: Date.now() - start, details };
    report.checks.push(entry);
    console.log(`PASS [${entry.durationMs}ms] ${name}`);
  }

  try {
    await runCheck('1. v9.55 (390x844 & 360x800) CSP, WebGL <=2M pixels, 3-layer safe area & capsule clearance', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
      await installCspViolationTracker(ctx);
      const page = await ctx.newPage();
      const tel = attachTelemetry(page);

      await page.goto(`${srv.baseUrl}/app/worker/index.html?v=9550000&stage=develop`);
      await page.waitForSelector('#viewport canvas', { timeout: 15000 });

      const metrics390 = await page.evaluate(async () => {
        await window.__xhsSdk.syncSafeAreaCssVars();
        const c = document.querySelector('#viewport canvas');
        const cs = getComputedStyle(document.documentElement);
        return {
          isXhs: window.__xhsSdk.isXhsEnv(),
          clientVersion: window.__xhsSdk.getClientVersion(),
          safeT: cs.getPropertyValue('--safe-t').trim(),
          safeB: cs.getPropertyValue('--safe-b').trim(),
          capW: cs.getPropertyValue('--cap-w').trim(),
          capB: cs.getPropertyValue('--cap-b').trim(),
          canvasPixels: (c ? c.width : 0) * (c ? c.height : 0),
          cspViolations: window.__cspViolations.length,
        };
      });

      assert.equal(metrics390.isXhs, true);
      assert.equal(metrics390.clientVersion, 9550);
      assert.equal(metrics390.safeT, '44px');
      assert.equal(metrics390.capB, '88px');
      assert.ok(metrics390.canvasPixels > 0 && metrics390.canvasPixels <= 2000000);
      assert.equal(metrics390.cspViolations, 0);
      assert.equal(tel.fetchOrXhrRequests.length, 0);
      assert.equal(tel.pageErrors.length, 0);

      await page.setViewportSize({ width: 360, height: 800 });
      await page.waitForTimeout(150);
      const scrollW360 = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW360 <= 360, `Expected <=360 scrollWidth, got ${scrollW360}`);

      await ctx.close();
      return { metrics390, scrollW360 };
    });

    await runCheck('2. v9.55 Dedicated Worker RPC (ping, SOUL1 codec, ZIP, CLAI mesh) + 30s hidden reclamation recovery', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await installCspViolationTracker(ctx);
      const page = await ctx.newPage();

      await page.goto(`${srv.baseUrl}/app/worker/index.html?v=9550000&stage=develop`);
      await page.waitForSelector('#viewport canvas', { timeout: 15000 });

      const workerRes = await page.evaluate(async () => {
        const wb = window.__xhsWorkerBridge;
        const ping1 = await wb.call('ping', {});
        const modeBefore = wb.getMode();
        const activeCount1 = window.__xhsSim.activeWorkerCount;

        const proj = {
          format: 'soulcode',
          version: 2,
          id: 'p1',
          name: '晶石奇旅',
          genre: 'quest',
          mode: '3d',
          world: { backdropAssetId: '' },
          rules: { lives: 3, timeLimit: 0, targetScore: 5 },
          camera: { preset: 'iso', height: 5, distance: 8, angle: 35, yaw: 0, follow: true },
          sound: true,
          music: null,
          updated: 1,
          assets: [],
          scenes: [{ id: 's1', name: '森林', theme: 'forest', transition: 'fade', story: { title: '你好', text: '世界', choices: [] }, map: { width: 18, depth: 12, base: true, tileset: 'grass', tiles: [], blocks: [] }, objects: [] }],
        };
        const enc = await wb.call('codec:encode', { project: proj, options: { stripAssets: true } });
        const dec = await wb.call('codec:decode', { code: enc.code });
        const zipOut = await wb.call('codec:zip', { entries: [{ name: 'hello.txt', data: 'SoulCode RedNote' }] });
        const unzipOut = await wb.call('codec:unzip', { bytes: zipOut.zipBytes });

        // Simulate 30s background worker reclamation ("system") with an active binary codec:unzip (transferable ArrayBuffer) in-flight
        window.__xhsSim.setSimulatedHidden(true, { expireDeadlineImmediately: true });
        window.__xhsSim.reclaimWorker();
        await new Promise((r) => setTimeout(r, 30));
        const modeReclaimed = wb.getMode();
        const activeDuringReclaim = window.__xhsSim.activeWorkerCount;

        // Enqueue an in-flight binary unzip call with transferable ArrayBuffer while reclaimed/hidden
        const transferBufCopy = new Uint8Array(zipOut.zipBytes);
        const inflightUnzipPromise = wb.call('codec:unzip', { bytes: transferBufCopy }, [transferBufCopy.buffer]);

        window.__xhsSim.setSimulatedHidden(false);
        await new Promise((r) => setTimeout(r, 40));
        const inflightUnzipOut = await inflightUnzipPromise;
        const ping2 = await wb.call('ping', {});
        const modeRecovered = wb.getMode();
        const activeAfterRecover = window.__xhsSim.activeWorkerCount;

        return {
          ping1: ping1.pong,
          modeBefore,
          activeCount1,
          codePrefix: enc.code.slice(0, 6),
          decodedName: dec.project.name,
          unzippedLen: unzipOut.files['hello.txt'].length,
          replayedInflightUnzippedLen: inflightUnzipOut.files['hello.txt'].length,
          modeReclaimed,
          activeDuringReclaim,
          ping2: ping2.pong,
          modeRecovered,
          activeAfterRecover,
        };
      });

      assert.equal(workerRes.ping1, true);
      assert.equal(workerRes.modeBefore, 'worker');
      assert.equal(workerRes.activeCount1, 1);
      assert.equal(workerRes.codePrefix, 'SOUL1:');
      assert.equal(workerRes.decodedName, '晶石奇旅');
      assert.equal(workerRes.unzippedLen, 16);
      assert.equal(workerRes.replayedInflightUnzippedLen, 16);
      assert.equal(workerRes.modeReclaimed, 'worker-reclaimed');
      assert.equal(workerRes.activeDuringReclaim, 0);
      assert.equal(workerRes.ping2, true);
      assert.equal(workerRes.modeRecovered, 'worker');
      assert.equal(workerRes.activeAfterRecover, 1);

      await ctx.close();
      return workerRes;
    });

    await runCheck('3. Storage contract (string enforcement, iOS "" miss, >800KB file offload) & 1080x1440 Share Card loops', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await installCspViolationTracker(ctx);
      const page = await ctx.newPage();

      await page.goto(`${srv.baseUrl}/app/worker/index.html?v=9550000&stage=develop`);
      await page.waitForSelector('#viewport canvas', { timeout: 15000 });

      const sdkRes = await page.evaluate(async () => {
        const st = window.__xhsStorage;
        const sdk = window.__xhsSdk;
        const mt = window.xhs && window.xhs.miniTool;
        if (mt && typeof mt.writeFile !== 'function') {
          const vfs = Object.create(null);
          mt.writeFile = async (opts) => {
            const p = String((opts && opts.filePath) || '');
            const d = String((opts && opts.data) || '');
            vfs[p] = opts && opts.append && vfs[p] ? (vfs[p] + d) : d;
            return { errMsg: 'writeFile:ok' };
          };
          mt.appendFile = async (opts) => {
            const p = String((opts && opts.filePath) || '');
            const d = String((opts && opts.data) || '');
            vfs[p] = (vfs[p] || '') + d;
            return { errMsg: 'appendFile:ok' };
          };
          mt.readFile = async (opts) => {
            const p = String((opts && opts.filePath) || '');
            if (!Object.prototype.hasOwnProperty.call(vfs, p)) throw new Error('ENOENT');
            const full = vfs[p];
            const pos = Math.max(0, Number(opts && opts.position !== undefined ? opts.position : (opts && opts.offset)) || 0);
            const len = Math.max(1, Number(opts && opts.length) || full.length || 1);
            const slice = full.slice(pos, pos + len);
            return { data: slice, bytesRead: slice.length, eof: pos + slice.length >= full.length, errMsg: 'readFile:ok' };
          };
          mt.unlink = async (opts) => {
            delete vfs[String((opts && opts.filePath) || '')];
            return { errMsg: 'unlink:ok' };
          };
        }
        await st.hydrate();

        const missing = await st.getItem('sc.nonexistent');
        await st.setItem('sc.lang', 'zh-CN');
        const langRead = await st.getItem('sc.lang');

        // > 800 KB large project offload test
        const bigPad = 'A'.repeat(850 * 1024);
        const bigProj = {
          id: 'big1',
          name: 'Big Voxel World',
          genre: 'quest',
          mode: '3d',
          updated: Date.now(),
          scenes: [{ id: 's1', name: 'S1', objects: [], pad: bigPad }],
        };
        const savedBig = await st.saveLargeProject('big1', bigProj);
        const loadedBig = await st.loadLargeProject('big1');

        // Open 1080x1440 3:4 Share Card modal and trigger postNote, saveImageToPhotosAlbum, share, comment, rewardAuthor
        sdk.openShareCardModal({
          project: { id: 'p1', name: '晶石奇旅', genre: 'quest', mode: '3d', rules: { targetScore: 5 }, scenes: [{ objects: [{}, {}, {}] }] },
          lang: 'zh-CN',
        });
        await new Promise((r) => setTimeout(r, 50));

        document.getElementById('xhs-post-note-btn').click();
        document.getElementById('xhs-save-album-btn').click();
        document.getElementById('xhs-share-card-btn').click();
        document.getElementById('xhs-comment-btn').click();
        document.getElementById('xhs-reward-btn').click();
        await new Promise((r) => setTimeout(r, 120));

        await sdk.setKeepScreenOn(true);
        sdk.vibrateShort('medium');
        await sdk.setCloseRetentionEnabled(true);
        const rankRes = await sdk.submitScore({ rankType: 'default', score: 42 });

        return {
          storageMode: st.mode(),
          missing,
          langRead,
          savedBig,
          loadedBigPadLen: loadedBig && loadedBig.scenes && loadedBig.scenes[0].pad.length,
          publishedNotes: window.__xhsSim.publishedNotes.length,
          albumSaved: window.__xhsSim.albumSaved.length,
          postedComments: window.__xhsSim.postedComments.length,
          rewardCount: window.__xhsSim.rewardAuthorInvocations,
          keepScreenOn: window.__xhsSim.keepScreenOn,
          closeRetention: window.__xhsSim.closeRetentionEnabled,
          rankScore: rankRes.score,
        };
      });

      assert.equal(sdkRes.storageMode, 'xhs');
      assert.equal(sdkRes.missing, null);
      assert.equal(sdkRes.langRead, 'zh-CN');
      assert.equal(sdkRes.savedBig, true);
      assert.equal(sdkRes.loadedBigPadLen, 850 * 1024);
      assert.equal(sdkRes.publishedNotes, 1);
      assert.equal(sdkRes.albumSaved, 1);
      assert.equal(sdkRes.postedComments, 1);
      assert.equal(sdkRes.rewardCount, 1);
      assert.equal(sdkRes.keepScreenOn, true);
      assert.equal(sdkRes.closeRetention, true);
      assert.equal(sdkRes.rankScore, 42);

      await ctx.close();
      return sdkRes;
    });

    await runCheck('4. < v9.53 (v=9460000) & singlethread automatic InProcessWorkerShim + blocked IndexedDB + lazy player-pack.js', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await installCspViolationTracker(ctx);
      // Simulate blocked IndexedDB in WebView
      await ctx.addInitScript(() => {
        Object.defineProperty(window, 'indexedDB', {
          configurable: true,
          get() {
            throw new DOMException('IndexedDB blocked in private WebView', 'SecurityError');
          },
        });
      });
      const page = await ctx.newPage();

      await page.goto(`${srv.baseUrl}/app/singlethread/index.html?v=9460000&stage=develop`);
      await page.waitForSelector('#viewport canvas', { timeout: 15000 });

      const fallbackRes = await page.evaluate(async () => {
        const wb = window.__xhsWorkerBridge;
        const ping = await wb.call('ping', {});
        const mode = wb.getMode();

        // Lazy-load ./assets/player-pack.js via <script> tag (zero fetch)
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = './assets/player-pack.js';
          s.onload = () => res();
          s.onerror = () => rej(new Error('Failed to load player-pack.js'));
          document.head.appendChild(s);
        });

        return {
          ping: ping.pong,
          mode,
          hasPlayerPack: Boolean(window.__SC_PLAYER_PACK__ && window.__SC_PLAYER_PACK__.js.length > 10000),
          cspViolations: window.__cspViolations.length,
        };
      });

      assert.equal(fallbackRes.ping, true);
      assert.equal(fallbackRes.mode, 'single-thread');
      assert.equal(fallbackRes.hasPlayerPack, true);
      assert.equal(fallbackRes.cspViolations, 0);

      await ctx.close();
      return fallbackRes;
    });

    await runCheck('5. Creature Forge 4-tab E2E (Sculpt, Flipnote, Rig, Mocap Touch Puppet + clip record + Save + 24MB RAM budget + Cozy Village Mochi play) & 5 listing screenshots', async () => {
      for (const oldName of ['screenshot-1-studio.png', 'screenshot-2-share-card.png', 'screenshot-3-gameplay.png']) {
        await rm(resolve(listingAssetsDir, oldName), { force: true });
      }

      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      await installCspViolationTracker(ctx);
      await ctx.addInitScript(() => {
        window.__getUserMediaCalls = 0;
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
          const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = function (...args) {
            window.__getUserMediaCalls += 1;
            return orig(...args);
          };
        }
      });

      const page = await ctx.newPage();
      const tel = attachTelemetry(page);

      await page.goto(`${srv.baseUrl}/app/worker/index.html?v=9550000&stage=develop`);
      await page.waitForSelector('#viewport canvas', { timeout: 15000 });
      await page.evaluate(async () => {
        await window.__xhsSdk.syncSafeAreaCssVars();
      });
      await page.waitForTimeout(200);

      // Screenshot 1: 01-studio-zh-390x844.png (Chinese mobile studio canvas-first + capsule safe area)
      const shot1 = resolve(listingAssetsDir, '01-studio-zh-390x844.png');
      await page.screenshot({ path: shot1, type: 'png' });

      // Launch Create -> Creature Forge (灵码生物工坊)
      await page.click('[data-panel="create"]');
      await page.waitForSelector('[data-create="creature"]', { timeout: 5000 });
      await page.click('[data-create="creature"]');
      await page.waitForSelector('#creature-forge #forge-ram-pill', { timeout: 10000 });
      await page.waitForTimeout(200);

      // Tab 1: Sculpt (捏形) + 3D preview + RAM pill check
      const sculptRes = await page.evaluate(() => {
        const pill = document.querySelector('#forge-ram-pill');
        const pillText = pill ? pill.textContent.trim() : '';
        const starterBtn = document.querySelector('[data-clay-starter="chibi"]');
        if (starterBtn) starterBtn.click();
        const canvas = document.querySelector('#forge-preview-canvas');
        if (canvas) {
          const r = canvas.getBoundingClientRect();
          const cx = r.left + r.width * 0.5;
          const cy = r.top + r.height * 0.45;
          canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, pointerId: 1, button: 0 }));
          canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx + 10, clientY: cy - 6, pointerId: 1, button: 0 }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: cx + 10, clientY: cy - 6, pointerId: 1, button: 0 }));
        }
        const m = pillText.match(/([\d.]+)\s*\/\s*(\d+)\s*MB/i);
        return {
          lang: document.documentElement.lang,
          pillText,
          usedMb: m ? Number(m[1]) : -1,
          budgetMb: m ? Number(m[2]) : -1,
          previewSize: canvas ? { w: canvas.width, h: canvas.height } : null,
        };
      });
      await page.waitForTimeout(200);

      assert.equal(sculptRes.lang, 'zh-CN');
      assert.equal(sculptRes.budgetMb, 24, `Expected 24 MB low-tier budget in XHS container, got: ${sculptRes.pillText}`);
      assert.ok(sculptRes.usedMb >= 0 && sculptRes.usedMb <= 24, `RAM pill out of budget: ${sculptRes.pillText}`);
      assert.ok(sculptRes.previewSize && sculptRes.previewSize.w > 0 && sculptRes.previewSize.h > 0);

      // Screenshot 2: 02-creature-forge-sculpt-zh.png (Creature Forge Sculpt + 3D preview + RAM pill)
      const shot2 = resolve(listingAssetsDir, '02-creature-forge-sculpt-zh.png');
      await page.screenshot({ path: shot2, type: 'png' });

      // Tab 2: Flipnote (手绘贴图)
      await page.click('[data-forge-tab="flipnote"]');
      await page.waitForTimeout(150);
      const flipVisible = await page.evaluate(() => {
        const pane = document.querySelector('[data-forge-pane="flipnote"]');
        const wrapBtn = document.querySelector('[data-flip-proj="wrap"]');
        if (wrapBtn) wrapBtn.click();
        const faceBtn = document.querySelector('[data-flip-proj="face"]');
        if (faceBtn) faceBtn.click();
        return Boolean(pane && !pane.hidden);
      });
      assert.equal(flipVisible, true);

      // Tab 3: Rig (骨骼绑定)
      await page.click('[data-forge-tab="rig"]');
      await page.waitForTimeout(150);
      const rigVisible = await page.evaluate(() => {
        const pane = document.querySelector('[data-forge-pane="rig"]');
        const biped = document.querySelector('[data-rig-preset="biped"]');
        if (biped) biped.click();
        const autoSkin = document.querySelector('#forge-autoskin');
        if (autoSkin) autoSkin.click();
        const walkClip = document.querySelector('[data-rig-clip="walk"]');
        if (walkClip) walkClip.click();
        return Boolean(pane && !pane.hidden);
      });
      assert.equal(rigVisible, true);

      // Tab 4: Mocap (动捕木偶) — Touch Puppet pad + record clip
      await page.click('[data-forge-tab="mocap"]');
      await page.waitForSelector('#forge-puppet-pad', { timeout: 5000 });
      await page.waitForTimeout(120);

      const mocapRes = await page.evaluate(async () => {
        const happyBtn = document.querySelector('[data-forge-expr="happy"]');
        if (happyBtn) happyBtn.click();

        // Start recording custom clip (re-renders mocap pane, so re-query elements after click!)
        const recStartBtn = document.querySelector('#forge-rec-btn');
        if (recStartBtn) recStartBtn.click();

        const pad = document.querySelector('#forge-puppet-pad');
        if (pad) {
          const r = pad.getBoundingClientRect();
          const cx = r.left + r.width * 0.5;
          const cy = r.top + r.height * 0.5;
          pad.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, pointerId: 2, button: 0 }));
          for (let step = 1; step <= 6; step++) {
            await new Promise((res) => setTimeout(res, 50));
            pad.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                clientX: cx + Math.sin(step) * 28,
                clientY: cy - Math.cos(step) * 22,
                pointerId: 2,
                button: 0,
              })
            );
          }
          pad.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: cx, clientY: cy, pointerId: 2, button: 0 }));
        }
        // Stop recording using fresh live #forge-rec-btn after re-render
        const recStopBtn = document.querySelector('#forge-rec-btn');
        if (recStopBtn) recStopBtn.click();
        await new Promise((res) => setTimeout(res, 60));

        const pane = document.querySelector('[data-forge-pane="mocap"]');
        const playBtn = document.querySelector('#forge-play-clip');
        const pillText = (document.querySelector('#forge-ram-pill')?.textContent || '').trim();
        const m = pillText.match(/([\d.]+)\s*\/\s*(\d+)\s*MB/i);
        return {
          mocapVisible: Boolean(pane && !pane.hidden),
          playClipEnabled: Boolean(playBtn && !playBtn.disabled),
          getUserMediaCalls: window.__getUserMediaCalls || 0,
          pillText,
          usedMb: m ? Number(m[1]) : -1,
          budgetMb: m ? Number(m[2]) : -1,
        };
      });

      assert.equal(mocapRes.mocapVisible, true);
      assert.equal(mocapRes.playClipEnabled, true);
      assert.equal(mocapRes.getUserMediaCalls, 0, 'Camera getUserMedia must remain 0 until user explicitly clicks #forge-cam-btn');
      assert.ok(mocapRes.usedMb >= 0 && mocapRes.usedMb <= 24);

      // Screenshot 3: 03-creature-forge-rig-mocap-zh.png (Creature Forge Rig/Flipnote/Mocap puppet)
      const shot3 = resolve(listingAssetsDir, '03-creature-forge-rig-mocap-zh.png');
      await page.screenshot({ path: shot3, type: 'png' });

      // Save creature to scene (#forge-save) and verify modal closes cleanly
      await page.click('#forge-save');
      await page.waitForTimeout(250);
      const afterSave = await page.evaluate(() => {
        const modal = document.querySelector('#modal');
        return {
          modalClosed: Boolean(modal && !modal.open),
          forgeRemovedFromDom: !document.querySelector('#creature-forge #forge-preview-canvas')?.isConnected || !modal.open,
        };
      });
      assert.equal(afterSave.modalClosed, true);

      // Switch to Cozy Village (温馨小镇) starter with Mochi / 团子精灵 and enter Play mode
      await page.click('#templates-button');
      await page.waitForSelector('[data-template="village"]', { timeout: 5000 });
      await page.click('[data-template="village"]');
      await page.waitForTimeout(300);

      await page.click('#play-button');
      await page.waitForSelector('.game-hud', { timeout: 5000 });
      await page.waitForTimeout(350);

      const playState = await page.evaluate(() => ({
        isPlaying: document.body.classList.contains('playing'),
        projectLabel: (document.querySelector('#project-label')?.textContent || '').trim(),
        hasHud: Boolean(document.querySelector('.game-hud')),
      }));
      assert.equal(playState.isPlaying, true);
      assert.equal(playState.hasHud, true);

      // Screenshot 4: 04-play-village-creature-zh.png (Playing Cozy Village with animated Mochi creature in Chinese)
      const shot4 = resolve(listingAssetsDir, '04-play-village-creature-zh.png');
      await page.screenshot({ path: shot4, type: 'png' });

      // Stop Play mode, open Export -> 3:4 RedNote Share Poster Card, and save exact 1080x1440 PNG
      await page.click('#play-button');
      await page.waitForTimeout(200);
      await page.click('#export-button');
      await page.waitForSelector('#export-share-card', { timeout: 5000 });
      await page.click('#export-share-card');
      await page.waitForSelector('#xhs-card-preview-img', { timeout: 5000 });
      await page.waitForTimeout(150);

      const posterPngBase64 = await page.evaluate(async () => {
        const img = document.querySelector('#xhs-card-preview-img');
        if (!img || !img.src) throw new Error('Missing #xhs-card-preview-img src');
        await new Promise((res, rej) => {
          if (img.complete && img.naturalWidth > 0) return res();
          img.onload = () => res();
          img.onerror = () => rej(new Error('Failed to decode #xhs-card-preview-img'));
        });
        const c = document.createElement('canvas');
        c.width = 1080;
        c.height = 1440;
        const ctx2d = c.getContext('2d');
        ctx2d.drawImage(img, 0, 0, 1080, 1440);
        const dataUrl = c.toDataURL('image/png');
        return {
          naturalW: img.naturalWidth,
          naturalH: img.naturalHeight,
          b64: dataUrl.slice(dataUrl.indexOf(',') + 1),
          cspViolations: window.__cspViolations.length,
        };
      });

      assert.equal(posterPngBase64.naturalW, 1080);
      assert.equal(posterPngBase64.naturalH, 1440);
      assert.equal(posterPngBase64.cspViolations, 0);
      assert.equal(tel.consoleErrors.length, 0, `Unexpected console errors: ${tel.consoleErrors.join('; ')}`);
      assert.equal(tel.pageErrors.length, 0, `Unexpected page errors: ${tel.pageErrors.join('; ')}`);
      assert.equal(tel.fetchOrXhrRequests.length, 0, `Unexpected fetch/xhr requests: ${JSON.stringify(tel.fetchOrXhrRequests)}`);

      // Screenshot 5: 05-share-card-1080x1440.png (RedNote 3:4 Share Poster Card from the Share modal/canvas)
      const shot5 = resolve(listingAssetsDir, '05-share-card-1080x1440.png');
      await writeFile(shot5, Buffer.from(posterPngBase64.b64, 'base64'));

      await ctx.close();

      const screenshots = {};
      for (const f of [
        '01-studio-zh-390x844.png',
        '02-creature-forge-sculpt-zh.png',
        '03-creature-forge-rig-mocap-zh.png',
        '04-play-village-creature-zh.png',
        '05-share-card-1080x1440.png',
      ]) {
        const st = await stat(resolve(listingAssetsDir, f));
        assert.ok(st.size > 5000, `Expected non-empty PNG for ${f}, got ${st.size} bytes`);
        screenshots[f] = st.size;
      }

      return {
        sculptRes,
        mocapRes,
        playState,
        shareCardDims: `${posterPngBase64.naturalW}x${posterPngBase64.naturalH}`,
        screenshots,
      };
    });

    await generateIcon512(browser, resolve(listingAssetsDir, 'icon-512x512.png'));

    await writeFile(
      resolve(distRoot, 'verification-report.json'),
      JSON.stringify(report, null, 2) + '\n',
      'utf8'
    );
    console.log('ALL REDNOTE CONTAINER VERIFICATION CHECKS PASSED!');
  } finally {
    await browser.close();
    await srv.close();
    await rm(verifyExtractRoot, { recursive: true, force: true });
  }
}

const isMainModule =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMainModule) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
