// v9.54 特效档位实机验证：同一波怪在三档下跑，统计相机 shake/flash 调用数与飘字/命中粒子数
// 用法：node client/tools/fx-level-check.mjs   （需 dev server 在 :30000）
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
fs.mkdirSync(outDir, { recursive: true });
const URL = process.env.URL || 'http://localhost:30000/';
const LEVEL = process.env.LEVEL || 'S1-20'; // 中期关卡：怪多、有技能，特效密集

const browser = await chromium.launch({ channel: 'chromium', args: [
  '--use-gl=swiftshader', '--enable-webgl', '--disable-application-cache', '--disk-cache-size=1',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
] });
const context = await browser.newContext({ viewport: { width: 540, height: 960 }, bypassCSP: true });
await context.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
});
const errors = [];
const page = await context.newPage();
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const text = m.text();
  // 项目没有 favicon.ico，浏览器每次加载都会 404 一次——不是业务错误
  if (text.includes('404') && (m.location()?.url || '').includes('favicon')) return;
  errors.push(`[console] ${text} @ ${m.location()?.url || '?'}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.game?.scene?.isActive('MenuScene'), null, { timeout: 20000 });

const results = [];
const printRow = (r) => {
  console.log(`${r.level.padEnd(10)} ${String(r.frames).padStart(5)} ${String(r.wave).padStart(4)} ${String(r.hits).padStart(4)} ${String(r.crits).padStart(5)} ${String(r.kills).padStart(4)} | ${String(r.floats).padStart(4)} ${String(r.impacts).padStart(4)} | ${String(r.shake).padStart(4)}/${String(Math.round(r.shakeMs)).padStart(5)} ${String(r.flash).padStart(4)}/${String(Math.round(r.flashMs)).padStart(5)} | ${r.hudIcon} ${r.voiceIcon} | 呻吟 ${String(r.hurt).padStart(3)}/${String(r.hits).padStart(3)} 倒地 ${String(r.down).padStart(3)}/${String(r.kills).padStart(3)} 挨打 ${r.player}`);
};
console.log('档位        帧数  wave  hit  crit kill | 飘字 冲击 | shake次/ms   flash次/ms | HUD 语音 | 拟声触发/事件');
for (const level of ['full', 'reduced', 'off']) {
  // 每档新开一页，保证 GameState 从头跑、fx 档位干净
  if (level !== 'full') {
    // 游戏页有持续流量（HMR WebSocket），networkidle 永远等不到——只等 DOM 就绪
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.game?.scene?.isActive('MenuScene'), null, { timeout: 20000 });
  }
  await page.evaluate(({ level, LEVEL }) => {
    localStorage.setItem('lastline_fx', level);
    const g = window.game;
    g.registry.set('selectedLevel', LEVEL);
    g.registry.set('eliteMode', false);
    g.registry.set('endlessMode', false);
    g.registry.set('playerSlot', 1);
    g.registry.set('playerId', 'fx_check');
    g.registry.set('levelProgress', { cleared: { 'S1-01': true, 'S1-19': true }, stars: {} });
    g.registry.set('globalSave', { levels: {}, diamond: 0, gold: 0 });
    const menu = g.scene.getScene('MenuScene');
    menu.scene.stop();
    menu.scene.start('GameScene');
    document.querySelectorAll('body > input').forEach(el => el.remove());
    window.onblur = () => {}; window.onfocus = () => {}; g.hasFocus = true; g.loop.focus(); g.loop.resume();
  }, { level, LEVEL });
  await page.waitForFunction(() => {
    const gs = window.game.scene.getScene('GameScene');
    return gs && window.game.scene.isActive('GameScene') && gs.world;
  }, null, { timeout: 8000 });

  const r = await page.evaluate(async ({ level }) => {
    const g = window.game;
    const gs = g.scene.getScene('GameScene');
    // 直接改模块级 fx 档位（import 的同一实例）：绕开页面重载
    const mod = await import('/src/ui/FxSettings.js');
    mod.fx.setLevel(level);
    // 桩相机：计数不真抖（headless 抖动无意义，且会让截图偏移）
    const count = { shake: 0, flash: 0, shakeMs: 0, flashMs: 0 };
    const cam = gs.cameras.main;
    cam.shake = (d) => { count.shake++; count.shakeMs += d; };
    cam.flash = (d) => { count.flash++; count.flashMs += d; };
    // 计数飘字：包一层 effects.floatingText
    let floats = 0;
    const origFloat = gs.effects.floatingText.bind(gs.effects);
    gs.effects.floatingText = (...a) => { floats++; return origFloat(...a); };
    let impacts = 0;
    const origImpact = gs.effects.hitImpact.bind(gs.effects);
    gs.effects.hitImpact = (...a) => { impacts++; return origImpact(...a); };
    // v9.59 简报阻塞：不点"开始战斗"则 update() 第一行 return，永远不出怪（wave 0 / hit 0）
    gs._closeBriefing();

    // 冻结真实循环，headlessStep 固定步长推进（同 endless-check）
    g.loop.sleep();
    let simT = g.loop.now; const DT = 1000 / 60;
    const scenes = g.scene.getScenes(true);
    for (const s of scenes) if (s.tweens) s.tweens.paused = true;
    const tweenStep = (tm, dt) => {
      if (tm.processing) return;
      const list = tm.tweens; const toDestroy = [];
      tm.processing = true;
      try { for (let i = 0; i < list.length; i++) if (list[i].update(dt)) toDestroy.push(list[i]); }
      finally { tm.processing = false; }
      for (const tw of toDestroy) { const idx = list.indexOf(tw); if (idx > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(idx, 1); tw.destroy(); } }
    };
    const autoPick = () => {
      const ov = gs.upgradeOverlay;
      if (!ov || !ov.isVisible()) return;
      const card = ov.cardsLayer.list.find(o => o.type === 'Rectangle' && o.input);
      if (card) card.emit('pointerdown', { event: { stopPropagation() {} } });
    };
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        simT += DT;
        for (const s of scenes) if (s.tweens) tweenStep(s.tweens, DT);
        g.headlessStep(simT, DT);
        if ((window.__fc = (window.__fc || 0) + 1) % 30 === 0) autoPick();
      }
      g.step(simT, DT);
    };

    gs.state.debugDmgMult = 3; // 有杀伤但不秒清：命中/暴击/击杀事件都要出来
    let hits = 0, crits = 0, kills = 0;
    // v9.61 拟声计数：包 audio 的三个入口，看节流后实际触发几次（hit 事件几十次，人声不能几十次）。
    // 必须拿 GameScene 正在用的那个单例：Vite 开发态下模块 URL 带 ?t=时间戳，裸 import('/src/ui/AudioSystem.js')
    // 会创建第二个实例（fx-level-check 曾因此计数恒为 0）。从已加载的资源表里找回带时间戳的真实 URL。
    const resUrl = performance.getEntriesByType('resource').map(e => e.name)
      .find(u => /\/src\/ui\/AudioSystem\.js/.test(u));
    const audioMod = await import(resUrl);
    const vc = { hurt: 0, down: 0, player: 0 };
    for (const [k, name] of [['hurt', 'enemyHurt'], ['down', 'enemyDown'], ['player', 'playerHurt']]) {
      const orig = audioMod.audio[name].bind(audioMod.audio);
      audioMod.audio[name] = (...a) => { vc[k]++; return orig(...a); };
    }
    const origRoute = gs.routeEvents.bind(gs);
    // 事件计数：在 routeEvents 前先扫一遍事件（consumeEvents 会清空，这里用 onEvent 钩子不行，改为包 consumeEvents）
    const origConsume = gs.state.consumeEvents.bind(gs.state);
    gs.state.consumeEvents = () => {
      const evs = origConsume();
      for (const ev of evs) {
        if (ev.type === 'hit') { hits++; if (ev.isCrit) crits++; if (ev.killed) kills++; }
      }
      return evs;
    };
    void origRoute;

    step(60 * 3); // 3s 倒计时开波
    const startLives = gs.state.lives;
    let frames = 0;
    while (frames < 60 * 45) { step(60); frames += 60; if (!gs.state.waveManager.waveActive && gs.state.waveManager.currentWave >= 1 && gs.state.enemies.filter(e => e.alive).length === 0) break; }
    return {
      level: mod.fx.level, frames, wave: gs.state.waveManager.currentWave,
      hits, crits, kills, floats, impacts, ...count, ...vc,
      hudIcon: gs.hud.fxBtnText?.text, voiceIcon: gs.hud.voiceBtnText?.text, livesLost: startLives - gs.state.lives,
    };
  }, { level });
  results.push(r);
  printRow(r);
  await page.waitForTimeout(200);
  try { await page.screenshot({ path: path.join(outDir, `fx-${level}.png`), timeout: 30000 }); } catch { /* headless 渲染慢时跳过截图，数据已拿到 */ }
}

console.log('\n档位        帧数  wave  hit  crit kill | 飘字 冲击 | shake次/ms   flash次/ms | HUD 语音 | 拟声触发/事件');
for (const r of results) printRow(r);
console.log('errors:', errors.length);
errors.slice(0, 6).forEach(e => console.log(e));
await browser.close();
process.exit(errors.length ? 1 : 0);
