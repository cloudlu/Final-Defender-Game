import { describe, it, expect, vi } from 'vitest';
import { EffectsLayer, cssToHex, BLEND_ADD } from './EffectsLayer.js';
import { FONT_ROUND } from './FontKit.js';

/** 最小 mock scene：记录 add 的对象与 tween/time 事件；支持手动触发 tween onComplete 和 delayedCall */
function makeScene() {
  const tweens = [], timers = [], objs = [], shakes = [];
  const mk = () => {
    const o = { x: 0, y: 0, scaleX: 1, scaleY: 1, alpha: 1, angle: 0, radius: 5, destroyed: false, active: true, blend: 0, list: [] };
    for (const m of ['setDepth', 'setAlpha', 'setAngle', 'setScale', 'setOrigin', 'setPosition', 'setStrokeStyle', 'setFillStyle', 'setSize', 'setVisible', 'disableInteractive']) {
      o[m] = (...a) => {
        if (m === 'setAlpha') o.alpha = a[0];
        if (m === 'setAngle') o.angle = a[0];
        if (m === 'setScale') { o.scaleX = a[0]; o.scaleY = a[1] ?? a[0]; }
        if (m === 'setPosition') { o.x = a[0]; o.y = a[1]; }
        if (m === 'setSize') { o.width = a[0]; o.height = a[1]; }
        return o;
      };
    }
    o.setBlendMode = (m) => { o.blend = m; return o; };
    o.add = (c) => { o.list.push(c); c.__inContainer = true; return o; }; // 子对象随容器销毁
    o.destroy = () => { o.destroyed = true; o.active = false; };
    objs.push(o);
    return o;
  };
  const mkGraphics = () => {
    const o = mk();
    for (const m of ['fillStyle', 'lineStyle', 'fillCircle', 'strokeCircle', 'lineBetween', 'beginPath', 'moveTo', 'lineTo', 'strokePath', 'fillRect', 'clear']) o[m] = () => o;
    return o;
  };
  const scene = {
    add: {
      circle: mk, ellipse: mk, rectangle: mk, triangle: mk, line: mk, arc: mk,
      // container 支持可选 children 数组（v9.49 badge 打包用法：add.container(0, 0, [bg, text])）
      container: (x, y, children) => { const o = mk(); o.x = x; o.y = y; if (Array.isArray(children)) for (const c of children) o.add(c); return o; },
      star: mk,
      text: (x, y, str, style) => { const o = mk(); o.x = x; o.y = y; o.text = str; o.style = style; return o; },
      graphics: mkGraphics,
    },
    cameras: { main: { shake: (d, i) => shakes.push({ d, i }), flash() {} } },
    tweens: { add: (cfg) => { tweens.push(cfg); return {}; } },
    time: {
      addEvent: (cfg) => { const t = { cfg, removed: false, fn: cfg.callback, remove() { this.removed = true; } }; timers.push(t); return t; },
      delayedCall: (ms, fn) => { const t = { ms, fn, removed: false, remove() { this.removed = true; } }; timers.push(t); return t; },
    },
  };
  const flushTweens = () => { for (const t of tweens) t.onComplete?.(); };
  const fireTimers = (pred = () => true) => { for (const t of timers) if (!t.removed && pred(t)) t.fn?.(); };
  return { scene, tweens, timers, objs, shakes, flushTweens, fireTimers };
}

describe('EffectsLayer v9.23 打击感强化', () => {
  it('cssToHex / BLEND_ADD 常量', () => {
    expect(cssToHex('#ff6644')).toBe(0xff6644);
    expect(cssToHex('bad')).toBe(0xffffff);
    expect(cssToHex(null)).toBe(0xffffff);
    expect(BLEND_ADD).toBe(1); // Phaser BlendModes.ADD
  });

  it('explosion：中心闪光+光晕+双冲击波+碎屑+烟团，含震屏；全部可销毁', () => {
    const { scene, objs, shakes, flushTweens } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.explosion(270, 480, 100, 0xff8800, 1);
    const created = objs.length;
    // 2(闪光/光晕) + 2(冲击波) + 14(碎屑) + 4(烟团) = 22
    expect(created).toBe(22);
    expect(shakes.length).toBe(1);
    expect(shakes[0].i).toBeGreaterThan(0.004); // power=1 → 0.008
    expect(objs.filter(o => o.blend === BLEND_ADD).length).toBeGreaterThan(5); // 闪光/光晕/火色碎屑用加法混合
    flushTweens();
    expect(objs.every(o => o.destroyed)).toBe(true);
  });

  it('explosion power 缩放粒子数与震屏强度', () => {
    const a = makeScene(); new EffectsLayer(a.scene).explosion(0, 0, 50, 0xff0000, 0.5);
    const b = makeScene(); new EffectsLayer(b.scene).explosion(0, 0, 50, 0xff0000, 1.5);
    expect(a.objs.length).toBeLessThan(b.objs.length);
    expect(b.shakes[0].i).toBeGreaterThan(a.shakes[0].i);
  });

  it('hitImpact：普通命中无震屏无冲击波；暴击有冲击波+震屏', () => {
    const a = makeScene(); const fxa = new EffectsLayer(a.scene);
    fxa.hitImpact(10, 10, 0xffffff, false);
    expect(a.shakes.length).toBe(0);
    const b = makeScene(); const fxb = new EffectsLayer(b.scene);
    fxb.hitImpact(10, 10, 0xffff00, true);
    expect(b.shakes.length).toBe(1);
    expect(b.objs.length).toBeGreaterThan(a.objs.length); // 多了冲击波环
  });

  it('hitSparks：支持 colorOverride 与 count', () => {
    const { scene, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.hitSparks(0, 0, null, 0xff0000, 7);
    expect(objs.length).toBe(7);
  });

  // ---- v9.48 飘字增强 ----
  it('floatingText：旧 4 参数调用完全兼容（无偏移、0.6s、不弹跳）', () => {
    const { scene, tweens, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.floatingText(100, 200, '123', '#ffffff', 10);
    const t = objs[0];
    expect(t.x).toBe(100); expect(t.y).toBe(200);
    expect(t.scaleX).toBe(1);
    expect(tweens.length).toBe(0); // 不弹跳就不建 tween
    fx.update(0.6);
    expect(t.destroyed).toBe(true);
  });

  it('floatingText pop：初始 1.8 倍并建回落 tween', () => {
    const { scene, tweens, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.floatingText(100, 200, '999', '#ff5544', 18, { pop: true });
    const t = objs[0];
    expect(t.scaleX).toBe(1.8); expect(t.scaleY).toBe(1.8);
    expect(tweens.length).toBe(1);
    expect(tweens[0].scaleX).toBe(1);
    expect(tweens[0].ease).toBe('Back.Out');
  });

  it('floatingText jitter：水平偏移在 ±jitter 内，垂直在 ±jitter/2 内', () => {
    for (let i = 0; i < 30; i++) {
      const { scene, objs } = makeScene();
      new EffectsLayer(scene).floatingText(100, 200, '5', '#fff', 13, { jitter: 10 });
      const t = objs[0];
      expect(Math.abs(t.x - 100)).toBeLessThanOrEqual(10);
      expect(Math.abs(t.y - 200)).toBeLessThanOrEqual(5);
    }
  });

  it('floatingText duration：自定义停留时长，淡出按 duration 归一', () => {
    const { scene, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.floatingText(100, 200, '7', '#fff', 13, { duration: 0.9 });
    fx.update(0.45); // 过了一半
    expect(objs[0].alpha).toBeCloseTo(0.5, 2);
    expect(objs[0].destroyed).toBe(false);
    fx.update(0.45);
    expect(objs[0].destroyed).toBe(true);
  });

  // ---- v9.49 Q 版强反馈 ----
  it('floatingText badge：用 container 打包（底+字），root 位置正确，字体为 FONT_ROUND', () => {
    const { scene, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.floatingText(100, 200, '999', '#ff5a5a', 26, { badge: true, pop: true, popScale: 2.4 });
    const root = fx.floatingTexts[0].text;
    expect(root.list.length).toBe(2); // bg + text
    expect(root.x).toBe(100); expect(root.y).toBe(200);
    expect(root.scaleX).toBe(2.4);
    const txt = root.list[1];
    expect(txt.style.fontFamily).toBe(FONT_ROUND);
    expect(txt.style.strokeThickness).toBe(4); // pop 时描边加粗
    // 子对象坐标归零（相对 container）
    expect(txt.x).toBe(0); expect(root.list[0].x).toBe(0);
  });

  it('floatingText 无 badge：单文本直接挂场景，仍是 FONT_ROUND（旧调用也吃到圆润字体）', () => {
    const { scene, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.floatingText(100, 200, '123', '#fff', 10);
    expect(objs.length).toBe(1);
    expect(fx.floatingTexts[0].text).toBe(objs[0]);
    expect(objs[0].style.fontFamily).toBe(FONT_ROUND);
  });

  it('floatingText rise：自定义上飘速度（致死 70 比默认 28 快）', () => {
    const a = makeScene(); const fa = new EffectsLayer(a.scene);
    fa.floatingText(100, 200, '5', '#fff', 16);
    const b = makeScene(); const fb = new EffectsLayer(b.scene);
    fb.floatingText(100, 200, '5', '#fff', 26, { rise: 70 });
    fa.update(0.1); fb.update(0.1);
    expect(200 - fa.floatingTexts[0].text.y).toBeCloseTo(2.8, 3);
    expect(200 - fb.floatingTexts[0].text.y).toBeCloseTo(7, 3);
  });

  // ---- v9.50 出场预警 ----
  it('spawnWarn burrow/summon/airdrop：各建一个扩圈 tween（radius 4→26），summon 额外有 ⚠ 图标 + 第二圈', () => {
    for (const kind of ['burrow', 'summon', 'airdrop']) {
      const { scene, tweens, objs } = makeScene();
      const fx = new EffectsLayer(scene);
      fx.spawnWarn(100, 200, kind, 600);
      const ringTweens = tweens.filter(t => t.r === 26);
      expect(ringTweens.length, kind).toBe(1);
      expect(ringTweens[0].duration).toBe(600);
      expect(ringTweens[0].targets.r).toBe(4); // 从 4 起扩（proxy 对象，真机用 setRadius 重绘）
      if (kind === 'summon') {
        expect(tweens.length).toBe(3); // 主圈 + ⚠ 脉冲 + 第二圈
        expect(objs.some(o => o.text === '⚠')).toBe(true);
      } else if (kind === 'burrow') {
        expect(tweens.length).toBe(2); // 扩圈 + 中心土包
      } else {
        expect(tweens.length).toBe(1); // airdrop 只有落点圈
      }
    }
  });

  it('spawnWarn side：不建圈，建边缘光带 + 箭头（文字），随 tween 淡出', () => {
    const { scene, tweens, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.spawnWarn(100, 200, 'side', 700, true);
    expect(tweens.some(t => t.r)).toBe(false);
    const arrow = objs.find(o => o.text === '▶');
    expect(arrow).toBeTruthy();
    expect(tweens[0].targets).toContain(arrow);
    expect(tweens[0].duration).toBe(700);
  });

  it('fireZone：持续生成火苗，stop() 后停止并清理', () => {
    const { scene, timers, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    const stop = fx.fireZone(100, 100, 50, 2, 0xff6a1a);
    expect(objs.length).toBe(6); // 开局一波
    const loop = timers.find(t => t.cfg?.loop);
    expect(loop).toBeTruthy();
    const before = objs.length;
    loop.fn(); loop.fn();
    expect(objs.length).toBe(before + 2);
    stop();
    expect(loop.removed).toBe(true);
    expect(objs.filter(o => !o.destroyed).length).toBe(0);
  });

  it('frostZone：结霜图形 + 冰晶 timer；duration 后停止', () => {
    const { scene, timers, objs } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.frostZone(100, 100, 50, 1, 0x9fe0ff);
    const loop = timers.find(t => t.cfg?.loop);
    expect(loop).toBeTruthy();
    expect(objs.length).toBe(1); // 结霜 graphics
    loop.fn();
    expect(objs.length).toBe(2); // + 1 颗冰晶
    const stopT = timers.find(t => t.ms === 1000);
    expect(stopT).toBeTruthy();
    stopT.fn();
    expect(loop.removed).toBe(true);
  });

  it('lightningBeam：双层锯齿电弧 + 8 火花 + 震屏', () => {
    const { scene, objs, shakes, flushTweens } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.lightningBeam(270, 800, 0, -1, 0xffff44, 900);
    // 2 graphics + 8 sparks
    expect(objs.length).toBe(10);
    expect(shakes.length).toBe(1);
    flushTweens();
    expect(objs.every(o => o.destroyed)).toBe(true);
  });

  it('warningCircle：内圈收缩、刻度旋转、到时触发回调并清理', () => {
    const { scene, timers, objs, flushTweens } = makeScene();
    const fx = new EffectsLayer(scene);
    const cb = vi.fn();
    fx.warningCircle(100, 100, 60, 350, 0xff4444, cb);
    const fire = timers.find(t => t.ms === 350);
    expect(fire).toBeTruthy();
    expect(cb).not.toHaveBeenCalled();
    fire.fn();
    expect(cb).toHaveBeenCalledTimes(1);
    flushTweens();
    // 容器销毁时子对象随之销毁（真实 Phaser 行为）：mock 里容器 8 个刻度子对象不计入残留
    const leftover = objs.filter(o => !o.destroyed && !o.__inContainer);
    expect(leftover.length).toBe(0);
  });

  it('warnBanner：顶部横幅（背景+线+文字），无效颜色回退白色', () => {
    const { scene, flushTweens } = makeScene();
    const fx = new EffectsLayer(scene);
    expect(() => fx.warnBanner('⚠ 测试', '#ff6644', 500)).not.toThrow();
    expect(() => fx.warnBanner('⚠ 测试', 'not-a-color', 500)).not.toThrow();
    flushTweens();
  });

  it('frostBurst：闪光+冲击环+12 冰晶+震屏', () => {
    const { scene, objs, shakes, flushTweens } = makeScene();
    const fx = new EffectsLayer(scene);
    fx.frostBurst(100, 100, 60);
    expect(objs.length).toBe(14);
    expect(shakes.length).toBe(1);
    flushTweens();
    expect(objs.every(o => o.destroyed)).toBe(true);
  });
});
