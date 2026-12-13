import express from 'express';
import { CodeService } from '../services/CodeService.js';
import { VipService } from '../services/VipService.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();
const codeService = new CodeService();
const vipService = new VipService();

// v9.38：兑换/VIP/历史全部要求 token。playerId 不再信任 body/query 自报——
// 统一取 token 里的 username（与历史 vip/<username>.json、codes 的 usedBy 记录同口径）。
router.use(requireAuth);

router.post('/redeem', async (req, res) => {
  const { code } = req.body || {};
  const pid = req.auth.username;
  if (!code) return res.status(400).json({ error: 'Missing code' });
  try {
    const result = await codeService.redeem(String(code).trim(), pid);
    // 有 vipExp 的码 → 累加到玩家 VIP 档案并返回新等级
    let vipInfo = null;
    if (result.vipExp > 0) {
      vipInfo = await vipService.addVipExp(pid, result.vipExp);
    }
    res.json({ ...result, vipInfo, playerId: pid });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/history', async (req, res) => {
  const history = await codeService.getHistory(req.auth.username);
  res.json(history);
});

router.get('/vip/info', async (req, res) => {
  const info = await vipService.getVipInfo(req.auth.username);
  res.json(info);
});

export { router as rechargeRoutes };
