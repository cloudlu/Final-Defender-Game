/**
 * 充值兑换码生成（v7.10 原版 VIP 档位对齐）。
 *
 * 用法：
 *   node scripts/genCodes.js                      # 每档生成 5 个（默认）
 *   node scripts/genCodes.js --tier VIP3 --count 20   # 只生成 VIP3 档 20 个
 *   node scripts/genCodes.js --count 10           # 每档 10 个
 *   node scripts/genCodes.js --expires 2027-06-30 # 自定义过期日（默认 2027-12-31）
 *   node scripts/genCodes.js --list               # 只列出档位表，不生成
 *
 * 语义：vipExp = 累计充值元（VIP1=6 / VIP2=30 / ... / VIP12=12000）；amount = 附送钻石。
 * 加量模式：只新增码文件，**不覆盖/不触碰已有码**（已发出的码不会失效）。
 * 文件以无 BOM UTF-8 写入（CodeService 读文件时也剥 BOM，双保险）。
 */
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODES_DIR = path.join(__dirname, '..', 'src', 'data', 'codes');

/** 档位表：name → { vipExp 累计充值元, diamond 附送钻石 } */
export const TIERS = {
  VIP1:   { vipExp: 6,     diamond: 60 },
  VIP2:   { vipExp: 30,    diamond: 300 },
  VIP3:   { vipExp: 60,    diamond: 600 },
  VIP4:   { vipExp: 120,   diamond: 1200 },
  VIP5:   { vipExp: 200,   diamond: 2000 },
  VIP6:   { vipExp: 300,   diamond: 3000 },
  VIP8:   { vipExp: 1200,  diamond: 6000 },
  VIP12:  { vipExp: 12000, diamond: 12000 },
  DIA100:  { vipExp: 0, diamond: 100 },
  DIA500:  { vipExp: 0, diamond: 500 },
  DIA6480: { vipExp: 0, diamond: 6480 },
};

function parseArgs(argv) {
  const out = { tier: null, count: 5, expires: '2027-12-31T23:59:59Z', list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--tier') out.tier = argv[++i];
    else if (a === '--count') out.count = Math.max(1, Math.min(1000, parseInt(argv[++i], 10) || 5));
    else if (a === '--expires') out.expires = argv[++i];
  }
  return out;
}

/** 码格式：<档位>-<4位hex><序号末位>；碰撞概率极低，仍做存在性检查 */
async function uniqueCode(name, existing) {
  for (let tries = 0; tries < 20; tries++) {
    const code = `${name}-${crypto.randomBytes(2).toString('hex').toUpperCase()}${crypto.randomInt(0, 10)}`;
    if (!existing.has(code)) { existing.add(code); return code; }
  }
  throw new Error(`无法为 ${name} 生成唯一码（碰撞过多）`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.list) {
    console.log('可用档位（vipExp=累计充值元, diamond=附送钻石）：');
    for (const [name, t] of Object.entries(TIERS)) {
      console.log(`  ${name.padEnd(8)} vipExp=${String(t.vipExp).padStart(6)}  diamond=${String(t.diamond).padStart(6)}`);
    }
    return;
  }

  const tiers = args.tier
    ? (TIERS[args.tier] ? [[args.tier, TIERS[args.tier]]] : null)
    : Object.entries(TIERS);
  if (!tiers) {
    console.error(`未知档位 "${args.tier}"。可用：${Object.keys(TIERS).join(', ')}（或 --list 查看）`);
    process.exit(1);
  }

  await fs.mkdir(CODES_DIR, { recursive: true });
  const existing = new Set((await fs.readdir(CODES_DIR)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)));
  const before = existing.size;

  const generated = [];
  for (const [name, t] of tiers) {
    for (let i = 0; i < args.count; i++) {
      const code = await uniqueCode(name, existing);
      const data = {
        code,
        type: t.vipExp > 0 ? 'vip' : 'diamond',
        amount: t.diamond,
        vipExp: t.vipExp,
        used: false,
        usedBy: null,
        usedAt: null,
        expiresAt: args.expires,
        maxUses: 1,
      };
      // 显式无 BOM：Windows PowerShell 重定向/旧脚本曾留下 \uFEFF 导致 JSON.parse 失败
      await fs.writeFile(path.join(CODES_DIR, `${code}.json`), JSON.stringify(data, null, 2), { encoding: 'utf-8' });
      generated.push(code);
    }
  }

  console.log(`新增 ${generated.length} 个码（目录现有 ${before} → ${existing.size}）：`);
  for (const c of generated) console.log('  ' + c);
}

main().catch((e) => { console.error(e); process.exit(1); });
