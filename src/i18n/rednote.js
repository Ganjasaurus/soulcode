// Bilingual (en + zh-CN) RedNote & Share Card dictionary namespace ('share.*' & 'xhs.*').
// Zero moderation redline keywords, zero external URLs.

export const REDNOTE_I18N = Object.freeze({
  en: {
    'share.title': 'Share Creation Card',
    'share.subtitle': 'Generate a 3:4 poster and game code to share with players.',
    'share.postNote': 'Post Note with Poster',
    'share.saveAlbum': 'Save Poster to Album',
    'share.shareFriend': 'Share with Friends',
    'share.postComment': 'Post to Note Comments',
    'share.copyCodeHint': 'Long-press the game code below to copy or paste into comments:',
    'share.importCode': 'Load Game Code',
    'share.importPlaceholder': 'Paste SOUL1:... game code here',
    'share.importSuccess': 'Game code loaded into studio!',
    'share.importError': 'Invalid or incomplete game code.',
    'share.noteTitleLabel': 'Note Title (max 20 chars)',
    'share.noteContentLabel': 'Note Description',
    'share.defaultNoteTitle': 'My 3D Game World',
    'share.defaultNoteContent': 'Built a playable world in SoulCode Studio! Tap the tool card to play or paste the code to remix.',
    'share.albumSaved': 'Poster saved to your photo album!',
    'share.noteOpened': 'Opened note publisher!',
    'share.commentOpened': 'Opened comment composer!',
    'share.sharedOk': 'Shared successfully!',
    'share.fileSaved': 'Saved to local tool storage!',
    'share.unsupported': 'Available inside the RedNote App container.',
    'xhs.rewardAuthor': 'Support Creator',
    'xhs.rewardThanks': 'Thank you for your encouragement!',
    'xhs.rankTitle': 'Leaderboard',
    'xhs.rankEmpty': 'Play a round to post your high score!',
    'xhs.rankMyScore': 'Best Score',
    'xhs.gyroOn': 'Tilt Controls On',
    'xhs.gyroOff': 'Tilt Controls Off',
    'xhs.cloudSync': 'Cloud Backup',
    'xhs.cloudSynced': 'Synced to cloud storage!',
    'xhs.close': 'Close',
    'xhs.badgeScenes': 'Scenes',
    'xhs.badgeObjects': 'Objects',
    'xhs.badgeGoal': 'Goal',
    'xhs.posterFooter': 'Play & Remix in SoulCode Studio',
  },
  'zh-CN': {
    'share.title': '晒出作品海报与口令',
    'share.subtitle': '生成 3:4 高清作品海报与关卡口令，一键晒到笔记或评论区。',
    'share.postNote': '发布笔记晒作品',
    'share.saveAlbum': '保存海报到相册',
    'share.shareFriend': '分享给好友',
    'share.postComment': '发到评论区附上口令',
    'share.copyCodeHint': '长按下方作品口令即可全选复制，粘贴即可还原世界：',
    'share.importCode': '还原作品口令',
    'share.importPlaceholder': '在此粘贴 SOUL1:... 作品口令',
    'share.importSuccess': '已按作品口令还原世界！',
    'share.importError': '作品口令格式无效或不完整。',
    'share.noteTitleLabel': '笔记标题（最多 20 字）',
    'share.noteContentLabel': '笔记正文',
    'share.defaultNoteTitle': '亲手搭建的3D小世界',
    'share.defaultNoteContent': '在灵码工坊亲手搭了一座可玩的小世界！点击左下角小工具即可直接开玩，或复制口令二创改造～',
    'share.albumSaved': '高清作品海报已保存至系统相册！',
    'share.noteOpened': '已拉起笔记发布页！',
    'share.commentOpened': '已拉起评论发布框！',
    'share.sharedOk': '已唤起分享面板！',
    'share.fileSaved': '作品已安全保存至本地空间！',
    'share.unsupported': '请在小红书 App 容器内体验完整互动能力。',
    'xhs.rewardAuthor': '赞赏支持创作者',
    'xhs.rewardThanks': '感谢你的喜爱与支持！',
    'xhs.rankTitle': '玩家排行榜',
    'xhs.rankEmpty': '试玩通关即可记录你的最高分！',
    'xhs.rankMyScore': '我的最高分',
    'xhs.gyroOn': '体感倾斜操控已开启',
    'xhs.gyroOff': '体感倾斜操控已关闭',
    'xhs.cloudSync': '云端备份',
    'xhs.cloudSynced': '已同步至云端存储！',
    'xhs.close': '关闭',
    'xhs.badgeScenes': '场景',
    'xhs.badgeObjects': '物件',
    'xhs.badgeGoal': '目标',
    'xhs.posterFooter': '点击小工具即刻试玩与二创',
  },
});

export function tRednote(key, lang) {
  var locale = lang === 'en' ? 'en' : 'zh-CN';
  var dict = REDNOTE_I18N[locale] || REDNOTE_I18N['zh-CN'];
  return dict[key] || REDNOTE_I18N.en[key] || key;
}

export const DICT = REDNOTE_I18N;

export default REDNOTE_I18N;
