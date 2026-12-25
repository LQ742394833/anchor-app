# 架构设计（ARCHITECTURE）

> 基线：v1.9.0。本文说明工程怎么分层、一次启动发生什么、数据怎么流动、同一份前端产物如何以 PWA 与 Android APK 两种形态运行。
> 配套：[DATA-MODEL.md](./DATA-MODEL.md)（数据结构与契约）、[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)（同步协议）、[THEMING.md](./THEMING.md)（主题机制）。

---

## 1. 一张图看全景

```mermaid
flowchart TB
    subgraph SHELL["外壳 · index.html / main.tsx / App.tsx"]
        BOOT["首帧脚本：API 补丁 + CSS 能力探测 + 主题预挂载"]
        MARK["BootMarker 写 __anchorBooted"]
        APP["App：顶栏 / 5 页签 / 19 浮层 / 跨午夜刷新 / 自动同步监听"]
    end

    subgraph UI["界面层 · src/tabs + src/components"]
        TABS["tabs/：Tasks / Schedule / Knowledge / Notes / Review"]
        SHEETS["components/：编辑抽屉 / 阅读抽屉 / 设置 / 同步 / 搜索 / 回收站 / 摘要 / Toast …"]
    end

    subgraph STATE["状态层 · src/store/workbench.ts（Zustand）"]
        WB["工作区 CRUD · 持久化 persist · 文档缓存 · 自动推送去抖 · 同步编排 · useSyncIndicator"]
    end

    subgraph DOMAIN["领域层 · src/domain/（纯函数，23 文件 8,610 行）"]
        D1["merge / types / date / lunar / schedule / taskContent / review / search"]
        D2["docs / docMove / docDrag / docSync / docRoots / markdown / imageCompress"]
        D3["poeticThemes / changelog / digest / reminders / semver / stickies / projectColor / reviewArchive"]
    end

    subgraph NET["同步层 · src/sync/（8 文件 2,164 行）"]
        ENG["engine：runSync → attemptSync → syncDirtyDocs"]
        TR["transport：ProxyTransport / CapacitorTransport / DirectTransport"]
        CLI["remote：RemoteClient 接口 + createRemoteClient + mapRemoteHttpError"]
        PROV["gitee.ts · github.ts · gitlab.ts · repoPath.ts · manager.ts"]
    end

    subgraph LS["本地存储 · src/storage/db.ts + src/lib/runtimeCache.ts"]
        IDB["IndexedDB anchor-mobile-db v3（kv / docs / assets / docBlobs）"]
        CS["Cache Storage anchor-pdf-cmaps"]
        LSK["localStorage：偏好 / 同步配置镜像 / 展开态 / sharecode / 搜索历史 / 摘要标记 / 忽略更新版本"]
    end

    subgraph SV["服务与工具 · src/services/ + src/lib/"]
        S1["updater（APK 更新）· reminders（本地通知）· codeHighlight（按需语言包）"]
        S2["backup · theme · share · time · clipboard · runtimeCache"]
    end

    subgraph OUT["分发层"]
        M1["server.mjs：静态托管 + /api/gitee 转发"]
        M2["functions/api/gitee/[[path]].js：边缘函数（EdgeOne / Cloudflare）"]
        M3["android/ + .github/workflows/android-release.yml：签名 APK"]
    end

    BOOT --> APP
    APP --> TABS
    APP --> SHEETS
    APP --> WB
    TABS --> WB
    SHEETS --> WB
    WB --> DOMAIN
    WB --> NET
    WB --> LS
    NET --> LS
    S1 --> WB
    APP --> S2
    IDB --- TABS
    M1 -.托管.-> SHELL
    M2 -.托管.-> SHELL
    M3 -.打包.-> SHELL
```

> 配图：[images/architecture.svg](./images/architecture.svg)（双端关系与同步通道总览，展示较简，细节以本文为准）。

---

## 2. 分层职责与目录映射

| 层 | 目录 / 文件 | 规模（`wc -l`，不含测试） | 职责 | 不该做的事 |
| --- | --- | ---: | --- | --- |
| 外壳 | `index.html`、`src/main.tsx`、`src/App.tsx`、`src/app-types.ts`、`src/vite-env.d.ts` | 1,355（含 `index.html` 426 行） | 首帧兜底、React 挂载、页签与浮层编排、全局 effects、应用级类型 | 不直接碰网络与 IndexedDB，全部经 store |
| 界面 | `src/tabs/`（5 文件 6,177 行）、`src/components/`（20 文件 8,694 行） | 14,871 | 渲染与交互；只通过 `useWorkbench` 的 action 与选择器读写状态 | 不直接 `createRemoteClient`、不直接写 IndexedDB |
| 状态 | `src/store/workbench.ts` | 2,476 | 唯一可变状态源：工作区、文档树、偏好、同步配置 / 状态、Toast、文档缓存与移动删除编排 | 纯算法逻辑不放这里（下沉 `domain/`） |
| 领域 | `src/domain/`（24 文件） | 10,418 | 纯函数：合并、日期、农历、日程、复盘、搜索、文档树、拖拽落点、Markdown 渲染、主题元数据、提醒排期、变更日志等 | 不访问 DOM / 网络 / IndexedDB（`imageCompress`、`markdown` 属可控例外：前者用 Canvas，后者产 HTML 字符串） |
| 同步 | `src/sync/`（8 文件） | 2,164 | 同步状态机、自动拉取调度、传输通道抽象、三家客户端、路径解析 | 不直接改 store 状态（经 `SyncStorageAdapter` 注入） |
| 存储 | `src/storage/db.ts`、`src/lib/runtimeCache.ts` | 605 | IndexedDB 四 store CRUD、缓存统计与清理、localStorage 镜像；Cache Storage 统计与清理 | 不做业务判断 |
| 服务 / 工具 | `src/services/`（3 文件）、`src/lib/`（其余 5 文件） | 1,041 | 更新检查、本地通知调度、代码高亮语言包；备份、主题应用、分享、时间、剪贴板 | 不持有业务状态 |
| 样式 | `src/styles/`（4 文件） | 2,901 | `tokens.css` 变量、`base-shared.css` 基础与玻璃控件、`mobile.css` 移动布局、`app.css` 应用级补充 | 组件不写内联样式（除动态尺寸 / 定位） |

**目录规模明细**

| 目录 | 文件数 | 行数 | 备注 |
| --- | ---: | ---: | --- |
| `src/` 根（`App.tsx` 733 / `app-types.ts` 158 / `main.tsx` 31 / `vite-env.d.ts` 7） | 4 | 929 | |
| `src/tabs/` | 5 | 6,177 | KnowledgeTab 2,192 · TasksTab 1,559 · ReviewTab 1,305 · ScheduleTab 664 · NotesTab 457 |
| `src/components/` | 20 | 8,694 | KnowledgePlanetSheet 2,462 · SettingsSheet 1,297 · SyncSheet 650 · DocReaderDrawer 582 · TaskEditorDrawer 554 · SearchSheet 488 · DocPdfPreview 420 · TrashSheet 305 · MoveToSheet 285 · NoteEditorDrawer 261 · AttachmentPicker 200 · TodayGauge 183 · QuickRescheduleSheet 169 · StatusRoute 166 · DailyDigestSheet 162 · UpdateBanner 143 · sheet 127 · ConfirmDialog 97 · Toast 76 · TodayGaugeCompact 67 |
| `src/domain/` | 24 | 10,418 | markdown 3,086 · docs 1,266 · poeticThemes 976 · knowledgeGraph 900 · review 585 · docMove 505 · merge 360 · types 354 · docRoots 353 · search 300 · schedule 277 · imageCompress 254 · changelog 198 · date 140 · docSync 138 · stickies 120 · lunar 118 · taskContent 114 · reminders 106 · docDrag 78 · digest 65 · projectColor 51 · reviewArchive 50 · semver 24 |
| `src/store/` | 1 | 2,476 | |
| `src/storage/` | 1 | 539 | |
| `src/sync/` | 8 | 2,164 | engine 664 · github 321 · transport 316 · gitlab 300 · gitee 231 · remote 205 · repoPath 76 · manager 51 |
| `src/services/` | 3 | 643 | codeHighlight 304 · updater 197 · reminders 142 |
| `src/lib/` | 6 | 398 | backup 147 · share 115 · runtimeCache 66 · clipboard 32 · theme 26 · time 12 |
| `src/styles/` | 4 | 2,901 | tokens 1,506 · base-shared 606 · mobile 595 · app 194 |
| **合计（非测试）** | **72 个 TS/TSX + 4 个 CSS** | **35,339** | TS/TSX 32,438 行 + CSS 2,901 行 |
| 测试 | 33 文件 | 6,162 | 见 [TESTING.md](./TESTING.md) |

**根目录其他文件**

| 文件 | 行数 | 作用 |
| --- | ---: | --- |
| `index.html` | 426 | 首帧兜底脚本（API 补丁、CSS 能力探测、主题预挂载、sharecode 记忆、诊断页、10s 看门狗） |
| `vite.config.ts` | 177 | React / Tailwind / PWA / CMap 拷贝 / 版本注入 / `@` 别名 / 开发代理 / 分包 |
| `server.mjs` | 232 | 单端口静态托管 + `/api/gitee/*` 转发（Node 运行时，WorkBuddy 托管与自托管共用） |
| `functions/api/gitee/[[path]].js` | 105 | 边缘函数版同源代理（EdgeOne / Cloudflare Pages 用） |
| `.github/workflows/android-release.yml` | 164 | tag 触发的签名 APK 构建与 Release 发布 |

---

## 3. 一次启动发生什么

```mermaid
sequenceDiagram
    autonumber
    participant H as index.html 首帧脚本
    participant M as main.tsx
    participant A as App.tsx
    participant W as workbench（Zustand）
    participant DB as IndexedDB / localStorage
    participant SW as Service Worker（PWA）

    H->>H: 补 Object.hasOwn / replaceAll / at / randomUUID / structuredClone / Promise.withResolvers
    H->>H: 探测 CSSLayerBlockRule + CSS.supports(color-mix)
    alt CSS 能力不足（旧 WebView）
        H->>H: 置 __anchorCompatBlocked 并渲染「启动诊断」页（不挂载 React）
    else 能力满足
        H->>H: 读 anchor_mobile_prefs_v1 写 data-skin/theme/accent/font（首帧防闪白）
        H->>H: 记 sharecode 到 localStorage；apple-touch-icon 补 sharecode；启动 10s 看门狗
        M->>M: 检查 __anchorCompatBlocked，未阻断才 createRoot
        M->>A: 渲染 App + BootMarker（首帧提交后写 __anchorBooted）
        A->>W: hydrate()
        W->>DB: Promise.all(getPrefs / getSyncConfig / getSyncState / getLocalWorkspace / getDocsTree / getPinnedDocs)
        DB-->>W: 返回（首次启动时落一份空工作区）
        W-->>A: hydrated = true
        A->>A: applyPrefsToRoot → data-skin/theme/accent + data-font + meta theme-color
        A->>W: triggerAutoSync()（已配置 + autoPull + 在线 + 距上次 ≥5min）
        A->>A: 启动后 10s 内未被判定失败：看门狗静默退出
        A->>A: 安装 visibilitychange / online 监听；重排本地提醒；检查每日摘要；解析 ?shortcut=
        A->>A: Android 原生壳：静默查 Releases latest → 需要时浮出 UpdateBanner
    end
    SW-->>H: 预缓存 shell（首次访问后接管），新版本 autoUpdate
```

**关键点**

1. **首帧闸门在 `index.html`，不在 React**：旧 WebView 连 `Object.hasOwn`、`@layer` 都不支持，React 根本没机会挂载，所以补丁与能力探测必须是 ES5 内联脚本。
2. **`__anchorBooted` / `__anchorCompatBlocked` 是两道闸门**：`main.tsx` 见 `__anchorCompatBlocked` 直接不挂载；`BootMarker` 挂载成功后写 `__anchorBooted` 让看门狗收手。10s 未置位则渲染 `timeout` 诊断页（可复制诊断信息）。
3. **主题在 React 之前先挂一次，在 React 里再挂一次**：`index.html` 只写 `data-*` 防白屏，`App.tsx` 的 `applyPrefsToRoot` 还负责 `document.documentElement.dataset.font`、`lang` 与 `meta[name=theme-color]`（详见 [THEMING.md](./THEMING.md)）。
4. **首次启动写空工作区**：保证后续同步有稳定基线（`hydrate` 中 `if (!stored) saveLocalWorkspace(...)`）。
5. **Service Worker 只接管静态资源**：`navigateFallback: '/index.html'` 且 `navigateFallbackDenylist: [/^\/api\//]`，`/api/*` 永不拦截。

---

## 4. 状态与数据流

### 4.1 单向数据流

```mermaid
flowchart LR
    UI["界面事件<br/>（tabs / components）"] --> ACT["store action<br/>（createTask / updateTask / saveDocContent / moveDocEntry …）"]
    ACT --> P["persist(workspace, dirtyShards)"]
    P --> MEM["set({ workspace, syncState }) 内存态"]
    P --> IDB["IndexedDB：kv.workspace + kv.syncState"]
    P --> REM["重排本地提醒（仅 tasks 分片）"]
    P --> AP["scheduleAutoPush：2.5s 去抖"]
    AP --> SYNC["syncNow() → runSync()"]
    SYNC --> ADAPTER["SyncStorageAdapter（内存 + IndexedDB）"]
    ADAPTER --> MEM
    ADAPTER --> IDB
    UI --> RS["readDocContent / readHtmlDocContent / readDocBlob / loadAssetObjectUrl"]
    RS --> CACHE{"缓存 sha == 远端基线？"}
    CACHE -->|是| RETURN["返回缓存"]
    CACHE -->|否| REMOTE["createRemoteClient().getFileContent / getBlobBytes"]
    REMOTE --> CACHE2["写 docs / docBlobs / assets 缓存"]
```

- **所有工作区写操作**都走 `persist()`：一次 `set()` + 一次 `saveLocalWorkspace()` + 一次 `saveSyncState()`，保证内存 / IndexedDB / 脏队列三者一致；`tasks` 分片变化后异步 `rescheduleReminders`。
- **`persist` 的 `dirtyShards` 用仓库文件名**（`meta.json` / `tasks.json` / `projects.json` / `notes.json`），与引擎的 `shouldCreateMissing`、`serializeShard` 口径一致。
- **文档正文不进工作区**：`docs` store 里按 `relPath` 缓存，带 `dirty` 与 `baseSha`；`SyncState.dirtyDocs` 记录待推送列表。工具类数据（工作区 JSON）与文档资产（`docs` / `assets` / `docBlobs`）分开存储。
- **偏好不随同步**：`prefs` 只在本机；`meta.json` 里不放任何界面偏好。

### 4.2 状态字段（store 视角）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `hydrated` / `loadError` | `boolean` / `string \| null` | 注水完成标记；IndexedDB 初始化失败时给可读错误 |
| `workspace` | `WorkspaceData` | 工作区快照（`meta / tasks / projects / notes / stickies`） |
| `docsTree` / `pinnedDocs` | `DocEntry[]` / `string[]` | 知识库目录索引、收藏置顶 |
| `prefs` | `UiPrefs` | 主题 / 皮肤 / 强调色 / 语言 / 字号 |
| `syncConfig` / `syncState` | `SyncConfig` / `SyncState` | 同步配置（含令牌）与同步基线 |
| `syncing` / `syncError` / `lastOutcome` | `boolean` / `string \| null` / `SyncOutcome \| null` | 同步态、错误、上一轮结果 |
| `offline` | `boolean` | 镜像 `navigator.onLine`（online/offline 事件不触发 React 重渲染） |
| `toast` | `ToastMsg \| null` | 全局轻提示（可带 `action`，如撤销） |

> 完整类型与持久化格式见 [DATA-MODEL.md](./DATA-MODEL.md)。

---

## 5. 同步层结构（概览）

```mermaid
flowchart TB
    WB["workbench.syncNow()"] --> RUN["runSync(config, storage, transport)"]
    RUN --> ATT["attemptSync：最多 3 轮冲突重试"]
    ATT --> CL["createRemoteClient(config, transport)"]
    CL --> G["GiteeClient"]
    CL --> GH["GitHubClient"]
    CL --> GL["GitLabClient"]
    G --> TR["HttpTransport"]
    GH --> TR
    GL --> TR
    TR --> T1["ProxyTransport：/api/gitee/*（浏览器 / PWA）"]
    TR --> T2["CapacitorTransport：CapacitorHttp 直连 gitee.com（原生）"]
    TR --> T3["DirectTransport：api.github.com / gitlab.com/api/v4（两端直连）"]
    ATT --> ST["SyncStorageAdapter"]
    ST --> IDB["IndexedDB + store 内存"]
    RUN --> RES["SyncRunResult：pulled / pushed / conflicts / workspace / syncState"]
    RES --> WB
```

- 业务层（engine / workbench）只依赖 `RemoteClient` 接口的 8 个方法与 `HttpTransport.request`；换数据源 = 换工厂分支，不改引擎。
- 详细时序、错误码与三家 API 差异见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)。

---

## 6. 两种运行形态

| 维度 | PWA（浏览器 / 添加到主屏幕） | Android APK（Capacitor 7 壳） |
| --- | --- | --- |
| 入口 | `index.html` + `dist/` 静态产物 | 同一份 `dist/` 打进 WebView（`capacitor.config.ts` `webDir: 'dist'`、`androidScheme: 'https'`） |
| 应用标识 | 浏览器站点（origin + sharecode） | `cn.anchor.mobile`（`appId` 与 `applicationId` 一致） |
| 更新 | Service Worker `autoUpdate`：新 SW 就绪即接管 | 启动查 GitHub Releases `/latest` → `UpdateBanner` → `@capacitor/browser` 打开 APK 直链 → 系统安装器覆盖安装 |
| 同步通道 | Gitee 走同源 `/api/gitee/*`；GitHub / GitLab 走 `fetch` 直连 | 三家都走 `CapacitorHttp` 直连官方 API（`CapacitorHttp.enabled = true`，原生无 CORS） |
| 本地存储 | IndexedDB（站点隔离）+ Cache Storage + localStorage | WebView 内 IndexedDB（与 PWA 各自独立，不互通） |
| 本地通知 | 不支持（iOS PWA 无 Web Push 前提，且本项目无推送服务） | `@capacitor/local-notifications`，Android 13+ 需 `POST_NOTIFICATIONS`，精确闹钟需 `SCHEDULE_EXACT_ALARM` |
| 原生权限 | 无 | `INTERNET`、`POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM` |
| 系统要求 | 支持 ES2019 + `@layer` + `color-mix()` 的现代浏览器（详见 §7） | `minSdk 23` / `compileSdk 35` / `targetSdk 35`，最低 Android 6.0 |
| 分享入口 | 仅 iOS 显示「分享给好友」（Web Share → 回退复制链接） | 不显示（`isIOSDevice()` 为假） |

**PWA 与 APK 的数据关系**：同一手机上两者 IndexedDB 各自独立，通过同一个远端仓库汇总成一份数据；不存在本地直连或迁移。切换设备 / 形态时，通过「导出备份 / 从备份恢复」或等待同步。

---

## 7. 兼容性与构建目标

| 项 | 取值 / 做法 | 目的 |
| --- | --- | --- |
| 构建语法目标 | `target: ['es2019', 'chrome80', 'safari13']` | 老旧 Android WebView（内核低于 Chrome 87）也能解析语法 |
| 运行时 API 补丁 | `index.html` 补 `Object.hasOwn` / `String.prototype.replaceAll` / `Array.prototype.at` / `String.prototype.at` / `crypto.randomUUID` / `structuredClone` / `Promise.withResolvers` | 只补缺失项；`structuredClone` 为 JSON 退化实现，仅兜底 |
| CSS 能力闸门 | `CSSLayerBlockRule`（Chromium ≥ 99）+ `CSS.supports('color', 'color-mix(in srgb, red, blue)')`（Chromium ≥ 111） | Tailwind v4 产物依赖 `@layer` 与 `color-mix()`；不足时直接出诊断页 |
| 诊断页 | 三类：`webview`（内核过旧）、`error`（启动异常，带「重新加载」）、`timeout`（10s 未 booted）；可复制诊断信息（UA、平台、缺失 API、CSS 支持与探测细节） | 旧机型不再白屏 |
| 构建分包 | `vendor-react` / `vendor-icons` / `vendor-idb` | 业务代码更新不失效长缓存 |
| MIME | `server.mjs` 的 MIME 表含 `.mjs`（`text/javascript`） | PDF.js 4.x worker 为 `.mjs`，缺此项会被浏览器拒绝动态 import |
| 预缓存 | Workbox 预缓存 `js/css/html/png/svg/woff2`，忽略 `pdf-cmaps/**`；当前 `dist` 约 4.4 MB、41 条 URL | 离线秒开；CMap 走运行时缓存 `anchor-pdf-cmaps`（`StaleWhileRevalidate`，最多 200 条 / 30 天） |
| 版本号注入 | `vite.config.ts` `define` 注入 `VITE_APP_VERSION`（`env` 优先，缺省 `package.json` `version`）与 `VITE_APP_VERSION_CODE`（缺省 `'0'`） | 关于页、更新日志与 Android 更新检查共用 |

---

## 8. 网络拓扑与同源代理

```mermaid
flowchart LR
    subgraph CLIENT["手机 / 浏览器"]
        PWA["PWA / 浏览器 fetch"]
        APK["Android 原生壳 CapacitorHttp"]
    end
    subgraph HOSTP["WorkBuddy 托管 / 自托管"]
        SM["server.mjs（默认 :3000，可 PORT / HOST 覆盖）"]
        DIST["dist/ 静态产物"]
    end
    subgraph EDGE["边缘平台（可选）"]
        FN["functions/api/gitee/[[path]].js"]
        EO["edgeone.json / public/_routes.json"]
    end
    subgraph UP["上游"]
        GITEE["gitee.com/api/v5/*"]
        GH["api.github.com/*"]
        GL["gitlab.com/api/v4/*"]
    end

    PWA -->|"静态资源"| DIST
    PWA -->|"/api/gitee/*（仅 Gitee）"| SM
    PWA -->|"/api/gitee/*（仅 Gitee）"| FN
    EO -.路由.-> FN
    SM -->|"写死上游 + 双道路径校验"| GITEE
    FN -->|"同源逻辑"| GITEE
    APK -->|"CapacitorHttp 直连 Gitee"| GITEE
    PWA -->|"DirectTransport fetch"| GH
    PWA -->|"DirectTransport fetch"| GL
    APK -->|"CapacitorHttp 直连"| GH
    APK -->|"CapacitorHttp 直连"| GL
```

- **只有 Gitee 需要同源代理**：Gitee API v5 不返回 CORS 头；GitHub / GitLab 官方 API 支持 CORS，直连即可。
- **sharecode 兜底**：WorkBuddy 托管的分享链接依赖首次打开下发的 cookie；iOS 主屏幕 PWA 启动地址固定为 `/` 且存储可能隔离，所以 `index.html` 把 `?sharecode=` 记入 `anchor_sharecode_v1`，`ProxyTransport` 每次请求自动附上，`server.mjs` / 边缘函数转发前再剔除 `sharecode`，避免泄露给上游。
- **代理安全约束**（两份实现同源逻辑，任一处改动必须同步另一处）：见 [DEPLOYMENT.md](./DEPLOYMENT.md) §4 与 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §7。

---

## 9. 关键设计取舍

| 决定 | 原因 | 代价 / 边界 |
| --- | --- | --- |
| 与 PC 同源的纯函数直接移植，不共享包 | 两端独立仓库、PC 零改动；纯函数复制成本低且测试可对照 | `domain/` 存在两份实现，PC 改口径需人工同步（Flutter 评估中同样的问题） |
| 四个 JSON 分片 + 按 `id` LWW，而非整文件覆盖 | 两端同时改不同条目互不抹掉；与 PC 的 Git 同步兼容 | 同一实体的字段级并发不合并（后写覆盖整条），靠 `updatedAt` 裁决 |
| 知识库文档按需拉取、按篇推送 | 文档数量不可控，全量同步浪费流量 | 未缓存正文的文档无法全文搜索；编辑必须先打开 |
| 文档冲突生成副本而非自动合并 | Markdown 三方合并易产生语义损坏 | 仓库会多出 `.conflict-*.md`，需人工取舍（PC 端可见） |
| 知识库删除直接改远端、不入回收站 | 远端 DELETE 不可逆，本地留存会与远端不一致 | 误删不可恢复（二次确认 + 预检 sha 降低误操作） |
| 软删除 + 3 天墓碑 | 跨端同步不复活已删条目 | 大量删除时 3 天内分片体积偏大 |
| `stickies` 强制保持本地空数组 | PC 桌面便签属 PC 专属，移动端不展示也不写 | 移动端看不到 PC 便签，需在 PC 看 |
| 移动端显式浅 / 深优先于诗境固定极性 | 三态（浅 / 深 / 自动）在任意皮肤下都能立即生效 | 与固定极性冲突时回落 `nautical` 色板（见 [THEMING.md](./THEMING.md)） |
| 附件只增不删 | 避免误删被其他端引用的图片 | 孤儿附件累积，需在 PC 侧清理 |
| 令牌只存本机（IndexedDB + localStorage 镜像） | 无业务后端，令牌不能进仓库 / 日志 / 备份 | 换设备需重新配置；备份显式排除令牌 |
| 只用 Service Worker 做静态缓存，不做后台同步 | PWA 后台策略不可靠、iOS 限制多 | 回到前台 / 联网才自动拉取；无真后台同步 |
