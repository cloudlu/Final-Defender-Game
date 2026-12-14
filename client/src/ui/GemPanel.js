import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { GemSystem } from '../engine/GemSystem.js';
import { SLOT_NAMES } from '../engine/EquipmentForgeSystem.js';

/**
 * GemPanel: 独立宝石面板（v9.40，主菜单 💎宝石 一次点击直达）。
 *
 * 背景：v8.4 把 GemPanel 合并进 ForgePanel（对齐原版"角色→装备→宝石栏"），
 * 但结果是 3 层入口：主菜单 → 装备·宝石 → 6 部位卡 → 部位弹窗 → 才看到宝石孔。
 * v9.32/33 只解决了"109 颗 27 页翻页"（按词条聚合），没解决"点击次数太多"。
 * 原版的宝石也是角色面板里的同级 tab，不是三级嵌套——所以拆回独立面板：
 *   - 顶部：6 部位 × 2 孔总览（一屏看全 12 孔），点格选中部位
 *   - 中部：选中部位的孔位详情 + 拆下 / 洗练（v9.40 原版：仅红/至尊可洗，重掷词条类型）
 *   - 下部：按词条聚合的背包列表（v9.33 逻辑迁移）+ [镶嵌|合成] 标签
 * 装备弹窗保留"💎 宝石面板 ▸"跳转（关闭装备面板 → 打开本面板）。
 */
// 部位名从 EquipmentForgeSystem.SLOT_NAMES 取（v9.53g 唯一定义）
const SLOT_ORDER = ['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'];
const GEM_Q = ['白', '绿', '蓝', '紫', '黄', '红', '至尊'];
const GEM_QC = ['#aaaaaa', '#66cc66', '#4488ff', '#aa44ff', '#ffdd44', '#ff4444', '#ff44dd'];
/** 可洗练的最低品质：引用引擎单一数据源（红=5）。原版：只洗红/至尊 */
const REROLL_MIN_QUALITY = GemSystem.REROLL_MIN_QUALITY;

export class GemPanel {
  /** 洗练一次消耗锻造石（红/至尊）；VIP 折扣由 vipSystem.rerollDiscount 提供（无则原价） */
  static REROLL_STONES = 20;

  constructor(scene, gemSystem, globalSave, { onClose, onPersist, forgeSystem = null, vipSystem = null, initialSlot = 'weapon', initialTab = 'list' } = {}) {
    this.scene = scene;
    this.gems = gemSystem;
    this.save = globalSave;
    this.forge = forgeSystem;     // 洗练扣锻造石（forge.save.forgeStones）
    this.vip = vipSystem;
    this.onClose = onClose;
    this.onPersist = onPersist;
    this.activeSlot = initialSlot;
    this.slotIdx = 0;                 // 当前选中孔（0/1）
    this.tab = initialTab === 'combine' ? 'combine' : 'list'; // list | combine
    this.filterMode = 'all';          // all | owned | none
    this.expandedAffix = null;
    this.page = 1;
    this.comboPage = 1;
    this.build();
  }

  get _rerollCost() {
    const disc = this.vip?.rerollDiscount ?? 1;
    return Math.max(1, Math.round(GemPanel.REROLL_STONES * disc));
  }

  get _stones() { return this.forge?.save?.forgeStones || 0; }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2;
    this.container = this.scene.add.container(0, 0).setDepth(700);
    this.bg = this.scene.add.rectangle(cx, height / 2, width, height, 0x000000, 0.92).setInteractive();
    this.container.add(this.bg);
    this.bg.on('pointerdown', () => { this.destroy(); this.onClose?.(); });

    this.body = this.scene.add.container(0, 0);
    this.container.add(this.body);
    this.refresh();
  }

  refresh() {
    this.body.removeAll(true);
    const S = this.scene.add, W = GAME_WIDTH, cx = W / 2;
    const g = this.gems;

    // ===== 标题 + 资源 + 关闭 =====
    this.body.add(S.text(cx, 30, '💎 宝石', { fontSize: '22px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
    this.body.add(S.text(cx, 58, `💎 背包 ${Object.keys(g.save.collection).length}  ⚔ 宝石战力 ${g.getTotalGemPower()}${g.getTotalGemSurvival() > 0 ? `  🛡 生存 ${g.getTotalGemSurvival()}` : ''}  ⚒️ ${this._stones}`, {
      fontSize: '11px', fill: '#aabbcc', fontFamily: 'Arial',
    }).setOrigin(0.5));
    const close = S.text(W - 24, 30, '✕ 关闭', { fontSize: '12px', fill: '#88aacc', fontFamily: 'Arial', fontStyle: 'bold' })
      .setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
    close.on('pointerdown', () => { this.destroy(); this.onClose?.(); });
    this.body.add(close);

    // ===== 6 部位 × 2 孔总览（2 行 × 3 列，每格 160×64）=====
    // 网格：3 列 × 160 + 2 × 10 = 500；起点 cx-250。行 1 y=92，行 2 y=164
    const gx0 = cx - 250, gy0 = 92, gw = 160, gh = 64, gap = 10;
    SLOT_ORDER.forEach((slot, i) => {
      const col = i % 3, row = Math.floor(i / 3);
      const x = gx0 + col * (gw + gap) + gw / 2, y = gy0 + row * (gh + gap) + gh / 2;
      const sel = slot === this.activeSlot;
      const gg = S.graphics();
      gg.fillStyle(sel ? 0x1e2f4a : 0x121a26, 0.98); gg.fillRoundedRect(x - gw / 2, y - gh / 2, gw, gh, 8);
      gg.lineStyle(sel ? 2 : 1, sel ? 0xffdd66 : 0x334455, 1); gg.strokeRoundedRect(x - gw / 2, y - gh / 2, gw, gh, 8);
      this.body.add(gg);
      const zone = S.rectangle(x, y, gw, gh, 0xffffff, 0).setInteractive({ useHandCursor: true });
      this.body.add(zone);
      this.body.add(S.text(x - gw / 2 + 10, y - gh / 2 + 13, SLOT_NAMES[slot], {
        fontSize: '11px', fill: sel ? '#ffdd66' : '#8899bb', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      const arr = g.save.sockets[slot] || [null, null];
      arr.forEach((uid, k) => {
        const gem = uid ? g.save.collection[uid] : null;
        const hy = y - 6 + k * 20;
        const isSelHole = sel && k === this.slotIdx;
        if (isSelHole) {
          const hz = S.rectangle(x - gw / 2 + 76, hy, 150, 18, 0xffdd66, 0.12);
          this.body.add(hz);
        }
        const tag = `孔${k + 1}`;
        this.body.add(S.text(x - gw / 2 + 10, hy, tag, { fontSize: '9px', fill: isSelHole ? '#ffdd66' : '#556677', fontFamily: 'Arial' }).setOrigin(0, 0.5));
        if (gem) {
          const affix = g.getAffix(gem.affixId);
          const v = g.gemValue(gem);
          this.body.add(S.text(x - gw / 2 + 40, hy, `【${GEM_Q[gem.quality]}】${(affix?.name || '').slice(0, 5)} +${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}`, {
            fontSize: '9.5px', fill: GEM_QC[gem.quality] || '#fff', fontFamily: 'Arial', fontStyle: 'bold',
          }).setOrigin(0, 0.5));
        } else {
          this.body.add(S.text(x - gw / 2 + 40, hy, '空', { fontSize: '9.5px', fill: '#334455', fontFamily: 'Arial' }).setOrigin(0, 0.5));
        }
      });
      zone.on('pointerdown', () => { this.activeSlot = slot; this.expandedAffix = null; this.page = 1; this.refresh(); });
    });

    // ===== 选中部位：孔位详情 + 操作 =====
    const slot = this.activeSlot;
    const arr = g.save.sockets[slot] || [null, null];
    const selIdx = Math.min(this.slotIdx, 1);
    this.slotIdx = selIdx;
    const currentGem = arr[selIdx] ? g.save.collection[arr[selIdx]] : null;
    const curScore = currentGem ? g.gemScore(currentGem) : 0;
    const dy = gy0 + 2 * (gh + gap) + 14; // 详情标题 y
    this.body.add(S.text(cx - 250, dy, `💎 ${SLOT_NAMES[slot]} · 选中孔 ${selIdx + 1}`, {
      fontSize: '14px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    // 孔位两框（点选孔）
    [0, 1].forEach((k) => {
      const hx = cx - 190 + k * 140, hy = dy + 36;
      const gem = arr[k] ? g.save.collection[arr[k]] : null;
      const isSel = k === selIdx;
      const box = S.rectangle(hx, hy, 124, 56, isSel ? 0x1e2f4a : 0x121a26).setStrokeStyle(isSel ? 2 : 1, isSel ? 0xffdd66 : 0x334455).setInteractive({ useHandCursor: true });
      this.body.add(box);
      if (gem) {
        const affix = g.getAffix(gem.affixId);
        const v = g.gemValue(gem);
        const surv = g.gemSurvival(gem);
        this.body.add(S.text(hx, hy - 10, `孔${k + 1} 【${GEM_Q[gem.quality]}】${(affix?.name || '').slice(0, 6)}`, {
          fontSize: '10px', fill: GEM_QC[gem.quality] || '#fff', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        this.body.add(S.text(hx, hy + 10, `+${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}  ⚔${g.gemPower(gem)}${surv ? ` 🛡${surv}` : ''}`, {
          fontSize: '9.5px', fill: '#aabbcc', fontFamily: 'Arial',
        }).setOrigin(0.5));
      } else {
        this.body.add(S.text(hx, hy - 4, `孔${k + 1} ＋ 空孔`, { fontSize: '11px', fill: '#445566', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
        this.body.add(S.text(hx, hy + 12, '点下方宝石镶入', { fontSize: '9px', fill: '#334455', fontFamily: 'Arial' }).setOrigin(0.5));
      }
      box.on('pointerdown', () => { this.slotIdx = k; this.page = 1; this.refresh(); });
    });
    // 操作：拆下 / 洗练（仅红/至尊，原版）
    const opX = cx + 60, opY = dy + 22;
    if (currentGem) {
      const ub = S.rectangle(opX, opY, 76, 24, 0x6a3344).setInteractive({ useHandCursor: true }).setStrokeStyle(1, 0xff6688, 0.8);
      this.body.add(ub);
      this.body.add(S.text(opX, opY, '🔓 拆下', { fontSize: '11px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      ub.on('pointerdown', () => {
        const affix = g.getAffix(currentGem.affixId);
        g.unequip(slot, selIdx);
        this.onPersist?.();
        this._toast(`🔓 已拆下【${GEM_Q[currentGem.quality]}】${affix?.name || ''}，回背包`, '#88ddff');
        this.refresh();
      });
      // 洗练：仅红(5)/至尊(6)
      const canRerollQ = currentGem.quality >= REROLL_MIN_QUALITY;
      const cost = this._rerollCost, stones = this._stones;
      const canPay = stones >= cost;
      const rb = S.rectangle(opX, opY + 30, 150, 24, canRerollQ && canPay ? 0x2a7a4a : 0x2a2f3a).setInteractive({ useHandCursor: canRerollQ && canPay });
      this.body.add(rb);
      this.body.add(S.text(opX - 0, opY + 30, canRerollQ ? `🎲 洗练词条 ${cost}⚒️` : '🎲 洗练（仅红/至尊）', {
        fontSize: '10px', fill: canRerollQ ? (canPay ? '#fff' : '#886') : '#556', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      rb.on('pointerdown', () => this._doReroll(currentGem, slot, selIdx));
    }

    // ===== [镶嵌 | 合成] 标签 =====
    const tabY = dy + 86;
    const bag = this._bag();
    const combos = g.getCombos();
    const mkTab = (x, label, active, onClick) => {
      const t = S.text(x, tabY, label, { fontSize: '12px', fill: active ? '#ffdd66' : '#667788', fontFamily: 'Arial', fontStyle: 'bold' })
        .setOrigin(0.5).setInteractive({ useHandCursor: true });
      if (active) { const ug = S.graphics(); ug.lineStyle(2, 0xffcc44, 1); ug.lineBetween(x - 40, tabY + 10, x + 40, tabY + 10); this.body.add(ug); }
      t.on('pointerdown', onClick);
      this.body.add(t);
    };
    mkTab(cx - 60, `💎 镶嵌 (${bag.length})`, this.tab !== 'combine', () => { this.tab = 'list'; this.refresh(); });
    mkTab(cx + 60, `⚗️ 合成 (${combos.length})`, this.tab === 'combine', () => { this.tab = 'combine'; this.refresh(); });
    // v9.41 一键合成全部：常驻按钮（两个 tab 都可见）。此前藏在合成 tab 内部，
    // 而装备面板有自己的常驻"一键合成装备"——宝石侧不对称，要点两次才能批量合成。
    // 按钮 124×24（右上角），无组合时灰显可点（点击 toast 说明）
    const allBtn = S.rectangle(cx + 186, tabY, 124, 24, combos.length > 0 ? 0x7755aa : 0x2a2f3a)
      .setStrokeStyle(1, combos.length > 0 ? 0xaa88ff : 0x334455, 0.8)
      .setInteractive({ useHandCursor: true });
    this.body.add(allBtn);
    this.body.add(S.text(cx + 186, tabY, `⚗️ 一键合成${combos.length > 0 ? ` (${combos.length})` : ''}`, {
      fontSize: '11px', fill: combos.length > 0 ? '#fff' : '#667', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    allBtn.on('pointerdown', () => this._combineAll());

    const listTop = tabY + 24;
    const bottomLimit = GAME_HEIGHT - 30;
    if (this.tab === 'combine') { this._buildCombine(cx, listTop, combos, bottomLimit); return; }
    this._buildList(cx, listTop, bottomLimit, { slot, selIdx, currentGem, curScore, bag, socketedSet: new Set(g.getSocketed().map(x => x.uid)) });
  }

  _bag() {
    const socketed = new Set(this.gems.getSocketed().map(g => g.uid));
    return Object.keys(this.gems.save.collection).filter(u => !socketed.has(u));
  }

  /** 洗练（原版：只洗红/至尊）：重掷词条类型（同部位可用池内随机，排除当前词条），品质不变，消耗锻造石 */
  _doReroll(gem, slot, socketIdx) {
    if (gem.quality < REROLL_MIN_QUALITY) { this._toast('⚠ 仅红/至尊品质宝石可洗练（原版规则）', '#ffaa66'); return; }
    const cost = this._rerollCost;
    if (this._stones < cost) { this._toast(`⚠ 锻造石不足（需 ${cost}，持有 ${this._stones}）`, '#ffaa66'); return; }
    const r = this.gems.rerollAffix(slot, gem);
    if (!r.success) { this._toast(`⚠ ${r.reason === 'no_alt' ? '该部位只有一个可用词条' : '洗练失败'}`, '#ffaa66'); return; }
    if (this.forge) this.forge.save.forgeStones = this._stones - cost;
    this.onPersist?.();
    this._toast(`🎲 【${GEM_Q[gem.quality]}】${r.from} → ${r.to}`, '#ffdd44');
    this.refresh();
  }

  _buildList(cx, top, bottomLimit, ctx) {
    const S = this.scene.add, g = this.gems;
    const { slot, selIdx, currentGem, curScore, bag } = ctx;
    if (bag.length === 0) {
      this.body.add(S.text(cx, top + 40, '背包暂无宝石——去 🎰 抽卡获取，或切到 ⚗️ 合成', { fontSize: '12px', fill: '#667788', fontFamily: 'Arial' }).setOrigin(0.5));
      const cb = S.rectangle(cx, top + 76, 140, 28, 0x7755aa).setInteractive({ useHandCursor: true });
      this.body.add(cb);
      this.body.add(S.text(cx, top + 76, '⚗️ 去合成', { fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      cb.on('pointerdown', () => { this.tab = 'combine'; this.refresh(); });
      return;
    }
    // 按词条聚合
    const groups = new Map();
    for (const uid of bag) {
      const gem = g.save.collection[uid];
      if (!groups.has(gem.affixId)) groups.set(gem.affixId, []);
      groups.get(gem.affixId).push(uid);
    }
    for (const list of groups.values()) list.sort((a, b) => g.gemScore(g.save.collection[b]) - g.gemScore(g.save.collection[a]));
    const gemCfg = g.config || {};
    const allIds = [...(gemCfg.generalAffixes || []).map(a => a.id), ...((gemCfg.slotAffixes || {})[slot] || []).map(a => a.id)];
    const socketedAffix = new Set([...g.getSocketed()].map(x => x.uid).map(u => g.save.collection[u]?.affixId).filter(Boolean));
    const rows = allIds.map(id => {
      const affix = g.getAffix(id);
      const uids = groups.get(id) || [];
      const best = uids[0] ? g.save.collection[uids[0]] : null;
      return { id, affix, uids, best, count: uids.length, socketed: socketedAffix.has(id), bestPow: best ? g.gemScore(best) : -1 };
    }).sort((a, b) => (Number(b.socketed) - Number(a.socketed)) || (b.bestPow - a.bestPow));

    // 筛选 chips
    const filterY = top + 4;
    const mkFC = (x, w, label, mode) => {
      const active = this.filterMode === mode;
      const c = S.rectangle(x, filterY, w, 20, active ? 0x4466aa : 0x1c2836).setStrokeStyle(1, active ? 0x88bbff : 0x334455).setInteractive({ useHandCursor: true });
      this.body.add(c);
      this.body.add(S.text(x, filterY, label, { fontSize: '9.5px', fill: active ? '#fff' : '#778899', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      c.on('pointerdown', () => { this.filterMode = mode; this.page = 1; this.refresh(); });
    };
    const shown = this.filterMode === 'all' ? rows : this.filterMode === 'owned' ? rows.filter(r => r.count > 0) : rows.filter(r => r.count === 0);
    mkFC(cx - 170, 100, `全部 (${rows.length})`, 'all');
    mkFC(cx - 60, 110, `持有 (${rows.filter(r => r.count > 0).length})`, 'owned');
    mkFC(cx + 60, 110, `未持有 (${rows.filter(r => r.count === 0).length})`, 'none');
    let cursorY = filterY + 10 + 6;

    // 列表（展开时动态减行，同 v9.33 算法）
    const ROW_H = 26, CARD_H = 48;
    const expandedId = this.expandedAffix;
    const expandedRow = expandedId ? shown.find(r => r.id === expandedId) : null;
    const availH = bottomLimit - cursorY - 8;
    let maxCards = Infinity, PER = 14;
    if (expandedRow) {
      maxCards = Math.max(1, Math.floor((availH - 2 * ROW_H - 18) / CARD_H));
      const cardsShown = Math.min(expandedRow.count, maxCards);
      const noteH = expandedRow.count > maxCards ? 18 : 0;
      PER = Math.max(1, Math.floor((availH - cardsShown * CARD_H - noteH) / ROW_H));
      PER = Math.min(PER, 14);
    }
    const totalPages = Math.max(1, Math.ceil(shown.length / PER));
    this.page = Math.max(1, Math.min(this.page || 1, totalPages));
    if (expandedRow) { const idx = shown.findIndex(r => r.id === expandedId); if (idx >= 0) this.page = Math.floor(idx / PER) + 1; }
    const pageRows = shown.slice((this.page - 1) * PER, this.page * PER);
    let y = cursorY + 2;
    for (const row of pageRows) {
      const has = row.count > 0, isExp = expandedId === row.id, affix = row.affix;
      const rg = S.graphics();
      rg.fillStyle(isExp ? 0x1e2f4a : has ? 0x16202e : 0x0e1319, 0.98); rg.fillRoundedRect(cx - 250, y, 500, ROW_H - 4, 6);
      rg.lineStyle(1, isExp ? 0xffdd66 : row.socketed ? 0x66aaff : 0x22303c, 1); rg.strokeRoundedRect(cx - 250, y, 500, ROW_H - 4, 6);
      this.body.add(rg);
      const zone = S.rectangle(cx, y + (ROW_H - 4) / 2, 500, ROW_H - 4, 0xffffff, 0).setInteractive({ useHandCursor: has });
      this.body.add(zone);
      this.body.add(S.text(cx - 240, y + (ROW_H - 4) / 2, `${row.socketed ? '◀ ' : ''}${affix?.name || row.id}`, {
        fontSize: '11px', fill: !has ? '#3a4454' : row.socketed ? '#88c8ff' : '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      let desc = affix?.desc || '';
      if (has && row.best) desc = desc.replace('{v}', `${Math.round(g.gemValue(row.best) * 100) / 100}`);
      else if (affix) desc = desc.replace('{v}', `${affix.values?.[0] ?? 0}`).replace('（蓝色起步）', '').replace('（红起步）', '').replace('（至尊专属）', '').replace('（至尊）', '');
      this.body.add(S.text(cx - 128, y + (ROW_H - 4) / 2, desc, { fontSize: '9.5px', fill: !has ? '#2a3340' : '#99aabb', fontFamily: 'Arial' }).setOrigin(0, 0.5));
      if (has) {
        this.body.add(S.text(cx + 240, y + (ROW_H - 4) / 2, `【${GEM_Q[row.best.quality]}】×${row.count} ${isExp ? '▲' : '▼'}`, {
          fontSize: '10px', fill: GEM_QC[row.best.quality] || '#fff', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(1, 0.5));
      } else {
        this.body.add(S.text(cx + 240, y + (ROW_H - 4) / 2, '未持有', { fontSize: '9.5px', fill: '#2a3340', fontFamily: 'Arial' }).setOrigin(1, 0.5));
      }
      y += ROW_H;
      zone.on('pointerdown', () => { if (!has) return; this.expandedAffix = isExp ? null : row.id; this.refresh(); });
      if (isExp && has) {
        for (const uid of row.uids.slice(0, maxCards)) {
          const gem = g.save.collection[uid];
          const v = g.gemValue(gem);
          const power = g.gemPower(gem), surv = g.gemSurvival(gem), score = power + surv;
          const dead = v <= 0;
          const cy = y + 22;
          const cg = S.graphics();
          cg.fillStyle(dead ? 0x1a1518 : 0x14202c, 0.98); cg.fillRoundedRect(cx - 226, y + 2, 452, 44, 6);
          cg.lineStyle(1, dead ? 0x553333 : 0x446688, 1); cg.strokeRoundedRect(cx - 226, y + 2, 452, 44, 6);
          this.body.add(cg);
          this.body.add(S.text(cx - 212, cy, `【${GEM_Q[gem.quality]}】+${affix?.pct ? Math.round(v * 100) / 100 + '%' : v}`, {
            fontSize: '12px', fill: GEM_QC[gem.quality] || '#fff', fontFamily: 'Arial', fontStyle: 'bold',
          }).setOrigin(0, 0.5));
          this.body.add(S.text(cx - 100, cy, `⚔${power}${surv ? ` 🛡${surv}` : ''}${dead ? '（品质不足无效果）' : ''}`, {
            fontSize: '10px', fill: dead ? '#664444' : '#99aabb', fontFamily: 'Arial',
          }).setOrigin(0, 0.5));
          if (!dead) {
            const diff = score - curScore;
            const eb = S.rectangle(cx + 190, cy, 84, 28, diff >= 0 ? 0x2266aa : 0x6a5522).setStrokeStyle(1, 0x66aaff, 0.7).setInteractive({ useHandCursor: true });
            this.body.add(eb);
            this.body.add(S.text(cx + 190, cy - 5, `💎 镶入孔${selIdx + 1}`, { fontSize: '10.5px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
            if (currentGem) this.body.add(S.text(cx + 190, cy + 9, `${diff >= 0 ? '+' : ''}${diff}`, { fontSize: '9px', fill: diff >= 0 ? '#88ff88' : '#ffcc66', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
            eb.on('pointerdown', () => {
              const replaced = g.save.sockets[slot]?.[selIdx] ?? null;
              g.equip(slot, selIdx, uid);
              this.onPersist?.();
              const oldName = replaced ? g.getAffix(g.save.collection[replaced]?.affixId)?.name || '' : '';
              const net = score - curScore;
              this._toast(`💎 已镶入${SLOT_NAMES[slot]}孔${selIdx + 1}${replaced ? `（替换${oldName}）` : ''} · 净增 ${net >= 0 ? '+' : ''}${net}`, '#88ff88');
              this.refresh();
            });
          }
          y += CARD_H;
        }
        const hidden = row.count - Math.min(row.count, maxCards);
        if (hidden > 0) {
          this.body.add(S.text(cx, y + 8, `… 还有 ${hidden} 颗同词条低品质宝石未展示`, { fontSize: '9.5px', fill: '#667788', fontFamily: 'Arial' }).setOrigin(0.5));
          y += 18;
        }
      }
    }
    if (totalPages > 1) {
      const pyp = bottomLimit + 6;
      const mkP = (x, label, dir, enabled) => {
        const a = S.text(x, pyp, label, { fontSize: '18px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
        if (enabled) a.on('pointerdown', () => { this.page += dir; this.expandedAffix = null; this.refresh(); });
        this.body.add(a);
      };
      mkP(cx - 140, '◀', -1, this.page > 1);
      this.body.add(S.text(cx, pyp, `${this.page} / ${totalPages}`, { fontSize: '12px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      mkP(cx + 140, '▶', 1, this.page < totalPages);
    }
  }

  /** 一键合成全部（v9.41 抽成共享方法：常驻按钮 + 合成页内按钮共用） */
  _combineAll() {
    const g = this.gems;
    let done = 0, gained = 0, guard = 0;
    while (guard++ < 100) {
      const ready = g.getCombos()[0];
      if (!ready) break;
      const beforePow = ready.pick.reduce((s, u) => s + g.gemScore(g.save.collection[u]), 0);
      const r = g.combine(ready.pick);
      if (r.success) { done++; gained += g.gemScore(g.save.collection[r.gem.uid]) - beforePow; } else break;
    }
    this.onPersist?.();
    this.refresh();
    if (done === 0) { this._toast('⚠ 没有可合成的宝石组（需 3 颗同词条同品质，穿戴件除外）', '#ffaa66'); return; }
    this._toast(`⚗️ 合成 ${done} 组，宝石战力 ${gained > 0 ? '+' : ''}${Math.round(gained)}（未镶嵌，镶上后生效）`, '#ffdd44');
  }

  _buildCombine(cx, top, combos, bottomLimit) {
    const S = this.scene.add, g = this.gems;
    if (combos.length === 0) {
      this.body.add(S.text(cx, top + 60, ['暂无可合成组', '', '规则（原版）：3 颗同词条同品质 → 1 颗高一档品质', '宝石来源：BOSS 击杀必掉 · 波次通关概率掉 · 抽卡'].join('\n'), {
        fontSize: '11.5px', fill: '#667788', fontFamily: 'Arial', align: 'center', lineSpacing: 4,
      }).setOrigin(0.5));
      return;
    }
    // 合成页内的"一键合成全部"：常驻按钮已在标签行，这里保留一个同功能的宽按钮方便点
    const allBtn = S.rectangle(cx + 150, top + 4, 160, 26, 0x7755aa).setInteractive({ useHandCursor: true });
    this.body.add(allBtn);
    this.body.add(S.text(cx + 150, top + 4, '⚗️ 一键合成全部', { fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
    allBtn.on('pointerdown', () => this._combineAll());
    const PERC = 6;
    const cTotal = Math.max(1, Math.ceil(combos.length / PERC));
    this.comboPage = Math.max(1, Math.min(this.comboPage || 1, cTotal));
    combos.slice((this.comboPage - 1) * PERC, this.comboPage * PERC).forEach((cg, i) => {
      const affix = g.getAffix(cg.affixId);
      const qc = GEM_QC[cg.baseQ] || '#fff', nqc = GEM_QC[cg.baseQ + 1] || '?';
      const curPow = cg.pick.reduce((s, u) => s + g.gemScore(g.save.collection[u]), 0);
      const newPow = g.gemScore({ affixId: cg.affixId, quality: cg.baseQ + 1 });
      const y = top + 46 + i * 76;
      if (y > bottomLimit - 30) return;
      const gg = S.graphics();
      gg.fillStyle(0x000000, 0.3); gg.fillRoundedRect(cx - 246, y - 32 + 2, 492, 64, 10);
      gg.fillStyle(0x1a2230, 0.98); gg.fillRoundedRect(cx - 248, y - 32, 492, 64, 10);
      gg.lineStyle(2, 0x7755aa, 1); gg.strokeRoundedRect(cx - 248, y - 32, 492, 64, 10);
      this.body.add(gg);
      this.body.add(S.text(cx - 224, y - 12, `【${qc}】${affix?.name || cg.affixId} ×${cg.count}  →  【${nqc}】`, { fontSize: '13px', fill: qc, fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0, 0.5));
      this.body.add(S.text(cx - 224, y + 10, `宝石战力 ${curPow} → ${newPow}（${newPow >= curPow ? '+' : ''}${newPow - curPow}，未镶嵌）`, { fontSize: '10.5px', fill: newPow >= curPow ? '#88ff88' : '#ffcc66', fontFamily: 'Arial' }).setOrigin(0, 0.5));
      const cb = S.rectangle(cx + 204, y, 80, 32, 0x7755aa).setInteractive({ useHandCursor: true });
      this.body.add(cb);
      this.body.add(S.text(cx + 204, y, '⚗️ 合成', { fontSize: '12px', fill: '#fff', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      cb.on('pointerdown', () => {
        const r = g.combine(cg.pick);
        if (r.success) { this.onPersist?.(); this._toast(`💎 合成成功 → ${nqc}【${affix?.name}】`, '#ffdd44'); this.refresh(); }
        else this._toast(`⚠ 合成失败：${r.reason || '?'}`, '#ffaa66');
      });
    });
    if (cTotal > 1) {
      const pyp = bottomLimit + 6;
      const mkC = (x, label, dir, enabled) => {
        const a = S.text(x, pyp, label, { fontSize: '18px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
        if (enabled) a.on('pointerdown', () => { this.comboPage += dir; this.refresh(); });
        this.body.add(a);
      };
      mkC(cx - 140, '◀', -1, this.comboPage > 1);
      this.body.add(S.text(cx, pyp, `${this.comboPage} / ${cTotal}`, { fontSize: '12px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5));
      mkC(cx + 140, '▶', 1, this.comboPage < cTotal);
    }
  }

  _toast(msg, color = '#88ddff') {
    this._toastText?.destroy();
    this._toastText = this.scene.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 80, msg, {
      fontSize: '13px', fill: color, fontFamily: 'Arial', fontStyle: 'bold',
      backgroundColor: '#000000dd', padding: { x: 12, y: 6 },
    }).setOrigin(0.5).setDepth(770);
    this.scene.tweens.add({ targets: this._toastText, alpha: 0, delay: 1500, duration: 400, onComplete: () => this._toastText?.destroy() });
  }

  destroy() {
    this._toastText?.destroy();
    if (this.container) { this.container.destroy(); this.container = null; }
  }
}
