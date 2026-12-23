import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AudioSystem } from './AudioSystem.js';

/** mock AudioContext：记录 createOscillator/createBufferSource 的调用与参数 */
function installCtx() {
  const tones = [];
  const ctx = {
    state: 'running', sampleRate: 8000, currentTime: 0,
    destination: {}, __gains: [],
    createOscillator() {
      const o = { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (t) => { (o.__connects ||= []).push(t); return t; }, start: () => o, stop: () => o };
      // 记录最终参数
      const rec = {};
      o.frequency.setValueAtTime = (f) => { rec.freq = f; };
      o.frequency.exponentialRampToValueAtTime = (f) => { rec.freqEnd = f; };
      Object.defineProperty(o, 'type', { set(v) { rec.type = v; }, get() { return rec.type; } });
      rec.__o = o;
      tones.push(rec);
      return o;
    },
    createGain() {
      const g = {
        gain: { value: 1, setValueAtTime(v) { g.__setTo = v; }, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime(v) { g.__rampTo = v; } },
        connects: [], disconnected: false,
        connect(t) { g.connects.push(t); return t; },
        disconnect() { g.disconnected = true; },
      };
      ctx.__gains.push(g);
      return g;
    },
    createBufferSource() {
      const s = {
        buffer: null, onended: null, started: false, stopped: false,
        playbackRate: { value: 1 },
        connect: (t) => t,
        start() { s.started = true; },
        stop() { s.stopped = true; },
      };
      tones.push({ noise: true, __o: s });
      return s;
    },
    createBuffer() { return { getChannelData: () => new Float32Array(100) }; },
    createBiquadFilter() { const f = { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect: (t) => { (f.__connects ||= []).push(t); return t; } }; return f; },
    decodeAudioData: async () => ({ duration: 2 }),
  };
  // v9.71 压缩器（真实浏览器都有；测试锁拓扑）：带参数记录，供拓扑断言
  ctx.createDynamicsCompressor = () => {
    const c = {
      threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 },
      connects: [], context: ctx,
      connect(t) { c.connects.push(t); return t; },
    };
    return c;
  };
  globalThis.window = globalThis.window || {};
  globalThis.window.AudioContext = function () { return ctx; };
  return { tones, ctx };
}

describe('AudioSystem 弹道音效分色（v9.25）', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }); installCtx(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shoot / shootHeavy / shootIce 音色各不相同（频率走向不同）', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.shoot(); const s = tones[0];
    a.shootHeavy(); const h = tones.find(t => t.freq === 180);
    a.shootIce(); const i = tones.find(t => t.freq === 2200);
    expect(s.freq).toBe(880);
    expect(s.freqEnd).toBeLessThan(s.freq);   // 枪弹：下滑
    expect(h).toBeTruthy(); expect(h.freqEnd).toBeLessThan(h.freq); // 炮弹：低频下滑
    expect(i).toBeTruthy(); expect(i.freqEnd).toBeGreaterThan(i.freq); // 冰弹：上滑
    expect(h.freq).toBeLessThan(s.freq);
  });

  it('6 种佣兵各有专属音色，互不相同', () => {
    const sig = {};
    for (const id of ['merc_flame', 'merc_shotgun', 'merc_mg', 'merc_sniper', 'merc_chrono', 'merc_arrow']) {
      const { tones } = installCtx();
      new AudioSystem().shootMerc(id);
      // 用首个 tone 的 (freq, type) 做签名（噪声单独计）
      const t = tones.find(x => !x.noise);
      sig[id] = t ? `${t.freq}_${t.type}` : 'noise';
    }
    const uniq = new Set(Object.values(sig));
    expect(uniq.size).toBeGreaterThanOrEqual(5); // 至少 5 种不同（flame 以噪声为主）
  });

  it('节流：同类音效 60ms 内只响一次', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.shoot(); a.shoot(); a.shoot();
    expect(tones.length).toBe(1);
    vi.advanceTimersByTime(70);
    a.shoot();
    expect(tones.length).toBe(2);
  });
});

describe('AudioSystem 章节主题 BGM（v9.25）', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }); installCtx(); });
  afterEach(() => { vi.useRealTimers(); });

  it('6 种主题定义完整；20 章全部映射到合法主题', () => {
    for (const [k, t] of Object.entries(AudioSystem.BGM_THEMES)) {
      expect(t.scale.length, k).toBeGreaterThanOrEqual(5);
      expect(t.bass.length, k).toBe(4);
      expect(t.arp.length, k).toBeGreaterThanOrEqual(4);
      expect(t.bpm, k).toBeGreaterThan(50);
      expect(['sine', 'triangle', 'sawtooth', 'square']).toContain(t.arpWave);
    }
    for (let ch = 1; ch <= 20; ch++) {
      expect(AudioSystem.BGM_THEMES[AudioSystem.BGM_MOODS[ch]], `第${ch}章`).toBeTruthy();
    }
    // 主题多样性：20 章用到的主题 ≥ 5 种
    expect(new Set(Object.values(AudioSystem.BGM_MOODS)).size).toBeGreaterThanOrEqual(5);
  });

  it('主题情绪与章节一致：熔岩章快、混沌章慢、新生章大调', () => {
    const T = AudioSystem.BGM_THEMES;
    expect(T.fire.bpm).toBeGreaterThan(T.wild.bpm);
    expect(T.void.bpm).toBeLessThan(T.wild.bpm);
    expect(T.city.scale[2]).toBe(4); // 大调第三音
    expect(T.wild.scale[2]).toBe(3); // 小调第三音
    expect(AudioSystem.BGM_MOODS[7]).toBe('fire');  // 熔岩隧道
    expect(AudioSystem.BGM_MOODS[13]).toBe('city'); // 新生
    expect(AudioSystem.BGM_MOODS[9]).toBe('void');  // 混沌裂隙
  });

  it('startBgm 按拍调度：每个 step 发出低音+琶音；同主题不重启', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.startBgm(7); // fire bpm 112 → beat ≈ 0.536s
    expect(a._bgmPlaying).toBe(true);
    expect(a._bgmThemeKey).toBe('fire');
    const n1 = tones.length;
    expect(n1).toBeGreaterThanOrEqual(2); // 低音 + 琶音（+ 回声）
    // 推进一拍：再次调度
    vi.advanceTimersByTime(540);
    expect(tones.length).toBeGreaterThan(n1);
    // 同主题再调：不重置 step
    const step = a._bgmStep;
    a.startBgm(7);
    expect(a._bgmStep).toBe(step);
    // 不同章节主题：重启
    vi.advanceTimersByTime(540);
    a.startBgm(13);
    expect(a._bgmThemeKey).toBe('city');
    expect(a._bgmStep).toBeLessThanOrEqual(1);
  });

  it('BOSS 层叠加鼓点（低音鼓 + 军噪）；狂暴再加速', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.startBgm(1); // wild bpm 84 → beat ≈ 0.714s
    vi.advanceTimersByTime(720);
    const noisesNormal = tones.filter(t => t.noise).length;
    a.setBgmBoss(true);
    vi.advanceTimersByTime(720 * 4); // 4 拍：含 2 个奇数拍（snare）
    const kicks = tones.filter(t => t.freq === 70);
    expect(kicks.length).toBeGreaterThanOrEqual(4); // 每拍一个 kick
    const snareFilter = tones.filter(t => t.noise); // snare(滤波 2500) 区分于 hi-hat(8000)
    expect(snareFilter.length).toBeGreaterThanOrEqual(2); // 4 拍内至少 2 个奇数拍 snare
    // 狂暴：拍长变短（bpm×1.25×1.1）
    a.setBgmRage(true);
    const before = tones.length;
    vi.advanceTimersByTime(520); // < 0.714 正常拍长，但 > 狂暴拍长(0.52)
    expect(tones.length).toBeGreaterThan(before); // 已推进到下一拍
  });

  it('setBgmBoss(false) 同时关闭狂暴层；stopBgm 停止调度', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.startBgm(1);
    a.setBgmBoss(true); a.setBgmRage(true);
    a.setBgmBoss(false);
    expect(a._bgmRage).toBe(false);
    a.stopBgm();
    const n = tones.length;
    vi.advanceTimersByTime(3000);
    expect(tones.length).toBe(n);
    expect(a._bgmPlaying).toBe(false);
  });

  it('未传章节 = 菜单主题（最慢）', () => {
    const a = new AudioSystem();
    installCtx();
    a.startBgm();
    expect(a._bgmThemeKey).toBe('menu');
    expect(AudioSystem.BGM_THEMES.menu.bpm).toBeLessThanOrEqual(60);
  });

  it('disabled 时 startBgm 不启动', () => {
    const a = new AudioSystem();
    a.enabled = false;
    installCtx();
    a.startBgm(1);
    expect(a._bgmPlaying).toBeUndefined();
  });

  // ---- v9.50b：BGM 独立总线——stopBgm 整批淡出（含已排进去的长音），不再"结算页 BGM 继续循环" ----
  it('BGM 音符全部经过 _bgmGain 总线；BGM 与音效都汇入压缩器总线（v9.71）', () => {
    const { ctx } = installCtx();
    const a = new AudioSystem();
    a.unlock();
    const comp = a._masterBus;
    a.startBgm(1);
    const bus = a._bgmGain;
    expect(bus).toBeTruthy();
    expect(bus.connects).toContain(comp); // BGM 总线 → 压缩器
    const bgmGains = ctx.__gains.filter(g => g !== bus && g.connects.includes(bus));
    expect(bgmGains.length).toBeGreaterThan(0); // 至少低音/琶音走了总线
    a.stopBgm();
    a.shoot(); // 音效：不走 BGM 总线，但同样汇入压缩器
    const sfxGains = ctx.__gains.filter(g => g !== bus && !g.connects.includes(bus));
    expect(sfxGains.length).toBeGreaterThan(0);
    expect(sfxGains.every(g => g.connects.includes(comp))).toBe(true);
  });

  it('stopBgm：总线 0.25s 线性淡出到 0 并断开；再 startBgm 建新总线', () => {
    installCtx();
    const a = new AudioSystem();
    a.startBgm(1);
    const bus1 = a._bgmGain;
    a.stopBgm();
    expect(bus1.__rampTo).toBe(0);
    expect(bus1.disconnected).toBe(false); // 淡出期间还连着
    vi.advanceTimersByTime(500);
    expect(bus1.disconnected).toBe(true);  // 淡出后断开
    expect(a._bgmGain).toBeNull();
    a.startBgm(2);
    expect(a._bgmGain).not.toBe(bus1);
    expect(a._bgmPlaying).toBe(true);
  });

  it('stopBgm 幂等：未启动时调用不炸', () => {
    installCtx();
    const a = new AudioSystem();
    expect(() => a.stopBgm()).not.toThrow();
  });
});

describe('AudioSystem 人声与旁白（v9.61）', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }); installCtx(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete globalThis.window?.localStorage; });
  it('旁白走人声总线；播放时 BGM 压到 0.35，停止后恢复', () => {
    const { ctx } = installCtx();
    const a = new AudioSystem();
    a.startBgm(1);
    a._voiceCache.set('story:1', { buffer: {}, duration: 9 });
    const h = a.playVoice('story:1', { volume: 0.9 });
    expect(h.duration).toBe(9);
    expect(a._voiceGain.connects).toContain(a._masterBus); // 人声有独立总线 → 汇入压缩器（v9.71）
    expect(a._bgmGain.__rampTo).toBe(0.35);                    // 压低 BGM，别盖住台词
    h.stop();
    expect(a._bgmGain.__rampTo).toBe(1);
    expect(a._activeVoices.length).toBe(0);
  });

  it('并发上限 3：第 4 条抢掉最旧的（AOE 命中不会叠成一片）', () => {
    installCtx();
    const a = new AudioSystem();
    a._voiceCache.set('k', { buffer: {}, duration: 5 });
    const hs = [1, 2, 3, 4].map(() => a.playVoice('k'));
    expect(a._activeVoices.length).toBe(3);
    expect(hs[0].src.stopped).toBe(true);
    expect(a._activeVoices.includes(hs[0])).toBe(false);
  });

  it('语音开关关闭：返回 null；正在播的立即停（总开关也停人声）', () => {
    installCtx();
    const a = new AudioSystem();
    a._voiceCache.set('k', { buffer: {}, duration: 5 });
    const h = a.playVoice('k');
    expect(h).toBeTruthy();
    a.setVoiceEnabled(false);
    expect(a._activeVoices.length).toBe(0);
    expect(a.playVoice('k')).toBeNull();
    a.setVoiceEnabled(true);
    a.playVoice('k');
    a.setEnabled(false);
    expect(a._activeVoices.length).toBe(0);
  });

  it('语音开关持久化到 localStorage（纯听觉偏好，不进存档）', () => {
    installCtx();
    const store = {};
    globalThis.window.localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = v; },
    };
    const a = new AudioSystem();
    expect(a.voiceEnabled).toBe(true); // 默认开
    a.setVoiceEnabled(false);
    expect(store.lastline_voice).toBe('0');
    expect(new AudioSystem().voiceEnabled).toBe(false); // 重开游戏仍然关
  });

  it('narrate 首次 fetch 并解码，第二次命中缓存；加载失败静默返回 null', async () => {
    installCtx();
    const a = new AudioSystem();
    const f = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    vi.stubGlobal('fetch', f);
    const h = await a.narrate(3, '/voice/story/ch03.mp3');
    expect(h.key).toBe('story:3');
    expect(f).toHaveBeenCalledTimes(1);
    await a.narrate(3, '/voice/story/ch03.mp3');
    expect(f).toHaveBeenCalledTimes(1); // 缓存命中不重复下载

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await a.narrate(4, '/voice/story/nope.mp3')).toBeNull(); // 无配音也要能看剧情
    warn.mockRestore();
  });

  it('受击/击倒拟声有节流（150/160ms）+ 受击 35% 随机省略，音高按体型下调', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    // 每次拟声 = 锯齿波 + 喉咙正弦 = 2 个振荡器；只数锯齿波
    const gruntCount = () => tones.filter(t => !t.noise && t.__o && t.__o.type === 'sawtooth').length;

    a.enemyHurt(); a.enemyHurt(); a.enemyHurt(); // 连发三次：150ms 内只可能响一次
    expect(gruntCount()).toBeLessThanOrEqual(1);
    vi.advanceTimersByTime(160);
    a.enemyHurt();
    expect(gruntCount()).toBeLessThanOrEqual(2);

    const before = gruntCount();
    a.enemyDown(); a.enemyDown();
    expect(gruntCount()).toBe(before + 1); // 击倒无随机省略：必响，但 160ms 内只一次
    vi.advanceTimersByTime(200);
    a.enemyDown(0.55);
    expect(gruntCount()).toBe(before + 2);

    const freqs = tones.filter(t => !t.noise).map(t => t.freq);
    expect(Math.min(...freqs)).toBeLessThanOrEqual(70); // BOSS 体型基频明显更低
  });

  it('enemyHurt 随机省略：Math.random < 0.35 时不出声（受击是点缀）', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    const rnd = vi.spyOn(Math, 'random');
    const anyOsc = () => tones.filter(t => !t.noise).length;
    rnd.mockReturnValue(0.1); // < 0.35 → 省略
    a.enemyHurt();
    expect(anyOsc()).toBe(0);
    vi.advanceTimersByTime(200);
    rnd.mockReturnValue(0.9); // ≥ 0.35 → 出声
    a.enemyHurt();
    expect(anyOsc()).toBe(2); // 锯齿 + 喉咙
  });

  // v9.61 玩家："敌人受击/击倒/先锋官挨打声音听不到"——首版两个带通**串联**（bp1→bp2），通带不重叠，
  // 第二个滤波器在第一个的阻带里工作，离线渲染峰值只有 hit() 的 0.18 倍。锁拓扑：源必须分别接进每个带通（并联），
  // 带通输出汇到同一个包络节点；且带通路径必须带 FORMANT_GAIN 校准（带通输出远小于裸振荡器）。
  // v9.68 真实人声采样（Mixkit 免费可商用）：采样已缓存时拟声走 playVoice，不走合成
  it('拟声采样优先：缓存命中时 enemyHurt 走 playVoice（无锯齿波合成），开关关/未加载走合成兜底', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    const cfg = AudioSystem.VOICE_SFX.enemyHurt;
    const key = `sfx:${cfg.url}`;
    // 采样命中：播采样（_activeVoices +1），不创建合成振荡器，且**不压 BGM**（v9.69：
    // 拟声每 150ms 触发、采样长 1.7s，duck 计数永不归零 = BGM 整场被按 0.35"背景音乐没了"）
    a._voiceCache.set(key, { buffer: {}, duration: 0.6 });
    vi.spyOn(Math, 'random').mockReturnValue(0.9); // 绕过 35% 省略
    a.enemyHurt();
    expect(a._activeVoices.length).toBe(1);
    expect(a._activeVoices[0].duck).toBe(false);
    expect(tones.filter(t => !t.noise).length).toBe(0); // 无锯齿波 = 没走合成
    // 采样未加载：回退合成（2 个振荡器）
    a._voiceCache.delete(key);
    vi.advanceTimersByTime(200);
    a.enemyHurt();
    expect(tones.filter(t => !t.noise).length).toBe(2);
  });

  it('_formant 共振峰必须并联相加（串联 = 近乎静音），且带增益校准', () => {
    const { ctx, tones } = installCtx();
    const filters = [];
    const origFilter = ctx.createBiquadFilter;
    ctx.createBiquadFilter = () => { const f = origFilter(); filters.push(f); return f; };
    const a = new AudioSystem();
    vi.spyOn(Math, 'random').mockReturnValue(0.9); // 绕过 35% 随机省略
    a.enemyHurt();
    // v9.67b 带通 Q 5/7 → 3.2/4.5（通带加宽补能量）：过滤条件放宽到 ≥3，仍要求两个不同 Q（=两个独立共振峰）
    const bps = filters.filter(f => f.type === 'bandpass' && f.Q.value >= 3);
    expect(bps.length).toBe(2);
    // 源锯齿波分别连到两个带通（并联），而不是 bp1 → bp2 串联
    const saw = tones.map(t => t.__o).find(o => o && o.type === 'sawtooth');
    expect(saw).toBeTruthy();
    expect(saw.__connects).toContain(bps[0]);
    expect(saw.__connects).toContain(bps[1]);
    // 两个带通之间不得直连
    expect(bps[0].__connects).not.toContain(bps[1]);
    expect(bps[1].__connects).not.toContain(bps[0]);
    // 带通各自的增益节点输出汇到同一个 gain（包络）——用 ctx.__gains 的 connects 判
    const g1 = bps[0].__connects[0], g2 = bps[1].__connects[0];
    const shared = g1.connects.find(g => g2.connects.includes(g));
    expect(shared).toBeTruthy();
    // 增益校准存在且 > 1（否则 volume 口径与 _tone 对不上，触发但听不见）
    expect(AudioSystem.FORMANT_GAIN).toBeGreaterThan(1);
  });

  // v9.67 玩家："人声开关没有用？听不到声音"——两个根因各锁一条
  it('voiceEnabled=false 时拟声完全静音（此前只查 enabled，🗣️ 开关对战斗拟声无效）', () => {
    const { tones } = installCtx();
    const a = new AudioSystem();
    a.setVoiceEnabled(false);
    vi.spyOn(Math, 'random').mockReturnValue(0.9); // 绕过 35% 随机省略
    a.enemyHurt();
    a.enemyDown();
    a.playerHurt();
    // 拟声 = 锯齿波 + 喉咙正弦；被 voiceEnabled 拦下则一个振荡器都不创建
    const oscs = tones.filter(t => !t.noise);
    expect(oscs.length).toBe(0);
    // 开关恢复后同样的调用能出声（排除"开关本身坏了"的假阳性）
    a.setVoiceEnabled(true);
    vi.advanceTimersByTime(200); // 跨过 enemyHurt 150ms 节流窗口
    a.enemyHurt();
    expect(tones.filter(t => !t.noise).length).toBe(2);
  });

  it('拟声不压 BGM（v9.69：duck 计数永不归零 = BGM 整场被按 0.35）；旁白照压', () => {
    const { ctx } = installCtx();
    const a = new AudioSystem();
    a.startBgm(1);
    vi.spyOn(Math, 'random').mockReturnValue(0.9); // 绕过 35% 省略
    // 采样拟声：duck:false → BGM 不动
    const key = `sfx:${AudioSystem.VOICE_SFX.enemyHurt.url}`;
    a._voiceCache.set(key, { buffer: {}, duration: 0.6 });
    a.enemyHurt();
    expect(a._bgmDucked).toBe(false);
    expect(a._activeVoices[0].duck).toBe(false);
    // 合成兜底同样不压（v9.67 那版 ducking 已随根因移除）
    a._voiceCache.delete(key);
    vi.advanceTimersByTime(200);
    a.enemyHurt();
    expect(a._bgmDucked).toBe(false);
    // 旁白对照：duck 默认 true，播放时压到 0.35
    a._voiceCache.set('story:1', { buffer: {}, duration: 9 });
    a.playVoice('story:1', { volume: 0.9 });
    expect(a._bgmGain.__rampTo).toBe(0.35);
  });

  // v9.71 主总线压缩器：全层输出经压缩器再出 destination（防多层峰值叠加削波糊掉 BGM/技能声）
  it('压缩器总线：_tone/_noise/拟声采样/BGM 全部经 _masterBus，参数为战斗混音配置', () => {
    const { ctx } = installCtx();
    const a = new AudioSystem();
    a.unlock();
    const comp = a._masterBus;
    expect(comp).toBeTruthy();
    expect(comp.connects).toContain(ctx.destination); // 压缩器 → destination
    expect(comp.threshold.value).toBe(-12);
    expect(comp.ratio.value).toBe(6);
    expect(comp.attack.value).toBe(0.003);
    // 音效（_tone）→ 压缩器
    const { tones } = { tones: [] };
    a.shoot();
    const g = ctx.__gains[ctx.__gains.length - 1];
    expect(g.connects).toContain(comp);
    // BGM → 压缩器
    a.startBgm(1);
    expect(a._bgmGain.connects).toContain(comp);
    // 拟声采样 → 人声总线 → 压缩器
    const key = `sfx:${AudioSystem.VOICE_SFX.enemyHurt.url}`;
    a._voiceCache.set(key, { buffer: {}, duration: 0.6 });
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    a.enemyHurt();
    expect(a._voiceGain.connects).toContain(comp);
  });
});describe('AudioSystem 真实 BGM（v9.72）', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }); installCtx(); });
  afterEach(() => { vi.useRealTimers(); });

  it('BGM_TRACKS key 与 BGM_MOODS 值域严格对齐（多余 key 永不命中=死表项，缺 key=静默走合成）', () => {
    const moods = new Set(['menu', ...Object.values(AudioSystem.BGM_MOODS)]);
    for (const k of Object.keys(AudioSystem.BGM_TRACKS)) {
      expect(moods.has(k), `多余 key: ${k}`).toBe(true);
    }
    // 值域（menu + 5 主题）每项都有曲目且字段合法
    for (const k of moods) {
      const t = AudioSystem.BGM_TRACKS[k];
      expect(t, `缺 key: ${k}`).toBeTruthy();
      expect(t.url).toMatch(/^\/voice\/bgm\//);
      expect(t.volume).toBeGreaterThan(0);
      expect(t.volume).toBeLessThanOrEqual(1);
    }
  });

  it('startBgm：缓存命中时采样同步起播（loop）；无缓存时合成垫底、采样到货后停合成换采样', async () => {
    vi.useRealTimers();
    const a1 = new AudioSystem();
    const key = `bgm:${AudioSystem.BGM_TRACKS.wild.url}`;
    a1._voiceCache.set(key, { buffer: { duration: 118 }, duration: 118 });
    a1.unlock();
    a1.startBgm(1); // wild，缓存命中 → 同步起采样
    expect(a1._bgmSrc).toBeTruthy();
    expect(a1._bgmSrc.loop).toBe(true);
    expect(a1._bgmSrc.started).toBe(true);

    // 无缓存：合成垫底 → loadVoice resolve 后换采样
    const a2 = new AudioSystem();
    vi.spyOn(a2, 'loadVoice').mockResolvedValue({ buffer: { duration: 118 }, duration: 118 });
    a2.unlock();
    a2.startBgm(1);
    expect(a2._bgmSrc).toBeFalsy();          // 垫底阶段无采样源
    expect(a2._bgmTimer).toBeTruthy();       // 合成调度在跑
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(a2._bgmSrc).toBeTruthy();          // 采样源已起
    expect(a2._bgmSrc.loop).toBe(true);
    expect(a2._bgmTimer).toBeNull();          // 合成调度已停（_swapSynthToTrack 清了）
  });

  it('startBgm：采样加载失败 → 合成垫底继续响（无采样源、合成调度仍在）', async () => {
    vi.useRealTimers();
    const a = new AudioSystem();
    vi.spyOn(a, 'loadVoice').mockRejectedValue(new Error('network down'));
    a.unlock();
    a.startBgm(4); // fire
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(a._bgmPlaying).toBe(true);
    expect(a._bgmSrc).toBeFalsy();
    expect(a._bgmTimer).toBeTruthy(); // 合成还在跑
  });

  it('stopBgm：停采样源 + 清主题 key（采样路径）', async () => {
    vi.useRealTimers();
    const a = new AudioSystem();
    const key = `bgm:${AudioSystem.BGM_TRACKS.wild.url}`;
    a._voiceCache.set(key, { buffer: { duration: 118 }, duration: 118 });
    a.unlock();
    a.startBgm(1);
    const src = a._bgmSrc;
    expect(src).toBeTruthy();
    a.stopBgm();
    expect(src.stopped).toBe(true); // 闭包引用：stopBgm 内 src.stop() 已调
    expect(a._bgmThemeKey).toBeNull();
  });
});
describe('AudioSystem 分路音量 + 开关分界（v9.73）', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }); installCtx(); });
  afterEach(() => { vi.useRealTimers(); });

  it('🗣️ 关（voiceEnabled=false）：拟声采样被拦，技能采样照播（ignoreVoicePref）', () => {
    const a = new AudioSystem();
    a.unlock();
    a.setVoiceEnabled(false);
    const hurtKey = `sfx:${AudioSystem.VOICE_SFX.enemyHurt.url}`;
    a._voiceCache.set(hurtKey, { buffer: {}, duration: 0.6 });
    expect(a._playVoiceSfx('enemyHurt', {})).toBe(false);
    const laserKey = `sfx:${AudioSystem.VOICE_SFX.laser.url}`;
    a._voiceCache.set(laserKey, { buffer: {}, duration: 1.2 });
    expect(a._playVoiceSfx('laser', {})).toBe(true);
  });

  it('setVolumes：越界夹紧 0~1；人声总线实时跟随；合成音效 gain 乘 sfxVolume', () => {
    const a = new AudioSystem();
    a.unlock();
    a.setVolumes({ sfx: 2, voice: -1 }); // 越界夹紧
    expect(a.sfxVolume).toBe(1);
    expect(a.voiceVolume).toBe(0);
    a.setVolumes({ voice: 0.6 });
    a._voiceBus(a.ctx);
    expect(a._voiceGain.gain.value).toBe(0.6);
    // 合成音效走 sfxVolume：直接调 _tone（绕开 hit 的节流），其 gain.value 已乘 sfxVolume
    a.setVolumes({ sfx: 0.5 });
    const ctx = a.ctx;
    const before = ctx.__gains.length;
    a._tone({ freq: 200, type: 'triangle', duration: 0.06, volume: 0.3 });
    expect(ctx.__gains.length).toBeGreaterThan(before);
    const g = ctx.__gains[before]; // 第一个新建的 gain 是 _tone 的包络（_out 主总线在它之后惰性创建）
    expect(g.__setTo).toBeCloseTo(0.3 * 0.35 * 0.5); // mock 把 setValueAtTime 记在节点顶层：tone.volume × this.volume × sfxVolume
  });

  it('音量持久化：setVolumes 写入，构造器从同一存储读回（stub localStorage）', () => {
    const store = {};
    globalThis.window = globalThis.window || {};
    globalThis.window.localStorage = {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => { store[k] = String(v); },
    };
    const a1 = new AudioSystem();
    a1.unlock();
    a1.setVolumes({ sfx: 0.3, voice: 0.5, music: 0.8 });
    const a2 = new AudioSystem();
    expect(a2.sfxVolume).toBe(0.3);
    expect(a2.voiceVolume).toBe(0.5);
    expect(a2.musicVolume).toBe(0.8);
    delete globalThis.window.localStorage;
  });

  it('BGM ducking：_bgmDucked 状态翻转 + setVolumes 后 _bgmGain 初值 = musicVolume', () => {
    const a = new AudioSystem();
    a.unlock();
    a.startBgm(1);
    expect(a._bgmGain.gain.value).toBe(a.musicVolume); // musicVolume 默认 1
    a.setVolumes({ music: 0.4 });
    expect(a.musicVolume).toBe(0.4);
    a._duckBgm(true, 't');
    expect(a._bgmDucked).toBe(true);
    a._duckBgm(false, 't');
    expect(a._bgmDucked).toBe(false);
  });
});
