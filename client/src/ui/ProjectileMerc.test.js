import { describe, it, expect } from 'vitest';
import { ProjectileRenderer, PROJ_STYLES, ENEMY_SHOT_STYLE } from './ProjectileRenderer.js';
import { MercRenderer, MERC_LOOKS } from './MercRenderer.js';
import { MERC_COLORS } from '../engine/MercenarySystem.js';
import { gridToPixel } from '../engine/GridConstants.js';
import mercData from '../data/mercenaries.json';

/** 最小 mock scene：记录所有创建/可见的对象，支持统计"当前可见"=活跃 sprite 数 */
function makeScene() {
  const created = [];
  const tweens = [];
  let now = 0;
  const mk = (kind) => (x = 0, y = 0, ...a) => {
    const o = {
      kind, x, y, alpha: 1, scaleX: 1, scaleY: 1, angle: 0, visible: true, destroyed: false, list: [],
      fill: a.find(v => typeof v === 'number') ?? 0,
    };
    for (const m of ['setDepth', 'setAlpha', 'setAngle', 'setScale', 'setOrigin', 'setPosition', 'setStrokeStyle', 'setRadius', 'setDisplaySize', 'setBlendMode', 'setVisible', 'setX', 'setY', 'setFillStyle']) o[m] = (...args) => {
      if (m === 'setAlpha') o.alpha = args[0];
      if (m === 'setAngle') o.angle = args[0];
      if (m === 'setScale') { o.scaleX = args[0]; o.scaleY = args[1] ?? args[0]; }
      if (m === 'setPosition' || m === 'setX' || m === 'setY') { if (m === 'setPosition') { o.x = args[0]; o.y = args[1]; } if (m === 'setX') o.x = args[0]; if (m === 'setY') o.y = args[0]; }
      if (m === 'setVisible') o.visible = args[0];
      if (m === 'setFillStyle') o.fill = args[0];
      return o;
    };
    o.add = (c) => { o.list.push(c); return o; };
    o.destroy = () => { o.destroyed = true; o.visible = false; };
    created.push(o);
    return o;
  };
  const scene = {
    add: { circle: mk('circle'), ellipse: mk('ellipse'), rectangle: mk('rectangle'), triangle: mk('triangle'), line: mk('line'), arc: mk('arc'), container: mk('container'), text: mk('text'), graphics: mk('graphics') },
    cameras: { main: { shake() {}, flash() {} } },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: { get now() { return now; }, addEvent: (cfg) => ({ cfg, remove() {} }), delayedCall: (_m, fn) => { fn(); return { remove() {} }; } },
    tick: (ms) => { now += ms; },
  };
  const visibleCount = () => created.filter(o => o.visible && !o.destroyed).length;
  return { scene, created, tweens, visibleCount };
}

const mkProj = (id, extra = {}) => ({
  id, skillId: 'attack', col: 3.5, row: 10, targetCol: 3.5, targetRow: 5, color: 0xffffff, size: 3,
  speed: 22, pierceLeft: 0, hitIds: new Set(), trail: [], alive: true, directional: false, dirX: 0, dirY: 0, ...extra,
});

describe('ProjectileRenderer（v9.24 持久化弹道）', () => {
  it('样式表：枪弹拉伸最长、炮弹拖尾最长、敌方弹独立色', () => {
    expect(PROJ_STYLES.attack.shape).toBe('bullet');
    expect(PROJ_STYLES.attack.stretch).toBeGreaterThan(PROJ_STYLES.thermobaric.stretch);
    expect(PROJ_STYLES.thermobaric.trailLen).toBeGreaterThan(PROJ_STYLES.attack.trailLen);
    expect(ENEMY_SHOT_STYLE.glow).toBe(0xff2266);
    expect(PROJ_STYLES.split.scale).toBeLessThan(1); // 分裂小弹更小
  });

  it('首个弹道创建：弹头 + 光晕 + N 段拖尾；同帧再 sync 不重复创建（持久化）', () => {
    const { scene, created } = makeScene();
    const r = new ProjectileRenderer(scene);
    const p = mkProj(1);
    r.sync([p]);
    const n = created.length;
    expect(n).toBe(1 + 1 + PROJ_STYLES.attack.trailLen);
    r.sync([p]); r.sync([p]);
    expect(created.length).toBe(n); // 关键：不再每帧 new
  });

  it('对象池复用：弹道消失后 sprite 回池，新弹道 0 新建；拖尾随历史点增多而展开', () => {
    const { scene, created, visibleCount } = makeScene();
    const r = new ProjectileRenderer(scene);
    const p1 = mkProj(1);
    // 走几帧让历史点足够采样出完整拖尾
    for (let i = 0; i < 12; i++) { p1.row -= 0.1; r.sync([p1]); }
    const n1 = created.length;
    expect(n1).toBe(1 + 1 + PROJ_STYLES.attack.trailLen);
    expect(visibleCount()).toBe(n1); // 完整拖尾全部可见
    r.sync([]); // 弹道消失
    expect(visibleCount()).toBe(0); // 全部隐藏回池
    expect(r.live.size).toBe(0);
    const p2 = mkProj(2);
    r.sync([p2]); // 新弹道：刚出生只有 1 个历史点 → head + glow + 1 段拖尾可见
    expect(created.length).toBe(n1); // 0 新建——全部从池里取
    expect(visibleCount()).toBe(3);
    for (let i = 0; i < 12; i++) { p2.row -= 0.1; r.sync([p2]); }
    expect(visibleCount()).toBe(n1); // 拖尾展开
    expect(r.live.size).toBe(1);
  });

  it('方向弹按 dirX/dirY 旋转弹头；追踪弹用历史位置推断方向', () => {
    const { scene } = makeScene();
    const r = new ProjectileRenderer(scene);
    // 方向弹：向右
    r.sync([mkProj(1, { directional: true, dirX: 1, dirY: 0 })]);
    const e = r.live.get('p1');
    expect(Math.round(e.head.angle)).toBe(0);
    // 追踪弹：先在 (3.5,10)，再移到 (3.5,9) → 方向向上 = -90°
    r.sync([]);
    const p = mkProj(2);
    r.sync([p]);
    p.row = 9;
    r.sync([p]);
    const e2 = r.live.get('p2');
    expect(Math.round(e2.head.angle)).toBe(-90);
  });

  it('技能弹用技能样式；分裂小弹用 split 样式；佣兵弹用弹道自带色', () => {
    const { scene } = makeScene();
    const r = new ProjectileRenderer(scene);
    expect(r._styleFor(mkProj(1, { skillId: 'thermobaric' })).shape).toBe('orb');
    expect(r._styleFor(mkProj(1, { skillId: 'dryice' })).shape).toBe('diamond');
    const split = r._styleFor(mkProj(1, { skillId: 'attack', splitGen: 1 }));
    expect(split.scale).toBe(0.6);
    const merc = r._styleFor(mkProj(1, { skillId: 'merc', color: 0xff5522 }));
    expect(merc.glow).toBe(0xff5522);
  });

  it('敌方弹独立 key 与深度，不与玩家弹冲突', () => {
    const { scene } = makeScene();
    const r = new ProjectileRenderer(scene);
    r.sync([mkProj(1)], [{ col: 2, row: 5, alive: true }]);
    expect(r.live.has('p1')).toBe(true);
    expect(r.live.has('e0')).toBe(true);
    expect(r.live.size).toBe(2);
    r.sync([mkProj(1)], []);
    expect(r.live.has('e0')).toBe(false);
  });

  it('dead 弹道不渲染；引擎 trail 存在时拖尾按 trail 采样', () => {
    const { scene } = makeScene();
    const r = new ProjectileRenderer(scene);
    r.sync([mkProj(1, { alive: false })]);
    expect(r.live.size).toBe(0);
    const p = mkProj(2, { trail: [{ col: 3.5, row: 10 }, { col: 3.5, row: 9.5 }] });
    r.sync([p]);
    const e = r.live.get('p2');
    expect(e.trailSegs[0].visible).toBe(true);
    const expectPos = gridToPixel(3.5, 9.5); // trail 最后一个点（离弹头最近）
    expect(e.trailSegs[0].x).toBeCloseTo(expectPos.x, 3);
    expect(e.trailSegs[0].y).toBeCloseTo(expectPos.y, 3);
  });

  it('destroy 清理全部', () => {
    const { scene, created } = makeScene();
    const r = new ProjectileRenderer(scene);
    r.sync([mkProj(1)]);
    r.sync([]);
    r.destroy();
    expect(created.every(o => o.destroyed)).toBe(true);
    expect(r.live.size).toBe(0);
  });

  it('性能保证：100 帧每帧 20 个全新 id 弹道，创建对象数恒定（池化）', () => {
    const { scene, created } = makeScene();
    const r = new ProjectileRenderer(scene);
    let nextId = 1;
    for (let f = 0; f < 100; f++) {
      scene.tick(16);
      const ps = Array.from({ length: 20 }, () => mkProj(nextId++)); // 每帧全是"新"id（最坏情况）
      r.sync(ps);
    }
    // 旧实现：100 帧 × 20 弹 × 2 对象 = 4000 次创建+销毁
    // 池化后（先回收再创建）：稳定在 20 组 × 9 = 180 个对象，反复复用
    expect(created.length).toBe(20 * (2 + PROJ_STYLES.attack.trailLen));
    expect(r.live.size).toBe(20);
  });

  it('弹头池按形状隔离：orb(circle) 与 bullet(rect) 不互换', () => {
    const { scene, created } = makeScene();
    const r = new ProjectileRenderer(scene);
    r.sync([mkProj(1, { skillId: 'thermobaric' })]); // orb → circle
    r.sync([]);
    r.sync([mkProj(2)]); // bullet → 必须新建 rect，不能把 circle 当 bullet
    const head = r.live.get('p2').head;
    expect(head.kind).toBe('rectangle');
    // 再来一个 orb：应复用之前回池的 circle
    r.sync([]);
    const n = created.length;
    r.sync([mkProj(3, { skillId: 'thermobaric' })]);
    expect(created.length).toBe(n); // 0 新建
    expect(r.live.get('p3').head.kind).toBe('circle');
  });

  describe('v9.28 巨大化视觉（回归：重构弹道渲染时 p.size 未使用，巨大化被动视觉完全丢失）', () => {
    const headScale = (r, key) => { const h = r.live.get(key).head; return [h.scaleX, h.scaleY]; };

    it('弹头/光晕/拖尾尺寸由 p.size 驱动：size 2（基准=无巨大化）→ scale 1；size 7（巨大化满级）→ 3.5×', () => {
      const { scene } = makeScene();
      const r = new ProjectileRenderer(scene);
      r.sync([mkProj(1, { size: 2 })]);
      const [w1, h1] = headScale(r, 'p1');
      const glow1 = r.live.get('p1').glow.__radius;
      const trail1 = r.live.get('p1').trailSegs[0].scaleX;
      r.sync([]);
      r.sync([mkProj(2, { size: 7 })]);
      const [w2, h2] = headScale(r, 'p2');
      expect(w2 / w1).toBeCloseTo(3.5, 2);
      expect(h2 / h1).toBeCloseTo(3.5, 2);
      expect(r.live.get('p2').glow.__radius).toBeCloseTo(glow1 * 3.5, 2);
      expect(r.live.get('p2').trailSegs[0].scaleX / trail1).toBeCloseTo(3.5, 2);
    });

    it('巨大化弹（sizeScale>1.15）：拖尾和光晕更亮（alpha 显著高于普通弹）', () => {
      const { scene } = makeScene();
      const r = new ProjectileRenderer(scene);
      const normal = mkProj(1, { size: 2 });
      for (let i = 0; i < 10; i++) { normal.row -= 0.1; r.sync([normal]); }
      const trailA = r.live.get('p1').trailSegs[0].alpha;
      const glowA = r.live.get('p1').glow.alpha;
      r.sync([]);
      const giant = mkProj(2, { size: 7 });
      for (let i = 0; i < 10; i++) { giant.row -= 0.1; r.sync([giant]); }
      expect(r.live.get('p2').trailSegs[0].alpha).toBeGreaterThan(trailA * 1.3);
      expect(r.live.get('p2').glow.alpha).toBeGreaterThan(glowA * 1.2);
    });

    it('分裂小弹（style.scale 0.6）与 size 叠乘；size 下限 0.5×', () => {
      const { scene } = makeScene();
      const r = new ProjectileRenderer(scene);
      r.sync([mkProj(1, { splitGen: 1, size: 1.5 })]);
      const [w] = headScale(r, 'p1');
      expect(w).toBeCloseTo(PROJ_STYLES.split.scale * 0.75 * PROJ_STYLES.split.stretch, 2); // 0.6 × sizeScale(1.5/2=0.75) × 1.8
    });

    it('同一弹道 size 变化时实时跟随（不重建对象）', () => {
      const { scene, created } = makeScene();
      const r = new ProjectileRenderer(scene);
      const p = mkProj(1, { size: 2 });
      r.sync([p]);
      const n = created.length;
      p.size = 4;
      r.sync([p]);
      expect(created.length).toBe(n);
      expect(headScale(r, 'p1')[1]).toBeCloseTo(2, 2);
    });

    it('回归：默认弹（无巨大化 size=2）scale 必须恰好 1——此前基准错定为 3 且 size 公式含 damage，默认弹就满级大小', () => {
      const { scene } = makeScene();
      const r = new ProjectileRenderer(scene);
      r.sync([mkProj(1, { size: 2 })]);
      expect(headScale(r, 'p1')[0]).toBeCloseTo(PROJ_STYLES.attack.stretch, 3);
      expect(r.live.get('p1').glow.__radius).toBe(8);
    });

    it('引擎弹色（巨大化变色）覆盖光晕/拖尾色；白色=不覆盖', () => {
      const { scene } = makeScene();
      const r = new ProjectileRenderer(scene);
      const plain = r._styleFor(mkProj(1, { color: 0xffffff }));
      expect(plain.glow).toBe(PROJ_STYLES.attack.glow);
      const giant = r._styleFor(mkProj(1, { color: 0x88ffcc }));
      expect(giant.glow).toBe(0x88ffcc);
      expect(giant.trail).toBe(0x88ffcc);
    });
  });
});

describe('MercRenderer（v9.24 佣兵造型）', () => {
  it('每个佣兵都有造型配方且与 MERC_COLORS 一一对应', () => {
    for (const m of mercData.mercenaries) {
      expect(MERC_LOOKS[m.id], m.id).toBeTruthy();
      expect(MERC_COLORS[m.id], m.id).toBeTypeOf('number');
    }
    expect(Object.keys(MERC_LOOKS).length).toBe(mercData.mercenaries.length);
    // 武器或帽子组合互不相同（造型有辨识度）
    const keys = Object.values(MERC_LOOKS).map(l => `${l.weapon}_${l.hat}`);
    expect(new Set(keys).size).toBe(Object.keys(MERC_LOOKS).length);
  });

  it('build：每位佣兵一个容器，含身体/头/眼睛/帽子/武器；悬浮 tween', () => {
    const { scene, tweens } = makeScene();
    const r = new MercRenderer(scene);
    const deployed = mercData.mercenaries.slice(0, 2).map(cfg => ({ id: cfg.id, cfg, state: { quality: '精良' } }));
    r.build(deployed, { x: 270, y: 800 });
    expect(r.sprites.length).toBe(2);
    expect(r.sprites[0].root.list.length).toBeGreaterThanOrEqual(7); // 身体+臂章+头+2眼+帽+武器
    expect(r.sprites[0].root.x).toBe(230); // 左侧 -40
    expect(r.sprites[1].root.x).toBe(310); // 右侧 +40
    expect(tweens.filter(t => t.repeat === -1).length).toBe(2);
  });

  it('fireFeedback：身体脉冲 + 枪口闪光（会销毁）；无该位佣兵时不炸', () => {
    const { scene, tweens } = makeScene();
    const r = new MercRenderer(scene);
    r.build([{ id: 'merc_flame', cfg: {}, state: {} }], { x: 270, y: 800 });
    const before = tweens.length;
    r.fireFeedback(0);
    expect(tweens.length).toBe(before + 3); // 身体脉冲 + nozzle + 闪光
    expect(() => r.fireFeedback(1)).not.toThrow(); // 空位
  });

  it('build 两次（restart）不叠加；destroyAll 清空', () => {
    const { scene } = makeScene();
    const r = new MercRenderer(scene);
    r.build([{ id: 'merc_mg', cfg: {}, state: {} }], { x: 270, y: 800 });
    r.build([{ id: 'merc_mg', cfg: {}, state: {} }], { x: 270, y: 800 });
    expect(r.sprites.length).toBe(1);
    r.destroyAll();
    expect(r.sprites.length).toBe(0);
  });

  it('未知佣兵 id 回退默认造型不炸', () => {
    const { scene } = makeScene();
    const r = new MercRenderer(scene);
    expect(() => r.build([{ id: 'ghost', cfg: {}, state: {} }], { x: 0, y: 0 })).not.toThrow();
    expect(r.sprites.length).toBe(1);
  });
});
