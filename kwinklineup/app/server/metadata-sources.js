'use strict';
/**
 * metadata-sources.js —— 外部元数据适配器（零 npm 依赖，Node 22 内置 fetch）
 *
 * 设计要点：
 *   · 所有外部请求只在服务端发起；前端 CSP connect-src 'self' 不允许直连外部。
 *   · 每个协议实现 probe / search / enrich 三段，统一归一化成 items 模型字段。
 *   · 错误信息绝不包含含密钥的 query（safeTarget 只输出 origin + pathname）。
 *   · 归一化结果会按 validate.js 的长度/枚举/URL 约束裁剪，保证导入一定能通过校验。
 *
 * 字段依据（2026-11-09 本机 curl 实测响应体）：
 *   · 豆瓣 subject_suggest  → [{id,title,year,img,url,episode,sub_title,type}]
 *   · 豆瓣 rexxar v2 详情   → {id,title,original_title,year,genres[],directors[{name}],
 *                              actors[{name}],intro,cover_url,rating{value},countries[],url,type}
 *   · WMDB /api/v1/movie/search → {data:[{originalName,year,type,doubanId,imdbId,doubanRating,
 *                              data:[{poster,name,genre,description,language}]}]}
 *   · TVmaze /singlesearch/shows / /search/shows → {name,genres[],premiered,rating{average},
 *                              image{medium},summary,url,externals{imdb},type}
 *   · TMDB 按官方公开 API 字段实现；本机无凭证，联调需用户填 Key 后由「测试连接」验证
 *     （如实标注：以下 tmdb 分支为按官方文档实现，未实测真实数据返回）。
 */

const { cleanText, safeUrl, TYPES, YEAR_MIN, YEAR_MAX } = require('./validate');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const MAX_RESPONSE = 2 * 1024 * 1024;
const MAX_RESULTS = 20;

class SourceError extends Error {
  constructor(message, status = null, detail = '') {
    super(message);
    this.name = 'SourceError';
    this.status = status;
    this.detail = detail;
  }
}

function clip(s, n) { return cleanText(String(s === undefined || s === null ? '' : s)).slice(0, n); }
function clipMulti(s, n) { return cleanText(String(s === undefined || s === null ? '' : s), true).slice(0, n); }
function pickUrl(s) { const v = String(s || ''); return safeUrl(v, false) ? v : ''; }
function numOrNull(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; }
function yearOf(v) {
  const m = /^(\d{4})/.exec(String(v === undefined || v === null ? '' : v));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= YEAR_MIN && n <= YEAR_MAX ? n : null;
}
function names(arr, max) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, max).map((x) => clip(x && x.name ? x.name : x, 60)).filter(Boolean);
}
function splitGenres(s) {
  return String(s || '').split(/[\/、,，|]/).map((x) => clip(x, 24)).filter(Boolean).slice(0, 20);
}
function stripHtml(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

/**
 * 豆瓣检索签名封面的清晰度修正（2026-12-07 本机实测）。
 *
 * rexxar 检索返回的 cover_url 在 imageView2 参数里写死 h/120，
 * 实测该图只有 120×175 / 5.8 KB，放大到海报卡片必然模糊。
 * 签名 sa_cv / sa_ct 校验的是路径与签名参数，imageView2 的 h 可单独调高且无需重签：
 * 同一张图 h/600 → 600×873 / 105 KB，h/1200 → 1080×1572 / 289 KB，均 HTTP 200。
 * 只放大 h 小于 600 的签名 URL；静态 imgN URL 与占位图原样返回，避免误改。
 */
const DOUBAN_COVER_MIN_HEIGHT = 600;
function upscaleDoubanCover(url) {
  const v = String(url || '');
  if (!/qnmob3-sign\.doubanio\.com\//.test(v)) return v;
  return v.replace(/(imageView2\/[^?]*?\/h\/)(\d+)/, (whole, prefix, height) => {
    const n = Number(height);
    return Number.isFinite(n) && n > 0 ? prefix + String(Math.max(n, DOUBAN_COVER_MIN_HEIGHT)) : whole;
  });
}

function buildUrl(cfg, pathAndQuery, useDetail = false) {
  const base = String((useDetail ? (cfg.detailBaseUrl || cfg.baseUrl) : cfg.baseUrl) || '').replace(/\/+$/, '');
  if (!base) throw new SourceError('未配置接入地址，请先在数据源配置页填写');
  if (!safeUrl(base, false)) throw new SourceError('接入地址只允许 http:// 或 https:// 开头');
  try {
    return new URL(base + (pathAndQuery.startsWith('/') ? pathAndQuery : '/' + pathAndQuery));
  } catch (e) {
    throw new SourceError('接入地址无法解析：' + e.message);
  }
}

/** 只输出 origin + pathname，绝不把 api_key / token 带进日志或前端错误提示 */
function safeTarget(url) {
  try { const u = new URL(url.toString()); return u.origin + u.pathname; }
  catch { return '(invalid url)'; }
}

function applyAuth(url, headers, cfg) {
  if (cfg.authMode === 'api_key' && cfg.token) url.searchParams.set('api_key', cfg.token);
  if (cfg.authMode === 'bearer' && cfg.token) headers['Authorization'] = 'Bearer ' + cfg.token;
}

function baseHeaders(cfg) {
  const h = { 'Accept': 'application/json, text/plain, */*', 'User-Agent': UA };
  if (cfg.protocol === 'douban') h['Referer'] = 'https://m.douban.com/';
  return h;
}

function upstreamMessage(r, target) {
  const j = r.json;
  const upstream = j && (j.status_message || j.message || j.error || j.msg || j.code);
  const tail = upstream
    ? ' · 上游：' + clip(String(upstream), 200)
    : (r.text ? ' · 响应片段：' + clip(String(r.text).replace(/<[^>]*>/g, ' '), 160) : '');
  return `HTTP ${r.status}${tail} · ${target}`;
}

async function httpGet(url, headers, timeoutMs) {
  const target = safeTarget(url);
  let res;
  try {
    res = await fetch(url.toString(), {
      method: 'GET', headers, redirect: 'follow',
      signal: AbortSignal.timeout(Number(timeoutMs) || 8000)
    });
  } catch (e) {
    const reason = e && e.name === 'TimeoutError' ? '请求超时' : (e && e.message ? e.message : '网络不可达');
    throw new SourceError(`${reason} · ${target}`, null, reason);
  }
  let text = '';
  try { text = await res.text(); }
  catch (e) { throw new SourceError(`读取响应失败：${e.message} · ${target}`, res.status); }
  if (text.length > MAX_RESPONSE) throw new SourceError(`响应超过 2 MiB，已中止 · ${target}`, res.status);
  let json = null;
  try { json = JSON.parse(text); } catch { /* 上游返回 HTML 时保留片段用于提示 */ }
  return { status: res.status, ok: res.ok, json, text: text.slice(0, 400), target };
}

function ensureOk(r) {
  if (r.ok) return;
  throw new SourceError(upstreamMessage(r, r.target), r.status, clip(r.text, 200));
}

/** 统一结果：外部源字段 → 应用内轻量结果 */
function blankHit(sourceId) {
  return {
    externalId: '', title: '', originalTitle: '', year: null, type: 'other',
    director: '', cast: [], synopsis: '', coverUrl: '', region: '', tags: [],
    referenceLinks: [], rating: null, sourceUrl: '', source: sourceId,
    hint: '', warning: ''
  };
}

/* ------------------------------------------------------------------ 豆瓣 */

function doubanType(d, genres) {
  const g = genres.join(' ');
  if (/纪录片/.test(g)) return 'documentary';
  if (/动画|动漫/.test(g)) return 'animation';
  if (/真人秀|脱口秀|综艺|选秀|竞技|访谈/.test(g)) return 'other';
  if (d && d.type === 'tv') return 'series';
  if (d && d.type === 'movie') return 'movie';
  return 'other';
}

function normalizeDoubanSuggest(cfg, rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, MAX_RESULTS).map((x) => {
    const h = blankHit(cfg.id);
    const id = String(x && x.id ? x.id : '');
    h.externalId = id;
    h.title = clip(x && x.title, 120);
    h.originalTitle = clip(x && x.sub_title && x.sub_title !== x.title ? x.sub_title : '', 120);
    h.year = yearOf(x && x.year);
    h.coverUrl = upscaleDoubanCover(pickUrl(x && x.img));
    h.sourceUrl = id ? `https://movie.douban.com/subject/${encodeURIComponent(id)}/` : '';
    h.referenceLinks = h.sourceUrl ? [{ label: '豆瓣条目', url: h.sourceUrl }] : [];
    // subject_suggest 的 type 对综艺也返回 movie（实测），用 episode 作剧集 hint，详情再定类型
    h.hint = x && x.episode ? 'tv' : 'movie';
    return h;
  }).filter((h) => h.externalId && h.title);
}

/**
 * m.douban.com/rexxar/api/v2/search/movie 的响应归一化。
 * 2026-11-14 实测：movie.douban.com 整域在本机网络下超时（连首页也超时），
 * 而该端点 200 且返回结构化条目，故作为检索主通道。
 * target_type 实测可区分 movie / tv，覆盖电影、剧集与纪录片。
 */
function normalizeRexxarSearch(cfg, rows) {
  return (Array.isArray(rows) ? rows : [])
    // 通用 /rexxar/api/v2/search 会混入小组讨论等内容行，只保留影视条目
    .filter((row) => row && row.target &&
      (/^(movie|tv)$/i.test(String(row.target_type || '')) || String(row.layout || '') === 'subject'))
    .slice(0, MAX_RESULTS).map((row) => {
    const x = row && row.target ? row.target : {};
    const h = blankHit(cfg.id);
    const id = String(x.id || (row && row.target_id) || '');
    h.externalId = id;
    h.title = clip(x.title, 120);
    h.year = yearOf(x.year);
    h.coverUrl = upscaleDoubanCover(pickUrl(x.cover_url));
    // enrich 依 hint 决定先拉 movie 还是 tv 详情，猜错也会自动换另一种再试
    h.hint = /tv/i.test(String((row && row.target_type) || '')) ? 'tv' : 'movie';
    h.sourceUrl = id ? `https://movie.douban.com/subject/${encodeURIComponent(id)}/` : '';
    h.referenceLinks = h.sourceUrl ? [{ label: '豆瓣条目', url: h.sourceUrl }] : [];
    return h;
  }).filter((h) => h.externalId && h.title);
}

function normalizeDoubanDetail(hit, d) {
  const genres = Array.isArray(d.genres) ? d.genres.map((g) => clip(g, 24)).filter(Boolean) : [];
  const out = { ...hit };
  out.title = clip(d.title || hit.title, 120);
  out.originalTitle = clip(d.original_title, 120);
  out.year = yearOf(d.year) === null ? hit.year : yearOf(d.year);
  out.type = doubanType(d, genres);
  out.director = names(d.directors, 3).join(' / ').slice(0, 120);
  out.cast = names(d.actors, 30);
  out.synopsis = clipMulti(d.intro, 2000);
  /* 2026-11-14 实测（curl + 真实浏览器）：
   * · 详情接口的 cover_url / pic.large 是 imgN.doubanio.com 无签名静态海报，
   *   浏览器从本地 / NAS 加载时 418（无 Referer）或 403（本地 IP Referer），
   *   只有带豆瓣自家 Referer 才返回真图 → 写进库也显示不出来。
   * · 检索命中的 coverUrl 多为 qnmob3-sign.doubanio.com 带 sa_cv / sa_ct 签名，
   *   无 Referer 即 200，浏览器 <img> 可直接加载；检索归一化阶段已把
   *   imageView2 的 h/120 提到 h/600（详见 upscaleDoubanCover）。
   * 因此优先保留检索 URL，详情静态 URL 只在检索没给封面时兜底；
   * 每次刷新都会重新检索并签发新 URL，等同于给封面续期。 */
  out.coverUrl = pickUrl(hit.coverUrl || d.cover_url || (d.pic && d.pic.large));
  out.region = clip((Array.isArray(d.countries) ? d.countries : []).join(' / '), 60);
  out.tags = genres.slice(0, 20);
  out.rating = numOrNull(d.rating && d.rating.value);
  const url = pickUrl(d.url || hit.sourceUrl);
  out.sourceUrl = url;
  out.referenceLinks = url ? [{ label: '豆瓣条目', url }] : hit.referenceLinks;
  return out;
}

/**
 * 豆瓣检索双通道：
 * ① 主通道 detailBaseUrl + /rexxar/api/v2/search/movie（2026-11-14 实测 200，约 0.6s）
 * ② 兼容回退 baseUrl + /j/subject_suggest（第三方兼容镜像通常只实现这个旧端点）
 * 两者都失败时把两条真实原因一起抛出，便于配置页如实展示，不吞成笼统的 502。
 * 主通道单独限 6s，避免上游超时拖慢每次刷新。
 */
async function doubanSearchRaw(cfg, q) {
  let primaryError = null;
  try {
    const u = buildUrl(cfg, '/rexxar/api/v2/search/movie?q=' + encodeURIComponent(q) + '&start=0&count=10', true);
    const r = await httpGet(u, baseHeaders(cfg), Math.min(Number(cfg.timeoutMs) || 8000, 6000));
    ensureOk(r);
    if (!r.json || !Array.isArray(r.json.items)) {
      throw new SourceError(`返回结构缺少 items 数组 · ${r.target}`, r.status, clip(r.text, 160));
    }
    return { status: r.status, hits: normalizeRexxarSearch(cfg, r.json.items) };
  } catch (e) { primaryError = e; }

  try {
    const u = buildUrl(cfg, '/j/subject_suggest?q=' + encodeURIComponent(q));
    const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
    ensureOk(r);
    if (!Array.isArray(r.json)) throw new SourceError(`返回结构不是条目数组 · ${r.target}`, r.status, clip(r.text, 160));
    return { status: r.status, hits: normalizeDoubanSuggest(cfg, r.json) };
  } catch (fallbackError) {
    const first = primaryError && primaryError.message ? clip(primaryError.message, 180) : '主检索通道失败';
    const second = fallbackError && fallbackError.message ? clip(fallbackError.message, 180) : '兼容通道失败';
    throw new SourceError(`检索失败：${first}；兼容通道也失败：${second}`,
      (fallbackError && fallbackError.status) || (primaryError && primaryError.status) || null);
  }
}

const douban = {
  async probe(cfg) {
    const r = await doubanSearchRaw(cfg, '肖申克的救赎');
    return { status: r.status, sample: r.hits[0] ? r.hits[0].title : '接口可达（本次无匹配）' };
  },
  async search(cfg, q) {
    return (await doubanSearchRaw(cfg, q)).hits;
  },
  async enrich(cfg, hit) {
    // 搜索与详情分属不同域名（本机实测 m/j 返回 404、movie/rexxar 返回 HTML），故 detailBaseUrl 可独立配置
    const kinds = hit.hint === 'tv' ? ['tv', 'movie'] : ['movie', 'tv'];
    for (const kind of kinds) {
      try {
        const u = buildUrl(cfg, `/rexxar/api/v2/${kind}/${encodeURIComponent(hit.externalId)}?for_mobile=1`, true);
        const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
        if (r.ok && r.json && r.json.title) return normalizeDoubanDetail(hit, r.json);
      } catch { /* 换另一种条目类型再试 */ }
    }
    // 可用性优先：详情拉不到时仍按检索结果落库，并把原因如实回传
    return { ...hit, warning: '详情接口未返回可用数据，已按检索结果创建（主创/简介可能为空）' };
  }
};

/* ------------------------------------------------------------------ WMDB */

function normalizeWmdb(cfg, rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, MAX_RESULTS).map((x) => {
    const h = blankHit(cfg.id);
    const cn = Array.isArray(x && x.data) && x.data[0] ? x.data[0] : {};
    const id = String((x && (x.doubanId || x.imdbId || x.id)) || '');
    h.externalId = id;
    h.title = clip(cn.name || (x && x.originalName), 120);
    h.originalTitle = clip(x && x.originalName, 120);
    h.year = yearOf((x && (x.year || x.dateReleased)) || '');
    h.type = /tv|series|剧集/i.test(String(x && x.type)) ? 'series' : 'movie';
    h.synopsis = clipMulti(cn.description, 2000);
    h.coverUrl = pickUrl(cn.poster);
    h.tags = splitGenres(cn.genre);
    h.rating = numOrNull(x && x.doubanRating);
    h.referenceLinks = [
      x && x.doubanId ? { label: '豆瓣条目', url: `https://movie.douban.com/subject/${x.doubanId}/` } : null,
      x && x.imdbId ? { label: 'IMDb', url: `https://www.imdb.com/title/${x.imdbId}/` } : null
    ].filter(Boolean);
    h.sourceUrl = h.referenceLinks.length ? h.referenceLinks[0].url : '';
    return h;
  }).filter((h) => h.externalId && h.title);
}

const wmdb = {
  async probe(cfg) {
    const u = buildUrl(cfg, '/api/v1/movie/search?q=' + encodeURIComponent('英雄本色') + '&limit=1&lang=Cn');
    const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
    ensureOk(r);
    if (!r.json || !Array.isArray(r.json.data)) throw new SourceError(`返回结构缺少 data 数组 · ${r.target}`, r.status, clip(r.text, 160));
    const first = r.json.data[0];
    const cn = first && Array.isArray(first.data) && first.data[0] ? first.data[0].name : (first && first.originalName);
    return { status: r.status, sample: cn ? String(cn).slice(0, 120) : '接口可达（本次无匹配）' };
  },
  async search(cfg, q) {
    const u = buildUrl(cfg, '/api/v1/movie/search?q=' + encodeURIComponent(q) + '&limit=10&skip=0&lang=Cn');
    const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
    ensureOk(r);
    return normalizeWmdb(cfg, r.json && r.json.data);
  },
  async enrich(cfg, hit) { return hit; } // 该源搜索结果已含中文简介/海报，无独立详情接口
};

/* ------------------------------------------------------------------ TMDB */
/* 按 TMDB 官方公开 API 字段实现；本机无凭证，真实返回需用户填 Key 后由「测试连接」验证（未实测）。 */

function tmdbImage(cfg, posterPath) {
  if (!posterPath) return '';
  const base = String(cfg.imageBaseUrl || '').replace(/\/+$/, '');
  return base ? pickUrl(`${base}/t/p/w500${posterPath}`) : '';
}

function normalizeTmdb(cfg, rows) {
  return (Array.isArray(rows) ? rows : []).filter((x) => x && x.media_type !== 'person')
    .slice(0, MAX_RESULTS).map((x) => {
      const h = blankHit(cfg.id);
      const isMovie = x.media_type === 'movie';
      h.externalId = String(x.id || '');
      h.hint = x.media_type || 'movie';
      h.title = clip(x.title || x.name, 120);
      h.originalTitle = clip(x.original_title || x.original_name, 120);
      h.year = yearOf(x.release_date || x.first_air_date);
      h.type = isMovie ? 'movie' : 'series';
      h.synopsis = clipMulti(x.overview, 2000);
      h.coverUrl = tmdbImage(cfg, x.poster_path);
      h.rating = numOrNull(x.vote_average);
      if (x.id) {
        const url = `https://www.themoviedb.org/${isMovie ? 'movie' : 'tv'}/${x.id}`;
        h.sourceUrl = url;
        h.referenceLinks = [{ label: 'TMDB 条目', url }];
      }
      return h;
    }).filter((h) => h.externalId && h.title);
}

const tmdb = {
  async probe(cfg) {
    const u = buildUrl(cfg, '/search/multi?query=' + encodeURIComponent('Inception') + '&language=zh-CN&page=1');
    const headers = baseHeaders(cfg);
    applyAuth(u, headers, cfg);
    const r = await httpGet(u, headers, cfg.timeoutMs);
    ensureOk(r);
    if (!r.json || !Array.isArray(r.json.results)) throw new SourceError(`返回结构缺少 results 数组 · ${r.target}`, r.status, clip(r.text, 160));
    const first = r.json.results.find((x) => x && x.media_type !== 'person');
    return { status: r.status, sample: first ? String(first.title || first.name).slice(0, 120) : '接口可达（本次无匹配）' };
  },
  async search(cfg, q) {
    const u = buildUrl(cfg, '/search/multi?query=' + encodeURIComponent(q) + '&language=zh-CN&page=1');
    const headers = baseHeaders(cfg);
    applyAuth(u, headers, cfg);
    const r = await httpGet(u, headers, cfg.timeoutMs);
    ensureOk(r);
    return normalizeTmdb(cfg, r.json && r.json.results);
  },
  async enrich(cfg, hit) { return hit; } // search/multi 结果已含简介与海报
};

/* ------------------------------------------------------------------ TVmaze */

function normalizeTvmazeShow(cfg, show) {
  const h = blankHit(cfg.id);
  h.externalId = String(show && show.id ? show.id : '');
  h.title = clip(show && show.name, 120);
  h.originalTitle = '';
  h.year = yearOf(show && show.premiered);
  h.type = /reality|variety|talk/i.test(String(show && show.type)) ? 'other' : 'series';
  h.synopsis = clipMulti(stripHtml(show && show.summary), 2000);
  h.coverUrl = pickUrl(show && show.image && (show.image.medium || show.image.original));
  h.tags = Array.isArray(show && show.genres) ? show.genres.map((g) => clip(g, 24)).filter(Boolean).slice(0, 20) : [];
  h.rating = numOrNull(show && show.rating && show.rating.average);
  h.region = clip(show && show.network && show.network.country && show.network.country.name, 60);
  h.referenceLinks = [];
  if (show && show.url) h.referenceLinks.push({ label: 'TVmaze 条目', url: String(show.url) });
  if (show && show.externals && show.externals.imdb) {
    h.referenceLinks.push({ label: 'IMDb', url: `https://www.imdb.com/title/${show.externals.imdb}/` });
  }
  h.referenceLinks = h.referenceLinks.filter((l) => pickUrl(l.url));
  h.sourceUrl = h.referenceLinks.length ? h.referenceLinks[0].url : '';
  return h;
}

const tvmaze = {
  async probe(cfg) {
    const u = buildUrl(cfg, '/singlesearch/shows?q=' + encodeURIComponent('Breaking Bad'));
    const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
    ensureOk(r);
    if (!r.json || !r.json.name) throw new SourceError(`返回结构不是节目详情 · ${r.target}`, r.status, clip(r.text, 160));
    return { status: r.status, sample: String(r.json.name).slice(0, 120) };
  },
  async search(cfg, q) {
    const u = buildUrl(cfg, '/search/shows?q=' + encodeURIComponent(q));
    const r = await httpGet(u, baseHeaders(cfg), cfg.timeoutMs);
    ensureOk(r);
    const rows = Array.isArray(r.json) ? r.json : [];
    return rows.slice(0, MAX_RESULTS).map((x) => normalizeTvmazeShow(cfg, x && x.show ? x.show : x))
      .filter((h) => h.externalId && h.title);
  },
  async enrich(cfg, hit) { return hit; }
};

const ADAPTERS = Object.freeze({ douban, wmdb, tmdb, tvmaze });

function adapterFor(cfg) {
  const a = ADAPTERS[cfg && cfg.protocol];
  if (!a) throw new SourceError(`未知的数据源协议：${cfg && cfg.protocol}`);
  return a;
}

/** 测试连接：返回结构化结果（不抛），含真实 HTTP 状态、上游错误原文、耗时与样例标题 */
async function testConnection(cfg) {
  const started = Date.now();
  try {
    const p = await adapterFor(cfg).probe(cfg);
    return {
      ok: true, status: p.status,
      message: `连接成功（HTTP ${p.status}）`, sample: p.sample,
      elapsedMs: Date.now() - started
    };
  } catch (e) {
    return {
      ok: false, status: e && e.status ? e.status : null,
      message: e && e.message ? e.message : '连接失败', sample: '',
      elapsedMs: Date.now() - started
    };
  }
}

async function search(cfg, q) {
  return adapterFor(cfg).search(cfg, q);
}

async function enrich(cfg, hit) {
  return adapterFor(cfg).enrich(cfg, hit);
}

/** 归一化结果 → validate.validateItem 可直接消费的输入（字段已裁剪到合法范围） */
function toItemInput(hit, listId) {
  const year = Number(hit.year);
  return {
    listId,
    title: clip(hit.title, 120),
    original_title: clip(hit.originalTitle, 120),
    type: TYPES.includes(hit.type) ? hit.type : 'other',
    year: Number.isInteger(year) && year >= YEAR_MIN && year <= YEAR_MAX ? year : null,
    director: clip(hit.director, 120),
    cast: (Array.isArray(hit.cast) ? hit.cast : []).slice(0, 30).map((x) => clip(x, 60)).filter(Boolean),
    synopsis: clipMulti(hit.synopsis, 2000),
    cover_url: pickUrl(hit.coverUrl),
    region: clip(hit.region, 60),
    tags: (Array.isArray(hit.tags) ? hit.tags : []).slice(0, 20).map((x) => clip(x, 24)).filter(Boolean),
    reference_links: (Array.isArray(hit.referenceLinks) ? hit.referenceLinks : [])
      .filter((l) => l && pickUrl(l.url)).slice(0, 10)
      .map((l) => ({ label: clip(l.label, 60) || '资料', url: pickUrl(l.url) }))
  };
}

module.exports = {
  SourceError, ADAPTERS, testConnection, search, enrich, toItemInput,
  // 归一化函数导出供单测直接吃真实响应样本
  normalizeDoubanSuggest, normalizeRexxarSearch, normalizeDoubanDetail, normalizeWmdb,
  normalizeTmdb, normalizeTvmazeShow, safeTarget, doubanType, upscaleDoubanCover
};
