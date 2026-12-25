# Flutter 重构迁移清单（Checklist）

> 配合 [FLUTTER_MIGRATION.md](./FLUTTER_MIGRATION.md) 使用；逐项勾选，作为「等价完成」的验收依据。
> 基线：v1.5.0，功能条目见 [FEATURES.md](./FEATURES.md)；文档索引见 [docs/README.md](./README.md)。
> **状态：评估配套存档，未启动**（Flutter 重构决策未通过，本清单仅作为工作量与验收口径的留档）。

---

## 阶段 0 · 技术验证（1–3 人日，先做这个再决定是否全面启动）

- [ ] 新建 Flutter 工程（Android + iOS），跑通 `flutter run` 到 Android 真机
- [ ] **主题 token 转换**：脚本读取 `src/styles/tokens.css` → 生成 JSON / Dart `AnchorTokens` 常量表；渲染一个待办页配色样张，与 `docs/images/screen-tasks-dark.png` 对照
- [ ] **PDF 中文**：`pdfrx` 打开现有中文 PDF，指定 `pdf-cmaps` 目录；验证无方块 / 可滚动 / 内存可控
- [ ] **本地通知**：`flutter_local_notifications` 在 Android（13+ 权限）与 iOS（权限申请）各弹一条定时通知
- [ ] **iOS 构建链**：GitHub Actions `macos-latest` 产出未签名 / 自签 `.ipa`，用选定方式装到真机（记录耗时与签名方式）
- [ ] **直连三家**：`dio` 直连 Gitee / GitHub / GitLab 读 branch + tree（各用自己的测试令牌），确认 Gitee 无须代理
- [ ] 记录结论：5 项是否全部通过；不通过项的替代方案

**通过标准**：全部 7 项完成，且 iOS 构建链能在 30 分钟内从零复现一次。

---

## 阶段 1 · Dart 核心（10–15 人日，无 UI）

### 1.1 领域层（对照 `src/domain/`）

- [ ] `types.dart`：WorkspaceData / Task / Project / Note / DocEntry / Attachment / UiPrefs / SyncConfig（字段名与顺序与 TS 对齐）
- [ ] `merge.dart`：`mergeWorkspaces` LWW、`normalizeTask`、墓碑 3 天
- [ ] `date.dart` / `semver.dart` / `time`：日期口径、`formatClock` / `humanDate` / `weekdayLabel` 双语
- [ ] `lunar.dart`：农历短标（含闰月、节气）
- [ ] `schedule.dart`：月历 / 周历区间与跨天交集
- [ ] `review.dart` / `reviewArchive.dart`：5 颗粒度统计、`generateReviewMarkdown`、归档计划
- [ ] `search.dart`：`searchWorkspace` + `searchDocs`
- [ ] `docs.dart`：路径工具、`buildDocTree`、`docOrder` 重排、模板变量、相对链接
- [ ] `docMove.dart` / `docRoots.dart`：跨目录移动 + 链接重写
- [ ] `docDrag.dart`：落点判定（20% / 60% / 50%、跨目录文件规则）
- [ ] `docSync.dart`：冲突副本命名、脏文档规则
- [ ] `markdown.dart`：解析（表格对齐 / callout / 脚注 / 任务清单 / 公式占位 / emoji 短码 / frontmatter / TOC / 字数统计）
- [ ] `poeticThemes.dart`：11 套皮肤元数据 + 导出色板 + 极性回落
- [ ] `reminders.dart`：排期（默认 09:00、30 天窗口、FNV-1a 31 位 id）
- [ ] `digest.dart` / `taskContent.dart` / `stickies.dart` / `projectColor.dart` / `imageCompress` 规则
- [ ] `changelog.dart`：离线更新日志（含多语言决策）

### 1.2 同步层（对照 `src/sync/`）

- [ ] `remote.dart`：`RemoteClient` 接口 8 方法 + 编解码 + 路径编码 + `mapRemoteHttpError`
- [ ] `repoPath.dart`：按数据源归一化 / 解析（GitLab 多级）
- [ ] `gitee.dart`：Bearer / access_token、contents、tree
- [ ] `github.dart`：≤1MB contents，>1MB Git Data API（ref→commit→blob→tree→commit→PATCH ref，冲突重试 3 次）、`truncated` 处理、限流识别
- [ ] `gitlab.dart`：整段编码、树分页、`blob_id` 校验 + `last_commit_id` 乐观锁、回查
- [ ] `engine.dart`：Pull → Merge → Push、`stableStringify` 语义比较、`MAX_PUSH_ATTEMPTS`、文档逐篇推送
- [ ] `manager.dart`：回前台 / 联网触发、5 分钟间隔、2.5 秒去抖推送
- [ ] **golden fixtures**：由现有 272 个 TS 用例转写等价输入/输出；加上「读 PC 写出的分片 → 再写出 → 语义等价」用例

**通过标准**：`dart test` 全绿；三家客户端用假 transport 覆盖认证头、大文件四步调用、分页、冲突重试。

---

## 阶段 2 · UI 骨架（15–20 人日）

- [ ] 工程：`go_router` 导航、`riverpod` 状态、`drift` 数据库（kv / docs / assets / docBlobs 对应表与文件缓存）、`shared_preferences`、`flutter_localizations` + ARB
- [ ] 外壳：顶栏（搜索 / 同步状态 / 设置）、底部 5 页签滑块导航、跨午夜刷新、前后台/联网触发
- [ ] 主题系统：`ThemeExtension<AnchorTokens>` + 皮肤切换 + 强调色 + 4 档字号；11 套皮肤接入
- [ ] 同步抽屉：数据源三选一、仓库/分支/令牌、自动保存、测试连接、立即同步、危险操作
- [ ] 待办列表与编辑抽屉：6 段筛选、项目药丸、任务行、FAB、优先级、项目内联新建、截止日期、图片附件
- [ ] 随手记：搜索 + 标签、按日分组、转待办、编辑抽屉
- [ ] 设置主列表 + 二级页（主题 / 字体 / 关于 / 更新日志；回收站、存储空间、备份后续补）
- [ ] Toast + ConfirmDialog + 通用底部抽屉（安全区、遮罩、关闭手势）
- [ ] **真机联调**：配置仓库 → 首轮拉取 → 增删改 → 推送 → PC 端可见

---

## 阶段 3 · 功能补齐（15–25 人日）

- [ ] 知识库目录树：展开/收起 + 展开全部 + 筛选 + 收藏置顶
- [ ] 新建文档 / 目录、重命名、创建副本、复制引用链接、删除（并发 3 路 + `pendingDeletes`）
- [ ] **拖拽排序与跨目录移动**：长按 300ms、幽灵 70% 宽靠右、20/60/50 落点、插入线、自动滚动（84px / 4–28px·帧）、悬停展开、移动遮罩
- [ ] 「移动到…」面板（`MoveToSheet`）
- [ ] 文档阅读抽屉：Markdown 渲染 + 代码高亮 + 悬浮目录 + 字数/路径 + 源码编辑 + 冲突副本提示
- [ ] PDF 预览（`pdfrx`，连续滚动 / 页码 / 缩放 / 旋转 / CMaps）
- [ ] HTML 只读预览（`flutter_widget_from_html_core`，不执行脚本）
- [ ] 全局搜索（任务 / 项目 / 随手记 / 文档，最近搜索 8 条）
- [ ] 日程页：月/周切换、农历短标、任务圆点、选中日列表、未排期池、排入新任务
- [ ] 复盘页：颗粒度、周期翻页、指标仪表、热力日历（默认单行 + 展开）、精力分布、明细清单、风险卡、复制 Markdown、归档
- [ ] 待办页其余：状态看板、项目看板、今日罗盘、顺延逾期、快速改期
- [ ] 回收站（恢复 / 彻底删除 / 清空）、今日摘要、备份导出与导入
- [ ] 本地提醒双端（排期 + 全量重排 + 权限引导）
- [ ] Android 更新检查 + 更新提示条
- [ ] 分享（`share_plus`，iOS 分享面板）
- [ ] 多语言：ARB 全量（zh / en）、设置页语言切换、`document lang` 等价（`Locale`），处理归档目录 / changelog / 农历三个决策

---

## 阶段 4 · 双端打包与回归（3–5 人日）

- [ ] 包名与签名决策落定（新包名并行 / 原包名覆盖 + 升级提示）
- [ ] Android：CI 出 APK / AAB（`--split-per-abi` 评估）、版本号注入、看板与更新链接
- [ ] iOS：签名方式落定（免费自签 / ad-hoc / TestFlight），出包并装真机
- [ ] 双端回归：5 页签 × 主流程 + 同步三数据源 + 通知 + PDF 中文 + 输入法中文 + 深浅色与皮肤
- [ ] 与 PC 端互通回归：手机写 → PC 读；PC 写 → 手机读；同一文档两端同改 → 冲突副本
- [ ] 对照 `docs/images/` 截屏做视觉走查（允许合理偏差，记录差异）
- [ ] 旧版 PWA 去留决定（保留 / 下线 / 并行一段时间）

---

## 验收 DoD（与 FEATURES.md 对齐）

- [ ] 功能清单 §1–§13 中标记「已实现」的条目在 Flutter 版全部可用（或明确记录为「本版不做」）
- [ ] golden fixtures 在 TS 与 Dart 两侧同时通过
- [ ] 三家数据源均能完成「测试连接 → 首轮同步 → 写回仓库」
- [ ] Android 与 iOS 各至少一台真机日常自用一周无阻断
- [ ] 中英文切换后主流程可用，无硬编码中文漏网（脚本扫描 Dart 源码中的 CJK 文案）

---

## 附：非功能对照速查

| 现有（Web） | Flutter 对应 |
| --- | --- |
| IndexedDB（`idb`） | `drift`（SQLite）+ 应用目录文件缓存 |
| localStorage | `shared_preferences` / SQLite |
| Cache Storage（cmaps） | assets 或首启解压到应用目录 |
| `vite-plugin-pwa` | 原生离线，无需 SW |
| `/api/gitee` 代理 | 不需要（`dio` 直连） |
| `<iframe sandbox>` | `flutter_widget_from_html_core` |
| `navigator.share` | `share_plus` |
| Canvas 图片压缩 | `flutter_image_compress` |
| `@capacitor/local-notifications` | `flutter_local_notifications` + `timezone` |
| Capacitor Browser | `url_launcher` |
| `lucide-react` | `lucide_icons` |
| `pdfjs-dist` | `pdfrx`（PDFium） |
| `lowlight` / `highlight.js` | `highlight` / `flutter_highlight` |
