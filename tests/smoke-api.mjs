'use strict';
/**
 * API 冒烟（第 2 层）—— 必须含负向断言：未登录、越权、私有数据、参数校验。
 * 直接对真实 HTTP 服务发请求，不走 mock。
 */
import fs from 'node:fs';
import path from 'node:path';
import { startServer, tempDir, request, makeReporter } from './helpers.mjs';

const PORT = Number(process.env.SMOKE_PORT || 8797);
const dir = tempDir('lineup-api-');
const PREFIX = '/api';
const rep = makeReporter('API 冒烟');
let srv;
let parent, mother, kid, guest;

const call = (path, opts) => request(srv.base, PREFIX + path, opts);
const data = (r) => (r.json && r.json.data) || {};

try {
  srv = await startServer({ port: PORT, dataDir: dir, env: { SEED_DEMO: '1' } });
  console.log(`服务已启动：${srv.base}\n`);

  // --- 健康检查与登录 ---
  let r = await call('/health');
  rep.check('health 200 且带应用专属服务指纹', r.status === 200 && data(r).service === 'kwinklineup' && data(r).status === 'ok', JSON.stringify(r.json));

  r = await call('/bootstrap');
  rep.check('未登录 bootstrap 返回 need_login=true', r.status === 200 && data(r).need_login === true && data(r).member === null);

  r = await call('/auth/login', { method: 'POST', body: { username: 'parent', password: 'wrong-pass' } });
  rep.check('负向：错误密码 401', r.status === 401 && r.json.error.code === 'BAD_CREDENTIALS', `status=${r.status}`);

  const tokens = {};
  for (const u of ['parent', 'mother', 'kid', 'guest']) {
    const rr = await call('/auth/login', { method: 'POST', body: { username: u, password: 'lineup1234' } });
    tokens[u] = data(rr).token;
    rep.check(`登录 ${u} 成功并发放令牌`, rr.status === 200 && typeof tokens[u] === 'string', `status=${rr.status}`);
  }
  parent = tokens.parent; mother = tokens.mother; kid = tokens.kid; guest = tokens.guest;

  r = await call('/items');
  rep.check('负向：无凭证访问 items 必须 401', r.status === 401 && r.json.error.code === 'UNAUTHORIZED', `status=${r.status}`);

  // --- 可见性与隔离 ---
  r = await call('/lists', { token: parent });
  rep.check('管理员可见 2 个共享片单（看不到他人私有片单）', r.status === 200 && data(r).total === 2, `total=${data(r).total}`);
  rep.check('管理员列表不含「爸妈的深夜片单」', !data(r).lists.some((l) => l.title === '爸妈的深夜片单'));

  r = await call('/lists', { token: mother });
  rep.check('片单 owner 可见自己的私有片单（共 3 个）', r.status === 200 && data(r).total === 3, `total=${data(r).total}`);

  r = await call('/lists/lst-night', { token: parent });
  rep.check('负向：管理员读他人私有片单返回 404（不泄露存在性）', r.status === 404, `status=${r.status}`);

  r = await call('/items/itm-parasite', { token: parent });
  rep.check('负向：私有片单内条目对管理员 404', r.status === 404, `status=${r.status}`);

  r = await call('/items', { token: parent });
  rep.check('管理员可见条目 7 条', r.status === 200 && data(r).total === 7, `total=${data(r).total}`);
  rep.check('items 响应的 my 只含本人记录', Object.values(data(r).my).every((x) => x.member_id === 'mem-parent'));

  r = await call('/items', { token: mother });
  rep.check('片单 owner 可见全部 10 条', r.status === 200 && data(r).total === 10, `total=${data(r).total}`);

  // --- 筛选与排序 ---
  r = await call('/items?type=movie', { token: parent });
  rep.check('按类型筛选 movie = 2 条', data(r).total === 2, `total=${data(r).total}`);
  r = await call('/items?tag=' + encodeURIComponent('诺兰'), { token: parent });
  rep.check('按标签筛选「诺兰」= 2 条', data(r).total === 2, `total=${data(r).total}`);
  r = await call('/items?yearFrom=2010&yearTo=2016', { token: parent });
  // 2010–2016 共 4 条（2010 盗梦空间 / 2011 黑镜 / 2014 星际穿越 / 2016 你的名字。），
  // 其中《黑镜》属于 mother 的私有片单 lst-night，对管理员 parent 不可见，故 parent 只看到 3 条。
  rep.check('按年份区间筛选（管理员）= 3 条', data(r).total === 3, `total=${data(r).total}`);
  r = await call('/items?yearFrom=2010&yearTo=2016', { token: mother });
  rep.check('按年份区间筛选（私有片单 owner）= 4 条，含 2011《黑镜》',
    data(r).total === 4 && data(r).items.some((x) => x.title === '黑镜'), `total=${data(r).total}`);
  r = await call('/items?status=want', { token: parent });
  rep.check('按「我的状态=待看」筛选 = 1 条', data(r).total === 1, `total=${data(r).total}`);
  r = await call('/items?status=none', { token: parent });
  rep.check('按「未标记」筛选 = 5 条', data(r).total === 5, `total=${data(r).total}`);
  r = await call('/items?sort=year&order=asc', { token: parent });
  rep.check('按年份升序首条为 1994《老友记》', data(r).items[0].year === 1994 && data(r).items[0].title === '老友记', JSON.stringify(data(r).items[0] && data(r).items[0].title));
  r = await call('/items?sort=not-a-field', { token: parent });
  rep.check('负向：非法排序字段 400', r.status === 400, `status=${r.status}`);

  // --- 个人记录严格隔离 ---
  r = await call('/items/itm-interstellar/my', { token: parent });
  rep.check('本人可读自己的影评与记录时间', r.status === 200 && data(r).record.review.includes('配乐') && Boolean(data(r).record.created_at));
  const createdAt = data(r).record.created_at;

  r = await call('/items/itm-interstellar/my?memberId=mem-mother', { token: parent });
  rep.check('负向：显式指定他人 memberId 读取个人记录被拒 403', r.status === 403, `status=${r.status}`);

  r = await call('/items/itm-interstellar/my', { token: mother });
  rep.check('另一位成员读到的是自己的影评，不是管理员的', r.status === 200 && data(r).record.review.includes('父女线'));

  r = await call('/items/itm-interstellar/family-stats', { token: parent });
  const st = data(r).stats;
  rep.check('家庭聚合统计正确且不暴露归属', st.total === 3 && st.want === 1 && st.watched === 2 && st.rated_count === 2 && st.average_rating === 9 && !JSON.stringify(st).includes('member_id'), JSON.stringify(st));

  r = await call('/items/itm-interstellar/my', { method: 'PUT', token: parent, body: { status: 'watched', rating: 7, review: '二刷之后改个分' } });
  rep.check('编辑影评保留首次记录时间、更新最近编辑时间', r.status === 200 && data(r).record.created_at === createdAt && data(r).record.updated_at !== createdAt && data(r).record.rating === 7);

  // --- 权限 ---
  r = await call('/members', { method: 'POST', token: mother, body: { username: 'hacker', display_name: 'X', password: '12345678', role: 'admin' } });
  rep.check('负向：普通成员新增成员 403', r.status === 403, `status=${r.status}`);

  r = await call('/lists/lst-weekend', { method: 'PATCH', token: guest, body: { title: '被改了' } });
  rep.check('负向：viewer 修改共享片单 403', r.status === 403, `status=${r.status}`);

  r = await call('/items', { method: 'POST', token: guest, body: { listId: 'lst-weekend', title: '越权添加', type: 'movie', year: 2000 } });
  rep.check('负向：viewer 在共享片单新增条目 403', r.status === 403, `status=${r.status}`);

  r = await call('/items/itm-interstellar', { method: 'PATCH', token: kid, body: { synopsis: '由 editor 修改' } });
  rep.check('editor 可修改他人创建的条目', r.status === 200 && data(r).item.synopsis === '由 editor 修改', `status=${r.status}`);

  r = await call('/items/itm-inception', { method: 'PATCH', token: mother, body: { synopsis: '越权' } });
  rep.check('负向：普通成员修改他人条目 403', r.status === 403, `status=${r.status}`);

  // --- 基础数据校验 ---
  r = await call('/items', { method: 'POST', token: parent, body: {
    listId: 'lst-weekend', title: '非法条目', type: 'cartoon', year: 1700,
    cover_url: 'javascript:alert(1)', tags: Array.from({ length: 30 }, (_, i) => 't' + i),
    reference_links: [{ label: '坏链', url: 'data:text/html,x' }]
  } });
  const fields = (r.json && r.json.error && r.json.error.fields || []).map((f) => f.field);
  rep.check('负向：非法数据 400 且逐字段报错', r.status === 400 && ['type', 'year', 'cover_url', 'tags'].every((f) => fields.includes(f)), `status=${r.status} fields=${fields.join(',')}`);

  r = await call('/lists', { method: 'POST', token: parent, body: { title: '', visibility: 'public' } });
  rep.check('负向：片单标题为空 / 可见性非法 400', r.status === 400, `status=${r.status}`);

  // --- CRUD 全链路 + 级联 ---
  r = await call('/lists', { method: 'POST', token: parent, body: { title: '冒烟测试片单', description: '临时', visibility: 'shared' } });
  const newListId = data(r).list && data(r).list.id;
  rep.check('创建片单 201', r.status === 201 && Boolean(newListId), `status=${r.status}`);

  r = await call('/items', { method: 'POST', token: parent, body: {
    listId: newListId, title: '冒烟影片', type: 'documentary', year: 2020,
    director: '测试', cast: ['甲'], synopsis: '临时数据', cover_url: 'https://example.org/a.png',
    tags: ['冒烟'], reference_links: [{ label: '资料', url: 'https://example.org/a' }]
  } });
  const newItemId = data(r).item && data(r).item.id;
  rep.check('创建条目 201', r.status === 201 && Boolean(newItemId), `status=${r.status}`);

  r = await call('/items/' + newItemId + '/my', { method: 'PUT', token: parent, body: { status: 'want', rating: '', review: '' } });
  rep.check('新条目可标记待看', r.status === 200 && data(r).record.status === 'want');

  r = await call('/lists/' + newListId, { method: 'DELETE', token: parent });
  rep.check('删除片单级联删除条目', r.status === 200 && data(r).removed_items === 1, JSON.stringify(data(r)));
  r = await call('/items/' + newItemId, { token: parent });
  rep.check('级联后条目已不存在 404', r.status === 404, `status=${r.status}`);
  r = await call('/items/' + newItemId + '/family-stats', { token: parent });
  rep.check('级联后个人记录也已清除', r.status === 404 || (r.status === 200 && data(r).stats.total === 0));

  // --- 成员管理与停用 ---
  r = await call('/members', { method: 'POST', token: parent, body: { username: 'newbie', display_name: '新成员', password: 'abc12345', role: 'member' } });
  const newId = data(r).member && data(r).member.id;
  rep.check('管理员新增成员 201', r.status === 201 && Boolean(newId), `status=${r.status}`);
  r = await call('/members/' + newId, { method: 'PATCH', token: parent, body: { disabled: true } });
  rep.check('管理员停用成员 200', r.status === 200 && data(r).member.disabled === true);
  r = await call('/auth/login', { method: 'POST', body: { username: 'newbie', password: 'abc12345' } });
  rep.check('负向：停用成员无法登录 401', r.status === 401, `status=${r.status}`);
  r = await call('/members/' + 'mem-parent', { method: 'PATCH', token: parent, body: { role: 'member' } });
  rep.check('负向：不能降级最后一个管理员 409', r.status === 409, `status=${r.status}`);

  // --- 外部数据源配置（不访问外网：只验证权限、校验、掩码、启停与错误契约） ---
  r = await call('/sources');
  rep.check('负向：无凭证读数据源配置 401', r.status === 401, `status=${r.status}`);
  r = await call('/sources', { token: kid });
  rep.check('负向：普通成员读数据源配置 403', r.status === 403, `status=${r.status}`);
  r = await call('/sources/douban', { method: 'PUT', token: kid, body: { enabled: false } });
  rep.check('负向：普通成员改数据源配置 403', r.status === 403, `status=${r.status}`);

  r = await call('/sources', { token: parent });
  const srcView = data(r).sources;
  rep.check('管理员可读平台清单（≥5）且默认 active=douban',
    r.status === 200 && srcView.definitions.length >= 5 && srcView.active === 'douban');
  rep.check('默认配置不含任何硬编码凭证', srcView.sources.every((s) => s.hasToken === false));

  r = await call('/sources/douban', { method: 'PUT', token: parent, body: { baseUrl: 'javascript:alert(1)' } });
  rep.check('负向：非法接入地址 400 + 字段级错误',
    r.status === 400 && r.json.error.fields.some((f) => f.field === 'baseUrl'));

  const SECRET = 'SMOKE_SECRET_TOKEN_abc123xyz';
  r = await call('/sources/tmdb', { method: 'PUT', token: parent, body: { authMode: 'api_key', token: SECRET } });
  rep.check('保存密钥 200', r.status === 200);
  r = await call('/sources', { token: parent });
  const tSrc = data(r).sources.sources.find((s) => s.id === 'tmdb');
  rep.check('配置响应只回显掩码，绝无明文密钥',
    !JSON.stringify(r.json).includes(SECRET) && tSrc.hasToken === true && tSrc.tokenMask.includes('••••'));
  rep.check('凭证不写入 lineup.json', !fs.readFileSync(path.join(dir, 'lineup.json'), 'utf8').includes(SECRET));
  r = await call('/sources/tmdb', { method: 'PUT', token: parent, body: { token: tSrc.tokenMask } });
  rep.check('掩码回传保留原凭证', r.status === 200);
  r = await call('/sources/tmdb', { method: 'PUT', token: parent, body: { token: '' } });
  rep.check('显式空串清空凭证', data(r).sources.sources.find((s) => s.id === 'tmdb').hasToken === false);

  r = await call('/sources/search', { token: parent });
  rep.check('负向：检索缺关键词 400', r.status === 400 && r.json.error.fields.some((f) => f.field === 'q'));
  r = await call('/sources/import', { method: 'POST', token: parent, body: {} });
  rep.check('负向：导入缺字段 400 + 三处明细', r.status === 400 && r.json.error.fields.length === 3);

  r = await call('/sources/douban', { method: 'PUT', token: parent, body: { enabled: false } });
  rep.check('停用数据源 200', r.status === 200);
  r = await call('/sources/search?q=any', { token: parent });
  rep.check('负向：停用后检索 409 SOURCE_DISABLED', r.status === 409 && r.json.error.code === 'SOURCE_DISABLED');
  r = await call('/sources/douban', { method: 'PUT', token: parent, body: { enabled: true } });
  rep.check('重新启用数据源 200', r.status === 200);

  r = await call('/sources/active', { method: 'POST', token: parent, body: { id: 'wmdb' } });
  rep.check('切换当前检索源 200', r.status === 200 && data(r).sources.active === 'wmdb');
  r = await call('/sources/active', { method: 'POST', token: parent, body: { id: 'not-there' } });
  rep.check('负向：切到不存在的数据源 404', r.status === 404);
  r = await call('/sources/active', { method: 'POST', token: parent, body: { id: 'douban' } });
  rep.check('切回豆瓣 200', r.status === 200 && data(r).sources.active === 'douban');

  // --- 已有条目刷新元数据（不访问外网：只验证 plan 与写权限边界） ---
  r = await call('/sources/refresh/plan?scope=all');
  rep.check('负向：无凭证读刷新清单 401', r.status === 401, `status=${r.status}`);
  r = await call('/sources/refresh/plan?scope=bad', { token: parent });
  rep.check('负向：刷新清单非法 scope 400', r.status === 400, `status=${r.status}`);
  r = await call('/sources/refresh/plan?scope=list', { token: parent });
  rep.check('负向：刷新清单 scope=list 缺 listId 400', r.status === 400, `status=${r.status}`);
  r = await call('/sources/refresh/plan?scope=list&listId=lst-night', { token: parent });
  rep.check('负向：不可见片单的刷新清单 404', r.status === 404, `status=${r.status}`);

  r = await call('/sources/refresh/plan?scope=all', { token: parent });
  rep.check('全局刷新清单 200 且带当前数据源状态',
    r.status === 200 && data(r).source.id === 'douban' && data(r).items.length > 0, `status=${r.status}`);
  rep.check('刷新清单不含他人私有片单条目',
    data(r).items.every((x) => !['itm-black-mirror', 'itm-parasite', 'itm-ming1566'].includes(x.id)));

  r = await call('/items?listId=lst-weekend&pageSize=100', { token: parent });
  const weekendIds = data(r).items.map((x) => x.id);
  r = await call('/sources/refresh/plan?scope=list&listId=lst-weekend', { token: parent });
  rep.check('片单级刷新清单与该片单可见条目一致',
    r.status === 200 && data(r).items.length === weekendIds.length &&
    data(r).items.every((x) => weekendIds.includes(x.id)),
    `plan=${data(r).items.map((x) => x.id).join(',')} items=${weekendIds.join(',')}`);

  r = await call('/items/itm-not-exist/refresh', { method: 'POST', token: parent, body: {} });
  rep.check('负向：刷新不存在的条目 404', r.status === 404, `status=${r.status}`);
  r = await call('/items/itm-interstellar/refresh', { method: 'POST', token: guest, body: {} });
  rep.check('负向：无编辑权限成员刷新 403（不发起外部请求）', r.status === 403, `status=${r.status}`);
  r = await call('/items/itm-interstellar/refresh', { method: 'POST', body: {} });
  rep.check('负向：无凭证刷新 401', r.status === 401, `status=${r.status}`);

  // --- 会话 ---
  r = await call('/auth/logout', { method: 'POST', token: guest, body: {} });
  rep.check('登出成功', r.status === 200);
  r = await call('/items', { token: guest });
  rep.check('负向：登出后令牌失效 401', r.status === 401, `status=${r.status}`);

  rep.finish();
} catch (e) {
  console.error('API 冒烟异常：', e);
  if (srv) console.error('--- 服务日志 ---\n' + srv.logs());
  process.exit(1);
} finally {
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
