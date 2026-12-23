import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import fs from 'node:fs';

// 构建期版本号注入：优先读 CI / 环境变量，缺省回退 package.json 的 version
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
  version?: string;
};
const appVersion = process.env.VITE_APP_VERSION || pkg.version || '0.0.0';
const appVersionCode = process.env.VITE_APP_VERSION_CODE || '0';

/**
 * Anchor 移动端 Vite 构建配置。
 * - 本地开发用 `/api/gitee` 代理转发到 https://gitee.com/api/v5 ，与线上边缘函数路径完全同源；
 * - 生产构建由 vite-plugin-pwa 生成 Service Worker，保证离线秒开。
 */
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  // 注入版本号到前端：Android 更新检查据此与 GitHub Release 比较
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
    'import.meta.env.VITE_APP_VERSION_CODE': JSON.stringify(appVersionCode),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 自动更新：新版本 Service Worker 就绪后接管，无需用户手动清缓存
      registerType: 'autoUpdate',
      includeAssets: ['app-icon.png', 'apple-touch-icon.png', 'apple-touch-icon-precomposed.png'],
      manifest: {
        name: '锚点 Anchor',
        short_name: '锚点',
        description: 'Anchor 移动端 — 离线优先的个人工作台',
        lang: 'zh-CN',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0E0E14',
        theme_color: '#9A7330',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 静态资源预缓存，弱网/断网可秒开；/api/* 请求不拦截
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // 把 React 运行时与图标库拆成稳定分包，业务代码更新不失效缓存
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('/lucide-react/')) return 'vendor-icons';
          if (id.includes('/idb/')) return 'vendor-idb';
          return undefined;
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // 与线上边缘函数一致：/api/gitee/* -> https://gitee.com/api/v5/*
      '/api/gitee': {
        target: 'https://gitee.com/api/v5',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/gitee/, ''),
      },
    },
  },
});
