// 16 Bilingual (en + zh-CN) Starter Templates for SoulCode v3.2.
// Preserves all v1/v2 starter invariants (Meadow Explorer 23-object scene 0, Sky Steps width-40 side route,
// Moon Door story/music:null, sparse world:{backdropAssetId:''}) while adding Arcane Vale RPG,
// Grand Horizon 3D Racing, Tiny Planetfolk, Endless Wilds, and Starlight Tactics.

import {
  FORMAT,
  SCHEMA_VERSION,
  STARTER_IDS,
  BEHAVIOR_PARAMS,
  registerStarters,
} from './contracts.js';
import { defaultMap } from './terrain.js';
import { PlanetField, baseHeightAt } from './world-geo.js';
import { makeVoxelStamp } from './voxel-studio.js';
import { makeShowcaseCreature } from './forge/flipnote-canvas.js';

export { STARTER_IDS };

const uid = () => Math.random().toString(36).slice(2, 10);

function cameraDefaults(preset = 'iso') {
  if (preset === 'third') {
    return { preset: 'third', height: 3.4, distance: 6.8, angle: 22, yaw: 0, follow: true };
  }
  if (preset === 'second') {
    return {
      preset: 'second',
      height: 2.2,
      distance: 5.5,
      angle: 12,
      yaw: 0,
      follow: true,
      secondMode: 'observer',
      observerId: '',
      controlFrame: 'camera',
    };
  }
  return {
    preset,
    height: preset === 'first' ? 1.35 : 5,
    distance: 8,
    angle: preset === 'first' ? 0 : 35,
    yaw: 0,
    follow: preset !== 'flat',
  };
}

const KIND_DEFAULTS = {
  explorer: { en: 'Pip', zh: '旅人小派', color: '#45b891', beh: ['control', 'jump'] },
  hero: { en: 'Orbit', zh: '奥比特', color: '#41d9f2', beh: ['control', 'jump'] },
  npc: { en: 'A friend', zh: '好朋友', color: '#ffca76', beh: ['talk'] },
  slime: { en: 'Jelly', zh: '果冻怪', color: '#ab8cff', beh: ['wander', 'hazard'] },
  tree: { en: 'Pine tree', zh: '松树', color: '#45b891', beh: ['solid'] },
  flower: { en: 'Moonflower', zh: '月光花', color: '#eca3dc', beh: [] },
  rock: { en: 'Rock', zh: '岩石', color: '#8b9eac', beh: ['solid'] },
  bush: { en: 'Berry bush', zh: '浆果丛', color: '#53c28b', beh: [] },
  crystal: { en: 'Crystal', zh: '能量晶石', color: '#50e9e5', beh: ['collect', 'spin', 'bounce'] },
  coin: { en: 'Star coin', zh: '星币', color: '#ffd45c', beh: ['collect', 'spin'] },
  star: { en: 'Power Star', zh: '星辉之星', color: '#ffd954', beh: ['collect', 'spin', 'bounce'] },
  heart: { en: 'Heart', zh: '爱心', color: '#ff7592', beh: ['heal', 'bounce'] },
  key: { en: 'Golden key', zh: '金钥匙', color: '#ffd859', beh: ['key', 'spin'] },
  door: { en: 'Ancient gate', zh: '古老石门', color: '#c9935b', beh: ['door', 'solid'] },
  chest: { en: 'Treasure chest', zh: '宝箱', color: '#e09f56', beh: ['chest', 'solid'] },
  portal: { en: 'Portal', zh: '传送门', color: '#9b82ff', beh: ['goal', 'particles'] },
  crate: { en: 'Crate', zh: '木箱', color: '#dc9e5c', beh: ['solid'] },
  barrel: { en: 'Barrel', zh: '木桶', color: '#b57b4c', beh: ['solid'] },
  spring: { en: 'Bounce pad', zh: '弹跳垫', color: '#ff859d', beh: ['spring'] },
  spike: { en: 'Spikes', zh: '尖刺', color: '#9bb0c1', beh: ['hazard'] },
  torch: { en: 'Torch', zh: '火把', color: '#ff9e54', beh: ['particles'] },
  sign: { en: 'Wooden sign', zh: '木牌', color: '#d7a56e', beh: ['talk'] },
  checkpoint: { en: 'Checkpoint flag', zh: '存档旗', color: '#63e6be', beh: ['checkpoint'] },
  bat: { en: 'Cave bat', zh: '洞穴蝙蝠', color: '#9d7bff', beh: ['patrol', 'hazard'] },
  ghost: { en: 'Wisp', zh: '小幽灵', color: '#b8e4ff', beh: ['wander', 'hazard'] },
  boss: { en: 'Shadow Warden', zh: '暗影守卫', color: '#ff6680', beh: ['boss', 'health', 'chase', 'hazard'] },
  fruit: { en: 'Sweet berry', zh: '甜果果', color: '#ff796b', beh: ['merge', 'push'] },
  house: { en: 'Cozy cottage', zh: '温馨小屋', color: '#ff8c75', beh: ['solid'] },
  puppy: { en: 'Sunny pup', zh: '阳光小狗', color: '#ffbe6b', beh: ['control', 'jump'] },
  knight: { en: 'Silver knight', zh: '银甲骑士', color: '#6ec6ff', beh: ['control', 'jump', 'melee'] },
  sword: { en: 'Starlight blade', zh: '星光剑', color: '#80eaff', beh: ['item', 'spin'] },
  shield: { en: 'Guardian shield', zh: '守护盾', color: '#70b5ff', beh: ['item', 'spin'] },
  car: { en: 'Speedster', zh: '疾风赛车', color: '#ff8065', beh: ['drive'] },
  ship: { en: 'Starship', zh: '星际飞船', color: '#83b7ff', beh: ['control', 'shoot'] },
  sparkles: { en: 'Stardust', zh: '星尘', color: '#6beaff', beh: ['particles'] },
  button: { en: 'Story button', zh: '故事按钮', color: '#48d8e8', beh: ['talk'] },
  voxel: { en: 'Voxel toy', zh: '积木模型', color: '#69dfef', beh: ['solid'] },
  creature: { en: 'Mochi', zh: '团子精灵', color: '#ff9ec4', beh: ['wander', 'talk'] },
};

function makeBehavior(type, overrides = {}) {
  const spec = BEHAVIOR_PARAMS[type] || {};
  const entry = { type, enabled: true };
  const keys = Object.keys(spec);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    // Preserve exact v1 behavior shape for v1 behaviors (jump omits variable unless specified)
    if (type === 'jump' && k === 'variable' && overrides.variable === undefined) continue;
    entry[k] = spec[k][0];
  }
  if (type === 'spell' && overrides.element === undefined) entry.element = 'fire';
  return Object.assign(entry, overrides);
}

function makeObj(kind, x = 0, z = 0, extra = {}, isZh = false) {
  const def = KIND_DEFAULTS[kind] || { en: kind, zh: kind, color: '#69dfef', beh: [] };
  const defaultBehs = (def.beh || []).map((t) => makeBehavior(t));
  return Object.assign(
    {
      id: uid(),
      kind,
      name: isZh ? def.zh : def.en,
      x,
      z,
      y: 0,
      scale: 1,
      rotation: 0,
      color: def.color,
      visible: true,
      billboard: 'upright',
      behaviors: defaultBehs,
    },
    extra,
  );
}

function makeScene(name, theme = 'forest', objects = [], extra = {}, isZh = false) {
  return Object.assign(
    {
      id: uid(),
      name,
      theme,
      map: defaultMap(theme),
      objects,
      transition: 'fade',
      story: {
        title: name,
        text: isZh ? '你的故事从这里开始，接下来会发生什么呢？' : 'Your story starts here. What happens next?',
        choices: [{ text: isZh ? '继续探索' : 'Keep exploring', target: 'close' }],
      },
    },
    extra,
  );
}

export const TEMPLATES = [
  {
    id: 'quest',
    name: 'Meadow Explorer',
    title: { en: 'Meadow Explorer', 'zh-CN': '微风草甸' },
    tag: 'Open 3D meadow adventure',
    subtitle: { en: 'Open 3D meadow adventure', 'zh-CN': '漫步山谷 · 收集晶石' },
    icon: 'diamond',
    color: '#51dbb7',
    mode: '3d',
    artKinds: ['explorer', 'house', 'crystal'],
  },
  {
    id: 'arcane',
    name: 'Arcane Vale RPG',
    title: { en: 'Arcane Vale RPG', 'zh-CN': '奥术幽谷' },
    tag: '1st-person sword & spells',
    subtitle: { en: '1st-person sword & spells', 'zh-CN': '第一人称 · 刀剑与元素法术' },
    icon: 'wand',
    color: '#9b7bff',
    mode: '3d',
    artKinds: ['explorer', 'sword', 'boss'],
  },
  {
    id: 'grandprix',
    name: 'Grand Horizon 3D Racing',
    title: { en: 'Grand Horizon 3D Racing', 'zh-CN': '地平线大奖赛' },
    tag: '3D circuit & CPU rivals',
    subtitle: { en: '3D circuit & CPU rivals', 'zh-CN': '3D 环山赛道 · 劲敌竞速' },
    icon: 'trophy',
    color: '#ff9254',
    mode: '3d',
    artKinds: ['car', 'checkpoint', 'star'],
  },
  {
    id: 'planetfolk',
    name: 'Tiny Planetfolk',
    title: { en: 'Tiny Planetfolk', 'zh-CN': '小小星球人' },
    tag: 'Walk around a 3D globe',
    subtitle: { en: 'Walk around a 3D globe', 'zh-CN': '漫步 3D 小星球 · 自由雕琢' },
    icon: 'planet',
    color: '#56d9c9',
    mode: '3d',
    artKinds: ['explorer', 'creature', 'tree'],
  },
  {
    id: 'wilds',
    name: 'Endless Wilds',
    title: { en: 'Endless Wilds', 'zh-CN': '无尽旷野' },
    tag: 'Infinite streaming hills',
    subtitle: { en: 'Endless hills & loyal pup', 'zh-CN': '无尽山川 · 萌犬相伴' },
    icon: 'mountain',
    color: '#6edb8f',
    mode: '3d',
    artKinds: ['explorer', 'puppy', 'tree'],
  },
  {
    id: 'platformer',
    name: 'Sky Steps',
    title: { en: 'Sky Steps', 'zh-CN': '云端阶梯' },
    tag: 'Jump & run',
    subtitle: { en: 'Jump & run', 'zh-CN': '跳跃闯关 · 平台冒险' },
    icon: 'jump',
    color: '#8dd5a4',
    mode: '2d',
    artKinds: ['hero', 'crystal', 'portal'],
  },
  {
    id: 'shooter',
    name: 'Star Patrol',
    title: { en: 'Star Patrol', 'zh-CN': '星际巡航' },
    tag: 'Space shooter',
    subtitle: { en: 'Space shooter', 'zh-CN': '太空射击 · 守护星海' },
    icon: 'rocket',
    color: '#a89bff',
    mode: '2d',
    artKinds: ['ship', 'slime', 'star'],
  },
  {
    id: 'racing',
    name: 'Neon Rally',
    title: { en: 'Neon Rally', 'zh-CN': '霓虹拉力' },
    tag: 'Race to the finish',
    subtitle: { en: 'Race to the finish', 'zh-CN': '极速漂移 · 冲向终点' },
    icon: 'flag',
    color: '#ffaf77',
    mode: '3d',
    artKinds: ['car', 'crystal', 'checkpoint'],
  },
  {
    id: 'dungeon',
    name: 'Dungeon Delve',
    title: { en: 'Dungeon Delve', 'zh-CN': '地牢探秘' },
    tag: 'Keys, doors & loot',
    subtitle: { en: 'Keys, doors & loot', 'zh-CN': '寻找金钥 · 秘境寻宝' },
    icon: 'key',
    color: '#f5be62',
    mode: '3d',
    artKinds: ['knight', 'key', 'chest'],
  },
  {
    id: 'merge',
    name: 'Fruit Merge Island',
    title: { en: 'Fruit Merge Island', 'zh-CN': '果果合成岛' },
    tag: 'Bonk trees & merge fruit',
    subtitle: { en: 'Bonk trees & merge fruit', 'zh-CN': '撞树掉果 · 趣味合成' },
    icon: 'fruit',
    color: '#ff8597',
    mode: '3d',
    artKinds: ['puppy', 'fruit', 'house'],
  },
  {
    id: 'duel',
    name: 'Shadow Duel',
    title: { en: 'Shadow Duel', 'zh-CN': '暗影对决' },
    tag: 'Parry, dash & arena boss',
    subtitle: { en: 'Parry, dash & arena boss', 'zh-CN': '闪避弹反 · 首领决战' },
    icon: 'sword',
    color: '#ff7888',
    mode: '3d',
    artKinds: ['knight', 'sword', 'boss'],
  },
  {
    id: 'story',
    name: 'The Moon Door',
    title: { en: 'The Moon Door', 'zh-CN': '月之门' },
    tag: 'Choose your adventure',
    subtitle: { en: 'Choose your adventure', 'zh-CN': '分支剧情 · 互动童话' },
    icon: 'book',
    color: '#e69fdc',
    mode: '2d',
    artKinds: ['npc', 'portal', 'flower'],
  },
  {
    id: 'village',
    name: 'Cozy Village',
    title: { en: 'Cozy Village', 'zh-CN': '治愈小镇' },
    tag: 'Make friends & decorate',
    subtitle: { en: 'Make friends & decorate', 'zh-CN': '邻里漫步 · 悠闲装扮' },
    icon: 'home',
    color: '#76e0c2',
    mode: '3d',
    artKinds: ['house', 'puppy', 'flower'],
  },
  {
    id: 'petcare',
    name: 'Cozy Pet Care',
    title: { en: 'Cozy Pet Care', 'zh-CN': '萌宠养成' },
    tag: 'Sculpt, feed & chat',
    subtitle: { en: 'Sculpt, feed & chat', 'zh-CN': '喂食互动 · 软萌治愈' },
    icon: 'heart',
    color: '#ff96b8',
    mode: '3d',
    artKinds: ['puppy', 'heart', 'flower'],
  },
  {
    id: 'blank',
    name: 'Your next big idea',
    title: { en: 'Blank World', 'zh-CN': '空白世界' },
    tag: 'An empty playground',
    subtitle: { en: 'An empty playground', 'zh-CN': '自由沙盒 · 从零创造' },
    icon: 'plus',
    color: '#59d8f0',
    mode: '3d',
    artKinds: ['sparkles'],
  },
  {
    id: 'tactics',
    name: 'Starlight Tactics',
    title: { en: 'Starlight Tactics', 'zh-CN': '星光战棋' },
    tag: 'Isometric turn-based tactics',
    subtitle: { en: 'Isometric turn-based tactics', 'zh-CN': '等距回合制战棋' },
    icon: 'grid',
    color: '#6ce8ff',
    mode: '3d',
    artKinds: ['creature', 'knight', 'boss'],
  },
];

export const STARTERS = TEMPLATES;

export function makeProject(type = 'quest', lang = 'en') {
  const isZh = typeof lang === 'string' && lang.indexOf('zh') === 0;
  const tpl = TEMPLATES.find((t) => t.id === type) || TEMPLATES[0];
  const genre = tpl.id;
  const projName = isZh ? tpl.title['zh-CN'] : tpl.name;

  const p = {
    format: FORMAT,
    version: SCHEMA_VERSION,
    id: uid(),
    name: projName,
    genre,
    mode: tpl.mode,
    scenes: [],
    assets: [],
    world: { backdropAssetId: '' }, // Sparse default required by bridge-models.test.mjs:107
    rules: {
      lives: 3,
      timeLimit: 0,
      targetScore: genre === 'blank' ? 0 : 5,
    },
    camera: cameraDefaults(tpl.mode === '2d' ? 'flat' : 'iso'),
    sound: true,
    music: null,
    updated: Date.now(),
  };

  if (genre === 'quest') {
    // Upgraded Meadow Explorer: 3D third-person perspective, 64x64 lush rolling hills, Folk Explorer ('explorer'),
    // cottage nearby, and exact 23 objects in scenes[0] required by browser.mjs:10 & browser3d.mjs:8!
    p.camera = cameraDefaults('third');
    p.music = 'theme:meadow';
    const map1 = Object.assign({}, defaultMap('forest'), {
      worldShape: 'large',
      width: 64,
      depth: 64,
      hills: { amp: 2.2, freq: 0.045, octaves: 3, flatRadius: 6 },
    });
    const hy = (x, z) => Math.round(baseHeightAt(map1, x, z) * 100) / 100;

    const objs = [
      makeObj('explorer', -2.8, 2.2, { y: hy(-2.8, 2.2) }, isZh),
      makeObj('portal', 6.5, -5.5, { y: hy(6.5, -5.5) }, isZh),
      makeObj('npc', -3.8, -2.6, { y: hy(-3.8, -2.6), name: isZh ? '山谷向导阿禾' : 'Guide Fern' }, isZh),
      makeObj('house', -6.4, -4.2, { y: hy(-6.4, -4.2), name: isZh ? '风车木屋' : 'Meadow Cottage', color: '#f2b36b', scale: 1.2 }, isZh),
      makeObj('slime', 4.4, 2.6, {
        y: hy(4.4, 2.6),
        behaviors: [{ type: 'patrol', enabled: true, speed: 1.4 }, { type: 'hazard', enabled: true }],
        path: [
          { x: 3.2, z: 1.6, y: hy(3.2, 1.6) },
          { x: 5.6, z: 1.6, y: hy(5.6, 1.6) },
          { x: 5.6, z: 3.8, y: hy(5.6, 3.8) },
          { x: 3.2, z: 3.8, y: hy(3.2, 3.8) },
        ],
      }, isZh),
    ];
    // 6 trees -> 11 objects
    [[-8.5, -1.5, 1.25], [-9.2, 4.6, 1.05], [-3.5, -6.8, 1.15], [8.2, -1.2, 1.2], [9.0, 4.2, 0.95], [3.2, -7.2, 1.0]]
      .forEach(([x, z, scale]) => objs.push(makeObj('tree', x, z, { y: hy(x, z), scale }, isZh)));
    // 5 varied pickups (2 crystals, 2 stars, 1 medallion coin) -> 16 objects (23 total)
    [
      [-0.8, 1.2, 'crystal', undefined],
      [1.2, -0.8, 'star', '#ffd954'],
      [3.0, -2.5, 'coin', '#ffd15c'],
      [4.8, -4.2, 'star', '#ffd954'],
      [-4.2, 0.6, 'crystal', undefined],
    ].forEach(([x, z, kind, col]) => objs.push(makeObj(kind, x, z, col ? { y: hy(x, z), color: col } : { y: hy(x, z) }, isZh)));
    // 3 rocks -> 19 objects
    [[-5.8, 4.2, 0.95], [6.2, -2.2, 0.75], [-0.6, -5.2, 0.7]]
      .forEach(([x, z, scale]) => objs.push(makeObj('rock', x, z, { y: hy(x, z), scale }, isZh)));
    // 4 flowers -> exact 23 objects!
    [[-4.4, 3.0], [1.4, 4.2], [5.4, -5.8], [-2.2, -4.0]]
      .forEach(([x, z]) => objs.push(makeObj('flower', x, z, { y: hy(x, z), scale: 0.75 }, isZh)));

    const sc1 = makeScene(isZh ? '微风草甸' : 'Whispering Meadow', 'forest', objs, { map: map1 }, isZh);
    sc1.story = {
      title: isZh ? '你好，森系旅人！' : 'Hello, explorer!',
      text: isZh
        ? '漫步在微风轻拂的翠绿山谷，收集五颗闪亮晶石，唤醒远处的月光传送门吧。'
        : 'Roam the sunlit green valley, gather five glowing crystals, and step through the shimmering portal.',
      choices: [{ text: isZh ? '出发探索！' : 'Let’s explore!', target: 'close' }],
    };
    const sc2 = makeScene(isZh ? '星夜彼端' : 'Beyond the portal', 'night', [
      makeObj('explorer', -4, 0, {}, isZh),
      makeObj('npc', 0, -2, {}, isZh),
      makeObj('crystal', -1, 1, {}, isZh),
      makeObj('crystal', 2, -1, {}, isZh),
      makeObj('crystal', 4, 2, {}, isZh),
      makeObj('portal', 5, -3, {}, isZh),
      makeObj('tree', -5, -4, {}, isZh),
      makeObj('tree', 5, 4, {}, isZh),
    ], {}, isZh);
    p.scenes = [sc1, sc2];
  } else if (genre === 'platformer') {
    // Exact traversable layout verified by tests/world.test.mjs:21 & browser-world.mjs:44
    p.camera = cameraDefaults('side');
    p.world = { backdropAssetId: '', style: 'retro64', styleParams: { pixelScale: 2, contrast: 1.08, outline: 0.35 } };
    p.rules.targetScore = 4;
    const s = makeScene(isZh ? '跃向云端' : 'A hop into the sky', 'forest', [
      makeObj('hero', -17, 0.5, {
        y: 1,
        behaviors: [{ type: 'control', speed: 4.2, enabled: true }, { type: 'jump', power: 8, enabled: true }],
      }, isZh),
      ...[-12, -4, 5, 13].map((x, i) => makeObj(i % 2 ? 'star' : 'coin', x, 0.5, { y: i % 2 ? 3 : 2, color: '#ffd954' }, isZh)),
      makeObj('portal', 17, 0.5, { y: 1 }, isZh),
    ], {}, isZh);
    s.map = Object.assign({}, defaultMap('forest'), { width: 40, depth: 8, base: false, decorated: false, blocks: [] });
    for (let x = -20; x < 20; x++) {
      if ((x > -10 && x < -7) || (x > 2 && x < 5)) continue;
      s.map.blocks.push({ x, y: 0, z: 0, shape: 'cube', tile: 'grass' });
    }
    for (const x of [-5, -4, -3, 12, 13, 14]) {
      s.map.blocks.push({ x, y: 2, z: 0, shape: 'slab', tile: 'brick' });
    }
    p.scenes = [s];
  } else if (genre === 'shooter') {
    p.rules.targetScore = 6;
    const s = makeScene(isZh ? '星海巡逻' : 'The star field', 'space', [
      makeObj('ship', 0, 4.2, {}, isZh),
      ...[-5, -3, -1, 1, 3, 5].map((x, i) => makeObj('slime', x, -3 + (i % 2), {
        name: isZh ? '星际果冻' : 'Space jelly',
        color: '#bd97ff',
        behaviors: [{ type: 'patrol', enabled: true, speed: 1.4 }, { type: 'hazard', enabled: true }],
        path: [{ x: x - 1, z: -3 }, { x: x + 1, z: -3 }, { x: x + 1, z: 0 }],
      }, isZh)),
    ], {}, isZh);
    s.story = {
      title: isZh ? '欢迎来到星际巡航' : 'Welcome to Star Patrol',
      text: isZh ? '驾驶飞船穿越星海，清除六只星际果冻！' : 'Fly through the star field and clear the six space jellies.',
      choices: [{ text: isZh ? '准备起飞' : 'Ready for takeoff', target: 'close' }],
    };
    p.scenes = [s];
  } else if (genre === 'racing') {
    p.rules.targetScore = 4;
    p.rules.timeLimit = 90;
    const s = makeScene(isZh ? '青霓赛道' : 'Cyan circuit', 'race', [
      makeObj('car', -5, 3, { rotation: Math.PI / 2 }, isZh),
      ...[[0, 3], [5, 0], [0, -3], [-5, 0]].map(([x, z], i) => makeObj('crystal', x, z, {
        name: isZh ? `检查点 ${i + 1}` : `Checkpoint ${i + 1}`,
        scale: 1.2,
      }, isZh)),
      ...[-2, 0, 2].map((x) => makeObj('tree', x, 0, { scale: 0.8 }, isZh)),
      makeObj('rock', -1, 1, { scale: 0.8 }, isZh),
    ], {}, isZh);
    s.story = {
      title: isZh ? '欢迎来到霓虹拉力' : 'Welcome to Neon Rally',
      text: isZh ? '在倒计时结束前收集全部四个赛道检查点！' : 'Collect four checkpoints before the timer ends.',
      choices: [{ text: isZh ? '开始竞速' : 'Let’s race', target: 'close' }],
    };
    p.scenes = [s];
  } else if (genre === 'dungeon') {
    // CROGUEL2-inspired torchlit labyrinth: key -> locked vault door -> treasure & portal
    p.music = 'theme:dungeon';
    p.rules.targetScore = 4;
    p.rules.lives = 4;
    const objs = [
      makeObj('knight', -6, 3.5, {
        behaviors: [
          makeBehavior('control', { speed: 4.3 }),
          makeBehavior('jump', { power: 6.5 }),
          makeBehavior('melee', { damage: 1, range: 1.3, cooldown: 0.32 }),
          makeBehavior('dash', { speed: 12, cooldown: 0.65 }),
        ],
      }, isZh),
      makeObj('key', -5.5, -3.5, {
        color: '#ffd859',
        group: 'gold',
        behaviors: [makeBehavior('key', { color: 'gold' }), makeBehavior('spin', { speed: 2 })],
      }, isZh),
      makeObj('door', 3.5, 0.5, {
        color: '#ffd859',
        group: 'vault',
        behaviors: [makeBehavior('door', { color: 'gold' }), makeBehavior('solid')],
      }, isZh),
      makeObj('chest', 5.6, 2.2, {
        behaviors: [makeBehavior('chest')],
      }, isZh),
      makeObj('portal', 6.2, -2.5, {}, isZh),
      makeObj('sword', -2.5, 2.5, {
        behaviors: [makeBehavior('collect'), makeBehavior('spin', { speed: 1.8 })],
      }, isZh),
      makeObj('coin', -1, -2.5, {}, isZh),
      makeObj('coin', 5.2, 0, {}, isZh),
      makeObj('heart', 0.5, 3.2, {}, isZh),
      makeObj('bat', -1.5, 0, {
        behaviors: [
          makeBehavior('patrol', { speed: 2.1 }),
          makeBehavior('hazard'),
          makeBehavior('health', { hp: 2 }),
        ],
        path: [{ x: -2.5, z: -2.5 }, { x: -2.5, z: 2.5 }, { x: 0.8, z: 2.5 }, { x: 0.8, z: -2.5 }],
      }, isZh),
      makeObj('slime', 4.8, -0.5, {
        behaviors: [
          makeBehavior('chase', { speed: 1.8, range: 4.5 }),
          makeBehavior('hazard'),
          makeBehavior('health', { hp: 2 }),
        ],
      }, isZh),
      makeObj('torch', -6.8, 0, {}, isZh),
      makeObj('torch', 2.2, -2.2, {}, isZh),
      makeObj('torch', 2.2, 2.2, {}, isZh),
      makeObj('barrel', -4, 0.5, {}, isZh),
    ];
    const map = Object.assign({}, defaultMap('dungeon'), { tileset: 'stone', decorated: false, blocks: [] });
    // Vault dividing wall with gap at z=0 for the locked golden door
    for (let z = -6; z < 6; z++) {
      if (z === 0) continue;
      map.blocks.push({ x: 3, y: 0, z, shape: 'cube', tile: 'brick' });
      map.blocks.push({ x: 3, y: 1, z, shape: 'cube', tile: 'brick' });
    }
    map.blocks.push({ x: 3, y: 0, z: 0, shape: 'arch', tile: 'stone', rot: 1 });
    for (const [bx, bz] of [[-3, -2], [-3, -1], [0, -4], [0, -3]]) {
      map.blocks.push({ x: bx, y: 0, z: bz, shape: 'cube', tile: 'stone' });
    }

    const s = makeScene(isZh ? '沉没石殿' : 'The Sunken Hall', 'dungeon', objs, {
      map,
      weather: 'fog',
      logic: [
        {
          id: uid(),
          when: { type: 'collect', args: { kind: 'key' } },
          if: [],
          do: [{ type: 'say', args: { text: isZh ? '拿到金钥匙了！去打开东侧石门吧！' : 'Golden key found! Unlock the eastern vault!' } }],
          once: true,
        },
      ],
      story: {
        title: isZh ? '地牢探秘' : 'Dungeon Delve',
        text: isZh
          ? '穿过火把照亮的石殿，寻回金钥匙，挥剑击退守卫并开启宝库之门！'
          : 'Claim the golden key in the torchlit labyrinth, fend off dungeon guards, and unlock the eastern vault.',
        choices: [{ text: isZh ? '拔剑出发' : 'Enter the hall', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'merge') {
    // Dog Balls-inspired: puppy bonks trees, pushes & merges fruit up the ladder!
    p.music = 'theme:meadow';
    p.rules.lives = 5;
    p.rules.targetScore = 6;
    const objs = [
      makeObj('puppy', 0, 2.6, {
        behaviors: [
          makeBehavior('control', { speed: 4.5 }),
          makeBehavior('jump', { power: 6.5 }),
          makeBehavior('dash', { speed: 11, cooldown: 0.6 }),
        ],
      }, isZh),
      makeObj('house', 0, -4.2, {
        name: isZh ? '菠萝大屋' : 'Pineapple House',
        color: '#ffca58',
        scale: 1.25,
      }, isZh),
      makeObj('portal', 6.2, -3.8, {}, isZh),
      makeObj('npc', -5.6, -3.2, {
        name: isZh ? '果园管家' : 'Orchard Keeper',
      }, isZh),
      ...[[-5.5, 1.5], [5.5, 1.5], [-3.2, -2.2], [3.2, -2.2]].map(([x, z]) => makeObj('tree', x, z, {
        behaviors: [
          makeBehavior('solid'),
          makeBehavior('spawner', { every: 5, max: 5, onHit: true }),
        ],
      }, isZh)),
      // Pairs of tier-1 & tier-2 fruits ready to bump and merge immediately!
      ...[[-2.2, 0.8, 1, '#ff6b7a'], [-1.1, 0.8, 1, '#ff6b7a'], [1.1, 0.8, 1, '#ff6b7a'], [2.2, 0.8, 1, '#ff6b7a'],
          [-1.6, -0.8, 2, '#ff9f54'], [1.6, -0.8, 2, '#ff9f54']].map(([x, z, tier, color]) => makeObj('fruit', x, z, {
        scale: 0.85 + tier * 0.12,
        color,
        behaviors: [
          makeBehavior('merge', { tier }),
          makeBehavior('push'),
        ],
      }, isZh)),
      ...[[-6.2, -1], [6.2, -1], [-2, 3.8], [2, 3.8]].map(([x, z]) => makeObj('flower', x, z, { scale: 0.75 }, isZh)),
    ];
    const map = Object.assign({}, defaultMap('forest'), { width: 18, depth: 12, tileset: 'grass' });
    const s = makeScene(isZh ? '阳光果果岛' : 'Sunny Orchard Island', 'forest', objs, {
      map,
      story: {
        title: isZh ? '果果合成岛' : 'Fruit Merge Island',
        text: isZh
          ? '扮演阳光小狗在果园奔跑！把相同等级的果果推到一起合成升级，攒满分数开启传送门。'
          : 'Play as Sunny the pup! Bump matching fruits together to merge them into bigger treats and power the island portal.',
        choices: [{ text: isZh ? '汪汪出发！' : 'Woof! Let’s play', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'duel') {
    // Oathbound-inspired 3D arena duel: knight vs multi-phase Shadow Warden boss
    p.camera = cameraDefaults('third');
    p.music = 'theme:dungeon';
    p.rules.lives = 5;
    p.rules.targetScore = 1;
    const objs = [
      makeObj('knight', 0, 4.2, {
        behaviors: [
          makeBehavior('control', { speed: 4.6 }),
          makeBehavior('jump', { power: 6.5 }),
          makeBehavior('melee', { damage: 1, range: 1.5, cooldown: 0.3 }),
          makeBehavior('parry'),
          makeBehavior('dash', { speed: 13, cooldown: 0.55 }),
        ],
      }, isZh),
      makeObj('boss', 0, -2.8, {
        scale: 1.45,
        behaviors: [
          makeBehavior('boss', { phases: 3 }),
          makeBehavior('health', { hp: 6 }),
          makeBehavior('chase', { speed: 2.1, range: 9 }),
          makeBehavior('projectile', { speed: 6, cooldown: 1.8, range: 10 }),
          makeBehavior('hazard'),
        ],
      }, isZh),
      makeObj('heart', -5.2, 0, {}, isZh),
      makeObj('heart', 5.2, 0, {}, isZh),
      makeObj('shield', -3.5, 3.2, { behaviors: [makeBehavior('collect'), makeBehavior('spin', { speed: 1.6 })] }, isZh),
      ...[[-6, -4], [6, -4], [-6, 4], [6, 4]].map(([x, z]) => makeObj('torch', x, z, {}, isZh)),
    ];
    const map = Object.assign({}, defaultMap('night'), { width: 18, depth: 14, tileset: 'stone', decorated: false, blocks: [] });
    for (const [px, pz] of [[-6, -4], [6, -4], [-6, 4], [6, 4], [-6, 0], [6, 0]]) {
      map.blocks.push({ x: px, y: 0, z: pz, shape: 'pillar', tile: 'stone' });
    }
    const s = makeScene(isZh ? '誓约试炼场' : 'Proving Grounds', 'night', objs, {
      map,
      weather: 'stars',
      logic: [
        {
          id: uid(),
          when: { type: 'defeat', args: { kind: 'boss' } },
          if: [],
          do: [
            { type: 'score', args: { value: 1 } },
            { type: 'win', args: {} },
          ],
          once: true,
        },
      ],
      story: {
        title: isZh ? '暗影对决' : 'Shadow Duel',
        text: isZh
          ? '步入星夜试炼场！把握时机挥剑、冲刺闪避或弹反飞弹，击败三阶段暗影守卫！'
          : 'Step into the starlit arena! Strike with your blade, dash clear of fire, or parry projectiles to defeat the Shadow Warden.',
        choices: [{ text: isZh ? '拔剑迎战' : 'Draw your blade', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'story') {
    // Exact invariants required by tests/world.test.mjs:17 & browser.mjs:16
    p.rules.targetScore = 0;
    const a = makeScene(isZh ? '神秘之门' : 'A mysterious door', 'night', [
      makeObj('hero', -3, 2, {}, isZh),
      makeObj('npc', -1, -1, {}, isZh),
      makeObj('portal', 4, -2, {}, isZh),
      makeObj('tree', -5, -3, {}, isZh),
      makeObj('tree', 5, 3, {}, isZh),
    ], {}, isZh);
    const b = makeScene(isZh ? '月光花园' : 'The moon garden', 'forest', [
      makeObj('hero', -4, 2, {}, isZh),
      makeObj('npc', 0, 0, {}, isZh),
      makeObj('flower', -2, -2, {}, isZh),
      makeObj('flower', 2, 2, {}, isZh),
      makeObj('crystal', 4, -3, {}, isZh),
    ], {}, isZh);
    const c = makeScene(isZh ? '星辰大海' : 'A sea of stars', 'space', [
      makeObj('hero', -3, 0, {}, isZh),
      makeObj('npc', 1, -1, {}, isZh),
      makeObj('sparkles', 3, 2, {}, isZh),
    ], {}, isZh);
    a.story = {
      title: isZh ? '月之门' : 'The Moon Door',
      text: isZh
        ? '轻柔的声音低语道：“一扇门通往月光花园，另一扇门通向璀璨星海。”你会推开哪一扇？'
        : 'A tiny voice whispers: “One door leads to the moon garden. The other leads to the stars.” Which will you choose?',
      choices: [
        { text: isZh ? '🌙 前往月光花园' : '🌙 The moon garden', target: b.id },
        { text: isZh ? '✦ 追随璀璨星辰' : '✦ Follow the stars', target: c.id },
      ],
    };
    b.story = {
      title: isZh ? '云中花园' : 'A garden in the sky',
      text: isZh
        ? '月光花缓缓绽放，小同伴送给你一颗闪亮的晶石。你找到了温暖的归宿。'
        : 'The moonflowers begin to glow. A small friend gives you a crystal. You have found a place to call home.',
      choices: [
        { text: isZh ? '重新选择' : 'Play again', target: a.id },
        { text: isZh ? '漫步花园' : 'Explore the garden', target: 'close' },
      ],
    };
    c.story = {
      title: isZh ? '星辰大海' : 'A sea of stars',
      text: isZh
        ? '你在星辰之间轻盈跃动，身后洒下一串星光。旅途才刚刚开始。'
        : 'You leap from star to star, leaving a trail of light. The universe is bigger than you imagined. Your adventure has just begun.',
      choices: [
        { text: isZh ? '试试另一扇门' : 'Try the other door', target: a.id },
        { text: isZh ? '继续漫游' : 'Keep exploring', target: 'close' },
      ],
    };
    p.scenes = [a, b, c];
  } else if (genre === 'village') {
    // Crumpet Cove / Fizzy Business cozy sandbox with built-in <1.4KB Voxel Cottage + Mochi Creature!
    p.music = 'theme:moonlight';
    p.rules.lives = 5;
    p.rules.targetScore = 4;
    const voxId = uid();
    p.assets.push({
      id: voxId,
      name: isZh ? '积木茶屋' : 'Voxel Tea House',
      kind: 'voxel',
      voxel: makeVoxelStamp('cottage'),
    });
    const mochiAsset = makeShowcaseCreature(lang);
    p.assets.push(mochiAsset);
    const objs = [
      makeObj('hero', -1.5, 2.5, {}, isZh),
      makeObj('puppy', -3.2, 2.8, {
        name: isZh ? '跟屁虫小狗' : 'Pip the Pup',
        behaviors: [makeBehavior('follow', { speed: 2.2 })],
      }, isZh),
      makeObj('creature', 1.6, 1.8, {
        name: mochiAsset.name,
        assetId: mochiAsset.id,
        color: '#ff9ec4',
        behaviors: [makeBehavior('wander', { speed: 1.3 }), makeBehavior('talk')],
      }, isZh),
      makeObj('voxel', 0, -2.6, {
        name: isZh ? '积木茶屋' : 'Voxel Tea House',
        assetId: voxId,
        scale: 1.4,
      }, isZh),
      makeObj('house', -5.2, -2.2, { color: '#ff967d' }, isZh),
      makeObj('house', 5.2, -2.2, { color: '#78c6ff' }, isZh),
      makeObj('npc', -2.8, -0.8, { name: isZh ? '面包师阿团' : 'Baker Pip' }, isZh),
      makeObj('npc', 2.8, -0.8, { name: isZh ? '花匠小禾' : 'Flora' }, isZh),
      makeObj('sign', 0, 0.5, { name: isZh ? '欢迎路牌' : 'Town Sign' }, isZh),
      makeObj('portal', 6.4, 3.2, {}, isZh),
      ...[[-4, 1.5], [4, 1.5], [-1.5, -4.2], [1.5, -4.2]].map(([x, z]) => makeObj('coin', x, z, {}, isZh)),
      ...[[-6.5, 1], [6.5, 1], [-6.5, -4], [6.5, -4]].map(([x, z]) => makeObj('tree', x, z, {}, isZh)),
      ...[[-3.6, -3.5], [3.6, -3.5], [-2, 3.8], [2, 3.8]].map(([x, z]) => makeObj('flower', x, z, { scale: 0.8 }, isZh)),
    ];
    const map = Object.assign({}, defaultMap('village'), { width: 18, depth: 12, tileset: 'grass', tiles: [] });
    for (let x = -5; x <= 5; x++) map.tiles.push({ x, z: 0, tile: 'wood' });
    for (let z = -2; z <= 3; z++) map.tiles.push({ x: 0, z, tile: 'wood' });

    const s = makeScene(isZh ? '暖风广场' : 'Sunbeam Square', 'village', objs, {
      map,
      story: {
        title: isZh ? '欢迎来到治愈小镇' : 'Welcome to Cozy Village',
        text: isZh
          ? '和小狗一起在暖风广场散步，与邻居聊天，欣赏 3D 积木茶屋，收集四枚星币开启星夜庆典！'
          : 'Stroll around Sunbeam Square with your pup, chat with neighbours, admire the 3D Voxel Tea House, and gather four star coins.',
        choices: [{ text: isZh ? '悠闲漫步' : 'Take a stroll', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'petcare') {
    p.world = { backdropAssetId: '', style: 'watercolor' };
    p.music = 'theme:sky';
    p.rules.lives = 5;
    p.rules.targetScore = 3;

    const petAsset = makeShowcaseCreature(lang);
    petAsset.name = isZh ? '麻薯小狗' : 'Mochi Pup';
    if (petAsset.creature) {
      petAsset.creature.voice = { style: 'cozy', pitch: 1.28 };
      if (petAsset.creature.clay) {
        petAsset.creature.clay.preset = 'pet';
        petAsset.creature.clay.color = '#ffd7ba';
        petAsset.creature.clay.palette = ['#ffd7ba', '#fff1e6', '#ff8fab', '#3d2c2e', '#ffffff'];
      }
      if (petAsset.creature.rig) {
        petAsset.creature.rig.preset = 'quadruped';
      }
      petAsset.creature.clips = {};
    }
    p.assets.push(petAsset);

    const objs = [
      makeObj('hero', -2.6, 2.2, { name: isZh ? '小饲养员' : 'Caretaker' }, isZh),
      makeObj('creature', -1.2, 1.3, {
        name: petAsset.name,
        assetId: petAsset.id,
        color: '#ffd7ba',
        scale: 1.15,
        behaviors: [makeBehavior('talk'), makeBehavior('follow', { speed: 1.6 })],
        voice: { style: 'cozy', pitch: 1.28 },
        vfx: { preset: 'hearts', trigger: 'onTalk' },
        dialogue: {
          mode: 'bubble',
          speaker: petAsset.name,
          voice: { style: 'cozy', pitch: 1.28 },
          text: isZh
            ? '汪呜！我不小心把花园金钥匙吞进肚子里啦…能喂我一颗甜浆果吗？'
            : 'Arf! I accidentally swallowed the garden key... Wait — got a sweet berry?',
          choices: [
            {
              id: 'feed_key',
              text: isZh ? '喂甜浆果（吐出金钥匙！）' : 'Feed Berry (Drop Gold Key!)',
              action: 'key',
              value: 'gold',
              once: true,
              reply: isZh ? '啊呜~ 吐出一把闪亮金钥匙！快去开右边的花园门吧！' : 'Nom nom~ Out popped a shiny gold key! Try the garden gate!',
            },
            {
              id: 'rub_score',
              text: isZh ? '摸摸小脑袋（心情 +2 分）' : 'Belly Rub (+2 pts)',
              action: 'score',
              value: 2,
              once: true,
              reply: isZh ? '开心地摇起尾巴~ 好舒服呀！' : '*happy tail wags* So cozy!!',
            },
            {
              id: 'snack_heal',
              text: isZh ? '喂小饼干（+1 爱心）' : 'Give Biscuit (+1 ♥)',
              action: 'heal',
              value: 1,
              reply: isZh ? '嘎嘣脆！元气满满！' : 'Crunchy! Full of energy!',
            },
            {
              id: 'bye',
              text: isZh ? '一会儿再玩' : 'See you soon',
              action: 'close',
            },
          ],
        },
      }, isZh),
      makeObj('house', -4.2, -3.0, { name: isZh ? '宠物小屋' : 'Pet Cottage', color: '#ffb4a2' }, isZh),
      makeObj('door', 5.5, -1.5, {
        name: isZh ? '花园木门' : 'Garden Gate',
        behaviors: [makeBehavior('door', { color: 'gold' }), makeBehavior('solid')],
      }, isZh),
      makeObj('portal', 7.0, -2.0, {
        name: isZh ? '暖阳花园门' : 'Sunlit Meadow',
        vfx: { preset: 'sparkle', trigger: 'always' },
      }, isZh),
      makeObj('fruit', -1.8, -1.4, {
        name: isZh ? '甜浆果' : 'Sweet Berry',
        color: '#ff6b8b',
        behaviors: [makeBehavior('collect'), makeBehavior('bounce', { speed: 2.4 })],
      }, isZh),
      makeObj('star', 1.8, 2.2, {
        name: isZh ? '快乐星星' : 'Happy Star',
        behaviors: [makeBehavior('collect'), makeBehavior('spin', { speed: 1.8 })],
      }, isZh),
      makeObj('coin', -4.8, 1.2, { name: isZh ? '零食金币' : 'Snack Coin' }, isZh),
      makeObj('heart', 2.4, -2.8, { name: isZh ? '爱心点心' : 'Heart Treat' }, isZh),
      ...[[-6.0, 0.8], [6.0, 1.4], [-5.8, -4.0], [3.6, -4.2]].map(([x, z]) => makeObj('tree', x, z, {
        color: '#f4a2b8',
        vfx: { preset: 'sakura', trigger: 'always' },
      }, isZh)),
      ...[[-3.6, 3.6], [3.4, 3.6], [-0.4, 3.8], [1.2, -3.8]].map(([x, z]) => makeObj('flower', x, z, { scale: 0.85 }, isZh)),
    ];

    const map = Object.assign({}, defaultMap('village'), { width: 18, depth: 12, tileset: 'grass', tiles: [], blocks: [] });
    for (let x = -4; x <= 5; x++) map.tiles.push({ x, z: 0, tile: 'wood' });
    for (let z = -3; z <= 3; z++) map.tiles.push({ x: 0, z, tile: 'wood' });
    // Secret garden hedge enclosing the Sunlit Meadow portal behind the locked Gold Garden Gate
    for (const [bx, bz] of [[5, -4], [5, -3], [5, -1], [5, 0], [6, -4], [7, -4], [8, -4], [6, 0], [7, 0], [8, 0], [8, -3], [8, -2], [8, -1]]) {
      map.blocks.push({ x: bx, y: 0, z: bz, shape: 'cube', tile: 'grass' });
      map.blocks.push({ x: bx, y: 1, z: bz, shape: 'cube', tile: 'grass' });
    }
    map.blocks.push({ x: 5, y: 0, z: -2, shape: 'arch', tile: 'wood', rot: 1 });

    const s = makeScene(isZh ? '奶油宠物园' : 'Creamy Pet Garden', 'village', objs, {
      map,
      story: {
        title: isZh ? '欢迎来到萌宠养成园' : 'Welcome to Cozy Pet Care',
        text: isZh
          ? '靠近麻薯小狗按 E 或直接点击它互动喂食！喂甜浆果让它吐出金钥匙打开花园门，收集甜浆果和星星即可过关，或点击「✦ 二创编辑」亲手重塑外观与声音！'
          : 'Walk up to Mochi Pup and press E or tap it to chat and feed berries! Get the gold key back to unlock the Garden Gate, collect treats, or remix its look & voice!',
        choices: [{ text: isZh ? '开始养宠！' : 'Play with Mochi!', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'arcane') {
    // 1st-Person Arcane Vale RPG: aurora night skybox, sculpted 3D arms + sword/fireball, clear courtyard sightlines & Chibi Bunny companion
    p.camera = cameraDefaults('first');
    p.world = { backdropAssetId: '', skybox: 'aurora', hurt: 'knockback' };
    p.controls = { layout: 'rpg-bar' };
    p.music = 'theme:dungeon';
    p.rules.lives = 5;
    p.rules.targetScore = 5;

    const map = Object.assign({}, defaultMap('night'), {
      worldShape: 'large',
      width: 64,
      depth: 64,
      tileset: 'stone',
      decorated: false,
      hills: { amp: 2.6, freq: 0.04, octaves: 3, flatRadius: 16 },
      blocks: [],
      tiles: [],
    });
    const hy = (x, z) => Math.round(baseHeightAt(map, x, z) * 100) / 100;

    // Textured stone & brick courtyard leading north (-Z) with clear unobstructed center sightline
    for (let z = -18; z <= 10; z++) {
      for (let x = -4; x <= 4; x++) {
        const isCenterPath = Math.abs(x) <= 2;
        map.tiles.push({ x, z, tile: isCenterPath ? 'brick' : 'stone' });
      }
    }
    // Flanking textured stone ruin columns & broken low walls (keep center x = -3..3 wide open for level 1st-person combat)
    for (const zRuin of [4, 0, -5, -10, -15]) {
      const gy = Math.max(0, Math.round(hy(4, zRuin)));
      for (const px of [-4, 4]) {
        map.blocks.push({ x: px, y: gy, z: zRuin, shape: 'pillar', tile: 'stone' });
        map.blocks.push({ x: px, y: gy + 1, z: zRuin, shape: 'pillar', tile: 'stone' });
        if (zRuin === 0 || zRuin === -10) {
          map.blocks.push({ x: px, y: gy + 2, z: zRuin, shape: 'slab', tile: 'stone' });
        }
      }
    }
    for (const [rx, rz] of [[-5, 2], [5, 2], [-5, -3], [5, -3], [-5, -8], [5, -8], [-5, -13], [5, -13]]) {
      const gy = Math.max(0, Math.round(hy(rx, rz)));
      map.blocks.push({ x: rx, y: gy, z: rz, shape: 'cube', tile: 'stone' });
      map.blocks.push({ x: rx, y: gy + 1, z: rz, shape: 'slab', tile: 'brick' });
    }

    // Scenic Chibi Bunny Companion beside Sage Lyra
    const auroraBunny = makeShowcaseCreature(lang);
    auroraBunny.name = isZh ? '星光兔伙伴' : 'Aurora Bunny';
    if (auroraBunny.creature) {
      auroraBunny.creature.voice = { style: 'cozy', pitch: 1.32 };
      if (auroraBunny.creature.clay) {
        auroraBunny.creature.clay.color = '#ffd6ec';
        auroraBunny.creature.clay.palette = ['#ffd6ec', '#fff5fa', '#7ce8ff', '#231c2e', '#ffffff'];
      }
    }
    p.assets.push(auroraBunny);

    const objs = [
      makeObj('explorer', 0, 9.5, {
        y: hy(0, 9.5),
        name: isZh ? '奥术行者' : 'Arcane Wanderer',
        color: '#52c7a3',
        behaviors: [
          makeBehavior('control', { speed: 4.8 }),
          makeBehavior('jump', { power: 6.5 }),
          makeBehavior('melee', { damage: 2, range: 1.6, cooldown: 0.32 }),
          makeBehavior('spell', { damage: 2, speed: 13, cooldown: 0.5, range: 18, element: 'fire' }),
          makeBehavior('dash', { speed: 12, cooldown: 0.6 }),
        ],
      }, isZh),
      makeObj('npc', -2.8, 6.2, {
        y: hy(-2.8, 6.2),
        name: isZh ? '星辉贤者' : 'Sage Lyra',
      }, isZh),
      makeObj('creature', -1.5, 6.6, {
        y: hy(-1.5, 6.6),
        name: auroraBunny.name,
        assetId: auroraBunny.id,
        color: '#ffd6ec',
        scale: 0.95,
        behaviors: [makeBehavior('talk')],
        voice: { style: 'cozy', pitch: 1.32 },
        vfx: { preset: 'sparkle', trigger: 'onTalk' },
        dialogue: {
          mode: 'bubble',
          speaker: auroraBunny.name,
          voice: { style: 'cozy', pitch: 1.32 },
          text: isZh
            ? '噗啾~ 前方庭院里聚集着暗影魔物与暗影守卫！正前方挥剑或施放火球就能直接击中它们！'
            : 'Puchu~ Shadow foes and the Shadow Warden wait straight ahead down the courtyard! Strike or cast fireballs right down the path!',
          choices: [
            {
              id: 'bunny_cheer',
              text: isZh ? '摸摸兔耳（+1 爱心）' : 'Pet Bunny (+1 ♥)',
              action: 'heal',
              value: 1,
              once: true,
              reply: isZh ? '元气满满！祝你大获全胜！' : 'Sparkling with courage! Go win the courtyard!',
            },
            {
              id: 'bunny_go',
              text: isZh ? '迎战庭院！' : 'Into the courtyard!',
              action: 'close',
            },
          ],
        },
      }, isZh),
      // Enemies positioned directly forward down the courtyard sightlines BEFORE the portal (-8..-16)
      ...[
        [0, 1.5],
        [-2.0, -3.5],
        [2.0, -6.5],
      ].map(([x, z]) => makeObj('slime', x, z, {
        y: hy(x, z),
        behaviors: [
          makeBehavior('chase', { speed: 1.9, range: 8 }),
          makeBehavior('hazard'),
          makeBehavior('health', { hp: 2 }),
        ],
      }, isZh)),
      ...[
        [-1.8, -9.0],
        [1.8, -11.5],
      ].map(([x, z]) => makeObj('bat', x, z, {
        y: hy(x, z) + 0.45,
        behaviors: [
          makeBehavior('patrol', { speed: 2.2 }),
          makeBehavior('fly'),
          makeBehavior('hazard'),
          makeBehavior('health', { hp: 2 }),
        ],
        path: [
          { x: x - 1.8, z, y: hy(x - 1.8, z) + 0.45 },
          { x: x + 1.8, z, y: hy(x + 1.8, z) + 0.45 },
        ],
      }, isZh)),
      makeObj('boss', 0, -14.0, {
        y: hy(0, -14.0),
        scale: 1.5,
        value: 5,
        name: isZh ? '暗影守卫' : 'Shadow Warden',
        behaviors: [
          makeBehavior('boss', { phases: 3 }),
          makeBehavior('health', { hp: 8 }),
          makeBehavior('chase', { speed: 2.0, range: 11 }),
          makeBehavior('projectile', { speed: 6, cooldown: 1.9, range: 12 }),
          makeBehavior('hazard'),
        ],
      }, isZh),
      makeObj('portal', 0, -18.5, {
        y: hy(0, -18.5),
        vfx: { preset: 'magic', trigger: 'always' },
      }, isZh),
      ...[[-1.6, 4.2], [1.6, -0.8], [0, -7.8], [-2.6, -12.5], [2.6, -12.5]].map(([x, z]) => makeObj('crystal', x, z, {
        y: hy(x, z),
      }, isZh)),
      makeObj('heart', -2.8, -2.2, { y: hy(-2.8, -2.2) }, isZh),
      makeObj('heart', 2.8, -9.8, { y: hy(2.8, -9.8) }, isZh),
      ...[[-3.6, 4.0], [3.6, 4.0], [-3.6, -5.0], [3.6, -5.0], [-3.6, -14.5], [3.6, -14.5]].map(([x, z]) => makeObj('torch', x, z, {
        y: hy(x, z),
        vfx: { preset: 'fire', trigger: 'always' },
      }, isZh)),
      ...[[-9, 5], [9, 5], [-11, -3], [11, -3], [-10, -13], [10, -13], [-6, -20], [6, -20]].map(([x, z]) => makeObj('tree', x, z, {
        y: hy(x, z),
        scale: 1.2,
        color: '#3c8f82',
      }, isZh)),
    ];

    const s = makeScene(isZh ? '极光圣谷' : 'Aurora Sanctum', 'night', objs, {
      map,
      weather: 'stars',
      story: {
        title: isZh ? '奥术幽谷' : 'Arcane Vale RPG',
        text: isZh
          ? '踏入极光石柱庭院！正前方魔物列阵迎敌，按 J/Z 挥动星光剑，按 U/I 或右键施放炽焰法球，直面并击败暗影守卫！'
          : 'Step into the torchlit stone courtyard! Foes await straight ahead — swing your blade (J/Z) and cast blazing fireballs (U/I or right-click) to vanquish the Shadow Warden.',
        choices: [{ text: isZh ? '咏唱出发' : 'Enter the vale', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'grandprix') {
    // Grand Horizon 3D Racing: low chase cam, 64x64 sweeping circuit, apex kerbs, checkered start/finish, boost pads & 3 CPU rival cars!
    p.camera = Object.assign(cameraDefaults('third'), { angle: 16, distance: 6.4, height: 2.8 });
    p.world = { backdropAssetId: '', skybox: 'sunset' };
    p.music = 'theme:circuit';
    p.rules.lives = 3;
    p.rules.timeLimit = 180;
    p.rules.targetScore = 6;

    const map = Object.assign({}, defaultMap('race'), {
      worldShape: 'large',
      width: 64,
      depth: 64,
      tileset: 'grass',
      decorated: false,
      hills: { amp: 1.3, freq: 0.035, octaves: 2, flatRadius: 25 },
      tiles: [],
      blocks: [],
    });
    const hy = (x, z) => Math.round(baseHeightAt(map, x, z) * 100) / 100;

    // Sweeping rounded-rectangle asphalt track (rx ~ 19, rz ~ 13, band width ~ 5) + Corners 1 & 2 red/white brick apex kerbs + checkered start/finish strip
    for (let z = -18; z <= 18; z++) {
      for (let x = -24; x <= 24; x++) {
        const cx = Math.max(-13, Math.min(13, x));
        const cz = Math.max(-7, Math.min(7, z));
        const dist = Math.hypot(x - cx, z - cz);
        if (dist >= 4.2 && dist <= 9.2) {
          const isStartFinish = x <= -15 && x >= -23 && (z === -2 || z === -3);
          const isWestBoost = Math.abs(x + 19) <= 1 && z >= 0 && z <= 2;
          const isNorthBoost = Math.abs(z + 13) <= 1 && x >= -1 && x <= 3;
          const isSouthBoost = Math.abs(z - 13) <= 1 && x >= -3 && x <= 1;
          if (isStartFinish) {
            map.tiles.push({ x, z, tile: ((x + z) & 1) === 0 ? 'brick' : 'stone' });
          } else if (isWestBoost) {
            map.tiles.push({ x, z, tile: 'conveyor' });
          } else if (isNorthBoost) {
            map.tiles.push({ x, z, tile: 'conveyor', rot: 1 });
          } else if (isSouthBoost) {
            map.tiles.push({ x, z, tile: 'conveyor', rot: 3 });
          } else {
            map.tiles.push({ x, z, tile: 'stone' });
          }
        } else {
          // Corner 1 (NW: x <= -12, z <= -6) & Corner 2 (NE: x >= 12, z <= -6) red/white apex & exit kerbs
          const isCorner1 = x <= -12 && z <= -6;
          const isCorner2 = x >= 12 && z <= -6;
          if ((isCorner1 || isCorner2) && ((dist >= 3.0 && dist < 4.2) || (dist > 9.2 && dist <= 10.2))) {
            map.tiles.push({ x, z, tile: ((x + z) & 1) === 0 ? 'brick' : 'stone' });
          }
        }
      }
    }
    // Low 3D apex kerb slabs tucked safely inside the inner grass apex of Corners 1 & 2 (never snagging the racing lane)
    for (const [kx, kz] of [[-15, -9], [-14, -10], [-13, -10], [15, -9], [14, -10], [13, -10]]) {
      const ky = Math.max(0, Math.round(hy(kx, kz)));
      map.blocks.push({ x: kx, y: ky, z: kz, shape: 'slab', tile: ((kx + kz) & 1) === 0 ? 'brick' : 'stone' });
    }
    // Start/finish gate spanning west straight at z = -2 (world center z = -1.5): outer pillars at x = -23, -15 + overhead crossbar at y: gy + 3
    const gy = Math.max(0, Math.round(hy(-19.5, -2)));
    for (const px of [-23, -15]) {
      for (let py = 0; py < 3; py++) {
        map.blocks.push({ x: px, y: gy + py, z: -2, shape: 'cube', tile: 'brick' });
      }
    }
    for (let bx = -23; bx <= -15; bx++) {
      map.blocks.push({ x: bx, y: gy + 3, z: -2, shape: 'cube', tile: (bx + 23) % 2 === 0 ? 'brick' : 'metal' });
    }

    // Clockwise loop waypoints along track centerline: pts[0] north and pts[N-1] south of start gate
    const trackWaypoints = [
      [-19.5, -5.0],
      [-19.5, -6.5],
      [-17.5, -11.5],
      [-12, -13.6],
      [0, -13.6],
      [12, -13.6],
      [17.5, -11.5],
      [19.5, -6],
      [19.5, 6],
      [17.5, 11.5],
      [12, 13.6],
      [0, 13.6],
      [-12, 13.6],
      [-17.5, 11.5],
      [-19.5, 8.0],
      [-19.5, 0.5],
    ].map(([x, z]) => ({ x, z, y: hy(x, z) }));

    const objs = [
      makeObj('car', -18.8, 4.5, {
        y: hy(-18.8, 4.5),
        rotation: Math.PI,
        name: isZh ? '地平线号' : 'Horizon GT',
        color: '#ff6b57',
        behaviors: [makeBehavior('drive', { speed: 8.6 })],
      }, isZh),
      makeObj('car', -20.5, 6.2, {
        y: hy(-20.5, 6.2),
        rotation: Math.PI,
        name: isZh ? '赤焰劲敌' : 'Blaze Rival',
        color: '#ffb703',
        behaviors: [makeBehavior('aiDrive', { speed: 7.4, skill: 0.85, laneOffset: -1.0, boost: 1.35 })],
        path: trackWaypoints,
      }, isZh),
      makeObj('car', -18.8, 7.9, {
        y: hy(-18.8, 7.9),
        rotation: Math.PI,
        name: isZh ? '蔚蓝劲敌' : 'Cobalt Rival',
        color: '#38bdf8',
        behaviors: [makeBehavior('aiDrive', { speed: 7.1, skill: 0.78, laneOffset: 0.9, boost: 1.35 })],
        path: trackWaypoints,
      }, isZh),
      makeObj('car', -20.5, 9.6, {
        y: hy(-20.5, 9.6),
        rotation: Math.PI,
        name: isZh ? '翠影劲敌' : 'Emerald Rival',
        color: '#34d399',
        behaviors: [makeBehavior('aiDrive', { speed: 6.8, skill: 0.72, laneOffset: -0.9, boost: 1.35 })],
        path: trackWaypoints,
      }, isZh),
      ...[[-19.5, -6], [-6, -13.6], [10, -13.6], [19.5, 0], [8, 13.6], [-8, 13.6]].map(([x, z], idx) => makeObj('star', x, z, {
        y: hy(x, z),
        name: isZh ? ('赛段星徽 ' + (idx + 1)) : ('Apex Star ' + (idx + 1)),
        scale: 1.15,
      }, isZh)),
      ...[[-10, 0], [0, 0], [10, 0], [-25, -10], [25, -10], [-25, 10], [25, 10], [0, -21], [0, 21]].map(([x, z]) => makeObj('tree', x, z, {
        y: hy(x, z),
        scale: 1.15,
      }, isZh)),
      makeObj('checkpoint', -16.5, -1.5, { y: hy(-16.5, -1.5) }, isZh),
    ];

    const s = makeScene(isZh ? '落日环山赛道' : 'Sunset Horizon Circuit', 'race', objs, {
      map,
      totalLaps: 3,
      story: {
        title: isZh ? '地平线大奖赛' : 'Grand Horizon 3D Racing',
        text: isZh
          ? '与三位电脑劲敌同场飞驰！压上金色加速带飙出极限尾焰，收集六枚赛段星徽夺下冠军！'
          : 'Line up on the Sunset Horizon grid against three rival racers! Hit golden boost strips and collect all six Apex Stars to take the trophy.',
        choices: [{ text: isZh ? '引擎轰鸣！' : 'Start engines!', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'planetfolk') {
    // Tiny Planetfolk: walkable 3D Cube-Sphere globe (radius 18, res 24) with cosmic Nebula skybox, radial gravity & Mochi!
    p.camera = cameraDefaults('third');
    p.world = { backdropAssetId: '', skybox: 'nebula' };
    p.controls = { layout: 'joystick' };
    p.music = 'theme:meadow';
    p.rules.lives = 5;
    p.rules.targetScore = 5;

    const planetSeed = 108;
    const pf = new PlanetField({ radius: 18, res: 24 }, planetSeed);
    const map = Object.assign({}, defaultMap('forest'), {
      worldShape: 'planet',
      seed: planetSeed,
      decorated: false,
      planet: { radius: 18, res: 24 },
    });

    const onGlobe = (dx, dy, dz, alt = 0) => {
      const len = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;
      const r = pf.sampleRadius(nx, ny, nz) + alt;
      return {
        x: Math.round(nx * r * 100) / 100,
        y: Math.round(ny * r * 100) / 100,
        z: Math.round(nz * r * 100) / 100,
      };
    };

    const mochiAsset = makeShowcaseCreature(lang);
    p.assets.push(mochiAsset);
    const cloverBunny = makeShowcaseCreature(lang);
    cloverBunny.name = isZh ? '糯米小兔' : 'Clover Bunny';
    if (cloverBunny.creature) {
      cloverBunny.creature.voice = { style: 'chirp', pitch: 1.35 };
      if (cloverBunny.creature.clay) {
        cloverBunny.creature.clay.color = '#e3f9ec';
        cloverBunny.creature.clay.palette = ['#e3f9ec', '#ffffff', '#ff9ec4', '#231c2e', '#7ce8ff'];
      }
    }
    p.assets.push(cloverBunny);

    const pHero = onGlobe(0, 1, 0.22);
    const pMochi = onGlobe(0.18, 0.96, 0.12);
    const pClover = onGlobe(-0.24, 0.92, -0.22);
    const pNpc = onGlobe(-0.22, 0.95, 0.14);
    const pPortal = onGlobe(0, -0.92, -0.38);

    const objs = [
      makeObj('explorer', pHero.x, pHero.z, {
        y: pHero.y,
        behaviors: [
          makeBehavior('control', { speed: 4.8 }),
          makeBehavior('jump', { power: 6.5 }),
        ],
      }, isZh),
      makeObj('creature', pMochi.x, pMochi.z, {
        y: pMochi.y,
        name: mochiAsset.name,
        assetId: mochiAsset.id,
        color: '#ff9ec4',
        behaviors: [makeBehavior('wander', { speed: 1.4 }), makeBehavior('talk')],
        voice: { style: 'cozy', pitch: 1.28 },
        dialogue: {
          mode: 'bubble',
          speaker: mochiAsset.name,
          voice: { style: 'cozy', pitch: 1.28 },
          text: isZh
            ? '噗啾~ 我刚刚滚过赤道，看到小星球南极藏着一座闪闪发光的星门呢！集齐五颗星辉之星一起去看看吧！'
            : 'Puchu~ I rolled past the equator and spotted a shimmering Star Gate tucked down at the South Pole! Gather all five Power Stars to open it!',
          choices: [
            {
              id: 'pat_mochi',
              text: isZh ? '摸摸团子（+1 爱心）' : 'Pat Mochi (+1 ♥)',
              action: 'heal',
              value: 1,
              reply: isZh ? '噗啾~ 顺着草坡一直往南走，翻到底部就能见到南极星门啦！' : 'Puchu~ Follow the grassy curve south all the way underneath to find the South Pole Star Gate!',
            },
            {
              id: 'go_mochi',
              text: isZh ? '一起去寻宝' : 'Let’s find them!',
              action: 'close',
            },
          ],
        },
      }, isZh),
      makeObj('creature', pClover.x, pClover.z, {
        y: pClover.y,
        name: cloverBunny.name,
        assetId: cloverBunny.id,
        color: '#e3f9ec',
        scale: 0.95,
        behaviors: [makeBehavior('wander', { speed: 1.6 }), makeBehavior('talk')],
        voice: { style: 'chirp', pitch: 1.35 },
        vfx: { preset: 'sparkle', trigger: 'onTalk' },
        dialogue: {
          mode: 'bubble',
          speaker: cloverBunny.name,
          voice: { style: 'chirp', pitch: 1.35 },
          text: isZh
            ? '嗨！我在星球北半球蹦蹦跳跳挥手呢！试着用「地形」画笔在脚下隆起一座小山坡吧！'
            : 'Hi there! Hopping and waving around the sunny globe! Try raising a little hill right on the sphere with the Terrain brush!',
          choices: [
            {
              id: 'wave_clover',
              text: isZh ? '挥挥手！' : 'Wave back!',
              action: 'close',
            },
          ],
        },
      }, isZh),
      makeObj('npc', pNpc.x, pNpc.z, {
        y: pNpc.y,
        name: isZh ? '星球的守望者' : 'Star Keeper',
        voice: { style: 'bell', pitch: 1.1 },
        dialogue: {
          mode: 'bubble',
          speaker: isZh ? '星球的守望者' : 'Star Keeper',
          voice: { style: 'bell', pitch: 1.1 },
          text: isZh
            ? '五颗星辉之星散落在赤道与南北两岸，全部收集后，小星球底端的南极星门就会为你敞开！'
            : 'Five golden Power Stars rest along the equator and hemispheres — gather them all to awaken the Star Gate at the South Pole!',
          choices: [
            {
              id: 'where_gate',
              text: isZh ? '南极星门怎么走？' : 'Where is the Star Gate?',
              action: 'say',
              reply: isZh ? '一直往南翻越赤道走到星球最底部，就能看见闪烁星辉的紫色南极星门！' : 'Keep walking south past the equator to the bottom of the globe — you’ll see its violet glow at the South Pole!',
            },
            {
              id: 'ready',
              text: isZh ? '出发环游！' : 'On my way!',
              action: 'close',
            },
          ],
        },
      }, isZh),
      makeObj('portal', pPortal.x, pPortal.z, {
        y: pPortal.y,
        vfx: { preset: 'sparkle', trigger: 'always' },
      }, isZh),
    ];

    // 2 cozy cottages on opposite continents
    [[-0.38, 0.88, -0.25, '#ff967d'], [0.65, -0.55, 0.52, '#ffd166']].forEach(([dx, dy, dz, color]) => {
      const pt = onGlobe(dx, dy, dz);
      objs.push(makeObj('house', pt.x, pt.z, { y: pt.y, color, scale: 1.15 }, isZh));
    });

    // 5 golden Power Stars around North, Equator, and Southern Hemisphere!
    [
      [0.35, 0.85, -0.38],
      [0.88, 0.25, 0.4],
      [-0.85, 0.2, 0.48],
      [0.45, -0.72, 0.52],
      [-0.48, -0.68, -0.55],
    ].forEach(([dx, dy, dz], idx) => {
      const pt = onGlobe(dx, dy, dz);
      objs.push(makeObj('star', pt.x, pt.z, {
        y: pt.y,
        color: '#ffd954',
        name: isZh ? ('星辉之星 ' + (idx + 1)) : ('Power Star ' + (idx + 1)),
      }, isZh));
    });

    // Pines & moonflowers dotting the little planet
    [
      [-0.55, 0.75, 0.35],
      [0.62, 0.68, 0.38],
      [0.15, 0.45, -0.88],
      [-0.72, -0.45, 0.52],
      [0.78, -0.35, -0.52],
      [-0.18, -0.82, 0.54],
    ].forEach(([dx, dy, dz]) => {
      const pt = onGlobe(dx, dy, dz);
      objs.push(makeObj('tree', pt.x, pt.z, { y: pt.y, scale: 1.05 }, isZh));
    });
    [
      [0.12, 0.92, -0.36],
      [-0.32, 0.52, 0.79],
      [0.52, -0.22, 0.82],
    ].forEach(([dx, dy, dz]) => {
      const pt = onGlobe(dx, dy, dz);
      objs.push(makeObj('flower', pt.x, pt.z, { y: pt.y, scale: 0.85 }, isZh));
    });

    const s = makeScene(isZh ? '微风小星球' : 'Breezy Little Globe', 'forest', objs, {
      map,
      story: {
        title: isZh ? '小小星球人' : 'Tiny Planetfolk',
        text: isZh
          ? '欢迎来到属于你的袖珍 3D 星球！置身璀璨银河星空之下，沿着球面无缝环游南北半球，收集五颗星辉之星开启底端的南极星门，还能在「地形」里亲手隆起山脉！'
          : 'Welcome to your pocket 3D globe! Beneath a luminous cosmic starfield, walk seamlessly around the sphere, gather five Power Stars to unlock the South Pole Star Gate, and sculpt hills right on the planet.',
        choices: [{ text: isZh ? '环游星球！' : 'Roam the globe!', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'wilds') {
    // Endless Wilds: infinite chunk-streamed rolling hills & biomes with loyal puppy companion
    p.camera = cameraDefaults('third');
    p.controls = { layout: 'cozy' };
    p.music = 'theme:sky';
    p.rules.lives = 5;
    p.rules.targetScore = 6;

    const map = Object.assign({}, defaultMap('forest'), {
      worldShape: 'infinite',
      seed: 4201,
      hills: { amp: 3.2, freq: 0.032, octaves: 4, flatRadius: 7 },
    });
    const hy = (x, z) => Math.round(baseHeightAt(map, x, z) * 100) / 100;

    const objs = [
      makeObj('explorer', 0, 2.5, {
        y: hy(0, 2.5),
        behaviors: [
          makeBehavior('control', { speed: 4.8 }),
          makeBehavior('jump', { power: 6.8 }),
          makeBehavior('dash', { speed: 12, cooldown: 0.6 }),
        ],
      }, isZh),
      makeObj('puppy', -1.8, 3.2, {
        y: hy(-1.8, 3.2),
        name: isZh ? '暖阳小狗' : 'Sunny Pup',
        behaviors: [makeBehavior('follow', { speed: 3.4 }), makeBehavior('talk')],
        dialogue: {
          mode: 'bubble',
          speaker: isZh ? '暖阳小狗' : 'Sunny Pup',
          voice: { style: 'cozy', pitch: 1.25 },
          text: isZh ? '汪汪！远方的山脊后还有无尽的风景，我们一起去探险吧！' : 'Woof! Endless hills stretch beyond every horizon — lead the way!',
          choices: [{ id: 'go', text: isZh ? '一起出发！' : 'Let’s go!', action: 'close' }],
        },
      }, isZh),
      makeObj('house', -4.5, -2.5, {
        y: hy(-4.5, -2.5),
        name: isZh ? '旷野营地屋' : 'Outpost Cabin',
        color: '#f2b36b',
      }, isZh),
      makeObj('torch', -2.2, -1.5, {
        y: hy(-2.2, -1.5),
        name: isZh ? '营地篝火' : 'Campfire',
        vfx: { preset: 'fire', trigger: 'always' },
      }, isZh),
      makeObj('sign', 1.8, -1.2, {
        y: hy(1.8, -1.2),
        name: isZh ? '远行路牌' : 'Trail Sign',
      }, isZh),
      ...[
        [4.5, -5.5, 'star', '#ffd954', null],
        [10.5, -12.0, 'coin', '#ffd15c', null],
        [18.0, -18.5, 'star', '#ffd954', null],
        [-8.5, -11.0, 'fruit', '#ff7b8a', [makeBehavior('collect'), makeBehavior('spin'), makeBehavior('bounce')]],
        [-16.0, -19.0, 'coin', '#ffd15c', null],
        [2.0, -24.0, 'star', '#ffd954', null],
      ].map(([x, z, kind, col, beh]) => makeObj(kind, x, z, beh ? { y: hy(x, z), color: col, behaviors: beh } : { y: hy(x, z), color: col }, isZh)),
      makeObj('portal', 0, -30.0, {
        y: hy(0, -30.0),
        vfx: { preset: 'sparkle', trigger: 'always' },
      }, isZh),
    ];

    const s = makeScene(isZh ? '无尽风语原' : 'Windward Expanse', 'forest', objs, {
      map,
      story: {
        title: isZh ? '无尽旷野' : 'Endless Wilds',
        text: isZh
          ? '带着暖阳小狗踏入向远方无限延展的起伏山野！无论走多远都会实时生成新地形，也可随时用地形画笔雕琢天地。'
          : 'Set out with Sunny Pup across an endless streaming frontier! Hills and biomes unfold as far as you roam, ready to explore and sculpt.',
        choices: [{ text: isZh ? '踏入旷野' : 'Roam free', target: 'close' }],
      },
    }, isZh);
    p.scenes = [s];
  } else if (genre === 'tactics') {
    // Starlight Tactics: Isometric 12x12 tactical board with luminous cyan move tiles, Playable Chibi Clai Bunny Mage + Silver Paladin vs Shadow Golem & Jellies
    p.camera = cameraDefaults('iso');
    p.controls = { layout: 'rpg-bar' };
    p.music = 'theme:moonlight';
    p.rules.lives = 5;
    p.rules.targetScore = 4;

    const map = Object.assign({}, defaultMap('night'), {
      width: 12,
      depth: 12,
      base: true,
      tileset: 'stone',
      decorated: false,
      tiles: [],
      blocks: [],
    });

    // Clean 12x12 stone + grass checkerboard board with luminous metal/cyan move highlight tiles around hero squad (x in [-2..2], z in [1..3])
    for (let z = -6; z <= 5; z++) {
      for (let x = -6; x <= 5; x++) {
        const isMoveHighlight = x >= -2 && x <= 2 && z >= 1 && z <= 3;
        const tile = isMoveHighlight ? 'metal' : (((x + z) & 1) === 0 ? 'stone' : 'grass');
        map.tiles.push({ x, z, tile });
      }
    }
    // Elevated tactical corner bastions, flank cover slabs & northern sanctuary dais
    for (const [bx, bz] of [[-6, -6], [5, -6], [-6, 5], [5, 5]]) {
      map.blocks.push({ x: bx, y: 0, z: bz, shape: 'cube', tile: 'stone' });
      map.blocks.push({ x: bx, y: 1, z: bz, shape: 'slab', tile: 'grass' });
    }
    for (const [sx, sz] of [[-5, -1], [-5, 0], [4, -1], [4, 0], [-2, -6], [-1, -6], [0, -6], [1, -6]]) {
      map.blocks.push({ x: sx, y: 0, z: sz, shape: 'slab', tile: 'stone' });
    }

    const bunnyMage = makeShowcaseCreature(lang);
    bunnyMage.name = isZh ? '星光兔法师' : 'Bunny Mage';
    if (bunnyMage.creature) {
      bunnyMage.creature.voice = { style: 'bell', pitch: 1.24 };
      if (bunnyMage.creature.clay) {
        bunnyMage.creature.clay.color = '#f6e8ff';
        bunnyMage.creature.clay.palette = ['#f6e8ff', '#ffe5f2', '#6ce8ff', '#2a2240', '#ffffff'];
      }
    }
    p.assets.push(bunnyMage);

    const objs = [
      makeObj('creature', -0.5, 2.5, {
        name: bunnyMage.name,
        assetId: bunnyMage.id,
        color: '#f6e8ff',
        scale: 1.15,
        behaviors: [
          makeBehavior('control', { speed: 4.4 }),
          makeBehavior('jump', { power: 6.2 }),
          makeBehavior('spell', { damage: 3, speed: 12, cooldown: 0.45, range: 14, element: 'arcane' }),
          makeBehavior('melee', { damage: 2, range: 1.5, cooldown: 0.35 }),
        ],
        voice: { style: 'bell', pitch: 1.24 },
      }, isZh),
      makeObj('knight', 1.5, 2.5, {
        name: isZh ? '银辉圣骑士' : 'Silver Paladin',
        color: '#9ecbff',
        behaviors: [
          makeBehavior('follow', { speed: 2.4 }),
          makeBehavior('talk'),
        ],
        voice: { style: 'bell', pitch: 0.95 },
        vfx: { preset: 'sparkle', trigger: 'onTalk' },
        dialogue: {
          mode: 'card',
          speaker: isZh ? '银辉圣骑士' : 'Silver Paladin',
          voice: { style: 'bell', pitch: 0.95 },
          text: isZh
            ? '青光移动格已就绪！暗影魔像与史莱姆正守卫北方传送阵，请下达本回合战术指令：'
            : 'Cyan move tiles are lit! The Shadow Golem and Jellies hold the northern board — choose your tactical command:',
          choices: [
            {
              id: 'tac_attack',
              text: isZh ? '⚔ 突击进攻（Attack · +1 分）' : '⚔ Attack (+1 pt)',
              action: 'score',
              value: 1,
              once: true,
              reply: isZh ? '前锋出击！圣剑撕开敌阵防线，趁势压进中盘！' : 'Vanguard strike! Enemy formation breaks — press forward across the grid!',
            },
            {
              id: 'tac_arcane',
              text: isZh ? '✦ 星光奥术（Cast Arcane · +2 分）' : '✦ Cast Arcane (+2 pts)',
              action: 'score',
              value: 2,
              once: true,
              reply: isZh ? '星光奥术命中暗影魔像！按 U/I 继续连发奥术弹！' : 'Starlight arcane bolts pierce the Shadow Golem! Press U/I to keep casting!',
            },
            {
              id: 'tac_guard',
              text: isZh ? '🛡 圣盾防御（Guard · +1 爱心）' : '🛡 Guard (+1 ♥)',
              action: 'heal',
              value: 1,
              reply: isZh ? '星光壁垒展开，小队士气高涨、恢复体力！' : 'Aegis shield raised! Your squad braces and recovers vitality!',
            },
            {
              id: 'tac_end',
              text: isZh ? '继续行动' : 'Move Squad',
              action: 'close',
            },
          ],
        },
      }, isZh),
      makeObj('boss', 0, -2.5, {
        name: isZh ? '暗影魔像' : 'Shadow Golem',
        color: '#8064d6',
        scale: 1.4,
        value: 2,
        behaviors: [
          makeBehavior('boss', { phases: 2 }),
          makeBehavior('health', { hp: 6 }),
          makeBehavior('chase', { speed: 1.5, range: 6 }),
          makeBehavior('projectile', { speed: 5.5, cooldown: 2.2, range: 9 }),
          makeBehavior('hazard'),
        ],
      }, isZh),
      ...[
        [-2.5, -1.5, -3.5, -1.5],
        [2.5, -1.5, 3.5, -1.5],
      ].map(([x, z, px, pz]) => makeObj('slime', x, z, {
        name: isZh ? '棋盘史莱姆' : 'Board Jelly',
        color: '#a88bff',
        value: 1,
        behaviors: [
          makeBehavior('patrol', { speed: 1.4 }),
          makeBehavior('health', { hp: 2 }),
          makeBehavior('hazard'),
        ],
        path: [
          { x, z, y: 0 },
          { x: px, z: pz, y: 0 },
          { x: px, z: pz - 1.5, y: 0 },
          { x, z: z - 1.5, y: 0 },
        ],
      }, isZh)),
      makeObj('crystal', -3.5, 0.5, { name: isZh ? '星光符石' : 'Starlight Rune' }, isZh),
      makeObj('crystal', 3.5, 0.5, { name: isZh ? '星光符石' : 'Starlight Rune' }, isZh),
      makeObj('heart', -3.5, 3.5, {}, isZh),
      ...[[-4.8, -4.8], [4.8, -4.8], [-4.8, 4.5], [4.8, 4.5]].map(([x, z]) => makeObj('torch', x, z, {
        vfx: { preset: 'magic', trigger: 'always' },
      }, isZh)),
      makeObj('portal', 0, -4.8, {
        name: isZh ? '胜利星门' : 'Victory Gate',
        vfx: { preset: 'portal', trigger: 'always' },
      }, isZh),
    ];

    const s = makeScene(isZh ? '星光棋盘要塞' : 'Starlight Tactics Board', 'night', objs, {
      map,
      weather: 'stars',
      logic: [
        {
          id: uid(),
          when: { type: 'defeat', args: { kind: 'boss' } },
          if: [],
          do: [
            { type: 'score', args: { value: 2 } },
            { type: 'say', args: { text: isZh ? '暗影魔像已被击破！步入北方星门夺取胜利！' : 'Shadow Golem defeated! Step into the northern Starlight Gate to claim victory!' } },
          ],
          once: true,
        },
      ],
      story: {
        title: isZh ? '星光战棋' : 'Starlight Tactics',
        text: isZh
          ? '指挥星光兔法师与银辉圣骑士踏上 12×12 等距棋盘！与身旁的圣骑士对话下达「Attack / Cast Arcane / Guard」战术指令，收集符石并击败暗影魔像开启胜利星门！'
          : 'Command Bunny Mage and Silver Paladin on the 12×12 isometric tactics board! Talk to your Paladin for turn-based commands (Attack, Cast Arcane, Guard), defeat the Shadow Golem & Jellies, and claim the Victory Gate!',
        choices: [
          { text: isZh ? '⚔ 突击开局 (Attack)' : '⚔ Open with Attack', target: 'close' },
          { text: isZh ? '✦ 咏唱奥术 (Cast Arcane)' : '✦ Cast Arcane Opening', target: 'close' },
          { text: isZh ? '🛡 稳守阵型 (Guard)' : '🛡 Hold Guard Formation', target: 'close' },
        ],
      },
    }, isZh);
    p.scenes = [s];
  } else {
    // blank
    p.scenes = [makeScene(isZh ? '我的第一个世界' : 'My first world', 'forest', [makeObj('explorer', 0, 0, {}, isZh)], {}, isZh)];
  }

  return p;
}

registerStarters({ TEMPLATES, makeProject });
