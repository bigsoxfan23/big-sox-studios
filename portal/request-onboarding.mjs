// Request -> pending Member bridge. Caller must supply verified Owner context and
// existing, server-owned D1 handles. Never accepts a request snapshot from a form.
// No email, identity binding, membership activation or Jellyfin API calls here.
import {normalizeEmail} from './identity.mjs';
const deny = () => { throw Error('Onboarding unavailable. Reload the approved request.'); };
const id = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const safeTime = n => Number.isSafeInteger(n) && n>=0;
const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');
export function createRequestOnboarding({requestDb,memberDb,sourceDatabase,actorId,expiresAt,jellyfinOrigin,now=()=>Math.floor(Date.now()/1000)}={}) {
 if(!requestDb?.prepare || !memberDb?.prepare || !memberDb?.batch || !id(sourceDatabase) || !id(actorId) || !safeTime(expiresAt)) deny();
 const query=(sql,...args)=>memberDb.prepare(sql).bind(...args);
 async function approved(requestId,expectedRevision) {
  if(!id(requestId) || !Number.isSafeInteger(expectedRevision) || expectedRevision<1) deny();
  const at=now(); if(!safeTime(at) || at>=expiresAt) deny();
  if(!await query("SELECT id FROM members WHERE id=? AND role='owner' AND status='active'",actorId).first()) deny();
  const row=await requestDb.prepare('SELECT id,email,status,revision,pii_cleared_at FROM membership_requests WHERE id=?').bind(requestId).first();
  if(!row || row.status!=='approved' || row.revision!==expectedRevision || row.pii_cleared_at!==null) deny();
  const recipient=normalizeEmail(row.email); return {...row,recipient};
 }
 async function linked(requestId,revision) {
  const request=await approved(requestId,revision);
  const row=await query(`SELECT o.*,m.recipient,m.role,m.status FROM member_onboarding o
   JOIN members m ON m.id=o.member_id WHERE o.source_database=? AND o.request_id=?
   AND NOT EXISTS(SELECT 1 FROM member_approval_holds h
    WHERE h.source_database=o.source_database AND h.request_id=o.request_id)`,sourceDatabase,requestId).first();
  if(!row || row.request_revision>revision || row.recipient!==request.recipient || row.role!=='member' || row.status!=='pending') deny();
  return row;
 }
 // Explicit, audited Owner entitlement. Audit first, then grant, both guarded by
 // the same conditions so a retry adds neither. Revocation deletes the grant.
 // A pending Member's grant confers nothing until first OTP sign-in activates it.
 function grantStatements(requestId,revision,at) {
  const eligible=`SELECT m.id FROM member_onboarding o JOIN members m ON m.id=o.member_id
    WHERE o.source_database=? AND o.request_id=? AND o.revision=? AND o.jellyfin_ready_at IS NOT NULL
    AND m.role='member' AND m.status IN ('pending','active')
    AND NOT EXISTS(SELECT 1 FROM service_grants g WHERE g.member_id=m.id AND g.service='jellyfin')
    AND NOT EXISTS(SELECT 1 FROM revocations WHERE member_id=m.id)
    AND NOT EXISTS(SELECT 1 FROM member_approval_holds h WHERE h.source_database=o.source_database AND h.request_id=o.request_id)
    AND EXISTS(SELECT 1 FROM members WHERE id=? AND role='owner' AND status='active')
    AND unixepoch('now')<?`;
  const args=[sourceDatabase,requestId,revision,actorId,expiresAt];
  return [
   query(`INSERT INTO audit_events(actor_id,member_id,action,at) SELECT ?,e.id,'jellyfin-access-granted',? FROM (${eligible}) e`,actorId,at,...args),
   query(`INSERT INTO service_grants(member_id,service) SELECT e.id,'jellyfin' FROM (${eligible}) e`,...args)
  ];
 }
 async function onboarded(requestId,revision) {
  const request=await approved(requestId,revision);
  const row=await query(`SELECT o.*,m.recipient,m.role,m.status,
   EXISTS(SELECT 1 FROM service_grants g WHERE g.member_id=m.id AND g.service='jellyfin') AS jellyfin_granted,
   EXISTS(SELECT 1 FROM welcome_intents w WHERE w.source_database=o.source_database AND w.request_id=o.request_id AND w.mode='live' AND w.state='accepted') AS welcome_accepted
   FROM member_onboarding o JOIN members m ON m.id=o.member_id WHERE o.source_database=? AND o.request_id=?`,sourceDatabase,requestId).first();
  if(!row || row.recipient!==request.recipient || row.role!=='member') deny();
  return row;
 }
 return {
  onboarded,
  async grantJellyfin(requestId,requestRevision) {
   const current=await onboarded(requestId,requestRevision);
   const at=now(); if(!safeTime(at) || at>=expiresAt) deny();
   await memberDb.batch(grantStatements(requestId,current.revision,at));
   const after=await onboarded(requestId,requestRevision);
   if(!after.jellyfin_granted) deny(); return after;
  },
  // Called ONLY by the verified Owner withdrawal path, before Requests D1
  // changes status. This durable, terminal hold serializes with the Member
  // admission batch in the SAME Members D1. Never revoke from a Member GET.
  // It also serializes with the live welcome claim: dispatching/UNKNOWN may
  // still invoke or complete transport, so withdrawal must refuse until a
  // definite outcome. Never expire or clear that durable uncertainty lock.
  async holdAdmission(requestId,revision) {
   await approved(requestId,revision);
   const at=now();if(!safeTime(at)||at>=expiresAt)deny();
   const held=await query(`INSERT INTO member_approval_holds
    (source_database,request_id,actor_id,request_revision,held_at)
    SELECT ?,?,?,?,? WHERE EXISTS(
     SELECT 1 FROM members WHERE id=? AND role='owner' AND status='active')
    AND NOT EXISTS(SELECT 1 FROM welcome_intents i
     WHERE i.source_database=? AND i.request_id=? AND i.mode='live'
     AND i.state IN ('dispatching','UNKNOWN'))
    AND unixepoch('now')<? ON CONFLICT(source_database,request_id) DO NOTHING
    RETURNING request_id`,sourceDatabase,requestId,actorId,revision,at,actorId,sourceDatabase,requestId,expiresAt).first();
   if(!held) {
    // Recheck the active Owner and DB deadline on a previously committed hold:
    // INSERT may have been rejected after a session/deadline crossing.
    const previous=await query(`SELECT h.request_id,h.actor_id,h.request_revision
     FROM member_approval_holds h JOIN members m ON m.id=h.actor_id
     WHERE h.source_database=? AND h.request_id=?
     AND m.id=? AND m.role='owner' AND m.status='active'
     AND NOT EXISTS(SELECT 1 FROM welcome_intents i
      WHERE i.source_database=h.source_database AND i.request_id=h.request_id AND i.mode='live'
      AND i.state IN ('dispatching','UNKNOWN'))
     AND unixepoch('now')<?`,sourceDatabase,requestId,actorId,expiresAt).first();
    const retryAt=now();if(!safeTime(retryAt)||retryAt>=expiresAt)deny();
    // A private note may advance Requests D1 after the immutable hold commits.
    // Only the original active Owner can retry with the latest approved revision.
    if(!previous||previous.actor_id!==actorId||previous.request_revision>revision)deny();
   }
   return Object.freeze({requestId,held:true});
  },
  async withdrawalHolds(requestIds) {
   if(!Array.isArray(requestIds)||requestIds.length>20||requestIds.some(x=>!id(x)))deny();
   const at=now();if(!safeTime(at)||at>=expiresAt)deny();
   if(!await query("SELECT id FROM members WHERE id=? AND role='owner' AND status='active'",actorId).first())deny();
   if(!requestIds.length)return [];
   const marks=requestIds.map(()=>'?').join(',');
   return (await query(`SELECT request_id,request_revision FROM member_approval_holds
    WHERE source_database=? AND request_id IN (${marks})`,sourceDatabase,...requestIds).all()).results;
  },
  async link(requestId,revision) {
   const request=await approved(requestId,revision);
   const existing=await query('SELECT member_id FROM member_onboarding WHERE source_database=? AND request_id=?',sourceDatabase,requestId).first();
   if(existing) return linked(requestId,revision);
   // A contact collision is only a candidate, never permission to reuse it.
   // Recheck every reuse condition in the atomic onboarding INSERT below.
   const contact=await query('SELECT id FROM members WHERE lower(recipient)=lower(?)',request.recipient).first();
   const memberId=contact?.id ?? 'request_'+(await digest(JSON.stringify([sourceDatabase,requestId]))).slice(0,40);
   if((await approved(requestId,revision)).recipient!==request.recipient) deny();
   const at=now();
   if(!safeTime(at) || at>=expiresAt) deny();
   const results=await memberDb.batch([
    query(`INSERT INTO members(id,recipient,role,status,created_at)
     SELECT ?,?,'member','pending',? WHERE EXISTS(SELECT 1 FROM members WHERE id=? AND role='owner' AND status='active')
     AND unixepoch('now')<? AND ?=0
     AND NOT EXISTS(SELECT 1 FROM member_approval_holds WHERE source_database=? AND request_id=?)
     ON CONFLICT(id) DO NOTHING`,memberId,request.recipient,at,actorId,expiresAt,Number(!!contact),sourceDatabase,requestId),
    query(`INSERT INTO member_onboarding(source_database,request_id,request_revision,member_id,actor_id,approved_at)
     SELECT ?,?,?,(SELECT m.id FROM members m WHERE m.id=? AND m.recipient=? AND m.role='member' AND m.status='pending'
     AND EXISTS(SELECT 1 FROM members WHERE id=? AND role='owner' AND status='active') AND unixepoch('now')<?
     AND (?=0 OR (
      EXISTS(SELECT 1 FROM invitations i WHERE i.member_id=m.id AND i.recipient=m.recipient AND i.issuer_id=?
       AND i.status='delivered' AND i.expires_at>unixepoch('now') AND i.expires_at>?
       AND i.claimed_at IS NULL AND i.claim_provider IS NULL AND i.claim_subject IS NULL)
      AND NOT EXISTS(SELECT 1 FROM identities WHERE member_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM service_grants WHERE member_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM revocations WHERE member_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM revocation_tasks WHERE member_id=m.id)
      AND NOT EXISTS(SELECT 1 FROM member_onboarding WHERE member_id=m.id)
     ))),?,?
     WHERE NOT EXISTS(SELECT 1 FROM member_onboarding WHERE source_database=? AND request_id=?)
     AND NOT EXISTS(SELECT 1 FROM member_approval_holds WHERE source_database=? AND request_id=?)
     ON CONFLICT(source_database,request_id) DO NOTHING`,sourceDatabase,requestId,revision,memberId,request.recipient,actorId,expiresAt,Number(!!contact),actorId,at,actorId,at,sourceDatabase,requestId,sourceDatabase,requestId),
    // Once the existing pending Member is linked to the approved request, retire
    // its legacy claim code in the SAME D1 transaction. Preserve the invitation
    // and its immutable audit history; never leave another admission route live.
    // Expiration is checked by the preceding atomic INSERT. Retire the code even
    // if it crosses expiry before this UPDATE; otherwise a linked pending account
    // could commit while the legacy delivered claim remains unretired.
    ...(contact ? [query(`UPDATE invitations SET status='superseded',digest=NULL,changed_at=?,actor_id=?
     WHERE member_id=? AND issuer_id=? AND recipient=? AND status='delivered'
     AND EXISTS(SELECT 1 FROM member_onboarding
      WHERE source_database=? AND request_id=? AND member_id=? AND request_revision=?)`,
     at,actorId,memberId,actorId,request.recipient,sourceDatabase,requestId,memberId,revision)] : [])
   ]);
   // The concurrent retry may observe the first transaction's complete link and
   // retired invitation; that is safe idempotence, not a second adoption.
   if(contact && results[2]?.meta?.changes!==1){
    const row=await linked(requestId,revision);
    if(row.member_id!==memberId || await query("SELECT id FROM invitations WHERE member_id=? AND status='delivered'",memberId).first()) deny();
    return row;
   }
   // Cross-DB operations are not atomic. A withdrawn/revised request fails this
   // fresh read. Its pending row grants no access and is never activated here.
   return linked(requestId,revision);
  },
  read: linked,
  async markJellyfinReady(requestId,requestRevision,{expectedRevision,confirmed,username,url}={}) {
   const current=await linked(requestId,requestRevision);
   if(confirmed!==true || !Number.isSafeInteger(expectedRevision) || current.revision!==expectedRevision || current.jellyfin_ready_at!==null) deny();
   if(typeof username!=='string' || username!==username.trim() || username.length<1 || username.length>128 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(username)) deny();
   let parsed,origin;try{parsed=new URL(url);origin=new URL(jellyfinOrigin);}catch{deny();}
   if(origin.protocol!=='https:' || origin.origin!==jellyfinOrigin || parsed.protocol!=='https:' || parsed.origin!==jellyfinOrigin || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.href!==url) deny();
   const at=now(); if(!safeTime(at) || at>=expiresAt) deny();
   const result=await query(`UPDATE member_onboarding SET jellyfin_ready_at=?,jellyfin_username=?,jellyfin_url=?,revision=revision+1
    WHERE source_database=? AND request_id=? AND revision=? AND jellyfin_ready_at IS NULL
    AND EXISTS(SELECT 1 FROM members WHERE id=member_onboarding.member_id AND role='member' AND status='pending')
    AND EXISTS(SELECT 1 FROM members WHERE id=? AND role='owner' AND status='active')
    AND NOT EXISTS(SELECT 1 FROM member_approval_holds WHERE source_database=? AND request_id=?)
    AND unixepoch('now')<? RETURNING member_id`,at,username,url,sourceDatabase,requestId,expectedRevision,actorId,sourceDatabase,requestId,expiresAt).first();
   if(!result) deny(); return linked(requestId,requestRevision);
  }
 };
}
