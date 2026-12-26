'use strict';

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
  const base=Math.min(w,h)*1.34;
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

/* 挖孔用的判据：从体占住的整块区域（圆柱的全截面、球、圆锥），
   注意取的是"外轮廓包住的体积"，不是圆筒壁厚那一圈——从体是一根管子时，
   它整个插在主体里，管子占的正是它的外廓；内孔是管子自己的空腔，与主体无关。
   主体的外壁、内壁都拿它裁剪，孔口边界正好落在解出的相贯线上。 */
function insideB(p){
  if(pipe.type==='sphere'){
    const dx=p[0], dy=p[1]-pipe.e, dz=p[2]-pipe.z0;
    return dx*dx+dy*dy+dz*dz < pipe.R*pipe.R;
  }
  if(Math.abs(p[0])>=pipe.L) return false;
  const dy=p[1]-pipe.e, dz=p[2]-pipe.z0;
  if(pipe.type==='cone') return Math.hypot(dy,dz) < coneK()*(p[0]+pipe.L);
  return dy*dy+dz*dz < pipe.R*pipe.R;
}

const TINT_A={front:'rgba(74,114,180,.30)', back:'rgba(40,66,110,.13)', rim:'rgba(150,184,230,.62)'};
const TINT_B={front:'rgba(206,176,122,.07)', back:'rgba(180,142,84,.03)', rim:'rgba(206,176,122,.34)'};

/* 用另一实体的内部区域裁剪面片：逐边二分求交点，切边与真实相贯线一致。
   直接按面片中心跳过会留下方块状缺口（转动视角时像马赛克），这里改真裁剪。 */
function clipPolyBy(pts, inside){
  const n=pts.length, out=[];
  for(let i=0;i<n;i++){
    const a=pts[i], b=pts[(i+1)%n];
    const ia=inside(a), ib=inside(b);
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

/* 造一段管：外壁半径 R；inner > 0 时再补一圈同轴内壁与两端环形端面，就是圆筒。
   每张面片按自己的法向着色，内壁法向朝轴线，着色天然偏暗，看得出是个孔。 */
function tubeBundle(cam, center, axis, R, halfLen, N, nSeg, tint, holes, inner){
  const {a,e1,e2}=tubeFrame(axis);
  const Ri = inner>0 ? inner : 0;
  const pt=(rad,t,s)=>{
    const c=Math.cos(t), sn=Math.sin(t);
    return [center[0]+rad*(c*e1[0]+sn*e2[0])+a[0]*s,
            center[1]+rad*(c*e1[1]+sn*e2[1])+a[1]*s,
            center[2]+rad*(c*e1[2]+sn*e2[2])+a[2]*s];
  };
  const quads=[], rings=[];
  const walls = Ri>0 ? [[R,1],[Ri,-1]] : [[R,1]];
  for(const [rad,sg] of walls){
    const face=[];
    for(let i=0;i<N;i++){
      const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N, tm=(t0+t1)/2;
      const nrm=[sg*(Math.cos(tm)*e1[0]+Math.sin(tm)*e2[0]),
                 sg*(Math.cos(tm)*e1[1]+Math.sin(tm)*e2[1]),
                 sg*(Math.cos(tm)*e1[2]+Math.sin(tm)*e2[2])];
      const probe=pt(rad,tm,0);
      // 平行投影下"视点"在无穷远，朝向要用视线方向判，否则轮廓缝会偏十几度
      face.push(V.dot(nrm, cam.ortho ? V.mul(cam.f,-1) : V.sub(cam.eye,probe))>0);
      // 轴向再分段：否则一个面片是整条母线长的长条，挖孔会挖掉整条竖带
      for(let k=0;k<nSeg;k++){
        const s0=-halfLen+2*halfLen*k/nSeg, s1=-halfLen+2*halfLen*(k+1)/nSeg;
        let poly=[pt(rad,t0,s0), pt(rad,t1,s0), pt(rad,t1,s1), pt(rad,t0,s1)];
        if(holes){
          poly=clipPolyBy(poly,holes);
          if(poly.length<3) continue;
        }
        const P=poly.map(q=>proj(cam,q));
        let zs=0; for(const q of P) zs+=q.z;
        quads.push({pts:P, z:zs/P.length, n:nrm});
      }
    }
    const seams=[];
    for(let i=0;i<N;i++) if(face[i]!==face[(i+1)%N]) seams.push(2*Math.PI*(i+1)/N);
    rings.push({rad, inner:sg<0, seams, caps:[halfLen,-halfLen], ring:(t,s)=>pt(rad,t,s)});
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
        const P=poly.map(q=>proj(cam,q));
        let zs=0; for(const q of P) zs+=q.z;
        quads.push({pts:P, z:zs/P.length, n:nrm});
      }
    }
  }
  return {quads, rings, tint, holes, halfLen, N};
}

/* 造一个圆锥：锥顶在 center − a·halfLen，底圆（半径 R）在 center + a·halfLen。
   锥面用二维网格铺面片，底圆补一块圆盘——正对轴线看时要能看到那块底面，
   否则锥体会像一个空心喇叭。 */
function coneBundle(cam, center, axis, R, halfLen, N, nSeg, tint, holes){
  const {a,e1,e2}=tubeFrame(axis);
  const k=R/(2*halfLen);
  const pt=(t,s)=>{
    const r=k*(s+halfLen), c=Math.cos(t), sn=Math.sin(t);
    return [center[0]+r*(c*e1[0]+sn*e2[0])+a[0]*s,
            center[1]+r*(c*e1[1]+sn*e2[1])+a[1]*s,
            center[2]+r*(c*e1[2]+sn*e2[2])+a[2]*s];
  };
  const quads=[], rings=[];
  const face=[];
  for(let i=0;i<N;i++){
    const t0=2*Math.PI*i/N, t1=2*Math.PI*(i+1)/N, tm=(t0+t1)/2;
    const nrm=V.norm([-k*a[0]+Math.cos(tm)*e1[0]+Math.sin(tm)*e2[0],
                      -k*a[1]+Math.cos(tm)*e1[1]+Math.sin(tm)*e2[1],
                      -k*a[2]+Math.cos(tm)*e1[2]+Math.sin(tm)*e2[2]]);
    const probe=pt(tm,0);
    face.push(V.dot(nrm, cam.ortho ? V.mul(cam.f,-1) : V.sub(cam.eye,probe))>0);
    for(let j=0;j<nSeg;j++){
      const s0=-halfLen+2*halfLen*j/nSeg, s1=-halfLen+2*halfLen*(j+1)/nSeg;
      let poly=[pt(t0,s0), pt(t1,s0), pt(t1,s1), pt(t0,s1)];
      if(holes){
        poly=clipPolyBy(poly,holes);
        if(poly.length<3) continue;
      }
      const P=poly.map(q=>proj(cam,q));
      let zs=0; for(const q of P) zs+=q.z;
      quads.push({pts:P, z:zs/P.length, n:nrm});
    }
  }
  const seams=[];
  for(let i=0;i<N;i++) if(face[i]!==face[(i+1)%N]) seams.push(2*Math.PI*(i+1)/N);
  rings.push({rad:R, inner:false, seams, caps:[halfLen], ring:(t,s)=>pt(t,s)});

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
      const P=poly.map(q=>proj(cam,q));
      let zs=0; for(const q of P) zs+=q.z;
      quads.push({pts:P, z:zs/P.length, n:nrm});
    }
  }
  return {quads, rings, tint, holes, halfLen, N};
}

function strokeBundle(cam, ctx, bd){
  if(!bd.rings) return;
  const {rings, halfLen, N, tint, holes}=bd;
  const M=48;
  for(const rg of rings){
    ctx.save();
    ctx.strokeStyle=tint.rim;
    if(rg.inner) ctx.globalAlpha=0.55;        // 内壁的轮廓线压暗，别抢外轮廓
    ctx.lineWidth=1.15;
    for(const s of (rg.caps||[halfLen,-halfLen])){
      ctx.beginPath();
      for(let i=0;i<=N;i++){
        const p=proj(cam,rg.ring(2*Math.PI*i/N, s));
        i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y);
      }
      ctx.closePath(); ctx.stroke();
    }
    ctx.lineWidth=1.3;
    for(const t of rg.seams){
      let pen=false;
      ctx.beginPath();
      for(let k=0;k<=M;k++){
        const s=halfLen - 2*halfLen*k/M;
        const p=rg.ring(t,s);
        const q=proj(cam,p);
        if(holes && holes(p)){ pen=false; continue; }
        if(!pen){ ctx.moveTo(q.x,q.y); pen=true; }
        else ctx.lineTo(q.x,q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* 相贯线：逐段判可见性，可见实线、不可见虚线。
   pass='hid' 只画被遮挡段，'vis' 只画可见段。
   两遍必须分开画、且有先后：遮挡段的虚线要落在半透明壁的**下面**。
   以前所有段都画在最上层，被遮的那半截虚线压在半透明壁的正面，看着就是
   "近虚远实"——虚实判得没错，但画出来是反的。
   圆筒内壁那圈（mIn / cIn）画细一点、暗一点：它本来就埋在壁里，不该和外圈抢视觉。 */
function drawPierceCurves(cam, ctx, pass){
  const wantVis = pass!=='hid';
  ctx.lineCap='round';
  ctx.lineJoin='round';
  const setStyle = (vis, inner) => {
    if(vis){
      ctx.setLineDash([]);
      ctx.strokeStyle=inner?'rgba(255,238,196,.84)':'rgba(255,238,196,.98)';
      ctx.lineWidth=inner?1.8:2.3;
      ctx.shadowBlur=inner?4:7; ctx.shadowColor='rgba(240,205,130,.75)';
    }else{
      ctx.setLineDash([4,4.5]);
      ctx.strokeStyle=inner?'rgba(217,185,120,.42)':'rgba(217,185,120,.62)';   // 垫在壁下会被压暗，透明度给足
      ctx.lineWidth=inner?1.05:1.25;
      ctx.shadowBlur=0;
    }
  };
  for(const c of pipeParts){
    const pts=c.pts, inner=!!(c.mIn||c.cIn);
    let run=null;
    const flush=()=>{
      if(run && run.P.length>1 && run.vis===wantVis){
        setStyle(run.vis, inner);
        ctx.beginPath();
        run.P.forEach((q,k)=>k?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));
        ctx.stroke();
      }
      run=null;
    };
    for(let k=0;k<pts.length-1;k++){
      const a=pts[k], b=pts[k+1];
      const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
      const vis=pipeVisible(mid,cam,c);
      if(!run || run.vis!==vis){ flush(); run={vis, P:[proj(cam,a)]}; }
      run.P.push(proj(cam,b));
    }
    flush();
    ctx.setLineDash([]);
    ctx.shadowBlur=0;
  }
  // 特征点跟随所在段一起分层：可见的在上层，被挡的跟着沉到壁下
  for(const f of pipeFeat){
    if(pipeVisible(f.p,cam,f.c)!==wantVis) continue;
    const q=proj(cam,f.p);
    ctx.beginPath();
    ctx.arc(q.x,q.y,3.1,0,Math.PI*2);
    ctx.fillStyle='rgba(9,16,28,.75)'; ctx.fill();
    ctx.strokeStyle=wantVis?'rgba(248,235,205,.95)':'rgba(217,185,120,.45)';
    ctx.lineWidth=1.4; ctx.stroke();
  }
}

/* 实体着色：每个立体先画进自己的离屏画布，层内一律用不透明色（同色描边收边），
   相邻面片之间不会漏出背景——逐片半透明填色时，片与片的交界漏 1px 背景，
   密排起来就是一层网格状的马赛克。整层再按统一透明度合成，主体仍可透出后面的从体。 */
const TINT_RGB={A:[96,140,208], B:[224,196,148]};
const layerBuf={A:null,B:null};
function bufFor(key){
  const w=Math.round(W*DPR), h=Math.round(H*DPR);
  let c=layerBuf[key];
  if(!c){ c=layerBuf[key]=document.createElement('canvas'); }
  if(c.width!==w||c.height!==h){ c.width=w; c.height=h; }
  return c;
}
function layerCtx(key){
  const cv=bufFor(key), g=cv.getContext('2d');
  g.setTransform(1,0,0,1,0,0);
  g.clearRect(0,0,cv.width,cv.height);
  g.setTransform(DPR,0,0,DPR,0,0);
  return g;
}
function paintTubeLayer(key, quads, cam){
  const g=layerCtx(key), base=TINT_RGB[key];
  const vd=V.mul(cam.f,-1);
  const order=quads.slice().sort((a,b)=>b.z-a.z);
  for(const q of order){
    const k=0.44+0.56*Math.max(0,V.dot(q.n||[0,0,1],vd));
    const col=`rgb(${Math.round(base[0]*k)},${Math.round(base[1]*k)},${Math.round(base[2]*k)})`;
    g.beginPath();
    q.pts.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));
    g.closePath();
    g.fillStyle=col; g.fill();
    g.strokeStyle=col; g.lineWidth=2; g.stroke();   // 同色描边盖住相邻面片之间 1px 的缝
  }
}
/* 球的投影就是圆，用径向渐变直接着到层里：比逐面片平涂顺，也没有纬度带 */
function paintBallLayer(key, center, R, cam){
  const g=layerCtx(key), base=TINT_RGB[key];
  const c=proj(cam,center), r=R*cam.focal;
  const grad=g.createRadialGradient(c.x-r*0.30,c.y-r*0.34,r*0.05,c.x,c.y,r*1.02);
  const mix=k=>`rgb(${Math.round(base[0]*k)},${Math.round(base[1]*k)},${Math.round(base[2]*k)})`;
  grad.addColorStop(0,mix(1));
  grad.addColorStop(0.60,mix(0.72));
  grad.addColorStop(1,mix(0.40));
  g.beginPath(); g.arc(c.x,c.y,r,0,Math.PI*2);
  g.fillStyle=grad; g.fill();
  g.strokeStyle='rgba(214,186,136,.34)'; g.lineWidth=1.2; g.stroke();
}

function renderPierce(ctx){
  // 相贯用正交投影：透视会给沿轴向伸展的从体带来近大远小，圆柱看着像圆台
  const cam=makeCam(W,H,true);
  // 转动视角时先降网格密度，松手后再补一帧满精度，手机上也跟得上
  const lo = fastRender ? 0.55 : 1;
  // 主体上被从体占住的面片裁掉（挖孔），否则不透明的壁会把从体整个盖住，看不出"穿墙"。
  // 主体内孔半径 > 0 时它是一根圆筒，外壁内壁连同上下环形端面一起造出来。
  const A=tubeBundle(cam,[0,0,0],[0,0,1],PIPE_A.R,PIPE_A.H,Math.round(96*lo),Math.round(34*lo),TINT_A, insideB,
                     hollowMain()?PIPE_A.r:0);
  const isBall = pipe.type==='sphere';
  const isCone = pipe.type==='cone';
  const B = isBall ? null
    : isCone
      ? coneBundle(cam,[0,pipe.e,pipe.z0],[1,0,0],pipe.R,pipe.L,Math.round(88*lo),Math.round(44*lo),TINT_B, null)
      : tubeBundle(cam,[0,pipe.e,pipe.z0],[1,0,0],pipe.R,pipe.L,Math.round(56*lo),Math.round(24*lo),TINT_B, null,
                   hollowCross()?pipe.r:0);

  paintTubeLayer('A',A.quads,cam);
  if(isBall) paintBallLayer('B',[0,pipe.e,pipe.z0],pipe.R,cam);
  else paintTubeLayer('B',B.quads,cam);

  // 被遮挡段先画，让它落在半透明壁的下面：这样看过去虚线在"里面"，
  // 而不是浮在近侧壁的正面冒充近处
  drawPierceCurves(cam, ctx, 'hid');

  // 球比主体大时会成片压住主体的壁，所以球画在壁的下面（透过壁看球）；
  // 从体是细圆柱时反过来，管子的近侧表面本来就在壁的前面
  ctx.save();
  if(isBall){
    ctx.globalAlpha=0.30; ctx.drawImage(bufFor('B'),0,0,W,H);
    ctx.globalAlpha=0.33; ctx.drawImage(bufFor('A'),0,0,W,H);
  }else{
    ctx.globalAlpha=0.33; ctx.drawImage(bufFor('A'),0,0,W,H);
    // 圆锥的体量大，压得太实会把主体的壁整片盖掉，透明度再低一档
    ctx.globalAlpha=isCone?0.18:0.24; ctx.drawImage(bufFor('B'),0,0,W,H);
  }
  ctx.restore();

  if(state.showEdges){
    strokeBundle(cam,ctx,A);
    if(B) strokeBundle(cam,ctx,B);
  }
  for(const p of pipeContacts){
    const q=proj(cam,p);
    ctx.beginPath(); ctx.arc(q.x,q.y,4,0,TAU);
    ctx.fillStyle='#ffeec4'; ctx.fill();
  }
  drawPierceCurves(cam,ctx,'vis');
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
  measureAxisPad(r);
  drawOrtho();
  markDirty();
}

/* 坐标轴避让：控制条浮在画布上时，把它让开；手机上控制条在画布外则用固定边距 */
let AXIS_PAD = 58;
function measureAxisPad(vr){
  AXIS_PAD = 58;                                  // 控制条不在画布上时，贴着左下角放
  const bar = document.querySelector('.plane-bar');
  /* 相贯模式下整条控制条是 display:none，getBoundingClientRect 全是 0，
     旧版直接拿它算避让，于是 AXIS_PAD 变成整个画布高，图例被顶到画布外面去。 */
  if(!bar || !bar.offsetParent) return;
  const br = bar.getBoundingClientRect();
  if(br.height < 8) return;
  const overlap = vr.bottom - br.top;
  if(overlap > 16) AXIS_PAD = overlap + 50;
}

function drawAmbient(ctx,w,h){
  const cx=w/2, cy=h*0.46;
  ctx.save();
  ctx.strokeStyle='rgba(122,160,214,.055)';
  ctx.lineWidth=1;
  for(let i=1;i<=4;i++){
    const r=Math.min(w,h)*(0.16*i);
    ctx.beginPath(); ctx.ellipse(cx,cy,r,r*0.42,0,0,Math.PI*2); ctx.stroke();
  }
  ctx.strokeStyle='rgba(122,160,214,.035)';
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6;
    ctx.beginPath();
    ctx.moveTo(cx+Math.cos(a)*Math.min(w,h)*0.1, cy+Math.sin(a)*Math.min(w,h)*0.042);
    ctx.lineTo(cx+Math.cos(a)*Math.min(w,h)*0.78, cy+Math.sin(a)*Math.min(w,h)*0.33);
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
  {v:[1,0,0], hex:'#7aa0d6', label:'X'},
  {v:[0,1,0], hex:'#6fd3a0', label:'Y'},
  {v:[0,0,1], hex:'#d9b978', label:'Z'}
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
  const oy = Math.max(R+10, Math.min(H-AXIS_PAD, H-R-8));

  ctx.save();

  // 底衬：极淡的暗圆 + 一道细环，只为把字母从网格里托出来，不构成色块
  const bg=ctx.createRadialGradient(ox,oy,0,ox,oy,R);
  bg.addColorStop(0,'rgba(9,14,24,.70)');
  bg.addColorStop(.60,'rgba(9,14,24,.40)');
  bg.addColorStop(1,'rgba(9,14,24,0)');
  ctx.fillStyle=bg;
  ctx.beginPath(); ctx.arc(ox,oy,R,0,Math.PI*2); ctx.fill();
  ctx.strokeStyle='rgba(122,160,214,.07)'; ctx.lineWidth=1;
  ctx.beginPath(); ctx.arc(ox,oy,ringR,0,Math.PI*2); ctx.stroke();

  ctx.font='600 '+Math.round(clamp(L*0.40,9,11))+'px ui-monospace,Menlo,monospace';
  ctx.textAlign='center'; ctx.textBaseline='middle';

  const put=(txt,x,y,hex,fade)=>{                 // 带描边的字母
    ctx.lineWidth=3; ctx.lineJoin='round';
    ctx.strokeStyle='rgba(6,10,18,.92)';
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
  ctx.fillStyle='rgba(223,231,242,.6)'; ctx.fill();
  ctx.restore();
}

function render(){
  const ctx=vctx;
  ctx.clearRect(0,0,W,H);
  drawAmbient(ctx,W,H);
  if(state.mode==='pierce'){ renderPierce(ctx); return; }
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
    ctx.fillStyle='rgba(56,88,140,.07)';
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
    ctx.fillStyle='rgba(217,185,120,.022)';
    ctx.fill();
    ctx.setLineDash([4,5]);
    ctx.strokeStyle='rgba(217,185,120,.18)';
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
    ctx.fillStyle='rgba(78,118,184,.075)';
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
        alpha = sil ? 0.42 : (e.angle>sharpLim ? 0.2 : 0);
      }
      else alpha = vis ? 0.62 : 0.2;
      if(alpha<=0) continue;
      ctx.strokeStyle = `rgba(146,180,228,${alpha})`;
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
    ctx.strokeStyle='rgba(150,168,195,.5)';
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
  if(section && section.pts.length){
    const sp = section.pts.map(p=>proj(cam,p));
    ctx.beginPath();
    sp.forEach((p,k)=>k?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();
    ctx.fillStyle='rgba(220,190,128,.24)';
    ctx.fill();
    ctx.strokeStyle='rgba(240,217,168,.9)';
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
        ctx.fillStyle='rgba(9,16,28,.6)'; ctx.fill();
        ctx.strokeStyle='rgba(248,235,205,.95)'; ctx.lineWidth=1.5; ctx.stroke();
      }
    } else if(section.pts.length<=160 && !section.circle){
      for(const p of sp){
        ctx.fillStyle='rgba(248,235,205,.95)';
        ctx.fillRect(p.x-1.8,p.y-1.8,3.6,3.6);
      }
    }
    // 截面轮廓微光
    ctx.strokeStyle='rgba(217,185,120,.22)';
    ctx.lineWidth=5;
    ctx.stroke();
  }

  // —— 旋转点标记：平面绕它转，给个准星，不然看不出平面钉在哪
  if(state.pivot!==0){
    const Pv=pivotOf().p, q=proj(cam,Pv);
    ctx.beginPath(); ctx.moveTo(q.x-9,q.y); ctx.lineTo(q.x+9,q.y);
    ctx.moveTo(q.x,q.y-9); ctx.lineTo(q.x,q.y+9);
    ctx.strokeStyle='rgba(217,185,120,.42)'; ctx.lineWidth=1; ctx.stroke();
    ctx.beginPath(); ctx.arc(q.x,q.y,4.2,0,Math.PI*2);
    ctx.fillStyle='rgba(9,16,28,.78)'; ctx.fill();
    ctx.strokeStyle='rgba(248,235,205,.95)'; ctx.lineWidth=1.4; ctx.stroke();
    ctx.font='9px ui-monospace,Menlo,monospace';
    ctx.fillStyle='rgba(240,217,168,.9)'; ctx.textAlign='left';
    ctx.fillText('P', q.x+8, q.y-8);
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
  tctx.strokeStyle='rgba(122,160,214,.07)';
  tctx.lineWidth=1;
  for(let x=0.5;x<w;x+=18){ tctx.beginPath(); tctx.moveTo(x,0); tctx.lineTo(x,h); tctx.stroke(); }
  for(let y=0.5;y<h;y+=18){ tctx.beginPath(); tctx.moveTo(0,y); tctx.lineTo(w,y); tctx.stroke(); }

  if(!section || section.pts.length<3){
    tctx.fillStyle='rgba(122,160,214,.5)';
    tctx.font='11px ui-monospace,Menlo,monospace';
    tctx.textAlign='center';
    tctx.fillText(lastCls?.name || '无截面', w/2, h/2);
    return;
  }

  // 各截面使用自己的平面基，居中后按同一比例绘制。
  const current=centerShape(section.p2);
  const reference=state.compare && compareSec ? centerShape(compareSec.p2) : null;
  const pad=26;
  const scale=Math.min((w-2*pad)/Math.max(current.width,reference?.width||0,EPS),
                       (h-2*pad)/Math.max(current.height,reference?.height||0,EPS));
  const cx=w/2, cy=h/2;
  const map=(x,y,shape=current)=>[cx+(x-shape.mx)*scale,cy-(y-shape.my)*scale];
  const {xs,ys}=current;
  if(reference){
    tctx.save();
    tctx.setLineDash([3,4]);
    tctx.strokeStyle='rgba(150,168,195,.65)';
    tctx.beginPath();
    compareSec.p2.forEach(([x,y],i)=>{
      const [px,py]=map(x,y,reference);
      i?tctx.lineTo(px,py):tctx.moveTo(px,py);
    });
    tctx.closePath(); tctx.stroke();
    tctx.restore();
  }

  tctx.beginPath();
  xs.forEach((x,i)=>{
    const [px,py]=map(x,ys[i]);
    i?tctx.lineTo(px,py):tctx.moveTo(px,py);
  });
  tctx.closePath();
  tctx.fillStyle='rgba(217,185,120,.14)';
  tctx.fill();
  tctx.strokeStyle='rgba(240,217,168,.92)';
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
    tctx.strokeStyle='rgba(217,185,120,.45)';
    tctx.lineWidth=1;
    line(ax.major.pmax, ax.major.pmin);
    line(ax.minor.pmax, ax.minor.pmin);
    tctx.restore();
    for(const q of [ax.major.pmax, ax.major.pmin, ax.minor.pmax, ax.minor.pmin]){
      const [px,py]=map(q[0],q[1]);
      tctx.beginPath(); tctx.arc(px,py,2.9,0,Math.PI*2);
      tctx.fillStyle='rgba(8,13,22,.75)'; tctx.fill();
      tctx.strokeStyle='rgba(248,235,205,.9)'; tctx.lineWidth=1.2; tctx.stroke();
    }
  } else {
    xs.forEach((x,i)=>{
      const [px,py]=map(x,ys[i]);
      tctx.fillStyle='rgba(248,235,205,.9)';
      tctx.fillRect(px-1.5,py-1.5,3,3);
    });
  }

  // 中心十字
  tctx.strokeStyle='rgba(217,185,120,.16)';
  tctx.setLineDash([2,3]);
  tctx.beginPath(); tctx.moveTo(cx-16,cy); tctx.lineTo(cx+16,cy); tctx.moveTo(cx,cy-16); tctx.lineTo(cx,cy+16); tctx.stroke();
  tctx.setLineDash([]);
}
