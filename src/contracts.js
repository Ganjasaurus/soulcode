// Canonical Frozen Architecture Contracts for SoulCode v2.0 (Web + Xbox One + RedNote v9.55)
// Leaf module: zero imports, zero DOM access at module load, Chrome 61 / ES2017 safe, zero external URL literals.

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    deepFreeze(value[keys[i]]);
  }
  return value;
}

const F = deepFreeze;

// ---------------------------------------------------------------------------
// 1. Schema v2 & Resource Budgets
// ---------------------------------------------------------------------------

export const FORMAT = 'soulcode';
export const SCHEMA_VERSION = 2;
export const SUPPORTED_VERSIONS = F([1, 2]);

export const LIMITS = F({
  scenes: 30,
  objectsPerScene: 200,
  objectsRuntime: 300,
  blocks: 4096,
  behaviorsPerObject: 14,
  pathPoints: 40,
  assets: 60,
  modelBytes: 12 * 1024 * 1024,
  claiBytes: 25 * 1024 * 1024,
  mediaBytes: 8 * 1024 * 1024,
  totalAssetBytes: 40 * 1024 * 1024,
  thumbBytes: 1024 * 1024,
  voxelBytes: 2048,
  songBytes: 2048,
  spriteMaxFrames: 8,
  spriteMaxFps: 24,
  voxelGridSize: 10,
  voxelPaletteMax: 16,
  vars: 32,
  rulesPerScene: 64,
  rulesPerObject: 8,
  condsPerRule: 8,
  actionsPerRule: 12,
  actionsPerTick: 256,
  eventQueue: 64,
  cascadeDepth: 4,
  pendingWaits: 8,
  timers: 16,
  spawnsPerScene: 64,
  varAbs: 1e6,
  soulScriptBytes: 16384,
  mapMinWidth: 8,
  mapMinDepth: 4,
  mapMax: 64,
  mapLargeMax: 128,
  mapHeight: 16,
  chunkSize: 16,
  streamRadiusChunks: 3,
  maxDeltaChunks: 512,
  planetMinRadius: 10,
  planetMaxRadius: 36,
  planetDefaultRadius: 18,
  planetMaxRes: 32,
  infiniteExtent: 4096,
  webglMaxPixels: 2000000,
  xboxMaxDraws: 300,
  xhsZipWarnBytes: 2 * 1024 * 1024,
  xhsZipHardBytes: 10 * 1024 * 1024,
  xhsTextFileWarnBytes: 2 * 1024 * 1024,
  xhsTextTotalWarnBytes: 5 * 1024 * 1024,
  xhsBase64WarnBytes: 100 * 1024,
  xhsBase64ErrorBytes: 1024 * 1024,
  xhsStorageKeyBytes: 800 * 1024,
  xhsPostTitleChars: 20,
  xhsPostContentChars: 1000,
  dialogueMaxChoices: 4,
  dialogueTextChars: 240,
  dialogueChoiceChars: 48,
  vfxBytes: 2048,
});

// ---------------------------------------------------------------------------
// 2. Starters, World Themes, Camera & Asset Enums
// ---------------------------------------------------------------------------

export const V1_STARTER_IDS = F(['quest', 'shooter', 'racing', 'story', 'platformer', 'blank']);

export const STARTER_IDS = F([
  'quest',
  'arcane',
  'grandprix',
  'planetfolk',
  'wilds',
  'platformer',
  'shooter',
  'racing',
  'dungeon',
  'merge',
  'duel',
  'story',
  'village',
  'petcare',
  'blank',
  'tactics',
]);

export const VISUAL_STYLES = F([
  'planetfolk',
  'anime',
  'retro64',
  'gameboy',
  'neon',
  'watercolor',
  'noir',
  'dreamy',
]);

export const VOICE_STYLES = F(['none', 'cozy', 'chirp', 'robot', 'deep', 'whisper', 'bell']);

export const VFX_PRESETS = F([
  'none',
  'fire',
  'sparkle',
  'sakura',
  'hearts',
  'rain',
  'snow',
  'magic',
  'confetti',
  'smoke',
  'bubbles',
  'shockwave',
  'portal',
]);

export const VFX_SHAPES = F(['circle', 'soft', 'ring', 'sparkle', 'star', 'heart', 'petal', 'square']);
export const VFX_TRIGGERS = F(['always', 'onSpawn', 'onTouch', 'onCollect', 'onJump', 'onTalk', 'onHit']);
export const VFX_BLENDS = F(['glow', 'soft', 'solid']);
export const DIALOGUE_MODES = F(['bubble', 'card']);
export const DIALOGUE_ACTIONS = F(['close', 'score', 'key', 'item', 'var', 'heal', 'goto', 'say']);

export const SCENE_THEMES = F([
  'forest',
  'night',
  'space',
  'race',
  'sand',
  'dungeon',
  'sky',
  'snow',
  'village',
]);

export const WORLD_SHAPES = F(['flat', 'large', 'infinite', 'planet']);
export const TERRAIN_BRUSH_TOOLS = F(['floor', 'block', 'wall', 'raise', 'lower', 'smooth', 'flatten', 'biome']);
export const SKYBOX_PRESETS = F(['auto', 'meadow', 'sunset', 'aurora', 'nebula', 'midnight']);
export const CONTROL_LAYOUTS = F(['dpad', 'joystick', 'arcade', 'cozy', 'rpg-bar', 'minimal']);
export const CONTROL_SLOTS = F(['action', 'attack', 'spell', 'dash', 'parry', 'interact', 'up', 'down', 'left', 'right']);
export const SPELL_ELEMENTS = F(['fire', 'arcane', 'frost']);
export const WEATHER = F(['clear', 'rain', 'snow', 'fog', 'stars']);
export const TRANSITIONS = F(['fade', 'slide', 'none']);
export const VIEW_MODES = F(['2d', '3d']);
export const CAMERA_PRESET_IDS = F(['flat', 'side', 'iso', 'third', 'first', 'second']);
export const BILLBOARDS = F(['screen', 'upright', 'flat', 'wall']);
export const ASSET_KINDS = F(['image', 'audio', 'model', 'voxel', 'song', 'creature', 'vfx']);
export const MODEL_FORMATS = F(['glb', 'gltf', 'obj', 'clai']);
export const SCORE_MODES = F(['scene', 'global']);

// ---------------------------------------------------------------------------
// 3. Object Kinds (43), Keys, Merge Ladder & Terrain Shapes/Tilesets
// ---------------------------------------------------------------------------

// First 15 preserve exact v1 KINDS order; 27 v2 procedural/studio kinds follow.
export const KINDS = F([
  'hero',
  'tree',
  'crystal',
  'rock',
  'slime',
  'portal',
  'crate',
  'car',
  'ship',
  'npc',
  'flower',
  'sparkles',
  'button',
  'image',
  'model',
  'coin',
  'heart',
  'key',
  'door',
  'chest',
  'spring',
  'spike',
  'lever',
  'checkpoint',
  'sign',
  'torch',
  'bush',
  'bat',
  'ghost',
  'turret',
  'boss',
  'fruit',
  'house',
  'platform',
  'ball',
  'star',
  'voxel',
  'puppy',
  'knight',
  'barrel',
  'sword',
  'shield',
  'creature',
  'explorer',
]);

export const OCCLUDER_KINDS = F(['tree', 'house', 'rock', 'door', 'crate', 'barrel']);
export const KEY_COLORS = F(['gold', 'red', 'blue', 'green']);

export const MERGE_LADDER = F([
  'apple',
  'cherry',
  'blueberry',
  'melon',
  'lemon',
  'orange',
  'peach',
  'pear',
  'pineapple',
]);

// Orientation steps (0 = N, 1 = E, 2 = S, 3 = W) for directional blocks & conveyors
export const ROT = F([0, 1, 2, 3]);

// Both `height` (v1 terrain/renderer) and `h` (v2 shorthand) exposed for compatibility
export const SHAPES = F({
  cube: { height: 1, h: 1, profile: 'box' },
  slab: { height: 0.3, h: 0.3, profile: 'box', oneWay: true },
  pillar: { height: 1, h: 1, profile: 'post', r: 0.3 },
  ramp: { height: 1, h: 1, profile: 'ramp', rot: true },
  stairs: { height: 1, h: 1, profile: 'stairs', rot: true },
  fence: { height: 1, h: 1, profile: 'fence', rot: true },
  arch: { height: 2, h: 2, profile: 'arch', open: 1.5, rot: true },
});

export const TILE_IDS = F([
  'grass',
  'brick',
  'stone',
  'sand',
  'wood',
  'ice',
  'metal',
  'water',
  'lava',
  'bounce',
  'breakable',
  'conveyor',
]);

export const TILESETS_V2 = F({
  ice: { friction: 0.08 },
  water: { swim: true, drag: 0.55, gravity: 0.35 },
  lava: { hazard: true },
  bounce: { bounce: 11 },
  breakable: { crumble: 0.5 },
  conveyor: { push: 2 },
});

// ---------------------------------------------------------------------------
// 4. Physics, Behaviors (42), Input, Animation & Events
// ---------------------------------------------------------------------------

export const PHYSICS = F({
  gravity: 16,
  coyote: 0.1,
  jumpBuffer: 0.12,
  stepUp: 0.35,
  parryWindow: 0.15,
  iframes: 2,
  enemyIframes: 0.3,
});

// Numeric tuple format: [default, min, max]
export const BEHAVIOR_PARAMS = F({
  control: { speed: [4.2, 0.1, 12] },
  jump: { power: [6, 2, 12], variable: [0, 0, 1] },
  follow: { speed: [1.6, 0.1, 12] },
  patrol: { speed: [2, 0.1, 12] },
  wander: { speed: [1.2, 0.1, 12] },
  spin: { speed: [1.5, 0.1, 12] },
  bounce: { speed: [2, 0.1, 12] },
  shoot: { speed: [8, 1, 20] },
  drive: { speed: [6, 0.1, 12] },
  particles: { speed: [2, 0.1, 12] },
  collect: {},
  solid: {},
  hazard: {},
  goal: {},
  talk: {},
  doubleJump: { count: [1, 1, 3] },
  wallJump: { power: [7, 3, 12] },
  dash: { speed: [12, 6, 20], cooldown: [0.6, 0.2, 3] },
  melee: { damage: [1, 1, 10], range: [1, 0.5, 3], cooldown: [0.35, 0.1, 2] },
  parry: {},
  health: { hp: [3, 1, 99] },
  projectile: { speed: [5, 1, 14], cooldown: [1.5, 0.3, 6], range: [7, 2, 20] },
  chase: { speed: [2.4, 0.1, 12], range: [5, 1, 20] },
  flee: { speed: [2, 0.1, 12], range: [4, 1, 20] },
  boss: { phases: [3, 1, 5] },
  merge: { tier: [1, 1, 9] },
  item: {},
  key: {},
  door: {},
  chest: {},
  spring: { power: [11, 4, 20] },
  push: {},
  breakable: { hp: [1, 1, 20] },
  checkpoint: {},
  switch: {},
  mover: { speed: [1.5, 0.1, 12], distance: [3, 0.5, 20] },
  teleport: {},
  heal: { value: [1, 1, 10] },
  fly: {},
  stomp: {},
  carry: {},
  spawner: { every: [3, 0.5, 60], max: [5, 1, 20] },
  spell: { damage: [2, 1, 10], speed: [11, 3, 24], cooldown: [0.55, 0.15, 4], range: [14, 4, 32] },
  aiDrive: { speed: [6.2, 1, 16], skill: [0.75, 0.1, 1], laneOffset: [0, -3, 3], boost: [1.35, 1, 2] },
});

export const BEHAVIOR_IDS = F(Object.keys(BEHAVIOR_PARAMS));

export const INPUT_KEYS = F([
  'up',
  'down',
  'left',
  'right',
  'turnLeft',
  'turnRight',
  'action',
  'jump',
  'attack',
  'spell',
  'dash',
  'parry',
  'interact',
  'moveX',
  'moveZ',
  'moveYaw',
  'lookPitch',
  'gyroX',
  'gyroY',
]);

export const INPUT_SOURCES = F(['keyboard', 'pointer', 'touch', 'gamepad', 'gyro']);

export const ANIM_STATES = F(['idle', 'run', 'jump', 'fall', 'dash', 'attack', 'cast', 'hurt', 'swim']);

export const SIM_EVENTS = F([
  'scene',
  'jump',
  'doubleJump',
  'wallJump',
  'dash',
  'land',
  'collect',
  'shoot',
  'spell',
  'attack',
  'hit',
  'parry',
  'hurt',
  'enemyDefeat',
  'merge',
  'pickup',
  'keyPickup',
  'doorOpen',
  'locked',
  'talk',
  'message',
  'checkpoint',
  'spring',
  'splash',
  'bossPhase',
  'var',
  'spawn',
  'toggle',
  'teleport',
  'terrainDirty',
  'sfx',
  'vfx',
  'shake',
  'hitstop',
  'win',
  'lose',
]);

// ---------------------------------------------------------------------------
// 5. Procedural Audio, Sequencer & Studio Presets
// ---------------------------------------------------------------------------

export const SFX_IDS = F([
  'jump',
  'doubleJump',
  'dash',
  'land',
  'collect',
  'coin',
  'merge',
  'powerup',
  'shoot',
  'spell',
  'laser',
  'swing',
  'hit',
  'parry',
  'hurt',
  'explode',
  'unlock',
  'portal',
  'talk',
  'splash',
  'bounce',
  'win',
  'lose',
]);

export const MUSIC_THEMES = F([
  'meadow',
  'sky',
  'starfield',
  'circuit',
  'dungeon',
  'moonlight',
]);

export const SONG_INSTRUMENTS = F(['marimba', 'chiptune', 'kalimba', 'warmPad']);
export const SONG_SCALES = F(['majorPent', 'minorPent', 'chiptune', 'dorian']);
export const VOXEL_STAMPS = F(['puppy', 'knight', 'sword', 'fruit', 'chest', 'cottage']);

export const EVENT_SFX = F({
  jump: 'jump',
  doubleJump: 'doubleJump',
  wallJump: 'jump',
  dash: 'dash',
  land: 'land',
  collect: 'collect',
  keyPickup: 'coin',
  pickup: 'powerup',
  merge: 'merge',
  attack: 'swing',
  hit: 'hit',
  parry: 'parry',
  hurt: 'hurt',
  doorOpen: 'unlock',
  shoot: 'shoot',
  spell: 'spell',
  talk: 'talk',
  spring: 'bounce',
  splash: 'splash',
  enemyDefeat: 'explode',
  scene: 'portal',
  checkpoint: 'powerup',
  win: 'win',
  lose: 'lose',
});

// ---------------------------------------------------------------------------
// 6. Safe When / If / Do Logic VM, SoulScript & Codec
// ---------------------------------------------------------------------------

export const LOGIC_WHEN = F([
  'start',
  'tick',
  'touch',
  'collect',
  'defeat',
  'press',
  'enterScene',
  'score',
  'timer',
  'var',
  'hurt',
  'lose',
  'win',
  'switch',
]);

export const LOGIC_IF = F([
  'var',
  'score',
  'lives',
  'has',
  'chance',
  'near',
  'sceneIs',
  'timeLeft',
]);

export const LOGIC_DO = F([
  'say',
  'story',
  'add',
  'set',
  'score',
  'heal',
  'hurt',
  'win',
  'lose',
  'goto',
  'spawn',
  'remove',
  'show',
  'hide',
  'open',
  'give',
  'take',
  'sound',
  'shake',
  'wait',
  'startTimer',
  'toggle',
  'move',
]);

export const LOGIC_OPS = F(['==', '!=', '<', '<=', '>', '>=']);
export const VAR_NAME_RE = /^[a-z_][a-z0-9_]{0,23}$/i;

export const SOULSCRIPT_KEYWORDS = F({
  en: { when: 'when', if: 'if', do: 'do', and: 'and', not: 'not' },
  'zh-CN': { when: '当', if: '如果', do: '做', and: '且', not: '非' },
});

export const SHARE_PREFIX = 'SOUL1:';

export const CODEC_LIMITS = F({
  shareChars: 2 * 1024 * 1024,
  posterMaxShareChars: 600,
  inflateBytes: 16 * 1024 * 1024,
  zipEntries: 200,
  zipBytes: 64 * 1024 * 1024,
});

// ---------------------------------------------------------------------------
// 7. Bilingual UI, Progressive Disclosure & Moderation Hygiene
// ---------------------------------------------------------------------------

export const LANGS = F(['en', 'zh-CN']);

export const I18N_NAMESPACES = F([
  'ui',
  'logic',
  'create',
  'starter',
  'play',
  'hud',
  'share',
  'xhs',
]);

export const UI_TABS = F(['place', 'terrain', 'logic', 'create', 'world']);

export const UI_PANEL_MAP = F({
  place: 'assets',
  terrain: 'build',
  logic: 'behaviors',
  create: 'create',
  world: 'world',
});

export const QUICK_WHEEL_OBJECT_SLOTS = F(['move', 'duplicate', 'logic', 'color', 'delete']);
export const QUICK_WHEEL_EMPTY_SLOTS = F(['place', 'paint', 'undo']);
export const LOGIC_TIERS = F(['chips', 'cards', 'script']);

export const BANNED_MODERATION_TERMS = F([
  'Beta',
  'Demo',
  'Early Access',
  '测试版',
  '内测',
  '公测',
  '开发中',
  '敬请期待',
  'GitHub',
  'Discord',
  'Steam',
  'WeChat',
  '微信',
  'QQ群',
]);

// ---------------------------------------------------------------------------
// 8. RedNote v9.55 Container, CSS Vars, Worker RPC & Storage Contracts
// ---------------------------------------------------------------------------

export const PLATFORM_CSS_VARS = F([
  '--xhs-nav-offset',
  '--safe-t',
  '--safe-b',
  '--cap-w',
  '--cap-b',
  '--content-top',
]);

export const PLAYER_PACK_GLOBAL = '__SC_PLAYER_PACK__';
export const PLAYER_PACK_PATH = './assets/player-pack.js';

export const XHS_ALLOWED_EXTENSIONS = F([
  '.html',
  '.css',
  '.js',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.woff',
  '.woff2',
  '.json',
]);

export const WORKER_RPC_TYPES = F({
  PING: 'ping',
  CLAI_MESH: 'clai:mesh',
  CODEC_ENCODE: 'codec:encode',
  CODEC_DECODE: 'codec:decode',
  CODEC_ZIP: 'codec:zip',
  CODEC_UNZIP: 'codec:unzip',
});

export const XHS_STORAGE_KEYS = F({
  LANG: 'sc.lang',
  LAST_ID: 'sc.last',
  INDEX: 'sc.projects.index',
  PROJ_PREFIX: 'sc.proj.',
  ACHIEVEMENTS: 'sc.achievements.v2',
  TOUR_DONE: 'sc.tour.done',
});

export const STORAGE_BACKENDS = F(['idb', 'xhs', 'local', 'memory']);

// ---------------------------------------------------------------------------
// 9. Slice Ownership & Public Module APIs
// ---------------------------------------------------------------------------

export const SLICE_APIS = F({
  engine: {
    model: ['KINDS', 'BEHAVIORS', 'ASSETS', 'object', 'scene', 'makeProject', 'TEMPLATES', 'validateProject', 'migrateProject', 'has', 'behavior', 'cameraDefaults', 'normalizeCamera', 'MAX_MODEL_BYTES', 'MAX_MEDIA_BYTES', 'MAX_TOTAL_ASSET_BYTES', 'dataUrlBytes'],
    terrain: ['TILESETS', 'SHAPES', 'MAX_BLOCKS', 'defaultMap', 'normalizeMap', 'bounds', 'paintCell', 'resizeMap', 'TerrainIndex', 'tileCanvas'],
    simulation: ['Simulation'],
    logic: ['LogicVM', 'validateRules'],
    soulscript: ['parseSoulScript', 'printSoulScript'],
    codec: ['utf8Encode', 'utf8Decode', 'crc32', 'base64UrlEncode', 'base64UrlDecode', 'deflateRaw', 'inflateRaw', 'encodeShareCode', 'decodeShareCode', 'zip', 'unzip', 'CodecError'],
    worldGeo: ['CHUNK_SIZE', 'worldNoise2D', 'fbm2D', 'worldNoise3D', 'fbm3D', 'baseHeightAt', 'baseBiomeAt', 'packInt16', 'unpackInt16', 'packUint8', 'unpackUint8', 'ChunkStore', 'dirToFaceUV', 'faceUVToDir', 'PlanetField', 'rodriguesRotate', 'planetStep', 'tangentBasisFromCam', 'expMapFlatToPlanet'],
  },
  render: {
    renderer: ['Renderer', 'exportGroupToGLB'],
    models3d: ['makeToyMesh', 'meshVoxel', 'buildVoxelGeometry'],
    sky: ['SkyDome'],
    vfx: ['VfxSystem'],
    runtime: ['GameSession', 'playerStyles', 'renderTouchControlsMarkup'],
    standalone: [],
    claiLoader: ['MAX_CLAI_BYTES', 'isClaiFilename', 'looksLikeClaiJsonBytes', 'convertClaiBytesToGlb'],
    consoleKit: ['CONSOLE_TIER', 'isConsole', 'allowPointerLock', 'allowContextMenu', 'padConnected', 'start', 'readGamepads', 'syncPadState', 'audio', 'pad', 'onPad', 'exit', 'watchContext', 'menu', 'isCursorLocked', 'lockCursor', 'unlockCursor'],
  },
  studios: {
    audioSynth: ['SFX_IDS', 'MUSIC_THEMES', 'createSoundPlayer', 'openAudioStudio', 'songToWavBytes'],
    spriteStudio: ['openSpriteStudio'],
    pixels: ['PixelSurface', 'rgba'],
    voxelStudio: ['openVoxelStudio', 'encodeVoxelCells', 'decodeVoxelCells'],
    art: ['icon', 'art', 'artCanvas', 'esc'],
    starters: ['TEMPLATES', 'makeProject'],
  },
  ui: {
    i18n: ['t', 'tn', 'getLang', 'setLang', 'toggleLang', 'onLang'],
    storage: ['saveProject', 'allProjects', 'loadProject', 'deleteProject', 'backend', 'download'],
    exportFile: ['exportFile'],
    packLoader: ['loadPlayerPack'],
  },
  rednote: {
    xhsSdk: ['xhsSdk'],
    xhsStorage: ['xhsStorage'],
    xhsWorkerBridge: ['workerBridge', 'createWorkerHost'],
    xhsShareCard: ['renderShareCardDataUrl', 'openShareCardModal'],
  },
});

// ---------------------------------------------------------------------------
// 10. Zero-Dependency Cross-Worktree DI Registries
// ---------------------------------------------------------------------------

const DEFAULT_SDK = F({
  isXhsEnv() { return false; },
  getClientVersion() { return 0; },
  syncSafeAreaCssVars() {},
  vibrateShort() {},
  setKeepScreenOn() {},
  setCloseRetentionEnabled() {},
  rewardAuthor() { return Promise.resolve(false); },
  submitScore() { return Promise.resolve(false); },
  getRankList() { return Promise.resolve([]); },
  getMyRank() { return Promise.resolve(null); },
  startGyro() { return function stopNoop() {}; },
  stopGyro() {},
  openShareCardModal() {},
  exportFile: null,
});

const _platform = {
  sdk: DEFAULT_SDK,
  storage: null,
  worker: null,
};

export function registerPlatform(partial) {
  if (!partial || typeof partial !== 'object') return getPlatform();
  if (partial.sdk) _platform.sdk = partial.sdk;
  if (partial.storage) _platform.storage = partial.storage;
  if (partial.worker) _platform.worker = partial.worker;
  return getPlatform();
}

export function getPlatform() {
  return {
    sdk: _platform.sdk || DEFAULT_SDK,
    storage: _platform.storage,
    worker: _platform.worker,
  };
}

let _soundPlayerFactory = null;

export function registerSoundPlayerFactory(factory) {
  if (typeof factory === 'function') _soundPlayerFactory = factory;
}

export function createRegisteredSoundPlayer() {
  return typeof _soundPlayerFactory === 'function' ? _soundPlayerFactory() : null;
}

let _startersProvider = null;

export function registerStarters(provider) {
  if (provider && typeof provider.makeProject === 'function') {
    _startersProvider = provider;
  }
}

export function getRegisteredStarters() {
  return _startersProvider;
}

// ---------------------------------------------------------------------------
// 7. Creature & Animation Forge Contracts (CLAI + Flipnote + MASQUE + RAM)
// ---------------------------------------------------------------------------

export const FORGE_LIMITS = F({
  maxCreatureBytes: 384 * 1024,
  maxClayGrid: 48,
  defaultClayGrid: 32,
  minClayGrid: 24,
  maxClayVertices: 6000,
  maxClayTriangles: 12000,
  maxClayPalette: 16,
  maxFlipFrames: 16,
  defaultFlipSize: 64,
  maxFlipSize: 128,
  maxFlipLayers: 3,
  maxFlipBytes: 192 * 1024,
  minBones: 2,
  maxBones: 12,
  maxClipSeconds: 4,
  clipFps: 15,
  maxClipFrames: 60,
  maxUndoSteps: 8,
  ramBudgetsMiB: F({ low: 24, standard: 48, high: 96 }),
});

export const CLAY_STARTERS = F(['orb', 'blob', 'chibi', 'pet', 'robot', 'ghost']);
export const CLAY_TOOLS = F(['add', 'carve', 'smooth', 'inflate', 'pinch', 'paint', 'stamp', 'hole']);
export const CLAY_STAMPS = F(['ear', 'horn', 'tail', 'wing', 'snout', 'paw']);
export const FLIP_BRUSHES = F(['pen', 'dither', 'fill', 'eraser', 'line', 'oval']);
export const FLIP_PROJECTIONS = F(['face', 'wrap', 'triplanar']);
export const FLIP_EXPRESSIONS = F(['neutral', 'happy', 'blink', 'talk', 'ouch']);
export const RIG_PRESETS = F(['biped', 'quadruped', 'blob', 'flier', 'custom']);
export const CLIP_SLOTS = F(['idle', 'walk', 'jump', 'emote']);
