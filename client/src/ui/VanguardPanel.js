import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';

/**
 * VanguardPanel: 先锋官面板（主菜单 📊 入口）——玩家语言的属性总览。
 * 顶部：战力大数字卡；中部：核心属性网格（伤害/攻速/暴击/收益，图标+中文+直观换算）；
 * 下部：加成来源中文摘要（"装备 伤害+25% 攻速-15%"式）；底部：穿戴一览。
 * 数据源 GameState.getBonusBreakdown()（结构化对象）。
 */
export class VanguardPanel {
  constructor(scene, breakdown, equippedList, { onClose }) {
    this.scene = scene;
    this.data = breakdown; // { power, stats: {...}, sources: [{source, text}] }
    this.equippedList = equippedList; // [{slot, empty, quality, qColor, tier, affixes[]}]
    this.onClose = onClose;
    this.build();
  }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2;
    this.container = this.scene.add.container(0, 0).setDepth(700);
    this.container.add(this.scene.add.rectangle(cx, height / 2, width, height, 0x000000, 0.94).setInteractive());

    this.container.add(this.scene.add.text(cx, 40, '📊 先锋官属性', {
      fontSize: '22px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));

    // ===== 战力大数字卡（v8.28 全页压缩 60px：用户报告穿戴一览 1/3 出屏）=====
    const pY = 90;
    const pg = this.scene.add.graphics();
    pg.fillStyle(0x1a2436, 0.95);
    pg.fillRoundedRect(cx - 240, pY - 28, 480, 56, 12);
    pg.lineStyle(2, 0xffcc44, 0.7);
    pg.strokeRoundedRect(cx - 240, pY - 28, 480, 56, 12);
    this.container.add(pg);
    this.container.add(this.scene.add.text(cx - 210, pY, '⚡ 战力', {
      fontSize: '15px', fill: '#8899bb', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    this.container.add(this.scene.add.text(cx + 210, pY, `${this.data.power}`, {
      fontSize: '30px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(1, 0.5));
    this.container.add(this.scene.add.text(cx, pY + 19, `装备 · 宝石 · 佣兵 · 强化的全部折算${this.data.stats.survivor > 0 ? `　🛡 生存 +${this.data.stats.survivor}` : ''}`, {
      fontSize: '9px', fill: '#667788', fontFamily: 'Arial',
    }).setOrigin(0.5));

    // ===== 核心属性 2×3 网格（图标+中文名+直观值 + 边际收益标签）=====
    const s = this.data.stats;
    const tags = s.tags || {};
    const cells = [
      { key: 'damage', icon: '⚔️', name: '伤害', value: `×${s.damageMult.toFixed(2)}`, sub: '基础 1.00' },
      { key: 'attackSpeed', icon: '🌀', name: '攻速', value: `${s.msPerShot}ms/发`, sub: `×${s.attackSpeed.toFixed(2)}` },
      { key: 'critRate', icon: '🎯', name: '暴击', value: `${Math.round(s.critRate * 100)}%`, sub: `暴伤 ×${s.critDamage.toFixed(2)}` },
      { key: null, icon: '🔫', name: '枪械', value: s.gunMult > 1.01 ? `×${s.gunMult.toFixed(2)}` : '—', sub: '研发+宝石' },
      { key: 'goldBonus', icon: '💰', name: '金币', value: `×${s.goldBonus.toFixed(2)}`, sub: '关卡收益' },
      { key: 'xpBonus', icon: '⭐', name: '经验', value: `×${s.xpBonus.toFixed(2)}`, sub: '升级速度' },
    ];
    const tagColor = (t) => (t === '已满' ? '#ff6666' : t.includes('刀刀烈火') ? '#ff9944' : '#ffcc44');
    const gridY = 168;
    const cellW = 150, cellH = 66;
    cells.forEach((c, i) => {
      const col = i % 3, row = Math.floor(i / 3);
      const x = cx - cellW * 1.5 - 12 + col * (cellW + 12) + cellW / 2;
      const y = gridY + row * (cellH + 10) + cellH / 2;
      const g = this.scene.add.graphics();
      g.fillStyle(0x161d2b, 0.95);
      g.fillRoundedRect(x - cellW / 2, y - cellH / 2, cellW, cellH, 10);
      g.lineStyle(1, 0x2a3a52, 1);
      g.strokeRoundedRect(x - cellW / 2, y - cellH / 2, cellW, cellH, 10);
      this.container.add(g);
      this.container.add(this.scene.add.text(x - cellW / 2 + 12, y - cellH / 2 + 16, `${c.icon} ${c.name}`, {
        fontSize: '12px', fill: '#8899bb', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      this.container.add(this.scene.add.text(x - cellW / 2 + 12, y + 2, c.value, {
        fontSize: '19px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      this.container.add(this.scene.add.text(x - cellW / 2 + 12, y + cellH / 2 - 13, c.sub, {
        fontSize: '9px', fill: '#667788', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));
      const tag = c.key ? tags[c.key] : '';
      if (tag) {
        this.container.add(this.scene.add.text(x + cellW / 2 - 8, y - cellH / 2 + 13, tag, {
          fontSize: '9px', fill: tagColor(tag), fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(1, 0.5));
      }
    });

    // ===== 可滚动区：加成来源 + 穿戴一览（v9.43）=====
    // 背景：面板固定高不可滚，此前靠截断硬塞——来源只显示前 6 类、每行硬截 44 字（亮亮"装备"行 78 字）、
    // 穿戴件只取 2 条词条（彩装 4 条）。用户反馈"装备显示不全，后面有…"。
    // 现在内容完整渲染进裁剪容器，手指/鼠标拖动滚动（Phaser draggable + drag），滚轮也支持。
    const srcY = gridY + 2 * (cellH + 10) + 22;
    const VIEW_TOP = srcY;                 // 裁剪窗顶
    const VIEW_BOTTOM = height - 44;       // 裁剪窗底（留底部提示）
    const VIEW_H = VIEW_BOTTOM - VIEW_TOP;
    this.scroll = this.scene.add.container(0, 0).setDepth(701);
    this.container.add(this.scroll);
    // 内容坐标用"文档坐标"（y 从 0 起），渲染时 scroll.y = VIEW_TOP - scrollTop
    let docY = 0;
    const T = (x, y, text, style, origin = [0, 0.5]) => { const t = this.scene.add.text(x, y, text, style).setOrigin(...origin); this.scroll.add(t); return t; };
    const G = () => { const g = this.scene.add.graphics(); this.scroll.add(g); return g; };

    // --- 加成来源（每类一行，词条全部显示，不截断）---
    T(cx - 240, docY, '加成来源', { fontSize: '13px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold' });
    T(cx + 240, docY, this.data.sources.length ? `${this.data.sources.length} 条` : '', { fontSize: '10px', fill: '#667788', fontFamily: 'Arial' }, [1, 0.5]);
    docY += 20;
    if (this.data.sources.length === 0) {
      T(cx, docY + 4, '暂无加成——穿戴装备/镶嵌宝石后这里会显示各来源贡献', { fontSize: '11px', fill: '#667788', fontFamily: 'Arial' }, [0.5, 0.5]);
      docY += 30;
    } else {
      const bySrc = {};
      for (const e of this.data.sources) (bySrc[e.source] = bySrc[e.source] || []).push(e.text);
      for (const [src, texts] of Object.entries(bySrc)) {
        // 词条自动换行（右栏宽 356px），行高按实际行数算——不再截断
        const body = this.scene.add.text(cx - 132, docY, texts.join(' · '), {
          fontSize: '10px', fill: '#88ff88', fontFamily: 'Arial', wordWrap: { width: 356, useAdvancedWrap: true },
        }).setOrigin(0, 0);
        const lines = Math.max(1, body.height / 13);
        const rowH = Math.max(28, 10 + body.height);
        const g = G();
        g.fillStyle(0x131a28, 0.9); g.fillRoundedRect(cx - 240, docY, 480, rowH, 6);
        g.lineStyle(1, 0x2a3444, 1); g.strokeRoundedRect(cx - 240, docY, 480, rowH, 6);
        this.scroll.add(body);
        body.setY(docY + rowH / 2 - body.height / 2);
        T(cx - 228, docY + rowH / 2, src, { fontSize: '11px', fill: '#88ddff', fontFamily: 'Arial', fontStyle: 'bold' });
        docY += rowH + 4;
      }
    }

    // --- 穿戴一览（全部词条，不 slice；每件卡高随词条数变化）---
    docY += 22;
    T(cx - 240, docY, '穿戴一览', { fontSize: '13px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold' });
    docY += 24;
    const list = Array.isArray(this.equippedList) ? this.equippedList : [];
    const ecW = 232, ecH = 50;
    const colCenter = (col) => cx - (ecW + 12) / 2 + col * (ecW + 12);
    // 两列布局：同一行两件卡取较高者作为行高
    for (let r = 0; r < Math.ceil(list.length / 2); r++) {
      const pair = [list[r * 2], list[r * 2 + 1]].filter(Boolean);
      const rowH = Math.max(...pair.map(eq => eq.empty ? ecH : 26 + (eq.affixes?.length || 0) * 14 + 10));
      pair.forEach((eq, k) => {
        const x = colCenter(k);
        const g = G();
        g.fillRoundedRect(x - ecW / 2, docY, ecW, rowH, 8);
        g.lineStyle(1, eq.empty ? 0x2a3444 : 0x3a5a7a, 1); g.strokeRoundedRect(x - ecW / 2, docY, ecW, rowH, 8);
        if (eq.empty) {
          T(x, docY + rowH / 2, `${eq.slot}：（空）`, { fontSize: '11px', fill: '#556677', fontFamily: 'Arial' }, [0.5, 0.5]);
        } else {
          T(x - ecW / 2 + 12, docY + 13, `${eq.slot}  ${eq.quality}${eq.tier}阶`, { fontSize: '11.5px', fill: eq.qColor, fontFamily: 'Arial', fontStyle: 'bold' });
          (eq.affixes || []).forEach((t, ai) => {
            T(x - ecW / 2 + 12, docY + 29 + ai * 14, t, { fontSize: '9.5px', fill: '#88ff88', fontFamily: 'Arial' });
          });
        }
      });
      docY += rowH + 6;
    }
    const DOC_H = docY + 8;
    const maxScroll = Math.max(0, DOC_H - VIEW_H);

    // 裁剪窗（透明可拖区，盖在内容上）
    const view = this.scene.add.rectangle(cx, VIEW_TOP + VIEW_H / 2, 500, VIEW_H, 0xffffff, 0.001)
      .setInteractive({ useHandCursor: true, draggable: true }).setDepth(705);
    this.container.add(view);
    this.scrollTop = 0;
    const apply = () => { this.scroll.setY(VIEW_TOP - this.scrollTop); };
    apply();
    // 内容本身不接收事件（让拖动落到 view 上）
    this.scroll.each(c => { if (c.input) c.disableInteractive(); });
    // 拖动：以 pointer 的 worldY 位移滚动
    let dragStartY = 0, dragStartScroll = 0, dragging = false;
    view.on('pointerdown', (p) => { dragging = true; dragStartY = p.y; dragStartScroll = this.scrollTop; });
    view.on('drag', (p) => {
      const dy = p.y - dragStartY;
      this.scrollTop = Math.max(0, Math.min(maxScroll, dragStartScroll - dy));
      apply();
    });
    view.on('pointerup', () => { dragging = false; });
    // 滚轮（桌面）
    this._wheel = (pointer, over, dx, dy, dz) => {
      if (!over.length) return;
      this.scrollTop = Math.max(0, Math.min(maxScroll, this.scrollTop + dy * 0.5));
      apply();
    };
    this.scene.input.on('wheel', this._wheel);
    this._isDragging = () => dragging;
    // 滚动条（内容超出时显示）
    if (maxScroll > 0) {
      const trackH = VIEW_H - 8;
      const thumbH = Math.max(30, trackH * VIEW_H / DOC_H);
      this.scrollTrack = this.scene.add.rectangle(cx + 258, VIEW_TOP + 4, 4, trackH, 0x223044, 0.8).setDepth(706);
      this.scrollThumb = this.scene.add.rectangle(cx + 258, VIEW_TOP + 4, 4, thumbH, 0x66aaff, 0.8).setDepth(707);
      this.container.add(this.scrollTrack); this.container.add(this.scrollThumb);
      this._syncThumb = () => {
        const ty = VIEW_TOP + 4 + (trackH - thumbH) * (this.scrollTop / maxScroll);
        this.scrollThumb.setY(ty);
      };
      this._syncThumb();
    }
    this._applyScroll = () => { apply(); this._syncThumb?.(); };

    this.container.add(this.scene.add.text(cx, height - 18, maxScroll > 0 ? '👆 上下拖动查看更多 · 点击空白处关闭' : '点击空白处关闭', {
      fontSize: '11px', fill: '#667', fontFamily: 'Arial',
    }).setOrigin(0.5));
    // 点背景关闭：拖动中不关（拖动起点在滚动区内）
    this.container.list[0].on('pointerdown', () => { if (this._isDragging()) return; this.destroy(); this.onClose?.(); });
  }

  destroy() {
    if (this._wheel) this.scene.input.off('wheel', this._wheel);
    if (this.container) { this.container.destroy(); this.container = null; }
  }
}
