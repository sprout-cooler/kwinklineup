#!/usr/bin/env node
/**
 * set-repo-urls.mjs —— 用户提供「本项目专属」Gitee / GitCode 仓库地址后，一次性落位：
 *   1) README.md「关于与仓库地址」表格（打包门禁 B7 检查的就是这里）
 *   2) app/server/repo-links.js（应用「关于」页面通过 /api/bootstrap 读取）
 *   3) git remote add/set-url origin(Gitee) + mirror(GitCode)
 *
 * ⚠️ 绝不臆造地址、绝不跨项目复用；没提供地址前两处都保持「待用户提供」。
 * ⚠️ 本脚本不执行 push，也不把任何 token 写进 URL。
 *
 *   node scripts/set-repo-urls.mjs --gitee https://gitee.com/<用户>/<仓库>.git \
 *                                  --gitcode https://gitcode.com/<用户>/<仓库>.git
 *   （也支持 git@gitee.com:<用户>/<仓库>.git 形式）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const get = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : '';
};
const gitee = get('--gitee');
const gitcode = get('--gitcode');
if (!gitee || !gitcode) {
  console.error('用法: node scripts/set-repo-urls.mjs --gitee <Gitee URL> --gitcode <GitCode URL>');
  process.exit(2);
}
const valid = (u, host) =>
  new RegExp(`^(https://${host}/[\\w.-]+/[\\w.-]+(\\.git)?|git@${host}:[\\w.-]+/[\\w.-]+(\\.git)?)$`).test(u);
if (!valid(gitee, 'gitee\\.com')) { console.error(`❌ 非法 Gitee 地址: ${gitee}`); process.exit(1); }
if (!valid(gitcode, 'gitcode\\.com')) { console.error(`❌ 非法 GitCode 地址: ${gitcode}`); process.exit(1); }
if (/@[^/]*:[^/]*@|oauth2:|TOKEN/i.test(gitee + gitcode)) {
  console.error('❌ URL 内不得含 token 明文（金标准 B6）'); process.exit(1);
}

// 1) README 表格
const readmePath = path.join(ROOT, 'README.md');
let readme = fs.readFileSync(readmePath, 'utf8');
const row = (label, use, url, marker) =>
  `| ${label} | ${use} | <${url}> | <!-- ${marker} -->`;
const giteeRow = /^\| Gitee 仓库 \|.*$/m;
const gitcodeRow = /^\| GitCode 仓库 \|.*$/m;
if (!giteeRow.test(readme) || !gitcodeRow.test(readme)) {
  console.error('❌ README 缺少 Gitee / GitCode 表格行'); process.exit(1);
}
readme = readme
  .replace(giteeRow, row('Gitee 仓库', '主远端（`origin`）', gitee, 'GITEE_URL'))
  .replace(gitcodeRow, row('GitCode 仓库', '镜像远端（`mirror`）', gitcode, 'GITCODE_URL'));
fs.writeFileSync(readmePath, readme, 'utf8');

// 2) 应用「关于」页数据源
const linksPath = path.join(ROOT, 'kwinklineup/app/server/repo-links.js');
let links = fs.readFileSync(linksPath, 'utf8');
links = links
  .replace(/GITEE_URL: '[^']*'/, `GITEE_URL: '${gitee}'`)
  .replace(/GITCODE_URL: '[^']*'/, `GITCODE_URL: '${gitcode}'`);
fs.writeFileSync(linksPath, links, 'utf8');

// 3) 双远端（只配置，不推送）
function setRemote(name, url) {
  let existing = '';
  try { existing = execFileSync('git', ['remote', 'get-url', name], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { /* 尚未配置 */ }
  execFileSync('git', ['remote', existing ? 'set-url' : 'add', name, url], { cwd: ROOT, stdio: 'inherit' });
  console.log(`  ${existing ? '更新' : '新增'} remote ${name} → ${url}`);
}
setRemote('origin', gitee);
setRemote('mirror', gitcode);
console.log('\n✅ 仓库地址已落位。请人工确认 git remote -v，并在发版时自行 push 双远端。');
