# 同步协议与多数据源（SYNC-PROTOCOL）

> 基线：v1.5.0。本文说明一次同步的完整时序、冲突与墓碑规则、文档同步与冲突副本、知识库移动 / 删除的远端一致性、三家数据源（Gitee / GitHub / GitLab）API 映射与差异、错误码与重试，以及同源代理的安全约束。
> 源码：`src/sync/{engine,manager,transport,remote,gitee,github,gitlab,repoPath}.ts`、`src/store/workbench.ts` 同步与文档移动 / 删除段、`server.mjs`、`functions/api/gitee/[[path]].js`。
> 配套：[DATA-MODEL.md](./DATA-MODEL.md)（数据结构）、[ARCHITECTURE.md](./ARCHITECTURE.md)（分层）。

---

## 1. 一条主线：Pull → Merge → Push

```mermaid
sequenceDiagram
    autonumber
    participant W as workbench.syncNow
    participant E as engine.runSync
    participant S as SyncStorageAdapter
    participant R as RemoteClient
    participant T as HttpTransport

    W->>E: runSync(config, storage, transport)
    E->>R: getBranch(branch)
    R->>T: GET 分支信息
    T-->>R: { name, sha }
    E->>R: getTree(sha)
    R->>T: GET 递归文件树
    T-->>R: RemoteTreeEntry[]
    E->>S: loadSyncState() / loadWorkspace()
    loop 四个分片（meta / tasks / projects / notes）
        alt 远端无该文件
            E->>E: 跳过（后续按 shouldCreateMissing 决定是否新建）
        else sha 与 lastSyncedShas 相同
            E->>E: 跳过（不下载）
        else sha 变化
            E->>R: getBlobText(entry.sha)
            R->>T: GET blob
            E->>E: parseRemoteJson + 数组校验
        end
    end
    E->>E: mergeWorkspaces(local, remote) → LWW + 3 天墓碑
    E->>E: merged.stickies = local.stickies（强制本地空）
    loop 四个分片
        E->>E: stableStringify(merged) 与远端比较 → 有差异或脏分片才 push
        E->>R: putFile(file, serializeShard(...), { branch, message, sha })
        R->>T: PUT/POST 写文件
        T-->>R: 新 blob sha
        E->>E: nextSyncedShas[file] = write.sha
    end
    E->>E: buildDocsIndexFromTree(tree) → docsBaseShas / assetShas / docUpdatedAt
    E->>E: syncDirtyDocs(ctx)：逐篇推送脏文档 / 冲突副本 / 回灌基线
    E->>S: saveDocsTree(docResult.nextTree)
    E->>E: 重算 linkIndex（仅保留远端仍存在且已缓存的 md）；清理 pendingLinkCheck
    E->>E: 补删 pendingDeletes 中仍存在于远端树的旧路径
    E->>S: saveWorkspace(merged) / saveSyncState(nextState)
    E-->>W: SyncRunResult { pulled, pushed, conflicts, durationMs, headSha, workspace, syncState }
```

### 1.1 `attemptSync` 的七个阶段（`src/sync/engine.ts`）

| 阶段 | 代码位置 | 要点 |
| --- | --- | --- |
| ① 拉基线 | `getBranch` + `getTree` | 一次拿全仓递归文件树与分支 HEAD；整轮同步只发 1 次 tree 请求 |
| ② 增量下载 | `for SHARD_FILES` | 仅当 `prevState.lastSyncedShas[file] !== entry.sha` 时 `getBlobText`；远端缺失的分片跳过（合并时沿用本地值） |
| ③ 合并 | `mergeWorkspaces(local, remote)` | 远端 `WorkspaceData` 中缺失分片沿用本地值；合并后 `merged.stickies = localWorkspace.stickies ?? []` |
| ④ 差异推送 | `for SHARD_FILES` | 判定 `needPush`：远端不存在 → `shouldCreateMissing`；远端存在且本次下载过 → `stableStringify(merged) !== stableStringify(remote)`；未下载但有 `dirtyShards` → `true`。写入带旧 `sha`（存在时）做乐观锁；返回无新 sha 时删除 `nextSyncedShas[file]`，下次重比 |
| ⑤ 重建文档基线 | `buildDocsIndexFromTree` + 遍历文件树 | 受管文档进 `docsBaseShas` 并维护 `docUpdatedAt`（内容未变沿用旧时间；sha 变化或新文档记 `now`）；`docs/` 内非文档资源与 `attachments/**` 进 `assetShas` |
| ⑥ 文档同步 | `syncDirtyDocs` | 逐篇处理 `dirtyDocs`，含冲突副本生成；单篇失败保留在 `remainingDirty`，不拖累其他文档 |
| ⑥.2 链接索引 | `linkIndex` / `pendingLinkCheck` | 仅对「已缓存 + 远端仍存在 + 是 Markdown」的文档重算 `extractRelativeMdLinkTargets`；待补校验项仅保留路径仍存在且为 Markdown 的 |
| ⑥.5 补删旧路径 | `pendingDeletes` | 只处理 `docs/` 下非 `docs/meta.json` 且仍在远端树中的路径，按当前远端 sha 删除；失败继续留队 |
| ⑦ 落盘 | `nextState` | `lastSyncAt = Date.now()`；`dirty = remainingDirty.length > 0 \|\| stillPendingDeletes.length > 0`；清空 `dirtyShards`；保留 `dirtyDocs` / `pendingDeletes` 剩余项；写 `linkIndex` / `pendingLinkCheck` / `lastHeadSha = branch.sha` |

**`shouldCreateMissing(shard, value, dirtyShards)`**

- `meta`：仅当 `dirtyShards` 含 `meta.json`（本地显式改过）才新建；
- `tasks / projects / notes`：`Array.isArray(value) && value.length > 0` 才新建（不因合并后的空数组在仓库里造空文件）。

**`serializeShard`**：`JSON.stringify(value, null, 2) + '\n'`。

**`formatCommitMessage`**：`sync(anchor-mobile): YYYY-MM-DD HH:mm`（本地时间，分钟精度）。

### 1.2 一轮同步产生的提交信息

| 动作 | 提交信息 |
| --- | --- |
| 核心分片推送 | `sync(anchor-mobile): YYYY-MM-DD HH:mm` |
| 脏文档 / 冲突副本推送 | 同一轮的 `message`（同上） |
| 附件上传（`uploadImageAttachment`） | `sync(anchor-mobile): upload <attachmentId>` |
| 知识库新建文档 / 目录（`createDocEntry`） | `sync(anchor-mobile): create doc <relPath>` / `sync(anchor-mobile): create dir <relPath>` |
| 知识库移动 / 重命名（`moveDocEntry`） | `sync(anchor-mobile): move <srcRelPath> → <dstRelPath>` |
| 知识库创建副本（`duplicateDocEntry`） | `sync(anchor-mobile): duplicate <srcRelPath> → <newRelPath>` |
| 知识库删除（`deleteDocEntry`） | `delete(anchor-mobile): <relPath>` |
| 补删 `pendingDeletes` | 本轮 `sync(anchor-mobile): ...` 的 `message` |

> 说明：`createDocEntry` / `moveDocEntry` / `duplicateDocEntry` / `deleteDocEntry` 都直接调 `RemoteClient` 完成远端写入 / 删除，不经过 `runSync`，因此各自带独立提交信息（见 `store/workbench.ts:1177`、`:1718`、`:1930`、`:2055`）；它们完成后只落盘本地状态，不整轮 autoPush。

---

## 2. 触发策略（`src/sync/manager.ts` + `store/workbench.ts`）

| 触发 | 条件 | 行为 |
| --- | --- | --- |
| 启动注水后 | `hydrated` 且已配置 | 调用一次 `triggerAutoSync()`：未在同步、已配置、`autoPull` 为真、在线、`lastSyncAt === null` 或距上次 ≥ `AUTO_PULL_MIN_INTERVAL_MS`（5 分钟）→ `syncNow()` |
| 回到前台 | `visibilitychange` 且 `visibilityState === 'visible'` | 同上条件触发 |
| 恢复联网 | `online` 事件 | 同上条件触发；若离线期间有未推送改动且开启了 `autoPush`，Toast 提示「网络已恢复，正在同步本地改动…」 |
| 本地修改自动推送 | 每次 `persist()` 后 `scheduleAutoPush` | `autoPush` 为真、已配置、在线时：2.5s 去抖（`AUTO_PUSH_DEBOUNCE_MS = 2500`）后 `syncNow()`；若触发时正在同步则顺延再排一次 |
| 文档保存 / 恢复备份 / 待补校验命中 | `saveDocContent`、`importWorkspaceBackup`、`resolvePendingLinkCheck` | 直接 `scheduleAutoPush` |
| 手动同步 | 顶栏「立即同步」或同步设置抽屉 | `handleManualSync` → `syncNow()`；成功 Toast「同步完成」；未配置（`syncError` 含「请先配置」）直接打开 `SyncSheet`；其他失败 Toast 错误 |
| 测试连接 | `SyncSheet` 的「测试连接」 | `testConnection(config, transport)`：只调 `getBranch` 验证仓库、分支与令牌，不写任何数据 |

**状态点（`useSyncIndicator`）优先级**：`syncing` → `offline` → 未配置 → `syncError` → `dirty && pendingCount > 0`（待推送 N）→ `lastSyncAt === null`（尚未同步）→ `stale`（`> 48h`，橙）/ 正常（绿）。`pendingCount = dirtyShards.length + dirtyDocs.length`。

**自动推送不触发的场景**：离线、未配置、`autoPush` 关闭、正在同步（顺延）。所有写操作无论是否联网都先落本机并记脏，联网后由自动拉取（若 `autoPull`）或手动同步补推。

---

## 3. 合并规则（`src/domain/merge.ts`，与 PC 端同源）

| 对象 | 规则 |
| --- | --- |
| `tasks / projects / notes / stickies`（`mergeEntityArrays`） | 先按远端建 `id → 实体` 映射；再遍历本地，若不存在或 `local.updatedAt >= remote.updatedAt` 则取本地（**相等时本地优先**）；最后 `pruneExpiredTombstones` 丢弃 `now - deletedAt >= 3 天` 的墓碑 |
| `meta`（`mergeMeta`） | `lastOpenDate` 取字符串较大者；`lastExportAt` 取数学最大（0 → null）；`hasSample = local && remote`；`docOrder` 按 `docOrderUpdatedAt` 取新的一份为主、旧的一份补缺；`normalizeDocOrder` 拒绝非对象 / 数组项 / 重复项 / 空数组 |
| `stickies` | `mergeWorkspaces` 会合并，但 `attemptSync` 紧接着覆盖回本地值（移动端为空数组），永不写 `stickies.json` |
| 归一化（`normalizeWorkspace`） | 过滤无 `id` 项；`normalizeTask(activeProjIds)` 清理失效 `projectId`；`Project` 只保留基类 + `name`/`color`（`resolveProjectColor` 兜底）；`Note.tags` 去空截断 6 个；`hasSample` 按活跃 `_sample` 重算 |

**为什么不整文件覆盖**：两端改不同 `id` 时各自保留；同一 `id` 同时改则 `updatedAt` 新者赢（字段级不合并，属已知取舍）。墓碑 3 天避免一端删除的条目从另一端「复活」；超过 3 天后若另一端的旧副本仍带该条目，理论上可能复活——由两端都在 3 天内同步过保证，属设计边界。

**文档合并另走一套**：见 §5，不使用 LWW，采用「远端保留 + 本地另存冲突副本」。

---

## 4. 文档同步与冲突副本（`syncDirtyDocs`）

仅处理 `SyncState.dirtyDocs`（规范化去重后）。对每篇脏文档：

| 情形 | 判定 | 动作 |
| --- | --- | --- |
| 本地无缓存正文 | `cacheByPath.get(rel)` 为空 | 跳过（清除脏标记，防御性） |
| 远端不存在该文档 | `docsBaseShas[rel]` 空 | `putFile('docs/<rel>', content, { sha: null })` 重新创建；写回缓存 `sha = baseSha = 新 sha`、`dirty: false` |
| 仅本地改 | `local.baseSha === docsBaseShas[rel]` | `putFile(..., { sha: remoteSha })` 乐观锁更新；写回缓存 |
| 两端同改 | `local.baseSha !== remoteSha` | ① `buildConflictCopyRelPath` 生成 `<stem>.conflict-YYYYMMDD-HHMMSS.md`（重名顺延 `-2`…）→ `putFile('docs/<冲突副本>', 本地内容, { sha: null })`；② 冲突副本入 `conflicts`、`docsBaseShas` 并 `addDocToTree` 进本轮索引；③ 主文档缓存恢复为远端基线（`getBlobText(remoteSha)` 重新拉正文写缓存）；拉取失败则仅更新基线 sha、内容保持本地但不再标脏 |
| 单篇失败（任意网络 / 冲突错误） | 抛错被捕获 | 记入 `remainingDirty`，继续下一篇；落盘时保留 `dirtyDocs`，`dirty` 保持 true，下次同步重试 |

**冲突副本命名细节**：同目录；`<stem>` 为去掉 `.md` / `.markdown` 的文件名；时间戳为本地时间 `YYYYMMDD-HHMMSS`；`existingRelPaths` 为当前 `docsBaseShas` 的键 + 本轮已生成的副本（小写比较）。

**冲突提示**：`syncNow` 成功且 `result.conflicts.length > 0` 时 Toast「发现 N 篇文档两端同时修改，已生成冲突副本」。

**远端新增文档不主动下载**：目录索引已包含（`buildDocsIndexFromTree`），正文在用户点击阅读时按需拉取（`readDocContent` / `readHtmlDocContent` / `readDocBlob`）。

### 4.1 文档基线（`docsBaseShas` / `docUpdatedAt`）

- `docsBaseShas`：只记录受管文档（`isManageableDocPath`），键为相对 `docs/` 的 `relPath`；
- `docUpdatedAt`：复盘「知识库更新」统计依据。规则：上次同 sha 且已有时间 → 沿用；上次 sha 存在且变化 → 记 `now`；上次无 sha 但已有基线（仓库新增）→ 记 `now`；无基线但有历史时间 → 沿用；其余不记。Gitee / GitHub / GitLab 文件树均不提供 mtime，所以是「同步时发现变化的本地时间」，与 PC 的本地 mtime 口径在「本周期改过的文档」上对齐。

---

## 5. 知识库移动 / 重命名 / 删除的远端一致性

这两类操作**直接调 `RemoteClient` 写 / 删远端**（不走 `runSync`），因此有更严格的预检与失败补偿。

### 5.1 `moveDocEntry(srcRelPath, targetDirRelPath, insertHint?, newName?)`

1. **前置校验**：同步中拒绝（「同步进行中，请稍后再移动」）；源必须在 `docsTree` 中；目录不能移到自身或子目录；`sanitizeEntryName` 校验新名字；同目录同名 = 无变更；大小写不敏感查重（兼容 macOS / Windows 文件系统）；目录移动时「目标前缀下存在不属于源子树的条目」才算冲突。
2. **远端一致性预检**：`getBranch + getTree` 比对受影响文件在远端的 sha 与本地基线（`docsBaseShas` / `assetShas`），不一致则拒绝（提示先同步），避免覆盖 PC 端刚改的内容。
3. **读正文**：并发 8 读取受影响文档正文（优先本地缓存，缺则 `getFileContent`）。
4. **改链接**：深度变化时 `rewriteAttachmentRelativeDepth` 重写文档内附件相对路径；再依据 `linkIndex` + `shouldInspectDocForLinkRewrite` 精确挑选需要改链的引用文档并 `rewriteMdLinksInContent`；未命中索引的文档进入 `pendingLinkCheck`（打开阅读时本地补校验）。
5. **写新路径**：并发 3 写入。Markdown 用 `putFile`，资源文件用 `getBlobBytes + putBytes`；目录移动时迁移 `.keep` 占位（新目录写 `.keep`）。
6. **写回被改链文档**：失败项标记为脏文档，等待下次同步重试。
7. **删旧路径**：失败且非 404 的旧路径记入 `pendingDeletes`，下次同步 ⑥.5 补删。
8. **本地迁移**：IndexedDB 缓存键迁移（`docs` / `assets` / `docBlobs`）；重建 `docsTree`、`docOrder`、`pinnedDocs`、`linkIndex`、`pendingLinkCheck`；一次性落盘 `workspace / docsTree / syncState / pinnedDocs`。
9. **结果**：`{ ok, newRelPath, rewrittenCount, cleanupFailed, error? }`；成功 Toast 带「撤销」（6 秒窗口）。移动本身已写远端，不再触发整轮 autoPush。

### 5.2 `deleteDocEntry(relPath, isDir)`

1. 同步中拒绝；目标必须在索引中；未配置同步拒绝（提示先配置）；受影响文件缺远端基线 sha 拒绝（「请先同步后再试」）。
2. **远端预检**：`getBranch + getTree`，确认远端仍存在且 sha 等于本地基线；任一文件远端已变则拒绝（「在远端已有新改动，请先同步后再删除」）。
3. **目录删除额外收集**：远端树中位于被删目录下、不在索引里的文件（`.keep` 与 `docs/` 内图片资源，它们记录在 `assetShas`）。
4. **并发删除**：并发 3 路 `deleteFile`；404 视为已删忽略；其他失败路径记入 `pendingDeletes` 下次补删。
5. **本地清理**：索引、基线、`linkIndex`、`dirtyDocs`、缓存（`docs` / `assets` / `docBlobs`）、`docOrder`、`pinnedDocs`、`pendingLinkCheck` 中相关项一并清理。
6. **不入回收站**：远端 DELETE 不可逆，不做本地留存；界面二次确认（危险态 `ConfirmDialog`）。
7. 提交信息：`delete(anchor-mobile): <relPath>`。

### 5.3 `pendingDeletes` 的清理约束

同步 ⑥.5 只处理满足以下条件的路径：存在于当前远端树、以 `docs/` 开头、且不是 `docs/meta.json`；按远端当前 sha 删除。删除失败继续留在 `pendingDeletes`，`nextState.dirty` 保持 true。**不会删除 `docs/` 之外的任何路径**（防止越权）。

---

## 6. 多数据源 API 映射

### 6.1 `RemoteClient` 接口（8 方法）

```ts
interface RemoteClient {
  getBranch(branch: string): Promise<{ name: string; sha: string }>;
  getTree(sha: string): Promise<RemoteTreeEntry[]>;          // { path, sha, size, type }
  getBlobText(sha: string): Promise<string>;
  getBlobBytes(sha: string): Promise<Uint8Array>;
  getFileContent(path: string, branch: string): Promise<{ text: string; sha: string | null }>;
  putBytes(path: string, bytes: Uint8Array, opts: RemoteWriteOptions): Promise<{ sha: string | null }>;
  putFile(path: string, contentText: string, opts: RemoteWriteOptions): Promise<{ sha: string | null }>;
  deleteFile(path: string, opts: { branch: string; message: string; sha: string }): Promise<void>;
}
// RemoteWriteOptions = { branch: string; message: string; sha?: string | null }
```

`createRemoteClient(config, transport)` 先 `parseRepoPath(config.repo, config.provider)` 得 `{ owner, repo }`，再按 `provider` 返回 `GiteeClient` / `GitHubClient` / `GitLabClient`。业务层不直接 new 客户端。

### 6.2 三家 API 对照

| `RemoteClient` 方法 | Gitee（OpenAPI v5，`https://gitee.com/api/v5/`） | GitHub（REST v3，`https://api.github.com/`） | GitLab（API v4，`https://gitlab.com/api/v4/`） |
| --- | --- | --- | --- |
| 认证 | 查询参数 `access_token=<token>` | 头 `Authorization: Bearer`、`Accept: application/vnd.github+json`、`X-GitHub-Api-Version: 2022-11-28` | 头 `Authorization: Bearer`、`Accept: application/json` |
| 仓库标识 | `repos/{owner}/{repo}`（固定两段） | `repos/{owner}/{repo}`（固定两段） | `projects/{encodeURIComponent(owner/repo)}`（整段编码，支持 `group/sub/repo`） |
| 文件路径编码 | 逐段 `encodeURIComponent`，斜杠保留 | 逐段 `encodeURIComponent`，斜杠保留 | **整条路径编码为单个片段**（斜杠也编码） |
| `getBranch` | `GET repos/{o}/{r}/branches/{encodeURIComponent(branch)}` → `commit.sha` | `GET repos/{o}/{r}/branches/{encodeURIComponent(branch)}` → `commit.sha` | `GET projects/{id}/repository/branches/{encodeURIComponent(branch)}` → `commit.id` |
| `getTree` | `GET repos/{o}/{r}/git/trees/{sha}?recursive=1`；`tree[]` 项 `path/sha/size/type` | `GET repos/{o}/{r}/git/trees/{sha}?recursive=1`；**`truncated: true` 直接抛 `SyncError('server')`** | `GET projects/{id}/repository/tree?ref={sha}&recursive=true&per_page=100&page=N` 循环分页（`list.length < 100` 结束；超过 1000 页报错）；项 `id` 作 sha、`size` 缺失填 0 |
| `getBlobText` / `getBlobBytes` | `GET repos/{o}/{r}/git/blobs/{sha}` → `content`（base64） | 同左（`git/blobs/{sha}`） | `GET projects/{id}/repository/blobs/{sha}` → `content`（base64） |
| `getFileContent` | `GET repos/{o}/{r}/contents/{path}?ref={branch}` → `content`(base64) + `sha` | `GET repos/{o}/{r}/contents/{path}?ref={branch}`；1MB 内 `content` 为 base64，**>1MB 时 `content` 为空 → 回退 `getBlobText(sha)`** | `GET projects/{id}/repository/files/{encode(path)}?ref={branch}` → `content`(base64) + `blob_id`；`content` 空时回退 `getBlobText(blob_id)` |
| `putFile` / `putBytes` | 无 `sha` → `POST .../contents/{path}`；有 `sha` → `PUT` 带 `sha`；body `{ content(base64), message, branch }`；返回 `content.sha` | ≤1MB：`PUT .../contents/{path}` body `{ message, content(base64), branch, sha? }`；返回 `content.sha`。<br>**>1MB：走 Git Data API**（见 §6.3） | 无 `sha` → `POST .../repository/files/{path}`（已存在返回 400 且含 `already exists` → conflict）；有 `sha` → 先 `getFileMeta` 校验 `blob_id === sha`，再 `PUT` 带 `last_commit_id` 乐观锁；写入后**回查 `blob_id`** 作为返回 sha |
| `deleteFile` | `DELETE .../contents/{path}?sha=&message=&branch=`（参数走查询串） | `DELETE .../contents/{path}`，body `{ message, sha, branch }` | 先 `getFileMeta` 校验 `blob_id === sha`，再 `DELETE .../repository/files/{path}`，body `{ branch, commit_message, last_commit_id? }` |

**统一约定**

- `encodeRepoFilePath(path)`：逐段编码（Gitee / GitHub）；GitLab 用整段 `encodeURIComponent`；
- 所有请求经 `HttpTransport.request({ method, path, query?, headers?, body? })`；`Accept: application/json`，有 body 时 `Content-Type: application/json`；调用方 `headers` 同名覆盖；
- 响应解析：JSON 优先；非 JSON 包成 `{ message: text.slice(0, 300) }`；空响应 `null`；
- 响应头键统一小写，供 `mapRemoteHttpError` 读 `x-ratelimit-remaining` / `x-ratelimit-reset`。

### 6.3 GitHub 大文件写入（Git Data API，`MAX_CONTENTS_BYTES = 1 MiB`）

`bytes.byteLength > 1MB` 时 `writeViaGitData(path, bytes, opts)`，最多 `MAX_REF_ATTEMPTS = 3` 次：

1. `GET repos/{o}/{r}/git/ref/heads/{encode(branch)}` → HEAD commit `sha`（分支不存在抛 `not_found`）；
2. `GET repos/{o}/{r}/git/commits/{parentSha}` → base tree `sha`；
3. `POST repos/{o}/{r}/git/blobs` body `{ content(base64), encoding: 'base64' }` → blob sha；
4. `POST repos/{o}/{r}/git/trees` body `{ base_tree: baseTreeSha, tree: [{ path, mode: '100644', type: 'blob', sha: blobSha }] }` → new tree sha；
5. `POST repos/{o}/{r}/git/commits` body `{ message, tree: newTreeSha, parents: [parentSha] }` → commit sha；
6. `PATCH repos/{o}/{r}/git/refs/heads/{encode(branch)}` body `{ sha: commitSha, force: false }`（非快进会被拒）；
7. 第 6 步遇 422 / 409 / `conflict` 时重试（重新拉 HEAD 作为父提交）；返回 `{ sha: blobSha }`（与文件树口径一致）。

> 代价：每个大文件多 4–5 个请求（ref、commit、blob、tree、commit、PATCH）；任一步失败整次写入失败（已建的 blob / tree / commit 成为不可达对象，GitHub 会定期回收）。
> 读取 >1MB：`getFileContent` 的 `content` 为空（`encoding: 'none'`）时回退 `git/blobs/{sha}`；`getBlobText` / `getBlobBytes` 走 `git/blobs`，无 1MB 限制。

**其他 GitHub 约束**：`getTree` 的 `truncated: true` 直接抛错（「仓库文件过多，请精简仓库后再试」），不拿残缺树继续同步；未认证配额 60 次/小时，403 且 `x-ratelimit-remaining: 0` 归类为限流而非认证失败。

### 6.4 GitLab 约束

- **仅 `gitlab.com`**：`API_BASE.gitlab = 'https://gitlab.com/api/v4/'`，不支持自建实例；
- 项目全路径 `owner/repo` 整段 `encodeURIComponent`；`parseRepoPath` 支持两段及以上（`group/sub/repo`），`owner` 为除最后一段外的整段组路径；
- 树分页每页 100，最多循环 1000 页（超出报错「仓库文件过多」）；
- 乐观锁基于 `blob_id`（内容 id）与 `last_commit_id`（最近修改该文件的提交 id），不是单一的 sha；写 / 删前都先 `getFileMeta` 校验，避免覆盖并发写入；
- 400 且消息含 `already exists` / `changed` / `outdated` / `last_commit_id` / `has been modified` / `does not match` → 映射为 `conflict`（引擎整轮重试）；
- 写文件响应不带新 sha，写完回查 `blob_id`（多 1 个请求）。

### 6.5 路径解析（`src/sync/repoPath.ts`）

| 规则 | 说明 |
| --- | --- |
| `normalizeRepoPath(input, provider='gitee')` | `trim`；去 `?` / `#` 之后；**仅剥离当前数据源域名**（`gitee.com` / `github.com` / `gitlab.com`）的 `https?://`、`www.`、`git@host:` 前缀；去 `.git` 后缀；去首尾 `/` |
| `parseRepoPath(repo, provider)` | 分段：Gitee / GitHub 必须恰好 2 段；GitLab 2 段及以上；每段 `^[A-Za-z0-9._-]+$`；整体不含空白；非法抛 `SyncError('config')`，文案含示例（`owner/repo` 或 `group/sub/repo`）并提示「可直接粘贴仓库地址，但不要填源码仓库」 |
| 返回 | `{ owner, repo }`：两段时 `owner=第一段`、`repo=第二段`；GitLab 多级时 `owner=前面全部`、`repo=最后一段` |

**为什么只剥离自家域名**：用户把 GitHub 地址贴到 Gitee 配置里时，不应悄悄把 `github.com/owner/repo` 当成路径；保留原串后 `parseRepoPath` 会因含 `/` 且段数超限（Gitee/GitHub 固定两段）或字符不合法直接报错，提示填错平台。

---

## 7. 传输通道与同源代理

### 7.1 通道选择（`createTransport(provider='gitee')`）

| 条件 | 通道 | 行为 |
| --- | --- | --- |
| `provider === 'gitee'` 且 非 Capacitor 原生 | `ProxyTransport`（`kind: 'proxy'`） | `fetch('/api/gitee/<path><query>')`；自动附 `sharecode`（若 `readSharecode()` 有值）；网络异常抛 `SyncError('network')` |
| `provider === 'gitee'` 且 Capacitor 原生（`Capacitor.isNativePlatform()`） | `CapacitorTransport`（`kind: 'capacitor'`） | `CapacitorHttp.request` 直连 `https://gitee.com/api/v5/`，无 CORS |
| `provider === 'github' \| 'gitlab'` | `DirectTransport`（`kind: 'direct'`） | 浏览器走 `fetch` 直连 `api.github.com` / `gitlab.com/api/v4`；原生走 `CapacitorHttp` 直连（判断 `isCapacitorNative()`） |

- `CapacitorHttp` 实例从 `globalThis.Capacitor.Plugins.CapacitorHttp` 取，兼容 `globalThis.CapacitorHttp`（旧形态）；取不到抛 `SyncError('network', ...)`；
- 原生响应 `data` 若为字符串则尝试 `JSON.parse`；
- `readSharecode()`：优先读当前 URL `?sharecode=`（并写入 `anchor_sharecode_v1`），否则读 `localStorage`；只在 `window` 存在时生效。

### 7.2 同源代理安全约束（`server.mjs` 与 `functions/api/gitee/[[path]].js` 逐条对齐）

| # | 约束 | 实现 |
| --- | --- | --- |
| 1 | 上游写死 | `UPSTREAM_BASE = 'https://gitee.com/api/v5/'`，不接受客户端传入目标 URL |
| 2 | 方法白名单 | `GET / POST / PUT / DELETE / OPTIONS`；`OPTIONS` 直接 204 带 CORS 预检头；其余 405 |
| 3 | 第一道路径校验 | 取 `/api/gitee/` 之后子路径；空、含 `..`、以 `http` 开头、以 `//` 开头 → 400 |
| 4 | 第二道解码校验 | `decodeURIComponent` 失败或含 `..`、`\`、以 `/` 开头 → 400（拦 `%2e%2e`、`..%2F`） |
| 5 | 目标强制校验 | `new URL(subPath, UPSTREAM_BASE)` 后 `origin === 'https://gitee.com'` 且 `pathname.startsWith('/api/v5/')`，否则 403 |
| 6 | 剔除 `sharecode` | 转发前 `URLSearchParams.delete('sharecode')`，不把分享码带给上游 |
| 7 | 请求头最小透传 | 仅 `content-type`、`authorization`；补 `accept: application/json`、`user-agent: Anchor-Mobile-PWA/1.0`；不转发 Cookie / Host |
| 8 | 响应头处理 | 删除 `content-encoding` 与 `content-length`（运行时 fetch 已解压，不删会被浏览器二次解码，直接 `Failed to fetch`）；强制 `Cache-Control: no-store` |
| 9 | 错误不泄露 | 上游异常统一 502 `{ error: 'Upstream Gitee request failed' }`；不打印令牌、Authorization 或请求体 |
| 10 | 重定向 | `redirect: 'follow'` |

**`server.mjs` 额外职责**：静态托管 `dist/`（仅 `GET` / `HEAD`，其他方法 405）；MIME 表含 `.mjs` → `text/javascript`（PDF.js worker）；静态路径越界（`normalize(join(dist, rel))` 不在 `dist/` 前缀内）回退 `index.html`，不存在也回退 `index.html`（SPA 刷新）；静态响应 `Cache-Control: no-cache`；`/api/gitee/` 之外的非 GET/HEAD 一律 405；监听 `HOST`（默认 `0.0.0.0`）与 `PORT`（默认 3000）；未预期异常 500，不把堆栈写进响应。

**`functions/api/gitee/[[path]].js` 额外说明**：`onRequest(context)` 形态，与 `server.mjs` 逐条同源；`edgeone.json` 负责 `/api/gitee/*` 重写与 SPA 回退，`public/_routes.json` 仅让 `/api/gitee/*` 走 Pages Functions（其余静态资源不消耗函数额度）。

---

## 8. 错误码、重试与提示

### 8.1 `SyncError`

```ts
class SyncError extends Error {
  status: number;   // HTTP 状态码；网络错误 / 配置错误为 0
  code: 'config' | 'auth' | 'not_found' | 'conflict' | 'network' | 'server' | 'unknown';
}
```

### 8.2 状态码 → 错误码（`mapRemoteHttpError(provider, status, data, fallback, headers)`）

| 条件 | code | 文案前缀 | 是否触发整轮重试 |
| --- | --- | --- | --- |
| `403` 且 `x-ratelimit-remaining: 0` | `server` | `<数据源> 接口限流：配额已用尽，请稍后重试（重置时间戳 …）` | 否 |
| `429` | `server` | `<数据源> 接口限流：<msg>` | 否 |
| `401` / `403` | `auth` | `认证失败：<msg>` | 否 |
| `404` | `not_found` | `资源不存在：<msg>` | 否 |
| `409` / `422` | `conflict` | `远端内容已变化：<msg>` | **是**（整轮重试） |
| `>= 500` | `server` | `<数据源> 服务异常：<msg>` | 否 |
| 其他 | `unknown` | `<数据源> 请求失败：<msg>` | 否 |
| 网络异常（fetch / CapacitorHttp 抛错） | `network` | `网络请求失败：…` / `原生请求失败：…` | 否 |
| 仓库或令牌为空 | `config` | `请先填写 <数据源> 仓库路径与私人令牌` | — |
| 仓库路径格式非法 | `config` | `仓库路径格式应为 …（例如 …）…` | — |
| GitLab `400` 且消息属于并发冲突关键词 | `conflict` | `远端内容已变化：<msg>` | **是** |

**Gitee 客户端差异**：`GiteeClient` 使用本地 `toSyncError(status, data, fallback)`（不读限流头、不含数据源名），状态码映射与上表一致（401/403 → auth、404 → not_found、409/422 → conflict、≥500 → server、其余 unknown），文案为 `Gitee 服务异常：…` / `Gitee 请求失败：…`。这是 v1.5.0 保留的旧路径，文案略有差异不影响行为。

### 8.3 重试与配额

| 项 | 值 | 位置 |
| --- | --- | --- |
| 整轮同步冲突重试 | `MAX_PUSH_ATTEMPTS = 3`（首次 + 2 次重试）；仅对 `status === 409 \|\| status === 422 \|\| code === 'conflict'` 重试，且每轮从 `getBranch + getTree` 重新开始 | `engine.ts` `runSync` / `isRetryableConflict` |
| GitHub 大文件 ref 冲突重试 | `MAX_REF_ATTEMPTS = 3`（仅 PATCH ref 被拒时重新拉 HEAD） | `github.ts` |
| GitHub Contents 单文件上限 | `MAX_CONTENTS_BYTES = 1 MiB`（`1024 * 1024`） | `github.ts` |
| GitLab 树分页 | `TREE_PAGE_SIZE = 100`，上限 1000 页 | `gitlab.ts` |
| 自动拉取最小间隔 | `AUTO_PULL_MIN_INTERVAL_MS = 5 * 60 * 1000` | `manager.ts` |
| 自动推送去抖 | `AUTO_PUSH_DEBOUNCE_MS = 2500` | `store/workbench.ts` |
| 备份 / 清理提示 | 清理文档缓存保留 `dirty` 文档；`clearAllLocalData` 清四 store + 两个 localStorage 键 | `storage/db.ts` |

**失败后的状态**：`syncNow` 捕获异常写 `syncError`（界面状态点变红并显示文案），保留 `dirtyShards` / `dirtyDocs` / `pendingDeletes` 供下次重试；`syncing` 复位为 false。`clearSyncError` 可手动清除错误显示。

### 8.4 排障速查

| 现象 | 优先检查 |
| --- | --- |
| `认证失败：…` | 令牌是否过期 / 复制带空格 / 权限不足（Gitee `projects`；GitHub Contents 读写；GitLab `read_repository` + `write_repository`） |
| `资源不存在：…` | 仓库路径或分支名；GitLab 是否用全路径；仓库是否为空仓（需先有提交 / 分支） |
| `远端内容已变化：…` 且重试 3 次仍失败 | PC 端持续写入，稍后重试；或本地基线异常，先手动同步一次 |
| GitHub 接口限流 | 未认证仅 60 次/小时；确认令牌有效（认证后 5000 次/小时）；等待 `x-ratelimit-reset` |
| 文件树 truncated（GitHub） | 仓库文件过多；精简仓库或换仓库 |
| 浏览器 CORS / Failed to fetch（Gitee） | 是否误用直连；部署环境是否提供 `/api/gitee/*`（`server.mjs` 或边缘函数）；响应是否带 `content-encoding` |
| iOS 主屏 PWA 接口 403 | `anchor_sharecode_v1` 是否写入；`ProxyTransport` 是否附 sharecode；`server.mjs` 是否剔除 sharecode 后转发 |
| 文档缓存反复变脏 / 冲突副本不断出现 | 两端是否在同时编辑同一篇；查看 `docsBaseShas` 与缓存 `baseSha` 是否一致 |

---

## 9. 同步相关单测索引

| 文件 | 用例数 | 覆盖 |
| --- | ---: | --- |
| `src/sync/__tests__/engine.test.ts` | 27 | Pull / Merge / Push、增量、stickies 保护、冲突重试、文档冲突副本、pendingDeletes、docsTree 构建、testConnection |
| `src/sync/__tests__/github.test.ts` | 13 | 认证头、contents 读写、大文件 Git Data API、truncated、限流归类 |
| `src/sync/__tests__/gitlab.test.ts` | 16 | 整段编码、分页、blob_id / last_commit_id 乐观锁、400 冲突映射 |
| `src/sync/__tests__/remote.test.ts` | 13 | 错误映射、编解码、工厂选型 |
| `src/sync/__tests__/transport.test.ts` | 11 | 通道选择、sharecode 附加、响应解析 |
| `src/sync/__tests__/repoPath.test.ts` | 7 | 归一化（仅自家域名）、两段 / 多段校验 |

详见 [TESTING.md](./TESTING.md)。
