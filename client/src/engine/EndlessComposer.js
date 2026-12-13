import levelsData from '../data/levels.json';
import bossesData from '../data/boss.json';

/**
 * EndlessComposer: 无尽模式的"波次构成合成器"（v9.29，纯逻辑）。
 *
 * 设计：无尽模式 = 一个运行时合成的关卡。每波的敌人种类/密度/难度/BOSS 都从
 * **现有 200 关的关卡表**抽样得到——数值与剧情模式完全一致，平衡可复用；
 * WaveManager / GameState / GameScene 不需要任何"无尽分支"，只消费 composer 的输出。
 *
 * 难度曲线（按波数 w）：
 *  - 关卡档 stage = clamp(1 + floor((w-1)/WAVES_PER_STAGE) × STAGE_STEP, 1, 200)
 *    每 5 波推进 3 个关卡档：越往后池子越靠后（怪更强、密度更高）
 *  - 敌人种类 = 该档关卡 enemyWaves 里随机一波（去掉 BOSS 标记）
 *  - 每 BOSS_EVERY 波出一个 BOSS（BOSS 从 boss.json 轮换，强度随档位提升）
 *  - 难度乘数 = 该档关卡 difficulty（走 GameState 同一条乘数链）
 */
export const ENDLESS_CONFIG = {
  unlockAfter: 'S1-20',   // 通关第 2 章解锁
  wavesPerStage: 5,       // 每 5 波推进一次关卡档
  stageStep: 3,           // 每次推进 3 个关卡档
  bossEvery: 10,          // 每 10 波一个 BOSS
  maxStage: 200,
  recordKey: 'endlessBestWave', // 存在 globalSave.endless = { bestWave }
};

export class EndlessComposer {
  constructor(levels = levelsData.levels, bosses = bossesData.bosses, config = ENDLESS_CONFIG) {
    this.levels = levels;
    this.bosses = bosses;
    this.config = config;
    if (!levels.length) throw new Error('EndlessComposer: levels 为空');
  }

  /** 波数 → 关卡档（1~200） */
  stageForWave(wave) {
    const c = this.config;
    const w = Math.max(1, Math.floor(wave));
    return Math.min(c.maxStage, 1 + Math.floor((w - 1) / c.wavesPerStage) * c.stageStep);
  }

  /** 关卡档 → levels.json 的关卡（按 _stage 索引，缺失时取最近的前一档） */
  levelForStage(stage) {
    return this.levels.find(l => (l._stage ?? 1) === stage)
      || [...this.levels].reverse().find(l => (l._stage ?? 1) <= stage)
      || this.levels[0];
  }

  /** 是否 BOSS 波（每 bossEvery 波；第 1 波不出） */
  isBossWave(wave) {
    const w = Math.max(1, Math.floor(wave));
    return w > 1 && w % this.config.bossEvery === 0;
  }

  /** BOSS 轮换：按 BOSS 波序号取（10 个轮换，同档位不重复） */
  bossForWave(wave) {
    if (!this.isBossWave(wave)) return null;
    const idx = Math.floor(wave / this.config.bossEvery) - 1;
    const ordered = [...this.bosses].sort((a, b) => (a.hp ?? 0) - (b.hp ?? 0)); // 弱→强
    return ordered[idx % ordered.length]?.id ?? null;
  }

  /**
   * 合成第 wave 波的构成（与 WaveManager 关卡分支消费的数据形状一致）。
   * @param {number} wave
   * @param {{nextInt: Function}} rng seeded rng
   * @returns {{ kinds: string[], density: number, difficulty: number, isBossWave: boolean, bossId: string|null, stage: number, isFinalWave: false }}
   */
  compose(wave, rng) {
    const stage = this.stageForWave(wave);
    const lv = this.levelForStage(stage);
    const waves = lv.enemyWaves?.length ? lv.enemyWaves : [['enemy_basic']];
    const pick = waves[rng.nextInt(0, waves.length - 1)] || waves[0];
    const kinds = pick.filter(k => k !== 'BOSS');
    const isBossWave = this.isBossWave(wave);
    return {
      kinds: kinds.length ? kinds : ['enemy_basic'],
      density: lv.density ?? 1,
      difficulty: lv.difficulty ?? 1,
      isBossWave,
      bossId: isBossWave ? this.bossForWave(wave) : null,
      stage,
      isFinalWave: false, // 无尽永无终波
    };
  }

  /**
   * 合成"运行时关卡"（给 GameState.levelRuntime 用，和 LevelManager.startLevel 返回同形状）。
   * totalWaves = Infinity 的语义由 WaveManager 通过 composer 判断，这里给个极大值。
   */
  buildRuntime(startStage = 1) {
    return {
      levelId: 'ENDLESS',
      name: '无尽模式',
      brief: '没有终点。看看你能撑多少波。',
      elite: false,
      wallHp: 20,
      totalWaves: Number.POSITIVE_INFINITY,
      stage: startStage,
      endless: true,
    };
  }

  // ===== 解锁与纪录 =====

  /** 通关 ENDLESS_CONFIG.unlockAfter 即解锁 */
  static isUnlocked(cleared = {}, config = ENDLESS_CONFIG) {
    return !!cleared[config.unlockAfter];
  }

  static getRecord(globalSave, config = ENDLESS_CONFIG) {
    return globalSave?.endless?.[config.recordKey] ?? 0;
  }

  /** 提交成绩，返回 { best, isNew } */
  static submitRecord(globalSave, wave, config = ENDLESS_CONFIG) {
    globalSave.endless = globalSave.endless || {};
    const prev = EndlessComposer.getRecord(globalSave, config);
    const isNew = wave > prev;
    if (isNew) globalSave.endless[config.recordKey] = wave;
    return { best: Math.max(prev, wave), isNew };
  }
}
