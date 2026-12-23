// v9.73b 实机验证：🔊 开关不再换掉章节 BGM（跑完可留作回归工具）
// 场景：进战斗 → 关 🔊 → 开 🔊 → 断言 _bgmThemeKey 仍是章节主题（S1-01=wild）
// 修复前：开 → 'menu'（玩家反馈"点开关自动换BGM"）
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
  audio.unlock(); // 模拟玩家已在别处点过（ctx running）
  gs.startChapterBgm(); // bindInput 的 running 分支

  const res = { afterEnter: audio._bgmThemeKey };
  // 复现玩家操作：关一次 → 开一次
  gs.hud.soundBtn.emit('pointerdown', { event: { stopPropagation() {} } }); // 关
  res.afterOff = { themeKey: audio._bgmThemeKey, playing: audio._bgmPlaying, enabled: audio.enabled };
  gs.hud.soundBtn.emit('pointerdown', { event: { stopPropagation() {} } }); // 开
  res.afterOn = { themeKey: audio._bgmThemeKey, playing: audio._bgmPlaying, enabled: audio.enabled };
  // 再点一次 🎚️ 面板确认不崩（顺带回归）
  gs.hud._toggleMixerPanel();
  const panelCount = gs.children.list.filter(o => o.depth >= 310 && o.depth <= 312).length;
  gs.hud._toggleMixerPanel();
  res.mixerPanelObjects = panelCount;
  return res;
});
console.log(JSON.stringify(out));
await browser.close();
