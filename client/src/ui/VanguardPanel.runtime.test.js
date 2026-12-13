import { describe, it, expect, vi } from 'vitest';
import { VanguardPanel } from './VanguardPanel.js';

/**
 * v9.43 先锋官面板滚动 + 不截断（用户：装备显示不全，后面有…）。
 * 根因：面板固定高不可滚，靠截断硬塞——来源只显示前 6 类/每行硬截 44 字、穿戴件只取 2 条词条（彩装 4 条）。
 * 现在内容完整渲染进裁剪容器，可拖动/滚轮滚动。本文件用接近亮亮存档的数据（6 彩装 × 4 词条 + 6 类来源）验证。
 */

function makeScene() {
  const created = []; const handlers = {};
  const mkObj = (kind) => {
    const o = { kind, x: 0, y: 0, text: '', height: 14, list: [] };
    for (const m of ['setOrigin', 'setDepth', 'setStrokeStyle', 'setFillStyle', 'setInteractive', 'setPosition', 'disableInteractive', 'setVisible', 'setAlpha']) o[m] = vi.fn(() => o);
    o.setY = vi.fn((y) => { o.y = y; return o; });
    o.setX = vi.fn((x) => { o.x = x; return o; });
    o.add = (...objs) => { o.list.push(...objs); return o; };
    o.each = (fn) => o.list.forEach(fn);
    o.on = vi.fn((evt, fn) => { (o.handlers ||= {})[evt] = fn; return o; });
    o.destroy = vi.fn();
    o.setText = vi.fn((t) => { o.text = t; return o; });
    created.push(o);
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    add: {
      text: (x, y, t, style) => { const o = mkObj('text'); o.x = x; o.y = y; o.text = t; o.style = style; o.height = style?.wordWrap ? Math.ceil(t.length / 36) * 13 : 14; return o; },
      rectangle: (x, y, w, h) => { const o = mkObj('rect'); o.x = x; o.y = y; o.w = w; o.h = h; return o; },
      container: () => mkObj('container'),
      graphics: () => { const o = mkObj('graphics'); for (const m of ['fillStyle', 'fillRoundedRect', 'lineStyle', 'strokeRoundedRect']) o[m] = vi.fn(() => o); return o; },
    },
    input: { on: vi.fn((evt, fn) => { handlers[evt] = fn; }), off: vi.fn() },
    tweens: { add: vi.fn() },
  };
  return { scene, created, handlers };
}

const textsOf = (created) => created.filter(o => o.kind === 'text').map(o => o.text);

/** 模拟亮亮：6 件彩装各 4 条词条，来源 6 类且"装备"行 78 字 */
function richData() {
  const aff = (n) => Array.from({ length: 4 }, (_, i) => `暴击伤害+${(15 + n + i)}.${n}%`);
  const equipped = ['武器', '头盔', '衣服', '护臂', '腰饰', '鞋子'].map((s, i) => ({ slot: s, empty: false, quality: '彩', qColor: '#ff44dd', tier: 4, affixes: aff(i) }));
  const sources = [
    ...Array.from({ length: 6 }, (_, i) => ({ source: '装备', text: `暴击伤害+${16 + i}.${i}%` })),
    { source: '品质加成', text: '技能伤害+18%' },
    ...Array.from({ length: 4 }, (_, i) => ({ source: '全局强化', text: `攻击+${5 * (i + 1)}%` })),
    { source: '宝石', text: '攻击力+70' }, { source: '宝石套装', text: '全伤害+12%' }, { source: '佣兵被动', text: '攻击力+2090' },
  ];
  const stats = { damageMult: 2.9, msPerShot: 339, attackSpeed: 1.18, critRate: 0.93, critDamage: 2.79, gunMult: 1.5, goldBonus: 1.25, xpBonus: 1.3, survivor: 0, tags: {} };
  return { breakdown: { power: 4129, stats, sources }, equipped };
}

describe('VanguardPanel 滚动与不截断（v9.43）', () => {
  it('穿戴一览渲染全部 4 条词条（此前 slice(0,2) 只显示 2 条）', () => {
    const { scene, created } = makeScene();
    const { breakdown, equipped } = richData();
    new VanguardPanel(scene, breakdown, equipped, { onClose: vi.fn() });
    const t = textsOf(created);
    // 每件 4 条词条都在（武器件：15.0/16.0/17.0/18.0）
    for (const v of ['暴击伤害+15.0%', '暴击伤害+16.0%', '暴击伤害+17.0%', '暴击伤害+18.0%']) expect(t).toContain(v);
    for (const s of ['武器  彩4阶', '鞋子  彩4阶']) expect(t).toContain(s);
  });

  it('加成来源：全部 6 类都渲染，"装备"行不截断（无 …）', () => {
    const { scene, created } = makeScene();
    const { breakdown, equipped } = richData();
    new VanguardPanel(scene, breakdown, equipped, { onClose: vi.fn() });
    const t = textsOf(created);
    for (const s of ['装备', '品质加成', '全局强化', '宝石', '宝石套装', '佣兵被动']) expect(t).toContain(s);
    const equipRow = created.find(o => o.kind === 'text' && o.text.startsWith('暴击伤害+16.0% · 暴击伤害+17.1%'));
    expect(equipRow).toBeTruthy();
    expect(equipRow.text).not.toContain('…');
    expect(equipRow.text.split(' · ').length).toBe(6); // 6 条装备词条全在
    expect(t.some(x => x.startsWith('…其余'))).toBe(false); // 没有"其余 N 类来源"折叠
  });

  it('内容超出视窗时启用滚动：拖动改变 scroll.y，且被钳在 [0, maxScroll]', () => {
    const { scene, created, handlers } = makeScene();
    const { breakdown, equipped } = richData();
    const p = new VanguardPanel(scene, breakdown, equipped, { onClose: vi.fn() });
    const view = created.find(o => o.kind === 'rect' && o.handlers?.drag);
    expect(view).toBeTruthy();
    expect(p.scrollTop).toBe(0);
    const scrollC = p.scroll;
    const y0 = scrollC.y;
    // 向上拖 200px → 内容上移
    view.handlers.pointerdown({ y: 500 });
    view.handlers.drag({ y: 300 });
    expect(p.scrollTop).toBeGreaterThan(0);
    expect(scrollC.y).toBeLessThan(y0);
    // 拖过头 → 钳到 maxScroll
    view.handlers.drag({ y: -100000 });
    const atMax = p.scrollTop;
    view.handlers.drag({ y: 100000 });
    expect(p.scrollTop).toBe(0); // 往回拖到底钳到 0
    expect(atMax).toBeGreaterThan(0);
    view.handlers.pointerup();
    expect(p._isDragging()).toBe(false);
  });

  it('内容不超出视窗时不显示滚动条，拖动无效', () => {
    const { scene, created } = makeScene();
    const stats = { damageMult: 1, msPerShot: 400, attackSpeed: 1, critRate: 0.05, critDamage: 1.25, gunMult: 1, goldBonus: 1, xpBonus: 1, survivor: 0, tags: {} };
    const p = new VanguardPanel(scene, { power: 0, stats, sources: [] }, [], { onClose: vi.fn() });
    expect(p.scrollThumb).toBeUndefined();
    const view = created.find(o => o.kind === 'rect' && o.handlers?.drag);
    view.handlers.pointerdown({ y: 500 }); view.handlers.drag({ y: 100 });
    expect(p.scrollTop).toBe(0);
  });

  it('滚轮滚动', () => {
    const { scene, handlers } = makeScene();
    const { breakdown, equipped } = richData();
    const p = new VanguardPanel(scene, breakdown, equipped, { onClose: vi.fn() });
    expect(typeof handlers.wheel).toBe('function');
    handlers.wheel({}, [{}], 0, 300, 0);
    expect(p.scrollTop).toBeGreaterThan(0);
  });

  it('点滚动区不关闭面板；点背景关闭', () => {
    const { scene, created } = makeScene();
    const { breakdown, equipped } = richData();
    const onClose = vi.fn();
    const p = new VanguardPanel(scene, breakdown, equipped, { onClose });
    const bg = created.find(o => o.kind === 'rect' && o.w === 540); // 全屏背景
    const view = created.find(o => o.kind === 'rect' && o.handlers?.drag);
    view.handlers.pointerdown({ y: 500 });
    bg.handlers.pointerdown();
    expect(onClose).not.toHaveBeenCalled(); // 拖动中点背景不关
    view.handlers.pointerup();
    bg.handlers.pointerdown();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('destroy 解绑 wheel 监听', () => {
    const { scene } = makeScene();
    const { breakdown, equipped } = richData();
    const p = new VanguardPanel(scene, breakdown, equipped, { onClose: vi.fn() });
    p.destroy();
    expect(scene.input.off).toHaveBeenCalledWith('wheel', expect.any(Function));
    expect(p.container).toBeNull();
  });
});
