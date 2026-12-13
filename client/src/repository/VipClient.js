import { authHeaders } from './authHeaders.js';

/**
 * VipClient: 充值码 / VIP 等级 API 封装。
 * 联网失败时游戏继续（全部 try/catch 返回 null / 本地缓存），不阻塞玩法。
 * v9.38：带 Bearer token；playerId 由服务端从 token 解析（username），客户端传参仅作兼容、服务端忽略。
 */
const BASE_URL = '/api/recharge';

export class VipClient {
  constructor(playerId = 'player1') {
    this.playerId = playerId;
  }

  async getVipInfo() {
    try {
      const res = await fetch(`${BASE_URL}/vip/info`, { headers: authHeaders() });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null; // 联网/服务端不可达
    }
  }

  /**
   * 充值码核销。
   * @returns {{ success, type, amount, vipExp, vipInfo? }|{ success:false, error }|null（联网不可达）
   */
  async redeem(code) {
    try {
      const res = await fetch(`${BASE_URL}/redeem`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { success: false, error: data.error || (res.status === 401 ? '未登录或登录已失效' : '兑换失败') };
      return data;
    } catch {
      return null;
    }
  }
}
