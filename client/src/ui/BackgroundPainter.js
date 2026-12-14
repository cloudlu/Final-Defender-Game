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

/** 地面专用：把任意土色变成"章节色调的草地"——取原色亮度决定深浅，色相向绿偏移并保留一点原色倾向 */
export function qgreen(hex, { lightness = 0.62, sat = 0.55 } = {}) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  // 基准草绿 (110,205,95)，按原色亮度微调明暗，按原色 r/b 偏移决定偏黄还是偏蓝绿（保留章节差异）
  const dr = (r - g) / 255, db = (b - g) / 255; // -1..1
  const L = lightness * (0.75 + lum * 0.5);
  const R = L * 255 * (1 + dr * sat * 0.8);
  const G = L * 255 * (1.08 + sat * 0.15);
  const B = L * 255 * (0.95 + db * sat * 0.8);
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
    sky: raw.sky.map(c => qbrite(c, { lighten: 0.6 })),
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

  // === 2. 太阳/月亮 + 光晕（Q 版：大圆 + 笑脸可选；这里只做柔和光晕） ===
  const moonX = W * 0.78, moonY = 90, moonR = 40;
  const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.5, moonX, moonY, moonR * 3);
  halo.addColorStop(0, hexToRgba(t.moon, 0.35));
  halo.addColorStop(1, hexToRgba(t.moon, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(moonX - moonR * 3, moonY - moonR * 3, moonR * 6, moonR * 6);
  ctx.fillStyle = t.moon;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();
  // 卡通环形山：浅色圆斑
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.arc(moonX - 12, moonY - 8, 7, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(moonX + 10, moonY + 8, 5, 0, Math.PI * 2); ctx.fill();

  // === 3. 卡通云朵（替代星星：Q 版白天不需要星星，用几团圆头云） ===
  for (let i = 0; i < 7; i++) {
    const cx = Math.random() * W, cy = 40 + Math.random() * H * 0.2;
    const cw = 40 + Math.random() * 50;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (const [dx, dy, r] of [[-cw * 0.35, 0, cw * 0.28], [0, -cw * 0.12, cw * 0.36], [cw * 0.35, 0, cw * 0.28]]) {
      ctx.beginPath(); ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillRect(cx - cw * 0.35, cy, cw * 0.7, cw * 0.2);
  }

  // === 4. 远景卡通小镇（替代废墟剪影：圆头房子 + 三角屋顶 + 暖色窗户） ===
  const townColor = mixHex(t.sky[2], '#ffffff', 0.1);
  const townColor2 = mixHex(t.sky[2], '#000000', 0.12);
  const skyline = (baseY, color, maxH, step, density) => {
    let x = -10;
    while (x < W + 10) {
      if (Math.random() > density) { x += step * 0.5; continue; }
      const w = step * (0.6 + Math.random() * 0.9);
      const h = maxH * (0.3 + Math.random() * 0.7);
      // 房身（圆角）
      ctx.fillStyle = color;
      roundRect(ctx, x, baseY - h, w, h, 4);
      // 屋顶（三角，略宽出房身）
      ctx.beginPath();
      ctx.moveTo(x - 4, baseY - h);
      ctx.lineTo(x + w / 2, baseY - h - 12 - Math.random() * 10);
      ctx.lineTo(x + w + 4, baseY - h);
      ctx.closePath();
      ctx.fill();
      // 窗户
      if (Math.random() < 0.6) {
        ctx.fillStyle = t.lights;
        for (let wy = baseY - h + 10; wy < baseY - 10; wy += 16) {
          for (let wx = x + 6; wx < x + w - 10; wx += 14) {
            if (Math.random() < 0.35) { roundRect(ctx, wx, wy, 6, 7, 2); }
          }
        }
      }
      x += w + 6;
    }
  };
  skyline(H * 0.42, townColor, 110, 46, t.ruinDensity);
  skyline(H * 0.46, townColor2, 80, 60, t.ruinDensity);

  // === 5. 地面：草地（亮绿渐变 + 浅色格纹营造"游戏棋盘"感） ===
  const groundTop = GRID.OFFSET_Y - 30;
  const ground = ctx.createLinearGradient(0, groundTop, 0, H);
  ground.addColorStop(0, t.ground[0]);
  ground.addColorStop(1, t.ground[1]);
  ctx.fillStyle = ground;
  ctx.fillRect(0, groundTop, W, H - groundTop);
  // 草地格纹（棋盘格，与敌人行走网格对齐，浅色 alpha 很低只是暗示）
  const cell = GRID.CELL_SIZE;
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let r = 0; r < GRID.ROWS + 1; r++) {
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
function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** 两个 '#rrggbb' 按比例混合 */
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
