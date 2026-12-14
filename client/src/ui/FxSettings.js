/**
 * FxSettings：战斗特效强度的唯一入口（v9.54）。
 *
 * 背景：玩家反映"特效太晃"。此前 26 处 `cameras.main.shake/flash` 散在 7 个文件直接调相机，
 * 没有统一入口——想加"减少动效"开关要改 7 处，且新增特效必然绕过。
 * 现在**所有**震屏/闪光/飘字/命中粒子都经过这里，由三档强度统一控制：
 *
 *   full     完整（默认）       —— 与历史行为一致
 *   reduced  精简（推荐）       —— 震屏强度 ×0.4、时长 ×0.6；去掉高频小震屏；全屏闪光 ×0.5；
 *                                  普通命中不飘字（暴击/击杀/秒杀仍飘）；命中粒子减半
 *   off      关闭震屏/闪光      —— 震屏/全屏闪光完全关闭，飘字/粒子同 reduced
 *
 * 高频震屏（暴击 hitImpact / 电磁 lightningBeam）在 reduced 及以下直接不触发——
 * 高攻速下它们是"画面一直在抖"的主因；低频大事件（BOSS 狂暴/死亡/墙被撞）保留但减弱，
 * 保持"有大事发生"的反馈不丢。
 *
 * 持久化：localStorage `lastline_fx`（纯客户端显示偏好，不属于进度数据，不进远端存档）。
 */
const STORAGE_KEY = 'lastline_fx';

export const FX_LEVELS = ['full', 'reduced', 'off'];
export const FX_LEVEL_NAMES = { full: '完整', reduced: '精简', off: '关闭' };

/** 高频小震屏标记：reduced 以下不触发 */
const HIGH_FREQ = { highFreq: true };

function load() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return FX_LEVELS.includes(v) ? v : 'full';
  } catch {
    return 'full'; // 隐私模式/禁用存储
  }
}

export const fx = {
  level: load(),

  setLevel(level) {
    if (!FX_LEVELS.includes(level)) return;
    this.level = level;
    try { localStorage.setItem(STORAGE_KEY, level); } catch { /* 存储不可用时仅本次会话生效 */ }
  },

  /** 循环切换（HUD/菜单按钮用），返回新档位 */
  cycle() {
    const i = FX_LEVELS.indexOf(this.level);
    this.setLevel(FX_LEVELS[(i + 1) % FX_LEVELS.length]);
    return this.level;
  },

  get reduced() { return this.level !== 'full'; },
  get off() { return this.level === 'off'; },

  /**
   * 震屏唯一入口。opts: { highFreq?: boolean }
   * - off：不触发
   * - reduced：highFreq 不触发；其余强度 ×0.4、时长 ×0.6
   * - full：原样
   */
  shake(scene, duration, intensity, opts = {}) {
    if (this.off) return;
    if (this.level === 'reduced') {
      if (opts.highFreq) return;
      scene.cameras.main.shake(Math.round(duration * 0.6), intensity * 0.4);
      return;
    }
    scene.cameras.main.shake(duration, intensity);
  },

  /**
   * 全屏闪光唯一入口。reduced 及以下时长 ×0.5、透明度效果通过颜色强度减弱（RGB ×0.6）。
   * off 档仍保留——闪光是信息（狂暴/升级/稀有掉落），只是不再刺眼。
   */
  flash(scene, duration, r, g, b) {
    const k = this.reduced ? 0.6 : 1;
    scene.cameras.main.flash(Math.round(duration * (this.reduced ? 0.5 : 1)), Math.round(r * k), Math.round(g * k), Math.round(b * k));
  },

  /** 普通命中是否飘字（reduced 起：只有暴击/击杀/秒杀才飘） */
  showPlainDamageNumber() { return !this.reduced; },

  /** 粒子数量缩放（命中火花/爆炸碎屑/烟团） */
  particleScale() { return this.reduced ? 0.5 : 1; },

  /** 粒子数取整（≥1 保证"有反馈"，但 0 传入仍为 0） */
  particles(n) { return n <= 0 ? 0 : Math.max(1, Math.round(n * this.particleScale())); },
};
