import { describe, it, expect } from 'vitest';
import { Enemy } from './Enemy.js';

const basicConfig = {
  id: 'enemy_basic',
  name: '基础僵尸',
  hp: 30,
  speed: 1.5,
  bounty: 5,
  armor: 0,
  behavior: null,
};

const tankConfig = {
  id: 'enemy_tank',
  name: '重装僵尸',
  hp: 200,
  speed: 0.8,
  bounty: 25,
  armor: 3,
  behavior: null,
};

describe('Enemy', () => {
  it('creates with correct stats', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    expect(e.hp).toBe(30);
    expect(e.maxHp).toBe(30);
    expect(e.speed).toBe(1.5);
    expect(e.alive).toBe(true);
    expect(e.col).toBe(5);
    expect(e.row).toBe(0);
  });

  it('scales with difficulty', () => {
    const e = new Enemy(basicConfig, 5, 0, 2.0);
    expect(e.hp).toBe(60);
    expect(e.maxHp).toBe(60);
  });

  it('moves toward wall (row increases)', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    const startRow = e.row;
    e.update(1.0);
    expect(e.row).toBeGreaterThan(startRow);
  });

  it('takes damage and dies', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    const killed = e.takeDamage(50);
    expect(killed).toBe(true);
    expect(e.alive).toBe(false);
  });

  it('armor reduces damage', () => {
    const e = new Enemy(tankConfig, 5, 0, 1.0);
    e.takeDamage(10);
    expect(e.hp).toBe(200 - 7); // 10 - 3 = 7
  });

  // ---- v9.48 实际扣血量（飘字显示真实扣血，而非理论伤害） ----
  it('lastDamageTaken = 经护甲后的实际扣血量', () => {
    const e = new Enemy(tankConfig, 5, 0, 1.0);
    e.takeDamage(10);
    expect(e.lastDamageTaken).toBe(7); // 不是 10，是扣掉护甲后的 7
    expect(e.hp).toBe(200 - e.lastDamageTaken);
  });

  it('lastDamageTaken：抗性/弱点计入实际扣血', () => {
    const cfg = { ...basicConfig, hp: 1000, resist: { fire: 0.5 }, weak: { ice: 1.0 } };
    const e = new Enemy(cfg, 5, 0, 1.0);
    e.takeDamage(100, 'fire');
    expect(e.lastDamageTaken).toBe(50); // 火抗 50% → 实际 50
    e.takeDamage(100, 'ice');
    expect(e.lastDamageTaken).toBe(200); // 冰弱 100% → 实际 200
  });

  it('lastDamageTaken：致死一击不超过剩余血量', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0); // 30 血
    const killed = e.takeDamage(9999);
    expect(killed).toBe(true);
    expect(e.lastDamageTaken).toBe(30); // 飘字不会显示 9999
  });

  it('lastDamageTaken：闪避/免疫时为 0（UI 据此不飘字）', () => {
    const dodgeCfg = { ...basicConfig, dodge: 1.0 }; // 100% 闪避
    const e = new Enemy(dodgeCfg, 5, 0, 1.0, { next: () => 0 });
    const killed = e.takeDamage(10, null, { next: () => 0 });
    expect(killed).toBe(false);
    expect(e.lastDamageTaken).toBe(0);
    const immune = new Enemy({ ...basicConfig, elementImmune: true }, 5, 0, 1.0);
    immune.takeDamage(10, 'fire');
    expect(immune.lastDamageTaken).toBe(0);
  });

  it('到达墙线进入驻扎：不再撞墙即死（v9.62 驻墙战），保持存活可被攻击', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    e.row = 12;
    e.update(0.1);
    expect(e.reachedEnd).toBe(true);
    expect(e.sieging).toBe(true); // 驻扎而非死亡
    expect(e.alive).toBe(true);
    expect(e.row).toBe(12);       // 钳在墙线不再前进
    // 入场一击与砸墙计时由 GameState 结算（唯一口径），Enemy 层只负责驻扎状态
  });

  it('slows with slow effect', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    e.slowFactor = 0.5;
    e.slowTimer = 2;
    e.update(1.0);
    expect(e.slowTimer).toBe(1);
  });

  it('stun prevents movement', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    e.stunTimer = 1;
    const startRow = e.row;
    e.update(0.5);
    expect(e.row).toBe(startRow);
  });

  it('takes DOT damage', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    e.dotEffects.push({ damage: 10, duration: 2 });
    e.update(1.0);
    expect(e.hp).toBe(20); // 30 - 10
  });

  it('returns null for no split config', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    expect(e.getSplitConfig()).toBeNull();
  });

  it('returns split config when set', () => {
    const splitEnemy = {
      ...basicConfig,
      behavior: { type: 'split', count: 2, enemyId: 'enemy_basic' },
    };
    const e = new Enemy(splitEnemy, 5, 0, 1.0);
    expect(e.getSplitConfig()).not.toBeNull();
    expect(e.getSplitConfig().count).toBe(2);
  });

  // ---- v9.50 出场动画（钻地/侧飞/空降/召唤） ----
  it('默认无出场动画：spawnDone=true，isTargetable=true', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    expect(e.spawnAnim).toBeNull();
    expect(e.spawnDone).toBe(true);
    expect(e.isTargetable()).toBe(true);
  });

  it('出场动画期间：不移动、不可攻击、不撞墙；结束后恢复', () => {
    const e = new Enemy(basicConfig, 5, 11.9, 1.0); // 紧贴城墙
    e.beginSpawnAnim('burrow');
    expect(e.isTargetable()).toBe(false);
    const r0 = e.row;
    e.update(0.3); // 半程
    expect(e.row).toBe(r0); // 不走 AI/移动
    expect(e.reachedEnd).toBe(false); // 不撞墙
    expect(e.spawnAnim.progress).toBeCloseTo(0.3 / 0.55, 3);
    e.update(0.3); // 结束
    expect(e.spawnAnim).toBeNull();
    expect(e.spawnDone).toBe(true);
    expect(e.isTargetable()).toBe(true);
    // 结束后正常移动
    e.update(0.1);
    expect(e.row).toBeGreaterThan(r0);
  });

  it('side：从屏幕外列飞到目标列（easeOutCubic）；row 不变', () => {
    const e = new Enemy(basicConfig, 5, 2, 1.0);
    e.beginSpawnAnim('side', { fromCol: -1.5 });
    expect(e.col).toBe(-1.5); // 起始在屏幕外
    expect(e.spawnAnim.targetCol).toBe(5);
    e.update(0.35); // 半程（duration 0.7）
    expect(e.col).toBeGreaterThan(0); // 已飞入屏幕
    expect(e.col).toBeLessThan(5);
    expect(e.row).toBe(2);
    e.update(0.35);
    expect(e.col).toBe(5);
    expect(e.spawnAnim).toBeNull();
  });

  it('side：默认起始侧按目标列推断（目标在左半 → 从左飞入）', () => {
    const e = new Enemy(basicConfig, 1, 2, 1.0);
    e.beginSpawnAnim('side');
    expect(e.col).toBe(-1.5);
    const e2 = new Enemy(basicConfig, 6, 2, 1.0);
    e2.beginSpawnAnim('side');
    expect(e2.col).toBeGreaterThan(7); // GRID.COLS + 0.5 = 8.5
  });

  it('airdrop：从目标行上方 2.2 格飘下，落地后 row 精确等于目标行', () => {
    const e = new Enemy(basicConfig, 5, 4, 1.0);
    e.beginSpawnAnim('airdrop');
    expect(e.row).toBeCloseTo(4 - 2.2, 5);
    e.update(0.45); // 半程
    expect(e.row).toBeGreaterThan(1.8);
    expect(e.row).toBeLessThan(4);
    e.update(0.45);
    expect(e.row).toBe(4);
    expect(e.spawnAnim).toBeNull();
  });

  it('自定义 duration 优先于默认表', () => {
    const e = new Enemy(basicConfig, 5, 0, 1.0);
    e.beginSpawnAnim('summon', { duration: 0.2 });
    e.update(0.1);
    expect(e.spawnAnim.progress).toBeCloseTo(0.5, 3);
    e.update(0.1);
    expect(e.spawnAnim).toBeNull();
  });
});
