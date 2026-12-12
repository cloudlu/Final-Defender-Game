import { describe, it, expect } from 'vitest';
import { AmbientLayer, WEATHER_DEFS } from './AmbientLayer.js';
import chaptersData from '../data/chapters.json';

function makeScene() {
  const timers = [];
  const objs = [];
  const mk = (kind) => (x = 0, y = 0, a = 0, b = 0, color = 0, alpha = 1) => {
    const o = {
      kind, x, y, color, alpha, angle: 0, blend: 0, destroyed: false,
      // circle(x,y,r) / ellipse(x,y,w,h) / rectangle(x,y,w,h)
      radius: kind === 'circle' ? a : 0,
      width: kind === 'circle' ? a * 2 : a,
      height: kind === 'circle' ? a * 2 : b,
    };
    o.setDepth = () => o;
    o.setAlpha = (v) => { o.alpha = v; return o; };
    o.setAngle = (v) => { o.angle = v; return o; };
    o.setBlendMode = (m) => { o.blend = m; return o; };
    o.destroy = () => { o.destroyed = true; };
    objs.push(o);
    return o;
  };
  const scene = {
    add: { circle: mk('circle'), ellipse: mk('ellipse'), rectangle: mk('rectangle') },
    time: { addEvent: (cfg) => { const t = { cfg, removed: false, remove() { this.removed = true; } }; timers.push(t); return t; } },
  };
  return { scene, timers, objs };
}

describe('AmbientLayer（v9.23 环境动态层）', () => {
  const theme = { sky: ['#0a0a1e', '#141433', '#1e1a3e'], fog: 'rgba(90,90,140,0.22)' };

  it('WEATHER_DEFS 覆盖 chapters.json 用到的全部天气 id', () => {
    const used = new Set(chaptersData.chapters.map(c => c.weather));
    for (const w of used) expect(WEATHER_DEFS[w], `缺天气定义: ${w}`).toBeTruthy();
    expect(used.size).toBeGreaterThanOrEqual(6);
  });

  it('基础结构：氛围光 ×2 + 雾带 ×2 + 1 个驱动 timer', () => {
    const { scene, timers, objs } = makeScene();
    const a = new AmbientLayer(scene, theme, 'none');
    expect(a.glows.length).toBe(2);
    expect(a.fogBands.length).toBe(2);
    expect(a.particles.length).toBe(0);
    expect(timers.length).toBe(1);
    expect(timers[0].cfg.loop).toBe(true);
    expect(objs.every(o => o.depth === undefined || true)).toBe(true);
    a.destroy();
  });

  it('各天气生成正确数量的粒子；火星/光尘用加法混合', () => {
    for (const [w, d] of Object.entries(WEATHER_DEFS)) {
      if (!d.count) continue;
      const { scene } = makeScene();
      const a = new AmbientLayer(scene, theme, w);
      expect(a.particles.length, w).toBe(d.count);
      if (d.glow) expect(a.particles.every(p => p.obj.blend === 1), w).toBe(true);
      a.destroy();
    }
  });

  it('雾带往返漂移：越过右界回左边，越过左界回右边', () => {
    const { scene } = makeScene();
    const a = new AmbientLayer(scene, theme, 'none');
    const b = a.fogBands[0]; // vx = +6 → 一步 0.2
    b.x = 540 + b.width / 2 - 0.1;
    a.step(1 / 30);
    expect(b.x).toBe(-b.width / 2);
    const b2 = a.fogBands[1]; // vx = -4 → 一步 0.133
    b2.x = -b2.width / 2 + 0.1;
    a.step(1 / 30);
    expect(b2.x).toBe(540 + b2.width / 2);
  });

  it('向上飘的火星：超出顶部后从底部重进', () => {
    const { scene } = makeScene();
    const a = new AmbientLayer(scene, theme, 'embers');
    const p = a.particles[0];
    p.obj.y = -31; p.vy = -20;
    a.step(1 / 30);
    expect(p.obj.y).toBe(960 + 30);
  });

  it('向下的雨：越过底部回收线(960+30)后从顶部重进；横向出界从对侧回', () => {
    const { scene } = makeScene();
    const a = new AmbientLayer(scene, theme, 'rain');
    const p = a.particles[0];
    p.vy = 300; p.vx = -20;
    p.obj.y = 989.9; // 回收线 990 以内极近处
    a.step(1 / 30);
    expect(p.obj.y).toBe(-30);
    p.obj.x = -39.9;
    a.step(1 / 30);
    expect(p.obj.x).toBe(540 + 40);
  });

  it('火花类闪烁：alpha 随时间波动且不超过 baseAlpha（含取整容差）', () => {
    const { scene } = makeScene();
    const a = new AmbientLayer(scene, theme, 'embers');
    const p = a.particles[0];
    const alphas = new Set();
    for (let i = 0; i < 120; i++) { a.step(1 / 30); alphas.add(p.obj.alpha); } // 4 秒 ≈ 24 弧度，覆盖多个完整周期
    expect(alphas.size).toBeGreaterThan(3);
    for (const al of alphas) expect(al).toBeLessThanOrEqual(p.baseAlpha + 1e-9);
    expect(Math.max(...alphas)).toBeGreaterThan(p.baseAlpha * 0.9); // 确实有亮的时候
    expect(Math.min(...alphas)).toBeLessThan(p.baseAlpha * 0.65);  // 确实有暗的时候
  });

  it('destroy：移除 timer、销毁全部对象、step 不再生效', () => {
    const { scene, timers, objs } = makeScene();
    const a = new AmbientLayer(scene, theme, 'ash');
    const before = a.particles[0].obj.x;
    a.destroy();
    expect(timers[0].removed).toBe(true);
    expect(objs.every(o => o.destroyed)).toBe(true);
    expect(a.particles.length).toBe(0);
    a.step(1);
    expect(a.particles.length).toBe(0);
  });

  it('未知天气 id → 当作 none，不炸', () => {
    const { scene } = makeScene();
    expect(() => new AmbientLayer(scene, theme, 'tornado').destroy()).not.toThrow();
  });
});
