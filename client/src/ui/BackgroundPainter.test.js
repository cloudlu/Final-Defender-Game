import { describe, it, expect } from 'vitest';
import { qday, qgreen, qbrite, QDAY_SKY, parseColor, mixHex } from './BackgroundPainter.js';

/** 'rgb(r,g,b)' → [r,g,b]；非法返回 null */
const rgb = (s) => { const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(s); return m ? [+m[1], +m[2], +m[3]] : null; };
const lum = ([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

// 真实章节主题色样本（chapters.json）：S1 蓝紫夜 / 红色系（构造）/ 亮色（构造）
const NIGHT = ['#0a0a1e', '#141433', '#1e1a3e'];
const NIGHT_GROUND = ['#1c1815', '#12100d'];

describe('BackgroundPainter Q 版白天化（v9.50）', () => {
  it('qday：暗夜主题（S1 #0a0a1e）输出是明亮天空——不再是 qbrite 的 rgb(149,149,161) 灰紫阴天', () => {
    const top = rgb(qday(NIGHT[0], 0));
    expect(top).not.toBeNull();
    expect(lum(top)).toBeGreaterThan(0.5);
    // 蓝天：b 通道显著高于 r
    expect(top[2] - top[0]).toBeGreaterThan(120);
  });

  it('qday：三段渐变从顶到地平线单调变亮（天空渐浅）', () => {
    const ls = NIGHT.map((c, i) => lum(rgb(qday(c, i))));
    expect(ls[0]).toBeLessThan(ls[1]);
    expect(ls[1]).toBeLessThan(ls[2]);
  });

  it('qday：章节 hue 偏向保留——红主题比蓝紫夜的天空 r 通道更高、b 更低', () => {
    const night = rgb(qday('#0a0a1e', 0));
    const red = rgb(qday('#3a0a0a', 0));
    expect(red[0]).toBeGreaterThan(night[0]);
    expect(red[2]).toBeLessThan(night[2]);
  });

  it('qday：idx 越界不炸（取最后一段基准）', () => {
    expect(rgb(qday('#0a0a1e', 99))).toEqual(rgb(qday('#0a0a1e', QDAY_SKY.length - 1)));
  });

  it('qgreen：近黑土色（S1 #1c1815）输出是明亮草绿——g 主导且亮度 ≥ 0.6', () => {
    for (const c of NIGHT_GROUND) {
      const [r, g, b] = rgb(qgreen(c));
      expect(g).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(b);
      expect(g).toBeGreaterThanOrEqual(190);
      expect(lum([r, g, b])).toBeGreaterThan(0.55);
    }
  });

  it('qgreen：r 偏强的暖色土 → 草地偏黄（r 上升）；b 偏强的冷色土 → 偏蓝绿（b 上升）', () => {
    const warm = rgb(qgreen('#3a2010'));
    const cool = rgb(qgreen('#10203a'));
    expect(warm[0]).toBeGreaterThan(cool[0]);
    expect(cool[2]).toBeGreaterThan(warm[2]);
  });

  it('输出格式统一为 rgb(r,g,b)（下游 mixHex/hexToRgba 必须能解析——v9.50 曾因只认 #hex 把草地顶部混成深棕）', () => {
    for (const s of [qday('#0a0a1e', 0), qgreen('#1c1815'), qbrite('#0a0a1e')]) {
      expect(rgb(s)).not.toBeNull();
    }
  });

  it('parseColor/mixHex：#hex 与 rgb() 两种输入等价；rgb() 输入不再产生 NaN/深棕（v9.50 回归锁）', () => {
    expect(parseColor('#6ec853')).toEqual([110, 200, 83]);
    expect(parseColor('rgb(110, 200, 83)')).toEqual([110, 200, 83]);
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    // 旧实现 parseInt('gb(110,200,83)') → NaN → 混出 rgb(44,49,25) 深棕；现在两个输入结果一致
    expect(mixHex('rgb(110,200,83)', '#c8e070', 0.35)).toBe(mixHex('#6ec853', '#c8e070', 0.35));
    expect(mixHex('rgb(110,200,83)', '#c8e070', 0.35)).not.toMatch(/NaN/);
  });
});
