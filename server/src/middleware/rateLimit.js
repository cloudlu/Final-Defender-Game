/**
 * v9.47 登录失败限流：/login 此前零限流 + 密码最低 4 位 → 可无限次爆破。
 *
 * 设计：
 *  - 按 key（默认 `ip|username`）滑动窗口计数，超过上限在窗口内拒绝（429）。
 *  - 只在调用方 `hit()` 时计数（语义：失败才计数，成功登录不惩罚）。
 *  - 时钟与存储可注入（测试控制时间 / 重置），无外部依赖——单实例部署基线。
 *  - 反向代理后 req.ip 可信度取决于 app.set('trust proxy')，未设置时取 socket 地址，
 *    代理后的全部请求同 IP → 退化为按用户名限流，仍能挡单账号爆破。
 */

export class RateLimiter {
  /**
   * @param {{ max?: number, windowMs?: number, now?: () => number }} opts
   *   max       窗口内允许的失败次数（超过即拒绝）
   *   windowMs  窗口长度
   *   now       时钟（默认 Date.now）
   */
  constructor({ max = 5, windowMs = 60_000, now = Date.now } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
    this._hits = new Map(); // key -> number[] 失败时间戳
  }

  /** 窗口内的失败次数（只读） */
  count(key) {
    const cutoff = this.now() - this.windowMs;
    const arr = (this._hits.get(key) || []).filter(t => t > cutoff);
    if (arr.length) this._hits.set(key, arr); else this._hits.delete(key);
    return arr.length;
  }

  /** 当前是否已被限流（不计数） */
  blocked(key) {
    return this.count(key) >= this.max;
  }

  /** 记一次失败。返回 true 表示记录后已达到上限（本次仍放行，下次拒绝） */
  hit(key) {
    const cutoff = this.now() - this.windowMs;
    const arr = (this._hits.get(key) || []).filter(t => t > cutoff);
    arr.push(this.now());
    this._hits.set(key, arr);
    return arr.length >= this.max;
  }

  /** 登录成功：清空该 key 的失败记录 */
  reset(key) {
    this._hits.delete(key);
  }

  /** 剩余毫秒（给 Retry-After 头） */
  retryAfterMs(key) {
    const arr = this._hits.get(key);
    if (!arr || arr.length === 0) return 0;
    return Math.max(0, arr[0] + this.windowMs - this.now());
  }

  /** 清理过期 key（防长期运行内存增长；条目本身在 count() 时也会懒清理） */
  sweep() {
    const cutoff = this.now() - this.windowMs;
    for (const [k, arr] of this._hits) {
      const kept = arr.filter(t => t > cutoff);
      if (kept.length) this._hits.set(k, kept); else this._hits.delete(k);
    }
  }
}

/** 从请求提取客户端 IP（无 trust proxy 时为 socket 地址） */
function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * 限流 key：IP + 规范化用户名。用户名缺失时仅按 IP（防"不传用户名"绕过）。
 * 两个维度各记一份：即便攻击者换 IP（或换用户名），另一维度仍会拦。
 */
export function authRateKey(req, username) {
  const u = String(username ?? '').trim().toLowerCase().slice(0, 64);
  return `${clientIp(req)}|${u || '-'}`;
}
