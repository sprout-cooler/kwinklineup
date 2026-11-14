'use strict';
/**
 * 已有条目元数据刷新 · 单元测试（第 1 层）
 *
 * 不访问外网：META.search / META.enrich 用假检索结果注入，api.handle 直接调用
 * （与 HTTP 解耦），因此能覆盖「自动匹配 / 不确定弹窗 / 确认写入 / 权限 / 上游失败」
 * 全部分支，且 CI 不受豆瓣风控影响。
 *
 * 用户 2026-11-14 确认的三条方案在此逐条锁定：
 *   · 客观字段覆盖、标题/原名/标签只补空、链接合并去重
 *   · 高相似 + 年份一致 + 无相近候选才自动，其余交前端确认
 *   · 只用当前启用数据源
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const REFRESH = require('../../kwinklineup/app/server/metadata-refresh.js');
const META = require('../../kwinklineup/app/server/metadata-sources.js');
const { Store } = require('../../kwinklineup/app/server/store.js');
const { SourcesConfig } = require('../../kwinklineup/app/server/sources-config.js');
const P = require('../../kwinklineup/app/server/permissions.js');
const api = require('../../kwinklineup/app/server/api.js');

const tempDirs = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lineup-refresh-'));
  tempDirs.push(d);
  return d;
};

const origSearch = META.search;
const origEnrich = META.enrich;
let searchHits = [];
let enrichHit = null;
let lastQueries = [];

META.search = async (cfg, q) => { lastQueries.push(q); return searchHits; };
META.enrich = async (cfg, h) => ({ ...h, ...(enrichHit || {}) });

after(() => {
  META.search = origSearch;
  META.enrich = origEnrich;
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
});

function hit(over = {}) {
  return {
    externalId: 'db-1', title: '星际穿越', originalTitle: 'Interstellar',
    year: 2014, type: 'movie', director: '', cast: [], synopsis: '',
    coverUrl: '', region: '', tags: [], referenceLinks: [], rating: null,
    sourceUrl: '', source: 'douban', hint: 'movie', warning: '',
    ...over
  };
}
function detail(over = {}) {
  return {
    director: '新导演', cast: ['新演员A', '新演员B'], synopsis: '新简介',
    coverUrl: 'https://img.example.com/p.jpg', region: '美国', tags: ['科幻'], rating: 9.3,
    referenceLinks: [{ label: '豆瓣条目', url: 'https://movie.douban.com/subject/999/' }],
    sourceUrl: 'https://movie.douban.com/subject/999/',
    ...over
  };
}

function setup() {
  const dir = tmp();
  const store = new Store({ dataDir: dir });
  const cfg = new SourcesConfig({ dataDir: dir });
  return {
    dir, store, cfg,
    admin: store.data.members.find((m) => m.role === 'admin'),
    guest: store.data.members.find((m) => m.username === 'guest')
  };
}
function ctxFor(s, { member, method = 'GET', apiPath = '', query = '', body = {} } = {}) {
  return {
    store: s.store, member: member === undefined ? s.admin : member,
    tokenHash: null, method, apiPath, query: new URLSearchParams(query), body,
    env: { dataDir: s.dir }, sourcesConfig: s.cfg
  };
}
function resetMock({ hits = [], extra = null } = {}) {
  searchHits = hits;
  enrichHit = extra;
  lastQueries = [];
}

/* ------------------------------------------------------------ 纯函数：匹配判定 */

test('normTitle：全半角、括注、标点归一化', () => {
  assert.equal(REFRESH.normTitle(' 流浪地球（2019） ！'), '流浪地球');
  assert.equal(REFRESH.normTitle('Ｔｈｅ　Ｓｈａｗｓｈａｎｋ Redemption'), 'theshawshankredemption');
  assert.equal(REFRESH.normTitle('你的名字。'), '你的名字');
});

test('similarity：相同为 1，近似高，无关低', () => {
  assert.equal(REFRESH.similarity('星际穿越', '星际穿越'), 1);
  assert.ok(REFRESH.similarity('星际穿越', '星际穿越2') > 0.6);
  assert.ok(REFRESH.similarity('星际穿越', '千与千寻') < 0.3);
});

test('chooseBest：标题或原名一致 + 年份一致 + 唯一候选 → 自动', () => {
  const item = { title: '星际穿越', original_title: 'Interstellar', year: 2014, type: 'movie' };
  const r = REFRESH.chooseBest(item, [hit()]);
  assert.equal(r.decision, 'auto');
  assert.equal(r.hit.externalId, 'db-1');
  const byOriginal = REFRESH.chooseBest(
    { title: '盗梦空间', original_title: 'Inception', year: 2010, type: 'movie' },
    [hit({ externalId: 'tt-1', title: 'Inception', originalTitle: '', year: 2010 })]
  );
  assert.equal(byOriginal.decision, 'auto', '原名命中也应自动');
});

test('chooseBest：年份冲突 / 多同名 / 只有模糊候选 / 无结果 → 一律不确定', () => {
  const item = { title: '星际穿越', original_title: 'Interstellar', year: 2014, type: 'movie' };
  const conflict = REFRESH.chooseBest(item, [hit({ year: 2020 })]);
  assert.equal(conflict.decision, 'ambiguous');
  assert.match(conflict.reason, /年份/);

  const duplicated = REFRESH.chooseBest(item, [
    hit({ externalId: 'a' }), hit({ externalId: 'b' })
  ]);
  assert.equal(duplicated.decision, 'ambiguous');
  assert.equal(duplicated.candidates.length, 2);

  // 原名也要一并改掉：原名一致本身就是强匹配信号，留着会（正确地）被判为 auto
  const fuzzy = REFRESH.chooseBest(item, [hit({
    title: '星际穿越 特别版', originalTitle: 'Interstellar Special Edition'
  })]);
  assert.equal(fuzzy.decision, 'ambiguous');
  assert.ok(fuzzy.candidates.length >= 1);

  const none = REFRESH.chooseBest(item, []);
  assert.equal(none.decision, 'ambiguous');
  assert.equal(none.candidates.length, 0);
  assert.match(none.reason, /没有检索到/);
});

/* ------------------------------------------------------------ 纯函数：字段合并 */

function sampleItem() {
  return {
    id: 'itm-1', title: '星际穿越', original_title: 'Interstellar', type: 'movie', year: 2014,
    director: '旧导演', cast: ['旧演员'], synopsis: '旧简介',
    cover_url: 'https://old.example/a.jpg', region: '旧地区',
    tags: ['自定义标签'],
    reference_links: [{ label: '我的资料', url: 'https://mine.example/x' }],
    created_by: 'mem-parent', created_at: 't0', updated_at: 't0'
  };
}

test('mergeMetadata：客观字段覆盖，标题/原名/标签只补空，链接合并去重，元数据不动', () => {
  const item = sampleItem();
  const input = {
    title: '数据源标题（不得覆盖）', original_title: 'New Original', type: 'movie', year: 2020,
    director: '新导演', cast: ['新演员A', '新演员B'], synopsis: '新简介',
    cover_url: 'https://new.example/b.jpg', region: '新地区', tags: ['数据源标签'],
    reference_links: [{ label: '豆瓣条目', url: 'https://movie.douban.com/subject/1/' }]
  };
  const { value, changes } = REFRESH.mergeMetadata(item, input);
  assert.equal(value.title, '星际穿越');
  assert.equal(value.original_title, 'Interstellar');
  assert.deepEqual(value.tags, ['自定义标签']);
  assert.equal(value.year, 2020);
  assert.equal(value.director, '新导演');
  assert.deepEqual(value.cast, ['新演员A', '新演员B']);
  assert.equal(value.synopsis, '新简介');
  assert.equal(value.cover_url, 'https://new.example/b.jpg');
  assert.equal(value.region, '新地区');
  assert.equal(value.reference_links.length, 2, '数据源链接 + 用户自加链接都要在');
  assert.equal(value.reference_links[0].url, 'https://movie.douban.com/subject/1/');
  assert.equal(value.created_by, 'mem-parent');
  assert.equal(value.created_at, 't0');
  assert.ok(changes.includes('year') && changes.includes('director'));
});

test('mergeMetadata：上游缺字段一律保留原值，type=other 兜底值不覆盖，无变化则 changes 为空', () => {
  const item = sampleItem();
  const r = REFRESH.mergeMetadata(item, {
    type: 'other', year: null, director: '', cast: [], synopsis: '',
    cover_url: '', region: '', tags: [], reference_links: []
  });
  assert.equal(r.value.year, 2014);
  assert.equal(r.value.director, '旧导演');
  assert.equal(r.value.type, 'movie');
  assert.deepEqual(r.value.reference_links, item.reference_links);
  assert.deepEqual(r.changes, []);
});

test('mergeMetadata：原名与标签为空时才补齐', () => {
  const bare = { ...sampleItem(), original_title: '', tags: [] };
  const r = REFRESH.mergeMetadata(bare, { original_title: 'Interstellar', tags: ['科幻'], reference_links: [] });
  assert.equal(r.value.original_title, 'Interstellar');
  assert.deepEqual(r.value.tags, ['科幻']);
  assert.ok(r.changes.includes('original_title') && r.changes.includes('tags'));
});

/* ------------------------------------------------------------ API：plan */

test('plan：scope=all 只列可编辑条目，附带当前数据源状态', async () => {
  const s = setup();
  resetMock();
  const r = await api.handle(ctxFor(s, { apiPath: 'sources/refresh/plan', query: 'scope=all' }));
  assert.equal(r.status, 200);
  const d = r.body.data;
  assert.equal(d.scope, 'all');
  assert.ok(d.items.length > 0);
  assert.equal(d.source.id, 'douban');
  assert.ok(d.source.enabled && d.source.hasBaseUrl);
  for (const row of d.items) {
    const it = s.store.item(row.id);
    assert.ok(it);
    assert.equal(P.canEditItem(s.store, s.admin, it, s.store.list(it.list_id)), true);
  }
});

test('plan：scope=list 只列该片单条目；非法参数 / 未登录 / 不可见片单各有正确状态码', async () => {
  const s = setup();
  resetMock();
  let r = await api.handle(ctxFor(s, {
    apiPath: 'sources/refresh/plan', query: 'scope=list&listId=lst-weekend'
  }));
  assert.equal(r.status, 200);
  assert.ok(r.body.data.items.length > 0);
  assert.ok(r.body.data.items.every((x) => s.store.item(x.id).list_id === 'lst-weekend'));

  r = await api.handle(ctxFor(s, { apiPath: 'sources/refresh/plan', query: 'scope=bad' }));
  assert.equal(r.status, 400);
  r = await api.handle(ctxFor(s, { apiPath: 'sources/refresh/plan', query: 'scope=list' }));
  assert.equal(r.status, 400);
  r = await api.handle(ctxFor(s, {
    apiPath: 'sources/refresh/plan', query: 'scope=list&listId=not-exist'
  }));
  assert.equal(r.status, 404);
  r = await api.handle(ctxFor(s, {
    member: null, apiPath: 'sources/refresh/plan', query: 'scope=all'
  }));
  assert.equal(r.status, 401);
});

/* ------------------------------------------------------------ API：单条刷新 */

test('单条刷新：高相似自动写入，标题/标签保留、客观字段覆盖、资料链接合并', async () => {
  const s = setup();
  const item = s.store.item('itm-interstellar');
  const before = { title: item.title, tags: [...item.tags], link: item.reference_links[0].url };
  resetMock({ hits: [hit()], extra: detail() });

  const r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: {}
  }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'applied');
  assert.ok(r.body.data.changes.length > 0);

  const afterItem = s.store.item('itm-interstellar');
  assert.equal(afterItem.title, before.title);
  assert.deepEqual(afterItem.tags, before.tags);
  assert.equal(afterItem.director, '新导演');
  assert.deepEqual(afterItem.cast, ['新演员A', '新演员B']);
  assert.equal(afterItem.synopsis, '新简介');
  assert.equal(afterItem.cover_url, 'https://img.example.com/p.jpg');
  assert.ok(afterItem.reference_links.some((l) => l.url === 'https://movie.douban.com/subject/999/'));
  assert.ok(afterItem.reference_links.some((l) => l.url === before.link), '用户手工加的链接要保留');
  assert.ok(afterItem.updated_at);
});

test('单条刷新：年份冲突返回 ambiguous，且绝不写入条目', async () => {
  const s = setup();
  const before = s.store.item('itm-interstellar').director;
  resetMock({ hits: [hit({ year: 2020 })], extra: detail() });
  const r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: {}
  }));
  assert.equal(r.status, 200);
  assert.equal(r.body.data.status, 'ambiguous');
  assert.match(r.body.data.reason, /年份/);
  assert.equal(s.store.item('itm-interstellar').director, before);
  assert.equal(lastQueries[0], '星际穿越', '默认用条目标题做检索词');
});

test('单条刷新：用户在弹窗确认候选后，服务端重新检索并按 externalId 写入', async () => {
  const s = setup();
  resetMock({
    hits: [hit({ externalId: 'db-a' }), hit({ externalId: 'db-b', title: '星际穿越 续集' })],
    extra: detail()
  });
  const r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-interstellar/refresh',
    body: { q: '星际穿越', externalId: 'db-b' }
  }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.status, 'applied');
  assert.equal(s.store.item('itm-interstellar').director, '新导演');
  assert.equal(lastQueries[0], '星际穿越');
});

test('单条刷新：q 可覆盖检索词；无结果时返回 ambiguous 且不写入', async () => {
  const s = setup();
  const before = s.store.item('itm-interstellar').synopsis;
  resetMock({ hits: [] });
  const r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: { q: '自定义关键词' }
  }));
  assert.equal(r.status, 200);
  assert.equal(r.body.data.status, 'ambiguous');
  assert.equal(r.body.data.q, '自定义关键词');
  assert.deepEqual(r.body.data.candidates, []);
  assert.equal(lastQueries[0], '自定义关键词');
  assert.equal(s.store.item('itm-interstellar').synopsis, before);
});

test('单条刷新：越权 403 / 条目不存在 404 / 数据源停用 409', async () => {
  const s = setup();
  resetMock({ hits: [hit()], extra: detail() });

  let r = await api.handle(ctxFor(s, {
    member: s.guest, method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: {}
  }));
  assert.equal(r.status, 403, JSON.stringify(r.body));

  r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-not-exist/refresh', body: {}
  }));
  assert.equal(r.status, 404);

  s.cfg.update('douban', { enabled: false });
  r = await api.handle(ctxFor(s, {
    method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: {}
  }));
  assert.equal(r.status, 409, JSON.stringify(r.body));
});

test('单条刷新：上游报错转成 502 UPSTREAM_ERROR，不吞成 500、不写入', async () => {
  const s = setup();
  const before = s.store.item('itm-interstellar').director;
  resetMock();
  META.search = async () => {
    throw new META.SourceError('HTTP 429 · 上游限流 · https://movie.douban.com/j/subject_suggest', 429, '限流');
  };
  try {
    const r = await api.handle(ctxFor(s, {
      method: 'POST', apiPath: 'items/itm-interstellar/refresh', body: {}
    }));
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'UPSTREAM_ERROR');
    assert.match(r.body.error.message, /429/);
    assert.equal(s.store.item('itm-interstellar').director, before);
  } finally {
    META.search = async (cfg, q) => { lastQueries.push(q); return searchHits; };
  }
});
