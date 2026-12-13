/**
 * v9.38 服务端鉴权回归（node:test，起真实 express 实例打 HTTP）
 *
 * 覆盖的安全缺陷（此前全部存在）：
 *  - 存档接口零鉴权：知道 slotId（u1）即可 GET/PUT/DELETE 任意玩家存档
 *  - vip/info 的 playerId 直接拼文件路径 → 路径穿越
 *  - redeem 的 playerId 由请求体自报 → 可给任意人加 VIP/冒领记录
 *  - /auth/slot 无鉴权 → 暴露"用户名→存档文件名"映射
 *  - TOKEN_SECRET 进程级 → 重启全员重登
 *
 * 数据目录经 LASTLINE_DATA_DIR 指向临时目录，不触碰真实存档。
 * 注意：env 必须在 import service 模块之前设置（数据目录是模块级常量）。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const TMP = fsSync.mkdtempSync(path.join(os.tmpdir(), 'lastline-srv-'));
process.env.LASTLINE_DATA_DIR = TMP;
// 不设 LASTLINE_TOKEN_SECRET：走"首次生成并落盘"路径，才能验证密钥持久化

const { createApp } = await import('../src/app.js');
const { AuthService } = await import('../src/services/AuthService.js');
const { VipService } = await import('../src/services/VipService.js');
const { SaveService } = await import('../src/services/SaveService.js');

let server, BASE;

/** 起真实 HTTP 服务（随机端口） */
function listen(app) {
  return new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve({ server: s, port: s.address().port }));
  });
}

async function call(method, url, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${url}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* 空 body */ }
  return { status: res.status, json };
}

async function registerAndLogin(name, password = 'pass1234') {
  const r = await call('POST', '/api/auth/register', { body: { username: name, password } });
  if (!r.json?.success) {
    const l = await call('POST', '/api/auth/login', { body: { username: name, password } });
    return l.json;
  }
  return r.json;
}

before(async () => {
  await fs.mkdir(path.join(TMP, 'codes'), { recursive: true });
  // 一个多次码（maxUses=2）+ 一个单次码
  await fs.writeFile(path.join(TMP, 'codes', 'MULTI-TEST1.json'), JSON.stringify({ code: 'MULTI-TEST1', type: 'diamond', amount: 10, maxUses: 2, vipExp: 0 }));
  await fs.writeFile(path.join(TMP, 'codes', 'SINGLE-TEST.json'), JSON.stringify({ code: 'SINGLE-TEST', type: 'vip', amount: 0, vipExp: 100 }));
  const r = await listen(createApp());
  server = r.server; BASE = `http://127.0.0.1:${r.port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
  await fs.rm(TMP, { recursive: true, force: true });
});

// ===== 存档接口鉴权 =====
test('save: 无 token → 401（GET/PUT/DELETE 全部拦截）', async () => {
  for (const m of ['GET', 'PUT', 'DELETE']) {
    const r = await call(m, '/api/save/u1', m === 'PUT' ? { body: { global: {} } } : {});
    assert.equal(r.status, 401, `${m} 应 401`);
    assert.equal(r.json.error, 'unauthorized');
  }
});

test('save: 伪造/篡改 token → 401', async () => {
  const u = await registerAndLogin('alice');
  const [body, sig] = u.token.split('.');
  // 篡改载荷：把 userId 改成别人的
  const forgedPayload = Buffer.from(JSON.stringify({ userId: 'u1', username: '亮亮', exp: Date.now() + 1e8 })).toString('base64url');
  const r = await call('GET', '/api/save/u1', { token: `${forgedPayload}.${sig}` });
  assert.equal(r.status, 401);
  // 纯垃圾 token
  const r2 = await call('GET', '/api/save/u1', { token: 'garbage.token' });
  assert.equal(r2.status, 401);
});

test('save: 已登录也只能读写删自己的槽——访问他人槽 → 403', async () => {
  const a = await registerAndLogin('alice');   // 已注册，登录拿 token
  const b = await registerAndLogin('bob');
  assert.notEqual(a.userId, b.userId);
  // bob 写自己的档
  const put = await call('PUT', `/api/save/${b.userId}`, { token: b.token, body: { global: { gold: 5 }, version: 2 } });
  assert.equal(put.status, 200);
  // alice 试图读/写/删 bob 的档
  assert.equal((await call('GET', `/api/save/${b.userId}`, { token: a.token })).status, 403);
  assert.equal((await call('PUT', `/api/save/${b.userId}`, { token: a.token, body: { global: { gold: 999 } } })).status, 403);
  assert.equal((await call('DELETE', `/api/save/${b.userId}`, { token: a.token })).status, 403);
  // bob 的档未被篡改
  const again = await call('GET', `/api/save/${b.userId}`, { token: b.token });
  assert.equal(again.status, 200);
  assert.equal(again.json.global.gold, 5);
  // 公共槽 "1" 也不许任何人碰（v9.2c 亮亮档被覆盖事故的源头）
  assert.equal((await call('PUT', '/api/save/1', { token: a.token, body: { global: {} } })).status, 403);
});

test('save: 非法 slotId → 400；PUT 非对象 body → 400', async () => {
  const a = await registerAndLogin('alice');
  // 路径穿越形态在路由层就被正则拦（即便 token 是自己的也拦）
  const r = await call('GET', '/api/save/..%2Fusers', { token: a.token });
  assert.ok(r.status === 400 || r.status === 403, `got ${r.status}`);
  const r2 = await call('PUT', `/api/save/${a.userId}`, { token: a.token, body: [1, 2, 3] });
  assert.equal(r2.status, 400);
  const r3 = await call('PUT', `/api/save/${a.userId}`, { token: a.token, body: 'not-an-object' });
  assert.equal(r3.status, 400);
});

// ===== v9.47 存档结构校验 =====
/** 一份"满形状"合法存档：覆盖客户端实际写入的全部顶层键与嵌套结构 */
function legalSave() {
  return {
    version: 2,
    global: {
      levels: { 'g_attack': 3 }, gold: 12345, diamond: 648, ownedRefIds: [], pity: 0, totalPulls: 42,
      levelProgress: { 'S1-01': { cleared: true, stars: 3 } }, storySeen: { intro: true }, petsBar: [],
      equipped: { weapon: 'e1202', helmet: 'e1067', coat: 'e1107', bracers: 'e1168', pants: 'e1209', shoes: 'e1207' },
      equipment: {
        inventory: [
          { uid: 'e1202', slot: 'weapon', tier: 12, quality: 'rainbow', affixes: [
            { poolId: 'atk', name: '攻击力', stat: 'baseAttack', type: 'add', value: 16, pct: false, locked: true },
            { poolId: 'fireatk', name: '火系攻击', stat: 'element_fire', type: 'special', value: 15, pct: true, locked: false },
          ] },
          { uid: 'e1', slot: 'coat', tier: 1, quality: 'white', affixes: [] },
        ],
        nextUid: 1203, forgeLevels: { weapon: 10, helmet: 3 }, forgeStones: 520, gunNotes: 44, equipped: {},
        gunResearch: { level: 7 },
      },
      gems: { collection: { g1: { affixId: 'atk', quality: 6 } }, sockets: { weapon: ['g1', null] }, nextUid: 2 },
      mercs: { owned: { flame: { level: 5, star: 3 } }, deployed: ['flame', 'sniper'] },
      daily: { lastClaimDate: '2026-12-12', streakDay: 6 }, vip: { vipLevel: 15, vipExp: 40000, goldBonus: 0 },
    },
  };
}

test('save: 合法满形状存档通过校验并落盘（不误伤）', async () => {
  const v = await import('../src/middleware/validateSave.js');
  const u = await registerAndLogin('ok_' + Date.now());
  const body = legalSave();
  // 未知顶层键/嵌套键应被容忍（向前兼容）
  body.global.futureField = { whatever: 1 };
  body.global.equipment.futureNested = 'x';
  const r = await call('PUT', `/api/save/${u.userId}`, { token: u.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const back = await call('GET', `/api/save/${u.userId}`, { token: u.token });
  assert.equal(back.status, 200);
  assert.equal(back.json.global.gold, 12345);
  assert.equal(back.json.global.equipment.inventory.length, 2);
  // 客户端最常见的最小合法形态也要通过
  const min = await registerAndLogin('mn_' + Date.now());
  assert.equal((await call('PUT', `/api/save/${min.userId}`, { token: min.token, body: { global: {}, version: 2 } })).status, 200);
  assert.equal((await call('PUT', `/api/save/${min.userId}`, { token: min.token, body: { global: { levels: {} } } })).status, 200);
  // 真实存档回归（v9.47 验证时抓到）：老玩家档里有旧 3 槽时代遗留的 forgeLevels.accessory——
  // 引擎按合法部位读取、对它是惰性的；校验器若按键名拒绝，老玩家一保存就 400 进度全丢
  const legacy = legalSave();
  legacy.global.equipment.forgeLevels = { weapon: 10, accessory: 4, armor: 2 };
  assert.equal(v.validateSaveBody(legacy).ok, true, JSON.stringify(v.validateSaveBody(legacy)));
});

test('save: 畸形存档被拒 400 且不覆盖磁盘上的旧档', async () => {
  const v = await import('../src/middleware/validateSave.js');
  const cases = [
    ['no global', { version: 2 }],
    ['global is array', { global: [] }],
    ['global is string', { global: 'oops' }],
    ['equipped value is object', { global: { equipped: { weapon: { uid: 'e1' } } } }],
    ['equipped unknown slot', { global: { equipped: { ring: 'e1' } } }],
    ['inventory not array', { global: { equipment: { inventory: {} } } }],
    ['inventory item not object', { global: { equipment: { inventory: ['e1'] } } }],
    ['affix value NaN-like string', { global: { equipment: { inventory: [{ uid: 'e1', affixes: [{ stat: 'atk', value: '16' }] }] } } }],
    ['gold negative', { global: { gold: -5 } }],
    ['diamond string', { global: { diamond: '648' } }],
    ['vipExp negative', { global: { vip: { vipExp: -1 } } }],
    ['gems.sockets array', { global: { gems: { sockets: [] } } }],
    ['mercs.deployed object', { global: { mercs: { deployed: {} } } }],
    ['unsupported version', { global: {}, version: 1 }],
    ['inventory too many', { global: { equipment: { inventory: Array.from({ length: 5001 }, () => ({ uid: 'x' })) } } }],
  ];
  for (const [name, body] of cases) {
    const r = v.validateSaveBody(body);
    assert.equal(r.ok, false, `应拒绝：${name}`);
    assert.match(r.error, /Invalid save body/, name);
  }
  // 真实 JSON 往返里 NaN 会变成 null——同样要拒
  assert.equal(v.validateSaveBody(JSON.parse('{"global":{"gold":null}}')).ok, false);
  // 端到端：先存一份好档，再用畸形覆盖 → 400，读回仍是好档
  const u = await registerAndLogin('gd_' + Date.now());
  assert.equal((await call('PUT', `/api/save/${u.userId}`, { token: u.token, body: legalSave() })).status, 200);
  const bad = await call('PUT', `/api/save/${u.userId}`, { token: u.token, body: { global: { equipped: { weapon: 42 } } } });
  assert.equal(bad.status, 400);
  const back = await call('GET', `/api/save/${u.userId}`, { token: u.token });
  assert.equal(back.json.global.gold, 12345, '旧档必须原样保留');
  assert.equal(back.json.global.equipment.inventory.length, 2);
});

test('save: GET / 只返回当前用户自己的槽，不再暴露全服玩家 id', async () => {
  const b = await registerAndLogin('bob');
  const r = await call('GET', '/api/save/', { token: b.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, [b.userId]); // bob 已写过档；列表里绝不能出现 alice/others
  assert.equal((await call('GET', '/api/save/')).status, 401);
});

test('save: 404 语义保留（自己的槽但还没存过）', async () => {
  const c = await registerAndLogin('carol');
  const r = await call('GET', `/api/save/${c.userId}`, { token: c.token });
  assert.equal(r.status, 404);
});

// ===== 充值 / VIP =====
test('recharge: 无 token → 401；playerId 不再信任 body 自报', async () => {
  assert.equal((await call('POST', '/api/recharge/redeem', { body: { code: 'MULTI-TEST1', playerId: 'victim' } })).status, 401);
  assert.equal((await call('GET', '/api/recharge/vip/info?playerId=../../etc/passwd')).status, 401);
  assert.equal((await call('GET', '/api/recharge/history?playerId=x')).status, 401);
});

test('recharge: vip/info 路径穿越被堵（纵深防御）', async () => {
  // 服务层：非法 key 直接视为无档案，不读文件
  const v = new VipService();
  const info = await v.getVipInfo('../../../users');
  assert.equal(info.vipExp, 0);
  await assert.rejects(() => v.addVipExp('..\\..\\x', 100), /Invalid playerId/);
  // 注册时用户名就不允许路径字符
  const r = await call('POST', '/api/auth/register', { body: { username: '..\\/evil', password: 'pass1234' } });
  assert.equal(r.json.success, false);
  assert.match(r.json.error, /非法/);
  const r2 = await call('POST', '/api/auth/register', { body: { username: '..', password: 'pass1234' } });
  assert.equal(r2.json.success, false);
});

test('recharge: 兑换成功后 VIP 记在 token 身份名下，body 里的 playerId 被忽略', async () => {
  const mallory = await registerAndLogin('mallory');
  // mallory 试图把 VIP 加给 "亮亮"
  const r = await call('POST', '/api/recharge/redeem', { token: mallory.token, body: { code: 'SINGLE-TEST', playerId: '亮亮' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.playerId, 'mallory'); // 以 token 为准
  assert.equal(r.json.vipInfo.vipExp, 100);
  // 亮亮 的档案文件不存在；mallory 的存在
  await assert.rejects(() => fs.access(path.join(TMP, 'vip', '亮亮.json')));
  const mine = await call('GET', '/api/recharge/vip/info', { token: mallory.token });
  assert.equal(mine.json.vipExp, 100);
  // 单次码已用完 → 再兑报 already used
  const again = await call('POST', '/api/recharge/redeem', { token: mallory.token, body: { code: 'SINGLE-TEST' } });
  assert.equal(again.status, 400);
  assert.match(again.json.error, /already used/);
});

test('recharge: 多次码 maxUses 真正生效 + 同一玩家不可重复核销', async () => {
  const d = await registerAndLogin('dave');
  const e = await registerAndLogin('erin');
  const r1 = await call('POST', '/api/recharge/redeem', { token: d.token, body: { code: 'MULTI-TEST1' } });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  // 同一玩家再兑同一个多次码 → 拒绝（否则一人刷满次数）
  const dup = await call('POST', '/api/recharge/redeem', { token: d.token, body: { code: 'MULTI-TEST1' } });
  assert.equal(dup.status, 400);
  assert.match(dup.json.error, /already redeemed by this player/);
  // 第二个玩家可用（maxUses=2）
  const r2 = await call('POST', '/api/recharge/redeem', { token: e.token, body: { code: 'MULTI-TEST1' } });
  assert.equal(r2.status, 200);
  // 次数用尽
  const f = await registerAndLogin('frank');
  const r3 = await call('POST', '/api/recharge/redeem', { token: f.token, body: { code: 'MULTI-TEST1' } });
  assert.equal(r3.status, 400);
  assert.match(r3.json.error, /already used/);
});

// ===== auth =====
test('auth: /me 需 token，返回自己的 userId；/slot 等价且不能查别人', async () => {
  assert.equal((await call('GET', '/api/auth/me')).status, 401);
  assert.equal((await call('GET', '/api/auth/slot?username=bob')).status, 401); // 旧式无 token 查询被拦
  const b = await registerAndLogin('bob');
  const me = await call('GET', '/api/auth/me', { token: b.token });
  assert.equal(me.status, 200);
  assert.equal(me.json.userId, b.userId);
  assert.equal(me.json.slot, b.userId);
  // 带 token 但 query 里写别人 → 仍只返回自己
  const slot = await call('GET', '/api/auth/slot?username=alice', { token: b.token });
  assert.equal(slot.json.slot, b.userId);
});

test('auth: 过期 token → 401', async () => {
  // 直接用模块内签发函数造一个已过期的 token
  const auth = await import('../src/services/AuthService.js');
  const expired = auth._signToken({ userId: 'u1', username: 'x', exp: Date.now() - 1000 });
  assert.equal(auth._verifyToken(expired), null);
  assert.equal((await call('GET', '/api/save/u1', { token: expired })).status, 401);
});

// ===== 密钥持久化 =====
test('TOKEN_SECRET 持久化：落盘 + 重启后旧 token 仍有效', async () => {
  const secretFile = path.join(TMP, '.token-secret');
  const raw = await fs.readFile(secretFile, 'utf-8');
  assert.ok(raw.trim().length >= 64, '密钥文件应存在且足够长');
  // 模拟"服务端重启"：换新实例签 token，旧实例的 token 仍可验
  const a = await registerAndLogin('alice');
  assert.ok(AuthService.verifyToken(a.token), '当前实例可验');
  // 再起一个 app 实例（同一数据目录 → 读同一密钥文件），用它的路由验证旧 token
  const r2 = await listen(createApp());
  try {
    const res = await fetch(`http://127.0.0.1:${r2.port}/api/auth/me`, { headers: { Authorization: `Bearer ${a.token}` } });
    assert.equal(res.status, 200, '重启后的新实例应能验旧 token（密钥持久化）');
  } finally {
    await new Promise(r => r2.server.close(r));
  }
});

test('SaveService.listSlots 不再把 u1 这类用户槽过滤掉（此前 parseInt→NaN 全丢）', async () => {
  const svc = new SaveService();
  await svc.save('uZtest', { global: {} });
  const all = await svc.listSlots();
  assert.ok(all.includes('uZtest'), `应包含字符串槽 id，实际 ${JSON.stringify(all)}`);
  assert.deepEqual(await svc.listSlotsOf('uZtest'), ['uZtest']);
  assert.deepEqual(await svc.listSlotsOf('../etc'), []); // 非法 id 直接空
});

// ===== v9.47 移除自动补种 =====
test('v9.47c 无自动补种：全新数据目录启动后没有任何账号，旧固定测试账号/密码登录失败', async () => {
  // 隔离的全新数据目录（不碰本测试进程正在用的 TMP）
  const fresh = fsSync.mkdtempSync(path.join(os.tmpdir(), 'lastline-noseed-'));
  const prev = process.env.LASTLINE_DATA_DIR;
  process.env.LASTLINE_DATA_DIR = fresh;
  try {
    // 数据目录是模块级常量——用 query 参数强制重新加载一份 AuthService
    const mod = await import(`../src/services/AuthService.js?noseed=${Date.now()}`);
    const svc = new mod.AuthService();
    await svc._loadUsers(); // 此前这一步会以固定凭据自动注册种子账号
    const db = await svc._loadUsers();
    assert.deepEqual(Object.keys(db.users), [], '不应凭空出现任何账号');
    // 历史种子凭据（用户名+密码拆开写，避免完整明文对再次出现在入库文件里）
    const LEGACY_SEED_USER = ['亮', '亮'].join('');
    const LEGACY_SEED_PW = ['t', 'e', 's', 't'].join('');
    const legacy = await svc.login(LEGACY_SEED_USER, LEGACY_SEED_PW);
    assert.equal(legacy.success, false, '历史种子凭据不得能登录');
    assert.equal(legacy.error, '用户不存在');
    // 正常注册仍然工作
    const r = await svc.register('someone', 'pass1234');
    assert.equal(r.success, true);
    assert.equal((await svc.login('someone', 'pass1234')).success, true);
  } finally {
    if (prev === undefined) delete process.env.LASTLINE_DATA_DIR; else process.env.LASTLINE_DATA_DIR = prev;
    await fs.rm(fresh, { recursive: true, force: true });
  }
});

// ===== v9.47 登录限流 =====
test('RateLimiter：窗口内失败达上限后 blocked，窗口过期自动恢复，reset 清零', async () => {
  const { RateLimiter } = await import('../src/middleware/rateLimit.js');
  let t = 1_000_000;
  const rl = new RateLimiter({ max: 3, windowMs: 1000, now: () => t });
  const k = 'ip|user';
  assert.equal(rl.blocked(k), false);
  rl.hit(k); rl.hit(k);
  assert.equal(rl.blocked(k), false, '2 < 3 未达上限');
  rl.hit(k);
  assert.equal(rl.blocked(k), true, '3 次达上限');
  assert.ok(rl.retryAfterMs(k) > 0 && rl.retryAfterMs(k) <= 1000);
  // 时间前进超过窗口 → 旧失败过期
  t += 1001;
  assert.equal(rl.blocked(k), false, '窗口过期应恢复');
  assert.equal(rl.count(k), 0);
  // reset
  rl.hit(k); rl.hit(k);
  rl.reset(k);
  assert.equal(rl.count(k), 0);
  // 不同 key 互不影响
  rl.hit('other');
  assert.equal(rl.blocked('other'), false);
});

test('login: 同 IP+用户名连续失败 5 次后 429；成功登录清零；换个用户名不受影响', async () => {
  const { loginLimiter } = await import('../src/routes/auth.js');
  const victim = 'rlu_' + Date.now();
  await call('POST', '/api/auth/register', { body: { username: victim, password: 'right-pass' } });
  const bad = { username: victim, password: 'wrong' };
  // 前 5 次失败：401（密码错误），第 5 次记录后达到上限
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/api/auth/login', { body: bad });
    assert.equal(r.status, 401, `第 ${i + 1} 次失败应 401`);
  }
  // 第 6 次：即便密码正确也被 429（爆破被挡）
  const blocked = await call('POST', '/api/auth/login', { body: { username: victim, password: 'right-pass' } });
  assert.equal(blocked.status, 429);
  assert.match(blocked.json.error, /次数过多/);
  // 其他用户名不受影响
  const otherName = 'rlo_' + Date.now();
  const other = await call('POST', '/api/auth/register', { body: { username: otherName, password: 'pass1234' } });
  assert.equal(other.status, 200, `register other: ${other.status} ${JSON.stringify(other.json)}`);
  const otherLogin = await call('POST', '/api/auth/login', { body: { username: otherName, password: 'pass1234' } });
  assert.equal(otherLogin.status, 200, `login other: ${otherLogin.status} ${JSON.stringify(otherLogin.json)}`);
  assert.ok(otherLogin.json.token, '别的账号应能正常登录');
  // 人工清零后（模拟窗口过期）正确密码可登录
  loginLimiter.reset(`${'127.0.0.1'}|${victim}`);
  const ok = await call('POST', '/api/auth/login', { body: { username: victim, password: 'right-pass' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.token);
});

// ===== v9.47 改密 / 删号需 token =====
test('change-password / delete-account: 无 token → 401（此前零鉴权，body 自报 username 即可操作）', async () => {
  const r1 = await call('POST', '/api/auth/change-password', { body: { username: 'anyone', oldPassword: 'x', newPassword: 'yyyy' } });
  assert.equal(r1.status, 401);
  const r2 = await call('POST', '/api/auth/delete-account', { body: { username: 'anyone', password: 'x' } });
  assert.equal(r2.status, 401);
});

test('change-password: 以 token 身份为准，body 指向他人 → 403；改密后旧密码失效、新密码可登录', async () => {
  const name = 'cp_' + Date.now();
  const u = await registerAndLogin(name, 'old-pass-1');
  // body 写别人 → 403，且不改动任何密码
  const forbid = await call('POST', '/api/auth/change-password', { token: u.token, body: { username: 'alice', oldPassword: 'x', newPassword: 'hacked123' } });
  assert.equal(forbid.status, 403);
  // 不传 username（客户端旧版形态）→ 以 token 为准，正常改密
  const ok = await call('POST', '/api/auth/change-password', { token: u.token, body: { oldPassword: 'old-pass-1', newPassword: 'new-pass-2' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal((await call('POST', '/api/auth/login', { body: { username: name, password: 'old-pass-1' } })).status, 401);
  const relogin = await call('POST', '/api/auth/login', { body: { username: name, password: 'new-pass-2' } });
  assert.equal(relogin.status, 200);
});

test('delete-account: 需 token + 密码；删除后存档与账号一并消失，旧 token 对应账号不能再登录', async () => {
  const name = 'del_' + Date.now();
  const u = await registerAndLogin(name, 'del-pass-1');
  // 先写一份存档
  await call('PUT', `/api/save/${u.userId}`, { token: u.token, body: { global: { gold: 42 }, version: 2 } });
  // body 指向他人 → 403，自己账号仍在
  assert.equal((await call('POST', '/api/auth/delete-account', { token: u.token, body: { username: 'bob', password: 'x' } })).status, 403);
  // 密码错 → 400
  assert.equal((await call('POST', '/api/auth/delete-account', { token: u.token, body: { password: 'wrong' } })).status, 400);
  // 正确删除
  const ok = await call('POST', '/api/auth/delete-account', { token: u.token, body: { password: 'del-pass-1' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.saveDeleted, true);
  await assert.rejects(() => fs.access(path.join(TMP, 'saves', `${u.userId}.json`)));
  assert.equal((await call('POST', '/api/auth/login', { body: { username: name, password: 'del-pass-1' } })).json.success, false);
});
