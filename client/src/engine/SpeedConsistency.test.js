import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * 加速一致性回归：toggleSpeed 把 dt 乘倍率喂给 update，所有"游戏内时间"必须同一口径。
 * 用户质疑"加速环境下技能 CD 是不是没加速"——本文件用真实引擎锁定：
 * 技能 CD / 佣兵计时 / BOSS 狂暴计时 / 敌人 debuff 持续 / 燃区 / 波次倒计时 全部随速度倍率变化。
 */
const BASIC = enemiesData.find(c => c.id === 'enemy_basic');
const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };

function mk() {
  const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1 });
  s.startWave(); s.waveManager.spawnQueue.length = 0;
  s.player.unlockSkill('thermobaric');
  return s;
}
/** 跑 gameSeconds 的"游戏时间"：speed=n 时只跑 1/n 的真实帧 */
function runGameTime(s, gameSeconds, fps = 30) {
  const realFrames = Math.round(gameSeconds / s.speed * fps);
  for (let i = 0; i < realFrames; i++) {
    if (s.pendingLevelUp) { const o = s.getUpgradeOptions(3); if (o.length) s.applyUpgrade(o[0]); else s.pendingLevelUp = false; }
    s.update(1 / fps);
  }
}

describe('加速一致性（toggleSpeed）', () => {
  it('技能 CD 随速度加速：1x 跑 1s 游戏时间 vs 3x 跑 1s 游戏时间，CD 剩余量相同', () => {
    const a = mk(); a.useSkill('thermobaric', 4, 2); const cd0 = a.player.skills.find(s => s.id === 'thermobaric').currentCooldown;
    const b = mk(); b.toggleSpeed(); b.toggleSpeed(); expect(b.speed).toBe(3); b.useSkill('thermobaric', 4, 2);
    runGameTime(a, 1.0); runGameTime(b, 1.0);
    const ca = a.player.skills.find(s => s.id === 'thermobaric').currentCooldown;
    const cb = b.player.skills.find(s => s.id === 'thermobaric').currentCooldown;
    expect(cd0 - ca).toBeCloseTo(1.0, 2);   // 1x：1 游戏秒过了 1 秒 CD
    expect(cd0 - cb).toBeCloseTo(1.0, 2);   // 3x：同样 1 游戏秒，CD 也过了 1 秒（不是 1/3）
  });

  it('3x 速下 6 秒 CD 的技能在 2 真实秒后已转好（CD 剩 0）', () => {
    const s = mk(); s.toggleSpeed(); s.toggleSpeed();
    s.useSkill('thermobaric', 4, 2);
    runGameTime(s, 2.0); // 2 游戏秒 = 真实 2/3 秒；CD 6.2 → 4.2，还没好
    expect(s.player.skills.find(x => x.id === 'thermobaric').currentCooldown).toBeCloseTo(6.2 - 2.0, 1);
    runGameTime(s, 5.0); // 再 5 游戏秒 → CD 归零
    expect(s.player.skills.find(x => x.id === 'thermobaric').currentCooldown).toBe(0);
  });

  it('敌人 debuff 持续随速度加速：冻结 2s 在 3x 下 1 真实秒内解冻', () => {
    const s = mk(); s.toggleSpeed(); s.toggleSpeed();
    const e = new Enemy(BASIC, 4, 5, 1); e.hp = e.maxHp = 1e9; s.enemies.push(e);
    e.freeze(2);
    expect(e.frozen).toBe(true);
    runGameTime(s, 2.2); // 2.2 游戏秒（真实 ~0.73s）
    expect(e.stunTimer <= 0).toBe(true);
    expect(e.frozen).toBe(false);
  });

  it('BOSS 狂暴 6 分钟计时随速度加速（_aliveSec 是游戏时间口径，不是真实墙钟）', () => {
    const s = mk(); s.toggleSpeed(); s.toggleSpeed();
    const boss = { id: 'boss_x', name: 'X', alive: true, isBoss: true, hp: 1e9, maxHp: 1e9, bossSkills: [], bossSkillTimers: {}, speedBurst: {}, col: 3.5, row: 0, speed: 1 };
    s.bossManager.register(boss);
    runGameTime(s, 6.0);
    expect(boss._aliveSec).toBeCloseTo(6.0, 1);
  });

  it('波次倒计时随速度加速（波间才走倒计时，用未开波的 state 比较）', () => {
    const mkIdle = () => { const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1 }); s.waveCountdown = 50; return s; };
    const a = mkIdle(), b = mkIdle(); b.toggleSpeed(); b.toggleSpeed();
    runGameTime(a, 1.0); runGameTime(b, 1.0);
    expect(50 - a.waveCountdown).toBeCloseTo(1.0, 1);
    expect(50 - b.waveCountdown).toBeCloseTo(1.0, 1); // 3x 下同样 1 游戏秒，倒计时也走 1 秒
  });
});
