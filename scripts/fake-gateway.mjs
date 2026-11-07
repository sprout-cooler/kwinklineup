#!/usr/bin/env node
/**
 * fake-gateway.mjs —— 开发机模拟 fnOS 统一网关（金标准 E5 / fpk-package-spec §6.4）
 *
 * 关键：只转发 /app/kwinklineup/* 内的请求，其余一律返回主站 404 HTML。
 * 这样「页内 API 写成绝对路径 /api/...」这类错误在本地就会暴露，
 * 而不是上真机才发现（C4）。
 *
 *   npm run dev
 *   浏览器打开 http://127.0.0.1:8788/app/kwinklineup/
 *
 * 转发时注入 X-Trim-Userid / X-Trim-Username / X-Trim-Isadmin，
 * 后端据此自动开户，模拟「fnOS 网关登录态」。
 */
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFIX = '/app/kwinklineup';
const BACKEND_PORT = Number(process.env.BACKEND_PORT || 8787);
const GATEWAY_PORT = Number(process.env.GATEWAY_PORT || 8788);
const DATA_DIR = process.env.FAKE_DATA_DIR || path.join(ROOT, '.dev-data-gateway');

fs.mkdirSync(DATA_DIR, { recursive: true });
const child = spawn(process.execPath, [path.join(ROOT, 'kwinklineup/app/server/server.js')], {
  env: {
    ...process.env,
    PORT: String(BACKEND_PORT),
    GATEWAY_PREFIX: PREFIX,
    SOCKET_PATH: '',                 // 本地开发走 TCP
    DATA_DIR,
    SEED_DEMO: process.env.SEED_DEMO || '1'
  },
  stdio: 'inherit'
});

async function waitBackend() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${BACKEND_PORT}${PREFIX}/api/health`);
      if (r.ok) return;
    } catch { /* 还没起来 */ }
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new Error('后端未能在 6 秒内就绪');
}

const gateway = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (!u.pathname.startsWith(PREFIX)) {
    const body = '<!doctype html><html><head><title>404</title></head><body><h1>404 Not Found</h1><p>fnOS portal root (fake gateway)</p></body></html>';
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(body);
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (['host', 'connection', 'content-length', 'accept-encoding'].includes(k)) continue;
    headers[k] = v;
  }
  headers['X-Trim-Userid'] = process.env.FAKE_UID || '1000';
  headers['X-Trim-Username'] = process.env.FAKE_USERNAME || 'admin';
  headers['X-Trim-Isadmin'] = process.env.FAKE_ISADMIN || 'true';
  try {
    const upstream = await fetch(`http://127.0.0.1:${BACKEND_PORT}${u.pathname}${u.search}`, {
      method: req.method, headers, body, redirect: 'manual'
    });
    const out = {};
    for (const k of ['content-type', 'content-length', 'location', 'cache-control', 'content-security-policy']) {
      if (upstream.headers.has(k)) out[k] = upstream.headers.get(k);
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    out['Content-Length'] = buf.length;
    res.writeHead(upstream.status, out);
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('fake gateway upstream error: ' + e.message);
  }
});

function stop() { try { child.kill('SIGTERM'); } catch { /* ignore */ } gateway.close(() => process.exit(0)); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => { console.error('[fake-gateway] backend exited:', code); process.exit(code || 0); });

(async () => {
  await waitBackend();
  gateway.listen(GATEWAY_PORT, '127.0.0.1', () => {
    console.log(`\n✅ 假网关就绪：http://127.0.0.1:${GATEWAY_PORT}${PREFIX}/`);
    console.log(`   只转发 ${PREFIX}/* 内的请求，其它路径返回 404 HTML（用于暴露相对路径错误）`);
    console.log(`   注入身份：uid=${process.env.FAKE_UID || '1000'} / ${process.env.FAKE_USERNAME || 'admin'} / isadmin=${process.env.FAKE_ISADMIN || 'true'}`);
  });
})().catch((e) => { console.error('❌', e.message); stop(); process.exit(1); });
