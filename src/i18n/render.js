// Bilingual i18n dictionary for SoulCode v2.0 Runtime, Play Mode & HUD (`play.*`, `hud.*`).
// Zero moderation redline terms, zero external URL literals, 100% key parity between en and zh-CN.

export const DICT = Object.freeze({
  en: Object.freeze({
    'play.hint.racing': '↑ Accelerate · ← → Steer · ↓ Brake',
    'play.hint.shooter': 'Arrow keys / WASD to move · Space to shoot',
    'play.hint.side': '← → / A D to run · Space to jump · E to talk',
    'play.hint.fps': 'WASD / arrows to move · Drag to look · Q / R turn · Space · E talk',
    'play.hint.touch': 'Use D-pad to move · Tap ✦ action · E talk',
    'play.hint.default': 'Arrow keys / WASD to move · Space to jump · E to talk',
    'play.paused': 'Paused. Take your time.',
    'play.resumed': 'Back in action!',
    'play.pauseTitle': 'Paused',
    'play.pauseBody': 'Take a breather or jump right back in.',
    'play.resume': 'Resume',
    'play.restart': 'Restart',
    'play.backToStudio': 'Back to creating',
    'play.winTitle': 'You made it!',
    'play.winBody': '{score} points. A whole world of possibilities.',
    'play.playAgain': 'Play again',
    'play.loseTitle': 'One more adventure?',
    'play.loseBody': 'Every great game takes a little practice.',
    'play.tryAgain': 'Try again',
    'play.locked': 'Find {n} more to open the portal.',
    'play.lockedKey': 'Needs a {color} key to open.',
    'key.gold': 'gold',
    'key.blue': 'blue',
    'key.red': 'red',
    'key.green': 'green',
    'play.checkpoint': 'Checkpoint reached!',
    'play.keyGot': 'Found a key!',
    'play.doorUnlocked': 'Door unlocked!',
    'play.soundOn': 'Sound on',
    'play.soundOff': 'Sound off',
    'play.contextLost': 'Restoring 3D graphics...',
    'play.contextRestored': 'Graphics restored!',
    'play.contextFallback': 'Switched to 2D view for smooth play.',
    'play.startPlay': 'Play now',
    'hud.boss': 'Boss',
    'hud.keys': 'Keys',
    'hud.moveUp': 'Move up',
    'hud.moveDown': 'Move down',
    'hud.moveLeft': 'Move left',
    'hud.moveRight': 'Move right',
    'hud.talk': 'Talk',
    'hud.action': 'Jump or action',
    'hud.dash': 'Dash',
    'hud.attack': 'Attack',
    'hud.parry': 'Parry',
  }),
  'zh-CN': Object.freeze({
    'play.hint.racing': '上键加速 · 左右转向 · 下键刹车',
    'play.hint.shooter': '方向键 / WASD 移动 · 空格射击',
    'play.hint.side': '左右 / A D 奔跑 · 空格跳跃 · E 对话',
    'play.hint.fps': 'WASD 移动 · 拖动或右摇杆转视角 · 空格 · E 对话',
    'play.hint.touch': '方向键移动 · 点 ✦ 跳跃/互动 · E 对话',
    'play.hint.default': '方向键 / WASD 移动 · 空格跳跃 · E 对话',
    'play.paused': '已暂停，歇一会儿吧。',
    'play.resumed': '继续冒险！',
    'play.pauseTitle': '游戏暂停',
    'play.pauseBody': '休息一下，随时回到世界。',
    'play.resume': '继续游玩',
    'play.restart': '重新开始',
    'play.backToStudio': '返回创作',
    'play.winTitle': '太棒了，通关！',
    'play.winBody': '获得 {score} 分，你的世界充满无限可能。',
    'play.playAgain': '再玩一次',
    'play.loseTitle': '再来一次冒险？',
    'play.loseBody': '每一次尝试都会让你更进一步。',
    'play.tryAgain': '重新挑战',
    'play.locked': '还需要收集 {n} 个才能开启传送门。',
    'play.lockedKey': '需要{color}钥匙才能开门。',
    'key.gold': '金色',
    'key.blue': '蓝色',
    'key.red': '红色',
    'key.green': '绿色',
    'play.checkpoint': '已到达存档点！',
    'play.keyGot': '获得钥匙！',
    'play.doorUnlocked': '大门已开启！',
    'play.soundOn': '声音开',
    'play.soundOff': '声音关',
    'play.contextLost': '正在恢复 3D 画面…',
    'play.contextRestored': '画面已恢复！',
    'play.contextFallback': '已切换为 2D 流畅模式。',
    'play.startPlay': '开始游玩',
    'hud.boss': '首领',
    'hud.keys': '钥匙',
    'hud.moveUp': '向上移动',
    'hud.moveDown': '向下移动',
    'hud.moveLeft': '向左移动',
    'hud.moveRight': '向右移动',
    'hud.talk': '互动对话',
    'hud.action': '跳跃或动作',
    'hud.dash': '冲刺',
    'hud.attack': '攻击',
    'hud.parry': '格挡',
  }),
});

export function renderTranslate(lang, key, params) {
  const table = DICT[lang] || DICT.en;
  let str = table[key] !== undefined ? table[key] : (DICT.en[key] !== undefined ? DICT.en[key] : key);
  if (params && typeof params === 'object') {
    const keys = Object.keys(params);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      str = str.split('{' + k + '}').join(String(params[k]));
    }
  }
  return str;
}

export default DICT;
