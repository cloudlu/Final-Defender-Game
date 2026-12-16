import { describe, it, expect } from 'vitest';
import { buildCounterHints, textUnits, clampText, MAX_UNITS } from './CounterHint.js';
import levelsData from '../data/levels.json';
import bossJson from '../data/boss.json';
import { Player } from './Player.js';

/**
 * v9.58 CounterHint 测试：
 *  ① 真实数据：每个剧情关都能产出 0~3 条提示，推荐的 skillId 都在 Player 技能表里，**文案单行宽度不超限**
 *     （实机 v958-brief-S1-40 抓到过文案超宽 + wordWrap 切坏 emoji 导致行重叠——中文无空格不会自动断行）
 *  ② 分支直达：元素弱点 / 元素免疫 / 冻结回血 / 回血类 / 快速突进 / 肉盾 / 兜底清潮
 *  ③ 反向：不该触发的元素不触发；BOSS 免疫时不出元素弱点提示（对 BOSS 无效，误导玩家）
 */

const bosses = bossJson.bosses;
const skills = new Player().skills;
const skillIds = new Set(skills.map(s => s.id));
const SKILL = Object.fromEntries(skills.map(s => [s.id, s]));

describe('textUnits 宽度估算', () => {
  it('CJK/emoji/全角 = 1，ASCII = 0.55', () => {
    expect(textUnits('中')).toBe(1);
    expect(textUnits('🎯')).toBe(1);
    expect(textUnits('（')).toBe(1);
    expect(textUnits('a')).toBe(0.55);
    expect(textUnits('BOSS')).toBe(2.2);
    expect(textUnits('BOSS元素破解者')).toBe(2.2 + 5);
    expect(textUnits('')).toBe(0);
  });
});

describe('CounterHint：真实数据遍历', () => {
  it('全部 200 关：每关提示 0~3 条，tag/text 非空，文案 ≤ MAX_UNITS，skills 都存在于技能表且不是枪械', () => {
    let withHint = 0;
    let maxUnits = 0;
    for (const lv of levelsData.levels) {
      const hints = buildCounterHints({ enemyWaves: lv.enemyWaves, bossId: lv.bossId }, { bosses, skills });
      expect(hints.length).toBeLessThanOrEqual(3);
      if (hints.length > 0) withHint++;
      for (const h of hints) {
        expect(h.tag).toMatch(/\S/);
        expect(h.tag.length).toBeLessThanOrEqual(6);
        expect(h.text.length).toBeGreaterThan(5);
        const u = textUnits(h.text);
        maxUnits = Math.max(maxUnits, u);
        expect(u, `${lv.id} "${h.text}" 宽 ${u}`).toBeLessThanOrEqual(MAX_UNITS);
        for (const id of h.skills) {
          expect(skillIds.has(id), `${lv.id} 推荐 ${id}`).toBe(true);
          expect(SKILL[id].type, `${lv.id} ${id}`).not.toBe('gun'); // 枪械是默认装备不是选项
        }
      }
    }
    expect(withHint).toBeGreaterThan(150); // 绝大多数关都有敌情可讲
    expect(maxUnits).toBeGreaterThan(MAX_UNITS * 0.6); // 真的走到了接近上限的文案（不是全都短到测不出问题）
  });

  it('S1-01（普通僵尸+迅捷鬣狗）：鬣狗弱冰 → 推荐冰系技能（干冰/冰暴）', () => {
    const lv = levelsData.levels[0];
    expect(lv.id).toBe('S1-01');
    const hints = buildCounterHints({ enemyWaves: lv.enemyWaves, bossId: lv.bossId }, { bosses, skills });
    const weak = hints.find(h => h.tag === '🎯弱冰');
    expect(weak).toBeTruthy();
    expect(weak.skills).toContain('dryice');
    expect(weak.skills).toContain('icestorm');
    expect(weak.text).toMatch(/敌人弱冰——优先：🧊干冰弹\/❄️冰暴发生器$/);
  });

  it('BOSS 关 S1-20（深海巨兽：弱电 50%、冻结回血）：推荐电系 + 独立一条「勿冰冻」警告', () => {
    const lv = levelsData.levels.find(l => l.id === 'S1-20');
    const hints = buildCounterHints({ enemyWaves: lv.enemyWaves, bossId: lv.bossId }, { bosses, skills });
    const weak = hints.find(h => h.tag === '🎯弱电');
    expect(weak).toBeTruthy();
    expect(weak.text).toMatch(/^BOSS深海巨兽弱电——优先：⚡电磁穿刺\/🔆跃迁电子$/);
    const noFreeze = hints.find(h => h.tag === '⚠️勿冰冻');
    expect(noFreeze).toBeTruthy();
    expect(noFreeze.text).toBe('冰冻会让深海巨兽回血——别带🧊干冰弹/❄️冰暴发生器');
    expect(noFreeze.skills).toEqual([]); // 是"别选"而不是"推荐"
    // 不再混进 🩸禁疗（freezeHeal 不是回血类敌人——那是 healOnHurt/heal_aura）
    expect(hints.some(h => h.tag === '🩸禁疗' && /深海巨兽/.test(h.text))).toBe(false);
  });

  it('S1-40（BOSS 元素破解者：免疫所有元素）：提示枪械强化被动，不出任何元素弱点提示', () => {
    const lv = levelsData.levels.find(l => l.id === 'S1-40');
    const hints = buildCounterHints({ enemyWaves: lv.enemyWaves, bossId: lv.bossId }, { bosses, skills });
    const imm = hints.find(h => h.tag === '🚫元素无效');
    expect(imm).toBeTruthy();
    expect(imm.text).toBe('BOSS元素破解者免疫元素(含物理)——靠枪械，优先：🔀连射/🎯穿透');
    expect(imm.skills.length).toBeGreaterThan(0);
    for (const id of imm.skills) {
      expect(SKILL[id].type).toBe('passive');
      expect(SKILL[id].element).toBeUndefined();
    }
    expect(hints.some(h => /^🎯弱/.test(h.tag))).toBe(false);
  });
});

describe('CounterHint：合成数据分支直达', () => {
  const E = (id, extra = {}) => ({ id, name: id, hp: 100, speed: 1, behavior: null, ...extra });
  const base = {
    enemies: [
      E('e_fire_weak', { name: '火弱怪', weak: { fire: 0.5 } }),
      E('e_immune', { name: '免元素怪', elementImmune: true }),
      E('e_healer', { name: '奶怪', behavior: { type: 'heal_aura' } }),
      E('e_regen', { name: '复活怪', behavior: { type: 'revive3' } }),
      E('e_rusher', { name: '冲刺怪', behavior: { type: 'dash' }, speed: 2.5 }),
      E('e_bomber', { name: '自爆怪', behavior: { type: 'explode' } }),
      E('e_tank', { name: '肉盾', hp: 900, speed: 0.5 }),
      E('e_ctrl_immune', { name: '免控怪', stunImmune: true, negativeTimeResist: 1 }),
      E('e_fly', { name: '飞行怪', behavior: { type: 'fly' }, speed: 1.2 }),
      E('e_plain', { name: '杂兵' }),
      E('e_fire_resist', { name: '抗火怪', resist: { fire: 0.5 }, weak: { ice: 0.5 } }),
    ],
    bosses: [{ id: 'b_x', name: '测试BOSS', skills: [], weak: {}, resist: {} }],
    skills,
  };

  it('空运行时 / 无 enemyWaves → []', () => {
    expect(buildCounterHints(null)).toEqual([]);
    expect(buildCounterHints({})).toEqual([]);
    expect(buildCounterHints({ enemyWaves: [] })).toEqual([]);
    expect(buildCounterHints({ enemyWaves: [['BOSS']] })).toEqual([]); // 只有 BOSS 关键字、无 bossId
    expect(buildCounterHints({ enemyWaves: [['unknown_enemy']] })).toEqual([]); // 敌人表里没有的 id 忽略
  });

  it('弱点分支：弱火怪 → 🎯弱火，推荐温压弹/燃油弹', () => {
    const h = buildCounterHints({ enemyWaves: [['e_fire_weak']] }, base);
    const w = h.find(x => x.tag === '🎯弱火');
    expect(w).toBeTruthy();
    expect(w.skills).toEqual(['thermobaric', 'fuelbomb']);
  });

  it('抗性分支：多数怪抗火且不弱火 → ⚠️抗火；若同时弱火则不算抗（weak 抵消 resist）', () => {
    const h = buildCounterHints({ enemyWaves: [['e_fire_resist'], ['e_fire_resist'], ['e_fire_resist']] }, base);
    expect(h.some(x => x.tag === '⚠️抗火')).toBe(true);
    // 弱火 + 抗火同一元素：weak 优先，不出 ⚠️
    const both = { ...base, enemies: [...base.enemies, E('e_both', { weak: { fire: 0.5 }, resist: { fire: 0.5 } })] };
    const h2 = buildCounterHints({ enemyWaves: [['e_both']] }, both);
    expect(h2.some(x => x.tag === '⚠️抗火')).toBe(false);
    expect(h2.some(x => x.tag === '🎯弱火')).toBe(true);
  });

  it('免疫分支：≥40% 敌人（按出现波数）元素免疫 → 🚫元素无效，只推荐枪械被动', () => {
    const h = buildCounterHints({ enemyWaves: [['e_immune'], ['e_plain']] }, base); // 各出现 1 波 → 50%
    const imm = h.find(x => x.tag === '🚫元素无效');
    expect(imm).toBeTruthy();
    expect(imm.text).toMatch(/^多数敌人免疫元素/);
    expect(imm.skills.every(id => SKILL[id].type === 'passive')).toBe(true);
    // 只有一只免疫怪 + 大量普通怪（<40%，按出现波数计）→ 不触发
    const h2 = buildCounterHints({ enemyWaves: [['e_immune'], ['e_plain'], ['e_plain'], ['e_plain'], ['e_plain'], ['e_plain']] }, base);
    expect(h2.some(x => x.tag === '🚫元素无效')).toBe(false);
  });

  it('BOSS 元素免疫不受小怪稀释：哪怕 10 波小怪都不免疫，BOSS 免疫就必须提示；且不再推荐元素弱点', () => {
    const bosses = [{ id: 'b_imm', name: '免元素BOSS', skills: [], elementImmune: true }];
    const waves = Array.from({ length: 10 }, () => ['e_fire_weak']);
    const h = buildCounterHints({ enemyWaves: waves, bossId: 'b_imm' }, { ...base, bosses });
    const imm = h.find(x => x.tag === '🚫元素无效');
    expect(imm).toBeTruthy();
    expect(imm.text).toMatch(/^BOSS免元素BOSS免疫元素/);
    expect(h.some(x => x.tag === '🎯弱火')).toBe(false);
  });

  it('回血分支：heal_aura/revive3/BOSS healOnHurt → 🩸禁疗，推荐制导激光/高能射线类爆发', () => {
    const h = buildCounterHints({ enemyWaves: [['e_healer', 'e_regen', 'e_plain']] }, base);
    const r = h.find(x => x.tag === '🩸禁疗');
    expect(r).toBeTruthy();
    expect(r.text).toBe('奶怪等2种会回血——爆发秒杀：📡高能射线/🔦制导激光');
    expect(r.skills).toEqual(['ray', 'guidedlaser']);
    const bossHeal = buildCounterHints({ enemyWaves: [['e_plain']], bossId: 'b_x' }, { ...base, bosses: [{ id: 'b_x', name: '回血BOSS', skills: [], healOnHurt: true }] });
    expect(bossHeal.some(x => x.tag === '🩸禁疗' && /^回血BOSS会回血/.test(x.text))).toBe(true);
  });

  it('BOSS freezeHeal → 独立 ⚠️勿冰冻 行（不是 🩸禁疗）', () => {
    const bosses = [{ id: 'b_fz', name: '冰回BOSS', skills: [], freezeHeal: true }];
    const h = buildCounterHints({ enemyWaves: [['e_plain']], bossId: 'b_fz' }, { ...base, bosses });
    const fz = h.find(x => x.tag === '⚠️勿冰冻');
    expect(fz).toBeTruthy();
    expect(fz.text).toBe('冰冻会让冰回BOSS回血——别带🧊干冰弹/❄️冰暴发生器');
    expect(h.some(x => x.tag === '🩸禁疗')).toBe(false);
  });

  it('控制分支：冲刺/自爆怪 → ⏱拖时间（冻结/减速/击退各取 1，放不下退到 2 个）；过半敌人免控则不出', () => {
    const h = buildCounterHints({ enemyWaves: [['e_rusher', 'e_bomber', 'e_plain']] }, base);
    const c = h.find(x => x.tag === '⏱拖时间');
    expect(c).toBeTruthy();
    // "冲刺怪等2种冲得快/会自爆——控住：3 技能" = 35.1 当量 > 34 → 退到 2 个技能（冻结 + 减速），不硬截断
    expect(c.text).toBe('冲刺怪等2种冲得快/会自爆——控住：🧊干冰弹/🛸无人机冲击');
    expect(c.skills).toEqual(['dryice', 'drone']);
    // 没有自爆怪（head 短 4 当量）时 3 个技能放得下
    const shortNamed = [E('e_r1', { name: '胆小僵尸', behavior: { type: 'dash' }, speed: 2 }), E('e_r2', { name: '撑杆僵尸', behavior: { type: 'dash' }, speed: 2.4 })];
    const h3 = buildCounterHints({ enemyWaves: [['e_r1', 'e_r2', 'e_plain']] }, { ...base, enemies: shortNamed });
    const c3 = h3.find(x => x.tag === '⏱拖时间');
    expect(c3.text).toBe('胆小僵尸等2种冲得快——控住：🧊干冰弹/🛸无人机冲击/🌪️旋风加农');
    expect(c3.skills).toEqual(['dryice', 'drone', 'cyclone']);
    expect(textUnits(c3.text)).toBeLessThanOrEqual(MAX_UNITS);
    // 免控怪过半 → 不推荐控制
    const h2 = buildCounterHints({ enemyWaves: [['e_rusher', 'e_ctrl_immune', 'e_ctrl_immune']] }, base);
    expect(h2.some(x => x.tag === '⏱拖时间')).toBe(false);
  });

  it('fly 行为不算控制抗性（Enemy.js/GameState 没有任何 fly 免控逻辑，只在 description 里写着）', () => {
    const h = buildCounterHints({ enemyWaves: [['e_rusher', 'e_fly', 'e_fly']] }, base);
    expect(h.some(x => x.tag === '⏱拖时间')).toBe(true); // 若 fly 被当免控，2/3 免控 → 不出
  });

  it('肉盾分支：hp≥500 且 speed≤0.9 → 🛡️破甲，按基础伤害降序推荐空投轰炸(60)/装甲车(55)', () => {
    const h = buildCounterHints({ enemyWaves: [['e_tank', 'e_plain']] }, base);
    const t = h.find(x => x.tag === '🛡️破甲');
    expect(t).toBeTruthy();
    expect(t.skills).toEqual(['airstrike', 'vehicle']);
    expect(t.text).toBe('肉盾血厚——带高系数：🎯空投轰炸/🚛装甲车');
  });

  it('拖时间：3 种控制放不进一行时退到 2 种（真实数据 S1-06 "胆小僵尸等2种…旋风加农" 曾超 34.65 当量）', () => {
    const longNamed = [E('e_rush_long', { name: '胆小僵尸', behavior: { type: 'explode' }, speed: 2 }), E('e_rush_long2', { name: '撑杆僵尸', behavior: { type: 'dash' }, speed: 2.4 })];
    const h = buildCounterHints({ enemyWaves: [['e_rush_long', 'e_rush_long2', 'e_plain']] }, { ...base, enemies: longNamed });
    const c = h.find(x => x.tag === '⏱拖时间');
    expect(c).toBeTruthy();
    expect(c.skills).toEqual(['dryice', 'drone']); // 退到 2 种，仍 ≤ MAX_UNITS
    expect(textUnits(c.text)).toBeLessThanOrEqual(MAX_UNITS);
    expect(c.text).not.toMatch(/…$/); // 是减少技能数，不是硬截断
  });

  it('兜底：全是无特征杂兵 → 💥清潮，推荐 AOE（温压弹/燃油弹）', () => {
    const h = buildCounterHints({ enemyWaves: [['e_plain'], ['e_plain']] }, base);
    expect(h.length).toBe(1);
    expect(h[0].tag).toBe('💥清潮');
    expect(h[0].skills.length).toBeGreaterThan(0);
    expect(SKILL[h[0].skills[0]].baseAoe).toBeGreaterThanOrEqual(2);
  });

  it('max 参数：超过上限时截断；上限内不重复同 tag', () => {
    const h = buildCounterHints({ enemyWaves: [['e_healer', 'e_rusher', 'e_tank', 'e_plain']] }, { ...base, max: 1 });
    expect(h.length).toBe(1);
    const full = buildCounterHints({ enemyWaves: [['e_healer', 'e_rusher', 'e_tank', 'e_plain']] }, base);
    expect(full.length).toBe(3);
    expect(new Set(full.map(x => x.tag)).size).toBe(3);
  });

  it('BOSS 弱点计入统计且文案点名 BOSS 名', () => {
    const bosses = [{ id: 'b_fire', name: '火弱BOSS', skills: [], weak: { fire: 1 } }];
    const h = buildCounterHints({ enemyWaves: [['e_plain']], bossId: 'b_fire' }, { ...base, bosses });
    const w = h.find(x => x.tag === '🎯弱火');
    expect(w).toBeTruthy();
    expect(w.text).toBe('BOSS火弱BOSS弱火——优先：💥温压弹/🔥燃油弹');
  });

  it('BOSS 不存在（bossId 查不到）→ 不抛错，只按小怪算', () => {
    expect(() => buildCounterHints({ enemyWaves: [['e_plain']], bossId: 'nope' }, base)).not.toThrow();
  });

  it('超长敌名：终极兜底 clampText 尾部截断加 "…"，永不超 MAX_UNITS；skills 仍完整', () => {
    const longEnemies = [E('e_long', { name: '这是一个名字特别特别长特别特别长的敌人士兵指挥官', behavior: { type: 'dash' }, speed: 3 })];
    const h = buildCounterHints({ enemyWaves: [['e_long']] }, { ...base, enemies: longEnemies });
    expect(h.length).toBeGreaterThan(0);
    for (const x of h) {
      expect(textUnits(x.text)).toBeLessThanOrEqual(MAX_UNITS);
      expect(x.text.endsWith('…')).toBe(true);
    }
    expect(h[0].skills.length).toBeGreaterThan(0); // 截断只影响展示，推荐列表完整
    // clampText 自身：不超限原样返回；超限逐字符截断
    expect(clampText('短')).toBe('短');
    expect(clampText('中'.repeat(100))).toBe('中'.repeat(33) + '…');
    expect(clampText('a'.repeat(100))).toBe('a'.repeat(60) + '…'); // 60×0.55=33 + 1 ≤ 34（61 个会到 34.55）
  });
});
