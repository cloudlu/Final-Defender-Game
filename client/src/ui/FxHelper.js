/**
 * FxHelper: postFX 发光封装（v9.27）。
 * Phaser 3.60+ 的 postFX 只对**有纹理的** GameObject（Image/Sprite/Text/RenderTexture）有效，
 * 且仅在 WebGL 渲染下生效；Container 不支持。
 * 本模块统一做能力检测 + 降级（Canvas 模式/无 postFX → 静默跳过），调用方无需关心环境。
 */

/** Phaser BlendModes.ADD（源码 renderer/BlendModes.js 核实：NORMAL=0 / ADD=1） */
export const BLEND_ADD = 1;

/** Phaser.CANVAS = 1 / WEBGL = 2（不 import Phaser，用数值） */
const PHASER_CANVAS = 1;

/** postFX 能力缓存（scene → boolean） */
const capable = new WeakMap();

/**
 * 是否支持 postFX：renderer 存在且为 WebGL。无 renderer（测试 mock）→ false（走降级）。
 * 每个 scene 检测一次并缓存。
 */
export function supportsPostFX(scene) {
  if (!scene) return false;
  if (capable.has(scene)) return capable.get(scene);
  let ok; // try/catch 两条路径都会赋值（v9.47 eslint no-useless-assignment）
  try {
    const renderer = scene.game?.renderer;
    ok = !!renderer && renderer.type !== PHASER_CANVAS;
  } catch { ok = false; }
  capable.set(scene, ok);
  return ok;
}

/**
 * 给带纹理的对象加 bloom 发光。任何失败（Canvas 模式/对象无 postFX/mock）静默返回 false。
 * @param {Phaser.GameObjects.Image|Text} obj
 * @param {number} [color=0xffffff] 发光色
 * @param {number} [strength=1] 0~1，越大越亮
 * @param {number} [blur=1] 模糊半径档
 * @param {number} [steps=4] 步数（性能：≤4）
 */
export function addBloom(obj, color = 0xffffff, strength = 1, blur = 1, steps = 4) {
  if (!obj || typeof obj.postFX?.addBloom !== 'function') return false;
  try {
    obj.postFX.addBloom(color, 1, 1, blur, Math.max(0, Math.min(1, strength)), steps);
    obj.__bloomed = true;
    return true;
  } catch {
    return false;
  }
}

/** 给对象加外发光描边（Glow：适合英雄/BOSS 的轮廓光） */
export function addGlow(obj, color = 0xffffff, outerStrength = 2, innerStrength = 0) {
  if (!obj || typeof obj.postFX?.addGlow !== 'function') return false;
  try {
    obj.postFX.addGlow(color, outerStrength, 0, false, innerStrength);
    obj.__glowed = true;
    return true;
  } catch {
    return false;
  }
}

/** 移除 bloom/glow（对象复用时避免叠加） */
export function clearFX(obj) {
  if (!obj?.postFX) return;
  try { obj.postFX.clear(); obj.__bloomed = false; obj.__glowed = false; } catch { /* ignore */ }
}

/**
 * "发光版"生成：对弹头等小对象，最廉价的发光是用两层 Image（亮芯 + 加法混合的模糊底）而非 postFX。
 * postFX 每个对象一个 framebuffer，几十个弹道会很贵；两层 Image 更省。供 ProjectileRenderer 使用。
 */
export function makeGlowSprite(scene, x, y, textureKey, color, scale = 1.6, alpha = 0.35) {
  const glow = scene.add.image(x, y, textureKey)
    .setTint(color).setBlendMode(BLEND_ADD).setAlpha(alpha).setScale(scale);
  return glow;
}

/** 全局圆贴图 key（16×16 实心圆 + 1px 白描边），烘焙一次所有 scene 复用 */
export const CIRCLE_TEX = 'fx_circle_16';

/** 确保圆贴图存在（幂等）。无 Graphics 能力（mock）返回 false */
export function ensureCircleTexture(scene) {
  if (!scene?.textures?.exists) return false;
  if (scene.textures.exists(CIRCLE_TEX)) return true;
  if (typeof scene.make?.graphics !== 'function') return false;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0xffffff, 1);
  g.fillCircle(8, 8, 7.5);
  g.generateTexture(CIRCLE_TEX, 16, 16);
  g.destroy();
  return true;
}

/**
 * 可发光的圆：Image（白贴图 + tint），支持 postFX / setTint / 复用。
 * 比 Shape 圆多一次贴图查找，但能上 bloom、能 tint、draw call 更低。
 * 无贴图能力时降级为普通 circle Shape。
 */
export function glowCircle(scene, x, y, radius, color, alpha = 1) {
  if (ensureCircleTexture(scene)) {
    const img = scene.add.image(x, y, CIRCLE_TEX).setTint(color).setAlpha(alpha);
    img.setDisplaySize(radius * 2, radius * 2);
    img.__radius = radius;
    return img;
  }
  const c = scene.add.circle(x, y, radius, color, alpha);
  c.__radius = radius;
  return c;
}

/** 重设 glowCircle 的半径（Image 走 setDisplaySize，Shape 走 setRadius；都没有则跳过） */
export function setCircleRadius(obj, radius) {
  if (!obj) return obj;
  obj.__radius = radius;
  if (typeof obj.setTexture === 'function') obj.setDisplaySize(radius * 2, radius * 2);
  else if (typeof obj.setRadius === 'function') obj.setRadius(radius);
  return obj;
}


