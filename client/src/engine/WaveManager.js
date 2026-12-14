/**
 * WaveManager: 出怪调度。
 * 三种模式（优先级：level > composer > 旧 fallback）：
 *  - level: 关卡表驱动（enemyWaves 数组指定每波敌人种类，波内数量=表长×3 只）
 *  - composer: 运行时合成（v9.29 无尽模式）。每波调 composer.compose(currentWave, rng) 拿构成，
 *              数据形状与关卡分支一致，永无终波。复用同一套出怪/难度/BOSS 链路，零"无尽分支"
 *  - endless: 旧随机公式（无 level 无 composer 时的 fallback，仅测试/兜底）
 */
import { GRID } from './GridConstants.js';

export class WaveManager {
  constructor(balanceConfig, enemyConfigs, levelRuntime = null, composer = null) {
    this.balance = balanceConfig;
    this.enemyConfigs = enemyConfigs;
    // 优先级：level > composer。关卡模式一定传 level；无尽模式由 GameState 传 level=null + composer
    // （无尽下若把 buildRuntime() 的壳当 level 传入，会走关卡分支 → enemyWaves 为空 → 不出怪）
    this.level = levelRuntime || null;
    this.composer = this.level ? null : composer;
    this.currentWave = 0;
    this.waveActive = false;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.spawnInterval = 0.8;
    this.levelComplete = false;
    this.stage = levelRuntime?.stage ?? 1; // 当前关卡档（装备掉落品阶依据；composer 模式每波更新）
  }

  startWave(rng) {
    this.currentWave++;
    this.waveActive = true;

    // 三种模式统一归一化：{ kinds, perKind, density, difficulty, isFinalWave, isBossWave }
    let spec;
    if (this.level) {
      const isFinalWave = this.currentWave >= this.level.totalWaves;
      const kinds = this.level.enemyWaves[this.currentWave - 1]
        || this.level.enemyWaves[this.level.enemyWaves.length - 1];
      const normalKinds = kinds.filter(k => k !== 'BOSS');
      spec = {
        kinds: normalKinds,
        perKind: Math.round((isFinalWave ? 10 : 8) * (this.level.density || 1)),
        density: this.level.density || 1,
        difficulty: this.level.difficulty,
        isFinalWave,
        isBossWave: isFinalWave && kinds.includes('BOSS'),
      };
    } else if (this.composer) {
      const c = this.composer.compose(this.currentWave, rng);
      this.stage = c.stage;
      spec = {
        kinds: c.kinds,
        perKind: Math.round((c.isBossWave ? 6 : 8) * (c.density || 1)), // BOSS 波小怪略少，留出 BOSS 存在感
        density: c.density || 1,
        difficulty: c.difficulty,
        isFinalWave: false,
        isBossWave: c.isBossWave,
      };
      this.pendingBossId = c.bossId;
    } else {
      spec = null; // 旧 fallback
    }

    const baseDiff = spec ? spec.difficulty : 1;
    const diffMult = baseDiff * (1 + (this.currentWave - 1) * this.balance.difficultyScalePerWave);

    this.spawnQueue = [];
    // 原版尸潮规模：出怪高频持续（间隔下限 0.15s），波次前 70% 时间刷完
    const density = spec ? spec.density : 1;
    this.spawnInterval = Math.max(0.15, (0.5 - this.currentWave * 0.015) / density);

    let composition;
    if (spec) {
      composition = [];
      for (const kind of spec.kinds) {
        for (let i = 0; i < spec.perKind; i++) composition.push(kind);
      }
      this.bossWave = spec.isBossWave;
    } else {
      const enemyCount = 5 + Math.floor(this.currentWave * 1.5);
      composition = Array.from({ length: enemyCount }, () => this._pickRandomId(rng));
      this.bossWave = false;
    }

    for (let i = 0; i < composition.length; i++) {
      const spawnCol = rng.nextInt(1, GRID.COLS - 2);
      const configId = composition[i];
      const cfg = this.enemyConfigs.find(e => e.id === configId) || this.enemyConfigs[0];
      this.spawnQueue.push({
        configId: cfg.id, config: cfg, difficultyMultiplier: diffMult,
        spawnCol, spawnRow: 0,
      });
    }

    this.spawnTimer = 0;
    return {
      wave: this.currentWave, count: this.spawnQueue.length,
      isFinalWave: spec ? spec.isFinalWave : false, difficultyMultiplier: diffMult,
    };
  }

  update(dt) {
    if (!this.waveActive || this.spawnQueue.length === 0) return null;
    this.spawnTimer += dt;
    if (this.spawnTimer >= this.spawnInterval) {
      this.spawnTimer -= this.spawnInterval;
      return this.spawnQueue.shift();
    }
    return null;
  }

  isWaveComplete(aliveCount) {
    return this.waveActive && this.spawnQueue.length === 0 && aliveCount === 0;
  }

  endWave() { this.waveActive = false; }

  /**
   * 无尽快速跳关（v9.52）：跳过 n 波 = 波数计数直接前进（下一波按新波数合成）。
   * 不刷怪、不发奖励、不计赏金——纯粹加速到达高压波位；难度档位由 compose 按新 wave 取。
   * @returns {number} 实际跳过数
   */
  skipWaves(n) {
    if (!this.isEndless || !(n > 0)) return 0;
    const k = Math.floor(n);
    this.currentWave += k;
    this.skippedWaves = (this.skippedWaves || 0) + k;
    return k;
  }

  /** 关卡通关：打完最后一波 */
  isLevelComplete() {
    return !!this.level && this.levelComplete;
  }

  /** 在 waveComplete 回调后由 GameState 通知：若已是最后一波则标记通关 */
  notifyWaveEnded() {
    if (this.level && !this.waveActive && this.currentWave >= this.level.totalWaves) {
      this.levelComplete = true;
    }
  }

  /** 是否无尽（composer）模式 */
  get isEndless() { return !this.level && !!this.composer; }

  /** 当前波应生成的 BOSS id（关卡模式读 level.bossId；composer 模式读 pendingBossId） */
  get bossIdForWave() {
    if (!this.bossWave) return null;
    return this.level ? this.level.bossId : (this.pendingBossId ?? null);
  }

  getWaveGoldBonus() {
    return this.balance.earlySummonBonusGold + this.currentWave * (this.level ? 8 : 5);
  }

  _pickRandomId(rng) {
    return rng.pick(this.enemyConfigs).id;
  }
}
