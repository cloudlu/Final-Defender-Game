// v9.60 验证：章节过场剧情正文完整显示（中文无空格也要按字断行）
// 用法：node client/tools/story-overlay-check.mjs（需 dev server 在 :30000；输出到 Temp/opencode/）
// 逐条测量 20 章正文的宽/高/边界（必须在画布内且不压继续按钮），并给最长的一条截图。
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

// 跳过登录门控（只验证布局，不碰真实存档）
await page.evaluate(async () => {
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.game.hasFocus = true; window.game.loop.focus(); window.game.loop.resume();
  const g = window.game;
  const menu = g.scene.getScene('MenuScene');
  const { loadGameConfigs } = await import('/src/data/loadGameConfigs.js');
  menu.authPanel?.destroy?.();
  menu.playerId = 'overlay_check';
  menu.playerSlot = 'overlay_check';
  if (!menu.forgeSystem) menu._createAfterAuth(loadGameConfigs());
  menu._remoteLoaded = true;
  menu.dailySystem.save.lastClaimDate = new Date().toISOString().slice(0, 10);
  menu._openDailyPanel = () => {};
});

/** 推进 N 帧（headless 下 rAF 只有 ~2fps） */
const step = async (frames = 4) => page.evaluate((n) => {
  const g = window.game;
  g.loop.sleep();
  const DT = 1000 / 60;
  for (let i = 0; i < n; i++) g.headlessStep(g.loop.now + i * DT, DT);
  g.loop.wake();
  g.loop.step?.(DT);
  g.loop.resume();
}, frames);

await page.evaluate(() => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-20');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 'overlay_check');
  g.registry.set('playerId', 'overlay_check');
  g.registry.set('globalSave', { levels: {} });
  g.registry.set('levelProgress', { cleared: { 'S1-19': true } });
  const menu = g.scene.getScene('MenuScene');
  menu.scene.stop();
  menu.scene.start('GameScene');
});
await page.waitForTimeout(1200);
await step(3);

const rows = await page.evaluate(async () => {
  const gs = window.game.scene.getScene('GameScene');
  const { StoryOverlay } = await import('/src/ui/StoryOverlay.js');
  const chapters = (await import('/src/data/chapters.json')).default.chapters;
  const out = [];
  const stageOf = (id) => {
    const m = /^S(\d)-(\d+)$/.exec(id);
    return m ? (Number(m[1]) - 1) * 50 + Number(m[2]) : 1;
  };
  for (const c of chapters) {
    const ov = new StoryOverlay(gs, {
      levelId: c.storyLevel,
      text: c.story,
      title: c.name,
      chapter: `第 ${c.id} 章 · ${c.name}`,
      stageLabel: `第 ${stageOf(c.storyLevel)} 关`,
      index: c.id,
      total: chapters.length,
    }, () => {});
    // 跳过入场/打字，直接量最终排版（正文必须完整落在画布内）
    gs.tweens.killTweensOf(ov.container);
    gs.tweens.killTweensOf(ov.titleText);
    ov.container.setAlpha(1);
    ov.titleText.setAlpha(1);
    ov._typing = true;
    ov._finishTyping();
    const b = ov.bodyText.getBounds();
    out.push({
      id: c.id, len: [...c.story].length,
      lines: ov.bodyText.getWrappedText().length,
      w: Math.round(b.width), h: Math.round(b.height),
      x0: Math.round(b.x), x1: Math.round(b.right),
      y0: Math.round(b.y), y1: Math.round(b.bottom),
      ok: b.x >= 0 && b.right <= 540 && b.bottom < gs.cameras.main.height - 150,
    });
    if (c.id === 10) window.__keepOverlay = ov; // 最长一条留给截图
    else ov.destroy();
  }
  return out;
});
console.log('overlayRows', JSON.stringify(rows));
const broken = rows.filter(r => !r.ok);
console.log('broken', broken.length, JSON.stringify(broken));

await page.waitForTimeout(600);
const file = path.join(outDir, 'v960-story-overlay.png');
await page.screenshot({ path: file });
console.log('shot', file);

console.log('errors', errors.length, JSON.stringify(errors.slice(0, 10)));

// ===== v9.61 旁白：mp3 能被 Vite 托管 + 真实 decodeAudioData 成功 + 过场真的会念（走 GameScene 同一个 audio 单例）=====
const voice = await page.evaluate(async () => {
  // 必须拿 GameScene 正在用的那个单例：Vite 开发态模块 URL 带 ?t=时间戳，裸 import 会得到第二个实例
  const resUrl = performance.getEntriesByType('resource').map(e => e.name).find(u => /\/src\/ui\/AudioSystem\.js/.test(u));
  const { audio } = await import(resUrl);
  const manifest = (await import('/src/data/storyVoice.json')).default;
  audio.unlock();
  const g = window.game;
  g.hasFocus = true; g.loop.focus(); g.loop.resume();
  const ctx = audio._ensure();
  try { await ctx.resume(); } catch { /* 忽略 */ }
  const first = await audio.loadVoice('story:1', manifest.chapters[1].file).catch((e) => ({ err: e.message }));
  const decoded = first && first.buffer ? Math.round(first.duration * 100) / 100 : first;

  // 走真实路径：先开 BGM，再建一个带 chapterId 的 StoryOverlay，flush 入场 tween → _startTyping → narrate
  const gs = g.scene.getScene('GameScene');
  const { StoryOverlay } = await import(performance.getEntriesByType('resource').map(e => e.name).find(u => /\/src\/ui\/StoryOverlay\.js/.test(u)));
  audio.startBgm(1);
  const ov = new StoryOverlay(gs, {
    levelId: 'S1-10', text: '【跨海大桥】跨海大桥收复。低级僵尸源源不断。', title: '跨海大桥', chapter: '第 1 章', chapterId: 1, index: 1, total: 20,
  }, () => {});
  // 入场 tween：黑幕淡入 → 标题 → 打字。headless 下 Phaser TweenManager 用 Date.now() 不走，
  // 按游戏自己的 headlessStep 方式手动跑 tween.update(dt)（同 fx-level-check）。
  const tweenStep = (dt) => {
    const tm = gs.tweens; if (tm.processing) return;
    const list = tm.tweens, done = [];
    tm.processing = true;
    try { for (let i = 0; i < list.length; i++) if (list[i].update(dt)) done.push(list[i]); }
    finally { tm.processing = false; }
    for (const tw of done) { const i = list.indexOf(tw); if (i > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(i, 1); tw.destroy(); } }
  };
  for (let f = 0; f < 120 && !ov._typeEvent; f++) tweenStep(1000 / 30); // 400ms+350ms 入场
  await new Promise(r => setTimeout(r, 300)); // narrate 是 async（首次 load 已缓存，这里等 microtask）
  const typing = {
    typingStarted: !!ov._typeEvent, voiceFile: ov._voice?.file, delay: ov._typeEvent?.delay,
    active: audio._activeVoices.length, ducked: audio._bgmDucked, bgm: Math.round((audio._bgmGain?.gain.value || 0) * 100) / 100,
  };
  ov.continue_ && (ov._typingDone = true, ov.continue_());
  const afterContinue = { active: audio._activeVoices.length, ducked: audio._bgmDucked };

  const sizes = {};
  for (const id of [1, 10, 20]) {
    const r = await fetch(manifest.chapters[id].file, { method: 'HEAD' }).catch(() => null);
    sizes[id] = r ? r.status : 'fetch-fail';
  }
  audio.stopVoice(); audio.stopBgm();
  return {
    ctxState: ctx.state,
    decoded, manifestDuration: manifest.chapters[1].duration,
    typing, afterContinue, headStatus: sizes,
    voiceBtn: gs.hud?.voiceBtnText?.text,
  };
});
console.log('voice', JSON.stringify(voice));
await browser.close();
