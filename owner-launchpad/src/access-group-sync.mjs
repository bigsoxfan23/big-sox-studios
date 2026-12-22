// Task 12B: the only path that changes the Access group. One change at a time per
// group across all Worker isolates, using a D1 row as the lock. NOT wired to a route.
// Revocation order for callers: revoke in D1 first (the app denies at once), then
// remove() here, then end Access sessions. Group removal alone ends no session.
import { AccessGroupError, sameSet, sentinel } from './access-group.mjs';

const quiet = 300; // seconds; far longer than the three 10 s provider calls of one change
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
  if (release) statements.push(db.prepare("UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,since=NULL WHERE group_id=? AND holder=?").bind(groupId, holder));
  await db.batch(statements);
  if (!await db.prepare('SELECT 1 AS ok FROM access_group_log WHERE holder=? AND result=?').bind(holder, result).first()) fail('lock-lost', 'unknown');
 }
 const release = holder => db.prepare("UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,since=NULL WHERE group_id=? AND holder=?").bind(groupId, holder).run();
 const block = holder => db.prepare("UPDATE access_group_state SET status='blocked',since=? WHERE group_id=? AND holder=?").bind(now(), groupId, holder).run();

 async function write(holder, emails) {
  const marked = await db.prepare('UPDATE access_group_state SET writing=1,since=? WHERE group_id=? AND holder=? RETURNING holder').bind(now(), groupId, holder).first();
  if (!marked) fail('lock-lost');
  await group.replace(emails);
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
   const after = action === 'add' ? [...before, email] : before.filter(e => e !== email);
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
  // Addresses still listed for someone who is no longer approved (e.g. remove() hit 'busy').
  async pendingRemovals() {
   return (await db.prepare(`SELECT g.email FROM access_group_members g WHERE g.group_id=? AND NOT EXISTS(
    SELECT 1 FROM members m WHERE m.recipient=g.email AND m.role='member' AND m.status IN ('pending','active'))`).bind(groupId).all()).results.map(r => r.email);
  },
  // Owner-triggered. Only reads Cloudflare; unlocks D1 when the group matches a known state.
  async reconcile() {
   const row = await state();
   if (!row) fail('not-initialized');
   if (row.status === 'idle') return { status: 'idle' };
   if (now() - row.since < quiet) fail('too-soon');
   const before = await expected(), actual = await group.members();
   const after = row.action === 'add' ? [...new Set([...before, row.email])] : before.filter(e => e !== row.email);
   if (sameSet(actual, before)) {
    await db.batch([
     db.prepare("INSERT INTO access_group_log(group_id,holder,action,email,result,at) SELECT ?,?,?,?,'reconciled-not-applied',? WHERE EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)")
      .bind(groupId, row.holder, row.action, row.email, now(), groupId, row.holder),
     db.prepare("UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,since=NULL WHERE group_id=? AND holder=?").bind(groupId, row.holder),
    ]);
    return { status: 'idle', applied: false };
   }
   // Only a change that reached the write step can explain the new list.
   if (row.writing && sameSet(actual, after)) {
    await commit(row.holder, row.action, row.email, 'reconciled-applied', true);
    return { status: 'idle', applied: true };
   }
   return { status: 'blocked', missing: before.filter(e => !actual.includes(e)), extra: actual.filter(e => !before.includes(e)) };
  },
 });
}
