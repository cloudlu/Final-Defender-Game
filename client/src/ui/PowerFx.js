import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { fx } from './FxSettings.js';

/**
 * PowerFx: 战力变化飘字（v9.42，主菜单专用）。
 *
 * 背景：战力是玩家唯一的"变强"指标，但此前 5 个改战力的入口**没有任何统一的战力变化提示**——
 * 主菜单战力数字只在关掉面板后才重算，各面板 toast 只说"强化 → Lv.3"或"净增 +N"（后者还是宝石单颗评分）。
 *
 * 现在每次战力变化 → 从主菜单右上角的战力数字处**飘出「+128 战力」**，向上飘并淡出。
 * 只显示增量，不显示总量/百分比/底板——玩家要的是"我涨了多少"这一个信息。
 * 连续触发时合并累计（连点两次强化 → 一张「+80 战力」而不是两张重叠）。
 * 涨得越多字越大、颜色越亮（爽感分级）；降战力灰红小字。
 */
export class PowerFx {
  /** 连续两次同向变化间隔小于此值（ms）合并为一张 */
  static MERGE_MS = 900;
  /** 起飘点：主菜单资源行（y = GAME_HEIGHT - 118） */
  static ORIGIN_Y = GAME_HEIGHT - 118;
  static ORIGIN_X = GAME_WIDTH / 2 + 180;

  constructor(scene) {
    this.scene = scene;
    this.items = []; // [{ text, delta, startedAt, sign }]
  }

  /**
   * @param {number} before 变化前总战力
   * @param {number} after 变化后总战力
   */
  show(before, after) {
    const S = this.scene;
    const delta = Math.round(after) - Math.round(before);
    if (delta === 0) return;
    const now = S.time.now;
    // 合并：短时间内同向连续变化 → 累计到同一张
    const mergeTarget = this.items.find(it => now - it.startedAt < PowerFx.MERGE_MS && Math.sign(it.delta) === Math.sign(delta));
    if (mergeTarget) {
      mergeTarget.delta += delta;
      mergeTarget.startedAt = now;
      mergeTarget.text.setText(this._label(mergeTarget.delta));
      this._bump(mergeTarget);
      return;
    }
    const up = delta > 0;
    // 爽感分级：+1% 小、+5% 中、+15% 大
    const pct = Math.abs(delta) / Math.max(1, Math.abs(before));
    const tier = pct >= 0.15 ? 3 : pct >= 0.05 ? 2 : 1;
    const size = up ? [26, 34, 44][tier - 1] : 22;
    const color = up ? (tier === 3 ? '#ffe060' : tier === 2 ? '#ffcc44' : '#aaff88') : '#cc8899';
    const text = S.add.text(PowerFx.ORIGIN_X, PowerFx.ORIGIN_Y, this._label(delta), {
      fontSize: `${size}px`, fill: color, fontFamily: 'Arial', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 4, align: 'center',
    }).setOrigin(0.5).setDepth(812).setScale(0.5).setAlpha(0);
    const item = { text, delta, startedAt: now, up, tier };
    this.items.push(item);
    // 入场：弹出 → 上飘 → 淡出
    S.tweens.add({ targets: text, alpha: 1, scale: 1.25, duration: 140, ease: 'Back.easeOut' });
    S.tweens.add({ targets: text, scale: 1, duration: 120, delay: 140 });
    S.tweens.add({ targets: text, y: PowerFx.ORIGIN_Y - (90 + tier * 20), duration: 1100 + tier * 150, ease: 'Cubic.easeOut' });
    S.tweens.add({ targets: text, alpha: 0, delay: 700 + tier * 150, duration: 450, onComplete: () => this._remove(item) });
    if (up && tier >= 2) fx.flash(S, tier === 3 ? 220 : 120, 255, 220, 110);
  }

  _label(delta) {
    return `${delta >= 0 ? '+' : ''}${delta} 战力`;
  }

  /** 合并触发时让飘字重新弹一下（感知到"又涨了"），并延续上飘/淡出 */
  _bump(item) {
    const S = this.scene;
    S.tweens.killTweensOf(item.text);
    S.tweens.add({ targets: item.text, scale: 1.35, duration: 90, yoyo: true, ease: 'Quad.easeOut' });
    S.tweens.add({ targets: item.text, y: item.text.y - 40, duration: 800, ease: 'Cubic.easeOut' });
    S.tweens.add({ targets: item.text, alpha: 0, delay: 600, duration: 400, onComplete: () => this._remove(item) });
  }

  _remove(item) {
    const i = this.items.indexOf(item);
    if (i < 0) return;
    this.items.splice(i, 1);
    item.text.destroy();
  }

  clear() {
    for (const it of this.items) {
      this.scene.tweens.killTweensOf(it.text);
      it.text.destroy();
    }
    this.items = [];
  }

  destroy() { this.clear(); }
}
