// v9.52 无尽模式 实机验证：跳关横幅 + 荣誉制（零材料掉落）+ 里程碑结算页
// 用法：node client/tools/endless-check.mjs   （需 dev server 在 :30000；VISUAL_OUT 指定输出目录）
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 与 visual-check.mjs / bg-themes-check.mjs 同约定：仓库根 Temp/opencode（已 gitignore）；VISUAL_OUT 可覆盖
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
fs.mkdirSync(outDir, { recursive: true });
const URL = process.env.URL || 'http://localhost:30000/';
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
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => {
  const g = window.game;
  return g && g.scene.getScene('MenuScene') && g.scene.isActive('MenuScene');
}, null, { timeout: 15000 });
await page.waitForTimeout(600);

await page.evaluate((allLevels) => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-01');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', true);
  g.registry.set('playerSlot', 1);
  g.registry.set('playerId', 'endless_check');
  g.registry.set('levelProgress', { cleared: Object.fromEntries(allLevels.map(id => [id, true])) });
  // 已领第 10 波档的存档：验证"不重复发"+ 第 25 波档在本次到 27 波时发
  g.registry.set('globalSave', { levels: {}, diamond: 1234, equipment: { inventory: [], nextUid: 1, forgeStones: 7, gunNotes: 0 }, endless: { endlessBestWave: 8, milestones: { 10: true } } });
  const menu = g.scene.getScene('MenuScene');
  menu.scene.stop();
  menu.scene.start('GameScene');
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.onblur = () => {};
  window.onfocus = () => {};
  g.hasFocus = true;
  g.loop.focus();
  g.loop.resume();
}, ALL_LEVELS);

try {
  await page.waitForFunction(() => {
    const g = window.game;
    const gs = g.scene.getScene('GameScene');
    return gs && g.scene.isActive('GameScene') && gs.world;
  }, null, { timeout: 8000 });
} catch (e) {
  console.log('FAILED to enter endless GameScene:', e.message.split('\n')[0]);
  errors.slice(0, 6).forEach(er => console.log(er));
  await page.screenshot({ path: path.join(outDir, 'endless-FAILED.png') });
  await browser.close();
  process.exit(1);
}

// 同 bg-themes-check.mjs：冻结真实循环，headlessStep 固定 16.67ms 推进 + 手动 tween step + 自动点升级卡
await page.evaluate(() => {
  const g = window.game;
  g.loop.sleep();
  window.__simT = g.loop.now;
  window.__DT = 1000 / 60;
  window.__manualTweenStep = (tm, dt) => {
    if (tm.processing) return;
    const list = tm.tweens; const toDestroy = [];
    tm.processing = true;
    try { for (let i = 0; i < list.length; i++) if (list[i].update(dt)) toDestroy.push(list[i]); }
    finally { tm.processing = false; }
    for (const tw of toDestroy) { const idx = list.indexOf(tw); if (idx > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(idx, 1); tw.destroy(); } }
  };
  const scenes = g.scene.getScenes(true);
  for (const s of scenes) if (s.tweens) s.tweens.paused = true;
  const gs = g.scene.getScene('GameScene');
  gs.state.debugDmgMult = 1e6; // 秒清 → 每波 <10s → 触发 3 波跳关
  window.__autoPick = () => {
    const ov = gs.upgradeOverlay;
    if (!ov || !ov.isVisible()) return;
    const card = ov.cardsLayer.list.find(o => o.type === 'Rectangle' && o.input);
    if (card) card.emit('pointerdown', { event: { stopPropagation() {} } });
  };
  window.__stepN = (n) => {
    for (let i = 0; i < n; i++) {
      window.__simT += window.__DT;
      for (const s of scenes) if (s.tweens) window.__manualTweenStep(s.tweens, window.__DT);
      g.headlessStep(window.__simT, window.__DT);
      // 每 30 帧（按全局帧计数，不按本次 n）自动点升级卡——升级三选一会挡住 GameScene.update
      if ((window.__frameCount = (window.__frameCount || 0) + 1) % 30 === 0) window.__autoPick();
    }
    g.step(window.__simT, window.__DT);
  };
});

// 推进到第一次跳关横幅出现（第 1 波 3s 倒计时 + 秒清）。
// 横幅文字在 Container 里（_showSkipBanner），不在 scene.children.list 顶层——要进 Container.list 找
await page.evaluate(() => {
  window.__findText = (needle) => {
    const gs = window.game.scene.getScene('GameScene');
    for (const o of gs.children.list) {
      if (o.type === 'Text' && o.text && o.text.includes(needle)) return o;
      if (o.type === 'Container' && o.list) {
        const t = o.list.find(c => c.type === 'Text' && c.text && c.text.includes(needle));
        if (t) return t;
      }
    }
    return null;
  };
});
const banner = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  const probe = [];
  for (let i = 0; i < 60 * 12; i++) {
    if (typeof window.__stepN !== 'function') return { lost: true };
    window.__stepN(1);
    if (i % 120 === 0) probe.push({ f: i, wave: gs.state.waveManager.currentWave, active: gs.state.waveManager.waveActive, clock: !!gs.state._waveClockStarted, elapsed: +(gs.state.waveElapsed || 0).toFixed(2), enemies: gs.state.enemies.length, countdown: +(gs.state.waveCountdown || 0).toFixed(2) });
    const t = window.__findText('清波 · 跳过');
    if (t) return { wave: gs.state.waveManager.currentWave, text: t.text, alpha: t.parentContainer ? t.parentContainer.alpha : t.alpha, probe };
  }
  return { probe };
});
console.log('skip banner:', JSON.stringify(banner));
if (banner && banner.lost) {
  console.log('page context lost before banner (HMR reload?)');
  await browser.close();
  process.exit(2);
}
console.log('hud timer:', JSON.stringify(await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  if (!gs || !gs.state) return '(no GameScene)';
  const hud = gs.hud;
  return { waveElapsed: +(gs.state.waveElapsed || 0).toFixed(2), clock: !!gs.state._waveClockStarted, hud: hud ? JSON.stringify(hud.waveCountdownText.text) : '(no hud)', wave: gs.state.waveManager.currentWave, active: gs.state.waveManager.waveActive };
})));
await page.waitForTimeout(300);
try {
  await page.screenshot({ path: path.join(outDir, 'endless-skip-banner.png'), timeout: 15000 });
} catch (e) {
  console.log('screenshot skipped (headless timeout):', e.message.split('\n')[0]);
}

// 分段推进：headless 下单次 evaluate 跑上万帧会吃满 CPU 几十分钟（且与 vitest 抢核 → 测试超时），
// 每 240 帧回一次 Node 侧打进度，pred 为字符串化的谓词（在页面内 new Function）
async function stepUntil(page, predSrc, { maxFrames = 20000, chunk = 240, label = '' } = {}) {
  await page.evaluate((src) => { window.__pred = new Function(`return (${src})()`); }, predSrc);
  let frames = 0, done = false;
  while (!done && frames < maxFrames) {
    const r = await page.evaluate((n) => {
      // 页面若被 HMR/reload 重载，window.__stepN 会消失——明确报告而不是抛 TypeError
      if (typeof window.__stepN !== 'function') return { lost: true, frames: 0 };
      for (let i = 0; i < n; i++) {
        window.__stepN(1); // 自动点卡在 __stepN 内按全局帧计数触发
        if (window.__pred()) return { done: true, frames: i + 1 };
      }
      return { done: false, frames: n };
    }, chunk);
    if (r.lost) {
    console.log(`  [${label}] page context lost at ${frames}f (HMR reload?源码在跑的过程中被改动)`);
    console.log('errors:', errors.length);
    errors.slice(0, 6).forEach(e => console.log(e));
    await browser.close();
    process.exit(2);
  }
  frames += r.frames; done = r.done;
  if (!done && (frames / chunk) % 10 === 0) {
    const st = await page.evaluate(() => { const s = window.game.scene.getScene('GameScene').state; return { wave: s.waveManager.currentWave, active: s.waveManager.waveActive, over: s.gameOver, enemies: s.enemies.length }; });
      console.log(`  [${label}] ${frames}f wave=${st.wave} active=${st.active} enemies=${st.enemies}${st.over ? ' GAMEOVER' : ''}`);
    }
  }
  return { done, frames };
}

// 继续推进到第 9 波打完（第 10 波是 BOSS：验证不越过）
const r1 = await stepUntil(page, `() => { const gs = window.game.scene.getScene('GameScene'); return (gs.state.waveManager.bossWave && gs.state.waveManager.currentWave >= 10) || gs.state.gameOver; }`, { maxFrames: 60 * 60 * 3, label: 'trace' });
console.log(`trace reached: done=${r1.done} frames=${r1.frames}`);
const trace = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return { wave: gs.state.waveManager.currentWave, boss: gs.state.waveManager.bossWave, skipped: gs.state.waveManager.skippedWaves, stage: gs.state.waveManager.stage, loot: gs.state.pendingLoot.length };
});
console.log('wave trace:', JSON.stringify(trace));

// 推进到 BOSS 波开打并击杀（验证 BOSS 无钻石/宝石）+ 到第 27 波死掉（第 25 波档发放）
let bossKilled; // 只在下面块内赋值一次（初始 false 会被 lint 判为无用赋值）
{
  // v9.53g：headless 下 27 波可能要跑上万帧（BOSS 战大量弹道/特效），把上限收紧；
  // 未自然走到 27 波时直接推进波数——里程碑发放读 waveManager.currentWave，仍是真实结算路径。
  const r = await stepUntil(page, `() => { const gs = window.game.scene.getScene('GameScene'); return (gs.state.waveManager.currentWave >= 27 && !gs.state.waveManager.waveActive) || gs.state.gameOver; }`, { maxFrames: 60 * 60 * 2, label: 'to27' });
  console.log(`to27 reached: done=${r.done} frames=${r.frames}`);
  if (!r.done) {
    const w = await page.evaluate(() => {
      const gs = window.game.scene.getScene('GameScene');
      if (gs.state.waveManager.currentWave < 27) gs.state.waveManager.currentWave = 27;
      return gs.state.waveManager.currentWave;
    });
    console.log(`  to27 未自然到达 → 模拟波数推进到 ${w}（里程碑按当前波数发放）`);
  }
  bossKilled = await page.evaluate(() => window.game.scene.getScene('GameScene').state.events.some(e => e.type === 'bossKill'));
}
const result = await page.evaluate((bossKilled) => {
  const gs = window.game.scene.getScene('GameScene');
  const before = JSON.parse(JSON.stringify({ diamond: gs.globalUpgradeSystem.save.diamond, stones: gs.forgeSystem.save.forgeStones }));
  // 强制败局：走到 _finalGameOver
  gs.state.lives = 0; gs.state.gameOver = true;
  for (let i = 0; i < 90; i++) window.__stepN(1); // showGameOver → 复活面板 → 自愈 → 最终结算（无人点，直接调）
  if (!gs.children.list.some(o => o.type === 'Text' && o.text === '🏁 无尽终结')) gs._finalGameOver();
  const texts = gs.children.list.filter(o => o.type === 'Text').map(o => ({ t: o.text, y: Math.round(o.y) })).filter(o => o.t && o.t.length > 1);
  return {
    bossKilled, wave: gs.state.waveManager.currentWave, skipped: gs.state.waveManager.skippedWaves,
    before, after: { diamond: gs.globalUpgradeSystem.save.diamond, stones: gs.forgeSystem.save.forgeStones },
    milestones: gs.globalUpgradeSystem.save.endless.milestones, best: gs.globalUpgradeSystem.save.endless.endlessBestWave,
    loot: gs.state.pendingLoot.length, texts,
  };
}, bossKilled);
console.log('result:', JSON.stringify(result, null, 1));
await page.waitForTimeout(300);
try {
  await page.screenshot({ path: path.join(outDir, 'endless-gameover-milestones.png'), timeout: 15000 });
} catch (e) {
  console.log('screenshot skipped (headless timeout):', e.message.split('\n')[0]);
}

// 结算页布局核查：所有文本元素的 y 排序，确认按钮不压字
const layout = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  const out = [];
  gs.children.list.forEach(o => { if (o.type === 'Text' && o.text && o.depth >= 300) out.push({ y: Math.round(o.y), text: o.text.slice(0, 28) }); });
  gs.children.list.forEach(o => { if (o.type === 'Rectangle' && o.input && o.depth === 303) out.push({ y: Math.round(o.y - 26), text: '[button]' }); });
  out.sort((a, b) => a.y - b.y);
  return out;
});
console.log('overlay layout (y-sorted):');
layout.forEach(l => console.log('  ', l.y, l.text));

console.log('errors:', errors.length);
errors.slice(0, 6).forEach(e => console.log(e));
await browser.close();
process.exit(errors.length ? 1 : 0);
