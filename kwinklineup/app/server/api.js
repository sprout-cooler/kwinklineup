'use strict';
/**
 * api.js —— 与 HTTP 完全解耦的业务路由层（便于单测直接调用）
 *
 * handle(ctx) 为 async，返回 { status, body }；body 统一为 { ok:true,data } / { ok:false,error }。
 * 外部元数据数据源的检索 / 测试连接 / 导入需要 await，其余 handler 保持同步亦可被 await。
 * ctx = { store, member, tokenHash, method, apiPath, query, body, env }
 */

const {
  TYPES, STATUSES, VISIBILITIES, MEMBER_ROLES, COLLAB_ROLES, SORTS,
  TYPE_LABELS, STATUS_LABELS, YEAR_MIN, YEAR_MAX, cleanText,
  validateList, validateItem, validatePersonal, validateLogin,
  validateMember, validatePasswordChange, validateQuery, validateCollaboratorRole
} = require('./validate');
const P = require('./permissions');
const { hashPassword, verifyPassword, newId, createSession } = require('./auth');
const { APP_VERSION } = require('./version');
const REPO_LINKS = require('./repo-links');
const { SourcesConfig } = require('./sources-config');
const META = require('./metadata-sources');
const REFRESH = require('./metadata-refresh');
const UPDATE_CHECK = require('./update-check');

class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status; this.code = code; this.fields = fields;
  }
}
function fail(status, code, message, fields) { throw new ApiError(status, code, message, fields); }
function ok(data, status = 200) { return { status, data }; }
function bad(result) {
  if (result.ok) return result.value;
  fail(400, 'VALIDATION_ERROR', '数据校验未通过', result.fields);
}
function needMember(ctx) {
  if (!ctx.member) fail(401, 'UNAUTHORIZED', '请先登录');
  if (ctx.member.disabled) fail(403, 'ACCOUNT_DISABLED', '账号已被停用');
  return ctx.member;
}
function requireObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(400, 'VALIDATION_ERROR', '请求体必须是 JSON 对象', [{ field: 'body', message: '请求体必须是 JSON 对象' }]);
  }
  return body;
}

function publicMember(m, full = false) {
  if (!m) return null;
  const base = { id: m.id, username: m.username, display_name: m.display_name, role: m.role };
  if (full) Object.assign(base, { disabled: m.disabled, created_at: m.created_at, has_password: Boolean(m.password_hash) });
  return base;
}

function enums() {
  return {
    types: TYPES.map((v) => ({ value: v, label: TYPE_LABELS[v] })),
    statuses: STATUSES.map((v) => ({ value: v, label: STATUS_LABELS[v] })),
    visibilities: VISIBILITIES.map((v) => ({ value: v, label: v === 'shared' ? '家庭共享' : '仅自己' })),
    memberRoles: MEMBER_ROLES.map((v) => ({ value: v, label: v === 'admin' ? '家庭管理员' : '普通成员' })),
    collaboratorRoles: COLLAB_ROLES.map((v) => ({ value: v, label: v === 'editor' ? '可编辑' : '只读' })),
    sorts: SORTS.map((v) => ({ value: v })),
    yearMin: YEAR_MIN, yearMax: YEAR_MAX, ratingMin: 1, ratingMax: 10
  };
}

function serializeItem(store, item) {
  const list = store.list(item.list_id);
  const owner = store.member(item.created_by);
  return {
    ...item,
    list_title: list ? list.title : '',
    created_by_name: owner ? owner.display_name : ''
  };
}

function listSummary(store, member, list) {
  const owner = store.member(list.owner_id);
  return {
    ...list,
    item_count: store.data.items.filter((i) => i.list_id === list.id).length,
    owner_name: owner ? owner.display_name : '',
    my_role: P.collaboratorRole(store, list, member),
    collaborator_count: store.data.collaborators.filter((c) => c.list_id === list.id).length
  };
}

function assertListVisible(store, member, listId) {
  const list = store.list(listId);
  if (!list || !P.canViewList(store, member, list)) fail(404, 'NOT_FOUND', '片单不存在');
  return list;
}
function assertItemVisible(store, member, itemId) {
  const item = store.item(itemId);
  if (!item || !P.canViewList(store, member, store.list(item.list_id))) fail(404, 'NOT_FOUND', '条目不存在');
  return item;
}
function ownRecord(store, member, itemId) {
  return store.data.memberItems.find((r) => r.member_id === member.id && r.item_id === itemId) || null;
}
/** 任何显式指定他人 memberId 的读/写都拒绝：个人数据严格隔离 */
function rejectForeignMember(ctx) {
  const requested = ctx.query.get('memberId');
  if (requested && requested !== ctx.member.id) {
    fail(403, 'FORBIDDEN', '个人观看状态与影评仅本人可读写');
  }
}

function familyStats(store, itemId) {
  const rows = store.data.memberItems.filter((r) => r.item_id === itemId);
  const ratings = rows.map((r) => r.rating).filter((r) => typeof r === 'number');
  return {
    total: rows.length,
    want: rows.filter((r) => r.status === 'want').length,
    watched: rows.filter((r) => r.status === 'watched').length,
    rated_count: ratings.length,
    average_rating: ratings.length
      ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10
      : null
  };
}

/* ------------------------------------------- 外部元数据数据源辅助 */
/** 每个 DATA_DIR 一份配置实例；凭证文件与 lineup.json 物理隔离 */
const sourceConfigs = new Map();
function getSourcesConfig(ctx) {
  if (ctx.sourcesConfig) return ctx.sourcesConfig;
  const dir = (ctx.env && ctx.env.dataDir) || process.cwd();
  if (!sourceConfigs.has(dir)) sourceConfigs.set(dir, new SourcesConfig({ dataDir: dir }));
  return sourceConfigs.get(dir);
}
function requireAdmin(ctx) {
  const m = needMember(ctx);
  if (!P.isAdmin(m)) fail(403, 'FORBIDDEN', '数据源配置仅家庭管理员可管理');
  return m;
}
function sourceById(ctx, id) {
  const cfg = getSourcesConfig(ctx);
  const s = cfg.internal(id);
  if (!s) fail(404, 'NOT_FOUND', '数据源不存在');
  return { cfg, s };
}
/** 检索/导入只认当前启用的数据源，普通成员不能借参数切换到别的接入地址 */
function activeSource(ctx) {
  const cfg = getSourcesConfig(ctx);
  const s = cfg.active();
  if (!s) fail(404, 'NOT_FOUND', '当前数据源不存在');
  if (!s.enabled) fail(409, 'SOURCE_DISABLED', '当前数据源已停用，请在数据源配置页启用或切换');
  if (!s.baseUrl) fail(400, 'SOURCE_NOT_CONFIGURED', '当前数据源尚未填写接入地址');
  return s;
}
function insertItem(ctx, m, list, input) {
  const now = ctx.store.now();
  const item = {
    id: newId('itm'), family_id: m.family_id, list_id: list.id,
    ...input, created_by: m.id, created_at: now, updated_at: now
  };
  ctx.store.data.items.push(item);
  ctx.store.persist();
  return item;
}

/* ------------------------------------------------------------------ 路由表 */

function compile(pattern) {
  const keys = [];
  const parts = pattern.split('/').map((seg) => {
    if (seg.startsWith(':')) { keys.push(seg.slice(1)); return '([^/]+)'; }
    return seg;
  });
  return { re: new RegExp('^' + parts.join('/') + '$'), keys };
}

const ROUTES = [];
function route(method, pattern, handler) {
  const c = compile(pattern);
  ROUTES.push({ method, ...c, handler });
}

/** 健康检查：带应用专属 service 指纹（金标准 C8），无需登录 */
route('GET', 'health', (ctx) => ok({
  status: 'ok', service: 'kwinklineup', version: APP_VERSION,
  mode: ctx.env.gatewayPrefix ? 'gateway' : 'standalone',
  time: new Date().toISOString()
}));

/**
 * 检查更新：服务端代理 Gitee releases/latest。
 * 前端 CSP 是 connect-src 'self'，不能直连外部，必须由服务端代取。
 * 取不到更新源时仍返回 ok:false 的业务对象，前端降级为「请到应用中心更新」。
 */
route('GET', 'update-check', async () => ok(await UPDATE_CHECK.checkUpdate()));

route('GET', 'bootstrap', (ctx) => {
  const member = ctx.member;
  const family = member ? ctx.store.familyOf(member.id) : null;
  const members = member
    ? ctx.store.data.members
      .filter((m) => m.family_id === member.family_id)
      .map((m) => publicMember(m, P.isAdmin(member)))
    : [];
  return ok({
    member: publicMember(member, true),
    family, members, enums: enums(), version: APP_VERSION, links: REPO_LINKS,
    mode: ctx.env.gatewayPrefix ? 'gateway' : 'standalone',
    need_login: !member && !ctx.env.gatewayPrefix
  });
});

route('POST', 'auth/login', (ctx) => {
  if (ctx.env.gatewayPrefix) fail(400, 'GATEWAY_MODE', '网关形态由 fnOS 统一登录，无需账号密码');
  const input = bad(validateLogin(requireObject(ctx.body)));
  const m = ctx.store.data.members.find(
    (x) => x.username === input.username && !x.disabled && x.password_hash
  );
  if (!m || !verifyPassword(input.password, m.password_hash)) fail(401, 'BAD_CREDENTIALS', '用户名或密码错误');
  const token = createSession(ctx.store, m.id);
  return ok({ token, member: publicMember(m, true) });
});

route('POST', 'auth/logout', (ctx) => {
  needMember(ctx);
  if (ctx.tokenHash) ctx.store.destroySession(ctx.tokenHash);
  return ok({ logged_out: true });
});

route('POST', 'auth/password', (ctx) => {
  const m = needMember(ctx);
  const input = bad(validatePasswordChange(requireObject(ctx.body)));
  if (!m.password_hash) fail(400, 'NO_PASSWORD', '网关账号不支持密码修改');
  if (!verifyPassword(input.old_password, m.password_hash)) fail(400, 'BAD_CREDENTIALS', '原密码不正确');
  m.password_hash = hashPassword(input.new_password);
  ctx.store.destroySessionsOf(m.id);
  ctx.store.persist();
  return ok({ changed: true, re_login_required: true });
});

/* --- 家庭成员 --- */
route('GET', 'members', (ctx) => {
  const m = needMember(ctx);
  const rows = ctx.store.data.members.filter((x) => x.family_id === m.family_id);
  return ok({ members: rows.map((x) => publicMember(x, P.isAdmin(m))) });
});

route('POST', 'members', (ctx) => {
  const actor = needMember(ctx);
  if (!P.canManageMembers(actor)) fail(403, 'FORBIDDEN', '只有家庭管理员可以新增成员');
  const input = bad(validateMember(requireObject(ctx.body)));
  if (ctx.store.data.members.some((x) => x.family_id === actor.family_id && x.username === input.username)) {
    fail(409, 'CONFLICT', '该用户名已存在');
  }
  const m = {
    id: newId('mem'), family_id: actor.family_id, username: input.username,
    display_name: input.display_name, password_hash: hashPassword(input.password),
    role: input.role, trim_uid: null, disabled: false, created_at: ctx.store.now()
  };
  ctx.store.data.members.push(m);
  ctx.store.persist();
  return ok({ member: publicMember(m, true) }, 201);
});

route('PATCH', 'members/:id', (ctx) => {
  const actor = needMember(ctx);
  if (!P.canManageMembers(actor)) fail(403, 'FORBIDDEN', '只有家庭管理员可以修改成员');
  const target = ctx.store.member(ctx.params.id);
  if (!target || target.family_id !== actor.family_id) fail(404, 'NOT_FOUND', '成员不存在');
  const input = bad(validateMember(requireObject(ctx.body), { partial: true }));
  const willLoseAdmin = (input.role === 'member' && target.role === 'admin') || input.disabled === true;
  if (willLoseAdmin && target.id === actor.id) {
    const activeAdmins = ctx.store.data.members.filter(
      (x) => x.family_id === actor.family_id && x.role === 'admin' && !x.disabled
    );
    if (activeAdmins.length <= 1) fail(409, 'LAST_ADMIN', '不能停用或降级最后一个家庭管理员');
  }
  if (input.display_name !== undefined) target.display_name = input.display_name;
  if (input.role !== undefined) target.role = input.role;
  if (ctx.body && Object.prototype.hasOwnProperty.call(ctx.body, 'disabled')) {
    if (typeof ctx.body.disabled !== 'boolean') fail(400, 'VALIDATION_ERROR', 'disabled 必须是布尔值');
    target.disabled = ctx.body.disabled;
    if (target.disabled) ctx.store.destroySessionsOf(target.id);
  }
  ctx.store.persist();
  return ok({ member: publicMember(target, true) });
});

route('DELETE', 'members/:id', (ctx) => {
  const actor = needMember(ctx);
  if (!P.canManageMembers(actor)) fail(403, 'FORBIDDEN', '只有家庭管理员可以删除成员');
  const target = ctx.store.member(ctx.params.id);
  if (!target || target.family_id !== actor.family_id) fail(404, 'NOT_FOUND', '成员不存在');
  if (target.id === actor.id) fail(409, 'CONFLICT', '不能删除自己，请改用停用');
  const owns = ctx.store.data.lists.some((l) => l.owner_id === target.id) ||
    ctx.store.data.items.some((i) => i.created_by === target.id) ||
    ctx.store.data.memberItems.some((r) => r.member_id === target.id) ||
    ctx.store.data.collaborators.some((c) => c.member_id === target.id);
  if (owns) fail(409, 'HAS_DATA', '该成员已有数据，请改用「停用」而不是删除');
  ctx.store.data.members = ctx.store.data.members.filter((x) => x.id !== target.id);
  ctx.store.destroySessionsOf(target.id);
  ctx.store.persist();
  return ok({ deleted: true });
});

/* --- 片单 --- */
route('GET', 'lists', (ctx) => {
  const m = needMember(ctx);
  let rows = P.visibleLists(ctx.store, m);
  const visibility = ctx.query.get('visibility');
  if (visibility) {
    if (!VISIBILITIES.includes(visibility)) fail(400, 'VALIDATION_ERROR', 'visibility 取值非法');
    rows = rows.filter((l) => l.visibility === visibility);
  }
  const q = (ctx.query.get('q') || '').trim().toLowerCase();
  if (q) rows = rows.filter((l) => (l.title + ' ' + l.description).toLowerCase().includes(q));
  const sort = ctx.query.get('sort') || 'created_at';
  const order = ctx.query.get('order') === 'asc' ? 1 : -1;
  const allowed = ['created_at', 'updated_at', 'title'];
  if (!allowed.includes(sort)) fail(400, 'VALIDATION_ERROR', 'sort 取值非法');
  rows.sort((a, b) => String(a[sort]).localeCompare(String(b[sort])) * order);
  return ok({ lists: rows.map((l) => listSummary(ctx.store, m, l)), total: rows.length });
});

route('POST', 'lists', (ctx) => {
  const m = needMember(ctx);
  const body = requireObject(ctx.body);
  const input = bad(validateList({ visibility: 'shared', ...body }));
  const now = ctx.store.now();
  const list = {
    id: newId('lst'), family_id: m.family_id, owner_id: m.id,
    title: input.title, description: input.description, visibility: input.visibility,
    created_at: now, updated_at: now
  };
  ctx.store.data.lists.push(list);
  ctx.store.persist();
  return ok({ list: listSummary(ctx.store, m, list) }, 201);
});

route('GET', 'lists/:id', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  const collaborators = ctx.store.data.collaborators
    .filter((c) => c.list_id === list.id)
    .map((c) => ({ ...c, member: publicMember(ctx.store.member(c.member_id)) }));
  return ok({ list: listSummary(ctx.store, m, list), collaborators });
});

route('PATCH', 'lists/:id', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  if (!P.canEditList(ctx.store, m, list)) fail(403, 'FORBIDDEN', '只有片单创建者或家庭管理员可以修改片单');
  const input = bad(validateList(requireObject(ctx.body), { partial: true }));
  Object.assign(list, input, { updated_at: ctx.store.now() });
  ctx.store.persist();
  return ok({ list: listSummary(ctx.store, m, list) });
});

route('DELETE', 'lists/:id', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  if (!P.canDeleteList(ctx.store, m, list)) fail(403, 'FORBIDDEN', '只有片单创建者或家庭管理员可以删除片单');
  const removedItems = ctx.store.removeItemsOfList(list.id);
  ctx.store.persist();
  return ok({ deleted: true, removed_items: removedItems });
});

/* --- 片单协作者 --- */
route('GET', 'lists/:id/collaborators', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  return ok({
    collaborators: ctx.store.data.collaborators
      .filter((c) => c.list_id === list.id)
      .map((c) => ({ ...c, member: publicMember(ctx.store.member(c.member_id)) }))
  });
});

route('PUT', 'lists/:id/collaborators/:memberId', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  if (!P.canManageCollaborators(ctx.store, m, list)) fail(403, 'FORBIDDEN', '只有片单创建者或家庭管理员可以管理协作者');
  const target = ctx.store.member(ctx.params.memberId);
  if (!target || target.family_id !== m.family_id) fail(404, 'NOT_FOUND', '成员不存在');
  if (target.id === list.owner_id) fail(400, 'VALIDATION_ERROR', '片单创建者无需重复授权');
  const input = bad(validateCollaboratorRole(requireObject(ctx.body)));
  let c = ctx.store.data.collaborators.find(
    (x) => x.list_id === list.id && x.member_id === target.id
  );
  if (c) c.role = input.role;
  else {
    c = { list_id: list.id, member_id: target.id, role: input.role, created_at: ctx.store.now() };
    ctx.store.data.collaborators.push(c);
  }
  ctx.store.persist();
  return ok({ collaborator: { ...c, member: publicMember(target) } });
});

route('DELETE', 'lists/:id/collaborators/:memberId', (ctx) => {
  const m = needMember(ctx);
  const list = assertListVisible(ctx.store, m, ctx.params.id);
  if (!P.canManageCollaborators(ctx.store, m, list)) fail(403, 'FORBIDDEN', '只有片单创建者或家庭管理员可以管理协作者');
  const before = ctx.store.data.collaborators.length;
  ctx.store.data.collaborators = ctx.store.data.collaborators.filter(
    (c) => !(c.list_id === list.id && c.member_id === ctx.params.memberId)
  );
  ctx.store.persist();
  return ok({ deleted: ctx.store.data.collaborators.length !== before });
});

/* --- 影视条目 --- */
route('GET', 'items', (ctx) => {
  const m = needMember(ctx);
  const f = bad(validateQuery(ctx.query));
  let visible = new Set(P.visibleLists(ctx.store, m).map((l) => l.id));
  if (f.listId) {
    assertListVisible(ctx.store, m, f.listId);
    visible = new Set([f.listId]);
  }
  let rows = ctx.store.data.items.filter(
    (i) => i.family_id === m.family_id && visible.has(i.list_id)
  );
  if (f.types.length) rows = rows.filter((i) => f.types.includes(i.type));
  if (f.yearFrom !== null) rows = rows.filter((i) => i.year !== null && i.year >= f.yearFrom);
  if (f.yearTo !== null) rows = rows.filter((i) => i.year !== null && i.year <= f.yearTo);
  if (f.tag) {
    const t = f.tag.toLowerCase();
    rows = rows.filter((i) => i.tags.some((tag) => tag.toLowerCase() === t));
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    rows = rows.filter((i) => [i.title, i.original_title, i.director, i.synopsis, ...i.cast, ...i.tags]
      .join(' ').toLowerCase().includes(q));
  }
  const mine = new Map(
    ctx.store.data.memberItems.filter((r) => r.member_id === m.id).map((r) => [r.item_id, r])
  );
  if (f.status) {
    rows = rows.filter((i) => {
      const r = mine.get(i.id);
      if (f.status === 'none') return !r;
      return r && r.status === f.status;
    });
  }

  const dir = f.order === 'asc' ? 1 : -1;
  const cmp = (a, b) => {
    let av, bv;
    switch (f.sort) {
      case 'year': av = a.year ?? -1; bv = b.year ?? -1; break;
      case 'title': av = a.title; bv = b.title; break;
      case 'type': av = TYPES.indexOf(a.type); bv = TYPES.indexOf(b.type); break;
      case 'my_rating': av = mine.get(a.id)?.rating ?? -1; bv = mine.get(b.id)?.rating ?? -1; break;
      default: av = a[f.sort] || ''; bv = b[f.sort] || '';
    }
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
    return String(av).localeCompare(String(bv)) * dir;
  };
  rows.sort(cmp);
  // 稳定次序：同值时按 id 排，避免分页抖动
  rows.sort((a, b) => cmp(a, b) || a.id.localeCompare(b.id));

  const total = rows.length;
  const start = (f.page - 1) * f.pageSize;
  const pageRows = rows.slice(start, start + f.pageSize);
  const my = {};
  for (const i of pageRows) if (mine.has(i.id)) my[i.id] = mine.get(i.id);
  return ok({
    items: pageRows.map((i) => serializeItem(ctx.store, i)),
    total, page: f.page, pageSize: f.pageSize, my
  });
});

route('POST', 'items', (ctx) => {
  const m = needMember(ctx);
  const body = requireObject(ctx.body);
  if (typeof body.listId !== 'string' || !body.listId.trim()) {
    fail(400, 'VALIDATION_ERROR', '数据校验未通过', [{ field: 'listId', message: '必须指定所属片单' }]);
  }
  const list = assertListVisible(ctx.store, m, body.listId);
  if (!P.canCreateItem(ctx.store, m, list)) fail(403, 'FORBIDDEN', '没有权限在该片单新增条目');
  const input = bad(validateItem(body));
  const item = insertItem(ctx, m, list, input);
  return ok({ item: serializeItem(ctx.store, item) }, 201);
});

route('GET', 'items/:id', (ctx) => {
  const m = needMember(ctx);
  const item = assertItemVisible(ctx.store, m, ctx.params.id);
  return ok({
    item: serializeItem(ctx.store, item),
    my: ownRecord(ctx.store, m, item.id),
    family_stats: familyStats(ctx.store, item.id)
  });
});

route('PATCH', 'items/:id', (ctx) => {
  const m = needMember(ctx);
  const item = assertItemVisible(ctx.store, m, ctx.params.id);
  const list = ctx.store.list(item.list_id);
  if (!P.canEditItem(ctx.store, m, item, list)) fail(403, 'FORBIDDEN', '只能修改自己创建的条目，或由片单 owner / 编辑者 / 管理员修改');
  const input = bad(validateItem(requireObject(ctx.body), { partial: true }));
  Object.assign(item, input, { updated_at: ctx.store.now() });
  ctx.store.persist();
  return ok({ item: serializeItem(ctx.store, item) });
});

route('DELETE', 'items/:id', (ctx) => {
  const m = needMember(ctx);
  const item = assertItemVisible(ctx.store, m, ctx.params.id);
  const list = ctx.store.list(item.list_id);
  if (!P.canDeleteItem(ctx.store, m, item, list)) fail(403, 'FORBIDDEN', '没有权限删除该条目');
  ctx.store.removeItem(item.id);
  ctx.store.persist();
  return ok({ deleted: true });
});

/* --- 个人记录（严格私有） --- */
route('GET', 'items/:id/my', (ctx) => {
  const m = needMember(ctx);
  rejectForeignMember(ctx);
  assertItemVisible(ctx.store, m, ctx.params.id);
  return ok({ record: ownRecord(ctx.store, m, ctx.params.id) });
});

route('PUT', 'items/:id/my', (ctx) => {
  const m = needMember(ctx);
  rejectForeignMember(ctx);
  const item = assertItemVisible(ctx.store, m, ctx.params.id);
  const input = bad(validatePersonal(requireObject(ctx.body)));
  let r = ownRecord(ctx.store, m, item.id);
  const now = ctx.store.now();
  if (r) {
    Object.assign(r, input, { updated_at: now });
  } else {
    r = {
      id: newId('mi'), member_id: m.id, item_id: item.id,
      ...input, created_at: now, updated_at: now
    };
    ctx.store.data.memberItems.push(r);
  }
  ctx.store.persist();
  return ok({ record: r });
});

route('DELETE', 'items/:id/my', (ctx) => {
  const m = needMember(ctx);
  rejectForeignMember(ctx);
  assertItemVisible(ctx.store, m, ctx.params.id);
  const before = ctx.store.data.memberItems.length;
  ctx.store.data.memberItems = ctx.store.data.memberItems.filter(
    (r) => !(r.member_id === m.id && r.item_id === ctx.params.id)
  );
  ctx.store.persist();
  return ok({ deleted: ctx.store.data.memberItems.length !== before });
});

/** 聚合统计：只给数量与均分，不含任何成员归属信息 */
route('GET', 'items/:id/family-stats', (ctx) => {
  const m = needMember(ctx);
  assertItemVisible(ctx.store, m, ctx.params.id);
  return ok({ stats: familyStats(ctx.store, ctx.params.id) });
});

route('GET', 'tags', (ctx) => {
  const m = needMember(ctx);
  const visible = new Set(P.visibleLists(ctx.store, m).map((l) => l.id));
  const counts = new Map();
  for (const i of ctx.store.data.items) {
    if (i.family_id !== m.family_id || !visible.has(i.list_id)) continue;
    for (const t of i.tags) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return ok({
    tags: [...counts.entries()].map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  });
});

/* --- 外部元数据数据源：配置仅管理员可读写，检索/导入所有登录成员可用 --- */
route('GET', 'sources', (ctx) => {
  requireAdmin(ctx);
  return ok({ sources: getSourcesConfig(ctx).publicView() });
});

route('PUT', 'sources/:id', (ctx) => {
  requireAdmin(ctx);
  const { cfg } = sourceById(ctx, ctx.params.id);
  const r = cfg.update(ctx.params.id, requireObject(ctx.body));
  if (!r.ok) fail(400, 'VALIDATION_ERROR', '数据校验未通过', r.fields);
  return ok({ sources: cfg.publicView() });
});

route('POST', 'sources/active', (ctx) => {
  requireAdmin(ctx);
  const body = requireObject(ctx.body);
  const cfg = getSourcesConfig(ctx);
  if (!cfg.setActive(String(body.id || ''))) fail(404, 'NOT_FOUND', '数据源不存在');
  return ok({ sources: cfg.publicView() });
});

/** 真实联调：由服务端代理发起请求，返回真实 HTTP 状态、上游错误原文、耗时与样例标题 */
route('POST', 'sources/:id/test', async (ctx) => {
  requireAdmin(ctx);
  const { cfg, s } = sourceById(ctx, ctx.params.id);
  const result = await META.testConnection(s);
  cfg.setLastTest(s.id, result);
  return ok({ result, sources: cfg.publicView() });
});

route('GET', 'sources/search', async (ctx) => {
  needMember(ctx);
  const q = cleanText(ctx.query.get('q') || '').slice(0, 80);
  if (!q) fail(400, 'VALIDATION_ERROR', '请输入检索关键词', [{ field: 'q', message: '此项为必填' }]);
  const s = activeSource(ctx);
  const items = await META.search(s, q);
  return ok({ q, source: { id: s.id, protocol: s.protocol }, items });
});

/** 一键补全：服务端重新拉真实详情并归一化，不信任前端传来的元数据 */
route('POST', 'sources/import', async (ctx) => {
  const m = needMember(ctx);
  const body = requireObject(ctx.body);
  const q = cleanText(String(body.q || '')).slice(0, 80);
  const externalId = cleanText(String(body.externalId || '')).slice(0, 120);
  const listId = cleanText(String(body.listId || '')).slice(0, 120);
  const missing = [];
  if (!q) missing.push({ field: 'q', message: '缺少检索关键词' });
  if (!externalId) missing.push({ field: 'externalId', message: '缺少外部条目 ID' });
  if (!listId) missing.push({ field: 'listId', message: '必须指定所属片单' });
  if (missing.length) fail(400, 'VALIDATION_ERROR', '数据校验未通过', missing);

  const list = assertListVisible(ctx.store, m, listId);
  if (!P.canCreateItem(ctx.store, m, list)) fail(403, 'FORBIDDEN', '没有权限在该片单新增条目');
  const s = activeSource(ctx);
  const rows = await META.search(s, q);
  const hit = rows.find((x) => x.externalId === externalId);
  if (!hit) fail(404, 'NOT_FOUND', '检索结果中找不到该条目，请重新检索后再导入');
  const full = await META.enrich(s, hit);
  const input = bad(validateItem(META.toItemInput(full, listId)));
  const item = insertItem(ctx, m, list, input);
  return ok({ item: serializeItem(ctx.store, item), warning: full.warning || '', source: s.id }, 201);
});

/* --- 已有条目刷新元数据 ---
 * 两阶段设计：plan 只按权限算出待刷新清单，不发起任何外部请求；
 * 单条刷新由服务端重新检索 + 拉详情，绝不信任前端回传的元数据字段
 * （与 sources/import 同一安全口径）。自动 / 不确定的判定见 metadata-refresh.js。
 * 前端逐条串行调用，因此有真实进度、可随时中止、失败也不会互相拖垮。
 */
route('GET', 'sources/refresh/plan', (ctx) => {
  const m = needMember(ctx);
  const scope = String(ctx.query.get('scope') || '');
  if (scope !== 'list' && scope !== 'all') {
    fail(400, 'VALIDATION_ERROR', '数据校验未通过', [{ field: 'scope', message: '只能是 list 或 all' }]);
  }
  let listId = '';
  if (scope === 'list') {
    listId = cleanText(String(ctx.query.get('listId') || '')).slice(0, 120);
    if (!listId) fail(400, 'VALIDATION_ERROR', '数据校验未通过', [{ field: 'listId', message: '此项为必填' }]);
    assertListVisible(ctx.store, m, listId);
  }

  const all = ctx.store.data.items.filter((i) => {
    if (scope === 'list' && i.list_id !== listId) return false;
    const list = ctx.store.list(i.list_id);
    return Boolean(list) && P.canViewList(ctx.store, m, list) && P.canEditItem(ctx.store, m, i, list);
  });
  const active = getSourcesConfig(ctx).active();
  return ok({
    scope, listId,
    items: all.slice(0, REFRESH.MAX_ITEMS).map((i) => {
      const list = ctx.store.list(i.list_id);
      return {
        id: i.id, title: i.title, original_title: i.original_title || '',
        year: i.year || null, type: i.type, list_title: list ? list.title : ''
      };
    }),
    total: all.length,
    truncated: all.length > REFRESH.MAX_ITEMS,
    limit: REFRESH.MAX_ITEMS,
    source: active ? { id: active.id, enabled: Boolean(active.enabled), hasBaseUrl: Boolean(active.baseUrl) } : null
  });
});

/** 把一次已确认的命中写入条目：归一化 → 按策略合并 → 再跑一遍基础校验 → 原子落盘 */
async function applyRefresh(ctx, item, s, hit) {
  const full = await META.enrich(s, hit);
  const input = bad(validateItem(META.toItemInput(full, item.list_id)));
  const merged = REFRESH.mergeMetadata(item, input);
  bad(validateItem(merged.value)); // 合并后仍须合法，避免把上游异常值写进库
  Object.assign(item, merged.value, { updated_at: ctx.store.now() });
  ctx.store.persist();
  return ok({
    status: 'applied', changes: merged.changes,
    warning: full.warning || '', source: s.id,
    item: serializeItem(ctx.store, item)
  });
}

route('POST', 'items/:id/refresh', async (ctx) => {
  const m = needMember(ctx);
  const item = assertItemVisible(ctx.store, m, ctx.params.id);
  const list = ctx.store.list(item.list_id);
  if (!P.canEditItem(ctx.store, m, item, list)) {
    fail(403, 'FORBIDDEN', '只能刷新自己创建的条目，或由片单 owner / 编辑者 / 管理员刷新');
  }
  const s = activeSource(ctx);
  const body = requireObject(ctx.body);
  const q = cleanText(String(body.q || '')).slice(0, 80) || cleanText(item.title).slice(0, 80);
  const wantedId = cleanText(String(body.externalId || '')).slice(0, 120);
  if (!q) fail(400, 'VALIDATION_ERROR', '条目缺少可用于检索的标题', [{ field: 'q', message: '此项为必填' }]);

  const hits = await META.search(s, q);
  if (wantedId) {
    // 用户在弹窗里确认了某条候选：仍由服务端重新检索定位，不接收前端传来的字段
    const hit = hits.find((x) => x && x.externalId === wantedId);
    if (!hit) fail(404, 'NOT_FOUND', '候选中找不到该条目，请重新检索后再确认');
    return await applyRefresh(ctx, item, s, hit);
  }
  const decision = REFRESH.chooseBest(item, hits);
  if (decision.decision !== 'auto') {
    return ok({ status: 'ambiguous', q, reason: decision.reason, candidates: decision.candidates });
  }
  return await applyRefresh(ctx, item, s, decision.hit);
});

/* ------------------------------------------------------------------ 分发 */

async function handle(ctx) {
  try {
    const method = String(ctx.method || 'GET').toUpperCase();
    let match = null;
    for (const r of ROUTES) {
      if (r.method !== method) continue;
      const m = r.re.exec(ctx.apiPath);
      if (m) { match = { r, m }; break; }
    }
    if (!match) fail(404, 'NOT_FOUND', `接口不存在: ${method} ${ctx.apiPath}`);
    const params = {};
    match.r.keys.forEach((k, i) => { params[k] = decodeURIComponent(match.m[i + 1]); });
    const result = await match.r.handler({ ...ctx, params });
    return { status: result.status, body: { ok: true, data: result.data } };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        status: e.status,
        body: {
          ok: false,
          error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) }
        }
      };
    }
    // 上游数据源失败：把真实 HTTP 状态与上游错误原文交给配置页展示，不吞成 500
    if (e && e.name === 'SourceError') {
      return {
        status: 502,
        body: {
          ok: false,
          error: { code: 'UPSTREAM_ERROR', message: e.message, upstream_status: e.status || null }
        }
      };
    }
    console.error('[kwinklineup] unhandled error:', e);
    return { status: 500, body: { ok: false, error: { code: 'INTERNAL_ERROR', message: String(e && e.message || e) } } };
  }
}

module.exports = { handle, ApiError, ROUTES, enums, familyStats };
