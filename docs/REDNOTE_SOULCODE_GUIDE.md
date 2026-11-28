# SoulCode v2.0 (`灵码工坊`) → RedNote (`小红书小工具` v9.55) Technical & Publishing Guide

> **Spec Alignment**: Xiaohongshu MiniTool Container Specification **`2026-11-25` (`Client v9.42 – v9.55+`)**  
> **Primary Upload Artifact**: `dist-rednote/soulcode-rednote-xhs.zip` (`784.4 KiB` / `803,220 B` / `0.77 MiB` — `< 39%` of the `2.0 MiB` zero-warning budget)  
> **Backup Zero-Worker Artifact**: `dist-rednote/soulcode-rednote-xhs-singlethread.zip` (`751.6 KiB` / `769,627 B` / `0.73 MiB`)  
> **Debug QR Preview Artifact**: `dist-rednote/soulcode-rednote-xhs-debug.zip` (`784.6 KiB` / `803,419 B`)  
> **4-Stage Audit Status**: **PASS (`0` blockers, `0` errors, `0` warnings across Stages 1, 2, 3 & 4)**

---

## 1. Architecture & Build Pipeline (`build.mjs`)

`node build.mjs` compiles the single unified bilingual (`简体中文` + `English`) SoulCode v2.0 codebase into two targets:

1. **`dist/` (Standard Web Studio + Xbox One + Playwright Suite Target)**:
   - Preserves live `rf-bridge.js` cross-app handoffs, `console-kit.js` Xbox One (`SraKmd`) support, and browser `<a download>` file exports.
   - Emits `dist/app.js`, `dist/player.js`, `dist/worker.js`, `dist/assets/player-pack.js`, and `dist/soulcode-rednote-xhs.zip`.
2. **`dist-rednote/` (RedNote Offline Container Packages)**:
   - **`soulcode-rednote-xhs.zip`** (`unpacked-worker/`): Primary upload with `v9.53+` classic Dedicated Worker (`./worker.js`) + automatic `< v9.53` `InProcessWorkerShim` main-thread fallback.
   - **`soulcode-rednote-xhs-singlethread.zip`** (`unpacked-singlethread/`): Compiled with `__XHS_ALLOW_WORKER__: false` so `esbuild` strips all `new Worker()` constructors.
   - **`soulcode-rednote-xhs-debug.zip`** (`unpacked-debug/`): Includes `./xhs-devtools.js` for real-phone QR preview diagnostics (`env === "develop"`).

### Package Layout Inside `soulcode-rednote-xhs.zip`

| Path in ZIP | Role | Notes |
| :--- | :--- | :--- |
| `./index.html` | Single root HTML entry | `<html lang="zh-CN" class="sl-zh">`, `<script defer src="./app.js">`, zero `<script type="module">`, zero inline scripts/handlers, zero `<form>`, `<button type="button" class="brand">`. |
| `./style.css` | Chrome 61-lowered stylesheet | `#RRGGBBAA`/`#RGBA` converted to `rgba()`, `inset:`/`padding-inline:` expanded, `aspect-ratio` wrapped in `@supports`, `dvh` lowered to `vh`, `-webkit-backdrop-filter` prefixed, `--xhs-nav-offset: 56px` top chrome clearance. |
| `./app.js` | Main Studio & Runtime IIFE | Compiled with `target: ['es2017', 'chrome61']`, `format: 'iife'`, `define: { globalThis: 'self' }`, `inject: ['src/xhs-polyfills.js']`, Three.js `fetch()`/`w3.org` sanitizer, and RedNote sandbox aliases (`xhs-console-stub.js`, `xhs-rf-stub.js`, `xhs-export-stub.js`). |
| `./worker.js` | Classic Dedicated Worker IIFE | Offloads `.clai` marching-tetrahedra meshing (`clai:mesh`), `SOUL1:` DEFLATE share codes (`codec:encode`/`codec:decode`), and pure-JS ZIP packaging (`codec:zip`/`codec:unzip`). |
| `./favicon.svg` | Studio emblem icon | Clean local SVG without external URLs. |
| `./assets/dm-sans.woff2` | UI webfont (`37 KB`) | Placed in `./assets/` for XHS `v9.53.3+` main-bundle offloading. |
| `./assets/player-pack.js` | Lazy Standalone Player Pack | Registers `self.__SC_PLAYER_PACK__ = { version: 2, js: <JSON.stringify(playerIife)> }`. Loaded lazily via `<script src="./assets/player-pack.js">` on export (zero `fetch()`, zero Base64 warnings). |
| `./assets/credits.json` | Open-source attributions | Replaces `.txt` license files (`.txt` is outside XHS's 12-extension whitelist). |

---

## 2. Authoritative `window.xhs.miniTool` v9.55 Integration

- **3-Layer Safe Area & Capsule Clearance (`src/xhs-sdk.js` & `src/xhs-overrides.css`)**:
  - **Layer 1 (CSS Baseline)**: `--xhs-nav-offset: 56px`, `--safe-t`, `--safe-b`, `--cap-w: 108px`, `--cap-b: calc(var(--safe-t) + var(--xhs-nav-offset))`, `--content-top: var(--cap-b)`.
  - **Layer 2 (Sync Boot)**: Reads `window.xhs.launchOptions.miniToolEnv.windowInfo` before first paint.
  - **Layer 3 (Async `v9.49+` `getWindowInfo()`)**: Measures `menuButtons.capsule` (`v9.55+` `84×32` at `{top:48, right:W-12, bottom:80}`) or `< v9.55` `menuButtons.{back,me,share}` and sets `--cap-b = Math.max(safeArea.top, maxButtonBottom) + 8 + 'px'` (`88px` on standard iPhone viewports) without double-adding `statusBarHeight`.
- **Storage & Large Project Offload (`src/xhs-storage.js`)**:
  - Strictly passes `JSON.stringify(value)` string data to `setStorage({ key, data })` and treats `res.data === "" || res.data == null` on `getStorage({ key })` as `null` (iOS WKWebView empty-string behavior).
  - Never falls back to `localStorage` on `>= 9460` container errors.
  - Offloads large projects (`> 800 KB` with custom 3D `.glb`/`.clai`/sprites/audio) via `writeFile` / `readFile` / `unlink` under `userDataPath` while storing a lightweight pointer in `setStorage`.
  - Integrates `CloudStorage` (`addCloudStorage`, `updateCloudStorage`, `queryCloudStorage`, `removeCloudStorage`) on `v9.53+`.
- **Dedicated Worker Lifecycle & 30s Reclamation Recovery (`src/xhs-worker-bridge.js`)**:
  - Spawns `new Worker('./worker.js')` (single dot-relative string argument, classic IIFE) on `v9.53+` (`clientVersion >= 9530`).
  - Always invokes `w.offTerminate()` + `w.terminate()` on errors or cleanup to free the 1-worker quota slot.
  - Blocks `postMessage` while `document.visibilityState === 'hidden'`; when `w.onTerminate('system')` fires after 30s hidden, automatically respawns `./worker.js` and replays in-flight RPCs on `visibilitychange -> 'visible'`.
- **`1080×1440` (`3:4`) Share Card & Viral Loops (`src/xhs-share-card.js`)**:
  - Calls `renderer.captureFrame()` synchronously to capture a non-black WebGL/2D frame, composites a `1080×1440` (`3:4`) bilingual poster + `SOUL1:` game code, writes via `writeTempFile({ data }) -> { filePath }`, and drives:
    1. `postNote` (`title <= 20`, `content <= 1000`, `pageType: 'photo_publish'`)
    2. `saveImageToPhotosAlbum` (`v9.42+`)
    3. `share` (`type: 'image' | 'card'`, `v9.53+`)
    4. `interactionOpenApi` (`action: 'post_comment'`, `media_bean`, `miniToolSnapshotInfo`, `v9.49+`)
    5. `rewardAuthor` & `setCloseRetentionEnabled` (`v9.53.3+`)
  - Zero sunset `followAuthor` / `getFollowStatus` (shut down `2026-11-30`), zero removed `openRedPage`, and zero undocumented `*Sync` calls.
- **Creature Forge (`灵码生物工坊`) & `MemoryManager` Low-RAM (`24 MiB`) Tiering (`src/memory-manager.js`, `src/forge/creature-forge.js`)**:
  - **Automatic `24 MiB` (`low`) Tier inside RedNote**: `MemoryManager` detects `getPlatform().sdk.isXhsEnv()` (or `navigator.deviceMemory <= 4`) and locks the GPU/RAM budget to `low` (`24 MiB`, surfaced live in `#forge-ram-pill` as `内存 0.4 / 24 MB`), capping Creature Forge SDF sculpt grids to `24³`, max triangle density to `4,000` triangles, and active creature instances per scene to `12`.
  - **Refcounted LRU Eviction & Modal Teardown**: Every geometry, texture, and preview buffer is registered via `memoryManager.acquire(key, kind, bytes, disposeFn)` and released via `memoryManager.release(key)`. Closing Creature Forge (`#forge-save` or `#forge-close`) immediately disposes the temporary preview WebGL context, geometries, and materials and calls `evictUnpinned()`.
  - **`visibilitychange` Background Reclaim**: When the RedNote container transitions to `document.visibilityState === 'hidden'`, `MemoryManager` automatically calls `evictUnpinned()` to purge unpinned GPU/mesh caches alongside the 30-second Worker hibernation flow.
  - **Opt-In Camera Mocap & Touch/Gyro Puppet Fallback**: Creature Forge's 4th tab (`动捕木偶`) provides an always-available **Touch & Gyro Puppet Pad (`#forge-puppet-pad`)** + 4-second clip recorder (`#forge-rec-btn`) that requires zero permissions. Optional 100% on-device `80×60` selfie motion capture (`navigator.mediaDevices.getUserMedia`) is **never** invoked on load—it only runs if the user explicitly taps `开启摄像头动捕` (`#forge-cam-btn`), and gracefully falls back to the Touch/Gyro Puppet Pad if camera permission is declined or unavailable.

---

## 3. Commands to Build, Audit & Verify

```powershell
# 1. Build Web Studio (dist/) and all 3 RedNote MiniTool ZIPs (dist-rednote/)
node build.mjs

# 2. Run the 4-stage RedNote static & Chrome 61 auditor (0 blockers, 0 errors, 0 warnings)
python rednote-kit/audit-rednote.py --dir dist-rednote/unpacked-worker --zip dist-rednote/soulcode-rednote-xhs.zip --allow-worker
python rednote-kit/audit-rednote.py --dir dist-rednote/unpacked-singlethread --zip dist-rednote/soulcode-rednote-xhs-singlethread.zip --no-worker

# 3. Run unit & platform tests (297 / 297 passing)
npm test

# 4. Run end-to-end Playwright container verification (strict CSP, WebGL, Worker 30s reclaim, Storage, Creature Forge 4-tab E2E, Share Card) & generate listing-assets/
node scripts/verify-rednote.mjs
```

---

## 4. Upload Copy-Paste Metadata & Listing Assets (`Builder Hub -> 小工具`)

- **Portal**: `https://creator.xiaohongshu.com/new/red-app` (log in via **XHS Mobile App QR scan**)
- **Name (`小工具名称`, `<= 14` chars)**: `灵码3D创想工坊` (`8` chars)
- **Slogan (`一句话简介`, `<= 14` chars)**: `零代码搭3D小世界即刻畅玩` (`13` chars)
- **Category (`类目`)**: `休闲玩法` (or `创意工具`)
- **Permissions (`权限声明`)**:
  - **All 4 Declarations for This Full-Feature Build**:
    1. **`本地存储` (Local Storage)**: Saves projects, user language choice, high scores, and `userDataPath` large-project chunks (`src/xhs-storage.js`).
    2. **`相册` (Photo Album)**: Saves exported `1080×1440` RedNote posters and game files via `saveImageToPhotosAlbum` / `saveFile` (`src/xhs-share-card.js`, `src/xhs-sdk.js`).
    3. **`摄像头` (Camera)**: Used ONLY if the user explicitly taps **"开启摄像头动捕" (Start Camera Mocap)** inside Creature Forge (`src/forge/creature-forge.js` `#forge-cam-btn`). Never requested on startup; stops automatically when leaving the tab, closing the modal, or hiding the app; and falls back cleanly to the Touch & Gyro Puppet Pad (`#forge-puppet-pad`) if declined. *(Note: because `getUserMedia` is present in this full build, RedNote static review scans can require declaring **`摄像头`** even though it is opt-in; ask for a zero-camera build variant if you want Camera removed completely.)*
    4. **`用户信息` (User Info / Nickname & Avatar)**: Used for RedNote MiniTool leaderboard profile rows (`submitScore` / `getRankList` / `getMyRank` on win screens in `src/xhs-sdk.js`). If declined or unavailable, scores stay local (`You`) without errors.
- **Generated Listing Assets (`dist-rednote/listing-assets/`)**:
  1. `01-studio-zh-390x844.png` (`390×844` — Chinese mobile studio canvas-first + `v9.55` capsule safe-area clearance)
  2. `02-creature-forge-sculpt-zh.png` (`390×844` — Creature Forge `灵码生物工坊` Sculpt tab + 3D preview + `24 MB` low-RAM tier pill)
  3. `03-creature-forge-rig-mocap-zh.png` (`390×844` — Creature Forge Rig/Flipnote/Mocap Touch Puppet pad + recorded clip)
  4. `04-play-village-creature-zh.png` (`390×844` — Playing Cozy Village `治愈小镇` with animated **Mochi / 团子精灵** creature in Chinese)
  5. `05-share-card-1080x1440.png` (`1080×1440` — RedNote `3:4` Share Poster Card)
  6. `icon-512x512.png` (`512×512` — Square MiniTool listing icon)
