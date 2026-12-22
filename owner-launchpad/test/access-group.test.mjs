import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccessGroup, sentinel } from '../src/access-group.mjs';

const accountId = 'a'.repeat(32), groupId = '11111111-2222-3333-4444-555555555555';
const rule = email => ({ email: { email } });
function fake({ group = {}, emails = [], put = 'ok' } = {}) {
 const state = { id: groupId, uid: groupId, name: 'BSS members', created_at: '2026-12-22T21:40:11Z', updated_at: '2026-12-22T21:40:11Z', include: [sentinel, ...emails].map(rule), exclude: [], require: [], ...group };
 const calls = [];
 const fetch = async (url, init) => {
  calls.push({ url, ...init });
  if (init.method === 'PUT') {
   if (put === 'lost-before') throw new Error('network');
   if (put !== 'ignored') Object.assign(state, JSON.parse(init.body));
   if (put === 'lost-after') throw new Error('network');
  }
  return Response.json({ success: true, result: structuredClone(state) });
 };
 const api = createAccessGroup({ accountId, groupId, groupName: 'BSS members', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid', protectedEmails: ['admin@example.invalid'], fetch });
 return { api, state, puts: () => calls.filter(c => c.method === 'PUT'), calls };
}


test('writes the exact list once, keeps non-default status and reads it back', async () => {
 const f = fake();
 await f.api.replace([sentinel, 'a@example.invalid']);
 assert.deepEqual(JSON.parse(f.puts()[0].body), { name: 'BSS members', include: [rule(sentinel), rule('a@example.invalid')], exclude: [], require: [], is_default: false });
 assert.deepEqual(await f.api.members(), [sentinel, 'a@example.invalid']);
 assert.ok(f.calls.every(c => c.url.endsWith(`/accounts/${accountId}/access/groups/${groupId}`) && c.redirect === 'manual'));
});
test('never writes the Owner, a protected address or a malformed one', async () => {
 const f = fake();
 const bad = ['owner@example.invalid', 'admin@example.invalid', 'A@example.invalid', ' a@example.invalid', 'a@example.invalid ', 'a@localhost',
  '.a@example.invalid', 'a.@example.invalid', 'a..b@example.invalid', 'a@-example.invalid', 'a@example-.invalid', 'a@example..invalid',
  'a@example.1', `${'a'.repeat(65)}@example.invalid`, 'a@b@example.invalid', 'a\n@example.invalid', '', null, 7];
 for (const email of bad) {
  assert.equal(f.api.allowed(email), false, String(email));
  await assert.rejects(f.api.replace([sentinel, email]), { code: 'recipient', outcome: 'unchanged' });
 }
 await assert.rejects(f.api.replace(['a@example.invalid']), { code: 'recipient' });
 assert.equal(f.calls.length, 0);
});
test('refuses a missing, ambiguous or wider group shape', async () => {
 const good = rule(sentinel);
 for (const group of [
  { include: [good, { everyone: {} }] }, { include: [good, { email_domain: { domain: 'example.invalid' } }] },
  { include: [good, { email: { email: 'a@example.invalid', extra: 1 } }] }, { include: [good, { email: { email: 'a@example.invalid' }, everyone: {} }] },
  { include: [good, { email: 'a@example.invalid' }] }, { include: [good, rule('a..b@example.invalid')] }, { include: [good, null] },
  { exclude: [rule('a@example.invalid')] }, { require: [{ everyone: {} }] }, { exclude: undefined }, { require: undefined },
  { exclude: {} }, { is_default: null }, { is_default: true }, { is_default: 'false' }, { is_default: [] },
  { name: 'other' }, { id: 'other' }, { include: [rule('a@example.invalid')] }, { include: [good, rule('owner@example.invalid')] },
  { include: [good, good] },
 ]) {
  const f = fake({ group });
  await assert.rejects(f.api.members(), { outcome: 'unchanged' }, JSON.stringify(group));
 }
});
test('confirms by readback and never retries a write', async () => {
 await fake({ put: 'lost-after' }).api.replace([sentinel, 'a@example.invalid']);
 for (const [put, code] of [['lost-before', 'write-failed'], ['ignored', 'readback-mismatch']]) {
  const f = fake({ put });
  await assert.rejects(f.api.replace([sentinel, 'a@example.invalid']), { code, outcome: 'unknown' });
  assert.equal(f.puts().length, 1);
 }
});
test('rejects incomplete configuration', () => {
 const base = { accountId, groupId, groupName: 'x', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid' };
 for (const bad of [{ token: '' }, { ownerEmail: 'Owner@example.invalid' }, { protectedEmails: ['x'] }, { groupId: '-'.repeat(36) }])
  assert.throws(() => createAccessGroup({ ...base, ...bad }), { code: 'configuration' });
});

test('accepts the answer Cloudflare really gives, and an explicit false', async () => {
 // Recorded from the live API on 2026-12-22: an ordinary group has no is_default field.
 const live = { id: groupId, name: 'BSS members', uid: groupId, include: [{ email: { email: 'nobody@bss-access.invalid' } }], require: [], exclude: [], created_at: '2026-12-22T21:40:11Z', updated_at: '2026-12-22T21:40:11Z' };
 for (const result of [live, { ...live, is_default: false }]) {
  const group = createAccessGroup({ accountId, groupId, groupName: 'BSS members', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid', fetch: async () => Response.json({ success: true, errors: [], messages: [], result }) });
  assert.deepEqual(await group.members(), [sentinel]);
 }
});
