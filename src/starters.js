// 10 Bilingual (en + zh-CN) Starter Templates for SoulCode v2.0.
// Preserves all v1 starter invariants (Crystal Quest 23-object scene 0, Sky Steps width-40 side route,
// Moon Door story/music:null, sparse world:{backdropAssetId:''}) while adding Dungeon Delve,
// Fruit Merge Island, Shadow Duel, and Cozy Village.

import {
  FORMAT,
  SCHEMA_VERSION,
  STARTER_IDS,
  BEHAVIOR_PARAMS,
  registerStarters,
} from './contracts.js';
import { defaultMap } from './terrain.js';
import { makeVoxelStamp } from './voxel-studio.js';
import { makeShowcaseCreature } from './forge/flipnote-canvas.js';

export { STARTER_IDS };

const uid = () => Math.random().toString(36).slice(2, 10);

function cameraDefaults(preset = 'iso') {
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
  hero: { en: 'Orbit', zh: '奥比特', color: '#41d9f2', beh: ['control', 'jump'] },
  npc: { en: 'A friend', zh: '好朋友', color: '#ffca76', beh: ['talk'] },
  slime: { en: 'Jelly', zh: '果冻怪', color: '#ab8cff', beh: ['wander', 'hazard'] },
  tree: { en: 'Pine tree', zh: '松树', color: '#45b891', beh: ['solid'] },
  flower: { en: 'Moonflower', zh: '月光花', color: '#eca3dc', beh: [] },
  rock: { en: 'Rock', zh: '岩石', color: '#8b9eac', beh: ['solid'] },
  bush: { en: 'Berry bush', zh: '浆果丛', color: '#53c28b', beh: [] },
  crystal: { en: 'Crystal', zh: '能量晶石', color: '#50e9e5', beh: ['collect', 'spin', 'bounce'] },
  coin: { en: 'Star coin', zh: '星币', color: '#ffd45c', beh: ['collect', 'spin'] },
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
    name: 'Crystal Quest',
    title: { en: 'Crystal Quest', 'zh-CN': '晶石奇旅' },
    tag: 'Explore & collect',
    subtitle: { en: 'Explore & collect', 'zh-CN': '探索森林 · 收集晶石' },
    icon: 'diamond',
    color: '#51dbb7',
    mode: '3d',
    artKinds: ['tree', 'hero', 'crystal'],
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
    // Exact 23 objects in scenes[0] required by browser.mjs:10 & browser3d.mjs:8
    const objs = [
      makeObj('hero', -2.8, 2.2, {}, isZh),
      makeObj('portal', 5, -3.7, {}, isZh),
      makeObj('npc', -5, -3.7, {}, isZh),
      makeObj('slime', 4, 2.5, {
        behaviors: [{ type: 'patrol', enabled: true, speed: 1.4 }, { type: 'hazard', enabled: true }],
        path: [{ x: 3, z: 1.5 }, { x: 5, z: 1.5 }, { x: 5, z: 3.5 }, { x: 3, z: 3.5 }],
      }, isZh),
    ];
    [[-6, -1, 1.15], [-6.5, 3.6, 0.9], [-3.3, -4.2, 1], [-1.4, -4.8, 0.85], [6, -0.5, 1.1], [6.6, 3.4, 0.8], [2.3, -4.8, 0.7]]
      .forEach(([x, z, scale]) => objs.push(makeObj('tree', x, z, { scale }, isZh)));
    [[-1, 1.3], [0.5, -0.5], [2, -2], [3.6, -3.5], [-3.8, -1.6]]
      .forEach(([x, z]) => objs.push(makeObj('crystal', x, z, {}, isZh)));
    [[-4.5, 3.7, 0.9], [4.8, -1.7, 0.65], [-0.4, -3.8, 0.6]]
      .forEach(([x, z, scale]) => objs.push(makeObj('rock', x, z, { scale }, isZh)));
    [[-4, 2.8], [1, 3.8], [4.4, -4.5], [-2, -3.3]]
      .forEach(([x, z]) => objs.push(makeObj('flower', x, z, { scale: 0.7 }, isZh)));

    const sc1 = makeScene(isZh ? '微光森林' : 'The little forest', 'forest', objs, {}, isZh);
    sc1.story = {
      title: isZh ? '你好，探险家！' : 'Hello, explorer!',
      text: isZh
        ? '收集五颗闪亮的能量晶石，唤醒前方的月光传送门吧。'
        : 'These crystals power the moon door. Find five, then step into the glowing portal.',
      choices: [{ text: isZh ? '出发探索！' : 'Let’s explore!', target: 'close' }],
    };
    const sc2 = makeScene(isZh ? '传送门彼端' : 'Beyond the portal', 'night', [
      makeObj('hero', -4, 0, {}, isZh),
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
    p.rules.targetScore = 4;
    const s = makeScene(isZh ? '跃向云端' : 'A hop into the sky', 'forest', [
      makeObj('hero', -17, 0.5, {
        y: 1,
        behaviors: [{ type: 'control', speed: 4.2, enabled: true }, { type: 'jump', power: 8, enabled: true }],
      }, isZh),
      ...[-12, -4, 5, 13].map((x, i) => makeObj('crystal', x, 0.5, { y: i % 2 ? 3 : 2 }, isZh)),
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
  } else {
    // blank
    p.scenes = [makeScene(isZh ? '我的第一个世界' : 'My first world', 'forest', [makeObj('hero', 0, 0, {}, isZh)], {}, isZh)];
  }

  return p;
}

registerStarters({ TEMPLATES, makeProject });
