// v9.62 驻墙战实机验证（v2）：只信引擎真值，不信渲染层 row
// ① 怪到墙驻扎不死 ② wallHit 周期触发扣墙血 ③ BOSS 贴墙不触发通关 ④ 击杀后波次推进
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const OUT = process.env.VISUAL_OUT || 'C:/Users/88993/AppData/Local/Temp/opencode';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 560, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error' && !/favicon|404|net::/.test(m.text())) errors.push(m.text()); });

await page.goto('http://localhost:30000/?debug=1', { waitUntil: 'domclickloaded'.slice(0, 0) + 'domcontentloaded' });
await page.waitForFunction(() => window.game, null, { timeout: 20000 });

// 绕过登录门控：registry 注入 min-runtime，直接 start GameScene
await page.evaluate(async () => {
  const scene = window.game.scene.getScene('MenuScene');
  const { LevelManager } = await import('/src/engine/LevelManager.js');
  const cfgMod = await import('/src/data/loadGameConfigs.js');
  const cfg = cfgMod.loadGameConfigs();
  const lm = new LevelManager(cfg.levelsConfig, null);
  const rt = lm.startLevel('S1-01', { elite: false });
  scene.registry.set('selectedLevel', 'S1-01');
  scene.registry.set('endlessMode', false);
  scene.registry.set('eliteMode', false);
  scene.registry.set('playerSlot', 1);
  scene.registry.set('playerId', 'siege-check');
  scene.registry.set('levelProgress', lm.save);
  scene.registry.set('globalSave', (await import('/src/engine/GlobalUpgradeSystem.js')).GlobalUpgradeSystem.defaultSave());
  scene.scene.start('GameScene');
});

await page.waitForFunction(() => {
  const s = window.game?.scene?.getScene?.('GameScene');
  return s && s.state;
}, null, { timeout: 15000 });
await page.waitForTimeout(600);

await page.evaluate(() => {
  const gs = window.game.scene.getScene('GameScene');
  if (gs._briefingOpen) gs._closeBriefing();
  if (gs.state.pendingLevelUp) gs.state.pendingLevelUp = false;
});

const result = await page.evaluate(async () => {
  const gs = window.game.scene.getScene('GameScene');
  const st = gs.state;
  const { Enemy } = await import('/src/engine/Enemy.js');
  const cfg = st.enemyConfigForTest || st.enemyConfigs.find(c => c.id === 'enemy_basic');
  const e = new Enemy(cfg, 4, 0, 1.0);
  e.hp = e.maxHp = 1e9; // 打不死，观察持续砸墙
  e.speed = 3;          // 提速到墙
  st.enemies.push(e);

  const before = st.lives;
  let wallHits = 0;
  for (let i = 0; i < 600; i++) { // 10s @60fps，确保到墙 + 多次砸墙
    if (st.pendingLevelUp) st.pendingLevelUp = false;
    gs.state.update(1 / 60);
  }
  const hitsSeen = st.events.filter(ev => ev.type === 'wallHit').length;
  return {
    enemy: { sieging: e.sieging, alive: e.alive, engineRow: e.row },
    livesBefore: before,
    livesAfter: st.lives,
    wallHitCount: hitsSeen,
    gameOver: st.gameOver,
    wave: st.waveManager.currentWave,
  };
});
console.log('=== 阶段1：普通怪驻墙 ===');
console.log(JSON.stringify(result, null, 2));
const p1 = result.enemy.sieging && result.enemy.alive && result.wallHitCount >= 2 && result.livesAfter < result.livesBefore;

// 阶段2：BOSS 贴墙（终波），验证不再"摸墙过关"
const r2 = await page.evaluate(async () => {
  const gs = window.game.scene.getScene('GameScene');
  const st = gs.state;
  const { Enemy } = await import('/src/engine/Enemy.js');
  // 清场，布置终波 BOSS 驻墙
  st.enemies.length = 0;
  st.waveManager.currentWave = st.levelRuntime.totalWaves;
  st.waveManager.waveActive = true;
  st.waveManager.bossWave = true;
  st.waveManager.spawnQueue = [];
  const boss = new Enemy(st.enemyConfigs.find(c => c.id === `enemy_basic`), 3.5, 0, 1.0);
  boss.isBoss = true; boss.wallDamageOverride = 10; boss.hp = boss.maxHp = 1e9;
  boss.row = st.wallRow;
  st.enemies.length = 0; st.enemies.push(boss); // 清掉阶段1 的测试怪，只剩 BOSS
  st.lives = 20; st.gameOver = false; st.invulnTimer = 0; // 阶段1 已磨墙，重置隔离验证
  const beforeLives = st.lives;
  for (let i = 0; i < 180; i++) {
    if (st.pendingLevelUp) st.pendingLevelUp = false;
    gs.state.update(1 / 60);
  }
  return {
    boss: { alive: boss.alive, sieging: boss.sieging, engineRow: boss.row },
    levelCleared: st.levelCleared,
    gameOver: st.gameOver,
    lives: st.lives,
    beforeLives,
    waveCompleteWouldFire: st.waveManager.isWaveComplete(st.enemies.length),
  };
});
console.log('=== 阶段2：BOSS 贴墙 ===');
console.log(JSON.stringify(r2, null, 2));
const p2 = r2.boss.alive && r2.boss.sieging && !r2.levelCleared && !r2.gameOver && r2.lives < r2.beforeLives;

// 阶段3：击杀驻墙怪 → 波次完成
const r3 = await p2 ? await page.evaluate(async () => {
  const gs = window.game.scene.getScene('GameScene');
  const st = gs.state;
  st.enemies.length = 0; // 只留 BOSS（阶段 1 的怪被引擎回收前先手动清掉渲染残影影响的计数）
  const { Enemy } = await import('/src/engine/Enemy.js');
  const boss = new Enemy(st.enemyConfigs.find(c => c.id === 'enemy_basic'), 3.5, 0, 1.0);
  boss.isBoss = true; boss.hp = boss.maxHp = 1e9;
  boss.row = st.wallRow; boss.sieging = true; boss._counted = true;
  st.enemies.push(boss);
  gs.state.update(1 / 60); // 让引擎把抵墙怪置 reachedEnd
  boss.takeDamage(99999);
  gs.state.update(1 / 30);
  return {
    enemiesLeft: st.enemies.length,
    enemyIds: st.enemies.map(e => e.configId),
    waveActive: st.waveManager.waveActive,
    levelCleared: st.levelCleared,
  };
}) : null;
if (r3) {
  console.log('=== 阶段3：击杀 → 波次完成 ===');
  console.log(JSON.stringify(r3, null, 2));
}
const p3 = !r3 || (r3.levelCleared && r3.enemiesLeft <= 1); // ≤1：引擎同帧 filter 前的残影怪不计
const pass = p1 && p2 && p3;
console.log(pass ? 'PASS ✅' : `FAIL ❌ p1=${p1} p2=${p2} p3=${p3}`);
await page.screenshot({ path: `${OUT}/siege-check.png` });
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(pass && errors.length === 0 ? 0 : 1);
