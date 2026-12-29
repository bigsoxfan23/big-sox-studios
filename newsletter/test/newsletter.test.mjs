import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare, NoOpLog, convertV4MiniflareOptions } from 'miniflare';

// Runs both real Workers in workerd. Every outside request is answered here, so no
// email is sent and no account is touched. All addresses are invented.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const module = (path) => ({ type: 'ESModule', path, contents: read(path) });
const SEGMENT = '11111111-1111-4111-8111-111111111111', DRAFT = '22222222-2222-4222-8222-222222222222';
const SITE = 'https://bigsoxstudios.com', LEAVE = '{{{RESEND_UNSUBSCRIBE_URL}}}';
const START = Date.parse('2027-01-05T18:00:00Z'), THURSDAY = Date.parse('2027-01-07T15:00:00Z'), WEEK = 7 * 86400000;
const issue = (id, extra = {}) => ({ id, subject: `Subject ${id}`, html: `<p>${id}</p><a href="${LEAVE}">Unsubscribe</a>`, text: `${id} ${LEAVE}`, ...extra });

async function studio({ signup = {}, keeper = {}, feed = { version: 1, issues: [], quiet: [] }, answer = () => undefined } = {}) {
  const state = { calls: [], contacts: new Map(), used: 0, feed, feedStatus: 200, now: START };
  const outboundService = async (request) => {
    const url = new URL(request.url), body = await request.text();
    const call = { host: url.hostname, method: request.method, path: decodeURIComponent(url.pathname), key: request.headers.get('Authorization'), idempotency: request.headers.get('Idempotency-Key'), body: body.startsWith('{') ? JSON.parse(body) : body };
    state.calls.push(call);
    const special = await answer(call, state);
    if (special) return special;
    if (url.hostname === 'challenges.cloudflare.com') return Response.json({ success: true, hostname: 'bigsoxstudios.com', action: 'newsletter_signup', challenge_ts: new Date(state.now).toISOString() });
    if (call.path === '/emails') return Response.json({ id: DRAFT });
    if (call.path === '/usage') return Response.json({ contacts: { used: state.used, limit: 1000 } });
    if (call.path === '/contacts') { state.contacts.set(call.body.email, { unsubscribed: false, segments: call.body.segments.map(({ id }) => id) }); return Response.json({ id: DRAFT }); }
    if (call.path.startsWith('/contacts/')) {
      const contact = state.contacts.get(call.path.split('/')[2]);
      if (!contact) return Response.json({}, { status: 404 });
      if (call.method === 'PATCH') Object.assign(contact, call.body);
      if (call.method === 'POST') contact.segments.push(call.path.split('/')[4]);
      return Response.json({ id: DRAFT });
    }
    if (call.path.startsWith('/broadcasts')) return Response.json({ id: DRAFT });
    throw new Error('unexpected request');
  };
  const common = { compatibilityDate: '2026-09-29', outboundService };
  const mf = new Miniflare(convertV4MiniflareOptions({ log: new NoOpLog(), workers: [
    { ...common, name: 'signup', durableObjects: { STORE: { className: 'SignupStore', useSQLite: true } },
      serviceBindings: { KEEPER: { name: 'keeper', entrypoint: 'Subscribers' } },
      bindings: { SIGNUPS_OPEN: 'true', DAILY_CAP: '50', NEWSLETTER_KEY: 'n'.repeat(32), TURNSTILE_SECRET_KEY: 's'.repeat(32), RESEND_SEND_KEY: 'synthetic-send-key', ...signup },
      modules: [{ type: 'ESModule', path: 'entry.mjs', contents: `
        import { createSignup } from './newsletter/signup.mjs';
        export { SignupStore } from './newsletter/signup.mjs';
        const logs = [], hits = new Map();
        export default { async fetch(request, env) {
          const now = Number(request.headers.get('x-test-now'));
          const path = new URL(request.url).pathname;
          if (path === '/test-logs') return Response.json(logs);
          if (path === '/test-store') return Response.json(await env.STORE.get(env.STORE.idFromName('signups')).testDump());
          const LIMITER = { async limit({ key }) { hits.set(key, (hits.get(key) ?? 0) + 1); return { success: hits.get(key) <= Number(request.headers.get('x-test-limit')) }; } };
          return createSignup({ now: () => now, log: (step) => logs.push(step) }).fetch(request, { ...env, LIMITER });
        } };` },
      { ...module('newsletter/signup.mjs'), contents: read('newsletter/signup.mjs').replace('  purge(now) {', '  testDump() { return { pending: this.sql.exec("SELECT * FROM pending").toArray(), daily: this.sql.exec("SELECT * FROM daily").toArray() }; }\n  purge(now) {') },
      module('newsletter/shared.mjs'), module('src/lib/newsletter-email.mjs'), module('membership/common.mjs')] },
    { ...common, name: 'keeper', durableObjects: { LEDGER: { className: 'SendLedger', useSQLite: true } },
      serviceBindings: { SITE: () => new Response(typeof state.feed === 'string' ? state.feed : JSON.stringify(state.feed), { status: state.feedStatus }) },
      bindings: { SEND_ENABLED: 'true', SEGMENT_ID: SEGMENT, RESEND_FULL_KEY: 'synthetic-full-key', ...keeper },
      modules: [{ type: 'ESModule', path: 'entry.mjs', contents: `
        import real, { sendWeekly } from './newsletter/keeper.mjs';
        export { SendLedger, Subscribers } from './newsletter/keeper.mjs';
        export default { async fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname !== '/test-run') return real.fetch(request, env);
          try { return new Response(await sendWeekly(env, Number(url.searchParams.get('time')))); } catch (error) { return new Response('error:' + error.reason); }
        } };` }, module('newsletter/keeper.mjs'), module('newsletter/shared.mjs'), module('src/lib/newsletter-email.mjs')] }
  ] }));
  let visitor = 0;
  const post = async (path, body, { headers = {}, limit = 6, method = 'POST' } = {}) => {
    const response = await mf.dispatchFetch(`${SITE}${path}`, { method, headers: { Origin: SITE, 'Content-Type': 'application/json', 'CF-Connecting-IP': `192.0.2.${visitor++ % 250}`, 'x-test-now': String(state.now), 'x-test-limit': String(limit), ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    return { status: response.status, message: (await response.json()).message };
  };
  const peek = async (path) => (await mf.dispatchFetch(`${SITE}${path}`)).json();
  return {
    state, mf, post, logs: () => peek('/test-logs'), store: () => peek('/test-store'),
    join: (email, options) => post('/api/newsletter/subscribe', { email, token: 'synthetic-token' }, options),
    confirm: (token) => post('/api/newsletter/confirm', { token }),
    emails: () => state.calls.filter(({ path }) => path === '/emails'),
    link: () => state.calls.filter(({ path }) => path === '/emails').at(-1).body.text.match(/confirm\/#(\S+)/)[1],
    broadcasts: () => state.calls.filter(({ path }) => path.startsWith('/broadcasts')),
    run: async (time) => (await (await mf.getWorker('keeper')).fetch(`${SITE}/test-run?time=${time}`)).text()
  };
}
const check = (name, options, body) => test(name, async () => { const s = await studio(options); try { await body(s); } finally { await s.mf.dispose(); } });

check('sign up, confirm, join the list, once per link', {}, async (s) => {
  const answer = await s.join('  Visitor@Example.TEST ');
  assert.equal(answer.status, 200);
  assert.match(answer.message, /inbox/);
  const [email] = s.emails();
  assert.deepEqual([email.body.to, email.body.reply_to], [['visitor@example.test'], 'support@bigsoxstudios.com']);
  assert.match(email.body.from, /<newsletter@news\.bigsoxstudios\.com>$/);
  assert.ok(email.idempotency);
  assert.equal(s.state.contacts.size, 0, 'nobody joins before confirming');
  const token = s.link();
  assert.equal((await s.confirm(token)).status, 200);
  assert.deepEqual(s.state.contacts.get('visitor@example.test'), { unsubscribed: false, segments: [SEGMENT] });
  assert.equal((await s.confirm(token)).status, 400, 'a link works once');
  assert.deepEqual((await s.store()).pending, []);
});

check('each key is used only for its own job', {}, async (s) => {
  await s.join('visitor@example.test');
  await s.confirm(s.link());
  for (const call of s.state.calls.filter(({ host }) => host === 'api.resend.com')) assert.equal(call.key, call.path === '/emails' ? 'Bearer synthetic-send-key' : 'Bearer synthetic-full-key', call.path);
});

check('no address is stored or logged, before or after a failure', { answer: ({ path }) => path === '/emails' ? new Response('visitor@example.test', { status: 422 }) : undefined }, async (s) => {
  assert.equal((await s.join('visitor@example.test')).status, 503);
  const kept = JSON.stringify([await s.store(), await s.logs()]);
  assert.match(kept, /resend_refused/);
  assert.doesNotMatch(kept, /visitor|example/i);
});

check('a repeat gets the same answer but no second email, and never more than three', {}, async (s) => {
  const first = await s.join('visitor@example.test');
  assert.deepEqual(await s.join('visitor@example.test'), first);
  assert.equal(s.emails().length, 1);
  const old = s.link();
  for (let i = 0; i < 5; i++) { s.state.now += 11 * 60000; assert.deepEqual(await s.join('visitor@example.test', { limit: 60 }), first); /* The stand-in limiter never resets. */
    }
  assert.equal(s.emails().length, 3);
  assert.equal((await s.confirm(old)).status, 400, 'only the newest link works');
  assert.equal((await s.confirm(s.link())).status, 200);
});

check('someone already on the list gets the same answer as a stranger', {}, async (s) => {
  s.state.contacts.set('member@example.test', { unsubscribed: false, segments: [SEGMENT] });
  assert.deepEqual(await s.join('member@example.test'), await s.join('stranger@example.test'));
});

check('someone who unsubscribed can come back, but only by confirming', {}, async (s) => {
  s.state.contacts.set('visitor@example.test', { unsubscribed: true, segments: [] });
  await s.join('visitor@example.test');
  assert.equal(s.state.contacts.get('visitor@example.test').unsubscribed, true);
  await s.confirm(s.link());
  assert.deepEqual(s.state.contacts.get('visitor@example.test'), { unsubscribed: false, segments: [SEGMENT] });
});

check('links expire after 48 hours and cannot be changed or made up', {}, async (s) => {
  await s.join('visitor@example.test');
  const token = s.link();
  const changed = token.slice(0, 30) + (token[30] === 'A' ? 'B' : 'A') + token.slice(31);
  for (const bad of [changed, 'nonsense', '', null, `${'A'.repeat(16)}.${'A'.repeat(80)}`]) assert.equal((await s.confirm(bad)).status, 400);
  s.state.now += 48 * 3600000;
  assert.equal((await s.confirm(token)).status, 400);
  assert.equal(s.state.contacts.size, 0);
});

let listDown = true;
check('if the list cannot be reached, the link still works later', { answer: ({ path }) => path === '/contacts' && listDown ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 503);
  listDown = false;
  assert.equal((await s.confirm(s.link())).status, 200);
});

check('the daily cap holds, even for simultaneous sign-ups, and resets the next day', { signup: { DAILY_CAP: '3' } }, async (s) => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => s.join(`visitor${i}@example.test`)));
  assert.equal(results.filter(({ status }) => status === 200).length, 3);
  assert.equal(s.emails().length, 3);
  s.state.now += 86400000;
  assert.equal((await s.join('late@example.test')).status, 200);
});

check('sign-ups pause before the free limit, and when usage cannot be read', {}, async (s) => {
  for (const used of [950, 1000, null, -1]) { s.state.used = used; assert.equal((await s.join('visitor@example.test')).status, 503, String(used)); }
  assert.equal(s.emails().length, 0);
  s.state.used = 949;
  assert.equal((await s.join('visitor@example.test')).status, 200);
});

check('closed means closed', { signup: { SIGNUPS_OPEN: 'false' } }, async (s) => {
  assert.equal((await s.join('visitor@example.test')).status, 503);
  assert.equal((await s.confirm('x')).status, 503);
  assert.equal(s.state.calls.length, 0);
});

check('bad requests stop before any email', {}, async (s) => {
  const good = { email: 'visitor@example.test', token: 'synthetic-token' };
  const path = '/api/newsletter/subscribe';
  for (const email of ['', 'nope', 'a b@example.test', 'a@b', 'a..b@example.test', 'a@example.test\r\nBcc: b@example.test', 5, ['a@example.test'], `${'a'.repeat(250)}@example.test`]) assert.equal((await s.join(email)).status, 400, String(email));
  assert.equal((await s.post(path, good, { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await s.post(path, good, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await s.post(path, '{')).status, 400);
  assert.equal((await s.post(path, 'x'.repeat(5000))).status, 413);
  assert.equal((await s.post(path, null, { method: 'GET' })).status, 405);
  assert.equal((await s.post(`${path}?a=1`, good)).status, 404);
  assert.equal((await s.post(path, good, { limit: 0 })).status, 429);
  assert.equal(s.state.calls.length, 0);
});

for (const [name, verdict] of Object.entries({
  failed: { success: false }, 'from another site': { hostname: 'other.example' }, 'from the membership form': { action: 'membership_request' }, old: { challenge_ts: new Date(START - 400000).toISOString() }
})) check(`a security check that is ${name} is refused`, { answer: ({ host }) => host === 'challenges.cloudflare.com' ? Response.json({ success: true, hostname: 'bigsoxstudios.com', action: 'newsletter_signup', challenge_ts: new Date(START).toISOString(), ...verdict }) : undefined }, async (s) => {
  assert.equal((await s.join('visitor@example.test')).status, 400);
  assert.equal(s.emails().length, 0);
});

check('the approved issue goes out once, at 9 AM on Thursday in Austin', { feed: { version: 1, issues: [issue('first', { sendOn: '2027-01-07' })], quiet: [issue('quiet-a')] } }, async (s) => {
  for (const time of [THURSDAY - 3600000, THURSDAY + 3600000, THURSDAY - 86400000]) assert.equal(await s.run(time), 'not_now');
  assert.deepEqual((await Promise.all([s.run(THURSDAY), s.run(THURSDAY)])).sort(), ['already_done', 'sent']);
  assert.equal(await s.run(THURSDAY + 1200000), 'already_done');
  const [draft, send] = s.broadcasts();
  assert.equal(s.broadcasts().length, 2);
  assert.deepEqual([draft.body.segment_id, draft.body.subject, draft.body.send], [SEGMENT, 'Subject first', undefined]);
  assert.equal(send.path, `/broadcasts/${DRAFT}/send`);
});

check('summer time is handled', { feed: { version: 1, issues: [issue('july', { sendOn: '2027-07-08' })], quiet: [] } }, async (s) => {
  assert.equal(await s.run(Date.parse('2027-07-08T15:00:00Z')), 'not_now');
  assert.equal(await s.run(Date.parse('2027-07-08T14:00:00Z')), 'sent');
});

check('quiet weeks: a note, then a skip, then a different note', { feed: { version: 1, issues: [], quiet: [issue('quiet-a'), issue('quiet-b')] } }, async (s) => {
  const results = [];
  for (let week = 0; week < 5; week++) results.push(await s.run(THURSDAY + week * WEEK));
  assert.deepEqual(results, ['sent', 'skipped', 'sent', 'skipped', 'sent']);
  assert.deepEqual(s.broadcasts().filter(({ path }) => path === '/broadcasts').map(({ body }) => body.subject), ['Subject quiet-a', 'Subject quiet-b', 'Subject quiet-a']);
});

check('the off switch stops sending', { keeper: { SEND_ENABLED: 'false' }, feed: { version: 1, issues: [issue('first', { sendOn: '2027-01-07' })], quiet: [] } }, async (s) => {
  assert.equal(await s.run(THURSDAY), 'not_now');
  assert.equal(s.state.calls.length, 0);
});

check('anything wrong with the content means nothing is sent', {}, async (s) => {
  const day = { sendOn: '2027-01-07' }, wrap = (...issues) => ({ version: 1, issues, quiet: [issue('quiet-a')] });
  const bad = ['not json', {}, { version: 2, issues: [], quiet: [] }, wrap(issue('a', day), issue('b', day)), wrap(issue('a', { ...day, html: '<p>No way out</p>' })), wrap(issue('a', { ...day, text: 'No way out' })),
    wrap(issue('a', { ...day, subject: '' })), wrap(issue('a', { ...day, html: `${LEAVE}{{{contact.email}}}` })), wrap(issue('a', { ...day, html: `${LEAVE}<script>` })), wrap(issue('a', { ...day, html: LEAVE + 'x'.repeat(90001) }))];
  for (const feed of bad) { s.state.feed = feed; assert.match(await s.run(THURSDAY), /^error:(?:feed|issue)$/); }
  s.state.feed = wrap(issue('a', day)); s.state.feedStatus = 500;
  assert.equal(await s.run(THURSDAY), 'error:feed');
  assert.equal(s.broadcasts().length, 0);
  s.state.feedStatus = 200;
  assert.equal(await s.run(THURSDAY + 1200000), 'sent', 'a repaired issue still goes out in the same hour');
});

let draftFails = true;
check('a failure before sending is retried', { feed: { version: 1, issues: [issue('first', { sendOn: '2027-01-07' })], quiet: [] }, answer: ({ path }) => path === '/broadcasts' && draftFails ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  assert.equal(await s.run(THURSDAY), 'error:resend_refused');
  draftFails = false;
  assert.equal(await s.run(THURSDAY + 1200000), 'sent');
});

check('an unclear answer while sending is never retried', { feed: { version: 1, issues: [issue('first', { sendOn: '2027-01-07' })], quiet: [] }, answer: ({ path }) => path.endsWith('/send') ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  assert.equal(await s.run(THURSDAY), 'error:resend_refused');
  assert.equal(await s.run(THURSDAY + 1200000), 'already_done');
  assert.equal(s.broadcasts().filter(({ path }) => path.endsWith('/send')).length, 1);
});

check('the private Worker answers no web requests', {}, async (s) => {
  assert.equal((await (await s.mf.getWorker('keeper')).fetch(`${SITE}/`)).status, 404);
});

test('both Workers ship switched off, and the private one has no address', () => {
  const [signup, keeper] = ['signup', 'keeper'].map((name) => read(`newsletter/wrangler.${name}.toml`));
  assert.match(signup, /^SIGNUPS_OPEN = "false"$/m);
  assert.match(keeper, /^SEND_ENABLED = "false"$/m);
  assert.match(keeper, /^routes = \[\]$/m);
  for (const config of [signup, keeper]) { assert.match(config, /^workers_dev = false$/m); assert.match(config, /^preview_urls = false$/m); assert.doesNotMatch(config, /d1_databases/); }
  assert.doesNotMatch(signup, /FULL_KEY/);
});

test('built pages: closed without a key, and a policy that allows exactly their own scripts', () => {
  const page = read('dist/newsletter/index.html'), headers = read('dist/_headers');
  if (!process.env.PUBLIC_NEWSLETTER_TURNSTILE_SITE_KEY) { assert.match(page, /Sign-ups aren’t open yet/); assert.doesNotMatch(page, /<form|challenges\.cloudflare/); }
  for (const path of ['newsletter/', 'newsletter/confirm/']) {
    const rule = headers.split(`\n/${path}\n`)[1].split('\n/')[0];
    for (const [, script] of read(`dist/${path}index.html`).matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) assert.ok(rule.includes(createHash('sha256').update(script).digest('base64')));
    assert.doesNotMatch(rule, /script-src[^;]*unsafe/);
  }
});
