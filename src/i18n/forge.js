// Bilingual (en + zh-CN) dictionary for Creature & Animation Forge (CLAI + Flipnote + MASQUE).
// Strict 1:1 key & placeholder parity, compact zh-CN labels, zero moderation redlines, ES2017 safe.

const en = {
  // App & Inspector integration hooks
  'create.creature': 'Creature Forge',
  'create.creatureSub': 'Sculpt, paint & animate',
  'insp.yourCreature': 'YOUR CREATURE',
  'insp.editCreature': 'Edit creature',
  'insp.creatureNote': 'Sculpted 3D buddy with animated Flipnote face and bones.',
  'toast.creatureReady': 'Your creature is ready. It joined your world.',

  // Forge shell & header
  'forge.eyebrow': 'CREATURE & ANIMATION FORGE',
  'forge.title': 'Creature Forge',
  'forge.subtitle': 'Sculpt 3D clay, draw Flipnote expressions, rig bones, and puppet live.',
  'forge.nameLabel': 'Creature name',
  'forge.defaultName': 'Mochi',
  'forge.save': 'Save to World',
  'forge.close': 'Close',
  'forge.undo': 'Undo',
  'forge.redo': 'Redo',
  'forge.mirror': 'Mirror X',
  'forge.clear': 'Reset',
  'forge.more': 'More options',
  'forge.size': 'Brush size',
  'forge.strength': 'Strength',
  'forge.color': 'Clay color',
  'forge.starters': 'Clay body',
  'forge.stamps': 'Parts stamp',

  // 4 Studio Tabs
  'forge.tab.sculpt': 'Sculpt',
  'forge.tab.flipnote': 'Flipnote',
  'forge.tab.rig': 'Rig',
  'forge.tab.mocap': 'Mocap',

  // 6 Clay Starters
  'forge.starter.orb': 'Orb',
  'forge.starter.blob': 'Blob',
  'forge.starter.chibi': 'Chibi',
  'forge.starter.pet': 'Puppy',
  'forge.starter.robot': 'Bot',
  'forge.starter.ghost': 'Spirit',

  // 8 Clay Tools
  'forge.tool.add': 'Add Clay',
  'forge.tool.carve': 'Carve',
  'forge.tool.smooth': 'Smooth',
  'forge.tool.inflate': 'Puff',
  'forge.tool.pinch': 'Pinch',
  'forge.tool.paint': 'Paint',
  'forge.tool.stamp': 'Stamp',
  'forge.tool.hole': 'Tunnel',

  // 6 Clay Stamps
  'forge.stamp.ear': 'Ear',
  'forge.stamp.horn': 'Horn',
  'forge.stamp.tail': 'Tail',
  'forge.stamp.wing': 'Wing',
  'forge.stamp.snout': 'Snout',
  'forge.stamp.paw': 'Paw',

  // Flipnote Studio
  'forge.brush.pen': 'Pen',
  'forge.brush.dither': 'Dither',
  'forge.brush.fill': 'Fill',
  'forge.brush.eraser': 'Erase',
  'forge.brush.line': 'Line',
  'forge.brush.oval': 'Oval',
  'forge.layer.fill': 'Fill',
  'forge.layer.ink': 'Ink',
  'forge.layer.fx': 'FX',
  'forge.onion': 'Onion',
  'forge.dither': 'Dither',
  'forge.addFrame': 'Add Frame',
  'forge.dupFrame': 'Copy',
  'forge.delFrame': 'Delete Frame',
  'forge.fps': 'Speed (FPS)',
  'forge.res64': '64 px Crisp',
  'forge.res128': '128 px Fine',
  'forge.projection': 'Surface map',
  'forge.proj.face': 'Front Face',
  'forge.proj.wrap': 'Full Wrap',
  'forge.proj.triplanar': 'Tri-Planar',
  'forge.expressions': 'Expression cue',
  'forge.expr.neutral': 'Calm',
  'forge.expr.happy': 'Happy',
  'forge.expr.blink': 'Blink',
  'forge.expr.talk': 'Talk',
  'forge.expr.ouch': 'Ouch',

  // Skeleton Rigging
  'forge.rig.preset': 'Skeleton type',
  'forge.rig.biped': 'Biped',
  'forge.rig.quadruped': 'Four-Leg',
  'forge.rig.blob': 'Bouncy Blob',
  'forge.rig.flier': 'Winged',
  'forge.rig.custom': 'Custom',
  'forge.rig.autoSkin': 'Bind Clay to Bones',
  'forge.rig.bones': 'Joints',
  'forge.rig.joint': 'Adjust joint',
  'forge.rig.preview': 'Test motion',

  // 4 Clip Slots
  'forge.clip.idle': 'Idle',
  'forge.clip.walk': 'Walk',
  'forge.clip.jump': 'Jump',
  'forge.clip.emote': 'Cheer',

  // Live Camera & Touch Puppet Mocap
  'forge.mocap.startCam': 'Start Camera Mocap',
  'forge.mocap.stopCam': 'Stop Camera',
  'forge.mocap.camReady': 'Live face & head motion active',
  'forge.mocap.camHint': 'Camera motion stays 100% on your device and never uploads.',
  'forge.mocap.camDenied': 'Camera unavailable — use the Touch Puppet Pad below!',
  'forge.mocap.puppetTitle': 'Touch & Tilt Puppet Pad',
  'forge.mocap.puppetHint': 'Drag to tilt head & body, tap expressions, and record a 4s loop.',
  'forge.mocap.gyro': 'Tilt Control',
  'forge.mocap.record': 'Record 4s Clip',
  'forge.mocap.recording': 'Recording…',
  'forge.mocap.stopRecord': 'Stop Recording',
  'forge.mocap.playClip': 'Play Clip',
  'forge.mocap.clearClip': 'Clear Clip',

  // Memory Manager Pill
  'forge.ram.pill': 'RAM {used} / {budget} MB',
  'forge.ram.label': 'Memory budget',
  'forge.ram.lowWarn': 'Memory trimmed to keep play smooth.',
  'forge.mocap.voiceTitle': 'CHARACTER VOICE',
  'forge.mocap.voiceStyle': 'Voice preset',
  'forge.mocap.voiceTest': '♪ Test',
  'voice.none': 'Silent',
  'voice.cozy': 'Cozy Pip',
  'voice.chirp': 'Chirp',
  'voice.robot': 'Robot Beep',
  'voice.deep': 'Deep Warm',
  'voice.whisper': 'Soft Whisper',
  'voice.bell': 'Crystal Bell',
};

const zhCN = {
  // App & Inspector integration hooks
  'create.creature': '灵码生物工坊',
  'create.creatureSub': '捏泥、绘脸与动捕',
  'insp.yourCreature': '我的灵码生物',
  'insp.editCreature': '编辑生物',
  'insp.creatureNote': '带翻页绘表情与骨骼动画的 3D 伙伴。',
  'toast.creatureReady': '你的生物做好了，已加入世界。',

  // Forge shell & header
  'forge.eyebrow': '灵码生物与动画工坊',
  'forge.title': '灵码生物工坊',
  'forge.subtitle': '3D 软陶塑形、翻页绘表情、骨骼绑定与实时木偶动捕。',
  'forge.nameLabel': '生物名称',
  'forge.defaultName': '团子精灵',
  'forge.save': '保存到世界',
  'forge.close': '关闭',
  'forge.undo': '撤销',
  'forge.redo': '重做',
  'forge.mirror': '左右对称',
  'forge.clear': '重置',
  'forge.more': '更多参数',
  'forge.size': '笔刷大小',
  'forge.strength': '力度',
  'forge.color': '陶泥颜色',
  'forge.starters': '基础体型',
  'forge.stamps': '部件印章',

  // 4 Studio Tabs
  'forge.tab.sculpt': '塑形',
  'forge.tab.flipnote': '翻页绘',
  'forge.tab.rig': '骨骼',
  'forge.tab.mocap': '动捕',

  // 6 Clay Starters
  'forge.starter.orb': '圆团',
  'forge.starter.blob': '果冻怪',
  'forge.starter.chibi': '二头身',
  'forge.starter.pet': '小萌宠',
  'forge.starter.robot': '小机甲',
  'forge.starter.ghost': '小幽灵',

  // 8 Clay Tools
  'forge.tool.add': '添泥',
  'forge.tool.carve': '挖除',
  'forge.tool.smooth': '抹平',
  'forge.tool.inflate': '鼓起',
  'forge.tool.pinch': '捏尖',
  'forge.tool.paint': '上色',
  'forge.tool.stamp': '印章',
  'forge.tool.hole': '打孔',

  // 6 Clay Stamps
  'forge.stamp.ear': '耳朵',
  'forge.stamp.horn': '小角',
  'forge.stamp.tail': '尾巴',
  'forge.stamp.wing': '翅膀',
  'forge.stamp.snout': '鼻吻',
  'forge.stamp.paw': '爪爪',

  // Flipnote Studio
  'forge.brush.pen': '画笔',
  'forge.brush.dither': '网点',
  'forge.brush.fill': '填充',
  'forge.brush.eraser': '橡皮',
  'forge.brush.line': '直线',
  'forge.brush.oval': '椭圆',
  'forge.layer.fill': '底色',
  'forge.layer.ink': '线稿',
  'forge.layer.fx': '高光',
  'forge.onion': '洋葱皮',
  'forge.dither': '网点密度',
  'forge.addFrame': '加帧',
  'forge.dupFrame': '复制',
  'forge.delFrame': '删帧',
  'forge.fps': '帧率',
  'forge.res64': '64 像素清爽',
  'forge.res128': '128 像素精细',
  'forge.projection': '贴图方式',
  'forge.proj.face': '正脸贴图',
  'forge.proj.wrap': '环绕包裹',
  'forge.proj.triplanar': '三向投影',
  'forge.expressions': '表情帧标记',
  'forge.expr.neutral': '平静',
  'forge.expr.happy': '开心',
  'forge.expr.blink': '眨眼',
  'forge.expr.talk': '说话',
  'forge.expr.ouch': '受惊',

  // Skeleton Rigging
  'forge.rig.preset': '骨骼预设',
  'forge.rig.biped': '双足伙伴',
  'forge.rig.quadruped': '四足萌宠',
  'forge.rig.blob': 'Q弹团子',
  'forge.rig.flier': '飞翼精灵',
  'forge.rig.custom': '自由骨骼',
  'forge.rig.autoSkin': '自动蒙皮绑定',
  'forge.rig.bones': '关节列表',
  'forge.rig.joint': '微调关节',
  'forge.rig.preview': '动作预览',

  // 4 Clip Slots
  'forge.clip.idle': '待机',
  'forge.clip.walk': '行走',
  'forge.clip.jump': '跳跃',
  'forge.clip.emote': '欢呼',

  // Live Camera & Touch Puppet Mocap
  'forge.mocap.startCam': '开启镜头动捕',
  'forge.mocap.stopCam': '关闭镜头',
  'forge.mocap.camReady': '实时面部与姿态动捕中',
  'forge.mocap.camHint': '画面仅在本地计算动作，绝不上传。',
  'forge.mocap.camDenied': '镜头未开启，可直接用下方触控木偶盘表演！',
  'forge.mocap.puppetTitle': '触控与陀螺仪木偶盘',
  'forge.mocap.puppetHint': '拖动摇摆头身、点击切换表情，可录制 4 秒循环动作。',
  'forge.mocap.gyro': '体感操控',
  'forge.mocap.record': '录制 4 秒动作',
  'forge.mocap.recording': '录制中…',
  'forge.mocap.stopRecord': '停止录制',
  'forge.mocap.playClip': '回放动作',
  'forge.mocap.clearClip': '清除录制',

  // Memory Manager Pill
  'forge.ram.pill': '内存 {used} / {budget} MB',
  'forge.ram.label': '内存占用',
  'forge.ram.lowWarn': '已自动释放缓存以保持流畅运行。',
  'forge.mocap.voiceTitle': '角色语音音色',
  'forge.mocap.voiceStyle': '音色预设',
  'forge.mocap.voiceTest': '♪ 试听',
  'voice.none': '无语音',
  'voice.cozy': '暖萌嘟嘟',
  'voice.chirp': '清脆啾啾',
  'voice.robot': '电子音',
  'voice.deep': '低沉醇厚',
  'voice.whisper': '轻柔呢喃',
  'voice.bell': '风铃清响',
};

export const DICT = {
  en: en,
  'zh-CN': zhCN,
};

export const forgeI18n = DICT;
export { en, zhCN };
export default DICT;
