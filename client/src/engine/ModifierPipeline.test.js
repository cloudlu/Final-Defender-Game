import { describe, it, expect } from 'vitest';
import { ModifierPipeline } from './ModifierPipeline.js';

/**
 * v9.35 属性上限体系（设计文档 §3.1）：
 *  - 倍率类：分段软上限。keep（=旧硬 cap）以内**与旧版完全一致**，超过 keep 才递减，渐近 cap 永不归零
 *  - attackSpeed：soft 施加于攻速倍率再换回间隔
 *  - 绝对类（range/slowPct/critRate）：cap 为绝对上限（critRate 产品层走复合算法，此处仅兜底）
 */
const CAPS = { damage: 4.5, attackSpeed: 3, range: 5, critRate: 0.95, critDamage: 4.5, slowPct: 0.80, goldBonus: 3 };
const KEEPS = { damage: 3, attackSpeed: 2, critDamage: 3, goldBonus: 2 };

const m = (stat, type, value) => ({ stat, type, value });
const mk = () => new ModifierPipeline(CAPS, KEEPS);

describe('ModifierPipeline', () => {
  it('returns base with no modifiers', () => {
    expect(mk().resolve(10, 'damage', [])).toBe(10);
  });

  it('adds stack additively（keep 3x 以内原样）', () => {
    expect(mk().resolve(10, 'damage', [m('damage', 'add', 5), m('damage', 'add', 3)])).toBe(18);
    expect(mk().resolve(10, 'damage', [m('damage', 'add', 20)])).toBe(30); // 恰好 3x 原样
  });

  it('mul_pct stacks additively then multiplies', () => {
    expect(mk().resolve(10, 'damage', [m('damage', 'mul_pct', 0.2), m('damage', 'mul_pct', 0.3)])).toBe(15);
  });

  it('mul stacks multiplicatively（3x 恰在 keep 边界原样）', () => {
    expect(mk().resolve(10, 'damage', [m('damage', 'mul', 1.5), m('damage', 'mul', 2.0)])).toBe(30);
  });

  it('order of operations: add, then mul_pct, then mul, regardless of registration order', () => {
    // (10 + 10) * 1.5 * 2 = 60 → 6x → soft(6, 4.5, keep 3) = 3 + 1.5×3/4.5 = 4 → 40
    const mods = [m('damage', 'mul', 2), m('damage', 'add', 10), m('damage', 'mul_pct', 0.5)];
    const a = mk().resolve(10, 'damage', mods);
    mods.reverse();
    expect(mk().resolve(10, 'damage', mods)).toBe(a);
    expect(a).toBe(40);
  });

  it('uncapped stat (no cap defined) exceeds any cap value', () => {
    const p = new ModifierPipeline({});
    expect(p.resolve(10, 'damage', [m('damage', 'mul', 2), m('damage', 'add', 10), m('damage', 'mul_pct', 0.5)])).toBe(60);
  });

  it('ignores modifiers of other stats', () => {
    expect(mk().resolve(10, 'damage', [m('goldBonus', 'add', 100)])).toBe(10);
  });

  it('negative result / zero base', () => {
    expect(mk().resolve(10, 'damage', [m('damage', 'mul_pct', -0.5)])).toBe(5);
    expect(mk().resolve(0, 'damage', [m('damage', 'add', 3)])).toBe(3);
  });
});

describe('v9.35 分段软上限', () => {
  const f = (raw, cap = 4.5, keep = 3) => ModifierPipeline.softCap(raw, cap, keep);

  it('keep 以内原样（前期/中期与旧版一致——回归：纯双曲线曾把 raw=1 压到 0.9）', () => {
    expect(f(0.5)).toBe(0.5);
    expect(f(1)).toBe(1);
    expect(f(2)).toBe(2);
    expect(f(3)).toBe(3);
    expect(f(0)).toBe(0);
  });

  it('超过 keep 双曲线压缩，单调递增，渐近 cap 永不到达', () => {
    expect(f(4)).toBeCloseTo(3 + 1.5 * 1 / 2.5, 10);
    expect(f(6)).toBeCloseTo(4, 10);
    let prev = 0;
    for (const r of [3, 3.1, 4, 6, 10, 100, 1000]) { expect(f(r)).toBeGreaterThan(prev); prev = f(r); }
    expect(f(1000)).toBeLessThan(4.5);
    expect(f(1000)).toBeGreaterThan(4.4);
  });

  it('cap 未配置 / ≤keep / ∞ 的边界', () => {
    expect(ModifierPipeline.softCap(50, 0)).toBe(50);
    expect(ModifierPipeline.softCap(50, 3, 3)).toBe(50);
    expect(ModifierPipeline.softCap(50, undefined)).toBe(50);
    expect(ModifierPipeline.softCap(Infinity, 4.5, 3)).toBe(4.5);
  });

  it('damage：巨量加成不再硬截断（旧 cap 3x 时 raw 100x 和 raw 3x 同为 30）', () => {
    const p = mk();
    expect(p.resolve(10, 'damage', [m('damage', 'mul', 3)])).toBe(30);       // 旧 cap 处原样
    const raw100 = p.resolve(10, 'damage', [m('damage', 'mul', 100)]);
    expect(raw100).toBeGreaterThan(30);   // 永不归零
    expect(raw100).toBeLessThan(45);     // 渐近 4.5x
  });

  it('attackSpeed：keep=2x 以内原样（-30% 卡 = 间隔 0.7，与旧版一致）', () => {
    const p = mk();
    expect(p.resolve(1, 'attackSpeed', [m('attackSpeed', 'mul_pct', -0.3)])).toBe(0.7);
    expect(p.resolve(1, 'attackSpeed', [m('attackSpeed', 'mul_pct', -0.5)])).toBe(0.5); // 恰 2x
    // 攻速 10x → soft(10, 3, keep 2) = 2 + 1×8/9 = 2.889x → 间隔 0.346（旧硬截断 0.5）
    const mid = p.resolve(1, 'attackSpeed', [m('attackSpeed', 'mul_pct', -0.9)]);
    expect(mid).toBeCloseTo(1 / (2 + 1 * 8 / 9), 4);
    // 加成 ≥100%（间隔 ≤0）视为攻速 ∞ → cap 3x → 0.333；负值不泄漏
    const inf = p.resolve(1, 'attackSpeed', [m('attackSpeed', 'mul_pct', -9)]);
    expect(inf).toBeCloseTo(1 / 3, 4);
    expect(inf).toBeGreaterThan(0);
  });

  it('critRate 绝对 cap 兜底（产品层走 GameState.getCritRate 复合算法）', () => {
    const p = mk();
    expect(p.resolve(0.05, 'critRate', [m('critRate', 'add', 5)])).toBe(0.95);
    expect(p.resolve(0.05, 'critRate', [m('critRate', 'add', 0.1), m('critRate', 'add', 0.2)])).toBeCloseTo(0.35, 5);
  });

  it('range/slowPct 保持绝对上限（旧语义）', () => {
    const p = mk();
    expect(p.resolve(0, 'range', [m('range', 'add', 99)])).toBe(5);
    expect(p.resolve(0.2, 'slowPct', [m('slowPct', 'add', 99)])).toBe(0.8);
  });

  it('noCap：跳过封顶返回原始值', () => {
    expect(mk().resolve(10, 'damage', [m('damage', 'mul', 100)], { noCap: true })).toBe(1000);
  });

  it('无 keeps 配置时 keep 默认 1（旧行为：raw>1 即压缩）', () => {
    const p = new ModifierPipeline({ damage: 4.5 });
    expect(p.resolve(10, 'damage', [m('damage', 'add', 5)])).toBe(14.375); // 1.5x → 1+3.5×0.5/4 = 1.4375
  });
});
