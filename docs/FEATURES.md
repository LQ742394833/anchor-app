# Anchor Mobile 功能清单与实现方案（v1.9.0 基线）

> 本文是对当前移动端**已实现能力**与**对应实现方案**的重新整理，作为后续迭代（含多语言、以及 Flutter 重构）的单一事实来源。
> 逐模块对照源码编写；与 `README.md` 的关系：README 偏介绍与使用，本文偏「功能条目 + 实现落点 + 状态」。
> 配套文档：[docs/README.md](./README.md)（文档索引）、[ARCHITECTURE.md](./ARCHITECTURE.md)（架构）、[DATA-MODEL.md](./DATA-MODEL.md)（数据契约）、[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)（同步协议）、[THEMING.md](./THEMING.md)（主题视觉）、[DEPLOYMENT.md](./DEPLOYMENT.md)（部署）、[RELEASE.md](./RELEASE.md)（发布）、[PRD.md](./PRD.md)（早期需求）。
> 统计口径：行数 = `wc -l`（含末尾换行），文件数不含测试；与 [docs/README.md](./README.md) 顶部一致。

---

## 0. 总览

| 项 | 现状 |
| --- | --- |
| 版本 | **1.9.0**（`package.json` + 构建期注入 + `changelog.ts`） |
| 形态 | PWA（iOS / Android 浏览器）+ Android 原生壳（Capacitor 7，签名 APK 由 GitHub Actions 产出） |
| 技术栈 | React 19 · TypeScript 5.9（strict）· Vite 6 · Tailwind v4 · Zustand 5 · `idb` 8 · `pdfjs-dist` 4.10 · `lucide-react` · `lowlight` · `vite-plugin-pwa` · Capacitor 7 |
| 源码规模 | 73 个非测试 TS/TSX 文件、32,840 行（另有 33 个测试文件 6,162 行）；样式 4 个 CSS 共 3,156 行（`tokens.css` 1,545 行 / 1,164 条变量声明 / 148 个唯一变量名） |
| 测试 | Vitest 35 个测试文件、307 个用例（覆盖 domain / sync / store / lib / storage；**无组件层测试**） |
| 页面结构 | 5 个底部页签 + 顶栏 + 全屏页面（`FullScreenPage` 页面栈）+ 轻量底部面板 + 确认框 / Toast（v1.9.6 起内容型抽屉全部改全屏页面） |
| 数据后端 | 用户自己的 Git 私有仓库：Gitee / GitHub / GitLab 三选一（同一套文件契约，与 PC 端互通） |
| 语言 | **仅简体中文**：入口保留为「即将支持」占位（不可点）；`prefs.lang` 与少量 `lang` 分支（日期 / 复盘 / 文档命名）仍预留 —— 见 §14.1 |

### 架构分层（与代码目录一一对应）

```mermaid
flowchart TB
    subgraph UI["应用层 · src/App.tsx · tabs/ · components/"]
      T["5 页签：待办 · 日程 · 知识库 · 随手记 · 复盘"]
      S["全屏页面（待办/随手记/文档/同步/搜索/回收站/设置/星球/移动/输入）+ 轻量面板 + 确认框 / Toast"]
    end
    subgraph ST["状态层 · src/store/workbench.ts（Zustand，2,474 行）"]
      W["工作区 CRUD · 文档缓存 · 收藏置顶 · Toast · 同步编排 · useSyncIndicator"]
    end
    subgraph DM["领域层 · src/domain/（23 文件，8,610 行，纯函数）"]
      D["merge · date · lunar · schedule · review · search · docs · docMove · docSync · docDrag · markdown · poeticThemes · reminders · digest …"]
    end
    subgraph SY["同步层 · src/sync/（8 文件，2,164 行）"]
      E["engine（Pull→Merge→Push）· manager（自动触发）· transport · remote（接口+工厂）· gitee/github/gitlab · repoPath"]
    end
    subgraph LS["本地存储 · src/storage/db.ts + lib/runtimeCache.ts"]
      I["IndexedDB anchor-mobile-db v3（kv / docs / assets / docBlobs）· Cache Storage · localStorage 镜像"]
    end
    subgraph SV["服务层 · src/services/ · src/lib/"]
      V["updater（APK 更新检查）· reminders（本地通知）· codeHighlight · backup · share · clipboard · theme"]
    end
    UI --> ST --> DM
    ST --> SY
    ST --> LS
    SY --> LS
    SV --> ST
```

---

## 1. 全局框架

| 功能 | 说明 | 实现落点 |
| --- | --- | --- |
| 底部 5 页签 | 待办 `CheckCircle2` / 日程 `CalendarDays` / 知识库 `BookOpen` / 随手记 `Lightbulb` / 复盘 `BarChart3`；默认落地页 = 知识库；五等分滑块导航 + 液态玻璃浮动底栏 | `App.tsx` `TAB_META` |
| 顶栏 | 左侧品牌/页签图标随页签切换；右侧 3 个 40×40 图标按钮：全局搜索 · 立即同步（同步中旋转）· 设置 | `App.tsx` `HeaderIconButton` |
| 同步状态指示 | 页签标题旁圆点 + 徽标：同步中（蓝）/ 未配置（灰）/ 错误（红）/ 待推送 N（橙）/ 未同步（灰）/ 已同步（绿）/ >48h 未同步（橙） | `store/workbench.ts` `useSyncIndicator` |
| 全局 Toast | 实色高对比反色条；错误态红底；支持 `action`（如「撤销」）与点击穿透拦截；`z-index` 90（高于移动遮罩 88） | `components/Toast.tsx` |
| 顶栏立即同步 | 未配置时直接打开同步设置抽屉；已配置时触发 `syncNow()` | `App.tsx` + `SyncSheet` |
| 跨午夜刷新 | 定时到次日 0 点刷新「今天」，避免长驻页面日期错位 | `lib/time.ts` `msUntilNextMidnight` |
| 长按图标快捷方式 | PWA manifest `shortcuts`：新建待办 `?shortcut=new-task` / 新建随手记 `?shortcut=new-note` / 知识库 `?shortcut=knowledge`（Android 与桌面生效，iOS 不支持）；`App.tsx` 读取后 `history.replaceState` 清掉参数 | `vite.config.ts` + `App.tsx` |
| PWA 首屏防闪烁 | `index.html` 内联脚本先读 `anchor_mobile_prefs_v1` 写 `data-theme / data-skin / data-accent / data-font`，避免白屏闪烁；另有旧 WebView 兼容兜底（`Object.hasOwn` 等补丁 + 启动诊断页） | `index.html` |
| 版本与更新 | 关于页显示真实版本；Android 原生壳启动静默检查 GitHub Releases 并浮出更新条 | `services/updater.ts` + `UpdateBanner` |

---

## 2. 待办（Tasks）

**实现落点**：`tabs/TasksTab.tsx`（1,559 行）+ `components/TaskEditorDrawer.tsx` + `StatusRoute.tsx` + `QuickRescheduleSheet.tsx` + `TodayGauge*.tsx` + `AttachmentPicker.tsx`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 三段视图 | `列表 / 状态看板 / 项目看板` 分段控件（`ap-lg` 玻璃分段），状态保存在 `App.tsx` | 已实现 |
| 列表视图 | 6 段筛选 `今日 / 逾期 / 本周 / 本月 / 全部 / 已完成`（每段实时计数）+ 项目药丸 + 关键字匹配；新建统一走右下 FAB | 已实现 |
| 状态看板 | 4 列 `todo → doing → confirm → done`，行内快捷流转按钮 | 已实现 |
| 项目看板 | 横向多列（列宽 264px、列顶 2px 项目色线），列头色点 + 名称 + `done/total` + 编辑/删除 + 水位进度条；列底「新建待办」带入项目；空态引导 | 已实现 |
| 今日罗盘 | 24 刻度罗盘环 + DIN 大日期 + 星期/农历月 + 今日完成 `done/total` | 已实现 |
| 顺延逾期 | 一键把全部逾期任务 due 改成今天，Toast 反馈条数 | 已实现 |
| 任务行 | 优先级色环形勾选（P1~P4），完成时 3 圈声纳扩散动效 | 已实现 |
| 快速改期 | `QuickRescheduleSheet`：今天 / 明天 / 本周末 / 下周一 / 清除排期 | 已实现 |
| 删除与撤销 | 软删除写 `deletedAt`；Toast 带「撤销」按钮（数秒窗口） | 已实现 |
| 编辑抽屉 | 单框 Markdown 正文（`rows=8`、最小 190px）+ 首行自动派生摘要（≤140 字）+ `- [ ]` 子清单；`StatusRoute` 状态条；优先级；项目药丸（含内联新建项目 + 8 色）；截止日期快捷 | 已实现 |
| 默认只读预览（v1.9.6） | 点击已有待办先打开 `TaskPreview` 只读预览态：`markdownToHtml` 正式渲染（`m-md-prose`）+ 状态/优先级/项目/截止日期只读 chip + 图片附件缩略图；右上角「编辑」才进编辑态，新建待办仍直接编辑 | 已实现 |
| 图片附件 | 选图 → 最长边 1920px / 质量 0.85 压缩（>500KB 且非 GIF/SVG/HEIC）→ 上传 `attachments/` | 已实现 |
| 定时本地提醒 | Android 原生壳：有 `startTime` 按该时刻、仅日期默认 09:00；30 天窗口；每次写盘后全量重排；未授权时待办页顶部引导条 | 已实现（仅 Android，见 §9） |
| 跨天时间段展示编辑 | 编辑抽屉不再展示 `startTime/endTime`（历史数据保留、PC 照常读取）；由日程页与提醒使用 | 有意取舍 |
| 项目删除 | 仅解绑任务（`softDeleteProject(id, 'keep')`），不连带删任务 | 已实现 |

---

## 3. 日程（Schedule）

**实现落点**：`tabs/ScheduleTab.tsx`（664 行）+ `domain/schedule.ts` + `domain/lunar.ts`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 月 / 周切换 | `compactWeek` 收起周历 / 展开月历；周一…周日起始为周日 | 已实现 |
| 农历短标 | 每格显示农历短标（初一…三十、闰月、节气） | 已实现 |
| 任务状态点 | 按任务时间区间与日期格求交集（跨天任务不截断）：全部完成 → 绿点；有未完成 → 红点；当天无任务 → 不画点；当天日期数字为绿色圆底 | 已实现（v1.9.7） |
| 选中日列表 | 当天任务 + 时间范围 / 全天 / 跨天标记 / 项目色条 / 完成勾选 | 已实现 |
| 未排期池 | 折叠列表，可「排入此日」 | 已实现 |
| 排入新任务 | 右上角「+ 排入新任务」带入当前选中日期新建 | 已实现 |
| 周期翻页 | 上 / 下一周期 | 已实现 |

---

## 4. 知识库（Knowledge）

**实现落点**：`tabs/KnowledgeTab.tsx`（2,158 行）+ `components/MoveToSheet.tsx` + `domain/docs.ts`（1,246 行）+ `docMove.ts` + `docDrag.ts` + `docSync.ts`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 目录树来源 | 同步时把远端 `docs/**` 写入本地 `docsTree`；受管格式 `.md / .markdown / .pdf / .html / .htm`；`meta.docOrder` 维护自定义顺序 | 已实现 |
| 浏览 | 逐级展开（高度过渡动画，展开态存 `anchor_kb_expanded_v1`）；展开/收起全部；按文件名或路径筛选；目录恒排在文件前 | 已实现 |
| 新建 | 头部「＋新建」→ 新建文档 / 新建目录（默认根目录）；目录行尾菜单也可「在此新建文档 / 新建目录」 | 已实现 |
| 行尾操作面板 | 收藏置顶、重命名、创建副本（仅 Markdown）、移动到…、复制引用链接、删除 | 已实现 |
| 收藏置顶 | 文件与目录均可收藏，顶部独立分区；点置顶目录会展开祖先链并滚动定位 | 已实现 |
| 「移动到…」 | `MoveToSheet` 列出根目录 + 全部目录（缩进），标注当前位置 / 空目录，底部确认 | 已实现 |
| 拖拽排序与移动 | 长按 300ms 触发（容差 16px）；目录行上下 20% 插入 / 中间 60% 移入；文件对文件上下 50% 插入；落点判定在 `docDrag.resolveDropZone` 纯函数；拖拽幽灵宽 70% 靠右贴齐，rAF 写 transform；触边自动滚动（84px 边缘，4–28px/帧）；悬停折叠目录自动展开 | 已实现 |
| 跨目录移动 | `moveDocEntry`：新路径写入 → 旧路径删除，并重写全库相对链接与附件相对深度 | 已实现 |
| 移动遮罩 | 移动期间全屏遮罩（`zIndex` 88）+「正在移动…」卡片，拦截误触 | 已实现 |
| 撤销 | 移动 / 排序成功 Toast 带「撤销」（6 秒） | 已实现 |
| 删除 | 二次确认；预检远端 sha、并发 3 路 DELETE，失败项入 `pendingDeletes` 下次补删；**不入回收站**（远端 DELETE 不可逆） | 已实现 |
| 知识星球 | 文档引用关系图谱：力导向布局、四类天体视觉分级、文件夹自动分簇、搜索定位、拖拽/缩放/全图适配；**全应用唯一支持横屏的页面**（顶栏旋转按钮，优先 `screen.orientation.lock('landscape')`，不支持时 CSS 旋转 90° 兜底，切屏后自动重排全图，退出页面恢复竖屏） | 已实现（横屏 v1.9.0） |
| 列表行 | v1.8.0 视觉：置顶区 / 目录树各包一张 `ap-card` 分组卡片，行透明平铺（`padding: 9px 2px 9px <缩进>`），无行缝；计数只留数字右对齐（`tabular-nums`）；更多按钮 36×36 | 已实现（v1.9.2 回退） |

---

## 5. 文档阅读与编辑

**实现落点**：`components/DocReaderDrawer.tsx`（568 行）+ `DocPdfPreview.tsx`（420 行）+ `domain/markdown.ts`（2,329 行）+ `services/codeHighlight.ts`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| Markdown 阅读 | 点击 `.md` → 按需拉正文并缓存（`docs` store），失败回退过期缓存 | 已实现 |
| 渲染 | 自研 `markdownToHtml`（不使用第三方 parser）：GFM 表格对齐、围栏代码 + `lowlight` 按需高亮、引用 / callout（含 5 类图标与中英文标签）、任务清单、脚注、公式占位、emoji 短码、frontmatter | 已实现 |
| 悬浮目录 | 右上角悬浮目录面板（`sticky` 高度 0 包裹层，宽 `min(210px, 60vw)`、`maxHeight 46vh`，内部滚动，点项跳转并自动收起）；编辑态隐藏 | 已实现 |
| 阅读辅助 | 字数统计、阅读时长、当前路径面包屑 | 已实现 |
| 编辑 | 源码 textarea 切换；保存进脏队列自动推送；**仅 Markdown 可编辑** | 已实现 |
| 冲突副本 | 两端同改同一文档时生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md`，不静默覆盖 | 已实现 |
| PDF 只读预览 | `pdfjs-dist` 连续滚动、页码跳转、缩放 / 适合宽度、旋转；窗口化渲染（进视口才画、滑出释放位图）；中文字体走 `dist/pdf-cmaps`（168 个 `.bcmap`，运行时缓存 StaleWhileRevalidate，离线可用） | 已实现 |
| HTML 只读预览 | `<iframe sandbox="">` + `srcDoc`，完全禁脚本与同源访问，底部提示 | 已实现 |
| 图片附件解析 | 文档内图片经资产缓存转 blob URL | 已实现 |

---

## 6. 随手记（Notes）

**实现落点**：`tabs/NotesTab.tsx`（457 行）+ `components/NoteEditorDrawer.tsx`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 搜索 + 标签筛选 | `全部` 药丸 + 去重标签药丸（最多 6 个） | 已实现 |
| 按日分组 | 今天 / 昨天 / 具体日期，卡片直接 Markdown 渲染 | 已实现 |
| 转为待办 | 卡片一键转为今日待办（空内容拦截） | 已实现 |
| 编辑抽屉 | Markdown 实时预览切换、标签空格或逗号分隔（上限 6）、图片附件、软删除 | 已实现 |
| 默认只读预览（v1.9.6） | 点击已有随手记先打开 `NotePreview` 只读预览态（Markdown 渲染 + 标签 chip + 图片附件缩略图）；右上角「编辑」才进编辑态，新建随手记仍直接编辑 | 已实现 |
| FAB 新建 | 右下角悬浮按钮 | 已实现 |

---

## 7. 复盘（Review）

**实现落点**：`tabs/ReviewTab.tsx`（1,305 行）+ `domain/review.ts`（585 行）+ `domain/reviewArchive.ts`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 颗粒度 | 日 / 周 / 月 / 年 / 自定义（默认周）；左右翻页切周期；自定义设起止日期 | 已实现 |
| 指标仪表 | 完成 / 新建 / 文档 / 灵感 四列 + 竖向完成率水深计 +「最多的一天」 | 已实现 |
| 完成热力日历 | 5 级水深、横向撑满、最长 42 格；**默认只显示含今天的一行（7 天）**，展开看全部；切颗粒度/周期自动收起 | 已实现 |
| 精力分布 | 按项目统计任务投入与占比 | 已实现 |
| 明细清单 | 已完成待办 / 新建待办 / 知识库文档记录 / 周期灵感，默认截断并可展开全部 | 已实现 |
| 风险提示 | 待确认与逾期任务红卡置顶 | 已实现 |
| 复制 Markdown 汇报 | FAB 触发 `generateReviewMarkdown`，Toast「已复制复盘 Markdown 报告」 | 已实现 |
| 归档到知识库 | 按 `planReviewArchive` 逐级补建目录后写入 `复盘/xx复盘/周期键.md`；目标已存在时弹确认再覆盖 | 已实现（v1.4.0） |
| 分享按钮 | 已移除（Web Share 纯文本被 iOS 微信拒收、应用层无法修复） | 有意移除 |

---

## 8. 全局搜索

**实现落点**：`components/SearchSheet.tsx`（488 行）+ `domain/search.ts`

| 功能点 | 方案要点 | 状态 |
| --- | --- | --- |
| 检索范围 | 任务 / 项目 / 随手记 / 知识库文档（标题、路径、**已缓存正文**片段；未缓存只按标题路径命中） | 已实现 |
| 结果交互 | 任务 → 编辑抽屉；项目 → 切待办的项目看板；随手记 → 编辑抽屉；文档 → 切知识库并开阅读抽屉 | 已实现 |
| 最近搜索 | 最多 8 条，存 `anchor_search_recent_v1` | 已实现 |
| 跨实体 | 复用 PC `searchWorkspace` 口径，结果按类型分区、文档区置顶 | 已实现 |

---

## 9. 设置与系统能力

**实现落点**：`components/SettingsSheet.tsx`（1,297 行）+ `TrashSheet.tsx` + `SyncSheet.tsx`（650 行）+ `DailyDigestSheet.tsx` + `lib/backup.ts` + `services/reminders.ts` + `services/updater.ts` + `lib/share.ts`

### 9.1 设置（全屏页 + iOS 分组内嵌卡片 + 二级页，v1.9.1 改为全屏）

> **v1.9.1**：设置不再是底部抽屉，改为 portal 到 body 的全屏固定层（`position: fixed; inset: 0; zIndex: 50; background: var(--canvas)`，顶部 `env(safe-area-inset-top)`），标题行左关闭 / 返回按钮为立体方形圆角图标按钮（`.m-iconbtn`），内容区 `.m-scroll` 独立滚动并隐藏滚动条；修复了抽屉圆角裁切标题行的问题。
>
> **v1.9.5**：知识星图布局加入斥力与单步位移上限（修复极近星球被弹飞到画布外导致星图空白只剩一个小点）；知识星球横屏按 `visualViewport` 实际可见区域定位并把安全区重映射到旋转后的逻辑四边（修复顶栏按钮/缩放条被状态栏与手势条遮挡）；「设置 → 远程同步设置」关闭后回到设置页主列表（其他入口关闭仍回原页签）。
>
> **v1.9.9**：复盘页「已完成待办明细」「新建待办明细」「知识库文档记录」三卡支持点击跳转对应详情；知识库文档编辑页撑满屏幕、去掉 `55vh` 正文高度上限；复盘与文档记录排序对齐 PC 端（同步时拉增量提交历史还原文档最后变更时间，同值按 `relPath` 升序）。
> **v1.9.8**：月/年复盘归档与空正文同步修复（新建目录写 `.keep` 占位改用单换行内容，Gitee 不再以「content is empty」拒绝；清空文档后推送、复制/移动目录的空正文统一改写为换行；同步错误提示支持 Gitee `messages` 数组显示真实原因）；详情页右上角「目录 / 编辑」改为 36×36 纯图标按钮（`.m-iconbtn`），「保存 / 取消」保留文字。
> **v1.9.7**：全屏页标题栏统一居中（`SheetHeader` 改三列网格，左右按钮宽度不对称不再带偏标题；PWA 待办/随手记/文档编辑态卡片补 `flexShrink: 0` 修复长正文被压缩溢出）；日程日历状态点改红绿双色（全完成绿 / 有未完成红 / 无任务不画点）+ 当天绿色圆底。
> **v1.9.6**：内容型浮层全部由底部抽屉改为全屏页面（`FullScreenPage`：右滑入场 320ms + 底层页面视差 + 返回键逐层关闭 + 退场动画），仅保留轻量面板（今日摘要 / 快捷改期 / 新建与行操作菜单）与确认框 / Toast；Toast 与确认框改 Portal 挂 body（修复被全屏页面遮挡）；「语言」入口改为「即将支持」占位（不可点，见 §14.1）。待办/随手记进入只读预览态。
>
> **v1.9.4**：关于锚点页改「检测新版本」行（红点 + 展开更新卡 + 暂不更新）+ 当前版本卡（版本号 + 本版逐条变更），删除历史版本；启动检测新版本跳关于页并点亮红点，不自动下载；语言改底部弹层选择；日程移除「排入新任务」改右下角 FAB；PWA 隐藏不支持的「本地待办提醒」「触感反馈」开关（仅原生壳渲染）。
>
> **v1.9.2**：关于锚点页只保留当前版本 / 最新版本（更新卡），历史版本收进「更多 · 历史版本」折叠入口；Android 原生壳启动检查命中未忽略的新版本时自动打开设置直达关于页并调起下载（Web 端不跳转）；日程默认周视图、月历裁掉首尾空白周且日历更紧凑；知识星球顶栏两行化 + 横竖屏图标对调；四页 FAB 统一 44px 正圆（知识库补齐 `+`）；复盘热力图改 14 列 4 档无数字（`--accent-line` 令牌补齐）；待办切换条 320ms 滑块 + `tapHaptic`、状态/项目看板改整屏横向分页（邻页风琴 + 底部页码圆点）；知识库检索无结果直接提示「未找到匹配的文档」。

| 分组 | 条目 | 方案要点 | 状态 |
| --- | --- | --- | --- |
| 外观 | 主题设置 | 浅 / 深 / 自动三态 + **11 套诗境皮肤** 2 列网格 + **5 档强调色**；CSS 变量双属性正交（`data-theme` + `data-skin`） | 已实现 |
| 外观 | 字体设置 | 小 / 正常 / 大 / 超大 4 档（`data-font` + `--fs` 0.875/1/1.125/1.25）+ 预览 | 已实现 |
| 外观 | 语言 | **「即将支持」占位**（灰显不可点）：PWA 端暂无 i18n 层，原切换入口只改少量日期/复盘文案，已下架避免假开关 | 占位（v1.9.6） |
| 系统 | 本地待办提醒 | 开关行；仅 Android 原生壳渲染并可开启（先申请通知权限，未授权不落库）；PWA 网页端隐藏 | 已实现（v1.9.0，v1.9.4 隐藏） |
| 系统 | 触感反馈 | 开关行；`lib/haptics.ts` 的 `tapHaptic()` 受 `hapticsEnabled` 控制；仅 Android 原生壳渲染，PWA 网页端隐藏 | 已实现（v1.9.0，v1.9.4 隐藏） |
| 系统 | 同步设置 | 打开 `SyncSheet`，标题随数据源显示 | 已实现 |
| 数据 | 存储空间 | 总占用 + 全部清除 + 4 项分项清理（文档缓存保留脏文档 / PDF 缓存 / 附件缓存 / 离线资源缓存） | 已实现 |
| 数据 | 回收站 | `TrashSheet`：已删除待办 / 随手记逐条恢复、彻底删除、清空；显示条数 | 已实现（v1.4.0） |
| 数据 | 导出 / 恢复备份 | JSON 备份不含同步令牌；恢复前二次确认，校验格式与版本 | 已实现 |
| 关于 | 关于锚点 | 与当前版本合并成单行，右侧显示版本号，有新版本时带红点；仅 iOS 额外显示「分享给好友」 | 已实现（v1.9.0 重构） |
| 关于 | 关于锚点页 | 品牌头 → 检测新版本行（红点 + 展开更新卡：暂不更新 / 下载并安装）→ 当前版本卡（版本号 + 本版逐条变更）→ 版权；历史版本已移除 | 已实现（v1.9.4） |
| 关于 | 更新日志数据源 | 离线内置 `domain/changelog.ts`，倒序 1.9.0 → 1.0.1，条目按新增/修复/优化着色 | 已实现 |

### 9.2 启动辅助能力

| 功能 | 方案要点 | 状态 |
| --- | --- | --- |
| 今日摘要 | 每天首次打开弹 `DailyDigestSheet`：今日待办 / 已逾期 / 未排期 / 今日已完成；`anchor_digest_shown_v1` 记当天是否已弹；无活跃待办不弹 | 已实现（v1.4.0） |
| 待办本地提醒 | `domain/reminders.ts` 纯函数排期（FNV-1a 映射 31 位通知 id，30 天窗口）；`services/reminders.ts` 全量重排（getPending → cancel → schedule）；Android 13+ 权限引导与跳系统设置 | 已实现（仅 Android 原生壳） |
| APK 更新检查 | 启动静默查 GitHub Releases `/latest`（走 `@capacitor/browser` 打开 APK 直链），`semver` 比较，忽略版本写本地 | 已实现（仅 Android） |
| 备份导出 / 导入 | `backup.ts`：`anchor-mobile-backup` v1，含 workspace / docsTree / pinnedDocs / prefs，显式排除令牌 | 已实现 |
| iOS 分享给好友 | `isIOSDevice()` 判定，`navigator.share` 优先，回退复制链接 | 已实现（仅 iOS） |

---

## 10. 同步方案（核心）

**实现落点**：`src/sync/` 8 个文件 2,164 行；`store/workbench.ts` 编排入口

### 10.1 数据契约（与 PC 端的硬边界）

| 路径 / 分片 | 权限 | 说明 |
| --- | --- | --- |
| `meta.json` / `tasks.json` / `projects.json` / `notes.json` | 读写 | 四个核心分片，逐条 LWW 合并 |
| `docs/*.md` | 按需读写 | 点击才拉正文；编辑后仅推该篇；同改生成冲突副本 |
| `docs/*.pdf` / `*.html` | 只读 | 按需拉二进制缓存；HTML 禁脚本预览 |
| `attachments/**` | 只增不删 | 上传写新文件；解绑不删远端 |
| `stickies.json` | **禁止触碰** | 合并时强制置空，永不写入（PC 桌面便签） |
| `docRoots`（PC 绝对路径） | 不写入 | PC 本机私有 |
| `meta.order` / `meta.docOrder` | 读写 | 排序同步回 PC |
| 落盘格式 | 规范 | `JSON.stringify(data, null, 2) + '\n'`，UTF-8、LF；墓碑 `deletedAt` 保留 3 天 |
| 提交信息 | 固定 | 整轮同步 `sync(anchor-mobile): YYYY-MM-DD HH:mm`；单点操作另见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §1.2（`create doc\|dir` / `move` / `duplicate` / `delete(anchor-mobile):` / `upload`） |

### 10.2 一轮同步 = Pull → Merge → Push

| 步骤 | 做法 |
| --- | --- |
| 1 拉基线 | `getBranch` + `getTree` 一次拿到文件树与 sha |
| 2 增量下载 | 仅下载 sha 变化的分片 |
| 3 合并 | `mergeWorkspaces` 按 `id` + `updatedAt` LWW；墓碑 3 天过期；`stickies` 强制清空 |
| 4 差异计算 | `stableStringify` 逐分片比较，只推有差异的分片 |
| 5 冲突重试 | 409/422/conflict 整轮重试，最多 3 次（`MAX_PUSH_ATTEMPTS`） |
| 6 文档同步 | 脏文档逐篇推送，单篇失败不影响其他 |
| 7 基线落盘 | `docsBaseShas` / `assetShas` / `docUpdatedAt` / `pendingDeletes` / `linkIndex` / `lastHeadSha` |

**触发**：启动注水后拉一次；回到前台或恢复联网且距上次 >5 分钟静默拉取（`manager.ts`）；本地修改 2.5 秒去抖自动推送；>48h 未同步顶栏变橙。

### 10.3 多数据源（v1.5.0 新增）

| 数据源 | 通道 | 认证 | 关键差异 |
| --- | --- | --- | --- |
| Gitee | 浏览器：同源 `/api/gitee/*` 代理；原生：`CapacitorHttp` 直连 `gitee.com/api/v5` | 查询参数 `access_token` | 不变，旧配置自动兼容 |
| GitHub | 两端直连 `api.github.com`（支持 CORS） | `Authorization: Bearer` | ≤1MB 走 Contents；**>1MB 走 Git Data API**（ref→commit→blob→tree→commit→PATCH ref，冲突重拉 HEAD 重试最多 3 次）；`truncated` 报错；403 且 `x-ratelimit-remaining: 0` 归为限流 |
| GitLab | 两端直连 `gitlab.com/api/v4`（仅支持 gitlab.com） | `Authorization: Bearer` | 项目路径与文件路径整段 URL 编码；文件树每页 100 分页；写/删前校验 `blob_id` + `last_commit_id` 乐观锁；写完回查 `blob_id`；支持多级 `group/sub/repo` |

**抽象**：`RemoteClient` 接口 8 方法（`getBranch / getTree / getBlobText / getBlobBytes / getFileContent / putBytes / putFile / deleteFile`）；`createTransport(provider)` 选通道；`createRemoteClient(config, transport)` 唯一工厂；`mapRemoteHttpError` 统一错误（文案带数据源名）；`repoPath.ts` 按数据源校验归一化路径。

### 10.4 本地存储

| 载体 | 内容 |
| --- | --- |
| IndexedDB `anchor-mobile-db` v3 | `kv`（workspace / docsTree / prefs / syncConfig / syncState / pinnedDocs）· `docs`（正文 + 脏标记 + 基线 sha）· `assets`（图片 Blob）· `docBlobs`（PDF 等二进制） |
| Cache Storage | `anchor-pdf-cmaps`（PDF CMap，StaleWhileRevalidate） |
| localStorage | `anchor_mobile_prefs_v1`（首帧防闪白）· `anchor_mobile_sync_v1`（同步配置镜像）· `anchor_kb_expanded_v1` · `anchor_sharecode_v1` · `anchor_search_recent_v1` · `anchor_digest_shown_v1` · `anchor_mobile_update_ignored_v1` |

### 10.5 服务端代理（仅 Gitee 需要）

`server.mjs`（自托管 / WorkBuddy 托管）与 `functions/api/gitee/[[path]].js`（边缘函数，逻辑逐条对齐）：固定上游 `gitee.com`、方法白名单、原始 + 解码双道路径穿越校验、强制校验 `origin/pathname`、剔除 `sharecode`、仅透传 `content-type/authorization`、剔除 `content-encoding/content-length`、`Cache-Control: no-store`、502 不泄露细节、不打印令牌（10 条见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §7 与 [DEPLOYMENT.md](./DEPLOYMENT.md) §5）。GitHub / GitLab 直连，不经代理。

---

## 11. 主题与视觉方案

| 项 | 内容 |
| --- | --- |
| 诗境皮肤 | 11 套（5 组）：海月潮生 `nautical`（动态极性，原生基准；`DEFAULT_POETIC_SKIN` 仅作非法值回落色板）· 雨过天青 `lapis` · 茂林修竹 `bamboo` · 云帆沧海 `briefing` · 红炉点雪 `column` · 方塘一鉴 `academic` · 晴窗日暖 `flexoki` · 秋水文章 `newsprint` · 松烟点绛 `xuan` · 满船星河 `frost-night`（固定深色，**用户默认**）· 淡墨留白 `pure-print`；默认外观 `system · frost-night · green · md · zh` |
| 强调色 | 5 档：黄铜 `brass`（兜底色）/ 系统蓝 `blue` / 海图蓝 `chart` / 航标绿 `green`（用户默认）/ 石墨 `graphite`，全皮肤生效（移动端移除了固定诗境的主色覆写） |
| 机制 | `poeticThemes.ts`（960 行）单一数据源：元数据（`nameZh/nameEn/taglineZh/taglineEn/poemZh/poemEn`）+ 导出色板；`applyPoeticAppearanceToRoot` 写根节点属性（`data-theme` + `data-skin` + `data-accent`，`applyPrefsToRoot` 补 `data-font`）；样式在 `tokens.css`（1,506 行 / 1,146 条变量声明 / 142 个唯一变量名；4 个 CSS 合计 144 个唯一变量名）与 `base-shared.css` / `mobile.css` / `app.css`，详见 [THEMING.md](./THEMING.md) |
| 字体 | 正文系统栈 + DIN 数字栈（`--font-din`：DIN Alternate / Bahnschrift / D-DIN / Roboto Condensed 回退）；4 档字号经 `--fs` 缩放 |
| 组件风格 | 液态玻璃（`BackdropFilter`）+ 分段控件 `ap-lg` + 全屏页面 `FullScreenPage`（`sheet.tsx`，320ms 滑入 + 底层视差 + 返回键逐层关闭）/ 轻量底部面板 `BottomSheet` |
| 图标 | `lucide-react`，与 PC 端一致 |

---

## 12. 交付与发布

| 通道 | 方案 |
| --- | --- |
| PWA | WorkBuddy 托管（`https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6`，无 sharecode 403）；`server.mjs` 静态托管 + `/api/gitee` 转发（含 `.mjs` MIME）；`autoUpdate` Service Worker（`skipWaiting` + `clientsClaim` + `cleanupOutdatedCaches`，`navigateFallback: /index.html` 且排除 `/api/**`） |
| Android APK | GitHub Actions `Android Release`：push `v*` tag → Node 22 `npm ci` → 注入版本 → JDK 21 → `cap sync android` → 还原签名 → `assembleRelease` → 产出 `anchor-mobile-v*.apk` + `apk.sha256` → 建 Release；版本映射 `vX.Y.Z` → `versionName=X.Y.Z`、`versionCode=X*10000+Y*100+Z` |
| 发版流程 | ① deploy 同链接 → ② commit + push master → ③ `git tag vX.Y.Z && git push origin vX.Y.Z` → ④ 追加 memory 记录 → ⑤ 汇报 |
| 签名 | 密钥在仓库外 `../secrets/anchor-release.jks`（RSA 4096，10000 天），GitHub Secrets 四件；**丢失无法覆盖升级** |

---

## 13. 测试与质量

| 层 | 现状 |
| --- | --- |
| 单元测试 | Vitest 33 文件 298 用例：domain 22 文件 156 例（merge / date / lunar / schedule / review / search / docs / docMove / docRoots / docDrag / docSync / reminders / digest / reviewArchive / poeticThemes / stickies / taskContent / changelog / updater / knowledgeGraph / imageCompress / markdownImageHtml）+ sync 6 文件 87 例（engine 27 / gitlab 16 / github 13 / remote 13 / transport 11 / repoPath 7）+ store 1 文件 34 例（workbench）+ lib 3 文件 17 例（backup 6 / runtimeCache 2 / share 9）+ storage 1 文件 4 例（cacheStats）；逐文件分布见 [TESTING.md](./TESTING.md) |
| 类型 | `tsc --noEmit` strict，构建前强制执行（`npm run build` = `tsc --noEmit && vite build`） |
| 未覆盖 | 组件层（tabs / components / sheets）与端到端；真实仓库联调需人工「测试连接」 |
| 构建 | `npm run build`（偶发 `dist` 被占用需重跑） |

---

## 14. 待办与路线图（Roadmap）

### 14.1 本期待办：多语言（简体中文 / English）

**状态：待办（已评估，尚未动工）；v1.9.6 起 PWA 设置项「语言」改为「即将支持」占位，Flutter 端已全覆盖双语**

| 项 | 结论 |
| --- | --- |
| 现状 | 已预留 `Lang = 'zh' \| 'en'`、`prefs.lang`（默认 `zh`）、若干模块 `lang` 分支（`date / review / docs / markdown / reviewArchive / reminders / poeticThemes`）；**无 i18n 层、无语言切换入口**；`index.html` `lang="zh-CN"`、manifest 写死中文 |
| 文案量 | 用户可见中文约 **696 条**（去重 590 条）：components 276 · tabs 209 · store 78 · domain 50 · sync 46 · App 16 · lib 14 · services 3 · app-types 4；另有 `changelog.ts` 55 条更新日志、98 处 `showToast` |
| 方案 | 新增 `src/i18n/{zh,en}.ts` + `getDict(lang)` + `useT()`（结构复用 PC 端 `src/i18n/index.ts`，`DICT` 双语 + 函数式插值）；设置页加「语言」二级页写入 `prefs.lang`；`document.documentElement.lang` 与首帧脚本同步；manifest 名称保持中文 |
| 风险点 | ① `resolveReviewDocTarget` 按语言分叉写 `复盘/` 或 `Reviews/` → 建议**固定写 `复盘/`**，避免同仓两套目录；② 领域层 `SyncError` / `backup.ts` 错误文案有测试断言；③ 农历仅中文，英文下建议隐藏；④ `changelog` 55 条是否翻译需决策 |
| 拆期 | 一期：字典层 + 语言入口 + 壳/导航/空态 + 待办/随手记/知识库主流程 + date/review/docs 补齐；二期：设置 170 处、复盘 106 处、同步抽屉 81 处、toast/错误文案、changelog 与归档路径规则 |
| 排期 | 若在现架构做：约 6–9 人日；**若走 Flutter 重构，建议直接在 Dart 侧用 `flutter_localizations` + ARB 从第一天做，可省掉这次改造** |

### 14.2 产品建议中尚未实现的项（按优先级）

| 优先级 | 项 | 说明 |
| --- | --- | --- |
| P1 | 周期任务（重复待办） | 需改数据契约（新增字段 PC 需兼容），单独评估 |
| P1 | 批量操作 | 知识库多选移动 / 删除、待办批量改期 |
| P2 | 任务标签 | 与 PC 端 `tags` 字段一致，先只读展示 |
| P2 | 回收站自动过期清理 | 目前仅手动「清空回收站」 |
| P2 | 日程时间轴视图 | 需新视图 |
| P3 | 知识库最近打开 | 快捷返回最近文档 |
| 不做 | 多人协作、CalDAV、iOS 本地通知（PWA 无能力）、AI 摘要、知识库文档回收站 | 明确边界 |

---

## 15. 已知边界与限制

| 限制 | 说明 |
| --- | --- |
| 知识库多选与批量操作 | 未实现，仅单文件 / 单目录操作 |
| 可编辑格式 | 仅 `.md / .markdown`；PDF / HTML 只读，HTML 禁脚本 |
| 搜索正文范围 | 知识库正文仅检索已缓存文档 |
| PWA 与 APK 数据 | 各自独立 IndexedDB，经同一远端仓库汇总，不直接互通 |
| iOS 形态 | 仅 PWA（添加到主屏幕），无原生 IPA；本地提醒仅 Android |
| 本地提醒 | 仅 Android 原生壳（`@capacitor/local-notifications@^7.0.7`）；iOS 只有打开时的「今日摘要」 |
| 同步数据源 | GitLab 仅 `gitlab.com`，不支持自建实例；GitHub 大文件每次多 4 个请求；知识库文档不入回收站 |
| 托盘 / 背景 | PWA 受浏览器后台策略限制，无真后台同步 |
| 版本号显示 | 未注入时显示「未注入版本号」 |
| 覆盖安装 | 依赖同一签名密钥，丢失只能卸载重装 |
| 解析统计 | `index.html` 引入 `@tencent-ai/workbuddy-analytics`；业务数据仍只在本机与用户私有仓库 |
