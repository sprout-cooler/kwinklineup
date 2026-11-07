'use strict';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Store, DB_FILE } = require('../../kwinklineup/app/server/store.js');
const { hashPassword, verifyPassword } = require('../../kwinklineup/app/server/auth.js');

const tempDirs = [];
after(() => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); });
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lineup-store-'));
  tempDirs.push(d);
  return d;
}

test('示例数据完整覆盖 4 类需求：家庭/成员/片单/条目/个人记录', () => {
  const s = new Store({ dataDir: tmp() });
  assert.equal(s.data.families.length, 1);
  assert.equal(s.data.members.length, 4);
  assert.equal(s.data.lists.length, 3);
  assert.equal(s.data.items.length, 10);
  assert.equal(s.data.memberItems.length, 6);
  assert.equal(s.data.collaborators.length, 2);
  const types = new Set(s.data.items.map((i) => i.type));
  assert.deepEqual([...types].sort(), ['animation', 'documentary', 'movie', 'series'].sort());
  assert.ok(s.data.items.every((i) => i.title && i.synopsis && i.cover_url && i.reference_links.length >= 1));
  assert.ok(s.data.items.every((i) => /^https?:\/\//.test(i.cover_url)));
  assert.ok(s.data.items.every((i) => i.reference_links.every((r) => /^https?:\/\//.test(r.url))));
  assert.ok(s.data.items.some((i) => i.year >= 1994 && i.year <= 2019));
  assert.ok(s.data.memberItems.every((r) => r.member_id && r.created_at && r.updated_at));
});

test('SEED_DEMO=0 不生成演示账号与片单', () => {
  const s = new Store({ dataDir: tmp(), seedDemo: false });
  assert.equal(s.data.members.length, 0);
  assert.equal(s.data.items.length, 0);
  assert.equal(s.data.families.length, 1);
});

test('原子落盘：写后文件可解析且不残留 .tmp', () => {
  const dir = tmp();
  const s = new Store({ dataDir: dir });
  s.data.lists.push({ ...s.data.lists[0], id: 'lst-new', title: '新片单' });
  s.persist();
  const file = path.join(dir, DB_FILE);
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.existsSync(file + '.tmp'), false);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(parsed.lists.length, 4);
  assert.equal(new Store({ dataDir: dir }).data.lists.length, 4, '重开后数据仍在');
});

test('数据文件损坏时拒绝启动，绝不静默重置', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, DB_FILE), '{ broken', 'utf8');
  assert.throws(() => new Store({ dataDir: dir }), /拒绝启动/);
  assert.equal(fs.readFileSync(path.join(dir, DB_FILE), 'utf8'), '{ broken', '原文件不得被覆盖');
});

test('密码摘要：可校验、错误密码失败、不同盐值', () => {
  const a = hashPassword('lineup1234'), b = hashPassword('lineup1234');
  assert.notEqual(a, b);
  assert.equal(verifyPassword('lineup1234', a), true);
  assert.equal(verifyPassword('wrong', a), false);
  assert.equal(verifyPassword('lineup1234', 'garbage'), false);
});

test('网关自动开户幂等：首次管理员、密码为空、不重复建号', () => {
  const s = new Store({ dataDir: tmp() });
  const before = s.data.members.length;
  const m1 = s.ensureTrimMember({ uid: '1000', displayName: 'NAS 管理员', isAdmin: true });
  const m2 = s.ensureTrimMember({ uid: '1000', displayName: 'NAS 管理员', isAdmin: true });
  assert.equal(m1.id, m2.id);
  assert.equal(s.data.members.length, before + 1);
  assert.equal(m1.role, 'admin');
  assert.equal(m1.password_hash, null, '网关账号不可密码登录');
  const m3 = s.ensureTrimMember({ uid: '1001', displayName: '孩子', isAdmin: false });
  assert.equal(m3.role, 'member');
});

test('删除片单级联清理条目 / 协作关系 / 个人记录', () => {
  const s = new Store({ dataDir: tmp() });
  const before = s.data.items.length;
  const removed = s.removeItemsOfList('lst-nature');
  assert.equal(removed, 2);
  assert.equal(s.data.items.length, before - 2);
  assert.equal(s.data.lists.some((l) => l.id === 'lst-nature'), false);
  assert.equal(s.data.collaborators.some((c) => c.list_id === 'lst-nature'), false);
  assert.equal(s.data.memberItems.some((r) => r.item_id === 'itm-planet-earth'), false);
});
