import { describe, it, expect, vi } from 'vitest';
import { ForgePanel } from './ForgePanel.js';
import { EquipmentForgeSystem } from '../engine/EquipmentForgeSystem.js';

/**
 * v9.47b ForgePanel 运行时直达测试：一键合成装备。
 *
 * 背景（用户：白色 8 阶武器没办法一键合成）：仓库有 12 件白武器，点「一键合成装备」却提示
 * 「没有可合成的装备组」。根因两个 bug 叠加：
 *   (1) 分组只看「≥3 件」没排除 rainbow → 3 件未穿戴彩装被当成可合成组，引擎拒绝 max_quality
 *   (2) 引擎一拒绝就 break → 第 1 轮即停，后面所有组不处理，done=0 → 假提示
 * 真实档里 Object.values(groups) 恰好把彩武器排在最前，于是整个一键合成失效。
 */

function makeScene() {
  const created = [];
  const mkObj = (kind) => {
    const o = { kind, handlers: {}, x: 0, y: 0 };
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setStrokeStyle', 'setInteractive', 'setPosition', 'setText', 'setColor']) o[m] = vi.fn(() => o);
    o.on = vi.fn((evt, fn) => { (o.handlers[evt] ||= []).push(fn); return o; });
    o.add = vi.fn(() => o);
    o.removeAll = vi.fn();
    o.destroy = vi.fn();
    o.click = () => { for (const fn of o.handlers.pointerdown || []) fn(); };
    o.text = '';
    created.push(o);
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960, flash: vi.fn() } },
    add: {
      text: (x, y, t, style) => { const o = mkObj('text'); o.text = t; o.style = style; o.x = x; o.y = y; return o; },
      rectangle: (x, y, w, h) => { const o = mkObj('rect'); o.x = x; o.y = y; o.w = w; o.h = h; return o; },
      container: () => mkObj('container'),
      circle: (x, y) => { const o = mkObj('circle'); o.x = x; o.y = y; return o; },
      graphics: () => { const o = mkObj('graphics'); for (const m of ['fillStyle', 'fillRoundedRect', 'lineStyle', 'strokeRoundedRect']) o[m] = vi.fn(() => o); return o; },
    },
    tweens: { add: vi.fn() },
    time: { delayedCall: vi.fn() },
  };
  return { scene, created };
}

const freshSave = () => ({ inventory: [], nextUid: 1, forgeLevels: {}, forgeStones: 0, gunResearch: { level: 0 }, equipped: {} });
const rng0 = { next: () => 0 };

/** 造 n 件指定部位/品质/品阶的装备 */
function make(forge, slot, quality, n, tier = 8) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(forge.generate({ slot, tier, quality, rngLike: rng0 }));
  return out;
}
const count = (forge, slot, quality) => forge.save.inventory.filter(i => i.slot === slot && i.quality === quality).length;
const lastToast = (created) => { const t = created.filter(o => o.kind === 'text' && /合成|没有/.test(o.text)); return t.length ? t[t.length - 1].text : ''; };

function mkPanel(forge, globalSave) {
  const { scene, created } = makeScene();
  const onPersist = vi.fn();
  const panel = new ForgePanel(scene, forge, globalSave, { onClose: vi.fn(), onPersist });
  return { panel, scene, created, onPersist };
}

describe('v9.47b 一键合成装备（ForgePanel._combineAllEquipment）', () => {
  it('用户场景：12 件白 8 阶武器 → 循环合成：12白→4绿→(3绿→1蓝) 剩 1绿 1蓝，白清零', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    make(forge, 'weapon', 'white', 12, 8);
    const { panel, created, onPersist } = mkPanel(forge, { gold: 0, diamond: 0, equipped: {} });
    panel._combineAllEquipment();
    expect(count(forge, 'weapon', 'white')).toBe(0);
    // 循环语义：4 绿 ≥ 3 再合 → 1 蓝 + 1 绿
    expect(count(forge, 'weapon', 'green')).toBe(1);
    expect(count(forge, 'weapon', 'blue')).toBe(1);
    expect(onPersist).toHaveBeenCalled();
    expect(lastToast(created)).toMatch(/一键合成完成：5 组/);
  });

  it('根因复现：仓库里有 3 件未穿戴彩武器排在最前时，白武器仍能合成（此前第 1 轮 break 全停）', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    make(forge, 'weapon', 'rainbow', 3, 10);   // 彩武器先入仓 → Object.values 里排最前
    make(forge, 'weapon', 'white', 9, 8);
    const { panel, created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: {} });
    panel._combineAllEquipment();
    expect(count(forge, 'weapon', 'white')).toBe(0);
    expect(count(forge, 'weapon', 'blue')).toBe(1);   // 9白→3绿→1蓝
    expect(count(forge, 'weapon', 'rainbow')).toBe(3);   // 彩装原样保留，不被吞
    expect(lastToast(created)).not.toMatch(/没有可合成/);
  });

  it('彩装不参与扫描：只有 3 件彩装 → 提示没有可合成的装备组（而不是静默/假成功）', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    make(forge, 'coat', 'rainbow', 3);
    const { panel, created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: {} });
    panel._combineAllEquipment();
    expect(count(forge, 'coat', 'rainbow')).toBe(3);
    expect(lastToast(created)).toMatch(/没有可合成的装备组/);
  });

  it('穿戴件自动排除：3 白其中 1 件穿着 → 不合成该组', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    const [a, b, c] = make(forge, 'helmet', 'white', 3);
    const g = { gold: 0, diamond: 0, equipped: { helmet: a.uid } };
    const { panel, created } = mkPanel(forge, g);
    panel._combineAllEquipment();
    expect(count(forge, 'helmet', 'white')).toBe(3);
    expect(count(forge, 'helmet', 'green')).toBe(0);
    expect(lastToast(created)).toMatch(/没有可合成的装备组/);
    void b; void c;
  });

  it('循环升档：9 件白 → 3 绿 → 1 蓝，剩 0 白 0 绿 出 1 蓝', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    make(forge, 'pants', 'white', 9);
    const { panel } = mkPanel(forge, { gold: 0, diamond: 0, equipped: {} });
    panel._combineAllEquipment();
    expect(count(forge, 'pants', 'white')).toBe(0);
    expect(count(forge, 'pants', 'green')).toBe(0);
    expect(count(forge, 'pants', 'blue')).toBe(1);
  });

  it('多部位并行：白武器 + 白护臂各自合成，互不影响', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    make(forge, 'weapon', 'white', 3);
    make(forge, 'bracers', 'white', 6);
    const { panel } = mkPanel(forge, { gold: 0, diamond: 0, equipped: {} });
    panel._combineAllEquipment();
    expect(count(forge, 'weapon', 'green')).toBe(1);
    expect(count(forge, 'bracers', 'green')).toBe(2);
  });
});

describe('v9.53 套装条（ForgePanel._buildSetStrip）', () => {
  const SLOTS = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
  const textsOf = (created) => created.filter(o => o.kind === 'text').map(o => o.text);
  const wear = (forge, setId, n, { tier = 5 } = {}) => {
    for (let i = 0; i < n; i++) {
      const e = forge.generate({ slot: SLOTS[i], tier, quality: 'purple', rngLike: rng0, setId });
      forge.save.equipped[SLOTS[i]] = e.uid;
    }
  };

  it('没穿套装：显示引导行（去哪拿套装），不显示任何 n/6', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t.some(s => s.includes('3 阶及以上装备带套装系列'))).toBe(true);
    expect(t.some(s => /\/6$/.test(s))).toBe(false);
  });

  it('烈焰 4 件：显示「🔥 烈焰 4/6」，2 件档与 4 件档亮色、6 件档暗灰（v9.66 三段分色）；部位卡标题带系列名', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    wear(forge, 'blaze', 4);
    // 构造器 build() 已渲染一次主页——不重复调用 _buildPage（mock removeAll 不清理，文本会翻倍）
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t).toContain('🔥 烈焰 4/6');
    // v9.66 三段独立文本：激活段亮色（fill=套装色），未激活段暗灰
    const seg = (s) => created.find(o => o.kind === 'text' && o.text === s);
    const s2 = seg('2️⃣ 元素+15%');
    const s4 = seg('4️⃣ 伤害+8% 攻击+20');
    const s6 = seg('6️⃣ 元素+30% 灼烧+50%'); // v9.57：6 件档按系列分化（烈焰=灼烧）
    expect(s2 && s2.style.fill).toBe('#ff6644'); // 烈焰亮色（EQUIPMENT_SETS.blaze.color）
    expect(s4 && s4.style.fill).toBe('#ff6644'); // 4 件档已激活
    expect(s6 && s6.style.fill).toBe('#3d4a5c'); // 6 件档未激活 → 暗灰
    expect(t.filter(s => s.includes('🔥烈焰')).length).toBe(4); // 4 张部位卡标题
    // 进度条：6 格靠右（v9.57 宽 17、x 从 cx+150 起——不压三段文案）
    const bars = created.filter(o => o.kind === 'rect' && o.w === 17 && o.h === 8);
    expect(bars.length).toBe(6);
    expect(Math.min(...bars.map(b => b.x - b.w / 2))).toBeGreaterThanOrEqual(120 + 290); // 文案区 ≥290px
    expect(Math.max(...bars.map(b => b.x + b.w / 2))).toBeLessThanOrEqual(540); // 不出画布
    // 三段锚点（cx=270）：seg1 @cx-150=120 / seg2 @cx-84=186 / seg3 @cx+16=286；
    // 最宽组合（破甲 6️⃣ 无视抗性30%）seg3 ≈112px 止于 398 < 进度条左缘 411.5
    expect(s2.x).toBe(120);
    expect(s4.x).toBe(186);
    expect(s6.x).toBe(286);
  });

  it('火线 6 件（v9.57）：文案是「枪械」不是「元素」——2 件 枪械+15% / 6 件 枪械+30% 穿透+1（v9.66 三段全亮）', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    wear(forge, 'fireline', 6);
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t).toContain('🔫 火线 6/6');
    // v9.66 三段独立文本：全激活 → 三段都是火线亮色（EQUIPMENT_SETS.fireline.color）
    const seg = (s) => created.find(o => o.kind === 'text' && o.text === s);
    const s2 = seg('2️⃣ 枪械+15%');
    const s4 = seg('4️⃣ 伤害+8% 攻击+20');
    const s6 = seg('6️⃣ 枪械+30% 穿透+1');
    expect(s2 && s2.style.fill).toBe('#ffaa33');
    expect(s4 && s4.style.fill).toBe('#ffaa33');
    expect(s6 && s6.style.fill).toBe('#ffaa33');
    expect(t.some(s => s.includes('元素+15%'))).toBe(false); // 枪械不是元素
    expect(t.filter(s => s.includes('🔫火线')).length).toBe(6); // 6 张部位卡标题
  });

  it('混穿烈焰 2 + 寒霜 1：列出烈焰 2/6 与寒霜 1/6，按件数降序；寒霜 1 件不激活', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    wear(forge, 'blaze', 2);
    for (let i = 2; i < 3; i++) {
      const e = forge.generate({ slot: SLOTS[i], tier: 5, quality: 'purple', rngLike: rng0, setId: 'frost' });
      forge.save.equipped[SLOTS[i]] = e.uid;
    }
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    const rows = t.filter(s => /\/6$/.test(s));
    expect(rows[0]).toBe('🔥 烈焰 2/6');
    expect(rows[1]).toBe('❄️ 寒霜 1/6');
    expect(t.some(s => s.includes('3 阶及以上装备带套装系列'))).toBe(false);
  });

  it('老存档（v9.53 前无 setId）：构造时补发系列 → 已穿戴的显示套装行，不再显示引导', () => {
    const save = freshSave();
    for (const s of SLOTS) save.inventory.push({ uid: `old_${s}`, slot: s, tier: 5, quality: 'purple', affixes: [] });
    for (const s of SLOTS) save.equipped[s] = `old_${s}`;
    const forge = new EquipmentForgeSystem([], save); // 迁移在构造器里跑（真实登录顺序）
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t.some(s => s.includes('3 阶及以上装备带套装系列'))).toBe(false);
    expect(t.some(s => /\/6$/.test(s))).toBe(true);
  });

  it('全低阶装备（tier < 3，补发规则与生成一致不补）：不显示套装行，只显示引导', () => {
    const save = freshSave();
    for (const s of SLOTS) save.inventory.push({ uid: `old_${s}`, slot: s, tier: 2, quality: 'purple', affixes: [] });
    for (const s of SLOTS) save.equipped[s] = `old_${s}`;
    const forge = new EquipmentForgeSystem([], save);
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t.some(s => s.includes('3 阶及以上装备带套装系列'))).toBe(true);
    expect(t.some(s => /\/6$/.test(s))).toBe(false);
  });
});

describe('v9.56 系列转移（ForgePanel 操作行 + 6 选 1 选择条）', () => {
  const findText = (created, re) => created.find(o => o.kind === 'text' && re.test(o.text));
  const findRectAt = (created, x, y) => created.find(o => o.kind === 'rect' && o.x === x && o.y === y);
  // v9.57 选择条每格两行文字（系列名 y-4 / 专属文案 y+7），按钮 rect 在 y——按 x 对齐 + y 容差找
  const findRectBelow = (created, o, tol = 10) => created.find(r => r.kind === 'rect' && r.x === o.x && Math.abs(r.y - o.y) <= tol);
  const SET_NAME_RE = /^(🔥烈焰|❄️寒霜|⚡雷霆|🌪️狂风|🛡️破甲|💠聚能|🔫火线)$/;

  function openWithEntry(entry, stones = 1000) {
    const save = freshSave();
    save.inventory.push(entry);
    save.equipped.weapon = entry.uid;
    save.forgeStones = stones;
    const forge = new EquipmentForgeSystem([], save);
    const { panel, created, onPersist } = mkPanel(forge, { gold: 0, diamond: 0, equipped: save.equipped });
    panel.activeSlot = 'weapon';
    panel.selectedUid = entry.uid;
    panel.refresh();
    return { panel, created, onPersist, forge };
  }

  it('有系列装备：操作行显示「🧬转系列 ⚒️价」；点击展开 7 系列选择条（含火线），当前系列不可选，每格带 6 件专属文案', () => {
    const { panel, created, forge } = openWithEntry({ uid: 'w1', slot: 'weapon', tier: 10, quality: 'rainbow', affixes: [], setId: 'blaze' });
    const op = findText(created, /🧬转系列 ⚒️70/);
    expect(op).toBeTruthy();
    // 选择条未展开
    expect(findText(created, /转移到哪个系列/)).toBeUndefined();
    // 点操作按钮（与文字同坐标的 rect）
    const opRect = findRectAt(created, op.x, op.y);
    opRect.click();
    panel.refresh();
    expect(findText(created, /转移到哪个系列.*烈焰/)).toBeTruthy();
    // created 跨 refresh 累积（真实 Phaser removeAll(true) 会销毁旧对象）——取最后一次 refresh 后的 7 个
    const opt = created.filter(o => o.kind === 'text' && SET_NAME_RE.test(o.text)).slice(-7);
    expect(opt.length).toBe(7);
    expect(opt.map(o => o.text)).toEqual(['🔥烈焰', '❄️寒霜', '⚡雷霆', '🌪️狂风', '🛡️破甲', '💠聚能', '🔫火线']);
    // 每格下方有 6 件专属短文案（v9.57：让玩家看到 7 套的差异）。created 里 rect/text 交错，只看 text；
    // 精确匹配整组（弹窗别处也有"穿透+1"类文案）——取最后一组 7 个系列名之后的 7 条文案
    const SIX_LABELS = ['灼烧+50%', '冻结时长+30%', '麻痹时长+30%', '击退+30%', '无视抗性20%', '能量CD-10%', '穿透+1'];
    const texts = created.filter(o => o.kind === 'text').map(o => o.text);
    const firelineIdx = texts.lastIndexOf('🔫火线');
    const labels = texts.slice(firelineIdx - 12, firelineIdx + 2).filter(t => SIX_LABELS.includes(t));
    expect(labels).toEqual(SIX_LABELS);
    // 7 格横排在弹窗内宽 452 内（x 中心从 ~26 到 ~470）
    const xs = opt.map(o => o.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(6 * 64);
    // 当前系列 blaze 按钮无手势（不可点）
    const blazeRect = findRectBelow(created, opt[0]);
    expect(blazeRect).toBeTruthy();
    expect(blazeRect.setInteractive.mock.calls[0][0].useHandCursor).toBe(false);
    // 其他系列可点
    const firelineRect = findRectBelow(created, opt[6]);
    expect(firelineRect.setInteractive.mock.calls[0][0].useHandCursor).toBe(true);
  });

  it('点击目标系列 → 引擎 transferSet 扣费、setId 改变、选择条收起、onPersist 被调', () => {
    const { panel, created, onPersist, forge } = openWithEntry({ uid: 'w1', slot: 'weapon', tier: 10, quality: 'rainbow', affixes: [], setId: 'blaze' });
    panel._transferPickUid = 'w1';
    panel.refresh();
    const frost = created.filter(o => o.kind === 'text' && o.text === '❄️寒霜').at(-1);
    findRectBelow(created, frost).click();
    expect(forge.save.inventory[0].setId).toBe('frost');
    expect(forge.save.forgeStones).toBe(1000 - 70);
    expect(panel._transferPickUid).toBeNull();
    expect(onPersist).toHaveBeenCalled();
  });

  it('无系列装备（tier<3）：按钮禁用并说明原因，点击只 toast 不展开', () => {
    const { panel, created } = openWithEntry({ uid: 'w1', slot: 'weapon', tier: 2, quality: 'purple', affixes: [] });
    const op = findText(created, /^🧬转系列$/);
    expect(op).toBeTruthy();
    const rect = findRectAt(created, op.x, op.y);
    rect.click();
    const toast = created.filter(o => o.kind === 'text' && /无套装系列/.test(o.text));
    expect(toast.length).toBeGreaterThan(0);
    expect(panel._transferPickUid).toBeNull();
  });

  it('锻造石不足：按钮禁用、提示需多少', () => {
    const { created } = openWithEntry({ uid: 'w1', slot: 'weapon', tier: 10, quality: 'rainbow', affixes: [], setId: 'blaze' }, 69);
    const op = findText(created, /🧬转系列 ⚒️70/);
    findRectAt(created, op.x, op.y).click();
    expect(created.some(o => o.kind === 'text' && /锻造石不足（需70）/.test(o.text))).toBe(true);
  });

  it('onPopupToggle：弹窗开 → true，关回主页 → false（MenuScene 据此藏主菜单战力条，它与弹窗底栏 y=840 重合）', () => {
    const save = freshSave();
    save.inventory.push({ uid: 'w1', slot: 'weapon', tier: 10, quality: 'rainbow', affixes: [], setId: 'blaze' });
    const forge = new EquipmentForgeSystem([], save);
    const { scene } = makeScene();
    const onPopupToggle = vi.fn();
    const panel = new ForgePanel(scene, forge, save, { onClose: vi.fn(), onPersist: vi.fn(), onPopupToggle });
    expect(onPopupToggle.mock.calls.at(-1)[0]).toBe(false); // 构造时主页
    panel.activeSlot = 'weapon'; panel.refresh();
    expect(onPopupToggle.mock.calls.at(-1)[0]).toBe(true);
    panel.activeSlot = null; panel.refresh();
    expect(onPopupToggle.mock.calls.at(-1)[0]).toBe(false);
  });
});

describe('v9.58 一键分解低阶装备（ForgePanel._openBulkScrap / _confirmBulkScrap）', () => {
  const findRectBelow = (created, textObj) => created.find(o => o.kind === 'rect' && Math.abs(o.y - textObj.y) < 2 && Math.abs(o.x - textObj.x) < 2);
  const findRectAt = (created, x, y) => created.find(o => o.kind === 'rect' && o.x === x && o.y === y);
  const findText = (created, re) => created.filter(o => o.kind === 'text' && re.test(o.text)).at(-1);
  const lastToast = (created, re) => { const t = created.filter(o => o.kind === 'text' && re.test(o.text)); return t.length ? t[t.length - 1].text : ''; };

  function setup() {
    const save = freshSave();
    const globalSave = { gold: 0, diamond: 0, equipped: {} };
    // 与 MenuScene 同构：构造器第 4 参接 globalSave.equipped（穿戴守卫靠它）
    const forge = new EquipmentForgeSystem([], save, null, globalSave.equipped);
    // 背包：3 白 2 阶 + 2 绿 2 阶 + 1 蓝 5 阶 + 1 白 5 阶（穿戴）
    for (let i = 0; i < 3; i++) forge.generate({ slot: 'weapon', tier: 2, quality: 'white', rngLike: rng0 });
    for (let i = 0; i < 2; i++) forge.generate({ slot: 'coat', tier: 2, quality: 'green', rngLike: rng0 });
    const blue5 = forge.generate({ slot: 'pants', tier: 5, quality: 'blue', rngLike: rng0 });
    const white5 = forge.generate({ slot: 'shoes', tier: 5, quality: 'white', rngLike: rng0 });
    globalSave.equipped.shoes = white5.uid;
    const { scene, created } = makeScene();
    const onPersist = vi.fn();
    const panel = new ForgePanel(scene, forge, globalSave, { onClose: vi.fn(), onPersist });
    return { panel, forge, globalSave, created, onPersist, blue5, white5 };
  }

  it('默认筛选：品质≤蓝、品阶 < 背包最高阶（5→4）→ 预览 5 件（3 白 2 阶 + 2 绿 2 阶），5 阶与穿戴件排除', () => {
    const { panel, created, blue5, white5 } = setup();
    panel._openBulkScrap();
    expect(panel._scrapTier).toBe(4);
    expect(ForgePanel.BULK_QUALITY_STEPS[panel._scrapQ]).toBe('blue');
    const pv = findText(created, /将分解 5 件/);
    expect(pv).toBeTruthy();
    // 品阶上限按钮循环到 5 后，5 阶蓝装（未穿戴）也进候选 → 6 件；5 阶白装穿戴中仍排除
    const tierBtn = findText(created, /^≤ 4 阶$/);
    expect(tierBtn).toBeTruthy();
    findRectBelow(created, tierBtn).click();
    expect(panel._scrapTier).toBe(5);
    expect(findText(created, /将分解 6 件/)).toBeTruthy();
    expect(panel.forge.save.inventory.some(i => i.uid === blue5.uid)).toBe(true); // 还没执行
    expect(panel.forge.save.inventory.some(i => i.uid === white5.uid)).toBe(true);
  });

  it('品质上限循环：蓝（默认）→ 白 → 绿 → 蓝', () => {
    const { panel, created } = setup();
    panel._openBulkScrap();
    expect(panel._scrapQ).toBe(2); // 默认蓝
    findRectBelow(created, findText(created, /🟦蓝$/)).click();
    expect(panel._scrapQ).toBe(0);
    expect(findText(created, /^⬜ 白$/)).toBeTruthy();
    findRectBelow(created, findText(created, /^⬜ 白$/)).click();
    expect(panel._scrapQ).toBe(1);
    expect(findText(created, /🟩绿$/)).toBeTruthy();
    findRectBelow(created, findText(created, /🟩绿$/)).click();
    expect(panel._scrapQ).toBe(2);
  });

  it('确认分解：按当前筛选移除、金币/锻造石入账、onPersist、弹层关闭、refresh', () => {
    const { panel, globalSave, created, onPersist, forge } = setup();
    panel._openBulkScrap();
    const pv = forge.previewScrapBulk(panel._scrapFilter());
    expect(pv.count).toBe(5);
    expect(globalSave.forgeStones).toBeUndefined(); // 顶层不该出现锻造石（历史双写孤儿字段）
    findRectBelow(created, findText(created, /^✓ 确认分解$/)).click();
    findRectBelow(created, findText(created, /^✓ 确认分解$/)).click();
    expect(forge.save.inventory.length).toBe(2); // 5 阶蓝 + 5 阶白（穿戴）
    expect(globalSave.gold).toBe(pv.gold);
    expect(forge.save.forgeStones).toBe(0 + pv.stones);
    expect(onPersist).toHaveBeenCalled();
    expect(panel.scrapContainer).toBeNull();
    expect(lastToast(created, /♻️ 分解 5 件/)).toMatch(/⚒️/);
  });

  it('取消：关闭弹层，不动存档', () => {
    const { panel, created, forge, globalSave } = setup();
    const before = forge.save.inventory.length;
    panel._openBulkScrap();
    findRectBelow(created, findText(created, /^取消$/)).click();
    expect(panel.scrapContainer).toBeNull();
    expect(forge.save.inventory.length).toBe(before);
    expect(globalSave.gold).toBe(0);
  });

  it('无候选：确认按钮禁用（点击不触发），提示文案为"没有可分解"', () => {
    const save = freshSave();
    const forge = new EquipmentForgeSystem([], save);
    const w = forge.generate({ slot: 'weapon', tier: 3, quality: 'white', rngLike: rng0 });
    const globalSave = { gold: 0, diamond: 0, equipped: { weapon: w.uid } }; // 唯一一件穿戴
    const { scene, created } = makeScene();
    const panel = new ForgePanel(scene, forge, globalSave, { onClose: vi.fn(), onPersist: vi.fn() });
    panel._openBulkScrap();
    expect(findText(created, /没有可分解的装备/)).toBeTruthy();
    const ok = findText(created, /^✓ 确认分解$/);
    const rect = findRectBelow(created, ok);
    // 禁用按钮没有 pointerdown 处理器
    expect(rect.handlers.pointerdown).toBeUndefined();
  });

  it('destroy 后分解弹层随面板销毁（引用断开）', () => {
    const { panel } = setup();
    panel._openBulkScrap();
    expect(panel.scrapContainer).toBeTruthy();
    panel.destroy();
    expect(panel.scrapContainer).toBeNull();
  });

  it('单件分解（部位弹窗「分解+N G」）：锻造石入账到 equipment 子档而非顶层——此前写 this.save.forgeStones，本会话资源栏不涨，要等下次启动 absorbOrphanMaterials 才合并回去', () => {
    const save = freshSave();
    const globalSave = { gold: 0, diamond: 0, equipped: {} };
    const forge = new EquipmentForgeSystem([], save, null, globalSave.equipped);
    const e = forge.generate({ slot: 'weapon', tier: 3, quality: 'green', rngLike: rng0 }); // 绿 3 阶：未穿戴
    const { panel, created, onPersist } = mkPanel(forge, globalSave);
    panel.activeSlot = 'weapon';
    panel.selectedUid = e.uid;
    panel.refresh();
    const expectGold = forge.getScrapValue(e.uid), expectStones = forge.getScrapStones(e.uid);
    expect(expectStones).toBeGreaterThan(0);
    findRectAt(created, findText(created, /^分解\+\d+G$/).x, findText(created, /^分解\+\d+G$/).y).click();
    expect(globalSave.gold).toBe(expectGold);
    expect(forge.save.forgeStones).toBe(expectStones);
    expect(globalSave.forgeStones).toBeUndefined(); // 不再产生顶层孤儿字段
    expect(forge.save.inventory.some(i => i.uid === e.uid)).toBe(false);
    expect(onPersist).toHaveBeenCalled();
  });
});
