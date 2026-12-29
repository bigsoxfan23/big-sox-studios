// Joining the list. Everything that decides whether a person confirmed happens in the
// private Worker: it makes the secret link, emails it straight to the address, and accepts
// only that link back. The public Worker never sees a link before the person uses it.
import { DurableObject } from 'cloudflare:workers';
import { hmac, secret } from '../membership/common.mjs';
import { confirmationContent } from '../src/lib/newsletter-email.mjs';
import { DAY, FROM, FULL_KEY, REPLY_TO, SITE, UUID, reject, resend, validEmail } from './shared.mjs';

export const CONTACT_CAP = 950; // Resend's free plan stops newsletters above 1,000.
// The most requests that may be under way or unclear at once. People who add contacts by hand
// keep this many places free (README.md, "Counting contacts"), so none of them can go over.
const OPEN_PLACES = 20;
const SEND_WITHIN = 20000; // A contact request that is held up longer than this is never made.
const COUNT_MARGIN = 15 * 60000; // Someone who joined this shortly before a count may be missing from it.
const LIFETIME = 2 * DAY;
const RESEND_WAIT = 10 * 60000;
const SENDS_PER_ADDRESS = 3;
const LEASE = 2 * 60000;
// Resend documents these as refusals, so nothing was created. Any other failure is unclear.
const REFUSED = [400, 401, 403, 422, 429];

// CONTACTS_COUNTED: when a person last counted every contact in Resend, and how many there were,
// such as "2027-03-01T16:05Z 412". Anything else, such as "paused", means nobody new can join.
export function contactCount(value) {
  const [, time, total] = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)Z (0|[1-9]\d{0,5})$/.exec(typeof value === 'string' ? value : '') ?? [];
  const at = Date.parse(`${time}Z`);
  // JavaScript reads February 30 as March 2, so the time must also come back out unchanged.
  return at <= Date.now() && new Date(at).toISOString().slice(0, 16) === time ? { at, total: Number(total) } : null;
}

const text = new TextEncoder();
const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
async function linkKey(env) {
  const base = await crypto.subtle.importKey('raw', text.encode(secret(env.LINK_KEY)), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: text.encode('newsletter-confirm-link-v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// The address travels encrypted inside the link, so it is never stored here.
async function sealLink(env, email, expires) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await linkKey(env), text.encode(JSON.stringify({ email, expires }))));
  return `${encode(iv)}.${encode(sealed)}`;
}
async function openLink(env, token) {
  if (typeof token !== 'string' || !/^[\w-]{16}\.[\w-]{40,700}$/.test(token)) return null;
  const key = await linkKey(env);
  try {
    const [iv, sealed] = token.split('.').map(decode);
    const link = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed)));
    return validEmail(link.email) && link.expires > Date.now() ? link : null;
  } catch { return null; }
}

// Holds fingerprints and counts only. There is one object, and each method below runs to
// the end without another one in between, so claims and limits cannot be raced.
export class SignupStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // state: waiting, working (one confirmation holds it), or done.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pending (person TEXT PRIMARY KEY, link TEXT NOT NULL, sends INTEGER NOT NULL, last_send INTEGER NOT NULL,
      expires INTEGER NOT NULL, state TEXT NOT NULL, claim TEXT, claimed_at INTEGER)`);
    // Everyone a contact was ever requested for, written before the request. These rows never
    // expire: they are what stops a second request, and what counts places when Resend's own
    // count is behind. state: unknown (the request may or may not have worked) or created, at a time.
    this.sql.exec('CREATE TABLE IF NOT EXISTS members (person TEXT PRIMARY KEY, state TEXT NOT NULL, created_at INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS daily (day INTEGER PRIMARY KEY, sends INTEGER NOT NULL)');
  }
  count(query, ...values) { return this.sql.exec(`SELECT COUNT(*) AS n FROM ${query}`, ...values).one().n; }
  purge(now) {
    this.sql.exec('DELETE FROM pending WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM daily WHERE day < ?', Math.floor(now / DAY) - 1);
  }
  fact(name) { return this.sql.exec('SELECT value FROM facts WHERE name = ?', name).toArray()[0]?.value ?? 0; }
  // Joining stops now. Only a count made after this moment starts it again. The two reasons,
  // 'paused_at' and 'stopped_at', are kept apart, and neither ever moves back.
  close(reason) { this.sql.exec('INSERT INTO facts (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = MAX(value, excluded.value)', reason, Date.now()); }
  // After a change, this object and the Worker calling it can have different settings for a few
  // minutes. If either one has no usable count, that is a pause, and every time it is seen counts.
  notePause(value) { if (!contactCount(value) || !contactCount(this.env.CONTACTS_COUNTED)) this.close('paused_at'); }
  // The most contacts there can be, or null when nobody may be added. It rests on the last count
  // by a person plus everyone who may have joined here since, never on Resend's own number, which
  // can be days old. That number has one use: if it is higher than this, contacts were added
  // some other way, and joining stops until someone counts again.
  mostContacts(used, value) {
    this.notePause(value);
    const counted = contactCount(value);
    // Both sides must agree. A count can be used again, but not replaced by an older one or by
    // another total for the same minute.
    if (!counted || value !== this.env.CONTACTS_COUNTED || counted.at <= Math.max(this.fact('paused_at'), this.fact('stopped_at'))) return null;
    const last = this.fact('counted_at');
    if (counted.at < last || (counted.at === last && counted.total !== this.fact('counted_total'))) return null;
    this.sql.exec("INSERT OR REPLACE INTO facts (name, value) VALUES ('counted_at', ?), ('counted_total', ?)", counted.at, counted.total);
    // Only people who had surely joined before the count are part of it. The rest come on top.
    const most = counted.total + this.count("members WHERE state <> 'created' OR created_at > ?", counted.at - COUNT_MARGIN);
    if (used <= most) return most;
    this.close('stopped_at');
    console.error('newsletter_keeper', 'contacts_added_elsewhere');
    return null;
  }
  async reserve({ person, link, expires, dailyCap, used, counted }) {
    const now = Date.now(), day = Math.floor(now / DAY);
    this.purge(now);
    const most = this.mostContacts(used, counted);
    if (most === null) return 'full';
    const row = this.sql.exec('SELECT * FROM pending WHERE person = ?', person).toArray()[0];
    if (row && (row.sends >= SENDS_PER_ADDRESS || now - row.last_send < RESEND_WAIT || (row.state === 'working' && now - row.claimed_at < LEASE))) return 'recent';
    // Links already out there may all be used, so each one is counted as a taken place.
    if (most + this.count("pending WHERE person <> ? AND state <> 'done'", person) >= CONTACT_CAP) return 'full';
    const sent = this.sql.exec('SELECT sends FROM daily WHERE day = ?', day).toArray()[0]?.sends ?? 0;
    if (sent >= dailyCap) return 'full';
    this.sql.exec('INSERT INTO daily (day, sends) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET sends = sends + 1', day);
    this.sql.exec(`INSERT INTO pending (person, link, sends, last_send, expires, state) VALUES (?, ?, 1, ?, ?, 'waiting') ON CONFLICT (person) DO UPDATE SET
      link = excluded.link, sends = sends + 1, last_send = excluded.last_send, expires = excluded.expires, state = 'waiting', claim = NULL, claimed_at = NULL`, person, link, now, expires);
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(expires);
    return 'send';
  }
  // A failed send may be tried again at once. It still counts toward both limits.
  sendFailed(person, link) { this.sql.exec('UPDATE pending SET last_send = 0 WHERE person = ? AND link = ?', person, link); }

  // Exactly one confirmation can hold a link. If it dies, the lease runs out and a retry may take over.
  claim(person, link, counted) {
    const now = Date.now();
    this.notePause(counted);
    this.purge(now);
    const row = this.sql.exec('SELECT * FROM pending WHERE person = ? AND link = ?', person, link).toArray()[0];
    if (!row || row.state === 'done') return { outcome: 'used' };
    if (row.state === 'working' && now - row.claimed_at < LEASE) return { outcome: 'busy' };
    const claim = crypto.randomUUID();
    this.sql.exec("UPDATE pending SET state = 'working', claim = ?, claimed_at = ? WHERE person = ?", claim, now, person);
    return { outcome: 'claimed', claim };
  }
  // The last step before a contact is requested. The place and the intent are recorded together,
  // so there is one request per person, ever, even after a crash or an unclear answer.
  takePlace(claim, used, counted) {
    const now = Date.now();
    this.purge(now);
    const row = this.sql.exec("SELECT person FROM pending WHERE claim = ? AND state = 'working' AND claimed_at > ?", claim, now - LEASE).toArray()[0];
    if (!row) return 'unsure';
    const member = this.sql.exec('SELECT state FROM members WHERE person = ?', row.person).toArray()[0];
    if (member) return member.state === 'created' ? 'gone' : 'unsure';
    const most = this.mostContacts(used, counted);
    if (most === null) return 'paused';
    if (most >= CONTACT_CAP) return 'full';
    if (this.count("members WHERE state = 'unknown'") >= OPEN_PLACES) return 'paused';
    this.sql.exec("INSERT INTO members (person, state) VALUES (?, 'unknown')", row.person);
    return 'taken';
  }
  // Only when this claim's own request was never made, or Resend clearly refused it.
  givePlaceBack(claim) { this.sql.exec("DELETE FROM members WHERE state = 'unknown' AND person = (SELECT person FROM pending WHERE claim = ?)", claim); }
  finish(claim) {
    this.sql.exec("UPDATE members SET state = 'created', created_at = ? WHERE state = 'unknown' AND person = (SELECT person FROM pending WHERE claim = ?)", Date.now(), claim);
    this.sql.exec("UPDATE pending SET state = 'done' WHERE claim = ?", claim);
  }
  release(claim) { this.sql.exec("UPDATE pending SET state = 'waiting', claim = NULL, claimed_at = NULL WHERE claim = ? AND state = 'working'", claim); }
  async alarm() {
    this.purge(Date.now());
    const next = this.sql.exec('SELECT MIN(expires) AS next FROM pending').one().next;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}

const store = (env) => env.STORE.get(env.STORE.idFromName('signups'));
const person = (env, email) => hmac(env.LINK_KEY, `person:${email}`);
const linkHash = (env, token) => hmac(env.LINK_KEY, `link:${token}`);
// How many contacts Resend counts, which can be out of date.
async function contactUsage(env) {
  const used = (await resend(env, FULL_KEY, 'GET', '/usage'))?.contacts?.used;
  if (!Number.isInteger(used) || used < 0) throw reject(503, 'usage');
  return used;
}
// The contact, or null only when Resend says in its documented way that there is none.
async function findContact(env, email, path) {
  let contact;
  try { contact = await resend(env, FULL_KEY, 'GET', path); } catch (error) {
    if (error.missing) return null;
    throw error;
  }
  if (!UUID.test(contact?.id ?? '') || typeof contact.email !== 'string' || contact.email.toLowerCase() !== email || typeof contact.unsubscribed !== 'boolean') throw reject(503, 'contact');
  return contact;
}

// Returns 'sent' for new, repeated and existing addresses alike, or 'full'.
export async function requestLink(env, email) {
  if (!validEmail(email)) throw reject(503, 'address');
  await store(env).notePause(env.CONTACTS_COUNTED); // First, so that nothing below can hide a pause.
  const dailyCap = /^(?:[1-9]|[1-7]\d|80)$/.test(env.DAILY_CAP ?? '') ? Number(env.DAILY_CAP) : 0;
  const expires = Date.now() + LIFETIME, token = await sealLink(env, email, expires);
  const [who, link] = await Promise.all([person(env, email), linkHash(env, token)]);
  const outcome = await store(env).reserve({ person: who, link, expires, dailyCap, used: await contactUsage(env), counted: env.CONTACTS_COUNTED });
  if (outcome === 'full') return 'full';
  if (outcome === 'send') {
    try {
      await resend(env, FULL_KEY, 'POST', '/emails', { from: FROM, to: [email], reply_to: REPLY_TO, ...confirmationContent(`${SITE}/newsletter/confirm/#${token}`) }, { 'Idempotency-Key': `newsletter-confirm-${link}` });
    } catch (error) { await store(env).sendFailed(who, link); throw error; }
  }
  return 'sent';
}

// Returns 'added', 'used', 'busy', 'full', 'paused', 'left', 'gone' or 'unsure'. The link is the only way in.
export async function confirmLink(env, token) {
  const link = await openLink(env, token);
  if (!link) return 'used';
  if (!UUID.test(env.SEGMENT_ID ?? '') || !UUID.test(env.TOPIC_ID ?? '')) throw reject(503, 'configuration');
  const { outcome, claim } = await store(env).claim(await person(env, link.email), await linkHash(env, token), env.CONTACTS_COUNTED);
  if (outcome !== 'claimed') return outcome;
  const stop = async (result) => { await store(env).release(claim); return result; };
  try {
    const path = `/contacts/${encodeURIComponent(link.email)}`;
    const contact = await findContact(env, link.email, path);
    if (contact) {
      // Someone who left all studio email stays out. Clearing that here could bring back more than this newsletter.
      if (contact.unsubscribed) return await stop('left');
      // Both can safely be repeated.
      await resend(env, FULL_KEY, 'POST', `${path}/segments/${env.SEGMENT_ID}`);
      await resend(env, FULL_KEY, 'PATCH', `${path}/topics`, [{ id: env.TOPIC_ID, subscription: 'opt_in' }]);
    } else {
      // Resend documents no way to repeat this request safely. If one was ever made for this
      // person and the contact isn't there, someone has to look: it is never made again.
      const used = await contactUsage(env), sendBy = Date.now() + SEND_WITHIN;
      const place = await store(env).takePlace(claim, used, env.CONTACTS_COUNTED);
      if (place !== 'taken') return await stop(place);
      let created;
      try {
        created = await resend(env, FULL_KEY, 'POST', '/contacts', { email: link.email, unsubscribed: false, segments: [{ id: env.SEGMENT_ID }], topics: [{ id: env.TOPIC_ID, subscription: 'opt_in' }] }, {}, sendBy);
      } catch (error) {
        if (error.unsent || REFUSED.includes(error.upstream)) await store(env).givePlaceBack(claim);
        throw error;
      }
      if (!UUID.test(created?.id ?? '')) throw reject(503, 'contact');
    }
  } catch (error) {
    await store(env).release(claim);
    throw error;
  }
  await store(env).finish(claim);
  return 'added';
}
