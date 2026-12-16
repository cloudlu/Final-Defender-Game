// 章节过场旁白生成器（v9.61）
// 用法：node client/tools/gen-voice.mjs [--force]
// 依赖：python -m pip install edge-tts（本机临时 venv 亦可，用 TTS_PYTHON 指定解释器）
// 产物：client/public/voice/story/chNN.mp3 + client/src/data/storyVoice.json（时长清单）
// 说明：走 Microsoft Edge 在线神经语音，仅供 demo/内部使用；商用需换成有授权的 TTS 或真人录音，
//       届时只改本脚本的 voice/synth，运行时接口（AudioSystem.narrate）不用动。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'voice', 'story');
const MANIFEST = path.join(ROOT, 'src', 'data', 'storyVoice.json');
const VOICE = process.env.TTS_VOICE || 'zh-CN-YunjianNeural';
const RATE = process.env.TTS_RATE || '-4%';
const PYTHON = process.env.TTS_PYTHON || 'python';
const force = process.argv.includes('--force');

const chapters = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'chapters.json'), 'utf8')).chapters;

/** 去掉【标题】前缀——标题已经显示在屏幕上，不要念出来 */
const stripTitle = (s) => (s || '').replace(/^【.+?】\s*/, '');

/**
 * mp3 真实时长（秒）：逐帧累加。支持 MPEG-1/2/2.5 Layer III（Edge TTS 输出 24kHz 单声道 = MPEG-2）。
 * 为什么不用 VTT 字幕的末尾时间：实测第 1 章 VTT 末 cue 7.06s，浏览器 decodeAudioData 得 9.62s——
 * 差 2.5s 尾部静音，打字按 7.06s 排会让文字先于声音结束。
 */
const MP3_BITRATES = { // kbps，index = 帧头 4 bit
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
};
const MP3_SAMPLE_RATES = { v1: [44100, 48000, 32000, 0], v2: [22050, 24000, 16000, 0], v25: [11025, 12000, 8000, 0] };

function mp3Duration(buf) {
  let i = 0;
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'ID3') {
    i = 10 + (((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f));
  }
  let frames = 0, sr = 0, spf = 0;
  while (i < buf.length - 4) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) { i++; continue; }
    const verBits = (buf[i + 1] >> 3) & 3;
    if (verBits === 1 || ((buf[i + 1] >> 1) & 3) !== 1) { i++; continue; } // 保留版本 / 非 Layer III
    const ver = verBits === 3 ? 'v1' : verBits === 2 ? 'v2' : 'v25';
    const brIdx = (buf[i + 2] >> 4) & 15, srIdx = (buf[i + 2] >> 2) & 3, pad = (buf[i + 2] >> 1) & 1;
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) { i++; continue; }
    sr = MP3_SAMPLE_RATES[ver][srIdx];
    spf = ver === 'v1' ? 1152 : 576;
    frames++;
    i += Math.floor((ver === 'v1' ? 144 : 72) * MP3_BITRATES[ver][brIdx] * 1000 / sr) + pad;
  }
  return sr ? Math.round((frames * spf / sr) * 100) / 100 : 0;
}

function run(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(PYTHON, ['-m', 'edge_tts', ...args], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`edge-tts 退出码 ${code}: ${err.slice(0, 300)}`))));
  });
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = {
  _doc: '章节过场旁白（v9.61）。由 client/tools/gen-voice.mjs 生成；文件在 client/public/voice/story/。改文案后重跑脚本即可。',
  voice: VOICE,
  chapters: {},
};

for (const c of chapters) {
  const name = `ch${String(c.id).padStart(2, '0')}`;
  const mp3 = path.join(OUT_DIR, `${name}.mp3`);
  const text = stripTitle(c.story);
  if (force || !fs.existsSync(mp3)) {
    // 字幕只是副产物（时长改从 mp3 帧头解析），写进系统临时目录，不进 public/——否则 vite build 会把它一起拷进 dist
    const vtt = path.join(os.tmpdir(), `lastline-voice-${name}.vtt`);
    await run(['--voice', VOICE, `--rate=${RATE}`, '--text', text, '--write-media', mp3, '--write-subtitles', vtt]);
    fs.rmSync(vtt, { force: true });
    process.stdout.write(`✓ ${name} (${[...text].length} 字)\n`);
  }
  const mp3Bytes = fs.readFileSync(mp3);
  const duration = mp3Duration(mp3Bytes);
  if (!duration) throw new Error(`${name}: mp3 时长解析失败（不是合法 MPEG Layer III？）`);
  manifest.chapters[c.id] = {
    file: `/voice/story/${name}.mp3`,
    duration,
    chars: [...text].length,
  };
}

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
const total = Object.values(manifest.chapters).reduce((a, e) => a + fs.statSync(path.join(ROOT, 'public', e.file)).size, 0);
process.stdout.write(`\n成功 ${Object.keys(manifest.chapters).length} 章，合计 ${(total / 1024).toFixed(0)} KB → ${path.relative(ROOT, MANIFEST)}\n`);
