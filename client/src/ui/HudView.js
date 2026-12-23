import Phaser from 'phaser';
import { GRID, GAME_WIDTH } from '../engine/GridConstants.js';
import { audio as audioSystem } from './AudioSystem.js';
import { UiSkin } from './UiSkin.js';
import { FONT_ROUND } from './FontKit.js';
import { fx } from './FxSettings.js';
import { speedPref } from '../engine/SpeedPreference.js';

/** 特效档位按钮图标：完整 ✨ / 精简 ✦ / 关闭 ✧（三档视觉可区分，不需要文字） */
const FX_ICON = { full: '✨', reduced: '✦', off: '✧' };

/**
 * HudView: 顶部资源条 + 墙血条 + 暂停/倍速按钮 + 出波倒计时。
 * 只读引擎状态刷新显示。
 */
export class HudView {
  constructor(scene, state) {
    this.scene = scene;
    this.state = state;
    this._build();
  }

  _build() {
    const s = this.state;

    // 顶部资源条（皮肤化：圆角+描边+高光）
    UiSkin.panel(this.scene, GAME_WIDTH / 2, 16, GAME_WIDTH - 12, 32, { fill: 0x131a2c, border: 0x3d5a8a });
    this.goldText = this.scene.add.text(14, 8, '', { fontSize: '14px', fill: '#ffd700', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setDepth(101);
    this.livesText = this.scene.add.text(110, 8, '', { fontSize: '14px', fill: '#ff4444', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setDepth(101);
    this.waveText = this.scene.add.text(200, 8, '', { fontSize: '14px', fill: '#00ccff', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setDepth(101);
    this.scoreText = this.scene.add.text(290, 8, '', { fontSize: '14px', fill: '#88ff88', fontFamily: FONT_ROUND, fontStyle: 'bold' }).setDepth(101);

    // 控制按钮组（顶栏内，右侧等距 32px 排列）：⏸ ✨ 倍速 🔊 🗣️（v9.61 加入语音开关后重排）
    const ctrlY = 16;
    const BX = { pause: GAME_WIDTH - 160, fx: GAME_WIDTH - 128, speed: GAME_WIDTH - 96, sound: GAME_WIDTH - 64, voice: GAME_WIDTH - 32 };

    // v9.62 控制按钮悬停提示：顶栏右侧按钮群意义不明（用户反馈），hover 弹说明框。
    // 说明框挂在 scene（不进 HUD 内部容器），场景 shutdown 随显示列表一起销毁。
    // 先定义后用（TDZ：const showTip 必须在第一个 showTip 调用之前）
    this._tooltipObjs = null;
    this._hideCtrlTip = () => {
      if (this._tooltipObjs) { this._tooltipObjs.g.destroy(); this._tooltipObjs.txt.destroy(); this._tooltipObjs = null; }
    };
    const showTip = (btn, text) => {
      btn.on('pointerover', () => {
        this._hideCtrlTip();
        const cam = this.scene.cameras.main;
        const w = 190, lineH = 17;
        const lines = text.split('\n');
        const h = lines.length * lineH + 14;
        const bx = btn.x, by = btn.y;
        const tx = Phaser.Math.Clamp(bx - w / 2, 8, cam.width - w - 8);
        const ty = Phaser.Math.Clamp(by + 20, 8, cam.height - h - 8);
        const g = this.scene.add.graphics().setDepth(300);
        g.fillStyle(0x000000, 0.92);
        g.fillRoundedRect(tx, ty, w, h, 8);
        g.lineStyle(1, 0x5577aa, 1);
        g.strokeRoundedRect(tx, ty, w, h, 8);
        const txt = this.scene.add.text(tx + 10, ty + 7, text, {
          fontSize: '12px', fill: '#ddeeff', fontFamily: FONT_ROUND, lineSpacing: 4, wordWrap: { width: w - 20, useAdvancedWrap: true },
        }).setDepth(301);
        this._tooltipObjs = { g, txt };
      });
      btn.on('pointerout', () => this._hideCtrlTip());
    };

    this.pauseBtn = this.scene.add.circle(BX.pause, ctrlY, 13, 0x2a3a5a).setDepth(101);
    this.pauseBtn.setStrokeStyle(1, 0x556688);
    this.pauseBtnText = this.scene.add.text(BX.pause, ctrlY, '⏸', { fontSize: '11px' }).setOrigin(0.5).setDepth(102);
    this.pauseBtn.setInteractive({ useHandCursor: true });
    this.pauseBtn.on('pointerdown', (p) => {
      p.event.stopPropagation();
      const paused = s.togglePause();
      this.pauseBtnText.setText(paused ? '▶' : '⏸');
      this.pauseBtn.setFillStyle(paused ? 0x886600 : 0x2a3a5a);
    });
    showTip(this.pauseBtn, '⏸ 暂停 / 继续\n战斗暂停时技能与敌人全部停住');

    // ⏸ 倍速按钮（v9.58：初始值取 state.speed，GameScene 已注入持久化偏好）
    const speedColor = (sp) => (sp > 1 ? 0x884400 : 0x2a3a5a);
    this.speedBtn = this.scene.add.circle(BX.speed, ctrlY, 13, speedColor(s.speed)).setDepth(101);
    this.speedBtn.setStrokeStyle(1, 0x556688);
    this.speedBtnText = this.scene.add.text(BX.speed, ctrlY, `${s.speed || 1}x`, { fontSize: '9px', fill: '#ffffff', fontFamily: FONT_ROUND }).setOrigin(0.5).setDepth(102);
    this.speedBtn.setInteractive({ useHandCursor: true });
    this.speedBtn.on('pointerdown', (p) => {
      p.event.stopPropagation();
      const speed = s.toggleSpeed();
      speedPref.record(s); // 持久化：下一局沿用
      this.speedBtnText.setText(`${speed}x`);
      this.speedBtn.setFillStyle(speedColor(speed));
    });
    showTip(this.speedBtn, '战斗倍速\n点击在 1x / 2x / 3x 间循环，自动记住偏好');

    // v9.54 特效档位按钮：完整 → 精简 → 关闭震屏/闪光 循环，持久化
    this.fxBtn = this.scene.add.circle(BX.fx, ctrlY, 13, 0x2a3a5a).setDepth(101);
    this.fxBtn.setStrokeStyle(1, 0x556688);
    this.fxBtnText = this.scene.add.text(BX.fx, ctrlY, '', { fontSize: '9px', fill: '#ffffff', fontFamily: FONT_ROUND }).setOrigin(0.5).setDepth(102);
    this.fxBtn.setInteractive({ useHandCursor: true });
    this.fxBtn.on('pointerdown', (p) => {
      p.event.stopPropagation();
      fx.cycle();
      this._refreshFxBtn();
    });
    this._refreshFxBtn = () => {
      const lv = fx.level;
      this.fxBtnText.setText(FX_ICON[lv]);
      this.fxBtn.setFillStyle(lv === 'full' ? 0x2a3a5a : 0x335577);
    };
    this._refreshFxBtn();
    showTip(this.fxBtn, '特效档位\n✨完整（震屏/闪光全开）→ ✦精简（减弱）→ ✧关闭，自动记住');

    // 音效+BGM 开关
    this.soundOn = true;
    this.soundBtn = this.scene.add.circle(BX.sound, ctrlY, 13, 0x336655).setDepth(101);
    this.soundBtn.setStrokeStyle(1, 0x558877);
    this.soundBtnText = this.scene.add.text(BX.sound, ctrlY, '🔊', { fontSize: '10px' }).setOrigin(0.5).setDepth(102);
    this.soundBtn.setInteractive({ useHandCursor: true });
    this.soundBtn.on('pointerdown', (p) => {
      p.event.stopPropagation();
      this.soundOn = !this.soundOn;
      audioSystem.setEnabled(this.soundOn);
      if (this.soundOn) audioSystem.startBgm();
      this.soundBtnText.setText(this.soundOn ? '🔊' : '🔇');
      this.soundBtn.setFillStyle(this.soundOn ? 0x336655 : 0x555555);
    });
    showTip(this.soundBtn, '音效与战斗音乐开关\n🔊 开 / 🔇 关');
    audioSystem.startBgm();

    // v9.61 语音开关（旁白 + 拟声）：独立于音效总开关，持久化 localStorage.lastline_voice
    this.voiceBtn = this.scene.add.circle(BX.voice, ctrlY, 13, audioSystem.voiceEnabled ? 0x6a4a2a : 0x555555).setDepth(101);
    this.voiceBtn.setStrokeStyle(1, 0xaa8855);
    this.voiceBtnText = this.scene.add.text(BX.voice, ctrlY, audioSystem.voiceEnabled ? '🗣️' : '🤐', { fontSize: '10px' }).setOrigin(0.5).setDepth(102);
    this.voiceBtn.setInteractive({ useHandCursor: true });
    this.voiceBtn.on('pointerdown', (p) => {
      p.event.stopPropagation();
      audioSystem.setVoiceEnabled(!audioSystem.voiceEnabled);
      this.voiceBtnText.setText(audioSystem.voiceEnabled ? '🗣️' : '🤐');
      this.voiceBtn.setFillStyle(audioSystem.voiceEnabled ? 0x6a4a2a : 0x555555);
    });
    showTip(this.voiceBtn, '人声开关\n🗣️ 敌人受击/倒地拟声 + 章节旁白配音 / 🤐 静音');

    // 墙血条（贴墙下方）
    const wallY = GRID.OFFSET_Y + s.wallRow * GRID.CELL_SIZE;
    const barW = GAME_WIDTH - 8, barH = 5;
    this.scene.add.rectangle(GAME_WIDTH / 2, wallY + 12, barW, barH, 0x222222).setDepth(41).setStrokeStyle(1, 0x444444);
    this.wallHpBar = this.scene.add.rectangle(4, wallY + 12, barW, barH, 0x44ff44).setOrigin(0, 0.5).setDepth(42);
    // v9.62 驻墙战：旧代码拿 s.lives 快照当分母——敌人驻墙持续放血后，剩余 1 血也显示满条。
    // 真实上限 = wallHpMax（含装备/宝石 wallHp 词条），星级评定同口径（completeLevel 的 wallHpMax）
    this.wallHpMax = s.wallHpMax;

    // 出波倒计时（顶栏下方独立位置，不与技能栏抢右上）
    this.waveCountdownText = this.scene.add.text(GAME_WIDTH / 2, 44, '', {
      fontSize: '16px', fill: '#ffaa00', fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(102);

    this.update();
  }

  update() {
    const s = this.state;
    this.goldText.setText(`💰${s.gold}`);
    // v9.65 墙血量化到 0.1（引擎 _spendWallHp 已量化，这里防御性兜底显示）——
    // 否则 BOSS 驻墙 ×0.4 / wallHp 词条 5% 档折算产生的小数伤害连减，
    // 浮点尾数直接拖出 19.999999999 整串（玩家实测反馈）。
    this.livesText.setText(`🛡️${Math.round(s.lives * 10) / 10}`);
    const info = s.getWaveInfo();
    this.waveText.setText(info.active ? `⚔️${info.wave}(${info.remaining})` : `⚔️${info.wave}`);
    this.scoreText.setText(`⭐${s.score}`);
    if (!info.active && s.waveCountdown > 0) {
      this.waveCountdownText.setText(`⏱${Math.ceil(s.waveCountdown)}`);
      this.waveCountdownText.setColor('#ffaa00');
    } else if (info.active && s.composer && s._waveClockStarted) {
      // v9.52 无尽跳关实时档位：本波用时 → 当前还能跳几波（<10s 跳3 / <20s 跳2 / <35s 跳1）
      // 漏怪后变红提示"本波已不跳"——玩家打的时候就该知道，而不是结算才被告知
      const t = s.waveElapsed;
      const r = s.composer.skipForWave(info.wave, t);
      if (s.leakedThisWave > 0) {
        this.waveCountdownText.setText(`⏱${t.toFixed(1)}s · 漏怪不跳`);
        this.waveCountdownText.setColor('#ff6644');
      } else {
        // BOSS 波前：skipForWave 对第 9 波秒清返回 skip 0 + clamped（想跳但被 BOSS 截断）→ 提示"BOSS 前"
        this.waveCountdownText.setText(`⏱${t.toFixed(1)}s · 跳 ${r.skip}${r.clamped ? '·BOSS前' : ''}`);
        this.waveCountdownText.setColor(r.skip >= 3 ? '#88ff88' : r.skip >= 1 ? '#ffdd66' : '#888899');
      }
    } else {
      this.waveCountdownText.setText('');
    }
    const frac = Math.max(0, s.lives / this.wallHpMax);
    this.wallHpBar.setSize((GAME_WIDTH - 8) * frac, 5);
    this.wallHpBar.setFillStyle(frac > 0.5 ? 0x44ff44 : frac > 0.25 ? 0xffcc00 : 0xff2222);
  }
}
