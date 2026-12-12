import { describe, it, expect } from 'vitest';
import { ChapterManager } from './ChapterManager.js';
import chaptersData from '../data/chapters.json';
import levelsData from '../data/levels.json';

describe('ChapterManager（v9.21：20 章 × 10 关）', () => {
  const cm = new ChapterManager();

  it('chapterOfStage：1~10→1，11~20→2，…，191~200→20；越界钳位', () => {
    expect(ChapterManager.chapterOfStage(1)).toBe(1);
    expect(ChapterManager.chapterOfStage(10)).toBe(1);
    expect(ChapterManager.chapterOfStage(11)).toBe(2);
    expect(ChapterManager.chapterOfStage(100)).toBe(10);
    expect(ChapterManager.chapterOfStage(101)).toBe(11);
    expect(ChapterManager.chapterOfStage(200)).toBe(20);
    expect(ChapterManager.chapterOfStage(0)).toBe(1);
    expect(ChapterManager.chapterOfStage(999)).toBe(20);
    expect(ChapterManager.chapterOfStage(null)).toBe(1);
  });

  it('chapterOfLevel：S1-01→1，S1-10→1，S1-11→2，S2-01→6，S4-50→20', () => {
    expect(ChapterManager.chapterOfLevel('S1-01')).toBe(1);
    expect(ChapterManager.chapterOfLevel('S1-10')).toBe(1);
    expect(ChapterManager.chapterOfLevel('S1-11')).toBe(2);
    expect(ChapterManager.chapterOfLevel('S2-01')).toBe(6);
    expect(ChapterManager.chapterOfLevel('S4-50')).toBe(20);
  });

  it('chapters.json 结构完整：20 章、id 连续、每章 10 关、无重叠', () => {
    expect(chaptersData.chapters.length).toBe(20);
    chaptersData.chapters.forEach((c, i) => {
      expect(c.id).toBe(i + 1);
      expect(c.stageTo - c.stageFrom + 1).toBe(10);
      if (i > 0) expect(c.stageFrom).toBe(chaptersData.chapters[i - 1].stageTo + 1);
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.bg.sky.length).toBe(3);
      expect(c.bg.ground.length).toBe(2);
    });
  });

  it('levelsOf：每章恰好 10 关且全部存在', () => {
    for (const c of chaptersData.chapters) {
      const ls = cm.levelsOf(c.id);
      expect(ls.length, `第 ${c.id} 章`).toBe(10);
      expect(ls[0]._stage).toBe(c.stageFrom);
      expect(ls[9]._stage).toBe(c.stageTo);
    }
    expect(cm.levelsOf(999)).toEqual([]);
  });

  it('progressOf：按 cleared 统计', () => {
    const p = cm.progressOf(1, { 'S1-01': true, 'S1-05': true });
    expect(p).toEqual({ cleared: 2, total: 10 });
    expect(cm.progressOf(1, {}).cleared).toBe(0);
  });

  it('bgForLevel：按章节返回主题；未知关卡回退第 1 章', () => {
    expect(cm.bgForLevel('S1-05').sky[0]).toBe(chaptersData.chapters[0].bg.sky[0]);
    expect(cm.bgForLevel('S2-15').sky[0]).toBe(chaptersData.chapters[6].bg.sky[0]); // 第 7 章
    expect(cm.bgForLevel('nope')).toBe(chaptersData.chapters[0].bg);
  });

  it('chapterOf：返回章节对象', () => {
    expect(cm.chapterOf('S3-25')?.id).toBe(13);
    expect(cm.chapterOf('S3-25')?.name).toBe('新生');
    expect(cm.byId(999)).toBeNull();
  });

  it('20 套背景主题互不相同（防背景单一）', () => {
    const keys = chaptersData.chapters.map(c => c.bg.sky.join('|'));
    expect(new Set(keys).size).toBe(20);
  });

  it('选关卡片短编号 = 章内序号（回归：旧实现取 id 后半段，第 4/5 章显示 31~50）', () => {
    const s = ChapterManager.shortIdOfLevel;
    // 第 4 章 S1-31~40 → 1~10（旧实现显示 31~40）
    expect(s('S1-31')).toBe(1);
    expect(s('S1-35')).toBe(5);
    expect(s('S1-40')).toBe(10);
    // 第 5 章 S1-41~50 → 1~10（旧实现显示 41~50）
    expect(s('S1-41')).toBe(1);
    expect(s('S1-50')).toBe(10);
    // 第 6 章 S2-01~10 → 1~10（旧实现碰巧也对）
    expect(s('S2-01')).toBe(1);
    expect(s('S2-10')).toBe(10);
    // 跨大区：第 11 章 S3-01~10；第 20 章 S4-41~50
    expect(s('S3-01')).toBe(1);
    expect(s('S4-50')).toBe(10);
  });
});
