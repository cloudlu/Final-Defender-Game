/**
 * SpeedPreference：战斗倍速的持久化（v9.58）。
 *
 * 背景：倍速是 GameState 实例字段（this.speed），每局 new GameState 重置为 1x——
 * 玩家每进一关都要重新点两次才回到 3x（用户反馈"倍速选择没有保留下来"）。
 *
 * 倍速与特效档位（FxSettings）同属**纯客户端显示/操作偏好**，不属于进度数据：
 * 存 localStorage `lastline_speed`，不进远端存档、不参与服务端校验。
 * 引擎（GameState）不读 localStorage——GameScene 创建 state 后调用 apply() 注入。
 */
const STORAGE_KEY = 'lastline_speed';

export const SPEED_LEVELS = [1, 2, 3];

function load() {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    return SPEED_LEVELS.includes(v) ? v : 1;
  } catch {
    return 1; // 隐私模式/禁用存储
  }
}

export const speedPref = {
  level: load(),

  setLevel(level) {
    if (!SPEED_LEVELS.includes(level)) return;
    this.level = level;
    try { localStorage.setItem(STORAGE_KEY, String(level)); } catch { /* 存储不可用时仅本次会话生效 */ }
  },

  /** GameScene 创建 GameState 后调用：把持久化的偏好注入引擎（引擎本身不碰 localStorage） */
  apply(state) {
    if (!state) return;
    state.speed = this.level;
  },

  /** 倍速按钮回调：玩家本局切换后同步持久化（下一局沿用） */
  record(state) {
    if (!state) return;
    this.setLevel(state.speed);
  },
};
