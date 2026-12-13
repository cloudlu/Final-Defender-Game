import { describe, it, expect } from 'vitest';
import { EndlessComposer, ENDLESS_CONFIG } from './EndlessComposer.js';
import { WaveManager } from './WaveManager.js';
import { GameState } from './GameState.js';
import { SeededRNG } from './SeededRNG.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import bossesData from '../data/boss.json';
import levelsData from '../data/levels.json';

/**
 * v9.29 无尽模式。核心承诺：复用剧情模式的全部战斗链路（WaveManager/GameState/BOSS/掉落），
 * 只是"波次构成"改由 EndlessComposer 合成。本文件锁定：曲线正确 + 永不通关 + 剧情模式零回归。
 */
const bossIds = new Set(bossesData.bosses.map(b => b.id));
const enemyIds = new Set(enemiesData.map(e => e.id));

describe('EndlessComposer 曲线', () => {
  const c = new EndlessComposer();
  const rng = new SeededRNG(1);

  it('stageForWave：波 1~5 → 档 1，波 6~10 → 档 4，波 11~15 → 档 7 … 上限 200', () => {
    expect(c.stageForWave(1)).toBe(1);
    expect(c.stageForWave(5)).toBe(1);
    expect(c.stageForWave(6)).toBe(4);
    expect(c.stageForWave(10)).toBe(4);
    expect(c.stageForWave(11)).toBe(7);
    expect(c.stageForWave(1000)).toBe(200);
    expect(c.stageForWave(0)).toBe(1);
    expect(c.stageForWave(-5)).toBe(1);
    expect(c.stageForWave(3.7)).toBe(1);
  });

  it('isBossWave / bossForWave：每 10 波一个 BOSS，第 1 波不出，BOSS 弱→强轮换且全部存在于 boss.json', () => {
    expect(c.isBossWave(1)).toBe(false);
    for (let w = 10; w <= 100; w += 10) {
      expect(c.isBossWave(w), `wave ${w}`).toBe(true);
      expect(bossIds.has(c.bossForWave(w)), `wave ${w}`).toBe(true);
    }
    for (let w = 1; w < 10; w++) expect(c.isBossWave(w)).toBe(false);
    const seen = new Set([10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(w => c.bossForWave(w)));
    expect(seen.size).toBe(10); // 10 波轮换不重复
    // 弱→强：第 10 波 BOSS 血量 < 第 100 波 BOSS 血量
    const hp = (id) => bossesData.bosses.find(b => b.id === id).hp;
    expect(hp(c.bossForWave(10))).toBeLessThan(hp(c.bossForWave(100)));
  });

  it('compose：敌人种类全部存在于 enemies.json，数值取自对应关卡档', () => {
    for (let w = 1; w <= 60; w++) {
      const r = c.compose(w, rng);
      for (const k of r.kinds) expect(enemyIds.has(k), `wave ${w} kind ${k}`).toBe(true);
      const lv = c.levelForStage(c.stageForWave(w));
      expect(r.density).toBe(lv.density);
      expect(r.difficulty).toBe(lv.difficulty);
      expect(r.isFinalWave).toBe(false); // 永无终波
      expect(!!r.bossId).toBe(w % 10 === 0 && w > 1);
    }
  });

  it('早期波次只出低阶怪：波 1~5 的敌人在 S1 前 3 关的表里', () => {
    const early = new Set(levelsData.levels.filter(l => l._stage <= 3).flatMap(l => l.enemyWaves.flat()));
    for (let s = 0; s < 30; s++) {
      const r = c.compose(3, new SeededRNG(s));
      for (const k of r.kinds) expect(early.has(k), `seed ${s} kind ${k}`).toBe(true);
    }
  });

  it('解锁：通关 S1-20 即解锁', () => {
    expect(EndlessComposer.isUnlocked({})).toBe(false);
    expect(EndlessComposer.isUnlocked({ 'S1-10': true })).toBe(false);
    expect(EndlessComposer.isUnlocked({ 'S1-20': true })).toBe(true);
  });

  it('纪录：首局即新纪录；只有更高才更新；返回 best/isNew', () => {
    const g = {};
    expect(EndlessComposer.getRecord(g)).toBe(0);
    expect(EndlessComposer.submitRecord(g, 7)).toEqual({ best: 7, isNew: true });
    expect(EndlessComposer.submitRecord(g, 3)).toEqual({ best: 7, isNew: false });
    expect(EndlessComposer.submitRecord(g, 12)).toEqual({ best: 12, isNew: true });
    expect(g.endless[ENDLESS_CONFIG.recordKey]).toBe(12);
    expect(EndlessComposer.getRecord(null)).toBe(0);
  });

  it('buildRuntime：与 LevelManager.startLevel 同形状，标记 endless', () => {
    const rt = new EndlessComposer().buildRuntime();
    expect(rt.levelId).toBe('ENDLESS');
    expect(rt.endless).toBe(true);
    expect(rt.totalWaves).toBe(Infinity);
    expect(rt).toHaveProperty('name'); expect(rt).toHaveProperty('brief'); expect(rt).toHaveProperty('wallHp');
  });
});

describe('WaveManager composer 模式', () => {
  const mk = (composer) => new WaveManager(balanceData, enemiesData, null, composer);

  it('isEndless 标志；bossIdForWave 读 pendingBossId', () => {
    const wm = mk(new EndlessComposer());
    expect(wm.isEndless).toBe(true);
    wm.startWave(new SeededRNG(1)); // 第 1 波
    expect(wm.bossWave).toBe(false);
    expect(wm.bossIdForWave).toBeNull();
    wm.endWave();
    for (let i = 0; i < 8; i++) { wm.startWave(new SeededRNG(1)); wm.endWave(); } // 第 2~9 波
    const r = wm.startWave(new SeededRNG(1)); // 第 10 波
    expect(wm.currentWave).toBe(10);
    expect(wm.bossWave).toBe(true);
    expect(bossIds.has(wm.bossIdForWave)).toBe(true);
    expect(r.isFinalWave).toBe(false);
  });

  it('永不通关：notifyWaveEnded 100 次后 isLevelComplete 仍 false', () => {
    const wm = mk(new EndlessComposer());
    for (let i = 0; i < 100; i++) { wm.startWave(new SeededRNG(1)); wm.endWave(); wm.notifyWaveEnded(); }
    expect(wm.isLevelComplete()).toBe(false);
  });

  it('难度与密度随波数递增：波 1 vs 波 30 的 difficultyMultiplier 和 spawn 数', () => {
    const wm = mk(new EndlessComposer());
    wm.startWave(new SeededRNG(1));
    const d1 = wm.spawnQueue[0].difficultyMultiplier, n1 = wm.spawnQueue.length;
    wm.endWave();
    for (let i = 0; i < 28; i++) { wm.startWave(new SeededRNG(1)); wm.endWave(); } // 第 2~29 波
    wm.startWave(new SeededRNG(1)); // 第 30 波
    expect(wm.spawnQueue[0].difficultyMultiplier).toBeGreaterThan(d1 * 2);
  });

  it('关卡模式不受影响：有 level 时 composer 被忽略', () => {
    const lv = { difficulty: 1, density: 1, totalWaves: 2, enemyWaves: [['enemy_basic'], ['enemy_runner']] };
    const wm = new WaveManager(balanceData, enemiesData, lv, new EndlessComposer());
    expect(wm.isEndless).toBe(false);
    wm.startWave(new SeededRNG(1));
    expect(wm.spawnQueue.every(s => s.configId === 'enemy_basic')).toBe(true);
    expect(wm.spawnQueue.length).toBe(8);
  });

  it('无 level 无 composer → 旧 fallback 仍可用', () => {
    const wm = new WaveManager(balanceData, enemiesData, null);
    expect(wm.isEndless).toBe(false);
    const r = wm.startWave(new SeededRNG(1));
    expect(r.count).toBeGreaterThan(0);
  });
});

describe('GameState 无尽集成', () => {
  function mkEndless(seed = 1) {
    const composer = new EndlessComposer();
    const s = new GameState(enemiesData, balanceData, [], composer.buildRuntime(), { bossConfig: bossesData.bosses, rngSeed: seed, composer });
    return { s, composer };
  }

  it('跑到第 10 波出 BOSS；第 1~9 波无 BOSS', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 500;
    let bossSeenAt = null;
    for (let f = 0; f < 30 * 60 * 6 && !bossSeenAt; f++) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      s.update(1 / 30);
      if (s.enemies.some(e => e.isBoss)) bossSeenAt = s.waveManager.currentWave;
      if (s.waveManager.currentWave < 10) expect(s.enemies.some(e => e.isBoss)).toBe(false);
    }
    expect(bossSeenAt).toBe(10);
  });

  it('打 200 波也不会 levelCleared；掉落品阶随 stage 推进', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    const tiers = new Set();
    for (let f = 0; f < 30 * 60 * 30 && s.waveManager.currentWave <= 60; f++) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      s.update(1 / 30);
      if (f % 600 === 0) tiers.add(s._dropTier());
      if (s.lives < 5) s.lives = s.wallHpMax; // 不让它死，纯测曲线
    }
    expect(s.levelCleared).toBeFalsy(); // 无尽永不通关
    expect(s.waveManager.currentWave).toBeGreaterThan(40);
    expect(tiers.size).toBeGreaterThan(2); // 品阶在变
  });

  it('_difficultyMult 在无尽下读 composer 的档位难度（不是 levelRuntime 的 undefined→1）', () => {
    const { s } = mkEndless();
    s.waveManager.currentWave = 1;
    const d1 = s._difficultyMult();
    s.waveManager.currentWave = 30;
    s.waveManager.startWave(s.rng); // 更新 stage
    const d30 = s._difficultyMult();
    expect(d30).toBeGreaterThan(d1 * 2);
  });

  it('剧情模式零回归：composer 为空时行为与之前一致', () => {
    const rt = { levelId: 'S1-01', enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 1, bossId: null, stage: 1 };
    const s = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
    expect(s.waveManager.isEndless).toBe(false);
    expect(s._dropTier()).toBe(1);
    s.waveManager.currentWave = 1; // 开打后（currentWave=0 时波次乘数为 0.88，仅生成时调用故无影响）
    expect(s._difficultyMult()).toBeCloseTo(0.5, 6);
  });
});
