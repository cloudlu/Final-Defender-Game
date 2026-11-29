import { describe, it, expect } from 'vitest';
import { VipSystem, VIP_LEVELS, PERK_NAMES } from './VipSystem.js';

describe('VipSystem (v7.10 原版对齐: 功能性特权)', () => {
  it('defaults to level 0', () => {
    const v = new VipSystem();
    expect(v.level).toBe(0);
  });

  it('setInfo updates level', () => {
    const v = new VipSystem();
    v.setInfo({ vipLevel: 3, vipExp: 60 });
    expect(v.level).toBe(3);
  });

  it('perk names resolve for current level', () => {
    const v = new VipSystem({ vipLevel: 1, vipExp: 6 });
    expect(v.getPerkNames()).toContain('快速战斗次数+1');
  });

  it('next level yuan threshold', () => {
    const v = new VipSystem({ vipLevel: 1, vipExp: 6 });
    expect(v.nextLevelYuan).toBe(30); // VIP2 需要 30 元
    const max = new VipSystem({ vipLevel: 15, vipExp: 40000 });
    expect(max.nextLevelYuan).toBeNull(); // 满级
  });

  it('VIP table matches original game thresholds (15 tiers)', () => {
    const expected = [6, 30, 60, 120, 200, 300, 600, 1200, 2000, 4000, 6000, 12000, 20000, 28000, 40000];
    const actual = VIP_LEVELS.filter(l => l.level > 0).map(l => l.requiredYuan);
    expect(actual).toEqual(expected);
  });

  describe('v9.16 材料特权（锻造石产出/洗练消耗，不碰战斗数值）', () => {
    it('stoneDropMult：每 3 级 +10%，VIP0=1，VIP15=1.5', () => {
      const at = (lv) => new VipSystem({ vipLevel: lv }).stoneDropMult;
      expect(at(0)).toBe(1);
      expect(at(2)).toBe(1);       // 不足 3 级不加
      expect(at(3)).toBeCloseTo(1.1, 10);
      expect(at(6)).toBeCloseTo(1.2, 10);
      expect(at(14)).toBeCloseTo(1.4, 10);
      expect(at(15)).toBeCloseTo(1.5, 10);
    });

    it('rerollDiscount：每级 -2%，VIP0=1，VIP15=0.7，下限 0.5', () => {
      const at = (lv) => new VipSystem({ vipLevel: lv }).rerollDiscount;
      expect(at(0)).toBe(1);
      expect(at(5)).toBeCloseTo(0.9, 10);
      expect(at(15)).toBeCloseTo(0.7, 10);
      expect(at(99)).toBe(0.5); // 越界封顶
    });

    it('特权随 setInfo 更新（远端 VIP 到达后即时生效）', () => {
      const v = new VipSystem();
      expect(v.rerollDiscount).toBe(1);
      v.setInfo({ vipLevel: 10, vipExp: 4000 });
      expect(v.rerollDiscount).toBeCloseTo(0.8, 10);
      expect(v.stoneDropMult).toBeCloseTo(1.3, 10);
    });
  });
});
