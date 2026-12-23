import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor 原生壳配置（Android / iOS）：
 * - webDir 指向 Vite 生产构建产物 dist/；
 * - 原生端同步请求由 `src/sync/transport.ts` 的 CapacitorTransport 直连 Gitee OpenAPI v5（不经边缘代理）；
 * - WebView 内仍使用 IndexedDB 离线存储，与 PWA 数据完全同构。
 */
const config: CapacitorConfig = {
  appId: 'cn.anchor.mobile',
  appName: '锚点 Anchor',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      // 原生层直连 https://gitee.com/api/v5，彻底免代理、免 CORS
      enabled: true,
    },
  },
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
