import { describe, it, expect } from 'vitest';
import { supportsPostFX, addBloom, addGlow, clearFX, glowCircle, ensureCircleTexture, CIRCLE_TEX, BLEND_ADD } from './FxHelper.js';

/** 带 textures/make 的 mock：能真正"烘焙"圆贴图 */
function makeScene({ webgl = true, withTexture = true } = {}) {
  const created = { textures: new Set(), images: 0, circles: 0, blooms: [] };
  const scene = {
    game: { renderer: { type: webgl ? 2 : 1 } },
    textures: withTexture ? { exists: (k) => created.textures.has(k) } : undefined,
    make: withTexture ? { graphics: () => ({ fillStyle() { return this; }, fillCircle() { return this; }, generateTexture: (k) => created.textures.add(k), destroy() {} }) } : undefined,
    add: {
      image: (x, y, key) => { created.images++; return mkImg(x, y, key); },
      circle: (x, y, r, c, a) => { created.circles++; return mkShape(x, y, r, c, a); },
    },
  };
  return { scene, created };
}
const mkImg = (x, y, key) => {
  const o = { x, y, key, alpha: 1, sx: 1, sy: 1, w: 0, h: 0, tint: null, __fx: [] };
  o.setTint = (c) => { o.tint = c; return o; }; o.setAlpha = (a) => { o.alpha = a; return o; };
  o.setDisplaySize = (w, h) => { o.w = w; o.h = h; return o; };
  o.setBlendMode = () => o; o.setDepth = () => o;
  o.postFX = { addBloom: (...a) => o.__fx.push(['bloom', ...a]), addGlow: (...a) => o.__fx.push(['glow', ...a]), clear: () => { o.__fx.length = 0; } };
  return o;
};
const mkShape = (x, y, r, c, a) => ({ x, y, radius: r, color: c, alpha: a, setRadius(nr) { this.radius = nr; return this; }, setFillStyle(c2) { this.color = c2; return this; } });

describe('FxHelper（v9.27 postFX 封装）', () => {
  it('BLEND_ADD 常量 = Phaser BlendModes.ADD', () => { expect(BLEND_ADD).toBe(1); });

  it('supportsPostFX：WebGL renderer → true；Canvas → false；无 renderer（mock/测试）→ false；按 scene 缓存', () => {
    expect(supportsPostFX(makeScene({ webgl: true }).scene)).toBe(true);
    expect(supportsPostFX(makeScene({ webgl: false }).scene)).toBe(false);
    expect(supportsPostFX({ add: {} })).toBe(false);
    expect(supportsPostFX(null)).toBe(false);
    const s = makeScene({ webgl: true }).scene;
    expect(supportsPostFX(s)).toBe(true);       // 建立缓存
    s.game.renderer.type = 1; // 改成 Canvas 后仍返回缓存的 true（scene 期间渲染器不会变）
    expect(supportsPostFX(s)).toBe(true);
  });

  it('addBloom / addGlow：有 postFX 的对象成功并记录参数；无 postFX 对象静默返回 false', () => {
    const img = mkImg(0, 0, 'k');
    expect(addBloom(img, 0xff8800, 0.7, 1.5, 3)).toBe(true);
    expect(img.__fx[0]).toEqual(['bloom', 0xff8800, 1, 1, 1.5, 0.7, 3]);
    expect(addGlow(img, 0x66ccff, 3, 1)).toBe(true);
    expect(img.__fx[1]).toEqual(['glow', 0x66ccff, 3, 0, false, 1]);
    expect(addBloom({ postFX: null })).toBe(false);
    expect(addBloom(null)).toBe(false);
    expect(addBloom({ postFX: { addBloom: () => { throw new Error('canvas'); } } })).toBe(false); // 内部异常不冒泡
    clearFX(img);
    expect(img.__fx.length).toBe(0);
    expect(() => clearFX(null)).not.toThrow();
  });

  it('addBloom strength 钳位 0~1', () => {
    const img = mkImg(0, 0, 'k');
    addBloom(img, 0xffffff, 5);
    expect(img.__fx[0][5]).toBe(1);
    addBloom(img, 0xffffff, -1);
    expect(img.__fx[1][5]).toBe(0);
  });

  it('ensureCircleTexture：首次烘焙，之后幂等；无能力返回 false', () => {
    const { scene, created } = makeScene();
    expect(ensureCircleTexture(scene)).toBe(true);
    expect(created.textures.has(CIRCLE_TEX)).toBe(true);
    expect(ensureCircleTexture(scene)).toBe(true); // 幂等，不重复
    expect(ensureCircleTexture({ textures: { exists: () => false } })).toBe(false);
    expect(ensureCircleTexture({})).toBe(false);
    expect(ensureCircleTexture(null)).toBe(false);
  });

  it('glowCircle：有贴图能力 → Image（tint 着色、displaySize=直径）；无 → 降级 Shape', () => {
    const { scene, created } = makeScene();
    const img = glowCircle(scene, 10, 20, 6, 0xff0000, 0.8);
    expect(created.images).toBe(1);
    expect(img.key).toBe(CIRCLE_TEX);
    expect(img.tint).toBe(0xff0000);
    expect(img.w).toBe(12); expect(img.h).toBe(12);
    expect(img.alpha).toBe(0.8);
    expect(img.__radius).toBe(6);
    // 降级
    const s2 = makeScene({ withTexture: false });
    const shp = glowCircle(s2.scene, 0, 0, 5, 0x00ff00);
    expect(s2.created.circles).toBe(1);
    expect(shp.radius).toBe(5);
    expect(shp.__radius).toBe(5);
  });
});
