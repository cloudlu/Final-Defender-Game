/**
 * 单一定义源的结构约束（v9.53g）——与 PowerScale.test.js 同一套路：
 * 锁的不是数值，是"同一概念只能有一个定义"这条不变量。
 *
 *   1. 空存档骨架：各引擎导出 defaultSave()，场景层/UI 不许再写字面量
 *   2. 部位名/品质名/品质色：EquipmentForgeSystem 唯一导出，UI 只 import
 *   3. 精英怪参数：balance.elite 唯一来源，引擎不写死
 *
 * 扫描前统一去注释：规范定义的说明文字里会引用旧字面量（如"此前手写 { inventory: [], nextUid: 1 }"），
 * 不去注释会把文档当成违规。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EquipmentForgeSystem, SLOT_NAMES, SLOT_ORDER, QUALITY_NAMES, QUALITY_COLORS } from './EquipmentForgeSystem.js';
import { GemSystem, GEM_QUALITY_NAMES, GEM_QUALITY_COLORS } from './GemSystem.js';
import { SKILL_RARITY_COLORS } from '../ui/SkillRarity.js';
import gemData from '../data/gems.json';
import { MercenarySystem } from './MercenarySystem.js';
import { GlobalUpgradeSystem } from './GlobalUpgradeSystem.js';
import { DailyRewardSystem } from './DailyRewardSystem.js';
import { VipSystem, VIP_LEVELS } from './VipSystem.js';
import vipData from '../../../shared/vipLevels.json';
import balanceData from '../data/balance.json';
import levelsData from '../data/levels.json';
import { STAT_NAMES, STAT_NAMES_SHORT, statCnShort } from '../data/statNames.js';
import * as uiStatNames from '../ui/statNames.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, '..');
const PROD_FILES = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p);
    else if (f.name.endsWith('.js') && !f.name.endsWith('.test.js')) PROD_FILES.push(p);
  }
})(srcRoot);
const rel = (p) => path.relative(srcRoot, p).replace(/\\/g, '/');
const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');
/** 去注释后按正则扫源码；dirs 限定目录（如只扫 scenes/ui）；exclude 排除"定义处"本身 */
const grep = (re, { dirs = null, exclude = [] } = {}) => PROD_FILES
  .map(p => [p, rel(p)])
  .filter(([, r]) => !dirs || dirs.some(d => r.startsWith(d + '/')))
  .filter(([, r]) => !exclude.includes(r))
  .filter(([p]) => re.test(stripComments(fs.readFileSync(p, 'utf8'))))
  .map(([, r]) => r);

const UI_DIRS = ['scenes', 'ui'];

describe('空存档骨架：引擎是唯一定义处', () => {
  it('每个子系统都导出 defaultSave()，且能直接喂给自己的构造器', () => {
    const eq = new EquipmentForgeSystem([], EquipmentForgeSystem.defaultSave(), balanceData);
    expect(eq.getEquippedModifiers({})).toEqual([]);
    expect(eq.getSpecials({})).toBeTruthy();
    expect(eq.powerContribution(null)).toBe(0);
    const g = new GemSystem(undefined, GemSystem.defaultSave());
    expect(g.getTotalGemPower()).toBe(0);
    const m = new MercenarySystem([], MercenarySystem.defaultSave(), { mercenaries: [] });
    expect(m.getTotalPassiveAttack()).toBe(0);
    const gu = new GlobalUpgradeSystem([], GlobalUpgradeSystem.defaultSave());
    expect(gu.getAllModifiers()).toEqual([]);
    const d = new DailyRewardSystem(balanceData, DailyRewardSystem.defaultSave());
    expect(d.save.lastClaimDate).toBeNull();
    expect(VipSystem.defaultSave()).toEqual({ vipLevel: 0, vipExp: 0, goldBonus: 0 });
    expect(new VipSystem().level).toBe(0);
  });

  it('部分骨架经构造器补全后与 defaultSave() 形状一致（只补缺失键，不覆盖已有值）', () => {
    const s = EquipmentForgeSystem.defaultSave();
    const eq = new EquipmentForgeSystem([], { inventory: [{ uid: 1 }], nextUid: 2, forgeStones: 7 }, balanceData);
    expect(Object.keys(eq.save).sort()).toEqual(Object.keys(s).sort());
    expect(eq.save.forgeStones).toBe(7);        // 已有值不被覆盖
    expect(eq.save.inventory.length).toBe(1);
    expect(eq.save.forgeLevels).toEqual({});     // 缺的补上
  });

  it('场景层/UI 不许再手写骨架字面量（inventory/gems/mercs/daily/vip）', () => {
    expect(grep(/inventory:\s*\[\],\s*nextUid:\s*1\b/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/collection:\s*\{\},\s*sockets:\s*\{\}/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/owned:\s*\{\},\s*deployed:\s*\[null,\s*null\]/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/lastClaimDate:\s*null,\s*streakDay:\s*0/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/vipLevel:\s*0,\s*vipExp:\s*0/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/levels:\s*\{\s*\}/, { dirs: ['scenes'] })).toEqual([]);
  });
});

describe('部位名 / 品质名 / 品质色：EquipmentForgeSystem 唯一导出', () => {
  it('部位表覆盖六部位，品质表覆盖七档', () => {
    expect(Object.keys(SLOT_NAMES)).toEqual(['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']);
    expect(Object.keys(QUALITY_NAMES)).toEqual(['white', 'green', 'blue', 'purple', 'orange', 'red', 'rainbow']);
    expect(Object.keys(QUALITY_COLORS)).toEqual(Object.keys(QUALITY_NAMES));
  });

  it('场景层/UI 不许再出现内联的部位中文名 / 品质中文名表 / 品质色副本', () => {
    expect(grep(/weapon:\s*'武器'/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/white:\s*'白'/, { dirs: UI_DIRS })).toEqual([]);
    expect(grep(/white:\s*0xaaaaaa,\s*green:\s*0x66cc66/, { dirs: UI_DIRS })).toEqual([]);
  });
});

describe('精英怪参数：balance.elite 唯一来源', () => {
  it('balance.json 有完整的 elite 配置块', () => {
    expect(balanceData.elite).toEqual({ startProgress: 8, chance: 0.08, hpMult: 4, bountyMult: 3, wallDamageBonus: 1 });
  });

  it('引擎里不再写死精英判定（>= 8 && rng < 0.08 / maxHp *= 4 这种字面量）', () => {
    expect(grep(/>=\s*8\s*&&\s*this\.rng\.next\(\)\s*<\s*0\.08/)).toEqual([]);
    expect(grep(/enemy\.maxHp\s*\*=\s*4;/)).toEqual([]);
  });
});

describe('签到 / 星级 / 佣兵被动：各自唯一来源（v9.53h）', () => {
  it('签到 7 日表只来自 balance.json（源码里不许再有内联 day1 兜底表）', () => {
    expect(grep(/\{\s*day:\s*1,\s*type:\s*'gold'/)).toEqual([]);
    expect(balanceData.dailyRewards.cycle.length).toBe(7);
  });

  it('星级阈值只来自 balance.json.starThresholds（不许内联 pct >= 0.8 ? 3、不许死副本）', () => {
    expect(grep(/pct >= 0\.8 \? 3/)).toEqual([]);
    expect(grep(/static starThresholds/)).toEqual([]);
    expect(balanceData.starThresholds).toEqual({ threeStar: 0.8, twoStar: 0.5, oneStar: 0.01 });
  });

  it('佣兵每级攻击成长只有一处（6.5 常量），UI 走 getPassiveAttack', () => {
    expect(grep(/\(st\.level - 1\) \* 6\.5/)).toEqual([]);
    expect(MercenarySystem.LEVEL_ATK_PER_LEVEL).toBe(6.5);
  });
});

describe('部位顺序 / 宝石品质表 / 技能稀有度色（v9.53i）', () => {
  it('六部位顺序只在 SLOT_ORDER 定义，且与 SLOT_NAMES 键一致', () => {
    expect([...SLOT_ORDER]).toEqual(['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes']);
    expect(Object.keys(SLOT_NAMES)).toEqual([...SLOT_ORDER]);
  });

  it('场景层/UI/引擎不再内联六部位数组（唯一例外是 SLOT_ORDER 定义处）', () => {
    expect(grep(/\['weapon', 'helmet', 'coat', 'bracers', 'pants', 'shoes'\]/, {
      exclude: ['engine/EquipmentForgeSystem.js'],
    })).toEqual([]);
  });

  it('宝石品质名/色只来自 GemSystem，内容与 gems.json 一致', () => {
    expect([...GEM_QUALITY_NAMES]).toEqual(gemData.qualities);
    expect(GEM_QUALITY_COLORS.length).toBe(gemData.qualities.length);
    expect(grep(/\['白', '绿', '蓝', '紫', '黄', '红', '至尊'\]/)).toEqual([]);
    expect(grep(/'#aaaaaa', '#66cc66', '#4488ff', '#aa44ff', '#ffdd44'/, { dirs: UI_DIRS })).toEqual([]);
  });

  it('技能/抽卡 4 档稀有度色只在 ui/SkillRarity.js 定义（两份字段各缺一半的副本已删）', () => {
    expect(Object.keys(SKILL_RARITY_COLORS)).toEqual(['white', 'blue', 'purple', 'orange']);
    for (const v of Object.values(SKILL_RARITY_COLORS)) {
      expect(Object.keys(v).sort()).toEqual(['bg', 'border', 'color', 'label']);
    }
    expect(grep(/white: \{ border: 0xaaaaaa/, { dirs: UI_DIRS, exclude: ['ui/SkillRarity.js'] })).toEqual([]);
  });
});

describe('VIP 等级表：shared/vipLevels.json 跨端唯一来源（v9.53j）', () => {
  const serverVipSrc = stripComments(fs.readFileSync(
    path.resolve(srcRoot, '../../server/src/services/VipService.js'), 'utf8',
  ));

  it('两端都不许再内联门槛/特权表，且都指向同一份 JSON', () => {
    expect(grep(/requiredYuan:\s*6\b/)).toEqual([]);          // client 生产源码
    expect(serverVipSrc).not.toMatch(/requiredYuan:\s*\d/);     // server 源码
    expect(serverVipSrc).not.toMatch(/const PERKS = \{/);       // 第二张特权表已删
    expect(serverVipSrc).toMatch(/vipLevels\.json/);
    const clientVipSrc = stripComments(fs.readFileSync(path.join(srcRoot, 'engine/VipSystem.js'), 'utf8'));
    expect(clientVipSrc).toMatch(/shared\/vipLevels\.json/);
  });

  it('15 档阈值锁定，client 引用与 JSON 是同一对象', () => {
    expect(vipData.levels.map(l => l.requiredYuan))
      .toEqual([0, 6, 30, 60, 120, 200, 300, 600, 1200, 2000, 4000, 6000, 12000, 20000, 28000, 40000]);
    expect(VIP_LEVELS).toBe(vipData.levels);
    expect(Object.keys(vipData.perkNames).length).toBe(9);
  });
});

describe('首通钻石 / 服务端数据目录：各一个定义处（v9.53m）', () => {
  it('首通钻石只来自 levels.json：GameScene 不再写 diamondReward || 50 的第二份默认值', () => {
    // 旧实现：levelRuntime 根本没带该字段 → 200 关全发 50，配置阶梯从未生效；且 || 会把合法的 0 变 50
    expect(grep(/diamondReward\s*\|\|/)).toEqual([]);
  });

  it('levels.json 每关都带 diamondReward，且是递增阶梯（不是常数）', () => {
    const values = levelsData.levels.map(l => l.diamondReward);
    expect(values.every(v => typeof v === 'number' && v > 0)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(1);
  });

  it('服务端 LASTLINE_DATA_DIR 解析只在 dataDir.js（四个 service 不再各写一份）', () => {
    const serverRoot = path.resolve(srcRoot, '../../server/src');
    for (const f of ['services/SaveService.js', 'services/AuthService.js', 'services/VipService.js', 'services/CodeService.js']) {
      const src = stripComments(fs.readFileSync(path.join(serverRoot, f), 'utf8'));
      expect(src, `${f} 不应自己解析数据目录`).not.toMatch(/LASTLINE_DATA_DIR/);
      expect(src).toMatch(/getDataDir/);
    }
    const dataDirSrc = stripComments(fs.readFileSync(path.join(serverRoot, 'dataDir.js'), 'utf8'));
    expect(dataDirSrc).toMatch(/LASTLINE_DATA_DIR/);
  });
});

describe('属性中文名：data/statNames.js 唯一来源（v9.53n）', () => {
  it('长名/短名各一份，UI 侧 re-export 的是同一对象', () => {
    expect(STAT_NAMES.wallHp).toBe('防线血量');
    expect(STAT_NAMES.element_fire).toBe('火系伤害');
    expect(STAT_NAMES.debuffTargetDamage).toBe('对负面怪伤害');
    expect(STAT_NAMES_SHORT.element_fire).toBe('火系');
    expect(STAT_NAMES_SHORT.wallHp).toBeUndefined(); // 短表只列与长名不同的键
    expect(statCnShort('wallHp')).toBe('防线血量');
    expect(statCnShort('element_ice')).toBe('冰系');
    expect(uiStatNames.STAT_NAMES).toBe(STAT_NAMES);
    expect(uiStatNames.STAT_NAMES_SHORT).toBe(STAT_NAMES_SHORT);
  });

  it('源码里不再有内联属性名表（同一 stat 的第二种说法）', () => {
    const DEF = ['data/statNames.js']; // 定义处本身
    expect(grep(/wallHp: '城墙血量'/, { exclude: DEF })).toEqual([]);
    expect(grep(/wallHp: '防线血量'/, { exclude: DEF })).toEqual([]);
    expect(grep(/element_fire: '火系'/, { exclude: DEF })).toEqual([]);
    expect(grep(/debuffTargetDamage: '对负面怪'/, { exclude: DEF })).toEqual([]);
    expect(grep(/critDamage: '暴击伤害'/, { exclude: DEF })).toEqual([]);
  });
});
