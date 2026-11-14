'use strict';
/**
 * metadata-refresh.js —— 已有条目批量刷新元数据的「纯函数核心」
 *
 * 用户 2026-11-14 拍板的三条取舍（属功能方案抉择，已确认后才实现）：
 *   1) 客观字段覆盖：年份 / 类型 / 导演 / 演员 / 简介 / 封面 / 地区 / 资料链接以数据源为准更新；
 *      标题、原名、标签只在为空时补齐，保护手动改过的片名与自定义分类。
 *      数据源「没有值」的字段一律保留原值，绝不把已有好数据洗成空。
 *   2) 高相似才自动：标题或原名规范化后一致 + 年份一致或缺失 + 没有第二个相近候选 → 自动采用；
 *      多候选相近 / 年份冲突 / 只有模糊匹配 / 无结果 → 交回前端弹窗让用户确认。
 *   3) 仅用当前启用的数据源：由 api.js 的 activeSource() 保证，本模块不选源、不发起请求。
 *
 * 本模块不访问网络、不碰 Store、不写文件：检索结果由调用方传入，便于离线单测。
 * 敏感信息（凭证）永远不会进入这里的入参或出参。
 */

const CANDIDATE_LIMIT = 6;
const MAX_ITEMS = 200;      // 单次批量上限，避免一次刷新增量过大触发上游风控
const FUZZY_MIN = 0.6;     // 低于此相似度的候选不展示给用户
const CLOSE_GAP = 18;      // 与最佳候选分差小于此值即视为「相近候选」，需人工确认

/** 规范化标题：NFKC 全半角统一 → 小写 → 去括注 → 去空白/标点/符号 → 只留文字 */
function normTitle(s) {
  return String(s === undefined || s === null ? '' : s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function bigrams(s) {
  const t = normTitle(s);
  if (!t) return [];
  if (t.length === 1) return [t];
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** 字符二元组 Dice 系数：对中文按相邻字、对英文按相邻字母，无需外部依赖 */
function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const pool = new Map();
  for (const g of A) pool.set(g, (pool.get(g) || 0) + 1);
  let hit = 0;
  for (const g of B) {
    const n = pool.get(g) || 0;
    if (n > 0) { hit++; pool.set(g, n - 1); }
  }
  return (2 * hit) / (A.length + B.length);
}

function titleMatches(item, hit) {
  const a = normTitle(item.title);
  const ao = normTitle(item.original_title);
  const b = normTitle(hit.title);
  const bo = normTitle(hit.originalTitle);
  return [[a, b], [a, bo], [ao, b], [ao, bo]].some(([x, y]) => Boolean(x) && x === y);
}

/** 年份一致，或任一方缺年份（不因缺失而误判为冲突） */
function yearCompatible(item, hit) {
  const a = Number(item.year) || null;
  const b = Number(hit.year) || null;
  return !a || !b || a === b;
}

function scoreHit(item, hit) {
  const exact = titleMatches(item, hit);
  const sim = Math.max(
    similarity(item.title, hit.title),
    similarity(item.title, hit.originalTitle),
    similarity(item.original_title, hit.title),
    similarity(item.original_title, hit.originalTitle)
  );
  const yearOk = yearCompatible(item, hit);
  let score = exact ? 100 : Math.round(sim * 70);
  if (!yearOk) score -= 40;
  else if (item.year && hit.year === item.year) score += 4;
  if (!exact && item.type && hit.type && item.type === hit.type && hit.type !== 'other') score += 3;
  return { hit, exact, sim, yearOk, score };
}

function publicCandidate(h, r) {
  return {
    externalId: String(h.externalId || ''),
    title: String(h.title || ''),
    originalTitle: String(h.originalTitle || ''),
    year: h.year || null,
    type: String(h.type || 'other'),
    coverUrl: String(h.coverUrl || ''),
    rating: typeof h.rating === 'number' ? h.rating : null,
    sourceUrl: String(h.sourceUrl || ''),
    score: r.score, exact: Boolean(r.exact), yearOk: Boolean(r.yearOk)
  };
}

function ambiguous(candidates, reason) {
  return { decision: 'ambiguous', hit: null, reason, candidates };
}

/**
 * 判定某条目能否自动采用最适配的检索结果。
 * @param {object} item 应用内条目（title / original_title / year / type）
 * @param {Array}  hits META.search 返回的归一化结果
 * @returns {{ decision:'auto'|'ambiguous', hit:object|null, reason:string, candidates:Array }}
 */
function chooseBest(item, hits) {
  const rows = (Array.isArray(hits) ? hits : [])
    .filter((h) => h && h.externalId && h.title)
    .map((h) => scoreHit(item, h))
    .sort((a, b) => b.score - a.score || String(a.hit.externalId).localeCompare(String(b.hit.externalId)));

  if (!rows.length) return ambiguous([], '没有检索到任何条目，可换关键词重试或跳过');
  const best = rows[0];
  const close = rows.filter((r) => r.score >= best.score - CLOSE_GAP && r.score >= 55);
  const exactOk = rows.filter((r) => r.exact && r.yearOk);

  if (best.exact && best.yearOk && close.length === 1) {
    return { decision: 'auto', hit: best.hit, reason: '标题 / 原名一致且年份匹配', candidates: [] };
  }

  let reason;
  if (exactOk.length > 1) reason = `有 ${exactOk.length} 条同名且年份匹配的候选，请确认是哪一部`;
  else if (rows.some((r) => r.exact && !r.yearOk)) reason = '标题一致但年份不同，可能是重拍 / 续集 / 不同版本';
  else if (close.length > 1) reason = '存在多个相近候选，无法自动判定';
  else if (!best.yearOk) reason = '候选与当前条目年份不一致';
  else reason = '没有足够确定的匹配，请从候选中确认';

  const shown = rows.filter((r) => r.sim >= FUZZY_MIN || r.exact).slice(0, CANDIDATE_LIMIT);
  return ambiguous(shown.map((r) => publicCandidate(r.hit, r)), reason);
}

/* ------------------------------------------------------------------ 字段合并 */

const OVERWRITE = Object.freeze(['type', 'year', 'director', 'cast', 'synopsis', 'cover_url', 'region']);
const FILL_ONLY = Object.freeze(['original_title', 'tags']);

function hasValue(v) {
  if (v === null || v === undefined) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'number') return Number.isFinite(v);
  return true;
}
function sameValue(a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
}

/**
 * 把 META.toItemInput 的结果合并进已有条目，返回新对象与变更字段名（供汇总展示）。
 * 绝不动 title（它是检索依据，也可能是用户自定义片名）、id、归属、时间戳等元数据。
 */
function mergeMetadata(item, input) {
  const next = { ...item };
  const changes = [];

  for (const k of OVERWRITE) {
    // 'other' 是适配器兜底类型，不是有效识别结果，不作为覆盖依据
    if (k === 'type' && input[k] === 'other') continue;
    if (!hasValue(input[k])) continue;            // 上游缺字段 → 保留原值
    if (sameValue(item[k], input[k])) continue;
    next[k] = input[k];
    changes.push(k);
  }
  for (const k of FILL_ONLY) {
    if (hasValue(item[k]) || !hasValue(input[k])) continue;
    next[k] = input[k];
    changes.push(k);
  }

  // 资料链接：数据源链接优先，保留用户手工加的，按 URL 去重，上限 10 条
  const links = [];
  const seen = new Set();
  for (const l of [...(Array.isArray(input.reference_links) ? input.reference_links : []),
    ...(Array.isArray(item.reference_links) ? item.reference_links : [])]) {
    if (!l || !l.url || seen.has(l.url)) continue;
    seen.add(l.url);
    links.push({ label: l.label || '资料', url: l.url });
    if (links.length >= 10) break;
  }
  if (!sameValue(links, item.reference_links || [])) {
    next.reference_links = links;
    changes.push('reference_links');
  }

  return { value: next, changes };
}

module.exports = {
  normTitle, similarity, titleMatches, yearCompatible, chooseBest, mergeMetadata,
  CANDIDATE_LIMIT, MAX_ITEMS, FUZZY_MIN, OVERWRITE, FILL_ONLY
};
