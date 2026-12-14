import { describe, it, expect, vi } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import {
  EquipmentForgeSystem, EQUIPMENT_SETS, SET_IDS, SET_BONUS, SET_SIX_PIECE, SET_MIN_TIER, QUALITY_ORDER,
} from './EquipmentForgeSystem.js';
import { SeededRNG } from './SeededRNG.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import equipmentData from '../data/equipment.json';

/**
 * v9.53 装备套装。承诺：
 *  1. 生成：tier ≥ 3 随机带系列；低阶不带；显式 setId 优先
 *  2. 合成：3 件里 ≥2 件同系列 → 继承；否则随机
 *  3. 聚合：2/4/6 件档**累加**（不是只取最高档）；元素/枪械进 getSpecials，伤害%/攻击进管线——两处都接（铁律 10）
 *  4. 战斗：元素档真实乘到对应元素技能上；老存档 tier ≥ 3 构造时一次性补发（v9.55），tier < 3 零变化
 */

const SLOTS = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
const freshSave = () => ({ inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} });
const rng0 = { next: () => 0 };

/** 给 n 个部位各造一件指定系列/品质的装备并穿上 */
function wearSet(forge, setId, n, { quality = 'purple', tier = 5, affixes = [] } = {}) {
  const map = {};
  for (let i = 0; i < n; i++) {
    const slot = SLOTS[i];
    const e = forge.generate({ slot, tier, quality, rngLike: rng0, setId: setId ?? undefined });
    e.affixes = affixes.map(a => ({ ...a }));
    map[slot] = e.uid;
  }
  forge.save.equipped = map;
  return map;
}

function mkForge() {
  const save = freshSave();
  return new EquipmentForgeSystem(equipmentData, save, balanceData);
}

describe('v9.53/v9.57 套装表', () => {
  it('7 系列 = 六系元素（互不重复）+ 枪械火线（element=null）；每档数值齐全；6 件专属每套一项', () => {
    expect(SET_IDS.length).toBe(7);
    const els = SET_IDS.map(id => EQUIPMENT_SETS[id].element);
    expect(new Set(els.filter(Boolean)).size).toBe(6);
    expect(els.filter(e => e === null)).toEqual([null]); // 恰好一套枪械
    for (const el of els) if (el) expect(['fire', 'ice', 'electric', 'wind', 'physical', 'energy']).toContain(el);
    for (const id of SET_IDS) {
      const s = EQUIPMENT_SETS[id];
      expect(s.id).toBe(id);
      expect(s.name).toBeTruthy(); expect(s.icon).toBeTruthy();
      expect(typeof s.rgb).toBe('number');
    }
    expect(SET_BONUS[2].element).toBeGreaterThan(0);
    expect(SET_BONUS[4].damagePct).toBeGreaterThan(0);
    expect(SET_BONUS[4].baseAttack).toBeGreaterThan(0);
    expect(SET_BONUS[6].element).toBeGreaterThan(0);
    expect(SET_BONUS[6].gunDamage).toBeUndefined(); // v9.57：枪械 +10% 从共用表移除，改为火线专属
    // 6 件专属：7 套各恰好一项，字段互不重复（每套有身份）
    const keys = SET_IDS.map(id => Object.keys(SET_SIX_PIECE[id]));
    expect(keys.every(k => k.length === 1)).toBe(true);
    expect(new Set(keys.flat()).size).toBe(7);
    for (const id of SET_IDS) expect(Object.values(SET_SIX_PIECE[id])[0]).toBeGreaterThan(0);
  });
});

describe('v9.53 套装：生成与合成', () => {
  it('tier < 3 不带系列；tier ≥ 3 随机 7 选 1（种子固定可复现，覆盖全部系列含火线）', () => {
    const f = mkForge();
    const low = f.generate({ slot: 'weapon', tier: 1, quality: 'purple', rngLike: new SeededRNG(7) });
    const low2 = f.generate({ slot: 'weapon', tier: SET_MIN_TIER - 1, quality: 'purple', rngLike: new SeededRNG(7) });
    expect(low.setId).toBeUndefined();
    expect(low2.setId).toBeUndefined();
    const seen = new Set();
    for (let seed = 1; seed <= 60; seed++) {
      const e = f.generate({ slot: 'coat', tier: SET_MIN_TIER, quality: 'blue', rngLike: new SeededRNG(seed) });
      expect(SET_IDS).toContain(e.setId);
      seen.add(e.setId);
    }
    expect(seen.size).toBe(7); // 随机覆盖全部系列（含 v9.57 火线）
    expect(f.getSet({ setId: 'nope' })).toBeNull();
    expect(f.getSet({})).toBeNull();
    expect(f.getSet(null)).toBeNull();
  });

  it('显式 setId 优先（合成继承路径）；低阶传 setId 也生效；setId=false 强制无系列（测试隔离用）', () => {
    const f = mkForge();
    const e = f.generate({ slot: 'weapon', tier: 1, quality: 'white', rngLike: rng0, setId: 'frost' });
    expect(e.setId).toBe('frost');
    const off = f.generate({ slot: 'weapon', tier: 5, quality: 'red', rngLike: rng0, setId: false });
    expect(off.setId).toBeUndefined();
    // combine 的三件各不同 → inheritSet=undefined → 走随机（不是 false），仍必在 6 系内（见下条）
  });

  it('合成：3 件同系列 → 继承；2 件同系列 → 继承多数；三件各不同 → 随机（必在 6 系内）', () => {
    const f = mkForge();
    const mk = (setId) => f.generate({ slot: 'helmet', tier: 4, quality: 'green', rngLike: rng0, setId });
    let a = mk('blaze'), b = mk('blaze'), c = mk('blaze');
    let r = f.combine([a.uid, b.uid, c.uid]);
    expect(r.success).toBe(true);
    expect(r.item.setId).toBe('blaze');

    a = mk('blaze'); b = mk('frost'); c = mk('blaze');
    r = f.combine([a.uid, b.uid, c.uid]);
    expect(r.item.setId).toBe('blaze');

    a = mk('blaze'); b = mk('frost'); c = mk('gale');
    r = f.combine([a.uid, b.uid, c.uid]);
    expect(SET_IDS).toContain(r.item.setId); // 随机（tier 4 ≥ 3）
  });

  it('合成：3 件低阶无系列（tier 1）→ 合出的 tier 1 仍无系列（不凭空造套装）', () => {
    const f = mkForge();
    const mk = () => f.generate({ slot: 'bracers', tier: 1, quality: 'green', rngLike: rng0 });
    const r = f.combine([mk().uid, mk().uid, mk().uid]);
    expect(r.success).toBe(true);
    expect(r.item.setId).toBeUndefined();
  });
});

describe('v9.56 系列转移（确定性换系列，锻造石）', () => {
  const mkWith = (setId, tier = 5) => {
    const f = mkForge();
    const e = f.generate({ slot: 'weapon', tier, quality: 'purple', rngLike: rng0, setId });
    e.affixes = [{ poolId: 'atk', name: '攻击力', stat: 'baseAttack', type: 'add', value: 12, pct: false, locked: false }];
    f.save.forgeStones = 1000;
    return { f, e };
  };

  it('定价 20 + tier×5，吃 VIP 折扣向上取整', () => {
    const f = mkForge();
    expect(f.getTransferCost(3)).toBe(35);
    expect(f.getTransferCost(10)).toBe(70);
    expect(f.getTransferCost(16)).toBe(100);
    expect(f.getTransferCost(10, 0.7)).toBe(49);
    expect(f.getTransferCost(undefined)).toBe(25); // tier 缺失按 1
    expect(f.getTransferCost(10, 0)).toBe(1); // 折扣下限
  });

  it('成功：系列换成目标、词条一字不动、扣费精确', () => {
    const { f, e } = mkWith('blaze', 10);
    const before = JSON.stringify(e.affixes);
    const r = f.transferSet(e.uid, 'frost');
    expect(r).toMatchObject({ success: true, prevSet: 'blaze', cost: 70 });
    expect(e.setId).toBe('frost');
    expect(JSON.stringify(e.affixes)).toBe(before);
    expect(f.save.forgeStones).toBe(930);
  });

  it('拒绝：同系列 / 未知目标 / 无系列（tier<3 不许凭空造）/ 锻造石不足——全部不扣费', () => {
    const { f, e } = mkWith('blaze', 5);
    const stones = f.save.forgeStones;
    expect(f.transferSet(e.uid, 'blaze')).toMatchObject({ success: false, reason: 'same_set' });
    expect(f.transferSet(e.uid, 'nope')).toMatchObject({ success: false, reason: 'bad_target' });
    expect(f.transferSet(e.uid, undefined)).toMatchObject({ success: false, reason: 'bad_target' });
    expect(f.transferSet('ghost', 'frost')).toMatchObject({ success: false, reason: 'no_entry' });
    const low = f.generate({ slot: 'coat', tier: 1, quality: 'purple', rngLike: rng0 });
    expect(f.transferSet(low.uid, 'frost')).toMatchObject({ success: false, reason: 'no_set' });
    expect(f.save.forgeStones).toBe(stones);
    // 显式关掉套装的高阶装备同样无系列可转
    const off = f.generate({ slot: 'pants', tier: 5, quality: 'red', rngLike: rng0, setId: false });
    expect(f.transferSet(off.uid, 'frost').reason).toBe('no_set');
    f.save.forgeStones = 44;
    expect(f.transferSet(e.uid, 'frost')).toMatchObject({ success: false, reason: 'poor_stones', cost: 45 });
    expect(f.save.forgeStones).toBe(44);
    expect(e.setId).toBe('blaze'); // 未被改动
  });

  it('实战：转移后穿戴聚合按新系列算，旧系列计数归零', () => {
    const { f, e } = mkWith('blaze');
    // 再穿 1 件烈焰 → 2 件档激活
    const e2 = f.generate({ slot: 'helmet', tier: 5, quality: 'purple', rngLike: rng0, setId: 'blaze' });
    f.save.equipped = { weapon: e.uid, helmet: e2.uid };
    expect(f.getSetTotals(f.save.equipped).element).toEqual({ fire: 15 });
    f.transferSet(e.uid, 'frost');
    const t = f.getSetTotals(f.save.equipped);
    expect(t.element).toEqual({});
    expect(t.sets).toEqual([]); // 烈焰剩 1 件、寒霜 1 件，都不激活
  });
});

describe('v9.53 套装：聚合', () => {
  it('getSetBonuses：按穿戴表计数；<2 件不激活；active 记最高档', () => {
    const f = mkForge();
    wearSet(f, 'blaze', 1);
    expect(f.getSetBonuses(f.save.equipped)).toEqual({ counts: { blaze: 1 }, active: [] });
    wearSet(f, 'blaze', 3);
    expect(f.getSetBonuses(f.save.equipped)).toEqual({
      counts: { blaze: 3 }, active: [{ set: EQUIPMENT_SETS.blaze, pieces: 3, tier: 2, bonus: SET_BONUS[2], six: null }],
    });
    wearSet(f, 'blaze', 4);
    expect(f.getSetBonuses(f.save.equipped).active[0].tier).toBe(4);
    wearSet(f, 'blaze', 6);
    const six = f.getSetBonuses(f.save.equipped).active[0];
    expect(six.tier).toBe(6);
    expect(six.six).toBe(SET_SIX_PIECE.blaze); // v9.57：≥6 件附带系列专属
  });

  it('混穿两套各 3 件 → 两套各激活 2 件档，互不串', () => {
    const f = mkForge();
    const map = {};
    for (let i = 0; i < 3; i++) map[SLOTS[i]] = f.generate({ slot: SLOTS[i], tier: 5, quality: 'blue', rngLike: rng0, setId: 'blaze' }).uid;
    for (let i = 3; i < 6; i++) map[SLOTS[i]] = f.generate({ slot: SLOTS[i], tier: 5, quality: 'blue', rngLike: rng0, setId: 'frost' }).uid;
    f.save.equipped = map;
    const { counts, active } = f.getSetBonuses(map);
    expect(counts).toEqual({ blaze: 3, frost: 3 });
    expect(active.map(a => a.set.id).sort()).toEqual(['blaze', 'frost']);
    const t = f.getSetTotals(map);
    expect(t.element).toEqual({ fire: 15, ice: 15 });
    expect(t.damagePct).toBe(0); // 都没到 4 件
    expect(t.sets.length).toBe(2);
  });

  it('getSetTotals：档位累加——6 件 = 2 件 + 4 件 + 6 件 + 系列专属', () => {
    const f = mkForge();
    wearSet(f, 'thunder', 6);
    const t = f.getSetTotals(f.save.equipped);
    expect(t.element).toEqual({ electric: SET_BONUS[2].element + SET_BONUS[6].element });
    expect(t.damagePct).toBe(SET_BONUS[4].damagePct);
    expect(t.baseAttack).toBe(SET_BONUS[4].baseAttack);
    expect(t.gunDamage).toBe(0); // v9.57：雷霆不再送枪械 +10%
    expect(t.six).toEqual(SET_SIX_PIECE.thunder); // { stunAmp: 30 }
  });

  it('未穿戴的仓库套装不计入', () => {
    const f = mkForge();
    wearSet(f, 'blaze', 2);
    f.generate({ slot: 'weapon', tier: 5, quality: 'blue', rngLike: rng0, setId: 'blaze' }); // 仓库里多一件
    expect(f.getSetBonuses(f.save.equipped).counts.blaze).toBe(2);
  });

  it('老存档（v9.53 前无 setId）tier ≥ 3 → 构造时一次性补发系列；tier < 3 不补（对齐 generate 规则）', () => {
    // 真实老存档形状：先有装备数据、无 setsMigrated 标记，再被构造器加载
    const save = freshSave();
    for (let i = 0; i < 6; i++) save.inventory.push({ uid: `old${i}`, slot: SLOTS[i], tier: 5, quality: 'purple', affixes: [] });
    save.inventory.push({ uid: 'oldlow1', slot: 'weapon', tier: 1, quality: 'white', affixes: [] });
    save.inventory.push({ uid: 'oldlow2', slot: 'coat', tier: SET_MIN_TIER - 1, quality: 'green', affixes: [] });
    const g = new EquipmentForgeSystem(equipmentData, save, balanceData);
    expect(g.save.setsMigrated).toBe(true);
    for (let i = 0; i < 6; i++) expect(SET_IDS).toContain(g.save.inventory[i].setId);
    expect(g.save.inventory[6].setId).toBeUndefined();
    expect(g.save.inventory[7].setId).toBeUndefined();
    // 词条/品阶/品质不被迁移改动
    expect(g.save.inventory[0]).toMatchObject({ uid: 'old0', slot: 'weapon', tier: 5, quality: 'purple' });
  });

  it('补发只跑一次：二次构造不改已补的系列，也不补 setId=false 有意不带的装备', () => {
    const save = freshSave();
    const legacy = { uid: 'legacy', slot: 'weapon', tier: 5, quality: 'red', affixes: [] };
    save.inventory.push(legacy);
    const f = new EquipmentForgeSystem(equipmentData, save, balanceData);
    const assigned = legacy.setId;
    expect(SET_IDS).toContain(assigned);
    // 引擎有意不带套装的装备（测试隔离底盘/强化）：构造器之后生成，标记已置位 → 不会被二次构造误补
    const isolated = f.generate({ slot: 'coat', tier: 5, quality: 'red', rngLike: rng0, setId: false });
    expect(isolated.setId).toBeUndefined();
    new EquipmentForgeSystem(equipmentData, f.save, balanceData);
    expect(legacy.setId).toBe(assigned);
    expect(isolated.setId).toBeUndefined();
  });

  it('补发后仍有"无套装"的合法状态：tier < 3 装备 getSet 为 null、聚合为空、mods 不含 set_bonus', () => {
    const save = freshSave();
    for (let i = 0; i < 6; i++) save.inventory.push({ uid: `old${i}`, slot: SLOTS[i], tier: 1, quality: 'purple', affixes: [] });
    const map = Object.fromEntries(SLOTS.map((s, i) => [s, `old${i}`]));
    const g = new EquipmentForgeSystem(equipmentData, save, balanceData);
    expect(g.getSetBonuses(map)).toEqual({ counts: {}, active: [] });
    expect(g.getSetTotals(map)).toEqual({ element: {}, damagePct: 0, baseAttack: 0, gunDamage: 0, six: {}, sets: [] });
    expect(g.getEquippedModifiers(map).some(m => m.id.startsWith('set_bonus'))).toBe(false);
    expect(g.getSpecials(map)).toEqual({ instantKill: 0, teleport: 0, gunDamage: 0, debuffTargetDamage: 0, highHpTargetDamage: 0, elements: {} });
  });

  it('穿 1 件：counts 记 1 但不激活、不进任何乘区', () => {
    const f = mkForge();
    const map = wearSet(f, 'blaze', 1);
    expect(f.getSetBonuses(map).active).toEqual([]);
    expect(f.getEquippedModifiers(map).some(m => m.id.startsWith('set_bonus'))).toBe(false);
    expect(f.getSpecials(map).elements).toEqual({});
  });
});

describe('v9.53 套装：战斗接线（铁律 10 两处都加）', () => {
  const BASIC = enemiesData.find(c => c.id === 'enemy_basic');
  const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };

  function mkState(nPieces, setId = 'blaze') {
    const forge = mkForge();
    const map = wearSet(forge, setId, nPieces, { affixes: [] });
    const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: map });
    s.startWave();
    s.waveManager.spawnQueue.length = 0;
    return { s, forge, map };
  }
  const spawnEnemy = (s) => { const e = new Enemy(BASIC, 4, 5, 1000); e.hp = e.maxHp = 1e9; s.enemies.push(e); return e; };
  const dmg = (s, e, element) => s._rollDamageWithCrit(s.getResolvedStats(), 100, null, { enemy: e, element }).damage;

  it('getEquippedModifiers：4 件套多出 damage mul_pct 0.08 + baseAttack add 20；2 件套不出', () => {
    const two = mkState(2);
    expect(two.forge.getEquippedModifiers(two.map).some(m => m.id.startsWith('set_bonus'))).toBe(false);
    const four = mkState(4);
    const mods = four.forge.getEquippedModifiers(four.map);
    const d = mods.find(m => m.id === 'set_bonus_damage');
    const a = mods.find(m => m.id === 'set_bonus_atk');
    expect(d).toMatchObject({ source: 'set', stat: 'damage', type: 'mul_pct', value: SET_BONUS[4].damagePct / 100 });
    expect(a).toMatchObject({ source: 'set', stat: 'baseAttack', type: 'add', value: SET_BONUS[4].baseAttack });
  });

  it('getSpecials：2 件套 elements.fire +15；6 件套 +45 且 setSix.burnAmp=50（v9.57：不再有枪械 +10%）', () => {
    const two = mkState(2);
    expect(two.forge.getSpecials(two.map).elements.fire).toBe(15);
    expect(two.forge.getSpecials(two.map).gunDamage).toBe(0);
    expect(two.forge.getSpecials(two.map).setSix).toBeUndefined();
    const six = mkState(6);
    const sp = six.forge.getSpecials(six.map);
    expect(sp.elements.fire).toBe(15 + 30);
    expect(sp.gunDamage).toBe(0);
    expect(sp.setSix).toEqual({ burnAmp: 50 });
  });

  it('火线（v9.57）：2 件枪械 +15 / 6 件枪械 +45 且 setSix.gunPierce=1；elements 为空（枪械不是元素）', () => {
    const two = mkState(2, 'fireline');
    expect(two.forge.getSpecials(two.map)).toMatchObject({ gunDamage: 15, elements: {} });
    expect(two.forge.getSpecials(two.map).setSix).toBeUndefined();
    const six = mkState(6, 'fireline');
    const sp = six.forge.getSpecials(six.map);
    expect(sp.gunDamage).toBe(45);
    expect(sp.elements).toEqual({});
    expect(sp.setSix).toEqual({ gunPierce: 1 });
    // 枪械伤害真实变化：gunMult = 1 + 45/100
    expect(six.s.gemSpecials.gunDamage).toBe(45);
    expect(two.s.gemSpecials.gunDamage).toBe(15);
  });

  it('聚能 6 件（v9.57）：cdReduce 元素限定——setElementCd.energy=10，不进全局 cdReduce', () => {
    const six = mkState(6, 'nexus');
    const sp = six.s.gemSpecials;
    expect(sp.setSix).toEqual({ setElementCd: { energy: 10 } });
    expect(sp.cdReduce || 0).toBe(0); // 不污染宝石的全局 CD 词条
  });

  it('破甲 6 件（v9.57）：物理系无视 20% 抗性——对 resist physical 0.5 的敌人，净乘区 0.5 → 0.6', () => {
    const { none, set } = mkPair(6, 'pierce');
    expect(set.s.gemSpecials.setSix).toEqual({ resistPierce: 20 });
    const hit = (s, resist, element) => {
      const e = spawnEnemy(s); e.resist = resist; e.armor = 0;
      s._hitEnemy(e, 100, { element });
      return e.lastDamageTaken;
    };
    // 同一 _hitEnemy(100) 下两边都先吃管线 damage×attackMult 差异——用"抗性乘区"隔离：
    //   无套对 0.5 抗 = 0.5 × 基数；有套 = 0.6 × 基数。比值 = 1.2，与 ice（无抗性）比值对照后应恰为 0.6/0.5
    const physRatio = hit(set.s, { physical: 0.5 }, 'physical') / hit(none.s, { physical: 0.5 }, 'physical');
    const neutralRatio = hit(set.s, { ice: 0.5 }, 'ice') / hit(none.s, { ice: 0.5 }, 'ice');
    expect(physRatio / neutralRatio).toBeCloseTo(0.6 / 0.5, 6);
    // 只对物理系生效（与 +45% 物理元素档同范围）：火抗 0.5 对破甲套仍是 0.5——否则破甲成了"万能套"
    const fireRatio = hit(set.s, { fire: 0.5 }, 'fire') / hit(none.s, { fire: 0.5 }, 'fire');
    expect(fireRatio / neutralRatio).toBeCloseTo(1, 6);
    // 完全免疫（resist ≥ 1）不补偿：两边都是 1 点保底伤害
    expect(hit(set.s, { physical: 1 }, 'physical')).toBe(1);
    expect(hit(none.s, { physical: 1 }, 'physical')).toBe(1);
  });

  it('寒霜 6 件（v9.57）：冰系冻结时长 ×1.3；非冰系控制不变', () => {
    const six = mkState(6, 'frost');
    expect(six.s.gemSpecials.setSix).toEqual({ freezeAmp: 30 });
    const e = spawnEnemy(six.s);
    six.s._applyEffect(e, { type: 'freeze', duration: 1, _element: 'ice' }); // Enemy.freeze 写 stunTimer
    expect(e.stunTimer).toBeCloseTo(1.3, 6);
    expect(e.frozen).toBe(true);
    const e2 = spawnEnemy(six.s);
    six.s._applyEffect(e2, { type: 'freeze', duration: 1, _element: 'wind' }); // 其他元素的冻结不受寒霜加成
    expect(e2.stunTimer).toBeCloseTo(1, 6);
  });

  it('雷霆 6 件（v9.57）：电系麻痹时长 ×1.3', () => {
    const six = mkState(6, 'thunder');
    const e = spawnEnemy(six.s);
    six.s._applyEffect(e, { type: 'stun', duration: 0.5, _element: 'electric' });
    expect(e.stunTimer).toBeCloseTo(0.65, 6);
  });

  it('狂风 6 件（v9.57）：风系击退力度 ×1.3', () => {
    const six = mkState(6, 'gale');
    const e = spawnEnemy(six.s);
    e.knockback = vi.fn(); // 拦截：不依赖 Enemy.knockback 的内部位移实现
    six.s._applyEffect(e, { type: 'knockback', power: 2, _element: 'wind' });
    expect(e.knockback).toHaveBeenCalledWith(2 * 1.3);
  });

  it('烈焰 6 件（v9.57）：火系灼烧 DoT +50%；非 burn 的 dot 不受影响', () => {
    const six = mkState(6, 'blaze');
    const e = spawnEnemy(six.s);
    six.s._applyEffect(e, { type: 'burn', damage: 10, duration: 2, _element: 'fire' });
    expect(e.dotEffects[0].damage).toBe(15);
    const e2 = spawnEnemy(six.s);
    six.s._applyEffect(e2, { type: 'dot', damage: 10, duration: 2, _element: 'fire' }); // dot 不是 burn
    expect(e2.dotEffects[0].damage).toBe(10);
  });

  it('火线 6 件（v9.57）：枪械穿透 +1 真实进弹道——走 update() 让枪械开火，读 projectiles[].pierce', () => {
    const { none, set } = mkPair(6, 'fireline');
    const fireOnce = (s) => {
      spawnEnemy(s); // 需要可瞄准的敌人
      s.player.autoAttackTimer = 0; // 立即可开火
      s.update(1 / 60);
      return s.projectiles.map(p => p.pierceLeft);
    };
    const p0 = fireOnce(none.s), p1 = fireOnce(set.s);
    expect(p0.length).toBeGreaterThan(0);
    expect(p1.length).toBe(p0.length); // 弹数不变（穿透不加弹）
    expect(p1[0]).toBe(p0[0] + 1);   // 主弹穿透 +1
  });

  it('端到端（v9.57）：雷霆 6 件 → 真实 useSkill(empierce) 麻痹 0.6s × 1.3（_element 标记从 useSkill 传到 _applyEffect）', () => {
    const { none, set } = mkPair(6, 'thunder');
    const cast = (s) => {
      s.player.unlockSkill('empierce');
      const e = spawnEnemy(s); // 直线穿透：敌人放在玩家正前方（同列）
      e.col = s.player.x; e.row = s.player.y - 2;
      s.useSkill('empierce', e.col, e.row);
      return e.stunTimer;
    };
    const t0 = cast(none.s), t1 = cast(set.s);
    expect(t0).toBeGreaterThan(0);       // 无套：技能本身能麻痹
    expect(t1 / t0).toBeCloseTo(1.3, 6); // 有套：×1.3
  });

  it('端到端（v9.57）：聚能 6 件 → 能量技能 ray 的 CD 7.5 × 0.9 = 6.75；冰系 dryice 的 CD 不变', () => {
    const { none, set } = mkPair(6, 'nexus');
    const cdAfter = (s, id) => {
      s.player.unlockSkill(id);
      s.useSkill(id, s.player.x, s.player.y);
      return s.player.skills.find(k => k.id === id).currentCooldown;
    };
    expect(cdAfter(none.s, 'ray')).toBeCloseTo(7.5, 6);
    expect(cdAfter(set.s, 'ray')).toBeCloseTo(6.75, 6);
    expect(cdAfter(set.s, 'dryice')).toBeCloseTo(cdAfter(none.s, 'dryice'), 6); // 元素限定：冰系不享受
  });

  /** 同 tier 同品质，有系列 vs 无系列——唯一变量就是套装。
   *  注意 mul_pct 在管线里是**加法叠加**（damage = 1 + Σpct），不是连乘：+8% 套装在已有 +54% 品质加成上 = (1.62/1.54)，不是 ×1.08。
   *  attackMult 实测取自 stats（公式 1+atk×toDamage，别硬编码） */
  function mkPair(nPieces, setId = 'blaze') {
    function mk(withSet) {
      const forge = mkForge();
      const map = {};
      for (let i = 0; i < nPieces; i++) {
        const e = forge.generate({ slot: SLOTS[i], tier: 5, quality: 'purple', rngLike: rng0, setId: withSet ? setId : '__none__' });
        if (!withSet) delete e.setId;
        e.affixes = [];
        map[SLOTS[i]] = e.uid;
      }
      forge.save.equipped = map;
      const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: map });
      s.startWave(); s.waveManager.spawnQueue.length = 0;
      return { s, forge, map, stats: s.getResolvedStats() };
    }
    const none = mk(false), set = mk(true);
    // 非元素技能的倍率 = damage 比 × attackMult 比（两者都是独立乘区，相乘）
    const neutralRatio = (set.stats.damage / none.stats.damage) * ((set.stats.attackMult ?? 1) / (none.stats.attackMult ?? 1));
    return { none, set, neutralRatio };
  }

  it('实战 6 件：火系技能额外 ×1.45（元素档 15+30），其他元素按 damage×attackMult 管线倍率', () => {
    const { none, set, neutralRatio } = mkPair(6);
    expect(set.stats.attackMult).toBeGreaterThan(none.stats.attackMult); // 攻击力 +20 真进了乘区
    expect(set.stats.damage / none.stats.damage).toBeCloseTo(1.62 / 1.54, 6); // +8% 加法叠在 +54% 上
    const e0 = spawnEnemy(none.s), e1 = spawnEnemy(set.s);
    const fire = dmg(set.s, e1, 'fire') / dmg(none.s, e0, 'fire');
    const ice = dmg(set.s, e1, 'ice') / dmg(none.s, e0, 'ice');
    expect(ice).toBeCloseTo(neutralRatio, 6);
    expect(fire / ice).toBeCloseTo(1.45, 6);
  });

  it('实战 2 件：只有火系 ×1.15，其他元素与攻击力不变', () => {
    const { none, set, neutralRatio } = mkPair(2);
    expect(neutralRatio).toBeCloseTo(1, 6); // 2 件档没有 damage%/攻击力
    const e0 = spawnEnemy(none.s), e1 = spawnEnemy(set.s);
    const fire = dmg(set.s, e1, 'fire') / dmg(none.s, e0, 'fire');
    const ice = dmg(set.s, e1, 'ice') / dmg(none.s, e0, 'ice');
    expect(ice).toBeCloseTo(1, 6);
    expect(fire).toBeCloseTo(1.15, 6);
  });

  it('实战 4 件：无元素加成，非元素技能按 damage×attackMult 倍率；枪械乘区不动（任何套的 4 件档都不给枪械）', () => {
    const { none, set, neutralRatio } = mkPair(4);
    expect(neutralRatio).toBeGreaterThan(1.08); // +8% 加法叠加（基数 <1 时倍率 >1.08）+ 攻击力
    const e0 = spawnEnemy(none.s), e1 = spawnEnemy(set.s);
    const neutral = dmg(set.s, e1, 'ice') / dmg(none.s, e0, 'ice');
    expect(neutral).toBeCloseTo(neutralRatio, 6);
    expect(set.forge.getSpecials(set.map).gunDamage).toBe(0);
  });

  it('v9.57 公平性：6 件元素套不再送枪械 +10%——枪械加成只有火线给', () => {
    for (const id of ['blaze', 'frost', 'thunder', 'gale', 'pierce', 'nexus']) {
      const six = mkState(6, id);
      six.s.getResolvedStats(); // 触发 _collectAllMods 合并
      expect(six.s.gemSpecials.gunDamage).toBe(0);
      // nexus 的 cdReduce 元素限定 → 聚合时转成 setElementCd；其余直接透传
      expect(six.s.gemSpecials.setSix).toEqual(id === 'nexus' ? { setElementCd: { energy: 10 } } : SET_SIX_PIECE[id]);
    }
    const fire = mkState(6, 'fireline');
    fire.s.getResolvedStats();
    expect(fire.s.gemSpecials.gunDamage).toBe(45);
  });
});
