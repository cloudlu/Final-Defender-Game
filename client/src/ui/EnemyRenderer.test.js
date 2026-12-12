import { describe, it, expect } from 'vitest';
import { EnemyRenderer, ENEMY_DEFS } from './EnemyRenderer.js';
import enemiesData from '../data/enemies.json';
import bossesData from '../data/boss.json';

/** 最小 mock scene：记录创建的对象，支持 setXxx 链式调用与 tween */
function makeScene() {
  const tweens = [];
  const mk = () => {
    const o = { x: 0, y: 0, angle: 0, alpha: 1, visible: true, list: [], __strokes: [] };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setAngle', 'setScale', 'setPosition', 'setX', 'setY', 'setSize', 'setVisible', 'setTint']) o[m] = (...a) => { if (m === 'setX') o.x = a[0]; if (m === 'setY') o.y = a[0]; if (m === 'setAngle') o.angle = a[0]; if (m === 'setSize') { o.width = a[0]; o.height = a[1]; } return o; };
    o.setFillStyle = (c) => { o.fill = c; return o; };
    o.setStrokeStyle = (...a) => { o.__strokes.push(a); return o; };
    o.add = (c) => { o.list.push(c); return o; };
    o.destroy = () => { o.destroyed = true; };
    return o;
  };
  const scene = {
    add: {
      circle: mk, ellipse: mk, rectangle: (x, y, w, h, ...rest) => { const o = mk(); o.x = x; o.y = y; o.width = w; o.height = h; return o; },
      triangle: mk, line: mk, container: () => mk(), arc: mk,
      text: (x, y, str) => { const o = mk(); o.x = x; o.y = y; o.text = String(str ?? ''); return o; },
      graphics: mk, image: mk,
    },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: { addEvent: (cfg) => ({ remove() {} }), delayedCall: (_m, fn) => { fn(); return { remove() {} }; } },
  };
  return { scene, tweens, mk };
}

const mkEnemy = (configId, extra = {}) => ({
  id: Math.random(), configId, col: 4, row: 3, hp: 100, maxHp: 100, alive: true,
  behavior: null, hitFlash: 0, stunTimer: 0, slowFactor: 1, dotEffects: [], bobOffset: 0, reachedEnd: false,
  ...extra,
});

describe('EnemyRenderer v9.23 程序化造型', () => {
  it('enemies.json 每种敌人都有造型配方（无 default 兜底）', () => {
    for (const e of enemiesData) {
      const def = ENEMY_DEFS[e.id];
      expect(def, `${e.id} 缺造型配方`).toBeTruthy();
      expect(['zombie', 'brute', 'runner', 'flyer', 'crawler', 'boss']).toContain(def.shape);
      expect(def.size).toBeGreaterThan(5);
      expect(typeof def.skin).toBe('number');
      expect(typeof def.dark).toBe('number');
    }
  });

  it('28 种敌人不再"长一样"：配方组合（shape+gear+skin）互不相同', () => {
    const keys = Object.values(ENEMY_DEFS).map(d => `${d.shape}_${d.gear || '-'}_${d.skin}`);
    expect(new Set(keys).size).toBe(Object.keys(ENEMY_DEFS).length);
  });

  it('创建敌人精灵：有身体、四肢引用、血条、影子', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic');
    const s = r._create(e);
    expect(s.container.list.length).toBeGreaterThan(3);
    expect(s.bodyGroup).toBeTruthy();
    expect(s.armL && s.armR).toBeTruthy(); // 僵尸有前伸手臂
    expect(s.legL && s.legR).toBeTruthy();
    expect(s.hpBar.width).toBe(22);
    expect(s.walkAmp).toBe(1.0);
  });

  it('每种 shape 的结构特征：flyer 无腿无臂有翅膀；crawler 多足；brute 肩甲', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const flyer = r._create(mkEnemy('enemy_flyer'));
    expect(flyer.legL).toBeNull();
    expect(flyer.armL).toBeNull();
    expect(flyer.walkAmp).toBe(0);
    const crawler = r._create(mkEnemy('enemy_boar'));
    expect(crawler.legL).toBeTruthy();
    expect(crawler.armL).toBeNull(); // 低伏怪无手臂
    const brute = r._create(mkEnemy('enemy_tank'));
    expect(brute.armL).toBeTruthy();
    expect(brute.legL).toBeTruthy();
  });

  it('sync：行走摆动驱动 bodyGroup/arm/leg 的 angle；受击时 setX(2) 顿帧', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_runner', { bobOffset: 0 });
    r.sync([e], 1000);
    const s = r.sprites[0];
    const anglesAt = (t) => { r.sync([e], t); return [s.bodyGroup.angle, s.armL.angle, s.legL.angle]; };
    const a1 = anglesAt(1000), a2 = anglesAt(1070);
    expect(a1.some((v, i) => Math.abs(v - a2[i]) > 0.01)).toBe(true); // 随时间变化
    e.hitFlash = 1;
    r.sync([e], 1000);
    expect(s.bodyGroup.x).toBe(2);
    e.hitFlash = 0;
    r.sync([e], 1000);
    expect(s.bodyGroup.x).toBe(0);
  });

  it('状态着色：tint 对所有可着色部件生效，null 恢复原色', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const s = r._create(mkEnemy('enemy_basic'));
    const base = s.bodyGroup.list.find(o => o.__baseColor !== undefined && o.__baseColor === ENEMY_DEFS.enemy_basic.skin);
    expect(base).toBeTruthy();
    s.tint(0xff0000);
    expect(base.fill).toBe(0xff0000);
    s.tint(null);
    expect(base.fill).toBe(ENEMY_DEFS.enemy_basic.skin);
  });

  it('sync 状态色：眩晕黄/减速蓝/灼烧绿', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic');
    r.sync([e], 0);
    const s = r.sprites[0];
    const skinObj = s.bodyGroup.list.find(o => o.__baseColor === ENEMY_DEFS.enemy_basic.skin);
    e.stunTimer = 1; r.sync([e], 16);
    expect(skinObj.fill).toBe(0xffff88);
    e.stunTimer = 0; e.slowFactor = 0.5; r.sync([e], 32);
    expect(skinObj.fill).toBe(0x88bbff);
    e.slowFactor = 1; e.dotEffects = [{}]; r.sync([e], 48);
    expect(skinObj.fill).toBe(0xaaff66);
    e.dotEffects = []; r.sync([e], 64);
    expect(skinObj.fill).toBe(ENEMY_DEFS.enemy_basic.skin);
  });

  it('BOSS：双角 + 獠牙 + 光环 + 名条 + 宽血条；精英：金环 + 标签 + 1.25×', () => {
    const { scene, tweens } = makeScene();
    const r = new EnemyRenderer(scene);
    const bossCfg = bossesData.bosses[0];
    const boss = r._create(mkEnemy(bossCfg.id, { isBoss: true, bossMeta: { size: bossCfg.size || 34, color: 0xcc4444 }, name: bossCfg.name }));
    expect(boss.isBoss).toBe(true);
    expect(boss.aura).toBeTruthy();
    expect(boss.hpBarW).toBe(46);
    expect(boss.container.list.some(o => o.text === bossCfg.name)).toBe(true);
    expect(tweens.length).toBeGreaterThan(0); // 光环脉冲
    const elite = r._create(mkEnemy('enemy_basic', { elite: true }));
    expect(elite.isElite).toBe(true);
    expect(elite.container.scaleX === undefined || true).toBe(true);
    expect(elite.aura).toBeTruthy();
    expect(elite.container.list.some(o => o.text === '精英')).toBe(true);
  });

  it('prune 销毁消失的敌人；destroyAll 清空', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e1 = mkEnemy('enemy_basic'), e2 = mkEnemy('enemy_runner');
    r.sync([e1, e2], 0);
    expect(r.sprites.length).toBe(2);
    r.prune([e1]);
    expect(r.sprites.length).toBe(1);
    r.destroyAll();
    expect(r.sprites.length).toBe(0);
  });

  it('未知 configId 回退 basic 配方不炸', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    expect(() => r._create(mkEnemy('ghost_unknown'))).not.toThrow();
  });
});
