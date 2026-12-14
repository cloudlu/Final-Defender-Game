// v9.49 Q 版化 实机验证：起 headless 浏览器 → 直达 GameScene → 跑 12 秒 → 收集 console error + 截图
// 用法：node client/tools/visual-check.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.VISUAL_OUT || path.resolve(__dirname, '..', '..', 'Temp', 'opencode');
await import('node:fs').then(fs => fs.mkdirSync(outDir, { recursive: true }));
const URL = process.env.URL || 'http://localhost:30000/';

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

// 直达 GameScene（跳过登录）：塞一个空骨架 globalSave，create() 会自动补齐子结构
await page.evaluate(() => {
  const g = window.game;
  g.registry.set('selectedLevel', 'S1-01');
  g.registry.set('eliteMode', false);
  g.registry.set('endlessMode', false);
  g.registry.set('playerSlot', 1);
  g.registry.set('playerId', 'visual_check');
  g.registry.set('globalSave', { levels: {} });
  const menu = g.scene.getScene('MenuScene');
  menu.scene.stop();
  menu.scene.start('GameScene');
});

await page.waitForTimeout(6000); // 让敌人走一段、有命中
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-1.png') });

// 手动触发一击致死 + 暴击：直接调 effects.floatingText 三种样式各一次（保证截图里有飘字）
await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  gs.effects.floatingText(270, 400, '128', '#ffffff', 16, { badge: true, jitter: 0 });
  gs.effects.floatingText(270, 460, '356', '#ffe14d', 22, { badge: true, pop: true, popScale: 1.9, badgeColor: 0x3a2a00 });
  gs.effects.floatingText(270, 530, '1024', '#ff5a5a', 26, { badge: true, pop: true, popScale: 2.4, badgeColor: 0x3a0a0a, rise: 0 });
});
await page.waitForTimeout(350);
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-2-dmg.png') });

// 暂停让画面定住，截一张敌人特写
await page.evaluate(() => { window.game.loop.sleep(); });
await page.screenshot({ path: path.join(outDir, 'qstyle-combat-3-enemies.png') });

await browser.close();

const real = errors.filter(e => !/favicon|Download the React DevTools|\[vi\]/.test(e));
console.log(`errors: ${real.length}`);
for (const e of real.slice(0, 20)) console.log(e);
console.log('screenshots →', outDir);
process.exit(real.length ? 1 : 0);
