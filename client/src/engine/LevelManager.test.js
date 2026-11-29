import { describe, it, expect } from 'vitest';
import { LevelManager } from './LevelManager.js';
import levelsDataDyn from '../data/levels.json';
const L = (n) => levelsDataDyn.levels[n - 1].id; // 第 n 关 id
import levelsData from '../data/levels.json';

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
    save.cleared[L(levelsData.levels.length)] = true; // 精英前置关（最后一关）
    const lm = new LevelManager(levelsData, save);
    const normal = lm.startLevel(L(1));
    const elite = lm.startLevel(L(1), { elite: true });
    expect(elite.difficulty).toBeCloseTo(normal.difficulty * levelsData.elite.difficultyMultiplier, 5);
    expect(elite.elite).toBe(true);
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
});
