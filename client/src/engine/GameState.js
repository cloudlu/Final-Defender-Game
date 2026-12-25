import { Enemy } from './Enemy.js';
import { WaveManager } from './WaveManager.js';
import { Player } from './Player.js';
import { EquipmentManager } from './EquipmentManager.js';
import { ModifierPipeline } from './ModifierPipeline.js';
import { XpOrbSystem } from './XpOrbSystem.js';
import { GroundZoneSystem } from './GroundZoneSystem.js';
import { BossManager } from './BossManager.js';
import { LevelManager } from './LevelManager.js';
import { MERC_COLORS } from './MercenarySystem.js';
import { SLOT_ORDER, DROP_QUALITY_MAP } from './EquipmentForgeSystem.js';
import { SeededRNG } from './SeededRNG.js';
import { distanceCells, GRID } from './GridConstants.js';
import { STAT_NAMES } from '../data/statNames.js';

let nextProjectileId = 1;

/**
 * v9.47：把装备 special 聚合并入宝石 specials（同一乘区相加；概率型取 max）。
 * base 为空（无宝石系统）时以装备为准。不修改入参——宝石对象由 GemSystem 每次新建，装备对象同理。
 */
function _mergeEquipSpecials(base, eq) {
  if (!eq) return base || null;
  const out = base ? { ...base, elements: { ...(base.elements || {}) }, skillDmg: { ...(base.skillDmg || {}) } } : { elements: {}, skillDmg: {} };
  for (const k of ['instantKill', 'teleport']) out[k] = Math.max(out[k] || 0, eq[k] || 0);
  for (const k of ['gunDamage', 'debuffTargetDamage', 'highHpTargetDamage']) out[k] = (out[k] || 0) + (eq[k] || 0);
  for (const [el, v] of Object.entries(eq.elements || {})) out.elements[el] = (out.elements[el] || 0) + v;
  // v9.57 套装 6 件档系列专属：宝石侧没有同类，直接引用（装备 specials 每次 getSpecials 新建，无共享风险）
  if (eq.setSix) out.setSix = eq.setSix;
  return out;
}

export class GameState {
  constructor(enemyConfigs, balanceConfig, equipmentData = [], levelRuntime = null, { globalUpgrades = null, forgeSystem = null, equippedMap = null, bossConfig = null, vipSystem = null, mercenarySystem = null, gemSystem = null, rngSeed = Date.now(), composer = null, rewardPolicy = null } = {}) {
    this.rng = new SeededRNG(rngSeed);
    this.wallRow = GRID.ROWS; // 城墙线：敌人越过 row 12 即漏怪

    this.enemyConfigs = enemyConfigs;
    this.balance = balanceConfig;
    this.levelRuntime = levelRuntime;
    this.composer = composer;     // v9.29 EndlessComposer（无尽模式，可空）
    /**
     * 奖励策略（v9.52）：'full'（剧情，默认）| 'honor'（无尽荣誉制：不发装备/宝石/BOSS 金钻）。
     * 缺省按 composer 推断（传 composer 即 honor），显式传入优先——测试可对剧情档强制 honor 或反向。
     * 引擎只管"局内掉落"；材料掉落/败局金币等全局结算在 GameScene 按同一策略关闭。
     */
    this.rewardPolicy = rewardPolicy || (composer ? 'honor' : 'full');
    this.isHonor = this.rewardPolicy === 'honor';
    this.globalUpgrades = globalUpgrades; // GlobalUpgradeSystem 实例（可空）
    this.forgeSystem = forgeSystem;       // EquipmentForgeSystem 实例（可空）
    this.equippedMap = equippedMap;       // { slot: uid }（可空）
    this.mercenarySystem = mercenarySystem; // MercenarySystem 实例（v4.4 起替代宠物系统）
    this._mercTimers = [0, 0];
    this.bossConfig = bossConfig;         // boss.json.bosses（可空）
    this.bossManager = new BossManager();
    this.vipSystem = vipSystem;           // VipSystem 实例（可空，§13.4 金币加成走管线封顶）
    this.playerSilenceTimer = 0;          // roar 击晕玩家技能
    this._roarPendings = [];              // [{delay, silenceSeconds}]
    this.wallHpBonusFlat = 0;             // v9.39 装备/宝石 wallHp 词条（add 型，格数）——构造器末尾 _recalcWallHpMax 填
    const wallBonus = globalUpgrades ? globalUpgrades.getWallHpBonus() : 0;
    this._globalWallBonus = wallBonus;
    this.wallHpMax = (levelRuntime?.wallHp ?? balanceConfig.startingLives) + wallBonus;
    // 无尽模式：WaveManager 只接 composer（level=null），levelRuntime 仅作壳供简报/墙血使用
    this.waveManager = new WaveManager(balanceConfig, enemyConfigs, composer ? null : levelRuntime, composer);
    this.equipmentManager = new EquipmentManager(equipmentData);

    this.player = new Player();
    this.modifiers = new ModifierPipeline(balanceConfig.modifierCap, balanceConfig.modifierCapKeep); // v9.35：keep=旧 cap 区间内原样
    this.xpOrbs = new XpOrbSystem(this.player);
    this.groundZones = new GroundZoneSystem();
    this.gemSystem = gemSystem;           // GemSystem 实例（可空，v4.9）
    // v9.39：wallHp 词条（装备 wallhp / 宝石 wallhp）此前零效果——wallHpMax 在 gemSystem 赋值前就算完了。
    // 现在所有子系统就位后重算；lives 同步抬到新上限（只加不减，不吞已有血量）
    this._recalcWallHpMax(true);
    this.gold = balanceConfig.startingGold;
    this.lives = this.wallHpMax;
    this.score = 0;

    this.enemies = [];
    this.projectiles = [];
    this.gameOver = false;
    this.events = [];
    this.pendingItem = null;
    this.pendingLoot = []; // 本局拾取的装备（拾取即入仓，此列表仅供结算页展示快捷操作）

    this.speed = 1;
    this.paused = false;
    this.invulnTimer = 0; // 复活无敌

    // 枪械弹匣（原版：弹夹默认 30 发）
    this.magazineSize = 30;
    this.ammo = 30;
    this.reloadTime = 1.0;
    this.reloadTimer = 0;
    this._reloading = false;

    this.leakedThisWave = 0;
    this.killedThisWave = 0;
    // v9.11 BOSS 远程弹与环境效果
    this._enemyShots = [];
    this.arena = null;

    // 自动出波：首波 3 秒，波间 5 秒
    this.autoWave = balanceConfig.autoWave || { firstWaveDelay: 3, interWaveDelay: 5 };
    this.waveCountdown = this.autoWave.firstWaveDelay;
    // v9.52 跳关计时的字段在构造器就定义（startWave 会重置）：HUD/实机脚本在首波倒计时期间就会读，
    // 不能依赖"一定先 startWave"——undefined.toFixed / undefined > 0 这类只在特定时序炸
    this.waveElapsed = 0;
    this._waveClockStarted = false;
    this.leakedThisWave = 0;
    this.killedThisWave = 0;
    this.pendingSkip = null;
  }

  startWave() {
    if (this.waveManager.waveActive) return null;
    this.waveCountdown = 0;
    this.leakedThisWave = 0;
    this.killedThisWave = 0;
    this.waveElapsed = 0; // v9.52 无尽跳关计时：本波用时（真实秒，倍速不放大）
    this._waveClockStarted = false; // 从第一只怪出场才开始计时——出怪节奏是系统定的，不该算玩家的
    this.pendingSkip = null;
    return this.waveManager.startWave(this.rng);
  }

  /**
   * v9.52 无尽快速跳关：按刚打完那波的用时算跳过数，直接推进波数计数。
   * 在 waveComplete 返回后由 GameScene 调用（先结算本波奖励/飘字，再跳）。
   * 返回 { skip, nextWave, clamped } 或 null（剧情模式 / 不跳）。
   * 升级三选一不受影响：pendingLevelUp 由经验球驱动，打断战斗照常弹卡。
   */
  applyWaveSkip() {
    if (!this.composer || !this.pendingSkip) return null;
    const r = this.pendingSkip;
    this.pendingSkip = null;
    this.waveManager.skipWaves(r.skip);
    return r;
  }

  /**
   * 施放技能。target 为落点（网格坐标）：
   * - projectile: 英雄向落点发射弹道（无敌人也可发射，落点爆炸）
   * - aoe: 以落点为中心的范围打击
   * - chain: 从落点最近的敌人开始链式跳跃
   * 自动射击仍走 useSkill('attack') 无落点 → 追踪最近敌人。
   */
  useSkill(skillId, targetCol = null, targetRow = null) {
    const hasTarget = targetCol !== null && targetRow !== null;
    const result = this.player.useSkill(skillId, hasTarget ? targetCol : this.player.x, hasTarget ? targetRow : this.player.y);
    if (!result) return null;
    const affected = [];
    const skill = this.player.skills.find(s => s.id === skillId);
    const stats = this.getResolvedStats(); // 先结算面板（刷新 gemSpecials，供下方 cdReduce/empField 读取）
    // v9.57 套装 6 件档（寒霜/雷霆/狂风）按元素加成控制效果——effect 需要知道来自哪个元素。
    // 浅拷贝一次打 _element 标记（不改技能表对象），_applyEffect 读它
    if (result.effect && skill?.element) result.effect = { ...result.effect, _element: skill.element };
    // v9.39 技能冷却词条（宝石 helm_cd/shoes_cd，cdReduce）：技能 CD -v%（此前有评分无效果）。
    // 与 empField 的 ×(1+cdMult) 叠乘；总 CD 下限 50%（与技能强化卡 cdMul 同一下限，防叠到 0）
    // v9.57：聚能 6 件档 setElementCd[element] 同通道、同下限（元素限定，不与宝石全局 cdReduce 混）
    const setElementCd = skill?.element ? (this.gemSpecials?.setSix?.setElementCd?.[skill.element] || 0) : 0;
    const cdReduce = skillId === 'attack' ? 0 : Math.min(50, (this.gemSpecials?.cdReduce || 0) + setElementCd);
    if (cdReduce > 0 && result.cooldownActual) {
      const reduced = Math.round(Math.max(skill.cooldown * 0.5, result.cooldownActual * (1 - Math.min(0.5, cdReduce / 100))) * 100) / 100;
      skill.currentCooldown = reduced;
      result.cooldownActual = reduced;
    }
    // v9.11 empField 环境效果：技能冷却 ×(1+cdMult)
    if (this.arena?.type === 'empField' && result.cooldownActual) {
      const boosted = Math.round(result.cooldownActual * (1 + (this.arena.cdMult || 0.3)) * 100) / 100;
      skill.currentCooldown = boosted;
      result.cooldownActual = boosted;
    }
    const tx = hasTarget ? targetCol : this.player.x;
    const ty = hasTarget ? targetRow : this.player.y;

    if (result.type === 'projectile') {
      // 弹道技（温压弹/干冰弹）：落点飞行+爆炸；干冰弹冻结效果由 effect 携带
      if (hasTarget) {
        this._createProjectile(skillId, this.player.x, this.player.y, tx, ty, {
          damage: this._rollDamage(stats, skill.damage), aoe: skill.aoe || 0, effect: skill.effect || null, element: skill.element || null,
          targetEnemy: null, color: this._getSkillColor(skillId),
          size: skillId === 'thermobaric' ? 5 : 3, speed: skillId === 'thermobaric' ? 14 : 20,
        });
      } else {
        // 自动射击路径：弹道技锁定最近敌人
        const targets = this.enemies.filter(e => e.isTargetable()).sort((a, b) => b.row - a.row);
        if (targets.length > 0) {
          const target = targets[0];
          this._createProjectile(skillId, this.player.x, this.player.y, target.col, target.row, {
            damage: this._rollDamage(stats, skill.damage), aoe: skill.aoe || 0, effect: skill.effect || null, element: skill.element || null,
            targetEnemy: target, color: this._getSkillColor(skillId),
            size: skillId === 'thermobaric' ? 5 : 3, speed: skillId === 'thermobaric' ? 14 : 20,
          });
        }
      }
    } else if (result.type === 'zone') {
      // 地面区域场：燃油弹（燃烧区）/ 冰暴（冻结场）/ 死亡爆炸等
      // 节点效果：thermobaric[热能燃爆]→灼烧翻倍；fuelbomb[点燃死亡留火区]→标记
      const hasThermalIgnite = result.milestones?.includes('thermalIgnite');
      this.groundZones.spawn({
        col: tx, row: ty, radius: result.aoe,
        duration: result.effect?.duration || 4,
        tickDamage: result.effect?.type === 'burn'
          ? (result.effect.damage || 5) * (hasThermalIgnite ? 2 : 1)
          : (stats.damage * (stats.attackMult ?? 1) * result.damage * 0.15), // 与 _rollDamage 同口径（result.damage 含技能强化卡）
        slowFactor: null, freezeOnEnter: result.effect?.type === 'freeze' ? (result.effect.duration || 1.5) : 0,
        color: this._getSkillColor(skillId),
        onDeathLeaveZone: result.milestones?.includes('igniteOnDeath') || false,
      });
      // 落地瞬间的一次性伤害
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (distanceCells(tx, ty, e.col, e.row) <= result.aoe) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'zoneEffect', skill: skillId, x: tx, y: ty, radius: result.aoe, color: this._getSkillColor(skillId) });
    } else if (result.type === 'pierceLine') {
      // 直线穿透（电磁穿刺/压缩气刃）：英雄到落点方向的整条线上敌人全吃伤害
      const dx = tx - this.player.x, dy = ty - this.player.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / len, uy = dy / len;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const vx = e.col - this.player.x, vy = e.row - this.player.y;
        const proj = vx * ux + vy * uy; // 在线上的投影长度
        if (proj < 0) continue;
        const perp = Math.abs(vx * uy - vy * ux); // 到线的垂距
        if (perp <= 0.7) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (result.effect) this._applyEffect(e, result.effect);
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'lineEffect', skill: skillId, x: this.player.x, y: this.player.y, ux, uy });
    } else if (result.type === 'cone') {
      // 扇形吹退（旋风加农）：英雄前方扇形内敌人受击退
      const dx = tx - this.player.x, dy = ty - this.player.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const dist = distanceCells(this.player.x, this.player.y, e.col, e.row);
        if (dist > result.range + result.aoe) continue;
        const dot = ((e.col - this.player.x) * dx + (e.row - this.player.y) * dy) / (len * dist || 1);
        if (dot > 0.4) { // 半张角约 66°
          const kbPower = result.effect?.power || 2.5;
          e.knockback(kbPower);
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'coneEffect', skill: skillId, x: this.player.x, y: this.player.y, tx, ty });
    } else if (result.type === 'guided') {
      // 制导（制导激光/制导电磁）：锁定全场最高 HP 敌人大额伤害
      const target = this.enemies.filter(e => e.isTargetable()).sort((a, b) => b.hp - a.hp)[0];
      if (target) {
        const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: target });
        const r = this._hitEnemy(target, damage, { element: skill.element, isCrit, skill: skillId });
        if (!r.missed) this.events.push({ type: 'hit', target, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
        if (result.effect && target.alive) this._applyEffect(target, result.effect);
        if (r.killed) this._onKill(target);
        this.events.push({ type: 'guidedEffect', skill: skillId, targetId: target.id, col: target.col, row: target.row });
      }
    } else if (result.type === 'sweep') {
      // 装甲车：沿 Y 轴竖列碾压（原版：直线无限穿透），命中该列所有敌人
      const col = tx;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (Math.abs(e.col - col) <= result.aoe) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, e.row, { enemy: e });
          const r = this._hitEnemy(e, damage, { isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (result.effect && this.rng.next() < 0.05) this._applyEffect(e, result.effect); // 原版 18 级 5% 概率眩晕
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'sweepEffect', skill: skillId, col, dir: 1 });
    } else if (result.type === 'airstrike') {
      // 空投轰炸：延迟 0.4s 落地的大范围爆炸（覆盖落点圈）
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (distanceCells(tx, ty, e.col, e.row) <= result.aoe) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'aoeImpact', x: tx, y: ty, radius: result.aoe, color: 0xffcc44, skill: skillId });
    } else if (result.type === 'beam') {
      // 镭射：贯穿落点所在整列（从英雄到屏幕顶部），命中路径上所有敌人
      const col = tx;
      let hitAny = false;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (Math.abs(e.col - col) <= 0.6) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (result.effect) this._applyEffect(e, result.effect);
          if (r.killed) this._onKill(e);
          hitAny = true;
        }
      }
      this.events.push({ type: 'beamEffect', skill: skillId, col, fromRow: this.player.y, toRow: -1 });
    } else if (result.type === 'drone') {
      // 无人机：轰炸距离落点最近的敌人（周期性自动施放的定点小爆炸）
      const anchor = this.enemies
        .filter(e => e.isTargetable())
        .sort((a, b) => distanceCells(tx, ty, a.col, a.row) - distanceCells(tx, ty, b.col, b.row))[0];
      const bx = anchor ? anchor.col : tx, by = anchor ? anchor.row : ty;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (distanceCells(bx, by, e.col, e.row) <= result.aoe) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: e });
          const r = this._hitEnemy(e, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: e, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          if (r.killed) this._onKill(e);
        }
      }
      this.events.push({ type: 'aoeImpact', x: bx, y: by, radius: result.aoe, color: this._getSkillColor(skillId), skill: skillId });
    } else if (result.type === 'aoe') {
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const dist = distanceCells(tx, ty, enemy.col, enemy.row);
        if (dist <= result.aoe) {
          const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy });
          const r = this._hitEnemy(enemy, damage, { element: skill.element, isCrit, skill: skillId });
          if (!r.missed) this.events.push({ type: 'hit', target: enemy, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
          affected.push({ enemy, killed: r.killed });
          if (result.effect) this._applyEffect(enemy, result.effect);
          if (r.killed) this._onKill(enemy);
        }
      }
      this.events.push({ type: 'skillEffect', skill: skillId, x: tx, y: ty, range: result.aoe });
    } else if (result.type === 'chain') {
      // 从落点附近最近的敌人起链；落点无敌人则空放（仍播特效）
      const anchor = this.enemies
        .filter(e => e.isTargetable())
        .sort((a, b) => distanceCells(tx, ty, a.col, a.row) - distanceCells(tx, ty, b.col, b.row))[0];
      let cx = tx, cy = ty;
      const hit = new Set();
      if (anchor) {
        // 锚点敌人吃满第一跳伤害
        const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy: anchor });
        const r = this._hitEnemy(anchor, damage, { element: skill.element, isCrit, skill: skillId });
        if (!r.missed) this.events.push({ type: 'hit', target: anchor, damage, applied: r.applied, isCrit, killed: r.killed, chain: true, chainFrom: { col: cx, row: cy }, skill: skillId });
        affected.push({ enemy: anchor, killed: r.killed });
        if (r.killed) this._onKill(anchor);
        cx = anchor.col; cy = anchor.row;
        hit.add(anchor.id);
      }
      const targets = this.enemies.filter(e => e.isTargetable()).sort((a, b) => a.row - b.row);
      let jumped = hit.size;
      for (let i = jumped; i < (skill.chain || 3) && i < targets.length; i++) {
        const enemy = targets.find(t => !hit.has(t.id));
        if (!enemy) break;
        hit.add(enemy.id);
        const { damage, isCrit } = this._rollDamageWithCrit(stats, skill.damage, ty, { element: skill.element, skillId, enemy });
        const r = this._hitEnemy(enemy, damage, { element: skill.element, isCrit, skill: skillId });
        if (!r.missed) this.events.push({ type: 'hit', target: enemy, damage, applied: r.applied, isCrit, killed: r.killed, chain: true, chainFrom: { col: cx, row: cy }, skill: skillId });
        affected.push({ enemy, killed: r.killed });
        if (r.killed) this._onKill(enemy);
        cx = enemy.col; cy = enemy.row;
      }
      this.events.push({ type: 'skillEffect', skill: skillId, x: cx, y: cy, chainTo: affected.map(a => ({ col: a.enemy.col, row: a.enemy.row })) });
    }
    return { result, affected };
  }

  /** Resolve base damage through the modifier pipeline with a crit roll.
   *  enemyRow 可选：距离系数；element/skillId 可选：宝石六系/技能专属增伤；
   *  enemy 可选：精英/首领增伤判定（v8.12 修复：旧版引用未定义 enemy 直接 ReferenceError）
   *  v9.39：此前只消费 6 项宝石词条；本轮把 22 个"有评分无效果"的死词条全部接线——
   *  对负面怪 / 对高血怪 / 残墙爆发 / 冻伤（在 Enemy.takeDamage 内乘）。 */
  _rollDamageWithCrit(stats, baseDamage, enemyRow = null, { element = null, skillId = null, enemy = null } = {}) {
    let dmg = stats.damage * (stats.attackMult ?? 1) * baseDamage; // attackMult=攻击力独立乘区（v9.20）
    if (enemyRow !== null) dmg *= this._distanceMultiplier(enemyRow);
    // 宝石：六系伤害 / 技能专属伤害（对齐原版词条乘区）
    const sp = this.gemSpecials;
    if (sp) {
      if (element && sp.elements?.[element]) dmg *= 1 + sp.elements[element] / 100;
      if (skillId && sp.skillDmg?.[skillId]) dmg *= 1 + sp.skillDmg[skillId] / 100;
      if (sp.explodeDamage && ['thermobaric', 'airstrike', 'grenade'].includes(skillId)) {
        dmg *= 1 + sp.explodeDamage / 100;
      }
      if (sp.eliteDamage && enemy && (enemy.isBoss || enemy.elite)) {
        dmg *= 1 + sp.eliteDamage / 100;
      }
      // ---- v9.39 新接线 ----
      // 对负面状态怪物伤害：减速/眩晕/冻结/持续伤害/冻伤/感电 任一活跃
      if (sp.debuffTargetDamage && enemy?.hasDebuff?.()) dmg *= 1 + sp.debuffTargetDamage / 100;
      // 对高血怪物伤害：当前血量 > 70%
      if (sp.highHpTargetDamage && enemy && enemy.hp / enemy.maxHp > 0.7) dmg *= 1 + sp.highHpTargetDamage / 100;
      // 残墙爆发：防线血量 < 30%
      if (sp.lowHpWallDamage && this.wallHpMax > 0 && this.lives / this.wallHpMax < 0.3) dmg *= 1 + sp.lowHpWallDamage / 100;
    }
    const isCrit = this.rng.next() < stats.critRate;
    if (isCrit) dmg *= stats.critDamage;
    return { damage: dmg, isCrit };
  }

  /** Resolve base damage without a separate crit roll (crit decided on projectile impact). */
  _rollDamage(stats, baseDamage) {
    return stats.damage * (stats.attackMult ?? 1) * baseDamage;
  }

  /**
   * Resolve all player stats through the modifier pipeline.
   * attackSpeed 约定：skills/equipment 配置里用负 mul_pct 表示"更快"（缩短间隔），此处换算为攻速倍率。
   */
  getResolvedStats() {
    const mods = this._collectAllMods();
    // v9.39：wallHp 词条（装备/宝石）同步到墙血上限（局内拾取装备/升级卡也可能带 wallHp）
    this._syncWallHp(mods);
    const baseDamage = 1, baseCritRate = 0.05, baseCritDamage = 1.25;
    const attackIntervalScale = this.modifiers.resolve(1, 'attackSpeed', mods); // <1 = faster
    const attackSpeed = attackIntervalScale > 0 ? 1 / attackIntervalScale : 1;
    // v9.20 攻击力接入战斗：baseAttack（装备底盘+部位强化+攻击力词条+宝石）此前从未被解析 →
    // 品阶/强化/攻击力词条全部零实战效果。现作为**独立乘区** attackMult = 1 + atk × toDamage，
    // 在 _rollDamage 处与 damage 相乘——不并入 damage 的 add 乘区（damage cap=3.0 会把攻击力砍没）。
    // 系数 0.002（balance.attackPower.toDamage）：满氪 ~760 攻 → ×2.5，平民 ~110 攻 → ×1.2。
    // 相对优势约 2 倍；naive 加法底盘 (20+atk) 会给满氪 ×69（BOSS 0.3s 秒杀）——已否决。
    const attackPower = this.modifiers.resolve(0, 'baseAttack', mods);
    const atkToDamage = this.balance?.attackPower?.toDamage ?? 0.002;
    // v9.35 暴击率复合收益递减（对齐原版，设计文档 §3.1）：
    //   critRate = base + (1-base) × Σ附加，渐近 100%，cap 95%。旧硬上限 75% 让亮亮 22.6% 暴击词条归零。
    //   附加 = 所有 critRate modifier 的 add 之和（mul_pct 极少，按 base 计入附加）
    const crit = this.getCritRate(mods);
    return {
      damage: this.modifiers.resolve(baseDamage, 'damage', mods),
      attackMult: 1 + attackPower * atkToDamage, // 攻击力独立乘区（不受 damage cap）
      attackSpeed,
      range: this.modifiers.resolve(0, 'range', mods),
      critRate: crit.rate,
      // 原版暴击伤害成长曲线（玩家等级分段递增），基础倍率 125%
      critDamage: this.modifiers.resolve(baseCritDamage + this._critDamageGrowth(), 'critDamage', mods),
      goldBonus: this.modifiers.resolve(1, 'goldBonus', mods),
      attackPower, // 面板用：已结算的攻击力
      critBonus: crit.bonus, // 面板用：暴击附加总和（边际收益提示）
    };
  }

  /**
   * 暴击率复合算法（v9.35）：rate = base + (1-base) × bonus，再 cap 95%。
   * bonus = Σ add（mul_pct 按 base 折算计入）。永不丢词条：bonus 越大边际越小但恒为正。
   * @returns {{ rate: number, bonus: number }}
   */
  getCritRate(mods = null) {
    const BASE = 0.05;
    const m = mods || this._collectAllMods();
    let bonus = 0;
    for (const x of m) {
      if (x.stat !== 'critRate') continue;
      if (x.type === 'add') bonus += x.value;
      else if (x.type === 'mul_pct') bonus += BASE * x.value;
    }
    const cap = this.modifiers.caps?.critRate ?? 0.95;
    const rate = Math.min(cap, BASE + (1 - BASE) * Math.max(0, bonus));
    return { rate: Math.round(rate * 10000) / 10000, bonus };
  }

  /**
   * 收集全部 modifier（v9.39 统一入口：getResolvedStats / getCritRate / getBonusBreakdown 同源）。
   * 副作用：刷新 this.gemSpecials（宝石特殊词条缓存，战斗事件消费）。
   * 含佣兵被动攻击（baseAttack add，1:1，走 attackMult 独立乘区——v9.36 解耦：
   * 旧实现映射成 damage add(mercAtk/10)，一个满星佣兵就能把 damage 顶穿 keep）。
   */
  _collectAllMods() {
    const mods = [
      ...this.equipmentManager.getAllModifiers(),
      ...(this.forgeSystem ? this.forgeSystem.getEquippedModifiers(this.equippedMap || {}) : []),
      ...(this.player.pendingStatMods || []),
      ...(this.globalUpgrades ? this.globalUpgrades.getAllModifiers() : []),
    ];
    // 宝石：通用词条进管线；特殊词条缓存供战斗事件消费
    const gemSp = this.gemSystem ? this.gemSystem.getAllModifiers() : null;
    if (gemSp) {
      mods.push(...gemSp.mods);
      this.gemSpecials = gemSp.specials;
    } else {
      this.gemSpecials = null;
    }
    // v9.47：装备 special 词条（六系元素/枪械/对负面/对高血）并入同一 specials——
    // 此前 getSpecials() 从未被消费，合出的高品装备这类词条零效果（"合成不生效"根因之一）
    if (this.forgeSystem) {
      const eqSp = this.forgeSystem.getSpecials(this.equippedMap || {});
      this.gemSpecials = _mergeEquipSpecials(this.gemSpecials, eqSp);
    }
    if (this.mercenarySystem) {
      const mercAtk = this.mercenarySystem.getTotalPassiveAttack();
      if (mercAtk > 0) {
        mods.push({ id: 'merc_passive_atk', source: 'mercenary', stat: 'baseAttack', type: 'add', value: mercAtk });
      }
    }
    return mods;
  }

  /**
   * v9.39 墙血上限同步：wallHp 词条（装备 wallhp / 宝石 wallhp，add 型格数）此前零效果——
   * 构造器里 wallHpMax 在 gemSystem 赋值前就算完了。现在每次结算面板时同步，
   * 上限抬升时 lives 同步抬（只加不减，不吞已有血量）。
   * 词条文案"城墙血量 +v（并减伤 v/100%）"：减伤部分见 _wallDamageAfterReduce。
   *
   * v9.77 墙血封顶（修复"墙打不穿"）：旧词条数值（装备单条 150~600 / 宝石至 1400）与基础
   * 墙血（20~45）差 50 倍——roll 到 3 条即从第 1 关免死到第 200 关（萌萌 1381 词条 → 墙
   * 1408 = 关卡设计值 52 倍，全漏怪 9s+ 才破）。两层修正：
   *  1. 源头：词条区间缩到 [10,30]（装备）/ [10,70]（宝石，v9.77 起）
   *  2. 运行时：总加成封顶 base × flatMult（balance.wallCap）——老档大词条在运行时被归一，
   *     存档不动（玩家已得词条不回档，但实战收益对齐新档）
   */
  _syncWallHp(mods) {
    const rawFlat = this.modifiers.resolve(0, 'wallHp', mods); // wallHp 无 cap 配置 → 原样求和
    const base = (this.levelRuntime?.wallHp ?? this.balance.startingLives) + this._globalWallBonus;
    const capCfg = this.balance.wallCap || {};
    const capMult = capCfg.flatMult ?? 4;
    // 封顶：加成 ≤ 基础墙血 × flatMult（6 条全 roll 满墙词条 ≈ 基础的 4~5 倍，漏小半波疼但死不了）
    const flat = Math.min(rawFlat, base * capMult);
    if (flat === this.wallHpBonusFlat) return;
    const delta = flat - this.wallHpBonusFlat;
    this.wallHpBonusFlat = flat;
    const newMax = base + flat;
    if (newMax > this.wallHpMax && this.lives > 0 && !this.gameOver) this.lives += newMax - this.wallHpMax;
    this.wallHpMax = newMax;
  }

  /** v9.39 构造器末尾：所有子系统就位后重算墙血上限（syncLives=true 时 lives 直接对齐上限） */
  _recalcWallHpMax(syncLives = false) {
    this.wallHpBonusFlat = 0;
    this._syncWallHp(this._collectAllMods());
    if (syncLives) this.lives = this.wallHpMax;
  }

  _createProjectile(skillId, fromCol, fromRow, toCol, toRow, opts) {
    // 方向速度弹（反弹球）：给 bouncesLeft 时按"方向+速率"飞行而非追点
    // v9.2：directionAngle（弧度）——纯角度定向（连射扇面弹），toCol/toRow 忽略
    const isDirectional = opts.bouncesLeft !== undefined || opts.directionAngle !== undefined;
    let dirX = 0, dirY = 0, speed = opts.speed || 18;
    if (opts.directionAngle !== undefined) {
      dirX = Math.cos(opts.directionAngle);
      dirY = Math.sin(opts.directionAngle);
    } else if (isDirectional) {
      const dx = toCol - fromCol, dy = toRow - fromRow;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      dirX = dx / len; dirY = dy / len;
    }
    // v9.39 至尊 allPierce（穿透+3）：所有玩家穿透技能弹（非佣兵弹）穿透 +3
    const allPierce = skillId !== 'merc' ? (this.gemSpecials?.allPierce || 0) : 0;
    const proj = {
      id: nextProjectileId++, skillId, col: fromCol, row: fromRow,
      targetCol: toCol, targetRow: toRow, targetEnemy: opts.targetEnemy,
      damage: opts.damage, aoe: opts.aoe || 0, effect: opts.effect || null, element: opts.element || null,
      color: opts.color || 0xffffff, size: opts.size || 3, speed,
      pierceLeft: (opts.pierce || 0) + allPierce, hitIds: new Set(), trail: [], alive: true,
      splitGen: opts.splitGen || 0,
      // 弹射球专用
      directional: isDirectional, dirX, dirY,
      // 角度弹（连射/分裂扇面）：无反弹、限时 lifespan；纯角度弹不再依赖 bouncesLeft
      bouncesLeft: opts.bouncesLeft ?? null, lifespan: opts.lifespan ?? (opts.directionAngle !== undefined ? 1.2 : null),
      angleBullet: opts.directionAngle !== undefined,
    };
    this.projectiles.push(proj);
    return proj; // v9.25：返回弹道引用（佣兵弹挂 mercId 供 UI 播专属音色）
  }

  _getSkillColor(id) {
    return {
      attack: 0xffffff, thermobaric: 0xff6600, fuelbomb: 0xff4400, empierce: 0xffff00,
      dryice: 0x66ddff, icestorm: 0x88eeff, cyclone: 0xaaffcc, airblade: 0xccffdd,
      ray: 0xff2266, guidedlaser: 0xff66aa, vehicle: 0xccaa66, airstrike: 0xffcc44,
      drone: 0x88ddff,
    }[id] || 0xffffff;
  }

  /**
   * v9.39 弹道统一伤害结算（算伤害 + 结算 + 事件）。
   * 此前弹道路径有 4 处各自"掷暴击→takeDamage→events"，全部绕过 _rollDamageWithCrit——
   * 宝石的六系/技能/精英/爆炸增伤对弹道类技能**一律不生效**，且秒杀/传送只走主弹路径。
   * 现统一：词条乘区 → 暴击 → _hitEnemy（闪避/秒杀/传送/质变）→ 事件 → onKill。
   * @param {number} pDamage 弹体伤害（创建时已含 stats.damage×attackMult）
   */
  _damageEnemy(enemy, pDamage, { skillId = null, element = null, enemyRow = null, isProc = false } = {}) {
    if (!enemy?.alive) return { damage: 0, isCrit: false, killed: false };
    if (!enemy.spawnDone) return { damage: 0, isCrit: false, killed: false, missed: true }; // v9.50 出场动画中不可被击中
    const stats = this.getResolvedStats();
    // 弹体伤害已含 stats 乘区；还原成技能基础值交给 _rollDamageWithCrit 重新吃词条乘区
    const base = pDamage / Math.max(1e-9, stats.damage * (stats.attackMult ?? 1));
    const { damage, isCrit } = this._rollDamageWithCrit(stats, base, enemyRow, { element, skillId, enemy });
    const r = this._hitEnemy(enemy, damage, { element, isCrit, skill: skillId, isProc });
    if (r.missed) return { damage: 0, isCrit: false, killed: false, missed: true };
    if (r.instantKill) {
      this.events.push({ type: 'hit', target: enemy, damage: enemy.maxHp, applied: enemy.maxHp, isCrit: false, killed: true, skill: skillId, instakill: true });
      this._onKill(enemy);
      return { damage: enemy.maxHp, isCrit: false, killed: true, instakill: true };
    }
    this.events.push({ type: 'hit', target: enemy, damage, applied: r.applied, isCrit, killed: r.killed, skill: skillId });
    if (r.killed) this._onKill(enemy);
    return { damage, isCrit, killed: r.killed, teleported: r.teleported };
  }

  /** v9.39 命中后质变触发：感电/冻伤/温压燃区/温压弹射/旋风燃爆/电磁穿刺燃烧/空轰炸感电/冰暴减CD（至尊专属词条） */
  _onHitProcs(enemy, { skillId, element, killed, isProc = false }) {
    if (killed || !enemy.alive) return;
    // gemSpecials 是 getResolvedStats 的副作用缓存；任何路径在首次结算前命中都要能拿到（否则质变静默丢失）
    if (!this.gemSpecials) this.getResolvedStats();
    const sp = this.gemSpecials;
    if (!sp) return;
    // 电磁穿刺燃烧：empierce 命中 → 燃烧 5 秒
    if (sp.empBurn && skillId === 'empierce') this._applyEffect(enemy, { type: 'burn', damage: 6, duration: 5 });
    // 冰系冻伤：ice 系技能命中 → 附 6 层冻伤（5 秒，每层受伤 +5%）
    if (sp.iceRank && element === 'ice') enemy.addFrost(6, 5);
    // 温压燃区：thermobaric 命中 → 落点 5 秒燃烧区域（由 GroundZoneSystem 结算）
    if (sp.thermBurnZone && skillId === 'thermobaric') {
      this.groundZones.spawn({ col: enemy.col, row: enemy.row, radius: 1.6, duration: 5, tickDamage: 8, tickInterval: 0.5 });
      this.events.push({ type: 'skillEffect', skill: 'thermBurnZone', x: enemy.col, y: enemy.row, range: 1.6 });
    }
    // 旋风燃爆：cyclone 命中燃烧目标 → 3 秒内每秒 4% 最大生命
    if (sp.cycloneBurn && skillId === 'cyclone' && enemy.dotEffects.some(d => d._burn)) {
      enemy.dotEffects.push({ damage: enemy.maxHp * 0.04, duration: 3, _pct: true });
      this.events.push({ type: 'skillEffect', skill: 'cycloneBurn', x: enemy.col, y: enemy.row });
    }
    // 空轰炸感电：电系技能命中 → 施加感电 5 秒（供 airstrikeShock 判定）
    if (sp.airstrikeShock && element === 'electric') enemy.shock(5);
    // 空投轰炸命中感电目标 → 追加 v% 生命上限伤害（BOSS 减半，防秒杀）
    if (sp.airstrikeShock && skillId === 'airstrike' && enemy.shocked) {
      const pctDmg = enemy.maxHp * sp.airstrikeShock / 100 * (enemy.isBoss ? 0.5 : 1);
      // v9.53k：质变附带伤害也走 _hitEnemy（统一 spawnDone/秒杀/传送/事件口径）
      const r2 = this._hitEnemy(enemy, pctDmg, { skill: 'airstrikeShock' });
      if (!r2.missed) {
        this.events.push({ type: 'hit', target: enemy, damage: pctDmg, applied: r2.applied ?? pctDmg, isCrit: false, killed: r2.killed, skill: 'airstrikeShock' });
        if (r2.killed) this._onKill(enemy);
      }
    }
    // 冰暴减冷却：icestorm 命中 → 本次 CD 减 80%（每波首次；empierce/dryice 的 cdReduce 走通用路径）
    if (sp.icestormCd && skillId === 'icestorm' && this._icestormCdWave !== this.waveManager?.currentWave) {
      this._icestormCdWave = this.waveManager?.currentWave;
      const sk = this.player.skills.find(s => s.id === 'icestorm');
      if (sk && sk.currentCooldown > 0) sk.currentCooldown = Math.round(sk.currentCooldown * (1 - sp.icestormCd / 100) * 100) / 100;
    }
    // 温压弹射：thermobaric 命中 → 向最近敌人弹射一颗强化温压弹（伤害 ×1.3；弹射弹自身不再弹射）
    if (sp.thermBounce && skillId === 'thermobaric' && !isProc) {
      const next = this.enemies
        .filter(e => e.alive && e !== enemy)
        .sort((a, b) => distanceCells(enemy.col, enemy.row, a.col, a.row) - distanceCells(enemy.col, enemy.row, b.col, b.row))[0];
      if (next) {
        const stats = this.getResolvedStats();
        const sk = this.player.skills.find(s => s.id === 'thermobaric');
        const child = this._createProjectile('thermobaric', enemy.col, enemy.row, next.col, next.row, {
          damage: stats.damage * (stats.attackMult ?? 1) * (sk?.damage || 38) * 1.3, aoe: 1.6,
          targetEnemy: next, color: 0xffaa33, size: 4, speed: 16,
        });
        child._isProc = true;
        this.events.push({ type: 'skillEffect', skill: 'thermBounce', x: enemy.col, y: enemy.row });
      }
    }
  }

  /** v9.39 至尊头选（extraPick）：进入关卡立即多选 1 次技能。每局 1 次；由 GameScene 在三选一选完后调用 */
  consumeExtraPick() {
    if (this._extraPickUsed) return false;
    this.getResolvedStats(); // 刷新 gemSpecials
    if (!(this.gemSpecials?.extraPick > 0)) return false;
    this._extraPickUsed = true;
    return true;
  }

  _applyEffect(enemy, effect) {
    // 狂暴巨人免疫控制（晕眩/减速/冻结）
    const isControl = ['stun', 'freeze', 'slow', 'knockback'].includes(effect.type);
    if (enemy.enraged && isControl) return;
    // 负面时间减免（胆小僵尸 -100%、巨食者 -50%）：控制/dot/burn 持续时间按比例缩短
    const negResist = enemy.negativeTimeResist || 0;
    if (effect.duration && negResist > 0) {
      const eff = { ...effect, duration: effect.duration * (1 - negResist) };
      if (eff.duration <= 0) return; // 完全免疫
      return this._applyEffect(enemy, eff);
    }
    // v9.39 负面延长（debuffExtend）：控制/燃烧/持续类负面状态持续时间 +v%（宝石 debuff_ext）
    const extend = this.gemSpecials?.debuffExtend || 0;
    const isNegative = isControl || effect.type === 'burn' || effect.type === 'dot';
    if (effect.duration && extend > 0 && isNegative) {
      effect = { ...effect, duration: effect.duration * (1 + extend / 100) };
    }
    // v9.57 套装 6 件档系列专属（effect._element 由 useSkill 打标；无标记的调用点不受影响）：
    //  寒霜 freezeAmp / 雷霆 stunAmp / 狂风 knockAmp → **只对该系列的元素**生效（寒霜不给风系冻结加成），
    //  否则"元素套"变成"通用控制套"，和 v9.56 之前的同构问题一样
    const six = this.gemSpecials?.setSix;
    if (six && effect._element) {
      const amp = (k, el) => (six[k] && effect._element === el ? six[k] / 100 : 0);
      let patched = null;
      const fz = amp('freezeAmp', 'ice');
      const st = amp('stunAmp', 'electric');
      const kb = amp('knockAmp', 'wind');
      if (effect.type === 'freeze' && fz) patched = { duration: effect.duration * (1 + fz) };
      else if (effect.type === 'stun' && st) patched = { duration: effect.duration * (1 + st) };
      else if (effect.type === 'knockback' && kb) patched = { power: (effect.power || 1.5) * (1 + kb) };
      if (patched) effect = { ...effect, ...patched };
    }
    if (effect.type === 'slow') { enemy.slowFactor = effect.factor; enemy.slowTimer = effect.duration; }
    else if (effect.type === 'dot' || effect.type === 'burn') {
      if (enemy.burnImmune && effect.type === 'burn') return; // 火焰僵尸/巨齿鲨：免疫燃烧
      // v9.57 烈焰 6 件档：灼烧 DoT 伤害 +50%（只对 burn，不对 dot；元素限定走 _element）
      const burnAmp = effect.type === 'burn' && effect._element === 'fire' ? (six?.burnAmp || 0) : 0;
      enemy.dotEffects.push({ damage: effect.damage * (1 + burnAmp / 100), duration: effect.duration, _burn: effect.type === 'burn' });
    }
    else if (effect.type === 'stun') {
      if (enemy.stunImmune) return; // 傀儡：免疫眩晕
      enemy.stunTimer = Math.max(enemy.stunTimer, effect.duration);
    }
    else if (effect.type === 'freeze') enemy.freeze(effect.duration);
    else if (effect.type === 'knockback') enemy.knockback(effect.power || 1.5);
  }

  _onKill(enemy) {
    const stats = this.getResolvedStats();
    const bounty = Math.round(enemy.bounty * stats.goldBonus);
    this.gold += bounty;
    this.score += bounty;
    this.killedThisWave++;
    // 死亡光环（护士/咸鱼僵尸）：死亡时治疗周围怪物（原版机制）
    if (enemy.deathHealAura > 0) {
      let healed = 0;
      for (const other of this.enemies) {
        if (!other.alive || other === enemy) continue;
        if (distanceCells(enemy.col, enemy.row, other.col, other.row) <= 2.5) {
          other.hp = Math.min(other.maxHp, other.hp + other.maxHp * enemy.deathHealAura);
          healed++;
        }
      }
      if (healed > 0) {
        this.events.push({ type: 'healAura', x: enemy.col, y: enemy.row, healed });
      }
    }
    // 经验球：击杀掉球，吸附到英雄时结算 XP（加成在吸收时算）
    this.xpOrbs.spawn(enemy.col, enemy.row, 1, () => this.rng.next());
    // v9.52 荣誉制：无尽不掉装备（防刷仓库）
    const drop = this.isHonor ? null : this.equipmentManager.rollDrop(this.rng);
    if (drop) {
      // 原版语义：掉落即获得——立刻入锻造仓库（属性容器，v7.2）
      if (this.forgeSystem) {
        const slots = SLOT_ORDER;
        const slot = slots[Math.floor(this.rng.next() * slots.length)];
        // v9.74：DROP_QUALITY_MAP 唯一映射（EquipmentForgeSystem 导出），未知 rarity 兜底 green。
        // 此前 qMap 只映射 4 档且 `|| 'white'` 兜底——掉落表抽中 red/rainbow 模板时生成白装（死权重）。
        const entry = this.forgeSystem.generate({ slot, tier: this._dropTier(), quality: DROP_QUALITY_MAP[drop.rarity] || 'green', rngLike: this.rng });
        // v9.46：pendingLoot 条目直接携带仓库实体 uid/部位/品质/品阶——此前只有模板信息，
        // 结算页靠 refId 反查（generate 从不设 refId）→ 穿戴/分解按钮静默无效
        const loot = { ...drop, uid: entry.uid, slot: entry.slot, quality: entry.quality, tier: entry.tier };
        this.pendingLoot.push(loot);
        // v9.74：飘字事件带真实入仓品质（itemDrop 分支读 item.quality，不再用模板 rarity 显示）
        this.events.push({ type: 'itemDrop', item: loot });
      } else {
        this.pendingLoot.push(drop);
        this.events.push({ type: 'itemDrop', item: drop });
      }
    }

    // Split behavior: spawn children at the parent's position (children give no bounty)
    const split = enemy.getSplitConfig();
    if (split && !enemy._isSplitChild) {
      const childConfig = this.enemyConfigs.find(c => c.id === split.enemyId) || this.enemyConfigs[0];
      for (let i = 0; i < split.count; i++) {
        const child = new Enemy(childConfig, enemy.col + (i - (split.count - 1) / 2) * 0.5, enemy.row, 1, this.rng);
        child._isSplitChild = true;
        child.bounty = 0; // 防 cheese：分裂子体无赏金
        this.enemies.push(child);
      }
    }

    // BOSS 击杀：固定奖励（不进即时赏金）+ 清除 BOSS 状态
    if (enemy.isBoss) {
      // v9.52 荣誉制：无尽 BOSS 不给局内金/钻石/宝石（仍发 bossKill 事件供表现层用，数额 0）
      const honor = this.isHonor;
      this.gold += honor ? 0 : (enemy.bossReward?.gold || 500);
      this.bossRewardDiamond = (this.bossRewardDiamond || 0) + (honor ? 0 : (enemy.bossReward?.diamond || 0));
      this.score += (enemy.bossReward?.gold || 500);
      this.bossManager.clear();
      // v9.22：BOSS 必掉 1 颗宝石（此前宝石唯一来源是抽卡）
      let gemDrop = null;
      if (this.gemSystem && !honor) {
        gemDrop = this.gemSystem.generate(() => this.rng.next(), null, 2); // 保底蓝色起
        this.events.push({ type: 'gemDrop', gem: gemDrop });
      }
      this.events.push({
        type: 'bossKill', bossId: enemy.id,
        gold: honor ? 0 : (enemy.bossReward?.gold || 500),
        diamond: honor ? 0 : (enemy.bossReward?.diamond || 0), gem: gemDrop,
      });
    }

    // 连锁爆炸被动：击杀时小范围爆炸（40% 伤害 × 该被动等级）
    const boomLv = this.player.getPassiveLevel('chainboom');
    if (boomLv > 0) {
      const cbStats = this.getResolvedStats();
      const dmg = cbStats.damage * (cbStats.attackMult ?? 1) * 20 * 0.4 * boomLv;
      for (const other of this.enemies) {
        if (!other.alive || other === enemy) continue;
        if (distanceCells(enemy.col, enemy.row, other.col, other.row) <= 1.0) {
          // v9.53k：结算尾段走 _hitEnemy（出场中的敌人不再被爆炸误伤）
          const r = this._hitEnemy(other, dmg, { skill: 'chainboom' });
          if (r.missed) continue;
          this.events.push({ type: 'hit', target: other, damage: dmg, applied: r.applied ?? dmg, isCrit: false, killed: r.killed, skill: 'chainboom' });
          if (r.killed) this._onKill(other);
        }
      }
      // v9.76：连锁爆炸带 skill 标记（GameScene 据此放专属闷爆音；此前不带 skill，
      // 落进 explode() 的 boom2 采样——该采样前 0.9s 是泵动枪节奏，玩家："像枪上膛"）
      this.events.push({ type: 'aoeImpact', x: enemy.col, y: enemy.row, radius: 1.0, color: 0xffaa33, skill: 'chainboom' });
    }
  }

  update(dt) {
    if (this.gameOver || this.paused) return null;
    // v9.52 跳关计时用真实秒（倍速不放大）：2x/3x 下 10 秒清完 = 真实 10 秒，判定与 1x 一致。
    // 只在首只怪出场后计时（_waveClockStarted）
    if (this.waveManager.waveActive && this._waveClockStarted) this.waveElapsed += dt;
    dt *= this.speed;
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

    // 自动出波倒计时（波间递减，到 0 自动开波）；通关后停止（等玩家点结算）
    if (!this.waveManager.waveActive && this.waveCountdown > 0 && !this.levelCleared) {
      this.waveCountdown -= dt;
      if (this.waveCountdown <= 0) {
        this.waveCountdown = 0;
        this.startWave();
      }
    }
    // v9.4 自愈：波间卡死检测——既无怪又无 queue 且 countdown≤0 超过 8 秒（正常应为 0 帧过渡）强制开波
    if (!this.waveManager.waveActive && !this.levelCleared && this.waveCountdown <= 0) {
      const q = this.waveManager.spawnQueue.length;
      const alive = this.enemies.filter(e => e.alive).length;
      if (q === 0 && alive === 0) {
        this._idleSince = (this._idleSince ?? 0) + dt;
        if (this._idleSince > 8) {
          console.warn('[自愈] 波间空转超 8s，强制开波', this.waveManager.currentWave + 1);
          this._idleSince = 0;
          this.startWave();
        }
      } else this._idleSince = 0;
    } else {
      this._idleSince = 0;
    }

    // Spawn
    const spawn = this.waveManager.update(dt);
    if (spawn) {
      if (!this._waveClockStarted) { this._waveClockStarted = true; this.waveElapsed = 0; } // v9.52：首只出场才起表
      const enemy = new Enemy(spawn.config, spawn.spawnCol, spawn.spawnRow, spawn.difficultyMultiplier, this.rng);
      // v9.14 调试倍率：敌血/敌速（?debug=1 面板设置）
      if (this.debugEnemyHpMult !== undefined && this.debugEnemyHpMult !== 1) {
        enemy.maxHp = Math.round(enemy.maxHp * this.debugEnemyHpMult);
        enemy.hp = enemy.maxHp;
      }
      if (this.debugEnemySpeedMult !== undefined && this.debugEnemySpeedMult !== 1) {
        enemy.speed *= this.debugEnemySpeedMult;
      }
      // v9.8 精英怪：累计进度 ≥ elite.startProgress 起每只 elite.chance 概率精英化——血 ×hpMult、赏金 ×bountyMult、
      // 撞墙 +wallDamageBonus，挂 enemy.elite 激活精英增伤宝石/佣兵词条（此前 eliteDamage 只对 BOSS 生效）
      // v9.53g 修复"累计进度"的定义（用户确认方案 B）：此前剧情分支写成 (currentWave-1)*totalWaves + currentWave，
      // 只用关内波数（每关从 1 重置）→ 任何 ≥8 波的关第 1 波就 totalWave=8 出精英，比设计早 5~6 关；
      // 且该式对 w 是平方增长（19 波的关第 19 波算 361）。与 _dropTier v9.19 修过的是同一个混淆
      // （关内波次 vs 全局进度），两处相隔 660 行各自手写。现在：
      //   剧情 = 全局关卡序号 levelRuntime.stage（S1-08 起出精英）；无尽 = 局内波数（第 8 波起，不再用 composer 的关卡档——
      //   那个每 5 波 +3，第 4 波就 ≥4，第 14 波 ≥7，比"第 8 波"早得多）。参数全部来自 balance.elite。
      const eliteCfg = this.balance.elite || { startProgress: 8, chance: 0.08, hpMult: 4, bountyMult: 3, wallDamageBonus: 1 };
      const progress = this.waveManager.isEndless ? this.waveManager.currentWave : (this.levelRuntime?.stage ?? 1);
      if (progress >= eliteCfg.startProgress && this.rng.next() < eliteCfg.chance) {
        enemy.elite = true;
        enemy.maxHp *= eliteCfg.hpMult; enemy.hp *= eliteCfg.hpMult;
        enemy.bounty = Math.round(enemy.bounty * eliteCfg.bountyMult);
        enemy.wallDamageBonus = (enemy.wallDamageBonus || 0) + eliteCfg.wallDamageBonus;
      }
      // v9.50 出场方式多样化（钻地/侧飞/空降/预警圈召唤）
      this._applySpawnStyle(enemy);
      this.enemies.push(enemy);
    }

    // BOSS 生成：BOSS 波开始时生成一次
    if (this.waveManager.waveActive && this.waveManager.bossWave && !this._bossSpawnedForWave) {
      this._bossSpawnedForWave = true;
      this._spawnBoss();
    }
    if (!this.waveManager.waveActive) this._bossSpawnedForWave = false;

    // BOSS 技能推进
    const bossEvents = this.bossManager.update(dt, {
      spawnEnemyFn: (enemyId) => this._spawnMinion(enemyId),
      onRangedAttack: (col, damage, speed, row) => this._spawnEnemyShot(col, damage, speed, row),
    });
    for (const ev of bossEvents) {
      this.events.push(ev);
      if (ev.type === 'warnRoar') this._roarPendings.push({ delay: ev.warnSeconds, silenceSeconds: ev.silenceSeconds });
    }
    // v9.11 环境效果状态缓存（UI/弹速/CD 乘区每帧查询）
    this.arena = this.bossManager.getArena();
    // solarFlare：城墙每秒灼烧
    if (this.arena?.type === 'solarFlare') {
      this._flareBurnAcc = (this._flareBurnAcc ?? 0) + dt;
      if (this._flareBurnAcc >= 1) {
        this._flareBurnAcc -= 1;
        const burn = this._wallDamageAfterReduce(this.arena.flareDps || 2);
        this._spendWallHp(burn);
        this.events.push({ type: 'wallHit', damage: burn, enemyId: 'arena', col: 3.5, row: this.wallRow });
        if (this.lives <= 0) this.gameOver = true;
      }
    }
    // 敌方弹道：飞行+到墙扣血（可被 blocksProjectiles 怪挡？敌方弹只打墙，直线无碰撞）
    for (const shot of this._enemyShots) {
      shot.row += shot.speed * dt;
      if (shot.row >= this.wallRow - 0.3) {
        shot.alive = false;
        if (this.invulnTimer <= 0) {
          const shotDamage = this._wallDamageAfterReduce(shot.damage);
          this._spendWallHp(shotDamage);
          this.leakedThisWave++;
          this.events.push({ type: 'wallHit', damage: shotDamage, enemyId: 'bossShot', col: shot.col, row: this.wallRow });
          if (this.lives <= 0) this.gameOver = true;
        }
      }
    }
    this._enemyShots = this._enemyShots.filter(s => s.alive);
    // roar 预警落地
    for (let i = this._roarPendings.length - 1; i >= 0; i--) {
      this._roarPendings[i].delay -= dt;
      if (this._roarPendings[i].delay <= 0) {
        this.player.silencedTimer = this._roarPendings[i].silenceSeconds;
        this.events.push({ type: 'roar', silenceSeconds: this._roarPendings[i].silenceSeconds });
        this._roarPendings.splice(i, 1);
      }
    }
    if (this.player.silencedTimer > 0) {
      this.player.silencedTimer = Math.max(0, this.player.silencedTimer - dt);
    }

    // Player
    this.player.update(dt);
    const stats = this.getResolvedStats();
    // v9.14 调试倍率（?debug=1 面板设置）：伤害全局乘区
    if (this.debugDmgMult !== undefined && this.debugDmgMult !== 1) stats.damage *= this.debugDmgMult;
    // 攻速同时作用于射击间隔与枪械自身冷却（消除双闸门节拍漏射）；3 位取整防浮点尾数（0.22000000000003）
    this.player.setAttackCadence(Math.round((0.4 / stats.attackSpeed) * 1000) / 1000);

    // 枪械弹匣：空匣换弹（原版弹夹 30 发）
    // 换弹时间也受攻速加成（攻速越高换弹越快）——消除"攻速快反而换弹停顿刺耳"的感知问题
    if (this._reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this._reloading = false;
        this.ammo = this.magazineSize;
        this.events.push({ type: 'reloadDone' });
      }
    } else if (this.ammo <= 0) {
      this._reloading = true;
      this.reloadTimer = this.reloadTime / stats.attackSpeed;
      this.events.push({ type: 'reloading', duration: this.reloadTimer });
    }

    this.player.autoAttackTimer = Math.max(0, this.player.autoAttackTimer - dt);
    const auto = (!this._reloading) ? this.player.autoAttack(this.enemies) : null;
      if (auto && !this._reloading) {
        // 消耗弹药（空匣触发在上方统一处理，换弹时间吃攻速加成）
        this.ammo--;
        const targets = this.enemies.filter(e => e.isTargetable()).sort((a, b) => b.row - a.row);
        if (targets[0]) {
          const pierceLv = this.player.getPassiveLevel('pierce');
          const multiLv = this.player.getPassiveLevel('multishot');
          const giantLv = this.player.getPassiveLevel('giant');
          const sp = this.gemSpecials || {};
          const gunMult = (1 + (sp.gunDamage || 0) / 100) * (this.forgeSystem?.getResearchMultiplier() || 1);
          // v9.39 至尊枪械词条接线（此前有评分无效果）：
          //  gunPierce 枪械穿透 +1，伤害 +20%｜gunVolley 枪械齐射 +1，伤害 +10%（两词条伤害加成叠加于 gunMult）
          const gunPierceGem = sp.gunPierce || 0;
          const gunVolleyGem = sp.gunVolley || 0;
          // v9.57 火线 6 件档：枪械穿透 +1（与至尊 gunPierce 同乘区，整数叠加）
          const gunPierceSet = sp.setSix?.gunPierce || 0;
          const gemGunDmg = 1 + 0.2 * gunPierceGem + 0.1 * gunVolleyGem;
          // v9.28：弹头尺寸/颜色只跟巨大化等级挂钩，与 stats.damage 脱钩。
          // 原公式 (2 + (damage-1)*1.5) 在 v9.20 攻击力并入 damage 乘区后数值膨胀——默认弹就 5~7（满级大小），
          // 且所有人弹色都变青色（原是"高伤奖励"）。基准 2，每级 +40%，上限 7。
          const size = Math.min(7, 2 * (1 + 0.4 * giantLv));
          const color = giantLv >= 3 ? 0x88ffcc : giantLv >= 1 ? 0xaaddff : 0xffffff;

          // v9.7 连射：主弹追踪必中（targetEnemy 跟飞），副弹方向弹扇形散开打偏移目标——
          // v9.6 全方向弹后怪移动即打空，瞄准手感丢失
          const shots = 1 + multiLv + gunVolleyGem;
          const SPREAD_ARC = 0.22; // 相邻弹夹角 ≈12.6°
          const pierce = pierceLv + gunPierceGem + gunPierceSet;
          for (let s = 0; s < shots; s++) {
            const shotIdx = s - (shots - 1) / 2;
            const isMain = s === Math.floor((shots - 1) / 2);
            const t = targets[s % targets.length];
            if (isMain) {
              // 主弹：追踪 targetEnemy（锁定发射目标，飞行中跟随）
              this._createProjectile('attack', this.player.x, this.player.y, t.col, t.row, {
                damage: stats.damage * (stats.attackMult ?? 1) * auto.damage * (1 + 0.1 * giantLv) * gunMult * gemGunDmg,
                targetEnemy: t, color, size,
                speed: Math.round(22 * this._arenaProjSpeedMult() * 100) / 100, pierce,
              });
            } else {
              // 副弹：方向弹朝扇形偏角（打偏移目标位置，允许打空）
              const angle = Math.atan2(t.row - this.player.y, t.col - this.player.x) + shotIdx * SPREAD_ARC;
              this._createProjectile('attack', this.player.x, this.player.y, angle, 0, {
                damage: stats.damage * (stats.attackMult ?? 1) * auto.damage * (1 + 0.1 * giantLv) * 0.6 * gunMult * gemGunDmg,
                targetEnemy: null, color, size: size * 0.85,
                speed: Math.round(22 * this._arenaProjSpeedMult() * 100) / 100, pierce,
                directionAngle: angle,
              });
            }
          }
        }
      }

    // 地面区域场：tick 伤害/减速/冻结
    // v9.53k：tick 伤害统一走 _hitEnemy（此前直调 takeDamage：不吃闪避/秒杀/传送/质变，也没有飘字事件）
    this.groundZones.update(dt, this.enemies, {
      onTick: (e, dmg) => {
        const r = this._hitEnemy(e, dmg, { skill: 'groundzone' });
        if (!r.missed) {
          this.events.push({ type: 'hit', target: e, damage: dmg, applied: r.applied ?? dmg, isCrit: false, killed: r.killed, skill: 'groundzone' });
          if (r.killed) this._onKill(e);
        }
      },
    });

    // 佣兵（上阵 2 位）：按各自间隔周期施放（伤害=主角攻击×继承比例×系数，不吃装备/技能卡加成）
    if (this.mercenarySystem) {
      this.mercenarySystem.setPlayerAttack(stats.damage * (stats.attackMult ?? 1) * 8); // 面板攻击近似：基础枪伤 8 为基准 × 加成 × 攻击力乘区
      const mercs = this.mercenarySystem.getCombatStats(stats.damage * (stats.attackMult ?? 1) * 8);
      mercs.forEach((merc, idx) => {
        this._mercTimers[idx] = Math.max(0, this._mercTimers[idx] - dt);
        if (this._mercTimers[idx] <= 0 && this.enemies.some(e => e.alive)) {
          this._mercTimers[idx] = merc.interval;
          this._fireMercenary(merc, idx);
        }
      });
    }

    // Enemies
    for (const e of this.enemies) e.update(dt);

    // 经验球：吸附/吸收（倍率统一走管线：装备 xpBonus + 全局强化 xpBonus，受 cap 封顶）
    const xpMult = this.getXpMultiplier();
    const absorbedXp = this.xpOrbs.update(dt, xpMult);
    if (absorbedXp > 0) {
      const xpResult = this.player.addXp(absorbedXp);
      if (xpResult?.leveledUp) {
        this.pendingLevelUp = true;
        this.events.push({ type: 'levelUp', level: xpResult.level });
      }
    }

    // Projectiles：直线飞行 + 碰撞检测（支持穿透）；追踪弹（targetEnemy）保持追踪
    for (const p of this.projectiles) {
      if (!p.alive) continue;

      // 方向速度弹（反弹球 + 角度弹）：按"方向+速率"飞行
      if (p.directional) {
        if (p.lifespan !== null) {
          p.lifespan -= dt;
          if (p.lifespan <= 0) { p.alive = false; this._onProjectileEnd(p); continue; }
        }
        p.col += p.dirX * p.speed * dt;
        p.row += p.dirY * p.speed * dt;
        // 边界处理：角度弹（连射/分裂）飞离出发区后出界即消失（出发时在墙后，不能立即判出界）
        const leftEdge = 0.2, rightEdge = GRID.COLS - 0.2, topEdge = -0.2, bottomEdge = this.wallRow - 0.3;
        if (p.angleBullet) {
          if (!p._leftSpawn && p.row > bottomEdge) {
            // 仍在出发区（墙后）：仅当飞出左右边界才消失
            if (p.col <= leftEdge || p.col >= rightEdge) { p.alive = false; this._onProjectileEnd(p); continue; }
          } else {
            p._leftSpawn = true;
            if (p.col <= leftEdge || p.col >= rightEdge || p.row <= topEdge) { p.alive = false; this._onProjectileEnd(p); continue; }
          }
          if (p.lifespan !== null) {
            p.lifespan -= dt;
            if (p.lifespan <= 0) { p.alive = false; this._onProjectileEnd(p); continue; }
          }
        } else {
          if (p.col <= leftEdge) { p.col = leftEdge; p.dirX = Math.abs(p.dirX); p.bouncesLeft--; }
          if (p.col >= rightEdge) { p.col = rightEdge; p.dirX = -Math.abs(p.dirX); p.bouncesLeft--; }
          if (p.row <= topEdge) { p.row = topEdge; p.dirY = Math.abs(p.dirY); p.bouncesLeft--; }
          if (p.row >= bottomEdge) { p.row = bottomEdge; p.dirY = -Math.abs(p.dirY); p.bouncesLeft--; }
        }
        // 路径碰撞（穿透式：不消失不反弹，只造成伤害；角度弹条件放宽——不再要求 lifespan 判定）
        for (const e of this.enemies) {
          if (!e.alive || !e.spawnDone || p.hitIds.has(e.id)) continue;
          const hitOk = p.angleBullet ? true : (p.lifespan !== null && p.lifespan > 0);
          if (hitOk && distanceCells(p.col, p.row, e.col, e.row) < 0.55) {
            p.hitIds.add(e.id);
            // v9.6 分裂：主弹（含角度弹）首次命中时溅射
            if (p.skillId === 'attack' && (p.splitGen || 0) === 0 && !p._isSplitChild && !p._splitDone) {
              const splitLv = this.player.getPassiveLevel('splitshot');
              if (splitLv > 0) { p._splitDone = true; this._spawnHitSplits(p, splitLv); }
            }
            // v9.53k：方向弹（反弹球/连射扇面）此前直调 takeDamage，绕过 _damageEnemy——不吃宝石/暴击
            this._damageEnemy(e, p.damage, { skillId: p.skillId, element: p.element || null, isProc: !!p._isProc });
          }
        }
        continue;
      }

      if (p.targetEnemy?.alive) {
        p.targetCol = p.targetEnemy.col;
        p.targetRow = p.targetEnemy.row;
      }
      const dx = p.targetCol - p.col, dy = p.targetRow - p.row;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const step = p.speed * dt;
      if (dist <= step) {
        // 到达落点
        p.col = p.targetCol; p.row = p.targetRow;
        p.alive = false;
        this._onProjectileEnd(p);
        continue;
      }
      p.col += (dx / dist) * step;
      p.row += (dy / dist) * step;
      p.trail.push({ col: p.col, row: p.row });
      if (p.trail.length > 10) p.trail.shift();

      // 穿透碰撞：命中路径上的敌人（每弹每敌一次），pierceLeft 用尽后消失
      if (p.pierceLeft >= 0 && p.pierceLeft !== undefined) {
        let splitDone = false;
        for (const e of this.enemies) {
          if (!e.alive || !e.spawnDone || p.hitIds.has(e.id)) continue;
          if (distanceCells(p.col, p.row, e.col, e.row) < 0.6) {
            p.hitIds.add(e.id);
            // v9.6 分裂：主弹首次命中时溅射（splitGen=0 才触发）
            if (!splitDone && p.skillId === 'attack' && (p.splitGen || 0) === 0 && !p._isSplitChild) {
              const splitLv = this.player.getPassiveLevel('splitshot');
              if (splitLv > 0) { this._spawnHitSplits(p, splitLv); splitDone = true; }
            }
            this._damageEnemy(e, p.damage, { skillId: p.skillId, element: p.element || null, isProc: !!p._isProc });
            if (p.effect) this._applyEffect(e, p.effect);
            if (p.pierceLeft <= 0) { p.alive = false; this._onProjectileEnd(p); break; }
            p.pierceLeft--;
          }
        }
      }
    }
    this.projectiles = this.projectiles.filter(p => p.alive);

    // 城墙受击（v9.62 驻墙战，唯一结算路径）：reachedEnd（含驻墙中）的敌人按各自计时器攻击城墙。
    // 入场一击：首次抵墙立即结算全额撞墙伤害 + 记漏怪（同旧行为）；此后按 wallSiege 周期攻击
    // （BOSS 单次按 bossDamageScale 折算，否则 10~12 每 3s 一击，墙 20~32 血撑不过一分钟，漏 BOSS 即死局）。
    // 敌人不再"撞墙即消失"（原版机制）——保持 alive 可被玩家攻击，杀光驻墙怪波次才能结束。
    const siegeCfg = this.balance.wallSiege || { attackInterval: 2.0, bossAttackInterval: 3.0, standOffset: 0.45, bossDamageScale: 0.4 };
    for (const e of this.enemies) {
      if (!e.reachedEnd) continue;
      if (e.stunTimer > 0) continue; // 眩晕/冻结打断砸墙（计时器同样冻结）——控制技能是守墙手段
      if (!e._counted) {
        // 入场一击：立即结算（无敌期到达则免伤不记漏怪，但仍驻扎，解无敌后按周期砸墙）
        e._counted = true;
        e.siegeTimer = e.isBoss ? siegeCfg.bossAttackInterval : siegeCfg.attackInterval;
        e.siegeFlash = 1;
        this._siegeAttack(e, { firstHit: true, siegeCfg });
        continue;
      }
      e.siegeTimer -= dt;
      if (e.siegeTimer > 0) continue;
      e.siegeTimer = e.isBoss ? siegeCfg.bossAttackInterval : siegeCfg.attackInterval;
      e.siegeFlash = 1;
      this._siegeAttack(e, { firstHit: false, siegeCfg });
    }

    this.enemies = this.enemies.filter(e => e.alive);

    // Wave complete
    if (this.waveManager.isWaveComplete(this.enemies.length)) {
      this.waveManager.endWave();
      this.waveManager.notifyWaveEnded();
      this.waveCountdown = this.autoWave.interWaveDelay;
      let goldBonus = this.waveManager.getWaveGoldBonus();
      if (this.leakedThisWave === 0 && this.killedThisWave > 0) {
        goldBonus += this.balance.perfectWaveBonus || 30;
        this.events.push({ type: 'perfectWave', bonus: this.balance.perfectWaveBonus || 30 });
      }
      const levelCleared = this.waveManager.isLevelComplete();
      if (levelCleared) {
        this.levelCleared = true;
        this.events.push({ type: 'levelClear', levelId: this.levelRuntime?.levelId, score: this.score });
      }
      // v9.52 无尽跳关：按本波用时（首只怪出场起算，真实秒）决定跳几波。
      // 结果始终带 skip 信息（skip 可为 0）——UI 要能告诉玩家"为什么没跳"：
      //   漏怪 → 本波不算"快速解决"（撞墙换跳关防 cheese）；BOSS 波前截断；用时不够快
      let skipInfo = null;
      if (this.composer) {
        const r = this.composer.skipForWave(this.waveManager.currentWave, this.waveElapsed);
        const fast = r.rawSkip > 0; // 用时够快（不考虑 BOSS 截断）
        skipInfo = {
          skip: 0, nextWave: this.waveManager.currentWave + 1,
          seconds: Math.round(this.waveElapsed * 10) / 10,
          // reason: 'leak' 漏怪 | 'boss' BOSS 波前截断 | 'slow' 用时不够快 | null 跳了
          wantSkip: r.rawSkip,
        };
        if (fast && this.leakedThisWave === 0 && r.skip > 0) {
          skipInfo.skip = r.skip;
          skipInfo.nextWave = r.nextWave;
          skipInfo.reason = null;
          this.pendingSkip = skipInfo;
        } else if (this.leakedThisWave > 0 && fast) {
          skipInfo.reason = 'leak'; // 本来能跳，因为漏怪作废
        } else if (fast && r.skip === 0) {
          skipInfo.reason = 'boss'; // 够快但下一波就是 BOSS
        } else {
          skipInfo.reason = 'slow';
        }
      }
      return {
        type: 'waveComplete', wave: this.waveManager.currentWave, goldBonus,
        perfectWave: this.leakedThisWave === 0, killed: this.killedThisWave, leaked: this.leakedThisWave,
        levelCleared, skip: skipInfo,
      };
    }
    return null;
  }

  /** v9.6 分裂被动（splitshot）：主弹命中时从命中点分裂出 2 个 40% 小弹向两侧散射（每级+1 对）。
   *  与连射（发射期扇形）语义区分：分裂=命中后溅射。splitGen 防止子弹再分裂。 */
  _spawnHitSplits(p, splitLv) {
    const base = p.directional ? Math.atan2(p.dirY, p.dirX) : Math.atan2(p.row - this.player.y, p.col - this.player.x);
    const ARC = 0.5; // 两侧偏角 ≈28.6°
    for (let k = 0; k < splitLv; k++) {
      for (const side of [-1, 1]) {
        const a = base + side * ARC * (k + 1);
        this._createProjectile('attack', p.col, p.row, a, 0, {
          damage: p.damage * 0.4,
          targetEnemy: null, color: p.color, size: Math.max(1.5, (p.size || 2) * 0.7),
          speed: p.speed * 0.9, pierce: 0,
          directionAngle: a, splitGen: (p.splitGen || 0) + 1,
        });
        const child = this.projectiles[this.projectiles.length - 1];
        child._isSplitChild = true;
        child.hitIds.add(p.hitIds.size ? [...p.hitIds][p.hitIds.size - 1] : -1); // 不回伤命中目标
      }
    }
  }

  /** 弹道终点结算：aoe 爆炸 + 效果；穿透伤害已在路径碰撞中处理 */
  _onProjectileEnd(p) {
    // 弹射被动：到点后向最近敌人反弹（70% 伤害递减/次，反弹弹不再弹射分裂）
    const bounceLv = this.player.getPassiveLevel('bounce');
    if (bounceLv > 0 && p.skillId === 'attack' && !p._isBounceChild && (p.splitGen || 0) === 0) {
      let dmgMult = 1;
      let from = { col: p.col, row: p.row };
      const bounced = new Set(p.hitIds);
      for (let i = 0; i < bounceLv; i++) {
        dmgMult *= 0.7;
        const next = this.enemies
          .filter(e => e.alive && !bounced.has(e.id))
          .sort((a, b) => distanceCells(from.col, from.row, a.col, a.row) - distanceCells(from.col, from.row, b.col, b.row))[0];
        if (!next) break;
        bounced.add(next.id);
        this._createProjectile('attack', from.col, from.row, next.col, next.row, {
          damage: p.damage * dmgMult, targetEnemy: next, color: 0xffeeaa,
          size: Math.max(1.5, (p.size || 2) * 0.85), speed: 20,
        });
        const child = this.projectiles[this.projectiles.length - 1];
        child._isBounceChild = true;
        from = { col: next.col, row: next.row };
      }
    }
    if (p.aoe > 0) {
      for (const e of this.enemies) {
        if (!e.alive || !e.spawnDone) continue;
        if (distanceCells(p.col, p.row, e.col, e.row) <= p.aoe) {
          this._damageEnemy(e, p.damage, { skillId: p.skillId, element: p.element || null, isProc: !!p._isProc });
          if (p.effect) this._applyEffect(e, p.effect);
        }
      }
      this.events.push({ type: 'aoeImpact', x: p.col, y: p.row, radius: p.aoe, color: p.color, skill: p.skillId });
    } else if (p.targetEnemy?.alive && !p.hitIds.has(p.targetEnemy.id)) {
      // 非 aoe 追踪弹终点单体结算（宠物弹/穿透用尽的弹：路径碰撞没打到的补一刀）
      p.hitIds.add(p.targetEnemy.id);
      this._damageEnemy(p.targetEnemy, p.damage, { skillId: p.skillId, element: p.element || null, isProc: !!p._isProc });
      if (p.effect) this._applyEffect(p.targetEnemy, p.effect);
    } else if (!p.aoe) {
      // 非 aoe 无目标弹（定点空射）：落点邻近敌人补结算（防大步长跳过路径碰撞）
      const near = this.enemies.find(e => e.alive && !p.hitIds.has(e.id) && distanceCells(p.col, p.row, e.col, e.row) < 0.7);
      if (near) {
        p.hitIds.add(near.id);
        this._damageEnemy(near, p.damage, { skillId: p.skillId, element: p.element || null, isProc: !!p._isProc });
        if (p.effect) this._applyEffect(near, p.effect);
      }
    }
    this.events.push({ type: 'projectileHit', x: p.col, y: p.row, color: p.color, skillId: p.skillId });
  }

  /** 经验倍率（管线化：局内装备 + 锻造仓库穿戴件 + 全局强化，xpBonus 合并受 cap 封顶，基数 1） */
  getXpMultiplier() {
    const mods = [
      ...this.equipmentManager.getAllModifiers(),
      ...(this.forgeSystem ? this.forgeSystem.getEquippedModifiers(this.equippedMap || {}) : []),
      ...(this.globalUpgrades ? this.globalUpgrades.getAllModifiers() : []),
    ].filter(m => m.stat === 'xpBonus');
    return this.modifiers.resolve(1, 'xpBonus', mods);
  }

  /**
   * 暴击伤害成长（原版曲线）：随玩家等级分段递增。
   * 5 级前每级+1%，6-10 级+2%，11-15 级+3%，16-20 级+4%，21 级以上封顶 +5%/级。
   */
  _critDamageGrowth() {
    const lv = this.player.level;
    let bonus = 0;
    for (let i = 2; i <= lv; i++) {
      if (i <= 5) bonus += 0.01;
      else if (i <= 10) bonus += 0.02;
      else if (i <= 15) bonus += 0.03;
      else if (i <= 20) bonus += 0.04;
      else bonus += 0.05;
    }
    return bonus;
  }

  /** 距离系数（原版）：远墙 0.9x / 中间 1x / 近防线 1.1x（按敌人行位置） */
  _distanceMultiplier(enemyRow) {
    const ratio = enemyRow / this.wallRow; // 0（远/顶）→ 1（近防线）
    if (ratio < 0.33) return 0.9;
    if (ratio > 0.66) return 1.1;
    return 1.0;
  }

  /** 统一受击入口：带元素修正（抗性/弱点）、闪避判定、宝石秒杀/传送、至尊质变触发（v9.39） */
  _hitEnemy(enemy, damage, { element = null, isCrit = false, skill = null, isProc = false } = {}) {
    if (!enemy.alive) return { killed: false, missed: false };
    if (!enemy.spawnDone) return { killed: false, missed: true }; // v9.50 出场动画中不可被击中
    // 弹道闪避（天线僵尸）：只有弹道类技能可被闪避
    const projectileLike = !skill || ['attack', 'thermobaric', 'dryice'].includes(skill);
    if (enemy.dodge > 0 && projectileLike && this.rng.next() < enemy.dodge) {
      this.events.push({ type: 'miss', target: enemy });
      return { killed: false, missed: true };
    }
    // gemSpecials 是 getResolvedStats 的副作用缓存；首次结算前命中也要能读到（否则秒杀/传送静默丢失）
    if (!this.gemSpecials) this.getResolvedStats();
    const sp = this.gemSpecials;
    // 秒杀宝石：3% 概率秒杀小怪（对 BOSS/精英无效——原版设定）
    if (sp?.instantKill > 0 && !enemy.isBoss && !enemy.elite && this.rng.next() < sp.instantKill / 100) {
      enemy.hp = 0;
      enemy.alive = false;
      this.events.push({ type: 'instantKill', target: enemy });
      return { killed: true, missed: false, instantKill: true, teleported: false };
    }
    // v9.39 传送（至尊 shoes_teleport）：命中时概率把怪送回起点（BOSS/精英无效）
    let teleported = false;
    if (sp?.teleport > 0 && !enemy.isBoss && !enemy.elite && this.rng.next() < sp.teleport / 100) {
      enemy.row = 0.2;
      enemy._counted = false;
      teleported = true;
      this.events.push({ type: 'teleport', target: enemy, x: enemy.col, y: enemy.row });
    }
    const hpBefore = enemy.hp;
    // v9.57 破甲 6 件档：物理系无视 v% 元素抗性（只对 physical——与元素档 +45% 同范围，否则破甲成了"万能套"）。
    // Enemy.takeDamage 内 mult = 1 - resist；这里预先把被减免的部分补回：damage ×= (1 - r×(1-p)) / (1 - r)，
    // takeDamage 再乘 (1 - r) → 净效果 = 1 - r×(1-p)。不改 takeDamage 签名（铁律 11）。
    // r ≥ 1（完全免疫）不补偿（除零/负数）；弱点(weak)不受影响。
    if (element === 'physical' && sp?.setSix?.resistPierce && enemy.resist?.physical && enemy.resist.physical < 1) {
      const r = enemy.resist.physical, p = sp.setSix.resistPierce / 100;
      const want = 1 - r * (1 - p); // 期望净乘区
      damage = damage * want / (1 - r);
    }
    const killed = enemy.takeDamage(damage, element, this.rng);
    if (!killed) this._onHitProcs(enemy, { skillId: skill, element, killed, isProc });
    // applied = 实际扣血量（takeDamage 内部经抗性/护甲/受击回血计算；不可用时回退到理论伤害或 hp 差值）
    const applied = enemy.lastDamageTaken > 0 ? enemy.lastDamageTaken : Math.max(0, hpBefore - enemy.hp) || damage;
    return { killed, missed: false, instantKill: false, teleported, applied };
  }

  /** 佣兵出战技能：single 单体 / spread 扇形 / aoe 范围 / pierce 直线。
   * 弹道从佣兵自身位置发出（slotIdx: 0=左佣兵 / 1=右佣兵），每佣兵专属颜色区分主角弹道 */
  _fireMercenary(merc, slotIdx = 0) {
    const targets = this.enemies.filter(e => e.alive).sort((a, b) => b.row - a.row);
    if (targets.length === 0) return;
    // 出发点=佣兵悬浮位（主角左右两侧 36px≈0.72 格）；颜色按佣兵技能元素区分
    const mx = this.player.x + (slotIdx === 0 ? -0.72 : 0.72);
    const my = this.player.y - 0.3;
    const color = MERC_COLORS[merc.id] || 0xffaa44; // 单一数据源：MercenarySystem.MERC_COLORS（UI 造型共用）
    // v9.37 弹体尺寸：主角基准弹在 v9.28 已收敛为 size=2，佣兵弹仍是旧值 4/5（渲染 2~2.5 倍粗），
    // 观感喧宾夺主。改为 2.6 / 3.2（≈主角的 1.3~1.6 倍）：靠专属色+粗拖尾区分，不靠体积。
    const MERC_SHOT_SIZE = 2.6, MERC_AOE_SIZE = 3.2;
    const fireAt = (t, dmg) => {
      this._createProjectile('merc', mx, my, t.col, t.row, {
        damage: dmg, targetEnemy: null, color, size: MERC_SHOT_SIZE, speed: 14, effect: merc.effect, // 稍慢：玩家可感知的佣兵弹道
      }).mercId = merc.id;
    };
    if (merc.type === 'spread') {
      // 霰弹：扇形多发
      for (let i = 0; i < merc.count; i++) {
        const t = targets[i % targets.length];
        fireAt(t, merc.damage);
      }
    } else if (merc.aoe > 0) {
      // 能量球类：发射可见弹道（v8.11 修复：旧实现直接落点结算无弹道飞行，5s 间隔下玩家看不到该佣兵出手），
      // 落点 aoe 结算由 _onProjectileEnd 的 p.aoe 分支统一处理
      const t = targets[0];
      this._createProjectile('merc', mx, my, t.col, t.row, {
        damage: merc.damage, targetEnemy: null, color, size: MERC_AOE_SIZE, speed: 12, aoe: merc.aoe, effect: merc.effect,
      }).mercId = merc.id; // 供 UI 播放佣兵专属音色（v9.25）
    } else {
      fireAt(targets[0], merc.damage);
    }
    this.events.push({ type: 'mercFire', name: merc.name, slotIdx, color });
  }

  /** v9.11 环境效果弹速乘区（darkFog 黑暗迷雾 0.55；默认 1） */
  _arenaProjSpeedMult() {
    return this.arena?.type === 'darkFog' ? (this.arena.projSpeedMult || 0.55) : 1;
  }

  /** v9.11 BOSS 远程弹：从 (col, row) 直线向下飞向墙，到墙扣墙血。
   *  v9.64：起点由调用方（BossManager）传 BOSS 当前行，此前写死屏幕顶端 row 0.5。 */
  _spawnEnemyShot(col, damage, speed, row = 0.5) {
    this._enemyShots.push({ col, row, damage, speed, alive: true });
  }

  /**
   * 全局战力（原版语义：战力 = 总攻击力聚合，装备/宝石/佣兵/全局强化全部折算成一个数字）。
   * 镶嵌/拆卸宝石、换装、强化都会即时改变此值——玩家唯一的"变强"指标。
   */
  /**
   * 全局战力（原版语义：战力 = 总攻击力聚合，装备/宝石/佣兵/全局强化全部折算成一个数字）。
   * 镶嵌/拆卸宝石、换装、强化都会即时改变此值——玩家唯一的"变强"指标。
   *
   * v9.53e/f 结构约束（偏导一致性测试锁定）：**换一件装备，总战力的变化 ≡ 新件 scoreEntry − 旧件 scoreEntry**。
   * 做法是每个子系统只暴露一个"贡献"函数，这里只做加法，不含任何折算公式：
   *   装备 Σ forgeSystem.powerContribution / 宝石 gemSystem.getTotalGemPower / 佣兵 getTotalPassiveAttack
   * 全局强化 g_attack 每级 +5 攻（balance 口径）。面板伤害乘区（升级卡/宝石/套装）折算时**必须扣掉
   * 已在子系统贡献里算过的来源**（POWER_SOURCES_IN_PIECES），否则同一事实算两次。
   */
  getTotalPower() {
    let equipmentPower = 0;
    if (this.forgeSystem) {
      const equipped = this.equippedMap || {};
      for (const [slot, uid] of Object.entries(equipped)) {
        const entry = this.forgeSystem.save.inventory.find(i => i.uid === uid);
        equipmentPower += this.forgeSystem.powerContribution(entry, this.forgeSystem.getSlotLevel(slot));
      }
    }
    const gemPower = this.gemSystem ? this.gemSystem.getTotalGemPower() : 0;
    const mercPower = this.mercenarySystem ? this.mercenarySystem.getTotalPassiveAttack() : 0;
    // 全局强化 g_attack：每级 +perLevel 伤害乘区 → ×100 折算（1% = 1 攻）。从配置读，不写死 5
    const globalPower = this.globalUpgrades ? this.globalUpgrades.damageBonusPercent() : 0;
    // 面板伤害乘区里**没在别处算过**的部分 ×100（1% 全伤害 = 1 攻）
    const stats = this.getResolvedStats();
    const dmgMultPower = Math.round((stats.damage - 1 - this._doubleCountedDamage()) * 100);
    return Math.max(0, Math.round(equipmentPower + gemPower + mercPower + globalPower + dmgMultPower));
  }

  /**
   * 已在子系统"贡献"里折算过的 damage 乘区来源（v9.53f）：
   *   equipment/quality → powerContribution 按件算了；gem         → gemPower 按颗算了（damage/gunDamage 等乘区词条）
   *   global            → getAllModifiers 走管线进 stats.damage，同时上面 globalPower 显式加了一次——
   *                       v9.53f 漏登记，每级 g_attack 被算 ≈10 分（5 显式 + ≈5 乘区），v9.53g 修
   * 升级卡(upgrade)/套装(set) 没有按件函数，留在 getTotalPower 的乘区项里。
   * 新增一个"自带贡献函数"的来源时必须加进这里——有测试锁定（PowerScale.test.js）。
   */
  static DOUBLE_COUNTED_DAMAGE_SOURCES = Object.freeze(new Set(['equipment', 'quality', 'gem', 'global']));

  /** 面板 damage 乘区中属于 DOUBLE_COUNTED_DAMAGE_SOURCES 的 mul_pct 之和 */
  _doubleCountedDamage() {
    return this._collectAllMods()
      .filter(m => m.stat === 'damage' && m.type === 'mul_pct' && GameState.DOUBLE_COUNTED_DAMAGE_SOURCES.has(m.source))
      .reduce((t, m) => t + m.value, 0);
  }

  /** 加成来源明细（📊 先锋官面板数据源）：结构化对象（UI 层负责玩家语言渲染）。
   *  stats 实时值 + bySource 分来源汇总（stat 中文名+数值），不再输出 stat 英文字段名 */
  getBonusBreakdown() {
    // v9.53n：表唯一来源 data/statNames.js（此前这里内联一份，和 UI 面板说法不一致）
    const STAT_CN = STAT_NAMES;
    const SOURCE_NAMES = {
      equipment: '装备', quality: '品质加成', reroll: '洗练', gem: '宝石', gem_set: '宝石套装', set: '装备套装',
      mercenary: '佣兵被动', vip: 'VIP', upgrade: '升级卡', global: '全局强化',
    };
    const stats = this.getResolvedStats();
    const mods = this._collectAllMods(); // v9.39 统一入口（与 getResolvedStats 同源，含佣兵/宝石）
    // 分来源汇总：同来源同 stat 合并（百分比相加、扁平相加）
    const bySource = {};
    for (const m of mods) {
      const src = SOURCE_NAMES[m.source] || m.source;
      const key = `${src}|${m.stat}`;
      const e = bySource[key] = bySource[key] || { source: src, stat: m.stat, pct: 0, flat: 0 };
      if (m.type === 'mul_pct' || m.pct) e.pct += m.value * 100;
      else e.flat += m.value;
    }
    const sources = Object.values(bySource)
      .filter(e => Math.abs(e.pct) > 0.01 || Math.abs(e.flat) > 0.01)
      .map(e => ({
        source: e.source,
        text: `${STAT_CN[e.stat] || e.stat} ${e.pct !== 0 ? `${e.pct > 0 ? '+' : ''}${Math.round(e.pct * 10) / 10}%` : ''}${e.pct !== 0 && e.flat !== 0 ? ' ' : ''}${e.flat !== 0 ? `+${Math.round(e.flat * 10) / 10}` : ''}`,
      }));
    // v9.47：装备 special 词条（六系/对负面/对高血/枪械）不进管线 mods，这里单独列出——
    // 否则面板"加成来源"里看不到合出来的这类词条，玩家无从确认"生效了"
    if (this.forgeSystem) {
      const sp = this.forgeSystem.getSpecials(this.equippedMap || {});
      const pctText = (stat, v) => `${STAT_CN[stat] || stat} +${Math.round(v * 10) / 10}%`;
      for (const [el, v] of Object.entries(sp.elements || {})) {
        if (v) sources.push({ source: SOURCE_NAMES.equipment, text: pctText(`element_${el}`, v) });
      }
      if (sp.debuffTargetDamage) sources.push({ source: SOURCE_NAMES.equipment, text: pctText('debuffTargetDamage', sp.debuffTargetDamage) });
      if (sp.highHpTargetDamage) sources.push({ source: SOURCE_NAMES.equipment, text: pctText('highHpTargetDamage', sp.highHpTargetDamage) });
      if (sp.gunDamage) sources.push({ source: SOURCE_NAMES.equipment, text: pctText('gunDamage', sp.gunDamage) });
      // v9.57 套装 6 件档系列专属：每套一行，让玩家在"加成来源"里确认激活了（否则只有套装条一处提示）
      if (sp.setSix) {
        const setSrc = SOURCE_NAMES.set || '套装';
        const sixRows = [
          ['burnAmp', '灼烧伤害'], ['freezeAmp', '冰系冻结时长'], ['stunAmp', '电系麻痹时长'],
          ['knockAmp', '风系击退力度'], ['resistPierce', '无视元素抗性'],
        ];
        for (const [k, label] of sixRows) {
          if (sp.setSix[k]) sources.push({ source: setSrc, text: `${label} +${Math.round(sp.setSix[k] * 10) / 10}%` });
        }
        for (const [el, v] of Object.entries(sp.setSix.setElementCd || {})) {
          if (v) sources.push({ source: setSrc, text: `${STAT_CN[`element_${el}`] || el}技能冷却 -${v}%` });
        }
        if (sp.setSix.gunPierce) sources.push({ source: setSrc, text: `枪械穿透 +${sp.setSix.gunPierce}` });
      }
    }
    return {
      power: this.getTotalPower(),
      stats: {
        damageMult: stats.damage,
        attackSpeed: stats.attackSpeed,
        msPerShot: Math.round(400 / stats.attackSpeed),
        critRate: stats.critRate,
        critDamage: stats.critDamage,
        goldBonus: stats.goldBonus,
        xpBonus: this.getXpMultiplier(),
        gunMult: (1 + (this.gemSpecials?.gunDamage || 0) / 100) * (this.forgeSystem?.getResearchMultiplier() || 1),
        survivor: this.gemSystem ? this.gemSystem.getTotalGemSurvival() : 0, // 宝石侧生存评分（与战力分离）
        tags: this.getStatTags(), // 面板边际收益标签
      },
      sources,
    };
  }

  /** Drain pending events for UI consumption. */
  consumeEvents() {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /**
   * 掉落装备品阶：委托 LevelManager.dropTierForStage（唯一口径，v9.58；MenuScene 卡片预览同源）。
   * 按全局关卡序号每 10 关一档（原版规则；v9.19 修复此前按 currentWave 算 → 永远只有 1~2 阶）。
   * 精英难度 +balance.eliteTierBonus（默认 1）。原版 +3 对齐的是"寰球救援"独立副本，
   * 我们的精英只是同关难度开关，+3 会让 S2-15 精英掉 10 阶跳 35 关进度（v9.31 玩家反馈）。
   * 无 stage（旧 runtime）回退旧公式，保证兼容。
   */
  _dropTier() {
    const stage = this.waveManager?.isEndless ? this.waveManager.stage : this.levelRuntime?.stage;
    if (stage) return LevelManager.dropTierForStage(stage, { elite: !!this.levelRuntime?.elite });
    return Math.max(1, Math.ceil(this.waveManager.currentWave / 10));
  }

  /** 生成关卡 BOSS（关卡模式按 levels.bossId；无尽模式按 composer 轮换；默认第一个） */
  _spawnBoss() {
    const cfgId = this.waveManager?.bossIdForWave || this.levelRuntime?.bossId;
    const cfg = this.bossConfig?.find(b => b.id === cfgId) || this.bossConfig?.[0];
    if (!cfg) return;
    const diffMult = this._difficultyMult();
    const boss = new Enemy({
      id: cfg.id, name: cfg.name, hp: cfg.hp, speed: cfg.speed, armor: cfg.armor,
      bounty: cfg.bounty || 0, isBoss: true, bossSkills: cfg.skills,
      resist: cfg.resist, weak: cfg.weak, immuneKnock: !!cfg.immuneKnock,
      resistFreeze: !!cfg.resistFreeze, elementImmune: !!cfg.elementImmune,
      freezeHeal: !!cfg.freezeHeal, healOnHurt: !!cfg.healOnHurt,
      // v9.10 补齐 6 字段透传（普通怪路径已有，BOSS 路径漏传——免疫/机制字段不生效）
      dodge: cfg.dodge || 0, stunImmune: !!cfg.stunImmune, burnImmune: !!cfg.burnImmune,
      negativeResist: !!cfg.negativeResist, negativeTimeResist: cfg.negativeTimeResist || 0,
      blocksProjectiles: !!cfg.blocksProjectiles, resistKnock: cfg.resistKnock || 0,
    }, 3.5, 0, diffMult, this.rng);
    boss.wallDamageOverride = cfg.wallDamage || 10;
    boss.bossReward = cfg.reward || { gold: 500, diamond: 50 };
    boss.bossMeta = { size: cfg.size, color: parseInt(String(cfg.color ?? '#cc4444').replace('#', ''), 16), icon: cfg.icon };
    this.enemies.push(boss);
    this.bossManager.register(boss);
    this.events.push({ type: 'bossSpawn', bossId: cfg.id, name: cfg.name }); // bossId 用配置 id（boss.id 是 Enemy 自增数字，此前传错）
  }

  /**
   * 已进入"收益递减区间"的 stat 集合（v9.35，替代旧 getCappedStats 的"撞硬上限"语义）。
   * 洗练/升品/掉落 roll 时排除（EquipmentForgeSystem.statFilter 注入）。
   * - critRate：复合算法下 bonus ≥ 1.0（实际 ≥95%，cap 已满）→ 排除
   * - 倍率类（damage 等）：软上限后 ≥ 85% cap → 排除（再堆几乎无感）
   * 仍返回 Set<stat>，statFilter 接口不变。
   */
  getCappedStats() {
    return this.getDiminishingStats();
  }

  getDiminishingStats() {
    const dims = new Set();
    const crit = this.getCritRate();
    if (crit.bonus >= 1.0) dims.add('critRate');
    const st = this.getResolvedStats();
    const cap = this.modifiers.caps || {};
    const ratioOf = (stat, base, val) => (cap[stat] > 0 ? (val / base) / cap[stat] : 0);
    if (ratioOf('damage', 1, st.damage) >= 0.85) dims.add('damage');
    if (ratioOf('critDamage', 1.25 + this._critDamageGrowth(), st.critDamage) >= 0.85) dims.add('critDamage');
    return dims;
  }

  /**
   * 面板"边际收益"标签（v9.36 收益递减可视化，设计文档 §3.1 原则三）：
   *  - 暴击：≥50% 🔥刀刀烈火（质变点）· ≥80% ⚠收益递减 · ≥95% 已满
   *  - 倍率类（伤害/攻速/金币/经验/暴伤）：软上限 ≥75% cap → ⚠收益递减
   * @returns {Object<string,string>} stat → 标签文案（无则空字符串）
   */
  getStatTags() {
    const st = this.getResolvedStats();
    const cap = this.modifiers.caps || {};
    const tags = {};
    // 暴击率：复合算法阈值
    if (st.critRate >= 0.95) tags.critRate = '已满';
    else if (st.critRate >= 0.80) tags.critRate = '⚠收益递减';
    else if (st.critRate >= 0.50) tags.critRate = '🔥刀刀烈火';
    else tags.critRate = '';
    const mark = (stat, ratio) => (cap[stat] > 0 && ratio >= 0.75 ? '⚠收益递减' : '');
    tags.damage = mark('damage', st.damage / cap.damage);
    tags.attackSpeed = mark('attackSpeed', st.attackSpeed / cap.attackSpeed);
    tags.goldBonus = mark('goldBonus', st.goldBonus / cap.goldBonus);
    tags.xpBonus = mark('xpBonus', this.getXpMultiplier() / cap.xpBonus);
    const cdBase = 1.25 + this._critDamageGrowth();
    tags.critDamage = mark('critDamage', (st.critDamage / cdBase) / cap.critDamage);
    return tags;
  }

  /**
   * 统一难度乘数（v9.25）：关卡难度 × 波次递增。
   * 所有敌方单位必须经由本方法取乘数。
   * v9.29：难度来源优先 waveManager 的当前档（无尽模式每波变化），其次 levelRuntime。
   */
  _difficultyMult() {
    const lv = this.waveManager?.isEndless
      ? (this.composer.levelForStage(this.waveManager.stage)?.difficulty ?? 1)
      : (this.levelRuntime?.difficulty ?? 1);
    const wave = this.waveManager?.currentWave ?? 1;
    return lv * (1 + (wave - 1) * this.balance.difficultyScalePerWave);
  }

  /** BOSS 召唤的小怪（顶部随机列） */
  _spawnMinion(enemyId) {
    const cfg = this.enemyConfigs.find(c => c.id === enemyId) || this.enemyConfigs[0];
    const col = 1 + Math.floor(this.rng.next() * (GRID.COLS - 2));
    const m = new Enemy(cfg, col, 0, this._difficultyMult(), this.rng);
    // v9.50 召唤物走"预警圈召唤"（BOSS 召唤本来就该有仪式感）
    m.beginSpawnAnim('summon');
    this.events.push({ type: 'spawnWarn', x: m.col, y: m.row, duration: 0.6, kind: 'summon' });
    this.enemies.push(m);
  }

  /**
   * v9.50 出场方式决策（随机混合，按体型分流）：
   *   飞行系（fly 行为 / 鱼）→ 80% 侧飞（从屏幕左/右外飞入），20% 顶部
   *   精英            → 预警圈召唤（先红圈 0.6s，再从圈里冒出）
   *   地面怪          → 顶部 45% / 钻地 30%（随机出现在第 2~6 行）/ 空降 25%（带伞飘落）
   * 顶部出场无动画（原行为）；其余在 push 前设置 spawnAnim，并推 spawnWarn 事件给渲染层。
   */
  _applySpawnStyle(enemy) {
    const isFlyer = enemy.behavior?.type === 'fly' || enemy.configId === 'enemy_fish';
    const r = this.rng.next();
    if (enemy.elite) {
      enemy.row = 1 + this.rng.next() * 2; // 精英不在 row 0 顶边出现（预警圈需要落在场地内）；行程平衡见下方钻地注释
      enemy.beginSpawnAnim('summon', { duration: 0.6 });
      this.events.push({ type: 'spawnWarn', x: enemy.col, y: enemy.row, duration: 0.6, kind: 'summon' });
      return;
    }
    if (isFlyer) {
      if (r < 0.8) {
        const fromLeft = this.rng.next() < 0.5;
        enemy.row = 0.5 + this.rng.next() * 2.5; // 飞行高度随机
        enemy.beginSpawnAnim('side', { fromCol: fromLeft ? -1.5 : GRID.COLS + 0.5 });
        this.events.push({ type: 'spawnWarn', x: enemy.col, y: enemy.row, duration: 0.7, kind: 'side', fromLeft });
      }
      return;
    }
    if (r < 0.45) return; // 顶部（原行为）
    if (r < 0.75) {
      // 钻地：在场地中上部随机行冒出。
      // 行程平衡：普通僵尸 1.5 格/s，从 row 0 到墙 8s；钻地最多从 row 3 出发 → 6s + 0.55s 出场不可攻击 ≈ 6.55s，
      // 比顶部只快 ~18%，且预警圈+出场时间让玩家有反应窗口，不至于"突然出现在脸前"。
      enemy.row = 1 + this.rng.next() * 2; // 1~3
      enemy.beginSpawnAnim('burrow');
      this.events.push({ type: 'spawnWarn', x: enemy.col, y: enemy.row, duration: 0.55, kind: 'burrow' });
    } else {
      // 空降：带伞从上方飘到目标行（预警圈画在落点 = targetRow，不是当前空中位置）
      enemy.row = 1 + this.rng.next() * 1.5; // 1~2.5
      enemy.beginSpawnAnim('airdrop');
      this.events.push({ type: 'spawnWarn', x: enemy.col, y: enemy.spawnAnim.targetRow, duration: 0.9, kind: 'airdrop' });
    }
  }

  /**
   * 驻墙攻击结算（v9.62 唯一入口）：扣墙血 → wallHit 事件 → 致死判定。
   * 入场一击（firstHit）记 leakedThisWave（完美波/无尽跳关口径）。
   * 撞墙/自爆、BOSS 驻墙攻击都必须过这里——别在别处写 lives -=。
   */
  _siegeAttack(e, { firstHit = false, siegeCfg } = {}) {
    if (this.invulnTimer > 0) return; // 无敌期免伤（不重置 siegeTimer——调用方已重置）
    let wallDamage = this._getWallDamage(e);
    const explode = e.behavior?.type === 'explode' ? e.behavior : null;
    if (explode && !e.exploded) {
      e.exploded = true;
      wallDamage += 3; // 自爆额外墙伤 + 立即自毁（自爆怪的设计：一次性引爆，不驻墙）
      // v9.76：补 skill 标记——aoeImpact 无 skill 字段会被 GameScene 当连锁爆炸放闷爆音
      this.events.push({ type: 'aoeImpact', x: e.col, y: e.row, radius: explode.radius, color: 0xff6600, skill: '_explodeSiege' });
      e.hp = 0; e.alive = false; this._onKill(e);
    }
    // BOSS 驻墙单次伤害折算（入场一击也折算）：否则 10~12 每 3s 一击，墙 20~32 血撑不过一分钟，漏 BOSS 即死局
    if (e.isBoss) wallDamage *= siegeCfg?.bossDamageScale ?? 0.4;
    wallDamage = this._wallDamageAfterReduce(wallDamage);
    // v9.39 防线格挡（bracer_block）：格挡不扣血，并对砸墙敌人反击
    if (!this.gemSpecials) this.getResolvedStats(); // 首次结算前也要能读到 gemSpecials
    const sp = this.gemSpecials;
    if (sp?.wallBlock > 0) {
      if (this._wallBlockMax !== sp.wallBlock) { this._wallBlockMax = sp.wallBlock; this._wallBlockLeft = sp.wallBlock; }
      if (this._wallBlockLeft > 0) {
        this._wallBlockLeft--;
        wallDamage = 0;
        this.events.push({ type: 'wallBlock', x: e.col, y: e.row, left: this._wallBlockLeft });
        if (!e.isBoss) { e.hp = 0; e.alive = false; this._onKill(e); }
        else { const r = this._hitEnemy(e, e.maxHp * 0.1, { skill: 'wallBlock' }); if (r.killed) this._onKill(e); }
      }
    }
    this._spendWallHp(wallDamage);
    if (firstHit) this.leakedThisWave++; // 只在首次接触墙记一次（完美波/无尽跳关语义不变）
    this.events.push({ type: 'wallHit', damage: wallDamage, enemyId: e.id, col: e.col, row: e.row });
    if (this.lives <= 0) this.gameOver = true;
  }

  /**
   * 敌人撞墙伤害：小怪 1，中怪 2，大体型怪 4；BOSS 用配置覆盖。
   * 墙血 balance.json 的 startingLives 即墙 HP（默认 20）。
   */
  _getWallDamage(enemy) {
    if (enemy.wallDamageOverride) return enemy.wallDamageOverride;
    const hp = enemy.maxHp;
    let dmg = hp >= 400 ? 4 : hp >= 150 ? 2 : 1;
    return dmg + (enemy.wallDamageBonus || 0); // v9.8 精英怪撞墙加成
  }

  /**
   * 城墙受击减伤唯一口径（v9.53k）：wallHp 词条每 1000 点减伤 1%（v9.77 重标定），封顶 balance.wallCap.reduceMax（默认 12%；
   * 此前每 100 点减 1% 封顶 50%——旧词条动辄上千点直接顶满 50%，减伤沦为常驻Buff）。
   * 撞墙/自爆、BOSS 远程弹、solarFlare 环境灼烧都必须过这里——此前后两者直接扣 lives，
   * 同一件装备对"谁打的墙"给出两种结果。
   *
   * v9.65 输出量化到 0.1：减伤折算可整除落 1 位小数——否则 lives 连减累积浮点尾数
   * （19.999999999…），HUD 🛡️ 直接显示整串（玩家："城墙的血被扣了之后会出现很多位小数"）。
   */
  _wallDamageAfterReduce(rawDamage) {
    const capCfg = this.balance.wallCap || {};
    const maxReduce = capCfg.reduceMax ?? 0.12;
    const reduce = Math.min(maxReduce, (this.wallHpBonusFlat || 0) / 1000); // ×0.1%/点（v9.77 重标定，见上）
    if (reduce <= 0) return Math.round(rawDamage * 10) / 10;
    return Math.max(1, Math.round(rawDamage * (1 - reduce) * 10) / 10);
  }

  /**
   * 扣墙血唯一出口（v9.65）：伤害经 _wallDamageAfterReduce 折算后在此扣减，
   * 结果量化到 0.1——减法本身也会产生浮点尾数（18.9 - 4.4 = 14.5000…02），
   * 只量化伤害不量化 lives，连减几轮后 HUD 🛡️ 仍会拖出一串 9（玩家实测反馈）。
   * 别在别处写 lives -=（铁律同 _wallDamageAfterReduce）。
   */
  _spendWallHp(damage) {
    this.lives = Math.max(0, Math.round((this.lives - damage) * 10) / 10);
  }

  togglePause() { this.paused = !this.paused; return this.paused; }

  /**
   * 执行复活（ReviveSystem 校验扣费后调用）。
   * 墙血回 50%、清屏敌人、无敌。返回 false 表示参数无效。
   */
  applyRevive({ wallHpRestorePct = 0.5, clearEnemies = true, invulnSeconds = 1.5 } = {}) {
    if (!this.gameOver) return false;
    this.gameOver = false;
    this.lives = Math.max(1, Math.round(this.wallHpMax * wallHpRestorePct));
    if (clearEnemies) {
      this.enemies = [];
      this.projectiles = [];
      this._enemyShots = [];
      this._roarPendings = [];
      this.groundZones.zones = [];
      // 幽灵 BOSS：enemies 清空后 BossManager 仍持有 alive=true 的 BOSS 引用，会继续召唤/发射——必须一并清除
      this.bossManager.clear();
      this.arena = null;
      this.waveManager.spawnQueue = [];
      this.waveManager.endWave();
      // 复活重打当前波（而非 currentWave++ 开新波）：终波（BOSS 波）死亡复活若开新波，currentWave 会越过 totalWaves，
      // 既多打一波又因 fallback 重刷 BOSS；普通波同理应重打而非跳过
      if (this.waveManager.currentWave > 0) this.waveManager.currentWave--;
      this.waveCountdown = Math.max(this.waveCountdown, 3);
    }
    this.invulnTimer = invulnSeconds;
    this.events.push({ type: 'revive' });
    return true;
  }

  /** 关卡通关钻石首奖（由 GameScene 在通关结算时调用一次） */
  grantDiamondReward(amount) {
    this.diamondEarned = (this.diamondEarned || 0) + amount;
  }
  toggleSpeed() { this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 3 : 1; return this.speed; }
  getWaveInfo() { return { wave: this.waveManager.currentWave, active: this.waveManager.waveActive, remaining: this.waveManager.spawnQueue.length + this.enemies.length }; }
  /** 升级三选一：转发给 Player（技能解锁 / 属性卡→Modifier 管线），并清除升级待处理标记 */
  applyUpgrade(option) {
    const r = this.player.applyUpgrade(option);
    this.pendingLevelUp = false;
    return r;
  }
  getUpgradeOptions(n = 3) { return this.player.getUpgradeOptions(n, this.rng); }
  equipItem(i) { const r = this.equipmentManager.equip(i); this.pendingItem = null; return r; }
  skipItem() { this.pendingItem = null; }
  /** 结算时处理暂存装备：穿（入全局仓库+穿戴槽）或分解（折金币入本局收益） */
  resolveLoot(item, { wear = true } = {}) {
    this.pendingLoot = this.pendingLoot.filter(i => i !== item);
    return { item, wear };
  }
  getEquipmentInfo() { return { inventory: this.equipmentManager.getInventory(), maxSlots: this.equipmentManager.maxSlots }; }
}
