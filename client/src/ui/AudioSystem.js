/**
 * AudioSystem: WebAudio 程序化音效合成（零素材文件）。
 * 单例。所有音效由振荡器+噪声+包络合成，音量统一控制，支持开关。
 */
/** 语音开关：纯听觉偏好，照 FxSettings 段落模式存 localStorage（不进存档） */
const VOICE_PREF_KEY = 'lastline_voice';
const readVoicePref = () => {
  try { return (globalThis.localStorage ?? globalThis.window?.localStorage)?.getItem(VOICE_PREF_KEY) !== '0'; } catch { return true; }
};
const writeVoicePref = (on) => {
  try { (globalThis.localStorage ?? globalThis.window?.localStorage)?.setItem(VOICE_PREF_KEY, on ? '1' : '0'); } catch { /* 隐私模式 */ }
};

/** v9.73 分路音量（音效/人声/音乐），照 FxSettings 模式存 localStorage（纯听觉偏好不进存档） */
const VOL_PREF_KEY = 'lastline_volume';
const readVolPref = () => {
  try {
    const raw = (globalThis.localStorage ?? globalThis.window?.localStorage)?.getItem(VOL_PREF_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    const clamp = (v) => Math.max(0, Math.min(1, Number(v) || 0));
    return { sfx: clamp(o.sfx ?? 1), voice: clamp(o.voice ?? 1), music: clamp(o.music ?? 1) };
  } catch { return null; }
};

export class AudioSystem {
  constructor() {
    this.ctx = null; // 懒初始化（首次用户交互后）
    this.enabled = true;
    this.volume = 0.35;
    // v9.73 分路音量：音效/人声/音乐独立可调，持久化 localStorage.lastline_volume
    const volPref = readVolPref();
    this.sfxVolume = volPref ? volPref.sfx : 1;
    this.voiceVolume = volPref ? volPref.voice : 1;
    this.musicVolume = volPref ? volPref.music : 1;
    this._lastPlay = {}; // 节流
    this._bgmGain = null; // BGM 总线（startBgm 建 / stopBgm 淡出断开）

    // v9.61 人声：预生成旁白走采样通道，战斗拟声走合成。独立总线便于单独调音量/独立开关
    this.voiceEnabled = readVoicePref();
    this._voiceGain = null;      // 人声总线
    this._voiceCache = new Map(); // key → { buffer, duration }
    this._voiceLoading = new Map(); // key → Promise（并发去重）
    this._activeVoices = [];     // 正在播的采样（并发上限 3）
    this._bgmDucked = false;
  }

  /** 共振峰合成的增益校准：带通输出远小于裸振荡器，乘上它让 volume 与 _tone 同口径（离线渲染校准） */
  static FORMANT_GAIN = 6;

  /**
   * v9.71 主总线压缩器：音效/BGM/拟声全部经这一个 DynamicsCompressorNode 再出 destination。
   * 背景：v9.70 拟声加大后多层峰值叠加超过 1.0 → 硬削波，安静层（BGM/技能声）在互调失真里
   * 糊掉（玩家："背景音乐又没了，技能基本没听到声音"）。压缩器把峰值收敛在阈值下，各层
   * 相对响度关系不变。threshold −12dB、ratio 6:1、attack 3ms / release 0.25s。
   */
  _ensure() {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      this.enabled = false;
    }
    if (this.ctx && typeof this.ctx.createDynamicsCompressor === 'function') {
      try {
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 24;
        comp.ratio.value = 6;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
        comp.connect(this.ctx.destination);
        this._masterBus = comp;
      } catch { this._masterBus = null; }
    } else {
      this._masterBus = null;
    }
    return this.ctx;
  }

  /** v9.71：所有声音的最终出口——压缩器存在走压缩器，否则直连 destination（mock/降级） */
  _out(ctx) {
    return (this._masterBus && this._masterBus.context === ctx) ? this._masterBus : ctx.destination;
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
    gain.gain.setValueAtTime(volume * this.volume * this.sfxVolume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    osc.connect(gain).connect(bus || this._out(ctx));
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
    gain.gain.setValueAtTime(volume * this.volume * this.sfxVolume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    src.connect(filter).connect(gain).connect(bus || this._out(ctx));
    src.start(t0);
  }

  /**
   * 人声式拟声（v9.61）：锯齿波 → **并联**两个带通（≈第一/第二共振峰 F1/F2）→ 相加，再加低频"喉咙"正弦补身体
   * 和经同一组共振峰滤过的气息噪声；音高从 base 滑到 end（受击"呃"的下坠感）。
   * 用途：敌人受击/击倒、先锋官挨打——每秒可能出现多次，用采样会糊成一片，也做不出变调。
   *
   * 首版把两个带通**串联**（bp1→bp2）：通带各约 100Hz 宽且不重叠，第二个滤波器在第一个的阻带里工作，
   * 离线渲染峰值只有 hit() 的 0.18 倍——"计数响了 45 次，人耳一个都听不见"。共振峰合成必须并联相加。
   * v9.67 加 voiceEnabled 门控（此前只查 enabled，🗣️ 开关对战斗拟声无效）。
   * v9.69 移除战斗拟声的 BGM ducking（v9.67 加的）：旁白长台词压 BGM 是对的，但拟声每
   * 150~500ms 触发一次、duck 恢复窗 130ms——计数永不归零，BGM 整场被按在 0.35（玩家
   * 反馈"背景音乐没了"）。拟声音量已校准到 hit 的 1.4~2 倍，不需要靠压 BGM 突出。
   */
  _formant({ base = 150, end = 80, duration = 0.16, volume = 0.2, f1 = 700, f2 = 1150, breath = 0.6 }) {
    if (!this.enabled || !this.voiceEnabled) return;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    // 带通只放行源信号的一小段频带，输出远小于同 volume 的裸振荡器；这里补一个固定增益让 volume 口径
    // 与 _tone 对齐（离线渲染校准：enemyHurt 峰值 ≈ hit 的 1.0 倍，见 voice-level-check.mjs）
    const peak = volume * this.volume * this.voiceVolume * AudioSystem.FORMANT_GAIN;

    // 声源：锯齿波（基频 + 谐波，共振峰从里面"挑"出元音）
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(base, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + duration);

    // 共振峰：并联带通，各有一段独立的通带，输出相加（F1 决定"喉音"，F2 决定"口型"）
    const mkBp = (freq, q, g) => {
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const gg = ctx.createGain(); gg.gain.value = g;
      f.connect(gg);
      return { input: f, output: gg };
    };
    const bp1 = mkBp(f1, 3.2, 1.0);
    const bp2 = mkBp(f2, 4.5, 0.7);
    // 喉咙：基频本身的正弦，给一点"胸腔"厚度（带通输出偏薄）
    const throat = ctx.createOscillator(); throat.type = 'sine';
    throat.frequency.setValueAtTime(base, t0);
    throat.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + duration);
    const throatGain = ctx.createGain(); throatGain.gain.value = 0.35;

    // 总包络：快起（10ms）→ 指数衰减
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, t0 + duration);

    osc.connect(bp1.input); osc.connect(bp2.input);
    throat.connect(throatGain);
    bp1.output.connect(env); bp2.output.connect(env); throatGain.connect(env);
    env.connect(this._out(ctx));
    osc.start(t0); osc.stop(t0 + duration + 0.02);
    throat.start(t0); throat.stop(t0 + duration + 0.02);

    // 气息：噪声经 F2 共振峰（不是独立白噪声——那样只是"沙"一声，不像喘息）
    if (breath > 0) {
      const n = Math.max(1, Math.floor(ctx.sampleRate * duration * 0.8));
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buf;
      const bf = ctx.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = f2; bf.Q.value = 2.5;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(peak * breath * 0.5, t0);
      bg.gain.exponentialRampToValueAtTime(0.001, t0 + duration * 0.8);
      src.connect(bf).connect(bg).connect(this._out(ctx));
      src.start(t0);
    }
  }

  // ==================== 弹道音效（v9.25 按弹种分色） ====================

  /** 枪弹：短促"哒"（默认，节流 60ms） */
  shoot() {
    if (!this._throttle('shoot', 60)) return;
    this._tone({ freq: 880, freqEnd: 220, type: 'square', duration: 0.07, volume: 0.25 });
  }

  /** 温压弹/燃油弹：低沉"噗"发射（炮弹感）→ v9.73c 枪声采样（0.45s 单发，无泵动上膛段——
   *  旧素材 "Shotgun long pump" 前 0.9s 里泵动咔嗒声被玩家当成"枪上膛"，非常混淆） */
  shootHeavy() {
    if (!this._throttle('shootHeavy', 120)) return;
    if (this._playSkillSfx('shotgun', { throttleMs: 120 })) return;
    this._tone({ freq: 180, freqEnd: 60, type: 'square', duration: 0.14, volume: 0.35 });
    this._noise({ duration: 0.08, volume: 0.15, filterFreq: 900 });
  }

  /** 干冰弹/冰系：清脆"叮"高频 → v9.71 sparkle 采样优先 */
  shootIce() {
    if (!this._throttle('shootIce', 100)) return;
    if (this._playSkillSfx('sparkle', { throttleMs: 100 })) return;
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
    if (this._playSkillSfx('boom', { throttleMs: 80 })) return;
    this._noise({ duration: 0.3, volume: 0.5, filterFreq: 600 });
    this._tone({ freq: 90, freqEnd: 30, type: 'sine', duration: 0.3, volume: 0.5 });
  }

  /**
   * 连锁爆炸（被动，v9.76）：击杀触发的连环小爆。
   * 此前复用 explode() → boom2.mp3 前 0.9s（泵动枪节奏，玩家："像枪上膛"），
   * 换专属采样 explosion.mp3 前 0.8s；音量 0.22 低于主动技能（连环叠加音不抢主动技能的戏）。
   * 事件源：GameState._onKill 的 chainboom 分支推 aoeImpact（不带 skill 字段）——GameScene 按此分流。
   */
  chainBoom() {
    if (!this._throttle('chainBoom', 110)) return;
    if (this._playSkillSfx('chainboom', { throttleMs: 110 })) return;
    // 合成兜底：闷爆（比 explode 更低更短）
    this._noise({ duration: 0.22, volume: 0.3, filterFreq: 400 });
    this._tone({ freq: 70, freqEnd: 26, type: 'sine', duration: 0.25, volume: 0.35 });
  }

  freeze() {
    if (this._playSkillSfx('sparkle', { throttleMs: 90 })) return;
    this._tone({ freq: 1800, freqEnd: 2600, type: 'sine', duration: 0.15, volume: 0.2 });
    this._tone({ freq: 2400, freqEnd: 3200, type: 'sine', duration: 0.12, volume: 0.15, delay: 0.05 });
  }

  lightning() {
    if (this._playSkillSfx('zap', { throttleMs: 90 })) return;
    this._noise({ duration: 0.08, volume: 0.3, filterFreq: 4000 });
    this._tone({ freq: 160, freqEnd: 60, type: 'sawtooth', duration: 0.15, volume: 0.3 });
  }

  laser() {
    if (!this._throttle('laser', 100)) return;
    if (this._playSkillSfx('laser', { throttleMs: 100 })) return;
    this._tone({ freq: 2200, freqEnd: 400, type: 'sawtooth', duration: 0.25, volume: 0.3 });
  }

  /** 旋风加农：风声呼啸（噪声扫频） */
  cyclone() {
    if (!this._throttle('cyclone', 150)) return;
    if (this._playSkillSfx('rocket', { throttleMs: 150 })) return;
    this._noise({ duration: 0.4, volume: 0.35, filterFreq: 1200 });
    this._tone({ freq: 300, freqEnd: 900, type: 'sine', duration: 0.35, volume: 0.15 });
  }

  /** 装甲车：引擎轰鸣。
   *  v9.73f 换真实采样（tank.mp3 "Very old war tank" 0.55~1.65s 引擎段）——v9.73e 的合成
   *  70Hz 低鸣在小扬声器上物理发不出（低于外放响应），玩家实测"合成音基本听不到"。 */
  vehicle() {
    if (!this._throttle('vehicle', 200)) return;
    if (this._playSkillSfx('tank', { throttleMs: 200 })) return;
    this._tone({ freq: 70, freqEnd: 45, type: 'square', duration: 0.5, volume: 0.4 });
    this._noise({ duration: 0.35, volume: 0.3, filterFreq: 500 });
  }

  /** 制导激光：锁定音+高能发射 */
  guided() {
    if (this._playSkillSfx('laser', { throttleMs: 120 })) return;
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
    if (this._playSkillSfx('zap', { throttleMs: 100 })) return;
    this._tone({ freq: 400, freqEnd: 1800, type: 'square', duration: 0.18, volume: 0.25 });
  }

  /** 压缩气刃（风系直线）：真实风声（v9.73f 换采样 wind.mp3 "Wind in the top of the mountain"——
   *  合成噪声扫频薄，采样山风主力段气势足） */
  airblade() {
    if (!this._throttle('airblade', 100)) return;
    if (this._playSkillSfx('windsfx', { throttleMs: 100 })) return;
    this._noise({ duration: 0.25, volume: 0.3, filterFreq: 1800 });
    this._tone({ freq: 900, freqEnd: 180, type: 'sine', duration: 0.22, volume: 0.15 });
  }

  /** 时空裂隙：能量裂隙「等离子蓄能-释放」（v9.73f 换真实采样 rift.mp3——
   *  v9.73e 的合成低鸣 150Hz 起步，小扬声器听不见；采样段峰值 0.89 响亮清晰） */
  rift() {
    if (this._playSkillSfx('riftsfx', { throttleMs: 150 })) return;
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
    // v9.70：主体原是 120→40Hz 正弦——离线峰值 2.67x hit 达标，但外放物理上发不出
    // 200Hz 以下（玩家："墙被攻击的声音太小"）。加中高频层：噪声提亮 + 高频点击，
    // 低频层保留给耳机/好的扬声器。
    this._tone({ freq: 120, freqEnd: 40, type: 'sine', duration: 0.25, volume: 0.5 });
    this._noise({ duration: 0.18, volume: 0.5, filterFreq: 1400 });
    this._tone({ freq: 320, freqEnd: 90, type: 'triangle', duration: 0.12, volume: 0.4 });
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

  // ==================== 战斗拟声（v9.61 合成 → v9.68 真实人声采样优先） ====================

  /**
   * v9.68 拟声素材（Mixkit 免费可商用 SFX License，允许游戏内使用不许 resale）：
   * zombie = "Exclamation of pain from a zombie"（受击，僵尸题材贴脸）
   * creature = "Creature cry of hurt"（击倒，怪物哀嚎）
   * man = "Man in pain"（先锋官挨打）
   * 预加载走 loadVoice（fetch+decode 缓存）；失败回退 _formant 合成（v9.61b 参数）。
   *
   * v9.69 按 RMS 校准是**错误口径**（玩家复测："敌人受伤、墙被攻击的声音太小"）：
   * zombie.mp3 长 1.7s，RMS 被前后静音段稀释；hit 是 40ms 能量集中的短脉冲——
   * 按峰值重算 v9.69 实际输出：enemyHurt ≈0.86x hit / enemyDown ≈0.41x / playerHurt ≈0.59x，
   * 全在基准之下。v9.70 改按**峰值**校准（工具实测：zombie peak 0.913 / creature 0.563 / man 0.375，
   * hit peak≈0.095）：zombie 0.16（≈1.5x）/ creature 0.14（≈0.9x 峰值但亮啸叫穿透力强）/
   * man 0.28（≈1.2x）。
   */
   static VOICE_SFX = {
    // 拟声（v9.70 峰值校准）。voiceGated: true = 归 🗣️ 人声开关管（是"人声"）；技能音不设=只归音效总开关
    enemyHurt: { url: '/voice/sfx/zombie.mp3', volume: 0.16, duck: false, voiceGated: true },
    enemyDown: { url: '/voice/sfx/creature.mp3', volume: 0.14, duck: false, voiceGated: true },
    playerHurt: { url: '/voice/sfx/man.mp3', volume: 0.28, duck: false, voiceGated: true },
    // 技能音（v9.71）：preview mp3 是多变体拼接，offset/maxDuration 截取最好的一段
    laser: { url: '/voice/sfx/laser3.mp3', volume: 0.35, duck: false, offset: 0, maxDuration: 1.2 },
    zap: { url: '/voice/sfx/zap2.mp3', volume: 0.3, duck: false, offset: 0, maxDuration: 0.45 },
    boom: { url: '/voice/sfx/boom2.mp3', volume: 0.3, duck: false, offset: 0, maxDuration: 0.9 },
    // v9.76 连锁爆炸（被动）专属：boom2 前 0.9s 实测是「小咔嗒→4 个分离爆点」的泵动枪节奏
    // （玩家："像枪上膛"），换 explosion.mp3 前 0.8s（离线包络验证：连续高能量真爆炸）。
    // 音量 0.22 低于主动技能爆炸（被动连环触发是叠加音，不能糊过主动技能的仪式音）。
    chainboom: { url: '/voice/sfx/explosion.mp3', volume: 0.22, duck: false, offset: 0, maxDuration: 0.8 },
    shotgun: { url: '/voice/sfx/shotgun.mp3', volume: 0.3, duck: false, offset: 0, maxDuration: 0.45 },
    rocket: { url: '/voice/sfx/rocket.mp3', volume: 0.25, duck: false, offset: 0, maxDuration: 1.2 },
    sparkle: { url: '/voice/sfx/sparkle.mp3', volume: 0.25, duck: false },
    // v9.73f 实测合成音在小扬声器上发不出（装甲车 70Hz/裂隙低鸣低于外放响应）→ 换真实采样
    tank: { url: '/voice/sfx/tank.mp3', volume: 0.3, duck: false, offset: 0.55, maxDuration: 1.1 },   // "Very old war tank" 引擎轰鸣段
    riftsfx: { url: '/voice/sfx/rift.mp3', volume: 0.3, duck: false, offset: 0.5, maxDuration: 1.8 }, // "Sci fi plasma gun power up" 能量释放段
    windsfx: { url: '/voice/sfx/wind.mp3', volume: 0.3, duck: false, offset: 0.1, maxDuration: 1.0 }, // "Wind in the top of the mountain" 风力主力段
  };

  _preloadVoiceSfx() {
    if (this._voiceSfxPreloaded || typeof fetch !== 'function') return;
    this._voiceSfxPreloaded = true;
    for (const cfg of Object.values(AudioSystem.VOICE_SFX)) this.loadVoice(`sfx:${cfg.url}`, cfg.url).catch(() => {});
  }

  /** v9.71 技能音采样入口：独立节流（sk_ 前缀不与拟声互抢窗口）。返回 false = 采样没播，
   *  调用方回退合成。技能音不受 🗣️ 管辖（cfg.voiceGated 未设 → ignoreVoicePref）。 */
  _playSkillSfx(key, { rate = 1, throttleMs = 80 } = {}) {
    if (!this._throttle(`sk_${key}`, throttleMs)) return true; // 节流中=已"处理"，不要回退合成（否则节流期会叠合成音）
    return this._playVoiceSfx(key, { rate });
  }

  /** 敌人受击：采样（真实"哎呦"）优先，未加载/失败回退合成（v9.61b 校准参数）
   *  （音高按体型微调 + 随机抖动；35% 概率不出声——受击是点缀不是节拍器） */
  enemyHurt(pitch = 1) {
    if (!this._throttle('enemyHurt', 150)) return;
    if (Math.random() < 0.35) return;
    if (this._playVoiceSfx('enemyHurt', { rate: Math.min(1.25, Math.max(0.72, pitch * 1.15)) })) return;
    const base = 150 * pitch * (0.9 + Math.random() * 0.2);
    this._formant({ base, end: base * 0.55, duration: 0.14, volume: 0.22 / Math.sqrt(pitch), f1: 780, f2: 1350 });
  }

  /** 敌人击倒：采样（怪物哀嚎）优先，回退合成 */
  enemyDown(pitch = 1) {
    if (!this._throttle('enemyDown', 160)) return;
    if (this._playVoiceSfx('enemyDown', { rate: pitch < 1 ? Math.max(0.75, pitch) : 1.05 })) return;
    const base = 115 * pitch * (0.92 + Math.random() * 0.16);
    this._formant({ base, end: base * 0.4, duration: 0.34, volume: 0.3 / Math.sqrt(pitch), f1: 620, f2: 1150, breath: 1.2 });
  }

  /** 先锋官挨打（城墙被撞/BOSS 远程）：采样（人声痛叫）优先，回退合成 */
  playerHurt() {
    if (!this._throttle('playerHurt', 500)) return;
    if (this._playVoiceSfx('playerHurt', { rate: 1 })) return;
    this._formant({ base: 190, end: 118, duration: 0.12, volume: 0.32, f1: 950, f2: 1700, breath: 0.4 });
  }

  /** v9.68 采样拟声：playVoice 已带开关门控 + BGM ducking（onended 配对释放）；
   *  返回 true=已播。rate 变调：普通怪略升调（短促），BOSS 降调（更低沉）。
   *  v9.71：voiceGated=false 的技能音不受 🗣️ 管辖（是音效不是人声），只受音效总开关。 */
  _playVoiceSfx(key, { rate = 1 } = {}) {
    const cfg = AudioSystem.VOICE_SFX[key];
    if (!cfg) return false;
    if (!cfg.voiceGated && !this.enabled) return false;
    this._preloadVoiceSfx();
    return !!this.playVoice(`sfx:${cfg.url}`, {
      volume: cfg.volume, rate, duck: cfg.duck,
      offset: cfg.offset, maxDuration: cfg.maxDuration,
      ignoreVoicePref: !cfg.voiceGated,
    });
  }

  // ==================== 人声采样（v9.61 过场旁白） ====================

  /** 人声总线（懒建）：独立 gain，便于单独调音量/整批停止 */
  _voiceBus(ctx) {
    if (!this._voiceGain) {
      this._voiceGain = ctx.createGain();
      this._voiceGain.gain.value = this.voiceVolume;
      this._voiceGain.connect(this._out(ctx));
    }
    return this._voiceGain;
  }

  /**
   * BGM ducking（v9.61 旁白 / v9.67 战斗拟声共用）。reason 标记来源（'narration'/'voice'），
   * 同源计数、异源不互相抢——旁白压着时拟声的 unduck 不会提前放开 BGM。
   */
  _duckBgm(on, reason = 'narration') {
    const src = this._duckSrcs ||= new Map();
    if (on) {
      const was = src.size > 0;
      src.set(reason, (src.get(reason) || 0) + 1);
      if (!was) this._applyBgmDuck(true);
    } else {
      const left = (src.get(reason) || 1) - 1;
      if (left <= 0) src.delete(reason); else src.set(reason, left);
      if (src.size === 0) this._applyBgmDuck(false);
    }
  }

  _applyBgmDuck(on) {
    this._bgmDucked = on;
    const bus = this._bgmGain;
    if (!bus || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(on ? this.musicVolume * 0.35 : this.musicVolume, t + (on ? 0.03 : 0.4));
    } catch { /* ctx 已关闭 */ }
  }

  /** 预加载一条人声（fetch → decodeAudioData 缓存；并发调用共享同一个 Promise） */
  loadVoice(key, url) {
    if (this._voiceCache.has(key)) return Promise.resolve(this._voiceCache.get(key));
    if (this._voiceLoading.has(key)) return this._voiceLoading.get(key);
    const ctx = this._ensure();
    if (!ctx || !url || typeof fetch !== 'function') return Promise.resolve(null);
    const p = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`voice ${key}: HTTP ${res.status}`);
      const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      const rec = { buffer, duration: buffer.duration };
      this._voiceCache.set(key, rec);
      return rec;
    })().finally(() => this._voiceLoading.delete(key));
    this._voiceLoading.set(key, p);
    return p;
  }

  /**
   * 播放已缓存的人声。并发上限 3：超了抢最旧的（一次 AOE 命中不能叠十几条人声）。
   * @param duck v9.68：是否压低 BGM。旁白长台词需要（true 默认）；战斗拟声短采样**不要**——
   *   拟声每 150ms 触发一次、采样长 1.7s，duck 计数永不归零，BGM 整场被按在 0.35（"背景音乐没了"）。
   * @param offset/maxDuration v9.71：截取播放。Mixkit preview mp3 常是"多变体拼接"（页面标 0:01
   *   实际 11s），战斗音效取最好的一段截短用——offset 起播、maxDuration 提前 stop（都按采样原始
   *   时长计，rate 变调后实际时长 = maxDuration/rate）。
   * @param ignoreVoicePref v9.71：技能音等非人声采样设 true——只受音效总开关，不受 🗣️。
   * @returns {{ key: string, duration: number, stop: () => void } | null}
   */
  playVoice(key, { volume = 1, rate = 1, duck = true, offset = 0, maxDuration = null, ignoreVoicePref = false } = {}) {
    if (!this.enabled || (!this.voiceEnabled && !ignoreVoicePref)) return null;
    const rec = this._voiceCache.get(key);
    if (!rec) return null;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return null;
    while (this._activeVoices.length >= 3) this._activeVoices[0].stop();

    const src = ctx.createBufferSource();
    src.buffer = rec.buffer;
    if (src.playbackRate) src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = volume * this.voiceVolume;
    src.connect(gain).connect(this._voiceBus(ctx));

    const dur = maxDuration ? Math.min(maxDuration, rec.duration) : rec.duration;
    const stopAt = offset + dur;
    const handle = {
      key, src, duck, duration: dur / rate,
      stop: () => {
        try { src.onended = null; src.stop(); } catch { /* 已结束 */ }
        this._releaseVoice(handle);
      },
    };
    src.onended = () => this._releaseVoice(handle);
    this._activeVoices.push(handle);
    if (duck) this._duckBgm(true);
    if (offset > 0) src.start(undefined, offset, dur); else src.start();
    return handle;
  }

  _releaseVoice(handle) {
    const i = this._activeVoices.indexOf(handle);
    if (i >= 0) this._activeVoices.splice(i, 1);
    if (handle.duck && !this._activeVoices.some(h => h.duck)) this._duckBgm(false);
  }

  /** 章节过场旁白：加载后播放；失败静默（无配音也要能看剧情） */
  async narrate(chapterId, url) {
    if (!this.enabled || !this.voiceEnabled || !url) return null;
    try {
      await this.loadVoice(`story:${chapterId}`, url);
      return this.playVoice(`story:${chapterId}`, { volume: 0.9 });
    } catch (e) {
      console.warn('[语音] 旁白加载失败:', e?.message || e);
      return null;
    }
  }

  /** 停掉全部人声并恢复 BGM（过场跳过/关闭时调用） */
  stopVoice() {
    for (const h of [...this._activeVoices]) h.stop();
    this._duckBgm(false);
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = !!on;
    writeVoicePref(this.voiceEnabled);
    if (!on) this.stopVoice();
  }

  /**
   * v9.73 分路音量设置：任意一路 0~1，实时作用于已存在的总线，并持久化。
   * sfx → 影响后续 _tone/_noise 合成音；voice → 人声总线（_voiceGain）+ 拟声合成；
   * music → BGM 总线（_bgmGain，ducking 恢复到 musicVolume 而非 1）+ 采样 BGM 源 gain。
   */
  setVolumes({ sfx, voice, music } = {}) {
    if (sfx != null) this.sfxVolume = Math.max(0, Math.min(1, sfx));
    if (voice != null) this.voiceVolume = Math.max(0, Math.min(1, voice));
    if (music != null) this.musicVolume = Math.max(0, Math.min(1, music));
    // 人声总线实时生效
    if (this._voiceGain) this._voiceGain.gain.value = this.voiceVolume;
    // BGM 总线实时生效（合成+采样同路）：base = ducked ? musicVolume×0.35 : musicVolume
    if (this._bgmGain && this.ctx) {
      try {
        const t = this.ctx.currentTime;
        const base = this._bgmDucked ? this.musicVolume * 0.35 : this.musicVolume;
        this._bgmGain.gain.cancelScheduledValues(t);
        this._bgmGain.gain.setValueAtTime(this._bgmGain.gain.value, t);
        this._bgmGain.gain.linearRampToValueAtTime(base, t + 0.1);
      } catch { /* ctx 已关闭 */ }
    }
    // 持久化
    try {
      (globalThis.localStorage ?? globalThis.window?.localStorage)?.setItem(
        VOL_PREF_KEY,
        JSON.stringify({ sfx: this.sfxVolume, voice: this.voiceVolume, music: this.musicVolume })
      );
    } catch { /* 隐私模式 */ }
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
   * v9.72 真实 BGM：主题 → Mixkit Music 免费可商用曲目（assets.mixkit.co/music/<id>/<id>.mp3）。
   * **key 必须是 BGM_MOODS 的值域**（menu/wild/void/fire/storm/city）——多余 key 永不命中、
   * 缺 key 静默走合成。命中则"合成垫底→采样交叉替换"（_startBgmTrack），失败合成继续。
   * 选曲（对齐主题情绪）：wild=Games Music(706) 明快 / void=Piano Horror(671) 阴森 /
   * fire=Daredevil(80) 急促 / storm=K.O.(1068) 强对抗 / city=Dark Shadows(64) 低沉 /
   * menu=Fright Night(871) 悬疑开场。volume 是采样源自身 gain（_bgmGain 归 ducking 管）。
   */
  static BGM_TRACKS = {
    menu: { url: '/voice/bgm/menu.mp3', volume: 0.4 },
    wild: { url: '/voice/bgm/wild.mp3', volume: 0.45 },
    void: { url: '/voice/bgm/poison.mp3', volume: 0.45 },
    fire: { url: '/voice/bgm/fire.mp3', volume: 0.45 },
    storm: { url: '/voice/bgm/storm.mp3', volume: 0.45 },
    city: { url: '/voice/bgm/ash.mp3', volume: 0.45 },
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
    this._bgmGain.gain.value = this.musicVolume;
    this._bgmGain.connect(this._out(ctx));
    // v9.72 真实 BGM 采样优先：合成主题先垫底（零静音窗口），采样到货交叉替换，失败合成继续
    const track = AudioSystem.BGM_TRACKS[themeKey];
    if (track) {
      this._startBgmTrack(themeKey, track);
      return;
    }
    this._scheduleBgm();
  }

  /**
   * v9.72 真实 BGM 加载。策略：**合成先垫底、采样到货交叉淡入替换**——mp3 有 3~5MB，
   * 首次加载要几秒，若"等加载再播"就是玩家刚抱怨过的"背景音乐没了"；所以合成主题立刻起，
   * loadVoice 到货后停合成层、无缝换采样；加载失败合成继续（catch 不需要回退动作）。
   */
  _startBgmTrack(themeKey, track) {
    const key = `bgm:${track.url}`;
    if (this._voiceCache.has(key)) {
      this._playBgmBuffer(this._voiceCache.get(key), track);
      return;
    }
    this._scheduleBgm();
    this.loadVoice(key, track.url)
      .then((rec) => {
        if (!this._bgmPlaying || this._bgmThemeKey !== themeKey) return; // 期间已切主题/停止
        this._swapSynthToTrack();
        this._playBgmBuffer(rec || this._voiceCache.get(key), track);
      })
      .catch(() => { /* 网络失败：合成主题已经在响，不需要动作 */ });
  }

  /** v9.72 采样替换合成：停掉合成调度 + 旧总线 0.6s 淡出断开（已排进去的长音跟着静音），
   *  重建新总线（保留当前 duck 状态）给采样源接。 */
  _swapSynthToTrack() {
    clearTimeout(this._bgmTimer);
    this._bgmTimer = null;
    const old = this._bgmGain;
    const ctx = this.ctx;
    if (old && ctx) {
      try {
        const t = ctx.currentTime;
        old.gain.cancelScheduledValues(t);
        old.gain.setValueAtTime(old.gain.value, t);
        old.gain.linearRampToValueAtTime(0, t + 0.6);
        setTimeout(() => { try { old.disconnect(); } catch { /* 已断开 */ } }, 700);
      } catch { /* ctx 已关闭 */ }
    }
    this._bgmGain = ctx.createGain();
    this._bgmGain.gain.value = this._bgmDucked ? this.musicVolume * 0.35 : this.musicVolume;
    this._bgmGain.connect(this._out(ctx));
  }

  /** v9.72 播放已解码的 BGM buffer：loop + 经 _bgmGain（ducking 跟合成 BGM 同路径）。
   *  src 前加独立 gain 承载 track.volume（曲目间响度平衡）——musicVolume 在 _bgmGain 上
   *  统一作用（合成/采样同路），不在这里重复乘（否则音量平方）。 */
  _playBgmBuffer(rec, track) {
    if (!this._bgmPlaying || !this.ctx) return;
    const ctx = this.ctx;
    this._bgmSrc = ctx.createBufferSource();
    this._bgmSrc.buffer = rec.buffer;
    this._bgmSrc.loop = true;
    const g = ctx.createGain();
    g.gain.value = (track && track.volume != null ? track.volume : 0.5);
    this._bgmSrc.connect(g);
    g.connect(this._bgmGain);
    this._bgmSrc.start();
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
    // v9.72：停掉采样 BGM 源
    if (this._bgmSrc) {
      try { this._bgmSrc.stop(); } catch { /* 已停止 */ }
      this._bgmSrc = null;
    }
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
    if (!on) {
      this.stopBgm();
      this.stopVoice(); // 人声也一起停（否则总开关关掉后旁白还在念）
    }
  }
}

/** 全局单例 */
export const audio = new AudioSystem();
