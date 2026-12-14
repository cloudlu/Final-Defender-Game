import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 服务端数据根目录的唯一解析处（v9.53l）。
 * 此前 SaveService / AuthService / VipService / CodeService 各自实现了一遍
 * "LASTLINE_DATA_DIR 覆盖 / 默认 src/data"，改部署方式要同时改四处。
 * 语义不变：env 有值用 env（测试隔离/多实例），否则 server/src/data（整目录 gitignore）。
 *
 * 用函数而不是模块级常量：测试用 `import('...?cachebust')` 重新加载 AuthService
 * 时只让 AuthService 重新求值，它 import 的 dataDir.js 仍是缓存实例——若这里
 * 在模块加载时就固化 env，切换 LASTLINE_DATA_DIR 的隔离测试会读到上一个目录。
 */
export function getDataDir() {
  return process.env.LASTLINE_DATA_DIR
    ? path.resolve(process.env.LASTLINE_DATA_DIR)
    : path.join(__dirname, 'data');
}
