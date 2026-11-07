'use strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVER = path.join(ROOT, 'kwinklineup/app/server/server.js');

export function tempDir(prefix = 'lineup-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export async function startServer({ port, dataDir, env = {}, healthPath = '/api/health', socketPath = '' }) {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SOCKET_PATH: socketPath,
      ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(base + healthPath);
      if (r.ok) { ready = true; break; }
    } catch { /* 尚未监听 */ }
    await new Promise((res) => setTimeout(res, 100));
  }
  if (!ready) {
    child.kill('SIGTERM');
    throw new Error(`服务未就绪：${base}${healthPath}\n--- logs ---\n${logs}`);
  }
  return {
    child, base, logs: () => logs,
    async stop() {
      if (child.exitCode !== null) return;
      const done = new Promise((res) => child.once('exit', res));
      child.kill('SIGTERM');
      await Promise.race([done, new Promise((res) => setTimeout(res, 2500))]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  };
}

export async function request(base, urlPath, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + urlPath, {
    method: opts.method || 'GET', headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    redirect: 'manual'
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: r.status, headers: r.headers, text, json };
}

export function makeReporter(title) {
  let pass = 0;
  const failures = [];
  return {
    check(name, condition, detail) {
      if (condition) { pass++; console.log(`  ✓ ${name}`); }
      else { failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
    },
    finish() {
      console.log(`\n${title}：通过 ${pass} 项，失败 ${failures.length} 项`);
      if (failures.length) {
        console.error('失败项：\n - ' + failures.join('\n - '));
        process.exit(1);
      }
    }
  };
}
