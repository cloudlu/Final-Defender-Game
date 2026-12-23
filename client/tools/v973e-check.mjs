// v9.73e 实机验证：音色区分 + 死代码迁移 + 空投呼啸 + airblade 风声（跑完可留作回归）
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

  const res = {};

  // ① vehicle/rift 不再借 boom 采样：直接调用应产生合成 tone（mock 不行——实机看 _lastPlay 节流表）
  //    行为级验证：调 playVoice 的 key 记录——vehicle/rift 调用后不应出现 boom2.mp3
  const pvKeys = [];
  const origPV = audio.playVoice.bind(audio);
  audio.playVoice = (k, o) => { pvKeys.push(String(k).split('/').pop()); return origPV(k, o); };
  audio.vehicle();   // 不应播 boom2
  audio.rift();      // 不应播 boom2
  res.noBoomForVehicleRift = !pvKeys.some(k => /boom2/.test(k));
  audio.playVoice = origPV;

  // ② 空投呼啸：quickCast('airstrike') 后 audio.airstrike 被调（包层计数）
  for (const s of gs.state.player.skills) {
    if (['airstrike', 'vehicle', 'airblade', 'drone', 'rift'].includes(s.id)) { s.unlocked = true; s.level = 2; }
  }
  let airstrikeCalled = 0;
  const origAs = audio.airstrike.bind(audio);
  audio.airstrike = (...a) => { airstrikeCalled++; return origAs(...a); };
  gs.quickCast('airstrike');
  res.airstrikeCalled = airstrikeCalled;

  // ③ drone 视效 + aoeImpact 分支：包 droneStrike 计数，喂一个 drone 的 aoeImpact 事件
  const state = gs.state;
  state.events.push({ type: 'aoeImpact', x: 3, y: 4, radius: 1.2, color: 0x88ddff, skill: 'drone' });
  let droneFx = 0;
  const origDs = gs.effects.droneStrike.bind(gs.effects);
  gs.effects.droneStrike = (x, y, r) => { droneFx++; return origDs(x, y, r); };
  gs.routeEvents();
  res.droneFxRouted = droneFx;

  // ④ airblade 风声：lineEffect 事件 → audio.airblade 被调（不播 lightning）
  let abCalled = 0, ltCalled = 0;
  const origAb = audio.airblade.bind(audio);
  const origLt = audio.lightning.bind(audio);
  audio.airblade = (...a) => { abCalled++; return origAb(...a); };
  audio.lightning = (...a) => { ltCalled++; return origLt(...a); };
  state.events.push({ type: 'lineEffect', skill: 'airblade', x: 2, y: 3, ux: 1, uy: 0 });
  gs.routeEvents();
  res.airbladeRouted = { abCalled, ltCalled };

  // ⑤ vehicle/rift 事件级：zoneEffect(rift) → audio.rift（合成，不播 boom 采样）
  let riftCalled = 0;
  const origRf = audio.rift.bind(audio);
  audio.rift = (...a) => { riftCalled++; return origRf(...a); };
  state.events.push({ type: 'zoneEffect', skill: 'rift', x: 2, y: 3, radius: 2.2, color: 0xcc88ff });
  gs.routeEvents();
  res.riftRouted = riftCalled;

  return res;
});
console.log(JSON.stringify(out));
await browser.close();
