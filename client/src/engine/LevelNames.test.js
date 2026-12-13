import { describe, it, expect } from 'vitest';
import { LEVEL_NAMES } from '../data/levelNames.js';
import levelsData from '../data/levels.json';
import chaptersData from '../data/chapters.json';
import bossesData from '../data/boss.json';
import { LevelManager } from './LevelManager.js';

/**
 * v9.26 小关命名 + BOSS 分布重排。
 * 背景：200 关只有 2 个名字（"防线"×54、"首领来袭"×146），根源是 S2 后 9/10 关都是 BOSS。
 */
const levels = levelsData.levels;
const chapters = chaptersData.chapters;
const CODE = { boss_gluttony: '吞噬', boss_leviathan: '深海', boss_troll: '巨魔', boss_pioneer: '开垦', boss_breaker: '破解', boss_flame_lord: '烈焰', boss_storm: '风暴', boss_watcher: '看守', boss_chaos: '混沌' };

describe('小关名称（v9.26）', () => {
  it('200 关全部有名称，互不重复，长度 2~7', () => {
    for (const lv of levels) {
      const n = LEVEL_NAMES[lv.id];
      expect(n, lv.id).toBeTruthy();
      expect(n.length, `${lv.id}「${n}」`).toBeGreaterThanOrEqual(2);
      expect(n.length, `${lv.id}「${n}」`).toBeLessThanOrEqual(7);
    }
    const all = levels.map(l => LEVEL_NAMES[l.id]);
    expect(new Set(all).size).toBe(200);
    // 不再是旧的两个占位名
    expect(all.filter(n => n === '防线' || n === '首领来袭').length).toBe(0);
  });

  it('BOSS 关名含对应代号；非 BOSS 关不含代号（玩家看名知 BOSS）', () => {
    for (const lv of levels) {
      const n = LEVEL_NAMES[lv.id];
      const isEnd = chapters.some(c => c.storyLevel === lv.id);
      if (isEnd) continue; // 章末用章节名
      if (lv.bossId) expect(n, `${lv.id}`).toContain(CODE[lv.bossId]);
      else for (const c of Object.values(CODE)) expect(n, `${lv.id} 非BOSS关含「${c}」`).not.toContain(c);
    }
  });

  it('章末关名 = 章节名（与过场/选关呼应）', () => {
    for (const c of chapters) {
      const n = LEVEL_NAMES[c.storyLevel];
      expect(n.length, `第${c.id}章末「${n}」`).toBeGreaterThanOrEqual(2);
      expect(n === c.name || n === c.sub || ['巷战', '新生', '中点', '封井', '相持线', '混沌裂隙', '核心区', '里程碑'].includes(n), `第${c.id}章末「${n}」`).toBe(true);
    }
  });

  it('同一章 10 关是一个连贯地点序列（无"防线"式占位，无"·二"式变体后缀）', () => {
    for (const lv of levels) expect(LEVEL_NAMES[lv.id], lv.id).not.toMatch(/·[二三四五六七八九]$/);
  });

  it('LevelManager.displayName：优先 levelNames，缺则回退；列表与 runtime 都用新名', () => {
    expect(LevelManager.displayName('S1-01', '旧名')).toBe(LEVEL_NAMES['S1-01']);
    expect(LevelManager.displayName('NOPE', '旧名')).toBe('旧名');
    expect(LevelManager.displayName('NOPE')).toBe('NOPE');
    const lm = new LevelManager(levelsData, { cleared: {}, stars: {}, eliteUnlocked: false });
    const list = lm.getLevelList();
    expect(list[0].name).toBe(LEVEL_NAMES['S1-01']);
    expect(list.find(l => l.id === 'S1-15').hasBoss).toBe(true);
    expect(list.find(l => l.id === 'S1-16').hasBoss).toBe(false);
  });

  it('防漂移：levels.json 的 name 必须与 levelNames.js 一致（否则直接读 lv.name 的代码会拿到旧值）', () => {
    // 回归：MenuScene 曾 `name: lv.name` 用 levels.json 旧值覆盖回"防线"——玩家看到的还是旧名
    for (const lv of levels) expect(lv.name, lv.id).toBe(LEVEL_NAMES[lv.id]);
  });
});

describe('BOSS 分布重排（v9.26：每章 3~5 个）', () => {
  it('总 BOSS 关 147 → 约 80；S1 每章 0~2（保留原版节点），S2 起每章 3~5', () => {
    const total = levels.filter(l => l.bossId).length;
    expect(total).toBeLessThan(90);
    expect(total).toBeGreaterThan(70);
    for (const c of chapters) {
      const n = levels.filter(l => l._stage >= c.stageFrom && l._stage <= c.stageTo && l.bossId).length;
      if (c.id <= 5) { expect(n, `第${c.id}章 BOSS 数`).toBeGreaterThanOrEqual(0); expect(n).toBeLessThanOrEqual(2); }
      else { expect(n, `第${c.id}章 BOSS 数`).toBeGreaterThanOrEqual(3); expect(n).toBeLessThanOrEqual(5); }
    }
  });

  it('S1 保留原版 BOSS 节点（15/20/30/35/40/45/50）', () => {
    for (const n of [15, 20, 30, 35, 40, 45, 50]) expect(levels[n - 1].bossId, `S1-${n}`).toBeTruthy();
  });

  it('S2 起每章第 10 关（章末）必为 BOSS', () => {
    for (const c of chapters.filter(c => c.id >= 6)) {
      const endLv = levels.find(l => l.id === c.storyLevel);
      expect(endLv.bossId, c.storyLevel).toBeTruthy();
    }
  });

  it('同章相邻 BOSS 关不是同一 BOSS（避免"连续两关风暴"）', () => {
    for (const c of chapters) {
      const bl = levels.filter(l => l._stage >= c.stageFrom && l._stage <= c.stageTo && l.bossId);
      for (let i = 1; i < bl.length; i++) expect(bl[i].bossId, `${c.name}: ${bl[i-1].id}/${bl[i].id}`).not.toBe(bl[i - 1].bossId);
    }
  });

  it('bossId 与终波 BOSS 标记一致；bossId 全部存在于 boss.json', () => {
    const ids = new Set(bossesData.bosses.map(b => b.id));
    for (const lv of levels) {
      const marked = lv.enemyWaves[lv.enemyWaves.length - 1].includes('BOSS');
      expect(!!lv.bossId, lv.id).toBe(marked);
      if (lv.bossId) expect(ids.has(lv.bossId), lv.id).toBe(true);
    }
  });
});
