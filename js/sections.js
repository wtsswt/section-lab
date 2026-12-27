'use strict';

const OFFSET_SCALE=1.575;
const parabolaTilt=90-CONE.alpha/DEG;

// 以水平方向 u 为截面真形的横轴。随方位连续转动，改变倾角时不切换参考轴。
function cuttingPlane(P,tilt,azim,off=0){
  const th=tilt*DEG, ph=azim*DEG;
  const n=[Math.sin(th)*Math.cos(ph),Math.sin(th)*Math.sin(ph),Math.cos(th)];
  const u=[-Math.sin(ph),Math.cos(ph),0];
  return {P,n,d:V.dot(n,P)+off*OFFSET_SCALE,u,w:V.cross(n,u)};
}

// 选点时优先保留有效的截面方向。锥顶、水平面或退化切面从竖直截面开始。
function pivotAngles(solid,pivot,{tilt,azim}){
  if(pivot.tag==='APEX') return {tilt:90,azim};
  const [x,y]=pivot.p;
  if(tilt && solveSection(solid,cuttingPlane(pivot.p,tilt,azim)).pts.length>=3){
    return {tilt,azim};
  }
  // 竖直平面的水平法向垂直于 P 的径向，方位角与滑杆同为 0.1° 精度。
  if(Math.hypot(x,y)>EPS) azim=Math.round((Math.atan2(y,x)/DEG+450)*10)%3600/10;
  return {tilt:90,azim};
}

// 在截平面内沿水平法向取 X，垂直于它取 Y。
// 每个高度 z 上，X 由平面方程确定，Y 是圆截弦的两个端点。
function roundSection(key,n,d,O,u,w){
  const a=Math.hypot(n[0],n[1]), b=n[2];
  const cone=key==='cone';
  const low=cone ? -CONE.h : -CYL.h;
  const high=cone ? CONE.apex : CYL.h;
  const radius=z=>cone ? CONE.r*(high-z)/CONE.H : CYL.r;

  if(key==='sphere' || a<EPS){
    if(key==='sphere' && Math.abs(d)>SPH.R+EPS) return {};
    if(key!=='sphere' && (d/b<low-EPS || d/b>high+EPS)) return {};
    const r=key==='sphere' ? Math.sqrt(Math.max(0,SPH.R**2-d*d)) : radius(d/b);
    if(r<EPS) return {pts:[O]};
    const pts=Array.from({length:256},(_,i)=>{
      const t=TAU*i/256;
      return V.add(O,V.add(V.mul(u,r*Math.cos(t)),V.mul(w,r*Math.sin(t))));
    });
    return {pts, circle:r, curve:true};
  }

  // 两个不等式 a·r(z) ± (d−bz) ≥ 0 都是线性的，可直接裁出有效高度。
  let lo=low, hi=high;
  for(const sign of [-1,1]){
    const f=z=>a*radius(z)+sign*(d-b*z);
    const l=f(low), h=f(high);
    if(l < -EPS && h < -EPS) return {};
    const root=()=>low+(high-low)*l/(l-h);
    if(l < -EPS) lo=Math.max(lo,root());
    if(h < -EPS) hi=Math.min(hi,root());
  }
  if(lo>hi+EPS) return {};
  const chord=z=>{
    const x=(d-b*z)/a, r=radius(z);
    const half=Math.abs(r-Math.abs(x))<EPS ? 0 : Math.sqrt(Math.max(0,r*r-x*x));
    const at=y=>[(x*n[0]-y*n[1])/a,(x*n[1]+y*n[0])/a,z];
    return half ? [at(half),at(-half)] : [at(0)];
  };
  if(hi-lo<EPS) return {pts:chord(lo)};
  const bottom=chord(lo), top=chord(hi);
  if((cone && Math.abs(d-b*high)<EPS) || (!cone && Math.abs(b)<EPS)){
    return {pts:bottom.concat(top.reverse())};
  }

  // 余弦间距加密两端，保留端面弦的准确端点。
  const left=[], right=[];
  for(let i=1;i<256;i++){
    const [p,q]=chord(lo+(hi-lo)*(1-Math.cos(Math.PI*i/256))/2);
    left.push(p);
    right.push(q || p);
  }
  return {
    pts:[bottom[0],...left,...top,...right.reverse(),...bottom.slice(1)],
    curve:true, truncated:bottom.length===2 || top.length===2
  };
}

function polyMetrics(p2){
  if(p2.length<3) return {area:0,perim:0};
  let a=0,p=0;
  for(let i=0;i<p2.length;i++){
    const q=p2[i], r2=p2[(i+1)%p2.length];
    a += q[0]*r2[1]-r2[0]*q[1];
    p += Math.hypot(r2[0]-q[0], r2[1]-q[1]);
  }
  return {area:Math.abs(a)/2, perim:p};
}

/* 主轴：协方差定方向，再取该方向上的支撑长度（对截断曲线同样成立） */
function principalAxes(p2){
  const n=p2.length;
  let cx=0,cy=0;
  for(const q of p2){ cx+=q[0]; cy+=q[1]; }
  cx/=n; cy/=n;
  let sxx=0,syy=0,sxy=0;
  for(const q of p2){ const dx=q[0]-cx, dy=q[1]-cy; sxx+=dx*dx; syy+=dy*dy; sxy+=dx*dy; }
  sxx/=n; syy/=n; sxy/=n;
  // 圆没有唯一的长轴，避免浮点噪声让两条辅助线在旋转时跳动。
  const isotropic=Math.hypot(sxx-syy,2*sxy)<EPS*(sxx+syy);
  const th=isotropic ? 0 : 0.5*Math.atan2(2*sxy,sxx-syy);
  const d1=[Math.cos(th),Math.sin(th)], d2=[-Math.sin(th),Math.cos(th)];
  const ext=dir=>{
    let mn=Infinity,mx=-Infinity,pmn=p2[0],pmx=p2[0];
    for(const q of p2){
      const t=(q[0]-cx)*dir[0]+(q[1]-cy)*dir[1];
      if(t<mn){ mn=t; pmn=q; }
      if(t>mx){ mx=t; pmx=q; }
    }
    return {len:mx-mn,pmin:pmn,pmax:pmx,dir,mid:(mx+mn)/2};
  };
  const e1=ext(d1), e2=ext(d2);
  const [A,B] = e1.len>=e2.len ? [e1,e2] : [e2,e1];
  // 极值点未必在同一条轴线上。以外接矩形的中心绘制两条正交跨距。
  const center=[cx,cy].map((v,i)=>v+A.mid*A.dir[i]+B.mid*B.dir[i]);
  for(const axis of [A,B]){
    axis.guide=[-1,1].map(sign=>center.map((v,i)=>v+sign*axis.dir[i]*axis.len/2));
  }
  return {cx,cy, major:A, minor:B};
}

/* ---------- 截交线判型 ---------- */
function polyInfo(sec){
  const p=sec.pts, n=p.length, lens=[], angs=[];
  for(let i=0;i<n;i++){
    const a=p[i], b=p[(i+1)%n], c=p[(i+2)%n];
    lens.push(V.len(V.sub(b,a)));
    const u1=V.norm(V.sub(a,b)), u2=V.norm(V.sub(c,b));
    angs.push(Math.acos(clamp(V.dot(u1,u2),-1,1))/DEG);
  }
  const lmin=Math.min(...lens), lmax=Math.max(...lens);
  const amin=Math.min(...angs), amax=Math.max(...angs);
  // 正多边形判定只消除计算误差，不按界面显示的小数位取整。
  const regular=lmax-lmin<1e-8*lmax && amax-amin<1e-6;
  return {regular, lmin, lmax, amin, amax, ang:angs.reduce((s,v)=>s+v,0)/n};
}

function classifySection(solid, {n,d}, sec){
  const count=sec.pts.length;
  if(!count) return {name:'无截面',rule:'平面与立体不相交，请调整偏移或倾角。',size:'—'};
  if(solid.key==='cone' && count<3 && Math.abs(d-n[2]*CONE.apex)<EPS){
    return count===1
      ? {name:'相交于一点',rule:'平面只经过锥顶。倾角大于临界值（约 '+parabolaTilt.toFixed(2)+'°）时得到三角形。',size:'面积 0'}
      : {name:'相交于线段',rule:'平面沿一条母线与圆锥相切。增大倾角可得到三角形。',size:'面积 0'};
  }
  if(count<3) return {name:count===1?'相交于一点':'相交于线段',
    rule:'平面接触立体边界，没有形成有面积的截面。',size:'面积 0'};
  const fmt=x=>x.toFixed(2);
  if(sec.circle){
    return {name:'圆',rule:solid.key==='sphere'
      ? '球心到平面的距离 |d| = '+fmt(Math.abs(d))+'，半径 r = √(R² − d²)'
      : '截平面垂直于轴线，β = 90°',
      size:'半径 '+fmt(sec.circle)+' · 直径 '+fmt(2*sec.circle)};
  }
  if(solid.key==='cylinder' && count===4){
    return {name:'矩形',rule:'平面平行于圆柱轴线，两条素线与两条端面弦围成矩形。',
      size:'边长 '+fmt(V.len(V.sub(sec.pts[0],sec.pts[1])))+' × '+fmt(2*CYL.h)};
  }
  if(solid.key==='cone' && count===3){
    const [a,b,c]=sec.pts, base=V.len(V.sub(b,a));
    return {name:'三角形',rule:'平面通过锥顶且切过底圆，底圆弦为底边。',
      size:'底边 '+fmt(base)+' · 高 '+fmt(V.len(V.sub(c,V.mul(V.add(a,b),0.5))))};
  }
  if(sec.curve){
    const beta=Math.asin(clamp(Math.abs(n[2]),0,1))/DEG;
    const alpha=CONE.alpha/DEG;
    let name='椭圆', rule='截平面与轴线夹角 β = '+beta.toFixed(2)+'°';
    if(solid.key==='cone'){
      const equal=Math.abs(beta-alpha)<1e-7;
      name=equal?'抛物线':beta>alpha?'椭圆':'双曲线';
      rule+=(equal?' = ':beta>alpha?' > ':' < ')+'半顶角 α = '+alpha.toFixed(2)+'°';
    }
    const {major,minor}=sec.axes;
    const size=sec.truncated ? '跨距 '+fmt(major.len)+' × '+fmt(minor.len)
      : '长轴 '+fmt(major.len)+' · 短轴 '+fmt(minor.len)+' · 离心率 '+fmt(Math.sqrt(Math.max(0,1-(minor.len/major.len)**2)));
    if(sec.truncated){
      name+=solid.key==='cone'?'（被底面截断）':'（被端面截断）';
      rule+='，截面边界包含端面上的弦。';
    }
    return {name,rule,size};
  }
  const info=polyInfo(sec);
  const range=(a,b,precision)=>{
    if(Math.abs(a-b)<1e-8) return a.toFixed(precision);
    while(precision<6 && a.toFixed(precision)===b.toFixed(precision)) precision++;
    return a.toFixed(precision)+'–'+b.toFixed(precision);
  };
  return {name:(info.regular?'正':'')+polyName(count),
    rule:'截面有 '+count+' 个顶点，均位于立体的棱上。',
    size:info.regular ? '边长 '+fmt(info.lmin)+' · 内角 '+info.ang.toFixed(1)+'°'
      : '边长 '+range(info.lmin,info.lmax,2)+' · 内角 '+range(info.amin,info.amax,1)+'°'};
}

function polySection(solid, {n,d}, O, u, w){
  const raw=[];
  for(const e of solid.edges){
    const A=solid.verts[e.a], B=solid.verts[e.b];
    const da=V.dot(n,A)-d, db=V.dot(n,B)-d;
    if(Math.abs(da)<EPS) raw.push(A);
    if(Math.abs(db)<EPS) raw.push(B);
    if(Math.abs(da)<EPS || Math.abs(db)<EPS) continue;
    if((da>0&&db<0)||(da<0&&db>0)){
      const t=da/(da-db);
      raw.push(V.add(A, V.mul(V.sub(B,A),t)));
    }
  }

  // 2D 化 + 去重
  const seen=[];
  for(const p of raw){
    const x=V.dot(V.sub(p,O),u), y=V.dot(V.sub(p,O),w);
    if(!seen.some(q=>Math.hypot(q[0]-x,q[1]-y)<1e-5)) seen.push([x,y]);
  }
  const h = hull2(seen);
  return {pts:h.map(([x,y])=>V.add(O,V.add(V.mul(u,x),V.mul(w,y))))};
}

function solveSection(solid, plane){
  const {n,d}=plane, {u,w}=plane.u ? plane : planeBasis(n), O=V.mul(n,d);
  const result=solid.smooth ? roundSection(solid.key,n,d,O,u,w) : polySection(solid,plane,O,u,w);
  const {pts=[],circle,curve}=result;
  const p2=pts.map(p=>[V.dot(V.sub(p,O),u),V.dot(V.sub(p,O),w)]);
  const metrics=circle ? {area:Math.PI*circle**2,perim:TAU*circle} : polyMetrics(p2);
  const axes=curve ? principalAxes(p2) : null;
  return {...result,pts,p2,O,u,w,...metrics,axes};
}
