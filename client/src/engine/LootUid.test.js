import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import { EquipmentForgeSystem } from './EquipmentForgeSystem.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import equipmentData from '../data/equipment.json';

/**
 * v9.46 掉落条目携带仓库实体 uid。
 * 此前 pendingLoot 只有模板信息（item.id/name/slot 来自 equipment.json），而 generate() 生成的
 * 属性容器装备从不设 refId → 结算页 `filter(i => i.refId === item.id)` 永远为空 → 穿戴/分解按钮静默无效。
 */
const RT = { levelId: 'S1-10', stage: 10, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };
const BASIC = enemiesData.find(c => c.id === 'enemy_basic');

describe('v9.46 掉落条目携带仓库 uid', () => {
  it('击杀掉落后 pendingLoot 条目的 uid 能在仓库里找到，且 slot/quality/tier 是入仓那件的（不是模板的）', () => {
    const f = new EquipmentForgeSystem(equipmentData, { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } }, balanceData);
    const s = new GameState(enemiesData, balanceData, equipmentData, RT, { rngSeed: 3, forgeSystem: f });
    s.startWave(); s.waveManager.spawnQueue.length = 0;
    // 强制掉落：把 equipmentManager 的掉率设为 100%
    s.equipmentManager.baseDropChance = 1;
    const before = f.save.inventory.length;
    const e = new Enemy(BASIC, 4, 5, 1); s.enemies.push(e);
    s._onKill(e);
    expect(s.pendingLoot.length).toBe(1);
    expect(f.save.inventory.length).toBe(before + 1);
    const item = s.pendingLoot[0];
    const entry = f.save.inventory.find(i => i.uid === item.uid);
    expect(entry).toBeTruthy();                      // uid 能定位到仓库实体
    expect(item.slot).toBe(entry.slot);              // 部位/品质/阶 = 入仓那件
    expect(item.quality).toBe(entry.quality);
    expect(item.tier).toBe(entry.tier);
    expect(item.name).toBeTruthy();                  // 模板信息仍保留（飘字用）
  });

  it('scoreEntry：ForgePanel 评分下沉为引擎方法（结算页批量比较与面板同源）', () => {
    const f = new EquipmentForgeSystem(equipmentData, { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } }, balanceData);
    const a = f.generate({ slot: 'weapon', tier: 2, quality: 'white', rngLike: { next: () => 0.5 } });
    a.affixes = [];
    const b = f.generate({ slot: 'weapon', tier: 2, quality: 'blue', rngLike: { next: () => 0.5 } });
    b.affixes = [];
    expect(f.scoreEntry(b)).toBeGreaterThan(f.scoreEntry(a));          // 品质高分高
    const c = f.generate({ slot: 'weapon', tier: 5, quality: 'white', rngLike: { next: () => 0.5 } });
    c.affixes = [];
    expect(f.scoreEntry(c)).toBeGreaterThan(f.scoreEntry(a));          // 品阶高分高
    // 防御词条不计分
    const d = f.generate({ slot: 'coat', tier: 1, quality: 'white', rngLike: { next: () => 0.5 } });
    d.affixes = [{ stat: 'wallHp', type: 'add', value: 999, pct: false }];
    const d0 = f.generate({ slot: 'coat', tier: 1, quality: 'white', rngLike: { next: () => 0.5 } });
    d0.affixes = [];
    expect(f.scoreEntry(d)).toBe(f.scoreEntry(d0));
  });

  it('批量分解只含白/蓝：绿及以上保留（用户决定——绿色先留着）', () => {
    for (const q of ['white', 'blue']) expect(EquipmentForgeSystem.isBulkScrapable(q), q).toBe(true);
    for (const q of ['green', 'purple', 'orange', 'red', 'rainbow']) expect(EquipmentForgeSystem.isBulkScrapable(q), q).toBe(false);
    expect(EquipmentForgeSystem.isBulkScrapable(undefined)).toBe(false);
  });
});
