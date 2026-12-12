import chaptersData from '../data/chapters.json';
import levelsData from '../data/levels.json';
import { LevelManager } from './LevelManager.js';

/**
 * ChapterManager: 章节表（v9.21，20 章 × 10 关）。
 * 章节按 levels._stage（全局序号 1~200）划分：第 N 章 = stage (N-1)×10+1 ~ N×10。
 * 章节提供：名称/副标题（选关 UI）、章末剧情（StoryOverlay）、背景主题（BackgroundPainter）。
 * 纯逻辑，无 Phaser 依赖。
 */
export class ChapterManager {
  constructor(chapters = chaptersData.chapters, levels = levelsData.levels) {
    this.chapters = chapters;
    this.levels = levels;
  }

  /** stage → 章节号（1~20）；越界钳位 */
  static chapterOfStage(stage) {
    return Math.max(1, Math.min(20, Math.floor((Math.max(1, stage) - 1) / 10) + 1));
  }

  /** 关卡 id → 章节号 */
  static chapterOfLevel(levelId) {
    return ChapterManager.chapterOfStage(LevelManager.stageForLevelId(levelId));
  }

  /** 关卡 id → 章内序号（1~10）。选关卡片短编号用；旧实现取 id 后半段在 S 大区边界会错位 */
  static shortIdOfLevel(levelId) {
    const stage = LevelManager.stageForLevelId(levelId);
    const ch = ChapterManager.chapterOfStage(stage);
    return stage - (ch - 1) * 10;
  }

  byId(id) {
    return this.chapters.find(c => c.id === id) || null;
  }

  /** 某章的全部关卡（按 levels 顺序） */
  levelsOf(chapterId) {
    const c = this.byId(chapterId);
    if (!c) return [];
    return this.levels.filter(lv => {
      const s = lv._stage ?? LevelManager.stageForLevelId(lv.id);
      return s >= c.stageFrom && s <= c.stageTo;
    });
  }

  /** 某章通关进度 */
  progressOf(chapterId, cleared = {}) {
    const levels = this.levelsOf(chapterId);
    const n = levels.filter(lv => cleared[lv.id]).length;
    return { cleared: n, total: levels.length };
  }

  /** 某关的章节背景主题（越界回退第 1 章） */
  bgForLevel(levelId) {
    const c = this.byId(ChapterManager.chapterOfLevel(levelId));
    return c?.bg || this.chapters[0].bg;
  }

  /** 某关所在章节 */
  chapterOf(levelId) {
    return this.byId(ChapterManager.chapterOfLevel(levelId));
  }
}
