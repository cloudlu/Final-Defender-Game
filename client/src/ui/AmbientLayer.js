import { GAME_WIDTH, GAME_HEIGHT, GRID } from '../engine/GridConstants.js';
import { BLEND_ADD } from './EffectsLayer.js';

/**
 * AmbientLayer: 环境动态层（v9.23 美术升级第二步）。
 * 解决"背景是一张静态图"的单调感，三件事：
 *  1. 视差雾层：2 条缓慢水平漂移的半透明雾带（在背景之上、战场之下），产生深度感
 *  2. 章节天气粒子：由 chapters.json.weather 驱动，每种天气有独立的运动规则
 *  3. 氛围光：按章节天空色在画面上、下各加一团柔和色晕（低 alpha），统一色调
 * 只做视觉，不持有游戏状态。destroy() 清理全部对象与 timer。
 */

/** 天气定义：粒子数/颜色/尺寸/速度/方向/摆动。dir: +1 向下, -1 向上, 0 水平 */
export const WEATHER_DEFS = {
  // v9.50 Q 版：雾团在亮绿草地上像"气泡"——白雾 + 低 alpha + 扁椭圆（原来是灰蓝 0.07 的 40~90px 正圆，暗背景下是雾、亮背景下是气泡）
  mist:    { count: 9,  color: 0xffffff, alpha: 0.07, size: [50, 100], vy: [2, 6],    vx: [6, 14],  dir: 1,  sway: 0,   shape: 'blob', drift: 1 },
  spores:  { count: 22, color: 0xc8ffb0, alpha: 0.55, size: [1, 2.4], vy: [-10, -4], vx: [-6, 6],  dir: -1, sway: 14,  shape: 'dot',  glow: true },
  embers:  { count: 26, color: 0xff9a3c, alpha: 0.8,  size: [1.2, 2.8], vy: [-34, -14], vx: [-10, 10], dir: -1, sway: 18, shape: 'dot', glow: true },
  rain:    { count: 46, color: 0x9fb8d8, alpha: 0.35, size: [1, 1.6], vy: [260, 360], vx: [-30, -10], dir: 1, sway: 0,  shape: 'streak' },
  ash:     { count: 30, color: 0xd0d0d0, alpha: 0.4,  size: [1, 2.2], vy: [14, 30],  vx: [-12, 4],  dir: 1,  sway: 22, shape: 'dot' },
  void:    { count: 20, color: 0xc08aff, alpha: 0.6,  size: [1, 2.6], vy: [-12, -3], vx: [-4, 4],   dir: -1, sway: 8,  shape: 'dot', glow: true },
  petals:  { count: 16, color: 0xffb0c8, alpha: 0.75, size: [2, 3.4], vy: [18, 34],  vx: [10, 30],  dir: 1,  sway: 30, shape: 'petal' },
  leaves:  { count: 16, color: 0x8fd070, alpha: 0.7,  size: [2, 3.6], vy: [16, 30],  vx: [14, 34],  dir: 1,  sway: 34, shape: 'petal' },
  none:    { count: 0 },
};

export class AmbientLayer {
  /**
   * @param {Phaser.Scene} scene
   * @param {{ sky: string[] }} theme 章节背景主题（取天空色做氛围光/雾色）
   * @param {string} weather 天气 id（WEATHER_DEFS 的键）
   */
  constructor(scene, theme, weather = 'none') {
    this.scene = scene;
    this.theme = theme;
    this.def = WEATHER_DEFS[weather] || WEATHER_DEFS.none;
    this.particles = [];
    this.fogBands = [];
    this.glows = [];
    this.alive = true;
    this.time = 0;

    this._buildGlows();
    this._buildFogBands();
    this._buildParticles();

    // 用 scene 的 Clock 驱动（场景暂停时自动停）；delay 33ms ≈ 30fps，与战斗节奏一致
    this.timer = scene.time.addEvent({ delay: 33, loop: true, callback: () => this.step(1 / 30) });
  }

  /** 氛围光：上/下各一团柔光，颜色取天空色，极低 alpha */
  _buildGlows() {
    const skyTop = this.theme?.sky?.[0] || '#0a0a1e';
    const skyBot = this.theme?.sky?.[2] || '#1e1a3e';
    const mk = (x, y, r, hex, a) => {
      const g = this.scene.add.circle(x, y, r, hex, a).setDepth(1);
      g.setBlendMode(BLEND_ADD);
      this.glows.push(g);
      return g;
    };
    mk(GAME_WIDTH * 0.78, 90, 190, skyBot, 0.10);  // 月亮周围
    mk(GAME_WIDTH * 0.2, GAME_HEIGHT * 0.5, 260, skyTop, 0.12); // 左下角暗部补光
  }

  /** 视差雾带：两条，不同速度/高度，制造深度。v9.49 Q 版：白色柔雾（原章节深紫雾在亮背景上显灰）。
   * v9.50：截图中 46~62px 高的椭圆在纯绿草地上像"气泡"——改成更扁（22~30px）、更宽、更淡（0.04），
   * 且贴地平线（敌人区上部 1~3 行），远处薄雾才有纵深感 */
  _buildFogBands() {
    const fogHex = 0xffffff;
    const horizon = GRID.OFFSET_Y + GRID.CELL_SIZE * 1.2;
    for (let i = 0; i < 2; i++) {
      const band = this.scene.add.ellipse(
        GAME_WIDTH * (i === 0 ? 0.3 : 0.75), horizon + i * GRID.CELL_SIZE * 1.4,
        GAME_WIDTH * (i === 0 ? 1.6 : 1.3), 22 + i * 8, fogHex, i === 0 ? 0.045 : 0.035,
      ).setDepth(2);
      band.vx = (i === 0 ? 6 : -4);
      this.fogBands.push(band);
    }
  }

  _buildParticles() {
    const d = this.def;
    if (!d.count) return;
    for (let i = 0; i < d.count; i++) {
      const size = rand(d.size[0], d.size[1]);
      let obj;
      if (d.shape === 'blob') {
        // 扁椭圆（宽 2×size、高 0.7×size）：贴着地面的薄雾，不是圆气泡
        obj = this.scene.add.ellipse(rand(0, GAME_WIDTH), rand(0, GAME_HEIGHT), size * 2, size * 0.7, d.color, d.alpha).setDepth(3);
        obj.setBlendMode(BLEND_ADD);
      } else if (d.shape === 'streak') {
        // 雨丝：细长矩形，角度跟随速度方向
        const vx = rand(d.vx[0], d.vx[1]), vy = rand(d.vy[0], d.vy[1]);
        obj = this.scene.add.rectangle(rand(0, GAME_WIDTH), rand(0, GAME_HEIGHT), 1, size * 10, d.color, d.alpha).setDepth(3);
        obj.setAngle(Math.atan2(vy, vx) * 180 / Math.PI - 90);
      } else if (d.shape === 'petal') {
        obj = this.scene.add.ellipse(rand(0, GAME_WIDTH), rand(0, GAME_HEIGHT), size * 2, size, d.color, d.alpha).setDepth(3);
      } else {
        obj = this.scene.add.circle(rand(0, GAME_WIDTH), rand(0, GAME_HEIGHT), size, d.color, d.alpha).setDepth(3);
        if (d.glow) obj.setBlendMode(BLEND_ADD);
      }
      this.particles.push({
        obj,
        vx: rand(d.vx[0], d.vx[1]),
        vy: rand(d.vy[0], d.vy[1]),
        phase: rand(0, Math.PI * 2),
        sway: d.sway || 0,
        spin: d.shape === 'petal' ? rand(-120, 120) : 0,
        baseAlpha: d.alpha * rand(0.6, 1),
      });
    }
  }

  /** 推进一帧。dt 秒。 */
  step(dt) {
    if (!this.alive) return;
    this.time += dt;
    const d = this.def;

    // 雾带漂移（速度极慢，与静态剪影形成视差）
    for (const b of this.fogBands) {
      b.x += b.vx * dt;
      if (b.x > GAME_WIDTH + b.width / 2) b.x = -b.width / 2;
      if (b.x < -b.width / 2) b.x = GAME_WIDTH + b.width / 2;
    }

    // 粒子
    const top = -30, bottom = GAME_HEIGHT + 30, left = -40, right = GAME_WIDTH + 40;
    for (const p of this.particles) {
      const swayX = p.sway ? Math.sin(this.time * 2.2 + p.phase) * p.sway : 0;
      p.obj.x += (p.vx + swayX) * dt;
      p.obj.y += p.vy * dt;
      if (p.spin) p.obj.angle += p.spin * dt;
      // 出界回收：按运动方向从另一端重进
      if (d.dir >= 0 && p.obj.y > bottom) { p.obj.y = top; p.obj.x = rand(0, GAME_WIDTH); }
      if (d.dir < 0 && p.obj.y < top) { p.obj.y = bottom; p.obj.x = rand(0, GAME_WIDTH); }
      if (p.obj.x < left) p.obj.x = right;
      if (p.obj.x > right) p.obj.x = left;
      // 火花类：闪烁
      if (d.glow) p.obj.setAlpha(p.baseAlpha * (0.55 + 0.45 * Math.sin(this.time * 6 + p.phase)));
    }
  }

  destroy() {
    this.alive = false;
    this.timer?.remove();
    for (const p of this.particles) p.obj.destroy();
    for (const b of this.fogBands) b.destroy();
    for (const g of this.glows) g.destroy();
    this.particles = [];
    this.fogBands = [];
    this.glows = [];
  }
}

function rand(a, b) { return a + Math.random() * (b - a); }
