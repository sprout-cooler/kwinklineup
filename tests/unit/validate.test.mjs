'use strict';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const V = require('../../kwinklineup/app/server/validate.js');

const validItem = () => ({
  title: '测试影片', original_title: 'Test Film', type: 'movie', year: 2014,
  director: '某导演', cast: ['甲', '乙'], synopsis: '一段简介',
  cover_url: 'https://example.org/poster.jpg', region: '中国',
  tags: ['科幻', '高分'],
  reference_links: [{ label: '资料', url: 'https://www.imdb.com/find?q=Test' }]
});

test('条目：合法完整输入通过校验', () => {
  const r = V.validateItem(validItem());
  assert.equal(r.ok, true);
  assert.equal(r.value.title, '测试影片');
  assert.equal(r.value.year, 2014);
  assert.equal(r.value.tags.length, 2);
  assert.equal(r.value.reference_links.length, 1);
});

test('条目：缺标题 / 非法类型 / 越界年份 一次性返回字段错误', () => {
  const bad = { ...validItem(), title: '   ', type: 'cartoon', year: 1700 };
  const r = V.validateItem(bad);
  assert.equal(r.ok, false);
  const names = r.fields.map((f) => f.field);
  assert.ok(names.includes('title'));
  assert.ok(names.includes('type'));
  assert.ok(names.includes('year'));
});

test('条目：拒绝 javascript: / data: / 协议相对 URL，放行 https 与站内相对路径', () => {
  for (const u of ['javascript:alert(1)', 'data:text/html,<b>x</b>', '//evil.example/p.png']) {
    const r = V.validateItem({ ...validItem(), cover_url: u });
    assert.equal(r.ok, false, `${u} 应被拒绝`);
    assert.ok(r.fields.some((f) => f.field === 'cover_url'));
  }
  assert.equal(V.validateItem({ ...validItem(), cover_url: '/assets/p.png' }).ok, true);
  assert.equal(V.validateItem({ ...validItem(), cover_url: 'https://a.example/p.png' }).ok, true);
  assert.equal(V.safeUrl('javascript:alert(1)', true), false);
  assert.equal(V.safeUrl('//evil.example/x', true), false);
});

test('条目：标签去重、去空、超量与超长校验', () => {
  const r = V.validateItem({ ...validItem(), tags: ['科幻', '科幻', ' ', '高分'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.tags, ['科幻', '高分']);
  const many = V.validateItem({ ...validItem(), tags: Array.from({ length: 21 }, (_, i) => 't' + i) });
  assert.equal(many.ok, false);
  assert.ok(many.fields.some((f) => f.field === 'tags'));
});

test('条目：资料链接只允许 http(s)，相对路径被拒绝', () => {
  const bad = V.validateItem({ ...validItem(), reference_links: [{ label: '站内', url: '/wiki/x' }] });
  assert.equal(bad.ok, false);
  assert.ok(bad.fields.some((f) => f.field === 'reference_links[0].url'));
  const good = V.validateItem({ ...validItem(), reference_links: [
    { label: '维基', url: 'https://zh.wikipedia.org/wiki/X' }
  ] });
  assert.equal(good.ok, true);
  assert.equal(good.value.reference_links.length, 1);
});

test('条目：partial 只校验传入字段', () => {
  assert.equal(V.validateItem({ synopsis: '改简介' }, { partial: true }).ok, true);
  assert.equal(V.validateItem({}, { partial: false }).ok, false);
});

test('个人记录：状态枚举与评分 1–10 边界', () => {
  assert.equal(V.validatePersonal({ status: 'want', rating: '', review: '' }).ok, true);
  assert.equal(V.validatePersonal({ status: 'watched', rating: 10, review: '很好' }).ok, true);
  const r = V.validatePersonal({ status: 'watching', rating: 11, review: 'x'.repeat(2001) });
  assert.equal(r.ok, false);
  assert.equal(r.fields.length, 3);
});

test('查询参数：默认值与非法枚举', () => {
  const d = V.validateQuery(new URLSearchParams(''));
  assert.equal(d.ok, true);
  assert.equal(d.value.page, 1);
  assert.equal(d.value.pageSize, 20);
  assert.equal(d.value.sort, 'created_at');
  const bad = V.validateQuery(new URLSearchParams('sort=nope&order=sideways&status=done&page=0'));
  assert.equal(bad.ok, false);
  assert.ok(['sort', 'order', 'status', 'page'].every((f) => bad.fields.some((x) => x.field === f)));
  const good = V.validateQuery(new URLSearchParams('type=movie,series&yearFrom=1990&yearTo=2020&tag=科幻&status=none&page=2&pageSize=5'));
  assert.equal(good.ok, true);
  assert.deepEqual(good.value.types, ['movie', 'series']);
  assert.equal(good.value.yearFrom, 1990);
  assert.equal(good.value.status, 'none');
  assert.equal(good.value.pageSize, 5);
});

test('片单 / 成员 / 协作者：枚举与用户名格式', () => {
  assert.equal(V.validateList({ title: '片单', visibility: 'shared' }).ok, true);
  assert.equal(V.validateList({ title: '片单', visibility: 'public' }).ok, false);
  assert.equal(V.validateMember({ username: 'ok_user', display_name: '甲', password: '12345678', role: 'member' }).ok, true);
  assert.equal(V.validateMember({ username: '中 文', display_name: '甲', password: '12345678', role: 'member' }).ok, false);
  assert.equal(V.validateCollaboratorRole({ role: 'editor' }).ok, true);
  assert.equal(V.validateCollaboratorRole({ role: 'owner' }).ok, false);
});

test('cleanText 去掉控制字符并统一换行', () => {
  assert.equal(V.cleanText('  a\u0000b\t c  '), 'ab  c');
  assert.equal(V.cleanText('a\r\nb', true), 'a\nb');
  assert.equal(V.cleanText('a\u0007b'), 'ab');
});
