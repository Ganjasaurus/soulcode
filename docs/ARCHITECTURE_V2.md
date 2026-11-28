# SoulCode v2.0 — Master System Architecture & RedNote v9.55 Specification

> **Branch**: `v2-rednote` (`C:\Cluster\repos\soulcode`)  
> **Canonical Frozen Contracts**: `src/contracts.js`  
> **Target Platforms**: Modern Desktop/Mobile Web, Original Xbox One Edge (`SraKmd` GPU), iOS `WKWebView`, Android System WebView / Chrome 61 (`ES2017`), and Xiaohongshu / RedNote MiniTool Container (`小红书小工具` Builder Hub `v9.42–v9.55+`, `2026-11-25` specification).

---

## 1. Executive Vision & Architectural Consensus

SoulCode v2.0 upgrades SoulCode from a charming 6-template prototype into a deep, friction-free, **single-codebase bilingual (`简体中文` + `English`) 2D/3D game studio** engineered simultaneously for desktop browsers, Xbox One controllers, mobile touchscreens, and RedNote's strict offline MiniTool container.

Synthesizing consensus across all five slice architects (`engine-opus`, `render-neon`, `studios-carbon`, `ui-sonnet`, `rednote-argon`) and two rounds of AgentHub Roundtable review (`Astra Max 6.2`, `ChatGPT Max`, `Neon XHigh`, `Carbon High`), six core decisions govern every module:

1. **Main-Thread 60 FPS Simulation, Stateless RPC Worker (`./worker.js`)**:
   `Simulation` and project saves run deterministically on the main thread so `Renderer` reads state with zero 1-frame postMessage lag and zero data-loss risk when RedNote reclaims background Workers after 30 seconds hidden. The v9.53+ classic Dedicated Worker (`./worker.js`, with automatic `< v9.53` `InProcessWorkerShim` fallback) is strictly a stateless CPU crunch pool (`clai:mesh`, `codec:encode/decode`, `codec:zip/unzip`).
2. **Additive, Sparse Schema v2 (`version: 2`) with Lossless v1 Migration**:
   `validateProject()` accepts both `version: 1` and `version: 2` and always returns normalized `version: 2`. Optional v2 fields (`world` physics overrides, `scene.goal`, `scene.logic`, `project.vars`) stay sparse when at default values so `makeProject('blank').world` remains `{ backdropAssetId: '' }` and all 40 baseline Node tests + `.clai`/`.glb`/`.obj` + `rf-bridge` stay 100% green.
3. **Planetfolk Canvas-First Progressive Disclosure ("Rule of 3–5")**:
   Full-bleed `#viewport` (`position: fixed; top/right/bottom/left: 0`) framed by edge-hugging `rgba()` glass pills that clear RedNote's top-right capsule (`--cap-w`, `--cap-b`) by `>= 8px`. Beginners play and remix in `< 30s` via Behavior Chips and a 5-tab dock (`Place | Terrain | Logic | Create | World`); power creators step cleanly into Visual `When / If / Do` Cards, bidirectional `SoulScript`, 1–8 frame Sprite Animation, `10×10×10` Voxel Kitbashing, and a `16×8` Beat & Melody Sequencer in 1–2 taps.
4. **Zero-`fetch()` Lazy Player-Pack (`./assets/player-pack.js`) & `<= 2.0 MiB` RedNote ZIP**:
   Standalone HTML and creator MiniTool ZIP exports load `<script src="./assets/player-pack.js">`, which registers `self.__SC_PLAYER_PACK__ = { version: 2, js: <JSON.stringify(playerIife)> }`. Plain JS string escaping (never Base64!) avoids Stage 1 `RAW_LARGE_BASE64_RE` warnings (`> 100 KiB`), compresses ~75% inside Deflate ZIP (`~190 KiB`), and sits under `./assets/` so XHS `v9.53.3+` strips it from the initial boot download—keeping `soulcode-rednote-xhs.zip` near **~530–650 KiB** (`< 35%` of the `2.0 MiB` zero-warning ceiling).
5. **Dual Build Targets from One Unified Bilingual Source (`node build.mjs`)**:
   - `dist/`: Standard Web + Xbox + Playwright suite target (retains live `rf-bridge.js`, `console-kit.js`, and `<a download>` via `src/export-file.js`).
   - `dist-rednote/`: RedNote MiniTool packages (`soulcode-rednote-xhs.zip`, `soulcode-rednote-xhs-singlethread.zip`, `soulcode-rednote-xhs-debug.zip`), compiled with `--target=es2017,chrome61`, `format: 'iife'`, `define: { globalThis: 'self' }`, `inject: ['src/xhs-polyfills.js']`, Three.js URL/fetch sanitizer, and RedNote module aliases (`xhs-rf-stub.js`, `xhs-console-stub.js`, `xhs-export-stub.js`) so all 4 stages of `rednote-kit/audit-rednote.py` pass with **0 blockers, 0 errors, and 0 warnings**.
6. **Zero Cross-Worktree Collisions**:
   `src/contracts.js` is committed on `v2-rednote` prior to branching and provides frozen enums plus DI registries (`registerPlatform`/`getPlatform`, `registerSoundPlayerFactory`/`createRegisteredSoundPlayer`, `registerStarters`/`getRegisteredStarters`) so all five worktrees compile and pass `npm test` independently before merge.

---

## 2. Parallel Worktree File Ownership Matrix

Each worktree under `C:\Cluster\repos\soulcode-wt\<slice>` owns strictly disjoint files. **Never edit a file owned by another worktree.**

| Worktree | Architect | Owned Production Files | Owned Test & Script Files |
| :--- | :--- | :--- | :--- |
| **`v2-rednote` (base)** | `carbon-lead` | `src/contracts.js`, `docs/ARCHITECTURE_V2.md` | Baseline `npm test` verification |
| **`engine`** | `engine-opus` | `src/model.js`, `src/terrain.js`, `src/simulation.js`, `src/logic.js`, `src/soulscript.js`, `src/codec.js`, `src/i18n/logic.js` | `tests/engine-*.test.mjs` *(keep `tests/simulation.test.mjs`, `tests/world.test.mjs`, `tests/bridge-models.test.mjs` green)* |
| **`render`** | `render-neon` | `src/renderer.js`, `src/models3d.js`, `src/sky.js`, `src/vfx.js`, `src/runtime.js`, `src/standalone.js`, `src/clai-loader.js`, `src/console-kit.js`, `src/i18n/render.js` | `tests/runtime-input.test.mjs`, `tests/renderer-v2.test.mjs` *(keep `tests/renderer-harness.js` & `tests/browser-renderer.mjs` green)* |
| **`studios`** | `studios-carbon` | `src/audio-synth.js`, `src/sprite-studio.js`, `src/pixels.js`, `src/voxel-studio.js`, `src/art.js`, `src/starters.js`, `src/i18n/studios.js` | `tests/studios-*.test.mjs` |
| **`ui`** | `ui-sonnet` | `src/app.js`, `src/workbench.js`, `src/storage.js`, `src/export-file.js`, `src/i18n.js`, `src/i18n/ui.js`, `src/ui/{dock,sheet,inspector,wheel,logic-editor,pills,toast,pack-loader}.js`, `dist/index.html`, `dist/style.css` | `tests/ui-*.test.mjs` *(keep all 5 `tests/browser*.mjs` E2E suites unmodified & green)* |
| **`rednote`** | `rednote-argon` | `build.mjs`, `src/xhs-polyfills.js`, `src/xhs-sdk.js`, `src/xhs-storage.js`, `src/xhs-worker-bridge.js`, `src/worker.js`, `src/xhs-share-card.js`, `src/xhs-console-stub.js`, `src/xhs-rf-stub.js`, `src/xhs-export-stub.js`, `src/xhs-overrides.css`, `src/i18n/rednote.js` | `scripts/verify-rednote.mjs`, `tests/rednote-*.test.mjs` |

> **Untouched Shared Modules**: `src/rf-bridge.js` and `tests/rf-origin.test.mjs` remain unmodified in `src/` so cross-app RetroFleshed imports/exports stay intact on Web.

---

## 3. Six Audited v1 Bug Fixes (Mandatory Regression Gates)

| Audit ID | Bug Summary | Owner | Architectural Fix |
| :--- | :--- | :--- | :--- |
| **P0 (#1)** | Idle connected gamepad overwrites `this.input` booleans every frame, breaking keyboard & touch (`runtime.js:36`). | `render` | `GameSession` maintains 4 separate state maps (`keyInput`, `touchInput`, `padInput` with `0.25` deadzone, `gyroInput`) and OR-merges per action each frame (`mergeInput()`). Track `lastInputSource` strictly for HUD prompt hints—never let an idle or slightly drifting stick cancel held keys or touch! |
| **P1 (#2)** | Gamepad softlocks on story/win/lose `.game-overlay` cards (`The Moon Door` frame 1), lacks `Menu` pause, and lacks right-stick vertical pitch (`runtime.js:31-36`). | `render` | `showCard()` auto-focuses primary `<button>`; D-pad/left-stick cycles choices, `A` confirms, `B` triggers secondary/close; `Menu` (`buttons[9]`) toggles Pause Card (`Resume / Restart / Back`); Right Stick `axes[2]`/`axes[3]` drives yaw + `cameraPitch` clamped `[-1.2, 1.2]`. |
| **P1 (#3)** | Xbox One `SraKmd` detection, `contextmenu` blocking Edge `☰` (`Use game controls`), and `<a download>` failing silently on Xbox/WebView. | `render` + `ui` + `rednote` | `Renderer` uses `isConsole()` + `CONSOLE_TIER` (`antialias: false`, `shadows: false` + VFX blob shadows, `pixelRatio: 1`). Viewport/dock `contextmenu` checks `if (!allowContextMenu()) e.preventDefault()` so Xbox Edge `☰` always works. Browser `<a download>` is isolated in `src/export-file.js`; on Xbox (`isConsole()`) or RedNote (`isXhsEnv()`), export opens selectable `SOUL1:` code / Share Card / `xhsSdk.exportFile` without false download toasts. |
| **P1 (#4)** | Blocked/unavailable `indexedDB` causes `saveNow()` to return `false` or hang `init()`, trapping *Templates* and *Import* (`app.js:25,86,169`). | `ui` | `storage.js` wraps IndexedDB open in a `1500ms` timeout + `onblocked` + `try/catch` cascading cleanly to `xhs` -> `localStorage` -> `memory`. `init()` boots UI synchronously first and hydrates storage in background; *Templates* and *Import* never gate on `saveNow()`. |
| **P2 (#12)** | Cumulative `sim.score` unlocks Scene 2's portal immediately in *Crystal Quest* at `0/3` Scene 2 crystals (`simulation.js:40`). | `engine` | `sim.score` remains cumulative for HUD & v1 score tests, while `sim.sceneScore = sim.score - sim.sceneStart` is checked against `sim.sceneGoal = scene.goal?.score ?? Math.min(rules.targetScore, collectiblesInScene)` when `rules.scoreMode !== 'global'`. `sim.goalRemaining()` drives portal lock prompts. |
| **P3 (#20)** | Standalone `#mute-game` resets audio on restart while still reading `"Sound off"`, and `Renderer` has no `webglcontextlost` recovery (`standalone.js:6-9`, `renderer.js:178`). | `render` | `standalone.js` lifts `muted` state above `start()`, passes `{ muted }` to `GameSession`, and syncs `#mute-game` text & `aria-pressed`. `Renderer` wires `watchContext(canvas, { onLost, onRestored })` to pause GL, re-upload GPU resources on restore, or swap to a fresh 2D `<canvas>` after repeated/4s-unrecovered loss. |

---

## 4. Schema v2 (`version: 2`) & Migration Contract (`engine`)

`validateProject(raw)` accepts `version: 1` or `version: 2`, migrates v1 projects cleanly without mutating `raw`, clamps/filters invalid items, and returns a valid `version: 2` project:

```js
{
  format: 'soulcode',
  version: 2,
  id: 'ab12cd34',
  name: 'Crystal Quest',
  genre: 'quest',                 // One of STARTER_IDS (10)
  mode: '3d',                     // '2d' | '3d' (synced with camera.preset)
  lang: 'en',                     // Optional authoring locale ('en' | 'zh-CN')
  world: {
    backdropAssetId: '',          // SPARSE DEFAULT: keep exact { backdropAssetId: '' } unless customized!
    // Optional overrides (persisted only when non-default):
    // gravity: 16, coyote: 0.1, jumpBuffer: 0.12, gyro: false
  },
  rules: {
    lives: 3,                     // 1..10
    timeLimit: 0,                 // 0..600s
    targetScore: 5,               // 0..100
    scoreMode: 'scene',           // Optional: 'scene' (default) | 'global'
  },
  vars: [                         // Optional (omitted or [] when empty; <= 32 entries)
    // { name: 'coins', value: 0 }
  ],
  camera: { preset: 'iso', height: 5, distance: 8, angle: 35, yaw: 0, follow: true },
  sound: true,
  music: null,                    // null | 'theme:<id>' | songAssetId | audioAssetId
  updated: 1764340000000,
  assets: [
    // 1. Image / Animated Sprite Strip (1..8 frames horizontal PNG):
    // { id, name, kind: 'image', src: 'data:image/png;base64,...', width, height, pixelArt: true, frames?: 1..8, fps?: 1..24, frameWidth?: W, frameHeight?: H }
    // 2. 3D Model (.glb/.gltf/.obj; .clai converted to GLB at import with format:'clai' provenance):
    // { id, name, kind: 'model', format: 'glb'|'gltf'|'obj'|'clai', src: 'data:model/gltf-binary;base64,...', thumb?: 'data:image/png;base64,...', width: 1, height: 1, pixelArt: false }
    // 3. 3D Voxel Sculpture (<= 2 KB):
    // { id, name, kind: 'voxel', voxel: { v: 1, s: 10, pal: ['#ff8065', ...<=16], cells: '<base64 of Uint8Array(s^3), 0=empty, 1..16=pal[c-1]>' }, thumb?: 'data:image/png;base64,...' }
    // 4. Procedural Sequencer Song (<= 2 KB):
    // { id, name, kind: 'song', song: { v: 1, bpm: 120, inst: 'marimba', scale: 'majorPent', notes: [16 u8], drums: [16 u8] } }
    // 5. Uploaded Audio (v1 compatible):
    // { id, name, kind: 'audio', src: 'data:audio/mpeg;base64,...', width: 1, height: 1, pixelArt: false }
  ],
  scenes: [
    {
      id: 'sc01',
      name: 'The little forest',
      theme: 'forest',            // One of SCENE_THEMES (9)
      weather: 'clear',           // Optional: 'clear'|'rain'|'snow'|'fog'|'stars'
      timeOfDay: null,            // Optional: null (theme default) | 0..24
      transition: 'fade',         // 'fade'|'slide'|'none'
      goal: { score: null },      // Optional: null (auto = min(targetScore, collectibles)) | 0..100
      logic: [],                  // Optional: <= 64 Rule objects
      story: { title: '...', text: '...', choices: [{ text: '...', target: 'close' }] },
      map: {
        width: 18, depth: 12, base: true, tileset: 'grass', decorated: true,
        tiles: [{ x: 0, z: 0, tile: 'ice' }],
        blocks: [{ x: 0, y: 0, z: 0, shape: 'ramp', tile: 'stone', rot: 0 }], // rot: 0..3
      },
      objects: [
        {
          id: 'obj1', kind: 'hero', name: 'Orbit',
          x: -2.8, y: 0, z: 2.2, scale: 1, rotation: 0,
          color: '#41d9f2', visible: true, billboard: 'upright',
          assetId: '', soundId: '',
          group: '',              // Optional tag (<= 24 chars) for switches/doors/teleporters/rules
          value: 1,               // Optional score/heal amount
          path: [],
          behaviors: [{ type: 'control', enabled: true, speed: 4.2 }, { type: 'jump', enabled: true, power: 6 }],
          logic: [],              // Optional per-object rules (<= 8)
        }
      ]
    }
  ]
}
```

---

## 5. Slice Contracts & Module Specifications

### 5.1 Core Engine (`engine-opus`)
- **Deterministic PRNG & Scene Isolation**: `new Simulation(project, sceneIndex = 0, onEvent = () => {}, { seed = 1 } = {})` uses seeded `mulberry32` (zero `Math.random()`) and deep-clones `scene.map` inside `TerrainIndex` so breakable tiles/doors never mutate editor data.
- **Velocity & Surface Physics**: Horizontal velocity (`vx, vz`) with `friction === 1` snapping instantaneously (preserving exact `4.2` displacement after 60 frames in `simulation.test.mjs:10`), while `ice` (`friction: 0.08`), `conveyor` (`push: 2` along `block.rot`), dash, and knockback carry smooth momentum. Includes `0.35` auto step-up, linear `ramp`/`stairs` height interpolation, one-way `slab` landing, `arch` (`1.5` clearance + lintel ceiling), `water` (`swim`), `lava` (`hazard`), `bounce` (`vy = 11`), and `breakable` (`0.5s` crumble -> emits `terrainDirty`).
- **Platforming, Combat, Merge & Inventory**:
  - Always-on permissive coyote time (`0.1s`) + jump buffer (`0.12s`); opt-in `jump.variable`, `doubleJump`, `wallJump`, `dash`.
  - `health`, `melee`, `stomp`, `projectile` (`from: 'player'|'enemy'`), `parry` (`0.15s` reflect window), multi-phase `boss` (`sim.boss = { id, name, hp, max, phase }`).
  - Dog Balls-style `merge` (`tier: 1..9`, `MERGE_LADDER` default), `spawner` (e.g. bonk tree -> fruit), CROGUEL2-style `key`/`door`/`chest`/`switch`/`teleport` via `KEY_COLORS` and `object.group`, and `checkpoint` respawn.
- **Safe `When / If / Do` Logic VM (`src/logic.js`) & `SoulScript` (`src/soulscript.js`)**:
  - Frozen dispatch table—**zero `eval()`, zero `new Function()`**. Enforces `LIMITS` (`256` actions/tick, `64` queue, cascade depth `4`, `8` pending `wait` continuations, `16` timers, `64` spawns/scene, `300` runtime objects).
  - Bidirectional `parseSoulScript(text) -> { ok, rules, errors: [{ line, col, key, params }] }` (never throws; `key` maps to `i18n` `logic.err.*`) and `printSoulScript(rules, { lang }) -> string` supporting both English (`when/if/do/and/not`) and Chinese (`当/如果/做/且/非`) keywords.
- **Pure-JS DEFLATE & ZIP Codec (`src/codec.js`)**:
  - Zero-dependency typed-array raw DEFLATE (`LZ77` + fixed/stored Huffman) + full `inflateRaw` (stored/fixed/dynamic with `16 MiB` bomb guard) + `crc32` + `base64Url`.
  - `encodeShareCode(project, { stripAssets = false }) -> 'SOUL1:<b64url>.<crc32hex>'` and `decodeShareCode(str) -> validatedProject`.
  - `zip(entries) -> Uint8Array` (UTF-8 flag, Store for pre-compressed PNG/JPG/GLB/MP3, Deflate for JSON/HTML/JS/CSS) and `unzip(u8)`.

### 5.2 Graphics, Sky, Pooled VFX & Runtime (`render-neon`)
- **`src/models3d.js`**:
  - Distinct procedural toy geometries for all **42 `KINDS`**, merging static sub-parts per kind into 1 vertex-colored `BufferGeometry` (+ optional 1 animated child) to cut per-object draw calls 5–8×.
  - Owns pure-JS `meshVoxel(voxelObj) -> { positions, normals, colors, indices }` (interior-face culled, 1 draw call, `1.6/maxDim` normalized, `minY = 0`) so `standalone.js` renders voxel assets without bundling `voxel-studio.js`.
  - Preserves `.clai`/`.glb`/`.obj` loading (`clai-loader.js`) + horizontal PNG strip UV animation (`frames: 1..8, fps`) in 3D billboards and 2D source-rects + synchronous `artCanvas()` 2D rendering.
- **`src/sky.js` & `src/vfx.js`**:
  - 1-draw full-screen sky triangle (`renderOrder: -1000`), precomputed `6×64×64` FBM cloud `CubeTexture` + `64×64` star `DataTexture` (`texture2D` WebGL1-safe), sun/moon/glow across all 9 `SCENE_THEMES` + `timeOfDay`, hidden automatically when `world.backdropAssetId` sets `world.background`. Full Canvas2D sky mirror.
  - 1-draw `InstancedBufferGeometry` VFX pool (`1024` dynamic slots for bursts, trails, weather rain/snow/petals/fireflies/embers + `128` kept slots for Xbox blob shadows), auto-hidden (`visible = false`) when active count is `0` so `tests/renderer-harness.js` keeps empty-scene `drawCalls < 8`. Includes `trauma^2` camera shake, screen flash, `20–70ms` hitstop, and max-24 pooled floating damage/score numbers.
- **3D Dither Occlusion Cutaway & Budgets (`src/renderer.js`)**:
  - 4×4 Bayer `discard` cylinder from camera to player chest via `onBeforeCompile` (`customProgramCacheKey: 'sc-cutaway-v1'`, zero `flat` varyings) on non-floor terrain and `OCCLUDER_KINDS` in `third`/`iso` play mode.
  - Enforces `<= 2,000,000` WebGL pixel cap (`Math.sqrt(2e6 / (w * h))`), guards `typeof ResizeObserver !== 'undefined'` with `resize`/`orientationchange` fallback, exposes synchronous `renderer.captureFrame()` for non-black WebGL screenshots/Share Cards, and keeps Xbox `SraKmd` well under `300` draw calls.

### 5.3 Creative Studios, Procedural Audio & Starters (`studios-carbon`)
- **Studio Mount Contract**: `openSpriteStudio(ctx)`, `openVoxelStudio(ctx)`, and `openAudioStudio(ctx)` accept `{ container, showModal, project, asset, onSave, change, toast, t, lang, close }`—mounting cleanly inside `container` (or `#modal-content` when `showModal` is passed) with zero `<form>`, zero `#RRGGBBAA`, and `>= 44px` touch targets.
- **`src/audio-synth.js`**:
  - Zero external audio files, zero `fetch()`. Synthesizes all **22 `SFX_IDS`** (including pitch-rising `merge` `2^(tier/12)`, Oathbound metallic `parry`, cyclic noise `splash`) + **6 looping `MUSIC_THEMES`** via a 25ms lookahead scheduler + interactive **16-step × 8-note Beat & Melody Sequencer** (`kind: 'song'`) + on-demand `songToWavBytes()` for `rf-bridge`.
  - Passive `touchend`/`pointerdown`/`keydown` iOS WKWebView audio unlocker + `visibilitychange` suspend/resume. Registers `createSoundPlayer` via `registerSoundPlayerFactory()` in `contracts.js`.
- **Animated Sprite Studio (`src/sprite-studio.js`) & `10×10×10` Voxel Studio (`src/voxel-studio.js`)**:
  - 1–8 frames (`16/32/64/128px`), Flipbook rose/mint onion skinning, X-mirror, flip H/V, eyedropper, FPS preview, horizontal PNG strip output (`frames === 1` stays 100% identical to v1), preserving all `#pixel-*` and `[data-pixel-*]` Playwright selectors.
  - Touch-first `10×10×10` voxel sculptor with CLAI X-symmetry, `Y`-slice slider (`All` or `1..10`) for 360px phones, 6 `VOXEL_STAMPS`, and `1.3 KB` Base64 `Uint8Array(1000)` cells (`0 = empty`, `1..16 = pal[c - 1]`).
- **URL-Free `src/art.js` & 10 Bilingual Starters (`src/starters.js`)**:
  - `art(kind, color)` omits `xmlns="http:..."` (zero URL literals in JS!) and `artCanvas(kind, color, size)` renders all 42 `KINDS` synchronously via `Path2D`.
  - 10 starters (`STARTER_IDS`) with `{ en, 'zh-CN' }` titles/stories while preserving exact v1 English invariants (`quest` Scene 0 = 23 objects, `platformer` traversable `width: 40` route, `story` `'The Moon Door'` + `music: null`).

### 5.4 Planetfolk UX, Bilingual `i18n.js`, Storage & Playwright Hook Contract (`ui-sonnet`)
- **Canvas-First Floating Pills & Capsule Clearance**:
  - Consumes only `PLATFORM_CSS_VARS` (`--safe-t`, `--safe-b`, `--cap-w`, `--cap-b`, `--content-top`, `--xhs-nav-offset`). Top-left pill holds `[#project-menu / #project-label][#templates-button][#undo-button][#redo-button]`; right-side pills (`#play-button`, `#pause-button`, `#camera-button`, `[data-mode]`, `#zoom-reset`, `#export-button`, `#lang-toggle`) start strictly **below `var(--cap-b)`** so 0 pixels ever overlap RedNote's top-right capsule on `390×844` and `360×800`.
  - Bottom 5-tab dock (`Place [data-panel="assets"]`, `Terrain [data-panel="build"]`, `Logic [data-panel="behaviors"]`, `Create [data-panel="create"]`, `World [data-panel="world"]`). On mobile `< 900px`, `Place`/`Terrain`/`Behavior Chips` open `<= 42vh` drawers over a live canvas, whereas heavy studios (`Sprite`, `Voxel`, `Audio`, `SoulScript`) open full-height with `editorPaused = true`. On desktop `>= 900px`, media queries dock the rail/panel cleanly.
  - Long-press (`400ms`), off-console right-click (`!allowContextMenu()`), left trigger pill, or Xbox `Y` opens the 5-slot Radial Quick-Wheel (`Move, Duplicate, Logic, Color, Delete` or `Place, Paint, Undo`).
- **Unified `src/i18n.js` (`src/i18n/<ns>.js`)**:
  - Exports `t(key, params)`, `tn(bilingualObj)`, `getLang()`, `setLang(lang)`, `toggleLang()`, `onLang(cb)`.
  - Detection priority: `?lang=` -> saved `sc.lang` -> `(isXhsEnv() || /^zh/i.test(navigator.language)) ? 'zh-CN' : 'en'`. Instant `中 / EN` toggle re-renders without reload and sets `<html lang="..." class="sl-zh">`.
  - Automated lint test checks key parity between `en` and `zh-CN` and fails on any `BANNED_MODERATION_TERMS` or `http(s)://` literals.
- **Playwright `npm run test:browser` Selector Preservation**:
  - Preserves all canonical hooks exercised by `tests/browser.mjs`, `browser3d.mjs`, `browser-world.mjs`, and `browser-bridge.mjs` **unmodified**: `#viewport`, `#library`, `#library-close`, `[data-lib-tab]`, `[data-category]`, `[data-asset]`, `.asset-card`, `.asset-name`, `#inspector`, `#object-name`, `#object-size`, `#object-size-value`, `#object-x`, `#object-z` (`<details open>` on `>= 900px`, collapsed `< 900px`), `#add-behavior`, `.behavior-card`, `#draw-path`, `#path-done`, `#sprite-facing`, `#edit-sprite`, `#templates-button` (1-click), `#sprite-button` (1-click), `#camera-button`, `[data-camera-preset]`, `#camera-done`, `#export-button`, `#export-project`, `#export-html`, `[data-send-*]`, `[data-scene]`, `#scene-settings`, `#story-title`, `#save-scene-settings`, `#world-backdrop`, `#music-select`, `[data-audio]`, `#time-limit`, `.build-map-settings`, `#map-width`, `#map-depth`, `#resize-map`, `.build-meter`, `[data-tile]`, `#apply-floor`, `[data-build-tool]`, `#modal`, `#modal-close`, `#toast`, and `accept`-free `#asset-input` / `#project-input`.

### 5.5 RedNote v9.55 Platform, Worker Bridge & Build Pipeline (`rednote-argon`)
- **`build.mjs` Dual Pipeline & Sanitizer**:
  - Builds `dist/` (Web/Xbox/Playwright) + `dist/assets/player-pack.js` AND `dist-rednote/` (`soulcode-rednote-xhs.zip` `--allow-worker`, `soulcode-rednote-xhs-singlethread.zip` `--no-worker`, `soulcode-rednote-xhs-debug.zip`).
  - RedNote ZIP layout: root `index.html` (`<script defer src="./app.js">`, zero `<script type="module">`, zero inline script/event, zero `<form>`, `<button type="button" class="brand">`), `style.css` (`patchCssForChrome61` lowering `#RRGGBBAA`, `inset`, `dvh`, `min/max/clamp`, `-webkit-backdrop-filter`, `--xhs-nav-offset: 56px`), `app.js`, `worker.js`, `favicon.svg`, `assets/dm-sans.woff2`, `assets/player-pack.js`, `assets/credits.json` (zero `.txt` files!).
  - Three.js sanitizer stubs unused `FileLoader`/`ImageBitmapLoader` (`fetch()`), rewrites `LoaderUtils` URL regexes, replaces `createElementNS('http://www.w3.org/1999/xhtml', ...)` -> `document.createElement(...)`, `.replaceAll(` -> `.split().join()`, and `queueMicrotask` -> `Promise.resolve().then()`.
  - `src/xhs-polyfills.js` (injected into `app.js`, `player.js`, and `worker.js`) shims `Object.hasOwn`, `Object.fromEntries`, `Array.prototype.flat`/`flatMap`, `Promise.prototype.finally`, `AbortController`, `replaceChildren`, `<dialog>`, `ResizeObserver`, and `html.no-flex-gap`.
- **`window.xhs.miniTool` v9.55 (`2026-11-25`) Adapters**:
  - `src/xhs-sdk.js`: 3-layer safe-area & capsule measurement (`launchOptions.miniToolEnv.windowInfo` + `getWindowInfo()`), `vibrateShort({ type })`, `setKeepScreenOn({ keepScreenOn })`, `startGyroscope`/`onGyroscopeChange` (`[-1, 1]`), `submitScore`/`getRankList`/`getMyRank`, `rewardAuthor()`, `setCloseRetentionEnabled({ enabled })`. Zero sunset `followAuthor`/`getFollowStatus`/`openRedPage`/`*Sync`.
  - `src/xhs-storage.js`: Strict JSON-string `setStorage`, iOS `res.data === ""` empty-miss guard, `> 800 KB` large-project offload via `writeFile`/`readFile`/`unlink` (`userDataPath`), and `CloudStorage` (`v9.53+`).
  - `src/xhs-share-card.js`: Synchronous `renderer.captureFrame()` -> `1080×1440` (`3:4`) bilingual poster -> `writeTempFile({ data })` -> `postNote` (`title <= 20`, `content <= 1000`, `pageType: 'photo_publish'`), `saveImageToPhotosAlbum`, `share`, and `interactionOpenApi` (`post_comment`).
  - `src/xhs-worker-bridge.js`: Spawns classic `new Worker('./worker.js')` on `v9.53+` (`clientVersion >= 9530`), enforces `offTerminate()` + `terminate()` max-1 quota hygiene, blocks `postMessage` while `document.hidden`, recovers from 30s `onTerminate('system')` reclamation on `visible` by replaying in-flight RPCs, and falls back to `InProcessWorkerShim` on `< v9.53`.

---

## 6. Verification & Release Gate Checklist

1. `npm test` — All 40 baseline Node tests + all v2 slice unit tests (`engine`, `render`, `studios`, `ui`, `rednote`, i18n parity & moderation lint, codec round-trips) pass `100%`.
2. `npm run build` — Produces both `dist/` and `dist-rednote/soulcode-rednote-xhs.zip` (`<= 2.0 MiB` compressed, `< 2.0 MiB` per text file, `< 5.0 MiB` total text).
3. `python rednote-kit/audit-rednote.py --dir dist-rednote/unpacked-worker --zip dist-rednote/soulcode-rednote-xhs.zip --allow-worker` (and `--no-worker` on `singlethread`) — Exits `0` across all 4 stages with **0 blockers, 0 errors, and 0 warnings**.
4. `npm run test:browser` & `node scripts/verify-rednote.mjs` — All 5 existing Playwright browser suites pass unmodified on `dist/`, AND RedNote container simulation (`390×844` & `360×800`, strict `connect-src 'none'` CSP, `<= 2M` WebGL pixels, `0px` capsule overlap, 30s Worker reclaim recovery, blocked IndexedDB, `1080×1440` Share Card) passes `100%`.
