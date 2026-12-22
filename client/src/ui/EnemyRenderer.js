import { gridToPixel } from '../engine/GridConstants.js';
import { FONT_ROUND, QC } from './FontKit.js';

/**
 * 敌人造型配方（v9.23 美术升级）。
 * 每种敌人 = 一个"部件配方"：轮廓（shape）+ 五官（eyes/mouth）+ 装备（gear）+ 配色。
 * 所有造型用 Graphics 程序化绘制（零外部素材），比原"圆形+emoji 标签"更有辨识度。
 *
 * shape: 体型轮廓 → 决定身体绘制方式
 *   zombie  经典僵尸：圆头 + 佝偻身 + 前伸双臂
 *   brute   巨兽：宽身 + 粗壮双臂 + 小头
 *   runner  疾瘦：窄身 + 后倾 + 飘带
 *   flyer   飞行：无腿 + 飘尾
 *   crawler 低伏：扁宽 + 多足
 *   ghost   幽体：半透明 + 波浪下摆
 *   boss    BOSS：巨躯 + 双角 + 獠牙
 */
export const ENEMY_SCALE = 1.35;

const ENEMY_GEAR_NONE = 'none'; // 显式"无装备"（与缺省 gear 等价，仅为配方可读）

export const ENEMY_DEFS = {
  enemy_basic:     { shape: 'zombie',  skin: 0x66aa44, dark: 0x3d6b28, eye: 0xffee66, size: 13, walk: 1.0 },
  enemy_runner:    { shape: 'runner',  skin: 0xd98a4a, dark: 0x8a4f22, eye: 0xffffff, size: 11, walk: 1.8 },
  enemy_tank:      { shape: 'brute',   skin: 0xb84a4a, dark: 0x6e2222, eye: 0xffdd33, size: 19, walk: 0.6 },
  enemy_bucket:    { shape: 'zombie',  skin: 0x7a8a7a, dark: 0x3d4a3d, eye: 0xffffff, size: 14, walk: 0.9, gear: 'bucket' },
  enemy_bomber:    { shape: 'zombie',  skin: 0xc2452f, dark: 0x6e2114, eye: 0xffcc00, size: 12, walk: 1.2, gear: 'fuse' },
  enemy_flyer:     { shape: 'flyer',   skin: 0xcfc2ee, dark: 0x7a68b0, eye: 0x330066, size: 12, walk: 0 },
  enemy_polevault: { shape: 'runner',  skin: 0x4fa886, dark: 0x245c46, eye: 0xffffff, size: 12, walk: 1.6, gear: 'pole' },
  enemy_nurse:     { shape: 'zombie',  skin: 0xe8a8c4, dark: 0x9c5c78, eye: 0xffffff, size: 12, walk: 1.1, gear: 'nurse' },
  enemy_giant:     { shape: 'brute',   skin: 0x8666a8, dark: 0x432c5c, eye: 0xff3333, size: 18, walk: 0.55, gear: 'tusks' },
  enemy_boar:      { shape: 'crawler', skin: 0x946f52, dark: 0x4e3826, eye: 0xff4444, size: 13, walk: 1.3, gear: 'tusks' },
  enemy_antenna:   { shape: 'zombie',  skin: 0x5fb0d6, dark: 0x2a5c78, eye: 0xffffff, size: 12, walk: 1.0, gear: 'antenna' },
  enemy_driller:   { shape: 'zombie',  skin: 0xa89850, dark: 0x5c5024, eye: 0xffffff, size: 12, walk: 1.0, gear: 'drill' },
  enemy_flame:     { shape: 'zombie',  skin: 0xe06a2c, dark: 0x7c2e0c, eye: 0xffee00, size: 12, walk: 1.1, gear: 'flame' },
  enemy_frostbeast:{ shape: 'crawler', skin: 0x5c9ee0, dark: 0x224a80, eye: 0xaaddff, size: 15, walk: 0.8, gear: 'ice' },
  enemy_heavy:     { shape: 'brute',   skin: 0x4e5d6e, dark: 0x232d38, eye: 0xffaa00, size: 17, walk: 0.5, gear: 'armor' },
  enemy_fish:      { shape: 'flyer',   skin: 0x6aa0cc, dark: 0x2e5878, eye: 0xffffff, size: 13, walk: 0, gear: 'fins' },
  enemy_mummy:     { shape: 'zombie',  skin: 0xd8d2a8, dark: 0x8a8458, eye: 0x44ff88, size: 13, walk: 0.9, gear: 'bandage' },
  enemy_tomb:      { shape: 'crawler', skin: 0x6c6c7c, dark: 0x34343e, eye: 0x88ff88, size: 15, walk: 0.3, gear: 'tomb' },
  enemy_clown:     { shape: 'zombie',  skin: 0xd86488, dark: 0x7c2c44, eye: 0xffffff, size: 12, walk: 1.3, gear: 'clown' },
  enemy_timid:     { shape: 'runner',  skin: 0xa2d67e, dark: 0x548a32, eye: 0x000000, size: 10, walk: 2.0, gear: 'chicken' },
  enemy_puppet:    { shape: 'zombie',  skin: 0xb89870, dark: 0x6a5030, eye: 0xffffff, size: 13, walk: 1.0, gear: 'mask' },
  enemy_tennis:    { shape: 'zombie',  skin: 0x86c43e, dark: 0x44701a, eye: 0xffffff, size: 12, walk: 1.1, gear: 'tennis' },
  enemy_bomb:      { shape: 'crawler', skin: 0xc8843c, dark: 0x6e4418, eye: 0xffee00, size: 12, walk: 0.4, gear: 'fuse' },
  enemy_flame2:    { shape: 'brute',   skin: 0xe05828, dark: 0x7a1e08, eye: 0xffff00, size: 13, walk: 0.7, gear: 'flame' },
  enemy_lizard:    { shape: 'crawler', skin: 0xe8e03a, dark: 0x8a8618, eye: 0xff3333, size: 14, walk: 1.4, gear: ENEMY_GEAR_NONE },
  enemy_bandage:   { shape: 'zombie',  skin: 0xe0dcbc, dark: 0x8a8660, eye: 0x333333, size: 14, walk: 0.7, gear: 'bandage' },
  enemy_shark:     { shape: 'brute',   skin: 0x3c7cb8, dark: 0x1a3c68, eye: 0x000000, size: 18, walk: 0.9, gear: 'teeth' },
  enemy_vampire:   { shape: 'zombie',  skin: 0x8a3048, dark: 0x3e0c1a, eye: 0xff2222, size: 13, walk: 1.2, gear: 'cape' },
};

/**
 * EnemyRenderer: 敌人精灵的创建/同步/销毁。
 * v9.23：每种敌人用 Graphics 程序化造型（头/身/眼/嘴/装备），行走时肢体摆动，受击闪白抖动。
 * 只读引擎状态来画，不修改状态。
 */
export class EnemyRenderer {
  /** 躯干贴图缓存（静态：texture 存在全局 TextureManager，scene.restart 后仍在，实例属性会重置导致重复烘焙报错） */
  static _torsoCache = new Set();

  constructor(scene) {
    this.scene = scene;
    this.sprites = [];
    this.textureCache = EnemyRenderer._torsoCache;
  }

  sync(enemies, timeNow) {
    const existingIds = new Set(this.sprites.map(s => s.enemyId));
    for (const enemy of enemies) {
      if (existingIds.has(enemy.id)) continue;
      this.sprites.push(this._create(enemy));
    }

    for (const s of this.sprites) {
      const e = enemies.find(en => en.id === s.enemyId);
      if (!e) continue;
      const pos = gridToPixel(e.col, e.row);
      // v9.62 驻墙战：驻墙怪贴墙站位（引擎钳在 wallRow=12，画到 11.55 行避免压进墙体）
      const posAdj = e.sieging ? gridToPixel(e.col, e.row - 0.45) : pos;
      const bob = s.isFlyer
        ? Math.sin(timeNow / 180 + e.bobOffset) * 7 - 14
        : Math.sin(timeNow / 110 + e.bobOffset) * 1.2; // 行走上下起伏（节奏更快）
      s.container.setPosition(posAdj.x, posAdj.y + bob);

      // v9.50 出场动画视觉：钻地/召唤从地下冒出（y 偏移 + scale 小→大 + alpha）；空降带伞；侧飞无额外
      // 出场期间跳过行走摆动/受击/濒死颤动（它们都会覆盖 bodyGroup 的变换）
      if (e.spawnAnim) {
        this._applySpawnVisual(s, e, pos, timeNow);
        continue;
      } else if (s.spawnFx) {
        // 动画刚结束：清掉临时件（伞/土堆），恢复正常变换
        for (const o of s.spawnFx) { if (o?.active !== false) o.destroy?.(); }
        s.spawnFx = null;
        s.bodyGroup.setAlpha(1); s.bodyGroup.setScale(1); s.bodyGroup.setY(0);
        s.container.setAlpha(1);
      }

      // 行走摆动：身体左右轻微摇摆 + 手臂前后摆
      // v9.62 驻墙战：驻墙怪不摆走路，改为攻击动作（siegeFlash 1→0 挥击回弹）
      if (e.sieging) {
        if (e.siegeFlash > 0) {
          const f = e.siegeFlash;
          s.bodyGroup.setAngle(0);
          s.bodyGroup.setY((1 - f) * -6); // 挥击后身体上抬回弹
          if (s.armL) s.armL.setAngle(-50 * f);
          if (s.armR) s.armR.setAngle(50 * f);
        } else {
          s.bodyGroup.setAngle(0);
          s.bodyGroup.setY(Math.sin(timeNow / 220) * 1.2); // 待机轻微起伏
        }
      } else if (s.walkAmp > 0 && !e.reachedEnd) {
        const ph = timeNow / 140 + e.bobOffset;
        s.bodyGroup.setAngle(Math.sin(ph) * 4 * s.walkAmp);
        if (s.armL) s.armL.setAngle(Math.sin(ph) * 18 * s.walkAmp);
        if (s.armR) s.armR.setAngle(-Math.sin(ph) * 18 * s.walkAmp);
        if (s.legL) s.legL.setAngle(-Math.sin(ph) * 14 * s.walkAmp);
        if (s.legR) s.legR.setAngle(Math.sin(ph) * 14 * s.walkAmp);
      } else {
        s.bodyGroup.setAngle(0);
      }

      // 血条（v9.48：低于 30% 由绿转红，与"身体颤动"同步给出濒死信号；v9.49 Q 版配色 + 加粗）
      const hpRatio = Math.max(0, e.hp / e.maxHp);
      s.hpBar.fillColor = hpRatio < 0.3 ? QC.hpLow : hpRatio < 0.6 ? QC.hpMid : QC.hpHigh;
      s.hpBar.setSize(s.hpBarW * hpRatio, 4); // setSize 触发 updateRenderData，fillColor 改动随之生效

      // 受击反馈：闪白 + 短暂向后顿
      if (e.hitFlash > 0) {
        s.tint(0xffffff);
        s.bodyGroup.setX(2);
        // v9.49 Q 版打击感：命中瞬间身体弹大一下（hitFlash 上升沿 → tween 1.28→1 Back.Out）
        if (s.lastHitFlash <= 0 && this.scene.tweens?.add) {
          s.bodyGroup.setScale(1.28);
          this.scene.tweens.add({ targets: s.bodyGroup, scaleX: 1, scaleY: 1, duration: 180, ease: 'Back.Out' });
        }
      } else {
        s.bodyGroup.setX(0);
        if (e.stunTimer > 0) s.tint(0xffff88);
        else if (e.slowFactor < 1) s.tint(0x88bbff);
        else if (e.dotEffects.length > 0) s.tint(0xaaff66);
        else s.tint(null);
      }
      s.lastHitFlash = e.hitFlash;

      // 死亡前低血：身体轻微颤动（驻墙怪的上抬/待机起伏已在上分支写过，跳过防覆盖——v9.50 教训）
      if (e.sieging) {
        // 保持驻墙分支的 Y
      } else if (e.hp / e.maxHp < 0.3) s.bodyGroup.setY(Math.sin(timeNow / 30) * 0.8);
      else s.bodyGroup.setY(0);
    }
  }

  /**
   * v9.50 出场动画视觉（每帧）。
   * - burrow：身体从下方 14px 处升起 + scale 0.3→1 + alpha 0→1；头顶冒土粒（首次）
   * - summon：同 burrow，但 scale 0→1 更弹；地面红圈由 GameScene 的 spawnWarn 事件画
   * - airdrop：身体 alpha 1，头顶挂一把伞（首次创建），随进度降落；落地时伞消失
   * - side：身体无变换（位置由引擎插值），加一个朝向飞行方向的小拖尾
   */
  _applySpawnVisual(s, e, pos, timeNow) {
    const sa = e.spawnAnim;
    const t = sa.progress;
    if (!s.spawnFx) {
      s.spawnFx = [];
      if (sa.type === 'burrow' || sa.type === 'summon') {
        // 土粒：一次性 6 颗向上抛
        for (let i = 0; i < 6; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, d = 10 + Math.random() * 14;
          const p = this.scene.add.circle(pos.x + (Math.random() - 0.5) * 14, pos.y + 6, 2 + Math.random() * 2, sa.type === 'summon' ? 0xff6655 : 0x8a6a3a).setDepth(59);
          s.spawnFx.push(p);
          this.scene.tweens.add({ targets: p, x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d - 6, alpha: 0, duration: 380 + Math.random() * 150, onComplete: () => p.destroy() });
        }
      } else if (sa.type === 'airdrop') {
        // 降落伞：半圆 + 3 根绳
        const canopy = this.scene.add.arc(0, -28, 16, 180, 360, false, 0xff8fb1).setStrokeStyle(2, 0xffffff);
        canopy.setDepth(61);
        const lines = this.scene.add.graphics().setDepth(61);
        lines.lineStyle(1, 0xffffff, 0.8);
        lines.lineBetween(-14, -26, 0, -8); lines.lineBetween(14, -26, 0, -8); lines.lineBetween(0, -28, 0, -8);
        s.container.add(canopy); s.container.add(lines);
        s.spawnFx.push(canopy, lines);
      } else if (sa.type === 'side') {
        // 拖尾：淡色长条，随 container 移动
        const dir = (sa.targetCol - sa.fromCol) >= 0 ? -1 : 1;
        const trail = this.scene.add.rectangle(dir * 22, 0, 28, 3, 0xffffff, 0.35).setDepth(59);
        s.container.add(trail);
        s.spawnFx.push(trail);
      }
    }
    if (sa.type === 'burrow') {
      const k = easeOutBack(Math.min(1, t * 1.15));
      s.bodyGroup.setScale(0.3 + 0.7 * k);
      s.bodyGroup.setAlpha(Math.min(1, t * 2.5));
      s.bodyGroup.setY((1 - t) * 14);
      s.hpBar?.setAlpha(Math.min(1, t * 2.5));
    } else if (sa.type === 'summon') {
      const k = easeOutBack(Math.min(1, t * 1.2));
      s.bodyGroup.setScale(Math.max(0.05, k));
      s.bodyGroup.setAlpha(Math.min(1, t * 3));
      s.hpBar?.setAlpha(Math.min(1, t * 3));
    } else if (sa.type === 'airdrop') {
      // 引擎已插值 row；伞随 container 走。落地前 15% 伞开始淡出
      const fade = t > 0.85 ? 1 - (t - 0.85) / 0.15 : 1;
      for (const o of s.spawnFx) o.setAlpha(fade);
    }
  }

  /** 移除已经不存在的敌人精灵。v9.48：死亡不再瞬间消失——容器 150ms 缩小+淡出，让"被打死"有一个可感知的收尾 */
  prune(enemies) {
    const aliveIds = new Set(enemies.map(e => e.id));
    this.sprites = this.sprites.filter(s => {
      if (aliveIds.has(s.enemyId)) return true;
      const c = s.container;
      s.hpBar?.setVisible(false);
      if (this.scene.tweens?.add) {
        this.scene.tweens.add({ targets: c, scaleX: c.scaleX * 0.3, scaleY: c.scaleY * 0.3, alpha: 0, angle: 20, duration: 150, onComplete: () => c.destroy() });
      } else {
        c.destroy();
      }
      return false;
    });
  }

  _create(enemy) {
    const pos = gridToPixel(enemy.col, enemy.row);
    const isBoss = !!enemy.isBoss;
    const isElite = !!enemy.elite && !isBoss;
    const def = isBoss
      ? { shape: 'boss', skin: enemy.bossMeta?.color || 0xcc4444, dark: 0x2a0808, eye: 0xffdd00, size: Math.max(30, (enemy.bossMeta?.size || 30) * 0.9), walk: 0.5 }
      : (ENEMY_DEFS[enemy.configId] || ENEMY_DEFS.enemy_basic);
    const c = this.scene.add.container(pos.x, pos.y).setDepth(isBoss ? 75 : 60);
    c.setScale(ENEMY_SCALE * (isElite ? 1.25 : 1));

    const isFlyer = def.shape === 'flyer';
    if (!isFlyer) {
      c.add(this.scene.add.ellipse(0, def.size + 3, def.size * 1.6, 5, 0x000000, 0.25));
    }

    // 精英/BOSS 光环
    let aura = null;
    if (isElite || isBoss) {
      aura = this.scene.add.circle(0, 0, def.size + (isBoss ? 8 : 5), isBoss ? def.skin : 0xffcc44, 0).setDepth(-1);
      aura.setStrokeStyle(isBoss ? 3 : 2, isBoss ? def.skin : 0xffcc44, 0.7);
      c.add(aura);
      this.scene.tweens.add({ targets: aura, scale: 1.12, alpha: 0.35, duration: 700, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }

    const parts = this._buildBody(def, isBoss);
    c.add(parts.bodyGroup);

    // 血条（v9.49：头放大后血条上移到头顶之上）
    const barW = isBoss ? 46 : 22;
    const headTop = isFlyer ? -def.size * 0.5 : -(def.size * 0.55 + def.size * 0.6 * 1.35) - (isBoss ? 8 : 0);
    const barY = Math.min(-def.size - 10, headTop - 8);
    c.add(this.scene.add.rectangle(0, barY, barW + 2, 5, QC.hpBg).setStrokeStyle(1.5, 0x000000, 0.5));
    const hpBar = this.scene.add.rectangle(-barW / 2, barY, barW, 3, QC.hpHigh);
    hpBar.setOrigin(0, 0.5);
    c.add(hpBar);
    if (isBoss) {
      c.add(this.scene.add.text(0, barY - 12, enemy.name || 'BOSS', {
        fontSize: '11px', fill: '#ff8888', fontFamily: FONT_ROUND, fontStyle: 'bold', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5));
    }
    if (isElite) {
      c.add(this.scene.add.text(0, barY - 11, '精英', { fontSize: '9px', fill: '#ffdd66', fontFamily: FONT_ROUND, fontStyle: 'bold', stroke: '#000', strokeThickness: 2 }).setOrigin(0.5));
    }

    // tint：躯干是烘焙 Image（原生 setTint）；四肢是 Shape（setFillStyle 回 __baseColor）
    const tintables = parts.tintables;
    const torsoImg = parts.torsoImg;
    const state = {
      enemyId: enemy.id, container: c, bodyGroup: parts.bodyGroup, hpBar, isFlyer, isBoss, isElite, aura,
      hpBarW: barW, walkAmp: def.walk, armL: parts.armL, armR: parts.armR, legL: parts.legL, legR: parts.legR,
      torsoImg,
      tint: (color) => {
        if (torsoImg) { if (color === null) torsoImg.clearTint(); else torsoImg.setTint(color); }
        for (const t of tintables) {
          if (t === torsoImg) continue;
          if (color === null) { t.setFillStyle(t.__baseColor); }
          else t.setFillStyle(color);
        }
      },
    };
    return state;
  }

  /**
   * 程序化造型。返回 { bodyGroup, armL, armR, legL, legR, tintables }
   * 坐标系：原点在身体中心，y 向下。敌人"面朝玩家"（朝下），所以眼睛在下半部。
   *
   * v9.27 烘焙优化：躯干（身体+头+眼+嘴+装备，约 10 个图元）首次生成时用 RenderTexture 快照成贴图，
   * 之后同配方敌人直接 add.image 复用——draw call 从 ~15 降到 ~5，且 Image 支持 tint/bloom。
   * 手臂/腿保持图元（各 1 个矩形，需要独立旋转做行走动画）；flyer 的翅膀保持图元（有扇动 tween）。
   */
  _buildBody(def, isBoss) {
    const g = this.scene.add.container(0, 0);
    const s = def.size;
    const skin = def.skin, dark = def.dark, eye = def.eye;
    const tintables = [];
    const mk = (obj, color) => { obj.__baseColor = color; tintables.push(obj); return obj; };

    // ===== 腿（在身体后面）—— v9.49 Q 版：短粗腿 =====
    let legL = null, legR = null;
    if (def.shape !== 'flyer' && def.shape !== 'ghost') {
      const legW = (def.shape === 'brute' ? 5 : 3.5) * 1.3;
      const legH = (def.shape === 'crawler' ? s * 0.5 : s * 0.8) * 0.7;
      const legY = def.shape === 'crawler' ? s * 0.2 : s * 0.55;
      const legX = def.shape === 'brute' ? s * 0.42 : s * 0.3;
      legL = mk(this.scene.add.rectangle(-legX, legY, legW, legH, dark).setOrigin(0.5, 0), dark);
      legR = mk(this.scene.add.rectangle(legX, legY, legW, legH, dark).setOrigin(0.5, 0), dark);
      g.add(legL); g.add(legR);
      if (def.shape === 'crawler') { // 多足
        for (const dx of [-s * 0.65, s * 0.65]) g.add(mk(this.scene.add.rectangle(dx, legY, 2.5 * 1.3, legH * 0.8, dark).setOrigin(0.5, 0), dark));
      }
    }

    // ===== 躯干：命中缓存 → 直接用贴图 =====
    const torsoKey = this._torsoKey(def, isBoss);
    if (this.textureCache.has(torsoKey)) {
      const img = this.scene.add.image(0, 0, torsoKey);
      g.add(img);
      tintables.push(img); // Image 原生支持 tint
      this._buildLimbs(g, def, isBoss, mk);
      this._buildWings(g, def);
      return { bodyGroup: g, armL: g.__armL, armR: g.__armR, legL, legR, tintables, torsoImg: img };
    }

    // ===== 身体（首次：画图元，稍后烘焙） =====
    const torsoLayer = this.scene.add.container(0, 0); // 躯干单独一层便于烘焙
    let body;
    const OUT = isBoss ? 3.5 : 3; // v9.49 Q 版：描边加粗（原 2~2.5）
    switch (def.shape) {
      case 'brute': {
        body = mk(this.scene.add.ellipse(0, 0, s * 2.0, s * 1.7, skin), skin);
        body.setStrokeStyle(OUT, dark);
        torsoLayer.add(this.scene.add.ellipse(0, s * 0.25, s * 1.0, s * 0.7, 0xffffff, 0.18));
        for (const dx of [-s * 0.85, s * 0.85]) torsoLayer.add(mk(this.scene.add.circle(dx, -s * 0.45, s * 0.4, dark), dark));
        break;
      }
      case 'runner': {
        body = mk(this.scene.add.ellipse(0, 0, s * 1.2, s * 1.9, skin), skin);
        body.setStrokeStyle(OUT, dark);
        body.setAngle(-8);
        break;
      }
      case 'flyer': {
        body = mk(this.scene.add.ellipse(0, 0, s * 1.6, s * 1.2, skin, 0.95), skin);
        body.setStrokeStyle(OUT, dark);
        const tail = this.scene.add.triangle(0, s * 0.75, 0, s * 0.4, -s * 0.35, 0, s * 0.35, 0, skin, 0.8);
        tail.setStrokeStyle(2, dark);
        torsoLayer.add(tail);
        break;
      }
      case 'crawler': {
        body = mk(this.scene.add.ellipse(0, 0, s * 2.1, s * 1.2, skin), skin);
        body.setStrokeStyle(OUT, dark);
        for (let i = -2; i <= 2; i++) torsoLayer.add(this.scene.add.triangle(i * s * 0.35, -s * 0.55, 0, -s * 0.3, -3, 0, 3, 0, dark));
        break;
      }
      case 'boss': {
        body = mk(this.scene.add.ellipse(0, 0, s * 2.1, s * 1.9, skin), skin);
        body.setStrokeStyle(OUT, dark);
        torsoLayer.add(this.scene.add.ellipse(0, s * 0.25, s * 1.1, s * 0.8, 0xffffff, 0.14));
        for (const dx of [-1, 1]) {
          const horn = this.scene.add.triangle(dx * s * 0.6, -s * 0.95, dx * s * 0.95, -s * 1.5, dx * s * 0.35, -s * 0.8, dx * s * 0.8, -s * 0.75, 0xffdd66);
          horn.setStrokeStyle(2.5, 0x886600);
          torsoLayer.add(horn);
        }
        break;
      }
      default: { // zombie
        body = mk(this.scene.add.ellipse(0, s * 0.1, s * 1.5, s * 1.7, skin), skin);
        body.setStrokeStyle(OUT, dark);
        for (const dx of [-s * 0.4, 0, s * 0.4]) torsoLayer.add(this.scene.add.triangle(dx, s * 0.85, 0, s * 0.3, -3.5, 0, 3.5, 0, dark));
        break;
      }
    }
    torsoLayer.add(body);

    // ===== 头/眼/嘴（画进躯干层）—— v9.49 Q 版化：大头（×1.35）、大眼（×1.8）带高光、腮红 =====
    const baseHeadY = def.shape === 'brute' || isBoss ? -s * 0.85 : def.shape === 'flyer' ? 0 : -s * 0.55;
    const baseHeadR = def.shape === 'brute' || isBoss ? s * 0.55 : def.shape === 'flyer' ? s * 0.5 : s * 0.6;
    const HEAD_K = 1.35;
    const headY = def.shape === 'flyer' ? baseHeadY : baseHeadY - baseHeadR * (HEAD_K - 1) * 0.6; // 头放大后略上移，避免压住身体
    const headR = baseHeadR * HEAD_K;
    const OUTLINE = isBoss ? 3.5 : 3; // 描边加粗（原 2）
    if (def.shape !== 'flyer') {
      const head = mk(this.scene.add.circle(0, headY, headR, skin), skin);
      head.setStrokeStyle(OUTLINE, dark);
      torsoLayer.add(head);
      // 头顶高光（Q 版：左上一弯月牙白）
      torsoLayer.add(this.scene.add.arc(-headR * 0.25, headY - headR * 0.3, headR * 0.6, 200, 300, false).setStrokeStyle(2, 0xffffff, 0.35));
    }
    const eyeY = def.shape === 'flyer' ? -s * 0.15 : headY + headR * 0.12;
    const eyeR = (isBoss ? 4 : def.shape === 'brute' ? 3.2 : 2.4) * 1.8;
    const eyeX = (isBoss ? 7 : def.shape === 'brute' ? 5 : headR * 0.42) * 1.15;
    for (const dx of [-1, 1]) {
      // 眼白（Q 版：深色眼珠 + 大高光 + 小高光）
      torsoLayer.add(this.scene.add.circle(dx * eyeX, eyeY, eyeR, eye));
      torsoLayer.add(this.scene.add.circle(dx * eyeX + (isBoss ? 0.8 : 0.4), eyeY + 0.5, eyeR * 0.55, 0x000000));
      torsoLayer.add(this.scene.add.circle(dx * eyeX + eyeR * 0.3, eyeY - eyeR * 0.35, eyeR * 0.4, 0xffffff));
      torsoLayer.add(this.scene.add.circle(dx * eyeX - eyeR * 0.35, eyeY + eyeR * 0.3, eyeR * 0.2, 0xffffff, 0.8));
    }
    if (isBoss || def.shape === 'brute') {
      for (const dx of [-1, 1]) torsoLayer.add(this.scene.add.line(dx * (eyeX - eyeR), eyeY - eyeR - 2, dx * (eyeX + eyeR), eyeY - eyeR - 5, dark, 3));
    } else {
      // 腮红（小怪专用，BOSS/巨兽凶相不加）
      for (const dx of [-1, 1]) {
        torsoLayer.add(this.scene.add.ellipse(dx * headR * 0.62, eyeY + eyeR * 1.2, eyeR * 1.6, eyeR * 0.9, 0xff7a8a, 0.4));
      }
    }
    const mouthY = def.shape === 'flyer' ? s * 0.2 : headY + headR * 0.55;
    if (isBoss) {
      torsoLayer.add(this.scene.add.ellipse(0, mouthY, 18, 8, 0x330000));
      for (const dx of [-5, -1.5, 1.5, 5]) torsoLayer.add(this.scene.add.triangle(dx, mouthY - 1, 0, 4.5, -1.5, -2, 1.5, -2, 0xffffee));
    } else if (def.shape === 'brute') {
      torsoLayer.add(this.scene.add.rectangle(0, mouthY, 10, 3, 0x331111));
      for (const dx of [-3, 3]) torsoLayer.add(this.scene.add.triangle(dx, mouthY - 1, 0, 4, -1.2, -1.5, 1.2, -1.5, 0xffffee));
    } else if (def.shape !== 'flyer') {
      // Q 版：张嘴笑/獠牙小嘴（替代一条线）
      torsoLayer.add(this.scene.add.ellipse(0, mouthY, eyeR * 1.8, eyeR * 1.1, 0x331111));
      torsoLayer.add(this.scene.add.rectangle(-eyeR * 0.5, mouthY - eyeR * 0.15, eyeR * 0.45, eyeR * 0.7, 0xffffee));
      torsoLayer.add(this.scene.add.rectangle(eyeR * 0.5, mouthY - eyeR * 0.15, eyeR * 0.45, eyeR * 0.7, 0xffffee));
    }
    // 装备
    this._addGear(torsoLayer, def, s, headY, headR, dark);

    // ===== 烘焙躯干：RenderTexture 快照 → 贴图缓存 =====
    const img = this._bakeTorso(torsoKey, torsoLayer, def, isBoss);
    if (img) {
      g.add(img);
      tintables.push(img);
      // 躯干图元已烘焙成贴图，tintables 里记录的躯干图元要移除（避免对已销毁对象 setFillStyle）
      for (let i = tintables.length - 1; i >= 0; i--) if (torsoLayer.list.includes(tintables[i])) tintables.splice(i, 1);
    } else {
      // 降级：图元层整体挂进身体组，位置归零
      torsoLayer.setPosition(0, 0);
      g.add(torsoLayer);
    }

    // ===== 手臂（僵尸前伸 / 巨兽垂下） =====
    this._buildLimbs(g, def, isBoss, mk);
    this._buildWings(g, def);
    return { bodyGroup: g, armL: g.__armL, armR: g.__armR, legL, legR, tintables, torsoImg: img };
  }

  /** flyer 翅膀（动态扇动，不烘焙） */
  _buildWings(g, def) {
    if (def.shape !== 'flyer') return;
    const s = def.size;
    for (const dx of [-1, 1]) {
      const wing = this.scene.add.ellipse(dx * s * 1.1, -s * 0.2, s * 1.0, s * 0.45, 0xffffff, 0.45).setAngle(dx * 25);
      g.add(wing);
      this.scene.tweens.add({ targets: wing, angle: dx * -15, y: -s * 0.35, duration: 180, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  /** 躯干贴图缓存 key：配方相同则复用 */
  _torsoKey(def, isBoss) {
    return `enemy_torso_${def.shape}_${def.skin}_${def.dark}_${def.eye}_${def.gear || '-'}_${def.size}_${isBoss ? 'B' : ''}`;
  }

  /** 把躯干图元层快照成贴图（首次），返回 Image。
   *  无 RenderTexture 能力（测试 mock / 极端环境）→ 降级：直接把图元层挂进场景，返回 null */
  _bakeTorso(key, layer, def, isBoss) {
    const s = def.size;
    if (typeof this.scene.add.renderTexture !== 'function') {
      return null; // 调用方会把图元层直接挂进身体组
    }
    // v9.49 Q 版：头放大 1.35× 且略上移，烘焙画布上下各留更多余量（原 3.0/3.6 → 3.4/4.4）
    const W = Math.ceil(s * 3.4), H = Math.ceil(s * 4.4);
    const rt = this.scene.add.renderTexture(0, 0, W, H).setVisible(false);
    layer.setPosition(W / 2, H / 2 + s * 0.3); // 躯干中心画到画布中心偏下，给头顶/角留空间
    rt.draw(layer);
    rt.saveTexture(key);
    rt.destroy();
    layer.destroy();
    this.textureCache.add(key);
    // 躯干中心在画布 (W/2, H/2+0.3s)，Image 原点是画布中心 → 躯干中心落在 Image 的 (0, +0.3s)，
    // 要让它回到身体组 (0,0)：Image 放在 (0, -0.3s)
    return this.scene.add.image(0, -s * 0.3, key);
  }

  /** 手臂/腿（独立图元，行走时各自旋转）。写入 g.__armL/__armR */
  _buildLimbs(g, def, isBoss, mk) {
    const s = def.size;
    const skin = def.skin, dark = def.dark;
    if (def.shape !== 'flyer' && def.shape !== 'crawler' && def.shape !== 'ghost') {
      const armW = def.shape === 'brute' || isBoss ? 6 : 4;
      const armH = def.shape === 'brute' || isBoss ? s * 1.0 : s * 0.9;
      const armX = def.shape === 'brute' || isBoss ? s * 0.95 : s * 0.75;
      const reach = def.shape === 'zombie';
      const armL = mk(this.scene.add.rectangle(-armX, -s * 0.1, armW, armH, skin).setOrigin(0.5, 0).setAngle(reach ? 160 : 20), skin);
      const armR = mk(this.scene.add.rectangle(armX, -s * 0.1, armW, armH, skin).setOrigin(0.5, 0).setAngle(reach ? -160 : -20), skin);
      armL.setStrokeStyle(1.5, dark); armR.setStrokeStyle(1.5, dark);
      g.add(armL); g.add(armR);
      g.__armL = armL; g.__armR = armR;
    } else {
      g.__armL = null; g.__armR = null;
    }
  }

  /** 装备/特征件 */
  _addGear(g, def, s, headY, headR, dark) {
    const gear = def.gear;
    if (!gear) return;
    const add = (o) => { g.add(o); return o; };
    switch (gear) {
      case 'bucket':
        add(this.scene.add.rectangle(0, headY - headR * 0.5, headR * 2.1, headR * 1.1, 0x7a7a7a).setStrokeStyle(2, 0x3a3a3a));
        add(this.scene.add.rectangle(0, headY - headR * 1.0, headR * 1.6, 3, 0x565656));
        break;
      case 'fuse':
        add(this.scene.add.line(0, 0, 0, -s * 1.1, 5, -s * 1.5, 0x8a4a22, 2));
        add(this.scene.add.circle(5.5, -s * 1.6, 2, 0xffee00));
        break;
      case 'pole':
        add(this.scene.add.line(s, s * 0.6, s + 6, -s * 1.3, 0xa07038, 2.5));
        break;
      case 'nurse':
        add(this.scene.add.rectangle(0, headY - headR * 0.9, headR * 1.5, 4, 0xffffff).setStrokeStyle(1, 0xcc6688));
        add(this.scene.add.rectangle(0, headY - headR * 0.9, 2, 6.5, 0xff4444));
        add(this.scene.add.rectangle(0, headY - headR * 0.9, 6.5, 2, 0xff4444));
        break;
      case 'tusks':
        for (const dx of [-1, 1]) add(this.scene.add.triangle(dx * headR * 0.55, headY + headR * 0.35, 0, 6, -2, -3, 2, -3, 0xffffee));
        break;
      case 'antenna':
        for (const dx of [-1, 1]) {
          add(this.scene.add.line(dx * 3, headY - headR, dx * 6, headY - headR - 7, dark, 1.5));
          add(this.scene.add.circle(dx * 6, headY - headR - 7, 1.8, 0x66ddff));
        }
        break;
      case 'drill':
        add(this.scene.add.triangle(0, headY - headR * 0.6, 0, headY - headR - 9, -5, headY - headR * 0.3, 5, headY - headR * 0.3, 0xc8a848).setStrokeStyle(1, 0x665522));
        break;
      case 'flame':
        add(this.scene.add.triangle(0, headY - headR - 2, 0, headY - headR - 12, -4.5, headY - headR, 4.5, headY - headR, 0xff8800));
        add(this.scene.add.triangle(0, headY - headR - 5, 0, headY - headR - 11, -2, headY - headR - 3, 2, headY - headR - 3, 0xffee44));
        break;
      case 'ice':
        for (const dx of [-5, 0, 5]) add(this.scene.add.triangle(dx, headY - headR * 0.5, dx + (dx === 0 ? 0 : dx * 0.4), headY - headR - 8, dx - 3, headY - headR * 0.3, dx + 3, headY - headR * 0.3, 0xbbe6ff));
        break;
      case 'armor':
        for (const [dx, dy] of [[-6, -3], [6, -3], [-6, 4], [6, 4]]) add(this.scene.add.circle(dx, dy, 1.8, 0x1e262e));
        add(this.scene.add.rectangle(0, 4, 11, 3, 0x1a242c));
        break;
      case 'fins':
        for (const dx of [-1, 1]) add(this.scene.add.triangle(dx * s * 0.9, 0, 0, -6, 0, 4, dx * 6, -1, dark));
        break;
      case 'bandage':
        add(this.scene.add.rectangle(0, headY - 1, headR * 2.0, 3, 0xf0ecd8).setAngle(15));
        add(this.scene.add.rectangle(0, headY + 3, headR * 1.8, 2.5, 0xd8d2b0).setAngle(-10));
        break;
      case 'tomb':
        add(this.scene.add.rectangle(0, headY - 2, headR * 1.8, headR * 1.6, 0x5a5a6a).setStrokeStyle(2, 0x2a2a34));
        add(this.scene.add.rectangle(0, headY - 2, 4, headR * 1.1, 0x3a3a44));
        add(this.scene.add.rectangle(0, headY - 4, headR * 1.1, 4, 0x3a3a44));
        break;
      case 'clown': {
        const noseY = headY + headR * 0.55;
        add(this.scene.add.circle(0, noseY, 3.2, 0xff3344)); // 红鼻
        for (const dx of [-1, 1]) add(this.scene.add.circle(dx * headR * 1.1, headY - headR * 0.9, 4.5, 0xff44aa)); // 卷发
        break;
      }
      case 'chicken':
        add(this.scene.add.triangle(0, headY + headR * 0.6, 0, 4, -3, -2, 3, -2, 0xffaa22)); // 喙
        add(this.scene.add.triangle(0, headY - headR, 0, -5, -2.5, 2, 2.5, 2, 0xff4444));     // 鸡冠
        break;
      case 'mask':
        add(this.scene.add.rectangle(0, headY, headR * 1.7, headR * 1.4, 0xf0e0c0).setStrokeStyle(1.5, 0x8a6a4a));
        add(this.scene.add.rectangle(0, headY, headR * 1.7, 1.5, 0x8a6a4a));
        break;
      case 'tennis':
        add(this.scene.add.circle(0, headY, headR * 1.1, 0xd8ff44).setStrokeStyle(2, 0xffffff));
        add(this.scene.add.arc(0, headY, headR * 1.1, 200, 340, false).setStrokeStyle(1.5, 0xffffff));
        break;
      case 'teeth':
        for (let i = -2; i <= 2; i++) add(this.scene.add.triangle(i * 3.5, headY + headR * 0.45, 0, 4.5, -1.5, -2, 1.5, -2, 0xffffff));
        break;
      case 'cape':
        add(this.scene.add.triangle(0, s * 0.6, 0, s * 1.1, -s * 1.0, -s * 0.4, s * 1.0, -s * 0.4, 0x3a0a14).setAlpha(0.85));
        break;
    }
  }

  destroyAll() {
    for (const s of this.sprites) {
      s.container.destroy();
      // v9.50 出场特效中挂在场景上的土粒（不在 container 里）要单独销毁
      for (const o of s.spawnFx || []) { if (o?.active && !s.container.list.includes(o)) o.destroy(); }
    }
    this.sprites = [];
  }
}

/** v9.50 出场弹跳缓动（过冲回落） */
function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
