import { defineConfig, type Plugin } from 'vite';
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
 * 开发态按需响应、构建态静默拷贝 `pdfjs-dist/cmaps` 离线中文字符映射表，零污染源码仓库。
 * PDF.js 解析中文等 CJK 字体时需要 CMap 文件；不拷贝会退化为乱码，且离线不可用。
 */
function pdfCmapsAssetPlugin(): Plugin {
  const cmapsSrcDir = path.resolve(__dirname, 'node_modules/pdfjs-dist/cmaps');
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'anchor-mobile-pdf-cmaps-assets',
    configResolved(cfg) {
      outDir = path.resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdf-cmaps', (req, res, next) => {
        const cleanName = path.basename((req.url || '').split('?')[0] || '');
        if (!cleanName || !cleanName.endsWith('.bcmap')) {
          next();
          return;
        }
        const filePath = path.join(cmapsSrcDir, cleanName);
        if (!fs.existsSync(filePath)) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/octet-stream');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(cmapsSrcDir)) return;
      const targetDir = path.join(outDir, 'pdf-cmaps');
      fs.mkdirSync(targetDir, { recursive: true });
      for (const name of fs.readdirSync(cmapsSrcDir)) {
        if (!name.endsWith('.bcmap')) continue;
        fs.copyFileSync(path.join(cmapsSrcDir, name), path.join(targetDir, name));
      }
    },
  };
}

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
    pdfCmapsAssetPlugin(),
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
        // 长按主屏图标直达指定页签：URL 带 hash，由 main.tsx 启动时读取并切换 tab（iOS 不支持 shortcuts，仅 Android/桌面生效）
        shortcuts: [
          {
            name: '新建待办',
            short_name: '新待办',
            description: '打开待办页并新建一条待办',
            url: '/?shortcut=new-task',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: '新建随手记',
            short_name: '随手记',
            description: '打开随手记页并新建一条记录',
            url: '/?shortcut=new-note',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: '知识库',
            short_name: '知识库',
            description: '直接进入知识库页签',
            url: '/?shortcut=knowledge',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      workbox: {
        // 静态资源预缓存，弱网/断网可秒开；/api/* 请求不拦截。
        // pdf-cmaps 中文 CMap 体积大且仅在打开 PDF 时用到，走运行时缓存（StaleWhileRevalidate）按需拉取
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        globIgnores: ['pdf-cmaps/**'],
        runtimeCaching: [
          {
            urlPattern: /\/pdf-cmaps\/.*\.bcmap$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'anchor-pdf-cmaps',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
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
    // 语法降级目标：老旧 Android WebView（内核低于 Chrome 87）可能无法解析新语法，
    // 交给 esbuild 转译到 Chrome 80 / Safari 13 可解析的层级（只降语法，缺失 API 由 index.html 首帧补丁兜底）
    target: ['es2019', 'chrome80', 'safari13'],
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
