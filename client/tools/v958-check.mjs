// v9.58 实机验证：① ForgePanel 主页 3 快捷按钮 + 一键分解弹层布局 ② GameScene 简报面板的掉落品阶 + 敌情策略行
// 用法：node client/tools/v958-check.mjs（需 dev server 在 :30000；输出到 Temp/opencode/）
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

// 跳过登录门控：复用 set-transfer-check 的做法（只验证布局/交互，不碰真实存档）
const setup = await page.evaluate(async () => {
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.onblur = () => {}; window.onfocus = () => {};
  window.game.hasFocus = true; window.game.loop.focus(); window.game.loop.resume();
  const g = window.game;
  const menu = g.scene.getScene('MenuScene');
  const { loadGameConfigs } = await import('/src/data/loadGameConfigs.js');
  menu.authPanel?.destroy?.();
  menu.playerId = 'v958_check';
  menu.playerSlot = 'v958_check';
  if (!menu.forgeSystem) menu._createAfterAuth(loadGameConfigs());
  menu._remoteLoaded = true;
  const forge = menu.forgeSystem;
  const today = new Date().toISOString().slice(0, 10);
  menu.dailySystem.save.lastClaimDate = today;
  // 新号首次进主菜单会 delayedCall(200) 自动弹签到（MenuScene）——render 的 headlessStep 推进会触发它，直接 stub 掉
  menu._openDailyPanel = () => {};
  // 背包：低阶白/绿 + 高阶蓝/紫，1 件穿戴 → 验证默认筛选与排除规则
  const S = () => ({ next: () => 0.01 });
  const mk = (slot, tier, quality) => forge.generate({ slot, tier, quality, rngLike: S() });
  for (let i = 0; i < 6; i++) mk('weapon', 2, 'white');
  for (let i = 0; i < 3; i++) mk('coat', 3, 'green');
  const hi1 = mk('pants', 9, 'blue');
  const hi2 = mk('shoes', 9, 'purple');
  const worn = mk('accessory', 2, 'white');
  menu.globalUpgrades.save.equipped.accessory = worn.uid;
  menu.globalUpgrades.save.gold = 0;
  forge.save.forgeStones = 0;
  menu._openForgePanel();
  return { hi1: hi1.uid, hi2: hi2.uid, worn: worn.uid, inv: forge.save.inventory.length };
});
console.log('setup', JSON.stringify(setup));

const render = async (name) => {
  await page.evaluate(() => {
    const menu = window.game.scene.getScene('MenuScene');
    if (menu._dailyPanel) { menu._dailyPanel.destroy?.(); menu._dailyPanel = null; }
    const g = window.game;
    g.loop.sleep();
    const DT = 1000 / 60;
    for (let i = 0; i < 4; i++) g.headlessStep(g.loop.now + i * DT, DT);
    g.loop.wake();
    g.loop.step?.(DT);
    g.loop.resume();
  });
  await page.waitForTimeout(400);
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  console.log('shot', file);
};

// ① 主页：3 个快捷按钮同行、等宽、不出画布、不与资源行/部位卡重叠
const quickRow = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  const texts = p.container.list.filter(o => o.type === 'Text' && /^(⚗️|⬆️|♻️)/.test(o.text));
  const rects = p.container.list.filter(o => o.type === 'Rectangle' && o.height === 28 && Math.abs(o.y - 96) < 1);
  return {
    labels: texts.map(t => t.text),
    xs: texts.map(t => Math.round(t.x)),
    ys: texts.map(t => Math.round(t.y)),
    rectX: rects.map(r => ({ l: Math.round(r.x - r.width / 2), r: Math.round(r.x + r.width / 2), w: r.width })).sort((a, b) => a.l - b.l),
  };
});
console.log('quickRow', JSON.stringify(quickRow));

// 打开一键分解弹层
await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  p._openBulkScrap();
});
await render('v958-scrap-1-default.png');
const scrapDefault = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  const layer = p.scrapContainer.list;
  const texts = layer.filter(o => o.type === 'Text').map(o => ({ x: Math.round(o.x), y: Math.round(o.y), t: o.text }));
  const panelRect = layer.find(o => o.type === 'Rectangle' && o.width === 460);
  const textsRight = Math.max(...layer.filter(o => o.type === 'Text').map(o => o.x + (o.origin?.x === 0.5 ? o.width / 2 : 0)));
  return {
    scrapQ: p._scrapQ, scrapTier: p._scrapTier,
    panel: panelRect ? { top: Math.round(panelRect.y - panelRect.height / 2), bottom: Math.round(panelRect.y + panelRect.height / 2), left: Math.round(panelRect.x - panelRect.width / 2), right: Math.round(panelRect.x + panelRect.width / 2) } : null,
    texts, textsRight: Math.round(textsRight),
  };
});
console.log('scrapDefault', JSON.stringify(scrapDefault));

// 品阶循环到最高（9）→ 预览含 9 阶蓝/紫？——紫 > 蓝上限不入；蓝 9 阶入
await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  p._scrapTier = 9;
  p._renderBulkScrap();
});
await render('v958-scrap-2-tier9.png');
const scrapTier9 = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  return p.scrapContainer.list.filter(o => o.type === 'Text' && /将分解|没有可分解/.test(o.text)).map(o => o.text);
});
console.log('scrapTier9', JSON.stringify(scrapTier9));

// 确认分解 → 入账 + 弹层关闭 + 背包减少
const after = await page.evaluate(() => {
  const menu = window.game.scene.getScene('MenuScene');
  const p = menu._forgePanel;
  const before = p.forge.save.inventory.length;
  p._confirmBulkScrap();
  return {
    before, after: p.forge.save.inventory.length,
    gold: menu.globalUpgrades.save.gold, stones: p.forge.save.forgeStones,
    topStones: menu.globalUpgrades.save.forgeStones,
    layer: p.scrapContainer, wornAlive: p.forge.save.inventory.some(i => i.uid === menu.globalUpgrades.save.equipped.accessory),
    toast: p._toastText?.text ?? null,
  };
});
console.log('afterConfirm', JSON.stringify(after));

// ② GameScene 简报：S1-40（BOSS 元素破解者）
async function briefing(levelId) {
  await page.evaluate((id) => {
    const g = window.game;
    g.registry.set('selectedLevel', id);
    g.registry.set('eliteMode', false);
    g.registry.set('endlessMode', false);
    g.registry.set('playerSlot', 'v958_check');
    g.registry.set('playerId', 'v958_check');
    g.registry.set('globalSave', { levels: {} });
    // startLevel 对未解锁关抛 Level locked（正确行为）——把目标关的前置关标为已通关
    const n = parseInt(id.slice(3), 10);
    const prev = `${id.slice(0, 3)}${String(n - 1).padStart(2, '0')}`;
    g.registry.set('levelProgress', { cleared: { [prev]: true } });
    const menu = g.scene.getScene('MenuScene');
    menu._forgePanel?.destroy?.();
    g.scene.getScene('GameScene').scene.stop();
    menu.scene.stop();
    menu.scene.start('GameScene');
  }, levelId);
  await page.waitForTimeout(1200);
  // 推进 0.5s 游戏时间让面板创建完成（不推进到淡出）
  await page.evaluate(() => {
    const g = window.game;
    g.loop.sleep();
    const DT = 1000 / 60;
    for (let i = 0; i < 3; i++) g.headlessStep(g.loop.now + i * DT, DT);
    g.loop.wake();
    g.loop.step?.(DT);
    g.loop.resume();
  });
  await page.waitForTimeout(400);
  const info = await page.evaluate(() => {
    const gs = window.game.scene.getScene('GameScene');
    // 简报容器：depth 450 的 Container，含标题文字「【」
    const c = gs.children.list.find(o => o.type === 'Container' && o.depth === 450 && o.list.some(t => t.type === 'Text' && /^【/.test(t.text)));
    if (!c) return { found: false };
    const rect = c.list.find(o => o.type === 'Rectangle');
    const texts = c.list.filter(o => o.type === 'Text').map(t => ({ x: Math.round(t.x), y: Math.round(t.y), right: Math.round(t.x + (t.origin?.x === 0.5 ? t.width / 2 : t.width)), t: t.text, h: Math.round(t.height) }));
    return {
      found: true,
      panel: rect ? { top: Math.round(rect.y - rect.height / 2), bottom: Math.round(rect.y + rect.height / 2), h: rect.height } : null,
      texts,
      bossName: gs.state?.bossManager ? null : null,
      level: gs.levelRuntime ? { stage: gs.levelRuntime.stage, elite: gs.levelRuntime.elite, bossId: gs.levelRuntime.bossId, tier: gs.state?._dropTier() } : null,
    };
  });
  await page.screenshot({ path: path.join(outDir, `v958-brief-${levelId}.png`) });
  return info;
}
const b40 = await briefing('S1-40');
console.log('brief S1-40', JSON.stringify(b40));
const b20 = await briefing('S1-20');
console.log('brief S1-20', JSON.stringify(b20));

// ③ BOSS 名：S1-15 开局直接调 _spawnBoss 看名字事件（不等 6 分钟）
const bossName = await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  return { bossId: gs.levelRuntime?.bossId ?? null, name: gs.levelRuntime?.name };
});
console.log('currentLevel', JSON.stringify(bossName));

console.log('errors', errors.length, JSON.stringify(errors.slice(0, 10)));
await browser.close();
