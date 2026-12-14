/**
 * 技能卡 / 抽卡的 4 档稀有度（普通/稀有/史诗/传说）。
 * v9.53i 唯一定义：此前 GachaPanel 与 UpgradeOverlay 各一份（字段还各缺一半——一个缺 bg、一个缺 color）。
 * 与装备的 7 档品质（EquipmentForgeSystem.QUALITY_COLORS）是两个概念，色值相同纯属派生。
 */
export const SKILL_RARITY_COLORS = Object.freeze({
  white: Object.freeze({ border: 0xaaaaaa, bg: 0x2a2a3a, label: '普通', color: '#aaaaaa' }),
  blue: Object.freeze({ border: 0x4488ff, bg: 0x1a2a4a, label: '稀有', color: '#4488ff' }),
  purple: Object.freeze({ border: 0xaa44ff, bg: 0x2a1a4a, label: '史诗', color: '#aa44ff' }),
  orange: Object.freeze({ border: 0xff8800, bg: 0x4a2a1a, label: '传说', color: '#ff8800' }),
});
