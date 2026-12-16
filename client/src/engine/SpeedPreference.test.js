import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * v9.58 SpeedPreference：倍速偏好持久化。
 * 背景：倍速是 GameState 实例字段，每局 new GameState 重置 1x——玩家每关都要重新点两次。
 * 与 FxSettings 同模式：localStorage `lastline_speed`，纯客户端偏好，不进远端存档。
 */

const store = new Map();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  });
  vi.resetModules();
});

const load = async () => (await import('./SpeedPreference.js?cb=' + Math.random())).speedPref;

describe('SpeedPreference', () => {
  it('默认 1x；非法存储值回退 1', async () => {
    expect((await load()).level).toBe(1);
    store.set('lastline_speed', 'abc');
    expect((await load()).level).toBe(1);
    store.set('lastline_speed', '7');
    expect((await load()).level).toBe(1);
    store.set('lastline_speed', '3');
    expect((await load()).level).toBe(3);
  });

  it('setLevel 只接受 1/2/3 并写 localStorage；apply 注入 GameState.speed', async () => {
    const sp = await load();
    sp.setLevel(2);
    expect(store.get('lastline_speed')).toBe('2');
    sp.setLevel(9); // 非法：忽略
    expect(sp.level).toBe(2);
    const state = { speed: 1 };
    sp.apply(state);
    expect(state.speed).toBe(2);
    sp.apply(null); // 安全 no-op
  });

  it('record：玩家本局切换后同步持久化（GameScene 按钮回调）', async () => {
    const sp = await load();
    const state = { speed: 3 };
    sp.record(state);
    expect(sp.level).toBe(3);
    expect(store.get('lastline_speed')).toBe('3');
  });

  it('localStorage 不可用（隐私模式）：读写都不抛错，仅本次会话生效', async () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
    const sp = await load();
    expect(sp.level).toBe(1);
    expect(() => sp.setLevel(3)).not.toThrow();
    expect(sp.level).toBe(3);
  });
});
