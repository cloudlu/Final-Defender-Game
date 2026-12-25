import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import { GemSystem } from './GemSystem.js';
import { GlobalUpgradeSystem } from './GlobalUpgradeSystem.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';
import gemsData from '../data/gems.json';

/**
 * v9.39 死词条接线回归——每个此前"有评分无战斗效果"的词条一条直达测试。
 * 背景：GemSystem.getAllModifiers 聚合了 22 类特殊词条进 gemSpecials，但 GameState 只消费 6 项。
 * 洗得出、镶得上、算战力，战斗里却零效果。本文件逐个锁住战斗语义。
 */

const BASIC = enemiesData.find(c => c.id === 'enemy_basic');
const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };

/** 构造带宝石的 GameState：gems = [{ affixId, quality, slot }]，镶到各部位孔 0 */
function mkState(gems = [], { extra = {} } = {}) {
  const collection = {}; const sockets = {};
  gems.forEach((g, i) => {
    const uid = `g${i + 1}`;
    collection[uid] = { affixId: g.affixId, quality: g.quality ?? 6 };
    (sockets[g.slot] ||= [null, null])[g.socket ?? 0] = uid;
  });
  const gemSystem = new GemSystem(gemsData, { collection, sockets, nextUid: gems.length + 1 });
  const gs = new GlobalUpgradeSystem([], { levels: {} });
  const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, gemSystem, globalUpgrades: gs, ...extra });
  s.startWave();
  s.waveManager.spawnQueue.length = 0;
  return s;
}

function spawnEnemy(s, { hp = 1e7, col = 4, row = 5 } = {}) {
  const e = new Enemy(BASIC, col, row, hp / BASIC.hp);
  e.hp = e.maxHp = hp;
  s.enemies.push(e);
  return e;
}

/** 跑 n 帧，期间自动消费三选一（防打断） */
function run(s, frames, dt = 1 / 30) {
  for (let i = 0; i < frames; i++) {
    if (s.pendingLevelUp) { const o = s.getUpgradeOptions(3); if (o.length) s.applyUpgrade(o[0]); else s.pendingLevelUp = false; }
    s.update(dt);
  }
}

describe('v9.39 wallHp 词条（装备/宝石防线血量）', () => {
  it('宝石 wallhp 抬高 wallHpMax 与 lives（此前构造器在 gemSystem 赋值前算完上限 → 零效果）；v9.77 起受 wallCap 封顶', () => {
    const bare = mkState([]);
    const withGem = mkState([{ affixId: 'wallhp', quality: 6, slot: 'coat' }]); // 至尊 +70（v9.77 缩区间）
    expect(withGem.wallHpMax).toBe(bare.wallHpMax + 70);
    expect(withGem.lives).toBe(withGem.wallHpMax);
  });
  it('wallHp 词条按 0.1%/点减伤（撞墙伤害降低），封顶 wallCap.reduceMax', () => {
    const s = mkState([{ affixId: 'wallhp', quality: 6, slot: 'coat' }]); // +70 → 7% 减伤
    const e = spawnEnemy(s); // hp 1e7 → _getWallDamage = 4
    e.reachedEnd = true;
    s.update(1 / 60);
    const hit = s.events.find(ev => ev.type === 'wallHit');
    // v9.65 墙伤量化到 0.1（4 × 0.93 = 3.72 → 3.7）：防 lives 连减浮点尾数拖出
    // 19.999999999 整串（HUD 实测反馈）
    expect(hit.damage).toBe(3.7);
    expect(hit.damage).toBeLessThan(4);
  });
  it('v9.65 墙血量化 0.1：BOSS 驻墙 ×0.4 折算（4.4）连减不产生浮点尾数', () => {
    // BOSS wallDamageOverride 11 × 0.4 = 4.4/击，旧代码 lives 连减 → 20-4.4×3 =
    // 6.799999999999999（HUD 🛡️ 拖出整串）；量化后每击落 1 位小数，尾数被掐掉
    const s = mkState([]);
    const e = spawnEnemy(s, { hp: 1 });
    e.isBoss = true;
    e.wallDamageOverride = 11;
    e.reachedEnd = true;
    e.sieging = true;
    e.siegeTimer = 0.001;
    const before = s.lives;
    for (let i = 0; i < 3; i++) {
      e.siegeTimer = 0.001;
      s.update(1 / 60);
    }
    expect(before - s.lives).toBe(13.2);      // 4.4 × 3，精确 1 位小数
    expect(String(s.lives)).not.toContain('999999'); // 无浮点尾数
  });

  it('v9.77 墙血封顶：词条总加成 ≤ 基础墙血 × wallCap.flatMult（老档大词条运行时归一）', () => {
    // 模拟老档大词条：宝石至尊 70 血 ×8 颗 = 560 远超封顶（20 × 4 = 80）
    const s = mkState([
      { affixId: 'wallhp', quality: 6, slot: 'coat' },
      { affixId: 'wallhp', quality: 6, slot: 'weapon' },
      { affixId: 'wallhp', quality: 6, slot: 'helmet' },
      { affixId: 'wallhp', quality: 6, slot: 'pants' },
      { affixId: 'wallhp', quality: 6, slot: 'shoes' },
      { affixId: 'wallhp', quality: 6, slot: 'bracers' },
      { affixId: 'wallhp', quality: 6, slot: 'coat' },
      { affixId: 'wallhp', quality: 6, slot: 'weapon' },
    ]); // 8 × 70 = 560 raw
    expect(s.wallHpMax).toBe(20 + 80); // 封顶 80（base 20 × 4），不是 20 + 560
    // 减伤按封顶后 80 点算：80 × 0.1%/点 = 8% → 4 × 0.92 = 3.68 → 3.7
    expect(s._wallDamageAfterReduce(4)).toBe(3.7);
  });

  it('v9.77 封顶不影响小词条玩家：正常量级加成原样生效', () => {
    const s = mkState([{ affixId: 'wallhp', quality: 3, slot: 'coat' }]); // 紫 +40
    expect(s.wallHpMax).toBe(20 + 40); // 40 < 封顶 80，不触发
  });
});

describe('v9.39 枪械至尊词条', () => {
  const firstShot = (s) => { spawnEnemy(s); run(s, 30); return s.projectiles.find(p => p.skillId === 'attack'); };
  it('gunPierce：枪弹穿透 +1 且伤害 ×1.2', () => {
    const p0 = firstShot(mkState([]));
    const p1 = firstShot(mkState([{ affixId: 'helm_gunpierce', quality: 0, slot: 'helmet' }]));
    expect(p1.pierceLeft).toBe(p0.pierceLeft + 1);
    expect(p1.damage / p0.damage).toBeCloseTo(1.2, 6);
  });
  /** 拦截一次开火：返回该次射击生成的枪弹数组（确定性，不依赖帧数/rng） */
  const volleyOf = (s) => {
    spawnEnemy(s);
    let batch = null;
    const orig = s._createProjectile.bind(s);
    let count = 0;
    s._createProjectile = (...a) => { const p = orig(...a); if (a[0] === 'attack') (batch ||= []).push(p); count++; return p; };
    for (let i = 0; i < 60 && !batch; i++) { if (s.pendingLevelUp) s.pendingLevelUp = false; s.update(1 / 30); }
    s._createProjectile = orig;
    return batch;
  };
  it('gunVolley：每次开火多 1 颗且伤害 ×1.1', () => {
    const b0 = volleyOf(mkState([]));
    const b1 = volleyOf(mkState([{ affixId: 'coat_salon', quality: 2, slot: 'coat' }]));
    expect(b1.length).toBe(b0.length + 1);
    // 主弹对主弹
    const main0 = b0.reduce((m, p) => Math.max(m, p.damage), 0), main1 = b1.reduce((m, p) => Math.max(m, p.damage), 0);
    expect(main1 / main0).toBeCloseTo(1.1, 6);
  });
  it('allPierce：玩家弹穿透 +3', () => {
    const p0 = firstShot(mkState([]));
    const p1 = firstShot(mkState([{ affixId: 'pants_pierce3', quality: 3, slot: 'pants' }]));
    expect(p1.pierceLeft).toBe(p0.pierceLeft + 3);
  });
});

describe('v9.39 cdReduce 技能冷却', () => {
  it('helm_cd 至尊(-7%)：icestorm 实际 CD 缩短 7%，枪械不受影响', () => {
    const bare = mkState([]); bare.player.unlockSkill('icestorm');
    const r0 = bare.useSkill('icestorm', 4, 2).result;
    const s = mkState([{ affixId: 'helm_cd', quality: 6, slot: 'helmet' }]); s.player.unlockSkill('icestorm');
    const r1 = s.useSkill('icestorm', 4, 2).result;
    expect(r1.cooldownActual).toBeCloseTo(Math.round(r0.cooldownActual * 0.93 * 100) / 100, 6);
    const b2 = mkState([]); const a0 = b2.useSkill('attack', 4, 2).result;
    const s2 = mkState([{ affixId: 'helm_cd', quality: 6, slot: 'helmet' }]); const a1 = s2.useSkill('attack', 4, 2).result;
    expect(a1.cooldownActual).toBe(a0.cooldownActual);
  });
});

describe('v9.39 状态判定增伤', () => {
  const dmgWith = (gem, setup) => {
    const s = mkState(gem);
    const e = spawnEnemy(s); if (setup) setup(e);
    const stats = s.getResolvedStats();
    return s._rollDamageWithCrit(stats, 100, null, { enemy: e }).damage;
  };
  it('debuffTargetDamage：对减速中的怪 +42%（至尊），无负面不加', () => {
    const clean = dmgWith([{ affixId: 'debuff_dmg', quality: 6, slot: 'weapon' }]);
    const slowed = dmgWith([{ affixId: 'debuff_dmg', quality: 6, slot: 'weapon' }], e => { e.slowTimer = 2; e.slowFactor = 0.5; });
    expect(clean).toBe(100);
    expect(slowed / clean).toBeCloseTo(1.42, 6);
  });
  it('highHpTargetDamage：血量>70% 的怪 +70%（至尊），残血不加', () => {
    const full = dmgWith([{ affixId: 'highhp_dmg', quality: 6, slot: 'weapon' }]);
    const low = dmgWith([{ affixId: 'highhp_dmg', quality: 6, slot: 'weapon' }], e => { e.hp = e.maxHp * 0.5; });
    expect(full).toBeCloseTo(170, 6);
    expect(low).toBe(100);
  });
  it('lowHpWallDamage：防线血量<30% 时 +110%（至尊）', () => {
    const s = mkState([{ affixId: 'lowhp_dmg', quality: 6, slot: 'weapon' }]);
    const e = spawnEnemy(s);
    const stats = s.getResolvedStats();
    expect(s._rollDamageWithCrit(stats, 100, null, { enemy: e }).damage).toBe(100);
    s.lives = s.wallHpMax * 0.2;
    expect(s._rollDamageWithCrit(stats, 100, null, { enemy: e }).damage).toBeCloseTo(210, 6);
  });
});

describe('v9.39 至尊功能型词条', () => {
  it('teleport：命中时按概率把怪送回起点，BOSS 无效', () => {
    const s = mkState([{ affixId: 'shoes_teleport', quality: 6, slot: 'shoes' }]); // 4%
    const e = spawnEnemy(s, { row: 8 });
    let teleported = 0;
    for (let i = 0; i < 500; i++) {
      e.row = 8; e.alive = true; e.hp = e.maxHp;
      s._hitEnemy(e, 1, { skill: 'attack' });
      if (e.row < 1) teleported++;
    }
    expect(teleported).toBeGreaterThan(5);       // 确实会触发
    expect(teleported).toBeLessThan(60);         // 概率量级合理（~4%）
    const boss = spawnEnemy(s, { row: 8 }); boss.isBoss = true;
    for (let i = 0; i < 200; i++) { boss.row = 8; s._hitEnemy(boss, 1, { skill: 'attack' }); }
    expect(boss.row).toBe(8);                    // BOSS 不被传送
  });
  it('instantKill：对精英无效（desc：精英/首领无效）', () => {
    const s = mkState([{ affixId: 'pants_instantkill', quality: 6, slot: 'pants' }]);
    const elite = spawnEnemy(s); elite.elite = true;
    for (let i = 0; i < 300; i++) { elite.alive = true; elite.hp = elite.maxHp; s._hitEnemy(elite, 1, { skill: 'attack' }); }
    expect(elite.alive).toBe(true);
  });
  it('extraPick：consumeExtraPick 每局一次，无词条返回 false', () => {
    expect(mkState([]).consumeExtraPick()).toBe(false);
    const s = mkState([{ affixId: 'helm_extra_pick', quality: 6, slot: 'helmet' }]);
    expect(s.consumeExtraPick()).toBe(true);
    expect(s.consumeExtraPick()).toBe(false);
  });
  it('wallBlock：格挡 N 次砸墙（不扣血）并反击击杀，用尽后恢复扣血（v9.62 驻墙战口径）', () => {
    const s = mkState([{ affixId: 'bracer_block', quality: 1, slot: 'bracers' }]); // 格挡 2 次
    const before = s.lives;
    for (let i = 0; i < 2; i++) {
      const e = spawnEnemy(s); e.reachedEnd = true; e.sieging = true; e.siegeTimer = 0.001;
      s.update(1 / 60);
      expect(e.alive).toBe(false);                // 反击击杀
    }
    expect(s.lives).toBe(before);                 // 格挡不扣血
    expect(s.events.filter(ev => ev.type === 'wallBlock').length).toBe(2);
    const e3 = spawnEnemy(s); e3.reachedEnd = true; e3.sieging = true; e3.siegeTimer = 0.001;
    s.update(1 / 60);
    expect(s.lives).toBe(before - 4);             // 第 3 次恢复扣血（hp 1e7 的怪砸墙 = 4）
  });
  it('debuffExtend：控制/燃烧持续时间 +50%（至尊）', () => {
    const bare = mkState([]); const e0 = spawnEnemy(bare);
    bare._applyEffect(e0, { type: 'stun', duration: 2 });
    expect(e0.stunTimer).toBe(2);
    const s = mkState([{ affixId: 'debuff_ext', quality: 6, slot: 'weapon' }]); const e1 = spawnEnemy(s);
    s._applyEffect(e1, { type: 'stun', duration: 2 });
    expect(e1.stunTimer).toBeCloseTo(3, 6);
    const e2 = spawnEnemy(s);
    s._applyEffect(e2, { type: 'burn', damage: 5, duration: 4 });
    expect(e2.dotEffects[0].duration).toBeCloseTo(6, 6);
  });
});

describe('v9.39 至尊质变词条', () => {
  it('empBurn：电磁穿刺命中 → 燃烧 5 秒', () => {
    const s = mkState([{ affixId: 'coat_empburn', quality: 6, slot: 'coat' }]);
    const e = spawnEnemy(s);
    s._onHitProcs(e, { skillId: 'empierce', element: 'electric', killed: false });
    expect(e.dotEffects.some(d => d._burn && d.duration === 5)).toBe(true);
  });
  it('iceRank：冰系命中 → 6 层冻伤，受伤 +30%', () => {
    const s = mkState([{ affixId: 'coat_icerank', quality: 6, slot: 'coat' }]);
    const e = spawnEnemy(s);
    s._onHitProcs(e, { skillId: 'dryice', element: 'ice', killed: false });
    expect(e.frostStacks).toBe(6);
    const e0 = spawnEnemy(s);
    const h0 = e0.hp; e0.takeDamage(1000); const d0 = h0 - e0.hp;
    const h1 = e.hp; e.takeDamage(1000); const d1 = h1 - e.hp;
    expect(d1 / d0).toBeCloseTo(1.3, 6);
  });
  it('thermBurnZone：温压弹命中 → 生成燃烧区域', () => {
    const s = mkState([{ affixId: 'shoes_therm_burnzone', quality: 5, slot: 'shoes' }]);
    const e = spawnEnemy(s);
    s._onHitProcs(e, { skillId: 'thermobaric', element: 'fire', killed: false });
    expect(s.groundZones.zones.length).toBe(1);
    expect(s.groundZones.zones[0].duration).toBe(5);
  });
  it('cycloneBurn：旋风命中燃烧目标 → 追加 4%/秒 最大生命 dot', () => {
    const s = mkState([{ affixId: 'pants_cyclone_burn', quality: 6, slot: 'pants' }]);
    const e = spawnEnemy(s);
    s._applyEffect(e, { type: 'burn', damage: 5, duration: 3 });
    const n0 = e.dotEffects.length;
    s._onHitProcs(e, { skillId: 'cyclone', element: 'wind', killed: false });
    expect(e.dotEffects.length).toBe(n0 + 1);
    expect(e.dotEffects[e.dotEffects.length - 1].damage).toBeCloseTo(e.maxHp * 0.04, 6);
  });
  it('airstrikeShock：电系施加感电；空投轰炸命中感电目标追加 8% 生命上限伤害', () => {
    const s = mkState([{ affixId: 'helm_airstrike_shock', quality: 5, slot: 'helmet' }]);
    const e = spawnEnemy(s);
    s._onHitProcs(e, { skillId: 'empierce', element: 'electric', killed: false });
    expect(e.shocked).toBe(true);
    const hpBefore = e.hp;
    s._onHitProcs(e, { skillId: 'airstrike', element: 'physical', killed: false });
    expect(hpBefore - e.hp).toBeCloseTo(e.maxHp * 0.08, 0);
  });
  it('icestormCd：冰暴命中 → 当前 CD 减 80%，每波仅一次', () => {
    const s = mkState([{ affixId: 'coat_icestorm_cd', quality: 5, slot: 'coat' }]);
    s.player.unlockSkill('icestorm');
    const sk = s.player.skills.find(x => x.id === 'icestorm');
    sk.currentCooldown = 5;
    const e = spawnEnemy(s);
    s._onHitProcs(e, { skillId: 'icestorm', element: 'ice', killed: false });
    expect(sk.currentCooldown).toBeCloseTo(1, 6);
    sk.currentCooldown = 5;
    s._onHitProcs(e, { skillId: 'icestorm', element: 'ice', killed: false });
    expect(sk.currentCooldown).toBe(5); // 同波不重复
  });
  it('thermBounce：温压弹命中 → 弹射一颗强化温压弹（_isProc 标记，不再二次弹射）', () => {
    const s = mkState([{ affixId: 'bracer_therm_bounce', quality: 6, slot: 'bracers' }]);
    s.player.unlockSkill('thermobaric');
    const e = spawnEnemy(s, { col: 4, row: 6 });
    spawnEnemy(s, { col: 5, row: 7 });
    const n0 = s.projectiles.length;
    s._onHitProcs(e, { skillId: 'thermobaric', element: 'fire', killed: false });
    expect(s.projectiles.length).toBe(n0 + 1);
    const child = s.projectiles[s.projectiles.length - 1];
    expect(child.skillId).toBe('thermobaric');
    expect(child._isProc).toBe(true);
    const n1 = s.projectiles.length;
    s._onHitProcs(e, { skillId: 'thermobaric', element: 'fire', killed: false, isProc: true });
    expect(s.projectiles.length).toBe(n1); // 弹射弹不再弹射
  });
});

describe('v9.39 弹道统一伤害入口（修复：弹道技能此前不吃宝石增伤）', () => {
  it('枪弹命中吃 eliteDamage（此前弹道路径绕过 _rollDamageWithCrit）', () => {
    const gem = [{ affixId: 'bracer_elite', quality: 6, slot: 'bracers' }];
    const s = mkState(gem);
    const e = spawnEnemy(s); e.elite = true;
    s.player.pendingStatMods.push({ id: 'nocrit', stat: 'critRate', type: 'add', value: -1 }); // 关暴击，隔离变量
    const stats = s.getResolvedStats();
    const base = 50;
    const before = e.hp;
    s._damageEnemy(e, stats.damage * stats.attackMult * base, { skillId: 'attack' });
    const dealt = before - e.hp;
    expect(dealt / (stats.damage * stats.attackMult * base)).toBeCloseTo(2.4, 2); // 至尊 bracer_elite +140% → ×2.4
  });
  it('弹道命中触发 instantKill 时产出 instakill 事件并计入击杀', () => {
    const s = mkState([{ affixId: 'pants_instantkill', quality: 6, slot: 'pants' }]);
    let ik = 0;
    for (let i = 0; i < 400; i++) {
      const e = spawnEnemy(s, { hp: 1e6 });
      s._damageEnemy(e, 10, { skillId: 'attack' });
      if (s.events.some(ev => ev.instakill)) ik++;
      s.enemies = []; s.events = [];
    }
    expect(ik).toBeGreaterThan(3); // 3% × 400 ≈ 12
  });
});

describe('v9.48 hit 事件携带 applied（实际扣血量，飘字用）', () => {
  it('_hitEnemy 返回 applied = 经护甲后的实际扣血，致死时 = 剩余血量', () => {
    const s = mkState();
    const e = spawnEnemy(s, { hp: 100 });
    e.armor = 3;
    const r = s._hitEnemy(e, 20, { skill: 'attack' });
    expect(r.killed).toBe(false);
    expect(r.applied).toBe(17); // 20 - 3 护甲
    expect(e.hp).toBe(83);
    const r2 = s._hitEnemy(e, 9999, { skill: 'attack' });
    expect(r2.killed).toBe(true);
    expect(r2.applied).toBe(83); // 致死一击只显示真正扣掉的血，不是 9999
  });

  it('_damageEnemy 的 hit 事件带 applied；致死一击仍推 hit 事件（killed=true）', () => {
    const s = mkState();
    s.player.pendingStatMods.push({ id: 'nocrit', stat: 'critRate', type: 'add', value: -1 });
    const e = spawnEnemy(s, { hp: 5 });
    e.armor = 2;
    s._damageEnemy(e, 10, { skillId: 'attack' });
    const hit = s.events.find(ev => ev.type === 'hit');
    expect(hit).toBeTruthy();          // 以前致死时事件仍在，但 UI 因 !alive 直接丢弃——现在 UI 不再丢弃
    expect(hit.killed).toBe(true);
    expect(hit.applied).toBe(5);       // 只剩 5 血，实际扣 5
    expect(hit.damage).toBeGreaterThan(5); // 理论伤害 > 实际扣血，UI 应显示 applied
  });

  it('闪避（missed）不推 hit 事件', () => {
    const s = mkState();
    const e = spawnEnemy(s, { hp: 100 });
    e.dodge = 1.0;
    s._damageEnemy(e, 10, { skillId: 'attack' });
    expect(s.events.some(ev => ev.type === 'hit')).toBe(false);
    expect(s.events.some(ev => ev.type === 'miss')).toBe(true);
  });
});
