import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createAccessGroup, sentinel } from '../src/access-group.mjs';
import { createAccessGroupSync } from '../src/access-group-sync.mjs';

const groupId = '11111111-2222-3333-4444-555555555555';
const A = 'a@example.invalid', B = 'b@example.invalid';
const sql = name => readFileSync(new URL(name, import.meta.url), 'utf8');

// Real SQLite behind the D1 methods used; batch() runs without yielding, like a transaction.
function d1(lite) {
 const statement = (text, args = []) => ({
  bind: (...a) => statement(text, a),
  first: async () => lite.prepare(text).get(...args) ?? null,
  all: async () => ({ results: lite.prepare(text).all(...args) }),
  run: async () => lite.prepare(text).run(...args),
  now: () => lite.prepare(text).run(...args),
 });
 return { prepare: statement, async batch(list) {
  lite.exec('BEGIN');
  try { for (const s of list) s.now(); lite.exec('COMMIT'); } catch (e) { lite.exec('ROLLBACK'); throw e; }
 } };
}
async function setup({ initialized = true } = {}) {
 const lite = new DatabaseSync(':memory:');
 lite.exec(sql('../../portal/schema.sql'));
 lite.exec(sql('../schema/access-group.sql'));
 const add = lite.prepare('INSERT INTO members(id,recipient,role,status,created_at) VALUES(?,?,?,?,1)');
 add.run('o', 'owner@example.invalid', 'owner', 'active');
 add.run('o2', 'second@example.invalid', 'owner', 'active');
 for (let i = 0; i < 6; i++) add.run(`m${i}`, `m${i}@example.invalid`, 'member', 'pending');
 add.run('a', A, 'member', 'pending');
 add.run('b', B, 'member', 'active');
 // Fake Cloudflare: every call yields, so overlapping changes really interleave.
 const cloud = { emails: [sentinel], puts: 0, mode: 'ok', onPut: null };
 const fetch = async (url, init) => {
  await new Promise(r => setImmediate(r));
  if (init.method === 'PUT') {
   cloud.puts++;
   await cloud.onPut?.();
   const next = JSON.parse(init.body).include.map(r => r.email.email);
   if (cloud.mode === 'lost') { cloud.late = next; throw new Error('timeout'); }
   cloud.emails = next;
  }
  return Response.json({ success: true, result: { id: groupId, name: 'g', is_default: false, exclude: [], require: [],
   include: cloud.emails.map(email => ({ email: { email } })) } });
 };
 const clock = { at: 1000 };
 // Each call builds separate objects over the same database, like separate isolates.
 const isolate = () => createAccessGroupSync({ db: d1(lite), groupId, now: () => clock.at,
  group: createAccessGroup({ accountId: 'a'.repeat(32), groupId, groupName: 'g', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid', fetch }) });
 const sync = isolate();
 if (initialized) await sync.initialize();
 const row = () => lite.prepare('SELECT * FROM access_group_state').get();
 const revoke = id => lite.prepare("UPDATE members SET status='revoked' WHERE id=?").run(id);
 return { lite, cloud, clock, sync, isolate, row, revoke };
}
const listed = cloud => cloud.emails.filter(e => e !== sentinel).sort();

test('two overlapping adds cannot lose an address', async () => {
 const t = await setup();
 const results = await Promise.allSettled([t.isolate().add(A), t.isolate().add(B)]);
 assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
 assert.equal(results.find(r => r.status === 'rejected').reason.code, 'busy');
 assert.equal(t.cloud.puts, 1);
 await t.sync.add(results[0].status === 'rejected' ? A : B);
 assert.deepEqual(listed(t.cloud), [A, B]);
});
test('many callers that try again when busy all end up listed', async () => {
 const t = await setup();
 const wanted = [A, B, ...[0, 1, 2, 3, 4, 5].map(i => `m${i}@example.invalid`)];
 const until = async email => { for (;;) {
  try { return await t.isolate().add(email); } catch (e) { if (e.code !== 'busy') throw e; await new Promise(r => setImmediate(r)); }
 } };
 await Promise.all(wanted.map(until));
 assert.deepEqual(listed(t.cloud), [...wanted].sort());
 assert.equal(t.cloud.puts, wanted.length);
 assert.equal(t.row().status, 'idle');
});
test('only approved members are added; Owners never', async () => {
 const t = await setup();
 await assert.rejects(t.sync.add('stranger@example.invalid'), { code: 'not-approved' });
 for (const email of ['owner@example.invalid', 'second@example.invalid']) await assert.rejects(t.sync.add(email), { code: 'recipient' });
 assert.equal(t.cloud.puts, 0);
 assert.equal(t.row().status, 'idle');
});
test('repeat is a no-op, removal works, and setup is required', async () => {
 const t = await setup();
 assert.equal(await t.sync.add(A), 'added');
 assert.equal(await t.sync.add(A), 'unchanged');
 assert.equal(await t.sync.remove(A), 'removed');
 assert.equal(await t.sync.remove(A), 'unchanged');
 assert.equal(t.cloud.puts, 2);
 const fresh = await setup({ initialized: false });
 await assert.rejects(fresh.sync.add(A), { code: 'not-initialized' });
 fresh.cloud.emails.push(A);
 await assert.rejects(fresh.sync.initialize(), { code: 'not-empty' });
});
test('an uncertain write blocks everything until reconciled, without a retry', async () => {
 const t = await setup();
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.add(A), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 assert.equal(t.row().status, 'blocked');
 await assert.rejects(t.sync.add(B), { code: 'blocked' });
 await assert.rejects(t.sync.reconcile(), { code: 'too-soon' });
 t.clock.at += 300;
 assert.deepEqual(await t.sync.reconcile(), { status: 'idle', applied: false });
 assert.equal(t.cloud.puts, 1);
 // The lost write lands after all: the next change notices and stops.
 t.cloud.emails = t.cloud.late;
 await assert.rejects(t.sync.add(B), { code: 'drift' });
 assert.equal(t.cloud.puts, 1);
 t.clock.at += 300;
 assert.deepEqual(await t.sync.reconcile(), { status: 'blocked', missing: [], extra: [A] });
});
test('reconcile records a write that did land', async () => {
 const t = await setup();
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.add(A));
 t.cloud.emails = t.cloud.late;
 t.clock.at += 300;
 assert.deepEqual(await t.sync.reconcile(), { status: 'idle', applied: true });
 assert.equal(await t.sync.add(A), 'unchanged');
});
test('a manual edit is never adopted as our own change', async () => {
 const t = await setup();
 t.cloud.emails.push('stranger@example.invalid');
 await assert.rejects(t.sync.add(A), { code: 'drift' });
 t.clock.at += 300;
 assert.equal((await t.sync.reconcile()).status, 'blocked');
 t.cloud.emails = [sentinel, A];
 assert.equal((await t.sync.reconcile()).status, 'blocked');
 t.cloud.emails = [sentinel];
 assert.equal((await t.sync.reconcile()).status, 'idle');
 assert.equal(t.cloud.puts, 0);
});
test('a lock left by a crashed isolate needs reconcile, and the old holder cannot record', async () => {
 const t = await setup();
 let resume; const gate = new Promise(r => { resume = r; });
 let entered; const inPut = new Promise(r => { entered = r; });
 t.cloud.onPut = async () => { entered(); await gate; };
 const stuck = t.isolate().add(A);
 stuck.catch(() => {});
 await inPut;
 t.clock.at += 300;
 await assert.rejects(t.sync.add(B), { code: 'busy' });
 assert.equal((await t.sync.reconcile()).status, 'idle');
 resume();
 await assert.rejects(stuck, { code: 'lock-lost', outcome: 'unknown' });
 assert.equal(t.lite.prepare('SELECT count(*) AS n FROM access_group_members').get().n, 0);
 await assert.rejects(t.sync.add(B), { code: 'drift' });
});
test('revocation during an add takes the address back', async () => {
 const t = await setup();
 t.cloud.onPut = async () => { t.revoke('a'); t.cloud.onPut = null; };
 assert.equal(await t.sync.add(A), 'revoked-during-add');
 assert.deepEqual(listed(t.cloud), []);
 assert.equal(t.row().status, 'idle');
});
test('a removal that finds the lock busy stays visible as pending', async () => {
 const t = await setup();
 await t.sync.add(A);
 t.revoke('a');
 assert.deepEqual(await t.sync.pendingRemovals(), [A]);
 await t.sync.remove(A);
 assert.deepEqual(await t.sync.pendingRemovals(), []);
});

test('actual workerd/D1: the lock, guarded batch and RETURNING behave the same', async () => {
 const { Miniflare, NoOpLog, convertV4MiniflareOptions } = await import('miniflare');
 const mf = new Miniflare(convertV4MiniflareOptions({ log: new NoOpLog(), name: 'access-group', compatibilityDate: '2026-10-14', modules: true,
  script: 'export default {fetch(){return new Response("synthetic")}}', d1Databases: ['MEMBERS'], outboundService: () => { throw Error('External services forbidden'); } }));
 try {
  const db = await mf.getD1Database('MEMBERS');
  const members = `CREATE TABLE members(id TEXT PRIMARY KEY,recipient TEXT NOT NULL UNIQUE,role TEXT NOT NULL,status TEXT NOT NULL) STRICT;`;
  for (const text of (members + sql('../schema/access-group.sql')).replace(/--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await db.prepare(text).run();
  for (const [id, email] of [['a', A], ['b', B]]) await db.prepare("INSERT INTO members VALUES(?,?,'member','pending')").bind(id, email).run();
  let emails = [sentinel];
  const group = { allowed: () => true, members: async () => [...emails], replace: async next => { await new Promise(r => setTimeout(r, 20)); emails = [...next]; } };
  const isolate = () => createAccessGroupSync({ db, group, groupId });
  await isolate().initialize();
  const results = await Promise.allSettled([isolate().add(A), isolate().add(B)]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  await isolate().add(results[0].status === 'rejected' ? A : B);
  assert.deepEqual(emails.filter(e => e !== sentinel).sort(), [A, B]);
  assert.equal(await isolate().remove(A), 'removed');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM access_group_log').first()).n, 3);
  assert.equal((await db.prepare('SELECT status FROM access_group_state').first()).status, 'idle');
 } finally { await mf.dispose(); }
});
