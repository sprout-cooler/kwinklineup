#!/usr/bin/env node
/**
 * set-repo-urls.mjs —— 用户提供「本项目专属」Gitee / GitCode 仓库地址后，一次性落位：
 *   1) README.md「关于与仓库地址」表格（打包门禁 B7 检查的就是这里）
 *   2) app/server/repo-links.js（应用「关于」页面通过 /api/bootstrap 读取）
 *   3) git remote add/set-url origin(Gitee) + mirror(GitCode)
 *
 * ⚠️ 绝不臆造地址、绝不跨项目复用；没提供地址前两处都保持「待用户提供」。
 * ⚠️ 本脚本不执行 push，也不把任何 token 写进 URL。
 * ⚠️ 文档/关于页用 HTTPS 可点击地址；git remote 按项目群 AGENTS.md §2
 *    「remote URL 绝不含 token 明文、一律走 SSH」改用 git@host:<user>/<repo>.git
 *    （SSH 部署密钥，凭证不落 .git/config）。两者指向同一仓库，不冲突。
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
// 文档里是可点击的 HTTPS 地址；remote 一律走 SSH 部署密钥（项目群 AGENTS.md §2）。
// 两者指向同一仓库，不冲突；这样门禁 B7 与「URL 不含 token」两条规则同时满足。
function toSsh(u) {
  const m = /^https:\/\/(gitee\.com|gitcode\.com)\/([\w.-]+)\/([\w.-]+)$/.exec(u);
  if (!m) return u; // 已是 git@host:... 形式，原样使用
  return `git@${m[1]}:${m[2]}/${m[3].replace(/\.git$/, '')}.git`;
}
function setRemote(name, docUrl) {
  const url = toSsh(docUrl);
  let existing = '';
  try { existing = execFileSync('git', ['remote', 'get-url', name], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { /* 尚未配置 */ }
  execFileSync('git', ['remote', existing ? 'set-url' : 'add', name, url], { cwd: ROOT, stdio: 'inherit' });
  console.log(`  ${existing ? '更新' : '新增'} remote ${name} → ${url}  (SSH)`);
}
setRemote('origin', gitee);
setRemote('mirror', gitcode);
console.log('\n✅ 文档地址（HTTPS）与双远端（SSH）已落位；本脚本不执行 push。');
