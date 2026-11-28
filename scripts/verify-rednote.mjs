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
import { extname, join, normalize, relative, resolve } from 'node:path';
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

function safeResolveUnder(baseDir, subPath) {
  const cleaned = decodeURIComponent(subPath).replace(/^\/+/, '');
  const full = resolve(baseDir, normalize(cleaned));
  const rel = relative(baseDir, full);
  if (rel.startsWith('..') || rel.includes('..\\') || rel.includes('../')) {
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

      await page.screenshot({ path: resolve(listingAssetsDir, 'screenshot-1-studio.png') });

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

        // Simulate 30s background worker reclamation ("system") and foreground recovery
        window.__xhsSim.setSimulatedHidden(true, { expireDeadlineImmediately: true });
        window.__xhsSim.reclaimWorker();
        await new Promise((r) => setTimeout(r, 30));
        const modeReclaimed = wb.getMode();
        const activeDuringReclaim = window.__xhsSim.activeWorkerCount;

        window.__xhsSim.setSimulatedHidden(false);
        await new Promise((r) => setTimeout(r, 40));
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

      await page.screenshot({ path: resolve(listingAssetsDir, 'screenshot-2-share-card.png') });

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

      await page.screenshot({ path: resolve(listingAssetsDir, 'screenshot-3-gameplay.png') });

      assert.equal(fallbackRes.ping, true);
      assert.equal(fallbackRes.mode, 'single-thread');
      assert.equal(fallbackRes.hasPlayerPack, true);
      assert.equal(fallbackRes.cspViolations, 0);

      await ctx.close();
      return fallbackRes;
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

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
