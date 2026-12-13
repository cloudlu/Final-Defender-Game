import { describe, it, expect, vi } from 'vitest';
import { PowerFx } from './PowerFx.js';

/**
 * v9.42 战力飘字：用户明确要「+128 战力」/「-60 战力」这种纯增量飘字（不要总量/百分比/底板卡片）。
 * mock scene 走通：文案格式 / 起飘点在战力数字处 / Δ=0 静默 / 分级字号闪光 / 合并累计 / 多张并存 / 销毁。
 */

function makeScene() {
  const created = []; const tweens = []; let flashes = 0;
  const mkObj = () => {
    const o = { text: '', alpha: 1, scale: 1, x: 0, y: 0 };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setScale']) o[m] = vi.fn(() => o);
    o.setText = vi.fn((t) => { o.text = t; return o; });
    o.destroy = vi.fn(() => { o.destroyed = true; });
    created.push(o);
    return o;
  };
  const scene = {
    time: { now: 1000 },
    add: { text: (x, y, t, style) => { const o = mkObj(); o.text = t; o.x = x; o.y = y; o.style = style; return o; } },
    tweens: {
      add: (cfg) => { const t = { cfg }; tweens.push(t); return t; },
      killTweensOf: vi.fn(),
    },
    cameras: { main: { flash: vi.fn(() => { flashes++; }) } },
  };
  return { scene, created, tweens, flashes: () => flashes };
}

describe('PowerFx 纯增量飘字（v9.42）', () => {
  it('Δ>0：文案就是「+128 战力」，无总量/百分比/副标题', () => {
    const { scene, created } = makeScene();
    new PowerFx(scene).show(1000, 1128);
    expect(created.length).toBe(1);                    // 只有一个 text 对象（无 bg、无 sub）
    expect(created[0].text).toBe('+128 战力');
  });

  it('Δ<0：文案「-60 战力」，灰红小字，不闪光', () => {
    const { scene, created, flashes } = makeScene();
    new PowerFx(scene).show(1000, 940);
    expect(created[0].text).toBe('-60 战力');
    expect(created[0].style.fill).toBe('#cc8899');
    expect(created[0].style.fontSize).toBe('22px');
    expect(flashes()).toBe(0);
  });

  it('Δ=0：静默', () => {
    const { scene, created } = makeScene();
    new PowerFx(scene).show(1000, 1000);
    expect(created.length).toBe(0);
  });

  it('起飘点 = 主菜单右上角战力数字处；上飘 tween 目标在起点的上方', () => {
    const { scene, created, tweens } = makeScene();
    new PowerFx(scene).show(1000, 1100);
    expect(created[0].x).toBe(PowerFx.ORIGIN_X);
    expect(created[0].y).toBe(PowerFx.ORIGIN_Y);
    const rise = tweens.find(t => t.cfg.targets === created[0] && typeof t.cfg.y === 'number');
    expect(rise).toBeTruthy();
    expect(rise.cfg.y).toBeLessThan(PowerFx.ORIGIN_Y);
  });

  it('爽感分级：+1% 不闪 26px、+5% 闪 34px、+15% 闪 44px 亮金', () => {
    const mk = (b, a) => { const s = makeScene(); new PowerFx(s.scene).show(b, a); return s; };
    const small = mk(1000, 1010), mid = mk(1000, 1050), big = mk(1000, 1150);
    expect(small.flashes()).toBe(0); expect(small.created[0].style.fontSize).toBe('26px');
    expect(mid.flashes()).toBe(1);   expect(mid.created[0].style.fontSize).toBe('34px');
    expect(big.flashes()).toBe(1);   expect(big.created[0].style.fontSize).toBe('44px');
    expect(big.created[0].style.fill).toBe('#ffe060');
  });

  it('合并：900ms 内同向两次 → 同一张「+80 战力」', () => {
    const { scene, created } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    scene.time.now += 300;
    fx.show(1050, 1080);
    expect(created.length).toBe(1);
    expect(created[0].text).toBe('+80 战力');
    expect(fx.items.length).toBe(1);
  });

  it('超过窗口不合并：两张并存（旧的不被销毁）', () => {
    const { scene, created } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    scene.time.now += 2000;
    fx.show(1050, 1080);
    expect(created.length).toBe(2);
    expect(created[0].destroyed).not.toBe(true);
    expect(fx.items.length).toBe(2);
  });

  it('方向相反不合并', () => {
    const { scene, created } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    scene.time.now += 100;
    fx.show(1050, 1000);
    expect(created.length).toBe(2);
    expect(created[1].text).toBe('-50 战力');
  });

  it('淡出 tween 的 onComplete 触发后销毁并从列表移除', () => {
    const { scene, created, tweens } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1100);
    const fade = tweens.find(t => t.cfg.targets === created[0] && t.cfg.alpha === 0);
    expect(fade).toBeTruthy();
    fade.cfg.onComplete();
    expect(created[0].destroyed).toBe(true);
    expect(fx.items.length).toBe(0);
  });

  it('clear() 销毁全部；destroy() 幂等', () => {
    const { scene, created } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1100);
    scene.time.now += 2000;
    fx.show(1100, 1200);
    expect(created.length).toBe(2);
    fx.clear();
    expect(created.every(o => o.destroyed)).toBe(true);
    fx.destroy(); fx.destroy();
  });
});
