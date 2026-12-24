import gemData from '../data/gems.json';
import { STAT_NAMES } from '../data/statNames.js';
import { PCT_POWER, DEFENSE_STATS, affixPower } from './PowerScale.js';

/**
 * 装备词条池（v7.2 原版对齐：装备=部位×品阶×品质+随机词条容器，去具名化）。
 * 从宝石词条表派生 + 装备专属扩展（元素攻击/暴伤/秒杀类）。
 */
export const ROLL_POOL = [
  { id: 'atk', name: '攻击力', stat: 'baseAttack', type: 'add', base: 8, range: [4, 16], desc: '攻击力+{v}' },
  { id: 'crit', name: '暴击率', stat: 'critRate', type: 'add', base: 3, range: [1, 6], pct: true, desc: '暴击率+{v}%' },
  { id: 'critdmg', name: '暴击伤害', stat: 'critDamage', type: 'mul_pct', base: 10, range: [5, 20], pct: true, desc: '暴击伤害+{v}%' },
  { id: 'alldmg', name: '所有伤害', stat: 'damage', type: 'mul_pct', base: 5, range: [3, 10], pct: true, desc: '所有伤害+{v}%' },
  { id: 'gundmg', name: '枪械伤害', stat: 'gunDamage', type: 'special', base: 10, range: [5, 20], pct: true, desc: '枪械伤害+{v}%' },
  { id: 'fireatk', name: '火系攻击', stat: 'element_fire', type: 'special', base: 8, range: [4, 15], pct: true, desc: '火系伤害+{v}%' },
  { id: 'iceatk', name: '冰系攻击', stat: 'element_ice', type: 'special', base: 8, range: [4, 15], pct: true, desc: '冰系伤害+{v}%' },
  { id: 'elecatk', name: '电系攻击', stat: 'element_electric', type: 'special', base: 8, range: [4, 15], pct: true, desc: '电系伤害+{v}%' },
  { id: 'windatk', name: '风系攻击', stat: 'element_wind', type: 'special', base: 8, range: [4, 15], pct: true, desc: '风系伤害+{v}%' },
  { id: 'phyatk', name: '物理系攻击', stat: 'element_physical', type: 'special', base: 8, range: [4, 15], pct: true, desc: '物理系伤害+{v}%（装甲车/空投/无人机）' },
  { id: 'energyatk', name: '能量系攻击', stat: 'element_energy', type: 'special', base: 8, range: [4, 15], pct: true, desc: '能量系伤害+{v}%' },
  { id: 'wallhp', name: '防线血量', stat: 'wallHp', type: 'add', base: 300, range: [150, 600], desc: '城墙血量+{v}' },
  { id: 'debuffdmg', name: '对负面怪物伤害', stat: 'debuffTargetDamage', type: 'special', base: 15, range: [8, 25], pct: true, desc: '对负面状态怪物伤害+{v}%' },
  { id: 'highhpdmg', name: '对高血怪物伤害', stat: 'highHpTargetDamage', type: 'special', base: 25, range: [12, 40], pct: true, desc: '对高血量怪物伤害+{v}%' },
];

/** 品质 7 档（可升品）：品质提供技能伤害加成 */
export const QUALITY_ORDER = ['white', 'green', 'blue', 'purple', 'orange', 'red', 'rainbow'];
export const QUALITY_NAMES = { white: '白', green: '绿', blue: '蓝', purple: '紫', orange: '橙', red: '红', rainbow: '彩' };
export const QUALITY_SKILL_BONUS = { white: 0, green: 0.03, blue: 0.06, purple: 0.09, orange: 0.12, red: 0.15, rainbow: 0.18 };
/** 部位中文名（v9.53g 唯一定义：此前 MenuScene/GameScene/LevelClearOverlay/ForgePanel/GemPanel 各一份内联） */
export const SLOT_NAMES = Object.freeze({ weapon: '武器', helmet: '头盔', coat: '衣服', bracers: '护臂', pants: '腰饰', shoes: '鞋子' });
/** 部位顺序（v9.53i 唯一定义：此前 MenuScene/GameScene/GemPanel/ForgePanel/GameState 各自内联数组） */
export const SLOT_ORDER = Object.freeze(['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']);
/** 品质边框色（v9.53g 唯一定义：此前 ForgePanel/LevelClearOverlay 各一份。抽卡/技能的 4 档"稀有度"是另一个概念，见 UI 的 SKILL_RARITY_COLORS） */
export const QUALITY_COLORS = Object.freeze({ white: 0xaaaaaa, green: 0x66cc66, blue: 0x4488ff, purple: 0xaa44ff, orange: 0xff8800, red: 0xff4444, rainbow: 0xff44dd });

/**
 * 套装表（v9.53 → v9.57 重构）。7 系列 = 六系元素 + 枪械专属「火线」。
 * v9.57 之前 6 套共用一张 SET_BONUS，结构完全同构（只有"哪个元素吃 45%"不同），且 6 件档人人送枪械 +10%
 * ——用户："4 种不同方向的套装最后的效果都一致的？这样合理吗？"→"枪械没有专属不公平，加多一个系列"。
 * 现在：**2 件 / 4 件档 7 套一致**（元素/枪械 +15% ｜ 全伤 +8% + 攻击 +20，不选系列也有保底收益），
 * **6 件档按系列分化**，和元素自带的状态效果/抗性表挂钩——选系列才是 Build 决策（详见 SET_SIX_PIECE）。
 * 系列分配：tier ≥ SET_MIN_TIER 的装备生成时随机 7 选 1；合成升档继承多数系列（3 件里 ≥2 件同系列）。
 * 老存档（v9.53 前产出、无 setId）：v9.55 起构造时一次性补发（_migrateSets，同规则 tier ≥ 3），setsMigrated 标记防重复。
 * v9.57 加入火线后**不重新补发**：老装备保持 6 系，火线靠新掉落 + 系列转移获得。
 */
export const SET_MIN_TIER = 3;
export const EQUIPMENT_SETS = {
  blaze:   { id: 'blaze',   name: '烈焰', element: 'fire',      color: '#ff6644', rgb: 0xff6644, icon: '🔥' },
  frost:   { id: 'frost',   name: '寒霜', element: 'ice',       color: '#66ccff', rgb: 0x66ccff, icon: '❄️' },
  thunder: { id: 'thunder', name: '雷霆', element: 'electric',  color: '#ffe044', rgb: 0xffe044, icon: '⚡' },
  gale:    { id: 'gale',    name: '狂风', element: 'wind',      color: '#88e6a0', rgb: 0x88e6a0, icon: '🌪️' },
  pierce:  { id: 'pierce',  name: '破甲', element: 'physical',  color: '#d0a070', rgb: 0xd0a070, icon: '🛡️' },
  nexus:   { id: 'nexus',   name: '聚能', element: 'energy',    color: '#cc88ff', rgb: 0xcc88ff, icon: '💠' },
  // v9.57 枪械专属：element=null（枪械走 gunDamage 独立乘区，不是元素）。
  // 16 个主动技能没有"枪械元素"，按元素分系列时枪械流没有自己的套——只能在 6 件档人人 +10%。
  fireline: { id: 'fireline', name: '火线', element: null,      color: '#ffaa33', rgb: 0xffaa33, icon: '🔫' },
};
export const SET_IDS = Object.keys(EQUIPMENT_SETS);
/**
 * 各件数档的数值。element 值为百分数（与 elements 口径一致）。
 * 2/4 件档 7 套同构（SET_BONUS 共用）；6 件档的"系列专属"部分在 SET_SIX_PIECE 按 setId 分化，
 * 元素 +30% 部分仍由 SET_BONUS[6].element 统一驱动（火线：element=null → 加到 gunDamage）。
 */
export const SET_BONUS = {
  2: { element: 15 },
  4: { damagePct: 8, baseAttack: 20 },
  6: { element: 30 },
};
/**
 * 6 件档系列专属效果（v9.57）。字段 → GameState 消费点：
 *  - burnAmp：灼烧 DoT 伤害 ×(1+v/100)（_applyEffect 的 burn 分支）
 *  - freezeAmp / stunAmp：对应元素的该类控制时长 ×(1+v/100)（effect._element 标记）
 *  - knockAmp：风系击退力度 ×(1+v/100)
 *  - resistPierce：**物理系**无视 v% 元素抗性（_hitEnemy 预补偿：damage ×= (1 - r×(1-p)) / (1 - r)；只对 physical，与元素档同范围）
 *  - cdReduce：该元素技能 CD -v%（走现有 gemSpecials.cdReduce 同一下限 50%）
 *  - gunPierce：枪械穿透 +v（与至尊 gunPierce 词条同乘区，整数）
 */
export const SET_SIX_PIECE = Object.freeze({
  blaze:   { burnAmp: 50 },
  frost:   { freezeAmp: 30 },
  thunder: { stunAmp: 30 },
  gale:    { knockAmp: 30 },
  pierce:  { resistPierce: 20 },
  nexus:   { cdReduce: 10 },
  fireline: { gunPierce: 1 },
});
/** 旧 4 档存档映射 */
const LEGACY_MAP = { white: 'white', blue: 'blue', purple: 'purple', orange: 'orange' };

/**
 * 击杀掉落 rarity → 锻造仓库品质的唯一映射（v9.74）。
 * 掉落表（equipment.json）只保留 white/green/blue/purple/orange 五档模板，
 * 红装/彩装只能靠 3 合 1 合成或升品获得（合成/升品独占，掉落直出会让最高档提前通胀）。
 * 未知 rarity 一律兜底为 green（此前 `|| 'white'` 把红/彩模板全变成白装——白装占生成量 61%，
 * 合成链 3 合 1 被海量原料踏平，彩装来得过快即源于此）。
 */
export const DROP_QUALITY_MAP = { white: 'white', green: 'green', blue: 'blue', purple: 'purple', orange: 'orange' };

const SLOTS = SLOT_ORDER;
const MAX_FORGE_LEVEL = 10;
/** 不进管线的词条 stat（由 getSpecials 聚合到战斗事件消费）。历史存档词条可能缺 type 字段，按 stat 兜底 */
const SPECIAL_STATS = new Set(['gunDamage', 'instantKill', 'teleport', 'debuffTargetDamage', 'highHpTargetDamage']);
/** 品质 → 附加属性条数上限（原版：品质越高条数越多） */
const ROLL_SLOTS = { white: 0, green: 1, blue: 1, purple: 2, orange: 2, red: 3, rainbow: 4 };
/** 旧具名装备分解折算金币 */
const RARITY_REFUND = { white: 50, green: 100, blue: 150, purple: 500, orange: 1500 };

export class EquipmentForgeSystem {
  /**
   * 修复历史双写：v9.15 前波次掉落/签到/结算页分解把锻造石、图纸写在全局档**顶层**，
   * 而洗练/升品/锻造面板分解读写的是 **equipment 子对象**——两边永不汇合，表现为"存档里明明有石头却提示不足"。
   * 构造前调用：把顶层孤儿字段合并进 equipment（取两者之和，不丢任何一边），并清掉顶层避免继续双写。
   * @param {object} globalSave 全局档（会被原地修改）
   */
  static absorbOrphanMaterials(globalSave) {
    if (!globalSave) return { stones: 0, notes: 0 };
    const eq = globalSave.equipment || (globalSave.equipment = {});
    const topStones = globalSave.forgeStones || 0;
    const topNotes = globalSave.gunNotes || 0;
    if (topStones || topNotes) {
      eq.forgeStones = (eq.forgeStones || 0) + topStones;
      eq.gunNotes = (eq.gunNotes || 0) + topNotes;
      delete globalSave.forgeStones;
      delete globalSave.gunNotes;
    }
    return { stones: topStones, notes: topNotes };
  }

  /**
   * 装备子系统的空存档骨架（v9.53g 唯一定义）。
   * 此前 MenuScene/GameScene 各自手写 `{ inventory: [], nextUid: 1 }` 当"空骨架"——漏了 forgeLevels/
   * forgeStones/gunResearch/gunNotes，每个入口漏的不一样（validateSave 事故、实机脚本 undefined 同根）。
   * 场景层只允许 `save.equipment || EquipmentForgeSystem.defaultSave()`，不许再写字面量。
   * **不含 equipped**：穿戴表在全局档顶层（`globalSave.equipped`），引擎通过 setEquippedMap() 拿引用——
   * v9.53g 之前 combine() 读的是不存在的 `save.equipped`，"已穿戴不可合成"守卫从未生效。
   */
  static defaultSave() {
    return {
      inventory: [],   // [{ uid, slot, tier, quality, affixes: [{poolId,name,stat,type,value,pct,locked}] }]
      nextUid: 1,
      forgeLevels: {}, // { slot: lv } 部位强化（替换继承）
      forgeStones: 0,
      gunNotes: 0,     // 枪械图纸（研发消耗）
      gunResearch: { level: 0 },
      setsMigrated: false, // 套装补发标记（v9.55）：老存档 tier ≥ 3 无 setId 的装备只补发一次
    };
  }

  constructor(equipmentConfigs = [], save = null, balance = null, equippedMap = null) {
    this.equipmentConfigs = equipmentConfigs; // 兼容旧签名保留（不再消费具名表）
    // 穿戴表引用（顶层 globalSave.equipped，与场景层共享同一对象）。combine() 用它拦截"已穿戴不可合成"。
    // v9.53g：此前只有 setEquippedMap() 一条路且生产代码从未调用 → 守卫从未生效。现在构造器直接接。
    this._equippedMap = equippedMap || {};
    this.save = save || EquipmentForgeSystem.defaultSave();
    // 逐键补全：老存档/场景层传入的部分骨架（只补缺失键，不用 Object.assign——显式 undefined 会覆盖默认值）
    for (const [k, v] of Object.entries(EquipmentForgeSystem.defaultSave())) {
      if (this.save[k] === undefined || this.save[k] === null) this.save[k] = v;
    }
    this.statFilter = null; // v9.34：可选回调 () => Set<stat>，roll 时排除（UI 注入，如暴击满上限）
    this.balance = balance || null;
    this._migrateLegacy();
  }

  /** 部位强化每级加成（基础攻击 add）。配置：balance.attackPower.forgeAtkPerLevel，默认 5
   *  （v9.20：15 → 5。此前攻击力根本不进战斗，15 只是评分数字；接上战斗后 15 会让强化贡献压过品阶） */
  get forgeAtkPerLevel() {
    return this.balance?.attackPower?.forgeAtkPerLevel ?? EquipmentForgeSystem.FORGE_ATK_PER_LEVEL;
  }

  _migrateLegacy() {
    // 词条中文名映射（修复 v7.2 前已固化的英文 name 存档）——v9.53n 起唯一来源 data/statNames.js
    const STAT_CN = STAT_NAMES;
    for (const entry of this.save.inventory) {
      // 兜底：已迁移容器若 name 仍是英文 stat → 转中文
      for (const a of entry.affixes || []) {
        if (a.name && Object.values(STAT_CN).includes(a.name)) continue; // 已是中文
        a.name = STAT_CN[a.stat] || STAT_CN[a.poolId] || a.name;
      }
      // v8.12 数据归一：v7.2 前旧小数制 pct 词条（|value|<1 的 mul_pct，如 0.25=-25% 攻速）
      // ×100 转百分比整数制并取整——杜绝显示端 14.399999999999999 尾数
      for (const a of entry.affixes || []) {
        if (a.pct && Math.abs(a.value) < 1) {
          a.value = Math.round(a.value * 100);
        }
        // 任何带尾数的 pct 值统一 2 位取整（洗练/补 roll 遗留）
        if (a.pct) a.value = Math.round(a.value * 100) / 100;
      }
      // 旧具名件（有 refId）→ 转属性容器
      if (entry.refId) {
        const base = this.equipmentConfigs.find(e => e.id === entry.refId);
        entry.slot = base?.slot || entry.slot || 'weapon';
        entry.affixes = (base?.effects || []).map(eff => ({
          poolId: eff.stat,
          name: STAT_CN[eff.stat] || eff.stat, // 迁移时转中文名
          stat: eff.stat, type: eff.type,
          // mul_pct 存百分比整数（显示/洗练统一），add 存原值
          value: eff.type === 'mul_pct' ? Math.round(eff.value * 100) : eff.value,
          pct: eff.type === 'mul_pct', locked: false,
        }));
        delete entry.refId;
      }
      if (entry.forgeLv !== undefined) {
        const slotLvKey = entry.slot || 'weapon';
        this.save.forgeLevels[slotLvKey] = Math.max(this.save.forgeLevels[slotLvKey] || 0, entry.forgeLv);
        delete entry.forgeLv;
      }
      if (entry.quality && entry.quality in LEGACY_MAP && !QUALITY_ORDER.includes(entry.quality)) {
        entry.quality = LEGACY_MAP[entry.quality];
      }
      if (!entry.quality) entry.quality = 'white';
      if (entry.tier === undefined) entry.tier = 1;
      entry.affixes = entry.affixes || [];
    }
    this._migrateSets();
  }

  /**
   * 套装补发（v9.55，用户："亮亮账号里有些装备有特殊前缀，有些没有"→"修复所有已经存在账号的装备"）。
   * v9.53 套装上线时按"老存档无 setId = 无套装，零回归"设计——结果是老玩家仓库里 36 件 ≥4 阶彩装（含身上 6 件）
   * 永远没有前缀，而之后掉落的同阶装备有：同一件 16 阶彩武，新老口径不同。
   * 规则对齐 generate()：tier ≥ SET_MIN_TIER 且 setId 缺失 → 随机 6 选 1；tier < 3 与 generate 一致不补。
   * **只跑一次**（setsMigrated 标记）：v9.53 引擎 `generate({ setId: false })` 是有意不带套装（测试隔离底盘/强化），
   * 没有"_migrateLegacy 每次构造都跑"和"有意不带"的区分，二次构造（MenuScene _rebindSystems）会把它们误补上。
   * 不动显式 setId=false 的存档语义：标记存在 = 这份档已被 v9.55 引擎处理过，之后缺 setId 就是有意的。
   */
  _migrateSets() {
    if (this.save.setsMigrated) return 0;
    let patched = 0;
    for (const entry of this.save.inventory) {
      if (entry.setId !== undefined) continue;
      if ((entry.tier || 1) < SET_MIN_TIER) continue;
      entry.setId = SET_IDS[Math.floor(Math.random() * SET_IDS.length)];
      patched++;
    }
    this.save.setsMigrated = true;
    return patched;
  }

  getSlotLevel(slot) {
    return this.save.forgeLevels[slot] || 0;
  }

  getRollSlots(quality) {
    return ROLL_SLOTS[quality] ?? 0;
  }

  /** 基础攻击力（原版"底盘"）：品阶×10 + 品质×5 */
  getBaseAttack(entry) {
    return (entry.tier || 1) * 10 + QUALITY_ORDER.indexOf(entry.quality) * 5;
  }

  /**
   * 生成装备（原版式属性容器）：部位+品阶+品质+roll 附加属性。
   * 掉落/合成/抽卡共用此入口。
   */
  /** 可批量分解的品质（结算页"♻️ 分解白/蓝"）：仅白/蓝。绿及以上保留给玩家自己判断（用户决定） */
  static BULK_SCRAP_QUALITIES = new Set(['white', 'blue']);

  /** 该品质是否可被结算页批量分解 */
  static isBulkScrapable(quality) {
    return EquipmentForgeSystem.BULK_SCRAP_QUALITIES.has(quality);
  }

  /**
   * 百分比词条 → 等效攻击力的折算权重。**唯一定义在 PowerScale.PCT_POWER**（v9.53f）——
   * 此前 GameState 里有一份复制品（FULL），两处漂移过。这里只是引用，不要在这里写数字。
   */
  static PCT_POWER = PCT_POWER;
  /** 防御类词条：进生存评分（gemSurvival），不计战力 */
  static DEFENSE_STATS = DEFENSE_STATS;

  /**
   * 单件装备对总战力的贡献（v9.53e 唯一定义）：
   *   底盘攻击（tier×10 + 品质×5）1:1
   * + 词条折算（攻击力 add 1:1，百分比 × PCT_POWER，防御不计）
   * + 品质技能伤害加成折算（QUALITY_SKILL_BONUS × 100，与 getTotalPower 的 dmgMultPower 同口径）
   * + 部位强化（forgeAtkPerLevel × 等级，与战斗管线同锚点）
   * **不含**旧版的 品质×12 / 品阶×3 固定分：品阶的实战价值就是底盘（已 1:1），
   * 品质的实战价值就是技能伤害加成（已折算），再加固定分 = 同一事实算两次。
   * getTotalPower 的装备部分 = Σ powerContribution；换装时总战力变化 = 新件分 − 旧件分（偏导一致）。
   * @param {object} entry 仓库条目
   * @param {number} [slotLevel] 部位强化等级
   */
  powerContribution(entry, slotLevel = this.getSlotLevel(entry?.slot)) {
    if (!entry) return 0;
    let score = this.getBaseAttack(entry);
    for (const a of entry.affixes || []) {
      score += affixPower(a.stat, a.value, a.pct);
    }
    score += (QUALITY_SKILL_BONUS[entry.quality] || 0) * 100;
    score += slotLevel * this.forgeAtkPerLevel;
    return score;
  }

  /**
   * 装备战力评分（v9.46 从 ForgePanel.score 下沉；v9.53e 改为 = powerContribution，不四舍五入到整数以外）。
   * 面板 ⚡ 与总战力同口径：换装时总战力的变化 = 新件 scoreEntry − 旧件 scoreEntry。
   */
  scoreEntry(entry, slotLevel = this.getSlotLevel(entry?.slot)) {
    return Math.round(this.powerContribution(entry, slotLevel));
  }

  generate({ slot, tier = 1, quality = 'white', rngLike = null, setId = undefined }) {
    const uid = `e${this.save.nextUid++}`;
    const entry = { uid, slot, tier, quality, affixes: [] };
    const rand = () => (rngLike?.next?.() ?? Math.random());
    // v9.53 套装系列：tier ≥ 3 随机 6 选 1（低阶不掉，避免新手期随机性太强）；合成传 setId 继承多数。
    // setId === false 显式关闭（测试隔离底盘用）；null/undefined 走随机
    if (setId === false) { /* 无系列 */ }
    else if (setId) entry.setId = setId;
    else if (tier >= SET_MIN_TIER) entry.setId = SET_IDS[Math.floor(rand() * SET_IDS.length)];
    const maxSlots = this.getRollSlots(quality);
    for (let i = 0; i < maxSlots; i++) {
      entry.affixes.push(this._rollAffix(entry, rand));
    }
    this.save.inventory.push(entry);
    return entry;
  }

  /** 装备套装信息（老存档无 setId → null） */
  getSet(entry) {
    const id = entry?.setId;
    return id && EQUIPMENT_SETS[id] ? EQUIPMENT_SETS[id] : null;
  }

  /**
   * 套装聚合（v9.53）：按穿戴表统计各系列件数，返回已激活的档位。
   * 形状：{ counts: { setId: n }, active: [{ set, pieces, bonus }] }——只含 ≥2 件的系列，按件数降序。
   * UI 显示"烈焰 4/6"用 counts；战斗管线用 active 拆成的 mods/specials。
   */
  getSetBonuses(equippedMap = {}) {
    const counts = {};
    for (const uid of Object.values(equippedMap)) {
      const entry = this.save.inventory.find(i => i.uid === uid);
      const set = this.getSet(entry);
      if (set) counts[set.id] = (counts[set.id] || 0) + 1;
    }
    const active = [];
    for (const [setId, n] of Object.entries(counts)) {
      if (n < 2) continue;
      // 取已达到的最高档（2/4/6），active 条目记最高档的件数——UI 自己按 counts 画进度
      const tier = n >= 6 ? 6 : n >= 4 ? 4 : 2;
      // v9.57：6 件档附带系列专属效果（UI 画"● 6️⃣ 专属文案"用；<6 件为 null）
      active.push({ set: EQUIPMENT_SETS[setId], pieces: n, tier, bonus: SET_BONUS[tier], six: n >= 6 ? (SET_SIX_PIECE[setId] || null) : null });
    }
    active.sort((a, b) => b.pieces - a.pieces);
    return { counts, active };
  }

  /**
   * 套装全部已激活档位的累计效果（2 件档 + 4 件档 + 6 件档叠加，与"只取最高档"不同：凑得越多越强）。
   * v9.57：6 件档系列专属效果累加进 `six`（{ burnAmp, freezeAmp, … }，按系列各自字段，互不冲突——
   * 混穿两套各 6 件不可能，但 6 件破甲 + 2 件烈焰这种 totals.element 照常累加）。火线 element=null
   * → 元素档进 gunDamage（枪械独立乘区）。
   */
  getSetTotals(equippedMap = {}) {
    const totals = { element: {}, damagePct: 0, baseAttack: 0, gunDamage: 0, six: {}, sets: [] };
    const { counts } = this.getSetBonuses(equippedMap);
    for (const [setId, n] of Object.entries(counts)) {
      if (n < 2) continue;
      const set = EQUIPMENT_SETS[setId];
      totals.sets.push({ set, pieces: n });
      for (const tier of [2, 4, 6]) {
        if (n < tier) continue;
        const b = SET_BONUS[tier];
        if (b.element) {
          if (set.element) totals.element[set.element] = (totals.element[set.element] || 0) + b.element;
          else totals.gunDamage += b.element;
        }
        if (b.damagePct) totals.damagePct += b.damagePct;
        if (b.baseAttack) totals.baseAttack += b.baseAttack;
      }
      if (n >= 6) {
        for (const [k, v] of Object.entries(SET_SIX_PIECE[setId] || {})) totals.six[k] = (totals.six[k] || 0) + v;
      }
    }
    return totals;
  }

  /** 兼容旧调用：按 refId 入仓 → 转为生成（slot 从旧表查） */
  addEquipment(refId, tier = 1) {
    const base = this.equipmentConfigs.find(e => e.id === refId);
    return this.generate({ slot: base?.slot || 'weapon', tier, quality: 'white' });
  }

  /** 装备显示名：品质+部位（原版无具名） */
  displayName(entry) {
    return `${QUALITY_NAMES[entry.quality] || '?'}·${SLOT_NAMES[entry.slot] || entry.slot}`;
  }

  /** 词条摘要（UI 用） */
  affixSummary(entry) {
    return (entry.affixes || []).map(a => `${a.name}+${a.pct ? a.value + '%' : a.value}`).join(' ');
  }

  // ===== 部位强化（B3 继承，不变） =====

  getForgeCost(slot) {
    const lv = this.getSlotLevel(slot);
    if (lv >= MAX_FORGE_LEVEL) return { maxed: true };
    return { gold: Math.round(200 * Math.pow(1.3, lv)), slot };
  }

  /** 部位强化：金币（feed 机制随具名表退役，纯金币） */
  forgeSlot(slot, gold) {
    const cost = this.getForgeCost(slot);
    if (cost.maxed) return { success: false, reason: 'maxed' };
    if (gold < cost.gold) return { success: false, reason: 'poor_gold', cost };
    this.save.forgeLevels[slot] = this.getSlotLevel(slot) + 1;
    return { success: true, level: this.save.forgeLevels[slot], cost };
  }

  // ===== 升品（锻造石）+ 自动补 roll =====

  getUpgradeQualityCost(uid) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry) return null;
    const idx = QUALITY_ORDER.indexOf(entry.quality);
    if (idx < 0 || idx >= QUALITY_ORDER.length - 1) return null;
    return (idx + 1) * 10;
  }

  upgradeQuality(uid) {
    const cost = this.getUpgradeQualityCost(uid);
    if (!cost) return { success: false, reason: 'maxed' };
    if ((this.save.forgeStones || 0) < cost) return { success: false, reason: 'poor_stones', cost };
    const entry = this.save.inventory.find(i => i.uid === uid);
    const prevSlots = this.getRollSlots(entry.quality);
    entry.quality = QUALITY_ORDER[QUALITY_ORDER.indexOf(entry.quality) + 1];
    this.save.forgeStones -= cost;
    // 升品补 roll 新解锁条（roll 规则与生成/洗练同源）
    const maxSlots = this.getRollSlots(entry.quality);
    while ((entry.affixes || []).length < maxSlots) {
      entry.affixes.push(this._rollAffix(entry, Math.random));
    }
    return { success: true, quality: entry.quality, newRolls: maxSlots - prevSlots };
  }

  // ===== 洗练（整条重掷；锁定条跳过；支持一键洗全部未锁定条）=====

  /** 基础消耗/条（v9.16：20→10，对齐产出速率；VIP 折扣另算） */
  static REROLL_COST = 10;

  /**
   * 当前单条洗练价（基础 × VIP 折扣，向上取整）。
   * @param {number} [discount=1] VipSystem.rerollDiscount（0.7~1）
   */
  getRerollCost(discount = 1) {
    return Math.max(1, Math.ceil(EquipmentForgeSystem.REROLL_COST * discount));
  }

  /**
   * 洗练一条词条（对齐原版：消耗锻造石**重置编码属性**——词条类型与数值全部重新随机，
   * 同一词条可重复出现，如"三条物理系攻击力"）。锁定条不洗。
   * @param {number} [discount] VIP 折扣
   * @returns {{ success: true, affix, prev, cost }|{ success: false, reason, cost? }}
   */
  rerollSlot(uid, affixIdx, rngLike, discount = 1) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry || !entry.affixes?.[affixIdx]) return { success: false, reason: 'no_roll' };
    const cost = this.getRerollCost(discount);
    if ((this.save.forgeStones || 0) < cost) return { success: false, reason: 'poor_stones', cost };
    const affix = entry.affixes[affixIdx];
    if (affix.locked) return { success: false, reason: 'locked', cost };
    this.save.forgeStones -= cost;
    const rand = () => (rngLike?.next?.() ?? Math.random());
    const prev = { ...affix };
    const next = this._rollAffix(entry, rand);
    Object.assign(affix, next, { locked: false }); // 原地替换（保持数组引用）
    return { success: true, affix, prev, cost };
  }

  /**
   * 一键洗练：重掷该装备全部未锁定词条（锁定条保留——这才是 🔒 的意义所在）。
   * 消耗 = 单价 × 未锁定条数；不足则整体失败不扣费（原子）。
   * @returns {{ success: true, results: Array, cost }|{ success: false, reason, cost?, need? }}
   */
  rerollAll(uid, rngLike = null, discount = 1) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry) return { success: false, reason: 'no_entry' };
    const idxs = (entry.affixes || []).map((a, i) => a.locked ? -1 : i).filter(i => i >= 0);
    if (idxs.length === 0) return { success: false, reason: 'all_locked' };
    const unit = this.getRerollCost(discount);
    const cost = unit * idxs.length;
    if ((this.save.forgeStones || 0) < cost) return { success: false, reason: 'poor_stones', cost, need: cost };
    this.save.forgeStones -= cost;
    const rand = () => (rngLike?.next?.() ?? Math.random());
    const results = idxs.map(i => {
      const affix = entry.affixes[i];
      const prev = { ...affix };
      Object.assign(affix, this._rollAffix(entry, rand), { locked: false });
      return { idx: i, prev, affix };
    });
    return { success: true, results, cost };
  }

  /**
   * 从词条池随机抽一条（类型+数值）。generate / 升品补 roll / 洗练三处共用，
   * 避免生成端与洗练端的 roll 规则分裂（v7.3 教训）。
   * 数值 = range 内随机，品质越高越偏高区间（bias 0→1）。
   * @param {object} [fixedPool] 指定词条池项 → 只 roll 数值不抽类型（精炼用）
   *
   * v9.34：statFilter（由 UI 注入的回调 → 返回需排除的 stat 集合）。
   * 典型：暴击率撞 cap（75%）后再 roll 暴击词条 = 浪费——玩家刷了 14 条暴击全是废的，UI 无任何提示。
   * 引擎层不认识玩家状态，只认注入；未注入时行为不变。精炼（fixedPool）不受影响：锁类型刷数值是玩家主动选择。
   */
  _rollAffix(entry, rand = Math.random, fixedPool = null) {
    let pick;
    if (fixedPool) {
      pick = fixedPool;
    } else {
      let pool = ROLL_POOL;
      const excluded = this.statFilter?.();
      if (excluded?.size) {
        pool = ROLL_POOL.filter(p => !excluded.has(p.stat));
        if (!pool.length) pool = ROLL_POOL; // 全被排除时回退，防死循环
      }
      pick = pool[Math.floor(rand() * pool.length)];
    }
    const bias = entry.quality === 'white' ? 0 : QUALITY_ORDER.indexOf(entry.quality) / (QUALITY_ORDER.length - 1);
    const value = this._rollValue(pick, bias, rand);
    return { poolId: pick.id, name: pick.name, stat: pick.stat, type: pick.type, value, pct: !!pick.pct, locked: false };
  }

  /** 词条数值：range 内随机，0.4 随机 + 0.6 品质偏移（与原 roll 公式一致） */
  _rollValue(pick, bias, rand = Math.random) {
    const [lo, hi] = pick.range;
    return Math.round((lo + (hi - lo) * (0.4 * rand() + 0.6 * bias)) * 100) / 100;
  }

  /**
   * 精炼一条词条：**锁定词条类型，只重掷数值**（v9.17）。
   * 用途：洗练洗出想要的词条后，用精炼把数值刷高。锁定条（🔒）不可精炼。
   * 消耗 = 洗练价 × REFINE_COST_MULT，吃 VIP 折扣。
   * @returns {{ success: true, affix, prev, cost }|{ success: false, reason, cost? }}
   */
  static REFINE_COST_MULT = 1.5;

  getRefineCost(discount = 1) {
    return Math.max(1, Math.ceil(EquipmentForgeSystem.REROLL_COST * EquipmentForgeSystem.REFINE_COST_MULT * discount));
  }

  refineSlot(uid, affixIdx, rngLike, discount = 1) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry || !entry.affixes?.[affixIdx]) return { success: false, reason: 'no_roll' };
    const cost = this.getRefineCost(discount);
    if ((this.save.forgeStones || 0) < cost) return { success: false, reason: 'poor_stones', cost };
    const affix = entry.affixes[affixIdx];
    if (affix.locked) return { success: false, reason: 'locked', cost };
    const pool = ROLL_POOL.find(pl => pl.id === affix.poolId);
    if (!pool) return { success: false, reason: 'unknown_pool', cost };
    this.save.forgeStones -= cost;
    const rand = () => (rngLike?.next?.() ?? Math.random());
    const prev = { ...affix };
    const bias = entry.quality === 'white' ? 0 : QUALITY_ORDER.indexOf(entry.quality) / (QUALITY_ORDER.length - 1);
    affix.value = this._rollValue(pool, bias, rand);
    return { success: true, affix, prev, cost };
  }

  /** 锁定/解锁词条（洗练保护） */
  toggleLock(uid, affixIdx) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    const affix = entry?.affixes?.[affixIdx];
    if (!affix) return false;
    affix.locked = !affix.locked;
    return true;
  }

  // ===== 系列转移（v9.56）=====

  /**
   * 系列转移价（锻造石）：20 + tier × 5（3 阶 35 / 10 阶 70 / 16 阶 100），吃 VIP 折扣，向上取整。
   * 定价锚点：精炼 15⚒️（随机数值）/ 合成 3 件→1 件定向（继承多数）。转移是**确定性换系列**，
   * 必须明显贵于随机洗练、又不能贵过"100💎→50⚒️"折算后让免费玩家望而却步——按品阶递增让高阶装备的转移有分量。
   */
  static TRANSFER_BASE = 20;
  static TRANSFER_PER_TIER = 5;

  getTransferCost(tier = 1, discount = 1) {
    const base = EquipmentForgeSystem.TRANSFER_BASE + (tier || 1) * EquipmentForgeSystem.TRANSFER_PER_TIER;
    return Math.max(1, Math.ceil(base * discount));
  }

  /**
   * 把一件装备的套装系列换成玩家指定的目标系列（v9.56，用户："能不能通过钻石刷新出同一种"→ 低阶转移）。
   * 与洗练/合成的区别：**确定性、玩家指定**、不动词条。只允许"有系列 → 另一个系列"，
   * tier < SET_MIN_TIER 的装备按生成规则本来就不带系列，不允许凭空造（与补发规则一致）。
   * @param {string} uid
   * @param {string} targetSetId EQUIPMENT_SETS 的 key
   * @returns {{ success: true, entry, prevSet, cost }|{ success: false, reason, cost? }}
   *   reason: no_entry | no_set（无系列可转）| same_set | bad_target | poor_stones
   */
  transferSet(uid, targetSetId, discount = 1) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry) return { success: false, reason: 'no_entry' };
    if (!entry.setId || !EQUIPMENT_SETS[entry.setId]) return { success: false, reason: 'no_set' };
    if (!EQUIPMENT_SETS[targetSetId]) return { success: false, reason: 'bad_target' };
    if (entry.setId === targetSetId) return { success: false, reason: 'same_set' };
    const cost = this.getTransferCost(entry.tier, discount);
    if ((this.save.forgeStones || 0) < cost) return { success: false, reason: 'poor_stones', cost };
    this.save.forgeStones -= cost;
    const prevSet = entry.setId;
    entry.setId = targetSetId;
    return { success: true, entry, prevSet, cost };
  }

  // ===== 合成：3 同部位同品质 → 同部位高两档品质（词条全重新 roll）=====

  combine(uids) {
    if (!Array.isArray(uids) || uids.length !== 3) return { success: false, reason: 'need_three' };
    const entries = uids.map(uid => this.save.inventory.find(i => i.uid === uid));
    if (entries.some(e => !e)) return { success: false, reason: 'missing' };
    const equippedUids = new Set(Object.values(this._equippedMap || {}));
    if (entries.some(e => equippedUids.has(e.uid))) return { success: false, reason: 'equipped' };
    const slot = entries[0].slot;
    if (!entries.every(e => e.slot === slot)) return { success: false, reason: 'mismatch' };
    const qIdxs = entries.map(e => QUALITY_ORDER.indexOf(e.quality));
    const maxTier = Math.max(...entries.map(e => e.tier || 1));
    const outQ = Math.min(QUALITY_ORDER.length - 1, Math.max(...qIdxs) + 1); // 升一档
    if (Math.max(...qIdxs) >= QUALITY_ORDER.length - 1) return { success: false, reason: 'max_quality' };

    const uidSet = new Set(uids);
    this.save.inventory = this.save.inventory.filter(i => !uidSet.has(i.uid));
    // v9.53 套装继承：3 件里 ≥2 件同系列 → 继承该系列；否则随机（generate 内按 tier 决定是否带套装）
    const setVotes = {};
    for (const e of entries) if (e.setId) setVotes[e.setId] = (setVotes[e.setId] || 0) + 1;
    const winner = Object.entries(setVotes).sort((a, b) => b[1] - a[1])[0];
    const inheritSet = winner && winner[1] >= 2 ? winner[0] : undefined;
    const entry = this.generate({ slot, tier: maxTier, quality: QUALITY_ORDER[outQ], setId: inheritSet });
    return { success: true, item: entry, rarity: entry.quality };
  }

  // ===== 分解：金币 + 锻造石 =====

  getScrapValue(uid) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry) return 0;
    const qIdx = QUALITY_ORDER.indexOf(entry.quality);
    return (RARITY_REFUND[entry.quality] || 50) + (entry.tier || 1) * 20;
  }

  getScrapStones(uid) {
    const entry = this.save.inventory.find(i => i.uid === uid);
    if (!entry) return 0;
    return (QUALITY_ORDER.indexOf(entry.quality) + 1) * 5;
  }

  scrap(uid) {
    if (!this.save.inventory.some(i => i.uid === uid)) return { gold: 0, stones: 0 };
    const gold = this.getScrapValue(uid);
    const stones = this.getScrapStones(uid);
    this.save.inventory = this.save.inventory.filter(i => i.uid !== uid);
    return { gold, stones };
  }

  /**
   * 一键分解的候选筛选（v9.58，纯逻辑）：
   *  - 品质 ≤ maxQuality（QUALITY_ORDER 序：white < green < blue < …）
   *  - 品阶 ≤ maxTier
   *  - 排除穿戴中（equippedMap 的值集合）和词条锁定件（affixes 里有 locked）
   * 不修改存档；执行用 scrapBulk。
   * @returns {object[]} 命中的库存条目
   */
  findScrapCandidates({ maxQuality = 'blue', maxTier = 1, equippedMap = null } = {}) {
    const qIdx = QUALITY_ORDER.indexOf(maxQuality);
    const cap = qIdx < 0 ? QUALITY_ORDER.length - 1 : qIdx;
    const worn = new Set(Object.values(equippedMap || this._equippedMap || {}));
    return this.save.inventory.filter(it => {
      if (worn.has(it.uid)) return false;
      if ((it.tier || 1) > maxTier) return false;
      if (QUALITY_ORDER.indexOf(it.quality) > cap) return false;
      if ((it.affixes || []).some(a => a.locked)) return false;
      return true;
    });
  }

  /**
   * 一键分解预览：候选件数 + 总收益（不改存档）
   * @returns {{ count: number, gold: number, stones: number, items: object[] }}
   */
  previewScrapBulk(filter) {
    const items = this.findScrapCandidates(filter);
    return {
      count: items.length,
      gold: items.reduce((a, it) => a + this.getScrapValue(it.uid), 0),
      stones: items.reduce((a, it) => a + this.getScrapStones(it.uid), 0),
      items,
    };
  }

  /**
   * 一键分解执行：按 findScrapCandidates 口径移除并结算收益（只动库存；金币/锻造石由调用方入账——与单件 scrap 同约定）
   * @returns {{ count: number, gold: number, stones: number }}
   */
  scrapBulk(filter) {
    const items = this.findScrapCandidates(filter);
    if (items.length === 0) return { count: 0, gold: 0, stones: 0 };
    const gold = items.reduce((a, it) => a + this.getScrapValue(it.uid), 0);
    const stones = items.reduce((a, it) => a + this.getScrapStones(it.uid), 0);
    const ids = new Set(items.map(it => it.uid));
    this.save.inventory = this.save.inventory.filter(it => !ids.has(it.uid));
    return { count: items.length, gold, stones };
  }

  /** 兼容：未入库件分解价 */
  getScrapValueForNew(qualityOrRefId) {
    return RARITY_REFUND[qualityOrRefId] || 50;
  }

  // ===== 战斗 modifiers：基础攻击 + 部位强化 + 品质技能加成 + 附加词条 =====

  /** 部位强化每级加成默认值（可被 balance.attackPower.forgeAtkPerLevel 覆盖） */
  static FORGE_ATK_PER_LEVEL = 5;

  getEquippedModifiers(equippedMap = {}) {
    const mods = [];
    for (const [slot, uid] of Object.entries(equippedMap)) {
      const entry = this.save.inventory.find(i => i.uid === uid);
      if (!entry) continue;
      // 基础攻击力（底盘）
      mods.push({
        id: `baseatk_${entry.uid}`,
        source: 'equipment',
        stat: 'baseAttack',
        type: 'add',
        value: this.getBaseAttack(entry),
      });
      // 部位强化（槽位继承：挂部位不挂装备，换装保留）
      // v9.19 修复：此前只在 getTotalPower 评分里计入，战斗管线漏接 → 花金币强化零实战效果
      const forgeLv = this.getSlotLevel(slot);
      if (forgeLv > 0) {
        mods.push({
          id: `forge_${slot}`,
          source: 'equipment',
          stat: 'baseAttack',
          type: 'add',
          value: forgeLv * this.forgeAtkPerLevel,
        });
      }
      // 附加词条：仅管线词条（add / mul_pct / mul）进 mods。
      // v9.47：type:'special' 一律不进——此前只跳过 gunDamage/instantKill/teleport 3 个，六系元素/对负面怪/
      // 对高血怪 5 个 special 被推进管线，ModifierPipeline.resolve 不认 special → 静默丢弃零效果
      // （词条池 14 条里 7 条 special，合出的高品装备越容易撞上 → "合成不生效"）。现由 getSpecials 聚合。
      for (const a of entry.affixes || []) {
        if (a.type === 'special' || SPECIAL_STATS.has(a.stat)) continue;
        mods.push({
          id: `affix_${entry.uid}_${a.poolId}`,
          source: 'equipment',
          stat: a.stat,
          type: a.type,
          value: a.pct ? a.value / 100 : a.value,
        });
      }
      // 品质技能伤害加成
      const skillBonus = QUALITY_SKILL_BONUS[entry.quality] || 0;
      if (skillBonus > 0) {
        mods.push({ id: `quality_bonus_${entry.uid}`, source: 'quality', stat: 'damage', type: 'mul_pct', value: skillBonus });
      }
    }
    // v9.53 套装：4 件档（所有伤害 % + 攻击力）进管线。元素/枪械类在 getSpecials 聚合（铁律 10：两处都要加）
    const setTotals = this.getSetTotals(equippedMap);
    if (setTotals.damagePct > 0) {
      mods.push({ id: 'set_bonus_damage', source: 'set', stat: 'damage', type: 'mul_pct', value: setTotals.damagePct / 100 });
    }
    if (setTotals.baseAttack > 0) {
      mods.push({ id: 'set_bonus_atk', source: 'set', stat: 'baseAttack', type: 'add', value: setTotals.baseAttack });
    }
    return mods;
  }

  /**
   * 特殊词条聚合（v9.47 接入战斗：此前返回值从未被 GameState 消费）。
   * 形状与 GemSystem.getAllModifiers 的 specials 同构（elements 枪械/对负面/对高血），
   * GameState._collectAllMods 把它合并进 gemSpecials——装备与宝石同类词条在同一乘区相加。
   * 百分比词条保持百分数（20 = +20%），与宝石 specials 口径一致。
   * v9.53：套装 2 件档（元素）/ 6 件档（元素）一并聚合进来。
   * v9.57：6 件档系列专属效果聚合为 `setSix`（子键 = SET_SIX_PIECE 字段 + setElementCd{element: v}）：
   *  - burnAmp/freezeAmp/stunAmp/knockAmp/resistPierce/gunPierce：全元素通用，GameState 直接读
   *  - cdReduce 是**元素限定**（聚能只给能量技能）→ 单独放 setElementCd，不与宝石的全局 cdReduce 混
   * GameState._mergeEquipSpecials 需把 setSix 并入（铁律 10：聚合 + 消费两处都加）。
   */
  getSpecials(equippedMap = {}) {
    const specials = { instantKill: 0, teleport: 0, gunDamage: 0, debuffTargetDamage: 0, highHpTargetDamage: 0, elements: {} };
    for (const uid of Object.values(equippedMap)) {
      const entry = this.save.inventory.find(i => i.uid === uid);
      for (const a of entry?.affixes || []) {
        if (a.stat === 'instantKill') specials.instantKill = Math.max(specials.instantKill, a.value);
        else if (a.stat === 'teleport') specials.teleport = Math.max(specials.teleport, a.value);
        else if (a.stat === 'gunDamage') specials.gunDamage += a.value;
        else if (a.stat === 'debuffTargetDamage') specials.debuffTargetDamage += a.value;
        else if (a.stat === 'highHpTargetDamage') specials.highHpTargetDamage += a.value;
        else if (typeof a.stat === 'string' && a.stat.startsWith('element_')) {
          const el = a.stat.replace('element_', '');
          specials.elements[el] = (specials.elements[el] || 0) + a.value;
        }
      }
    }
    const setTotals = this.getSetTotals(equippedMap);
    for (const [el, v] of Object.entries(setTotals.element)) specials.elements[el] = (specials.elements[el] || 0) + v;
    specials.gunDamage += setTotals.gunDamage;
    // v9.57 6 件档系列专属：只在有激活时挂 setSix（老存档/低阶零回归——形状不变）
    const six = setTotals.six;
    if (six && Object.keys(six).length) {
      specials.setSix = {};
      for (const [k, v] of Object.entries(six)) {
        if (k === 'cdReduce') {
          // 元素限定：找到激活 cdReduce 的系列，按其 element 记
          specials.setSix.setElementCd = specials.setSix.setElementCd || {};
          for (const { set, pieces } of setTotals.sets) {
            if (pieces >= 6 && SET_SIX_PIECE[set.id]?.cdReduce && set.element) {
              specials.setSix.setElementCd[set.element] = (specials.setSix.setElementCd[set.element] || 0) + v;
            }
          }
        } else {
          specials.setSix[k] = (specials.setSix[k] || 0) + v;
        }
      }
    }
    return specials;
  }

  setEquippedMap(map) {
    this._equippedMap = map || {};
  }

  // ===== 枪械研发（不变）=====

  getResearchCost() {
    const lv = this.save.gunResearch?.level || 0;
    return 10 + lv * 5;
  }

  upgradeResearch(notes) {
    if (!this.save.gunResearch) this.save.gunResearch = { level: 0 };
    const cost = this.getResearchCost();
    if ((notes || 0) < cost) return { success: false, reason: 'poor_notes', cost };
    this.save.gunResearch.level++;
    return { success: true, level: this.save.gunResearch.level, cost };
  }

  getResearchMultiplier() {
    const lv = this.save.gunResearch?.level || 0;
    return 1 + lv * 0.05;
  }
}
