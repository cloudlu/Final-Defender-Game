import { describe, it, expect, vi } from 'vitest';
import { PowerFx } from './PowerFx.js';

/**
 * v9.42 战力变化反馈层：用户反馈"每次战力变化没有明显提示，没有爽感"。
 * 此前 5 个改战力的入口无统一提示，主菜单数字只在关面板后才重算。
 * 本文件用 mock scene 走通：Δ>0 弹字 + 数字滚动 / Δ<0 灰红 / Δ=0 静默 / 连续触发合并累计 / 自动销毁。
 */

function makeScene() {
  const created = []; const tweens = []; let flashes = 0;
  const mkObj = (kind) => {
    const o = { kind, text: '', alpha: 1, scale: 1, x: 0, y: 0 };
    for (const m of ['setOrigin', 'setDepth', 'setAlpha', 'setScale', 'setStrokeStyle', 'setFillStyle', 'setPosition']) o[m] = vi.fn(() => o);
    o.setText = vi.fn((t) => { o.text = t; return o; });
    o.destroy = vi.fn(() => { o.destroyed = true; });
    created.push(o);
    return o;
  };
  const scene = {
    time: { now: 1000 },
    add: { text: (x, y, t, style) => { const o = mkObj('text'); o.text = t; o.x = x; o.y = y; o.style = style; return o; }, rectangle: (x, y, w, h) => { const o = mkObj('rect'); o.x = x; o.y = y; o.w = w; o.h = h; return o; } },
    tweens: {
      // 模拟 tween：对普通对象直接把属性推到目标；对 {k} 驱动器走 onUpdate/onComplete
      add: (cfg) => {
        const t = { cfg, stopped: false, stop() { this.stopped = true; } };
        tweens.push(t);
        if (!cfg.delay) t.finish = () => {
          if (t.stopped) return;
          for (const tg of [].concat(cfg.targets || [])) for (const [k, v] of Object.entries(cfg)) if (typeof v === 'number' && !(k in { duration: 1, delay: 1 })) tg[k] = v;
          cfg.onUpdate?.(); cfg.onComplete?.();
        };
        return t;
      },
      killTweensOf: vi.fn(),
    },
    cameras: { main: { flash: vi.fn(() => { flashes++; }) } },
  };
  const runTweens = () => { for (const t of tweens) t.finish?.(); };
  return { scene, created, tweens, runTweens, flashes: () => flashes };
}

describe('PowerFx（v9.42）', () => {
  it('Δ>0：创建大字卡，滚动结束后文案含新总量与增量、百分比', () => {
    const { scene, created, runTweens } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1128);
    const texts = created.filter(o => o.kind === 'text');
    expect(texts.length).toBe(2);                                   // 主文案 + 副标题
    runTweens();                                                   // 跑完滚动
    expect(texts[0].text).toContain('1128');
    expect(texts[0].text).toContain('+128');
    expect(texts[1].text).toContain('+12.8%');
    expect(fx.active.delta).toBe(128);
  });

  it('Δ=0：静默不创建任何对象', () => {
    const { scene, created } = makeScene();
    new PowerFx(scene).show(1000, 1000);
    expect(created.length).toBe(0);
  });

  it('Δ<0：灰红色小字、不闪光（降战力不该有爽感）', () => {
    const { scene, created, runTweens, flashes } = makeScene();
    new PowerFx(scene).show(1000, 940);
    runTweens();
    const texts = created.filter(o => o.kind === 'text');
    expect(texts[0].text).toContain('940');
    expect(texts[0].text).toContain('-60');
    expect(texts[0].style.fill).toBe('#cc8899');
    expect(flashes()).toBe(0);
  });

  it('爽感分级：+1% 不闪、+5% 轻闪、+15% 强闪且字号最大', () => {
    const mk = (b, a) => { const s = makeScene(); new PowerFx(s.scene).show(b, a); return s; };
    expect(mk(1000, 1010).flashes()).toBe(0);
    expect(mk(1000, 1050).flashes()).toBe(1);
    const big = mk(1000, 1150);
    expect(big.flashes()).toBe(1);
    expect(big.created.find(o => o.kind === 'text').style.fontSize).toBe('44px');
    expect(mk(1000, 1050).created.find(o => o.kind === 'text').style.fontSize).toBe('34px');
    expect(mk(1000, 1010).created.find(o => o.kind === 'text').style.fontSize).toBe('26px');
  });

  it('连续触发合并：900ms 内两次 +50/+30 → 一张卡累计 +80，起点为最早前值', () => {
    const { scene, created, runTweens } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    scene.time.now += 300;
    fx.show(1050, 1080);
    runTweens();
    expect(created.filter(o => o.kind === 'text').length).toBe(2);  // 仍是一张卡
    expect(fx.active.delta).toBe(80);
    expect(fx.active.from).toBe(1000);
    expect(fx.active.to).toBe(1080);
    expect(created.find(o => o.kind === 'text').text).toContain('+80');
  });

  it('超过合并窗口：新建一张卡（旧卡销毁）', () => {
    const { scene, created } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    const first = fx.active.text;
    scene.time.now += 2000;
    fx.show(1050, 1080);
    expect(first.destroyed).toBe(true);
    expect(fx.active.delta).toBe(30);
  });

  it('方向相反不合并（先升后降分开展示）', () => {
    const { scene } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1050);
    scene.time.now += 100;
    fx.show(1050, 1000);
    expect(fx.active.delta).toBe(-50);
  });

  it('自动消失：带延迟的淡出 tween 完成后销毁全部对象', () => {
    const { scene, created, tweens } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1100);
    const fade = tweens.find(t => t.cfg.delay && t.cfg.alpha === 0);
    expect(fade).toBeTruthy();
    expect(fade.cfg.delay).toBeGreaterThan(1000);
    fade.cfg.onComplete();
    expect(fx.active).toBeNull();
    expect(created.every(o => o.destroyed)).toBe(true);
  });

  it('clear() 立即销毁；destroy() 幂等', () => {
    const { scene } = makeScene();
    const fx = new PowerFx(scene);
    fx.show(1000, 1100);
    fx.clear();
    expect(fx.active).toBeNull();
    fx.destroy(); fx.destroy(); // 不抛
  });
});
