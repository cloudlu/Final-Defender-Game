/**
 * FontKit（v9.49 Q 版化）：战斗场景统一字体栈。
 *
 * 目标：圆润、饱满、有"卡通感"的字体，替代全局 Arial。
 * 不引入外部字体文件（零加载、离线可用）——按平台回退：
 *   1. Arial Rounded MT Bold  — Windows / macOS 自带，真正圆角的拉丁/数字
 *   2. Varela Round           — 部分安卓机预装
 *   3. YouYuan / 幼圆         — Windows 中文圆体（中文飘字用）
 *   4. Microsoft YaHei UI     — 中文兜底（比 Arial 的中文渲染圆润）
 *   5. Arial                  — 最终兜底
 *
 * 注意：Phaser Text 的 fontFamily 是 CSS font-family 字符串，含空格的名字要加引号。
 */
export const FONT_ROUND = "'Arial Rounded MT Bold', 'Varela Round', 'YouYuan', 'Microsoft YaHei UI', Arial, sans-serif";

/** Q 版战斗配色：饱和度拉高、偏糖果色（替换原来的低饱和灰蓝） */
export const QC = {
  // 飘字
  dmgNormal: '#ffffff',
  dmgCrit: '#ffe14d',     // 亮黄
  dmgKill: '#ff5a5a',     // 亮红
  dmgOutline: '#3a1a1a',  // 深红描边（致死）
  shadow: 'rgba(0,0,0,0.55)',
  // 血条
  hpHigh: 0x5ee85e, hpMid: 0xffd23f, hpLow: 0xff5555, hpBg: 0x2a1f3a,
  // 场景
  sky: '#4a9de8', grass: 0x6fcf5a, wall: 0xd9a066, wallDark: 0xa8703a, wallLight: 0xf2c98a,
};
