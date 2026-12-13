import { describe, it, expect } from 'vitest';
import { GameState } from './GameState.js';
import { Enemy } from './Enemy.js';
import { EquipmentForgeSystem, QUALITY_ORDER } from './EquipmentForgeSystem.js';
import enemiesData from '../data/enemies.json';
import balanceData from '../data/balance.json';

/**
 * v9.47 装备特殊词条接线回归。
 * 背景：装备词条池 14 条里 7 条是 type:'special'（六系元素 / 枪械 / 对负面怪 / 对高血怪）。
 * getEquippedModifiers 只跳过 gunDamage/instantKill/teleport 3 个，其余 special 被当普通词条推进
 * 管线——ModifierPipeline.resolve 只认 add/mul_pct/mul，special 被静默丢弃。
 * 且 getSpecials() 从未被 GameState 消费。表现为"合成出的高品装备战力涨了、实战没变"。
 */

const BASIC = enemiesData.find(c => c.id === 'enemy_basic');
const RT = { levelId: 'S1-01', stage: 1, enemyWaves: [['enemy_basic']], difficulty: 0.5, elite: false, wallHp: 20, totalWaves: 99 };

/** 造一件指定品质的装备并穿上；affixOverride 直接替换词条 */
function mkState(affixes, { slot = 'weapon', quality = 'rainbow', tier = 1 } = {}) {
  const fsave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} };
  const forge = new EquipmentForgeSystem([], fsave, balanceData);
  const entry = forge.generate({ slot, tier, quality, rngLike: { next: () => 0 } });
  entry.affixes = affixes;
  fsave.equipped[slot] = entry.uid;
  const s = new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: fsave.equipped });
  s.startWave();
  s.waveManager.spawnQueue.length = 0;
  return s;
}

function spawnEnemy(s, { hp = 1e7 } = {}) {
  const e = new Enemy(BASIC, 4, 5, hp / BASIC.hp);
  e.hp = e.maxHp = hp;
  s.enemies.push(e);
  return e;
}

const A = (stat, value) => ({ poolId: stat, name: stat, stat, type: 'special', value, pct: true, locked: false });

/** 对满血怪打 100 基伤，返回结算伤害 */
function dmg(s, e, opts = {}) {
  const stats = s.getResolvedStats();
  return s._rollDamageWithCrit(stats, 100, null, { enemy: e, ...opts }).damage;
}

/** 相对"同品质无词条装备"的倍率——剥掉底盘/品质技能加成，只看词条本身的乘区 */
function ratio(affixes, opts = {}, setup = null) {
  const bare = mkState([]);
  const eq = mkState(affixes);
  const e0 = spawnEnemy(bare), e1 = spawnEnemy(eq);
  if (setup) { setup(e0); setup(e1); }
  return dmg(eq, e1, opts) / dmg(bare, e0, opts);
}

describe('v9.47 装备 special 词条不再被管线静默丢弃', () => {
  const ELEMENTS = ['fire', 'ice', 'electric', 'wind', 'physical', 'energy'];
  for (const el of ELEMENTS) {
    it(`装备 element_${el} +20%：对应元素技能伤害 ×1.2，其他元素不涨`, () => {
      const bare = mkState([]);
      const eq = mkState([A(`element_${el}`, 20)]);
      const e0 = spawnEnemy(bare), e1 = spawnEnemy(eq);
      const other = ELEMENTS.find(x => x !== el);
      expect(dmg(eq, e1, { element: el }) / dmg(bare, e0, { element: el })).toBeCloseTo(1.2, 6);
      expect(dmg(eq, e1, { element: other })).toBe(dmg(bare, e0, { element: other }));
    });
  }

  it('装备 element_fire +20%：getSpecials 聚合到 elements.fire（与宝石同形，同乘区）', () => {
    const eq = mkState([A('element_fire', 20)]);
    eq.getResolvedStats();
    expect(eq.gemSpecials.elements.fire).toBe(20);
    expect(ratio([A('element_fire', 20)], { element: 'fire' })).toBeCloseTo(1.2, 6);
  });

  it('debuffTargetDamage：装备 +15% 对减速中的怪 ×1.15，无负面不加', () => {
    const slowed = e => { e.slowTimer = 2; e.slowFactor = 0.5; };
    expect(ratio([A('debuffTargetDamage', 15)])).toBe(1);
    expect(ratio([A('debuffTargetDamage', 15)], {}, slowed)).toBeCloseTo(1.15, 6);
  });

  it('highHpTargetDamage：装备 +25% 对 >70% 血怪 ×1.25，残血不加', () => {
    expect(ratio([A('highHpTargetDamage', 25)])).toBeCloseTo(1.25, 6);
    expect(ratio([A('highHpTargetDamage', 25)], {}, e => { e.hp = e.maxHp * 0.5; })).toBe(1);
  });

  it('gunDamage：装备 +10% 枪械伤害进入枪械乘区（getBonusBreakdown 的 gunMult 同源）', () => {
    const mk = (affixes) => { const s = mkState(affixes); s.getResolvedStats(); return s; };
    expect(mk([A('gunDamage', 10)]).gemSpecials.gunDamage).toBe(10);
    expect(mk([]).gemSpecials.gunDamage).toBe(0);
    expect(mk([A('gunDamage', 10)]).getBonusBreakdown().stats.gunMult).toBeCloseTo(1.1, 6);
  });

  it('先锋官面板"加成来源"能看到装备 special 词条（百分数口径，不是 /100 的小数）', () => {
    const s = mkState([A('element_fire', 20), A('debuffTargetDamage', 15)]);
    const texts = s.getBonusBreakdown().sources.filter(x => x.source === '装备').map(x => x.text);
    expect(texts.some(t => t === '火系伤害 +20%')).toBe(true);
    expect(texts.some(t => t === '对负面怪伤害 +15%')).toBe(true);
    // 不再出现旧的错误显示（special 被当 flat：value/100 → "+0.2"）
    expect(texts.some(t => t.includes('+0.2'))).toBe(false);
  });

  it('合成链路端到端：3 白→1 绿穿上后，基础攻击与品质技能加成都进入战斗', () => {
    const fsave = { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} };
    const forge = new EquipmentForgeSystem([], fsave, balanceData);
    const rng = { next: () => 0 };
    const [a, b, c] = [1, 2, 3].map(t => forge.generate({ slot: 'weapon', tier: t, quality: 'white', rngLike: rng }));
    // 基准：穿 3 阶白装（tier3×10 + white×0 = 30 攻）
    const mk = () => new GameState(enemiesData, balanceData, [], RT, { rngSeed: 1, forgeSystem: forge, equippedMap: fsave.equipped }).getResolvedStats();
    fsave.equipped.weapon = c.uid;
    const before = mk();
    // 合成会拒绝穿戴件（引擎既有保护）——先卸下
    delete fsave.equipped.weapon;
    const r = forge.combine([a.uid, b.uid, c.uid]);
    expect(r.success).toBe(true);
    // 剥掉随机词条，只验确定性部分：底盘（品阶 3 保留 + 品质升绿）与品质技能加成
    r.item.affixes = [];
    fsave.equipped.weapon = r.item.uid;
    const after = mk();
    // 合成品阶保留 3、品质升绿：底盘 35 > 30 → attackMult 必涨；品质技能加成 0 → 3% → damage 必涨
    expect(after.attackMult).toBeGreaterThan(before.attackMult);
    expect(after.damage).toBeCloseTo(1.03, 6);
    expect(before.damage).toBe(1);
  });
});

describe('v9.47 getEquippedModifiers 不再把 special 词条推进管线', () => {
  it('管线 mods 里不出现任何 type=special 的装备词条', () => {
    const forge = new EquipmentForgeSystem([], { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} }, balanceData);
    const e = forge.generate({ slot: 'weapon', tier: 1, quality: 'rainbow', rngLike: { next: () => 0 } });
    e.affixes = [A('element_fire', 10), A('debuffTargetDamage', 10), A('highHpTargetDamage', 10), A('gunDamage', 10)];
    const mods = forge.getEquippedModifiers({ weapon: e.uid });
    expect(mods.filter(m => m.id.startsWith('affix_') && m.type === 'special')).toHaveLength(0);
    expect(mods.filter(m => m.id.startsWith('affix_'))).toHaveLength(0);
  });

  it('普通词条照常进管线（atk add / alldmg mul_pct）', () => {
    const forge = new EquipmentForgeSystem([], { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} }, balanceData);
    const e = forge.generate({ slot: 'weapon', tier: 1, quality: 'rainbow', rngLike: { next: () => 0 } });
    e.affixes = [
      { poolId: 'atk', name: '攻击力', stat: 'baseAttack', type: 'add', value: 10, pct: false, locked: false },
      { poolId: 'alldmg', name: '所有伤害', stat: 'damage', type: 'mul_pct', value: 8, pct: true, locked: false },
    ];
    const mods = forge.getEquippedModifiers({ weapon: e.uid });
    expect(mods.find(m => m.id.startsWith('affix_') && m.stat === 'baseAttack').value).toBe(10);
    expect(mods.find(m => m.id.startsWith('affix_') && m.stat === 'damage').value).toBeCloseTo(0.08, 6);
  });

  it('QUALITY_ORDER 与 ROLL_SLOTS 一致：彩装 4 条词条池里 special 占比高（本回归的动机）', () => {
    expect(QUALITY_ORDER.indexOf('rainbow')).toBe(6);
  });
});
