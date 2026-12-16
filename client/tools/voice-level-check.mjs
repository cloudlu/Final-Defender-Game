// v9.61 配音响度实机验证：用 OfflineAudioContext 把每个音效真实渲染出来，量峰值/RMS。
// 用法：node client/tools/voice-level-check.mjs（需 dev server 在 :30000；不发声，纯离线渲染）
// 背景：首版 _formant 把两个带通串联（通带不重叠 → 近乎静音），计数"响了 45 次"但人耳听不到。
// 这里以 hit() 为基准：拟声峰值必须 ≥ hit 的 0.8 倍，否则就是"触发了但听不见"。
import { chromium } from 'playwright';

const URL = process.env.URL || 'http://localhost:30000/';
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=swiftshader', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.game?.scene?.isActive('MenuScene'), null, { timeout: 20000 });

const rows = await page.evaluate(async () => {
  const resUrl = performance.getEntriesByType('resource').map(e => e.name).find(u => /\/src\/ui\/AudioSystem\.js/.test(u));
  const { audio } = await import(resUrl);
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const SR = 48000;
  const rnd = Math.random;
  Math.random = () => 0.9; // 绕过 enemyHurt 的 35% 随机省略，量的是"响的时候有多响"
  const stats = (d) => {
    let peak = 0, sum = 0;
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; }
    return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4) };
  };
  const render = async (fn, seconds = 0.7) => {
    const off = new OfflineCtx(1, Math.ceil(SR * seconds), SR);
    // OfflineAudioContext 初始 state 是 suspended，产品代码有 state !== 'running' 守卫——伪造一下
    Object.defineProperty(off, 'state', { get: () => 'running', configurable: true });
    const prev = audio.ctx;
    audio.ctx = off; audio._lastPlay = {};
    try { fn(); } finally { audio.ctx = prev; }
    return stats((await off.startRendering()).getChannelData(0));
  };
  const out = {};
  for (const [k, fn] of Object.entries({
    shoot: () => audio.shoot(), hit: () => audio.hit(), crit: () => audio.crit(), wallHit: () => audio.wallHit(),
    enemyHurt: () => audio.enemyHurt(), enemyHurt_boss: () => audio.enemyHurt(0.6),
    enemyDown: () => audio.enemyDown(), enemyDown_boss: () => audio.enemyDown(0.55), playerHurt: () => audio.playerHurt(),
  })) out[k] = await render(fn);
  Math.random = rnd;
  return out;
});
await browser.close();

const hit = rows.hit.peak || 1e-9;
console.log('音效            峰值    RMS    vs hit');
for (const [k, v] of Object.entries(rows)) {
  const ratio = v.peak / hit;
  const flag = /enemy|player/.test(k) ? (ratio >= 0.8 ? '✓' : '✗ 听不见') : '';
  console.log(`${k.padEnd(16)} ${String(v.peak).padStart(5)}  ${String(v.rms).padStart(6)}  ${ratio.toFixed(2)}x ${flag}`);
}
if (errors.length) { console.log('errors', errors); process.exit(1); }
const bad = Object.entries(rows).filter(([k, v]) => /enemy|player/.test(k) && v.peak / hit < 0.8);
console.log(bad.length ? `FAIL ${bad.map(b => b[0]).join(',')} 低于 hit 的 0.8 倍` : 'PASS 拟声全部可闻');
process.exit(bad.length ? 1 : 0);
