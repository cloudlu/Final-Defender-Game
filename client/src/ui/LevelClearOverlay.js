/**
 * LevelClearOverlay: 关卡通关结算（星级 + 重玩/下一关/选关）。
 * 星级：墙血 ≥80% 三星 / ≥50% 二星 / 通关一星。
 * v9.63 完美通关：墙血无损（= 上限），🛡️ 标识纯荣誉无奖励；历史完美常驻"保持完美"。
 */
import { FONT_ROUND } from './FontKit.js';
import { QUALITY_NAMES, SLOT_NAMES, QUALITY_COLORS } from '../engine/EquipmentForgeSystem.js';

export class LevelClearOverlay {
  constructor(scene, result, actions) {
    this.scene = scene;
    this.build(result, actions);
  }

  build(result, actions) {
    const { width, height } = this.scene.cameras.main;
    this.container = this.scene.add.container(0, 0).setDepth(650);

    const bg = this.scene.add.rectangle(width / 2, height / 2, width, height, 0x000000, 0.85);
    bg.setInteractive();
    this.container.add(bg);

    const cx = width / 2, cy = height / 2;

    const title = this.scene.add.text(cx, cy - 200, '🏆 关卡通关!', {
      fontSize: '30px', fill: '#ffdd44', fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5);
    this.container.add(title);

    this.container.add(this.scene.add.text(cx, cy - 158, `${result.levelName}${result.elite ? ' · 精英' : ''}`, {
      fontSize: '16px', fill: '#66ccff', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));

    // 星级逐颗弹出
    const starY = cy - 105;
    const starGap = 70;
    for (let i = 0; i < 3; i++) {
      const earned = i < result.stars;
      const star = this.scene.add.text(cx + (i - 1) * starGap, starY, earned ? '⭐' : '☆', {
        fontSize: '44px',
      }).setOrigin(0.5).setAlpha(earned ? 0 : 1).setScale(earned ? 2.2 : 1);
      this.container.add(star);
      if (earned) {
        this.scene.tweens.add({
          targets: star, alpha: 1, scale: 1,
          delay: 350 + i * 300, duration: 260, ease: 'Back.easeOut',
        });
      }
    }

    if (result.newPerfect) {
      // v9.63 首次完美通关：压过"新纪录"（满墙血必然 ≥80% 三星，三星新纪录是必然事件不值得双报）
      this.container.add(this.scene.add.text(cx, starY + 44, '🛡️ 墙血无损 · 完美通关!', {
        fontSize: '14px', fill: '#66ffcc', fontFamily: FONT_ROUND, fontStyle: 'bold',
        stroke: '#003322', strokeThickness: 3,
      }).setOrigin(0.5));
    } else if (result.newRecord) {
      this.container.add(this.scene.add.text(cx, starY + 44, '✨ 新纪录!', {
        fontSize: '13px', fill: '#ff88ff', fontFamily: FONT_ROUND, fontStyle: 'bold',
      }).setOrigin(0.5));
    } else if (result.perfect) {
      // 历史完美但本次非首次：小字常驻提示（只增不减——掉血二刷不抹掉历史）
      this.container.add(this.scene.add.text(cx, starY + 44, '🛡️ 保持完美', {
        fontSize: '11px', fill: '#55aa88', fontFamily: FONT_ROUND,
      }).setOrigin(0.5));
    }

    this.container.add(this.scene.add.text(cx, cy - 25, `分数 ${result.score}  ·  金币 +${result.goldEarned ?? 0}  ·  钻石 +${result.diamondEarned ?? 0}`, {
      fontSize: '13px', fill: '#88ff88', fontFamily: FONT_ROUND,
    }).setOrigin(0.5));

    // 剧情解锁文本（对齐原版：通关解锁剧情）
    if (result.storyUnlock) {
      const storyBg = this.scene.add.graphics();
      storyBg.fillStyle(0x101826, 0.95);
      storyBg.fillRoundedRect(cx - 240, cy + 5, 480, 74, 8);
      storyBg.lineStyle(1, 0x4466aa, 1);
      storyBg.strokeRoundedRect(cx - 240, cy + 5, 480, 74, 8);
      this.container.add(storyBg);
      this.container.add(this.scene.add.text(cx - 225, cy + 13, '📖 剧情解锁', {
        fontSize: '11px', fill: '#66aaff', fontFamily: FONT_ROUND, fontStyle: 'bold',
      }).setOrigin(0, 0));
      this.container.add(this.scene.add.text(cx, cy + 42, result.storyUnlock, {
        fontSize: '11px', fill: '#ccddee', fontFamily: FONT_ROUND,
        wordWrap: { width: 460 }, align: 'center', lineSpacing: 3,
      }).setOrigin(0.5));
    }

    // 本局装备处理（原版式：结算时统一穿/分解）
    // v9.46：分页 + 批量操作。此前 loot.slice(0,3)——每只怪 8% 掉装备，后期一关 19 波可掉几十件，
    // 标题写"逐件处理"却只列 3 件；且穿戴/分解按钮因 refId 反查失效而静默无效（v9.46 在引擎侧修）。
    const loot = result.loot || [];
    if (loot.length > 0 && actions.onLootResolve) {
      const SLOT_CN = SLOT_NAMES;
      const QN = QUALITY_NAMES;
      const RARITY_COLOR = QUALITY_COLORS;
      const lootY = cy + 100;
      const PER = 4, ROW_H = 34;
      // 剩余待处理（已处理的从列表剔除，不再只是变灰）
      this._pending = loot.slice();
      this._lootPage = 0;
      this._lootLayer = this.scene.add.container(0, 0);
      this.container.add(this._lootLayer);
      const header = this.scene.add.text(cx, lootY - 14, '', {
        fontSize: '11px', fill: '#88ddff', fontFamily: FONT_ROUND, fontStyle: 'bold',
      }).setOrigin(0.5);
      this.container.add(header);
      const resolveOne = (item, wear) => {
        actions.onLootResolve(item, wear);
        this._pending = this._pending.filter(x => x !== item);
        this._lootPage = Math.min(this._lootPage, Math.max(0, Math.ceil(this._pending.length / PER) - 1));
        this._renderLoot();
      };
      const renderLoot = () => {
        this._lootLayer.removeAll(true);
        const total = loot.length, left = this._pending.length;
        const pages = Math.max(1, Math.ceil(left / PER));
        this._lootPage = Math.max(0, Math.min(this._lootPage, pages - 1));
        header.setText(`📦 本局获得装备 ${total} 件 · 已处理 ${total - left}/${total}${left > PER ? `  ·  第 ${this._lootPage + 1}/${pages} 页` : ''}`);
        if (left === 0) {
          this._lootLayer.add(this.scene.add.text(cx, lootY + 40, '✓ 全部处理完毕', { fontSize: '13px', fill: '#88ff88', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setOrigin(0.5));
          return;
        }
        // 批量操作行（有待处理时才显示）
        const by = lootY + 4;
        const mkBatch = (x, w, label, color, enabled, fn) => {
          const b = this.scene.add.rectangle(x, by, w, 22, enabled ? color : 0x2a2f3a).setStrokeStyle(1, enabled ? 0xffffff : 0x334455, 0.4)
            .setInteractive({ useHandCursor: enabled });
          this._lootLayer.add(b);
          this._lootLayer.add(this.scene.add.text(x, by, label, { fontSize: '10px', fill: enabled ? '#fff' : '#667', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setOrigin(0.5));
          if (enabled) b.on('pointerdown', fn);
        };
        const wearable = this._pending.filter(it => it.better);
        const scrappable = this._pending.filter(it => it.scrapOk);
        mkBatch(cx - 120, 150, `⬆️ 穿戴更强 (${wearable.length})`, 0x228866, wearable.length > 0, () => { for (const it of wearable) resolveOne(it, true); });
        mkBatch(cx + 40, 150, `♻️ 分解白/蓝 (${scrappable.length})`, 0x884444, scrappable.length > 0, () => { for (const it of scrappable) resolveOne(it, false); });
        mkBatch(cx + 185, 70, '➡ 全入仓', 0x335588, true, () => { for (const it of this._pending.slice()) resolveOne(it, 'keep'); });
        // 当页条目
        const pageItems = this._pending.slice(this._lootPage * PER, (this._lootPage + 1) * PER);
        pageItems.forEach((item, i) => {
          const rowY = by + 30 + i * ROW_H;
          const rc = RARITY_COLOR[item.quality] || RARITY_COLOR[item.rarity] || 0xaaaaaa;
          const g = this.scene.add.graphics();
          g.fillStyle(0x18202f, 0.95);
          g.fillRoundedRect(cx - 235, rowY - 14, 470, 30, 6);
          g.lineStyle(1, rc, 1);
          g.strokeRoundedRect(cx - 235, rowY - 14, 470, 30, 6);
          this._lootLayer.add(g);
          this._lootLayer.add(this.scene.add.text(cx - 222, rowY, `${SLOT_CN[item.slot] || item.slot} ${QN[item.quality] || ''}${item.tier ? `·${item.tier}阶` : ''}`, {
            fontSize: '11.5px', fill: `#${rc.toString(16).padStart(6, '0')}`, fontFamily: FONT_ROUND, fontStyle: 'bold',
          }).setOrigin(0, 0.5));
          this._lootLayer.add(this.scene.add.text(cx - 90, rowY, item.desc || item.description || '', {
            fontSize: '9.5px', fill: '#ccccdd', fontFamily: FONT_ROUND,
          }).setOrigin(0, 0.5));
          const mark = item.better ? ' ▲更强' : item.compare === 0 ? ' ＝' : item.compare !== undefined ? ' ▼' : '';
          this._lootLayer.add(this.scene.add.text(cx + 60, rowY, mark, {
            fontSize: '9.5px', fill: item.better ? '#88ff88' : '#8899aa', fontFamily: FONT_ROUND, fontStyle: 'bold',
          }).setOrigin(0, 0.5));
          const wearBtn = this.scene.add.rectangle(cx + 150, rowY, 70, 24, item.better ? 0x00aa44 : 0x2a6a4a).setInteractive({ useHandCursor: true }).setDepth(651);
          const scrapBtn = this.scene.add.rectangle(cx + 225, rowY, 70, 24, 0x884444).setInteractive({ useHandCursor: true }).setDepth(651);
          this._lootLayer.add(wearBtn); this._lootLayer.add(scrapBtn);
          this._lootLayer.add(this.scene.add.text(cx + 150, rowY, '穿戴', { fontSize: '11px', fill: '#fff', fontFamily: FONT_ROUND }).setOrigin(0.5).setDepth(652));
          this._lootLayer.add(this.scene.add.text(cx + 225, rowY, '分解', { fontSize: '11px', fill: '#fff', fontFamily: FONT_ROUND }).setOrigin(0.5).setDepth(652));
          wearBtn.on('pointerdown', () => resolveOne(item, true));
          scrapBtn.on('pointerdown', () => resolveOne(item, false));
        });
        // 翻页
        if (pages > 1) {
          const py = by + 30 + PER * ROW_H + 6;
          const mkArrow = (x, label, dir, enabled) => {
            const a = this.scene.add.text(x, py, label, { fontSize: '18px', fill: enabled ? '#ffcc44' : '#334', fontFamily: FONT_ROUND, fontStyle: 'bold' })
              .setOrigin(0.5).setInteractive({ useHandCursor: enabled });
            if (enabled) a.on('pointerdown', () => { this._lootPage += dir; this._renderLoot(); });
            this._lootLayer.add(a);
          };
          mkArrow(cx - 140, '◀', -1, this._lootPage > 0);
          this._lootLayer.add(this.scene.add.text(cx, py, `${this._lootPage + 1} / ${pages}`, { fontSize: '12px', fill: '#aabbcc', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setOrigin(0.5));
          mkArrow(cx + 140, '▶', 1, this._lootPage < pages - 1);
        }
      };
      this._renderLoot = renderLoot;
      renderLoot();
    }

    // 按钮（v9.46 下移：掉落区最多 4 行 + 翻页到 cy+295；原 cy+215 会压在掉落行上）
    const btnY = cy + 318;
    this._button(cx - 130, btnY, 140, 44, '🔁 再来一次', 0x555577, actions.onRetry);
    if (result.hasNext) {
      this._button(cx + 10, btnY, 160, 44, '▶ 下一关', 0x00aa44, actions.onNext);
    }
    this._button(cx - 60, btnY + 58, 140, 40, '📋 选关', 0x336699, actions.onMenu);
  }

  _button(x, y, w, h, label, color, onClick) {
    const btn = this.scene.add.rectangle(x, y, w, h, color)
      .setInteractive({ useHandCursor: true }).setDepth(651);
    this.container.add(btn);
    this.container.add(this.scene.add.text(x, y, label, {
      fontSize: '15px', fill: '#ffffff', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5).setDepth(652));
    btn.on('pointerover', () => btn.setFillStyle(color + 0x111111));
    btn.on('pointerout', () => btn.setFillStyle(color));
    btn.on('pointerdown', onClick);
  }
}
