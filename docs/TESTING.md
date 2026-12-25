# 测试与质量（TESTING）

> 基线：v1.8.0。实测：`npx vitest run` → **33 个测试文件 / 298 个用例全部通过**（约 12 秒）；`npx tsc --noEmit` 通过。
> 配套：[DEVELOPMENT.md](./DEVELOPMENT.md)（开发约定）、[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §9（同步单测索引）、[DEPLOYMENT.md](./DEPLOYMENT.md) §9（排错表）。

---

## 1. 怎么跑

```bash
cd anchor-app
npm run test          # vitest run（单次）
npm run test:watch    # 监听
npm run typecheck     # tsc --noEmit（类型即第一道测试）
npm run build         # tsc --noEmit && vite build（构建期校验：SW 生成、cmaps 拷贝、分包）
```

单跑某个文件 / 某个用例：

```bash
npx vitest run src/sync/__tests__/engine.test.ts
npx vitest run -t "冲突"            # 按用例名过滤
```

### 1.1 测试环境（`vitest.config.ts`）

- `environment: 'node'`（默认，不需要 jsdom）；`include: ['src/**/*.test.ts']`。
- 别名 `@` → `src`（与 `vite.config.ts` 一致）。
- **没有** `setupFiles`。需要 IndexedDB 的测试在文件第一行自己 `import 'fake-indexeddb/auto'`（当前 `store/__tests__/workbench.test.ts` 与 `storage/__tests__/cacheStats.test.ts` 两处）。
- `fake-indexeddb` 6.2.9 在 devDependencies 中；不需要浏览器环境，测试都靠**手写桩**（假 `HttpTransport`、假 DOM 根节点、内存 Map）而非真实网络或真实 IndexedDB 之外的 API。

---

## 2. 用例分布（33 文件 / 298 例）

### 2.1 领域层（`src/domain/__tests__/`，22 文件 156 例）

| 文件 | 用例 | 覆盖要点 |
| --- | ---: | --- |
| `docMove.test.ts` | 26 | 相对链接解析/编码/重写（`percentDecodeUtf8`、`encodeMdLinkSegment`、`splitMdLinkTargetAndTitle`、`rewriteMdLinksInContent`、`rewriteAttachmentRelativeDepth`、`shouldInspectDocForLinkRewrite`、`isLinkTargetAffected`）、HTML/HTM 受管文档链接目标、附件相对层级 |
| `markdownImageHtml.test.ts` | 11 | `scanMarkdownImageAt` / `extractMarkdownImageTargets`（括号与尖括号路径、嵌套 alt、代码块排除、`javascript:` 阻断）、安全 HTML 块解析（`matchHtmlBlockHeading` / `<p align>` / `<div>` / `<center>`）、`wrapCodeHtmlIntoLines` 按逻辑行包裹、`extractToc` 与文内 `[TOC]` 收录 HTML 标题 |
| `knowledgeGraph.test.ts` | 7 | 知识星球建图：文档引用解析、节点/边生成与力导向布局初值 |
| `imageCompress.test.ts` | 8 | 图片压缩与格式回退（含 `.bmp` / `.avif` 场景） |
| `docs.test.ts` | 17 | 受管文档类型判定、`joinDocRelPath` / 路径规范化、新建/重命名/副本的命名辅助、目录节点合成 |
| `docSync.test.ts` | 9 | `buildConflictCopyRelPath`（命名、重名顺延、上限）、`buildAttachmentFileName`、`isManageableDocPath`、`resolveDocAssetRelPath`、空目录占位 `.keep` |
| `docRoots.test.ts` | 8 | PC 外部挂载目录相关的纯函数（移动端主流程未启用，保留同源测试） |
| `docDrag.test.ts` | 7 | `resolveDropZone`：上下 20% 插入 / 中间 60% 移入 / 顶部底部判定 |
| `search.test.ts` | 7 | `searchWorkspace` / `searchDocs`：标题、路径、已缓存正文命中与排序 |
| `reminders.test.ts` | 6 | `reminderTimestamp`、`reminderIdForTask`（FNV-1a）、`buildReminderPlans`（窗口 30 天、默认 9 点） |
| `reviewArchive.test.ts` | 6 | `planReviewArchive`：归档目标解析（日/周/月/年/自定义）、重名与落点 |
| `stickies.test.ts` | 6 | 便签合并与移动端「永不写回」的纯函数规则 |
| `date.test.ts` | 5 | `todayStr`、`shiftDate`、跨月/跨年、周起始 |
| `merge.test.ts` | 5 | `mergeEntityArrays`（LWW、相等取本地）、`pruneExpiredTombstones`（3 天）、`mergeMeta`（`lastOpenDate/lastExportAt/hasSample/docOrder`）、`normalizeWorkspace` |
| `poeticThemes.test.ts` | 5 | 深浅三态优先级（显式优先、系统跟随、固定皮肤回落 `nautical`）、`applyPoeticAppearanceToRoot` 写根节点属性 |
| `schedule.test.ts` | 4 | 日程布局与日期辅助 |
| `taskContent.test.ts` | 4 | 任务正文单一来源辅助（标题/正文拆分、备注合并） |
| `changelog.test.ts` | 3 | 更新日志按版本查找、当前版本条目 |
| `digest.test.ts` | 3 | `buildDailyDigest` 今日摘要汇总 |
| `lunar.test.ts` | 2 | 农历转换辅助 |
| `review.test.ts` | 2 | 个人周复盘统计 |
| `updater.test.ts` | 5 | GitHub Release 解析（`parseReleasePayload`）、提示判定（`shouldShowUpdatePrompt`）、`isNewerVersion` |

> `updater.test.ts` 归属 `domain` 目录但被测对象是 `services/updater.ts` 中的纯函数（与 `semver.ts` 同测）。

### 2.2 工具库（`src/lib/__tests__/`，3 文件 17 例）

| 文件 | 用例 | 覆盖要点 |
| --- | ---: | --- |
| `share.test.ts` | 9 | `isIOSDevice`、`getShareUrl`、`shareAppLink`、`shareText`（Web Share 可用/回退） |
| `backup.test.ts` | 6 | `buildBackupPayload` / `parseBackupText` / `downloadTextFile`：格式标识与版本校验、非法输入拒绝、默认偏好合并 |
| `runtimeCache.test.ts` | 2 | `formatBytes`；无 Cache Storage 环境的降级 |

### 2.3 存储（`src/storage/__tests__/`，1 文件 4 例）

| 文件 | 用例 | 覆盖要点 |
| --- | ---: | --- |
| `cacheStats.test.ts` | 4 | `getCacheStats` 分区字节估算（`docs` 用 UTF-8 字节、`docBlobs`/`assets`/`runtime`）、`dirtyCount`、分区清理不清脏文档 |

### 2.4 状态（`src/store/__tests__/`，1 文件 34 例）

| 文件 | 用例 | 覆盖要点 |
| --- | ---: | --- |
| `workbench.test.ts` | 34 | ① 待办与知识库顺序动作（置顶/排序）；② `deleteDocEntry`（同步中拒绝、索引无、未配置、缺基线、目录删除收集 `.keep` 与资源、404 忽略、失败入 `pendingDeletes`、不入回收站）；③ 打开文档补校验 `pendingLinkCheck`；④ 偏好 v1→v2 迁移（海月潮生/黄铜 → 满船星河/航标绿，用户改过的保留）；⑤ 同步状态默认值；⑥ 同步配置 localStorage 镜像兜底；⑦ 知识库新建/重命名/副本/收藏/引用链接；⑧ 回收站（恢复 / 彻底删除 / 清空） |

> 该文件用 `vi.hoisted` 构造假 Gitee 传输层并 `vi.mock`，所以 store 的远端动作可以在 Node 里完整跑通（不触网、不依赖真实 IndexedDB）。

### 2.5 同步（`src/sync/__tests__/`，6 文件 87 例）

| 文件 | 用例 | 覆盖要点 |
| --- | ---: | --- |
| `engine.test.ts` | 27 | `runSync` 双向合并（拉取/推送/无变化不写）、`serializeShard`、`formatCommitMessage`、`buildDocsIndexFromTree`、冲突整轮重试（409/422）、`shouldCreateMissing`、`syncDirtyDocs` 四情形、冲突副本、`pendingDeletes` 补删、`testConnection` |
| `gitlab.test.ts` | 16 | 路径整段编码、文件树分页（`per_page=100`）、读写与乐观锁（`last_commit_id`）、400 冲突关键词 |
| `github.test.ts` | 13 | 认证头、Contents 读写、>1MB 走 Git Data API、错误映射（403 限流）、工厂分派 |
| `remote.test.ts` | 13 | 工厂按 provider 创建客户端、`mapRemoteHttpError` 全分支、`extractRemoteMessage`、Base64 编解码、`encodeRepoFilePath` |
| `transport.test.ts` | 11 | `createTransport` 按数据源分流、`DirectTransport`（URL/头/响应头小写）、`ProxyTransport`（同源 `/api/gitee`） |
| `repoPath.test.ts` | 7 | `normalizeRepoPath`（仅剥自家域名）、`parseRepoPath`（段数与字符集；GitLab 多段 `owner` 归并） |

---

## 3. 测试覆盖边界

### 3.1 已覆盖（有单测保障）

- 所有领域纯函数（合并、冲突、链接改写、路径命名、主题解析、提醒计算、复盘归档、检索、摘要、版本比较）；
- 同步引擎核心路径（三家客户端 + 引擎 + 传输 + 路径解析 + 错误映射）；
- store 的远端危险动作（知识库新建/重命名/副本/删除/收藏）与偏好迁移、配置镜像回退、回收站；
- 备份格式与恢复校验、缓存统计与清理。

### 3.2 未覆盖（靠人工 / 类型 / 构建保障）

| 范围 | 原因 | 替代保障 |
| --- | --- | --- |
| React 组件渲染与交互（`tabs/*`、`components/*`） | 无 jsdom / Testing Library 依赖，`environment: node` | 类型检查 + 构建 + 手工验收清单（§4） |
| 端到端（浏览器自动化 / 真机） | 仓库未引入 Playwright / Detox | 手工验收 + CI 构建成功 + 线下真机回归 |
| Service Worker 注册与离线缓存 | 需真实浏览器 | `npm run build` 产物核对（`dist/sw.js` 预缓存 41 条、4.4 MB）+ 手工断开网络验证 |
| `index.html` 首帧脚本与诊断页 | 内联 ES5，不在 `src/**` 匹配范围 | 旧内核手工验证（§4.6）+ 代码审查 |
| 真实 Gitee / GitHub / GitLab 联调 | 需真实令牌与仓库 | 「测试连接」+ 手工双端同步演练（§4.3 / §4.4） |
| 原生能力（本地通知、CapacitorHttp、浏览器打开外链） | 需 Android 真机 / 模拟器 | 手工验收（§4.5） |
| 代理安全（`server.mjs` 与边缘函数） | 无自动化测试 | 代码审查 + 手工 `curl` 校验（[DEPLOYMENT.md](./DEPLOYMENT.md) §5 自检命令） |

> 如果后续要补组件测试：加 `jsdom` + `@testing-library/react` 时，把 `vitest.config.ts` 的 `environment` 改成按文件覆盖（`// @vitest-environment jsdom` 文件头注释）而不是全局切换，避免现有 30 个 Node 测试变慢。

---

## 4. 手工验收清单（发版前 / 改动后按需）

### 4.1 PWA 基础（iOS Safari + Android Chrome 各一遍）

- [ ] 打开线上地址（带 `sharecode`），首屏无白屏、无闪白，顶栏与底栏样式正常；
- [ ] 添加到主屏幕后再次打开（iOS 从主屏图标启动地址为 `/`）能正常进入，图标不是「锚」字占位；
- [ ] 飞行模式下重开可进入，已加载过的页面可浏览（Service Worker 预缓存生效）；
- [ ] 五个页签切换流畅；新建/编辑/删除待办、随手记、知识库文档后刷新数据仍在；
- [ ] 全局搜索能搜到任务、随手记与已缓存正文的知识库文档；
- [ ] 设置页：主题三态、11 套皮肤、5 档强调色、4 档字号逐一切换，退出重进保持；状态栏底色随主题变化。

### 4.2 同步配置与「测试连接」

- [ ] Gitee / GitHub / GitLab 三选一，分别粘贴仓库地址（含 `https://…` 完整地址与 `owner/repo` 两种写法），能自动归一化并保存；
- [ ] 令牌填错 / 无权限 → 测试连接给出可读错误（认证失败 / 资源不存在 / 限流），不是白屏或英文堆栈；
- [ ] GitHub 仓库路径错误、GitLab 多级分组路径 `group/sub/repo` 均能正确解析；
- [ ] 修改分支名后同步生效；清浏览器数据后同步配置从 localStorage 镜像回填（免重配令牌）。

### 4.3 同步演练（建议用一个测试仓库）

- [ ] 首次同步：远端已有 `tasks.json` 等分片 → 拉取合并到本地，页面数据更新；远端无分片 → 本地数据推送生成四个分片（`tasks/projects/notes/meta`，2 空格缩进 + 末尾换行）；
- [ ] 双端编辑同一待办：PC 改标题、手机改状态 → 同步后按 `updatedAt` 取较新者，日期更早的不会覆盖较新的；
- [ ] 自动拉取：启动/回到前台 5 分钟内不重复拉取；切后台再回来触发 `visibilitychange` 自动拉取（已配置且开启自动拉取）；
- [ ] 自动推送：开启后改一条待办，约 2.5 秒后远端出现新提交（提交信息 `sync(anchor-mobile): YYYY-MM-DD HH:mm`）；
- [ ] 离线时修改 → 顶栏状态点为离线 → 恢复网络后自动拉取并按策略推送；
- [ ] 知识库文档：点开才拉正文；编辑后只推送该篇（不触碰其他文档）；PDF / HTML 仅只读预览；
- [ ] 冲突副本：同一文档双端同时改 → 同步后出现 `<名>.conflict-YYYYMMDD-HHMMSS.md`，主文档保留本地改动并提示；
- [ ] 移动 / 重命名文档或目录：远端旧路径被删、新路径存在，旧路径下资源（图片附件）随之迁移，文档内相对链接被改写；
- [ ] 删除文档 / 目录：远端对应文件被删（含 `.keep` 与资源），本地不入回收站；远端 404 视为已删；失败项下次同步补删；
- [ ] 新建空目录：远端生成 `docs/<目录>/.keep` 占位；
- [ ] 上传图片：超过 15MB 被拒、SVG 被拒、压缩后写入 `attachments/att-…`；移除附件引用后远端文件保留；
- [ ] PC 端打开手机提交后的仓库：数据与手机一致，`stickies.json` 未被修改。

### 4.4 回收站与摘要（v1.4.0 能力）

- [ ] 删除待办 / 随手记进入回收站，可恢复；彻底删除 / 清空回收站需确认；
- [ ] 每日摘要首次出现一次（`anchor_digest_shown_v1`），同日不重复；
- [ ] 跨午夜刷新：应用保持打开跨过 0 点，日期相关视图自动刷新。

### 4.5 Android 原生壳（APK）

- [ ] 覆盖安装（同签名）成功，数据不丢；卸载重装（换签名模拟）后数据为空（属预期）；
- [ ] 首次启动请求通知权限；开启后到期待办在设定时间弹本地通知（默认 9 点，窗口 30 天内）；
- [ ] 原生壳内同步走直连（Gitee 用 CapacitorHttp，GitHub / GitLab 走 DirectTransport），不依赖代理；
- [ ] 「关于锚点」检查更新：有新 Release 时出现更新提示条，可跳转下载页；
- [ ] 旧内核 / 高版本 WebView 差异：WebView 过旧时显示诊断页而非白屏；诊断信息可复制。

### 4.6 升级与数据安全

- [ ] v1.4.x / v1.5.0 升级后：旧默认皮肤（海月潮生/黄铜）自动迁移为满船星河/航标绿，用户改过的保留；字号、语言不丢；
- [ ] 「清除本地令牌与全部本地数据」二次确认后只清本机（IndexedDB + 两个 localStorage 键），远端仓库与 PC 数据不变；
- [ ] 导入备份：合法备份恢复工作区、合并默认偏好、不清 `syncState`、四片标脏；非法 JSON / 版本不符被拒绝并提示。

---

## 5. 写测试的约定

- 测试文件与被测模块同目录的 `__tests__/`，命名 `<模块>.test.ts`；`describe` 用中文或「模块 + 主题」。
- 纯函数测试不 stub 全局；涉及 IndexedDB 的在文件第一行 `import 'fake-indexeddb/auto'`，并用 `beforeEach` 清库（参考 `workbench.test.ts`）。
- 涉及网络的**不要 `vi.mock('fetch')` 后断言调用细节**——统一实现 `HttpTransport` 接口做内存假仓库（参考 `engine.test.ts` 的 `FakeGitee`、`workbench.test.ts` 的 `fakeGitee`），这样还能顺带验证 URL、查询参数、请求体与乐观锁 sha。
- 时间相关：传入固定时间戳参数（`reminders.ts` 的 `now`、冲突命名的 `new Date(...)`），不要依赖真实当前时间。
- 新增用例后更新本文 §2 的分布表与 `README.md` 第九节、[docs/README.md](./README.md) 基线统计。
