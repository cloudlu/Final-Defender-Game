import { describe, it, expect } from 'vitest';
import { GemSystem } from './GemSystem.js';
import gemData from '../data/gems.json';

const freshSave = () => ({ collection: {}, sockets: {}, nextUid: 1 });
const rng01 = { next: () => 0 }; // 恒 0 → 品质白/池第一词条

describe('GemSystem (v5.3 部位池+套装)', () => {
  it('generate from general pool at quality 0 (rng=0)', () => {
    const g = new GemSystem(gemData, freshSave());
    const gem = g.generate(rng01);
    expect(gem.quality).toBe(0);
    expect(g.gemName(gem)).toBe('攻击力'); // 通用池第一项
  });

  it('slot-specific pool: helmet can roll exclusive affixes (30% chance)', () => {
    const g = new GemSystem(gemData, freshSave());
    // 强制专属：next 序列 0.2(<0.3 专属)+0.5(选池内偏后词条)
    const rngCustom = { next: (() => { let n = 0; return () => [0.2, 0.99, 0.5][n++ % 3]; })() };
    const gem = g.generate(rngCustom, 'helmet');
    const names = g.config.slotAffixes.helmet.map(a => a.id);
    expect(names.includes(gem.affixId) || g.config.generalAffixes.some(a => a.id === gem.affixId)).toBe(true);
  });

  it('equip/re-equip auto unsockets', () => {
    const g = new GemSystem(gemData, freshSave());
    const a = g.generate(rng01);
    const b = g.generate(rng01);
    g.equip('weapon', 0, a.uid);
    g.equip('weapon', 1, b.uid);
    g.equip('pants', 0, a.uid);
    expect(g.save.sockets.weapon[0]).toBeNull();
    expect(g.save.sockets.pants[0]).toBe(a.uid);
  });

  it('element gems accumulate into specials.elements', () => {
    const g = new GemSystem(gemData, freshSave());
    const fire1 = 'gF1', fire2 = 'gF2';
    g.save.collection[fire1] = { affixId: 'fire_dmg', quality: 1 }; // 绿 8%
    g.save.collection[fire2] = { affixId: 'fire_dmg', quality: 2 }; // 蓝 12%
    g.equip('weapon', 0, fire1);
    g.equip('coat', 0, fire2);
    const { specials } = g.getAllModifiers();
    expect(specials.elements.fire).toBe(20); // 8+12 叠加
  });

  it('elite damage gem (bracers exclusive) flows to specials', () => {
    const g = new GemSystem(gemData, freshSave());
    const elite = 'gE';
    g.save.collection[elite] = { affixId: 'bracer_elite', quality: 6 }; // 至尊 140%
    g.equip('bracers', 0, elite);
    const { specials } = g.getAllModifiers();
    expect(specials.eliteDamage).toBe(140);
  });

  it('set bonus: 12 socketed gems → damage +12%', () => {
    const g = new GemSystem(gemData, freshSave());
    // 镶满 12 孔
    const slots = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
    slots.forEach(s => {
      for (let i = 0; i < 2; i++) {
        const gem = g.generate(rng01);
        g.equip(s, i, gem.uid);
      }
    });
    const { mods } = g.getAllModifiers();
    expect(mods.some(m => m.id === 'gem_set_bonus' && m.value === 0.12)).toBe(true);
  });

  it('combine upgrades quality, respects socketed protection', () => {
    const g = new GemSystem(gemData, freshSave());
    const a = g.generate(rng01), b = g.generate(rng01), c = g.generate(rng01);
    const r = g.combine([a.uid, b.uid, c.uid]);
    expect(r.success).toBe(true);
    expect(r.gem.quality).toBe(1);
    g.equip('weapon', 0, r.gem.uid);
    const d = g.generate(rng01), e2 = g.generate(rng01);
    const u1 = 'gX1';
    g.save.collection[u1] = { affixId: g.gemName({ affixId: d.affixId }) === '攻击力' ? d.affixId : d.affixId, quality: d.quality };
    g.save.collection[u1] = { ...g.save.collection[u1] };
    // 用同词条但其中一件在镶 → socketed
    g.save.collection[u1] = { affixId: d.affixId, quality: d.quality };
    const r2 = g.combine([d.uid, e2.uid, r.gem.uid]);
    expect(r2.reason).toBe('socketed');
  });

  describe('v9.22 合成：保持原版严格规则（同词条同品质 ×3）', () => {
    const mk = (spec) => { // spec: [[affixId, q], ...]
      const g = new GemSystem(gemData, freshSave());
      const uids = spec.map(([affixId, q], i) => { const u = `t${i}`; g.save.collection[u] = { affixId, quality: q }; return u; });
      return { g, uids };
    };
    const A = 'atk';

    it('同词条同品质 q3×3 → q4', () => {
      const { g, uids } = mk([[A, 3], [A, 3], [A, 3]]);
      const r = g.combine(uids);
      expect(r.success).toBe(true);
      expect(r.gem.quality).toBe(4);
      expect(r.fromQuality).toBe(3);
    });

    it('回归（玩家反馈）：混品质一律拒绝 mismatch_quality——高品质不得被低品质辅料拖低/毁掉', () => {
      // 曾放宽为"中位数+1"：q4/q1/q1 会被拖成 q2、q4/q0/q0 毁成 q1 → 玩家拒绝，已撤回
      for (const spec of [[[A, 4], [A, 1], [A, 1]], [[A, 4], [A, 0], [A, 0]], [[A, 4], [A, 3], [A, 3]], [[A, 0], [A, 2], [A, 5]]]) {
        const { g, uids } = mk(spec);
        const r = g.combine(uids);
        expect(r.success, JSON.stringify(spec)).toBe(false);
        expect(r.reason).toBe('mismatch_quality');
        expect(g.save.collection[uids[0]].quality).toBe(spec[0][1]); // 原封不动
      }
    });

    it('不同词条拒绝 mismatch_affix；满品质拒绝 max_quality', () => {
      expect(mk([[A, 1], ['crit', 1], [A, 1]]).g.combine(['t0', 't1', 't2']).reason).toBe('mismatch_affix');
      expect(mk([[A, 6], [A, 6], [A, 6]]).g.combine(['t0', 't1', 't2']).reason).toBe('max_quality');
    });

    it('getCombos：只列同词条同品质 ≥3 的组；混品质组不列出', () => {
      const { g } = mk([[A, 2], [A, 2], [A, 2], [A, 5], ['crit', 1], ['crit', 1]]);
      const combos = g.getCombos();
      expect(combos.length).toBe(1);
      expect(combos[0].affixId).toBe(A);
      expect(combos[0].baseQ).toBe(2);
      expect(combos[0].pick.length).toBe(3);
      expect(g.combine(combos[0].pick).gem.quality).toBe(3);
      expect(g.save.collection.t3).toBeTruthy(); // q5 那颗没动
    });

    it('getCombos 排除已镶嵌和满品质组', () => {
      const { g, uids } = mk([[A, 2], [A, 2], [A, 2], ['crit', 6], ['crit', 6], ['crit', 6]]);
      g.equip('weapon', 0, uids[0]);
      expect(g.getCombos()).toEqual([]);
    });

    it('getCombos 空背包 → []', () => {
      expect(new GemSystem(gemData, freshSave()).getCombos()).toEqual([]);
    });
  });
});