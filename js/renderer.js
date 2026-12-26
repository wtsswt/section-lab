'use strict';

// CSS 是界面与画布共用的配色来源。导出的模型 PNG 也保留画布底色。
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
function readPalette(){
  const style=getComputedStyle(document.documentElement);
  const names=['board','edge','cross','cut','hidden','ink','secondary','muted','grid','grid-major','live'];
  return Object.fromEntries(names.map(name=>[name,style.getPropertyValue('--'+name).trim()]));
}
let palette=readPalette();

/* 相机 / 投影 */
function makeCam(w,h,ortho){
  const yaw=state.yaw*DEG, pitch=state.pitch*DEG;
  const cy=Math.cos(yaw),  sy=Math.sin(yaw);
  const cp=Math.cos(pitch), sp=Math.sin(pitch);
  const eye=[state.dist*cp*cy, state.dist*cp*sy, state.dist*sp];
  /* 基向量直接按 yaw / pitch 解析写出，不再 cross(f,up) 再归一化。
     原来靠「|f·z| 超过 0.995 就把 up 换成 y 轴」躲奇异点，代价是越过
     84.3° 那一瞬整个画面滚 90°——从侧面斜着往俯视拖，会突然"啪"地吸过去。
     解析式在 pitch = ±90 处依然连续，俯视时 yaw 只剩面内旋转这一个自由度，
     本来就该这样转。 */
  const f=[-cp*cy, -cp*sy, -sp];
  const r=[-sy, cy, 0];
  const u=[-sp*cy, -sp*sy, cp];
  // 正交模式：投影像素比例 = 透视在视点处的比例，尺寸一致但去除近大远小
  const base=Math.min(w,h)*(w<480 ? 1.15 : 1.34);
  return {eye,f,r,u,focal: ortho? base/Math.max(state.dist,.1) : base, ortho:!!ortho, cx:w/2, cy:h*0.5};
}
function proj(cam,p){
  const q=V.sub(p,cam.eye);
  const z=V.dot(q,cam.f);
  if(cam.ortho){
    return {x:cam.cx+V.dot(q,cam.r)*cam.focal, y:cam.cy-V.dot(q,cam.u)*cam.focal, z};
  }
  const k=cam.focal/Math.max(z,0.05);
  return {x:cam.cx+V.dot(q,cam.r)*k, y:cam.cy-V.dot(q,cam.u)*k, z};
}

/* 相机飞行：点视角按钮时从当前角度补间到目标角度，而不是瞬移。
   瞬移最难受的不是"跳"，而是接着拖动时判不清自己是从哪个方向开始的。 */
let camFly=null;
const easeOut=t=>1-Math.pow(1-t,3);

function flyTo(preset, ms){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){
    stopFly();
    Object.assign(state,preset);
    markDirty();
    return;
  }
  const dist = preset.dist!==undefined ? preset.dist : state.dist;
  const dy=((preset.yaw-state.yaw+540)%360)-180;         // yaw 走最短的一侧
  camFly={t0:performance.now(), ms:ms||380,
          y0:state.yaw, p0:state.pitch, d0:state.dist,
          y1:state.yaw+dy, p1:preset.pitch, d1:dist};
  fastRender=true;                                       // 补间过程先降网格密度
  markDirty();
}
function stepFly(now){
  if(!camFly) return false;
  const k=Math.min(1,(now-camFly.t0)/camFly.ms), e=easeOut(k);
  state.yaw   = camFly.y0+(camFly.y1-camFly.y0)*e;
  state.pitch = camFly.p0+(camFly.p1-camFly.p0)*e;
  state.dist  = camFly.d0+(camFly.d1-camFly.d0)*e;
  if(k>=1){ camFly=null; fastRender=false; markDirty(); }  // 落地这一帧补满精度
  return true;
}
function stopFly(){ if(camFly){ camFly=null; fastRender=false; } }
/* ---------- 立体绘制 ---------- */
function tubeFrame(axis){
  const a=V.norm(axis);
  const helper = Math.abs(a[2])<0.9 ? [0,0,1] : [1,0,0];
  const e1=V.norm(V.cross(helper,a));
  const e2=V.cross(a,e1);
  return {a,e1,e2};
}

/* 用另一实体的内部区域裁剪面片：逐边二分求交点，切边与真实相贯线一致。
   直接按面片中心跳过会留下方块状缺口（转动视角时像马赛克），这里改真裁剪。 */
function clipPolyBy(pts, inside){
  const n=pts.length, out=[];
  const flags=pts.map(inside);
  if(!flags.includes(true)) return pts;
  if(!flags.includes(false)) return out;
  for(let i=0;i<n;i++){
    const a=pts[i], b=pts[(i+1)%n];
    const ia=flags[i], ib=flags[(i+1)%n];
    if(!ia) out.push(a);
    if(ia!==ib){
      let l=0, r=1;
      for(let k=0;k<22;k++){
        const m=(l+r)/2;
        const p=[a[0]+(b[0]-a[0])*m, a[1]+(b[1]-a[1])*m, a[2]+(b[2]-a[2])*m];
        if(inside(p)===ia) l=m; else r=m;
      }
      const m=(l+r)/2;
      out.push([a[0]+(b[0]-a[0])*m, a[1]+(b[1]-a[1])*m, a[2]+(b[2]-a[2])*m]);
    }
  }
  return out;
}

// 一条母线方向上相邻的格子共用端点。预览只合并连续、未裁切的共面格子，
// 孔口附近保留逐格裁剪。静止和导出逐面排序，避免长条跨越其他面的深度。
function addWall(faces,n,count,pairAt,holes,preview){
  let [a,b]=pairAt(0), strip=null;
  for(let i=1;i<=count;i++){
    const [d,c]=pairAt(i);
    const cell=[a,b,c,d];
    const pts=holes ? clipPolyBy(cell,holes) : cell;
    if(strip && pts===cell){
      strip[2]=c;
      strip[3]=d;
    }else{
      if(pts.length>=3) faces.push({pts,n});
      strip=preview && pts===cell ? pts : null;
    }
    a=d;
    b=c;
  }
}

/* 造一段管：外壁半径 R；inner > 0 时再补一圈同轴内壁与两端环形端面，就是圆筒。
   每张面片按自己的法向着色，内壁法向朝轴线，着色天然偏暗，看得出是个孔。 */
function tubeMesh(center, axis, R, halfLen, N, nSeg, holes, inner, preview){
  const {a,e1,e2}=tubeFrame(axis);
  const Ri = inner>0 ? inner : 0;
  const pt=(rad,t,s)=>{
    const c=Math.cos(t), sn=Math.sin(t);
    return [center[0]+rad*(c*e1[0]+sn*e2[0])+a[0]*s,
            center[1]+rad*(c*e1[1]+sn*e2[1])+a[1]*s,
            center[2]+rad*(c*e1[2]+sn*e2[2])+a[2]*s];
  };
  const quads=[];
  const walls = Ri>0 ? [[R,1],[Ri,-1]] : [[R,1]];
  for(const [rad,sg] of walls){
    for(let i=0;i<N;i++){
      const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N, tm=(t0+t1)/2;
      const nrm=[sg*(Math.cos(tm)*e1[0]+Math.sin(tm)*e2[0]),
                 sg*(Math.cos(tm)*e1[1]+Math.sin(tm)*e2[1]),
                 sg*(Math.cos(tm)*e1[2]+Math.sin(tm)*e2[2])];
      addWall(quads,nrm,nSeg,k=>{
        const s=-halfLen+2*halfLen*k/nSeg;
        return [pt(rad,t0,s),pt(rad,t1,s)];
      },holes,preview);
    }
  }

  /* 两端封口。侧壁单独存在时，正对轴线看过去整段管子会退化成一条线，
     里面什么都看不见，像画漏了——补上端面才是一只实心管。
     圆筒封成环形端面，筒孔不封，端面上那圈内圆就是孔口。 */
  const nCap=Math.max(2,Math.round(N/24));
  const nRing=Ri>0 ? Math.max(2,Math.round(nCap*(1-Ri/R))+1) : nCap;
  for(const s of [halfLen,-halfLen]){
    const sg=s>0?1:-1;
    const nrm=[a[0]*sg, a[1]*sg, a[2]*sg];
    for(let i=0;i<N;i++){
      const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N;
      for(let k=0;k<nRing;k++){
        const r0=Ri+(R-Ri)*k/nRing, r1=Ri+(R-Ri)*(k+1)/nRing;
        let poly=[pt(r0,t0,s), pt(r1,t0,s), pt(r1,t1,s), pt(r0,t1,s)];
        if(holes){
          poly=clipPolyBy(poly,holes);
          if(poly.length<3) continue;
        }
        quads.push({pts:poly,n:nrm});
      }
    }
  }
  return quads;
}

/* 造一个圆锥：锥顶在 center − a·halfLen，底圆（半径 R）在 center + a·halfLen。
   锥面用二维网格铺面片，底圆补一块圆盘——正对轴线看时要能看到那块底面，
   否则锥体会像一个空心喇叭。 */
function coneMesh(center, axis, R, halfLen, N, nSeg, holes, preview){
  const {a,e1,e2}=tubeFrame(axis);
  const k=R/(2*halfLen);
  const pt=(t,s)=>{
    const r=k*(s+halfLen), c=Math.cos(t), sn=Math.sin(t);
    return [center[0]+r*(c*e1[0]+sn*e2[0])+a[0]*s,
            center[1]+r*(c*e1[1]+sn*e2[1])+a[1]*s,
            center[2]+r*(c*e1[2]+sn*e2[2])+a[2]*s];
  };
  const quads=[];
  for(let i=0;i<N;i++){
    const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N, tm=(t0+t1)/2;
    const nrm=V.norm([-k*a[0]+Math.cos(tm)*e1[0]+Math.sin(tm)*e2[0],
                      -k*a[1]+Math.cos(tm)*e1[1]+Math.sin(tm)*e2[1],
                      -k*a[2]+Math.cos(tm)*e1[2]+Math.sin(tm)*e2[2]]);
    addWall(quads,nrm,nSeg,j=>{
      const s=-halfLen+2*halfLen*j/nSeg;
      return [pt(t0,s),pt(t1,s)];
    },holes,preview);
  }

  // 底圆盘：平的那一块，半径从 0 到 R 都落在 s = halfLen 这个平面上
  const nCap=Math.max(2,Math.round(N/24));
  const nrm=[a[0],a[1],a[2]];
  const ptCap=(r,t)=>[center[0]+r*(Math.cos(t)*e1[0]+Math.sin(t)*e2[0])+a[0]*halfLen,
                      center[1]+r*(Math.cos(t)*e1[1]+Math.sin(t)*e2[1])+a[1]*halfLen,
                      center[2]+r*(Math.cos(t)*e1[2]+Math.sin(t)*e2[2])+a[2]*halfLen];
  for(let i=0;i<N;i++){
    const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N;
    for(let j=0;j<nCap;j++){
      const r0=R*j/nCap, r1=R*(j+1)/nCap;
      let poly=[ptCap(r0,t0), ptCap(r1,t0), ptCap(r1,t1), ptCap(r0,t1)];
      if(holes){
        poly=clipPolyBy(poly,holes);
        if(poly.length<3) continue;
      }
      quads.push({pts:poly,n:nrm});
    }
  }
  return quads;
}

// 在填色之后描线。每段虚线的两侧留窄底边，间隙保持透明。
function strokeIntersection(ctx,visible,compact=false){
  const width=compact ? (visible?2:1.55) : (visible?2.8:2.2);
  ctx.save();
  ctx.lineCap=visible?'round':'butt';
  ctx.lineJoin='round';
  ctx.setLineDash(visible?[]:compact?[4,3]:[7,4.5]);
  ctx.lineWidth=width+(compact?1:1.8);
  ctx.strokeStyle=hexA(palette.board,.92);
  ctx.stroke();
  ctx.lineWidth=width;
  ctx.strokeStyle=visible?palette.cut:palette.hidden;
  ctx.stroke();
  ctx.restore();
}

// 可见接触点实心，被挡的接触点空心。图纸与两种交线模式共用。
function drawContact(ctx,{x,y},radius,blocked,sheet=false){
  ctx.save();
  ctx.beginPath();
  ctx.arc(x,y,radius,0,TAU);
  ctx.fillStyle=blocked?(sheet?'#f8f5ec':palette.board):(sheet?'#946719':palette.cut);
  ctx.fill();
  if(blocked){
    ctx.setLineDash([]);
    ctx.lineWidth=1.5;
    ctx.strokeStyle=sheet?'#8c5136':palette.hidden;
    ctx.stroke();
  }
  ctx.restore();
}

function drawPipeLines(ctx,toEye,project,compact,edges,features){
  const runs=projectionRuns(toEye,edges,state.fullLines);
  ctx.save();
  ctx.lineJoin='round';
  function paint(group){
    // 同组交线共用描边，避免后一段的底边在接缝处盖掉前一段。
    const curve=group==='hidden' || group==='visible';
    if(curve) ctx.beginPath();
    for(const run of runs[group]){
      if(!curve) ctx.beginPath();
      run.pts.forEach((p,i)=>{
        const {x,y}=project(p);
        if(i) ctx.lineTo(x,y);
        else ctx.moveTo(x,y);
      });
      if(curve) continue;
      const hidden=group==='hiddenEdges';
      ctx.setLineDash(hidden ? (compact?[3,3]:[5,4]) : []);
      ctx.lineWidth=hidden ? (compact?1.15:1.4) : (compact?1.55:1.8);
      ctx.strokeStyle=run.owner==='A' ? palette.edge : palette.cross;
      ctx.stroke();
    }
    if(curve) strokeIntersection(ctx,group==='visible',compact);
  }
  paint('hiddenEdges');
  paint('hidden');
  paint('visibleEdges');
  paint('visible');
  ctx.setLineDash([]);
  for(const p of pipeContacts){
    drawContact(ctx,project(p),compact?2.5:4,rayBlocked(p,toEye));
  }
  if(features){
    for(const {p} of pipeFeat){
      if(rayBlocked(p,toEye)) continue;
      const q=project(p);
      ctx.beginPath(); ctx.arc(q.x,q.y,3.2,0,TAU);
      ctx.fillStyle=palette.board; ctx.fill();
      ctx.strokeStyle=palette.cut;
      ctx.lineWidth=1.8; ctx.stroke();
    }
  }
  ctx.restore();
}

/* 实体着色：每个立体先画进自己的离屏画布，层内一律用不透明色（同色描边收边），
   相邻面片之间不会漏出背景——逐片半透明填色时，片与片的交界漏 1px 背景，
   密排起来就是一层网格状的马赛克。整层再按统一透明度合成，主体仍可透出后面的从体。 */
function surfaceRGB(key){
  const hex=key==='A'?palette.edge:palette.cross;
  return hex.slice(1).match(/../g).map(pair=>parseInt(pair,16));
}
const layerBuf={A:null,B:null};
function layerCtx(key,scale){
  const w=Math.round(W*scale), h=Math.round(H*scale);
  const cv=layerBuf[key] ??= document.createElement('canvas');
  if(cv.width!==w || cv.height!==h){ cv.width=w; cv.height=h; }
  const g=cv.getContext('2d');
  g.setTransform(1,0,0,1,0,0);
  g.clearRect(0,0,w,h);
  g.setTransform(scale,0,0,scale,0,0);
  return g;
}
function paintTubeLayer(key,quads,cam,scale){
  const g=layerCtx(key,scale), base=surfaceRGB(key);
  const vd=V.mul(cam.f,-1);
  const order=quads.map(face=>{
    const pts=face.pts.map(p=>proj(cam,p));
    let sum=0;
    for(const p of pts) sum+=p.z;
    return {pts,z:sum/pts.length,n:face.n};
  }).sort((a,b)=>b.z-a.z);
  g.lineWidth=2;
  for(const q of order){
    const k=0.44+0.56*Math.max(0,V.dot(q.n,vd));
    const col=`rgb(${Math.round(base[0]*k)},${Math.round(base[1]*k)},${Math.round(base[2]*k)})`;
    g.beginPath();
    q.pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));
    g.closePath();
    g.fillStyle=col; g.fill();
    g.strokeStyle=col; g.stroke();   // 同色描边盖住相邻面片之间 1px 的缝
  }
}
/* 球的投影就是圆，用径向渐变直接着到层里：比逐面片平涂顺，也没有纬度带 */
function paintBallLayer(key,center,R,cam,scale){
  const g=layerCtx(key,scale), base=surfaceRGB(key);
  const c=proj(cam,center), r=R*cam.focal;
  const grad=g.createRadialGradient(c.x-r*0.30,c.y-r*0.34,r*0.05,c.x,c.y,r*1.02);
  const mix=k=>`rgb(${Math.round(base[0]*k)},${Math.round(base[1]*k)},${Math.round(base[2]*k)})`;
  grad.addColorStop(0,mix(1));
  grad.addColorStop(0.60,mix(0.72));
  grad.addColorStop(1,mix(0.40));
  g.beginPath(); g.arc(c.x,c.y,r,0,Math.PI*2);
  g.fillStyle=grad; g.fill();
  g.strokeStyle=hexA(palette.cross,.34); g.lineWidth=1.2; g.stroke();
}

// 沿任意屏幕方向计算两实体投影的并集范围，圆锥取锥顶和底圆两端。
function pipeExtent([x,y,z]){
  const main=PIPE_A.H*Math.abs(z)+PIPE_A.R*Math.hypot(x,y);
  const center=pipe.e*y+pipe.z0*z;
  const axial=pipe.L*x, radial=pipe.R*Math.hypot(y,z);
  let lo,hi;
  if(pipe.type==='cone'){
    lo=Math.min(-axial,axial-radial);
    hi=Math.max(-axial,axial+radial);
  }else{
    hi=pipe.type==='sphere'?pipe.R:Math.abs(axial)+radial;
    lo=-hi;
  }
  return [Math.min(-main,center+lo),Math.max(main,center+hi)];
}

function makePierceCam(){
  const cam=makeCam(W,H,true);
  const [left,right]=pipeExtent(cam.r), [bottom,top]=pipeExtent(cam.u);
  const upper=document.querySelector('.stage-head').offsetHeight;
  const lower=document.getElementById('viewSeg').offsetTop-10;
  // 只约束初始比例，保留滚轮和双指主动放大的能力。
  const fit=Math.min((W-28)/(right-left),Math.max(1,lower-upper)/(top-bottom));
  cam.focal=Math.min(cam.focal,fit*CAM_PRESETS.iso.dist/state.dist);
  cam.cx=W/2-(left+right)*cam.focal/2;
  cam.cy=(upper+lower+(top+bottom)*cam.focal)/2;
  return cam;
}

// 每次重新求解都会生成新的 pipeParts。只保留当前参数的预览网格，
// 转动、缩放和相机补间共用三维顶点，遮挡与着色仍按当前观察方向计算。
let previewMesh=null;
function pipeMesh(preview){
  if(preview && previewMesh?.parts===pipeParts) return previewMesh;
  const scale=preview ? 0.55 : 1;
  const steps=n=>Math.round(n*scale);
  const A=tubeMesh([0,0,0],[0,0,1],PIPE_A.R,PIPE_A.H,steps(96),steps(34),insideB,PIPE_A.r,preview);
  const center=[0,pipe.e,pipe.z0];
  let B=null;
  if(pipe.type==='cone'){
    B=coneMesh(center,[1,0,0],pipe.R,pipe.L,steps(88),steps(44),insideMain,preview);
  }else if(pipe.type==='cylinder'){
    B=tubeMesh(center,[1,0,0],pipe.R,pipe.L,steps(56),steps(24),insideMain,pipe.r,preview);
  }
  const mesh={parts:pipeParts,A,B};
  previewMesh=preview ? mesh : null;
  return mesh;
}

function renderPierce(ctx,preview){
  const cam=makePierceCam();
  const {A,B}=pipeMesh(preview);
  const isBall=pipe.type==='sphere';
  // 拖动时只降低半透明底色的分辨率。交线、虚线与标记始终在主画布原分辨率描绘。
  const scale=preview ? 1 : DPR;
  paintTubeLayer('A',A,cam,scale);
  if(isBall) paintBallLayer('B',[0,pipe.e,pipe.z0],pipe.R,cam,scale);
  else paintTubeLayer('B',B,cam,scale);

  // 球比主体大时会成片压住主体的壁，所以球画在壁的下面（透过壁看球）；
  // 从体是细圆柱时反过来，管子的近侧表面本来就在壁的前面
  ctx.save();
  if(isBall){
    ctx.globalAlpha=0.30; ctx.drawImage(layerBuf.B,0,0,W,H);
    ctx.globalAlpha=0.25; ctx.drawImage(layerBuf.A,0,0,W,H);
  }else{
    ctx.globalAlpha=0.25; ctx.drawImage(layerBuf.A,0,0,W,H);
    // 圆锥的体量大，压得太实会把主体的壁整片盖掉，透明度再低一档
    ctx.globalAlpha=pipe.type==='cone'?0.18:0.24; ctx.drawImage(layerBuf.B,0,0,W,H);
  }
  ctx.restore();

  drawPipeLines(ctx,V.mul(cam.f,-1),p=>proj(cam,p),false,state.showEdges,true);
  drawAxis(ctx,cam);
}
/* 主视图渲染 */
const view = document.getElementById('view');
const vctx = view.getContext('2d');
let W=0,H=0,DPR=1;

function resize(){
  const r = view.getBoundingClientRect();
  DPR = Math.min(window.devicePixelRatio||1, 2);
  W = Math.max(1,Math.round(r.width));
  H = Math.max(1,Math.round(r.height));
  view.width = Math.round(W*DPR);
  view.height = Math.round(H*DPR);
  vctx.setTransform(DPR,0,0,DPR,0,0);

  drawOrtho();
  markDirty();
}

function drawAmbient(ctx,w,h){
  ctx.save();
  ctx.fillStyle=palette.board;
  ctx.fillRect(0,0,w,h);
  // 方格线与导出的 PNG 一同绘制。
  for(const step of [24,120]){
    ctx.strokeStyle=step===24 ? palette.grid : palette['grid-major'];
    ctx.lineWidth=1;
    ctx.beginPath();
    for(let x=Math.round(w/2)%step+.5;x<w;x+=step){
      ctx.moveTo(x,0);ctx.lineTo(x,h);
    }
    for(let y=Math.round(h/2)%step+.5;y<h;y+=step){
      ctx.moveTo(0,y);ctx.lineTo(w,y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/* 坐标轴图例
   图例必须是立体图里那个坐标系的正投影，不能"为了好看"改长度，否则和画面就对不上：
     · 屏幕方向 = (v·r, −v·u)，投影长度 ∝ |(v·r, v·u)| = sin(v 与视线夹角)
     · 三根轴两两正交，mag² 之和恒为 2，最长者恒 ≥ 0.816；
       以最长轴为基准归一，图例外框不随转动呼吸，但三根轴之间的长短比是真实的
     · 明暗随 depth 用 tanh 连续过渡（指向观察者亮、背向暗），不设 depth=0 的硬阈值，
       否则拖过正侧方向时整根轴会"啪"地跳一下
     · 与视线夹角很小时按制图惯例变成空心圆，箭头与圆之间用 smoothstep 交叉淡入淡出，
       中间没有突变点；轴序仍按 depth 排，指向观察者的压在最上面 */
const AXIS_DEFS=[
  {v:[1,0,0], get hex(){return palette.edge}, label:'X'},
  {v:[0,1,0], get hex(){return palette.live}, label:'Y'},
  {v:[0,0,1], get hex(){return palette.cut}, label:'Z'}
];
function hexA(hex,a){
  const n=parseInt(hex.slice(1),16);
  return 'rgba('+(n>>16&255)+','+(n>>8&255)+','+(n&255)+','+a+')';
}
const sstep=(e0,e1,x)=>{ const t=clamp((x-e0)/(e1-e0),0,1); return t*t*(3-2*t); };

function drawAxis(ctx,cam){
  const L  = clamp(Math.min(W,H)*0.072, 18, 30);
  const ringR = Math.max(L*1.52, L+15);      // 环要包住最远的字母，否则会从字中间穿过去
  const R  = ringR*1.06;
  const ox = Math.max(W<520?44:56, R+10);    // 窄画布上也要给圆环留出边距
  // 万一避让值大过画布高（控制条几乎盖满画布），宁可让图例压一点控制条，也不能被顶到画布外
  const oy = Math.max(R+10, Math.min(H-58, H-R-8));

  ctx.save();

  // 底衬：极淡的暗圆 + 一道细环，只为把字母从网格里托出来，不构成色块
  const bg=ctx.createRadialGradient(ox,oy,0,ox,oy,R);
  bg.addColorStop(0,hexA(palette.board,.70));
  bg.addColorStop(.60,hexA(palette.board,.40));
  bg.addColorStop(1,hexA(palette.board,0));
  ctx.fillStyle=bg;
  ctx.beginPath(); ctx.arc(ox,oy,R,0,Math.PI*2); ctx.fill();
  ctx.strokeStyle=hexA(palette.edge,.07); ctx.lineWidth=1;
  ctx.beginPath(); ctx.arc(ox,oy,ringR,0,Math.PI*2); ctx.stroke();

  ctx.font='600 '+Math.round(clamp(L*0.40,9,11))+'px ui-monospace,Menlo,monospace';
  ctx.textAlign='center'; ctx.textBaseline='middle';

  const put=(txt,x,y,hex,fade)=>{                 // 带描边的字母
    ctx.lineWidth=3; ctx.lineJoin='round';
    ctx.strokeStyle=hexA(palette.board,.92);
    ctx.strokeText(txt,x,y);
    ctx.fillStyle=hexA(hex,.80*fade+.14);
    ctx.fillText(txt,x,y);
  };

  const items=AXIS_DEFS.map(a=>{
    const sx= V.dot(a.v,cam.r), sy=-V.dot(a.v,cam.u);
    const mag=Math.hypot(sx,sy);                  // 0 = 与视线平行
    return {hex:a.hex,label:a.label,mag,
            ux: mag>1e-6? sx/mag:0, uy: mag>1e-6? sy/mag:-1,
            depth: -V.dot(a.v,cam.f)};            // >0 指向观察者
  }).sort((p,q)=>p.depth-q.depth);

  const maxMag = Math.max(items[0].mag, items[1].mag, items[2].mag) || 1;
  const k = L/maxMag;                             // 最长的那根轴恰好 L，其余按真实比例缩短

  const labels=[];
  for(const a of items){
    // 明暗连续：depth 0 处约 0.78，正对观察者 1.0，背向 0.57，没有跳变
    const fade = 0.57 + 0.43*(0.5+0.5*Math.tanh(a.depth*2.3));
    const len  = a.mag*k;
    const ha   = sstep(0.055,0.20,a.mag);         // 箭头 / 轴线权重
    const ca   = 1-ha;                            // 空心圆权重
    const cr   = clamp(L*0.17,4.6,5.3)*(0.88+0.12*fade);

    if(ca>0.01){                                  // 垂直纸面：空心圆
      ctx.beginPath(); ctx.arc(ox,oy,cr,0,Math.PI*2);
      ctx.fillStyle=hexA(a.hex,(.09*fade+.01)*ca); ctx.fill();
      if(ca>0.02){
        ctx.strokeStyle=hexA(a.hex,.72*fade*ca); ctx.lineWidth=1.2; ctx.stroke();
      }
    }
    if(ha>0.01){
      const al=clamp(L*0.26,5.6,7.8)*clamp(a.mag/0.45,0.30,1), aw=al*0.42;   // 短轴上别让小箭头比轴还显眼
      const tx=ox+a.ux*len, ty=oy+a.uy*len;
      const px=-a.uy, py=a.ux;                    // 轴的法向，用来摆箭头两翼

      const g=ctx.createLinearGradient(ox,oy,tx,ty);
      g.addColorStop(0,hexA(a.hex,.14*ha*fade));
      g.addColorStop(1,hexA(a.hex,.94*ha*fade));
      ctx.strokeStyle=g; ctx.lineWidth=1.6; ctx.lineCap='round';
      ctx.beginPath();
      ctx.moveTo(ox,oy);
      ctx.lineTo(tx-a.ux*al*0.62, ty-a.uy*al*0.62); // 收在箭头根部，避免线头戳出箭尖
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(tx,ty);
      ctx.lineTo(tx-a.ux*al+px*aw, ty-a.uy*al+py*aw);
      ctx.lineTo(tx-a.ux*al-px*aw, ty-a.uy*al-py*aw);
      ctx.closePath();
      ctx.fillStyle=hexA(a.hex,.94*ha*fade);
      ctx.fill();

      labels.push({t:a.label,x:tx+a.ux*(al+2.8),y:ty+a.uy*(al+2.8),hex:a.hex,fade});
    }else{
      labels.push({t:a.label,x:ox+cr*.72+5,y:oy-cr*.72-5,hex:a.hex,fade});
    }
  }

  /* 字母避让：三根轴长短不一时，短轴的字母可能贴到长轴字母上。
     锚点近于 MIN 就沿连线各退一半，迭代三次足够收敛——只挪字，不改轴向。 */
  const MIN=Math.max(12,L*0.48);
  for(let it=0;it<3;it++){
    for(let i=0;i<labels.length;i++){
      for(let j=i+1;j<labels.length;j++){
        const p=labels[i], q=labels[j];
        let dx=q.x-p.x, dy=q.y-p.y, d=Math.hypot(dx,dy);
        if(d>=MIN) continue;
        if(d<0.01){ dx=1; dy=0; d=1; }
        const kk=(MIN-d)/2/d;
        p.x-=dx*kk; p.y-=dy*kk; q.x+=dx*kk; q.y+=dy*kk;
      }
    }
  }
  for(const l of labels){
    put(l.t, clamp(l.x,8,W-8), clamp(l.y,9,H-9), l.hex, l.fade);
  }

  // 原点
  ctx.beginPath(); ctx.arc(ox,oy,1.7,0,Math.PI*2);
  ctx.fillStyle=hexA(palette.ink,.6); ctx.fill();
  ctx.restore();
}

function render(preview=false){
  const ctx=vctx;
  ctx.clearRect(0,0,W,H);
  drawAmbient(ctx,W,H);
  if(state.mode==='pierce'){ renderPierce(ctx,preview); return; }
  if(!solid) return;

  /* 与相贯模式一致，截面也用平行投影。透视会让近侧棱比远侧棱长，
     主视图里正方体成了前大后小的梯形——而工程三视图要的是前后棱重影。
     平行投影下 6 条棱只剩 3 组可见线，长对正/高平齐才对得上右侧三视图。 */
  const cam = makeCam(W,H,true);
  const vd  = V.mul(cam.f,-1);                            // 指向观察者的视线方向
  const P = solid.verts.map(p=>proj(cam,p));
  const faceDepth = solid.centers.map((c,i)=>proj(cam,c).z);
  const order = solid.faces.map((f,i)=>i).sort((a,b)=>faceDepth[b]-faceDepth[a]);

  /* 朝向判定用视线方向而不是 eye-面心：平行投影下没有"视点"，
     用有限远的 eye 会让接近侧影的面时正时反，轮廓边跟着闪。 */
  const facing = solid.centers.map((c,i)=>V.dot(solid.normals[i],vd) > 0);

  // —— 背面填充
  ctx.save();
  for(const fi of order){
    if(facing[fi]) continue;
    const f=solid.faces[fi], pts=f.map(i=>P[i]);
    ctx.beginPath();
    pts.forEach((p,k)=>k?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();
    ctx.fillStyle=hexA(palette.edge,.07);
    ctx.fill();
  }
  // —— 切割平面（半透明面片）
  if(state.showPlane){
    const pl = planeOf();
    const {u,w}=planeBasis(pl.n);
    const O=V.mul(pl.n,pl.d);
    const S=1.72;
    const corners=[[-S,-S],[S,-S],[S,S],[-S,S]].map(([a,b])=>{
      return proj(cam, V.add(O, V.add(V.mul(u,a),V.mul(w,b))));
    });
    ctx.beginPath();
    corners.forEach((p,k)=>k?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();
    ctx.fillStyle=hexA(palette.cut,.05);
    ctx.fill();
    ctx.setLineDash([4,5]);
    ctx.strokeStyle=hexA(palette.cut,.48);
    ctx.lineWidth=1;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // —— 正面填充
  for(const fi of order){
    if(!facing[fi]) continue;
    const f=solid.faces[fi], pts=f.map(i=>P[i]);
    ctx.beginPath();
    pts.forEach((p,k)=>k?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();
    ctx.fillStyle=hexA(palette.edge,.12);
    ctx.fill();
  }

  // —— 棱线
  if(state.showEdges){
    for(const e of solid.edges){
      const A=solid.verts[e.a], B=solid.verts[e.b];
      const toEye=vd;
      let vis=false;
      if(e.f.length){
        vis = e.f.some(fi=>V.dot(solid.normals[fi],toEye)>0);
      }
      const sil = e.f.length>1 && facing[e.f[0]] !== facing[e.f[1]];
      let alpha;
      if(solid.smooth){
        // 回转面只留轮廓线与锐边。球没有真正的棱：纬圈相邻面的夹角正好卡在 9° 阈值上，
        // 会被当成"锐边"露出一圈圈纬线，所以球的阈值放高，只画轮廓
        const sharpLim = solid.key==='sphere' ? 25 : 9;
        alpha = sil ? 0.85 : (e.angle>sharpLim ? 0.2 : 0);
      }
      else alpha = vis ? 0.85 : 0.33;
      if(alpha<=0) continue;
      ctx.strokeStyle = hexA(palette.edge,alpha);
      ctx.lineWidth = (vis||sil) ? 1.05 : 0.8;
      ctx.beginPath();
      ctx.moveTo(P[e.a].x,P[e.a].y);
      ctx.lineTo(P[e.b].x,P[e.b].y);
      ctx.stroke();
    }
  }

  // —— 对比截面（虚线参考）
  if(state.compare && compareSec && compareSec.pts.length>1){
    ctx.save();
    ctx.setLineDash([3,4]);
    ctx.strokeStyle=hexA(palette.ink,.5);
    ctx.lineWidth=1;
    ctx.beginPath();
    compareSec.pts.forEach((p,k)=>{
      const q=proj(cam,p);
      k?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);
    });
    ctx.closePath(); ctx.stroke();
    ctx.restore();
  }

  // —— 截面
  if(section && section.pts.length>1){
    const sp = section.pts.map(p=>proj(cam,p));
    ctx.beginPath();
    sp.forEach((p,k)=>k?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();
    ctx.fillStyle=hexA(palette.cut,.24);
    ctx.fill();
    ctx.strokeStyle=hexA(palette.cut,.9);
    ctx.lineWidth=1.5;
    ctx.stroke();

    // 顶点 / 截交线特征点
    if(section.curve && section.axes){
      const ax=section.axes, {O,u,w}=section;
      const fp=[ax.major.pmax, ax.major.pmin, ax.minor.pmax, ax.minor.pmin];
      for(const q of fp){
        const P3=V.add(O, V.add(V.mul(u,q[0]), V.mul(w,q[1])));
        const s=proj(cam,P3);
        ctx.beginPath(); ctx.arc(s.x,s.y,3.4,0,Math.PI*2);
        ctx.fillStyle=hexA(palette.board,.6); ctx.fill();
        ctx.strokeStyle=hexA(palette.cut,.95); ctx.lineWidth=1.5; ctx.stroke();
      }
    } else if(section.pts.length<=160 && !section.circle){
      for(const p of sp){
        ctx.fillStyle=hexA(palette.cut,.95);
        ctx.fillRect(p.x-1.8,p.y-1.8,3.6,3.6);
      }
    }
    // 截面轮廓微光
    ctx.strokeStyle=hexA(palette.cut,.22);
    ctx.lineWidth=3;
    ctx.stroke();
  }

  // —— 旋转点标记：平面绕它转，给个准星，不然看不出平面钉在哪
  if(state.pivot!==0){
    const Pv=pivotOf().p, q=proj(cam,Pv);
    ctx.beginPath(); ctx.moveTo(q.x-9,q.y); ctx.lineTo(q.x+9,q.y);
    ctx.moveTo(q.x,q.y-9); ctx.lineTo(q.x,q.y+9);
    ctx.strokeStyle=hexA(palette.cut,.42); ctx.lineWidth=1; ctx.stroke();
    ctx.beginPath(); ctx.arc(q.x,q.y,4.2,0,Math.PI*2);
    ctx.fillStyle=hexA(palette.board,.78); ctx.fill();
    ctx.strokeStyle=hexA(palette.cut,.95); ctx.lineWidth=1.4; ctx.stroke();
    ctx.font='9px ui-monospace,Menlo,monospace';
    ctx.fillStyle=hexA(palette.cut,.9); ctx.textAlign='left';
    ctx.fillText('P', q.x+8, q.y-8);
  }

  if(section?.pts.length===1){
    const p=section.pts[0];
    drawContact(ctx,proj(cam,p),3.5,insideSec(V.add(p,V.mul(vd,.002))));
  }
  drawAxis(ctx,cam);
  ctx.restore();
}

/* 截面缩略图 */
const thumb=document.getElementById('thumb');
const tctx=thumb.getContext('2d');

function centerShape(points){
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const x0=Math.min(...xs), x1=Math.max(...xs), y0=Math.min(...ys), y1=Math.max(...ys);
  return {xs,ys,width:x1-x0,height:y1-y0,mx:(x0+x1)/2,my:(y0+y1)/2};
}

function drawThumb(){
  const r=thumb.getBoundingClientRect();
  const dpr=Math.min(window.devicePixelRatio||1,2);
  const w=Math.max(1,r.width), h=Math.max(1,r.height);
  if(thumb.width!==Math.round(w*dpr)||thumb.height!==Math.round(h*dpr)){
    thumb.width=Math.round(w*dpr); thumb.height=Math.round(h*dpr);
  }
  tctx.setTransform(dpr,0,0,dpr,0,0);
  tctx.clearRect(0,0,w,h);

  // 网格
  tctx.strokeStyle=hexA(palette.edge,.07);
  tctx.lineWidth=1;
  for(let x=0.5;x<w;x+=18){ tctx.beginPath(); tctx.moveTo(x,0); tctx.lineTo(x,h); tctx.stroke(); }
  for(let y=0.5;y<h;y+=18){ tctx.beginPath(); tctx.moveTo(0,y); tctx.lineTo(w,y); tctx.stroke(); }

  // 无面积截面时仍保留对比参考，避免以空数组计算包围盒。
  const current=section?.pts.length>=3 ? centerShape(section.p2) : null;
  const reference=state.compare && compareSec ? centerShape(compareSec.p2) : null;
  const pad=14, plotHeight=!current && reference?h-20:h;
  const scale=Math.min((w-2*pad)/Math.max(current?.width||0,reference?.width||0,EPS),
                       (plotHeight-2*pad)/Math.max(current?.height||0,reference?.height||0,EPS));
  const cx=w/2, cy=plotHeight/2;
  const map=(x,y,shape=current)=>[cx+(x-shape.mx)*scale,cy-(y-shape.my)*scale];
  if(reference){
    tctx.save();
    tctx.setLineDash([3,4]);
    tctx.strokeStyle=hexA(palette.ink,.65);
    tctx.beginPath();
    compareSec.p2.forEach(([x,y],i)=>{
      const [px,py]=map(x,y,reference);
      i?tctx.lineTo(px,py):tctx.moveTo(px,py);
    });
    tctx.closePath(); tctx.stroke();
    tctx.restore();
  }

  if(!current){
    tctx.fillStyle=palette.secondary;
    tctx.font='12px system-ui';
    tctx.textAlign='center';
    const label=lastCls?.name || '无截面';
    tctx.fillText(reference?label+' · 虚线为参考截面':label,w/2,reference?h-8:h/2);
    return;
  }
  const {xs,ys}=current;
  tctx.beginPath();
  xs.forEach((x,i)=>{
    const [px,py]=map(x,ys[i]);
    i?tctx.lineTo(px,py):tctx.moveTo(px,py);
  });
  tctx.closePath();
  tctx.fillStyle=hexA(palette.cut,.14);
  tctx.fill();
  tctx.strokeStyle=hexA(palette.cut,.92);
  tctx.lineWidth=1.4;
  tctx.stroke();

  // 顶点 / 特征点
  if(section.curve && section.axes){
    const ax=section.axes;
    const line=(p,q)=>{
      const a=map(p[0],p[1]), b=map(q[0],q[1]);
      tctx.beginPath(); tctx.moveTo(a[0],a[1]); tctx.lineTo(b[0],b[1]); tctx.stroke();
    };
    tctx.save();
    tctx.setLineDash([3,3]);
    tctx.strokeStyle=hexA(palette.cut,.45);
    tctx.lineWidth=1;
    line(...ax.major.guide);
    line(...ax.minor.guide);
    tctx.restore();
    for(const q of [...ax.major.guide,...ax.minor.guide]){
      const [px,py]=map(q[0],q[1]);
      tctx.beginPath(); tctx.arc(px,py,2.9,0,Math.PI*2);
      tctx.fillStyle=hexA(palette.board,.75); tctx.fill();
      tctx.strokeStyle=hexA(palette.cut,.9); tctx.lineWidth=1.2; tctx.stroke();
    }
  } else {
    xs.forEach((x,i)=>{
      const [px,py]=map(x,ys[i]);
      tctx.fillStyle=hexA(palette.cut,.9);
      tctx.fillRect(px-1.5,py-1.5,3,3);
    });
  }

  // 中心十字
  tctx.strokeStyle=hexA(palette.cut,.16);
  tctx.setLineDash([2,3]);
  tctx.beginPath(); tctx.moveTo(cx-16,cy); tctx.lineTo(cx+16,cy); tctx.moveTo(cx,cy-16); tctx.lineTo(cx,cy+16); tctx.stroke();
  tctx.setLineDash([]);
}
