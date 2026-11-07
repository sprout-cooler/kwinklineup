'use strict';
/**
 * validate.js —— 纯函数校验层（零依赖、无 I/O，可直接单测）
 *
 * 设计依据见 docs/RESEARCH.md §2/§3（MediaTracker 用 AJV、CineTrack 单独列 Input Validation）。
 * 所有对外写入都必须先过这里，返回统一结构：
 *   { ok: true,  value: {...} }
 *   { ok: false, fields: [{ field, message }, ...] }
 */

const TYPES = Object.freeze(['movie', 'series', 'documentary', 'animation', 'other']);
const STATUSES = Object.freeze(['want', 'watched']);
const VISIBILITIES = Object.freeze(['private', 'shared']);
const MEMBER_ROLES = Object.freeze(['admin', 'member']);
const COLLAB_ROLES = Object.freeze(['viewer', 'editor']);
const SORTS = Object.freeze(['created_at', 'updated_at', 'year', 'title', 'type', 'my_rating']);
const SORT_ORDERS = Object.freeze(['asc', 'desc']);

const TYPE_LABELS = Object.freeze({
  movie: '电影', series: '剧集', documentary: '纪录片', animation: '动画', other: '其他'
});
const STATUS_LABELS = Object.freeze({ want: '待看', watched: '已看', none: '未标记' });

const CURRENT_YEAR = new Date().getUTCFullYear();
const YEAR_MIN = 1888;              // 世界最早公开放映影片年份
const YEAR_MAX = CURRENT_YEAR + 5;  // 允许少量未来定档作品

// 控制字符（不含 \t \n \r，它们单独处理）
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function cleanText(input, multiline = false) {
  let s = String(input).replace(CONTROL_CHARS, '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!multiline) s = s.replace(/\n/g, ' ').replace(/\t/g, ' ');
  return s.trim();
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 收集器：所有校验器共用一个，便于一次性拿到所有字段错误 */
function collector() {
  const fields = [];
  return {
    fields,
    add(field, message) { fields.push({ field, message }); },
    done(value) { return fields.length ? { ok: false, fields } : { ok: true, value }; }
  };
}

function text(c, raw, name, opt = {}) {
  const { required = false, min = 0, max = 200, multiline = false, def = '' } = opt;
  if (raw === undefined || raw === null || raw === '') {
    if (required) { c.add(name, '此项为必填'); return def; }
    return def;
  }
  if (typeof raw !== 'string') { c.add(name, '必须是字符串'); return def; }
  const s = cleanText(raw, multiline);
  if (required && !s) { c.add(name, '此项为必填'); return def; }
  if (s.length < min) { c.add(name, `不能少于 ${min} 个字符`); return def; }
  if (s.length > max) { c.add(name, `不能超过 ${max} 个字符`); return def; }
  return s;
}

const HTTP_URL = /^https?:\/\//i;
function safeUrl(s, allowRelative) {
  if (!s) return false;
  if (allowRelative && s.startsWith('/') && !s.startsWith('//')) {
    return /^\/[^\s]*$/.test(s);
  }
  if (!HTTP_URL.test(s)) return false;   // 拒绝 javascript: / data: / 协议相对 URL
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch { return false; }
}

function urlField(c, raw, name, { allowRelative = false, max = 500 } = {}) {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string') { c.add(name, '必须是字符串'); return ''; }
  const s = cleanText(raw);
  if (s.length > max) { c.add(name, `不能超过 ${max} 个字符`); return ''; }
  if (!safeUrl(s, allowRelative)) {
    c.add(name, allowRelative
      ? '只允许 http(s) 链接或以 / 开头的站内路径'
      : '只允许 http(s) 链接');
    return '';
  }
  return s;
}

function stringArray(c, raw, name, { maxItems = 20, maxLen = 24, required = false } = {}) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) c.add(name, '此项为必填');
    return [];
  }
  if (!Array.isArray(raw)) { c.add(name, '必须是数组'); return []; }
  if (raw.length > maxItems) { c.add(name, `最多 ${maxItems} 项`); return []; }
  const out = [];
  const seen = new Set();
  raw.forEach((entry, i) => {
    if (typeof entry !== 'string') { c.add(`${name}[${i}]`, '必须是字符串'); return; }
    const s = cleanText(entry);
    if (!s) return;                       // 空项直接丢弃，不算错误
    if (s.length > maxLen) { c.add(`${name}[${i}]`, `不能超过 ${maxLen} 个字符`); return; }
    const key = s.toLocaleLowerCase();
    if (seen.has(key)) return;           // 去重
    seen.add(key);
    out.push(s);
  });
  return out;
}

function integer(c, raw, name, { min, max, nullable = true, label = '数值' } = {}) {
  if (raw === undefined || raw === null || raw === '') {
    return nullable ? null : (c.add(name, '此项为必填'), null);
  }
  let n = raw;
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) n = Number(raw.trim());
  if (typeof n !== 'number' || !Number.isInteger(n)) { c.add(name, `${label}必须是整数`); return null; }
  if (n < min || n > max) { c.add(name, `${label}必须在 ${min} 到 ${max} 之间`); return null; }
  return n;
}

function enumField(c, raw, name, allowed, { required = true, def = null } = {}) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) c.add(name, '此项为必填');
    return def;
  }
  if (typeof raw !== 'string' || !allowed.includes(raw)) {
    c.add(name, `只能是：${allowed.join(' / ')}`);
    return def;
  }
  return raw;
}

/** 片单：创建为全量校验，修改为部分校验（partial=true 时未提供的字段不校验） */
function validateList(input, { partial = false } = {}) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = {};
  const need = (k) => !partial || Object.prototype.hasOwnProperty.call(input, k);
  if (need('title')) value.title = text(c, input.title, 'title', { required: true, min: 1, max: 80 });
  if (need('description')) value.description = text(c, input.description, 'description', { max: 500 });
  if (need('visibility')) value.visibility = enumField(c, input.visibility, 'visibility', VISIBILITIES);
  return c.done(value);
}

/** 影视条目：字段与校验规则见 DESIGN.md §2.6 */
function validateItem(input, { partial = false } = {}) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = {};
  const need = (k) => !partial || Object.prototype.hasOwnProperty.call(input, k);

  if (need('title')) value.title = text(c, input.title, 'title', { required: true, min: 1, max: 120 });
  if (need('original_title')) value.original_title = text(c, input.original_title, 'original_title', { max: 120 });
  if (need('type')) value.type = enumField(c, input.type, 'type', TYPES);
  if (need('year')) value.year = integer(c, input.year, 'year', { min: YEAR_MIN, max: YEAR_MAX, label: '年份' });
  if (need('director')) value.director = text(c, input.director, 'director', { max: 120 });
  if (need('cast')) value.cast = stringArray(c, input.cast, 'cast', { maxItems: 30, maxLen: 60 });
  if (need('synopsis')) value.synopsis = text(c, input.synopsis, 'synopsis', { max: 2000, multiline: true });
  if (need('cover_url')) value.cover_url = urlField(c, input.cover_url, 'cover_url', { allowRelative: true });
  if (need('region')) value.region = text(c, input.region, 'region', { max: 60 });
  if (need('tags')) value.tags = stringArray(c, input.tags, 'tags', { maxItems: 20, maxLen: 24 });

  if (need('reference_links')) {
    const raw = input.reference_links;
    const links = [];
    if (raw !== undefined && raw !== null && raw !== '') {
      if (!Array.isArray(raw)) {
        c.add('reference_links', '必须是数组');
      } else if (raw.length > 10) {
        c.add('reference_links', '最多 10 条资料链接');
      } else {
        raw.forEach((entry, i) => {
          if (!isPlainObject(entry)) { c.add(`reference_links[${i}]`, '必须是对象'); return; }
          const label = text(c, entry.label, `reference_links[${i}].label`, { max: 60 });
          const url = urlField(c, entry.url, `reference_links[${i}].url`, { allowRelative: false });
          if (url) links.push({ label: label || url, url });
        });
      }
    }
    value.reference_links = links;
  }
  return c.done(value);
}

/** 个人记录：状态 / 评分 / 影评（评分与影评可单独编辑） */
function validatePersonal(input) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = {
    status: enumField(c, input.status, 'status', STATUSES),
    rating: integer(c, input.rating, 'rating', { min: 1, max: 10, label: '评分' }),
    review: text(c, input.review, 'review', { max: 2000, multiline: true }) || null
  };
  return c.done(value);
}

function validateLogin(input) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = {
    username: text(c, input.username, 'username', { required: true, min: 3, max: 32 }),
    password: typeof input.password === 'string' ? input.password : ''
  };
  if (!value.password) c.add('password', '密码不能为空');
  if (value.password.length > 128) c.add('password', '密码不能超过 128 个字符');
  return c.done(value);
}

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
function validateMember(input, { partial = false } = {}) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = {};
  const need = (k) => !partial || Object.prototype.hasOwnProperty.call(input, k);
  if (need('username')) {
    const u = text(c, input.username, 'username', { required: true, min: 3, max: 32 });
    if (u && !USERNAME_RE.test(u)) c.add('username', '只能包含字母、数字、_ . -，长度 3–32');
    value.username = u;
  }
  if (need('display_name')) value.display_name = text(c, input.display_name, 'display_name', { required: true, min: 1, max: 40 });
  if (need('password')) {
    const p = typeof input.password === 'string' ? input.password : '';
    if (p.length < 8 || p.length > 128) c.add('password', '密码长度必须在 8 到 128 之间');
    value.password = p;
  }
  if (need('role')) value.role = enumField(c, input.role, 'role', MEMBER_ROLES);
  return c.done(value);
}

function validatePasswordChange(input) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const oldPwd = typeof input.old_password === 'string' ? input.old_password : '';
  const newPwd = typeof input.new_password === 'string' ? input.new_password : '';
  if (!oldPwd) c.add('old_password', '原密码不能为空');
  if (newPwd.length < 8 || newPwd.length > 128) c.add('new_password', '新密码长度必须在 8 到 128 之间');
  return c.done({ old_password: oldPwd, new_password: newPwd });
}

/** 查询参数：筛选 + 排序 + 分页，见 DESIGN.md §4.1 */
function validateQuery(q) {
  const c = collector();
  const out = {};

  out.listId = q.get('listId') ? cleanText(q.get('listId')) : '';

  const typeRaw = q.get('type');
  if (typeRaw) {
    const types = cleanText(typeRaw).split(',').map((s) => s.trim()).filter(Boolean);
    const bad = types.filter((t) => !TYPES.includes(t));
    if (bad.length) c.add('type', `未知类型：${bad.join(', ')}；可用：${TYPES.join(', ')}`);
    out.types = [...new Set(types)];
  } else out.types = [];

  out.yearFrom = integer(c, q.get('yearFrom'), 'yearFrom', { min: YEAR_MIN, max: YEAR_MAX, label: '起始年份' });
  out.yearTo = integer(c, q.get('yearTo'), 'yearTo', { min: YEAR_MIN, max: YEAR_MAX, label: '结束年份' });
  if (out.yearFrom && out.yearTo && out.yearFrom > out.yearTo) c.add('yearTo', '结束年份不能小于起始年份');

  out.tag = q.get('tag') ? text(c, q.get('tag'), 'tag', { max: 24 }) : '';

  const statusRaw = q.get('status');
  if (statusRaw) {
    const s = cleanText(statusRaw);
    if (![...STATUSES, 'none'].includes(s)) c.add('status', '状态只能是 want / watched / none');
    out.status = s;
  } else out.status = '';

  out.q = q.get('q') ? text(c, q.get('q'), 'q', { max: 80 }) : '';

  out.sort = SORTS.includes(q.get('sort')) ? q.get('sort') : (q.get('sort') ? (c.add('sort', `排序字段只能是：${SORTS.join(', ')}`), 'created_at') : 'created_at');
  out.order = SORT_ORDERS.includes(q.get('order')) ? q.get('order') : (q.get('order') ? (c.add('order', '排序方向只能是 asc / desc'), 'desc') : 'desc');

  const page = integer(c, q.get('page'), 'page', { min: 1, max: 10000, label: '页码' });
  const pageSize = integer(c, q.get('pageSize'), 'pageSize', { min: 1, max: 100, label: '每页条数' });
  out.page = page || 1;
  out.pageSize = pageSize || 20;
  return c.done(out);
}

function validateCollaboratorRole(input) {
  const c = collector();
  if (!isPlainObject(input)) { c.add('body', '请求体必须是 JSON 对象'); return c.done({}); }
  const value = { role: enumField(c, input.role, 'role', COLLAB_ROLES) };
  return c.done(value);
}

module.exports = {
  TYPES, STATUSES, VISIBILITIES, MEMBER_ROLES, COLLAB_ROLES, SORTS, SORT_ORDERS,
  TYPE_LABELS, STATUS_LABELS, YEAR_MIN, YEAR_MAX,
  cleanText, safeUrl, isPlainObject,
  validateList, validateItem, validatePersonal, validateLogin,
  validateMember, validatePasswordChange, validateQuery, validateCollaboratorRole
};
