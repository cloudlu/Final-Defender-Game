import { describe, it, expect, vi } from 'vitest';
import { GemPanel } from './GemPanel.js';
import { GemSystem } from '../engine/GemSystem.js';
import { EquipmentForgeSystem } from '../engine/EquipmentForgeSystem.js';
import gemData from '../data/gems.json';

/**
 * v9.40 GemPanel 运行时直达测试：用最小 mock scene 真正执行 refresh() 的每条分支
 * （node --check 抓不住 TDZ / 悬空引用——v9.4b 宝石选择器 `row is not defined` 就是这么炸的）。
 * 覆盖：6 部位总览 → 选部位/选孔 → 列表/展开/镶入/拆下 → 合成页 → 空背包 → 洗练（红/至尊）。
 */

function makeScene() {
  const created = [];
  const mkObj = (kind) => {
    const o = { kind, handlers: {}, x: 0, y: 0 };
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setInteractive', 'setPosition', 'setTint', 'setDisplaySize', 'setRadius']) o[m] = vi.fn(() => o);
    o.on = vi.fn((evt, fn) => { (o.handlers[evt] ||= []).push(fn); return o; });
    o.add = vi.fn(() => o);
    o.removeAll = vi.fn();
    o.destroy = vi.fn();
    o.click = () => { for (const fn of o.handlers.pointerdown || []) fn(); };
    o.text = ''; o.fill = '';
    created.push(o);
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    add: {
      text: (x, y, t, style) => { const o = mkObj('text'); o.text = t; o.style = style; o.x = x; o.y = y; return o; },
      rectangle: (x, y, w, h) => { const o = mkObj('rect'); o.x = x; o.y = y; o.w = w; o.h = h; return o; },
      container: () => mkObj('container'),
      circle: (x, y) => { const o = mkObj('circle'); o.x = x; o.y = y; return o; },
      graphics: () => { const o = mkObj('graphics'); for (const m of ['fillStyle', 'fillRoundedRect', 'lineStyle', 'strokeRoundedRect', 'lineBetween', 'fillCircle', 'strokeCircle']) o[m] = vi.fn(() => o); return o; },
    },
    tweens: { add: vi.fn() },
    time: { delayedCall: vi.fn() },
  };
  return { scene, created };
}

/** 按尺寸找可点击 rect（zone 的 w/h 唯一：部位格 160×64、孔位框 124×56、镶入按钮 84×28、行 500×22） */
const rectBySize = (created, w, h, nth = 0) => created.filter(o => o.kind === 'rect' && o.w === w && o.h === h && o.handlers.pointerdown)[nth];
const rectAt = (created, w, h, x) => created.find(o => o.kind === 'rect' && o.w === w && o.h === h && o.handlers.pointerdown && o.x === x);

/** 建一套有内容的宝石系统：各部位镶 1~2 颗，背包若干（含可合成组、红/至尊） */
function makeGems() {
  const collection = {}; const sockets = {}; let n = 1;
  const put = (affixId, quality) => { const u = `g${n++}`; collection[u] = { affixId, quality }; return u; };
  sockets.weapon = [put('atk', 6), put('alldmg', 5)];
  sockets.helmet = [put('crit', 4), null];
  sockets.pants = [put('pants_instantkill', 6), null];
  for (let i = 0; i < 3; i++) put('critdmg', 2);          // 可合成组
  put('atk', 3); put('wallhp', 6); put('debuff_dmg', 5); put('helm_cd', 6); put('coat_icerank', 6);
  return new GemSystem(gemData, { collection, sockets, nextUid: n });
}

function mkPanel(gems = makeGems(), opts = {}) {
  const { scene, created } = makeScene();
  const forge = new EquipmentForgeSystem([], { inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 100, gunResearch: { level: 0 } });
  const panel = new GemPanel(scene, gems, { diamond: 10 }, { onClose: vi.fn(), onPersist: vi.fn(), forgeSystem: forge, ...opts });
  return { panel, scene, created, forge };
}
const texts = (created) => created.filter(o => o.kind === 'text').map(o => o.text);
const findText = (created, pred) => created.find(o => o.kind === 'text' && pred(o.text));

describe('GemPanel 运行时（v9.40）', () => {
  it('构建即渲染：标题 / 6 部位总览 / 孔位详情 / 标签，无异常', () => {
    const { created } = mkPanel();
    const t = texts(created);
    expect(t).toContain('💎 宝石');
    for (const s of ['武器', '头盔', '衣服', '护臂', '腰饰', '鞋子']) expect(t.some(x => x === s)).toBe(true);
    expect(t.some(x => x.startsWith('💎 镶嵌'))).toBe(true);
    expect(t.some(x => x.startsWith('⚗️ 合成'))).toBe(true);
  });

  it('点部位格 → 切换 activeSlot；点孔位框 → 切换 slotIdx', () => {
    const { panel, created } = mkPanel();
    expect(panel.activeSlot).toBe('weapon');
    rectBySize(created, 160, 64, 1).click();           // SLOT_ORDER[1] = helmet
    expect(panel.activeSlot).toBe('helmet');
    rectAt(created, 124, 56, 220).click();             // 右孔位框（cx-50=220）
    expect(panel.slotIdx).toBe(1);
  });

  it('列表：按词条聚合，含背包词条与图鉴（未持有）；点行展开出宝石卡；点卡镶入', () => {
    const { panel, created } = mkPanel();
    const t = texts(created);
    expect(t.some(x => x === '未持有')).toBe(true);
    expect(findText(created, x => x.startsWith('◀ '))).toBeTruthy();
    const row = findText(created, x => x === '攻击力' || x === '◀ 攻击力');
    expect(row).toBeTruthy();
    created.find(o => o.kind === 'rect' && o.w === 500 && o.handlers.pointerdown && o.y === row.y).click();
    expect(panel.expandedAffix).toBe('atk');
    expect(texts(created).some(x => x.startsWith('💎 镶入孔1'))).toBe(true);
    const before = panel.gems.save.sockets.weapon[panel.slotIdx];
    rectBySize(created, 84, 28).click();
    const after = panel.gems.save.sockets.weapon[panel.slotIdx];
    expect(after).not.toBe(before);
    expect(panel.gems.save.collection[after].affixId).toBe('atk');
  });

  it('拆下：当前孔有宝石 → 点拆下 → 孔清空', () => {
    const { panel, created } = mkPanel();
    expect(panel.gems.save.sockets.weapon[0]).toBeTruthy();
    const btn = findText(created, x => x === '🔓 拆下');
    expect(btn).toBeTruthy();
    rectBySize(created, 76, 24).click();               // 拆下按钮 76×24
    expect(panel.gems.save.sockets.weapon[0]).toBeNull();
  });

  it('合成页：切标签 → 渲染可合成组；点一键合成 → 3 颗合 1', () => {
    const { panel, created } = mkPanel();
    expect(panel.gems.getCombos().length).toBeGreaterThan(0);
    findText(created, x => x.startsWith('⚗️ 合成')).click();
    expect(panel.tab).toBe('combine');
    const all = findText(created, x => x === '⚗️ 一键合成全部');
    expect(all).toBeTruthy();
    const n0 = Object.keys(panel.gems.save.collection).length;
    rectBySize(created, 160, 26).click();              // 合成页内的宽按钮 160×26
    expect(panel.gems.getCombos().length).toBe(0);
    expect(Object.keys(panel.gems.save.collection).length).toBeLessThan(n0);
  });

  it('v9.41 一键合成常驻：镶嵌 tab 下即可见且可用（无需先切到合成页）', () => {
    const { panel, created } = mkPanel();
    expect(panel.tab).toBe('list');
    const btn = findText(created, x => x.startsWith('⚗️ 一键合成 ('));
    expect(btn).toBeTruthy();                            // 列表页就有，带组合数
    expect(panel.gems.getCombos().length).toBeGreaterThan(0);
    rectBySize(created, 124, 24).click();               // 常驻按钮 124×24
    expect(panel.gems.getCombos().length).toBe(0);
    expect(panel.tab).toBe('list');                      // 不切换 tab
  });

  it('v9.41 无组合时常驻按钮灰显仍可点：toast 说明、不崩', () => {
    const g = new GemSystem(gemData, { collection: {}, sockets: {}, nextUid: 1 });
    const { panel, created } = mkPanel(g);
    expect(texts(created).some(x => x === '⚗️ 一键合成')).toBe(true); // 无数字后缀
    rectBySize(created, 124, 24).click();
    expect(texts(created).some(x => x.includes('没有可合成的宝石组'))).toBe(true);
  });

  it('initialTab=combine：打开即合成页', () => {
    const { panel, created } = mkPanel(makeGems(), { initialTab: 'combine' });
    expect(panel.tab).toBe('combine');
    expect(findText(created, x => x === '⚗️ 一键合成全部')).toBeTruthy();
  });

  it('空背包：显示引导 + 去合成按钮；合成页空态不崩', () => {
    const g = new GemSystem(gemData, { collection: {}, sockets: {}, nextUid: 1 });
    const { panel, created } = mkPanel(g);
    expect(texts(created).some(x => x.includes('背包暂无宝石'))).toBe(true);
    const go = findText(created, x => x === '⚗️ 去合成');
    expect(go).toBeTruthy();
    rectBySize(created, 140, 28).click();              // 去合成按钮 140×28
    expect(panel.tab).toBe('combine');
    expect(texts(created).some(x => x.includes('暂无可合成组'))).toBe(true);
  });

  it('洗练：红/至尊可洗（扣锻造石、词条变、品质不变）；低于红显示不可洗', () => {
    const { panel, created, forge } = mkPanel();
    const btn = findText(created, x => x.startsWith('🎲 洗练词条'));
    expect(btn).toBeTruthy();
    const stones0 = forge.save.forgeStones;
    rectBySize(created, 150, 24).click();              // 洗练按钮 150×24
    const gem = panel.gems.save.collection[panel.gems.save.sockets.weapon[0]];
    expect(gem.affixId).not.toBe('atk');
    expect(gem.quality).toBe(6);
    expect(forge.save.forgeStones).toBe(stones0 - GemPanel.REROLL_STONES);
    panel.activeSlot = 'helmet'; panel.slotIdx = 0; panel.refresh();   // helmet 孔 0 = crit 蓝 q4
    expect(findText(created, x => x === '🎲 洗练（仅红/至尊）')).toBeTruthy();
  });

  it('洗练：锻造石不足 → 拒绝且不扣费', () => {
    const { panel, created, forge } = mkPanel();
    forge.save.forgeStones = 0;
    panel.refresh();
    const btn = findText(created, x => x.startsWith('🎲 洗练词条'));
    expect(btn).toBeTruthy();
    rectBySize(created, 150, 24).click();
    expect(panel.gems.save.collection[panel.gems.save.sockets.weapon[0]].affixId).toBe('atk');
    expect(forge.save.forgeStones).toBe(0);
  });

  it('点背景 → destroy + onClose', () => {
    const { panel, created } = mkPanel();
    created.find(o => o.kind === 'rect' && o.handlers.pointerdown && o.y === 480).click();
    expect(panel.container).toBeNull();
  });
});
