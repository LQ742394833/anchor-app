# Anchor Mobile 项目文档索引

> 基线版本：**v1.5.0**（`package.json` `version` = `1.5.0`，`src/domain/changelog.ts` 首条 = `1.5.0`）
> 维护原则：**以 `master` 分支源码为准**；文档与代码不一致时，先改代码再改文档，或明确标注「历史/评估」。
> 所有数值（行数、用例数、变量数）均按统一口径统计：行数 = `wc -l`（含末尾换行记为 1 行），文件数不含测试。

---

## 1. 按用途找文档

### 想先用起来 / 了解产品

| 文档 | 内容 | 读者 |
| --- | --- | --- |
| [README.md](../README.md) | 项目介绍、与 PC 端关系、功能详解（带截图）、快速开始、目录结构、测试、安全与隐私 | 所有人 |
| [FEATURES.md](./FEATURES.md) | **功能清单与实现方案**：逐模块列出已实现能力、实现落点、状态，含多语言待办与路线图 | 产品 / 开发 |
| [images/](./images/) | 架构图、同步流程图、交付通道图（SVG）与 21 张界面截图（PNG） | 所有人 |
| [prototype.html](./prototype.html) | v1.1 单文件交互原型（浏览器直接打开，仅作设计留档） | 设计参考 |

### 要改代码 / 查实现

| 文档 | 内容 | 读者 |
| --- | --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 架构总览：分层与目录映射、启动链路、状态与数据流、运行形态（PWA / APK）、代理拓扑 | 开发 |
| [DATA-MODEL.md](./DATA-MODEL.md) | 数据模型与数据契约：`WorkspaceData` / `Task` / `Project` / `Note` / `Meta`、仓库分片与写入边界、IndexedDB / localStorage 结构、`SyncState`、备份格式 | 开发 |
| [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) | 同步协议：Pull → Merge → Push 时序、冲突与墓碑规则、文档同步与冲突副本、移动 / 删除的远端一致性、Gitee / GitHub / GitLab API 映射、错误码与重试、代理安全 | 开发 |
| [THEMING.md](./THEMING.md) | 主题与视觉规范：11 套诗境皮肤、5 档强调色、4 档字号、CSS 变量机制、首帧防闪白、旧内核兼容兜底 | 开发 / 设计 |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | 开发指南：环境要求、脚本、编码约定、模块边界、常见改动路径（新增数据源 / 页签 / 领域模块）、依赖与 lock 文件约束 | 开发 |
| [TESTING.md](./TESTING.md) | 测试与质量：30 个测试文件 / 272 个用例的分布与运行方式、未覆盖范围、手工验收清单 | 开发 / QA |

### 要部署 / 发版 / 排错

| 文档 | 内容 | 读者 |
| --- | --- | --- |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | **部署手册**：WorkBuddy 托管（主力）、EdgeOne / Cloudflare 自托管、代理函数、Android 本地构建、iOS PWA 安装与验证、数据源令牌申请、排错表 | 运维 / 开发 |
| [RELEASE.md](./RELEASE.md) | **发布手册**：发版前检查、版本号与 tag 规则、CI 版本映射、签名密钥管理、changelog 维护、发布后验证与回滚 | 维护者 |

### 历史与评估（不作为实现依据）

| 文档 | 定位 |
| --- | --- |
| [PRD.md](./PRD.md) | **早期需求文档（v1.0，2026-12-23）**，只读留档。其中 Gitee-only、默认「海月潮生 + 黄铜」、Capacitor 6、里程碑排期等已被实现取代，以本 README、FEATURES 与源码为准 |
| [FLUTTER_MIGRATION.md](./FLUTTER_MIGRATION.md) | Flutter 重构可行性评估（**决策未通过，暂不执行**），保留作为资产盘点与工作量估算的存档 |
| [FLUTTER_CHECKLIST.md](./FLUTTER_CHECKLIST.md) | 与上文档配套的迁移任务清单（同样为存档，未启动） |
| [FEATURES.md](./FEATURES.md) §14.1 | 多语言（简体中文 / English）评估结论：**待办，尚未动工** |

---

## 2. 推荐阅读路径

1. **第一次接触项目**：`README.md` → `ARCHITECTURE.md` → 打开线上 PWA 走一遍五页签。
2. **接手同步相关开发**：`DATA-MODEL.md` → `SYNC-PROTOCOL.md` → `src/sync/engine.ts` → `src/sync/__tests__/engine.test.ts`。
3. **动手改代码**：`DEVELOPMENT.md` → `TESTING.md` → 按改动类型看 `ARCHITECTURE.md` 的目录映射。
4. **准备发版**：`RELEASE.md` 的检查清单 → 推送 tag → 按 `DEPLOYMENT.md` 验证线上 PWA 与 APK。
5. **排查线上问题**：`DEPLOYMENT.md` §9 排错表 → `SYNC-PROTOCOL.md` §8 错误码表。

---

## 3. 文档与源码的对应关系

| 文档 | 主要覆盖的源码 | 核对方式 |
| --- | --- | --- |
| ARCHITECTURE.md | `src/App.tsx`、`src/main.tsx`、`index.html`、`vite.config.ts`、`server.mjs`、`capacitor.config.ts` | 目录树 + 入口链路 |
| DATA-MODEL.md | `src/domain/types.ts`、`src/domain/merge.ts`、`src/storage/db.ts`、`src/app-types.ts`、`src/lib/backup.ts` | 类型定义 + 落盘键名 |
| SYNC-PROTOCOL.md | `src/sync/*`、`src/store/workbench.ts` 同步段、`server.mjs`、`functions/api/gitee/[[path]].js` | 方法实现 + `src/sync/__tests__/*` |
| THEMING.md | `src/domain/poeticThemes.ts`、`src/lib/theme.ts`、`src/styles/*.css`、`index.html` | 主题预设 + 变量统计 |
| DEVELOPMENT.md | `package.json`、`tsconfig.json`、`vitest.config.ts`、`vite.config.ts` | 脚本与配置 |
| TESTING.md | `src/**/__tests__/*.test.ts` | `npx vitest run` 输出 |
| DEPLOYMENT.md | `server.mjs`、`functions/`、`edgeone.json`、`public/_routes.json`、`android/`、`.github/workflows/android-release.yml` | 配置文件与脚本 |
| RELEASE.md | `package.json`、`src/domain/changelog.ts`、`.github/workflows/android-release.yml` | 版本三处同步点 |

---

## 4. 维护约定

1. **改代码必查文档**：涉及数据契约（`domain/types.ts`、分片格式）、同步协议（`sync/*`）、默认偏好（`DEFAULT_PREFS`）、脚本或 CI 的改动，必须在同一提交内更新对应文档。
2. **版本号三处同步**：`package.json` `version`、`src/domain/changelog.ts` 的 `CHANGELOG[0].version`、`docs/FEATURES.md` 顶部「基线版本」与 `docs/README.md` 顶部。发版流程见 [RELEASE.md](./RELEASE.md)。
3. **行数 / 用例数等统计值**：只在架构性调整或发版时重算，并注明统计口径（`wc -l`、不含测试、不含 `node_modules`）。
4. **历史文档不删不改**：`PRD.md`、`FLUTTER_*.md` 与 `prototype.html` 只做顶部定位标注；需要修正口径时同步改，不改结论。
5. **配图更新**：`docs/images/*.svg` 是手写 SVG，改动架构、同步通道或交付链路时同步修改（文字与方框一一对应，见各文档中的「配图」说明）。

---

## 5. 文档地图（一图看懂）

```mermaid
flowchart LR
    subgraph P["产品与总览"]
        README["README.md · 项目总览"]
        FEATURES["FEATURES.md · 功能清单"]
    end
    subgraph D["设计与实现"]
        ARCH["ARCHITECTURE.md · 架构"]
        DATA["DATA-MODEL.md · 数据契约"]
        SYNC["SYNC-PROTOCOL.md · 同步协议"]
        THEME["THEMING.md · 主题视觉"]
    end
    subgraph O["交付与维护"]
        DEV["DEVELOPMENT.md · 开发指南"]
        TEST["TESTING.md · 测试质量"]
        DEPLOY["DEPLOYMENT.md · 部署"]
        RELEASE["RELEASE.md · 发布"]
    end
    subgraph H["历史存档"]
        PRD["PRD.md · 早期需求"]
        FLUTTER["FLUTTER_*.md · 重构评估"]
    end
    README --> FEATURES
    FEATURES --> ARCH
    ARCH --> DATA --> SYNC
    ARCH --> THEME
    ARCH --> DEV
    DEV --> TEST
    DEPLOY --> RELEASE
    README -.历史.-> PRD
    README -.评估.-> FLUTTER
```

---

## 6. 当前基线速查（v1.5.0）

| 项 | 值 |
| --- | --- |
| 版本 | `1.5.0`（构建期注入 `VITE_APP_VERSION` / `VITE_APP_VERSION_CODE`） |
| 技术栈 | React 19 · TypeScript 5.9（strict）· Vite 6 · Tailwind v4 · Zustand 5 · `idb` 8 · `pdfjs-dist` 4.10 · `lucide-react` · `lowlight` · `vite-plugin-pwa` · Capacitor 7 |
| 源码规模 | 70 个非测试 TS/TSX 文件 28,115 行（`domain` 23 文件 8,610 行、`components` 19 文件 6,218 行、`tabs` 5 文件 6,143 行、`store` 1 文件 2,474 行、`sync` 8 文件 2,164 行、`services` 3 文件 640 行、`storage` 1 文件 539 行、`lib` 6 文件 398 行、根 4 文件 929 行）+ 4 个 CSS 共 2,642 行 |
| 测试 | 30 个测试文件 / 272 个用例（`npx vitest run` 全绿） |
| 页面 | 5 个底部页签 + 顶栏 + 19 个浮层组件 |
| 数据源 | Gitee / GitHub / GitLab 三选一（同一套文件契约，与 PC 端互通） |
| 交付 | PWA（WorkBuddy 托管） + Android 签名 APK（GitHub Actions，tag 触发） |
| 默认外观 | 主题 `system` · 皮肤 `frost-night`（满船星河）· 强调色 `green`（航标绿）· 字号 `md` · 语言 `zh` |
