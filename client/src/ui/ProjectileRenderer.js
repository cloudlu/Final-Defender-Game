import { gridToPixel } from '../engine/GridConstants.js';
import { BLEND_ADD } from './EffectsLayer.js';
import { glowCircle, setCircleRadius } from './FxHelper.js';

/**
 * ProjectileRenderer: 弹道持久化渲染（v9.24）。
 * 旧实现每帧为每个弹道 new 两个 circle、70ms 后 destroy——残影式，无方向无拖尾，
 * 30 弹道同屏每秒创建 ~1800 个对象。
 * 现在：每个弹道 id 对应一组持久 sprite（弹头 + 光晕 + 拖尾段），每帧同步位置，弹道消失即回收复用。
 *
 * 弹头造型按 skillId 分：
 *   attack     枪弹：白芯 + 暖色光晕，细长拖尾
 *   thermobaric 炮弹：橙色大弹头 + 火焰拖尾
 *   dryice     冰弹：青白菱形 + 冰晶拖尾
 *   merc_*     佣兵弹：专属色 + 更粗的拖尾
 *   默认       技能色圆 + 光晕
 */

/** 每种弹道的视觉参数 */
export const PROJ_STYLES = {
  attack:      { core: 0xffffff, glow: 0xffdd88, trail: 0xffcc66, trailLen: 7, shape: 'bullet', stretch: 2.2 },
  thermobaric: { core: 0xfff0a0, glow: 0xff8800, trail: 0xff6600, trailLen: 9, shape: 'orb',     stretch: 1.0, trailW: 1.6 },
  dryice:      { core: 0xffffff, glow: 0x88ddff, trail: 0x66ccff, trailLen: 7, shape: 'diamond',  stretch: 1.3 },
  fuelbomb:    { core: 0xffe080, glow: 0xff5500, trail: 0xff4400, trailLen: 8, shape: 'orb',     stretch: 1.0, trailW: 1.5 },
  split:       { core: 0xffffff, glow: 0xffcc66, trail: 0xffcc66, trailLen: 4, shape: 'bullet',  stretch: 1.8, scale: 0.6 },
};

export const ENEMY_SHOT_STYLE = { core: 0xff88bb, glow: 0xff2266, trail: 0xff4488, trailLen: 6, shape: 'orb', stretch: 1.0 };

export class ProjectileRenderer {
  /**
   * @param {Phaser.Scene} scene
   * @param {number} [baseDepth=120]
   */
  constructor(scene, baseDepth = 120) {
    this.scene = scene;
    this.baseDepth = baseDepth;
    this.live = new Map();   // key → { head, glow, trailSegs[], history[] }
    this.pool = { trail: [], glow: [], head: {} }; // 按用途分池；head 再按 shape 分（rect/circle 不能互换）
  }

  /** 主入口：每帧调用。projectiles: 引擎弹道数组；enemyShots: 敌方弹数组 */
  sync(projectiles, enemyShots = []) {
    const seen = new Set();
    for (const p of projectiles) { if (p.alive) seen.add(`p${p.id}`); }
    for (let i = 0; i < enemyShots.length; i++) { if (enemyShots[i].alive) seen.add(`e${i}`); }
    // 先回收再创建：让本帧新弹道能立刻复用刚回池的 sprite（否则池会膨胀到 2 倍）
    for (const [key, entry] of this.live) {
      if (!seen.has(key)) this._release(key, entry);
    }
    for (const p of projectiles) {
      if (!p.alive) continue;
      const style = this._styleFor(p);
      const dir = this._dirOf(p);
      this._updateOne(`p${p.id}`, p.col, p.row, p.size || 3, style, dir, p.trail, 0);
    }
    for (let i = 0; i < enemyShots.length; i++) {
      const s = enemyShots[i];
      if (!s.alive) continue;
      this._updateOne(`e${i}`, s.col, s.row, 5, ENEMY_SHOT_STYLE, { x: 0, y: 1 }, null, 1);
    }
  }

  _styleFor(p) {
    if (p.skillId === 'attack' && (p.splitGen || 0) > 0) return PROJ_STYLES.split; // 分裂小弹
    if (p.skillId && PROJ_STYLES[p.skillId]) {
      const base = PROJ_STYLES[p.skillId];
      // 引擎给的 color（巨大化变色）覆盖光晕/拖尾色——此前 colorOverride 存了但没用，弹色变化丢失
      if (p.color && p.color !== 0xffffff) return { ...base, glow: p.color, trail: p.color, colorOverride: p.color };
      return base;
    }
    // 佣兵弹 / 其他：用弹道自带颜色
    return { core: 0xffffff, glow: p.color || 0xffffff, trail: p.color || 0xffffff, trailLen: 6, shape: 'orb', stretch: 1.0, trailW: 1.4, glowFromColor: true };
  }

  /** 弹道朝向（单位向量）。方向弹用 dirX/dirY；追踪弹用上一帧位置差；兜底向上 */
  _dirOf(p) {
    if (p.directional && (p.dirX || p.dirY)) {
      const len = Math.hypot(p.dirX, p.dirY) || 1;
      return { x: p.dirX / len, y: p.dirY / len };
    }
    return null; // 由 _updateOne 用历史位置推断
  }

  _updateOne(key, col, row, size, style, dir, engineTrail, isEnemy) {
    const pos = gridToPixel(col, row);
    let e = this.live.get(key);
    if (!e) {
      e = this._acquire(key, style, isEnemy);
      this.live.set(key, e);
    }
    // 方向：优先显式方向，否则用历史位置差
    if (!dir && e.history.length) {
      const dx = pos.x - e.history[e.history.length - 1].x, dy = pos.y - e.history[e.history.length - 1].y;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) dir = { x: dx / len, y: dy / len };
    }
    if (!dir) dir = { x: 0, y: -1 };
    e.history.push({ x: pos.x, y: pos.y });
    if (e.history.length > 24) e.history.shift();

    // 拖尾采样点：优先引擎 trail（追踪弹真实路径），否则历史位置
    const pts = [];
    if (engineTrail && engineTrail.length) {
      for (let i = engineTrail.length - 1, n = 0; i >= 0 && n < style.trailLen; i--, n++) {
        pts.push(gridToPixel(engineTrail[i].col, engineTrail[i].row));
      }
    } else {
      const step = Math.max(1, Math.floor(e.history.length / style.trailLen));
      for (let i = e.history.length - 1, n = 0; i >= 0 && n < style.trailLen; i -= step, n++) {
        pts.push(e.history[i]);
      }
    }

    const angle = Math.atan2(dir.y, dir.x) * 180 / Math.PI;
    // v9.28 尺寸：由引擎 p.size 驱动（基准 2 = 无巨大化）。此前重构时 size 参数未使用——巨大化被动视觉完全丢失
    const sizeScale = Math.max(0.5, (size || 2) / 2);
    const isGiant = sizeScale > 1.15; // 巨大化弹：专属视觉（更亮更粗）
    // 拖尾段：沿采样点，从近到远渐细渐淡
    const tw = (style.trailW || 1.2) * sizeScale;
    for (let i = 0; i < e.trailSegs.length; i++) {
      const seg = e.trailSegs[i];
      const pt = pts[i];
      if (!pt) { seg.setVisible(false); continue; }
      seg.setVisible(true);
      const t = (i + 1) / e.trailSegs.length;
      seg.setPosition(pt.x, pt.y);
      seg.setAngle(angle);
      seg.setScale(tw * (1 - t * 0.7), tw * (1 - t * 0.7) * 2.2);
      seg.setAlpha((1 - t) * (isGiant ? 0.8 : 0.55));
    }
    // 光晕 + 弹头
    e.glow.setPosition(pos.x, pos.y);
    e.glow.setAlpha((isGiant ? 0.5 : 0.35) + 0.15 * Math.sin(this.scene.time.now / 60));
    if (e.glow.__radius !== undefined) setCircleRadius(e.glow, 8 * sizeScale);
    e.head.setPosition(pos.x, pos.y);
    e.head.setAngle(style.shape === 'diamond' ? 45 : angle);
    const s = (style.scale ?? 1) * sizeScale;
    e.head.setScale(s * style.stretch, s);
  }

  _acquire(key, style, isEnemy) {
    const S = this.scene.add, D = this.baseDepth + (isEnemy ? 2 : 0);
    const trailSegs = [];
    for (let i = 0; i < style.trailLen; i++) {
      // 池按用途分（trail/glow/head），避免"矩形弹头"和"矩形拖尾段"混池取错
      const seg = this.pool.trail.pop() || S.rectangle(0, 0, 3, 3, style.trail);
      seg.setFillStyle(style.trail).setDepth(D - 2).setBlendMode(BLEND_ADD).setVisible(true).setAlpha(1).setScale(1, 1);
      trailSegs.push(seg);
    }
    // 光晕：圆贴图 Image（加法混合）——比 Shape 圆 draw call 更低，且支持 tint/复用
    let glow = this.pool.glow.pop();
    if (!glow) glow = glowCircle(this.scene, 0, 0, 8, style.glow, 0.4);
    if (glow.setTint) glow.setTint(style.glow); else glow.setFillStyle(style.glow);
    glow.setAlpha(0.4).setDepth(D - 1).setBlendMode(BLEND_ADD).setVisible(true);
    let head;
    const shape = style.shape;
    if (shape === 'diamond') {
      head = (this.pool.head.diamond ||= []).pop() || S.rectangle(0, 0, 6, 6, style.core);
      head.setFillStyle(style.core).setDisplaySize(6, 6).setDepth(D).setVisible(true).setAlpha(1);
    } else if (shape === 'bullet') {
      head = (this.pool.head.bullet ||= []).pop() || S.rectangle(0, 0, 8, 3, style.core);
      head.setFillStyle(style.core).setDisplaySize(8, 3).setDepth(D).setVisible(true).setAlpha(1);
    } else {
      head = (this.pool.head.orb ||= []).pop() || S.circle(0, 0, 5, style.core);
      head.setFillStyle(style.core).setRadius(5).setDepth(D).setVisible(true).setAlpha(1).setScale(1, 1);
    }
    if (head.setStrokeStyle && shape !== 'diamond') head.setStrokeStyle(1, style.glow, 0.9);
    return { head, glow, trailSegs, history: [], kind: shape };
  }

  _release(key, e) {
    this.live.delete(key);
    for (const seg of e.trailSegs) { seg.setVisible(false); this.pool.trail.push(seg); }
    e.glow.setVisible(false); this.pool.glow.push(e.glow);
    e.head.setVisible(false); (this.pool.head[e.kind] ||= []).push(e.head);
  }

  /** 场景销毁时调用（scene.restart 前的 display list 会自动清理，这里只清引用） */
  destroy() {
    for (const [, e] of this.live) { e.head.destroy(); e.glow.destroy(); for (const s of e.trailSegs) s.destroy(); }
    for (const o of this.pool.trail) o.destroy();
    for (const o of this.pool.glow) o.destroy();
    for (const k of Object.keys(this.pool.head)) for (const o of this.pool.head[k]) o.destroy();
    this.live.clear();
    this.pool = { trail: [], glow: [], head: {} };
  }
}
