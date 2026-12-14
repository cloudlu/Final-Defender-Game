import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// v9.38：数据目录可由 LASTLINE_DATA_DIR 覆盖（测试隔离 / 多实例部署）；默认 src/data
const VIP_DIR = process.env.LASTLINE_DATA_DIR
  ? path.join(path.resolve(process.env.LASTLINE_DATA_DIR), 'vip')
  : path.join(__dirname, '..', 'data', 'vip');

/**
 * VIP 等级表（v7.10 原版对齐；v9.53j 起唯一来源 = shared/vipLevels.json，
 * 客户端 VipSystem 直接 import 同一份，服务端这里 fs 读取——门槛/特权不再两端各抄一遍）。
 * 累充门槛（元）：6/30/.../40000 → VIP1-15；vipExp 语义 = 累计充值元。
 * 原版 VIP 是功能性特权（快速战斗/BOSS 挑战购买/商品栏位/佣兵加速/BOSS 宝箱/扫荡/尊爵），非数值加成。
 */
const VIP_TABLE_PATH = path.join(__dirname, '..', '..', '..', 'shared', 'vipLevels.json');
const VIP_TABLE = JSON.parse(fsSync.readFileSync(VIP_TABLE_PATH, 'utf-8'));

export const VIP_LEVELS = VIP_TABLE.levels;

/** 特权表从同一份 levels 派生（服务端只回 perks 数组，不再维护第二张 PERKS 表） */
const PERKS = Object.fromEntries(VIP_LEVELS.map(l => [l.level, l.perks]));

export class VipService {
  /** playerId 即 username（中文等 Unicode 允许）；禁路径分隔/控制字符/盘符，长度 ≤64 —— 纵深防御路径穿越 */
  static _safeKey(playerId) {
    const k = String(playerId ?? '');
    // eslint-disable-next-line no-control-regex
    return k.length >= 1 && k.length <= 64 && !/[\\/:*?"<>|\x00-\x1f]/.test(k) ? k : null;
  }

  async _readPlayer(playerId) {
    const key = VipService._safeKey(playerId);
    if (!key) return { playerId: String(playerId ?? ''), vipExp: 0 };
    try {
      const raw = await fs.readFile(path.join(VIP_DIR, `${key}.json`), 'utf-8');
      return JSON.parse(raw);
    } catch {
      return { playerId: key, vipExp: 0 }; // vipExp = 累计充值元
    }
  }

  async _writePlayer(data) {
    const key = VipService._safeKey(data.playerId);
    if (!key) throw new Error('Invalid playerId');
    await fs.mkdir(VIP_DIR, { recursive: true });
    await fs.writeFile(path.join(VIP_DIR, `${key}.json`), JSON.stringify(data, null, 2), 'utf-8');
  }

  getLevelForExp(exp) {
    for (let i = VIP_LEVELS.length - 1; i >= 0; i--) {
      if (exp >= VIP_LEVELS[i].requiredYuan) return VIP_LEVELS[i];
    }
    return VIP_LEVELS[0];
  }

  _nextLevelInfo(level) {
    return VIP_LEVELS.find(l => l.level === level + 1) || null;
  }

  async getVipInfo(playerId) {
    const data = await this._readPlayer(playerId);
    const level = this.getLevelForExp(data.vipExp);
    const next = this._nextLevelInfo(level.level);
    return {
      playerId,
      vipLevel: level.level,
      vipExp: data.vipExp, // 累计充值元
      perks: PERKS[level.level] || [],
      nextLevelYuan: next ? next.requiredYuan : null,
    };
  }

  /** 兑换码/充值后调用：累加 vipExp 并返回新等级信息 */
  async addVipExp(playerId, exp) {
    if (!VipService._safeKey(playerId)) throw new Error('Invalid playerId');
    const data = await this._readPlayer(playerId);
    data.vipExp += exp;
    await this._writePlayer(data);
    return this.getVipInfo(playerId);
  }
}
