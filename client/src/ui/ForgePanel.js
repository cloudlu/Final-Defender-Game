import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { affixCn } from './statNames.js';
import { QUALITY_ORDER, QUALITY_NAMES, QUALITY_SKILL_BONUS } from '../engine/EquipmentForgeSystem.js';

const RARITY_COLORS = {
  white: { border: 0xaaaaaa, color: '#aaaaaa', label: '白' },
  green: { border: 0x66cc66, color: '#66cc66', label: '绿' },
  blue: { border: 0x4488ff, color: '#4488ff', label: '蓝' },
  purple: { border: 0xaa44ff, color: '#aa44ff', label: '紫' },
  orange: { border: 0xff8800, color: '#ff8800', label: '橙' },
  red: { border: 0xff4444, color: '#ff4444', label: '红' },
  rainbow: { border: 0xff44dd, color: '#ff44dd', label: '彩' },
};

const SLOT_NAMES = { weapon: '武器', helmet: '头盔', coat: '衣服', bracers: '护臂', pants: '腰饰', shoes: '鞋子' };
const SLOT_ICONS = { weapon: '⚔️', helmet: '🪖', coat: '🛡️', bracers: '🧤', pants: '👖', shoes: '👟' };

const GEM_Q = ['白', '绿', '蓝', '紫', '黄', '红', '至尊'];
const GEM_QC = ['#aaaaaa', '#66cc66', '#4488ff', '#aa44ff', '#ffdd44', '#ff4444', '#ff44dd'];

/** 词条值显示格式化：浮点尾数兜底（0.144*100=14.399999 类） */
function fmtVal(a) {
  const v = Math.round(a.value * 100) / 100;
  return a.pct ? `${v}%` : `${v}`;
}

/**
 * ForgePanel: 装备·宝石（v8.10 主页+弹窗两级）。
 * - 主页：6 部位大卡（穿戴件预览+2 宝石孔+部位强化等级），一屏放下零重叠
 * - 点部位 → 弹窗：该部位装备列表（单列大卡）+ 选中详情操作 + 该部位宝石孔/背包
 * - 宝石挂孔位（部位）：换装备宝石自动保留，无需拆卸重镶（比原版手动拆卸更友好，词条按部位专属的语义不变）
 */
export class ForgePanel {
  /** 钻石换锻造石档位（本作扩展：签到/关卡送钻，给免费玩家一条补石通道） */
  static STONE_PACK = { diamond: 100, stones: 50 };

  constructor(scene, forgeSystem, globalSave, { onClose, onPersist, gemSystem = null, vipSystem = null }) {
    this.scene = scene;
    this.forge = forgeSystem;
    this.save = globalSave;
    this.save.equipped = this.save.equipped || {};
    this.gems = gemSystem;
    this.vip = vipSystem; // 可选：VIP 洗练折扣（无则原价）
    this.onClose = onClose;
    this.onPersist = onPersist;
    this.activeSlot = null;      // null = 主页；'weapon' 等 = 部位弹窗
    this.selectedUid = null;     // 弹窗内选中的装备
    this._page = 1;
    this.build();
  }

  /** 洗练折扣（VIP 特权，0.7~1） */
  get _rerollDiscount() { return this.vip?.rerollDiscount ?? 1; }
  /** 单条洗练价（已含折扣） */
  get _rerollCost() { return this.forge.getRerollCost(this._rerollDiscount); }

  /** 装备战力评分（与 GemSystem.gemPower 同锚点；v9.36 对齐原版：攻击力聚合，防御不计战力） */
  score(entry) {
    let score = 0;
    const PCT = { critRate: 3.5, damage: 1, gunDamage: 1, eliteDamage: 0.8, debuffTargetDamage: 0.7, highHpTargetDamage: 0.7, lowHpWallDamage: 0.7, explodeDamage: 0.8 };
    for (const a of entry.affixes || []) {
      if (a.stat === 'wallHp' || a.stat === 'wallBlock') continue; // 防御词条不计战力
      if (a.pct) score += a.value * (PCT[a.stat] ?? 1);
      else score += a.value;
    }
    score += QUALITY_ORDER.indexOf(entry.quality) * 12;
    score += (entry.tier || 1) * 3;
    score += this.forge.getSlotLevel(entry.slot) * 4;
    return Math.round(score);
  }

  compareMark(entry) {
    const curUid = this.save.equipped[entry.slot];
    if (curUid == null || curUid === entry.uid) return 0;
    const cur = this.forge.save.inventory.find(i => i.uid === curUid);
    if (!cur) return 0;
    const diff = this.score(entry) - this.score(cur);
    if (diff > 3) return 1;
    if (diff < -3) return -1;
    return 0;
  }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2;
    this.container = this.scene.add.container(0, 0).setDepth(700);
    this.bg = this.scene.add.rectangle(cx, height / 2, width, height, 0x000000, 0.92)
      .setInteractive();
    this.container.add(this.bg);
    this.bg.on('pointerdown', () => {
      // 弹窗开→关弹窗；主页→关面板
      if (this.activeSlot) { this.activeSlot = null; this.selectedUid = null; this._selectedSocketIdx = null; this.refresh(); }
      else { this.destroy(); this.onClose?.(); }
    });

    this.container.add(this.scene.add.text(cx, 32, '🔧 装备 · 宝石', {
      fontSize: '22px', fill: '#66ccff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));

    this.resText = this.scene.add.text(cx, 60, '', {
      fontSize: '13px', fill: '#ffd700', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5);
    this.container.add(this.resText);

    // 💎 钻石换锻造石（v9.16：洗练缺石时就地补足；100💎 → 50⚒️）
    const SHOP = ForgePanel.STONE_PACK; // { diamond, stones }
    const shopBtn = this.scene.add.rectangle(cx + 232, 60, 64, 20, 0x2a5a8a).setInteractive({ useHandCursor: true });
    this.container.add(shopBtn);
    this.container.add(this.scene.add.text(cx + 232, 60, `💎${SHOP.diamond}→⚒️${SHOP.stones}`, {
      fontSize: '9.5px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    shopBtn.on('pointerdown', () => {
      const dia = this.save.diamond || 0;
      if (dia < SHOP.diamond) { this._toast(`⚠ 钻石不足（需 ${SHOP.diamond}，持有 ${dia}）`, '#ffaa66'); return; }
      this.save.diamond = dia - SHOP.diamond;
      const fsave = this.forge.save;
      fsave.forgeStones = (fsave.forgeStones || 0) + SHOP.stones;
      this.onPersist?.();
      this.refresh();
      this._toast(`💎-${SHOP.diamond} → ⚒️+${SHOP.stones}（持有 ${fsave.forgeStones}）`, '#88ddff');
    });

    // ===== 快捷操作行（v8.23：一键合成×2 + 一键穿戴；y=96 在资源行与部位卡之间）=====
    const mkQuick = (idx, label, color, onClick) => {
      // 三按钮等宽 164，间距 12：总宽 3×164+2×12=516 ≤ 540
      const x = cx - (3 * 164 + 2 * 12) / 2 + 164 / 2 + idx * (164 + 12);
      const b = this.scene.add.rectangle(x, 96, 164, 28, color).setInteractive({ useHandCursor: true });
      this.container.add(b);
      this.container.add(this.scene.add.text(x, 96, label, {
        fontSize: '11px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      b.on('pointerdown', onClick);
    };
    mkQuick(0, '⚗️ 一键合成装备', 0x7755aa, () => this._combineAllEquipment());
    mkQuick(1, '💎 一键合成宝石', 0x5566aa, () => {
      // 打开任意部位弹窗的宝石合成页（部位无关，合成是全局的）
      this.activeSlot = 'weapon';
      this.selectedUid = this.save.equipped.weapon ?? null;
      this._gemPickerOpen = true;
      this._gemPickerTab = 'combine';
      this._gemPickerSlotIdx = 0;
      this.refresh();
    });
    mkQuick(2, '⬆️ 一键穿戴最强', 0x228866, () => this._equipBestAll());

    this.pageContainer = this.scene.add.container(0, 0);
    this.container.add(this.pageContainer);
    this.popupContainer = this.scene.add.container(0, 0).setDepth(720);
    this.container.add(this.popupContainer);

    this.container.add(this.scene.add.text(cx, height - 14, '宝石镶在部位孔位：换装备自动保留 · 部位强化替换自动继承 · 点空白返回/关闭', {
      fontSize: '10px', fill: '#667', fontFamily: 'Arial',
    }).setOrigin(0.5));

    this.refresh();
  }

  refresh() {
    this.resText.setText(`💰 ${this.save.gold || 0}  💎 ${this.save.diamond || 0}  ⚒️ ${this.forge.save.forgeStones || 0}  📜 ${this.forge.save.gunResearch?.level || 0}级`);
    this._buildPage();
    this._buildPopup();
  }

  // ================= 主页：6 部位卡 =================

  _buildPage() {
    this.pageContainer.removeAll(true);
    // 弹窗开时主页淡出（避免透视干扰）
    this.pageContainer.setAlpha(this.activeSlot ? 0 : 1);
    if (this.activeSlot) return;

    const cx = GAME_WIDTH / 2;
    const SLOTS = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
    // 2 列 × 3 行（2×240+16=496 < 540 画布宽；旧 3 列 760 左右各溢出 110）
    const cardW = 240, cardH = 170;
    const colGap = 16, rowGap = 12;
    const startX = cx - (cardW * 2 + colGap) / 2 + cardW / 2;
    const startY = 116 + cardH / 2; // 快捷按钮行（y=96）下方留 6px

    SLOTS.forEach((slot, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = startX + col * (cardW + colGap);
      const y = startY + row * (cardH + rowGap);
      const uid = this.save.equipped[slot];
      const entry = uid != null ? this.forge.save.inventory.find(it => it.uid === uid) : null;
      const rc = entry ? (RARITY_COLORS[entry.quality] || RARITY_COLORS.white) : null;

      const g = this.scene.add.graphics();
      g.fillStyle(0x000000, 0.35);
      g.fillRoundedRect(x - cardW / 2 + 2, y - cardH / 2 + 3, cardW, cardH, 12);
      g.fillStyle(entry ? 0x1a2230 : 0x151b26, 0.98);
      g.fillRoundedRect(x - cardW / 2, y - cardH / 2, cardW, cardH, 12);
      g.lineStyle(2, entry ? rc.border : 0x2a3444, 1);
      g.strokeRoundedRect(x - cardW / 2, y - cardH / 2, cardW, cardH, 12);
      this.pageContainer.add(g);

      // 部位名 + 图标
      this.pageContainer.add(this.scene.add.text(x, y - cardH / 2 + 22, `${SLOT_ICONS[slot]} ${SLOT_NAMES[slot]}`, {
        fontSize: '14px', fill: '#8899bb', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));

      if (entry) {
        // 穿戴件预览
        this.pageContainer.add(this.scene.add.text(x, y - 38, `${QUALITY_NAMES[entry.quality]}·${entry.tier}阶  ⚡${this.score(entry)}`, {
          fontSize: '13px', fill: rc.color, fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        // 词条（最多 2 行，超出折叠计数）
        const affixes = (entry.affixes || []).slice(0, 2);
        if (affixes.length === 0) {
          this.pageContainer.add(this.scene.add.text(x, y - 8, '无词条', {
            fontSize: '10px', fill: '#556677', fontFamily: 'Arial',
          }).setOrigin(0.5));
        }
        affixes.forEach((a, ai) => {
          this.pageContainer.add(this.scene.add.text(x - cardW / 2 + 18, y - 16 + ai * 16,
            `${affixCn(a.name)}+${fmtVal(a)}`, {
            fontSize: '10px', fill: '#99aabb', fontFamily: 'Arial',
          }).setOrigin(0, 0.5));
        });
        const extra = (entry.affixes || []).length - affixes.length;
        if (extra > 0) {
          this.pageContainer.add(this.scene.add.text(x - cardW / 2 + 18, y + 16, `…还有${extra}条`, {
            fontSize: '9px', fill: '#667788', fontFamily: 'Arial',
          }).setOrigin(0, 0.5));
        }
        // 宝石孔预览（2 孔）+ 强化等级（同一行，不重叠）
        const arr = this.gems ? (this.gems.save.sockets[slot] || [null, null]) : [null, null];
        const holeY = y + cardH / 2 - 22;
        for (let gi = 0; gi < 2; gi++) {
          const hx = x - 30 + gi * 32;
          const gem = arr[gi] ? this.gems.save.collection[arr[gi]] : null;
          const hole = this.scene.add.circle(hx, holeY, 11, gem ? 0x1e2a40 : 0x14181f)
            .setInteractive({ useHandCursor: true });
          hole.setStrokeStyle(2, gem ? 0x66aaff : 0x334455);
          this.pageContainer.add(hole);
          if (gem) {
            this.pageContainer.add(this.scene.add.text(hx, holeY, '💎', { fontSize: '9px' }).setOrigin(0.5));
          }
          hole.on('pointerdown', (p) => {
            p.event && p.event.stopPropagation && p.event.stopPropagation();
            this.activeSlot = slot;
            this.selectedUid = uid;
            this.refresh();
          });
        }
        // 部位强化等级（右下）
        this.pageContainer.add(this.scene.add.text(x + cardW / 2 - 12, holeY, `强化 Lv.${this.forge.getSlotLevel(slot)}`, {
          fontSize: '10px', fill: '#667788', fontFamily: 'Arial',
        }).setOrigin(1, 0.5));
      } else {
        this.pageContainer.add(this.scene.add.text(x, y - 12, '（空）', {
          fontSize: '12px', fill: '#445566', fontFamily: 'Arial',
        }).setOrigin(0.5));
        this.pageContainer.add(this.scene.add.text(x, y + 8, '点击穿戴装备', {
          fontSize: '10px', fill: '#445566', fontFamily: 'Arial',
        }).setOrigin(0.5));
      }

      // 整卡热区
      const zone = this.scene.add.rectangle(x, y, cardW, cardH, 0xffffff, 0).setInteractive({ useHandCursor: true });
      this.pageContainer.add(zone);
      zone.on('pointerdown', () => { this.activeSlot = slot; this.selectedUid = uid ?? null; this._selectedSocketIdx = null; this.refresh(); });
    });
  }

  // ================= 部位弹窗 =================

  _buildPopup() {
    this.popupContainer.removeAll(true);
    if (!this.activeSlot) return;
    const slot = this.activeSlot;
    const cx = GAME_WIDTH / 2;
    const cy = GAME_HEIGHT / 2;
    const pw = 500, ph = 760;
    const px = cx, py = cy;

    // 弹窗底
    const bg = this.scene.add.rectangle(px, py, pw, ph, 0x0d1320, 0.98)
      .setInteractive(); // 挡穿透：点弹窗空白不触发主页 bg 的关闭
    this.popupContainer.add(bg);
    const frame = this.scene.add.graphics();
    frame.lineStyle(2, 0x335577, 1);
    frame.strokeRoundedRect(px - pw / 2, py - ph / 2, pw, ph, 12);
    this.popupContainer.add(frame);

    // 标题 + 关闭
    this.popupContainer.add(this.scene.add.text(px, py - ph / 2 + 22, `${SLOT_ICONS[slot]} ${SLOT_NAMES[slot]}`, {
      fontSize: '17px', fill: '#ffcc44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    const closeBtn = this.scene.add.text(px + pw / 2 - 20, py - ph / 2 + 22, '✕', {
      fontSize: '16px', fill: '#88aacc', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });
    closeBtn.on('pointerdown', () => { this.activeSlot = null; this.selectedUid = null; this._gemPickerOpen = false; this._selectedSocketIdx = null; this.refresh(); });
    this.popupContainer.add(closeBtn);

    // ===== 宝石选择器模式：覆盖装备列表区，展示全部背包宝石可翻页选择 =====
    if (this._gemPickerOpen) {
      this._buildGemPicker(px, py, pw, ph, slot);
      return;
    }

    // ===== 宝石孔（v9.32 简化）：只展示，点击任一孔 → 进入宝石面板（拆/换/选全在面板内，不再两处操作）=====
    if (this.gems) {
      this.popupContainer.add(this.scene.add.text(px - pw / 2 + 16, py - ph / 2 + 52, '宝石孔（换装备自动保留）· 点击进入宝石面板', {
        fontSize: '11px', fill: '#88aacc', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      const arr = this.gems.save.sockets[slot] || [null, null];
      for (let i = 0; i < 2; i++) {
        const hx = px - pw / 2 + 46 + i * 66;
        const uid = arr[i];
        const gem = uid ? this.gems.save.collection[uid] : null;
        const hole = this.scene.add.circle(hx, py - ph / 2 + 92, 22, uid ? 0x1e2a40 : 0x14181f)
          .setInteractive({ useHandCursor: true });
        hole.setStrokeStyle(2, uid ? 0x66aaff : 0x334455);
        this.popupContainer.add(hole);
        if (gem) {
          const affix = this.gems.getAffix(gem.affixId);
          const v = this.gems.gemValue(gem);
          const qc = GEM_QC[gem.quality] || '#fff';
          this.popupContainer.add(this.scene.add.text(hx, py - ph / 2 + 86, (affix?.name || '').slice(0, 5), {
            fontSize: '8.5px', fill: qc, fontFamily: 'Arial', align: 'center',
          }).setOrigin(0.5));
          this.popupContainer.add(this.scene.add.text(hx, py - ph / 2 + 102, `+${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}`, {
            fontSize: '8.5px', fill: '#aabbcc', fontFamily: 'Arial',
          }).setOrigin(0.5));
        } else {
          this.popupContainer.add(this.scene.add.text(hx, py - ph / 2 + 92, '+', {
            fontSize: '16px', fill: '#445',
          }).setOrigin(0.5));
        }
        // 点孔：进入宝石面板并默认选中该孔
        hole.on('pointerdown', () => {
          this._gemPickerOpen = true;
          this._gemPickerTab = 'list';
          this._gemPickerSlotIdx = i;
          this._gemPickerPage = 1;
          this.refresh();
        });
      }
      const pickBtn = this.scene.add.text(px + pw / 2 - 20, py - ph / 2 + 92, '💎 宝石面板 ▸', {
        fontSize: '12px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
      pickBtn.on('pointerdown', () => {
        this._gemPickerOpen = true;
        this._gemPickerTab = 'list';
        const cur = this.gems.save.sockets[slot] || [null, null];
        this._gemPickerSlotIdx = cur.findIndex(u => u == null) >= 0 ? cur.findIndex(u => u == null) : 0;
        this._gemPickerPage = 1;
        this.refresh();
      });
      this.popupContainer.add(pickBtn);
    }

    // ===== 装备列表（单列大卡，可滚动式分页：每页 3 张）=====
    const items = this.forge.save.inventory
      .filter(i => i.slot === slot)
      .sort((a, b) => {
        const qa = QUALITY_ORDER.indexOf(a.quality), qb = QUALITY_ORDER.indexOf(b.quality);
        return (qb - qa) || (this.score(b) - this.score(a));
      });
    const PER = 3;
    const totalPages = Math.max(1, Math.ceil(items.length / PER));
    this._page = Math.max(1, Math.min(this._page, totalPages));
    const pageItems = items.slice((this._page - 1) * PER, this._page * PER);

    const listTop = py - ph / 2 + 128;
    if (pageItems.length === 0) {
      this.popupContainer.add(this.scene.add.text(px, listTop + 60, '该部位暂无装备——战斗掉落/抽卡获取', {
        fontSize: '11.5px', fill: '#667788', fontFamily: 'Arial',
      }).setOrigin(0.5));
    }
    pageItems.forEach((entry, i) => {
      const y = listTop + 44 + i * 96;
      const rc = RARITY_COLORS[entry.quality] || RARITY_COLORS.white;
      const equipped = this.save.equipped[slot] === entry.uid;
      const selected = this.selectedUid === entry.uid;
      const mark = this.compareMark(entry);

      const g = this.scene.add.graphics();
      g.fillStyle(0x000000, 0.3);
      g.fillRoundedRect(px - 226, y - 40 + 2, 452, 82, 8);
      g.fillStyle(0x1a2230, 0.98);
      g.fillRoundedRect(px - 228, y - 40, 452, 82, 8);
      g.lineStyle(2, selected ? 0xffffff : rc.border, 1);
      g.strokeRoundedRect(px - 228, y - 40, 452, 82, 8);
      g.fillStyle(rc.border, 1);
      g.fillRoundedRect(px - 228, y - 40, 6, 82, { tl: 8, bl: 8, tr: 0, br: 0 });
      this.popupContainer.add(g);

      this.popupContainer.add(this.scene.add.text(px - 204, y - 22, `${QUALITY_NAMES[entry.quality]}·${entry.tier}阶`, {
        fontSize: '13px', fill: rc.color, fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      this.popupContainer.add(this.scene.add.text(px - 204, y + 2,
        (entry.affixes || []).map(a => `${affixCn(a.name)}+${fmtVal(a)}`).join('  ') || '无词条', {
        fontSize: '10.5px', fill: '#99aabb', fontFamily: 'Arial',
        wordWrap: { width: 300 },
      }).setOrigin(0, 0.5));
      // 右上战力 + 标记
      this.popupContainer.add(this.scene.add.text(px + 214, y - 22, `⚡${this.score(entry)}`, {
        fontSize: '13px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(1, 0.5));
      const marks = [];
      if (equipped) marks.push('✓装备中');
      else if (mark === 1) marks.push('▲更优');
      else if (mark === -1) marks.push('▼较差');
      if ((entry.affixes || []).some(a => a.locked)) marks.push('🔒');
      if (marks.length) {
        this.popupContainer.add(this.scene.add.text(px + 214, y + 2, marks.join(' '), {
          fontSize: '9.5px', fill: equipped ? '#88ff88' : (mark === 1 ? '#66ff66' : '#99aabb'),
          fontFamily: 'Arial',
        }).setOrigin(1, 0.5));
      }

      const zone = this.scene.add.rectangle(px, y, 452, 82, 0xffffff, 0).setInteractive({ useHandCursor: true });
      this.popupContainer.add(zone);
      zone.on('pointerdown', () => { this.selectedUid = entry.uid; this.refresh(); });
    });

    // ===== 详情区锚点（自底向上固定推导；v8.24 删背包宝石 chips，按钮行贴底）=====
    // 弹窗底 = py+ph/2 = 860。按钮中心 840（34 高 → 823~857，底留 3px）
    // 词条 4 行：dY+8 起、行距 20 → 末行 ay=dY+68，底 dY+76 ≤ 按钮顶 823 → dY ≤ 747，取 745
    const btnY = py + ph / 2 - 20;      // 840
    const dY = btnY - 95;               // 745
    const gemTitleY = btnY - 26;        // 兼容旧引用

    // 列表分页（y 取"本页卡片末尾 + 24"与"详情区标题 - 30"的较上者，保证既贴列表又不压详情）
    if (totalPages > 1) {
      const listEnd = pageItems.length > 0
        ? (listTop + 44 + (pageItems.length - 1) * 96) + 41   // 末卡底缘
        : listTop + 60;
      const pyp = Math.min(listEnd + 24, dY - 14 - 30);       // 上限=详情标题(dY-14)再上 30
      const mkBtn = (x, label, enabled, onClick) => {
        const b = this.scene.add.rectangle(x, pyp, 52, 24, enabled ? 0x334455 : 0x222833)
          .setInteractive({ useHandCursor: enabled });
        this.popupContainer.add(b);
        this.popupContainer.add(this.scene.add.text(x, pyp, label, {
          fontSize: '13px', fill: enabled ? '#ffdd66' : '#445', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        if (enabled) b.on('pointerdown', onClick);
      };
      mkBtn(px - 70, '◀', this._page > 1, () => { this._page--; this.refresh(); });
      mkBtn(px + 70, '▶', this._page < totalPages, () => { this._page++; this.refresh(); });
      this.popupContainer.add(this.scene.add.text(px, pyp, `${this._page}/${totalPages}`, {
        fontSize: '12px', fill: '#aabbcc', fontFamily: 'Arial',
      }).setOrigin(0.5));
    }

    // ===== 选中装备详情操作条（弹窗底部，固定锚点自底向上排，不随词条数漂移）=====
    const sel = this.selectedUid != null ? this.forge.save.inventory.find(i => i.uid === this.selectedUid) : null;
    if (!sel) {
      this.popupContainer.add(this.scene.add.text(px, btnY - 20, '👆 点装备卡查看操作（穿戴/升品/强化/洗练）', {
        fontSize: '11px', fill: '#6688aa', fontFamily: 'Arial',
      }).setOrigin(0.5));
      return;
    }
    const rc = RARITY_COLORS[sel.quality];
    const equipped = this.save.equipped[slot] === sel.uid;

    this.popupContainer.add(this.scene.add.text(px - 228, dY - 14,
      `${QUALITY_NAMES[sel.quality]}·${sel.tier}阶  ⚡${this.score(sel)}  技能伤害+${Math.round((QUALITY_SKILL_BONUS[sel.quality] || 0) * 100)}%`, {
      fontSize: '11.5px', fill: rc.color, fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    // 词条+洗练/锁定（显示 4 条，超出折叠——固定区域高度不随词条数漂移）
    // v9.16 洗练对齐原版：🎲 重掷整条词条（类型+数值）；🔒锁定 → 一键洗练时保留
    // v9.19：删除 tierMult 显示倍率——原版品阶只影响基础攻击，词条数值与品阶无关；
    // 此前显示按 ×(1+0.1×(阶-1)) 放大但引擎不放大，造成"显示 ≠ 实际生效"
    const shownAffixes = (sel.affixes || []).slice(0, 4);
    // v9.36 收益递减可视化：该 stat 已达递减区间 → 词条标灰 + ⚠（注入的 statFilter 与 roll 排除同源）
    let dimSet = new Set();
    try { dimSet = this.forge.statFilter?.() || new Set(); } catch { dimSet = new Set(); }
    const unit = this._rerollCost;
    const refineUnit = this.forge.getRefineCost(this._rerollDiscount);
    const vipTag = this._rerollDiscount < 1 ? ` · VIP${this.vip.level} 折扣 -${Math.round((1 - this._rerollDiscount) * 100)}%` : '';
    this.popupContainer.add(this.scene.add.text(px - 228, dY - 30, `附加属性（🎲洗练 ${unit}⚒️ 换词条 · 🎯精炼 ${refineUnit}⚒️ 锁词条刷数值${vipTag}）`, {
      fontSize: '10px', fill: '#6688aa', fontFamily: 'Arial',
    }).setOrigin(0, 0.5));
    // 一键洗练：重掷全部未锁定条（锁定条保留）——这才是 🔒 的意义
    const unlockedCnt = (sel.affixes || []).filter(a => !a.locked).length;
    const allCost = unit * unlockedCnt;
    const canAll = unlockedCnt > 0 && (this.forge.save.forgeStones || 0) >= allCost;
    const allBtn = this.scene.add.rectangle(px + 170, dY - 30, 116, 18, canAll ? 0x2a7a4a : 0x2a2f3a)
      .setInteractive({ useHandCursor: true });
    this.popupContainer.add(allBtn);
    this.popupContainer.add(this.scene.add.text(px + 170, dY - 30, unlockedCnt === 0 ? '全部已锁定' : `🔀一键洗练 ${allCost}⚒️`, {
      fontSize: '9.5px', fill: canAll ? '#fff' : '#667', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    allBtn.on('pointerdown', () => {
      if (unlockedCnt === 0) { this._toast('⚠ 所有词条已锁定，先解锁', '#ffaa66'); return; }
      const r = this.forge.rerollAll(sel.uid, null, this._rerollDiscount);
      if (r.success) {
        this.onPersist?.();
        this.refresh();
        this._toast(`🔀 一键洗练 ${r.results.length} 条 · 花 ${r.cost}⚒️`, '#88ddff');
      } else if (r.reason === 'poor_stones') {
        this._toast(`⚠ 锻造石不足（需${r.cost}，持有${this.forge.save.forgeStones || 0}）`, '#ffaa66');
      }
    });
    shownAffixes.forEach((a, idx) => {
      const ay = dY + 8 + idx * 20;
      const dimmed = dimSet.has(a.stat);
      this.popupContainer.add(this.scene.add.text(px - 228, ay, `${affixCn(a.name)} +${fmtVal(a)}${a.locked ? ' 🔒' : ''}${dimmed ? ' ⚠递减' : ''}`, {
        fontSize: '11px', fill: dimmed ? '#8899aa' : '#88ff88', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      const stones = this.forge.save.forgeStones || 0;
      // 🎲 洗练：换词条（类型+数值全重掷）
      const canReroll = !a.locked && stones >= unit;
      const rr = this.scene.add.rectangle(px + 92, ay, 54, 17, canReroll ? 0x2288aa : 0x2a2f3a)
        .setInteractive({ useHandCursor: canReroll });
      this.popupContainer.add(rr);
      this.popupContainer.add(this.scene.add.text(px + 92, ay, '🎲洗练', { fontSize: '9px', fill: canReroll ? '#fff' : '#556' }).setOrigin(0.5));
      rr.on('pointerdown', () => {
        const r = this.forge.rerollSlot(sel.uid, idx, null, this._rerollDiscount);
        if (r.success) {
          this.onPersist?.();
          this.refresh();
          const same = r.prev.poolId === r.affix.poolId;
          this._toast(`🎲 ${affixCn(r.prev.name)} → ${same ? '' : affixCn(r.affix.name) + ' '}${fmtVal(r.affix)}`, '#88ddff');
        } else {
          this._toast(r.reason === 'poor_stones' ? `⚠ 锻造石不足（需${r.cost ?? unit}，持有${this.forge.save.forgeStones || 0}）` : '⚠ 词条已锁定，先解锁', '#ffaa66');
        }
      });
      // 🎯 精炼：锁词条类型，只刷数值（v9.17）
      const canRefine = !a.locked && stones >= refineUnit;
      const rf = this.scene.add.rectangle(px + 150, ay, 46, 17, canRefine ? 0x8a5a2a : 0x2a2f3a)
        .setInteractive({ useHandCursor: canRefine });
      this.popupContainer.add(rf);
      this.popupContainer.add(this.scene.add.text(px + 150, ay, '🎯精炼', { fontSize: '9px', fill: canRefine ? '#fff' : '#556' }).setOrigin(0.5));
      rf.on('pointerdown', () => {
        const r = this.forge.refineSlot(sel.uid, idx, null, this._rerollDiscount);
        if (r.success) {
          this.onPersist?.();
          this.refresh();
          const up = r.affix.value > r.prev.value ? '▲' : r.affix.value < r.prev.value ? '▼' : '=';
          this._toast(`🎯 ${affixCn(r.affix.name)} ${fmtVal(r.prev)} → ${fmtVal(r.affix)} ${up}`, up === '▲' ? '#88ff88' : '#ffaa66');
        } else {
          this._toast(r.reason === 'poor_stones' ? `⚠ 锻造石不足（需${r.cost ?? refineUnit}，持有${this.forge.save.forgeStones || 0}）` : '⚠ 词条已锁定，先解锁', '#ffaa66');
        }
      });
      const lk = this.scene.add.rectangle(px + 203, ay, 30, 17, a.locked ? 0xcc8833 : 0x2a3444)
        .setInteractive({ useHandCursor: true });
      this.popupContainer.add(lk);
      this.popupContainer.add(this.scene.add.text(px + 203, ay, a.locked ? '🔓' : '🔒', { fontSize: '10px' }).setOrigin(0.5));
      lk.on('pointerdown', () => { this.forge.toggleLock(sel.uid, idx); this.refresh(); });
    });
    const extraAffixes = (sel.affixes || []).length - shownAffixes.length;
    if (extraAffixes > 0) {
      this.popupContainer.add(this.scene.add.text(px - 228, dY + 8 + shownAffixes.length * 20, `…还有${extraAffixes}条`, {
        fontSize: '9.5px', fill: '#667788', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
    }

    // 操作按钮行（固定锚点；v8.24 五格等宽：换宝石升为与穿戴/强化同级的一等操作）
    const bY1 = btnY;
    const OP_W = 92, OP_GAP = 4;
    const opX = (i) => px - (5 * OP_W + 4 * OP_GAP) / 2 + OP_W / 2 + i * (OP_W + OP_GAP);
    const mkOp = (i, label, color, onClick, enabled = true, reason = null) => {
      const b = this.scene.add.rectangle(opX(i), bY1, OP_W, 34, enabled ? color : 0x333a44)
        .setInteractive({ useHandCursor: true });
      this.popupContainer.add(b);
      this.popupContainer.add(this.scene.add.text(opX(i), bY1, label, {
        fontSize: '10.5px', fill: enabled ? '#fff' : '#667', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      b.on('pointerdown', () => {
        if (enabled) onClick();
        else this._toast(`⚠ ${reason || '条件不满足'}`, '#ffaa66');
      });
    };
    // 0 穿戴
    mkOp(0, equipped ? '卸下' : '穿戴', equipped ? 0x775522 : 0x2266aa, () => {
      if (equipped) delete this.save.equipped[slot];
      else this.save.equipped[slot] = sel.uid;
      this.onPersist?.();
      this.refresh();
    }, true);
    // 1 部位强化
    const cost = this.forge.getForgeCost(slot);
    if (cost?.maxed) {
      mkOp(1, '强化MAX', 0x3a3a4a, () => this._toast('部位强化已满级', '#ffcc44'), false, '已满级');
    } else {
      mkOp(1, `强化 💰${cost.gold}`, this.save.gold >= cost.gold ? 0x009955 : 0x3a3a4a, () => {
        const r = this.forge.forgeSlot(slot, this.save.gold || 0);
        if (r.success) {
          this.save.gold -= r.cost.gold;
          this._toast(`⚡ 强化 → Lv.${r.level}`, '#88ff88');
          this.onPersist?.();
          this.refresh();
        }
      }, this.save.gold >= cost.gold, `金币不足（需${cost.gold}）`);
    }
    // 2 升品
    const qCost = this.forge.getUpgradeQualityCost(sel.uid);
    mkOp(2, qCost === null ? '品质MAX' : `⬆品 ⚒️${qCost}`,
      qCost === null ? 0x3a3a4a : ((this.forge.save.forgeStones || 0) >= qCost ? 0xaa44bb : 0x3a3a4a),
      () => {
        const r = this.forge.upgradeQuality(sel.uid);
        if (r.success) {
          this._toast(`⬆ 升品成功：${QUALITY_NAMES[r.quality]}！+${r.newRolls || 0} 词条`, '#ff88ff');
          this.onPersist?.();
          this.refresh();
        }
      }, qCost !== null && (this.forge.save.forgeStones || 0) >= qCost,
      qCost === null ? '已最高品质' : `锻造石不足（需${qCost}）`);
    // 3 分解
    const scrapVal = this.forge.getScrapValue(sel.uid);
    mkOp(3, `分解+${scrapVal}G`, equipped ? 0x3a3a4a : 0x884444, () => {
      const r = this.forge.scrap(sel.uid);
      this.save.gold = (this.save.gold || 0) + r.gold;
      this.save.forgeStones = (this.save.forgeStones || 0) + r.stones;
      this.selectedUid = null;
      this.onPersist?.();
      this.refresh();
      this._toast(`♻️ +${r.gold}G +⚒️${r.stones}`, '#ffcc88');
    }, !equipped, '穿戴中不能分解');
    // 4 换宝石（背包宝石 chips 已删 v8.24：选择器完整承担，按钮升为常驻操作）
    if (this.gems) {
      mkOp(4, '🔍 换宝石', 0x2a5566, () => {
        this._gemPickerOpen = true;
        const cur = this.gems.save.sockets[slot] || [null, null];
        this._gemPickerSlotIdx = cur.findIndex(u => u == null) >= 0 ? cur.findIndex(u => u == null) : 0;
        this.refresh();
      }, true);
    }
  }

  /**
   * 宝石选择器（v8.15）：覆盖装备列表区的全背包浏览列表。
   * 每页 4 颗大 chips（品质色框+词条+数值+战力分），◀▶ 翻页，点选镶入 _gemPickerSlotIdx 孔。
   * 排序：战力降序（废宝石沉底）。
   */
  /**
   * 宝石面板（v9.33 重设计：按词条聚合的一屏总览）。
   * v9.32 是"每颗宝石一张卡"，109 颗 → 27 页翻页，且卡片不显示词条效果说明。
   * 现在每行 = 一个词条：效果说明 + 持有（最高品质/数量）+ 是否已镶。
   * 109 颗按 25 个词条聚合 → 2 页，一屏看完全部特效。点行展开该词条的宝石，卡上直接 [镶入孔N]。
   *
   * 布局（流式）：标题 → 孔位(60) → 操作(26) → [镶嵌|合成] 标签 → 筛选(22) → 词条行列表(每行 30)
   */
  _buildGemPicker(px, py, pw, ph, slot) {
    const top = py - ph / 2;
    const arr = this.gems.save.sockets[slot] || [null, null];
    const selIdx = Math.min(this._gemPickerSlotIdx ?? 0, 1);
    this._gemPickerSlotIdx = selIdx;
    const currentGem = arr[selIdx] ? this.gems.save.collection[arr[selIdx]] : null;
    const curPow = currentGem ? this.gems.gemScore(currentGem) : 0;

    // ===== 标题行 =====
    const titleY = top + 128;
    this.popupContainer.add(this.scene.add.text(px - 228, titleY, `💎 宝石 · ${SLOT_NAMES[slot]}`, {
      fontSize: '15px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    const back = this.scene.add.text(px + 228, titleY, '✕ 返回装备', {
      fontSize: '12px', fill: '#88aacc', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
    back.on('pointerdown', () => { this._gemPickerOpen = false; this.refresh(); });
    this.popupContainer.add(back);

    // ===== 孔位区 =====
    const holeY = titleY + 46;
    const holeX = [px - 70, px + 70];
    for (let i = 0; i < 2; i++) {
      const uid = arr[i];
      const gem = uid ? this.gems.save.collection[uid] : null;
      const isSel = i === selIdx;
      const hx = holeX[i];
      const box = this.scene.add.rectangle(hx, holeY, 124, 60, isSel ? 0x1e2f4a : 0x121a26)
        .setStrokeStyle(isSel ? 2 : 1, isSel ? 0xffdd66 : 0x334455)
        .setInteractive({ useHandCursor: true });
      this.popupContainer.add(box);
      this.popupContainer.add(this.scene.add.text(hx - 56, holeY - 22, `孔 ${i + 1}`, {
        fontSize: '9.5px', fill: isSel ? '#ffdd66' : '#667788', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      if (gem) {
        const affix = this.gems.getAffix(gem.affixId);
        const v = this.gems.gemValue(gem);
        const qc = GEM_QC[gem.quality] || '#fff';
        this.popupContainer.add(this.scene.add.text(hx, holeY - 2, `【${GEM_Q[gem.quality]}】${(affix?.name || '').slice(0, 6)}`, {
          fontSize: '10px', fill: qc, fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        const surv = this.gems.gemSurvival(gem);
        this.popupContainer.add(this.scene.add.text(hx, holeY + 16, `+${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}  ⚔${this.gems.gemPower(gem)}${surv ? ` 🛡${surv}` : ''}`, {
          fontSize: '9.5px', fill: '#aabbcc', fontFamily: 'Arial',
        }).setOrigin(0.5));
      } else {
        this.popupContainer.add(this.scene.add.text(hx, holeY - 2, '＋ 空孔', {
          fontSize: '13px', fill: '#445566', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        this.popupContainer.add(this.scene.add.text(hx, holeY + 16, '点下方宝石镶入', {
          fontSize: '9px', fill: '#334455', fontFamily: 'Arial',
        }).setOrigin(0.5));
      }
      box.on('pointerdown', () => { this._gemPickerSlotIdx = i; this._gemPickerPage = 1; this.refresh(); });
    }

    // ===== 操作行 =====
    const opY = holeY + 50;
    if (currentGem) {
      const ub = this.scene.add.rectangle(px - 190, opY, 76, 26, 0x6a3344).setInteractive({ useHandCursor: true });
      ub.setStrokeStyle(1, 0xff6688, 0.8);
      this.popupContainer.add(ub);
      this.popupContainer.add(this.scene.add.text(px - 190, opY, '🔓 拆下', { fontSize: '11.5px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      ub.on('pointerdown', () => {
        const affix = this.gems.getAffix(currentGem.affixId);
        this.gems.unequip(slot, selIdx);
        this.onPersist?.();
        this._toast(`🔓 已拆下【${GEM_Q[currentGem.quality]}】${affix?.name || ''}，回背包`, '#88ddff');
        this.refresh();
      });
    }
    this.popupContainer.add(this.scene.add.text(px + 228, opY, currentGem ? '↓ 点词条行展开，选一颗替换' : '↓ 点词条行展开，选一颗镶入', {
      fontSize: '10px', fill: '#667788', fontFamily: 'Arial',
    }).setOrigin(1, 0.5));

    // ===== 背包宝石（未镶嵌）=====
    const socketed = new Set(this.gems.getSocketed().map(g => g.uid));
    const bag = Object.keys(this.gems.save.collection).filter(u => !socketed.has(u));

    let cursorY = opY + 30;
    if (bag.length === 0) {
      this.popupContainer.add(this.scene.add.text(px, cursorY + 70, '背包暂无宝石——去 🎰 抽卡获取，或切到 ⚗️ 合成', {
        fontSize: '12px', fill: '#667788', fontFamily: 'Arial',
      }).setOrigin(0.5));
      const cb = this.scene.add.rectangle(px, cursorY + 110, 140, 30, 0x7755aa).setInteractive({ useHandCursor: true });
      this.popupContainer.add(cb);
      this.popupContainer.add(this.scene.add.text(px, cursorY + 110, '⚗️ 去合成', { fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      cb.on('pointerdown', () => { this._gemPickerTab = 'combine'; this.refresh(); });
      return;
    }

    // ===== 标签：镶嵌 | 合成 =====
    const tabY = cursorY + 8;
    const combos = this.gems.getCombos();
    const mkTab = (x, label, active, onClick) => {
      const t = this.scene.add.text(x, tabY, label, {
        fontSize: '12px', fill: active ? '#ffdd66' : '#667788', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5).setInteractive({ useHandCursor: true });
      if (active) {
        const ug = this.scene.add.graphics();
        ug.lineStyle(2, 0xffcc44, 1);
        ug.lineBetween(x - 40, tabY + 10, x + 40, tabY + 10);
        this.popupContainer.add(ug);
      }
      t.on('pointerdown', onClick);
      this.popupContainer.add(t);
    };
    mkTab(px - 60, `💎 镶嵌 (${bag.length})`, (this._gemPickerTab || 'list') !== 'combine', () => { this._gemPickerTab = 'list'; this.refresh(); });
    mkTab(px + 60, `⚗️ 合成 (${combos.length})`, this._gemPickerTab === 'combine', () => { this._gemPickerTab = 'combine'; this.refresh(); });
    if (this._gemPickerTab === 'combine') { this._buildGemCombine(px, cursorY + 24, combos); return; }
    cursorY = tabY + 22;

    // ===== 按词条聚合：affixId → { gems(按品质降序), best, count } =====
    const groups = new Map();
    for (const uid of bag) {
      const gem = this.gems.save.collection[uid];
      if (!groups.has(gem.affixId)) groups.set(gem.affixId, []);
      groups.get(gem.affixId).push(uid);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => this.gems.gemScore(this.gems.save.collection[b]) - this.gems.gemScore(this.gems.save.collection[a]));
    }
    // 本部位可用词条全集（通用 + 部位专属），背包没有的也列出作图鉴（灰显）
    const gemCfg = this.gems.config || {};
    const allIds = [...(gemCfg.generalAffixes || []).map(a => a.id), ...((gemCfg.slotAffixes || {})[slot] || []).map(a => a.id)];
    const ownedAffixes = new Set([...socketed].map(u => this.gems.save.collection[u]?.affixId).filter(Boolean));
    // 排序：已镶词条 → 背包有的（按最高战力）→ 没有的（图鉴）
    const rows = allIds.map(id => {
      const affix = this.gems.getAffix(id);
      const uids = groups.get(id) || [];
      const best = uids[0] ? this.gems.save.collection[uids[0]] : null;
      return {
        id, affix, uids,
        best,
        count: uids.length,
        socketed: ownedAffixes.has(id),
        bestPow: best ? this.gems.gemScore(best) : -1,
      };
    }).sort((a, b) => (Number(b.socketed) - Number(a.socketed)) || (b.bestPow - a.bestPow));

    // ===== 筛选：全部 / 持有 / 未持有（单行 3 个大 chip，不再按词条翻页）=====
    const filterY = cursorY + 11;
    const curFilter = this._gemFilterMode ?? 'all'; // all | owned | none
    const mkFC = (x, w, label, mode) => {
      const active = curFilter === mode;
      const c = this.scene.add.rectangle(x, filterY, w, 22, active ? 0x4466aa : 0x1c2836).setInteractive({ useHandCursor: true });
      c.setStrokeStyle(1, active ? 0x88bbff : 0x334455);
      this.popupContainer.add(c);
      this.popupContainer.add(this.scene.add.text(x, filterY, label, { fontSize: '10px', fill: active ? '#fff' : '#778899', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      c.on('pointerdown', () => { this._gemFilterMode = mode; this._gemPickerPage = 1; this.refresh(); });
    };
    const shown = curFilter === 'all' ? rows : curFilter === 'owned' ? rows.filter(r => r.count > 0) : rows.filter(r => r.count === 0);
    mkFC(px - 170, 100, `全部 (${rows.length})`, 'all');
    mkFC(px - 60, 110, `持有 (${rows.filter(r => r.count > 0).length})`, 'owned');
    mkFC(px + 60, 110, `未持有 (${rows.filter(r => r.count === 0).length})`, 'none');
    this.popupContainer.add(this.scene.add.text(px + 228, filterY, '点行展开 ↓', { fontSize: '10px', fill: '#667788', fontFamily: 'Arial' }).setOrigin(1, 0.5));
    cursorY = filterY + 11 + 6;

    // ===== 词条行列表（展开时动态减行给卡留位；卡过高时只展示前 N 颗，余下注明）=====
    const bottomLimit = py + ph / 2 - 44; // 留翻页条
    const ROW_H = 30, CARD_H = 56;
    const expandedId = this._gemExpandedAffix ?? null;
    const expandedRow = expandedId ? shown.find(r => r.id === expandedId) : null;
    // 展开时：卡最多占 (可用高 - 至少 2 行) ；超出只展示前 maxCards 颗
    const availH = bottomLimit - cursorY - 8;
    let maxCards = Infinity;
    let PER = 12;
    if (expandedRow) {
      // 卡最多占 (可用高 - 至少 2 行 - "还有N颗"提示 20)；超出只展示前 maxCards 颗
      maxCards = Math.max(1, Math.floor((availH - 2 * ROW_H - 20) / CARD_H));
      // 展开的行本身 + 其余行：保证展开行所在页放得下 行数×ROW_H + 实际卡数×CARD_H + 提示
      const cardsShown = Math.min(expandedRow.count, maxCards);
      const noteH = expandedRow.count > maxCards ? 20 : 0;
      PER = Math.max(1, Math.floor((availH - cardsShown * CARD_H - noteH) / ROW_H));
      PER = Math.min(PER, 12);
    }
    const totalPages = Math.max(1, Math.ceil(shown.length / PER));
    this._gemPickerPage = Math.max(1, Math.min(this._gemPickerPage || 1, totalPages));
    // 展开的词条若不在当前页，自动翻到它所在页
    if (expandedRow) {
      const idx = shown.findIndex(r => r.id === expandedId);
      if (idx >= 0) this._gemPickerPage = Math.floor(idx / PER) + 1;
    }
    const pageRows = shown.slice((this._gemPickerPage - 1) * PER, this._gemPickerPage * PER);
    const listTop = cursorY + 4;
    let y = listTop;
    for (const row of pageRows) {
      const has = row.count > 0;
      const isExp = expandedId === row.id;
      const affix = row.affix;
      // 行底
      const rg = this.scene.add.graphics();
      rg.fillStyle(isExp ? 0x1e2f4a : has ? 0x16202e : 0x0e1319, 0.98);
      rg.fillRoundedRect(px - 228, y, 456, ROW_H - 4, 6);
      rg.lineStyle(1, isExp ? 0xffdd66 : row.socketed ? 0x66aaff : 0x22303c, 1);
      rg.strokeRoundedRect(px - 228, y, 456, ROW_H - 4, 6);
      this.popupContainer.add(rg);
      const zone = this.scene.add.rectangle(px, y + (ROW_H - 4) / 2, 456, ROW_H - 4, 0xffffff, 0)
        .setInteractive({ useHandCursor: has });
      this.popupContainer.add(zone);
      // 左：词条名（已镶标记）
      const nameColor = !has ? '#3a4454' : row.socketed ? '#88c8ff' : '#ffffff';
      this.popupContainer.add(this.scene.add.text(px - 218, y + (ROW_H - 4) / 2, `${row.socketed ? '◀ ' : ''}${affix?.name || row.id}`, {
        fontSize: '11.5px', fill: nameColor, fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      // 中：效果说明（取最高品质的数值代入 desc；desc 模板自带 %，不再追加）
      let desc = affix?.desc || '';
      if (has && row.best) {
        const v = this.gems.gemValue(row.best);
        desc = desc.replace('{v}', `${Math.round(v * 100) / 100}`);
      } else if (affix) {
        const v0 = affix.values?.[0] ?? 0;
        desc = desc.replace('{v}', `${v0}`).replace('（蓝色起步）', '').replace('（红起步）', '').replace('（至尊专属）', '').replace('（至尊）', '');
      }
      this.popupContainer.add(this.scene.add.text(px - 118, y + (ROW_H - 4) / 2, desc, {
        fontSize: '9.5px', fill: !has ? '#2a3340' : '#99aabb', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      // 右：持有（最高品质 + 数量）/ 未持有
      if (has) {
        const qc = GEM_QC[row.best.quality] || '#fff';
        this.popupContainer.add(this.scene.add.text(px + 218, y + (ROW_H - 4) / 2, `【${GEM_Q[row.best.quality]}】×${row.count} ${isExp ? '▲' : '▼'}`, {
          fontSize: '10px', fill: qc, fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(1, 0.5));
      } else {
        this.popupContainer.add(this.scene.add.text(px + 218, y + (ROW_H - 4) / 2, '未持有', {
          fontSize: '9.5px', fill: '#2a3340', fontFamily: 'Arial',
        }).setOrigin(1, 0.5));
      }
      y += ROW_H;
      zone.on('pointerdown', () => {
        if (!has) return;
        this._gemExpandedAffix = isExp ? null : row.id;
        this.refresh();
      });
      // 展开：该词条的宝石卡（每颗 56 高，卡上直接镶入）。超过 maxCards 只展示前 N 颗（已按战力降序，最强的在前）
      if (isExp && has) {
        const shownUids = row.uids.slice(0, maxCards);
        for (const uid of shownUids) {
          const gem = this.gems.save.collection[uid];
          const v = this.gems.gemValue(gem);
          const qc = GEM_QC[gem.quality] || '#fff';
          const power = this.gems.gemPower(gem);
          const surv = this.gems.gemSurvival(gem);
          const score = power + surv;
          const dead = v <= 0;
          const cy = y + 26;
          const cg = this.scene.add.graphics();
          cg.fillStyle(dead ? 0x1a1518 : 0x14202c, 0.98);
          cg.fillRoundedRect(px - 200, y + 2, 428, 52, 6);
          cg.lineStyle(1, dead ? 0x553333 : 0x446688, 1);
          cg.strokeRoundedRect(px - 200, y + 2, 428, 52, 6);
          this.popupContainer.add(cg);
          const valStr = `+${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}`;
          this.popupContainer.add(this.scene.add.text(px - 186, cy, `【${GEM_Q[gem.quality]}】${valStr}`, {
            fontSize: '12px', fill: qc, fontFamily: 'Arial', fontStyle: 'bold',
          }).setOrigin(0, 0.5));
          this.popupContainer.add(this.scene.add.text(px - 80, cy, `⚔${power}${surv ? ` 🛡${surv}` : ''}${dead ? '（品质不足无效果）' : ''}`, {
            fontSize: '10px', fill: dead ? '#664444' : '#99aabb', fontFamily: 'Arial',
          }).setOrigin(0, 0.5));
          if (!dead) {
            const diff = score - curPow;
            const eb = this.scene.add.rectangle(px + 186, cy, 84, 30, diff >= 0 ? 0x2266aa : 0x6a5522).setInteractive({ useHandCursor: true });
            eb.setStrokeStyle(1, 0x66aaff, 0.7);
            this.popupContainer.add(eb);
            this.popupContainer.add(this.scene.add.text(px + 186, cy - 6, `💎 镶入孔${selIdx + 1}`, {
              fontSize: '10.5px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold',
            }).setOrigin(0.5));
            if (currentGem) {
              this.popupContainer.add(this.scene.add.text(px + 186, cy + 9, `${diff >= 0 ? '+' : ''}${diff}⚡`, {
                fontSize: '9px', fill: diff >= 0 ? '#88ff88' : '#ffcc66', fontFamily: 'Arial', fontStyle: 'bold',
              }).setOrigin(0.5));
            }
            eb.on('pointerdown', () => {
              const replaced = arr[selIdx];
              this.gems.equip(slot, selIdx, uid);
              this.onPersist?.();
              const oldName = replaced ? this.gems.getAffix(this.gems.save.collection[replaced]?.affixId)?.name || '' : '';
              const net = score - curPow;
              this._toast(`💎 已镶入孔${selIdx + 1}${replaced ? `（替换${oldName}）` : ''} · 净增 ${net >= 0 ? '+' : ''}${net}⚡`, '#88ff88');
              this.refresh();
            });
          }
          y += 56;
        }
        const hidden = row.count - shownUids.length;
        if (hidden > 0) {
          this.popupContainer.add(this.scene.add.text(px, y + 10, `… 还有 ${hidden} 颗同词条低品质宝石未展示（已按战力降序）`, {
            fontSize: '9.5px', fill: '#667788', fontFamily: 'Arial',
          }).setOrigin(0.5));
          y += 20;
        }
      }
    }
    // 翻页
    if (totalPages > 1) {
      const pyp = bottomLimit + 20;
      const mkP = (x, label, dir, enabled) => {
        const a = this.scene.add.text(x, pyp, label, {
          fontSize: '20px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
        if (enabled) a.on('pointerdown', () => { this._gemPickerPage += dir; this._gemExpandedAffix = null; this.refresh(); });
        this.popupContainer.add(a);
      };
      mkP(px - 140, '◀', -1, this._gemPickerPage > 1);
      this.popupContainer.add(this.scene.add.text(px, pyp, `${this._gemPickerPage} / ${totalPages}`, {
        fontSize: '13px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      mkP(px + 140, '▶', 1, this._gemPickerPage < totalPages);
    }
  }

  /** 宝石合成页（从宝石面板的标签进入） */
  _buildGemCombine(px, top, combos) {
    if (combos.length === 0) {
      this.popupContainer.add(this.scene.add.text(px, top + 60, [
        '暂无可合成组', '',
        '规则（原版）：3 颗同词条同品质 → 1 颗高一档品质',
        '宝石来源：BOSS 击杀必掉 · 波次通关概率掉 · 抽卡',
      ].join('\n'), {
        fontSize: '11.5px', fill: '#667788', fontFamily: 'Arial', align: 'center', lineSpacing: 4,
      }).setOrigin(0.5));
      return;
    }
    const allBtn = this.scene.add.rectangle(px + 150, top + 6, 156, 30, 0x7755aa).setInteractive({ useHandCursor: true });
    this.popupContainer.add(allBtn);
    this.popupContainer.add(this.scene.add.text(px + 150, top + 6, '⚗️ 一键合成全部', {
      fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    allBtn.on('pointerdown', () => {
      let done = 0, gained = 0;
      let guard = 0;
      while (guard < 100) {
        guard++;
        const ready = this.gems.getCombos()[0];
        if (!ready) break;
        const beforePow = ready.pick.reduce((s, u) => s + this.gems.gemScore(this.gems.save.collection[u]), 0);
        const r = this.gems.combine(ready.pick);
        if (r.success) { done++; gained += this.gems.gemScore(this.gems.save.collection[r.gem.uid]) - beforePow; }
        else break;
      }
      this.onPersist?.();
      this.refresh();
      if (done === 0) { this._toast('⚠ 没有可合成的宝石组', '#ffaa66'); return; }
      const sign = gained > 0 ? '+' : '';
      this._toast(`⚗️ 合成 ${done} 组，宝石战力 ${sign}${Math.round(gained)}（未镶嵌，镶上后生效）`, '#ffdd44');
    });

    const PERC = 4;
    const cTotal = Math.max(1, Math.ceil(combos.length / PERC));
    this._comboPage = Math.max(1, Math.min(this._comboPage || 1, cTotal));
    combos.slice((this._comboPage - 1) * PERC, this._comboPage * PERC).forEach((cg, i) => {
      const affix = this.gems.getAffix(cg.affixId);
      const qc = GEM_QC[cg.baseQ] || '#fff';
      const nqc = GEM_QC[cg.baseQ + 1] || '?';
      const curPow = cg.pick.reduce((s, u) => s + this.gems.gemScore(this.gems.save.collection[u]), 0);
      const newPow = this.gems.gemScore({ affixId: cg.affixId, quality: cg.baseQ + 1 });
      const y = top + 52 + i * 88;
      const g = this.scene.add.graphics();
      g.fillStyle(0x000000, 0.3); g.fillRoundedRect(px - 226, y - 34 + 2, 452, 72, 10);
      g.fillStyle(0x1a2230, 0.98); g.fillRoundedRect(px - 228, y - 34, 452, 72, 10);
      g.lineStyle(2, 0x7755aa, 1); g.strokeRoundedRect(px - 228, y - 34, 452, 72, 10);
      this.popupContainer.add(g);
      this.popupContainer.add(this.scene.add.text(px - 204, y - 14, `【${qc}】${affix?.name || cg.affixId} ×${cg.count}  →  【${nqc}】`, {
        fontSize: '13px', fill: qc, fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      this.popupContainer.add(this.scene.add.text(px - 204, y + 10, `宝石战力 ${curPow} → ${newPow}（${newPow >= curPow ? '+' : ''}${newPow - curPow}，未镶嵌）`, {
        fontSize: '10.5px', fill: newPow >= curPow ? '#88ff88' : '#ffcc66', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      const cb = this.scene.add.rectangle(px + 190, y, 76, 34, 0x7755aa).setInteractive({ useHandCursor: true });
      this.popupContainer.add(cb);
      this.popupContainer.add(this.scene.add.text(px + 190, y, '⚗️ 合成', { fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      cb.on('pointerdown', () => {
        const r = this.gems.combine(cg.pick);
        if (r.success) {
          this.onPersist?.();
          this._toast(`💎 合成成功 → ${nqc}【${affix?.name}】`, '#ffdd44');
          this.refresh();
        } else {
          this._toast(`⚠ 合成失败：${r.reason || '?'}`, '#ffaa66');
        }
      });
    });
    if (cTotal > 1) {
      const pyp = top + 52 + PERC * 88 - 20;
      const mkC = (x, label, dir, enabled) => {
        const a = this.scene.add.text(x, pyp, label, {
          fontSize: '20px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
        if (enabled) a.on('pointerdown', () => { this._comboPage += dir; this.refresh(); });
        this.popupContainer.add(a);
      };
      mkC(px - 140, '◀', -1, this._comboPage > 1);
      this.popupContainer.add(this.scene.add.text(px, pyp, `${this._comboPage} / ${cTotal}`, {
        fontSize: '13px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      mkC(px + 140, '▶', 1, this._comboPage < cTotal);
    }
  }

  /** 一键穿戴最强（原版换装心智）：每部位装备池按战力分排序，穿最高件；部位强化自动继承无需顾虑 */
  _equipBestAll() {
    const SLOTS = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
    let changed = 0;
    const details = [];
    for (const slot of SLOTS) {
      const pool = this.forge.save.inventory.filter(i => i.slot === slot);
      if (pool.length === 0) continue;
      pool.sort((a, b) => this.score(b) - this.score(a));
      const best = pool[0];
      const curUid = this.save.equipped[slot];
      if (curUid === best.uid) continue; // 已是最强
      const cur = curUid != null ? this.forge.save.inventory.find(i => i.uid === curUid) : null;
      const gain = this.score(best) - (cur ? this.score(cur) : 0);
      this.save.equipped[slot] = best.uid;
      changed++;
      details.push(`${slot.slice(0, 2)}+${gain}`);
    }
    if (changed > 0) {
      this.onPersist?.();
      this.refresh();
      this.scene.cameras.main.flash(200, 100, 255, 150);
      this._toast(`⬆️ 已更新 ${changed} 个部位（${details.join(' ')}）`, '#88ff88');
    } else {
      this._toast('✓ 六个部位都已是背包最强，无需更换', '#88ddff');
    }
  }

  /** 一键合成装备（原版批量合成语义）：全仓库扫同部位同品质 ×3 组循环合成，穿戴件自动排除 */
  _combineAllEquipment() {
    let done = 0;
    let guard = 0;
    while (guard < 200) {
      guard++;
      const equippedUids = new Set(Object.values(this.save.equipped || {}));
      const groups = {};
      for (const it of this.forge.save.inventory) {
        if (equippedUids.has(it.uid)) continue;
        const key = `${it.slot}_${it.quality}`;
        (groups[key] = groups[key] || []).push(it);
      }
      const ready = Object.values(groups).find(g => g.length >= 3);
      if (!ready) break;
      const r = this.forge.combine([ready[0].uid, ready[1].uid, ready[2].uid]);
      if (r.success) done++;
      else break;
    }
    if (done > 0) {
      this.selectedUid = null;
      this.onPersist?.();
      this.refresh();
      this.scene.cameras.main.flash(250, 170, 120, 255);
      this._toast(`⚗️ 一键合成完成：${done} 组（升品 +${done} 件）`, '#ffdd44');
    } else {
      this._toast('⚠ 没有可合成的装备组（需 3 件同部位同品质，穿戴件除外）', '#ffaa66');
    }
  }

  _toast(msg, color = '#88ddff') {    this._toastText?.destroy();
    this._toastText = this.scene.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 80, msg, {
      fontSize: '13px', fill: color, fontFamily: 'Arial', fontStyle: 'bold',
      backgroundColor: '#000000dd', padding: { x: 12, y: 6 },
    }).setOrigin(0.5).setDepth(770);
    this.scene.tweens.add({ targets: this._toastText, alpha: 0, delay: 1500, duration: 400, onComplete: () => this._toastText?.destroy() });
  }

  destroy() {
    if (this.container) { this.container.destroy(); this.container = null; }
  }
}
