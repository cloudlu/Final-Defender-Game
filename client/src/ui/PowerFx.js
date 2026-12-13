import { GAME_WIDTH } from '../engine/GridConstants.js';

/**
 * PowerFx: 战力变化反馈层（v9.42，主菜单专用）。
 *
 * 背景：战力是玩家唯一的"变强"指标，但此前 5 个改战力的入口（装备穿戴/强化/升品、
 * 宝石镶入/洗练/合成、佣兵升级/升品、全局强化、抽卡）**没有任何统一的战力变化提示**——
 * 主菜单战力数字只在关掉面板后才重算（面板开着时被遮住看不到），各面板 toast 只说
 * "强化 → Lv.3"或"净增 +N"（后者还是宝石单颗评分，不是总战力）。
 *
 * 现在：每次战力变化 → 屏幕中上方弹大字「⚡ 战力 +128」，数字从旧值滚到新值，
 * 带金色描边光晕 + 轻微闪光；连续触发时**原位叠加**（不重影，显示累计增量）。
 * 增幅越大字越大、闪越亮（爽感分级）。
 */
export class PowerFx {
  /** 连续两次变化间隔小于此值（ms）视为同一波，合并显示 */
  static MERGE_MS = 900;

  constructor(scene) {
    this.scene = scene;
    this.active = null; // { text, sub, glow, from, to, delta, startedAt }
  }

  /**
   * 展示战力变化。delta=0 不显示。
   * @param {number} before 变化前总战力
   * @param {number} after 变化后总战力
   * @param {{reason?: string}} [opts] reason 可选说明（如"强化"），显示在副标题
   */
  show(before, after, opts = {}) {
    const S = this.scene;
    const delta = Math.round(after) - Math.round(before);
    if (delta === 0) return;
    const now = S.time.now;
    // 合并：短时间内连续变化 → 累计增量，起点取最早那次的前值
    if (this.active && now - this.active.startedAt < PowerFx.MERGE_MS && Math.sign(delta) === Math.sign(this.active.delta)) {
      this.active.to = Math.round(after);
      this.active.delta += delta;
      this.active.startedAt = now;
      this._relayout();
      this._pulse();
      return;
    }
    this.clear();
    const up = delta > 0;
    // 爽感分级：+1% 小、+5% 中、+15% 大
    const pct = Math.abs(delta) / Math.max(1, Math.abs(before));
    const tier = pct >= 0.15 ? 3 : pct >= 0.05 ? 2 : 1;
    const size = up ? [26, 34, 44][tier - 1] : 22;
    const color = up ? (tier === 3 ? '#ffe060' : tier === 2 ? '#ffcc44' : '#aaff88') : '#cc8899';
    const y = 150;
    const bg = S.add.rectangle(GAME_WIDTH / 2, y, 360, tier === 3 ? 86 : 72, 0x000000, 0.55)
      .setStrokeStyle(2, up ? (tier === 3 ? 0xffdd44 : 0x88aa66) : 0x554455, 0.9)
      .setDepth(810).setAlpha(0);
    const text = S.add.text(GAME_WIDTH / 2, y - 10, '', {
      fontSize: `${size}px`, fill: color, fontFamily: 'Arial', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 4, align: 'center',
    }).setOrigin(0.5).setDepth(812).setAlpha(0).setScale(0.6);
    const sub = S.add.text(GAME_WIDTH / 2, y + 20, '', {
      fontSize: '12px', fill: '#ddeecc', fontFamily: 'Arial',
      stroke: '#000000', strokeThickness: 2,
    }).setOrigin(0.5).setDepth(812).setAlpha(0);
    this.active = { text, sub, bg, from: Math.round(before), to: Math.round(after), delta, startedAt: now, tier, reason: opts.reason };
    // 入场：弹一下
    S.tweens.add({ targets: [text, sub, bg], alpha: 1, duration: 120 });
    S.tweens.add({ targets: text, scale: 1, duration: 260, ease: 'Back.easeOut' });
    this._roll();
    this._pulse();
    if (up && tier >= 2) S.cameras.main.flash(tier === 3 ? 260 : 140, 255, 220, 110);
    // 自动消失
    S.tweens.add({ targets: [text, sub, bg], alpha: 0, delay: 1100 + tier * 150, duration: 350, onComplete: () => this._destroyIf(this.active) });
  }

  /** 数字从 from 滚到 to（用 tween 的进度值驱动，不手动轮询 scene.time——场景暂停时不会无限排队） */
  _roll() {
    const a = this.active; if (!a) return;
    const from = a.from, to = a.to;
    const driver = { k: 0 };
    this._rollTween?.stop();
    this._rollTween = this.scene.tweens.add({
      targets: driver, k: 1, duration: 320, ease: 'Cubic.easeOut',
      onUpdate: () => { if (this.active === a) a.text.setText(`⚡ 战力 ${Math.round(from + (to - from) * driver.k)}`); },
      onComplete: () => { if (this.active === a) this._relayout(); },
    });
  }

  /** 稳定态文案：总量 + 增量 + 百分比 + 原因 */
  _relayout() {
    const a = this.active; if (!a) return;
    const sign = a.delta >= 0 ? '+' : '';
    const pct = (Math.abs(a.delta) / Math.max(1, Math.abs(a.to - a.delta)) * 100).toFixed(1);
    a.text.setText(`⚡ 战力 ${a.to}  ${sign}${a.delta}`);
    a.sub.setText(`(${sign}${pct}%)${a.reason ? `  ${a.reason}` : ''}`);
  }

  /** 每次变化让卡牌轻微脉冲一下（合并触发时也能感知到"又涨了"） */
  _pulse() {
    const a = this.active; if (!a) return;
    this.scene.tweens.killTweensOf(a.bg);
    a.bg.setScale(1.08);
    this.scene.tweens.add({ targets: a.bg, scale: 1, duration: 180, ease: 'Quad.easeOut' });
  }

  _destroyIf(a) {
    if (this.active !== a) return;
    a.text.destroy(); a.sub.destroy(); a.bg.destroy();
    this.active = null;
  }

  clear() {
    this._rollTween?.stop(); this._rollTween = null;
    if (!this.active) return;
    const a = this.active;
    this.scene.tweens.killTweensOf([a.text, a.sub, a.bg]);
    a.text.destroy(); a.sub.destroy(); a.bg.destroy();
    this.active = null;
  }

  destroy() { this.clear(); }
}
