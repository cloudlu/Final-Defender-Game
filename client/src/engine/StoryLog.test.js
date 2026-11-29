import { describe, it, expect } from 'vitest';
import { StoryLog } from './StoryLog.js';
import chaptersData from '../data/chapters.json';
import levelsData from '../data/levels.json';

const chapters = chaptersData.chapters;

describe('StoryLog', () => {
  it('entries 来源于 chapters.json（20 章每章末一段），按章节顺序', () => {
    const log = new StoryLog({ cleared: {} }, {});
    const es = log.entries();
    expect(es.length).toBe(20);
    expect(es[0].levelId).toBe('S1-10');
    expect(es[0].chapter).toBe(1);
    expect(es[0].chapterName).toBe('荒郊夜袭');
    expect(es.map(e => e.levelId)).toEqual(chapters.map(c => c.storyLevel));
  });

  it('每章 storyLevel 必须是该章最后一关且存在于 levels.json（数据完整性）', () => {
    for (const c of chapters) {
      const lv = levelsData.levels.find(l => l.id === c.storyLevel);
      expect(lv, `${c.storyLevel} 不存在`).toBeTruthy();
      expect(lv._stage, `${c.storyLevel} 应为章末`).toBe(c.stageTo);
      expect(c.stageTo - c.stageFrom + 1).toBe(10);
      expect(c.story.startsWith('【')).toBe(true);
    }
  });

  it('未通关 → locked；通关 → unlocked', () => {
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const es = log.entries();
    expect(es.find(e => e.levelId === 'S1-10').unlocked).toBe(true);
    expect(es.find(e => e.levelId === 'S1-20').unlocked).toBe(false);
    expect(log.progress()).toEqual({ unlocked: 1, total: 20 });
  });

  it('storyForLevel：章末关返回文案，非章末返回 null', () => {
    expect(StoryLog.storyForLevel('S1-10')).toContain('跨海大桥');
    expect(StoryLog.storyForLevel('S1-15')).toBeNull();
    expect(StoryLog.storyForLevel('S2-20')).toContain('隧道深处'); // 新补的第 7 章
    expect(StoryLog.storyForLevel('nope')).toBeNull();
  });

  it('storySeen 持久化：即使 cleared 被清空，已见剧情仍解锁', () => {
    const g = {};
    const log = new StoryLog({ cleared: { 'S1-10': true } }, g);
    log.markSeen('S1-10');
    expect(g.storySeen['S1-10']).toBe(true);
    const log2 = new StoryLog({ cleared: {} }, g); // 换存档/进度回滚
    expect(log2.entries().find(e => e.levelId === 'S1-10').unlocked).toBe(true);
  });

  it('markSeen 空值安全', () => {
    const g = {};
    new StoryLog({ cleared: {} }, g).markSeen(undefined);
    expect(g.storySeen).toEqual({});
  });

  it('extractTitle / stripTitle', () => {
    expect(StoryLog.extractTitle('【跨海大桥】跨海大桥收复。')).toBe('跨海大桥');
    expect(StoryLog.extractTitle('无标题文案')).toBe('');
    expect(StoryLog.stripTitle('【跨海大桥】跨海大桥收复。')).toBe('跨海大桥收复。');
    expect(StoryLog.stripTitle('无标题文案')).toBe('无标题文案');
    // 全部 20 条章节文案都有【标题】且正文非空
    for (const c of chapters) {
      expect(StoryLog.extractTitle(c.story).length).toBeGreaterThan(0);
      expect(StoryLog.stripTitle(c.story).length).toBeGreaterThan(0);
    }
  });

  it('constructor 对缺失 storySeen 自动初始化', () => {
    const g = {};
    new StoryLog({ cleared: {} }, g);
    expect(g.storySeen).toEqual({});
  });
});
