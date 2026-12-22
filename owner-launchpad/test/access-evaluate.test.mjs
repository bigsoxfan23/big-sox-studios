import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto';
import { createEvaluator } from '../src/access-evaluate.mjs';

const issuer = 'https://team.cloudflareaccess.com', groupId = 'g1', A = 'a@example.invalid';
const pair = kid => { const k = generateKeyPairSync('rsa', { modulusLength: 2048 }); return { ...k, kid }; };
const access = pair('access'), ours = pair('ours'), other = pair('access');
const encode = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt = (payload, key = access) => { const text = `${encode({ alg: 'RS256', kid: key.kid })}.${encode(payload)}`; return `${text}.${sign('sha256', Buffer.from(text), key.privateKey).toString('base64url')}`; };

function setup() {
 const lite = new DatabaseSync(':memory:');
 lite.exec(readFileSync(new URL('../../portal/schema.sql', import.meta.url), 'utf8'));
 lite.exec(readFileSync(new URL('../schema/access-group.sql', import.meta.url), 'utf8'));
 lite.prepare("INSERT INTO members(id,recipient,role,status,created_at) VALUES('a',?,'member','pending',1)").run(A);
 lite.prepare("INSERT INTO members(id,recipient,role,status,created_at) VALUES('o','owner@example.invalid','owner','active',1)").run();
 lite.prepare("INSERT INTO access_group_state(group_id,status) VALUES(?,'idle')").run(groupId);
 const list = email => lite.prepare('INSERT INTO access_group_members VALUES(?,?)').run(groupId, email);
 list(A);
 const env = { ACCESS_ISSUER: issuer, ACCESS_GROUP_ID: groupId,
  EVALUATE_SIGNING_KEY: JSON.stringify({ ...ours.privateKey.export({ format: 'jwk' }), kid: ours.kid }),
  MEMBERS_DB: { prepare: text => ({ bind: (...args) => ({ first: async () => lite.prepare(text).get(...args) ?? null }) }) } };
 const handle = createEvaluator({ now: () => 1000, fetcher: async url => { assert.equal(url, `${issuer}/cdn-cgi/access/certs`);
  return Response.json({ keys: [{ ...access.publicKey.export({ format: 'jwk' }), kid: access.kid }] }); } });
 const ask = async token => handle(new Request('https://evaluate.example.invalid/', { method: 'POST', body: JSON.stringify({ token }) }), env);
 return { lite, env, handle, ask, list };
}
const claims = (email = A, extra = {}) => ({ exp: 1100, nonce: 'n-1', identity: { email }, ...extra });
async function answer(response) {
 assert.equal(response.status, 200);
 const [head, body, signature] = (await response.json()).token.split('.');
 assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), ours.publicKey, Buffer.from(signature, 'base64url')));
 return JSON.parse(Buffer.from(body, 'base64url'));
}

test('an approved, provisioned member gets a signed yes bound to the nonce', async () => {
 const t = setup();
 assert.deepEqual(await answer(await t.ask(jwt(claims()))), { success: true, nonce: 'n-1', iat: 1000, exp: 1060 });
});
test('revoked, unlisted, unknown and Owner identities get a signed no', async () => {
 const t = setup();
 t.list('owner@example.invalid');
 for (const email of ['stranger@example.invalid', 'owner@example.invalid']) assert.equal((await answer(await t.ask(jwt(claims(email))))).success, false);
 t.lite.prepare('DELETE FROM access_group_members').run();
 assert.equal((await answer(await t.ask(jwt(claims())))).success, false);
 t.list(A);
 t.lite.prepare("UPDATE members SET status='revoked' WHERE id='a'").run();
 assert.equal((await answer(await t.ask(jwt(claims())))).success, false);
});
test('a database failure is a signed no', async () => {
 const t = setup();
 t.env.MEMBERS_DB = { prepare: () => { throw new Error('d1'); } };
 assert.equal((await answer(await t.ask(jwt(claims())))).success, false);
});
test('forged, expired or incomplete requests are refused unsigned', async () => {
 const t = setup();
 const good = jwt(claims());
 for (const token of [jwt(claims(), other), jwt(claims(A, { exp: 1000 })), jwt({ exp: 1100, nonce: 'n', email: A }), jwt(claims(A, { nonce: '' })), `${good}.x`, good.slice(0, -4), undefined]) {
  const response = await t.ask(token);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { success: false });
 }
 t.env.EVALUATE_SIGNING_KEY = undefined;
 assert.equal((await t.ask(good)).status, 403);
});
test('the key endpoint publishes only the public half', async () => {
 const t = setup();
 for (const path of ['/keys', '/keys/']) assert.equal((await t.handle(new Request(`https://evaluate.example.invalid${path}`), t.env)).status, 200);
 const response = await t.handle(new Request('https://evaluate.example.invalid/keys/'), t.env);
 const [key] = (await response.json()).keys;
 assert.deepEqual(Object.keys(key).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
 assert.equal(createPublicKey({ key, format: 'jwk' }).asymmetricKeyType, 'rsa');
});
test('time and issuer claims are enforced when present', async () => {
 const t = setup();
 assert.equal((await answer(await t.ask(jwt(claims(A, { iat: 1000, nbf: 990, iss: issuer }))))).success, true);
 for (const extra of [{ iat: 1100 }, { nbf: 1100 }, { iat: '1000' }, { exp: '1100' }, { iss: 'https://other.cloudflareaccess.com' }]) {
  assert.equal((await t.ask(jwt(claims(A, extra)))).status, 403, JSON.stringify(extra));
 }
});
test('an open regrant review is a signed no even while an old record remains', async () => {
 const t = setup();
 t.lite.prepare("INSERT INTO access_group_dropped(group_id,email,holder,at) VALUES(?,?,'h',1)").run(groupId, A);
 assert.equal((await answer(await t.ask(jwt(claims())))).success, false);
 // A review for another group does not leak across; closing this one restores the record.
 t.lite.prepare('UPDATE access_group_dropped SET cleared_at=2').run();
 t.lite.prepare("INSERT INTO access_group_dropped(group_id,email,holder,at) VALUES('other',?,'h',1)").run(A);
 assert.equal((await answer(await t.ask(jwt(claims())))).success, true);
});
