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
      text: (_x, _y, str) => { const o = mkObj(); o.text = String(str ?? ''); return o; },
      rectangle: () => mkObj(), container: () => mkObj(), graphics: () => mkObj(),
    },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: { addEvent: (cfg) => { events.push(cfg); return { remove: vi.fn() }; }, delayCall: vi.fn() },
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
