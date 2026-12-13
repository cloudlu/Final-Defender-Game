import { IRechargeRepository } from './IRechargeRepository.js';
import { authHeaders } from './authHeaders.js';

const BASE_URL = '/api';

/**
 * CodeRechargeRepository: redeems codes via server API.
 * v9.38：带 Bearer token；playerId 由服务端从 token 解析，本层传参仅作兼容。
 */
export class CodeRechargeRepository extends IRechargeRepository {
  async redeem(code, playerId) {
    const res = await fetch(`${BASE_URL}/recharge/redeem`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || 'Redeem failed');
    }
    return res.json();
  }

  async getHistory(playerId) {
    const res = await fetch(`${BASE_URL}/recharge/history`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Failed to get history');
    return res.json();
  }

  async getVipInfo(playerId) {
    const res = await fetch(`${BASE_URL}/recharge/vip/info`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Failed to get VIP info');
    return res.json();
  }
}
