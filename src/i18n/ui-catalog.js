// Friendly names + hints for every catalog id (kinds, behaviors, tiles, shapes, themes, ...).
// Flat key -> string maps; every key exists in BOTH languages (tests/ui-i18n.test.mjs checks it).
// Key scheme:  kind.<id>  beh.<id>.name  beh.<id>.hint  tile.<id>  shape.<id>  theme.<id>
//              weather.<id>  cam.<id>  keycolor.<id>  cat.<id>
import { KINDS, TILE_IDS, SHAPES, SCENE_THEMES, WEATHER, KEY_COLORS, CAMERA_PRESET_IDS, BEHAVIOR_IDS } from '../contracts.js';

// [id, en, zh-CN]
const KIND_ROWS = [
  ['hero', 'Orbit', '小宇航员'], ['tree', 'Pine tree', '松树'], ['crystal', 'Crystal', '水晶'],
  ['rock', 'Rock', '石头'], ['slime', 'Jelly', '果冻怪'], ['portal', 'Portal', '传送门'],
  ['crate', 'Crate', '木箱'], ['car', 'Speedster', '小赛车'], ['ship', 'Starship', '星际飞船'],
  ['npc', 'A friend', '小伙伴'], ['flower', 'Moonflower', '月光花'], ['sparkles', 'Stardust', '星尘'],
  ['button', 'Story button', '剧情按钮'], ['image', 'Picture', '图片'], ['model', '3D model', '3D 模型'],
  ['coin', 'Coin', '金币'], ['heart', 'Heart', '爱心'], ['key', 'Key', '钥匙'],
  ['door', 'Door', '门'], ['chest', 'Chest', '宝箱'], ['spring', 'Spring', '弹簧'],
  ['spike', 'Spikes', '尖刺'], ['lever', 'Lever', '拉杆'], ['checkpoint', 'Checkpoint', '存档点'],
  ['sign', 'Signpost', '路牌'], ['torch', 'Torch', '火把'], ['bush', 'Bush', '灌木丛'],
  ['bat', 'Bat', '小蝙蝠'], ['ghost', 'Ghost', '小幽灵'], ['turret', 'Turret', '炮塔'],
  ['boss', 'Boss', '大魔王'], ['fruit', 'Fruit', '水果'], ['house', 'House', '小房子'],
  ['platform', 'Platform', '平台'], ['ball', 'Ball', '皮球'], ['star', 'Star', '星星'],
  ['voxel', 'Voxel art', '像素方块'], ['puppy', 'Puppy', '小狗'], ['knight', 'Knight', '骑士'],
  ['barrel', 'Barrel', '木桶'], ['sword', 'Sword', '宝剑'], ['shield', 'Shield', '盾牌'],
  ['creature', 'Creature', '生物'], ['explorer', 'Folk Explorer', '森系旅人']
];

// [id, en name, en hint, zh name, zh hint]  (hints <= 40 chars)
const BEH_ROWS = [
  // v1 wording kept from model.js BEHAVIORS
  ['control', 'You control it', 'Arrow keys or WASD', '我来操控', '方向键或 WASD 控制'],
  ['jump', 'Jump', 'Press Space', '跳跃', '按空格键起跳'],
  ['collect', 'Collect me', 'Touch to earn a point', '收集我', '碰一下就得 1 分'],
  ['follow', 'Follow', 'Follow the player', '跟随', '紧紧跟着玩家'],
  ['patrol', 'Follow a path', 'Visit each path point', '巡逻', '沿着路线来回走'],
  ['wander', 'Wander', 'Explore on your own', '闲逛', '自己到处溜达'],
  ['spin', 'Spin', 'Round and round', '旋转', '转啊转啊转'],
  ['bounce', 'Float', 'A little up and down', '漂浮', '轻轻地上下飘'],
  ['solid', 'Solid', 'Players cannot walk through', '实心', '玩家穿不过去'],
  ['hazard', 'Watch out!', 'Bumps cost one heart', '小心!', '碰到会掉一颗心'],
  ['shoot', 'Shoot stars', 'Space or tap to shoot', '发射星星', '按空格或点屏幕发射'],
  ['drive', 'Drive', '↑ go · ← → steer', '开车', '↑ 前进 · ← → 转向'],
  ['goal', 'Next scene', 'Touch to open the next scene', '下一关', '碰到就进入下一个场景'],
  ['talk', 'Tell a story', 'Get close and press E', '讲故事', '靠近后按 E 说话'],
  ['particles', 'Sparkle', 'A little everyday magic', '闪闪发光', '撒一点小魔法'],
  // v2 (synced with src/model.js BEHAVIORS)
  ['doubleJump', 'Double jump', 'Jump again in the air', '二段跳', '在空中再跳一次'],
  ['wallJump', 'Wall jump', 'Kick off walls', '蹬墙跳', '贴着墙再蹬一脚'],
  ['dash', 'Dash', 'Quick burst forward', '冲刺', '嗖地一下冲出去'],
  ['melee', 'Sword swing', 'Attack enemies up close', '挥剑', '挥一下打到身边的敌人'],
  ['parry', 'Parry', 'Bounce shots back', '格挡', '抓准时机挡回攻击'],
  ['health', 'Health', 'Takes several hits', '生命值', '能挨几下打'],
  ['projectile', 'Fire at player', 'Shoots when you are near', '射击玩家', '朝玩家发射子弹'],
  ['chase', 'Chase', 'Hunts you when close', '追击', '发现玩家就追上去'],
  ['flee', 'Run away', 'Scurries off when close', '逃跑', '看到玩家就躲开'],
  ['boss', 'Boss', 'Big fight in phases', '首领', '一阶段比一阶段难'],
  ['merge', 'Merge', 'Two alike become one bigger', '合成', '两个一样的合成升级'],
  ['item', 'Item', 'Pick up and keep', '道具', '能捡起来放进背包'],
  ['key', 'Key', 'Opens a door of its color', '钥匙', '能打开同色的门'],
  ['door', 'Locked door', 'Needs a matching key', '上锁的门', '有对应钥匙才能开'],
  ['chest', 'Chest', 'Open for a reward', '宝箱', '打开有惊喜'],
  ['spring', 'Spring', 'Launches you upward', '弹簧', '一踩就弹得老高'],
  ['push', 'Pushable', 'Shove it around', '可推动', '可以推来推去'],
  ['breakable', 'Breakable', 'Smash it to pieces', '可破坏', '打几下就碎'],
  ['checkpoint', 'Checkpoint', 'Respawn here', '存档点', '倒下后从这里复活'],
  ['switch', 'Switch', 'Toggles a group', '开关', '拨一下触发机关'],
  ['mover', 'Moving', 'Slides back and forth', '移动平台', '来回滑动'],
  ['teleport', 'Teleport', 'Jump to its partner', '传送', '瞬间传到另一个地方'],
  ['heal', 'Heal', 'Gives back a heart', '回血', '碰到就回复生命'],
  ['fly', 'Fly', 'Ignores gravity', '飞行', '在空中自由飞'],
  ['stomp', 'Stompable', 'Jump on it to defeat it', '可踩踏', '从上面踩下去击败'],
  ['carry', 'Ride on top', 'Carries whoever stands on it', '可站立', '站上去会带着走'],
  ['spawner', 'Spawner', 'Makes new things', '生成器', '隔一会儿冒出新东西'],
  ['spell', 'Cast spell', 'Cast elemental magic', '施放法术', '施放元素魔法'],
  ['aiDrive', 'Rival racer', 'CPU opponent follows track', '智能车手', '电脑对手沿赛道竞速']
];

const TILE_ROWS = [
  ['grass', 'Grass', '草地'], ['brick', 'Brick', '砖块'], ['stone', 'Stone', '石头'], ['sand', 'Sand', '沙子'],
  ['wood', 'Wood', '木头'], ['ice', 'Ice', '冰面'], ['metal', 'Metal', '金属'], ['water', 'Water', '水'],
  ['lava', 'Lava', '岩浆'], ['bounce', 'Bouncy', '弹跳垫'], ['breakable', 'Crumbly', '易碎砖'], ['conveyor', 'Conveyor', '传送带']
];

const SHAPE_ROWS = [
  ['cube', 'Block', '方块'], ['slab', 'Slab', '半砖'], ['pillar', 'Pillar', '柱子'], ['ramp', 'Ramp', '斜坡'],
  ['stairs', 'Stairs', '楼梯'], ['fence', 'Fence', '栅栏'], ['arch', 'Arch', '拱门']
];

const THEME_ROWS = [
  ['forest', 'Forest', '森林'], ['night', 'Night', '夜晚'], ['space', 'Space', '太空'], ['race', 'Race track', '赛道'],
  ['sand', 'Desert', '沙漠'], ['dungeon', 'Dungeon', '地牢'], ['sky', 'Sky', '天空'], ['snow', 'Snowland', '雪地'],
  ['village', 'Village', '小村庄']
];

const WEATHER_ROWS = [
  ['clear', 'Clear', '晴天'], ['rain', 'Rain', '下雨'], ['snow', 'Snow', '下雪'], ['fog', 'Fog', '起雾'], ['stars', 'Starry', '满天星']
];

const CAM_ROWS = [
  ['flat', '2D · top down', '2D · 俯视'], ['side', '2D · platformer', '2D · 横版'], ['iso', 'Isometric', '斜俯视角'],
  ['first', 'First person', '第一人称'], ['third', 'Third person', '第三人称'], ['second', 'Second person', '第二人称']
];

const KEYCOLOR_ROWS = [['gold', 'Gold', '金色'], ['red', 'Red', '红色'], ['blue', 'Blue', '蓝色'], ['green', 'Green', '绿色']];

// Asset-library categories (ids = lowercased v1 category names)
const CAT_ROWS = [
  ['all', 'All', '全部'], ['characters', 'Characters', '角色'], ['nature', 'Nature', '自然'], ['objects', 'Objects', '物件'],
  ['effects', 'Effects', '特效'], ['ui', 'UI', '界面'], ['yours', 'Yours', '我的']
];

const en = {};
const zh = {};

function put(key, enText, zhText) { en[key] = enText; zh[key] = zhText; }
function simple(prefix, rows) { for (const r of rows) put(prefix + '.' + r[0], r[1], r[2]); }

simple('kind', KIND_ROWS);
for (const r of BEH_ROWS) {
  put('beh.' + r[0] + '.name', r[1], r[3]);
  put('beh.' + r[0] + '.hint', r[2], r[4]);
}
simple('tile', TILE_ROWS);
simple('shape', SHAPE_ROWS);
simple('theme', THEME_ROWS);
simple('weather', WEATHER_ROWS);
simple('cam', CAM_ROWS);
simple('keycolor', KEYCOLOR_ROWS);
simple('cat', CAT_ROWS);

export const DICT = { en: en, 'zh-CN': zh };

// Ids the catalog must cover (derived from contracts.js, so tests catch drift when contracts grow).
export function catalogIds() {
  return {
    kind: Array.from(KINDS),
    beh: Array.from(BEHAVIOR_IDS),
    tile: Array.from(TILE_IDS),
    shape: Object.keys(SHAPES),
    theme: Array.from(SCENE_THEMES),
    weather: Array.from(WEATHER),
    cam: Array.from(CAMERA_PRESET_IDS),
    keycolor: Array.from(KEY_COLORS),
    cat: CAT_ROWS.map(function (r) { return r[0]; })
  };
}

// All dictionary keys implied by catalogIds() (beh expands to .name and .hint).
export function catalogKeys() {
  const ids = catalogIds();
  const out = [];
  for (const group of Object.keys(ids)) {
    for (const id of ids[group]) {
      if (group === 'beh') { out.push('beh.' + id + '.name', 'beh.' + id + '.hint'); } else { out.push(group + '.' + id); }
    }
  }
  return out;
}
