import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import {
  EquipmentForgeSystem, EQUIPMENT_SETS, SET_IDS, SET_BONUS, SET_MIN_TIER, QUALITY_ORDER,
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

describe('v9.53 套装表', () => {
  it('6 系列、元素互不重复且都在六系内；每档数值齐全', () => {
    expect(SET_IDS.length).toBe(6);
    const els = SET_IDS.map(id => EQUIPMENT_SETS[id].element);
    expect(new Set(els).size).toBe(6);
    for (const el of els) expect(['fire', 'ice', 'electric', 'wind', 'physical', 'energy']).toContain(el);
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
    expect(SET_BONUS[6].gunDamage).toBeGreaterThan(0);
  });
});

describe('v9.53 套装：生成与合成', () => {
  it('tier < 3 不带系列；tier ≥ 3 随机 6 选 1（种子固定可复现）', () => {
    const f = mkForge();
    const low = f.generate({ slot: 'weapon', tier: 1, quality: 'purple', rngLike: new SeededRNG(7) });
    const low2 = f.generate({ slot: 'weapon', tier: SET_MIN_TIER - 1, quality: 'purple', rngLike: new SeededRNG(7) });
    expect(low.setId).toBeUndefined();
    expect(low2.setId).toBeUndefined();
    const seen = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const e = f.generate({ slot: 'coat', tier: SET_MIN_TIER, quality: 'blue', rngLike: new SeededRNG(seed) });
      expect(SET_IDS).toContain(e.setId);
      seen.add(e.setId);
    }
    expect(seen.size).toBe(6); // 随机覆盖全部系列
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
      counts: { blaze: 3 }, active: [{ set: EQUIPMENT_SETS.blaze, pieces: 3, tier: 2, bonus: SET_BONUS[2] }],
    });
    wearSet(f, 'blaze', 4);
    expect(f.getSetBonuses(f.save.equipped).active[0].tier).toBe(4);
    wearSet(f, 'blaze', 6);
    expect(f.getSetBonuses(f.save.equipped).active[0].tier).toBe(6);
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

  it('getSetTotals：档位累加——6 件 = 2 件 + 4 件 + 6 件', () => {
    const f = mkForge();
    wearSet(f, 'thunder', 6);
    const t = f.getSetTotals(f.save.equipped);
    expect(t.element).toEqual({ electric: SET_BONUS[2].element + SET_BONUS[6].element });
    expect(t.damagePct).toBe(SET_BONUS[4].damagePct);
    expect(t.baseAttack).toBe(SET_BONUS[4].baseAttack);
    expect(t.gunDamage).toBe(SET_BONUS[6].gunDamage);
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
    expect(g.getSetTotals(map)).toEqual({ element: {}, damagePct: 0, baseAttack: 0, gunDamage: 0, sets: [] });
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

  it('getSpecials：2 件套 elements.fire +15；6 件套 +45 且 gunDamage +10', () => {
    const two = mkState(2);
    expect(two.forge.getSpecials(two.map).elements.fire).toBe(15);
    expect(two.forge.getSpecials(two.map).gunDamage).toBe(0);
    const six = mkState(6);
    const sp = six.forge.getSpecials(six.map);
    expect(sp.elements.fire).toBe(15 + 30);
    expect(sp.gunDamage).toBe(10);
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

  it('实战 4 件：无元素加成，非元素技能按 damage×attackMult 倍率；枪械乘区不动（gunDamage 只在 6 件档）', () => {
    const { none, set, neutralRatio } = mkPair(4);
    expect(neutralRatio).toBeGreaterThan(1.08); // +8% 加法叠加（基数 <1 时倍率 >1.08）+ 攻击力
    const e0 = spawnEnemy(none.s), e1 = spawnEnemy(set.s);
    const neutral = dmg(set.s, e1, 'ice') / dmg(none.s, e0, 'ice');
    expect(neutral).toBeCloseTo(neutralRatio, 6);
    expect(set.forge.getSpecials(set.map).gunDamage).toBe(0);
  });

  it('6 件枪械 +10% 真实乘到枪械伤害：_spawnBoss 同款 gunMult 路径（gemSpecials.gunDamage 合并装备+套装）', () => {
    const six = mkState(6);
    const sp = six.s.getResolvedStats(); // 触发 _collectAllMods 合并
    expect(six.s.gemSpecials.gunDamage).toBe(10);
    expect(six.s.gemSpecials.elements.fire).toBe(45);
  });
});
