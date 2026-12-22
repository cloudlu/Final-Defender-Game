import Phaser from 'phaser';
import { LevelManager } from '../engine/LevelManager.js';
import { ChapterManager } from '../engine/ChapterManager.js';
import { EndlessComposer, ENDLESS_CONFIG } from '../engine/EndlessComposer.js';
import { GlobalUpgradeSystem } from '../engine/GlobalUpgradeSystem.js';
import { GachaSystem } from '../engine/GachaSystem.js';
import { EquipmentForgeSystem, QUALITY_NAMES, SLOT_NAMES, SLOT_ORDER } from '../engine/EquipmentForgeSystem.js';
import { MercenarySystem } from '../engine/MercenarySystem.js';
import { GameState } from '../engine/GameState.js';
import { VanguardPanel } from '../ui/VanguardPanel.js';
import { GemSystem } from '../engine/GemSystem.js';
import { DailyRewardSystem } from '../engine/DailyRewardSystem.js';
import { VipSystem } from '../engine/VipSystem.js';
import { VipClient } from '../repository/VipClient.js';
import { StoryLog } from '../engine/StoryLog.js';
import { StoryPanel } from '../ui/StoryPanel.js';
import { AuthClient } from '../repository/AuthClient.js';
import { AuthPanel } from '../ui/AuthPanel.js';
import { AccountPanel } from '../ui/AccountPanel.js';
import { GachaPanel } from '../ui/GachaPanel.js';
import { ForgePanel } from '../ui/ForgePanel.js';
import { GemPanel } from '../ui/GemPanel.js';
import { PowerFx } from '../ui/PowerFx.js';
import { TavernPanel } from '../ui/TavernPanel.js';
import { DailyPanel } from '../ui/DailyPanel.js';
import { VipPanel } from '../ui/VipPanel.js';
import { SyncedSaveRepository } from '../repository/SyncedSaveRepository.js';
import { paintBattleBackground } from '../ui/BackgroundPainter.js';
import { loadGameConfigs } from '../data/loadGameConfigs.js';
import { STAT_NAMES_SHORT } from '../data/statNames.js';

const LEVEL_SAVE_KEY = 'lastline_levelsave';

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('MenuScene');
  }

  create() {
    const { width, height } = this.cameras.main;
    const cx = width / 2;
    const cfg = loadGameConfigs();

    // ===== 登录门控（v9.0）：未登录显示登录/注册面板，登录后按用户槽位加载存档 =====
    // v9.13：会话恢复改异步 token 校验（/api/auth/me）——校验通过才渲染主菜单，否则显示登录面板
    this._bootAuth(cfg);
  }

  /** 登录门控（异步）：token 恢复成功 → 继续 create 主流程；否则显示 AuthPanel 并等待登录 */
  _bootAuth(cfg) {
    AuthClient.restore().then(session => {
      if (!session) {
        // 未登录/token 过期：显示登录/注册面板（登录成功后 restart 走正常流程）
        this.authPanel = new AuthPanel(this, {
          onAuthed: (username, slot) => {
            // v9.3b：走 Phaser 正规生命周期重启（手动调 create() 会在未 shutdown 状态下重入）
            this.scene.restart();
          },
        });
        return;
      }
      this.playerId = session.username;
      // v9.38：slot 即 token 身份 userId；缺失则回登录页。此前兜底 `|| 1` 会落到公共槽 1.json——
      // 服务端现已按 token 身份校验 slotId，公共槽请求必 403，继续渲染只会"看似在玩但存不上"。
      if (!session.slot) {
        AuthClient.clearSession();
        this.authPanel = new AuthPanel(this, { onAuthed: () => this.scene.restart() });
        return;
      }
      this.playerSlot = session.slot;
      this._createAfterAuth(cfg);
    });
  }

  /** 登录后的主菜单构建（原 create() 主体，v9.13 拆分以便登录门控异步等待） */
  _createAfterAuth(cfg) {
    const { width, height } = this.cameras.main;
    const cx = width / 2;
    this.playerId = this.playerId || AuthClient.getSession()?.username || 'player1';
    // v9.38：不再兜底到公共槽 1（服务端按 token 身份校验 slotId）；_bootAuth 已保证 slot 存在
    this.playerSlot = this.playerSlot || AuthClient.getSession()?.slot;
    // restart 后旧 Phaser 对象已销毁但实例属性仍持有引用（Phaser 不清实例属性）：
    // 面板引用不清空 → 下次点按钮被 `if (this._xxxPanel) return` 永久挡住；vipBtnText 不清空 → setText 崩溃
    // 面板自带的 DOM 输入框挂在 body 上不随场景销毁，一并清掉
    this._domCleanup();
    this._forgePanel = this._gachaPanel = this._tavernPanel = this._accountPanel = null;
    this._gemPanel = null;
    this._dailyPanel = this._storyPanel = this._vanguardPanel = this._vipPanel = null;
    this._upgradeContainer = null;
    this.vipBtn = this.vipBtnText = null;
    this.menuPowerText = null; this.menuPowerBg = null;
    this.powerFx?.destroy(); this.powerFx = null;
    this._powerAnchor = null;


    // 菜单背景：复用战场背景图（有夜空/城市剪影/月亮），加深色遮罩保证文字可读
    if (!this.textures.exists('battle_bg')) {
      paintBattleBackground(this);
    }
    this.add.image(0, 0, 'battle_bg').setOrigin(0, 0);
    this.add.rectangle(cx, height / 2, width, height, 0x0a0a18, 0.62);

    // 关卡进度（v9.3：无本地存储——远端到达前用空进度，到达后重启场景应用）
    this.levelManager = new LevelManager(cfg.levelsConfig, null);
    this.chapterManager = new ChapterManager();
    this.eliteMode = false;

    // 全局强化（Meta 层）——远端到达前用空骨架，远端到达后覆盖并重启场景
    let globalSave = GlobalUpgradeSystem.defaultSave();
    globalSave.equipment = globalSave.equipment || EquipmentForgeSystem.defaultSave();
    globalSave.equipped = globalSave.equipped || {};
    // 穿戴表消毒（同 GameScene）：单 uid + 合法六部位
    {
      const VALID = SLOT_ORDER;
      for (const k of Object.keys(globalSave.equipped)) {
        if (!VALID.includes(k)) { delete globalSave.equipped[k]; continue; }
        if (Array.isArray(globalSave.equipped[k])) globalSave.equipped[k] = globalSave.equipped[k][0] ?? null;
        if (globalSave.equipped[k] == null) delete globalSave.equipped[k];
      }
    }
    globalSave.daily = globalSave.daily || DailyRewardSystem.defaultSave();
    globalSave.vip = globalSave.vip || VipSystem.defaultSave();
    this.globalUpgrades = new GlobalUpgradeSystem(cfg.globalUpgrades, globalSave);
    this._rebindSystems(cfg);
    this.vipSystem = new VipSystem(globalSave.vip);
    this.vipClient = new VipClient(this.playerId); // 按账号隔离 VIP 档案
    // 远端 VIP 信息异步刷新（服务端不可达则静默保留缓存）
    // v9.2b：_remoteLoaded 闸门——远端档加载完成前禁止任何持久化（防空骨架覆盖远端有效数据）
    this._remoteLoaded = false;
    this.vipClient.getVipInfo().then(info => {
      if (info && this._remoteLoaded) {
        this.vipSystem.setInfo(info);
        globalSave.vip = { vipLevel: info.vipLevel, vipExp: info.vipExp, goldBonus: info.goldBonus || 0 };
        this._persistGlobalMenuSave();
        this._refreshVipButton(); // 按钮文字随异步到达的等级刷新（此前只更新数据不更新 UI）
      }
    });
    // 远端存档加载（v9.3 纯远端：到达即应用并重启场景；无远端数据=新号空进度）
    // v9.2b 防覆盖：空骨架（无 gold 字段=从未游玩）不得反向推送覆盖远端有效数据
    this.saveRepo = new SyncedSaveRepository();
    const isEmptySkeleton = (g) => g && g.gold === undefined && (g.equipment?.inventory?.length ?? 0) === 0;
    // v9.3c 防重启循环：远端档已在本次会话应用过则不再 load→restart
    // 重启场景时远端数据经 registry 传递（create 局部变量不跨 restart 存活）
    const remoteAppliedKey = 'remoteApplied_' + (this.playerSlot || 1);
    const remoteDataKey = 'remoteData_' + (this.playerSlot || 1);
    if (this.registry.get(remoteAppliedKey)) {
      // 已应用：从 registry 取远端数据作为起点（restart 后 create 的空骨架 ← registry 数据）
      const cached = this.registry.get(remoteDataKey);
      if (cached) Object.assign(globalSave, cached);
      this._rebindSystems(cfg); // v9.3d：重挂子系统引用（否则子系统持有旧空对象）
      this._refreshVipButton(); // 缓存里的 vip.vipLevel 已重挂到 vipSystem，按钮同步
      if (this.registry.get('levelProgress')) {
        this.levelManager = new LevelManager(cfg.levelsConfig, this.registry.get('levelProgress'));
      }
      this._remoteLoaded = true;
    } else {
      this.saveRepo.load(this.playerSlot || 1).then(remote => {
        this._remoteLoaded = true; // 闸门开：此后持久化合法
        if (remote?.global) {
          this.registry.set(remoteAppliedKey, true);
          this.registry.set(remoteDataKey, remote.global);
          Object.assign(globalSave, remote.global);
          // 关卡进度从远端回填
          if (remote.global.levelProgress) {
            this.levelManager = new LevelManager(cfg.levelsConfig, remote.global.levelProgress);
            this.registry.set('levelProgress', remote.global.levelProgress);
          }
          this.scene.restart(); // 重建场景应用远端数据
          return;
        }
        // 远端无档（新号）→ 本地骨架有游玩数据时才初始化远端档
        this.registry.set(remoteAppliedKey, true);
        if (!isEmptySkeleton(globalSave)) {
          this.saveRepo.save(this.playerSlot || 1, { global: globalSave, version: 2 });
        }
      });
    }

    // 标题
    this.add.text(cx, 70, '最 后 防 线', {
      fontSize: '46px', fill: '#00ccff', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5);
    this.add.text(cx, 112, '弹幕射击 · Roguelike', {
      fontSize: '13px', fill: '#666688', fontFamily: 'Arial',
    }).setOrigin(0.5);

    // ===== 两级选关（v8.8 原版式）：章节图卡 → 章内小关（左右滑动翻页） =====
    this._buildLevelSelect(cfg.levelsConfig.elite);

    // ===== 底部统一布局（v8.16 两行栅格，全元素核算入 540 宽）=====
    // 资源行（y=height-118=842）：💰 💎 ⚡战力 一行三段
    // 次行按钮（y=height-82=878）：签到 / VIP / 属性
    // 主行按钮（y=height-44=916）：装备·宝石 / 强化 / 抽卡 / 酒馆
    // 页脚（y=height-10=950）：操作说明单行（原两行块占 858~894 与按钮区冲突，按用户建议移到按钮后）
    // 复用 create() 顶部已声明的 width/height/cx（v8.17 修复：此处重复 const 声明致 SyntaxError 白屏）
    const rowBtnY = height - 82;
    const mainBtnY = height - 44;
    const resY = height - 118;

    // 页脚操作说明（单行，按钮后方）
    this.add.text(cx, height - 10, '操作：点技能图标选中 → 点场地施放（1-6 快捷键）· 击杀攒经验升级三选一', {
      fontSize: '10px', fill: '#556677', fontFamily: 'Arial', align: 'center',
    }).setOrigin(0.5);

    // --- 资源行：💰/💎/⚡ 一行三段 ---
    this.menuGold = this.globalUpgrades.save.gold || 0; // v9.3：save 局部变量已随 localStorage 移除，直接读全局档
    {
      const segX = [cx - 180, cx, cx + 180];
      this.add.text(segX[0], resY, `💰 ${this.globalUpgrades.save.gold || 0}`, {
        fontSize: '14px', fill: '#ffd700', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5);
      this.add.text(segX[1], resY, `💎 ${this.globalUpgrades.save.diamond || 0}`, {
        fontSize: '13px', fill: '#88ccff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5);
      // v9.42：战力数字提到面板之上（depth 800 > 面板 700）+ 半透明底色——面板开着时也能看到它实时跳动
      this.menuPowerBg = this.add.rectangle(segX[2], resY, 150, 24, 0x000000, 0.45).setDepth(801);
      this.menuPowerText = this.add.text(segX[2], resY, `⚡ 战力 ${this._powerNow()}`, {
        fontSize: '13px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
        stroke: '#000000', strokeThickness: 2,
      }).setOrigin(0.5).setDepth(802);
      this.powerFx = new PowerFx(this);
    }

    // --- 主行按钮 ×5（v9.40：宝石从"装备·宝石"拆出为独立入口，主菜单一次点击直达；
    //     此前 3 层：装备·宝石 → 6 部位卡 → 部位弹窗 → 宝石孔。等宽 100，间距 8：5×100+4×8=532 ≤ 540）---
    const mkMainBtn = (idx, w, label, color, onClick) => {
      const total = 5 * 100 + 4 * 8;
      const x = cx - total / 2 + 100 / 2 + idx * (100 + 8);
      const b = this.add.rectangle(x, mainBtnY, w, 34, color).setInteractive({ useHandCursor: true });
      this.add.text(x, mainBtnY, label, {
        fontSize: '12.5px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5);
      b.on('pointerdown', onClick);
      return b;
    };
    mkMainBtn(0, 100, '🔧 装备', 0x3377aa, () => this._openForgePanel());
    mkMainBtn(1, 100, '💎 宝石', 0x5566cc, () => this._openGemPanel());
    mkMainBtn(2, 100, '⚡ 强化', 0x6644aa, () => this._showUpgradePanel());
    mkMainBtn(3, 100, '🎰 抽卡', 0xaa5588, () => {
      if (this._gachaPanel) return;
      this._gachaPanel = new GachaPanel(this, this.gachaSystem, this.globalUpgrades.save, {
        onClose: () => { this._gachaPanel = null; },
        onPersist: () => this._persistGlobalMenuSave(),
      });
    });
    mkMainBtn(4, 100, '🍺 酒馆', 0xcc8833, () => {
      if (this._tavernPanel) return;
      this._tavernPanel = new TavernPanel(this, this.mercenarySystem, this.globalUpgrades.save, {
        forgeRef: this.forgeSystem,
        onClose: () => { this._tavernPanel = null; },
        onPersist: () => this._persistGlobalMenuSave(),
      });
    });

    // --- 次行按钮 ×5（等宽 82，间距 8：总宽 5×82+4×8=442 ≤ 540）---
    const mkSubBtn = (idx, label, color, onClick) => {
      const total = 5 * 82 + 4 * 8;
      const x = cx - total / 2 + 82 / 2 + idx * (82 + 8);
      const b = this.add.rectangle(x, rowBtnY, 82, 30, color).setInteractive({ useHandCursor: true });
      const t = this.add.text(x, rowBtnY, label, {
        fontSize: '12px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5);
      b.on('pointerdown', onClick);
      b.textObj = t; // 供后续 setText 刷新（如 VIP 等级变化）
      return b;
    };
    mkSubBtn(0, `📅 签到`, 0x228866, () => this._openDailyPanel());
    this.vipBtn = mkSubBtn(1, `👑 VIP${this.vipSystem.level}`, 0xaa8822, () => this._openVipPanel());
    this.vipBtnText = this.vipBtn.textObj;
    mkSubBtn(2, '📖 剧情', 0x7a4a8a, () => this._openStoryPanel());
    mkSubBtn(3, '📊 属性', 0x446688, () => this._openVanguardPanel());
    mkSubBtn(4, `⚙️ 账号`, 0x556677, () => this._openAccountPanel());

    // 未领取 → 自动弹出
    if (this.dailySystem.canClaim()) {
      this.time.delayedCall(200, () => this._openDailyPanel());
    }

    this.add.text(cx, height - 8, 'v1.7', {
      fontSize: '11px', fill: '#333344', fontFamily: 'Arial',
    }).setOrigin(0.5);
  }

  /** ⚙️ 账号设置（修改密码 / 删除账号 / 退出登录） */
  _openAccountPanel() {
    if (this._accountPanel) return;
    this._accountPanel = new AccountPanel(this, this.playerId, {
      onClose: () => { this._accountPanel = null; this._domCleanup(); },
      onDeleted: () => {
        // 账号已删除：清会话回登录页
        AuthClient.clearSession();
        this._accountPanel = null;
        this._domCleanup();
        this.scene.restart();
      },
      onLogout: () => {
        // v9.12 退出登录：清会话 + 清 registry 远端标记（换号重新加载）
        this._accountPanel = null;
        this._domCleanup();
        this.registry.remove('remoteApplied_' + (this.playerSlot || 1));
        this.registry.remove('remoteData_' + (this.playerSlot || 1));
        this.registry.remove('levelProgress');
        this.registry.remove('globalSave');
        this.registry.remove('playerSlot');
        this.registry.remove('playerId');
        this.scene.restart(); // session 已清 → 走登录面板分支
      },
    });
  }

  /**
   * 子系统绑定（v9.3d）：以当前 globalSave 的子对象引用重建全部 Meta 子系统。
   * 远端数据应用（Object.assign 替换顶层子对象）后必须重调——否则子系统持有旧空对象引用，
   * 表现为"装备/宝石/佣兵消失、签到状态不更新"（v9.3c 用户报告的根因）。
   */
  _rebindSystems(cfg) {
    const globalSave = this.globalUpgrades.save;
    globalSave.equipment = globalSave.equipment || EquipmentForgeSystem.defaultSave();
    globalSave.equipped = globalSave.equipped || {};
    globalSave.mercs = globalSave.mercs || MercenarySystem.defaultSave();
    globalSave.gems = globalSave.gems || GemSystem.defaultSave();
    globalSave.daily = globalSave.daily || DailyRewardSystem.defaultSave();
    globalSave.vip = globalSave.vip || VipSystem.defaultSave();
    // 历史双写修复：顶层孤儿锻造石/图纸并入 equipment（锻造系统读写位置）
    EquipmentForgeSystem.absorbOrphanMaterials(globalSave);
    this.forgeSystem = new EquipmentForgeSystem(cfg.equipment, globalSave.equipment, cfg.balance, globalSave.equipped);
    this.mercenarySystem = new MercenarySystem(cfg.mercenaries, globalSave.mercs);
    this.gemSystem = new GemSystem(undefined, globalSave.gems);
    // GachaSystem(equipmentConfigs, save, config, forgeSystem, mercenarySystem, gemSystem)
    this.gachaSystem = new GachaSystem(cfg.equipment, globalSave, undefined, this.forgeSystem, this.mercenarySystem, this.gemSystem);
    this.dailySystem = new DailyRewardSystem(cfg.balance, globalSave.daily);
    // v9.17：vipSystem 也必须重挂——Object.assign 替换 globalSave.vip 后，旧实例仍指向空骨架的 {vipLevel:0}
    // （v9.3d 修了 forge/gem/merc/gacha/daily 却漏了 vip，表现为"服务端 VIP15 主页仍显示 VIP0"）
    if (this.vipSystem) this.vipSystem.setInfo(globalSave.vip);
    // v9.34：洗练/升品/掉落 roll 词条时排除已撞上限的 stat（如暴击 ≥75% 后再出暴击=浪费）
    // lazy：只有真正 roll 时才建轻量 GameState 算面板（避免每次 _rebindSystems 都算一遍）
    this.forgeSystem.statFilter = () => {
      const light = new GameState(cfg.enemies, cfg.balance, cfg.equipment, null, {
        globalUpgrades: this.globalUpgrades, forgeSystem: this.forgeSystem,
        equippedMap: globalSave.equipped || {}, mercenarySystem: this.mercenarySystem, gemSystem: this.gemSystem,
      });
      return light.getCappedStats();
    };
  }

  /** 主页 VIP 按钮文字随等级刷新（异步 VIP 到达 / 远端档应用后调用）
   *  restart 后实例属性仍指向已销毁的旧 text（Phaser 不清实例属性）——必须检查 scene 存活再 setText */
  _refreshVipButton() {
    const t = this.vipBtnText;
    if (t && t.scene) t.setText(`👑 VIP${this.vipSystem?.level ?? 0}`);
  }

  _openDailyPanel() {
    if (this._dailyPanel) return;
    this._dailyPanel = new DailyPanel(this, this.dailySystem, this.globalUpgrades.save, {
      onClose: () => { this._dailyPanel = null; },
      onPersist: () => this._persistGlobalMenuSave(),
    });
  }

  /** 📖 剧情回顾：已解锁节点可读，未解锁灰显（防剧透） */
  _openStoryPanel() {
    if (this._storyPanel) return;
    const log = new StoryLog(this.levelManager.save, this.globalUpgrades.save);
    this._storyPanel = new StoryPanel(this, log, {
      onClose: () => { this._storyPanel = null; },
    });
  }

  /** 全局强化面板：金币购买永久属性 */
  _showUpgradePanel() {
    if (this._upgradeContainer) { this._upgradeContainer.destroy(); this._upgradeContainer = null; return; }
    const { width, height } = this.cameras.main;
    const c = this.add.container(0, 0).setDepth(400);
    this._upgradeContainer = c;
    c.add(this.add.rectangle(width / 2, height / 2, width, height, 0x000000, 0.85)
      .setInteractive());
    c.add(this.add.text(width / 2, 60, '⚡ 全局强化', {
      fontSize: '24px', fill: '#ffdd44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));
    this.panelGoldText = this.add.text(width / 2, 95, `💰 ${this.globalUpgrades.save.gold || 0}`, {
      fontSize: '16px', fill: '#ffd700', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5);
    c.add(this.panelGoldText);

    const listY = 140;
    const rowH = 68;
    this.globalUpgrades.configs.forEach((up, i) => {
      const y = listY + i * rowH;
      const lv = this.globalUpgrades.getLevel(up.id);
      const cost = this.globalUpgrades.getNextCost(up.id);
      const maxed = cost === null;

      const row = this.add.rectangle(width / 2, y, 480, 58, 0x22283f).setInteractive({ useHandCursor: true });
      row.setStrokeStyle(1, 0x445577);
      c.add(row);
      c.add(this.add.text(width / 2 - 225, y - 12, `${up.icon} ${up.name}`, {
        fontSize: '15px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0, 0.5));
      c.add(this.add.text(width / 2 - 225, y + 12, `${up.description} · Lv.${lv}/${up.maxLevel}`, {
        fontSize: '11px', fill: '#8899bb', fontFamily: 'Arial',
      }).setOrigin(0, 0.5));

      const btnColor = maxed ? 0x444466 : 0x00aa44;
      const btn = this.add.rectangle(width / 2 + 165, y, 130, 40, btnColor)
        .setInteractive({ useHandCursor: !maxed });
      c.add(btn);
      c.add(this.add.text(width / 2 + 165, y, maxed ? 'MAX' : `⬆ ${cost}G`, {
        fontSize: '14px', fill: '#ffffff', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));

      if (!maxed) {
        btn.on('pointerdown', () => {
          const r = this.globalUpgrades.upgradeAndPay(up.id, this.globalUpgrades.save);
          if (r.success) {
            this._persistGlobalMenuSave();
            // 刷新面板
            this._upgradeContainer.destroy();
            this._upgradeContainer = null;
            this._showUpgradePanel();
          } else if (r.reason === 'poor') {
            // 余额不足闪红提示
            this.panelGoldText.setColor('#ff4444');
            this.time.delayedCall(400, () => this.panelGoldText.setColor('#ffd700'));
          }
        });
      }
    });

    c.add(this.add.text(width / 2, height - 30, '点击空白处关闭', {
      fontSize: '11px', fill: '#667', fontFamily: 'Arial',
    }).setOrigin(0.5));
    c.list[0].on('pointerdown', () => { c.destroy(); this._upgradeContainer = null; });
  }

  _persistGlobalMenuSave() {
    // v9.2b：远端档未加载完成前禁止持久化（空骨架会覆盖远端有效数据）
    if (!this._remoteLoaded) return;
    if (this.levelManager) this.globalUpgrades.save.levelProgress = this.levelManager.save;
    const save = { global: this.globalUpgrades.save, version: 2 };
    // 同步 registry 缓存（面板重启后以此为起点）
    this.registry.set('remoteData_' + (this.playerSlot || 1), this.globalUpgrades.save);
    this.registry.set('levelProgress', this.levelManager?.save || null);
    this.saveRepo.save(this.playerSlot || 1, save);
    // v9.42：所有面板操作都经此持久化——在这里统一对比战力锚点，变化即弹反馈
    this._reportPower();
  }

  /** 当前总战力（轻量 GameState，无战斗 runtime）。主菜单三处重复构造的统一入口 */
  _powerNow() {
    const cfg = loadGameConfigs();
    const light = new GameState(cfg.enemies, cfg.balance, cfg.equipment, null, {
      globalUpgrades: this.globalUpgrades, forgeSystem: this.forgeSystem,
      equippedMap: this.globalUpgrades.save.equipped || {}, mercenarySystem: this.mercenarySystem, gemSystem: this.gemSystem,
    });
    return light.getTotalPower();
  }

  /**
   * v9.42 战力变化反馈：与上次锚点对比，Δ≠0 → 主菜单数字实时跳 + PowerFx 大字飘出。
   * 锚点 = 上次反馈后的值；面板打开/VIP 异步到达等不改变战力的 persist Δ=0 静默。
   * 用整数比较（战力四舍五入，避免浮点尾数误报 ±1）。
   */
  _reportPower() {
    if (!this.globalUpgrades) return;
    const now = Math.round(this._powerNow());
    const anchor = this._powerAnchor;
    this._powerAnchor = now;
    this._setPowerText(now);
    if (anchor === null || anchor === undefined || anchor === now) return;
    this.powerFx?.show(anchor, now);
  }

  _setPowerText(v) {
    this.menuPowerText?.setText(`⚡ 战力 ${v}`);
    // 数字跳一下（面板开着时也能从右上角看到"动了"）
    if (this.menuPowerText && this.menuPowerBg) {
      this.tweens.add({ targets: [this.menuPowerText, this.menuPowerBg], scale: 1.25, duration: 90, yoyo: true, ease: 'Quad.easeOut' });
    }
  }

  /** 主菜单 ⚡战力 数字刷新（面板关闭时调用；战力变化的弹字已由 _reportPower 在 persist 时处理） */
  _refreshPowerText() {
    if (!this.globalUpgrades) return;
    const now = Math.round(this._powerNow());
    this._powerAnchor = now; // 面板关闭：重置锚点，下次操作从当前值起算
    this._setPowerText(now);
  }

  /** 🔧 装备面板（v9.40：宝石已拆出为独立 GemPanel；装备弹窗内保留"💎 宝石面板 ▸"跳转） */
  _openForgePanel(initialSlot = null) {
    if (this._forgePanel) return;
    // v9.56：主菜单战力条（depth 801/802，y=842）与部位弹窗底栏（y=840，最后一格 x 416~508）完全重合——
    // v9.42 把它提到面板之上时弹窗底栏还是 4 格"换宝石"，一直被压着没人注意。弹窗开→藏，关→显。
    const setPowerVisible = (v) => {
      this.menuPowerBg?.setVisible(v);
      this.menuPowerText?.setVisible(v);
    };
    this._forgePanel = new ForgePanel(this, this.forgeSystem, this.globalUpgrades.save, {
      gemSystem: this.gemSystem,
      vipSystem: this.vipSystem, // VIP 洗练折扣
      onClose: () => { this._forgePanel = null; setPowerVisible(true); this._refreshPowerText(); },
      onPersist: () => this._persistGlobalMenuSave(),
      onOpenGems: (slot) => this._openGemPanel(slot),
      onPopupToggle: (open) => setPowerVisible(!open),
      initialSlot,
    });
  }

  /** 💎 宝石面板（v9.40 主菜单直达，一次点击）。slot/tab 可选：从装备弹窗跳转时定位到该部位/标签 */
  _openGemPanel(slot = 'weapon', tab = 'list') {
    if (this._gemPanel) return;
    this._gemPanel = new GemPanel(this, this.gemSystem, this.globalUpgrades.save, {
      forgeSystem: this.forgeSystem,   // 洗练扣锻造石
      vipSystem: this.vipSystem,
      initialSlot: slot,
      initialTab: tab,
      onClose: () => { this._gemPanel = null; this._refreshPowerText(); },
      onPersist: () => this._persistGlobalMenuSave(),
    });
  }

  /** 📊 先锋官属性明细面板（组装各系统 breakdown） */
  _openVanguardPanel() {
    if (this._vanguardPanel) return;
    // 轻量 GameState 实例（无战斗 runtime，只为 getBonusBreakdown）。
    // cfg 自行加载（v8.18 修复：原引用 create() 局部变量，点📊按钮 ReferenceError）
    const cfg = loadGameConfigs();
    const lightState = new GameState(cfg.enemies, cfg.balance, cfg.equipment, null, {
      globalUpgrades: this.globalUpgrades,
      forgeSystem: this.forgeSystem,
      equippedMap: this.globalUpgrades.save.equipped || {},
      mercenarySystem: this.mercenarySystem,
      gemSystem: this.gemSystem,
      vipSystem: this.vipSystem,
    });
    const breakdown = lightState.getBonusBreakdown(); // 结构化对象 { power, stats, sources }
    // 穿戴摘要（结构化数组，面板内两列网格渲染）
    const SLOT_N = SLOT_NAMES;
    const QN = QUALITY_NAMES;
    const QN_COLOR = { white: '#aaaaaa', green: '#66cc66', blue: '#4488ff', purple: '#aa44ff', orange: '#ff8800', red: '#ff4444', rainbow: '#ff44dd' };
    // v9.53n：词条短名唯一来源 data/statNames.js（此前内联一份，和 GameState 明细说法不一致）
    const AFFIX_CN = STAT_NAMES_SHORT;
    const equippedList = SLOT_ORDER.map(slot => {
      const uid = (this.globalUpgrades.save.equipped || {})[slot];
      const entry = uid != null ? this.forgeSystem.save.inventory.find(i => i.uid === uid) : null;
      if (!entry) return { slot: SLOT_N[slot], empty: true };
      return {
        slot: SLOT_N[slot],
        empty: false,
        quality: QN[entry.quality] || '?',
        qColor: QN_COLOR[entry.quality] || '#fff',
        tier: entry.tier,
        // v9.43：不再 slice(0, 2)——彩装 4 条词条此前被砍一半；面板已可滚动，全部传入
        affixes: (entry.affixes || []).map(a => `${AFFIX_CN[a.name] || AFFIX_CN[a.stat] || a.name || a.stat}+${a.pct ? Math.round(a.value * 100) / 100 + '%' : a.value}`),
      };
    });
    this._vanguardPanel = new VanguardPanel(this, breakdown, equippedList, {
      onClose: () => { this._vanguardPanel = null; },
    });
  }

  _openVipPanel() {
    if (this._vipPanel) return;
    this._vipPanel = new VipPanel(this, this.vipSystem, this.vipClient, {
      onClose: () => { this._vipPanel = null; this._domCleanup(); },
      onPersist: () => this._persistGlobalMenuSave(),
      onVipUpdate: () => { /* 特权即时生效（modifiers 每次 getResolvedStats 重算） */ },
    });
    this._vipPanel.saveDiamonds = (amount) => {
      this.globalUpgrades.save.diamond = (this.globalUpgrades.save.diamond || 0) + amount;
    };
  }

  _domCleanup() {
    document.querySelectorAll('input[style*="z-index:999"]').forEach(el => el.remove());
  }

  static LEVELS_PER_PAGE = 6;

  /**
   * 两级选关（v8.8 → v9.21 重构）：章节图卡视图 ⇄ 章内小关翻页视图。
   * 20 章 × 10 关（chapters.json 驱动），章节卡每页 12 张（4 列 × 3 行，v9.45；原每页 4 张要翻 5 页）翻页；
   * 章内每页 6 关，◀ ▶ 箭头 + 左右滑动。
   * 所有 UI 对象统一挂 _levelSelectRoot：翻页/切章 = removeAll(true) 重建，无泄漏。
   */
  _buildLevelSelect(eliteCfg) {
    this._chapterIdx = null; // null = 章节视图；数字 = 章内视图
    this._page = 0;
    this._chapterPage = 0;   // 章节卡翻页（20 章 / 每页 12）
    this._levelSelectRoot = this.add.container(0, 0);
    this._renderLevelSelect(eliteCfg);
  }

  _renderLevelSelect(eliteCfg) {
    this._levelSelectRoot.removeAll(true);
    const root = this._levelSelectRoot;
    const { width } = this.cameras.main;
    const cx = width / 2;
    const cm = this.chapterManager;
    const allLevels = this.levelManager.getLevelList();
    const goto = (view) => {
      this._chapterIdx = view;
      // 进入章节直接定位到最新进度所在页（第一个未通关的已解锁关卡；全通则末页），免去手动翻页
      this._page = 0;
      if (view !== null) {
        const ids = cm.levelsOf(view).map(l => l.id);
        const latest = this.levelManager.getLatestLevelIndex(ids);
        if (latest >= 0) this._page = Math.floor(latest / MenuScene.LEVELS_PER_PAGE);
      }
      this._renderLevelSelect(eliteCfg);
    };

    // ===== 视图 A：章节图卡（20 章，每页 12 张 = 4×3，翻页）=====
    if (this._chapterIdx === null) {
      const chapters = cm.chapters;
      const PER_PAGE_CH = 12;
      const totalChPages = Math.ceil(chapters.length / PER_PAGE_CH);
      this._chapterPage = Math.max(0, Math.min(this._chapterPage, totalChPages - 1));
      // 首次进入：定位到玩家当前章节所在页
      if (this._chapterPageAuto !== false) {
        const firstUnfinished = chapters.find(c => {
          const p = cm.progressOf(c.id, this.levelManager.save.cleared);
          return p.cleared < p.total && cm.levelsOf(c.id).some(l => this.levelManager.isUnlocked(l.id));
        });
        if (firstUnfinished) this._chapterPage = Math.floor((firstUnfinished.id - 1) / PER_PAGE_CH);
        this._chapterPageAuto = false;
      }

      root.add(this.add.text(cx, 148, '选 择 章 节', {
        fontSize: '16px', fill: '#88aacc', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      // v9.45：每页 4 张 → 12 张（4 列 × 3 行）。此前一行 4 张只占 y 175~325，下方到资源行 370px 空着，
      // 20 章要翻 5 页；现在 2 页（12+8），减少点击次数（用户反馈）。卡高 150→128，内容重排。
      const CH_COLS = 4, CH_ROWS = 3;
      const pageChapters = chapters.slice(this._chapterPage * PER_PAGE_CH, (this._chapterPage + 1) * PER_PAGE_CH);
      const cardW = 118, cardH = 128, gap = 14, rowGap = 10;
      const startX = cx - (CH_COLS * cardW + (CH_COLS - 1) * gap) / 2 + cardW / 2;
      const startY = 232; // 卡顶 168 > 标题底 158（纸面核算：START_Y=222 时卡压标题 4px）
      pageChapters.forEach((ch, pi) => {
        const x = startX + (pi % CH_COLS) * (cardW + gap);
        const y = startY + Math.floor(pi / CH_COLS) * (cardH + rowGap);
        const levels = cm.levelsOf(ch.id);
        const cleared = levels.filter(l => this.levelManager.save.cleared[l.id]).length;
        const unlocked = levels.some(l => this.levelManager.isUnlocked(l.id));
        const isCurrent = unlocked && cleared < levels.length;
        const accent = ch.bg.sky[2]; // 用章节天空色做强调色
        const cardColor = parseInt(ch.bg.sky[2].replace('#', ''), 16);

        const g = this.add.graphics();
        g.fillStyle(0x000000, 0.4);
        g.fillRoundedRect(x - cardW / 2 + 3, y - cardH / 2 + 4, cardW, cardH, 14);
        g.fillStyle(unlocked ? cardColor : 0x1a1a26, 0.97);
        g.fillRoundedRect(x - cardW / 2, y - cardH / 2, cardW, cardH, 14);
        g.lineStyle(isCurrent ? 3 : 2, unlocked ? (isCurrent ? 0xffcc44 : 0xffffff) : 0x2a2a3c, unlocked ? (isCurrent ? 0.9 : 0.25) : 1);
        g.strokeRoundedRect(x - cardW / 2, y - cardH / 2, cardW, cardH, 14);
        g.fillStyle(0xffffff, 0.07);
        g.fillRoundedRect(x - cardW / 2 + 2, y - cardH / 2 + 2, cardW - 4, 36, { tl: 12, tr: 12, bl: 0, br: 0 });
        const progress = levels.length ? cleared / levels.length : 0;
        g.fillStyle(0x000000, 0.5);
        g.fillRoundedRect(x - cardW / 2 + 10, y + cardH / 2 - 8, cardW - 20, 6, 3);
        g.fillStyle(unlocked ? 0xffcc44 : 0x334455, 1);
        if (progress > 0) g.fillRoundedRect(x - cardW / 2 + 10, y + cardH / 2 - 8, Math.max(8, (cardW - 20) * progress), 6, 3);
        root.add(g);

        root.add(this.add.text(x, y - 42, unlocked ? '📖' : '🔒', { fontSize: '20px' }).setOrigin(0.5));
        root.add(this.add.text(x, y - 16, `第 ${ch.id} 章${isCurrent ? ' ●' : ''}`, {
          fontSize: '14px', fill: unlocked ? '#ffcc44' : '#444460', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        root.add(this.add.text(x, y + 6, unlocked ? ch.name : '？？？', {
          fontSize: '12.5px', fill: unlocked ? '#ffffff' : '#444460', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        root.add(this.add.text(x, y + 24, unlocked ? ch.sub : '', {
          fontSize: '8.5px', fill: unlocked ? accent : '#444460', fontFamily: 'Arial',
        }).setOrigin(0.5));
        // v9.62 章节星级汇总：普通/精英分开统计（⭐ 星数，满星 = 关数 × 3）
        // v9.63 完美通关角标：普通/精英**全部完美**才显示 🛡️（右上角，避免星行加宽后与精英行重叠——
        // 118px 卡片容不下两条 64px 文本并排，v9.57 套装进度条压文案同族教训）
        const starMax = levels.length * 3;
        let normalStars = 0, eliteStars = 0, normalPerfect = 0, elitePerfect = 0;
        for (const l of levels) {
          normalStars += this.levelManager.save.stars[l.id] || 0;
          eliteStars += this.levelManager.save.stars[`${l.id}:elite`] || 0;
          if (this.levelManager.save.perfect?.[l.id]) normalPerfect++;
          if (this.levelManager.save.perfect?.[`${l.id}:elite`]) elitePerfect++;
        }
        if (unlocked) {
          const showElite = this.levelManager.isEliteUnlocked();
          root.add(this.add.text(showElite ? x - 30 : x, y + 37, `⭐${normalStars}/${starMax}`, {
            fontSize: '9.5px', fill: '#ffcc44', fontFamily: 'Arial',
          }).setOrigin(0.5));
          if (showElite) {
            root.add(this.add.text(x + 30, y + 37, `💀${eliteStars}/${starMax}`, {
              fontSize: '9.5px', fill: '#ff8855', fontFamily: 'Arial',
            }).setOrigin(0.5));
          }
          // 右上角完美徽标（避开中央 📖 图标 x±10）：普通全完美 y-46；精英全完美在其下 y-31
          if (normalPerfect === levels.length && levels.length > 0) {
            root.add(this.add.text(x + 44, y - 46, '🛡️', { fontSize: '11px' }).setOrigin(0.5));
          }
          if (showElite && elitePerfect === levels.length && levels.length > 0) {
            root.add(this.add.text(x + 44, y - 31, '💀🛡️', { fontSize: '9px' }).setOrigin(0.5));
          }
        }
        root.add(this.add.text(x, y + cardH / 2 - 16, unlocked ? `${cleared}/${levels.length} 关` : '未解锁', {
          fontSize: '9.5px', fill: unlocked ? '#aabbcc' : '#383850', fontFamily: 'Arial',
        }).setOrigin(0.5));

        const zone = this.add.rectangle(x, y, cardW, cardH, 0xffffff, 0)
          .setInteractive({ useHandCursor: unlocked });
        root.add(zone);
        zone.on('pointerdown', () => {
          if (!unlocked) { this._flashLocked(x, y); return; }
          goto(ch.id);
        });
      });

      // 章节翻页箭头（v9.45：3 行卡片下方；卡片区 168~572）
      if (totalChPages > 1) {
        const py = 598;
        const mkArrow = (x, label, dir, enabled) => {
          const a = this.add.text(x, py, label, {
            fontSize: '26px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold',
          }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
          if (enabled) a.on('pointerdown', () => { this._chapterPage += dir; this._renderLevelSelect(eliteCfg); });
          root.add(a);
        };
        mkArrow(cx - 140, '◀', -1, this._chapterPage > 0);
        root.add(this.add.text(cx, py, `${this._chapterPage + 1} / ${totalChPages}`, {
          fontSize: '15px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5));
        mkArrow(cx + 140, '▶', 1, this._chapterPage < totalChPages - 1);
      }

      // ===== v9.29 无尽模式入口（章节视图底部，通灰 S1-20 解锁） =====
      this._renderEndlessEntry(root, cx);
      return;
    }

    // ===== 视图 B：章内小关（每章 10 关，每页 6 关 · 2 列 × 3 行，滑动/箭头翻页） =====
    const ch = cm.byId(this._chapterIdx);
    // name 以 getLevelList 为准（v9.26 每关独立名）；此前 name: lv.name 用 levels.json 旧值覆盖回了"防线"
    const levels = cm.levelsOf(ch.id).map(lv => ({
      ...this.levelManager.getLevelList().find(x => x.id === lv.id), // 带 unlocked/stars/name/hasBoss
      brief: lv.brief,
    }));
    const accent = ch.bg.sky[2];
    const PER_PAGE = MenuScene.LEVELS_PER_PAGE;
    const totalPages = Math.ceil(levels.length / PER_PAGE);
    this._page = Math.max(0, Math.min(this._page, totalPages - 1));

    // 返回章节
    const back = this.add.text(46, 148, '◀ 章节', {
      fontSize: '15px', fill: '#88aacc', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5).setInteractive({ useHandCursor: true });
    back.on('pointerdown', () => goto(null));
    root.add(back);

    root.add(this.add.text(cx, 148, `第 ${ch.id} 章 · ${ch.name}`, {
      fontSize: '16px', fill: accent, fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0.5));

    // 精英难度开关（解锁后显示，章内视图右上角）
    if (this.levelManager.isEliteUnlocked()) {
      this.eliteBtn = this.add.rectangle(cx + 205, 148, 88, 26, this.eliteMode ? 0xaa4411 : 0x553322)
        .setInteractive({ useHandCursor: true });
      root.add(this.eliteBtn);
      this.eliteText = this.add.text(cx + 205, 148, `💀精英:${this.eliteMode ? '开' : '关'}`, {
        fontSize: '11px', fill: '#ff9955', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5);
      root.add(this.eliteText);
      this.eliteBtn.on('pointerdown', () => {
        this.eliteMode = !this.eliteMode;
        this.eliteText.setText(`💀精英:${this.eliteMode ? '开' : '关'}`);
        this.eliteBtn.setFillStyle(this.eliteMode ? 0xaa4411 : 0x553322);
        // v9.58：精英模式下普通未通关的关会变锁定态 + 掉落预览 +1 阶，开关切换必须重绘卡片
        this._renderLevelSelect(this.levelManager.isEliteUnlocked() ? this.levelManager.elite : null);
      });
    }

    // 本页关卡卡片（2 列 × 3 行；卡片窄版 460→224 宽由 _buildLevelCardInto 内部处理，此处布局）
    const pageLevels = levels.slice(this._page * PER_PAGE, (this._page + 1) * PER_PAGE);
    const colX = [cx - 117, cx + 117]; // 两列中心（卡宽 224）
    pageLevels.forEach((lv, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      this._buildLevelCardInto(root, colX[col], 225 + row * 100, lv);
    });

    // 翻页箭头 + 页码 + 滑动手势
    if (totalPages > 1) {
      const py = 660;
      const mkArrow = (x, label, dir, enabled) => {
        const a = this.add.text(x, py, label, {
          fontSize: '26px', fill: enabled ? '#ffcc44' : '#334', fontFamily: 'Arial', fontStyle: 'bold',
        }).setOrigin(0.5).setInteractive({ useHandCursor: enabled });
        if (enabled) a.on('pointerdown', () => { this._page += dir; this._renderLevelSelect(eliteCfg); });
        root.add(a);
      };
      mkArrow(cx - 140, '◀', -1, this._page > 0);
      root.add(this.add.text(cx, py, `${this._page + 1} / ${totalPages}`, {
        fontSize: '15px', fill: '#aabbcc', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(0.5));
      mkArrow(cx + 140, '▶', 1, this._page < totalPages - 1);

      // 滑动手势挂在 root 最底层透明区（命中优先级低于卡片：卡片后注册先命中）
      const swipe = this.add.rectangle(cx, 400, width, 520, 0xffffff, 0)
        .setInteractive({ useHandCursor: false });
      let startX = null;
      swipe.on('pointerdown', (p) => { startX = p.x; });
      swipe.on('pointerup', (p) => {
        if (startX === null) return;
        const dx = p.x - startX;
        if (dx <= -60 && this._page < totalPages - 1) { this._page++; this._renderLevelSelect(eliteCfg); }
        else if (dx >= 60 && this._page > 0) { this._page--; this._renderLevelSelect(eliteCfg); }
        startX = null;
      });
      root.addAt(swipe, 0); // 底层：卡片 zone 在其后注册，命中测试优先
      this.children.bringToTop(root);
    }
  }

  /** 无尽模式入口卡：章节视图底部。未解锁灰显 + 锁 + 解锁条件；已解锁显示历史最高 */
  _renderEndlessEntry(root, cx) {
    const unlocked = EndlessComposer.isUnlocked(this.levelManager.save.cleared || {});
    const best = EndlessComposer.getRecord(this.globalUpgrades.save);
    const y = 668, W = 460, H = 64; // v9.45：章节区扩到 3 行后下移（原 440）
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.4); g.fillRoundedRect(cx - W / 2 + 3, y - H / 2 + 4, W, H, 12);
    g.fillStyle(unlocked ? 0x3a1d22 : 0x1a1a26, 0.97); g.fillRoundedRect(cx - W / 2, y - H / 2, W, H, 12);
    g.lineStyle(2.5, unlocked ? 0xff6633 : 0x2a2a3c, 1); g.strokeRoundedRect(cx - W / 2, y - H / 2, W, H, 12);
    root.add(g);
    root.add(this.add.text(cx - W / 2 + 22, y, unlocked ? '♾️' : '🔒', { fontSize: '28px' }).setOrigin(0.5));
    root.add(this.add.text(cx - W / 2 + 52, y - 12, unlocked ? '无尽模式 · 荣誉挑战' : '无尽模式', {
      fontSize: '17px', fill: unlocked ? '#ff8844' : '#444460', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    root.add(this.add.text(cx - W / 2 + 52, y + 14, unlocked
      ? (best > 0 ? `历史最高第 ${best} 波 · 不发装备材料 · 里程碑一次性奖励` : '没有终点 · 每 10 波一个 BOSS · 不发装备材料')
      : `通关第 2 章（${ENDLESS_CONFIG.unlockAfter}）解锁`, {
      fontSize: '11px', fill: unlocked ? '#dddddd' : '#444460', fontFamily: 'Arial',
    }).setOrigin(0, 0.5));
    if (unlocked) {
      root.add(this.add.text(cx + W / 2 - 20, y, '▶ 挑战', {
        fontSize: '14px', fill: '#ffdd66', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(1, 0.5));
    }
    const zone = this.add.rectangle(cx, y, W, H, 0xffffff, 0).setInteractive({ useHandCursor: unlocked });
    root.add(zone);
    zone.on('pointerdown', () => {
      if (!unlocked) { this._flashLocked(cx, y + 30); return; }
      this.registry.set('endlessMode', true);
      this.registry.set('eliteMode', false);
      this.registry.set('playerSlot', this.playerSlot || 1);
      this.registry.set('playerId', this.playerId || 'player1');
      this.registry.set('levelProgress', this.levelManager?.save || null);
      this.registry.set('globalSave', this.globalUpgrades.save);
      this.scene.start('GameScene');
    });
  }

  /** 关卡卡片（窄版 224 宽，2 列布局；挂进指定容器，翻页统一清理） */
  _buildLevelCardInto(root, cx, y, lv) {
    const locked = !lv.unlocked;
    // v9.58：精英模式下，普通未通关的关不可打（引擎 canPlayElite 同口径）；卡片显示锁定态
    const eliteLocked = !locked && this.eliteMode && !this.levelManager.canPlayElite(lv.id);
    const W = 224, H = 88;
    const cardG = this.add.graphics();
    const drawCard = (fill, border) => {
      cardG.clear();
      cardG.fillStyle(0x000000, 0.35);
      cardG.fillRoundedRect(cx - W / 2, y - H / 2 + 3, W, H, 10);
      cardG.fillStyle(fill, 0.95);
      cardG.fillRoundedRect(cx - W / 2, y - H / 2, W, H, 10);
      cardG.lineStyle(2, border, 0.95);
      cardG.strokeRoundedRect(cx - W / 2, y - H / 2, W, H, 10);
      cardG.fillStyle(0xffffff, 0.08);
      cardG.fillRoundedRect(cx - W / 2 + 2, y - H / 2 + 2, W - 4, 24, { tl: 10, tr: 10, bl: 0, br: 0 });
    };
    drawCard(locked ? 0x181826 : eliteLocked ? 0x1a1420 : 0x1d2c45, locked ? 0x2a2a3c : eliteLocked ? 0x5a3a3a : 0x3d6a9a);
    root.add(cardG);
    const card = this.add.rectangle(cx, y, W, H, 0xffffff, 0)
      .setInteractive({ useHandCursor: !locked && !eliteLocked });
    root.add(card);

    // 关卡号：章内序号（1~10）。旧实现取 id 后半段（S1-31 → "31"），在 S 大区边界会错位
    // （第 6 章碰巧是 S2-01~10 看着对，第 4/5 章显示 31~50）。章节按 _stage 划分后应按章内序号
    const stage = LevelManager.stageForLevelId(lv.id);
    const shortId = String(ChapterManager.shortIdOfLevel(lv.id)).padStart(2, '0');
    root.add(this.add.text(cx - W / 2 + 12, y - 20, shortId, {
      fontSize: '19px', fill: (locked || eliteLocked) ? '#444460' : '#ffcc44', fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    // 名称（v9.26 每关独立名）+ BOSS 标记
    const isBoss = !!lv.hasBoss;
    root.add(this.add.text(cx - W / 2 + 12, y + 2, locked ? '？？？' : `${isBoss && !locked ? '☠️ ' : ''}${lv.name}`, {
      fontSize: '12px', fill: locked ? '#444460' : (eliteLocked ? '#776660' : (isBoss ? '#ff8866' : '#ffffff')), fontFamily: 'Arial', fontStyle: 'bold',
    }).setOrigin(0, 0.5));
    // v9.58：副标题带掉落品阶（精英 +eliteTierBonus 并标"精英"）；精英未达门槛的关显示准入提示
    const tierInfo = this._tierPreview(lv, stage);
    const sub = locked
      ? '通关上一关解锁'
      : (eliteLocked ? '💀精英：需先通关普通' : `第${stage}关 · ${lv.waves}波 x${lv.difficulty}${tierInfo}`);
    root.add(this.add.text(cx - W / 2 + 12, y + 22, sub, {
      fontSize: '9.5px', fill: locked ? '#383850' : (eliteLocked ? '#aa6655' : '#8888aa'), fontFamily: 'Arial',
    }).setOrigin(0, 0.5));
    // BOSS 卡片描边高亮
    if (isBoss) cardG.lineStyle(2, 0xff5533, 0.9).strokeRoundedRect(cx - W / 2, y - H / 2, W, H, 10);
    // 星级 + 精英标记（右上）：普通星恒显；精英星已解锁且通关过才显示（两行并排，v9.62）
    // v9.63 完美通关 🛡️：普通/精英各自独立记录，缀在对应星行左端（普通/精英各自独立成就）
    const starTxt = '⭐'.repeat(lv.stars) + '☆'.repeat(Math.max(0, 3 - lv.stars));
    const perfectP = !!this.levelManager.save.perfect?.[lv.id];
    const perfectE = !!this.levelManager.save.perfect?.[`${lv.id}:elite`];
    const eliteStars = this.levelManager.save.stars[`${lv.id}:elite`] || 0;
    const showEliteStars = !locked && this.levelManager.isEliteUnlocked() && !this.eliteMode && this.levelManager.save.cleared[`${lv.id}:elite`];
    root.add(this.add.text(cx + W / 2 - 10, y - 20, locked ? '' : (perfectP ? '🛡️' : '') + starTxt, { fontSize: '12px' }).setOrigin(1, 0.5));
    if (showEliteStars) {
      const eliteTxt = (perfectE ? '🛡️' : '') + '💀' + '⭐'.repeat(eliteStars) + '☆'.repeat(Math.max(0, 3 - eliteStars));
      root.add(this.add.text(cx + W / 2 - 10, y + 2, eliteTxt, {
        fontSize: '10px', fill: '#ff8855', fontFamily: 'Arial',
      }).setOrigin(1, 0.5));
    } else if (!locked && this.levelManager.save.cleared[`${lv.id}:elite`]) {
      root.add(this.add.text(cx + W / 2 - 10, y + 2, '💀✓', {
        fontSize: '10px', fill: '#ff8855', fontFamily: 'Arial', fontStyle: 'bold',
      }).setOrigin(1, 0.5));
    }

    if (!locked && !eliteLocked) {
      card.on('pointerover', () => drawCard(0x24385c, 0x55a0e0));
      card.on('pointerout', () => drawCard(0x1d2c45, 0x3d6a9a));
      card.on('pointerdown', () => {
        this.registry.set('selectedLevel', lv.id);
        this.registry.set('endlessMode', false); // v9.29：清除无尽标记（曾进过无尽再选剧情关）
        this.registry.set('eliteMode', this.eliteMode);
        this.registry.set('playerSlot', this.playerSlot || 1);
        this.registry.set('playerId', this.playerId || 'player1');
        this.registry.set('levelProgress', this.levelManager?.save || null);
        this.registry.set('globalSave', this.globalUpgrades.save);
        this.scene.start('GameScene');
      });
    } else if (eliteLocked) {
      card.setInteractive({ useHandCursor: false });
      card.on('pointerdown', () => this._flashLocked(cx, y, '💀 精英需先通关本关（普通难度）'));
    }
  }

  /**
   * 掉落品阶预览文案（v9.58）：与 GameState._dropTier 同源——LevelManager.dropTierForStage。
   * @returns {string} 形如 ' · 📦2阶' / ' · 📦3阶(精英)'
   */
  _tierPreview(lv, stage) {
    const tier = LevelManager.dropTierForStage(stage, { elite: this.eliteMode });
    return this.eliteMode ? ` · 📦${tier}阶(精英)` : ` · 📦${tier}阶`;
  }

  _flashLocked(x, y, msg) {
    const t = this.add.text(x, y + 95, msg || '🔒 通关前置章节解锁', {
      fontSize: '12px', fill: '#ff6666', fontFamily: 'Arial', fontStyle: 'bold',
      backgroundColor: '#000000cc', padding: { x: 10, y: 5 },
    }).setOrigin(0.5).setDepth(400);
    this.tweens.add({ targets: t, alpha: 0, delay: 900, duration: 300, onComplete: () => t.destroy() });
  }
}
