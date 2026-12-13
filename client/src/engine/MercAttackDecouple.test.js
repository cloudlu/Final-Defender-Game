import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * v9.36 佣兵被动攻击解耦（设计文档 §3.1 / §佣兵）：
 * 旧：mercAtk/10 以 add 注入 damage → 一个满星佣兵直接把 damage 顶穿 keep（亮亮 damage 撞 4.5），
 *     氪佬继续升佣兵收益被软上限吃掉，且 damage 词条被 statFilter 永久排除。
 * 新：mercAtk 1:1 注入 baseAttack → 走 attackMult 独立乘区（不受 damage 软上限封顶）。
 */
describe('v9.36 佣兵攻击走 attackMult（不受 damage cap）', () => {
  const fakeMerc = (atk) => ({ getTotalPassiveAttack: () => atk });

  it('佣兵攻击计入 attackPower/attackMult，不再灌进 damage', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { mercenarySystem: fakeMerc(500), rngSeed: 1 });
    const st = s.getResolvedStats();
    expect(st.attackPower).toBe(500);
    expect(st.attackMult).toBeCloseTo(1 + 500 * balanceData.attackPower.toDamage, 6); // 1 + 500×0.002 = 2
    expect(st.damage).toBe(1); // 旧实现会变成 ~51 再被 cap 到 4.5
  });

  it('巨量佣兵也压不穿 damage 软上限（damage 与 attackMult 各自独立）', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { mercenarySystem: fakeMerc(20000), rngSeed: 1 });
    const st = s.getResolvedStats();
    expect(st.damage).toBe(1);                 // damage 完全独立于佣兵
    expect(st.attackMult).toBeGreaterThan(10); // attackMult 线性增长，不封顶
    // 战力把佣兵 1:1 计入攻击聚合
    expect(s.getTotalPower()).toBe(20000);
  });

  it('佣兵不在 getDiminishingStats 触发 damage 递减（damage 词条仍可洗出）', () => {
    const s = new GameState(enemiesData, balanceData, [], null, { mercenarySystem: fakeMerc(20000), rngSeed: 1 });
    expect(s.getDiminishingStats().has('damage')).toBe(false);
  });
});
