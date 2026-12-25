// Big Sox HQ. Entirely fictional office: no network calls, no real systems.
import {T,Batch,clay,sign,sock,sockGeo,tint,shade} from './kit.js';
import {plush,socket,pal,dog,DOGS,furs} from './cast.js';
const $=i=>document.getElementById(i),rnd=(a,b)=>a+Math.random()*(b-a),pick=a=>a[Math.random()*a.length|0],clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ang=(a,b)=>{let d=(b-a)%(Math.PI*2);if(d>Math.PI)d-=Math.PI*2;if(d<-Math.PI)d+=Math.PI*2;return d},ease=(a,b,rate,dt)=>a+(b-a)*(1-Math.exp(-rate*dt));
const RM=matchMedia('(prefers-reduced-motion:reduce)').matches;
const CREAM='#fff1d6',ORANGE='#f2641a',INK='#26201c',WOOD='#b9743f',WHITE='#fffaf0';

let ren;try{ren=new T.WebGLRenderer({canvas:$('c'),antialias:true,alpha:true,powerPreference:'high-performance'})}catch(e){$('fail').hidden=false;throw e}
ren.shadowMap.enabled=true;ren.shadowMap.type=T.PCFSoftShadowMap;ren.shadowMap.autoUpdate=false;ren.toneMapping=T.NeutralToneMapping;ren.toneMappingExposure=1.1;
const scene=new T.Scene(),cam=new T.PerspectiveCamera(26,1,2.5,150);
const hemi=new T.HemisphereLight('#ffffff','#e9c9a0',1.5),sun=new T.DirectionalLight('#fff0d2',2.5);
const SUN=new T.Vector3(-11,15,24);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.0006;sun.shadow.normalBias=.035;sun.shadow.radius=4;sun.shadow.intensity=.55;
Object.assign(sun.shadow.camera,{near:2,far:62});scene.add(hemi,sun,sun.target);

/* ---------- building plan ---------- */
const H=3.3,F=l=>.45+l*H,W=5.6,X=3.7;
const ROOMS=[
 {id:'lobby',l:0,s:-1,t:'Lobby',wall:'#ffd25e',floor:'#f7ead0',d:'First impressions happen here, whether or not we are ready. Visitors are asked to sign in, then forgotten.',href:'/about',link:'About the studio'},
 {id:'break',l:0,s:1,t:'Break room',wall:'#7fdcb8',floor:'#fff3dc',d:'A collaborative space for avoiding collaboration. The microwave has its own reporting line.',href:'/newsletter',link:'Read the newsletter'},
 {id:'server',l:1,s:-1,t:'Server room',wall:'#5cbcec',floor:'#d9e6ee',d:'Otto keeps the servers running here. A boring day is an excellent day. Please do not make it an interesting day.',href:'/projects/otto-ai-operations',link:'Meet Otto properly'},
 {id:'lab',l:1,s:1,t:'Smart home lab',wall:'#c3a2f4',floor:'#f1e6ff',d:'Porter builds automations here. He measures twice, backs up three times, and still asks before touching the lamp.',href:'/projects/ha-builder-home-guardian',link:'The smart home work'},
 {id:'council',l:2,s:-1,t:'Council chamber',wall:'#f5748c',floor:'#a4603a',d:'Several AIs study one question until disagreement becomes useful. Lunch has been under review since Tuesday.',href:'/projects/multi-ai-council',link:'The Multi-AI Council'},
 {id:'shop',l:2,s:1,t:'Build workshop',wall:'#ff9a4d',floor:'#ffe6c2',d:'Where projects get made. One is a game companion, one is a farm rescue, and one is a chair nobody admits to building.',href:'/projects',link:'See the projects'},
 {id:'trace',l:3,s:-1,t:"Trace's office",wall:'#ff9fc6',floor:'#fff0f3',d:"Trace hasn't started yet, so she holds the best incident record in the company. The boxes are load-bearing.",href:'/ai-agents',link:'Meet the AI agents'},
 {id:'ceo',l:3,s:1,t:'CEO suite',wall:'#2fae9e',floor:'#8d5532',d:'The corner office of a building with eight corners. All decisions end here, usually near the plants.',href:'/about',link:'Who runs this place'},
 {id:'roof',l:4,s:0,t:'Rooftop',d:'The executive garden. Every avocado tree up here started as a pit and a refusal to give up.',href:'/austin-favorites',link:'Austin Favorites'},
 {id:'yard',l:0,s:0,t:'Front lawn',d:'Parking for one, seating for two, and landscaping with strong opinions.',href:'https://bigsoxstudios.com',link:'Big Sox Studios'},
];
const resets=[],R={},glowDay=new T.Color('#ffffff').multiplyScalar(.33),glowNight=new T.Color('#ffd9a0').multiplyScalar(.74);
const world=new T.Group();scene.add(world);
const outG=new T.Color(0,0,0),outMat=clay(outG);
for(const r of ROOMS){R[r.id]=r;r.cx=r.s*X;r.y=r.id==='yard'?0:F(r.l);r.g=new T.Group();r.g.position.set(r.id==='yard'||r.id==='roof'?0:r.cx,r.y,0);world.add(r.g);
  r.in=r.s!==0;r.glow=r.in?new T.Color().copy(glowDay):outG;r.on=1;r.mat=r.in?clay(r.glow):outMat;r.b=new Batch();r.hot=[]}

/* interactive spots */
const ray=new T.Raycaster(),boxG=new T.BoxGeometry(1,1,1),dotTex=(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle='#fff8ea';x.beginPath();x.arc(32,32,26,0,7);x.fill();x.fillStyle=ORANGE;x.beginPath();x.arc(32,32,15,0,7);x.fill();return new T.CanvasTexture(c)})(),dotM=new T.SpriteMaterial({map:dotTex,depthTest:false,transparent:true});
function hot(room,label,[x,y,z,w,h,d],fn,o={}){
  const m=new T.Mesh(boxG);m.visible=false;m.scale.set(w,h,d);m.position.set(x,y+h/2,z);(o.parent||room.g).add(m);
  const e={m,label,fn,room,off:false};m.userData.e=e;room.hot.push(e);
  if(!o.noDot){const s=new T.Sprite(dotM);s.scale.setScalar(.2);s.position.set(x,y+h+.16,z+d/2);s.renderOrder=9;s.visible=false;(o.parent||room.g).add(s);e.dot=s}
  return e;
}
const put=(room,m,x,y,z,ry=0)=>{m.position.set(x,y,z);m.rotation.y=ry;room.g.add(m);return m};
const sg=[];const wallSign=(room,lines,w,h,x,y,z,o={})=>{const m=sign(lines,w,h,{glow:room.glow,bg:WHITE,...o});sg.push(m);if(o.frame!==0)room.b.box(w+.1,h+.1,.06,o.frame||WOOD,x,y-h/2-.05,z-.045,{r:.02});return put(room,m,x,y,z+.025)};

/* shells */
for(const r of ROOMS)if(r.in){const b=r.b,s=r.s;
  b.box(W,H-.2,.14,r.wall,0,0,-2.5,{r:.01}).box(W,.06,5.1,r.floor,0,-.03,0,{r:.02}).box(.14,H-.2,5,r.wall,s*(W/2+.0),0,0,{r:.01}).box(.14,H-.2,2.5,r.wall,-s*(W/2-.04),0,-1.25,{r:.01});
  b.box(W-.1,.14,.06,WHITE,0,.02,-2.4,{r:.01}).box(.06,.14,4.9,WHITE,s*(W/2-.1),.02,0,{r:.01});
}
const TILE={lobby:[10,9,'#f3dcae'],break:[12,11,'#c9f0df'],server:[9,8,'#c3d5e2'],lab:[1,8,'#e3d2fb'],council:[1,9,'#94543a'],shop:[1,8,'#f6d3a2'],trace:[11,10,'#ffd9e6'],ceo:[1,9,'#7b472a']},lamps=[],haloT=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d'),g=x.createRadialGradient(64,64,4,64,64,64);g.addColorStop(0,'rgba(255,226,160,1)');g.addColorStop(.25,'rgba(255,214,140,.38)');g.addColorStop(1,'rgba(255,200,120,0)');x.fillStyle=g;x.fillRect(0,0,128,128);return new T.CanvasTexture(c)})();
for(const r of ROOMS)if(r.in){const[nx,nz,col]=TILE[r.id],w=W-.24,d=4.86,p=[];
  for(let i=0;i<nx;i++)for(let j=0;j<nz;j++)if((i+j)%2){const x=-w/2+i*w/nx,z=-2.4+j*d/nz,X2=x+w/nx,Z2=z+d/nz;p.push(x,0,z,x,0,Z2,X2,0,Z2,x,0,z,X2,0,Z2,X2,0,z)}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('normal',new T.Float32BufferAttribute(p.map((_,i)=>i%3===1?1:0),3));g.setAttribute('uv',new T.Float32BufferAttribute(p.length/3*2,2));r.b.geo(g,col,0,.036,0);
  const low='#'+new T.Color(r.wall).multiplyScalar(.8).getHexString();r.b.box(W-.16,.8,.03,low,0,.1,-2.41,{r:.01}).box(W-.16,.05,.05,WHITE,0,.88,-2.4,{r:.015});
  const a=W/2-.09,s=r.s*a,o=r.s,z=-2.392,f=.042,D=.30;
  r.g.add(shade([[[[-a,3.08,-2.42],[a,3.08,-2.42],[a,2.25,-2.42],[-a,2.25,-2.42]],[D+.08,D+.08,0,0]],[[[-a,f,z],[a,f,z],[a,.6,z],[-a,.6,z]],[D,D,0,0]],
    [[[-a,f,z],[-a,3.08,z],[-a+.8,3.08,z],[-a+.8,f,z]],[.2,.2,0,0]],[[[a,f,z],[a,3.08,z],[a-.8,3.08,z],[a-.8,f,z]],[.2,.2,0,0]],
    [[[-a,f,z],[a,f,z],[a,f,-1.5],[-a,f,-1.5]],[D,D,0,0]],[[[s,f,z],[s,f,2.4],[s-o*.8,f,2.4],[s-o*.8,f,z]],[.24,.16,0,0]],
    [[[s,f,z],[s,f,2.4],[s,.7,2.4],[s,.7,z]],[D,.2,0,0]],[[[s,3.08,z],[s,3.08,2.4],[s,2.3,2.4],[s,2.3,z]],[D+.06,D,0,0]],[[[s,f,z],[s,3.08,z],[s,3.08,-1.6],[s,f,-1.6]],[.2,.2,0,0]]]));
  const lx={lobby:-.35,break:.1,server:0,lab:-.6,council:-1.7,shop:1.65,trace:-.6,ceo:-1.3}[r.id];r.b.cyl(.012,.012,.42,INK,lx,2.68,.35,{n:6}).cyl(.1,.27,.2,r.id==='council'?'#ffd257':ORANGE,lx,2.5,.35,{n:24});
  const bulb=new T.Mesh(new T.SphereGeometry(.085,16,12),new T.MeshBasicMaterial({color:'#fff2c9'}));bulb.position.set(lx,2.47,.35);const halo=new T.Sprite(new T.SpriteMaterial({map:haloT,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity:0}));halo.position.set(lx,2.42,.45);halo.scale.setScalar(2.6);r.g.add(bulb,halo);lamps.push({r,bulb,halo})}
const shell=new Batch(),panes=new Batch(),paneG=new T.Color(0,0,0);
for(let l=0;l<=4;l++){for(const s of[-1,1])shell.box(W+.35,.24,5.35,CREAM,s*(X+.03),F(l)-.26,0,{r:.06});
  shell.box(2.2,.24,2.3,CREAM,0,F(l)-.26,-1.5,{r:.04});
  for(const s of[-1,1])shell.box(W+.4,.1,.1,ORANGE,s*(X+.03),F(l)-.19,2.68,{r:.03})}
for(const s of[-1,1]){shell.box(.2,F(4)-.45,5.2,CREAM,s*(X+W/2+.13),.45,0,{r:.04});
  for(let l=0;l<4;l++){for(const z of[-1.2,1.2]){shell.box(.1,1.3,1.2,WHITE,s*(X+W/2+.23),F(l)+.95,z);panes.box(.1,1.1,1,'#8fdcf2',s*(X+W/2+.26),F(l)+1.05,z);shell.box(.12,.05,1,WHITE,s*(X+W/2+.27),F(l)+1.55,z)}}
  for(const y of[0,.34])shell.box(.1,.2,5.24,ORANGE,s*(X+W/2+.21),F(3)+2.55-y,0,{r:.03})}
shell.box(12.9,F(4)-.45,.2,CREAM,0,.45,-2.66).box(13.6,.45,6,'#d8c3a0',0,0,0,{r:.08}).box(3.4,.22,1,'#e8d7b8',-3.7,0,3.4,{r:.06});
// parapet
for(const s of[-1,1])shell.box(.22,.5,5.4,ORANGE,s*6.62,F(4),0,{r:.08});shell.box(13.4,.5,.22,ORANGE,0,F(4),-2.6,{r:.08});
// lift shaft
shell.box(1.8,F(4)-.45,.12,'#4b4461',0,.45,-.32);
for(let l=0;l<4;l++)for(const s of[-1,1])shell.box(.09,2.9,.12,'#ffd25e',s*.86,F(l),-.24,{r:.02});
for(const s of[-1,1])shell.cyl(.05,.05,2.6,'#ffd25e',s*.82,F(4),.05).cyl(.05,.05,2.6,'#ffd25e',s*.82,F(4),1.7);
shell.cone(1.4,.8,ORANGE,0,F(4)+2.6,.88,{n:4,ry:Math.PI/4}).sph(.14,'#ffd25e',0,F(4)+3.55,.88);
for(let l=0;l<4;l++){const m=sign([[l?String(l+1):'G',.6,'#ffd25e']],.8,.8,{glow:glowDay});m.position.set(0,F(l)+2.35,-.25);world.add(m);sg.push(m)}

/* ---------- rooms ---------- */
const table=(b,x,z,w,d,h,c)=>{b.box(w,.1,d,c,x,h-.1,z,{r:.03});for(const i of[-1,1])for(const j of[-1,1])b.cyl(.045,.035,h-.1,c,x+i*(w/2-.1),0,z+j*(d/2-.1),{n:8})};
const plant=(b,x,y,z,k=1)=>{b.cyl(.2*k,.15*k,.3*k,ORANGE,x,y,z);for(let i=0;i<7;i++){const a=i*.9;b.sph(.17*k,i%2?'#3aa655':'#55c267',x+Math.sin(a)*.16*k,y+(.5+.07*i)*k,z+Math.cos(a)*.16*k,{sy:1.7,sx:.55,rz:-Math.sin(a)*.6,rx:Math.cos(a)*.6,n:9,m:7})}};
const monitor=(b,x,y,z,c='#7fe7ff')=>b.box(.1,.16,.1,INK,x,y,z).box(.72,.46,.07,INK,x,y+.14,z).box(.63,.37,.02,c,x,y+.185,z+.035,{r:.008});
const chair=(b,x,z,c)=>b.cyl(.05,.05,.35,INK,x,.05,z).cyl(.26,.28,.05,INK,x,.02,z).box(.52,.12,.5,c,x,.4,z).box(.52,.6,.1,c,x,.5,z+.26,{rx:.12});
const big=[];// animated bits

{const r=R.lobby,b=r.b;
 b.box(2.2,.95,.6,WOOD,1.2,0,-1.1,{r:.08}).box(2.35,.09,.75,WHITE,1.2,.95,-1.1).box(2.2,.16,.03,ORANGE,1.2,.55,-.785,{r:.01});
 b.cyl(.13,.16,.05,INK,.6,1.04,-1).sph(.12,'#ffd257',.6,1.08,-1,{sy:.8}).sph(.03,INK,.6,1.19,-1);
 monitor(b,1.75,1.04,-1.2,'#ffcf6b');
 b.cyl(.75,.85,.28,WHITE,-1.5,0,-1.2).cyl(.65,.65,.05,ORANGE,-1.5,.28,-1.2);
 const st=sock('#fff1d6',ORANGE,r.glow);st.scale.setScalar(1.75);put(r,st,-1.62,1.2,-1.2);big.push(t=>st.rotation.y=RM?0:Math.sin(t*.6)*.5);
 plant(b,2.35,0,1.9,.9);b.box(1.5,.03,1.1,ORANGE,-.2,.02,1.3,{r:.01});
 const inc=wallSign(r,[],2.3,1.15,1.2,2.2,-2.36,{frame:INK});inc.set=n=>{inc.lines=[['Days since last',.2],['incident',.2],[String(n),.48,ORANGE]];inc.redraw()};inc.set(4);R.inc=inc;
 wallSign(r,[['Welcome.',.3,WHITE],['Wipe your socks.',.16,WHITE]],1.6,.62,-1.5,2.62,-2.36,{bg:ORANGE,frame:0});
 hot(r,'Read the incident counter',[1.2,1.6,-2.3,2.3,1.2,.2],()=>{inc.set(0);say(inc,'You touched the incident counter. That counts as an incident.','Lobby');mess(6);beep(200,.2)});
 hot(r,'Ring the reception bell',[.6,1,-1,.5,.35,.5],()=>{beep(1300,.5,'sine');say([.6,1.5,-1,r],pick(['Reception is fully automated. The automation is this bell.','Your ring is important to us. It has been filed under “Ring”.','A representative will be with you. We did not say when.']),'Bell')});
 hot(r,'Admire the statue',[-1.5,0,-1.2,1.4,2.2,1.2],()=>{say(st,'“The Founder’s Left Foot.” Bronze was over budget. So was the right foot.','Statue')});
}
{const r=R.break,b=r.b;
 b.box(2.3,.9,.65,WHITE,-1.3,0,-2.05,{r:.05}).box(2.4,.08,.75,WOOD,-1.3,.9,-2.03).box(1,.75,.03,'#cfeee2',-1.85,.08,-1.71,{r:.01}).box(1,.75,.03,'#cfeee2',-.75,.08,-1.71,{r:.01});
 b.box(.5,.6,.42,INK,-1.9,.98,-2.1).box(.36,.12,.03,ORANGE,-1.9,1.38,-1.875,{r:.01}).cyl(.09,.08,.14,WHITE,-1.9,1,-1.82);
 b.box(.68,.42,.45,'#e2574c',-.8,.98,-2.1).box(.42,.3,.02,INK,-.87,1.04,-1.87,{r:.008});
 b.box(.95,1.9,.8,'#ff7d5c',.55,0,-2,{r:.12}).box(.9,.03,.02,'#c74f35',.55,1.2,-1.59,{r:.008}).box(.06,.4,.07,WHITE,.2,1.32,-1.57,{r:.02}).box(.06,.5,.07,WHITE,.2,.55,-1.57,{r:.02});
 const vend=new Batch().box(1.05,2.1,.8,'#3459c9',0,0,0,{r:.08}).box(.66,1.25,.04,'#bfeaff',-.12,.65,.4,{r:.01}).box(.16,.3,.04,INK,.37,1.2,.4,{r:.01}).box(.7,.18,.04,INK,-.1,.25,.4,{r:.02});
 for(let i=0;i<12;i++)vend.box(.12,.2,.05,['#ffd257',ORANGE,'#ff8fb5','#7ddf8f'][i%4],-.33+(i%4)*.145,.75+(i/4|0)*.38,.42,{r:.02});const vm=put(r,vend.mesh(r.mat),1.95,0,-1.95);
 b.box(1.7,.42,.75,'#8a5bd1',1.6,.12,-.5,{r:.14}).box(1.7,.55,.24,'#8a5bd1',1.6,.42,-.82,{r:.11}).box(.26,.42,.75,'#7a4bc0',.72,.3,-.5,{r:.1}).box(.26,.42,.75,'#7a4bc0',2.48,.3,-.5,{r:.1});
 b.cyl(.5,.5,.06,WOOD,-1.3,.68,-.55,{n:28}).cyl(.05,.05,.68,INK,-1.3,0,-.55).sph(.13,'#ff9d3b',-1.45,.83,-.5).sph(.12,'#8fd14f',-1.2,.83,-.6).sph(.12,'#ff5b4d',-1.25,.83,-.4);
 wallSign(r,[['Employee of the month',.13],['The microwave',.24,ORANGE],['(eleventh win)',.12]],1.6,.72,-1.35,2.4,-2.36);
 let kicks=0;resets.push(()=>{kicks=0});const drop=hideSock('break',r,[1.75,.12,-1.3],'#ff8fb5','#3459c9','The Vended One','Slot B4. Cost: three kicks and your dignity.',1);
 hot(r,'Kick the vending machine',[1.95,0,-1.95,1.05,2.1,.9],()=>{kicks++;shake(vm);mess(4);beep(90,.15,'square');say(vm,kicks===1?'It hums. It has your money.':kicks===2?'It has noted your employee number.':kicks===3?'Something soft falls out.':'Out of snacks, out of socks, out of patience.','Vending machine',2.2);if(kicks===3)drop.show()});
 hot(r,'Make coffee',[-1.9,.95,-2.05,.6,.75,.6],()=>{puff(r,-1.9,1.5,-1.8);say([-1.9,1.8,-1.8,r],pick(['Brewing. Estimated completion: morale.','Decaf selected. This has been reported.','The coffee is strong. The onboarding was not.']),'Coffee machine')});
 hot(r,'Open the fridge',[.55,0,-1.95,.95,1.9,.85],()=>say([.55,2,-1.6,r],pick(['One yogurt. Labeled “EVIDENCE”.','A sandwich named “DO NOT, OTTO”.','Cold air. A note says “per my last lunch”.']),'Fridge'));
}
let leds,ledT=0;
{const r=R.server,b=r.b;
 for(let i=0;i<4;i++){const x=-2.1+i*.98;b.box(.86,2.25,.85,'#2e3b57',x,0,-1.95,{r:.05}).box(.72,2.05,.03,'#182238',x,.1,-1.52,{r:.01});for(let k=0;k<7;k++)b.box(.66,.2,.04,'#40527a',x,.18+k*.28,-1.51,{r:.015})}
 leds=new T.InstancedMesh(new T.SphereGeometry(.028,6,5),new T.MeshBasicMaterial(),112);const o=new T.Object3D();for(let i=0;i<112;i++){o.position.set(-2.1+(i/28|0)*.98-.24+(i%4)*.09,.28+((i%28)/4|0)*.28,-1.47);o.updateMatrix();leds.setMatrixAt(i,o.matrix);leds.setColorAt(i,new T.Color('#5dff9b'))}r.g.add(leds);
 b.tube([[-2.1,2.25,-2],[-1.6,2.75,-2],[-.6,2.5,-2],[.4,2.8,-2],[1,2.25,-2]],.035,ORANGE).tube([[-1.1,2.25,-1.9],[-.4,2.6,-1.9],[.8,2.6,-1.9],[2.6,2.55,-1.9]],.03,'#ffd257');
 b.box(.62,.95,.62,'#ffd257',2.05,0,-1.35,{r:.05}).cyl(.26,.28,.06,INK,2.05,.95,-1.35);for(const s of[-.2,0,.2])b.box(.09,.95,.02,INK,2.05+s,.0,-1.035,{r:.005,rz:.0});
 const bt=put(r,new Batch().cyl(.2,.21,.16,'#ff2f2f',0,0,0).sph(.2,'#ff2f2f',0,.15,0,{sy:.35}).mesh(r.mat),2.05,1,-1.35);
 wallSign(r,[['DO NOT PRESS',.17,WHITE],['(press log: 4,112)',.1,WHITE]],1.15,.5,2.05,2.1,-2.36,{bg:'#e23b2e',frame:0});
 hot(r,'Press the red button',[2.05,.9,-1.35,.65,.55,.65],()=>{bt.scale.y=.4;setTimeout(()=>bt.scale.y=1,400);alarm();mess(34);say([2.05,1.4,-1.35,r],'You pressed it. Nothing was connected. Everyone is panicking anyway.','Red button')});
 hot(r,'Inspect the racks',[-.63,0,-1.95,3.8,2.2,.9],()=>say([-.6,2.3,-1.5,r],pick(['Uptime: yes.','This rack does nothing. We are afraid to find out what happens without it.','Cable management was completed in a dream.']),'Rack 2'));
}
{const r=R.lab,b=r.b;
 table(b,-.9,-1.75,2.4,.8,.85,WHITE);monitor(b,-1.5,.85,-1.95,'#d5a8ff');b.box(.4,.1,.3,ORANGE,-.6,.85,-1.7).box(.2,.24,.2,'#4bc4b4',-.1,.85,-1.8).cyl(.03,.03,.4,INK,-.6,.93,-1.7,{n:6});
 b.box(1.5,1.3,.06,'#59418c',1.55,1.25,-2.4,{r:.03});
 const cols=['#ff6b6b','#ffd257','#6be38f','#62c8ff','#ff9df0','#ffffff'];const bulbs=[];
 for(let i=0;i<6;i++){const m=new T.Mesh(new T.SphereGeometry(.13,14,10),new T.MeshBasicMaterial({color:cols[i]}));put(r,m,1.08+(i%3)*.47,1.6+(i/3|0)*.55,-2.3);bulbs.push(m)}
 b.box(.6,.75,.35,WOOD,2.2,.0,-1.9).cyl(.03,.03,.5,INK,2.2,.75,-1.9);const shade=put(r,new T.Mesh(new T.CylinderGeometry(.16,.3,.34,20,1,true),new T.MeshBasicMaterial({color:'#ffe08a',side:2})),2.2,1.35,-1.9);
 const sw=new Batch().box(.5,.7,.1,WHITE,0,0,0,{r:.05}).mesh(r.mat);put(r,sw,.42,1.2,-2.38);const tg=put(r,new Batch().box(.2,.32,.14,ORANGE,0,-.16,0,{r:.04}).mesh(r.mat),.42,1.62,-2.32);
 const glowS=hideSock('lab',r,[2.35,.32,-.6],'#b8ff5a','#33d17a','The Glow One','Only visible when the lights are off. Like most of our documentation.',1,1);
 hot(r,'Flip the light switch',[.42,1.1,-2.3,.6,.9,.3],()=>{r.on=r.on?0:1;tg.position.y=r.on?1.62:1.48;beep(r.on?900:300,.06,'square');bulbs.forEach((m,i)=>m.material.color.set(r.on?cols[i]:'#3a2c5c'));shade.material.color.set(r.on?'#ffe08a':'#5b4a5e');glowS.dark(!r.on);say(tg,r.on?'Lights on. Porter has logged a “sunrise”.':'Lights off. Porter has requested a backup of the dark.','Light switch')});
 let li=0;hot(r,'Tap the smart lamp',[2.2,.7,-1.9,.7,1,.6],()=>{const c=['#ff8a5c','#8affc9','#a9b4ff','#ffe08a'][li++%4];shade.material.color.set(c);beep(500+li%4*120,.2,'sine');say(shade,'Lamp color changed. Change request #'+(8800+li)+' approved retroactively.','Smart lamp')});
 // vacuum
 const v=new Batch().cyl(.27,.29,.11,INK,0,.02,0,{n:28}).cyl(.22,.22,.02,'#5b6378',0,.13,0).sph(.045,'#62ffb0',0,.15,.1).mesh(r.mat);put(r,v,0,.02,-.3);let va=1,vr=1;
 big.push((t,dt)=>{v.position.x+=Math.sin(va)*dt*.55;v.position.z+=Math.cos(va)*dt*.55;if(Math.abs(v.position.x)>1.75||v.position.z>.15||v.position.z<-1){v.position.x=clamp(v.position.x,-1.75,1.75);v.position.z=clamp(v.position.z,-1,.15);va+=2.3}vr+=ang(vr,va)*Math.min(1,dt*5);v.rotation.y=vr});
 hot(r,'Talk to the robot vacuum',[0,0,0,.7,.35,.7],()=>{va+=2;say(v,pick(['I have mapped this room 900 times. It is still this room.','I ate a cable. I am the cable now.','Please stop calling it “roaming”. I have a route.']),'Vacuum')},{parent:v});
}
let votes=[];
{const r=R.council,b=r.b;
 b.cyl(1.25,1.25,.1,'#6b3d24',0,.72,-.95,{n:40,sz:.62}).cyl(.35,.5,.72,'#57301b',0,0,-.95).cyl(.22,.22,.02,'#ffd257',0,.82,-.95);
 for(let i=0;i<4;i++)b.box(.1,2.9,.08,'#c9475f',-2.4+i*1.6,0,-2.4,{r:.02});
 [['#57d38c',-1.45,-1.5],['#ff9a4d',-.52,-1.95],['#6fb1ff',.52,-1.95],['#b98cff',1.45,-1.5]].forEach(([c,x,z],i)=>{b.box(.8,1.35,.12,'#57301b',x,0,z-.42,{r:.06}).cyl(.3,.34,.42,'#57301b',x,0,z);const g=pal(c,r.glow);put(r,g,x,.42,z,-x*.3);const pd=sign([['?',.3]],.4,.4,{glow:r.glow,bg:WHITE});put(r,pd,x+(x<0?-.36:.36),1.35,z+.25);pd.visible=false;votes.push({g,pd,p:i*1.7});sg.push(pd)});
 b.cyl(.05,.05,1.5,WOOD,-2.35,0,.0).cyl(.05,.05,1.5,WOOD,-1.45,0,.0).box(1.1,.1,.12,WOOD,-1.9,1.48,.0);const gong=put(r,new Batch().cyl(.4,.4,.06,'#ffc83d',0,-.03,0,{rx:Math.PI/2,n:32}).sph(.1,'#e39b1b',0,0,.03,{sz:.5}).mesh(r.mat),-1.9,.95,.02);
 wallSign(r,[['Motion 1,204',.15],['Define “motion”',.22,ORANGE]],1.7,.62,0,2.6,-2.36);
 const M=[['Lunch: sandwiches or a sandwich framework?',['YES','NO','v2','ADD']],['Should we shorten these meetings?',['NO','NO','LATER','NO']],['Is a sock a garment or a platform?',['BOTH','API','NO','SOCK']],['Approve the minutes from the last minute?',['YES','NO','YES','HUH']]];let mi=0;
 hot(r,'Hit the gong',[-1.9,.4,0,1.1,1.2,.4],()=>{const m=M[mi++%M.length];shake(gong);beep(140,1.4,'sine');mess(8);say(gong,m[0],'Gong');votes.forEach((v,i)=>{v.pd.lines=[[m[1][i],.3]];v.pd.redraw();v.pd.visible=true;v.up=5+i*.2})});
 hot(r,'Ask the council',[0,.9,-1.6,3.4,1,1],()=>say([0,1.9,-1.4,r],pick(['We are unanimous that we are not.','Three of us agree. The fourth has formatted a rebuttal.','It depends. We have a slide on what it depends on.']),'The Council'));
}
{const r=R.shop,b=r.b;
 // arcade cabinet
 b.box(.85,1.9,.7,'#3b2f8f',-2.1,0,-2,{r:.06}).box(.7,.55,.04,'#111a3f',-2.1,1.0,-1.66,{r:.01}).box(.85,.3,.8,'#ff4fa0',-2.1,1.65,-1.95).box(.8,.08,.35,'#ffd257',-2.1,.86,-1.52,{rx:.25}).sph(.05,'#ff3b3b',-2.25,1.0,-1.5).sph(.035,WHITE,-2,.97,-1.45).sph(.035,'#62ffb0',-1.88,.97,-1.45);
 const scr=sign([['100%',.18,'#6bff9b'],['someday',.11,'#ffd257']],.62,.47,{glow:new T.Color(.8,.8,.8),bg:'#111a3f'});sg.push(scr);put(r,scr,-2.1,1.27,-1.632);
 table(b,-.35,-1.8,1.9,.85,.85,WOOD);b.box(.5,.12,.2,'#e23b2e',-.8,.85,-1.7,{ry:.4}).cyl(.03,.03,.45,INK,-.3,.88,-1.7,{rz:1.4,n:8}).box(.16,.12,.26,'#8b95a5',-.12,.86,-1.75);monitor(b,.25,.85,-1.95,'#ffe08a');
 // little barn diorama
 b.cyl(.85,.85,.12,'#5ebd55',1.75,.55,-1.6,{n:30}).cyl(.7,.8,.55,WOOD,1.75,0,-1.6);b.box(.6,.45,.5,'#d43f33',1.7,.67,-1.75,{r:.02}).box(.2,.28,.03,WHITE,1.7,.67,-1.49,{r:.01}).box(.42,.05,.58,WHITE,1.53,1.2,-1.75,{rz:.7,r:.01}).box(.42,.05,.58,WHITE,1.87,1.2,-1.75,{rz:-.7,r:.01});
 for(let i=0;i<7;i++)b.box(.04,.18,.04,WHITE,1.75+Math.sin(i*.42-1.25)*.76,.67,-1.6+Math.cos(i*.42-1.25)*.76,{r:.01});
 const an=[];for(const[x,z,c]of[[1.35,-1.25,'#ffffff'],[1.95,-1.1,'#f6b8c2'],[2.3,-1.45,'#ffd257']]){const m=new Batch().sph(.11,c,0,.13,0,{sx:1.25}).sph(.07,c,.13,.22,0).sph(.014,INK,.17,.25,.055).cyl(.015,.015,.1,INK,.06,0,.03,{n:5}).cyl(.015,.015,.1,INK,-.06,0,-.03,{n:5}).mesh(r.mat);put(r,m,x,.67,z);an.push(m)}
 let hop=0;big.push((t,dt)=>{hop=Math.max(0,hop-dt);an.forEach((m,i)=>{m.position.y=.67+(hop?Math.abs(Math.sin(t*9+i))*.3:0);m.rotation.y=Math.sin(t*.7+i*2)*.9})});
 wallSign(r,[['Definition of done',.16],['☐ Works  ☐ Tested',.13],['☐ Stopped adding things',.13]],1.9,.75,.0,2.3,-2.36);
 b.box(.4,.5,.4,'#c98a55',.9,0,-.2,{ry:.3,r:.02});chair(b,-.3,-.75,'#62c8ff');
 hot(r,'Play the arcade cabinet',[-2.1,.0,-1.8,.9,1.95,.9],()=>{[440,554,659,880].forEach((f,i)=>setTimeout(()=>beep(f,.1,'square'),i*90));say(scr,pick(['High score: 9,999. Set by the cabinet.','You lost. The cabinet has updated its résumé.','New quest: finish one project before starting another. Difficulty: impossible.']),'Arcade')});
 hot(r,'Check on the farm rescue',[1.75,.6,-1.5,1.6,.8,1.2],()=>{hop=3;beep(620,.12);say([1.75,1.5,-1.3,r],pick(['Every animal here has been rescued. The pig has been promoted.','The cow has asked for a one-on-one.','They unionized. Honestly, good terms.']),'Farm')});
}
{const r=R.trace,b=r.b;
 table(b,1,-1.75,1.9,.8,.85,WHITE);monitor(b,1.3,.85,-1.95,'#ffc1dc');plant(b,.4,.85,-1.8,.6);chair(b,1.1,-.85,'#ff6fa8');
 b.box(.9,.7,.8,'#cf9a62',-2,0,-1.9,{r:.02}).box(.75,.6,.7,'#dba96f',-1.95,.7,-1.9,{r:.02,ry:.2}).box(.92,.08,.2,'#f4e2c0',-2,.3,-1.52,{r:.005}).box(.8,.6,.7,'#cf9a62',-1.05,0,-2,{r:.02,ry:-.15});
 const bx=put(r,new Batch().box(.8,.55,.7,'#dba96f',0,0,0,{r:.02}).box(.82,.05,.38,'#f4e2c0',0,.52,.32,{rx:.7,r:.01}).box(.82,.05,.38,'#f4e2c0',0,.52,-.32,{rx:-.7,r:.01}).mesh(r.mat),-1.6,0,-.75,.2);
 wallSign(r,[['Starting soon',.27,ORANGE],['(since October)',.13]],1.9,.62,1,2.45,-2.36);
 const bl=put(r,new Batch().sph(.27,'#ff5b8d',0,0,0,{sy:1.2}).cone(.06,.08,'#ff5b8d',0,-.38,0).tube([[0,-.36,0],[.05,-.8,0],[-.04,-1.2,0]],.008,INK).mesh(r.mat),2.3,2.2,-1.4);big.push(t=>{bl.position.y=2.2+Math.sin(t*1.3)*.06;bl.rotation.z=Math.sin(t)*.08});
 const bs=hideSock('trace',r,[-1.6,.85,-.7],'#ffffff','#ff5b8d','The Orientation One','Page 1 of the welcome packet. There is no page 2.',1);
 let o=0;resets.push(()=>{o=0});hot(r,'Open a moving box',[-1.6,0,-.75,.9,.75,.8],()=>{o++;shake(bx);if(o===1)bs.show();say(bx,o===1?'Inside: a welcome packet. It is a sock.':'Now it is just a box. It is adjusting well.','Moving box')});
 hot(r,'Bump the balloon',[2.3,1.8,-1.4,.6,.8,.6],()=>{shake(bl);beep(1000,.05,'square');say(bl,'“Congrats on your first day!” It has been congratulating her for months.','Balloon')});
}
let gold,curtain;
{const r=R.ceo,b=r.b;
 b.box(2.3,.85,.9,'#6b3d24',.2,0,-1.55,{r:.07}).box(2.5,.1,1.05,'#8b5230',.2,.85,-1.55).box(.7,.4,.03,'#ffd257',.2,.25,-1.09,{r:.01});
 b.box(.8,1.3,.16,ORANGE,.2,.45,-2.15,{r:.08});monitor(b,-.5,.95,-1.7,'#9fffe0');
 for(const[x,z,k]of[[-2.2,-1.9,1.5],[-1.5,-2.05,1.1],[2.25,-1.95,1.6]])plant(b,x,0,z,k);
 const stp=put(r,new Batch().cyl(.09,.13,.14,'#6b3d24',0,0,0).sph(.08,'#e23b2e',0,.22,0).mesh(r.mat),.85,.95,-1.35);
 wallSign(r,[['Final approval',.24,WHITE],['of final approvals',.15,WHITE]],1.9,.62,.2,2.55,-2.36,{bg:INK,frame:'#ffd257'});
 b.cyl(.36,.42,.6,WHITE,1.75,0,-.55).cyl(.4,.4,.06,'#ffd257',1.75,.6,-.55);gold=sock('#ffcf3f','#ff9d1c',new T.Color(.45,.4,.3));gold.scale.setScalar(.8);put(r,gold,1.7,1.2,-.55);big.push((t,dt)=>{gold.rotation.y+=dt*1.2});
 hot(r,'Take the golden sock',[1.75,.6,-.55,.9,1.3,.8],()=>{cert()});
 hot(r,'Use the approval stamp',[.85,.95,-1.35,.5,.5,.5],()=>{stp.position.y=1.2;setTimeout(()=>stp.position.y=.95,160);beep(110,.1,'square');mess(-10);say(stp,pick(['APPROVED. We will find out what later.','APPROVED. The plants had concerns.','APPROVED. Budget: $0. Ambition: unlimited.']),'Stamp')});
 curtain=new T.Group();r.g.add(curtain);const cb=new Batch();for(let i=0;i<19;i++)cb.cyl(.155,.155,3.05,i%19<0?ORANGE:CREAM,-2.7+i*.3,0,2.45,{n:10});for(const y of[2.25,1.75])cb.box(5.72,.26,.36,ORANGE,0,y,2.45,{r:.1});curtain.add(cb.mesh(r.mat));
 const cs=sign([['Locked',.38,WHITE],['Return 10 missing socks',.17,WHITE],['to see the CEO',.17,WHITE]],2.5,1.05,{glow:r.glow,bg:INK});sg.push(cs);cs.position.set(0,1.0,2.66);curtain.add(cs);
}
{const r=R.roof,b=r.b;
 b.box(12.7,.04,5,'#8fd06a',0,0,0,{r:.01}).box(12.3,.05,1.4,'#f0d9ac',0,.01,1.25,{r:.01});
 const tree=(x,z,k)=>{b.cyl(.55*k,.45*k,.5*k,WOOD,x,0,z).cyl(.07*k,.1*k,1.1*k,'#7a4a2a',x,.4*k,z);for(const[a,y,q]of[[0,1.75,.5],[1,1.5,.4],[2.4,1.55,.42],[4,1.45,.4],[5.2,1.6,.38]])b.sph(q*k,a%2?'#3f9d4b':'#54b75c',x+Math.sin(a)*.36*k*(a?1:0),y*k,z+Math.cos(a)*.3*k*(a?1:0));for(let i=0;i<5;i++)b.sph(.09*k,'#2d6a34',x+Math.sin(i*1.4)*.62*k,(1.25+.08*(i%3))*k,z+.25+Math.cos(i*1.4)*.35*k,{sy:1.4})};
 tree(4.9,-1.4,1.05);tree(3.2,-1.7,.9);
 // billboard
 b.box(4.3,1.9,.16,CREAM,-4.2,1.1,-1.7,{r:.08}).box(4.5,.14,.24,ORANGE,-4.2,3,-1.7).box(4.5,.14,.24,ORANGE,-4.2,1,-1.7);for(const x of[-5.8,-2.6])b.cyl(.08,.08,1.1,INK,x,0,-1.7);
 const lt=new T.TextureLoader().load('logo-big.webp');lt.colorSpace=T.SRGBColorSpace;lt.anisotropy=8;const lg=new T.Mesh(new T.PlaneGeometry(4.1,4.1*.32),clay(new T.Color(.25,.25,.25),{vertexColors:false,map:lt,transparent:true}));lg.position.set(-4.2,2.07,-1.6);r.g.add(lg);new T.ImageLoader().load('logo-big.webp',i=>{const h=Math.min(1.65,4.1*i.height/i.width),w=h*i.width/i.height;lg.scale.set(w/4.1,h/(4.1*.32),1)});
 // telescope + bench
 b.cyl(.03,.03,.9,INK,5.9,0,.2,{rz:.2,n:8}).cyl(.03,.03,.9,INK,5.6,0,.2,{rz:-.2,n:8}).cyl(.12,.09,.8,'#3459c9',5.75,.75,.2,{rz:-1.1});
 b.box(1.5,.1,.45,WOOD,-4.7,.42,.1).box(1.5,.5,.08,WOOD,-4.7,.55,-.15).box(.1,.42,.4,INK,-5.3,0,.1).box(.1,.42,.4,INK,-4.1,0,.1);
 hot(r,'Look through the telescope',[5.75,.2,.2,.9,1.1,.7],()=>say([5.75,1.5,.2,r],pick(['You can see the parking lot. It can see you.','Focus acquired: another, smaller telescope.','On a clear day you can see next quarter.']),'Telescope'));
 hot(r,'Check the billboard',[-4.2,1.1,-1.6,4.3,1.9,.3],()=>say([-4.2,3.1,-1.5,r],'Our billboard faces inward, so staff know where they work.','Billboard'));
 hideSock('roof',r,[5.25,1.42,-.85],'#6ed46c','#2d6a34','The Ripe One','Hung in the avocado tree. Usable for one afternoon only.');
}
{const r=R.yard,b=r.b;
 b.cyl(11.4,11.4,.5,'#7ccf5b',0,-.5,1,{n:72}).cyl(11.4,11,.7,'#b9743f',0,-1.2,1,{n:72}).cyl(11.65,11.65,.16,CREAM,0,-.72,1,{n:72});
 for(let i=0;i<6;i++)b.cyl(.55,.55,.05,'#f0d9ac',-3.7+Math.sin(i*.7)*.35,0,4.4+i*.95,{n:18});
 const tree=(x,z,k,c='#46ab54')=>{b.cyl(.13*k,.17*k,1*k,'#8a5630',x,0,z).sph(.8*k,c,x,1.6*k,z).sph(.55*k,'#62c566',x-.4*k,2.05*k,z+.2).sph(.5*k,c,x+.45*k,2*k,z+.1)};
 tree(-9,1.6,1.2);tree(-8.6,5,.95,'#3f9d63');tree(8.8,-.6,1.3);tree(9.3,3.6,.9,'#3f9d63');tree(6.8,8.0,.7);tree(-6.6,8.0,.75);
 for(let i=0;i<26;i++){const a=i*2.39,d=7.6+(i*37%30)/10;const x=Math.sin(a)*d,z=1+Math.cos(a)*d;if(z<3.4&&Math.abs(x)<7.4)continue;b.sph(.1,['#ff8fb5','#ffd257',WHITE,ORANGE][i%4],x,.17,z,{n:8,m:6}).cyl(.02,.02,.16,'#3f9d4b',x,0,z,{n:5})}
 // car with sock stripes
 const car=new Batch().box(2.1,.5,1.1,ORANGE,0,.28,0,{r:.2}).box(1.2,.5,.95,CREAM,-.1,.7,0,{r:.18}).box(.9,.3,.98,'#8fdcf2',-.1,.8,0,{r:.08}).box(.16,.52,1.12,CREAM,.62,.28,0,{r:.06}).box(.16,.52,1.12,CREAM,.36,.28,0,{r:.06});for(const x of[-.65,.65])for(const z of[-.5,.5])car.cyl(.25,.25,.16,INK,x,.17,z,{rx:Math.PI/2}).cyl(.11,.11,.18,WHITE,x,.16,z,{rx:Math.PI/2});for(const z of[-.35,.35])car.sph(.09,'#fff2a8',1.03,.55,z);const cm=put(r,car.mesh(outMat),3.6,0,5.2,-.25);
 b.box(3.2,.03,2.1,'#a8adb8',3.6,0,5.2,{ry:-.25,r:.01});
 b.cyl(.06,.06,.85,WOOD,-5.9,0,5.2);const mb=put(r,new Batch().box(.45,.36,.7,'#3459c9',0,0,0,{r:.12}).box(.04,.26,.08,ORANGE,.25,.15,.1,{r:.01}).mesh(outMat),-5.9,.85,5.2);
 for(const x of[-7.2,7.4])b.cyl(.05,.07,2.1,INK,x,0,7);for(const x of[-7.2,7.4]){const m=new T.Mesh(new T.SphereGeometry(.22,16,12),new T.MeshBasicMaterial({color:'#fff0b8'}));put(r,m,x,2.25,7)}
 wallSign(r,[['Visitor parking',.2,WHITE],['Visitors: 1',.15,WHITE]],1.3,.55,5.75,1.05,4.6,{bg:'#3459c9',frame:0});b.cyl(.04,.04,.8,INK,5.75,0,4.56);
 const ms=hideSock('mail',r,[-5.55,1.35,5.5],'#62c8ff','#3459c9','The Express One','Postage due since the building opened.',1);
 hot(r,'Check the mailbox',[-5.9,.8,5.2,.7,.6,.9],()=>{shake(mb);ms.show();say(mb,'One sock. No return address. Handwriting: paw-like.','Mailbox')});
 hot(r,'Honk the car',[3.6,0,5.2,2.2,1.2,1.3],()=>{shake(cm);beep(392,.18,'square');setTimeout(()=>beep(392,.3,'square'),230);mess(3);say(cm,pick(['Honk. (Meeting accepted.)','The company car. Range: this parking space.']),'Company car')});
 hideSock('tree',r,[7.7,.42,5.3],'#ffd257','#8a5bd1','The Outdoor One','Went out for air. Was promoted to regional sock.');
}
hideSock('lobby',R.lobby,[2.35,.95,1.65],'#ff5b4d','#ffffff','The Reception One','Has been waiting to be seen since Monday.');
hideSock('server',R.server,[-2.1,2.62,-1.55],'#8a5bd1','#ffd257','The Hosted One','99.9% cotton. The rest is scheduled maintenance.');
hideSock('council',R.council,[.75,.36,-.25],'#2fae9e','#ffffff','The Tabled One','Tabled in the literal sense. Under it.');
hideSock('shop',R.shop,[.9,.82,-.2],'#d43f33','#fff1d6','The Prototype','Version 0.1. The toe ships next quarter.');

/* ---------- hidden socks ---------- */
var socks;function hideSock(id,room,[x,y,z],a,b,name,note,gated,glowing){
  socks=socks||[];const m=sock(a,b,glowing?new T.Color(.9,.9,.9):room.glow);m.scale.setScalar(.46);m.position.set(x,y,z);m.rotation.set(0,.3,.25);room.g.add(m);
  const s={id,room,m,name,note,found:false,open:!gated};
  s.e=hot(room,'Pick up the sock',[x,y-.36,z,.6,.7,.6],()=>grab(s),{noDot:1});
  s.sync=()=>{const v=s.open&&!s.found;m.visible=v;s.e.off=!v};s.show=()=>{s.open=true;s.sync()};s.dark=v=>{s.open=v;s.sync()};s.sync();resets.push(()=>{s.found=false;s.open=glowing?!R.lab.on:!gated;s.sync()});socks.push(s);return s}
function saveS(){try{localStorage.setItem('bigsox-hq-socks',JSON.stringify(socks.filter(s=>s.found).map(s=>s.id)))}catch{/* storage can be unavailable */}}
function count(){return socks.filter(s=>s.found).length}
let open=false,openT=0;
function restart(){if(!R.lab.on)R.lab.hot.find(e=>e.label==='Flip the light switch').fn();for(const f of resets)f();saveS();open=false;openT=0;$('count').textContent='0/10';if($('cert').open)$('cert').close();if($('again').open)$('again').close();go('all');news('The socks have gone missing again. Nobody is surprised. Tap any room to start looking.')}
function grab(s){s.found=true;const p=wpos(s.m);s.sync();saveS();burst(p);[660,880,1100].forEach((f,i)=>setTimeout(()=>beep(f,.12,'triangle'),i*80));const n=count();$('count').textContent=n+'/10';
  say([p.x,p.y+.4,p.z],s.note,s.name+' ('+n+' of 10)',5);
  if(n===10){open=true;setTimeout(()=>{news('All ten socks recovered. The CEO suite is now open. Please act normal.');if(at.id!=='ceo')go('ceo')},3200)}}

/* ---------- finish static meshes ---------- */
for(const r of ROOMS)r.g.add(r.b.mesh(r.mat));
world.add(shell.mesh(outMat));const paneMat=clay(paneG,{roughness:.3}),paneM=panes.mesh(paneMat);paneM.castShadow=false;world.add(paneM);
const cloudM=new T.MeshStandardMaterial({color:'#fff',roughness:1,emissive:'#fff',emissiveIntensity:.25}),clouds=[];
for(const[x,y,z,k]of[[-10,15,-6,1.2],[10.5,11,-7,1.5],[-12,6.500,-6,1],[8,18.5,-8,.9]]){const g=new T.Group();for(const[a,b,q]of[[0,0,1],[1,-.15,.75],[-1,-.2,.7],[.4,.45,.7]]){const m=new T.Mesh(new T.SphereGeometry(q,18,12),cloudM);m.position.set(a,b,0);m.scale.y=.75;g.add(m)}g.position.set(x,y,z);g.scale.setScalar(k);scene.add(g);clouds.push([g,x])}

/* ---------- lift ---------- */
const lift={y:F(0),v:0,goal:0,user:null,at(l){return this.goal===l&&this.v===0&&this.y===F(l)},step(dt){const d=F(this.goal)-this.y,A=5,want=Math.sign(d)*Math.min(3.6,Math.sqrt(2*A*Math.abs(d)));this.v+=clamp(want-this.v,-A*1.6*dt,A*1.6*dt);if(Math.abs(d)<.012||Math.abs(this.v*dt)>Math.abs(d)&&Math.abs(d)<.12){this.y=F(this.goal);this.v=0}else this.y+=this.v*dt}};
const liftGlow=new T.Color(.3,.27,.2);const cab=new Batch().box(1.55,.1,1.5,ORANGE,0,-.08,0,{r:.03}).box(1.55,.12,1.5,ORANGE,0,2.35,0,{r:.04}).box(1.5,2.35,.08,'#ffe3a3',0,.02,-.68,{r:.02}).box(.07,2.35,.07,ORANGE,-.7,0,.68,{r:.02}).box(.07,2.35,.07,ORANGE,.7,0,.68,{r:.02}).sph(.12,'#fff',0,2.3,0).mesh(clay(liftGlow));cab.position.z=.88;world.add(cab);

/* ---------- actors ---------- */
const pt=new T.TextureLoader().load('patch.png');pt.colorSpace=T.SRGBColorSpace;
const actors=[],blobG=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),blobM=new T.MeshBasicMaterial({map:(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d'),g=x.createRadialGradient(32,32,2,32,32,32);g.addColorStop(0,'rgba(40,15,45,.55)');g.addColorStop(.55,'rgba(40,15,45,.25)');g.addColorStop(1,'rgba(40,15,45,0)');x.fillStyle=g;x.fillRect(0,0,64,64);return new T.CanvasTexture(c)})(),transparent:true,depthWrite:false});
const hop=(a,v=2.1)=>{if(a.hy<=0)a.hv=v};
function actor(o){const g=new T.Color().copy(glowDay),m=o.make(g);const a={...o,...m,glow:g,x:R[o.at].cx+rnd(-1.5,1.5),z:rnd(.7,1.7),y:F(R[o.at].l),room:R[o.at],face:0,dir:0,ph:Math.random()*6,v:0,mw:0,hy:0,hv:0,sq:0,sv:0,ar:0,al:0,sit:0,idle:0,look:0,blink:rnd(1,4),wave:0,sp:o.sp||1,li:0};world.add(a.g);
  const e=hot(a.room,o.label,[0,0,0,o.dog?.95:1.05,a.h+(o.dog?.15:.1),o.dog?1.2:.9],()=>{o.tap(a)},{parent:a.g,noDot:1});e.actor=a;const i=a.room.hot.indexOf(e);a.room.hot.splice(i,1);a.e=e;a.blob=new T.Mesh(blobG,blobM);a.blob.renderOrder=2;world.add(a.blob);actors.push(a);return a}
const speak=(a,ls)=>{a.wave=1.9;hop(a);beep(a.pitch,.08,'triangle');setTimeout(()=>beep(a.pitch*1.25,.08,'triangle'),90);say(a,ls[a.li++%ls.length],a.name)};
actor({name:'Otto',label:'Talk to Otto',at:'server',pitch:240,make:g=>plush('otto',g),tap:a=>speak(a,alarmT>0?['This is fine. I have a document for this.']:['The servers are healthy. I have nothing to report. Best day of my life.','I turned it off and on again. Then I turned myself off and on again.','I don’t have hobbies. I have scheduled maintenance.','If you hear a beep, that’s normal. If you hear no beep, run.','I alphabetized the outages.'])});
actor({name:'Porter',label:'Talk to Porter',at:'lab',pitch:320,make:g=>plush('porter',g),tap:a=>speak(a,['I backed up the lamp. Then I backed up the backup. The lamp is fine.','I can turn on that light. Please complete these four approvals.','I measured twice. The second measurement had concerns.','The vacuum and I are in mediation.','Rollback plan: we simply go back to candles.'])});
actor({name:'Trace',label:'Talk to Trace',at:'trace',pitch:420,make:g=>plush('trace',g),tap:a=>speak(a,['I don’t work here yet. I’m just emotionally invested.','Zero incidents on my watch. I don’t have a watch yet.','My badge photo was approved. My badge was not.','I’ve observed nothing, but very attentively.','Orientation is going well. I’m facing this way.'])});
actor({name:'Socket',label:'Talk to Socket',at:'lobby',roam:1,sp:1.25,pitch:380,make:g=>socket(g,pt),tap:a=>speak(a,['Chief Sock Officer. Yes, it’s a real title. No, I won’t be taking questions.','I’m the left one. We don’t talk about the right one.','Let’s circle back. I’m a tube, it’s all I can do.','I’ve prioritized the backlog. Everything is first.','I ran an audit. It ran back.'])});
const DL=['Good dog. Performance review: exceeds expectations.','Tail velocity is up 40% quarter over quarter.','This dog has approved your request.','The only employee with a 100% satisfaction rating.','Bork. (Please see attached.)'];
DOGS.forEach((d,i)=>actor({name:i?'Head of Snacks':'Head of Security',label:'Pet the '+(i?'orange':'speckled')+' dog',at:i?'break':'council',roam:1,sp:i?1.7:1.3,pitch:i?700:480,dog:1,make:g=>dog(d,g),tap:a=>{hop(a,2.5);a.love=2.4;mess(-8);hearts(a);beep(a.pitch,.07,'sawtooth');setTimeout(()=>beep(a.pitch*.9,.09,'sawtooth'),130);say(a,DL[a.li++%DL.length],a.name)}}));

const busy=()=>party>0||alarmT>0;
// Walk with real acceleration: ease in, slow for turns, ease out before the target
function* walk(a,x,z){for(;;){const dx=x-a.x,dz=z-a.z,d=Math.hypot(dx,dz);if(d<.03){a.v=0;return}
  const dt=yield,top=a.sp*(busy()?2.1:.9),A=busy()?9:3.2;a.dir=Math.atan2(dx,dz);
  const turn=Math.max(.12,Math.cos(ang(a.face,a.dir))),want=Math.min(top*turn,Math.sqrt(2*A*d)+.05);a.v+=clamp(want-a.v,-A*2*dt,A*dt);const s=Math.min(d,a.v*dt);a.x+=dx/d*s;a.z+=dz/d*s}}
function* wait(a,t){while(t>0&&!busy())t-=yield}
// Pick somewhere free to stand, clear of furniture and colleagues
function lane(r,a){let best,bd=-1;for(let i=0;i<7;i++){const p=r.id==='roof'?[rnd(1.7,5),rnd(.8,1.7)]:r.id==='lobby'?[r.cx+rnd(-2.1,1.5),rnd(.6,1.8)]:[r.cx+rnd(-2.05,2.05),rnd(.6,1.8)];
  let d=9;for(const b of actors)if(b!==a&&b.room===r)d=Math.min(d,Math.hypot(b.x-p[0],b.z-p[1]));if(d>1.5)return p;if(d>bd){bd=d;best=p}}return best}
function* ride(a,to){lift.user=a;const s=a.room.s||1;lift.goal=a.room.l;yield* walk(a,s*1.5,.9);while(!lift.at(a.room.l)){a.dir=-s*Math.PI/2;yield}yield* walk(a,0,.9);
  a.dir=0;for(let t=.35;t>0;)t-=yield;a.room=to;a.riding=true;lift.goal=to.l;while(!lift.at(to.l)){a.y=lift.y;yield}a.y=F(to.l);a.riding=false;yield* walk(a,(to.s||1)*1.5,.9);lift.user=null}
const roams=ROOMS.filter(r=>r.id!=='yard');
function* life(a){for(;;){
  if(a.roam&&!lift.user&&!busy()&&Math.random()<.34){let r;do r=pick(roams);while(r===a.room||(r.id==='ceo'&&!open));yield* ride(a,r)}
  yield* walk(a,...lane(a.room,a));if(busy())yield;else{a.dir=rnd(-.5,.5);yield* wait(a,a.dog?rnd(3,8):rnd(1.8,5.5))}}}
// Nobody walks through anybody
function personalSpace(dt){for(let i=0;i<actors.length;i++)for(let j=i+1;j<actors.length;j++){const a=actors[i],b=actors[j];if(a.room!==b.room||a.riding||b.riding)continue;let dx=b.x-a.x,dz=b.z-a.z,d=Math.hypot(dx,dz);const min=a.dog||b.dog?.98:1.08;if(d>=min)continue;if(d<.01){dx=.01;dz=.01;d=.014}
  const p=(min-d)*Math.min(1,dt*5)/d;for(const[q,s]of[[a,-1],[b,1]])if(lift.user!==q){const r=q.room,lo=r.id==='roof'?1.5:r.cx-2.2,hi=r.id==='roof'?5.3:r.cx+(r.id==='lobby'?1.6:2.2);q.x=clamp(q.x+dx*p*s,lo,hi);q.z=clamp(q.z+dz*p*s,.5,1.95)}}}

/* ---------- effects ---------- */
let party=0,alarmT=0,stab=100;
function mess(n){if(party>0)return;stab=clamp(stab-n,0,100);meter();if(stab<=0)allHands()}
function meter(){$('stabt').textContent=party>0?'Stability: discontinued':'Corporate stability '+Math.round(stab)+'%';$('stabb').style.width=stab+'%'}
function alarm(){alarmT=6;for(let i=0;i<5;i++)setTimeout(()=>{beep(520,.3,'square');setTimeout(()=>beep(390,.3,'square'),350)},i*900);news('This is not a drill. We do not own a drill.')}
function allHands(){party=13;meter();news('Stability has reached 0%. This is now an all-hands. Dancing is mandatory and unpaid.');[262,330,392,523,392,523,659,523].forEach((f,i)=>{for(let k=0;k<3;k++)setTimeout(()=>beep(f,.16,'triangle'),i*220+k*1900)});if(at.id!=='all')setTimeout(()=>go('all'),1100)}
const RN=RM?30:130,rainM=new T.MeshBasicMaterial({vertexColors:true}),rain=new T.InstancedMesh(tint(sockGeo(16,8,0),'#ffffff','#b9a9b4').scale(.6,.6,.6),rainM,RN),rd=[];rain.visible=false;rain.frustumCulled=false;scene.add(rain);
{const c=['#ffffff',ORANGE,'#ffd257','#62c8ff','#ff8fb5','#7ddf8f'];for(let i=0;i<RN;i++){rain.setColorAt(i,new T.Color(c[i%6]));rd.push({x:rnd(-9,9),y:rnd(16,34),z:rnd(2.9,8),r:rnd(0,6),v:rnd(3.5,6)})}}
const hearts3=[],hG=(()=>{const s=new T.Shape();s.moveTo(0,-.1);s.bezierCurveTo(-.2,.04,-.1,.17,0,.07);s.bezierCurveTo(.1,.17,.2,.04,0,-.1);return new T.ExtrudeGeometry(s,{depth:.03,bevelEnabled:true,bevelSize:.012,bevelThickness:.012,bevelSegments:2})})(),pop=(g,c,p,v,life)=>{const m=new T.Mesh(g,new T.MeshBasicMaterial({color:c,transparent:true}));m.position.copy(p);scene.add(m);hearts3.push({m,v,t:life,l:life})};
function hearts(a){for(let i=0;i<7;i++)pop(hG,i%2?'#ff4f7b':'#ff8fb5',new T.Vector3(a.x+rnd(-.3,.3),a.y+a.h+rnd(0,.2),a.z+.2),new T.Vector3(rnd(-.3,.3),rnd(.6,1.2),0),1.5)}
const bG=new T.SphereGeometry(.05,8,6);function burst(p){for(let i=0;i<22;i++)pop(bG,pick([ORANGE,'#ffd257','#fff','#62c8ff','#ff8fb5']),p,new T.Vector3().randomDirection().multiplyScalar(rnd(1,2.6)),.9)}
function puff(r,x,y,z){const p=new T.Vector3(x+r.cx,y+r.y,z);for(let i=0;i<9;i++)pop(bG,'#fff',p.clone().add(new T.Vector3(rnd(-.1,.1),rnd(0,.3),0)),new T.Vector3(rnd(-.1,.1),rnd(.3,.8),0),1.6)}
const shk=[];function shake(m){shk.push({m,t:.5,z:m.rotation.z})}
let ac,snd=false;function beep(f,d=.1,type='triangle'){if(!snd||!ac)return;const o=ac.createOscillator(),g=ac.createGain(),t=ac.currentTime;o.type=type;o.frequency.value=f;g.gain.setValueAtTime(type==='square'||type==='sawtooth'?.035:.09,t);g.gain.exponentialRampToValueAtTime(.0008,t+d);o.connect(g).connect(ac.destination);o.start(t);o.stop(t+d)}

/* ---------- speech ---------- */
const v3=new T.Vector3();const wpos=m=>m.getWorldPosition(new T.Vector3());let bub=null;
function say(where,text,who,t){let f;if(Array.isArray(where)){const r=where[3],p=new T.Vector3(where[0]+(r?r.g.position.x:0),where[1]+(r?r.y:0),where[2]);f=()=>p}else if(where.gen)f=()=>v3.set(where.x,where.y+where.h+.12,where.z);else{const p=wpos(where);p.y+=.45;f=()=>p}
  bub={f,t:t||Math.max(3,text.length*.062)};$('who').textContent=who;$('says').textContent=text;$('bub').hidden=false;$('bub').getAnimations().forEach(x=>{x.cancel();x.play()});bw=$('bub').offsetWidth;bh=$('bub').offsetHeight}
let bw=0,bh=0;
const NEWS=['Reminder: the elevator is for everyone, including the dogs, who booked it.','Lost: one sock. Also lost: nine more socks.','The 3 o’clock meeting about fewer meetings has been extended.','Would the owner of the orange car please admit it.','Parking has been reorganized. There is still one space.','Morale is up. We have asked it to come down.','The quarterly report is late. The quarter has been notified.','Please stop petting the dogs during reviews. They are the reviewers.','Fire drill canceled due to fire concerns.','Somebody has replied all. Stay where you are.'];let ni=0,nt=11;
function news(s){$('newst').textContent=s;nt=13}

/* ---------- camera and navigation ---------- */
const cur={x:0,y:7,z:0,th:.9,el:.5,r:90,oy:0},goal={x:0,y:7,z:0,th:.36,el:.16,r:50,oy:0};let zoom=1,at={id:'all'};
const V=id=>{if(id==='all')return{x:0,y:7.6,z:.6,w:15.6,h:19,th:.3,el:.15};if(id==='yard')return{x:0,y:1.2,z:5,w:15,h:5.5,th:.12,el:.3};if(id==='roof')return{x:0,y:F(4)+1.55,z:0,w:13.4,h:4.6,th:.15,el:.17};const r=R[id];return{x:r.cx,y:r.y+1.42,z:0,w:5.6,h:3.5,th:-r.s*.1,el:.1}};
function frame(){const v=V(at.id),w=W0||innerWidth,h=H0||innerHeight,top=h<480?14:at.id==='all'?100:112,bot=$('low').offsetHeight+8,av=Math.max(180,h-top-bot),tan=Math.tan(cam.fov*Math.PI/360);
  goal.r=Math.max(v.h/2/(tan*av/h),v.w/2/(tan*w/h))*zoom+(at.id==='all'?1.5:2.6);goal.oy=-((top+h-bot)/2-h/2);goal.x=v.x;goal.y=v.y;goal.z=v.z}
function go(id){at=id==='all'?{id}:R[id];zoom=1;const v=V(id);goal.th=v.th;goal.el=v.el;const inR=id!=='all';$('card').hidden=!inR;$('news').hidden=$('dirb').hidden=inR;$('bub').hidden=true;bub=null;
  if(inR){const r=at,locked=id==='ceo'&&!open;$('ct').textContent=r.t;$('cd').textContent=locked?'Closed until all ten missing socks are returned. You have '+count()+'. Security would like a word with whoever has the rest.':r.d;$('cl').textContent=r.link;$('cl').href=r.href.startsWith('/')?'https://bigsoxstudios.com'+r.href:r.href;acts()}
  for(const r of ROOMS)for(const e of r.hot)if(e.dot)e.dot.visible=r===at&&!(id==='ceo'&&!open);
  frame();if(RM)Object.assign(cur,goal);goal.r&&(settle=0);beep(523,.08,'sine')}
function live(){return[...at.hot.filter(e=>!e.off&&!(at.id==='ceo'&&!open)),...actors.filter(a=>a.room===at).map(a=>a.e)]}
function acts(){const h=$('acts');h.textContent='';for(const e of at.hot)if(e.label!=='Pick up the sock'&&!(at.id==='ceo'&&!open)){const b=document.createElement('button');b.textContent=e.label;b.onclick=()=>e.fn();h.append(b)}
  const b=document.createElement('button');b.textContent='Talk to whoever is here';b.onclick=()=>{const a=actors.find(a=>a.room===at);a?a.e.fn():news('')||say([V(at.id).x,V(at.id).y,1],'Nobody is here. Productivity is unaffected.','Room')};h.append(b);
  const c=document.createElement('button');c.textContent='Search this room for a sock';c.onclick=()=>{const s=socks.find(s=>s.room===at&&s.open&&!s.found);s?grab(s):say([V(at.id).x,V(at.id).y,1],'No loose socks. Try touching things first.','Search')};h.append(c)}
const order=['yard','lobby','break','server','lab','council','shop','trace','ceo','roof'],step=d=>go(order[(order.indexOf(at.id)+d+10)%10]);
$('back').onclick=()=>go('all');$('next').onclick=()=>step(1);$('prev').onclick=()=>step(-1);
$('dirb').onclick=()=>$('dir').showModal();
{const p=$('panel');for(const id of['roof','yard','trace','ceo','council','shop','server','lab','lobby','break']){const b=document.createElement('button');b.textContent=R[id].t;b.onclick=()=>{$('dir').close();go(id)};p.append(b)}const x=document.createElement('button');x.className='x';x.textContent='Close doors';x.onclick=()=>$('dir').close();p.append(x)}
for(const d of[$('dir'),$('cert'),$('again')])d.onclick=e=>{if(e.target===d)d.close()};
addEventListener('keydown',e=>{if(document.querySelector('dialog[open]'))return;if(e.key==='Escape')go('all');if(e.key==='ArrowRight')at.id==='all'?go('lobby'):step(1);if(e.key==='ArrowLeft')at.id==='all'?go('roof'):step(-1)});
const HINT={lobby:'Lobby: someone is hiding behind the plant.',break:'Break room: the vending machine responds to violence.',server:'Server room: look on top.',lab:'Smart home lab: try it in the dark.',council:'Council chamber: check under the table.',shop:'Workshop: that box looks finished. It isn’t.',trace:"Trace's office: she hasn't unpacked.",roof:'Rooftop: one avocado is made of cotton.',mail:'Front lawn: you’ve got mail.',tree:'Front lawn: look right, near the trees.'};
$('socks').onclick=()=>{if(count()===10){$('again').showModal();return}const l=socks.filter(s=>!s.found);const s=l.find(s=>s.room===at)||pick(l);const t=HINT[s.id];if(at.id==='all'){news(t)}else{const v=V(at.id);say([v.x,v.y+.3,1.2],t,'Sock hint')}};
$('night').onclick=()=>{const n=document.body.classList.toggle('night');$('night').setAttribute('aria-pressed',n);$('moon').toggleAttribute('hidden',n);$('day').toggleAttribute('hidden',!n);beep(n?300:700,.2,'sine')};
$('sound').onclick=()=>{snd=!snd;if(snd){ac=ac||new(window.AudioContext||window.webkitAudioContext)();ac.resume()}$('son').toggleAttribute('hidden',!snd);$('soff').toggleAttribute('hidden',snd);$('sound').setAttribute('aria-pressed',snd);beep(660,.12)};
function cert(){$('cdate').textContent='Issued '+new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})+' by the Department of Footwear Recovery.';$('copy').textContent='Copy my announcement';$('cert').showModal();burst(wpos(gold))}
$('cert2').onclick=$('again1').onclick=restart;$('again2').onclick=()=>$('again').close();
$('certx').onclick=()=>$('cert').close();
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText('I’m humbled to announce that I am now Honorary Chief Sock Finder at Big Sox Studios. I found 10 of 10 missing socks. I will not be taking questions. https://bigsoxstudios.com/officetour');$('copy').textContent='Copied'}catch{$('copy').textContent='Copying is blocked here'}};

/* pointer: drag to orbit, pinch or wheel to zoom, tap to poke */
const P=new Map();let moved=0,pd=0,fling=0;const cv=$('c');
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);if(!P.size)moved=0;P.set(e.pointerId,[e.clientX,e.clientY]);if(P.size===2){const[a,b]=[...P.values()];pd=Math.hypot(a[0]-b[0],a[1]-b[1]);moved=99}};
cv.onpointermove=e=>{const p=P.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];P.set(e.pointerId,[e.clientX,e.clientY]);moved+=Math.abs(dx)+Math.abs(dy);
  if(P.size===2){const[a,b]=[...P.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);zoom=clamp(zoom*pd/d,.45,1.5);pd=d;frame()}else if(moved>8){fling=-dx*.006;goal.th=clamp(goal.th+fling,-1.15,1.15);goal.el=clamp(goal.el+dy*.004,-.02,.75)}};
cv.onpointerup=e=>{if(!P.delete(e.pointerId)||P.size)return;if(moved<=8)tap(e.clientX,e.clientY);else if(moved<99&&!RM||fling)goal.th=clamp(goal.th+clamp(fling*7,-.35,.35),-1.15,1.15);fling=0};cv.onpointercancel=e=>P.delete(e.pointerId);
cv.addEventListener('wheel',e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(e.deltaY*.0012),.45,1.5);frame()},{passive:false});
const plan=ROOMS.map(r=>{const m=new T.Mesh(boxG);m.visible=false;if(r.in){m.scale.set(W,H,5.2);m.position.set(r.cx,r.y+H/2-.1,0)}else if(r.id==='roof'){m.scale.set(13.4,3.4,5.4);m.position.set(0,r.y+1.7,0)}else{m.scale.set(23,1.4,9);m.position.set(0,.6,7.3)}m.userData.r=r;world.add(m);return m});
function tap(x,y){ray.setFromCamera({x:x/W0*2-1,y:1-y/H0*2},cam);
  if(at.id!=='all'){const h=ray.intersectObjects(live().map(e=>e.m),false).sort((a,b)=>size(a)-size(b))[0];if(h){h.object.userData.e.fn();return}}
  else{const h=ray.intersectObjects(actors.map(a=>a.e.m),false)[0];if(h&&!(h.object.userData.e.actor.room.id==='ceo'&&!open)){const e=h.object.userData.e;go(e.actor.room.id);setTimeout(()=>e.fn(),RM?0:650);return}}
  const p=ray.intersectObjects(plan,false)[0];if(p&&p.object.userData.r!==at)go(p.object.userData.r.id)}
const size=h=>{const s=h.object.scale;return s.x*s.y*s.z+(h.object.userData.e.actor?-.4:0)};

/* ---------- loop ---------- */
const DPR=devicePixelRatio||1;let dpr=Math.min(DPR,2),W0=0,H0=0,time=0,nightK=0;
function fit(){W0=cv.clientWidth||innerWidth;H0=cv.clientHeight||innerHeight;ren.setPixelRatio(dpr);ren.setSize(W0,H0,false);cam.aspect=W0/H0;frame()}
addEventListener('resize',fit);new ResizeObserver(()=>frame()).observe($('low'));
const col=new T.Color(),DAYSUN=new T.Color('#fff0d2'),NIGHTSUN=new T.Color('#8ea6ff'),DAYSKY=new T.Color('#ffffff'),NIGHTSKY=new T.Color('#9aa8ff'),WARM=new T.Color('#ffc774').multiplyScalar(1.1),ledC=['#5dff9b','#5dff9b','#ffd257','#1c3a55'].map(x=>new T.Color(x)),ledR=new T.Color('#ff4433'),camV={x:0,y:0,z:0,th:0,el:0,r:0,oy:0},rainO=new T.Object3D();
// Critically damped spring: starts and stops gently, never overshoots
function spring(k,T0,dt){const w=2/T0,x=w*dt,e=1/(1+x+.48*x*x+.235*x*x*x),d=cur[k]-goal[k],t=(camV[k]+w*d)*dt;camV[k]=(camV[k]-w*t)*e;cur[k]=goal[k]+(d+t)*e}

function lights(dt){const t=time;nightK=ease(nightK,document.body.classList.contains('night')?1:0,3.5,dt);
  hemi.intensity=1.72-1.3*nightK;sun.intensity=2.75-2.38*nightK;sun.color.copy(DAYSUN).lerp(NIGHTSUN,nightK);hemi.color.copy(DAYSKY).lerp(NIGHTSKY,nightK);paneG.copy(WARM).multiplyScalar(nightK);
  ROOMS.forEach((r,i)=>{if(!r.in)return;if(party>0)col.setHSL((t*(RM?.03:.2)+i*.13)%1,.9,.55).multiplyScalar(.5);else if(alarmT>0)col.set('#ff3a2a').multiplyScalar(RM?.35:.25+.35*(.5+.5*Math.sin(t*5)));else if(!r.on)col.setRGB(-.4,-.4,-.3).multiplyScalar(1-nightK*.9);else col.copy(glowDay).lerp(glowNight,nightK);r.glow.lerp(col,1-Math.exp(-7*dt))});
  for(const l of lamps){const on=l.r.on?1:0;l.halo.material.opacity=ease(l.halo.material.opacity,on*(.1+.65*nightK),6,dt);l.bulb.material.color.setRGB(on?1:.3,on?.9:.28,on?.62:.35)}}

function animate(a,dt){const t=time;a.gen.next(dt);if(!a.riding)a.y=F(a.room.l);
  a.glow.lerp(a.riding?liftGlow:a.room.in?a.room.glow:col.setRGB(.05,.05,.05),1-Math.exp(-6*dt));
  const moving=a.v>.05,dance=party>0,wild=busy();a.wave=Math.max(0,a.wave-dt);a.love=Math.max(0,(a.love||0)-dt);
  a.idle=moving||wild?0:a.idle+dt;a.look=ease(a.look,(a.wave>0||a.love>0)&&!moving?1:0,7,dt);
  a.face+=ang(a.face,a.dir)*(1-Math.exp(-(wild?11:6.5)*dt));const toCam=Math.atan2(cam.position.x-a.x,cam.position.z-a.z);
  a.mw=ease(a.mw,clamp(a.v/(a.sp*.9),0,1.35),9,dt);a.ph+=a.v*dt*(a.dog?8.5:6.4);const s=Math.sin(a.ph),w=a.mw;
  // hop with gravity, then a small squash on landing
  if(dance&&a.hy<=0&&!a.riding)a.hv=1.5+.5*Math.sin(a.x*5);if(a.hv||a.hy>0){a.hy+=a.hv*dt;a.hv-=11*dt;if(a.hy<=0){a.sv-=Math.min(3.2,Math.abs(a.hv)*1.2);a.hy=0;a.hv=0}}
  a.sv+=(-190*a.sq-15*a.sv)*dt;a.sq=clamp(a.sq+a.sv*dt,-.22,.16);
  a.blink-=dt;if(a.blink<-.13)a.blink=rnd(1.6,5);a.eyes.scale.y=a.blink<0?Math.max(.08,Math.abs(a.blink+.065)/.065):1;
  a.g.position.set(a.x,a.y+a.hy+(a.room.id==='roof'&&!a.riding?.055:.032),a.z);a.g.rotation.y=a.face+ang(a.face,toCam)*a.look+(dance?Math.sin(t*3+a.z*3)*1.1:0);
  a.blob.position.set(a.x,a.y+(a.room.id==='roof'&&!a.riding?.068:.044),a.z);const bs=1-a.hy*.9;a.blob.rotation.y=a.g.rotation.y;a.blob.scale.set((a.dog?.85:1.25)*bs,1,(a.dog?1.5:1.05)*bs);
  const br=1+a.sq+Math.sin(t*2+a.z)*.007,wd=1/Math.sqrt(br);
  if(a.dog){a.sit=ease(a.sit,a.idle>1.3&&a.hy<=0?1:0,5,dt);const q=a.sit,st=.72*w;
    a.legs[0].rotation.x=s*st-.1*q;a.legs[3].rotation.x=s*st-1.15*q;a.legs[1].rotation.x=-s*st-.1*q;a.legs[2].rotation.x=-s*st-1.15*q;
    a.body.position.y=a.by+Math.abs(Math.cos(a.ph))*.022*w-.055*q;a.body.rotation.x=-.36*q;a.body.rotation.z=s*.03*w;a.body.scale.set(wd,br,wd);
    a.tail.rotation.z=Math.sin(t*(a.love>0?24:8)+a.z)*(a.love>0?.75:.35);a.head.rotation.z=Math.sin(t*3)*.22*a.look+Math.sin(t*.8+a.pitch)*.05;a.head.rotation.x=.3*q+Math.cos(a.ph*2)*.04*w+Math.sin(t*.6+a.pitch)*.05;a.head.rotation.y=Math.sin(t*.45+a.pitch)*.28*q*(1-a.look)}
  else{const st=.6*w,up=dance||alarmT>0,k=1-Math.exp(-11*dt);a.legL.rotation.x=s*st;a.legR.rotation.x=-s*st;a.armL.rotation.x=-s*st*.85;a.armR.rotation.x=s*st*.85;
    a.ar+=((a.wave>0?2.35+Math.sin(t*12)*.32:up?2.5+Math.sin(t*9)*.3:a.az+Math.sin(t*1.7)*.03)-a.ar)*k;a.al+=((up?-2.5-Math.sin(t*9+1)*.3:-a.az-Math.sin(t*1.7)*.03)-a.al)*k;a.armR.rotation.z=a.ar;a.armL.rotation.z=a.al;
    a.body.position.y=(a.by||0)+Math.abs(Math.cos(a.ph))*.035*w;a.body.rotation.z=s*.055*w+Math.sin(t*1.1+a.pitch)*.014;a.body.rotation.x=.06*w;a.body.scale.set(wd,br,wd)}}

function tick(dt){time+=dt;const t=time;
  if(party>0){party-=dt;if(party<=0){stab=100;party=0;meter();rain.visible=false;for(const s of rd)s.y=rnd(16,34);news('Stability restored by renaming the problem.')}}
  alarmT=Math.max(0,alarmT-dt);lights(dt);lift.step(dt);cab.position.y=lift.y;
  for(const a of actors)animate(a,dt);personalSpace(dt);
  for(const f of big)f(t,dt);
  for(const v of votes){v.g.position.y=.42+Math.max(0,Math.sin(t*1.6+v.p))*.03;v.g.rotation.z=Math.sin(t+v.p)*.05+(party>0?Math.sin(t*8+v.p)*.25:0);if(v.up>0){v.up-=dt;const k=Math.min(1,v.up*5,(5.4-v.up)*5);v.pd.scale.setScalar(Math.max(.01,k));if(v.up<=0)v.pd.visible=false}}
  if((ledT-=dt)<0){ledT=.18;for(let i=0;i<14;i++)leds.setColorAt(Math.random()*112|0,alarmT>0?ledR:pick(ledC));leds.instanceColor.needsUpdate=true}
  if(!RM)for(const s of socks)if(s.m.visible)s.m.rotation.z=.25+Math.max(0,Math.sin(t*1.4+s.m.position.x))**8*Math.sin(t*22)*.2;
  for(let i=shk.length;i--;){const s=shk[i];s.t-=dt;s.m.rotation.z=s.z+(s.t>0?Math.sin(s.t*46)*.18*s.t:0);if(s.t<=0)shk.splice(i,1)}
  for(let i=hearts3.length;i--;){const h=hearts3[i];h.t-=dt;h.m.position.addScaledVector(h.v,dt);h.m.material.opacity=Math.max(0,h.t/h.l);h.m.scale.setScalar(Math.min(1,(h.l-h.t)*9));if(h.t<=0){scene.remove(h.m);h.m.material.dispose();hearts3.splice(i,1)}}
  if(openT<1){if(open)openT=Math.min(1,openT+dt*.5);const e=openT*openT*(3-2*openT);curtain.position.y=e*3.05;curtain.scale.y=1-e*.999;curtain.visible=openT<1}
  if(party>0){rain.visible=true;rd.forEach((s,i)=>{s.y-=s.v*dt;if(s.y<.1)s.y=party>3?rnd(16,24):-9;rainO.position.set(s.x,s.y,s.z);rainO.rotation.set(s.r+t*2,s.r,t*1.5+s.r);rainO.updateMatrix();rain.setMatrixAt(i,rainO.matrix)});rain.instanceMatrix.needsUpdate=true}
  for(let i=0;i<clouds.length;i++)clouds[i][0].position.x=clouds[i][1]+Math.sin(t*.12+i*2)*1.4;
  dotM.opacity=.72+.28*Math.sin(t*3);
  if((nt-=dt)<0&&at.id==='all')news(NEWS[ni++%NEWS.length]);
  const drag=P.size>0;for(const k in goal)spring(k,k==='th'||k==='el'?(drag?.12:.42):drag?.2:.5,dt);
  const ce=Math.cos(cur.el);cam.position.set(cur.x+Math.sin(cur.th)*ce*cur.r,cur.y+Math.sin(cur.el)*cur.r,cur.z+Math.cos(cur.th)*ce*cur.r);cam.lookAt(cur.x,cur.y,cur.z);cam.setViewOffset(W0,H0,0,cur.oy,W0,H0);cam.updateMatrixWorld();
  detail();speech(dt)}
// Sharpen shadows and fur where the camera is; thin them out where nobody can tell
let shR=0;function detail(){const close=clamp((52-cur.r)/26,0,1),R0=Math.round(clamp(cur.r*.42,8,15.5)*2)/2,sx=clamp(cur.x,-4,4),sy=R0>14?6.5:cur.y,step=.5;
  sun.target.position.set(Math.round(sx/step)*step,Math.round(sy/step)*step,1);sun.position.copy(sun.target.position).add(SUN);if(R0!==shR){shR=R0;Object.assign(sun.shadow.camera,{left:-R0,right:R0,top:R0,bottom:-R0});sun.shadow.camera.updateProjectionMatrix();sun.shadow.radius=2+26/R0}
  const f=.28+.72*close;for(const m of furs)m.count=m.full*f|0}
function speech(dt){if(!bub)return;bub.t-=dt;if(bub.t<=0){bub=null;$('bub').hidden=true;return}const p=bub.f(),q=p===v3?v3:v3.copy(p);q.project(cam);const sx=(q.x+1)/2*W0,sy=(1-q.y)/2*H0,x=clamp(sx-bw/2,10,W0-bw-10),y=clamp(sy-bh-12,64,H0-bh-20);$('bub').style.transform=`translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;$('bub').style.setProperty('--tip',clamp(sx-x-bw/2,-bw/2+20,bw/2-20).toFixed(1)+'px')}

/* ---------- start ---------- */
try{const f=JSON.parse(localStorage.getItem('bigsox-hq-socks')||'[]');for(const s of socks)if(f.includes(s.id)){s.found=true;s.sync()}if(count()===10)open=true,openT=.99}catch{/* storage can be unavailable */}$('count').textContent=count()+'/10';
for(const a of actors){a.gen=life(a);a.gen.next()}
fit();Object.assign(cur,goal);if(!RM){cur.r*=1.9;cur.th=1.05;cur.el=.42}
// Quality steps down if frames run long, and up once if there is room to spare
let last=0,avg=16,paused=false,n=0,settle=0,tier=0,locked=false;
function quality(raw){avg+=(raw*1000-avg)*.04;settle+=raw;if(settle<2.5)return;
  if(avg>24){settle=0;locked=true;if(dpr>1.5){dpr=Math.max(1.5,dpr-.5);fit()}else if(!tier){tier=1}else if(dpr>1){dpr=1;fit()}else if(tier<2){tier=2;sun.shadow.mapSize.set(1024,1024);sun.shadow.map?.dispose();sun.shadow.map=null}}
  else if(avg<17.4&&!locked&&DPR>dpr&&settle>4){settle=0;locked=true;dpr=Math.min(DPR,2.5);fit()}}
function draw(){ren.shadowMap.needsUpdate=n<3||n%2===0||(!tier&&cur.r<34);n++;ren.render(scene,cam)}
let stp=1/60;function loop(now){requestAnimationFrame(loop);const raw=(now-last)/1000;last=now;if(paused||document.hidden||raw<=0)return;
  stp+=(Math.min(raw,.05)-stp)*.25;tick(stp);draw();if(raw<.4)quality(raw)}
cv.addEventListener('webglcontextlost',e=>{e.preventDefault();paused=true});cv.addEventListener('webglcontextrestored',()=>{paused=false});
document.addEventListener('visibilitychange',()=>{settle=0;if(!document.hidden&&snd)ac?.resume()});
document.fonts?.load('800 40px "Baloo 2"').then(()=>sg.forEach(m=>m.redraw()));
tick(1/60);for(const m of sg)ren.initTexture(m.material.map);
const begin=()=>{draw();$('load').classList.add('done');setTimeout(()=>$('load').remove(),700);requestAnimationFrame(now=>{last=now;loop(now)})};
(ren.compileAsync?ren.compileAsync(scene,cam):Promise.resolve()).then(begin,begin);
window.HQ={tick,clouds,go,say,socks,actors,R,open:()=>open,cur,goal,tap,cam,cert,lift,alarm,allHands,pause:v=>paused=v,render:draw,info:()=>ren.info.render,state:()=>({at:at.id,stab,party,n:count()}),q:()=>({dpr,tier,avg})};
