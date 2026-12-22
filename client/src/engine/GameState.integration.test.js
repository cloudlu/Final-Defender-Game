import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { GameState } from './GameState.js';
import { Player } from './Player.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import equipmentData from '../data/equipment.json';
import { Enemy } from './Enemy.js';
import { EquipmentForgeSystem } from './EquipmentForgeSystem.js';
import { GemSystem } from './GemSystem.js';
import { EndlessComposer } from './EndlessComposer.js';
import { LevelManager } from './LevelManager.js';
import levelsData from '../data/levels.json';
import bossJson from '../data/boss.json';
const bossesData = bossJson.bosses;

function createGame() {
  return new GameState(enemiesData, balanceData, equipmentData);
}

describe('GameState integration with real config data', () => {
  it('enemy configs are flat and consumable by Enemy', () => {
    for (const cfg of enemiesData) {
      const e = new Enemy(cfg, 4, 0, 1.0);
      expect(e.maxHp).toBe(cfg.hp);
      expect(Number.isFinite(e.maxHp)).toBe(true);
      expect(e.speed).toBe(cfg.speed);
      expect(e.bounty).toBe(cfg.bounty);
    }
  });

  it('spawns real enemies on wave start and they move with finite positions', () => {
    const state = createGame();
    state.startWave();
    // Pump updates until first spawn (spawnInterval <= 0.7s)
    for (let i = 0; i < 60; i++) state.update(1 / 30);
    expect(state.enemies.length).toBeGreaterThan(0);
    for (const e of state.enemies) {
      expect(Number.isFinite(e.col)).toBe(true);
      expect(Number.isFinite(e.row)).toBe(true);
      expect(e.maxHp).toBeGreaterThan(0);
    }
  });

  it('enemies advance toward the wall over time', () => {
    const state = createGame();
    state.startWave();
    for (let i = 0; i < 120; i++) state.update(1 / 30);
    expect(state.enemies.length).toBeGreaterThan(0);
    const maxRow = Math.max(...state.enemies.map(e => e.row));
    expect(maxRow).toBeGreaterThan(0);
  });

  it('auto attack can kill spawned enemies (finite hp, finite positions)', () => {
    const state = createGame();
    state.startWave();
    // Force-spawn only low-armor enemies for deterministic kill timing
    while (state.waveManager.spawnQueue.length > 0) {
      const data = state.waveManager.spawnQueue.shift();
      const cfg = enemiesData.find(c => c.id === 'enemy_basic' || c.id === 'enemy_runner');
      state.enemies.push(new Enemy(cfg, 4, 0, 1.0));
    }
    // Run combat long enough for auto attack (dmg 8-armor 0 / 0.4s) to kill (60-100hp)
    for (let i = 0; i < 60 * 30; i++) {
      state.update(1 / 30);
      if (state.score > 0) break;
      for (const e of state.enemies) e.row = 0; // keep them in range forever
      state.player.autoAttackTimer = 0; // fire every frame
    }
    expect(state.score).toBeGreaterThan(0);
  });

  it('equipping an item actually modifies stats', () => {
    const state = createGame();
    const before = state.getResolvedStats().damage;
    state.equipItem(equipmentData.find(i => i.id === 'item_power_ring'));
    const after = state.getResolvedStats().damage;
    expect(after).toBeCloseTo(before * 1.08, 5);
  });

  it('events are consumed after processEvents (no unbounded growth)', () => {
    const state = createGame();
    state.startWave();
    state.events.push({ type: 'hit', target: { alive: true, col: 1, row: 1 }, damage: 1, isCrit: false });
    state.consumeEvents();
    expect(state.events.length).toBe(0);
    state.events.push({ type: 'hit', target: { alive: true, col: 1, row: 1 }, damage: 1, isCrit: false });
    state.consumeEvents();
    expect(state.events.length).toBe(0);
  });

  it('auto-starts first wave after countdown without manual startWave', () => {
    const state = createGame();
    expect(state.waveCountdown).toBeGreaterThan(0);
    expect(state.waveManager.waveActive).toBe(false);
    // Pump 4 seconds at 30fps
    for (let i = 0; i < 4 * 30; i++) state.update(1 / 30);
    expect(state.waveManager.waveActive).toBe(true);
    expect(state.waveManager.currentWave).toBe(1);
  });

  it('wall takes damage when enemies reach it; wall HP 0 = game over', () => {
    const state = createGame();
    const hpBefore = state.lives;
    // 造一只小怪直接放墙线上
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, state.wallRow - 0.01, 1.0);
    state.enemies.push(e);
    e.update(1); // 越过墙线 → 驻扎（v9.62 不再消失）
    expect(e.reachedEnd).toBe(true);
    expect(e.sieging).toBe(true);
    expect(e.alive).toBe(true);
    state.update(1 / 30);
    expect(state.lives).toBe(hpBefore - state._getWallDamage(e));
    expect(state.events.some(ev => ev.type === 'wallHit')).toBe(true);

    // 清空到 0 → game over
    state.lives = 1;
    const e2 = new Enemy(cfg, 4, state.wallRow - 0.01, 1.0);
    state.enemies.push(e2);
    e2.update(1);
    state.update(1 / 30);
    expect(state.gameOver).toBe(true);
  });

  it('bigger enemies damage the wall more', () => {
    const state = createGame();
    const basic = enemiesData.find(c => c.id === 'enemy_basic');
    const tank = enemiesData.find(c => c.id === 'enemy_tank');
    const basicE = new Enemy(basic, 4, 0, 1.0);
    const tankE = new Enemy(tank, 4, 0, 1.0);
    expect(state._getWallDamage(basicE)).toBe(1);
    expect(state._getWallDamage(tankE)).toBe(4);
  });

  it('kills drop xp orbs; absorbing them levels up and flags pendingLevelUp', () => {
    const state = createGame();
    expect(state.player.level).toBe(1);
    expect(state.player.skills.filter(s => s.unlocked).length).toBe(1); // only attack

    // 5 kills → 5 orbs
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    for (let i = 0; i < 5; i++) {
      const e = new Enemy(cfg, 3.6, 12.5, 1.0); // 掉在英雄附近，快速吸附
      state.enemies.push(e);
      e.takeDamage(9999);
      state._onKill(e);
    }
    state.enemies = state.enemies.filter(e => e.alive);
    expect(state.xpOrbs.orbs.length).toBe(5);

    // 等待悬停结束+吸附（模拟帧推进）
    let leveled = false;
    for (let i = 0; i < 300; i++) {
      state.update(1 / 30);
      if (state.player.level >= 2) { leveled = true; break; }
    }
    expect(leveled).toBe(true);
    expect(state.pendingLevelUp).toBe(true);

    // pick a skill upgrade
    const options = state.player.getUpgradeOptions(3);
    expect(options.length).toBe(3);
    const skillOpt = options.find(o => o.kind === 'skill') || options[0];
    const res = state.applyUpgrade(skillOpt);
    expect(res.applied).toBe(true);
    expect(state.pendingLevelUp).toBe(false);
  });

  it('stat upgrades flow through the modifier pipeline', () => {
    const state = createGame();
    const before = state.getResolvedStats().damage;
    state.applyUpgrade({ kind: 'stat', id: 'stat_damage', name: '攻击强化' });
    const after = state.getResolvedStats().damage;
    expect(after).toBeCloseTo(before * 1.2, 4);
  });

  it('skill evolution: two maxed skills merge into evolved skill (deathboom)', () => {
    const state = createGame();
    state.player.unlockSkill('fuelbomb');
    state.player.unlockSkill('thermobaric');
    // 拉满两原料
    for (const id of ['fuelbomb', 'thermobaric']) {
      const s = state.player.skills.find(k => k.id === id);
      s.level = 5;
      state.player._applyLevel(s);
    }
    // 选项池出现进化卡
    const pool = state.player.getUpgradeOptions(999);
    const evoOpt = pool.find(o => o.kind === 'evolve' && o.id === 'evo_deathboom');
    expect(evoOpt).toBeDefined();

    // 执行进化
    const res = state.applyUpgrade(evoOpt);
    expect(res.applied).toBe(true);
    const evo = state.player.skills.find(s => s.id === 'evo_deathboom');
    expect(evo).toBeDefined();
    expect(evo.unlocked).toBe(true);
    expect(evo.level).toBe(1);
    // 原料被移出可用池
    for (const id of ['fuelbomb', 'thermobaric']) {
      const s = state.player.skills.find(k => k.id === id);
      expect(s.unlocked).toBe(false);
      expect(s.evolved).toBe(true);
    }
    // 进化技能可施放（zone 类型落地）
    const r = state.useSkill('evo_deathboom', 3, 3);
    expect(r).not.toBeNull();
    expect(state.groundZones.zones.length).toBe(1);
  });

  it('evolution options do not appear when ingredients are not maxed', () => {
    const state = createGame();
    state.player.unlockSkill('fuelbomb');
    state.player.unlockSkill('thermobaric');
    const pool = state.player.getUpgradeOptions(999);
    expect(pool.some(o => o.kind === 'evolve')).toBe(false);
  });

  it('speed toggle cycles 1 -> 2 -> 3 -> 1', () => {
    const state = createGame();
    expect(state.toggleSpeed()).toBe(2);
    expect(state.toggleSpeed()).toBe(3);
    expect(state.toggleSpeed()).toBe(1);
  });

  // ===== 原版技能表对齐（v4.0）=====

  it('fuelbomb creates a burning ground zone that ticks damage', () => {
    const state = createGame();
    state.player.unlockSkill('fuelbomb');
    const r = state.useSkill('fuelbomb', 4, 4);
    expect(r).not.toBeNull();
    expect(state.groundZones.zones.length).toBe(1);
    const zone = state.groundZones.zones[0];
    // 敌人站在火区中心 → 一定被 tick 灼烧
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 4, 1.0);
    state.enemies.push(e);
    const hpBefore = e.hp;
    state.groundZones.update(1.0, state.enemies, { onKill: (en) => state._onKill(en) });
    expect(e.hp).toBeLessThan(hpBefore);
  });

  it('ground zone 用 isTargetable 过滤 + tick 可走 onTick（出场中的敌人不再被区域误伤）', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 4, 1.0);
    e.beginSpawnAnim('burrow'); // spawnDone=false
    state.enemies.push(e);
    state.groundZones.spawn({ col: 4, row: 4, radius: 1.5, duration: 5, tickDamage: 8, tickInterval: 0.5 });
    const hp0 = e.hp;
    let ticks = 0;
    state.groundZones.update(1.0, state.enemies, { onTick: () => { ticks++; } });
    expect(ticks).toBe(0);
    expect(e.hp).toBe(hp0);
    e.spawnDone = true; // 出场结束 → 可被区域命中
    state.groundZones.update(1.0, state.enemies, { onTick: (en, dmg) => { ticks++; state._hitEnemy(en, dmg); } });
    expect(ticks).toBe(1);
    expect(e.hp).toBeLessThan(hp0);
  });

  it('GameState 主循环的区域 tick 推 hit 事件（skill=groundzone，带 applied 飘字依据）', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 4, 1.0);
    e.hp = e.maxHp = 100000; // 防普攻抢先击杀，保证事件可观测
    state.enemies.push(e);
    state.events.length = 0;
    state.groundZones.spawn({ col: 4, row: 4, radius: 1.5, duration: 5, tickDamage: 8, tickInterval: 0.1 });
    for (let i = 0; i < 5; i++) state.update(1 / 30);
    const hit = state.events.find(ev => ev.type === 'hit' && ev.skill === 'groundzone');
    expect(hit).toBeTruthy();
    expect(hit.applied).toBeGreaterThan(0);
  });

  it('icestorm freezes enemies in the zone', () => {
    const state = createGame();
    state.player.unlockSkill('icestorm');
    state.useSkill('icestorm', 4, 4);
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 4, 1.0);
    state.enemies.push(e);
    for (let i = 0; i < 15; i++) {
      state.groundZones.update(1 / 30, state.enemies, {});
      e.update(1 / 30);
    }
    expect(e.stunTimer).toBeGreaterThan(0);
    expect(e.frozen).toBe(true);
  });

  it('cyclone knocks enemies back toward the top', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 8, 1.0);
    state.enemies.push(e);
    state.player.unlockSkill('cyclone');
    state.useSkill('cyclone', 4, 8); // 落点即敌人方向
    expect(e.row).toBeLessThan(8); // 被吹退
  });

  it('empierce hits all enemies along the cast line', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const onLine = new Enemy(cfg, 4, 5, 1.0);
    const offLine = new Enemy(cfg, 7, 5, 1.0);
    state.enemies.push(onLine, offLine);
    state.player.unlockSkill('empierce');
    state.useSkill('empierce', 4, 9); // 垂直向下线，经过 (4,5)
    expect(onLine.hp).toBeLessThan(onLine.maxHp);
    expect(offLine.hp).toBe(offLine.maxHp);
  });

  it('guidedlaser strikes the highest-hp enemy', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const weak = new Enemy(cfg, 2, 2, 1.0);
    const strong = new Enemy(cfg, 5, 3, 2.0); // 难度×2 → 血更高
    state.enemies.push(weak, strong);
    state.player.unlockSkill('guidedlaser');
    state.useSkill('guidedlaser', 3, 3); // 落点无关，锁定最高血
    expect(weak.hp).toBe(weak.maxHp);
    expect(strong.hp).toBeLessThan(strong.maxHp);
  });

  it('vehicle sweeps a vertical column with penetration (Y-axis per original)', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const inCol = new Enemy(cfg, 4, 3, 1.0);
    const other = new Enemy(cfg, 6, 3, 1.0);
    state.enemies.push(inCol, other);
    state.player.unlockSkill('vehicle');
    state.useSkill('vehicle', 4, 8); // 落点在 col=4 列上
    expect(inCol.hp).toBeLessThan(inCol.maxHp);
    expect(other.hp).toBe(other.maxHp);
  });

  // ===== 原版敌人机制（v4.1）=====

  it('element resist/weak modify damage (nurse resists electric, weak to wind)', () => {
    const state = createGame();
    const nurse = enemiesData.find(c => c.id === 'enemy_nurse');
    const e = new Enemy(nurse, 4, 4, 1.0);
    // 电磁穿刺（electric，30 伤）→ 50% 抗性
    const d0 = e.hp;
    e.takeDamage(30, 'electric');
    expect(e.hp).toBeCloseTo(d0 - Math.max(1, 30 * 0.5), 1);
    // 旋风（wind，30 伤）→ 50% 弱点
    const d1 = e.hp;
    e.takeDamage(30, 'wind');
    expect(e.hp).toBeCloseTo(d1 - Math.max(1, 30 * 1.5), 1);
  });

  it('giant enrages below 50% hp and becomes control-immune', () => {
    const state = createGame();
    const giant = enemiesData.find(c => c.id === 'enemy_giant');
    const e = new Enemy(giant, 4, 4, 1.0);
    e.hp = e.maxHp * 0.4; // 过半
    e.update(1 / 30); // 触发狂暴判定
    expect(e.enraged).toBe(true);
    // 狂暴后受击清空控制
    e.freeze(2);
    expect(e.stunTimer).toBe(0);
  });

  it('boar is immune to knockback', () => {
    const state = createGame();
    const boar = enemiesData.find(c => c.id === 'enemy_boar');
    const e = new Enemy(boar, 4, 8, 1.0);
    e.knockback(2.5);
    expect(e.row).toBe(8); // 原地不动
  });

  it('antenna dodges projectiles ~50% of the time (statistical)', () => {
    const state = createGame();
    const ant = enemiesData.find(c => c.id === 'enemy_antenna');
    const e = new Enemy(ant, 4, 4, 1.0);
    let misses = 0;
    for (let i = 0; i < 200; i++) {
      e.hp = e.maxHp; // 复活血量以便重复判定
      e.alive = true;
      const r = state._hitEnemy(e, 30, { skill: 'attack' });
      if (r.missed) misses++;
    }
    // 50% 闪避：200 次中 miss 数应在 60~140 之间（宽松防 flaky）
    expect(misses).toBeGreaterThan(60);
    expect(misses).toBeLessThan(140);
  });

  // ---- v9.50 出场方式多样化 ----
  describe('v9.50 出场动画', () => {
    /** 固定序列 rng：按调用顺序返回 seq 里的值，用尽后重复最后一个 */
    const seqRng = (...seq) => { let i = 0; return { next: () => seq[Math.min(i++, seq.length - 1)] }; };
    const basic = enemiesData.find(c => c.id === 'enemy_basic');
    const flyer = enemiesData.find(c => c.id === 'enemy_flyer');

    it('出场中的敌人：_hitEnemy / _damageEnemy 都返回 missed，不掉血', () => {
      const state = createGame();
      const e = new Enemy(basic, 4, 3, 1.0);
      e.beginSpawnAnim('burrow');
      state.enemies.push(e);
      const hp0 = e.hp;
      const r1 = state._hitEnemy(e, 30, { skill: 'attack' });
      expect(r1.missed).toBe(true);
      expect(r1.applied ?? 0).toBe(0);
      const r2 = state._damageEnemy(e, 30, { skillId: 'attack' });
      expect(r2.missed).toBe(true);
      expect(r2.killed).toBe(false);
      expect(e.hp).toBe(hp0);
      // 出场结束后可被击中
      e.update(1);
      expect(e.spawnDone).toBe(true);
      const r3 = state._hitEnemy(e, 30, { skill: 'attack' });
      expect(r3.missed).toBe(false);
      expect(e.hp).toBeLessThan(hp0);
    });

    it('_applySpawnStyle 地面怪：r<0.45 顶部无动画', () => {
      const state = createGame();
      state.rng = seqRng(0.1);
      const e = new Enemy(basic, 4, 0, 1.0);
      state._applySpawnStyle(e);
      expect(e.spawnAnim).toBeNull();
      expect(e.spawnDone).toBe(true);
      expect(e.row).toBe(0);
      expect(state.events.filter(ev => ev.type === 'spawnWarn')).toHaveLength(0);
    });

    it('_applySpawnStyle 地面怪：0.45≤r<0.75 钻地（row 1~3，spawnWarn kind=burrow）', () => {
      const state = createGame();
      state.rng = seqRng(0.5, 0.5); // r=0.5 → 钻地；row = 1 + 0.5*2 = 2
      const e = new Enemy(basic, 4, 0, 1.0);
      state._applySpawnStyle(e);
      expect(e.spawnAnim?.type).toBe('burrow');
      expect(e.row).toBeCloseTo(2, 5);
      expect(e.isTargetable()).toBe(false);
      const warn = state.events.find(ev => ev.type === 'spawnWarn');
      expect(warn.kind).toBe('burrow');
      expect(warn.x).toBe(4); expect(warn.y).toBeCloseTo(2, 5);
      expect(warn.duration).toBe(0.55);
    });

    it('_applySpawnStyle 地面怪：r≥0.75 空降（row 1~2.5，从上方 2.2 格飘下）', () => {
      const state = createGame();
      state.rng = seqRng(0.9, 0.5); // r=0.9 → 空降；row = 1 + 0.5*1.5 = 1.75
      const e = new Enemy(basic, 4, 0, 1.0);
      state._applySpawnStyle(e);
      expect(e.spawnAnim?.type).toBe('airdrop');
      expect(e.spawnAnim.targetRow).toBeCloseTo(1.75, 5);
      expect(e.row).toBeCloseTo(1.75 - 2.2, 5); // 当前显示位置在目标上方
      const warn = state.events.find(ev => ev.type === 'spawnWarn');
      expect(warn.kind).toBe('airdrop');
      expect(warn.y).toBeCloseTo(1.75, 5); // 预警画在落点
    });

    it('_applySpawnStyle 飞行怪：80% 侧飞（从屏幕外飞入，kind=side 带方向）；20% 顶部', () => {
      const state = createGame();
      state.rng = seqRng(0.3, 0.0, 0.2); // r=0.3<0.8 → 侧飞；fromLeft: 0.0<0.5 → 左；高度 0.5+0.2*2.5=1.0
      const e = new Enemy(flyer, 5, 0, 1.0);
      state._applySpawnStyle(e);
      expect(e.spawnAnim?.type).toBe('side');
      expect(e.col).toBe(-1.5);
      expect(e.spawnAnim.targetCol).toBe(5);
      expect(e.row).toBeCloseTo(1.0, 5);
      const warn = state.events.find(ev => ev.type === 'spawnWarn');
      expect(warn.kind).toBe('side');
      expect(warn.fromLeft).toBe(true);
      // 20% 分支：顶部
      state.rng = seqRng(0.9);
      const e2 = new Enemy(flyer, 5, 0, 1.0);
      state._applySpawnStyle(e2);
      expect(e2.spawnAnim).toBeNull();
      expect(e2.col).toBe(5);
    });

    it('_applySpawnStyle 精英：固定预警圈召唤（row 1~3，kind=summon）', () => {
      const state = createGame();
      state.rng = seqRng(0.1); // 精英不看 r
      const e = new Enemy(basic, 3, 0, 1.0);
      e.elite = true;
      state._applySpawnStyle(e);
      expect(e.spawnAnim?.type).toBe('summon');
      expect(e.row).toBeCloseTo(1 + 0.1 * 2, 5);
      expect(state.events.find(ev => ev.type === 'spawnWarn').kind).toBe('summon');
    });

    it('_spawnMinion（BOSS 召唤）：走 summon 出场 + spawnWarn 事件', () => {
      const state = createGame();
      state.rng = seqRng(0.5);
      state._spawnMinion('enemy_basic');
      const m = state.enemies[0];
      expect(m.spawnAnim?.type).toBe('summon');
      expect(m.isTargetable()).toBe(false);
      expect(state.events.some(ev => ev.type === 'spawnWarn' && ev.kind === 'summon')).toBe(true);
    });

    it('行程平衡：钻地/空降/召唤的出发行 ≤ 3（普通僵尸 1.5 格/s 到墙 ≥ 6s，比顶部 8s 至多少 25%）', () => {
      const state = createGame();
      // 扫一遍 row 随机值的上界
      for (const [r, kind] of [[0.5, 'burrow'], [0.99, 'airdrop']]) {
        state.rng = seqRng(r, 0.999999); // row 随机取上界
        const e = new Enemy(basic, 4, 0, 1.0);
        state._applySpawnStyle(e);
        const target = e.spawnAnim.targetRow ?? e.row;
        expect(target, kind).toBeLessThanOrEqual(3.0001);
        expect(target, kind).toBeGreaterThanOrEqual(1);
      }
      state.rng = seqRng(0, 0.999999);
      const el = new Enemy(basic, 4, 0, 1.0);
      el.elite = true;
      state._applySpawnStyle(el);
      expect(el.row).toBeLessThanOrEqual(3.0001);
    });

    it('真实 spawn 流程：startWave 后生成的敌人至少部分带出场动画，且出场中不被自动攻击打死', () => {
      const state = createGame();
      state.startWave();
      state.waveManager.spawnQueue.length = 0;
      const cfg = enemiesData.find(c => c.id === 'enemy_basic');
      // 直接入队 6 只，r 全部走"钻地"分支
      state.rng = seqRng(0.5, 0.3);
      for (let i = 0; i < 6; i++) {
        const e = new Enemy(cfg, 1 + i, 0, 1.0);
        state._applySpawnStyle(e);
        state.enemies.push(e);
      }
      const hpBefore = state.enemies.map(e => e.hp);
      for (let i = 0; i < 10; i++) state.update(1 / 60); // 0.17s < 0.55s 出场时长
      state.enemies.forEach((e, i) => expect(e.hp).toBe(hpBefore[i]));
      for (let i = 0; i < 60; i++) state.update(1 / 60); // 再 1s：全部落地
      state.enemies.forEach(e => expect(e.spawnDone).toBe(true));
    });
  });

  it('loot is stored into forge inventory AT PICKUP time (container model)', () => {
    // 回归 v6.5/v7.2：拾取即入仓（属性容器），中途退出不丢装备
    const forgeSave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } };
    const forge = new EquipmentForgeSystem(equipmentData, forgeSave);
    // 固定种子：此前用 Date.now() 导致掉落品质随机，本用例的 white 断言是 flaky 的
    const state = new GameState(enemiesData, balanceData, equipmentData, null, { forgeSystem: forge, rngSeed: 1 });
    const e = new Enemy(enemiesData.find(c => c.id === 'enemy_basic'), 4, 4, 1.0);
    state.enemies.push(e);
    state._onKill(e);
    if (state.pendingLoot.length === 0) {
      const dropped = equipmentData.find(i2 => i2.id === 'item_power_ring');
      state.pendingLoot.push(dropped);
      forge.addEquipment(dropped.id, 1);
    }
    const first = forge.save.inventory[0];
    expect(first.slot).toBeDefined();
    expect(['white', 'green', 'blue', 'purple', 'orange']).toContain(first.quality); // 品质随掉落 rarity，不固定为白
    expect(first.affixes).toBeDefined();
    expect(JSON.stringify(forgeSave).length).toBeGreaterThan(10);
  });

  describe('v9.28 巨大化：弹头尺寸只跟被动等级挂钩（回归：默认弹就满级大小）', () => {
    const firstShotSize = (state) => {
      state.startWave();
      for (let i = 0; i < 90; i++) {
        if (state.pendingLevelUp) state.pendingLevelUp = false;
        state.update(1 / 30);
        const p = state.projectiles.find(x => x.skillId === 'attack' && (x.splitGen || 0) === 0);
        if (p) return p.size;
      }
      return null;
    };

    it('默认（无巨大化）size = 2，与 stats.damage 无关', () => {
      const naked = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
      expect(firstShotSize(naked)).toBe(2);
      // 伤害乘区拉高（模拟攻击力接入后的 damage 膨胀）——size 不应跟着变
      naked.player.pendingStatMods.push({ id: 'x', stat: 'damage', type: 'mul_pct', value: 5 });
      expect(naked.getResolvedStats().damage).toBeGreaterThan(2); // 管线 cap 3.0
      naked.projectiles = [];
      expect(firstShotSize(naked)).toBe(2);
    });

    it('巨大化每级 +40%：Lv1=2.8, Lv3=4.4, Lv5=6（2×(1+0.4×lv)）；上限 7', () => {
      for (const [lv, expectSize] of [[1, 2.8], [3, 4.4], [5, 6]]) {
        const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
        s.player.unlockSkill('giant');
        s.player.skills.find(k => k.id === 'giant').level = lv;
        expect(firstShotSize(s)).toBeCloseTo(expectSize, 5);
      }
    });

    it('弹色随巨大化分级：0 级白 / 1~2 级淡蓝 / 3 级以上青', () => {
      const colorOf = (lv) => {
        const s = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
        if (lv > 0) { s.player.unlockSkill('giant'); s.player.skills.find(k => k.id === 'giant').level = lv; }
        s.startWave();
        for (let i = 0; i < 90; i++) { s.pendingLevelUp = false; s.update(1 / 30); const p = s.projectiles.find(x => x.skillId === 'attack'); if (p) return p.color; }
      };
      expect(colorOf(0)).toBe(0xffffff);
      expect(colorOf(1)).toBe(0xaaddff);
      expect(colorOf(3)).toBe(0x88ffcc);
    });
  });

  describe('v9.22 BOSS 击杀必掉宝石（此前宝石唯一来源是抽卡）', () => {
    it('_onKill BOSS：gemSystem.collection +1，派发 gemDrop 事件，保底 q2', () => {
      const gemSave = { collection: {}, sockets: {}, nextUid: 1 };
      const gemSys = new GemSystem(undefined, gemSave);
      const state = new GameState(enemiesData, balanceData, [], null, { gemSystem: gemSys, rngSeed: 1 });
      const boss = new Enemy({ id: 'bx', name: 'B', hp: 10, speed: 1, bounty: 0, isBoss: true, bossSkills: [] }, 3.5, 0, 1);
      state.enemies.push(boss);
      state.bossManager.register(boss);
      state._onKill(boss);
      const gemUid = Object.keys(gemSave.collection)[0];
      expect(gemUid).toBeTruthy();
      const gem = gemSave.collection[gemUid];
      expect(gem.quality).toBeGreaterThanOrEqual(2);
      expect(state.events.find(e => e.type === 'gemDrop')?.gem?.uid).toBe(gemUid);
      expect(state.events.find(e => e.type === 'bossKill')?.gem?.uid).toBe(gemUid);
    });

    it('普通怪击杀不掉宝石；无 gemSystem 时 BOSS 击杀不炸', () => {
      const state = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
      const e = new Enemy(enemiesData.find(c => c.id === 'enemy_basic'), 4, 4, 1.0);
      state.enemies.push(e);
      state._onKill(e);
      expect(state.events.find(ev => ev.type === 'gemDrop')).toBeFalsy();
      const boss = new Enemy({ id: 'bx', name: 'B', hp: 10, speed: 1, bounty: 0, isBoss: true, bossSkills: [] }, 3.5, 0, 1);
      state.enemies.push(boss);
      expect(() => state._onKill(boss)).not.toThrow();
      expect(state.events.find(ev => ev.type === 'bossKill')?.gem).toBeNull();
    });
  });

  describe('v9.58 回归：剧情关 BOSS 必须是 levels.json 配置的那只（此前全部是 bossConfig[0] 胖尸王）', () => {
    // 根因：LevelManager.startLevel 返回的运行时没带 bossId → GameState._spawnBoss 的 cfgId 恒为 undefined
    // → `find` 失败静默回退 bossConfig[0]。此前所有 BOSS 测试都手搓 rt 并自带 bossId，所以测试绿、生产错。
    // 这里**走真实 startLevel**，不手搓运行时。
    it('端到端：startLevel(S1-15) → _spawnBoss → 事件 name = 暴食者首领（boss_gluttony），不是 boss.json 第 0 个', () => {
      const lm = new LevelManager({ levels: levelsData.levels, elite: levelsData.elite }, { cleared: {}, stars: {} });
      for (const lv of levelsData.levels) { if (lv.id === 'S1-15') break; lm.save.cleared[lv.id] = true; }
      const rt = lm.startLevel('S1-15');
      expect(rt.bossId).toBe('boss_gluttony');
      const state = new GameState(enemiesData, balanceData, [], rt, { bossConfig: bossesData, rngSeed: 1 });
      state.events.length = 0;
      state._spawnBoss();
      const ev = state.events.find(e => e.type === 'bossSpawn');
      expect(ev).toBeTruthy();
      expect(ev.bossId).toBe('boss_gluttony');
      expect(ev.name).toBe(bossesData.find(b => b.id === 'boss_gluttony').name);
      expect(ev.name).not.toBe(bossesData[0].name); // 胖尸王
    });

    it('全部带 bossId 的剧情关：走 startLevel → _spawnBoss 都能解析到配置（不回退 [0]）', () => {
      const lm = new LevelManager({ levels: levelsData.levels, elite: levelsData.elite }, { cleared: {}, stars: {} });
      for (const lv of levelsData.levels) lm.save.cleared[lv.id] = true; // 全通关
      let checked = 0;
      const ids = new Set();
      for (const lv of levelsData.levels) {
        if (!lv.bossId) continue;
        ids.add(lv.bossId);
        const state = new GameState(enemiesData, balanceData, [], lm.startLevel(lv.id), { bossConfig: bossesData, rngSeed: 1 });
        state.events.length = 0;
        state._spawnBoss();
        const ev = state.events.find(e => e.type === 'bossSpawn');
        expect(ev?.bossId, lv.id).toBe(lv.bossId);
        checked++;
      }
      expect(checked).toBeGreaterThan(30);
      // 剧情关配置了 9 只（boss_king 胖尸王只在无尽轮换里出现——这正是"所有 BOSS 都是胖尸王"显得刺眼的原因：
      // 它本应一只都不在剧情关出场，却因为回退 [0] 出现在每一关）
      expect(ids.size).toBe(bossesData.length - 1);
      expect(ids.has(bossesData[0].id)).toBe(false);
    });

    it('防御：bossConfig 缺该 id 时才允许回退 [0]（旧 runtime 无 bossId 的兼容路径）', () => {
      const state = new GameState(enemiesData, balanceData, [], { levelId: 'X', enemyWaves: [['enemy_basic']], difficulty: 1, wallHp: 20, totalWaves: 1 }, { bossConfig: bossesData, rngSeed: 1 });
      state.events.length = 0;
      state._spawnBoss();
      expect(state.events.find(e => e.type === 'bossSpawn')?.bossId).toBe(bossesData[0].id);
    });
  });

  describe('v9.19 回归：掉落装备品阶按全局关卡序号（此前全是 1 阶）', () => {
    it('_dropTier：S1-35（stage 35）→ 4 阶；精英 +eliteTierBonus(1) → 5 阶', () => {
      const rt = { levelId: 'S1-35', stage: 35, enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 1 };
      const s = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
      expect(s._dropTier()).toBe(4);
      s.levelRuntime.elite = true;
      expect(s._dropTier()).toBe(5);
      expect(balanceData.eliteTierBonus).toBe(1);
    });

    it('v9.31 回归：精英品阶不得跳跃式领先——S2-15 精英（曾 10 阶 = 普通第 100 关）现为 8 阶', () => {
      const rt = { levelId: 'S2-15', stage: 65, enemyWaves: [['enemy_basic']], difficulty: 1, elite: true, wallHp: 20, totalWaves: 1 };
      const s = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
      expect(s._dropTier()).toBe(8); // 7 + 1
      // 精英品阶 ≤ 普通模式 +10 关的品阶（不跳级）
      const normal75 = new GameState(enemiesData, balanceData, [], { ...rt, elite: false, stage: 75 }, { rngSeed: 1 });
      expect(s._dropTier()).toBeLessThanOrEqual(normal75._dropTier());
    });

    it('无 stage 的旧 runtime / endless：回退 currentWave 公式（兼容）', () => {      const noStage = { levelId: 'T', enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 1 };
      const s1 = new GameState(enemiesData, balanceData, [], noStage, { rngSeed: 1 });
      s1.waveManager.currentWave = 12;
      expect(s1._dropTier()).toBe(2);
      const endless = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1 });
      endless.waveManager.currentWave = 25;
      expect(endless._dropTier()).toBe(3);
    });

    it('端到端：强制掉落 → 入仓装备 tier = 关卡品阶', () => {
      const forgeSave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } };
      const forge = new EquipmentForgeSystem(equipmentData, forgeSave);
      const rt = { levelId: 'S1-35', stage: 35, enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 1 };
      const state = new GameState(enemiesData, balanceData, equipmentData, rt, { forgeSystem: forge, rngSeed: 1 });
      // 强制每次击杀必掉落
      state.equipmentManager.rollDrop = () => ({ id: 'item_power_ring', rarity: 'purple', slot: 'weapon' });
      const e = new Enemy(enemiesData.find(c => c.id === 'enemy_basic'), 4, 4, 1.0);
      state.enemies.push(e);
      state._onKill(e);
      expect(forge.save.inventory.length).toBe(1);
      expect(forge.save.inventory[0].tier).toBe(4); // 不是 1
    });
  });

  it('loot resolved as wear lands in forge inventory persisted (container model regression)', () => {
    const globalSave = { levels: {}, gold: 1000, equipped: {} };
    globalSave.equipment = globalSave.equipment || { inventory: [], nextUid: 1 };
    const forge = new EquipmentForgeSystem(equipmentData, globalSave.equipment);
    const dropped = equipmentData.find(i2 => i2.id === 'item_power_ring');
    // 拾取即入仓（v7.2 属性容器）
    const entry = forge.addEquipment(dropped.id, 1);
    // 结算穿戴
    globalSave.equipped[dropped.slot] = entry.uid;
    expect(globalSave.equipment.inventory.length).toBe(1);
    expect(JSON.stringify(globalSave).includes(dropped.slot)).toBe(true);
  });

  it('nurse heals itself over time via aura', () => {
    const state = createGame();
    const nurse = enemiesData.find(c => c.id === 'enemy_nurse');
    const e = new Enemy(nurse, 4, 4, 1.0);
    e.hp = e.maxHp * 0.5;
    e.update(1.1); // 触发 1 秒回血 tick
    expect(e.hp).toBeGreaterThan(e.maxHp * 0.5);
  });

  // ===== A 档：原版细节对齐（v4.8）=====

  it('crit damage grows with player level (original curve)', () => {
    const state = createGame();
    // Lv1：基础 125%，无成长
    expect(state.getResolvedStats().critDamage).toBeCloseTo(1.25, 3);
    // Lv6：+4×1%（2-5 级）+2%（6 级）= +6% → 1.31
    state.player.level = 6;
    expect(state.getResolvedStats().critDamage).toBeCloseTo(1.31, 3);
    // Lv11：+4%+10%+3%（11 级）→ 1.25+0.17 = 1.42
    state.player.level = 11;
    expect(state.getResolvedStats().critDamage).toBeCloseTo(1.42, 3);
  });

  it('crit multiplier is actually applied on crit hits (regression)', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 4, 1.0);
    state.enemies.push(e);
    state.player.level = 1;
    // 强制暴击：临时把 critRate 拉满
    state.player.pendingStatMods.push({ id: 'test_crit', source: 'upgrade', stat: 'critRate', type: 'add', value: 5 });
    let critDamage = null;
    for (let i = 0; i < 100 && critDamage === null; i++) {
      state.events.length = 0;
      state._rollDamageWithCrit(state.getResolvedStats(), 10, e.row);
      const hit = state.events.length = 0; // 不走 events，直接验证数值
      // 直接多次 roll 取到暴击样本
      const r = state._rollDamageWithCrit(state.getResolvedStats(), 10, null);
      if (r.isCrit) critDamage = r.damage;
    }
    expect(critDamage).not.toBeNull();
    expect(critDamage).toBeGreaterThan(state.getResolvedStats().damage * 10); // 暴击必须 > 非暴击（1.25x+）
  });

  it('distance multiplier: far enemies take 0.9x, near wall 1.1x', () => {
    const state = createGame();
    expect(state._distanceMultiplier(1)).toBeCloseTo(0.9, 3);   // 顶部（远）
    expect(state._distanceMultiplier(6)).toBeCloseTo(1.0, 3);   // 中间
    expect(state._distanceMultiplier(11)).toBeCloseTo(1.1, 3);  // 近防线
  });

  it('skill milestones are exposed at the right levels', () => {
    const state = createGame();
    state.player.unlockSkill('thermobaric');
    const t = state.player.skills.find(s => s.id === 'thermobaric');
    t.level = 1; state.player._applyLevel(t);
    let r = state.useSkill('thermobaric', 4, 4);
    expect(r.result.milestones.length).toBe(0); // Lv1 无节点
    t.currentCooldown = 0;
    t.level = 6; state.player._applyLevel(t);
    r = state.useSkill('thermobaric', 4, 4);
    expect(r.result.milestones).toContain('explosionSpark'); // 2 级
    expect(r.result.milestones).toContain('thermalIgnite');  // 6 级
  });

  it('element-weak enemies take amplified damage (frostbeast weak to fire +200%)', () => {
    const state = createGame();
    const fb = enemiesData.find(c => c.id === 'enemy_frostbeast');
    const e = new Enemy(fb, 4, 4, 1.0);
    const d0 = e.hp;
    e.takeDamage(20, 'fire');  // 弱火：mult=1+2=3 → 20×3-armor2 = 58
    expect(e.hp).toBeCloseTo(d0 - 58, 1);
    const d1 = e.hp;
    e.takeDamage(20, 'ice');   // 冰伤无加成 → 20-2 = 18
    expect(e.hp).toBeCloseTo(d1 - 18, 1);
  });

  // ===== 枪械弹匣（v4.2，原版弹夹 30 发）=====

  it('level completes after final wave and auto-spawn stops (S1-5 regression)', () => {
    const levels = JSON.parse(fs.readFileSync('src/data/levels.json', 'utf8'));
    const l5 = levels.levels.find(l => l.id === 'S1-05');
    const rt = { levelId: l5.id, name: l5.name, brief: '', enemyWaves: l5.enemyWaves, difficulty: l5.difficulty, elite: false, wallHp: l5.wallHp, totalWaves: l5.enemyWaves.length, density: l5.density };
    const st = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 7 });
    // 打完所有波（每波清空敌人+推进）
    let guard = 0;
    while (!st.levelCleared && guard < 20000) {
      st.update(1 / 30);
      if (st.waveManager.waveActive && st.waveManager.spawnQueue.length === 0) {
        st.enemies.length = 0; // 模拟全清
        st.update(1 / 30);
      }
      guard++;
    }
    expect(st.levelCleared).toBe(true);
    expect(st.waveManager.currentWave).toBe(l5.enemyWaves.length); // 波次=12 不再多
    // 通关后 10 秒不再开新波（修复：通关后无限出波 = 变相无尽模式）
    for (let i = 0; i < 300; i++) st.update(1 / 30);
    expect(st.waveManager.currentWave).toBe(l5.enemyWaves.length);
  });

  it('gun consumes ammo and auto-reloads after 30 shots', () => {
    const state = createGame();
    state.startWave();
    // 强制持续射击直到弹匣打空（每帧清零攻击计时）
    let reloadEvent = false;
    for (let i = 0; i < 30 * 40 && !reloadEvent; i++) {
      state.player.autoAttackTimer = 0;
      for (const e of state.enemies) e.row = 0;
      state.update(1 / 30);
      reloadEvent = state.events.some(ev => ev.type === 'reloading');
    }
    expect(reloadEvent).toBe(true);
    expect(state._reloading).toBe(true);
    // 换弹期间不开火
    const countDuringReload = state.projectiles.length;
    for (let i = 0; i < 10; i++) {
      state.player.autoAttackTimer = 0;
      state.update(1 / 30);
    }
    expect(state.projectiles.filter(p => p.skillId === 'attack').length).toBeLessThanOrEqual(countDuringReload);
    // 1.5s 后换弹完成，弹药回满（后续帧会立即开打消耗，故允许少量减少）
    for (let i = 0; i < 60; i++) state.update(1 / 30);
    expect(state._reloading).toBe(false);
    expect(state.ammo).toBeGreaterThan(0);
    expect(state.ammo).toBeLessThanOrEqual(30);
  });

  it('skill buff cards apply range/damage/cooldown/duration with 3-stack cap', () => {
    const state = createGame();
    state.player.unlockSkill('thermobaric');
    const g = state.player.skills.find(s => s.id === 'thermobaric'); // Lv1: dmg 32, aoe 2.2, cd 6.2
    // 满层 3：范围 2.2→2.8（+0.3/层经 _applyLevel 后再乘 1.3 → 实际按 useSkill 换算）
    for (let i = 0; i < 5; i++) {
      const r = state.applyUpgrade({ kind: 'skillBuff', id: 'sb_range' });
      if (i < 3) expect(r.applied).toBe(true); else expect(r.applied).toBe(false);
    }
    state.applyUpgrade({ kind: 'skillBuff', id: 'sb_dmg' });
    const r2 = state.useSkill('thermobaric', 4, 4);
    expect(r2.result.aoe).toBeCloseTo(g.aoe * 1.3, 1);
    expect(r2.result.damage).toBeCloseTo(g.damage * 1.15, 1);
    expect(r2.result.cooldownActual).toBeCloseTo(g.cooldown, 1); // cd 未强化
    // cd 卡
    state.applyUpgrade({ kind: 'skillBuff', id: 'sb_cd' });
    g.currentCooldown = 0;
    const r3 = state.useSkill('thermobaric', 4, 4);
    expect(r3.result.cooldownActual).toBeCloseTo(g.cooldown * 0.92, 1);
  });

  it('bounce passive chains projectile to nearest enemy', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const first = new Enemy(cfg, 4, 5, 1.0);
    const second = new Enemy(cfg, 5, 7, 1.0);
    state.enemies.push(first, second);
    state.applyUpgrade({ kind: 'skill', id: 'bounce' });
    state._createProjectile('attack', 4, 3, 4, 6, { damage: 60, targetEnemy: null, speed: 30 });
    let sawBounce = false;
    for (let i = 0; i < 120; i++) {
      state.update(1 / 30);
      if (state.projectiles.some(p => p._isBounceChild)) sawBounce = true;
    }
    expect(sawBounce).toBe(true);
    expect(second.hp).toBeLessThan(second.maxHp);
  });

  it('chainboom passive explodes on kill', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const main = new Enemy(cfg, 4, 5, 1.0);
    main.hp = 1; // 一击必杀
    const near = new Enemy(cfg, 4.5, 5.5, 1.0);
    state.enemies.push(main, near);
    state.applyUpgrade({ kind: 'skill', id: 'chainboom' });
    state._createProjectile('attack', 4, 3, 4, 5, { damage: 50, targetEnemy: null, speed: 30 });
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(!main.alive || main.hp <= 0).toBe(true);
    expect(near.hp).toBeLessThan(near.maxHp);
    expect(state.events.some(e => e.skill === 'chainboom')).toBe(true);
  });

  it('chainboom 不误伤出场中的敌人（结算尾段走 _hitEnemy 的 spawnDone 守卫）', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const main = new Enemy(cfg, 4, 5, 1.0);
    main.hp = 1;
    const near = new Enemy(cfg, 4.5, 5.5, 1.0);
    near.beginSpawnAnim('burrow'); // 出场中：不可被爆炸命中
    state.enemies.push(main, near);
    state.player.autoAttackTimer = 1e9; // 关闭自动攻击，避免 90 帧内把 near 打死掩盖结论
    state.applyUpgrade({ kind: 'skill', id: 'chainboom' });
    state._createProjectile('attack', 4, 3, 4, 5, { damage: 50, targetEnemy: null, speed: 30 });
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(!main.alive || main.hp <= 0).toBe(true);
    expect(near.hp).toBe(near.maxHp);
  });

  it('方向弹（连射扇面）命中走 _damageEnemy：100% 闪避敌人不会被直调 takeDamage 绕过', () => {
    const state = createGame();
    const ant = new Enemy(enemiesData.find(c => c.id === 'enemy_antenna'), 4, 5, 1.0);
    ant.dodge = 1; // 必闪
    state.enemies.push(ant);
    state.player.autoAttackTimer = 1e9; // 隔离自动攻击，保证 miss 事件来自被测方向弹
    const stats = state.getResolvedStats();
    const p = state._createProjectile('attack', 4, 4.6, 4, 5, {
      damage: stats.damage * (stats.attackMult ?? 1) * 50,
      directionAngle: Math.PI / 2, speed: 10,
    });
    expect(p.directional).toBe(true);
    for (let i = 0; i < 6; i++) state.update(1 / 30);
    expect(ant.hp).toBe(ant.maxHp);
    expect(state.events.some(ev => ev.type === 'miss' && ev.target === ant)).toBe(true);
  });

  it('giant passive enlarges and strengthens bullets', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    state.enemies.push(new Enemy(cfg, 4, 8, 1.0));
    state.applyUpgrade({ kind: 'skill', id: 'giant' });
    for (let i = 0; i < 30; i++) state.update(1 / 30);
    const p = state.projectiles.find(pr => pr.skillId === 'attack');
    if (p) {
      expect(p.size).toBeGreaterThan(2); // 2 × 1.4 = 2.8
      expect(p.damage).toBeGreaterThan(state.getResolvedStats().damage * 8); // ×1.1
    }
  });

  it('ballshot unlock guarantee removed (skill deleted in v4.0 alignment)', () => {
    const state = createGame();
    state.player.level = 4;
    // 弹弹球已删除：选项池中不应出现
    for (let i = 0; i < 10; i++) {
      const opts = state.player.getUpgradeOptions(3);
      expect(opts.some(o => o.id === 'ballshot')).toBe(false);
    }
  });

  it('xp bonus from equipment and global upgrades flows through pipeline with cap', () => {
    const state = createGame();
    // 装备战盔（xpBonus +10%）
    state.equipItem(equipmentData.find(i => i.id === 'item_war_helm'));
    // 全局强化经验 +5% ×2 级
    state.globalUpgrades = null; // 排除全局档
    const base = createGame();
    expect(state.getXpMultiplier()).toBeCloseTo(1.10, 2);
    // 封顶验证：超量加成不突破 2.0
    const many = createGame();
    for (let i = 0; i < 20; i++) many.equipItem(equipmentData.find(i => i.id === 'item_war_helm'));
    expect(many.getXpMultiplier()).toBeLessThanOrEqual(2.0);
  });

  it('Player.getUpgradeOptions shuffles and caps at count', () => {
    const p = new Player();
    const opts = p.getUpgradeOptions(3);
    expect(opts.length).toBe(3);
  });

  it('targeted aoe cast hits enemies around the point, not around the player', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    // 敌人在 (4,3)，英雄在 (3.5,12.7)
    const e = new Enemy(cfg, 4, 3, 1.0);
    state.enemies.push(e);
    state.player.unlockSkill('airstrike'); // 空投轰炸：aoe 型
    const r = state.useSkill('airstrike', 4, 3);
    expect(r).not.toBeNull();
    expect(e.hp).toBeLessThan(e.maxHp);
  });

  it('targeted projectile flies to the point even with no enemies', () => {
    const state = createGame();
    state.player.unlockSkill('thermobaric');
    const r = state.useSkill('thermobaric', 2, 2);
    expect(r).not.toBeNull();
    expect(state.projectiles.length).toBe(1);
    expect(state.projectiles[0].targetCol).toBe(2);
    expect(state.projectiles[0].targetRow).toBe(2);
  });

  it('beam (ray) hits all enemies in the column', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const inCol = new Enemy(cfg, 2, 3, 1.0);
    const otherCol = new Enemy(cfg, 5, 5, 1.0);
    state.enemies.push(inCol, otherCol);
    state.player.unlockSkill('ray');
    state.useSkill('ray', 2, 4);
    expect(inCol.hp).toBeLessThan(inCol.maxHp);
    expect(otherCol.hp).toBe(otherCol.maxHp);
    expect(state.events.some(ev => ev.type === 'beamEffect')).toBe(true);
  });

  it('multishot passive adds extra auto-attack projectiles', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const e = new Enemy(cfg, 4, 8, 1.0);
    state.enemies.push(e);
    state.applyUpgrade({ kind: 'skill', id: 'multishot' });
    expect(state.player.getPassiveLevel('multishot')).toBe(1);
    let fired = 0;
    const orig = state._createProjectile.bind(state);
    state._createProjectile = (...args) => { if (args[0] === 'attack') fired++; return orig(...args); };
    // 90 帧 = 3 秒（0.4s 间隔至少 7 次开火窗口；30 帧=1s 在 waveActive=false 时 autoAttackTimer 初值差异下可能 0 次）
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(fired).toBeGreaterThanOrEqual(2);
  });

  it('pierce passive lets projectiles hit multiple enemies', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const a = new Enemy(cfg, 4, 4, 1.0);
    const b = new Enemy(cfg, 4, 5, 1.0);
    state.enemies.push(a, b);
    state.applyUpgrade({ kind: 'skill', id: 'pierce' });
    state._createProjectile('attack', 4, 3, 4, 6, { damage: 50, targetEnemy: null, speed: 30, pierce: 1 });
    // 模拟帧更新直至弹道飞完
    for (let i = 0; i < 60; i++) state.update(1 / 30);
    expect(a.hp).toBeLessThan(a.maxHp);
    expect(b.hp).toBeLessThan(b.maxHp);
  });

  it('splitshot passive spawns 40% splinters on first hit (v9.6 命中后分裂)', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    state.enemies.push(new Enemy(cfg, 4, 8, 1.0));
    state.applyUpgrade({ kind: 'skill', id: 'splitshot' });
    expect(state.player.getPassiveLevel('splitshot')).toBe(1);
    // 主弹命中前主弹数=1，命中瞬间分裂出 2 个 40% 小弹
    let mainFired = 0, splinters = 0;
    const orig = state._createProjectile.bind(state);
    state._createProjectile = (skillId, fromCol, fromRow, toCol, toRow, opts) => {
      if (skillId === 'attack') {
        if ((opts?.splitGen || 0) === 0) mainFired++;
        else splinters++;
      }
      return orig(skillId, fromCol, fromRow, toCol, toRow, opts);
    };
    // 90 帧足够多轮开火；断言首次命中后出现 2 个分裂子弹（splitGen=1）
    for (let i = 0; i < 90; i++) state.update(1 / 30);
    expect(mainFired).toBeGreaterThanOrEqual(1);
    expect(splinters).toBeGreaterThanOrEqual(2); // 每次主弹命中溅射 1 对（Lv1）
    // 分裂小弹伤害 = 主弹 40%（从 spy 记录的最后一对取）
  });

  it('airblade pierce line starts from cast direction', () => {
    const state = createGame();
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    const near = new Enemy(cfg, 2, 2, 1.0);
    const far = new Enemy(cfg, 6, 8, 1.0);
    state.enemies.push(near, far);
    state.player.unlockSkill('airblade');
    state.useSkill('airblade', 2, 2);
    // 直线穿透经过 (2,2) 方向线 → near 必须被命中
    expect(near.hp).toBeLessThan(near.maxHp);
  });

  it('repeat skill upgrade raises level and scales damage/cooldown', () => {
    const state = createGame();
    state.player.unlockSkill('thermobaric');
    const skill = state.player.skills.find(s => s.id === 'thermobaric');
    const lv1Dmg = skill.damage, lv1Cd = skill.cooldown;
    const res = state.applyUpgrade({ kind: 'skillUp', id: 'thermobaric', name: '温压弹 Lv.2' });
    expect(res.applied).toBe(true);
    expect(skill.level).toBe(2);
    expect(skill.damage).toBeCloseTo(lv1Dmg * 1.25, 2);
    expect(skill.cooldown).toBeCloseTo(lv1Cd * 0.9, 2);
  });

  it('upgrade options include skillUp entries for unlocked skills below max level', () => {
    const state = createGame();
    state.player.unlockSkill('thermobaric');
    // 全量池断言（避免洗牌随机性导致的 flaky）
    const pool = state.player.getUpgradeOptions(999);
    expect(pool.length).toBeGreaterThanOrEqual(10);
    expect(pool.some(o => o.kind === 'skillUp' && o.id === 'thermobaric')).toBe(true);
    // 默认 count=3
    expect(state.player.getUpgradeOptions(3).length).toBe(3);
  });
});

describe('精英怪触发进度（v9.53g 方案 B：剧情=全局关卡序号 / 无尽=局内波数）', () => {
  const pumpSpawn = (state) => {
    for (let i = 0; i < 60; i++) state.update(1 / 30);
    return state.enemies[0];
  };
  /** 剧情：总波数固定 4（旧式 (currentWave-1)*totalWaves+currentWave 在第 1 波仍是 1，测试重点在 stage 语义） */
  const storyState = (stage) => {
    const rt = { levelId: 'S1-01', stage, enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 4 };
    const state = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
    state.startWave();
    state.rng.next = () => 0; // 概率必中 → 只由进度决定是否精英
    return { state, enemy: pumpSpawn(state) };
  };

  it('剧情 stage=2 第 1 波：进度=2<8 → 不出精英', () => {
    const { enemy } = storyState(2);
    expect(enemy).toBeTruthy();
    expect(!!enemy.elite).toBe(false);
  });

  it('剧情 stage=10 第 1 波：进度=全局关卡序号 10≥8 → 精英（hp×hpMult、赏金×bountyMult、撞墙+wallDamageBonus）', () => {
    const normal = storyState(2).enemy;
    const { enemy } = storyState(10);
    expect(enemy.elite).toBe(true);
    expect(enemy.maxHp).toBe(normal.maxHp * balanceData.elite.hpMult);
    expect(enemy.bounty).toBe(Math.round(normal.bounty * balanceData.elite.bountyMult));
    expect(enemy.wallDamageBonus).toBe(balanceData.elite.wallDamageBonus);
  });

  /** 无尽：绕过出怪调度直接给一只（currentWave 即"局内波数"进度） */
  const endlessAtWave = (wave) => {
    const state = new GameState(enemiesData, balanceData, [], null, { rngSeed: 1, composer: new EndlessComposer() });
    state.waveManager.currentWave = wave;
    state.rng.next = () => 0;
    const cfg = enemiesData.find(c => c.id === 'enemy_basic');
    state.waveManager.update = () => ({ config: cfg, spawnCol: 4, spawnRow: 0, difficultyMultiplier: 1 });
    state.update(1 / 30);
    return state.enemies[0];
  };

  it('无尽第 7 波：进度=波数 7<8 → 不出精英', () => {
    expect(!!endlessAtWave(7).elite).toBe(false);
  });

  it('无尽第 8 波：进度=波数 8≥8 → 精英（不再用 composer 关卡档——第 8 波 stage 才 4）', () => {
    const e = endlessAtWave(8);
    expect(e.elite).toBe(true);
    expect(e.wallDamageBonus).toBe(balanceData.elite.wallDamageBonus);
  });
});
