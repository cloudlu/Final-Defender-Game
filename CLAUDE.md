# 新会话快速上手指南（CLAUDE.md / AGENTS.md 等效文件）

> **目的**：新会话（new session）开始时先读本文，10 分钟内获得全部上下文，避免重踩已修复的坑。
> 最后更新：v9.61（2026-12-16）。详细版本历史见 `设计文档.md`（设计决策）与 `开发流程.md`（教训复盘）。

---

## 一、项目一句话

《最后防线》——向僵尸开炮（原版）对齐的塔防+Roguelike 网页游戏。Phaser 3 前端 + Express 后端（本地 saves/*.json 文件存储），账号注册/登录，进度按账号隔离存远端。

## 二、启动与测试

```bash
# 根目录
npm run dev          # 并发起前后端（前端 :30000 / 后端 :30001）
npm run test:all      # 提交前一键：lint → client 892 例 → server 22 例（CI 跑的就是这个序列）
npm run lint          # eslint，只开 no-undef 等白屏级规则——UI/scene 编辑后必跑（node --check 抓不到悬空引用）
npm test              # = cd client && npm test（vitest，892 用例，约 8s）

# 单独跑
cd client && npx vitest run src/engine/XXX.test.js   # 单文件
cd server && npm test                                # 服务端 node:test（21 例，起真实 HTTP；数据目录隔离到临时目录）
cd server && node scripts/resetPassword.js 亮亮 新密码  # 管理员重置密码
node client/tools/balance-report.cjs                  # 平衡演算报告（改数值后必跑）

# 调试模式（战斗内调试面板）
浏览器打开 http://localhost:30000/?debug=1   # 滑杆调伤害/敌血/敌速倍率+清屏跳波按钮

# 实机脚本（Playwright headless，需 dev server 在 :30000；输出到 Temp/opencode/）
cd client && node tools/fx-level-check.mjs     # 特效三档各跑 20s，打印 shake/flash/飘字计数（v9.54）
cd client && node tools/endless-check.mjs      # 无尽跳关横幅/HUD/BOSS 不越过/里程碑结算（v9.52）
cd client && node tools/set-transfer-check.mjs # 系列转移 7 格选择条布局/扣费/低阶禁用/火线 6 件套装条（v9.56/v9.57；绕过登录门控，需关自动弹的签到）
cd client && node tools/v959-check.mjs          # 剧情面板滚动/滚动条拖动、关卡简报阻塞+居中+双按钮+退出（v9.59/v9.60）
cd client && node tools/story-overlay-check.mjs # 20 章过场正文逐条量宽高边界 + 旁白真的会念/duck/停（v9.60/v9.61）
cd client && node tools/gen-voice.mjs        # 生成章节旁白 mp3（edge-tts，需 python venv；改章节文案后重跑 --force）（v9.61）
cd client && node tools/voice-level-check.mjs    # 离线渲染各音效量峰值/RMS：拟声必须 ≥ hit 的 0.8 倍（v9.61）
```

- **测试账号**：亮亮（**VIP15 重氪测试号**，含全部测试进度）、贝贝（第二个号）。**密码和真实姓名不写在任何入库文件里**（仓库是 public——v9.47c 清除了全部明文，包括登录页提示、自动补种、本文档旧版）。这两个号是本地 `users.json` 里已存在的账号，不是系统预置：全新数据目录启动后零账号，新号用 `/api/auth/register` 正常注册；忘记密码用 `resetPassword.js`。**调数值别只看亮亮**：贝贝只有 VIP5/6，keep=旧 cap 的设计就是为保证小V零变化。
- **兑换码**：`server/src/data/codes/*.json`（VIP1~12 档 + DIA100/500/6480 钻石码）
- **鉴权**（v9.38）：存档/充值/VIP 接口全部要求 `Authorization: Bearer <token>`，slotId 必须等于 token 身份 userId。签名密钥 `server/src/data/.token-secret`（已 gitignore，env `LASTLINE_TOKEN_SECRET` 优先）。

## 三、目录地图（按修改频率排序）

| 文件 | 行数 | 职责 | 备注 |
|---|---|---|---|
| `client/src/engine/GameState.js` | **1550** | 战斗核心：update 主循环/弹道/技能结算/伤害/BOSS/存档读取 | **最大最复杂，改前必读上下文**。伤害统一入口 `_damageEnemy`（弹道）/`_hitEnemy`（结算尾段：闪避/秒杀/传送/质变）；墙伤折算唯一入口 `_wallDamageAfterReduce`（撞墙/BOSS 远程/环境灼烧）；`_collectAllMods` 聚合全部 mods + `gemSpecials`（宝石+装备 special 合并） |
| `client/src/ui/GemPanel.js` | **416** | 独立宝石面板（v9.40）：6 部位 12 孔总览+按词条聚合列表+合成+洗练 | 主菜单 💎宝石 直达 |
| `client/src/ui/ForgePanel.js` | **651** | 装备面板（主页 6 部位卡+部位弹窗）| 宝石已拆出（v9.40），弹窗内只保留跳转 |
| `client/src/ui/StoryPanel.js` | 221 | 「📖 剧情」回顾：20 章列表 + 原地展开正文 | **v9.59 可滚动**：标题固定、条目区 geometry mask 裁剪、拖动（场景级 pointer + 6px 拖动阈值，拖动后松手不误触展开）+ 滚轮 + 滚动条；depth **810**（盖过主菜单战力条 801/802）。**v9.60 滚动条修好**：轨道/拇指按顶边→中心换算（此前把 y 当顶边，轨道从屏幕顶部伸到列表半截），拇指可拖动、点轨道跳转、轨道 setInteractive 吞 pointerup（点滚动条不会关面板） |
| `client/src/ui/StoryOverlay.js` | 111 | 章节过场：黑幕 + 标题 + 正文逐字显现 + 继续（depth 660，压结算页 650）| **v9.60 正文按字断行**：`wordWrap: { width: 450, useAdvancedWrap: true }` + `align` 放样式外层；此前中文无空格整段不换行（实测 900px 挤出 540 画布）；实机 `node tools/story-overlay-check.mjs` 逐条量 20 章边界。**v9.61 旁白**：`chapterId` → `storyVoice.json`（`src/data/`，gen-voice.mjs 生成，20 章 1MB）→ `audio.narrate()`；打字节奏跟语音时长（`duration-400ms`，每字 28~400ms 夹紧）；继续/销毁 `stopVoice()` |
| `client/src/ui/AudioSystem.js` | 487 | WebAudio 程序化音效合成（零素材）+ 章节主题 BGM 三轨 | **v9.61 人声**：`_formant`（锯齿波 → **并联**双带通共振峰 + 喉咙正弦 + 气息，`FORMANT_GAIN` 校准到 hit 同口径；串联版本曾近乎静音）；`enemyHurt`（150ms 节流 + 35% 随机省略）/`enemyDown`（160ms）/`playerHurt`（500ms），BOSS 体型 pitch ×0.55~0.6 并按 1/√pitch 补音量；`loadVoice/playVoice/narrate`（采样通道，并发上限 3 抢最旧，`_voiceGain` 独立总线）；旁白期间 `_duckBgm` 压到 0.35；`voiceEnabled` 持久化 `localStorage.lastline_voice`（不进存档），HUD 🗣️ 按钮。响度用 `tools/voice-level-check.mjs` 离线渲染验证 |
| `client/src/scenes/GameScene.js` | 1182 | 战斗场景：update 驱动/事件路由/UI 面板调度 | **进关先弹阻塞式简报**（v9.59/v9.60）：面板垂直居中、标题「第 N 章 · 第 X 关 · 关名」、底部「✕ 退出战斗 / ▶ 开始战斗」两个按钮；`_briefingOpen` 为真时 `update()` 第一行 return（不出怪/倒计时不动），点开始才 `_closeBriefing()` 并置 `pendingLevelUp` 弹首次三选一，点退出 `_exitBriefing()` 直接回主菜单 |
| `client/src/scenes/MenuScene.js` | 898 | 主菜单：两级选关/底部栅格/登录门控/_persistGlobalMenuSave | **_bootAuth/_createAfterAuth 拆分结构勿动** |
| `client/src/engine/EquipmentForgeSystem.js` | 620 | 装备引擎：生成/洗练/精炼/合成/升品；`getEquippedModifiers`（管线词条）+ `getSpecials`（special 聚合，v9.47 接入战斗）；**v9.53 套装**：`EQUIPMENT_SETS`（6 系列对齐六系元素）+ `getSetBonuses`/`getSetTotals`，2 件元素+15% / 4 件全伤+8%+攻+20 / 6 件元素+30%+枪械+10%，档位累加 | **special 词条一律不进管线**，由 GameState `_mergeEquipSpecials` 并入 gemSpecials；套装两路都接（管线 + specials） |
| `client/src/engine/PowerScale.js` | 40 | **战力折算唯一权重表**（v9.53f）：`PCT_POWER`/`DEFENSE_STATS`/`affixPower`。装备/宝石/GameState 都引用这里，源码里不许再出现内联权重数字（`PowerScale.test.js` 扫源码锁定） | 改折算数值只改这里 |
| `client/src/engine/GemSystem.js` | 303 | 宝石引擎：生成/镶嵌/合成/洗练 `rerollAffix`/gemPower·gemSurvival/gemSpecials 聚合；`GEM_QUALITY_NAMES`/`GEM_QUALITY_COLORS` 唯一定义（v9.53i） | 新增特殊词条**必须在 getAllModifiers 聚合 + GameState 消费两处都加**（v9.39 发现 3 个漏聚合）；`gemPower` 的暴击/全伤/枪械等权重从 `PowerScale` 取 |
| `shared/vipLevels.json` | 18 | **VIP 门槛/特权/中文名跨端唯一来源**（v9.53j）：client `VipSystem.js` import，server `VipService.js` fs 读取（PERKS 由 levels 派生） | 改 VIP 只改这一份；Vite `server.fs.allow` 已放开仓库根 |
| `client/src/engine/Player.js` | 349 | 技能表（单一数据源）/升级成长/三选一选项池 | **技能平衡只改这里+重跑 balance-report** |
| `client/src/ui/EnemyRenderer.js` | 419 | 敌人渲染（28 种造型/BOSS 专属/精英金环/ENEMY_SCALE=1.35；v9.49 Q 版大头；v9.50 出场动画视觉 `_applySpawnVisual`）| |
| `client/src/ui/TavernPanel.js` | 261 | 酒馆（佣兵招募/升级/上阵+枪械研发）| |
| `client/src/engine/Enemy.js` | 269 | 敌人：12 类被动行为 + 负面状态（slow/stun/dot/frostStacks/shocked，`hasDebuff()` 供"对负面怪"词条判定）| |
| `server/src/services/AuthService.js` | 189 | 注册/登录/token（HMAC 7 天，密钥持久化）/改密/删号 | 无预置账号（v9.47c 移除自动补种） |
| `server/src/middleware/auth.js` | — | Bearer token 校验中间件（v9.38）：save/recharge 全路由 + 改密/删号（v9.47）必经 | |
| `server/src/middleware/rateLimit.js` | — | 登录失败限流（v9.47）：IP+用户名 1 分钟 5 次 → 429；只对失败计数、时钟可注入 | 单实例内存实现 |
| `server/src/middleware/validateSave.js` | — | 存档结构白名单（v9.47）：畸形形状/NaN 负数货币 → 400 不落盘 | **校验器不得比引擎更严**（见铁律 13） |
| `server/src/services/CodeService.js` | 81 | 兑换码核销（codes/*.json，maxUses 生效）| |
| `server/src/routes/*.js` | — | save / recharge / auth 三组路由 | 身份一律以 token 为准；body 自报 username 只做一致性校验（不一致 403） |

其余：GemSystem（宝石数据+战力评分 gemPower）、BossManager（BOSS 技能调度+狂暴）、GachaSystem（抽卡，pull 内扣费）、EquipmentForgeSystem（装备生成/洗练/合成）、Enemy（被动行为 12 类）、ModifierPipeline（add/mul_pct/mul 三段公式）、**EndlessComposer（无尽模式 v9.29/v9.52：波次合成 + 荣誉制里程碑 + 跳关规则，纯逻辑）**、**CounterHint（v9.58 敌情应对策略：按 weak/resist/elementImmune/freezeHeal/behavior 推荐技能，纯逻辑，文本限 `MAX_UNITS` 全宽当量）**、**SpeedPreference（v9.58 倍速记忆：localStorage.lastline_speed，同 FxSettings 模式）**、**RefreshSystem（做题刷新 3 次/局、难度 1→2→3）**。

## 四、当前架构铁律（违反=返工）

1. **进度数据纯远端**：金币/装备/宝石/佣兵/通关记录只在 `saves/<slot>.json`。localStorage 仅剩：`lastline_session`（登录态）、`lastline_globalsave`/`lastline_levelsave`（**已废弃**——v9.3 删除但键可能残留在用户浏览器）、SyncedSaveRepository 内部通道。**`server/src/data/` 整目录不入库**（v9.47c）：账号库/密钥/兑换码/存档/任何临时导出都在这里，`git add .` 不会捡到。
2. **登录会话 = token**：HMAC-SHA256 服务端签发，7 天过期，localStorage 持久化（`lastline_session`）。启动时 `AuthClient.restore()` 调 `/api/auth/me` 校验。
3. **跨 restart 数据走 registry**：MenuScene 的远端数据（`remoteData_<slot>`）、关卡进度（`levelProgress`）、玩家身份（`playerId/playerSlot`）都存 Phaser registry——create() 局部变量不跨 restart 存活。
4. **子系统引用绑定**：MenuScene 远端数据 Object.assign 后**必须调 `_rebindSystems(cfg)`** 重挂 forgeSystem/gemSystem/mercenarySystem/gachaSystem/dailySystem——否则子系统持有旧空骨架（v9.3d 事故根因）。
5. **持久化闸门**：`_persistGlobalMenuSave` 开头检查 `_remoteLoaded`——远端档加载完成前禁止持久化（防空骨架覆盖真实数据，v9.2c 事故根因）。
6. **中文项目禁用 shell 管道替换**（PowerShell Set-Content/-replace）：会毁 UTF-8 中文。**已三犯**。只用 Edit/Write 工具。
7. **UI/scene 文件每次编辑后 `npm run lint`**（v9.47 接入 ESLint，只开 no-undef 等白屏级规则）：`node --check` 只抓语法错误，抓不到悬空引用（v8.17/18/19 三连事故那类）——lint 一秒抓到。
8. **面板 onClose 不要 scene.restart()**：纯远端架构下数据在内存已同步，重启导致签到循环弹（v9.3c）。
9. **所有存档/充值/VIP/账号接口必须带 token**（v9.38；v9.47 补齐改密/删号）：客户端统一走 `repository/authHeaders.js`；服务端 `save/recharge` 全路由 + `auth` 的改密/删号已挂 `requireAuth`，slotId 必须 = token 的 userId，身份一律取 `req.auth`。新增服务端接口**先加中间件再写逻辑**——v9.38 盘点时存档接口零鉴权已存在一个月。
10. **新增特殊词条（宝石或装备）两处都要加**：引擎聚合（`GemSystem.getAllModifiers` 或 `EquipmentForgeSystem.getSpecials`）**和** `GameState` 消费（`_rollDamageWithCrit`/`_onHitProcs`/`_hitEnemy`）——只加一处 = 有评分无效果。**装备 special 词条永远不进 `getEquippedModifiers`**：`ModifierPipeline.resolve` 只认 add/mul_pct/mul，其它 type 被静默丢弃（v9.39 发现 22 个死词条；v9.47 又发现装备侧 7 个 special 中 5 个被推进管线丢弃——"合成不生效"的根因）。**注意这条说的是"接线"（数据→消费）要两处都连，不是"公式"可以有两份**——见下一条 10b。
10b. **同一指标只能有一个定义**（v9.53f，用户："16 阶武器分数反而更低"→"怎么会出现多种口径实现一种功能"）：战力 = `PowerScale.js` 唯一权重表 + 各子系统唯一贡献函数（`EquipmentForgeSystem.powerContribution` / `GemSystem.gemPower`），`scoreEntry` 与 `getTotalPower` 只做加法。**结构性约束而非口头约定**：`PowerScale.test.js` ① 用 `toBe` 锁引用同一对象 ② 扫源码禁止 `critRate: 3.5` 类内联字面量 ③ 偏导一致 `Δ总战力 ≡ Δ单件分` ④ 同词条装备/宝石折算相同。新增折算代码先过这四关。
10c. **新增"自带贡献函数"的来源（新子系统/新 source）必须加进 `GameState.DOUBLE_COUNTED_DAMAGE_SOURCES`**——否则它的 damage 乘区会在面板乘区项里被再算一次（有测试锁定）。
11. **伤害结算只走 `_damageEnemy`（弹道）/ `_hitEnemy`（结算尾段）**，不要手写 `takeDamage + events.push`——v9.39 发现弹道路径 4 处各自结算，导致弹道类技能不吃任何宝石增伤。v9.53k 又补了 5 处：方向弹（反弹球/连射扇面）改走 `_damageEnemy`；chainboom 爆炸、airstrikeShock 百分比附伤、boss 墙格挡反击、地面区域 tick（`GroundZoneSystem.onTick` → `_hitEnemy`）改走 `_hitEnemy`。**新增伤害路径先 `grep takeDamage(`，生产代码只允许出现在 `_hitEnemy` 内部**。
12. **测试里的临时用户名 ≤ 20 字符**（服务端注册上限）：`'prefix_' + Date.now()` 是 13 位——前缀超过 7 字符就会注册失败，且 `registerAndLogin` 会静默退回 login 分支（v9.47 踩到）。
13. **服务端校验器不得比引擎更严**：用**真实存档**跑一遍新校验再上线——v9.47 的存档白名单第一版会拒绝所有老玩家的档（`forgeLevels.accessory` 是旧 3 槽时代的惰性遗留键，引擎不读它但一直带着）。校验只断言"骨架形状"，未知键放行（向前兼容）。
14. **敌人选目标一律用 `e.isTargetable()`，不用 `e.alive`**（v9.50）：出场动画中（钻地/空降/召唤/侧飞）的敌人 `alive=true` 但 `spawnDone=false`，不可被攻击、不可被弹道 `hitIds` 标记（否则穿透弹落地后打不到）。`_hitEnemy`/`_damageEnemy` 入口有 `spawnDone` 守卫兜底，但 `.filter(e => e.alive)` 的目标池若不改为 `isTargetable()`，会把出场中的敌人当锚点/目标。**alive 计数和清理（`this.enemies.filter(e => e.alive)` 回收）仍用 `alive`**。v9.53k：`GroundZoneSystem` 的区域圈内过滤也改 `isTargetable()`（此前出场中的敌人会被火区提前点燃）。
15. **数据表/骨架只有一个定义处**（v9.53g，用户："怎么会出现多种口径实现一种功能"的横向排查）：① 空存档骨架由各引擎 `static defaultSave()` 导出（`EquipmentForgeSystem/GemSystem/MercenarySystem/DailyRewardSystem/GlobalUpgradeSystem/VipSystem`），场景层/UI 只许 `save.x || XxxSystem.defaultSave()`，构造器逐键补全（只补 `undefined/null`，不覆盖已有值）；② 部位中文名 `SLOT_NAMES`、部位顺序 `SLOT_ORDER`、品质中文名 `QUALITY_NAMES`、品质色 `QUALITY_COLORS` 只在 `EquipmentForgeSystem.js` 定义，UI import；宝石品质名/色 `GEM_QUALITY_NAMES/GEM_QUALITY_COLORS` 只在 `GemSystem.js`，技能/抽卡 4 档稀有度色 `SKILL_RARITY_COLORS` 只在 `ui/SkillRarity.js`（别和装备 7 档品质混用）；③ 精英怪等战斗参数进 `balance.json`，引擎不写字面量；④ **跨端表**（VIP 等级/特权/中文名）放仓库根 `shared/vipLevels.json`——client 直接 import JSON，server `fs.readFileSync` 同一份（`PERKS` 由 levels 派生）；Vite 需 `server.fs.allow` 放开仓库根（已在 `client/vite.config.js` 配好）。⑤ 属性中文名 `STAT_NAMES`（长名）/`STAT_NAMES_SHORT`（卡片短名）只在 `client/src/data/statNames.js`，`ui/statNames.js` 只 re-export + 格式化助手，引擎（`GameState.getBonusBreakdown`/`EquipmentForgeSystem._migrateLegacy`）和场景（`MenuScene`/`GameScene` 的 `AFFIX_CN`）一律 import；⑥ 首通钻石只在 `levels.json.diamondReward`，经 `LevelManager.startLevel` 带进运行时，`GameScene` 不许再写 `|| 50` 兜底；⑦ 服务端数据目录解析只在 `server/src/dataDir.js` 的 `getDataDir()`（函数而非模块级常量——测试用 `import('...?cachebust')` 只重载 service 不重载依赖，常量会让隔离目录失效）。**`SingleSource.test.js` 21 条结构测试**：去注释后扫源码 + 锁 `balance.elite`/`starThresholds`/`dailyRewards.cycle`/VIP 15 档 + 断言各 `defaultSave()` 能被构造器直接消费 + 六部位数组/宝石色/稀有度色/VIP 表/属性名表/`LASTLINE_DATA_DIR` 解析/`diamondReward` 兜底不许有第二份。新增一种"每处都要抄一遍"的表，先问它该住在哪个引擎里（跨端 → `shared/`）。
16. **震屏/全屏闪光/飘字/粒子密度只走 `ui/FxSettings.js` 的 `fx.shake/flash/particles/showPlainDamageNumber`**（v9.54，玩家："特效太晃"）：此前 26 处 `cameras.main.shake/flash` 散在 7 个文件，开关无处可加。三档 `full/reduced/off` 持久化在 `localStorage.lastline_fx`（纯显示偏好，不进存档）；**高频触发的震屏（每次暴击/短 CD 技能/每次击杀）必须标 `{ highFreq: true }`**——reduced 档直接不触发，这是"一直在晃"的主因；低频大事件（BOSS 狂暴/死亡/撞墙）不标，减弱但保留反馈。`FxSettings.test.js` 扫源码：生产代码里 `cameras.main.shake/flash(` 只允许出现在 `FxSettings.js`。实机对比：同一关 20s，full 17 次震屏/1920ms → reduced 11 次/792ms → off 0 次（`tools/fx-level-check.mjs`）。

## 五、高频坑（全部踩过，别再踩）

- **`node --check` 抓不住运行时错误**：TDZ（块作用域 row is not defined）、悬空引用（cfg/enemy/BASE_POWER_UNIT is not defined）——**现在 `npm run lint` 能抓悬空引用**（v9.47），TDZ 仍要靠"直达该分支的测试"或控制台实测。
- **边缘分支必须有直达测试**：eliteDamage 分支、套装分支、pity 骨架——都是"只在特定玩家状态下执行"的路径，上线即炸。
- **浮点尾数**：显示端一律 `Math.round(x*100)/100`（fmtVal 模式）；存档迁移归一（v8.12）。
- **Phaser 布局**：网格先算总宽（540 画布，2 列×240 是上限）；wordWrap 换行文本高度不可预知，禁入流式布局；DOM 输入框用 getBoundingClientRect 等比映射。
- **Phaser 显示对象的 (x, y) 是中心（origin 0.5 默认），不是左上角**（v9.60）：滚动条曾写 `rectangle(x, viewTop + 4, 4, trackH)` 把 y 当"顶边"，结果轨道中点在视窗顶部、从屏幕外一直伸到列表半截——实机截图是一条穿过标题的蓝线，玩家："滚动条非常不合理"。竖条/进度条要么 `y = top + h/2`，要么 `setOrigin(0.5, 0)`；**新增任何"从某条边开始排"的图形先确认 origin**。
- **中文文案不能靠基础 wordWrap 兜底**（v9.58 简报 / v9.59 技能卡 / v9.60 章节过场，三犯）：Phaser 基础 `wordWrap` **只在空格处断行**，中文/emoji 整段不断行直接溢出容器——技能卡描述（`UpgradeOverlay._renderCards`）"旋风强风收退…"整行跑出卡片右缘；`StoryOverlay` 正文最宽 53 字约 900px，在 540 画布里左右两半都被裁掉（玩家："章节之间的过场剧情有时候没有办法完全显示"）。注意 `wordWrap: { align: 'center' }` 里的 align **不被 Phaser 读取**，必须写在样式外层。修法：文本块要么 `wordWrap: { width, useAdvancedWrap: true }`（按字断行），要么在生成端限长（`CounterHint.MAX_UNITS` 全宽当量 + 放不下就减少推荐项）。**新增任何动态中文文本先问"这行断得开吗"。**
- **全屏阅读层要压过主菜单常驻层**（v9.59，接 v9.56 那条）：主菜单战力条是 depth 801/802（刻意压在 700 面板之上），剧情面板（原 700）滚到底时"第19章"行被"⚡战力 0"压住、下层按钮透上来。全屏列表/阅读类面板用 **810**（账号 880 / 登录 900 仍在上面），遮罩不透明度提到 **0.97**（0.94 时底部菜单按钮仍能透出"签到/属性"的影子）；**新面板选 depth 前先 `grep setDepth` 看主菜单有没有更高层的常驻元素**。
- **动态布局防重叠**：固定锚点自底向上（gBottom→标题→按钮→词条区），极端值验算。
- **构造器传参错位 JS 不报错**：GachaSystem 曾 7 实参塞 6 形参。
- **可选链 `?.call` 是 bug 遮蔽器**：方法不存在时静默跳过。
- **伤害飘字必须看 `applied` 不看 `damage`**（v9.48）：`hit` 事件里 `damage` 是理论伤害，`applied` 是经抗性/护甲后 `Enemy.takeDamage` 真实扣的血（`enemy.lastDamageTaken`，致死时 clamp 到剩余血量）。**致死一击也要飘字**——以前 `!ev.target.alive` 直接 break，一击秒杀的敌人永远看不到数字。
- **EnemyRenderer.sync 里多处写同一属性会互相覆盖**（v9.50）：`bodyGroup.setY` 被出场动画（+14 升起）和濒死颤动（±0.8）先后写，后者赢。出场动画分支现在 `continue` 跳过后续——新增任何"每帧写 bodyGroup 变换"的逻辑都要放在该分支**之后**，或者明确互斥。
- **Phaser Arc/Circle 改 `radius` 属性不重绘**：必须 `setRadius()`；tween 时用一个 proxy 对象 `{r}` 做 targets + `onUpdate: () => shape.setRadius(proxy.r)`。`add.circle` 默认白色实心，画空心圈要 `setFillStyle()` 清填充。
- **出场预警事件的坐标要用落点不是当前位置**：空降敌人在 `beginSpawnAnim` 时 `row` 已被改到上方 2.2 格，`spawnWarn` 若取 `enemy.row` 会画在空中——取 `enemy.spawnAnim.targetRow`。
- **实验性：布局 bug 盲调三次不如实测一次**——`window.game` 已暴露，控制台遍历 scene 树打印坐标（v9.31 方法论）。`client/tools/visual-check.mjs`（v9.49）用 Playwright 直达 GameScene 截图 + 收集 console error：`cd client && node tools/visual-check.mjs`（需 dev server 在 :30000；`VISUAL_OUT` 环境变量指定输出目录）。**headless 实机验证三个坑（v9.50b，脚本已处理）**：① headless 下 rAF 只有 ~2fps，Phaser `TimeStep.smoothDelta` 把 >`_min` 的真实 delta 替换成 16ms → 游戏时间几乎冻结（倒计时不动、简报不淡出）；解法：`loop.sleep()` 后用 `game.headlessStep(t, DT)` 手动推进（跳过渲染，纯模拟）。② `TweenManager.getDelta` 基于 **`Date.now()`** 不是帧 delta → 模拟跑得快时 tween 不动；解法：`tweens.paused=true` 后每帧手动跑 `TweenManager.step` 核心循环（`tween.update(delta)`，**delta 单位是毫秒**——传秒会慢 1000 倍）。③ 升级三选一会打断 `GameScene.update`，headless 无人点击 → 永远卡住；脚本每 30 帧检测 `upgradeOverlay.isVisible()` 自动点第一张卡。**别靠"等 N 秒截图"判断动画是否正确**——先探针 `state.waveCountdown`/`enemies.length` 确认模拟真的在走。
- **颜色工具函数必须同时认 `#hex` 和 `rgb()`**（v9.50b）：`BackgroundPainter` 的 `qday`/`qgreen` 输出 `rgb(r,g,b)` 字符串，旧 `mixHex`/`hexToRgba` 只 `parseInt(slice(1), 16)` → NaN → 草地顶部被混成深棕（截图里像"远处变暗的纵深"，其实是 bug）。统一走 `parseColor()`；`BackgroundPainter.test.js` 锁定了两种输入等价。
- **"修复"死代码前先确认它为什么是死的**（v9.50b）：原版远景 skyline `baseY=H*0.42` 在地面之下、被后画的 `fillRect` 盖住——从来没显示过。v9.49 把它"修"到地平线上，结果 60px 天空带塞满房子挤掉太阳/月亮（用户："顶部多了很多奇怪的房子"）。**死代码可能就是设计**（或至少是玩家已习惯的样子），还原比修复安全。
- **同一指标只能有一个定义**（v9.53b→f，用户："16 阶武器分数反而更低，换上却 +20" → 追问"怎么会出现多种口径实现一种功能"）：单件评分 `scoreEntry` 的品阶/品质权重是 v9.20 底盘接入实战**之前**定的（tier×3/品质×12），而主菜单总战力 `getTotalPower` 一直把底盘 1:1 算进去——两个数字对同一件事给出相反结论（亮亮 16 阶彩武 404 vs 10 阶 352，总战力却只掉 20）。**v9.53b 只补了底盘 = 局部修补，用户第二组数字证明公式仍是两份**。v9.53f 根治：`PowerScale.js` 唯一权重表，`powerContribution` 唯一贡献函数，`getTotalPower` 只做加法——铁律 10b/10c + `PowerScale.test.js` 四条结构测试。**教训：补丁前先问"为什么会有第二个公式"，而不是把第二份也补一遍。**
- **"接线"漏一处 = 功能静默失效**（v9.53g）：`EquipmentForgeSystem.setEquippedMap()` 从 v9.3x 起就存在，但**生产代码零调用**，`combine()` 的"已穿戴不可合成"守卫读 `save.equipped`（生产从来不存在）→ 守卫从未生效。修法不是补一处调用，而是**构造器第 4 参直接接 `globalSave.equipped`**——"必须记得调"的 API 就是会被遗忘的 API。同一类还有：`g_attack` 每级被算两次（显式 ×5 + 未登记进 `DOUBLE_COUNTED_DAMAGE_SOURCES` 的乘区 ≈5）。**结构化守卫要用测试锁"每个入口都走同一路径"，不是靠注释提醒。**
- **兜底表一定会漂移**（v9.53h）：`DailyRewardSystem` 曾内联一份 7 日签到表当 `balanceConfig` 缺失时的兜底，早已和 `balance.json` 变成两个游戏（day4 钻石100 vs 锻造石30、day6 钻石200 vs 图纸10）。修法是**兜底直接引用同一份 JSON**（`const cfg = balanceConfig?.dailyRewards || balanceData.dailyRewards`），不是"记得两边一起改"。同轮：星级阈值从 `completeLevel` 内联 0.8/0.5 改为读 `balance.json.starThresholds`（并删掉键名不一致的死 `static`）；佣兵 `6.5` 公式收进 `MercenarySystem.getPassiveAttack()`，酒馆显示不再手抄。**任何"先写一份默认值、以后再读配置"的设计，默认值都要指向配置文件本身。**
- **跨包常量 = 两份，迟早不同步**（v9.53j）：VIP 门槛/特权在 client `VipSystem` 与 server `VipService` 各一份（服务端还多一张 `PERKS`，且客户端 `perks` getter 根本不读服务端回来的 perks）。修法不是加对比测试，而是仓库根 `shared/vipLevels.json` 一份——client import、server `fs.readFileSync`（服务端 PERKS 从 levels 派生）。**跨端共享表放 `shared/`，客户端构建/开发服务器要放开 `server.fs.allow`。**
- **同一"扣墙血"只能有一个折算函数**（v9.53k）：`wallHp` 词条减伤原先只在"敌人撞墙"分支实现（`const wallReduce = …`），solarFlare 环境灼烧和 BOSS 远程弹各自 `lives -= x` 直扣——同一件装备对"谁打的墙"给出两种结果。修法是把减伤收进 `_wallDamageAfterReduce()`，三处调用；**新增墙伤来源（新 BOSS 技能/新环境）必须过这个函数，别写 `lives -=`**。
- **headless 实机脚本别用 `waitUntil: 'networkidle'` 进游戏页**（v9.54）：Vite 的 HMR WebSocket 让网络永远不 idle，`page.goto` 必超时；用 `domcontentloaded` + `waitForFunction(window.game…)`。另：两个 headless 脚本不要并行跑（抢 CPU，`endless-check` 的 27 波推进会慢到像卡死）；项目没有 favicon，浏览器每次加载的 404 不是业务错误，脚本里要过滤。
- **实机脚本里 `import('/src/xxx.js')` 拿到的可能不是游戏在用的那个模块**（v9.61）：Vite 开发态模块 URL 带 `?t=时间戳`（HMR），`import('/src/ui/AudioSystem.js')` 会创建**第二个单例**——`fx-level-check` 包了它去数 `enemyHurt` 调用，计数恒为 0，查了两轮才发现。要拿真实实例：`performance.getEntriesByType('resource').map(e => e.name).find(u => /\/src\/ui\/AudioSystem\.js/.test(u))` 再 import。另：v9.59 简报阻塞后，**所有进 GameScene 的实机脚本都要先 `gs._closeBriefing()`**，否则 `update()` 第一行 return、永远 wave 0（fx-level-check 三档全 0 就是这个）。
- **Phaser Tween 实例没有 `onComplete` 属性**（v9.61）：回调在 config 里，实例上取是 `undefined`。headless 下手动推进要跑 `tween.update(dt)`（`fx-level-check` 的 `tweenStep` 写法），别指望 `tw.onComplete?.()`。
- **"计数触发了"≠"听得见"——音频改动必须离线渲染量峰值**（v9.61，玩家："敌人受击/击倒/先锋官挨打声音听不到"）：首版 `_formant` 把两个带通**串联**（bp1→bp2），各约 100Hz 的通带不重叠，第二个滤波器在第一个的阻带里工作——实机计数 45/6/10 次全在响，离线渲染峰值却只有 `hit()` 的 **0.18 倍**（−15dB），在枪声+BGM 下等于没有。共振峰合成必须**并联相加**（源分别接进 F1/F2，输出汇到同一包络）。修完用 `tools/voice-level-check.mjs`（OfflineAudioContext 渲染每个音效量峰值/RMS，以 hit 为基准）校准：受击 ≈1.1x、击倒 ≈1.7x、先锋官 ≈1.7x；**低音高（BOSS pitch 0.55）经同一组滤波器输出更小，要按 1/√pitch 补**，否则"更重"变"更小声"。mock AudioContext 没有 DSP，vitest 只能锁拓扑（并联 + `FORMANT_GAIN` 存在），响度只能实机量。
- **控制台 400/401 先看是谁在监听端口**（v9.56，用户贴 `vip/info 400 {"error":"Missing playerId"}`）：这个字符串在源码里**不存在**——30001 被一个两周前手动起的 `node src/index.js`（无 `--watch`）占着，鉴权中间件（v9.38）比它晚提交。`npm run dev` 的 `--watch` 进程因端口冲突静默失败，Vite 代理到旧后端。**接口行为和源码对不上 → `Get-NetTCPConnection -LocalPort 30001` 查 OwningProcess 再看 CreationDate**，别先怀疑代码。
- **主菜单 depth 800+ 的元素会压在面板弹窗之上**（v9.56，截图抓到）：v9.42 把战力条（`menuPowerBg/Text`，y=842，x 375~525）提到面板之上是为了"面板开着也能看战力跳动"，但 ForgePanel 部位弹窗底栏 `btnY=840`、最后一格 x 416~508 与它**完全重合**——"换宝石"按钮被压了两周没人注意，换成"🧬转系列"后截图里变成"🧬战力0 70"才发现。修法：`ForgePanel.onPopupToggle(open)` 回调，弹窗开→藏战力条、关→显。**新增任何主菜单常驻元素，先对照面板的 `btnY`/`resY` 锚点。**
- **"多套同构"是设计债，不是配置复用**（v9.57，用户："4 种不同方向的套装最后的效果都一致的？这样合理嘛？"）：v9.53 的 6 套装共用一张 `SET_BONUS`，只有"哪个元素吃 45%"不同，且 6 件档人人送枪械 +10%——系列没有身份，选哪套只看"先凑齐哪套"；枪械流没有自己的套（16 个主动技能没有"枪械元素"），只能在 6 件档吃大锅饭。修法不是给每套调数值，而是**让 6 件档挂到元素自带的状态效果/抗性表上**（灼烧/冻结/麻痹/击退/抗性/CD）+ 新增 🔫火线（`element:null`，枪械穿透 +1）。两条教训：① 同一张表给 N 个"平行选项"共用 = 它们其实是同一个选项，平行要有差异得有独立的维度（这里是对齐游戏已有的元素状态机制，不引新系统）；② "人人有份"的加成（枪械 +10%）要挪到专属套里，否则专属套没有存在价值。**首版控制加成只判 `effect.type` 不判 `_element`，被直达测试抓到**（寒霜给风系冻结也 ×1.3）——"元素套"和"通用控制套"差一个条件判断，新接线必须有"不该触发的元素不触发"的反向测试。
- **套装条进度条曾压在 6 件档文案上**（v9.57 实机截图抓到）：文案从 `cx-150` 起约 300px，进度条从 `cx+110` 起——"穿透+1"被橙色格子盖住。v9.56 之前 6 件文案"元素+30% 枪械+10%"等长，只是没人穿满 6 件截过图。现进度条 `cx+150` 起宽 17 间距 20（右缘 528 < 540），文案间距 3 空格→2；`ForgePanel.runtime.test.js` 锁"文案区 ≥290px / 不出画布"。**动态布局的极端值（6/6 全激活 = 最长文案）要有截图或坐标断言。**
- **部署路径/展示文案也是"同一概念"**（v9.53l~n）：`LASTLINE_DATA_DIR` 曾在四个 service 各解析一份（改部署要改四处，且测试里 `import('...?cachebust')` 只重载 AuthService 不重载它的依赖 → 隔离目录失效，**所以解析必须是函数 `getDataDir()` 而不是模块级常量**）；`diamondReward` 每关都配在 levels.json，但 `startLevel` 从没带进运行时 → `|| 50` 兜底让 200 关恒发 50（`||` 还会把合法的 0 变 50）；属性中文名（`wallHp`/`element_*`/`debuffTargetDamage`…）在 6 处内联且说法互斥（城墙血量/防线血量、火系/火系伤害）。现分别收口到 `server/src/dataDir.js`、`LevelManager.startLevel`（唯一来源 levels.json）、`client/src/data/statNames.js`（长名 `STAT_NAMES` + 短名 `STAT_NAMES_SHORT`，`ui/statNames.js` 只 re-export 格式化助手）。**排查"多口径"时连默认值和文案一起查——同一 stat/字段在 UI、引擎、数据表三处的说法都算一份定义。**

## 六、控制台调试（玩家可配合输出）

```js
// 布局排查：遍历场景树打印全部文本元素坐标（面板打开状态下跑）
const scene = game.scene.getScene('MenuScene');
const out = [];
function walk(list, dx, dy) {
  for (const o of list) {
    const wx = dx + (o.x || 0), wy = dy + (o.y || 0);
    if (o.text !== undefined) out.push({ y: Math.round(wy), x: Math.round(wx), w: Math.round(o.width||0), text: (o.text||'').slice(0,16) });
    else if (o.type === 'Container' && o.list) walk(o.list, wx, wy);
  }
}
walk(scene.children.list, 0, 0);
out.sort((a, b) => a.y - b.y || a.x - b.x);
console.table(out);
```

## 七、游戏系统速查

- **技能**：16 主动（枪械 0.3s CD 是 DPS 基准 66.7，技能合理带 8%~50%）+ 6 被动（连射=发射期扇形/分裂=命中后溅射 40% 小弹/穿透/弹射/巨大化/连锁爆炸）。等级成长 ×1.25 伤 ×0.90 CD；控场技能（icestorm 冻结+0.2s、drone 减速+0.1s、cyclone 击退+0.3）升级涨控不涨伤。
- **敌人**：28 种 12 类被动行为（explode/fly/dash/heal_aura/burrow/revive3/enrage/vampire/bandage_heal/dodge/免疫系/抗性系）。**精英怪**（v9.53g 修复"累计进度"口径）：进度 **剧情=全局关卡序号 `levelRuntime.stage`（S1-08 起）/ 无尽=局内波数 `currentWave`（第 8 波起）**，达到 `balance.elite.startProgress` 后每只 `elite.chance` 概率 → 血×`hpMult` 赏金×`bountyMult` 撞墙+`wallDamageBonus` 金环。此前剧情分支写 `(currentWave-1)*totalWaves+currentWave`（只用关内波数，任何 ≥8 波的关第 1 波就出精英，且对 w 平方增长）；无尽用 composer 关卡档（第 4 波就 ≥4）。参数全部读 `balance.json` 的 `elite` 块，**有直达测试**（`GameState.integration.test.js` 剧情 stage=2/10、无尽第 7/8 波）。**出场方式**（v9.50，`GameState._applySpawnStyle` 随机分流）：飞行系 80% 侧飞/20% 顶部；精英固定预警圈召唤；地面怪 顶部 45%/钻地 30%（row 1~3）/空降 25%（带伞，落点 row 1~2.5）。**出发行 ≤3 是行程平衡约束**（普通僵尸到墙 ≥6s vs 顶部 8s，有直达测试锁定）。出场中 `isTargetable()=false`，推 `spawnWarn` 事件给 `EffectsLayer.spawnWarn` 画地面预警圈/边缘箭头。
- **布局**（v9.50c）：`GRID.CELL_SIZE=60, OFFSET_X=30, OFFSET_Y=172`（v9.48 原 56/46/160）；`Player.y=12`（墙下方那格中心，原 12.7）。战斗区 720×480（原 672×448，+14.8%），敌人区 y=172~892，城墙 y=892，墙下 **68px**（原 128），玩家中心 = 墙+30、脚离底 22。顶部天空带 y=48~128（**80px**，原版 82）：太阳/月亮 r=30、云 40~68px **按天空带高度等比缩放**（`band = OFFSET_Y-44-48`）。简报面板 y=52~148（临时 2.8s）。右侧 SkillBar `x=GAME_WIDTH-20`（与敌人区重叠 6px 可忽略）。**三者零和**（画布 960 固定）：天空↑要 OFFSET_Y↓、墙下↓要 OFFSET_Y↑——解法是把玩家从"墙后 0.7 格"改到"墙下那格中心"（12.7→12），墙下只需 68px，省出的全给天空。**约束有直达测试**（`GridConstants.test.js` 10 条：宽度=540、玩家脚离底 20~30、头顶不压墙、墙 y=892、天空带≥78、面积≥+14%、敌人区右边≤510）。
- **章节背景**（v9.51）：**8 套 Q 版主题**（`client/src/ui/BgThemes.js`，`CHAPTER_THEME` 把 20 章按叙事分组）：晴野(1,2)/毒雾林(3,16,18)/火焰(4,6,7)/风暴(5,12)/灰烬废墟(8,10,11,15,19)/紫异空间(9,17,20)/新生(13)/翠谷(14)。每套：天空三色+草地两色+太阳色+远景剪影类型（远山/蘑菇/火山/电塔/断墙/水晶/樱花丘/风车）+中景+花色。**不再从 chapters.json 的暗夜色推导**（v9.50 的 `qday` 把 20 章统一抬到晴天基准后只剩色相 ±38/255，玩家看不出来）；`chapters.json` 不动，原 bg 仍供 AmbientLayer 天气层。远景约束：露出高度 ≤ band×0.5、太阳（x=W×0.74）正下方压低 45%、夜空主题不画云。`BgThemes.test.js` 7 条锁定映射完整性（漏章/拼错 key 会被抓到——第 16 章就是测试抓出来的）。实机验证：`cd client && node tools/bg-themes-check.mjs`（8 章各开一页截 `bgtheme-<章>-<主题>.png`，headless 推进 4s 让简报淡出+自动点升级卡）。
- **BOSS**：10 个（boss.json），技能 summon/speedBurst/roar/rangedAttack + **狂暴**（v9.18：存活 6 分钟触发，**血量触发已禁用**（hpTriggerPct=null），无敌+×2 速 10s，每场一次）+ **环境效果 9/10**（v9.40：darkFog 弹速×0.55~0.7 / solarFlare 墙灼烧 / empField CD×1.2~1.3，死亡解除；gluttony 无环境=首个 BOSS 新手梯度）+ 免疫/弱点表全配。
- **音频**（`AudioSystem.js`，WebAudio 程序化合成零素材）：BGM 按章节主题（`BGM_MOODS`）三轨+BOSS/狂暴层；**所有 BGM 音符经过 `_bgmGain` 总线**（v9.50c），`stopBgm` 停调度 + 0.25s 淡出断开总线（已排进去的 3s 铺底长音一起静音）。GameScene 在 `_onLevelCleared`/`_finalGameOver`/`shutdown` 三处调 `stopBgm`——此前**没有任何地方停 BGM**，结算页/回菜单后战斗 BGM 一直循环。菜单无 BGM（原版如此）。**v9.61 配音**（分两层，别用一种方案做所有事）：① **战斗拟声走合成**（`_formant`：锯齿波 + 两个带通共振峰 ≈ 第一/第二共振峰 + 下滑音高 + 气息噪声）——每秒可能几十次命中，用采样会糊成一片也做不出变调；`enemyHurt`（150ms 节流 + 35% 随机省略，受击是点缀不是节拍器）/ `enemyDown`（160ms）/ `playerHurt`（500ms，与 `wallHit` 的低频撞墙声叠放），BOSS 体型 pitch ×0.55~0.6；接在 `GameScene.routeEvents` 的 `hit`/`wallHit` 分支，**引擎不碰 audio**。② **章节旁白走预生成 mp3**：`tools/gen-voice.mjs`（edge-tts `zh-CN-YunjianNeural` -4%，需 python venv；`TTS_PYTHON` 指定解释器）→ `public/voice/story/chNN.mp3` + `src/data/storyVoice.json`（时长清单，**mp3 逐帧解析的真实时长**——VTT 末 cue 比音频短 2.5s，按它排会让文字先于声音结束）；`StoryOverlay` 按 `chapterId` 查表 → `audio.narrate()`，打字节奏 = `(duration-400ms)/字数` 夹在 28~400ms/字；旁白期间 `_duckBgm` 压到 0.35；并发上限 3 抢最旧；`StoryLog.test.js` 锁"20 章全覆盖 + 字数与正文一致"（改文案忘重跑脚本会被抓）。**语音开关** `voiceEnabled` 独立于音效总开关，持久化 `localStorage.lastline_voice`（纯听觉偏好不进存档），HUD 顶栏 🗣️/🤐。**商用前换成有授权的 TTS 或真人录音**——只改 gen-voice 的 voice/synth，运行时接口不动。
- **宝石**：7 品质（白→至尊）数值定档无随机；通用 20 词条+部位专属 13 词条（minQuality 门槛）；3 同词条同品质→升档合成；**洗练**（v9.40：仅红/至尊，`rerollAffix` 等权池含专属、排除当前词条，锻造石 20）；战力=攻击力聚合 `gemPower`（攻击 1:1/伤害%×1/暴击 1%≈3.5/秒杀 200/头选 250；**防御不计战力**，单开 `gemSurvival`）。
- **装备**：6 部位×7 品质×品阶；词条洗练（锻造石 10/次）；合成 3 同部位同品质→升档；部位强化 Lv10 槽位继承。词条池 14 条：7 条管线词条（攻击/暴击/暴伤/所有伤害/防线血量）+ 7 条 special（六系元素/枪械/对负面怪/对高血怪，v9.47 起经 `getSpecials` 并入 `gemSpecials` 生效）。**套装（v9.53）**：6 系列烈焰/寒霜/雷霆/狂风/破甲/聚能 ↔ 火/冰/电/风/物理/能量；`tier ≥ 3` 生成时随机带 `setId`（`setId:false` 显式关闭）；合成 3 件里 ≥2 件同系列继承多数，否则随机；**档位累加**（6 件 = 2+4+6 三档全开）；元素/枪械走 `getSpecials`、全伤%/攻击走 `getEquippedModifiers`（铁律 10 两处都接）。ForgePanel 主页部位卡下方有套装条（`n/6` + 三档 ●○ + 6 格进度条）。**老存档补发（v9.55）**：构造器 `_migrateSets` 一次性给 tier ≥ 3 无 `setId` 的装备随机补系列（`setsMigrated` 标记防二次构造误补 `setId:false` 的有意不带），tier < 3 不补。**系列转移（v9.56）**：`transferSet(uid, targetSetId)` 确定性换系列、不动词条，价 `20 + tier×5` 锻造石（`getTransferCost`，吃 VIP 折扣）；UI 在部位弹窗操作行第 4 格（原"换宝石"让位——弹窗顶部已有宝石面板入口），点开选择条（`_buildTransferPicker`，锚点 `dY-62`，每格 60 宽两行：系列名 + 6 件专属短文案）；无系列装备禁用并说明。实机：`cd client && node tools/set-transfer-check.mjs`（headless 绕过 `_bootAuth` 直接 `_createAfterAuth`，需关掉自动弹的签到面板）。**v9.57 套装身份重构**（用户："4 种套装效果都一致合理吗"→"枪械没专属不公平，加一个系列"）：之前 6 套共用 `SET_BONUS` 完全同构、6 件档人人送枪械 +10%。现在 **7 系列 = 六系元素 + 🔫火线（`element:null`，枪械专属）**；2/4 件档 7 套一致（元素或枪械 +15% ｜ 全伤 +8% 攻 +20），**6 件档按系列分化** `SET_SIX_PIECE`：烈焰灼烧 DoT +50% / 寒霜冰系冻结时长 +30% / 雷霆电系麻痹时长 +30% / 狂风风系击退 +30% / 破甲**物理系**无视 20% 抗性 / 聚能能量技能 CD -10% / 火线枪械穿透 +1。接线：`getSetTotals().six` → `getSpecials().setSix`（cdReduce 元素限定转 `setElementCd`）→ `_mergeEquipSpecials` 透传 → GameState 消费 5 处（`useSkill` 给 `result.effect` 打 `_element` 标记 + 元素 CD；`_applyEffect` 按元素放大 freeze/stun/knockback/burn；`_hitEnemy` 抗性预补偿 `damage ×= (1-r(1-p))/(1-r)`；枪械 `pierce` 加 `setSix.gunPierce`；`getBonusBreakdown` 列出）。**控制加成必须按元素限定**（测试抓到：首版只判 effect.type 不判 `_element`，寒霜给风系冻结也 ×1.3——又变回"通用控制套"）。加入火线后老存档**不重新补发**（用户决定）：老装备保持 6 系，火线靠新掉落 + 转移。UI 文案从 `SET_SIX_PIECE` 派生 `SET_SIX_LABEL`（不手抄第二份）。
- **佣兵**：6 个（flame/shotgun/mg/sniper/arrow/chrono），被动攻击拥有即生效——**v9.36 起 1:1 注入 baseAttack 走 attackMult 独立乘区**（不再灌进 damage 顶穿软上限），出战 2 位有独立弹道+专属色。
- **关卡**：4 章（S1-S4）×50 关 = 200 关（chapters.json 的 20 章是背景主题，非进度章），两级选关（章节卡→章内翻页+滑动），unlockAfter 链式解锁，精英难度开关（**v9.58 门槛：该关普通通关才算解锁**，`LevelManager.canPlayElite`；未通关时 startLevel 静默降普通）。**进关简报（v9.59/v9.60 阻塞式）**：面板垂直居中，标题「第 N 章 · 第 X 关 · 关名」，敌情策略 1~3 行 + 掉落品阶；`_briefingOpen` 期间模拟全停，点"▶ 开始战斗"才继续并立刻弹首次三选一，点"✕ 退出战斗"直接回主菜单（本关未开始、不发奖）。
- **无尽模式**（v9.29 / **v9.52 荣誉制 + 快速跳关**）：`EndlessComposer` 合成波次（每 5 波 +3 关卡档、每 10 波 BOSS 轮换）。**荣誉制**：`GameState.rewardPolicy='honor'`（有 composer 即默认）——击杀不掉装备、BOSS 不给金/钻/宝石、波次不掉锻造石/图纸/宝石、败局无 30% 安慰金；局内金币只是 HUD 数字不入全局档。**唯一奖励 = 一次性里程碑**（`ENDLESS_CONFIG.milestones`：10/25/50/100 波 → 500/1000/2000/5000 钻 + 材料 + 称号），存在 `globalSave.endless.milestones`，败局时 `claimMilestones` 把 ≤本次波数的所有未领档一起发。**跳关**：清波用时 <10s/<20s/<35s → 跳 3/2/1 波（`skipForWave`），**BOSS 波不可越过**（第 9 波秒清 → 第 10 波照打）、**漏怪的波不跳**（防撞墙换跳关）、计时用真实秒不受 2x/3x 倍速影响、**从首只怪出场起算**（`_waveClockStarted`——出怪节奏是系统定的不该算玩家的；`waveElapsed` 出场那帧归零）；跳过 = `WaveManager.skipWaves` 只推进计数，难度档位按新波数算（跳得越快怪越强）。**跳关可理解性（v9.53，用户问"为什么 4s 有时跳 1 有时跳 3"）**：`waveComplete.skip` **始终**带信息（`{skip, nextWave, seconds, wantSkip, reason}`，`reason` = `leak`/`boss`/`slow`/null），横幅按原因解释（漏怪 N 只本波不跳 / 下一波 BOSS 不可跳 / slow 不弹免刷屏），HUD 波中实时显示 `⏱6.2s · 跳 3`（绿≥3 / 黄≥1 / 灰 0；漏怪后红"漏怪不跳"）。`wantSkip = rawSkip`（不受 BOSS 截断的想跳数）。升级三选一由经验球驱动，与跳关无关照常弹。结算页按钮锚点随里程碑行数下移（`btnY = max(cy+37, y+12)`）。实机：`cd client && node tools/endless-check.mjs`（需 dev server；截 `endless-skip-banner.png` / `endless-gameover-milestones.png`；**横幅文字在 Container 里**，查 `scene.children.list` 要递归进 `Container.list`）。

## 八、已知未实现 / 后续项

> v9.38~v9.40 已清掉：~~宝石洗练~~、~~BOSS 环境扩展~~、~~TOKEN_SECRET 进程级~~、~~22 类死词条~~。
> v9.47 已清掉：~~装备 special 词条死词条（合成不生效）~~、~~登录零限流~~、~~改密/删号零鉴权~~、~~存档零校验~~、~~无 CI/无 lint/单 chunk 打包~~。

1. **BOSS 主动攻城**（巨兽挑战：拆城墙技能/10% 血上限伤害）——独立玩法，未立项
2. **VIP 9 项功能性特权**（快速战斗/扫荡/BOSS 宝箱/尊爵…）只有名字（`VipSystem.js` 展示），实际生效仅洗练折扣/锻造石掉落——每项是独立功能
3. **DebugPanel**（?debug=1）滑杆不持久化——设计如此
4. **users.json 密码哈希曾进入 git 历史与 origin 远端**（两个早期提交，仓库 public；涉及的两个早期测试账号已于 10-07 删除，另两个为现测试号）。v9.47c 已完成：`git rm --cached`、移除自动补种与登录页明文提示、`server/src/data/` 整目录 gitignore、全仓库清除明文密码、`git filter-repo` 重写历史（删文件 + `--replace-text` 抹掉旧源码/文档里的明文凭据）+ force push。**残余风险**：重写只阻止"未来翻到"，不撤销已公开两个多月的事实——测试账号密码曾在仓库里明文可见，是否更换由用户决定
5. **GameState 1550 行 / GameScene 1076 行**超合并门禁 300 行（开发流程.md）——待拆，高风险需先补分支测试
6. **levels.json 大量 brief 仍是占位文本**"第 N 关"（GameScene 用正则兜底显示章节副标题）
7. 佣兵 attackMult 1:1 对满氪约 +42% DPS（v9.36），**上线前需 `?debug=1` 实测 BOSS 手感**
8. **存档无备份/非原子写**：`SaveService.save` 直接 `writeFile` 覆盖，写一半崩溃即损坏；建议临时文件 + rename，保留最近 N 份 `.bak`（`saves/` 里已有手工 bak 文件说明需求真实存在）
9. **CI 尚未在 GitHub 上实际跑过**（v9.47 新增 workflow，本地 `npm run test:all` 等价序列已通过）——首次 push 后看一眼 Actions 页
10. **限流是单实例内存实现**：多实例部署时各实例独立计数，需换 Redis 或粘性会话

## 九、提交纪律（血泪教训）

- **每轮修复验证通过后立即 commit**——v8.9 曾因未提交 + git checkout 事故回滚丢 200 行
- git checkout -- 前必须 `git diff --stat` 评估波及面
- 服务端接口改动：起真实服务 Invoke-RestMethod/fetch 实测，不只跑单元测试
- 新分支上线配"走到该行"的最小测试
