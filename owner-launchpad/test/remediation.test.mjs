import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequestOnboarding} from '../../portal/request-onboarding.mjs';
const at=()=>Math.floor(Date.now()/1000);
const sql=p=>readFileSync(new URL(p,import.meta.url),'utf8');
function adapter(db){
 const wrap=(q,args=[])=>({bind:(...v)=>wrap(q,v),async first(){return db.prepare(q).get(...args)||null;},async all(){return {results:db.prepare(q).all(...args)};},async run(){return {meta:{changes:db.prepare(q).run(...args).changes}};}});
 return {prepare:q=>wrap(q),async batch(list){db.exec('BEGIN');try{const r=[];for(const s of list)r.push(await s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
async function fixture(){
 const requests=new DatabaseSync(':memory:'),members=new DatabaseSync(':memory:');
 requests.exec(sql('../../membership/migrations/0001_membership.sql'));
 for(const f of ['schema.sql','migrations/0004-request-onboarding.sql','migrations/0005-welcome-intents.sql','migrations/0007-owner-admission-withdrawal-holds.sql'])members.exec(sql('../../portal/'+f));
 members.prepare("INSERT INTO members VALUES('owner','owner@example.test','owner','active',?)").run(at());
 requests.prepare("INSERT INTO membership_requests(id,email_hash,name,email,status,created_at,updated_at) VALUES('request','h','Synthetic','new@example.test','approved',?,?)").run(at()*1000,at()*1000);
 const api=createRequestOnboarding({requestDb:adapter(requests),memberDb:adapter(members),sourceDatabase:'src',actorId:'owner',expiresAt:at()+600,jellyfinOrigin:'https://j.example.test'});
 const row=await api.link('request',1);
 const n=q=>members.prepare(q).get().n;
 return {api,members,row,grants:()=>n("SELECT count(*) n FROM service_grants"),audits:()=>n("SELECT count(*) n FROM audit_events WHERE action='jellyfin-access-granted'")};
}
const ready=f=>f.api.markJellyfinReady('request',1,{expectedRevision:f.row.revision,confirmed:true,username:'syn',url:'https://j.example.test/'});
const activate=f=>f.members.prepare("UPDATE members SET status='active' WHERE id=?").run(f.row.member_id);
test('grant is refused before manual readiness',async()=>{const f=await fixture();await assert.rejects(f.api.grantJellyfin('request',1));assert.equal(f.grants(),0);assert.equal(f.audits(),0);});
test('readiness alone grants nothing; explicit grant is audited once and retry safe',async()=>{
 const f=await fixture();await ready(f);assert.equal(f.grants(),0);
 await f.api.grantJellyfin('request',1);await f.api.grantJellyfin('request',1);
 assert.equal(f.grants(),1);assert.equal(f.audits(),1);
});
test('an already Active member can be granted without other changes',async()=>{
 const f=await fixture();await ready(f);activate(f);
 const out=await f.api.grantJellyfin('request',1);assert.equal(out.status,'active');assert.equal(f.grants(),1);
});
test('revocation removes the grant and blocks a new one',async()=>{
 const f=await fixture();await ready(f);activate(f);await f.api.grantJellyfin('request',1);
 f.members.prepare("INSERT INTO revocations VALUES('r',?,'owner',?)").run(f.row.member_id,at());
 assert.equal(f.grants(),0);await assert.rejects(f.api.grantJellyfin('request',1));assert.equal(f.grants(),0);
});

import {welcomeFixture,seed} from './welcome-fixture.mjs';
const BASE='/membership/requests/';
async function prepared(t){
 const f=await welcomeFixture({production:true});
 t.after(()=>{f.portal.close();f.storage.sqlite.close();});
 f.portal.exec(sql('../../portal/migrations/0006-welcome-reconciliation.sql'));
 const id=seed(f.storage,{status:'approved'}),setup=BASE+id+'/setup';
 assert.equal((await f.post(setup,await f.form(setup),{request_revision:'1',action:'start',confirm:'yes'})).status,303);
 assert.equal((await f.post(setup,await f.form(setup),{request_revision:'1',revision:'1',action:'jellyfin-ready',confirm:'yes',username:'syn',url:'https://jellyfin.example.test/'})).status,303);
 return {f,id,setup,path:BASE+id+'/welcome-live'};
}
test('Setting Up drops an Active member, History keeps the request, setup page still opens and can grant',async t=>{
 const {f,id,setup}=await prepared(t);
 assert.match((await f.form(BASE+'?view=invite-ready')).html,new RegExp(id));
 f.portal.exec("UPDATE members SET status='active' WHERE role='member'");
 assert.doesNotMatch((await f.form(BASE+'?view=invite-ready')).html,new RegExp(id));
 assert.match((await f.form(BASE+'?view=history')).html,/Member setup finished/);
 assert.match((await f.form('/membership/members/')).html,/Turn on Jellyfin access/);
 const page=await f.form(setup);assert.equal(page.r.status,200);assert.match(page.html,/Member active — active/);
 assert.doesNotMatch(page.html,/Prepare welcome email|Mark Jellyfin ready/);
 assert.equal((await f.post(setup,page,{request_revision:'1',action:'jellyfin-access',confirm:'yes'})).status,303);
 assert.match((await f.form(setup)).html,/Jellyfin access on member page — on/);
 assert.equal(f.storage.rows()[0].status,'approved');
});
test('invitee scope is opt-in: unknown value stays pilot-only, exact value admits another approved recipient, daily cap holds',async t=>{
 const {f,path}=await prepared(t);
 f.env.PORTAL_WELCOME_PILOT_RECIPIENT='other@example.test';
 assert.equal((await f.request(path)).status,403);
 f.env.PORTAL_WELCOME_SCOPE='all';assert.equal((await f.request(path)).status,403);
 f.env.PORTAL_WELCOME_SCOPE='approved-invitees-12';assert.equal((await f.request(path)).status,200);
 Object.assign(f.env,{PORTAL_WELCOME_LIVE_SEND:'enabled-12',RESEND_API_KEY:'re_synthetic12345678',SENDER_EMAIL:'welcome@example.test'});
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return new Response('{}',{status:400});});
 // Three earlier live attempts in the last 24 hours fill the cap.
 const owner='owner',now=Math.floor(Date.now()/1000),row=f.portal.prepare('SELECT * FROM member_onboarding').get();
 const member=f.portal.prepare('SELECT recipient FROM members WHERE id=?').get(row.member_id);
 const insert=n=>{f.portal.prepare(`INSERT INTO welcome_intents(id,source_database,request_id,member_id,actor_id,onboarding_revision,recipient,confirmation_digest,mode,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'live','dispatching',?,?)`).run('old'+n,row.source_database,row.request_id,row.member_id,owner,row.revision,member.recipient,String(n).repeat(64),now,now);f.portal.prepare("UPDATE welcome_intents SET state='failed' WHERE id=?").run('old'+n);};
 const fields={request_revision:'1',action:'preview',message:'Welcome, friend!'};
 const p=await f.post(path,await f.form(path),fields),html=await p.text();assert.equal(p.status,200);
 [1,2,3].forEach(insert);
 const sent=await f.post(path,{csrf:html.match(/name="csrf" value="([^"]+)"/)[1],cookie:p.headers.get('Set-Cookie').split(';')[0]},{...fields,action:'send',review:html.match(/name="review" value="([^"]+)"/)[1],confirm:'yes'});
 assert.ok(sent.status>=400);assert.equal(calls,0);
 assert.equal(f.portal.prepare('SELECT count(*) n FROM welcome_intents').get().n,3);
});
