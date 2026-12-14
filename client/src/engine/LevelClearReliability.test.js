import { describe, it, expect, vi, beforeEach } from 'vitest';

// Phaser 在模块加载时读 window 做 UA 检测；node 环境下 stub 掉，Scene 用最小基类替代
vi.mock('phaser', () => {
  class Scene { constructor(key) { this.sceneKey = key; } }
  return { default: { Scene }, Scene };
});
globalThis.window = globalThis.window || { navigator: { userAgent: 'node' }, addEventListener() {} };

const { GameScene } = await import('../scenes/GameScene.js');
import { GameState } from './GameState.js';
import enemiesData from '../data/enemies.json';
import balance from '../data/balance.json';

/**
 * 回归：通关后结算面板未弹出 → "不出怪也不结束"（levelCleared 关闭出波通道，HUD 倒计时冻结）。
 * 根因：结算只依赖一次 delayedCall(1200)，丢失即永久卡死；_clearedHandled 首行置位不可重试。
 */
function makeScene() {
  const timers = [];
  const s = new GameScene();
  s.time = { now: 0, delayedCall: (ms, fn) => { timers.push({ ms, fn, fired: false }); return { remove() {} }; }, addEvent: () => ({ remove() {} }) };
  s.tweens = { add: () => ({}) }; // 不同步触发 onComplete：过场停在"打开"态，便于验证守卫
  s.cameras = { main: { width: 540, height: 960, shake() {}, flash() {} } };
  const mkObj = () => {
    const o = {};
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setSize', 'setInteractive', 'disableInteractive', 'setPosition', 'setRadius', 'fillStyle', 'fillRoundedRect', 'lineStyle', 'strokeRoundedRect', 'clear', 'lineBetween', 'on', 'setText']) o[m] = () => o;
    o.add = (c) => { o.list.push(c); return o; }; // container.add 入 list（StoryOverlay 读 list[0]）
    o.destroy = () => {}; o.list = []; o.visible = true; o.text = '';
    return o;
  };
  s.add = { text: () => mkObj(), circle: () => mkObj(), graphics: () => mkObj(), container: () => mkObj(), rectangle: () => mkObj(), star: () => mkObj() };
  s.upgradeOverlay = { isVisible: () => false, show() {}, hide() {} };
  s.effects = new Proxy({}, { get: () => () => ({}) });
  s.skillBar = { update() {}, rebuild() {} };
  s.world = { updatePlayer() {} };
  s.hud = { update() {} };
  s.bossHpBar = { update() {} };
  s.enemyRenderer = { sync() {}, prune() {} };
  s.xpOrbRenderer = { sync() {} };
  s.levelRuntime = { levelId: 'T', name: 'T', elite: false, totalWaves: 1, density: 1, brief: '', enemyWaves: [['enemy_basic']], difficulty: 1, wallHp: 20 };
  s.levelManager = { save: { cleared: {}, stars: {} }, levels: [{ id: 'T' }, { id: 'T2' }], completeLevel: vi.fn(() => ({ stars: 3, newRecord: true })), getLevel: (id) => id ? ({ id }) : null };
  s.globalUpgradeSystem = { save: { gold: 0, diamond: 0, forgeStones: 0, gunNotes: 0 } };
  s.forgeSystem = { save: { inventory: [] } };
  s.persisted = 0;
  s._persistLevelSave = () => {};
  s._persistGlobalSave = () => { s.persisted++; };
  s._remoteSave = () => {};
  s.registry = { get: () => null, set: () => {} };
  s.routeEvents = () => {};
  s.renderProjectiles = () => {};
  s.overlayCount = 0;
  s._overlayJustOpenedAt = 0;
  s._lastProjectileCount = 0;
  s._clearedRewarded = false;
  s._clearedHandled = false;
  s._clearPendingSince = null;
  s._storyShowing = false;
  return { s, timers, mkObj };
}

/** 快进到通关帧（返回该帧 update 结果），期间自动选升级 */
function runToCleared(s, pendingHandler = () => {}) {
  const rt = s.levelRuntime;
  s.state = new GameState(enemiesData, balance, [], rt, { rngSeed: 1 });
  s.state.debugDmgMult = 1000;
  s.state.startWave();
  for (let f = 0; f < 30 * 120; f++) {
    s.time.now += 1000 / 30;
    s.update(s.time.now, 1000 / 30);
    pendingHandler();
    if (s.state.levelCleared) return;
    if (s.state.pendingLevelUp) { const o = s.state.getUpgradeOptions(3); if (o.length) s.state.applyUpgrade(o[0]); else s.state.pendingLevelUp = false; }
  }
  throw new Error('did not reach levelCleared');
}

describe('通关结算可靠性', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('通关帧注册 1200ms 结算 timer，正常触发后只结算一次', () => {
    const { s, timers } = makeScene();
    runToCleared(s);
    const t = timers.find(x => x.ms === 1200);
    expect(t).toBeTruthy();
    expect(s._clearedHandled).toBe(false);
    t.fn();
    expect(s._clearedHandled).toBe(true);
    const goldAfter = s.globalUpgradeSystem.save.gold;
    t.fn(); // 重复触发不得重复发奖
    expect(s.globalUpgradeSystem.save.gold).toBe(goldAfter);
    expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
  });

  it('timer 丢失（永不触发）→ update 自愈在 1.5s 后强制结算', () => {
    const { s, timers } = makeScene();
    runToCleared(s);
    expect(timers.some(x => x.ms === 1200)).toBe(true);
    // 模拟 Clock 停摆：不触发任何 timer，继续推进 update
    for (let f = 0; f < 30 * 3; f++) { s.time.now += 1000 / 30; s.update(s.time.now, 1000 / 30); }
    expect(s._clearedHandled).toBe(true);
    expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
  });

  it('升级面板抢占期间（update 提前 return）自愈仍生效', () => {
    const { s } = makeScene();
    runToCleared(s);
    // 通关后 XP 球吸收触发 pendingLevelUp → 升级面板显示（模拟 visible 持续为 true）
    s.upgradeOverlay.isVisible = () => true;
    for (let f = 0; f < 30 * 3; f++) { s.time.now += 1000 / 30; s.update(s.time.now, 1000 / 30); }
    expect(s._clearedHandled).toBe(true);
  });

  it('UI 创建抛异常 → 不置位、可重试，且重试不重复发奖', () => {
    const { s } = makeScene();
    runToCleared(s);
    const origText = s.add.text;
    // 模拟 new LevelClearOverlay 阶段运行时错误
    s.add.text = () => { throw new Error('boom'); };
    expect(() => s._onLevelCleared()).toThrow('boom');
    expect(s._clearedHandled).toBe(false);       // 未置位 → 可重试
    expect(s._clearedRewarded).toBe(true);       // 发奖已记录
    const goldAfterFirst = s.globalUpgradeSystem.save.gold;
    const persistedAfterFirst = s.persisted;
    s.add.text = origText;
    s._onLevelCleared();                           // 自愈重试成功
    expect(s._clearedHandled).toBe(true);
    expect(s.globalUpgradeSystem.save.gold).toBe(goldAfterFirst); // 不重复发奖
    expect(s.persisted).toBe(persistedAfterFirst);
    expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
  });

  describe('首通钻石（v9.53m）', () => {
    it('数值取自 levelRuntime.diamondReward（经 LevelManager.startLevel 从 levels.json 带入），不再恒发 50', () => {
      const { s } = makeScene();
      s.levelRuntime.diamondReward = 70;
      runToCleared(s);
      s._onLevelCleared();
      expect(s.globalUpgradeSystem.save.diamond).toBe(70);
    });

    it('配置为 0 的关卡发 0（旧 `|| 50` 会把合法的 0 变成 50）', () => {
      const { s } = makeScene();
      s.levelRuntime.diamondReward = 0;
      runToCleared(s);
      s._onLevelCleared();
      expect(s.globalUpgradeSystem.save.diamond).toBe(0);
    });

    it('精英难度同乘 rewardMultiplier（70 × 2 = 140）', () => {
      const { s } = makeScene();
      s.levelRuntime.elite = true;
      s.levelRuntime.diamondReward = 70;
      runToCleared(s);
      s._onLevelCleared();
      expect(s.globalUpgradeSystem.save.diamond).toBe(140);
    });
  });

  describe('剧情节点过场（storyUnlock）', () => {
    function storyScene() {
      const ctx = makeScene();
      // v9.21：剧情源 = chapters.json 章末关卡。S1-10 是第 1 章末 → 有剧情
      ctx.s.levelRuntime.levelId = 'S1-10';
      runToCleared(ctx.s); // 建真实 state（_onLevelCleared 读 state.gold/score/lives）
      ctx.s._clearedRewarded = false; ctx.s._clearedHandled = false; ctx.s._storyShowing = false;
      ctx.s._clearPendingSince = null;
      return ctx;
    }

    it('通关先弹过场：_clearedHandled 保持 false、_storyShowing 守卫生效、发奖只一次', () => {
      const { s } = storyScene();
      s._onLevelCleared();
      expect(s._storyShowing).toBe(true);
      expect(s._clearedHandled).toBe(false);   // 过场未关，结算未出
      expect(s._clearedRewarded).toBe(true);   // 发奖已做
      expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
      // 自愈/重入：守卫挡住，不再创建第二个过场、不重复发奖
      s._onLevelCleared();
      expect(s._storyShowing).toBe(true);
      expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
    });

    it('过场创建抛异常 → 清守卫、直接结算（不卡死）', () => {
      const { s } = storyScene();
      const origText = s.add.text;
      // 只让 StoryOverlay 的 text 调用抛错（按文案识别），结算页正常创建
      s.add.text = (x, y, str, style) => {
        if (typeof str === 'string' && (str.includes('剧情记录') || str.includes('跨海大桥'))) throw new Error('story-boom');
        return origText(x, y, str, style);
      };
      s._onLevelCleared();
      expect(s._storyShowing).toBe(false);
      expect(s._clearedHandled).toBe(true);     // 已直接走结算
      expect(s.levelManager.completeLevel).toHaveBeenCalledTimes(1);
    });

    it('非章末的普通关（S1-15）：直接结算，不进过场', () => {
      const { s } = makeScene();
      s.levelRuntime.levelId = 'S1-15';
      runToCleared(s);
      s._onLevelCleared();
      expect(s._storyShowing).toBe(false);
      expect(s._clearedHandled).toBe(true);
    });
  });
});
