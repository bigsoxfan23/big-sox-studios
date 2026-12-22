import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccessGroup, sentinel } from '../src/access-group.mjs';

const accountId = 'a'.repeat(32), groupId = '11111111-2222-3333-4444-555555555555';
const rule = email => ({ email: { email } });
function fake({ group = {}, emails = [], put = 'ok' } = {}) {
 const state = { id: groupId, name: 'BSS members', include: [sentinel, ...emails].map(rule), exclude: [], require: [], ...group };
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
 const api = createAccessGroup({ accountId, groupId, groupName: 'BSS members', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid', fetch });
 return { api, state, puts: () => calls.filter(c => c.method === 'PUT'), calls };
}
const emails = state => state.include.map(r => r.email.email);

test('adds and removes exactly one address on the pinned group', async () => {
 const f = fake({ emails: ['a@example.invalid'] });
 assert.equal(await f.api.add('b@example.invalid'), 'added');
 assert.deepEqual(emails(f.state), [sentinel, 'a@example.invalid', 'b@example.invalid']);
 assert.equal(await f.api.has('b@example.invalid'), true);
 assert.equal(await f.api.remove('a@example.invalid'), 'removed');
 assert.equal(await f.api.remove('b@example.invalid'), 'removed');
 assert.deepEqual(emails(f.state), [sentinel]);
 assert.ok(f.calls.every(c => c.url.endsWith(`/accounts/${accountId}/access/groups/${groupId}`) && c.redirect === 'error'));
});
test('repeating a change writes nothing', async () => {
 const f = fake({ emails: ['a@example.invalid'] });
 assert.equal(await f.api.add('a@example.invalid'), 'unchanged');
 assert.equal(await f.api.remove('b@example.invalid'), 'unchanged');
 assert.equal(f.puts().length, 0);
});
test('never accepts the Owner, the sentinel or a malformed address', async () => {
 const f = fake();
 for (const bad of ['owner@example.invalid', sentinel, 'A@example.invalid', 'a@localhost', '', ' a@example.invalid', null])
  for (const op of ['add', 'remove']) await assert.rejects(f.api[op](bad), { code: 'recipient', outcome: 'unchanged' });
 assert.equal(f.calls.length, 0);
});
test('refuses a group that is wider than a list of addresses', async () => {
 for (const group of [
  { include: [rule(sentinel), { everyone: {} }] }, { include: [rule(sentinel), { email_domain: { domain: 'example.invalid' } }] },
  { exclude: [rule('a@example.invalid')] }, { require: [{ everyone: {} }] }, { name: 'other' }, { id: 'other' }, { is_default: true },
  { include: [rule('a@example.invalid')] }, { include: [rule(sentinel), rule('owner@example.invalid')] },
 ]) {
  const f = fake({ group });
  await assert.rejects(f.api.add('b@example.invalid'), { outcome: 'unchanged' });
  assert.equal(f.puts().length, 0);
 }
});
test('confirms by readback and never retries a write', async () => {
 const landed = fake({ put: 'lost-after' });
 assert.equal(await landed.api.add('a@example.invalid'), 'added');
 for (const [put, code] of [['lost-before', 'write-failed'], ['ignored', 'readback-mismatch']]) {
  const f = fake({ put });
  await assert.rejects(f.api.add('a@example.invalid'), { code, outcome: 'unknown' });
  assert.equal(f.puts().length, 1);
 }
});
test('rejects incomplete configuration', () => {
 assert.throws(() => createAccessGroup({ accountId, groupId, groupName: 'x', token: '', ownerEmail: 'owner@example.invalid' }), { code: 'configuration' });
});
