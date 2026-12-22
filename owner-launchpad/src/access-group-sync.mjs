// Task 12B: the only path that changes the Access group. One change at a time per
// group across all Worker isolates, using a D1 row as the lock. NOT wired to a route.
// Revocation order for callers: revoke in D1 first (the app denies at once), then
// remove() here, then end Access sessions. Group removal alone ends no session.
import { AccessGroupError, sameSet, sentinel } from './access-group.mjs';

const quiet = 300; // seconds before a 'busy' lock may be taken over; never proof that a write is over
const IDLE = "UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,since=NULL WHERE group_id=? AND holder=?";
const fail = (code, outcome) => { throw new AccessGroupError(code, outcome); };

export function createAccessGroupSync({ db, group, groupId, now = () => Math.floor(Date.now() / 1000) }) {
 const state = () => db.prepare('SELECT * FROM access_group_state WHERE group_id=?').bind(groupId).first();
 const expected = async () => [sentinel, ...(await db.prepare('SELECT email FROM access_group_members WHERE group_id=?').bind(groupId).all()).results.map(r => r.email)];
 const approved = email => db.prepare("SELECT 1 AS ok FROM members WHERE recipient=? AND role='member' AND status IN ('pending','active')").bind(email).first();
 const isOwner = email => db.prepare("SELECT 1 AS ok FROM members WHERE lower(recipient)=? AND role='owner'").bind(email).first();

 // Records the confirmed result only while this holder still owns the lock.
 async function commit(holder, action, email, result, release) {
  const owns = 'EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)';
  const statements = [
   action === 'add'
    ? db.prepare(`INSERT OR IGNORE INTO access_group_members(group_id,email) SELECT ?,? WHERE ${owns}`).bind(groupId, email, groupId, holder)
    : db.prepare(`DELETE FROM access_group_members WHERE group_id=? AND email=? AND ${owns}`).bind(groupId, email, groupId, holder),
   db.prepare(`INSERT INTO access_group_log(group_id,holder,action,email,result,at) SELECT ?,?,?,?,?,? WHERE ${owns}`)
    .bind(groupId, holder, action, email, result, now(), groupId, holder),
  ];
  if (release) statements.push(db.prepare(IDLE).bind(groupId, holder));
  await db.batch(statements);
  if (!await db.prepare('SELECT 1 AS ok FROM access_group_log WHERE holder=? AND result=?').bind(holder, result).first()) fail('lock-lost', 'unknown');
 }
 const release = holder => db.prepare(IDLE).bind(groupId, holder).run();
 const block = holder => db.prepare("UPDATE access_group_state SET status='blocked',since=? WHERE group_id=? AND holder=?").bind(now(), groupId, holder).run();

 async function write(holder, emails) {
  const marked = await db.prepare('UPDATE access_group_state SET writing=1,since=? WHERE group_id=? AND holder=? RETURNING holder').bind(now(), groupId, holder).first();
  if (!marked) fail('lock-lost');
  await group.replace(emails);
 }

 const target = (action, email, before) => action === 'add' ? [...new Set([...before, email])] : before.filter(e => e !== email);
 const difference = (before, actual) => ({ missing: before.filter(e => !actual.includes(e)), extra: actual.filter(e => !before.includes(e)) });
 // Listed, in flight or unsettled addresses that no longer belong to an approved member.
 async function pending() {
  return (await db.prepare(`SELECT c.email FROM (
    SELECT email FROM access_group_members WHERE group_id=?1
    UNION SELECT email FROM access_group_state WHERE group_id=?1 AND email IS NOT NULL
    UNION SELECT email FROM access_group_unsettled WHERE group_id=?1) c
   WHERE NOT EXISTS(SELECT 1 FROM members m WHERE m.recipient=c.email AND m.role='member' AND m.status IN ('pending','active'))
   ORDER BY c.email`).bind(groupId).all()).results.map(r => r.email);
 }
 // Takes over an unfinished operation. Exactly one caller wins, and the old holder
 // can no longer mark a write or record a result.
 async function claim(op) {
  const row = await state();
  if (!row) fail('not-initialized');
  if (row.status === 'idle') return null;
  if (op !== undefined && row.holder !== op) fail('stale-operation');
  if (row.status === 'busy' && now() - row.since < quiet) fail('too-soon');
  const holder = crypto.randomUUID();
  const won = await db.prepare("UPDATE access_group_state SET status='busy',holder=?,since=? WHERE group_id=? AND holder=? AND status=? AND since=? RETURNING holder")
   .bind(holder, now(), groupId, row.holder, row.status, row.since).first();
  if (!won) fail('busy');
  return { ...row, previous: row.holder, holder };
 }
 async function claimed(row, work) {
  try {
   const before = await expected(), actual = await group.members();
   return await work(before, actual, target(row.action, row.email, before));
  } catch (error) { await block(row.holder); throw error; }
 }
 async function stayBlocked(row, before, actual, needsRecovery) {
  await block(row.holder);
  return { status: 'blocked', op: row.holder, needsRecovery, ...difference(before, actual) };
 }

 async function change(action, email) {
  if (!group.allowed(email)) fail('recipient');
  const holder = crypto.randomUUID();
  const taken = await db.prepare("UPDATE access_group_state SET status='busy',holder=?,action=?,email=?,writing=0,since=? WHERE group_id=? AND status='idle' RETURNING holder")
   .bind(holder, action, email, now(), groupId).first();
  if (!taken) { const row = await state(); fail(row ? (row.status === 'blocked' ? 'blocked' : 'busy') : 'not-initialized'); }
  let written = false;
  try {
   if (await isOwner(email)) fail('recipient');
   if (action === 'add' && !await approved(email)) fail('not-approved');
   const before = await expected(), actual = await group.members();
   if (!sameSet(actual, before)) { await block(holder); fail('drift'); }
   if (before.includes(email) === (action === 'add')) { await release(holder); return 'unchanged'; }
   const after = target(action, email, before);
   await write(holder, after);
   written = true;
   if (action === 'remove') { await commit(holder, action, email, 'removed', true); return 'removed'; }
   await commit(holder, action, email, 'added', false);
   // Access was withdrawn while the add was in flight: take it back under the same lock.
   if (!await approved(email)) {
    await db.prepare("UPDATE access_group_state SET action='remove' WHERE group_id=? AND holder=?").bind(groupId, holder).run();
    written = false;
    await write(holder, before);
    written = true;
    await commit(holder, 'remove', email, 'removed', true);
    return 'revoked-during-add';
   }
   await release(holder);
   return 'added';
  } catch (error) {
   if (error.code === 'drift') throw error;
   if (written || error.outcome === 'unknown') { await block(holder); if (error.outcome !== 'unknown') fail('record-failed', 'unknown'); }
   else await release(holder);
   throw error;
  }
 }

 return Object.freeze({
  add: email => change('add', email),
  remove: email => change('remove', email),
  // One-time setup: only an empty record with a placeholder-only group may start.
  async initialize() {
   if (!sameSet(await group.members(), [sentinel])) fail('not-empty');
   await db.prepare("INSERT OR IGNORE INTO access_group_state(group_id,status) VALUES(?,'idle')").bind(groupId).run();
  },
  pendingRemovals: pending,
  // Read-only view for the Owner and for a scheduled drift check.
  async status() {
   const row = await state();
   if (!row) fail('not-initialized');
   const view = { status: row.status, op: row.holder, action: row.action, email: row.email, pendingRemovals: await pending(),
    unsettled: (await db.prepare('SELECT op,action,email,at FROM access_group_unsettled WHERE group_id=? ORDER BY at,op').bind(groupId).all()).results };
   try { const before = await expected(); return { ...view, readable: true, ...difference(before, await group.members()) }; }
   catch (error) { if (!(error instanceof AccessGroupError)) throw error; return { ...view, readable: false }; }
  },
  // Never writes to Cloudflare. Unlocks only on proof: either no write was ever sent,
  // or the list that the sent write asked for is now what the group holds.
  async reconcile() {
   const row = await claim();
   if (!row) return { status: 'idle' };
   return claimed(row, async (before, actual, after) => {
    if (!row.writing) {
     if (!sameSet(actual, before)) return stayBlocked(row, before, actual, false);
     await release(row.holder);
     return { status: 'idle', applied: false };
    }
    if (sameSet(actual, after)) {
     await commit(row.holder, row.action, row.email, 'reconciled-applied', true);
     return { status: 'idle', applied: true };
    }
    // The write may still be on its way. Elapsed time and a single read prove nothing.
    return stayBlocked(row, before, actual, sameSet(actual, before));
   });
  },
  // Explicit Owner action for the one operation named by status().op. It only rolls
  // forward, so the recovery write and a late original ask for the same list.
  async recover(op) {
   if (typeof op !== 'string') fail('stale-operation');
   const row = await claim(op);
   if (!row) fail('stale-operation');
   return claimed(row, async (before, actual, after) => {
    if (!row.writing) { await block(row.holder); fail('use-reconcile'); }
    if (sameSet(actual, after)) {
     await commit(row.holder, row.action, row.email, 'reconciled-applied', true);
     return { status: 'idle', applied: true };
    }
    if (!sameSet(actual, before)) fail('drift');
    await db.prepare('INSERT OR IGNORE INTO access_group_unsettled(op,group_id,action,email,at) VALUES(?,?,?,?,?)')
     .bind(row.previous, groupId, row.action, row.email, now()).run();
    // Never write an address whose approval was withdrawn in the meantime.
    if (row.action === 'add' && !await approved(row.email)) {
     await release(row.holder);
     return { status: 'idle', applied: false, cancelled: true };
    }
    await write(row.holder, after);
    await commit(row.holder, row.action, row.email, row.action === 'add' ? 'recovered-added' : 'recovered-removed', true);
    return { status: 'idle', applied: true };
   });
  },
  // The Owner accepts that an unconfirmed write is over. An acknowledgement, not proof.
  async settle(op) {
   const item = await db.prepare('SELECT at FROM access_group_unsettled WHERE op=? AND group_id=?').bind(op, groupId).first();
   if (!item) fail('stale-operation');
   if (now() - item.at < quiet) fail('too-soon');
   if ((await state()).status !== 'idle') fail('busy');
   if (!sameSet(await group.members(), await expected())) fail('drift');
   await db.prepare('DELETE FROM access_group_unsettled WHERE op=? AND group_id=?').bind(op, groupId).run();
  },
 });
}
