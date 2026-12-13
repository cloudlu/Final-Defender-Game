/**
 * v9.47 存档结构校验（白名单形状断言）。
 *
 * 目标不是数值记账（那是独立功能），而是**拒绝畸形结构**：客户端 bug 把空骨架/错误形状写进来
 * 覆盖真实档（v9.2c 事故类型）。服务端是最后一道闸——校验失败返回 400 且不触碰磁盘上的旧档。
 *
 * 原则：
 *  - 只断言"骨架"（类型/形状），不断言数值上限——不替策划做平衡决定
 *  - 顶层/嵌套允许出现未知键（向前兼容：客户端新增字段不该被旧服务端拒绝）
 *  - 任何一处不合法即整体拒绝（不做部分修复——静默修复会让客户端 bug 隐形）
 */

const SLOT_NAMES = new Set(['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']);
const QUALITY_NAMES = new Set(['white', 'green', 'blue', 'purple', 'orange', 'red', 'rainbow']);
const MAX_INVENTORY = 5000;      // 仓库条目上限（正常玩法几百件；防 10 万条把文件撑爆）
const MAX_AFFIXES = 16;          // 单件词条上限（彩装 4；留余量给未来扩展）
const MAX_SAVE_BYTES = 2 * 1024 * 1024; // 序列化后 2MB（真实满氪档 ~100KB）

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isFiniteNonNegNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * @param {unknown} body PUT /api/save/:slotId 的请求体
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function validateSaveBody(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Invalid save body: expected object' };
  if (body.version !== undefined && body.version !== 2 && !(typeof body.version === 'number' && Number.isInteger(body.version) && body.version >= 2)) {
    return { ok: false, error: `Invalid save body: unsupported version ${JSON.stringify(body.version)}` };
  }
  const g = body.global;
  if (!isPlainObject(g)) return { ok: false, error: 'Invalid save body: global must be an object' };

  // 体积：序列化后上限（防把任意大 blob 落盘）
  let serialized;
  try { serialized = JSON.stringify(body); } catch { return { ok: false, error: 'Invalid save body: not serializable' }; }
  if (typeof serialized !== 'string') return { ok: false, error: 'Invalid save body: not serializable' };
  if (serialized.length > MAX_SAVE_BYTES) return { ok: false, error: `Invalid save body: too large (${serialized.length} > ${MAX_SAVE_BYTES})` };

  // 货币：有限非负数（缺失视为 0 由客户端兜底；NaN/负数/字符串一律拒）
  for (const k of ['gold', 'diamond']) {
    if (g[k] !== undefined && !isFiniteNonNegNumber(g[k])) return { ok: false, error: `Invalid save body: global.${k} must be a finite non-negative number` };
  }

  // 穿戴表：键必须是六部位之一，值必须是 uid 字符串或 null
  if (g.equipped !== undefined) {
    if (!isPlainObject(g.equipped)) return { ok: false, error: 'Invalid save body: global.equipped must be an object' };
    for (const [slot, uid] of Object.entries(g.equipped)) {
      if (!SLOT_NAMES.has(slot)) return { ok: false, error: `Invalid save body: equipped has unknown slot ${JSON.stringify(slot)}` };
      if (uid !== null && !(typeof uid === 'string' && uid.length > 0 && uid.length <= 64)) {
        return { ok: false, error: `Invalid save body: equipped.${slot} must be a uid string or null` };
      }
    }
  }

  // 装备仓库
  if (g.equipment !== undefined) {
    if (!isPlainObject(g.equipment)) return { ok: false, error: 'Invalid save body: global.equipment must be an object' };
    const eq = g.equipment;
    if (eq.inventory !== undefined) {
      if (!Array.isArray(eq.inventory)) return { ok: false, error: 'Invalid save body: equipment.inventory must be an array' };
      if (eq.inventory.length > MAX_INVENTORY) return { ok: false, error: `Invalid save body: inventory too large (${eq.inventory.length})` };
      for (let i = 0; i < eq.inventory.length; i++) {
        const it = eq.inventory[i];
        if (!isPlainObject(it)) return { ok: false, error: `Invalid save body: inventory[${i}] must be an object` };
        if (typeof it.uid !== 'string' || it.uid.length === 0 || it.uid.length > 64) return { ok: false, error: `Invalid save body: inventory[${i}].uid must be a string` };
        if (it.slot !== undefined && !SLOT_NAMES.has(it.slot)) return { ok: false, error: `Invalid save body: inventory[${i}].slot unknown` };
        if (it.quality !== undefined && !QUALITY_NAMES.has(it.quality)) return { ok: false, error: `Invalid save body: inventory[${i}].quality unknown` };
        if (it.tier !== undefined && !(typeof it.tier === 'number' && Number.isInteger(it.tier) && it.tier >= 1 && it.tier <= 1000)) {
          return { ok: false, error: `Invalid save body: inventory[${i}].tier must be a positive integer` };
        }
        if (it.affixes !== undefined) {
          if (!Array.isArray(it.affixes)) return { ok: false, error: `Invalid save body: inventory[${i}].affixes must be an array` };
          if (it.affixes.length > MAX_AFFIXES) return { ok: false, error: `Invalid save body: inventory[${i}] has too many affixes` };
          for (let j = 0; j < it.affixes.length; j++) {
            const a = it.affixes[j];
            if (!isPlainObject(a)) return { ok: false, error: `Invalid save body: inventory[${i}].affixes[${j}] must be an object` };
            if (typeof a.stat !== 'string' || a.stat.length === 0) return { ok: false, error: `Invalid save body: inventory[${i}].affixes[${j}].stat must be a string` };
            if (typeof a.value !== 'number' || !Number.isFinite(a.value)) return { ok: false, error: `Invalid save body: inventory[${i}].affixes[${j}].value must be a finite number` };
          }
        }
      }
    }
    if (eq.forgeLevels !== undefined) {
      if (!isPlainObject(eq.forgeLevels)) return { ok: false, error: 'Invalid save body: equipment.forgeLevels must be an object' };
      // 键名不限制：真实存档里有旧 3 槽时代遗留的 forgeLevels.accessory（引擎只按合法部位读取，惰性数据）。
      // 校验器不得比引擎更严——否则老玩家一保存就 400、进度全丢（v9.47 用真实档验证时抓到）。
      for (const [slot, lv] of Object.entries(eq.forgeLevels)) {
        if (!(typeof lv === 'number' && Number.isInteger(lv) && lv >= 0 && lv <= 1000)) return { ok: false, error: `Invalid save body: forgeLevels.${slot} must be a non-negative integer` };
      }
    }
    if (eq.forgeStones !== undefined && !isFiniteNonNegNumber(eq.forgeStones)) return { ok: false, error: 'Invalid save body: equipment.forgeStones must be a finite non-negative number' };
  }

  // 宝石：collection 对象 / sockets 对象
  if (g.gems !== undefined) {
    if (!isPlainObject(g.gems)) return { ok: false, error: 'Invalid save body: global.gems must be an object' };
    if (g.gems.collection !== undefined && !isPlainObject(g.gems.collection)) return { ok: false, error: 'Invalid save body: gems.collection must be an object' };
    if (g.gems.sockets !== undefined && !isPlainObject(g.gems.sockets)) return { ok: false, error: 'Invalid save body: gems.sockets must be an object' };
  }

  // 佣兵：owned 对象 / deployed 数组
  if (g.mercs !== undefined) {
    if (!isPlainObject(g.mercs)) return { ok: false, error: 'Invalid save body: global.mercs must be an object' };
    if (g.mercs.owned !== undefined && !isPlainObject(g.mercs.owned)) return { ok: false, error: 'Invalid save body: mercs.owned must be an object' };
    if (g.mercs.deployed !== undefined && !Array.isArray(g.mercs.deployed)) return { ok: false, error: 'Invalid save body: mercs.deployed must be an array' };
  }

  // 签到 / VIP
  if (g.daily !== undefined && !isPlainObject(g.daily)) return { ok: false, error: 'Invalid save body: global.daily must be an object' };
  if (g.vip !== undefined) {
    if (!isPlainObject(g.vip)) return { ok: false, error: 'Invalid save body: global.vip must be an object' };
    if (g.vip.vipExp !== undefined && !isFiniteNonNegNumber(g.vip.vipExp)) return { ok: false, error: 'Invalid save body: vip.vipExp must be a finite non-negative number' };
  }
  return { ok: true };
}
