# 部署手册（DEPLOYMENT）

> 基线：v1.9.0。本文讲**怎么把锚点移动端跑起来、放在哪、怎么联网同步、出问题怎么查**：主力是 WorkBuddy 托管（在线 PWA），备选是 EdgeOne / Cloudflare 自托管 PWA，Android 走 GitHub Actions 自动构建 APK，iOS 用 Safari 添加到主屏幕。
> 配套：[ARCHITECTURE.md](./ARCHITECTURE.md) §8（网络拓扑）、[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §7（通道与代理安全）、[RELEASE.md](./RELEASE.md)（发版流程）、[TESTING.md](./TESTING.md) §4（手工验收）。

---

## 1. 交付形态与架构

| 形态 | 载体 | 同步通道 | 适用设备 | 谁在跑 |
| --- | --- | --- | --- | --- |
| **PWA（主力）** | 线上 HTTPS 地址（WorkBuddy 托管 `server.mjs`，或 EdgeOne / Cloudflare 自托管） | Gitee：同源 `/api/gitee/*` 代理；GitHub / GitLab：浏览器直连官方 API | iOS / Android 浏览器与主屏应用 | 本仓库 `server.mjs` / 边缘函数 / 平台 CDN |
| **Android APK（原生壳）** | GitHub Releases（CI 构建签名包） | Gitee：`CapacitorHttp` 直连 `gitee.com/api/v5/`；GitHub / GitLab：`DirectTransport` 直连 | Android 手机 | Capacitor 7 + `android/` 工程 |
| **iOS** | 仅 PWA（Safari 添加到主屏幕），无原生包 | 与 PWA 相同 | iPhone / iPad | 同 PWA |

```mermaid
flowchart LR
    subgraph CLIENT["用户设备"]
        PWAAPP["PWA（浏览器 / 主屏）"]
        APK["Android APK（Capacitor）"]
    end
    subgraph HOST["托管层"]
        SERVER["server.mjs（WorkBuddy 托管）静态 dist + /api/gitee/*"]
        EDGE["functions/api/gitee/[[path]].js（EdgeOne / Cloudflare 自托管时）"]
    end
    subgraph SRC["数据源（三选一，用户自带私有仓库）"]
        GT["Gitee OpenAPI v5（经代理或 CapacitorHttp）"]
        GH["GitHub REST API v3（直连）"]
        GL["GitLab API v4 · 仅 gitlab.com（直连）"]
    end
    PWAAPP -->|"Gitee 同步"| SERVER
    PWAAPP -.->|"自托管"| EDGE
    SERVER --> GT
    EDGE --> GT
    APK -->|"CapacitorHttp 直连"| GT
    PWAAPP -->|"直连"| GH
    PWAAPP -->|"直连"| GL
    APK -->|"直连"| GH
    APK -->|"直连"| GL
```

**要点**

- 没有业务后端：待办 / 项目 / 随手记 / 知识库全部存在**手机本地 IndexedDB** 和**用户自己的私有仓库**两处；
- 只有 Gitee 需要代理（其 API 不返回浏览器 CORS 头）；GitHub / GitLab 官方支持 CORS，浏览器与原生端都直连，**不经过任何代理**；
- `server.mjs` 与 `functions/api/gitee/[[path]].js` 逻辑逐条对齐（同一套 10 条安全约束，见 §5）；
- PWA 与 APK 的本地数据**互不互通**，它们通过同一个远端仓库汇总（同 PC 端也是同一份契约）。

---

## 2. 环境要求

### 2.1 构建 / 运行（Web 与托管）

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | **22.x**（实测 `v22.23.4`） | CI 使用 Node 22；`server.mjs` 依赖 Node 内置 `fetch` / `Request` / `Response`（Node 18+） |
| npm | 10.x（实测 `10.9.9`） | 一律 `npm ci`（仓库自带 `package-lock.json`） |
| 构建命令 | `npm run build` | = `tsc --noEmit && vite build` → `dist/` |
| 启动命令 | `node server.mjs`（发版流程里是 `npm run build && node server.mjs`） | 读 `PORT`（默认 3000）/ `HOST`（默认 `0.0.0.0`） |

### 2.2 Android 本地构建（可选）

| 项 | 要求 |
| --- | --- |
| JDK | 21（CI 用 `temurin 21`） |
| Android SDK | `platforms/android-35`、`build-tools;35.0.0`（`android/variables.gradle`：minSdk 23 / compileSdk 35 / targetSdk 35） |
| 签名 | `android/keystore.properties` + `.jks`（本地打 release 需要；仅调试用 `assembleDebug` 不需要） |
| Capacitor | 7.6.x（`capacitor.config.ts`：`appId cn.anchor.mobile`、`webDir dist`、`androidScheme https`、`CapacitorHttp.enabled true`、`allowMixedContent false`） |

---

## 3. 方案一（主力）：WorkBuddy 托管（在线 PWA）

当前线上地址：`https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6`

| 配置项 | 值 |
| --- | --- |
| appName | `锚点Anchor移动端` |
| domainPrefix | `anchor-mobile` |
| installCmd | `npm ci` |
| startCmd | `npm run build && node server.mjs` |

**工作原理**：平台安装依赖 → 构建 `dist/` → 启动 `server.mjs`，由它同时提供静态文件（带 SPA 回退）与 `/api/gitee/*` 转发。平台的 `sharecode` 是访问码：不带访问码访问会被网关拒绝；首帧脚本会把访问码记进 `localStorage['anchor_sharecode_v1']`，并为 `apple-touch-icon` 等图标链接补上 `sharecode=`（否则 iOS 抓图标会被 403 退回成「锚」字占位）；**代理转发到 Gitee 前会剔除 `sharecode` 参数**，不会泄露给上游。

**首次部署 / 覆盖部署步骤**（每次发版都覆盖同一链接）：

1. 本地确认 `npx tsc --noEmit`、`npx vitest run`、`npm run build` 通过；
2. 用托管面板 / CLI 以同一组参数（上表）部署当前工作区，等待返回线上地址；
3. 浏览器打开带 `sharecode` 的地址，核对首屏正常、版本号为新版、「关于锚点」显示新版本；
4. 无痕窗口访问不带 `sharecode` 的地址应被拒绝（验证访问码生效）；
5. 按 [RELEASE.md](./RELEASE.md) §4 提交与打 tag。

**本地模拟托管**（验线上行为，包括 404 回退与代理）：

```bash
npm run build && npm run start        # http://localhost:3000，PORT/HOST 可覆盖
# 说明：npm run preview 只预览静态产物，不带 /api/gitee 转发，联调同步请用 start
```

---

## 4. 方案二（备选）：EdgeOne Pages / Cloudflare Pages 自托管

适合自己有域名、或需要把同一份产物部署到其他平台的情况。两个平台共用同一套 `functions/` 与 `public/_routes.json`。

### 4.1 仓库里已有的东西

| 文件 | 作用 |
| --- | --- |
| `functions/api/gitee/[[path]].js` | 边缘函数：`/api/gitee/*` → `https://gitee.com/api/v5/*`（含 §5 全部安全约束，输出使用 `onRequest(context)` 约定，EdgeOne / Cloudflare Pages Functions 通用） |
| `edgeone.json` | EdgeOne Pages 路由：`/api/gitee/*` 交给函数，其余未知路径回退 `/index.html`（保留 `/api/`、`/assets/`、`manifest.webmanifest`、`sw.js`） |
| `public/_routes.json` | Cloudflare Pages 的 Functions 路由：只让 `/api/gitee/*` 走函数，静态资源不消耗函数调用额度；`vite build` 会把它复制到 `dist/_routes.json` |

### 4.2 构建配置（两平台通用）

| 项 | 值 |
| --- | --- |
| 框架预设 | Vite |
| 构建命令 | `npm run build` |
| 输出目录 | `dist` |
| Node 版本 | **22**（建议与 CI 一致；若平台只提供 20，设 `NODE_VERSION=22` 或按平台支持上限） |
| 函数目录 | `functions/`（仓库根目录，不在 `dist/` 里）；若平台约定叫 `edge-functions/`，把 `functions/` 改名即可，代码不改 |

### 4.3 EdgeOne Pages

方式 A（Git 关联）：控制台 → Pages → 创建项目 → 选 `anchor-app` 仓库与分支 → 填上表构建参数 → 部署。

方式 B（CLI 直推，不经 GitHub）：

```bash
npm i -g edgeone
edgeone login
npm ci && npm run build
edgeone pages deploy ./dist -n anchor-mobile
```

> 若平台版本要求边缘函数放在 `edge-functions/` 目录，改名后确认 `edgeone.json` 的 rewrites 未变。

### 4.4 Cloudflare Pages

方式 A（Git 关联）：Dashboard → Workers & Pages → Create → Pages → Connect to Git → 选仓库 → Framework preset `Vite`、构建命令 `npm run build`、输出目录 `dist`、环境变量 `NODE_VERSION=22` → Save and Deploy。

方式 B（Wrangler 直推）：

```bash
npm ci && npm run build
npx wrangler pages deploy dist --project-name anchor-mobile
```

- 确认 `dist/_routes.json` 已生成（来自 `public/_routes.json`），否则静态资源也会走 Functions、白耗额度；
- `*.pages.dev` 在部分国内运营商下不稳定，建议绑定自定义子域名。

### 4.5 部署后验证代理

```bash
# 把 <TOKEN> 换成你自己的 Gitee 私人令牌（别写进脚本文件）
curl -s -o /dev/null -w "%{http_code}\n" \
  "https://<你的域名>/api/gitee/repos/<owner>/<repo>/branches/main?access_token=<TOKEN>"
# 期望 200

# 预检
curl -s -o /dev/null -w "%{http_code}\n" -X OPTIONS "https://<你的域名>/api/gitee/repos/x/y"
# 期望 204

# 安全自检：路径穿越应被拒（期望 400/403，绝不能是 200）
curl -s -o /dev/null -w "%{http_code}\n" "https://<你的域名>/api/gitee/..%2F..%2Fevil"
curl -s -o /dev/null -w "%{http_code}\n" "https://<你的域名>/api/gitee/https://evil.example/"
```

---

## 5. 代理安全约束（10 条，`server.mjs` 与边缘函数必须一致）

| # | 约束 | 实现位置（两处同名逻辑） |
| --- | --- | --- |
| 1 | 上游写死 `https://gitee.com/api/v5/`，**不接受客户端传入目标 URL** | `UPSTREAM_BASE` |
| 2 | 方法白名单 `GET / POST / PUT / DELETE / OPTIONS`，其余 405；`OPTIONS` 直接 204 | `ALLOWED_METHODS` |
| 3 | 第一道路径校验：`/api/gitee/` 之后的相对路径为空、含 `..`、以 `http` / `//` 开头 → 400 | 原始 `subPath` 判断 |
| 4 | 第二道路径校验：`decodeURIComponent` 后再查 `..`、`\`、前导 `/` → 400（拦 `%2e%2e`、`..%2F` 编码绕过） | `decodedSubPath` 判断 |
| 5 | 拼接后用 `new URL(subPath, UPSTREAM_BASE)` 强制校验最终 `origin === 'https://gitee.com'` 且 `pathname` 以 `/api/v5/` 开头，否则 403 | `targetUrl` 检查 |
| 6 | 转发前剔除 `sharecode` 查询参数 | `forwardSearch.delete('sharecode')` |
| 7 | 请求头只透传 `content-type`、`authorization`，另补 `accept: application/json` 与 `user-agent: Anchor-Mobile-PWA/1.0` | `forwardHeaders` |
| 8 | 响应头剔除 `content-encoding` 与 `content-length`（运行时 `fetch` 已自动解压，不剔除会让浏览器按 gzip 解码明文而报 `Failed to fetch / Load failed`），并强制 `Cache-Control: no-store` | `respHeaders` 处理 |
| 9 | 上游异常统一返回 502 `Upstream Gitee request failed`，不泄露内部细节；全程不打印 token / 请求体 | `catch` 分支 |
| 10 | 请求使用 `redirect: 'follow'`；非 GET/HEAD 才带 body（`await request.arrayBuffer()`） | `init` |

**另外（`server.mjs` 静态托管部分）**：静态资源只允许 `GET / HEAD`（其余 405）；路径 `decodeURIComponent` 后 `normalize(join(DIST_DIR, relPath))` 判断是否越出 `dist/`，越界或不存在一律回退 `/index.html`（SPA 刷新不 404、不返回目录外文件）；响应 `Cache-Control: no-cache`；MIME 表含 `.mjs → text/javascript`（PDF.js worker 动态 import 必需）；未预期异常返回 500 且只记录 `err.message`。

**自检命令（本地 / 线上）**：

```bash
# 静态服务
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" http://localhost:3000/            # 200 text/html
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/                   # 405
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/assets/../server.mjs       # 200（回退 index，不泄露源码）
# 代理
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE http://localhost:3000/api/gitee/x      # 应转发（Gitee 可能回 401/404）
curl -s -o /dev/null -w "%{http_code}\n" -X PATCH  http://localhost:3000/api/gitee/x      # 405
```

---

## 6. 方案三：Android APK（GitHub Actions 自动构建）

### 6.1 推荐路径：打 tag 由 CI 构建

**不需要本机有 Android SDK 或 JDK**：推送 `vX.Y.Z` tag 即触发 `.github/workflows/android-release.yml`（名称 **Android Release**）构建签名 Release APK 并自动创建 GitHub Release。完整步骤、版本号映射（`X*10000 + Y*100 + Z`）、产物与验证见 [RELEASE.md](./RELEASE.md) §4。

- 查看运行：`https://github.com/LQ742394833/anchor-app/actions`
- 下载安装包：`https://github.com/LQ742394833/anchor-app/releases`
- 手动试构建（不创建 Release，只上传 artifacts）：Actions → Android Release → Run workflow。

### 6.2 本地构建（调试 / 离线环境）

```bash
cd anchor-app
npm ci
npm run cap:sync                # npm run build + npx cap sync android
npm run android:build           # 构建 + 同步 + cd android && ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

- 本地打 release：把 `secrets/` 里的 `anchor-release.jks` 与 `keystore.properties` 复制到 `android/`（**不要提交**），然后 `cd android && ./gradlew assembleRelease`（版本取环境变量 `ANDROID_VERSION_CODE` / `ANDROID_VERSION_NAME`，缺省 `1` / `"1.0"`）；`android/app/build.gradle` 只有在 `android/keystore.properties` 存在时才启用 release 签名配置；
- `npm run cap:copy` 只拷 Web 产物、不同步原生插件（改了插件依赖才需要 `cap:sync`）；
- 原生壳配置：`appId cn.anchor.mobile`、`webDir dist`、`androidScheme https`、`CapacitorHttp.enabled true`、`allowMixedContent false`；
- `AndroidManifest.xml` 权限：`INTERNET`、`POST_NOTIFICATIONS`（通知权限运行时申请）、`SCHEDULE_EXACT_ALARM`（提醒定时），另有 `FileProvider`（`${applicationId}.fileprovider`）；
- 原生端同步**不经过代理**：`createTransport` 在 Capacitor 原生环境对 Gitee 用 `CapacitorHttp`，对 GitHub / GitLab 用 `DirectTransport`；PWA 与 APK 本地 IndexedDB 独立，通过同一个远端仓库汇总。

---

## 7. 数据源令牌申请（用户侧配置）

在 App 内：顶栏「立即同步」（未配置时打开同步设置）或 设置 →「远程同步设置」→ 选数据源 → 填仓库 → 填分支（默认 `main`）→ 贴令牌（失焦自动保存）→「测试连接」→「立即双向同步」。「测试连接」只调 `getBranch`（验证令牌 + 仓库 + 分支可访问）。

| 数据源 | 仓库路径格式 | 令牌类型与权限 | 申请路径要点 |
| --- | --- | --- | --- |
| **Gitee**（默认） | `owner/repo`（粘贴完整 Gitee 地址会自动截取） | 私人令牌，需 **`projects`** 权限 | gitee.com → 设置 → 安全设置 → 私人令牌 → 生成新令牌 → 备注 `anchor-mobile` → 只勾 `projects` |
| **GitHub** | `owner/repo` | Fine-grained PAT：该仓库 **Contents 读写（Read and write）**；或 Classic token 勾 **`repo`** | Settings → Developer settings → Personal access tokens → Fine-grained tokens（或 Tokens (classic)） |
| **GitLab** | 两段及以上（`owner/repo` 或 `group/sub/repo`） | Personal Access Token：**`read_repository` + `write_repository`**（或 `api`） | gitlab.com → Preferences → Access Tokens；**仅支持 gitlab.com，不支持自建实例** |

- 仓库用**与 PC 端 Anchor 同步数据同一个私有仓库**（不是源码仓库）；分支与 PC 端设置保持一致；
- 回退规则：旧版只配了 Gitee 的用户升级后按 `gitee` 处理，无需重配；非法/缺省的数据源值在 `normalizeProvider` 中一律回落 `gitee`；
- 令牌只存本机（IndexedDB `kv.syncConfig` + `localStorage['anchor_mobile_sync_v1']` 镜像；IndexedDB 被回收时用镜像回填），不写仓库、不进日志、不上传第三方；Gitee 走查询参数 `access_token`，GitHub 用 `Authorization: Bearer`，GitLab 用 `PRIVATE-TOKEN` 请求头；
- 若令牌可能已泄露：在对应平台吊销并重新生成，App 内覆盖粘贴即可（测试连接会重新验证）。

---

## 8. iOS Safari PWA 安装与离线验证

1. 用 **系统自带 Safari**（不要用微信 / QQ 内置浏览器）打开线上地址（带 `sharecode`）；
2. 分享按钮 → **添加到主屏幕** → 名称「锚点」→ 添加；
3. 从主屏图标启动（启动地址为 `/`，靠 `localStorage['anchor_sharecode_v1']` 补回访问码通过网关鉴权）；
4. 验证：

   - **全屏**：无 Safari 地址栏，底部安全区正确（底栏 `.m-floating-tabbar` 贴底仅留 2px 视觉间隙 + `env(safe-area-inset-bottom)`）；
   - **图标**：主屏图标是应用图标而非自动生成的「锚」字（首帧脚本已给 `apple-touch-icon` 补 `sharecode=`）；
   - **首次同步**：「立即同步」→ 选数据源 → 配置 → 测试连接成功 → 首次拉取后数据出现；
   - **离线**：开飞行模式 → 杀掉 App → 重开 → 界面秒开、已加载内容可见（Service Worker 预缓存 41 条 URL，`dist` 约 4.4 MB；PDF 的 CMap 走运行时缓存 `anchor-pdf-cmaps`，StaleWhileRevalidate，最多 200 条 / 30 天）；
   - **刷新即更新**：发新版本后下拉刷新或重开一次即切到新版（`autoUpdate`）。

> iOS 仅 PWA：**没有**本地通知（只有打开应用时的「今日摘要」），也没有「检查更新」按钮（PWA 自动更新）；「分享给好友」入口只在 iOS 显示。

---

## 9. 排错表

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 浏览器控制台 `CORS policy` 错误 | PWA 端向 `gitee.com/api/v5` 发了请求（没走同源代理），或部署环境没有 `functions/` / `server.mjs` 转发 | 确认运行的是 `server.mjs`（或边缘函数已生效），请求路径应为同源 `/api/gitee/...`；GitHub / GitLab 出现 CORS 时检查是否被代理改写了请求 |
| `/api/gitee/...` 返回 404 | ① 平台函数目录名不是 `functions/`；② Cloudflare 缺 `dist/_routes.json`；③ 请求路径少了 `/api/gitee/` 前缀 | EdgeOne 检查 `functions/` 或 `edge-functions/` 与 `edgeone.json`；Cloudflare 检查 `dist/_routes.json`（来源 `public/_routes.json`）；核对 `Transport` 的 `ProxyTransport` 前缀 |
| 同步报 `Failed to fetch` / `Load failed` | 代理把上游的 `content-encoding: gzip` 透传给了浏览器（运行时 fetch 已解压） | 确认代理响应处理里有删除 `content-encoding` 与 `content-length`（见 §5 第 8 条）；`server.mjs` 与边缘函数都要改 |
| 同步返回 `401` / `认证失败` | 令牌错误 / 过期 / 复制带空格；GitHub 令牌不是该仓库的 Contents 权限；GitLab 缺 `read_repository` 或 `write_repository` | 重新生成带最小权限的令牌，去首尾空格；GitHub 确认 Fine-grained token 选对了仓库；GitLab 确认项目角色允许写 |
| GitHub 返回 `403` 且提示限流 | 未认证配额 60 次/小时，或 Fine-grained token 配额的 `x-ratelimit-remaining: 0` | 等配额重置（响应里带 `x-ratelimit-reset` 时间戳）；或换用更高配额的令牌 / 减少同步频率 |
| 推送返回 `409` / `422` / `冲突` / `sha does not match` / `last_commit_id` 不一致 | PC 端或另一端刚推送了新提交，本地基线 sha 过期 | 引擎会自动整轮重试（`runSync` 仅在 `conflict` 时重试）；多次失败时手动点「立即双向同步」一次 |
| 文档同步提示「冲突副本」 | 双端同时改了同一篇文档 | 正常现象：主文档保留本地改动，远端版本另存为同目录 `<名>.conflict-YYYYMMDD-HHMMSS.md`，下次同步会回灌远端基线；手动合并后删除副本即可 |
| 同步报 `资源不存在`（404） | 仓库路径写错（`owner/repo`）、分支不存在、令牌无权访问私有仓库、GitLab 路径不是两段及以上 | 用「测试连接」逐项核对；GitLab 多级组要填完整 `group/sub/repo`；粘贴地址时确认选对了数据源（选错平台会明确提示） |
| 同步报「仓库路径格式应为…」/ 粘贴完整地址没截取成功 | 粘贴的是源码仓库地址或平台不匹配；GitLab 只有一段 | 按提示填 `owner/repo` 或 `group/sub/repo`；GitLab 不支持自建实例，地址必须是 `gitlab.com` |
| GitHub 报「文件树被截断」 | `git/trees?recursive=1` 返回 `truncated: true`（仓库过大） | 数据仓库应只放工作区文件（四个分片 + `docs/` + `attachments/`），清理无关大文件或历史 |
| GitHub 写大文件失败 | >1MB 走 Git Data API（GET ref → GET commit → POST blob → POST tree → POST commit → PATCH ref），多次请求中发生 ref 移动 | 引擎会重试；检查令牌是否有 Contents 写权限；避免同时进行其他推送 |
| 顶栏显示离线 / 同步一直不触发 | 浏览器离线、或 `autoPull` 关闭、或距上次同步不足 5 分钟（`AUTO_PULL_MIN_INTERVAL_MS`）、或未配置仓库 / 令牌 | 把手动「立即同步」；检查同步设置里「自动拉取」「自动推送」开关；确认 `navigator.onLine` 与网络可达 |
| 线上 PWA 一直是旧界面 | Service Worker 还是旧版本，或部署未覆盖成功 | 确认本次部署已成功且版本号变了；让用户重开或下拉刷新（`autoUpdate` 会接管）；必要时清站点数据（注意会清本地 IndexedDB，先同步） |
| 发版后 iPhone 主屏图标变成「锚」字占位 | `apple-touch-icon` 请求没带访问码被网关 403 | 确认首帧脚本补 `sharecode=` 的逻辑生效（首次带 `sharecode` 打开过一次，使 `anchor_sharecode_v1` 已写入）；重新添加到主屏 |
| 打开是「当前系统 WebView 版本过低」诊断页 | 系统 WebView 过旧（缺 `@layer` 需 Chromium ≥ 99 或 `color-mix()` 需 Chromium ≥ 111） | 更新 Android System WebView / Chrome 后点「重新加载」；诊断页可直接复制诊断信息 |
| 打开是「锚点启动时出错 / 启动超时」诊断页 | 启动期脚本错误、入口脚本加载失败、未处理的 Promise 拒绝，或 10 秒内既未挂载也未拦截 | 复制诊断信息反馈；检查网络是否能加载同源入口脚本与静态资源；旧内核先更新 WebView |
| iOS 打开配置抽屉后整页放大且缩不回去 | iOS Safari 对 <16px 的输入控件聚焦会自动缩放 | 已通过 `@supports (-webkit-touch-callout: none)` 强制输入控件 16px 规避；若仍有残留，检查是否有新输入控件没走全局规则 |
| Server 启动后访问 `/api/gitee` 404 | 少了个尾斜杠（路由前缀是 `/api/gitee/`） | 使用 `/api/gitee/...`；`server.mjs` 只匹配 `/api/gitee/` 开头 |
| Node 端启动报端口占用 | 3000 被占用，或多实例同时起 | 用 `PORT=3100 npm run start` 覆盖；平台环境由其注入 `PORT` |
| 托管部署后 `npm ci` 报 `EALLOWREMOTE` / 装不上依赖 | `package-lock.json` 里 `resolved` 写成了内网镜像 | 把 `resolved` 全部改回 `https://registry.npmjs.org/...`（见 [DEVELOPMENT.md](./DEVELOPMENT.md) §5）后再提交 |
| 本地 `npm run build` 偶发 `emptyDir` 被占用（Windows） | `dist/` 被预览窗口或 Service Worker 占用 | 关掉占用进程 / 重跑一次即可 |

---

## 10. 相关文件与命令索引

| 文件 | 关键内容 |
| --- | --- |
| `server.mjs`（232 行） | 静态托管 + 代理转发（§3 / §5） |
| `functions/api/gitee/[[path]].js`（105 行） | 边缘函数版代理（与 `server.mjs` 逻辑对齐） |
| `edgeone.json` | EdgeOne 路由（rewrites） |
| `public/_routes.json` | Cloudflare Functions 路由（只让 `/api/gitee/*` 走函数） |
| `capacitor.config.ts` | Capacitor 配置（appId / webDir / CapacitorHttp） |
| `android/variables.gradle`、`android/app/build.gradle`、`android/app/src/main/AndroidManifest.xml` | SDK 版本、签名读取、权限 |
| `.github/workflows/android-release.yml`（164 行） | tag 触发构建签名 APK + Release |
| `vite.config.ts` | 构建配置、PWA manifest（`theme_color #9A7330` / `background_color #0E0E14`）、CMap 复制、分包、开发代理 |

```bash
# 本地全链路模拟
npm ci && npm run build && npm run start        # http://localhost:3000（可选 ?sharecode=xxx 仅用于测试）
# 需要 https + 局域网手机访问时，用任意反代把 https 指向 :3000 即可（PWA / 离线 / 主屏能力需要 https）
```
