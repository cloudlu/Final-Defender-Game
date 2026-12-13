import { describe, it, expect } from 'vitest';
import chaptersData from '../data/chapters.json';

/**
 * v9.45 首页章节网格（用户：首页应显示 8~12 个章节，减少点击次数）。
 * 此前每页 4 张只占 y 175~325，下方到资源行（842）370px 空着，20 章要翻 5 页。
 * 现在每页 12 张（4 列 × 3 行），20 章 → 2 页。本文件用与 MenuScene._renderLevelSelect
 * 相同的坐标公式做纸面核算：不重叠、不越界、不压无尽入口/资源行。
 */
const chapters = chaptersData.chapters || chaptersData;
const GAME_W = 540, GAME_H = 960;
const PER_PAGE_CH = 12, CH_COLS = 4, CH_ROWS = 3;
const CARD_W = 118, CARD_H = 128, GAP = 14, ROW_GAP = 10;
const START_Y = 232;
const ARROW_Y = 598, ENDLESS_Y = 668, ENDLESS_H = 64, RES_Y = GAME_H - 118;

function rects(n) {
  const out = [];
  const startX = GAME_W / 2 - (CH_COLS * CARD_W + (CH_COLS - 1) * GAP) / 2 + CARD_W / 2;
  for (let pi = 0; pi < n; pi++) {
    const x = startX + (pi % CH_COLS) * (CARD_W + GAP);
    const y = START_Y + Math.floor(pi / CH_COLS) * (CARD_H + ROW_GAP);
    out.push({ x, y, l: x - CARD_W / 2, r: x + CARD_W / 2, t: y - CARD_H / 2, b: y + CARD_H / 2 });
  }
  return out;
}

describe('首页章节网格（v9.45 每页 12 张）', () => {
  it('20 章 → 2 页（12 + 8），此前 5 页', () => {
    expect(chapters.length).toBe(20);
    expect(Math.ceil(chapters.length / PER_PAGE_CH)).toBe(2);
  });

  it('12 张卡全部在 540 宽内（含阴影 3px）', () => {
    for (const r of rects(12)) {
      expect(r.l - 3).toBeGreaterThanOrEqual(0);
      expect(r.r + 3).toBeLessThanOrEqual(GAME_W);
    }
  });

  it('任意两张卡不重叠（行内/行间都有间距）', () => {
    const rs = rects(12);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j];
      const overlap = a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      expect(overlap, `card ${i} vs ${j}`).toBe(false);
    }
  });

  it('网格底不压翻页箭头 / 无尽入口 / 资源行（垂直链：卡→箭头→无尽→资源）', () => {
    const bottom = Math.max(...rects(12).map(r => r.b)) + 4; // 含阴影
    expect(bottom).toBeLessThan(ARROW_Y - 14);                    // 箭头字号 26 → 半高 ~14
    expect(ARROW_Y + 14).toBeLessThan(ENDLESS_Y - ENDLESS_H / 2);
    expect(ENDLESS_Y + ENDLESS_H / 2 + 4).toBeLessThan(RES_Y - 14); // 资源行字号 14
  });

  it('网格顶不压"选择章节"标题（y=148）', () => {
    expect(Math.min(...rects(12).map(r => r.t)) - 4).toBeGreaterThan(148 + 10);
  });

  it('卡内文字链在卡内：图标→章号→章名→副标题→进度→进度条', () => {
    const rs = rects(12)[0];
    const ys = { icon: rs.y - 42, no: rs.y - 16, name: rs.y + 6, sub: rs.y + 24, prog: rs.y + CARD_H / 2 - 30, bar: rs.y + CARD_H / 2 - 18 };
    expect(ys.icon - 10).toBeGreaterThan(rs.t);
    expect(ys.bar + 4).toBeLessThan(rs.b);
    // 相邻行不叠（各行字号上限：20/14/12.5/8.5/9.5/7）
    expect(ys.icon + 10).toBeLessThan(ys.no - 7);
    expect(ys.no + 7).toBeLessThan(ys.name - 6);
    expect(ys.name + 6).toBeLessThan(ys.sub - 4);
    expect(ys.sub + 4).toBeLessThan(ys.prog - 5);
    expect(ys.prog + 5).toBeLessThan(ys.bar - 3);
  });

  it('章名 ≤5 字、副标题 ≤10 字：118 宽卡内不溢出（按字号估宽）', () => {
    for (const c of chapters) {
      expect(c.name.length).toBeLessThanOrEqual(5);
      expect((c.sub || '').length).toBeLessThanOrEqual(10);
      expect(c.name.length * 12.5).toBeLessThan(CARD_W - 8);
      expect((c.sub || '').length * 8.5).toBeLessThan(CARD_W - 8);
    }
  });
});
