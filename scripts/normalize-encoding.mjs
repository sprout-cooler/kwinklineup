#!/usr/bin/env node
/**
 * normalize-encoding.mjs —— 打包前把「要进 Linux 的文本文件」统一为 UTF-8 无 BOM + LF。
 * 金标准 A5 三处设防的第 3 处（另两处是 .gitattributes 与 core.autocrlf=false）；
 * 产物字节级回读校验由 scripts/finalize-fpk.py 完成（E4）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK = path.join(ROOT, 'kwinklineup');
const TEXT_EXT = new Set(['.js', '.css', '.html', '.json', '.md', '.yaml', '.yml', '.cgi', '.sh', '.ini', '.txt', '.svg']);
const TEXT_NAMES = new Set(['manifest', 'privilege', 'resource', 'config', 'Dockerfile', '.dockerignore']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.ico', '.fpk', '.tgz', '.gz']);

let scanned = 0, changed = 0;
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      walk(p); continue;
    }
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (BINARY_EXT.has(ext)) continue;
    if (!TEXT_EXT.has(ext) && !TEXT_NAMES.has(e.name)) continue;
    scanned++;
    const raw = fs.readFileSync(p);
    let buf = raw;
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
    let text = buf.toString('utf8');
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!normalized.endsWith('\n')) text = normalized + '\n';
    else text = normalized;
    const out = Buffer.from(text, 'utf8');
    if (!out.equals(raw)) { fs.writeFileSync(p, out); changed++; console.log(`  ✎ ${path.relative(ROOT, p)}`); }
  }
}
walk(PACK);
// cmd/* 在 Windows 上尽量补执行位（真正生效的是 fix-fpk-permissions.py 对签名包 tar 头的修补）
for (const name of fs.readdirSync(path.join(PACK, 'cmd'))) {
  try { fs.chmodSync(path.join(PACK, 'cmd', name), 0o755); } catch { /* Windows 忽略 */ }
}
console.log(`✅ 编码检查完成：扫描 ${scanned} 个文本文件，修正 ${changed} 个`);
