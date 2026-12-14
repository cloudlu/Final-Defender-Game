import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { EquipmentForgeSystem } from './EquipmentForgeSystem.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * v9.20 攻击力接入战斗——三类玩家 DPS 区间锁定。
 * 背景：baseAttack 此前从未进战斗（品阶/强化/攻击力词条零实战效果）。
 * 现在 attackMult = 1 + atk × 0.002 作为独立乘区。本测试用"接近真实存档"的装备配置锁定：
 *  - 平民（VIP0，1 阶白装，无强化）：总枪伤 ≈ ×1.2
 *  - VIP5-6（2 阶蓝装，强化 5）：≈ ×1.4~1.6
 *  - 满氪（4 阶红装，强化满）：≈ ×2.3~2.6
 * 相对优势 ≈ 2 倍（naive 加法底盘会给满氪 ×69 → BOSS 0.3s 秒杀，已否决）。
 */
describe('v9.20 攻击力平衡：三类玩家区间', () => {
  const QI = { white: 0, green: 1, blue: 2, purple: 3, orange: 4, red: 5, rainbow: 6 };
  const build = ({ tier, quality, forgeLv, slots = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'] }) => {
    const fsave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } };
    const f = new EquipmentForgeSystem([], fsave, balanceData);
    const eq = {};
    for (const s of slots) {
      const e = f.generate({ slot: s, tier, quality, setId: false }); // v9.53：显式关掉套装系列，隔离底盘+强化
      e.affixes = []; // 隔离词条随机性：只测底盘+强化
      eq[s] = e.uid;
      if (forgeLv) fsave.forgeLevels[s] = forgeLv;
    }
    const state = new GameState(enemiesData, balanceData, [], null, { forgeSystem: f, equippedMap: eq, rngSeed: 1 });
    const st = state.getResolvedStats();
    return { atk: st.attackPower, mult: st.attackMult, damage: st.damage };
  };

  it('平民：1 阶白装无强化 → attackMult ≈ 1.12（底盘 60 攻）', () => {
    const r = build({ tier: 1, quality: 'white', forgeLv: 0 });
    expect(r.atk).toBe(60);
    expect(r.mult).toBeCloseTo(1 + 60 * balanceData.attackPower.toDamage, 4);
    expect(r.mult).toBeGreaterThan(1.1);
    expect(r.mult).toBeLessThan(1.2);
  });

  it('VIP5-6：2 阶蓝装强化 5 → attackMult ≈ 1.5（底盘 180 + 强化 150 = 330 攻）', () => {
    const r = build({ tier: 2, quality: 'blue', forgeLv: 5 });
    expect(r.atk).toBe(6 * (20 + 10) + 6 * 5 * 5);
    expect(r.mult).toBeGreaterThan(1.4);
    expect(r.mult).toBeLessThan(1.7);
  });

  it('满氪：4 阶红装强化满 → attackMult ≈ 2.46（底盘 480 + 强化 300 = 780 攻）', () => {
    const r = build({ tier: 4, quality: 'red', forgeLv: 10 });
    expect(r.atk).toBe(6 * (40 + 25) + 6 * 10 * 5);
    expect(r.mult).toBeGreaterThan(2.3);
    expect(r.mult).toBeLessThan(2.6);
  });

  it('相对优势 ≈ 2 倍（满氪 / 平民），远低于 naive 加法底盘的 ~12 倍', () => {
    const f2p = build({ tier: 1, quality: 'white', forgeLv: 0 }).mult;
    const whale = build({ tier: 4, quality: 'red', forgeLv: 10 }).mult;
    const ratio = whale / f2p;
    expect(ratio).toBeGreaterThan(1.8);
    expect(ratio).toBeLessThan(2.5);
    // naive (20+atk)/20 的比值——这就是被否决的方案
    const naive = (20 + 780) / (20 + 60);
    expect(naive).toBeGreaterThan(8);
    expect(ratio).toBeLessThan(naive / 3);
  });

  it('无装备：attackMult = 1（不改变原版裸装手感）', () => {
    const state = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
    const st = state.getResolvedStats();
    expect(st.attackPower).toBe(0);
    expect(st.attackMult).toBe(1);
  });

  it('attackMult 不受 damage cap(3.0) 影响：极端攻击力下 damage 仍封顶但 attackMult 线性', () => {
    const fsave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } };
    const f = new EquipmentForgeSystem([], fsave, balanceData);
    const e = f.generate({ slot: 'weapon', tier: 50, quality: 'rainbow' });
    e.affixes = [];
    fsave.forgeLevels.weapon = 10;
    const state = new GameState(enemiesData, balanceData, [], null, { forgeSystem: f, equippedMap: { weapon: e.uid }, rngSeed: 1 });
    const st = state.getResolvedStats();
    expect(st.damage).toBeLessThanOrEqual(3.0); // 百分比乘区仍受 cap
    expect(st.attackMult).toBeCloseTo(1 + (500 + 30 + 50) * 0.002, 4); // 攻击力不受 cap
    expect(st.attackMult).toBeGreaterThan(1);
  });

  it('toDamage 系数配置化：balance 缺省回退 0.002', () => {
    expect(balanceData.attackPower.toDamage).toBe(0.002);
    expect(balanceData.attackPower.forgeAtkPerLevel).toBe(5);
  });
});
