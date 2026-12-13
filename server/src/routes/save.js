import express from 'express';
import { SaveService } from '../services/SaveService.js';
import { requireAuth } from '../middleware/auth.js';
import { validateSaveBody } from '../middleware/validateSave.js';

const router = express.Router();
const saveService = new SaveService();

// v9.0：槽 id 支持用户 id（u1/u2…，账号隔离）——校验防路径穿越即可，不再限整数
const SLOT_RE = /^[A-Za-z0-9_-]{1,40}$/;

// v9.38：全部路由要求 token，且 slotId 必须等于 token 里的 userId（只能读写删自己的档）
router.use(requireAuth);

/** slotId 合法且属于当前用户；否则直接回错。返回 '' 表示通过，否则为已发送的响应 */
function ownSlot(req, res) {
  const slotId = String(req.params.slotId);
  if (!SLOT_RE.test(slotId)) { res.status(400).json({ error: 'Invalid slot ID' }); return null; }
  if (slotId !== req.auth.userId) { res.status(403).json({ error: 'forbidden: not your save' }); return null; }
  return slotId;
}

router.get('/:slotId', async (req, res) => {
  const slotId = ownSlot(req, res);
  if (slotId === null) return;
  const data = await saveService.load(slotId);
  if (!data) return res.status(404).json({ error: 'Save not found' });
  res.json(data);
});

router.put('/:slotId', async (req, res) => {
  const slotId = ownSlot(req, res);
  if (slotId === null) return;
  // v9.47：结构白名单校验——畸形存档（空骨架/错误形状/NaN 货币）直接 400，
  // 不触碰磁盘上的旧档（此前任意 JSON 原样落盘，客户端 bug 可覆盖真实进度）
  const v = validateSaveBody(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });
  const result = await saveService.save(slotId, req.body);
  res.json(result);
});

router.delete('/:slotId', async (req, res) => {
  const slotId = ownSlot(req, res);
  if (slotId === null) return;
  await saveService.delete(slotId);
  res.json({ success: true });
});

// v9.38：只返回**当前用户**的槽列表（此前返回全服玩家 id 列表=信息泄露，且 parseInt 把 u1 槽全过滤掉）
router.get('/', async (req, res) => {
  const slots = await saveService.listSlotsOf(req.auth.userId);
  res.json(slots);
});

export { router as saveRoutes };
