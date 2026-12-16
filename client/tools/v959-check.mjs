// v9.59 实机验证：① 关卡简报改为阻塞弹层（确认前不出怪，确认后立刻弹首次三选一）② 剧情面板可滚动到最后一章
// 用法：node client/tools/v959-check.mjs（需 dev server 在 :30000；输出到 Temp/opencode/）
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
await import('node:fs').then(fs => fs.mkdirSync(outDir, { recursive: true }));
const URL = process.env.URL || 'http://localhost:30000/';

const browser = await chromium.launch({ channel: 'chromium', args: [
  '--use-gl=swiftshader', '--enable-webgl', '--disable-application-cache', '--disk-cache-size=1',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
] });
const context = await browser.newContext({ viewport: { width: 540, height: 960 }, bypassCSP: true });
await context.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
});
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));
page.on('dialog', (d) => d.dismiss().catch(() => {}));

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const g = window.game;
  return g && g.scene.getScene('MenuScene') && g.scene.isActive('MenuScene');
}, null, { timeout: 15000 });
await page.waitForTimeout(800);

// 跳过登录门控（只验证布局/交互，不碰真实存档）
await page.evaluate(async () => {
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.onblur = () => {}; window.onfocus = () => {};
  window.game.hasFocus = true; window.game.loop.focus(); window.game.loop.resume();
  const g = window.game;
  const menu = g.scene.getScene('MenuScene');
  const { loadGameConfigs } = await import('/src/data/loadGameConfigs.js');
  menu.authPanel?.destroy?.();
  menu.playerId = 'v959_check';
  menu.playerSlot = 'v959_check';
  if (!menu.forgeSystem) menu._createAfterAuth(loadGameConfigs());
  menu._remoteLoaded = true;
  menu.dailySystem.save.lastClaimDate = new Date().toISOString().slice(0, 10);
  menu._openDailyPanel = () => {}; // 首次进主菜单会自动弹签到，headlessStep 会触发——直接 stub
});

/** 推进 N 帧（headless：rAF 只有 ~2fps，必须手动驱动模拟） */
const step = async (frames = 4) => page.evaluate((n) => {
  const g = window.game;
  g.loop.sleep();
  const DT = 1000 / 60;
  for (let i = 0; i < n; i++) g.headlessStep(g.loop.now + i * DT, DT);
  g.loop.wake();
  g.loop.step?.(DT);
  g.loop.resume();
}, frames);

const shoot = async (name) => {
  await page.waitForTimeout(350);
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  console.log('shot', file);
};

// ===== ① 剧情面板滚动（20 章 × 56px 远超一屏）=====
await page.evaluate(() => { window.game.scene.getScene('MenuScene')._openStoryPanel(); });
await step(3);
const storyTop = await page.evaluate(() => {
  const m = window.game.scene.getScene('MenuScene');
  const p = m._storyPanel;
  const chapters = p.listLayer.list.filter(o => o.type === 'Text' && /^第\d+章$/.test(o.text));
  return {
    maxScroll: Math.round(p._maxScroll), scrollTop: p.scrollTop,
    viewTop: p.viewTop, viewBottom: p.viewBottom,
    rows: chapters.length, listY: Math.round(p.listLayer.y),
    firstY: Math.round(chapters[0].y + p.listLayer.y),
    lastY: Math.round(chapters[chapters.length - 1].y + p.listLayer.y),
    thumb: p.scrollThumb ? Math.round(p.scrollThumb.y) : null,
    thumbH: p.scrollThumb ? Math.round(p.scrollThumb.height) : null,
    trackTop: p.scrollTrack ? Math.round(p.scrollTrack.y - p.scrollTrack.height / 2) : null,
    trackBottom: p.scrollTrack ? Math.round(p.scrollTrack.y + p.scrollTrack.height / 2) : null,
    hint: p.hintText?.text,
  };
});
console.log('storyTop', JSON.stringify(storyTop));
await shoot('v959-story-top.png');

// 滚轮滚到底（真实 wheel 事件走 Phaser input，不是直接调方法）
const canvasBox = await page.evaluate(() => {
  const c = document.querySelector('canvas');
  const r = c.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});
await page.mouse.move(canvasBox.x + canvasBox.w / 2, canvasBox.y + canvasBox.h / 2);
for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 120);
await page.waitForTimeout(150);
await step(3);
const storyBottom = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._storyPanel;
  const chapters = p.listLayer.list.filter(o => o.type === 'Text' && /^第\d+章$/.test(o.text));
  const last = chapters[chapters.length - 1];
  return {
    maxScroll: Math.round(p._maxScroll), scrollTop: Math.round(p.scrollTop),
    lastY: Math.round(last.y + p.listLayer.y),
    lastText: last.text,
    visible: last.y + p.listLayer.y >= p.viewTop && last.y + p.listLayer.y <= p.viewBottom,
    thumb: p.scrollThumb ? Math.round(p.scrollThumb.y) : null,
  };
});
console.log('storyBottom', JSON.stringify(storyBottom));
await shoot('v959-story-bottom.png');

// v9.60：真实鼠标拖滚动条拇指（此前滚动条画错位置且不可拖）
await page.evaluate(() => { window.game.scene.getScene('MenuScene')._storyPanel._setScroll(0); });
await step(2);
const thumbBox = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._storyPanel;
  return { x: p._barX, y: p.scrollThumb.y };
});
await page.mouse.move(canvasBox.x + (thumbBox.x / 540) * canvasBox.w, canvasBox.y + (thumbBox.y / 960) * canvasBox.h);
await page.mouse.down();
await page.mouse.move(
  canvasBox.x + (thumbBox.x / 540) * canvasBox.w,
  canvasBox.y + ((thumbBox.y + 90) / 960) * canvasBox.h,
  { steps: 8 },
);
await page.mouse.up();
await page.waitForTimeout(150);
const storyDrag = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._storyPanel;
  return { open: !!p.container, scrollTop: Math.round(p.scrollTop), thumb: Math.round(p.scrollThumb.y) };
});
console.log('storyDrag', JSON.stringify(storyDrag));

// 展开最后一章正文：拖动不误触、点击才展开
const storyExpand = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._storyPanel;
  const before = p._maxScroll;
  p._toggle(p.log.entries().length - 1);
  const after = Math.round(p._maxScroll);
  const expanded = p._expanded;
  p._toggle(p.log.entries().length - 1);
  return { before: Math.round(before), after, expanded, backTo: Math.round(p._maxScroll) };
});
console.log('storyExpand', JSON.stringify(storyExpand));

// 关闭面板（点空白处）
await page.evaluate(() => { window.game.scene.getScene('MenuScene')._storyPanel.close(); });

// ===== ② 关卡简报阻塞 =====
await page.evaluate(() => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-20');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 'v959_check');
  g.registry.set('playerId', 'v959_check');
  g.registry.set('globalSave', { levels: {} });
  g.registry.set('levelProgress', { cleared: { 'S1-19': true } });
  const menu = g.scene.getScene('MenuScene');
  menu._storyPanel?.close();
  menu.scene.stop();
  menu.scene.start('GameScene');
});
await page.waitForTimeout(1200);
await step(3);

const briefOpen = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  const c = gs.briefingContainer;
  const panel = c?.list.find(o => o.type === 'Rectangle' && o.width === 500);
  const title = c?.list.find(o => o.type === 'Text' && /第\s*\d+\s*章/.test(o.text));
  const start = gs._briefingStartBtn;
  const exit = gs._briefingExitBtn;
  return {
    briefingOpen: gs._briefingOpen,
    overlayVisible: gs._anyOverlayVisible(),
    countdown: gs.state.waveCountdown,
    enemies: gs.state.enemies.length,
    pendingLevelUp: gs.state.pendingLevelUp,
    upgradeVisible: gs.upgradeOverlay.isVisible(),
    panel: panel ? { y: Math.round(panel.y), h: Math.round(panel.height) } : null,
    title: title?.text,
    btn: start ? { x: Math.round(start.x), y: Math.round(start.y), w: start.width, h: start.height } : null,
    exitBtn: exit ? { x: Math.round(exit.x), y: Math.round(exit.y), w: exit.width, h: exit.height } : null,
  };
});
console.log('briefOpen', JSON.stringify(briefOpen));
await shoot('v959-brief-modal.png');

// 2 秒游戏时间：暂停时倒计时/出怪必须不动
await step(120);
const briefPaused = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return { briefingOpen: gs._briefingOpen, countdown: gs.state.waveCountdown, enemies: gs.state.enemies.length, wave: gs.state.waveManager.currentWave };
});
console.log('after2s', JSON.stringify(briefPaused));

// 真实鼠标点"开始战斗"（canvas 540×960 等比映射）
const clickAt = async (wx, wy) => {
  await page.mouse.click(canvasBox.x + (wx / 540) * canvasBox.w, canvasBox.y + (wy / 960) * canvasBox.h);
};
await clickAt(briefOpen.btn.x, briefOpen.btn.y);
await page.waitForTimeout(300);
await step(6);
const afterConfirm = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return {
    briefingOpen: gs._briefingOpen, container: gs.briefingContainer,
    pendingLevelUp: gs.state.pendingLevelUp,
    upgradeVisible: gs.upgradeOverlay.isVisible(),
    countdown: gs.state.waveCountdown,
  };
});
console.log('afterConfirm', JSON.stringify(afterConfirm));
await shoot('v959-after-confirm.png');

// ===== ③ 简报"退出战斗"：直接回主菜单，不进战斗 =====
await page.evaluate(() => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-20');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 'v959_check');
  g.registry.set('playerId', 'v959_check');
  g.registry.set('globalSave', { levels: {} });
  g.registry.set('levelProgress', { cleared: { 'S1-19': true } });
  g.scene.getScene('GameScene').scene.restart();
});
await page.waitForTimeout(1000);
await step(3);
const exitBox = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return {
    openBeforeClick: gs._briefingOpen,
    btn: gs._briefingExitBtn ? { x: Math.round(gs._briefingExitBtn.x), y: Math.round(gs._briefingExitBtn.y) } : null,
  };
});
if (exitBox.btn) await clickAt(exitBox.btn.x, exitBox.btn.y);
await page.waitForTimeout(1500);
const afterExit = await page.evaluate(() => ({
  menuActive: window.game.scene.isActive('MenuScene'),
  gameActive: window.game.scene.isActive('GameScene'),
}));
console.log('afterExit', JSON.stringify({ ...exitBox, ...afterExit }));
await shoot('v959-exit.png');

console.log('errors', errors.length, JSON.stringify(errors.slice(0, 10)));
await browser.close();
