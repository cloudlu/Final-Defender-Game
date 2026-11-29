import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import enemiesData from '../data/enemies.json';
import balance from '../data/balance.json';
import bossData from '../data/boss.json';

const bossCfg = bossData.bosses || bossData;

/** 回归：BOSS 波死亡复活不得产生幽灵 BOSS / 越过 totalWaves 多开一波 */
describe('复活：BOSS 波幽灵态回归', () => {
  const rt = { levelId: 'T', name: 'T', brief: '', enemyWaves: [['enemy_basic'], ['BOSS', 'enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 2, density: 1, bossId: 'boss_king' };

  function fastForward(state, frames, stopFn = () => false) {
    for (let f = 0; f < frames; f++) {
      if (state.pendingLevelUp) { const o = state.getUpgradeOptions(3); if (o.length) state.applyUpgrade(o[0]); else state.pendingLevelUp = false; }
      state.update(1 / 30);
      if (stopFn()) return f;
    }
    return frames;
  }

  it('复活后 bossManager.activeBoss 必须清空，残留弹道/区域必须清空', () => {
    const state = new GameState(enemiesData, balance, [], rt, { bossConfig: bossCfg, rngSeed: 1 });
    state.debugDmgMult = 50;
    state.startWave();
    fastForward(state, 30 * 600, () => state.waveManager.currentWave === 2 && !!state.bossManager.activeBoss);
    expect(state.bossManager.activeBoss).toBeTruthy();
    // 注入残留态，模拟死亡瞬间的战场
    state._enemyShots.push({ col: 3, row: 5, speed: 5, damage: 6, alive: true });
    state._roarPendings.push({ delay: 0.5, silenceSeconds: 2 });
    state.projectiles.push({ id: 999, col: 1, row: 10, targetCol: 1, targetRow: 0, speed: 20, damage: 1, alive: true, trail: [], hitIds: new Set(), pierceLeft: 0, skillId: 'attack' });
    state.lives = 0; state.gameOver = true;

    expect(state.applyRevive()).toBe(true);
    expect(state.bossManager.activeBoss).toBeNull();
    expect(state._enemyShots.length).toBe(0);
    expect(state._roarPendings.length).toBe(0);
    expect(state.projectiles.length).toBe(0);
    expect(state.groundZones.zones.length).toBe(0);
    expect(state.arena).toBeNull();
  });

  it('终波死亡复活：currentWave 不得越过 totalWaves，且重打同一波（含 BOSS）', () => {
    const state = new GameState(enemiesData, balance, [], rt, { bossConfig: bossCfg, rngSeed: 1 });
    state.debugDmgMult = 50;
    state.startWave();
    fastForward(state, 30 * 600, () => state.waveManager.currentWave === 2 && !!state.bossManager.activeBoss);
    expect(state.waveManager.currentWave).toBe(2);
    state.lives = 0; state.gameOver = true;
    state.applyRevive();
    expect(state.waveManager.currentWave).toBe(1); // 回退，等待重打第 2 波

    // 倒计时结束后应重开第 2 波（而非第 3 波），且重新生成 BOSS
    fastForward(state, 30 * 5, () => state.waveManager.waveActive);
    expect(state.waveManager.currentWave).toBe(2);
    expect(state.waveManager.currentWave).toBeLessThanOrEqual(rt.totalWaves);
    fastForward(state, 30 * 2, () => !!state.bossManager.activeBoss);
    expect(state.bossManager.activeBoss).toBeTruthy();
    expect(state.enemies.filter(e => e.isBoss).length).toBe(1);
  });

  it('终波死亡复活后可正常通关（无幽灵召唤，不卡死）', () => {
    const state = new GameState(enemiesData, balance, [], rt, { bossConfig: bossCfg, rngSeed: 1 });
    state.debugDmgMult = 50;
    state.startWave();
    fastForward(state, 30 * 600, () => state.waveManager.currentWave === 2 && !!state.bossManager.activeBoss);
    state.lives = 0; state.gameOver = true;
    // 满血复活：隔离"BOSS 狂暴撞墙"因素（那是正常机制），只验证复活本身不卡死
    state.applyRevive({ wallHpRestorePct: 1, clearEnemies: true, invulnSeconds: 1.5 });
    expect(state.lives).toBe(state.wallHpMax);
    const f = fastForward(state, 30 * 300, () => state.levelCleared || state.gameOver);
    expect(state.gameOver).toBe(false);
    expect(state.levelCleared).toBe(true);
    expect(state.waveManager.currentWave).toBe(rt.totalWaves);
    expect(f).toBeLessThan(30 * 300);
  });

  it('第 1 波死亡复活：重打第 1 波', () => {
    const state = new GameState(enemiesData, balance, [], rt, { bossConfig: bossCfg, rngSeed: 1 });
    state.startWave();
    fastForward(state, 30 * 2);
    expect(state.waveManager.currentWave).toBe(1);
    state.lives = 0; state.gameOver = true;
    state.applyRevive();
    fastForward(state, 30 * 5, () => state.waveManager.waveActive);
    expect(state.waveManager.currentWave).toBe(1);
  });
});
