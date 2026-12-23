<p align="center">
  <img src="public/app-icon.png" width="112" alt="锚点 Anchor" />
</p>

<h1 align="center">Anchor Mobile · 锚点移动端</h1>

<p align="center"><strong>Anchor（PC 版）的手机端搭档：离线优先的 PWA + Android 原生壳，与桌面端通过你自己的 Gitee 私有仓库无损双向同步。</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square" alt="Vite 6" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Capacitor-7-119EFF?style=flat-square" alt="Capacitor 7" />
  <img src="https://img.shields.io/badge/PWA-offline--first-5A0FC8?style=flat-square" alt="PWA" />
  <img src="https://img.shields.io/badge/Android-GitHub%20Actions-181717?style=flat-square&logo=github" alt="Android Release" />
</p>

<p align="center">
  <a href="https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6">🌐 在线使用（PWA）</a> ·
  <a href="https://github.com/LQ742394833/anchor-app/releases">📦 Android APK 下载</a> ·
  <a href="docs/PRD.md">📄 产品需求文档</a> ·
  <a href="docs/DEPLOYMENT.md">🚀 部署手册</a> ·
  <a href="docs/prototype.html">🎨 交互原型</a>
</p>

---

## 目录

- [一、这是什么](#一这是什么)
- [二、与 Anchor（PC 版）的关系](#二与-anchorpc-版的关系)
- [三、系统架构](#三系统架构)
- [四、功能详解](#四功能详解)
  - [4.1 待办](#41-待办)
  - [4.2 待办编辑抽屉](#42-待办编辑抽屉)
  - [4.3 日程](#43-日程)
  - [4.4 知识库](#44-知识库)
  - [4.5 文档阅读与编辑](#45-文档阅读与编辑)
  - [4.6 随手记](#46-随手记)
  - [4.7 复盘](#47-复盘)
  - [4.8 全局搜索](#48-全局搜索)
  - [4.9 外观与字号](#49-外观与字号)
  - [4.10 同步设置](#410-同步设置)
- [五、同步机制](#五同步机制)
- [六、双通道交付与更新](#六双通道交付与更新)
- [七、快速开始](#七快速开始)
- [八、目录结构](#八目录结构)
- [九、测试](#九测试)
- [十、已实现边界与已知限制](#十已实现边界与已知限制)
- [十一、安全与隐私](#十一安全与隐私)
- [十二、相关文档](#十二相关文档)

---

## 一、这是什么

**Anchor Mobile** 是 [Anchor 桌面版（PC 端）](../anchor) 的移动端延伸，面向「在手机上快速记录、随身查看、随手推进」的场景。它不是另一套待办软件，也不是 PC 端的网页抄写版，而是**同一份个人工作区（待办 / 项目 / 随手记 / 知识库）在手机上的第二个入口**：

| 特性 | 说明 |
| --- | --- |
| **离线优先** | 所有工作区数据先落手机本地 IndexedDB，断网照常读写，联网后自动补推 |
| **数据无损双向同步** | 与 PC 端共用同一个 Gitee 私有仓库，按 `id` + `updatedAt` 做 LWW 合并，任何一端都不覆盖另一端 |
| **PC 零改动** | 不改 PC 任何代码、不依赖 PC 开机、不依赖 PC 进程，PC 端甚至不需要知道手机端存在 |
| **零成本多端** | PWA 一条链接即可在 iOS / Android 浏览器使用；Android 另有签名 APK，由 GitHub Actions 自动构建与分发 |
| **视觉同源** | 与 PC 共享 11 套古典诗境皮肤、5 档强调色、4 档字号，默认「满船星河 + 航标绿」与 PC 1.8 一致 |
| **代码同源** | 合并、日期、农历、日程、复盘、搜索、文档树、Markdown 渲染等纯函数直接移植自 PC 的 `domain/`，口径一致 |

**典型使用场景**

- 通勤路上用手机把灵感记成「随手记」，到电脑前在 PC 上「转为待办」继续推进；
- 在手机上勾选任务、调整优先级与截止日期，PC 端打开即见最新状态；
- 在手机上看 `docs/` 下的方案文档、会议纪要，顺手改两句话并推送回仓库；
- 出差途中用「复盘」看一眼本周完成了多少、精力分布在哪个项目。

---

## 二、与 Anchor（PC 版）的关系

### 2.1 一句话：同一份数据的两个客户端，共用一条同步通道

Anchor 是本地优先的个人工作台：PC 端（Tauri 2 + React 19 + Rust）负责重活（本地 MCP 智能体、截图 OCR、离线翻译、剪贴板历史、桌面悬浮便签、外部挂载知识库等），移动端只做「手机该做的事」——看、记、勾、改。

两端**不直接通信**，而是各自与同一个 Gitee 私有数据仓库同步。这个仓库本来就是 PC 端的存储后端，移动端只是以「遵守数据契约的第二个写入方」身份接入：

```mermaid
flowchart LR
    PC["Anchor PC 端<br/>Tauri 2 桌面应用"]
    MO["Anchor Mobile<br/>PWA / Android APK"]
    GIT[("Gitee 私有仓库<br/>meta.json · tasks.json<br/>projects.json · notes.json<br/>docs/** · attachments/**")]

    PC <-->|"PC 既有的 Git 同步"| GIT
    MO <-->|"REST API v5 / Git Trees / Contents"| GIT

    style PC fill:#2A2E3A,stroke:#9A7330,color:#F0E6D2
    style MO fill:#2A2E3A,stroke:#3DA5D9,color:#F0E6D2
    style GIT fill:#1B1F2A,stroke:#7BA05B,color:#F0E6D2
```

### 2.2 数据契约（移动端能做什么、绝不能做什么）

这是移动端对仓库的硬边界，写在同步引擎里，不依赖约定自觉：

| 路径 / 分片 | 移动端权限 | 说明 |
| --- | --- | --- |
| `meta.json` / `tasks.json` / `projects.json` / `notes.json` | **读 / 写** | 四个核心分片，LWW 合并，只推有差异的分片 |
| `docs/*.md` | **读 / 按需写** | 点击才拉正文并缓存；编辑后仅推送该篇，两端同改生成冲突副本 |
| `docs/*.pdf` | **只读** | 仅索引与展示（预览能力见[已知限制](#十已实现边界与已知限制)） |
| `attachments/**` | **只增不删** | 上传图片写入新文件；移除附件仅解除引用，不删远端孤儿文件 |
| `stickies.json`（PC 桌面便签） | **严禁触碰** | 合并时强制清空 `stickies`，永不写该文件，避免破坏 PC 悬浮便签 |
| `docRoots`（PC 外部挂载目录的绝对路径） | **不写入** | 属于 PC 本机私有配置，不进 Git |
| `meta.order` / `meta.docOrder`（排序） | **读 / 写** | 目录树自定义顺序经 `docOrder` 同步回 PC |
| 提交信息 | **固定格式** | `sync(anchor-mobile): YYYY-MM-DD HH:mm`，便于在 Git 历史里区分来源 |

**落盘规范**（与 PC 一致，保证两边逐字节可比）：

- JSON 一律 `JSON.stringify(data, null, 2) + '\n'`，UTF-8 编码、LF 换行；
- 只写入「相对基线有差异」的分片，避免无意义提交与冲突；
- 墓碑（`deletedAt`）保留 3 天（`TOMBSTONE_TTL_MS = 3 * 24 * 60 * 60 * 1000`），过期随合并清理；
- 移动端从不改写 PC 的本机专属字段。

### 2.3 从 PC 移植了什么

移动端**零修改 PC 代码**，但把 PC 里「纯函数 + 类型 + 主题变量」这一层原样搬了过来，保证两端算出来的结果完全一致：

| 移植模块 | 来源 | 移动端用途 |
| --- | --- | --- |
| `types.ts` / `merge.ts` | PC `domain/` | 工作区数据结构、`mergeWorkspaces`、LWW 合并、`normalizeTask` |
| `date.ts` / `lunar.ts` / `schedule.ts` | PC `domain/` | 日期口径、农历短标、月历与日程区间计算 |
| `review.ts` | PC `domain/` | 复盘 5 段颗粒度统计与 Markdown 汇报生成 |
| `search.ts` | PC `domain/` | 全局搜索（任务 / 项目 / 随手记） |
| `docs.ts` / `docSync.ts` / `docMove.ts` | PC `domain/` 与 `src-tauri/src/docs.rs` | 文档目录树、相对链接重写、跨目录移动、冲突副本命名 |
| `markdown.ts` / `codeHighlight.ts` | PC 渲染口径 | Markdown → HTML、代码高亮（lowlight，按需加载语言包） |
| `taskContent.ts` / `projectColor.ts` | PC `domain/` | 待办正文摘要派生、项目 8 色板 |
| `poeticThemes.ts` | PC 主题 | 11 套诗境皮肤与 5 档强调色变量 |
| `semver.ts` | PC `domain/` | 版本比较（App 内更新检查） |
| `stickies.ts` | PC `domain/` | 仅用于读取 PC 便签类型定义（移动端不展示、不写） |

### 2.4 能力对照：哪些事在哪一端做

| 能力 | Anchor PC 端 | Anchor Mobile |
| --- | :---: | :---: |
| 待办 / 项目 / 状态看板 / 优先级 / 截止日期 | ✅ | ✅ |
| 日程（月历 / 周历 / 农历 / 未排期池） | ✅ | ✅ |
| 随手记 / 标签 / 转待办 | ✅ | ✅ |
| 复盘（日 / 周 / 月 / 年 / 自定义 + 热力日历 + Markdown 汇报） | ✅ | ✅ |
| 知识库目录树 / 阅读 / 编辑 / 拖拽移动 / 删除 | ✅ | ✅ |
| 11 套诗境皮肤 + 5 档强调色 + 4 档字号 | ✅ | ✅ |
| **本地 MCP 智能体** | ✅ | ❌ PC 专属 |
| **截图 OCR / 离线翻译** | ✅ | ❌ PC 专属 |
| **剪贴板历史** | ✅ | ❌ PC 专属 |
| **桌面悬浮便签** | ✅ | ❌ PC 专属（移动端不写 `stickies.json`） |
| **外部挂载知识库目录** | ✅ | ❌ PC 专属（`docRoots` 不进 Git） |
| **PDF 文档预览** | ✅ | ⏳ 待接入（见已知限制） |
| **知识库新建文档 / 新建目录** | ✅ | ❌ 移动端只管理既有文档（移动 / 重命名 / 删除 / 编辑） |
| 同步方式 | PC 既有 Git 同步 | 浏览器走同源代理 / 原生壳直连 Gitee API |
| 分发 | 桌面安装包 | PWA 链接 + GitHub Releases APK |

### 2.5 与 PC 的「互不干扰」约定

1. **PC 不被修改**：移动端仓库（`anchor-app`）独立于 PC 仓库（`anchor`），PC 侧零代码变更；
2. **PC 不必开机**：手机只与 Gitee 通信，PC 关不关机不影响手机读写；
3. **互不覆盖**：合并是「同一实体按 `updatedAt` 取新」，不是整文件覆盖，两端同时改不同条目不会互相抹掉；
4. **同一文档两端同时改**：不静默覆盖，生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md` 冲突副本，由人决定取舍；
5. **默认外观一致**：默认「满船星河（`frost-night`）+ 航标绿（`green`）」，与 PC 1.8 的默认选择相同，换设备不突兀；
6. **数据各自独立**：PWA 与 APK 在手机上各用各的 IndexedDB，互不共享；它们通过同一个 Gitee 仓库汇总成一份数据。

---

## 三、系统架构

![系统架构图](docs/images/architecture.svg)

分层职责：

| 层次 | 位置 | 职责 |
| --- | --- | --- |
| **应用层** | `src/App.tsx`、`src/tabs/*`、`src/components/*` | 5 个底部页签 + 顶栏 + 全局浮层（搜索 / 同步设置 / 外观 / 编辑抽屉 / 确认框 / Toast / 更新提示条） |
| **状态层** | `src/store/workbench.ts`（Zustand） | 工作区 CRUD、知识库文档与附件、同步动作编排、`useSyncIndicator` 状态指示 |
| **领域层** | `src/domain/*` | 与 PC 同源的纯函数：合并、日期、农历、日程、复盘、搜索、文档树、链接重写、图片压缩等 |
| **本地存储** | `src/storage/db.ts`（`idb`） | IndexedDB `anchor-mobile-db` v2：`kv` / `docs` / `assets` 三个 store + 两个 localStorage 备份键 |
| **同步层** | `src/sync/engine.ts`、`manager.ts`、`transport.ts` | Pull → Merge → Push、增量与冲突重试、自动拉取 / 自动推送触发器、传输通道抽象 |
| **服务层** | `src/services/updater.ts`、`codeHighlight.ts` | App 内更新检查（GitHub Releases）、按需代码高亮 |
| **分发层** | `server.mjs`、`functions/`、`.github/workflows/` | 静态托管 + Gitee 边缘代理、Android 签名构建与 Release 发布 |

**技术栈**：React 19 · TypeScript 5.8 · Vite 6 · Tailwind CSS v4 · Zustand 5 · `idb` 8 · `lucide-react` · `highlight.js` / `lowlight` · `vite-plugin-pwa` · Vitest · Capacitor 7（Android + Browser）· `pdfjs-dist`。

---

## 四、功能详解

五个底部页签：**待办**（`CheckCircle2`）· **日程**（`CalendarDays`）· **知识库**（`BookOpen`）· **随手记**（`Lightbulb`）· **复盘**（`BarChart3`）。默认落地页为「知识库」，顶栏左上角品牌图标随当前页签切换。

**顶栏**（全页签常驻）：全局搜索 · 立即同步（同步中旋转）· 深浅色切换 · 外观与字号 · 同步设置。右侧状态点 + 徽标直观显示同步健康度：同步中（蓝）/ 未配置（灰）/ 错误（红）/ 有未推送分片（橙，显示「待推送 N 个分片」）/ 尚未同步（灰）/ 已同步（绿）/ 超过 48 小时未同步（橙）。

---

### 4.1 待办

<p align="center">
  <img src="docs/images/screen-tasks-dark.png" width="260" alt="待办列表（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-tasks-board-dark.png" width="260" alt="状态看板（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-tasks-light.png" width="260" alt="待办列表（浅色）" />
</p>

- **今日罗盘**：24 刻度罗盘 + DIN 字体日期 + 星期与农历月，直读「今日完成 done/total」；
- **顺延逾期**：一键「顺延逾期 N」，把已逾期的任务批量改为今天；
- **三段视图**：`列表 / 状态看板 / 项目` 分段切换；
  - **列表**：行内快建「新建待办…」，6 段筛选 `今日 / 逾期 / 本周 / 本月 / 全部 / 已完成`（每段带实时计数），项目药丸切换；
  - **状态看板**：4 列 `todo → doing → confirm → done`（待办 / 进行中 / 待确认 / 已完成），行内快捷流转按钮；
  - **项目**：新建 / 编辑 / 删除项目，8 色色板（`PROJECT_COLOR_PALETTE`）；删除项目可选「仅解绑任务」或「连同任务删除」（提示「项目已删除（任务已解绑保留）」）；
- **任务行**：优先级色环形勾选（P1~P4），完成后触发 3 圈声呐扩散动效；
- **FAB**：右下角悬浮按钮新建待办。

### 4.2 待办编辑抽屉

<p align="center">
  <img src="docs/images/screen-task-editor-dark.png" width="300" alt="待办编辑抽屉" />
</p>

- **单框 Markdown 正文**：首行自动派生摘要（≤140 字），支持 `- [ ]` 子清单；
- **航线状态条**：`StatusRoute` 可视化切换 待办 / 进行中 / 待确认 / 已完成；
- **元信息**：优先级 P1~P4、所属项目药丸、截止日期（今天 / 明天 / 清除）、跨天起始与时间段（`startTime` / `endTime`）；
- **图片附件**：`AttachmentPicker` 选择图片，大图自动压缩至最长边 1920px，单张不超过 15MB，写入仓库 `attachments/`；
- **删除**：软删除（写入 `deletedAt`，3 天后随同步彻底清理）。

### 4.3 日程

<p align="center">
  <img src="docs/images/screen-schedule-dark.png" width="300" alt="日程（深色）" />
</p>

- **月 / 周切换**（`compactWeek`，「收起周历 / 展开月历」），周日起始；
- **农历短标**：每个日期格显示农历短标（`lunar.ts`）；
- **任务圆点**：按任务时间区间与日期格的交集渲染（跨天任务不截断）；
- **选中日列表**：展示当天任务，含时间范围 / 全天 / 跨天标记 / 项目色条 / 完成勾选；
- **未排期池**：折叠展示未排期任务，可「排入此日」；
- **右上角「+ 排入新任务」**：新建任务并带入当前选中日期。

### 4.4 知识库

<p align="center">
  <img src="docs/images/screen-knowledge-dark.png" width="260" alt="知识库目录树（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-knowledge-light.png" width="260" alt="知识库目录树（浅色）" />
</p>

- **目录树来源**：同步时把远端 `docs/**` 目录索引写入本地 `docsTree`（`buildDocsIndexFromTree`），支持 `meta.docOrder` 自定义顺序；
- **浏览**：逐级展开 / 收起（状态存 `localStorage: anchor_kb_expanded_v1`）、展开全部 / 收起全部、按文件名或路径筛选；
- **拖拽排序与移动**（长按触发：触屏 380ms、移动容差 8px；鼠标 5px）：
  - 拖到兄弟项上 / 下半区 → 调整顺序（写入 `meta.docOrder`）；
  - 拖到目录中部或悬停折叠目录 550ms 自动展开后放入 → 跨目录移动（`moveDocEntry`：新路径写入 → 旧路径删除，并重写全库相对链接与附件相对深度；`linkIndex` / `pendingLinkCheck` 优化）；
  - 拖拽幽灵横向固定原行位置，仅纵向跟随；末尾有 `GripVertical` 手柄；
- **删除**：行尾竖排 `⋯` 菜单 → 文件 / 目录（递归）删除，`ConfirmDialog` 危险态二次确认；`deleteDocEntry` 预检远端 sha、并发 3 路 DELETE，失败项入 `pendingDeletes` 下次同步补删；
- **空态**：提示「尚未配置 Gitee 同步，或仓库 docs/ 下暂无 Markdown/PDF 文档」；
- **边界**：移动端**不新建**文档 / 目录（编辑、移动、重命名、删除可做）。

### 4.5 文档阅读与编辑

<p align="center">
  <img src="docs/images/screen-doc-reader-dark.png" width="260" alt="文档阅读抽屉（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-doc-reader-light.png" width="260" alt="文档阅读抽屉（浅色）" />
</p>

- 点击 `.md` 打开 `DocReaderDrawer`：按需拉取正文并写入本地缓存（缓存有效优先，拉取失败回退过期缓存）；
- **渲染**：`markdownToHtml` → `.m-md-prose`，支持代码高亮、GFM 表格、引用 / callout、任务清单，图片经资产缓存转 blob URL；
- **阅读辅助**：自动抽取「目录」（`extractToc`）、字数统计与阅读时长、当前路径（如 `docs/方案设计/移动端离线同步设计.md`）；
- **编辑**：切换源码 textarea，保存后作为脏文档进入自动推送队列；
- **冲突处理**：同一文档两端同时修改，同步引擎生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md` 冲突副本，不静默覆盖；
- **PDF**：目录树中仅显示 `PDF` 标记，点击提示「PDF 预览将在 Phase 3 接入」。

### 4.6 随手记

<p align="center">
  <img src="docs/images/screen-notes-dark.png" width="300" alt="随手记（深色）" />
</p>

- **搜索 + 标签筛选**：`全部` 药丸 + 去重标签药丸（最多 6 个）；
- **按日分组**：今天 / 昨天 / 具体日期，卡片直接 Markdown 渲染；
- **转待办**：卡片上一键「转为待办」，生成今日待办；
- **编辑抽屉** `NoteEditorDrawer`：Markdown 实时预览切换、标签以空格或逗号分隔（最多 6 个）、图片附件、删除为软删除（3 天后清理）。

### 4.7 复盘

<p align="center">
  <img src="docs/images/screen-review-dark.png" width="260" alt="复盘（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-review-light.png" width="260" alt="复盘（浅色）" />
</p>

- **颗粒度**：日 / 周 / 月 / 年 / 自定义（默认周），左右翻页切换周期，自定义可设起止日期；
- **指标仪表**：完成 / 新建 / 文档 / 灵感四列 + 竖向完成率水深计 + 「最多的一天」；
- **完成热力日历**：5 级水深、横向撑满、最长 42 格（短周期往前补 28 天，长周期取 35 天）；
- **精力分布**：按项目统计任务投入；
- **明细清单**：已完成待办、新建待办、知识库文档记录、周期灵感（预览默认 15 / 12 / 12 条，可展开全部）；
- **风险提示**：待确认与逾期任务红卡置顶；
- **一键汇报**：右下角 FAB「复制 Markdown 汇报」（`generateReviewMarkdown`），复制成功 Toast「已复制复盘 Markdown 报告」；
- 统计口径完全复用 PC `domain/review.ts`；知识库更新口径为 `docsTree.updatedAt || syncState.docUpdatedAt`。

### 4.8 全局搜索

<p align="center">
  <img src="docs/images/screen-search-dark.png" width="300" alt="全局搜索（深色）" />
</p>

- 复用 PC `searchWorkspace`，覆盖任务 / 项目 / 随手记（不含知识库正文，不含 PC 便签 `sticky`）；
- 点击结果：任务打开编辑抽屉、项目跳转待办「项目」子视图、随手记打开编辑抽屉。

### 4.9 外观与字号

<p align="center">
  <img src="docs/images/screen-appearance-dark.png" width="300" alt="外观与字号面板（深色）" />
</p>

- **主题**：浅色 / 深色 / 自动（仅「海月潮生」支持自动跟随系统；固定极性皮肤会 Toast 提示）；
- **11 套诗境皮肤**（与 PC 同源）：海月潮生 `nautical`、雨过天青 `lapis`、茂林修竹 `bamboo`、云帆沧海 `briefing`、红炉点雪 `column`、方塘一鉴 `academic`、晴窗日暖 `flexoki`、秋水文章 `newsprint`、松烟点绛 `xuan`、满船星河 `frost-night`（默认）、淡墨留白 `pure-print`；
- **5 档强调色**：黄铜 `brass` / 系统蓝 `blue` / 海图蓝 `chart` / 航标绿 `green`（默认）/ 石墨 `graphite`；
- **字号**：小 / 正常 / 大 / 超大（`FONT_SCALE_FACTOR` 0.875 / 1 / 1.125 / 1.25，写入 `data-font` 与 `--fs`）；
- **版本区**：底部显示当前版本（`v…`）+ 原生壳「检查更新」按钮；
- 提示「外观与字号仅保存在本机，不随同步写入仓库」。

### 4.10 同步设置

<p align="center">
  <img src="docs/images/screen-sync-sheet-dark.png" width="300" alt="同步设置抽屉（深色）" />
</p>

- **通道**：显示当前通道（「浏览器 / PWA 走同源边缘代理，原生端走 Capacitor 直连」）、上次同步时间、待推送队列、错误条；
- **仓库配置**：可粘贴完整 Gitee 地址自动归一化为 `owner/repo`（`normalizeRepoPath`）、分支、同步模式显示（自动拉取·自动推送 / 手动拉取·手动推送）；
- **令牌**：默认掩码输入 + 眼睛切换明文，仅存本机（IndexedDB + localStorage 镜像）；
- **自动拉取**：开启后回到前台 / 联网，距上次同步超过 5 分钟静默触发；
- **自动推送**：开启后本地修改 2.5 秒去抖自动推送；
- **操作**：测试连接（只看令牌前缀，成功后自动保存并提示「配置已保存」）、保存配置、立即双向同步；
- **危险操作**：「清除本地令牌与全部本地数据」需二次确认，只清本机，不动 Gitee 仓库与 PC 数据。

---

## 五、同步机制

![同步流程图](docs/images/sync-flow.svg)

### 5.1 一轮同步 = Pull → Merge → Push

1. **拉取基线与文件树**：`getBranch` + `getTree` 一次拿到全仓文件树与 sha；
2. **增量下载**：只下载 sha 相对基线发生变化的四个核心分片（`meta / tasks / projects / notes`）；
3. **合并**：复用 PC `mergeWorkspaces`，按 `id` + `updatedAt` 做 LWW（Last-Write-Wins），墓碑 3 天过期；强制保留 `stickies` 为空，不触碰 PC 便签；
4. **差异计算**：用 `stableStringify` 逐分片比较，**只推有差异的分片**；
5. **冲突自动重试**：提交遇到 409 / 422 / conflict，自动整轮重试，最多 2 次（`MAX_PUSH_ATTEMPTS = 3`）；
6. **文档同步**：脏文档逐篇推送，单篇失败保留待重试，不拖累其他文档；
7. **状态落盘**：更新 `docsBaseShas`、`assetShas`、`docUpdatedAt`、`pendingDeletes`、`linkIndex`、`lastHeadSha`、脏标记等基线。

### 5.2 触发策略与红线

| 规则 | 取值 / 做法 |
| --- | --- |
| 自动拉取 | 回到前台（`visibilitychange`）或恢复联网（`online`），距上次同步 > 5 分钟静默触发 |
| 自动推送 | 本地修改后 2.5 秒去抖自动推送（`AUTO_PUSH_DEBOUNCE_MS = 2500`） |
| 首次启动 | 完成本地注水（`hydrated`）后立即尝试拉取一次 |
| 48 小时提醒 | 顶栏状态徽标在超过 48 小时未成功同步时变为橙色提醒 |
| 提交信息 | `sync(anchor-mobile): YYYY-MM-DD HH:mm` |
| 附件 | 上传写入 `attachments/`，删除仅解绑引用，不删远端文件 |
| 令牌 | 只存本机，随请求走 `Authorization` 头透传，不写仓库、不进日志 |

### 5.3 传输通道抽象（`sync/transport.ts`）

| 运行形态 | 通道 | 说明 |
| --- | --- | --- |
| 浏览器 / PWA | 同源 `/api/gitee/*` | 由 `server.mjs` 或边缘函数 `functions/api/gitee/[[path]].js` 转发到 `https://gitee.com/api/v5/`；方法白名单 `GET/POST/PUT/DELETE/OPTIONS`，对原始路径与解码后路径各做一次穿越校验，校验 `origin` / `pathname`，不打印令牌 |
| Android 原生壳 | `CapacitorHttp` 直连 | 直接请求 `https://gitee.com/api/v5/`，不依赖代理（`CapacitorHttp.enabled = true`、`androidScheme: 'https'`） |

### 5.4 本地存储结构（IndexedDB `anchor-mobile-db` v2）

| Store | 内容 |
| --- | --- |
| `kv` | 工作区快照 `workspace`、知识库目录索引 `docsTree`、界面偏好 `prefs`、同步配置 `syncConfig`、同步状态 `syncState` |
| `docs` | 按需拉取并缓存的知识库 Markdown 正文（含脏标记） |
| `assets` | 图片附件的 Blob 缓存（按 `relPath` + sha 校验） |

另有 `localStorage` 两项：`anchor_mobile_prefs_v1`（首帧防闪白）、`anchor_mobile_sync_v1`（同步配置镜像；主动清空 / 清数据时同步清镜像，不复活）。启动时调用 `navigator.storage.persist()` 申请持久化存储。

---

## 六、双通道交付与更新

![双通道交付与更新](docs/images/release-channels.svg)

### 6.1 PWA（iOS / Android 通用）

- 线上地址：<https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6>（无 sharecode 返回 403）；
- 托管方式：WorkBuddy 应用托管，云端常驻（`persistent: true`），启动命令 `npm ci` → `npm run build && node server.mjs`，监听 `PORT`（默认 3000）；
- Service Worker 采用 `registerType: 'autoUpdate'` + `skipWaiting` + `clientsClaim` + `cleanupOutdatedCaches`，缓存策略 `navigateFallback: '/index.html'`（排除 `/api/**`），预缓存 `js/css/html/png/svg/woff2`；新版本自动接管，无需手动刷新；
- iOS 支持「添加到主屏幕」：`index.html` 含 sharecode 记忆（`anchor_sharecode_v1`）与 apple-touch-icon 补码脚本，保证主屏图标与分享码可用；
- 可选部署：EdgeOne / Cloudflare Pages（`edgeone.json` 重写、`public/_routes.json` 仅 `/api/gitee/*` 走 Functions）。

### 6.2 Android APK（GitHub Releases 自动构建）

- 工作流：[`.github/workflows/android-release.yml`](.github/workflows/android-release.yml)（名称 `Android Release`）；
- 触发：推送 `v*` 标签，或手动 `workflow_dispatch`（可指定 `versionCode` / `versionName`）；
- 产物：`anchor-mobile-v<version>.apk` + `apk.sha256`（同时上传 Artifact 保留 30 天，标签触发时创建 GitHub Release）；
- 版本规则：标签 `vX.Y.Z` → `versionName = X.Y.Z`、`versionCode = X*10000 + Y*100 + Z`（手动触发回退 `1.0.<run_number>` / `1000 + run_number`）；
- 流程要点：Node 22 `npm ci` → 计算版本并注入 `VITE_APP_VERSION(_CODE)` → 构建 Web 产物 → JDK 21 → `npx cap sync android` → 从 Secrets 还原签名密钥与 `keystore.properties` → `./gradlew assembleRelease --no-daemon` → 重命名 APK 与生成校验文件 → 发布 → `Clean up local keystore`（`if: always()`）；
- 首次 Release：[v1.0.1](https://github.com/LQ742394833/anchor-app/releases/tag/v1.0.1)（APK 约 3.68 MB，SHA-256 `ba54cf76…f2f1`）；
- 签名密钥在仓库外（`../secrets/anchor-release.jks`，alias `anchor`，RSA 4096，10000 天），已配置到 GitHub Secrets：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；**必须备份**，丢失后无法覆盖升级；`android/.gitignore` 已忽略 `*.jks` / `*.keystore` / `keystore.properties`。

### 6.3 App 内更新检查

```mermaid
sequenceDiagram
    autonumber
    participant App as Android 原生壳
    participant GH as GitHub Releases
    participant Sys as 系统浏览器 / 安装器

    App->>GH: 启动静默请求 releases/latest（失败静默忽略）
    GH-->>App: tag_name + assets
    App->>App: 解析资产（优先 anchor-mobile-v*.apk）+ semver 比较
    alt 有新版
        App->>App: 底部浮出 UpdateBanner（去下载 / 忽略此版本）
        App->>Sys: 点击「去下载」→ @capacitor/browser Custom Tab 打开 APK 直链
        Sys->>Sys: 系统下载完成后由系统安装器覆盖安装
    else 无新版 / 已忽略
        App->>App: 不打扰
    end
```

- 实现位于 `src/services/updater.ts`：`isNativeShell()`、`checkForAppUpdate()`、`parseReleasePayload()`、`shouldShowUpdatePrompt()`、`openDownloadUrl()`、`readIgnoredUpdateVersion / writeIgnoredUpdateVersion`；
- 仅在 Android 原生壳启动时静默检查；外观面板「检查更新」可手动触发（无新版 Toast「当前已是最新版本」，有新版提示并打开下载）；
- 「忽略此版本」写入 `localStorage: anchor_mobile_update_ignored_v1`（不写 `meta.json`，不同步）；`UpdateBanner` 的 X 仅关闭本次提示；
- 无需 `REQUEST_INSTALL_PACKAGES` 权限：APK 由系统浏览器下载，再由系统安装器覆盖安装；覆盖升级的前提是使用同一签名密钥。

### 6.4 发版步骤

```bash
# 1. 升级版本并打标签（版本号由 CI 注入构建产物）
git tag v1.0.2
git push origin v1.0.2

# 2. 等待 GitHub Actions "Android Release" 完成，Release 自动生成 APK 与 sha256
```

---

## 七、快速开始

**环境要求**：Node.js 20+（CI 使用 Node 22）；本地构建 Android 需 JDK 21 与 Android SDK（`platforms/android-35`、`build-tools;35.0.0`）。

```bash
# 安装依赖
npm ci

# 开发模式（Vite Dev Server，已代理 /api/gitee → https://gitee.com/api/v5）
npm run dev

# 本地预览生产构建（含 /api/gitee 转发，默认端口 3000，可用 PORT / HOST 覆盖）
npm run build
npm run start

# 类型检查 / 单元测试
npm run typecheck
npm run test

# 同步 Web 产物到 Android 工程 / 构建调试 APK
npm run cap:sync
npm run android:build
```

**同步配置三步**：

1. 在 Gitee 创建（或复用 PC 正在使用的）私有仓库，例如 `your-name/my-daily-report`；
2. 生成具有 `projects` 读写权限的私人令牌；
3. 打开 App → 顶栏「同步设置」→ 粘贴仓库地址（自动归一化为 `owner/repo`）→ 填分支（默认 `master`）→ 粘贴令牌 → 「测试连接」→ 「保存配置」→ 「立即双向同步」。

---

## 八、目录结构

```text
anchor-app/
├── src/
│   ├── App.tsx                  # 应用外壳：顶栏、页签、浮层、启动更新检查
│   ├── app-types.ts             # 应用级类型（配置、偏好、Toast、同步状态等）
│   ├── tabs/                    # 五个页签：待办 / 日程 / 知识库 / 随手记 / 复盘
│   ├── components/              # 抽屉与浮层：编辑抽屉、文档阅读、搜索、同步设置、外观、日历仪表、更新提示条
│   ├── store/workbench.ts       # Zustand 工作台：CRUD、同步动作编排、状态指示
│   ├── domain/                  # 与 PC 同源的纯函数（合并、日期、农历、日程、复盘、搜索、文档、Markdown、主题…）
│   ├── sync/                    # engine.ts（同步引擎）/ manager.ts（自动触发）/ transport.ts（通道抽象）
│   ├── storage/db.ts            # IndexedDB 与 localStorage 存储层
│   ├── services/                # updater.ts（更新检查）/ codeHighlight.ts（代码高亮）
│   └── lib/                     # 主题应用等小工具
├── docs/                        # PRD、部署手册、交互原型、README 配图（images/）
├── public/                      # 图标、_routes.json、静态资源
├── functions/api/gitee/         # 边缘函数：/api/gitee/* 同源代理
├── android/                     # Capacitor Android 工程（含签名配置读取逻辑）
├── .github/workflows/           # Android Release 自动构建与发布
├── server.mjs                   # 静态托管 + /api/gitee 转发（Node 服务器）
├── vite.config.ts               # Vite + PWA 配置、版本注入、开发代理
├── capacitor.config.ts          # Capacitor 配置（appId cn.anchor.mobile）
└── package.json
```

---

## 九、测试

单元测试使用 Vitest，当前共 **14 个测试文件 / 122 个用例**，覆盖：

| 模块 | 用例数 | 模块 | 用例数 |
| --- | ---: | --- | ---: |
| `date` | 5 | `tasksContent` | 4 |
| `schedule` | 4 | `merge` | 5 |
| `lunar` | 2 | `docRoots` | 8 |
| `docSync` | 7 | `review` | 2 |
| `docMove` | 24 | `docs` | 10 |
| `updater` | 5 | `stickies` | 6 |
| `engine` | 25 | `workbench` | 15 |

```bash
npm run test          # 单次运行
npm run test:watch    # 监听模式
```

---

## 十、已实现边界与已知限制

**已实现（当前线上版本）**

- 5 个页签的完整核心链路：待办的列表 / 看板 / 项目三视图、日程月历与未排期池、知识库目录树与文档阅读编辑、随手记、复盘；
- 知识库目录树拖拽排序 / 跨目录移动 / 重命名 / 删除，含全库相对链接重写；
- 与 PC 同一数据契约的双向同步（增量、合并、冲突重试、冲突副本、自动拉取与自动推送）；
- 11 套诗境皮肤、5 档强调色、4 档字号、深浅色与自动主题；
- PWA 自动更新与 Android APK 自动构建 / 发布 / App 内更新提示。

**已知限制（有意或暂未实现）**

| 限制 | 说明 |
| --- | --- |
| 知识库 PDF 预览 | 目前仅在目录树标记 `PDF`，点击提示「PDF 预览将在 Phase 3 接入」 |
| 知识库新建文档 / 目录 | 移动端只管理既有文档（编辑 / 移动 / 重命名 / 删除），新建请在 PC 端完成 |
| 知识库多选与批量操作 | 未实现，仅支持单文件 / 单目录操作 |
| 全局搜索范围 | 只搜任务 / 项目 / 随手记，不搜知识库正文 |
| PWA 与 APK 数据 | 各自独立的本地 IndexedDB，通过同一个 Gitee 仓库汇总，不直接互通 |
| iOS 形态 | 仅 PWA（添加到主屏幕），无原生 IPA；无签名证书与预算 |
| 版本号显示 | `package.json` 的 `version` 固定 `1.0.0`；正式版本号由 CI 按标签注入（`VITE_APP_VERSION` / `VITE_APP_VERSION_CODE`），本地开发构建外观面板显示 `v1.0.0` |
| 覆盖安装升级 | 依赖同一签名密钥；密钥丢失则无法覆盖升级，只能卸载重装（本地未同步数据会丢） |
| 解析统计 | `index.html` 引入了 `@tencent-ai/workbuddy-analytics` 统计脚本；业务数据仍只存在本机与用户自己的 Gitee 仓库 |

---

## 十一、安全与隐私

- **数据归属**：待办、项目、随手记、知识库正文与附件只存在两处——手机本地 IndexedDB、你自己的 Gitee 私有仓库；项目本身不运行任何业务后端；
- **令牌**：Gitee 令牌仅保存在本机（IndexedDB `kv` + localStorage 镜像），随请求经 `Authorization` 头透传，不写仓库、不进日志、不上传第三方；
- **代理防护**：`server.mjs` 与边缘函数 `functions/api/gitee/[[path]].js` 对 `/api/gitee/*` 做方法白名单、原始 + 解码双道路径穿越校验、`origin` / `pathname` 校验，避免被当作开放代理或 SSRF 跳板；
- **写权限最小化**：引擎按分片判断差异后才写，`stickies.json` 与 `docRoots` 永不写入；
- **危险操作确认**：「清除本地令牌与全部本地数据」需二次确认，只清本机，不动 Gitee 仓库与 PC 数据；
- **静态资源**：`server.mjs` 对静态文件做 MIME 表匹配与路径越界回退首页处理。

---

## 十二、相关文档

- [docs/PRD.md](docs/PRD.md)：产品背景、目标、数据契约、Gitee API 映射、里程碑与验收用例（部分早期表述已被实现取代，以本 README 与代码为准）
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)：部署手册与排错表（同样含历史方案，当前主力为 WorkBuddy 托管 + GitHub Actions）
- [docs/prototype.html](docs/prototype.html)：v1.1 单文件交互原型（浏览器直接打开）
- [docs/images/](docs/images/)：本 README 使用的架构图与界面截图

---

<p align="center"><sub>Anchor Mobile · 与 Anchor 桌面端共享同一份数据契约 · 本地优先 · 零成本多端</sub></p>
