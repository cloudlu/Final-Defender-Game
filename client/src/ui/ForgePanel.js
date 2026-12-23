import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { affixCn } from './statNames.js';
import { fx } from './FxSettings.js';
import { QUALITY_ORDER, QUALITY_NAMES, QUALITY_SKILL_BONUS, EQUIPMENT_SETS, SET_MIN_TIER, SET_SIX_PIECE, SLOT_NAMES, SLOT_ORDER, QUALITY_COLORS } from '../engine/EquipmentForgeSystem.js';
import { GEM_QUALITY_COLORS } from '../engine/GemSystem.js';

// 品质色从 EquipmentForgeSystem.QUALITY_COLORS 取（v9.53g 唯一定义）；这里只补 CSS 字串形态供文本 fill 用
const hexCss = (n) => `#${n.toString(16).padStart(6, '0')}`;
const RARITY_COLORS = Object.fromEntries(Object.entries(QUALITY_COLORS).map(([q, border]) => [q, { border, color: hexCss(border) }]));

// 部位名/图标：名称从 EquipmentForgeSystem.SLOT_NAMES 取（v9.53g 唯一定义），图标是 UI 独有
const SLOT_ICONS = { weapon: '⚔️', helmet: '🪖', coat: '🛡️', bracers: '🧤', pants: '👖', shoes: '👟' };

const GEM_QC = GEM_QUALITY_COLORS;

/**
 * 套装 6 件档系列专属的短文案（v9.57）。从 SET_SIX_PIECE 派生而非手抄——铁律 15：同一张表只有一个定义处。
 * 套装条（每系列一行）用 short；选择条/详情用不到长文案。
 */
const SET_SIX_LABEL = Object.fromEntries(Object.entries(SET_SIX_PIECE).map(([id, eff]) => {
  const [k, v] = Object.entries(eff)[0];
  const label = {
    burnAmp: `灼烧+${v}%`, freezeAmp: `冻结时长+${v}%`, stunAmp: `麻痹时长+${v}%`,
    knockAmp: `击退+${v}%`, resistPierce: `无视抗性${v}%`, cdReduce: `能量CD-${v}%`, gunPierce: `穿透+${v}`,
  }[k];
  return [id, label];
}));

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

  constructor(scene, forgeSystem, globalSave, { onClose, onPersist, gemSystem = null, vipSystem = null, onOpenGems = null, initialSlot = null, onPopupToggle = null } = {}) {
    this.scene = scene;
    this.forge = forgeSystem;
    this.save = globalSave;
    this.save.equipped = this.save.equipped || {};
    this.gems = gemSystem;
    this.vip = vipSystem; // 可选：VIP 洗练折扣（无则原价）
    this.onClose = onClose;
    this.onPersist = onPersist;
    this.onOpenGems = onOpenGems; // v9.40：跳转独立宝石面板（MenuScene 注入）
    this.onPopupToggle = onPopupToggle; // v9.56：部位弹窗开/关通知（MenuScene 用来藏主菜单战力条——它与弹窗底栏 y 重合）
    this.activeSlot = initialSlot;  // null = 主页；'weapon' 等 = 部位弹窗
    this.selectedUid = initialSlot ? (this.save.equipped[initialSlot] ?? null) : null; // 弹窗内选中的装备
    this._transferPickUid = null; // v9.56：系列选择条展开中的装备 uid（null=收起）
    this._page = 1;
    this.build();
  }

  /** 洗练折扣（VIP 特权，0.7~1） */
  get _rerollDiscount() { return this.vip?.rerollDiscount ?? 1; }
  /** 单条洗练价（已含折扣） */
  get _rerollCost() { return this.forge.getRerollCost(this._rerollDiscount); }

  /** 装备战力评分（v9.46 委托引擎 scoreEntry——与结算页批量比较共用单一数据源） */
  score(entry) {
    return this.forge.scoreEntry(entry);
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
      if (this.activeSlot) { this.activeSlot = null; this.selectedUid = null; this.refresh(); }
      else { this.destroy(); this.onClose?.(); }
    });

    this.container.add(this.scene.add.text(cx, 32, '🔧 装备', {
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

    // ===== 快捷操作行（y=96 在资源行与部位卡之间）=====
    // v9.41：宝石独立为 GemPanel 后，装备面板不再放任何宝石操作——"一键合成宝石"已迁到宝石面板常驻。
    // v9.58：3 按钮等宽 108，间距 12：总宽 3×108+2×12=348，居中（原 2×164+12=340）
    const QUICK_W = 108, QUICK_GAP = 12, QUICK_N = 3;
    const mkQuick = (idx, label, color, onClick) => {
      const x = cx - (QUICK_N * QUICK_W + (QUICK_N - 1) * QUICK_GAP) / 2 + QUICK_W / 2 + idx * (QUICK_W + QUICK_GAP);
      const b = this.scene.add.rectangle(x, 96, QUICK_W, 28, color).setInteractive({ useHandCursor: true });
      this.container.add(b);
      this.container.add(this.scene.add.text(x, 96, label, {
        fontSize: '10.5px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      b.on('pointerdown', onClick);
    };
    mkQuick(0, '⚗️ 一键合成', 0x7755aa, () => this._combineAllEquipment());
    mkQuick(1, '⬆️ 一键穿最强', 0x228866, () => this._equipBestAll());
    mkQuick(2, '♻️ 一键分解', 0x884433, () => this._openBulkScrap());

    this.pageContainer = this.scene.add.container(0, 0);
    this.container.add(this.pageContainer);
    this.popupContainer = this.scene.add.container(0, 0).setDepth(720);
    this.container.add(this.popupContainer);

    this.container.add(this.scene.add.text(cx, height - 14, '宝石镶在部位孔位：换装备自动保留 · 部位强化替换自动继承 · 点空白返回/关闭 · 宝石操作在 💎 宝石面板', {
      fontSize: '10px', fill: '#667', fontFamily: 'Arial',
    }).setOrigin(0.5));

    this.refresh();
  }

  refresh() {
    this.resText.setText(`💰 ${this.save.gold || 0}  💎 ${this.save.diamond || 0}  ⚒️ ${this.forge.save.forgeStones || 0}  📜 ${this.forge.save.gunResearch?.level || 0}级`);
    this._buildPage();
    this._buildPopup();
    this.onPopupToggle?.(!!this.activeSlot);
  }

  // ================= 主页：6 部位卡 =================

  _buildPage() {
    this.pageContainer.removeAll(true);
    // 弹窗开时主页淡出（避免透视干扰）
    this.pageContainer.setAlpha(this.activeSlot ? 0 : 1);
    if (this.activeSlot) return;

    const cx = GAME_WIDTH / 2;
    const SLOTS = SLOT_ORDER;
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
        // 穿戴件预览（有套装时带系列名）
        const setInfo = this.forge.getSet(entry);
        this.pageContainer.add(this.scene.add.text(x, y - 38, `${QUALITY_NAMES[entry.quality]}·${entry.tier}阶${setInfo ? ` ${setInfo.icon}${setInfo.name}` : ''}  ⚡${this.score(entry)}`, {
          fontSize: '13px', fill: rc.color, fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        // 词条全显示（v9.44：此前 slice(0,2)+"…还有N条"——亮亮 6 件彩装 4 条词条，每张卡都挂"还有2条"。
        // 卡高 170 够放 4 行（14px 行距），与先锋官面板统一：不再截断）
        const affixes = entry.affixes || [];
        if (affixes.length === 0) {
          this.pageContainer.add(this.scene.add.text(x, y - 8, '无词条', {
            fontSize: '10px', fill: '#556677', fontFamily: 'Arial',
          }).setOrigin(0.5));
        }
        // 4 条时从 y-24 起（末行 y+18），3 条以下垂直居中于词条区
        const affTop = affixes.length >= 4 ? y - 24 : y - 16 + (Math.max(0, 3 - affixes.length) * 7);
        affixes.forEach((a, ai) => {
          this.pageContainer.add(this.scene.add.text(x - cardW / 2 + 18, affTop + ai * 14,
            `${affixCn(a.name)}+${fmtVal(a)}`, {
              fontSize: '10px', fill: '#99aabb', fontFamily: 'Arial',
            }).setOrigin(0, 0.5));
        });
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
      zone.on('pointerdown', () => { this.activeSlot = slot; this.selectedUid = uid ?? null; this.refresh(); });
    });

    this._buildSetStrip();
  }

  /**
   * 套装条（v9.53）：部位卡下方，列出穿戴中带系列的套装进度 + 已激活效果。
   * 只显示 ≥1 件穿戴的系列；一件都没有时给一行说明（老存档/低阶装备无套装，玩家需要知道去哪拿）。
   * 布局：固定锚点 y=690 起，最多 6 系列一行放得下（每系列 ~80px）。
   */
  _buildSetStrip() {
    const cx = GAME_WIDTH / 2;
    const top = 690;
    const { counts } = this.forge.getSetBonuses(this.save.equipped || {});
    const worn = Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    this.pageContainer.add(this.scene.add.text(cx - 240, top, '🧬 套装', {
      fontSize: '13px', fill: '#ffcc44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    this.pageContainer.add(this.scene.add.text(cx - 180, top, `${SET_MIN_TIER} 阶起带系列（7 套）· 2 件 元素/枪械+15% · 4 件 伤害+8%/攻击+20 · 6 件 +30% 与系列专属 · 转移在部位弹窗`, {
      fontSize: '10px', fill: '#778899', fontFamily: 'Arial',
    }).setOrigin(0, 0.5));
    if (worn.length === 0) {
      this.pageContainer.add(this.scene.add.text(cx, top + 26, '3 阶及以上装备带套装系列 · 3 件同系列合成继承', {
        fontSize: '11px', fill: '#556677', fontFamily: 'Arial',
      }).setOrigin(0.5));
      return;
    }
    worn.forEach(([setId, n], i) => {
      const set = EQUIPMENT_SETS[setId];
      const y = top + 24 + i * 22;
      const active2 = n >= 2, active4 = n >= 4, active6 = n >= 6;
      this.pageContainer.add(this.scene.add.text(cx - 240, y, `${set.icon} ${set.name} ${n}/6`, {
        fontSize: '12px', fill: n >= 2 ? set.color : '#8899aa', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      // 三个档位标记（v9.66 拆三段独立文本）：此前整行一个 text 一个颜色，●/○ 10px
      // 小圆点区分度差——2 件激活后整行（含未激活档）都是套装亮色，玩家实测
      // "两件装备三种效果都亮起来了"。现在已激活段亮套装色、未激活段暗灰。
      // 固定锚点分段：最宽组合 6️⃣ 元素+30% 无视抗性30% ≈118px 止于 x≈404，
      // 不越进度条左缘 410（v9.57 布局约束不变）
      const elemWord = set.element ? '元素' : '枪械';
      const segs = [
        { x: cx - 150, on: active2, t: `2️⃣ ${elemWord}+15%` },
        { x: cx - 84, on: active4, t: '4️⃣ 伤害+8% 攻击+20' },
        { x: cx + 16, on: active6, t: `6️⃣ ${elemWord}+30% ${SET_SIX_LABEL[setId]}` },
      ];
      for (const m of segs) {
        this.pageContainer.add(this.scene.add.text(m.x, y, m.t, {
          fontSize: '10px', fill: m.on ? set.color : '#3d4a5c', fontFamily: 'Arial',
        }).setOrigin(0, 0.5));
      }
      // 进度条 6 格（右移贴边：x 从 cx+150 起到 528，给三档文案留 300px——v9.57 实机截图抓到 6 件行"穿透+1"被进度条盖住）
      for (let k = 0; k < 6; k++) {
        const bx = cx + 150 + k * 20;
        const bar = this.scene.add.rectangle(bx, y, 17, 8, k < n ? set.rgb : 0x223044);
        this.pageContainer.add(bar);
      }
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
    closeBtn.on('pointerdown', () => { this.activeSlot = null; this.selectedUid = null; this.refresh(); });
    this.popupContainer.add(closeBtn);

    // ===== 宝石孔（只读预览）：点击任一孔 / "宝石面板"按钮 → 跳转独立 GemPanel（v9.40）=====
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
        hole.on('pointerdown', () => this._openGems(slot));
      }
      const pickBtn = this.scene.add.text(px + pw / 2 - 20, py - ph / 2 + 92, '💎 宝石面板 ▸', {
        fontSize: '12px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
      pickBtn.on('pointerdown', () => this._openGems(slot));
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

      const entrySet = this.forge.getSet(entry);
      this.popupContainer.add(this.scene.add.text(px - 204, y - 22, `${QUALITY_NAMES[entry.quality]}·${entry.tier}阶${entrySet ? `  ${entrySet.icon}${entrySet.name}` : ''}`, {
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
    // （每页 3 件：末卡底 505、分页 529，远在选择条 dY-84=661 之上——与选择条不重叠）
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
    const selSet = this.forge.getSet(sel);

    this.popupContainer.add(this.scene.add.text(px - 228, dY - 14,
      `${QUALITY_NAMES[sel.quality]}·${sel.tier}阶${selSet ? `  ${selSet.icon}${selSet.name}` : ''}  ⚡${this.score(sel)}  技能伤害+${Math.round((QUALITY_SKILL_BONUS[sel.quality] || 0) * 100)}%`, {
      fontSize: '11.5px', fill: rc.color, fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    // 词条+洗练/锁定（v9.44：全显示——彩装上限 4 条，与 4 行固定区吻合；此前 slice(0,4)+"还有N条"是死分支，
    // 保留只会让未来词条数上调时悄悄截断，与先锋官/主页"不截断"统一）
    // v9.16 洗练对齐原版：🎲 重掷整条词条（类型+数值）；🔒锁定 → 一键洗练时保留
    // v9.19：删除 tierMult 显示倍率——原版品阶只影响基础攻击，词条数值与品阶无关；
    // 此前显示按 ×(1+0.1×(阶-1)) 放大但引擎不放大，造成"显示 ≠ 实际生效"
    const shownAffixes = sel.affixes || [];
    // v9.56 系列选择条：点「🧬转系列」后在词条区上方展开 6 选 1（锚点 dY-62，高 24 → 底 dY-50，
    // 与分页按钮底缘 dY-32 留 18px；标题行 dY-80 在列表末卡之下）
    if (this._transferPickUid === sel.uid) this._buildTransferPicker(px, dY - 62, sel);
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
      // v9.58：锻造石入账到 equipment 子档（资源栏/洗练/升品读写处）。此前写顶层 this.save.forgeStones——
      // 本会话内资源栏不涨，要等下次启动 absorbOrphanMaterials 才被合并回去（单件分解"石头没到账"的根因）
      this.forge.save.forgeStones = (this.forge.save.forgeStones || 0) + r.stones;
      this.selectedUid = null;
      this.onPersist?.();
      this.refresh();
      this._toast(`♻️ +${r.gold}G +⚒️${r.stones}`, '#ffcc88');
    }, !equipped, '穿戴中不能分解');
    // 4 系列转移（v9.56）：确定性换系列。此前这格是「💎 换宝石」跳转——弹窗顶部已有「💎 宝石面板 ▸」
    //    同功能入口，这里让位给系列转移。
    //    无系列装备（tier<3 或显式关闭）禁用并说明原因：按生成规则它们本来就不带系列，不许凭空造
    const transferCost = selSet ? this.forge.getTransferCost(sel.tier, this._rerollDiscount) : null;
    const stones = this.forge.save.forgeStones || 0;
    const transferReason = !selSet ? `${sel.tier}阶装备无套装系列（${SET_MIN_TIER} 阶起才有）`
      : stones < transferCost ? `锻造石不足（需${transferCost}）` : null;
    mkOp(4, selSet ? `🧬转系列 ⚒️${transferCost}` : '🧬转系列',
      selSet ? (stones >= transferCost ? 0x6a4a9a : 0x3a3a44) : 0x333a44,
      () => { this._transferPickUid = this._transferPickUid === sel.uid ? null : sel.uid; this.refresh(); },
      !transferReason, transferReason);
  }

  /**
   * 系列选择条（v9.56）：系列小按钮横排，点中即转移（锻造石，确定性）。
   * 显示在词条区上方（dY-50），当前系列高亮且不可选。v9.57：7 系列（+火线），每格 60 宽 × 7 + 间距 4 = 444 < 452 弹窗内宽。
   */
  _buildTransferPicker(px, y, sel) {
    const cur = this.forge.getSet(sel);
    const stones = this.forge.save.forgeStones || 0;
    const W = 60, GAP = 4;
    const x0 = px - (7 * W + 6 * GAP) / 2 + W / 2;
    this.popupContainer.add(this.scene.add.text(px - 228, y - 22, `🧬 转移到哪个系列？（当前 ${cur.icon}${cur.name} · 每次 ⚒️${this.forge.getTransferCost(sel.tier, this._rerollDiscount)}）`,
      { fontSize: '10px', fill: '#cc99ff', fontFamily: 'Arial' }).setOrigin(0, 0.5));
    Object.values(EQUIPMENT_SETS).forEach((set, i) => {
      const x = x0 + i * (W + GAP);
      const isCur = set.id === cur.id;
      const cost = this.forge.getTransferCost(sel.tier, this._rerollDiscount);
      const can = !isCur && stones >= cost;
      const b = this.scene.add.rectangle(x, y, W, 24, isCur ? set.rgb : can ? 0x2a2240 : 0x1a1a24)
        .setInteractive({ useHandCursor: can });
      b.setStrokeStyle(1, set.rgb, isCur ? 1 : 0.7);
      this.popupContainer.add(b);
      this.popupContainer.add(this.scene.add.text(x, y - 4, `${set.icon}${set.name}`, {
        fontSize: '9.5px', fill: isCur ? '#fff' : can ? set.color : '#555', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      // 6 件档专属短文案（v9.57）：让玩家选系列时看到差异，而不是 7 个只有颜色不同的按钮
      this.popupContainer.add(this.scene.add.text(x, y + 7, SET_SIX_LABEL[set.id], {
        fontSize: '7.5px', fill: isCur ? '#fff' : can ? '#aabbcc' : '#445', fontFamily: 'Arial',
      }).setOrigin(0.5));
      b.on('pointerdown', () => {
        if (isCur) { this._toast(`${set.icon} 已是${set.name}系列`, '#88ddff'); return; }
        if (!can) { this._toast(`⚠ 锻造石不足（需${cost}，持有${stones}）`, '#ffaa66'); return; }
        const r = this.forge.transferSet(sel.uid, set.id, this._rerollDiscount);
        if (r.success) {
          this._transferPickUid = null;
          this.onPersist?.();
          this.refresh();
          fx.flash(this.scene, 200, 120, 255, 120);
          this._toast(`🧬 ${EQUIPMENT_SETS[r.prevSet].name} → ${set.icon}${set.name} · 花 ${r.cost}⚒️`, '#cc99ff');
        } else if (r.reason === 'poor_stones') {
          this._toast(`⚠ 锻造石不足（需${r.cost}，持有${this.forge.save.forgeStones || 0}）`, '#ffaa66');
        }
      });
    });
  }

  /** 跳转独立宝石面板（v9.40）：关闭本面板后由 MenuScene 打开 GemPanel；未注入回调时静默 */
  _openGems(slot) {
    if (!this.onOpenGems) return;
    this.destroy();
    this.onClose?.();
    this.onOpenGems(slot);
  }

  /** 一键穿戴最强（原版换装心智）：每部位装备池按战力分排序，穿最高件；部位强化自动继承无需顾虑 */
  _equipBestAll() {
    const SLOTS = SLOT_ORDER;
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
      fx.flash(this.scene, 200, 100, 255, 150);
      this._toast(`⬆️ 已更新 ${changed} 个部位（${details.join(' ')}）`, '#88ff88');
    } else {
      this._toast('✓ 六个部位都已是背包最强，无需更换', '#88ddff');
    }
  }

  /** 一键合成装备（原版批量合成语义）：全仓库扫同部位同品质 ×3 组循环合成，穿戴件自动排除 */
  _combineAllEquipment() {
    let done = 0;
    let guard = 0;
    // v9.47b：此前两个 bug 叠加导致一键合成整体失效——
    //  (1) 分组只看「≥3 件」，没排除 rainbow：3 件未穿戴的彩装被当成可合成组，引擎正确拒绝（max_quality）
    //  (2) 遇到失败就 break：第 1 轮撞上彩装组即停，后面所有白/蓝/紫组全部不处理，
    //      但 done=0 → 提示「没有可合成的装备组」——提示是假的。
    //  修：满品质组不参与扫描；引擎拒绝的组记入 skip 不再重试，继续处理其余组。
    const skipped = {};
    const skip = new Set(); // 被引擎拒绝过的 uid，本轮不再参与
    const MAX_Q = QUALITY_ORDER[QUALITY_ORDER.length - 1];
    while (guard < 200) {
      guard++;
      const equippedUids = new Set(Object.values(this.save.equipped || {}));
      const groups = {};
      for (const it of this.forge.save.inventory) {
        if (equippedUids.has(it.uid) || skip.has(it.uid)) continue;
        if (it.quality === MAX_Q) continue; // 彩装已满品质，合成无意义
        const key = `${it.slot}_${it.quality}`;
        (groups[key] = groups[key] || []).push(it);
      }
      const ready = Object.values(groups).find(g => g.length >= 3);
      if (!ready) break;
      const trio = [ready[0], ready[1], ready[2]];
      const r = this.forge.combine(trio.map(e => e.uid));
      if (r.success) done++;
      else {
        skipped[`${trio[0].slot}_${trio[0].quality}`] = r.reason || '?';
        for (const it of trio) skip.add(it.uid);
      }
    }
    if (done > 0) {
      this.selectedUid = null;
      this.onPersist?.();
      this.refresh();
      fx.flash(this.scene, 250, 170, 120, 255);
      const skipNote = Object.keys(skipped).length ? ` · 跳过 ${Object.keys(skipped).length} 组` : '';
      this._toast(`⚗️ 一键合成完成：${done} 组（升品 +${done} 件）${skipNote}`, '#ffdd44');
    } else if (Object.keys(skipped).length) {
      this._toast(`⚠ 有可合成组但被拒绝：${Object.entries(skipped).map(([k, v]) => `${k}(${v})`).join(' ')}`, '#ffaa66');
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

  // ================= v9.58 一键分解低阶装备 =================
  // 用户："如何快速分解掉低阶段的装备？"——此前只有单件分解 + 结算页"分解白/蓝"，背包里堆了几十件低阶装只能一件件点。
  // 筛选：品质上限（白 / 白+绿 / 白+绿+蓝）× 品阶上限；穿戴中和词条锁定件永远排除（引擎 findScrapCandidates 口径）。
  // 分解前显示件数与收益，确认才执行。

  static BULK_QUALITY_STEPS = ['white', 'green', 'blue'];

  _openBulkScrap() {
    this._closeBulkScrap();
    const maxTier = this.forge.save.inventory.reduce((m, it) => Math.max(m, it.tier || 1), 1);
    // 默认：品质 ≤ 蓝、品阶 < 背包最高阶（"低阶" = 比最好的低至少 1 阶）；只有 1 阶装备时退到 1
    this._scrapQ = 2; // BULK_QUALITY_STEPS 索引：blue
    this._scrapTier = Math.max(1, maxTier - 1);
    const layer = this.scene.add.container(0, 0);
    this.container.add(layer);
    this.scrapContainer = layer;
    this._renderBulkScrap();
  }

  _closeBulkScrap() {
    this.scrapContainer?.destroy();
    this.scrapContainer = null;
  }

  _scrapFilter() {
    return { maxQuality: ForgePanel.BULK_QUALITY_STEPS[this._scrapQ], maxTier: this._scrapTier };
  }

  _renderBulkScrap() {
    const layer = this.scrapContainer;
    if (!layer) return;
    layer.removeAll(true);
    const cx = GAME_WIDTH / 2, cy = GAME_HEIGHT / 2;
    const maxTier = this.forge.save.inventory.reduce((m, it) => Math.max(m, it.tier || 1), 1);
    if (this._scrapTier > maxTier) this._scrapTier = maxTier;

    layer.add(this.scene.add.rectangle(cx, cy, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.6).setInteractive());
    const PW = 460, PH = 270;
    layer.add(this.scene.add.rectangle(cx, cy, PW, PH, 0x101828).setStrokeStyle(2, 0xaa6655));
    layer.add(this.scene.add.text(cx, cy - PH / 2 + 26, '♻️ 一键分解低阶装备', {
      fontSize: '17px', fill: '#ffcc88', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));

    const preview = this.forge.previewScrapBulk(this._scrapFilter());

    // 行 1：品质上限（循环）
    const mkCycle = (y, label, value, colors, onClick) => {
      layer.add(this.scene.add.text(cx - PW / 2 + 24, y, label, {
        fontSize: '12px', fill: '#99aabb', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      const bx = cx + PW / 2 - 120, bw = 144;
      const r = this.scene.add.rectangle(bx, y, bw, 28, colors.bg).setInteractive({ useHandCursor: true });
      r.setStrokeStyle(1, colors.border, 0.9);
      layer.add(r);
      layer.add(this.scene.add.text(bx, y, value, {
        fontSize: '12px', fill: colors.text, fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      r.on('pointerdown', onClick);
    };
    const qStep = ForgePanel.BULK_QUALITY_STEPS[this._scrapQ];
    const qColors = RARITY_COLORS[qStep] || RARITY_COLORS.white;
    const qLabel = qStep === 'white' ? '⬜ 白' : qStep === 'green' ? '⬜白 + 🟩绿' : '⬜白 + 🟩绿 + 🟦蓝';
    mkCycle(cy - PH / 2 + 70, '品质上限', qLabel, { bg: 0x1e2a3c, border: qColors.border, text: qColors.color }, () => {
      this._scrapQ = (this._scrapQ + 1) % ForgePanel.BULK_QUALITY_STEPS.length;
      this._renderBulkScrap();
    });
    // 行 2：品阶上限（循环 1..maxTier）
    mkCycle(cy - PH / 2 + 108, '品阶上限', `≤ ${this._scrapTier} 阶`, { bg: 0x1e2a3c, border: 0x66aaff, text: '#99ccff' }, () => {
      this._scrapTier = this._scrapTier >= maxTier ? 1 : this._scrapTier + 1;
      this._renderBulkScrap();
    });

    // 行 3：预览
    const previewText = preview.count > 0
      ? `将分解 ${preview.count} 件 → +${preview.gold} 💰  +${preview.stones} ⚒️`
      : '当前筛选没有可分解的装备（穿戴中 / 词条锁定 / 高于上限的自动排除）';
    layer.add(this.scene.add.text(cx, cy - PH / 2 + 150, previewText, {
      fontSize: '12.5px', fill: preview.count > 0 ? '#ffdd88' : '#888899', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    layer.add(this.scene.add.text(cx, cy - PH / 2 + 172, '穿戴中与词条锁定的装备永远不会被分解', {
      fontSize: '10px', fill: '#667788', fontFamily: 'Arial',
    }).setOrigin(0.5));

    // 按钮
    const mkBtn = (x, label, w, bg, enabled, onClick) => {
      const r = this.scene.add.rectangle(x, cy + PH / 2 - 44, w, 36, enabled ? bg : 0x333340).setInteractive({ useHandCursor: enabled });
      r.setStrokeStyle(1, enabled ? 0xffffff : 0x555560, 0.5);
      layer.add(r);
      layer.add(this.scene.add.text(x, cy + PH / 2 - 44, label, {
        fontSize: '13px', fill: enabled ? '#ffffff' : '#777788', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      if (enabled) r.on('pointerdown', onClick);
    };
    mkBtn(cx - 90, '✓ 确认分解', 150, 0x884433, preview.count > 0, () => this._confirmBulkScrap());
    mkBtn(cx + 90, '取消', 150, 0x2a4a6a, true, () => this._closeBulkScrap());
  }

  _confirmBulkScrap() {
    const r = this.forge.scrapBulk(this._scrapFilter());
    if (r.count === 0) { this._closeBulkScrap(); this._toast('没有可分解的装备', '#ffaa66'); return; }
    // 与单件分解同一入账约定：引擎只动库存，金币/锻造石由调用方入账
    // 锻造石入账到 equipment 子档（this.forge.save）——资源栏/洗练/升品读写处；顶层 this.save.forgeStones 是历史双写的孤儿字段
    this.save.gold = (this.save.gold || 0) + r.gold;
    this.forge.save.forgeStones = (this.forge.save.forgeStones || 0) + r.stones;
    this.selectedUid = null;
    this.onPersist?.();
    this._closeBulkScrap();
    this.refresh();
    fx.flash(this.scene, 180, 255, 160, 80);
    this._toast(`♻️ 分解 ${r.count} 件 · +${r.gold}💰 +${r.stones}⚒️`, '#ffcc88');
  }

  destroy() {
    this.scrapContainer = null; // 随 container 一起销毁，只需断引用
    if (this.container) { this.container.destroy(); this.container = null; }
  }
}
