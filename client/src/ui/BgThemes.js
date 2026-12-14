/**
 * Q 版章节背景主题表（v9.51）。
 *
 * 原版 chapters.json 的 bg 是 20 组"深夜色变体"（#0a0a1e / #100a0a …），差异只在暗蓝/暗红/暗紫。
 * v9.50 的 qday() 把它们统一抬到"晴天基准"后，章节区别只剩色相 ±38/255——玩家看不出来。
 *
 * 现在改为**按章节叙事设计 8 套明亮主题**，每套独立：天空三色渐变 / 草地两色 / 太阳或月亮色 /
 * 远景剪影类型 / 中景元素 / 花丛色。chapters.json 不动（原暗色仍用于 AmbientLayer 天气等旧路径），
 * 这里只负责"Q 版白天化"后的最终配色。
 *
 * 分组依据章节叙事（chapters.json name/sub）：
 *   meadow  晴野     1 荒郊夜袭 / 2 桥头堡            —— 新手章：明亮、干净、无威胁感
 *   toxic   毒雾林   3 研究所外围 / 16 核心外围 / 18 核心区 —— 青绿雾天 + 巨型蘑菇（瘟疫源头，原 weather=spores/embers）
 *   fire    火焰     4 元素封锁 / 6 隧道入口 / 7 熔岩隧道 —— 晚霞橙红 + 火山（原 weather=embers）
 *   storm   风暴     5 风暴前夜 / 12 巷战              —— 铅灰乌云 + 电塔（原 weather=rain）
 *   ruin    灰烬废墟 8 相持线 / 10 百关之门 / 11 城区边缘 / 15 中点 / 19 封井 —— 灰米色 + 断墙高楼（原 weather=ash）
 *   void    紫异空间 9 混沌裂隙 / 17 黎明前 / 20 里程碑 —— 深紫星空 + 悬浮水晶（原 weather=void）
 *   bloom   新生     13 新生                           —— 粉橘晨光 + 樱花树（原 weather=petals）
 *   valley  翠谷     14 补给线                           —— 青碧 + 风车山丘（原 weather=leaves）
 */

export const Q_THEMES = {
  meadow: {
    label: '晴野',
    sky: ['#4fb3ff', '#8fd3ff', '#d6f0ff'],
    ground: ['#6ec853', '#3f9a3a'],
    groundTint: '#c8e070',     // 远处受光偏黄
    sun: '#fff6c8',
    sunKind: 'sun',
    far: 'hills',              // 远景：圆头远山
    mid: 'trees',              // 中景：小树
    flowers: ['#ff8fb1', '#ffd166', '#ffffff', '#c77dff'],
    grassTint: '255,255,255',  // 草丛描边色（rgb）
    checker: 'rgba(255,255,255,0.07)',
    horizonHaze: 0.55,         // 地平线柔化强度（0~1）
  },
  toxic: {
    label: '毒雾林',
    sky: ['#5fd0b0', '#8fe0c8', '#d2f5e8'],
    ground: ['#9ed45a', '#5fa03a'],
    groundTint: '#d8e870',
    sun: '#f0ffe0',
    sunKind: 'sun',
    far: 'mushrooms',
    mid: 'glowshrooms',
    flowers: ['#b6ff5e', '#7dffb0', '#e0ff8f', '#ffffff'],
    grassTint: '240,255,220',
    checker: 'rgba(255,255,255,0.06)',
    horizonHaze: 0.7,          // 雾更重
  },
  fire: {
    label: '火焰',
    sky: ['#ff8a4c', '#ffb36b', '#ffe0a8'],
    ground: ['#d08a4a', '#8a4a2a'],
    groundTint: '#f0b060',
    sun: '#fff0b0',
    sunKind: 'sun',
    far: 'volcano',
    mid: 'deadtrees',
    flowers: ['#ff6b3d', '#ffd23d', '#ff8f5e', '#fff1b8'],
    grassTint: '255,230,200',
    checker: 'rgba(255,255,255,0.06)',
    horizonHaze: 0.5,
  },
  storm: {
    label: '风暴',
    sky: ['#7d8fa8', '#a3b3c8', '#d4dde8'],
    ground: ['#6f8f78', '#3f5a48'],
    groundTint: '#9fc0a0',
    sun: '#e8eef5',            // 被乌云遮住的惨白日头
    sunKind: 'sun',
    far: 'pylons',
    mid: 'poles',
    flowers: ['#cfd8e0', '#a8c8b0', '#e8e0c0', '#ffffff'],
    grassTint: '230,240,245',
    checker: 'rgba(255,255,255,0.06)',
    horizonHaze: 0.75,
  },
  ruin: {
    label: '灰烬废墟',
    sky: ['#c9b8a0', '#ddd0bc', '#efe6d6'],
    ground: ['#a89880', '#6e6250'],
    groundTint: '#d8c8a8',
    sun: '#fff4e0',
    sunKind: 'sun',
    far: 'ruins',
    mid: 'rubble',
    flowers: ['#d9c8a0', '#b8a888', '#e8d8b8', '#ff9f6b'],
    grassTint: '255,245,230',
    checker: 'rgba(255,255,255,0.05)',
    horizonHaze: 0.6,
  },
  void: {
    label: '紫异空间',
    sky: ['#3b1f6e', '#6a3fb0', '#b48ae8'],
    ground: ['#5a3f8a', '#2e1f4e'],
    groundTint: '#8a6ac0',
    sun: '#e0c0ff',
    sunKind: 'moon',           // 异空间永远夜里：画月亮 + 星星
    stars: 40,
    far: 'crystals',
    mid: 'spikes',
    flowers: ['#c77dff', '#8f5eff', '#ff7ad9', '#ffffff'],
    grassTint: '220,200,255',
    checker: 'rgba(255,255,255,0.05)',
    horizonHaze: 0.45,
  },
  bloom: {
    label: '新生',
    sky: ['#ffb08a', '#ffd0b0', '#ffe9dc'],
    ground: ['#a0d870', '#5aa848'],
    groundTint: '#ffe0a0',
    sun: '#fff0d0',
    sunKind: 'sun',
    far: 'sakuraHills',
    mid: 'sakura',
    flowers: ['#ffb7c5', '#ffd1dc', '#ffffff', '#ffe4e1'],
    grassTint: '255,240,240',
    checker: 'rgba(255,255,255,0.07)',
    horizonHaze: 0.5,
  },
  valley: {
    label: '翠谷',
    sky: ['#5ec8e0', '#8fdce8', '#d6f3f7'],
    ground: ['#58c070', '#2f8a48'],
    groundTint: '#a0e890',
    sun: '#fffbe0',
    sunKind: 'sun',
    far: 'windmills',
    mid: 'pines',
    flowers: ['#ffe066', '#ffffff', '#ff8fb1', '#9be7ff'],
    grassTint: '240,255,250',
    checker: 'rgba(255,255,255,0.07)',
    horizonHaze: 0.5,
  },
};

/** 章节 → 主题 key（见文件头分组说明） */
export const CHAPTER_THEME = {
  1: 'meadow', 2: 'meadow',
  3: 'toxic', 16: 'toxic', 18: 'toxic',           // 3 研究所外围 / 16 核心外围 / 18 核心区：瘟疫源头 = 毒雾
  4: 'fire', 6: 'fire', 7: 'fire',
  5: 'storm', 12: 'storm',
  8: 'ruin', 10: 'ruin', 11: 'ruin', 15: 'ruin', 19: 'ruin', // 19 封井（ash）
  9: 'void', 17: 'void', 20: 'void',
  13: 'bloom',
  14: 'valley',
};

/** 取章节主题：未知章节 → meadow（和 DEFAULT_BG_THEME 的 Q 版观感一致） */
export function themeForChapter(chapterId) {
  return Q_THEMES[CHAPTER_THEME[chapterId] || 'meadow'];
}
