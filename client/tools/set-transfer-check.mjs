// v9.56 系列转移 实机验证：直达 MenuScene → 塞带套装的装备 → 打开 ForgePanel 部位弹窗 →
// 展开「🧬转系列」选择条 → 截图 + 收集 console error。
// 用法：node client/tools/set-transfer-check.mjs（需 dev server 在 :30000）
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
await context.route('**/*', (route) => {
  route.continue({ headers: { ...route.request().headers(), 'cache-control': 'no-cache', pragma: 'no-cache' } });
});
const page = await context.newPage();
const errors = [];
// 项目没有 favicon：浏览器每次加载的 404 不是业务错误，过滤
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

// Vite 的 HMR WebSocket 让网络永远不 idle → 用 domcontentloaded + waitForFunction
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => {
  const g = window.game;
  return g && g.scene.getScene('MenuScene') && g.scene.isActive('MenuScene');
}, null, { timeout: 15000 });
await page.waitForTimeout(800);

// 跳过登录：移除 AuthPanel 的 DOM 输入框；恢复焦点态
await page.evaluate(() => {
  document.querySelectorAll('body > input').forEach(el => el.remove());
  window.onblur = () => {}; window.onfocus = () => {};
  window.game.hasFocus = true; window.game.loop.focus(); window.game.loop.resume();
});

// headless 无登录态：绕过 _bootAuth 门控直接构建主菜单（_persistGlobalMenuSave 的远端 PUT 会 401，
// 被 SyncedSaveRepository 静默吞掉——本脚本只验证面板布局/交互，不碰真实存档）
const setup = await page.evaluate(async () => {
  const g = window.game;
  const menu = g.scene.getScene('MenuScene');
  const { loadGameConfigs } = await import('/src/data/loadGameConfigs.js');
  menu.authPanel?.destroy?.();
  menu.playerId = 'set_transfer_check';
  menu.playerSlot = 'set_transfer_check';
  if (!menu.forgeSystem) menu._createAfterAuth(loadGameConfigs());
  menu._remoteLoaded = true; // 构建完再开闸：构建过程中的 load→restart 循环不触发
  const forge = menu.forgeSystem;
  // 新号首次进主菜单会 delayedCall(200) 自动弹签到（MenuScene:276）——标记今天已签，避免面板盖住截图
  const today = new Date().toISOString().slice(0, 10);
  menu.dailySystem.save.lastClaimDate = today;
  const S = () => ({ next: () => 0.01 });
  const mk = (tier, quality, setId) => forge.generate({ slot: 'weapon', tier, quality, rngLike: S(), setId });
  const w1 = mk(10, 'rainbow', 'blaze');
  const w2 = mk(12, 'orange', 'frost');
  const w3 = mk(2, 'purple', undefined); // 低阶无系列：按钮应禁用
  menu.globalUpgrades.save.equipped.weapon = w1.uid;
  forge.save.forgeStones = 500;
  menu._openForgePanel('weapon');
  menu._forgePanel.selectedUid = w1.uid;
  menu._forgePanel.refresh();
  return { w1: w1.uid, w2: w2.uid, w3: w3.uid, stones: forge.save.forgeStones };
});
console.log('setup', JSON.stringify(setup));

const render = async (name) => {
  await page.evaluate(() => {
    const menu = window.game.scene.getScene('MenuScene');
    // 新号首次进主菜单会 delayedCall(200) 自动弹签到（MenuScene:276）——关掉，避免盖住 ForgePanel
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
await render('set-transfer-1-popup.png');

// 点「🧬转系列」展开选择条
await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  p._transferPickUid = p.selectedUid;
  p.refresh();
});
await render('set-transfer-2-picker.png');

// 布局断言：选择条 7 个按钮（v9.57：+火线，宽 60）在同一 y、在弹窗内宽 452 内、不与词条区/分页重叠
const layout = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  const list = p.popupContainer.list;
  const texts = list.filter(o => o.type === 'Text' && /^(🔥烈焰|❄️寒霜|⚡雷霆|🌪️狂风|🛡️破甲|💠聚能|🔫火线)$/.test(o.text));
  const labels = list.filter(o => o.type === 'Text' && /^(灼烧|冻结时长|麻痹时长|击退|无视抗性|能量CD|穿透)[+\-]\d+%?$/.test(o.text));
  const rects = list.filter(o => o.type === 'Rectangle' && o.width === 60 && o.height === 24);
  const affixRows = list.filter(o => o.type === 'Text' && /(洗练|精炼)/.test(o.text) && o.x < 60);
  const title = list.find(o => o.type === 'Text' && /转移到哪个系列/.test(o.text));
  const opBtn = list.find(o => o.type === 'Text' && /🧬转系列/.test(o.text));
  return {
    names: texts.map(t => t.text),
    labels: labels.map(t => t.text),
    pickerY: rects.map(r => Math.round(r.y)),
    pickerX: rects.map(r => Math.round(r.x - r.width / 2)).sort((a, b) => a - b),
    pickerRight: Math.max(...rects.map(r => r.x + r.width / 2)),
    pickerBottom: Math.max(...rects.map(r => r.y + r.height / 2)),
    labelBottom: labels.length ? Math.round(Math.max(...labels.map(t => t.y + t.height / 2))) : null,
    titleBottom: title ? Math.round(title.y + title.height / 2) : null,
    firstAffixTop: affixRows.length ? Math.round(Math.min(...affixRows.map(t => t.y - t.height / 2))) : null,
    opBtn: opBtn ? { text: opBtn.text, x: Math.round(opBtn.x), y: Math.round(opBtn.y) } : null,
    stones: p.forge.save.forgeStones,
  };
});
console.log('layout', JSON.stringify(layout));

// 点寒霜 → 转移成功（v9.57 每格两行文字：系列名在 rect 上方 4px，文案在下方 7px——rect 按系列名 x + y+4 找）
const after = await page.evaluate(() => {
  const p = window.game.scene.getScene('MenuScene')._forgePanel;
  const frost = p.popupContainer.list.find(o => o.type === 'Text' && o.text === '❄️寒霜');
  const rect = p.popupContainer.list.find(o => o.type === 'Rectangle' && o.x === frost.x && Math.abs(o.y - frost.y) <= 6);
  rect.emit('pointerdown');
  p.refresh();
  return { setId: p.forge.save.inventory.find(i => i.uid === p.selectedUid)?.setId, stones: p.forge.save.forgeStones, pick: p._transferPickUid };
});
console.log('after-click', JSON.stringify(after));
await render('set-transfer-3-done.png');

// 切到低阶无系列装备：按钮应禁用
const low = await page.evaluate(() => {
  const menu = window.game.scene.getScene('MenuScene');
  const p = menu._forgePanel;
  p.selectedUid = menu.forgeSystem.save.inventory.find(i => i.tier === 2).uid;
  p.refresh();
  const op = p.popupContainer.list.find(o => o.type === 'Text' && /🧬转系列/.test(o.text));
  return { text: op?.text, fill: op?.style?.fill };
});
console.log('low-tier-button', JSON.stringify(low));
await render('set-transfer-4-lowtier.png');

// v9.57 火线 6 件：关弹窗回主页，6 部位全穿火线 → 套装条应显示「枪械+15% / 伤害+8% 攻击+20 / 枪械+30% 穿透+1」
const fireline = await page.evaluate(() => {
  const menu = window.game.scene.getScene('MenuScene');
  const p = menu._forgePanel;
  const forge = menu.forgeSystem;
  const S = () => ({ next: () => 0.01 });
  const map = {};
  for (const slot of ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']) {
    const e = forge.generate({ slot, tier: 8, quality: 'orange', rngLike: S(), setId: 'fireline' });
    map[slot] = e.uid;
  }
  menu.globalUpgrades.save.equipped = map;
  p.activeSlot = null;
  p.refresh();
  const strip = p.pageContainer.list.filter(o => o.type === 'Text' && /(火线|枪械\+)/.test(o.text)).map(o => o.text);
  return { strip };
});
console.log('fireline-strip', JSON.stringify(fireline));
await render('set-transfer-5-fireline.png');

console.log('console errors/warnings:', errors.length);
for (const e of errors) console.log('  ', e.slice(0, 300));
await browser.close();
