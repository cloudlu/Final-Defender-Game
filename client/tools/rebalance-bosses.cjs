/**
 * 重排 BOSS 分布（v9.26）。用法：node tools/rebalance-bosses.cjs [--dry]
 *
 * 背景：原 200 关有 147 个 BOSS 关，S2 后 9/10 关都是 BOSS——"首领来袭"失去意义，
 * 也是小关名重复的根源。玩家选择"每章 3~5 个 BOSS"。
 *
 * 规则：
 *  - S1（第 1~5 章）：保留原版 BOSS 节点不动（第 15/20/30/35/40/45/50 关）
 *  - S2 起（第 6~20 章）：每章第 4、7 关 + 章末第 10 关为 BOSS 关；第 7 章起加密到第 3、5 关（敌占区纵深）
 *  - 章末关保留该章原 BOSS；中途 BOSS 优先保留现有分配，空缺按 10 BOSS 轮换补齐
 *  - 同步终波 "BOSS" 标记（引擎据此生成 BOSS）
 * 改前自动备份 levels.json.bak_boss_<时间戳>
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'src/data/levels.json');
const DRY = process.argv.includes('--dry');

const data = JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
const levels = data.levels;
const chapters = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/chapters.json'), 'utf8')).chapters;
const ALL_BOSSES = ['boss_gluttony', 'boss_leviathan', 'boss_troll', 'boss_pioneer', 'boss_breaker', 'boss_flame_lord', 'boss_storm', 'boss_watcher'];

const bossSlotsOf = (chapterId) => {
  if (chapterId <= 5) return null; // S1 不动
  if (chapterId >= 7) return [3, 4, 5, 7, 10]; // 敌占区纵深：5 个
  return [4, 7, 10]; // 第 6 章：3 个
};

const setBoss = (lv, bossId) => {
  if (bossId) {
    lv.bossId = bossId;
    const last = lv.enemyWaves[lv.enemyWaves.length - 1];
    if (!last.includes('BOSS')) last.unshift('BOSS');
  } else {
    delete lv.bossId;
    const last = lv.enemyWaves[lv.enemyWaves.length - 1];
    lv.enemyWaves[lv.enemyWaves.length - 1] = last.filter(k => k !== 'BOSS');
  }
};

let rot = 0;
let lastBossInChapter = null; // 同章相邻 BOSS 关不重复（如第 5/7 关都是风暴会显得敷衍）
const nextBoss = (chapterEndBoss) => {
  let b, guard = 0;
  do {
    b = ALL_BOSSES[rot % ALL_BOSSES.length];
    rot++;
    guard++;
  } while ((b === chapterEndBoss || b === lastBossInChapter) && guard < 20);
  lastBossInChapter = b;
  return b;
};

const log = [];
for (const ch of chapters) {
  const slots = bossSlotsOf(ch.id);
  if (!slots) continue;
  const ls = levels.filter(l => l._stage >= ch.stageFrom && l._stage <= ch.stageTo);
  const chapterEndBoss = ls.find(l => l.id === ch.storyLevel)?.bossId || 'boss_watcher';
  ls.forEach((lv, i) => {
    const pos = i + 1;
    const want = slots.includes(pos);
    if (want) {
      if (!lv.bossId) { const b = nextBoss(chapterEndBoss); setBoss(lv, b); log.push(`${lv.id} +BOSS ${b}`); }
      else log.push(`${lv.id} keep ${lv.bossId}`);
    } else if (lv.bossId) {
      log.push(`${lv.id} -BOSS ${lv.bossId}`); setBoss(lv, null);
    }
  });
  // 后处理：同章相邻两个 BOSS 关若是同一 BOSS → 换后者（章末关不动，它是该章"主角"）
  const bossLvls = ls.filter(l => l.bossId && l.id !== ch.storyLevel);
  for (let k = 1; k < bossLvls.length; k++) {
    if (bossLvls[k].bossId === bossLvls[k - 1].bossId) {
      const old = bossLvls[k].bossId;
      let b, guard = 0;
      do { b = ALL_BOSSES[rot % ALL_BOSSES.length]; rot++; guard++; } while ((b === old || b === chapterEndBoss) && guard < 20);
      setBoss(bossLvls[k], b);
      log.push(`${bossLvls[k].id} 相邻重复 ${old} → ${b}`);
    }
  }
}

const total = levels.filter(l => l.bossId).length;
console.log(log.filter(l => l.includes('+')).join('\n'));
console.log(`\nBOSS 关: 147 → ${total}`);
for (const ch of chapters) {
  const ls = levels.filter(l => l._stage >= ch.stageFrom && l._stage <= ch.stageTo);
  console.log(`  第${String(ch.id).padStart(2)}章 ${ch.name.padEnd(6, '　')} BOSS: ${ls.filter(l => l.bossId).map(l => (l._stage - ch.stageFrom + 1) + '→' + l.bossId.replace('boss_', '')).join(' ') || '-'}`);
}

// 校验：BOSS 关的 bossId 必须存在于 boss.json；BOSS 标记与 bossId 一致
const bossJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/boss.json'), 'utf8')).bosses.map(b => b.id);
const bad = levels.filter(l => {
  const hasBossId = !!l.bossId;
  const hasMark = l.enemyWaves[l.enemyWaves.length - 1].includes('BOSS');
  return (hasBossId && !bossJson.includes(l.bossId)) || (hasBossId !== hasMark);
});
if (bad.length) { console.error('✗ 校验失败:', bad.map(l => l.id)); process.exit(1); }

if (DRY) { console.log('\n[dry-run] 未写入'); process.exit(0); }
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(FILE, `${FILE}.bak_boss_${stamp}`);
fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf-8');
console.log(`\n✓ 已写入 levels.json（备份 levels.json.bak_boss_${stamp}）`);
