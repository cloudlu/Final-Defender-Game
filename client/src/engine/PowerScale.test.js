/**
 * PowerScale（v9.53f）—— 战力折算的结构约束测试。
 *
 * 这里锁的不是具体分数，是三条不变量：
 *   1. 权重表唯一：装备 / 宝石 / GameState 都从 PowerScale 取，源码里不许再有内联数字表
 *   2. 偏导一致：换一件装备，Δ总战力 ≡ Δ单件分（用户：亮亮 16 阶彩武 404 vs 10 阶 352，总战力却只掉 20）
 *   3. 同一词词条在装备和宝石上折算相同（暴击 1% 都是 3.5 攻，不管它长在哪）
 *
 * 新增任何"算战力"的代码，先过这三关。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PCT_POWER, DEFENSE_STATS, affixPower } from './PowerScale.js';
import { EquipmentForgeSystem } from './EquipmentForgeSystem.js';
import { GemSystem } from './GemSystem.js';
import { GameState } from './GameState.js';
import { GlobalUpgradeSystem } from './GlobalUpgradeSystem.js';
import equipmentData from '../data/equipment.json';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import gemData from '../data/gems.json';
import globalUpgradesData from '../data/globalUpgrades.json';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rng01 = { next: () => 0 };
const freshSave = () => ({ inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 100, gunResearch: { level: 0 }, equipped: {} });
const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };

const mkEquip = (s, tier, quality, affixes, slot = 'weapon') => {
  const e = s.generate({ slot, tier, quality, rngLike: rng01, setId: false });
  e.affixes = affixes.map(a => ({ ...a }));
  return e;
};
const A = (stat, value, pct = false) => ({ id: stat, name: stat, stat, type: pct ? 'mul_pct' : 'add', value, pct });

/** 找一个真实宝石词条（gems.json），没有就跳过该断言 */
const gemAffix = (stat) => gemData.generalAffixes.find(a => a.stat === stat) || Object.values(gemData.slotAffixes || {}).flat().find(a => a.stat === stat);
const mkGemSystem = (affixId, quality = 3) => {
  const save = { collection: { g1: { affixId, quality } }, sockets: { weapon: ['g1', null] }, nextUid: 2 };
  return new GemSystem(gemData, save);
};

describe('PowerScale：战力权重表唯一', () => {
  it('装备与宝石引用的是同一个对象，不是各自的副本', () => {
    expect(EquipmentForgeSystem.PCT_POWER).toBe(PCT_POWER);
    expect(GemSystem.CRIT_POWER_WEIGHT).toBe(PCT_POWER.critRate);
    expect(EquipmentForgeSystem.DEFENSE_STATS).toBe(DEFENSE_STATS);
  });

  it('源码里不许再出现内联的权重数字表（第二个口径的结构性防线）', () => {
    // 任何 engine/*.js 里出现 "critRate: 3.5" 这种字面量，都是在 PowerScale 之外复制权重
    const dir = path.resolve(__dirname);
    const offenders = [];
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js') && !n.endsWith('.test.js') && n !== 'PowerScale.js')) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      if (/critRate\s*:\s*3\.5\b/.test(src)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  it('affixPower：防御 0 / add 1:1 / 百分比 × 权重 / 未知百分比兜底 1', () => {
    expect(affixPower('wallHp', 999)).toBe(0);
    expect(affixPower('baseAttack', 12)).toBe(12);
    expect(affixPower('critRate', 5, true)).toBe(17.5);
    expect(affixPower('damage', 8, true)).toBe(8);
    expect(affixPower('eliteDamage', 10, true)).toBe(8);
    expect(affixPower('someFutureStat', 10, true)).toBe(10);
  });
});

describe('PowerScale：同一词条在装备和宝石上折算相同', () => {
  it.each(['critRate', 'damage', 'gunDamage', 'eliteDamage'])('%s：装备词条 value% 的分 === 宝石同词条同 value 的分', (stat) => {
    const ga = gemAffix(stat);
    if (!ga) return; // gems.json 没有该词条就不比
    const forge = new EquipmentForgeSystem(equipmentData, freshSave(), balanceData);
    const equip = mkEquip(forge, 1, 'white', [A(stat, 10, true)]);
    const equipPower = forge.powerContribution(equip, 0) - forge.powerContribution(mkEquip(forge, 1, 'white', []), 0);
    const gemValue = 10; // 宝石词条值是百分点
    const gems = mkGemSystem(ga.id);
    // 临时把该品质的值改成 10 以便对齐比较（gemValue 读 affix.values[quality]）
    const orig = ga.values[3];
    ga.values[3] = 10;
    try {
      const gemPower = gems.gemPower({ affixId: ga.id, quality: 3 });
      expect(gemPower).toBeCloseTo(equipPower, 6);
      expect(gemValue).toBe(10); // 语义占位（值已对齐）
    } finally {
      ga.values[3] = orig;
    }
  });
});

describe('PowerScale：偏导一致——换装 Δ总战力 ≡ Δ单件分', () => {
  const build = (weaponAffixes, tier = 10, quality = 'rainbow', gems = null) => {
    const forge = new EquipmentForgeSystem(equipmentData, freshSave(), balanceData);
    const eq = {};
    for (const slot of ['helmet', 'coat', 'bracers', 'pants', 'shoes']) eq[slot] = null;
    const w = mkEquip(forge, tier, quality, weaponAffixes);
    eq.weapon = w.uid;
    const gu = new GlobalUpgradeSystem(globalUpgradesData.upgrades, GlobalUpgradeSystem.defaultSave());
    const st = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: eq, gemSystem: gems, globalUpgrades: gu });
    return { forge, st, w };
  };

  it('亮亮场景：16 阶彩武（词条差）vs 10 阶彩武（词条好）——两个方向都一致', () => {
    const hi = build([A('critRate', 3, true), A('baseAttack', 6)], 16);
    const lo = build([A('critRate', 4, true), A('baseAttack', 8), A('damage', 5, true)], 10);
    const dPiece = hi.forge.scoreEntry(hi.w) - lo.forge.scoreEntry(lo.w);
    const dTotal = hi.st.getTotalPower() - lo.st.getTotalPower();
    expect(dPiece).toBeGreaterThan(0);      // 16 阶底盘 +60 > 词条差 10.5 → 单件必须更高
    expect(dTotal).toBe(dPiece);            // 总战力变化必须等于单件差（修复前 +52 vs −20）
  });

  it('带"所有伤害+%"词条的装备不会被乘区项再算一次', () => {
    const withDmg = build([A('damage', 5, true)], 10);
    const without = build([], 10);
    const dPiece = withDmg.forge.scoreEntry(withDmg.w) - without.forge.scoreEntry(without.w);
    expect(dPiece).toBe(5);
    expect(withDmg.st.getTotalPower() - without.st.getTotalPower()).toBe(5);
  });

  it('品质技能加成只在单件里算一次（六件彩装：Σ单件 === 总战力）', () => {
    const forge = new EquipmentForgeSystem(equipmentData, freshSave(), balanceData);
    const eq = {};
    for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) eq[slot] = mkEquip(forge, 3, 'rainbow', [], slot).uid;
    const st = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: eq });
    expect(st.getResolvedStats().damage - 1).toBeCloseTo(1.08, 6); // 六件 ×18% 都进了面板乘区
    const sumPieces = Object.entries(eq).reduce((t, [slot, uid]) => t + forge.scoreEntry(forge.save.inventory.find(i => i.uid === uid), forge.getSlotLevel(slot)), 0);
    expect(st.getTotalPower()).toBe(sumPieces);
  });

  it('宝石：Δ总战力 ≡ ΔgetTotalGemPower（宝石的 damage 乘区词条不被乘区项重复算）', () => {
    const da = gemAffix('damage');
    if (!da) return;
    const gems = mkGemSystem(da.id);
    const withGem = build([], 10, 'rainbow', gems);
    const noGem = build([], 10, 'rainbow');
    expect(withGem.st.getTotalPower() - noGem.st.getTotalPower()).toBe(gems.getTotalGemPower());
  });

  it('g_attack 全局强化只算一次：每级 +5%（配置 perLevel）= +5 分，不是 显式 5 + 乘区 ≈5 = 10（v9.53g 修双计）', () => {
    const a = build([], 10), b = build([], 10);
    b.st.globalUpgrades.upgrade('g_attack', 1e9);
    b.st.globalUpgrades.upgrade('g_attack', 1e9);
    expect(b.st.globalUpgrades.getLevel('g_attack')).toBe(2);
    expect(b.st.getResolvedStats().damage - a.st.getResolvedStats().damage).toBeCloseTo(0.10, 6); // 实战乘区确实 +10%
    expect(b.st.getTotalPower() - a.st.getTotalPower()).toBe(10);                               // 战力 = 10，不是 20
  });

  it('升级卡的 damage（source upgrade）没有按件函数，留在乘区项里：+20% → +20', () => {
    const a = build([], 10), b = build([], 10);
    b.st.player.pendingStatMods.push({ id: 'stat_damage', source: 'upgrade', stat: 'damage', type: 'mul_pct', value: 0.20 });
    expect(b.st.getTotalPower() - a.st.getTotalPower()).toBe(20);
  });
});
