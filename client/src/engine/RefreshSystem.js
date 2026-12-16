import { MathQuiz } from './MathQuiz.js';

/**
 * RefreshSystem: 升级三选一的"刷新"规则（局内 Meta，v9.15）。
 * 两条路径：
 *  - 做题：每局 quizAttemptsPerRun 次机会（v9.58：1 → 3，用户："每关只能刷一次题目太少了"），
 *          第 n 次答题 = 难度 n（MathQuiz 三档模板此前只有第 1 档被用到）；答对免费刷新，
 *          答错只作废**本次**机会，剩余次数仍可继续答（v9.58 前：答错本局全废）
 *  - 钻石：20 起每次翻倍（20/40/80…），不限次数，从全局档扣（纯远端架构下由 GameScene 持久化）
 * 纯逻辑，持有 globalSave 引用（同 ReviveSystem 模式）。
 */
export const REFRESH_CONFIG = {
  quizAttemptsPerRun: 3,
  diamondBaseCost: 20,
  diamondCostMult: 2,
};

export class RefreshSystem {
  constructor(globalSave = { diamond: 0 }, config = REFRESH_CONFIG) {
    this.globalSave = globalSave;
    this.config = config;
    this.quizUsed = 0;            // 本局已用掉的答题机会（答错也算）
    this.quizCorrect = 0;         // 本局答对次数（v9.58 统计用）
    this.diamondRefreshCount = 0; // 本局钻石刷新次数（定价递增）
  }

  /** 剩余做题次数 */
  quizLeft() {
    return Math.max(0, this.config.quizAttemptsPerRun - this.quizUsed);
  }

  /** 本局做题总次数（UI 显示 n/m 用） */
  quizTotal() {
    return this.config.quizAttemptsPerRun;
  }

  canQuiz() {
    return this.quizUsed < this.config.quizAttemptsPerRun;
  }

  /**
   * 出一道题。难度 = 本次是本局第几次答题（第 1 次 → 1 档，第 3 次 → 3 档），消耗一次机会。
   * @param {{nextInt: Function}} rng
   * @returns {{ text: string, answer: number }|null} 无机会返回 null
   */
  issueQuiz(rng) {
    if (!this.canQuiz()) return null;
    this.quizUsed++;
    return MathQuiz.generate(this.quizUsed, rng);
  }

  /** 答题结果回写（UI 调用；答对计数，答错不作废剩余次数） */
  recordQuizResult(correct) {
    if (correct) this.quizCorrect++;
  }

  /** 当前钻石刷新价格（下一次） */
  nextDiamondCost() {
    return this.config.diamondBaseCost * Math.pow(this.config.diamondCostMult, this.diamondRefreshCount);
  }

  canDiamond() {
    return (this.globalSave.diamond || 0) >= this.nextDiamondCost();
  }

  /** 执行钻石刷新：扣钻并返回本次花费，失败返回 null */
  performDiamondRefresh() {
    const cost = this.nextDiamondCost();
    if ((this.globalSave.diamond || 0) < cost) return null;
    this.globalSave.diamond -= cost;
    this.diamondRefreshCount++;
    return cost;
  }
}
