'use strict';

// 观察射线 p + t·v，t > 0。外壁和内壁都可能朝向观察者，
// 必须检查射线在到达观察者前是否还会穿过另一层材料。
const RAY_EPS=1e-8;

function axialRange(x,dx,half){
  if(Math.abs(dx)<EPS) return Math.abs(x)<half-EPS ? [0,Infinity] : null;
  const a=(-half-x)/dx, b=(half-x)/dx;
  const lo=Math.max(0,Math.min(a,b)), hi=Math.max(a,b);
  return hi>lo+RAY_EPS ? [lo,hi] : null;
}

// 轴向截出的区间内，径向距离平方是连续的凸二次函数。
// 最小值取在驻点或端点，最大值取在端点。两者之间只要与壁厚相交就会遮挡。
function tubeBlocks(x,dx,y,dy,z,dz,half,outer,inner){
  const range=axialRange(x,dx,half);
  if(!range) return false;
  const [lo,hi]=range;
  const speed2=dy*dy+dz*dz;
  const r2=t=>(y+t*dy)**2+(z+t*dz)**2;
  if(speed2<EPS*EPS){
    const q=r2(0);
    // 正对管口时与投影重合的前端边缘优先。
    return q<=outer*outer+RAY_EPS && q>=inner*inner-RAY_EPS;
  }
  const time=clamp(-(y*dy+z*dz)/speed2,lo,hi);
  if(r2(time)>=outer*outer-RAY_EPS) return false;
  return !inner || hi===Infinity || Math.max(r2(lo),r2(hi))>inner*inner+RAY_EPS;
}

function mainBlocks([x,y,z],[dx,dy,dz],solid=false){
  return tubeBlocks(z,dz,x,dx,y,dy,PIPE_A.H,PIPE_A.R,solid?0:PIPE_A.r);
}

function crossBlocks([x,y,z],[dx,dy,dz],solid=false){
  y-=pipe.e;
  z-=pipe.z0;
  if(pipe.type==='cylinder'){
    return tubeBlocks(x,dx,y,dy,z,dz,pipe.L,pipe.R,solid?0:pipe.r);
  }
  if(pipe.type==='sphere'){
    const t=Math.max(0,-(x*dx+y*dy+z*dz));
    return (x+t*dx)**2+(y+t*dy)**2+(z+t*dz)**2<pipe.R**2-RAY_EPS;
  }
  const range=axialRange(x,dx,pipe.L);
  if(!range) return false;
  const [lo,hi]=range, k=coneK();
  const a=dy*dy+dz*dz-(k*dx)**2;
  const b=y*dy+z*dz-k*k*(x+pipe.L)*dx;
  const f=t=>(y+t*dy)**2+(z+t*dz)**2-(k*(x+pipe.L+t*dx))**2;
  if(f(lo)<-RAY_EPS || (isFinite(hi) && f(hi)<-RAY_EPS)) return true;
  return a>EPS && f(clamp(-b/a,lo,hi)) < -RAY_EPS;
}

function rayBlocked(p,v){
  return mainBlocks(p,v) || crossBlocks(p,v);
}

function insideMain([x,y,z]){
  const d=x*x+y*y;
  return Math.abs(z)<PIPE_A.H-EPS && d<PIPE_A.R**2-EPS &&
    (!hollowMain() || d>PIPE_A.r**2+EPS);
}

function insideB([x,y,z]){
  const d=(y-pipe.e)**2+(z-pipe.z0)**2;
  if(pipe.type==='sphere') return x*x+d<pipe.R**2-EPS;
  if(Math.abs(x)>=pipe.L-EPS) return false;
  if(pipe.type==='cone') return d<(coneK()*(x+pipe.L))**2-EPS;
  return d<pipe.R**2-EPS && (!hollowCross() || d>pipe.r**2+EPS);
}

// 由真实的三维轮廓构成线段，区分实体内部（省略）、远侧（虚线）和近侧（实线）。
// 垂直管轴看时，前后半圆积聚成同一条直线，只描前半圆。
function profileLines(v){
  const paths=[];
  function add(owner,at,steps=192,generator=false){
    paths.push({owner,at,steps,generator});
  }
  function tube(owner,radii,half,axial,u,w,point){
    const angle=Math.atan2(w,u);
    const side=Math.abs(axial)<EPS;
    const end=Math.hypot(u,w)<EPS;
    for(const radius of radii){
      if(!radius) continue;
      for(const s of [-half,half]){
        if((end && axial*s<0) || (side && radius!==radii[0])) continue;
        add(owner,t=>point(s,radius,angle+(side?(t-.5)*Math.PI:t*TAU)));
      }
      if(!end){
        for(const sign of [-1,1]){
          add(owner,t=>point((2*t-1)*half,radius,angle+sign*Math.PI/2),256,true);
        }
      }
    }
  }
  const [dx,dy,dz]=v;
  tube('A',[PIPE_A.R,PIPE_A.r],PIPE_A.H,dz,dx,dy,
    (z,r,a)=>[r*Math.cos(a),r*Math.sin(a),z]);
  const {R,r,L,e,z0,type}=pipe;
  const point=(x,radius,a)=>[x,e+radius*Math.cos(a),z0+radius*Math.sin(a)];
  if(type==='cylinder'){
    tube('B',[R,r],L,dx,dy,dz,point);
  }else if(type==='sphere'){
    const {u,w}=planeBasis(v);
    add('B',t=>V.add([0,e,z0],V.add(V.mul(u,R*Math.cos(TAU*t)),V.mul(w,R*Math.sin(TAU*t)))));
  }else{
    const angle=Math.atan2(dz,dy), radial=Math.hypot(dy,dz);
    add('B',t=>point(L,R,angle+(Math.abs(dx)<EPS?(t-.5)*Math.PI:t*TAU)));
    if(radial>Math.abs(coneK()*dx)){
      const delta=Math.acos(coneK()*dx/radial);
      for(const sign of [-1,1]) add('B',t=>point(L*(2*t-1),R*t,angle+sign*delta),256,true);
    }
  }
  return paths;
}

// 轮廓和相贯线分开处理。直母线被另一管挡住时在交叉处断开，
// 避免在孔腔内重新起笔，形成多余的直线虚框。自身遮挡的孔壁仍用虚线。
function profileGroup({owner,generator},p,v,top,full){
  const main=owner==='A';
  if(main?insideB(p):insideMain(p)){
    // 正对主体端面时，近端圆边被切掉的部分仍有背面圆边与壁面交线投影。
    return top && main ? 'hiddenEdges' : null;
  }
  if(!rayBlocked(p,v)) return 'visibleEdges';
  // 侧看端面时，隐藏的圆边积聚成直线，不再画一条断面虚线。
  if(!full && main && !generator && Math.abs(v[2])<EPS) return null;
  const blockedByOther=main?crossBlocks:mainBlocks;
  if(!full && generator && blockedByOther(p,v,true)) return null;
  return 'hiddenEdges';
}

// 在参数曲线上细化轮廓切换点。直接取圆弧的弦中点会使其落进实体内。
function splitProfile(path,v,top,runs,full){
  const {owner,at,steps}=path;
  const groupAt=t=>profileGroup(path,at(t),v,top,full);
  let group=groupAt(.5/steps), pts=[at(0)];
  for(let i=1;i<steps;i++){
    const next=groupAt((i+.5)/steps);
    if(group===next){
      if(group) pts.push(at(i/steps));
      continue;
    }
    let lo=(i-.5)/steps, hi=(i+.5)/steps;
    for(let j=0;j<14;j++){
      const mid=(lo+hi)/2;
      if(groupAt(mid)===group) lo=mid;
      else hi=mid;
    }
    const end=at((lo+hi)/2);
    if(group){
      pts.push(end);
      runs[group].push({owner,pts});
    }
    group=next;
    pts=[end];
  }
  if(group){
    pts.push(at(1));
    runs[group].push({owner,pts});
  }
}

// 正对管口且关闭棱线时，各层交线都投在同心圆上。按半径合并极角区间，
// 避免不同起点的虚线彼此填满。这里只构造投影，空间曲线及支数保持不变。
function axialArcs(top){
  const circles=new Map();
  const angle=top ? ([x,y])=>Math.atan2(y,x) : ([,y,z])=>Math.atan2(z-pipe.z0,y-pipe.e);
  for(const {pts,mIn,cap,Rc} of pipeParts){
    if(cap) continue; // 俯视另画端面，横管轴向看圆柱端面弦积聚为点
    const r=top?(mIn?PIPE_A.r:PIPE_A.R):Rc;
    if(!circles.has(r)) circles.set(r,[]);
    const spans=circles.get(r);
    let prev=angle(pts[0]), lo=prev, hi=prev;
    for(let i=1;i<pts.length;i++){
      const t=angle(pts[i]);
      prev=t+TAU*Math.round((prev-t)/TAU);
      lo=Math.min(lo,prev);
      hi=Math.max(hi,prev);
    }
    const start=(lo%TAU+TAU)%TAU, end=start+hi-lo;
    spans.push([start,Math.min(end,TAU)]);
    if(end>TAU) spans.push([0,end-TAU]);
  }
  const arcs=[];
  for(const [r,spans] of circles){
    const merged=[];
    for(const [lo,hi] of spans.sort((a,b)=>a[0]-b[0])){
      const last=merged.at(-1);
      if(last && lo<=last[1]+EPS) last[1]=Math.max(last[1],hi);
      else merged.push([lo,hi]);
    }
    // 0 和 2π 属于同一个接缝。
    if(merged.length>1 && merged[0][0]<EPS && merged.at(-1)[1]>TAU-EPS){
      merged[0][0]=merged.pop()[0]-TAU;
    }
    for(const [lo,hi] of merged){
      if(hi-lo<EPS) continue;
      const n=Math.ceil((hi-lo)*64);
      const pts=Array.from({length:n+1},(_,i)=>{
        const a=lo+(hi-lo)*i/n, u=r*Math.cos(a), w=r*Math.sin(a);
        return top?[u,w,0]:[0,pipe.e+u,pipe.z0+w];
      });
      arcs.push({pts});
    }
  }
  return arcs;
}

// 端面侧看时投影为水平线段。仅在确有可见端边重合时让位给端边。
function addCapLines(runs,parts,v,full){
  const u=([x,y])=>v[1]*x-v[0]*y;
  for(const z of [-PIPE_A.H,PIPE_A.H]){
    const spans=[];
    function add(pts,group){
      const xs=pts.map(u);
      spans.push({lo:Math.min(...xs),hi:Math.max(...xs),group});
    }
    for(const {pts,owner} of runs.visibleEdges){
      if(owner==='A' && pts.every(p=>Math.abs(p[2]-z)<EPS)) add(pts,'edge');
    }
    for(const {pts,cap} of parts){
      if(cap!==Math.sign(z)) continue;
      let start=0, hidden=rayBlocked(pts[0],v);
      for(let i=1;i<pts.length;i++){
        const next=rayBlocked(pts[i],v);
        if(next===hidden && i<pts.length-1) continue;
        if(!hidden || full || pipe.type!=='cylinder'){
          add(pts.slice(start,i+1),hidden?'hidden':'visible');
        }
        start=i;
        hidden=next;
      }
    }
    const cuts=uniqueCuts(spans.flatMap(s=>[s.lo,s.hi]));
    const at=x=>[v[1]*x,-v[0]*x,z];
    let run=null;
    for(let i=1;i<cuts.length;i++){
      const mid=(cuts[i-1]+cuts[i])/2;
      const groups=spans.filter(s=>s.lo<=mid && mid<=s.hi).map(s=>s.group);
      if(!groups.length || groups.includes('edge')){ run=null; continue; }
      const group=groups.includes('visible')?'visible':'hidden';
      if(run?.group!==group){
        run={group,pts:[at(cuts[i-1])]};
        runs[group].push(run);
      }
      run.pts.push(at(cuts[i]));
    }
  }
}

function projectionRuns(v,edges=true,full=false){
  const runs={hiddenEdges:[],visibleEdges:[],hidden:[],visible:[]};
  const [dx,dy,dz]=v;
  const front=Math.hypot(dx,dz)<EPS;
  const top=Math.hypot(dx,dy)<EPS;
  const left=Math.hypot(dy,dz)<EPS;
  if(edges){
    for(const path of profileLines(v)) splitProfile(path,v,top,runs,full);
  }

  const crossEnd=left && pipe.type==='cylinder';
  if(!edges && (top || crossEnd)) runs.hidden.push(...axialArcs(top));
  if(crossEnd) return runs;
  const side=Math.abs(dz)<EPS;
  if(side && pipeParts.some(p=>p.cap)) addCapLines(runs,pipeParts,v,full);

  // 关于视平面对称的两段投影完全重合。只描近侧，避免两段虚线叠成实线。
  const symmetric=(front && !pipe.e) || (left && pipe.type==='sphere');
  for(const {pts,cap} of pipeParts){
    if((top && !cap) || (side && cap)) continue;
    let run=null;
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1], b=pts[i];
      if(symmetric && V.dot(V.add(a,b),v)<-EPS){
        run=null;
        continue;
      }
      const hidden=rayBlocked(a,v);
      // 简图略去隐藏直弦，完整模式保留。
      if(!full && hidden && cap && pipe.type==='cylinder'){
        run=null;
        continue;
      }
      const group=hidden?'hidden':'visible';
      if(!run || run.group!==group){
        run={group,pts:[a]};
        runs[group].push(run);
      }
      run.pts.push(b);
    }
  }
  return runs;
}
