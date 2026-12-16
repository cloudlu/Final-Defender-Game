import { MathQuiz } from '../engine/MathQuiz.js';
import { FONT_ROUND } from './FontKit.js';
import { SKILL_RARITY_COLORS } from './SkillRarity.js';

/**
 * UpgradeOverlay: 升级三选一弹层（向僵尸开炮式）。
 * 展示 3 个升级选项（新技能解锁 / 属性强化），玩家选一项后继续战斗。
 *
 * v9.15 刷新：底部两个按钮——📝 做题刷新（每局 3 次、难度随次数递增，答对免费）/ 💎 钻石刷新（20 起翻倍）。
 * 选项由 onRefresh 回调重新生成并原位重绘（不销毁弹层，避免与 pendingLevelUp 状态机打架）。
 */
export class UpgradeOverlay {
  /**
   * @param {Phaser.Scene} scene
   * @param {(option: object) => void} onPick
   * @param {object} [refresh] 刷新能力（可选，不传则不显示刷新按钮）
   * @param {() => object[]} refresh.onRefresh 返回新的 3 个选项（并已扣费/校验）
   * @param {() => boolean} refresh.canQuiz 是否还有做题机会
   * @param {() => number} refresh.quizLeft 剩余做题次数
   * @param {() => number} refresh.quizTotal 本局做题总次数
   * @param {() => { text: string, answer: number }|null} refresh.issueQuiz 出题（消耗机会）
   * @param {(ok: boolean) => void} refresh.recordQuizResult 答题结果回写
   * @param {() => number} refresh.nextDiamondCost 下一次钻石价
   * @param {() => boolean} refresh.canDiamond 钻石是否够
   * @param {() => number|null} refresh.performDiamond 执行钻石刷新（返回花费或 null）
   */
  constructor(scene, onPick, refresh = null) {
    this.scene = scene;
    this.onPick = onPick;
    this.refresh = refresh;
    this.container = null;
    this.visible = false;
    this.options = [];
    this.cardsLayer = null;   // 3 张卡所在容器（刷新时 removeAll 重建）
    this.refreshBtns = [];    // [textObj, rectObj] 刷新按钮（按 canQuiz/canDiamond 重绘）
    this.quizLayer = null;    // 答题弹层（含 DOM input）
    this._domInput = null;
  }

  show(options) {
    if (this.visible) return;
    this.visible = true;
    this.options = options;

    const { width, height } = this.scene.cameras.main;
    this.container = this.scene.add.container(0, 0).setDepth(600);

    const bg = this.scene.add.rectangle(width / 2, height / 2, width, height, 0x000000, 0.78);
    bg.setInteractive();
    this.container.add(bg);

    const title = this.scene.add.text(width / 2, height / 2 - 190, '⬆️ 升级！选择一项强化', {
      fontSize: '24px', fill: '#ffdd44', fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5);
    this.container.add(title);

    this.cardsLayer = this.scene.add.container(0, 0);
    this.container.add(this.cardsLayer);
    this._renderCards();

    if (this.refresh) this._renderRefreshButtons();
  }

  /** 绘制 3 张卡到 cardsLayer（刷新时调用） */
  _renderCards() {
    this.cardsLayer.removeAll(true);
    const { width, height } = this.scene.cameras.main;
    const options = this.options;

    const cardWidth = 150;
    const cardHeight = 230;
    const spacing = 16;
    const totalWidth = options.length * cardWidth + (options.length - 1) * spacing;
    const startX = (width - totalWidth) / 2 + cardWidth / 2;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      const x = startX + i * (cardWidth + spacing);
      const y = height / 2 + 20;
      const rc = SKILL_RARITY_COLORS[opt.rarity] || SKILL_RARITY_COLORS.white;

      const cardBg = this.scene.add.rectangle(x, y, cardWidth, cardHeight, rc.bg);
      cardBg.setStrokeStyle(2, rc.border);
      cardBg.setInteractive({ useHandCursor: true });
      this.cardsLayer.add(cardBg);

      const rarityText = this.scene.add.text(x, y - cardHeight / 2 + 18, rc.label, {
        fontSize: '12px', fill: `#${rc.border.toString(16).padStart(6, '0')}`, fontFamily: FONT_ROUND, fontStyle: 'bold',
      }).setOrigin(0.5);
      this.cardsLayer.add(rarityText);

      const icon = this.scene.add.text(x, y - 45, opt.icon, { fontSize: '30px' }).setOrigin(0.5);
      this.cardsLayer.add(icon);

      const nameText = this.scene.add.text(x, y - 5, opt.name, {
        fontSize: '15px', fill: '#ffffff', fontFamily: FONT_ROUND, fontStyle: 'bold',
        wordWrap: { width: cardWidth - 20 }, align: 'center',
      }).setOrigin(0.5);
      this.cardsLayer.add(nameText);

      const descText = this.scene.add.text(x, y + 35, opt.description, {
        fontSize: '11px', fill: '#ccccdd', fontFamily: FONT_ROUND,
        // useAdvancedWrap：中文无空格，普通 wordWrap 只在空格处断行 → 描述整行溢出卡片（v9.59 实机截图抓到）
        wordWrap: { width: cardWidth - 24, useAdvancedWrap: true }, align: 'center',
      }).setOrigin(0.5);
      this.cardsLayer.add(descText);

      cardBg.on('pointerover', () => {
        cardBg.setFillStyle(rc.bg + 0x111111);
        cardBg.setScale(1.05);
      });
      cardBg.on('pointerout', () => {
        cardBg.setFillStyle(rc.bg);
        cardBg.setScale(1.0);
      });
      cardBg.on('pointerdown', () => {
        this.hide();
        this.onPick(opt);
      });
    }
  }

  /** 底部刷新按钮（每次重绘按当前 canQuiz/canDiamond 决定文案与可用态） */
  _renderRefreshButtons() {
    for (const [t, r] of this.refreshBtns) { t.destroy(); r.destroy(); }
    this.refreshBtns = [];
    const { width, height } = this.scene.cameras.main;
    const y = height / 2 + 165;
    const mk = (x, label, color, enabled, onClick) => {
      const r = this.scene.add.rectangle(x, y, 170, 36, enabled ? color : 0x333340)
        .setInteractive({ useHandCursor: enabled });
      r.setStrokeStyle(1, enabled ? 0xffffff : 0x555560, 0.5);
      const t = this.scene.add.text(x, y, label, {
        fontSize: '13px', fill: enabled ? '#ffffff' : '#777788', fontFamily: FONT_ROUND, fontStyle: 'bold',
      }).setOrigin(0.5);
      if (enabled) r.on('pointerdown', (p) => { p.event?.stopPropagation?.(); onClick(); });
      this.container.add(r); this.container.add(t);
      this.refreshBtns.push([t, r]);
    };
    // v9.38：去掉 ?.() 可选链——RefreshSystem 5 个方法齐全，GameScene 注入的 cap 也齐全；
    // 此前的 `?.()` 是 bug 遮蔽器（方法缺失时按钮静默不响应，而非报错）
    const canQuiz = this.refresh.canQuiz();
    const cost = this.refresh.nextDiamondCost();
    const canDia = this.refresh.canDiamond();
    // 剩余/总次数由 RefreshSystem 提供（不在 UI 写死数字——铁律 15）
    const quizLeft = this.refresh.quizLeft();
    const quizTotal = this.refresh.quizTotal();
    // 有做题机会：两个按钮并排（📝 带剩余次数）；否则只显示钻石
    if (canQuiz) {
      mk(width / 2 - 95, `📝 做题刷新 ${quizLeft}/${quizTotal}`, 0x2a6a3a, true, () => this._openQuiz());
      mk(width / 2 + 95, `💎 ${cost} 刷新`, 0x3a4a8a, canDia, () => this._diamondRefresh());
    } else {
      mk(width / 2, `💎 ${cost} 刷新`, 0x3a4a8a, canDia, () => this._diamondRefresh());
    }
  }

  _diamondRefresh() {
    const cost = this.refresh.performDiamond();
    if (cost === null || cost === undefined) return;
    this.options = this.refresh.onRefresh() || [];
    this._renderCards();
    this._renderRefreshButtons();
  }

  _openQuiz() {
    const question = this.refresh.issueQuiz();
    if (!question) { this._renderRefreshButtons(); return; }
    // 答题机会已消耗（无论对错）：先重绘按钮（变灰/移除）
    this._renderRefreshButtons();
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2, cy = height / 2;
    const layer = this.scene.add.container(0, 0).setDepth(620);
    this.quizLayer = layer;
    const dim = this.scene.add.rectangle(cx, cy, width, height, 0x000000, 0.6).setInteractive();
    layer.add(dim);
    const panel = this.scene.add.rectangle(cx, cy - 10, 400, 190, 0x101828).setStrokeStyle(2, 0x4488cc);
    layer.add(panel);
    const quizLeft = this.refresh.quizLeft();
    const leftTip = quizLeft > 0 ? ` · 还剩 ${quizLeft} 次` : '';
    layer.add(this.scene.add.text(cx, cy - 75, `📝 答对即可免费刷新（难度随次数递增${leftTip}）`, {
      fontSize: '13px', fill: '#ffdd88', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));
    layer.add(this.scene.add.text(cx, cy - 35, question.text, {
      fontSize: '30px', fill: '#ffffff', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));
    this.quizStatus = this.scene.add.text(cx, cy + 70, '', {
      fontSize: '12px', fill: '#ff6666', fontFamily: FONT_ROUND,
    }).setOrigin(0.5);
    layer.add(this.quizStatus);

    // DOM 输入框（Phaser 文本不支持输入），位置按画布 FIT 缩放对齐
    this._inputGX = cx;
    this._inputGY = cy + 15;
    this._domInput = document.createElement('input');
    this._domInput.type = 'text';
    this._domInput.inputMode = 'numeric';
    this._domInput.maxLength = 6;
    this._domInput.placeholder = '输入答案';
    this._domInput.style.cssText = 'position:absolute;background:#0d1220;color:#fff;border:2px solid #4488cc;border-radius:4px;padding:0 10px;text-align:center;outline:none;z-index:960;';
    document.body.appendChild(this._domInput);
    for (const evt of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend']) {
      this._domInput.addEventListener(evt, (e) => e.stopPropagation());
    }
    this._domInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._submitQuiz(question);
      e.stopPropagation();
    });
    this._onResize = () => this._syncInputPosition();
    window.addEventListener('resize', this._onResize);
    this._syncInputPosition();
    this._domInput.focus();

    const submit = this.scene.add.rectangle(cx, cy + 105, 120, 32, 0x2a6a3a).setInteractive({ useHandCursor: true });
    layer.add(submit);
    layer.add(this.scene.add.text(cx, cy + 105, '确定', { fontSize: '14px', fill: '#fff', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setOrigin(0.5));
    submit.on('pointerdown', () => this._submitQuiz(question));
  }

  _submitQuiz(question) {
    const ok = MathQuiz.check(question, this._domInput?.value);
    this._closeQuiz();
    this.refresh.recordQuizResult(ok); // 统计答对次数（v9.58）
    if (ok) {
      this.options = this.refresh.onRefresh() || [];
      this._renderCards();
      this._toast('✓ 答对了！已刷新', '#66ff88');
    } else {
      // v9.58：答错只作废本次机会；还有剩余时提示可继续（此前答错一次本局全废）
      const left = this.refresh.quizLeft();
      this._toast(left > 0
        ? `✗ 答错了（答案是 ${question.answer}），还剩 ${left} 次机会`
        : `✗ 答错了（答案是 ${question.answer}），本局答题机会已用完`, '#ff6666');
    }
    this._renderRefreshButtons();
  }

  _closeQuiz() {
    window.removeEventListener('resize', this._onResize);
    this._domInput?.remove();
    this._domInput = null;
    this.quizLayer?.destroy();
    this.quizLayer = null;
  }

  _toast(msg, color) {
    const { width, height } = this.scene.cameras.main;
    const t = this.scene.add.text(width / 2, height / 2 - 240, msg, {
      fontSize: '14px', fill: color, fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(640);
    this.scene.tweens.add({ targets: t, alpha: 0, delay: 1600, duration: 400, onComplete: () => t.destroy() });
  }

  /** 把 DOM 输入框钉到游戏坐标 → 屏幕坐标（画布 FIT 缩放 + 居中偏移） */
  _syncInputPosition() {
    const canvas = this.scene.game.canvas;
    if (!canvas || !this._domInput) return;
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / this.scene.game.config.width;
    Object.assign(this._domInput.style, {
      left: `${rect.left + this._inputGX * scale}px`,
      top: `${rect.top + this._inputGY * scale}px`,
      width: `${160 * scale}px`,
      height: `${36 * scale}px`,
      fontSize: `${18 * scale}px`,
      transform: 'translate(-50%, -50%)',
    });
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    this._closeQuiz();
    if (this.container) {
      this.container.destroy();
      this.container = null;
    }
    this.cardsLayer = null;
    this.refreshBtns = [];
  }

  isVisible() {
    return this.visible;
  }
}
