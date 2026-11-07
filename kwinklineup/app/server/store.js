'use strict';
/**
 * store.js —— 单进程内存数据 + 原子落盘 JSON（零原生依赖）
 *
 * 写入路径：lineup.json.tmp → fs.renameSync → lineup.json。
 * 单进程事件循环串行化所有写，不存在并发覆盖；rename 保证不会写出半截文件。
 * ⚠️ 数据文件损坏时**拒绝启动**，绝不静默重置（会丢用户全部片单）。
 */

const fs = require('node:fs');
const path = require('node:path');
const { createSeed } = require('./seed');
const { hashPassword, newId } = require('./auth');
const { cleanText } = require('./validate');

const DB_FILE = 'lineup.json';
const EMPTY = () => ({
  schema: 1, families: [], members: [], sessions: [], lists: [],
  collaborators: [], items: [], memberItems: []
});

class Store {
  constructor({ dataDir, seedDemo = true } = {}) {
    this.dataDir = path.resolve(dataDir || process.cwd());
    this.file = path.join(this.dataDir, DB_FILE);
    this.tmpFile = path.join(this.dataDir, `${DB_FILE}.tmp`);
    this.seedDemo = seedDemo;
    this.data = EMPTY();
    this.load();
  }

  load() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (fs.existsSync(this.file)) {
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
      catch (e) {
        throw new Error(`数据文件损坏，已拒绝启动以免覆盖用户数据：${this.file}（${e.message}）。请先备份并人工修复。`);
      }
      if (!parsed || parsed.schema !== 1 || !Array.isArray(parsed.members)) {
        throw new Error(`数据文件格式不认识（schema=${parsed && parsed.schema}），已拒绝启动：${this.file}`);
      }
      this.data = Object.assign(EMPTY(), parsed);
      this.pruneExpiredSessions();
    } else {
      this.data = this.seedDemo ? createSeed(hashPassword) : {
        ...EMPTY(),
        families: [{ id: 'fam-default', name: '我的家庭', created_at: new Date().toISOString() }]
      };
      this.persist();
    }
  }

  persist() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const payload = JSON.stringify(this.data, null, 2);
    fs.writeFileSync(this.tmpFile, payload, 'utf8');
    fs.renameSync(this.tmpFile, this.file);
  }

  now() { return new Date().toISOString(); }

  familyOf(memberId) {
    const m = this.data.members.find((x) => x.id === memberId);
    return m ? this.data.families.find((f) => f.id === m.family_id) || null : null;
  }

  member(memberId) { return this.data.members.find((x) => x.id === memberId) || null; }
  list(listId) { return this.data.lists.find((x) => x.id === listId) || null; }
  item(itemId) { return this.data.items.find((x) => x.id === itemId) || null; }

  findSession(tokenHash) {
    const now = Date.now();
    const s = this.data.sessions.find((x) => x.token_hash === tokenHash && Date.parse(x.expires_at) > now);
    if (!s) return null;
    const m = this.member(s.member_id);
    return m && !m.disabled ? m : null;
  }

  pruneExpiredSessions() {
    const now = Date.now();
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => Date.parse(s.expires_at) > now);
    if (this.data.sessions.length !== before) this.persist();
  }

  destroySession(tokenHash) {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => s.token_hash !== tokenHash);
    if (this.data.sessions.length !== before) this.persist();
  }

  destroySessionsOf(memberId) {
    this.data.sessions = this.data.sessions.filter((s) => s.member_id !== memberId);
    this.persist();
  }

  /**
   * fnOS 网关身份 → 家庭成员（幂等，可重复执行）。
   * 第一个通过网关进来的用户若家里还没有管理员，自动成为管理员，避免锁死管理功能。
   */
  ensureTrimMember({ uid, displayName, isAdmin }) {
    let m = this.data.members.find((x) => x.trim_uid === uid);
    const family = this.data.families[0];
    if (!family) return null;
    if (!m) {
      const hasAdmin = this.data.members.some((x) => x.role === 'admin' && !x.disabled);
      let username = cleanText(`fnos-${uid}`).slice(0, 32);
      if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) username = `fnos-${uid.replace(/[^A-Za-z0-9]/g, '').slice(0, 20) || 'user'}`;
      let suffix = 1;
      while (this.data.members.some((x) => x.username === username)) username = `fnos-${uid}-${suffix++}`.slice(0, 32);
      m = {
        id: newId('mem'), family_id: family.id, username,
        display_name: cleanText(displayName).slice(0, 40) || username,
        password_hash: null,               // 网关用户不可密码登录
        role: (isAdmin || !hasAdmin) ? 'admin' : 'member',
        trim_uid: uid, disabled: false, created_at: this.now()
      };
      this.data.members.push(m);
      this.persist();
    } else {
      let changed = false;
      const name = cleanText(displayName).slice(0, 40);
      if (name && name !== m.display_name) { m.display_name = name; changed = true; }
      if (isAdmin && m.role !== 'admin') { m.role = 'admin'; changed = true; }
      if (changed) this.persist();
    }
    return m;
  }

  /** 删除条目时级联清理个人记录，避免孤儿数据 */
  removeItemsOfList(listId) {
    const ids = new Set(this.data.items.filter((i) => i.list_id === listId).map((i) => i.id));
    this.data.items = this.data.items.filter((i) => !ids.has(i.id));
    this.data.memberItems = this.data.memberItems.filter((r) => !ids.has(r.item_id));
    this.data.collaborators = this.data.collaborators.filter((c) => c.list_id !== listId);
    this.data.lists = this.data.lists.filter((l) => l.id !== listId);
    return ids.size;
  }

  removeItem(itemId) {
    this.data.items = this.data.items.filter((i) => i.id !== itemId);
    this.data.memberItems = this.data.memberItems.filter((r) => r.item_id !== itemId);
  }
}

module.exports = { Store, DB_FILE, EMPTY };
