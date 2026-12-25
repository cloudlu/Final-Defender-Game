import Phaser from 'phaser';
import { GameState } from '../engine/GameState.js';
import { LevelManager } from '../engine/LevelManager.js';
import { loadGameConfigs } from '../data/loadGameConfigs.js';
import { gridToPixel, pixelToGrid, GRID, GAME_WIDTH, GAME_HEIGHT } from '../engine/GridConstants.js';
import { UpgradeOverlay } from '../ui/UpgradeOverlay.js';
import { LevelClearOverlay } from '../ui/LevelClearOverlay.js';
import { EffectsLayer, SKILL_COLORS } from '../ui/EffectsLayer.js';
import { QC, FONT_ROUND } from '../ui/FontKit.js';
import { EnemyRenderer } from '../ui/EnemyRenderer.js';
import { XpOrbRenderer } from '../ui/XpOrbRenderer.js';
import { ProjectileRenderer } from '../ui/ProjectileRenderer.js';
import { MercRenderer } from '../ui/MercRenderer.js';
import { HudView } from '../ui/HudView.js';
import { SkillBar } from '../ui/SkillBar.js';
import { WorldRenderer } from '../ui/WorldRenderer.js';
import { BossHpBar } from '../ui/BossHpBar.js';
import { audio } from '../ui/AudioSystem.js';
import { GlobalUpgradeSystem } from '../engine/GlobalUpgradeSystem.js';
import { EquipmentForgeSystem, QUALITY_NAMES, SLOT_NAMES, SLOT_ORDER } from '../engine/EquipmentForgeSystem.js';
import { MercenarySystem } from '../engine/MercenarySystem.js';
import { GemSystem } from '../engine/GemSystem.js';
import { VipSystem } from '../engine/VipSystem.js';
import { DailyRewardSystem } from '../engine/DailyRewardSystem.js';
import { ReviveSystem } from '../engine/ReviveSystem.js';
import { RefreshSystem } from '../engine/RefreshSystem.js';
import { speedPref } from '../engine/SpeedPreference.js';
import { buildCounterHints, textUnits, MAX_UNITS } from '../engine/CounterHint.js';
import { rollWaveDrop } from '../engine/WaveDrop.js';
import { StoryLog } from '../engine/StoryLog.js';
import { StoryOverlay } from '../ui/StoryOverlay.js';
import { ChapterManager } from '../engine/ChapterManager.js';
import { EndlessComposer } from '../engine/EndlessComposer.js';
import { SyncedSaveRepository } from '../repository/SyncedSaveRepository.js';
import { STAT_NAMES_SHORT } from '../data/statNames.js';
import { fx } from '../ui/FxSettings.js';

// v9.3 纯远端：本地存储已移除（原 LEVEL_SAVE_KEY/GLOBAL_SAVE_KEY 常量删除）

/**
 * GameScene: 薄壳。职责仅三件事：
 * 1. 组装 UI 视图（渲染委托给 ui/ 下的视图类）
 * 2. 引擎事件 → 视觉特效的路由
 * 3. 弹层调度（升级三选一 / 装备掉落 / 通关结算）
 */
export class GameScene extends Phaser.Scene {
  constructor() {
    super('GameScene');
    this.selectedSkillId = 'attack';
  }

  create() {
    const cfg = loadGameConfigs();
    // 从 MenuScene 接收选关（缺省 L1-1）
    const levelId = this.registry.get('selectedLevel') || 'S1-01';
    const elite = this.registry.get('eliteMode') || false;
    // v9.29 无尽模式：levelRuntime 是 composer 合成的壳（与剧情模式同形状），WaveManager 走 composer
    this.isEndless = !!this.registry.get('endlessMode');
    this.levelManager = new LevelManager(cfg.levelsConfig, this._loadLevelSave());
    this.endlessComposer = this.isEndless ? new EndlessComposer() : null;
    this.levelRuntime = this.isEndless
      ? this.endlessComposer.buildRuntime()
      : this.levelManager.startLevel(levelId, { elite });
    // v9.3 纯远端：全局档由 MenuScene 经 registry 传入（无本地存储）
    this.globalUpgradeSystem = new GlobalUpgradeSystem(cfg.globalUpgrades, this.registry.get('globalSave') || GlobalUpgradeSystem.defaultSave());
    // 子系统存档必须挂回全局档（同一引用），否则 forgeSystem 的仓库写不进全局存档
    this.globalUpgradeSystem.save.equipment = this.globalUpgradeSystem.save.equipment || EquipmentForgeSystem.defaultSave();
    this.globalUpgradeSystem.save.gems = this.globalUpgradeSystem.save.gems || GemSystem.defaultSave();
    this.globalUpgradeSystem.save.daily = this.globalUpgradeSystem.save.daily || DailyRewardSystem.defaultSave();
    this.globalUpgradeSystem.save.vip = this.globalUpgradeSystem.save.vip || VipSystem.defaultSave();
    this.reviveSystem = new ReviveSystem(this.globalUpgradeSystem.save);
    // 历史双写修复：顶层孤儿锻造石/图纸并入 equipment（锻造系统读写位置）
    EquipmentForgeSystem.absorbOrphanMaterials(this.globalUpgradeSystem.save);
    this.forgeSystem = new EquipmentForgeSystem(cfg.equipment, this.globalUpgradeSystem.save.equipment, cfg.balance, this.globalUpgradeSystem.save.equipped);
    this.vipSystem = new VipSystem(this.globalUpgradeSystem.save.vip);
    // 佣兵系统（v4.4 起替代宠物系统）
    this.globalUpgradeSystem.save.mercs = this.globalUpgradeSystem.save.mercs || MercenarySystem.defaultSave();
    this.mercenarySystem = new MercenarySystem(cfg.mercenaries, this.globalUpgradeSystem.save.mercs);
    // 宝石系统（v4.9）
    this.globalUpgradeSystem.save.gems = this.globalUpgradeSystem.save.gems || GemSystem.defaultSave();
    this.gemSystem = new GemSystem(undefined, this.globalUpgradeSystem.save.gems);
    this.state = new GameState(cfg.enemies, cfg.balance, cfg.equipment, this.levelRuntime, {
      globalUpgrades: this.globalUpgradeSystem,
      forgeSystem: this.forgeSystem,
      equippedMap: this.globalUpgradeSystem.save.equipped || {},
      bossConfig: cfg.bosses,
      vipSystem: this.vipSystem,
      mercenarySystem: this.mercenarySystem,
      gemSystem: this.gemSystem,
      composer: this.endlessComposer,
    });
    // v9.58 倍速偏好持久化：上一局选的倍速沿用（此前每局 new GameState 重置 1x，用户反馈"倍速没保留"）
    speedPref.apply(this.state);
    // 远端存档双写（权威源=远端；战斗内结算/BOSS 奖励等即时推送）
    this._remoteSave = (global) => {
      this._saveRepo = this._saveRepo || new SyncedSaveRepository();
      this._saveRepo.save(this.registry.get('playerSlot') || 1, { global, version: 2 });
    };
    this.bossHpBar = new BossHpBar(this);

    this.effects = new EffectsLayer(this);
    this.enemyRenderer = new EnemyRenderer(this);
    this.xpOrbRenderer = new XpOrbRenderer(this);
    this.projectileRenderer = new ProjectileRenderer(this);
    this.mercRenderer = new MercRenderer(this);
    // v9.34：掉落 roll 词条时排除已撞上限的 stat（暴击 ≥75% 后再出暴击=浪费）
    this.forgeSystem.statFilter = () => this.state.getCappedStats();
    // v9.21 章节系统：20 章 × 10 关，每章独立背景主题
    this.chapterManager = new ChapterManager();
    // 无尽：背景固定用第 6 章（隧道入口，敌占区氛围）；剧情：按关卡所在章节
    const chap = this.isEndless ? this.chapterManager.byId(6) : this.chapterManager.chapterOf(levelId);
    this.world = new WorldRenderer(this, this.state, {
      bgTheme: this.chapterManager.bgForLevel(levelId),
      chapterId: chap?.id ?? 1,
      weather: chap?.weather || 'none', // v9.23 章节天气（熔岩火星/城区灰烬/雨/混沌光尘…）
    });
    this.hud = new HudView(this, this.state);
    this.skillBar = new SkillBar(this, this.state);
    // v9.14 平衡调试面板（仅 ?debug=1 激活；生产环境不可见）
    import('../ui/DebugPanel.js').then(({ DebugPanel }) => {
      if (DebugPanel.enabled && !this.debugPanel) {
        this.debugPanel = new DebugPanel(this, this.state);
      }
    });
    // 点图标 = 立即施放（自动选最佳落点）；数字键 = 选中+瞄准模式
    this.skillBar.onQuickCast = (id) => this.quickCast(id);
    this.skillBar.onSelect = (id) => this.selectSkill(id);
    this.skillBar.onPassiveClick = (id) => {
      const sk = this.state.player.skills.find(s => s.id === id);
      if (sk) this._showSelectHint(id, id); // 显示"被动·常驻生效"提示
    };

    // 注：战斗中拾取装备不再弹窗（原版式）——进 pendingLoot 暂存栏，结算页统一处理

    // v9.15 升级刷新：做题（每局 3 次、难度递增，答对免费）/ 钻石（20 起翻倍，扣全局档）
    this.refreshSystem = new RefreshSystem(this.globalUpgradeSystem.save);
    const refreshCap = {
      onRefresh: () => this.state.getUpgradeOptions(3),
      canQuiz: () => this.refreshSystem.canQuiz(),
      quizLeft: () => this.refreshSystem.quizLeft(),
      quizTotal: () => this.refreshSystem.quizTotal(),
      issueQuiz: () => this.refreshSystem.issueQuiz(this.state.rng),
      recordQuizResult: (ok) => this.refreshSystem.recordQuizResult(ok),
      nextDiamondCost: () => this.refreshSystem.nextDiamondCost(),
      canDiamond: () => this.refreshSystem.canDiamond(),
      performDiamond: () => {
        const cost = this.refreshSystem.performDiamondRefresh();
        if (cost !== null) this._persistGlobalSave();
        return cost;
      },
    };
    this.upgradeOverlay = new UpgradeOverlay(this, (option) => {
      const before = this.state.getResolvedStats();
      const result = this.state.applyUpgrade(option);
      this.skillBar.rebuild();
      // 属性卡即时可感反馈（玩家反馈：看不出强化是否生效）
      if (result.applied && option.kind === 'stat') {
        const after = this.state.getResolvedStats();
        const changes = [];
        if (after.damage > before.damage) changes.push(`⚔️ 伤害 ${before.damage.toFixed(2)} → ${after.damage.toFixed(2)}`);
        if (after.attackSpeed > before.attackSpeed) changes.push(`🌀 攻速 ${before.attackSpeed.toFixed(2)} → ${after.attackSpeed.toFixed(2)}（${(0.4 / after.attackSpeed * 1000).toFixed(0)}ms/发）`);
        if (after.critRate > before.critRate) changes.push(`🎯 暴击 ${(before.critRate * 100).toFixed(0)}% → ${(after.critRate * 100).toFixed(0)}%`);
        const msg = changes.length > 0 ? changes.join('   ') : option.description;
        const t = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 100, msg, {
          fontSize: '16px', fill: '#88ff88', fontFamily: 'Arial', fontStyle: 'bold',
          stroke: '#000000', strokeThickness: 3,
          backgroundColor: '#000000cc', padding: { x: 14, y: 8 },
        }).setOrigin(0.5).setDepth(400);
        this.tweens.add({ targets: t, alpha: 0, delay: 2200, duration: 500, onComplete: () => t.destroy() });
        // 英雄脚下加速/强化环
        const pPos = gridToPixel(this.state.player.x, this.state.player.y);
        const ring = this.add.circle(pPos.x, pPos.y, 14, 0x88ff88, 0).setDepth(160);
        ring.setStrokeStyle(3, 0x88ff88, 0.9);
        this.tweens.add({ targets: ring, radius: 46, alpha: 0, duration: 600, onComplete: () => ring.destroy() });
        audio.levelUp();
      }
      // v9.39 至尊头选（helm_extra_pick）：进入关卡立即多选 1 次技能——选完一次后再弹一次
      if (this.state.consumeExtraPick && this.state.consumeExtraPick()) {
        this.state.pendingLevelUp = true;
        this.effects?.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 60, '🎁 头选：额外一次三选一', '#ffdd66', 14);
      }
    }, refreshCap);

    this._briefingOpen = false;
    this._showBriefing(this.levelRuntime);
    this._createMercSprites();
    this.bindInput();
    // 首次三选一由简报"开始战斗"触发（v9.59：此前 2.6s 定时器会在玩家读提示时抢屏）
    // 通关结算两阶段标志：发奖（一次性副作用）/ 面板（可重试），分开以支持自愈重试不重复发奖
    this._clearedRewarded = false;
    this._clearedHandled = false;
    this._clearPendingSince = null;
    this._storyShowing = false; // 剧情过场守卫（过场期间自愈不得重入）
  }

  /** 出战佣兵的局内形象（英雄两侧漂浮，最多 2 位） */
  _createMercSprites() {
    // v9.24：佣兵造型（专属色小人 + 对应武器 + 悬浮呼吸），替代悬浮 emoji
    const basePos = gridToPixel(this.state.player.x, this.state.player.y);
    this.mercRenderer.build(this.mercenarySystem.getDeployed(), basePos);
  }

  // v9.3 纯远端：无本地存储。关卡进度经 registry 传入（MenuScene 远端加载后 set），持久化只推远端。
  _loadLevelSave() {
    const lp = this.registry.get('levelProgress');
    return lp || null;
  }

  _persistLevelSave() {
    this.globalUpgradeSystem.save.levelProgress = this.levelManager.save;
    this.registry.set('levelProgress', this.levelManager.save);
  }

  _persistGlobalSave() {
    // 纯远端：只推远端（断网即存不进）
    this._persistLevelSave();
    this._remoteSave?.(this.globalUpgradeSystem.save);
  }

  /**
   * 关卡简报（阻塞弹层）：章节 + 关名 + 一句 + 敌情应对策略。
   * v9.59 玩家："每关提示应该和技能选择一样弹出，最高优先级，玩家点击确认后才弹出技能选择"。
   * 此前是非阻塞提示条（7s 自动淡出），战斗在下面照常开跑，玩家边打边读；现在 `_briefingOpen` 期间
   * update() 直接 return（倒计时/出怪/结算全停）+ 战场点击不施放技能，点"▶ 开始战斗"后才继续，
   * 并立即弹首次三选一（原来是 2.6s 定时器，会在读提示时抢屏）。
   */
  _showBriefing(level) {
    const { width, height } = this.cameras.main;
    const c = this.add.container(0, 0).setDepth(450);
    // 半透明遮罩：告诉玩家"战斗还没开始"，同时吞掉落到战场上的点击
    c.add(this.add.rectangle(width / 2, height / 2, width, height, 0x000000, 0.55).setInteractive());
    // v9.58 敌情应对策略（CounterHint 纯逻辑）：根据本关敌人弱点/抗性/行为推荐技能选择
    const hints = this.isEndless ? [] : buildCounterHints(level);
    // 面板高度随策略行数变化；临时覆盖层，出怪前已淡出大半。
    // 布局：tag 列固定 76px（左对齐整齐），文本从 x=112 起；可用宽 = 面板右缘 520 - 112 - 12 = 396px。
    // 中文无空格 Phaser wordWrap 不会断行（实机 v958-brief-S1-40 抓到超宽 + 行重叠）——文本长度由 CounterHint.MAX_UNITS
    // 保证单行；这里仍按 textUnits 做切行兜底（文案以后改长也不会压到下一行）。
    const TAG_W = 76, TEXT_X = 30 + TAG_W + 6, LINE_H = 17;
    const rows = [];
    for (const h of hints) {
      let rest = h.text;
      let first = true;
      while (rest) {
        let cut = rest.length;
        if (textUnits(rest) > MAX_UNITS) {
          cut = 1;
          while (cut < rest.length && textUnits(rest.slice(0, cut + 1)) <= MAX_UNITS) cut++;
        }
        rows.push({ tag: first ? h.tag : '', text: rest.slice(0, cut) });
        rest = rest.slice(cut);
        first = false;
      }
    }
    const rowsH = rows.length ? (rows.length - 1) * LINE_H + 10 : 0;
    // v9.60 布局：面板垂直居中（此前 panelTop 固定 52，顶在屏幕上沿），底部两个按钮（退出 / 开始）
    const PANEL_W = GAME_WIDTH - 40;
    const BTN_W = 160, BTN_H = 36, BTN_GAP = 20, PAD_BOTTOM = 20;
    const HEAD_H = 104; // 标题 26 / 描述 58 / 页脚 84 / 首行策略 104
    const panelH = HEAD_H + rowsH + 16 + BTN_H + PAD_BOTTOM;
    const panelTop = Math.round((height - panelH) / 2);
    c.add(this.add.rectangle(GAME_WIDTH / 2, panelTop + panelH / 2, PANEL_W, panelH, 0x000000, 0.8).setStrokeStyle(2, 0x4488ff));
    const chap = this.chapterManager?.chapterOf(level.levelId);
    // v9.60 玩家："显示应该包含第几章第几关，而不是只有第几章"
    const stage = level.stage ?? LevelManager.stageForLevelId(level.levelId);
    const chapTag = this.isEndless
      ? ''
      : (chap ? `第 ${chap.id} 章 · 第 ${stage} 关 · ` : `第 ${stage} 关 · `);
    c.add(this.add.text(GAME_WIDTH / 2, panelTop + 26, `【${chapTag}${level.name}】${level.elite ? ' · 精英难度' : ''}`, {
      fontSize: '17px', fill: this.isEndless ? '#ff8844' : '#66ccff', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));
    const briefText = (level.brief && !/^第 \d+ 关。?$/.test(level.brief.trim()))
      ? level.brief
      : (chap?.sub || level.brief || ''); // 占位符 brief → 用章节副标题
    c.add(this.add.text(GAME_WIDTH / 2, panelTop + 58, briefText, {
      fontSize: '12px', fill: '#ddddee', fontFamily: FONT_ROUND,
      // 同 v9.59 技能卡：中文无空格基础 wordWrap 不断行（当前最长 22 字，一行放得下；防以后写长句溢出面板）
      wordWrap: { width: GAME_WIDTH - 100, useAdvancedWrap: true }, align: 'center',
    }).setOrigin(0.5));
    // 无尽：显示历史最高纪录（有纪录才显示"再创新高"的暗示）+ 荣誉制/跳关规则
    const best = this.isEndless ? EndlessComposer.getRecord(this.globalUpgradeSystem.save) : 0;
    // v9.58：剧情关页脚带掉落品阶（与 GameState._dropTier 同源 LevelManager.dropTierForStage），精英 +1 阶显式标出
    const tierTag = (!this.isEndless && stage)
      ? ` · 📦掉落 ${LevelManager.dropTierForStage(stage, { elite: level.elite })}阶${level.elite ? '(精英+1)' : ''}`
      : '';
    const footer = this.isEndless
      ? (best > 0 ? `历史最高：第 ${best} 波 · 荣誉挑战无装备材料 · 清波越快跳关越多` : '荣誉挑战 · 不发装备材料 · 清波越快跳关越多 · 每 10 波一个 BOSS')
      : `共 ${level.totalWaves} 波进攻${tierTag}`;
    c.add(this.add.text(GAME_WIDTH / 2, panelTop + 84, footer, {
      fontSize: '11px', fill: '#888899', fontFamily: FONT_ROUND,
    }).setOrigin(0.5));
    rows.forEach((r, i) => {
      const y = panelTop + HEAD_H + i * LINE_H;
      if (r.tag) {
        c.add(this.add.text(30, y, r.tag, {
          fontSize: '11px', fill: '#ffcc66', fontFamily: FONT_ROUND, fontStyle: 'bold',
        }).setOrigin(0, 0.5));
      }
      c.add(this.add.text(TEXT_X, y, r.text, {
        fontSize: '11px', fill: '#cfd8e8', fontFamily: FONT_ROUND,
      }).setOrigin(0, 0.5));
    });
    // 底部按钮：左侧"退出战斗"（回主菜单，不发奖不弹三选一） / 右侧"开始战斗"（主操作）
    const btnY = panelTop + panelH - PAD_BOTTOM - BTN_H / 2;
    const exitX = GAME_WIDTH / 2 - (BTN_W + BTN_GAP) / 2;
    const startX = GAME_WIDTH / 2 + (BTN_W + BTN_GAP) / 2;
    const exitBtn = this.add.rectangle(exitX, btnY, BTN_W, BTN_H, 0x3a4450).setStrokeStyle(2, 0x7a8899)
      .setInteractive({ useHandCursor: true });
    c.add(exitBtn);
    c.add(this.add.text(exitX, btnY, '✕ 退出战斗', {
      fontSize: '15px', fill: '#dde3ee', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));
    exitBtn.on('pointerdown', () => this._exitBriefing());
    const startBtn = this.add.rectangle(startX, btnY, BTN_W, BTN_H, 0x1f8a4c).setStrokeStyle(2, 0x55dd88)
      .setInteractive({ useHandCursor: true });
    c.add(startBtn);
    c.add(this.add.text(startX, btnY, '▶ 开始战斗', {
      fontSize: '15px', fill: '#ffffff', fontFamily: FONT_ROUND, fontStyle: 'bold',
    }).setOrigin(0.5));
    startBtn.on('pointerdown', () => this._closeBriefing());
    this._briefingStartBtn = startBtn;
    this._briefingExitBtn = exitBtn;
    this._briefingOpen = true;
    this.briefingContainer = c;
    this.tweens.add({ targets: c, alpha: { from: 0, to: 1 }, duration: 150 });
  }

  /** 关闭简报（幂等）：解除阻塞并触发首次技能三选一 */
  _closeBriefing() {
    if (!this._briefingOpen) return;
    this._briefingOpen = false;
    if (this.briefingContainer) { this.briefingContainer.destroy(); this.briefingContainer = null; }
    this._briefingStartBtn = null;
    this._briefingExitBtn = null;
    // 吞掉"确认"这一下点击：按钮已销毁，战场监听可能把它当成施放技能
    this._overlayJustOpenedAt = this.time.now;
    this.state.pendingLevelUp = true;
  }

  /** 简报里主动退出：本关未开始，不发奖、不弹三选一，直接回主菜单 */
  _exitBriefing() {
    if (!this._briefingOpen) return;
    this._briefingOpen = false;
    if (this.briefingContainer) { this.briefingContainer.destroy(); this.briefingContainer = null; }
    this._briefingStartBtn = null;
    this._briefingExitBtn = null;
    this.scene.start('MenuScene');
  }

  _onLevelCleared() {
    if (this._clearedHandled) return;
    audio.stopBgm(); // v9.50b：结算页不再循环战斗 BGM（shutdown 时再兜底一次，幂等）
    // 发奖是一次性副作用（入存档+推远端），必须与"可重试的 UI 创建"分离：UI 抛异常后自愈重试不得重复发奖
    if (!this._clearedRewarded) {
      this._clearedRewarded = true;
      // 精英难度奖励翻倍（levels.json elite.rewardMultiplier，此前无消费方）
      const rewardMult = this.levelRuntime.elite
        ? (this.levelManager.elite?.rewardMultiplier || 2) : 1;
      // 金币闭环：局内金币结算进全局存档（供全局强化消费）
      this.globalUpgradeSystem.save.gold = (this.globalUpgradeSystem.save.gold || 0) + Math.round(this.state.gold * rewardMult);
      // 钻石首奖（仅首次通关）· 精英同乘（v9.53m：数值唯一来源 levels.json，经 startLevel 带入运行时）
      const firstClear = !this.levelManager.save.cleared[this.levelRuntime.levelId];
      let diamondReward = firstClear ? (this.levelRuntime.diamondReward ?? 0) : 0;
      diamondReward = Math.round(diamondReward * rewardMult);
      this.globalUpgradeSystem.save.diamond = (this.globalUpgradeSystem.save.diamond || 0) + diamondReward;
      this._clearResult = {
        rewardMult, diamondReward,
        ...this.levelManager.completeLevel(this.levelRuntime.levelId, {
          wallHpLeft: this.state.lives,
          wallHpMax: this.state.wallHpMax,
          elite: this.levelRuntime.elite,
        }),
      };
      this._persistLevelSave();  // 先挂 levelProgress 再统一持久化（v9.1）
      this._persistGlobalSave(); // 一并推远端
    }
    const { rewardMult, diamondReward, ...result } = this._clearResult;
    const hasNext = !!this.levelManager.getLevel(this._nextLevelId());
    // 剧情节点（章末）：先弹全屏过场，点"继续"再进结算——把剧情从结算页小框提升为"事件"。
    // v9.21：剧情来源改为章节表（20 章每章末一段），不再依赖 levels.json.storyUnlock
    const story = StoryLog.storyForLevel(this.levelRuntime.levelId);
    if (story && !this._storyShowing) {
      this._storyShowing = true;
      try {
        const log = new StoryLog(this.levelManager.save, this.globalUpgradeSystem.save);
        const entries = log.entries();
        const idx = entries.findIndex(e => e.levelId === this.levelRuntime.levelId);
        const chap = this.chapterManager?.chapterOf(this.levelRuntime.levelId);
        new StoryOverlay(this, {
          levelId: this.levelRuntime.levelId,
          stageLabel: `第 ${this.levelRuntime.stage ?? LevelManager.stageForLevelId(this.levelRuntime.levelId)} 关`,
          text: story,
          title: StoryLog.extractTitle(story) || this.levelRuntime.name,
          chapter: chap ? `第 ${chap.id} 章 · ${chap.name}` : '',
          chapterId: chap?.id ?? null, // v9.61 旁白按章节 id 查 storyVoice.json
          index: idx + 1, total: entries.length,
        }, () => {
          log.markSeen(this.levelRuntime.levelId);
          this._persistGlobalSave();
          this._showLevelClear(result, rewardMult, diamondReward, hasNext);
        });
        return;
      } catch (e) {
        // 过场创建失败：清守卫、直接结算——避免"一次性失败即永久卡死"
        console.warn('[剧情] 过场创建失败，跳过直接结算:', e?.message || e);
        this._storyShowing = false;
      }
    }
    this._showLevelClear(result, rewardMult, diamondReward, hasNext);
  }

  /** 结算页（与剧情过场解耦；剧情关闭后调用） */
  _showLevelClear(result, rewardMult, diamondReward, hasNext) {
    new LevelClearOverlay(this, {
      ...result,
      levelName: this.levelRuntime.name,
      elite: this.levelRuntime.elite,
      score: this.state.score,
      goldEarned: Math.round(this.state.gold * rewardMult),
      diamondEarned: diamondReward,
      // 结算页统一处理本局装备（v9.46：每条预计算 better/compare/scrapOk/desc 供分页与批量操作）
      loot: this._annotateLoot([...this.state.pendingLoot]),
      // storyUnlock 已由 StoryOverlay 全屏过场展示（v9.16），结算页不再重复小框
      storyUnlock: null,
      hasNext,
    }, {
      // v9.46：退出结算页时未处理的掉落一律"保留入仓"（装备拾取时已入仓，这里只清待处理标记）
      onRetry: () => { this._keepRemainingLoot(); this.scene.restart(); },
      onNext: () => {
        this._keepRemainingLoot();
        this.registry.set('selectedLevel', this._nextLevelId());
        this.scene.restart();
      },
      onMenu: () => { this._keepRemainingLoot(); this.scene.start('MenuScene'); },
      /**
       * 结算装备处理：装备已在拾取时入仓——此处只做快捷穿戴/分解/保留。
       * v9.46：按 pendingLoot 条目携带的仓库 uid 直接定位（此前按 refId 反查，而 generate 从不设 refId → 静默无效）。
       * wear: true=穿戴 | false=分解 | 'keep'=仅保留入仓（清掉待处理标记）
       */
      onLootResolve: (item, wear) => {
        this.state.resolveLoot(item, { wear: wear === true });
        const entry = item.uid ? this.forgeSystem.save.inventory.find(i => i.uid === item.uid) : null;
        if (entry && wear === true) {
          this.globalUpgradeSystem.save.equipped = this.globalUpgradeSystem.save.equipped || {};
          this._sanitizeEquipped(this.globalUpgradeSystem.save.equipped);
          this.globalUpgradeSystem.save.equipped[entry.slot] = entry.uid;
        } else if (entry && wear === false) {
          const r = this.forgeSystem.scrap(entry.uid);
          const gs = this.globalUpgradeSystem.save;
          gs.gold = (gs.gold || 0) + r.gold;
          const fsave = this.forgeSystem.save;
          fsave.forgeStones = (fsave.forgeStones || 0) + r.stones;
        }
        this._persistGlobalSave();
      },
    });
    this._clearedHandled = true; // 面板成功创建后才置位（此前抛异常 → update 自愈可重试）
  }

  /** 穿戴表消毒：值必须单 uid（历史版本可能写入数组）；key 必须是合法六部位 */
  _sanitizeEquipped(eq) {
    const VALID = SLOT_ORDER;
    for (const k of Object.keys(eq)) {
      if (!VALID.includes(k)) { delete eq[k]; continue; }
      if (Array.isArray(eq[k])) eq[k] = eq[k][0] ?? null;
      if (eq[k] == null) delete eq[k];
    }
  }

  /** 结算页退出：剩余未处理掉落保留入仓（装备已在拾取时入仓，只清标记并持久化） */
  _keepRemainingLoot() {
    for (const item of [...this.state.pendingLoot]) this.state.resolveLoot(item, { wear: false });
    this._persistGlobalSave();
  }

  /**
   * 给结算页的掉落条目预计算（v9.46）：
   *  - desc：部位 品质·阶 + 前 2 条词条（卡片一行放得下）
   *  - better：比当前穿戴件评分高（▲更强，可一键穿戴）
   *  - scrapOk：白/蓝品质（可一键分解；绿及以上保留给玩家自己判断）
   *  - compare：与当前穿戴的差值符号
   */
  _annotateLoot(loot) {
    const equipped = this.globalUpgradeSystem.save.equipped || {};
    const AFFIX_CN = STAT_NAMES_SHORT; // v9.53n：唯一来源 data/statNames.js
    return loot.map(item => {
      const entry = item.uid ? this.forgeSystem.save.inventory.find(i => i.uid === item.uid) : null;
      if (!entry) return { ...item, better: false, scrapOk: false, desc: item.name || '' };
      const curUid = equipped[entry.slot];
      const cur = curUid != null ? this.forgeSystem.save.inventory.find(i => i.uid === curUid) : null;
      const mine = this.forgeSystem.scoreEntry(entry), theirs = cur ? this.forgeSystem.scoreEntry(cur) : 0;
      const aff = (entry.affixes || []).slice(0, 2).map(a => `${AFFIX_CN[a.stat] || a.name || a.stat}+${a.pct ? Math.round(a.value * 100) / 100 + '%' : a.value}`).join(' ');
      return {
        ...item,
        desc: `${aff || '无词条'}  ⚡${mine}${cur ? ` (${mine >= theirs ? '+' : ''}${mine - theirs})` : ''}`,
        better: mine > theirs,
        compare: mine === theirs ? 0 : mine > theirs ? 1 : -1,
        scrapOk: EquipmentForgeSystem.isBulkScrapable(entry.quality),
      };
    });
  }

  _nextLevelId() {
    const ids = this.levelManager.levels.map(l => l.id);
    const idx = ids.indexOf(this.levelRuntime.levelId);
    return ids[idx + 1] || null;
  }

  /** v9.73b 章节主题 BGM 唯一入口（解锁 + 起曲 + 预载拟声）。
   *  HUD 🔊 开关也走这里——此前开关硬编码 startBgm()（无参=菜单主题），
   *  战斗里关一次再开，背景音乐就变成了菜单曲（玩家反馈"点开关自动换BGM"）。 */
  startChapterBgm() {
    audio.unlock();
    audio.startBgm(this.chapterManager.chapterOf(this.levelRuntime.levelId)?.id ?? null);
    audio._preloadVoiceSfx();
  }

  bindInput() {
    // 首次交互解锁音频（浏览器自动播放策略）+ 启动章节 BGM（v9.25 按章节主题）
    // 若 AudioContext 已在菜单解锁，立即切到本章主题；否则等首次点击
    if (audio.ctx?.state === 'running') this.startChapterBgm();
    else this.input.once('pointerdown', () => this.startChapterBgm());    // 场地点击 = 施放当前选中技能（默认 attack）
    // v9.50b：离开 GameScene（结算→再来一次/下一关/回菜单）时停 BGM。
    // 此前没有任何地方调 stopBgm——结算页 BGM 一直循环；再来一次/下一关时 create() 的 startBgm 同主题会直接 return，
    // 旧 BGM（含 BOSS/狂暴层状态）无缝续播。现在 shutdown 统一停，restart 后 create 重新起（层状态归零）
    this.events.once('shutdown', () => audio.stopBgm());
    this.input.on('pointerdown', (pointer) => {
      if (this._anyOverlayVisible() || this._clickBlocked()) return;
      // 点击在 interactive UI（按钮/技能图标）上时不施放技能
      // （Phaser 场景级监听先于对象级触发，stopPropagation 无法阻止，需显式检查）
      const overUI = this.input.hitTestPointer(pointer).length > 0;
      if (overUI) return;
      const { col, row } = pixelToGrid(pointer.x, pointer.y);
      const skillId = this.selectedSkillId || 'attack';
      const skill = this.state.player.skills.find(s => s.id === skillId);
      const result = this.state.useSkill(skillId, col, row);
      if (!result && skillId !== 'attack') {
        // 施放失败（冷却中）→ 提示
        this._showSelectHint(skillId, this.selectedSkillId);
      } else if (result && skill && skill.id !== 'attack') {
        // 成功施放非基础技 → 光圈收缩反馈
        const pos = gridToPixel(col, row);
        const ring = this.add.circle(pos.x, pos.y, 30, 0xffffff, 0).setDepth(160);
        ring.setStrokeStyle(3, 0xffffff, 0.9);
        this.tweens.add({ targets: ring, radius: 4, alpha: 0, duration: 250, onComplete: () => ring.destroy() });
      }
    });
    this.input.on('pointermove', (pointer) => this._updateAimPosition(pointer));
    this.input.keyboard.on('keydown-ONE', () => this.selectSkill('attack'));
    this.input.keyboard.on('keydown-TWO', () => this.selectSkill('thermobaric'));
    this.input.keyboard.on('keydown-THREE', () => this.selectSkill('fuelbomb'));
    this.input.keyboard.on('keydown-FOUR', () => this.selectSkill('empierce'));
    this.input.keyboard.on('keydown-FIVE', () => this.selectSkill('dryice'));
    this.input.keyboard.on('keydown-SIX', () => this.selectSkill('ray'));
  }

  /** 选中技能（数字键/键盘流：选中+瞄准模式） */
  selectSkill(skillId) {
    const skill = this.state.player.skills.find(s => s.id === skillId);
    if (!skill || !skill.unlocked) return;
    this.selectedSkillId = (this.selectedSkillId === skillId && skillId !== 'attack') ? 'attack' : skillId;
    this.skillBar.setSelected(this.selectedSkillId);
    this._updateAiming();
    this._showSelectHint(skillId, this.selectedSkillId);
  }

  /**
   * 快捷施放（点图标，原版式）：自动选最佳落点。
   * 优先最靠下的敌人（威胁最大）；无敌人则战场中央。
   */
  quickCast(skillId) {
    const skill = this.state.player.skills.find(s => s.id === skillId);
    if (!skill || !skill.unlocked) return;
    if (skill.currentCooldown > 0) {
      this._showSelectHint(skillId, skillId);
      audio.uiClick();
      return;
    }
    let col, row;
    if (skillId === 'attack') {
      // attack 无落点概念，走无落点路径（自动追踪）
      this.state.useSkill('attack');
      audio.shoot();
      return;
    }
    const targets = this.state.enemies.filter(e => e.alive).sort((a, b) => b.row - a.row);
    if (skill.type === 'beam') {
      // 镭射：落在敌人最密的一列
      col = this._densestEnemyCol() ?? 3.5;
      row = 6;
    } else if (targets.length > 0) {
      const t = targets[0];
      col = t.col; row = t.row;
    } else {
      col = 3.5; row = 5;
    }
    const result = this.state.useSkill(skillId, col, row);
    if (result) {
      audio.uiClick();
      // v9.73e 空投轰炸：施放瞬间播"呼啸下落"（audio.airstrike 内部自带 0.35~0.4s 延迟爆点音，
      // 与 aoeImpact 同帧爆炸的音效形成先呼啸后巨响的顺序——修复此方法全仓库零调用的死代码状态）
      if (skillId === 'airstrike') audio.airstrike();
      const pos = gridToPixel(col, row);
      const ring = this.add.circle(pos.x, pos.y, 30, 0xffffff, 0).setDepth(160);
      ring.setStrokeStyle(3, 0xffffff, 0.9);
      this.tweens.add({ targets: ring, radius: 4, alpha: 0, duration: 250, onComplete: () => ring.destroy() });
    }
  }

  /** 敌人最密集列（镭射用） */
  _densestEnemyCol() {
    const counts = {};
    let best = null, bestN = 0;
    for (const e of this.state.enemies) {
      if (!e.alive) continue;
      const c = Math.round(e.col);
      counts[c] = (counts[c] || 0) + 1;
      if (counts[c] > bestN) { bestN = counts[c]; best = c; }
    }
    return best;
  }

  /** 瞄准指示：非 attack 技能选中时，跟随指针的范围圈 + 提示 */
  _updateAiming() {
    if (!this.aimCircle) {
      this.aimCircle = this.add.circle(0, 0, 20, 0xffffff, 0.06).setDepth(145);
      this.aimCircle.setStrokeStyle(2, 0xffffff, 0.7);
      this.aimGraphic = this.add.graphics().setDepth(145);
    }
    const skill = this.state.player.skills.find(s => s.id === this.selectedSkillId);
    const isAimMode = skill && skill.id !== 'attack' && skill.unlocked;
    this.aimActive = !!isAimMode;
    this.aimCircle.setVisible(this.aimActive);
    this.aimGraphic.setVisible(this.aimActive);
    if (!this.aimActive) { this.input.setDefaultCursor('default'); return; }
    this.input.setDefaultCursor('crosshair');
    const aoe = skill.aoe || 0;
    const radius = aoe > 0 && aoe < 90 ? aoe * GRID.CELL_SIZE : 20;
    this.aimCircle.setRadius(Math.max(14, radius));
    if (skill.type === 'beam') {
      // 镭射：显示整列高亮（由 update 中跟随刷新）
      this.aimIsBeam = true;
    } else {
      this.aimIsBeam = false;
    }
  }

  /** 指针移动时刷新瞄准圈位置 */
  _updateAimPosition(pointer) {
    if (!this.aimActive || !this.aimCircle.visible) return;
    const { col, row } = pixelToGrid(pointer.x, pointer.y);
    const pos = gridToPixel(col, row);
    this.aimCircle.setPosition(pos.x, pos.y);
    if (this.aimIsBeam) {
      this.aimGraphic.clear();
      this.aimGraphic.lineStyle(2, 0xff2266, 0.4);
      const top = gridToPixel(col, -1);
      const bottom = gridToPixel(col, GRID.ROWS + 1);
      this.aimGraphic.lineBetween(pos.x, bottom.y, pos.x, top.y);
    } else {
      this.aimGraphic.clear();
    }
  }

  /** 选中/施放提示（3 秒淡出，防打扰） */
  _showSelectHint(skillId, selectedId) {
    if (this.hintText) { this.hintText.destroy(); this.hintText = null; }
    const skill = this.state.player.skills.find(s => s.id === skillId);
    if (!skill) return;
    const isSelect = skillId === selectedId && skillId !== 'attack';
    let msg;
    if (skill.type === 'passive') {
      msg = `【${skill.name}】是被动技能 · 常驻生效，无需释放`; // 被动点击提示
    } else if (skill.currentCooldown > 0) {
      msg = `${skill.name} 冷却中...`;
    } else if (isSelect) {
      msg = `已选中【${skill.name}】— 点击战场任意位置释放`;
    } else {
      msg = `已切换回【射击】（自动锁定）`;
    }
    this.hintText = this.add.text(GAME_WIDTH / 2, 200, msg, {
      fontSize: '14px', fill: '#ffdd88', fontFamily: 'Arial', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 3,
      backgroundColor: '#000000aa', padding: { x: 10, y: 5 },
    }).setOrigin(0.5).setDepth(250);
    this.tweens.add({ targets: this.hintText, alpha: 0, delay: 2400, duration: 600, onComplete: () => { this.hintText?.destroy(); this.hintText = null; } });
  }

  _anyOverlayVisible() {
    // v9.59 关卡简报也是阻塞层：开着时战场点击不能施放技能
    return this.upgradeOverlay.isVisible() || !!this._briefingOpen;
  }

  /** 弹层刚打开后的短保护窗：吞掉打开瞬间穿透的点击（防"选卡时误攻击"） */
  _clickBlocked() {
    if (this._overlayJustOpenedAt && this.time.now - this._overlayJustOpenedAt < 350) return true;
    return false;
  }

  update(time, delta) {
    if (this.state.gameOver) { this.showGameOver(); return; }
    // v9.59 关卡简报阻塞：确认前不出怪、不递减倒计时、不结算（它的 60s 自愈不适用——等玩家读完）
    if (this._briefingOpen) return;
    // 通关态自愈：levelCleared 已置位但结算面板未出（delayedCall 丢失/Clock 停摆/升级面板抢占）超过 1.5s → 强制结算。
    // levelCleared 会关闭出怪通道（countdown 不再递减），结算是唯一出口，必须幂等可达（v9.4 自愈思路同源）
    if (this.state.levelCleared && !this._clearedHandled) {
      this._clearPendingSince = this._clearPendingSince ?? time;
      if (time - this._clearPendingSince > 1500) {
        console.warn('[自愈] 通关结算未触发，强制结算');
        this._onLevelCleared();
      }
    }
    if (this._anyOverlayVisible()) {
      // v9.4 自愈：覆盖层 visible 卡死 >60s（无玩家交互且无 render 异常）强制复位——
      // 防御"怪不出+倒计时冻结"的永久冻结态
      this._overlayStuckSince = this._overlayStuckSince || time;
      if (time - this._overlayStuckSince > 60000) {
        console.warn('[自愈] 覆盖层可见超 60s，强制复位');
        this.upgradeOverlay.hide();
        this.state.pendingLevelUp = false;
        this._overlayStuckSince = null;
      }
      return;
    }
    this._overlayStuckSince = null;

    // 升级三选一：打断战斗，优先于一切
    if (this.state.pendingLevelUp) {
      this._overlayJustOpenedAt = this.time.now;
      this.upgradeOverlay.show(this.state.getUpgradeOptions(3));
      return;
    }

    const dt = delta / 1000;
    const waveResult = this.state.update(dt);

    // 弹道音效（v9.25 按弹种分色）：按 id 追踪新出现的弹道。
    // 旧实现按"数量比上一帧多"判断——弹道消失时数量下降，下一帧新增会漏判
    this._playProjectileSounds();

    this.enemyRenderer.sync(this.state.enemies, time);
    this.enemyRenderer.prune(this.state.enemies);
    this.xpOrbRenderer.sync(this.state.xpOrbs.orbs, dt);
    this.renderProjectiles();
    this.routeEvents();
    this.effects.update(dt);
    this.skillBar.update(time);
    this.world.updatePlayer();
    this.hud.update();
    this.bossHpBar.update(this.state.enemies);

    // 波间轻提示：本局已获装备数（原版式，非阻断；结算时统一处理）
    if (waveResult?.type === 'waveComplete' && this.state.pendingLoot.length > 0) {
      this.time.delayedCall(1500, () => {
        if (this.state.pendingLoot.length > 0 && !this._anyOverlayVisible()) {
          this.effects.floatingText(
            GAME_WIDTH / 2, GAME_HEIGHT / 2 + 90,
            `📦 本局已获 ${this.state.pendingLoot.length} 件装备（结算时处理）`, '#88ddff', 13
          );
        }
      });
    }

    if (waveResult?.type === 'waveComplete') {
      this.state.gold += waveResult.goldBonus;
      // v9.52 荣誉制：无尽不发锻造石/图纸/宝石（防刷）。局内金币只是无尽局内的 HUD 数字，结算不入全局档
      if (!this.state.isHonor) {
        // 波次通关材料掉落（配置驱动 + seeded rng）：锻造石保底+概率加成 ×VIP 倍率，图纸概率
        const drop = rollWaveDrop(this.state.balance.waveDrops, this.state.rng, this.vipSystem?.stoneDropMult ?? 1);
        // 锻造石/图纸统一写入 equipment（锻造系统读写位置），此前写顶层导致与洗练扣费永不同步
        const fsave = this.forgeSystem.save;
        if (drop.stones > 0) {
          fsave.forgeStones = (fsave.forgeStones || 0) + drop.stones;
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 + 80, `⚒️ 锻造石 +${drop.stones}${drop.bonus ? '（额外）' : ''}`, '#88ddff', 12);
        }
        if (drop.notes > 0) {
          fsave.gunNotes = (fsave.gunNotes || 0) + drop.notes;
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 + 100, `📜 枪械图纸 +${drop.notes}`, '#ffcc88', 12);
        }
        // v9.22：波次通关概率掉 1 颗宝石
        let gemDrop = null;
        if (drop.gem && this.gemSystem) {
          gemDrop = this.gemSystem.generate(() => this.state.rng.next());
          const affix = this.gemSystem.getAffix(gemDrop.affixId);
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 + 120, `💎 宝石【${affix?.name || gemDrop.affixId}】`, '#dd88ff', 12);
        }
        // 掉落即持久化：中途退出（关浏览器/回菜单）不丢材料
        if (drop.stones > 0 || drop.notes > 0 || gemDrop) this._persistGlobalSave();
      }
      this.showWaveComplete(waveResult.wave, waveResult.goldBonus, waveResult.perfectWave);
      // v9.52 无尽快速跳关：按本波用时跳波（引擎已算好 pendingSkip）。先飘本波结算再跳，
      // 跳过的波不刷怪不发奖；升级三选一照常（由经验球驱动，与波数无关）。
      // 没跳也要告诉玩家为什么（漏怪 / BOSS 波前 / 不够快）——否则"4 秒清完只跳 1 关"无从理解
      if (waveResult.skip) {
        const r = this.state.applyWaveSkip();
        this._showSkipBanner(waveResult.wave, waveResult.skip, !!r);
      }
      if (waveResult.levelCleared) {
        this.time.delayedCall(1200, () => this._onLevelCleared());
      }
    }
  }

  /**
   * v9.52 跳关横幅。skipped=true 显示"跳过 N 波 → 第 M 波"；否则按 reason 解释：
   *  leak：漏怪 N 只，本波不跳（本来能跳 wantSkip 波）；boss：BOSS 波前截止；slow：用时 Xs 不够快
   */
  _showSkipBanner(fromWave, info, skipped) {
    const cx = GAME_WIDTH / 2;
    const bossNext = this.endlessComposer?.isBossWave(info.nextWave);
    let line, sub, color, subColor = '#ffffff';
    if (skipped) {
      line = `⚡ ${info.seconds}s 清波 · 跳过 ${info.skip} 波`;
      sub = bossNext ? `下一波：第 ${info.nextWave} 波 ☠️ BOSS 来袭` : `下一波：第 ${info.nextWave} 波`;
      color = '#ffe066';
      if (bossNext) subColor = '#ff8866';
    } else if (info.reason === 'leak') {
      line = `⚠️ 漏怪 ${this.state.leakedThisWave} 只 · 本波不跳关`;
      sub = info.wantSkip > 0 ? `${info.seconds}s 清波本可跳 ${info.wantSkip} 波，漏怪作废` : '无漏怪且 <35s 清波才跳';
      color = '#ff8866';
    } else if (info.reason === 'boss') {
      line = `⚡ ${info.seconds}s 清波 · 下一波是 BOSS`;
      sub = `☠️ 第 ${info.nextWave} 波 BOSS 不可跳过`;
      color = '#ffaa66';
      subColor = '#ff8866';
    } else {
      return; // slow：不弹，免得每波都刷屏（HUD 实时计时器已让玩家看到档位）
    }
    const c = this.add.container(cx, GAME_HEIGHT / 2 - 150).setDepth(400);
    const t1 = this.add.text(0, 0, line, {
      fontSize: '18px', fill: color, fontFamily: FONT_ROUND, fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 4,
    }).setOrigin(0.5);
    const t2 = this.add.text(0, 24, sub, {
      fontSize: '13px', fill: subColor, fontFamily: FONT_ROUND,
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5);
    c.add([t1, t2]);
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 200 });
    this.tweens.add({ targets: c, alpha: 0, delay: 1600, duration: 400, onComplete: () => c.destroy() });
    if (skipped) fx.flash(this, 200, 255, 230, 120);
  }

  /** 引擎事件 → 特效路由 */
  routeEvents() {
    for (const ev of this.state.consumeEvents()) {
      switch (ev.type) {
        case 'spawnWarn': {
          // v9.50 出场预警：钻地=土堆裂纹圈 / 召唤=红圈脉冲 / 空降=落点虚线圈 / 侧飞=屏幕边缘箭头
          const pos = gridToPixel(ev.x, ev.y);
          this.effects.spawnWarn(pos.x, pos.y, ev.kind, ev.duration * 1000, ev.fromLeft);
          break;
        }
        case 'hit': {
          // v9.48：致死一击也显示伤害（此前 !alive 直接 break，一击秒杀的敌人永远看不到数字）。          // 位置用事件里敌人的最终格子坐标（敌人已被 filter 掉也能画对位置）。
          // v9.49 Q 版强反馈：更大字号 + 深色胶囊底 + 圆润字体；致死飞得更快更高。
          if (!ev.target) break;
          const pos = gridToPixel(ev.target.col, ev.target.row);
          const dmgShown = Math.max(0, Math.round(ev.applied ?? ev.damage));
          const isKill = !!ev.killed;
          const isCrit = !!ev.isCrit;
          const big = isKill || isCrit;
          // v9.54 特效档位：精简/关闭档下普通命中不飘字（满屏怪时每帧十几个数字 = 视觉噪音），
          // 暴击/击杀/秒杀仍飘——它们是"有意义"的数字
          if (big || ev.instakill || fx.showPlainDamageNumber()) {
            // 普通：白 16px | 暴击：黄 22px 弹跳 停 0.9s | 致死：红 26px 弹跳 停 1s 飞出
            // 秒杀：数字与"☠ 秒杀!"标签（pos.y-22）错开，数字放上方
            const yOffset = ev.instakill ? -40 : -16;
            this.effects.floatingText(
              pos.x, pos.y + yOffset, `${dmgShown}`,
              isKill ? QC.dmgKill : isCrit ? QC.dmgCrit : QC.dmgNormal,
              isKill ? 26 : isCrit ? 22 : 16,
              {
                jitter: 10, pop: big, popScale: isKill ? 2.4 : 1.9, badge: true,
                badgeColor: isKill ? 0x3a0a0a : isCrit ? 0x3a2a00 : 0x1a1020,
                duration: isKill ? 1.0 : isCrit ? 0.9 : 0.6,
                rise: isKill ? 70 : isCrit ? 45 : 28,
              }
            );
          }
          // v9.23：命中冲击（闪光 + 飞溅 + 暴击冲击波/震屏）替代单一火花
          // v9.54：精简档下普通命中不播冲击特效（粒子减半仍嫌密），暴击/击杀照常
          if (big || !fx.reduced) this.effects.hitImpact(pos.x, pos.y, SKILL_COLORS[ev.skill] || 0xffffff, isCrit || (isKill && !ev.instakill));
          if (ev.instakill) break; // 秒杀有自己的 ☠ 标签 + deathPoof + explode 音（见 instantKill 分支）
          if (isCrit || isKill) audio.crit();
          else audio.hit();
          // v9.61 拟声：击倒 / 受击（内部有 90~160ms 节流，AOE 同时命中多个不会叠成一片）
          if (isKill) audio.enemyDown(ev.target?.isBoss ? 0.55 : 1);
          else audio.enemyHurt(ev.target?.isBoss ? 0.6 : 1);
          break;
        }
        case 'rage': {
          // v9.9 BOSS 狂暴：全屏红光 + 警示字 + 咆哮音
          fx.flash(this, 500, 255, 60, 60);
          fx.shake(this, 400, 0.008);
          const wt = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 60, `💀 ${ev.name} 进入狂暴！`, {
            fontSize: '24px', fill: '#ff4444', fontFamily: 'Arial', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 4,
          }).setOrigin(0.5).setDepth(800);
          this.tweens.add({ targets: wt, scale: 1.3, alpha: 0, delay: 1200, duration: 600, onComplete: () => wt.destroy() });
          const dur = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 20, `无敌 ${ev.duration}s · 攻速移速暴涨`, {
            fontSize: '13px', fill: '#ffaa88', fontFamily: 'Arial',
          }).setOrigin(0.5).setDepth(800);
          this.tweens.add({ targets: dur, alpha: 0, delay: 1800, duration: 500, onComplete: () => dur.destroy() });
          audio.explode();
          audio.setBgmRage(true); // v9.25 狂暴层
          break;
        }
        case 'rageEnd': {
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 40, '狂暴结束', '#88ff88', 16);
          audio.setBgmRage(false);
          break;
        }
        case 'warnRoar': {
          // v9.23 BOSS 咆哮预警：顶部横幅（取代 110px 处的飘字）
          this.effects.warnBanner('🙉 巨兽咆哮即将来袭 — 技能将被沉默', '#ffee44', (ev.warnSeconds || 1) * 1000);
          break;
        }
        case 'warnSpeed': {
          this.effects.warnBanner('⚠ 巨兽冲刺即将发动', '#ff6644', (ev.warnSeconds || 1) * 1000);
          break;
        }
        case 'bossShoot': {
          // v9.23 远程攻击：落点预警圈（BOSS 弹道飞到城墙前给玩家反应时间）
          const wallY = GRID.OFFSET_Y + this.state.wallRow * GRID.CELL_SIZE;
          const sx = GRID.OFFSET_X + ev.col * GRID.CELL_SIZE + GRID.CELL_SIZE / 2;
          this.effects.warningCircle(sx, wallY - 20, 30, 600, 0xff4488);
          break;
        }
        case 'roar': {
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 60, '🙉 沉默!', '#ffee44', 22);
          fx.shake(this, 300, 0.006);
          fx.flash(this, 200, 255, 230, 120);
          break;
        }
        case 'mercFire': {
          // 出战佣兵开火反馈：武器口闪光 + 身体脉冲（v9.24 由 MercRenderer 承担）
          this.mercRenderer.fireFeedback(ev.slotIdx);
          break;
        }
        case 'projectileHit': {
          const pos = gridToPixel(ev.x, ev.y);
          this.effects.impactRing(pos.x, pos.y, ev.color);
          break;
        }
        case 'aoeImpact': {
          // v9.23：全特效爆炸（闪光+双层冲击波+碎屑+烟团+震屏）替代单一描边圈
          const pos = gridToPixel(ev.x, ev.y);
          const isIce = ev.color === 0x66aaff || ev.color === 0x88eeff;
          if (isIce) {
            this.effects.aoeBurst(pos.x, pos.y, ev.radius * GRID.CELL_SIZE, ev.color);
            this.effects.frostBurst(pos.x, pos.y, ev.radius * GRID.CELL_SIZE);
          } else {
            this.effects.explosion(pos.x, pos.y, ev.radius * GRID.CELL_SIZE, ev.color || 0xff8800, 0.8 + ev.radius * 0.15);
          }
          // v9.73e 从死分支迁回：温压弹/空投 = 预警圈仪式感（350ms 后二次爆炸）；
          // 无人机 = 专属 droneStrike 视效（青色小圈冲击波，替代默认爆炸圈的中心）
          if (ev.skill === 'thermobaric' || ev.skill === 'airstrike') {
            this.effects.warningCircle(pos.x, pos.y, ev.radius * GRID.CELL_SIZE, 350, 0xff6644);
          }
          if (ev.skill === 'drone') {
            this.effects.droneStrike(pos.x, pos.y, ev.radius * GRID.CELL_SIZE);
          }
          // v9.73 按技能分音效（事件已带 skill 字段）：冰系用冻结音
          // v9.76 连锁爆炸（被动）专属闷爆——此前落 explode() 的 boom2 采样（泵动枪节奏，玩家："像枪上膛"）
          if (ev.skill === 'dryice' || ev.skill === 'icestorm') audio.freeze();
          else if (ev.skill === 'chainboom') audio.chainBoom();
          else audio.explode();
          break;
        }
        case 'skillEffect': {
          // v9.73e：aoe/chain 类型专用（chainboom 爆炸圈 / 链电链节特效）。
          // thermobaric/airstrike/drone 的处理已迁到 aoeImpact——它们的 result.type
          // 是 projectile/airstrike/drone，引擎推的是 aoeImpact（带 skill 字段），
          // 不会走到这里（此前这里是死代码，v9.73 已把音效迁走，v9.73e 迁走视效）
          const p = gridToPixel(ev.x, ev.y);
          this.effects.explosion(p.x, p.y, (ev.range || 1) * GRID.CELL_SIZE, 0xffcc44, 0.6);
          break;
        }
        case 'beamEffect': {
          this.effects.laserBeam(this.state.player.x, this.state.player.y, ev.col);
          // v9.73：高能射线音效（此前挂在永不到来的 skillEffect 上=死代码）
          audio.laser();
          fx.shake(this, 120, 0.004, { highFreq: true }); // 技能 CD 短，高攻速下频繁触发
          break;
        }
        case 'zoneEffect': {
          // v9.23 地面区域按类型分：火区冒火苗 / 冰区结霜+冰晶 / 其他用脉动光圈
          const p = gridToPixel(ev.x, ev.y);
          const r = ev.radius * GRID.CELL_SIZE;
          if (ev.skill === 'fuelbomb') {
            this.effects.fireZone(p.x, p.y, r, 4.1, 0xff6a1a);
          } else if (ev.skill === 'icestorm') {
            this.effects.frostZone(p.x, p.y, r, 1.6 + 0.3, 0x9fe0ff);
          } else {
            const g = this.add.graphics().setDepth(35);
            g.fillStyle(ev.color, 0.22); g.fillCircle(p.x, p.y, r);
            g.lineStyle(2, ev.color, 0.8); g.strokeCircle(p.x, p.y, r);
            // 脉动：缩放呼吸
            this.tweens.add({ targets: g, scaleX: 1.06, scaleY: 1.06, duration: 300, yoyo: true, repeat: Math.floor((ev.radius || 2) * 700 / 600) });
            this.tweens.add({ targets: g, alpha: 0, duration: (ev.radius || 2) * 700, onComplete: () => g.destroy() });
          }
          // v9.73c：音效统一收口在这一行（此前 v9.73 在上面 if/else 里各加过一行，与这里叠加——
          // 冰暴会"叮铃+轰"两声、燃油弹 explode 两次）。冰暴=冰晶、裂隙=专属、其余=爆炸
          if (ev.skill === 'icestorm') audio.freeze();
          else if (ev.skill === 'rift') audio.rift();
          else audio.explode();
          break;
        }
        case 'lineEffect': {
          // v9.23 直线穿透：电弧束（锯齿闪电+沿线火花+微震屏）替代直线光束
          const from = gridToPixel(ev.x, ev.y);
          const color = ev.skill === 'empierce' || ev.skill === 'leapwave' ? 0xffff44 : ev.skill === 'airblade' ? 0xaaffcc : 0xcc88ff;
          this.effects.lightningBeam(from.x, from.y, ev.ux, ev.uy, color, 900);
          // v9.73e：电系直线（电磁穿刺/跃迁电子）= zap 电弧采样；风系气刃 = 空气撕裂扫频（不再借电声）
          if (ev.skill === 'airblade') audio.airblade();
          else audio.lightning();
          break;
        }
        case 'coneEffect': {
          // 扇形风（旋风加农）：三层同心风圈依次扩散 + 碎叶/尘埃
          const from = gridToPixel(ev.x, ev.y);
          for (const [delay, w, a] of [[0, 5, 0.85], [70, 3, 0.55], [140, 2, 0.35]]) {
            const ring = this.add.circle(from.x, from.y, 20, 0xaaffcc, 0.0).setDepth(155);
            ring.setStrokeStyle(w, 0xaaffcc, a);
            this.tweens.add({ targets: ring, radius: 260, alpha: 0, delay, duration: 450, onComplete: () => ring.destroy() });
          }
          for (let i = 0; i < 10; i++) {
            const ang = Math.random() * Math.PI * 2, d = 60 + Math.random() * 140;
            const dust = this.add.circle(from.x, from.y, 2.5, 0xd8f0e0, 0.7).setDepth(154);
            this.tweens.add({ targets: dust, x: from.x + Math.cos(ang) * d, y: from.y + Math.sin(ang) * d, alpha: 0, scaleX: 2, scaleY: 2, duration: 420 + Math.random() * 200, onComplete: () => dust.destroy() });
          }
          fx.shake(this, 150, 0.003, { highFreq: true }); // 击杀传送尘土：随击杀触发，高杀怪率下很频繁
          audio.cyclone();
          break;
        }
        case 'guidedEffect': {
          // 制导：从英雄到目标的锁定光线
          const from = gridToPixel(this.state.player.x, this.state.player.y);
          const to = gridToPixel(ev.col, ev.row);
          const g = this.add.graphics().setDepth(156);
          g.lineStyle(3, 0xff66aa, 0.8);
          g.lineBetween(from.x, from.y, to.x, to.y);
          const lock = this.add.circle(to.x, to.y, 16, 0xff66aa, 0).setDepth(157);
          lock.setStrokeStyle(2, 0xff66aa, 1);
          this.tweens.add({ targets: g, alpha: 0, duration: 260, onComplete: () => g.destroy() });
          this.tweens.add({ targets: lock, radius: 4, alpha: 0, duration: 300, onComplete: () => lock.destroy() });
          audio.guided();
          break;
        }
        case 'sweepEffect': {
          // 装甲车：竖列碾压光带（沿 Y 轴）
          const colX = GRID.OFFSET_X + ev.col * GRID.CELL_SIZE + GRID.CELL_SIZE / 2;
          const band = this.add.rectangle(colX, GRID.OFFSET_Y + (this.state.wallRow * GRID.CELL_SIZE) / 2, 30, this.state.wallRow * GRID.CELL_SIZE, 0xccaa66, 0.3).setDepth(155);
          this.tweens.add({ targets: band, alpha: 0, duration: 450, onComplete: () => band.destroy() });
          fx.shake(this, 200, 0.005);
          audio.vehicle();
          break;
        }
        case 'instantKill': {
          // 秒杀宝石反馈
          const pos = gridToPixel(ev.target.col, ev.target.row);
          this.effects.floatingText(pos.x, pos.y - 22, '☠ 秒杀!', '#ff44dd', 14);
          this.effects.deathPoof(pos.x, pos.y);
          audio.explode();
          break;
        }
        case 'teleport': {
          // v9.39 至尊传送：命中把怪送回起点
          const pos = gridToPixel(ev.target.col, ev.target.row);
          this.effects.floatingText(pos.x, pos.y, '🌀 传送', '#cc88ff', 13);
          this.effects.frostBurst(pos.x, pos.y, 26, 0xcc88ff);
          break;
        }
        case 'wallBlock': {
          // v9.39 至尊防线格挡：撞墙伤害被吸收并反击
          const pos = gridToPixel(ev.col, ev.row);
          this.effects.floatingText(pos.x, pos.y - 18, `🛡 格挡（余 ${ev.left}）`, '#88ccff', 13);
          this.effects.frostBurst(pos.x, pos.y, 30, 0x88ccff);
          break;
        }
        case 'kill': {
          const pos = gridToPixel(ev.target.col, ev.target.row);
          this.effects.floatingText(pos.x, pos.y - 20, `+${ev.bounty}G`, '#ffd700', 10);
          this.effects.deathPoof(pos.x, pos.y);
          audio.coin();
          break;
        }
        case 'itemDrop': {
          // 原版式：掉落即时飘提示（品质+部位），装备已自动入仓。
          // v9.74：显示真实入仓品质（ev.item.quality 由 _onKill 写入），此前用模板 rarity——
          // 抽中 red/rainbow 模板时飘"彩·武器"但入仓是白装，两处口径不一致。
          const qName = QUALITY_NAMES[ev.item.quality || ev.item.rarity] || '';
          this.effects.floatingText(GAME_WIDTH / 2, 200, `📦 ${qName}·${SLOT_NAMES[ev.item.slot] || '装备'} 入仓`, '#88ddff', 12);
          audio.uiClick();
          break;
        }
        case 'perfectWave':
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 + 60, `完美! +${ev.bonus}G`, '#00ffcc', 14);
          break;
        case 'levelUp':
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 40, `Level Up! Lv.${ev.level}`, '#ffdd44', 20);
          audio.levelUp();
          break;
        case 'revive':
          audio.revive();
          break;
        case 'wallHit': {
          const x = GRID.OFFSET_X + ev.col * GRID.CELL_SIZE + GRID.CELL_SIZE / 2;
          const wallY = GRID.OFFSET_Y + this.state.wallRow * GRID.CELL_SIZE;
          this.effects.wallHit(x, wallY, ev.damage);
          this.effects.floatingText(x, wallY - 18, `-${ev.damage}`, '#ff4444', 13);
          audio.wallHit();
          audio.playerHurt(); // v9.61 先锋官挨打（500ms 节流；正向反馈"墙在被打"）
          break;
        }
        case 'bossSpawn': {
          const boss = this.state.enemies.find(e => e.isBoss);
          if (boss) this.bossHpBar.show(boss);
          this.effects.warnBanner(`☠️ ${ev.name} 来袭！`, '#ff4444', 1800);
          fx.shake(this, 400, 0.008);
          fx.flash(this, 300, 255, 40, 40);
          audio.bossRoar();
          audio.setBgmBoss(true); // v9.25 BGM 叠鼓点层 + 提速
          break;
        }
        case 'bossSummon':
          this.effects.floatingText(GAME_WIDTH / 2, 110, '☠️ 召唤爪牙!', '#ffaa44', 16);
          break;
        case 'arena': {
          // v9.11 环境效果激活警示
          const arenaName = { darkFog: '🌫️ 黑暗迷雾：弹速大幅降低！', solarFlare: '☀️ 太阳耀斑：城墙持续灼烧！', empField: '⚡ 电磁场：技能冷却延长！' }[ev.arena] || '环境变化!';
          fx.flash(this, 600, 120, 60, 160);
          const at = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 90, `${ev.name} 释放 ${arenaName}`, {
            fontSize: '17px', fill: '#ff88ff', fontFamily: 'Arial', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 4,
          }).setOrigin(0.5).setDepth(800);
          this.tweens.add({ targets: at, alpha: 0, delay: 2000, duration: 600, onComplete: () => at.destroy() });
          break;
        }
        case 'arenaEnd': {
          const et = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 90, '✓ 环境效果解除', {
            fontSize: '14px', fill: '#88ff88', fontFamily: 'Arial',
          }).setOrigin(0.5).setDepth(800);
          this.tweens.add({ targets: et, alpha: 0, delay: 1200, duration: 500, onComplete: () => et.destroy() });
          break;
        }
        // v9.23：bossShoot / warnSpeed / warnRoar / roar 已移至上方（预警圈 + 顶部横幅）
        case 'bossKill': {
          // BOSS 击杀钻石入全局档（v9.52 荣誉制：无尽下引擎给 0，不入账；仍保留击杀特效）
          if (ev.diamond > 0) {
            this.globalUpgradeSystem.save.diamond = (this.globalUpgradeSystem.save.diamond || 0) + ev.diamond;
            this._persistGlobalSave();
          }
          const honor = this.state.isHonor;
          this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 40, honor ? '🏆 BOSS 击杀!（荣誉挑战 · 无奖励）' : `🏆 BOSS 击杀! +${ev.gold}G +${ev.diamond}💎`, '#ffdd44', honor ? 16 : 20);
          fx.flash(this, 400, 255, 220, 100);
          if (ev.gem && this.gemSystem) {
            const affix = this.gemSystem.getAffix(ev.gem.affixId);
            this.effects.floatingText(GAME_WIDTH / 2, GAME_HEIGHT / 2 - 15, `💎 宝石【${affix?.name || ev.gem.affixId}】`, '#dd88ff', 14);
          }
          audio.setBgmBoss(false); // v9.25 BOSS 层退场，回到章节主题
          break;
        }
      }
    }
  }

  /** 弹道一次性渲染（快速弹丸用拖尾残影近似） */
  /** 新弹道出现时按弹种播放对应音色（v9.25）。id 单调递增，用 _maxProjId 只处理新弹道 */
  _playProjectileSounds() {
    const maxId = this._maxProjId || 0;
    for (const p of this.state.projectiles) {
      if (p.id <= maxId) continue;
      if (p.skillId === 'attack') audio.shoot();
      else if (p.skillId === 'thermobaric' || p.skillId === 'fuelbomb') audio.shootHeavy();
      else if (p.skillId === 'dryice' || p.skillId === 'icestorm') audio.shootIce();
      else if (p.skillId === 'merc') audio.shootMerc(p.mercId);
      else audio.shoot();
      if (p.id > this._maxProjId) this._maxProjId = p.id;
    }
  }

  renderProjectiles() {
    // v9.24：持久化弹道 sprite（弹头 + 光晕 + 方向拖尾），对象池复用。
    // 旧实现每帧 new 两个 circle 并 70ms 后 destroy（残影式，无方向无拖尾，高密度时每秒创建上千对象）
    this.projectileRenderer.sync(this.state.projectiles, this.state._enemyShots || []);
  }

  showWaveComplete(wave, gold, perfect) {
    const msg = perfect ? `波次${wave} 完美! +${gold}G` : `波次${wave} 完成 +${gold}G`;
    const t = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2, msg, { fontSize: '20px', fill: '#00ff88', fontFamily: 'Arial', fontStyle: 'bold', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(200);
    this.time.delayedCall(1500, () => t.destroy());
  }

  showGameOver() {
    if (this._go) return;
    this._go = true;
    // 先弹复活选择（能付得起且未用过次数）
    if (this.reviveSystem.canRevive()) {
      this._showReviveOffer();
      return;
    }
    this._finalGameOver();
  }

  /** 复活选择弹窗：钻石复活继续 / 放弃结算 */
  _showReviveOffer() {
    const cx = GAME_WIDTH / 2, cy = GAME_HEIGHT / 2;
    const c = this.add.container(0, 0).setDepth(700);
    this._reviveContainer = c;
    c.add(this.add.rectangle(cx, cy, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.8).setInteractive());
    c.add(this.add.text(cx, cy - 120, '💀 城墙被攻破了!', {
      fontSize: '30px', fill: '#ff4444', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    c.add(this.add.text(cx, cy - 70, '是否复活？墙血回 50% · 清屏敌人 · 1.5s 无敌', {
      fontSize: '14px', fill: '#dddddd', fontFamily: 'Arial',
    }).setOrigin(0.5));

    const cost = this.reviveSystem.reviveCost;
    const can = this.reviveSystem.canAfford();
    const reviveBtn = this.add.rectangle(cx, cy, 260, 52, can ? 0xaa44bb : 0x555566)
      .setInteractive({ useHandCursor: can });
    c.add(reviveBtn);
    c.add(this.add.text(cx, cy, `💎 复活（${cost} 钻石）· 持有 ${this.reviveSystem.globalSave.diamond || 0}`, {
      fontSize: '15px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    reviveBtn.on('pointerdown', () => {
      const params = this.reviveSystem.performRevive();
      if (!params) { this._finalGameOver(); return; }
      this._persistGlobalSave();
      c.destroy();
      this._reviveContainer = null;
      this._go = false;
      this.state.applyRevive(params);
      this.effects.floatingText(cx, cy, '⚡ 复活！', '#ff88ff', 24);
      fx.flash(this, 400, 255, 150, 255);
    });

    const giveUp = this.add.rectangle(cx, cy + 68, 220, 40, 0x444466)
      .setInteractive({ useHandCursor: true });
    c.add(giveUp);
    c.add(this.add.text(cx, cy + 68, '放弃 · 领取金币结算', {
      fontSize: '13px', fill: '#ccccdd', fontFamily: 'Arial',
    }).setOrigin(0.5));
    giveUp.on('pointerdown', () => {
      c.destroy();
      this._reviveContainer = null;
      this._finalGameOver();
    });
  }

  /** 最终败局：安慰金结算 + 结算画面 */
  _finalGameOver() {
    audio.stopBgm(); // v9.50b：失败结算页不再循环战斗 BGM
    const honor = !!this.isEndless;
    // 败局 consolation：30% 金币仍进全局存档（v9.52 荣誉制：无尽无安慰金——局内金币只是局内数字）
    const consolation = honor ? 0 : Math.floor(this.state.gold * 0.3);
    if (consolation > 0) {
      this.globalUpgradeSystem.save.gold = (this.globalUpgradeSystem.save.gold || 0) + consolation;
    }
    // v9.29 无尽：提交波数纪录（撑到第 N 波 = 纪录 N）
    let record = null;
    let granted = [];
    if (honor) {
      record = EndlessComposer.submitRecord(this.globalUpgradeSystem.save, this.state.waveManager.currentWave);
      // v9.52 一次性里程碑：≤本次波数的所有未领档一起发（唯一奖励来源，每档终身一次）
      granted = EndlessComposer.claimMilestones(this.globalUpgradeSystem.save, this.state.waveManager.currentWave);
    }
    this._persistGlobalSave();
    const cx = GAME_WIDTH / 2, cy = GAME_HEIGHT / 2;
    this.add.rectangle(cx, cy, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.78).setDepth(300);
    this.add.text(cx, cy - 90, record ? '🏁 无尽终结' : '💀 城墙被攻破了!', { fontSize: '32px', fill: record ? '#ff8844' : '#ff4444', fontFamily: 'Arial', fontStyle: 'bold', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(301);
    this.add.text(cx, cy - 45, record ? `撑到第 ${this.state.waveManager.currentWave} 波 · 分数 ${this.state.score}` : `分数 ${this.state.score} · 波次 ${this.state.waveManager.currentWave}`, { fontSize: '16px', fill: '#ffffff', fontFamily: 'Arial' }).setOrigin(0.5).setDepth(301);
    // 固定锚点：按钮带 cy+37~89。内容行向下流（剧情模式 1~2 行；无尽里程碑最多 4 档 + 标题 + 跳关统计 = 6 行，按钮锚点随之下移）
    let y = record ? cy + 8 : cy + 15;
    if (record) {
      // 新纪录高亮；否则显示距纪录差多少
      const msg = record.isNew ? '🏆 新纪录！' : `历史最高 ${record.best} 波${record.best - this.state.waveManager.currentWave > 0 ? `（差 ${record.best - this.state.waveManager.currentWave} 波）` : ''}`;
      this.add.text(cx, cy - 15, msg, { fontSize: record.isNew ? '18px' : '13px', fill: record.isNew ? '#ffdd44' : '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold' }).setOrigin(0.5).setDepth(301);
      if (record.isNew) fx.flash(this, 400, 255, 220, 100);
    } else {
      this.add.text(cx, cy - 15, `金币 +${consolation}（30% 存入强化）`, { fontSize: '13px', fill: '#ffd700', fontFamily: 'Arial' }).setOrigin(0.5).setDepth(301);
    }

    // 本局装备：失败时默认全部自动入仓（不打断情绪，进锻造可再分解）
    const loot = [...this.state.pendingLoot];
    if (loot.length > 0) {
      // 拾取时已入仓——此处只需清理 pendingLoot 标记并持久化
      for (const item of loot) this.state.resolveLoot(item, { wear: false });
      this._persistGlobalSave();
      this.add.text(cx, y, `📦 ${loot.length} 件装备已存入锻造仓库`, { fontSize: '13px', fill: '#88ddff', fontFamily: 'Arial' }).setOrigin(0.5).setDepth(301);
      y += 17;
    }
    // v9.52 里程碑奖励明细（荣誉挑战唯一奖励；没有新领的档就提示下一档）+ 跳关统计
    if (record) {
      const line = (str, size, fill, bold) => {
        this.add.text(cx, y, str, { fontSize: `${size}px`, fill, fontFamily: 'Arial', fontStyle: bold ? 'bold' : 'normal' }).setOrigin(0.5).setDepth(301);
        y += 15;
      };
      if (granted.length > 0) {
        line('🏅 里程碑奖励（已入账）', 14, '#88ddff', true);
        for (const g of granted) line(`第 ${g.wave} 波：${EndlessComposer.describeMilestone(g)}`, 13, '#ffffff');
        fx.flash(this, 600, 120, 255, 200);
      } else {
        const next = EndlessComposer.unclaimedMilestones(this.globalUpgradeSystem.save)[0];
        if (next) line(`下一档里程碑：第 ${next.wave} 波 · ${EndlessComposer.describeMilestone(next)}`, 12, '#aabbcc');
      }
      const skipped = this.state.waveManager.skippedWaves || 0;
      if (skipped > 0) line(`⚡ 快速清波共跳过 ${skipped} 波`, 12, '#ffe066');
    }

    // 两个大按钮：再来一次 / 返回主菜单（对齐原版失败界面）。
    // 按钮锚点随内容下移（固定 cy+37 只够放 2 行；无尽 4 档里程碑 + 跳关统计需 6 行），不与文字重叠
    const btnY = Math.max(cy + 37, y + 12);
    const mkBtn = (x, label, color, fn) => {
      const g = this.add.graphics().setDepth(301);
      g.fillStyle(0x000000, 0.3); g.fillRoundedRect(x - 95, btnY + 3, 190, 52, 10);
      g.fillStyle(color, 1); g.fillRoundedRect(x - 95, btnY, 190, 52, 10);
      g.lineStyle(2, 0xffffff, 0.85); g.strokeRoundedRect(x - 95, btnY, 190, 52, 10);
      g.fillStyle(0xffffff, 0.14); g.fillRoundedRect(x - 93, btnY + 2, 186, 20, { tl: 10, tr: 10, bl: 0, br: 0 });
      this.add.text(x, btnY + 26, label, {
        fontSize: '17px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5).setDepth(302);
      const zone = this.add.rectangle(x, btnY + 26, 190, 52, 0xffffff, 0).setDepth(303).setInteractive({ useHandCursor: true });
      zone.on('pointerdown', fn);
      return zone;
    };
    mkBtn(cx - 105, '🔁 再来一次', 0x00884a, () => this.scene.restart());
    mkBtn(cx + 105, '🏠 返回主菜单', 0x335588, () => this.scene.start('MenuScene'));
  }
}
