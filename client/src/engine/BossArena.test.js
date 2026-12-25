import { describe, it, expect } from 'vitest';
import { BossManager } from './BossManager.js';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import enemiesData from '../data/enemies.json';
import balance from '../data/balance.json';
import bossData from '../data/boss.json';

const bosses = bossData.bosses;

/** v9.11 BOSS 环境效果 + 远程攻击 */
describe('BOSS 环境效果与远程攻击', () => {
  const mkBoss = (arena, skills = []) => ({
    id: 'boss_test', name: '测试BOSS', alive: true, isBoss: true,
    hp: 100000, maxHp: 100000, arena, bossSkills: skills,
    bossSkillTimers: {}, speedBurst: { multiplier: 1, timer: 0, warnTimer: 0 },
    col: 3.5, row: 0,
  });

  it('getArena 返回存活 BOSS 的环境效果，死亡返回 null', () => {
    const mgr = new BossManager();
    const boss = mkBoss({ type: 'darkFog', projSpeedMult: 0.55 });
    mgr.register(boss);
    expect(mgr.getArena()?.type).toBe('darkFog');
    boss.alive = false;
    expect(mgr.getArena()).toBeNull();
  });

  it('darkFog 环境弹速乘区生效', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    const mgr = new BossManager();
    mgr.register(mkBoss({ type: 'darkFog', projSpeedMult: 0.55 }));
    state.bossManager = mgr;
    // update 一次让 getArena 刷新 this.arena
    state.update(1 / 30);
    expect(state._arenaProjSpeedMult()).toBe(0.55);
    mgr.clear();
    state.update(1 / 30);
    expect(state._arenaProjSpeedMult()).toBe(1);
  });

  it('rangedAttack 生成敌方弹，弹到墙扣墙血', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    state.startWave();
    const shots = [];
    const mgr = new BossManager();
    const boss = mkBoss(null, [{ type: 'rangedAttack', interval: 1, damage: 4, speed: 5 }]);
    boss.bossSkillTimers = { rangedAttack: 0.5 }; // 0.5s 后开火
    mgr.register(boss);
    // 快进 2 秒
    for (let i = 0; i < 60; i++) {
      for (const ev of mgr.update(1 / 30, { onRangedAttack: (col, dmg, spd) => shots.push({ col, damage: dmg, speed: spd }) })) {
        if (ev.type === 'bossShoot') state.events.push(ev);
      }
      // 手动推进敌方弹（GameState 主循环逻辑同构）
      for (const s of shots) if (s.alive !== false) s.row += s.speed / 30;
    }
    expect(shots.length).toBeGreaterThanOrEqual(1);
  });

  // v9.64 弹道起点对齐 BOSS 本体（此前写死屏顶 row 0.5，玩家反馈"不是从 boss 位置发出"）
  it('rangedAttack 弹从 BOSS 当前行发出（row 透传，不再写死屏顶）', () => {
    const mgr = new BossManager();
    const boss = mkBoss(null, [{ type: 'rangedAttack', interval: 1, damage: 4, speed: 5 }]);
    boss.row = 4.2; // BOSS 已走到中场
    boss.bossSkillTimers = { rangedAttack: 0 };
    const shots = [];
    mgr.register(boss);
    mgr.update(1 / 30, { onRangedAttack: (col, dmg, spd, row) => shots.push({ col, row }) });
    expect(shots.length).toBe(1);
    expect(shots[0].row).toBe(4.2);       // 起点 = BOSS 行
    expect(shots[0].col).toBe(boss.col);
  });

  it('BOSS 贴墙驻扎（reachedEnd）时不再发射远程弹（驻墙砸击已承担墙压，弹一出生就命中=视觉穿帮）', () => {
    const mgr = new BossManager();
    const boss = mkBoss(null, [{ type: 'rangedAttack', interval: 1, damage: 4, speed: 5 }]);
    boss.row = 12;           // 钳在墙线（Enemy.update 到墙行为）
    boss.reachedEnd = true;  // v9.62 驻墙状态
    boss.bossSkillTimers = { rangedAttack: 0 };
    const shots = [];
    mgr.register(boss);
    mgr.update(1 / 30, { onRangedAttack: (col, dmg, spd, row) => shots.push({ col, row }) });
    expect(shots.length).toBe(0);
  });

  it('rangedAttack 到墙扣墙血（GameState 主循环消费）', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    state.startWave();
    const wallBefore = state.lives;
    state._spawnEnemyShot(4, 6, 5);
    // 快进至弹到墙（row 0.5 → 11.7，speed 5 → ~2.3s = 68 帧）
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(state.lives).toBeLessThan(wallBefore);
  });

  // v9.64 弹道起点对齐 BOSS 本体（GameState 层）
  it('_spawnEnemyShot 接受起点 row（默认 0.5 兼容旧调用），弹从 BOSS 位置飞向墙', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    state.startWave();
    state._spawnEnemyShot(4, 6, 5, 3.5);   // 模拟 BOSS 在 row 3.5 开火
    expect(state._enemyShots.length).toBe(1);
    expect(state._enemyShots[0].row).toBe(3.5);
    // 弹飞到墙：起点 3.5 → wallRow 12，仍正常扣墙血（起点提前不破坏到墙结算）
    const wallBefore = state.lives;
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(state.lives).toBeLessThan(wallBefore);
  });

  it('solarFlare 环境每秒灼烧城墙', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    state.startWave();
    // 经真实路径：注册带 arena 的 BOSS（update 内 getArena 刷新 this.arena）
    const mgr = new BossManager();
    const boss = mkBoss({ type: 'solarFlare', flareDps: 2 });
    mgr.register(boss);
    state.bossManager = mgr; // 替换 state 默认 bossManager
    const before = state.lives;
    for (let i = 0; i < 150; i++) state.update(1 / 30); // 5 秒
    expect(state.lives).toBeLessThan(before);
  });

  // v9.53k：墙伤减伤统一口径——此前只有"敌人撞墙"吃 wallHp 减伤，环境灼烧/BOSS 远程弹直接扣 lives
  // v9.77：词条 100 点受 base×4 封顶（20×4=80）→ 80×0.1%/点 = 8% 减伤
  const wallMod = {
    getAllModifiers: () => [{ id: 't', source: 'test', stat: 'wallHp', type: 'add', value: 100 }],
    getWallHpBonus: () => 0,
    damageBonusPercent: () => 0,
  };

  it('wallHp 词条减伤对 solarFlare 灼烧同样生效（10 dps × 92% = 9.2/s）', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7, globalUpgrades: wallMod });
    state.startWave();
    const mgr = new BossManager();
    mgr.register(mkBoss({ type: 'solarFlare', flareDps: 10 }));
    state.bossManager = mgr;
    const before = state.lives;
    state.update(1 / 30);
    expect(state.wallHpBonusFlat).toBe(80); // 封顶（100 raw → 80）
    for (let i = 0; i < 30; i++) state.update(1 / 30); // 1 秒 → 一次灼烧 tick
    expect(before - state.lives).toBeCloseTo(9.2, 5);
  });

  it('wallHp 词条减伤对 BOSS 远程弹同样生效（10 → 9.2）', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7, globalUpgrades: wallMod });
    state.startWave();
    const before = state.lives;
    state.update(1 / 30);
    expect(state.wallHpBonusFlat).toBe(80);
    state._spawnEnemyShot(4, 10, 5);
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(before - state.lives).toBeCloseTo(9.2, 5);
  });

  it('墙伤减伤封顶 12%（wallCap.reduceMax），且最低 1（不会因减伤把 1 点墙伤抹成 0）', () => {
    const state = new GameState(enemiesData, balance, [], null, { rngSeed: 7 });
    expect(state._wallDamageAfterReduce(10)).toBe(10);
    state.wallHpBonusFlat = 100000; // 远超封顶 → 12%
    expect(state._wallDamageAfterReduce(10)).toBe(8.8);
    expect(state._wallDamageAfterReduce(1)).toBe(1);
  });

  it('BOSS 死亡后环境解除（getArena null）', () => {
    const mgr = new BossManager();
    const boss = mkBoss({ type: 'darkFog' });
    mgr.register(boss);
    expect(mgr.getArena()).toBeTruthy();
    boss.alive = false;
    mgr.update(1 / 30, {});
    expect(mgr.getArena()).toBeNull();
  });
});

/**
 * v9.40 环境效果覆盖度：此前 10 个 BOSS 只有 3 个配 arena（v9.11 三试点），其余 7 个战场无变化。
 * 现按主题分配到 9/10；唯一不配的是 gluttony（S1-15 首个 BOSS，新手梯度）。
 * 同时锁定难度梯度：S1 后期 BOSS 的 arena 参数比 S2+ 的温和。
 */
describe('v9.40 BOSS 环境效果配置覆盖（boss.json）', () => {
  it('9/10 BOSS 有 arena，且 type 都在引擎已实现的三种之内', () => {
    const withArena = bosses.filter(b => b.arena);
    expect(withArena.length).toBe(9);
    for (const b of withArena) {
      expect(['darkFog', 'solarFlare', 'empField'], b.id).toContain(b.arena.type);
      if (b.arena.type === 'darkFog') expect(b.arena.projSpeedMult, b.id).toBeGreaterThan(0);
      if (b.arena.type === 'solarFlare') expect(b.arena.flareDps, b.id).toBeGreaterThan(0);
      if (b.arena.type === 'empField') expect(b.arena.cdMult, b.id).toBeGreaterThan(0);
    }
  });

  it('首个 BOSS（S1-15 暴食者）无 arena——新手第一场 BOSS 战保持干净', () => {
    const gluttony = bosses.find(b => b.id === 'boss_gluttony');
    expect(gluttony.arena).toBeUndefined();
  });

  it('S1 后期 BOSS 的环境参数比 S2+ 温和（troll 0.7 > 0.55；breaker 0.2 < 0.3）', () => {
    const by = (id) => bosses.find(b => b.id === id).arena;
    expect(by('boss_troll').projSpeedMult).toBeGreaterThan(by('boss_watcher').projSpeedMult);
    expect(by('boss_breaker').cdMult).toBeLessThan(by('boss_storm').cdMult);
  });

  it('三种环境各有分布（darkFog 4 / empField 4 / solarFlare 1）', () => {
    const count = (t) => bosses.filter(b => b.arena?.type === t).length;
    expect(count('darkFog')).toBe(4);
    expect(count('empField')).toBe(4);
    expect(count('solarFlare')).toBe(1);
  });
});
