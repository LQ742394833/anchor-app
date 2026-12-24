/**
 * 分享工具：把当前 PWA 站点链接（含访问码 sharecode）分享给好友。
 *
 * 适用场景：仅 iOS 端设置页的「分享给好友锚点」入口使用（Android 侧不需要）。
 * 分享链接优先从当前地址栏读取 sharecode；iOS 主屏幕 PWA 启动地址固定为 `/`，
 * 此时从本地缓存 `anchor_sharecode_v1` 补回访问码，保证对方打开时能通过网关鉴权。
 */

import { copyTextToClipboard } from '@/lib/clipboard';

/** 分享访问码的本地缓存键（与 index.html / sync/transport.ts 保持一致） */
const SHARE_CODE_KEY = 'anchor_sharecode_v1';

/**
 * 当前设备是否为 iOS / iPadOS。
 * iPadOS 13+ 的 Safari 默认以桌面模式上报 `Macintosh`，需要额外用触点数区分。
 */
export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 桌面模式：UA 声明 Macintosh 且支持多点触控
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) return true;
  return false;
}

/** 拼接带访问码的分享链接：优先当前地址栏，其次本地缓存；都没有时退回站点根地址 */
export function getShareUrl(): string {
  if (typeof window === 'undefined') return '';
  const origin = window.location.origin;
  let code = '';
  try {
    code = new URLSearchParams(window.location.search).get('sharecode') || '';
  } catch {
    code = '';
  }
  if (!code) {
    try {
      code = window.localStorage.getItem(SHARE_CODE_KEY) || '';
    } catch {
      code = '';
    }
  }
  return code ? `${origin}/?sharecode=${encodeURIComponent(code)}` : `${origin}/`;
}

/** 一次分享动作的结果 */
export interface ShareResult {
  /** 用户是否完成了分享（系统面板成功唤起或已复制链接） */
  ok: boolean;
  /** 实际采用的通道：系统分享面板 / 复制到剪贴板 / 失败 */
  mode: 'share' | 'copy' | 'fail';
}

/**
 * 分享应用链接给好友：
 * - 优先调用 Web Share API（iOS Safari / 主屏幕 PWA 会拉起系统分享面板，可直接发给微信好友）；
 * - 不支持或被取消时，回退为复制链接（返回 `mode: 'copy'`）。
 */
export async function shareAppLink(): Promise<ShareResult> {
  const url = getShareUrl();
  if (!url) return { ok: false, mode: 'fail' };
  const shareData = {
    title: '锚点 Anchor',
    text: '锚点 Anchor · 离线优先的个人工作台，点击链接即可在手机浏览器打开',
    url,
  };
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(shareData);
      return { ok: true, mode: 'share' };
    } catch (err) {
      // 用户主动取消分享面板：不视为失败，也不回退复制
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, mode: 'share' };
      }
      // 其它异常（如权限/环境限制）继续走复制回退
    }
  }
  const copied = await copyTextToClipboard(url);
  return copied ? { ok: true, mode: 'copy' } : { ok: false, mode: 'fail' };
}

/** 纯文本分享结果（用于复盘报告等文本内容） */
export interface ShareTextResult {
  /** 是否完成了分享 */
  ok: boolean;
  /** 通道：系统分享面板 / 复制到剪贴板 / 失败 */
  mode: 'share' | 'copy' | 'fail';
  /** 用户主动取消（系统面板关闭）时 ok=false 且 canceled=true，调用方不应提示失败 */
  canceled?: boolean;
}

/**
 * 分享一段文本（复盘报告等）：
 * - 优先 Web Share API：iOS / Android 浏览器会拉起系统分享面板，可直接发微信、备忘录、邮件；
 * - 不支持时回退复制文本到剪贴板。
 * 与 `shareAppLink` 的区别：不拼站点 URL，分享的是内容本身。
 */
export async function shareText(text: string, title: string): Promise<ShareTextResult> {
  if (!text.trim()) return { ok: false, mode: 'fail' };
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return { ok: true, mode: 'share' };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, mode: 'share', canceled: true };
      }
      // 其它异常继续走复制回退
    }
  }
  const copied = await copyTextToClipboard(text);
  return copied ? { ok: true, mode: 'copy' } : { ok: false, mode: 'fail' };
}
