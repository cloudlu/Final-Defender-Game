import { describe, it, expect, vi } from 'vitest';
import { StoryOverlay } from './StoryOverlay.js';
import { StoryPanel } from './StoryPanel.js';
import { StoryLog } from '../engine/StoryLog.js';
import { audio } from './AudioSystem.js';

/** 最小 mock scene：记录 tween/time 事件，可控触发 */
function makeScene() {
  const tweens = [], events = [], inputHandlers = {};
  const mkObj = () => {
    const o = { handlers: {}, visible: true, alpha: 1, list: [], text: '', height: 40 };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setStrokeStyle', 'setInteractive', 'setPosition', 'setColor', 'setScale', 'setMask', 'setX']) o[m] = vi.fn(() => o);
    o.setY = vi.fn((v) => { o.y = v; return o; });
    o.on = vi.fn((evt, fn) => { (o.handlers[evt] ||= []).push(fn); return o; });
    o.setVisible = vi.fn((v) => { o.visible = v; return o; });
    o.setText = vi.fn((t) => { o.text = t; return o; });
    o.add = vi.fn((c) => { o.list.push(c); return o; });
    o.removeAll = vi.fn(() => { o.list = []; return o; });
    o.destroy = vi.fn();
    return o;
  };
  const mkMaskGraphics = () => {
    const o = mkObj();
    o.fillStyle = vi.fn(() => o);
    o.fillRect = vi.fn(() => o);
    o.createGeometryMask = vi.fn(() => ({ destroy: vi.fn() }));
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    input: { on: vi.fn((evt, fn) => { inputHandlers[evt] = fn; }), off: vi.fn() },
    make: { graphics: mkMaskGraphics },
    add: {
      text: (x, y, str, style) => { const o = mkObj(); o.x = x; o.y = y; o.text = String(str ?? ''); o.style = style; return o; },
      rectangle: (x, y, w, h) => { const o = mkObj(); o.x = x; o.y = y; o.width = w; o.height = h; return o; },
      container: () => mkObj(), graphics: mkMaskGraphics,
    },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: {
      addEvent: (cfg) => { events.push(cfg); return { remove: vi.fn() }; },
      // 真正执行回调（而非空 mock）：展开后"按真实文本高度重排"的路径才会被跑到。
      // 曾因 mock 写成 delayCall（Phaser 实为 delayedCall）而测试绿、线上炸
      delayedCall: (_ms, fn) => { fn(); return { remove: vi.fn() }; },
    },
  };
  return { scene, tweens, events, mkObj, inputHandlers };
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

  // v9.60 玩家："章节之间的过场剧情有时候没有办法完全显示"——中文无空格，基础 wordWrap 整段不换行
  it('正文按字断行（useAdvancedWrap）并居中，长文案不会横穿画布', () => {
    const { scene } = makeScene();
    const so = new StoryOverlay(scene, { ...entry, text: '【标题】' + '长'.repeat(80) }, vi.fn());
    expect(so.bodyText.style.wordWrap.useAdvancedWrap).toBe(true);
    expect(so.bodyText.style.wordWrap.width).toBe(540 - 90);
    expect(so.bodyText.style.align).toBe('center'); // 必须在样式外层；wordWrap.align 不被读取
  });

  // v9.61 旁白：打字节奏跟随语音时长，跳过/继续/销毁时停人声
  it('无旁白：1.6s 打完；有旁白：打字总时长跟随语音（不再文字先闪完、声音还在念）', () => {
    const { scene, tweens, events } = makeScene();
    const so = new StoryOverlay(scene, entry, vi.fn()); // chapterId 缺省 → 无旁白
    flush(tweens);
    const plain = events[0].delay * (events[0].repeat + 1);
    expect(plain).toBeGreaterThan(1400);
    expect(plain).toBeLessThanOrEqual(1700);

    const { scene: s2, tweens: t2, events: e2 } = makeScene();
    // 第 10 章原文 47 字、旁白约 10s：打字必须跟着语音走
    const sv = new StoryOverlay(s2, { ...entry, chapterId: 10, text: '【混沌之眼】' + '长'.repeat(46) }, vi.fn());
    expect(sv._voiceDur).toBeGreaterThan(5);
    flush(t2);
    const total = e2[0].delay * (e2[0].repeat + 1);
    expect(total).toBeGreaterThan(plain * 3); // 明显慢于纯文字
    expect(e2[0].delay).toBeLessThanOrEqual(400); // 但别慢成 PPT
    expect(audio._activeVoices.length).toBe(0); // 测试环境没有 AudioContext：静默不炸
  });

  it('跳过打字不停语音；点继续/销毁时停语音并恢复 BGM', () => {
    const { scene, tweens, events } = makeScene();
    const so = new StoryOverlay(scene, { ...entry, chapterId: 1 }, vi.fn());
    flush(tweens);
    events[0].callback();
    const stop = vi.spyOn(audio, 'stopVoice');
    so.container.list[0].handlers.pointerdown[0](); // 跳过打字：显示全文，语音继续
    expect(stop).not.toHaveBeenCalled();
    so.container.list[0].handlers.pointerdown[0](); // 继续 → 淡出开始前就停人声
    flush(tweens);                                  // 淡出结束 → destroy 再兜底一次（幂等）
    expect(stop.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(audio._activeVoices.length).toBe(0);
    const so2 = new StoryOverlay(scene, { ...entry, chapterId: 1 }, vi.fn());
    const n = stop.mock.calls.length;
    so2.destroy();
    expect(stop.mock.calls.length).toBe(n + 1);
    stop.mockRestore();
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
    bg.handlers.pointerup[0]();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // v9.59 玩家："剧情按钮点击后没有办法滚动看到最底下"（20 章 × 56px 远超一屏）
  it('内容超出视窗：可拖动/滚轮滚动，scrollTop 钳在 [0, maxScroll]，最后一章可达', () => {
    const { scene, inputHandlers } = makeScene();
    const log = new StoryLog({ cleared: {} }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    expect(panel._maxScroll).toBeGreaterThan(0);
    expect(typeof inputHandlers.pointermove).toBe('function');
    expect(typeof inputHandlers.wheel).toBe('function');
    const lastRow = panel.listLayer.list.filter(o => /^第\s*\d+章$/.test(String(o.text))).pop();
    const rowY0 = lastRow.y;
    // 视窗外（未滚动时最后一行在画布外面）
    expect(rowY0).toBeGreaterThan(panel.viewBottom);
    // 向上拖 300px → 内容上移
    inputHandlers.pointerdown({ y: 900 });
    inputHandlers.pointermove({ y: 600 });
    expect(panel.scrollTop).toBeGreaterThan(0);
    expect(panel.listLayer.setY).toHaveBeenCalledWith(-panel.scrollTop);
    // 拖过头 → 钳到 maxScroll（不会把内容拖出底部）
    inputHandlers.pointermove({ y: -100000 });
    expect(panel.scrollTop).toBe(panel._maxScroll);
    expect(rowY0 - panel._maxScroll).toBeLessThanOrEqual(panel.viewBottom); // 最后一章进入视窗
    // 往回拖到底 → 0
    inputHandlers.pointermove({ y: 100000 });
    expect(panel.scrollTop).toBe(0);
    inputHandlers.pointerup({});
    // 滚轮（视窗内）
    inputHandlers.wheel({ y: 500 }, [], 0, 300, 0);
    expect(panel.scrollTop).toBeGreaterThan(0);
    // 视窗外的滚轮不动（标题区）
    const before = panel.scrollTop;
    inputHandlers.wheel({ y: 60 }, [], 0, 300, 0);
    expect(panel.scrollTop).toBe(before);
  });

  it('拖动结束松手不展开条目；纯点击才展开', () => {
    const { scene, inputHandlers } = makeScene();
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    const row = panel.listLayer.list.find(o => o.handlers?.pointerup);
    expect(row).toBeTruthy();
    // 拖动中（场景 move 已置 _dragMoved）→ 行 pointerup 被忽略
    inputHandlers.pointerdown({ y: 900 });
    inputHandlers.pointermove({ y: 800 });
    expect(panel._dragMoved).toBe(true);
    row.handlers.pointerup[0]();
    expect(panel._expanded).toBeNull();
    // 松手复位后，点击可展开
    inputHandlers.pointerup({});
    expect(panel._dragMoved).toBe(false);
    row.handlers.pointerup[0]();
    expect(panel._expanded).not.toBeNull();
  });

  it('展开正文后内容变高：maxScroll 增大；收起后回落', () => {
    const { scene } = makeScene();
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    const before = panel._maxScroll;
    panel._toggle(0);
    expect(panel._maxScroll).toBeGreaterThan(before);
    panel._toggle(0);
    expect(panel._maxScroll).toBe(before);
  });

  it('close 解绑 pointer/wheel 监听并销毁容器', () => {
    const { scene } = makeScene();
    const log = new StoryLog({ cleared: {} }, {});
    const panel = new StoryPanel(scene, log, { onClose: vi.fn() });
    panel.close();
    for (const evt of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) {
      expect(scene.input.off).toHaveBeenCalledWith(evt, expect.any(Function));
    }
    expect(panel.container).toBeNull();
  });

  // v9.59 实机截图抓到：主菜单战力条 depth 801/802 压在"第 19 章"行上
  it('层级高于主菜单战力条（801/802），全屏阅读层不被压在行上', () => {
    const { scene } = makeScene();
    const panel = new StoryPanel(scene, new StoryLog({ cleared: {} }, {}), { onClose: vi.fn() });
    expect(panel.container.setDepth).toHaveBeenCalledWith(810);
  });

  // v9.60 实机截图：滚动条轨道从屏幕顶部伸到列表半截——rectangle 的 y 是中心，旧代码当顶边用
  it('滚动条轨道顶对齐到视窗内（不越过标题/底部），拇指随滚动位置移动', () => {
    const { scene, inputHandlers } = makeScene();
    const panel = new StoryPanel(scene, new StoryLog({ cleared: {} }, {}), { onClose: vi.fn() });
    const track = panel.scrollTrack;
    const thumb = panel.scrollThumb;
    expect(track.y - track.height / 2).toBe(panel.viewTop + 8);
    expect(track.y + track.height / 2).toBeLessThanOrEqual(panel.viewBottom);
    expect(thumb.y - thumb.height / 2).toBeGreaterThanOrEqual(panel.viewTop);
    const thumbTop0 = thumb.y;
    inputHandlers.wheel({ y: 500 }, [], 0, 600, 0);
    expect(panel.scrollTop).toBeGreaterThan(0);
    expect(panel.scrollThumb.y).toBeGreaterThan(thumbTop0);
    inputHandlers.wheel({ y: 500 }, [], 0, -100000, 0);
    expect(panel.scrollTop).toBe(0);
    expect(panel.scrollThumb.y - panel.scrollThumb.height / 2).toBeCloseTo(panel.viewTop + 8, 1);
  });

  it('拖滚动条拇指滚动内容；点轨道空白跳转（不算"点空白关闭"）', () => {
    const { scene, inputHandlers } = makeScene();
    const panel = new StoryPanel(scene, new StoryLog({ cleared: {} }, {}), { onClose: vi.fn() });
    const x = panel._barX;
    const thumbY = panel.scrollThumb.y;
    inputHandlers.pointerdown({ x, y: thumbY });
    expect(panel._thumbDrag).toBe(true);
    expect(panel._dragMoved).toBe(true); // 松手不能关面板
    inputHandlers.pointermove({ x, y: thumbY + 100 });
    expect(panel.scrollTop).toBeGreaterThan(0);
    inputHandlers.pointerup({ x, y: thumbY + 100 });
    expect(panel._thumbDrag).toBe(false);
    const before = panel.scrollTop;
    inputHandlers.pointerdown({ x, y: panel._trackTop + panel._trackH - 2 });
    expect(panel.scrollTop).toBeGreaterThan(before);
    inputHandlers.pointerup({ x, y: panel._trackTop + panel._trackH - 2 });
    // 轨道之外（条目区）的按下仍走拖动列表，不会误判为滚动条
    panel._setScroll(0);
    inputHandlers.pointerdown({ x: 100, y: 900 });
    expect(panel._thumbDrag).toBe(false);
    expect(panel._dragMoved).toBe(false);
    inputHandlers.pointerup({ x: 100, y: 900 });
  });
});
