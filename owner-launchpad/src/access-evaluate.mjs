// Task 12B: Cloudflare Access "External Evaluation" endpoint. NOT wired or deployed.
// Used as a Require rule beside the group, so a leftover group entry is not a grant:
// Access must also get a signed yes from the member database at sign-in.
// Anything missing, malformed or failing means no.
import { b64, unb64, httpsOrigin } from './security.mjs';

const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const need = ok => { if (!ok) throw new Error('denied'); };
const part = value => JSON.parse(decoder.decode(unb64(value)));
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Provisioned AND eligible right now, by the same view every group change uses.
export const isProvisioned = async (db, groupId, email) => !!await db.prepare(`SELECT 1 AS ok FROM access_group_members g
  JOIN access_eligible e ON e.group_id=g.group_id AND e.email=g.email WHERE g.group_id=? AND g.email=?`).bind(groupId, email).first();

export function createEvaluator({ fetcher = fetch, now = () => Math.floor(Date.now() / 1000) } = {}) {
 // The identity Access sends, only if Access itself signed it.
 async function claimsFrom(token, issuer) {
  need(typeof token === 'string' && token.length < 16384);
  const [head, body, signature, ...rest] = token.split('.');
  need(signature && !rest.length);
  const header = part(head);
  need(header.alg === 'RS256' && typeof header.kid === 'string');
  const response = await fetcher(`${issuer}/cdn-cgi/access/certs`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  need(response.status === 200);
  const jwk = (await response.json()).keys.find(k => k.kid === header.kid && k.kty === 'RSA');
  need(jwk);
  const key = await crypto.subtle.importKey('jwk', jwk, rsa, false, ['verify']);
  need(await crypto.subtle.verify(rsa, key, unb64(signature), encoder.encode(`${head}.${body}`)));
  const claims = part(body);
  // Time claims are checked when present; the live request shape is still unconfirmed.
  const time = now(), at = name => claims[name] === undefined || (Number.isSafeInteger(claims[name]) && claims[name] <= time + 60);
  need(Number.isSafeInteger(claims.exp) && claims.exp > time && at('iat') && at('nbf'));
  need(claims.iss === undefined || claims.iss === issuer);
  need(typeof claims.nonce === 'string' && claims.nonce && typeof claims.identity?.email === 'string');
  return claims;
 }
 return async function handle(request, env) {
  try {
   const issuer = httpsOrigin(env.ACCESS_ISSUER);
   need(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer.hostname));
   const { kty, n, e, d, p, q, dp, dq, qi, kid } = JSON.parse(env.EVALUATE_SIGNING_KEY);
   need(kty === 'RSA' && n && e && d && kid);
   const path = new URL(request.url).pathname;
   if (request.method === 'GET' && (path === '/keys' || path === '/keys/')) return json({ keys: [{ kty, n, e, kid, alg: 'RS256', use: 'sig' }] });
   need(request.method === 'POST' && path === '/');
   const text = await request.text();
   need(text.length < 20000);
   const claims = await claimsFrom(JSON.parse(text).token, env.ACCESS_ISSUER);
   let success = false;
   try { success = await isProvisioned(env.MEMBERS_DB, env.ACCESS_GROUP_ID, claims.identity.email); } catch { success = false; }
   const signing = await crypto.subtle.importKey('jwk', { kty, n, e, d, p, q, dp, dq, qi }, rsa, false, ['sign']);
   const head = b64(encoder.encode(JSON.stringify({ alg: 'RS256', kid })));
   const body = b64(encoder.encode(JSON.stringify({ success, nonce: claims.nonce, iat: now(), exp: now() + 60 })));
   const signature = b64(await crypto.subtle.sign(rsa, signing, encoder.encode(`${head}.${body}`)));
   return json({ token: `${head}.${body}.${signature}` });
  } catch { return json({ success: false }, 403); }
 };
}
