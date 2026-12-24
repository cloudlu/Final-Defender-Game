import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import { EquipmentForgeSystem, DROP_QUALITY_MAP } from './EquipmentForgeSystem.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import equipmentData from '../data/equipment.json';

/**
 * v9.74 掉落死权重修复：
 *  1. 掉落表只保留 white/green/blue/purple/orange 模板——红/彩是合成/升品独占档，
 *     直出会踩平合成链（萌萌 u6 档：61.5% 生成是白装，1054 件原料磨出 6 件彩装）
 *  2. qMap 只映射 4 档且 `|| 'white'` 兜底：抽中 red/rainbow 模板生成白装（死权重），
 *     现为 DROP_QUALITY_MAP 唯一映射，未知 rarity 兜底 green（white 零词条，green 至少 1 条）
 *  3. itemDrop 飘字此前用模板 rarity（会显示"彩·武器"但入仓是白装），改用真实品质
 */
const RT = { levelId: 'S1-10', stage: 10, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };
const BASIC = enemiesData.find(c => c.id === 'enemy_basic');

function mkState() {
  const f = new EquipmentForgeSystem(equipmentData, { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } }, balanceData);
  const s = new GameState(enemiesData, balanceData, equipmentData, RT, { rngSeed: 3, forgeSystem: f });
  s.equipmentManager.baseDropChance = 1; // 必掉
  return { f, s };
}

describe('v9.74 掉落死权重修复', () => {
  it('DROP_QUALITY_MAP 覆盖掉落表全部 rarity，未知 rarity 兜底 green（不再白装）', () => {
    const rarities = new Set(equipmentData.map(i => i.rarity));
    expect([...rarities].sort()).toEqual(['blue', 'green', 'orange', 'purple', 'white']);
    for (const r of rarities) expect(DROP_QUALITY_MAP[r]).toBe(r); // 恒等映射：表里每档真实直出
    // 兜底语义：未知 rarity → green（有词条），不是 white
    expect(DROP_QUALITY_MAP['red']).toBeUndefined();
    expect(DROP_QUALITY_MAP['rainbow']).toBeUndefined();
  });

  it('击杀掉落：入仓品质 ∈ DROP_QUALITY_MAP 且飘字事件带真实品质（不用模板 rarity）', () => {
    const { f, s } = mkState();
    s.startWave(); s.waveManager.spawnQueue.length = 0;
    const e = new Enemy(BASIC, 4, 5, 1); s.enemies.push(e);
    s._onKill(e);
    expect(s.pendingLoot.length).toBe(1);
    const item = s.pendingLoot[0];
    expect(item.quality).toBe(f.save.inventory.find(i => i.uid === item.uid)?.quality);
    // 飘字事件与 pendingLoot 同源：item.quality 是入仓品质，不再是模板 rarity
    const ev = s.consumeEvents().find(x => x.type === 'itemDrop');
    expect(ev.item.quality).toBe(item.quality);
    expect(ev.item.uid).toBe(item.uid);
  });

  it('掉落直出永远到不了红/彩档（合成/升品独占）', () => {
    const { f } = mkState();
    const s = mkState().s;
    s.startWave(); s.waveManager.spawnQueue.length = 0;
    for (let i = 0; i < 60; i++) {
      const e = new Enemy(BASIC, 4, 5, 1); s.enemies.push(e);
      s._onKill(e);
    }
    const qualities = new Set(f.save.inventory.map(i => i.quality));
    for (const q of qualities) expect(DROP_QUALITY_MAP[q], q).toBe(q);
    expect(qualities.has('red')).toBe(false);
    expect(qualities.has('rainbow')).toBe(false);
  });
});
