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
 *
 * 荣誉制（v9.52）：无尽不发常规奖励（装备/宝石/锻造石/BOSS 钻石/败局金币全部关闭，GameState.rewardPolicy='honor'），
 * 只有两样东西：历史最高波数纪录 + 一次性里程碑奖励（claimMilestones）。
 * 快速跳关（v9.52）：清波越快跳得越多（skipForWave），BOSS 波不越过。
 */
export const ENDLESS_CONFIG = {
  unlockAfter: 'S1-20',   // 通关第 2 章解锁
  wavesPerStage: 5,       // 每 5 波推进一次关卡档
  stageStep: 3,           // 每次推进 3 个关卡档
  bossEvery: 10,          // 每 10 波一个 BOSS
  maxStage: 200,
  recordKey: 'endlessBestWave', // 存在 globalSave.endless = { bestWave }
  /**
   * 一次性里程碑奖励（v9.52）：每档只能领一次，撑到第 N 波时 ≤N 的所有未领档一起发。
   * 无尽模式本身不发常规奖励（纯荣誉），这是唯一的钻石来源——防刷装备/宝石。
   * 数值锚点：剧情首通 50 钻/关，DIA100 兑换码 = 100 钻。
   */
  milestones: [
    { wave: 10, diamond: 500, stones: 10 },
    { wave: 25, diamond: 1000, stones: 20 },
    { wave: 50, diamond: 2000, notes: 1 },
    { wave: 100, diamond: 5000, title: '无尽行者' },
  ],
  /**
   * 快速跳关（v9.52）：波次清空后按本波用时决定跳过几波。跳关不刷怪、不发奖励、不计赏金，
   * 纯粹加速到达高压波位——难度档位按新波数算（compose 按 wave 取档），跳得越快怪越强。
   * 阈值锚点：普通僵尸顶部出发到墙 ≥6s（行程平衡约束），<10s 清完 = 明显碾压。
   */
  skip: {
    thresholds: [ // [用时上限(秒, 不含), 跳过波数]，从快到慢匹配
      [10, 3],
      [20, 2],
      [35, 1],
    ],
    maxSkip: 3,
  },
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
      brief: '没有终点。看看你能撑多少波。\n荣誉挑战：不发装备与材料，里程碑奖励一次性领取。',
      elite: false,
      wallHp: 20,
      totalWaves: Number.POSITIVE_INFINITY,
      stage: startStage,
      endless: true,
    };
  }

  // ===== 解锁与纪录 =====

  /** 通关 ENDLESS_CONFIG.unlockAfter 即解锁 */
  /**
   * 快速跳关（v9.52）：本波用时 → 跳过波数。
   * BOSS 波不可越过：若跳过会跨过下一个 BOSS 波，只跳到 BOSS 波前停（第 9 波秒清 → 第 10 波 BOSS 而非第 12 波）。
   * @param {number} wave 刚打完的波
   * @param {number} seconds 本波用时（真实秒，不含倍速放大的 dt）
   * @returns {{ skip: number, nextWave: number, clamped: boolean }}
   */
  skipForWave(wave, seconds) {
    const cfg = this.config.skip || { thresholds: [], maxSkip: 0 };
    let skip = 0;
    for (const [maxSec, n] of cfg.thresholds) {
      if (seconds < maxSec) { skip = n; break; }
    }
    skip = Math.min(skip, cfg.maxSkip ?? skip);
    const rawSkip = skip; // 不受 BOSS 截断时想跳几波（UI 解释"本可跳 N 波"用）
    if (skip <= 0) return { skip: 0, nextWave: wave + 1, clamped: false, rawSkip: 0 };
    // 不越过 BOSS 波：从 wave+1 起若范围内含 BOSS 波，停在它前一波
    let target = wave + 1;
    for (let w = wave + 1; w <= wave + skip; w++) {
      if (this.isBossWave(w)) break;
      target = w + 1;
    }
    const nextWave = target;
    const clamped = nextWave < wave + 1 + skip;
    return { skip: nextWave - wave - 1, nextWave, clamped, rawSkip };
  }

  // ===== 一次性里程碑奖励 =====

  /** 全部里程碑（按波数升序） */
  static milestones(config = ENDLESS_CONFIG) {
    return [...config.milestones].sort((a, b) => a.wave - b.wave);
  }

  /** 还没领的里程碑（存档里只记已领的 wave 数字） */
  static unclaimedMilestones(globalSave, config = ENDLESS_CONFIG) {
    const claimed = globalSave?.endless?.milestones || {};
    return EndlessComposer.milestones(config).filter(m => !claimed[m.wave]);
  }

  /**
   * 结算里程碑：撑到 reachedWave 时，≤它的所有未领档一起发（一次冲到 60 波 = 领 10/25/50 三档）。
   * 直接写入 globalSave（diamond / equipment.forgeStones|gunNotes / endless.milestones / titles），
   * 返回发放明细 [{ wave, diamond, stones, notes, title }]（空数组 = 无可领）。
   */
  static claimMilestones(globalSave, reachedWave, config = ENDLESS_CONFIG) {
    const due = EndlessComposer.unclaimedMilestones(globalSave, config).filter(m => m.wave <= reachedWave);
    if (!due.length) return [];
    globalSave.endless = globalSave.endless || {};
    globalSave.endless.milestones = globalSave.endless.milestones || {};
    const granted = [];
    for (const m of due) {
      globalSave.endless.milestones[m.wave] = true;
      if (m.diamond) globalSave.diamond = (globalSave.diamond || 0) + m.diamond;
      if (m.stones || m.notes) {
        globalSave.equipment = globalSave.equipment || {};
        if (m.stones) globalSave.equipment.forgeStones = (globalSave.equipment.forgeStones || 0) + m.stones;
        if (m.notes) globalSave.equipment.gunNotes = (globalSave.equipment.gunNotes || 0) + m.notes;
      }
      if (m.title) {
        globalSave.titles = globalSave.titles || [];
        if (!globalSave.titles.includes(m.title)) globalSave.titles.push(m.title);
      }
      granted.push({ wave: m.wave, diamond: m.diamond || 0, stones: m.stones || 0, notes: m.notes || 0, title: m.title || null });
    }
    return granted;
  }

  /** 里程碑奖励文案（结算页用） */
  static describeMilestone(m) {
    const parts = [];
    if (m.diamond) parts.push(`💎${m.diamond}`);
    if (m.stones) parts.push(`⚒️锻造石×${m.stones}`);
    if (m.notes) parts.push(`📜枪械图纸×${m.notes}`);
    if (m.title) parts.push(`🏅「${m.title}」`);
    return parts.join(' ');
  }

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
