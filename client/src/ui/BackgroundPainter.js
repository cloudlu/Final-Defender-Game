import { GAME_WIDTH, GAME_HEIGHT, GRID } from '../engine/GridConstants.js';

/**
 * BackgroundPainter: Canvas 离屏渲染战场背景（一次生成，作为 texture 使用）。
 * 分层：夜空渐变 → 月亮星群 → 远景城市废墟剪影 → 地面纹理+弹坑 → 雾气。
 *
 * v9.21 主题化：20 章各一套配色（chapters.json.bg），按章缓存 texture（`battle_bg_ch<N>`）。
 * 缺省主题 = 原"荒郊夜袭"配色，保证无参数时视觉不变。
 */
export const DEFAULT_BG_THEME = {
  sky: ['#5bb8ff', '#8fd3ff', '#c9ecff'],
  ground: ['#7ed957', '#4fb84a'],
  moon: '#fff6c8',
  fog: 'rgba(255,255,255,0.18)',
  ruinDensity: 0.5,
  craters: 9,
  lights: 'rgba(255,200,100,0.35)',
};

/** v9.49 Q 版化：把章节主题色提亮/提饱和（不动 chapters.json，绘制时实时调）。
 *  原主题是暗黑夜色（#0a0a1e 这种），Q 版要的是"明亮卡通"：
 *  - 提亮：与白色按 lighten 比例混合（暗色抬得更多：按 1-亮度 加权）
 *  - 提饱和：各通道远离灰度（均值）sat 倍 */
export function qbrite(hex, { lighten = 0.55, sat = 1.35 } = {}) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  // 越暗抬得越多：#0a0a1e（lum≈0.06）→ 混白 ~0.52；#c8d8f0（lum≈0.83）→ 几乎不混
  const k = lighten * (1 - lum);
  r = r + (255 - r) * k; g = g + (255 - g) * k; b = b + (255 - b) * k;
  const mean = (r + g + b) / 3;
  r = mean + (r - mean) * sat; g = mean + (g - mean) * sat; b = mean + (b - mean) * sat;
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${cl(r)},${cl(g)},${cl(b)})`;
}

/** v9.50 Q 版"白天化"：暗夜主题（S1 #0a0a1e）经 qbrite 后是 rgb(149,149,161) 灰紫阴天——深夜色的色度太弱，
 *  纯提饱和救不回来。改为：**白天基准天空色 + 章节色调偏移**——
 *  基准 = 明亮晴空 ['#4fb3ff', '#8fd3ff', '#d6f0ff']（顶→地平线渐浅）；章节色只取其"相对灰度的偏向"（r-g / b-g）
 *  按 strength 混入：S1 蓝紫夜 → 偏蓝的晴空；S3 红色主题 → 偏橙的午后；无偏向 → 标准晴空。保留章节差异又不失明亮 */
export const QDAY_SKY = ['#4fb3ff', '#8fd3ff', '#d6f0ff'];
export function qday(hex, idx = 0) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mean = (r + g + b) / 3 || 1;
  // 章节色相对灰度的偏向（-1..1）：+ 表示该通道强
  const dr = (r - mean) / mean, db = (b - mean) / mean;
  const base = QDAY_SKY[Math.min(idx, QDAY_SKY.length - 1)];
  const m = /#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(base);
  const [br, bg, bb] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  const dg = Math.max(-1, Math.min(1, (g - mean) / mean));
  const strength = 38; // 偏向 ±1 时通道偏移 ±38（蓝紫夜 #0a0a1e：db≈+1.5 → clamp 1 → b +38；红主题 #3a0a0a：db≈-1 → b -38）
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${cl(br + dr * strength)},${cl(bg + dg * strength * 0.5)},${cl(bb + db * strength)})`;
}

/** 地面专用：把任意土色变成"章节色调的草地"——白天基准草绿 × 章节色偏向（r 偏强→偏黄绿、b 偏强→偏蓝绿） */
export function qgreen(hex, { lightness = 0.62, sat = 0.55 } = {}) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mean = (r + g + b) / 3 || 1;
  // 基准草绿 (110,205,95)，按原色亮度微调明暗（lum 0.1~0.9 → ×0.92~1.08），按 r/b 相对灰度的偏向决定偏黄还是偏蓝绿
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const dr = Math.max(-1, Math.min(1, (r - mean) / mean));
  const db = Math.max(-1, Math.min(1, (b - mean) / mean));
  const L = lightness * (0.92 + lum * 0.16);
  const R = L * 255 * (0.70 + dr * sat * 0.5);
  const G = L * 255 * (1.30 + sat * 0.1);
  const B = L * 255 * (0.60 + db * sat * 0.5);
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${cl(R)},${cl(G)},${cl(B)})`;
}

/**
 * @param {Phaser.Scene} scene
 * @param {object} [theme] 章节背景主题
 * @param {number} [chapterId] 章节号（texture 缓存键）；缺省用 'default'
 */
export function paintBattleBackground(scene, theme = null, chapterId = null) {
  const raw = { ...DEFAULT_BG_THEME, ...(theme || {}) };
  // v9.49 Q 版化：章节色保留 hue，亮度和饱和度抬到卡通区间。
  // 地面：原主题是暗棕/灰土色，Q 版要草地——先向绿色拉（hue 偏移），再提亮
  const t = {
    ...raw,
    sky: raw.sky.map((c, i) => qday(c, i)), // v9.50：qbrite→qday（白天基准 + 章节色偏向，不再灰紫阴天）
    ground: raw.ground.map(c => qgreen(c)),
    moon: raw.moon,
    fog: 'rgba(255,255,255,0.14)',
    craters: 0, // 弹坑是暗黑元素，Q 版改为花丛（见第 6 层）
  };
  const key = chapterId ? `battle_bg_ch${chapterId}` : 'battle_bg';
  if (scene.textures.exists(key)) {
    return scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(0);
  }
  const canvas = document.createElement('canvas');
  canvas.width = GAME_WIDTH;
  canvas.height = GAME_HEIGHT;
  const ctx = canvas.getContext('2d');
  const W = GAME_WIDTH, H = GAME_HEIGHT;

  // === 1. 天空渐变（明亮三色） ===
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.55);
  sky.addColorStop(0, t.sky[0]);
  sky.addColorStop(0.6, t.sky[1]);
  sky.addColorStop(1, t.sky[2]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H * 0.55);

  // === 2. 太阳/月亮 + 光晕（完整露出在天空带中央偏右）。
  // v9.50b：尺寸按天空带高度等比缩放（band = HUD 下方 48 → 地平线）——布局再调顶部不会缩水/撑爆。
  // 原版 r=34（天空 82px）；带高 80 时 r=30、云 40~68，与原版观感一致
  const groundTop = GRID.OFFSET_Y - 44; // 地平线：敌人区上方 44px 的草地边缘
  const band = Math.max(30, groundTop - 48); // 天空带高度
  const moonX = W * 0.74, moonR = band * 0.375;
  const moonY = 48 + band / 2; // 天空带垂直居中
  const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.6, moonX, moonY, moonR * 2.6);
  halo.addColorStop(0, hexToRgba(t.moon, 0.35));
  halo.addColorStop(1, hexToRgba(t.moon, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(moonX - moonR * 3, moonY - moonR * 3, moonR * 6, moonR * 6);
  ctx.fillStyle = t.moon;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();
  // 卡通环形山：浅色圆斑（随半径缩放）
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.arc(moonX - moonR * 0.3, moonY - moonR * 0.2, moonR * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(moonX + moonR * 0.25, moonY + moonR * 0.22, moonR * 0.12, 0, Math.PI * 2); ctx.fill();

  // === 3. 卡通云朵（替代星星：Q 版白天用几团圆头云）。
  // 只画在天空带、避开太阳周围（否则像"房子"堆在顶部）；数量 4 朵、尺寸随带高等比
  const cloudR = Math.max(10, band * 0.55); // 云宽基准
  for (let i = 0; i < 4; i++) {
    // x 在太阳左侧 2/3 区域随机，不与太阳重叠
    const cw = cloudR * (0.7 + Math.random() * 0.5);
    const cyTop = 50 + cw * 0.4; // 云顶（最高圆的顶）不越过 HUD 下沿 48
    const cx = Math.random() * W * 0.6, cy = cyTop + Math.random() * Math.max(4, groundTop - 10 - cyTop - cw * 0.16);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    for (const [dx, dy, r] of [[-cw * 0.35, 0, cw * 0.22], [0, -cw * 0.1, cw * 0.3], [cw * 0.35, 0, cw * 0.22]]) {
      ctx.beginPath(); ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillRect(cx - cw * 0.35, cy, cw * 0.7, cw * 0.16);
  }

  // === 4. 远景：v9.49 曾把小镇 skyline 画到地平线上，结果和太阳/云挤在 60px 天空带里成了一排"奇怪的房子"。
  // 原版（v9.48 之前）的废墟剪影 baseY=H*0.42 在地面之下，从来没显示过——顶部本来就只有天空+月亮+星星。
  // 还原：不画远景剪影。Q 版的"小镇感"交给中景小树（第 7 节）承担。

  // === 5. 地面：草地（亮绿渐变 + 浅色格纹营造"游戏棋盘"感） ===
  // v9.50：地面从地平线开始，远处偏黄绿、近处偏深绿——制造纵深，避免整屏一色
  const ground = ctx.createLinearGradient(0, groundTop, 0, H);
  ground.addColorStop(0, mixHex(t.ground[0], '#c8e070', 0.35)); // 远：偏黄绿（受光）
  ground.addColorStop(0.35, t.ground[0]);
  ground.addColorStop(1, t.ground[1]);
  ctx.fillStyle = ground;
  ctx.fillRect(0, groundTop, W, H - groundTop);
  // 地平线柔化：草地上边缘 16px 向天空底色渐隐（硬切的一条线在 Q 版亮色下很扎眼）
  const horizon = ctx.createLinearGradient(0, groundTop - 16, 0, groundTop);
  horizon.addColorStop(0, hexToRgba(t.sky[2], 0));
  horizon.addColorStop(1, hexToRgba(t.sky[2], 0.55));
  ctx.fillStyle = horizon;
  ctx.fillRect(0, groundTop - 16, W, 16);
  // 草地格纹（棋盘格，与敌人行走网格对齐，浅色 alpha 很低只是暗示）。
  // 只画敌人区 ROWS 行——多画一行会在城墙下方多出一条格子带，看起来像"玩家区域变大了"（用户反馈 v9.50）
  const cell = GRID.CELL_SIZE;
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let r = 0; r < GRID.ROWS; r++) {
    for (let c = 0; c < GRID.COLS; c++) {
      if ((r + c) % 2 === 0) ctx.fillRect(GRID.OFFSET_X + c * cell, GRID.OFFSET_Y + r * cell, cell, cell);
    }
  }
  // 草丛簇
  for (let i = 0; i < 120; i++) {
    const x = Math.random() * W;
    const y = groundTop + Math.random() * (H - groundTop);
    ctx.strokeStyle = `rgba(255,255,255,${0.12 + Math.random() * 0.15})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x - 2, y - 4);
    ctx.moveTo(x, y); ctx.lineTo(x + 2, y - 5);
    ctx.stroke();
  }

  // === 6. 花丛点缀（替代弹坑） ===
  const flowerColors = ['#ff8fb1', '#ffd166', '#ffffff', '#c77dff', '#ff6b6b'];
  for (let i = 0; i < 18; i++) {
    const x = 30 + Math.random() * (W - 60);
    const y = groundTop + 30 + Math.random() * (H - groundTop - 70);
    const col = flowerColors[Math.floor(Math.random() * flowerColors.length)];
    ctx.fillStyle = col;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * 3, y + Math.sin(a) * 3, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#ffdd44';
    ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
  }

  // === 7. 中景：卡通小树（替代残骸剪影） ===
  const drawTree = (x, y, scale) => {
    ctx.fillStyle = '#a0703c';
    roundRect(ctx, x - 4 * scale, y - 22 * scale, 8 * scale, 24 * scale, 2);
    ctx.fillStyle = '#3fbf5a';
    for (const [dx, dy, r] of [[0, -30, 16], [-12, -22, 12], [12, -22, 12]]) {
      ctx.beginPath(); ctx.arc(x + dx * scale, y + dy * scale, r * scale, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.arc(x - 5 * scale, y - 34 * scale, 6 * scale, 0, Math.PI * 2); ctx.fill();
  };
  drawTree(70, H * 0.62, 1.0);
  drawTree(W - 80, H * 0.6, 0.85);

  // === 8. 顶部柔和雾（白色，很淡） ===
  const fog = ctx.createLinearGradient(0, 0, 0, 130);
  fog.addColorStop(0, t.fog);
  fog.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, W, 130);

  scene.textures.addCanvas(key, canvas);
  return scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(0);
}

/** 圆角矩形路径（Canvas 无原生 fillRoundRect 的兼容写法） */
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
  ctx.fill();
}

/** '#rrggbb' → 'rgba(r,g,b,a)' */
/** 解析 '#rgb' / '#rrggbb' / 'rgb(r,g,b)' → [r,g,b]（v9.50：qday/qgreen 输出 rgb() 字符串，旧版只认 #hex） */
export function parseColor(c) {
  const s = String(c).trim();
  const m = /^rgb\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)\)/.exec(s);
  if (m) return [+m[1], +m[2], +m[3]];
  const h = s.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexToRgba(hex, a) {
  const [r, g, b] = parseColor(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** 两个颜色（'#rrggbb' 或 'rgb()'）按比例混合 */
export function mixHex(a, b, t) {
  const pa = parseColor(a), pb = parseColor(b);
  const ch = (i) => Math.round(pa[i] * (1 - t) + pb[i] * t);
  return `rgb(${ch(0)},${ch(1)},${ch(2)})`;
}
