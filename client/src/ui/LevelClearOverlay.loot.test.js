import { describe, it, expect, vi } from 'vitest';
import { LevelClearOverlay } from './LevelClearOverlay.js';

/**
 * v9.46 结算页掉落：分页 + 批量操作。
 * 此前 loot.slice(0,3)——每只怪 8% 掉装备，后期一关可掉几十件，标题写"逐件处理"却只列 3 件；
 * 且穿戴/分解按钮因 refId 反查失效而静默无效。本文件用 mock scene 真跑 build() 走通：
 * 分页翻页 / 单件穿戴分解 / 批量穿戴更强 / 批量分解白蓝 / 全入仓 / 已处理计数 / 全部处理完毕态。
 */

function makeScene() {
  const created = [];
  const mkObj = (kind) => {
    const o = { kind, x: 0, y: 0, text: '', list: [] };
    for (const m of ['setOrigin', 'setDepth', 'setStrokeStyle', 'setFillStyle', 'setInteractive', 'disableInteractive', 'setAlpha', 'setVisible', 'setScale']) o[m] = vi.fn(() => o);
    o.setText = vi.fn((t) => { o.text = t; return o; });
    o.on = vi.fn((evt, fn) => { (o.handlers ||= {})[evt] = fn; return o; });
    o.add = (...objs) => { o.list.push(...objs); return o; };
    // removeAll(true) 要真的让子对象从 created 里消失——否则重绘后测试会点到旧页的按钮
    o.removeAll = vi.fn(() => { for (const c of o.list) { const k = created.indexOf(c); if (k >= 0) created.splice(k, 1); c.dead = true; } o.list = []; });
    o.destroy = vi.fn(() => { o.dead = true; });
    created.push(o);
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    add: {
      text: (x, y, t, style) => { const o = mkObj('text'); o.x = x; o.y = y; o.text = t; o.style = style; return o; },
      rectangle: (x, y, w, h) => { const o = mkObj('rect'); o.x = x; o.y = y; o.w = w; o.h = h; return o; },
      container: () => mkObj('container'),
      graphics: () => { const o = mkObj('graphics'); for (const m of ['fillStyle', 'fillRoundedRect', 'lineStyle', 'strokeRoundedRect']) o[m] = vi.fn(() => o); return o; },
    },
    tweens: { add: vi.fn() },
  };
  return { scene, created };
}
const texts = (c) => c.filter(o => o.kind === 'text').map(o => o.text);
const header = (c) => c.find(o => o.kind === 'text' && o.text.startsWith('📦'));
const clickBtn = (created, label) => {
  const t = created.find(o => o.kind === 'text' && o.text === label);
  if (!t) throw new Error(`no button text "${label}"`);
  const r = created.find(o => o.kind === 'rect' && o.handlers?.pointerdown && o.x === t.x && o.y === t.y && o.w === 70);
  if (!r) throw new Error(`no rect for "${label}"`);
  r.handlers.pointerdown();
};

/** 37 件：部位轮换、品质轮换；uid 唯一 */
function makeLoot(n = 37) {
  const slots = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
  const qs = ['white', 'blue', 'purple', 'orange', 'white', 'green', 'blue'];
  return Array.from({ length: n }, (_, i) => ({
    id: `item_${i}`, name: `装备${i}`, uid: `e${i + 1}`, slot: slots[i % 6], quality: qs[i % 7], tier: 1 + (i % 3),
    desc: `伤害+${i}%  ⚡${10 + i}`, better: i % 3 === 0, compare: i % 3 === 0 ? 1 : -1, scrapOk: ['white', 'blue'].includes(qs[i % 7]),
  }));
}

function mk(loot = makeLoot(), result = {}) {
  const { scene, created } = makeScene();
  const calls = [];
  const ov = new LevelClearOverlay(scene, { levelName: 'S1-01', stars: 3, score: 100, loot, hasNext: true, ...result }, {
    onRetry: vi.fn(), onNext: vi.fn(), onMenu: vi.fn(),
    onLootResolve: (item, wear) => calls.push([item, wear]),
  });
  return { ov, created, calls, scene };
}

describe('LevelClearOverlay 掉落分页与批量操作（v9.46）', () => {
  it('37 件只渲染当前页 4 行；标题显示总数与页码', () => {
    const { created } = mk();
    expect(header(created).text).toContain('37 件');
    expect(header(created).text).toContain('已处理 0/37');
    expect(header(created).text).toContain('第 1/10 页');
    const rows = created.filter(o => o.kind === 'text' && o.text === '穿戴');
    expect(rows.length).toBe(4);
  });

  it('翻页：▶ 到第 2 页渲染下 4 件（旧页对象已清除），◀ 回第 1 页', () => {
    const loot = makeLoot(37);
    const { created, ov } = mk(loot);
    const arrow = (label) => created.filter(o => o.kind === 'text' && o.text === label && !o.dead).pop();
    const page1First = created.filter(o => o.kind === 'text' && o.text === '穿戴')[0];
    arrow('▶').handlers.pointerdown();
    expect(header(created).text).toContain('第 2/10 页');
    expect(created.filter(o => o.kind === 'text' && o.text === '穿戴').length).toBe(4);   // 旧页 4 个已清除，新页 4 个
    expect(page1First.dead).toBe(true);
    arrow('◀').handlers.pointerdown();
    expect(header(created).text).toContain('第 1/10 页');
    expect(ov._lootPage).toBe(0);
  });

  it('单件穿戴/分解：调 onLootResolve(item, true/false)，条目从待处理移除并重绘', () => {
    const { created, calls, ov } = mk();
    clickBtn(created, '穿戴');
    expect(calls.length).toBe(1);
    expect(calls[0][1]).toBe(true);
    expect(ov._pending.length).toBe(36);
    expect(header(created).text).toContain('已处理 1/37');
    clickBtn(created, '分解');
    expect(calls[1][1]).toBe(false);
    expect(ov._pending.length).toBe(35);
  });

  it('批量"穿戴更强"：只对 better=true 的条目调 wear=true，其余不动', () => {
    const loot = makeLoot(12);
    const { created, calls, ov } = mk(loot);
    const expectN = loot.filter(l => l.better).length;
    const btn = created.find(o => o.kind === 'text' && o.text.startsWith('⬆️ 穿戴更强'));
    expect(btn.text).toContain(`(${expectN})`);
    const r = created.find(o => o.kind === 'rect' && o.handlers?.pointerdown && o.x === btn.x && o.y === btn.y);
    r.handlers.pointerdown();
    expect(calls.length).toBe(expectN);
    expect(calls.every(([, w]) => w === true)).toBe(true);
    expect(ov._pending.every(l => !l.better)).toBe(true);
  });

  it('批量"分解白/蓝"：只对 scrapOk 条目调 wear=false；绿/紫/橙保留', () => {
    const loot = makeLoot(14);
    const { created, calls, ov } = mk(loot);
    const expectN = loot.filter(l => l.scrapOk).length;
    const btn = created.find(o => o.kind === 'text' && o.text.startsWith('♻️ 分解白/蓝'));
    expect(btn.text).toContain(`(${expectN})`);
    created.find(o => o.kind === 'rect' && o.handlers?.pointerdown && o.x === btn.x && o.y === btn.y).handlers.pointerdown();
    expect(calls.length).toBe(expectN);
    expect(calls.every(([, w]) => w === false)).toBe(true);
    expect(ov._pending.every(l => !l.scrapOk)).toBe(true);
    for (const q of ['green', 'purple', 'orange']) expect(ov._pending.some(l => l.quality === q), q).toBe(true);
  });

  it('"全入仓"：剩余全部以 keep 清掉待处理标记；显示"全部处理完毕"', () => {
    const { created, calls, ov } = mk(makeLoot(6));
    const btn = created.find(o => o.kind === 'text' && o.text === '➡ 全入仓');
    created.find(o => o.kind === 'rect' && o.handlers?.pointerdown && o.x === btn.x && o.y === btn.y).handlers.pointerdown();
    expect(calls.length).toBe(6);
    expect(calls.every(([, w]) => w === 'keep')).toBe(true);
    expect(ov._pending.length).toBe(0);
    expect(texts(created).some(t => t === '✓ 全部处理完毕')).toBe(true);
    expect(created.filter(o => o.kind === 'text' && o.text === '穿戴').length).toBe(0);
  });

  it('处理后页码钳到有效范围（末页只剩 1 条被处理 → 回退到前一页）', () => {
    const { ov, created } = mk(makeLoot(5)); // 2 页：4+1
    const next = created.filter(o => o.kind === 'text' && o.text === '▶').pop();
    next.handlers.pointerdown();            // 第 2 页（1 条）
    expect(header(created).text).toContain('第 2/2 页');
    clickBtn(created, '分解');              // 处理掉唯一一条
    expect(header(created).text).not.toContain('页'); // 只剩 1 页，不显示页码
    expect(ov._lootPage).toBe(0);
  });

  it('无掉落时不渲染掉落区；无 onLootResolve 时也不渲染', () => {
    const a = mk([]);
    expect(header(a.created)).toBeUndefined();
    const { scene, created } = makeScene();
    new LevelClearOverlay(scene, { levelName: 'x', stars: 1, loot: makeLoot(3) }, { onRetry: vi.fn(), onNext: vi.fn(), onMenu: vi.fn() });
    expect(header(created)).toBeUndefined();
  });

  it('底部按钮在掉落区之下（不重叠）：掉落区底 ≤ cy+295，按钮 y ≥ cy+318', () => {
    const { created } = mk(makeLoot(37));
    const btn = created.find(o => o.kind === 'text' && o.text === '🔁 再来一次');
    expect(btn.y).toBeGreaterThanOrEqual(480 + 318 - 22);
    // 翻页箭头（最后一页箭头 y）在按钮之上
    const arrows = created.filter(o => o.kind === 'text' && (o.text === '◀' || o.text === '▶'));
    for (const a of arrows) expect(a.y + 9).toBeLessThanOrEqual(btn.y - 22);
  });
});
