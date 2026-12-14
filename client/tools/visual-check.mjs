// v9.49 Q 版化 实机验证：起 headless 浏览器 → 直达 GameScene → 跑 12 秒 → 收集 console error + 截图
// 用法：node client/tools/visual-check.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
await import('node:fs').then(fs => fs.mkdirSync(outDir, { recursive: true }));
const URL = process.env.URL || 'http://localhost:30000/';

// channel:'chromium' → 用完整 chromium-1259 包的新 headless 模式（不依赖单独下载的 chromium_headless_shell）
const browser = await chromium.launch({ channel: 'chromium', args: [
  '--use-gl=swiftshader', '--enable-webgl', '--disable-application-cache', '--disk-cache-size=1',
  // headless 下 rAF 被节流到 ~2fps（7.5s 只跑 15 帧，倒计时冻结）——禁掉后台节流，让游戏按真实时间跑
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
] });
const context = await browser.newContext({ viewport: { width: 540, height: 960 }, bypassCSP: true });
// 强制页面"可见"：Phaser VisibilityHandler 看 document.hidden，headless 有时报 hidden
await context.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
});
await context.route('**/*', (route) => {
  const headers = { ...route.request().headers(), 'cache-control': 'no-cache', pragma: 'no-cache' };
  route.continue({ headers });
});
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

await page.goto(URL, { waitUntil: 'networkidle' });

// 等 MenuScene 启动（BootScene 先 preload 资源），最多 15 秒
await page.waitForFunction(() => {
  const g = window.game;
  return g && g.scene.getScene('MenuScene') && g.scene.isActive('MenuScene');
}, null, { timeout: 15000 });
await page.waitForTimeout(800);

// 直达 GameScene（跳过登录）：塞一个空骨架 globalSave，create() 会自动补齐子结构
await page.evaluate(() => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-01');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 1);
  g.registry.set('playerId', 'visual_check');
  g.registry.set('globalSave', { levels: {} });
  const menu = g.scene.getScene('MenuScene');
  menu.scene.stop();
  menu.scene.start('GameScene');
  // 脚本跳过了登录：AuthPanel 的 DOM 输入框（z-index:950）还挂在 document 上（正常流程登录成功会 onClose 清掉），手动移除
  document.querySelectorAll('body > input').forEach(el => el.remove());
  // headless 页面没有焦点：Phaser VisibilityHandler 在 window.onblur 时调 game.loop.blur() 暂停循环
  // （倒计时/简报全冻）。脚本里覆盖掉 blur 处理并恢复焦点态（真实玩家浏览器有焦点，不受影响）
  window.onblur = () => {};
  window.onfocus = () => {};
  g.hasFocus = true;
  g.loop.focus();
  g.loop.resume();
});

await page.waitForTimeout(1500);
const probe = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return { frames: window.game.loop.frame, countdown: gs?.state?.waveCountdown ?? null };
});
console.log('probe@1.5s', JSON.stringify(probe));

// headless 下 rAF 只有 ~2fps，真实 delta（~500ms）> TimeStep._min（1000/minFps）时会被 smoothDelta 替换成
// 上一帧的 16ms —— 游戏时间每帧只走 16ms，7.5s 真实时间只推进 0.25s 游戏时间（倒计时冻结的根因）。
// 解法：冻结真实循环，用 game.headlessStep（完整模拟：事件/补间/场景 update，但跳过 WebGL 渲染——swiftshader
// 每帧渲染 100ms+，540 帧要跑 1 分钟）以固定 16.67ms 推进 N 帧，最后用真实 step 渲染一帧
const picks = await page.evaluate(() => {
  const g = window.game;
  g.loop.sleep(); // 停 rAF 驱动
  window.__simT = g.loop.now;
  const DT = 1000 / 60;
  // TweenManager.getDelta 是基于 Date.now() 的 240Hz 固定步长累加器——模拟跑得比真实时间快几百倍，
  // tween 几乎不动（简报 2.8s 淡出永远到不了；回拨 prevTime 也只到 1/5）。彻底绕开：模拟期间暂停
  // TweenManager 自动更新，每帧用固定 DT 手动跑 TweenManager.step 的核心循环（Tween.update 是纯 delta 驱动）
  const manualTweenStep = (tm, dt) => {
    if (tm.processing) return;
    const list = tm.tweens;
    const toDestroy = [];
    tm.processing = true;
    try {
      for (let i = 0; i < list.length; i++) {
        if (list[i].update(dt)) toDestroy.push(list[i]);
      }
    } finally { tm.processing = false; }
    for (const tw of toDestroy) {
      const idx = list.indexOf(tw);
      if (idx > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(idx, 1); tw.destroy(); }
    }
  };
  window.__advance = (frames) => {
    const scenes = g.scene.getScenes(true);
    for (const s of scenes) if (s.tweens) s.tweens.paused = true;
    for (let i = 0; i < frames; i++) {
      window.__simT += DT;
      for (const s of scenes) if (s.tweens) manualTweenStep(s.tweens, DT); // Tween.update 的 delta 单位是毫秒
      g.headlessStep(window.__simT, DT);
    }
    g.step(window.__simT, DT); // 渲染最后一帧
  };
  // 升级三选一会打断 update（GameScene.update 直接 return），headless 没人点 → 永远卡住。
  // 自动选第一张卡：模拟真实点击链（hide + onPick）
  window.__autoPick = () => {
    const gs = g.scene.getScene('GameScene');
    const ov = gs.upgradeOverlay;
    if (!ov.isVisible()) return 0;
    const card = ov.cardsLayer.list.find(o => o.type === 'Rectangle' && o.input);
    if (!card) return 0;
    card.emit('pointerdown', { event: { stopPropagation() {} } });
    return 1;
  };
  // 分段推进：每 30 帧检查一次升级面板
  window.__advanceWithPicks = (frames) => {
    let picks = 0;
    for (let done = 0; done < frames; done += 30) {
      window.__advance(Math.min(30, frames - done));
      picks += window.__autoPick();
    }
    return picks;
  };
  const picks = window.__advanceWithPicks(60 * 11); // 11 秒游戏时间：简报淡出 + 开局倒计时 + 第一波出来走一段有命中
  return picks;
});
console.log('autoPicks:', picks);
const probe2 = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  const s = gs.state;
  return { enemies: s.enemies.filter(e => e.alive).length, countdown: +s.waveCountdown.toFixed(2), pendingLevelUp: s.pendingLevelUp, gameOver: s.gameOver };
});
console.log('probe@+11s(sim)', JSON.stringify(probe2));
await page.waitForTimeout(300); // 让 WebGL 把最后一帧画出来
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-1.png') });

// 手动触发一击致死 + 暴击：直接调 effects.floatingText 三种样式各一次（保证截图里有飘字）
await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  gs.effects.floatingText(270, 400, '128', '#ffffff', 16, { badge: true, jitter: 0 });
  gs.effects.floatingText(270, 460, '356', '#ffe14d', 22, { badge: true, pop: true, popScale: 1.9, badgeColor: 0x3a2a00 });
  gs.effects.floatingText(270, 530, '1024', '#ff5a5a', 26, { badge: true, pop: true, popScale: 2.4, badgeColor: 0x3a0a0a, rise: 0 });
  window.__advance(6); // 飘字 pop 放大到位
});
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-2-dmg.png') });

// 再推进 2 秒让敌人往前走一段，截敌人特写（循环已 sleep，画面自然定住）
await page.evaluate(() => window.__advance(60 * 2));
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-3-enemies.png') });

await browser.close();

const real = errors.filter(e => !/favicon|DevTools|\[vi\]|GL Driver|ReadPixels|404 \(Not Found\)/.test(e));
console.log(`errors: ${real.length}`);
for (const e of real.slice(0, 20)) console.log(e);
console.log('screenshots →', outDir);
process.exit(real.length ? 1 : 0);
