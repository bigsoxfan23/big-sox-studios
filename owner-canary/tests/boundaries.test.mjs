import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './helpers.mjs';
import production from '../src/worker.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const base = 'ceb08a8351349f66d0fbe92ca1c4adc00d7d6e6e';

const manifestBlob = '79be65e716f6482c0babf9de57fc56a52eb1f550';
const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

test('all tracked baseline files match the base manifest or a reviewed change', () => {
 const manifestBytes = readFileSync(resolve(root, 'owner-canary/tests/baseline.json'));
 assert.equal(blob(manifestBytes), manifestBlob, 'the original manifest must not be edited');
 const manifest = JSON.parse(manifestBytes);
 const approved = JSON.parse(read('owner-canary/tests/baseline-approved.json'));
 assert.equal(manifest.base, base);
 assert.equal(approved.base, base);
 for (const [path, entry] of Object.entries(approved.files)) {
  assert.equal(entry.baseBlob, manifest.files[path], `${path} must start from the manifest blob`);
  assert.notEqual(entry.approvedBlob, entry.baseBlob, path);
  assert.ok(entry.changes.length > 0, path);
  for (const change of entry.changes) {
   assert.match(change.commit, /^[0-9a-f]{40}$/, path);
   assert.ok(Number.isInteger(change.pr) && change.pr > 0, path);
  }
 }
 for (const [path, original] of Object.entries(manifest.files)) {
  const expected = approved.files[path]?.approvedBlob ?? original;
  assert.equal(blob(readFileSync(resolve(root, path))), expected, path);
 }
});
test('no legacy modules, ticket bindings, schedules, or bypasses in isolated runtime', () => {
 for (const file of readdirSync(resolve(root, 'owner-canary/src'))) {
  const source = read(`owner-canary/src/${file}`);
  assert.doesNotMatch(source, /\.\.\/|owner-canary-rehearsal|outbound\.candidate|provenance|NOTION|scheduled\s*\(|queue\s*\(/);
 }
 const worker = read('owner-canary/src/worker.mjs');
 assert.match(worker, /export default createCandidate\(\{ verify: authenticate, transport: fetch,\s*dispatchAuthorized: OWNER_CONFIRMED_RELEASE, enforceRelease: true \}\)/);
 assert.doesNotMatch(worker, /console\.|env\.(?:fetch|transport|verify|dispatchAuthorized)/);
});
test('candidate config has explicit disabled routes and no credentials/bindings', () => {
 const config = read('owner-canary/wrangler.candidate.toml');
 assert.match(config, /workers_dev = false/); assert.match(config, /preview_urls = false/);
 assert.match(config, /routes = \[\]/); assert.match(config, /CANARY_SEND_ENABLED = "false"/);
 assert.match(config, /DEPLOYMENT_STAGE = "offline"/); assert.match(config, /MFA_CONTRACT = "unverified"/);
 assert.doesNotMatch(config, /\[\[d1_databases\]\]|account_id\s*=|database_id\s*=|RESEND_API_KEY\s*=|APPROVAL_SIGNING_KEY\s*=|\[triggers\]|\[\[queues/);
});
test('unauthenticated default entrypoint discloses no snapshot and makes no network calls', async t => {
 const f = await fixture(); t.after(() => f.cleanup());
 for (const path of ['/preview','/status','/dispatch']) {
  const r = await production.fetch(new Request(`https://canary.test${path}`, { method: path === '/status' ? 'GET' : 'POST' }), f.env);
  assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'canary_unavailable' });
  assert.equal(r.headers.get('cache-control'), 'no-store, private');
 }
 assert.equal(f.sends, 0); assert.equal(f.row(), undefined);
});
