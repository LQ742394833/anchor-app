# 数据模型与数据契约（DATA-MODEL）

> 基线：v1.5.0。本文定义**仓库里有哪些文件、每个 JSON 长什么样、移动端能读写什么**，以及**本机 IndexedDB / localStorage 里存了什么**。
> 源码对应：`src/domain/types.ts`、`src/domain/merge.ts`、`src/storage/db.ts`、`src/app-types.ts`、`src/lib/backup.ts`、`src/domain/docs.ts`（`DocEntry`）。
> 配套：[SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md)（怎么同步这些数据）、[ARCHITECTURE.md](./ARCHITECTURE.md)（分层）。

---

## 1. 数据契约总表（仓库 = 唯一共享事实源）

移动端与 PC 端共用同一个私有仓库（Gitee / GitHub / GitLab 三选一）。移动端的写入边界写死在同步引擎里，不依赖约定自觉。

| 路径 / 分片 | 移动端权限 | 结构 | 说明 |
| --- | --- | --- | --- |
| `meta.json` | 读 / 写 | `Meta` 对象 | 全局元信息 + 知识库排序 `docOrder`；**仅本地显式改过才新建** |
| `tasks.json` | 读 / 写 | `Task[]` | 待办；按 `id` + `updatedAt` LWW 合并 |
| `projects.json` | 读 / 写 | `Project[]` | 项目；按 `id` + `updatedAt` LWW 合并 |
| `notes.json` | 读 / 写 | `Note[]` | 随手记；按 `id` + `updatedAt` LWW 合并 |
| `docs/**`（`.md` / `.markdown`） | 读 / 按需写 | UTF-8 文本 | 点击才拉正文并缓存；编辑后仅推该篇；仅 Markdown 可编辑 |
| `docs/**`（`.pdf`） | 只读 | 二进制 | 按需 `getBlobBytes` 拉取缓存到 `docBlobs`，PDF.js 渲染 |
| `docs/**`（`.html` / `.htm`） | 只读 | UTF-8 文本 | 读正文缓存到 `docs`，`<iframe sandbox="">` 只读预览 |
| `docs/**` 其他文件（图片等资源） | 只读 | 二进制 | 记入 `assetShas`，作为文档内图片按需缓存到 `assets` |
| `docs/**/.keep` | 只删可建 | 空占位 | 目录占位文件（PC 端忽略该文件但保留目录）；新建空目录时写入；目录移动时迁移 |
| `attachments/**` | **只增不删** | 二进制 | 上传图片写入新文件（`attachments/att-<hex>-<rand>.<ext>`）；移除附件仅解绑引用，不删远端 |
| `stickies.json` | **严禁触碰** | `StickyNote[]` | PC 桌面悬浮便签；合并后移动端强制保持本地空数组，永不写该文件 |
| `docRoots`（PC 外部挂载目录） | 不写入 | — | 属 PC 本机私有配置，不进 Git；移动端代码里有相关纯函数（`docRoots.ts`）但主流程不启用 |
| `members.json` / `assignments.json` / `daily/*` / `.gitignore` | **严禁触碰** | — | PC 专属，移动端从不写入（同步引擎只列四个分片 + `docs/` + `attachments/`） |
| 提交信息 | 固定 | — | 整轮同步 `sync(anchor-mobile): YYYY-MM-DD HH:mm`；单点操作另有独立格式，见 `SYNC-PROTOCOL.md` §1.2（`create doc\|dir <relPath>`、`move <src> → <dst>`、`duplicate <src> → <dst>`、`delete(anchor-mobile): <relPath>`、`upload <id>`） |

**落盘规范（与 PC 逐字节可比）**

- JSON 一律 `JSON.stringify(data, null, 2) + '\n'`：2 空格缩进、末尾换行、UTF-8、LF 换行（实现见 `engine.ts` 的 `serializeShard`）；
- 只写入「合并结果与远端有差异」的分片（`stableStringify` 逐分片比较，键排序后比较，`undefined` 字段忽略）；
- 墓碑（`deletedAt`）保留 3 天：`TOMBSTONE_TTL_MS = 3 * 24 * 60 * 60 * 1000`，`mergeEntityArrays` 每次合并后 `pruneExpiredTombstones` 清理；
- `stickies` 在 `attemptSync` 中合并后立刻重置为本地值（移动端为空数组）；
- 不写入 `docRoots` 等 PC 本机字段。

---

## 2. 仓库 JSON 结构

### 2.1 工作区 `WorkspaceData`

```ts
interface WorkspaceData {
  meta: Meta;
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  stickies: StickyNote[];   // 移动端不展示、不写
}
```

> 四个核心分片与字段的对应：`meta.json` ← `meta`；`tasks.json` ← `tasks`；`projects.json` ← `projects`；`notes.json` ← `notes`。`stickies` 没有对应写入。

### 2.2 公共基类 `BaseEntity`

所有实体（Task / Project / Note / StickyNote）带：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | `crypto.randomUUID()`，缺失时 `createId()` 生成 `时间戳36进制-随机` |
| `createdAt` | `number` | 是 | Unix 毫秒 |
| `updatedAt` | `number` | 是 | Unix 毫秒；**LWW 合并的唯一依据** |
| `deletedAt` | `number \| null \| undefined` | 否 | 软删除时间戳；存在即视为墓碑，3 天后清理；不物理删除 |
| `_sample` | `boolean` | 否 | 示例数据标记（PC 端首次生成示例用） |

### 2.3 `Meta`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `schemaVersion` | `1` | 固定 1 |
| `lastOpenDate` | `string` | `YYYY-MM-DD`；合并取两者较大值 |
| `hasSample` | `boolean` | 合并时 `local && remote`；`normalizeWorkspace` 会按活跃条目是否带 `_sample` 重算 |
| `lastExportAt` | `number \| null` | 合并取两者最大值（`0` 归 `null`） |
| `docOrder` | `Record<string, string[]>?` | 知识库排序：目录 relPath（根为 `''`）→ 子项名字数组；合并保留键去重非空项 |
| `docOrderUpdatedAt` | `number?` | `docOrder` 的版本戳；合并取较大者那一份为主，另一份补足缺失键；`normalizeDocOrder` 丢弃空数组 |

`mergeMeta` 合并规则：`lastOpenDate` / `lastExportAt` 取大；`hasSample` 取与；`docOrder` 按 `docOrderUpdatedAt` 择新为主并补齐。

### 2.4 `Task`（`tasks.json` 元素）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `title` | `string` | 标题（单框编辑器下由正文首行派生，见 `taskContent.ts`） |
| `note` | `string` | Markdown 正文（可为空） |
| `prio` | `1 \| 2 \| 3 \| 4` | 优先级 P1~P4，非法回落 2 |
| `status` | `'todo' \| 'doing' \| 'confirm' \| 'done'` | 看板流转阶段；`normalizeTask` 按 `done` 纠偏 |
| `due` | `string` | `YYYY-MM-DD` 或空串（截止 / 排期结束日） |
| `startDate` | `string?` | `YYYY-MM-DD`，多天任务起始日；单日时省略 |
| `startTime` | `string?` | `HH:mm`（`^([01]\d\|2[0-3]):[0-5]\d$` 校验）；移动端编辑抽屉不展示但保留 |
| `endTime` | `string?` | `HH:mm`，必须晚于 `startTime`，否则丢弃 |
| `order` | `number?` | 看板列内排序权重；非有限数丢弃 |
| `done` | `boolean` | 由 `status === 'done'` 推导（`normalizeTask` 以 status 为准） |
| `doneAt` | `number \| null` | 完成时间；完成时缺省取 `updatedAt ?? createdAt`，未完成为 `null` |
| `projectId` | `string` | 所属项目 id；项目不存在或已软删时归一化为 `''` |
| `rolls` | `number` | 顺延次数；非有限数回落 0 |
| `carriedDate` | `string \| null` | 顺延携带日期（移动端顺延操作写入） |
| `attachments` | `Attachment[]` | 附件列表 |

`normalizeTask` 的兼容处理（对齐 PC v0.1–v0.5 旧数据）：

- `status` 非法时按 `done ? 'done' : 'todo'`；
- `startDate > due` 时互换；只有 `startDate` 无 `due` 时把 `startDate` 挪到 `due`；两者相等时清空 `startDate`；
- `endTime` 仅在 `startTime` 合法且 `endTime > startTime` 时保留；
- `prio` 非法回落 2，`rolls` 非法回落 0，`attachments` 过滤结构不合法项并补默认值。

### 2.5 `Project`（`projects.json` 元素）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `name` | `string` | 名称；缺失归一化为 `''` |
| `color` | `ProjectColor` | `'blue' \| 'indigo' \| 'purple' \| 'pink' \| 'orange' \| 'green' \| 'teal' \| 'slate'`；非法时 `resolveProjectColor(color, id)` 按 id 稳定派生 8 色之一 |

`normalizeWorkspace` 只保留 `id` / `name` / `color` / `createdAt` / `updatedAt`（+ 可选 `deletedAt` / `_sample`）。项目删除走 `softDeleteProject(id, 'keep')`：项目写 `deletedAt`，任务 `projectId` 置空保留；`'deleteAll'` 模式同时软删子任务（`removeProjectFromWorkspace`）。

### 2.6 `Note`（`notes.json` 元素）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `text` | `string` | 正文（Markdown 渲染） |
| `tags` | `string[]` | 去空并截断到最多 6 个（`normalizeWorkspace` 强制） |
| `attachments` | `Attachment[]` | 附件列表 |

### 2.7 `Attachment`（Task / Note 内嵌）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | `att-<时间戳16进制>-<随机6位>`（`buildAttachmentFileName`） |
| `kind` | `'link' \| 'image' \| 'file'` | 非法回落 `'file'` |
| `name` | `string` | 展示名；去空回落 `'Untitled'` |
| `url` | `string?` | 链接型附件用 |
| `relPath` | `string?` | 仓库内相对 POSIX 路径（如 `attachments/att-1a2b-abc123.png`） |
| `mimeType` / `size` | `string?` / `number?` | 可选元信息 |
| `dataUrl` | `string?` | 浏览器预览兜底，不持久化到桌面 JSON |
| `createdAt` | `number` | 毫秒；非法回落 `Date.now()` |

### 2.8 `StickyNote`（`stickies.json` 元素，移动端只读类型不写）

字段：`title`、`content`、`color`（`yellow/blue/green/pink/purple/graphite`）、`pinned`、`autoOpen`（+ 基类）。移动端合并时清空，见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §3。

---

## 3. 知识库文档与目录（`docs/` 下）

### 3.1 受管文档判定

`isManageableDocPath(relPath)`（`domain/docSync.ts`）：

- Markdown：`/\.(?:md|markdown)$/i`
- HTML：`/\.html?$/i`
- PDF：`/\.pdf$/i`
- 特例：`relPath === 'meta.json'` 永远不是受管文档（兼容历史上 `docs/meta.json` 的存在）

非受管文件（图片等资源、`.keep`）不进 `docsTree` 的文档节点，但仍补齐父级目录；资源文件记入 `assetShas`。

### 3.2 目录索引 `DocEntry`

```ts
interface DocEntry {
  relPath: string;     // 相对 docs/ 根，如 "方案/离线同步.md"
  name: string;        // 最后一段
  isDir: boolean;
  updatedAt: number;   // 索引重建时统一为 0（远端树不带 mtime），复盘统计改用 docUpdatedAt
  size: number;        // 字节数（目录为 0；GitLab 树不返回 size 时为 0）
  hasAssets?: boolean; // 外部文档同目录是否存在 .assets/（移动端主流程不用）
}
```

- 索引由 `buildDocsIndexFromTree(entries)` 从远端文件树全量重建：过滤 `type === 'blob' && path.startsWith('docs/')`，补齐父目录节点，受管文档进节点，最后按 `relPath.localeCompare` 排序；落盘在 `kv.docsTree`。
- 目录树 `buildDocTree(entries)`（`domain/docs.ts`）在渲染时构建，目录恒排在文件之前，并应用 `meta.docOrder` 自定义顺序。
- 空目录靠 `docs/<dir>/.keep` 占位（`DOC_DIR_PLACEHOLDER_NAME = '.keep'`）；新建目录写该占位文件，移动目录时迁到新路径。
- 文档内图片相对路径（如 `../../attachments/xxx.png`、`./img.png`）由 `resolveDocAssetRelPath` 解析为仓库 / docs 相对路径，再按 `assetShas` 从 `assets` 缓存取 Blob。

### 3.3 文档本地缓存 `CachedDoc`

```ts
interface CachedDoc {
  relPath: string;      // 相对 docs/
  content: string;      // UTF-8 正文（Markdown / HTML）
  updatedAt: number;
  sha?: string;         // 缓存内容对应的远端 blob sha
  baseSha?: string;     // 编辑前的远端基线 sha（判断两端同改）
  dirty?: boolean;      // 存在未推送的本地编辑
}
```

读 → 写流转（`workbench.ts`）：

1. `readDocContent`：缓存有效条件 = `cached.dirty` 或 未配置同步 或 无远端基线 或 `cached.sha === docsBaseShas[relPath]`；有效直接返回并在命中 `pendingLinkCheck` 时先本地改链；否则 `client.getFileContent('docs/<rel>')` 拉取 → 写缓存（`sha = baseSha = res.sha`）；拉取失败回退过期缓存。
2. `readHtmlDocContent`：同上但不改链、不标脏。
3. `saveDocContent`：仅 Markdown；写缓存 `dirty: true`（`sha` 保留旧值、`baseSha` 取已有 `baseSha ?? sha ?? 远端基线`），`dirtyDocs` 追加并 `scheduleAutoPush`。
4. 引擎 `syncDirtyDocs` 负责推送与冲突副本（见 [SYNC-PROTOCOL.md](./SYNC-PROTOCOL.md) §5）。

### 3.4 冲突副本命名

`buildConflictCopyRelPath(relPath, now, existingRelPaths)`：

- 与原文档同目录：`<stem>.conflict-YYYYMMDD-HHMMSS.md`（本地时间）；
- 同秒重名顺延 `-2`、`-3`……（上限 1000，`existingRelPaths` 大小写不敏感判重）。

---

## 4. 本机持久化

### 4.1 IndexedDB `anchor-mobile-db`（v3）

| Store | 主键 | 值类型 | 说明 |
| --- | --- | --- | --- |
| `kv` | 字符串键 | 见下表 | 单例键值：工作区快照、目录索引、偏好、同步配置、同步状态、收藏置顶 |
| `docs` | `relPath` | `CachedDoc` | Markdown / HTML 正文缓存（带脏标记与基线 sha） |
| `assets` | `relPath` | `CachedAsset { relPath, blob, sha?, updatedAt }` | 图片附件 / docs 图片资源 Blob 缓存 |
| `docBlobs` | `relPath` | `CachedDocBlob { relPath, blob, sha?, updatedAt }` | PDF 等二进制文档 Blob 缓存（v3 新增，与 `assets` 分开避免解析口径混用） |

**`kv` 键一览**

| 键 | 值 | 读写方 |
| --- | --- | --- |
| `workspace` | `WorkspaceData` | `getLocalWorkspace` / `saveLocalWorkspace`（store `persist`） |
| `docsTree` | `DocEntry[]` | `getDocsTree` / `saveDocsTree`（同步末尾与文档移动） |
| `pinnedDocs` | `string[]` | `getPinnedDocs` / `savePinnedDocs` |
| `prefs` | `UiPrefs` | `getPrefs` / `savePrefs`（同时写 localStorage 镜像） |
| `syncConfig` | `SyncConfig` | `getSyncConfig` / `saveSyncConfig`（同时写 localStorage 镜像；含令牌） |
| `syncState` | `SyncState` | `getSyncState` / `saveSyncState`（与内存 `syncState` 同步） |

**升级策略**：`openDB(DB_NAME, 3)` 的 `upgrade` 仅在 `objectStoreNames` 缺失时建 store，不删不改既有数据。数据库不可用时 `hydrate` 捕获异常写 `loadError`，界面提示「本地存储初始化失败」。

**持久化配额**：`ensurePersistentStorage()` 调 `navigator.storage.persist()`（`hydrate` 与 `saveSyncConfig` 有凭据时触发），降低被回收概率。

### 4.2 `SyncState` 字段（`kv.syncState`）

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `lastSyncAt` | `number \| null` | 上次成功同步时间（ms）；自动拉取 5 分钟间隔与 48h 提醒依据 |
| `lastSyncedShas` | `Record<string, string>` | 四个分片文件名 → 上次同步后的 blob sha（增量判断） |
| `docsBaseShas` | `Record<string, string>` | 受管文档 relPath → 远端基线 blob sha |
| `assetShas` | `Record<string, string>` | `attachments/**` 与 `docs/**` 内非文档资源 → 远端 sha（键为仓库相对路径或 relPath，与读取路径一致） |
| `docUpdatedAt` | `Record<string, number>` | 文档最近一次被检测到内容变化的本地时间（复盘「知识库更新」统计依据） |
| `dirty` | `boolean` | 有未推送改动（`dirtyDocs` 或 `pendingDeletes` 剩余时保持 true） |
| `dirtyShards` | `string[]` | 待推送分片文件名（`meta.json` 等）；`persist` 合并，同步成功后清空 |
| `dirtyDocs` | `string[]` | 待推送文档 relPath（本地编辑；单篇失败会保留） |
| `pendingDeletes` | `string[]` | 移动 / 删除后失败的旧仓库路径（如 `docs/旧.md`），下次同步补删 |
| `linkIndex` | `Record<string, string[]>` | 已缓存文档 → 其 Markdown 相对链接目标 relPath 列表（移动时精确筛选需改链文档） |
| `pendingLinkCheck` | `PendingLinkCheck[]` | `{ relPath, oldNorm, newNorm, isDir }`：移动时无索引且非邻近文档，留待打开阅读时本地补校验 |
| `lastHeadSha` | `string \| null` | 上次同步对应的分支 HEAD sha |

默认值 `EMPTY_SYNC_STATE` 所有映射为空对象、数组为空、时间与 sha 为 `null`。读取时 `getSyncState()` 会与默认值浅合并，兼容旧版本缺字段。

### 4.3 `SyncConfig`（`kv.syncConfig` + localStorage 镜像）

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `provider` | `'gitee' \| 'github' \| 'gitlab'` | `'gitee'` | 旧配置缺省或非法一律归一化为 `gitee` |
| `repo` | `string` | `''` | Gitee / GitHub：`owner/repo`；GitLab：两段及以上 `group/sub/repo` |
| `branch` | `string` | `'main'` | 目标分支 |
| `token` | `string` | `''` | 私人令牌（仅本机） |
| `autoPull` | `boolean` | `true` | 回到前台 / 联网超 5 分钟自动拉取 |
| `autoPush` | `boolean` | `false` | 本地写后 2.5s 去抖自动推送 |

- `getSyncConfig`：IndexedDB 无有效凭据（`repo` 与 `token` 均非空才算有效）时回退读 localStorage 镜像 `anchor_mobile_sync_v1`，有则回填 IndexedDB 并返回；
- `saveSyncConfig`：同时写 IndexedDB 与镜像，有凭据时申请持久化存储；
- `clearAllLocalData`：清空四 store 并移除偏好与配置镜像（避免镜像「复活」旧配置）。

### 4.4 界面偏好 `UiPrefs`

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `theme` | `'system' \| 'light' \| 'dark'` | `'system'` | 显式浅 / 深优先于诗境固定极性 |
| `uiSkin` | `PoeticSkinId` | `'frost-night'` | 11 套之一，见 [THEMING.md](./THEMING.md) |
| `uiAccent` | `AccentColor` | `'green'` | 5 档之一 |
| `lang` | `'zh' \| 'en'` | `'zh'` | 预留字段，切换 UI 尚未实现（见 [FEATURES.md](./FEATURES.md) §14.1） |
| `fontScale` | `'sm' \| 'md' \| 'lg' \| 'xl'` | `'md'` | 字号档位 |
| `prefsVersion` | `number?` | `2` | 结构版本；迁移用 |

**v1 → v2 迁移**（`getPrefs`）：`stored.prefsVersion !== 2` 时执行一次——若 `uiSkin` 缺失或为旧默认 `nautical` 则改为 `frost-night`；若 `uiAccent` 缺失或为旧默认 `brass` 则改为 `green`；写入 `prefsVersion: 2` 并落盘。用户主动改过的其他皮肤 / 强调色保留。`fontScale` 非法统一回落 `'md'`。

**偏好不随同步**：`prefs` 只存本机 IndexedDB + localStorage，不进仓库。

### 4.5 localStorage 键

| 键 | 内容 | 写入方 | 说明 |
| --- | --- | --- | --- |
| `anchor_mobile_prefs_v1` | `UiPrefs` JSON | `savePrefs`；`index.html` 只读 | 首帧防闪白脚本读 `theme / uiSkin / uiAccent / fontScale` |
| `anchor_mobile_sync_v1` | `SyncConfig` JSON | `saveSyncConfig` | IndexedDB 被回收时的配置兜底（含令牌，仅本机） |
| `anchor_kb_expanded_v1` | 展开目录 relPath 数组 JSON | `KnowledgeTab` | 目录树展开状态 |
| `anchor_sharecode_v1` | 分享访问码字符串 | `index.html` 首帧、`transport.ts` `readSharecode` | iOS 主屏 PWA 启动地址固定为 `/`，补回 sharecode 通过网关 |
| `anchor_search_recent_v1` | 最近搜索关键词数组 JSON | `SearchSheet` | 最多 8 条 |
| `anchor_digest_shown_v1` | `YYYY-MM-DD` | `App.tsx` | 今日摘要当天是否已弹 |
| `anchor_mobile_update_ignored_v1` | 版本号字符串 | `services/updater.ts` | 「忽略此版本」（只影响更新提示，不同步） |

### 4.6 Cache Storage

| 缓存名 | 内容 | 策略 |
| --- | --- | --- |
| `anchor-pdf-cmaps` | `dist/pdf-cmaps/*.bcmap`（168 个文件） | Workbox `StaleWhileRevalidate`，`maxEntries: 200`、`maxAgeSeconds: 30 天` |
| Workbox 预缓存（`workbox-precache-v2-...`） | `js / css / html / png / svg / woff2`（约 41 条 URL） | precache + `cleanupOutdatedCaches` |

`lib/runtimeCache.ts` 只统计 / 清理 `anchor-*` 前缀的运行时缓存（设置 → 存储空间 → 离线资源缓存），不碰 Workbox 预缓存。

---

## 5. 备份文件格式

`lib/backup.ts`：`BACKUP_FORMAT = 'anchor-mobile-backup'`、`BACKUP_VERSION = 1`。

```json
{
  "format": "anchor-mobile-backup",
  "version": 1,
  "exportedAt": "2026-12-24T09:00:00.000Z",
  "workspace": { "meta": {}, "tasks": [], "projects": [], "notes": [], "stickies": [] },
  "docsTree": [],
  "pinnedDocs": [],
  "prefs": { "theme": "system", "uiSkin": "frost-night", "uiAccent": "green", "lang": "zh", "fontScale": "md" }
}
```

- **不含**：同步令牌（`syncConfig`）、同步状态（`syncState`）、文档 / PDF / 图片缓存、localStorage 各类运行态键；
- 文件名 `anchor-backup-YYYYMMDD-HHmmss.json`（本地时间）；
- `parseBackupText` 校验：非空、合法 JSON、`format` 匹配、`version` 为整数且不超过当前版本、`workspace.tasks / projects / notes` 均为数组、`prefs` 存在；错误返回可读中文（不抛异常）；
- 恢复（`importWorkspaceBackup`）：取消挂起的自动推送 → `normalizeWorkspace` 归一化 → 写 `workspace / docsTree / pinnedDocs / prefs` → 将 `syncState` 标为 `dirty: true` 且 `dirtyShards` 为四个分片（**不清 `syncState`**，避免丢失 SHA 基线造成整库冲突）→ 触发去抖自动推送；偏好与默认值浅合并。

---

## 6. 类型与常量的归属

| 位置 | 内容 | 说明 |
| --- | --- | --- |
| `src/domain/types.ts` | `Priority` `TaskStatus` `ProjectColor` `ThemeMode` `AccentColor` `PoeticSkinId` `Lang` `ViewKey` `BaseEntity` `Meta` `Attachment` `Task` `Project` `Note` `StickyNote` `WorkspaceData` `TOMBSTONE_TTL_MS` 等 | 与 PC 端同构；文件后半段还保留了一批 PC 专属类型（`MobileTunnelStatus` `McpServerStatus` `AppConfig` 等），移动端未使用 |
| `src/app-types.ts` | `ShardKey` `SyncProvider` `SYNC_PROVIDERS` `SYNC_PROVIDER_LABEL` `SyncConfig` `SyncPhase` `SyncOutcome` `SyncError` `FontScale` `FONT_SCALE_FACTOR/LABEL` `UiPrefs` `MobileTab` `TaskSubView` `TaskListFilter` `TaskDraft` `NoteDraft` `ToastMsg` `ConfirmOptions` | 移动端补充类型 |
| `src/storage/db.ts` | `CachedDoc` `PendingLinkCheck` `SyncState` `EMPTY_SYNC_STATE` `EMPTY_SYNC_CONFIG` `DEFAULT_PREFS` `PREFS_VERSION` `normalizeProvider` | 存储与默认值 |
| `src/domain/docs.ts` | `DocEntry` `DocTreeNode` `DocTocItem` `DocStats` | 知识库结构 |
| `src/domain/poeticThemes.ts` | `PoeticThemePreset` `POETIC_THEMES` | 主题数据源，见 [THEMING.md](./THEMING.md) |

> 注意：`domain/types.ts` 的 `DEFAULT_POETIC_SKIN = 'nautical'` 是主题模块内部的**兜底色板**默认，不是移动端用户默认皮肤；用户默认以 `storage/db.ts` 的 `DEFAULT_PREFS.uiSkin = 'frost-night'` 为准。

---

## 7. 数据变更的影响面（给维护者）

| 若你改动 | 必须同步检查 |
| --- | --- |
| `Task` / `Project` / `Note` / `Meta` 增删字段 | PC 端读取兼容（PC 会保留未知字段，但删除字段需确认 PC 不依赖）；`normalizeTask` / `normalizeWorkspace`；`merge.ts`；`DATA-MODEL.md`；`SYNC-PROTOCOL.md`；相关单测 |
| 分片文件名的口径 | `store/workbench.ts` 的 `SHARD_FILE`、`engine.ts` 的 `SHARD_FILES` 与 `shouldCreateMissing`、`persist` 调用处（必须是仓库文件名） |
| `SyncState` 字段 | `EMPTY_SYNC_STATE`、`storage/db.ts` 的 `SyncState`、engine `attemptSync` 落盘、`moveDocEntry` / `deleteDocEntry` 维护、`useSyncIndicator`、`DATA-MODEL.md` §4.2 |
| IndexedDB 版本 / store | `DB_VERSION` 与 `upgrade`、`clearAllLocalData`、`getCacheStats`、清理函数、本机升级路径（不删旧数据） |
| `DEFAULT_PREFS` / `PREFS_VERSION` | `index.html` 首帧默认属性、`prefsVersion` 迁移逻辑、`poeticThemes.test.ts` / `workbench.test.ts` 中对默认值的断言、`README.md` 与 `FEATURES.md` 默认外观表述 |
| 备份结构 | `BACKUP_FORMAT` / `BACKUP_VERSION`、`parseBackupText` 校验、`backup.test.ts`、**不得加入令牌** |
