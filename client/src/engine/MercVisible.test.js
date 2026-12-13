import { describe, it, expect } from 'vitest';
import { GameState } from './src/engine/GameState.js';
import { Enemy } from './src/engine/Enemy.js';
import { MercenarySystem } from './src/engine/MercenarySystem.js';
import enemiesData from './src/data/enemies.json';
import balance from './src/data/balance.json';
import mercData from './src/data/mercenaries.json';

/** v8.11 回归：出战两佣兵都有可见攻击（aoe 型也生成弹道，旧实现直落点结算无弹道被玩家误读为"没攻击"） */
describe('双佣兵攻击可见性', () => {
  it('aoe 型+非 aoe 型佣兵都会产生弹道（玩家存档 deployed=[chrono, arrow]）', () => {
    const mercs = new MercenarySystem(mercData.mercenaries, {
      owned: {
        merc_chrono: { quality: '完美', level: 10, shards: 4 },
        merc_arrow: { quality: '完美', level: 1, shards: 12 },
      },
      deployed: ['merc_chrono', 'merc_arrow'],
    });
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7, mercenarySystem: mercs });
    state.startWave();
    state.waveManager.spawnQueue.length = 0;
    const e = new Enemy(enemiesData.find(c => c.id === 'enemy_basic'), 4, 5, 1);
    e.hp = 999999;
    state.enemies.push(e);

    const mercProjByColor = [];
    const orig = state._createProjectile.bind(state);
    state._createProjectile = (skillId, fromCol, fromRow, toCol, toRow, opts) => {
      if (skillId === 'merc') mercProjByColor.push(opts?.color);
      return orig(skillId, fromCol, fromRow, toCol, toRow, opts);
    };

    // 15 秒模拟：chrono(5s)+arrow(2s) 至少各打 2 次
    for (let i = 0; i < 900; i++) {
      state.update(1 / 60);
      e.row = 5; e.col = 4; e.hp = 999999;
    }
    console.log('merc 弹道总数 =', mercProjByColor.length, '颜色分布 =', JSON.stringify(mercProjByColor));
    expect(mercProjByColor.length).toBeGreaterThanOrEqual(4); // chrono≥2 + arrow≥2
    // 两佣兵颜色不同（紫 0xcc66ff vs 草绿 0x88ff44）
    expect(new Set(mercProjByColor).size).toBe(2);
  });

  /** v9.37 回归：佣兵弹体不得喧宾夺主——主角基准弹 size=2（v9.28 收敛），佣兵弹旧值 4/5 = 2~2.5 倍粗 */
  it('佣兵弹体尺寸 ≤ 主角基准弹的 1.6 倍（非 aoe 2.6 / aoe 3.2，主角 2）', () => {
    const mercs = new MercenarySystem(mercData.mercenaries, {
      owned: {
        merc_chrono: { quality: '完美', level: 10, shards: 4 },
        merc_arrow: { quality: '完美', level: 1, shards: 12 },
      },
      deployed: ['merc_chrono', 'merc_arrow'],
    });
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7, mercenarySystem: mercs });
    state.startWave();
    state.waveManager.spawnQueue.length = 0;
    const e = new Enemy(enemiesData.find(c => c.id === 'enemy_basic'), 4, 5, 1);
    e.hp = 999999;
    state.enemies.push(e);

    const sizes = new Set();
    const orig = state._createProjectile.bind(state);
    state._createProjectile = (skillId, fromCol, fromRow, toCol, toRow, opts) => {
      if (skillId === 'merc') sizes.add(opts?.size);
      return orig(skillId, fromCol, fromRow, toCol, toRow, opts);
    };
    for (let i = 0; i < 900; i++) {
      state.update(1 / 60);
      e.row = 5; e.col = 4; e.hp = 999999;
    }
    expect(sizes.size).toBeGreaterThan(0);
    for (const s of sizes) {
      expect(s).toBeGreaterThan(2);           // 仍比主角弹大一点（可辨识）
      expect(s).toBeLessThanOrEqual(2 * 1.6); // 但不超过 1.6 倍（旧值 5 = 2.5 倍）
    }
    // 主角基准弹仍为 2
    expect(firstPlayerShotSize(state)).toBe(2);
  });
});

function firstPlayerShotSize(state) {
  state.projectiles = [];
  for (let i = 0; i < 90; i++) {
    if (state.pendingLevelUp) state.pendingLevelUp = false;
    state.update(1 / 30);
    const p = state.projectiles.find(x => x.skillId === 'attack' && (x.splitGen || 0) === 0);
    if (p) return p.size;
  }
  return null;
}
