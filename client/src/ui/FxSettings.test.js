/**
 * FxSettings 行为测试 + 结构约束（v9.54）。
 *
 * 结构约束与 SingleSource.test.js / PowerScale.test.js 同一套路：
 * 锁的不是数值，是"所有震屏/闪光都经过 fx 这一个入口"——
 * 只要有一处直调 cameras.main.shake/flash，开关对它就静默失效（又一种"多口径"）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const store = new Map();
beforeEach(() => {
  store.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  });
});

async function load() {
  const m = await import('./FxSettings.js');
  m.fx.level = 'full'; // 模块加载时读了 localStorage，测试间重置
  return m;
}

/** 记录调用的假相机 */
function cam() {
  const calls = [];
  return { calls, cameras: { main: {
    shake: (d, i) => calls.push(['shake', d, i]),
    flash: (d, r, g, b) => calls.push(['flash', d, r, g, b]),
  } } };
}

describe('FxSettings：档位持久化', () => {
  it('默认 full；非法存储值回落 full；setLevel 拒绝未知档位', async () => {
    const { fx, FX_LEVELS } = await load();
    expect(fx.level).toBe('full');
    expect(FX_LEVELS).toEqual(['full', 'reduced', 'off']);
    fx.setLevel('reduced');
    expect(store.get('lastline_fx')).toBe('reduced');
    fx.setLevel('nope');
    expect(fx.level).toBe('reduced');
    store.set('lastline_fx', 'garbage');
    const again = await load();
    expect(again.fx.level).toBe('full');
  });

  it('cycle 按 full → reduced → off → full 循环，返回新档位', async () => {
    const { fx } = await load();
    expect(fx.cycle()).toBe('reduced');
    expect(fx.cycle()).toBe('off');
    expect(fx.cycle()).toBe('full');
  });

  it('localStorage 抛异常（隐私模式）不崩：读取回落 full，写入仅本次会话生效', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
    const { fx } = await load();
    expect(fx.level).toBe('full');
    expect(() => fx.setLevel('off')).not.toThrow();
    expect(fx.level).toBe('off');
  });
});

describe('FxSettings：三档强度语义', () => {
  it('full：震屏/闪光原样透传', async () => {
    const { fx } = await load();
    const c = cam();
    fx.shake(c, 300, 0.006);
    fx.flash(c, 400, 255, 60, 60);
    expect(c.calls).toEqual([['shake', 300, 0.006], ['flash', 400, 255, 60, 60]]);
  });

  it('reduced：普通震屏 ×0.4 强度 / ×0.6 时长；高频震屏不触发；闪光时长减半、颜色减弱', async () => {
    const { fx } = await load();
    fx.setLevel('reduced');
    const c = cam();
    fx.shake(c, 300, 0.01);
    fx.shake(c, 90, 0.005, { highFreq: true });
    fx.flash(c, 400, 200, 100, 250);
    expect(c.calls).toEqual([['shake', 180, 0.004], ['flash', 200, 120, 60, 150]]);
  });

  it('off：所有震屏关闭；闪光仍保留（信息不丢）但减弱', async () => {
    const { fx } = await load();
    fx.setLevel('off');
    const c = cam();
    fx.shake(c, 400, 0.008);
    fx.shake(c, 90, 0.005, { highFreq: true });
    fx.flash(c, 400, 255, 150, 255);
    expect(c.calls).toEqual([['flash', 200, 153, 90, 153]]);
  });

  it('飘字/粒子：full 全量；reduced/off 普通命中不飘字、粒子减半（≥1）', async () => {
    const { fx } = await load();
    expect(fx.showPlainDamageNumber()).toBe(true);
    expect(fx.particles(6)).toBe(6);
    expect(fx.particles(0)).toBe(0);
    fx.setLevel('reduced');
    expect(fx.showPlainDamageNumber()).toBe(false);
    expect(fx.particles(6)).toBe(3);
    expect(fx.particles(1)).toBe(1); // 奇数不归零——"有反馈"
    fx.setLevel('off');
    expect(fx.particles(6)).toBe(3);
  });
});

describe('结构约束：震屏/闪光只有 fx 一个入口', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const srcRoot = path.resolve(__dirname, '..');
  const stripComments = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const files = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith('.js') && !f.name.endsWith('.test.js')) files.push(p);
    }
  })(srcRoot);

  it('生产源码里 cameras.main.shake/flash 只出现在 FxSettings.js', () => {
    const offenders = files
      .filter(p => !p.endsWith('FxSettings.js'))
      .filter(p => /cameras\.main\.(shake|flash)\(/.test(stripComments(fs.readFileSync(p, 'utf8'))))
      .map(p => path.relative(srcRoot, p));
    expect(offenders).toEqual([]);
  });

  it('战斗/菜单特效层都 import 了 fx（GameScene / EffectsLayer / HudView / 四个面板）', () => {
    const mustImport = [
      'scenes/GameScene.js', 'ui/EffectsLayer.js', 'ui/HudView.js', 'ui/AccountPanel.js',
      'ui/PowerFx.js', 'ui/GachaPanel.js', 'ui/ForgePanel.js', 'ui/DailyPanel.js',
    ];
    for (const rel of mustImport) {
      const src = fs.readFileSync(path.join(srcRoot, rel), 'utf8');
      expect(src, `${rel} 应 import FxSettings`).toMatch(/from '\.\/FxSettings\.js'|from '\.\.\/ui\/FxSettings\.js'/);
    }
  });
});
