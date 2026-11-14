'use strict';
/**
 * sources-config.js —— 外部元数据数据源配置（凭证与业务数据严格隔离）
 *
 * 安全约束（用户明确要求「敏感信息不硬编码」）：
 *   · 独立文件 DATA_DIR/metadata-sources.json，不进 lineup.json、不进前端、不进日志、
 *     不进 .fpk、不进 Git（.gitignore 已排除）。
 *   · 原子落盘 tmp → rename，尽力 0600；文件损坏时拒绝启动，绝不静默重置。
 *   · 对外视图只回显掩码；保存时若 token 等于掩码则保留原值，避免一次往返把密钥洗掉。
 *   · 所有外部请求由服务端代理发起，前端 CSP connect-src 'self' 也不会允许直连外部。
 */

const fs = require('node:fs');
const path = require('node:path');
const { cleanText, safeUrl, isPlainObject } = require('./validate');

const CONFIG_FILE = 'metadata-sources.json';
const AUTH_MODES = Object.freeze(['none', 'api_key', 'bearer']);
const PROTOCOLS = Object.freeze(['douban', 'wmdb', 'tmdb', 'tvmaze']);

/**
 * 内置数据源。默认接入地址为 2026-11-09 / 2026-11-14 本机实测可达端点。
 * 2026-11-14 复测：movie.douban.com 整域超时，检索主通道已切到 detailBaseUrl 的
 * rexxar 搜索端点，baseUrl 的 subject_suggest 仅作兼容镜像回退（详见 metadata-sources.js）。
 * 合规状态不作为筛选条件（用户明确要求），但 hint 里如实写明风险。
 */
const SOURCE_DEFS = Object.freeze([
  {
    id: 'douban', label: '豆瓣网页端接口', protocol: 'douban',
    baseUrl: 'https://movie.douban.com', detailBaseUrl: 'https://m.douban.com', imageBaseUrl: '',
    authMode: 'none',
    hint: '免费 · 免注册 · 中文电影/剧集/综艺/动画/纪录片全覆盖。检索走 m.douban.com 的 rexxar 搜索，详情同域；旧 subject_suggest 端点保留为兼容镜像回退。非公开承诺接口，可能改版或触发风控。'
  },
  {
    id: 'wmdb', label: 'WMDB 第三方镜像', protocol: 'wmdb',
    baseUrl: 'https://api.wmdb.tv', detailBaseUrl: '', imageBaseUrl: '', authMode: 'none',
    hint: '免费 · 免注册 · 中英双语元数据（含 IMDb / 豆瓣 ID、评分、时长、简介、海报）。第三方镜像稳定性无保证，且实测不返回导演/演员。'
  },
  {
    id: 'tmdb', label: 'TMDB', protocol: 'tmdb',
    baseUrl: 'https://api.tmdb.org/3', detailBaseUrl: '', imageBaseUrl: 'https://image.tmdb.org',
    authMode: 'api_key',
    hint: '免费但需自行申请 API Key。实测 api.themoviedb.org 超时、api.tmdb.org 可达（401=仅缺凭证）、image.tmdb.org 不通 → 图片地址建议填自建反代。个人非商用免费，商用需书面协议。'
  },
  {
    id: 'tvmaze', label: 'TVmaze', protocol: 'tvmaze',
    baseUrl: 'https://api.tvmaze.com', detailBaseUrl: '', imageBaseUrl: '', authMode: 'none',
    hint: '免费 · 免注册 · 欧美剧集为主，不覆盖电影与综艺；简介含 HTML，导入前会剥离。'
  },
  {
    id: 'custom', label: '自定义 / 兼容镜像', protocol: 'douban',
    baseUrl: '', detailBaseUrl: '', imageBaseUrl: '', authMode: 'none',
    hint: '填任意第三方爬虫镜像 / 反代地址，并选择它兼容的协议。协议决定请求路径与字段解析方式。'
  }
]);

const SOURCE_IDS = Object.freeze(SOURCE_DEFS.map((d) => d.id));

function defaultConfig() {
  return {
    schema: 1,
    active: 'douban',
    sources: SOURCE_DEFS.map((d) => ({
      id: d.id,
      protocol: d.protocol,
      enabled: true,
      baseUrl: d.baseUrl,
      detailBaseUrl: d.detailBaseUrl,
      imageBaseUrl: d.imageBaseUrl,
      authMode: d.authMode,
      token: '',
      timeoutMs: 8000,
      lastTest: null
    }))
  };
}

/** 掩码：只暴露首 2 与末 4 位；空值返回空串（前端据此显示「未设置」） */
function maskSecret(token) {
  const t = String(token || '');
  if (!t) return '';
  if (t.length <= 4) return '••••';
  return t.slice(0, 2) + '••••••' + t.slice(-4);
}

function isControlFree(s) {
  return !/[\u0000-\u001F\u007F]/.test(s);
}

/** 纯函数校验：可直接单测，不碰文件系统 */
function validateSourceInput(input, def) {
  const fields = [];
  const add = (field, message) => fields.push({ field, message });
  if (!isPlainObject(input)) return { ok: false, fields: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };

  const out = {};
  if (Object.prototype.hasOwnProperty.call(input, 'enabled')) {
    if (typeof input.enabled !== 'boolean') add('enabled', '必须是布尔值');
    else out.enabled = input.enabled;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'protocol')) {
    if (!PROTOCOLS.includes(input.protocol)) add('protocol', '只能是：' + PROTOCOLS.join(' / '));
    else out.protocol = input.protocol;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'authMode')) {
    if (!AUTH_MODES.includes(input.authMode)) add('authMode', '只能是：' + AUTH_MODES.join(' / '));
    else out.authMode = input.authMode;
  }

  const urlFields = [['baseUrl', true], ['detailBaseUrl', false], ['imageBaseUrl', false]];
  for (const [name, required] of urlFields) {
    if (!Object.prototype.hasOwnProperty.call(input, name)) continue;
    const raw = input[name];
    if (raw === '' || raw === null || raw === undefined) {
      if (required) add(name, '此项为必填');
      out[name] = '';
      continue;
    }
    if (typeof raw !== 'string') { add(name, '必须是字符串'); continue; }
    const s = cleanText(raw);
    if (s.length > 300) { add(name, '不能超过 300 个字符'); continue; }
    // 只允许 http(s)：挡掉 file: / data: / javascript: / 协议相对 URL（SSRF 最小面）
    if (!safeUrl(s, false)) { add(name, '只允许 http:// 或 https:// 开头的绝对地址'); continue; }
    out[name] = s.replace(/\/+$/, '');
  }

  if (Object.prototype.hasOwnProperty.call(input, 'token')) {
    const raw = input.token;
    if (typeof raw !== 'string') add('token', '必须是字符串');
    else if (raw.length > 512) add('token', '不能超过 512 个字符');
    else if (!isControlFree(raw)) add('token', '不能包含控制字符');
    else out.token = raw;
  }

  if (Object.prototype.hasOwnProperty.call(input, 'timeoutMs')) {
    const n = Number(input.timeoutMs);
    if (!Number.isInteger(n) || n < 1000 || n > 30000) add('timeoutMs', '必须是 1000–30000 之间的整数（毫秒）');
    else out.timeoutMs = n;
  }

  // 鉴权方式为非 none 时，若本次没有提供新 token，且当前配置也没有 token，则报错
  if (def && out.authMode && out.authMode !== 'none' &&
      !Object.prototype.hasOwnProperty.call(out, 'token') && !def.token) {
    add('token', '该鉴权方式需要填写密钥');
  }

  return fields.length ? { ok: false, fields } : { ok: true, value: out };
}

class SourcesConfig {
  constructor({ dataDir } = {}) {
    const dir = path.resolve(dataDir || process.cwd());
    this.file = path.join(dir, CONFIG_FILE);
    this.tmpFile = this.file + '.tmp';
    this.data = defaultConfig();
    this.load();
  }

  load() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (!fs.existsSync(this.file)) { this.persist(); return; }
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch (e) {
      throw new Error(`数据源配置文件损坏，已拒绝启动以免覆盖凭证：${this.file}（${e.message}）。请备份后人工修复。`);
    }
    if (!parsed || parsed.schema !== 1 || !Array.isArray(parsed.sources)) {
      throw new Error(`数据源配置文件格式不认识（schema=${parsed && parsed.schema}），已拒绝启动：${this.file}`);
    }
    const base = defaultConfig();
    // 升级兼容：缺哪个内置源就补哪个，绝不丢弃已保存的凭证
    for (const d of base.sources) {
      const saved = parsed.sources.find((s) => s && s.id === d.id);
      if (!saved) parsed.sources.push(d);
      else Object.assign(d, saved, { id: d.id });
    }
    parsed.sources = parsed.sources.filter((s) => s && SOURCE_IDS.includes(s.id));
    if (!SOURCE_IDS.includes(parsed.active)) parsed.active = 'douban';
    this.data = parsed;
  }

  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const payload = JSON.stringify(this.data, null, 2);
    fs.writeFileSync(this.tmpFile, payload, 'utf8');
    fs.renameSync(this.tmpFile, this.file);
    // Windows 对 chmod 支持有限，失败不影响功能；Linux/NAS 上生效为仅属主可读写
    try { fs.chmodSync(this.file, 0o600); } catch { /* ignore */ }
  }

  get(id) { return this.data.sources.find((s) => s.id === id) || null; }
  def(id) { return SOURCE_DEFS.find((d) => d.id === id) || null; }
  active() { return this.get(this.data.active); }

  /** 对外视图：定义信息 + 掩码，绝不含明文 token */
  publicView() {
    return {
      active: this.data.active,
      definitions: SOURCE_DEFS.map((d) => ({
        id: d.id, label: d.label, protocol: d.protocol, hint: d.hint,
        defaultBaseUrl: d.baseUrl, defaultDetailBaseUrl: d.detailBaseUrl,
        defaultImageBaseUrl: d.imageBaseUrl, defaultAuthMode: d.authMode
      })),
      protocols: [...PROTOCOLS], authModes: [...AUTH_MODES],
      sources: this.data.sources.map((s) => ({
        id: s.id, protocol: s.protocol, enabled: Boolean(s.enabled),
        baseUrl: s.baseUrl, detailBaseUrl: s.detailBaseUrl, imageBaseUrl: s.imageBaseUrl,
        authMode: s.authMode, timeoutMs: s.timeoutMs,
        hasToken: Boolean(s.token), tokenMask: maskSecret(s.token),
        lastTest: s.lastTest || null
      }))
    };
  }

  /** 返回含明文凭证的内部配置（仅服务端模块间传递，绝不序列化到响应） */
  internal(id) {
    const s = this.get(id);
    return s ? { ...s } : null;
  }

  update(id, input) {
    const cur = this.get(id);
    if (!cur) return { ok: false, fields: [{ field: 'id', message: '数据源不存在' }] };
    const r = validateSourceInput(input, cur);
    if (!r.ok) return r;
    const v = r.value;
    // 掩码回传 → 保留原凭证；显式空串 → 清空凭证
    if (Object.prototype.hasOwnProperty.call(v, 'token')) {
      if (v.token === maskSecret(cur.token)) delete v.token;
    }
    Object.assign(cur, v);
    this.persist();
    return { ok: true, value: cur };
  }

  setActive(id) {
    if (!this.get(id)) return false;
    this.data.active = id;
    this.persist();
    return true;
  }

  setLastTest(id, result) {
    const s = this.get(id);
    if (!s) return;
    s.lastTest = {
      ok: Boolean(result.ok),
      status: result.status === undefined ? null : result.status,
      message: String(result.message || '').slice(0, 300),
      sample: String(result.sample || '').slice(0, 120),
      elapsedMs: Number(result.elapsedMs) || 0,
      at: new Date().toISOString()
    };
    this.persist();
  }
}

module.exports = {
  SourcesConfig, CONFIG_FILE, SOURCE_DEFS, SOURCE_IDS, AUTH_MODES, PROTOCOLS,
  defaultConfig, maskSecret, validateSourceInput
};
