'use strict';
/**
 * auth.js —— 密码摘要、会话、双形态身份解析
 *
 * 安全边界（金标准 B3）：
 *   · fnOS 网关形态只有 Unix Socket 一个入口，X-Trim-* 由网关注入，可信；
 *   · 独立 Docker 形态走 TCP，X-Trim-* 任何人都能伪造 → 一律忽略，只认 Bearer。
 */

const crypto = require('node:crypto');
const { cleanText } = require('./validate');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  let derived;
  try { derived = crypto.scryptSync(String(password), parts[1], 64); }
  catch { return false; }
  const expected = Buffer.from(parts[2], 'hex');
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** 生成会话令牌并写入 store（store 负责持久化） */
function createSession(store, memberId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  store.data.sessions.push({
    token_hash: tokenHash(token),
    member_id: memberId,
    expires_at: new Date(now + SESSION_TTL_MS).toISOString(),
    created_at: new Date(now).toISOString()
  });
  store.persist();
  return token;
}

function parseBearer(headers) {
  const raw = headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(raw));
  return m ? m[1].trim() : null;
}

/**
 * HTTP 头是字节串（ByteString），网关若遇到非 ASCII 用户名，可能以
 * 百分号编码或原始 UTF-8 字节下发；Node 的 http 解析器会把后者按 latin1
 * 还原成乱码。这里做有依据的可逆解码，解码不出可打印文本时保持原值，
 * 避免把显示名写坏。ASCII 用户名（网关文档示例 admin）原样返回。
 */
function decodeHeaderText(raw) {
  const s = String(raw || '');
  if (/%[0-9A-Fa-f]{2}/.test(s)) {
    try { return decodeURIComponent(s); } catch { /* 落到字节还原分支 */ }
  }
  if (!/[^\x00-\x7f]/.test(s)) return s;
  const restored = Buffer.from(s, 'latin1').toString('utf8');
  return restored.includes('\ufffd') ? s : restored;
}

/**
 * 返回 { member, tokenHash }；member 可能为 null（未登录）。
 * gatewayMode 下若收到 X-Trim-Userid，按 trim_uid 自动开户（幂等）。
 */
function resolveIdentity(store, headers, env) {
  const h = headers || {};
  if (env.gatewayPrefix && h['x-trim-userid']) {
    const uid = cleanText(h['x-trim-userid']);
    if (!uid) return { member: null, tokenHash: null };
    const rawName = cleanText(decodeHeaderText(h['x-trim-username'])) || `fnos-${uid}`;
    const isAdmin = String(h['x-trim-isadmin'] || '').toLowerCase() === 'true';
    const member = store.ensureTrimMember({ uid, displayName: rawName, isAdmin });
    return { member, tokenHash: null };
  }
  const token = parseBearer(h);
  if (!token) return { member: null, tokenHash: null };
  const th = tokenHash(token);
  return { member: store.findSession(th), tokenHash: th };
}

module.exports = {
  SESSION_TTL_MS, hashPassword, verifyPassword, newId, tokenHash,
  createSession, parseBearer, resolveIdentity
};
