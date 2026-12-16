import { describe, it, expect } from 'vitest';
import { EquipmentForgeSystem, QUALITY_ORDER, QUALITY_NAMES, ROLL_POOL } from './EquipmentForgeSystem.js';
import { GameState } from './GameState.js';
import { SeededRNG } from './SeededRNG.js';
import equipmentData from '../data/equipment.json';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

const freshSave = () => ({
  inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 100,
  gunResearch: { level: 0 }, equipped: {},
});
const rng01 = { next: () => 0 };

describe('EquipmentForgeSystem (v7.2 属性容器重构)', () => {
  it('generate creates equipment with slot/tier/quality and rolls by quality', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const white = s.generate({ slot: 'weapon', tier: 3, quality: 'white', rngLike: rng01 });
    expect(white.slot).toBe('weapon');
    expect(white.tier).toBe(3);
    expect(white.affixes.length).toBe(0); // 白 0 条
    const purple = s.generate({ slot: 'coat', tier: 1, quality: 'purple', rngLike: rng01 });
    expect(purple.affixes.length).toBe(2); // 紫 2 条
  });

  it('base attack = tier×10 + quality×5', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'weapon', tier: 3, quality: 'green', rngLike: rng01 });
    expect(s.getBaseAttack(a)).toBe(35); // 30 + 5
  });

  it('slot forge: level persists on slot (inherit across equipment swap)', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    expect(s.forgeSlot('weapon', 200).success).toBe(true);
    expect(s.getSlotLevel('weapon')).toBe(1);
    const newEquip = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
    expect(s.getSlotLevel('weapon')).toBe(1); // 换装备继承
    expect(newEquip.slot).toBe('weapon');
  });

  describe('v9.19 回归：部位强化必须进战斗管线（此前只涨评分不涨实战）', () => {
    it('强化后 getEquippedModifiers 多出 baseAttack add = lv × 5（v9.20 砍半：15→5）', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
      const before = s.getEquippedModifiers({ weapon: a.uid });
      expect(before.find(m => m.id === 'forge_weapon')).toBeUndefined(); // 0 级无加成
      s.forgeSlot('weapon', 100000);
      s.forgeSlot('weapon', 100000);
      s.forgeSlot('weapon', 100000);
      const after = s.getEquippedModifiers({ weapon: a.uid });
      const forgeMod = after.find(m => m.id === 'forge_weapon');
      expect(forgeMod).toBeTruthy();
      expect(forgeMod.stat).toBe('baseAttack');
      expect(forgeMod.type).toBe('add');
      expect(forgeMod.value).toBe(15); // 3 级 × 5
      expect(EquipmentForgeSystem.FORGE_ATK_PER_LEVEL).toBe(5);
    });

    it('balance.attackPower.forgeAtkPerLevel 可覆盖默认值', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave(), { attackPower: { forgeAtkPerLevel: 8 } });
      const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
      s.forgeSlot('weapon', 100000);
      expect(s.forgeAtkPerLevel).toBe(8);
      expect(s.getEquippedModifiers({ weapon: a.uid }).find(m => m.id === 'forge_weapon').value).toBe(8);
      const dflt = new EquipmentForgeSystem(equipmentData, freshSave());
      expect(dflt.forgeAtkPerLevel).toBe(5);
    });

    it('槽位继承：换装备后强化加成仍按部位生效，id 不随装备变', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'blue', rngLike: rng01 });
      s.forgeSlot('coat', 100000);
      const b = s.generate({ slot: 'coat', tier: 3, quality: 'purple', rngLike: rng01 });
      const mods = s.getEquippedModifiers({ coat: b.uid });
      const forge = mods.find(m => m.id === 'forge_coat');
      expect(forge.value).toBe(5);
      expect(mods.find(m => m.id === `baseatk_${a.uid}`)).toBeUndefined(); // 旧件不在穿戴表
    });

    it('未强化部位不产生空 modifier（0 级跳过）', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'helmet', tier: 1, quality: 'blue', rngLike: rng01 });
      const mods = s.getEquippedModifiers({ helmet: a.uid });
      expect(mods.filter(m => m.id.startsWith('forge_')).length).toBe(0);
    });

    it('满级 10 = +50 攻/部位，六部位满级 = +300', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const eq = {};
      for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) {
        const e = s.generate({ slot, tier: 1, quality: 'white', rngLike: rng01 });
        eq[slot] = e.uid;
        for (let i = 0; i < 10; i++) s.forgeSlot(slot, 1000000);
      }
      const total = s.getEquippedModifiers(eq).filter(m => m.id.startsWith('forge_')).reduce((t, m) => t + m.value, 0);
      expect(total).toBe(300);
    });
  });

  it('slot forge validates gold and max level', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    expect(s.forgeSlot('weapon', 0).reason).toBe('poor_gold');
    s.save.forgeLevels.weapon = 10;
    expect(s.forgeSlot('weapon', 99999).reason).toBe('maxed');
  });

  it('quality upgrade consumes stones, auto-fills new roll slots, caps at rainbow', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'coat', tier: 1, quality: 'white', rngLike: rng01 });
    expect(s.getUpgradeQualityCost(a.uid)).toBe(10);
    s.save.forgeStones = 5;
    expect(s.upgradeQuality(a.uid).reason).toBe('poor_stones');
    s.save.forgeStones = 1000;
    expect(s.upgradeQuality(a.uid).quality).toBe('green');
    expect(a.affixes.length).toBe(1); // 绿解锁 1 条
    // 逐档升到 rainbow（每档补 roll）
    s.save.forgeStones = 100000;
    while (s.upgradeQuality(a.uid).success) { /* 逐档升 */ }
    expect(a.quality).toBe('rainbow');
    expect(a.affixes.length).toBe(4); // 彩 4 条
  });

  it('reroll: 对齐原版整条重掷（类型+数值）、锁定条跳过、扣基础价', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
    s.save.forgeStones = 100;
    const before = { ...a.affixes[0] };
    const r = s.rerollSlot(a.uid, 0, { next: () => 0.999 }); // 高随机 → 必出与 rng01(=0) 不同的词条/数值
    expect(r.success).toBe(true);
    expect(s.save.forgeStones).toBe(100 - EquipmentForgeSystem.REROLL_COST);
    expect(r.cost).toBe(EquipmentForgeSystem.REROLL_COST);
    expect(r.prev).toEqual(before);               // 返回旧词条供 UI 显示"旧→新"
    expect(a.affixes[0].poolId).not.toBe(before.poolId); // 类型变了（整条重掷，非仅数值）
    expect(a.affixes[0].name).toBe(ROLL_POOL[ROLL_POOL.length - 1].name);
    expect(a.affixes[0].value).toBeGreaterThan(before.value); // 数值也重掷（偏高区间）
    const afterFirst = s.save.forgeStones;
    a.affixes[0].locked = true;
    expect(s.rerollSlot(a.uid, 0, rng01).reason).toBe('locked');
    expect(s.save.forgeStones).toBe(afterFirst); // 锁定不扣费
  });

  it('reroll 允许同词条重复出现（原版"三条物理系攻击力"）', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'red', rngLike: rng01 }); // 红 3 条
    s.save.forgeStones = 1000;
    // 洗到三条都是同一词条（rng 恒 0 → 永远抽 ROLL_POOL[0]）
    for (let i = 0; i < 3; i++) s.rerollSlot(a.uid, i, rng01);
    const ids = a.affixes.map(x => x.poolId);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBe(ROLL_POOL[0].id);
  });

  it('reroll 余额不足 → 不扣费不改词条；cost 随失败返回', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
    s.save.forgeStones = 9; // 基础价 10（v9.16）
    const before = JSON.stringify(a.affixes[0]);
    const r = s.rerollSlot(a.uid, 0, rng01);
    expect(r.success).toBe(false);
    expect(r.reason).toBe('poor_stones');
    expect(r.cost).toBe(10);
    expect(s.save.forgeStones).toBe(9);
    expect(JSON.stringify(a.affixes[0])).toBe(before);
  });

  it('基础消耗 10；VIP 折扣按比例向下取整（VIP15 ×0.7 → 7），下限 1', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    expect(EquipmentForgeSystem.REROLL_COST).toBe(10);
    expect(s.getRerollCost()).toBe(10);
    expect(s.getRerollCost(1)).toBe(10);
    expect(s.getRerollCost(0.7)).toBe(7);
    expect(s.getRerollCost(0.9)).toBe(9);
    expect(s.getRerollCost(0.05)).toBe(1);
    // 实扣按折扣价
    const a = s.generate({ slot: 'coat', tier: 1, quality: 'blue', rngLike: rng01 });
    s.save.forgeStones = 10;
    expect(s.rerollSlot(a.uid, 0, rng01, 0.7).cost).toBe(7);
    expect(s.save.forgeStones).toBe(3);
  });

  describe('一键洗练 rerollAll（🔒 锁定条保留——锁定的意义所在）', () => {
    it('重掷全部未锁定条，锁定条类型/数值不变；消耗 = 单价 × 未锁定数', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'weapon', tier: 1, quality: 'red', rngLike: rng01 }); // 红 3 条
      s.save.forgeStones = 1000;
      // 第 1 条洗成 0.999（高值）后锁定
      s.rerollSlot(a.uid, 0, { next: () => 0.999 });
      a.affixes[0].locked = true;
      const lockedSnap = JSON.stringify(a.affixes[0]); // 锁定后再拍快照
      const r = s.rerollAll(a.uid, { next: () => 0.5 });
      expect(r.success).toBe(true);
      expect(r.results.length).toBe(2);           // 只洗了 2 条
      expect(r.cost).toBe(20);                     // 10 × 2
      expect(s.save.forgeStones).toBe(1000 - 10 - 20); // 单条洗 10 + 一键洗 20（均无折扣）
      expect(JSON.stringify(a.affixes[0])).toBe(lockedSnap); // 锁定条原样
      expect(a.affixes[0].locked).toBe(true);
      expect(r.results.map(x => x.idx)).toEqual([1, 2]);
    });

    it('全部锁定 → all_locked，不扣费', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'purple', rngLike: rng01 });
      a.affixes.forEach(x => { x.locked = true; });
      s.save.forgeStones = 100;
      const r = s.rerollAll(a.uid);
      expect(r.success).toBe(false);
      expect(r.reason).toBe('all_locked');
      expect(s.save.forgeStones).toBe(100);
    });

    it('余额不足 → 原子失败：不扣费、任何条都不变', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'red', rngLike: rng01 }); // 3 条
      s.save.forgeStones = 25; // 需要 30
      const snap = JSON.stringify(a.affixes);
      const r = s.rerollAll(a.uid);
      expect(r.success).toBe(false);
      expect(r.reason).toBe('poor_stones');
      expect(r.cost).toBe(30);
      expect(s.save.forgeStones).toBe(25);
      expect(JSON.stringify(a.affixes)).toBe(snap);
    });

    it('VIP 折扣作用于一键洗练总价', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'red', rngLike: rng01 }); // 3 条
      s.save.forgeStones = 100;
      const r = s.rerollAll(a.uid, null, 0.7); // 单价 7 × 3 = 21
      expect(r.cost).toBe(21);
      expect(s.save.forgeStones).toBe(79);
    });

    it('不存在的装备 → no_entry', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      expect(s.rerollAll('nope').reason).toBe('no_entry');
    });
  });

  describe('精炼 refineSlot（v9.17：锁词条类型，只重掷数值）', () => {
    it('类型不变、数值在词条池范围内重掷、消耗 = 洗练价 ×1.5', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 }); // rng01 → ROLL_POOL[0]=atk
      s.save.forgeStones = 100;
      const before = { ...a.affixes[0] };
      expect(before.poolId).toBe(ROLL_POOL[0].id);
      const r = s.refineSlot(a.uid, 0, { next: () => 0.999 }); // 高随机 → 数值靠近上限
      expect(r.success).toBe(true);
      expect(r.cost).toBe(15); // 10 × 1.5
      expect(s.save.forgeStones).toBe(85);
      expect(a.affixes[0].poolId).toBe(before.poolId); // 类型锁定
      expect(a.affixes[0].name).toBe(before.name);
      expect(a.affixes[0].stat).toBe(before.stat);
      const [lo, hi] = ROLL_POOL[0].range;
      expect(a.affixes[0].value).toBeGreaterThanOrEqual(lo);
      expect(a.affixes[0].value).toBeLessThanOrEqual(hi);
      expect(a.affixes[0].value).toBeGreaterThan(before.value); // 0 → 高值
      expect(r.prev).toEqual(before);
    });

    it('多轮精炼：类型永远不变，数值始终落在池范围', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'red', rngLike: rng01 }); // 红 3 条
      s.save.forgeStones = 100000;
      const rng = new SeededRNG(42);
      const types = a.affixes.map(x => x.poolId);
      for (let round = 0; round < 50; round++) {
        for (let i = 0; i < 3; i++) {
          const r = s.refineSlot(a.uid, i, rng);
          expect(r.success).toBe(true);
        }
      }
      expect(a.affixes.map(x => x.poolId)).toEqual(types);
      for (const x of a.affixes) {
        const pool = ROLL_POOL.find(p => p.id === x.poolId);
        const [lo, hi] = pool.range;
        expect(x.value).toBeGreaterThanOrEqual(lo);
        expect(x.value).toBeLessThanOrEqual(hi);
      }
    });

    it('VIP 折扣：VIP15（×0.7）→ ceil(10×1.5×0.7)=11', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      expect(s.getRefineCost()).toBe(15);
      expect(s.getRefineCost(1)).toBe(15);
      expect(s.getRefineCost(0.7)).toBe(11);
      expect(s.getRefineCost(0.5)).toBe(8);
      expect(s.getRefineCost(0.01)).toBe(1);
    });

    it('🔒 锁定条不可精炼；余额不足不扣费', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'blue', rngLike: rng01 });
      s.save.forgeStones = 14; // 需要 15
      const snap = JSON.stringify(a.affixes[0]);
      const r = s.refineSlot(a.uid, 0, rng01);
      expect(r.reason).toBe('poor_stones');
      expect(r.cost).toBe(15);
      expect(s.save.forgeStones).toBe(14);
      expect(JSON.stringify(a.affixes[0])).toBe(snap);
      s.save.forgeStones = 100;
      a.affixes[0].locked = true;
      expect(s.refineSlot(a.uid, 0, rng01).reason).toBe('locked');
      expect(s.save.forgeStones).toBe(100);
    });

    it('未知 poolId → unknown_pool 不扣费；不存在的词条 → no_roll', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'blue', rngLike: rng01 });
      s.save.forgeStones = 100;
      a.affixes[0].poolId = 'ghost';
      expect(s.refineSlot(a.uid, 0, rng01).reason).toBe('unknown_pool');
      expect(s.save.forgeStones).toBe(100);
      expect(s.refineSlot(a.uid, 7, rng01).reason).toBe('no_roll');
      expect(s.refineSlot('nope', 0, rng01).reason).toBe('no_roll');
    });

    it('白装精炼无品质偏移：数值 = 0.4×rand×范围（bias 0）', () => {
      const s = new EquipmentForgeSystem(equipmentData, freshSave());
      const a = s.generate({ slot: 'coat', tier: 1, quality: 'green', rngLike: rng01 }); // 绿 1 条，bias=1/6
      // 用白装验证 bias=0：临时改品质
      a.quality = 'white';
      s.save.forgeStones = 100;
      const pool = ROLL_POOL[0];
      s.refineSlot(a.uid, 0, { next: () => 0.5 });
      const [lo, hi] = pool.range;
      expect(a.affixes[0].value).toBeCloseTo(lo + (hi - lo) * 0.4 * 0.5, 2);
    });
  });

  it('_rollAffix 三处同源：generate / 升品补 roll / 洗练 产出结构一致', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'coat', tier: 1, quality: 'white', rngLike: rng01 });
    expect(a.affixes.length).toBe(0);
    s.save.forgeStones = 1000;
    s.upgradeQuality(a.uid); // 白→绿，补 1 条
    const keys = Object.keys(a.affixes[0]).sort();
    expect(keys).toEqual(['locked', 'name', 'pct', 'poolId', 'stat', 'type', 'value']);
    const b = s.generate({ slot: 'coat', tier: 1, quality: 'green', rngLike: rng01 });
    expect(Object.keys(b.affixes[0]).sort()).toEqual(keys);
  });

  it('scrap returns gold + stones by quality/tier', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const e = s.generate({ slot: 'coat', tier: 2, quality: 'blue', rngLike: rng01 });
    expect(s.getScrapValue(e.uid)).toBe(150 + 40);
    const r = s.scrap(e.uid);
    expect(r.stones).toBe(15); // blue = (2+1)×5
    expect(s.save.inventory.length).toBe(0);
  });

  describe('v9.58 一键分解低阶装备（findScrapCandidates / previewScrapBulk / scrapBulk）', () => {
    const equipped = { weapon: null, coat: null };
    const mk = (tiers) => {
      equipped.weapon = null; equipped.coat = null;
      const s = new EquipmentForgeSystem(equipmentData, freshSave(), null, equipped);
      const out = [];
      for (const [slot, tier, quality] of tiers) out.push(s.generate({ slot, tier, quality, rngLike: rng01 }));
      return { s, out };
    };
    const tiersOf = (s) => s.save.inventory.map(i => `${i.slot}:${i.tier}:${i.quality}`).sort();

    it('筛选：品质 ≤ 上限 且 品阶 ≤ 上限；穿戴中与词条锁定件永远排除', () => {
      const { s, out } = mk([
        ['weapon', 1, 'white'], ['weapon', 2, 'white'], ['weapon', 3, 'white'],   // w1 w2 w3
        ['coat', 1, 'green'], ['coat', 1, 'blue'], ['coat', 1, 'purple'],          // c1 c2 c3
        ['pants', 1, 'white'],                                                     // p1（将穿戴）
        ['shoes', 1, 'green'],                                                     // s1（将锁词条；白装 0 条词条不能用来测锁）
      ]);
      equipped.weapon = out[6].uid;                                     // p1 穿戴中
      expect(out[7].affixes.length).toBeGreaterThan(0);
      out[7].affixes[0].locked = true;                                  // s1 锁词条
      const all = s.findScrapCandidates({ maxQuality: 'blue', maxTier: 3 });
      const uids = new Set(all.map(i => i.uid));
      expect(uids.has(out[0].uid)).toBe(true);  // 1 阶白
      expect(uids.has(out[1].uid)).toBe(true);  // 2 阶白
      expect(uids.has(out[2].uid)).toBe(true);  // 3 阶白
      expect(uids.has(out[3].uid)).toBe(true);  // 绿
      expect(uids.has(out[4].uid)).toBe(true);  // 蓝
      expect(uids.has(out[5].uid)).toBe(false); // 紫 > 蓝上限
      expect(uids.has(out[6].uid)).toBe(false); // 穿戴中
      expect(uids.has(out[7].uid)).toBe(false); // 词条锁定
      // 品阶上限收紧到 1：3 阶/2 阶白排除
      const low = s.findScrapCandidates({ maxQuality: 'blue', maxTier: 1 });
      expect(low.some(i => i.uid === out[1].uid)).toBe(false);
      expect(low.some(i => i.uid === out[2].uid)).toBe(false);
      // 品质上限只到白：绿/蓝排除
      const whiteOnly = s.findScrapCandidates({ maxQuality: 'white', maxTier: 3 });
      expect(whiteOnly.every(i => i.quality === 'white')).toBe(true);
      // 非法品质 → 不抛错（按最高品质算）
      expect(() => s.findScrapCandidates({ maxQuality: 'nope', maxTier: 3 })).not.toThrow();
    });

    it('preview 不改存档；scrapBulk 按同一口径移除并返回件数与总收益', () => {
      const { s, out } = mk([['weapon', 1, 'white'], ['weapon', 1, 'white'], ['coat', 2, 'green'], ['coat', 5, 'blue']]);
      equipped.weapon = out[0].uid; // 第一件穿戴
      const before = tiersOf(s);
      const filter = { maxQuality: 'green', maxTier: 2 };
      const pv = s.previewScrapBulk(filter);
      expect(pv.count).toBe(2); // 第二件白 + 绿（蓝 5 阶超品阶、第一件穿戴）
      expect(pv.gold).toBe(s.getScrapValue(out[1].uid) + s.getScrapValue(out[2].uid));
      expect(pv.stones).toBe(s.getScrapStones(out[1].uid) + s.getScrapStones(out[2].uid));
      expect(tiersOf(s)).toEqual(before); // 预览不动存档
      const r = s.scrapBulk(filter);
      expect(r.count).toBe(2);
      expect(r.gold).toBe(pv.gold);
      expect(r.stones).toBe(pv.stones);
      expect(tiersOf(s)).toEqual(['coat:5:blue', 'weapon:1:white'].sort()); // 只剩穿戴件和高阶蓝
      expect(s.save.inventory.some(i => i.uid === out[0].uid)).toBe(true); // 穿戴件保住
    });

    it('无候选 → scrapBulk 返回 0 且不动存档', () => {
      const { s } = mk([['weapon', 9, 'white']]);
      const before = s.save.inventory.length;
      const r = s.scrapBulk({ maxQuality: 'white', maxTier: 1 });
      expect(r).toEqual({ count: 0, gold: 0, stones: 0 });
      expect(s.save.inventory.length).toBe(before);
    });

    it('收益口径与单件 scrap 一致（批量 = Σ 单件）', () => {
      const a = mk([['weapon', 2, 'white'], ['coat', 3, 'blue']]);
      const b = mk([['weapon', 2, 'white'], ['coat', 3, 'blue']]);
      const bulk = a.s.scrapBulk({ maxQuality: 'blue', maxTier: 3 });
      const single = b.out.map(i => b.s.scrap(i.uid));
      expect(bulk.gold).toBe(single.reduce((x, r) => x + r.gold, 0));
      expect(bulk.stones).toBe(single.reduce((x, r) => x + r.stones, 0));
    });
  });

  it('combine: 3 same slot+quality → same slot one quality higher', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'white', rngLike: rng01 });
    const b = s.generate({ slot: 'weapon', tier: 2, quality: 'white', rngLike: rng01 });
    const c = s.generate({ slot: 'weapon', tier: 3, quality: 'white', rngLike: rng01 });
    const r = s.combine([a.uid, b.uid, c.uid]);
    expect(r.success).toBe(true);
    expect(r.item.tier).toBe(3); // 保留最高品阶
    expect(r.item.quality).toBe('green'); // 升一档
    expect(s.save.inventory.length).toBe(1);
  });

  it('combine rejects equipped materials（穿戴表经构造器第 4 参传入——生产代码唯一接线方式）', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave(), null, { weapon: null });
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'white', rngLike: rng01 });
    s._equippedMap.weapon = a.uid; // 同一引用：场景层改 equipped，引擎立刻看到
    const b = s.generate({ slot: 'weapon', tier: 1, quality: 'white', rngLike: rng01 });
    const c = s.generate({ slot: 'weapon', tier: 1, quality: 'white', rngLike: rng01 });
    expect(s.combine([a.uid, b.uid, c.uid]).reason).toBe('equipped');
  });

  it('equipped modifiers: base attack + affixes + quality skill bonus', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    const a = s.generate({ slot: 'coat', tier: 2, quality: 'blue', rngLike: rng01 });
    // 手动设定词条验证
    a.affixes = [
      { poolId: 'atk', name: '攻击力', stat: 'damage', type: 'add', value: 10, pct: false, locked: false },
      { poolId: 'alldmg', name: '所有伤害', stat: 'damage', type: 'mul_pct', value: 8, pct: true, locked: false },
    ];
    s.save.forgeLevels.coat = 5;
    const mods = s.getEquippedModifiers({ coat: a.uid });
    // 基础攻击：tier2×10 + blue(idx2)×5 = 30
    const baseAtk = mods.find(m => m.stat === 'baseAttack');
    expect(baseAtk.value).toBe(30);
    // 品质技能加成
    const qBonus = mods.find(m => m.id.startsWith('quality_bonus_'));
    expect(qBonus.value).toBeCloseTo(0.06, 4);
    // 附加词条（两条都进管线；alldmg 是 pct 折算）
    const affixAtk = mods.find(m => m.id.startsWith('affix_') && m.type === 'add');
    expect(affixAtk.value).toBe(10);
    const affixPct = mods.find(m => m.id.startsWith('affix_') && m.type === 'mul_pct');
    expect(affixPct.value).toBeCloseTo(0.08, 4);
  });

  it('legacy named equipment migrates to affix container', () => {
    const legacy = {
      inventory: [{
        uid: 1, refId: 'item_rusty_sword', tier: 2, quality: 'white', forgeLv: 4,
      }],
      nextUid: 2, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 },
    };
    const s = new EquipmentForgeSystem(equipmentData, legacy);
    const e = s.save.inventory[0];
    expect(e.slot).toBe('weapon');
    expect(e.refId).toBeUndefined();
    expect(e.affixes.length).toBeGreaterThan(0); // 旧 effects 转为 affixes
    expect(s.save.forgeLevels.weapon).toBe(4);   // 强化迁移到部位
  });

  it('gun research: independent multiplier', () => {
    const s = new EquipmentForgeSystem(equipmentData, freshSave());
    expect(s.getResearchMultiplier()).toBe(1);
    expect(s.upgradeResearch(5).reason).toBe('poor_notes');
    expect(s.upgradeResearch(10).level).toBe(1);
    expect(s.getResearchMultiplier()).toBeCloseTo(1.05, 5);
  });
});

describe('v9.53e 战力唯一口径：scoreEntry = powerContribution = getTotalPower 的装备部分', () => {
  // 传 balance：forgeAtkPerLevel 从 balance.attackPower 读（实战口径），与 GameState 一致
  const S = () => new EquipmentForgeSystem(equipmentData, freshSave(), balanceData);
  const mk = (s, tier, quality, affixes, slot = 'weapon') => {
    const e = s.generate({ slot, tier, quality, rngLike: rng01, setId: false });
    e.affixes = affixes.map(a => ({ ...a }));
    return e;
  };
  const A = (stat, value, pct = false) => ({ id: stat, name: stat, stat, type: pct ? 'mul_pct' : 'add', value, pct });

  it('用户场景（v9.53b）：16 阶白板 vs 5 阶紫装带词条 → 16 阶更高（底盘 +100 > 词条 37.5 − 品质技能加成差 3）', () => {
    const s = S();
    const hi = mk(s, 16, 'green', []);                                   // 底盘 165 + 品质加成 3
    const lo = mk(s, 5, 'purple', [A('critRate', 5, true), A('baseAttack', 12), A('damage', 8, true)]); // 底盘 65 + 词条 37.5 + 品质加成 9
    const d = s.scoreEntry(hi) - s.scoreEntry(lo);
    expect(d).toBeGreaterThan(50);
    // 各自 round 再相减：hi = 165+3 = 168；lo = 65+37.5+9 = 111.5 → 112 → 差 56（偏导一致，无魔数）
    expect(d).toBe(56);
  });

  it('品阶的实战价值 = 底盘（tier×10），不再有 tier×3 固定分；攻击词条与底盘等价', () => {
    const s = S();
    const t1 = mk(s, 1, 'blue', [A('baseAttack', 10)]);
    const t2 = mk(s, 2, 'blue', [A('baseAttack', 10)]);
    expect(s.scoreEntry(t2) - s.scoreEntry(t1)).toBe(10); // 纯底盘差
    const viaAffix = mk(s, 3, 'blue', [A('baseAttack', 10)]);
    const viaTier = mk(s, 4, 'blue', []);
    expect(s.scoreEntry(viaAffix)).toBe(s.scoreEntry(viaTier)); // +10 词条 = +1 阶，完全等价
  });

  it('品质的实战价值 = 技能伤害加成 ×100（彩 18 / 红 15 / 紫 9 / 蓝 6），不再有 ×12 固定分；底盘品质 +5/档 仍在', () => {
    const s = S();
    const q1 = mk(s, 3, 'green', []), q2 = mk(s, 3, 'blue', []);
    // 底盘品质 +5（1 档）+ 技能加成 (6−3)=3 → 8
    expect(s.scoreEntry(q2) - s.scoreEntry(q1)).toBe(8);
    const rainbow = mk(s, 3, 'rainbow', []);
    // 底盘品质 5 档 = 25 + 技能加成 (18−3)=15 → 40
    expect(s.scoreEntry(rainbow) - s.scoreEntry(q1)).toBe(40);
  });

  it('强化按实战 forgeAtkPerLevel(5) 算，不是旧的 ×4；防御词条不计战力', () => {
    const s = S();
    const plain = mk(s, 3, 'blue', []);
    expect(s.scoreEntry(plain, 10) - s.scoreEntry(plain, 0)).toBe(50);
    const wall = mk(s, 3, 'blue', [A('wallHp', 999)]);
    expect(s.scoreEntry(wall)).toBe(s.scoreEntry(plain));
  });

  it('亮亮场景：16 阶彩武 vs 10 阶彩武（词条各异）——总战力变化 必须 等于 单件分差（偏导一致）', () => {
    // 两件同品质，底盘差 60；16 阶词条差一点。换装后总战力变化应严格 = scoreEntry 差
    const forge = S();
    const hi = mk(forge, 16, 'rainbow', [A('critRate', 3, true), A('baseAttack', 6)]);
    const lo = mk(forge, 10, 'rainbow', [A('critRate', 4, true), A('baseAttack', 8), A('damage', 5, true)]);
    const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };
    const mkState = (uid) => {
      const eq = {};
      for (const slot of ['helmet', 'coat', 'bracers', 'pants', 'shoes']) eq[slot] = null;
      eq.weapon = uid;
      const st = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: eq });
      return st;
    };
    const withHi = mkState(hi.uid), withLo = mkState(lo.uid);
    const totalDiff = withHi.getTotalPower() - withLo.getTotalPower();
    const pieceDiff = forge.scoreEntry(hi) - forge.scoreEntry(lo);
    expect(totalDiff).toBe(pieceDiff);
    // 修复前：单件差 +52，总战力差 −20（两套公式）
  });

  it('总战力不重复计算品质技能加成：dmgMultPower 扣掉装备品质部分', () => {
    const forge = S();
    const eq = {};
    for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) eq[slot] = mk(forge, 3, 'rainbow', [], slot).uid;
    const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };
    const st = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: eq });
    const stats = st.getResolvedStats();
    // stats.damage − 1 应 = 六件彩装品质加成之和 1.08（无其他来源）
    expect(stats.damage - 1).toBeCloseTo(1.08, 6);
    // 总战力 = Σ 单件分（品质加成每件 18 已在单件里）+ dmgMultPower(扣掉 1.08 → 0)
    const sumPieces = Object.entries(eq).reduce((t, [slot, uid]) => t + forge.scoreEntry(forge.save.inventory.find(i => i.uid === uid), forge.getSlotLevel(slot)), 0);
    expect(st.getTotalPower()).toBe(sumPieces);
  });
});

describe('锻造石双写修复（absorbOrphanMaterials）', () => {
  it('顶层孤儿字段并入 equipment（取和），并清除顶层', () => {
    const g = { forgeStones: 52, gunNotes: 22, equipment: { forgeStones: 3, gunNotes: 1 } };
    const moved = EquipmentForgeSystem.absorbOrphanMaterials(g);
    expect(moved).toEqual({ stones: 52, notes: 22 });
    expect(g.equipment.forgeStones).toBe(55);
    expect(g.equipment.gunNotes).toBe(23);
    expect(g.forgeStones).toBeUndefined();
    expect(g.gunNotes).toBeUndefined();
  });

  it('equipment 缺失时自动创建', () => {
    const g = { forgeStones: 10 };
    EquipmentForgeSystem.absorbOrphanMaterials(g);
    expect(g.equipment.forgeStones).toBe(10);
  });

  it('无孤儿字段时不动（幂等，重复调用安全）', () => {
    const g = { equipment: { forgeStones: 7, gunNotes: 2 } };
    expect(EquipmentForgeSystem.absorbOrphanMaterials(g)).toEqual({ stones: 0, notes: 0 });
    expect(EquipmentForgeSystem.absorbOrphanMaterials(g)).toEqual({ stones: 0, notes: 0 });
    expect(g.equipment.forgeStones).toBe(7);
    expect('forgeStones' in g).toBe(false);
  });

  it('null 安全', () => {
    expect(EquipmentForgeSystem.absorbOrphanMaterials(null)).toEqual({ stones: 0, notes: 0 });
  });

  it('端到端回归：存档顶层 52 颗 → 合并后洗练不再提示不足', () => {
    // 复现玩家现场：顶层有 52（波次掉落写的），equipment 里 0 → 旧代码洗练报"锻造石不足 20"
    const g = { gold: 0, forgeStones: 52, equipment: { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0 } };
    EquipmentForgeSystem.absorbOrphanMaterials(g);
    const s = new EquipmentForgeSystem(equipmentData, g.equipment);
    const a = s.generate({ slot: 'weapon', tier: 1, quality: 'blue', rngLike: rng01 });
    expect(s.rerollSlot(a.uid, 0, rng01).success).toBe(true);
    expect(s.save.forgeStones).toBe(52 - EquipmentForgeSystem.REROLL_COST);
  });
});
