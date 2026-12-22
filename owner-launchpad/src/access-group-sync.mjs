// Task 12B: the only path that changes the Access group. One change at a time per
// group across all Worker isolates, using a D1 row as the lock. NOT wired to a route.
// Rules: only add() may grant, and only from a fully clean record. Every other write
// can only take addresses away. "Eligible" has one definition, the access_eligible view:
// an approved member with no open regrant review. It is checked in the same D1 statement that
// records a write, and again in the one that releases the lock. Cloudflare applies a
// write later, so a revocation can land in between: it is corrected, and denial must
// come from the member database (app and sign-in check), never from the group alone.
// Removal order for callers: revoke in D1 first, then remove(), then end sessions.
import { AccessGroupError, sameSet, sentinel } from './access-group.mjs';

const quiet = 300; // seconds before a 'busy' lock may be taken over; never proof that a write is over
const IDLE = "UPDATE access_group_state SET status='idle',holder=NULL,action=NULL,email=NULL,writing=0,target=NULL,since=NULL WHERE group_id=? AND holder=?";
// True while any address in the list is not eligible. Binds: JSON list, sentinel, group.
const STALE = "EXISTS(SELECT 1 FROM json_each(?) j WHERE j.value<>? AND NOT EXISTS(SELECT 1 FROM access_eligible e WHERE e.group_id=? AND e.email=j.value))";
const fail = (code, outcome) => { throw new AccessGroupError(code, outcome); };

export function createAccessGroupSync({ db, group, groupId, now = () => Math.floor(Date.now() / 1000) }) {
 const state = () => db.prepare('SELECT * FROM access_group_state WHERE group_id=?').bind(groupId).first();
 const recorded = async () => (await db.prepare('SELECT email FROM access_group_members WHERE group_id=?').bind(groupId).all()).results.map(r => r.email);
 const writes = async () => (await db.prepare('SELECT op,action,email,at,settled_at FROM access_group_unsettled WHERE group_id=? ORDER BY at,op').bind(groupId).all()).results;
 const unsettled = async () => (await writes()).filter(w => w.settled_at === null);
 const dropped = async () => (await db.prepare('SELECT email,at FROM access_group_dropped WHERE group_id=? AND cleared_at IS NULL ORDER BY at,email').bind(groupId).all()).results;
 const revision = async () => (await db.prepare('SELECT n FROM access_revision WHERE id=1').first()).n;
 // The authoritative list of who may hold access right now. Owners are never in it.
 const eligible = async () => new Set((await db.prepare('SELECT email FROM access_eligible WHERE group_id=?').bind(groupId).all()).results.map(r => r.email));
 const isOwner = email => db.prepare("SELECT 1 AS ok FROM members WHERE lower(recipient)=? AND role='owner'").bind(email).first();

 const release = holder => db.prepare(IDLE).bind(groupId, holder).run();
 const block = holder => db.prepare("UPDATE access_group_state SET status='blocked',since=? WHERE group_id=? AND holder=?").bind(now(), groupId, holder).run();

 // Stores the intended list before sending it, only if everyone on it is still approved.
 async function write(holder, list, progress) {
  const text = JSON.stringify(list);
  const marked = await db.prepare(`UPDATE access_group_state SET writing=1,target=?,since=? WHERE group_id=? AND holder=? AND NOT ${STALE} RETURNING holder`)
   .bind(text, now(), groupId, holder, text, sentinel, groupId).first();
  if (!marked) fail((await state()).holder === holder ? 'approval-changed' : 'lock-lost');
  progress.sent = true;
  await group.replace(list);
 }
 // Notes, from the record itself, every approved address on file that `present` lacks,
 // other than the one this operation was asked to remove. Never from memory held by one
 // request, so an interrupted removal cannot lose the requirement for a new approval.
 const noteLost = (holder, requested, present) => db.prepare(`INSERT OR IGNORE INTO access_group_dropped(group_id,email,holder,at)
   SELECT g.group_id,g.email,?,? FROM access_group_members g WHERE g.group_id=? AND g.email<>?
   AND g.email NOT IN (SELECT value FROM json_each(?))
   AND EXISTS(SELECT 1 FROM members m WHERE m.recipient=g.email AND m.role='member' AND m.status IN ('pending','active'))
   AND EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)`)
  .bind(holder, now(), groupId, requested, JSON.stringify(present), groupId, holder);
 // Records a confirmed list while this holder owns the lock. Releases the lock only if
 // everyone on the list is still approved; returns false when it did not.
 async function commit(holder, action, email, result, list) {
  const owns = 'EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)';
  const step = crypto.randomUUID(), text = JSON.stringify(list);
  await db.batch([
   noteLost(holder, email, list),
   db.prepare(`DELETE FROM access_group_members WHERE group_id=? AND ${owns}`).bind(groupId, groupId, holder),
   ...list.filter(e => e !== sentinel).map(e => db.prepare(`INSERT INTO access_group_members(group_id,email) SELECT ?,? WHERE ${owns}`).bind(groupId, e, groupId, holder)),
   db.prepare(`INSERT INTO access_group_log(group_id,holder,step,action,email,result,at) SELECT ?,?,?,?,?,?,? WHERE ${owns}`)
    .bind(groupId, holder, step, action, email, result, now(), groupId, holder),
   db.prepare(`${IDLE} AND NOT ${STALE}`).bind(groupId, holder, text, sentinel, groupId),
  ]);
  if (!await db.prepare('SELECT 1 AS ok FROM access_group_log WHERE step=?').bind(step).first()) fail('lock-lost', 'unknown');
  return (await state()).holder !== holder;
 }
 const approvedOnly = async list => { const ok = await eligible(); return list.filter(e => e === sentinel || ok.has(e)); };
 // Writes and records until the list on file contains only approved members. A change
 // of approval mid-way leads to a smaller list; only the first add may not shrink.
 async function converge(holder, { action, email, list, result, progress }) {
  for (let attempt = 0; attempt < 4; attempt++) {
   try { await write(holder, list, progress); }
   catch (error) {
    if (error.code !== 'approval-changed' || (action === 'add' && !progress.sent)) throw error;
    list = await approvedOnly(list);
    continue;
   }
   if (await commit(holder, action, email, result, list)) return list;
   action = 'remove'; result = 'removed';
   list = await approvedOnly(list);
  }
  fail('approvals-changing', 'unknown');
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
  const holder = await claimIdle('add', email), progress = { sent: false };
  try {
   if (await isOwner(email)) fail('recipient');
   if ((await dropped()).some(d => d.email === email)) fail('regrant-not-approved');
   const ok = await eligible();
   if (!ok.has(email)) fail('not-approved');
   if ((await unsettled()).length) fail('unsettled');
   const mine = await recorded(), before = [sentinel, ...mine], actual = await group.members();
   if (!sameSet(actual, before)) { await block(holder); fail('drift'); }
   if (!mine.every(e => ok.has(e))) fail('removals-pending');
   if (mine.includes(email)) { await release(holder); return 'unchanged'; }
   const list = await converge(holder, { action: 'add', email, list: [...before, email], result: 'added', progress });
   return list.includes(email) ? 'added' : 'revoked-during-add';
  } catch (error) {
   if (error.code === 'drift') throw error;
   // A definite 'unchanged' outcome from the client means nothing was sent.
   if (progress.sent && !(error instanceof AccessGroupError && error.outcome === 'unchanged')) {
    await block(holder);
    if (error.outcome !== 'unknown') fail('record-failed', 'unknown');
   } else await release(holder);
   // Approval was withdrawn before anything was sent.
   if (error.code === 'approval-changed' && !progress.sent) fail('not-approved');
   throw error;
  }
 }

 // Strictly shrinking write: what the group holds AND we recorded AND is still approved,
 // minus the named address. It can never restore or grant anything.
 async function shrink(holder, email) {
  const progress = { sent: false };
  try {
   if (await isOwner(email)) fail('recipient');
   const actual = await group.members();
   // Stored before anything else is written: approved, on file, but Cloudflare no longer
   // lists them. They stay off until the Owner separately approves a new grant.
   await noteLost(holder, email, actual).run();
   const ok = await eligible(), mine = await recorded();
   const list = [sentinel, ...actual.filter(e => e !== sentinel && e !== email && mine.includes(e) && ok.has(e))];
   const changed = mine.includes(email) || actual.includes(email) || !sameSet(actual, list);
   const change = { action: 'remove', email, list, result: 'removed', progress };
   if (!sameSet(actual, list)) await converge(holder, change);
   else if (changed || !sameSet(list, [sentinel, ...mine])) {
    if (!await commit(holder, 'remove', email, 'removed', list)) await converge(holder, { ...change, list: await approvedOnly(list) });
   } else await release(holder);
   return changed ? 'removed' : 'unchanged';
  } catch (error) {
   if (progress.sent) { await block(holder); if (error.outcome !== 'unknown') fail('record-failed', 'unknown'); }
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
  // Read-only. Only state 'clean' may be presented as healthy, and it describes what was
  // seen at observedAt: it cannot promise that an earlier write will not still arrive.
  async status() {
   for (let attempt = 1; ; attempt++) {
    const started = await revision();
    let actual = null;
    try { actual = await group.members(); } catch (error) { if (!(error instanceof AccessGroupError)) throw error; }
    const row = await state();
    if (!row) fail('not-initialized');
    const all = await writes(), open = all.filter(w => w.settled_at === null), lost = await dropped();
    const before = [sentinel, ...await recorded()], pendingRemovals = await revokedAmong(actual ?? []);
    const stable = await revision() === started;
    if (!stable && attempt < 3) continue;
    const missing = actual ? before.filter(e => !actual.includes(e)) : [], extra = actual ? actual.filter(e => !before.includes(e)) : [];
    const health = !actual ? 'unknown' : !stable ? 'changing' : row.status !== 'idle' || open.length ? 'blocked'
     : missing.length || extra.length ? 'drift' : pendingRemovals.length ? 'removals-pending' : lost.length ? 'regrant-review' : 'clean';
    return { state: health, readable: !!actual, observedAt: now(), status: row.status, op: row.holder, action: row.action, email: row.email,
     unsettled: open, acknowledged: all.filter(w => w.settled_at !== null), dropped: lost, pendingRemovals, missing, extra };
   }
  },
  // Separate Owner approval to add back someone a removal found missing. It only closes
  // the review; add() must still grant. So it needs the old entry gone from both the
  // record and Cloudflare: otherwise closing the review would itself restore access.
  async approveRegrant(email) {
   if (!group.allowed(email)) fail('recipient');
   const holder = await claimIdle('add', email);
   try {
    if (!(await dropped()).some(d => d.email === email)) fail('no-open-review');
    if ((await group.members()).includes(email)) fail('removals-pending');
    const done = await db.prepare(`UPDATE access_group_dropped SET cleared_at=? WHERE group_id=? AND email=? AND cleared_at IS NULL
      AND EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?)
      AND EXISTS(SELECT 1 FROM members m WHERE m.recipient=access_group_dropped.email AND m.role='member' AND m.status IN ('pending','active'))
      AND NOT EXISTS(SELECT 1 FROM access_group_members g WHERE g.group_id=access_group_dropped.group_id AND g.email=access_group_dropped.email) RETURNING id`)
     .bind(now(), groupId, email, groupId, holder).first();
    if (!done) fail((await recorded()).includes(email) ? 'removals-pending' : 'not-approved');
   } finally { await release(holder); }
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
     if (sameSet(actual, list) && list.every(e => e === sentinel || ok.has(e))
      && await commit(holder, row.action, row.email, 'reconciled-applied', list)) return { status: 'idle', applied: true };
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
  // The Owner accepts that an unconfirmed write is over. An acknowledgement, not proof:
  // the record is kept and status() keeps comparing the real group.
  async settle(op) {
   const item = await db.prepare('SELECT email,at FROM access_group_unsettled WHERE op=? AND group_id=? AND settled_at IS NULL').bind(op, groupId).first();
   if (!item) fail('stale-operation');
   if (now() - item.at < quiet) fail('too-soon');
   const holder = await claimIdle('remove', item.email);
   try {
    const ok = await eligible(), mine = await recorded(), list = [sentinel, ...mine];
    if (!sameSet(await group.members(), list)) fail('drift');
    if (!mine.every(e => ok.has(e))) fail('removals-pending');
    const text = JSON.stringify(list), at = now();
    // Acknowledged only while this caller still owns the lock and approvals still hold.
    const done = await db.prepare(`UPDATE access_group_unsettled SET settled_at=? WHERE op=? AND group_id=? AND settled_at IS NULL
      AND EXISTS(SELECT 1 FROM access_group_state WHERE group_id=? AND holder=?) AND NOT ${STALE} RETURNING op`)
     .bind(at, op, groupId, groupId, holder, text, sentinel, groupId).first();
    if (!done) fail('changed');
   } finally { await release(holder); }
  },
 });
}
