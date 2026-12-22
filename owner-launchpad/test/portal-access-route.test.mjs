import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import {welcomeFixture,seed} from './welcome-fixture.mjs';
import {b64} from '../src/security.mjs';
import {sentinel} from '../src/access-group.mjs';
import {isProvisioned} from '../src/access-evaluate.mjs';
const group='11111111-2222-3333-4444-555555555555',account='a'.repeat(32),token='synthetic-token-'.repeat(3),PATH='/membership/access/';
const schema=readFileSync(new URL('../schema/access-group.sql',import.meta.url),'utf8');
const settings={PORTAL_ACCESS_GROUP:'enabled-12b',PORTAL_MEMBER_REMOVAL:'enabled-12',ACCESS_ACCOUNT_ID:account,ACCESS_GROUP_ID:group,ACCESS_GROUP_NAME:'g',ACCESS_GROUP_TOKEN:token};
function cloudflare(){
 const cloud={emails:[sentinel],puts:0,mode:'ok'};
 cloud.fetch=async(input,init)=>{const request=init===undefined?input:new Request(input,{method:init.method,headers:init.headers,body:init.body});
  assert.equal(request.url,`https://api.cloudflare.com/client/v4/accounts/${account}/access/groups/${group}`);assert.equal(request.headers.get('Authorization'),`Bearer ${token}`);
  if(cloud.mode==='down')throw Error('down');
  if(cloud.mode==='redirect')return new Response(null,{status:302,headers:{Location:'https://evil.example.test/'}});
  if(request.method==='PUT'){cloud.puts++;const next=(await request.json()).include.map(r=>r.email.email);if(cloud.mode==='lost'){cloud.late=next;throw Error('timeout');}cloud.emails=next;}
  return Response.json({success:true,result:{id:group,uid:group,name:'g',created_at:'2026-12-22T21:40:11Z',updated_at:'2026-12-22T21:40:11Z',exclude:[],require:[],include:cloud.emails.map(email=>({email:{email}}))}});};
 return cloud;
}
async function fixture(t){
 const f=await welcomeFixture(),id=seed(f.storage,{status:'approved'}),setup=`/membership/requests/${id}/setup`,page=await f.form(setup);await f.post(setup,page,{action:'start',request_revision:'1',confirm:'yes'});
 const member=f.portal.prepare("SELECT id,recipient FROM members WHERE role='member'").get();f.portal.exec(schema);Object.assign(f.env,settings);
 const cloud=cloudflare(),real=globalThis.fetch;globalThis.fetch=cloud.fetch;t.after(()=>{globalThis.fetch=real;});
 const act=async(action,target='-',extra={},headers={})=>f.post(PATH,await f.form(PATH),{action,target,confirm:'yes',...extra},headers);
 return{...f,cloud,act,member,email:member.recipient,has:()=>isProvisioned(f.env.PORTAL_DB,group,member.recipient)};
}
test('off by default: no page, no link and no Cloudflare call',async t=>{
 const f=await fixture(t);delete f.env.PORTAL_ACCESS_GROUP;f.cloud.mode='down';assert.equal((await f.request(PATH)).status,404);assert.doesNotMatch((await f.form('/membership/members/')).html,/Portal access/);
 const removal=`/membership/members/${f.member.id}/remove`,r=await f.post(removal,await f.form(removal),{member:f.member.id,confirm:'yes'});assert.equal(r.status,200);assert.doesNotMatch(await r.text(),/Cloudflare/);
});
test('Owner sets up, gives and takes away access',async t=>{
 const f=await fixture(t);assert.match((await f.form(PATH)).html,/Not set up yet/);assert.equal((await f.act('add',f.email)).status,409);
 assert.equal((await f.act('initialize')).status,200);assert.match((await f.form(PATH)).html,/No portal access/);
 const given=await f.act('add',f.email);assert.equal(given.status,200);assert.match(await given.text(),/Portal access is on/);assert.equal(await f.has(),true);assert.deepEqual(f.cloud.emails,[sentinel,f.email]);
 assert.match((await f.form(PATH)).html,/Everything matches[\s\S]*Has portal access/);
 assert.equal((await f.act('remove',f.email)).status,200);assert.equal(await f.has(),false);assert.deepEqual(f.cloud.emails,[sentinel]);
});
test('removing a member also removes the Cloudflare entry, and a failure there never keeps access',async t=>{
 for(const mode of ['ok','down','lost']){
  const f=await fixture(t);await f.act('initialize');await f.act('add',f.email);f.cloud.mode=mode;
  const path=`/membership/members/${f.member.id}/remove`,r=await f.post(path,await f.form(path),{member:f.member.id,confirm:'yes'}),html=await r.text();assert.equal(r.status,200);assert.equal(await f.has(),false,mode);
  assert.match(html,mode==='ok'?/removed from Cloudflare too/:/still needs attention/);f.cloud.mode='ok';
  if(mode==='ok')assert.deepEqual(f.cloud.emails,[sentinel]);else{assert.match((await f.form(PATH)).html,/Should not have access/);assert.equal((await f.act('remove',f.email)).status,200);assert.deepEqual(f.cloud.emails,[sentinel]);}
 }
});
test('an unconfirmed change is shown, undone, reviewed and then possible again',async t=>{
 const f=await fixture(t);await f.act('initialize');f.cloud.mode='lost';const r=await f.act('add',f.email);assert.equal(r.status,409);assert.match(await r.text(),/Not confirmed[\s\S]*Do not repeat/);f.cloud.mode='ok';
 assert.equal((await f.act('add',f.email)).status,409);const op=f.portal.prepare('SELECT holder FROM access_group_state').get().holder;assert.match((await f.form(PATH)).html,/Unfinished change/);
 assert.equal((await f.act('recover',op)).status,200);assert.equal(await f.has(),false);assert.match((await f.form(PATH)).html,/Earlier change never confirmed/);
 assert.match(await (await f.act('settle',op)).text(),/Too soon/);f.portal.exec('UPDATE access_group_unsettled SET at=at-301');assert.equal((await f.act('settle',op)).status,200);
 assert.equal((await f.act('add',f.email)).status,200);assert.equal(await f.has(),true);
});
test('someone Cloudflare lost needs a separate approval, then a separate add',async t=>{
 const f=await fixture(t);await f.act('initialize');await f.act('add',f.email);f.cloud.emails=[sentinel];await f.act('remove','someone@example.test');
 assert.match((await f.form(PATH)).html,/disappeared from Cloudflare unexpectedly/);assert.equal((await f.act('add',f.email)).status,409);assert.equal((await f.act('regrant',f.email)).status,200);assert.equal(await f.has(),false);
 assert.equal((await f.act('add',f.email)).status,200);assert.equal(await f.has(),true);
});
test('sign-in, CSRF, Origin, confirmation, extra fields, Owner and strangers are all refused without a write',async t=>{
 const f=await fixture(t);await f.act('initialize');
 const cases={signedOut:()=>f.request(PATH,{headers:{'Cf-Access-Jwt-Assertion':''}}),other:async()=>f.request(PATH,{headers:{'Cf-Access-Jwt-Assertion':await f.token('other@example.test')}}),csrf:()=>f.act('add',f.email,{csrf:'wrong'}),origin:()=>f.act('add',f.email,{},{Origin:'https://evil.example.test'}),
  confirm:()=>f.act('add',f.email,{confirm:'no'}),extra:()=>f.act('add',f.email,{more:'1'}),action:()=>f.act('constructor',f.email),target:()=>f.act('add','not-an-email'),owner:()=>f.act('add',f.env.OWNER_EMAIL),stranger:()=>f.act('add','stranger@example.test'),query:()=>f.request(PATH+'?x=1'),method:()=>f.request(PATH,{method:'DELETE'})};
 for(const [name,run] of Object.entries(cases))assert.ok([401,403,405,409].includes((await run()).status),name);
 assert.equal(f.cloud.puts,0);assert.deepEqual(f.cloud.emails,[sentinel]);
});
test('unreadable or redirected Cloudflare and missing settings never look healthy',async t=>{
 const f=await fixture(t);await f.act('initialize');await f.act('add',f.email);
 for(const mode of ['down','redirect']){f.cloud.mode=mode;const {html}=await f.form(PATH);assert.match(html,/could not be read/);assert.doesNotMatch(html,/Everything matches/);assert.ok(!html.includes(token));}
 f.cloud.mode='ok';delete f.env.ACCESS_GROUP_TOKEN;assert.equal((await f.request(PATH)).status,409);
});

// Independent review, PR88: the Owner's sign-in could end between the first check and the change.
// Ends it at every database and Cloudflare call of each action in turn.
test('a sign-in that ends part-way never starts a change',async t=>{
 const B='someone@example.test',owned=f=>[...f.cloud.emails].sort().join()+JSON.stringify(f.portal.prepare('SELECT email FROM access_group_members ORDER BY email').all())+JSON.stringify(f.portal.prepare('SELECT email,cleared_at FROM access_group_dropped').all())+JSON.stringify(f.portal.prepare('SELECT status FROM members ORDER BY id').all());
 const lost=async f=>{await f.act('initialize');f.cloud.mode='lost';await f.act('add',f.email);f.cloud.mode='ok';};
 const operations={
  initialize:{before:async()=>{},target:()=>'-'},
  add:{before:f=>f.act('initialize'),target:f=>f.email},
  remove:{before:async f=>{await f.act('initialize');await f.act('add',f.email);},target:f=>f.email},
  regrant:{before:async f=>{await f.act('initialize');await f.act('add',f.email);f.cloud.emails=[sentinel];await f.act('remove',B);},target:f=>f.email},
  reconcile:{before:async f=>{await lost(f);f.cloud.emails=f.cloud.late;},target:()=>'-'},
  recover:{before:async f=>{await lost(f);f.cloud.emails=f.cloud.late;},target:f=>f.portal.prepare('SELECT holder FROM access_group_state').get().holder},
  settle:{before:async f=>{await lost(f);await f.act('recover',f.portal.prepare('SELECT holder FROM access_group_state').get().holder);f.portal.exec('UPDATE access_group_unsettled SET at=at-301');},target:f=>f.portal.prepare('SELECT op FROM access_group_unsettled').get().op},
  'remove member':{before:async f=>{await f.act('initialize');await f.act('add',f.email);},path:f=>`/membership/members/${f.member.id}/remove`,fields:f=>({member:f.member.id,confirm:'yes'})},
 };
 const realNow=Date.now;t.after(()=>{Date.now=realNow;});let refused=0;
 for(const [name,op] of Object.entries(operations))for(let step=0;;step++){
  Date.now=realNow;const f=await fixture(t);await op.before(f);
  const path=op.path?.(f)??PATH,form=await f.form(path),fields=op.fields?.(f)??{action:name,target:op.target(f),confirm:'yes'};
  const before=owned(f),puts=f.cloud.puts,db=f.env.PORTAL_DB,fetch=globalThis.fetch;let left=step,ended=false,putsAtEnd=0;
  const tick=()=>{if(!ended&&left--===0){ended=true;putsAtEnd=f.cloud.puts;Date.now=()=>realNow()+3600000;}};
  const wrap=s=>({s,bind:(...a)=>wrap(s.bind(...a)),first:async()=>{const r=await s.first();tick();return r;},all:async()=>{const r=await s.all();tick();return r;},run:async()=>{const r=await s.run();tick();return r;}});
  f.env.PORTAL_DB={prepare:q=>wrap(db.prepare(q)),batch:async list=>{const r=await db.batch(list.map(x=>x.s));tick();return r;}};
  globalThis.fetch=async(...a)=>{const r=await fetch(...a);tick();return r;};
  const r=await f.post(path,form,fields),where=`${name} step ${step} ${r.status}`;
  Date.now=realNow;f.env.PORTAL_DB=db;globalThis.fetch=fetch;
  if(!ended)break;
  const provisioned=await f.has();
  if(r.status!==200){refused++;assert.equal(f.cloud.puts,puts,where);assert.equal(owned(f),before,where);}
  // Giving access: no first write may leave after the sign-in ended.
  if(name==='add'&&f.cloud.puts>puts)assert.ok(putsAtEnd>puts,where);
  if(name==='add'&&r.status!==200)assert.equal(provisioned,false,where);
  // The membership itself is revoked first; a late end leaves a warning, never access.
  if(name==='remove member'&&r.status===200){assert.equal(provisioned,false,where);assert.match(await r.text(),/removed from Cloudflare too|still needs attention/,where);}
  // Whatever happened, the Owner can sign in again and finish.
  assert.equal((await f.request(PATH)).status,200,where);
 }
 assert.ok(refused>30,String(refused));
});
test('an expired or unusable deadline and a deactivated Owner are refused before anything starts',async t=>{
 const {portalAccessRoute}=await import('../src/portal-access-route.mjs'),at=Math.floor(Date.now()/1000),realNow=Date.now;t.after(()=>{Date.now=realNow;});
 // The last step before a change is the CSRF check, so `then` runs just after it.
 const run=async(expiresAt,then=()=>{})=>{
  const f=await fixture(t);await f.act('initialize');let calls=0;const fetch=globalThis.fetch;globalThis.fetch=(...a)=>{calls++;return fetch(...a);};
  const request=new Request(f.env.APP_ORIGIN+PATH,{method:'POST',headers:{Origin:f.env.APP_ORIGIN,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:'x',action:'add',target:f.email,confirm:'yes'})});
  const r=await portalAccessRoute(request,f.env,{now:()=>Date.now(),expiresAt,respond:(status,body)=>new Response(body,{status}),issue:async()=>'x',check:async()=>then(f),css:'',cookie:'c'});Date.now=realNow;
  return{status:r.status,calls,puts:f.cloud.puts,has:await f.has(),state:f.portal.prepare('SELECT status FROM access_group_state').get().status};
 };
 assert.deepEqual(await run(at+600),{status:200,calls:3,puts:1,has:true,state:'idle'}); // control: the same request works
 const refused={status:409,calls:0,puts:0,has:false,state:'idle'};
 for(const expiresAt of [at,at-1,undefined,NaN,'9999999999'])assert.deepEqual(await run(expiresAt),refused,String(expiresAt));
 assert.deepEqual(await run(at+600,()=>{Date.now=()=>realNow()+601000;}),refused);
 assert.deepEqual(await run(at+600,f=>f.portal.exec("UPDATE members SET status='revoked' WHERE id='owner'")),refused);
});

// The Node tests above cannot see Workers-only limits, such as fetch options it refuses.
test('actual workerd: Owner page, group client, D1 and sign-in check work together',async()=>{
 const {Miniflare,NoOpLog,convertV4MiniflareOptions}=await import('miniflare');
 const {DatabaseSync}=await import('node:sqlite');
 const root=fileURLToPath(new URL('../../',import.meta.url)),read=p=>readFileSync(root+p,'utf8');
 const make=async kid=>{const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);return{pair,kid,pub:{...await crypto.subtle.exportKey('jwk',pair.publicKey),kid,use:'sig',alg:'RS256'},priv:{...await crypto.subtle.exportKey('jwk',pair.privateKey),kid}};};
 const access=await make('access'),ours=await make('ours'),enc=v=>b64(new TextEncoder().encode(JSON.stringify(v)));
 for(const k of [access,ours]){delete k.pub.key_ops;delete k.pub.ext;}
 const jwt=async claims=>{const data=enc({alg:'RS256',kid:'access'})+'.'+enc(claims);return data+'.'+b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',access.pair.privateKey,new TextEncoder().encode(data)));};
 const issuer='https://synthetic.cloudflareaccess.com',origin='https://bss-owner-launchpad-staging.fridman-greg.workers.dev',owner='owner@example.test',email='friend@example.test',cloud=cloudflare(),at=Math.floor(Date.now()/1000);
 const outboundService=request=>request.url===issuer+'/cdn-cgi/access/certs'?Response.json({keys:[access.pub]}):cloud.fetch(request);
 // The entry first, then every file it imports.
 const modules=entry=>{const seen=[entry];for(const path of seen)for(const [,to] of read(path).matchAll(/from\s*'(\.[^']+)'/g)){const next=posix.join(posix.dirname(path),to);if(!seen.includes(next))seen.push(next);}return seen.map(path=>({type:'ESModule',path,contents:read(path)}));};
 const base={compatibilityDate:'2026-10-14',outboundService};
 const mf=new Miniflare(convertV4MiniflareOptions({log:new NoOpLog(),workers:[
  {...base,name:'owner',modules:modules('owner-launchpad/src/worker.mjs'),d1Databases:{PORTAL_DB:'members',MEMBERSHIP_DB:'requests'},bindings:{...settings,ACCESS_ISSUER:issuer,ACCESS_AUDIENCE:'aud',APP_ORIGIN:origin,OWNER_EMAIL:owner,MAIL_DESK_URL:'https://mail.example.test/',MEMBERSHIP_CSRF_KEY:'synthetic-csrf-key-12345678901234567890',PORTAL_ONBOARDING:'staging-12',ONBOARDING_SOURCE_ID:'48b0a0cc-40ad-4495-8883-a42b4a938b71',ONBOARDING_MEMBER_DB_ID:'43a8a15b-e195-4712-9198-1dcc9f0152af',JELLYFIN_ORIGIN:'https://jellyfin.example.test'}},
  {...base,name:'evaluator',modules:modules('owner-launchpad/src/access-evaluate-entry.mjs'),d1Databases:{MEMBERS_DB:'members'},bindings:{ACCESS_ISSUER:issuer,ACCESS_GROUP_ID:group,EVALUATE_SIGNING_KEY:JSON.stringify(ours.priv),EVALUATE_LOG_SHAPE:'names-only'}}]}));
 try{
  const db=await mf.getD1Database('PORTAL_DB','owner'),probe=new DatabaseSync(':memory:');
  for(const p of ['portal/schema.sql','portal/migrations/0004-request-onboarding.sql','portal/migrations/0005-welcome-intents.sql','portal/migrations/0007-owner-admission-withdrawal-holds.sql'])probe.exec(read(p));probe.exec(schema);
  await db.batch(probe.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all().map(x=>db.prepare(x.sql)));await db.prepare('INSERT INTO access_revision(id,n) VALUES(1,0)').run();
  for(const row of [['owner',owner,'owner','active'],['friend',email,'member','pending']])await db.prepare('INSERT INTO members VALUES(?,?,?,?,1)').bind(...row).run();
  const ownerWorker={fetch:(url,init)=>mf.dispatchFetch(url,{redirect:'manual',...init})},evaluator=await mf.getWorker('evaluator');
  const session=await jwt({iss:issuer,aud:['aud'],email:owner,iat:at-1,nbf:at-1,exp:at+600}),headers={'Cf-Access-Jwt-Assertion':session};
  const act=async(action,target)=>{const r=await ownerWorker.fetch(origin+PATH,{headers}),html=await r.text();assert.equal(r.status,200,html);const csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
   const p=await ownerWorker.fetch(origin+PATH,{method:'POST',headers:{...headers,Origin:origin,'Content-Type':'application/x-www-form-urlencoded',Cookie:r.headers.get('Set-Cookie').split(';')[0]},body:new URLSearchParams({csrf,action,target,confirm:'yes'}).toString()});return[p.status,await p.text()];};
  const signIn=async()=>{const r=await evaluator.fetch('https://evaluate.example.test/',{method:'POST',body:JSON.stringify({token:await jwt({iss:issuer,iat:at,exp:at+60,nonce:'n',identity:{email}})})});assert.equal(r.status,200);
   const parts=(await r.json()).token.split('.');assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5',ours.pair.publicKey,Buffer.from(parts[2],'base64url'),new TextEncoder().encode(parts[0]+'.'+parts[1])));return JSON.parse(Buffer.from(parts[1],'base64url')).success;};
  assert.equal((await act('initialize','-'))[0],200);assert.equal(await signIn(),false);
  const [status,html]=await act('add',email);assert.equal(status,200,html);assert.deepEqual(cloud.emails,[sentinel,email]);assert.equal(await signIn(),true);
  assert.equal((await act('remove',email))[0],200);assert.deepEqual(cloud.emails,[sentinel]);assert.equal(await signIn(),false);
  const keys=await (await evaluator.fetch('https://evaluate.example.test/keys')).json();assert.deepEqual(Object.keys(keys.keys[0]).sort(),['alg','e','kid','kty','n','use']);
  assert.equal((await evaluator.fetch('https://evaluate.example.test/',{method:'POST',body:'{}'})).status,403);
  cloud.mode='redirect';assert.match(await (await ownerWorker.fetch(origin+PATH,{headers})).text(),/could not be read/);
 }finally{await mf.dispose();}
});
