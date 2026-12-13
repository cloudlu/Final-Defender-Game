import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * v9.35 暴击率复合收益递减（设计文档 §3.1，对齐原版）：
 *   critRate = 0.05 + 0.95 × Σ附加，cap 95%。
 * 背景：旧硬上限 75% 让亮亮 97.6% 附加中 22.6% 归零；洗了 14 条暴击一大半无效，UI 无提示。
 */
describe('v9.35 暴击率复合算法', () => {
  const mk = (critAdds = [], extra = {}) => {
    const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1, ...extra });
    s.player.pendingStatMods.push(...critAdds.map(v => ({ id: 'c', stat: 'critRate', type: 'add', value: v })));
    return s;
  };
  const rate = (bonus) => mk([bonus]).getCritRate().rate;

  it('无加成 = 基础 5%', () => {
    expect(mk().getResolvedStats().critRate).toBe(0.05);
    expect(rate(0)).toBe(0.05);
  });

  it('复合公式：rate = 0.05 + 0.95 × bonus', () => {
    expect(rate(0.2)).toBeCloseTo(0.05 + 0.95 * 0.2, 6);   // 24%
    expect(rate(0.5)).toBeCloseTo(0.05 + 0.95 * 0.5, 6);   // 52.5%（原版 50% 质变点附近）
    expect(rate(0.926)).toBeCloseTo(0.05 + 0.95 * 0.926, 6); // 亮亮实际 bonus → 93%
  });

  it('永不归零：bonus 超过旧 75% 硬上限后仍单调递增，直至 95% cap 后持平（回归：旧版 0.926 → 0.75，现在 0.93）', () => {
    // cap 前严格递增（旧版在 0.75 处直接归零/截断）
    let prev = 0;
    for (const b of [0.5, 0.75, 0.8, 0.9, 0.926]) {
      const r = rate(b);
      expect(r, `bonus ${b}`).toBeGreaterThan(prev);
      prev = r;
    }
    expect(rate(0.926)).toBeGreaterThan(0.75);
    expect(rate(0.926)).toBeCloseTo(0.05 + 0.95 * 0.926, 4); // 0.9297
    // bonus ≥ 1.0 后已到 95% cap，持平不再增长（这是"渐近 cap"的正确表现，不是归零）
    expect(rate(1.0)).toBe(0.95);
    expect(rate(2.0)).toBe(0.95);
    expect(rate(10)).toBe(0.95);
  });

  it('cap 95%：bonus ≥ 1.0 封顶，不会 100% 必暴', () => {
    expect(rate(1.0)).toBe(0.95);
    expect(rate(100)).toBe(0.95);
    expect(rate(100)).toBeLessThan(1);
  });

  it('边际收益递减：每 +0.1 bonus 的实际增益随 bonus 增大而减小', () => {
    const d1 = rate(0.1) - rate(0), d2 = rate(1.0) - rate(0.9);
    expect(d1).toBeGreaterThan(d2);
    expect(d2).toBeCloseTo(0.045, 4); // 接近 cap 时几乎无感
  });

  it('多来源叠加（装备词条 + 升级卡 + 宝石）正确求和', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
    s.player.pendingStatMods.push(
      { id: 'a', stat: 'critRate', type: 'add', value: 0.05 },
      { id: 'b', stat: 'critRate', type: 'add', value: 0.10 },
    );
    const crit = s.getCritRate();
    expect(crit.bonus).toBeCloseTo(0.15, 10);
    expect(crit.rate).toBeCloseTo(0.05 + 0.95 * 0.15, 6);
    expect(s.getResolvedStats().critBonus).toBeCloseTo(0.15, 10); // 面板用
  });

  it('mul_pct 型 critRate 按 base 折算计入 bonus', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
    s.player.pendingStatMods.push({ id: 'p', stat: 'critRate', type: 'mul_pct', value: 1.0 });
    expect(s.getCritRate().bonus).toBeCloseTo(0.05, 10); // +100% of base 0.05
  });

  it('负 bonus 不产生负暴击（钳到 0）', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
    s.player.pendingStatMods.push({ id: 'n', stat: 'critRate', type: 'add', value: -1 });
    expect(s.getCritRate().rate).toBe(0.05);
  });

  it('getDiminishingStats：bonus ≥ 1.0 时 critRate 进入递减集合（roll 排除）', () => {
    expect(mk([0.5]).getDiminishingStats().has('critRate')).toBe(false);
    expect(mk([1.0]).getDiminishingStats().has('critRate')).toBe(true);
    expect(mk([0.9]).getDiminishingStats().has('critRate')).toBe(false);
  });
});
