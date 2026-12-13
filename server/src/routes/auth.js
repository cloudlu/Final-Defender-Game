import express from 'express';
import { AuthService } from '../services/AuthService.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();
const authService = new AuthService();
router.post('/register', async (req, res) => {
  const { username, password } = req.body || {};
  const r = await authService.register(username, password);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  const r = await authService.login(username, password);
  if (!r.success) return res.status(401).json(r);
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

/** 修改密码（需旧密码验证） */
router.post('/change-password', async (req, res) => {
  const { username, oldPassword, newPassword } = req.body || {};
  const r = await authService.changePassword(username, oldPassword, newPassword);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

/** 删除账号（需密码二次确认，连同存档一并删除，不可恢复） */
router.post('/delete-account', async (req, res) => {
  const { username, password } = req.body || {};
  const r = await authService.deleteAccount(username, password);
  if (!r.success) return res.status(400).json(r);
  res.json(r);
});

export { router as authRoutes };
