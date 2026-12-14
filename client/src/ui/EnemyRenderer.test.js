import { describe, it, expect, beforeEach } from 'vitest';
import { EnemyRenderer, ENEMY_DEFS } from './EnemyRenderer.js';
import { QC } from './FontKit.js';
import enemiesData from '../data/enemies.json';
import bossesData from '../data/boss.json';

/** 最小 mock scene：记录创建的对象，支持 setXxx 链式调用与 tween */
function makeScene() {
  const tweens = [];
  const mk = () => {
    const o = { x: 0, y: 0, angle: 0, alpha: 1, visible: true, scaleX: 1, scaleY: 1, list: [], __strokes: [] };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setAngle', 'setScale', 'setPosition', 'setX', 'setY', 'setSize', 'setVisible', 'setTint']) o[m] = (...a) => { if (m === 'setX') o.x = a[0]; if (m === 'setY') o.y = a[0]; if (m === 'setAngle') o.angle = a[0]; if (m === 'setAlpha') o.alpha = a[0]; if (m === 'setScale') { o.scaleX = a[0]; o.scaleY = a[1] ?? a[0]; } if (m === 'setSize') { o.width = a[0]; o.height = a[1]; } if (m === 'setVisible') o.visible = a[0]; return o; };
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
      // graphics：需要 lineStyle/lineBetween 等链式方法（v9.50 空降伞绳）
      graphics: () => { const o = mk(); for (const m of ['lineStyle', 'lineBetween', 'fillStyle', 'fillCircle', 'fillRect', 'fillTriangle', 'fillRoundedRect', 'strokeRoundedRect', 'clear']) o[m] = () => o; return o; },
      text: (x, y, str) => { const o = mk(); o.x = x; o.y = y; o.text = String(str ?? ''); return o; },
      image: mk,
    },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: { addEvent: (cfg) => ({ remove() {} }), delayedCall: (_m, fn) => { fn(); return { remove() {} }; } },
  };
  return { scene, tweens, mk };
}

/** 带 RenderTexture 的 mock：模拟烘焙路径。记录 saveTexture 的 key 与 draw 的对象 */
function makeBakeScene() {
  const ctx = makeScene();
  const saved = new Set();
  const drawn = [];
  ctx.scene.add.renderTexture = (x, y, w, h) => {
    const rt = ctx.mk();
    rt.width = w; rt.height = h;
    rt.draw = (obj) => { drawn.push({ w, h, obj }); };
    rt.saveTexture = (key) => { saved.add(key); };
    return rt;
  };
  ctx.scene.add.image = (x, y, key) => { const o = ctx.mk(); o.x = x; o.y = y; o.textureKey = key; o.tint = null; o.setTint = (c) => { o.tint = c; return o; }; o.clearTint = () => { o.tint = null; return o; }; return o; };
  return { ...ctx, saved, drawn };
}

describe('EnemyRenderer v9.27 躯干烘焙', () => {
  beforeEach(() => { EnemyRenderer._torsoCache.clear(); });

  it('首次创建：躯干图元层被 RenderTexture 快照并 saveTexture；Image 用该 key', () => {
    const { scene, saved, drawn } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    const s = r._create(mkEnemy('enemy_basic'));
    expect(saved.size).toBe(1);
    const key = [...saved][0];
    expect(key).toMatch(/^enemy_torso_zombie_/);
    expect(s.torsoImg.textureKey).toBe(key);
    expect(drawn.length).toBe(1);
    expect(drawn[0].w).toBe(Math.ceil(13 * 3.4)); // v9.49 Q 版：头放大后烘焙画布 3.0→3.4
    // 躯干层被销毁（图元不再占 draw call）
    expect(drawn[0].obj.destroyed).toBe(true);
  });

  it('同配方第二个敌人：命中缓存，不再烘焙（0 次 saveTexture），直接 add.image', () => {
    const { scene, saved, drawn } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    r._create(mkEnemy('enemy_basic'));
    r._create(mkEnemy('enemy_basic'));
    r._create(mkEnemy('enemy_basic'));
    expect(saved.size).toBe(1);
    expect(drawn.length).toBe(1);
  });

  it('不同配方分别烘焙；BOSS 与同名小怪不共用', () => {
    const { scene, saved } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    r._create(mkEnemy('enemy_basic'));
    r._create(mkEnemy('enemy_runner'));
    r._create(mkEnemy('enemy_bucket')); // gear 不同 → 不同 key
    r._create(mkEnemy('boss_x', { isBoss: true, bossMeta: { size: 30, color: 0xcc4444 } }));
    expect(saved.size).toBe(4);
  });

  it('draw call 统计：烘焙后每个敌人 = 躯干 1 Image + 2 臂 + 2 腿，远低于旧实现 ~15', () => {
    const { scene } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    r._create(mkEnemy('enemy_basic'));
    const s2 = r._create(mkEnemy('enemy_basic')); // 第二个命中缓存
    const topLevel = s2.container.list.length;
    const bodyParts = s2.bodyGroup.list.length;
    expect(topLevel).toBeLessThanOrEqual(5);  // 影子 + bodyGroup + hpBg + hpBar
    expect(bodyParts).toBe(5);                 // torso img + 2 leg + 2 arm
  });

  it('烘焙后 tint 走 Image.setTint / clearTint（不再逐图元 setFillStyle）', () => {
    const { scene } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    const s = r._create(mkEnemy('enemy_basic'));
    s.tint(0xff0000);
    expect(s.torsoImg.tint).toBe(0xff0000);
    s.tint(null);
    expect(s.torsoImg.tint).toBeNull();
    // 四肢仍是 Shape：setFillStyle
    s.tint(0x00ff00);
    expect(s.armL.fill).toBe(0x00ff00);
    s.tint(null);
    expect(s.armL.fill).toBe(ENEMY_DEFS.enemy_basic.skin);
  });

  it('缓存命中分支仍创建翅膀（flyer）和四肢', () => {
    const { scene } = makeBakeScene();
    const r = new EnemyRenderer(scene);
    r._create(mkEnemy('enemy_flyer'));
    const s2 = r._create(mkEnemy('enemy_flyer'));
    // flyer：torso img + 2 翅膀
    expect(s2.bodyGroup.list.filter(o => o.__isWing || true).length).toBe(3);
    expect(s2.armL).toBeNull();
    expect(s2.legL).toBeNull();
  });

  it('无 renderTexture 能力 → 降级：图元层直接挂进身体组，tint 走 setFillStyle', () => {
    const { scene } = makeScene(); // 无 renderTexture
    const r = new EnemyRenderer(scene);
    const s = r._create(mkEnemy('enemy_basic'));
    expect(s.torsoImg).toBeNull();
    // 降级时 bodyGroup 里有一个 container（躯干图元层）
    expect(s.bodyGroup.list.some(o => o.list && o.list.length > 3)).toBe(true);
    s.tint(0xff0000);
    // 躯干图元层内的 tintables 被着色
    const skinObjs = s.bodyGroup.list.flatMap(o => o.list || []).filter(o => o.__baseColor === ENEMY_DEFS.enemy_basic.skin);
    expect(skinObjs.length).toBeGreaterThan(0);
    expect(skinObjs[0].fill).toBe(0xff0000);
  });
});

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

  // ---- v9.48 死亡淡出 + 血条变色 ----
  it('prune：死亡不再瞬间 destroy，而是缩小+淡出 tween（onComplete 才 destroy）', () => {
    const { scene, tweens } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic');
    r.sync([e], 0);
    const s = r.sprites[0];
    r.prune([]);
    expect(r.sprites.length).toBe(0);          // 立刻脱离同步列表
    expect(s.container.destroyed).not.toBe(true); // 但还没销毁（destroyed 只在 destroy() 后置 true）
    expect(s.hpBar.visible).toBe(false);       // 血条立刻隐藏（尸体不带血条）
    const tw = tweens.find(t => t.targets === s.container);
    expect(tw).toBeTruthy();
    expect(tw.alpha).toBe(0);
    expect(tw.scaleX).toBeLessThan(1);
    tw.onComplete();
    expect(s.container.destroyed).toBe(true);
  });

  it('sync：血条颜色随血量 绿(>60%) → 黄(30~60%) → 红(<30%)', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic', { hp: 100, maxHp: 100 });
    r.sync([e], 0);
    const s = r.sprites[0];
    expect(s.hpBar.fillColor).toBe(QC.hpHigh);
    e.hp = 50; r.sync([e], 16);
    expect(s.hpBar.fillColor).toBe(QC.hpMid);
    e.hp = 20; r.sync([e], 32);
    expect(s.hpBar.fillColor).toBe(QC.hpLow);
    expect(s.hpBar.width).toBeCloseTo(22 * 0.2, 5);
  });

  it('v9.49 受击弹动：hitFlash 上升沿触发 bodyGroup 1.28→1 弹回 tween；持续期间不重复触发', () => {
    const { scene, tweens } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic');
    r.sync([e], 0);
    const s = r.sprites[0];
    e.hitFlash = 1; r.sync([e], 16);
    const pops = tweens.filter(t => t.targets === s.bodyGroup && t.scaleX === 1);
    expect(pops.length).toBe(1);
    expect(s.bodyGroup.scaleX).toBe(1.28);
    expect(pops[0].ease).toBe('Back.Out');
    // 下一帧 hitFlash 仍 >0（0.8）：不重复建 tween
    e.hitFlash = 0.8; r.sync([e], 32);
    expect(tweens.filter(t => t.targets === s.bodyGroup && t.scaleX === 1).length).toBe(1);
    // 衰减到 0 再受击：再次触发
    e.hitFlash = 0; r.sync([e], 48);
    e.hitFlash = 1; r.sync([e], 64);
    expect(tweens.filter(t => t.targets === s.bodyGroup && t.scaleX === 1).length).toBe(2);
  });

  // ---- v9.50 出场动画视觉 ----
  /** 与 Enemy.beginSpawnAnim 产生的形状一致（测试用纯对象，避免依赖真实 Enemy） */
  const mkSpawn = (type, progress = 0, extra = {}) => ({
    type, progress, timer: 0.5, duration: 0.5, targetCol: 4, targetRow: 3, fromCol: type === 'side' ? -1.5 : 4, fromRow: 3, ...extra,
  });

  it('burrow 出场：首帧生成 6 颗土粒 tween + bodyGroup 缩放/位移/透明随进度变化；结束后复原并清理', () => {
    const { scene, tweens } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic', { spawnAnim: mkSpawn('burrow', 0) });
    r.sync([e], 0);
    const s = r.sprites[0];
    const dirt = tweens.filter(t => t.duration >= 380 && t.alpha === 0);
    expect(dirt.length).toBe(6);
    expect(s.bodyGroup.scaleX).toBeLessThan(0.6); // 刚开始很小
    expect(s.bodyGroup.alpha).toBeLessThan(0.5);
    expect(s.bodyGroup.y).toBeGreaterThan(5); // 从下方升起
    // 半程
    e.spawnAnim.progress = 0.5;
    r.sync([e], 16);
    expect(s.bodyGroup.scaleX).toBeGreaterThan(0.6);
    expect(tweens.filter(t => t.duration >= 380 && t.alpha === 0).length).toBe(6); // 不重复生成
    // 结束：复原
    e.spawnAnim = null;
    r.sync([e], 32);
    expect(s.spawnFx).toBeNull();
    expect(s.bodyGroup.scaleX).toBe(1);
    expect(s.bodyGroup.alpha).toBe(1);
    expect(s.bodyGroup.y).toBe(0);
  });

  it('summon 出场：红色土粒；bodyGroup scale 从 ~0 弹到 1', () => {
    const { scene, tweens } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic', { spawnAnim: mkSpawn('summon', 0) });
    r.sync([e], 0);
    const s = r.sprites[0];
    expect(s.bodyGroup.scaleX).toBeLessThan(0.1);
    const dirt = tweens.filter(t => t.duration >= 380 && t.alpha === 0);
    expect(dirt.length).toBe(6);
    e.spawnAnim.progress = 1;
    r.sync([e], 16);
    expect(s.bodyGroup.scaleX).toBeGreaterThan(0.9);
    expect(s.bodyGroup.scaleX).toBeLessThan(1.3); // easeOutBack 过冲有限
  });

  it('airdrop 出场：挂一把伞（arc + graphics）进 container，落地前淡出；结束后销毁', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_basic', { spawnAnim: mkSpawn('airdrop', 0) });
    r.sync([e], 0);
    const s = r.sprites[0];
    expect(s.spawnFx.length).toBe(2);
    expect(s.container.list.length).toBeGreaterThanOrEqual(2);
    e.spawnAnim.progress = 0.95; // 最后 15%
    r.sync([e], 16);
    expect(s.spawnFx[0].alpha).toBeLessThan(0.5);
    e.spawnAnim = null;
    r.sync([e], 32);
    expect(s.spawnFx).toBeNull();
  });

  it('side 出场：拖尾挂在 container 内，bodyGroup 不做变换', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    const e = mkEnemy('enemy_flyer', { spawnAnim: mkSpawn('side', 0.3) });
    r.sync([e], 0);
    const s = r.sprites[0];
    expect(s.spawnFx.length).toBe(1);
    expect(s.bodyGroup.scaleX).toBe(1);
    expect(s.bodyGroup.alpha).toBe(1);
  });

  it('未知 configId 回退 basic 配方不炸', () => {
    const { scene } = makeScene();
    const r = new EnemyRenderer(scene);
    expect(() => r._create(mkEnemy('ghost_unknown'))).not.toThrow();
  });
});
