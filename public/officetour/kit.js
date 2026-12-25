// Modelling kit: everything in the building is made from these shapes, merged so phones stay fast.
import * as T from './three.module.min.js';
const M=new T.Matrix4(),Q=new T.Quaternion(),E=new T.Euler(),P=new T.Vector3(),S=new T.Vector3(),C=new T.Color();

function rbox(w,h,d,r){
  r=Math.min(r,w/2,h/2,d/2);
  const g=new T.BoxGeometry(1,1,1,3,3,3),p=g.attributes.position,n=g.attributes.normal;
  const f=(v,s)=>{const i=Math.round((v+.5)*3);return [-s/2,-s/2+r,s/2-r,s/2][i]};
  for(let i=0;i<p.count;i++){
    const v=[f(p.getX(i),w),f(p.getY(i),h),f(p.getZ(i),d)];
    const c=[w,h,d].map((s,k)=>Math.max(-s/2+r,Math.min(s/2-r,v[k])));
    const q=v.map((a,k)=>a-c[k]),l=Math.hypot(...q)||1;
    p.setXYZ(i,...c.map((a,k)=>a+q[k]/l*r));n.setXYZ(i,q[0]/l,q[1]/l,q[2]/l);
  }
  return g;
}
export class Batch{
  constructor(){this.l=[]}
  geo(g,color,x=0,y=0,z=0,o={}){
    E.set(o.rx||0,o.ry||0,o.rz||0);Q.setFromEuler(E);
    M.compose(P.set(x,y,z),Q,S.set(o.sx||1,o.sy||1,o.sz||1));
    g=g.index?g.toNonIndexed():g;let paint=null;
    if(o.paint){const p=g.attributes.position;paint=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){C.set(o.paint(p.getX(i),p.getY(i),p.getZ(i)));paint.set([C.r,C.g,C.b],i*3)}}
    g.applyMatrix4(M);C.set(color);
    this.l.push([g,C.r,C.g,C.b,paint]);return this;
  }
  // for box, cyl and cone, y is the bottom; for sph it is the centre
  box(w,h,d,c,x=0,y=0,z=0,o={}){return this.geo(rbox(w,h,d,o.r??.05),c,x,y+h/2,z,o)}
  cyl(a,b,h,c,x=0,y=0,z=0,o={}){return this.geo(new T.CylinderGeometry(a,b,h,o.n||20),c,x,y+h/2,z,o)}
  cone(r,h,c,x,y,z,o={}){return this.geo(new T.ConeGeometry(r,h,o.n||14),c,x,y+h/2,z,o)}
  sph(r,c,x=0,y=0,z=0,o={}){return this.geo(new T.SphereGeometry(r,o.n||18,o.m||12),c,x,y,z,o)}
  cap(r,l,c,x=0,y=0,z=0,o={}){return this.geo(new T.CapsuleGeometry(r,l,5,12),c,x,y,z,o)}
  ring(r,t,c,x,y,z,o={}){return this.geo(new T.TorusGeometry(r,t,8,24,o.arc||Math.PI*2),c,x,y,z,o)}
  tube(pts,r,c,o={}){return this.geo(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p))),o.seg||14,r,o.n||7),c,0,0,0)}
  shape(s,d,c,x,y,z,o={}){return this.geo(new T.ExtrudeGeometry(s,{depth:d,bevelEnabled:!!o.bev,bevelSize:o.bev||0,bevelThickness:o.bev||0,bevelSegments:3,curveSegments:10}),c,x,y,z,o)}
  mesh(mat){
    let n=0;for(const[g]of this.l)n+=g.attributes.position.count;
    const p=new Float32Array(n*3),m=new Float32Array(n*3),c=new Float32Array(n*3);let i=0;
    for(const[g,r,gg,b,pt]of this.l){p.set(g.attributes.position.array,i*3);m.set(g.attributes.normal.array,i*3);
      if(pt)c.set(pt,i*3);for(let k=0,e=g.attributes.position.count;k<e;k++,i++){if(pt)continue;c[i*3]=r;c[i*3+1]=gg;c[i*3+2]=b}g.dispose()}
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(p,3));g.setAttribute('normal',new T.BufferAttribute(m,3));g.setAttribute('color',new T.BufferAttribute(c,3));
    const o=new T.Mesh(g,mat);o.castShadow=o.receiveShadow=true;this.l=[];return o;
  }
}
// A material that can be lit from inside by its room (glow is a shared Color)
export function clay(glow,opt={}){
  const m=new T.MeshStandardMaterial({vertexColors:true,roughness:.82,...opt});
  m.onBeforeCompile=s=>{s.uniforms.uG={value:glow};
    s.fragmentShader=s.fragmentShader.replace('void main() {','uniform vec3 uG;\nvoid main() {').replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb*uG;')};
  return m;
}
export function sign(lines,w,h,o={}){
  const c=document.createElement('canvas'),k=o.k||224;c.width=w*k;c.height=h*k;const x=c.getContext('2d');
  const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;
  const m=new T.Mesh(new T.PlaneGeometry(w,h),clay(o.glow,{vertexColors:false,map:t,transparent:!o.bg}));
  m.receiveShadow=true;
  m.draw=ls=>{x.clearRect(0,0,c.width,c.height);if(o.bg){x.fillStyle=o.bg;x.fillRect(0,0,c.width,c.height)}
    x.textAlign='center';x.textBaseline='middle';const T0=ls.reduce((a,l)=>a+(l[1]||.2)*1.15,0)*k;let y=c.height/2-T0/2;
    for(const[s,z=.2,f=o.fg||'#26201c']of ls){let px=z*k;const lh=px*1.15;do{x.font=`800 ${px}px "Baloo 2","Trebuchet MS",sans-serif`;px*=.94}while(x.measureText(s).width>c.width*.92);x.fillStyle=f;x.fillText(s,c.width/2,y+lh/2+z*k*.05);y+=lh}
    t.needsUpdate=true};
  m.draw(lines);m.lines=lines;m.redraw=()=>m.draw(m.lines);return m;
}
// A real knitted tube: rings swept from cuff to toe, coloured ring by ring
export function sockGeo(rings=44,seg=20,rib=.035){
  const path=new T.CatmullRomCurve3([[0,.5],[0,.28],[0,.05],[.015,-.14],[.1,-.28],[.27,-.335],[.44,-.33]].map(p=>new T.Vector3(p[0],p[1],0))),P=[],K=[],I=[],Z=new T.Vector3(0,0,1),N=new T.Vector3();
  for(let i=0;i<=rings;i++){const t=i/rings,p=path.getPointAt(t),d=path.getTangentAt(t);N.crossVectors(Z,d);
    const end=t>.86?Math.sqrt(Math.max(0,1-((t-.86)/.14)**2)):1,R=(t<.24?.182:.165+.022*Math.exp(-(((t-.56)/.12)**2)))*end;
    for(let j=0;j<=seg;j++){const a=j/seg*Math.PI*2,q=R*(1+(t<.8?rib*Math.cos(a*seg/2):0));P.push(p.x+N.x*Math.cos(a)*q,p.y+N.y*Math.cos(a)*q,Math.sin(a)*q*.86);
      K.push((t>.05&&t<.115)||(t>.165&&t<.23)||t>.84||(t>.44&&t<.7&&Math.cos(a)*(N.x+N.y)<-.35)?1:0)}}
  for(let i=0;i<rings;i++)for(let j=0;j<seg;j++){const a=i*(seg+1)+j,b=a+seg+1;I.push(a,a+1,b,b,a+1,b+1)}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(P,3));g.setIndex(I);g.computeVertexNormals();g.accent=K;return g}
export function tint(g,a,b){const c=[],A=new T.Color(a),B=new T.Color(b);for(const k of g.accent){const x=k?B:A;c.push(x.r,x.g,x.b)}g.setAttribute('color',new T.Float32BufferAttribute(c,3));return g}
export function sock(a,b,glow){const m=new T.Mesh(tint(sockGeo(64,32),a,b),clay(glow,{side:T.DoubleSide}));m.castShadow=m.receiveShadow=true;return m}
// Soft corner shading, as quads with fading alpha: [4 corners, 4 alphas]
export function shade(quads){const p=[],c=[];for(const[q,a]of quads)for(const i of[0,1,2,0,2,3]){p.push(...q[i]);c.push(.13,.05,.16,a[i])}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(c,4));
  const m=new T.Mesh(g,new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide}));m.renderOrder=1;return m}
export {T};
