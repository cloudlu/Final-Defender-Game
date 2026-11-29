import levelsData from '../data/levels.json';

/**
 * StoryLog: 剧情记录（纯逻辑，v9.16）。
 * 剧情条目来源 = levels.json 中带 storyUnlock 的关卡（按关卡顺序即剧情时间线）。
 * 解锁条件 = 该关卡已通关（读 levelProgress.cleared，与选关/结算共用同一份进度）。
 * 已解锁条目同时写入 globalSave.storySeen（{ levelId: true }），供"回顾"面板读取——
 * 即使后续进度回滚（换存档/清关记录），已看过的剧情不丢。
 */
export class StoryLog {
  /**
   * @param {{ cleared: object }} levelSave levelManager.save（含 cleared 表）
   * @param {object} globalSave 全局档（storySeen 持久化于此）
   */
  constructor(levelSave = { cleared: {} }, globalSave = {}) {
    this.levelSave = levelSave;
    this.globalSave = globalSave;
    this.globalSave.storySeen = this.globalSave.storySeen || {};
  }

  /** 全部剧情条目（按关卡顺序），附 unlocked 状态 */
  entries() {
    return levelsData.levels
      .filter(lv => lv.storyUnlock)
      .map(lv => ({
        levelId: lv.id,
        chapter: lv.id.split('-')[0],
        title: StoryLog.extractTitle(lv.storyUnlock) || lv.id,
        text: lv.storyUnlock,
        unlocked: !!this.levelSave.cleared[lv.id] || !!this.globalSave.storySeen[lv.id],
      }));
  }

  /** 已解锁条目 */
  unlockedEntries() {
    return this.entries().filter(e => e.unlocked);
  }

  /** 未解锁数（UI 显示 "n / total"） */
  progress() {
    const all = this.entries();
    const n = all.filter(e => e.unlocked).length;
    return { unlocked: n, total: all.length };
  }

  /** 通关后标记已见（由结算流程调用一次） */
  markSeen(levelId) {
    if (!levelId) return;
    this.globalSave.storySeen[levelId] = true;
  }

  /** 从 storyUnlock 文案里抽【标题】；无则返回空串 */
  static extractTitle(text) {
    const m = /^【(.+?)】/.exec(text || '');
    return m ? m[1] : '';
  }

  /** 去掉【标题】前缀的正文 */
  static stripTitle(text) {
    return (text || '').replace(/^【.+?】\s*/, '');
  }
}
