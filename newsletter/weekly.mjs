// The weekly send, on Thursday in Austin. An issue must be merged by 8:30 AM. From 8:00 to 9:00
// the approved issue is read from GitHub's main branch and locked. From 9:00 to 10:00 only that
// exact version can go out.
import { DurableObject } from 'cloudflare:workers';
import { canSend, emailDigest, issueEmail, quietEmail } from '../src/lib/newsletter-email.mjs';
import { DAY, FROM, FULL_KEY, REPLY_TO, SITE, UUID, reject, resend } from './shared.mjs';

const OWNER = 'bigsoxfan23', REPO = `${OWNER}/big-sox-studios`;
const ISSUES = 'src/content/newsletter', NOTES = 'src/data/newsletter-quiet.json';
const MARGIN = 15000; // The send request may take ten seconds, so none starts this close to ten o'clock.

function austin(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, clock: `${parts.hour}:${parts.minute}` };
}
// The moment an Austin clock shows this time, in winter or summer.
const moment = (day, clock) => ['-06:00', '-05:00'].map((offset) => Date.parse(`${day}T${clock}:00${offset}`)).find((time) => austin(time).clock === clock);
// What may happen right now: 'lock', 'send' or nothing. Always the real time.
export function phase() {
  const now = Date.now(), { day, weekday } = austin(now);
  if (weekday !== 'Thu' || now < moment(day, '08:00') || now >= moment(day, '10:00') - MARGIN) return { day, doing: null };
  return { day, doing: now < moment(day, '09:00') ? 'lock' : 'send' };
}

// Remembers what was locked and sent. It checks the real clock itself.
export class SendLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS sends (day TEXT PRIMARY KEY, issue TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS locked (day TEXT PRIMARY KEY, kind TEXT NOT NULL, issue TEXT NOT NULL, digest TEXT NOT NULL, email TEXT NOT NULL)');
  }
  open(day, doing) { const now = phase(); return now.day === day && now.doing === doing; }
  history() { return this.sql.exec('SELECT day, issue, kind, state FROM sends ORDER BY day').toArray(); }
  lock(day, { kind, id, digest, email }) {
    if (!this.open(day, 'lock')) return false;
    this.sql.exec('DELETE FROM locked WHERE day <> ?', day);
    this.sql.exec('INSERT OR REPLACE INTO locked (day, kind, issue, digest, email) VALUES (?, ?, ?, ?, ?)', day, kind, id, digest, JSON.stringify(email));
    return true;
  }
  locked(day) {
    const row = this.sql.exec('SELECT * FROM locked WHERE day = ?', day).toArray()[0];
    return row ? { kind: row.kind, id: row.issue, digest: row.digest, email: JSON.parse(row.email) } : null;
  }
  reserve(day, { kind, id }) {
    if (!this.open(day, 'send') || this.sql.exec("SELECT 1 FROM sends WHERE day = ? OR (kind = 'issue' AND issue = ?)", day, id).toArray().length) return false;
    this.sql.exec('INSERT INTO sends (day, issue, kind, state) VALUES (?, ?, ?, ?)', day, id, kind, kind === 'skip' ? 'skipped' : 'reserved');
    return true;
  }
  // The point of no return. A late or repeated run is refused here, whatever came before.
  begin(day) {
    if (!this.open(day, 'send')) return false;
    return this.sql.exec("UPDATE sends SET state = 'sending' WHERE day = ? AND state = 'reserved' RETURNING day", day).toArray().length === 1;
  }
  sent(day) { this.sql.exec("UPDATE sends SET state = 'sent' WHERE day = ?", day); }
  // The send request was never made. The day stays used, so nothing tries again.
  notSent(day) { this.sql.exec("UPDATE sends SET state = 'not_sent' WHERE day = ? AND state = 'sending'", day); }
  // Only before the point of no return.
  release(day) { this.sql.exec("DELETE FROM sends WHERE day = ? AND state = 'reserved'", day); }
}

async function github(env, path) {
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
      redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'bss-newsletter-keeper', ...(env.GITHUB_READ_TOKEN ? { Authorization: `Bearer ${env.GITHUB_READ_TOKEN}` } : {}) }
    });
    if (response.status === 200) return await response.json();
  } catch { /* Reported below, without details. */ }
  await response?.body?.cancel().catch(() => {});
  throw reject(503, 'github');
}

// The latest change to a path on main must have come in through a pull request that Greg's
// account merged into main, by 8:30 AM Austin time that day. GitHub's own merge time decides.
// A direct change to main does not count as approval.
async function approvedChange(env, head, path, day) {
  const [change] = await github(env, `commits?sha=${head}&path=${path}&per_page=1`);
  if (!/^[a-f0-9]{40}$/.test(change?.sha ?? '')) throw reject(503, 'approval');
  const merged = (await github(env, `commits/${change.sha}/pulls`)).find((pull) => pull.merged_at && pull.base?.ref === 'main' && pull.base.repo?.full_name === REPO);
  if (!Number.isInteger(merged?.number)) throw reject(503, 'approval');
  const pull = await github(env, `pulls/${merged.number}`), at = Date.parse(pull.merged_at);
  if (pull.merged !== true || pull.merged_by?.login !== OWNER || pull.base?.ref !== 'main' || pull.base.repo?.full_name !== REPO || !Number.isFinite(at)) throw reject(503, 'approval');
  if (!(at <= moment(day, '08:30'))) throw reject(503, 'after_cutoff');
}
async function approvedFile(env, head, path, day) {
  const [file] = await Promise.all([github(env, `contents/${path}?ref=${head}`), approvedChange(env, head, path, day)]);
  if (file.type !== 'file' || file.encoding !== 'base64') throw reject(503, 'issue');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(file.content.replace(/\s/g, '')), (c) => c.charCodeAt(0)))); }
  catch { throw reject(503, 'issue'); }
}

// The live site publishes a fingerprint of every email it built. It must match what is built
// here, so the content passed the site's checks, is live, and uses the same design.
async function matchesSite(env, id, digest) {
  const response = await env.SITE.fetch(`${SITE}/newsletter/seal.json`);
  let seal;
  try { seal = response.status === 200 ? await response.json() : null; } catch { seal = null; }
  if (seal?.version !== 1 || !Object.hasOwn(seal.emails ?? {}, id) || seal.emails[id] !== digest) throw reject(503, 'site_mismatch');
}

export function chooseQuiet(notes, history, day) {
  history = history.filter((row) => row.state !== 'not_sent');
  const last = history.filter((row) => row.day < day).at(-1);
  if (last?.kind === 'quiet' && Date.parse(day) - Date.parse(last.day) <= 8 * DAY) return null;
  const lastUsed = (note) => history.findLast((row) => row.kind === 'quiet' && row.issue === note.id)?.day ?? '';
  return [...notes].sort((a, b) => lastUsed(a).localeCompare(lastUsed(b)))[0] ?? null;
}

// What main says should go out today: this week's issue, a quiet-week note, or nothing.
async function approvedPlan(env, day, history) {
  const head = (await github(env, 'branches/main')).commit?.sha;
  if (!/^[a-f0-9]{40}$/.test(head ?? '')) throw reject(503, 'github');
  const files = await github(env, `contents/${ISSUES}?ref=${head}`);
  if (!Array.isArray(files)) throw reject(503, 'github');
  const today = files.filter(({ name }) => name.startsWith(day));
  if (today.length > 1) throw reject(503, 'issue');
  let kind = 'issue', email;
  try {
    if (today.length) {
      const id = today[0].name.replace(/\.json$/, ''), data = await approvedFile(env, head, `${ISSUES}/${today[0].name}`, day);
      if (data.sendOn !== day || !id.startsWith(`${day}-`)) throw reject(503, 'issue');
      email = issueEmail({ ...data, id });
    } else {
      // No issue counts as approved only if that was already so at the cutoff.
      await approvedChange(env, head, ISSUES, day);
      kind = 'quiet';
      const note = chooseQuiet((await approvedFile(env, head, NOTES, day)).notes, history, day);
      if (!note) return { kind: 'skip', id: 'none', digest: 'skip', email: null };
      email = quietEmail(note);
    }
  } catch (error) { throw error.reason ? error : reject(503, 'issue'); }
  if (!canSend(email)) throw reject(503, 'issue');
  const digest = await emailDigest(email);
  await matchesSite(env, email.id, digest);
  return { kind, id: email.id, digest, email };
}

const inTime = (day) => { const now = phase(); return now.day === day && now.doing === 'send'; };
export async function runWeekly(env) {
  // The real time decides, not the time the schedule says it should have run.
  const { day, doing } = phase();
  if (env.SEND_ENABLED !== 'true' || !doing) return 'not_now';
  if (!UUID.test(env.SEGMENT_ID ?? '') || !UUID.test(env.TOPIC_ID ?? '')) throw reject(503, 'configuration');
  const ledger = env.LEDGER.get(env.LEDGER.idFromName('weekly'));
  const history = await ledger.history();
  if (history.some((row) => row.day === day)) return 'already_done';
  if (doing === 'lock') return await ledger.lock(day, await approvedPlan(env, day, history)) ? 'locked' : 'not_now';

  const locked = await ledger.locked(day);
  if (!locked) throw reject(503, 'nothing_locked');
  // If main changed since the lock, neither version goes out: not the old one, and not the new one.
  const current = await approvedPlan(env, day, history);
  if (current.kind !== locked.kind || current.id !== locked.id || current.digest !== locked.digest) throw reject(503, 'changed_after_lock');
  if (!(await ledger.reserve(day, locked))) return 'already_done';
  if (locked.kind === 'skip') return 'skipped';
  let draft;
  try {
    // Creating makes a draft only. Nothing is sent until the second request.
    const { subject, html, text } = locked.email;
    draft = await resend(env, FULL_KEY, 'POST', '/broadcasts', { segment_id: env.SEGMENT_ID, topic_id: env.TOPIC_ID, from: FROM, reply_to: [REPLY_TO], name: `${day} ${locked.id}`, subject, html, text });
    if (!UUID.test(draft?.id ?? '')) throw reject(503, 'draft');
  } catch (error) { await ledger.release(day); throw error; }
  if (!(await ledger.begin(day))) { await ledger.release(day); throw reject(503, 'too_late'); }
  // The ledger's answer can arrive late, so the clock is read once more, with nothing in between.
  if (!inTime(day)) { await ledger.notSent(day); throw reject(503, 'too_late'); }
  // From here an unclear answer means "maybe sent", so it is never tried again.
  await resend(env, FULL_KEY, 'POST', `/broadcasts/${draft.id}/send`, {});
  await ledger.sent(day);
  return 'sent';
}
