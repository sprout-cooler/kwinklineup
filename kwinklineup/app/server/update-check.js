'use strict';
/**
 * update-check.js —— 「检查更新」服务端代理（零依赖，只用 Node 内置模块）
 *
 * 为什么必须走后端：前端 CSP 是 connect-src 'self'，直连 Gitee 会被浏览器拦；
 * 局域网 IP 下还叠加 CORS 限制。所以由服务端去取，前端只连自己。
 *
 * 更新源：Gitee 开放 API（公开仓库免 token，实测 200）
 *   GET https://gitee.com/api/v5/repos/{owner}/{repo}/releases/latest
 *   → { tag_name, body, created_at, assets[] }
 * owner/repo 与发行版页地址都从 repo-links.js 推导，不在这里另写一份。
 *
 * 契约（GET /api/update-check，浏览器拿到的扁平对象）：
 *   成功  { ok:true,  current, latest, hasUpdate, releaseUrl, notes, publishedAt }
 *   失败  { ok:false, current, reason, message, releaseUrl }   ← 仍是 HTTP 200
 * 失败返回 200 而不是 5xx：前端要据此降级为「请到应用中心更新」，不是报错白屏。
 */
const https = require('node:https');
const { APP_VERSION } = require('./version');
const REPO_LINKS = require('./repo-links');

const TIMEOUT_MS = 6000;
const NOTES_LIMIT = 1500;
/** 响应体上限：发行版元数据只有几 KB（实测现网 2820 字节），上游异常返回大页面时据此快速失败 */
const BODY_LIMIT = 512 * 1024;

/** 从仓库地址解析 owner/repo（唯一事实来源是 repo-links.js） */
function parseRepo(url) {
  const m = /gitee\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

function releasesPage() {
  const base = String(REPO_LINKS.GITEE_URL || '').replace(/\.git$/, '').replace(/\/+$/, '');
  return base ? `${base}/releases` : '';
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const req = https.get(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'kwinklineup-update-check' },
      timeout: TIMEOUT_MS
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > BODY_LIMIT) {
          req.destroy();
          fail(new Error('更新源响应过大'));
          return;
        }
        chunks.push(c);
      });
      // 上游在响应体中途复位连接时只有 res 会 emit 'error'（req 不再报），
      // 不监听它 Promise 就永远不 settle —— 前端只能干等到自己的 12s 超时才拿到失败。
      res.on('error', fail);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) {
          fail(Object.assign(new Error(`更新源返回 HTTP ${res.statusCode}`), { status: res.statusCode }));
          return;
        }
        try { succeed(JSON.parse(text)); }
        catch (e) { fail(new Error('更新源返回的不是合法 JSON')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求更新源超时')));
    req.on('error', fail);
  });
}

function normalize(v) {
  // 顺序必须是「先 trim 再去 v 前缀」：反过来时 ' v1.2.3' 里的 v 还在，
  // 会被当成版本号第一段（解析成 0.2.3），并且 latest 会原样带着 v 回给前端（显示成 vv1.2.3）。
  return String(v == null ? '' : v).trim().replace(/^v/i, '');
}

/** 语义化版本比较：只比数字段，预发布后缀不参与（够用于「有没有新版」判断） */
function compareVersion(a, b) {
  const pa = normalize(a).split('.');
  const pb = normalize(b).split('.');
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = parseInt(pa[i], 10) || 0;
    const y = parseInt(pb[i], 10) || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function truncate(text) {
  const s = String(text || '').trim();
  return s.length > NOTES_LIMIT ? `${s.slice(0, NOTES_LIMIT)}…` : s;
}

async function checkUpdate() {
  const current = normalize(APP_VERSION);
  const releaseUrl = releasesPage();
  const target = parseRepo(REPO_LINKS.GITEE_URL);
  if (!target) {
    return { ok: false, current, reason: 'config', message: '未配置源码仓库地址，无法查询发行版。', releaseUrl };
  }
  const api = `https://gitee.com/api/v5/repos/${target.owner}/${target.repo}/releases/latest`;
  try {
    const json = await fetchJson(api);
    const latest = normalize(json && (json.tag_name || json.name));
    if (!latest) {
      return { ok: false, current, reason: 'empty', message: '更新源没有返回版本号。', releaseUrl };
    }
    return {
      ok: true,
      current,
      latest,
      hasUpdate: compareVersion(latest, current) > 0,
      releaseUrl,
      notes: truncate(json.body),
      publishedAt: json.created_at || json.released_at || ''
    };
  } catch (e) {
    const notFound = e && e.status === 404;
    return {
      ok: false,
      current,
      reason: notFound ? 'no-release' : 'network',
      message: notFound
        ? '更新源上还没有正式发布记录。'
        : `无法连接更新服务（${(e && e.message) || '未知错误'}）。`,
      releaseUrl
    };
  }
}

module.exports = { checkUpdate, compareVersion };
