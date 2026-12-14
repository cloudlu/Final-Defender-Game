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

  it('烈焰 4 件：显示「🔥 烈焰 4/6」，2 件档与 4 件档标记为 ●，6 件档为 ○；部位卡标题带系列名', () => {
    const forge = new EquipmentForgeSystem([], freshSave());
    wear(forge, 'blaze', 4);
    // 构造器 build() 已渲染一次主页——不重复调用 _buildPage（mock removeAll 不清理，文本会翻倍）
    const { created } = mkPanel(forge, { gold: 0, diamond: 0, equipped: forge.save.equipped });
    const t = textsOf(created);
    expect(t).toContain('🔥 烈焰 4/6');
    const marks = t.find(s => s.includes('元素+15%') && s.includes('○'));
    expect(marks).toBeTruthy();
    expect(marks.startsWith('● 2️⃣ 元素+15%')).toBe(true);
    expect(marks).toContain('● 4️⃣ 伤害+8% 攻击+20');
    expect(marks).toContain('○ 6️⃣ 元素+30% 枪械+10%');
    expect(t.filter(s => s.includes('🔥烈焰')).length).toBe(4); // 4 张部位卡标题
    // 进度条：4 亮 2 灰
    const bars = created.filter(o => o.kind === 'rect' && o.w === 18 && o.h === 8);
    expect(bars.length).toBe(6);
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

  it('有系列装备：操作行显示「🧬转系列 ⚒️价」；点击展开 6 系列选择条，当前系列不可选', () => {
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
    // created 跨 refresh 累积（真实 Phaser removeAll(true) 会销毁旧对象）——取最后一次 refresh 后的 6 个
    const opt = created.filter(o => o.kind === 'text' && /^(🔥烈焰|❄️寒霜|⚡雷霆|🌪️狂风|🛡️破甲|💠聚能)$/.test(o.text)).slice(-6);
    expect(opt.length).toBe(6);
    // 当前系列 blaze 按钮无手势（不可点）
    const blazeRect = findRectAt(created, opt[0].x, opt[0].y);
    expect(blazeRect.setInteractive.mock.calls[0][0].useHandCursor).toBe(false);
  });

  it('点击目标系列 → 引擎 transferSet 扣费、setId 改变、选择条收起、onPersist 被调', () => {
    const { panel, created, onPersist, forge } = openWithEntry({ uid: 'w1', slot: 'weapon', tier: 10, quality: 'rainbow', affixes: [], setId: 'blaze' });
    panel._transferPickUid = 'w1';
    panel.refresh();
    const frost = created.find(o => o.kind === 'text' && o.text === '❄️寒霜');
    findRectAt(created, frost.x, frost.y).click();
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
