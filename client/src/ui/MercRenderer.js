import { MERC_COLORS } from '../engine/MercenarySystem.js';
import { BLEND_ADD } from './EffectsLayer.js';

/**
 * MercRenderer: 出战佣兵的战场造型（v9.24）。
 * 旧实现是悬浮的 emoji 文本（🔥🔫🎯…）。现在按佣兵类型画小人：身体用专属色、手持对应武器，
 * 悬浮 + 呼吸 + 开火时脉冲。只持有显示对象，不碰游戏状态。
 */

/** 佣兵造型配方：武器 + 体态 */
export const MERC_LOOKS = {
  merc_flame:   { weapon: 'flamethrower', body: 0xaa3322, skin: 0xf0c8a0, hat: 'helmet' },
  merc_shotgun: { weapon: 'shotgun',      body: 0x8a6a22, skin: 0xe8b888, hat: 'cap' },
  merc_mg:      { weapon: 'mg',           body: 0x6a6a3a, skin: 0xe0b080, hat: 'helmet' },
  merc_sniper:  { weapon: 'rifle',        body: 0x2a6a5a, skin: 0xe8c098, hat: 'hood' },
  merc_chrono:  { weapon: 'orb',          body: 0x5a2a8a, skin: 0xd8c8f0, hat: 'hood' },
  merc_arrow:   { weapon: 'bow',          body: 0x3a6a2a, skin: 0xe8c098, hat: 'cap' },
};

export class MercRenderer {
  constructor(scene) {
    this.scene = scene;
    this.sprites = []; // 每出战位一个 { root, body, weapon, gem?, slotIdx }
  }

  /** scene.create 时调用一次。mercs: mercenarySystem.getDeployed() */
  build(mercs, basePx) {
    this.destroyAll();
    mercs.forEach((merc, i) => {
      const look = MERC_LOOKS[merc.id] || { weapon: 'rifle', body: 0x666666, skin: 0xe0b080, hat: 'cap' };
      const color = MERC_COLORS[merc.id] || 0xffaa44;
      const x = basePx.x + (i === 0 ? -40 : 40);
      const root = this.scene.add.container(x, basePx.y - 4).setDepth(84);
      const P = this.scene.add;

      // 影子
      P.ellipse(x, basePx.y + 12, 16, 5, 0x000000, 0.25).setDepth(78);
      // 身体
      const body = P.ellipse(0, 2, 14, 17, look.body);
      body.setStrokeStyle(1.5, 0x000000, 0.5);
      root.add(body);
      // 专属色臂章
      root.add(P.circle(5.5, -1, 2.2, color));
      // 头
      root.add(P.circle(0, -10, 6.5, look.skin).setStrokeStyle(1, 0x000000, 0.35));
      // 眼睛（朝上，面向敌人）
      root.add(P.circle(-2, -11, 1, 0x222222));
      root.add(P.circle(2, -11, 1, 0x222222));
      // 帽子
      if (look.hat === 'helmet') {
        const h = P.arc(0, -10, 7.2, 180, 360, false, 0x3a4a3a); h.setStrokeStyle(1.5, 0x1a2a1a); root.add(h);
      } else if (look.hat === 'hood') {
        const h = P.arc(0, -10, 7.5, 160, 380, false, look.body); h.setStrokeStyle(1.5, 0x000000, 0.4); root.add(h);
      } else {
        root.add(P.rectangle(0, -14, 11, 3.5, look.body).setStrokeStyle(1, 0x000000, 0.4));
        root.add(P.rectangle(3.5, -13, 6, 2, look.body)); // 帽檐
      }

      // 武器
      const weapon = this._buildWeapon(P, look.weapon, color);
      root.add(weapon);

      // 悬浮 + 呼吸
      this.scene.tweens.add({ targets: root, y: basePx.y - 10, duration: 750 + i * 150, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.sprites.push({ root, body, weapon, color, slotIdx: i });
    });
  }

  _buildWeapon(P, kind, color) {
    const w = P.container(0, 0);
    switch (kind) {
      case 'flamethrower': {
        const tank = P.rectangle(-7, 2, 5, 11, 0x555555).setStrokeStyle(1, 0x222222); w.add(tank);
        const barrel = P.rectangle(4, -6, 3, 16, 0x333333).setAngle(20).setStrokeStyle(1, 0x111111); w.add(barrel);
        const nozzle = P.circle(7, -14, 2.5, color).setBlendMode(BLEND_ADD); w.add(nozzle);
        w.nozzle = nozzle;
        break;
      }
      case 'shotgun': {
        w.add(P.rectangle(5, -5, 3.5, 18, 0x6a4a2a).setAngle(15).setStrokeStyle(1, 0x3a2a1a));
        w.add(P.rectangle(5, -11, 3.5, 5, 0x444444).setAngle(15));
        break;
      }
      case 'mg': {
        w.add(P.rectangle(6, -4, 4, 20, 0x3a3a3a).setAngle(10).setStrokeStyle(1, 0x1a1a1a));
        w.add(P.rectangle(1, 2, 8, 5, 0x2a2a2a)); // 弹匣
        break;
      }
      case 'rifle': {
        w.add(P.rectangle(6, -6, 2.5, 24, 0x2a2a2a).setAngle(12));
        w.add(P.circle(2, -6, 2, 0x88ffcc).setBlendMode(BLEND_ADD)); // 瞄准镜
        break;
      }
      case 'orb': {
        w.add(P.rectangle(-6, -2, 2, 18, 0x8a6a3a).setAngle(-12));
        const orb = P.circle(-9, -12, 5, color).setBlendMode(BLEND_ADD); w.add(orb);
        const core = P.circle(-9, -12, 2, 0xffffff); w.add(core);
        w.nozzle = orb;
        break;
      }
      case 'bow': {
        const arc = P.arc(7, -6, 9, -70, 70, false); arc.setStrokeStyle(2, 0x8a6a3a); w.add(arc);
        w.add(P.line(7 + 9 * Math.cos(-70 * Math.PI / 180), -6 + 9 * Math.sin(-70 * Math.PI / 180), 7 + 9 * Math.cos(70 * Math.PI / 180), -6 + 9 * Math.sin(70 * Math.PI / 180), 0xdddddd, 1));
        break;
      }
    }
    return w;
  }

  /** 开火反馈（mercFire 事件）：武器口闪光 + 身体脉冲 */
  fireFeedback(slotIdx) {
    const s = this.sprites[slotIdx];
    if (!s) return;
    this.scene.tweens.add({ targets: s.root, scaleX: 1.25, scaleY: 1.25, duration: 90, yoyo: true, ease: 'Quad.easeOut' });
    if (s.weapon.nozzle) {
      const n = s.weapon.nozzle;
      n.setScale(2);
      this.scene.tweens.add({ targets: n, scaleX: 1, scaleY: 1, duration: 180 });
    }
    const flash = this.scene.add.circle(s.root.x + 8, s.root.y - 14, 5, s.color, 0.9).setDepth(86).setBlendMode(BLEND_ADD);
    this.scene.tweens.add({ targets: flash, scaleX: 2, scaleY: 2, alpha: 0, duration: 150, onComplete: () => flash.destroy() });
  }

  destroyAll() {
    for (const s of this.sprites) s.root.destroy();
    this.sprites = [];
  }
}
