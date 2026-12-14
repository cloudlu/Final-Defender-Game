import { describe, it, expect } from 'vitest';
import { qbrite, qgreen, DEFAULT_BG_THEME } from './BackgroundPainter.js';
import { FONT_ROUND, QC } from './FontKit.js';

/** 'rgb(r,g,b)' 或 '#rrggbb' → [r,g,b] */
const rgb = (s) => {
  if (typeof s === 'string' && s.startsWith('#')) {
    const h = s.slice(1);
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return s.match(/\d+/g).map(Number);
};
const lum = ([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

describe('v9.49 Q 版化：章节主题色提亮（qbrite）', () => {
  it('暗夜色（原 #0a0a1e）被抬到明亮区间（亮度 ≥ 0.45）', () => {
    const out = rgb(qbrite('#0a0a1e'));
    expect(lum(out)).toBeGreaterThanOrEqual(0.45);
  });

  it('已经明亮的色几乎不动（#c8d8f0 亮度变化 < 0.1）', () => {
    const before = lum([0xc8, 0xd8, 0xf0]);
    const after = lum(rgb(qbrite('#c8d8f0')));
    expect(after - before).toBeLessThan(0.1);
  });

  it('不改变色相倾向：红色仍然是三通道里最大的（r > g, r > b）', () => {
    const out = rgb(qbrite('#5a1a1a'));
    expect(out[0]).toBeGreaterThan(out[1]);
    expect(out[0]).toBeGreaterThan(out[2]);
  });

  it('输出是合法 rgb() 且各通道 0~255 整数', () => {
    for (const hex of ['#0a0a1e', '#ffffff', '#000000', '#f8a0a0', '#abc']) {
      const out = rgb(qbrite(hex));
      expect(out.length).toBe(3);
      for (const v of out) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(255); expect(Number.isInteger(v)).toBe(true); }
    }
  });

  it('DEFAULT_BG_THEME 自身已是 Q 版亮色（天空蓝/草地绿），作为无章节参数的兜底', () => {
    const sky = rgb(DEFAULT_BG_THEME.sky[0]);
    expect(sky[2]).toBeGreaterThan(sky[0]); // 蓝 > 红：天空
    const g = rgb(DEFAULT_BG_THEME.ground[0]);
    expect(g[1]).toBeGreaterThan(g[0]); // 绿 > 红：草地
  });
});

describe('v9.49 Q 版化：地面转草地（qgreen）', () => {
  it('任意土色 → 绿色占优（g 是最大通道）', () => {
    for (const hex of ['#1c1815', '#12100d', '#2a2020', '#3a3028']) {
      const [r, g, b] = rgb(qgreen(hex));
      expect(g, `${hex}→${qgreen(hex)}`).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(b);
    }
  });

  it('保留章节差异：偏红的土 → 草地偏黄（r > b）；偏蓝的土 → 草地偏蓝绿（b > r）', () => {
    const warm = rgb(qgreen('#3a2010'));
    const cool = rgb(qgreen('#10303a'));
    expect(warm[0]).toBeGreaterThan(warm[2]);
    expect(cool[2]).toBeGreaterThan(cool[0]);
  });

  it('亮度在可见区间（0.3~0.85）', () => {
    for (const hex of ['#000000', '#ffffff', '#1c1815']) {
      const l = lum(rgb(qgreen(hex)));
      expect(l).toBeGreaterThan(0.3);
      expect(l).toBeLessThan(0.85);
    }
  });
});

describe('FontKit（v9.49）', () => {
  it('FONT_ROUND 含 Arial 最终兜底（任何平台都不会缺字体）', () => {
    expect(FONT_ROUND).toContain('Arial');
    expect(FONT_ROUND).toContain('Arial Rounded MT Bold');
  });

  it('QC 飘字三色互不相同且致死是红色系', () => {
    expect(QC.dmgNormal).not.toBe(QC.dmgCrit);
    expect(QC.dmgCrit).not.toBe(QC.dmgKill);
    expect(QC.dmgKill.startsWith('#ff')).toBe(true);
  });

  it('QC 血条三档色值合法（0xRRGGBB）', () => {
    for (const c of [QC.hpHigh, QC.hpMid, QC.hpLow, QC.hpBg]) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(0xffffff);
    }
  });
});
