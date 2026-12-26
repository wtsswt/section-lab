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
function profileGroup({owner,generator},p,v,top){
  const main=owner==='A';
  if(main?insideB(p):insideMain(p)){
    // 正对主体端面时，近端圆边被切掉的部分仍有背面圆边与壁面交线投影。
    return top && main ? 'hiddenEdges' : null;
  }
  if(!rayBlocked(p,v)) return 'visibleEdges';
  // 侧看端面时，隐藏的圆边积聚成直线，不再画一条断面虚线。
  if(main && !generator && Math.abs(v[2])<EPS) return null;
  const blockedByOther=main?crossBlocks:mainBlocks;
  if(generator && blockedByOther(p,v,true)) return null;
  return 'hiddenEdges';
}

// 在参数曲线上细化轮廓切换点。直接取圆弧的弦中点会使其落进实体内。
function splitProfile(path,v,top,runs){
  const {owner,at,steps}=path;
  const groupAt=t=>profileGroup(path,at(t),v,top);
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

function projectionRuns(v,edges=true){
  const runs={hiddenEdges:[],visibleEdges:[],hidden:[],visible:[]};
  const [dx,dy,dz]=v;
  const front=Math.hypot(dx,dz)<EPS;
  const top=Math.hypot(dx,dy)<EPS;
  const left=Math.hypot(dy,dz)<EPS;
  if(edges){
    for(const path of profileLines(v)) splitProfile(path,v,top,runs);
  }

  // 关于视平面对称的两段投影完全重合。只描近侧，避免两段虚线叠成实线。
  const symmetric=(front && !pipe.e) || (left && pipe.type==='sphere');
  for(const {pts,cap} of pipeParts){
    if(edges && top && !cap) continue; // 主体壁面交线与端面内外圆重合
    if(edges && left && pipe.type==='cylinder') continue; // 从体管口同理
    if(cap && Math.abs(dz)<EPS && edges) continue; // 侧看端面时由端边表达
    let run=null;
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1], b=pts[i];
      if(symmetric && V.dot(V.add(a,b),v)<-EPS){
        run=null;
        continue;
      }
      const hidden=rayBlocked(a,v);
      // 圆柱与端面相交的弦参与求解和计数，只标出可见弦。
      if(hidden && cap && pipe.type==='cylinder'){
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
