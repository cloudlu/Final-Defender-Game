import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StoryLog } from './StoryLog.js';
import chaptersData from '../data/chapters.json';
import levelsData from '../data/levels.json';
import storyVoice from '../data/storyVoice.json';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

  // v9.61 旁白清单：storyVoice.json 与 chapters.json 一一对应，mp3 真实存在，时长在合理带内。
  // 这是"改了章节文案却忘了重跑 gen-voice.mjs"的报警器（chars 不一致 = 旁白念的是旧文案）
  it('旁白清单 storyVoice.json：20 章全覆盖、文件存在、字数与正文一致、时长合理', () => {
    const pub = path.resolve(__dirname, '..', '..', 'public');
    expect(Object.keys(storyVoice.chapters).length).toBe(20);
    for (const c of chapters) {
      const v = storyVoice.chapters[c.id];
      expect(v, `第 ${c.id} 章缺旁白`).toBeTruthy();
      const chars = [...StoryLog.stripTitle(c.story)].length;
      expect(v.chars, `第 ${c.id} 章旁白字数与正文不符——重跑 node client/tools/gen-voice.mjs --force`).toBe(chars);
      expect(v.file).toBe(`/voice/story/ch${String(c.id).padStart(2, '0')}.mp3`);
      expect(fs.existsSync(path.join(pub, v.file)), `${v.file} 不存在`).toBe(true);
      // 中文旁白 -4% 语速约 230~260ms/字；低于 120 = 截断，高于 500 = 可能是空文件/坏帧
      const perChar = v.duration * 1000 / chars;
      expect(perChar, `第 ${c.id} 章 ${perChar.toFixed(0)}ms/字`).toBeGreaterThan(120);
      expect(perChar, `第 ${c.id} 章 ${perChar.toFixed(0)}ms/字`).toBeLessThan(500);
    }
  });
});
