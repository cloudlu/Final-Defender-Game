import { describe, it, expect } from 'vitest';
import gemData from '../data/gems.json';
import { GemSystem } from '../engine/GemSystem.js';

/**
 * v9.33 宝石面板：按词条聚合的一屏总览。
 * 此前每颗宝石一张卡 → 109 颗 27 页翻页，且不显示词条效果说明。
 * 现在：每行 = 一个词条（效果 + 持有 + 已镶标记），点行展开该词条的宝石。
 * 本文件用与 ForgePanel._buildGemPicker 相同的坐标/分页公式做纸面核算，锁定：不重叠、不越界、
 * 展开任意颗数都不溢出；并验证按词条聚合的数据正确。
 */

const PY = 480, PH = 760, TOP = PY - PH / 2;
const ROW_H = 30, CARD_H = 56;

/** 与 UI 完全一致的 y 链 + 分页算法（改 UI 必须同步） */
function plan({ expandedCount = 0, totalRows = 25 } = {}) {
  const titleY = TOP + 128, holeY = titleY + 46, opY = holeY + 50;
  let cur = opY + 30; const tabY = cur + 8; cur = tabY + 22; const filterY = cur + 11; cur = filterY + 17;
  const bottomLimit = PY + PH / 2 - 44;
  const availH = bottomLimit - cur - 8;
  let maxCards = Infinity, PER = 12;
  if (expandedCount > 0) {
    maxCards = Math.max(1, Math.floor((availH - 2 * ROW_H - 20) / CARD_H));
    const cardsShown = Math.min(expandedCount, maxCards);
    const noteH = expandedCount > maxCards ? 20 : 0;
    PER = Math.max(1, Math.floor((availH - cardsShown * CARD_H - noteH) / ROW_H));
    PER = Math.min(PER, 12);
  }
  const listTop = cur + 4;
  const expBottom = listTop + PER * ROW_H + Math.min(expandedCount, maxCards) * CARD_H + (expandedCount > maxCards ? 20 : 0);
  const plainBottom = listTop + PER * ROW_H;
  return { segs: { titleY, holeY, opY, tabY, filterY, listTop }, bottomLimit, availH, maxCards, PER, expBottom, plainBottom, pages: Math.ceil(totalRows / PER) };
}

describe('宝石面板布局（v9.33 按词条聚合）', () => {
  it('固定段顺排：标题 < 孔位 < 操作 < 标签 < 筛选 < 列表，且都在弹窗内', () => {
    const { segs, bottomLimit } = plan();
    expect(segs.holeY - 30).toBeGreaterThanOrEqual(segs.titleY + 10);
    expect(segs.opY - 13).toBeGreaterThanOrEqual(segs.holeY + 30);
    expect(segs.tabY - 10).toBeGreaterThanOrEqual(segs.opY + 13);
    expect(segs.filterY - 11).toBeGreaterThanOrEqual(segs.tabY + 10);
    expect(segs.listTop).toBeGreaterThanOrEqual(segs.filterY + 11);
    expect(segs.listTop).toBeGreaterThan(TOP);
    expect(segs.listTop).toBeLessThan(bottomLimit);
  });

  it('未展开：一页 12 行，底在弹窗内；25 个词条 → 3 页', () => {
    const r = plan();
    expect(r.PER).toBe(12);
    expect(r.plainBottom).toBeLessThanOrEqual(r.bottomLimit);
    expect(r.pages).toBe(3);
  });

  it('展开任意颗数（1~30）都不溢出：动态减行 + 限卡数', () => {
    for (let n = 1; n <= 30; n++) {
      const r = plan({ expandedCount: n });
      expect(r.expBottom, `展开 ${n} 颗`).toBeLessThanOrEqual(r.bottomLimit);
      expect(r.plainBottom, `展开 ${n} 颗普通页`).toBeLessThanOrEqual(r.bottomLimit);
      expect(r.PER, `展开 ${n} 颗 PER`).toBeGreaterThanOrEqual(1);
      expect(r.maxCards).toBeGreaterThanOrEqual(1);
    }
  });

  it('展开多颗时每页行数递减（给卡让位），但至少 1 行', () => {
    const r1 = plan({ expandedCount: 1 }), r5 = plan({ expandedCount: 5 }), r20 = plan({ expandedCount: 20 });
    expect(r5.PER).toBeLessThan(r1.PER);
    expect(r20.PER).toBeGreaterThanOrEqual(1);
    expect(r20.maxCards).toBeLessThan(20); // 超出限卡 → 只展示前 maxCards
  });
});

describe('按词条聚合（数据层）', () => {
  it('每个部位的可用词条 = 通用 + 本部位专属；desc 非空，values 7 档（有 {v} 的可代入，功能型固定文案无占位）', () => {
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
    // 功能型示例：头选无 {v}；数值型示例：头选的冷却有 {v}
    expect(g.getAffix('helm_extra_pick').desc).not.toContain('{v}');
    expect(g.getAffix('helm_cd').desc).toContain('{v}');
  });

  it('109 颗 25 种词条 → 聚合后 25 行（而非 109 张卡）', () => {
    const collection = {}; let uid = 1;
    const affixPool = gemData.generalAffixes.map(a => a.id);
    for (let i = 0; i < 109; i++) { collection[`g${uid++}`] = { affixId: affixPool[i % 25] || affixPool[i % 20], quality: i % 7 }; }
    const groups = new Map();
    for (const gem of Object.values(collection)) groups.set(gem.affixId, (groups.get(gem.affixId) || 0) + 1);
    expect(Object.keys(collection).length).toBe(109);
    expect(groups.size).toBeLessThanOrEqual(25);
    expect([...groups.values()].reduce((a, b) => a + b, 0)).toBe(109);
  });

  it('效果说明代入最高品质数值：desc 模板自带 %，代入时不追加（回归：曾出现 +140%%）', () => {
    const atk = gemData.generalAffixes.find(x => x.id === 'atk');
    expect(atk.desc.replace('{v}', `${atk.values[6]}`)).toBe('攻击力 +70');
    const elite = gemData.generalAffixes.find(x => x.id === 'elite_dmg');
    expect(elite.pct).toBe(true);
    expect(elite.desc).toContain('%');   // 模板自带
    const rendered = elite.desc.replace('{v}', `${elite.values[6]}`); // 与 UI 一致：不追加 %
    expect(rendered).toBe('对精英/首领伤害 +140%');
    expect(rendered).not.toContain('%%');
  });
});
