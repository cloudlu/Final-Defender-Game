/**
 * WaveDrop: 波次通关材料掉落（纯逻辑，配置驱动）。
 *
 * v9.15 前：18% 概率掉 1~3 锻造石 → 82% 的波次颗粒无收，一关 4~5 波"打完一关一颗没有"概率约 37~50%，
 * 与洗练 20/次、升品 10~30/次的消耗速率严重不匹配（玩家反馈"打了很多关没锻造石"）。
 *
 * 现改为"保底 + 概率加成"：
 *  - 锻造石：每波必掉 stoneBase 范围（保底），另有 stoneBonusChance 概率额外掉 stoneBonus 范围
 *  - 枪械图纸：noteChance 概率掉 noteAmount 范围
 * 配置在 balance.json.waveDrops；缺省值与配置一致，保证无配置时行为不变。
 *
 * @param {object} [drops] balance.waveDrops
 * @param {{nextInt: Function}} rng seeded rng（可复现；未传退化为 Math.random 仅测试用）
 * @param {number} [stoneMult=1] 锻造石倍率（VIP 特权 stoneDropMult），向下取整、至少保底
 * @returns {{ stones: number, bonus: boolean, notes: number }}
 */
export const WAVE_DROP_DEFAULTS = {
  stoneBase: [1, 2],
  stoneBonusChance: 0.35,
  stoneBonus: [2, 4],
  noteChance: 0.15,
  noteAmount: [1, 2],
  gemChance: 0.08, // v9.22：波次通关概率掉 1 颗宝石（此前宝石唯一来源是抽卡）
};

export function rollWaveDrop(drops = {}, rng = null, stoneMult = 1) {
  const d = { ...WAVE_DROP_DEFAULTS, ...drops };
  const next = rng ? (lo, hi) => rng.nextInt(lo, hi) : (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
  const chance = rng ? (p) => rng.next() < p : (p) => Math.random() < p;

  let stones = next(d.stoneBase[0], d.stoneBase[1]);
  const bonus = chance(d.stoneBonusChance);
  if (bonus) stones += next(d.stoneBonus[0], d.stoneBonus[1]);
  if (stoneMult && stoneMult !== 1) stones = Math.max(1, Math.floor(stones * stoneMult));
  const notes = chance(d.noteChance) ? next(d.noteAmount[0], d.noteAmount[1]) : 0;
  const gem = chance(d.gemChance ?? 0); // v9.22
  return { stones, bonus, notes, gem };
}
