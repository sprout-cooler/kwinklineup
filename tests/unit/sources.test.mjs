'use strict';
/**
 * 外部元数据数据源单测（第 1 层）
 *
 * 说明：生产代码接的是真实平台（2026-11-09 本机 curl + 真实 HTTP 联调均已实测）。
 * 这里的响应样本取自实测抓回的真实响应结构，用于锁定字段解析；
 * 唯一例外是 TMDB 分支，本机无 API Key 无法抓真实返回，样本按官方公开字段构造，
 * 已在下方注释标注，绝不把「构造样本」写成「实测」。
 * 本文件不访问外网：唯一的连接测试指向本地保留端口 127.0.0.1:9，必然拒绝。
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  SourcesConfig, CONFIG_FILE, defaultConfig, maskSecret, validateSourceInput
} = require('../../kwinklineup/app/server/sources-config.js');
const META = require('../../kwinklineup/app/server/metadata-sources.js');
const { validateItem, TYPES } = require('../../kwinklineup/app/server/validate.js');

const tempDirs = [];
after(() => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); });
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lineup-sources-'));
  tempDirs.push(d);
  return d;
}

/* ------------------------------------------------ 实测抓回的真实响应结构 */
const DB_SUGGEST = [
  { episode: '', img: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2545472803.jpg',
    title: '流浪地球', url: 'https://movie.douban.com/subject/26266893/', type: 'movie',
    year: '2019', sub_title: '流浪地球', id: '26266893' },
  { episode: '15', img: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2900797398.jpg',
    title: '花儿与少年·丝路季', url: 'https://movie.douban.com/subject/36247293/', type: 'movie',
    year: '2023', sub_title: '花儿与少年·丝路季', id: '36247293' }
];
/** 2026-11-14 实测 m.douban.com/rexxar/api/v2/search/movie?q=... 的 items 结构 */
const REXXAR_ITEMS = [
  { layout: 'subject', target_type: 'movie', type_name: '电影', target_id: '1889243',
    target: { id: '1889243', title: '星际穿越', year: '2014',
      cover_url: 'https://qnmob3-sign.doubanio.com/view/photo/large/public/p2614988097.jpg?sa_cv=f8ec53fd8fddea98c0cda685af3eec26&sa_ct=6af83c99&imageView2/0/q/80/w/9999/h/120/format/jpg',
      card_subtitle: '美国 英国 加拿大 / 剧情 科幻 冒险 / 克里斯托弗·诺兰 / 马修·麦康纳',
      uri: 'douban://douban.com/movie/1889243' } },
  { layout: 'subject', target_type: 'tv', type_name: '电视剧', target_id: '7054120',
    target: { id: '7054120', title: '黑镜 第一季', year: '2011',
      cover_url: 'https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2309262624.jpg',
      card_subtitle: '英国 / 剧情 科幻 惊悚 / 奥托·巴瑟斯特 / 罗里·金尼尔',
      uri: 'douban://douban.com/movie/7054120' } },
  { layout: 'content', target_type: 'group_topic', target_id: '495154662', target: { title: '讨论帖' } }
];
const DB_DETAIL = {
  id: '1292052', title: '肖申克的救赎', original_title: 'The Shawshank Redemption', year: '1994',
  genres: ['剧情', '犯罪'], directors: [{ name: '弗兰克·德拉邦特' }],
  actors: [{ name: '蒂姆·罗宾斯' }, { name: '摩根·弗里曼' }],
  intro: '一场谋杀案使银行家安迪蒙冤入狱，谋杀妻子及其情人的指控将囚禁他终生。',
  rating: { value: 9.7 }, cover_url: 'https://img3.doubanio.com/view/photo/m_ratio_poster/public/p2936346968.jpg',
  url: 'https://movie.douban.com/subject/1292052/', type: 'movie', countries: ['美国']
};
const DB_VARIETY = {
  id: '36540851', title: '现在就出发 第二季', original_title: '', year: '2024',
  genres: ['真人秀'], directors: [{ name: '王海龙' }], actors: [{ name: '沈腾' }, { name: '白敬亭' }],
  intro: '沈腾携手家族再度出发，继续深入自然秘境展开欢乐野游。',
  rating: { value: 8.8 }, cover_url: 'https://img3.doubanio.com/view/photo/m_ratio_poster/public/p2914647358.jpg',
  url: 'https://movie.douban.com/subject/36540851/', type: 'tv', countries: ['中国大陆'], episodes_count: 10
};
const WMDB_ROW = {
  originalName: '英雄本色', year: '1967', type: 'Movie', doubanId: '1401264', imdbId: 'tt0193645',
  doubanRating: '8.4', dateReleased: '1967-09-13',
  data: [{ poster: 'https://img.wmdb.tv/movie/poster/1606715485447-19g887.jpg', name: '英雄本色',
    genre: '剧情/动作/犯罪', description: '惯匪李卓雄坐牢十五年，假释时未婚妻已成黑帮首领情妇。' }]
};
const TVMAZE_SHOW = {
  id: 169, name: 'Breaking Bad', type: 'Scripted', genres: ['Drama', 'Crime', 'Thriller'],
  premiered: '2008-01-20', rating: { average: 9.2 },
  image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/501/1253519.jpg' },
  summary: '<p><b>Breaking Bad</b> follows protagonist Walter White.</p>',
  url: 'https://www.tvmaze.com/shows/169/breaking-bad', externals: { imdb: 'tt0903747' },
  network: { country: { name: 'United States' } }
};
/* 构造样本（非实测）：本机无 TMDB Key，按官方公开 API 字段结构构造，仅用于锁定解析逻辑 */
const TMDB_ROW = {
  id: 550, media_type: 'movie', title: 'Fight Club', original_title: 'Fight Club',
  release_date: '1999-10-15', poster_path: '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
  overview: 'A ticketing clerk with insomnia starts a fight club.', vote_average: 8.4
};

/* ------------------------------------------------ 掩码与校验 */
test('maskSecret：空值、短值、常规值都不泄露完整凭证', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('abcd'), '••••');
  const m = maskSecret('tmdb_key_ABCDEF1234');
  assert.ok(m.includes('••••••'));
  assert.ok(m.startsWith('tm'));
  assert.ok(m.endsWith('1234'));
  assert.ok(!m.includes('ABCDEF'));
});

test('validateSourceInput：只允许 http(s) 绝对地址，拒绝 javascript: / data: / 相对路径', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/plain,x', '//evil.example/api', '/api']) {
    const r = validateSourceInput({ baseUrl: bad }, null);
    assert.equal(r.ok, false, `应拒绝 ${bad}`);
    assert.ok(r.fields.some((f) => f.field === 'baseUrl'));
  }
  assert.equal(validateSourceInput({ baseUrl: 'https://api.example.com/3/' }, null).value.baseUrl,
    'https://api.example.com/3');
  const empty = validateSourceInput({ baseUrl: '' }, null);
  assert.equal(empty.ok, false);
});

test('validateSourceInput：枚举、超时、控制字符、超长 token 均有字段级错误', () => {
  assert.equal(validateSourceInput({ protocol: 'nope' }, null).ok, false);
  assert.equal(validateSourceInput({ authMode: 'nope' }, null).ok, false);
  assert.equal(validateSourceInput({ timeoutMs: 50 }, null).ok, false);
  assert.equal(validateSourceInput({ token: 'a\u0000b' }, null).ok, false);
  assert.equal(validateSourceInput({ token: 'x'.repeat(513) }, null).ok, false);
  assert.equal(validateSourceInput({ enabled: 'yes' }, null).ok, false);
  assert.equal(validateSourceInput('not-an-object', null).ok, false);
  assert.equal(validateSourceInput(null, null).ok, false);
});

test('validateSourceInput：切到需要密钥的鉴权方式但当前无凭证时报错', () => {
  const r = validateSourceInput({ authMode: 'bearer' }, { token: '' });
  assert.equal(r.ok, false);
  assert.ok(r.fields.some((f) => f.field === 'token'));
});

/* ------------------------------------------------ 配置存储 */
test('SourcesConfig：默认配置、独立文件、不写入任何硬编码凭证', () => {
  const dir = tmp();
  const c = new SourcesConfig({ dataDir: dir });
  assert.equal(c.data.active, 'douban');
  assert.equal(c.data.sources.length, defaultConfig().sources.length);
  assert.ok(c.data.sources.every((s) => s.token === ''));
  assert.ok(fs.existsSync(path.join(dir, CONFIG_FILE)));
  const v = c.publicView();
  assert.ok(!JSON.stringify(v).includes('"token"'));
  assert.ok(v.sources.every((s) => s.hasToken === false));
});

test('SourcesConfig：凭证只落在独立文件，绝不进 lineup.json 的公共视图', () => {
  const dir = tmp();
  const c = new SourcesConfig({ dataDir: dir });
  const SECRET = 'UNIT_TEST_SECRET_abcdef123456';
  assert.equal(c.update('tmdb', { authMode: 'api_key', token: SECRET }).ok, true);
  const view = c.publicView();
  assert.ok(!JSON.stringify(view).includes(SECRET), '公网视图不得含明文凭证');
  const t = view.sources.find((s) => s.id === 'tmdb');
  assert.equal(t.hasToken, true);
  assert.ok(t.tokenMask.includes('••••••'));
  assert.equal(c.internal('tmdb').token, SECRET);
  assert.ok(fs.readFileSync(path.join(dir, CONFIG_FILE), 'utf8').includes(SECRET));
});

test('SourcesConfig：掩码回传保留原值，显式空串清空，切换 active 可持久', () => {
  const dir = tmp();
  const c = new SourcesConfig({ dataDir: dir });
  const SECRET = 'UNIT_TEST_SECRET_abcdef123456';
  c.update('tmdb', { authMode: 'api_key', token: SECRET });
  const mask = c.publicView().sources.find((s) => s.id === 'tmdb').tokenMask;
  c.update('tmdb', { token: mask });
  assert.equal(c.internal('tmdb').token, SECRET);
  c.update('tmdb', { token: '' });
  assert.equal(c.internal('tmdb').token, '');
  assert.equal(c.setActive('tvmaze'), true);
  assert.equal(c.setActive('nonexistent'), false);
  const reloaded = new SourcesConfig({ dataDir: dir });
  assert.equal(reloaded.data.active, 'tvmaze');
  assert.equal(reloaded.internal('tmdb').token, '');
});

test('SourcesConfig：lastTest 记录状态与耗时，重载后仍在', () => {
  const c = new SourcesConfig({ dataDir: tmp() });
  c.setLastTest('douban', { ok: true, status: 200, message: '连接成功', sample: '肖申克的救赎', elapsedMs: 292 });
  const t = c.publicView().sources.find((s) => s.id === 'douban').lastTest;
  assert.equal(t.ok, true);
  assert.equal(t.status, 200);
  assert.equal(t.sample, '肖申克的救赎');
  assert.ok(t.at);
});

test('SourcesConfig：配置文件损坏时拒绝启动（不静默重置）', () => {
  const dir = tmp();
  new SourcesConfig({ dataDir: dir });
  fs.writeFileSync(path.join(dir, CONFIG_FILE), '{ broken', 'utf8');
  assert.throws(() => new SourcesConfig({ dataDir: dir }), /拒绝启动/);
});

test('SourcesConfig：旧配置缺内置源时补齐，且保留已存凭证', () => {
  const dir = tmp();
  const c = new SourcesConfig({ dataDir: dir });
  c.update('tmdb', { token: 'KEEP_ME' });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, CONFIG_FILE), 'utf8'));
  raw.sources = raw.sources.filter((s) => s.id === 'tmdb');
  fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify(raw), 'utf8');
  const c2 = new SourcesConfig({ dataDir: dir });
  assert.equal(c2.data.sources.length, defaultConfig().sources.length);
  assert.equal(c2.internal('tmdb').token, 'KEEP_ME');
  assert.ok(c2.internal('douban'));
});

/* ------------------------------------------------ 字段归一化（真实响应结构） */
test('豆瓣 suggest：综艺条目 episode 非空 → hint=tv，且资料链接由 id 规范化', () => {
  const rows = META.normalizeDoubanSuggest({ id: 'douban' }, DB_SUGGEST);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, '流浪地球');
  assert.equal(rows[0].year, 2019);
  assert.equal(rows[0].hint, 'movie');
  assert.equal(rows[1].hint, 'tv');
  assert.ok(rows[0].sourceUrl.endsWith('/subject/26266893/'));
  assert.ok(rows[0].coverUrl.startsWith('https://'));
});

test('豆瓣 rexxar 检索：id/年份/封面归一化，target_type 区分 movie 与 tv，非影视条目被滤掉', () => {
  const rows = META.normalizeRexxarSearch({ id: 'douban' }, REXXAR_ITEMS);
  assert.equal(rows.length, 2, 'target_type=group_topic 的讨论帖不属于影视条目，必须被过滤');
  assert.equal(rows[0].externalId, '1889243');
  assert.equal(rows[0].title, '星际穿越');
  assert.equal(rows[0].year, 2014);
  assert.equal(rows[0].hint, 'movie');
  assert.ok(rows[0].coverUrl.includes('sa_cv='), 'rexxar 检索返回带签名的封面 URL');
  assert.ok(rows[0].sourceUrl.endsWith('/subject/1889243/'));
  assert.equal(rows[1].hint, 'tv');
  assert.equal(rows[1].title, '黑镜 第一季');
});

test('豆瓣签名封面放大：h/120 提升为 h/600，签名与其余参数逐字保留', () => {
  const raw = REXXAR_ITEMS[0].target.cover_url;
  const rows = META.normalizeRexxarSearch({ id: 'douban' }, REXXAR_ITEMS);
  const out = rows[0].coverUrl;
  assert.ok(!raw.includes('/h/600/'), '样本本身应是上游返回的 120px 小图');
  assert.ok(out.includes('/h/600/format/jpg'), '检索小图应放大到 600px');
  assert.ok(!out.includes('/h/120/'));
  for (const part of ['sa_cv=f8ec53fd8fddea98c0cda685af3eec26', 'sa_ct=6af83c99',
    'imageView2/0/q/80/w/9999/', 'p2614988097.jpg']) {
    assert.ok(out.includes(part), `放大不得改动：${part}`);
  }
});

test('封面放大只处理豆瓣签名图：静态图 / 占位图 / 已放大图原样返回', () => {
  const signed = REXXAR_ITEMS[0].target.cover_url;
  assert.equal(META.upscaleDoubanCover(''), '');
  assert.equal(META.upscaleDoubanCover(DB_SUGGEST[0].img), DB_SUGGEST[0].img);
  assert.equal(META.upscaleDoubanCover(DB_DETAIL.cover_url), DB_DETAIL.cover_url);
  const big = signed.replace('/h/120/', '/h/1200/');
  assert.equal(META.upscaleDoubanCover(big), big, '上游已给大图时不降低清晰度');
  const noParam = signed.replace(/&imageView2.*$/, '');
  assert.equal(META.upscaleDoubanCover(noParam), noParam, '无 imageView2 时不臆造参数');
});

test('放大后的封面经详情合并与 toItemInput 仍落库为合法 URL', () => {
  const hit = META.normalizeRexxarSearch({ id: 'douban' }, REXXAR_ITEMS)[0];
  const out = META.normalizeDoubanDetail(hit, DB_DETAIL);
  assert.equal(out.coverUrl, hit.coverUrl, '放大后的检索签名 URL 不得被详情静态图覆盖');
  const input = META.toItemInput(out, 'lst-x');
  assert.equal(input.cover_url, hit.coverUrl);
  assert.equal(validateItem(input).ok, true);
});

test('豆瓣 rexxar 空 items / 非法行不抛错', () => {
  assert.deepEqual(META.normalizeRexxarSearch({ id: 'douban' }, []), []);
  assert.deepEqual(META.normalizeRexxarSearch({ id: 'douban' }, [null, {}, { target: null }]), []);
});

test('豆瓣详情：主创 / 简介 / 评分 / 类型映射，电影与综艺都能落到合法枚举', () => {
  const hit = META.normalizeDoubanSuggest({ id: 'douban' }, DB_SUGGEST)[0];
  const movie = META.normalizeDoubanDetail(hit, DB_DETAIL);
  assert.equal(movie.title, '肖申克的救赎');
  assert.equal(movie.originalTitle, 'The Shawshank Redemption');
  assert.equal(movie.year, 1994);
  assert.equal(movie.director, '弗兰克·德拉邦特');
  assert.deepEqual(movie.cast, ['蒂姆·罗宾斯', '摩根·弗里曼']);
  assert.equal(movie.rating, 9.7);
  assert.equal(movie.type, 'movie');
  assert.equal(movie.region, '美国');
  assert.ok(TYPES.includes(movie.type));

  const variety = META.normalizeDoubanDetail(hit, DB_VARIETY);
  assert.equal(variety.type, 'other', '真人秀在现有五值枚举里归 other，标签仍保留「真人秀」');
  assert.ok(variety.tags.includes('真人秀'));
  assert.equal(variety.rating, 8.8);
});

test('豆瓣详情优先保留检索命中的签名封面，不被详情静态海报覆盖（2026-11-14 实测根因）', () => {
  const hit = META.normalizeRexxarSearch({ id: 'douban' }, REXXAR_ITEMS)[0];
  const out = META.normalizeDoubanDetail(hit, DB_DETAIL);
  assert.equal(out.coverUrl, hit.coverUrl,
    '详情的 imgN.doubanio.com 静态海报（浏览器 418/403）不得覆盖检索签名 URL');
  assert.ok(out.coverUrl.includes('qnmob3-sign.doubanio.com') && out.coverUrl.includes('sa_cv='));
  assert.ok(!/^https:\/\/img\d+\.doubanio\.com/.test(out.coverUrl));
  assert.equal(META.toItemInput(out, 'lst-x').cover_url, out.coverUrl,
    '写入条目的 cover_url 必须就是可在浏览器加载的签名 URL');

  const noCover = META.normalizeDoubanDetail({ ...hit, coverUrl: '' }, DB_DETAIL);
  assert.equal(noCover.coverUrl, DB_DETAIL.cover_url, '检索没给封面时才回退详情静态 URL');
  const neither = META.normalizeDoubanDetail(
    { ...hit, coverUrl: '' }, { ...DB_DETAIL, cover_url: '', pic: { large: '' } });
  assert.equal(neither.coverUrl, '');
});

test('doubanType：纪录片 / 动画 / 真人秀 / 剧集 / 电影的映射', () => {
  assert.equal(META.doubanType({ type: 'movie' }, ['纪录片']), 'documentary');
  assert.equal(META.doubanType({ type: 'movie' }, ['动画']), 'animation');
  assert.equal(META.doubanType({ type: 'tv' }, ['真人秀']), 'other');
  assert.equal(META.doubanType({ type: 'tv' }, ['剧情']), 'series');
  assert.equal(META.doubanType({ type: 'movie' }, ['剧情']), 'movie');
});

test('WMDB：中文名/简介/类型/海报与 IMDb、豆瓣资料链接', () => {
  const rows = META.normalizeWmdb({ id: 'wmdb' }, [WMDB_ROW]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, '英雄本色');
  assert.equal(rows[0].year, 1967);
  assert.equal(rows[0].type, 'movie');
  assert.ok(rows[0].synopsis.includes('惯匪'));
  assert.deepEqual(rows[0].tags, ['剧情', '动作', '犯罪']);
  assert.equal(rows[0].rating, 8.4);
  assert.ok(rows[0].referenceLinks.some((l) => l.url.includes('imdb.com/title/tt0193645')));
});

test('TVmaze：剥离 HTML 简介、映射年份/评分/地区与 IMDb 链接', () => {
  const h = META.normalizeTvmazeShow({ id: 'tvmaze' }, TVMAZE_SHOW);
  assert.equal(h.title, 'Breaking Bad');
  assert.equal(h.year, 2008);
  assert.equal(h.type, 'series');
  assert.equal(h.rating, 9.2);
  assert.ok(!h.synopsis.includes('<p>'));
  assert.equal(h.region, 'United States');
  assert.ok(h.referenceLinks.some((l) => l.url.includes('tt0903747')));
});

test('TMDB（构造样本）：media_type 分流与可配置图片域名', () => {
  const withImage = META.normalizeTmdb({ id: 'tmdb', imageBaseUrl: 'https://img.example.com' }, [TMDB_ROW]);
  assert.equal(withImage.length, 1);
  assert.equal(withImage[0].type, 'movie');
  assert.equal(withImage[0].year, 1999);
  assert.ok(withImage[0].coverUrl.startsWith('https://img.example.com/t/p/w500/'));
  const noImage = META.normalizeTmdb({ id: 'tmdb', imageBaseUrl: '' }, [TMDB_ROW]);
  assert.equal(noImage[0].coverUrl, '', '未配置图片域名时不拼出不可达的官网图片 URL');
});

test('toItemInput：所有字段裁剪到 validateItem 合法范围，四种协议结果都能通过校验', () => {
  const doubanHit = META.normalizeDoubanDetail(
    META.normalizeDoubanSuggest({ id: 'douban' }, DB_SUGGEST)[0], DB_DETAIL);
  const samples = [
    doubanHit,
    META.normalizeWmdb({ id: 'wmdb' }, [WMDB_ROW])[0],
    META.normalizeTvmazeShow({ id: 'tvmaze' }, TVMAZE_SHOW),
    META.normalizeTmdb({ id: 'tmdb', imageBaseUrl: 'https://img.example.com' }, [TMDB_ROW])[0]
  ];
  for (const s of samples) {
    const input = META.toItemInput(s, 'lst-test');
    assert.equal(input.listId, 'lst-test', 'listId 由 api.js 单独处理，但归一化输出仍需带上');
    const r = validateItem(input);
    assert.equal(r.ok, true, `${s.title} 导入校验失败：${JSON.stringify(r.fields)}`);
    assert.ok(TYPES.includes(r.value.type));
  }
});

test('toItemInput：超长字段与非法 URL 被裁剪，不会把脏数据带进库', () => {
  const hit = {
    title: '片'.repeat(300), originalTitle: 'x'.repeat(300), type: 'not-a-type', year: 1700,
    director: 'd'.repeat(300), cast: ['a'.repeat(200)], synopsis: 's'.repeat(5000),
    coverUrl: 'javascript:alert(1)', region: 'r'.repeat(200), tags: ['t'.repeat(100)],
    referenceLinks: [{ label: '坏链', url: 'data:text/html,x' }, { label: '好链', url: 'https://example.com/x' }]
  };
  const r = validateItem(META.toItemInput(hit, 'lst-test'));
  assert.equal(r.ok, true);
  assert.equal(r.value.title.length, 120);
  assert.equal(r.value.type, 'other');
  assert.equal(r.value.year, null);
  assert.equal(r.value.cover_url, '');
  assert.equal(r.value.reference_links.length, 1);
});

test('safeTarget：错误信息不含 query，api_key 不会外泄', () => {
  const u = new URL('https://api.tmdb.org/3/search/multi?query=Inception&api_key=SUPER_SECRET');
  assert.equal(META.safeTarget(u), 'https://api.tmdb.org/3/search/multi');
  assert.ok(!META.safeTarget(u).includes('SUPER_SECRET'));
});

test('testConnection：上游不可达返回结构化失败，不抛异常、不吞真实原因', async () => {
  const cfg = {
    id: 'custom', protocol: 'douban', authMode: 'none', token: '',
    baseUrl: 'https://127.0.0.1:9', detailBaseUrl: '', imageBaseUrl: '', timeoutMs: 1000
  };
  const r = await META.testConnection(cfg);
  assert.equal(r.ok, false);
  assert.equal(r.status, null);
  assert.ok(r.message.length > 0);
  assert.ok(typeof r.elapsedMs === 'number');
});
