// Public Worker: the sign-up form and the confirm button. It checks visitors and passes
// their request to the private Worker. It holds no Resend key and cannot make or read a link.
import { hmac, readBody, requireThat, sameSite, secret } from '../membership/common.mjs';
import { SITE, reject, validEmail } from './shared.mjs';

const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };
const BROKEN = 'Something on our side isn’t working. Please try again in a few minutes.';
const LIMITED = { 429: 'Too many attempts. Please wait a minute and try again.', 503: BROKEN };
// What the private Worker answers, and what the visitor sees. A sign-up gets the same answer
// for new, repeated and existing addresses, so nobody can test who is on the list.
const REQUESTED = {
  sent: [200, 'Almost there. Check your inbox and press the button in our email to confirm. If it isn’t there in a few minutes, look in spam.'],
  full: [503, 'Sign-ups are taking a short break. Please try again tomorrow.']
};
const CONFIRMED = {
  added: [200, 'You’re in. The next issue of The Sock Drawer will find you.'],
  used: [400, 'This link has expired or was already used. If you confirmed before, you’re all set. If not, please sign up again.'],
  busy: [409, 'We’re still working on this one. Give it two minutes, then press the button again.'],
  full: [503, 'The drawer is full right now. Your link still works for 48 hours after we sent it, so please try again later.'],
  paused: [503, 'Joining is on a short break. Your link works for 48 hours after we sent it, so please try again later.'],
  gone: [409, 'You joined before, but we can’t find you on the list now. To come back, write to support@bigsoxstudios.com.'],
  unsure: [409, 'We couldn’t tell whether you were added. Please try again later. If it still doesn’t work, write to support@bigsoxstudios.com and we’ll add you.'],
  left: [409, 'You unsubscribed from all our email before, so we haven’t added you. To come back, write to support@bigsoxstudios.com.']
};

export function createSignup({ fetcher = fetch, log = (step) => console.error('newsletter_signup', step) } = {}) {
  async function limit(env, kind, value) {
    requireThat(typeof env.LIMITER?.limit === 'function', 503);
    requireThat((await env.LIMITER.limit({ key: await hmac(env.RATE_KEY, `${kind}:${value}`) })).success === true, 429);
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
    const age = Date.now() - Date.parse(verdict?.challenge_ts);
    requireThat(verdict?.success === true && verdict.hostname === new URL(SITE).hostname && verdict.action === 'newsletter_signup' && age >= -30000 && age < 300000);
  }
  async function subscribe(env, data) {
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!validEmail(email)) return [400, 'That email address doesn’t look right. Please check it.'];
    await human(env, data.token);
    await limit(env, 'email', email);
    return REQUESTED[await env.KEEPER.request(email)] ?? [503, BROKEN];
  }
  async function confirm(env, data) {
    return typeof data.token === 'string' ? CONFIRMED[await env.KEEPER.confirm(data.token)] ?? [503, BROKEN] : CONFIRMED.used;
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
        return respond(...await action(env, data));
      } catch (error) {
        const status = [400, 403, 413, 415, 429, 503].includes(error.status) ? error.status : 503;
        // Only fixed words are logged. Never an address, a link or an error message.
        if (status === 503) { try { log(error.reason ?? 'internal'); } catch { /* Logging cannot change the answer. */ } }
        return respond(status, LIMITED[status] ?? 'That didn’t work. Refresh the page and try again.', status === 429 ? { 'Retry-After': '60' } : {});
      }
    }
  };
}
export default createSignup();
