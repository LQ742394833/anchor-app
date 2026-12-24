import { isNewerVersion } from '@/domain/semver';

/**
 * Android 端应用更新检查服务（GitHub Releases 作版本清单与下载源）。
 *
 * 适用场景：
 * - 仅 Capacitor 原生容器（Android APK）需要「整包更新」；PWA / 浏览器由 Service Worker 自动更新，不走这里。
 * - 版本号来自构建期注入的 `VITE_APP_VERSION` / `VITE_APP_VERSION_CODE`（见 vite.config.ts 与 CI workflow）。
 *
 * GitHub Releases 约定：
 * - `tag_name` 形如 `v1.2.3`；
 * - 资产中匹配 `anchor-mobile-v*.apk` 的 `browser_download_url` 即安装包地址；
 * - 仓库必须公开（未鉴权访问 API / 下载），私有仓库需改为自建清单接口。
 *
 * 协作对象：App.tsx 启动后调用 `checkForAppUpdate`；App 内联更新提示条展示并引导下载。
 */

/** 移动端 GitHub 仓库（与 PC 端独立，镜像为同一 Gitee 数据源） */
export const RELEASE_REPO_SLUG = 'LQ742394833/anchor-app';

/** GitHub Releases API 最新发布地址 */
export const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASE_REPO_SLUG}/releases/latest`;

/** Releases 页面兜底地址（API 限流 / 资产缺失时跳这里手动下载） */
export const RELEASES_PAGE_URL = `https://github.com/${RELEASE_REPO_SLUG}/releases/latest`;

/** 构建期注入的应用版本号（vite.config.ts define）；未知时为 '0.0.0' */
export const APP_VERSION: string = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0';

/** 构建期注入的 versionCode（Android 用）；未知时为 0 */
export const APP_VERSION_CODE: number = Number(
  (import.meta.env.VITE_APP_VERSION_CODE as string | undefined) ?? 0,
);

/** 「忽略此版本」的本机持久化键（仅本机，不写 meta.json，不随同步进仓库） */
export const IGNORED_UPDATE_KEY = 'anchor_mobile_update_ignored_v1';

/** 一次更新检查的结果 */
export interface UpdateCheckResult {
  /** 是否有高于当前版本的新版本 */
  available: boolean;
  /** 最新版本号（去掉前导 v） */
  version: string;
  /** Release 说明正文（Markdown） */
  body: string;
  /** 发布时间（ISO） */
  date: string;
  /** APK 下载地址（资产缺失时为空串） */
  downloadUrl: string;
  /** Release 页面地址 */
  htmlUrl: string;
  /** 当前版本号 */
  currentVersion: string;
}

/** GitHub Release API 响应体的最小结构（只取用到的字段） */
interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  published_at?: unknown;
  html_url?: unknown;
  assets?: unknown;
}

/**
 * 解析 GitHub Release 响应为更新检查结果。
 * 抽成纯函数便于单测：输入原始 JSON，输出结构化结果。
 */
export function parseReleasePayload(
  payload: unknown,
  currentVersion: string,
  fallbackHtmlUrl: string = RELEASES_PAGE_URL,
): UpdateCheckResult {
  const data = (payload ?? {}) as GitHubReleasePayload;
  const rawTag = typeof data.tag_name === 'string' ? data.tag_name : '';
  const version = rawTag.trim().replace(/^v/i, '');
  const body = typeof data.body === 'string' ? data.body : '';
  const date = typeof data.published_at === 'string' ? data.published_at : '';
  const htmlUrl =
    typeof data.html_url === 'string' && data.html_url ? data.html_url : fallbackHtmlUrl;

  // 在资产里找 APK；优先 anchor-mobile-v*.apk，其次任意 .apk
  let downloadUrl = '';
  if (Array.isArray(data.assets)) {
    const apkAssets = data.assets.filter((a): a is Record<string, unknown> => {
      if (!a || typeof a !== 'object') return false;
      const name = (a as Record<string, unknown>).name;
      return typeof name === 'string' && name.toLowerCase().endsWith('.apk');
    });
    const preferred = apkAssets.find((a) =>
      typeof a.name === 'string' ? /^anchor-mobile-v/i.test(a.name) : false,
    );
    const chosen = preferred ?? apkAssets[0];
    if (chosen && typeof chosen.browser_download_url === 'string') {
      downloadUrl = chosen.browser_download_url;
    }
  }

  return {
    available: !!version && isNewerVersion(version, currentVersion),
    version,
    body,
    date,
    downloadUrl,
    htmlUrl,
    currentVersion,
  };
}

/** 是否应弹出更新提示（与 PC 端 shouldShowUpdatePrompt 同口径） */
export function shouldShowUpdatePrompt(params: {
  available: boolean;
  version: string;
  ignoredVersion?: string;
  snoozedVersion?: string | null;
}): boolean {
  if (!params.available) return false;
  const clean = params.version.trim().replace(/^v/i, '');
  if (!clean) return false;
  const ignored = (params.ignoredVersion || '').trim().replace(/^v/i, '');
  const snoozed = (params.snoozedVersion || '').trim().replace(/^v/i, '');
  if (ignored && ignored === clean) return false;
  if (snoozed && snoozed === clean) return false;
  return true;
}

/** 当前是否运行在原生容器（仅原生端需要整包更新提示） */
export function isNativeShell(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform();
}

/** 读取本机已忽略的版本号（无则空串） */
export function readIgnoredUpdateVersion(): string {
  try {
    return localStorage.getItem(IGNORED_UPDATE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** 保存本机忽略的版本号（传空串表示清除） */
export function writeIgnoredUpdateVersion(version: string): void {
  try {
    if (version) localStorage.setItem(IGNORED_UPDATE_KEY, version);
    else localStorage.removeItem(IGNORED_UPDATE_KEY);
  } catch {
    // 隐私模式等存储不可用时忽略：只是下次启动仍会提示，不影响功能
  }
}

/**
 * 检查最新版本：请求 GitHub Releases API 并与当前构建版本比较。
 * 网络/解析失败直接抛出，由调用方决定是否静默（启动检查静默，手动检查提示错误）。
 */
export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const resp = await fetch(LATEST_RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error(`检查更新失败（HTTP ${resp.status}）`);
  }
  const payload: unknown = await resp.json();
  return parseReleasePayload(payload, APP_VERSION);
}

/**
 * 在系统浏览器打开下载地址。
 * - 原生端用 @capacitor/browser 打开 Custom Tab，下载完成后由系统通知栏拉起安装器；
 * - Web 端退回 window.open。
 * 安装 APK 需用户确认一次「安装未知应用」，系统限制无法绕过。
 */
export async function openDownloadUrl(url: string): Promise<void> {
  if (isNativeShell()) {
    // 动态导入：避免 Node 环境单测导入该模块时加载原生插件实现
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** 当前版本的纯版本号（不带 v 前缀；构建期已由 vite.config.ts 从 package.json 注入） */
export function getAppVersionNumber(): string {
  if (APP_VERSION && APP_VERSION !== '0.0.0') return APP_VERSION.replace(/^v/i, '');
  return APP_VERSION || '0.0.0';
}

/** 当前版本的中文展示文案 */
export function formatCurrentVersion(): string {
  if (APP_VERSION && APP_VERSION !== '0.0.0') {
    return APP_VERSION_CODE > 0 ? `v${APP_VERSION}（${APP_VERSION_CODE}）` : `v${APP_VERSION}`;
  }
  return '未注入版本号';
}
