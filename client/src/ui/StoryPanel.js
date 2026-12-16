/**
 * StoryPanel: 主菜单「📖 剧情」回顾面板。列出全部剧情节点，已解锁可读、未解锁灰显（防剧透只显示关卡号）。
 * 点条目展开正文（原地展开，不嵌套弹层）。
 *
 * v9.59 可滚动（玩家："剧情按钮点击后没有办法滚动看到最底下"）：20 章 × 56px + 展开正文远超一屏，
 * 此前没有滚动，最后几章在画布外永远点不到。现在：
 * - 标题/统计固定在顶部，条目区裁剪到 [viewTop, viewBottom]，内容整体上下平移（geometry mask 裁掉溢出）
 * - 手指/鼠标拖动 + 滚轮，超出时右侧显示滚动条；点（未拖动）条目才展开，拖完松手不误触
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
    this._expandedIdx = null;
    this._expandedH = 0;
    this.scrollTop = 0;
    this._maxScroll = 0;
    this._drag = null;
    this._dragMoved = false;
    this.build();
  }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2;
    this.container = this.scene.add.container(0, 0).setDepth(810);
    // v9.59：depth 810 而非其他面板惯例的 700——主菜单战力条是 801/802（v9.42 刻意压在面板之上），
    // 剧情是全屏阅读层，战力条会压在"第 19 章"行上；这里让阅读层盖过它（账号面板 880 / 登录 900 仍在上面）
    const bg = this.scene.add.rectangle(cx, height / 2, width, height, 0x000000, 0.94).setInteractive();
    this.container.add(bg);

    const p = this.log.progress();
    this.container.add(this.scene.add.text(cx, 70, '📖 剧情回顾', {
      fontSize: '26px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    this.container.add(this.scene.add.text(cx, 104, `已解锁 ${p.unlocked} / ${p.total} · 通关带剧情的关卡即可点亮`, {
      fontSize: '12px', fill: '#8899aa', fontFamily: 'Arial',
    }).setOrigin(0.5));

    // 滚动视窗：标题下方 ~ 底部提示上方
    this.viewTop = 126;
    this.viewBottom = height - 44;
    this.viewH = this.viewBottom - this.viewTop;
    this.hintText = this.scene.add.text(cx, height - 22, '点击空白处关闭', {
      fontSize: '11px', fill: '#556', fontFamily: 'Arial',
    }).setOrigin(0.5);
    this.container.add(this.hintText);
    this.listLayer = this.scene.add.container(0, 0);
    this.container.add(this.listLayer);
    this._applyMask();
    this._renderList();
    // 点空白关闭：拖动过就不关（避免滚动松手误关）
    bg.on('pointerup', () => { if (this._dragMoved) return; this.close(); });
    this._bindScroll();
    this._setScroll(0);
  }

  /** 条目区裁剪（内容上滚时不画到标题上） */
  _applyMask() {
    const g = this.scene.make.graphics({ x: 0, y: 0, add: false });
    g.fillStyle(0xffffff, 1);
    g.fillRect(0, this.viewTop, this.scene.cameras.main.width, this.viewH);
    this._mask = g.createGeometryMask();
    this.listLayer.setMask(this._mask);
  }

  _bindScroll() {
    const input = this.scene.input;
    this._onDown = (pointer) => {
      if (!this._inView(pointer)) return;
      this._drag = { startY: pointer.y, startScroll: this.scrollTop };
      this._dragMoved = false;
    };
    this._onMove = (pointer) => {
      if (!this._drag) return;
      const dy = pointer.y - this._drag.startY;
      if (Math.abs(dy) > 6) this._dragMoved = true;
      if (this._dragMoved) this._setScroll(this._drag.startScroll - dy);
    };
    // 对象自己的 pointerup（行展开/背景关闭）先于场景事件触发，此处复位标记不影响它们
    this._onUp = () => { this._drag = null; this._dragMoved = false; };
    this._wheel = (pointer, over, dx, dy) => {
      if (pointer && typeof pointer.y === 'number' && !this._inView(pointer)) return;
      this._setScroll(this.scrollTop + dy * 0.5);
    };
    input.on('pointerdown', this._onDown);
    input.on('pointermove', this._onMove);
    input.on('pointerup', this._onUp);
    input.on('wheel', this._wheel);
  }

  _inView(pointer) {
    return pointer && pointer.y >= this.viewTop && pointer.y <= this.viewBottom;
  }

  _setScroll(v) {
    this.scrollTop = Math.max(0, Math.min(this._maxScroll, v));
    this.listLayer.setY(-this.scrollTop);
    this._syncThumb();
  }

  _renderList() {
    // 重排令牌：展开正文时先按估算高度排一版、再按真实高度重排一次。
    // 若本次重排又被重排（测试里 delayedCall 同步执行），内层已写出正确的滚动范围，
    // 外层必须让位——否则会拿旧的 contentBottom 覆盖（"展开后滚不到新正文"）。
    const token = (this._renderToken = (this._renderToken || 0) + 1);
    this.listLayer.removeAll(true);
    const { width } = this.scene.cameras.main;
    const cx = width / 2;
    const entries = this.log.entries();
    const rowH = 56;
    const startY = 150;
    let contentBottom = startY;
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
      contentBottom = y + rowH / 2;
      if (!e.unlocked) return;
      // 展开放在 pointerup + 拖动判定：滚动时松手不会误展开
      row.on('pointerup', () => { if (this._dragMoved) return; this._toggle(i); });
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
      contentBottom = Math.max(contentBottom, y + txt.height);
      const measured = txt.height + 16;
      if (measured !== this._expandedH) {
        this._expandedH = measured;
        this.scene.time.delayedCall(0, () => { if (this.container) this._renderList(); });
      }
    } else {
      this._expandedH = 0;
    }
    if (token !== this._renderToken) return; // 已被内层重排覆盖（同步 delayedCall）
    this._maxScroll = Math.max(0, contentBottom + 20 - this.viewBottom);
    this._renderScrollbar();
    if (this.hintText) this.hintText.setText(this._maxScroll > 0 ? '👆 上下拖动查看更多 · 点击空白处关闭' : '点击空白处关闭');
  }

  /** 滚动条（内容超出视窗时显示） */
  _renderScrollbar() {
    if (this.scrollTrack) { this.scrollTrack.destroy(); this.scrollTrack = null; }
    if (this.scrollThumb) { this.scrollThumb.destroy(); this.scrollThumb = null; }
    if (this._maxScroll <= 0) return;
    const trackH = this.viewH - 8;
    const thumbH = Math.max(30, trackH * this.viewH / (this.viewH + this._maxScroll));
    const x = this.scene.cameras.main.width / 2 + 258;
    this.scrollTrack = this.scene.add.rectangle(x, this.viewTop + 4, 4, trackH, 0x223044, 0.8).setDepth(701);
    this.scrollThumb = this.scene.add.rectangle(x, this.viewTop + 4, 4, thumbH, 0x66aaff, 0.8).setDepth(702);
    this.container.add(this.scrollTrack);
    this.container.add(this.scrollThumb);
    this._syncThumb();
  }

  _syncThumb() {
    if (!this.scrollThumb || this._maxScroll <= 0) return;
    const trackH = this.viewH - 8;
    const thumbH = this.scrollThumb.height;
    this.scrollThumb.setY(this.viewTop + 4 + (trackH - thumbH) * (this.scrollTop / this._maxScroll));
  }

  _toggle(i) {
    this._expanded = this._expanded === i ? null : i;
    this._expandedIdx = i;
    this._renderList();
    // 展开/收起会改变内容高度：把滚动位置重新钳制（否则收起后停在空白区）
    this._setScroll(this.scrollTop);
  }

  close() {
    const input = this.scene.input;
    if (this._onDown) input.off('pointerdown', this._onDown);
    if (this._onMove) input.off('pointermove', this._onMove);
    if (this._onUp) input.off('pointerup', this._onUp);
    if (this._wheel) input.off('wheel', this._wheel);
    if (this._mask) { this._mask.destroy(); this._mask = null; }
    if (this.container) { this.container.destroy(); this.container = null; }
    this.onClose?.();
  }
}
