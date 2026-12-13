import { AuthService } from '../services/AuthService.js';

/**
 * v9.38 鉴权中间件：存档 / 充值 / VIP 接口此前**完全不校验 token**——
 * 知道 slotId（如 u1）即可 GET/PUT/DELETE 任意玩家存档；redeem 的 playerId 由请求体自报；
 * vip/info 的 playerId 直接拼文件路径可穿越。
 *
 * 约定：请求头 `Authorization: Bearer <token>`；有效则挂 `req.auth = { userId, username }`，
 * 无效/缺失/过期统一 401 `{ error: 'unauthorized' }`。身份一律以 token 为准，不再信任 body/query 自报。
 */
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = token ? AuthService.verifyToken(token) : null;
  if (!payload) return res.status(401).json({ error: 'unauthorized' });
  req.auth = { userId: payload.userId, username: payload.username };
  next();
}
