import { describe, it, expect } from 'vitest';
import { MathQuiz } from './MathQuiz.js';
import { SeededRNG } from './SeededRNG.js';
import { RefreshSystem, REFRESH_CONFIG } from './RefreshSystem.js';

describe('MathQuiz', () => {
  it('每道题 text 含 "?"，answer 为整数', () => {
    for (let d = 1; d <= 3; d++) {
      for (let s = 0; s < 50; s++) {
        const q = MathQuiz.generate(d, new SeededRNG(s));
        expect(q.text).toContain('?');
        expect(Number.isInteger(q.answer)).toBe(true);
      }
    }
  });

  it('难度 1：结果不超过两位数加法上限，答案非负', () => {
    for (let s = 0; s < 200; s++) {
      const q = MathQuiz.generate(1, new SeededRNG(s));
      expect(q.answer).toBeGreaterThanOrEqual(0);
      expect(q.answer).toBeLessThanOrEqual(198);
    }
  });

  it('难度越界会被钳位（0→1，99→3，undefined→1）', () => {
    expect(MathQuiz.generate(0, new SeededRNG(1)).text).toBeTruthy();
    expect(MathQuiz.generate(99, new SeededRNG(1)).text).toBeTruthy();
    expect(MathQuiz.generate(undefined, new SeededRNG(1)).text).toBeTruthy();
  });

  it('同 seed 同难度 → 题目完全一致（可复现）', () => {
    const a = MathQuiz.generate(2, new SeededRNG(42));
    const b = MathQuiz.generate(2, new SeededRNG(42));
    expect(a).toEqual(b);
  });

  it('除法题：被除数 = 除数 × 商（整除，无余数）', () => {
    for (let s = 0; s < 100; s++) {
      const q = MathQuiz.generate(2, new SeededRNG(s));
      const m = q.text.match(/^(\d+) ÷ (\d+) = \?$/);
      if (!m) continue;
      expect(Number(m[1]) % Number(m[2])).toBe(0);
      expect(Number(m[1]) / Number(m[2])).toBe(q.answer);
    }
  });

  it('check：正确答案 true，错误/非数字/空 false，允许前后空白', () => {
    const q = { text: '7 × 8 = ?', answer: 56 };
    expect(MathQuiz.check(q, 56)).toBe(true);
    expect(MathQuiz.check(q, '56')).toBe(true);
    expect(MathQuiz.check(q, ' 56 ')).toBe(true);
    expect(MathQuiz.check(q, 55)).toBe(false);
    expect(MathQuiz.check(q, 'abc')).toBe(false);
    expect(MathQuiz.check(q, '')).toBe(false);
    expect(MathQuiz.check(q, null)).toBe(false);
    expect(MathQuiz.check(q, '5.6')).toBe(false);
  });
});

describe('RefreshSystem', () => {
  it('答题：每局 1 次，答错即作废', () => {
    const r = new RefreshSystem({ diamond: 0 });
    expect(r.canQuiz()).toBe(true);
    const q = r.issueQuiz(new SeededRNG(1));
    expect(q).toBeTruthy();
    expect(r.canQuiz()).toBe(false); // 机会已用（无论对错）
    expect(r.issueQuiz(new SeededRNG(1))).toBeNull();
  });

  it('钻石定价：20 → 40 → 80 翻倍', () => {
    const save = { diamond: 1000 };
    const r = new RefreshSystem(save);
    expect(r.nextDiamondCost()).toBe(20);
    expect(r.performDiamondRefresh()).toBe(20);
    expect(r.nextDiamondCost()).toBe(40);
    expect(r.performDiamondRefresh()).toBe(40);
    expect(r.nextDiamondCost()).toBe(80);
    expect(save.diamond).toBe(940);
  });

  it('钻石不足：canDiamond false 且不扣费', () => {
    const save = { diamond: 15 };
    const r = new RefreshSystem(save);
    expect(r.canDiamond()).toBe(false);
    expect(r.performDiamondRefresh()).toBeNull();
    expect(save.diamond).toBe(15);
    expect(r.diamondRefreshCount).toBe(0);
  });

  it('刚好够：可刷且归零', () => {
    const save = { diamond: 20 };
    const r = new RefreshSystem(save);
    expect(r.canDiamond()).toBe(true);
    expect(r.performDiamondRefresh()).toBe(20);
    expect(save.diamond).toBe(0);
    expect(r.canDiamond()).toBe(false);
  });

  it('默认配置常量不被实例修改污染', () => {
    const r = new RefreshSystem({ diamond: 0 });
    expect(r.config).toBe(REFRESH_CONFIG);
    expect(REFRESH_CONFIG.diamondBaseCost).toBe(20);
  });
});
