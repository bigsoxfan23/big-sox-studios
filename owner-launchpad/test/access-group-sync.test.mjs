import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createAccessGroup, sentinel } from '../src/access-group.mjs';
import { createAccessGroupSync } from '../src/access-group-sync.mjs';
import { isProvisioned } from '../src/access-evaluate.mjs';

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
  if (cloud.down) throw new Error('down');
  if (init.method !== 'PUT') await cloud.onGet?.();
  if (init.method === 'PUT') {
   cloud.puts++;
   const next = JSON.parse(init.body).include.map(r => r.email.email);
   await cloud.onPut?.(next);
   if (cloud.mode === 'lost') { cloud.late = next; throw new Error('timeout'); }
   cloud.emails = next;
  }
  return Response.json({ success: true, result: { id: groupId, uid: groupId, name: 'g', created_at: '2026-12-22T21:40:11Z', updated_at: '2026-12-22T21:40:11Z', exclude: [], require: [],
   include: cloud.emails.map(email => ({ email: { email } })) } });
 };
 const clock = { at: 1000 };
 // Each call builds separate objects over the same database, like separate isolates.
 const fault = { at: null, step: null, hit: null, each: null };
 // One failure: at matching SQL, or at the Nth statement/batch execution once armed.
 const boundary = () => { fault.each?.(); if (fault.step !== null && fault.step-- === 0) { fault.step = null; fault.hit?.(); throw new Error('d1'); } };
 const wrap = s => ({ bind: (...a) => wrap(s.bind(...a)), first: async () => { boundary(); return s.first(); }, all: async () => { boundary(); return s.all(); }, run: async () => { boundary(); return s.run(); }, now: () => s.now() });
 const database = () => { const db = d1(lite); return { prepare(text) { if (fault.at && text.includes(fault.at)) { fault.at = null; throw new Error('d1'); } return wrap(db.prepare(text)); }, batch: async list => { boundary(); return db.batch(list); } }; };
 const isolate = () => createAccessGroupSync({ db: database(), groupId, now: () => clock.at,
  group: createAccessGroup({ accountId: 'a'.repeat(32), groupId, groupName: 'g', token: 't'.repeat(40), ownerEmail: 'owner@example.invalid', fetch }) });
 const sync = isolate();
 if (initialized) await sync.initialize();
 const row = () => lite.prepare('SELECT * FROM access_group_state').get();
 const revoke = id => lite.prepare("UPDATE members SET status='revoked' WHERE id=?").run(id);
 // Opens a review directly, for states an interruption can leave behind.
 const hold = email => lite.prepare("INSERT OR IGNORE INTO access_group_dropped(group_id,email,holder,at) VALUES(?,?,'test',1)").run(groupId, email);
 const signIn = email => isProvisioned(d1(lite), groupId, email);
 return { lite, cloud, clock, fault, sync, isolate, row, revoke, hold, signIn };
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

// Leaves an add whose write was sent but never answered.
async function uncertain(action = 'add') {
 const t = await setup();
 if (action === 'remove') await t.sync.add(A);
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync[action](A), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 return t;
}


test('time and a single read never unlock an unconfirmed write', async () => {
 const t = await uncertain();
 for (const wait of [0, 300, 86400 * 30]) {
  t.clock.at += wait;
  const result = await t.sync.reconcile();
  assert.equal(result.status, 'blocked');
  assert.equal(result.needsRecovery, true);
  await assert.rejects(t.sync.add(B), { code: 'blocked' });
 }
 assert.equal(t.cloud.puts, 1);
});
test('a write that is later seen to have landed is verified complete', async () => {
 const t = await uncertain();
 t.cloud.emails = t.cloud.late;
 assert.deepEqual(await t.sync.reconcile(), { status: 'idle', applied: true });
 assert.equal(await t.sync.add(A), 'unchanged');
 assert.equal((await t.sync.status()).state, 'clean');
});
test('a landed write for someone since revoked is not accepted', async () => {
 const t = await uncertain();
 t.cloud.emails = t.cloud.late;
 t.revoke('a');
 assert.equal((await t.sync.reconcile()).status, 'blocked');
 assert.deepEqual(await t.sync.pendingRemovals(), [A]);
 assert.equal(await t.sync.recover((await t.sync.status()).op), 'removed');
 assert.deepEqual(listed(t.cloud), []);
});
for (const action of ['add', 'remove']) test(`Owner recovery of a lost ${action} only takes access away`, async () => {
 const t = await uncertain(action);
 const { op } = await t.sync.status();
 await assert.rejects(t.sync.recover('other'), { code: 'stale-operation' });
 await t.sync.recover(op);
 assert.deepEqual(listed(t.cloud), []);
 const view = await t.sync.status();
 assert.deepEqual(view.unsettled.map(u => [u.op, u.action, u.email]), [[op, action, A]]);
 assert.equal(view.state, 'blocked');
 await assert.rejects(t.sync.add(B), { code: 'unsettled' });
 t.clock.at += 300;
 await t.sync.settle(op);
 assert.equal((await t.sync.status()).state, 'clean');
 assert.equal(await t.sync.add(B), 'added');
});

// Independent review, third head: a recovery list kept an unrelated revoked address.
test('no write ever carries a revoked address, whichever operation sends it', async () => {
 for (const run of [t => t.sync.recover(t.row().holder), t => t.sync.remove(A), t => t.sync.remove(B)]) {
  const t = await setup();
  await t.sync.add(B);
  t.cloud.mode = 'lost';
  await assert.rejects(t.sync.add(A), { outcome: 'unknown' });
  t.cloud.mode = 'ok';
  t.revoke('b');
  const sent = [];
  t.cloud.onPut = body => sent.push(body);
  await run(t);
  assert.ok(sent.length === 1 && !sent[0].includes(B), JSON.stringify(sent));
  assert.ok(!listed(t.cloud).includes(B));
 }
});
test('adds wait while any listed address is revoked, and removal clears it', async () => {
 const t = await setup();
 await t.sync.add(A);
 t.revoke('a');
 await assert.rejects(t.sync.add(B), { code: 'removals-pending' });
 assert.equal(t.cloud.puts, 1);
 assert.equal((await t.sync.status()).state, 'removals-pending');
 await t.sync.remove(A);
 assert.equal(await t.sync.add(B), 'added');
});
test('a removal does not wait behind a blocked operation', async () => {
 const t = await setup();
 await t.sync.add(B);
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.add(A), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 t.revoke('b');
 assert.equal(await t.sync.remove(B), 'removed');
 assert.deepEqual(listed(t.cloud), []);
 assert.equal((await t.sync.status()).unsettled.length, 1);
});

// Independent review, third head: drift disappeared after uncertainty was acknowledged.
test('drift stays visible after uncertainty is settled', async () => {
 const t = await uncertain();
 const lost = t.cloud.late;
 await t.sync.recover((await t.sync.status()).op);
 t.clock.at += 300;
 await t.sync.settle((await t.sync.status()).unsettled[0].op);
 t.revoke('a');
 t.cloud.emails = lost;
 const view = await t.sync.status();
 assert.deepEqual([view.state, view.extra, view.pendingRemovals], ['drift', [A], [A]]);
 assert.deepEqual(await t.sync.pendingRemovals(), [A]);
 await assert.rejects(t.sync.add(B), { code: 'drift' });
 assert.equal(await t.sync.remove(A), 'removed');
 assert.deepEqual(listed(t.cloud), []);
});
test('an unknown address in the group is pending removal and a removal strips it', async () => {
 const t = await setup();
 await t.sync.add(A);
 t.cloud.emails.push('stranger@example.invalid');
 assert.deepEqual(await t.sync.pendingRemovals(), ['stranger@example.invalid']);
 await t.sync.remove(B);
 assert.deepEqual(listed(t.cloud), [A]);
 assert.equal((await t.sync.status()).state, 'clean');
});
test('an unreadable group is unknown, never clean', async () => {
 const t = await setup();
 t.cloud.down = true;
 assert.equal((await t.sync.status()).state, 'unknown');
 await assert.rejects(t.sync.pendingRemovals(), { code: 'read-failed' });
 await assert.rejects(t.sync.add(A), { code: 'read-failed' });
 assert.equal(t.row().status, 'idle');
});
test('settlement is claimed like any other operation', async () => {
 const t = await uncertain();
 await t.sync.recover((await t.sync.status()).op);
 const { op } = (await t.sync.status()).unsettled[0];
 await assert.rejects(t.sync.settle(op), { code: 'too-soon' });
 t.clock.at += 300;
 await assert.rejects(t.sync.add(B), { code: 'unsettled' });
 const results = await Promise.allSettled([t.isolate().settle(op), t.isolate().settle(op)]);
 assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
 assert.equal(t.row().status, 'idle');
});
test('a failed recovery write stays blocked and can only shrink again', async () => {
 const t = await setup();
 await t.sync.add(B);
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.add(A), { outcome: 'unknown' });
 t.cloud.emails = t.cloud.late;
 await assert.rejects(t.sync.recover(t.row().holder), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 assert.equal(t.row().status, 'blocked');
 await t.sync.recover(t.row().holder);
 assert.deepEqual(listed(t.cloud), [B]);
});
test('only one of several simultaneous reconciles or recoveries acts', async () => {
 const t = await uncertain();
 const { op } = await t.sync.status();
 const results = await Promise.allSettled([t.isolate().recover(op), t.isolate().recover(op), t.isolate().reconcile()]);
 for (const r of results.filter(r => r.status === 'rejected')) assert.ok(['busy', 'too-soon', 'stale-operation'].includes(r.reason.code), r.reason.code);
 assert.ok(results.some(r => r.status === 'fulfilled'));
 assert.ok(!listed(t.cloud).includes(B));
});
test('crash before the write: the takeover is safe and the old holder cannot write', async () => {
 const t = await setup();
 t.lite.prepare("UPDATE access_group_state SET status='busy',holder='dead',action='add',email=?,since=?").run(A, t.clock.at);
 await assert.rejects(t.sync.reconcile(), { code: 'too-soon' });
 await assert.rejects(t.sync.remove(A), { code: 'busy' });
 t.clock.at += 300;
 assert.deepEqual(await t.sync.reconcile(), { status: 'idle', applied: false });
 assert.equal(t.cloud.puts, 0);
});
test('a stalled holder that wakes after takeover records nothing and nothing unlocks early', async () => {
 const t = await setup();
 let resume; const gate = new Promise(r => { resume = r; });
 let entered; const inPut = new Promise(r => { entered = r; });
 t.cloud.onPut = async () => { entered(); await gate; };
 const stuck = t.isolate().add(A);
 stuck.catch(() => {});
 await inPut;
 await assert.rejects(t.sync.reconcile(), { code: 'too-soon' });
 t.clock.at += 300;
 assert.equal((await t.sync.reconcile()).status, 'blocked');
 resume();
 await assert.rejects(stuck, { code: 'lock-lost', outcome: 'unknown' });
 assert.deepEqual(await t.sync.reconcile(), { status: 'idle', applied: true });
});
test('D1 failing between a recorded add and its cancellation stays blocked and pending', async () => {
 const t = await setup();
 t.cloud.onPut = async () => { t.revoke('a'); t.cloud.onPut = null; t.fault.at = 'SELECT email FROM access_eligible'; };
 await assert.rejects(t.sync.add(A));
 assert.equal((await t.sync.reconcile()).status, 'blocked');
 assert.deepEqual(await t.sync.pendingRemovals(), [A]);
 assert.equal(await t.sync.remove(A), 'removed');
});

// Fail each persistence boundary in turn: a failure may never leave a false "clean".
test('a D1 or provider failure at any step never reports clean while things differ', async () => {
 const operations = {
  add: async t => t.sync.add(A),
  'add then revoked': async t => { t.cloud.onPut = async () => { t.revoke('a'); t.cloud.onPut = null; }; return t.sync.add(A); },
  remove: async t => { await t.sync.add(A); t.revoke('a'); t.arm(); return t.sync.remove(A); },
  recover: async t => { t.cloud.mode = 'lost'; await t.sync.add(A).catch(() => {}); t.cloud.mode = 'ok'; t.arm(); return t.sync.recover(t.row().holder); },
  reconcile: async t => { t.cloud.mode = 'lost'; await t.sync.add(A).catch(() => {}); t.cloud.emails = t.cloud.late; t.arm(); return t.sync.reconcile(); },
  settle: async t => { t.cloud.mode = 'lost'; await t.sync.add(A).catch(() => {}); t.cloud.mode = 'ok'; await t.sync.recover(t.row().holder); t.clock.at += 300; t.arm(); return t.sync.settle(t.lite.prepare('SELECT op FROM access_group_unsettled').get().op); },
 };
 let injected = 0;
 for (const [name, operation] of Object.entries(operations)) for (let step = 0; ; step++) {
  const t = await setup();
  let hit = false;
  t.arm = () => { t.fault.step = step; t.fault.hit = () => { hit = true; }; };
  if (name.startsWith('add')) t.arm();
  await operation(t).catch(() => {});
  t.fault.step = null; t.cloud.mode = 'ok'; t.cloud.onPut = null;
  if (!hit) break;
  injected++;
  const view = await t.sync.status();
  const mine = t.lite.prepare('SELECT email FROM access_group_members').all().map(r => r.email).sort();
  if (view.state === 'clean') {
   assert.deepEqual(listed(t.cloud), mine, `${name} step ${step}`);
   assert.deepEqual(view.pendingRemovals, [], `${name} step ${step}`);
   assert.equal(t.row().status, 'idle', `${name} step ${step}`);
  }
 }
 assert.ok(injected > 40, String(injected));
});

// Independent review, fourth head: approval withdrawn after the eligibility check.
// Revoke at every D1 statement and provider call of each operation in turn.
test('a revocation at any moment is never left on a released, accepted list', async () => {
 const setups = {
  add: { run: t => t.sync.add(A), who: 'a' },
  'add, other member revoked': { before: t => t.sync.add(B), run: t => t.sync.add(A), who: 'b' },
  remove: { before: async t => { await t.sync.add(A); await t.sync.add(B); }, run: t => t.sync.remove(A), who: 'b' },
  recover: { before: async t => { await t.sync.add(B); t.cloud.mode = 'lost'; await t.sync.add(A).catch(() => {}); t.cloud.mode = 'ok'; }, run: t => t.sync.recover(t.row().holder), who: 'b' },
 };
 let revoked = 0;
 for (const how of ['revoke', 'hold']) for (const [name, { before, run, who }] of Object.entries(setups)) for (let step = 0; ; step++) {
  const t = await setup();
  await before?.(t);
  let hit = false, sentAfter = [], left = step;
  t.fault.each = () => { if (left-- === 0) { hit = true; if (how === 'hold') t.hold(who === 'a' ? A : B); else t.revoke(who); } };
  t.cloud.onPut = list => { if (hit) sentAfter.push(list); };
  const outcome = await run(t).then(() => 'ok', e => e.code);
  t.fault.each = null;
  if (!hit) break;
  revoked++;
  const email = who === 'a' ? A : B, where = `${how} ${name} step ${step} ${outcome}`;
  const view = await t.sync.status();
  // A write recorded after the revocation may not carry the revoked address.
  assert.ok(sentAfter.slice(1).every(list => !list.includes(email)), where);
  if (listed(t.cloud).includes(email)) {
   assert.notEqual(view.state, 'clean', where);
   assert.ok(view.pendingRemovals.includes(email), where);
   await t.sync.remove(email);
  }
  assert.ok(!listed(t.cloud).includes(email), where);
 }
 assert.ok(revoked > 60, String(revoked));
});
test('a revocation between the check and the write sends nothing for that address', async () => {
 const t = await setup();
 // The group read happens after the eligibility check and before the write is recorded.
 t.cloud.onGet = async () => { t.cloud.onGet = null; t.revoke('a'); };
 await assert.rejects(t.sync.add(A), { code: 'not-approved' });
 assert.equal(t.cloud.puts, 0);
 assert.equal(t.row().status, 'idle');
});
test('a removal that loses an approval mid-way writes the smaller list', async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B);
 const sent = [];
 t.cloud.onGet = async () => { t.cloud.onGet = null; t.fault.at = null; };
 t.cloud.onPut = list => { sent.push(list); if (sent.length === 1) t.revoke('b'); };
 assert.equal(await t.sync.remove(A), 'removed');
 assert.deepEqual(listed(t.cloud), []);
 assert.equal((await t.sync.status()).state, 'clean');
});
test('a status read that overlaps a change is never clean', async () => {
 const t = await setup();
 let n = 0;
 t.cloud.onGet = async () => { t.lite.prepare("UPDATE members SET status=status WHERE id='a'").run(); n++; };
 assert.equal((await t.sync.status()).state, 'changing');
 assert.equal(n, 3);
});
test('settlement needs current ownership and keeps the record', async () => {
 const t = await uncertain();
 await t.sync.recover(t.row().holder);
 const { op } = (await t.sync.status()).unsettled[0];
 t.clock.at += 300;
 // Another caller takes the lock while this one is reading the group.
 t.cloud.onGet = async () => { t.cloud.onGet = null; t.lite.prepare("UPDATE access_group_state SET holder='other'").run(); };
 await assert.rejects(t.sync.settle(op), { code: 'changed' });
 assert.equal((await t.sync.status()).unsettled.length, 1);
 t.clock.at += 300;
 await t.sync.reconcile();
 await t.sync.settle(op);
 const view = await t.sync.status();
 assert.deepEqual([view.state, view.unsettled.length, view.acknowledged.map(w => w.op)], ['clean', 0, [op]]);
});
test('a member lost by a removal is reported and not re-added without approval', async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B);
 t.cloud.emails = [sentinel, A];
 await t.sync.remove(A);
 const view = await t.sync.status();
 assert.deepEqual([view.state, view.dropped.map(d => d.email)], ['regrant-review', [B]]);
 assert.equal(t.lite.prepare('SELECT count(*) AS n FROM access_group_dropped').get().n, 1);
 await assert.rejects(t.sync.add(B), { code: 'regrant-not-approved' });
 await t.sync.approveRegrant(B);
 assert.equal(await t.sync.add(B), 'added');
 assert.equal((await t.sync.status()).state, 'clean');
});

// Independent review, fifth head: a removal interrupted and then reconciled forgot the loss.
for (const landed of [true, false]) test(`an interrupted removal keeps the lost member's review (write ${landed ? 'landed' : 'never landed'})`, async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B); await t.sync.add('m0@example.invalid');
 t.cloud.emails = [sentinel, A, 'm0@example.invalid'];
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.remove(A), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 if (landed) t.cloud.emails = t.cloud.late;
 await t.isolate().reconcile();
 if (!landed) await t.isolate().recover(t.row().holder);
 assert.deepEqual((await t.sync.status()).dropped.map(d => d.email), [B]);
 assert.ok(!listed(t.cloud).includes(B));
 await assert.rejects(t.sync.add(B), { code: /regrant-not-approved|unsettled|drift/ });
 assert.ok(!listed(t.cloud).includes(B));
});

// Interrupt a removal at every D1 statement, batch and provider call, then recover by
// each available route. The member Cloudflare lost is never re-added without approval.
test('no interruption or recovery route loses the separate approval requirement', async () => {
 const C = 'm0@example.invalid';
 const prepare = async () => { const t = await setup(); await t.sync.add(A); await t.sync.add(B); await t.sync.add(C); t.cloud.emails = [sentinel, A, C]; return t; };
 const faults = [];
 for (let step = 0; step < 40; step++) faults.push({ step });
 for (const landed of [true, false]) faults.push({ put: landed }, { put: landed, reappears: true });
 let interrupted = 0;
 for (const fault of faults) for (const route of ['reconcile', 'remove', 'recover']) {
  const t = await prepare();
  let hit = false;
  if (fault.step !== undefined) { t.fault.step = fault.step; t.fault.hit = () => { hit = true; }; }
  else { hit = true; t.cloud.mode = 'lost'; }
  await t.sync.remove(A).catch(() => {});
  t.fault.step = null; t.cloud.mode = 'ok';
  if (!hit) continue;
  interrupted++;
  if (fault.put) t.cloud.emails = t.cloud.late;
  // The loss was already stored, even if Cloudflare lists the address again.
  if (fault.reappears) t.cloud.emails = [...t.cloud.emails, B];
  const where = `${JSON.stringify(fault)} ${route}`;
  t.clock.at += 300;
  if (route === 'reconcile') await t.sync.reconcile().catch(() => {});
  if (route === 'recover' && t.row().status !== 'idle') await t.sync.recover(t.row().holder).catch(() => {});
  if (route === 'remove' || t.row().status !== 'idle') await t.sync.remove(C).catch(() => {});
  const view = await t.sync.status();
  const onFile = t.lite.prepare('SELECT email FROM access_group_members').all().map(r => r.email);
  const flagged = view.dropped.some(d => d.email === B);
  // Either the review is open, or nothing was recorded yet and the loss still shows.
  assert.ok(flagged || (onFile.includes(B) && !listed(t.cloud).includes(B) && view.state !== 'clean'), where);
  await t.sync.add(B).then(result => assert.fail(`${where}: ${result}`), () => {});
 }
 assert.ok(interrupted > 40, String(interrupted));
});
test('a lost member is noted once, and approval clears it', async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B);
 t.cloud.emails = [sentinel, A];
 t.cloud.mode = 'lost';
 await assert.rejects(t.sync.remove(A), { outcome: 'unknown' });
 t.cloud.mode = 'ok';
 await t.sync.remove(A);
 assert.equal(t.lite.prepare('SELECT count(*) AS n FROM access_group_dropped').get().n, 1);
 t.clock.at += 300;
 await t.sync.settle((await t.sync.status()).unsettled[0].op);
 await t.sync.approveRegrant(B);
 assert.equal(await t.sync.add(B), 'added');
 assert.equal((await t.sync.status()).state, 'clean');
});

// Independent review, sixth head: an open review was kept but not honoured everywhere.
// B is under review with its old record and/or group entry still present. Run every
// operation and check B at every D1 step and provider call.
test('an open review is honoured by every operation and by sign-in', async () => {
 const C = 'm0@example.invalid', D = 'm1@example.invalid';
 const lost = async t => { t.cloud.mode = 'lost'; await t.sync.remove(A).catch(() => {}); t.cloud.mode = 'ok'; };
 const operations = {
  'add another': t => t.sync.add(D), 'add B': t => t.sync.add(B), 'add existing': t => t.sync.add(C),
  'remove another': t => t.sync.remove(A), 'remove B': t => t.sync.remove(B),
  reconcile: async t => { await lost(t); return t.sync.reconcile(); },
  'reconcile after landing': async t => { await lost(t); t.cloud.emails = t.cloud.late; return t.sync.reconcile(); },
  recover: async t => { await lost(t); return t.sync.recover(t.row().holder); },
  settle: async t => { await lost(t); await t.sync.recover(t.row().holder); t.clock.at += 300; return t.sync.settle((await t.sync.status()).unsettled[0].op); },
 };
 for (const [name, run] of Object.entries(operations)) for (const onFile of [true, false]) for (const inGroup of [true, false]) {
  const t = await setup();
  for (const email of [A, B, C]) await t.sync.add(email);
  if (!onFile) t.lite.prepare('DELETE FROM access_group_members WHERE email=?').run(B);
  if (!inGroup) t.cloud.emails = t.cloud.emails.filter(e => e !== B);
  t.hold(B);
  const where = `${name} onFile=${onFile} inGroup=${inGroup}`;
  const before = await t.sync.status();
  assert.notEqual(before.state, 'clean', where);
  assert.equal(before.pendingRemovals.includes(B), onFile || inGroup, where);
  const checks = [];
  t.fault.each = () => { checks.push(t.signIn(B)); };
  t.cloud.onPut = list => { checks.push(t.signIn(B)); assert.ok(!list.includes(B), where); };
  const outcome = await run(t).then(r => r, e => e.code);
  t.fault.each = null;
  assert.ok(checks.length && (await Promise.all(checks)).every(ok => ok === false), where);
  assert.equal(await t.signIn(B), false, where);
  // Another member may be added only when nothing of B is left behind.
  if (name.startsWith('add')) assert.equal(outcome === 'added', name === 'add another' && !onFile && !inGroup, `${where} ${outcome}`);
  const after = await t.sync.status();
  assert.notEqual(after.state, 'clean', where);
  assert.deepEqual(after.dropped.map(d => d.email), [B], where);
 }
});
test('an unrelated add is still possible once the held entry is gone', async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B);
 t.hold(B);
 await assert.rejects(t.sync.add('m0@example.invalid'), { code: 'removals-pending' });
 await t.sync.remove(B);
 assert.equal(await t.sync.add('m0@example.invalid'), 'added');
 assert.deepEqual(listed(t.cloud), [A, 'm0@example.invalid']);
});
test('approving a regrant never restores access by itself', async () => {
 const t = await setup();
 await t.sync.add(A); await t.sync.add(B);
 await assert.rejects(t.sync.approveRegrant(B), { code: 'no-open-review' });
 t.hold(B);
 // Still on file and listed, then on file only, then listed only.
 await assert.rejects(t.sync.approveRegrant(B), { code: 'removals-pending' });
 t.cloud.emails = [sentinel, A];
 await assert.rejects(t.sync.approveRegrant(B), { code: 'removals-pending' });
 await t.sync.remove(B);
 t.cloud.emails = [sentinel, A, B];
 await assert.rejects(t.sync.approveRegrant(B), { code: 'removals-pending' });
 t.cloud.emails = [sentinel, A];
 await t.sync.approveRegrant(B);
 assert.equal(await t.signIn(B), false);
 assert.equal(await t.sync.add(B), 'added');
 assert.equal(await t.signIn(B), true);
 // Withdrawn members cannot have a review approved.
 t.hold(B); await t.sync.remove(B); t.revoke('b');
 await assert.rejects(t.sync.approveRegrant(B), { code: 'not-approved' });
 assert.equal(t.row().status, 'idle');
});
test('a failure at any step of approveRegrant leaves B without access', async () => {
 let injected = 0;
 for (let step = 0; ; step++) {
  const t = await setup();
  await t.sync.add(A); await t.sync.add(B); t.hold(B); await t.sync.remove(B);
  let hit = false;
  t.fault.step = step; t.fault.hit = () => { hit = true; };
  await t.sync.approveRegrant(B).catch(() => {});
  t.fault.step = null;
  if (!hit) break;
  injected++;
  assert.equal(await t.signIn(B), false, `step ${step}`);
  assert.ok(!listed(t.cloud).includes(B), `step ${step}`);
 }
 assert.ok(injected > 3, String(injected));
});

test('actual workerd/D1: the lock, guarded batch and RETURNING behave the same', async () => {
 const { Miniflare, NoOpLog, convertV4MiniflareOptions } = await import('miniflare');
 const mf = new Miniflare(convertV4MiniflareOptions({ log: new NoOpLog(), name: 'access-group', compatibilityDate: '2026-10-14', modules: true,
  script: 'export default {fetch(){return new Response("synthetic")}}', d1Databases: ['MEMBERS'], outboundService: () => { throw Error('External services forbidden'); } }));
 try {
  const db = await mf.getD1Database('MEMBERS');
  const members = `CREATE TABLE members(id TEXT PRIMARY KEY,recipient TEXT NOT NULL UNIQUE,role TEXT NOT NULL,status TEXT NOT NULL) STRICT;`;
  for (const text of (members + sql('../schema/access-group.sql')).replace(/--.*$/gm, '').split(/;(?!\s*END)/).map(s => s.trim()).filter(Boolean)) await db.prepare(text).run();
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
