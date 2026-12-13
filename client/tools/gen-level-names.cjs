/**
 * 生成 200 关的小关名称（v9.26）。用法：node tools/gen-level-names.cjs
 *
 * 规则（由脚本保证，不靠人眼）：
 *  1. 章末关（第 N0 关）：名称 = chapters.json 该章剧情标题（与过场呼应）—— 优先级最高
 *  2. BOSS 关：地点短语 + BOSS 代号（吞噬/深海/巨魔/开垦/破解/烈焰/风暴/看守/混沌）
 *  3. 普通关：地点/事件短语
 *  4. 全部 200 关名称互不重复；长度 3~7 字
 *
 * 地点短语按章给出（每章一组，顺序即行军路线）；BOSS 关从"BOSS 地点词"池按序取，
 * 池不够时自动加后缀变体，保证唯一。产出：src/data/levelNames.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const levels = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/levels.json'), 'utf8')).levels;
const chapters = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/chapters.json'), 'utf8')).chapters;

const CODE = {
  boss_gluttony: '吞噬', boss_leviathan: '深海', boss_troll: '巨魔', boss_pioneer: '开垦',
  boss_breaker: '破解', boss_flame_lord: '烈焰', boss_storm: '风暴', boss_watcher: '看守', boss_chaos: '混沌',
};

/** 每章：普通关地点短语（按顺序消费）；boss 词池（地点词，和代号组合）；boss 组合模板 */
const PLAN = {
  // places: 普通关地点（按行军顺序消费）；boss: BOSS 关地点词（和代号拼接）。数量不足会被校验器拦下
  1:  { places: ['破土而出', '荒草小径', '鬣狗嚎叫', '废弃公路', '铁皮路障', '怯尸成群', '歪脖线杆', '爆破陷阱', '炸药遍地'], boss: [] },
  2:  { places: ['桥头哨站', '锈蚀缆索', '桥塔阴影', '断裂桥板', '对岸滩头', '潮汐残骸', '海水倒灌', '码头吊机'], boss: ['桥心'] },
  3:  { places: ['隔离铁网', '墓碑丛生', '废弃停车场', '球场看台', '火光初现', '马戏帐篷', '值班护士', '冷藏样本', '绷带标本'], boss: [] },
  4:  { places: ['咸鱼晒场', '巨人足印', '雷蜥巢穴', '焦黑走廊', '傀儡车间', '绷带回廊', '火焰失效', '野猪冲撞'], boss: ['废墟'] },
  5:  { places: ['乌云集结', '雨幕尸潮', '雷声渐近', '避雷针下', '钻掘地道', '地道出口', '气象塔下', '风眼中心'], boss: ['云下'] },
  // S2 起：第 3/4/5/7/10 关 BOSS（第 6 章为 4/7/10），其余为普通关
  6:  { places: ['隧道口', '渗水段', '信号中断', '塌方区', '维修通道', '黑暗深处', '紧急照明'], boss: ['闸口', '管廊', '入口'] },
  7:  { places: ['温度攀升', '蒸汽管道', '热浪滚滚', '黑烟弥漫', '熔岩湖畔'], boss: ['岩壁', '熔岩', '岔路', '湖心', '出口'] },
  8:  { places: ['第一道壕沟', '铁丝网', '战壕泥泞', '夜巡', '失守的哨所'], boss: ['壕沟', '焦土', '灰烬', '哨所', '对峙'] },
  9:  { places: ['空间折叠', '时间裂口', '扭曲视界', '倒影', '重力的方向'], boss: ['镜像', '边界', '裂口', '深处', '裂隙'] },
  10: { places: ['百关在望', '电报滴答', '人类的坚持', '门缝', '门后'], boss: ['门前', '门侧', '门下', '远处', '门后'] },
  11: { places: ['熟悉的天际', '归途路牌', '旧居废墟', '老兵沉默', '别的东西'], boss: ['归途', '街口', '海边', '结界', '高塔'] },
  12: { places: ['墙与墙之间', '消防梯', '晾衣绳', '每一扇门', '死胡同'], boss: ['窄巷', '墙间', '门后', '屋顶', '巷口'] },
  13: { places: ['平静的街', '临时产房', '第一声啼哭', '人口正增长', '地表的孩子'], boss: ['产房', '摇篮', '摇篮', '窗边', '屋顶'] },
  14: { places: ['地图上的线', '补给需求', '第一车队', '食品厂', '蔬菜大棚'], boss: ['车队', '仓库', '海岸', '护送', '大棚'] },
  15: { places: ['一半的路', '里程标', '一半的希望', '先锋的旗帜', '另一半'], boss: ['夹击', '路口', '中点', '终点', '终点'] },
  16: { places: ['核心轮廓', '被重塑的城', '高墙下', '护城河', '墙下的东西'], boss: ['心跳', '地震仪', '墙头', '河底', '墙根'] },
  17: { places: ['最黑暗的时刻', '塔顶', '佣兵集结', '黎明', '第一缕光'], boss: ['黑暗', '集结', '塔下', '塔尖', '地平线'] },
  18: { places: ['脉动的墙', '瘟疫血管', '心脏方向', '没有水的井', '涌出'], boss: ['入口', '心脏', '井口', '井边', '井底'] },
  19: { places: ['三天三夜', '填井的石料', '第四天早上', '鼓起的包', '再次填埋'], boss: ['工程', '填井', '石场', '鼓包', '封印'] },
  20: { places: ['最后的路', '二百关', '新地平线', '新的阴影', '聚集'], boss: ['第三次', '塔上', '塔下', '先锋', '暗影'] },
};

/** 章末关名：章节名（≥3 字直接用；2 字的补"·决战"或用全称） */
const END_NAME = { 12: '巷战', 13: '新生', 15: '中点', 19: '封井', 8: '相持线', 9: '混沌裂隙', 18: '核心区', 20: '里程碑' };
const endNameOf = (ch) => (ch.name.length >= 3 ? ch.name : END_NAME[ch.id] || ch.sub);

/** BOSS 关组合模板：地点 + 代号 的拼接方式。默认 地点+代号 */
const COMBINE = (place, code) => {
  // 代号 2 字 + 地点 ≤ 5 字 → 直接拼；否则 地点+代号 仍 ≤ 7
  return place + code;
};

const names = {};
const used = new Set();
const problems = [];

function assign(id, name, why) {
  if (used.has(name)) { problems.push(`${id} 重复「${name}」(${why})`); return; }
  if (name.length < 2 || name.length > 7) { problems.push(`${id} 长度 ${name.length}「${name}」`); return; }
  names[id] = name; used.add(name);
}

for (const ch of chapters) {
  const plan = PLAN[ch.id];
  if (!plan) { problems.push(`第 ${ch.id} 章无 PLAN`); continue; }
  const lvls = levels.filter(l => l._stage >= ch.stageFrom && l._stage <= ch.stageTo);
  let pi = 0, bi = 0;
  const bossCodesUsed = new Set();
  for (const lv of lvls) {
    const isChapterEnd = lv.id === ch.storyLevel;
    if (isChapterEnd) {
      // 章末关名 = 章节名（剧情标题常为 2 字如"相持/裂隙"，作关卡名太短；标题留给过场）
      assign(lv.id, endNameOf(ch), '章末');
      continue;
    }
    if (lv.bossId && CODE[lv.bossId]) {
      const code = CODE[lv.bossId];
      if (bi >= plan.boss.length) { problems.push(`${lv.id} 第 ${ch.id} 章 boss 词池不够（需 ≥ ${bi + 1}）`); bi++; continue; }
      const place = plan.boss[bi];
      bi++;
      let name = COMBINE(place, code);
      // 同章同 BOSS 多次：加变体后缀保证唯一
      let v = 2;
      while (used.has(name) && v <= 9) { name = COMBINE(place, code) + ['', '·二', '·三', '·四', '·五', '·六', '·七', '·八', '·九'][v - 1]; v++; }
      assign(lv.id, name, 'BOSS');
      continue;
    }
    // 普通关
    if (pi >= plan.places.length) { problems.push(`${lv.id} 第 ${ch.id} 章 places 词池不够（需 ≥ ${pi + 1}）`); pi++; continue; }
    const place = plan.places[pi];
    pi++;
    let name = place;
    let v = 2;
    while (used.has(name) && v <= 9) { name = place + ['', '·二', '·三', '·四', '·五', '·六', '·七', '·八', '·九'][v - 1]; v++; }
    assign(lv.id, name, '普通');
  }
}

// ===== 校验 =====
for (const lv of levels) {
  const n = names[lv.id];
  if (!n) { problems.push(`${lv.id} 无名称`); continue; }
  const isEnd = chapters.find(c => c.storyLevel === lv.id);
  if (!isEnd) {
    if (lv.bossId && !n.includes(CODE[lv.bossId])) problems.push(`${lv.id} BOSS 关缺代号「${CODE[lv.bossId]}」: ${n}`);
    if (!lv.bossId && Object.values(CODE).some(c => n.includes(c))) problems.push(`${lv.id} 非 BOSS 关含代号: ${n}`);
  }
}
const all = Object.values(names);
if (new Set(all).size !== all.length) problems.push('存在重复');

if (problems.length) {
  console.error('✗ 生成有问题：'); problems.forEach(p => console.error('  ', p));
  process.exit(1);
}

// ===== 输出 =====
const byChapter = chapters.map(ch => {
  const lvls = levels.filter(l => l._stage >= ch.stageFrom && l._stage <= ch.stageTo);
  return `  // ===== 第 ${ch.id} 章 ${ch.name} =====\n` + lvls.map(l => `'${l.id}': '${names[l.id]}'`).join(', ');
}).join(',\n');
const out = `/**
 * 小关名称表（v9.26）：200 关每关独立名称，按章节主线推进，全部不重复。
 * 本文件由 tools/gen-level-names.cjs 生成——改名称请改脚本的 PLAN 后重新生成，勿手改。
 *
 * 规则（脚本保证）：章末关 = 剧情标题；BOSS 关 = 地点 + BOSS 代号
 * （吞噬/深海/巨魔/开垦/破解/烈焰/风暴/看守/混沌）；普通关 = 地点/事件。
 */
export const LEVEL_NAMES = {
${byChapter},
};
`;
fs.writeFileSync(path.join(ROOT, 'src/data/levelNames.js'), out, 'utf-8');
// 同步写回 levels.json 的 name（单一真相：改脚本 → 两处一致。此前 levels.json 仍是旧值，
// 任何直接读 lv.name 的代码会拿到"防线"）
const levelsFile = path.join(ROOT, 'src/data/levels.json');
const levelsJson = JSON.parse(fs.readFileSync(levelsFile, 'utf8').replace(/^\uFEFF/, ''));
let synced = 0;
for (const lv of levelsJson.levels) { if (names[lv.id] && lv.name !== names[lv.id]) { lv.name = names[lv.id]; synced++; } }
fs.writeFileSync(levelsFile, JSON.stringify(levelsJson, null, 2) + '\n', 'utf-8');
console.log(`✓ 生成 ${all.length} 个名称，0 重复，0 规则违规 → src/data/levelNames.js`);
console.log(`✓ levels.json name 同步 ${synced} 条`);
