import { describe, it, expect } from 'vitest';
import { MercenarySystem } from './MercenarySystem.js';
import mercData from '../data/mercenaries.json';

const freshSave = () => ({ owned: {}, deployed: [null, null] });
const rng01 = { next: () => 0 };

describe('MercenarySystem', () => {
  it('recruit grants new mercenary at Lv1 base quality; duplicate gives shards', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    const r1 = m.recruit(rng01); // rng.next()=0 → 第一位（火焰尖兵）
    expect(r1.isNew).toBe(true);
    expect(m.save.owned['merc_flame'].level).toBe(1);
    expect(m.save.owned['merc_flame'].quality).toBe('卓越');
    const r2 = m.recruit(rng01);
    expect(r2.isNew).toBe(false);
    expect(m.save.owned['merc_flame'].shards).toBe(2);
  });

  it('passive attack stacks from ALL owned mercenaries (no deploy needed)', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_flame');  // 卓越 30
    m.acquire('merc_mg');     // 精良 15
    m.save.owned['merc_mg'].level = 30; // +90 等级加成（29×6.5≈188 floor）
    const total = m.getTotalPassiveAttack();
    expect(total).toBeGreaterThanOrEqual(30 + 15 + 100); // 保底品质加成+等级成长
  });

  it('单兵贡献 getPassiveAttack 与总和同源（UI 显示不再手写 6.5 公式）', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_flame');
    m.acquire('merc_mg');
    m.save.owned['merc_mg'].level = 30;
    const sum = Object.keys(m.save.owned).reduce((t, id) => t + m.getPassiveAttack(id), 0);
    expect(m.getTotalPassiveAttack()).toBe(sum);
    expect(m.getPassiveAttack('merc_mg')).toBe((mercData.atkBonusByQuality['精良'] || 0) + Math.floor(29 * MercenarySystem.LEVEL_ATK_PER_LEVEL));
    expect(m.getPassiveAttack('nope')).toBe(0);
  });

  it('deploy: two slots, no duplicates', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_flame');
    m.acquire('merc_mg');
    expect(m.deploy(0, 'merc_flame')).toBe(true);
    expect(m.deploy(1, 'merc_flame')).toBe(false); // 重复上阵拒绝
    expect(m.deploy(1, 'merc_mg')).toBe(true);
    expect(m.getDeployed().length).toBe(2);
  });

  it('combat stats inherit player attack by quality ratio', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_sniper'); // 精良 0.35 继承
    m.acquire('merc_chrono'); // 完美 0.5 继承
    m.deploy(0, 'merc_sniper');
    m.deploy(1, 'merc_chrono');
    const stats = m.getCombatStats(100); // 主角攻击 100
    const sniper = stats.find(s => s.id === 'merc_sniper');
    const chrono = stats.find(s => s.id === 'merc_chrono');
    // 狙击 0.35×0.7 系数 = 24.5
    expect(sniper.damage).toBeCloseTo(100 * 0.35 * 0.7, 1);
    // 超时空 0.5×1.64 = 82
    expect(chrono.damage).toBeCloseTo(100 * 0.5 * 1.64, 1);
  });

  it('level up costs gold and caps at 100', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_mg');
    expect(m.levelUp('merc_mg', 1000).level).toBe(2);
    expect(m.levelUp('merc_mg', 0).reason).toBe('poor');
    m.save.owned['merc_mg'].level = 100;
    expect(m.levelUp('merc_mg', 999999).reason).toBe('maxed');
  });

  it('quality upgrade raises inherit tier (钻石原子扣费)', () => {
    const m = new MercenarySystem(mercData.mercenaries, freshSave());
    m.acquire('merc_mg'); // 精良
    const save = { diamond: 100 };
    expect(m.getUpgradeQualityCost('merc_mg')).toBe(100); // 精良→卓越：20 × 5
    const r = m.upgradeQuality('merc_mg', save);
    expect(r.success).toBe(true);
    expect(r.quality).toBe('卓越');
    expect(r.cost).toBe(100);
    expect(save.diamond).toBe(0); // 引擎内扣费
  });

  describe('v9.17 回归：升品"点了没反应"（实为吞钻石）', () => {
    it('钻石不足 → poor，不扣费不升品，返回 have 供 UI 提示', () => {
      const m = new MercenarySystem(mercData.mercenaries, freshSave());
      m.acquire('merc_mg');
      const save = { diamond: 99 };
      const r = m.upgradeQuality('merc_mg', save);
      expect(r.success).toBe(false);
      expect(r.reason).toBe('poor');
      expect(r.cost).toBe(100);
      expect(r.have).toBe(99);
      expect(save.diamond).toBe(99);
      expect(m.save.owned['merc_mg'].quality).toBe('精良');
    });

    it('不传余额 → 视为无限（仅测试/脚本用），仍升品', () => {
      const m = new MercenarySystem(mercData.mercenaries, freshSave());
      m.acquire('merc_mg');
      expect(m.upgradeQuality('merc_mg').success).toBe(true);
    });

    it('逐档升到顶：价格 100/200/300/400/500，满后 maxed', () => {
      const m = new MercenarySystem(mercData.mercenaries, freshSave());
      m.acquire('merc_mg');
      const save = { diamond: 99999 };
      const costs = [];
      let r;
      while ((r = m.upgradeQuality('merc_mg', save)).success) costs.push(r.cost);
      expect(costs).toEqual([100, 200, 300, 400, 500]);
      expect(m.save.owned['merc_mg'].quality).toBe('绝世+3');
      expect(save.diamond).toBe(99999 - 1500);
      expect(m.upgradeQuality('merc_mg', save).reason).toBe('maxed');
      expect(m.getUpgradeQualityCost('merc_mg')).toBeNull();
    });

    it('被动攻击随品质提升（拥有即生效）', () => {
      const m = new MercenarySystem(mercData.mercenaries, freshSave());
      m.acquire('merc_mg');
      const before = m.getTotalPassiveAttack();
      m.upgradeQuality('merc_mg', { diamond: 1000 });
      expect(m.getTotalPassiveAttack()).toBeGreaterThan(before);
    });

    it('未拥有/未知 id → null/maxed 不抛错', () => {
      const m = new MercenarySystem(mercData.mercenaries, freshSave());
      expect(m.getUpgradeQualityCost('ghost')).toBeNull();
      expect(m.upgradeQuality('ghost', { diamond: 0 }).reason).toBe('maxed');
    });
  });
});
