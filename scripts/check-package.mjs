#!/usr/bin/env node
/**
 * check-package.mjs —— **阻断式**打包结构门禁（金标准 A7）。
 * 只检查「包能不能装、能不能起、版本有没有串台、路径有没有踩坑」这类硬项。
 * 官方扩展门禁（含对外仓库地址）由 scripts/check_fpk_package.py 单独运行并如实报告。
 * 任一硬项失败即 exit 1，阻断 fnpack build。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK = path.join(ROOT, 'kwinklineup');
const errors = [];
const infos = [];
const E = (msg) => errors.push(msg);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const manifestText = read('kwinklineup/manifest');
const mf = {};
for (const line of manifestText.split(/\r?\n/)) {
  const s = line.trim();
  if (!s || /^[;#/]/.test(s) || !s.includes('=')) continue;
  const [k, ...rest] = s.split('=');
  mf[k.trim()] = rest.join('=').trim();
}
const V = mf.version || '';
const APP = mf.appname || '';

for (const k of ['appname', 'version', 'display_name', 'source', 'platform', 'desktop_uidir', 'desktop_applaunchname', 'maintainer_url', 'distributor_url']) {
  if (!mf[k]) E(`manifest 缺少 ${k}`);
}
if (!/^\d+\.\d+\.\d+$/.test(V)) E(`manifest.version 非法：${V}`);
if (mf.source !== 'thirdparty') E(`manifest.source 应为 thirdparty`);
if (mf.platform !== 'all') E(`manifest.platform 应为 all（镜像承载架构差异）`);
if (mf.checkport !== 'false') E(`网关形态必须 checkport=false`);
if (mf.service_port) E(`网关形态不应声明 service_port`);
for (const k of ['maintainer_url', 'distributor_url']) {
  if (/example\.(com|org|net)|yourdomain|placeholder|TODO/i.test(mf[k] || '')) E(`manifest.${k} 仍是占位符`);
}

const mustFiles = ['kwinklineup/manifest', 'kwinklineup/ICON.PNG', 'kwinklineup/ICON_256.PNG',
  'kwinklineup/config/privilege', 'kwinklineup/config/resource',
  'kwinklineup/app/ui/config', 'kwinklineup/app/ui/images/icon_64.png',
  'kwinklineup/app/ui/images/icon_256.png', 'kwinklineup/app/docker/docker-compose.yaml',
  'kwinklineup/app/docker/Dockerfile', 'kwinklineup/app/www/index.html',
  'kwinklineup/app/www/assets/app.js', 'kwinklineup/app/www/assets/styles.css',
  'kwinklineup/app/server/server.js', 'kwinklineup/app/server/api.js'];
const mustDirs = ['kwinklineup/app', 'kwinklineup/cmd', 'kwinklineup/wizard'];
for (const f of mustFiles) if (!exists(f)) E(`缺少必需文件: ${f}`);
for (const d of mustDirs) if (!exists(d)) E(`缺少必需目录: ${d}`);
const cmdNames = ['main', 'install_init', 'install_callback', 'upgrade_init', 'upgrade_callback',
  'uninstall_init', 'uninstall_callback', 'config_init', 'config_callback'];
for (const c of cmdNames) if (!exists(`kwinklineup/cmd/${c}`)) E(`缺少 cmd/${c}`);

// 配置一致性
const resource = JSON.parse(read('kwinklineup/config/resource'));
const projects = (resource['docker-project'] || {}).projects || [];
if (!projects.length) E('config/resource 未声明 docker-project（Docker 应用身份开关）');
if (!exists('kwinklineup/app/docker/docker-compose.yaml')) E('docker-project 指向的 compose 不存在');
const privilege = JSON.parse(read('kwinklineup/config/privilege'));
if (privilege.defaults['run-as'] !== 'package') E('config/privilege 应为 run-as=package');

const ui = JSON.parse(read('kwinklineup/app/ui/config'));
const entries = ui['.url'] || {};
if (!entries[mf.desktop_applaunchname]) E('app/ui/config 缺少 desktop_applaunchname 对应入口');
const entry = entries[mf.desktop_applaunchname] || {};
if (entry.gatewayPrefix !== `/app/${APP}`) E(`gatewayPrefix 应为 /app/${APP}`);
if (entry.gatewaySocket !== 'app.sock') E('gatewaySocket 应为 app.sock');
if (!String(entry.url || '').endsWith('/')) E('入口 url 应以 / 结尾，避免相对资源 404');

const composeFpk = read('kwinklineup/app/docker/docker-compose.yaml');
if (!composeFpk.includes(`${APP}:${V}`)) E('fpk compose 的 image 标签与 manifest 版本不一致（C2）');
if (!composeFpk.includes('/host/app.sock')) E('fpk compose 未在 /host/app.sock 创建网关 socket');
if (!composeFpk.includes('container_name: kwinklineup-api')) E('fpk compose 的 container_name 与 cmd/main 不一致');
// 网络复用（应用中心审核红线）：不得新建 Docker 网络、不得占用额外网段。
// 不写 network_mode 时 compose 会自动建 <项目名>_default 自定义 bridge → 驳回。
const composeFpkBody = composeFpk.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
if (/^\s*networks\s*:/m.test(composeFpkBody)) E('fpk compose 不得声明 networks（会新建自定义 bridge 并额外占用网段）');
if (/^\s*(ipam|subnet|gateway)\s*:/m.test(composeFpkBody)) E('fpk compose 不得声明 ipam / subnet / gateway（额外占用网段）');
if (/^\s*driver\s*:\s*bridge\s*$/m.test(composeFpkBody)) E('fpk compose 不得自建 bridge 驱动网络');
if (!/^\s*network_mode:\s*(bridge|host|none)\s*$/m.test(composeFpkBody)) E('fpk compose 必须复用内置网络：network_mode: bridge|host|none');
const mainText = read('kwinklineup/cmd/main');
if (!mainText.includes('CONTAINER_NAME="kwinklineup-api"')) E('cmd/main 的容器名与 compose 不一致');
if (!mainText.includes('exit 3')) E('cmd/main 的 status 分支必须返回 3');
if (/\b(ss|netstat|lsof)\b/.test(mainText)) E('cmd/main 禁止用 ss/netstat/lsof 探测端口');
if (mainText.includes('/var/apps/')) E('cmd/main 硬编码了 /var/apps 路径');

for (const f of ['deploy/docker-compose.standalone.yaml', 'deploy/docker-compose.windows.yaml']) {
  const t = read(f);
  if (/^\s*-\s*GATEWAY_PREFIX=/m.test(t)) E(`${f} 独立形态不得设置 GATEWAY_PREFIX`);
  if (/^\s*-\s*SOCKET_PATH=/m.test(t)) E(`${f} 独立形态不得设置 SOCKET_PATH`);
  if (!t.includes(`${APP}:${V}`)) E(`${f} 的 image 标签与 manifest 版本不一致`);
}
if (!read('deploy/docker-compose.windows.yaml').includes('ports:')) E('Windows compose 必须用 bridge + ports');

// 版本一致性（A3 / F9）
if (!read('kwinklineup/app/server/version.js').includes(`'${V}'`)) E('app/server/version.js 版本未同步');
if (!read('package.json').includes(`"version": "${V}"`)) E('package.json 版本未同步');
if (!read('README.md').includes(`**当前版本：${V}**`)) E('README.md 版本标记未同步');

// 前端网关前缀纪律（C4 / C5 / C11）
const index = read('kwinklineup/app/www/index.html');
if (!index.includes('__BASE_HREF__')) E('index.html 缺少服务端注入的 <base href> 占位符');
const appjs = read('kwinklineup/app/www/assets/app.js');
if (/fetch\(\s*['"]\/api/.test(appjs)) E('前端禁止写死绝对路径 /api/...（会打到门户根）');
if (/crypto\.(subtle|randomUUID)|navigator\.clipboard/.test(appjs)) E('前端不得依赖非安全上下文才有的浏览器 API');
if (!read('kwinklineup/app/server/api.js').includes("service: 'kwinklineup'")) E('/api/health 缺少应用专属服务指纹（C8）');

// 编码（A5）：cmd 与 manifest 不得有 BOM / CRLF
for (const rel of ['kwinklineup/manifest', ...cmdNames.map((c) => `kwinklineup/cmd/${c}`)]) {
  const b = fs.readFileSync(path.join(ROOT, rel));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) E(`${rel} 含 UTF-8 BOM`);
  if (b.includes(Buffer.from('\r\n'))) E(`${rel} 含 CRLF`);
}

// 产物反向断言（A8）
const forbidden = [];
function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', '.git', '.dev-data'].includes(e.name)) forbidden.push(path.relative(ROOT, p));
      else scan(p);
    } else if (/\.(node|fpk|tgz|log)$/i.test(e.name)) forbidden.push(path.relative(ROOT, p));
  }
}
scan(PACK);
if (forbidden.length) E(`包目录内不应出现: ${forbidden.join(', ')}`);

for (const f of ['kwinklineup/ICON.PNG', 'kwinklineup/ICON_256.PNG']) {
  const b = fs.readFileSync(path.join(ROOT, f));
  if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) E(`${f} 不是合法 PNG`);
}

infos.push(`版本 ${V} · appname ${APP} · 包目录 ${path.relative(ROOT, PACK)}`);
if (errors.length) {
  console.error(`❌ 打包门禁未通过（${errors.length} 项）：`);
  for (const e of errors) console.error('   - ' + e);
  process.exit(1);
}
console.log(`✅ 打包结构门禁通过 · ${infos.join(' · ')}`);
