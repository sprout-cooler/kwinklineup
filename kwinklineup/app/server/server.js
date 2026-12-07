'use strict';
/**
 * server.js —— HTTP 入口（零依赖，Node 内置模块）
 *
 * 双形态（金标准 F1 / fpk-package-spec §6.3）：
 *   · SOCKET_PATH 非空  → 监听 Unix Socket（fnOS 统一网关）
 *   · SOCKET_PATH 为空  → 监听 0.0.0.0:PORT（本地开发 / 第三方 NAS 普通 Docker）
 *
 * 网关形态关键点（金标准 C4/C5/C6）：
 *   · 前缀剥离发生在**任何路由判断之前**（这里没有框架中间件，天然在最前）
 *   · `/api/*` 先分流，绝不落进 SPA fallback（否则 200 + HTML 骗过前端）
 *   · 恰好等于前缀且无尾斜杠 → 302 补斜杠
 *   · `<base href>` 服务端动态注入，页内 API 与资源一律用相对路径
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./store');
const { handle } = require('./api');
const { resolveIdentity } = require('./auth');
const { APP_VERSION } = require('./version');
const REPO_LINKS = require('./repo-links');

const MAX_BODY = 1024 * 1024; // 1 MiB，元数据足够，挡掉超大请求

const env = {
  port: Number(process.env.PORT || 8787),
  socketPath: process.env.SOCKET_PATH || '',
  gatewayPrefix: (process.env.GATEWAY_PREFIX || '').replace(/\/+$/, ''),
  dataDir: process.env.DATA_DIR || path.resolve(__dirname, '../../../.dev-data'),
  staticDir: process.env.STATIC_DIR || path.resolve(__dirname, '../www'),
  seedDemo: process.env.SEED_DEMO !== '0'
};

const store = new Store({ dataDir: env.dataDir, seedDemo: env.seedDemo });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function baseHeaders(extra = {}) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors *"
  }, extra);
}

function sendJson(res, status, body, extra = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, baseHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...extra
  }));
  res.end(payload);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  const payload = Buffer.from(text, 'utf8');
  res.writeHead(status, baseHeaders({ 'Content-Type': contentType, 'Content-Length': payload.length, 'Cache-Control': 'no-store' }));
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('INVALID_JSON')); }
    });
    req.on('error', reject);
  });
}

/** index.html 的 <base href>、版本号与仓库地址由服务端注入（C5） */
function serveIndex(res) {
  const file = path.join(env.staticDir, 'index.html');
  if (!fs.existsSync(file)) return sendText(res, 500, 'index.html missing');
  const base = env.gatewayPrefix ? `${env.gatewayPrefix}/` : '/';
  // 仓库地址的唯一事实来源是 repo-links.js；前端只读注入值，不在脚本里硬编码。
  const repoUrl = String(REPO_LINKS.GITEE_URL || '').replace(/\.git$/, '');
  const html = fs.readFileSync(file, 'utf8')
    .replace(/__BASE_HREF__/g, base)
    .replace(/__APP_VERSION__/g, APP_VERSION)
    .replace(/__REPO_URL__/g, repoUrl);
  const payload = Buffer.from(html, 'utf8');
  res.writeHead(200, baseHeaders({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store'
  }));
  res.end(payload);
}

/** 静态文件：规范化 + 拒绝 .. + 限定在 STATIC_DIR 内（金标准「路径即不可信输入」） */
function serveStatic(res, localPath) {
  const rel = localPath.replace(/^\/+/, '');
  if (!rel || rel.includes('..') || rel.includes('\u0000')) return sendText(res, 403, 'Forbidden');
  const root = path.resolve(env.staticDir);
  const target = path.resolve(root, rel);
  if (target !== root && !target.startsWith(root + path.sep)) return sendText(res, 403, 'Forbidden');
  // 无扩展名 = SPA 路由：即使磁盘上不存在该文件也要回落首页。
  // 有扩展名（尤其静态资源）找不到时必须是 404，不能伪装成 200 HTML，
  // 否则前端会把 HTML 当成 JS/CSS 解析，故障会变得难以定位。
  const ext = path.extname(target).toLowerCase();
  const isSpaRoute = !ext && !rel.includes('.');
  let stat;
  try { stat = fs.statSync(target); } catch {
    return isSpaRoute ? serveIndex(res) : sendText(res, 404, 'Not Found');
  }
  if (!stat.isFile()) return isSpaRoute ? serveIndex(res) : sendText(res, 404, 'Not Found');
  if (isSpaRoute) return serveIndex(res);
  const payload = fs.readFileSync(target);
  res.writeHead(200, baseHeaders({
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': payload.length,
    'Cache-Control': 'public, max-age=300'
  }));
  res.end(payload);
}

async function onRequest(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return sendText(res, 400, 'Bad Request'); }

  const prefix = env.gatewayPrefix;
  let localPath;
  if (prefix) {
    if (pathname === prefix) {
      res.writeHead(302, baseHeaders({ Location: `${prefix}/` }));
      return res.end();
    }
    if (!pathname.startsWith(`${prefix}/`)) return sendText(res, 404, 'Not Found');
    localPath = pathname.slice(prefix.length);
  } else {
    localPath = pathname;
  }

  // ① API 分流必须早于任何 fallback（C4/C6）
  if (localPath === '/api' || localPath.startsWith('/api/')) {
    const apiPath = localPath.slice(5).replace(/^\/+/, '');
    const search = new URL(req.url, 'http://localhost').search;
    let body = {};
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try { body = await readBody(req); }
      catch (e) {
        const msg = e.message;
        return sendJson(res, msg === 'BODY_TOO_LARGE' ? 413 : 400, {
          ok: false, error: { code: msg, message: msg === 'INVALID_JSON' ? '请求体不是合法 JSON' : '请求体过大' }
        });
      }
    }
    const identity = resolveIdentity(store, req.headers, env);
    const result = await handle({
      store,
      member: identity.member,
      tokenHash: identity.tokenHash,
      method: req.method,
      apiPath,
      query: new URLSearchParams(search),
      body,
      env
    });
    return sendJson(res, result.status, result.body);
  }

  // ② 静态页 / SPA
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');
  if (localPath === '/' || localPath === '') return serveIndex(res);
  return serveStatic(res, localPath);
}

const server = http.createServer((req, res) => {
  onRequest(req, res).catch((e) => {
    console.error('[kwinklineup] request error:', e);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: '服务内部错误' } });
    else res.end();
  });
});

function shutdown() {
  server.close(() => {
    if (env.socketPath) { try { fs.rmSync(env.socketPath, { force: true }); } catch { /* ignore */ } }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

if (env.socketPath) {
  try { fs.rmSync(env.socketPath, { force: true }); } catch { /* ignore */ }
  server.listen(env.socketPath, () => {
    // 网关进程可能以别的用户运行，socket 需可连接
    try { fs.chmodSync(env.socketPath, 0o777); } catch { /* ignore */ }
    console.log(`[kwinklineup] v${APP_VERSION} gateway mode, socket=${env.socketPath}, prefix=${env.gatewayPrefix}`);
  });
} else {
  server.listen(env.port, '0.0.0.0', () => {
    console.log(`[kwinklineup] v${APP_VERSION} standalone mode, http://0.0.0.0:${env.port}, data=${env.dataDir}`);
  });
}

module.exports = { server, store, env };
