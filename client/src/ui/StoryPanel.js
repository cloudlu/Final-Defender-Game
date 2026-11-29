/**
 * StoryPanel: 主菜单「📖 剧情」回顾面板。列出全部剧情节点，已解锁可读、未解锁灰显（防剧透只显示关卡号）。
 * 点条目展开正文（原地展开，不嵌套弹层）。
 */
export class StoryPanel {
  /**
   * @param {Phaser.Scene} scene
   * @param {import('../engine/StoryLog.js').StoryLog} storyLog
   * @param {{ onClose: () => void }} handlers
   */
  constructor(scene, storyLog, { onClose }) {
    this.scene = scene;
    this.log = storyLog;
    this.onClose = onClose;
    this._expanded = null;
    this.build();
  }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2;
    this.container = this.scene.add.container(0, 0).setDepth(700);
    const bg = this.scene.add.rectangle(cx, height / 2, width, height, 0x000000, 0.88).setInteractive();
    this.container.add(bg);

    const p = this.log.progress();
    this.container.add(this.scene.add.text(cx, 70, '📖 剧情回顾', {
      fontSize: '26px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    this.container.add(this.scene.add.text(cx, 104, `已解锁 ${p.unlocked} / ${p.total} · 通关带剧情的关卡即可点亮`, {
      fontSize: '12px', fill: '#8899aa', fontFamily: 'Arial',
    }).setOrigin(0.5));

    this.listLayer = this.scene.add.container(0, 0);
    this.container.add(this.listLayer);
    this._renderList();

    this.container.add(this.scene.add.text(cx, height - 24, '点击空白处关闭', {
      fontSize: '11px', fill: '#556', fontFamily: 'Arial',
    }).setOrigin(0.5));
    bg.on('pointerdown', () => this.close());
  }

  _renderList() {
    this.listLayer.removeAll(true);
    const { width } = this.scene.cameras.main;
    const cx = width / 2;
    const entries = this.log.entries();
    const rowH = 56;
    const startY = 150;
    entries.forEach((e, i) => {
      // 注意 _expanded 可能为 0（第一条）——不能用 `this._expanded &&` 判真，否则展开首条时下方行不后移，正文盖在下一行上
      const y = startY + i * rowH + (this._expanded !== null && i > this._expandedIdx ? this._expandedH : 0);
      const row = this.scene.add.rectangle(cx, y, width - 40, rowH - 8, e.unlocked ? 0x16243a : 0x101418)
        .setStrokeStyle(1, e.unlocked ? 0x3d6a9a : 0x222830);
      row.setInteractive({ useHandCursor: e.unlocked });
      this.listLayer.add(row);
      this.listLayer.add(this.scene.add.text(cx - (width - 40) / 2 + 14, y, `第${e.chapter ?? '?'}章`, {
        fontSize: '13px', fill: e.unlocked ? '#ffcc44' : '#444c58', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      this.listLayer.add(this.scene.add.text(cx - (width - 40) / 2 + 90, y, e.unlocked ? `${e.title}  ·  ${e.chapterName || ''}` : `🔒 ${e.chapterName || '未解锁'}`, {
        fontSize: '13px', fill: e.unlocked ? '#ffffff' : '#444c58', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      if (!e.unlocked) return;
      row.on('pointerdown', (ev) => { ev?.event?.stopPropagation?.(); this._toggle(i); });
    });
    // 展开正文（文本实际高度需布局后才知道：首次估算后下一帧按真实高度重排一次，仅一次）
    if (this._expanded !== null) {
      const e = entries[this._expanded];
      const y = startY + this._expanded * rowH + rowH / 2 + 6;
      const txt = this.scene.add.text(cx, y, this.log.constructor.stripTitle(e.text), {
        fontSize: '14px', fill: '#dddde6', fontFamily: 'Arial',
        wordWrap: { width: width - 80, align: 'left', useAdvancedWrap: true }, lineSpacing: 6,
      }).setOrigin(0.5, 0);
      this.listLayer.add(txt);
      const measured = txt.height + 16;
      if (measured !== this._expandedH) {
        this._expandedH = measured;
        this.scene.time.delayedCall(0, () => { if (this.container) this._renderList(); });
      }
    } else {
      this._expandedH = 0;
    }
  }

  _toggle(i) {
    this._expanded = this._expanded === i ? null : i;
    this._expandedIdx = i;
    this._renderList();
  }

  close() {
    this.container.destroy();
    this.container = null;
    this.onClose?.();
  }
}
