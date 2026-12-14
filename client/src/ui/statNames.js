import { STAT_NAMES, STAT_NAMES_SHORT, statCn } from '../data/statNames.js';

/**
 * 属性中文映射（UI 显示统一入口）。
 * v9.53n：表本身移到了 data/statNames.js（唯一来源），这里只保留 UI 侧的格式化助手，
 * 避免"改文案要同时改六份"。
 */
export { STAT_NAMES, STAT_NAMES_SHORT };

/** 任意词条名兜底转中文（存储值可能是英文 stat） */
export function affixCn(nameOrStat) {
  return statCn(nameOrStat);
}

/** 单条 effect 的中文描述："damage +5" → "伤害 +5"、"mul_pct -0.12" → "攻速 +12%"（attackSpeed 负值=更快） */
export function describeEffect(effect, { scale = 1 } = {}) {
  const name = STAT_NAMES[effect.stat] || affixCn(effect.name) || effect.stat;
  const v = Math.round(effect.value * scale * 100) / 100;
  if (effect.stat === 'attackSpeed') {
    const pct = Math.round(-v * 100);
    return pct >= 0 ? `${name} +${pct}%` : `${name} ${pct}%`;
  }
  const isPct = effect.pct || effect.type === 'mul_pct';
  const abs = isPct ? `+${Math.round(v * 100) / 100}%` : `+${v}`;
  return `${name} ${abs}`;
}
