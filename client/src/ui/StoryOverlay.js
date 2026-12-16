import { GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { StoryLog } from '../engine/StoryLog.js';
import { audio } from './AudioSystem.js';
import storyVoice from '../data/storyVoice.json';

/**
 * StoryOverlay: 剧情节点全屏过场（通关 storyUnlock 关卡后弹出，必须点「继续」才进结算）。
 * 目的：把 12 个剧情节点从结算页小框提升为"事件"——黑幕 + 标题 + 正文逐字显现 + 章节/进度，
 * 与普通关的"下一关"节奏拉开对比。depth 660（结算页 650 之上）。
 */
export class StoryOverlay {
  /**
   * @param {Phaser.Scene} scene
   * @param {{ levelId: string, text: string, title: string, index: number, total: number }} entry
   * @param {() => void} onContinue
   */
  constructor(scene, entry, onContinue) {
    this.scene = scene;
    this.entry = entry;
    this.onContinue = onContinue;
    this.done = false;
    // v9.61 旁白：章节 id → storyVoice.json（gen-voice.mjs 生成）。查不到就纯文字（老存档/新章节不会卡）
    this.chapterId = entry.chapterId ?? null;
    this._voice = (this.chapterId != null && storyVoice.chapters[this.chapterId]) || null;
    this._voiceDur = this._voice?.duration || 0;
    this.build();
  }

  build() {
    const { width, height } = this.scene.cameras.main;
    const cx = width / 2, cy = height / 2;
    this.container = this.scene.add.container(0, 0).setDepth(660).setAlpha(0);
    // 全屏黑幕（不透明，强制聚焦）
    this.container.add(this.scene.add.rectangle(cx, cy, width, height, 0x000000, 1).setInteractive());

    this.container.add(this.scene.add.text(cx, 150, `📖 剧情记录 ${this.entry.index} / ${this.entry.total}`, {
      fontSize: '12px', fill: '#667788', fontFamily: 'Arial',
    }).setOrigin(0.5));
    this.container.add(this.scene.add.text(cx, 190, `— ${this.entry.chapter} · ${this.entry.stageLabel || this.entry.levelId} —`, {
      fontSize: '13px', fill: '#88aacc', fontFamily: 'Arial',
    }).setOrigin(0.5));

    this.titleText = this.scene.add.text(cx, 290, this.entry.title, {
      fontSize: '34px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 0,
    }).setOrigin(0.5);
    this.container.add(this.titleText);
    this.titleText.setAlpha(0);

    this.bodyText = this.scene.add.text(cx, cy + 10, StoryLog.stripTitle(this.entry.text), {
      fontSize: '17px', fill: '#eeeeee', fontFamily: 'Arial',
      // v9.60 玩家："章节之间的过场剧情有时候没有办法完全显示"——中文没有空格，基础 wordWrap 只在空格处断行，
      // 整段被当成一个"单词"永不换行（实测宽度 ~900px，画布才 540，左右被裁掉）。useAdvancedWrap 按字断行；
      // align 必须放样式外层（wordWrap.align 不是 Phaser 读取的字段）。
      wordWrap: { width: GAME_WIDTH - 90, useAdvancedWrap: true }, align: 'center', lineSpacing: 10,
    }).setOrigin(0.5);
    this.container.add(this.bodyText);
    // 逐字显现：先隐藏，再用 tween 的 onUpdate 按进度截取
    this._fullText = this.bodyText.text;
    this.bodyText.setText('');
    this.bodyText.setAlpha(1);

    // 继续按钮（打字结束后出现）
    this.btn = this.scene.add.rectangle(cx, height - 150, 220, 48, 0x2a6a3a)
      .setStrokeStyle(2, 0x66cc88).setInteractive({ useHandCursor: true });
    this.btnText = this.scene.add.text(cx, height - 150, '继 续 ▶', {
      fontSize: '17px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5);
    this.container.add(this.btn); this.container.add(this.btnText);
    this.btn.setVisible(false); this.btnText.setVisible(false);
    this.btn.on('pointerdown', (p) => { p.event?.stopPropagation?.(); this.continue_(); });
    // 点任意位置：打字中 → 跳到全文；打字完 → 继续；入场动画中忽略（防盲点跳过）
    this.container.list[0].on('pointerdown', () => {
      if (this._typing) this._finishTyping();
      else if (this._typingDone) this.continue_();
    });

    // 入场：黑幕淡入 → 标题弹出 → 正文逐字
    this.scene.tweens.add({ targets: this.container, alpha: 1, duration: 400, onComplete: () => {
      this.scene.tweens.add({ targets: this.titleText, alpha: 1, duration: 350, onComplete: () => this._startTyping() });
    } });
  }

  _startTyping() {
    this._typing = true;
    const chars = [...this._fullText];
    // v9.61：有旁白时打字节奏跟随语音（文字与声音一起结束）；无旁白沿用 1.6s。
    // 上限 400ms/字：再慢就变 PPT；下限 28ms/字：别抢在语音前面闪完。
    const budget = this._voiceDur ? Math.min(20000, Math.max(2200, this._voiceDur * 1000 - 400)) : 1600;
    const per = Math.max(28, Math.min(400, budget / Math.max(1, chars.length)));
    if (this._voice?.file) audio.narrate(this.chapterId, this._voice.file);
    let n = 0;
    this._typeEvent = this.scene.time.addEvent({
      delay: per, repeat: chars.length - 1,
      callback: () => {
        n++;
        this.bodyText.setText(chars.slice(0, n).join(''));
        if (n >= chars.length) this._finishTyping();
      },
    });
  }

  _finishTyping() {
    if (!this._typing) return;
    this._typing = false;
    this._typingDone = true;
    this._typeEvent?.remove();
    this.bodyText.setText(this._fullText);
    this.btn.setVisible(true); this.btnText.setVisible(true);
    this.scene.tweens.add({ targets: [this.btn, this.btnText], alpha: { from: 0, to: 1 }, duration: 250 });
  }

  /** 继续进入结算（幂等；打字未开始/进行中不可继续——入场动画期间盲点不得跳过剧情） */
  continue_() {
    if (this.done || !this._typingDone) return;
    this.done = true;
    this._typeEvent?.remove();
    audio.stopVoice(); // 跳过/继续后不再念（防止淡出期间台词继续）

    this.scene.tweens.add({
      targets: this.container, alpha: 0, duration: 350,
      onComplete: () => { this.destroy(); this.onContinue?.(); },
    });
  }

  /** 强制跳过（scene 关闭/自愈用） */
  destroy() {
    this._typeEvent?.remove();
    this._typeEvent = null;
    audio.stopVoice();
    this.container?.destroy();
    this.container = null;
  }
}
