/**
 * ModifierPipeline: unified buff resolution.
 * Formula (order fixed, registration order irrelevant):
 *   final = (base + Σadd) × (1 + Σmul_pct) × Πmul
 * Per-stat caps applied last.
 *
 * 三种封顶模式（v9.35 属性上限体系，对齐原版"软上限"哲学——设计文档 §3.1）：
 *  - soft（倍率类 damage/critDamage/attackSpeed/goldBonus/xpBonus）：分段软上限
 *      raw ≤ keep → 原样；raw > keep → keep + (cap-keep)(raw-keep)/((cap-keep)+(raw-keep))，渐近 cap，永不归零。
 *      keep = 旧硬 cap（balance.modifierCapKeep）：**keep 以内与旧版完全一致**，前期/中期玩家零变化；
 *      超过旧 cap 的部分开始递减（替代旧硬截断——亮亮 damage 100% CAPPED，超出部分全丢）。
 *  - attackSpeed：值是"间隔缩放"（<1 更快），soft 施加在攻速倍率 (1/间隔) 上，再换算回间隔。
 *  - absolute（range/slowPct/critRate）：cap 是绝对上限，保留旧语义。
 *
 * critRate 不走本管线封顶：复合收益递减由 GameState.getCritRate() 单独算（需 base 与附加分离）。
 *
 * attackSpeed 约定：stat 值为"攻击间隔缩放"，1 = 正常，<1 = 更快。
 * mul_pct 为负值表示加速（如 -0.20 = 间隔 x0.8 ≈ 攻速 +25%）。
 */
export class ModifierPipeline {
  /**
   * @param {object} caps 封顶值（balance.modifierCap）
   * @param {object} [keeps] 各 stat 的原样区间（balance.modifierCapKeep，默认 1）
   */
  constructor(caps = {}, keeps = {}) {
    this.caps = caps;
    this.keeps = keeps;
  }

  /**
   * @param {number} baseValue
   * @param {string} stat
   * @param {Array<{stat:string,type:string,value:number}>} modifiers
   * @param {object} [opts] { noCap: true } 跳过封顶（critRate 复合算法需要原始 add）
   * @returns {number} rounded to 4 decimals
   */
  resolve(baseValue, stat, modifiers, opts = {}) {
    let add = 0, mulPct = 0, mul = 1;
    for (const m of modifiers) {
      if (m.stat !== stat) continue;
      if (m.type === 'add') add += m.value;
      else if (m.type === 'mul_pct') mulPct += m.value;
      else if (m.type === 'mul') mul *= m.value;
    }
    const raw = (baseValue + add) * (1 + mulPct) * mul;
    if (opts.noCap) return raw;
    const capped = this._clamp(stat, raw, baseValue);
    return Math.round(capped * 10000) / 10000;
  }

  /**
   * 分段软上限（v9.35）：
   *   raw ≤ keep → 原样
   *   raw > keep → keep + (cap-keep) × (raw-keep) / ((cap-keep) + (raw-keep))，渐近 cap，永不归零
   * 默认 keep=1。cap 未配置 / ≤keep 时不封顶。raw=∞ → cap。
   */
  static softCap(raw, cap, keep = 1) {
    if (!(cap > keep) || !(raw > keep)) return raw;
    if (!Number.isFinite(raw)) return cap;
    const room = cap - keep, over = raw - keep;
    return keep + room * over / (room + over);
  }

  _clamp(stat, value, baseValue) {
    const cap = this.caps[stat];
    if (cap === undefined) return value;
    if (stat === 'attackSpeed') {
      // 间隔语义：换成攻速倍率（1/间隔）→ soft 封顶 → 换回间隔。
      // keep = 旧 cap（2× 攻速），此区间内（含 -30% 卡的 1.43×）原样，否则前期玩家被削。
      // 间隔 ≤ 0（加成 ≥100%）视为攻速 ∞ → 取 cap（旧硬截断同样兜住负值）
      const speed = value > 0 ? 1 / value : Infinity;
      const cappedSpeed = ModifierPipeline.softCap(speed, cap, this.keeps.attackSpeed ?? 1);
      return 1 / cappedSpeed;
    }
    if (ABSOLUTE_CAP_STATS.has(stat)) {
      // 概率/加值类：cap 是绝对上限（旧语义保留）
      return Math.min(value, cap);
    }
    // 倍率类：soft 封顶作用于"相对倍率"（value/base），cap 是倍率上限（balance.json 语义不变）
    if (!(baseValue > 0)) return value; // base ≤ 0 无法算倍率，不封顶
    const ratio = value / baseValue;
    return baseValue * ModifierPipeline.softCap(ratio, cap, this.keeps[stat] ?? 1);
  }
}

// cap 为绝对值（非基数的倍率）的 stat。
// critRate：产品代码走 GameState.getCritRate 的复合算法；此处仅保证直接调 resolve 时不会按倍率压缩
const ABSOLUTE_CAP_STATS = new Set(['range', 'slowPct', 'critRate']);
