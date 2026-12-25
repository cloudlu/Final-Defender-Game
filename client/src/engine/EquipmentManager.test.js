import { describe, it, expect, beforeEach } from 'vitest';
import { EquipmentManager } from './EquipmentManager.js';
import { SeededRNG } from './SeededRNG.js';

const testItems = [
  { id: 'item_sword', name: '剑', rarity: 'white', description: '伤害+5', slot: 'weapon', effects: [{ stat: 'damage', type: 'add', value: 5 }], dropRate: 0.5 },
  { id: 'item_shield', name: '盾', rarity: 'white', description: '射程+1', slot: 'armor', effects: [{ stat: 'range', 'type': 'add', 'value': 1 }], dropRate: 0.3 },
  { id: 'item_ring', name: '戒指', rarity: 'blue', description: '伤害+8%', slot: 'accessory', effects: [{ stat: 'damage', type: 'mul_pct', value: 0.08 }], dropRate: 0.2 },
];

describe('EquipmentManager', () => {
  let mgr, rng;
  beforeEach(() => {
    mgr = new EquipmentManager(testItems);
    rng = new SeededRNG(42);
  });

  it('rollDrop returns item based on drop rate', () => {
    let dropped = 0;
    for (let i = 0; i < 100; i++) {
      const item = mgr.rollDrop(new SeededRNG(i));
      if (item) dropped++;
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('默认掉率读 balance.json.equipDrop（v9.74：0.08→0.02，尸潮出怪量下单关掉落收敛到 ~4 件）', () => {
    // 默认构造 = 配置值
    const def = new EquipmentManager(testItems);
    expect(def.baseDropChance).toBe(0.02);
    // 显式传参仍可覆盖（测试/特殊玩法用）
    expect(new EquipmentManager(testItems, 0.08).baseDropChance).toBe(0.08);
    // 击杀量级的收敛验证：2000 杀（≈ 8~10 关）期望 40 件 ± 波动
    let dropped = 0;
    for (let i = 0; i < 2000; i++) {
      if (def.rollDrop(new SeededRNG(i))) dropped++;
    }
    expect(dropped).toBeGreaterThan(15);
    expect(dropped).toBeLessThan(75);
  });

  it('rollDrop total drop chance never exceeds 50% per kill', () => {
    const lucky = new EquipmentManager(testItems, 0.99); // extreme luck bonus
    let dropped = 0;
    for (let i = 0; i < 1000; i++) {
      if (lucky.rollDrop(new SeededRNG(i + 1000))) dropped++;
    }
    expect(dropped).toBeLessThan(600); // well under 100%, cap ≈ 50%
  });

  it('equip adds item to inventory', () => {
    const result = mgr.equip(testItems[0]);
    expect(result.equipped).toBe(true);
    expect(mgr.getInventory().length).toBe(1);
  });

  it('equip replaces item in same slot', () => {
    mgr.equip(testItems[0]);
    const result = mgr.equip({ ...testItems[0], id: 'item_sword2' });
    expect(result.replaced).not.toBeNull();
    expect(result.replaced.id).toBe('item_sword');
    expect(mgr.getInventory().length).toBe(1);
  });

  it('unequip removes item', () => {
    mgr.equip(testItems[0]);
    const removed = mgr.unequip('weapon');
    expect(removed).not.toBeNull();
    expect(mgr.getInventory().length).toBe(0);
  });

  it('getAllModifiers returns correct modifiers', () => {
    mgr.equip(testItems[0]);
    mgr.equip(testItems[2]);
    const mods = mgr.getAllModifiers();
    expect(mods.length).toBe(2);
    expect(mods[0].source).toBe('equipment');
    expect(mods[1].source).toBe('equipment');
  });

  it('isSlotOccupied returns correct state', () => {
    expect(mgr.isSlotOccupied('weapon')).toBe(false);
    mgr.equip(testItems[0]);
    expect(mgr.isSlotOccupied('weapon')).toBe(true);
  });
});
