import { RemoteSaveRepository } from './RemoteSaveRepository.js';
import { AuthClient } from './AuthClient.js';

/**
 * SyncedSaveRepository: v9.3 纯远端（localStorage 已按需求完全移除，断网即不可写）。
 * 保留类名以兼容现有调用方；load/save 直通远端，失败上抛由调用方决策。
 *
 * v9.38 鉴权：服务端对存档接口校验 token。401（token 失效/被吊销/密钥轮换）时清本地会话，
 * 下次进入 MenuScene 会回到登录页——否则玩家会"看似在玩但一直存不上"而不自知。
 */
export class SyncedSaveRepository {
  constructor() {
    this.remote = new RemoteSaveRepository();
    this.lastRemoteError = null;
    this.lastRemoteStatus = 0; // 最近一次失败的 HTTP 状态码（0=网络不可达）
  }

  _record(e, fallback) {
    this.lastRemoteError = e?.message || fallback;
    this.lastRemoteStatus = Number(e?.status) || 0;
    if (this.lastRemoteStatus === 401) AuthClient.clearSession();
  }

  async load(slotId) {
    try {
      const r = await this.remote.load(slotId);
      this.lastRemoteError = null; this.lastRemoteStatus = 0;
      return r;
    } catch (e) {
      this._record(e, 'remote load failed');
      return null;
    }
  }

  async save(slotId, data) {
    try {
      await this.remote.save(slotId, data);
      this.lastRemoteError = null; this.lastRemoteStatus = 0;
    } catch (e) {
      this._record(e, 'remote save failed');
      // 静默（离线时进度不落盘，与"断网不可玩"一致）；调用方不阻塞
    }
    return { success: !this.lastRemoteError };
  }

  async delete(slotId) {
    await this.remote.delete(slotId);
  }

  async listSlots() {
    return this.remote.listSlots();
  }
}
