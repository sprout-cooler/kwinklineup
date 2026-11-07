'use strict';
/**
 * permissions.js —— 纯函数权限层（DESIGN.md §3 权限矩阵的可执行版本）
 *
 * 所有函数都只读 store.data，不修改、不做 I/O → 可独立单测。
 * 约定：越权「读」在 API 层返回 404（不泄露资源是否存在），越权「写」返回 403。
 */

function isAdmin(member) { return Boolean(member) && member.role === 'admin'; }

function collaboratorRole(store, list, member) {
  if (!list || !member) return null;
  if (list.owner_id === member.id) return 'owner';
  const c = store.data.collaborators.find(
    (x) => x.list_id === list.id && x.member_id === member.id
  );
  return c ? c.role : null;
}

/** 私有片单：owner + 被邀请的 viewer/editor 可见；共享片单：全家庭可见。管理员不穿透他人私有片单。 */
function canViewList(store, member, list) {
  if (!member || !list || list.family_id !== member.family_id) return false;
  if (list.owner_id === member.id) return true;
  if (list.visibility === 'shared') return true;
  return collaboratorRole(store, list, member) !== null;
}

function visibleLists(store, member) {
  if (!member) return [];
  return store.data.lists.filter((l) => canViewList(store, member, l));
}

function canEditList(store, member, list) {
  return canViewList(store, member, list) && (isAdmin(member) || list.owner_id === member.id);
}
const canDeleteList = canEditList;
const canManageCollaborators = canEditList;

/**
 * 新增条目：共享片单允许任何家庭成员添加（协作）；
 * 私有片单只有 owner / admin / 被授权的 editor 能加。viewer 一律只读。
 */
function canCreateItem(store, member, list) {
  if (!canViewList(store, member, list)) return false;
  const role = collaboratorRole(store, list, member);
  if (isAdmin(member) || role === 'owner' || role === 'editor') return true;
  if (role === 'viewer') return false;
  return list.visibility === 'shared';
}

/**
 * 改/删条目：owner / admin / editor 可改任意条目；普通成员只能改自己创建的条目。
 * ⚠️ 片单归属一律从 item.list_id 推导，不信任调用方传入的 list —— 传错片单会
 *    把「私有片单 owner」的角色误套到别的片单条目上，造成越权（单测已覆盖）。
 */
function canEditItem(store, member, item, list) {
  const actual = list && list.id === item.list_id ? list : store.list(item.list_id);
  if (!actual || !canViewList(store, member, actual)) return false;
  const role = collaboratorRole(store, actual, member);
  if (isAdmin(member) || role === 'owner' || role === 'editor') return true;
  if (role === 'viewer') return false;
  return item.created_by === member.id;
}
const canDeleteItem = canEditItem;

function canManageMembers(member) { return isAdmin(member); }

/** 个人记录严格私有：只有作者本人能读写 */
function ownsPersonal(record, member) {
  return Boolean(record) && Boolean(member) && record.member_id === member.id;
}

module.exports = {
  isAdmin, collaboratorRole, canViewList, visibleLists,
  canEditList, canDeleteList, canManageCollaborators,
  canCreateItem, canEditItem, canDeleteItem,
  canManageMembers, ownsPersonal
};
