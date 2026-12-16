import { describe, it, expect, vi } from 'vitest';

vi.mock('phaser', () => {
  class Scene { constructor(key) { this.sceneKey = key; } }
  return { default: { Scene }, Scene };
});
// v9.52：拦截材料掉落，验证"荣誉制不 roll、剧情照常 roll"（vi.hoisted 保证 mock 工厂引用时已初始化）
const { waveDropSpy } = vi.hoisted(() => ({ waveDropSpy: vi.fn(() => ({ stones: 1, notes: 0, gem: false })) }));
vi.mock('../engine/WaveDrop.js', () => ({ rollWaveDrop: (...args) => waveDropSpy(...args) }));
globalThis.window = globalThis.window || { navigator: { userAgent: 'node' }, addEventListener() {} };
globalThis.document = globalThis.document || { querySelectorAll: () => [] };

const { GameScene } = await import('../scenes/GameScene.js');
const { MenuScene } = await import('../scenes/MenuScene.js');
import { EndlessComposer } from '../engine/EndlessComposer.js';

/**
 * v9.29 无尽模式 UI 接线。用最小 mock scene 走直达分支：无尽分支不炸 + 纪录提交 + 剧情分支零回归。
 */
function makeCtx() {
  const texts = [];
  const mkObj = () => {
    const o = { x: 0, y: 0, list: [], visible: true, active: true };
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setSize', 'setInteractive', 'setPosition', 'setTint', 'setBlendMode', 'setX', 'setY', 'setAngle', 'disableInteractive']) o[m] = () => o;
    o.on = (_evt, fn) => { (o.__h ||= []).push(fn); return o; };
    o.add = (c) => { o.list.push(c); return o; };
    o.destroy = () => {};
    return o;
  };
  const mkGraphics = () => {
    const o = mkObj();
    for (const m of ['fillStyle', 'lineStyle', 'fillRect', 'fillRoundedRect', 'strokeRoundedRect', 'fillCircle', 'strokeCircle', 'lineBetween', 'clear']) o[m] = () => o;
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960, shake() {}, flash() {} } },
    add: {
      text: (x, y, str) => { const o = mkObj(); o.x = x; o.y = y; o.text = String(str ?? ''); texts.push(o); return o; },
      circle: mkObj, ellipse: mkObj, triangle: mkObj, line: mkObj, arc: mkObj, container: mkObj, graphics: mkGraphics, image: mkObj, star: mkObj,
      rectangle: (x, y, w, h) => { const o = mkObj(); o.x = x; o.y = y; o.width = w; o.height = h; return o; },
    },
    tweens: { add: () => ({}) },
    time: { now: 0, delayedCall: (_m, fn) => ({ remove() {} }), addEvent: () => ({ remove() {} }) },
    registry: { _d: {}, get(k) { return this._d[k]; }, set(k, v) { this._d[k] = v; }, remove(k) { delete this._d[k]; } },
    _domCleanup() {}, _persistLevelSave() {}, _remoteSave() {},
    _persistGlobalSave() { this.persisted = (this.persisted || 0) + 1; },
  };
  return { scene, texts, mkObj };
}
/** 把 mock 字段挂到真实 Scene 实例上（保留原型方法——Object.assign 复制不了原型） */
function attach(Cls, ctx) {
  const s = new Cls();
  Object.assign(s, ctx.scene);
  return s;
}
const allText = (texts) => texts.map(t => t.text).join('|');

describe('GameScene 无尽接线', () => {
  it('_finalGameOver 无尽：提交纪录（首局新纪录）、"无尽终结"文案、无安慰金文案', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.globalUpgradeSystem = { save: { gold: 0 } };
    s.state = { gold: 100, score: 500, pendingLoot: [], waveManager: { currentWave: 17 }, resolveLoot() {} };
    s._finalGameOver();
    expect(EndlessComposer.getRecord(s.globalUpgradeSystem.save)).toBe(17);
    expect(allText(ctx.texts)).toContain('无尽终结');
    expect(allText(ctx.texts)).toContain('撑到第 17 波');
    expect(allText(ctx.texts)).toContain('新纪录');
    expect(allText(ctx.texts)).not.toContain('存入强化');
    expect(s.persisted).toBeGreaterThanOrEqual(1);
  });

  it('_finalGameOver 无尽：未破纪录显示差距', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.globalUpgradeSystem = { save: { gold: 0, endless: { endlessBestWave: 30 } } };
    s.state = { gold: 0, score: 0, pendingLoot: [], waveManager: { currentWave: 12 } };
    s._finalGameOver();
    expect(allText(ctx.texts)).toContain('历史最高 30 波');
    expect(allText(ctx.texts)).toContain('差 18 波');
    expect(allText(ctx.texts)).not.toContain('新纪录');
    expect(EndlessComposer.getRecord(s.globalUpgradeSystem.save)).toBe(30); // 不降
  });

  it('_finalGameOver 剧情模式零回归：不碰纪录、文案不变', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = false;
    s.globalUpgradeSystem = { save: { gold: 0 } };
    s.state = { gold: 100, score: 500, pendingLoot: [], waveManager: { currentWave: 3 }, resolveLoot() {} };
    s._finalGameOver();
    expect(s.globalUpgradeSystem.save.endless).toBeUndefined();
    expect(allText(ctx.texts)).toContain('城墙被攻破');
    expect(allText(ctx.texts)).toContain('30% 存入强化');
    expect(allText(ctx.texts)).not.toContain('无尽');
    expect(s.globalUpgradeSystem.save.gold).toBe(30); // 剧情：100×30% 安慰金照发
  });

  it('v9.52 荣誉制：无尽败局金币不进全局档（0 安慰金）、无"存入强化"文案', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.globalUpgradeSystem = { save: { gold: 1000 } };
    s.state = { gold: 5000, score: 500, pendingLoot: [], waveManager: { currentWave: 5 }, resolveLoot() {} };
    s._finalGameOver();
    expect(s.globalUpgradeSystem.save.gold).toBe(1000); // 一分不加
    expect(s.globalUpgradeSystem.save.diamond).toBeUndefined(); // 第 5 波没到首档
    expect(allText(ctx.texts)).not.toContain('存入强化');
    expect(allText(ctx.texts)).toContain('下一档里程碑：第 10 波'); // 提示下一档
    expect(EndlessComposer.getRecord(s.globalUpgradeSystem.save)).toBe(5);
  });

  it('v9.52 里程碑：撑到第 12 波 → 第 10 波档一次性入账并显示明细；再死不重复发', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.globalUpgradeSystem = { save: { gold: 0 } };
    s.state = { gold: 0, score: 0, pendingLoot: [], waveManager: { currentWave: 12 }, resolveLoot() {} };
    s._finalGameOver();
    expect(s.globalUpgradeSystem.save.diamond).toBe(500);
    expect(s.globalUpgradeSystem.save.equipment.forgeStones).toBe(10);
    expect(s.globalUpgradeSystem.save.endless.milestones).toEqual({ 10: true });
    expect(allText(ctx.texts)).toContain('里程碑奖励（已入账）');
    expect(allText(ctx.texts)).toContain('第 10 波：💎500 ⚒️锻造石×10');
    // 第二次死在第 12 波：不再发
    const ctx2 = makeCtx();
    const s2 = attach(GameScene, ctx2);
    s2.isEndless = true;
    s2.globalUpgradeSystem = s.globalUpgradeSystem;
    s2.state = { gold: 0, score: 0, pendingLoot: [], waveManager: { currentWave: 12 }, resolveLoot() {} };
    s2._finalGameOver();
    expect(s2.globalUpgradeSystem.save.diamond).toBe(500);
    expect(allText(ctx2.texts)).not.toContain('里程碑奖励（已入账）');
    expect(allText(ctx2.texts)).toContain('下一档里程碑：第 25 波');
  });

  it('v9.52 一次冲到第 60 波：10/25/50 三档一起发，并显示跳关统计', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.globalUpgradeSystem = { save: { gold: 0 } };
    s.state = { gold: 0, score: 0, pendingLoot: [], waveManager: { currentWave: 60, skippedWaves: 17 }, resolveLoot() {} };
    s._finalGameOver();
    expect(s.globalUpgradeSystem.save.diamond).toBe(3500);
    expect(s.globalUpgradeSystem.save.equipment.forgeStones).toBe(30);
    expect(s.globalUpgradeSystem.save.equipment.gunNotes).toBe(1);
    expect(allText(ctx.texts)).toContain('第 25 波：');
    expect(allText(ctx.texts)).toContain('第 50 波：');
    expect(allText(ctx.texts)).toContain('快速清波共跳过 17 波');
    expect(allText(ctx.texts)).toContain('新纪录');
  });

  it('v9.52 _showSkipBanner：跳过显示波数与下一波；BOSS 波前带提示；不跳时按原因解释', () => {
    const mk = () => { const ctx = makeCtx(); const s = attach(GameScene, ctx); s.state = { leakedThisWave: 0 }; s.endlessComposer = { isBossWave: (w) => w % 10 === 0 }; return { ctx, s }; };
    let { ctx, s } = mk();
    s._showSkipBanner(3, { skip: 3, nextWave: 7, seconds: 4.2, reason: null }, true);
    expect(allText(ctx.texts)).toContain('4.2s 清波 · 跳过 3 波');
    expect(allText(ctx.texts)).toContain('下一波：第 7 波');
    expect(allText(ctx.texts)).not.toContain('BOSS 来袭');
    ({ ctx, s } = mk());
    s._showSkipBanner(7, { skip: 2, nextWave: 10, seconds: 6, reason: null }, true);
    expect(allText(ctx.texts)).toContain('跳过 2 波');
    expect(allText(ctx.texts)).toContain('下一波：第 10 波 ☠️ BOSS 来袭');
    ({ ctx, s } = mk());
    s.state.leakedThisWave = 2;
    s._showSkipBanner(5, { skip: 0, nextWave: 6, seconds: 4, reason: 'leak', wantSkip: 3 }, false);
    expect(allText(ctx.texts)).toContain('漏怪 2 只 · 本波不跳关');
    expect(allText(ctx.texts)).toContain('本可跳 3 波，漏怪作废');
    ({ ctx, s } = mk());
    s._showSkipBanner(9, { skip: 0, nextWave: 10, seconds: 3, reason: 'boss', wantSkip: 3 }, false);
    expect(allText(ctx.texts)).toContain('下一波是 BOSS');
    expect(allText(ctx.texts)).toContain('第 10 波 BOSS 不可跳过');
    // slow：不弹（免刷屏）
    ({ ctx, s } = mk());
    const before = ctx.texts.length;
    s._showSkipBanner(4, { skip: 0, nextWave: 5, seconds: 40, reason: 'slow', wantSkip: 0 }, false);
    expect(ctx.texts.length).toBe(before);
  });

  it('v9.52 HudView 无尽实时计时：波中显示用时与档位，漏怪变红；剧情模式不显示', async () => {
    const texts = [];
    const mkText = () => { const o = { text: '', _c: '', setText(t) { this.text = t; return this; }, setColor(c) { this._c = c; return this; }, setOrigin() { return this; }, setDepth() { return this; }, setStrokeStyle() { return this; } }; texts.push(o); return o; };
    const mkScene = (state) => ({
      cameras: { main: { width: 540, height: 960 } },
      add: {
        text: mkText,
        // v9.54：HudView 构造时刷新特效档位按钮底色（_refreshFxBtn → setFillStyle）
        circle: () => ({ setDepth() { return this; }, setStrokeStyle() { return this; }, setFillStyle() { return this; }, setInteractive() { return this; }, on() {} }),
        rectangle: () => ({ setDepth() { return this; }, setStrokeStyle() { return this; }, setOrigin() { return this; }, setSize() {}, setFillStyle() {} }),
        graphics: () => new Proxy({}, { get: () => () => undefined }),
      },
    });
    const { HudView } = await import('../ui/HudView.js');
    const composer = { skipForWave: (w, t) => t < 10 ? { skip: 3, nextWave: w + 4, clamped: false } : t < 35 ? { skip: 1, nextWave: w + 2, clamped: false } : { skip: 0, nextWave: w + 1, clamped: false } };
    const state = { gold: 0, lives: 20, score: 0, wallHpMax: 20, waveCountdown: 0, composer, _waveClockStarted: true, waveElapsed: 4.25, leakedThisWave: 0, getWaveInfo: () => ({ wave: 3, active: true, remaining: 5 }), waveManager: {} };
    const hud = new HudView(mkScene(state), state);
    const timer = texts.find(t => t.text.startsWith('⏱'));
    expect(timer.text).toBe('⏱4.3s · 跳 3');
    expect(timer._c).toBe('#88ff88');
    state.waveElapsed = 25; hud.update();
    expect(timer.text).toBe('⏱25.0s · 跳 1');
    expect(timer._c).toBe('#ffdd66');
    state.leakedThisWave = 1; hud.update();
    expect(timer.text).toBe('⏱25.0s · 漏怪不跳');
    expect(timer._c).toBe('#ff6644');
    // 剧情模式（无 composer）：波中不显示
    state.composer = null; hud.update();
    expect(timer.text).toBe('');
    // 出怪前（_waveClockStarted=false）也不显示
    state.composer = composer; state._waveClockStarted = false; hud.update();
    expect(timer.text).toBe('');
  });

  it('v9.52 波次结算：荣誉制不 roll 材料掉落（锻造石零变化）；剧情照常 roll 入账', () => {
    // 最小 mock 走到 update 的 waveComplete 分支（跳过升级面板/覆盖层/渲染器）
    function mkScene(isHonor) {
      const ctx = makeCtx();
      const s = attach(GameScene, ctx);
      s.isEndless = isHonor;
      s.upgradeOverlay = { isVisible: () => false };
      s.state = {
        gameOver: false, levelCleared: false, pendingLevelUp: false, isHonor,
        gold: 0, score: 0, rng: { next: () => 0.01 }, pendingLoot: [], consumeEvents: () => [],
        xpOrbs: { orbs: [] }, balance: { waveDrops: {} },
        update: () => ({ type: 'waveComplete', wave: 1, goldBonus: 20, perfectWave: false, levelCleared: false, skip: null }),
      };
      s.forgeSystem = { save: { forgeStones: 5, gunNotes: 2 } };
      for (const k of ['enemyRenderer', 'xpOrbRenderer', 'effects', 'skillBar', 'world', 'hud', 'bossHpBar']) {
        s[k] = { sync() {}, prune() {}, update() {}, updatePlayer() {}, floatingText() {} };
      }
      s.renderProjectiles = () => {};
      s._playProjectileSounds = () => {};
      s.showWaveComplete = () => {};
      s.time = { now: 0, delayedCall: (_m, fn) => ({ remove() {} }) };
      s.update(0, 16);
      return s;
    }
    waveDropSpy.mockClear();
    const honor = mkScene(true);
    expect(waveDropSpy).not.toHaveBeenCalled();
    expect(honor.forgeSystem.save).toEqual({ forgeStones: 5, gunNotes: 2 });
    expect(honor.state.gold).toBe(20); // 局内金币仍加（HUD 数字，结算不入全局）

    const full = mkScene(false);
    expect(waveDropSpy).toHaveBeenCalledTimes(1);
    expect(full.forgeSystem.save.forgeStones).toBe(6); // 剧情：+1 入账
    expect(full.persisted).toBeGreaterThanOrEqual(1);
  });

  it('_showBriefing 无尽：无章节前缀、显示历史最高、不出现 Infinity', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = true;
    s.chapterManager = { chapterOf: () => ({ id: 1, name: 'x' }) };
    s.globalUpgradeSystem = { save: { endless: { endlessBestWave: 25 } } };
    s._showBriefing({ levelId: 'ENDLESS', name: '无尽模式', brief: '没有终点', totalWaves: Infinity });
    expect(allText(ctx.texts)).toContain('【无尽模式】');
    expect(allText(ctx.texts)).toContain('历史最高：第 25 波');
    expect(allText(ctx.texts)).not.toContain('第 1 章');
    expect(allText(ctx.texts)).not.toContain('Infinity');
  });

  it('_showBriefing 剧情：标题含第几章 + 第几关 + 波数', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = false;
    s.chapterManager = { chapterOf: () => ({ id: 4, name: '元素封锁', sub: 'x' }) };
    s._showBriefing({ levelId: 'S1-35', name: '废墟开垦', brief: 's', totalWaves: 6 });
    expect(allText(ctx.texts)).toContain('第 4 章 · 第 35 关 · 废墟开垦');
    expect(allText(ctx.texts)).toContain('共 6 波');
  });
});

/** v9.59 玩家："每关提示应该和技能选择一样弹出，最高优先级，玩家点击确认后才弹出技能选择" */
describe('GameScene 关卡简报阻塞（v9.59）', () => {
  function setup() {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = false;
    s.chapterManager = { chapterOf: () => ({ id: 1, name: 'x', sub: 'y' }) };
    s.globalUpgradeSystem = { save: {} };
    s.state = { gameOver: false, pendingLevelUp: false, update: vi.fn(() => ({ type: 'none' })) };
    s.upgradeOverlay = { isVisible: () => false, show: vi.fn() };
    s._showBriefing({ levelId: 'S1-01', name: 'n', brief: 'b', totalWaves: 5 });
    return { ctx, s };
  }

  it('简报开着 = 阻塞层：update 不推进战斗、战场点击被判为覆盖层', () => {
    const { s } = setup();
    expect(s._briefingOpen).toBe(true);
    expect(s._anyOverlayVisible()).toBe(true);
    s.update(0, 16);
    expect(s.state.update).not.toHaveBeenCalled();
    expect(s.state.pendingLevelUp).toBe(false);
  });

  it('点"开始战斗"才解除阻塞，并立刻弹首次三选一（不再有 2.6s 定时器）', () => {
    const { s } = setup();
    const btn = s._briefingStartBtn;
    expect(btn).toBeTruthy();
    btn.__h[0]();
    expect(s._briefingOpen).toBe(false);
    expect(s.briefingContainer).toBeNull();
    expect(s.state.pendingLevelUp).toBe(true);
    expect(s._anyOverlayVisible()).toBe(false);
    // 幂等：再点一次不炸、不重复改状态
    s.state.pendingLevelUp = false;
    expect(() => s._closeBriefing()).not.toThrow();
    expect(s.state.pendingLevelUp).toBe(false);
  });

  // v9.60 玩家："新弹窗应该出现在正中央……显示应该包含第几章第几关，而不是只有第几章"
  it('面板垂直居中、标题含章号与关号、开始/退出两个按钮都在', () => {
    const { ctx, s } = setup();
    const panel = s.briefingContainer.list.find(o => o.width === 500);
    expect(panel).toBeTruthy();
    expect(Math.abs(panel.y - 480)).toBeLessThanOrEqual(0.5); // 画布 960 的正中
    expect(allText(ctx.texts)).toContain('第 1 章 · 第 1 关');
    expect(s._briefingStartBtn).toBeTruthy();
    expect(s._briefingExitBtn).toBeTruthy();
    expect(allText(ctx.texts)).toContain('退出战斗');
  });

  it('点"退出战斗"直接回主菜单：不弹三选一', () => {
    const { s } = setup();
    const start = vi.fn();
    s.scene = { start };
    s._briefingExitBtn.__h[0]();
    expect(start).toHaveBeenCalledWith('MenuScene');
    expect(s._briefingOpen).toBe(false);
    expect(s.briefingContainer).toBeNull();
    expect(s.state.pendingLevelUp).toBe(false);
  });
});

describe('MenuScene 无尽入口', () => {
  function setup(cleared, endless) {
    const ctx = makeCtx();
    const s = attach(MenuScene, ctx);
    s.levelManager = { save: { cleared, stars: {} } };
    s.globalUpgrades = { save: { endless } };
    s.playerSlot = 1; s.playerId = 'u1';
    s.scene = { start: vi.fn() };
    s._flashLocked = vi.fn();
    const added = [];
    const root = { add: (o) => { added.push(o); } };
    s._renderEndlessEntry(root, 270);
    const zone = [...added].reverse().find(o => o && o.__h); // 最后一个带回调的可交互对象
    return { ...ctx, s, zone };
  }

  it('未通关 S1-20：锁定，文案含解锁条件，无"挑战"，点击不进场景', () => {
    const { s, texts, zone } = setup({ 'S1-10': true });
    expect(allText(texts)).toContain('解锁');
    expect(allText(texts)).toContain('S1-20');
    expect(allText(texts)).not.toContain('挑战');
    zone.__h[0]();
    expect(s.scene.start).not.toHaveBeenCalled();
    expect(s._flashLocked).toHaveBeenCalled();
  });

  it('已解锁：显示"挑战"+历史最高；点击设 endlessMode 并进 GameScene', () => {
    const { s, texts, zone } = setup({ 'S1-20': true }, { endlessBestWave: 42 });
    expect(allText(texts)).toContain('挑战');
    expect(allText(texts)).toContain('历史最高第 42 波');
    zone.__h[0]();
    expect(s.registry.get('endlessMode')).toBe(true);
    expect(s.registry.get('eliteMode')).toBe(false);
    expect(s.registry.get('globalSave')).toBe(s.globalUpgrades.save);
    expect(s.scene.start).toHaveBeenCalledWith('GameScene');
  });

  it('已解锁无纪录：显示 BOSS 提示而非"第 0 波"', () => {
    const { texts } = setup({ 'S1-20': true });
    expect(allText(texts)).not.toContain('第 0 波');
    expect(allText(texts)).toContain('每 10 波一个 BOSS');
  });
});
