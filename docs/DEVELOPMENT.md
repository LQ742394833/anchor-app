# 开发指南（DEVELOPMENT）

> 基线：v1.5.0。面向要动手改代码的人：环境怎么装、脚本干什么、代码写在哪一层、常见改动按什么路径落。
> 配套：[ARCHITECTURE.md](./ARCHITECTURE.md)（分层与目录）、[DATA-MODEL.md](./DATA-MODEL.md)（数据契约）、[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)（同步协议）、[TESTING.md](./TESTING.md)（测试）、[THEMING.md](./THEMING.md)（主题）。
> 文档索引见 [docs/README.md](./README.md)。

---

## 1. 环境

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | **22.x**（实测 `v22.23.4`） | CI 使用 Node 22；本地最低可按 20 跑，但以 22 为准 |
| npm | 10.x（实测 `10.9.9`） | 仓库带 `package-lock.json`，一律用 `npm ci` 安装 |
| JDK | 21（仅打 Android 包需要） | CI 用 `temurin 21`；`android/variables.gradle` 与 Gradle 配置按 21 对齐 |
| Android SDK | `platforms/android-35`、`build-tools;35.0.0`（仅打 Android 包需要） | 编译/目标 SDK 35，最低 23 |
| 浏览器 | 现代 Chromium / WebKit 内核 | 旧内核兜底见 [THEMING.md](./THEMING.md) §9 |

```bash
cd anchor-app
npm ci                 # 按 lock 文件安装，不要用 npm install 改 lock
npm run dev            # 本地开发（Vite :5173，/api/gitee 已代理到 https://gitee.com/api/v5）
npm run typecheck      # tsc --noEmit
npm run test           # vitest run
npm run build          # tsc --noEmit && vite build → dist/
npm run start          # node server.mjs，托管 dist + /api/gitee 转发（默认 :3000）
```

> 本地联调同步时：`npm run dev` 只代理 Gitee；GitHub / GitLab 走浏览器直连官方 API（官方支持 CORS），无需代理。开发环境若要用到 PWA 离线能力，请用 `npm run build && npm run start`（Service Worker 只在构建产物中注册，`dev` 下由 `vite-plugin-pwa` 的 devOptions 关闭）。

---

## 2. 脚本清单（`package.json`）

| 脚本 | 命令 | 用途 |
| --- | --- | --- |
| `start` | `node server.mjs` | 生产托管入口：静态 `dist/` + `/api/gitee/*` 转发（读 `PORT` / `HOST`，默认 3000 / 0.0.0.0） |
| `dev` | `vite` | 开发服务器（:5173，host 0.0.0.0，代理 `/api/gitee`） |
| `build` | `tsc --noEmit && vite build` | 类型检查 + 生产构建（含 PWA SW、pdf-cmaps 复制、版本注入） |
| `preview` | `vite preview` | 仅预览构建产物（无 `/api/gitee` 转发，联调请用 `start`） |
| `test` | `vitest run` | 单次跑全部单测（30 文件 272 例） |
| `test:watch` | `vitest` | 监听模式 |
| `typecheck` | `tsc --noEmit` | 只做类型检查 |
| `cap:sync` | `npm run build && cap sync android` | 构建并把 `dist/` 与插件同步到 `android/` |
| `cap:copy` | `npm run build && cap copy android` | 只拷 Web 产物，不同步原生插件 |
| `android:build` | `npm run build && cap sync android && cd android && ./gradlew assembleDebug` | 本地出调试 APK（`android/app/build/outputs/apk/debug/`） |

**构建期环境变量**（`vite.config.ts` `define`）：

| 变量 | 作用 | 缺省 |
| --- | --- | --- |
| `VITE_APP_VERSION` | 注入 `import.meta.env.VITE_APP_VERSION`（关于页、更新检查） | `package.json` 的 `version` |
| `VITE_APP_VERSION_CODE` | 注入 Android versionCode（更新检查比较用） | `'0'` |
| `VITE_BASE_PATH` | `base` 路径（子路径部署时用） | `'/'` |
| `PORT` / `HOST` | 仅 `server.mjs` 读取 | `3000` / `0.0.0.0` |

> 版本号三处同步见 [RELEASE.md](./RELEASE.md) §2。

---

## 3. 代码约定

### 3.1 编译与类型（`tsconfig.json`）

- `strict: true`、`noUnusedLocals: true`、`noUnusedParameters: true`、`noFallthroughCasesInSwitch: true`、`isolatedModules: true`、`moduleDetection: force`、`allowImportingTsExtensions: true`、`noEmit: true`。
- `target/lib: ES2022`，`jsx: react-jsx`，`moduleResolution: bundler`；`types: ["vite/client", "vite-plugin-pwa/client"]`。
- 路径别名 **`@/*` → `src/*`**：`vite.config.ts` 与 `vitest.config.ts` 都做了映射，**新代码统一用 `@/…` 导入**（部分旧文件仍用相对路径，改动时可顺手统一，不强制）。
- 没有 ESLint / Prettier 配置，风格以既有文件为准：2 空格缩进、单引号、分号、尾逗号、函数式组件 + 内联 style（Tailwind 类名只用于布局/工具类，颜色一律走 CSS 变量）。
- `vite-env.d.ts` 只保留 Vite 类型声明；别把运行时类型塞进 `declare`。

### 3.2 模块边界（谁该做、谁不该做）

| 层 | 目录 | 允许 | 禁止 |
| --- | --- | --- | --- |
| 外壳 | `App.tsx`、`main.tsx`、`index.html` | 启动时序、全局浮层状态、事件监听（online/offline、visibilitychange、跨午夜、`?shortcut=`） | 写业务 CRUD（走 store） |
| 界面 | `tabs/`、`components/` | 读 store、调 store 动作、局部 UI 状态、纯渲染计算 | 直接 `fetch` 网络、直接读写 IndexedDB / localStorage、自己实现合并逻辑 |
| 状态 | `store/workbench.ts` | 工作区 CRUD、`persist`、调用 `domain` 纯函数与 `sync` 引擎、Toast、自动推送去抖 | 在 store 里塞纯算法（抽到 `domain`） |
| 领域 | `domain/*.ts` | **纯函数**：输入 → 输出，可单测 | 访问 `window` / `document` / `fetch` / IndexedDB / store（`index.html` 首帧与 `lib/theme.ts` 除外，主题需写 DOM） |
| 同步 | `sync/*` | `RemoteClient` 接口、三家实现、引擎、传输、自动触发 | 依赖 React / store（`engine` 只依赖注入的 `storage` 适配器） |
| 存储 | `storage/db.ts` | IndexedDB / localStorage 读写、偏好迁移、缓存统计 | 业务规则判断 |
| 服务 | `services/*` | `updater`（更新检查）、`codeHighlight`（高亮）、`reminders`（原生通知排期） | 直接改 store 数据（由 store 调用） |
| 工具 | `lib/*` | 备份、分享、剪贴板、运行时缓存、时间、主题挂载 | — |

> 一条硬约束：**领域层保持纯函数**。凡是带时间、随机、I/O 的，把依赖作为参数传入（参考 `reminders.ts` 接受 `now`、`merge.ts` 接受远端/本地值、`docSync.ts` 的冲突命名接受时间戳）。

### 3.3 命名与注释

- 中文注释是常态：复杂规则、与 PC 端对齐的取舍、历史原因都写在文件头或函数前（参考 `sync/engine.ts`、`store/workbench.ts`、`index.html`）。
- 常量：`SCREAMING_SNAKE_CASE`（`MAX_PUSH_ATTEMPTS`、`AUTO_PULL_MIN_INTERVAL_MS`、`DEFAULT_PREFS`）。
- 类型：`PascalCase`；联合类型用字符串字面量（`'todo' | 'doing' | 'confirm' | 'done'`）。
- 异步动作统一 `void action()` 显式丢弃 Promise（store 动作多数返回 `Promise<...>`，UI 里不 await 时用 `void`，避免 `no-floating-promises` 类问题）。
- 错误：同步错误统一抛 `SyncError{ code, status, message }`（`app-types.ts`），UI 用 `err.message` 展示；不要吞错后静默。

### 3.4 状态写入的唯一通道

所有工作区变更必须走 `store/workbench.ts` 的 `persist(workspace, dirtyShards)`（内部：`set` 新状态 → `saveLocalWorkspace` → `saveSyncState` → 分片涉及 `tasks` 时重排提醒 → `scheduleAutoPush` 去抖 2.5s）。**不要在组件里直接调 `saveLocalWorkspace`**，否则会绕过 `dirtyShards` 与自动推送。细节见 [ARCHITECTURE.md](./ARCHITECTURE.md) §4。

---

## 4. 常见改动路径

### 4.1 新增一个数据源（第四家托管平台）

按 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §6 的接口实现，落点固定为 6 处 + 测试：

1. **类型**：`src/app-types.ts` 的 `SyncProvider` 联合类型、`SYNC_PROVIDERS` 数组、`SYNC_PROVIDER_LABEL` 表；`normalizeProvider`（`storage/db.ts`）加分支；`transport.ts` 的 `API_BASE`、`repoPath.ts` 的 `PROVIDER_HOST`（若需要）。
2. **客户端**：新建 `src/sync/<provider>.ts`，实现 `RemoteClient`（`getBranch / getTree / getBlobText / getBlobBytes / getFileContent / putBytes / putFile / deleteFile`），错误处理统一调 `mapRemoteHttpError(provider, status, data, fallback, headers)`。
3. **工厂**：`src/sync/remote.ts` 的 `createRemoteClient` 加 `case`。
4. **传输**：`src/sync/transport.ts` 的 `createTransport` 决定走代理 / 原生直连 / 直连（支持 CORS 的官方 API 走 `DirectTransport(API_BASE[provider], label)`）；若需代理，还要加 `server.mjs` + 边缘函数的路由与安全约束（只加白名单上游，不要做成开放代理）。
5. **路径校验**：`src/sync/repoPath.ts` 的 `normalizeRepoPath`（是否剥离自家域名）与 `parseRepoPath`（段数、字符集、`owner` 归并规则）。
6. **界面**：`SyncSheet.tsx` 的「数据源三选一」与令牌说明文案（读 `SYNC_PROVIDERS` / `SYNC_PROVIDER_LABEL`，通常无需改结构）；`SettingsSheet` 的同步入口标题会自动跟随 `SYNC_PROVIDER_LABEL`。
7. **测试**：新增 `src/sync/__tests__/<provider>.test.ts`（认证头、路径编码、读写乐观锁、错误映射），并补 `remote.test.ts` 的工厂分派、`transport.test.ts` 的通道选择、`repoPath.test.ts` 的解析规则。
8. **文档**：`SYNC-PROTOCOL.md` §6 对照表、`DATA-MODEL.md` §1（若新增仓库路径）、`README.md` 4.10 权限说明、`DEPLOYMENT.md` 令牌申请。

### 4.2 新增 / 调整一个页签

1. `src/App.tsx` 的 `TAB_META` 加一项（key / 标题 / 图标），`ViewKey`（`domain/types.ts`）加 key；默认页签是 `'knowledge'`。
2. 新建 `src/tabs/XxxTab.tsx`，只从 store 取数、只调 store 动作。
3. 底栏（`.m-floating-tabbar`）按 `TAB_META` 渲染，注意 6 个以上页签要复核 `mobile.css` 的宽度与安全区；`?shortcut=` 的映射在 `App.tsx`（`new-task / new-note / knowledge`）。
4. 若页签需要持久化的筛选/视图状态，放 `UiPrefs` 或 `ViewKey`，不要塞进 `WorkspaceData`（那会同步到仓库）。
5. 新增界面文案后检查 4 档字号下的溢出（`calc(Npx * var(--fs))`）。

### 4.3 新增一个领域模块

1. 纯函数写成 `src/domain/<name>.ts`，从 `domain/types.ts` 引类型，**不引 store / 组件 / 浏览器 API**。
2. 单测写 `src/domain/__tests__/<name>.test.ts`（`environment: node`，直接 `import` 目标模块）。
3. 在 `store` 里调用；若需要在多个 store 动作间复用，优先做成纯函数返回新数组/新对象，由调用方决定 `persist` 的 `dirtyShards`。
4. 若与 PC 端同源（如 `merge.ts`、`docMove.ts`、`docs.ts` 的移植），在文件头注明来源与差异（参考现有文件注释），方便日后与 PC 对齐。

### 4.4 调整同步引擎（高风险区）

改动 `src/sync/engine.ts` 前先读 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §1 / §3 / §4。必须遵守：

- `attemptSync` 的七阶段顺序不可随意调整（拉取 → 合并 → 重建索引 → 文档同步 → 链接清理 → 补删 → 落盘）；
- 任何「写远端」的失败都要进入 `remainingDirty` / `stillPendingDeletes`，不能静默丢弃本地改动；
- 提交信息格式统一（见 SYNC-PROTOCOL §1.2）；
- 只写四个分片 + `docs/**` + `attachments/**`，**永不写 `stickies.json` 与其他 PC 专属文件**；
- 改动后跑 `engine.test.ts`（27 例）与 `workbench.test.ts`（34 例），并在真实仓库演练一次冲突与移动场景（见 [TESTING.md](./TESTING.md) 手工清单）。

### 4.5 改 UI 组件 / 浮层

- 浮层统一用 `components/sheet.tsx` 的 `Sheet`（底部抽屉：`ap-sheet-in`、遮罩 `ap-fade-in`、`z-index` 层级已定），新浮层优先复用它。
- 全局状态（当前打开的抽屉、Toast、摘要、更新条）在 `App.tsx`；局部 UI 状态留在组件内。
- 新增 confirm 用 `ConfirmDialog`，提示用 `showToast(message, 'ok' | 'err', action?)`（无 action 2.2s / 有 action 6s）。
- 可点区域不小于 36~44px；日期/时间输入已统一 `min-height: 36px`；可输入控件在 iOS 上被强制 16px（见 `app.css`），别覆盖。
- 列表长滚动别用 `backdrop-filter`（`.ap-card` 实色已有 60fps 保障）。

### 4.6 改存储 / 偏好 / 备份格式

- 加 `kv` 键或 IndexedDB store：升级 `DB_VERSION` 并在 `onupgradeneeded` 补建；同步更新 [DATA-MODEL.md](./DATA-MODEL.md) §4。
- 加 `UiPrefs` 字段：`DEFAULT_PREFS` + 读取时 `normalize*` 兜底 +（若改变默认语义）`PREFS_VERSION` + 迁移分支 + `storage/__tests__` 或 `workbench.test.ts` 的迁移用例。
- 改备份格式：`lib/backup.ts` 的 `BACKUP_VERSION` + `parseBackupText` 校验 + `backup.test.ts`。
- **数据契约（`messages` / `docs` 分片结构）变更必须与 PC 端同步评估**，见 [DATA-MODEL.md](./DATA-MODEL.md) §1。

### 4.7 改 CI / 发版 / 代理

- CI：`.github/workflows/android-release.yml`（步骤注释齐全）；改完在手动 `workflow_dispatch` 验证一次再打 tag。
- 代理：`server.mjs` 与 `functions/api/gitee/[[path]].js` **逻辑必须逐条对齐**（方法白名单、双道路径校验、`origin/pathname` 校验、剔除 `sharecode`、只透传 `content-type/authorization`、剔除 `content-encoding/content-length`、`Cache-Control: no-store`）；安全约束见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §7 与 [DEPLOYMENT.md](./DEPLOYMENT.md) §5。
- 发版流程见 [RELEASE.md](./RELEASE.md)。

---

## 5. 依赖与 lock 文件

- **新增依赖前先问三件事**：是否真的需要（能用现有依赖/原生 API 解决吗）、是否支持 `target: ['es2019','chrome80','safari13']` 的语法降级、是否带 CORS 或 WebView 不兼容的 API。
- 安装后检查 `package-lock.json`：所有 `"resolved"` 必须是 `https://registry.npmjs.org/...`，**不能出现内网镜像或私有 registry**（当前 573 条全部为 npmjs 官方源）。可用：
  ```bash
  grep -o '"resolved": "[^"]*"' package-lock.json | sed 's|.*://||;s|/.*||' | sort | uniq -c
  # 预期只有 573 registry.npmjs.org
  ```
- `package.json` 里指定了精确版本的只有 `pdfjs-dist`（`4.10.38`，与 `cmaps` 资源、worker 路径强相关）与 `react`/`react-dom`（`^19.1.0`，实测 19.3.1）；其余用 `^`。
- 不要在依赖里混入 `@capacitor/*` 以外的原生插件；新增原生能力需要 `npx cap sync android` 且仅 Android 壳可用（iOS 无原生壳，见 README 已知限制）。
- 升级 Capacitor 大版本时同步：`capacitor.config.ts`、`android/variables.gradle`、`android/app/build.gradle`、CI 的 JDK / SDK 版本。

---

## 6. 提交与协作约定

- 分支：`master` 为主分支；提交信息用 `type(scope): 摘要` 风格（现有历史：`feat(mobile): …`、`fix(android): …`、`docs(mobile): …`）。
- 一个提交只做一件事；改数据契约 / 同步协议时把文档改动放同一提交。
- 提交前自检（至少跑前两项）：

  ```bash
  npx tsc --noEmit
  npx vitest run
  npm run build        # 涉及构建配置 / PWA / 资源复制时必跑
  ```

- 别把 `dist/`、`node_modules/`、`android/anchor-release.jks`、`android/keystore.properties`、`.env*` 提交进仓库（`.gitignore` 已覆盖前两项，签名文件靠 `.gitignore` 与 CI 清理步骤双保险；本地生成的 `keystore.properties` 务必确认未被跟踪）。
- 发版 / 推送 tag 需按 [RELEASE.md](./RELEASE.md) 走完整流程。

---

## 7. 文档维护

文档体系入口是 [docs/README.md](./README.md)。改代码时按下表同步：

| 改了 | 必须同步的文档 |
| --- | --- |
| `domain/types.ts`、分片格式、`storage/db.ts` 结构 | [DATA-MODEL.md](./DATA-MODEL.md) |
| `sync/*`、工作区同步动作、代理安全逻辑 | [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)（必要时 [DATA-MODEL.md](./DATA-MODEL.md) §1） |
| `poeticThemes.ts`、`tokens.css`、`lib/theme.ts`、`index.html` 首帧 | [THEMING.md](./THEMING.md) |
| `package.json` 脚本、tsconfig、依赖约束 | 本文 |
| `.github/workflows/`、发版流程、changelog | [RELEASE.md](./RELEASE.md) |
| `server.mjs`、`functions/`、`android/`、托管配置 | [DEPLOYMENT.md](./DEPLOYMENT.md) |
| 功能增删（面向用户） | [FEATURES.md](./FEATURES.md)、必要时 [README.md](../README.md) |
| 版本号（`package.json` / `changelog.ts`） | [README.md](../README.md) 顶部与 `docs/README.md` 基线 |

统计数字（行数 / 用例数）只在架构调整或发版时重算，口径统一为 `wc -l`、不含测试、不含 `node_modules`（见 [docs/README.md](./README.md) 顶部）。
