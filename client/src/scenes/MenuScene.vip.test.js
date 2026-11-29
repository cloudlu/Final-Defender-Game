import { describe, it, expect, vi } from 'vitest';

vi.mock('phaser', () => {
  class Scene { constructor(key) { this.sceneKey = key; } }
  return { default: { Scene }, Scene };
});
globalThis.window = globalThis.window || { navigator: { userAgent: 'node' }, addEventListener() {} };
globalThis.document = globalThis.document || { querySelectorAll: () => [] };

const { MenuScene } = await import('../scenes/MenuScene.js');
import { loadGameConfigs } from '../data/loadGameConfigs.js';
import { VipSystem } from '../engine/VipSystem.js';

/**
 * 回归：服务端 VIP15，主页仍显示 VIP0。
 * 根因：registry 缓存 Object.assign 替换 globalSave.vip 后，vipSystem 仍指向空骨架的 {vipLevel:0}——
 * _rebindSystems 重挂了 forge/gem/merc/gacha/daily 却漏了 vip（v9.3d 同类事故）。
 * 其次：异步 VIP 到达只更新数据不更新按钮文字。
 */
describe('MenuScene VIP 引用绑定', () => {
  it('_rebindSystems 后 vipSystem.level 反映 globalSave.vip（不悬空）', () => {
    const s = new MenuScene();
    const cfg = loadGameConfigs();
    const globalSave = { vip: { vipLevel: 0, vipExp: 0 } };
    s.globalUpgrades = { save: globalSave };
    // 首次：vipSystem 尚不存在时 _rebindSystems 不应报错
    expect(() => s._rebindSystems(cfg)).not.toThrow();
    s.vipSystem = new VipSystem(globalSave.vip);
    expect(s.vipSystem.level).toBe(0);
    // 模拟远端档到达：Object.assign 替换 vip 子对象（旧实例仍指向 {vipLevel:0}）
    Object.assign(globalSave, { vip: { vipLevel: 15, vipExp: 93800 } });
    expect(s.vipSystem.level).toBe(0); // 重挂前：悬空（这就是 bug 现象）
    s._rebindSystems(cfg);
    expect(s.vipSystem.level).toBe(15); // 重挂后：正确
  });

  it('_refreshVipButton 更新按钮文字；按钮未创建/已销毁时安全 no-op', () => {
    const s = new MenuScene();
    expect(() => s._refreshVipButton()).not.toThrow(); // vipBtnText 未创建
    const texts = [];
    s.vipBtnText = { setText: (t) => texts.push(t), scene: {} }; // 活对象（有 scene）
    s.vipSystem = { level: 15 };
    s._refreshVipButton();
    expect(texts).toEqual(['👑 VIP15']);
    s.vipSystem = { level: 3 };
    s._refreshVipButton();
    expect(texts[1]).toBe('👑 VIP3');
    // 回归：scene.restart() 后旧 text 的 scene 已置 null → 此前 setText 触发 drawImage 崩溃
    s.vipBtnText = { setText: () => { throw new Error('should not be called on destroyed'); }, scene: null };
    expect(() => s._refreshVipButton()).not.toThrow();
    s.vipBtnText = null;
    expect(() => s._refreshVipButton()).not.toThrow();
  });
});
