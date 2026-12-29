// Joining the list. Everything that decides whether a person confirmed happens in the
// private Worker: it makes the secret link, emails it straight to the address, and accepts
// only that link back. The public Worker never sees a link before the person uses it.
import { DurableObject } from 'cloudflare:workers';
import { hmac, secret } from '../membership/common.mjs';
import { confirmationContent } from '../src/lib/newsletter-email.mjs';
import { DAY, FROM, FULL_KEY, REPLY_TO, SITE, UUID, reject, resend, validEmail } from './shared.mjs';

export const CONTACT_CAP = 950; // Resend's free plan stops newsletters above 1,000.
const LIFETIME = 2 * DAY;
const RESEND_WAIT = 10 * 60000;
const SENDS_PER_ADDRESS = 3;
const LEASE = 2 * 60000;
const WORK_LIMIT = 60000; // No new request starts after this, so work always ends inside its lease.
const RECENT = 3600000; // Resend does not say how fast its contact count updates, so recent joins are added to it.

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
    this.sql.exec('CREATE TABLE IF NOT EXISTS joins (claim TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS daily (day INTEGER PRIMARY KEY, sends INTEGER NOT NULL)');
  }
  count(query, ...values) { return this.sql.exec(`SELECT COUNT(*) AS n FROM ${query}`, ...values).one().n; }
  purge(now) {
    this.sql.exec('DELETE FROM pending WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM joins WHERE at <= ?', now - RECENT);
    this.sql.exec('DELETE FROM daily WHERE day < ?', Math.floor(now / DAY) - 1);
  }
  async reserve({ person, link, expires, dailyCap, used }) {
    const now = Date.now(), day = Math.floor(now / DAY);
    this.purge(now);
    const row = this.sql.exec('SELECT * FROM pending WHERE person = ?', person).toArray()[0];
    if (row && (row.sends >= SENDS_PER_ADDRESS || now - row.last_send < RESEND_WAIT || (row.state === 'working' && now - row.claimed_at < LEASE))) return 'recent';
    // Links already out there may all be used, so each one is counted as a taken place.
    if (used + this.count('joins') + this.count("pending WHERE person <> ? AND state <> 'done'", person) >= CONTACT_CAP) return 'full';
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
  claim(person, link) {
    const now = Date.now();
    this.purge(now);
    const row = this.sql.exec('SELECT * FROM pending WHERE person = ? AND link = ?', person, link).toArray()[0];
    if (!row || row.state === 'done') return { outcome: 'used' };
    if (row.state === 'working' && now - row.claimed_at < LEASE) return { outcome: 'busy' };
    const claim = crypto.randomUUID();
    this.sql.exec("UPDATE pending SET state = 'working', claim = ?, claimed_at = ? WHERE person = ?", claim, now, person);
    return { outcome: 'claimed', claim };
  }
  // The last check before a new contact is created. Joins in progress count as taken places.
  takePlace(claim, used) {
    const now = Date.now();
    this.purge(now);
    if (!this.count("pending WHERE claim = ? AND state = 'working' AND claimed_at > ?", claim, now - LEASE)) return false;
    if (used + this.count('joins') >= CONTACT_CAP) return false;
    this.sql.exec('INSERT INTO joins (claim, at) VALUES (?, ?)', claim, now);
    return true;
  }
  finish(claim) { this.sql.exec("UPDATE pending SET state = 'done' WHERE claim = ?", claim); }
  // Only when Resend certainly changed nothing.
  release(claim) {
    this.sql.exec("UPDATE pending SET state = 'waiting', claim = NULL, claimed_at = NULL WHERE claim = ? AND state = 'working'", claim);
    this.sql.exec('DELETE FROM joins WHERE claim = ?', claim);
  }
  async alarm() {
    this.purge(Date.now());
    const next = this.sql.exec('SELECT MIN(expires) AS next FROM pending').one().next;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}

const store = (env) => env.STORE.get(env.STORE.idFromName('signups'));
const person = (env, email) => hmac(env.LINK_KEY, `person:${email}`);
const linkHash = (env, token) => hmac(env.LINK_KEY, `link:${token}`);
async function contactsUsed(env) {
  const { used } = (await resend(env, FULL_KEY, 'GET', '/usage')).contacts ?? {};
  if (!Number.isInteger(used) || used < 0) throw reject(503, 'usage');
  return used;
}

// Returns 'sent' for new, repeated and existing addresses alike, or 'full'.
export async function requestLink(env, email) {
  if (!validEmail(email)) throw reject(503, 'address');
  const dailyCap = /^(?:[1-9]|[1-7]\d|80)$/.test(env.DAILY_CAP ?? '') ? Number(env.DAILY_CAP) : 0;
  const expires = Date.now() + LIFETIME, token = await sealLink(env, email, expires);
  const [who, link] = await Promise.all([person(env, email), linkHash(env, token)]);
  const outcome = await store(env).reserve({ person: who, link, expires, dailyCap, used: await contactsUsed(env) });
  if (outcome === 'full') return 'full';
  if (outcome === 'send') {
    try {
      await resend(env, FULL_KEY, 'POST', '/emails', { from: FROM, to: [email], reply_to: REPLY_TO, ...confirmationContent(`${SITE}/newsletter/confirm/#${token}`) }, { 'Idempotency-Key': `newsletter-confirm-${link}` });
    } catch (error) { await store(env).sendFailed(who, link); throw error; }
  }
  return 'sent';
}

// Returns 'added', 'used', 'busy', 'full' or 'left'. The link is the only way in.
export async function confirmLink(env, token) {
  const link = await openLink(env, token);
  if (!link) return 'used';
  if (!UUID.test(env.SEGMENT_ID ?? '') || !UUID.test(env.TOPIC_ID ?? '')) throw reject(503, 'configuration');
  const { outcome, claim } = await store(env).claim(await person(env, link.email), await linkHash(env, token));
  if (outcome !== 'claimed') return outcome;
  const started = Date.now();
  let changing = false;
  const call = (method, path, body) => {
    if (Date.now() - started > WORK_LIMIT) throw reject(503, 'too_slow');
    changing ||= method !== 'GET';
    return resend(env, FULL_KEY, method, path, body);
  };
  const stop = async (result) => { await store(env).release(claim); return result; };
  try {
    const path = `/contacts/${encodeURIComponent(link.email)}`;
    let contact = null;
    try { contact = await call('GET', path); } catch (error) { if (error.upstream !== 404) throw error; }
    if (contact) {
      // Someone who left all studio email stays out. Clearing that here could bring back more than this newsletter.
      if (contact.unsubscribed !== false) return await stop('left');
      await call('POST', `${path}/segments/${env.SEGMENT_ID}`, {});
      await call('PATCH', `${path}/topics`, [{ id: env.TOPIC_ID, subscription: 'opt_in' }]);
    } else {
      if (!(await store(env).takePlace(claim, await contactsUsed(env)))) return await stop('full');
      await call('POST', '/contacts', { email: link.email, unsubscribed: false, segments: [{ id: env.SEGMENT_ID }], topics: [{ id: env.TOPIC_ID, subscription: 'opt_in' }] });
    }
  } catch (error) {
    // A clear refusal changed nothing, so the link can be used again at once. After an unclear
    // answer the claim stays until its lease ends. The retry then looks for the contact first.
    if (!changing || (error.upstream >= 400 && error.upstream < 500 && error.upstream !== 408)) await store(env).release(claim);
    throw error;
  }
  await store(env).finish(claim);
  return 'added';
}
