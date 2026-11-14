/* global document, window, localStorage, fetch, FormData, URL, URLSearchParams */
/* 片单 · 前端（原生 JS，无构建、无外部依赖）
 * ⚠️ 所有 API 都基于 document.baseURI 计算的相对基址，绝不写死 /api 或 /app/xxx。
 * ⚠️ 不依赖仅在安全上下文可用的浏览器加密 / 剪贴板 API：局域网 IP 是非安全上下文（金标准 C11）。
 * ⚠️ 不用内联事件处理器（CSP script-src 'self'），统一走事件委托。
 */
(function () {
  'use strict';

  const API_BASE = new URL('api/', document.baseURI).href;
  const TOKEN_KEY = 'kwinklineup.token';
  const THEME_KEY = 'kwinklineup.theme';

  /* 内联 SVG 图标：不用 <use href="#id">，避免 <base href> 被动态注入后片段引用失效。
   * 不引外部字体 / 图标库，保持零依赖与 CSP script-src 'self'。 */
  const ICONS = Object.freeze({
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M18 14a6 6 0 0 1 3 6"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9 2 2-2 2 1.5 1.5-2 2L18 9l-2 2"/>',
    logout: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 8l4 4-4 4M18 12H9"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'
  });
  function icon(name) {
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || '') + '</svg>';
  }
  function hydrateIcons() {
    document.querySelectorAll('[data-icon]').forEach((slot) => {
      slot.innerHTML = icon(slot.dataset.icon);
      slot.removeAttribute('data-icon');
    });
  }

  /* 亮 / 暗双主题：偏好存 localStorage（局域网 IP 下同样可用，不依赖安全上下文 API）。
   * 未手动选过时跟随系统 prefers-color-scheme；切换后立即写回并更新所有主题按钮。 */
  function preferredTheme() {
    let saved = '';
    try { saved = localStorage.getItem(THEME_KEY) || ''; } catch { /* 隐私模式可能禁用存储 */ }
    if (saved === 'dark' || saved === 'light') return saved;
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch { return 'light'; }
  }
  function applyTheme(theme, persist) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    const name = t === 'dark' ? 'sun' : 'moon';
    const title = t === 'dark' ? '切换到亮色主题' : '切换到深色主题';
    document.querySelectorAll('.theme-btn').forEach((btn) => {
      const slot = btn.querySelector('.icon-slot');
      if (slot) slot.innerHTML = icon(name);
      btn.title = title;
      btn.setAttribute('aria-label', title);
    });
    if (persist) {
      try { localStorage.setItem(THEME_KEY, t); } catch { /* 隐私模式忽略，本次会话仍生效 */ }
    }
  }
  function toggleTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  }

  const state = {
    boot: null, token: null, lists: [], tags: [], items: [], my: {},
    total: 0, page: 1, pageSize: 12, activeListId: '', sourcesUi: null,
    filters: { q: '', type: '', tag: '', status: '', yearFrom: '', yearTo: '', sort: 'created_at', order: 'desc' }
  };

  /* 批量刷新任务状态：模块级单例，同一时间只允许一个任务在跑 */
  let refreshUi = null;
  const REFRESH_DELAY = 140; // 每条之间的间隔（毫秒），降低触发上游风控的概率

  const $ = (id) => document.getElementById(id);
  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  /** 只放行 http(s) 与站内相对路径，避免 javascript: / data: 注入 */
  function safeUrl(u) {
    const s = String(u || '');
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    return '';
  }
  function fmtTime(t) { return t ? String(t).replace('T', ' ').slice(0, 16) : ''; }
  function labelOf(list, value) {
    const hit = (list || []).find((x) => x.value === value);
    return hit ? hit.label : value;
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (isError ? ' is-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('is-hidden'), 3200);
  }

  async function api(path, opts) {
    const o = opts || {};
    const headers = { 'Accept': 'application/json' };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
    let res;
    try {
      res = await fetch(API_BASE + path, {
        method: o.method || 'GET', headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body)
      });
    } catch (e) { throw new Error('无法连接服务：' + e.message); }
    let json;
    try { json = await res.json(); }
    catch { throw new Error(`服务返回了非 JSON 内容（HTTP ${res.status}），请检查网关前缀配置`); }
    if (!res.ok || !json.ok) {
      const e = new Error((json.error && json.error.message) || `请求失败（HTTP ${res.status}）`);
      e.status = res.status;
      e.detail = json.error;
      throw e;
    }
    return json.data;
  }

  function errText(err) {
    if (err.detail && err.detail.fields && err.detail.fields.length) {
      return err.detail.fields.map((f) => `${f.field}: ${f.message}`).join('；');
    }
    return err.message;
  }

  /* ------------------------------------------------------------ 弹窗 */
  function openDialog(opts) {
    const root = $('dialog-root');
    root.innerHTML =
      '<div class="dialog-backdrop"><div class="dialog' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="dialog-head"><h3>' + esc(opts.title) + '</h3>' +
      '<button type="button" class="dialog-close" data-action="dialog-close" aria-label="关闭">×</button></div>' +
      '<form id="dlg-form"><div class="dialog-body">' + opts.body + '</div>' +
      '<div class="dialog-foot">' + (opts.extra || '') +
      '<button type="button" class="btn" data-action="dialog-close">关闭</button>' +
      (opts.submitText ? '<button type="submit" class="btn btn-primary">' + esc(opts.submitText) + '</button>' : '') +
      '</div></form></div></div>';
    const close = () => {
      // 关闭进度弹窗要立刻停掉后台逐条刷新，避免用户以为停了但还在写库
      if (refreshUi && refreshUi.running) refreshUi.running = false;
      root.innerHTML = '';
    };
    const form = root.querySelector('#dlg-form');
    const errEl = root.querySelector('#dlg-error');
    root.querySelector('.dialog-backdrop').addEventListener('click', (e) => {
      if (e.target.classList.contains('dialog-close') || e.target.classList.contains('dialog-backdrop')) close();
    });
    // 没有 onSubmit 的弹窗也必须拦住回车提交，否则浏览器会跳走刷新整页
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!opts.onSubmit) return;
      const btn = form.querySelector('[type="submit"]');
      if (btn) btn.disabled = true;
      try { await opts.onSubmit(new FormData(form), close); }
      catch (err) { if (errEl) errEl.textContent = errText(err); else toast(errText(err), true); }
      finally { if (btn) btn.disabled = false; }
    });
    return close;
  }
  function dialogErr() { return '<p id="dlg-error" class="form-error" role="alert"></p>'; }

  /* ------------------------------------------------------------ 启动 */
  async function boot() {
    state.token = localStorage.getItem(TOKEN_KEY) || '';
    let data;
    try { data = await api('bootstrap'); }
    catch (e) { toast(errText(e), true); return; }
    state.boot = data;
    if (data.mode === 'gateway' && state.token) { state.token = ''; localStorage.removeItem(TOKEN_KEY); }
    if (!data.member) { showLogin(); return; }
    showApp();
    fillSelects();
    await Promise.all([loadLists(), loadTags()]);
    await loadItems();
  }

  function showLogin() {
    $('login-view').classList.remove('is-hidden');
    $('app-view').classList.add('is-hidden');
  }
  function showApp() {
    $('login-view').classList.add('is-hidden');
    $('app-view').classList.remove('is-hidden');
    const b = state.boot;
    $('family-name').textContent = b.family ? b.family.name : '家庭影视元数据';
    $('current-user').textContent = b.member.display_name + (b.member.role === 'admin' ? ' · 管理员' : '');
    $('app-mode').textContent = b.mode === 'gateway' ? 'fnOS 网关' : '独立 Docker';
    $('app-version').textContent = b.version;
    const admin = b.member.role === 'admin';
    $('btn-members').style.display = admin ? '' : 'none';
    $('btn-sources').style.display = admin ? '' : 'none';
    $('btn-password').style.display = b.mode === 'gateway' ? 'none' : '';
    $('btn-logout').style.display = b.mode === 'gateway' ? 'none' : '';
  }

  function fillSelects() {
    const e = state.boot.enums;
    $('f-type').innerHTML = '<option value="">全部类型</option>' +
      e.types.map((t) => `<option value="${esc(t.value)}">${esc(t.label)}</option>`).join('');
    $('f-status').innerHTML = '<option value="">全部状态</option>' +
      e.statuses.map((s) => `<option value="${esc(s.value)}">${esc(s.label)}</option>`).join('') +
      '<option value="none">未标记</option>';
    const sortNames = {
      created_at: '加入时间', updated_at: '更新时间', year: '年份',
      title: '标题', type: '类型', my_rating: '我的评分'
    };
    $('f-sort').innerHTML = e.sorts.map((s) =>
      `<option value="${esc(s.value)}">${esc(sortNames[s.value] || s.value)}</option>`).join('');
  }

  /* ------------------------------------------------------------ 数据加载 */
  async function loadLists() {
    const d = await api('lists');
    state.lists = d.lists;
    renderLists();
  }
  async function loadTags() {
    const d = await api('tags');
    state.tags = d.tags;
    const keep = state.filters.tag;
    $('f-tag').innerHTML = '<option value="">全部标签</option>' +
      d.tags.map((t) => `<option value="${esc(t.tag)}">${esc(t.tag)} (${t.count})</option>`).join('');
    $('f-tag').value = keep;
  }
  async function loadItems() {
    const p = new URLSearchParams();
    const f = state.filters;
    if (state.activeListId) p.set('listId', state.activeListId);
    if (f.q) p.set('q', f.q);
    if (f.type) p.set('type', f.type);
    if (f.tag) p.set('tag', f.tag);
    if (f.status) p.set('status', f.status);
    if (f.yearFrom) p.set('yearFrom', f.yearFrom);
    if (f.yearTo) p.set('yearTo', f.yearTo);
    p.set('sort', f.sort); p.set('order', f.order);
    p.set('page', String(state.page)); p.set('pageSize', String(state.pageSize));
    const d = await api('items?' + p.toString());
    state.items = d.items; state.my = d.my || {}; state.total = d.total;
    renderBanner(); renderItems(); renderPager();
  }
  async function refreshAll() { await Promise.all([loadLists(), loadTags()]); await loadItems(); }

  /* ------------------------------------------------------------ 渲染 */
  function renderLists() {
    const nav = $('list-nav');
    if (!state.lists.length) { nav.innerHTML = '<p class="muted" style="padding:8px">还没有片单，点「＋ 新建」创建。</p>'; return; }
    nav.innerHTML = state.lists.map((l) => {
      const canManage = state.boot.member.role === 'admin' || l.owner_id === state.boot.member.id;
      return '<div class="list-nav-item' + (state.activeListId === l.id ? ' is-active' : '') + '">' +
        '<button class="ln-title" data-action="list-select" data-id="' + esc(l.id) + '">' +
        '<span class="ln-name"><span class="nav-icon">' + icon('folder') + '</span>' + esc(l.title) + '</span>' +
        '<span class="badge">' + l.item_count + '</span></button>' +
        '<span class="ln-meta"><span class="badge ' + (l.visibility === 'shared' ? 'badge-shared' : 'badge-private') + '">' +
        (l.visibility === 'shared' ? '共享' : '私有') + '</span> · ' + esc(l.owner_name) + ' · 我的权限 ' + esc(l.my_role || '家庭成员') + '</span>' +
        (canManage ? '<span class="ln-actions">' +
          '<button data-action="list-edit" data-id="' + esc(l.id) + '">编辑</button>' +
          '<button data-action="list-collab" data-id="' + esc(l.id) + '">协作者</button>' +
          '<button data-action="list-delete" data-id="' + esc(l.id) + '">删除</button></span>' : '') +
        '</div>';
    }).join('');
  }

  function renderBanner() {
    const el = $('list-banner');
    const l = state.lists.find((x) => x.id === state.activeListId);
    if (!l) { el.classList.add('is-hidden'); return; }
    el.classList.remove('is-hidden');
    el.innerHTML = '<div><h2>' + esc(l.title) + ' <span class="badge ' +
      (l.visibility === 'shared' ? 'badge-shared' : 'badge-private') + '">' +
      (l.visibility === 'shared' ? '家庭共享' : '仅自己') + '</span></h2><p>' + esc(l.description || '暂无描述') +
      ' · 创建者 ' + esc(l.owner_name) + ' · 我的权限 ' + esc(l.my_role || '家庭成员') + '</p></div>' +
      '<div class="banner-actions">' +
      '<button class="btn btn-ghost btn-sm" data-action="refresh-list" title="自动刷新本片单内可编辑条目的元数据">⟳ 刷新本片单元数据</button>' +
      '<button class="btn btn-primary btn-sm" data-action="item-new">＋ 添加条目</button></div>';
  }

  function itemCard(it) {
    const mine = state.my[it.id];
    const st = mine ? mine.status : 'none';
    const stLabel = st === 'want' ? '待看' : st === 'watched' ? '已看' : '未标记';
    const cover = safeUrl(it.cover_url);
    const typeLabel = labelOf(state.boot.enums.types, it.type);
    const tags = (it.tags || []).slice(0, 4)
      .map((t) => '<span class="tag">' + esc(t) + '</span>').join('');
    const detailLabel = '查看《' + String(it.title) + '》详情';
    return '<article class="item-card">' +
      '<div class="cover-wrap" data-action="item-detail" data-id="' + esc(it.id) + '"' +
      ' role="button" tabindex="0" aria-label="' + esc(detailLabel) + '" title="' + esc(detailLabel) + '">' +
      (cover ? '<img class="cover" src="' + esc(cover) + '" alt="' + esc(it.title) + ' 封面" loading="lazy" referrerpolicy="no-referrer">' : '') +
      '<div class="cover-fallback">' + esc(String(it.title).slice(0, 2)) + '</div>' +
      '<span class="type-badge">' + esc(typeLabel) + '</span>' +
      (mine && mine.rating ? '<span class="score-badge">★ ' + esc(mine.rating) + '</span>' : '') +
      '<div class="card-overlay">' +
      '<p class="overlay-synopsis">' + esc(it.synopsis || '暂无简介，点击封面查看完整信息。') + '</p>' +
      (tags ? '<div class="overlay-tags">' + tags + '</div>' : '') +
      '<div class="item-actions">' +
      '<button data-action="item-detail" data-id="' + esc(it.id) + '">详情</button>' +
      '<button data-action="item-my" data-id="' + esc(it.id) + '">状态 / 影评</button>' +
      '<button data-action="item-edit" data-id="' + esc(it.id) + '">编辑</button>' +
      '<button data-action="item-delete" data-id="' + esc(it.id) + '">删除</button>' +
      '</div></div></div>' +
      '<div class="item-body">' +
      '<h3 class="item-title">' + esc(it.title) + '</h3>' +
      (it.original_title && it.original_title !== it.title ? '<p class="item-original">' + esc(it.original_title) + '</p>' : '') +
      '<div class="item-meta">' + esc(it.year || '年份未填') + ' · ' + esc(it.region || '地区未填') + '</div>' +
      '<div class="my-line"><span class="status-pill status-' + st + '">' + stLabel + '</span>' +
      (mine && mine.review ? '<span class="muted">已写影评</span>' : '') + '</div>' +
      '</div></article>';
  }

  function renderItems() {
    const grid = $('items-grid');
    $('result-count').textContent = '共 ' + state.total + ' 条';
    if (!state.items.length) {
      grid.innerHTML = '<div class="empty"><p>没有符合条件的条目。</p><p class="muted">可以新建片单、添加条目，或点「重置」清除筛选。</p></div>';
      return;
    }
    grid.innerHTML = state.items.map(itemCard).join('');
    grid.querySelectorAll('img.cover').forEach((img) => {
      img.addEventListener('error', () => img.classList.add('broken'), { once: true });
    });
  }

  function renderPager() {
    const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
    $('pager').innerHTML = pages <= 1 ? '' :
      '<button class="btn btn-sm" data-action="page-prev"' + (state.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<span>第 ' + state.page + ' / ' + pages + ' 页</span>' +
      '<button class="btn btn-sm" data-action="page-next"' + (state.page >= pages ? ' disabled' : '') + '>下一页</button>';
  }

  /* ------------------------------------------------------------ 表单构造 */
  function listForm(l) {
    l = l || {};
    return '<label>片单名称 *</label><input name="title" required maxlength="80" value="' + esc(l.title || '') + '">' +
      '<label>描述</label><textarea name="description" maxlength="500">' + esc(l.description || '') + '</textarea>' +
      '<label>可见性 *</label><select name="visibility">' +
      '<option value="shared"' + (l.visibility !== 'private' ? ' selected' : '') + '>家庭共享（所有成员可见）</option>' +
      '<option value="private"' + (l.visibility === 'private' ? ' selected' : '') + '>仅自己 + 被邀请的协作者</option>' +
      '</select>' + dialogErr();
  }

  function itemForm(it) {
    it = it || {};
    const types = state.boot.enums.types.map((t) =>
      '<option value="' + esc(t.value) + '"' + (it.type === t.value ? ' selected' : '') + '>' + esc(t.label) + '</option>').join('');
    const lists = state.lists.map((l) =>
      '<option value="' + esc(l.id) + '"' + ((it.list_id || state.activeListId) === l.id ? ' selected' : '') + '>' + esc(l.title) + '</option>').join('');
    const links = (it.reference_links || []).map((r) => (r.label || '') + ' | ' + (r.url || '')).join('\n');
    return '<div class="form-row"><div><label>标题 *</label><input name="title" required maxlength="120" value="' + esc(it.title || '') + '"></div>' +
      '<div><label>原名 / 外文名</label><input name="original_title" maxlength="120" value="' + esc(it.original_title || '') + '"></div></div>' +
      '<div class="form-row"><div><label>类型 *</label><select name="type">' + types + '</select></div>' +
      '<div><label>年份</label><input name="year" type="number" min="1888" max="' + state.boot.enums.yearMax + '" value="' + esc(it.year || '') + '"></div></div>' +
      '<div class="form-row"><div><label>导演 / 主创</label><input name="director" maxlength="120" value="' + esc(it.director || '') + '"></div>' +
      '<div><label>地区</label><input name="region" maxlength="60" value="' + esc(it.region || '') + '"></div></div>' +
      '<label>所属片单 *</label><select name="listId"' + (it.id ? ' disabled' : '') + '>' + lists + '</select>' +
      '<label>演员（逗号分隔，最多 30 项）</label><input name="cast" value="' + esc((it.cast || []).join('，')) + '">' +
      '<label>标签（逗号分隔，最多 20 项）</label><input name="tags" value="' + esc((it.tags || []).join('，')) + '">' +
      '<label>简介</label><textarea name="synopsis" maxlength="2000">' + esc(it.synopsis || '') + '</textarea>' +
      '<label>封面链接（http(s) 或 / 开头路径，服务端不会抓取）</label><input name="cover_url" value="' + esc(it.cover_url || '') + '">' +
      '<label>资料链接（每行一条：<code>标签 | https://...</code>）</label><textarea name="reference_links">' + esc(links) + '</textarea>' +
      dialogErr();
  }

  function parseItemForm(fd, isEdit) {
    const split = (s) => String(s || '').split(/[,，;；\n]/).map((x) => x.trim()).filter(Boolean);
    const links = String(fd.get('reference_links') || '').split('\n').map((line) => {
      const idx = line.indexOf('|');
      if (idx < 0) return null;
      return { label: line.slice(0, idx).trim(), url: line.slice(idx + 1).trim() };
    }).filter((x) => x && x.url);
    const body = {
      title: String(fd.get('title') || '').trim(),
      original_title: String(fd.get('original_title') || '').trim(),
      type: String(fd.get('type') || ''),
      year: String(fd.get('year') || '').trim(),
      director: String(fd.get('director') || '').trim(),
      region: String(fd.get('region') || '').trim(),
      cast: split(fd.get('cast')),
      tags: split(fd.get('tags')),
      synopsis: String(fd.get('synopsis') || '').trim(),
      cover_url: String(fd.get('cover_url') || '').trim(),
      reference_links: links
    };
    if (!isEdit) body.listId = String(fd.get('listId') || '');
    return body;
  }

  /* ------------------------------------------------------------ 详情 / 影评 */
  async function showItemDetail(id) {
    const d = await api('items/' + encodeURIComponent(id));
    const it = d.item, mine = d.my, s = d.family_stats;
    const links = (it.reference_links || []).map((r) => {
      const u = safeUrl(r.url);
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(r.label || '资料') + '</a>' : '';
    }).join('') || '<span class="muted">无</span>';
    const cover = safeUrl(it.cover_url);
    const poster = '<div class="detail-poster">' +
      (cover ? '<img src="' + esc(cover) + '" alt="' + esc(it.title) + ' 封面" referrerpolicy="no-referrer">' : esc(String(it.title).slice(0, 2))) +
      '</div>';
    const chips = (it.tags || []).map((t) => '<span class="badge">' + esc(t) + '</span>').join('') +
      (mine ? '<span class="status-pill status-' + esc(mine.status) + '">' +
        esc(labelOf(state.boot.enums.statuses, mine.status)) + '</span>' : '');
    const meta = [
      ['原名', it.original_title], ['类型', labelOf(state.boot.enums.types, it.type)],
      ['年份', it.year], ['地区', it.region], ['导演 / 主创', it.director],
      ['演员', (it.cast || []).join('、')], ['所属片单', it.list_title],
      ['录入者', it.created_by_name], ['录入时间', fmtTime(it.created_at)],
      ['更新时间', fmtTime(it.updated_at)]
    ].map((row) => '<div>' + esc(row[0]) + '：<b>' + esc(row[1] || '—') + '</b></div>').join('');
    const myRecord = mine
      ? '<p>状态：<b>' + esc(labelOf(state.boot.enums.statuses, mine.status)) + '</b>' +
        (mine.rating ? ' · 评分 <b>' + esc(mine.rating) + '/10</b>' : '') + '</p>' +
        '<p>影评：' + esc(mine.review || '（未写）') + '</p>' +
        '<p class="muted">首次记录 ' + esc(fmtTime(mine.created_at)) + ' · 最近编辑 ' + esc(fmtTime(mine.updated_at)) + '</p>'
      : '<p class="muted">尚未标记。</p>';
    const stats = [
      ['待看', s.want], ['已看', s.watched], ['评分人数', s.rated_count],
      ['平均分', s.average_rating === null ? '—' : s.average_rating]
    ].map((row) => '<div class="detail-stat"><span>' + esc(row[0]) + '</span><b>' + esc(row[1]) + '</b></div>').join('');
    openDialog({
      title: '影片详情', wide: true,
      body: '<div class="detail-hero">' + poster +
        '<div class="detail-hero-main">' +
        '<p class="detail-kicker">' + esc(labelOf(state.boot.enums.types, it.type)) + ' · ' + esc(it.year || '年份未填') + '</p>' +
        '<h3 class="detail-title">' + esc(it.title) + '</h3>' +
        (chips ? '<div class="detail-chips">' + chips + '</div>' : '') +
        '<div class="link-list">' + links + '</div>' +
        '</div></div>' +
        '<div class="detail-meta-grid">' + meta + '</div>' +
        '<div class="detail-section"><h4 class="detail-section-title">简介</h4>' +
        '<p class="detail-synopsis">' + esc(it.synopsis || '暂无简介') + '</p></div>' +
        '<div class="detail-section"><h4 class="detail-section-title">我的记录（仅本人可见）</h4>' + myRecord + '</div>' +
        '<div class="detail-section"><h4 class="detail-section-title">家庭聚合（不含成员归属）</h4>' +
        '<div class="detail-stat-row">' + stats + '</div></div>'
    });
    const posterImg = $('dialog-root').querySelector('.detail-poster img');
    if (posterImg) posterImg.addEventListener('error', () => {
      posterImg.parentElement.textContent = String(it.title).slice(0, 2);
    }, { once: true });
  }

  async function showMyDialog(id) {
    const d = await api('items/' + encodeURIComponent(id) + '/my');
    const r = d.record || {};
    openDialog({
      title: '我的状态 / 评分 / 影评',
      submitText: '保存',
      body: '<p class="muted">只有你自己能看到和修改这条记录；记录时间由服务端保留。</p>' +
        '<label>状态 *</label><select name="status">' +
        '<option value="want"' + (r.status !== 'watched' ? ' selected' : '') + '>待看</option>' +
        '<option value="watched"' + (r.status === 'watched' ? ' selected' : '') + '>已看</option></select>' +
        '<label>评分（1–10，留空表示不评分）</label><input name="rating" type="number" min="1" max="10" value="' + esc(r.rating || '') + '">' +
        '<label>影评（最多 2000 字）</label><textarea name="review" maxlength="2000">' + esc(r.review || '') + '</textarea>' +
        (r.created_at ? '<p class="muted">首次记录：' + esc(fmtTime(r.created_at)) + ' · 最近编辑：' + esc(fmtTime(r.updated_at)) + '</p>' : '') +
        dialogErr(),
      extra: '<button type="button" class="btn btn-danger" data-action="my-clear" data-id="' + esc(id) + '">清除记录</button>',
      onSubmit: async (fd, close) => {
        await api('items/' + encodeURIComponent(id) + '/my', {
          method: 'PUT',
          body: {
            status: String(fd.get('status') || 'want'),
            rating: String(fd.get('rating') || '').trim(),
            review: String(fd.get('review') || '')
          }
        });
        close(); toast('已保存我的记录'); await loadItems();
      }
    });
  }

  /* ------------------------------------------------------------ 协作者 / 成员 */
  async function showCollaborators(listId) {
    const d = await api('lists/' + encodeURIComponent(listId) + '/collaborators');
    const roles = state.boot.enums.collaboratorRoles;
    const others = state.boot.members.filter((m) => m.id !== state.boot.member.id);
    const existing = d.collaborators;
    const rows = existing.length ? existing.map((c) =>
      '<tr><td>' + esc(c.member ? c.member.display_name : c.member_id) + '</td>' +
      '<td>' + esc(labelOf(roles, c.role)) + '</td>' +
      '<td><button type="button" class="btn btn-sm btn-danger" data-action="collab-remove" data-list="' + esc(listId) + '" data-member="' + esc(c.member_id) + '">移除</button></td></tr>').join('')
      : '<tr><td colspan="3" class="muted">还没有邀请协作者。共享片单默认所有家庭成员可读。</td></tr>';
    openDialog({
      title: '协作者管理', wide: true,
      body: '<table class="table"><thead><tr><th>成员</th><th>角色</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<hr class="hr"><h4>添加 / 修改协作者</h4>' +
        '<div class="form-row"><div><label>成员</label><select name="memberId">' +
        others.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.display_name) + '（' + esc(m.username) + '）</option>').join('') +
        '</select></div><div><label>角色</label><select name="role">' +
        roles.map((r) => '<option value="' + esc(r.value) + '">' + esc(r.label) + '</option>').join('') +
        '</select></div></div>' + dialogErr(),
      submitText: '保存协作者',
      onSubmit: async (fd, close) => {
        const memberId = String(fd.get('memberId') || '');
        await api('lists/' + encodeURIComponent(listId) + '/collaborators/' + encodeURIComponent(memberId), {
          method: 'PUT', body: { role: String(fd.get('role') || 'viewer') }
        });
        close(); toast('协作者已保存'); await loadLists();
      }
    });
  }

  async function showMembers() {
    const d = await api('members');
    openDialog({
      title: '家庭成员管理', wide: true,
      body: '<table class="table"><thead><tr><th>用户名</th><th>展示名</th><th>角色</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
        d.members.map((m) => '<tr><td>' + esc(m.username) + '</td><td>' + esc(m.display_name) + '</td>' +
          '<td>' + esc(labelOf(state.boot.enums.memberRoles, m.role)) + '</td>' +
          '<td>' + (m.disabled ? '<span class="badge">已停用</span>' : '<span class="badge badge-shared">正常</span>') + '</td>' +
          '<td><button type="button" class="btn btn-sm" data-action="member-role" data-id="' + esc(m.id) + '" data-role="' + esc(m.role) + '">切换角色</button> ' +
          '<button type="button" class="btn btn-sm" data-action="member-toggle" data-id="' + esc(m.id) + '" data-disabled="' + (m.disabled ? '1' : '0') + '">' +
          (m.disabled ? '启用' : '停用') + '</button></td></tr>').join('') +
        '</tbody></table><hr class="hr"><h4>新增成员</h4>' +
        '<div class="form-row"><div><label>用户名 *</label><input name="username" required maxlength="32" placeholder="3–32 位字母数字 _ . -"></div>' +
        '<div><label>展示名 *</label><input name="display_name" required maxlength="40"></div></div>' +
        '<div class="form-row"><div><label>初始密码 *（≥8 位）</label><input name="password" type="password" required minlength="8"></div>' +
        '<div><label>角色</label><select name="role"><option value="member">普通成员</option><option value="admin">家庭管理员</option></select></div></div>' +
        dialogErr(),
      submitText: '新增成员',
      onSubmit: async (fd, close) => {
        await api('members', {
          method: 'POST', body: {
            username: String(fd.get('username') || '').trim(),
            display_name: String(fd.get('display_name') || '').trim(),
            password: String(fd.get('password') || ''),
            role: String(fd.get('role') || 'member')
          }
        });
        close(); toast('成员已创建'); await boot();
      }
    });
  }

  /* ------------------------------------------------------------ 关于页面 */
  function showAbout() {
    const links = state.boot.links || {};
    const repoCell = (url) => url
      ? '<a href="' + esc(safeUrl(url)) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>'
      : '<span class="muted">待用户提供（见 README「关于与仓库地址」，绝不臆造仓库 URL）</span>';
    openDialog({
      title: '关于片单', wide: true,
      body: '<p><b>片单</b> v' + esc(state.boot.version) + ' · ' + esc(state.boot.mode === 'gateway' ? 'fnOS 统一网关形态' : '独立 Docker 形态') + '</p>' +
        '<p>用于收藏和管理电影、剧集、纪录片、动画等影视资源的<b>元数据</b>：标题、类型、年份、导演/演员、简介、封面链接、资料链接、标签。' +
        '项目<b>不上传、不存储、不播放</b>任何 mp4/mp3 真实媒体文件；封面与资料链接只是 URL 字符串，服务端从不抓取。</p>' +
        '<hr class="hr"><h4>功能</h4><ul>' +
        '<li>片单创建 / 编辑 / 删除，私有片单与家庭共享片单、协作者角色（只读 / 可编辑）</li>' +
        '<li>影视条目增删改查，按类型 / 年份 / 标签 / 我的状态筛选与排序</li>' +
        '<li>家庭成员账号与基础权限控制；个人「待看 / 已看」、评分、影评严格按成员隔离，保留所属用户与记录时间</li>' +
        '<li>服务端基础数据校验（字段长度、枚举、年份范围、URL scheme 白名单、评分范围）</li>' +
        '<li>外部元数据数据源：选择/切换平台、填写接入地址与密钥、测试连接、启用停用；检索后一键补全条目</li>' +
        '</ul><hr class="hr"><h4>外部数据源说明</h4>' +
        '<p>数据源配置仅家庭管理员可修改。接入地址、密钥等参数保存在服务端数据目录的独立文件中，' +
        '与片单数据隔离；前端只显示密钥掩码，所有外部请求由服务端代理发起，不硬编码任何凭证。</p>' +
        '<p class="muted">⚠️ 内置通道以免费、可用为优先：豆瓣网页端接口与第三方镜像均属非公开承诺通道，' +
        '存在改版、风控与稳定性风险。数据源失效时请在「数据源」页看测试连接的真实 HTTP 状态与上游错误原文，' +
        '或切换平台 / 改填自建反代地址。封面与资料链接仍只是 URL 字符串，服务端不抓取、不存储真实媒体文件。</p>' +
        '<hr class="hr"><h4>关于与仓库地址</h4>' +
        '<table class="table"><thead><tr><th>项目</th><th>用途</th><th>地址</th></tr></thead><tbody>' +
        '<tr><td>官网</td><td>项目对外主页</td><td><a href="' + esc(safeUrl(links.SITE_URL)) + '" target="_blank" rel="noopener noreferrer">' + esc(links.SITE_URL) + '</a></td></tr>' +
        '<tr><td>Gitee 仓库</td><td>主远端（origin）</td><td>' + repoCell(links.GITEE_URL) + '</td></tr>' +
        '<tr><td>GitCode 仓库</td><td>镜像远端（mirror）</td><td>' + repoCell(links.GITCODE_URL) + '</td></tr>' +
        '</tbody></table>' +
        '<p class="muted">设计依据见仓库内 <code>docs/RESEARCH.md</code>，字段与权限见 <code>DESIGN.md</code>。</p>'
    });
  }

  /* ------------------------------------------- 外部元数据数据源（配置 + 检索） */
  function sourceDef(cfg, id) { return cfg.definitions.find((d) => d.id === id) || null; }
  function sourceCfg(cfg, id) { return cfg.sources.find((s) => s.id === id) || null; }

  function sourceStatusHtml(s) {
    const t = s.lastTest;
    if (!t) return '<div class="source-status source-status-idle">尚未测试连接。保存配置后点「测试连接」验证真实连通性与凭证。</div>';
    return '<div class="source-status ' + (t.ok ? 'source-status-ok' : 'source-status-fail') + '">' +
      '<b>' + (t.ok ? '✓ 连接正常' : '✗ 连接失败') + '</b>' +
      (t.status ? ' · HTTP ' + esc(t.status) : '') + ' · ' + esc(t.elapsedMs) + ' ms' +
      (t.at ? ' · ' + esc(fmtTime(t.at)) : '') +
      (t.sample ? '<br>样例：' + esc(t.sample) : '') +
      '<br><span class="muted">' + esc(t.message) + '</span></div>';
  }

  function sourceFormHtml(cfg, id) {
    const def = sourceDef(cfg, id), s = sourceCfg(cfg, id);
    const picker = cfg.definitions.map((d) =>
      '<option value="' + esc(d.id) + '"' + (d.id === id ? ' selected' : '') + '>' + esc(d.label) + '</option>').join('');
    const protocols = cfg.protocols.map((p) =>
      '<option value="' + esc(p) + '"' + (s.protocol === p ? ' selected' : '') + '>' + esc(p) + '</option>').join('');
    const authNames = { none: '无需密钥', api_key: 'API Key（查询参数）', bearer: 'Bearer Token（请求头）' };
    const authModes = cfg.authModes.map((m) =>
      '<option value="' + esc(m) + '"' + (s.authMode === m ? ' selected' : '') + '>' + esc(authNames[m] || m) + '</option>').join('');
    return '<p class="muted">仅家庭管理员可修改。密钥只保存在服务端数据目录的独立文件，前端只显示掩码；所有外部请求由服务端代理发起。</p>' +
      '<label>选择 / 切换平台</label><select id="source-picker">' + picker + '</select>' +
      '<div class="source-head">' +
      '<span class="badge ' + (s.enabled ? 'badge-shared' : '') + '">' + (s.enabled ? '已启用' : '已停用') + '</span> ' +
      (cfg.active === id ? '<span class="badge badge-shared">当前检索源</span>' : '<span class="muted">未设为当前检索源</span>') +
      '</div><div class="source-hint">' + esc(def.hint) + '</div>' +
      sourceStatusHtml(s) + '<hr class="hr">' +
      '<div class="form-row"><div><label>协议（决定请求路径与字段解析）</label><select name="protocol">' + protocols + '</select></div>' +
      '<div><label>超时（毫秒，1000–30000）</label><input name="timeoutMs" type="number" min="1000" max="30000" value="' + esc(s.timeoutMs) + '"></div></div>' +
      '<label>接入地址 *（http(s)，可填第三方镜像 / 反代）</label>' +
      '<input name="baseUrl" required value="' + esc(s.baseUrl) + '" placeholder="' + esc(def.defaultBaseUrl) + '">' +
      '<label>详情接入地址（豆瓣搜索与详情分属不同域名；镜像填同一地址即可）</label>' +
      '<input name="detailBaseUrl" value="' + esc(s.detailBaseUrl) + '">' +
      '<label>图片接入地址（TMDB 海报；官网图片域名不通时填反代）</label>' +
      '<input name="imageBaseUrl" value="' + esc(s.imageBaseUrl) + '">' +
      '<div class="form-row"><div><label>鉴权方式</label><select name="authMode">' + authModes + '</select></div>' +
      '<div><label>密钥 / Token' + (s.hasToken ? '（已保存：' + esc(s.tokenMask) + '）' : '（未设置）') + '</label>' +
      '<input name="token" type="password" autocomplete="off" placeholder="留空保持原值；填入则替换"></div></div>' +
      '<label class="checkbox-line"><input name="clearToken" type="checkbox"> 清空已保存的密钥</label>' +
      dialogErr();
  }

  function sourceFormBody(fd, s) {
    const token = String(fd.get('token') || '').trim();
    return {
      protocol: String(fd.get('protocol') || s.protocol),
      baseUrl: String(fd.get('baseUrl') || '').trim(),
      detailBaseUrl: String(fd.get('detailBaseUrl') || '').trim(),
      imageBaseUrl: String(fd.get('imageBaseUrl') || '').trim(),
      authMode: String(fd.get('authMode') || s.authMode),
      timeoutMs: Number(fd.get('timeoutMs') || 8000),
      // 空输入回传掩码 → 服务端保留原凭证；勾选清空 → 显式空串
      token: fd.get('clearToken') ? '' : (token || s.tokenMask)
    };
  }

  async function showSources(id) {
    const d = await api('sources');
    renderSourcesDialog(d.sources, id || d.sources.active);
  }

  function renderSourcesDialog(cfg, id) {
    const s = sourceCfg(cfg, id) || cfg.sources[0];
    state.sourcesUi = { cfg, id: s.id, lastQuery: (state.sourcesUi && state.sourcesUi.lastQuery) || '' };
    openDialog({
      title: '外部元数据数据源', wide: true, submitText: '保存配置',
      body: sourceFormHtml(cfg, s.id),
      extra: '<button type="button" class="btn" data-action="source-test">测试连接</button>' +
        '<button type="button" class="btn" data-action="source-activate">设为当前检索源</button>' +
        '<button type="button" class="btn" data-action="source-toggle">' + (s.enabled ? '停用' : '启用') + '</button>',
      onSubmit: async (fd) => {
        await api('sources/' + encodeURIComponent(s.id), { method: 'PUT', body: sourceFormBody(fd, s) });
        toast('配置已保存');
        await showSources(s.id);
      }
    });
    const picker = $('source-picker');
    if (picker) {
      picker.addEventListener('change', (e) => {
        showSources(e.target.value).catch((er) => toast(errText(er), true));
      });
    }
  }

  function showSourceSearch() {
    if (!state.lists.length) { toast('请先创建一个片单', true); return; }
    state.sourcesUi = { lastQuery: '', lastItems: [] };
    const lists = state.lists.map((l) =>
      '<option value="' + esc(l.id) + '"' + ((state.activeListId || state.lists[0].id) === l.id ? ' selected' : '') +
      '>' + esc(l.title) + '</option>').join('');
    openDialog({
      title: '从外部数据源添加条目', wide: true, submitText: '检索',
      body: '<p class="muted">使用「数据源」里当前启用的平台检索真实元数据。结果不会自动写入；点「补全并添加」后由服务端拉取详情并创建条目。</p>' +
        '<div class="form-row"><div><label>检索关键词 *</label><input name="q" required maxlength="80" placeholder="片名 / 剧名 / 综艺名"></div>' +
        '<div><label>添加到片单 *</label><select name="listId">' + lists + '</select></div></div>' +
        '<div id="src-results"></div>' + dialogErr(),
      onSubmit: async (fd) => {
        const q = String(fd.get('q') || '').trim();
        if (!q) throw new Error('请输入检索关键词');
        const el = $('src-results');
        el.innerHTML = '<p class="muted">正在检索…</p>';
        const d = await api('sources/search?q=' + encodeURIComponent(q));
        state.sourcesUi.lastQuery = q;
        renderSourceResults(d);
      }
    });
  }

  function renderSourceResults(d) {
    const el = $('src-results');
    if (!el) return;
    if (!d.items.length) {
      el.innerHTML = '<p class="muted">没有找到匹配条目。可换个关键词，或到「数据源」切换平台并检查测试连接结果。</p>';
      return;
    }
    el.innerHTML = '<p class="muted">来自 <b>' + esc(d.source.id) + '</b>，共 ' + d.items.length + ' 条。封面为外链 URL，不会下载到本机。</p>' +
      '<div class="source-results">' + d.items.map((it) => {
        const cover = safeUrl(it.coverUrl);
        return '<div class="source-result">' +
          '<div class="source-cover">' +
          (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span>' + esc(String(it.title).slice(0, 2)) + '</span>') +
          '</div><div class="source-info"><h4>' + esc(it.title) + '</h4>' +
          '<p class="muted">' + esc(it.year || '年份未知') +
          (it.originalTitle ? ' · ' + esc(it.originalTitle) : '') +
          (it.rating ? ' · 评分 ' + esc(it.rating) : '') + '</p>' +
          '<p class="source-summary">' + esc(String(it.synopsis || '点「补全并添加」拉取完整简介与主创').slice(0, 90)) + '</p></div>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="source-import" data-id="' + esc(it.externalId) + '">补全并添加</button>' +
          '</div>';
      }).join('') + '</div>';
    el.querySelectorAll('img').forEach((img) => {
      img.addEventListener('error', () => { img.style.display = 'none'; }, { once: true });
    });
  }

  /* ------------------------------------------------ 已有条目元数据批量刷新
   * 流程：plan（不发外部请求）→ 逐条调 items/:id/refresh → 服务端自动判定。
   * 只有返回 ambiguous 时才停下来弹候选给用户；其余条目静默完成。
   * 每条之间留 REFRESH_DELAY，连续 3 次失败自动中止，随时可点「中止」或关弹窗。
   */
  function refreshStats() {
    const s = refreshUi.stats;
    return '自动填充 ' + s.applied + ' · 批量采用 ' + s.autoAccepted +
      ' · 手动确认 ' + s.confirmed +
      ' · 无变化 ' + s.unchanged + ' · 跳过 ' + s.skipped + ' · 失败 ' + s.failed;
  }

  async function startRefresh(scope) {
    if (refreshUi && refreshUi.running) { toast('已有刷新任务在进行中', true); return; }
    if (scope === 'list' && !state.activeListId) { toast('请先选中一个片单', true); return; }
    const p = new URLSearchParams({ scope });
    if (scope === 'list') p.set('listId', state.activeListId);
    let plan;
    try { plan = await api('sources/refresh/plan?' + p.toString()); }
    catch (e) { toast(errText(e), true); return; }
    if (!plan.source || !plan.source.enabled || !plan.source.hasBaseUrl) {
      toast('当前数据源未启用或未填接入地址，请先到「数据源」配置', true); return;
    }
    if (!plan.items.length) { toast('没有可刷新的条目（需具备编辑权限）', true); return; }
    refreshUi = {
      running: true, busy: false, scope, queue: plan.items, index: 0,
      stats: { applied: 0, autoAccepted: 0, confirmed: 0, unchanged: 0, skipped: 0, failed: 0 },
      errors: [], log: [], pending: null, current: null, retryQ: '',
      autoAccept: false,
      consecutiveFailures: 0, aborted: '', source: plan.source, truncated: plan.truncated
    };
    openDialog({
      title: scope === 'all' ? '全局刷新元数据' : '刷新本片单元数据',
      wide: true,
      body: '<div id="refresh-root"></div>',
      extra: '<button type="button" class="btn" data-action="refresh-stop">中止</button>'
    });
    renderRefresh();
    processNext();
  }

  function renderRefresh() {
    const root = $('refresh-root');
    if (!root || !refreshUi) return;
    const ui = refreshUi;
    const done = Math.min(ui.index, ui.queue.length);
    const total = ui.queue.length;
    const left = Math.max(0, total - ui.index);
    const pct = total ? Math.round(done / total * 100) : 100;
    const pending = ui.pending;
    let html =
      '<p class="muted">仅使用当前启用的数据源 <b>' + esc(ui.source.id) + '</b>；' +
      '自动匹配成功的条目直接更新，只有不确定的条目才会请你确认。' +
      (ui.autoAccept
        ? ' <b>已开启「全部采用最佳候选」，剩余 ' + left + ' 条正在自动处理。</b>'
        : ' 采用或跳过后会继续处理下一条，目前还剩 ' + left + ' 条。') +
      (ui.truncated ? ' 条目数超过单次上限，已截断。' : '') + '</p>' +
      '<div class="refresh-progress"><div class="refresh-bar"><span style="width:' + pct + '%"></span></div>' +
      '<b>' + done + ' / ' + total + '</b></div>' +
      '<p class="refresh-stats">' + esc(refreshStats()) + '</p>' +
      (ui.aborted ? '<p class="refresh-aborted">' + esc(ui.aborted) + '</p>' : '');

    if (pending) {
      html += '<div class="refresh-pending"><h4>需要你确认：' + esc(pending.item.title) +
        (pending.item.year ? ' (' + esc(pending.item.year) + ')' : '') + '</h4>' +
        '<p class="refresh-reason">' + esc(pending.reason) + '</p>';
      if (pending.candidates.length) {
        html += '<div class="source-results">' + pending.candidates.map((c) => {
          const cover = safeUrl(c.coverUrl);
          return '<div class="source-result"><div class="source-cover">' +
            (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' :
              '<span>' + esc(String(c.title).slice(0, 2)) + '</span>') +
            '</div><div class="source-info"><h4>' + esc(c.title) + '</h4>' +
            '<p class="muted">' + esc(c.year || '年份未知') +
            (c.originalTitle ? ' · ' + esc(c.originalTitle) : '') +
            (c.yearOk ? '' : ' · 年份不一致') + '</p></div>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="refresh-pick" data-id="' +
            esc(c.externalId) + '">采用</button></div>';
        }).join('') + '</div>';
      } else {
        html += '<p class="muted">没有可用候选，可以换个关键词重试。</p>';
      }
      html += '<div class="refresh-actions">' +
        '<input id="refresh-q" maxlength="80" placeholder="换个关键词重试">' +
        '<button type="button" class="btn btn-sm" data-action="refresh-retry">重新检索</button>' +
        '<button type="button" class="btn btn-sm" data-action="refresh-skip">跳过此条</button>' +
        '</div>';
      if (!ui.autoAccept) {
        html += '<div class="refresh-bulk">' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="refresh-accept-all">' +
          '全部采用最佳候选（剩余 ' + left + ' 条）</button>' +
          '<span class="muted">把剩余待确认条目按各自的最佳候选自动写入，不必逐条点。</span>' +
          '</div>';
      }
      html += '</div>';
    } else if (ui.current && ui.running) {
      html += '<p class="refresh-current">正在处理：' + esc(ui.current.title) +
        (ui.current.year ? ' (' + esc(ui.current.year) + ')' : '') + ' …</p>';
    }

    if (!ui.running) {
      html += '<div class="refresh-summary"><h4>刷新结束</h4><p>' + esc(refreshStats()) + '</p>' +
        (ui.errors.length ? '<ul>' + ui.errors.slice(-8).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
        '<p class="muted">已完成的写入会保留；未处理的条目未做任何改动。</p></div>';
    }
    if (ui.log.length) {
      html += '<div class="refresh-log">' + ui.log.slice(-6).map((x) => '<div>' + esc(x) + '</div>').join('') + '</div>';
    }
    root.innerHTML = html;
    root.querySelectorAll('img').forEach((img) => {
      img.addEventListener('error', () => { img.style.display = 'none'; }, { once: true });
    });
    const qInput = root.querySelector('#refresh-q');
    if (qInput) qInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); retryRefresh(); }
    });
    const stopBtn = document.querySelector('#dialog-root [data-action="refresh-stop"]');
    if (stopBtn) stopBtn.disabled = !ui.running;
  }

  function advanceRefresh() {
    if (!refreshUi) return;
    refreshUi.index++;
    refreshUi.current = null;
    refreshUi.pending = null;
    renderRefresh();
    setTimeout(() => { processNext(); }, REFRESH_DELAY);
  }

  async function processNext() {
    const ui = refreshUi;
    if (!ui || !ui.running || ui.busy) return;
    if (!$('refresh-root')) { ui.running = false; return; } // 弹窗被关闭 → 自然中止
    if (ui.index >= ui.queue.length) {
      ui.running = false; ui.current = null; ui.pending = null;
      renderRefresh();
      try { await refreshAll(); } catch { /* 写入已完成，界面重载失败不影响结果 */ }
      toast('刷新完成：' + refreshStats());
      return;
    }
    ui.busy = true;
    const it = ui.queue[ui.index];
    ui.current = it;
    renderRefresh();
    const body = ui.retryQ ? { q: ui.retryQ } : {};
    ui.retryQ = '';
    try {
      const d = await api('items/' + encodeURIComponent(it.id) + '/refresh', { method: 'POST', body });
      ui.consecutiveFailures = 0;
      if (d.status === 'applied') {
        if (d.changes && d.changes.length) {
          ui.stats.applied++;
          ui.log.push('✓ ' + it.title + '：更新 ' + d.changes.length + ' 个字段');
        } else {
          ui.stats.unchanged++;
          ui.log.push('– ' + it.title + '：元数据无变化');
        }
        advanceRefresh();
      } else if (ui.autoAccept) {
        // 「全部采用最佳候选」已开启：不再逐条弹窗，但仍由服务端重新检索并二次确认写入
        await autoAdopt(ui, it, d);
        advanceRefresh();
      } else {
        // 唯一需要用户介入的分支：不写入、不推进，等确认
        ui.pending = { item: it, q: d.q, reason: d.reason, candidates: d.candidates || [] };
        renderRefresh();
      }
    } catch (e) {
      const why = errText(e);
      ui.stats.failed++;
      ui.errors.push(it.title + '：' + why);
      ui.log.push('✗ ' + it.title + '：' + why);
      ui.consecutiveFailures++;
      if (ui.consecutiveFailures >= 3) {
        ui.aborted = '连续 3 次请求失败（数据源不可用或触发限流），已自动中止。请到「数据源」测试连接后再试。';
        ui.running = false; ui.current = null; ui.pending = null;
        renderRefresh();
      } else advanceRefresh();
    } finally { ui.busy = false; }
  }

  /** 把一次已选定的候选写回条目。只负责写入与统计，不推进队列，便于手动 / 批量复用。 */
  async function writeConfirmed(ui, item, q, candidate, bucket, note) {
    try {
      const d = await api('items/' + encodeURIComponent(item.id) + '/refresh', {
        method: 'POST', body: { q, externalId: candidate.externalId }
      });
      if (d.status === 'applied') {
        ui.stats[bucket]++;
        ui.log.push('✓ ' + item.title + '：' + note);
        return true;
      }
      ui.stats.failed++;
      ui.errors.push(item.title + '：确认后仍未写入');
      return false;
    } catch (e) {
      ui.stats.failed++;
      ui.errors.push(item.title + '：' + errText(e));
      ui.log.push('✗ ' + item.title + '：' + errText(e));
      return false;
    }
  }

  /** 批量模式下处理一条 ambiguous：采用评分最高的候选；无候选则跳过，不阻塞后续条目。 */
  async function autoAdopt(ui, it, d) {
    const best = (d.candidates || [])[0];
    if (!best || !best.externalId) {
      ui.stats.skipped++;
      ui.log.push('– ' + it.title + '：无可用候选，自动跳过');
      return;
    }
    const ok = await writeConfirmed(ui, it, d.q, best, 'autoAccepted',
      '自动采用最佳候选「' + best.title + '」');
    if (ok) ui.consecutiveFailures = 0;
  }

  async function confirmRefresh(externalId) {
    const ui = refreshUi;
    if (!ui || !ui.pending || ui.busy) return;
    ui.busy = true;
    const p = ui.pending;
    try {
      await writeConfirmed(ui, p.item, p.q, { externalId }, 'confirmed', '按你选中的候选更新');
      ui.consecutiveFailures = 0;
    } finally { ui.busy = false; }
    advanceRefresh();
  }

  /** 一键把剩余待确认条目按各自最佳候选自动采用，避免逐条点 N 次。 */
  async function acceptAllRefresh() {
    const ui = refreshUi;
    if (!ui || !ui.running || ui.autoAccept) return;
    ui.autoAccept = true;
    const left = Math.max(0, ui.queue.length - ui.index);
    ui.log.push('▶ 已开启「全部采用最佳候选」，自动处理剩余 ' + left + ' 条');
    renderRefresh();
    if (ui.busy) return; // 当前请求仍在进行，下一条会读到 autoAccept 标志
    if (!ui.pending) { processNext(); return; }
    const p = ui.pending;
    ui.busy = true;
    try {
      const best = (p.candidates || [])[0];
      if (best && best.externalId) {
        await writeConfirmed(ui, p.item, p.q, best, 'autoAccepted',
          '自动采用最佳候选「' + best.title + '」');
        ui.consecutiveFailures = 0;
      } else {
        ui.stats.skipped++;
        ui.log.push('– ' + p.item.title + '：无可用候选，自动跳过');
      }
    } finally { ui.busy = false; }
    advanceRefresh();
  }

  function skipRefresh() {
    const ui = refreshUi;
    if (!ui || !ui.pending || ui.busy) return;
    ui.stats.skipped++;
    ui.log.push('– ' + ui.pending.item.title + '：已跳过');
    advanceRefresh();
  }

  function retryRefresh() {
    const ui = refreshUi;
    if (!ui || !ui.pending || ui.busy) return;
    const el = $('refresh-q');
    const q = String((el && el.value) || '').trim();
    if (!q) { toast('请输入新的关键词', true); return; }
    ui.log.push('↻ ' + ui.pending.item.title + '：改用关键词「' + q + '」重新检索');
    ui.pending = null;
    ui.retryQ = q;
    processNext();
  }

  /* ------------------------------------------------------------ 事件委托 */
  /* 封面用 role="button" 的 div 承载点击（内部还要放浮层与按钮，不能嵌原生 button），
   * 原生不响应键盘，这里补 Enter / Space；只处理焦点正好在封面本身的情况，
   * 浮层里的原生按钮仍由浏览器自己触发 click，避免重复执行。 */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target && e.target.closest && e.target.closest('[data-action][role="button"]');
    if (!el || e.target !== el) return;
    e.preventDefault();
    el.click();
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    const id = el.dataset.id;
    try {
      switch (a) {
        case 'theme-toggle': toggleTheme(); break;
        case 'dialog-close': {
          if (refreshUi && refreshUi.running) {
            refreshUi.running = false;
            const left = Math.max(0, refreshUi.queue.length - refreshUi.index);
            if (left > 0) toast('刷新已中止，还有 ' + left + ' 条未处理', true);
          }
          const r = $('dialog-root'); r.innerHTML = ''; break;
        }
        case 'about': showAbout(); break;
        case 'sources': await showSources(); break;
        case 'source-search': showSourceSearch(); break;
        case 'refresh-all': await startRefresh('all'); break;
        case 'refresh-list': await startRefresh('list'); break;
        case 'refresh-stop': {
          if (refreshUi && refreshUi.running) {
            refreshUi.running = false; refreshUi.pending = null; refreshUi.current = null;
            refreshUi.aborted = '已由你中止。';
            renderRefresh();
          }
          break;
        }
        case 'refresh-pick': await confirmRefresh(id); break;
        case 'refresh-accept-all': await acceptAllRefresh(); break;
        case 'refresh-skip': skipRefresh(); break;
        case 'refresh-retry': retryRefresh(); break;
        case 'source-test': {
          const ui = state.sourcesUi;
          if (!ui || !ui.cfg) break;
          // 先把当前表单保存下来，确保「测试连接」验的是用户刚填的地址与密钥
          const fd = new FormData($('dlg-form'));
          await api('sources/' + encodeURIComponent(ui.id), {
            method: 'PUT', body: sourceFormBody(fd, sourceCfg(ui.cfg, ui.id))
          });
          const d = await api('sources/' + encodeURIComponent(ui.id) + '/test', { method: 'POST', body: {} });
          toast(d.result.ok ? '连接成功：' + (d.result.sample || '接口可达') : '连接失败：' + d.result.message, !d.result.ok);
          await showSources(ui.id);
          break;
        }
        case 'source-activate': {
          const ui = state.sourcesUi;
          if (!ui) break;
          await api('sources/active', { method: 'POST', body: { id: ui.id } });
          toast('已切换当前检索源'); await showSources(ui.id); break;
        }
        case 'source-toggle': {
          const ui = state.sourcesUi;
          if (!ui || !ui.cfg) break;
          const s = sourceCfg(ui.cfg, ui.id);
          await api('sources/' + encodeURIComponent(ui.id), { method: 'PUT', body: { enabled: !s.enabled } });
          toast(s.enabled ? '数据源已停用' : '数据源已启用'); await showSources(ui.id); break;
        }
        case 'source-import': {
          const fd = new FormData($('dlg-form'));
          const listId = String(fd.get('listId') || '');
          const q = state.sourcesUi && state.sourcesUi.lastQuery;
          if (!q || !listId) throw new Error('检索信息已失效，请重新检索');
          const d = await api('sources/import', { method: 'POST', body: { q, listId, externalId: id } });
          $('dialog-root').innerHTML = '';
          toast(d.warning ? '已添加（' + d.warning + '）' : '已从数据源补全并添加');
          await refreshAll();
          break;
        }
        case 'logout':
          await api('auth/logout', { method: 'POST', body: {} });
          localStorage.removeItem(TOKEN_KEY); state.token = ''; await boot(); break;
        case 'password':
          openDialog({
            title: '修改密码', submitText: '修改',
            body: '<label>原密码</label><input name="old_password" type="password" required>' +
              '<label>新密码（≥8 位）</label><input name="new_password" type="password" required minlength="8">' + dialogErr(),
            onSubmit: async (fd, close) => {
              await api('auth/password', { method: 'POST', body: {
                old_password: String(fd.get('old_password') || ''), new_password: String(fd.get('new_password') || '')
              } });
              close(); localStorage.removeItem(TOKEN_KEY); state.token = '';
              toast('密码已修改，请重新登录'); await boot();
            }
          }); break;
        case 'members': showMembers(); break;
        case 'member-role':
          await api('members/' + encodeURIComponent(id), {
            method: 'PATCH', body: { role: el.dataset.role === 'admin' ? 'member' : 'admin' }
          });
          $('dialog-root').innerHTML = ''; toast('角色已更新'); await showMembers(); break;
        case 'member-toggle':
          await api('members/' + encodeURIComponent(id), {
            method: 'PATCH', body: { disabled: el.dataset.disabled !== '1' }
          });
          $('dialog-root').innerHTML = ''; toast('状态已更新'); await showMembers(); break;

        case 'list-all': state.activeListId = ''; state.page = 1; await loadItems(); renderLists(); break;
        case 'list-select': state.activeListId = id; state.page = 1; await loadItems(); renderLists(); break;
        case 'list-new':
          openDialog({
            title: '新建片单', submitText: '创建', body: listForm(null),
            onSubmit: async (fd, close) => {
              const d = await api('lists', { method: 'POST', body: {
                title: String(fd.get('title') || '').trim(),
                description: String(fd.get('description') || ''),
                visibility: String(fd.get('visibility') || 'shared')
              } });
              close(); state.activeListId = d.list.id; state.page = 1;
              toast('片单已创建'); await refreshAll();
            }
          }); break;
        case 'list-edit': {
          const l = state.lists.find((x) => x.id === id);
          openDialog({
            title: '编辑片单', submitText: '保存', body: listForm(l),
            extra: '<button type="button" class="btn btn-danger" data-action="list-delete" data-id="' + esc(id) + '">删除片单</button>',
            onSubmit: async (fd, close) => {
              await api('lists/' + encodeURIComponent(id), { method: 'PATCH', body: {
                title: String(fd.get('title') || '').trim(),
                description: String(fd.get('description') || ''),
                visibility: String(fd.get('visibility') || 'shared')
              } });
              close(); toast('片单已保存'); await refreshAll();
            }
          }); break;
        }
        case 'list-delete': {
          const l = state.lists.find((x) => x.id === id);
          if (!window.confirm('删除片单「' + (l ? l.title : id) + '」会同时删除其中所有条目及个人记录，且不可恢复。确定吗？')) break;
          await api('lists/' + encodeURIComponent(id), { method: 'DELETE' });
          $('dialog-root').innerHTML = '';
          if (state.activeListId === id) state.activeListId = '';
          toast('片单已删除'); await refreshAll(); break;
        }
        case 'list-collab': showCollaborators(id); break;
        case 'collab-remove':
          await api('lists/' + encodeURIComponent(el.dataset.list) + '/collaborators/' + encodeURIComponent(el.dataset.member), { method: 'DELETE' });
          $('dialog-root').innerHTML = ''; toast('已移除协作者'); await showCollaborators(el.dataset.list); break;

        case 'item-new':
          if (!state.lists.length) { toast('请先创建一个片单', true); break; }
          openDialog({
            title: '添加影视条目', wide: true, submitText: '创建', body: itemForm(null),
            onSubmit: async (fd, close) => {
              await api('items', { method: 'POST', body: parseItemForm(fd, false) });
              close(); toast('条目已添加'); await refreshAll();
            }
          }); break;
        case 'item-edit': {
          const d0 = await api('items/' + encodeURIComponent(id));
          openDialog({
            title: '编辑影视条目', wide: true, submitText: '保存', body: itemForm(d0.item),
            onSubmit: async (fd, close) => {
              await api('items/' + encodeURIComponent(id), { method: 'PATCH', body: parseItemForm(fd, true) });
              close(); toast('条目已保存'); await refreshAll();
            }
          }); break;
        }
        case 'item-delete': {
          const d0 = await api('items/' + encodeURIComponent(id));
          if (!window.confirm('删除条目「' + d0.item.title + '」及其所有成员的个人记录，且不可恢复。确定吗？')) break;
          await api('items/' + encodeURIComponent(id), { method: 'DELETE' });
          toast('条目已删除'); await refreshAll(); break;
        }
        case 'item-detail': showItemDetail(id); break;
        case 'item-my': showMyDialog(id); break;
        case 'my-clear':
          await api('items/' + encodeURIComponent(id) + '/my', { method: 'DELETE' });
          $('dialog-root').innerHTML = ''; toast('已清除我的记录'); await loadItems(); break;

        case 'filter-reset':
          state.filters = { q: '', type: '', tag: '', status: '', yearFrom: '', yearTo: '', sort: 'created_at', order: 'desc' };
          $('f-q').value = ''; $('f-type').value = ''; $('f-tag').value = '';
          $('f-status').value = ''; $('f-year-from').value = ''; $('f-year-to').value = '';
          $('f-sort').value = 'created_at'; $('f-order').value = 'desc';
          state.page = 1; await loadItems(); break;
        case 'page-prev': if (state.page > 1) { state.page--; await loadItems(); } break;
        case 'page-next': state.page++; await loadItems(); break;
        default: break;
      }
    } catch (err) { toast(errText(err), true); }
  });

  /* 筛选控件 → 状态 */
  ['f-q', 'f-type', 'f-tag', 'f-status', 'f-year-from', 'f-year-to', 'f-sort', 'f-order'].forEach((domId) => {
    const key = { 'f-q': 'q', 'f-type': 'type', 'f-tag': 'tag', 'f-status': 'status',
      'f-year-from': 'yearFrom', 'f-year-to': 'yearTo', 'f-sort': 'sort', 'f-order': 'order' }[domId];
    const el = $(domId);
    const ev = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      state.filters[key] = el.value;
      state.page = 1;
      loadItems().catch((e) => toast(errText(e), true));
    });
  });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').textContent = '';
    try {
      const d = await api('auth/login', { method: 'POST', body: {
        username: $('login-username').value.trim(), password: $('login-password').value
      } });
      localStorage.setItem(TOKEN_KEY, d.token);
      $('login-password').value = '';
      await boot();
    } catch (err) { $('login-error').textContent = errText(err); }
  });

  hydrateIcons();
  applyTheme(preferredTheme(), false);
  boot();
})();
