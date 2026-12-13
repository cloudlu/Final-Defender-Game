import { describe, it, expect } from 'vitest';
import gemData from '../data/gems.json';
import { GemSystem } from '../engine/GemSystem.js';

/**
 * v9.40 独立 GemPanel（主菜单 💎宝石 一次点击直达；此前 3 层：装备·宝石 → 6 部位卡 → 部位弹窗）。
 * 本文件用与 GemPanel.refresh/_buildList 相同的坐标/分页公式做纸面核算，锁定：
 * 不重叠、不越界、展开任意颗数都不溢出；并验证按词条聚合与洗练（原版：仅红/至尊）的引擎语义。
 */

const GAME_HEIGHT = 960;
const GY0 = 92, GH = 64, GAP = 10;
const ROW_H = 26, CARD_H = 48;

/** 与 GemPanel 完全一致的 y 链 + 分页算法（改 UI 必须同步） */
function plan({ expandedCount = 0, totalRows = 25 } = {}) {
  const gridBottom = GY0 + 2 * (GH + GAP);
  const dy = gridBottom + 14;
  const tabY = dy + 86;
  const listTop = tabY + 24;
  const bottomLimit = GAME_HEIGHT - 30;
  const filterY = listTop + 4;
  let cursorY = filterY + 10 + 6;
  const availH = bottomLimit - cursorY - 8;
  let maxCards = Infinity, PER = 14;
  if (expandedCount > 0) {
    maxCards = Math.max(1, Math.floor((availH - 2 * ROW_H - 18) / CARD_H));
    const cardsShown = Math.min(expandedCount, maxCards);
    const noteH = expandedCount > maxCards ? 18 : 0;
    PER = Math.max(1, Math.floor((availH - cardsShown * CARD_H - noteH) / ROW_H));
    PER = Math.min(PER, 14);
  }
  const y0 = cursorY + 2;
  const expBottom = y0 + PER * ROW_H + Math.min(expandedCount, maxCards) * CARD_H + (expandedCount > maxCards ? 18 : 0);
  const plainBottom = y0 + PER * ROW_H;
  return { segs: { gridBottom, dy, tabY, listTop, filterY }, bottomLimit, availH, maxCards, PER, expBottom, plainBottom, pages: Math.ceil(totalRows / PER) };
}

describe('GemPanel 布局（v9.40 独立面板）', () => {
  it('固定段顺排：6 部位网格 < 孔位详情 < 标签 < 筛选 < 列表，且都在屏内', () => {
    const { segs, bottomLimit } = plan();
    expect(segs.dy).toBeGreaterThan(segs.gridBottom);          // 详情标题在网格之下
    expect(segs.tabY - 10).toBeGreaterThan(segs.dy + 36 + 28);   // 标签不压孔位框（框中心 dy+36，半高 28）
    expect(segs.listTop).toBeGreaterThan(segs.tabY + 10);
    expect(segs.filterY).toBeGreaterThanOrEqual(segs.listTop);
    expect(segs.filterY + 10).toBeLessThan(bottomLimit);
  });

  it('未展开：一页 14 行，底在屏内；25 个词条 → 2 页（v9.33 嵌在弹窗里是 3 页）', () => {
    const r = plan();
    expect(r.PER).toBe(14);
    expect(r.plainBottom).toBeLessThanOrEqual(r.bottomLimit);
    expect(r.pages).toBe(2);
  });

  it('展开任意颗数（1~40）都不溢出：动态减行 + 限卡数', () => {
    for (let n = 1; n <= 40; n++) {
      const r = plan({ expandedCount: n });
      expect(r.expBottom, `展开 ${n} 颗`).toBeLessThanOrEqual(r.bottomLimit);
      expect(r.plainBottom, `展开 ${n} 颗普通页`).toBeLessThanOrEqual(r.bottomLimit);
      expect(r.PER, `展开 ${n} 颗 PER`).toBeGreaterThanOrEqual(1);
      expect(r.maxCards, `展开 ${n} 颗 maxCards`).toBeGreaterThanOrEqual(1);
    }
  });

  it('展开多颗时每页行数递减（给卡让位），但至少 1 行', () => {
    const r1 = plan({ expandedCount: 1 }), r5 = plan({ expandedCount: 5 }), r20 = plan({ expandedCount: 20 });
    expect(r5.PER).toBeLessThan(r1.PER);
    expect(r20.PER).toBeGreaterThanOrEqual(1);
    expect(r20.maxCards).toBeLessThan(20);
  });
});

describe('按词条聚合（数据层）', () => {
  it('每个部位的可用词条 = 通用 + 本部位专属；desc 非空，values 7 档', () => {
    const g = new GemSystem(gemData, { collection: {}, sockets: {}, nextUid: 1 });
    for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) {
      const ids = [...g.config.generalAffixes.map(a => a.id), ...(g.config.slotAffixes[slot] || []).map(a => a.id)];
      expect(ids.length, slot).toBe(20 + (g.config.slotAffixes[slot]?.length || 0));
      for (const id of ids) {
        const a = g.getAffix(id);
        expect(a?.desc, id).toBeTruthy();
        expect(a?.values?.length, id).toBe(7);
      }
    }
  });

  it('效果说明代入最高品质数值：desc 模板自带 %，代入时不追加（回归：曾出现 +140%%）', () => {
    const elite = gemData.generalAffixes.find(x => x.id === 'elite_dmg');
    expect(elite.desc).toContain('%');
    expect(elite.desc.replace('{v}', `${elite.values[6]}`)).toBe('对精英/首领伤害 +140%');
  });
});

describe('宝石洗练（v9.40 原版：只洗红/至尊）', () => {
  const mk = () => new GemSystem(gemData, { collection: {}, sockets: {}, nextUid: 1 });
  /** 确定性 rng：永远返回 0 → 总是选池里第一个 */
  const first = { next: () => 0 };

  it('红/至尊可洗：词条必变、品质不变、新词条 minQuality ≤ 品质', () => {
    const g = mk();
    for (const q of [5, 6]) {
      for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) {
        const gem = { affixId: 'atk', quality: q };
        const r = g.rerollAffix(slot, gem, first);
        expect(r.success, `${slot} q${q}`).toBe(true);
        expect(gem.affixId).not.toBe('atk');
        expect(gem.quality).toBe(q);
        const a = g.getAffix(gem.affixId);
        expect((a.minQuality ?? 0) <= q).toBe(true);
        // 新词条确实属于该部位可用池
        const pool = [...gemData.generalAffixes, ...(gemData.slotAffixes[slot] || [])].map(a => a.id);
        expect(pool).toContain(gem.affixId);
      }
    }
  });

  it('洗练能出部位专属词条（等权池，不受生成时 30% 门槛限制）', () => {
    const g = mk();
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const gem = { affixId: 'atk', quality: 6 };
      // 伪随机：遍历 [0,1) 区间
      let k = 0; const rng = { next: () => ((i * 37 + k++ * 13) % 200) / 200 };
      g.rerollAffix('pants', gem, rng);
      seen.add(gem.affixId);
    }
    const slotOnly = (gemData.slotAffixes.pants || []).map(a => a.id);
    expect(seen.size).toBeGreaterThan(5);
    expect([...seen].some(id => slotOnly.includes(id))).toBe(true); // 至少一次洗出裤子专属
  });

  it('低于红品质拒绝（reason=quality），词条不变', () => {
    const g = mk();
    for (const q of [0, 1, 2, 3, 4]) {
      const gem = { affixId: 'atk', quality: q };
      expect(g.rerollAffix('weapon', gem, first)).toEqual({ success: false, reason: 'quality' });
      expect(gem.affixId).toBe('atk');
    }
    expect(GemSystem.REROLL_MIN_QUALITY).toBe(5);
  });

  it('至尊专属词条在红品质不会被洗出（minQuality 门槛）', () => {
    const g = mk();
    const supremeOnly = gemData.generalAffixes.concat(...Object.values(gemData.slotAffixes)).filter(a => a.minQuality === 6).map(a => a.id);
    for (let i = 0; i < 300; i++) {
      const gem = { affixId: 'atk', quality: 5 };
      g.rerollAffix('helmet', gem, { next: () => (i % 300) / 300 });
      expect(supremeOnly).not.toContain(gem.affixId);
    }
  });
});
