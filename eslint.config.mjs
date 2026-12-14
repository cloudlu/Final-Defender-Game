// v9.47 最小 ESLint 配置。
// 为什么只开 no-undef：这是项目里唯一有"白屏级"收益的规则——悬空引用（cfg/enemy is not defined）
// 是运行时错误，node --check 抓不到（CLAUDE.md 铁律 7 的已知盲区），测试也可能因没走到该分支而漏。
// 首次接入即抓到 client/rate_test.cjs 引用未定义的 equipmentData。
// 其余风格/未使用变量类规则刻意不开：本仓库积累下会炸出数百条，结果只会是被整个关掉。
import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'client/public/**'] },
  // 关掉 recommended 里会淹没本仓库的规则，只留 no-undef（见文件头）。
  // 关掉的几条都是"风格/意图明确"类：no-irregular-whitespace 会报中文全角空格排版（VanguardPanel），
  // no-loss-of-precision 会报测试里故意写的超精度连分数，preserve-caught-error 是建议性。
  {
    rules: {
      'no-unused-vars': 'off',
      'no-empty': 'off',
      'no-prototype-builtins': 'off',
      'no-useless-escape': 'off',
      'no-cond-assign': 'off',
      'no-case-declarations': 'off',
      'no-fallthrough': 'off',
      'no-loss-of-precision': 'off',
      'no-irregular-whitespace': 'off',
      'preserve-caught-error': 'off',
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-useless-assignment': 'error',
    },
  },
  // 客户端：浏览器 ESM；测试文件额外有 vitest globals
  {
    files: ['client/src/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser } },
  },
  {
    files: ['client/**/*.test.js'],
    languageOptions: { globals: { ...globals.vitest } },
  },
  // Vite 配置（Node 环境跑；v9.53j 起用 URL 计算 shared/ 白名单）
  {
    files: ['client/vite.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
  },
  // 服务端：Node ESM（Node 18+ 自带 fetch/console 等）
  {
    files: ['server/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
  },
  {
    files: ['server/test/**/*.js'],
    languageOptions: { globals: { ...globals.node } }, // node:test 用 import 引入，不需要额外 globals
  },
  // CommonJS 工具/调试脚本（client/*.cjs、client/tools/*.cjs）
  {
    files: ['client/**/*.cjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
  },
  // ESM 工具脚本（client/tools/*.mjs，如 visual-check.mjs 实机截图）：Node globals + browser（page.evaluate 回调里用 window）
  {
    files: ['client/tools/**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
  },
];
