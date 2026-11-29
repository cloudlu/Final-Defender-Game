import { describe, it, expect, vi } from 'vitest';

// UpgradeOverlay 不依赖 Phaser 模块（只用 scene 对象的方法），但内部用 MathQuiz 纯逻辑
// 用最小 mock scene 走通"刷新"分支：按钮重绘 / 钻石刷新 / 答题对错两条路径 / DOM 清理

function makeScene() {
  const mkObj = () => {
    const o = {};
    for (const m of ['setOrigin', 'setDepth', 'setVisible', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setSize', 'setInteractive', 'setPosition', 'on', 'add', 'setText', 'setColor', 'removeAll']) o[m] = vi.fn(() => o);
    o.destroy = vi.fn();
    o.list = []; o.visible = true; o.text = '';
    return o;
  };
  const scene = {
    cameras: { main: { width: 540, height: 960 } },
    add: { text: () => mkObj(), rectangle: () => mkObj(), container: () => mkObj(), circle: () => mkObj(), graphics: () => mkObj() },
    tweens: { add: vi.fn() },
    game: { canvas: null, config: { width: 540 } },
  };
  return scene;
}

function makeCap(overrides = {}) {
  const cap = {
    onRefresh: vi.fn(() => [{ kind: 'stat', id: 'a', name: 'A', icon: 'x', rarity: 'white', description: 'a' }]),
    canQuiz: vi.fn(() => true),
    issueQuiz: vi.fn(() => ({ text: '3 + 4 = ?', answer: 7 })),
    nextDiamondCost: vi.fn(() => 20),
    canDiamond: vi.fn(() => true),
    performDiamond: vi.fn(() => 20),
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

  it('答对：消耗机会 → 刷新选项 → 按钮重绘（做题按钮消失）', () => {
    const inputs = installDom();
    const scene = makeScene();
    let quizLeft = 1;
    const cap = makeCap({
      canQuiz: vi.fn(() => quizLeft > 0),
      issueQuiz: vi.fn(() => { quizLeft--; return { text: '3 + 4 = ?', answer: 7 }; }),
    });
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._openQuiz();
    expect(inputs.length).toBe(1);
    expect(ov.quizLayer).toBeTruthy();
    expect(inputs[0].focused).toBe(true);
    inputs[0].value = '7';
    ov._submitQuiz({ text: '3 + 4 = ?', answer: 7 });
    expect(cap.onRefresh).toHaveBeenCalledTimes(1);
    expect(ov.options[0].id).toBe('a');
    expect(ov.quizLayer).toBeNull();
    expect(inputs[0].removed).toBe(true);  // DOM input 已移除
    expect(ov.refreshBtns.length).toBe(1); // 只剩钻石按钮
  });

  it('答错：机会作废，不刷新，关闭答题层并清理 DOM', () => {
    const inputs = installDom();
    const scene = makeScene();
    let quizLeft = 1;
    const cap = makeCap({
      canQuiz: vi.fn(() => quizLeft > 0),
      issueQuiz: vi.fn(() => { quizLeft--; return { text: '3 + 4 = ?', answer: 7 }; }),
    });
    const ov = new UpgradeOverlay(scene, vi.fn(), cap);
    ov.show([{ kind: 'stat', id: 'old', name: 'OLD', icon: 'x', rarity: 'white', description: '' }]);
    ov._openQuiz();
    inputs[0].value = '8';
    ov._submitQuiz({ text: '3 + 4 = ?', answer: 7 });
    expect(cap.onRefresh).not.toHaveBeenCalled();
    expect(ov.options[0].id).toBe('old');
    expect(inputs[0].removed).toBe(true);
    expect(ov.refreshBtns.length).toBe(1); // 只剩钻石按钮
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
});
