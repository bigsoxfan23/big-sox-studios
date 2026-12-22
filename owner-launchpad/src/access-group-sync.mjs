// Task 12B: the only path that changes the Access group. One change at a time per
// group across all Worker isolates, using a D1 row as the lock. NOT wired to a route.
// Rules: only add() may grant, and only from a fully clean record. Every other write
// can only take addresses away, and every written address is an approved member.
// Removal order for callers: revoke in D1 first, then remove(), then end sessions.
import { AccessGroupError, sameSet, sentinel } from './access-group.mjs';

const quiet = 300; // seconds before a 'busy' lock may be taken over; never proof that a write is over
const IDLE = "UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,target=NULL,since=NULL WHERE group_id=? AND holder=?";
const fail = (code, outcome) => { throw new AccessGroupError(code, outcome); };

export function createAccessGroupSync({ db, group, groupId, now = () => Math.floor(Date.now() / 1000) }) {
 const state = () => db.prepare('SELECT * FROM access_group_state WHERE group_id=?').bind(groupId).first();
 const recorded = async () => (await db.prepare('SELECT email FROM access_group_members WHERE group_id=?').bind(groupId).all()).results.map(r => r.email);
 const unsettled = async () => (await db.prepare('SELECT op,action,email,at FROM access_group_unsettled WHERE group_id=? ORDER BY at,op').bind(groupId).all()).results;
 // The authoritative list of who may hold access right now. Owners are never in it.
 const eligible = async () => new Set((await db.prepare("SELECT recipient FROM members WHERE role='member' AND status IN ('pending','active')").all()).results.map(r => r.recipient));
 const isOwner = email => db.prepare("SELECT 1 AS ok FROM members WHERE lower(recipient)=? AND role='owner'").bind(email).first();

 const release = holder => db.prepare(IDLE).bind(groupId, holder).run();
 const block = holder => db.prepare("UPDATE access_group_state SET status='blocked',since=? WHERE group_id=? AND holder=?").bind(now(), groupId, holder).run();

 // Stores the intended list before sending it, so every later check knows what was asked.
 async function write(holder, list) {
  const marked = await db.prepare('UPDATE access_group_state SET writing=1,target=?,since=? WHERE group_id=? AND holder=? RETURNING holder')
   .bind(JSON.stringify(list), now(), groupId, holder).first();
  if (!marked) fail('lock-lost');
  await group.replace(list);
 }
 // Records a confirmed list, only while this holder still owns the lock.
 async function commit(holder, action, email, result, list, done) {
  const owns = 'EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)';
  const statements = [
   db.prepare(`DELETE FROM access_group_members WHERE group_id=? AND ${owns}`).bind(groupId, groupId, holder),
   ...list.filter(e => e !== sentinel).map(e => db.prepare(`INSERT INTO access_group_members(group_id,email) SELECT ?,? WHERE ${owns}`).bind(groupId, e, groupId, holder)),
   db.prepare(`INSERT INTO access_group_log(group_id,holder,action,email,result,at) SELECT ?,?,?,?,?,? WHERE ${owns}`)
    .bind(groupId, holder, action, email, result, now(), groupId, holder),
  ];
  if (done) statements.push(db.prepare(IDLE).bind(groupId, holder));
  await db.batch(statements);
  if (!await db.prepare('SELECT 1 AS ok FROM access_group_log WHERE holder=? AND result=?').bind(holder, result).first()) fail('lock-lost', 'unknown');
 }

 async function claimIdle(action, email) {
  const holder = crypto.randomUUID();
  const taken = await db.prepare("UPDATE access_group_state SET status='busy',holder=?,action=?,email=?,writing=0,target=NULL,since=? WHERE group_id=? AND status='idle' RETURNING holder")
   .bind(holder, action, email, now(), groupId).first();
  if (!taken) { const row = await state(); fail(row ? (row.status === 'blocked' ? 'blocked' : 'busy') : 'not-initialized'); }
  return holder;
 }
 // Takes over an unfinished operation; exactly one caller wins. With `next`, the old
 // write intention is moved to the unsettled list in the same transaction.
 async function takeOver(row, next) {
  if (row.status === 'busy' && now() - row.since < quiet) fail('too-soon');
  const holder = crypto.randomUUID();
  const same = 'group_id=? AND holder=? AND status=? AND since=?';
  const match = [groupId, row.holder, row.status, row.since];
  const statements = next ? [
   db.prepare(`INSERT OR IGNORE INTO access_group_unsettled(op,group_id,action,email,at) SELECT holder,group_id,action,email,? FROM access_group_state WHERE ${same} AND writing=1`).bind(now(), ...match),
   db.prepare(`UPDATE access_group_state SET status='busy',holder=?,action=?,email=?,writing=0,target=NULL,since=? WHERE ${same}`).bind(holder, next.action, next.email, now(), ...match),
  ] : [db.prepare(`UPDATE access_group_state SET status='busy',holder=?,since=? WHERE ${same}`).bind(holder, now(), ...match)];
  await db.batch(statements);
  if ((await state()).holder !== holder) fail('busy');
  return holder;
 }

 async function add(email) {
  if (!group.allowed(email)) fail('recipient');
  const holder = await claimIdle('add', email);
  let sent = false;
  try {
   if (await isOwner(email)) fail('recipient');
   let ok = await eligible();
   if (!ok.has(email)) fail('not-approved');
   if ((await unsettled()).length) fail('unsettled');
   const mine = await recorded(), before = [sentinel, ...mine], actual = await group.members();
   if (!sameSet(actual, before)) { await block(holder); fail('drift'); }
   if (!mine.every(e => ok.has(e))) fail('removals-pending');
   if (mine.includes(email)) { await release(holder); return 'unchanged'; }
   const after = [...before, email];
   sent = true;
   await write(holder, after);
   await commit(holder, 'add', email, 'added', after, false);
   // Approvals may have changed while the write was in flight.
   ok = await eligible();
   const keep = after.filter(e => e === sentinel || ok.has(e));
   if (keep.length === after.length) { await release(holder); return 'added'; }
   await write(holder, keep);
   await commit(holder, 'remove', email, 'removed', keep, true);
   return keep.includes(email) ? 'added' : 'revoked-during-add';
  } catch (error) {
   if (error.code === 'drift') throw error;
   // A definite 'unchanged' outcome from the client means nothing was sent.
   if (sent && !(error instanceof AccessGroupError && error.outcome === 'unchanged')) {
    await block(holder);
    if (error.outcome !== 'unknown') fail('record-failed', 'unknown');
   } else await release(holder);
   throw error;
  }
 }

 // Strictly shrinking write: what the group holds AND we recorded AND is still approved,
 // minus the named address. It can never restore or grant anything.
 async function shrink(holder, email) {
  let sent = false;
  try {
   if (await isOwner(email)) fail('recipient');
   const ok = await eligible(), mine = await recorded(), actual = await group.members();
   const list = [sentinel, ...actual.filter(e => e !== sentinel && e !== email && mine.includes(e) && ok.has(e))];
   const changed = mine.includes(email) || actual.includes(email) || !sameSet(actual, list);
   if (!sameSet(actual, list)) { sent = true; await write(holder, list); }
   if (changed || !sameSet(list, [sentinel, ...mine])) await commit(holder, 'remove', email, 'removed', list, true);
   else await release(holder);
   return changed ? 'removed' : 'unchanged';
  } catch (error) {
   if (sent) { await block(holder); if (error.outcome !== 'unknown') fail('record-failed', 'unknown'); }
   else await release(holder);
   throw error;
  }
 }
 // Removals do not wait behind an unconfirmed or failed operation.
 async function remove(email) {
  if (!group.allowed(email)) fail('recipient');
  const row = await state();
  if (!row) fail('not-initialized');
  if (row.status === 'busy' && now() - row.since < quiet) fail('busy');
  return shrink(row.status === 'idle' ? await claimIdle('remove', email) : await takeOver(row, { action: 'remove', email }), email);
 }

 // Observed provider addresses count as much as our own records.
 async function revokedAmong(actual) {
  const ok = await eligible(), row = await state();
  const all = [...actual.filter(e => e !== sentinel), ...await recorded(), ...(await unsettled()).map(u => u.email), ...(row?.email ? [row.email] : [])];
  return [...new Set(all)].filter(e => !ok.has(e)).sort();
 }

 return Object.freeze({
  add,
  remove,
  // One-time setup: only an empty record with a placeholder-only group may start.
  async initialize() {
   if (!sameSet(await group.members(), [sentinel])) fail('not-empty');
   await db.prepare("INSERT OR IGNORE INTO access_group_state(group_id,status) VALUES(?,'idle')").bind(groupId).run();
  },
  // Throws if Cloudflare cannot be read: an unknown group is never "nothing to remove".
  pendingRemovals: async () => revokedAmong(await group.members()),
  // Read-only. Only state 'clean' may be presented as healthy.
  async status() {
   let actual = null;
   try { actual = await group.members(); } catch (error) { if (!(error instanceof AccessGroupError)) throw error; }
   // Records are read after the provider, so a change in flight shows as blocked.
   const row = await state();
   if (!row) fail('not-initialized');
   const open = await unsettled(), view = { status: row.status, op: row.holder, action: row.action, email: row.email, unsettled: open };
   const pendingRemovals = await revokedAmong(actual ?? []);
   if (!actual) return { ...view, state: 'unknown', readable: false, pendingRemovals };
   const before = [sentinel, ...await recorded()];
   const missing = before.filter(e => !actual.includes(e)), extra = actual.filter(e => !before.includes(e));
   const health = row.status !== 'idle' || open.length ? 'blocked' : missing.length || extra.length ? 'drift' : pendingRemovals.length ? 'removals-pending' : 'clean';
   return { ...view, state: health, readable: true, missing, extra, pendingRemovals };
  },
  // Never writes to Cloudflare. Unlocks only on proof: no write was sent and the group
  // is as recorded, or the stored intended list is there and everyone on it is approved.
  async reconcile() {
   const row = await state();
   if (!row) fail('not-initialized');
   if (row.status === 'idle') return { status: 'idle' };
   const holder = await takeOver(row);
   try {
    const actual = await group.members();
    if (!row.writing) {
     if (sameSet(actual, [sentinel, ...await recorded()])) { await release(holder); return { status: 'idle', applied: false }; }
    } else {
     const list = JSON.parse(row.target), ok = await eligible();
     if (sameSet(actual, list) && list.every(e => e === sentinel || ok.has(e))) {
      await commit(holder, row.action, row.email, 'reconciled-applied', list, true);
      return { status: 'idle', applied: true };
     }
    }
    // A write may still be on its way. Elapsed time and a single read prove nothing.
    await block(holder);
    return { status: 'blocked', op: holder, needsRecovery: true };
   } catch (error) { await block(holder); throw error; }
  },
  // Explicit Owner action for the operation named by status().op. It never completes
  // a grant: the operation's address is removed, and the old write stays unsettled.
  async recover(op) {
   const row = await state();
   if (!row) fail('not-initialized');
   if (typeof op !== 'string' || row.status === 'idle' || row.holder !== op) fail('stale-operation');
   if (!row.writing) fail('use-reconcile');
   return shrink(await takeOver(row, { action: 'remove', email: row.email }), row.email);
  },
  // The Owner accepts that an unconfirmed write is over. An acknowledgement, not proof;
  // status() keeps comparing the real group afterwards.
  async settle(op) {
   const item = await db.prepare('SELECT email,at FROM access_group_unsettled WHERE op=? AND group_id=?').bind(op, groupId).first();
   if (!item) fail('stale-operation');
   if (now() - item.at < quiet) fail('too-soon');
   const holder = await claimIdle('remove', item.email);
   try {
    const ok = await eligible(), mine = await recorded();
    if (!sameSet(await group.members(), [sentinel, ...mine])) fail('drift');
    if (!mine.every(e => ok.has(e))) fail('removals-pending');
    await db.batch([db.prepare('DELETE FROM access_group_unsettled WHERE op=? AND group_id=?').bind(op, groupId), db.prepare(IDLE).bind(groupId, holder)]);
   } catch (error) { await release(holder); throw error; }
  },
 });
}
