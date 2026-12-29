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
const NOTES = 'src/data/newsletter-quiet.json', issuePath = (id) => `src/content/newsletter/${id}.json`;
const issue = (day, extra = {}) => ({ number: 1, sendOn: day, title: `Issue for ${day}`, summary: 'Summary', story: ['Story'], button: { label: 'Go', href: `${SITE}/` }, ...extra });
const note = (id) => ({ id, title: `Note ${id}`, story: ['Nothing.'] });

// The Workers run on this clock, so a test can place them at any moment.
const CLOCK = 'let at = null; const real = Date.now; Date.now = () => at ?? real(); const clock = (url) => { at = Number(url.searchParams.get("at")); return new Response("ok"); };';

async function studio({ signup = {}, keeper = {}, answer = () => undefined } = {}) {
  const state = { calls: [], contacts: new Map(), used: 0, now: START, files: new Map(), site: new Map(), siteStatus: 200 };
  // A file on main, with how it got there. The live site normally shows the same content.
  const publish = (path, data, { via = {}, live = true } = {}) => {
    state.files.set(path, { data, commit: sha(path + JSON.stringify(data)), pull: via && { number: 7, merged: true, merged_at: '2027-01-04T18:00:00Z', merged_by: { login: 'bigsoxfan23' }, base: { ref: 'main', repo: { full_name: REPO } }, ...via } });
    if (live) state.site.set(path, data);
  };
  const seal = async () => {
    const emails = [...state.site].flatMap(([path, data]) => path === NOTES ? data.notes.map(quietEmail) : [issueEmail({ ...data, id: path.match(/([^/]+)\.json$/)[1] })]);
    return { version: 1, emails: Object.fromEntries(await Promise.all(emails.map(async (email) => [email.id, await emailDigest(email)]))) };
  };
  const github = (path, search) => {
    const byCommit = (commit) => [...state.files.values()].find((file) => file.commit === commit);
    if (path === '/branches/main') return { commit: { sha: sha(JSON.stringify([...state.files])) } };
    if (path === '/contents/src/content/newsletter') return [{ name: '.gitkeep' }, ...[...state.files.keys()].filter((name) => name !== NOTES).map((name) => ({ name: name.split('/').at(-1) }))];
    if (path.startsWith('/contents/')) return { type: 'file', encoding: 'base64', content: Buffer.from(JSON.stringify(state.files.get(path.slice(10)).data)).toString('base64').replace(/.{60}/g, '$&\n') };
    if (path === '/commits') return [{ sha: state.files.get(search.get('path')).commit }];
    if (/^\/commits\/\w+\/pulls$/.test(path)) return [byCommit(path.split('/')[2]).pull].filter(Boolean);
    if (path === '/pulls/7') return [...state.files.values()].find((file) => file.pull).pull;
    throw new Error('unexpected GitHub request');
  };
  const outboundService = async (request) => {
    const url = new URL(request.url), body = await request.text();
    const call = { host: url.hostname, method: request.method, path: decodeURIComponent(url.pathname), key: request.headers.get('Authorization'), idempotency: request.headers.get('Idempotency-Key'), body: /^[{[]/.test(body) ? JSON.parse(body) : body };
    state.calls.push(call);
    const special = await answer(call, state, api);
    if (special) return special;
    if (url.hostname === 'challenges.cloudflare.com') return Response.json({ success: true, hostname: 'bigsoxstudios.com', action: 'newsletter_signup', challenge_ts: new Date(state.now).toISOString() });
    if (url.hostname === 'api.github.com') { assert.ok(call.path.startsWith(`/repos/${REPO}/`)); return Response.json(github(call.path.slice(`/repos/${REPO}`.length), url.searchParams)); }
    assert.equal(url.hostname, 'api.resend.com');
    if (call.path === '/emails') return Response.json({ id: DRAFT });
    if (call.path === '/usage') return Response.json({ contacts: { used: state.used, limit: 1000 } });
    if (call.path === '/contacts') { create(call.body); return Response.json({ id: DRAFT }); }
    if (call.path.startsWith('/contacts/')) {
      const [, , email, part, id] = call.path.split('/'), contact = state.contacts.get(email);
      if (!contact) return Response.json({}, { status: 404 });
      if (part === 'segments') contact.segments.push(id);
      if (part === 'topics') for (const { id: topic, subscription } of call.body) contact.topics[topic] = subscription;
      return Response.json({ id: DRAFT, unsubscribed: contact.unsubscribed });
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
      bindings: { SEND_ENABLED: 'true', DAILY_CAP: '50', SEGMENT_ID: SEGMENT, TOPIC_ID: TOPIC, RESEND_FULL_KEY: 'synthetic-full-key', LINK_KEY: 'k'.repeat(32), ...keeper },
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
          if (url.pathname === '/test-store') return Response.json(await env.STORE.get(env.STORE.idFromName('signups')).testDump());
          if (url.pathname !== '/test-run') return worker.fetch(request, env);
          // The schedule always claims to be on time. Only the clock above may decide.
          if (url.searchParams.has('event')) { await worker.scheduled({ scheduledTime: ${NINE} }, env); return new Response('done'); }
          try { return new Response(await runWeekly(env)); } catch (error) { return new Response('error:' + error.reason); }
        } };` }, module('newsletter/keeper.mjs'), module('newsletter/weekly.mjs'),
      module('newsletter/subscribers.mjs', (text) => text.replace('  purge(now) {', '  testDump() { return Object.fromEntries(["pending", "joins", "daily"].map((name) => [name, this.sql.exec("SELECT * FROM " + name).toArray()])); }\n  purge(now) {')), ...shared] }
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
    state, mf, post, publish, setClock, keeperFetch, create, to,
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
const check = (name, options, body) => test(name, async () => { const s = await studio(options); try { await body(s); } finally { await s.mf.dispose(); } });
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

for (const created of [true, false]) {
  let unclear = 0;
  check(`finding 2: after an unclear answer the link waits, then finds out that the contact was ${created ? '' : 'not '}created`, { answer: ({ path, body }, state, api) => {
    if (path !== '/contacts' || ++unclear > 1) return undefined;
    if (created) api.create(body);
    return new Response(null, { status: 502 });
  } }, async (s) => {
    await s.join('visitor@example.test');
    assert.equal((await s.confirm(s.link())).status, 503);
    assert.equal((await s.confirm(s.link())).status, 409, 'held, so a second try cannot create another');
    await s.later(3 * MINUTE);
    assert.equal((await s.confirm(s.link())).status, 200);
    assert.equal(s.created().length, created ? 1 : 2);
    assert.equal(s.state.contacts.size, 1);
    assert.equal(s.state.contacts.get('visitor@example.test').topics[TOPIC], 'opt_in');
  });
}

check('finding 2: a new link cannot replace one that is being used', { answer: ({ path }) => path === '/contacts' ? new Response(null, { status: 502 }) : undefined }, async (s) => {
  await s.join('visitor@example.test');
  await s.later(11 * MINUTE);
  assert.equal((await s.confirm(s.link())).status, 503);
  assert.equal((await s.join('visitor@example.test')).status, 200);
  assert.equal(s.emails().length, 1);
});

// ---- Review finding 3: the contact limit is checked when someone joins

check('finding 3: a link sent at 949 contacts cannot add anyone at 950', {}, async (s) => {
  s.state.used = 949;
  assert.equal((await s.join('visitor@example.test')).status, 200);
  s.state.used = 950;
  assert.equal((await s.confirm(s.link())).status, 503);
  assert.equal(s.created().length, 0);
  s.state.used = 949;
  assert.equal((await s.confirm(s.link())).status, 200, 'the link still works once there is room');
});

const crowd = gate();
check('finding 3: people confirming together cannot pass the limit', { answer: async ({ path }) => { if (path === '/contacts') await crowd.wait; } }, async (s) => {
  const people = Array.from({ length: 6 }, (_, i) => `visitor${i}@example.test`);
  for (const email of people) await s.join(email);
  s.state.used = 947;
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
  frozen = 948;
  const statuses = [];
  for (const email of people) statuses.push((await s.confirm(s.link(email))).status);
  assert.deepEqual(statuses, [200, 200, 503]);
});

check('finding 3: no more links go out than there are places left', {}, async (s) => {
  s.state.used = 947;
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
  assert.deepEqual(draft, { segment_id: SEGMENT, topic_id: TOPIC, from: 'The Sock Drawer from Big Sox Studios <newsletter@news.bigsoxstudios.com>', reply_to: 'support@bigsoxstudios.com', name: `${DAY} ${DAY}-ten-socks`, subject: `Issue for ${DAY}` });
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
  edited: (s) => s.publish(THIS, issue(DAY, { story: ['Edited'] })), removed: (s) => { s.state.files.delete(THIS); s.state.site.delete(THIS); }, replaced: (s) => { s.state.files.delete(THIS); s.publish(issuePath(`${DAY}-other`), issue(DAY)); },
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
