#!/usr/bin/env node
/**
 * sync-version.mjs —— 版本号唯一事实来源是 kwinklineup/manifest。
 *
 * 构建脚本（build-fpk.js）在 fnpack 之前递增 manifest.version，随后调用本脚本把
 * 同一个版本号同步到所有其它声明处（金标准 A3 / F9）：
 *   app/server/version.js · app/docker/docker-compose.yaml · deploy 两份 compose
 *   package.json · README.md 版本标记
 * 任一处找不到目标文本都会报错退出，绝不静默跳过（避免版本串台）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = fs.readFileSync(path.join(ROOT, 'kwinklineup/manifest'), 'utf8');
const m = manifest.split(/\r?\n/).map((l) => l.match(/^\s*version\s*=\s*(.+?)\s*$/i)).find(Boolean);
if (!m) { console.error('❌ manifest 缺少 version'); process.exit(1); }
const V = m[1];
if (!/^\d+\.\d+\.\d+$/.test(V)) { console.error(`❌ manifest.version 非法: ${V}`); process.exit(1); }

const targets = [
  {
    file: 'kwinklineup/app/server/version.js',
    re: /APP_VERSION: '[^']*'/, to: `APP_VERSION: '${V}'`
  },
  {
    file: 'kwinklineup/app/docker/docker-compose.yaml',
    re: /image:\s*kwinklineup:[^\s]+/, to: `image: kwinklineup:${V}`
  },
  {
    file: 'kwinklineup/app/docker/docker-compose.yaml',
    re: /- APP_VERSION=[^\s]+/, to: `- APP_VERSION=${V}`
  },
  {
    file: 'deploy/docker-compose.standalone.yaml',
    re: /image:\s*kwinklineup:[^\s]+/, to: `image: kwinklineup:${V}`
  },
  {
    file: 'deploy/docker-compose.standalone.yaml',
    re: /- APP_VERSION=[^\s]+/, to: `- APP_VERSION=${V}`
  },
  {
    file: 'deploy/docker-compose.windows.yaml',
    re: /image:\s*kwinklineup:[^\s]+/, to: `image: kwinklineup:${V}`
  },
  {
    file: 'deploy/docker-compose.windows.yaml',
    re: /- APP_VERSION=[^\s]+/, to: `- APP_VERSION=${V}`
  },
  { file: 'package.json', re: /"version":\s*"[^"]*"/, to: `"version": "${V}"` },
  { file: 'README.md', re: /\*\*当前版本：[^*]*\*\*/, to: `**当前版本：${V}**` }
];

let failed = 0;
const perFile = new Map();
for (const t of targets) {
  const abs = path.join(ROOT, t.file);
  if (!fs.existsSync(abs)) { console.error(`❌ 缺少文件: ${t.file}`); failed++; continue; }
  let text = perFile.get(abs) ?? fs.readFileSync(abs, 'utf8');
  if (!t.re.test(text)) { console.error(`❌ ${t.file} 找不到待同步文本 ${t.re}`); failed++; continue; }
  text = text.replace(t.re, t.to);
  perFile.set(abs, text);
}
if (failed) process.exit(1);
for (const [abs, text] of perFile) fs.writeFileSync(abs, text, 'utf8');
console.log(`🔖 版本已同步到 ${perFile.size} 个文件: ${V}`);
