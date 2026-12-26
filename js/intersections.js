'use strict';

/* =========================================================
   5.5 相贯线（两立体表面的交线）
   ========================================================= */
const DEFAULT_BORE=0.52;
const PIPE_A = { R:1.00, r:DEFAULT_BORE, H:1.55 };   // 主体：竖直圆柱，轴为 z 轴；r 为内孔半径，0 即实心
/* 从体是横置的圆柱 / 圆锥 / 球，穿过主体的侧壁。
   两边都可以是空心的：主体有外壁 R₁、内壁 r₁，从体（圆柱）有外壁 R₂、内孔 r₂。
   每一种「主体某层壁 × 从体某层壁」都会交出一组曲线，所以最多 2×2 组、共 8 条。
   这就是画法几何里「圆筒与圆筒相贯」的一般情形。 */
const PIPE_DEFAULTS = { type:'cylinder', R:0.62, r:0, z0:0, e:0, L:1.55 };
const pipe = {...PIPE_DEFAULTS};
function hollowMain(){ return PIPE_A.r>0; }
function hollowCross(){ return pipe.type==='cylinder' && pipe.r>0; }
let savedMainR = DEFAULT_BORE;                       // 切到圆锥时主体要变成实心，先把这个值存起来
/* 圆锥：锥顶在 x = −L、底圆在 x = +L，底圆半径 R。母线与轴线的夹角由 R/(2L) 定。 */
function coneK(){ return pipe.R/(2*pipe.L); }

let pipeCurves = [];                                     // [{pts, closed}]
let pipeFeat   = [];                                     // [{p, label}]

/* 从体表面外法向。cIn=true 指圆柱的内孔壁：法向朝轴线，指向筒内的空腔。 */
function crossNormal(p, cIn, Rc){
  if(pipe.type==='sphere'){
    return V.norm([p[0], p[1]-pipe.e, p[2]-pipe.z0]);
  }
  const dy=p[1]-pipe.e, dz=p[2]-pipe.z0, r=Math.hypot(dy,dz)||1;
  const sg = cIn ? -1 : 1;
  if(pipe.type==='cone'){
    // 锥面 F = ρ − k(x+L)：∇F = (−k, cos u, sin u)
    const k=((Rc===undefined)?pipe.R:Rc)/(2*pipe.L);
    return V.norm([-sg*k, sg*dy/r, sg*dz/r]);
  }
  return [0, sg*dy/r, sg*dz/r];
}

// 在主体柱壁上以极角 t 取点。q(t) 是从体表面到轴线高度的距离平方。
// 每个单调区间只需查找 q=0 与 q=(±H−z₀)² 的分界，避免网格在相切处断链。
function bisect(f, a, b){
  const positive=f(a)>0;
  for(let i=0;i<48;i++){
    const m=(a+b)/2;
    if((f(m)>0)===positive) a=m;
    else b=m;
  }
  return (a+b)/2;
}

function uniqueCuts(values){
  return values.sort((a,b)=>a-b).filter((v,i,a)=>!i || v-a[i-1]>EPS);
}

function sideProfile(main, cross, r, R){
  const {type,e,L,z0}=cross;
  const k=R/(2*L);
  const x=t=>r*Math.cos(t), y=t=>r*Math.sin(t);
  const q=t=>{
    if(type==='sphere') return R*R-r*r-e*e+2*e*y(t);
    const radius=type==='cone' ? k*(x(t)+L) : R;
    return radius*radius-(y(t)-e)**2;
  };
  const extrema=[0,Math.PI/2,Math.PI,3*Math.PI/2,TAU];
  if(type==='cylinder' && e<r){
    const t=Math.asin(e/r);
    extrema.push(t,Math.PI-t);
  }
  if(type==='cone'){
    const slope=t=>-k*k*(x(t)+L)*y(t)-(y(t)-e)*x(t);
    for(let i=0;i<128;i++){
      const a=i*TAU/128, b=(i+1)*TAU/128;
      if(Math.abs(slope(a))<EPS) extrema.push(a);
      if(slope(a)*slope(b)<0) extrema.push(bisect(slope,a,b));
    }
  }
  const limits=uniqueCuts(extrema);
  const cuts=[...limits];
  for(const z of [0,main.H-z0,-main.H-z0]){
    const f=t=>q(t)-z*z;
    for(let i=1;i<limits.length;i++){
      const a=limits[i-1], b=limits[i];
      if(f(a)*f(b)<0 && Math.min(Math.abs(f(a)),Math.abs(f(b)))>1e-12)
        cuts.push(bisect(f,a,b));
    }
  }
  return {x,y,q,cuts:uniqueCuts(cuts)};
}

// 用余弦间距加密区间端点。相邻区间合并，跨 0/2π 的部分稍后统一拼接。
function sampleIntervals(cuts, valid, point, density){
  const paths=[];
  let path=null;
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1], b=cuts[i];
    if(!valid((a+b)/2)){ path=null; continue; }
    if(!path){ path=[point(a)]; paths.push(path); }
    const n=Math.max(16,Math.ceil((b-a)*density));
    for(let j=1;j<=n;j++){
      path.push(point(a+(b-a)*(1-Math.cos(Math.PI*j/n))/2));
    }
  }
  return paths;
}

function sidePaths(main,cross,r,R,contacts){
  const {x,y,q,cuts}=sideProfile(main,cross,r,R);
  const {type,z0,e}=cross;
  const equal=type==='cylinder' && e===0 && r===R;
  const tangent=type==='sphere' && e===0 && r===R;
  const paths=[];
  for(const sign of tangent ? [1] : [-1,1]){
    // 等径正交时 z−z₀=±x，按平面连续延拓，避免在交叉处换支。
    const z=t=>z0+sign*(equal ? x(t) : Math.sqrt(q(t)<1e-12 ? 0 : q(t)));
    const valid=t=>q(t)>=-1e-12 && Math.abs(z(t))<=main.H+EPS;
    const at=t=>[x(t),y(t),z(t)];
    paths.push(...sampleIntervals(cuts,valid,at,64));
    for(let i=0;i<cuts.length-1;i++){
      const t=cuts[i], prev=i ? cuts[i-1] : cuts.at(-2)-TAU;
      if(valid(t) && !valid((prev+t)/2) && !valid((t+cuts[i+1])/2)) contacts.push(at(t));
    }
  }
  return paths;
}

// 端面交线由同一组柱壁端点裁剪。圆柱给出平行弦，球给出圆弧，圆锥给出双曲线弧。
function capPaths(main,cross,R,z,ends){
  const {type,e,z0,L}=cross;
  const dz=z-z0, h2=R*R-dz*dz;
  if(h2 < -EPS) return [];
  const h=h2<EPS ? 0 : Math.sqrt(h2);
  const inside=([x,y])=>{
    const d=Math.hypot(x,y);
    return d>=main.r-EPS && d<=main.R+EPS;
  };
  const paths=[];
  function trace(at,params){
    paths.push(...sampleIntervals(uniqueCuts(params),t=>inside(at(t)),at,64));
  }
  if(type==='sphere'){
    if(h<EPS || (e===0 && (Math.abs(h-main.R)<EPS || Math.abs(h-main.r)<EPS))) return [];
    trace(t=>[h*Math.cos(t),e+h*Math.sin(t),z],
      [0,TAU,...ends.map(([x,y])=>(Math.atan2(y-e,x)+TAU)%TAU)]);
  } else if(type==='cone'){
    trace(y=>[Math.hypot(y-e,dz)*2*L/R-L,y,z],[-main.R,main.R,...ends.map(p=>p[1])]);
  } else {
    for(const y of h<EPS ? [e] : [e-h,e+h]){
      // 从体恰好擦过端面时，侧壁交线未被截断，不能只靠侧壁路径端点。
      const cuts=[];
      for(const r of [main.R,main.r]){
        if(Math.abs(y)>r+EPS) continue;
        const x=Math.sqrt(Math.max(0,r*r-y*y));
        cuts.push(-x,x);
      }
      trace(x=>[x,y,z],cuts);
    }
  }
  return paths;
}

const nearPoint=(a,b)=>V.len(V.sub(a,b))<1e-7;

// 统计连通的曲线，绘制时仍保留各段的壁面和端面法向。
function joinPaths(parts){
  const pending=parts.slice(), curves=[];
  while(pending.length){
    const first=pending.pop(), pts=first.pts.slice(), pieces=[first];
    while(!nearPoint(pts[0],pts.at(-1))){
      const next=pending.findIndex(({pts:p})=>
        [p[0],p.at(-1)].some(v=>nearPoint(v,pts[0]) || nearPoint(v,pts.at(-1))));
      if(next<0) break;
      const [piece]=pending.splice(next,1);
      const p=piece.pts.slice();
      if(!nearPoint(pts.at(-1),p[0]) && !nearPoint(pts.at(-1),p.at(-1))) pts.reverse();
      if(!nearPoint(pts.at(-1),p[0])) p.reverse();
      pts.push(...p.slice(1));
      pieces.push(piece);
    }
    curves.push({...first,pts,pieces,closed:nearPoint(pts[0],pts.at(-1))});
  }
  return curves;
}

function intersectSolids(main,cross){
  const curves=[], contacts=[];
  const radii=cross.type==='cylinder' && cross.r>0 ? [cross.R,cross.r] : [cross.R];
  for(const R of radii){
    const parts=[];
    const add=(paths,mIn,cap=0)=>{
      for(const pts of paths) parts.push({pts,mIn,cap,cIn:R!==cross.R,Rc:R});
    };
    for(const r of [main.R,main.r].filter(Boolean)){
      add(sidePaths(main,cross,r,R,contacts),r!==main.R);
    }
    for(const z of [-main.H,main.H]){
      const ends=parts.flatMap(c=>[c.pts[0],c.pts.at(-1)]).filter(p=>Math.abs(p[2]-z)<EPS);
      add(capPaths(main,cross,R,z,ends),false,Math.sign(z));
    }
    curves.push(...joinPaths(parts));
  }
  const isolated=contacts.filter((p,i)=>!contacts.slice(0,i).some(q=>nearPoint(p,q))
    && !curves.some(c=>c.pts.some(q=>nearPoint(p,q))));
  return {curves,isolated};
}

let pipeParts=[], pipeContacts=[];
function solvePierce(){
  const {curves,isolated}=intersectSolids(PIPE_A,pipe);
  pipeCurves=curves;
  pipeContacts=isolated;
  pipeParts=curves.flatMap(c=>c.pieces);
  pipeFeat=[];
  for(const curve of curves){
    const pieces=curve.pieces.filter(c=>!c.mIn && !c.cIn);
    if(!pieces.length) continue;
    for(const sign of [-1,1]){
      let best={p:pieces[0].pts[0],c:pieces[0]};
      for(const c of pieces) for(const p of c.pts) if(sign*(p[2]-best.p[2])>EPS) best={p,c};
      pipeFeat.push(best);
    }
  }
}

function pipeVisible(p,cam,c){
  const v=cam.ortho ? V.mul(cam.f,-1) : V.sub(cam.eye,p);
  return surfacesFace(p,v,c);
}

function surfacesFace(p,toEye,c){
  const normal=c.cap ? [0,0,c.cap] : V.mul([p[0],p[1],0],c.mIn?-1:1);
  return V.dot(normal,toEye)>=-EPS && V.dot(crossNormal(p,c.cIn,c.Rc),toEye)>=-EPS;
}

function classifyPierce(){
  const n=pipeCurves.length, caps=pipeParts.some(c=>c.cap);
  if(!n) return pipeContacts.length
    ? {name:'点接触',rule:'两表面仅在孤立点相切。',size:'接触点 '+pipeContacts.length,note:'改变半径或偏距，观察交线的形成。'}
    : {name:'无相贯线',rule:'两立体的表面没有公共点。',size:'—',note:'调整半径、轴线偏距或高度。'};
  const heights=pipeCurves.flatMap(c=>c.pts.map(p=>p[2]));
  const range=[Math.min(...heights),Math.max(...heights)].map(z=>z.toFixed(2)).join(' ~ ');
  const size='支数 '+n+' · z 范围 '+range;
  const count=n===2?'两':cnNum(n);
  if(pipe.type==='sphere' && !pipe.e){
    const levels=pipeCurves.map(c=>c.pts[0][2]).sort((a,b)=>a-b);
    const tangent=[PIPE_A.R,PIPE_A.r].includes(pipe.R);
    return {name:count+'个圆'+(tangent?'（含相切圆）':''),size,
      rule:'同轴交圆的高度 z = '+levels.map(v=>v.toFixed(2)).join('、')+'。',
      note:'柱壁交圆满足 z = z₀ ± √(R₂² − ρ²)，ρ 为柱壁半径。相切时两圆重合，超出柱高时改求端面交圆。'};
  }
  if(!caps && !hollowMain() && !hollowCross() && pipe.type==='cylinder' && !pipe.e && pipe.R===PIPE_A.R){
    return {name:'两条平面曲线',size,rule:'等径圆柱正交，交线为两条椭圆。',
      note:'两条椭圆分别位于 z − z₀ = ±x，主视图投影为两条相交直线。'};
  }
  const type=pipe.type==='sphere'?'球':pipe.type==='cone'?'圆锥':'圆柱';
  const position=pipe.e ? '偏距 e = '+pipe.e.toFixed(2) : '轴线正交相交';
  const walls=pipeCurves.filter(c=>c.pieces.some(p=>p.mIn)).length;
  const inner=pipeCurves.filter(c=>c.cIn).length;
  const info=['主体与'+type+'相贯',position];
  if(hollowMain()) info.push('涉及主体内壁 '+walls+' 支');
  if(hollowCross()) info.push('涉及从体内壁 '+inner+' 支');
  if(pipeContacts.length) info.push('另有孤立接触点 '+pipeContacts.length+' 个');
  return {name:count+'条'+(pipeCurves.every(c=>c.closed)?'闭合':'')+'曲线',size,
    rule:info.join('，')+'。',
    note:caps?'交线到达主体端面，沿端面交线继续连接。':'先找出最高点、最低点与轮廓转向点，再按所在壁面连接。'};
}
