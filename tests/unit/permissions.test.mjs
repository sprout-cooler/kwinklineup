'use strict';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Store } = require('../../kwinklineup/app/server/store.js');
const P = require('../../kwinklineup/app/server/permissions.js');

const tempDirs = [];
after(() => { for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true }); });

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lineup-perm-'));
  tempDirs.push(dir);
  const store = new Store({ dataDir: dir });
  const m = (u) => store.data.members.find((x) => x.username === u);
  const l = (id) => store.list(id);
  const i = (id) => store.item(id);
  return { dir, store, m, l, i };
}

test('私有片单对管理员也不可见；共享片单全家庭可见', () => {
  const { store, m, l } = fresh();
  const parent = m('parent'), mother = m('mother'), kid = m('kid'), guest = m('guest');
  assert.equal(P.canViewList(store, parent, l('lst-night')), false, '管理员不得穿透他人私有片单');
  assert.equal(P.canViewList(store, mother, l('lst-night')), true);
  for (const who of [parent, mother, kid, guest]) {
    assert.equal(P.canViewList(store, who, l('lst-weekend')), true);
  }
  assert.equal(P.visibleLists(store, parent).length, 2);
  assert.equal(P.visibleLists(store, mother).length, 3);
  assert.equal(P.visibleLists(store, kid).length, 2);
  assert.equal(P.visibleLists(store, guest).length, 2);
});

test('片单编辑 / 删除 / 协作者管理：仅 owner 与 admin', () => {
  const { store, m, l } = fresh();
  const parent = m('parent'), mother = m('mother'), kid = m('kid'), guest = m('guest');
  assert.equal(P.canEditList(store, parent, l('lst-weekend')), true);
  assert.equal(P.canEditList(store, kid, l('lst-weekend')), false);
  assert.equal(P.canEditList(store, guest, l('lst-weekend')), false);
  assert.equal(P.canManageCollaborators(store, mother, l('lst-nature')), false);
  assert.equal(P.canManageCollaborators(store, kid, l('lst-nature')), true);
  assert.equal(P.canManageMembers(parent), true);
  assert.equal(P.canManageMembers(mother), false);
});

test('条目新增：共享片单可协作，viewer 与私有片单普通成员被拒', () => {
  const { store, m, l } = fresh();
  const parent = m('parent'), mother = m('mother'), kid = m('kid'), guest = m('guest');
  assert.equal(P.canCreateItem(store, parent, l('lst-weekend')), true);
  assert.equal(P.canCreateItem(store, mother, l('lst-weekend')), true, '共享片单普通成员可新增');
  assert.equal(P.canCreateItem(store, kid, l('lst-weekend')), true, 'editor 可新增');
  assert.equal(P.canCreateItem(store, guest, l('lst-weekend')), false, 'viewer 只读');
  assert.equal(P.canCreateItem(store, guest, l('lst-night')), false, '他人私有片单不可见即不可写');
});

test('条目修改：普通成员只能改自己创建的；editor/admin/owner 可改任意', () => {
  const { store, m, l, i } = fresh();
  const parent = m('parent'), mother = m('mother'), kid = m('kid'), guest = m('guest');
  const byParent = i('itm-interstellar'), byKid = i('itm-your-name');
  const weekend = l('lst-weekend');
  assert.equal(P.canEditItem(store, kid, byParent, weekend), true, 'editor 可改他人条目');
  assert.equal(P.canEditItem(store, parent, byKid, weekend), true, 'owner 可改任意条目');
  assert.equal(P.canEditItem(store, mother, byParent, weekend), false, '普通成员不可改他人条目');
  assert.equal(P.canEditItem(store, guest, byParent, weekend), false, 'viewer 不可改');
  assert.equal(P.canEditItem(store, kid, byKid, weekend), true);
  assert.equal(P.canEditItem(store, mother, byParent, l('lst-night')), false, '不可见条目一律不可写');
});

test('个人记录严格按作者隔离', () => {
  const { store, m } = fresh();
  const parent = m('parent'), mother = m('mother');
  const record = store.data.memberItems.find((r) => r.member_id === 'mem-parent');
  assert.equal(P.ownsPersonal(record, parent), true);
  assert.equal(P.ownsPersonal(record, mother), false);
  assert.equal(P.ownsPersonal(null, parent), false);
});

test('跨家庭数据一律不可见', () => {
  const { store, m, l } = fresh();
  const outsider = { id: 'x', family_id: 'fam-other', role: 'admin' };
  assert.equal(P.canViewList(store, outsider, l('lst-weekend')), false);
  assert.equal(P.visibleLists(store, outsider).length, 0);
  assert.equal(P.collaboratorRole(store, l('lst-weekend'), outsider), null);
  fs.rmSync(store.dataDir, { recursive: true, force: true });
});
