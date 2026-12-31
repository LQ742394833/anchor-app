/**
 * Anchor 移动端单端口 HTTP 服务（本地 / 云端托管通用入口）
 *
 * 职责：
 * 1. 托管 `dist/` 下的静态产物（PWA 前端、Service Worker、Manifest 等）；
 * 2. 提供 `/api/gitee/*` 同源透明转发，把浏览器请求转给 https://gitee.com/api/v5/*，
 *    与线上边缘函数 `functions/api/gitee/[[path]].js` 保持完全一致的安全约束；
 * 3. 监听 `0.0.0.0:$PORT`，供反代或平台接入。
 *
 * 协作对象：
 * - `src/sync/transport.ts` 的 `ProxyTransport`（前端固定请求同源 `/api/gitee/...`）；
 * - 平台侧可选的边缘函数实现 `functions/api/gitee/[[path]].js`（逻辑同源，独立部署时生效）。
 *
 * 安全约束（PRD 7.1 交付红线）：
 * 1. 上游主机名写死为 https://gitee.com/api/v5/，不接受客户端传入目标 URL；
 * 2. 拒绝路径穿越（含 `%2e%2e`、`..%2F` 编码绕过）与非白名单方法；
 * 3. 仅透传 content-type / authorization，不打印任何 access_token、Authorization 头或请求体。
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 当前文件所在目录（ESM 下没有 __dirname，用 fileURLToPath 换算） */
const ROOT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
/** 静态资源根目录：构建产物 dist */
const DIST_DIR = join(ROOT_DIR, 'dist');
/** 上游 Gitee API v5 基地址（与边缘函数保持一致） */
const UPSTREAM_BASE = 'https://gitee.com/api/v5/';
/** 允许转发的方法白名单 */
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']);

/** 常见文件扩展名到 MIME 的映射，缺省回退 application/octet-stream */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  // pdfjs-dist 4.x 的 worker 产物是 .mjs：缺这一条会被当作 application/octet-stream 返回，浏览器拒绝动态 import
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** 构造统一 JSON 错误响应 */
function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/**
 * 处理 `/api/gitee/*` 转发请求，逻辑与边缘函数逐条对齐。
 * @param {Request} request 平台/Node 原始 Request
 * @returns {Promise<Response>} 转发响应或错误响应
 */
async function handleGiteeProxy(request) {
  // 预检请求直接放行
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
  // 提取 /api/gitee/ 之后的相对路径，第一道路径穿越防御
  const subPath = incomingUrl.pathname.replace(/^\/api\/gitee\/?/, '');
  if (!subPath || subPath.includes('..') || subPath.startsWith('http') || subPath.startsWith('//')) {
    return jsonError(400, 'Invalid Gitee API path');
  }
  // 第二道防御：解码后再校验，拦截 %2e%2e、..%2F 等编码绕过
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
  // 强制校验最终主机与路径，杜绝 SSRF 开放代理
  if (targetUrl.origin !== 'https://gitee.com' || !targetUrl.pathname.startsWith('/api/v5/')) {
    return jsonError(403, 'Forbidden upstream target');
  }
  // 转发前剔除平台分享访问码，避免把 sharecode 暴露给上游 Gitee
  const forwardSearch = new URLSearchParams(incomingUrl.search);
  forwardSearch.delete('sharecode');
  targetUrl.search = forwardSearch.toString() ? `?${forwardSearch.toString()}` : '';

  // 仅透传必要请求头
  const forwardHeaders = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) forwardHeaders.set('content-type', contentType);
  const auth = request.headers.get('authorization');
  if (auth) forwardHeaders.set('authorization', auth);
  forwardHeaders.set('accept', request.headers.get('accept') || 'application/json');
  forwardHeaders.set('user-agent', 'Anchor-Mobile-PWA/1.0');

  const init = { method: request.method, headers: forwardHeaders, redirect: 'follow' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstreamResp = await fetch(targetUrl.toString(), init);
    const respHeaders = new Headers(upstreamResp.headers);
    // 关键：Node fetch 会自动解压响应体，必须剔除编码与长度头，
    // 否则浏览器按 content-encoding: gzip 解码已解压的明文，直接抛 Failed to fetch / Load failed
    respHeaders.delete('content-encoding');
    respHeaders.delete('content-length');
    respHeaders.set('Cache-Control', 'no-store');
    return new Response(upstreamResp.body, {
      status: upstreamResp.status,
      statusText: upstreamResp.statusText,
      headers: respHeaders,
    });
  } catch {
    // 上游异常统一 502，不泄露内部细节
    return jsonError(502, 'Upstream Gitee request failed');
  }
}

/**
 * 尝试读取 dist 下的静态文件。
 * - 路径越界（含 .. 或反斜杠）直接拒绝，防止目录穿越；
 * - 目录或不存在回退 index.html，保证 SPA 刷新不 404。
 * @param {string} pathname 请求路径
 * @returns {Promise<{ body: Buffer, contentType: string }>}
 */
async function serveStatic(pathname) {
  // 把 URL 路径还原为相对路径并做分隔符归一化
  let relPath = decodeURIComponent(pathname);
  if (relPath.endsWith('/')) relPath += 'index.html';

  const candidate = normalize(join(DIST_DIR, relPath));
  const distPrefix = DIST_DIR + sep;
  if (!candidate.startsWith(distPrefix) && candidate !== DIST_DIR) {
    // 越界访问一律当作首页处理，不返回目录外文件
    return readIndex();
  }

  try {
    const info = await stat(candidate);
    if (info.isFile()) {
      return { body: await readFile(candidate), contentType: MIME_TYPES[extname(candidate).toLowerCase()] || 'application/octet-stream' };
    }
  } catch {
    // 文件不存在，回退 SPA 首页
  }
  return readIndex();
}

/** 读取 SPA 首页 */
async function readIndex() {
  return {
    body: await readFile(join(DIST_DIR, 'index.html')),
    contentType: MIME_TYPES['.html'],
  };
}

// 默认监听 3000（与托管平台默认注入端口一致），平台通过 PORT 环境变量覆盖
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

/**
 * 启动 HTTP 服务：/api/gitee/* 走转发，其余路径走静态托管。
 */
const server = createServer(async (req, res) => {
  try {
    const requestUrl = `http://${req.headers.host || 'localhost'}${req.url || '/'}`;
    const url = new URL(requestUrl);

    if (url.pathname.startsWith('/api/gitee/')) {
      // 把 Node 流式请求转换为标准 Request 供复用边缘函数同源逻辑
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bodyBuffer = Buffer.concat(chunks);
      const request = new Request(requestUrl, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyBuffer,
      });
      const response = await handleGiteeProxy(request);
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      if (response.body) {
        const buf = Buffer.from(await response.arrayBuffer());
        res.end(buf);
      } else {
        res.end();
      }
      return;
    }

    // 静态资源：只允许 GET / HEAD（其余方法回退 405）
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }
    const { body, contentType } = await serveStatic(url.pathname);
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    // 未预期异常返回 500，不吞掉内部堆栈信息到响应
    console.error('[anchor-server] request failed:', err instanceof Error ? err.message : String(err));
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Internal Server Error' }));
  }
});

// 监听 PORT（平台注入）并绑定 0.0.0.0，供反代接入
server.listen(port, host, () => {
  console.log(`[anchor-server] listening on http://${host}:${port}`);
});
