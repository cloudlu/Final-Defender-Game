/**
 * VipSystem: VIP 等级与特权（Meta 层，v7.10 原版对齐）。
 * - 累充门槛/特权/中文名唯一来源：shared/vipLevels.json（v9.53j，服务端 VipService 读同一份）
 * - 原版 VIP 是**功能性特权**（次数/栏位/扫荡/佣兵加速），不给数值加成——数值膨胀靠宝石/装备
 * - VIP12 开放「尊爵特权」
 * 纯逻辑；等级信息由服务端 /api/recharge/vip/info 提供，客户端缓存。
 */
import vipData from '../../../shared/vipLevels.json';

export const VIP_LEVELS = vipData.levels;

/** 特权中文名（UI 显示） */
export const PERK_NAMES = vipData.perkNames;

export class VipSystem {
  /** VIP 空存档骨架（v9.53g 唯一定义：此前 MenuScene×2/GameScene 各写一份，且与 VipSystem 自身的两键形状不一致） */
  static defaultSave() {
    // { vipLevel, vipExp } — vipExp = 累计充值元；goldBonus 是 VIP 金币加成（由订单同步写入）
    return { vipLevel: 0, vipExp: 0, goldBonus: 0 };
  }

  constructor(cachedInfo = null) {
    this.info = cachedInfo || VipSystem.defaultSave();
  }

  setInfo(info) {
    if (info && typeof info.vipLevel === 'number') this.info = info;
  }

  get level() { return this.info.vipLevel || 0; }

  /** 当前等级的特权列表 */
  get perks() {
    const lv = VIP_LEVELS.find(l => l.level === this.level);
    return lv?.perks || [];
  }

  /** 距下一级还需多少元；满级返回 null */
  get nextLevelYuan() {
    const next = VIP_LEVELS.find(l => l.level === this.level + 1);
    return next ? next.requiredYuan : null;
  }

  /** 特权中文名列表（UI） */
  getPerkNames() {
    return this.perks.map(p => PERK_NAMES[p] || p);
  }

  // ===== v9.16 材料特权（本作扩展，原版 VIP 为纯功能性；只作用于锻造石产出/洗练消耗，不碰战斗数值）=====

  /** 锻造石掉落倍率：每 3 级 +10%（VIP15 = ×1.5） */
  get stoneDropMult() {
    return 1 + Math.floor(this.level / 3) * 0.10;
  }

  /** 洗练消耗折扣：每级 -2%（VIP15 = ×0.7） */
  get rerollDiscount() {
    return Math.max(0.5, 1 - this.level * 0.02);
  }
}
