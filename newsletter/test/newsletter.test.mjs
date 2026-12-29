import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Miniflare, NoOpLog, convertV4MiniflareOptions } from 'miniflare';
import { emailDigest, issueEmail, quietEmail } from '../../src/lib/newsletter-email.mjs';

// Runs both real Workers in workerd. Every outside request is answered here, so no email is
// sent and no account is touched. All addresses, keys and pull requests are invented.
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const module = (path, change = (text) => text) => ({ type: 'ESModule', path, contents: change(read(path)) });
const SEGMENT = '11111111-1111-4111-8111-111111111111', DRAFT = '22222222-2222-4222-8222-222222222222', TOPIC = '33333333-3333-4333-8333-333333333333', OTHER_TOPIC = '44444444-4444-4444-8444-444444444444';
const SITE = 'https://bigsoxstudios.com', REPO = 'bigsoxfan23/big-sox-studios', MINUTE = 60000, WEEK = 7 * 86400000;
const START = Date.parse('2027-01-05T18:00:00Z'), DAY = '2027-01-07', NINE = Date.parse('2027-01-07T15:00:00Z'), LOCK = NINE - 20 * MINUTE;
const sha = (text) => createHash('sha1').update(text).digest('hex');
const NOT_FOUND = () => Response.json({ statusCode: 404, name: 'not_found', message: 'Contact not found' }, { status: 404 });
const NOTES = 'src/data/newsletter-quiet.json', issuePath = (id) => `src/content/newsletter/${id}.json`;
const issue = (day, extra = {}) => ({ number: 1, sendOn: day, title: `Issue for ${day}`, summary: 'Summary', story: ['Story'], button: { label: 'Go', href: `${SITE}/` }, ...extra });
const note = (id) => ({ id, title: `Note ${id}`, story: ['Nothing.'] });

// The request bodies these calls may have, from Resend's official OpenAPI specification 1.5.1
// (github.com/resend/resend-openapi). Anything else is answered with 422, as a strict server would.
const text = (value) => typeof value === 'string', list = (item) => (value) => Array.isArray(value) && value.every(item), either = (...kinds) => (value) => kinds.some((kind) => kind(value));
const shape = (fields, required) => (value) => value && typeof value === 'object' && !Array.isArray(value) && required.every((key) => key in value) && Object.entries(value).every(([key, item]) => fields[key]?.(item));
const topicChoice = shape({ id: text, subscription: (value) => ['opt_in', 'opt_out'].includes(value) }, ['id', 'subscription']);
const CONTRACT = [
  ['GET', /^\/usage$/, null], ['GET', /^\/contacts\/[^/]+$/, null], ['POST', /^\/contacts\/[^/]+\/segments\/[^/]+$/, null],
  ['POST', /^\/emails$/, shape({ from: text, to: either(text, list(text)), subject: text, reply_to: either(text, list(text)), html: text, text }, ['from', 'to', 'subject'])],
  ['POST', /^\/contacts$/, shape({ email: text, unsubscribed: (value) => typeof value === 'boolean', segments: list(shape({ id: text }, ['id'])), topics: list(topicChoice) }, ['email'])],
  ['PATCH', /^\/contacts\/[^/]+\/topics$/, list(topicChoice)],
  ['POST', /^\/broadcasts$/, shape({ name: text, segment_id: text, topic_id: text, from: text, subject: text, reply_to: list(text), html: text, text }, ['from', 'subject', 'segment_id'])],
  ['POST', /^\/broadcasts\/[^/]+\/send$/, shape({ scheduled_at: text }, [])]
];
const allowed = ({ method, path, body }) => CONTRACT.some(([verb, route, valid]) => verb === method && route.test(path) && (valid ? valid(body) : body === ''));

// The Workers run on this clock, so a test can place them at any moment.
const CLOCK = 'let at = null; const real = Date.now; Date.now = () => at ?? real(); const clock = (url) => { at = Number(url.searchParams.get("at")); return new Response("ok"); };';

async function studio({ signup = {}, keeper = {}, answer = () => undefined } = {}) {
  const state = { calls: [], contacts: new Map(), used: 0, now: START, files: new Map(), site: new Map(), siteStatus: 200, folder: null, broken: [] };
  // A file on main, with how it got there. The live site normally shows the same content.
  let pulls = 0;
  const change = (seed, via) => ({ commit: sha(`${seed}${++pulls}`), pull: via && { number: pulls, merged: true, merged_at: '2027-01-04T18:00:00Z', merged_by: { login: 'bigsoxfan23' }, base: { ref: 'main', repo: { full_name: REPO } }, ...via } });
  const publish = (path, data, { via = {}, live = true } = {}) => {
    state.files.set(path, { data, ...change(path, via) });
    if (path !== NOTES) state.folder = change('folder', via);
    if (live) state.site.set(path, data);
  };
  const remove = (path, via = {}) => { state.files.delete(path); state.site.delete(path); state.folder = change('folder', via); };
  state.folder = change('folder', {});
  const seal = async () => {
    const emails = [...state.site].flatMap(([path, data]) => path === NOTES ? data.notes.map(quietEmail) : [issueEmail({ ...data, id: path.match(/([^/]+)\.json$/)[1] })]);
    return { version: 1, emails: Object.fromEntries(await Promise.all(emails.map(async (email) => [email.id, await emailDigest(email)]))) };
  };
  const github = (path, search) => {
    const changes = [...state.files.values(), state.folder];
    if (path === '/branches/main') return { commit: { sha: sha(JSON.stringify([...state.files])) } };
    if (path === '/contents/src/content/newsletter') return [{ name: '.gitkeep' }, ...[...state.files.keys()].filter((name) => name !== NOTES).map((name) => ({ name: name.split('/').at(-1) }))];
    if (path.startsWith('/contents/')) return { type: 'file', encoding: 'base64', content: Buffer.from(JSON.stringify(state.files.get(path.slice(10)).data)).toString('base64').replace(/.{60}/g, '$&\n') };
    if (path === '/commits') return [{ sha: (search.get('path') === 'src/content/newsletter' ? state.folder : state.files.get(search.get('path'))).commit }];
    if (/^\/commits\/\w+\/pulls$/.test(path)) return [changes.find(({ commit }) => commit === path.split('/')[2]).pull].filter(Boolean);
    if (path.startsWith('/pulls/')) return changes.find(({ pull }) => pull?.number === Number(path.split('/')[2])).pull;
    throw new Error('unexpected GitHub request');
  };
  const outboundService = async (request) => {
    const url = new URL(request.url), body = await request.text();
    const call = { host: url.hostname, method: request.method, path: decodeURIComponent(url.pathname), key: request.headers.get('Authorization'), idempotency: request.headers.get('Idempotency-Key'), body: /^[{[]/.test(body) ? JSON.parse(body) : body };
    state.calls.push(call);
    const special = await answer(call, state, api);
    if (special) return special;
    if (url.hostname === 'hold.test') return new Response('ok');
    if (url.hostname === 'challenges.cloudflare.com') return Response.json({ success: true, hostname: 'bigsoxstudios.com', action: 'newsletter_signup', challenge_ts: new Date(state.now).toISOString() });
    if (url.hostname === 'api.github.com') { assert.ok(call.path.startsWith(`/repos/${REPO}/`)); return Response.json(github(call.path.slice(`/repos/${REPO}`.length), url.searchParams)); }
    assert.equal(url.hostname, 'api.resend.com');
    if (!allowed(call)) { state.broken.push(`${call.method} ${call.path}`); return Response.json({ statusCode: 422, name: 'validation_error', message: 'invalid' }, { status: 422 }); }
    if (call.path === '/emails') return Response.json({ id: DRAFT });
    if (call.path === '/usage') return Response.json({ contacts: { used: state.used, limit: 1000 } });
    if (call.path === '/contacts') { create(call.body); return Response.json({ id: DRAFT }); }
    if (call.path.startsWith('/contacts/')) {
      const [, , email, part, id] = call.path.split('/'), contact = state.contacts.get(email);
      if (!contact) return NOT_FOUND();
      if (part === 'segments') contact.segments.push(id);
      if (part === 'topics') for (const { id: topic, subscription } of call.body) contact.topics[topic] = subscription;
      return Response.json(part ? { id: DRAFT } : { object: 'contact', id: DRAFT, email, unsubscribed: contact.unsubscribed });
    }
    if (call.path.startsWith('/broadcasts')) return Response.json({ id: DRAFT });
    throw new Error('unexpected request');
  };
  const create = ({ email, unsubscribed, segments, topics }) => {
    assert.ok(!state.contacts.has(email), 'a contact is created once');
    state.contacts.set(email, { unsubscribed, segments: segments.map(({ id }) => id), topics: Object.fromEntries(topics.map(({ id, subscription }) => [id, subscription])) });
    state.used++;
  };
  const common = { compatibilityDate: '2026-09-29', outboundService };
  const shared = [module('newsletter/shared.mjs'), module('src/lib/newsletter-email.mjs'), module('membership/common.mjs')];
  const mf = new Miniflare(convertV4MiniflareOptions({ log: new NoOpLog(), workers: [
    { ...common, name: 'signup', serviceBindings: { KEEPER: { name: 'keeper', entrypoint: 'Subscribers' } },
      bindings: { SIGNUPS_OPEN: 'true', RATE_KEY: 'r'.repeat(32), TURNSTILE_SECRET_KEY: 's'.repeat(32), ...signup },
      modules: [{ type: 'ESModule', path: 'entry.mjs', contents: `
        import { createSignup } from './newsletter/signup.mjs';
        ${CLOCK}
        const logs = [], hits = new Map();
        export default { async fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname === '/test-clock') return clock(url);
          if (url.pathname === '/test-logs') return Response.json(logs);
          // What a broken or taken-over public Worker could try with its binding.
          if (url.pathname === '/test-rpc') { const [method, ...values] = await request.json(); try { return Response.json({ result: await env.KEEPER[method](...values) ?? null }); } catch { return Response.json({ refused: true }); } }
          const LIMITER = { async limit({ key }) { hits.set(key, (hits.get(key) ?? 0) + 1); return { success: hits.get(key) <= Number(request.headers.get('x-test-limit')) }; } };
          return createSignup({ log: (step) => logs.push(step) }).fetch(request, { ...env, LIMITER });
        } };` }, module('newsletter/signup.mjs'), ...shared] },
    { ...common, name: 'keeper', durableObjects: { STORE: { className: 'SignupStore', useSQLite: true }, LEDGER: { className: 'SendLedger', useSQLite: true } },
      serviceBindings: { SITE: async (request) => { assert.equal(new URL(request.url).pathname, '/newsletter/seal.json'); return Response.json(await seal(), { status: state.siteStatus }); } },
      bindings: { SEND_ENABLED: 'true', DAILY_CAP: '50', SEGMENT_ID: SEGMENT, TOPIC_ID: TOPIC, RESEND_FULL_KEY: 'synthetic-full-key', LINK_KEY: 'k'.repeat(32), CONTACTS_COUNTED: '2027-01-05T17:00Z 0', ...keeper },
      modules: [{ type: 'ESModule', path: 'entry.mjs', contents: `
        import worker from './newsletter/keeper.mjs';
        import { runWeekly } from './newsletter/weekly.mjs';
        export { SendLedger, SignupStore, Subscribers } from './newsletter/keeper.mjs';
        ${CLOCK}
        const logs = []; console.error = (...words) => logs.push(words.join(' '));
        export default { async fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname === '/test-clock') return clock(url);
          if (url.pathname === '/test-logs') return Response.json(logs);
          if (url.pathname === '/test-late') { const to = Number(url.searchParams.get('at')); globalThis.afterBegin = () => { at = to; }; return new Response('ok'); }
          if (url.pathname === '/test-hold') { globalThis.hold = true; return new Response('ok'); }
          if (url.pathname === '/test-counted') { globalThis.counted = Object.fromEntries(url.searchParams); return new Response('ok'); }
          if (url.pathname === '/test-store') return Response.json(await env.STORE.get(env.STORE.idFromName('signups')).testDump());
          if (url.pathname !== '/test-run') return worker.fetch(request, env);
          // The schedule always claims to be on time. Only the clock above may decide.
          if (url.searchParams.has('event')) { await worker.scheduled({ scheduledTime: ${NINE} }, env); return new Response('done'); }
          try { return new Response(await runWeekly(env)); } catch (error) { return new Response('error:' + error.reason); }
        } };` }, module('newsletter/keeper.mjs'), module('newsletter/weekly.mjs', (text) => text.replace('if (!(await ledger.begin(day)))', 'const began = await ledger.begin(day); globalThis.afterBegin?.(); if (!began)')),
      module('newsletter/subscribers.mjs', (text) => text.replace('created = await resend(', "if (globalThis.hold) await fetch('https://hold.test/'); created = await resend(").replaceAll('this.env.CONTACTS_COUNTED', '(globalThis.counted?.storage ?? this.env.CONTACTS_COUNTED)').replace(/(?<![.\w])env\.CONTACTS_COUNTED/g, '(globalThis.counted?.worker ?? env.CONTACTS_COUNTED)').replace('  purge(now) {', '  testDump() { return Object.fromEntries(["pending", "members", "facts", "daily"].map((name) => [name, this.sql.exec("SELECT * FROM " + name).toArray()])); }\n  purge(now) {')), ...shared] }
  ] }));
  const keeperFetch = async (path) => (await mf.getWorker('keeper')).fetch(`${SITE}${path}`);
  const setClock = async (time) => { state.now = time; await mf.dispatchFetch(`${SITE}/test-clock?at=${time}`); await keeperFetch(`/test-clock?at=${time}`); };
  await setClock(START);
  let visitor = 0;
  const post = async (path, body, { headers = {}, limit = 60, method = 'POST' } = {}) => {
    const response = await mf.dispatchFetch(`${SITE}${path}`, { method, headers: { Origin: SITE, 'Content-Type': 'application/json', 'CF-Connecting-IP': `192.0.2.${visitor++ % 250}`, 'x-test-limit': String(limit), ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    return { status: response.status, message: (await response.json()).message };
  };
  const to = (path) => state.calls.filter((call) => call.host === 'api.resend.com' && call.path === path);
  const api = {
    state, mf, post, publish, remove, setClock, keeperFetch, create, to,
    // A person counts the contacts and changes the setting. A new one can reach the Worker before its storage.
    setCounted: (worker, storage = worker) => keeperFetch(`/test-counted?${new URLSearchParams({ worker, storage })}`),
    count: async (total, time = state.now) => { state.used = total; await api.setCounted(`${new Date(time).toISOString().slice(0, 16)}Z ${total}`); },
    later: (time) => setClock(state.now + time),
    join: (email, options) => post('/api/newsletter/subscribe', { email, token: 'synthetic-token' }, options),
    confirm: (token) => post('/api/newsletter/confirm', { token }),
    emails: () => to('/emails'), created: () => to('/contacts'),
    link: (email) => to('/emails').findLast(({ body }) => !email || body.to[0] === email).body.text.match(/confirm\/#(\S+)/)[1],
    rpc: async (...call) => (await mf.dispatchFetch(`${SITE}/test-rpc`, { method: 'POST', body: JSON.stringify(call) })).json(),
    kept: async () => JSON.stringify([await (await keeperFetch('/test-store')).json(), await (await keeperFetch('/test-logs')).json(), await (await mf.dispatchFetch(`${SITE}/test-logs`)).json()]),
    drafts: () => to('/broadcasts'), sends: () => to(`/broadcasts/${DRAFT}/send`),
    run: async (time) => { if (time) await setClock(time); return (await keeperFetch('/test-run')).text(); }
  };
  return api;
}
// Resend's contact number, when a test makes it fall behind.
let stale = null;
const check = (name, options, body) => test(name, async () => { stale = null; const s = await studio(options); try { await body(s); assert.deepEqual(s.state.broken, [], 'every request follows the specification'); } finally { await s.mf.dispose(); } });
const gate = () => { let open; const wait = new Promise((resolve) => { open = resolve; }); return { wait, open }; };

// ---- Signing up and confirming

check('sign up, confirm, join the list', {}, async (s) => {
  const answer = await s.join('  Visitor@Example.TEST ');
  assert.equal(answer.status, 200);
  assert.match(answer.message, /inbox/);
  const [email] = s.emails();
  assert.deepEqual([email.body.to, email.body.reply_to], [['visitor@example.test'], 'support@bigsoxstudios.com']);
  assert.match(email.body.from, /<newsletter@news\.bigsoxstudios\.com>$/);
  assert.ok(email.idempotency);
  assert.equal(s.state.contacts.size, 0, 'nobody joins before confirming');
  assert.equal((await s.confirm(s.link())).status, 200);
  assert.deepEqual(s.state.contacts.get('visitor@example.test'), { unsubscribed: false, segments: [SEGMENT], topics: { [TOPIC]: 'opt_in' } });
  assert.equal((await s.confirm(s.link())).status, 400, 'a link works once');
});

check('no address is stored or logged, before or after a failure', { answer: ({ path }) => path === '/emails' ? new Response('visitor@example.test', { status: 422 }) : undefined }, async (s) => {
  assert.equal((await s.join('visitor@example.test')).status, 503);
  const kept = await s.kept();
  assert.match(kept, /resend_refused/);
  assert.doesNotMatch(kept, /visitor|example/i);
});

check('a repeat gets the same answer but no second email, and never more than three', {}, async (s) => {
  const first = await s.join('visitor@example.test');
  assert.deepEqual(await s.join('visitor@example.test'), first);
  assert.equal(s.emails().length, 1);
  const old = s.link();
  for (let i = 0; i < 5; i++) { await s.later(11 * MINUTE); assert.deepEqual(await s.join('visitor@example.test'), first); }
  assert.equal(s.emails().length, 3);
  assert.equal((await s.confirm(old)).status, 400, 'only the newest link works');
  assert.equal((await s.confirm(s.link())).status, 200);
});

check('someone already on the list gets the same answer as a stranger', {}, async (s) => {
  s.state.contacts.set('member@example.test', { unsubscribed: false, segments: [SEGMENT], topics: {} });
  assert.deepEqual(await s.join('member@example.test'), await s.join('stranger@example.test'));
});

check('coming back turns on this newsletter only', {}, async (s) => {
  s.state.contacts.set('visitor@example.test', { unsubscribed: false, segments: [], topics: { [TOPIC]: 'opt_out', [OTHER_TOPIC]: 'opt_out' } });
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 200);
  assert.deepEqual(s.state.contacts.get('visitor@example.test'), { unsubscribed: false, segments: [SEGMENT], topics: { [TOPIC]: 'opt_in', [OTHER_TOPIC]: 'opt_out' } });
  assert.equal(s.created().length, 0);
});

check('someone who left all studio email is not switched back on', {}, async (s) => {
  const before = { unsubscribed: true, segments: [], topics: { [OTHER_TOPIC]: 'opt_in' } };
  s.state.contacts.set('visitor@example.test', structuredClone(before));
  await s.join('visitor@example.test');
  const answer = await s.confirm(s.link());
  assert.equal(answer.status, 409);
  assert.match(answer.message, /support@/);
  assert.deepEqual(s.state.contacts.get('visitor@example.test'), before);
});

check('links expire after 48 hours and cannot be changed or made up', {}, async (s) => {
  await s.join('visitor@example.test');
  const token = s.link();
  const changed = token.slice(0, 30) + (token[30] === 'A' ? 'B' : 'A') + token.slice(31);
  for (const bad of [changed, 'nonsense', '', null, `${'A'.repeat(16)}.${'A'.repeat(80)}`]) assert.equal((await s.confirm(bad)).status, 400);
  await s.later(48 * 60 * MINUTE);
  assert.equal((await s.confirm(token)).status, 400);
  assert.equal(s.state.contacts.size, 0);
});

check('the daily cap holds, even for simultaneous sign-ups, and resets the next day', { keeper: { DAILY_CAP: '3' } }, async (s) => {
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => s.join(`visitor${i}@example.test`)));
  assert.equal(results.filter(({ status }) => status === 200).length, 3);
  assert.equal(s.emails().length, 3);
  await s.later(24 * 60 * MINUTE);
  assert.equal((await s.join('late@example.test')).status, 200);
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

// ---- Review finding 1: only a used link can add someone

check('finding 1: the public Worker cannot add an address, whatever it calls', {}, async (s) => {
  for (const method of ['add', 'addSubscriber', 'hasRoom', 'confirmLink', 'requestLink', 'reserve', 'claim', 'takePlace', 'env', 'ctx', 'scheduled']) assert.deepEqual(await s.rpc(method, 'stranger@example.test'), { refused: true }, method);
  for (const value of ['stranger@example.test', { email: 'stranger@example.test', expires: 9e15 }, ['stranger@example.test'], null]) assert.deepEqual(await s.rpc('confirm', value), { result: 'used' });
  assert.equal(s.created().length, 0);
  // Asking for a link tells the caller nothing it could confirm with.
  assert.deepEqual(await s.rpc('request', 'stranger@example.test'), { result: 'sent' });
  assert.equal(s.emails().length, 1);
  assert.equal(s.created().length, 0);
});

check('finding 1: a link made with another key is refused', {}, async (s) => {
  const forger = await studio({ keeper: { LINK_KEY: 'r'.repeat(32) } });
  try {
    await forger.join('stranger@example.test');
    await s.join('stranger@example.test');
    assert.deepEqual(await s.rpc('confirm', forger.link()), { result: 'used' });
    assert.equal(s.created().length, 0);
  } finally { await forger.mf.dispose(); }
});

check('finding 1: only the private Worker uses the Resend key', {}, async (s) => {
  await s.join('visitor@example.test');
  await s.confirm(s.link());
  for (const call of s.state.calls) assert.equal(call.key, call.host === 'api.resend.com' ? 'Bearer synthetic-full-key' : null, call.path);
  assert.doesNotMatch(read('newsletter/signup.mjs') + read('newsletter/wrangler.signup.toml'), /RESEND_|FULL_KEY|LINK_KEY/);
});

// ---- Review finding 2: one link, one confirmation

const slow = gate();
check('finding 2: simultaneous uses of one link create one contact', { answer: async ({ path }) => { if (path === '/contacts') await slow.wait; } }, async (s) => {
  await s.join('visitor@example.test');
  const token = s.link();
  const all = Array.from({ length: 6 }, () => s.confirm(token));
  await new Promise((resolve) => setTimeout(resolve, 500));
  slow.open();
  const statuses = (await Promise.all(all)).map(({ status }) => status).sort();
  assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409]);
  assert.equal(s.created().length, 1);
  assert.equal((await s.confirm(token)).status, 400);
});

for (const [name, path] of Object.entries({ 'reading the contact': '/contacts/visitor@example.test', 'reading usage': '/usage' })) {
  let calls = 0;
  check(`finding 2: a failure while ${name} can be retried at once`, { answer: (call) => call.path === path && ++calls === (path === '/usage' ? 2 : 1) ? new Response(null, { status: 500 }) : undefined }, async (s) => {
    await s.join('visitor@example.test');
    assert.equal((await s.confirm(s.link())).status, 503);
    assert.equal((await s.confirm(s.link())).status, 200);
    assert.equal(s.created().length, 1);
  });
}

let refusals = 0;
check('finding 2: a clear refusal can be retried at once', { answer: ({ path }) => path === '/contacts' && ++refusals === 1 ? new Response(null, { status: 429 }) : undefined }, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 503);
  assert.equal((await s.confirm(s.link())).status, 200);
  assert.equal(s.state.contacts.size, 1);
});

for (const [name, reply] of Object.entries({ 'a server error': () => new Response(null, { status: 502 }), 'a conflict': () => Response.json({ name: 'conflict' }, { status: 409 }), 'a success without an id': () => Response.json({}), 'a success with null': () => Response.json(null), 'a success that is not JSON': () => new Response('ok') }))
  for (const created of [true, false]) check(`round 2, finding 1: after ${name}, with the contact ${created ? '' : 'not '}created, it is never requested again`, { answer: ({ path, body }, state, api) => {
    if (path !== '/contacts') return undefined;
    if (created && !state.contacts.size) api.create(body);
    return reply();
  } }, async (s) => {
    await s.join('visitor@example.test');
    assert.equal((await s.confirm(s.link())).status, 503);
    // At once, after the lease, and with a completely new link days later.
    for (const wait of [0, 3 * MINUTE, 3 * 24 * 60 * MINUTE]) {
      await s.later(wait);
      if (wait > 24 * 60 * MINUTE) await s.join('visitor@example.test');
      const answer = await s.confirm(s.link());
      if (created) { assert.equal(answer.status, 200); break; }
      assert.equal(answer.status, 409);
      assert.match(answer.message, /support@/);
    }
    assert.equal(s.created().length, 1);
    if (created) assert.equal(s.state.contacts.get('visitor@example.test').topics[TOPIC], 'opt_in');
  });

const using = gate();
check('finding 2: a new link cannot replace one that is being used', { answer: async ({ path }) => { if (path === '/contacts') await using.wait; } }, async (s) => {
  await s.join('visitor@example.test');
  await s.later(11 * MINUTE);
  const first = s.confirm(s.link());
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await s.join('visitor@example.test')).status, 200);
  assert.equal(s.emails().length, 1);
  using.open();
  assert.equal((await first).status, 200);
});

let hidden = true;
check('round 2, finding 1: a contact that Resend shows late is found later, not requested again', { answer: ({ path, body, method }, state, api) => {
  if (path === '/contacts') { api.create(body); return new Response(null, { status: 504 }); }
  if (method === 'GET' && path.startsWith('/contacts/') && hidden) return NOT_FOUND();
} }, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 503);
  await s.later(3 * MINUTE);
  assert.equal((await s.confirm(s.link())).status, 409);
  hidden = false;
  assert.equal((await s.confirm(s.link())).status, 200);
  assert.equal(s.created().length, 1);
});

check('round 2, finding 1: a real timeout counts as unclear', { answer: async ({ path, body }, state, api) => {
  if (path === '/contacts') { api.create(body); await new Promise((resolve) => setTimeout(resolve, 12000)); }
  if (path.startsWith('/contacts/') && !path.includes('/', 10)) return NOT_FOUND();
} }, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 503);
  await s.later(3 * MINUTE);
  assert.equal((await s.confirm(s.link())).status, 409);
  assert.equal(s.created().length, 1);
});

const stuck = gate();
check('round 2, finding 1: a confirmation that stops halfway is not repeated by the next one', { answer: async ({ path }) => { if (path === '/contacts') { await stuck.wait; return new Response(null, { status: 502 }); } } }, async (s) => {
  await s.join('visitor@example.test');
  const lost = s.confirm(s.link());
  await new Promise((resolve) => setTimeout(resolve, 300));
  await s.later(3 * MINUTE);
  assert.equal((await s.confirm(s.link())).status, 409, 'the lease is over, the intent is not');
  assert.equal(s.created().length, 1);
  stuck.open();
  await lost;
  assert.equal((await s.confirm(s.link())).status, 409);
  assert.equal(s.created().length, 1);
});

check('round 2, finding 1: a stale "not found" after a success does not lead to a second request', {}, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 200);
  s.state.contacts.clear();
  await s.later(3 * 24 * 60 * MINUTE);
  await s.join('visitor@example.test');
  const answer = await s.confirm(s.link());
  assert.equal(answer.status, 409);
  assert.match(answer.message, /joined before.*support@/);
  assert.equal(s.created().length, 1);
});

for (const [name, reply] of Object.entries({
  null: () => Response.json(null), 'an empty object': () => Response.json({}), 'a list': () => Response.json([]), 'text': () => new Response('hello'), 'no id': () => Response.json({ email: 'visitor@example.test', unsubscribed: false }),
  'someone else': () => Response.json({ id: DRAFT, email: 'other@example.test', unsubscribed: false }), 'no subscription status': () => Response.json({ id: DRAFT, email: 'visitor@example.test' }),
  'an unexplained 404': () => new Response(null, { status: 404 }), 'a 404 with another name': () => Response.json({ name: 'something_else' }, { status: 404 })
})) check(`round 2, finding 2: when looking up a contact returns ${name}, nothing is changed`, { answer: ({ method, path }) => method === 'GET' && path.startsWith('/contacts/') ? reply() : undefined }, async (s) => {
  await s.join('visitor@example.test');
  assert.equal((await s.confirm(s.link())).status, 503);
  assert.deepEqual(s.state.calls.filter(({ method, path }) => method !== 'GET' && path.startsWith('/contacts')), []);
});

// ---- Review finding 3: the contact limit is checked when someone joins

check('finding 3: a link sent at 949 contacts cannot add anyone at 950', {}, async (s) => {
  await s.count(949);
  assert.equal((await s.join('visitor@example.test')).status, 200);
  s.state.used = 950;
  assert.equal((await s.confirm(s.link())).status, 503);
  assert.equal(s.created().length, 0);
  s.state.used = 949;
  assert.equal((await s.confirm(s.link())).status, 503, 'a lower count can be an old one, so it does not free the place');
  assert.equal(s.created().length, 0);
});

const crowd = gate();
check('finding 3: people confirming together cannot pass the limit', { answer: async ({ path }) => { if (path === '/contacts') await crowd.wait; } }, async (s) => {
  const people = Array.from({ length: 6 }, (_, i) => `visitor${i}@example.test`);
  for (const email of people) await s.join(email);
  await s.count(947);
  const all = people.map((email) => s.confirm(s.link(email)));
  await new Promise((resolve) => setTimeout(resolve, 700));
  crowd.open();
  assert.equal((await Promise.all(all)).filter(({ status }) => status === 200).length, 3);
  assert.equal(s.state.contacts.size, 3);
  assert.equal(s.state.used, 950);
});

let frozen = null;
check('finding 3: a contact count that updates late is made up for', { answer: ({ path }) => path === '/usage' && frozen !== null ? Response.json({ contacts: { used: frozen } }) : undefined }, async (s) => {
  const people = Array.from({ length: 3 }, (_, i) => `visitor${i}@example.test`);
  for (const email of people) await s.join(email);
  await s.count(948);
  frozen = 948;
  const statuses = [];
  for (const email of people) statuses.push((await s.confirm(s.link(email))).status);
  assert.deepEqual(statuses, [200, 200, 503]);
});

check('finding 3: no more links go out than there are places left', {}, async (s) => {
  await s.count(947);
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await s.join(`visitor${i}@example.test`)).status);
  assert.deepEqual(statuses, [200, 200, 200, 503, 503]);
});

for (const used of [950, 1000, null, -1, '5', 1.5]) check(`finding 3: nobody signs up or joins when usage reads ${JSON.stringify(used)}`, {}, async (s) => {
  await s.join('early@example.test');
  s.state.used = used;
  assert.equal((await s.join('visitor@example.test')).status, 503);
  assert.equal((await s.confirm(s.link('early@example.test'))).status, 503);
  assert.equal(s.emails().length, 1);
  assert.equal(s.created().length, 0);
});

let lateCount = null;
check('round 2, finding 3: a contact count that stays behind for days cannot let anyone past the limit', { answer: ({ path }) => path === '/usage' && lateCount !== null ? Response.json({ contacts: { used: lateCount } }) : undefined }, async (s) => {
  const people = Array.from({ length: 4 }, (_, i) => `visitor${i}@example.test`);
  for (const email of people) await s.join(email);
  await s.count(948);
  lateCount = 948;
  const statuses = [];
  for (const email of people) { statuses.push((await s.confirm(s.link(email))).status); await s.later(11 * 60 * MINUTE); }
  assert.deepEqual(statuses, [200, 200, 503, 503]);
  // A lower count later on is no reason to believe that there is room.
  lateCount = 900;
  await s.later(5 * 24 * 60 * MINUTE);
  assert.equal((await s.join('late@example.test')).status, 503);
  assert.equal(s.created().length, 2);
});

check('round 2, finding 3: a place with an unclear result stays taken', { answer: ({ path }) => path === '/contacts' ? new Response(null, { status: 502 }) : undefined }, async (s) => {
  await s.join('first@example.test'); await s.join('second@example.test');
  await s.count(949);
  assert.equal((await s.confirm(s.link('first@example.test'))).status, 503);
  await s.later(24 * 60 * MINUTE);
  assert.equal((await s.confirm(s.link('second@example.test'))).status, 503);
  assert.equal(s.created().length, 1);
});

let refused = true;
check('round 2, finding 3: a place that was clearly refused is free again', { answer: ({ path }) => path === '/contacts' && refused ? Response.json({ name: 'validation_error' }, { status: 422 }) : undefined }, async (s) => {
  await s.join('first@example.test'); await s.join('second@example.test');
  await s.count(949);
  assert.equal((await s.confirm(s.link('first@example.test'))).status, 503);
  refused = false;
  assert.equal((await s.confirm(s.link('second@example.test'))).status, 200);
  assert.equal(s.state.used, 950);
});

// ---- Review 3: contacts that are added some other way

// Lets a test wait until a request is held up, and let it go later.
const hold = () => { const here = gate(), arrival = gate(); return { wait: here.wait, open: here.open, arrived: arrival.wait, reached: arrival.open }; };
let held = null;
const outside = (s, email) => s.create({ email, unsubscribed: false, segments: [], topics: [] });
const behind = { answer: ({ path }) => path === '/usage' && stale !== null ? Response.json({ contacts: { used: stale } }) : undefined };

check('review 3: the reviewer’s case, following the steps: the limit holds with a stale count', behind, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.count(948);
  stale = 948;
  assert.equal((await s.confirm(s.link('one@example.test'))).status, 200);
  // Pause, wait, add the outside contact, count, resume. Resend still says 948 throughout.
  await s.setCounted('paused');
  const paused = await s.confirm(s.link('two@example.test'));
  assert.deepEqual([paused.status, /short break/.test(paused.message)], [503, true]);
  assert.equal((await s.join('three@example.test')).status, 503);
  await s.later(20 * MINUTE);
  outside(s, 'friend@example.test');
  await s.count(950);
  for (let i = 0; i < 3; i++) { assert.equal((await s.confirm(s.link('two@example.test'))).status, 503); await s.later(11 * 60 * MINUTE); }
  assert.equal(s.state.used, 950);
  assert.equal(s.created().length, 1);
});

check('review 3: an outside contact nobody announced stops joining until someone counts again', {}, async (s) => {
  for (const name of ['one', 'two', 'three']) await s.join(`${name}@example.test`);
  assert.equal((await s.confirm(s.link('one@example.test'))).status, 200);
  outside(s, 'friend@example.test');
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 503);
  // A lower, older number afterwards doesn't undo it, and neither does the same count again.
  s.state.used = 1;
  await s.later(5 * MINUTE);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 503);
  assert.match(await s.kept(), /contacts_added_elsewhere/);
  await s.count(2);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 200);
});

// This is the known limit, not a goal. README.md explains why the steps matter.
check('review 3: an outside contact that is neither announced nor visible in Resend’s number can’t be noticed', behind, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.count(948);
  stale = 948;
  await s.confirm(s.link('one@example.test'));
  outside(s, 'friend@example.test');
  await s.confirm(s.link('two@example.test'));
  assert.equal(s.state.used, 951, 'one over for one hidden contact, inside the 50 spare places below 1,000');
  // As soon as Resend's number catches up, joining stops.
  stale = null;
  assert.equal((await s.join('three@example.test')).status, 503);
  assert.match(await s.kept(), /contacts_added_elsewhere/);
});

for (const value of ['paused', '', '412', 'true', '2027-01-05T17:00Z', '2027-01-05T17:00Z -1', '2027-01-05T17:00 5', '2027-13-05T17:00Z 5', '2027-01-05T18:01Z 5', ' 2027-01-05T17:00Z 5'])
  check(`review 3: nobody signs up or joins when the setting is "${value}"`, {}, async (s) => {
    await s.join('early@example.test');
    await s.setCounted(value);
    assert.equal((await s.join('visitor@example.test')).status, 503);
    assert.equal((await s.confirm(s.link('early@example.test'))).status, 503);
    assert.equal(s.emails().length, 1);
    assert.equal(s.created().length, 0);
  });

check('review 3: the private Worker is delivered paused', { keeper: { CONTACTS_COUNTED: read('newsletter/wrangler.keeper.toml').match(/^CONTACTS_COUNTED = "(.*)"$/m)[1] } }, async (s) => {
  assert.equal((await s.join('visitor@example.test')).status, 503);
  assert.equal(s.emails().length, 0);
});

check('review 3: a pause works as soon as the Worker or its storage has it, and an old setting can’t come back', {}, async (s) => {
  await s.join('visitor@example.test');
  const old = '2027-01-05T17:00Z 0', now = '2027-01-05T18:06Z 0';
  await s.later(5 * MINUTE);
  await s.setCounted('paused', old);
  assert.equal((await s.confirm(s.link())).status, 503);
  await s.later(MINUTE);
  for (const [worker, storage] of [[old, now], [now, old]]) {
    await s.setCounted(worker, storage);
    assert.equal((await s.confirm(s.link())).status, 503, `${worker} / ${storage}`);
  }
  await s.setCounted(now);
  assert.equal((await s.join('other@example.test')).status, 200);
  await s.setCounted(old);
  assert.equal((await s.confirm(s.link('visitor@example.test'))).status, 503, 'the older count is refused');
  assert.equal(s.created().length, 0);
});

const midway = gate();
check('review 3: a join that was already under way when the pause began is still counted', { answer: async ({ path }) => {
  if (path === '/contacts') await midway.wait;
  if (path === '/usage' && stale !== null) return Response.json({ contacts: { used: stale } });
} }, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.count(948);
  stale = 948;
  const first = s.confirm(s.link('one@example.test'));
  await new Promise((resolve) => setTimeout(resolve, 300));
  await s.setCounted('paused');
  await s.later(5 * MINUTE);
  // Someone counts too early: the slow join is not in Resend yet, and one outside contact is.
  outside(s, 'friend@example.test');
  await s.count(949);
  midway.open();
  assert.equal((await first).status, 200);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 503);
  assert.equal(s.state.used, 950);
});

check('review 3: a count includes earlier members once, and frees the places of deleted contacts', {}, async (s) => {
  for (let i = 0; i < 4; i++) await s.join(`visitor${i}@example.test`);
  for (let i = 0; i < 3; i++) assert.equal((await s.confirm(s.link(`visitor${i}@example.test`))).status, 200);
  await s.later(20 * MINUTE);
  // 949 in total, the three members included: exactly one place is left.
  await s.count(949);
  assert.equal((await s.confirm(s.link('visitor3@example.test'))).status, 200);
  assert.equal((await s.join('late@example.test')).status, 503);
  await s.later(20 * MINUTE);
  s.state.contacts.delete('visitor0@example.test');
  await s.count(949);
  assert.equal((await s.join('late@example.test')).status, 200);
  assert.equal((await s.confirm(s.link('late@example.test'))).status, 200);
  assert.equal(s.state.used, 950);
});

let lost = true;
check('review 3: someone with an unclear result can be added by hand without a pause, and is counted once', { answer: ({ path }) => path === '/contacts' && lost ? new Response(null, { status: 502 }) : undefined }, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.count(948);
  assert.equal((await s.confirm(s.link('one@example.test'))).status, 503);
  assert.match((await s.confirm(s.link('one@example.test'))).message, /couldn’t tell/);
  outside(s, 'one@example.test');
  lost = false;
  assert.equal((await s.confirm(s.link('one@example.test'))).status, 200);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 200, 'the last place is still there');
  assert.equal((await s.join('late@example.test')).status, 503);
  assert.equal(s.state.used, 950);
});

check('review 3: an unclear result stays counted after a new count, also when it is settled later', { answer: ({ path, body }) => path === '/contacts' && body.email.startsWith('one') ? new Response(null, { status: 502 }) : undefined }, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.confirm(s.link('one@example.test'));
  await s.later(20 * MINUTE);
  await s.count(949);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 503);
  outside(s, 'one@example.test');
  assert.equal((await s.confirm(s.link('one@example.test'))).status, 200);
  await s.later(20 * MINUTE);
  assert.equal((await s.confirm(s.link('two@example.test'))).status, 503);
  assert.equal(s.state.used, 950);
});

check('review 3: a pause doesn’t stop someone who is already a contact', {}, async (s) => {
  s.state.contacts.set('visitor@example.test', { unsubscribed: false, segments: [], topics: {} });
  await s.join('visitor@example.test');
  await s.setCounted('paused');
  assert.equal((await s.confirm(s.link())).status, 200);
  assert.equal(s.created().length, 0);
});

// ---- Review 4: strict counts, one total per count, and requests that are held up

// A first count so old that only the one being tested can be the reason for a refusal.
const EARLY = { keeper: { CONTACTS_COUNTED: '2020-01-01T00:00Z 0' } };
for (const time of ['2026-02-30T17:00Z', '2026-02-29T17:00Z', '2026-04-31T17:00Z', '2026-12-28T24:00Z', '2026-12-28T23:60Z', '2026-00-10T17:00Z', '2026-12-00T17:00Z', '2026-12-28T17:00:00Z', '2026-12-28T17:00z', '2026-12-28T17:00+00:00', '12026-12-28T17:00Z', '2027-01-05T18:01Z'])
  check(`review 4: a count at ${time} is refused`, EARLY, async (s) => {
    await s.join('early@example.test');
    await s.setCounted(`${time} 0`);
    assert.equal((await s.join('visitor@example.test')).status, 503);
    assert.equal((await s.confirm(s.link('early@example.test'))).status, 503);
    assert.equal(s.created().length, 0);
  });
for (const total of ['', '00', '07', '-0', '1e1', '1.0', '0x1', '1000000', '0 ', '0\n', ' 0'])
  check(`review 4: a total of ${JSON.stringify(total)} is refused`, EARLY, async (s) => {
    await s.join('early@example.test');
    await s.setCounted(`2026-12-28T17:00Z ${total}`);
    assert.equal((await s.confirm(s.link('early@example.test'))).status, 503);
    assert.equal(s.created().length, 0);
  });
for (const time of ['2024-02-29T00:00Z', '2026-12-31T23:59Z', '2027-01-05T18:00Z']) check(`review 4: a real count at ${time} works, and can be used again`, EARLY, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  for (const name of ['one', 'two']) {
    await s.setCounted(`${time} 0`);
    assert.equal((await s.confirm(s.link(`${name}@example.test`))).status, 200);
  }
});

for (const total of [949, 951, 0]) check(`review 4: a count of 950 can’t become ${total} without a newer time`, behind, async (s) => {
  await s.join('visitor@example.test');
  await s.count(950);
  stale = 0;
  assert.equal((await s.confirm(s.link())).status, 503);
  await s.setCounted(`2027-01-05T18:00Z ${total}`);
  for (let i = 0; i < 2; i++) { assert.equal((await s.confirm(s.link())).status, 503); await s.later(10 * MINUTE); }
  assert.equal(s.state.used, 950);
  // A real new count, one minute later, is accepted.
  await s.setCounted('2027-01-05T18:01Z 949');
  assert.equal((await s.confirm(s.link())).status, 200);
});

check('review 4: a pause only ends with a count made after it began', behind, async (s) => {
  await s.join('visitor@example.test');
  await s.count(949);
  stale = 0;
  const before = '2027-01-05T18:00Z 949';
  assert.equal((await s.join('probe@example.test')).status, 503);
  await s.later(5 * MINUTE);
  await s.setCounted('paused');
  assert.equal((await s.join('visitor@example.test')).status, 503, 'someone who just signed up sees the pause too');
  outside(s, 'friend@example.test');
  await s.later(5 * MINUTE);
  for (const value of [before, '2027-01-05T18:04Z 949', '2027-01-05T18:05Z 949']) {
    await s.setCounted(value);
    assert.equal((await s.confirm(s.link())).status, 503, value);
  }
  await s.setCounted('2027-01-05T18:10Z 949');
  assert.equal((await s.confirm(s.link())).status, 200);
});

check('review 4: a short hold-up does no harm, and a dropped request leaves no trace', { answer: async ({ host }) => { if (host === 'hold.test') { held.reached(); await held.wait; } } }, async (s) => {
  for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
  await s.keeperFetch('/test-hold');
  for (const [name, wait, status] of [['one', 20, 200], ['two', 20.001, 503], ['two', 0, 200]]) {
    held = hold();
    const answer = s.confirm(s.link(`${name}@example.test`));
    await Promise.race([held.arrived, answer]);
    await s.later(wait * 1000);
    held.open();
    assert.equal((await answer).status, status);
  }
  assert.equal(s.created().length, 2);
});

let failing = true;
check('review 4: at most 20 results can be unclear, so 20 free places are always enough', { answer: ({ path }) => path === '/contacts' && failing ? new Response(null, { status: 502 }) : undefined }, async (s) => {
  for (let i = 0; i < 23; i++) await s.join(`visitor${i}@example.test`);
  for (let i = 0; i < 22; i++) assert.equal((await s.confirm(s.link(`visitor${i}@example.test`))).status, 503);
  assert.equal(s.created().length, 20);
  failing = false;
  assert.match((await s.confirm(s.link('visitor22@example.test'))).message, /short break/);
  // The most the README allows by hand is 930. All 20 may still turn out to exist: 950, not more.
  await s.later(20 * MINUTE);
  await s.count(930);
  for (let i = 0; i < 20; i++) outside(s, `visitor${i}@example.test`);
  assert.equal((await s.confirm(s.link('visitor22@example.test'))).status, 503);
  assert.equal(s.state.used, 950);
  // Once one is settled and there is room, joining goes on.
  await s.later(20 * MINUTE);
  s.state.contacts.clear();
  outside(s, 'visitor0@example.test');
  assert.equal((await s.confirm(s.link('visitor0@example.test'))).status, 200);
  await s.count(1);
  assert.equal((await s.confirm(s.link('visitor22@example.test'))).status, 200);
});

for (const wait of [21, 60, 16 * 60, 3 * 24 * 3600]) for (const resumed of [false, true])
  check(`review 4: a request held up for ${wait} seconds ${resumed ? 'until after the recount' : 'during the pause'} is never made`, { answer: async ({ host, path }) => {
    if (host === 'hold.test') { held.reached(); await held.wait; }
    if (path === '/usage' && stale !== null) return Response.json({ contacts: { used: stale } });
  } }, async (s) => {
    for (const name of ['one', 'two']) await s.join(`${name}@example.test`);
    await s.count(948);
    stale = 948;
    assert.equal((await s.confirm(s.link('one@example.test'))).status, 200);
    held = hold();
    await s.keeperFetch('/test-hold');
    const late = s.confirm(s.link('two@example.test'));
    await Promise.race([held.arrived, late]);
    await s.setCounted('paused');
    await s.later(wait * 1000);
    assert.equal((await s.join('probe@example.test')).status, 503);
    outside(s, 'friend@example.test');
    if (resumed) { await s.later(5 * MINUTE); await s.count(950); assert.equal((await s.join('probe@example.test')).status, 503); }
    held.open();
    assert.equal((await late).status, 503);
    assert.equal(s.state.used, 950);
    assert.equal(s.created().length, 1);
  });

// ---- Review 5: every pause that is seen counts, whoever sees it

const OLD = '2027-01-05T17:00Z 0', clockAt = (minutes) => `${new Date(START + minutes * MINUTE).toISOString().slice(0, 16)}Z`;
// Tries everything that could lead to a new contact, and expects none.
const closed = async (s, label) => {
  const before = s.created().length;
  const joined = (await s.join(`new-${s.state.calls.length}@example.test`)).status, confirmed = (await s.confirm(s.link('waiting@example.test'))).status;
  assert.deepEqual({ joined, confirmed, requested: s.created().length - before }, { joined: 503, confirmed: 503, requested: 0 }, label);
};
const opened = async (s) => {
  assert.equal((await s.join('fresh@example.test')).status, 200);
  assert.equal((await s.confirm(s.link('waiting@example.test'))).status, 200);
  assert.equal(s.created().at(-1).body.email, 'waiting@example.test');
};

for (const [who, worker, storage] of [['the Worker', 'paused', OLD], ['the storage', OLD, 'paused'], ['both', 'paused', 'paused']])
  check(`review 5: a pause seen by ${who} is kept, so the older count can’t come back`, {}, async (s) => {
    await s.join('waiting@example.test');
    await s.setCounted(worker, storage);
    assert.equal((await s.join('probe@example.test')).status, 503);
    for (const value of [OLD, `${clockAt(0)} 0`]) { await s.setCounted(value); await closed(s, value); await s.later(60 * MINUTE); await closed(s, `${value}, an hour later`); }
    await s.setCounted(`${clockAt(60)} 0`);
    await opened(s);
  });

check('review 5: a pause after an automatic stop needs its own newer count', {}, async (s) => {
  await s.join('waiting@example.test');
  s.state.used = 1;
  assert.equal((await s.join('probe@example.test')).status, 503, 'Resend shows more than expected');
  await s.later(5 * MINUTE);
  await s.setCounted('paused');
  assert.equal((await s.join('probe@example.test')).status, 503);
  await s.later(MINUTE);
  for (const minute of [1, 4, 5]) { await s.setCounted(`${clockAt(minute)} 1`); await closed(s, `counted at minute ${minute}`); }
  await s.setCounted(`${clockAt(6)} 1`);
  await opened(s);
});

check('review 5: an automatic stop after a pause also needs its own newer count', {}, async (s) => {
  await s.join('waiting@example.test');
  await s.setCounted('paused');
  await s.join('probe@example.test');
  await s.later(5 * MINUTE);
  s.state.used = 1;
  await s.setCounted(`${clockAt(2)} 0`);
  await closed(s, 'too few counted');
  await s.setCounted(`${clockAt(3)} 1`);
  await closed(s, 'counted before the stop');
  await s.later(MINUTE);
  await s.setCounted(`${clockAt(6)} 1`);
  await opened(s);
});

check('review 5: the latest pause decides, also for a count that was never used', {}, async (s) => {
  await s.join('waiting@example.test');
  for (const minute of [0, 10, 20]) {
    await s.setCounted('paused');
    await s.join('probe@example.test');
    // This count was made while paused, but another pause is seen before anyone uses it.
    await s.later(5 * MINUTE);
    await s.setCounted(`${clockAt(minute + 5)} 0`);
    await s.later(5 * MINUTE);
  }
  await s.setCounted('paused', `${clockAt(25)} 0`);
  await s.join('probe@example.test');
  for (const minute of [5, 15, 25, 30]) { await s.setCounted(`${clockAt(minute)} 0`); await closed(s, `counted at minute ${minute}`); }
  await s.later(MINUTE);
  await s.setCounted(`${clockAt(31)} 0`);
  await opened(s);
});

let down = false;
check('review 5: a pause is kept when Resend’s number can’t be read', { answer: ({ path }) => path === '/usage' && down ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  await s.join('waiting@example.test');
  down = true;
  await s.setCounted('paused', OLD);
  assert.equal((await s.join('probe@example.test')).status, 503);
  down = false;
  await s.setCounted(OLD);
  await closed(s, 'the older count');
});

for (const [who, email] of [['an existing contact', 'known@example.test'], ['someone new', 'other@example.test']]) for (const [side, worker, storage] of [['Worker', 'paused', OLD], ['storage', OLD, 'paused']])
  check(`review 5: a pause that only the ${side} sees while ${who} confirms is kept`, {}, async (s) => {
    s.state.contacts.set('known@example.test', { unsubscribed: false, segments: [], topics: {} });
    for (const name of ['waiting@example.test', email]) await s.join(name);
    await s.setCounted(worker, storage);
    assert.equal((await s.confirm(s.link(email))).status, email.startsWith('known') ? 200 : 503);
    await s.setCounted(OLD);
    await closed(s, 'the older count');
  });

for (const value of ['Paused', ' paused', 'pause', '', 'false', '0', '2026-02-30T17:00Z 0', '2027-01-05T19:00Z 0'])
  check(`review 5: "${value}" pauses joining just like "paused"`, {}, async (s) => {
    await s.join('waiting@example.test');
    await s.setCounted(value, OLD);
    assert.equal((await s.join('probe@example.test')).status, 503);
    await s.setCounted(OLD);
    await closed(s, 'the older count');
    await s.later(MINUTE);
    await s.setCounted(`${clockAt(1)} 0`);
    await opened(s);
  });

check('review 5: resuming while one side still has the pause needs one more count, never fewer', {}, async (s) => {
  await s.join('waiting@example.test');
  await s.setCounted('paused');
  await s.join('probe@example.test');
  await s.later(5 * MINUTE);
  await s.setCounted(`${clockAt(5)} 0`, 'paused');
  await s.later(2 * MINUTE);
  await closed(s, 'the storage still has the pause');
  await s.setCounted(`${clockAt(5)} 0`);
  await closed(s, 'the pause was seen after this count');
  // Now neither side has a pause any more, so the next count works, also while it is being rolled out.
  await s.later(MINUTE);
  await s.setCounted(`${clockAt(8)} 0`, `${clockAt(5)} 0`);
  await closed(s, 'the two sides differ');
  await s.setCounted(`${clockAt(8)} 0`);
  await opened(s);
});

// ---- Review finding 4 and weekly sending

const THIS = issuePath(`${DAY}-ten-socks`);
check('the approved issue is locked before nine and sent once at nine', {}, async (s) => {
  s.publish(THIS, issue(DAY));
  for (const time of [LOCK - 60 * MINUTE, NINE - 24 * 60 * MINUTE, NINE + 60 * MINUTE]) assert.equal(await s.run(time), 'not_now');
  assert.equal(await s.run(LOCK), 'locked');
  assert.equal(s.drafts().length, 0);
  await s.setClock(NINE);
  assert.deepEqual((await Promise.all([s.run(), s.run()])).sort(), ['already_done', 'sent']);
  assert.equal(await s.run(NINE + 20 * MINUTE), 'already_done');
  assert.equal(s.sends().length, 1);
  const { html, text, ...draft } = s.drafts()[0].body;
  assert.deepEqual(draft, { segment_id: SEGMENT, topic_id: TOPIC, from: 'The Sock Drawer from Big Sox Studios <newsletter@news.bigsoxstudios.com>', reply_to: ['support@bigsoxstudios.com'], name: `${DAY} ${DAY}-ten-socks`, subject: `Issue for ${DAY}` });
  assert.ok(html.includes('Story') && text.includes('Story'));
});

check('finding 4: content that first appears after nine is not sent at a retry', {}, async (s) => {
  assert.match(await s.run(LOCK), /^error/);
  s.publish(THIS, issue(DAY));
  for (const minutes of [0, 20, 40]) assert.equal(await s.run(NINE + minutes * MINUTE), 'error:nothing_locked');
  assert.equal(s.drafts().length, 0);
});

let githubDown = true;
for (const [name, change] of Object.entries({
  edited: (s) => s.publish(THIS, issue(DAY, { story: ['Edited'] })), removed: (s) => s.remove(THIS), replaced: (s) => { s.remove(THIS); s.publish(issuePath(`${DAY}-other`), issue(DAY)); },
  'joined by a second issue': (s) => s.publish(issuePath(`${DAY}-other`), issue(DAY, { number: 2 }))
})) check(`finding 4: an issue ${name} between tries is not sent, in either version`, { answer: ({ host }) => host === 'api.github.com' && githubDown === 'yes' ? new Response(null, { status: 403 }) : undefined }, async (s) => {
  s.publish(THIS, issue(DAY));
  s.publish(NOTES, { notes: [note('quiet-a')] });
  assert.equal(await s.run(LOCK), 'locked');
  githubDown = 'yes';
  assert.equal(await s.run(NINE), 'error:github');
  githubDown = 'no';
  change(s);
  for (const minutes of [20, 40]) assert.match(await s.run(NINE + minutes * MINUTE), /^error:(?:changed_after_lock|issue)$/);
  assert.equal(s.drafts().length, 0);
});

check('finding 4: an issue that arrives after a quiet week was locked stops both', {}, async (s) => {
  s.publish(NOTES, { notes: [note('quiet-a')] });
  assert.equal(await s.run(LOCK), 'locked');
  s.publish(THIS, issue(DAY));
  assert.equal(await s.run(NINE), 'error:changed_after_lock');
  assert.equal(s.drafts().length, 0);
});

check('finding 4: the last approved version before nine is the one that goes out', {}, async (s) => {
  s.publish(THIS, issue(DAY));
  assert.equal(await s.run(LOCK - 20 * MINUTE), 'locked');
  s.publish(THIS, issue(DAY, { title: 'Corrected' }));
  assert.equal(await s.run(LOCK), 'locked');
  assert.equal(await s.run(NINE), 'sent');
  assert.equal(s.drafts()[0].body.subject, 'Corrected');
});

for (const [name, via] of Object.entries({
  'a direct change to main': null, 'a pull request that is not merged': { merged_at: null, merged: false }, 'another account’s merge': { merged_by: { login: 'someone-else' } },
  'a merge into another branch': { base: { ref: 'preview', repo: { full_name: REPO } } }, 'a merge in a copy of the repository': { base: { ref: 'main', repo: { full_name: 'someone-else/big-sox-studios' } } }
})) check(`finding 4: ${name} is not approval`, {}, async (s) => {
  s.publish(THIS, issue(DAY), { via });
  assert.equal(await s.run(LOCK), 'error:approval');
  assert.equal(await s.run(NINE), 'error:nothing_locked');
  assert.equal(s.drafts().length, 0);
});

check('finding 4: content that is only on a site, such as a preview, is never a source', {}, async (s) => {
  s.publish(NOTES, { notes: [note('quiet-a')] });
  s.state.site.set(THIS, issue(DAY));
  assert.equal(await s.run(LOCK), 'locked');
  assert.equal(await s.run(NINE), 'sent');
  assert.equal(s.drafts()[0].body.subject, 'Note quiet-a');
});

check('finding 4: main and the live site must agree on the exact email', {}, async (s) => {
  s.publish(THIS, issue(DAY), { live: false });
  assert.equal(await s.run(LOCK), 'error:site_mismatch', 'not live yet');
  s.state.site.set(THIS, issue(DAY, { story: ['Something else'] }));
  assert.equal(await s.run(), 'error:site_mismatch', 'different content');
  s.state.site.set(THIS, issue(DAY)); s.state.siteStatus = 500;
  assert.equal(await s.run(), 'error:site_mismatch', 'site down');
  s.state.siteStatus = 200;
  assert.equal(await s.run(), 'locked');
});

check('finding 4: a run that starts late goes by the real time', {}, async (s) => {
  s.publish(THIS, issue(DAY));
  await s.run(LOCK);
  await s.setClock(NINE + 61 * MINUTE);
  await s.keeperFetch('/test-run?event');
  assert.equal(await s.run(), 'not_now');
  assert.equal(s.drafts().length, 0);
});

const at = (day, clock, offset = '-06:00') => Date.parse(`${day}T${clock}${offset}`);
for (const [season, day, offset] of [['winter', DAY, '-06:00'], ['summer', '2027-07-08', '-05:00']]) {
  const path = issuePath(`${day}-timing`), merged = (clock) => ({ via: { merged_at: new Date(at(day, clock, offset)).toISOString() } });
  for (const clock of ['08:29:59', '08:30:00']) check(`round 2, finding 4: in ${season}, a merge at ${clock} is in time`, {}, async (s) => {
    s.publish(path, issue(day), merged(clock));
    assert.equal(await s.run(at(day, '08:40:00', offset)), 'locked');
    assert.equal(await s.run(at(day, '09:00:00', offset)), 'sent');
  });
  for (const clock of ['08:30:01', '08:35:00', '08:59:59']) check(`round 2, finding 4: in ${season}, a merge at ${clock} is too late`, {}, async (s) => {
    s.publish(path, issue(day), merged(clock));
    s.publish(NOTES, { notes: [note('quiet-a')] });
    assert.equal(await s.run(at(day, '08:59:59', offset)), 'error:after_cutoff');
    for (const time of ['09:00:00', '09:40:00']) assert.equal(await s.run(at(day, time, offset)), 'error:nothing_locked');
    assert.equal(s.drafts().length, 0);
  });
  check(`round 2: in ${season}, locking and sending keep to their exact hours`, {}, async (s) => {
    s.publish(path, issue(day));
    assert.equal(await s.run(at(day, '07:59:59', offset)), 'not_now');
    assert.equal(await s.run(at(day, '08:00:00', offset)), 'locked');
    assert.equal(await s.run(at(day, '08:59:59', offset)), 'locked');
    for (const clock of ['09:59:45', '10:00:00']) assert.equal(await s.run(at(day, clock, offset)), 'not_now');
    assert.equal(await s.run(at(day, '09:59:44', offset)), 'sent');
  });
}

check('round 2, finding 4: an edit merged after the cutoff stops the earlier version too', {}, async (s) => {
  s.publish(THIS, issue(DAY));
  assert.equal(await s.run(at(DAY, '08:20:00')), 'locked');
  s.publish(THIS, issue(DAY, { title: 'Late' }), { via: { merged_at: new Date(at(DAY, '08:35:00')).toISOString() } });
  assert.equal(await s.run(at(DAY, '08:40:00')), 'error:after_cutoff');
  assert.equal(await s.run(NINE), 'error:after_cutoff');
  assert.equal(s.drafts().length, 0);
});

check('round 2, finding 4: removing the issue after the cutoff does not turn the week into a quiet one', {}, async (s) => {
  s.publish(NOTES, { notes: [note('quiet-a')] });
  s.publish(THIS, issue(DAY));
  s.remove(THIS, { merged_at: new Date(at(DAY, '08:35:00')).toISOString() });
  assert.equal(await s.run(at(DAY, '08:40:00')), 'error:after_cutoff');
  assert.equal(await s.run(NINE), 'error:nothing_locked');
  assert.equal(s.drafts().length, 0);
});

for (const [clock, result] of [['09:59:44', 'sent'], ['09:59:45', 'error:too_late'], ['10:00:00', 'error:too_late'], ['10:07:00', 'error:too_late']]) check(`round 2, finding 5: when the ledger answers at ${clock}, the result is ${result}`, {}, async (s) => {
  s.publish(THIS, issue(DAY));
  await s.run(LOCK);
  await s.keeperFetch(`/test-late?at=${at(DAY, clock)}`);
  assert.equal(await s.run(NINE + 40 * MINUTE), result);
  assert.equal(s.sends().length, result === 'sent' ? 1 : 0);
  // The day is used up either way, even if the clock were wrong for a moment.
  assert.equal(await s.run(NINE + 41 * MINUTE), 'already_done');
  assert.equal(s.sends().length, result === 'sent' ? 1 : 0);
});

let delay = 62 * MINUTE;
check('finding 4: a run that is overtaken by ten o’clock stops before sending', { answer: async ({ path }, state, api) => { if (path === '/broadcasts' && delay) await api.setClock(NINE + delay); } }, async (s) => {
  s.publish(THIS, issue(DAY));
  await s.run(LOCK);
  assert.equal(await s.run(NINE), 'error:too_late');
  assert.equal(s.sends().length, 0);
});

check('summer time is handled', {}, async (s) => {
  s.publish(issuePath('2027-07-08-july'), issue('2027-07-08'));
  assert.equal(await s.run(Date.parse('2027-07-08T12:40:00Z')), 'not_now');
  assert.equal(await s.run(Date.parse('2027-07-08T13:40:00Z')), 'locked');
  assert.equal(await s.run(Date.parse('2027-07-08T14:00:00Z')), 'sent');
});

check('quiet weeks: a note, then a skip, then a different note', {}, async (s) => {
  s.publish(NOTES, { notes: [note('quiet-a'), note('quiet-b')] });
  const results = [];
  for (let week = 0; week < 5; week++) { assert.equal(await s.run(LOCK + week * WEEK), 'locked'); results.push(await s.run(NINE + week * WEEK)); }
  assert.deepEqual(results, ['sent', 'skipped', 'sent', 'skipped', 'sent']);
  assert.deepEqual(s.drafts().map(({ body }) => body.subject), ['Note quiet-a', 'Note quiet-b', 'Note quiet-a']);
});

check('the off switch stops locking and sending', { keeper: { SEND_ENABLED: 'false' } }, async (s) => {
  s.publish(THIS, issue(DAY));
  for (const time of [LOCK, NINE]) assert.equal(await s.run(time), 'not_now');
  assert.equal(s.state.calls.length, 0);
});

check('content that is wrong is never locked', {}, async (s) => {
  for (const data of ['text', null, {}, issue('2027-01-14'), issue(DAY, { story: undefined }), issue(DAY, { story: ['{{{contact.email}}}'] }), issue(DAY, { title: '' }), issue(DAY, { story: ['x'.repeat(90001)] })]) {
    s.publish(THIS, data, { live: false });
    assert.match(await s.run(LOCK), /^error:issue$/, JSON.stringify(data)?.slice(0, 40));
  }
  assert.equal(await s.run(NINE), 'error:nothing_locked');
  assert.equal(s.drafts().length, 0);
});

let draftFails = true;
check('a failure before sending is retried with the same locked issue', { answer: ({ path }) => path === '/broadcasts' && draftFails ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  s.publish(THIS, issue(DAY));
  await s.run(LOCK);
  assert.equal(await s.run(NINE), 'error:resend_refused');
  draftFails = false;
  assert.equal(await s.run(NINE + 20 * MINUTE), 'sent');
  assert.equal(s.sends().length, 1);
});

check('an unclear answer while sending is never retried', { answer: ({ path }) => path.endsWith('/send') ? new Response(null, { status: 500 }) : undefined }, async (s) => {
  s.publish(THIS, issue(DAY));
  await s.run(LOCK);
  assert.equal(await s.run(NINE), 'error:resend_refused');
  assert.equal(await s.run(NINE + 20 * MINUTE), 'already_done');
  assert.equal(s.sends().length, 1);
});

check('the private Worker answers no web requests', {}, async (s) => {
  assert.equal((await s.keeperFetch('/')).status, 404);
});

test('both Workers ship switched off, and the private one has no address', () => {
  const [signup, keeper] = ['signup', 'keeper'].map((name) => read(`newsletter/wrangler.${name}.toml`));
  assert.match(signup, /^SIGNUPS_OPEN = "false"$/m);
  assert.match(keeper, /^SEND_ENABLED = "false"$/m);
  assert.match(keeper, /^routes = \[\]$/m);
  for (const config of [signup, keeper]) { assert.match(config, /^workers_dev = false$/m); assert.match(config, /^preview_urls = false$/m); assert.doesNotMatch(config, /d1_databases/); }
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
