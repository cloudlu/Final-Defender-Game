import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  server: {
    port: 30000,
    // v9.53j：VIP 等级表唯一来源在仓库根 shared/（client import + server fs 读同一份）。
    // Vite 默认只允许 root（client/）内的文件，这里放开到仓库根。
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: {
      '/api': 'http://localhost:30001',
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      output: {
        // v9.47：Phaser 拆成独立 vendor chunk——它 ~1.8MB 且只在升级 Phaser 版本时变化，
        // 游戏代码每次发版都变。不拆则主包 1.98MB 单文件，改一行代码玩家就得重下整个引擎。
        // 拆后 vendor 长缓存（contenthash 文件名），主包只剩游戏代码。
        manualChunks(id) {
          if (id.includes('node_modules/phaser')) return 'phaser';
        },
      },
    },
  },
});
