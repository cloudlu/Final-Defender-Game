import { GAME_WIDTH, GAME_HEIGHT, GRID } from '../engine/GridConstants.js';
import { themeForChapter, Q_THEMES } from './BgThemes.js';

/**
 * BackgroundPainter: Canvas 离屏渲染战场背景（一次生成，作为 texture 使用）。
 * 分层：天空渐变 → 太阳/月亮 → 卡通云 → 远景剪影 → 地面+格纹+花丛 → 中景 → 顶部柔雾。
 *
 * v9.21 主题化：20 章各一套配色（chapters.json.bg），按章缓存 texture（`battle_bg_ch<N>`）。
 * v9.51：Q 版白天化改为**按章节叙事 8 套主题**（BgThemes.js），不再从 chapters.json 暗夜色推导；
 *        chapters.json 不动（原 bg 仍供 AmbientLayer 天气层使用）。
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
  // v9.51：Q 版背景按章节叙事走 8 套主题（BgThemes.js），不再从 chapters.json 的暗夜色数学推导
  // （v9.50 的 qday 把 20 章统一抬到晴天基准，章节区别只剩色相 ±38/255——玩家看不出来）。
  // chapters.json 不动：原 bg 仍给 AmbientLayer 天气层等旧路径用。
  const q = themeForChapter(chapterId);
  const t = {
    sky: q.sky, ground: q.ground, sun: q.sun,
    fog: 'rgba(255,255,255,0.14)',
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

  // === 1. 天空渐变（主题三色） ===
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.55);
  sky.addColorStop(0, t.sky[0]);
  sky.addColorStop(0.6, t.sky[1]);
  sky.addColorStop(1, t.sky[2]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H * 0.55);

  // === 1b. 星星（仅 night 主题） ===
  if (q.stars) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < q.stars; i++) {
      const sx = Math.random() * W, sy = 48 + Math.random() * Math.max(10, GRID.OFFSET_Y - 44 - 60);
      ctx.beginPath(); ctx.arc(sx, sy, Math.random() < 0.2 ? 1.6 : 1, 0, Math.PI * 2); ctx.fill();
    }
  }

  // === 2. 太阳/月亮 + 光晕（完整露出在天空带中央偏右）。
  // 尺寸按天空带高度等比缩放（band = HUD 下方 48 → 地平线）——布局再调顶部不会缩水/撑爆
  const groundTop = GRID.OFFSET_Y - 44; // 地平线：敌人区上方 44px 的草地边缘
  const band = Math.max(30, groundTop - 48); // 天空带高度
  const moonX = W * 0.74, moonR = band * (q.sunKind === 'moon' ? 0.34 : 0.375);
  const moonY = 48 + band / 2; // 天空带垂直居中
  const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.6, moonX, moonY, moonR * 2.6);
  halo.addColorStop(0, hexToRgba(t.sun, 0.35));
  halo.addColorStop(1, hexToRgba(t.sun, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(moonX - moonR * 3, moonY - moonR * 3, moonR * 6, moonR * 6);
  ctx.fillStyle = t.sun;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();
  // 卡通环形山/耀斑：浅色圆斑（随半径缩放）
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.arc(moonX - moonR * 0.3, moonY - moonR * 0.2, moonR * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(moonX + moonR * 0.25, moonY + moonR * 0.22, moonR * 0.12, 0, Math.PI * 2); ctx.fill();

  // === 3. 卡通云朵（storm 主题：7 朵又低又灰可以盖住太阳；其它 4 朵小白云避开太阳；夜空主题不画云）。
  // 只画在天空带；尺寸随带高等比
  const stormy = q === Q_THEMES.storm;
  const cloudCount = q.sunKind === 'moon' ? 0 : stormy ? 7 : 4;
  const cloudR = Math.max(10, band * (stormy ? 0.7 : 0.55)); // 云宽基准
  for (let i = 0; i < cloudCount; i++) {
    const cw = cloudR * (0.7 + Math.random() * 0.5);
    const cyTop = 50 + cw * 0.4; // 云顶（最高圆的顶）不越过 HUD 下沿 48
    const cx = stormy ? Math.random() * W : Math.random() * W * 0.6; // 风暴云可以盖住太阳
    const cy = cyTop + Math.random() * Math.max(4, groundTop - 10 - cyTop - cw * 0.16);
    ctx.fillStyle = stormy ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.8)';
    for (const [dx, dy, r] of [[-cw * 0.35, 0, cw * 0.22], [0, -cw * 0.1, cw * 0.3], [cw * 0.35, 0, cw * 0.22]]) {
      ctx.beginPath(); ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillRect(cx - cw * 0.35, cy, cw * 0.7, cw * 0.16);
  }

  // === 4. 远景剪影（主题决定类型；几何图形拼的卡通轮廓，baseY = 地平线，高度 ≤ band×0.6 不挤太阳）
  drawFarLayer(ctx, q, W, groundTop, band);

  // === 5. 地面：主题两色渐变（远处受光偏 groundTint、近处深） + 浅色格纹营造"游戏棋盘"感 ===
  const ground = ctx.createLinearGradient(0, groundTop, 0, H);
  ground.addColorStop(0, mixHex(t.ground[0], q.groundTint, 0.35)); // 远：受光
  ground.addColorStop(0.35, t.ground[0]);
  ground.addColorStop(1, t.ground[1]);
  ctx.fillStyle = ground;
  ctx.fillRect(0, groundTop, W, H - groundTop);
  // 地平线柔化：草地上边缘 16px 向天空底色渐隐（硬切的一条线在 Q 版亮色下很扎眼）
  const horizon = ctx.createLinearGradient(0, groundTop - 16, 0, groundTop);
  horizon.addColorStop(0, hexToRgba(t.sky[2], 0));
  horizon.addColorStop(1, hexToRgba(t.sky[2], q.horizonHaze));
  ctx.fillStyle = horizon;
  ctx.fillRect(0, groundTop - 16, W, 16);
  // 草地格纹（棋盘格，与敌人行走网格对齐，浅色 alpha 很低只是暗示）。
  // 只画敌人区 ROWS 行——多画一行会在城墙下方多出一条格子带，看起来像"玩家区域变大了"（用户反馈 v9.50）
  const cell = GRID.CELL_SIZE;
  ctx.fillStyle = q.checker;
  for (let r = 0; r < GRID.ROWS; r++) {
    for (let c = 0; c < GRID.COLS; c++) {
      if ((r + c) % 2 === 0) ctx.fillRect(GRID.OFFSET_X + c * cell, GRID.OFFSET_Y + r * cell, cell, cell);
    }
  }
  // 草丛簇
  for (let i = 0; i < 120; i++) {
    const x = Math.random() * W;
    const y = groundTop + Math.random() * (H - groundTop);
    ctx.strokeStyle = `rgba(${q.grassTint},${0.12 + Math.random() * 0.15})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x - 2, y - 4);
    ctx.moveTo(x, y); ctx.lineTo(x + 2, y - 5);
    ctx.stroke();
  }

  // === 6. 花丛点缀（替代弹坑；主题花色） ===
  const flowerColors = q.flowers;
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

  // === 7. 中景（主题决定：小树/发光蘑菇/枯树/电线杆/水泥块/尖刺/樱花/松树） ===
  drawMidLayer(ctx, q, W, H);

  // === 8. 顶部柔和雾（白色，很淡） ===
  const fog = ctx.createLinearGradient(0, 0, 0, 130);
  fog.addColorStop(0, t.fog);
  fog.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, W, 130);

  scene.textures.addCanvas(key, canvas);
  return scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(0);
}

// ==================== v9.51 主题远景/中景（几何图形拼的卡通剪影） ====================

/** 远景：baseY = 地平线，露出高度 ≤ band×0.5，太阳附近再压低（不挤太阳）。
 *  颜色 = 天空底色调深（大气透视：远层只比天略深，近层再深一档） */
function drawFarLayer(ctx, q, W, groundTop, band) {
  const [r, g, b] = parseColor(q.sky[2]);
  const far = `rgb(${Math.round(r * 0.84)},${Math.round(g * 0.88)},${Math.round(b * 0.9)})`;   // 远：只比天略深
  const near = `rgb(${Math.round(r * 0.66)},${Math.round(g * 0.72)},${Math.round(b * 0.76)})`;  // 近：深一档
  const maxH = band * 0.5;
  const sunX = W * 0.74;                      // 太阳 x（与第 2 节一致）；附近元素压低避让
  const heightAt = (x, base) => (Math.abs(x - sunX) < 70 ? base * 0.45 : base); // 太阳正下方只留矮轮廓
  const tri = (x, w, h, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, groundTop); ctx.lineTo(x + w / 2, groundTop - h); ctx.lineTo(x + w, groundTop); ctx.closePath(); ctx.fill(); };
  const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const circ = (x, y, r2, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r2, 0, Math.PI * 2); ctx.fill(); };
  // 圆头山丘：露出高度 h → 圆心在 groundTop + r - h（只露上截，下截被草地盖住）
  const hill = (x, w, h, color) => {
    const rr = (w * w / 4 + h * h) / (2 * h); // 过 (±w/2, 0) 和 (0, -h) 的圆半径
    circ(x, groundTop + rr - h, rr, color);
  };

  switch (q.far) {
    case 'hills': {
      // 两层圆头远山（远层宽而矮、近层窄而略高）+ 几个小屋顶
      for (let x = -30; x < W + 60; x += 135) hill(x + 60, 170, heightAt(x + 60, maxH * 0.85), far);
      for (let x = -60; x < W + 60; x += 110) hill(x + 50, 110, heightAt(x + 50, maxH * 0.6), near);
      for (let i = 0; i < 5; i++) {
        const x = 30 + Math.random() * (W - 60);
        if (Math.abs(x - sunX) < 60) continue;
        const w = 14 + Math.random() * 8, h = 9 + Math.random() * 5;
        rect(x, groundTop - h, w, h, near); tri(x - 3, w + 6, 7, near);
      }
      break;
    }
    case 'mushrooms': {
      // 巨型蘑菇：粗茎 + 大圆盖 + 白点（总高含盖 ≤ maxH）
      for (let i = 0; i < 4; i++) {
        const x = 50 + i * 140 + Math.random() * 30, s = 0.7 + Math.random() * 0.4;
        const total = heightAt(x, maxH) * s, stemH = total * 0.55, capR = total * 0.5;
        rect(x - stemH * 0.22, groundTop - stemH, stemH * 0.44, stemH, far);
        ctx.fillStyle = near; ctx.beginPath(); ctx.arc(x, groundTop - stemH, capR, Math.PI, 0); ctx.closePath(); ctx.fill();
        circ(x - capR * 0.4, groundTop - stemH - capR * 0.3, capR * 0.16, 'rgba(255,255,255,0.35)');
        circ(x + capR * 0.3, groundTop - stemH - capR * 0.45, capR * 0.12, 'rgba(255,255,255,0.35)');
      }
      break;
    }
    case 'volcano': {
      // 两座火山：梯形山体 + 平顶火山口 + 熔岩流 + 烟（烟可以高出山体，很淡）
      const volc = (x, w, h, body) => {
        ctx.fillStyle = body; ctx.beginPath();
        ctx.moveTo(x - w / 2, groundTop); ctx.lineTo(x - w * 0.12, groundTop - h); ctx.lineTo(x + w * 0.12, groundTop - h); ctx.lineTo(x + w / 2, groundTop); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ff6a3d'; ctx.fillRect(x - w * 0.12, groundTop - h - 2, w * 0.24, 4); // 火山口熔岩
        ctx.beginPath(); ctx.moveTo(x - w * 0.06, groundTop - h); ctx.lineTo(x + w * 0.02, groundTop - h); ctx.lineTo(x + w * 0.1, groundTop - h * 0.3); ctx.lineTo(x + w * 0.04, groundTop - h * 0.3); ctx.closePath(); ctx.fill(); // 熔岩流
        for (let k = 1; k <= 3; k++) circ(x + (Math.random() - 0.5) * 8, groundTop - h - k * 9, 5 + k * 2.5, `rgba(255,255,255,${0.2 - k * 0.05})`); // 烟
      };
      volc(110, 170, heightAt(110, maxH * 0.95), far);
      volc(W - 120, 140, heightAt(W - 120, maxH * 0.75), near);
      break;
    }
    case 'pylons': {
      // 高压电塔：三角桁架 + 横臂（storm 天空很浅、云又多——用比 near 更深一档的颜色才看得清）
      const deep = `rgb(${Math.round(r * 0.45)},${Math.round(g * 0.52)},${Math.round(b * 0.6)})`;
      const pylon = (x, h, color) => {
        ctx.strokeStyle = color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x - h * 0.22, groundTop); ctx.lineTo(x, groundTop - h); ctx.lineTo(x + h * 0.22, groundTop); ctx.stroke();
        for (let k = 1; k <= 4; k++) { const yy = groundTop - h * k / 5, ww = h * 0.22 * (1 - k / 5); ctx.beginPath(); ctx.moveTo(x - ww, yy); ctx.lineTo(x + ww, yy); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(x - h * 0.3, groundTop - h * 0.75); ctx.lineTo(x + h * 0.3, groundTop - h * 0.75); ctx.stroke();
      };
      pylon(60, heightAt(60, maxH * 0.95), deep); pylon(190, heightAt(190, maxH * 0.75), deep); pylon(300, heightAt(300, maxH * 0.6), near);
      break;
    }
    case 'ruins': {
      // 断墙高楼：参差矩形 + 窗洞（用天空色挖洞）；太阳前方只留矮楼
      for (let i = 0; i < 6; i++) {
        const x = i * 92 + Math.random() * 16 - 8, w = 44 + Math.random() * 26;
        const h = heightAt(x + w / 2, maxH * (0.45 + Math.random() * 0.55));
        const color = i % 2 ? far : near;
        rect(x, groundTop - h, w, h, color);
        rect(x + w * 0.6, groundTop - h, w * 0.4, h * 0.2, q.sky[2]); // 顶部参差：挖掉一角
        ctx.fillStyle = hexToRgba(q.sky[2], 0.5);
        for (let wy = groundTop - h + 8; wy < groundTop - 6; wy += 12) for (let wx = x + 6; wx < x + w - 8; wx += 12) ctx.fillRect(wx, wy, 5, 6);
      }
      break;
    }
    case 'crystals': {
      // 悬浮水晶：菱形 + 发光，不同高度漂浮（夜空主题：月亮在右上，水晶避开）
      for (let i = 0; i < 6; i++) {
        const x = 30 + i * 70 + Math.random() * 20;
        if (Math.abs(x - sunX) < 55) continue;
        const h = 16 + Math.random() * 14, y = groundTop - 14 - Math.random() * Math.max(10, maxH - 30);
        ctx.fillStyle = i % 2 ? '#c77dff' : '#9b5cff';
        ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x + h * 0.4, y); ctx.lineTo(x, y + h * 0.5); ctx.lineTo(x - h * 0.4, y); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.4)';
        ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x + h * 0.15, y - h * 0.3); ctx.lineTo(x, y); ctx.lineTo(x - h * 0.15, y - h * 0.3); ctx.closePath(); ctx.fill();
      }
      // 地面尖晶簇
      for (const x of [50, 170, 290]) { tri(x - 12, 24, 18 + Math.random() * 10, near); tri(x - 2, 14, 26 + Math.random() * 8, near); }
      break;
    }
    case 'sakuraHills': {
      // 圆头山丘 + 樱花树团
      for (let x = -40; x < W + 60; x += 150) hill(x + 70, 190, heightAt(x + 70, maxH * 0.8), far);
      for (let i = 0; i < 7; i++) {
        const x = 25 + Math.random() * (W - 50);
        if (Math.abs(x - sunX) < 60) continue;
        const y = groundTop - 6 - Math.random() * 12;
        circ(x, y, 11 + Math.random() * 5, '#ffc0d4'); circ(x - 7, y + 3, 8, '#ffd1dc');
      }
      break;
    }
    case 'windmills': {
      // 圆头山丘 + 两座风车（塔 + 四叶）
      for (let x = -40; x < W + 60; x += 140) hill(x + 60, 170, heightAt(x + 60, maxH * 0.8), far);
      const mill = (x, h, color) => {
        ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x - h * 0.16, groundTop); ctx.lineTo(x - h * 0.1, groundTop - h); ctx.lineTo(x + h * 0.1, groundTop - h); ctx.lineTo(x + h * 0.16, groundTop); ctx.closePath(); ctx.fill();
        const cy = groundTop - h, R = h * 0.4;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.6; ctx.beginPath(); ctx.moveTo(x, cy); ctx.lineTo(x + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke(); }
        circ(x, cy, 3, color);
      };
      mill(110, heightAt(110, maxH * 0.9), near); mill(240, heightAt(240, maxH * 0.7), near);
      break;
    }
    default: break;
  }
}

/** 中景：两三个大一点的元素，放在战斗区两侧（y≈H×0.6，不挡敌人区中间） */
function drawMidLayer(ctx, q, W, H) {
  const y1 = H * 0.62, y2 = H * 0.6;
  const tree = (x, y, s, trunk, leaf, hi = 'rgba(255,255,255,0.18)') => {
    ctx.fillStyle = trunk; roundRect(ctx, x - 4 * s, y - 22 * s, 8 * s, 24 * s, 2);
    ctx.fillStyle = leaf;
    for (const [dx, dy, r] of [[0, -30, 16], [-12, -22, 12], [12, -22, 12]]) { ctx.beginPath(); ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = hi; ctx.beginPath(); ctx.arc(x - 5 * s, y - 34 * s, 6 * s, 0, Math.PI * 2); ctx.fill();
  };
  switch (q.mid) {
    case 'trees':
      tree(70, y1, 1.0, '#a0703c', '#3fbf5a'); tree(W - 80, y2, 0.85, '#a0703c', '#3fbf5a');
      break;
    case 'glowshrooms': {
      const shroom = (x, y, s, cap) => {
        ctx.fillStyle = '#e8f0d8'; roundRect(ctx, x - 5 * s, y - 18 * s, 10 * s, 20 * s, 3);
        ctx.fillStyle = cap; ctx.beginPath(); ctx.arc(x, y - 18 * s, 16 * s, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.beginPath(); ctx.arc(x - 5 * s, y - 24 * s, 3.5 * s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(160,255,120,0.18)'; ctx.beginPath(); ctx.arc(x, y - 18 * s, 26 * s, 0, Math.PI * 2); ctx.fill(); // 发光
      };
      shroom(70, y1, 1.1, '#7dff9a'); shroom(W - 80, y2, 0.9, '#b6ff5e');
      break;
    }
    case 'deadtrees': {
      const dead = (x, y, s) => {
        ctx.strokeStyle = '#5a3a2a'; ctx.lineWidth = 6 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 34 * s); ctx.stroke();
        ctx.lineWidth = 4 * s;
        ctx.beginPath(); ctx.moveTo(x, y - 22 * s); ctx.lineTo(x - 16 * s, y - 36 * s); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, y - 28 * s); ctx.lineTo(x + 14 * s, y - 44 * s); ctx.stroke();
      };
      dead(70, y1, 1.0); dead(W - 80, y2, 0.9);
      break;
    }
    case 'poles': {
      const pole = (x, y, s) => {
        ctx.fillStyle = '#5a5a60'; ctx.fillRect(x - 3 * s, y - 50 * s, 6 * s, 52 * s);
        ctx.fillRect(x - 14 * s, y - 44 * s, 28 * s, 4 * s);
        ctx.fillStyle = '#3a3a40'; ctx.fillRect(x - 2 * s, y - 50 * s, 4 * s, 3 * s);
      };
      pole(70, y1, 1.0); pole(W - 80, y2, 0.9);
      break;
    }
    case 'rubble': {
      // 废墟水泥块：ruin 地面本身是灰褐，块体要用更深/更浅两档才分得开
      const block = (x, y, w, h, c) => { ctx.fillStyle = c; roundRect(ctx, x, y - h, w, h, 3); ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(x + 2, y - h + 2, w - 4, 3); ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(x, y - h * 0.4, w, 3); };
      block(36, y1, 48, 24, '#7a6a55'); block(66, y1 - 11, 32, 17, '#8f7f68'); block(W - 114, y2, 52, 20, '#7a6a55'); block(W - 82, y2 - 13, 28, 15, '#8f7f68');
      break;
    }
    case 'spikes': {
      const spike = (x, y, w, h) => { ctx.fillStyle = '#4a2f7a'; ctx.beginPath(); ctx.moveTo(x - w / 2, y); ctx.lineTo(x, y - h); ctx.lineTo(x + w / 2, y); ctx.closePath(); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x + w / 2, y); ctx.lineTo(x + w * 0.1, y); ctx.closePath(); ctx.fill(); };
      spike(60, y1, 22, 36); spike(80, y1 + 4, 14, 22); spike(W - 90, y2, 22, 32); spike(W - 70, y2 + 4, 14, 20);
      break;
    }
    case 'sakura':
      tree(70, y1, 1.05, '#8a5a4a', '#ff9ec0', 'rgba(255,255,255,0.35)'); tree(W - 80, y2, 0.9, '#8a5a4a', '#ffb7d0', 'rgba(255,255,255,0.35)');
      break;
    case 'pines': {
      const pine = (x, y, s) => {
        ctx.fillStyle = '#7a5030'; ctx.fillRect(x - 3 * s, y - 12 * s, 6 * s, 14 * s);
        ctx.fillStyle = '#2a8a4a';
        for (let k = 0; k < 3; k++) { const yy = y - 10 * s - k * 14 * s, ww = (26 - k * 6) * s; ctx.beginPath(); ctx.moveTo(x - ww / 2, yy); ctx.lineTo(x, yy - 18 * s); ctx.lineTo(x + ww / 2, yy); ctx.closePath(); ctx.fill(); }
      };
      pine(70, y1, 1.0); pine(W - 80, y2, 0.85);
      break;
    }
    default: break;
  }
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
