<p align="center">
  <img src="public/app-icon.png" width="112" alt="锚点 Anchor" />
</p>

<h1 align="center">Anchor Mobile · 锚点移动端</h1>

<p align="center"><strong>Anchor（PC 版）的手机端搭档：离线优先的 PWA + Android 原生壳，与桌面端通过你自己的私有仓库（Gitee / GitHub / GitLab）无损双向同步。</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square" alt="Vite 6" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Capacitor-7-119EFF?style=flat-square" alt="Capacitor 7" />
  <img src="https://img.shields.io/badge/PWA-offline--first-5A0FC8?style=flat-square" alt="PWA" />
  <img src="https://img.shields.io/badge/Android-GitHub%20Actions-181717?style=flat-square&logo=github" alt="Android Release" />
</p>

<p align="center">
  <a href="https://779235394.github.io/anchor/">🖥️ Anchor 桌面版（PC 端）</a> ·
  <a href="https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6">🌐 在线使用（PWA）</a> ·
  <a href="https://github.com/LQ742394833/anchor-app/releases">📦 Android APK 下载</a> ·
  <a href="docs/README.md">📚 文档索引</a> ·
  <a href="docs/DEPLOYMENT.md">🚀 部署手册</a> ·
  <a href="docs/RELEASE.md">🏷️ 发布手册</a> ·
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
  - [4.9 设置](#49-设置)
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

**Anchor Mobile** 是 [Anchor 桌面版（PC 端）](https://779235394.github.io/anchor/) 的移动端延伸，面向「在手机上快速记录、随身查看、随手推进」的场景。它不是另一套待办软件，也不是 PC 端的网页抄写版，而是**同一份个人工作区（待办 / 项目 / 随手记 / 知识库）在手机上的第二个入口**：

| 特性 | 说明 |
| --- | --- |
| **离线优先** | 所有工作区数据先落手机本地 IndexedDB，断网照常读写，联网后自动补推 |
| **数据无损双向同步** | 与 PC 端共用同一个私有仓库（Gitee / GitHub / GitLab 任选），按 `id` + `updatedAt` 做 LWW 合并，任何一端都不覆盖另一端 |
| **PC 零改动** | 不改 PC 任何代码、不依赖 PC 开机、不依赖 PC 进程，PC 端甚至不需要知道手机端存在 |
| **完整知识库** | 目录树在线新建、拖拽排序、移动到…、收藏置顶；Markdown 编辑，PDF 连续滚动预览，HTML 只读预览（禁脚本） |
| **零成本多端** | PWA 一条链接即可在 iOS / Android 浏览器使用；Android 另有签名 APK，由 GitHub Actions 自动构建与分发 |
| **视觉同源** | 与 PC 共享 11 套古典诗境皮肤、5 档强调色、4 档字号，默认「满船星河 + 航标绿」与 PC 1.8 一致 |
| **代码同源** | 合并、日期、农历、日程、复盘、搜索、文档树、Markdown 渲染等纯函数直接移植自 PC 的 `domain/`，口径一致 |

**典型使用场景**

- 通勤路上用手机把灵感记成「随手记」，到电脑前在 PC 上「转为待办」继续推进；
- 在手机上勾选任务、调整优先级与截止日期，PC 端打开即见最新状态；
- 在手机上看 `docs/` 下的方案文档、会议纪要、PDF 与 HTML 交付物，顺手改两句话并推送回仓库；
- 出差途中用「复盘」看一眼本周完成了多少、精力分布在哪个项目。

---

## 二、与 Anchor（PC 版）的关系

### 2.1 一句话：同一份数据的两个客户端，共用一条同步通道

Anchor 是本地优先的个人工作台：PC 端（Tauri 2 + React 19 + Rust）负责重活（本地 MCP 智能体、截图 OCR、离线翻译、剪贴板历史、桌面悬浮便签、外部挂载知识库等），移动端只做「手机该做的事」——看、记、勾、改。

两端**不直接通信**，而是各自与同一个私有数据仓库同步（数据源支持 Gitee / GitHub / GitLab 三选一，默认 Gitee）。这个仓库本来就是 PC 端的存储后端，移动端只是以「遵守数据契约的第二个写入方」身份接入：

```mermaid
flowchart LR
    PC["Anchor PC 端<br/>Tauri 2 桌面应用"]
    MO["Anchor Mobile<br/>PWA / Android APK"]
    GIT[("私有数据仓库（Gitee / GitHub / GitLab）<br/>meta.json · tasks.json<br/>projects.json · notes.json<br/>docs/** · attachments/**")]

    PC <-->|"PC 既有的 Git 同步"| GIT
    MO <-->|"REST API / Trees / Contents"| GIT

    style PC fill:#2A2E3A,stroke:#9A7330,color:#F0E6D2
    style MO fill:#2A2E3A,stroke:#3DA5D9,color:#F0E6D2
    style GIT fill:#1B1F2A,stroke:#7BA05B,color:#F0E6D2
```

### 2.2 数据契约（移动端能做什么、绝不能做什么）

这是移动端对仓库的硬边界，写在同步引擎里，不依赖约定自觉：

| 路径 / 分片 | 移动端权限 | 说明 |
| --- | --- | --- |
| `meta.json` / `tasks.json` / `projects.json` / `notes.json` | **读 / 写** | 四个核心分片，LWW 合并，只推有差异的分片 |
| `docs/*.md` | **读 / 按需写** | 点击才拉正文并缓存；编辑后仅推送该篇，两端同改生成冲突副本；仅 Markdown 可编辑 |
| `docs/*.pdf` | **只读** | 按需拉取二进制缓存（`docBlobs`），PDF.js 渲染连续滚动预览 |
| `docs/*.html`、`docs/*.htm` | **只读** | 读取正文后以 `sandbox=""` iframe 只读预览，禁用脚本与同源访问 |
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
| `search.ts` | PC `domain/` | 全局搜索（任务 / 项目 / 随手记）+ `searchDocs` 知识库文档检索 |
| `docs.ts` / `docSync.ts` / `docMove.ts` | PC `domain/` 与 `src-tauri/src/docs.rs` | 文档目录树、相对链接重写、跨目录移动、冲突副本命名 |
| `docDrag.ts` | 移动端专有 | 拖拽落点判定（目录上下 20% 插入 / 中间 60% 移入，文件上下 50%） |
| `markdown.ts` / `codeHighlight.ts` | PC 渲染口径 | Markdown → HTML、代码高亮（lowlight，按需加载语言包） |
| `taskContent.ts` / `projectColor.ts` | PC `domain/` | 待办正文摘要派生、项目 8 色板 |
| `poeticThemes.ts` | PC 主题 | 11 套诗境皮肤与 5 档强调色变量 |
| `semver.ts` | PC `domain/` | 版本比较（App 内更新检查） |
| `stickies.ts` | PC `domain/` | 仅用于读取 PC 便签类型定义（移动端不展示、不写） |

### 2.4 能力对照：哪些事在哪一端做

| 能力 | Anchor PC 端 | Anchor Mobile |
| --- | :---: | :---: |
| 待办 / 项目 / 状态看板 / 优先级 / 截止日期 | ✅ | ✅ |
| 项目看板（分列展示项目与待办，列底新建待办） | ✅ | ✅ |
| 日程（月历 / 周历 / 农历 / 未排期池） | ✅ | ✅ |
| 随手记 / 标签 / 转待办 | ✅ | ✅ |
| 复盘（日 / 周 / 月 / 年 / 自定义 + 热力日历 + Markdown 汇报） | ✅ | ✅ |
| 知识库目录树 / 阅读 / 编辑 / 拖拽移动 / 删除 | ✅ | ✅ |
| 知识库新建文档 / 新建目录 / 移动到… / 收藏置顶 / 撤销 | ✅ | ✅ |
| PDF 文档预览 / HTML 只读预览 | ✅ | ✅ |
| 11 套诗境皮肤 + 5 档强调色 + 4 档字号 | ✅ | ✅ |
| **本地 MCP 智能体** | ✅ | ❌ PC 专属 |
| **截图 OCR / 离线翻译** | ✅ | ❌ PC 专属 |
| **剪贴板历史** | ✅ | ❌ PC 专属 |
| **桌面悬浮便签** | ✅ | ❌ PC 专属（移动端不写 `stickies.json`） |
| **外部挂载知识库目录** | ✅ | ❌ PC 专属（`docRoots` 不进 Git） |
| 同步方式 | PC 既有 Git 同步 | Gitee 浏览器走同源代理、原生直连；GitHub / GitLab 直连官方 API |
| 分发 | 桌面安装包 | PWA 链接 + GitHub Releases APK |

### 2.5 与 PC 的「互不干扰」约定

1. **PC 不被修改**：移动端仓库（`anchor-app`）独立于 PC 仓库（`anchor`），PC 侧零代码变更；
2. **PC 不必开机**：手机只与所选数据源仓库通信，PC 关不关机不影响手机读写；
3. **互不覆盖**：合并是「同一实体按 `updatedAt` 取新」，不是整文件覆盖，两端同时改不同条目不会互相抹掉；
4. **同一文档两端同时改**：不静默覆盖，生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md` 冲突副本，由人决定取舍；
5. **默认外观一致**：默认「满船星河（`frost-night`）+ 航标绿（`green`）」，与 PC 1.8 的默认选择相同，换设备不突兀；
6. **数据各自独立**：PWA 与 APK 在手机上各用各的 IndexedDB，互不共享；它们通过同一个远端仓库汇总成一份数据。

---

## 三、系统架构

![系统架构图](docs/images/architecture.svg)

分层职责：

| 层次 | 位置 | 职责 |
| --- | --- | --- |
| **应用层** | `src/App.tsx`、`src/tabs/*`、`src/components/*` | 5 个底部页签 + 顶栏 + 全局浮层（搜索 / 设置 / 同步设置 / 编辑抽屉 / 移动到… / 确认框 / Toast / 更新提示条） |
| **状态层** | `src/store/workbench.ts`（Zustand） | 工作区 CRUD、知识库文档/目录/PDF 缓存、收藏置顶、`showToast(text, tone, action)`、同步动作编排、`useSyncIndicator` 状态指示 |
| **领域层** | `src/domain/*` | 与 PC 同源的纯函数：合并、日期、农历、日程、复盘、搜索、文档树、链接重写、图片压缩等 |
| **本地存储** | `src/storage/db.ts`（`idb`）、`src/lib/runtimeCache.ts` | IndexedDB `anchor-mobile-db` **v3**：`kv` / `docs` / `assets` / `docBlobs` 四个 store；Cache Storage `anchor-pdf-cmaps`；localStorage 备份键 `anchor_mobile_prefs_v1`、`anchor_mobile_sync_v1` |
| **同步层** | `src/sync/engine.ts`、`manager.ts`、`transport.ts`、`remote.ts`、`repoPath.ts` | Pull → Merge → Push、增量与冲突重试、自动拉取 / 自动推送触发器、传输通道抽象、多数据源客户端（`gitee.ts` / `github.ts` / `gitlab.ts`）与统一工厂 |
| **服务层** | `src/services/updater.ts`、`codeHighlight.ts`、`src/lib/share.ts`、`src/lib/haptics.ts` | App 内更新检查（GitHub Releases）、按需代码高亮、版本号读取、iOS 分享、触感反馈 |
| **分发层** | `server.mjs`、`functions/`、`.github/workflows/` | 静态托管 + Gitee 边缘代理、Android 签名构建与 Release 发布 |

**技术栈**：React 19 · TypeScript 5.9 · Vite 6 · Tailwind CSS v4 · Zustand 5 · `idb` 8 · `pdfjs-dist` 4.10 · `lucide-react` · `highlight.js` / `lowlight` · `vite-plugin-pwa` · Vitest · Capacitor 7（Android + Browser）。

---

## 四、功能详解

五个底部页签：**待办**（`CheckCircle2`）· **日程**（`CalendarDays`）· **知识库**（`BookOpen`）· **随手记**（`Lightbulb`）· **复盘**（`BarChart3`）。默认落地页为「知识库」，顶栏左上角品牌图标随当前页签切换。

**顶栏**（全页签常驻）：**全局搜索** · **立即同步**（同步中图标旋转；未配置时点击直接打开同步设置）· **设置**（齿轮，聚合主题 / 字体 / 同步 / 存储空间 / 关于 / 更新日志）。页签标题旁的圆点 + 徽标直观显示同步健康度：同步中（蓝）/ 未配置（灰）/ 错误（红）/ 有未推送分片（橙，显示「待推送 N 个分片」）/ 尚未同步（灰）/ 已同步（绿）/ 超过 48 小时未同步（橙）。

---

### 4.1 待办

<p align="center">
  <img src="docs/images/screen-tasks-dark.png" width="260" alt="待办列表（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-tasks-board-dark.png" width="260" alt="状态看板（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-tasks-light.png" width="260" alt="待办列表（浅色）" />
</p>
<p align="center">
  <img src="docs/images/screen-projects-dark.png" width="260" alt="项目看板（深色）" />
</p>

- **今日罗盘**：24 刻度罗盘 + DIN 字体日期 + 星期与农历月，直读「今日完成 done/total」；
- **顺延逾期**：一键「顺延逾期 N」，把已逾期的任务批量改为今天；
- **三段视图**：`列表 / 状态看板 / 项目看板` 分段切换；
  - **列表**：无行内快建条，新建统一由右下角 FAB 进入；6 段筛选 `今日 / 逾期 / 本周 / 本月 / 全部 / 已完成`（每段带实时计数），项目药丸切换；点任务行打开编辑抽屉；
  - **状态看板**：4 列 `todo → doing → confirm → done`（待办 / 进行中 / 待确认 / 已完成），行内快捷流转按钮；
  - **项目看板**：顶部「共 N 个项目 · M 条已归类待办」与「新建项目」；横向多列（每列宽 264px，列顶 2px 项目色顶线），列头为色点 + 项目名 + `done/total` + 编辑 / 删除，其下为水位进度条；任务行支持勾选完成与状态 pill，列底「新建待办」直接带入该项目（`onNewTask({ projectId })`）；空态「暂无项目看板，先建一个项目来归置待办」并给新建入口；此视图不显示 FAB；
- **项目删除**：仅解绑任务并保留（`softDeleteProject(id, 'keep')`，Toast「项目已删除（任务已解绑保留）」），不会连同任务一起删；
- **任务行**：优先级色环形勾选（P1~P4），完成后触发 3 圈声呐扩散动效；
- **FAB**：右下角悬浮按钮新建待办（列表 / 状态看板视图）。

### 4.2 待办编辑抽屉

<p align="center">
  <img src="docs/images/screen-task-editor-dark.png" width="300" alt="待办编辑抽屉" />
</p>

- **全屏页面 + 预览优先（v1.9.6）**：待办详情改为全屏页面（`FullScreenPage`：右滑入场 + 底层视差 + 返回键逐层关闭）；已有待办默认进入只读预览（Markdown 渲染 + 只读元数据 chip + 附件缩略图），右上角「编辑」才进编辑态，新建待办直接编辑；
- **单框 Markdown 正文**：`rows={8}`、最小高度 190px，首行自动派生摘要（≤140 字），支持 `- [ ]` 子清单；
- **航线状态条**：`StatusRoute` 可视化切换 待办 / 进行中 / 待确认 / 已完成；
- **元信息**：优先级 P1~P4、所属项目药丸（含内联「＋ 新建项目」：填名称、选 8 色之一，取消 / 创建并选中）、截止日期（今天 / 明天 / 清除）；
- **跨天起始与时间段**：不再在编辑抽屉中展示；历史数据（`startTime` / `endTime`）原样保留不丢，PC 端照常读取；
- **图片附件**：`AttachmentPicker` 选择图片，大图自动压缩至最长边 1920px，单张不超过 15MB，写入仓库 `attachments/`；
- **删除**：软删除（写入 `deletedAt`，3 天后随同步彻底清理）。

### 4.3 日程

<p align="center">
  <img src="docs/images/screen-schedule-dark.png" width="300" alt="日程（深色）" />
</p>

- **月 / 周切换**（`compactWeek`，「收起周历 / 展开月历」），周日起始；
- **农历短标**：每个日期格显示农历短标（`lunar.ts`）；
- **任务状态点**：按任务时间区间与日期格的交集统计（跨天任务不截断）——全部完成绿点、有未完成红点、无任务不画点；当天日期数字为绿色圆底；
- **选中日列表**：展示当天任务，含时间范围 / 全天 / 跨天标记 / 项目色条 / 完成勾选；
- **未排期池**：折叠展示未排期任务，可「排入此日」；
- **右上角「+ 排入新任务」**：新建任务并带入当前选中日期。

### 4.4 知识库

<p align="center">
  <img src="docs/images/screen-knowledge-dark.png" width="260" alt="知识库目录树（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-knowledge-light.png" width="260" alt="知识库目录树（浅色）" />
</p>
<p align="center">
  <img src="docs/images/screen-move-to-dark.png" width="300" alt="「移动到…」目标目录面板（深色）" />
</p>

- **目录树来源**：同步时把远端 `docs/**` 目录索引写入本地 `docsTree`（`buildDocsIndexFromTree`），受管文档 `.md / .markdown / .pdf / .html / .htm`，支持 `meta.docOrder` 自定义顺序；
- **浏览**：逐级展开 / 收起（带高度过渡动画，状态存 `localStorage: anchor_kb_expanded_v1`）、展开全部 / 收起全部、按文件名或路径筛选；目录始终排在文件之前；
- **新建**：头部「＋ 新建」（`aria-label="新建文档或目录"`）→ 新建文档 / 新建目录，默认落在根目录；目录行尾菜单也可「在此新建文档 / 新建目录」；
- **行尾 `⋯` 操作面板**（`aria-label="操作文档 X"` / `"操作目录 X"`，标题「文档操作」/「目录 · X」）：收藏置顶、重命名、创建副本（仅 Markdown）、**移动到… / 移动到其它目录…**、复制引用链接、删除（目录额外有新建入口）；
- **收藏置顶**：文件与目录都可收藏，顶部单独成区（「收藏置顶 N」），目录行尾标注「目录」；点击置顶目录会展开祖先链、定位并滚动到中间（`scrollIntoView({ block: 'center' })`）；
- **「移动到…」目标目录面板**（1.2.0 新增，`MoveToSheet`）：列出「根目录」+ 全部目录（缩进），标注「当前位置」「空目录」，底部显示「将「X」移动到「Y」」与按钮（`移动到这里` / `当前已在原目录` / `移动中…`），提示「选择一个目标目录（可滚动），再点底部确认」；
- **撤销**：移动与排序成功后 Toast 带「撤销」按钮（6 秒窗口），文案如「已移动到「target」并更新 N 篇文档链接」；
- **拖拽排序与移动**（1.2.0 体感重做，`src/domain/docDrag.ts`）：
  - 触屏长按 300ms 触发，容差 16px；行 padding 6→9px、操作按钮命中区 36px；
  - 落点模型：目录行上下 20% 为插入（贯穿整行的插入指示线 + 两端脉冲圆点）、中间 60% 为移入；文件拖到目录整行即移入；文件对文件按上下 50% 插入；目录拖到跨目录文件上时移入该文件所在目录；
  - 拖拽幽灵 `.ap-drag-ghost` 用 rAF 直写 transform（不再钳制视口），触顶 / 触底自动滚动（边缘 84px，4–28 px/帧）；
  - 悬停折叠目录自动展开后放入 → 跨目录移动（`moveDocEntry`：新路径写入 → 旧路径删除，并重写全库相对链接与附件相对深度）；
  - 提示文案：「长按拖拽可调整顺序或移动；也可点行尾 ⋯ 使用「移动到…」」；
- **删除**：`ConfirmDialog` 危险态二次确认；`deleteDocEntry` 预检远端 sha、并发 3 路 DELETE，失败项入 `pendingDeletes` 下次同步补删；
- **空态**：提示「尚未配置同步（按当前数据源显示 Gitee / GitHub / GitLab），或仓库 docs/ 下暂无 Markdown/PDF 文档」。

### 4.5 文档阅读与编辑

<p align="center">
  <img src="docs/images/screen-doc-reader-dark.png" width="260" alt="文档阅读抽屉（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-doc-reader-light.png" width="260" alt="文档阅读抽屉（浅色）" />
</p>

- **Markdown**：点击 `.md` 打开 `DocReaderDrawer`，按需拉取正文并写入本地缓存（缓存有效优先，拉取失败回退过期缓存）；
- **渲染**：`markdownToHtml` → `.m-md-prose`，支持代码高亮、GFM 表格、引用 / callout、任务清单，图片经资产缓存转 blob URL；
- **阅读辅助**：自动抽取「目录」（`extractToc`）、字数统计与阅读时长、当前路径（如 `docs/方案设计/移动端离线同步设计.md`）；
- **编辑**：切换源码 textarea，保存后作为脏文档进入自动推送队列（**仅 Markdown 可编辑**）；
- **冲突处理**：同一文档两端同时修改，同步引擎生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md` 冲突副本，不静默覆盖；
- **PDF 只读预览**（`DocPdfPreview`，pdfjs-dist 4.10.38）：连续滚动翻页、页码跳转（如 `1 / 2`）、缩放 / 适合宽度、顺时针旋转；页面进入视口才绘制（窗口化渲染，滑出释放位图）；中文字体走 `dist/pdf-cmaps`（168 个 `.bcmap`，Service Worker 以 `anchor-pdf-cmaps` 缓存），离线可用；
- **HTML 只读预览**：`<iframe sandbox="">` + `srcDoc` 渲染，完全禁用脚本与同源访问，底部提示「HTML 只读预览 · 已禁用脚本执行，外部链接不可跳转」；
- **格式边界**：仅 `.md / .markdown` 可编辑，`.pdf / .html / .htm` 仅预览。

<p align="center">
  <img src="docs/images/screen-pdf-preview-dark.png" width="260" alt="PDF 只读预览（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-html-preview-dark.png" width="260" alt="HTML 只读预览（深色）" />
</p>

### 4.6 随手记

<p align="center">
  <img src="docs/images/screen-notes-dark.png" width="300" alt="随手记（深色）" />
</p>

- **搜索 + 标签筛选**：`全部` 药丸 + 去重标签药丸（最多 6 个）；
- **按日分组**：今天 / 昨天 / 具体日期，卡片直接 Markdown 渲染；
- **转待办**：卡片上一键「转为待办」，生成今日待办；
- **全屏详情页** `NoteEditorDrawer`（v1.9.6）：由底部抽屉改为全屏页面；已有随手记默认只读预览（Markdown 渲染 + 标签 chip + 附件缩略图），右上角「编辑」进编辑态；编辑态支持 Markdown 实时预览切换、标签以空格或逗号分隔（最多 6 个）、图片附件、删除为软删除（3 天后清理）。

### 4.7 复盘

<p align="center">
  <img src="docs/images/screen-review-dark.png" width="260" alt="复盘（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-review-light.png" width="260" alt="复盘（浅色）" />
</p>

- **颗粒度**：日 / 周 / 月 / 年 / 自定义（默认周），左右翻页切换周期，自定义可设起止日期；
- **指标仪表**：完成 / 新建 / 文档 / 灵感四列 + 竖向完成率水深计（仅显示百分比，不再带「完成率」文字）+ 「最多的一天」；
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

- 复用 PC `searchWorkspace`，覆盖任务 / 项目 / 随手记（不含 PC 便签 `sticky`）；
- **已含知识库文档**（`searchDocs`）：按文档名、路径与**已缓存正文**片段命中，最多 12 条，文档区置顶；点选切到知识库并打开该文档的阅读抽屉；未缓存正文的文档只按标题 / 路径命中；
- 点击结果：任务打开编辑抽屉、项目跳转待办的项目看板、随手记打开编辑抽屉。

### 4.9 设置

<p align="center">
  <img src="docs/images/screen-settings-dark.png" width="260" alt="设置主列表（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-settings-theme-dark.png" width="260" alt="主题设置（深色）" />
</p>
<p align="center">
  <img src="docs/images/screen-settings-storage-dark.png" width="260" alt="存储空间（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-settings-about-dark.png" width="260" alt="关于锚点（深色）" />
  &nbsp;&nbsp;
  <img src="docs/images/screen-settings-changelog-dark.png" width="260" alt="历史版本（深色，原更新日志屏已并入关于页）" />
</p>

> 截图停留在 v1.8.0 之前的外观（非立体卡片、独立更新日志屏）；v1.9.3 起的设置全屏页、卡片投影减淡与方形圆角按钮见 [docs/THEMING.md](docs/THEMING.md) §6.4 与 [docs/FEATURES.md](docs/FEATURES.md) §9.1。

设置入口为顶栏齿轮，采用 **iOS 分组内嵌卡片（Inset Grouped）+ 二级页**结构（`SettingsSheet`，`aria-label="返回设置"` 逐级返回）：

- **主列表四组**：
  - **外观**：主题设置（值如「深色 · 满船星河」）、字体设置、语言（**「即将支持」占位**：PWA 端暂无 i18n 层，切换入口已下架）；
  - **系统**：本地待办提醒（开关，仅 Android 原生壳可开启，网页端开关直接提示去用原生端）、触感反馈（开关，默认开启）、同步设置（标题随当前数据源显示，值显示 `repo · branch`）；
  - **数据**：存储空间（值显示当前总占用）、回收站（显示条数）、导出备份（JSON · 不含令牌）、从备份恢复（覆盖本机数据）；
  - **关于**：关于锚点（与当前版本合并成一行，右侧显示 `v1.9.8`，有新版本时带红点）、**仅 iOS** 额外显示「分享给好友」（右侧「发给微信好友」）；
- **主题设置**：浅色 / 深色 / 自动三态分段（不再禁用任何一档）+ **11 套诗境皮肤** 2 列网格 + **5 档强调色**；固定极性诗境与显式深浅指向相反时回落通用 `nautical` 板；
- **字体设置**：小 / 正常 / 大 / 超大 4 档（`data-font` + `--fs` 0.875 / 1 / 1.125 / 1.25），下方预览「锚点 · 记录每一天」；
- **存储空间**：总占用 + 「全部清除」+ 4 项分项清理（`StorageRow`）：知识库文档缓存（保留未同步的 dirty 文档）、PDF 文档缓存、图片附件缓存、离线资源缓存（只清 `anchor-*` 前缀运行时缓存，不碰 Workbox 预缓存）；
- **关于锚点**（更新日志已并入本页，不再有独立更新日志屏）：品牌头（真实应用图标 + `Anchor 锚点` + 版本号）→ **版本与更新**（原生端发现新版本时展示强调卡：红点 + 版本号 + 「建议更新」+ 更新内容 + 检查更新 / 下载并安装）→ **历史版本**（折叠列表，当前版本带圆点，展开看该版本标题与逐条变更）→ 版权 `© 2026 Anchor · 与 PC 端 v1.8.3 数据互通`；
- **更新日志数据源**：仍离线内置 `src/domain/changelog.ts`，倒序 `1.9.8 / 1.9.7 / 1.9.6 / 1.9.5 / 1.9.4 / 1.9.3 / 1.9.2 / 1.9.1 / 1.9.0 / 1.8.0 / 1.7.0 / 1.6.0 / 1.5.0 / 1.4.0 / 1.3.1 / 1.3.0 / 1.2.0 / 1.1.0 / 1.0.1`，条目按「新增 / 修复 / 优化」着色；
- **分享给好友（仅 iOS）**：`src/lib/share.ts` 的 `isIOSDevice()` 判定，`shareAppLink()` 优先 `navigator.share`，取消视为放弃，其它情况回退复制链接并 Toast「已复制分享链接，可粘贴给微信好友」。
- **本地待办提醒开关**：开关值落库 `UiPrefs.remindersEnabled`，开启时先申请系统通知权限（未授权不落库并提示）；`services/reminders.ts` 的 `rescheduleReminders` 在全量重排前读 `remindersEnabledNow()`，关闭时只清空通知队列不写入新提醒；待办页顶部权限引导条也只在开关打开时出现。旧数据（`remindersEnabled` 未设置）启动时按「是否已授予通知权限」推断迁移。
- **触感反馈**：`src/lib/haptics.ts` 的 `tapHaptic()` 统一封装 `navigator.vibrate`，受 `UiPrefs.hapticsEnabled` 控制（默认开启，存储不可用时按开启处理）；当前接入任务勾选完成、知识库拖拽激活、设置页开关切换。

**11 套诗境皮肤**（与 PC 同源）：海月潮生 `nautical`（动态极性）、雨过天青 `lapis`、茂林修竹 `bamboo`、云帆沧海 `briefing`、红炉点雪 `column`、方塘一鉴 `academic`、晴窗日暖 `flexoki`、秋水文章 `newsprint`、松烟点绛 `xuan`、满船星河 `frost-night`（默认，固定深色）、淡墨留白 `pure-print`。

**5 档强调色**：黄铜 `brass` / 系统蓝 `blue` / 海图蓝 `chart` / 航标绿 `green`（默认）/ 石墨 `graphite`，全部诗境下均生效。

> 外观与偏好仅保存在本机，不随同步写入仓库。

### 4.10 同步设置

<p align="center">
  <img src="docs/images/screen-sync-sheet-dark.png" width="300" alt="同步设置抽屉（深色）" />
</p>

- **入口**：顶栏「立即同步」（未配置时直接打开本抽屉），或 设置 →「远程同步设置」（标题随当前数据源显示）；
- **数据源**：顶部三选一「Gitee / GitHub / GitLab」，切换即落盘并清空上一次测试结果；标题与通道说明随数据源切换；
- **通道**：显示当前通道（Gitee：浏览器走同源边缘代理、原生端走 Capacitor 直连；GitHub / GitLab：两端均直连官方 API）、上次同步时间、待推送队列、错误条；
- **仓库配置**：可粘贴完整仓库地址自动归一化为 `owner/repo`（GitLab 允许多级 `group/sub/repo`，`normalizeRepoPath(input, provider)`）、分支（**默认 `main`**）、同步模式显示（自动拉取·自动推送 / 手动拉取·手动推送）；
- **令牌**：默认掩码输入 + 眼睛切换明文（图标内嵌输入框右侧），仅存本机（IndexedDB + localStorage 镜像）；三家权限要求不同，见下方「数据源与权限」；
- **自动保存**：**没有「保存配置」按钮**——输入框失焦即保存、开关切换即保存；「测试连接」成功文案为「连接成功：分支 X（配置已自动保存）」；
- **自动拉取**：开启后回到前台 / 联网，距上次同步超过 5 分钟静默触发；
- **自动推送**：开启后本地修改 2.5 秒去抖自动推送；
- **操作行**：左侧窄按钮「测试连接」+ 右侧主按钮「立即双向同步」；
- **危险操作**：「清除本地令牌与全部本地数据」需二次确认，只清本机，不动远端仓库与 PC 数据。

**数据源与权限**

| 数据源 | 仓库路径 | 令牌类型与权限 | 请求方式与限制 |
| --- | --- | --- | --- |
| Gitee（默认） | `owner/repo` | 私人令牌（Private Token），需 `projects` 权限 | 浏览器经同源代理 `/api/gitee/*`，原生端直连 `gitee.com/api/v5/` |
| GitHub | `owner/repo` | Fine-grained PAT，为该仓库授予 Contents 读写（Classic token 需 `repo`） | 两端直连 `api.github.com`（官方支持 CORS）；**单个文件 >1MB 自动改走 Git Data API**（blob → tree → commit → 更新 ref，冲突重试最多 3 次）；树被截断（`truncated`）时报错 |
| GitLab | `group/sub/repo`（两段及以上） | Personal Access Token，需 `read_repository` + `write_repository`（或 `api`） | 两端直连 `gitlab.com/api/v4`（支持 CORS）；**仅支持 gitlab.com**，不支持自建实例；文件树按每页 100 分页；写入 / 删除用 `last_commit_id` 乐观锁，冲突时整轮重试 |

> 旧版仅配置了 Gitee 的用户升级后数据源自动按 `gitee` 处理，无需重新配置。三家共用同一套文件契约，PC 端无需改动，任一数据源都能与移动端互通。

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
| 令牌 | 只存本机；Gitee 走查询参数 `access_token`，GitHub / GitLab 走 `Authorization: Bearer` 请求头；不写仓库、不进日志 |

### 5.3 传输通道与多数据源（`sync/transport.ts` / `remote.ts`）

| 数据源 | 运行形态 | 通道 | 说明 |
| --- | --- | --- | --- |
| Gitee | 浏览器 / PWA | 同源 `/api/gitee/*` | 由 `server.mjs` 或边缘函数 `functions/api/gitee/[[path]].js` 转发到 `https://gitee.com/api/v5/`；方法白名单 `GET/POST/PUT/DELETE/OPTIONS`，对原始路径与解码后路径各做一次穿越校验，校验 `origin` / `pathname`，不打印令牌 |
| Gitee | Android 原生壳 | `CapacitorHttp` 直连 | 直接请求 `https://gitee.com/api/v5/`，不依赖代理（`CapacitorHttp.enabled = true`、`androidScheme: 'https'`） |
| GitHub | 浏览器 / 原生壳 | `DirectTransport` 直连 | `fetch` / `CapacitorHttp` 直连 `https://api.github.com`，认证走 `Authorization: Bearer`；403 且 `x-ratelimit-remaining: 0` 单独归类为「接口限流」 |
| GitLab | 浏览器 / 原生壳 | `DirectTransport` 直连 | `fetch` / `CapacitorHttp` 直连 `https://gitlab.com/api/v4`，认证走 `Authorization: Bearer`；项目路径与文件路径整段 URL 编码 |

- `createTransport(provider)` 按数据源选通道与基地址（缺省 `gitee`）；
- `createRemoteClient(config, transport)` 是业务层唯一入口，统一返回实现 `RemoteClient` 接口的客户端（8 个方法：`getBranch / getTree / getBlobText / getBlobBytes / getFileContent / putBytes / putFile / deleteFile`）；
- 错误经 `mapRemoteHttpError` 统一映射，文案带数据源名称；`repoPath.ts` 负责按数据源校验与归一化仓库路径。

### 5.4 本地存储结构（IndexedDB `anchor-mobile-db` v3）

| Store | 内容 |
| --- | --- |
| `kv` | 工作区快照 `workspace`、知识库目录索引 `docsTree`、界面偏好 `prefs`、同步配置 `syncConfig`、同步状态 `syncState`、收藏置顶 `pinnedDocs` |
| `docs` | 按需拉取并缓存的知识库 Markdown 正文与 HTML 正文（含脏标记、基线 SHA） |
| `assets` | 图片附件的 Blob 缓存（按 `relPath` + sha 校验） |
| `docBlobs` | PDF 等二进制文档的 Blob 缓存（v3 新增，与图片附件缓存分离，避免混用解析口径） |

另有 **Cache Storage** 运行时缓存 `anchor-pdf-cmaps`（PDF 字体映射，168 个 `.bcmap`，StaleWhileRevalidate）；`localStorage` 若干键：`anchor_mobile_prefs_v1`（首帧防闪白）、`anchor_mobile_sync_v1`（同步配置镜像；主动清空 / 清数据时同步清镜像，不复活）、`anchor_kb_expanded_v1`（目录展开状态）、`anchor_sharecode_v1`（分享码记忆）、`anchor_mobile_update_ignored_v1`（忽略的版本号）。启动时调用 `navigator.storage.persist()` 申请持久化存储。

---

## 六、双通道交付与更新

![双通道交付与更新](docs/images/release-channels.svg)

### 6.1 PWA（iOS / Android 通用）

- 线上地址：<https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6>（无 sharecode 返回 403）；
- 托管方式：WorkBuddy 应用托管，云端常驻（`persistent: true`），启动命令 `npm ci` → `npm run build && node server.mjs`，监听 `PORT`（默认 3000）；`server.mjs` 的 MIME 表包含 `.mjs`（PDF.js worker 产物是 `.mjs`，缺此项浏览器会拒绝加载）；
- Service Worker 采用 `registerType: 'autoUpdate'` + `skipWaiting` + `clientsClaim` + `cleanupOutdatedCaches`，缓存策略 `navigateFallback: '/index.html'`（排除 `/api/**`），预缓存 `js/css/html/png/svg/woff2`（38 个条目）；PDF 字体映射 `dist/pdf-cmaps/*.bcmap` 走运行时缓存 `anchor-pdf-cmaps`（StaleWhileRevalidate）；新版本自动接管，无需手动刷新；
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
- 仅在 Android 原生壳启动时静默检查；设置 → 关于锚点 →「更新方式」（原生端显示「检查更新」按钮）可手动触发（无新版 Toast「当前已是最新版本」，有新版提示并打开下载）；
- 「忽略此版本」写入 `localStorage: anchor_mobile_update_ignored_v1`（不写 `meta.json`，不同步）；`UpdateBanner` 的 X 仅关闭本次提示；
- 无需 `REQUEST_INSTALL_PACKAGES` 权限：APK 由系统浏览器下载，再由系统安装器覆盖安装；覆盖升级的前提是使用同一签名密钥。

### 6.4 发版步骤

```bash
# 1. 改 package.json 的 version，并在 src/domain/changelog.ts 追加同版本条目
# 2. 覆盖部署线上 PWA（WorkBuddy 同链接）并验证
# 3. 提交并推送 master，再打标签（标签版本号即 CI 注入构建产物的版本号）
git add -A && git commit -m "feat(mobile): … vX.Y.Z" && git push origin master
git tag v1.9.8
git push origin v1.9.8

# 4. 等待 GitHub Actions "Android Release" 完成，Release 自动生成 APK 与 sha256
```

当前版本 **1.9.8**（`vite.config.ts` 构建期注入 `VITE_APP_VERSION` / `VITE_APP_VERSION_CODE`，env 优先、缺省取 `package.json` 的 `version`）。完整流程（发版前检查、版本号三处同步、Secrets、验证与回滚）见 [docs/RELEASE.md](docs/RELEASE.md)。

---

## 七、快速开始

**环境要求**：Node.js 22（CI 使用 Node 22；最低 20 可跑，以 22 为准）；本地构建 Android 需 JDK 21 与 Android SDK（`platforms/android-35`、`build-tools;35.0.0`）。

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

**同步配置四步**：

1. 在 Gitee / GitHub / GitLab 任选一家创建（或复用 PC 正在使用的）私有仓库，例如 `your-name/my-daily-report`（GitLab 可用 `group/sub/repo`）；
2. 生成对应平台、具备读写权限的令牌（权限见 4.10「数据源与权限」）；
3. 打开 App → 设置 →「远程同步设置」（或顶栏「立即同步」）→ 顶部选择数据源 → 粘贴仓库地址（自动归一化为 `owner/repo`）→ 填分支（默认 `main`）→ 粘贴令牌 → 「测试连接」→ 输入即自动保存（无需点保存）；
4. 点「立即双向同步」完成首轮拉取。

---

## 八、目录结构

```text
anchor-app/
├── src/
│   ├── App.tsx                  # 应用外壳：顶栏、页签、浮层、启动更新检查
│   ├── app-types.ts             # 应用级类型（配置、偏好、Toast 含 action、同步状态等）
│   ├── tabs/                    # 五个页签：待办 / 日程 / 知识库 / 随手记 / 复盘
│   ├── components/              # 抽屉与浮层：编辑抽屉、文档阅读、DocPdfPreview、移动到…、设置、更新提示条
│   │   ├── SettingsSheet.tsx    # 设置分组列表 + 主题 / 字体 / 存储空间 / 关于 / 更新日志二级页
│   │   ├── MoveToSheet.tsx      # 「移动到…」目标目录选择面板
│   │   ├── SyncSheet.tsx        # 同步设置抽屉（失焦 / 开关自动保存）
│   │   ├── DocPdfPreview.tsx    # PDF 只读预览（pdfjs-dist，端口式翻页 / 缩放 / 旋转）
│   │   ├── SearchSheet.tsx      # 全局搜索（含知识库文档）
│   │   ├── Toast.tsx            # 轻提示（支持「撤销」action 按钮）
│   │   ├── StatusRoute.tsx      # 待办状态流转条
│   │   └── …                    # 日历仪表、确认框、AttachmentPicker、UpdateBanner 等
│   ├── store/workbench.ts       # Zustand 工作台：CRUD、收藏置顶、同步动作编排、状态指示
│   ├── domain/                  # 与 PC 同源的纯函数
│   │   ├── docDrag.ts           # 知识库拖拽落点判定（上下 20% 插入 / 中间 60% 移入）
│   │   ├── changelog.ts         # 离线更新日志（当前 1.9.8 / 1.9.7 / 1.9.6 / 1.9.5 / 1.9.4 / 1.9.3 / 1.9.2 / 1.9.1 / 1.9.0 / 1.8.0 / 1.7.0 / 1.6.0 / 1.5.0 / 1.4.0 / 1.3.1 / 1.3.0 / 1.2.0 / 1.1.0 / 1.0.1）
│   │   ├── poeticThemes.ts      # 11 套诗境皮肤 + 5 档强调色变量
│   │   ├── search.ts            # searchWorkspace + searchDocs
│   │   ├── docs.ts / docSync.ts / docMove.ts / docRoots.ts / projectColor.ts / imageCompress.ts
│   │   └── …                    # 合并、日期、农历、日程、复盘、任务正文、便签、版本比较
│   ├── sync/                    # engine.ts（同步引擎）/ manager.ts（自动触发）/ transport.ts（通道抽象）
│   │                            # remote.ts（RemoteClient 接口 + 工厂）/ repoPath.ts（路径归一化）
│   │                            # gitee.ts / github.ts / gitlab.ts（三家数据源客户端）
│   ├── storage/db.ts            # IndexedDB v3（kv / docs / assets / docBlobs）与 localStorage 存储层
│   ├── services/                # updater.ts（更新检查 + 版本号读取）/ codeHighlight.ts（代码高亮）
│   └── lib/                     # runtimeCache.ts（Cache Storage 统计清理）/ share.ts（iOS 分享）/ clipboard.ts / haptics.ts（触感反馈）
├── docs/                        # 文档体系（索引 docs/README.md：架构 / 数据 / 同步 / 主题 / 开发 / 测试 / 部署 / 发布）+ 配图 images/ + 交互原型
├── public/                      # 图标、_routes.json、静态资源
├── functions/api/gitee/         # 边缘函数：/api/gitee/* 同源代理
├── android/                     # Capacitor Android 工程（含签名配置读取逻辑）
├── .github/workflows/           # Android Release 自动构建与发布
├── server.mjs                   # 静态托管 + /api/gitee 转发（含 .mjs MIME 映射）
├── vite.config.ts               # Vite + PWA 配置、版本注入、CMap 复制、开发代理
├── capacitor.config.ts          # Capacitor 配置（appId cn.anchor.mobile）
└── package.json
```

---

## 九、测试

单元测试使用 Vitest，当前共 **33 个测试文件 / 298 个用例**，覆盖：

| 模块 | 用例数 | 模块 | 用例数 |
| --- | ---: | --- | ---: |
| `changelog` | 3 | `date` | 5 |
| `digest` | 3 | `docDrag` | 7 |
| `docMove` | 26 | `docRoots` | 8 |
| `docSync` | 9 | `docs` | 17 |
| `lunar` | 2 | `merge` | 5 |
| `poeticThemes` | 5 | `reminders` | 6 |
| `review` | 2 | `reviewArchive` | 6 |
| `schedule` | 4 | `search` | 7 |
| `stickies` | 6 | `taskContent` | 4 |
| `updater` | 5 | `backup` | 6 |
| `runtimeCache` | 2 | `share` | 9 |
| `cacheStats` | 4 | `workbench` | 34 |
| `engine` | 27 | `github` | 13 |
| `gitlab` | 16 | `remote` | 13 |
| `repoPath` | 7 | `transport` | 11 |

```bash
npm run test          # 单次运行
npm run test:watch    # 监听模式
```

---

## 十、已实现边界与已知限制

**已实现（当前线上 v1.9.8）**

- 5 个页签的完整核心链路：待办的列表 / 状态看板 / **项目看板**三视图、日程月历与未排期池、知识库目录树与文档阅读编辑、随手记、复盘；
- 知识库全能力：新建文档 / 新建目录、行尾 `⋯` 操作面板、拖拽排序与跨目录移动（体感重做）、**「移动到…」目标目录面板**、**移动 / 排序可撤销**、**文件与目录收藏置顶**、重命名、创建副本、删除，含全库相对链接重写；
- 文档预览：Markdown 渲染与编辑、**PDF 连续滚动预览**（pdfjs-dist + CMap 离线字体）、**HTML 只读预览**（禁用脚本）；
- **设置分组内嵌卡片 + 二级页**：外观（主题三态 + 11 套诗境 + 5 档强调色 / 字体 4 档 / 语言「即将支持」占位）、系统（本地待办提醒开关 / 触感反馈开关 / 远程同步）、数据（存储空间分项清理 / 回收站 / 导出与恢复备份）、关于（关于锚点与版本合并行 + 红点，关于页合并版本与更新 / 历史版本 / 版权）；
- **立体卡片视觉体系**：`--card-grad` / `--card-hi` / `--card-sh` / `--card-sh-press` / `--card-sh-sm` / `--card-bd` 六个令牌，渐变纸面 + 顶部内高光 + 分级投影；纯印皮肤（`pure-print`）自动退平面零投影；
- **知识库行独立卡片**：文档 / 目录行各自成卡并留 8–9px 行缝，计数只留数字右对齐，更多按钮视觉 30 / 点击区 40；
- **知识星球横屏**：全应用唯一可横屏页面，顶栏一键切换，优先 `screen.orientation.lock('landscape')`，不支持时退化为 CSS 旋转（按 `visualViewport` 实际可见区域定位 + 安全区重映射，旋转 90°），退出页面自动解锁；
- **真实版本号**：`package.json` 1.9.8 + 构建期注入，设置与关于页显示 `v1.9.8`，更新日志离线内置；
- 全局搜索覆盖任务 / 项目 / 随手记 / 知识库文档（标题、路径、已缓存正文）；
- 与 PC 同一数据契约的双向同步（增量、合并、冲突重试、冲突副本、自动拉取与自动推送），数据源支持 Gitee / GitHub / GitLab 三选一；
- v1.4.0 新增：Android 待办到期本地提醒、回收站、复盘归档、今日摘要（iOS 仅有今日摘要）；
- **iOS 分享给好友**（Web Share 优先，回退复制链接）；
- PWA 自动更新与 Android APK 自动构建 / 发布 / App 内更新提示。

**已知限制（有意或暂未实现）**

| 限制 | 说明 |
| --- | --- |
| 知识库多选与批量操作 | 未实现，仅支持单文件 / 单目录操作 |
| 可编辑格式 | 仅 Markdown（`.md / .markdown`）可编辑；PDF / HTML 仅只读预览，HTML 预览禁用脚本 |
| 全局搜索正文范围 | 知识库正文仅检索**已缓存**的文档；未缓存正文的文档只按标题 / 路径命中 |
| PWA 与 APK 数据 | 各自独立的本地 IndexedDB，通过同一个远端仓库汇总，不直接互通 |
| iOS 形态 | 仅 PWA（添加到主屏幕），无原生 IPA；「分享给好友」入口也只在 iOS 显示 |
| 版本号显示 | 当前 `1.9.8`（`package.json`）；构建期 `VITE_APP_VERSION` / `VITE_APP_VERSION_CODE` 覆盖，未注入时显示「未注入版本号」 |
| 同步数据源 | Gitee / GitHub / GitLab（仅 `gitlab.com`，不支持自建实例）；GitHub 无 1MB 单文件上限（大文件走 Git Data API，每次多 4 个请求）；知识库文档不入回收站（删除直接改远端） |
| 本地提醒 | 仅 Android 原生壳（`@capacitor/local-notifications`）；iOS PWA 无本地通知能力，只有打开应用时的「今日摘要」 |
| 覆盖安装升级 | 依赖同一签名密钥；密钥丢失则无法覆盖升级，只能卸载重装（本地未同步数据会丢） |
| 解析统计 | `index.html` 引入了 `@tencent-ai/workbuddy-analytics` 统计脚本；业务数据仍只存在本机与用户自己的私有仓库 |

---

## 十一、安全与隐私

- **数据归属**：待办、项目、随手记、知识库正文与附件只存在两处——手机本地 IndexedDB、你自己的私有仓库（Gitee / GitHub / GitLab）；项目本身不运行任何业务后端；
- **令牌**：同步令牌（Gitee / GitHub / GitLab 任意一家）仅保存在本机（IndexedDB `kv` + localStorage 镜像），不写仓库、不进日志、不上传第三方；Gitee 走查询参数 `access_token`，GitHub / GitLab 走 `Authorization: Bearer` 请求头；
- **代理防护**：`server.mjs` 与边缘函数 `functions/api/gitee/[[path]].js` 对 `/api/gitee/*` 做方法白名单、原始 + 解码双道路径穿越校验、`origin` / `pathname` 校验，避免被当作开放代理或 SSRF 跳板；**该代理仅用于 Gitee，上游主机固定为 `gitee.com`**，GitHub / GitLab 由客户端直连官方 API，不经代理；
- **写权限最小化**：引擎按分片判断差异后才写，`stickies.json` 与 `docRoots` 永不写入；
- **危险操作确认**：「清除本地令牌与全部本地数据」需二次确认，只清本机，不动远端仓库与 PC 数据；
- **静态资源**：`server.mjs` 对静态文件做 MIME 表匹配（含 `.mjs`，保障 PDF.js worker 以 `text/javascript` 返回）与路径越界回退首页处理；
- **HTML 预览隔离**：知识库 HTML 文档以 `<iframe sandbox="">` 渲染，禁用脚本、内联事件与同源访问。

---

## 十二、相关文档

> **文档索引见 [docs/README.md](docs/README.md)**——按「了解产品 / 改代码 / 部署发布 / 历史评估」四条阅读路径整理，含文档与源码对应表与维护约定。

**产品与功能**

- [docs/FEATURES.md](docs/FEATURES.md)：**功能清单与实现方案总览**（按模块整理已实现能力、实现落点、状态，含多语言待办与路线图）
- [docs/images/](docs/images/)：本 README 使用的架构图、同步流程图、交付通道图（SVG）与界面截图（PNG）
- [docs/prototype.html](docs/prototype.html)：v1.1 单文件交互原型（浏览器直接打开）

**设计与实现**

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：架构总览（分层与目录映射、启动链路、状态与数据流、运行形态、代理拓扑）
- [docs/DATA-MODEL.md](docs/DATA-MODEL.md)：数据模型与数据契约（`WorkspaceData` / 分片 / IndexedDB / `SyncState` / 备份格式）
- [docs/SYNC-PROTOCOL.md](docs/SYNC-PROTOCOL.md)：同步协议（Pull → Merge → Push、冲突与墓碑、文档同步与冲突副本、三家 API 映射、错误码与代理安全）
- [docs/THEMING.md](docs/THEMING.md)：主题与视觉规范（11 套诗境、5 档强调色、4 档字号、CSS 变量、首帧防闪白、旧内核兜底）
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)：开发指南（环境、脚本、编码约定、常见改动路径、依赖约束）
- [docs/TESTING.md](docs/TESTING.md)：测试说明（33 文件 / 298 用例分布、覆盖边界、手工验收清单）

**部署与发布**

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)：**部署手册**（WorkBuddy 托管为主、EdgeOne / Cloudflare 自托管备选、代理安全、Android 构建、iOS PWA 安装、数据源令牌、排错表）
- [docs/RELEASE.md](docs/RELEASE.md)：**发布手册**（发版前检查、版本号与 tag 规则、CI 版本映射、签名密钥、发布后验证与回滚）

**历史存档（不作为实现依据）**

- [docs/PRD.md](docs/PRD.md)：早期产品需求（v1.0，2026-12-23；Gitee-only、默认海月潮生+黄铜等表述已被实现取代，以本 README 与源码为准）

**其他**

- [Anchor 桌面版（PC 端）官网](https://779235394.github.io/anchor/)：PC 端产品介绍与下载

---

<p align="center"><sub>Anchor Mobile · 与 Anchor 桌面端共享同一份数据契约 · 本地优先 · 零成本多端</sub></p>
