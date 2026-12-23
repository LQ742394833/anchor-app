# Anchor 锚点移动端 — 0 成本部署与交付手册（DEPLOYMENT）

> **适用项目**：`anchor-app`（独立移动端工程）  
> **覆盖形态**：
> - **iOS + Android 通用 Web/PWA**：方案一（主力：腾讯云 EdgeOne Pages 免费版）、方案二（备选：Cloudflare Pages 免费版）
> - **Android 独立原生 App**：方案三（Capacitor 本地打包 APK，零云端依赖）

---

## 1. 部署架构总览

| 分发方案 | 成本 | 国内手机访问体验 | 适用设备 | 是否需要边缘转发函数 |
| :--- | :--- | :--- | :--- | :--- |
| **方案一：腾讯云 EdgeOne Pages 免费版（主力）** | 0 元 | 极佳（国内节点友好） | iOS PWA / Android PWA | 需要（内置免费 Edge Functions） |
| **方案二：Cloudflare Pages 免费版（备选）** | 0 元 | 良好（建议绑自有域名） | iOS PWA / Android PWA | 需要（内置免费 Pages Functions） |
| **方案三：Capacitor Android APK** | 0 元 | 极佳（原生直连 Gitee） | Android 手机 | **不需要**（原生 HTTP 无 CORS） |

---

## 2. 前置准备：申请 Gitee 私人令牌（Private Token）

用户在移动端首次配置同步时，需要填写 Gitee 私人令牌（与 PC 端 `https_token` 认证一致，可复用或单独新建一个移动端专用令牌）：

1. 登录 [Gitee 官网](https://gitee.com) → 右上角头像 → **设置** → 左侧菜单 **安全设置 → 私人令牌**。
2. 点击 **生成新令牌**，备注填写 `anchor-mobile`。
3. **最小权限勾选**（按需勾选，切勿全选）：
   - 仅勾选 `projects`（读写仓库内容即可）。
4. 点击提交，**立即复制保存生成的 Token**（页面关闭后不可再次查看）。
5. 确认你的 Anchor 数据仓库名称（格式为 `用户名/仓库名`，例如 `zhangsan/anchor-data`）及同步分支名（默认为 `main` 或 `master`，需与 PC 端 Anchor 设置页保持一致）。

---

## 3. 核心边缘转发函数（EdgeOne 与 Cloudflare 通用）

由于 Gitee API v5 不返回浏览器 CORS 跨域头，PWA 端通过**同源路径 `/api/gitee/*`** 请求边缘函数，由边缘函数无状态透明转发至 `https://gitee.com/api/v5/*`。

### 3.1 函数代码（含严格防 SSRF 校验）
在 `anchor-app` 项目根目录创建：
- **腾讯云 EdgeOne Pages / Cloudflare Pages 通用路径**：`functions/api/gitee/[[path]].js`（Cloudflare 也支持 `.ts`）

> 实际代码以仓库文件 `functions/api/gitee/[[path]].js` 为准，以下为等价的完整逻辑摘要（含编码路径穿越防护）：
> 1. `OPTIONS` 预检直接返回 204；
> 2. 方法白名单 `GET / POST / PUT / DELETE / OPTIONS`，其余返回 405；
> 3. 提取 `/api/gitee/` 之后的相对路径：原始路径含 `..` / 以 `http` / 以 `//` 开头直接 400；
> 4. 再执行 `decodeURIComponent` 二次校验（拦截 `%2e%2e`、`..%2F` 等编码绕过），含 `..`、`\`、`/` 开头均 400；
> 5. 用 `new URL(subPath, 'https://gitee.com/api/v5/')` 解析后强制校验 `origin === 'https://gitee.com'` 且 `pathname` 以 `/api/v5/` 开头，否则 403；
> 6. 仅透传 `content-type`、`authorization`，补 `accept` 与 `user-agent`，不转发 Cookie / Host；响应强制 `Cache-Control: no-store`；
> 7. 上游异常统一 502，且全程不打印 token 与请求体。

```javascript
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']);
const UPSTREAM_BASE = 'https://gitee.com/api/v5/';

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400' } });
  }
  if (!ALLOWED_METHODS.has(request.method)) return jsonError(405, 'Method Not Allowed');

  const incomingUrl = new URL(request.url);
  const subPath = incomingUrl.pathname.replace(/^\/api\/gitee\/?/, '');
  if (!subPath || subPath.includes('..') || subPath.startsWith('http') || subPath.startsWith('//')) {
    return jsonError(400, 'Invalid Gitee API path');
  }
  let decoded = '';
  try { decoded = decodeURIComponent(subPath); } catch { return jsonError(400, 'Invalid Gitee API path'); }
  if (decoded.includes('..') || decoded.includes('\\') || decoded.startsWith('/')) {
    return jsonError(400, 'Invalid Gitee API path');
  }

  const targetUrl = new URL(subPath, UPSTREAM_BASE);
  if (targetUrl.origin !== 'https://gitee.com' || !targetUrl.pathname.startsWith('/api/v5/')) {
    return jsonError(403, 'Forbidden upstream target');
  }
  targetUrl.search = incomingUrl.search;

  const forwardHeaders = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) forwardHeaders.set('content-type', contentType);
  const auth = request.headers.get('authorization');
  if (auth) forwardHeaders.set('authorization', auth);
  forwardHeaders.set('accept', 'application/json');
  forwardHeaders.set('user-agent', 'Anchor-Mobile-PWA/1.0');

  const init = { method: request.method, headers: forwardHeaders, redirect: 'follow' };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.arrayBuffer();

  try {
    const upstreamResp = await fetch(targetUrl.toString(), init);
    const respHeaders = new Headers(upstreamResp.headers);
    respHeaders.set('Cache-Control', 'no-store');
    return new Response(upstreamResp.body, { status: upstreamResp.status, statusText: upstreamResp.statusText, headers: respHeaders });
  } catch {
    return jsonError(502, 'Upstream Gitee request failed');
  }
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
```

### 3.2 本地开发代理配置（`vite.config.ts`）
开发阶段在 `vite.config.ts` 中配置同款代理，确保本地与线上请求路径完全一致（均为 `/api/gitee/...`）：

```typescript
server: {
  proxy: {
    '/api/gitee': {
      target: 'https://gitee.com/api/v5',
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/gitee/, ''),
    },
  },
}
```

---

## 4. 方案一（主力）：腾讯云 EdgeOne Pages 免费版部署步骤

腾讯云 EdgeOne Pages 免费版支持静态网站托管 + Edge Functions 边缘函数，国内移动网络访问速度快，是 iOS/Android 通用 PWA 的首选方案。

### 步骤 1：准备代码仓库
1. 将开发完成的 `anchor-app` 源码推送至你的 Git 仓库（EdgeOne Pages 支持直接关联 **GitHub**，也可通过 **EdgeOne CLI** 本地直接推送部署——如果你不希望源码放 GitHub，直接用 CLI 即可）。
2. 确认项目根目录存在 `functions/api/gitee/[[path]].js`（注：若 EdgeOne Pages 控制台版本要求目录名为 `edge-functions/`，只需将 `functions/` 改为 `edge-functions/` 即可，代码完全不变）。

### 步骤 2：在控制台创建项目（方式 A：Git 关联）
1. 访问腾讯云 EdgeOne Pages 控制台并登录，进入 **Pages** 模块 → 点击 **创建项目**。
2. 选择「连接到 Git」并授权选中 `anchor-app` 仓库与分支（如 `main`）。
3. 填写构建配置：
   - **框架预设**：`Vite`
   - **构建命令**：`npm run build`
   - **输出目录**：`dist`
   - **Node.js 版本**：`20`（在环境变量中配置 `NODE_VERSION=20`）
4. 点击 **开始部署**，等待约 1~2 分钟构建完成。

### 步骤 2（替代方式 B：不依赖 GitHub，使用 EdgeOne CLI 直接部署）
```bash
# 1. 全局安装 EdgeOne CLI
npm install -g edgeone

# 2. 登录腾讯云账号
edgeone login

# 3. 本地构建前端静态产物
npm install && npm run build

# 4. 在 anchor-app 根目录部署至 EdgeOne Pages（自动识别 functions/ 边缘函数）
edgeone pages deploy ./dist -n anchor-mobile
```

### 步骤 3：配置 SPA 路由回退（可选）
若应用使用了 History 路由，在项目根目录创建 `edgeone.json` 确保刷新页面不 404（且不拦截 `/api/gitee/*`）：

```json
{
  "rewrites": [
    { "source": "/api/gitee/*", "destination": "/api/gitee/$1" },
    { "source": "/((?!api/|assets/|manifest.webmanifest|sw.js).*)", "destination": "/index.html" }
  ]
}
```

### 步骤 4：验证部署与代理连通性
1. 部署完成后，控制台会分配一个 `https://<project>.edgeone.app`（或绑定的自定义域名）HTTPS 地址。
2. 在浏览器访问 `https://<你的域名>/api/gitee/repos/<owner>/<repo>/branches/main?access_token=<你的Token>`：
   - 返回 `200 OK` 与分支 JSON 信息 → 说明边缘代理完全打通。
3. （推荐）如有个人已备案域名，可在 EdgeOne 控制台绑定自定义域名以获得更稳定的国内访问体验。

---

## 5. 方案二（备选）：Cloudflare Pages 免费版部署步骤

当 EdgeOne 额度受限或需要海外容灾备份时，可无缝部署同一份代码至 Cloudflare Pages（免费版包含无限静态流量 + 每日 10 万次 Functions 请求，个人完全用不完）。

### 步骤 1：添加 `_routes.json` 节省免费函数调用次数（重要！）
在 `anchor-app/public/_routes.json` 中创建路由规则，**仅让 `/api/gitee/*` 走 Pages Functions**，静态 JS/CSS/图片 100% 走 CDN 不消耗函数额度：

```json
{
  "version": 1,
  "include": ["/api/gitee/*"],
  "exclude": []
}
```

> 确认 `functions/api/gitee/[[path]].js`（或 `.ts`）位于项目根目录，且 `vite build` 会自动把 `public/_routes.json` 复制到 `dist/_routes.json`。

### 步骤 2：控制台部署（方式 A：Git 关联）
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com) → 左侧 **Workers & Pages** → **Create** → 选择 **Pages** → **Connect to Git**。
2. 选择 `anchor-app` 仓库，配置构建参数：
   - **Framework preset**：`Vite`
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
   - **Environment variables**：添加 `NODE_VERSION = 20`
3. 点击 **Save and Deploy**。

### 步骤 2（替代方式 B：Wrangler CLI 本地直推，无需 GitHub）
```bash
# 1. 本地构建
npm install && npm run build

# 2. 使用 Wrangler 直接发布（自动上传 dist/ 与根目录 functions/）
npx wrangler pages deploy dist --project-name anchor-mobile
```

### 步骤 3：国内访问优化提示
- Cloudflare 默认分配的 `*.pages.dev` 域名在国内部分运营商网络下可能不稳定；
- **强烈建议**：在 Cloudflare Pages 项目 → **Custom domains** 绑定一个你自己的子域名（如 `anchor.yourdomain.com`，无需备案即可指向 Cloudflare），国内手机访问稳定性会大幅提升。

---

## 6. 方案三（Android 真原生）：Capacitor 打包独立 APK

如果主力机为 Android，且希望彻底脱离浏览器与云端托管，可将同一套 `anchor-app` 直接打包为独立 APK。
工程已内置：`capacitor.config.ts`（appId `cn.anchor.mobile`、`CapacitorHttp.enabled = true`）、`android/` 原生工程（已替换应用图标与 `#0E0E14` 启动背景）、`npm run cap:sync` / `npm run android:build` 脚本。

### 前置环境
- Node.js 20+（当前使用 Node 22 验证；Capacitor 7 支持 Node 20+）
- Android Studio（含 Android SDK 35 与 JDK 17+；本机缺 Android SDK 时无法产出 APK，需先安装）

### 步骤 1：构建与同步（每次改前端后执行）
```bash
# 一键：构建 Web 资源 + 同步到 Android 工程
npm run cap:sync

# 或分开执行
npm run build
npx cap sync android
```

### 步骤 2：产出 APK（任选其一）
```bash
# 方式 A：命令行直接打出 Debug APK（自用最快）
cd android && ./gradlew assembleDebug
# 产物路径：android/app/build/outputs/apk/debug/app-debug.apk

# 方式 B：用 Android Studio 打开签名打出 Release APK
npx cap open android
# 在 Android Studio 顶部菜单：Build -> Generate Signed Bundle / APK -> APK
```

### 步骤 3：手机安装
将生成的 `.apk` 文件传输至 Android 手机（微信/数据线/局域网），允许「安装未知来源应用」即可安装使用，永久离线免续签。

> **说明**：Android 原生端通过 `CapacitorHttp` 直连 `https://gitee.com/api/v5/*`（`src/sync/transport.ts` 自动检测 `Capacitor.isNativePlatform()`），不需要 `/api/gitee` 边缘代理；Web/PWA 与 APK 共用同一套 IndexedDB 数据结构与同步引擎。

---

## 7. iOS Safari PWA 安装与离线验证清单

1. 在 iPhone 上用 **系统自带 Safari 浏览器**（切勿用微信内置浏览器）打开部署好的 HTTPS 地址。
2. 点击底部中间的 **分享图标（方框向上箭头）** → 向下滑动选择 **「添加到主屏幕」** → 确认名称「锚点」并添加。
3. 回到桌面点击「锚点」图标启动：
   - **验证 1（全屏独立体验）**：确认顶部无 Safari 地址栏，底部 TabBar 不与 iPhone 底部黑条重叠。
   - **验证 2（首次同步）**：点顶栏同步胶囊输入 Gitee 仓库与 Token，测试连接通过后执行首次拉取，任务与随手记正常展示。
   - **验证 3（离线秒开）**：开启手机**飞行模式**，杀掉 App 后重新点击桌面图标打开，确认界面秒开且已缓存的任务/复盘数据完整可见。

---

## 8. 常见问题排错手册

| 现象 / 报错 | 原因分析 | 解决方案 |
| :--- | :--- | :--- |
| 浏览器报 `CORS policy` 错误 | PWA 请求了 `https://gitee.com/api/v5` 而非同源 `/api/gitee` | 检查前端 `HttpTransport` 环境判断，确保 Web 端走 `/api/gitee/` |
| `/api/gitee/...` 返回 `404` | 边缘函数目录名与平台约定不匹配，或 `_routes.json` 未打包进 `dist/` | EdgeOne 检查 `functions/` 或 `edge-functions/` 目录；Cloudflare 检查 `dist/_routes.json` 是否存在 |
| 同步返回 `401 Unauthorized` | Gitee 私人令牌过期、复制有空格或未勾选 `projects` 权限 | 重新在 Gitee 生成带 `projects` 权限的 Token，去除首尾空格后保存 |
| 推送返回 `409` / `sha does not match` | PC 端刚刚推送了新提交，本地持有的文件 SHA 已过时 | 正常并发现象；同步引擎应自动重新 Pull → LWW 合并 → 重新 Push |
| 发版后 iPhone PWA 仍是旧界面 | Service Worker 缓存了旧版本静态资源 | 在设置页提供「检查更新 / 清理静态缓存」按钮，触发 `registration.update()` 并刷新 |
| `*.pages.dev` 手机流量打不开 | 部分国内移动网络对 Cloudflare 默认域名限速或阻断 | 优先切换至**腾讯云 EdgeOne Pages**，或为 Cloudflare Pages 绑定自定义域名 |
