// v9.51 章节主题 实机验证：8 套 Q 版主题各开一页直达 GameScene 截背景图 + 收集 console error
// 用法：node client/tools/bg-themes-check.mjs   （需 dev server 在 :30000；VISUAL_OUT 指定输出目录）
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
fs.mkdirSync(outDir, { recursive: true });
const URL = process.env.URL || 'http://localhost:30000/';
// 每套主题取一章。章节按全局 stage 划分：第 N 章 = stage (N-1)×10+1（见 ChapterManager.chapterOfStage）
const SAMPLES = [
  ['meadow', 1], ['toxic', 3], ['fire', 7], ['storm', 5],
  ['ruin', 8], ['void', 9], ['bloom', 13], ['valley', 14],
];
const levelIdOf = (chapterId) => {
  const stage = (chapterId - 1) * 10 + 1;
  return `S${Math.floor((stage - 1) / 50) + 1}-${String((stage - 1) % 50 + 1).padStart(2, '0')}`;
};
const ALL_LEVELS = Array.from({ length: 200 }, (_, i) => `S${Math.floor(i / 50) + 1}-${String(i % 50 + 1).padStart(2, '0')}`);

const browser = await chromium.launch({ channel: 'chromium', args: [
  '--use-gl=swiftshader', '--enable-webgl', '--disable-application-cache', '--disk-cache-size=1',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
] });
const context = await browser.newContext({ viewport: { width: 540, height: 960 }, bypassCSP: true });
await context.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
});
await context.route('**/*', (route) => {
  const headers = { ...route.request().headers(), 'cache-control': 'no-cache', pragma: 'no-cache' };
  route.continue({ headers });
});
const errors = [];
let failed = 0;

for (const [themeName, chapterId] of SAMPLES) {
  const levelId = levelIdOf(chapterId);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[ch${chapterId} error] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[ch${chapterId} pageerror] ${e.message}\n${e.stack || ''}`));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const g = window.game;
    return g && g.scene.getScene('MenuScene') && g.scene.isActive('MenuScene');
  }, null, { timeout: 15000 });
  await page.waitForTimeout(600);

  await page.evaluate(({ levelId, allLevels }) => {
    const g = window.game;
    g.registry.set('selectedLevel', levelId);
    g.registry.set('eliteMode', false);
    g.registry.set('endlessMode', false);
    g.registry.set('playerSlot', 1);
    g.registry.set('playerId', 'visual_check');
    // 全部 200 关标记已通关：绕过 unlockAfter 链（关卡进度读 registry.levelProgress，见 GameScene._loadLevelSave）
    g.registry.set('levelProgress', { cleared: Object.fromEntries(allLevels.map(id => [id, true])) });
    g.registry.set('globalSave', { levels: {} });
    const menu = g.scene.getScene('MenuScene');
    menu.scene.stop();
    menu.scene.start('GameScene');
    document.querySelectorAll('body > input').forEach(el => el.remove());
    window.onblur = () => {};
    window.onfocus = () => {};
    g.hasFocus = true;
    g.loop.focus();
    g.loop.resume();
  }, { levelId, allLevels: ALL_LEVELS });

  try {
    await page.waitForFunction(() => {
      const g = window.game;
      const gs = g.scene.getScene('GameScene');
      return gs && g.scene.isActive('GameScene') && gs.world;
    }, null, { timeout: 8000 });
  } catch (e) {
    failed++;
    console.log(`ch${chapterId} ${themeName} ${levelId} FAILED: ${e.message.split('\n')[0]}`);
    errors.slice(0, 6).forEach(er => console.log(er));
    await page.screenshot({ path: path.join(outDir, `bgtheme-${String(chapterId).padStart(2, '0')}-FAILED.png`) });
    await page.close();
    continue;
  }
  // headless 下 rAF 只有 ~2fps，Phaser smoothDelta 把真实 delta 替换成 16ms → 游戏时间几乎冻结（简报不淡出）。
  // 同 visual-check.mjs：冻结真实循环，headlessStep 以固定 16.67ms 推进 N 帧（跳过渲染），tween 手动 step
  // （TweenManager.getDelta 基于 Date.now，模拟跑得快时几乎不动；Tween.update 的 delta 单位是毫秒）
  const advanced = await page.evaluate(() => {
    const g = window.game;
    g.loop.sleep();
    window.__simT = g.loop.now;
    const DT = 1000 / 60;
    const manualTweenStep = (tm, dt) => {
      if (tm.processing) return;
      const list = tm.tweens;
      const toDestroy = [];
      tm.processing = true;
      try {
        for (let i = 0; i < list.length; i++) if (list[i].update(dt)) toDestroy.push(list[i]);
      } finally { tm.processing = false; }
      for (const tw of toDestroy) {
        const idx = list.indexOf(tw);
        if (idx > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(idx, 1); tw.destroy(); }
      }
    };
    const scenes = g.scene.getScenes(true);
    for (const s of scenes) if (s.tweens) s.tweens.paused = true;
    const FRAMES = 60 * 4; // 4 秒游戏时间：简报 2.8s 淡出 + 倒计时走一段（第一波敌人还没出来，背景干净）
    // 开局送经验会立刻弹升级三选一（打断 GameScene.update）——每 30 帧自动点第一张卡（同 visual-check.mjs）
    const autoPick = () => {
      const gs = g.scene.getScene('GameScene');
      const ov = gs.upgradeOverlay;
      if (!ov || !ov.isVisible()) return;
      const card = ov.cardsLayer.list.find(o => o.type === 'Rectangle' && o.input);
      if (card) card.emit('pointerdown', { event: { stopPropagation() {} } });
    };
    for (let i = 0; i < FRAMES; i++) {
      window.__simT += DT;
      for (const s of scenes) if (s.tweens) manualTweenStep(s.tweens, DT);
      g.headlessStep(window.__simT, DT);
      if (i % 30 === 29) autoPick();
    }
    g.step(window.__simT, DT);
    const gs = g.scene.getScene('GameScene');
    return { countdown: +gs.state.waveCountdown.toFixed(2), enemies: gs.state.enemies.filter(e => e.alive).length };
  });
  console.log(`  sim 4s → countdown ${advanced.countdown}, enemies ${advanced.enemies}`);
  await page.waitForTimeout(300); // 让 WebGL 把最后一帧画出来
  const file = path.join(outDir, `bgtheme-${String(chapterId).padStart(2, '0')}-${themeName}.png`);
  await page.screenshot({ path: file });
  console.log(`ch${chapterId} ${themeName} ${levelId} -> ${path.basename(file)}`);
  await page.close();
}

console.log('errors:', errors.length);
errors.slice(0, 6).forEach(e => console.log(e));
await browser.close();
process.exit(errors.length || failed ? 1 : 0);
