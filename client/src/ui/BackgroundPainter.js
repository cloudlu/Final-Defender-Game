import { GAME_WIDTH, GAME_HEIGHT, GRID } from '../engine/GridConstants.js';

/**
 * BackgroundPainter: Canvas 离屏渲染战场背景（一次生成，作为 texture 使用）。
 * 分层：夜空渐变 → 月亮星群 → 远景城市废墟剪影 → 地面纹理+弹坑 → 雾气。
 *
 * v9.21 主题化：20 章各一套配色（chapters.json.bg），按章缓存 texture（`battle_bg_ch<N>`）。
 * 缺省主题 = 原"荒郊夜袭"配色，保证无参数时视觉不变。
 */
export const DEFAULT_BG_THEME = {
  sky: ['#0a0a1e', '#141433', '#1e1a3e'],
  ground: ['#1c1815', '#12100d'],
  moon: '#e8e8f8',
  fog: 'rgba(90,90,140,0.22)',
  ruinDensity: 0.5,
  craters: 9,
  lights: 'rgba(255,200,100,0.35)',
};

/**
 * @param {Phaser.Scene} scene
 * @param {object} [theme] 章节背景主题
 * @param {number} [chapterId] 章节号（texture 缓存键）；缺省用 'default'
 */
export function paintBattleBackground(scene, theme = null, chapterId = null) {
  const t = { ...DEFAULT_BG_THEME, ...(theme || {}) };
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

  // === 2. 月亮 + 光晕（主题色） ===
  const moonX = W * 0.78, moonY = 90, moonR = 34;
  const halo = ctx.createRadialGradient(moonX, moonY, moonR * 0.5, moonX, moonY, moonR * 3);
  halo.addColorStop(0, hexToRgba(t.moon, 0.25));
  halo.addColorStop(1, hexToRgba(t.moon, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(moonX - moonR * 3, moonY - moonR * 3, moonR * 6, moonR * 6);
  ctx.fillStyle = t.moon;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(120,120,150,0.45)';
  ctx.beginPath(); ctx.arc(moonX - 10, moonY - 8, 6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(moonX + 8, moonY + 6, 4, 0, Math.PI * 2); ctx.fill();

  // === 3. 星星 ===
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * W, y = Math.random() * H * 0.35;
    const a = 0.15 + Math.random() * 0.5;
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fillRect(x, y, Math.random() < 0.2 ? 2 : 1, Math.random() < 0.2 ? 2 : 1);
  }

  // === 4. 远景废墟剪影（密度由主题控制） ===
  const ruinTint = mixHex(t.sky[2], '#000000', 0.55);
  const skyline = (baseY, color, maxH, step, density) => {
    ctx.fillStyle = color;
    let x = -10;
    while (x < W + 10) {
      if (Math.random() > density) { x += step * 0.5; continue; } // 密度：跳过部分楼
      const w = step * (0.6 + Math.random() * 0.9);
      const h = maxH * (0.3 + Math.random() * 0.7);
      ctx.fillRect(x, baseY - h, w, h);
      if (Math.random() < 0.4) {
        ctx.clearRect(x + w * 0.3, baseY - h, w * 0.25, h * 0.15);
        ctx.fillStyle = color;
      }
      if (Math.random() < 0.5) {
        ctx.fillStyle = t.lights;
        for (let wy = baseY - h + 8; wy < baseY - 10; wy += 14) {
          for (let wx = x + 5; wx < x + w - 8; wx += 12) {
            if (Math.random() < 0.15) ctx.fillRect(wx, wy, 4, 5);
          }
        }
        ctx.fillStyle = color;
      }
      x += w + 4;
    }
  };
  skyline(H * 0.42, mixHex(ruinTint, '#ffffff', 0.08), 130, 46, t.ruinDensity);
  skyline(H * 0.46, ruinTint, 90, 60, t.ruinDensity);

  // === 5. 地面 ===
  const groundTop = GRID.OFFSET_Y - 30;
  const ground = ctx.createLinearGradient(0, groundTop, 0, H);
  ground.addColorStop(0, t.ground[0]);
  ground.addColorStop(1, t.ground[1]);
  ctx.fillStyle = ground;
  ctx.fillRect(0, groundTop, W, H - groundTop);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * W;
    const y = groundTop + Math.random() * (H - groundTop);
    const shade = 20 + Math.random() * 30;
    ctx.fillStyle = `rgba(${shade + 15},${shade + 10},${shade},${0.25 + Math.random() * 0.3})`;
    ctx.fillRect(x, y, 1 + Math.random() * 2.5, 1 + Math.random() * 2);
  }

  // === 6. 弹坑（数量由主题控制） ===
  for (let i = 0; i < t.craters; i++) {
    const x = 30 + Math.random() * (W - 60);
    const y = groundTop + 30 + Math.random() * (H - groundTop - 70);
    const r = 12 + Math.random() * 22;
    const crater = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
    crater.addColorStop(0, 'rgba(0,0,0,0.55)');
    crater.addColorStop(0.8, 'rgba(0,0,0,0.3)');
    crater.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = crater;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,110,95,0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.95, r * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // === 7. 中景残骸剪影 ===
  ctx.fillStyle = mixHex(t.ground[1], '#000000', 0.3);
  ctx.beginPath();
  ctx.moveTo(40, H * 0.62);
  ctx.lineTo(60, H * 0.62 - 22);
  ctx.lineTo(105, H * 0.62 - 26);
  ctx.lineTo(130, H * 0.62 - 8);
  ctx.lineTo(132, H * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(W - 90, H * 0.58, 8, 34);
  ctx.fillRect(W - 100, H * 0.58 + 10, 30, 6);

  // === 8. 顶部雾气（主题色） ===
  const fog = ctx.createLinearGradient(0, 0, 0, 130);
  fog.addColorStop(0, t.fog);
  fog.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, W, 130);

  scene.textures.addCanvas(key, canvas);
  return scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(0);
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
