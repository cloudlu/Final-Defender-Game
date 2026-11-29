import { describe, it, expect } from 'vitest';
import { StoryLog } from './StoryLog.js';
import levelsData from '../data/levels.json';

const storyLevels = levelsData.levels.filter(l => l.storyUnlock);

describe('StoryLog', () => {
  it('entries 来源于 levels.json 带 storyUnlock 的关卡，按关卡顺序', () => {
    const log = new StoryLog({ cleared: {} }, {});
    const es = log.entries();
    expect(es.length).toBe(storyLevels.length);
    expect(es[0].levelId).toBe('S1-10');
    expect(es.map(e => e.levelId)).toEqual(storyLevels.map(l => l.id));
  });

  it('未通关 → locked；通关 → unlocked', () => {
    const log = new StoryLog({ cleared: { 'S1-10': true } }, {});
    const es = log.entries();
    expect(es.find(e => e.levelId === 'S1-10').unlocked).toBe(true);
    expect(es.find(e => e.levelId === 'S1-20').unlocked).toBe(false);
    expect(log.progress()).toEqual({ unlocked: 1, total: storyLevels.length });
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
    // 全部 12 条真实文案都有【标题】且正文非空
    for (const lv of storyLevels) {
      expect(StoryLog.extractTitle(lv.storyUnlock).length).toBeGreaterThan(0);
      expect(StoryLog.stripTitle(lv.storyUnlock).length).toBeGreaterThan(0);
    }
  });

  it('constructor 对缺失 storySeen 自动初始化', () => {
    const g = {};
    new StoryLog({ cleared: {} }, g);
    expect(g.storySeen).toEqual({});
  });
});
