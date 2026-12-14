import { describe, it, expect, vi } from 'vitest';
import { WorldRenderer } from './WorldRenderer.js';

vi.mock('./BackgroundPainter.js', () => ({ paintBattleBackground: vi.fn() }));
vi.mock('./AmbientLayer.js', () => ({ AmbientLayer: class { constructor() {} destroy() {} } }));

/**
 * 回归：法杖宝石从 Shape 换成 Image（为了 postFX 发光）后，updatePlayer 仍调 setFillStyle → 白屏。
 * glowCircle 有贴图能力返回 Image（setTint），否则返回 Shape（setFillStyle）——两条路径都要能闪光。
 */
function makeScene({ image = false } = {}) {
  const timers = [];
  const mk = () => {
    const o = { x: 0, y: 0, active: true, tint: null, fill: null, list: [] };
    o.setOrigin = o.setDepth = o.setAlpha = o.setAngle = o.setScale = o.setPosition = o.setX = o.setY = o.setBlendMode = o.setStrokeStyle = () => o;
    o.add = (c) => { o.list.push(c); return o; };
    if (image) o.setTint = (c) => { o.tint = c; return o; };
    else o.setFillStyle = (c) => { o.fill = c; return o; };
    return o;
  };
  const scene = {
    add: { circle: mk, ellipse: mk, rectangle: mk, triangle: mk, polygon: mk, line: mk, arc: mk, container: mk,
      graphics: () => { const o = mk(); for (const m of ['fillStyle', 'fillRect', 'lineStyle', 'lineBetween', 'fillRoundedRect', 'strokeRoundedRect', 'fillCircle', 'fillTriangle']) o[m] = () => o; return o; } },
    cameras: { main: { width: 540, height: 960 } },
    tweens: { add: () => ({}) },
    time: { now: 0, delayedCall: (_m, fn) => { timers.push(fn); return { remove() {} }; } },
  };
  return { scene, timers, mk };
}

const mkState = (cd = 0) => ({
  player: { x: 3.5, y: 12.7, skills: [{ id: 'attack', currentCooldown: cd, cooldown: 0.3 }] },
  wallRow: 12,
});

describe('WorldRenderer 英雄（v9.27）', () => {
  it('updatePlayer 开火闪光：Shape 路径用 setFillStyle，不炸', () => {
    const { scene, timers } = makeScene({ image: false });
    const w = new WorldRenderer(scene, mkState(), {});
    const gem = w.playerGem;
    // 冷却从 0 → 0.28（刚开火）触发闪光
    w.state.player.skills[0].currentCooldown = 0.28;
    expect(() => w.updatePlayer()).not.toThrow();
    expect(gem.fill).toBe(0xffffff);
    timers.forEach(fn => fn());
    expect(gem.fill).toBe(0x66ccff);
  });

  it('updatePlayer 开火闪光：Image 路径用 setTint（回归：曾调 setFillStyle → TypeError 白屏）', () => {
    const { scene, timers } = makeScene({ image: true });
    // 让 glowCircle 走 Image：mock textures + make.graphics
    scene.textures = { exists: () => true };
    scene.make = { graphics: () => ({ fillStyle() { return this; }, fillCircle() { return this; }, generateTexture() {}, destroy() {} }) };
    scene.add.image = (x, y) => { const o = makeScene({ image: true }).mk(); o.x = x; o.y = y; o.setDisplaySize = () => o; return o; };
    const w = new WorldRenderer(scene, mkState(), {});
    const gem = w.playerGem;
    expect(typeof gem.setTint).toBe('function');
    w.state.player.skills[0].currentCooldown = 0.28;
    expect(() => w.updatePlayer()).not.toThrow(); // 此前在这里 TypeError
    expect(gem.tint).toBe(0xffffff);
    timers.forEach(fn => fn());
    expect(gem.tint).toBe(0x66ccff); // 恢复青色而非 clearTint（贴图是白的，clear 会变白）
  });

  it('宝石对象被销毁后闪光不炸（scene.restart 竞态）', () => {
    const { scene, timers } = makeScene({ image: false });
    const w = new WorldRenderer(scene, mkState(), {});
    w.state.player.skills[0].currentCooldown = 0.28;
    w.updatePlayer();
    w.playerGem.active = false; // 场景销毁
    expect(() => timers.forEach(fn => fn())).not.toThrow();
  });
});
