import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// v9.38：数据目录可由 LASTLINE_DATA_DIR 覆盖（测试隔离 / 多实例部署）；默认 src/data
const SAVES_DIR = process.env.LASTLINE_DATA_DIR
  ? path.join(path.resolve(process.env.LASTLINE_DATA_DIR), 'saves')
  : path.join(__dirname, '..', 'data', 'saves');

async function ensureDir() {
  await fs.mkdir(SAVES_DIR, { recursive: true });
}

export class SaveService {
  async load(slotId) {
    const filePath = path.join(SAVES_DIR, `${slotId}.json`);
    try {
      const data = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(data);
    } catch {
      return null;
    }
  }

  async save(slotId, data) {
    await ensureDir();
    const filePath = path.join(SAVES_DIR, `${slotId}.json`);
    const saveData = { ...data, slotId, timestamp: new Date().toISOString() };
    await fs.writeFile(filePath, JSON.stringify(saveData, null, 2), 'utf-8');
    return saveData;
  }

  async delete(slotId) {
    const filePath = path.join(SAVES_DIR, `${slotId}.json`);
    try { await fs.unlink(filePath); } catch { /* ignore */ }
  }

  async listSlots() {
    await ensureDir();
    try {
      const files = await fs.readdir(SAVES_DIR);
      // v9.38：此前 parseInt 把 u1/u4 这类用户槽全过滤成 NaN → 永远返回 []。改为保留合法槽 id
      return files
        .filter(f => f.endsWith('.json'))
        .map(f => f.replace(/\.json$/, ''))
        .filter(id => /^[A-Za-z0-9_-]{1,40}$/.test(id));
    } catch {
      return [];
    }
  }

  /** 指定玩家的槽列表（v9.38：/api/save/ 改为只返回当前用户自己的，不再暴露全服 id） */
  async listSlotsOf(userId) {
    const id = String(userId ?? '');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return [];
    try { await fs.access(path.join(SAVES_DIR, `${id}.json`)); return [id]; } catch { return []; }
  }
}
