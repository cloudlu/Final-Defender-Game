// v9.73f 实机验证：tank/rift/wind 三个新采样加载 + 窗口 + 方法接线（跑完可留作回归）
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'chromium', args: [
  '--use-gl=swiftshader', '--enable-webgl',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
] });
const context = await browser.newContext({ viewport: { width: 540, height: 960 }, bypassCSP: true });
await context.addInitScript(() => {
  Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
});
const page = await context.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:30000/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.game?.scene?.isActive('MenuScene'), null, { timeout: 20000 });

const out = await page.evaluate(async () => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-01');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 1);
  g.registry.set('playerId', 'audio_check');
  g.registry.set('levelProgress', { cleared: { 'S1-01': true }, stars: {} });
  g.registry.set('globalSave', { levels: {}, diamond: 0, gold: 0 });
  const menu = g.scene.getScene('MenuScene');
  menu.scene.stop();
  menu.scene.start('GameScene');
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.onblur = () => {}; window.onfocus = () => {}; g.hasFocus = true; g.loop.focus(); g.loop.resume();
  await new Promise((resolve) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const gs = g.scene.getScene('GameScene');
      if (gs && g.scene.isActive('GameScene') && gs.state) { clearInterval(iv); resolve(); }
      else if (Date.now() - t0 > 8000) { clearInterval(iv); resolve(); }
    }, 100);
  });
  const gs = g.scene.getScene('GameScene');
  if (!gs || !gs.state) return { fatal: 'GameScene not ready' };
  const modUrl = performance.getEntriesByType('resource').map(e => e.name).find(u => /\/src\/ui\/AudioSystem\.js/.test(u));
  const { audio } = await import(modUrl);
  audio.unlock();
  audio._preloadVoiceSfx();
  // 等三个新文件入缓存
  const want = ['sfx:/voice/sfx/tank.mp3', 'sfx:/voice/sfx/rift.mp3', 'sfx:/voice/sfx/wind.mp3'];
  for (let i = 0; i < 24 && !want.every(k => audio._voiceCache.has(k)); i++) await new Promise(r => setTimeout(r, 500));
  const loaded = want.map(k => k.split('/').pop()).filter(k => audio._voiceCache.has(`sfx:/voice/sfx/${k}`));

  // 三个方法真走采样：playVoice key 记录
  const pvKeys = [];
  const origPV = audio.playVoice.bind(audio);
  audio.playVoice = (k, o) => { pvKeys.push(String(k).split('/').pop()); return origPV(k, o); };
  audio.vehicle();
  audio.rift();
  audio.airblade();
  audio.playVoice = origPV;

  return {
    loaded,
    routed: {
      vehicle: pvKeys.some(k => /tank/.test(k)),
      rift: pvKeys.some(k => /rift/.test(k)),
      airblade: pvKeys.some(k => /wind/.test(k)),
    },
    // 窗口配置抽查
    windows: {
      tank: audio.constructor.VOICE_SFX.tank,
      riftsfx: audio.constructor.VOICE_SFX.riftsfx,
      windsfx: audio.constructor.VOICE_SFX.windsfx,
    },
  };
});
console.log(JSON.stringify(out));
await browser.close();
