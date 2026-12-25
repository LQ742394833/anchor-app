# Flutter 重构可行性评估（Anchor Mobile）

> 评估对象：把当前 React 19 + TypeScript + Vite 的 PWA / Capacitor 应用，用 **Flutter** 重写为一个同时支持 **Android + iOS** 的原生应用（不考虑应用上架）。
> 评估基线：v1.5.0（70 个 TS/TSX 文件 / 28,115 行、4 个 CSS / 2,642 行、272 个单元测试）。
> **状态：评估存档，决策未通过，暂不执行**（重构与否由后续决策；当前仍以本仓库 React 实现为唯一实现）。
> 统计口径：行数 = `wc -l`（含末尾换行），文件数不含测试，与 [docs/README.md](./README.md) 顶部一致。
> 关联文档：[FEATURES.md](./FEATURES.md)（功能清单与实现方案）、[FLUTTER_CHECKLIST.md](./FLUTTER_CHECKLIST.md)（迁移任务清单）、[DEPLOYMENT.md](./DEPLOYMENT.md)。

---

## 1. 结论摘要

**技术上完全可行，Flutter 具备当前所有功能的对应能力，没有一个模块是「Flutter 做不了」的。但这是一次「等价重写」而不是「翻译代码」。**

| 判断维度 | 结论 |
| --- | --- |
| 是否可行 | ✅ 可行。5 个页签、19 个浮层、同步引擎、PDF/HTML 预览、本地通知、主题系统在 Flutter 均有成熟方案 |
| 工作量 | 全量等价：**约 60–100 人日**（1 人全职 2.5–4.5 个月；业余 6–9 个月）。若先做 MVP（Android 优先、核心 5 页签、暂不含 PDF/HTML 与 11 套皮肤全套）：**30–45 人日** |
| 真正的成本在哪 | 不是同步引擎（只有 2,164 行），而是 **UI 层 13,094 行（tabs 6,143 + components 6,218 + App.tsx 733）+ 2,642 行 CSS 主题**（11 套诗境皮肤、1,024 条变量声明 / 135 个唯一变量名）和 **自研 Markdown 渲染器 2,329 行** |
| 最大长期代价 | `domain/` 目前是与 PC 端同源的 TS 纯函数（8,610 行）。写到 Dart 后就变成**两份实现**，PC 端改算法（复盘口径、农历、合并规则）需人工同步到 Dart —— 必须用「跨语言基准用例（golden fixtures）」约束 |
| iOS 的隐藏前提 | 「不考虑上架」不等于「没有门槛」：Windows 环境**不能构建 iOS**，需要 macOS 或 GitHub Actions macOS runner；分发到自己的 iPhone 还需解决签名（免费 Apple ID 7 天重签，或 $99/年 ad-hoc / TestFlight）。只想「iOS 能用」的话，现有 PWA 已经做到，Flutter 换来的增量是：原生本地通知、更顺滑的交互与滚动手感、原生分享、离线 PDF 渲染性能 |
| 建议 | **值得做，但别推倒重来。** 保留现有 PWA 作为线上可用版本；Flutter 在独立仓库按阶段推进；**多语言直接在 Dart 侧用 ARB 从第一天做**，可省掉现架构上 6–9 人日的改造；先用 1–2 天做技术验证（主题 token 自动转换、中文 PDF、本地通知、iOS 签名链），确认后再投 UI |

---

## 2. 评估前提

| 项 | 取值 |
| --- | --- |
| 目标平台 | Android + iOS（原生应用），**不考虑上架** |
| 现有形态 | PWA（iOS / Android 浏览器）+ Capacitor 7 Android 壳（GitHub Actions 自动构建 APK） |
| 现有交付 | 线上链接 `https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6` + GitHub Releases APK |
| 现状环境 | Windows 开发机；本机无 Flutter / Android SDK 也可通过 CI 构建；**iOS 必须 macOS 或 macOS CI** |
| 数据互通要求 | 必须继续遵守仓库文件契约（`meta.json / tasks.json / projects.json / notes.json / docs/** / attachments/**`），与 PC 端双向同步不破坏 |
| 语言 | 简体中文 + English（多语言已列入待办，见 [FEATURES.md §14.1](./FEATURES.md#141-本期待办多语言简体中文--english)） |

---

## 3. 现有资产盘点（迁移视角）

把 28,115 行源码按「迁移时怎么处理」分成三类：

### 3.1 可 1:1 移植的纯逻辑（约 10,800 行）

| 模块 | 行数 | 迁移要点 |
| --- | ---: | --- |
| `domain/markdown.ts` | 2,329 | 自研解析器（表格对齐、callout、脚注、任务清单、公式占位、emoji 短码、frontmatter、TOC 提取）；**需重写为 Dart**，但规则可照抄，且有测试兜底 |
| `domain/docs.ts` | 1,246 | 路径工具、文档树、`docOrder` 重排、模板、相对链接；纯函数，直接移植 |
| `domain/docMove.ts` / `docRoots.ts` | 860 | 跨目录移动与链接重写，纯函数 |
| `domain/poeticThemes.ts` | 960 | 11 套皮肤元数据 + 导出色板 + CSS 变量生成；**数据可脚本转成 Dart**，CSS 字符串部分要改写为主题对象 |
| `domain/review.ts` / `reviewArchive.ts` | 598 | 复盘统计与 Markdown 汇报、归档路径；纯函数 |
| `domain/merge.ts` / `types.ts` | 716 | 工作区类型与 LWW 合并；纯函数（**字段顺序要与 PC 一致**，见 §6.6） |
| `domain/date.ts` / `lunar.ts` / `schedule.ts` / `search.ts` / `docSync.ts` / `docDrag.ts` / `digest.ts` / `reminders.ts` / `semver.ts` / `taskContent.ts` / `stickies.ts` / `projectColor.ts` / `changelog.ts` | 约 1,900 | 纯函数，逐个移植 |
| `sync/` 全部（`engine / manager / transport / remote / gitee / github / gitlab / repoPath`） | 2,164 | 同步状态机与三家客户端；**Flutter 侧反而更简单**：没有 CORS，`dio` 直连三家，不需要 `/api/gitee` 代理；Gitee/GitHub/GitLab 的 8 个方法照抄即可 |
| `storage/db.ts` 的契约部分 | 540 | IndexedDB 替换为 SQLite/文件，但「四个分片 + 文档缓存 + blob 缓存 + 脏标记」的结构照搬 |

### 3.2 需重写的 UI 层（约 13,100 行 TSX + 2,642 行 CSS）

| 模块 | 行数 | 说明 |
| --- | ---: | --- |
| `tabs/KnowledgeTab.tsx` | 2,158 | 最重：目录树、行尾菜单、拖拽排序与跨目录移动、收藏置顶、筛选、新建弹窗、移动遮罩 |
| `tabs/TasksTab.tsx` | 1,559 | 三段视图 + 6 段筛选 + 项目看板 + 罗盘 + 顺延 |
| `tabs/ReviewTab.tsx` | 1,305 | 颗粒度切换 + 热力日历（SVG 手绘）+ 明细 + 归档 |
| `components/SettingsSheet.tsx` | 1,297 | 分组列表 + 二级页 + 11 套皮肤预览网格 + 存储统计 |
| `App.tsx` | 734 | 外壳、顶栏、底栏、浮层编排 |
| `tabs/ScheduleTab.tsx` | 665 | 月/周日历 + 农历短标 + 任务圆点 + 未排期池 |
| `components/SyncSheet.tsx` | 651 | 数据源三选一 + 表单自动保存 + 测试连接 |
| `components/DocReaderDrawer.tsx` + `DocPdfPreview.tsx` | 990 | 阅读抽屉 + 悬浮目录 + 源码编辑 + PDF 预览 |
| 其余 13 个浮层（编辑抽屉 ×2、搜索、回收站、今日摘要、确认框、Toast、更新条、附件、改期、移动目标 …） | 约 1,700 | 逐个重写 |
| 样式 `styles/*.css` | 2,642 | 1,024 条变量声明（135 个唯一变量名）+ 11 套皮肤 + 液态玻璃；需转成 Dart 主题对象（见 §4.1） |

### 3.3 不可直接迁移的浏览器能力（需换实现）

| 现状 | 依赖 | Flutter 替代 |
| --- | --- | --- |
| IndexedDB `anchor-mobile-db` v3 | `idb` | SQLite（`drift` / `sqflite`）或文件缓存；`docBlobs`/`assets` 用应用目录文件 |
| localStorage 镜像（`anchor_mobile_prefs_v1` 等 7 个键） | 浏览器 | `shared_preferences` 或 SQLite 表；首帧防闪烁由 Flutter 启动主题读取解决 |
| Cache Storage `anchor-pdf-cmaps` | Service Worker | 直接把 CMap 打进资产或在首启解压到应用目录（`pdfrx` 支持自定义 CMaps 路径） |
| Canvas 图片压缩 `imageCompress.ts` | Canvas 2D | `flutter_image_compress`（原生）或 `image` 包（纯 Dart） |
| `<iframe sandbox="">` HTML 预览 | 浏览器 iframe | `flutter_widget_from_html_core`（原生 widget 渲染，天然不执行脚本） |
| `navigator.share`（仅 iOS 分享） | Web Share | `share_plus`：原生分享面板，iOS 可直接分享到微信（现有 PWA 做不到） |
| `navigator.clipboard` | Clipboard API | `services/Clipboard` |
| Service Worker 离线壳 | Workbox | 无需（原生应用本来就离线） |
| PWA manifest 快捷方式 | manifest | Android `shortcuts.xml` / iOS `UIApplicationShortcutItems`（iOS 桌面长按菜单） |
| `/api/gitee/*` 代理 | server.mjs / 边缘函数 | **不需要**：原生 HTTP 无 CORS，直连 Gitee |
| 覆盖更新检查（`updater.ts`） | GitHub Releases + Capacitor Browser | `http` 查 Releases + `url_launcher` 打开 APK 链接（Android）；iOS 无自更新（TestFlight/重装） |

---

## 4. 技术选型映射

### 4.1 主题系统（11 套诗境皮肤 × 5 档强调色 × 4 档字号）

- **现状**：`poeticThemes.ts` 生成 CSS 变量写回 `:root[data-skin]`；`tokens.css` 1,337 行 / 1,024 条变量声明 / 135 个唯一变量名；另有 `fixed-polarity` 回退逻辑与 `vibrancy` 逻辑。
- **Flutter 方案**：`ThemeData` + 自定义 `ThemeExtension<AnchorTokens>`；写一个一次性 Node/Python 脚本把 `tokens.css` 的变量解析成嵌套 JSON，再代码生成 Dart 常量表（每套皮肤一份 `AnchorTokens`），运行时用 `applySkin(state)` 切换 `ThemeExtension` + 少量 `AnimatedContainer` 过渡。
- **判断**：可行且值得：**脚本转换能吃掉 70% 的体力活**，剩下 30% 是选择器优先级对应的回退逻辑（约 150–250 行 Dart 手写）。
- **风险**：CSS 渐变、`backdrop-filter`（玻璃）、`color-mix()`、细边框（0.5px）、滚动条等 CSS 细节需要逐个映射；玻璃模糊大量使用在低端 Android 上要控制层数避免过度绘制。

### 4.2 Markdown 渲染与编辑

- **现状**：自研 2,329 行解析器 → HTML 字符串 → `.m-md-prose` 样式。
- **Flutter 方案**：用 `markdown` 包解析成 AST，**自建 widget 渲染层**（不要依赖 `flutter_markdown`——官方已进入弃用轨道；`markdown_widget` / `flutter_markdown_plus` 可作参考，但自定义 callout、脚注、任务清单、表格对齐、TOC 与现有视觉一致性仍要自己写）。代码高亮用 `highlight` / `flutter_highlight`。
- **编辑**：多行 `TextField` + 行号/等宽字体；注意 Android 中文输入法组合态（composing）与选区菜单（`contextMenuBuilder`）。
- **判断**：这是 UI 侧第二重的工作量（6–10 人日），但规则明确、测试可覆盖。

### 4.3 PDF 预览

- **现状**：`pdfjs-dist` 4.10，连续滚动、窗口化渲染、168 个 `.bcmap` 中文 CMap，离线可用。
- **Flutter 方案**：**`pdfrx`**（基于 PDFium，支持 Android/iOS/桌面、连续滚动、缩放、页面懒加载、文本选择）为首选；备选 `pdfx`（同样基于 PDFium）、`syncfusion_flutter_pdfviewer`（功能全但注意其社区许可限制，商业项目需确认许可条件）。
- **判断**：功能可行；**中文字体要验证**：PDFium 需要配合 CMap 才能正确解析未内嵌字体的中文 PDF——把现有 `pdf-cmaps/*.bcmap` 打包进 assets 或首启解压，`pdfrx` 支持指定 cmap 目录。
- **风险**：大 PDF（几十 MB）滚动与内存占用；窗口化渲染要自己控制。

### 4.4 数据层与同步

- **本地库**：`drift`（SQLite，类型安全、支持迁移）存 kv / 文档缓存元信息；`docBlobs`、`assets` 用文件缓存目录（按 relPath 哈希 + sha 校验）；`shared_preferences` 存少量偏好。
- **同步**：**`dio` 直连** Gitee `https://gitee.com/api/v5`、GitHub `https://api.github.com`、GitLab `https://gitlab.com/api/v4`；Gitee 不再需要代理（浏览器端才需要）。
- **契约**：落盘仍是 `JSON.stringify(data, null, 2) + '\n'` 风格的 UTF-8 JSON（见 §6.6 的字段顺序与数值格式注意事项）。
- **后台拉取**：`WidgetsBindingObserver` 监听前后台 + `connectivity_plus` 监听联网；真正的后台同步需要 `workmanager`（Android WorkManager / iOS BGTaskScheduler），iOS 后台任务配额有限，不能保证实时 —— 这一点**和 PWA 一样受限，不是重写能解决的**。

### 4.5 原生能力

| 能力 | 现状 | Flutter 方案 |
| --- | --- | --- |
| 本地提醒 | `@capacitor/local-notifications`（仅 Android） | `flutter_local_notifications` + `timezone`：**Android 与 iOS 都支持**（iOS 需权限申请；Android 13+ `POST_NOTIFICATIONS`，精确闹钟 `SCHEDULE_EXACT_ALARM`） |
| 图片选择与压缩 | `<input type="file">` + Canvas | `image_picker` + `flutter_image_compress` |
| 应用更新 | GitHub Releases + Capacitor Browser | Android：`http` 查 Releases + 下载 + `url_launcher` 打开安装器（或 `open_filex`）；iOS：无自更新，走 TestFlight / 重装 |
| 分享 | `navigator.share`（仅 iOS 回退复制） | `share_plus`（双端原生分享面板，iOS 可分享到微信、AirDrop 等） |
| 剪贴板 | Clipboard API | `Clipboard.setData` |
| 图标 | `lucide-react` | `lucide_icons`（Flutter 版，图标同名）+ 零星自绘图标 |
| 返回手势 | 浏览器后退 | Android 系统返回键（`PopScope`）；iOS 侧滑返回（`PageRoute` 自带） |

### 4.6 多语言

- **现状**：无 i18n 层，约 696 条中文文案（去重 590 条）+ 55 条 changelog。
- **Flutter 方案**：`flutter_localizations` + `intl` + ARB 文件 + `gen-l10n`，一等公民；**在重构第一天就按 `AppLocalizations` 写文案**，等于顺便把多语言待办做掉，不产生额外的「696 条中文回填」成本。
- 仍需决策的三件事与现架构相同：复盘归档目录固定写 `复盘/` 还是随语言分叉；`changelog` 是否双语；英文下农历是否隐藏。

---

## 5. 工作量估算

按「单人、熟悉 Flutter、不含需求变更」估算，单位人日：

| 模块 | 依据 | 乐观 | 保守 |
| --- | --- | ---: | ---: |
| 工程与基础设施（脚手架、`go_router`、`riverpod`、drift、i18n、主题 token 生成器、CI） | 新建 | 5 | 8 |
| `domain` 纯逻辑移植（约 4,000 行 + 既有测试对照） | 23 文件 | 6 | 9 |
| Markdown 渲染与编辑（2,329 行重写 + 高亮 + 编辑体验） | 自研解析器 | 6 | 10 |
| 同步层（2,164 行，含 fixtures 契约测试） | 3 家客户端 | 4 | 6 |
| UI 重写：5 页签 + 19 浮层（13,094 行 TSX + 2,642 行 CSS 的布局部分） | 最大头 | 25 | 40 |
| 主题系统（11 套皮肤 + 5 强调色 + 4 字号 + 玻璃效果） | 1,024 声明 / 135 唯一名 | 3 | 5 |
| 平台能力（通知双端、更新、分享、图片压缩、PDF、HTML 预览） | 见 §4.5 | 6 | 10 |
| 测试与双端回归（移植 272 用例 + 组件测试 + 真机走查） | 现状 272 用例 | 6 | 10 |
| 打包与分发（Android CI、iOS 构建链与签名、首次装到自己手机） | 见 §7 | 3 | 5 |
| **合计** | | **64** | **103** |

- **全量等价**：约 **65–100 人日**；1 人全职约 **3–4.5 个月**；业余（每天 2 小时）约 **7–10 个月**。
- **MVP 切分**（Android 先行、5 页签 + 同步 + 主题默认皮肤、暂缓 PDF/HTML 预览、拖拽排序与 11 套皮肤全套）：可压缩到 **30–45 人日**，先跑起来再补。
- **对比**：在现架构上做多语言是 6–9 人日；Flutter 重写等于用 60–100 人日换「iOS 原生 + 更好的手感 + 双端本地通知 + 顺手做掉多语言」。

---

## 6. 风险清单与对策

| # | 风险 | 影响 | 对策 |
| --- | --- | --- | --- |
| 6.1 | **domain 双份维护**：TS 版（与 PC 同源）与 Dart 版并行后，复盘口径 / 农历 / 合并 / 文档移动等算法改动要在两处同步 | 两端统计结果不一致，同步互相踩 | 建立「按语言无关」的 **golden fixtures**：同一组输入（JSON）→ 期望输出（JSON），TS 与 Dart 各跑一遍；把 fixtures 当作契约，改动必须两边同时通过 |
| 6.2 | **主题还原度**：1,024 条变量声明（135 个唯一变量名）+ 11 套皮肤 + 液态玻璃，逐个手写不可行 | 工期爆炸、视觉走样 | 先写脚本把 `tokens.css` 转成 JSON/Dart 表；视觉走查用现有 24 张截图逐屏对照 |
| 6.3 | **Markdown 渲染器对齐**：2,329 行自定义规则（表格对齐、callout、脚注、任务清单、公式占位、emoji 短码） | 阅读体验回退、文档显示不一致 | 解析用 Dart `markdown` 包，渲染自建；用现有 `markdown` 相关测试输入做对照快照 |
| 6.4 | **PDF 中文**：CMap 不在默认包内 | 中文 PDF 变方块 | 把现有 `pdf-cmaps/` 打进 assets 或首启解压；用现有中文 PDF 真机验证 |
| 6.5 | **拖拽排序与跨目录移动**：Flutter 的 `ReorderableList` 不支持「行中间移入目录 / 上下 20% 插入」的落点模型 | 核心交互缺失或手感差 | 落点判定纯函数（`docDrag` 逻辑）先移植并单测，再用 `LongPressDraggable` / `DragTarget` + `Overlay` 实现幽灵与自动滚动（现有 70% 宽幽灵、84px 边缘滚动参数直接复用） |
| 6.6 | **JSON 落盘顺序与数值格式**：Dart `Map` 插入顺序可控，但 `double` 的 `1.0` 输出为 `1.0`（JS 为 `1`） | 分片内容语义相同但字节不同；若比较逻辑出错会导致「每次都判定有差异」而反复推送 | 比对沿用 `stableStringify` 的语义（键排序 + 值等价）；写盘前按 `types` 字段顺序构造 Map；fixtures 里放一份「读 PC 写出的分片 → 再写出 → 比较语义等价」的用例 |
| 6.7 | **iOS 构建链**：Windows 无法编译 iOS；签名 / 安装有门槛 | 「支持 iOS」的工期与持续成本被低估 | 见 §7，提前决定走哪条路 |
| 6.8 | **包名 / 签名 / 数据迁移**：覆盖安装换签名或换存储引擎，旧数据读不到 | 用户升级丢未同步的本地改动 | ① 用**新包名**（如 `cn.anchor.mobile.next`）并行安装，最稳；② 或保持 `cn.anchor.mobile` + 原 JKS 签名（可覆盖安装），但 Flutter 读不到 WebView 的 IndexedDB，首次启动需从远端仓库重新拉取，**升级前提醒先同步** |
| 6.9 | **体积**：Flutter + PDFium 后 APK 约 20–35 MB（现约 5.4 MB） | 下载与安装包变大 | 可接受；按 ABI 拆分（`--split-per-abi`）或只发 arm64 减半 |
| 6.10 | **输入法**：Flutter 在 Android 上的中文组合态历史上偶发问题 | 编辑 Markdown / 待办时重字、丢字 | 选型阶段在真机（至少 2 台 Android + 1 台 iOS）验证中文输入；必要时用 `TextEditingController` 的 composing 处理 |
| 6.11 | **后台同步**：iOS 后台任务配额有限 | 不能保证「回到后台也能同步」 | 与现 PWA 相同，依赖前台触发 + 回前台补拉；不承诺实时 |
| 6.12 | **范围蔓延**：已有 11 套主题、19 个浮层、30 个测试文件 | 无限拖期 | 按 FEATURES.md 的模块清单定「等价完成定义（DoD）」，每阶段可验收；用 [FLUTTER_CHECKLIST.md](./FLUTTER_CHECKLIST.md) 勾选 |

---

## 7. iOS 侧交付（「不考虑上架」也要面对的三件事）

1. **构建环境**：Windows 上只能构建 Android。要出 iOS 包，必须有一台 macOS（Xcode）或 macOS CI（GitHub Actions `macos-latest`，公开仓库每月 2,000 分钟免费）。
2. **签名与安装**（不经过 App Store 的常见路径）：

| 方式 | 成本 | 有效期 | 说明 |
| --- | --- | --- | --- |
| 免费 Apple ID + 自签（Xcode / AltStore / Sideloadly） | ¥0 | **7 天**，需重签（AltStore 需电脑端辅助） | 自用可行，长期麻烦；一个 Apple ID 最多 3 个自签应用 |
| Apple Developer Program（$99/年）+ ad-hoc 分发 | $99/年 | 1 年 | 需注册设备 UDID（最多 100 台）；最省心的「自用 + 给朋友」 |
| Apple Developer Program + TestFlight | $99/年 | 90 天 / 构建 | 不是上架 App Store，但需通过审核流程（内测审核宽松）；能自动更新 |
| 继续用 PWA（现有） | ¥0 | 永久 | iOS 上「添加到主屏幕」即可用；**没有本地通知**，但已有「今日摘要」 |

3. **升级路径**：iOS 没有自更新。Flutter 版 iOS 若走免费自签，每次过期都要重装；走 TestFlight 或 ad-hoc 才方便。**若你的 iPhone 只是偶尔用，PWA 仍是零成本最优解；Flutter 的 iOS 价值主要在本地通知与手感。**

---

## 8. 建议路线（分阶段，保留现有 PWA）

```mermaid
flowchart LR
    P0["阶段 0 · 技术验证<br/>1–3 人日"] --> P1["阶段 1 · Dart 核心<br/>domain + sync<br/>10–15 人日"]
    P1 --> P2["阶段 2 · UI 骨架<br/>5 页签 + 主题 + 同步<br/>15–20 人日"]
    P2 --> P3["阶段 3 · 功能补齐<br/>PDF / HTML / 拖拽 / 搜索 / 回收站 / 复盘<br/>15–25 人日"]
    P3 --> P4["阶段 4 · 双端打包<br/>Android 发布 + iOS 安装<br/>3–5 人日"]
```

| 阶段 | 内容 | 验收点 |
| --- | --- | --- |
| **0 技术验证**（先做，1–3 人日） | ① 脚本把 `tokens.css` 转 Dart 主题表并渲染出「待办页」配色样张；② `pdfrx` 打开现有中文 PDF + 指定 CMaps；③ `flutter_local_notifications` 在 Android 与 iOS 各弹一条；④ iOS 构建链跑通（GitHub macOS runner 产出未签名包 + 任一签名方式装上真机）；⑤ `dio` 直连 Gitee/GitHub/GitLab 读分支 | 5 项全部通过 → 继续；任一不过（尤其 iOS 构建链）→ 只做 Android 或维持 PWA |
| **1 Dart 核心** | `domain` 纯函数 + `markdown` 解析 + `sync` 全套；`dart test` 跑通 **golden fixtures**（由现有 272 个 TS 用例转写）与三家客户端的假 transport 测试 | 不写 UI，用 CLI/测试证明「同输入同输出」与「能读写三个数据源」 |
| **2 UI 骨架** | `go_router` + 5 页签 + 顶栏底栏 + 主题系统（默认皮肤 + 切换）+ 设置 + 同步抽屉 + 本地存储（drift）+ i18n（ARB） | Android 真机上完成：配置仓库 → 首轮拉取 → 待办增删改 → 推送回仓库 → PC 端可见 |
| **3 功能补齐** | 知识库拖拽/跨目录移动、文档阅读（含悬浮目录）、PDF、HTML、全局搜索、复盘 + 归档、回收站、今日摘要、本地提醒、图片附件、备份导入导出 | 对照 [FEATURES.md](./FEATURES.md) 的清单逐条勾选；UI 走查对照 `docs/images/` 截图 |
| **4 双端打包** | Android：新包名 / 原签名二选一 + CI 出 APK + 更新检查；iOS：签名方式决定后出包并装真机；两端真机回归 | 双端日常自用一周无阻断问题 |

**并行策略**：Flutter 代码放独立仓库（如 `anchor-flutter`）或独立分支，现有 `anchor-app` 继续维护到 Flutter 版通过阶段 3；**不要**先删 PWA、不要**长期**用 WebView 套 React 页做混合（短期可用来过渡个别页面，长期是双份维护）。

---

## 9. 备选方案对比

| 方案 | 增量成本 | iOS 能力 | 复用现有代码 | 主要问题 |
| --- | --- | --- | --- | --- |
| A. 维持现状（PWA + Capacitor Android） | 0 | PWA：无本地通知、后台受限 | — | iOS 体验一般；无提醒 |
| B. Capacitor 直接补 iOS 壳 | 2–4 人日 | 壳可用，但 Capacitor 在 iOS 上仍受 WKWebView 限制（本地通知需插件+能力评估；后台更受限） | 100% | 「补一个 iOS 壳」能解决安装体验和分享，解决不了通知与原生手感；需要 macOS 构建 |
| C. **React Native（Expo）** | 约 40–65 人日 | 原生通知、分享、双端 | **TS `domain` + `sync` 约 10,800 行可大比例复用**（JSX 逻辑与样式对象化仍需重写；CSS 变量 → 样式对象需脚本） | 主题 / Markdown 渲染（RN 没有 DOM，`markdownToHtml` 要换 `react-native-markdown-display` 或 WebView）；但比 Flutter 少写 1 万行逻辑 |
| D. **Flutter（本评估）** | 约 60–100 人日 | 原生通知、分享、双端；渲染一致、手感好 | 逻辑全部重写为 Dart | 成本最高，但长期是单一 Dart 代码库、UI 与逻辑语言统一、i18n / 主题体系天然 |
| E. Flutter + 复用 TS 逻辑（FFI/JS 引擎） | 比 D 少 10–15 人日，但引入 JS 运行时（约 10 MB+）与桥接复杂度 | 同 D | 部分 | 不推荐：桥接边界难维护，省下的工作量被运行时成本吃掉 |

> 如果「成本最低 + iOS 原生能力」优先，C（React Native）在复用的角度上比 Flutter 省很多；但如果你更看重**长期单一技术栈、交互一致性与 i18n 原生支持**，Flutter 是更干净的选择。两者都能达成目标，取决于你愿意投入多少。

---

## 10. 需要先决策的事项

| # | 决策 | 选项 | 建议 |
| --- | --- | --- | --- |
| 1 | 是否推进 Flutter 重写 | 现在做 / 以后 / 不做 | 先花 1–3 天做阶段 0 技术验证再定 |
| 2 | iOS 分发方式 | 免费自签 / $99 ad-hoc / TestFlight / 继续 PWA | 有 Mac 或愿付费 → ad-hoc；否则 iOS 继续 PWA |
| 3 | 仓库与并行策略 | 新仓库 / 新分支 / 原地重写 | **新仓库**（`anchor-flutter`），保留 `anchor-app` 到阶段 3 通过 |
| 4 | 包名与旧数据 | 新包名并行 / 原包名覆盖 | 新包名并行安装最稳；原包名需“先同步再升级”提示 |
| 5 | 本地数据库 | drift（SQLite）/ 文件缓存 / Isar/Hive | **drift**：类型安全、迁移可控、与「文档缓存 + blob 文件」搭配自然 |
| 6 | 主题来源 | 脚本转 CSS 变量 / 手工重定 token | 脚本转换 + 生成 Dart 常量，保留 `tokens.css` 为唯一事实来源 |
| 7 | 多语言 | 在 Flutter 第一天做 ARB / 之后补 | **第一天做**，并同时定：归档目录固定 `复盘/`、changelog 双语、英文隐藏农历 |
| 8 | `domain` 双份维护 | 接受并加 golden fixtures / 试图共享 | 接受；golden fixtures 必须建（否则迟早漂移） |
| 9 | PDF 库 | pdfrx / pdfx / syncfusion | 先用 pdfrx 做阶段 0 验证 |
| 10 | MVP 范围 | 全量等价 / 先 Android 核心 5 页签 | 先 MVP，再补 PDF/HTML/11 套皮肤全套 |

---

## 11. 不建议的做法

- **先删 PWA 再重写**：期间没有任何可用版本，风险全落在你身上。
- **在没有 golden fixtures 的情况下并行维护两套 `domain`**：统计口径与合并规则的漂移会以「同步冲突」「复盘数字对不上」的形式出现，很难排查。
- **把 Flutter 版做成「WebView 套现有网页」**：短期最省，但等于同时维护两套技术栈，且 iOS 本地通知、手感的目标全部落空。
- **忽略 iOS 构建链就开工 UI**：UI 写了 3 个月才发现签不了名 / 装不上机，返工成本高。先验证。
- **试图让「多语言」在 Flutter 里延后**：ARB 从第一天做几乎零边际成本；等到界面写完再补，就是第二个 696 条回填工程。

---

*评估日期：2026-12-24 · 基线版本：v1.5.0 · 如需按本评估推进，见 [FLUTTER_CHECKLIST.md](./FLUTTER_CHECKLIST.md) 的逐步任务清单。*
