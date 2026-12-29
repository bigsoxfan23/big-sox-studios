// Private Worker: no web address. It holds the full Resend key and does two jobs:
// add a confirmed subscriber, and send the approved issue on Thursday morning.
// It has no way to read, list or export subscribers.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { DAY, FROM, REPLY_TO, SITE, reject, resend, validEmail } from './shared.mjs';

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const UNSUBSCRIBE = '{{{RESEND_UNSUBSCRIBE_URL}}}';
const CONTACT_CAP = 950; // Resend's free plan stops newsletters above 1,000.
const FULL_KEY = 'RESEND_FULL_KEY';

export async function hasRoom(env, options) {
  const { used } = (await resend(env, FULL_KEY, 'GET', '/usage', undefined, options)).contacts ?? {};
  if (!Number.isInteger(used) || used < 0) throw reject(503, 'usage');
  return used < CONTACT_CAP;
}
export async function addSubscriber(env, email, options) {
  if (!validEmail(email) || !UUID.test(env.SEGMENT_ID ?? '')) throw reject(503, 'configuration');
  const path = `/contacts/${encodeURIComponent(email)}`;
  let exists = true;
  try { await resend(env, FULL_KEY, 'GET', path, undefined, options); }
  catch (error) { if (error.upstream !== 404) throw error; exists = false; }
  if (exists) {
    // Someone who left and has now confirmed again is welcome back.
    await resend(env, FULL_KEY, 'PATCH', path, { unsubscribed: false }, options);
    await resend(env, FULL_KEY, 'POST', `${path}/segments/${env.SEGMENT_ID}`, {}, options);
  } else {
    await resend(env, FULL_KEY, 'POST', '/contacts', { email, unsubscribed: false, segments: [{ id: env.SEGMENT_ID }] }, options);
  }
  return 'added';
}

// Remembers what was sent, so no issue and no Thursday is ever used twice.
export class SendLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS sends (day TEXT PRIMARY KEY, issue TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL)');
  }
  history() { return this.sql.exec('SELECT day, issue, kind, state FROM sends ORDER BY day').toArray(); }
  reserve(day, issue, kind) {
    const taken = kind === 'issue' ? this.sql.exec("SELECT 1 FROM sends WHERE day = ? OR (kind = 'issue' AND issue = ?)", day, issue) : this.sql.exec('SELECT 1 FROM sends WHERE day = ?', day);
    if (taken.toArray().length) return false;
    this.sql.exec('INSERT INTO sends (day, issue, kind, state) VALUES (?, ?, ?, ?)', day, issue, kind, kind === 'skip' ? 'skipped' : 'reserved');
    return true;
  }
  mark(day, state) { this.sql.exec('UPDATE sends SET state = ? WHERE day = ?', state, day); }
  // Only for a failure before the send request, when nothing can have gone out.
  release(day) { this.sql.exec("DELETE FROM sends WHERE day = ? AND state = 'reserved'", day); }
}

export function studioClock(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, hour: Number(parts.hour) };
}

export function checkIssue(issue) {
  const good = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  const ready = issue && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(issue.id ?? '') && good(issue.subject, 150) && !/[\r\n]/.test(issue.subject) &&
    [issue.html, issue.text].every((body) => good(body, 90000) && body.split(UNSUBSCRIBE).length === 2 && !body.replace(UNSUBSCRIBE, '').includes('{{')) &&
    !issue.subject.includes('{{') && !/<script/i.test(issue.html);
  if (!ready) throw reject(503, 'issue');
  return issue;
}

// This week's approved issue, or a quiet-week note, or nothing.
export function choose(feed, history, day) {
  if (feed?.version !== 1 || !Array.isArray(feed.issues) || !Array.isArray(feed.quiet)) throw reject(503, 'feed');
  const today = feed.issues.filter((issue) => issue?.sendOn === day);
  if (today.length > 1) throw reject(503, 'feed');
  if (today.length) return { kind: 'issue', issue: checkIssue(today[0]) };
  const last = history.filter((row) => row.day < day).at(-1);
  const lastWasQuiet = last?.kind === 'quiet' && Date.parse(day) - Date.parse(last.day) <= 8 * DAY;
  if (lastWasQuiet || !feed.quiet.length) return { kind: 'skip', issue: { id: 'none' } };
  const lastUsed = (note) => history.findLast((row) => row.kind === 'quiet' && row.issue === note.id)?.day ?? '';
  const [note] = feed.quiet.map(checkIssue).sort((a, b) => lastUsed(a).localeCompare(lastUsed(b)));
  return { kind: 'quiet', issue: note };
}

export async function sendWeekly(env, time, options) {
  const { day, weekday, hour } = studioClock(time);
  if (env.SEND_ENABLED !== 'true' || weekday !== 'Thu' || hour !== 9) return 'not_now';
  if (!UUID.test(env.SEGMENT_ID ?? '')) throw reject(503, 'configuration');
  const ledger = env.LEDGER.get(env.LEDGER.idFromName('weekly'));
  const history = await ledger.history();
  if (history.some((row) => row.day === day)) return 'already_done';
  const response = await env.SITE.fetch(`${SITE}/newsletter/feed.json`);
  if (response.status !== 200) throw reject(503, 'feed');
  let feed;
  try { feed = await response.json(); } catch { throw reject(503, 'feed'); }
  const { kind, issue } = choose(feed, history, day);
  if (!(await ledger.reserve(day, issue.id, kind))) return 'already_done';
  if (kind === 'skip') return 'skipped';
  let draft;
  try {
    // Creating makes a draft only. Nothing is sent until the second request.
    draft = await resend(env, FULL_KEY, 'POST', '/broadcasts', { segment_id: env.SEGMENT_ID, from: FROM, reply_to: REPLY_TO, name: `${day} ${issue.id}`, subject: issue.subject, html: issue.html, text: issue.text }, options);
    if (!UUID.test(draft?.id ?? '')) throw reject(503, 'draft');
  } catch (error) { await ledger.release(day); throw error; }
  // From here an unclear answer means "maybe sent", so it is never tried again.
  await ledger.mark(day, 'sending');
  await resend(env, FULL_KEY, 'POST', `/broadcasts/${draft.id}/send`, {}, options);
  await ledger.mark(day, 'sent');
  return 'sent';
}

export class Subscribers extends WorkerEntrypoint {
  hasRoom() { return hasRoom(this.env); }
  add(email) { return addSubscriber(this.env, email); }
}
export default {
  fetch: () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }),
  async scheduled(event, env) {
    try { console.log('newsletter_keeper', await sendWeekly(env, event.scheduledTime)); }
    catch (error) { console.error('newsletter_keeper', error.reason ?? 'internal'); }
  }
};
