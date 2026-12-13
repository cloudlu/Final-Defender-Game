import express from 'express';
import { AuthService } from '../services/AuthService.js';
import { requireAuth } from '../middleware/auth.js';
import { RateLimiter, authRateKey } from '../middleware/rateLimit.js';

const router = express.Router();
const authService = new AuthService();

/**
 * v9.47 登录失败限流：同 IP+用户名 1 分钟内失败 5 次后拒绝（429），成功登录清零。
 * 只对**失败**计数——正常玩家输错一两次不受影响。
 */
export const loginLimiter = new RateLimiter({ max: 5, windowMs: 60_000 });

router.post('/register', async (req, res) => {
  const { username, password } = req.body || {};
  const r = await authService.register(username, password);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  const key = authRateKey(req, username);
  if (loginLimiter.blocked(key)) {
    return res.status(429).json({ success: false, error: '尝试次数过多，请稍后再试' });
  }
  const r = await authService.login(username, password);
  if (!r.success) {
    loginLimiter.hit(key);
    return res.status(401).json(r);
  }
  loginLimiter.reset(key);
  res.json(r);
});

/** v9.38：登录/注册响应已直接返回 userId（= 存档槽），客户端不再需要本接口。
 *  保留以兼容旧客户端，但必须带 token 且只能查自己——此前无鉴权，暴露"用户名→userId(存档文件名)"映射。 */
router.get('/me', requireAuth, async (req, res) => {
  res.json({ success: true, userId: req.auth.userId, username: req.auth.username, slot: req.auth.userId });
});

// 兼容旧客户端的 /slot：等价于 /me（只返回自己）
router.get('/slot', requireAuth, async (req, res) => {
  res.json({ slot: req.auth.userId });
});

/**
 * 修改密码（需旧密码验证）。
 * v9.47：挂 requireAuth，用户名取 token 身份——此前无 token 且信任 body 自报 username，
 * 与 v9.38「身份一律以 token 为准」口径不一致（知道用户名+密码即可在任意会话操作）。
 * body 里的 username 若存在必须与 token 一致，否则 403（防误操作别人的号）。
 */
router.post('/change-password', requireAuth, async (req, res) => {
  const { username, oldPassword, newPassword } = req.body || {};
  if (username != null && String(username).trim() !== req.auth.username) {
    return res.status(403).json({ success: false, error: '只能修改当前登录账号的密码' });
  }
  const r = await authService.changePassword(req.auth.username, oldPassword, newPassword);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

/** 删除账号（需密码二次确认，连同存档一并删除，不可恢复）。v9.47 同上：token 身份为准 */
router.post('/delete-account', requireAuth, async (req, res) => {
  const { username, password } = req.body || {};
  if (username != null && String(username).trim() !== req.auth.username) {
    return res.status(403).json({ success: false, error: '只能删除当前登录账号' });
  }
  const r = await authService.deleteAccount(req.auth.username, password);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

export { router as authRoutes };
