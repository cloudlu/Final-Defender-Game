import { describe, it, expect } from 'vitest';
import { Q_THEMES, CHAPTER_THEME, themeForChapter } from './BgThemes.js';
import chapters from '../data/chapters.json';

const chapterList = Array.isArray(chapters) ? chapters : (chapters.chapters || Object.values(chapters));

describe('BgThemes v9.51 八套 Q 版章节主题', () => {
  it('恰好 8 套主题，每套字段齐全（天空 3 色/草地 2 色/太阳/远景/中景/花色 ≥3）', () => {
    expect(Object.keys(Q_THEMES).sort()).toEqual(
      ['bloom', 'fire', 'meadow', 'ruin', 'storm', 'toxic', 'valley', 'void'],
    );
    for (const [key, t] of Object.entries(Q_THEMES)) {
      expect(t.sky, key).toHaveLength(3);
      expect(t.ground, key).toHaveLength(2);
      expect(t.sun, key).toMatch(/^#[0-9a-f]{6}$/i);
      expect(['sun', 'moon'], key).toContain(t.sunKind);
      expect(t.far, key).toBeTruthy();
      expect(t.mid, key).toBeTruthy();
      expect(t.flowers.length, key).toBeGreaterThanOrEqual(3);
      expect(t.groundTint, key).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('远景/中景类型都在 painter 支持的列表里（拼写错误 = 静默不画）', () => {
    const FAR = ['hills', 'mushrooms', 'volcano', 'pylons', 'ruins', 'crystals', 'sakuraHills', 'windmills'];
    const MID = ['trees', 'glowshrooms', 'deadtrees', 'poles', 'rubble', 'spikes', 'sakura', 'pines'];
    for (const t of Object.values(Q_THEMES)) {
      expect(FAR).toContain(t.far);
      expect(MID).toContain(t.mid);
    }
  });

  it('chapters.json 的每一章都映射到有效主题（不漏章、不拼错 key）', () => {
    const ids = chapterList.map(c => c.id);
    expect(ids.length).toBeGreaterThanOrEqual(20);
    for (const id of ids) {
      expect(Q_THEMES[CHAPTER_THEME[id]], `第 ${id} 章`).toBeTruthy();
    }
  });

  it('8 套主题全部被章节表用到（没有死主题）', () => {
    const used = new Set(Object.values(CHAPTER_THEME));
    expect(used.size).toBe(Object.keys(Q_THEMES).length);
  });

  it('未知章节回退 meadow（和原版第 1 章观感一致）', () => {
    expect(themeForChapter(999)).toBe(Q_THEMES.meadow);
    expect(themeForChapter(null)).toBe(Q_THEMES.meadow);
    expect(themeForChapter(undefined)).toBe(Q_THEMES.meadow);
  });

  it('第 1 章是晴野、第 7 章熔岩隧道是火焰、第 9 章混沌裂隙是紫异空间（叙事对位）', () => {
    expect(themeForChapter(1).label).toBe('晴野');
    expect(themeForChapter(7).label).toBe('火焰');
    expect(themeForChapter(9).label).toBe('紫异空间');
    expect(themeForChapter(13).label).toBe('新生');
    expect(themeForChapter(14).label).toBe('翠谷');
  });

  it('夜空主题只有 void 一套（其余都是白天，天空顶色亮度 > 120）', () => {
    for (const [key, t] of Object.entries(Q_THEMES)) {
      const top = t.sky[0];
      const r = parseInt(top.slice(1, 3), 16), g = parseInt(top.slice(3, 5), 16), b = parseInt(top.slice(5, 7), 16);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (t.sunKind === 'moon') expect(key).toBe('void');
      else expect(lum, key).toBeGreaterThan(120);
    }
  });
});
