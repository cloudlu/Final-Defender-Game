import enemiesData from '../data/enemies.json';
import bossData from '../data/boss.json';
import { Player } from './Player.js';

/**
 * CounterHint：根据关卡敌情生成"应对策略"提示（纯逻辑，v9.58）。
 *
 * 用户："进入每次关卡是不是应该根据关卡怪物提示一下什么样的应对策略（技能选择）比较合理"。
 * 简报面板此前只显示 brief 文案，没有任何敌情信息。
 *
 * 数据口径（只读引擎**实际消费**的字段，不读 description 文字——description 与引擎字段已有漂移）：
 *  - enemies.json: weak / resist / elementImmune / burnImmune / stunImmune / negativeTimeResist / behavior.type / speed / hp
 *  - boss.json:    weak / resist / elementImmune / freezeHeal / healOnHurt / skills
 *  - Player.skills: element / baseEffect.type / type（技能表唯一来源，不在这里手抄技能元数据）
 *
 * 元素伤害口径（Enemy.takeDamage）：mult = 1 - resist[el] + weak[el]；elementImmune && element → 0 伤害，
 * **物理系技能也带 element='physical' 所以同样被免疫**——只有枪械 attack（无 element）能打元素破解者。
 *
 * 输出 ≤max 条 { tag, text, skills: [skillId] }；tag ≤ 6 字、text 单行 ≤ MAX_UNITS 全宽当量
 * （中文无空格，Phaser wordWrap 不会自动断行——长度必须在这里保证，实机截图 v958-brief-S1-40 抓到过行重叠）。
 */

const ELEMENT_CN = { fire: '火', ice: '冰', electric: '电', wind: '风', energy: '能量', physical: '物理' };
const ELEMENT_ORDER = ['fire', 'ice', 'electric', 'wind', 'energy', 'physical'];

/** 一条提示文案的最大宽度（全宽当量：CJK/emoji = 1，ASCII = 0.55）。简报 11px 字：tag 列 76 + 文本 ≤ 34 当量 ≈ 374px < 可用 392px */
export const MAX_UNITS = 34;

/** 估算字符串的全宽当量（CJK / 全角符号 / emoji 按 1，其余 0.55） */
export function textUnits(str) {
  let u = 0;
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c >= 0x1100 && !(c >= 0xff61 && c <= 0xff9f)) u += 1;      // CJK / 全角 / emoji 区
    else if (c >= 0x2000 && c <= 0x27bf) u += 1;                     // 杂项符号（⚠️✓ 等）
    else u += 0.55;
  }
  return Math.round(u * 100) / 100;
}

/** 元素 → 技能表里该元素的主动技能 id（排除 passive/gun） */
function skillsByElement(skills) {
  const map = {};
  for (const s of skills) {
    if (!s.element || s.type === 'passive' || s.type === 'gun') continue;
    (map[s.element] = map[s.element] || []).push(s);
  }
  return map;
}

/** 控制类型 → 技能表里带该 baseEffect 的主动技能 */
function skillsByControl(skills) {
  const map = {};
  for (const s of skills) {
    if (s.type === 'passive' || s.type === 'gun' || !s.baseEffect) continue;
    (map[s.baseEffect.type] = map[s.baseEffect.type] || []).push(s);
  }
  return map;
}

/** 技能短名带图标（UI 直接显示） */
const skillLabel = (s) => `${s.icon}${s.name}`;

/** 多个技能用 / 连接 */
const joinSkills = (list) => list.map(skillLabel).join('/');

/** 按基础伤害降序（"高系数"推荐用；技能表顺序不是强度顺序） */
const byDamage = (list) => [...list].sort((a, b) => (b.baseDamage || 0) - (a.baseDamage || 0));

/**
 * 终极宽度保障：超过 MAX_UNITS 的文案从尾部截断并加 "…"（按全宽当量逐字符累计）。
 * 各分支已尽量在构造时控制长度；这里是任何输入（长敌名/以后新增技能）都不压行的最后防线。
 */
export function clampText(text, max = MAX_UNITS) {
  if (textUnits(text) <= max) return text;
  let u = textUnits('…'), out = '';
  for (const ch of text) {
    const nu = Math.round((u + textUnits(ch)) * 100) / 100; // 取整：0.55 累加 60 次会漂到 33.9999…导致少放一个
    if (nu > max) break;
    out += ch; u = nu;
  }
  return out + '…';
}

/**
 * 汇总一个敌人配置的弱点元素（weak 值越大越弱：0.5 = +50% 伤害，2 = +200%）
 * @returns {{ strong: string[], immune: boolean, resisted: string[] }}
 */
function weakProfile(cfg) {
  const strong = [];
  if (cfg.weak) {
    for (const [el, v] of Object.entries(cfg.weak)) {
      if (v > 0) strong.push({ el, v });
    }
    strong.sort((a, b) => b.v - a.v);
  }
  const resisted = [];
  if (cfg.resist) {
    for (const [el, v] of Object.entries(cfg.resist)) {
      // resist 值语义：enemies.json 里 0.5 = 减 50%（小怪）；boss.json 里 1 = 免疫 100%（看 _hitEnemy 的 r(1-p) 口径）
      if (v > 0) resisted.push(el);
    }
  }
  return { strong: strong.map(s => s.el), immune: !!cfg.elementImmune, resisted };
}

/** 是否"控制抗性"敌人（控制技能收益低）。只认引擎字段：stunImmune / negativeTimeResist≥1 / negativeResist */
function controlResistant(cfg) {
  return !!cfg.stunImmune || !!cfg.negativeResist || (cfg.negativeTimeResist || 0) >= 1;
}

/** 是否"回复/复活类"（需要爆发单点，拖久了白打） */
function isRegenerator(cfg) {
  const b = cfg.behavior?.type;
  return b === 'heal_aura' || b === 'revive3' || b === 'bandage_heal' || b === 'vampire' || !!cfg.healOnHurt;
}

/** 是否"快速突进类"（到墙快，需要减速/击退拖时间） */
function isRusher(cfg) {
  const b = cfg.behavior?.type;
  return b === 'dash' || b === 'explode' || (cfg.speed || 0) >= 1.8;
}

/** 是否"肉盾"（血厚走得慢，需要高系数而非控制） */
function isTank(cfg) {
  return (cfg.hp || 0) >= 500 && (cfg.speed || 0) <= 0.9;
}

/** 敌人名列表：1 个 → 名；多个 → "首名等N种" */
function nameList(cfgs) {
  return cfgs.length > 1 ? `${cfgs[0].name}等${cfgs.length}种` : cfgs[0].name;
}

/**
 * 生成应对策略。
 * @param {{ enemyWaves: string[][], bossId?: string|null }} levelRuntime LevelManager.startLevel 的返回（或无尽 composer 的壳）
 * @param {object} [opts]
 * @param {object[]} [opts.enemies] 敌人表（默认 enemies.json）
 * @param {object[]} [opts.bosses] BOSS 表（默认 boss.json）
 * @param {object[]} [opts.skills] 技能表（默认 Player 技能表）
 * @param {number} [opts.max] 最多返回几条（默认 3）
 * @returns {{ tag: string, text: string, skills: string[] }[]}
 */
export function buildCounterHints(levelRuntime, opts = {}) {
  if (!levelRuntime || !Array.isArray(levelRuntime.enemyWaves)) return [];
  const enemies = opts.enemies || enemiesData;
  const bosses = opts.bosses || (Array.isArray(bossData) ? bossData : bossData.bosses);
  const skills = opts.skills || new Player().skills;
  const max = opts.max ?? 3;
  const byId = new Map(enemies.map(e => [e.id, e]));

  // 1. 聚合本关敌人（去重；出现波数 = 权重）
  const weight = new Map();
  for (const wave of levelRuntime.enemyWaves) {
    if (!Array.isArray(wave)) continue;
    for (const id of new Set(wave)) {
      if (id === 'BOSS') continue;
      if (byId.has(id)) weight.set(id, (weight.get(id) || 0) + 1);
    }
  }
  const bossCfg = levelRuntime.bossId ? bosses.find(b => b.id === levelRuntime.bossId) : null;
  const cfgs = [...weight.keys()].map(id => byId.get(id));
  if (cfgs.length === 0 && !bossCfg) return [];

  const byEl = skillsByElement(skills);
  const byCtl = skillsByControl(skills);
  const pick = (list, n = 2) => (list || []).slice(0, n);

  // 2. 元素弱点/抗性统计（按出现权重）
  const weakScore = {}, resistScore = {};
  let immuneW = 0, totalW = 0; // 小怪口径
  for (const cfg of cfgs) {
    const w = weight.get(cfg.id);
    totalW += w;
    const p = weakProfile(cfg);
    if (p.immune) { immuneW += w; continue; }
    for (const el of p.strong) weakScore[el] = (weakScore[el] || 0) + w;
    for (const el of p.resisted) resistScore[el] = (resistScore[el] || 0) + w;
  }
  let bossW = 0;
  if (bossCfg && !bossCfg.elementImmune) {
    // BOSS 免疫元素的情况在 2a 单独处理，这里不计入小怪统计
    const p = weakProfile(bossCfg);
    bossW = Math.max(2, totalW * 0.3); // BOSS 弱点权重 ≥ 2 波
    for (const el of p.strong) weakScore[el] = (weakScore[el] || 0) + bossW;
    for (const el of p.resisted) resistScore[el] = (resistScore[el] || 0) + bossW;
  }
  const allW = totalW + bossW; // 含 BOSS 的总权重（抗性占比判断用）

  const hints = [];

  // 2a. 元素免疫（Enemy.takeDamage：elementImmune && element → 0 伤害，物理系也算元素！只有枪械 attack 无 element 能打）
  //     - BOSS 免疫：决定性特征，不受小怪稀释（BOSS 带元素技能全部无效，必须提示）
  //     - 小怪免疫：出现波数占比 ≥ 40% 才提示
  const bossImmune = !!bossCfg?.elementImmune;
  const hordeImmune = immuneW > 0 && immuneW >= totalW * 0.4;
  if (bossImmune || hordeImmune) {
    const list = pick(skills.filter(s => s.type === 'passive'), 2);
    const who = bossImmune ? `BOSS${bossCfg.name}免疫元素(含物理)` : '多数敌人免疫元素(含物理)';
    hints.push({
      tag: '🚫元素无效',
      text: `${who}——靠枪械，优先：${joinSkills(list)}`,
      skills: list.map(s => s.id),
    });
  }
  if (!bossImmune) {
    // 2b. 最有效弱点元素
    const bestWeak = ELEMENT_ORDER.filter(el => weakScore[el] > 0).sort((a, b) => weakScore[b] - weakScore[a]);
    if (bestWeak.length) {
      const el = bestWeak[0];
      const list = pick(byEl[el], 2);
      if (list.length) {
        const who = bossCfg?.weak?.[el] ? `BOSS${bossCfg.name}弱${ELEMENT_CN[el]}` : `敌人弱${ELEMENT_CN[el]}`;
        hints.push({
          tag: `🎯弱${ELEMENT_CN[el]}`,
          text: `${who}——优先：${joinSkills(list)}`,
          skills: list.map(s => s.id),
        });
      }
    }
    // 2c. 被抵抗的元素（只提醒前 1 个，且只在该元素有技能可选时提醒）
    const badEl = ELEMENT_ORDER.filter(el => resistScore[el] > 0 && !weakScore[el] && byEl[el]?.length)
      .sort((a, b) => resistScore[b] - resistScore[a])[0];
    if (badEl && resistScore[badEl] >= allW * 0.3) {
      hints.push({
        tag: `⚠️抗${ELEMENT_CN[badEl]}`,
        text: `多数敌人抗${ELEMENT_CN[badEl]}——${joinSkills(byEl[badEl])}收益低`,
        skills: [],
      });
    }
  }

  // 3. 冻结回血（BOSS freezeHeal）：冰控反而帮它回血——单独一条，优先级高（玩家直觉是"强控克 BOSS"）
  if (bossCfg?.freezeHeal) {
    const iceCtl = [...pick(byCtl.freeze, 2)];
    hints.push({
      tag: '⚠️勿冰冻',
      text: `冰冻会让${bossCfg.name}回血——别带${joinSkills(iceCtl)}`,
      skills: [],
    });
  }

  // 4. 回复/复活类 → 爆发单点
  const regenCfgs = cfgs.filter(isRegenerator);
  if (regenCfgs.length || (bossCfg && bossCfg.healOnHurt)) {
    const burst = skills.filter(s => s.type === 'guided' || s.type === 'beam' || (s.type === 'pierceLine' && s.element === 'physical'));
    const list = pick(burst, 2);
    const names = [...regenCfgs.map(c => c.name), ...(bossCfg && bossCfg.healOnHurt ? [bossCfg.name] : [])];
    hints.push({
      tag: '🩸禁疗',
      text: `${names.length > 1 ? `${names[0]}等${names.length}种` : names[0]}会回血——爆发秒杀：${joinSkills(list)}`,
      skills: list.map(s => s.id),
    });
  }

  // 5. 快速突进类 → 控制/减速
  const rushers = cfgs.filter(isRusher);
  const rushW = rushers.reduce((a, c) => a + weight.get(c.id), 0);
  const ctlResistW = cfgs.filter(controlResistant).reduce((a, c) => a + weight.get(c.id), 0);
  if (rushers.length && rushW > 0 && ctlResistW < totalW * 0.5) {
    // 先 3 种控制各取 1；放不进一行就退到 2 种（冻结 + 减速）再退到 1 种
    const order = [...pick(byCtl.freeze, 1), ...pick(byCtl.slow, 1), ...pick(byCtl.knockback, 1)];
    const why = rushers.some(c => c.behavior?.type === 'explode') ? '冲得快/会自爆' : '冲得快';
    const head = `${nameList(rushers)}${why}——控住：`;
    let ctl = [];
    for (const n of [3, 2, 1]) {
      ctl = order.slice(0, n);
      if (textUnits(head + joinSkills(ctl)) <= MAX_UNITS) break;
    }
    if (ctl.length) {
      hints.push({
        tag: '⏱拖时间',
        text: `${head}${joinSkills(ctl)}`,
        skills: ctl.map(s => s.id),
      });
    }
  }

  // 6. 肉盾 → 高系数物理/穿透（按基础伤害降序：空投 60 > 装甲车 55 > 气刃 32；技能表顺序不是强度顺序）
  const tanks = cfgs.filter(isTank);
  if (tanks.length) {
    const heavy = byDamage(skills.filter(s => s.type === 'airstrike' || s.type === 'sweep' || s.id === 'airblade'));
    const list = pick(heavy, 2);
    if (list.length) {
      hints.push({
        tag: '🛡️破甲',
        text: `${nameList(tanks)}血厚——带高系数：${joinSkills(list)}`,
        skills: list.map(s => s.id),
      });
    }
  }

  // 7. 通用兜底：关卡敌人太少没有任何特征 → 建议清潮 AOE
  if (hints.length === 0) {
    const aoe = skills.filter(s => (s.baseAoe || 0) >= 2 && s.type !== 'passive' && s.type !== 'gun');
    const list = pick(aoe, 2);
    if (list.length) {
      hints.push({
        tag: '💥清潮',
        text: `以杂兵为主——范围技能效率最高：${joinSkills(list)}`,
        skills: list.map(s => s.id),
      });
    }
  }

  // 终极宽度保障（各分支已尽量控制；长敌名/以后新增长技能名也不压行）
  return hints.slice(0, max).map(h => ({ ...h, text: clampText(h.text) }));
}
