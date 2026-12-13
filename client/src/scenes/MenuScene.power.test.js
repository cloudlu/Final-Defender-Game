import { describe, it, expect, vi } from 'vitest';

vi.mock('phaser', () => {
  class Scene { constructor(key) { this.sceneKey = key; } }
  return { default: { Scene }, Scene };
});
globalThis.window = globalThis.window || { navigator: { userAgent: 'node' }, addEventListener() {} };
globalThis.document = globalThis.document || { querySelectorAll: () => [] };

const { MenuScene } = await import('../scenes/MenuScene.js');
const { GlobalUpgradeSystem } = await import('../engine/GlobalUpgradeSystem.js');
const { EquipmentForgeSystem } = await import('../engine/EquipmentForgeSystem.js');
const { GemSystem } = await import('../engine/GemSystem.js');
const loadGameConfigs = (await import('../data/loadGameConfigs.js')).loadGameConfigs;
const balance = (await import('../data/balance.json')).default;
const gemData = (await import('../data/gems.json')).default;

/**
 * v9.42 战力变化反馈链路（用户：每次战力变化没有明显提示，没有爽感）。
 * 所有面板操作都经 onPersist → _persistGlobalMenuSave → _reportPower：
 * 与锚点对比，Δ≠0 时主菜单数字实时跳 + PowerFx 弹字。本文件用真实系统走通整条链路。
 */
describe('MenuScene 战力变化反馈（v9.42）', () => {
  function mk() {
    const s = new MenuScene();
    const cfg = loadGameConfigs();
    const gsave = { levels: {}, equipped: {}, equipment: { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 } }, gems: { collection: {}, sockets: {}, nextUid: 1 } };
    s.globalUpgrades = new GlobalUpgradeSystem(cfg.globalUpgrades, gsave);
    s.forgeSystem = new EquipmentForgeSystem(cfg.equipment, gsave.equipment, balance);
    s.gemSystem = new GemSystem(gemData, gsave.gems);
    s.mercenarySystem = null;
    s._remoteLoaded = true;
    s.saveRepo = { save: vi.fn() };
    s.registry = { set: vi.fn(), get: vi.fn() };
    s.levelManager = null;
    s._domCleanup = vi.fn();
    const texts = [];
    s.menuPowerText = { setText: (t) => texts.push(t), scene: {} };
    s.menuPowerBg = null;
    s.tweens = { add: vi.fn() };
    const shown = [];
    s.powerFx = { show: (b, a) => shown.push([b, a]), destroy: vi.fn() };
    return { s, gsave, texts, shown };
  }

  it('首次 _reportPower 只设锚点、刷新数字，不弹反馈', () => {
    const { s, texts, shown } = mk();
    s._reportPower();
    expect(shown.length).toBe(0);
    expect(texts.length).toBe(1);
    expect(s._powerAnchor).toBe(Math.round(s._powerNow()));
  });

  it('全局强化（攻击档）后 persist：战力上涨 → 弹字 + 数字更新', () => {
    const { s, gsave, texts, shown } = mk();
    const before = Math.round(s._powerNow());
    s._reportPower();
    gsave.levels.g_attack = 4; // 每级 +5 → +20
    s._persistGlobalMenuSave();
    const after = Math.round(s._powerNow());
    expect(after).toBeGreaterThan(before);
    expect(shown.length).toBe(1);
    expect(shown[0]).toEqual([before, after]);
    expect(texts[texts.length - 1]).toBe(`⚡ 战力 ${after}`);
    expect(s._powerAnchor).toBe(after);
  });

  it('不改变战力的 persist（如只改钻石）静默', () => {
    const { s, gsave, shown } = mk();
    s._reportPower();
    gsave.diamond = 999;
    s._persistGlobalMenuSave();
    expect(shown.length).toBe(0);
  });

  it('宝石镶入后 persist：战力上涨弹字；拆下后 persist：战力下降也弹（降提示）', () => {
    const { s, gsave, shown } = mk();
    s._reportPower();
    gsave.gems.collection.g1 = { affixId: 'atk', quality: 6 }; // 至尊攻击 +70
    gsave.gems.sockets.weapon = ['g1', null];
    s._persistGlobalMenuSave();
    expect(shown.length).toBe(1);
    expect(shown[0][1] - shown[0][0]).toBeGreaterThanOrEqual(70 - 1); // 套装/其他因素不改，至少 +70
    gsave.gems.sockets.weapon = [null, null];
    s._persistGlobalMenuSave();
    expect(shown.length).toBe(2);
    expect(shown[1][1]).toBeLessThan(shown[1][0]);
  });

  it('连续多次操作：每次都以上一次为锚点（增量不累计成一坨）', () => {
    const { s, gsave, shown } = mk();
    s._reportPower();
    gsave.levels.g_attack = 1; s._persistGlobalMenuSave();
    gsave.levels.g_attack = 2; s._persistGlobalMenuSave();
    gsave.levels.g_attack = 3; s._persistGlobalMenuSave();
    expect(shown.length).toBe(3);
    for (let i = 1; i < 3; i++) expect(shown[i][0]).toBe(shown[i - 1][1]); // 链式锚点
  });

  it('_remoteLoaded=false（远端未就绪）时不持久化也不弹', () => {
    const { s, gsave, shown } = mk();
    s._remoteLoaded = false;
    gsave.levels.g_attack = 5;
    s._persistGlobalMenuSave();
    expect(shown.length).toBe(0);
  });
});
