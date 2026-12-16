import { describe, it, expect, vi } from 'vitest';
import { RefreshSystem } from '../engine/RefreshSystem.js';

// UpgradeOverlay 不依赖 Phaser 模块（只用 scene 对象的方法），但内部用 MathQuiz 纯逻辑
// 用最小 mock scene 走通"刷新"分支：按钮重绘 / 钻石刷新 / 答题对错两条路径 / DOM 清理

function makeScene() {
  const texts = [];
  const mkObj = () => {
    const o = {};
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setSize', 'setInteractive', 'setPosition', 'on', 'add', 'setText', 'setColor', 'removeAll']) o[m] = vi.fn(() => o);
    o.destroy = vi.fn();
    o.list = []; o.visible = true; o.text = '';
    return o;
  };
  const scene = {
    texts,
    cameras: { main: { width: 540, height: 960 } },
    add: {
      text: (_x, _y, str, style) => { const o = mkObj(); o.text = str; o.style = style; texts.push({ str, style }); return o; },
      rectangle: () => mkObj(), container: () => mkObj(), circle: () => mkObj(), graphics: () => mkObj(),
    },
    tweens: { add: vi.fn() },
    game: { canvas: null, config: { width: 540 } },
  };
  return scene;
}

/**
 * 与 GameScene 注入的 cap 同形状（v9.58）：基于真实 RefreshSystem 包装，不再手写一份方法表——
 * 此前手写 mock 没有 quizLeft/quizTotal/recordQuizResult，cap 新增方法时测试与生产漂移。
 * overrides 仍可覆盖单个方法（如强制 issueQuiz 返回 null）。
 */
function makeCap(overrides = {}) {
  const rs = new RefreshSystem({ diamond: 1000 });
  const rng = { nextInt: (a, b) => a + Math.floor((b - a + 1) * ((a + b) % 7) / 7) };
  const cap = {
    onRefresh: vi.fn(() => [{ kind: 'stat', id: 'a', name: 'A', icon: 'x', rarity: 'white', description: 'a' }]),
    canQuiz: vi.fn(() => rs.canQuiz()),
    quizLeft: vi.fn(() => rs.quizLeft()),
    quizTotal: vi.fn(() => rs.quizTotal()),
    issueQuiz: vi.fn(() => rs.issueQuiz(rng)),
    recordQuizResult: vi.fn((ok) => rs.recordQuizResult(ok)),
    nextDiamondCost: vi.fn(() => rs.nextDiamondCost()),
    canDiamond: vi.fn(() => rs.canDiamond()),
    performDiamond: vi.fn(() => rs.performDiamondRefresh()),
    ...overrides,
  };
  return cap;
}

// 最小 DOM stub（jsdom 未启用：手写 input 元素需要的属性）
function installDom() {
  const created = [];
  const mkInput = () => {
    const el = { value: '', style: {}, listeners: {}, removed: false,
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      remove() { this.removed = true; }, focus() { this.focused = true; } };
    created.push(el);
    return el;
  };
  globalThis.document = { createElement: (t) => (t === 'input' ? mkInput() : {}), body: { appendChild() {} } };
  globalThis.window = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  return created;
}

const { UpgradeOverlay } = await import('./UpgradeOverlay.js');

describe('UpgradeOverlay 刷新分支', () => {
  it('show 后渲染 3 张卡 + 刷新按钮；hide 清理容器', () => {
    const inputs = installDom();
    const scene = makeScene();
    const cap = makeCap();
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'a', name: 'A', icon: 'x', rarity: 'white', description: 'a' }]);
    expect(ov.visible).toBe(true);
    expect(ov.refreshBtns.length).toBe(2); // 做题 + 钻石各一对 [text, rect]
    expect(cap.canQuiz).toHaveBeenCalled();
    ov.hide();
    expect(ov.visible).toBe(false);
    expect(ov.container).toBeNull();
    expect(inputs.length).toBe(0); // 没打开答题就不应创建 input
  });

  it('钻石刷新：performDiamond → onRefresh → 重绘卡片与按钮', () => {
    installDom();
    const scene = makeScene();
    const cap = makeCap();
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._diamondRefresh();
    expect(cap.performDiamond).toHaveBeenCalledTimes(1);
    expect(cap.onRefresh).toHaveBeenCalledTimes(1);
    expect(ov.options[0].id).toBe('a'); // 已替换为新选项
    expect(ov.visible).toBe(true);       // 弹层保持打开
  });

  it('钻石不足：performDiamond 返回 null → 不刷新', () => {
    installDom();
    const scene = makeScene();
    const cap = makeCap({ performDiamond: vi.fn(() => null) });
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._diamondRefresh();
    expect(cap.onRefresh).not.toHaveBeenCalled();
    expect(ov.options[0].id).toBe('old');
  });

  it('答对：消耗机会 → 刷新选项 → 按钮重绘（剩余次数减 1）', () => {
    const inputs = installDom();
    const scene = makeScene();
    const cap = makeCap();
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    expect(cap.quizLeft()).toBe(3);
    ov._openQuiz();
    expect(inputs.length).toBe(1);
    expect(ov.quizLayer).toBeTruthy();
    expect(inputs[0].focused).toBe(true);
    expect(cap.quizLeft()).toBe(2); // 出题即扣机会
    inputs[0].value = '7';
    ov._submitQuiz({ text: '3 + 4 = ?', answer: 7 });
    expect(cap.onRefresh).toHaveBeenCalledTimes(1);
    expect(cap.recordQuizResult).toHaveBeenCalledWith(true);
    expect(ov.options[0].id).toBe('a');
    expect(ov.quizLayer).toBeNull();
    expect(inputs[0].removed).toBe(true);  // DOM input 已移除
    expect(ov.refreshBtns.length).toBe(2); // 还剩 2 次：做题 + 钻石
  });

  it('答对 3 次后：做题按钮消失，只剩钻石', () => {
    installDom();
    const scene = makeScene();
    const cap = makeCap();
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    for (let i = 0; i < 3; i++) {
      ov._openQuiz();
      const q = cap.issueQuiz.mock.results.at(-1).value;
      ov._domInput.value = String(q.answer); // 填真实答案
      ov._submitQuiz(q);
    }
    expect(cap.onRefresh).toHaveBeenCalledTimes(3);
    expect(cap.quizLeft()).toBe(0);
    expect(ov.refreshBtns.length).toBe(1); // 只剩钻石按钮
    // 再按做题：issueQuiz 返回 null → 不开层
    ov._openQuiz();
    expect(ov.quizLayer).toBeNull();
  });

  it('答错（v9.58）：只作废本次机会，不刷新，关闭答题层并清理 DOM；剩余次数仍可答', () => {
    const inputs = installDom();
    const scene = makeScene();
    const cap = makeCap();
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._openQuiz();
    inputs[0].value = '8';
    ov._submitQuiz({ text: '3 + 4 = ?', answer: 7 });
    expect(cap.onRefresh).not.toHaveBeenCalled();
    expect(cap.recordQuizResult).toHaveBeenCalledWith(false);
    expect(ov.options[0].id).toBe('old');
    expect(inputs[0].removed).toBe(true);
    expect(cap.quizLeft()).toBe(2);
    expect(ov.refreshBtns.length).toBe(2); // 还剩 2 次：做题按钮仍在（此前答错一次本局全废 → 只剩钻石）
    // 继续答第二次：难度升到 2 档
    ov._openQuiz();
    expect(ov.quizLayer).toBeTruthy();
    expect(cap.issueQuiz).toHaveBeenCalledTimes(2);
  });

  it('_openQuiz 在无机会（issueQuiz 返回 null）时不开层、不建 DOM', () => {
    const inputs = installDom();
    const scene = makeScene();
    const ov = new UpgradeOverlay(scene, vi.fn(), makeCap({ issueQuiz: vi.fn(() => null) }));
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._openQuiz();
    expect(ov.quizLayer).toBeNull();
    expect(inputs.length).toBe(0);
  });

  it('hide 时若答题层仍开着，一并清理 DOM', () => {
    const inputs = installDom();
    const scene = makeScene();
    const ov = new UpgradeOverlay(scene, vi.fn(), makeCap());
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._openQuiz();
    expect(inputs.length).toBe(1);
    ov.hide();
    expect(inputs[0].removed).toBe(true);
    expect(ov.quizLayer).toBeNull();
  });

  // v9.59 实机截图抓到：技能卡描述（中文无空格）跑出卡片右缘——Phaser 基础 wordWrap 只在空格处断行
  it('卡片描述启用 useAdvancedWrap（中文按字断行，不溢出卡片）', () => {
    installDom();
    const scene = makeScene();
    const ov = new UpgradeOverlay(scene, vi.fn(), makeCap());
    const desc = '旋风强风收退，拉开距离（升级击退+0.3/级）';
    ov.show([{ kind: 'skill', id: 'cyclone', name: '旋风加农', icon: '🌪️', rarity: 'rare', description: desc }]);
    const hit = scene.texts.find(t => t.str === desc);
    expect(hit).toBeTruthy();
    expect(hit.style.wordWrap.useAdvancedWrap).toBe(true);
    expect(hit.style.wordWrap.width).toBe(150 - 24); // 卡片宽 150，左右各留 12
  });
});
