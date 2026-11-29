import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODES_DIR = path.join(__dirname, '..', 'data', 'codes');

export class CodeService {
  /** playerId 统一规范为字符串：redeem 写入与 history 查询必须同类型，否则 === 静默失配 */
  static _normPlayerId(playerId) {
    if (playerId === null || playerId === undefined || playerId === '') return null;
    return String(playerId).trim();
  }

  async redeem(code, playerId) {
    playerId = CodeService._normPlayerId(playerId);
    if (!playerId) throw new Error('Missing playerId');
    // 防路径穿越：码只允许字母数字与连字符
    if (typeof code !== 'string' || !/^[A-Za-z0-9-]+$/.test(code)) throw new Error('Invalid code');
    const filePath = path.join(CODES_DIR, `${code}.json`);
    let codeData;
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      // Windows PowerShell 生成的码文件带 UTF-8 BOM（\uFEFF），JSON.parse 会直接失败 → 全部报 Invalid code
      codeData = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('Invalid code');
      throw new Error(`Code file corrupted: ${code}`); // 区分：文件在但坏了
    }

    if (codeData.used && codeData.maxUses <= 1) {
      throw new Error('Code already used');
    }
    if (codeData.expiresAt && new Date(codeData.expiresAt) < new Date()) {
      throw new Error('Code expired');
    }

    codeData.used = true;
    codeData.usedBy = playerId;
    codeData.usedAt = new Date().toISOString();
    await fs.mkdir(CODES_DIR, { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(codeData, null, 2), { encoding: 'utf-8' }); // 无 BOM

    return {
      success: true,
      type: codeData.type,
      amount: codeData.amount,
      vipExp: codeData.vipExp || 0,
    };
  }

  async getHistory(playerId) {
    playerId = CodeService._normPlayerId(playerId);
    if (!playerId) return [];
    try {
      const files = await fs.readdir(CODES_DIR);
      const history = [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const raw = await fs.readFile(path.join(CODES_DIR, f), 'utf-8');
          const data = JSON.parse(raw.replace(/^\uFEFF/, '')); // 同 redeem：容忍 BOM
          if (data.usedBy != null && String(data.usedBy) === playerId) { // 容忍历史数字型 usedBy
            history.push({ code: data.code, type: data.type, amount: data.amount, usedAt: data.usedAt });
          }
        } catch { /* 单个损坏文件跳过，不影响其他记录 */ }
      }
      return history.sort((a, b) => (b.usedAt || '').localeCompare(a.usedAt || ''));
    } catch {
      return [];
    }
  }
}
