import { ISaveRepository } from './ISaveRepository.js';
import { authHeaders } from './authHeaders.js';

const BASE_URL = '/api';

/** 带 HTTP 状态码的错误（SyncedSaveRepository 据 status===401 清会话） */
function httpError(prefix, res) {
  const hint = res.status === 401 ? '（未登录或登录已失效）' : res.status === 403 ? '（无权访问该存档）' : '';
  const e = new Error(`${prefix}: ${res.status}${hint}`);
  e.status = res.status;
  return e;
}

/**
 * RemoteSaveRepository: saves to server via HTTP.
 * v9.38：全部请求带 Bearer token；服务端只允许读写删 token 身份自己的槽（slotId 必须等于 userId）。
 */
export class RemoteSaveRepository extends ISaveRepository {
  async load(slotId) {
    const res = await fetch(`${BASE_URL}/save/${slotId}`, { headers: authHeaders() });
    if (res.status === 404) return null;
    if (!res.ok) throw httpError('Failed to load save', res);
    return res.json();
  }

  async save(slotId, data) {
    const res = await fetch(`${BASE_URL}/save/${slotId}`, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(data),
    });
    if (!res.ok) throw httpError('Failed to save', res);
    return res.json();
  }

  async delete(slotId) {
    const res = await fetch(`${BASE_URL}/save/${slotId}`, { method: 'DELETE', headers: authHeaders() });
    if (!res.ok) throw httpError('Failed to delete save', res);
  }

  async listSlots() {
    // v9.38：此前请求 /api/saves（服务端挂在 /api/save）→ 永远 404；且服务端只返回当前用户自己的槽
    const res = await fetch(`${BASE_URL}/save/`, { headers: authHeaders() });
    if (!res.ok) throw httpError('Failed to list saves', res);
    return res.json();
  }
}
