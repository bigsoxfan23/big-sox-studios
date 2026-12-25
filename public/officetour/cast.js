// The staff. Shapes follow the official Big Sox character art.
import {T,Batch,clay} from './kit.js';
const CREAM='#fbf1df',ORANGE='#ee5a14',INK='#1d1917';
function pivot(x,y,z,mesh){const g=new T.Group();g.position.set(x,y,z);g.add(mesh);return g}
function noShadow(m){m.castShadow=false;return m}

/* ---------- plush employees: Otto, Porter, Trace ---------- */
const PROF=[[0,.22],[.3,.24],[.45,.3],[.525,.42],[.54,.6],[.515,.78],[.46,.97],[.425,1.12],[.425,1.28],[.39,1.44],[.3,1.57],[.16,1.645],[0,1.665]];
const rAt=y=>{for(let i=1;i<PROF.length;i++)if(y<=PROF[i][1]){const[a,b]=PROF[i-1],[c,d]=PROF[i];return a+(c-a)*(y-b)/(d-b)}return 0};
const zAt=(x,y)=>.86*Math.sqrt(Math.max(0,rAt(y)**2-x*x));
export const furs=[];
function fur(n,sample,mat,size=1){
  const g=new T.ConeGeometry(.024*size,.12*size,4,1,true);g.translate(0,.045*size,0);const m=new T.InstancedMesh(g,mat,n),d=new T.Object3D(),up=new T.Vector3(0,1,0),c=new T.Color();
  let i=0,k=0;while(i<n&&k++<n*6){const s=sample();if(!s)continue;const[p,q,tint]=s;q.x+=(Math.random()-.5)*.7;q.y+=(Math.random()-.75)*.8;q.z+=(Math.random()-.5)*.7;q.normalize();
    d.position.copy(p);d.quaternion.setFromUnitVectors(up,q);d.scale.setScalar(.7+Math.random()*.6);d.updateMatrix();m.setMatrixAt(i,d.matrix);const v=.93+Math.random()*.07;m.setColorAt(i,tint?c.set(tint).multiplyScalar(v):c.setRGB(v,v*.965,v*.9));i++}
  m.count=m.full=i;furs.push(m);return m;
}
export function plush(kind,glow){
  const g=new T.Group(),body=new T.Group(),mat=clay(glow),fm=clay(glow,{vertexColors:false,roughness:1});g.add(body);
  const B=new Batch();
  const cr=new T.CatmullRomCurve3(PROF.map(p=>new T.Vector3(p[0],p[1],0))).getPoints(40).map(p=>new T.Vector2(Math.max(0,p.x),p.y));
  B.geo(new T.LatheGeometry(cr,56),CREAM,0,0,0,{sz:.86});
  const ey=1.27,ex=.165,EB=new Batch();
  for(const s of[-1,1]){const z=zAt(ex,ey);EB.sph(.056,INK,s*ex,0,z+.012,{sz:.7,n:24,m:18}).sph(.017,'#ffffff',s*ex-.016,.022,z+.048).sph(.009,'#ffffff',s*ex+.02,-.02,z+.05)}
  const eyes=pivot(0,ey,0,noShadow(EB.mesh(clay(glow,{roughness:.25}))));body.add(eyes);
  B.ring(.055,.0125,INK,0,1.185,zAt(0,1.17)+.012,{arc:Math.PI,rz:Math.PI});
  if(kind==='porter'){
    const f=new T.Shape(),W=.128,H=.1,R=.045,rr=(p,w,h,r)=>{p.moveTo(-w+r,-h);p.lineTo(w-r,-h);p.quadraticCurveTo(w,-h,w,-h+r);p.lineTo(w,h-r);p.quadraticCurveTo(w,h,w-r,h);p.lineTo(-w+r,h);p.quadraticCurveTo(-w,h,-w,h-r);p.lineTo(-w,-h+r);p.quadraticCurveTo(-w,-h,-w+r,-h)};
    rr(f,W+.022,H+.022,R+.02);const h=new T.Path();rr(h,W,H,R);f.holes.push(h);
    for(const s of[-1,1]){B.shape(f,.03,INK,s*.175,ey-.005,zAt(0,ey)+.035,{ry:s*.16});B.box(.03,.035,.42,INK,s*.4,ey+.03,.2,{r:.01,ry:s*.28})}
    B.box(.07,.026,.03,INK,0,ey+.03,zAt(0,ey)+.055,{r:.01});
  }
  if(kind==='trace'){
    for(const s of[-1,1])for(let i=0;i<3;i++)B.box(.01,.05,.01,INK,s*(ex+.03+i*.018),ey+.025-i*.009,zAt(ex,ey)+.03,{r:.004,rz:-s*(.45+i*.3)});
    const HC=['#7b4023','#8f4f2c','#6c361c','#9a5a34'];
    for(let i=0;i<64;i++){const t=.66+(i/63)*(Math.PI*2-1.32),sn=Math.sin(t),cs=Math.cos(t),pts=[[sn*.03,1.695,.1+cs*.05]],w=i*.38;
      const len=.66+.05*Math.sin(i*2.7);
      for(let k=0;k<8;k++){const y=1.63-k*(1.63-len)/7,r=(k<1?.24:k<2?.385:Math.max(rAt(Math.min(y,1.45)),.41)+.05)+(k>2?.028*Math.sin(k*1.9+w):0),tt=t+(k>2?.07*Math.sin(k*1.7+w+1):0);pts.push([Math.sin(tt)*r*1.03,y+(k<1?.03:0),Math.cos(tt)*r*.93])}
      B.tube(pts,.042,HC[i%4],{seg:14,n:5})}
    B.sph(.4,HC[0],0,1.33,-.05,{sz:.9,sy:.93});
  }
  body.add(B.mesh(mat));
  body.add(noShadow(fur(kind==='trace'?2000:3200,()=>{const y=.28+Math.random()*1.37,a=Math.random()*7,r=rAt(y);if(Math.random()>r/.54)return;const x=Math.sin(a)*r,z=Math.cos(a)*r*.86;
    if(z>0&&y>1.13&&y<1.37&&Math.abs(x)<.24)return;if(kind==='trace'&&y>1.05&&(z<.12||y>1.5))return;
    return[new T.Vector3(x,y,z),new T.Vector3(Math.sin(a),(y-.9)*.9,Math.cos(a))]},fm,.56)));
  const arm=s=>{const A=new Batch().sph(.135,CREAM,0,-.2,0,{sy:1.95,sx:.95}).mesh(mat);A.add(noShadow(fur(420,()=>{const v=new T.Vector3().randomDirection();return[new T.Vector3(v.x*.13,-.2+v.y*.26,v.z*.135),v.clone()]},fm,.5)));const p=pivot(s*.47,1.02,.04,A);p.rotation.z=s*.32;body.add(p);return p};
  const leg=s=>{const L=new Batch().cyl(.145,.16,.2,ORANGE,0,-.16,0).ring(.148,.026,ORANGE,0,.03,0,{rx:Math.PI/2}).sph(.17,ORANGE,0,-.2,.06,{sy:.68,sz:1.28,sx:1.05}).mesh(mat);const p=pivot(s*.225,.32,0,L);g.add(p);return p};
  return{g,body,eyes,armL:arm(-1),armR:arm(1),legL:leg(-1),legR:leg(1),h:1.7,az:.46};
}

/* ---------- Socket ---------- */
export function socket(glow,patchTex){
  const g=new T.Group(),body=new T.Group(),mat=clay(glow);g.add(body);body.position.y=.55;
  const ribs=pts=>{const G=new T.LatheGeometry(pts.map(p=>new T.Vector2(...p)),144),p=G.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i),z=p.getZ(i),a=Math.atan2(x,z),k=1+.022*Math.cos(a*36),y=p.getY(i);p.setXYZ(i,x*k+(y-.6)*(y-.6)*-.05,y,z*k*.9)}G.computeVertexNormals();return G};
  const B=new Batch(),cr=[];for(let i=0;i<=14;i++){const t=i/14;cr.push([t<.42?.31*Math.sqrt(1-((.42-t)/.42)**2)+.002:.31+.03*(t-.42),t*.98])}
  B.geo(ribs(cr),CREAM);
  const band=(y0,y1,c,r=.352)=>B.geo(ribs([[r-.02,y0],[r,y0+.012],[r+.004,(y0+y1)/2],[r,y1-.012],[r-.02,y1]]),c);
  band(.93,1.0,CREAM);band(.99,1.07,ORANGE);band(1.06,1.14,CREAM);band(1.13,1.21,ORANGE);band(1.2,1.36,CREAM,.36);
  B.cyl(.33,.33,.02,'#8a7d6c',-.03,1.325,0,{sz:.9});
  B.sph(.2,ORANGE,-.17,.2,.1,{sy:1.25,rz:.4});
  for(const[s,x]of[[-1,-.115],[1,.105]])B.tube([[x-.06*1,.9+(s<0?-.005:.02),.27],[x,.935,.285],[x+.06,.9+(s<0?.02:-.005),.27]],.014,INK);
  const EB=new Batch();for(const x of[-.115,.105])EB.sph(.058,INK,x,0,.272,{sy:1.5,sz:.6,n:24,m:18}).sph(.02,'#fff',x-.014,.035,.306);const eyes=pivot(0,.78,0,noShadow(EB.mesh(clay(glow,{roughness:.25}))));body.add(eyes);
  const m=new T.Shape();m.moveTo(-.135,.02);m.quadraticCurveTo(0,-.05,.135,.02);m.quadraticCurveTo(.1,-.17,0,-.17);m.quadraticCurveTo(-.1,-.17,-.135,.02);
  B.shape(m,.03,INK,0,.655,.268);const tg=new T.Shape();tg.absellipse(0,-.115,.062,.045,0,7);B.shape(tg,.012,'#ff5a3c',0,.655,.297);
  body.add(B.mesh(mat));
  if(patchTex){const p=new T.Mesh(new T.PlaneGeometry(.25,.29),clay(glow,{vertexColors:false,map:patchTex,transparent:true}));p.position.set(-.17,1.09,.305);p.rotation.y=-.5;body.add(p)}
  const arm=s=>{const A=new Batch().tube([[0,0,0],[s*.1,-.14,0],[s*.13,-.32,.02]],.055,INK,{n:10}).ring(.07,.028,CREAM,s*.13,-.33,.02,{rx:Math.PI/2}).sph(.095,CREAM,s*.135,-.42,.03,{sy:1.15}).sph(.04,CREAM,s*.07,-.39,.08).mesh(mat);const p=pivot(s*.29,.56,0,A);body.add(p);return p};
  const leg=s=>{const L=new Batch().cyl(.055,.055,.4,INK,0,-.38,0).cyl(.085,.085,.13,CREAM,0,-.42,0).ring(.086,.014,ORANGE,0,-.34,0,{rx:Math.PI/2}).box(.2,.05,.4,'#ffffff',0,-.6,.07,{r:.024}).sph(.115,ORANGE,0,-.49,.03,{sz:1.35,sy:.8}).sph(.1,'#fff6e6',0,-.52,.18,{sy:.65}).box(.12,.016,.02,'#fff',0,-.43,.12,{r:.005}).box(.12,.016,.02,'#fff',0,-.455,.16,{r:.005}).mesh(mat);const p=pivot(s*.13,.6,0,L);g.add(p);return p};
  return{g,body,eyes,armL:arm(-1),armR:arm(1),legL:leg(-1),legR:leg(1),h:1.92,by:.55,az:.1};
}

/* ---------- council members ---------- */
export function pal(color,glow){const B=new Batch().sph(.36,color,0,.4,0,{sy:1.25});for(const s of[-1,1])B.sph(.05,INK,s*.12,.56,.31).sph(.016,'#fff',s*.12-.01,.58,.355);B.ring(.045,.012,INK,0,.48,.345,{arc:Math.PI,rz:Math.PI});
  const g=new T.Group();g.add(B.mesh(clay(glow)));const c=new T.Color(color);const f=fur(1100,()=>{const v=new T.Vector3().randomDirection();if(v.z>.55&&v.y>-.1&&v.y<.65)return;return[new T.Vector3(v.x*.35,.4+v.y*.44,v.z*.35),v.clone()]},clay(glow,{vertexColors:false,color:c}),.55);g.add(noShadow(f));return g}

/* ---------- the two office dogs (modelled from photos; deliberately unnamed) ---------- */
const hash=(x,y,z)=>{const s=Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453;return s-Math.floor(s)};
const noise=(x,y,z)=>{const X=Math.floor(x),Y=Math.floor(y),Z=Math.floor(z),f=t=>t*t*(3-2*t),u=f(x-X),v=f(y-Y),w=f(z-Z),L=(a,b,t)=>a+(b-a)*t;let r=[];for(const k of[0,1])r.push(L(L(hash(X,Y,Z+k),hash(X+1,Y,Z+k),u),L(hash(X,Y+1,Z+k),hash(X+1,Y+1,Z+k),u),v));return L(r[0],r[1],w)};
const tick=(x,y,z,s=9)=>{const n=noise(x*s,y*s,z*s*.8)*.65+noise(x*s*2.3+9,y*s*2.3,z*s*2.3)*.35;return n>.6?'#262b35':n>.5?'#67748a':n>.38?'#aab6c6':'#e9eef3'};
// positions given to the painters are on a unit sphere: x right, y up, z towards the nose
export const DOGS=[
 {scale:1.36,girth:.245,len:.36,legs:.17,strap:'#cbb9ec',leg:'#e3ac70',legTop:'#2b303a',ear:'point',earC:'#1d2027',earIn:'#e6ab9c',cheek:'#f6cf9c',muzzle:'#fdebd0',snout:'#c9d2da',tail:'#4b5566',
  body:(x,y,z)=>y<-.72?'#e6c39a':z>.62&&y<.0&&y>-.45&&Math.abs(x)>.15?'#dcb588':tick(x,y+(z>.35?.05:0),z*1.6,4.6),
smile:1,tongue:1,ruff:'speckled',
  head:(x,y,z)=>{const a=Math.abs(x);if(z>.25&&a<.1-.09*Math.abs(y-.66)&&y>.48&&y<.86)return'#fffdf6';if(z>.2&&Math.hypot(a-.34,(y-.63)*1.25)<.11)return'#f7c98d';
    if(z>-.05&&y<-.1-.12*Math.max(0,.3-Math.abs(a-.42))+.3*Math.max(0,a-.62))return y<-.5?'#fbe6c6':'#f3bf82';if(z>.1&&a<.24-.1*y)return noise(x*15,y*15,z*15)>.52?'#93a2b4':'#dfe6ec';
    if(z<-.1&&y<.5)return tick(x,y,z,6);return noise(x*13,y*13,z*13)>.68?'#566274':'#2c333f'}},
 {scale:1.12,girth:.225,len:.33,legs:.155,strap:'#ff6d92',leg:'#fffaf2',legTop:'#e39a4b',ear:'round',earC:'#d88d42',earIn:'#a9705a',cheek:'#fff7ea',muzzle:'#ffffff',snout:'#ffffff',tail:'#e39a4b',tongue:1,
  body:(x,y,z)=>y<-.62||(z>.5&&(y<.12||Math.abs(x)<.3))||(z>.56&&z<.76)?'#fff8ee':noise(x*5,y*5,z*7)>.62?'#cf8238':'#e59b4c',
  head:(x,y,z)=>{const a=Math.abs(x);if(z>.1&&a<.045+Math.max(0,.3-y)*.42)return'#fffaf2';if(y<-.4||z<-.55)return'#fff7ea';if(z>.4&&a>.24&&a<.36&&y>.42&&y<.5)return'#7a4a26';return y>.55?'#d98e42':'#eaa558'}},
];
export function dog(d,glow){
  const g=new T.Group(),body=new T.Group(),mat=clay(glow),y=d.legs+d.girth*.82,L=d.len+d.girth*.7;g.add(body);body.position.y=y;
  const loaf=v=>{const q=Math.sign(v.z)*Math.abs(v.z)**.62,r=Math.sqrt(Math.max(0,1-Math.abs(v.z)**2.6));const h=Math.hypot(v.x,v.y)||1;return new T.Vector3(v.x/h*r*d.girth,v.y/h*r*d.girth*.97,q*L)};
  const sg=new T.SphereGeometry(1,48,36),B=new Batch();sg.rotateX(Math.PI/2);{const p=sg.attributes.position,v=new T.Vector3();
    for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);const w=loaf(v);p.setXYZ(i,w.x,w.y,w.z)}sg.computeVertexNormals()}
  B.geo(sg,'#fff',0,0,0,{paint:(x,yy,z)=>d.body(x/d.girth,yy/d.girth,z/L)});
  const sz=L*.42,sr=d.girth*1.0;B.ring(sr,.022,d.strap,0,0,sz,{sy:1}).ring(sr,.022,d.strap,0,0,-L*.08).cap(.022,L*.5,d.strap,0,d.girth+.0,L*.17,{rx:Math.PI/2}).sph(.032,'#e8c25a',0,-.05,L+.045,{sz:.35});
  body.add(B.mesh(mat));
  const bf=fur(2600,()=>{const v=new T.Vector3().randomDirection(),p=loaf(v);if(Math.abs(p.z-sz)<.035||Math.abs(p.z+L*.08)<.035)return;const n=new T.Vector3(p.x/d.girth,p.y/d.girth,p.z/L*.4-1.1);return[p,n,d.body(p.x/d.girth,p.y/d.girth,p.z/L)]},clay(glow,{vertexColors:false,roughness:1}),.46);body.add(noShadow(bf));
  // head
  const R=.205,H=new Batch(),EB=new Batch();H.geo(new T.SphereGeometry(1,56,42),'#fff',0,0,0,{sx:R*1.05,sy:R*.95,sz:R,paint:d.head});
  for(const s of[-1,1]){H.sph(.093,d.cheek,s*.075,-.085,.115,{sz:1.05});
    if(d.smile)EB.sph(.043,'#7a4526',s*.084,0,.174,{n:22,m:16}).sph(.03,'#120c0a',s*.084,.001,.194).sph(.0135,'#ffffff',s*.084-.012,.017,.219).sph(.0065,'#ffffff',s*.084+.012,-.011,.221);else EB.sph(.036,'#3a2115',s*.082,0,.178,{n:20,m:14}).sph(.026,'#120c0a',s*.082,0,.194).sph(.0105,'#ffffff',s*.082-.01,.014,.216);
    if(d.ear==='point')H.cone(.105,.26,d.earC,s*.145,.1,-.02,{rz:-s*.42,sz:.45,n:20}).cone(.068,.19,d.earIn,s*.147,.112,.016,{rz:-s*.42,sz:.36,n:20});
    else H.sph(.098,d.earC,s*.175,.215,-.02,{rz:-s*.42,sy:1.6,sz:.4}).sph(.066,d.earIn,s*.177,.21,.012,{rz:-s*.42,sy:1.6,sz:.34})}
  H.sph(.088,d.muzzle,0,-.045,.205,{sz:1.15,sy:.8}).sph(.05,d.snout,0,.012,.215,{sz:1.3,sy:.7}).sph(.04,'#15110f',0,.0,.312,{sy:.78,sz:.75});
  if(d.smile){ // big open grin
    const m=new T.Shape();m.moveTo(-.088,.012);m.quadraticCurveTo(0,-.03,.088,.012);m.quadraticCurveTo(.075,-.088,0,-.092);m.quadraticCurveTo(-.075,-.088,-.088,.012);
    H.shape(m,.02,'#4a1a1e',0,-.078,.262,{rx:.12,bev:.004}).sph(.043,'#ff8fa3',0,-.142,.283,{sy:1.35,sz:.4,rx:-.15}).box(.006,.06,.008,'#e8697f',0,-.178,.299,{r:.002});
    H.tube([[-.122,-.018,.196],[-.098,-.062,.24],[-.05,-.085,.284],[0,-.077,.303],[.05,-.085,.284],[.098,-.062,.24],[.122,-.018,.196]],.0085,'#1a1210',{seg:24});
  }else H.tube([[-.105,-.045,.2],[-.06,-.092,.272],[0,-.082,.303],[.06,-.092,.272],[.105,-.045,.2]],.0095,'#1a1210').sph(.036,'#f0849a',0,-.118,.278,{sy:1.65,sz:.42,rx:-.25});
  const head=pivot(0,d.girth*.72,L*.86,H.mesh(mat));body.add(head);const eyes=pivot(0,.04,0,noShadow(EB.mesh(clay(glow,{roughness:.25}))));head.add(eyes);
  body.add(new Batch().sph(.15,'#fff',0,d.girth*.3,L*.72,{paint:(x,yy,z)=>d.ruff!=='speckled'?'#fff8ee':tick(x*6,yy*6,z*6,5)}).mesh(mat));
  const tail=pivot(0,d.girth*.45,-L*.93,new Batch().sph(.062,d.tail,0,.02,-.03,{sy:1.1,sz:1.2}).sph(.038,d.ruff!=='speckled'?'#fff8ee':'#dfe5ec',0,.0,-.085).mesh(mat));body.add(tail);
  const legs=[];for(const z of[.6,-.62])for(const s of[-1,1]){const p=pivot(s*d.girth*.62,d.legs+.05,z*L,new Batch().sph(.088,d.legTop,0,.02,0,{sy:1.1}).cyl(.064,.054,d.legs+.02,d.leg,0,-d.legs-.03,0,{n:12}).sph(.07,d.leg,0,-d.legs-.012,.025,{sy:.62,sz:1.3}).mesh(mat));g.add(p);legs.push(p)}
  g.scale.setScalar(d.scale);
  return{g,body,eyes,head,tail,legs,h:(y+.62)*d.scale,by:y,dog:1};
}
