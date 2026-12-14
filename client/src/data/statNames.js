/**
 * 属性中文名的唯一定义处（v9.53n）。
 *
 * 此前同一 stat 在六处各写一份：GameState.getBonusBreakdown、MenuScene 穿戴摘要、
 * GameScene 战利品标注、EquipmentForgeSystem._migrateLegacy（两份）、ui/statNames.js——
 * 且说法互相打架（防线血量/城墙血量、金币/金币获取、火系/火系伤害）。
 * 现在所有位置都 import 这里；单测扫源码禁止再出现内联副本。
 *
 * 长名 STAT_NAMES：详情/词条/加成明细（"火系伤害 +12%"）
 * 短名 STAT_NAMES_SHORT：紧凑卡片/战利品行（"火系+12"）——未列出的键回落到长名
 */
export const STAT_NAMES = {
  damage: '伤害',
  attackSpeed: '攻速',
  range: '射程',
  critRate: '暴击率',
  critDamage: '暴击伤害',
  slowPct: '减速强度',
  goldBonus: '金币',
  xpBonus: '经验',
  wallHp: '防线血量',
  baseAttack: '攻击力',
  gunDamage: '枪械伤害',
  instantKill: '秒杀',
  teleport: '传送',
  element_fire: '火系伤害',
  element_ice: '冰系伤害',
  element_electric: '电系伤害',
  element_wind: '风系伤害',
  element_physical: '物理系伤害',
  element_energy: '能量系伤害',
  debuffTargetDamage: '对负面怪伤害',
  highHpTargetDamage: '对高血怪伤害',
  lowHpWallDamage: '残墙增伤',
  explodeDamage: '爆炸伤害',
  eliteDamage: '对精英增伤',
};

export const STAT_NAMES_SHORT = {
  element_fire: '火系',
  element_ice: '冰系',
  element_electric: '电系',
  element_wind: '风系',
  element_physical: '物理系',
  element_energy: '能量系',
  debuffTargetDamage: '对负面怪',
  highHpTargetDamage: '对高血怪',
  lowHpWallDamage: '残墙',
  explodeDamage: '爆炸',
  eliteDamage: '对精英',
};

/** stat/旧英文名 → 中文长名（未知值原样返回） */
export function statCn(statOrName) {
  return STAT_NAMES[statOrName] || statOrName;
}

/** stat/旧英文名 → 中文短名（紧凑位置用；未知键回落长名） */
export function statCnShort(statOrName) {
  return STAT_NAMES_SHORT[statOrName] || statCn(statOrName);
}
