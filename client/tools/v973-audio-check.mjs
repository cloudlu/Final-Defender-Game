// v9.73 实机验证：技能音事件接线 + 三路滑杆 + 🗣️ 开关分界（跑完可留作回归工具）
// 用法：cd client && node tools/v973-audio-check.mjs（需 dev server 在 :30000）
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

  // 等 GameScene 就绪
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
  await new Promise(r => setTimeout(r, 2200));

  // ---------- ① 技能音事件接线：强制解锁技能 → 真实模拟推进 → 数音效调用 ----------
  const SKILL_IDS = ['icestorm', 'empierce', 'ray', 'cyclone', 'fuelbomb', 'leapwave', 'rift', 'dryice', 'thermobaric', 'drone'];
  let unlockedCount = 0;
  for (const s of gs.state.player.skills || []) {
    if (SKILL_IDS.includes(s.id)) { s.unlocked = true; s.level = Math.max(s.level || 0, 1); unlockedCount++; }
  }

  const counts = {};
  const names = ['laser', 'freeze', 'lightning', 'cyclone', 'leapwave', 'explode', 'hit', 'crit'];
  for (const k of names) {
    const orig = audio[k].bind(audio);
    audio[k] = (...args) => { counts[k] = (counts[k] || 0) + 1; return orig(...args); };
  }

  gs._closeBriefing();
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
    for (const tw of toDestroy) {
      const idx = list.indexOf(tw);
      if (idx > -1 && (tw.isPendingRemove() || tw.isDestroyed())) { list.splice(idx, 1); tw.destroy(); }
    }
  };
  const autoPick = () => {
    const ov = gs.upgradeOverlay;
    if (!ov || !ov.isVisible()) return;
    const card = ov.cardsLayer.list.find(o => o.type === 'Rectangle' && o.input);
    if (card) card.emit('pointerdown', { event: { stopPropagation() {} } });
  };
  // 每帧把解锁的施法技能轮流 quickCast（CD 好就放，模拟玩家操作）
  const CAST_SKILLS = ['icestorm', 'empierce', 'ray', 'cyclone', 'fuelbomb', 'leapwave', 'rift', 'dryice', 'thermobaric', 'drone'];
  const quickCastAll = () => {
    for (const id of CAST_SKILLS) gs.quickCast(id);
  };
  const step = (n, hook) => {
    for (let i = 0; i < n; i++) {
      simT += DT;
      for (const s of scenes) if (s.tweens) tweenStep(s.tweens, DT);
      g.headlessStep(simT, DT);
      if (hook) hook();
      if ((window.__fc = (window.__fc || 0) + 1) % 30 === 0) autoPick();
    }
    g.step(simT, DT);
  };

  gs.state.debugDmgMult = 3;
  step(180);      // 3s 倒计时
  step(60 * 30, quickCastAll);  // 30s 战斗，每帧轮询施法

  // ---------- ② 三路滑杆 + 持久化 ----------
  const volTests = {};
  audio.setVolumes({ sfx: 0.3, voice: 0.5, music: 0.7 });
  const raw = localStorage.getItem('lastline_volume');
  volTests.persisted = raw;
  volTests.fields = { sfx: audio.sfxVolume, voice: audio.voiceVolume, music: audio.musicVolume };
  // 实时作用：voice bus gain
  audio._voiceBus(audio.ctx);
  audio.setVolumes({ voice: 0.6 });
  volTests.voiceBusGain = audio._voiceGain ? audio._voiceGain.gain.value : null;
  // BGM bus 初始 = musicVolume（重建一遍 bus 验证）
  audio.setVolumes({ music: 0.8 });
  if (audio._bgmGain) audio._bgmGain.gain.cancelScheduledValues(0);
  volTests.musicVolume = audio.musicVolume;

  // ---------- ③ 🗣️ 开关分界：voiceGated 条目拦、技能音不拦（测返回值，真实采样已预载） ----------
  const gate = {};
  audio.setVoiceEnabled(false);
  gate.hurtBlocked = audio._playVoiceSfx('enemyHurt', {}) === false; // 拟声被拦 → playVoice 返回 null → false
  gate.laserAllowed = audio._playVoiceSfx('laser', {}) === true;     // 技能音照播
  audio.setVoiceEnabled(true);
  gate.hurtAllowedWhenOn = audio._playVoiceSfx('enemyHurt', {}) === true;

  return {
    counts, volTests, gate,
    wave: gs.state.waveNumber, enemyCount: gs.state.enemies.length,
    mixer: { btn: !!gs.hud?.mixerBtn, panel: (() => { gs.hud._toggleMixerPanel(); const n = gs.children.list.filter(o => o.depth === 310 || o.depth === 311 || o.depth === 312).length; gs.hud._toggleMixerPanel(); return n; })() },
  };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
