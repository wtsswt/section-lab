'use strict';

/* 向量工具 */
const V = {
  add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],
  sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],
  mul:(a,s)=>[a[0]*s,a[1]*s,a[2]*s],
  dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
  cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  len:a=>Math.hypot(a[0],a[1],a[2]),
  norm:a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];},
  scale:(a,s)=>[a[0]*s,a[1]*s,a[2]*s]
};
const EPS = 1e-9;
const TAU = 2*Math.PI;
const DEG = Math.PI/180;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

/* 几何构造 */
const PHI = (1+Math.sqrt(5))/2;

function centroid(verts){
  const c = verts.reduce((s,v)=>V.add(s,v),[0,0,0]);
  return V.mul(c,1/verts.length);
}

/* 凸多面体：从顶点直接求出所有支撑平面 -> 面 */
function hullFaces(verts){
  const n = verts.length, planes = [];
  const EPS = 1e-7;
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++){
    const a=verts[i],b=verts[j],c=verts[k];
    let nor = V.cross(V.sub(b,a),V.sub(c,a));
    if(V.len(nor) < 1e-9) continue;
    nor = V.norm(nor);
    let d = V.dot(nor,a);
    let pos=false, neg=false;
    for(const v of verts){
      const t = V.dot(nor,v)-d;
      if(t>1e-6) pos=true; else if(t<-1e-6) neg=true;
    }
    if(pos && neg) continue;
    if(pos){ nor = V.mul(nor,-1); d = -d; }
    planes.push({n:nor,d});
  }
  const uniq = [];
  for(const p of planes){
    if(!uniq.some(q=>Math.abs(q.d-p.d)<1e-5 && V.dot(q.n,p.n)>1-1e-5)) uniq.push(p);
  }
  const faces = [];
  for(const p of uniq){
    const idx = [];
    for(let i=0;i<n;i++) if(Math.abs(V.dot(p.n,verts[i])-p.d) < 1e-4) idx.push(i);
    if(idx.length < 3) continue;
    const cen = idx.reduce((s,i)=>V.add(s,verts[i]),[0,0,0]).map(x=>x/idx.length);
    const u = V.norm(V.sub(verts[idx[0]],cen));
    const w = V.cross(p.n,u);
    idx.sort((A,B)=>{
      const pa=V.sub(verts[A],cen), pb=V.sub(verts[B],cen);
      return Math.atan2(V.dot(pa,w),V.dot(pa,u)) - Math.atan2(V.dot(pb,w),V.dot(pb,u));
    });
    faces.push(idx);
  }
  return faces;
}

function faceNormal(verts,f){
  const a=verts[f[0]], b=verts[f[1]], c=verts[f[2]];
  let n = V.cross(V.sub(b,a),V.sub(c,a));
  if(V.len(n) < 1e-12){
    // 退化：用任意三点
    for(let i=2;i<f.length;i++){
      n = V.cross(V.sub(verts[f[1]],a), V.sub(verts[f[i]],a));
      if(V.len(n)>1e-12) break;
    }
  }
  return V.norm(n);
}

function orientFaces(verts, faces){
  const c = centroid(verts);
  return faces.map(f=>{
    const n = faceNormal(verts,f);
    const fc = f.reduce((s,i)=>V.add(s,verts[i]),[0,0,0]).map(x=>x/f.length);
    return V.dot(n, V.sub(fc,c)) < 0 ? f.slice().reverse() : f;
  });
}

function buildEdges(verts, faces, normals){
  const map = new Map();
  faces.forEach((f,fi)=>{
    for(let i=0;i<f.length;i++){
      const a=f[i], b=f[(i+1)%f.length];
      if(a===b) continue;
      const key = a<b ? a+'_'+b : b+'_'+a;
      let e = map.get(key);
      if(!e){ e = {a:Math.min(a,b), b:Math.max(a,b), f:[]}; map.set(key,e); }
      if(!e.f.includes(fi)) e.f.push(fi);
    }
  });
  const edges = [...map.values()];
  edges.forEach(e=>{
    if(e.f.length < 2){ e.sharp = true; e.angle = 90; return; }
    const d = clamp(V.dot(normals[e.f[0]], normals[e.f[1]]),-1,1);
    e.angle = Math.acos(d)/DEG;
    e.sharp = e.angle > 9;
  });
  return edges;
}

/* ---- 各种立体 ---- */
function icosaVerts(){
  const v = [];
  [[0,1,PHI],[0,-1,PHI],[0,1,-PHI],[0,-1,-PHI]].forEach(p=>v.push(p));
  [[1,PHI,0],[-1,PHI,0],[1,-PHI,0],[-1,-PHI,0]].forEach(p=>v.push(p));
  [[PHI,0,1],[PHI,0,-1],[-PHI,0,1],[-PHI,0,-1]].forEach(p=>v.push(p));
  return v.map(p=>V.mul(V.norm(p),1.5));
}

function polyVerts(key){
  if(key==='cube'){
    const v=[];
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]) v.push([x,y,z]);
    return v.map(p=>V.mul(p,0.866));
  }
  if(key==='tetra'){
    return [[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(p=>V.mul(V.norm(p),1.5));
  }
  if(key==='octa'){
    return [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].map(p=>V.mul(p,1.5));
  }
  if(key==='icosa') return icosaVerts();
  if(key==='dodeca'){
    const iv = icosaVerts();
    const f = hullFaces(iv);
    return f.map(face=>{
      const c = face.reduce((s,i)=>V.add(s,iv[i]),[0,0,0]).map(x=>x/face.length);
      return V.mul(V.norm(c),1.5);
    });
  }
  return null;
}

const SEG_ROUND = 72;   // 回转体的固定细分段数（不再向用户暴露）
const PRISM = {r:1.00, h:1.14};                  // 正棱柱：底面外接圆半径、半高
const PYR   = {r:1.16, hb:0.92, apex:1.32};      // 正棱锥：底面外接圆半径、底 z、顶点 z

function buildSolid(key, faceN){
  let verts, faces, smooth=false;
  const nFace = clamp(Math.round(faceN||6), 3, 16);

  if(key==='sphere'){
    // 球面细分要够密：轮廓是逐段直线连出来的，纬向 18 段时一眼看不出是圆（像个多面体）
    const {R}=SPH, LA=20, LO=44, rings=[], v=[];
    v.push([0,0,R]);            // 0 north
    for(let i=1;i<LA;i++){
      const th = Math.PI*i/LA;
      const r = R*Math.sin(th), z = R*Math.cos(th);
      const ring=[];
      for(let j=0;j<LO;j++){
        const ph = 2*Math.PI*j/LO;
        ring.push(v.length);
        v.push([r*Math.cos(ph), r*Math.sin(ph), z]);
      }
      rings.push(ring);
    }
    v.push([0,0,-R]);
    const south = v.length-1;
    faces=[];
    for(let j=0;j<LO;j++){
      const j2=(j+1)%LO;
      faces.push([0, rings[0][j], rings[0][j2]]);
    }
    for(let i=0;i<rings.length-1;i++){
      for(let j=0;j<LO;j++){
        const j2=(j+1)%LO;
        faces.push([rings[i][j], rings[i+1][j], rings[i+1][j2], rings[i][j2]]);
      }
    }
    const last = rings[rings.length-1];
    for(let j=0;j<LO;j++){
      const j2=(j+1)%LO;
      faces.push([south, last[j2], last[j]]);
    }
    verts=v; smooth=true;
  }
  else if(key==='cylinder'){
    const n=SEG_ROUND, {r,h}=CYL, v=[], fc=[];
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n;
      v.push([r*Math.cos(a), r*Math.sin(a), -h]);
    }
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n;
      v.push([r*Math.cos(a), r*Math.sin(a), h]);
    }
    for(let i=0;i<n;i++){
      const i2=(i+1)%n;
      fc.push([i, i2, n+i2, n+i]);
    }
    const bottom=[]; for(let i=n-1;i>=0;i--) bottom.push(i);
    const top=[]; for(let i=0;i<n;i++) top.push(n+i);
    fc.push(bottom); fc.push(top);
    verts=v; faces=fc; smooth=true;
  }
  else if(key==='cone'){
    const n=SEG_ROUND, {r,h}=CONE, v=[], fc=[];
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n;
      v.push([r*Math.cos(a), r*Math.sin(a), -h]);
    }
    v.push([0,0,CONE.apex]);
    const apex=v.length-1;
    for(let i=0;i<n;i++) fc.push([i, (i+1)%n, apex]);
    const base=[]; for(let i=n-1;i>=0;i--) base.push(i);
    fc.push(base);
    verts=v; faces=fc; smooth=true;
  }
  else if(key==='prism'){
    // 正 n 棱柱：与圆柱同高，侧棱真实存在，截面必然是多边形
    const n=nFace, r=PRISM.r, h=PRISM.h, v=[], fc=[];
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n + Math.PI/n;
      v.push([r*Math.cos(a), r*Math.sin(a), -h]);
    }
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n + Math.PI/n;
      v.push([r*Math.cos(a), r*Math.sin(a), h]);
    }
    for(let i=0;i<n;i++){
      const i2=(i+1)%n;
      fc.push([i, i2, n+i2, n+i]);
    }
    const bottom=[]; for(let i=n-1;i>=0;i--) bottom.push(i);
    const top=[]; for(let i=0;i<n;i++) top.push(n+i);
    fc.push(bottom); fc.push(top);
    verts=v; faces=fc;
  }
  else if(key==='pyramid'){
    const n=nFace, r=PYR.r, hb=PYR.hb, v=[], fc=[];
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n + Math.PI/n;
      v.push([r*Math.cos(a), r*Math.sin(a), -hb]);
    }
    v.push([0,0,PYR.apex]);
    const apex=v.length-1;
    for(let i=0;i<n;i++) fc.push([i, (i+1)%n, apex]);
    const base=[]; for(let i=n-1;i>=0;i--) base.push(i);
    fc.push(base);
    verts=v; faces=fc;
  }
  else {
    verts = polyVerts(key);
    faces = hullFaces(verts);
  }

  faces = orientFaces(verts, faces);
  const normals = faces.map(f=>faceNormal(verts,f));
  const edges = buildEdges(verts, faces, normals);
  const centers = faces.map(f=>f.reduce((s,i)=>V.add(s,verts[i]),[0,0,0]).map(x=>x/f.length));

  return {key, verts, faces, normals, edges, centers, smooth, faceN: nFace,
          nv:verts.length, ne:edges.length, nf:faces.length};
}

/* 圆柱/圆锥/球 的真名 */
const BASE = {
  cube:      {name:'正方体',    en:'CUBE',        kicker:'SOLID · HEXAHEDRON · CUBE'},
  tetra:     {name:'正四面体',  en:'TETRAHEDRON', kicker:'SOLID · PLATONIC · TETRAHEDRON'},
  octa:      {name:'正八面体',  en:'OCTAHEDRON',  kicker:'SOLID · PLATONIC · OCTAHEDRON'},
  dodeca:    {name:'正十二面体',en:'DODECAHEDRON',kicker:'SOLID · PLATONIC · DODECAHEDRON'},
  icosa:     {name:'正二十面体',en:'ICOSAHEDRON', kicker:'SOLID · PLATONIC · ICOSAHEDRON'},
  cylinder:  {name:'圆柱',      en:'CYLINDER',    kicker:'SOLID · QUADRIC · CYLINDER'},
  cone:      {name:'圆锥',      en:'CONE',        kicker:'SOLID · QUADRIC · CONE'},
  sphere:    {name:'球',        en:'SPHERE',      kicker:'SOLID · QUADRIC · SPHERE'},
  prism:     {name:'正棱柱',    en:'PRISM',       kicker:'SOLID · POLYHEDRON · PRISM'},
  pyramid:   {name:'正棱锥',    en:'PYRAMID',     kicker:'SOLID · POLYHEDRON · PYRAMID'}
};
/* 回转体尺寸（与 buildSolid 保持一致） */
const CYL  = {r:0.94, h:1.14};                       // 半径、半高
const CONE = {r:1.06, h:0.86, apex:1.28};            // 底半径、底 z、顶点 z
CONE.H = CONE.apex + CONE.h;                         // 锥高
CONE.alpha = Math.atan(CONE.r/CONE.H);               // 半顶角
const SPH  = {R:1.42};
function planeBasis(n){
  const helper = Math.abs(n[2]) < 0.9 ? [0,0,1] : [1,0,0];
  const u = V.norm(V.cross(helper,n));
  const w = V.cross(n,u);
  return {u,w};
}

function hull2(pts){
  const p = pts.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  if(p.length<3) return p;
  const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const lo=[]; for(const q of p){ while(lo.length>=2 && cr(lo[lo.length-2],lo[lo.length-1],q)<=1e-10) lo.pop(); lo.push(q); }
  const up=[]; for(let i=p.length-1;i>=0;i--){ const q=p[i]; while(up.length>=2 && cr(up[up.length-2],up[up.length-1],q)<=1e-10) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}
/* 截面形状命名 */
const CN = ['零','一','二','三','四','五','六','七','八','九'];
function cnNum(n){
  if(n<10) return CN[n];
  if(n<20) return '十'+(n%10?CN[n%10]:'');
  const t=Math.floor(n/10), o=n%10;
  return CN[t]+'十'+(o?CN[o]:'');
}
/* 边数 → 平面图形名，三边形按习惯称三角形 */
function polyName(n){ return n===3 ? '三角形' : cnNum(n)+'边形'; }
