import { describe, it, expect } from 'vitest';
import { rollWaveDrop, WAVE_DROP_DEFAULTS } from './WaveDrop.js';
import { SeededRNG } from './SeededRNG.js';
import balance from '../data/balance.json';

describe('rollWaveDrop', () => {
  it('无配置 → 使用默认值，与 balance.json.waveDrops 保持一致（防配置漂移）', () => {
    expect(balance.waveDrops).toEqual(WAVE_DROP_DEFAULTS);
  });

  it('锻造石保底：每波必掉，最小值 ≥ stoneBase 下限', () => {
    for (let s = 0; s < 500; s++) {
      const r = rollWaveDrop(undefined, new SeededRNG(s));
      expect(r.stones).toBeGreaterThanOrEqual(WAVE_DROP_DEFAULTS.stoneBase[0]);
    }
  });

  it('额外掉落标记与数量一致：bonus=true 时 stones > 保底上限', () => {
    let bonusCount = 0;
    for (let s = 0; s < 1000; s++) {
      const r = rollWaveDrop(undefined, new SeededRNG(s));
      if (r.bonus) {
        bonusCount++;
        expect(r.stones).toBeGreaterThan(WAVE_DROP_DEFAULTS.stoneBase[1]);
        expect(r.stones).toBeLessThanOrEqual(WAVE_DROP_DEFAULTS.stoneBase[1] + WAVE_DROP_DEFAULTS.stoneBonus[1]);
      } else {
        expect(r.stones).toBeLessThanOrEqual(WAVE_DROP_DEFAULTS.stoneBase[1]);
      }
      expect(r.notes === 0 || (r.notes >= 1 && r.notes <= 2)).toBe(true);
    }
    // 1000 样本下加成概率应接近 35%（±8%）
    expect(bonusCount / 1000).toBeGreaterThan(0.27);
    expect(bonusCount / 1000).toBeLessThan(0.43);
  });

  it('期望产出：新规则每波 ≈ 2.4 石，远高于旧规则 18%×2 = 0.36', () => {
    let sum = 0; const N = 20000;
    for (let s = 0; s < N; s++) sum += rollWaveDrop(undefined, new SeededRNG(s)).stones;
    const avg = sum / N;
    expect(avg).toBeGreaterThan(2.0);
    expect(avg).toBeLessThan(2.8);
    // 旧规则一关 5 波"颗粒无收"概率 = 0.82^5 ≈ 37%；新规则为 0
    expect(avg).toBeGreaterThan(0.36 * 5);
  });

  it('同 seed 可复现', () => {
    const a = rollWaveDrop(undefined, new SeededRNG(7));
    const b = rollWaveDrop(undefined, new SeededRNG(7));
    expect(a).toEqual(b);
  });

  it('自定义配置生效（部分覆盖）', () => {
    const r = rollWaveDrop({ stoneBonusChance: 0 }, new SeededRNG(1));
    expect(r.bonus).toBe(false);
    const r2 = rollWaveDrop({ stoneBonusChance: 1, stoneBonus: [10, 10] }, new SeededRNG(1));
    expect(r2.bonus).toBe(true);
    expect(r2.stones).toBeGreaterThanOrEqual(11);
  });

  it('v9.22 宝石掉落：gemChance 概率布尔；缺省 0.08；设 0 关闭', () => {
    expect(WAVE_DROP_DEFAULTS.gemChance).toBe(0.08);
    expect(balance.waveDrops.gemChance).toBe(0.08);
    let hits = 0; const N = 5000;
    for (let s = 0; s < N; s++) if (rollWaveDrop(undefined, new SeededRNG(s)).gem) hits++;
    expect(hits / N).toBeGreaterThan(0.06);
    expect(hits / N).toBeLessThan(0.10);
    for (let s = 0; s < 200; s++) expect(rollWaveDrop({ gemChance: 0 }, new SeededRNG(s)).gem).toBe(false);
    for (let s = 0; s < 50; s++) expect(rollWaveDrop({ gemChance: 1 }, new SeededRNG(s)).gem).toBe(true);
  });

  it('VIP 倍率：锻造石向下取整、至少保底 1；图纸不受影响', () => {
    for (let seed = 0; seed < 50; seed++) {
      const base = rollWaveDrop({ stoneBonusChance: 0, noteChance: 0 }, new SeededRNG(seed));
      const boosted = rollWaveDrop({ stoneBonusChance: 0, noteChance: 0 }, new SeededRNG(seed), 1.5);
      expect(boosted.stones).toBe(Math.max(1, Math.floor(base.stones * 1.5)));
      expect(boosted.stones).toBeGreaterThanOrEqual(1);
    }
    const base2 = rollWaveDrop(undefined, new SeededRNG(0));
    const boosted = rollWaveDrop(undefined, new SeededRNG(0), 1.5);
    expect(boosted.stones).toBe(Math.max(1, Math.floor(base2.stones * 1.5)));
    expect(boosted.notes).toBe(base2.notes);
    expect(boosted.bonus).toBe(base2.bonus);
    // 倍率 1 或缺省：与无倍率完全一致（同 seed）
    expect(rollWaveDrop(undefined, new SeededRNG(9), 1)).toEqual(rollWaveDrop(undefined, new SeededRNG(9)));
    expect(rollWaveDrop(undefined, new SeededRNG(9), undefined)).toEqual(rollWaveDrop(undefined, new SeededRNG(9)));
  });

  it('VIP 期望产出：VIP15（×1.5）每波 ≈ 3.8 石', () => {
    let sum = 0; const N = 20000;
    for (let s = 0; s < N; s++) sum += rollWaveDrop(undefined, new SeededRNG(s), 1.5).stones;
    const avg = sum / N;
    expect(avg).toBeGreaterThan(3.2);
    expect(avg).toBeLessThan(4.4);
  });
});
