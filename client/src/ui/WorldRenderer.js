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
    const s = this.state;
    const wallY = GRID.OFFSET_Y + s.wallRow * GRID.CELL_SIZE;
    const wallX = 0, wallW = GAME_WIDTH;
    const w = this.scene.add.graphics();
    // 主体：石砖分层砌筑
    const wallH = 20;
    w.fillStyle(0x6b5a42, 1);
    w.fillRect(wallX, wallY - 4, wallW, wallH);
    // 砖缝（错缝排列）
    w.lineStyle(1, 0x4a3e2c, 0.9);
    for (let row = 0; row < 3; row++) {
      const yy = wallY - 4 + row * (wallH / 3);
      w.lineBetween(wallX, yy, wallX + wallW, yy);
      const offset = row % 2 === 0 ? 0 : 22;
      for (let bx = wallX + offset; bx < wallX + wallW; bx += 44) {
        w.lineBetween(bx, yy, bx, yy + wallH / 3);
      }
    }
    // 砖面高光/暗部（立体感）
    w.fillStyle(0xffffff, 0.07);
    w.fillRect(wallX, wallY - 4, wallW, 3);
    w.fillStyle(0x000000, 0.25);
    w.fillRect(wallX, wallY + wallH - 8, wallW, 4);
    // 城垛（顶部齿状）
    const merlonW = 16, merlonH = 12;
    const merlonCount = Math.floor(wallW / (merlonW * 1.5));
    for (let i = 0; i <= merlonCount; i++) {
      const mx = wallX + i * (wallW / merlonCount);
      w.fillStyle(0x7d6a4e, 1);
      w.fillRoundedRect(mx - merlonW / 2, wallY - merlonH, merlonW, merlonH + 4, 2);
      w.lineStyle(1, 0x4a3e2c, 1);
      w.strokeRoundedRect(mx - merlonW / 2, wallY - merlonH, merlonW, merlonH + 4, 2);
      // 垛口高光
      w.fillStyle(0xffffff, 0.1);
      w.fillRect(mx - merlonW / 2 + 1, wallY - merlonH + 1, merlonW - 2, 2);
    }
    // 墙面弹痕（随机暗斑）
    for (let i = 0; i < 14; i++) {
      w.fillStyle(0x000000, 0.18 + Math.random() * 0.12);
      w.fillCircle(Math.random() * wallW, wallY + 2 + Math.random() * 10, 2 + Math.random() * 4);
    }
    w.setDepth(40);
  }

  /**
   * 先锋官（英雄）造型（v9.24）：斗篷法师——身体/披风/头/眼睛/法杖，整体挂 container 随状态动。
   * 旧实现是"蓝圆+三角帽+散落的眼睛/枪"（眼睛和枪不随身体移动）。
   */
  drawPlayer() {
    const pos = gridToPixel(this.state.player.x, this.state.player.y);
    const P = this.scene.add;
    const c = P.container(pos.x, pos.y).setDepth(80);
    this.playerRoot = c;

    // 影子
    P.ellipse(pos.x, pos.y + 14, 24, 7, 0x000000, 0.28).setDepth(78);
    // 脚下光环（呼吸）
    this.playerGlow = P.circle(0, 12, 18, 0x4488ff, 0.12).setDepth(79);
    c.add(this.playerGlow);
    this.scene.tweens.add({ targets: this.playerGlow, scaleX: 1.25, scaleY: 1.25, alpha: 0.04, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    // 披风（在身体后面，随呼吸轻摆）
    const cape = P.triangle(0, 6, -11, 10, 11, 10, 0x1e3a8a, 1);
    cape.setStrokeStyle(1.5, 0x14285c);
    c.add(cape);
    this.playerCape = cape;

    // 身体：长袍（上窄下宽的梯形感用三角+椭圆叠）
    const body = P.ellipse(0, 2, 18, 22, 0x2f5fd0);
    body.setStrokeStyle(2, 0x1a3a8a);
    c.add(body);
    this.playerBody = body;
    // 腰带 + 徽章
    c.add(P.rectangle(0, 5, 17, 3, 0x14285c));
    c.add(P.circle(0, 5, 2.2, 0xffcc44));
    // 胸前 V 领高光
    c.add(P.triangle(0, -5, -4, -8, 4, -8, 0x6a9aff, 0.8));

    // 头
    const head = P.circle(0, -13, 9, 0xf2d4b0);
    head.setStrokeStyle(1.5, 0xb89068);
    c.add(head);
    this.playerHead = head;
    // 兜帽（盖住头顶，露出脸）
    const hood = P.arc(0, -13, 10.5, 180, 360, false, 0x2f5fd0);
    hood.setStrokeStyle(2, 0x1a3a8a);
    c.add(hood);
    // 眼睛 + 高光
    for (const dx of [-3.2, 3.2]) {
      c.add(P.circle(dx, -13, 1.8, 0x1a2a4a));
      c.add(P.circle(dx + 0.5, -13.7, 0.7, 0xffffff));
    }
    // 嘴（微笑弧）
    const mouth = P.arc(0, -10, 2.5, 20, 160, false);
    mouth.setStrokeStyle(1, 0x8a5a3a);
    c.add(mouth);

    // 法杖（右手侧，朝上斜举）——杖身 + 顶端宝石
    const staff = P.container(8, 0);
    const rod = P.rectangle(0, 0, 2.5, 30, 0x8a6a3a);
    rod.setStrokeStyle(1, 0x5a4020);
    rod.setAngle(-18);
    staff.add(rod);
    const gem = glowCircle(this.scene, 4.5, -14.5, 4, 0x66ccff);
    if (gem.setStrokeStyle) gem.setStrokeStyle(1.5, 0xffffff);
    staff.add(gem);
    const gemGlow = P.circle(4.5, -14.5, 8, 0x66ccff, 0.3).setBlendMode(BLEND_ADD);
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
      this.playerStaff.setX(9.5);
      this._gemFlash(true);
      this.scene.time.delayedCall(70, () => {
        if (this.playerStaff?.active) this.playerStaff.setX(8);
        this._gemFlash(false);
      });
    }
    this._wasFiring = justFired;
    // 披风随时间轻摆（用 scaleX 模拟飘动）
    const t = this.scene.time.now / 400;
    this.playerCape.setScale(1 + Math.sin(t) * 0.06, 1);
  }
}
