import { gridToPixel, GRID, GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { paintBattleBackground } from './BackgroundPainter.js';
import { AmbientLayer } from './AmbientLayer.js';
import { BLEND_ADD } from './EffectsLayer.js';
import { addGlow, glowCircle } from './FxHelper.js';

/**
 * WorldRenderer: 战场静态元素一次性绘制（背景/城墙/英雄造型），并持有英雄的动态部件引用。
 * v9.23：背景之上叠一层环境动态（视差雾带 + 章节天气粒子 + 氛围光）。
 */
export class WorldRenderer {
  constructor(scene, state, { bgTheme = null, chapterId = null, weather = 'none' } = {}) {
    this.scene = scene;
    this.state = state;
    this.bgTheme = bgTheme;
    this.chapterId = chapterId;
    this.drawBackground();
    this.ambient = new AmbientLayer(scene, bgTheme, weather);
    this.drawWall();
    this.drawPlayer();
  }

  drawBackground() {
    // Canvas 预渲染背景（夜空/城市废墟剪影/地面/弹坑/雾），v9.21 按章节主题
    paintBattleBackground(this.scene, this.bgTheme, this.chapterId);
  }

  drawWall() {
    // 城墙横贯整个画布宽度（全宽防御线），英雄在其后方
    // v9.49 Q 版化：灰褐石砖 → 暖色奶油积木砖（圆角、粗缝、顶部彩旗）
    const s = this.state;
    const wallY = GRID.OFFSET_Y + s.wallRow * GRID.CELL_SIZE;
    const wallX = 0, wallW = GAME_WIDTH;
    const w = this.scene.add.graphics();
    const wallH = 22;
    // 底影（积木投在草地上）
    w.fillStyle(0x000000, 0.18);
    w.fillRoundedRect(wallX, wallY + wallH - 4, wallW, 6, 3);
    // 主体：奶油色
    w.fillStyle(0xf4d9a6, 1);
    w.fillRoundedRect(wallX, wallY - 6, wallW, wallH, 4);
    // 积木砖：错缝圆角块，每块随机三种暖色之一
    const brickH = (wallH - 4) / 2;
    const brickW = 44;
    const palette = [0xf7c98b, 0xf4d9a6, 0xefb978];
    for (let row = 0; row < 2; row++) {
      const yy = wallY - 4 + row * brickH;
      const offset = row % 2 === 0 ? 0 : brickW / 2;
      for (let bx = wallX - brickW + offset; bx < wallX + wallW; bx += brickW) {
        w.fillStyle(palette[(Math.floor((bx + 1000) / brickW) + row) % 3], 1);
        w.fillRoundedRect(bx + 2, yy + 1.5, brickW - 4, brickH - 3, 3);
      }
    }
    // 顶部高光
    w.fillStyle(0xffffff, 0.35);
    w.fillRoundedRect(wallX, wallY - 6, wallW, 4, 2);
    // 城垛（圆头齿）
    const merlonW = 18, merlonH = 12;
    const merlonCount = Math.floor(wallW / (merlonW * 1.6));
    for (let i = 0; i <= merlonCount; i++) {
      const mx = wallX + i * (wallW / merlonCount) + merlonW * 0.3;
      w.fillStyle(0xf7c98b, 1);
      w.fillRoundedRect(mx - merlonW / 2, wallY - merlonH - 4, merlonW, merlonH + 4, 5);
      w.fillStyle(0xffffff, 0.3);
      w.fillRoundedRect(mx - merlonW / 2 + 2, wallY - merlonH - 2, merlonW - 4, 3, 2);
      // 彩旗（交替三角旗，挂在新垛上）
      if (i % 2 === 0) {
        const flagCols = [0xff6b6b, 0xffd166, 0x4ecdc4, 0xff8fb1];
        w.fillStyle(flagCols[(i / 2) % 4], 1);
        w.fillTriangle(mx, wallY - merlonH - 4, mx, wallY - merlonH - 20, mx + 14, wallY - merlonH - 15);
        w.lineStyle(1, 0x8a6a3a, 1);
        w.lineBetween(mx, wallY - merlonH - 4, mx, wallY - merlonH - 20);
      }
    }
    w.setDepth(40);
  }

  /**
   * 先锋官（英雄）造型（v9.24）：斗篷法师——身体/披风/头/眼睛/法杖，整体挂 container 随状态动。
   * v9.49 Q 版化：头 ×1.45、眼 ×2 带双高光、身体缩短变圆、加腮红、描边加粗——大头娃娃比例。
   */
  drawPlayer() {
    const pos = gridToPixel(this.state.player.x, this.state.player.y);
    const P = this.scene.add;
    const c = P.container(pos.x, pos.y).setDepth(80);
    this.playerRoot = c;

    // 影子
    P.ellipse(pos.x, pos.y + 16, 28, 8, 0x000000, 0.22).setDepth(78);
    // 脚下光环（呼吸）——v9.50：改成扁椭圆 + 更淡，避免在草地上被读成"一条蓝线"
    this.playerGlow = P.ellipse(0, 15, 36, 10, 0x66aaff, 0.18).setDepth(79);
    c.add(this.playerGlow);
    this.scene.tweens.add({ targets: this.playerGlow, scaleX: 1.15, scaleY: 1.15, alpha: 0.07, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    // 披风（在身体后面，随呼吸轻摆）——Q 版：短而宽的梯形，从肩部垂到脚下。
    // 此前是 triangle(0,8,-14,12,14,12) = 高 12/底宽 28 的扁三角，底边紧贴脚下，
    // 在草地上视觉上就是"玩家站在一条蓝色横线上"（用户反馈 v9.50）。
    const cape = P.polygon(0, 0, [ [-9, -6], [9, -6], [12, 14], [-12, 14] ], 0x3b6fe0, 1);
    cape.setStrokeStyle(2.5, 0x1e3a8a);
    c.add(cape);
    this.playerCape = cape;

    // 身体：圆滚滚的短袍（Q 版：宽 > 高）
    const body = P.ellipse(0, 6, 24, 20, 0x4478e8);
    body.setStrokeStyle(2.5, 0x1e3a8a);
    c.add(body);
    this.playerBody = body;
    // 腰带 + 徽章
    c.add(P.rectangle(0, 9, 22, 3.5, 0x1e3a8a));
    c.add(P.circle(0, 9, 2.6, 0xffd23f));
    // 胸前 V 领高光
    c.add(P.triangle(0, -1, -5, -4, 5, -4, 0x7aa6ff, 0.85));

    // 头（Q 版：大头，直径 26 ≈ 身高的 1.3 倍）
    const head = P.circle(0, -16, 13, 0xffe0c2);
    head.setStrokeStyle(2.5, 0xc89a70);
    c.add(head);
    this.playerHead = head;
    // 兜帽（盖住头顶，露出脸）
    const hood = P.arc(0, -16, 15, 180, 360, false, 0x4478e8);
    hood.setStrokeStyle(2.5, 0x1e3a8a);
    c.add(hood);
    // 眼睛（Q 版：大黑豆眼 + 双高光）
    for (const dx of [-4.8, 4.8]) {
      c.add(P.circle(dx, -16, 3, 0x1a2a4a));
      c.add(P.circle(dx + 0.9, -17.2, 1.2, 0xffffff));
      c.add(P.circle(dx - 0.8, -14.8, 0.6, 0xffffff, 0.8));
    }
    // 腮红
    for (const dx of [-8.5, 8.5]) c.add(P.ellipse(dx, -12, 4.5, 2.8, 0xff9aa2, 0.55));
    // 嘴（微笑弧，Q 版：张开的笑）
    const mouth = P.arc(0, -11, 3.5, 20, 160, false);
    mouth.setStrokeStyle(1.5, 0xb86a4a);
    c.add(mouth);

    // 法杖（右手侧，朝上斜举）——杖身 + 顶端宝石
    const staff = P.container(11, 0);
    const rod = P.rectangle(0, 0, 3, 32, 0xa07a44);
    rod.setStrokeStyle(1.5, 0x6a4a20);
    rod.setAngle(-18);
    staff.add(rod);
    const gem = glowCircle(this.scene, 5, -15.5, 5, 0x66ccff);
    if (gem.setStrokeStyle) gem.setStrokeStyle(2, 0xffffff);
    staff.add(gem);
    const gemGlow = P.circle(5, -15.5, 10, 0x66ccff, 0.3).setBlendMode(BLEND_ADD);
    staff.add(gemGlow);
    c.add(staff);
    this.playerStaff = staff;
    this.playerGem = gem;
    // v9.27 法杖宝石 postFX 发光（轮廓光）——英雄是玩家全程盯着看的焦点
    addGlow(gem, 0x66ccff, 3, 1);
    this.scene.tweens.add({ targets: gemGlow, scale: 1.4, alpha: 0.08, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    // 待机呼吸：整体轻微上下
    this.scene.tweens.add({ targets: c, y: pos.y - 1.5, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  /** 宝石闪光：Image 用 setTint（恢复时要重新 tint 回青色，clearTint 会变白——贴图本身是白的），
   *  降级 Shape 用 setFillStyle（glowCircle 两种返回都要兼容） */
  _gemFlash(on) {
    const g = this.playerGem;
    if (!g?.active) return;
    const color = on ? 0xffffff : 0x66ccff;
    if (typeof g.setTint === 'function') g.setTint(color);
    else g.setFillStyle(color);
  }

  updatePlayer() {
    const pos = gridToPixel(this.state.player.x, this.state.player.y);
    this.playerRoot.setPosition(pos.x, this.playerRoot.y); // x 跟随；y 由呼吸 tween 驱动
    // 开火后坐：枪械冷却刚被重置（刚射出）→ 法杖后抖 + 宝石亮
    const gun = this.state.player.skills.find(s => s.id === 'attack');
    const cd = gun?.currentCooldown ?? 0;
    const total = gun?.cooldown || 0.3;
    const justFired = cd > total * 0.75;
    if (justFired && !this._wasFiring) {
      this.playerStaff.setX(13);
      this._gemFlash(true);
      this.scene.time.delayedCall(70, () => {
        if (this.playerStaff?.active) this.playerStaff.setX(11);
        this._gemFlash(false);
      });
    }
    this._wasFiring = justFired;
    // 披风随时间轻摆（用 scaleX 模拟飘动）
    const t = this.scene.time.now / 400;
    this.playerCape.setScale(1 + Math.sin(t) * 0.06, 1);
  }
}
