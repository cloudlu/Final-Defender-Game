/**
 * PowerScale（v9.53f）：战力折算的**唯一**权重表。
 *
 * 战力 = "等效攻击力聚合"：所有输出向词条按本表折算成攻击力相加。
 * 这个概念横跨装备 / 宝石 / 佣兵 / 升级卡，任何一处自带权重表 = 第二个口径——
 * v9.36~v9.53e 之间 GameState.FULL / scoreEntry.PCT / gemPower 的内联数字三份并存并漂移
 * （"单件 +52、总战力 −20"，用户：亮亮 16 阶彩武 404 vs 10 阶 352）。
 *
 * 规则（有测试锁定）：
 *   - 折算权重只在这里定义。子系统（EquipmentForgeSystem / GemSystem）**引用**本表，不得复制数字。
 *   - 攻击力 add 型 1:1；百分比词条 = value(%) × PCT[stat]。
 *   - 防御词条（wallHp/wallBlock）不计战力，进生存评分。
 *
 * 改数值只能改这里——改完EquipmentForgeSystem.powerContribution / GemSystem.gemPower /
 * GameState.getTotalPower 三处同时生效，不可能再漂移。
 */
export const PCT_POWER = Object.freeze({
  critRate: 3.5,            // 1% 暴击 ≈ 3.5 攻（暴伤 cap 4.5 的期望边际）
  damage: 1,                // 1% 全伤害 = 1 攻
  gunDamage: 1,
  eliteDamage: 0.8,         // 限目标打折
  debuffTargetDamage: 0.7,
  highHpTargetDamage: 0.7,
  lowHpWallDamage: 0.7,
  explodeDamage: 0.8,
});

/** 未知百分比词条的兜底权重（与"全伤害"同口径） */
export const PCT_POWER_DEFAULT = 1;

/** 防御类词条：进生存评分（gemSurvival），不计战力 */
export const DEFENSE_STATS = Object.freeze(new Set(['wallHp', 'wallBlock']));

/** 把一条词条折算成等效攻击力（战力评分的唯一算式） */
export function affixPower(stat, value, isPct) {
  if (DEFENSE_STATS.has(stat)) return 0;
  if (isPct) return value * (PCT_POWER[stat] ?? PCT_POWER_DEFAULT);
  return value;
}
