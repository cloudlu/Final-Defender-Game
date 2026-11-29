import chaptersData from '../data/chapters.json';
import levelsData from '../data/levels.json';

/**
 * StoryLog: 剧情记录（纯逻辑，v9.16；v9.21 扩展为 20 章每章末一段）。
 * 剧情条目来源 = chapters.json（每章 storyLevel + story），按章节顺序即剧情时间线。
 * 兼容：旧 levels.json.storyUnlock 若在章节表中无对应，也追加（防丢）。
 * 解锁条件 = 章末关卡已通关（读 levelProgress.cleared）。已解锁条目同时写入 globalSave.storySeen。
 */
export class StoryLog {
  /**
   * @param {{ cleared: object }} levelSave levelManager.save
   * @param {object} globalSave 全局档（storySeen 持久化于此）
   */
  constructor(levelSave = { cleared: {} }, globalSave = {}) {
    this.levelSave = levelSave;
    this.globalSave = globalSave;
    this.globalSave.storySeen = this.globalSave.storySeen || {};
  }

  /** 全部剧情条目（章节顺序），附 unlocked 状态 */
  entries() {
    const fromChapters = chaptersData.chapters.map((c, i) => ({
      levelId: c.storyLevel,
      chapter: c.id,
      chapterName: c.name,
      title: StoryLog.extractTitle(c.story) || c.name,
      text: c.story,
      unlocked: !!this.levelSave.cleared[c.storyLevel] || !!this.globalSave.storySeen[c.storyLevel],
      order: i,
    }));
    // 兼容旧节点（章节表未覆盖的 levels.storyUnlock）
    const covered = new Set(fromChapters.map(e => e.levelId));
    const legacy = levelsData.levels
      .filter(lv => lv.storyUnlock && !covered.has(lv.id))
      .map(lv => ({
        levelId: lv.id, chapter: null, chapterName: '',
        title: StoryLog.extractTitle(lv.storyUnlock) || lv.id,
        text: lv.storyUnlock,
        unlocked: !!this.levelSave.cleared[lv.id] || !!this.globalSave.storySeen[lv.id],
        order: 1000,
      }));
    return [...fromChapters, ...legacy];
  }

  unlockedEntries() {
    return this.entries().filter(e => e.unlocked);
  }

  progress() {
    const all = this.entries();
    const n = all.filter(e => e.unlocked).length;
    return { unlocked: n, total: all.length };
  }

  markSeen(levelId) {
    if (!levelId) return;
    this.globalSave.storySeen[levelId] = true;
  }

  /** 某关若是章末剧情节点，返回其文案；否则 null */
  static storyForLevel(levelId) {
    const c = chaptersData.chapters.find(c => c.storyLevel === levelId);
    if (c) return c.story;
    const lv = levelsData.levels.find(l => l.id === levelId);
    return lv?.storyUnlock || null;
  }

  static extractTitle(text) {
    const m = /^【(.+?)】/.exec(text || '');
    return m ? m[1] : '';
  }

  static stripTitle(text) {
    return (text || '').replace(/^【.+?】\s*/, '');
  }
}
