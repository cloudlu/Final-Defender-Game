// v9.73c 实机验证：混音面板 ✕ 关闭 + shootHeavy 新采样窗口（跑完可留作回归）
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

  // ① 混音面板：开 → 数对象 → ✕ 关 → 断言对象全销毁 + _mixerPanel 归 null
  gs.hud._toggleMixerPanel();
  const opened = gs.children.list.filter(o => o.depth >= 310 && o.depth <= 312).length;
  const closeBtn = gs.children.list.find(o => o.depth === 312 && o.text === '✕');
  if (closeBtn) closeBtn.emit('pointerdown', { event: { stopPropagation() {} } });
  const afterClose = gs.children.list.filter(o => o.depth >= 310 && o.depth <= 312).length;
  const closed1 = { opened, afterClose, panelRef: gs.hud._mixerPanel === null };

  // ② 重复开关（此前每次点都叠一层）：开→✕→开→✕
  gs.hud._toggleMixerPanel();
  const opened2 = gs.children.list.filter(o => o.depth >= 310 && o.depth <= 312).length;
  gs.hud._toggleMixerPanel();
  const afterClose2 = gs.children.list.filter(o => o.depth >= 310 && o.depth <= 312).length;
  const toggleStable = opened2 === opened && afterClose2 === 0;

  // ③ shootHeavy 新采样：真实解码 shotgun.mp3 验证窗口内容（0.45s 截取段有响内容、0.45s 后无泵动声）
  const resp = await fetch('/voice/sfx/shotgun.mp3');
  const bin = await resp.arrayBuffer();
  const ctx = new AudioContext();
  const buf = await ctx.decodeAudioData(bin);
  const d = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const winPeak = (a, b) => { let p = 0; for (let i = Math.floor(a * sr); i < Math.min(Math.floor(b * sr), d.length); i++) { const x = Math.abs(d[i]); if (x > p) p = x; } return +p.toFixed(3); };
  const shot = { duration: +buf.duration.toFixed(2), firstHalf: winPeak(0, 0.45), afterWindow: winPeak(0.45, 1.2) };
  // playVoice 用同样的 offset/maxDuration 播一遍，确认句柄建立（链路通）
  audio._preloadVoiceSfx();
  for (let i = 0; i < 20 && !audio._voiceCache.has('sfx:/voice/sfx/shotgun.mp3'); i++) {
    await new Promise(r => setTimeout(r, 500));
  }
  const cached = audio._voiceCache.has('sfx:/voice/sfx/shotgun.mp3');
  const handle = audio.playVoice('sfx:/voice/sfx/shotgun.mp3', { volume: 0.3, offset: 0, maxDuration: 0.45, ignoreVoicePref: true });
  const played = !!handle;
  if (handle) handle.stop();

  return { closed1, toggleStable, shot, cached, played };
});
console.log(JSON.stringify(out));
await browser.close();
