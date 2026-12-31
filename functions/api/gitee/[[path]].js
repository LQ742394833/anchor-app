/**
 * 无状态 Gitee OpenAPI v5 同源透明转发函数（腾讯云 EdgeOne Pages / Cloudflare Pages 通用）
 *
 * 安全约束（PRD 7.1 交付红线）：
 * 1. 严格锁定上游为 https://gitee.com/api/v5/ ，杜绝 SSRF 开放代理风险；
 * 2. 不接受任何客户端传入的目标 URL，路径穿越与非法方法直接拒绝；
 * 3. 不记录、不打印 access_token、Authorization 头与请求体。
 */

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']);
const UPSTREAM_BASE = 'https://gitee.com/api/v5/';

/** 统一 JSON 错误响应 */
function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/**
 * 边缘函数入口。
 * @param {{ request: Request }} context 平台注入的上下文对象
 */
export async function onRequest(context) {
  const { request } = context;

  // 预检请求
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  if (!ALLOWED_METHODS.has(request.method)) {
    return jsonError(405, 'Method Not Allowed');
  }

  const incomingUrl = new URL(request.url);
  // 提取 /api/gitee/ 之后的相对路径，防御路径穿越
  const subPath = incomingUrl.pathname.replace(/^\/api\/gitee\/?/, '');
  if (!subPath || subPath.includes('..') || subPath.startsWith('http') || subPath.startsWith('//')) {
    return jsonError(400, 'Invalid Gitee API path');
  }
  // 编码绕过防护：`..%2F`、`%2e%2e` 等在 URL 解析阶段不会归一化，需解码后再校验一次
  let decodedSubPath = '';
  try {
    decodedSubPath = decodeURIComponent(subPath);
  } catch {
    return jsonError(400, 'Invalid Gitee API path');
  }
  if (decodedSubPath.includes('..') || decodedSubPath.includes('\\') || decodedSubPath.startsWith('/')) {
    return jsonError(400, 'Invalid Gitee API path');
  }

  const targetUrl = new URL(subPath, UPSTREAM_BASE);
  // 强制校验最终主机名必须为 gitee.com 且路径位于 /api/v5/ 下
  if (targetUrl.origin !== 'https://gitee.com' || !targetUrl.pathname.startsWith('/api/v5/')) {
    return jsonError(403, 'Forbidden upstream target');
  }
  // 转发前剔除平台分享访问码，避免把 sharecode 暴露给上游 Gitee
  const forwardSearch = new URLSearchParams(incomingUrl.search);
  forwardSearch.delete('sharecode');
  targetUrl.search = forwardSearch.toString() ? `?${forwardSearch.toString()}` : '';

  // 透传必要请求头（去除 Host 防止上游校验失败）
  const forwardHeaders = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) forwardHeaders.set('content-type', contentType);
  const auth = request.headers.get('authorization');
  if (auth) forwardHeaders.set('authorization', auth);
  forwardHeaders.set('accept', request.headers.get('accept') || 'application/json');
  forwardHeaders.set('user-agent', 'Anchor-Mobile-PWA/1.0');

  const init = {
    method: request.method,
    headers: forwardHeaders,
    redirect: 'follow',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstreamResp = await fetch(targetUrl.toString(), init);
    const respHeaders = new Headers(upstreamResp.headers);
    // 运行时 fetch 会自动解压响应体，必须剔除编码与长度头，
    // 否则浏览器按 gzip 解码明文，直接抛 Failed to fetch / Load failed
    respHeaders.delete('content-encoding');
    respHeaders.delete('content-length');
    respHeaders.set('Cache-Control', 'no-store');
    return new Response(upstreamResp.body, {
      status: upstreamResp.status,
      statusText: upstreamResp.statusText,
      headers: respHeaders,
    });
  } catch {
    return jsonError(502, 'Upstream Gitee request failed');
  }
}
