import { describe, it, expect } from 'vitest';
import { LevelManager } from './LevelManager.js';
import levelsDataDyn from '../data/levels.json';
const L = (n) => levelsDataDyn.levels[n - 1].id; // 第 n 关 id
import levelsData from '../data/levels.json';
import balanceData from '../data/balance.json';

const emptySave = { cleared: {}, stars: {}, eliteUnlocked: false };
describe('LevelManager', () => {
  it('first level unlocked, later levels locked initially', () => {
    const lm = new LevelManager(levelsData, emptySave);
    const list = lm.getLevelList();
    expect(list[0].unlocked).toBe(true);
    expect(list[1].unlocked).toBe(false);
  });

  it('completing a level unlocks the next and persists stars', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    lm.completeLevel(L(1), { wallHpLeft: 18, wallHpMax: 20 });
    expect(save.cleared[L(1)]).toBe(true);
    expect(save.stars[L(1)]).toBe(3); // 90% >= 80%
    expect(lm.getLevelList().find(l => l.id === L(2)).unlocked).toBe(true);
  });

  it('star ratings follow wall hp thresholds', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    expect(lm.completeLevel(L(1), { wallHpLeft: 16, wallHpMax: 20 }).stars).toBe(3);
    expect(lm.completeLevel(L(1), { wallHpLeft: 10, wallHpMax: 20 }).stars).toBe(2);
    expect(lm.completeLevel(L(1), { wallHpLeft: 1, wallHpMax: 20 }).stars).toBe(1);
  });

  describe('完美通关 perfect（v9.63：墙血无损 = 结算时满墙血，🛡️ 纯荣誉标识）', () => {
    it('墙血无损 → perfect=true 并记录；掉血 → false 不记录（1e-9 容错浮点尾数）', () => {
      const save = { cleared: {}, stars: {}, eliteUnlocked: false };
      const lm = new LevelManager(levelsData, save);
      expect(lm.completeLevel(L(1), { wallHpLeft: 20, wallHpMax: 20 }).perfect).toBe(true);
      expect(save.perfect[L(1)]).toBe(true);
      const lm2 = new LevelManager(levelsData, { cleared: {}, stars: {}, eliteUnlocked: false });
      expect(lm2.completeLevel(L(1), { wallHpLeft: 19, wallHpMax: 20 }).perfect).toBe(false);
      expect(lm2.save.perfect?.[L(1)]).toBeFalsy();
      // 浮点尾数：19.999999999999996/20 这类除法残留不丢完美
      const lm3 = new LevelManager(levelsData, { cleared: {}, stars: {}, eliteUnlocked: false });
      expect(lm3.completeLevel(L(1), { wallHpLeft: 20 - 1e-9, wallHpMax: 20 }).perfect).toBe(true);
    });

    it('普通/精英对称：同关各自记录，普通完美不算精英完美（键口径同 stars）', () => {
      const save = { cleared: {}, stars: {}, eliteUnlocked: false };
      const lm = new LevelManager(levelsData, save);
      save.cleared[levelsData.elite.unlockAfter] = true;
      save.cleared[L(1)] = true;
      const normal = lm.completeLevel(L(1), { wallHpLeft: 20, wallHpMax: 20 });
      expect(normal.perfect).toBe(true);
      expect(save.perfect[L(1)]).toBe(true);
      const elite = lm.completeLevel(L(1), { wallHpLeft: 19, wallHpMax: 20, elite: true });
      expect(elite.perfect).toBe(false);                        // 精英掉血：不记
      expect(save.perfect[`${L(1)}:elite`]).toBeFalsy();
      expect(save.perfect[L(1)]).toBe(true);                    // 普通记录不受影响
      const elitePerfect = lm.completeLevel(L(1), { wallHpLeft: 20, wallHpMax: 20, elite: true });
      expect(elitePerfect.perfect).toBe(true);
      expect(save.perfect[`${L(1)}:elite`]).toBe(true);
    });

    it('只增不减：已有完美后掉血二刷不抹掉历史；newPerfect 只在首次 true', () => {
      const save = { cleared: {}, stars: {}, eliteUnlocked: false };
      const lm = new LevelManager(levelsData, save);
      const first = lm.completeLevel(L(1), { wallHpLeft: 20, wallHpMax: 20 });
      expect(first.newPerfect).toBe(true);
      const again = lm.completeLevel(L(1), { wallHpLeft: 5, wallHpMax: 20 });
      expect(again.perfect).toBe(false);
      expect(again.newPerfect).toBe(false);
      expect(save.perfect[L(1)]).toBe(true); // 历史保持
    });

    it('旧档无 perfect 键：懒初始化不抛错（远端旧骨架兼容，铁律 13 校验器放行未知键）', () => {
      const save = { cleared: {}, stars: {} }; // 没有 perfect、没有 eliteUnlocked——旧玩家真实档形状
      const lm = new LevelManager(levelsData, save);
      const r = lm.completeLevel(L(1), { wallHpLeft: 20, wallHpMax: 20 });
      expect(r.perfect).toBe(true);
      expect(save.perfect[L(1)]).toBe(true);
    });
  });

  it('星级阈值读 balance.json.starThresholds（唯一来源，边界值直测）', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    const t = balanceData.starThresholds;
    expect(lm.completeLevel(L(1), { wallHpLeft: t.threeStar, wallHpMax: 1 }).stars).toBe(3);
    expect(lm.completeLevel(L(1), { wallHpLeft: t.threeStar - 0.0001, wallHpMax: 1 }).stars).toBe(2);
    expect(lm.completeLevel(L(1), { wallHpLeft: t.twoStar, wallHpMax: 1 }).stars).toBe(2);
    expect(lm.completeLevel(L(1), { wallHpLeft: t.twoStar - 0.0001, wallHpMax: 1 }).stars).toBe(1);
  });

  it('star record only improves (never downgrades)', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    lm.completeLevel(L(1), { wallHpLeft: 18, wallHpMax: 20 });
    const r = lm.completeLevel(L(1), { wallHpLeft: 2, wallHpMax: 20 });
    expect(r.stars).toBe(1);       // 本次 1 星
    expect(r.newRecord).toBe(false);
    expect(save.stars[L(1)]).toBe(3); // 历史保持 3 星
  });

  it('elite unlocks after clearing the elite unlockAfter level', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    expect(lm.isEliteUnlocked()).toBe(false);
    lm.completeLevel(levelsData.elite.unlockAfter, { wallHpLeft: 5, wallHpMax: 25 });
    expect(lm.isEliteUnlocked()).toBe(true);
  });

  it('startLevel applies elite difficulty multiplier', () => {
    const save = { cleared: {}, stars: {}, eliteUnlocked: true };
    save.cleared[levelsData.elite.unlockAfter] = true; // 精英开关全局前置（S1-40）
    save.cleared[L(1)] = true; // v9.58：精英准入要求该关普通已通关
    const lm = new LevelManager(levelsData, save);
    expect(lm.isEliteUnlocked()).toBe(true);
    const normal = lm.startLevel(L(1));
    const elite = lm.startLevel(L(1), { elite: true });
    expect(elite.difficulty).toBeCloseTo(normal.difficulty * levelsData.elite.difficultyMultiplier, 5);
    expect(elite.elite).toBe(true);
  });

  it('startLevel 带入 levels.json 的首通钻石（v9.53m）', () => {
    // 旧实现：GameScene 读 this.levelRuntime.diamondReward || 50，而运行时压根没这个字段 → 200 关恒发 50
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm = new LevelManager(levelsData, save);
    expect(lm.startLevel(L(1)).diamondReward).toBe(levelsData.levels[0].diamondReward);
  });

  it('startLevel 透传 bossId（v9.58：此前运行时没带 → 所有剧情关 BOSS 都回退成 bossConfig[0] 胖尸王）', () => {
    const bossLevel = levelsData.levels.find(lv => lv.bossId);
    // 先解锁到该关
    const save = { cleared: {}, stars: {}, eliteUnlocked: false };
    const lm2 = new LevelManager(levelsData, save);
    for (const lv of levelsData.levels) { if (lv.id === bossLevel.id) break; save.cleared[lv.id] = true; }
    const rt = lm2.startLevel(bossLevel.id);
    expect(rt.bossId).toBe(bossLevel.bossId);
    expect(rt.hasBoss).toBe(true);
    // 无 BOSS 的关 → null（不是 undefined：GameState 用 `find(b => b.id === cfgId)` 匹配）
    const lm = new LevelManager(levelsData, emptySave);
    expect(lm.startLevel(L(1)).bossId).toBeNull();
    expect(lm.startLevel(L(1)).hasBoss).toBe(false);
  });

  describe('精英单关准入 canPlayElite（v9.58，用户："不应该过了普通关卡才可以打精英关卡吗"）', () => {
    const mk = (cleared = []) => {
      const save = { cleared: Object.fromEntries(cleared.map(id => [id, true])), stars: {}, eliteUnlocked: false };
      return new LevelManager(levelsData, save);
    };
    it('精英开关未全局解锁（未过 S1-40）→ 任何关都 false，即便该关普通已通关', () => {
      const lm = mk([L(1), L(2), L(3)]);
      expect(lm.isEliteUnlocked()).toBe(false);
      expect(lm.canPlayElite(L(1))).toBe(false);
    });
    it('开关解锁后：普通已通关的关 true，未通关的关 false', () => {
      const lm = mk([levelsData.elite.unlockAfter, L(1)]);
      expect(lm.isEliteUnlocked()).toBe(true);
      expect(lm.canPlayElite(L(1))).toBe(true);
      expect(lm.canPlayElite(L(2))).toBe(false);
      expect(lm.canPlayElite('NOPE')).toBe(false);
    });
    it('startLevel 精英请求未达门槛 → 静默降级为普通（elite=false、难度不乘），不抛错', () => {
      const lm = mk([levelsData.elite.unlockAfter, L(1)]);
      // L(2) 未通关但已解锁（L(1) 已通关）
      const rt = lm.startLevel(L(2), { elite: true });
      expect(rt.elite).toBe(false);
      expect(rt.difficulty).toBe(lm.getLevel(L(2)).difficulty);
      // L(1) 已通关 → 精英生效
      const rt1 = lm.startLevel(L(1), { elite: true });
      expect(rt1.elite).toBe(true);
    });
  });

  describe('dropTierForStage：掉落品阶唯一口径（GameState._dropTier 与 MenuScene 预览同源，v9.58）', () => {
    it('普通 = tierForStage；精英 = +balance.eliteTierBonus', () => {
      const bonus = balanceData.eliteTierBonus;
      for (const s of [1, 9, 10, 19, 35, 100, 200]) {
        expect(LevelManager.dropTierForStage(s)).toBe(LevelManager.tierForStage(s));
        expect(LevelManager.dropTierForStage(s, { elite: true })).toBe(LevelManager.tierForStage(s) + bonus);
      }
    });
    it('levels.json 整十关 brief 的"品阶 K"与公式一致（此前文案比公式少 1：第 10 关写品阶 1、实际掉 2 阶）', () => {
      for (const lv of levelsData.levels) {
        const m = /^第 (\d+) 关。品阶 (\d+) 的装备在此掉落。$/.exec(lv.brief || '');
        if (!m) continue;
        expect(Number(m[2]), lv.id).toBe(LevelManager.tierForStage(lv._stage));
        expect(Number(m[1]), lv.id).toBe(lv._stage);
      }
    });
  });

  it('startLevel throws on locked or unknown level', () => {
    const lm = new LevelManager(levelsData, emptySave);
    expect(() => lm.startLevel(L(2))).toThrow();
    expect(() => lm.startLevel('NOPE')).toThrow();
  });

  it('real config: every enemyWaves entry references existing enemies and unlock chain is sound', () => {
    const lm = new LevelManager(levelsData, emptySave);
    for (const lv of levelsData.levels) {
      expect(lv.enemyWaves.length).toBeGreaterThan(0);
      expect(lv.enemyWaves.every(w => w.length > 0)).toBe(true);
      if (lv.unlockAfter) {
        expect(levelsData.levels.some(l => l.id === lv.unlockAfter)).toBe(true);
      }
    }
    expect(lm.getLevelList().length).toBe(levelsDataDyn.levels.length);
  });

  describe('getLatestLevelIndex（进章节自动定位到最新进度页）', () => {
    const s1 = levelsData.levels.filter(l => l.id.startsWith('S1')).map(l => l.id);
    const clearN = (n) => {
      const save = { cleared: {}, stars: {}, eliteUnlocked: false };
      const lm = new LevelManager(levelsData, save);
      for (let i = 0; i < n; i++) lm.completeLevel(s1[i], { wallHpLeft: 20, wallHpMax: 20 });
      return lm;
    };

    it('全新存档：指向第一关', () => {
      expect(clearN(0).getLatestLevelIndex(s1)).toBe(0);
    });

    it('打了 N 关：指向第 N+1 关（第一个未通关的已解锁关）', () => {
      expect(clearN(1).getLatestLevelIndex(s1)).toBe(1);
      expect(clearN(7).getLatestLevelIndex(s1)).toBe(7);
      expect(clearN(40).getLatestLevelIndex(s1)).toBe(40);
    });

    it('章节全通：指向最后一关', () => {
      expect(clearN(s1.length).getLatestLevelIndex(s1)).toBe(s1.length - 1);
    });

    it('中间漏关但后续已解锁（非线性解锁图）：仍指向第一个未通关的已解锁关', () => {
      // 当前关卡表是线性链，用 mock 解锁判定构造非线性状态：1、2 通关，3 未通关，4 已解锁
      const lm = clearN(2);
      lm.isUnlocked = (id) => id !== s1[4];
      expect(lm.getLatestLevelIndex(s1)).toBe(2);
    });

    it('空数组返回 -1', () => {
      expect(clearN(0).getLatestLevelIndex([])).toBe(-1);
    });
  });

  describe('装备品阶（v9.19：按全局关卡序号每 10 关一档）', () => {
    it('tierForStage：1-9→1阶，10-19→2阶，…，191-200→21阶（原版：200 关解锁 21 阶）', () => {
      expect(LevelManager.tierForStage(1)).toBe(1);
      expect(LevelManager.tierForStage(9)).toBe(1);
      expect(LevelManager.tierForStage(10)).toBe(2);
      expect(LevelManager.tierForStage(19)).toBe(2);
      expect(LevelManager.tierForStage(20)).toBe(3);
      expect(LevelManager.tierForStage(35)).toBe(4);   // 亮亮打到 S1-35 → 应掉 4 阶
      expect(LevelManager.tierForStage(100)).toBe(11);
      expect(LevelManager.tierForStage(200)).toBe(21);
    });

    it('tierForStage 边界：0/null/NaN/undefined → 1 阶', () => {
      expect(LevelManager.tierForStage(0)).toBe(1);
      expect(LevelManager.tierForStage(null)).toBe(1);
      expect(LevelManager.tierForStage(undefined)).toBe(1);
      expect(LevelManager.tierForStage(NaN)).toBe(1);
    });

    it('stageForLevelId：S1-01→1, S1-50→50, S2-01→51, S4-50→200；非法→1', () => {
      expect(LevelManager.stageForLevelId('S1-01')).toBe(1);
      expect(LevelManager.stageForLevelId('S1-35')).toBe(35);
      expect(LevelManager.stageForLevelId('S1-50')).toBe(50);
      expect(LevelManager.stageForLevelId('S2-01')).toBe(51);
      expect(LevelManager.stageForLevelId('S4-50')).toBe(200);
      expect(LevelManager.stageForLevelId('nope')).toBe(1);
      expect(LevelManager.stageForLevelId(null)).toBe(1);
    });

    it('startLevel runtime 带 stage，与 _stage 一致', () => {
      const save = { cleared: {}, stars: {}, eliteUnlocked: false };
      save.cleared[L(34)] = true; // 解锁 S1-35
      const lm = new LevelManager(levelsData, save);
      const rt = lm.startLevel(L(35));
      expect(rt.stage).toBe(35);
      expect(LevelManager.tierForStage(rt.stage)).toBe(4);
    });
  });
});
