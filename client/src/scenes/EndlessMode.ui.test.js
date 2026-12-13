import { describe, it, expect, vi } from 'vitest';

vi.mock('phaser', () => {
  class Scene { constructor(key) { this.sceneKey = key; } }
  return { default: { Scene }, Scene };
});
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
      rectangle: () => mkObj(),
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

  it('_showBriefing 剧情：保持章节前缀与波数', () => {
    const ctx = makeCtx();
    const s = attach(GameScene, ctx);
    s.isEndless = false;
    s.chapterManager = { chapterOf: () => ({ id: 4, name: '元素封锁', sub: 'x' }) };
    s._showBriefing({ levelId: 'S1-35', name: '废墟开垦', brief: 's', totalWaves: 6 });
    expect(allText(ctx.texts)).toContain('第 4 章 · 元素封锁 · 废墟开垦');
    expect(allText(ctx.texts)).toContain('共 6 波');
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
