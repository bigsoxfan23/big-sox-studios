// Task 12B: keep one reusable Cloudflare Access group in step with approved members.
// NOT wired to any route or Worker setting yet. The caller must authenticate the
// Owner, check the D1 record, and serialize calls (Cloudflare has no compare-and-swap).

// Keeps the include list non-empty after the last member leaves. .invalid never resolves.
export const sentinel = 'nobody@bss-access.invalid';
const LIMIT = 50;

export class AccessGroupError extends Error {
 // outcome: 'unchanged' = nothing was written; 'unknown' = check the group before doing anything else.
 constructor(code, outcome = 'unchanged') { super(code); this.code = code; this.outcome = outcome; }
}
const fail = (code, outcome) => { throw new AccessGroupError(code, outcome); };
const isEmail = v => typeof v === 'string' && v.length <= 254 && v === v.toLowerCase()
 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v);
const same = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

export function createAccessGroup({ accountId, groupId, groupName, token, ownerEmail, fetch: send = fetch }) {
 if (!/^[0-9a-f]{32}$/.test(accountId ?? '') || !/^[0-9a-f-]{36}$/.test(groupId ?? '') || !groupName
  || typeof token !== 'string' || token.length < 20 || !isEmail(ownerEmail)) fail('configuration');
 const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/access/groups/${groupId}`;

 async function call(method, body) {
  const response = await send(url, {
   method, redirect: 'error', signal: AbortSignal.timeout(10000),
   headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
   body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || data?.success !== true) throw new Error('provider');
  return data.result;
 }
 // Refuses any group that could admit more than a listed set of addresses.
 async function read(outcome) {
  let group;
  try { group = await call('GET'); } catch { fail('read-failed', outcome); }
  const { id, name, include, exclude = [], require: required = [], is_default: isDefault } = group ?? {};
  if (id !== groupId || name !== groupName || isDefault === true || !Array.isArray(include)
   || !Array.isArray(exclude) || exclude.length || !Array.isArray(required) || required.length) fail('unexpected-group', outcome);
  const emails = include.map(rule => {
   if (!rule || Object.keys(rule).join() !== 'email' || !isEmail(rule.email?.email)) fail('unexpected-rule', outcome);
   return rule.email.email;
  });
  if (!emails.includes(sentinel) || emails.includes(ownerEmail) || new Set(emails).size !== emails.length) fail('unexpected-members', outcome);
  return emails;
 }
 async function change(email, wanted) {
  if (!isEmail(email) || email === sentinel || email === ownerEmail) fail('recipient');
  const before = await read('unchanged');
  if (before.includes(email) === wanted) return 'unchanged';
  const after = wanted ? [...before, email] : before.filter(e => e !== email);
  if (after.length > LIMIT + 1) fail('limit');
  let written = true;
  // One write, never retried: a lost response does not mean the write failed.
  try { await call('PUT', { name: groupName, include: after.map(e => ({ email: { email: e } })), exclude: [], require: [] }); }
  catch { written = false; }
  if (!same(await read('unknown'), after)) fail(written ? 'readback-mismatch' : 'write-failed', 'unknown');
  return wanted ? 'added' : 'removed';
 }
 return Object.freeze({
  add: email => change(email, true),
  remove: email => change(email, false),
  has: async email => (await read('unchanged')).includes(email),
 });
}
