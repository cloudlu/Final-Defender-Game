/**
 * v9.38 鉴权头：存档 / 充值 / VIP 接口统一要求 `Authorization: Bearer <token>`。
 * 服务端此前对这些接口零鉴权（知道 slotId 即可读写删任意玩家存档），本轮全部加 token。
 * token 唯一来源 = AuthClient 的持久化会话（lastline_session）；未登录返回 null，调用方应直接短路。
 */
import { AuthClient } from './AuthClient.js';

export function authHeaders(extra = {}) {
  const token = AuthClient.getSession()?.token;
  const h = { ...extra };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export function authToken() {
  return AuthClient.getSession()?.token || null;
}
