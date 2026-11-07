'use strict';
/**
 * 协议级冒烟（第 3 层）
 *
 * 本项目没有多端增量同步协议，因此「协议层」覆盖的是**双形态运行时契约**：
 *   · 网关前缀（302 补斜杠 / base href 注入 / 前缀外 404 / API 不落 SPA fallback）
 *   · 网关身份头（Unix Socket 可信、自动开户）
 *   · 独立 TCP 形态忽略伪造的 X-Trim-* 头
 *   · Unix Socket 监听（fnOS 网关实际入口）
 *   · 静态资源 MIME、目录穿越防护
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { startServer, tempDir, request, makeReporter, SERVER, ROOT } from './helpers.mjs';

const rep = makeReporter('协议级冒烟');
const PREFIX = '/app/kwinklineup';
const dirs = [];
let srv, udsChild, udsLogs = '';

function udsRequest(socketPath, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: urlPath, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

function jsonOf(r) { try { return JSON.parse(r.text); } catch { return null; } }

try {
  /* ---------- ① 网关前缀形态（TCP 模拟，便于逐项断言） ---------- */
  const d1 = tempDir('lineup-proto-tcp-'); dirs.push(d1);
  srv = await startServer({
    port: 8798, dataDir: d1,
    env: { GATEWAY_PREFIX: PREFIX, SOCKET_PATH: '' },
    healthPath: PREFIX + '/api/health'
  });
  console.log(`网关前缀服务已启动：${srv.base}${PREFIX}/\n`);

  let r = await request(srv.base, PREFIX);
  rep.check('前缀无尾斜杠 → 302 补斜杠', r.status === 302 && r.headers.get('location') === PREFIX + '/', `status=${r.status} loc=${r.headers.get('location')}`);

  r = await request(srv.base, PREFIX + '/');
  rep.check('首页 200 且 <base href> 由服务端动态注入', r.status === 200 && r.text.includes(`<base href="${PREFIX}/">`) && r.text.includes('assets/app.js'), `status=${r.status}`);

  r = await request(srv.base, PREFIX + '/assets/app.js');
  rep.check('静态 JS 200 且 Content-Type 正确（不是 HTML）', r.status === 200 && (r.headers.get('content-type') || '').includes('text/javascript'), `${r.status} ${r.headers.get('content-type')}`);
  r = await request(srv.base, PREFIX + '/assets/styles.css');
  rep.check('静态 CSS 200 且 Content-Type 正确', r.status === 200 && (r.headers.get('content-type') || '').includes('text/css'), `${r.status} ${r.headers.get('content-type')}`);

  r = await request(srv.base, PREFIX + '/assets/missing.js');
  rep.check('缺失静态资源返回 404 而非 SPA fallback 的 200 HTML', r.status === 404 && !r.text.includes('<base href'), `status=${r.status}`);

  r = await request(srv.base, PREFIX + '/some/spa/route');
  rep.check('无扩展名的 SPA 路由回落到首页', r.status === 200 && r.text.includes('<base href'), `status=${r.status}`);

  r = await request(srv.base, PREFIX + '/api/health');
  rep.check('带前缀的 health 返回 mode=gateway 与服务指纹', r.status === 200 && jsonOf(r).data.mode === 'gateway' && jsonOf(r).data.service === 'kwinklineup', r.text.slice(0, 160));

  r = await request(srv.base, '/api/health');
  rep.check('前缀之外的请求一律 404（假网关语义）', r.status === 404, `status=${r.status}`);

  r = await request(srv.base, PREFIX + '/api/items');
  rep.check('网关形态无身份头 → 401', r.status === 401, `status=${r.status}`);

  // HTTP 头值必须是 ByteString（字符码 ≤255），网关文档给出的用户名示例为 ASCII。
  const gwHeaders = { 'X-Trim-Userid': '1000', 'X-Trim-Username': 'nasadmin', 'X-Trim-Isadmin': 'true' };
  r = await request(srv.base, PREFIX + '/api/bootstrap', { headers: gwHeaders });
  const boot = jsonOf(r) && jsonOf(r).data;
  rep.check('网关身份头自动开户且为管理员', r.status === 200 && boot.member && boot.member.role === 'admin' && boot.mode === 'gateway', r.text.slice(0, 220));
  rep.check('网关账号不可密码登录（has_password=false）', boot.member && boot.member.has_password === false);

  // 非 ASCII 用户名的两种网关注入形态：百分号编码 / 原始 UTF-8 字节（Node 按 latin1 呈现）。
  const cnName = 'NAS管理员';
  const encodedHeaders = { ...gwHeaders, 'X-Trim-Username': encodeURIComponent(cnName) };
  r = await request(srv.base, PREFIX + '/api/bootstrap', { headers: encodedHeaders });
  rep.check('网关用户名百分号编码可还原中文',
    jsonOf(r).data && jsonOf(r).data.member.display_name === cnName,
    JSON.stringify(jsonOf(r).data && jsonOf(r).data.member.display_name));
  const mojibake = Buffer.from(cnName, 'utf8').toString('latin1');
  r = await request(srv.base, PREFIX + '/api/bootstrap', { headers: { ...gwHeaders, 'X-Trim-Username': mojibake } });
  rep.check('网关用户名原始 UTF-8 字节可还原中文',
    jsonOf(r).data && jsonOf(r).data.member.display_name === cnName,
    JSON.stringify(jsonOf(r).data && jsonOf(r).data.member.display_name));

  r = await request(srv.base, PREFIX + '/api/auth/login', { method: 'POST', headers: gwHeaders, body: { username: 'parent', password: 'lineup1234' } });
  rep.check('网关形态拒绝账号密码登录', r.status === 400 && jsonOf(r).error.code === 'GATEWAY_MODE', `status=${r.status}`);

  r = await request(srv.base, PREFIX + '/api/items', { headers: gwHeaders });
  rep.check('网关身份可读取共享片单条目', r.status === 200 && jsonOf(r).data.total === 7, `total=${jsonOf(r).data && jsonOf(r).data.total}`);

  r = await request(srv.base, PREFIX + '/assets/%2e%2e%2f%2e%2e%2fmanifest');
  rep.check('目录穿越（编码 ..）被拒绝', r.status === 403 || r.status === 404, `status=${r.status}`);

  await srv.stop(); srv = null;

  /* ---------- ② 独立形态：伪造身份头必须无效 ---------- */
  const d2 = tempDir('lineup-proto-standalone-'); dirs.push(d2);
  srv = await startServer({ port: 8801, dataDir: d2, env: { GATEWAY_PREFIX: '', SOCKET_PATH: '' } });
  r = await request(srv.base, '/api/items', { headers: gwHeaders });
  rep.check('独立 TCP 形态忽略伪造的 X-Trim-* 头（仍 401）', r.status === 401, `status=${r.status}`);
  r = await request(srv.base, '/api/health');
  rep.check('独立形态 health 返回 mode=standalone', r.status === 200 && jsonOf(r).data.mode === 'standalone');
  await srv.stop(); srv = null;

  /* ---------- ③ Unix Socket 形态（fnOS 网关真实入口） ---------- */
  // Windows 的 UDS 走命名管道；Linux/macOS 用临时文件 socket。
  const socketPath = process.platform === 'win32'
    ? '\\\\.\\pipe\\kwinklineup-smoke-' + process.pid
    : path.join(os.tmpdir(), 'kwinklineup-smoke-' + process.pid + '.sock');
  const d3 = tempDir('lineup-proto-uds-'); dirs.push(d3);
  udsChild = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '8802', DATA_DIR: d3, GATEWAY_PREFIX: PREFIX, SOCKET_PATH: socketPath },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  udsChild.stdout.on('data', (d) => { udsLogs += d.toString(); });
  udsChild.stderr.on('data', (d) => { udsLogs += d.toString(); });
  let udsOk = null;
  for (let i = 0; i < 50; i++) {
    try {
      udsOk = await udsRequest(socketPath, PREFIX + '/api/health');
      if (udsOk.status === 200) break;
    } catch { /* socket 尚未创建 */ }
    await new Promise((res) => setTimeout(res, 100));
  }
  rep.check('Unix Socket / 命名管道可被 HTTP 客户端连接', Boolean(udsOk) && udsOk.status === 200, udsLogs.slice(-300));
  if (udsOk && udsOk.status === 200) {
    rep.check('Socket 形态 health 返回 gateway 模式', jsonOf(udsOk).data.mode === 'gateway');
    const idx = await udsRequest(socketPath, PREFIX + '/');
    rep.check('Socket 形态首页 base href 正确', idx.status === 200 && idx.text.includes(`<base href="${PREFIX}/">`));
    const st = await udsRequest(socketPath, PREFIX + '/api/items');
    rep.check('Socket 形态无身份头仍 401', st.status === 401, `status=${st.status}`);
  }

  rep.finish();
} catch (e) {
  console.error('协议级冒烟异常：', e);
  console.error('--- UDS 日志 ---\n' + udsLogs.slice(-1000));
  process.exit(1);
} finally {
  if (srv) await srv.stop();
  if (udsChild && udsChild.exitCode === null) {
    const done = new Promise((res) => udsChild.once('exit', res));
    udsChild.kill('SIGTERM');
    await Promise.race([done, new Promise((res) => setTimeout(res, 2500))]);
    if (udsChild.exitCode === null) udsChild.kill('SIGKILL');
  }
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
