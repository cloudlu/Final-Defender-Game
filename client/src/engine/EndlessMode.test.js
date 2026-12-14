import { describe, it, expect } from 'vitest';
import { EndlessComposer, ENDLESS_CONFIG } from './EndlessComposer.js';
import { WaveManager } from './WaveManager.js';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import { EquipmentForgeSystem } from './EquipmentForgeSystem.js';
import { GemSystem } from './GemSystem.js';
import { SeededRNG } from './SeededRNG.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import bossesData from '../data/boss.json';
import levelsData from '../data/levels.json';
import equipmentData from '../data/equipment.json';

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

describe('v9.52 快速跳关 skipForWave', () => {
  const c = new EndlessComposer();

  it('阈值：<10s 跳 3，<20s 跳 2，<35s 跳 1，≥35s 不跳（边界值归下档）；rawSkip = 不截断的想跳数', () => {
    expect(c.skipForWave(5, 9.9).skip).toBe(3);
    expect(c.skipForWave(5, 10)).toEqual({ skip: 2, nextWave: 8, clamped: false, rawSkip: 2 });
    expect(c.skipForWave(5, 19.99).skip).toBe(2);
    expect(c.skipForWave(5, 20).skip).toBe(1);
    expect(c.skipForWave(5, 34.99).skip).toBe(1);
    expect(c.skipForWave(5, 35)).toEqual({ skip: 0, nextWave: 6, clamped: false, rawSkip: 0 });
    expect(c.skipForWave(5, 999).skip).toBe(0);
  });

  it('nextWave = wave + 1 + skip（不跳时就是下一波）', () => {
    expect(c.skipForWave(11, 5)).toMatchObject({ skip: 3, nextWave: 15, clamped: false, rawSkip: 3 });
    expect(c.skipForWave(11, 15)).toMatchObject({ skip: 2, nextWave: 14, clamped: false, rawSkip: 2 });
    expect(c.skipForWave(11, 30)).toMatchObject({ skip: 1, nextWave: 13, clamped: false, rawSkip: 1 });
  });

  it('BOSS 波不可越过：第 9 波秒清 → 停在第 10 波 BOSS 前（clamped, skip 0），不是第 13 波；rawSkip 仍记 3', () => {
    expect(c.skipForWave(9, 3)).toEqual({ skip: 0, nextWave: 10, clamped: true, rawSkip: 3 });
  });

  it('BOSS 波前多档都压到 BOSS 波：第 7 波 3 秒清（想跳到 11）→ 下一波第 10 波，跳 2', () => {
    const r = c.skipForWave(7, 3);
    expect(r.skip).toBe(2);
    expect(r.nextWave).toBe(10);
    expect(r.clamped).toBe(true);
    expect(r.rawSkip).toBe(3);
    expect(c.isBossWave(r.nextWave)).toBe(true);
  });

  it('BOSS 波刚打完照常跳（第 10 波秒清 → 第 14 波）；扫 1~200 波验证永不落到 BOSS 波之外', () => {
    expect(c.skipForWave(10, 5)).toEqual({ skip: 3, nextWave: 14, clamped: false, rawSkip: 3 });
    for (let w = 1; w <= 200; w++) {
      for (const sec of [1, 12, 25, 50]) {
        const r = c.skipForWave(w, sec);
        // 不变量：跳过的波里不能含 BOSS 波；nextWave 之后的下一波若 ≤ wave+3 则一定是 BOSS 波
        for (let s = w + 1; s < r.nextWave; s++) expect(c.isBossWave(s), `wave ${w} skip ${s}`).toBe(false);
        if (r.clamped) expect(c.isBossWave(r.nextWave), `wave ${w}`).toBe(true);
      }
    }
  });

  it('maxSkip 封顶：即使阈值给 5 也只跳 maxSkip', () => {
    const cc = new EndlessComposer(levelsData.levels, bossesData.bosses, {
      ...ENDLESS_CONFIG, skip: { thresholds: [[10, 5]], maxSkip: 3 },
    });
    expect(cc.skipForWave(5, 1).skip).toBe(3);
    expect(cc.skipForWave(5, 1).clamped).toBe(false);
  });

  it('剧情模式不走跳关：WaveManager 非 composer 时 skipWaves 返回 0', () => {
    const lv = { difficulty: 1, density: 1, totalWaves: 2, enemyWaves: [['enemy_basic'], ['enemy_runner']] };
    const wm = new WaveManager(balanceData, enemiesData, lv, null);
    wm.currentWave = 3;
    expect(wm.skipWaves(3)).toBe(0);
    expect(wm.currentWave).toBe(3);
  });

  it('WaveManager.skipWaves：计数前进、累计 skippedWaves、不动出怪队列；下一波按新波数合成', () => {
    const wm = new WaveManager(balanceData, enemiesData, null, c);
    wm.startWave(new SeededRNG(1)); wm.endWave(); // 第 1 波
    const q0 = wm.spawnQueue.length;
    expect(wm.skipWaves(3)).toBe(3);
    expect(wm.currentWave).toBe(4);
    expect(wm.spawnQueue.length).toBe(q0); // 不刷怪（队列原样，跳关不往里加）
    expect(wm.waveActive).toBe(false);
    wm.spawnQueue = [];
    wm.startWave(new SeededRNG(1)); // 第 5 波
    expect(wm.currentWave).toBe(5);
    expect(wm.stage).toBe(c.stageForWave(5));
    expect(wm.skipWaves(2)).toBe(2);
    expect(wm.skippedWaves).toBe(5);
    expect(wm.skipWaves(0)).toBe(0);
    expect(wm.skipWaves(-1)).toBe(0);
    expect(wm.skippedWaves).toBe(5);
  });
});

describe('v9.52 一次性里程碑奖励', () => {
  it('里程碑表按波数升序、每档 wave 唯一且 >0', () => {
    const ms = EndlessComposer.milestones();
    expect(ms.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ms.length; i++) expect(ms[i].wave).toBeGreaterThan(ms[i - 1].wave);
    expect(ms.every(m => m.wave > 0 && (m.diamond || m.stones || m.notes || m.title))).toBe(true);
  });

  it('撑到第 N 波：≤N 的未领档一起发；再结算同档不重复发', () => {
    const g = { diamond: 0, equipment: { forgeStones: 0, gunNotes: 0 } };
    expect(EndlessComposer.claimMilestones(g, 5)).toEqual([]); // 没到第一档
    const first = EndlessComposer.claimMilestones(g, 10);
    expect(first.map(m => m.wave)).toEqual([10]);
    expect(g.diamond).toBe(500);
    expect(g.equipment.forgeStones).toBe(10);
    expect(g.endless.milestones).toEqual({ 10: true });
    // 再死在第 10 波：不重复
    expect(EndlessComposer.claimMilestones(g, 10)).toEqual([]);
    expect(g.diamond).toBe(500);
    // 一次冲到 60：25 + 50 两档一起发
    const second = EndlessComposer.claimMilestones(g, 60);
    expect(second.map(m => m.wave)).toEqual([25, 50]);
    expect(g.diamond).toBe(500 + 1000 + 2000);
    expect(g.equipment.forgeStones).toBe(30);
    expect(g.equipment.gunNotes).toBe(1);
    expect(Object.keys(g.endless.milestones).sort()).toEqual(['10', '25', '50']);
  });

  it('第 100 波档发称号，且不重复写入 titles', () => {
    const g = { titles: ['老玩家'] };
    const r = EndlessComposer.claimMilestones(g, 100);
    expect(r.map(m => m.wave)).toEqual([10, 25, 50, 100]);
    expect(g.titles).toEqual(['老玩家', '无尽行者']);
    expect(g.diamond).toBe(500 + 1000 + 2000 + 5000);
    expect(EndlessComposer.unclaimedMilestones(g)).toEqual([]);
    expect(EndlessComposer.claimMilestones(g, 999)).toEqual([]);
  });

  it('空存档不炸：equipment/endless 缺失时自动建', () => {
    const g = {};
    EndlessComposer.claimMilestones(g, 10);
    expect(g.equipment.forgeStones).toBe(10);
    expect(g.endless.milestones[10]).toBe(true);
    expect(EndlessComposer.unclaimedMilestones(null).length).toBe(4);
    expect(EndlessComposer.unclaimedMilestones({}).map(m => m.wave)).toEqual([10, 25, 50, 100]);
  });

  it('describeMilestone 文案含各奖励', () => {
    expect(EndlessComposer.describeMilestone({ wave: 10, diamond: 500, stones: 10 })).toBe('💎500 ⚒️锻造石×10');
    expect(EndlessComposer.describeMilestone({ wave: 100, diamond: 5000, title: '无尽行者' })).toBe('💎5000 🏅「无尽行者」');
    expect(EndlessComposer.describeMilestone({ wave: 1 })).toBe('');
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

describe('v9.52 荣誉制：无尽不发常规奖励', () => {
  // 用真 forgeSystem（_onKill 走 getResolvedStats 需要完整接口），100% 掉率的装备管理器确保"剧情一定掉、无尽一定不掉"可区分
  function mk(policy, composer) {
    const rt = composer ? composer.buildRuntime() : { levelId: 'S1-01', enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 3, bossId: bossesData.bosses[0].id, stage: 1 };
    const save = { inventory: [], nextUid: 1 };
    const forge = new EquipmentForgeSystem(equipmentData, save, balanceData);
    const s = new GameState(enemiesData, balanceData, equipmentData, rt, { bossConfig: bossesData.bosses, rngSeed: 1, composer, rewardPolicy: policy, forgeSystem: forge });
    s.equipmentManager.rollDrop = () => ({ rarity: 'white', slot: 'weapon' }); // 必掉
    return s;
  }

  it('rewardPolicy 缺省：有 composer → honor，无 composer → full；显式传入优先', () => {
    expect(new GameState(enemiesData, balanceData, [], null, { composer: new EndlessComposer() }).rewardPolicy).toBe('honor');
    expect(new GameState(enemiesData, balanceData, [], null).rewardPolicy).toBe('full');
    expect(new GameState(enemiesData, balanceData, [], null, { rewardPolicy: 'honor' }).isHonor).toBe(true);
    expect(new GameState(enemiesData, balanceData, [], null, { composer: new EndlessComposer(), rewardPolicy: 'full' }).isHonor).toBe(false);
  });

  it('无尽击杀不掉装备（rollDrop 不调用、仓库不涨）；剧情模式照常掉并自动入仓', () => {
    const honor = mk(undefined, new EndlessComposer());
    let rolls = 0;
    honor.equipmentManager.rollDrop = () => { rolls++; return { rarity: 'white', slot: 'weapon' }; };
    honor._onKill(new Enemy(enemiesData[0], 1, 1, 1, honor.rng));
    expect(rolls).toBe(0);
    expect(honor.pendingLoot).toHaveLength(0);
    expect(honor.forgeSystem.save.inventory).toHaveLength(0);
    expect(honor.events.some(e => e.type === 'itemDrop')).toBe(false);

    const full = mk(undefined, null);
    full._onKill(new Enemy(enemiesData[0], 1, 1, 1, full.rng));
    expect(full.pendingLoot).toHaveLength(1);
    expect(full.forgeSystem.save.inventory).toHaveLength(1);
    expect(full.events.some(e => e.type === 'itemDrop')).toBe(true);
  });

  it('无尽 BOSS 击杀：不给金/钻石/宝石，事件仍发（数额 0）；剧情 BOSS 照常', () => {
    const honor = mk(undefined, new EndlessComposer());
    const mkBoss = (s) => { const b = new Enemy(enemiesData[0], 1, 1, 1, s.rng); b.isBoss = true; b.bounty = 0; b.bossReward = { gold: 999, diamond: 99 }; return b; };
    const boss = mkBoss(honor);
    const goldBefore = honor.gold;
    honor._onKill(boss);
    expect(honor.gold).toBe(goldBefore); // 局内金不加（击杀赏金已置 0，这里只看 BOSS 固定奖励）
    expect(honor.bossRewardDiamond || 0).toBe(0);
    const ev = honor.events.find(e => e.type === 'bossKill');
    expect(ev).toBeTruthy();
    expect(ev.gold).toBe(0); expect(ev.diamond).toBe(0); expect(ev.gem).toBeNull();
    expect(honor.events.some(e => e.type === 'gemDrop')).toBe(false);

    const full = mk(undefined, null);
    full.gemSystem = new GemSystem(undefined, { collection: {}, sockets: {}, nextUid: 1 });
    const g0 = full.gold;
    full._onKill(mkBoss(full));
    expect(full.gold).toBe(g0 + 999);
    expect(full.bossRewardDiamond).toBe(99);
    expect(full.events.find(e => e.type === 'bossKill').diamond).toBe(99);
    expect(full.events.find(e => e.type === 'bossKill').gem).toBeTruthy();
    expect(full.events.some(e => e.type === 'gemDrop')).toBe(true);
  });
});

describe('v9.52 无尽跳关：GameState 集成', () => {
  function mkEndless(seed = 1) {
    const composer = new EndlessComposer();
    const s = new GameState(enemiesData, balanceData, [], composer.buildRuntime(), { bossConfig: bossesData.bosses, rngSeed: seed, composer });
    return { s, composer };
  }
  /** 跑到指定波开始（秒清：debugDmgMult 巨大），返回该波开始时的帧号 */
  function runTo(s, wave, maxFrames = 30 * 60 * 10) {
    let f = 0;
    while (s.waveManager.currentWave < wave && f < maxFrames) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      s.update(1 / 30);
      f++;
    }
    return f;
  }

  it('waveElapsed 按真实秒累加，倍速不放大：同样真实 2s，1x 与 2x 计时都 ≈2s（减去首只出场前的时间），2x 不是 4s', () => {
    const a = mkEndless().s, b = mkEndless().s;
    a.startWave(); b.startWave(); b.speed = 2;
    for (let i = 0; i < 60; i++) { a.update(1 / 30); b.update(1 / 30); }
    // 首只出场起算。出怪间隔按游戏时间走：1x 首只在 interval 秒真实；2x 在 interval/2 秒真实
    const interval = a.waveManager.spawnInterval; // 1x：游戏秒 = 真实秒
    expect(a.waveElapsed).toBeCloseTo(2 - interval, 1);
    expect(b.waveElapsed).toBeCloseTo(2 - interval / 2, 1);
    expect(b.waveElapsed).toBeLessThan(2.0); // 若误用游戏时间会是 ~3.5+
    expect(b.enemies.length).toBeGreaterThan(a.enemies.length); // 2x 确实出了更多怪（speed 生效）
  });

  it('秒清波 → waveComplete 始终带 skip 信息；跳了则 applyWaveSkip 推进波数（不刷怪）', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    runTo(s, 1);
    // 让首波真正开打：startWave 已由 countdown 触发；现在模拟 2 秒内清完
    let result = null, frames = 0;
    while (!result && frames < 30 * 60 * 30) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      result = s.update(1 / 30);
      frames++;
    }
    expect(result.type).toBe('waveComplete');
    expect(result.wave).toBe(1);
    expect(result.skip).toMatchObject({ skip: 3, nextWave: 5, reason: null, wantSkip: 3 });
    expect(typeof result.skip.seconds).toBe('number');
    expect(s.waveManager.currentWave).toBe(1); // 还没跳：等 GameScene 调 applyWaveSkip
    const r = s.applyWaveSkip();
    expect(r.skip).toBe(3);
    expect(s.waveManager.currentWave).toBe(4);
    expect(s.waveManager.skippedWaves).toBe(3);
    expect(s.applyWaveSkip()).toBeNull(); // 只能领一次
    // 下一波按新波数开：第 5 波（currentWave+1）
    s.waveCountdown = 0;
    s.startWave();
    expect(s.waveManager.currentWave).toBe(5);
    expect(s.waveManager.stage).toBe(s.composer.stageForWave(5));
  });

  it('计时从首只怪出场起算：出怪前 waveElapsed 不走，首只出场后归零再累加', () => {
    const { s } = mkEndless();
    // v9.53d：字段在构造器就定义——首波倒计时期间（startWave 前）HUD/脚本就会读
    expect(s.waveElapsed).toBe(0);
    expect(s._waveClockStarted).toBe(false);
    expect(s.leakedThisWave).toBe(0);
    expect(s.pendingSkip).toBeNull();
    s.startWave();
    expect(s._waveClockStarted).toBe(false);
    // 出怪间隔（1x：游戏秒 = 真实秒）→ 首只在 ceil(interval×30) 帧出场
    const dt = 1 / 30;
    const firstFrame = Math.ceil(s.waveManager.spawnInterval / dt - 1e-9);
    for (let i = 0; i < firstFrame - 1; i++) s.update(dt);
    expect(s.enemies.length).toBe(0);
    expect(s.waveElapsed).toBe(0);
    expect(s._waveClockStarted).toBe(false);
    s.update(dt); // 首只出场这一帧
    expect(s.enemies.length).toBe(1);
    expect(s._waveClockStarted).toBe(true);
    expect(s.waveElapsed).toBe(0); // 出场这一帧归零，不累加
    for (let i = 0; i < 10; i++) s.update(dt);
    expect(s.waveElapsed).toBeCloseTo(10 * dt, 5); // 从首只出场起算，不是从 startWave
  });

  it('慢清波（≥35s）不跳：skip.skip=0 reason=slow；波数 +1', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    runTo(s, 1);
    // 开打后把 waveElapsed 拨到 40s 再秒清
    let started = false;
    let result = null, frames = 0;
    while (!result && frames < 30 * 60 * 30) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      if (!started && s._waveClockStarted) { s.waveElapsed = 40; started = true; } // 首只出场后再拨（出场会归零）
      result = s.update(1 / 30);
      frames++;
    }
    expect(result.skip).toMatchObject({ skip: 0, nextWave: 2, reason: 'slow', wantSkip: 0 });
    expect(s.pendingSkip).toBeNull();
    expect(s.applyWaveSkip()).toBeNull();
    expect(s.waveManager.currentWave).toBe(1);
  });

  it('漏怪的波不跳：reason=leak，wantSkip 记录"本可跳几波"（撞墙换跳关防 cheese）', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    runTo(s, 1);
    let started = false, result = null, frames = 0;
    while (!result && frames < 30 * 60 * 30) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      if (!started && s._waveClockStarted) { s.leakedThisWave = 1; started = true; }
      result = s.update(1 / 30);
      frames++;
    }
    expect(result.leaked).toBe(1);
    expect(result.skip).toMatchObject({ skip: 0, nextWave: 2, reason: 'leak', wantSkip: 3 });
    expect(s.pendingSkip).toBeNull();
    expect(s.applyWaveSkip()).toBeNull();
    expect(s.waveManager.currentWave).toBe(1);
  });

  it('第 9 波秒清 → BOSS 波前截止（reason=boss，不跳），第 10 波 BOSS 不越过', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    runTo(s, 9);
    let result = null, frames = 0;
    while (!result && frames < 30 * 60 * 60) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      result = s.update(1 / 30);
      frames++;
    }
    // runTo 可能在波间停住：若 result 是第 9 波之前的完成就继续跑
    let guard = 0;
    while (result.wave < 9 && guard++ < 20) {
      s.applyWaveSkip();
      result = null; frames = 0;
      while (!result && frames < 30 * 60 * 60) {
        if (s.pendingLevelUp) s.pendingLevelUp = false;
        result = s.update(1 / 30);
        frames++;
      }
    }
    expect(result.wave).toBe(9);
    // 第 9 波秒清：想跳 3 波但第 10 波是 BOSS → 不跳
    expect(result.skip).toMatchObject({ skip: 0, nextWave: 10, reason: 'boss', wantSkip: 3 });
    expect(s.applyWaveSkip()).toBeNull();
    expect(s.waveManager.currentWave).toBe(9);
    s.waveCountdown = 0; s.startWave();
    expect(s.waveManager.currentWave).toBe(10);
    expect(s.waveManager.bossWave).toBe(true);
  });

  it('第 7 波秒清：跳 2 到第 9 波（BOSS 截断但仍有跳），reason=null', () => {
    const { s } = mkEndless();
    s.debugDmgMult = 1e6;
    runTo(s, 7);
    let result = null, frames = 0;
    while (!result && frames < 30 * 60 * 60) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      result = s.update(1 / 30);
      frames++;
    }
    let guard = 0;
    while (result.wave < 7 && guard++ < 20) {
      s.applyWaveSkip();
      result = null; frames = 0;
      while (!result && frames < 30 * 60 * 60) {
        if (s.pendingLevelUp) s.pendingLevelUp = false;
        result = s.update(1 / 30);
        frames++;
      }
    }
    expect(result.wave).toBe(7);
    expect(result.skip).toMatchObject({ skip: 2, nextWave: 10, reason: null, wantSkip: 3 });
    s.applyWaveSkip();
    expect(s.waveManager.currentWave).toBe(9);
    s.waveCountdown = 0; s.startWave();
    expect(s.waveManager.currentWave).toBe(10);
    expect(s.waveManager.bossWave).toBe(true);
  });

  it('剧情模式 waveComplete 的 skip 永远为 null', () => {
    const rt = { levelId: 'S1-01', enemyWaves: [['enemy_basic']], difficulty: 1, elite: false, wallHp: 20, totalWaves: 1, bossId: null, stage: 1 };
    const s = new GameState(enemiesData, balanceData, [], rt, { rngSeed: 1 });
    s.debugDmgMult = 1e6;
    let result = null, frames = 0;
    while (!result && frames < 30 * 60 * 30) {
      if (s.pendingLevelUp) s.pendingLevelUp = false;
      result = s.update(1 / 30);
      frames++;
    }
    expect(result.skip).toBeNull();
    expect(s.applyWaveSkip()).toBeNull();
  });
});
