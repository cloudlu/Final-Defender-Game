import levelsData from '../data/levels.json';
import balanceData from '../data/balance.json';
import { LEVEL_NAMES } from '../data/levelNames.js';

/**
 * LevelManager: 关卡表驱动。职责：
 * 1. 关卡解锁判定（unlockAfter 链 + 精英难度）
 * 2. 关卡波次组成（enemyWaves 表 → 出怪队列）
 * 3. 星级评定（按通关时墙血百分比）
 * 纯逻辑无 Phaser 依赖。
 */
export class LevelManager {
  constructor(levelsConfig = levelsData, playerSave = null) {
    this.levels = levelsConfig.levels;
    this.elite = levelsConfig.elite || null;
    this.save = playerSave || { cleared: {}, stars: {}, eliteUnlocked: false };
  }

  /** 关卡显示名：优先 levelNames.js（200 关独立名称），无则回退 levels.json 的 name */
  static displayName(levelId, fallback = '') {
    return LEVEL_NAMES[levelId] || fallback || levelId;
  }

  /** @returns 关卡列表（含解锁状态与星级） */
  getLevelList() {
    return this.levels.map(lv => ({
      id: lv.id,
      name: LevelManager.displayName(lv.id, lv.name),
      brief: lv.brief,
      waves: lv.enemyWaves.length,
      unlocked: this.isUnlocked(lv.id),
      stars: this.save.stars[lv.id] || 0,
      difficulty: lv.difficulty,
      hasBoss: !!lv.bossId, // v9.26：选关卡片 BOSS 标记
    }));
  }

  getLevel(levelId) {
    return this.levels.find(lv => lv.id === levelId) || null;
  }

  isUnlocked(levelId) {
    const lv = this.getLevel(levelId);
    if (!lv) return false;
    if (!lv.unlockAfter) return true;
    return !!this.save.cleared[lv.unlockAfter];
  }

  isEliteUnlocked() {
    return this.elite ? !!this.save.cleared[this.elite.unlockAfter] : false;
  }

  /**
   * 精英开关全局解锁后，单关准入：**该关普通模式已通关**才可打精英（v9.58，用户："不应该过了普通关卡才可以打精英关卡吗"）。
   * 此前开关解锁后所有已解锁关（含 S1-01）都能直接开精英，`startLevel` 也不校验——引擎层零门槛，全靠 UI 按钮隐藏。
   * 全局未解锁时恒为 false（先过 unlockAfter 再谈单关）。
   */
  canPlayElite(levelId) {
    if (!this.isEliteUnlocked()) return false;
    return !!this.save.cleared[levelId];
  }

  /**
   * 一组关卡 id 中的"最新进度"索引：第一个已解锁且未通关的关卡；全部通关则指向最后一关。
   * 用于进入章节时直接定位到玩家当前所在页，免去手动翻页。
   * @param {string[]} levelIds 按展示顺序排列的关卡 id
   * @returns {number} 索引；空数组返回 -1
   */
  getLatestLevelIndex(levelIds) {
    let lastUnlocked = -1;
    for (let i = 0; i < levelIds.length; i++) {
      const unlocked = this.isUnlocked(levelIds[i]);
      if (unlocked) lastUnlocked = i;
      if (unlocked && !this.save.cleared[levelIds[i]]) return i;
    }
    return lastUnlocked;
  }

  /**
   * 装备品阶（原版规则：1-9 关 1 阶、10-19 关 2 阶 … 每 10 关一档）。
   * stage = 全局关卡序号（levels.json._stage，S1-01=1 … S4-50=200）。
   * v9.19 修复：此前 GameState 用 currentWave（关内波次 1~19）算 tier → 永远只有 1~2 阶。
   */
  static tierForStage(stage) {
    const s = Math.max(1, Math.floor(stage || 1));
    return Math.floor(s / 10) + 1; // 1-9→1, 10-19→2, 20-29→3 …
  }

  /** 精英难度品阶加成：唯一来源 balance.json.eliteTierBonus（默认 1） */
  static eliteTierBonus() {
    return balanceData.eliteTierBonus ?? 1;
  }

  /**
   * 掉落装备品阶（含精英加成）——GameState._dropTier 与 MenuScene 关卡卡预览的**唯一口径**（v9.58）。
   * 此前 UI 侧没有预览，levels.json 的"第 N 关。品阶 K"文案又比公式少 1（第 10 关写品阶 1，实际掉 2 阶）。
   * 现在 UI 数字和引擎掉落都从这里算，文案不再手写品阶。
   */
  static dropTierForStage(stage, { elite = false } = {}) {
    let tier = LevelManager.tierForStage(stage);
    if (elite) tier += LevelManager.eliteTierBonus();
    return tier;
  }

  /** 关卡 id → 全局序号（S1-01→1, S2-15→65, S4-50→200）；无法解析返回 1 */
  static stageForLevelId(levelId) {
    const m = /^S(\d)-(\d+)$/.exec(String(levelId || ''));
    if (!m) return 1;
    return (Number(m[1]) - 1) * 50 + Number(m[2]);
  }

  /** 开始关卡：返回运行时关卡状态（WaveManager 消费） */
  startLevel(levelId, { elite = false } = {}) {
    const lv = this.getLevel(levelId);
    if (!lv) throw new Error(`Unknown level: ${levelId}`);
    if (!this.isUnlocked(levelId)) throw new Error(`Level locked: ${levelId}`);
    // v9.58：精英准入守卫——该关普通未通关（或精英开关未全局解锁）时静默降级为普通，
    // 不抛错：MenuScene 在精英模式下会隐藏不可打的关，这里只是引擎层兜底（防止 registry 伪造 eliteMode 绕过 UI）
    const eliteAllowed = elite && this.canPlayElite(levelId);
    return {
      levelId: lv.id,
      name: LevelManager.displayName(lv.id, lv.name),
      hasBoss: !!lv.bossId, // v9.26：UI 显示 BOSS 标记
      // v9.58：bossId 透传给 GameState._spawnBoss。此前运行时没带这个字段 → 生产代码 cfgId 恒为 undefined
      // → `find` 失败静默回退 bossConfig[0] → 所有剧情关 BOSS 都是"胖尸王"（测试手搓 rt 时带了 bossId，所以测试绿、生产错）
      bossId: lv.bossId ?? null,
      brief: lv.brief,
      enemyWaves: lv.enemyWaves,
      difficulty: lv.difficulty * (eliteAllowed ? this.elite.difficultyMultiplier : 1),
      elite: eliteAllowed,
      wallHp: lv.wallHp,
      totalWaves: lv.enemyWaves.length,
      // v9.53m：首通钻石只从 levels.json 读——此前 GameScene 写 `diamondReward || 50`，
      // 而运行时根本没带这个字段 → 全 200 关都发 50，配置里的 30~200 阶梯从未生效
      diamondReward: lv.diamondReward ?? 0,
      stage: lv._stage ?? LevelManager.stageForLevelId(lv.id), // 全局序号（装备品阶依据）
    };
  }

  /**
   * 关卡通关结算。
   * @returns {{ cleared: boolean, stars: number, newRecord: boolean, perfect: boolean, newPerfect: boolean }}
   */
  completeLevel(levelId, { wallHpLeft = 0, wallHpMax = 1, elite = false } = {}) {
    const pct = wallHpLeft / wallHpMax;
    // v9.53h：阈值唯一来源 balance.json.starThresholds（此前 completeLevel 内联 0.8/0.5，
    // static starThresholds 是键名还不一致的死副本——改配置不生效）
    const t = balanceData.starThresholds;
    const stars = pct >= t.threeStar ? 3 : pct >= t.twoStar ? 2 : 1;
    const key = elite ? `${levelId}:elite` : levelId;
    const prev = this.save.stars[key] || 0;
    const newRecord = stars > prev;
    if (newRecord) this.save.stars[key] = stars;
    this.save.cleared[levelId] = true;
    if (elite) this.save.cleared[`${levelId}:elite`] = true;
    // v9.63 完美通关（纯荣誉标识，无奖励）：结算时墙血未损（= 上限）才记录。
    // 与三星同一条轴的顶格：三星 = 余量 ≥80%，完美 = 100%。普通/精英分开存（键口径同 stars），
    // 只增不减（二刷掉血不抹掉历史完美）；1e-9 容错除法浮点尾数。
    if (!this.save.perfect) this.save.perfect = {}; // 旧档无此键：懒初始化（构造器不动，兼容远端旧骨架）
    const perfect = wallHpLeft >= wallHpMax - 1e-9;
    const newPerfect = perfect && !this.save.perfect[key];
    if (perfect) this.save.perfect[key] = true;
    return { cleared: true, stars, newRecord, perfect, newPerfect };
  }
}
