import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** 单元测试配置：与 PC 端保持同构，直接复用从 PC 拷贝的 domain 测试 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
