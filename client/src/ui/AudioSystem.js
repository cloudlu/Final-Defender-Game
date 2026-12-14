/**
 * AudioSystem: WebAudio 程序化音效合成（零素材文件）。
 * 单例。所有音效由振荡器+噪声+包络合成，音量统一控制，支持开关。
 */
export class AudioSystem {
  constructor() {
    this.ctx = null; // 懒初始化（首次用户交互后）
    this.enabled = true;
    this.volume = 0.35;
    this._lastPlay = {}; // 节流
    this._bgmGain = null; // BGM 总线（startBgm 建 / stopBgm 淡出断开）
  }

  _ensure() {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      this.enabled = false;
    }
    return this.ctx;
  }

  /** 首次用户交互时调用（浏览器自动播放策略） */
  unlock() {
    const ctx = this._ensure();
    if (ctx && ctx.state === 'suspended') ctx.resume();
  }

  _throttle(key, ms = 50) {
    const now = performance.now();
    const last = this._lastPlay[key];
    // 用 !== undefined 判断而非真值：performance.now() 可能恰好为 0（页面刚加载/测试环境），0 被当 falsy 会漏节流
    if (last !== undefined && now - last < ms) return false;
    this._lastPlay[key] = now;
    return true;
  }

  /** 基础音：振荡器 + 频率包络 + 音量包络。bus：可选 GainNode（BGM 走 _bgmGain 总线，stopBgm 可整批淡出） */
  _tone({ freq = 440, freqEnd = null, type = 'sine', duration = 0.1, volume = 1, delay = 0, bus = null }) {
    if (!this.enabled) return;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + duration);
    gain.gain.setValueAtTime(volume * this.volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    osc.connect(gain).connect(bus || ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  /** 噪声爆点（爆炸/碎裂） */
  _noise({ duration = 0.2, volume = 1, filterFreq = 800, delay = 0, bus = null }) {
    if (!this.enabled) return;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + delay;
    const bufferSize = ctx.sampleRate * duration;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume * this.volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    src.connect(filter).connect(gain).connect(bus || ctx.destination);
    src.start(t0);
  }

  // ==================== 弹道音效（v9.25 按弹种分色） ====================

  /** 枪弹：短促"哒"（默认，节流 60ms） */
  shoot() {
    if (!this._throttle('shoot', 60)) return;
    this._tone({ freq: 880, freqEnd: 220, type: 'square', duration: 0.07, volume: 0.25 });
  }

  /** 温压弹/燃油弹：低沉"噗"发射（炮弹感） */
  shootHeavy() {
    if (!this._throttle('shootHeavy', 120)) return;
    this._tone({ freq: 180, freqEnd: 60, type: 'square', duration: 0.14, volume: 0.35 });
    this._noise({ duration: 0.08, volume: 0.15, filterFreq: 900 });
  }

  /** 干冰弹/冰系：清脆"叮"高频 */
  shootIce() {
    if (!this._throttle('shootIce', 100)) return;
    this._tone({ freq: 2200, freqEnd: 3200, type: 'sine', duration: 0.08, volume: 0.2 });
    this._tone({ freq: 3300, type: 'triangle', duration: 0.05, volume: 0.1, delay: 0.03 });
  }

  /** 佣兵弹：按佣兵专属音色（火焰=噪声嘶、机枪=快哒、狙击=高脆、能量=正弦滑音…） */
  shootMerc(mercId) {
    if (!this._throttle(`merc_${mercId}`, 70)) return;
    switch (mercId) {
      case 'merc_flame': this._noise({ duration: 0.18, volume: 0.22, filterFreq: 2400 }); this._tone({ freq: 200, freqEnd: 140, type: 'sawtooth', duration: 0.15, volume: 0.12 }); break;
      case 'merc_shotgun': this._tone({ freq: 140, freqEnd: 50, type: 'square', duration: 0.12, volume: 0.3 }); this._noise({ duration: 0.1, volume: 0.25, filterFreq: 700 }); break;
      case 'merc_mg': this._tone({ freq: 1100, freqEnd: 500, type: 'square', duration: 0.04, volume: 0.18 }); break;
      case 'merc_sniper': this._tone({ freq: 2600, freqEnd: 400, type: 'sawtooth', duration: 0.16, volume: 0.25 }); this._noise({ duration: 0.05, volume: 0.15, filterFreq: 5000 }); break;
      case 'merc_chrono': this._tone({ freq: 500, freqEnd: 1500, type: 'sine', duration: 0.2, volume: 0.22 }); this._tone({ freq: 750, freqEnd: 2250, type: 'sine', duration: 0.2, volume: 0.1, delay: 0.02 }); break;
      case 'merc_arrow': this._tone({ freq: 1500, freqEnd: 700, type: 'triangle', duration: 0.1, volume: 0.2 }); this._noise({ duration: 0.12, volume: 0.12, filterFreq: 3500 }); break;
      default: this.shoot();
    }
  }

  // ==================== 游戏音效 ====================

  hit() {
    if (!this._throttle('hit', 40)) return;
    this._tone({ freq: 200, freqEnd: 80, type: 'triangle', duration: 0.06, volume: 0.3 });
  }

  crit() {
    this._tone({ freq: 1200, freqEnd: 2400, type: 'sawtooth', duration: 0.12, volume: 0.35 });
  }

  explode() {
    if (!this._throttle('explode', 80)) return;
    this._noise({ duration: 0.3, volume: 0.5, filterFreq: 600 });
    this._tone({ freq: 90, freqEnd: 30, type: 'sine', duration: 0.3, volume: 0.5 });
  }

  freeze() {
    this._tone({ freq: 1800, freqEnd: 2600, type: 'sine', duration: 0.15, volume: 0.2 });
    this._tone({ freq: 2400, freqEnd: 3200, type: 'sine', duration: 0.12, volume: 0.15, delay: 0.05 });
  }

  lightning() {
    this._noise({ duration: 0.08, volume: 0.3, filterFreq: 4000 });
    this._tone({ freq: 160, freqEnd: 60, type: 'sawtooth', duration: 0.15, volume: 0.3 });
  }

  laser() {
    if (!this._throttle('laser', 100)) return;
    this._tone({ freq: 2200, freqEnd: 400, type: 'sawtooth', duration: 0.25, volume: 0.3 });
  }

  /** 旋风加农：风声呼啸（噪声扫频） */
  cyclone() {
    if (!this._throttle('cyclone', 150)) return;
    this._noise({ duration: 0.4, volume: 0.35, filterFreq: 1200 });
    this._tone({ freq: 300, freqEnd: 900, type: 'sine', duration: 0.35, volume: 0.15 });
  }

  /** 装甲车：引擎轰鸣+金属撞击 */
  vehicle() {
    if (!this._throttle('vehicle', 200)) return;
    this._tone({ freq: 70, freqEnd: 45, type: 'square', duration: 0.5, volume: 0.4 });
    this._noise({ duration: 0.35, volume: 0.3, filterFreq: 500 });
  }

  /** 制导激光：锁定音+高能发射 */
  guided() {
    this._tone({ freq: 600, freqEnd: 1500, type: 'sine', duration: 0.15, volume: 0.25 });
    this._tone({ freq: 1800, freqEnd: 600, type: 'sawtooth', duration: 0.2, volume: 0.2, delay: 0.12 });
  }

  /** 空投轰炸：呼啸下落+巨响 */
  airstrike() {
    this._tone({ freq: 1200, freqEnd: 200, type: 'sine', duration: 0.5, volume: 0.25 });
    this._noise({ duration: 0.4, volume: 0.5, filterFreq: 700, delay: 0.35 });
    this._tone({ freq: 80, freqEnd: 30, type: 'sine', duration: 0.4, volume: 0.5, delay: 0.4 });
  }

  /** 跃迁电子：电弧跃迁音 */
  leapwave() {
    if (!this._throttle('leapwave', 100)) return;
    this._tone({ freq: 400, freqEnd: 1800, type: 'square', duration: 0.18, volume: 0.25 });
  }

  /** 时空裂隙：空间扭曲低鸣 */
  rift() {
    this._tone({ freq: 150, freqEnd: 600, type: 'sine', duration: 0.6, volume: 0.3 });
    this._tone({ freq: 150, freqEnd: 400, type: 'triangle', duration: 0.6, volume: 0.2, delay: 0.1 });
  }

  coin() {
    if (!this._throttle('coin', 70)) return;
    this._tone({ freq: 1320, type: 'sine', duration: 0.06, volume: 0.2 });
    this._tone({ freq: 1760, type: 'sine', duration: 0.09, volume: 0.2, delay: 0.05 });
  }

  levelUp() {
    // 上行琶音
    [523, 659, 784, 1047].forEach((f, i) => {
      this._tone({ freq: f, type: 'triangle', duration: 0.15, volume: 0.3, delay: i * 0.08 });
    });
  }

  wallHit() {
    if (!this._throttle('wallHit', 120)) return;
    this._tone({ freq: 120, freqEnd: 40, type: 'sine', duration: 0.25, volume: 0.5 });
    this._noise({ duration: 0.15, volume: 0.3, filterFreq: 400 });
  }

  bossRoar() {
    this._tone({ freq: 80, freqEnd: 50, type: 'sawtooth', duration: 0.8, volume: 0.5 });
    this._noise({ duration: 0.6, volume: 0.3, filterFreq: 300 });
  }

  uiClick() {
    this._tone({ freq: 660, freqEnd: 880, type: 'sine', duration: 0.05, volume: 0.2 });
  }

  revive() {
    [440, 554, 659, 880, 1109].forEach((f, i) => {
      this._tone({ freq: f, type: 'sine', duration: 0.3, volume: 0.25, delay: i * 0.1 });
    });
  }

  // ==================== BGM（v9.25 程序化多轨：按章节风格 + BOSS 分层） ====================

  /**
   * 章节音乐主题。mood 由 chapters.json 的章节 id 映射（见 BGM_MOODS）。
   * scale：音阶（半音相对主音）；bass：低音走向（音阶度数）；arp：琶音型；
   * bpm 决定节奏；pad：是否铺底和弦。
   */
  static BGM_THEMES = {
    // 荒郊/桥头/相持线：小调、中速、空旷
    wild:    { root: 110, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 84,  bass: [0, 0, 5, 3], arp: [0, 2, 4, 2], arpWave: 'triangle', pad: true },
    // 熔岩/核心：弗拉门戈调式感（增二度）、快、紧张
    fire:    { root: 98,  scale: [0, 1, 4, 5, 7, 8, 11], bpm: 112, bass: [0, 0, 1, 0], arp: [0, 3, 1, 4], arpWave: 'sawtooth', pad: false },
    // 混沌/黎明前：全音阶感、飘忽、慢
    void:    { root: 123, scale: [0, 2, 4, 6, 8, 10],    bpm: 72,  bass: [0, 2, 4, 2], arp: [0, 4, 2, 5], arpWave: 'sine',     pad: true },
    // 城区/新生：大调、明亮、有希望
    city:    { root: 131, scale: [0, 2, 4, 5, 7, 9, 11], bpm: 96,  bass: [0, 4, 5, 3], arp: [0, 2, 4, 7], arpWave: 'triangle', pad: true },
    // 风暴/雨：小调、快、鼓点重
    storm:   { root: 104, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 120, bass: [0, 0, 3, 4], arp: [0, 1, 3, 1], arpWave: 'square',   pad: false },
    // 主菜单：极简氛围
    menu:    { root: 110, scale: [0, 3, 5, 7, 10],        bpm: 60,  bass: [0, 0, 3, 2], arp: [0, 2, 4, 1], arpWave: 'sine',     pad: true },
  };

  /** 章节号 → 主题 */
  static BGM_MOODS = {
    1: 'wild', 2: 'wild', 3: 'void', 4: 'fire', 5: 'storm',
    6: 'fire', 7: 'fire', 8: 'storm', 9: 'void', 10: 'void',
    11: 'city', 12: 'storm', 13: 'city', 14: 'city', 15: 'wild',
    16: 'fire', 17: 'void', 18: 'fire', 19: 'storm', 20: 'fire',
  };

  /**
   * 启动 BGM。chapterId 决定主题；不传 = 菜单主题。
   * 三轨：低音（每拍）+ 琶音（每半拍）+ 铺底（每小节）；boss 层叠加鼓点。
   */
  startBgm(chapterId = null) {
    if (!this.enabled) return;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return;
    const themeKey = chapterId ? (AudioSystem.BGM_MOODS[chapterId] || 'wild') : 'menu';
    if (this._bgmPlaying && this._bgmThemeKey === themeKey) return; // 同主题不重启
    this.stopBgm();
    this._bgmPlaying = true;
    this._bgmThemeKey = themeKey;
    this._bgmTheme = AudioSystem.BGM_THEMES[themeKey];
    this._bgmBoss = false;     // BOSS 层
    this._bgmRage = false;     // 狂暴层
    this._bgmStep = 0;
    // v9.50b：BGM 独立总线——所有 BGM 音符经过这个 GainNode，stopBgm 时整批淡出（包括已排进去的
    // 3s 铺底长音和延迟回声）。此前 stopBgm 只 clearTimeout，最后一拍的长音会继续响到自然结束
    this._bgmGain = ctx.createGain();
    this._bgmGain.gain.value = 1;
    this._bgmGain.connect(ctx.destination);
    this._scheduleBgm();
  }

  _scheduleBgm() {
    if (!this._bgmPlaying || !this.enabled) return;
    const bus = this._bgmGain || null;
    const t = this._bgmTheme;
    const bpm = this._bgmRage ? t.bpm * 1.25 : this._bgmBoss ? t.bpm * 1.1 : t.bpm;
    const beat = 60 / bpm;             // 一拍秒数
    const half = beat / 2;             // 半拍
    const step = this._bgmStep;
    const deg = (d) => t.root * Math.pow(2, t.scale[((d % t.scale.length) + t.scale.length) % t.scale.length] / 12);
    const oct = (f, o) => f * Math.pow(2, o);

    // 低音：每拍，按 bass 走向（4 拍循环）
    const bassDeg = t.bass[step % t.bass.length];
    this._tone({ freq: deg(bassDeg) / 2, type: 'triangle', duration: beat * 0.9, volume: 0.16, delay: 0, bus });
    // 低音八度点缀（第 3 拍）
    if (step % 4 === 2) this._tone({ freq: deg(bassDeg), type: 'sine', duration: beat * 0.4, volume: 0.06, delay: 0, bus });

    // 琶音：每半拍一音，按 arp 型（8 半拍循环，后半高八度）
    const arpIdx = step % (t.arp.length * 2);
    const arpDeg = t.arp[arpIdx % t.arp.length];
    const arpOct = arpIdx >= t.arp.length ? 2 : 1;
    this._tone({ freq: oct(deg(arpDeg), arpOct), type: t.arpWave, duration: half * 0.8, volume: 0.05, delay: 0, bus });
    // 延迟半拍的回声琶音（更空灵）
    this._tone({ freq: oct(deg(arpDeg), arpOct + 1), type: 'sine', duration: half * 0.6, volume: 0.02, delay: half, bus });

    // 铺底：每小节（4 拍）一个和弦
    if (t.pad && step % 4 === 0) {
      for (const d of [bassDeg, bassDeg + 2, bassDeg + 4]) {
        this._tone({ freq: deg(d), type: 'sine', duration: beat * 3.8, volume: 0.025, delay: 0, bus });
      }
    }

    // BOSS 层：鼓点（低音鼓每拍 + 军鼓 2、4 拍）
    if (this._bgmBoss) {
      this._tone({ freq: 70, freqEnd: 35, type: 'sine', duration: 0.12, volume: 0.28, delay: 0, bus }); // kick
      if (step % 2 === 1) this._noise({ duration: 0.06, volume: 0.14, filterFreq: 2500, delay: 0, bus }); // snare
      if (this._bgmRage) {
        // 狂暴：每半拍 hi-hat + 额外切分低音
        this._noise({ duration: 0.03, volume: 0.08, filterFreq: 7000, delay: half, bus });
        this._tone({ freq: 55, type: 'square', duration: half * 0.5, volume: 0.1, delay: half, bus });
      }
    } else if (step % 2 === 0) {
      // 普通战斗：轻 hi-hat 保持节奏感
      this._noise({ duration: 0.02, volume: 0.035, filterFreq: 8000, delay: 0, bus });
    }

    this._bgmStep++;
    this._bgmTimer = setTimeout(() => this._scheduleBgm(), beat * 1000);
  }

  /** BOSS 出场：叠加鼓点层并提速 */
  setBgmBoss(on) {
    if (this._bgmBoss === on) return;
    this._bgmBoss = on;
    if (!on) this._bgmRage = false;
  }

  /** BOSS 狂暴：进一步提速 + 密集 hi-hat */
  setBgmRage(on) {
    this._bgmRage = on;
  }

  stopBgm() {
    this._bgmPlaying = false;
    clearTimeout(this._bgmTimer);
    this._bgmThemeKey = null;
    // v9.50b：淡出并断开 BGM 总线——已排进去的音符（铺底 3s 长音、半拍延迟回声）跟着一起静音。
    // 此前只停调度，最后一拍会继续响到自然结束；GameScene 结束路径也从不调 stopBgm，结算页 BGM 一直循环
    const bus = this._bgmGain;
    this._bgmGain = null;
    if (bus && this.ctx) {
      try {
        const t = this.ctx.currentTime;
        bus.gain.cancelScheduledValues(t);
        bus.gain.setValueAtTime(bus.gain.value, t);
        bus.gain.linearRampToValueAtTime(0, t + 0.25);
        setTimeout(() => { try { bus.disconnect(); } catch { /* 已断开 */ } }, 400);
      } catch { /* ctx 已关闭 */ }
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) this.stopBgm();
  }
}

/** 全局单例 */
export const audio = new AudioSystem();
