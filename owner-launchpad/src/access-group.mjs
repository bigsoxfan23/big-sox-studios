// Task 12B: strict client for one reusable Cloudflare Access group.
// NOT wired to any route or Worker setting. Do not call replace() directly:
// Cloudflare has no compare-and-swap, so all changes go through access-group-sync.mjs.

// Keeps the include list non-empty. Whether any identity provider could ever
// assert a .invalid address must still be confirmed on an isolated test group.
export const sentinel = 'nobody@bss-access.invalid';
export const limit = 50;

export class AccessGroupError extends Error {
 // outcome: 'unchanged' = nothing was written; 'unknown' = a write may have happened.
 constructor(code, outcome = 'unchanged') { super(code); this.code = code; this.outcome = outcome; }
}
const fail = (code, outcome) => { throw new AccessGroupError(code, outcome); };
const atom = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const address = new RegExp(`^${atom}(?:\\.${atom})*@(?:${label}\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`);
// Exact match only: no trimming or case folding, so what was approved is what is written.
export const isEmail = v => typeof v === 'string' && v.length <= 254 && v.indexOf('@') <= 64 && address.test(v);
export const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
const onlyKey = (o, key) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === 1 && Object.keys(o)[0] === key;

export function createAccessGroup({ accountId, groupId, groupName, token, ownerEmail, protectedEmails = [], fetch: send = fetch }) {
 if (!/^[0-9a-f]{32}$/.test(accountId ?? '') || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(groupId ?? '')
  || typeof groupName !== 'string' || !groupName || typeof token !== 'string' || token.length < 20
  || !Array.isArray(protectedEmails) || ![ownerEmail, ...protectedEmails].every(isEmail)) fail('configuration');
 const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/access/groups/${groupId}`;
 const forbidden = new Set([ownerEmail, ...protectedEmails]);
 const allowed = email => isEmail(email) && email !== sentinel && !forbidden.has(email);

 async function call(method, body) {
  // Workers rejects redirect:'error'. With 'manual' a redirect is simply not ok.
  const response = await send(url, {
   method, redirect: 'manual', signal: AbortSignal.timeout(10000),
   headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
   body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || data?.success !== true) throw new Error('provider');
  return data.result;
 }
 // Fails closed on any missing, extra-typed or wider-than-email shape. One exception:
 // Cloudflare's live answer leaves is_default out for an ordinary group, although its API
 // reference lists it (recorded 2026-12-22). Present, it must be exactly false.
 async function read(outcome) {
  let group;
  try { group = await call('GET'); } catch { fail('read-failed', outcome); }
  if (!group || group.id !== groupId || group.name !== groupName || ('is_default' in group && group.is_default !== false)
   || !Array.isArray(group.include) || !Array.isArray(group.exclude) || group.exclude.length
   || !Array.isArray(group.require) || group.require.length) fail('unexpected-group', outcome);
  const emails = group.include.map(rule => {
   if (!onlyKey(rule, 'email') || !onlyKey(rule.email, 'email') || !isEmail(rule.email.email)) fail('unexpected-rule', outcome);
   return rule.email.email;
  });
  if (!emails.includes(sentinel) || emails.some(e => forbidden.has(e)) || new Set(emails).size !== emails.length) fail('unexpected-members', outcome);
  return emails;
 }
 return Object.freeze({
  allowed,
  members: () => read('unchanged'),
  // Writes the whole list once, never retried, then confirms it by reading back.
  async replace(emails) {
   if (!Array.isArray(emails) || !emails.includes(sentinel) || new Set(emails).size !== emails.length
    || !emails.every(e => e === sentinel || allowed(e))) fail('recipient');
   if (emails.length > limit + 1) fail('limit');
   let written = true;
   try { await call('PUT', { name: groupName, include: emails.map(email => ({ email: { email } })), exclude: [], require: [], is_default: false }); }
   catch { written = false; }
   if (!sameSet(await read('unknown'), emails)) fail(written ? 'readback-mismatch' : 'write-failed', 'unknown');
  },
 });
}
