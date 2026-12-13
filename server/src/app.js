import express from 'express';
import cors from 'cors';
import { saveRoutes } from './routes/save.js';
import { rechargeRoutes } from './routes/recharge.js';
import { authRoutes } from './routes/auth.js';

/**
 * 构造 express app（不监听端口）。index.js 与 server 测试共用——测试起真实实例打 HTTP，
 * 保证"鉴权中间件 + 路由顺序 + 身份绑定"是被真实请求路径验证的，而非只测函数。
 */
export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.use('/api/save', saveRoutes);
  app.use('/api/recharge', rechargeRoutes);
  app.use('/api/auth', authRoutes);

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // 统一错误出口：非法 JSON body → 400；其余 500（不泄露栈）
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error('[server]', err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
