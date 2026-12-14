import { gridToPixel, GRID, GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';

/** '#ff6644' → 0xff6644（Phaser fill 用数值；非法回退白色） */
export function cssToHex(css) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(css || ''));
  return m ? parseInt(m[1], 16) : 0xffffff;
}

/** Phaser BlendModes.ADD（源码核实 NORMAL=0 / ADD=1）。EffectsLayer 不 import Phaser 以便单测 */
export { BLEND_ADD }; // 单一定义在 FxHelper（避免循环依赖下常量未初始化）

import { glowCircle, addBloom, BLEND_ADD } from './FxHelper.js';
import { fx } from './FxSettings.js';
import { FONT_ROUND } from './FontKit.js';

export const SKILL_COLORS = {
  attack: 0xffffff, thermobaric: 0xff6600, fuelbomb: 0xff4400, empierce: 0xffff00,
  dryice: 0x66ddff, icestorm: 0x88eeff, cyclone: 0xaaffcc, airblade: 0xccffdd,
  ray: 0xff2266, guidedlaser: 0xff66aa, vehicle: 0xccaa66, airstrike: 0xffcc44,
  drone: 0x88ddff,
};

/**
 * EffectsLayer: 一次性视觉特效（命中/爆炸/闪电/毒雾/墙击碎屑等）+ 飘字。
 * 只管"播特效"，不持有游戏状态。
 */
export class EffectsLayer {
  constructor(scene) {
    this.scene = scene;
    this.floatingTexts = [];
  }

  /** 命中火花。skillId 取技能色；也可直接传 colorOverride。count 可调 */
  hitSparks(x, y, skillId, colorOverride = null, count = 3) {
    const color = colorOverride ?? (SKILL_COLORS[skillId] || 0xffffff);
    for (let i = 0; i < fx.particles(count); i++) {
      const a = Math.random() * Math.PI * 2, d = 5 + Math.random() * 9;
      const s = this.scene.add.circle(x, y, 1.5 + Math.random(), color).setDepth(150);
      this.scene.tweens.add({ targets: s, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, alpha: 0, duration: 120 + Math.random() * 80, onComplete: () => s.destroy() });
    }
  }

  impactRing(x, y, color) {
    const r = this.scene.add.circle(x, y, 3, color, 0).setDepth(150);
    r.setStrokeStyle(2, color, 0.8);
    this.scene.tweens.add({ targets: r, scaleX: 2, scaleY: 2, alpha: 0, duration: 180, onComplete: () => r.destroy() });
    const f = this.scene.add.circle(x, y, 3, color, 0.8).setDepth(151);
    this.scene.tweens.add({ targets: f, scaleX: 0, scaleY: 0, alpha: 0, duration: 100, onComplete: () => f.destroy() });
  }

  aoeBurst(x, y, radius, color) {
    const r = this.scene.add.circle(x, y, 3, color, 0).setDepth(150);
    r.setStrokeStyle(2, color, 0.5);
    this.scene.tweens.add({ targets: r, scaleX: radius / 3, scaleY: radius / 3, alpha: 0, duration: 250, onComplete: () => r.destroy() });
  }

  // ==================== v9.23 打击感强化 ====================

  /**
   * 爆炸全特效（温压弹/空投/燃油弹落地）：中心闪光 + 双层冲击波 + 放射碎屑 + 烟团 + 震屏。
   * @param {number} radiusPx 像素半径
   * @param {number} color 主色
   * @param {number} [power=1] 威力档：影响粒子数/震屏强度（0.6 小技能 ~ 1.5 大招）
   */
  explosion(x, y, radiusPx, color = 0xff8800, power = 1) {
    const S = this.scene;
    // 1. 中心闪光：实心圆快速放大后收缩消失
    // v9.27 中心闪光：圆贴图 Image + postFX bloom（瞬时对象，≤3 个同屏，开销可控）
    const core = glowCircle(S, x, y, radiusPx * 0.35, 0xffffff, 0.95).setDepth(152).setBlendMode(BLEND_ADD);
    addBloom(core, 0xffffff, 0.9, 1.5, 3);
    S.tweens.add({ targets: core, scaleX: 1.6, scaleY: 1.6, alpha: 0, duration: 130, onComplete: () => core.destroy() });
    const glow = S.add.circle(x, y, radiusPx * 0.5, color, 0.6).setDepth(151).setBlendMode(BLEND_ADD);
    S.tweens.add({ targets: glow, scaleX: 1.9, scaleY: 1.9, alpha: 0, duration: 260, onComplete: () => glow.destroy() });
    // 2. 双层冲击波：外圈快而淡，内圈慢而亮
    for (const [delay, dur, w, a] of [[0, 320, 5, 0.9], [60, 420, 2.5, 0.5]]) {
      const ring = S.add.circle(x, y, radiusPx * 0.2, color, 0).setDepth(153);
      ring.setStrokeStyle(w, color, a);
      S.tweens.add({ targets: ring, radius: radiusPx, alpha: 0, delay, duration: dur, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    }
    // 3. 放射碎屑（火色 + 暗色碎石混合）
    const n = fx.particles(Math.round(14 * power));
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const dist = radiusPx * (0.6 + Math.random() * 0.7);
      const isDebris = Math.random() < 0.35;
      const p = S.add.circle(x, y, isDebris ? 2.5 : 1.8 + Math.random(), isDebris ? 0x554433 : color, 1).setDepth(154);
      if (!isDebris) p.setBlendMode(BLEND_ADD);
      S.tweens.add({
        targets: p, x: x + Math.cos(ang) * dist, y: y + Math.sin(ang) * dist + (isDebris ? 10 : 0),
        alpha: 0, scaleX: 0.3, scaleY: 0.3, duration: 280 + Math.random() * 260, ease: 'Quad.easeOut', onComplete: () => p.destroy(),
      });
    }
    // 4. 上升烟团（延迟出现，让爆炸"有余韵"）
    for (let i = 0; i < fx.particles(4); i++) {
      const sx = x + (Math.random() - 0.5) * radiusPx * 0.8, sy = y + (Math.random() - 0.5) * radiusPx * 0.4;
      const smoke = S.add.circle(sx, sy, 6 + Math.random() * 6, 0x333333, 0).setDepth(149);
      S.tweens.add({ targets: smoke, y: sy - 22 - Math.random() * 14, alpha: { from: 0.35, to: 0 }, scaleX: 2.2, scaleY: 2.2, delay: 80 + i * 40, duration: 520, onComplete: () => smoke.destroy() });
    }
    // 5. 震屏（强度随威力）
    fx.shake(S, 140 + 80 * power, 0.004 + 0.004 * power);
  }

  /** 冰系爆发（干冰弹/冰暴落地）：冰晶放射 + 白色闪光 + 蓝色冲击环 */
  frostBurst(x, y, radiusPx, color = 0x9fe0ff) {
    const S = this.scene;
    const flash = S.add.circle(x, y, radiusPx * 0.4, 0xffffff, 0.9).setDepth(152).setBlendMode(BLEND_ADD);
    S.tweens.add({ targets: flash, scaleX: 1.8, scaleY: 1.8, alpha: 0, duration: 180, onComplete: () => flash.destroy() });
    const ring = S.add.circle(x, y, radiusPx * 0.2, color, 0).setDepth(153);
    ring.setStrokeStyle(4, color, 0.9);
    S.tweens.add({ targets: ring, radius: radiusPx, alpha: 0, duration: 360, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    for (let i = 0; i < fx.particles(12); i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4, d = radiusPx * (0.5 + Math.random() * 0.6);
      const star = S.add.star(x, y, 4, 2, 5, 0xffffff, 0.95).setDepth(154).setBlendMode(BLEND_ADD);
      S.tweens.add({ targets: star, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, angle: 120, alpha: 0, duration: 320 + Math.random() * 200, onComplete: () => star.destroy() });
    }
    fx.shake(S, 80, 0.003, { highFreq: true });
  }

  /** 命中冲击（普通弹/技能命中）：小型闪光 + 3~4 颗飞溅 + 微震动（暴击时增强） */
  hitImpact(x, y, color = 0xffffff, crit = false) {
    const S = this.scene;
    const flash = S.add.circle(x, y, crit ? 9 : 5, color, 0.85).setDepth(153).setBlendMode(BLEND_ADD);
    S.tweens.add({ targets: flash, scaleX: crit ? 2.2 : 1.6, scaleY: crit ? 2.2 : 1.6, alpha: 0, duration: crit ? 140 : 90, onComplete: () => flash.destroy() });
    if (crit) {
      const ring = S.add.circle(x, y, 4, color, 0).setDepth(153);
      ring.setStrokeStyle(3, 0xffff00, 0.9);
      S.tweens.add({ targets: ring, radius: 30, alpha: 0, duration: 220, onComplete: () => ring.destroy() });
      fx.shake(S, 90, 0.005, { highFreq: true }); // 高攻速下每次暴击都抖 = "一直在晃"的主因，reduced 起关闭
    }
    this.hitSparks(x, y, null, color, crit ? 6 : 3);
  }

  /** 火焰区域：在区域内持续冒火苗（由 zone 的 duration 决定存活），返回停止函数 */
  fireZone(x, y, radiusPx, durationSec, color = 0xff6a1a) {
    const S = this.scene;
    const flames = [];
    const alive = { v: true };
    const spawn = () => {
      if (!alive.v) return;
      const a = Math.random() * Math.PI * 2, d = Math.random() * radiusPx * 0.8;
      const fx = x + Math.cos(a) * d, fy = y + Math.sin(a) * d * 0.6;
      const f = S.add.circle(fx, fy, 3 + Math.random() * 4, Math.random() < 0.5 ? color : 0xffcc44, 0.7).setDepth(36).setBlendMode(BLEND_ADD);
      flames.push(f);
      S.tweens.add({ targets: f, y: fy - 14 - Math.random() * 12, alpha: 0, scaleX: 0.4, scaleY: 1.6, duration: 380 + Math.random() * 200, onComplete: () => { f.destroy(); const i = flames.indexOf(f); if (i >= 0) flames.splice(i, 1); } });
    };
    const timer = S.time.addEvent({ delay: 55, loop: true, callback: spawn });
    for (let i = 0; i < 6; i++) spawn(); // 开局一波
    const stopTimer = S.time.delayedCall(durationSec * 1000, () => { alive.v = false; timer.remove(); });
    return () => {
      alive.v = false; timer.remove(); stopTimer.remove();
      for (const f of flames) f.destroy();
      flames.length = 0;
    };
  }

  /** 冰冻区域：地面结霜圈 + 缓慢上升的冰晶 */
  frostZone(x, y, radiusPx, durationSec, color = 0x9fe0ff) {
    const S = this.scene;
    const g = S.add.graphics().setDepth(36);
    g.fillStyle(color, 0.16); g.fillCircle(x, y, radiusPx);
    g.lineStyle(2.5, color, 0.85); g.strokeCircle(x, y, radiusPx);
    // 冰晶放射线
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.lineStyle(1.5, 0xffffff, 0.55);
      g.lineBetween(x + Math.cos(a) * radiusPx * 0.3, y + Math.sin(a) * radiusPx * 0.3, x + Math.cos(a) * radiusPx * 0.92, y + Math.sin(a) * radiusPx * 0.92);
    }
    const crystals = [];
    const timer = S.time.addEvent({ delay: 160, loop: true, callback: () => {
      if (!g.active) return;
      const a = Math.random() * Math.PI * 2, d = Math.random() * radiusPx * 0.85;
      const c = S.add.star(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.6, 4, 2, 5.5, 0xffffff, 0.9).setDepth(37).setBlendMode(BLEND_ADD);
      crystals.push(c);
      S.tweens.add({ targets: c, y: c.y - 10, alpha: 0, angle: 90, duration: 600, onComplete: () => { c.destroy(); const i = crystals.indexOf(c); if (i >= 0) crystals.splice(i, 1); } });
    } });
    const stop = () => { timer.remove(); for (const c of crystals) c.destroy(); crystals.length = 0; S.tweens.add({ targets: g, alpha: 0, duration: 300, onComplete: () => g.destroy() }); };
    S.time.delayedCall(durationSec * 1000, stop);
    return stop;
  }

  /** 电弧束（电磁穿刺/跃迁电子）：抖动的锯齿闪电 + 端点火花 */
  lightningBeam(x, y, ux, uy, color = 0xffff44, length = 900) {
    const S = this.scene;
    for (let pass = 0; pass < 2; pass++) {
      const g = S.add.graphics().setDepth(155 + pass);
      g.lineStyle(pass === 0 ? 7 : 2.5, pass === 0 ? color : 0xffffff, pass === 0 ? 0.35 : 1);
      g.beginPath(); g.moveTo(x, y);
      const segs = 14;
      let px, py; // 每段循环内赋值（v9.47 eslint no-useless-assignment：初值从未被读）
      // 垂直于方向的法线，用于抖动
      const nx = -uy, ny = ux;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const jag = (i === segs) ? 0 : (Math.random() - 0.5) * 26 * Math.sin(t * Math.PI);
        px = x + ux * length * t + nx * jag; py = y + uy * length * t + ny * jag;
        g.lineTo(px, py);
      }
      g.strokePath();
      S.tweens.add({ targets: g, alpha: 0, duration: pass === 0 ? 260 : 160, onComplete: () => g.destroy() });
    }
    // 沿线火花
    for (let i = 0; i < fx.particles(8); i++) {
      const t = 0.15 + Math.random() * 0.85;
      const sx = x + ux * length * t + (Math.random() - 0.5) * 20, sy = y + uy * length * t + (Math.random() - 0.5) * 20;
      const s = S.add.circle(sx, sy, 2, 0xffffff, 1).setDepth(158).setBlendMode(BLEND_ADD);
      S.tweens.add({ targets: s, x: sx + (Math.random() - 0.5) * 30, y: sy + (Math.random() - 0.5) * 30, alpha: 0, duration: 200 + Math.random() * 150, onComplete: () => s.destroy() });
    }
    fx.shake(S, 70, 0.003, { highFreq: true });
  }

  /** 落点预警圈（空投/远程技能落下前）：红圈收缩 + 旋转刻度，durationMs 后触发 cb */
  warningCircle(x, y, radiusPx, durationMs, color = 0xff4444, cb = null) {
    const S = this.scene;
    const g = S.add.graphics().setDepth(148);
    const ring = S.add.circle(x, y, radiusPx, color, 0.08).setDepth(147);
    ring.setStrokeStyle(3, color, 0.9);
    // 收缩的内圈：从外向内收缩到 0 表示"即将落下"
    const inner = S.add.circle(x, y, radiusPx, color, 0).setDepth(148);
    inner.setStrokeStyle(2, color, 0.6);
    S.tweens.add({ targets: inner, radius: 2, duration: durationMs, ease: 'Linear', onComplete: () => inner.destroy() });
    // 旋转刻度
    const ticks = S.add.container(x, y).setDepth(148);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ticks.add(S.add.rectangle(Math.cos(a) * radiusPx, Math.sin(a) * radiusPx, 8, 2, color, 0.8).setAngle(a * 180 / Math.PI));
    }
    S.tweens.add({ targets: ticks, angle: 360, duration: durationMs, ease: 'Linear', onComplete: () => { ticks.destroy(); } });
    S.tweens.add({ targets: [ring, g], alpha: 0, duration: 200, delay: durationMs, onComplete: () => { ring.destroy(); g.destroy(); } });
    if (cb) S.time.delayedCall(durationMs, cb);
  }

  /** BOSS 技能预警横幅（顶部滑入横条，如"⚠ 咆哮来袭"） */
  warnBanner(text, color = '#ff6644', durationMs = 1400) {
    const S = this.scene;
    const c = S.add.container(GAME_WIDTH / 2, -40).setDepth(790);
    const bg = S.add.rectangle(0, 0, GAME_WIDTH, 36, 0x000000, 0.72);
    const line = S.add.rectangle(0, 18, GAME_WIDTH, 2, cssToHex(color), 0.9);
    const t = S.add.text(0, 0, text, { fontSize: '15px', fill: color, fontFamily: 'Arial', fontStyle: 'bold', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5);
    c.add([bg, line, t]);
    S.tweens.add({ targets: c, y: 50, duration: 160, ease: 'Back.easeOut' });
    S.tweens.add({ targets: c, y: -40, duration: 200, delay: durationMs, onComplete: () => c.destroy() });
    // 文字闪烁
    S.tweens.add({ targets: t, alpha: 0.35, duration: 180, yoyo: true, repeat: Math.floor(durationMs / 360) - 1 });
  }

  freezeBurst(playerPos) {
    // 保留通用冰系爆发特效供 iceshard 使用
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const s = this.scene.add.star(playerPos.x, playerPos.y, 4, 2, 4, 0x88ddff).setDepth(150);
      this.scene.tweens.add({ targets: s, x: playerPos.x + Math.cos(a) * 100, y: playerPos.y + Math.sin(a) * 100, alpha: 0, rotation: Math.PI, duration: 300, onComplete: () => s.destroy() });
    }
  }

  lightningBolts(fromCol, fromRow, targets) {
    const from = gridToPixel(fromCol, fromRow);
    let px = from.x, py = from.y;
    for (const t of targets) {
      const to = gridToPixel(t.col, t.row);
      const g = this.scene.add.graphics().setDepth(150);
      g.lineStyle(2, 0xffff00, 0.9);
      g.moveTo(px, py);
      for (let i = 1; i <= 3; i++) {
        g.lineTo(px + (to.x - px) * (i / 3) + (Math.random() - 0.5) * 12, py + (to.y - py) * (i / 3) + (Math.random() - 0.5) * 12);
      }
      g.lineTo(to.x, to.y); g.strokePath();
      this.scene.tweens.add({ targets: g, alpha: 0, duration: 150, onComplete: () => g.destroy() });
      const imp = this.scene.add.circle(to.x, to.y, 4, 0xffff00, 0.6).setDepth(151);
      this.scene.tweens.add({ targets: imp, scaleX: 1.5, scaleY: 1.5, alpha: 0, duration: 120, onComplete: () => imp.destroy() });
      px = to.x; py = to.y;
    }
  }

  poisonCloud(playerPos) {
    for (let i = 0; i < 6; i++) {
      const x = playerPos.x + (Math.random() - 0.5) * 180, y = playerPos.y + (Math.random() - 0.5) * 120 - 60;
      const c = this.scene.add.circle(x, y, 6 + Math.random() * 8, 0x44ff00, 0.2).setDepth(150);
      this.scene.tweens.add({ targets: c, y: y - 25, alpha: 0, scaleX: 1.5, scaleY: 1.5, duration: 500, onComplete: () => c.destroy() });
    }
  }

  deathPoof(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2, d = 6 + Math.random() * 8;
      const p = this.scene.add.circle(x, y, 2.5, 0xcccccc).setDepth(140);
      this.scene.tweens.add({ targets: p, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d - 6, alpha: 0, duration: 200, onComplete: () => p.destroy() });
    }
  }

  /**
   * v9.50 出场预警（在敌人真正出现前/期间显示）。
   * - burrow：棕色裂纹圈，从 0 扩到满 + 内圈抖动
   * - summon：红色脉冲圈（3 次脉冲），中心 ⚠ 字
   * - airdrop：落点白色虚线圆（用细圆环代替），随时间收缩
   * - side：屏幕左/右边缘的箭头 + 竖向光带，提示"从这边来"
   * @param {number} ms 持续毫秒（=出场动画时长）
   */
  spawnWarn(x, y, kind, ms = 600, fromLeft = true) {
    const S = this.scene;
    const W = GAME_WIDTH, H = GAME_HEIGHT;
    if (kind === 'side') {
      const ex = fromLeft ? 8 : W - 8;
      const band = S.add.rectangle(fromLeft ? 6 : W - 6, y, 12, 60, 0xffdd66, 0.35).setDepth(150);
      const arrow = S.add.text(ex + (fromLeft ? 12 : -12), y, fromLeft ? '▶' : '◀', {
        fontSize: '18px', fill: '#ffdd66', fontFamily: FONT_ROUND, stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5).setDepth(151);
      S.tweens.add({ targets: [band, arrow], alpha: 0, x: fromLeft ? ex + 20 : ex - 20, duration: ms, onComplete: () => { band.destroy(); arrow.destroy(); } });
      return;
    }
    const color = kind === 'summon' ? 0xff3344 : kind === 'airdrop' ? 0xffffff : 0x8a6a3a;
    const ring = S.add.circle(x, y, 4).setStrokeStyle(3, color, 0.9).setDepth(150);
    ring.setFillStyle(); // 空心圈（默认白色实心会把地面盖住）
    // Phaser 的 Arc 改 radius 属性不会重绘几何体，必须用 setRadius（tween 一个代理值 + onUpdate）
    const proxy = { r: 4 };
    S.tweens.add({ targets: proxy, r: 26, duration: ms, ease: 'Cubic.Out',
      onUpdate: () => ring.setRadius(proxy.r), onComplete: () => ring.destroy() });
    if (kind === 'summon') {
      const icon = S.add.text(x, y - 2, '⚠', { fontSize: '16px', fill: '#ff5566', fontFamily: FONT_ROUND, stroke: '#000', strokeThickness: 3 }).setOrigin(0.5).setDepth(151);
      S.tweens.add({ targets: icon, scale: 1.3, duration: 160, yoyo: true, repeat: 2, onComplete: () => icon.destroy() });
      // 第二圈延迟脉冲
      const ring2 = S.add.circle(x, y, 4).setStrokeStyle(2, color, 0.6).setDepth(150);
      ring2.setFillStyle();
      const proxy2 = { r: 4 };
      S.tweens.add({ targets: proxy2, r: 34, alpha: 0, duration: ms * 0.9, delay: ms * 0.3,
        onUpdate: () => ring2.setRadius(proxy2.r), onComplete: () => ring2.destroy() });
    } else if (kind === 'burrow') {
      // 土堆：中心小土包随圈扩大
      const mound = S.add.ellipse(x, y + 6, 8, 4, 0x6a4a2a, 0.8).setDepth(149);
      S.tweens.add({ targets: mound, scaleX: 2.2, scaleY: 1.6, alpha: 0, duration: ms, onComplete: () => mound.destroy() });
    }
  }

  /** 城墙受击：碎屑 + 红光 + 震屏 */
  wallHit(x, wallY, damage) {
    for (let i = 0; i < fx.particles(6); i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const d = 12 + Math.random() * 18;
      const p = this.scene.add.circle(x, wallY, 2 + Math.random() * 2, 0x9a7752).setDepth(150);
      this.scene.tweens.add({
        targets: p, x: x + Math.cos(a) * d, y: wallY + Math.sin(a) * d,
        alpha: 0, duration: 300 + Math.random() * 200, onComplete: () => p.destroy(),
      });
    }
    const flash = this.scene.add.circle(x, wallY, 18, 0xff2222, 0.45).setDepth(149);
    this.scene.tweens.add({ targets: flash, scaleX: 2.2, scaleY: 2.2, alpha: 0, duration: 280, onComplete: () => flash.destroy() });
    fx.shake(this.scene, 120, 0.006);
  }

  /** 镭射：从英雄到屏幕顶部的垂直贯穿光束 */
  laserBeam(fromCol, fromRow, toCol) {
    const from = gridToPixel(fromCol, fromRow);
    const to = gridToPixel(toCol, -1);
    const g = this.scene.add.graphics().setDepth(155);
    g.lineStyle(6, 0xff2266, 0.35);
    g.lineBetween(from.x, from.y, to.x, to.y);
    g.lineStyle(2, 0xff88aa, 0.95);
    g.lineBetween(from.x, from.y, to.x, to.y);
    this.scene.tweens.add({ targets: g, alpha: 0, duration: 260, onComplete: () => g.destroy() });
  }

  /** 无人机一次性小爆炸 */
  droneStrike(x, y, radiusPx) {
    const r = this.scene.add.circle(x, y, 4, 0x88ddff, 0.5).setDepth(150);
    this.scene.tweens.add({ targets: r, scaleX: radiusPx / 4, scaleY: radiusPx / 4, alpha: 0, duration: 220, onComplete: () => r.destroy() });
  }

  // ==================== 飘字 ====================

  /**
   * 飘字。v9.48 打击感增强 → v9.49 Q 版强反馈：
   * - 圆润字体（FONT_ROUND）
   * - opts.badge：数字后面垫一个半透明深色胶囊底，任何背景上都看得清
   * - opts.pop：出场从 popScale 倍弹回 1 倍（暴击/致死用），比静态大字更抓眼
   * - opts.jitter：水平随机偏移，避免高攻速时同一敌人的数字完全重叠成一坨
   * - opts.duration：停留时长（默认 0.6s，暴击 0.9s）
   * - opts.rise：上飘速度 px/s（默认 28；致死用 60 飞得更明显）
   * 前 4 个参数与旧调用完全兼容（opts 可省略）。
   * @param {object} [opts] { jitter?, pop?, popScale?, duration?, rise?, badge?, badgeColor? }
   */
  floatingText(x, y, text, color = '#ffffff', fontSize = 10, opts = {}) {
    const { jitter = 0, pop = false, popScale = 1.8, duration = 0.6, rise = 28, badge = false, badgeColor = 0x1a1020 } = opts;
    const S = this.scene;
    const jx = jitter ? (Math.random() * 2 - 1) * jitter : 0;
    const jy = jitter ? (Math.random() * 2 - 1) * jitter * 0.5 : 0;
    const t = S.add.text(0, 0, text, {
      fontSize: `${fontSize}px`, fill: color, fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: pop ? 4 : 2,
    }).setOrigin(0.5);
    // 有 badge 时用 container 打包（底+字一起动）；否则单文本直接挂场景
    let root, bg = null;
    if (badge) {
      const w = (t.width || fontSize * text.length * 0.7) + 12;
      bg = S.add.rectangle(0, 0, w, fontSize + 10, badgeColor, 0.75).setOrigin(0.5).setStrokeStyle(1.5, color, 0.9);
      root = S.add.container(0, 0, [bg, t]);
    } else {
      root = t;
    }
    root.setPosition(x + jx, y + jy).setDepth(200);
    if (pop && S.tweens?.add) {
      // 弹跳：先放大再回落到 1 倍（Back.Out 自带过冲，数字有"砸下来"的感觉）
      root.setScale(popScale);
      S.tweens.add({ targets: root, scaleX: 1, scaleY: 1, duration: 260, ease: 'Back.Out' });
    }
    this.floatingTexts.push({ text: root, bg, timer: duration, startY: y + jy, duration, rise });
  }

  update(dt) {
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.timer -= dt; f.startY -= f.rise * dt;
      f.text.setPosition(f.text.x, f.startY);
      f.text.setAlpha(Math.max(0, f.timer / f.duration));
      if (f.timer <= 0) { f.text.destroy(); this.floatingTexts.splice(i, 1); } // container.destroy 会连带销毁 bg
    }
  }
}
