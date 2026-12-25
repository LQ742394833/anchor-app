# 发布手册（RELEASE）

> 基线：v1.8.0（`package.json` `version` = `1.8.0`、`src/domain/changelog.ts` 首条 = `1.8.0`）。本文是一次正式发版的完整操作手册：改哪里、按什么顺序、怎么验、出问题怎么退。
> 配套：[DEPLOYMENT.md](./DEPLOYMENT.md)（部署环境与排错）、[TESTING.md](./TESTING.md)（发版前测试与手工验收）、[DEVELOPMENT.md](./DEVELOPMENT.md)（依赖与提交约定）。

---

## 0. 一图看发版

```mermaid
flowchart LR
    A["1. 改代码 + 更新文档"] --> B["2. 三处版本号同步"]
    B --> C["3. typecheck / test / build"]
    C --> D["4. 覆盖部署线上 PWA（WorkBuddy）"]
    D --> E["5. git add -A && commit && push origin master"]
    E --> F["6. git tag vX.Y.Z && git push origin vX.Y.Z"]
    F --> G["7. GitHub Actions 构建签名 APK + 创建 Release"]
    G --> H["8. 发布后验证（Actions / Releases / 线上 PWA）"]
    H --> I["9. 记录变更与令牌吊销提醒"]
```

> 顺序说明：**先部署 PWA，再提交推送**，这样提交里包含的就是已上线的那一版产物对应源码；`git tag` 必须在 `push master` 之后推送，否则 CI 可能 checkout 到不含本次提交的引用。

---

## 1. 发版前检查

### 1.1 代码与文档

- [ ] 功能改动已完成，且 `docs/` 相关文档已同步（见 [DEVELOPMENT.md](./DEVELOPMENT.md) §7 的对照表）；
- [ ] 若改动了数据契约 / 同步协议，已确认与 PC 端兼容（[DATA-MODEL.md](./DATA-MODEL.md) §1）；
- [ ] `package-lock.json` 里没有内网镜像（`resolved` 全部 `https://registry.npmjs.org/`）；
- [ ] 没有误提交 `android/anchor-release.jks`、`android/keystore.properties`、`dist/`、`.env*`。

### 1.2 三项验证

```bash
cd anchor-app
npx tsc --noEmit          # 类型检查
npx vitest run            # 33 文件 / 298 用例应全绿（约 12 秒）
npm run build             # tsc --noEmit && vite build
```

- `build` 偶尔第一次报 `emptyDir` 被占用（Windows 下 dist 目录被预览/SW 占用），重跑即可；
- 构建成功后可顺手核对产物：`dist/` 约 4.4 MB，`dist/sw.js` 预缓存 **41** 条 URL，`dist/pdf-cmaps/` 已复制。

```bash
du -sh dist                                  # 约 4.4M
grep -o 'url:"[^"]*"' dist/sw.js | wc -l    # 41
ls dist/pdf-cmaps | head                     # .bcmap 文件
```

### 1.3 手工验收

按 [TESTING.md](./TESTING.md) §4 的清单挑与本次改动相关的部分执行；发版至少覆盖：PWA 三态主题与自动更新、同步三数据源之一「测试连接」、一次双端同步、Android 覆盖安装（若本次涉及原生/CI 改动）。

---

## 2. 版本号与更新日志

### 2.1 版本号三处同步（必须一致）

| 位置 | 字段 | 当前值 |
| --- | --- | --- |
| `package.json` | `"version"` | `1.8.0` |
| `src/domain/changelog.ts` | `CHANGELOG[0].version` | `'1.8.0'` |
| `README.md` | 顶部徽章 / 文中版本引用 / `docs/README.md` 顶部基线 | `1.8.0` |

> `vite.config.ts` 构建期把 `package.json` 的 `version` 注入 `import.meta.env.VITE_APP_VERSION`（CI 会用 tag 派生的版本覆盖）；`services/updater.ts` 的 `getAppVersionNumber / formatCurrentVersion` 读取它用于「关于锚点」与更新检查比较。**`changelog.ts` 首条找不到当前版本时，设置页「更新日志」的「当前版本」徽标会失效**。

### 2.2 追加 changelog 条目（`src/domain/changelog.ts`）

结构：`CHANGELOG` 按版本倒序，**新条目加到数组头部**；`CHANGELOG_TYPE_LABEL` 已固定 `feat → 新增`、`fix → 修复`、`opt → 优化`。

```ts
{
  version: '1.8.0',              // 不带前导 v，与 package.json 一致
  date: 'YYYY-MM-DD',            // 发布日期（本地日期）
  title: '一句话概括本版主题',
  items: [
    { type: 'feat', text: '面向用户的能力描述，不用内部实现术语' },
    { type: 'fix',  text: '修了什么现象' },
    { type: 'opt',  text: '体验 / 性能上的改进' },
  ],
},
```

- 条目写法参考已有 7 条（`1.5.0` 6 条、`1.4.0`、`1.3.1`、`1.3.0`、`1.2.0`、`1.1.0`、`1.0.1`）；每条一个用户可感知的改动点，不写文件名与函数名；
- 当前历史全部 7 条的 `date`：`1.5.0 / 1.4.0 / 1.3.1 / 1.3.0 / 1.2.0 / 1.1.0` 为 `2026-12-24`，`1.0.1` 为 `2026-12-23`；
- 不需要「未发布」区段：未发版的改动不进 `CHANGELOG`（设置页会把它当作已发布内容展示）。

### 2.3 是否需要发版

- 用户可感知的改动（新功能、行为变化、修复、体验优化）→ 发版并写 changelog；
- 纯文档、注释、测试、内部重构（用户无感知）→ 可只提交不切版本；若合并到下一次发版，changelog 合并写即可。

---

## 3. 发布 PWA（线上托管）

### 3.1 托管信息（固定，不要改）

| 项 | 值 |
| --- | --- |
| 线上地址 | `https://anchor-mobile.app.workbuddy.host/?sharecode=5WO5JN5GD6` |
| appName | `锚点Anchor移动端` |
| domainPrefix | `anchor-mobile` |
| installCmd | `npm ci` |
| startCmd | `npm run build && node server.mjs` |
| 是否需要重新发布 | 每次发版都要覆盖同一链接（`userAskedToPublish: true`） |

- 托管运行的是 `server.mjs`：静态托管 `dist/` + `/api/gitee/*` 同源转发（Gitee 之外的数据源由客户端直连官方 API，不经代理）；端口读平台注入的 `PORT`（缺省 3000），监听 `0.0.0.0`。
- `sharecode` 是托管网关的访问码：首帧脚本会把它记进 `localStorage['anchor_sharecode_v1']` 并加到 `apple-touch-icon` 等图标链接上；`server.mjs` 与边缘函数转发 Gitee 时会**剔除** `sharecode` 查询参数，避免泄露给上游。
- 若平台要求重新走一次部署流程（不会自动跟随 master）：在项目根目录重新执行托管部署（`installCmd: npm ci`、`startCmd: npm run build && node server.mjs`），确认返回同一地址且带 `sharecode`。
- PWA 更新方式：`vite-plugin-pwa` 配置 `registerType: 'autoUpdate'`、`clientsClaim: true`、`skipWaiting: true`、`cleanupOutdatedCaches: true` —— 新版本部署后用户**重开或下拉刷新**即可自动切换到新 SW，不需要手动清缓存。「关于锚点」页：PWA 显示自动更新提示；Android 原生壳显示「检查更新」按钮（见 §4.4 与 `SettingsSheet` 的「关于锚点」子页）。

### 3.2 首次或重建环境时的托管自检

1. 打开线上地址（带 `sharecode`），首屏正常渲染，无诊断页；
2. 顶栏同步 / 设置 → 检查「关于锚点」版本号 = 新版本号；
3. 在浏览器 DevTools → Application → Service Workers 确认新 SW 已激活；
4. 用无痕窗口访问 **不带** `sharecode` 的地址应被网关拒绝（验证访问码生效）。

---

## 4. 提交、打标签、自动构建 APK

### 4.1 提交与推送

```bash
cd D:/workspace/anchor/anchor-app
git add -A
git status                        # 确认没有密钥、dist、临时文件
git commit -m "feat(mobile): 简述本次改动 vX.Y.Z"
git push origin master
```

- 主分支是 `master`（仓库 `https://github.com/LQ742394833/anchor-app.git`）；提交信息风格 `feat|fix|docs|chore(scope): 摘要`。

### 4.2 打 tag 触发 Android Release

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

CI（`.github/workflows/android-release.yml`，名称 **Android Release**）在 `push tags: v*` 时执行：

| 步骤 | 内容 |
| --- | --- |
| 触发 | `push` tag `v*`（完整构建 + 创建 GitHub Release）；`workflow_dispatch`（手动：只构建并上传 artifacts，**不创建 Release**，可填 `versionCode` / `versionName`） |
| 环境 | `ubuntu-latest`，`permissions: contents: write`，Node 22（`cache: npm`），`npm ci` |
| 版本计算 | tag `vX.Y.Z` → `versionName = X.Y.Z`、`versionCode = X*10000 + Y*100 + Z`；手动触发缺省 `1.0.<run_number>` / `1000 + run_number`；`VITE_APP_VERSION` / `VITE_APP_VERSION_CODE` 先注入 Web 构建，再以 `ANDROID_VERSION_CODE` / `ANDROID_VERSION_NAME` 传给 Gradle |
| Web 构建 | `npm run build` |
| JDK / SDK | temurin **21**；复用 runner 预装 Android SDK，缺 `platforms/android-35` 时用 `sdkmanager` 补装 `platforms;android-35` `build-tools;35.0.0` |
| 同步原生工程 | `npx cap sync android` |
| 还原签名 | Secrets → `android/anchor-release.jks`（base64 解码）与 `android/keystore.properties`（逐行 `printf`，避免密码特殊字符被二次解析） |
| 构建 | `chmod +x android/gradlew`；`cd android && ./gradlew assembleRelease --no-daemon` |
| 产物 | `anchor-mobile-v<version>.apk` + `apk.sha256`（`sha256sum`） |
| 上传 | `actions/upload-artifact@v4`，保留 **30 天** |
| 发布 | tag 触发时 `softprops/action-gh-release@v2`（`generate_release_notes: true`，非草稿非预发布） |
| 清理 | `if: always()` 删除 `android/anchor-release.jks` 与 `android/keystore.properties` |

> 版本号映射示例：`v1.5.0` → `versionCode = 1*10000 + 5*100 + 0 = 10500`。Android 要求新包 `versionCode` 严格递增——**补丁位不足 100**，`v1.5.100` 会与 `v1.8.0` 冲突（`10600`），补丁号不要超过 99。

### 4.3 签名密钥与 Secrets

| Secret | 内容 | 说明 |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `anchor-release.jks` 的 base64（单行） | 缺失时 CI 直接报错退出（`缺少 Secrets.ANDROID_KEYSTORE_BASE64`） |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 口令 | 写入 `storePassword` |
| `ANDROID_KEY_ALIAS` | 密钥别名（当前 `anchor`） | 写入 `keyAlias` |
| `ANDROID_KEY_PASSWORD` | 密钥口令 | 写入 `keyPassword` |

- 本地备份位置：`D:/workspace/anchor/secrets/`（`anchor-release.jks`、`keystore.properties`、记录了 4 个 Secret 的说明文件——**该目录不能入库、不能外传**）；`android/app/build.gradle` 只在 `android/keystore.properties` 存在时启用 release 签名配置，本地无该文件时打出来的 release 包未签名（仅调试用 `assembleDebug` 即可）。
- 密钥当前为 RSA 4096、有效期 10000 天（`CN=Anchor Mobile`）。
- **密钥丢失 = 无法覆盖升级**：Android 只允许同签名包覆盖安装，换密钥后老用户只能卸载重装（本地未同步数据会丢）。因此：备份 `secrets/` 目录到离线介质；更换密钥前确认没有未同步数据；吊销 / 更换密钥需在 Release Notes 里明确提示用户先同步再重装。

### 4.4 发版后的 APK 验证

1. 打开 `https://github.com/LQ742394833/anchor-app/actions` → 最新 **Android Release** 运行应为 **SUCCESS**；
2. 打开 `https://github.com/LQ742394833/anchor-app/releases` → 最新 Release 含 `anchor-mobile-vX.Y.Z.apk` 与 `apk.sha256`；
3. 下载 APK 校验：`sha256sum anchor-mobile-vX.Y.Z.apk` 与 Release 里的 `apk.sha256` 一致；
4. 手机覆盖安装 → 「关于锚点」显示 `vX.Y.Z`，「更新日志」顶部为 `X.Y.Z`；
5. App 内更新检查：`services/updater.ts` 读 GitHub `releases/latest`（仓库 `LQ742394833/anchor-app`），仅原生壳（`isNativeShell()`）提示，用户忽略某版本后记入 `localStorage['anchor_mobile_update_ignored_v1']`。

### 4.5 手动触发（不开 Release，只验证构建）

GitHub → Actions → Android Release → **Run workflow**（可留空版本，自动 `1.0.<run_number>` / `1000 + run_number`）→ 下载 artifacts 验证。用于改 CI 后先验证，再决定是否打 tag。

---

## 5. 发布后验证（PWA 侧）

- [ ] 线上地址（带 `sharecode`）可打开，首屏无闪白，默认外观为「自动 · 满船星河 · 航标绿 · 正常」；
- [ ] 「设置 → 关于锚点」显示新版本号；「更新日志」首条为新版本且有「当前版本 / 最新」徽标；
- [ ] 旧版本已打开的 PWA：下拉刷新或重开一次后切到新版本（autoUpdate）；
- [ ] 三数据源同步设置页：标题与令牌说明正确；三项同步功能任一可用（测试连接返回成功）；
- [ ] 若本次改动涉及代理（`server.mjs`）：验证 `/api/gitee/...` 正常返回，且上游不带 `sharecode`；
- [ ] 若本次改动涉及 Android：按 §4.4 验证。

---

## 6. 回滚与补救

| 情况 | 处理 |
| --- | --- |
| **线上 PWA 出问题** | 用上一版源码重新走 §3 的覆盖部署（`git revert` 或 `git checkout <上一 tag>` 后 `npm run build`），用户 autoUpdate 自动回退；若托管平台支持版本回退，直接切到上一部署版本 |
| **APK 构建失败** | 看 Actions 日志：`Secrets` 缺失 → 补 Secrets；`platforms/android-35` 缺失 → 确认补装步骤生效；Gradle 版本冲突 → 检查 `android/` 是否被同步产物误改；不改 tag（见下条） |
| **APK 发错版本** | **不要强推同一个 tag**（`git tag -f` + `push --force` 会让已下载用户与新资产版本号相同）。应发一个新补丁版本（如 `v1.5.1`）修复；在旧 Release 上手动标记 / 说明，必要时删除该 Release 资产 |
| **签名泄露 / 丢失** | 泄露：立即在本地重新生成 keystore、更新 4 个 Secrets、发新版本并提示用户卸载重装；丢失：同上，并在 Release Notes 说明需卸载重装（提醒用户先同步数据） |
| **数据安全事故（仓库被改坏）** | 移动端从不写 `stickies.json` 等 PC 专属文件；恢复方式是从 PC 端或 Git 历史恢复仓库（`git revert` 提交即可，移动端下次同步会重新拉取） |

---

## 7. 令牌与凭据提醒

- 发版说明里提醒用户：**如果本次同步相关逻辑变化，建议到对应平台吊销旧令牌并重新生成**（Gitee `projects`、GitHub Fine-grained Contents 读写 / Classic `repo`、GitLab `read_repository` + `write_repository`，仅 `gitlab.com`）；
- 令牌只在用户本机（IndexedDB `kv.syncConfig` + `localStorage['anchor_mobile_sync_v1']` 镜像），不写仓库、不进日志、不上传第三方；
- 备份导出文件（`anchor-mobile-backup` v1）**不含**同步令牌、`syncState` 与缓存数据，分享备份文件是安全的；
- 本仓库与 `secrets/` 目录不得提交任何真实令牌或密钥；文档与 Release Notes 中也不要出现口令。

---

## 8. 发版记录

- 每次发版后追加当日记录到工作区记忆（`.workbuddy/memory/YYYY-MM-DD.md`，包含版本号、改动摘要、线上链接、Release 链接、验证结果）；
- 同步更新 `docs/README.md` 顶部基线版本与 `README.md` 中的版本引用；
- 本次（v1.5.0）已发布：PWA 线上地址与 GitHub Release（`anchor-mobile-v1.5.0.apk`）。

---

## 9. 速查命令

```bash
# 发版前三件套
npx tsc --noEmit && npx vitest run && npm run build

# 版本号核对（应三处一致）
grep '"version"' package.json
grep -n "version: '" src/domain/changelog.ts | head -1
grep -n "1.5.0" README.md | head -3

# 提交 + 打标签
git add -A && git commit -m "feat(mobile): … vX.Y.Z" && git push origin master
git tag vX.Y.Z && git push origin vX.Y.Z

# 查看 tag 对应的 CI
# https://github.com/LQ742394833/anchor-app/actions
```
