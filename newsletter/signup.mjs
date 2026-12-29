// Public Worker: the sign-up form and the confirm button. It holds a Resend key that
// can only send, limited to the newsletter domain. It cannot read or change the list.
import { DurableObject } from 'cloudflare:workers';
import { hmac, readBody, requireThat, sameSite, secret } from '../membership/common.mjs';
import { DAY, FROM, REPLY_TO, SITE, reject, resend, validEmail } from './shared.mjs';

const LIFETIME = 2 * DAY;
const RESEND_WAIT = 10 * 60000;
const SENDS_PER_ADDRESS = 3;
const CHECK_INBOX = 'Almost there. Check your inbox and press the button in our email to confirm. If it isn’t there in a few minutes, look in spam.';
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
const text = new TextEncoder();
const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function linkKey(env) {
  const base = await crypto.subtle.importKey('raw', text.encode(secret(env.NEWSLETTER_KEY)), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: text.encode('newsletter-confirm-link-v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// The address travels encrypted inside the link, so it is never stored here.
export async function sealLink(env, email, expires) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await linkKey(env), text.encode(JSON.stringify({ email, expires }))));
  return `${encode(iv)}.${encode(sealed)}`;
}
export async function openLink(env, token) {
  if (typeof token !== 'string' || !/^[\w-]{16}\.[\w-]{40,700}$/.test(token)) throw reject(400, 'link');
  const key = await linkKey(env);
  try {
    const [iv, sealed] = token.split('.').map(decode);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed)));
  } catch { throw reject(400, 'link'); }
}

// Holds fingerprints and counts only. One object, so the daily cap is exact.
export class SignupStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS pending (person TEXT PRIMARY KEY, link TEXT NOT NULL, sends INTEGER NOT NULL, last_send INTEGER NOT NULL, expires INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS daily (day INTEGER PRIMARY KEY, sends INTEGER NOT NULL)');
  }
  purge(now) {
    this.sql.exec('DELETE FROM pending WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM daily WHERE day < ?', Math.floor(now / DAY) - 1);
  }
  async reserve({ person, link, expires, now, cap }) {
    this.purge(now);
    const day = Math.floor(now / DAY);
    const row = this.sql.exec('SELECT sends, last_send FROM pending WHERE person = ?', person).toArray()[0];
    if (row && (row.sends >= SENDS_PER_ADDRESS || now - row.last_send < RESEND_WAIT)) return 'recent';
    const used = this.sql.exec('SELECT sends FROM daily WHERE day = ?', day).toArray()[0]?.sends ?? 0;
    if (used >= cap) return 'full';
    this.sql.exec('INSERT INTO daily (day, sends) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET sends = sends + 1', day);
    this.sql.exec(`INSERT INTO pending (person, link, sends, last_send, expires) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT (person) DO UPDATE SET link = excluded.link, sends = sends + 1, last_send = excluded.last_send, expires = excluded.expires`, person, link, now, expires);
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(expires);
    return 'send';
  }
  // A failed send may be tried again at once. It still counts toward both limits.
  sendFailed(person) { this.sql.exec('UPDATE pending SET last_send = 0 WHERE person = ?', person); }
  isCurrent(person, link, now) {
    return this.sql.exec('SELECT 1 FROM pending WHERE person = ? AND link = ? AND expires > ?', person, link, now).toArray().length === 1;
  }
  finish(person, link) { this.sql.exec('DELETE FROM pending WHERE person = ? AND link = ?', person, link); }
  async alarm() {
    this.purge(Date.now());
    const next = this.sql.exec('SELECT MIN(expires) AS next FROM pending').one().next;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}

export function confirmationEmail(email, token) {
  const link = `${SITE}/newsletter/confirm/#${token}`;
  return {
    from: FROM, to: [email], reply_to: REPLY_TO, subject: 'One last step to open The Sock Drawer',
    text: `Someone, hopefully you, asked to get The Sock Drawer, a short weekly email from Big Sox Studios.\n\nConfirm here:\n${link}\n\nThe link works for 48 hours. If this wasn't you, ignore this email and you won't hear from us again.`,
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#fbf6ea;color:#1d1a16;font:17px/1.6 Arial,Helvetica,sans-serif"><div style="max-width:520px;margin:0 auto;padding:32px 24px"><h1 style="font-size:28px;line-height:1.2;margin:0 0 16px">One last step.</h1><p>Someone, hopefully you, asked to get <strong>The Sock Drawer</strong>, a short weekly email from Big Sox Studios.</p><p style="margin:28px 0"><a href="${link}" style="display:inline-block;background:#1d1a16;color:#fbf6ea;padding:14px 26px;border-radius:999px;text-decoration:none;font-weight:bold">Open the drawer</a></p><p style="font-size:14px">The link works for 48 hours. If this wasn’t you, ignore this email and you won’t hear from us again.</p></div></body></html>`
  };
}

const LIMITED = { 429: 'Too many attempts. Please wait a minute and try again.', 503: 'Something on our side isn’t working. Please try again later.' };
export function createSignup({ fetcher = fetch, now = () => Date.now(), log = (step) => console.error('newsletter_signup', step) } = {}) {
  async function limit(env, kind, value) {
    requireThat(typeof env.LIMITER?.limit === 'function', 503);
    requireThat((await env.LIMITER.limit({ key: await hmac(env.NEWSLETTER_KEY, `${kind}:${value}`) })).success === true, 429);
  }
  async function human(env, token) {
    requireThat(typeof token === 'string' && /^[\w.-]{1,2048}$/.test(token));
    let verdict;
    try {
      const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
        body: new URLSearchParams({ secret: secret(env.TURNSTILE_SECRET_KEY), response: token })
      });
      if (response.status !== 200) throw new Error('status');
      verdict = JSON.parse(await readBody(response, 16384));
    } catch { throw reject(503, 'siteverify'); }
    const age = now() - Date.parse(verdict?.challenge_ts);
    requireThat(verdict?.success === true && verdict.hostname === new URL(SITE).hostname && verdict.action === 'newsletter_signup' && age >= -30000 && age < 300000);
  }
  const fingerprint = (env, email) => hmac(env.NEWSLETTER_KEY, `person:${email}`);
  const store = (env) => env.STORE.get(env.STORE.idFromName('signups'));

  async function subscribe(env, data) {
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!validEmail(email)) throw Object.assign(reject(400, 'email'), { say: 'That email address doesn’t look right. Please check it.' });
    await human(env, data.token);
    await limit(env, 'email', email);
    const cap = /^(?:[1-9]|[1-7]\d|80)$/.test(env.DAILY_CAP ?? '') ? Number(env.DAILY_CAP) : 0;
    const paused = 'Sign-ups are taking a short break. Please try again tomorrow.';
    if (!cap || !(await env.KEEPER.hasRoom())) throw Object.assign(reject(503, 'paused'), { say: paused });
    const time = now(), person = await fingerprint(env, email);
    const token = await sealLink(env, email, time + LIFETIME), link = await hmac(env.NEWSLETTER_KEY, `link:${token}`);
    const outcome = await store(env).reserve({ person, link, expires: time + LIFETIME, now: time, cap });
    if (outcome === 'full') throw Object.assign(reject(503, 'daily_cap'), { say: paused });
    if (outcome === 'send') {
      try { await resend(env, 'RESEND_SEND_KEY', 'POST', '/emails', confirmationEmail(email, token), { fetcher, headers: { 'Idempotency-Key': `newsletter-confirm-${link}` } }); }
      catch (error) { await store(env).sendFailed(person); throw error; }
    }
    // The same answer for new, repeated and existing addresses, so nobody can test who is on the list.
    return CHECK_INBOX;
  }
  async function confirm(env, data) {
    const used = 'This link has expired or was already used. If you confirmed before, you’re all set. If not, please sign up again.';
    let link;
    try { link = await openLink(env, data.token); } catch (error) { throw error.status === 400 ? Object.assign(error, { say: used }) : error; }
    const person = await fingerprint(env, link.email), hash = await hmac(env.NEWSLETTER_KEY, `link:${data.token}`), time = now();
    if (!validEmail(link.email) || !(link.expires > time) || !(await store(env).isCurrent(person, hash, time))) throw Object.assign(reject(400, 'link'), { say: used });
    // The link is used up only after the subscriber is really added, so a failure can be retried.
    if (await env.KEEPER.add(link.email) !== 'added') throw reject(503, 'keeper');
    await store(env).finish(person, hash);
    return 'You’re in. The next issue of The Sock Drawer will find you.';
  }
  const actions = { '/api/newsletter/subscribe': subscribe, '/api/newsletter/confirm': confirm };
  return {
    async fetch(request, env) {
      const respond = (status, message, extra = {}) => new Response(request.method === 'HEAD' ? null : JSON.stringify({ message }), { status, headers: { ...HEADERS, ...extra } });
      const url = new URL(request.url);
      const action = Object.hasOwn(actions, url.pathname) && !url.search ? actions[url.pathname] : null;
      if (!action) return respond(404, 'Not found');
      if (request.method !== 'POST') return respond(405, 'Method not allowed', { Allow: 'POST' });
      if (env.SIGNUPS_OPEN !== 'true') return respond(503, 'Sign-ups aren’t open yet.');
      try {
        sameSite(request, SITE);
        requireThat(request.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json', 415);
        const ip = request.headers.get('CF-Connecting-IP');
        requireThat(ip && ip.length <= 64, 403);
        await limit(env, 'ip', ip);
        let data;
        try { data = JSON.parse(await readBody(request, 4096)); } catch (error) { throw error.status ? error : reject(400, 'body'); }
        requireThat(data && typeof data === 'object' && !Array.isArray(data));
        return respond(200, await action(env, data));
      } catch (error) {
        const status = [400, 403, 413, 415, 429, 503].includes(error.status) ? error.status : 503;
        // Only fixed words are logged. Never an address, a link or an error message.
        if (status === 503) { try { log(error.reason ?? 'internal'); } catch { /* Logging cannot change the answer. */ } }
        return respond(status, error.say ?? LIMITED[status] ?? 'That didn’t work. Refresh the page and try again.', status === 429 ? { 'Retry-After': '60' } : {});
      }
    }
  };
}
export default createSignup();
