// Task 12B: Owner page that gives and takes away portal access. OFF unless
// PORTAL_ACCESS_GROUP='enabled-12b'. The Owner sign-in is checked before this runs.
// It only calls access-group-sync.mjs; it never edits the group or its records itself.
import {onboardingApi,onboardingEnabled,render} from './onboarding-route.mjs';
import {escapeHTML as e,readBody,requireThat,sameSite,secret} from '../../membership/common.mjs';
import {AccessGroupError,createAccessGroup,isEmail} from './access-group.mjs';
import {createAccessGroupSync} from './access-group-sync.mjs';

export const accessEnabled=env=>onboardingEnabled(env)&&env.PORTAL_ACCESS_GROUP==='enabled-12b';
const PATH='/membership/access/';
function open(env,now) {
 const group=createAccessGroup({accountId:env.ACCESS_ACCOUNT_ID,groupId:env.ACCESS_GROUP_ID,groupName:env.ACCESS_GROUP_NAME,token:env.ACCESS_GROUP_TOKEN,ownerEmail:env.OWNER_EMAIL});
 return {group,sync:on=>createAccessGroupSync({db:env.PORTAL_DB,group:on,groupId:env.ACCESS_GROUP_ID,now:()=>Math.floor(now()/1000)})};
}
// Runs one change only while the Owner is still active and still signed in. The deadline is
// checked right before it starts, again after Cloudflare has been read, and, when giving
// access, once more before the first write. After a write is sent nothing stops it, so a
// started change can always finish or be corrected. A late removal can only reduce access.
async function change(env,now,expiresAt,giving,work) {
 const current=()=>{if(!Number.isSafeInteger(expiresAt)||Math.floor(now()/1000)>=expiresAt)throw new AccessGroupError('owner-expired');};
 const {group,sync}=open(env,now);let sent=false;
 const guarded=sync({allowed:group.allowed,
  members:async()=>{const list=await group.members();current();return list;},
  replace:list=>{if(giving&&!sent)current();sent=true;return group.replace(list);}});
 const owner=await env.PORTAL_DB.prepare("SELECT 1 AS ok FROM members WHERE role='owner' AND status='active' AND recipient=?").bind(env.OWNER_EMAIL).first();
 if(!owner)throw new AccessGroupError('owner-expired');
 current();
 return work(guarded);
}
const actions={add:'Give portal access',remove:'Take away portal access',regrant:'Approve adding back',recover:'Undo the unfinished change',reconcile:'Check the unfinished change',settle:'Mark as reviewed',initialize:'Set up'};
const done={added:'Portal access is on.',removed:'Portal access is off.',unchanged:'Nothing needed to change.','revoked-during-add':'Approval was withdrawn, so access was not given.'};
const states={clean:'Everything matches.',unknown:'Cloudflare could not be read. Nothing is confirmed.',changing:'Something changed while this page loaded. Reload it.',blocked:'A change is unfinished or waiting for your review.',
 drift:'Cloudflare does not match our record.','removals-pending':'Someone listed below should no longer have access. Take it away.','regrant-review':'Someone lost access unexpectedly and needs your approval before being added back.'};
const problems={'owner-expired':'Your sign-in ended before anything was changed. Sign in again.',busy:'Another change is running. Wait five minutes, then reload.','too-soon':'Too soon. Wait five minutes, then try again.',blocked:'Finish the unfinished change first.',unsettled:'Review the earlier unconfirmed change first.',drift:'Cloudflare does not match our record, so nothing was changed.',
 'removals-pending':'Take away the access that is no longer allowed first.','regrant-not-approved':'This person needs your separate approval first.','not-approved':'This person is not an approved member.','not-initialized':'Portal access is not set up yet.'};
const explain=error=>!(error instanceof AccessGroupError)?'The change could not be completed. Reload to see the current state.'
 :error.outcome==='unknown'?'Not confirmed. The change may or may not have happened. Do not repeat it; use the options shown on the Portal access page.':problems[error.code]??'Nothing was changed. Reload to see the current state.';

// Called after the membership itself is revoked, so a failure here never leaves access.
export async function removeAfterRevocation(env,email,now,expiresAt) {
 try { await change(env,now,expiresAt,false,sync=>sync.remove(email)); return 'Portal access was removed from Cloudflare too.'; }
 catch(error) { return `The Cloudflare entry still needs attention on the Portal access page. ${explain(error)}`; }
}

export async function portalAccessRoute(request,env,{now,respond,expiresAt,issue,check,css,cookie}) {
 const url=new URL(request.url);
 if(url.pathname!==PATH)return null;
 if(!accessEnabled(env))return respond(404,'Not found');
 if(!['GET','HEAD','POST'].includes(request.method))return respond(405,'Method not allowed',{Allow:'GET, HEAD, POST'});
 try {
  requireThat(!url.search,400);await onboardingApi(env,expiresAt,now);secret(env.MEMBERSHIP_CSRF_KEY);
  if(request.method==='POST') {
   sameSite(request,env.APP_ORIGIN);requireThat(request.headers.get('Content-Type')?.split(';')[0]==='application/x-www-form-urlencoded',415);
   const form=new URLSearchParams(await readBody(request,2048)),keys=['csrf','action','target','confirm'];
   requireThat([...form.keys()].length===keys.length&&keys.every(k=>form.getAll(k).length===1)&&form.get('confirm')==='yes',400);
   await check(request,env,form.get('csrf'),now());
   const action=form.get('action'),target=form.get('target');
   requireThat(Object.hasOwn(actions,action),400);
   if(['add','remove','regrant'].includes(action))requireThat(isEmail(target),400);
   let message;
   try {
    message=await change(env,now,expiresAt,action==='add',async sync=>{
     if(action==='add'||action==='remove')return done[await sync[action](target)];
     if(action==='regrant'){await sync.approveRegrant(target);return 'Approved. Now give portal access to finish.';}
     if(action==='recover'){await sync.recover(target);return 'The unfinished change was undone. It stays listed until you mark it reviewed.';}
     if(action==='reconcile')return (await sync.reconcile()).status==='idle'?'The change is settled.':'Still not confirmed. You can undo it.';
     if(action==='settle'){await sync.settle(target);return 'Marked as reviewed.';}
     await sync.initialize();return 'Portal access is set up.';
    });
   } catch(error) { return page(409,'Portal access not changed',`<p role="alert">${e(explain(error))}</p>`,true); }
   return page(200,'Portal access updated',`<p role="status">${e(message)}</p>`,true);
  }
  if(request.method==='HEAD')return respond(200,null);
  const csrf=await issue(request,env,now());
  const button=(action,target,note='')=>`<form method="post"><input type="hidden" name="csrf" value="${e(csrf)}"><input type="hidden" name="action" value="${action}"><input type="hidden" name="target" value="${e(target)}"><label><input type="checkbox" name="confirm" value="yes" required> ${e(note||'I want to do this.')}</label><button>${actions[action]}</button></form>`;
  let view;
  try { const {group,sync}=open(env,now);view=await sync(group).status(); }
  catch(error) { if(error?.code!=='not-initialized')throw error;return page(200,'Portal access',`<p>Not set up yet. The Cloudflare group must be empty.</p>${button('initialize','-')}`,false,csrf); }
  const has=new Set((await env.PORTAL_DB.prepare('SELECT email FROM access_provisioned WHERE group_id=?').bind(env.ACCESS_GROUP_ID).all()).results.map(r=>r.email));
  const people=(await env.PORTAL_DB.prepare("SELECT recipient FROM members WHERE role='member' AND status IN ('pending','active') ORDER BY recipient LIMIT 100").all()).results.map(r=>r.recipient);
  const held=new Set(view.dropped.map(d=>d.email)),stuck=view.pendingRemovals.filter(x=>isEmail(x));
  const body=`<p role="status"><strong>${e(states[view.state]??'Unknown state.')}</strong></p>`
   +(view.status==='blocked'?`<article><h2>Unfinished change</h2><p>${e(view.email)}</p>${button('reconcile','-')}${button('recover',view.op,'Undo it. This person will not have access.')}</article>`:view.status==='busy'?'<article><h2>A change is running</h2><p>If this stays for more than five minutes, check it.</p>'+button('reconcile','-')+'</article>':'')
   +view.unsettled.map(u=>`<article><h2>Earlier change never confirmed</h2><p>${e(u.email)}</p>${button('settle',u.op,'I have checked that access is correct now.')}</article>`).join('')
   +stuck.map(x=>`<article><h2>${e(x)}</h2><p>Should not have access.</p>${button('remove',x)}</article>`).join('')
   +[...held].map(x=>`<article><h2>${e(x)}</h2><p>Access disappeared from Cloudflare unexpectedly.</p>${button('regrant',x,'I approve adding this person back.')}</article>`).join('')
   +people.filter(x=>!held.has(x)).map(x=>`<article><h2>${e(x)}</h2><p>${has.has(x)?'Has portal access':'No portal access'}</p>${button(has.has(x)?'remove':'add',x)}</article>`).join('');
  return page(200,'Portal access',body,false,csrf);
 } catch { return respond(409,'Portal access is unavailable. Nothing was changed.'); }

 async function page(status,title,body,back,csrf) {
  const setCookie=csrf?`${cookie}=${csrf}; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Strict`:undefined;
  return render(title,body+(back?`<p><a href="${PATH}">Back to Portal access</a></p>`:''),request,(_,content,headers)=>respond(status,content,headers),css,setCookie);
 }
}
