/**
 * MathQuiz: 小学范围数学题生成（纯逻辑，无 Phaser 依赖）。
 * 题型：加减 / 乘法 / 除法（整除）/ 混合运算（加减乘混合，两步）/ 带括号。
 * 题目用调用方传入的 seeded rng 生成——同 seed 可复现，便于测试与回放。
 *
 * 难度分 3 档，对应低/中/高年级：
 *  - 1：两位数加减、乘法口诀内、表内除法
 *  - 2：三位数加减、两位数×一位数、两位数商除法
 *  - 3：三位数混合运算、两位数×两位数、带括号两步运算
 */

/** 题型模板：每种返回 { text, answer } */
const TEMPLATES = {
  1: [
    (rng) => { const a = rng.nextInt(10, 99), b = rng.nextInt(10, 99); const big = Math.max(a, b), small = Math.min(a, b); return { text: `${big} + ${small} = ?`, answer: big + small }; },
    (rng) => { const a = rng.nextInt(20, 99), b = rng.nextInt(1, a - 1); return { text: `${a} - ${b} = ?`, answer: a - b }; },
    (rng) => { const a = rng.nextInt(2, 9), b = rng.nextInt(2, 9); return { text: `${a} × ${b} = ?`, answer: a * b }; },
    (rng) => { const b = rng.nextInt(2, 9), q = rng.nextInt(2, 9); const a = b * q; return { text: `${a} ÷ ${b} = ?`, answer: q }; },
  ],
  2: [
    (rng) => { const a = rng.nextInt(100, 999), b = rng.nextInt(100, 999); return { text: `${a} + ${b} = ?`, answer: a + b }; },
    (rng) => { const a = rng.nextInt(200, 999), b = rng.nextInt(100, a - 10); return { text: `${a} - ${b} = ?`, answer: a - b }; },
    (rng) => { const a = rng.nextInt(12, 99), b = rng.nextInt(3, 9); return { text: `${a} × ${b} = ?`, answer: a * b }; },
    (rng) => { const b = rng.nextInt(3, 9), q = rng.nextInt(11, 99); const a = b * q; return { text: `${a} ÷ ${b} = ?`, answer: q }; },
  ],
  3: [
    (rng) => { const a = rng.nextInt(10, 99), b = rng.nextInt(10, 99), c = rng.nextInt(10, 99); return { text: `${a} + ${b} - ${c} = ?`, answer: a + b - c }; },
    (rng) => { const a = rng.nextInt(10, 99), b = rng.nextInt(3, 9), c = rng.nextInt(10, 99); return { text: `${a} × ${b} + ${c} = ?`, answer: a * b + c }; },
    (rng) => { const a = rng.nextInt(10, 99), b = rng.nextInt(10, 99); return { text: `${a} × ${b} = ?`, answer: a * b }; },
    (rng) => { const a = rng.nextInt(2, 12), b = rng.nextInt(2, 12), c = rng.nextInt(2, 12); return { text: `${a} × (${b} + ${c}) = ?`, answer: a * (b + c) }; },
  ],
};

export class MathQuiz {
  /**
   * @param {number} difficulty 1~3（超出范围会钳位）
   * @param {{nextInt: Function}} rng
   * @returns {{ text: string, answer: number }}
   */
  static generate(difficulty, rng) {
    const d = Math.max(1, Math.min(3, Math.floor(difficulty || 1)));
    const pool = TEMPLATES[d];
    return pool[rng.nextInt(0, pool.length - 1)](rng);
  }

  /**
   * 校验玩家输入。接受纯数字字符串（允许前后空白、负号），非法输入返回 false。
   */
  static check(question, input) {
    if (input == null) return false;
    const s = String(input).trim();
    if (!/^-?\d+$/.test(s)) return false;
    return Number(s) === question.answer;
  }
}
