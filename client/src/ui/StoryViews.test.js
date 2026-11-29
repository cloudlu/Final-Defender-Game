import { describe, it, expect, vi } from 'vitest';
import { StoryOverlay } from './StoryOverlay.js';
import { StoryPanel } from './StoryPanel.js';
import { StoryLog } from '../engine/StoryLog.js';

/** 最小 mock scene：记录 tween/time 事件，可控触发 */
function makeScene() {
  const tweens = [], events = [];
  const mkObj = () => {
    const o = { handlers: {}, visible: true, alpha: 1, list: [], text: '', height: 40 };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setStrokeStyle', 'setInteractive', 'setPosition', 'setColor', 'setScale']) o[m] = vi.fn(() => o);
    o.on = vi.fn((evt, fn) => { (o.handlers[evt] ||= []).push(fn); return o; });
    o.setVisible = vi.fn((v) => { o.visible = v; return o; });
    o.setText = vi.fn((t) => { o.text = t; return o; });
    o.add = vi.fn((c) => { o.list.push(c); return o; });
    o.removeAll = vi.fn(() => { o.list = []; return o; });
    o.destroy = vi.fn();
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    add: {
      text: (x, y, str) => { const o = mkObj(); o.x = x; o.y = y; o.text = String(str ?? ''); return o; },
      rectangle: (x, y, w, h) => { const o = mkObj(); o.x = x; o.y = y; o.width = w; o.height = h; return o; },
      container: () => mkObj(), graphics: () => mkObj(),
    },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: {
      addEvent: (cfg) => { events.push(cfg); return { remove: vi.fn() }; },
      // 真正执行回调（而非空 mock）：展开后"按真实文本高度重排"的路径才会被跑到。
      // 曾因 mock 写成 delayCall（Phaser 实为 delayedCall）而测试绿、线上炸
      delayedCall: (_ms, fn) => { fn(); return { remove: vi.fn() }; },
    },
  };
  return { scene, tweens, events, mkObj };
}

const flush = (arr) => { while (arr.length) arr.shift().onComplete?.(); };

describe('StoryOverlay', () => {
  const entry = { levelId: 'S1-10', text: '【跨海大桥】跨海大桥收复。', title: '跨海大桥', chapter: 'S1', index: 1, total: 12 };

  it('构造：黑幕 depth 660，正文去掉【标题】前缀，继续按钮初始隐藏', () => {
    const { scene, mkObj } = makeScene();
    const cont = vi.fn();
    const so = new StoryOverlay(scene, entry, cont);
    expect(so.container.setDepth).toHaveBeenCalledWith(660);
    expect(so._fullText).toBe('跨海大桥收复。');
    expect(so.btn.visible).toBe(false);
    expect(cont).not.toHaveBeenCalled();
  });

  it('入场 → 打字：逐字到全文后按钮出现', () => {
    const { scene, tweens, events } = makeScene();
    const so = new StoryOverlay(scene, entry, vi.fn());
    flush(tweens); // 黑幕淡入 → 标题 → 开始打字
    expect(events.length).toBe(1);
    const ev = events[0];
    expect(ev.repeat).toBe([...so._fullText].length - 1);
    for (let i = 0; i <= ev.repeat; i++) ev.callback();
    expect(so.bodyText.text).toBe('跨海大桥收复。');
    expect(so._typing).toBe(false);
    expect(so.btn.visible).toBe(true);
  });

  it('打字中点击黑幕 → 立即显示全文（不继续）；再点 → 继续', () => {
    const { scene, tweens, events } = makeScene();
    const cont = vi.fn();
    const so = new StoryOverlay(scene, entry, cont);
    flush(tweens);
    events[0].callback(); // 打了 1 个字
    const bg = so.container.list[0];
    bg.handlers.pointerdown[0]();
    expect(so.bodyText.text).toBe('跨海大桥收复。');
    expect(cont).not.toHaveBeenCalled(); // 第一次点只是跳过打字
    bg.handlers.pointerdown[0]();
    flush(tweens);
    expect(cont).toHaveBeenCalledTimes(1);
  });

  it('continue_ 幂等：多次点击只回调一次；打字未完成时不可继续', () => {
    const { scene, tweens, events } = makeScene();
    const cont = vi.fn();
    const so = new StoryOverlay(scene, entry, cont);
    so.continue_();
    expect(cont).not.toHaveBeenCalled(); // 入场动画中（打字未开始）
    // 入场动画期间盲点黑幕也不跳过
    so.container.list[0].handlers.pointerdown[0]();
    expect(cont).not.toHaveBeenCalled();
    flush(tweens);
    so.continue_(); // 打字中
    expect(cont).not.toHaveBeenCalled();
    for (let i = 0; i <= events[0].repeat; i++) events[0].callback();
    so.continue_(); so.continue_(); so.continue_();
    flush(tweens);
    expect(cont).toHaveBeenCalledTimes(1);
    expect(so.container).toBeNull(); // 已销毁
  });

  it('destroy 清理打字事件与容器', () => {
    const { scene, tweens, events } = makeScene();
    const so = new StoryOverlay(scene, entry, vi.fn());
    flush(tweens);
    const ev = so._typeEvent;
    so.destroy();
    expect(ev.remove).toHaveBeenCalled();
    expect(so.container).toBeNull();
  });
});

describe('StoryPanel', () => {
  it('渲染全部条目，未解锁灰显；展开/收起不抛错', () => {
    const { scene, mkObj } = makeScene();
    const log = new StoryLog({ cleared: { 'S1-10': true, 'S1-20': true } }, {});
    const onClose = vi.fn();
    const panel = new StoryPanel(scene, log, { onClose });
    expect(panel.listLayer.list.length).toBeGreaterThan(0);
    expect(() => panel._toggle(0)).not.toThrow();
    expect(panel._expanded).toBe(0);
    expect(() => panel._toggle(0)).not.toThrow();
    expect(panel._expanded).toBeNull();
  });

  it('展开：delayedCall 重排只触发一次（收敛，不无限递归）；使用的是 Phaser 正确方法名', () => {
    const { scene } = makeScene();
    let calls = 0;
    scene.time.delayedCall = (_ms, fn) => { calls++; fn(); return { remove: vi.fn() }; };
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    expect(calls).toBe(0);          // 初始渲染无展开，不重排
    panel._toggle(0);
    expect(calls).toBe(1);          // 首次测量高度变化 → 重排 1 次 → 第二次相等收敛
    expect(panel._expandedH).toBe(56); // 40(mock text height) + 16
    expect(panel.container).toBeTruthy();
  });

  it('scene.time 上没有 delayCall（错误名）——若产品代码误用会在此抛 TypeError', () => {
    const { scene } = makeScene();
    expect(typeof scene.time.delayedCall).toBe('function');
    expect(scene.time.delayCall).toBeUndefined();
  });

  it('展开第 0 条（S1-10）时下方行必须下移——_expanded=0 不可当 falsy', () => {
    const { scene } = makeScene();
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    panel._toggle(0); // 展开第一条（index 0）
    expect(panel._expanded).toBe(0);
    expect(panel._expandedH).toBe(56);
    const idTexts = panel.listLayer.list.filter(o => /^第\s*\d+章$/.test(String(o.text)));
    expect(idTexts.length).toBe(20); // 全部 20 章（未解锁灰显）
    expect(idTexts[0].text).toBe('第1章');
    expect(idTexts[1].text).toBe('第2章');
    // 第 1 行（第 2 章）的 y 必须 = startY(150) + rowH(56) + expandedH(56) = 262
    // bug 时（0 被当 falsy）y=206，与展开正文（从 184 起、高 40 → 底 224）重叠
    expect(idTexts[0].y).toBe(150);
    expect(idTexts[1].y).toBe(262);
    expect(idTexts[2].y).toBe(318); // 后续行同样后移
    const body = panel.listLayer.list.find(o => String(o.text).startsWith('跨海大桥收复'));
    expect(body.y).toBe(150 + 28 + 6);
    expect(body.y + 40).toBeLessThanOrEqual(262 - 24); // 正文底边不进入第 1 行矩形（顶 238）
  });

  it('展开非首条（index 1）时：第 0 行不动，第 2 行及之后下移', () => {
    const { scene } = makeScene();
    const log = new StoryLog({ cleared: { 'S1-10': true, 'S1-20': true } }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    panel._toggle(1);
    const idTexts = panel.listLayer.list.filter(o => /^第\s*\d+章$/.test(String(o.text)));
    expect(idTexts[0].y).toBe(150);
    expect(idTexts[1].y).toBe(206);
    expect(idTexts[2].y).toBe(318); // 第 1 行 + rowH(56) + expandedH(56)
    expect(idTexts[19].y - idTexts[2].y).toBe(17 * 56); // 之后均匀
  });

  it('点击空白关闭并回调 onClose', () => {
    const { scene } = makeScene();
    const log = new StoryLog({ cleared: {} }, {});
    const onClose = vi.fn();
    const panel = new StoryPanel(scene, log, { onClose });
    const bg = panel.container.list[0];
    bg.handlers.pointerdown[0]();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
