import { describe, it, expect } from 'vitest';
import { BossManager, RAGE_CONFIG } from './BossManager.js';
import { GameState } from './GameState.js';
import { WaveManager } from './WaveManager.js';
import { SeededRNG } from './SeededRNG.js';
import bossesData from '../data/boss.json';
import levelsData from '../data/levels.json';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * BOSS 狂暴机制（v9.18 调整后）：
 *  - 触发：仅存活 ≥6 分钟（软时限）；血量阈值已禁用（null）——此前血 <20% 即狂暴，惩罚高输出
 *  - 效果：无敌 + 速度 ×2 持续 15s（原 ×4，在 12 行短战场必撞墙）
 */
describe('BOSS 狂暴机制', () => {
  const mkBoss = (hp = 1000) => ({
    id: 'boss_king', name: '胖尸王', alive: true, isBoss: true,
    hp, maxHp: hp, bossSkills: [], bossSkillTimers: {},
    speedBurst: { multiplier: 1, timer: 0, warnTimer: 0 },
  });
  /** 快进到狂暴触发（存活时间达到 timeTriggerSec），返回是否触发 */
  const advanceToRage = (mgr, boss) => {
    const frames = Math.ceil(RAGE_CONFIG.timeTriggerSec * 30) + 2;
    for (let i = 0; i < frames; i++) {
      const ev = mgr.update(1 / 30, {});
      if (ev.find(e => e.type === 'rage')) return true;
    }
    return false;
  };

  it('存活 6 分钟触发狂暴：无敌+速度倍率 ×2+15s 时长', () => {
    const mgr = new BossManager();
    const boss = mkBoss(1000);
    boss.hp = 900; // 血量 90%：与血量无关，仅由时间触发
    mgr.register(boss);
    expect(advanceToRage(mgr, boss)).toBe(true);
    expect(boss._rage).toBeTruthy();
    expect(boss.invulnerable).toBe(true);
    expect(boss._rageSpeedMult).toBe(2);
    expect(RAGE_CONFIG.duration).toBe(10);
    expect(RAGE_CONFIG.speedMult).toBe(2);
  });

  it('A 回归：血量降至任意低（甚至 1%）也不触发狂暴——不再惩罚高输出', () => {
    const mgr = new BossManager();
    const boss = mkBoss(1000);
    mgr.register(boss);
    boss.hp = 10; // 1%
    for (let i = 0; i < 30 * 60; i++) mgr.update(1 / 30, {}); // 1 分钟
    expect(boss._rage).toBeFalsy();
    expect(boss.invulnerable).toBeUndefined();
    expect(RAGE_CONFIG.hpTriggerPct == null || RAGE_CONFIG.hpTriggerPct === 0).toBe(true);
  });

  it('狂暴结束解除无敌并派发 rageEnd', () => {
    const mgr = new BossManager();
    const boss = mkBoss(1000);
    mgr.register(boss);
    advanceToRage(mgr, boss);
    expect(boss._rage).toBeTruthy();
    for (let i = 0; i < RAGE_CONFIG.duration * 30 + 2; i++) mgr.update(1 / 30, {});
    expect(boss._rage).toBeFalsy();
    expect(boss.invulnerable).toBe(false);
  });

  it('每场仅一次：狂暴结束后再等 6 分钟不再触发', () => {
    const mgr = new BossManager();
    const boss = mkBoss(1000);
    mgr.register(boss);
    advanceToRage(mgr, boss);
    for (let i = 0; i < RAGE_CONFIG.duration * 30 + 2; i++) mgr.update(1 / 30, {});
    expect(boss._rage).toBeFalsy();
    let rageAgain = false;
    for (let i = 0; i < RAGE_CONFIG.timeTriggerSec * 30; i++) {
      if (mgr.update(1 / 30, {}).find(e => e.type === 'rage')) { rageAgain = true; break; }
    }
    expect(rageAgain).toBe(false);
  });

  it('狂暴期间常规技能暂停', () => {
    const mgr = new BossManager();
    const boss = mkBoss(1000);
    boss.bossSkills = [{ type: 'summon', interval: 9, enemyId: 'enemy_basic', count: 1 }];
    mgr.register(boss);
    let sawSummonDuringRage = false;
    const rageFrames = Math.ceil(RAGE_CONFIG.timeTriggerSec * 30) + 2;
    const frames = rageFrames + Math.floor(RAGE_CONFIG.duration * 30) - 60; // 触发后 ~8s（< 10s 狂暴内）
    for (let i = 0; i < frames; i++) {
      const ev = mgr.update(1 / 30, {});
      if (boss._rage && ev.find(e => e.type === 'bossSummon')) sawSummonDuringRage = true;
    }
    expect(boss._rage).toBeTruthy();
    expect(sawSummonDuringRage).toBe(false);
  });

  it('B 回归：×2 速 10s 内所有 BOSS 都走不到城墙（12 行，从 row 0 起）', () => {
    expect(RAGE_CONFIG.speedMult).toBe(2);
    expect(RAGE_CONFIG.duration).toBe(10);
    for (const b of bossesData.bosses) {
      const dist = b.speed * RAGE_CONFIG.speedMult * RAGE_CONFIG.duration;
      expect(dist, `${b.id} 狂暴 ${RAGE_CONFIG.duration}s 走 ${dist.toFixed(1)} 行`).toBeLessThan(12);
    }
  });

  it('B 回归（边界）：×2 速仍保留威胁——从 row 6 起狂暴的 BOSS 多数能到墙', () => {
    const reaching = bossesData.bosses.filter(b => b.speed * RAGE_CONFIG.speedMult * RAGE_CONFIG.duration >= 6);
    expect(reaching.length).toBe(bossesData.bosses.length); // 全部：从半场起狂暴都能撞墙，不是"无害化"
  });

  it('反例锁定：若恢复 ×4 速或 15s，测试会揭示撞墙——防止有人改回原版数值而不自知', () => {
    const wouldHitWall = (mult, dur) => bossesData.bosses.filter(b => b.speed * mult * dur >= 12).length;
    expect(wouldHitWall(4, 15)).toBe(10); // 原配置：全部撞墙（这就是修复前的 bug 现象）
    expect(wouldHitWall(2, 15)).toBe(9);  // 仅改速度不够
    expect(wouldHitWall(2, 10)).toBe(0);  // 当前配置：全部安全
  });
});

describe('v9.25 BOSS 血量：难度乘数必须含 level.difficulty', () => {
  const levels = levelsData.levels;
  const tank = enemiesData.find(e => e.id === 'enemy_tank');

  it('_difficultyMult = level.difficulty × (1+(wave-1)×scale)', () => {
    const rt = { levelId: 'S4-50', enemyWaves: [['enemy_basic']], difficulty: 3.8, elite: false, wallHp: 20, totalWaves: 1, bossId: 'boss_chaos' };
    const s = new GameState(enemiesData, balanceData, [], rt, { bossConfig: bossesData.bosses, rngSeed: 1 });
    s.waveManager.currentWave = 1;
    expect(s._difficultyMult()).toBeCloseTo(3.8, 6);
    s.waveManager.currentWave = 11;
    expect(s._difficultyMult()).toBeCloseTo(3.8 * (1 + 10 * balanceData.difficultyScalePerWave), 6);
  });

  it('回归：BOSS 实际血量必须 > 同关一只精英胖尸（血×4）', () => {
    // 修复前：S4-50 BOSS 21280 < 精英胖尸 41587 —— "BOSS 死得比精英快"
    for (const lv of levels.filter(l => l.bossId)) {
      const rt = { levelId: lv.id, enemyWaves: lv.enemyWaves, difficulty: lv.difficulty, elite: false, wallHp: lv.wallHp, totalWaves: lv.enemyWaves.length, bossId: lv.bossId };
      const s = new GameState(enemiesData, balanceData, [], rt, { bossConfig: bossesData.bosses, rngSeed: 1 });
      s.waveManager.waveActive = true;
      s.waveManager.currentWave = lv.enemyWaves.length; // 终波
      s._spawnBoss();
      const boss = s.enemies.find(e => e.isBoss);
      const eliteTankHp = tank.hp * s._difficultyMult() * 4;
      expect(boss.maxHp, `${lv.id} BOSS ${boss.maxHp} vs 精英胖尸 ${Math.round(eliteTankHp)}`).toBeGreaterThan(eliteTankHp);
    }
  });

  it('BOSS 血量随关卡进度单调不降（同一 BOSS 出现在多关时）', () => {
    // chaos 出现在 100/150/200 关：血量应递增
    const chaosLevels = levels.filter(l => l.bossId === 'boss_chaos');
    const hps = chaosLevels.map(lv => {
      const rt = { levelId: lv.id, enemyWaves: lv.enemyWaves, difficulty: lv.difficulty, elite: false, wallHp: lv.wallHp, totalWaves: lv.enemyWaves.length, bossId: lv.bossId };
      const s = new GameState(enemiesData, balanceData, [], rt, { bossConfig: bossesData.bosses, rngSeed: 1 });
      s.waveManager.waveActive = true; s.waveManager.currentWave = lv.enemyWaves.length;
      s._spawnBoss();
      return s.enemies.find(e => e.isBoss).maxHp;
    });
    for (let i = 1; i < hps.length; i++) expect(hps[i]).toBeGreaterThanOrEqual(hps[i - 1]);
  });

  it('召唤物与同关普通怪血量一致（同乘数）', () => {
    const rt = { levelId: 'S2-50', enemyWaves: [['enemy_basic']], difficulty: 2.3, elite: false, wallHp: 20, totalWaves: 1 };
    const s = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
    s.waveManager.currentWave = 5;
    s._spawnMinion('enemy_tank');
    const minion = s.enemies[0];
    expect(minion.maxHp).toBe(Math.round(tank.hp * 2.3 * (1 + 4 * balanceData.difficultyScalePerWave)));
    // 与 WaveManager 同关普通怪一致
    const wm = new WaveManager(balanceData, enemiesData, { ...rt, totalWaves: 5, enemyWaves: [['enemy_tank'], ['enemy_tank'], ['enemy_tank'], ['enemy_tank'], ['enemy_tank']], density: 1 });
    wm.currentWave = 4; // startWave 会 ++ → 第 5 波
    wm.startWave(new SeededRNG(1));
    expect(wm.spawnQueue[0].difficultyMultiplier).toBeCloseTo(s._difficultyMult(), 10);
  });
});
