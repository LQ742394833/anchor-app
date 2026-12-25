# Anchor 锚点移动端（Anchor Mobile）产品需求与技术交接文档（PRD）

> **【历史定位 · 只读存档】** 本文为 **v1.0 早期需求文档（2026-12-23）**，用于留存产品背景、最初目标与验收用例。其中以下表述**已被实现取代**，阅读与实现时以 [docs/README.md](./README.md)、[FEATURES.md](./FEATURES.md) 与源码为准：
> - 「当前主用 Gitee」→ 现已支持 **Gitee / GitHub / GitLab 三选一**（v1.5.0）；
> - 默认「海月潮生 + 黄铜强调色 `#9A7330`」→ 现默认 **满船星河 `frost-night` + 航标绿 `green`**（`DEFAULT_PREFS`，`PREFS_VERSION = 2` 时已迁移；`nautical` 仅作非法皮肤回落色板）；
> - 「EdgeOne Pages 免费版」为主力托管 → 现主力为 **WorkBuddy 托管（`server.mjs`）**，EdgeOne / Cloudflare 仅作自托管备选（见 [DEPLOYMENT.md](./DEPLOYMENT.md)）；
> - 早期 Capacitor / 技术栈版本、里程碑排期、验收用例中的旧界面描述 → 以 [ARCHITECTURE.md](./ARCHITECTURE.md) 与 [TESTING.md](./TESTING.md) 为准。

> **文档版本**：v1.0（历史存档）  
> **目标仓库**：`anchor-app`（完全独立于 PC 端 `anchor` 仓库）  
> **配套产出**：
> - 交互原型图：[prototype.html](./prototype.html)（浏览器直接双击打开可交互）
> - 部署与运维手册：[DEPLOYMENT.md](./DEPLOYMENT.md)（当前架构见该文；本文末尾提到的 EdgeOne Pages、Cloudflare Pages 已退为备选）

---

## 1. 背景与核心目标

### 1.1 业务痛点
Anchor（锚点）PC 端（v1.8.0）已经是非常成熟的本地优先个人工作台，并支持通过远程 Git（当前主用 Gitee）同步数据。现有「扫码移动伴侣」模式强依赖 PC 端开机在线，导致用户在**外出汇报工作、远程办公、通勤/会议记录**时无法随时查阅与更新事项。

### 1.2 产品目标与硬性约束
1. **PC 端零改动**：**严禁修改** PC 端 `anchor` 仓库任何代码。移动端作为独立项目开发，严格遵守 PC 端既有 Git 仓库数据契约，实现无损双向同步。
2. **远程 Git（Gitee）同步**：不依赖 PC 开机，直接与用户的 Gitee 私有数据仓库双向同步，支持离线浏览与编辑，联网后自动/手动合并推送。
3. **0 预算双端覆盖（iOS + Android）**：一套 React 前端代码，同时交付：
   - **iOS 端**：PWA（部署至免费边缘托管平台 + 无状态 Edge Function 解决 Gitee CORS），Safari「添加到主屏幕」永久免签名使用；
   - **Android 端**：Capacitor 打包独立 APK，通过原生网络层直连 Gitee，无需任何云端托管。
4. **视觉与操作对齐 PC 端**：沿用 Anchor 既有的古典诗境视觉体系（默认「海月潮生」+ 黄铜强调色 `#9A7330`）、悬浮毛玻璃底栏与 `lucide-react` 图标，单手操作流畅简洁。

---

## 2. 功能范围与边界（Scope）

### 2.1 移动端核心功能（In-Scope）
| 模块 | 核心能力 | 汇报/远程场景价值 |
| :--- | :--- | :--- |
| **1. 待办任务 (Tasks)** | 今日/全部/已完成/按项目筛选；状态流转（`todo` → `doing` → `confirm` → `done`）；优先级（P1~P4）；快速勾选完成；新建/编辑/软删除任务；查看/上传图片附件 | 随时核对并更新工作进度 |
| **2. 日程 (Schedule)** | 月历视图（公历 + 农历 + 任务标记点）；点击日期查看当日及跨天任务；快捷在该日期新建任务 | 快速对齐排期与截止时间 |
| **3. 知识库 (Knowledge)** | 浏览仓库 `docs/` 目录树；按需拉取并离线缓存 Markdown 文档；阅读与轻量编辑保存；PDF 文档按需拉取预览；图片附件自动映射解析 | 远程查阅方案文档、会议纪要与周报 |
| **4. 随手记 (Notes)** | 按日期分组的时间流卡片；标签筛选；顶部/悬浮快速录入文字与标签；支持附带图片；编辑/软删除 | 会议现场/汇报中随时记要点 |
| **5. 复盘与汇报 (Review)** | 今日 / 本周 / 本月 / 自定义时间段统计；完成数、完成率、沉淀记录 KPI；近 4 周推进热力图；**一键复制 Markdown 汇报摘要** | 汇报工作的核心提效入口 |
| **6. 全局能力** | 顶部同步状态胶囊（已同步 / 待推送 N / 同步中 / 离线）；Gitee 仓库配置与测试连接；全局搜索（任务/笔记/知识库标题）；浅/深色及诗境主题切换 | 开箱即用、状态透明 |

### 2.2 明确放弃的功能（Out-of-Scope）
以下均为 PC 端专属能力，移动端**不开发、不迁移**：
- 桌面截图、OCR 识别与离线翻译
- 本地智能体协议（MCP）服务与审计日志
- 系统剪贴板历史监控
- 桌面悬浮便签（Stickies）与全局快捷键
- PC 本地外部挂载知识库目录（`docRoots`，本机私有，不进 Git）

---

## 3. 整体技术架构

### 3.1 技术栈选型（与 PC 端保持同构，最大化复用）
- **前端框架**：React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4
- **状态管理**：Zustand 5
- **图标库**：`lucide-react`（与 PC 端完全一致）
- **本地离线存储**：IndexedDB（推荐 `idb` 轻量封装，存 JSON 分片、本地文件 SHA 快照、离线变更队列、按需缓存的 Markdown/附件）
- **PWA 离线能力**：`vite-plugin-pwa`（Workbox precache 应用静态资源，确保弱网/断网秒开）
- **Android 原生打包**：Capacitor 6+（启用内置 `CapacitorHttp` 插件，原生层直连 Gitee API，无 CORS 限制；Token 存原生安全存储）
- **Markdown 渲染与 PDF 预览**：轻量 Markdown 渲染（对齐 PC 端 `.m-md-prose` 样式）+ `pdfjs-dist`（按需动态加载，不阻塞首屏）

### 3.2 核心分层设计（SyncTransport 抽象层）
由于 **Gitee OpenAPI v5 不支持浏览器直接跨域（CORS）**，同步引擎必须将「协议逻辑」与「网络通道」解耦：

```text
┌──────────────────────────────────────────────────────────┐
│  React UI（待办 / 日程 / 知识库 / 随手记 / 复盘 / 设置）    │
├──────────────────────────────────────────────────────────┤
│  Domain & Merge 层（复用 PC 端 types.ts / merge.ts LWW）  │
├──────────────────────────────────────────────────────────┤
│  Local Store（IndexedDB：分片缓存 + 脏队列 + SHA 索引）    │
├──────────────────────────────────────────────────────────┤
│  GiteeSyncEngine（增量 Tree 对比 / 语义合并 / 冲突副本）   │
├──────────────────────────────────────────────────────────┤
│  HttpTransport 抽象层（自动检测运行环境）                  │
│   ├─ Capacitor 原生环境 → CapacitorHttp 直连 gitee.com    │
│   └─ 浏览器/PWA 环境   → fetch 同源 /api/gitee/* 边缘转发 │
└──────────────────────────────────────────────────────────┘
```

> **扩展性**：后续如需支持 GitHub / GitLab，只需新增对应的 `GitProvider` 实现，上层 UI 和本地存储零改动。

---

## 4. 数据契约与 PC 端兼容规范（红线要求）

### 4.1 仓库文件读写权限边界
| 仓库路径 | 移动端权限 | 说明 |
| :--- | :--- | :--- |
| `tasks.json` | **读 / 写** | 任务数组 `Task[]`，写回前必须执行 `mergeEntityArrays` + `normalizeTask` |
| `projects.json` | **读 / 写** | 项目数组 `Project[]` |
| `notes.json` | **读 / 写** | 随手记数组 `Note[]` |
| `meta.json` | **读 / 写** | 工作区元信息（`schemaVersion: 1`, `lastOpenDate`, `docOrder` 等） |
| `docs/**` | **按需读 / 写** | 仅读写 `.md` / `.pdf` 及 `docs/meta.json`；图片引用相对路径保持 `../attachments/<id>.<ext>` |
| `attachments/**` | **按需读 / 新增写** | 仅新增上传（先前端压缩，单图 ≤ 15 MB，禁止 SVG），**移动端不执行孤儿附件删除** |
| `stickies.json` | **严禁修改** | PC 桌面便签数据，原样保留 |
| `members.json` / `assignments.json` | **严禁修改** | PC 保留分片，原样保留 |
| `daily/*.json` | **严禁修改** | PC 按周归档数据，原样保留 |
| `reports/**` | **只读（可选）** | 复盘导出报告，移动端默认不覆盖 |
| `.gitignore` | **严禁修改** | PC 端维护 |

### 4.2 JSON 落盘格式规范
- 编码：UTF-8，**严格使用 LF（`\n`）换行**，文件末尾保留一个 `\n`，缩进为 2 空格（`JSON.stringify(data, null, 2) + '\n'`），与 PC 端 `atomic_write_text` 保持一致，避免无意义 Git diff。
- ID 生成：使用 `crypto.randomUUID()`（兼容兜底与 PC 端 `createId()` 一致）。
- 时间戳：`createdAt`、`updatedAt`、`deletedAt` 均为 Unix 毫秒时间戳（`Date.now()`）。
- 软删除：删除任务/项目/随手记时**不可物理删除数组元素**，必须写入 `deletedAt: Date.now()` 并同步更新 `updatedAt: Date.now()`。

---

## 5. Gitee OpenAPI v5 同步引擎与冲突处理设计

### 5.1 核心 API 映射（Gitee API v5）
- **测试连接 / 获取分支 HEAD**：`GET /api/v5/repos/{owner}/{repo}/branches/{branch}`
- **获取全仓文件树（仅 1 次请求）**：`GET /api/v5/repos/{owner}/{repo}/git/trees/{branch_sha}?recursive=1`
  - 返回每个文件的 `path`、`sha`、`size`、`type`。本地仅需对比 `sha` 即可精准识别哪些分片/文档发生了变更。
- **读取单个文件（Blob）**：`GET /api/v5/repos/{owner}/{repo}/git/blobs/{file_sha}`（Base64 解码为 UTF-8 / 二进制）
- **新增文件**：`POST /api/v5/repos/{owner}/{repo}/contents/{path}`（传 `content` Base64、`message`、`branch`）
- **更新文件**：`PUT /api/v5/repos/{owner}/{repo}/contents/{path}`（传 `content` Base64、`sha` 原文件 SHA、`message`、`branch`）
- **Commit 信息规范**：统一前缀 `sync(anchor-mobile): YYYY-MM-DD HH:mm`，方便在 PC 端提交历史中清晰辨识来源。

### 5.2 双向同步状态机（Pull → Merge → Push）
1. **Pull 阶段**：
   - 拉取远端分支最新 Tree；
   - 对比本地记录的 `lastSyncedShas`：仅拉取 SHA 变化的 `tasks.json` / `projects.json` / `notes.json` / `meta.json`；
   - `docs/` 仅更新目录树索引（不自动下载全文），用户点击某篇文档时再按需拉取并写入 IndexedDB 缓存。
2. **Merge 阶段（完全对齐 PC 端语义）**：
   - **JSON 分片**：调用与 PC 端一致的 `mergeWorkspaces(local, remote)`：
     - 按 `id` 归并，比较 `updatedAt`（Last-Write-Wins）；
     - 保留未过期的 `deletedAt` 墓碑。
   - **知识库 Markdown 文档**：
     - 仅本地改、远端未改（远端 `sha === baseSha`）→ 直接推送本地版本；
     - 仅远端改、本地未改 → 覆盖本地缓存；
     - **两端同时修改（`remoteSha !== baseSha` 且本地有脏改）** → **严禁覆盖**！保留远端原文件，将本地版本按 PC 端同款命名规则新建为 `<stem>.conflict-YYYYMMDD-HHMMSS.md` 推送到同目录，并弹窗提示用户。
3. **Push 阶段（乐观锁与自动重试）**：
   - 仅推送有实际内容变更的分片/文档；
   - 若 `PUT /contents/{path}` 返回 `409 Conflict` 或 SHA 不匹配错误（说明同步间隙 PC 端刚推了新提交），自动回退重新执行一次 `Pull → Merge → Push`（最多重试 2 次）。

### 5.3 应对「PC 端 3 天墓碑」的移动端防护策略
PC 端 `TOMBSTONE_TTL_MS` 为 3 天且不修改 PC 代码。为避免移动端长时间未同步导致已删条目复活：
- **启动自动拉取**：App 每次回到前台（距上次同步 > 5 分钟且有网）自动静默 Pull；
- **超期提醒**：若检测到距离上次成功同步超过 **48 小时**，顶栏同步胶囊高亮提示「建议立即同步，避免多端删除记录不同步」。

---

## 6. 交互与视觉规范（对齐 PC 端）

> 完整可点击页面流转请直接打开交互原型图：[prototype.html](./prototype.html)

### 6.1 主题与色彩 Token
默认启用 PC 端原生诗境 **「海月潮生（nautical）」**（支持浅/深色自动跟随系统或手动切换），MVP 阶段至少内置 4 套高频诗境（`nautical` 海月潮生、`lapis` 雨过天青、`bamboo` 茂林修竹、`xuan` 宣纸墨韵），后续可扩展至全部 11 套：
- 浅色画布 `--bg-canvas: #E9F0F1` / 卡片 `--bg-card: #FFFFFF` / 主色 `--accent: #9A7330`（黄铜）
- 深色画布 `--bg-canvas: #151E26` / 卡片 `--bg-card: #1F2A35` / 主色 `--accent: #D4A959`

### 6.2 图标映射（统一使用 `lucide-react`）
| 入口 | 图标组件 | 说明 |
| :--- | :--- | :--- |
| 待办 Tab | `CheckCircle2` | 与 PC 端 `MobileApp.tsx` 一致 |
| 日程 Tab | `CalendarDays` | 与 PC 端一致 |
| 知识库 Tab | `BookOpen` | 与 PC 端一致 |
| 随手记 Tab | `Lightbulb` | 与 PC 端一致 |
| 复盘 Tab | `BarChart3` | 与 PC 端一致 |
| 同步 / 刷新 | `RefreshCw` / `WifiOff` | 旋转动画表示同步中 |
| 搜索 / 主题 | `Search` / `Sun` / `Moon` | 顶栏右侧快捷入口 |

### 6.3 移动端适配细节
- 全面适配 iOS 刘海屏与底部 Home Indicator：`padding-top: env(safe-area-inset-top)`、`bottom: calc(10px + env(safe-area-inset-bottom))`；
- 底部悬浮毛玻璃 TabBar（`.m-floating-tabbar`，圆角 `24px`，`backdrop-filter: blur(20px)`）；
- 禁用页面整体橡皮筋回弹（`overscroll-behavior-y: none`），仅内部列表容器滚动。

---

## 7. 安全与隐私要求（交付红线）

1. **边缘代理严格防 SSRF（最关键）**：
   - EdgeOne / Cloudflare 的 `/api/gitee/*` 转发函数**必须硬编码目标前缀为 `https://gitee.com/api/v5/`**；
   - 严禁接受客户端传入任意目标 URL；
   - 仅允许白名单 HTTP 方法（`GET` / `POST` / `PUT` / `DELETE` / `OPTIONS`）；
   - 禁止在服务端日志中打印 `access_token` 或 `Authorization` 头。
2. **Token 本地保管**：
   - PWA 端保存在本地 `localStorage` / IndexedDB，明确告知用户仅在私人设备使用，提供一键「退出并清除本地令牌与缓存」按钮；
   - Android Capacitor 端使用原生 Preferences / Keystore 保管，不以明文暴露至外部存储。
3. **无第三方埋点与中转落盘**：所有业务数据仅存在于手机本地与用户自己的 Gitee 私有仓库。

---

## 8. PC 端可复用资产清单（只读参考，严禁修改原仓）

开发团队可直接从 `d:\workspace\anchor\anchor` 中**拷贝/适配**以下纯前端模块至 `anchor-app`（无任何 Tauri 桌面依赖）：

| PC 端参考路径 | 复用内容 | 适配工作量 |
| :--- | :--- | :--- |
| `src/domain/types.ts` | 核心数据结构定义（`Task`, `Project`, `Note`, `Meta`, `Attachment`, `PoeticSkinId`） | 极低（裁剪桌面专属字段即可） |
| `src/domain/merge.ts` | `mergeWorkspaces`, `mergeEntityArrays`, `normalizeTask`, `normalizeWorkspace` | 零改动直接复用 |
| `src/domain/date.ts` / `lunar.ts` / `schedule.ts` | 日期工具、农历计算、日程排期逻辑 | 零改动直接复用 |
| `src/domain/review.ts` / `search.ts` / `docs.ts` | 复盘统计计算、全文检索、知识库目录树构建与相对路径解析 | 零改动直接复用 |
| `src/domain/poeticThemes.ts` | 11 套古典诗境主题配置与根节点挂载函数 | 零改动直接复用 |
| `src/mobile/mobile.css` | 移动端毛玻璃底栏、Markdown 阅读排版（`.m-md-prose`）样式 | 零改动直接复用 |
| `src/mobile/Mobile*Tab.tsx`、`MobileTaskEditor.tsx` | 5 大页面与编辑器交互组件 | 中等（将 `mobileApi` 替换为本地 Store + 同步触发） |

---

## 9. 里程碑排期与 QA 验收标准

### 9.1 建议迭代节奏
- **Phase 1（MVP v1.0，核心可用）**：工程搭建 + IndexedDB 本地层 + Gitee API v5 同步引擎 + Edge Function 代理 + 待办/随手记/复盘（含一键复制汇报）+ 腾讯云 EdgeOne Pages 上线。
- **Phase 2（v1.1，完整功能）**：日程（含农历）+ 知识库 Markdown 按需阅读/编辑与冲突副本 + 图片压缩上传 + Capacitor 打包 Android APK。
- **Phase 3（v1.2，体验打磨）**：PDF 按需预览 + 全局搜索 + 诗境皮肤完整切换 + 弱网/断网细节优化。

### 9.2 核心验收用例（QA 必须全部通过）
1. **双向无损同步**：PC 端新增任务 A 并 push → 手机端 Pull 可见任务 A → 手机端勾选完成并新增任务 B、Push → PC 端 `git pull` 成功无报错，数据完全一致。
2. **离线并发冲突合并**：PC 与手机同时断网，双方分别修改不同任务及同一任务的不同时间点 → PC 先 Push → 手机联网同步 → 触发 LWW 语义合并，双方新增数据均保留，同一任务以最新 `updatedAt` 为准，无 JSON 格式损坏。
3. **PC 专属文件零污染**：手机端多次增删改同步后，检查 Gitee 提交记录，`stickies.json`、`daily/`、`.gitignore` 的内容与 SHA **零变化**。
4. **知识库文档冲突保护**：PC 与手机同时修改同一篇 `.md` 文档 → 手机同步时自动生成 `<name>.conflict-YYYYMMDD-HHMMSS.md`，两份文稿均不丢失。
5. **双端运行验收**：
   - iOS Safari 打开 EdgeOne Pages 地址 → 添加到主屏幕 → 飞行模式下能打开 App 查看已缓存任务与周报；
   - Android 安装 Capacitor APK → 无需打开浏览器，原生直连 Gitee 同步耗时 < 3 秒。
