import { MathQuiz } from './MathQuiz.js';

/**
 * RefreshSystem: 升级三选一的"刷新"规则（局内 Meta，v9.15）。
 * 两条路径：
 *  - 做题：每局 1 次机会，答对免费刷新，答错本局作废（不再出题）
 *  - 钻石：20 起每次翻倍（20/40/80…），不限次数，从全局档扣（纯远端架构下由 GameScene 持久化）
 * 纯逻辑，持有 globalSave 引用（同 ReviveSystem 模式）。
 */
export const REFRESH_CONFIG = {
  quizAttemptsPerRun: 1,
  diamondBaseCost: 20,
  diamondCostMult: 2,
};

export class RefreshSystem {
  constructor(globalSave = { diamond: 0 }, config = REFRESH_CONFIG) {
    this.globalSave = globalSave;
    this.config = config;
    this.quizUsed = 0;            // 本局已用掉的答题机会（答错也算）
    this.diamondRefreshCount = 0; // 本局钻石刷新次数（定价递增）
  }

  canQuiz() {
    return this.quizUsed < this.config.quizAttemptsPerRun;
  }

  /**
   * 出一道题。难度 = 本次是本局第几次答题（第 1 次 → 1 档），消耗一次机会。
   * @param {{nextInt: Function}} rng
   * @returns {{ text: string, answer: number }|null} 无机会返回 null
   */
  issueQuiz(rng) {
    if (!this.canQuiz()) return null;
    this.quizUsed++;
    return MathQuiz.generate(this.quizUsed, rng);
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
