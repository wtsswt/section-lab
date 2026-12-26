'use strict';

/* =========================================================
   5.6 三视图（第一角投影：主视 / 俯视 / 左视）
   ========================================================= */
/* 三个视图共用同一套比例与轴对齐：主视↔俯视 长对正，主视↔左视 高平齐 */
function orthoBox(){
  return {
    xr: Math.max(PIPE_A.R, pipe.L) + 0.08,
    zr: Math.max(PIPE_A.H, Math.abs(pipe.z0) + pipe.R) + 0.08,
    yr: Math.max(PIPE_A.R, Math.abs(pipe.e) + pipe.R) + 0.08,
    gap: 0.46
  };
}

function rectPoly(u0,u1,v0,v1){ return [[u0,v0],[u1,v0],[u1,v1],[u0,v1]]; }
function circlePoly(cu,cv,r,seg){
  const p=[]; const n=seg||96;
  for(let i=0;i<n;i++){ const t=2*Math.PI*i/n; p.push([cu+r*Math.cos(t), cv+r*Math.sin(t)]); }
  return p;
}

/* 每个视图中两个立体的投影轮廓（uv 坐标）与其覆盖区域 */
function orthoShape(view){
  const {R,H}=PIPE_A, {R:r,L,z0,e,type}=pipe;
  const top=view==='top', left=view==='left';
  const A={poly:top ? circlePoly(0,0,R,128) : rectPoly(-R,R,-H,H)};
  if(top && hollowMain()) A.bore=circlePoly(0,0,PIPE_A.r,128);
  const center=top ? e : -z0;
  const B={};
  if(left || type==='sphere') B.poly=circlePoly(left?e:0,center,r);
  else if(type==='cone') B.poly=[[-L,center-r],[L,center],[-L,center+r]];
  else B.poly=rectPoly(-L,L,center-r,center+r);
  if(left && hollowCross()) B.bore=circlePoly(e,-z0,pipe.r);
  return {A,B};
}

function surfPoint3(view, which, u, v){
  // 纸面 u 是"向右"，国标下主视/俯视右向是 −x，所以这两处 x 取 −u
  if(which==='A'){
    if(view==='front') return [-u, 0, -v];
    if(view==='left')  return [0, u, -v];
    return [-u, v, PIPE_A.H];
  }
  if(pipe.type==='sphere'){
    if(view==='front') return [-u, pipe.e, -v];
    if(view==='left')  return [0, u, -v];
    return [-u, v, pipe.z0];
  }
  if(pipe.type==='cone'){
    if(view==='front') return [-u, pipe.e, -v];          // 轮廓落在过轴线的水平面上
    if(view==='top')   return [-u, v, pipe.z0];
    // 沿轴看：轮廓是底圆，锥面上与该 (y,z) 对应的点在 x = ρ/k − L
    const rho=Math.hypot(u-pipe.e, -v-pipe.z0);
    const k=coneK()||1e-6;
    return [Math.max(-pipe.L, Math.min(pipe.L, rho/k-pipe.L)), u, -v];
  }
  if(view==='front') return [-u, pipe.e, -v];
  if(view==='top')   return [-u, v, pipe.z0];
  return [pipe.L, u, -v];
}

/* p 是否落在立体内部。正交投影下，轮廓上一点被挡住 ⇔ 它落在另一个立体的内部
   ——落在里面，说明那个立体的表面必然在视线的近侧。 */
function insideSolid(p, key){
  if(key==='A'){
    if(Math.abs(p[2])>=PIPE_A.H) return false;
    const q=p[0]*p[0]+p[1]*p[1];
    if(q>=PIPE_A.R*PIPE_A.R) return false;
    // 圆筒内孔是空的，视线从孔里穿过去不算被挡
    return !(hollowMain() && q<PIPE_A.r*PIPE_A.r);
  }
  return insideB(p);
}

function occludedAt(u, v, view, other){
  const p = surfPoint3(view, other==='B'?'A':'B', u, v);   // 被谁挡就取谁的对面那个立体的点
  return insideSolid(p, other);
}

function drawOrtho(){
  if(state.mode==='pierce') drawProjectionCard('ortho',orthoBox(),paintOrthoView);
}

function drawOrthoSec(){
  if(solid && state.mode==='section') drawProjectionCard('orthoSec',secBox(),paintSectionView);
}

function drawProjectionCard(id,{xr,zr,yr,gap},paint){
  const el=document.getElementById(id);
  const r=el.getBoundingClientRect();
  if(r.width<24||r.height<24) return;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  const w=r.width, h=r.height;
  if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){
    el.width=Math.round(w*dpr); el.height=Math.round(h*dpr);
  }
  const ctx=el.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);

  const pad=8, labH=13;
  const tw=2*xr+gap+2*yr, th=2*zr+gap+2*yr;
  const s=Math.min((w-2*pad)/tw,(h-2*pad-labH)/th);
  const ox=(w-tw*s)/2;
  const oy=(h-(th*s+labH))/2+labH;
  const fcx=ox+xr*s, fcy=oy+zr*s;                                   // 主视
  const lcx=ox+(2*xr+gap)*s+yr*s, lcy=fcy;                          // 左视
  const tcx=fcx, tcy=oy+(2*zr+gap)*s+yr*s;                          // 俯视

  const frames=[
    {key:'front',cx:fcx,cy:fcy,labY:oy-4},
    {key:'left', cx:lcx,cy:lcy,labY:oy-4},
    {key:'top',  cx:tcx,cy:tcy,labY:tcy-yr*s-4}
  ];

  for(const fr of frames){
    const M=(u,v)=>({x:fr.cx+u*s, y:fr.cy+v*s});
    paint(ctx,fr.key,M,s);

    ctx.font='9px ui-monospace,Menlo,monospace';
    ctx.fillStyle='rgba(122,160,214,.6)';
    ctx.textAlign='left'; ctx.textBaseline='alphabetic';
    ctx.fillText(ORTHO_FRAMES[fr.key].label, fr.cx-(fr.key==='left'?yr:xr)*s, fr.labY);
  }
}
/* 截交模式的三视图 */
/* 立体外接盒：三视图共用一套比例，取各方向的最大绝对值，保证长对正、高平齐 */
function secBox(){
  let xr=0, yr=0, zr=0;
  if(solid){
    for(const p of solid.verts){
      xr=Math.max(xr,Math.abs(p[0]));
      yr=Math.max(yr,Math.abs(p[1]));
      zr=Math.max(zr,Math.abs(p[2]));
    }
  }
  return {xr:xr+0.05, yr:yr+0.05, zr:zr+0.05, gap:0.42};
}

/* 点是否在立体内部。截交线的可见性就靠它判：
   把截交线上一点朝观察者挪一丁点，挪出去说明那片表面朝着眼睛，这一段可见；
   还在里头就说明被立体自己挡着，画虚线。多面体是凸的，直接用各面的外法向半空间判。 */
function insideSec(p){
  if(!solid) return false;
  const k=solid.key;
  if(k==='cylinder') return Math.abs(p[2])<=CYL.h && p[0]*p[0]+p[1]*p[1]<=CYL.r*CYL.r;
  if(k==='sphere')   return p[0]*p[0]+p[1]*p[1]+p[2]*p[2]<=SPH.R*SPH.R;
  if(k==='cone'){
    const t=(CONE.apex-p[2])/CONE.H;
    if(t<-1e-9||t>1+1e-9) return false;
    const rr=CONE.r*t;
    return p[0]*p[0]+p[1]*p[1]<=rr*rr;
  }
  for(let i=0;i<solid.faces.length;i++){
    if(V.dot(solid.normals[i], V.sub(p,solid.centers[i])) > 1e-6) return false;
  }
  return true;
}

// 卡片和导出图纸共用同一投影。直接描原轮廓，侧看时仍保留积聚线。
function drawSectionProjection(ctx,project,toEye,sheet){
  const {pts}=section;
  const projected=pts.map(project);
  const visible=p=>!insideSec(V.add(p,V.mul(toEye,0.002)));
  ctx.save();
  if(pts.length===1){
    const {x,y}=projected[0];
    ctx.beginPath(); ctx.arc(x,y,2.5,0,TAU);
    ctx.fillStyle=sheet?'#946719':'#ffeec4'; ctx.fill();
  }
  if(!sheet && pts.length>2){
    ctx.beginPath();
    projected.forEach(({x,y},i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();
    ctx.fillStyle='rgba(217,185,120,.11)'; ctx.fill();
  }
  const flags=pts.map((p,i)=>{
    const next=pts[(i+1)%pts.length];
    // 曲线的弦中点落在实体内部，沿曲线使用表面采样点判定。
    return visible(section.curve?p:V.mul(V.add(p,next),0.5));
  });
  for(const vis of [false,true]){
    ctx.beginPath();
    let pen=false;
    for(let i=0;i<pts.length;i++){
      if(flags[i]!==vis){ pen=false; continue; }
      const a=projected[i], b=projected[(i+1)%pts.length];
      if(!pen) ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      pen=true;
    }
    ctx.setLineDash(vis?[]:[3,3]);
    ctx.strokeStyle=sheet ? (vis?'#99651b':'#bb995f') : (vis?'#ffeec4':'rgba(217,185,120,.4)');
    ctx.lineWidth=vis?1.65:1;
    ctx.stroke();
  }
  ctx.restore();
}

// 剔除曲面细分边，仅保留轮廓和锐边。投影函数决定坐标格式。
function projectEdges(project,toEye){
  const vis=[], hid=[];
  for(const edge of solid.edges){
    const facing=edge.f.map(i=>V.dot(solid.normals[i],toEye));
    if(solid.smooth && facing.length===2 && edge.angle<55 &&
       (facing[0]>EPS)===(facing[1]>EPS)) continue;
    const hidden=facing.length && facing.every(v=>v<1e-3);
    const segment=[project(solid.verts[edge.a]),project(solid.verts[edge.b])];
    (hidden?hid:vis).push(segment);
  }
  return {vis,hid};
}

function paintSectionView(ctx,key,map){
  const frame=ORTHO_FRAMES[key];
  const M=p=>map(...frame.uv(p));
  const toEye=V.mul(frame.dir,-1);

  const {vis,hid}=projectEdges(M,toEye);
  if(hid.length){
    ctx.save(); ctx.setLineDash([3.2,3.4]);
    ctx.strokeStyle='rgba(146,180,228,.32)'; ctx.lineWidth=1;
    ctx.beginPath(); for(const [A,B] of hid){ ctx.moveTo(A.x,A.y); ctx.lineTo(B.x,B.y); } ctx.stroke();
    ctx.restore();
  }
  ctx.strokeStyle='rgba(158,190,232,.6)'; ctx.lineWidth=1.15; ctx.lineJoin='round';
  ctx.beginPath(); for(const [A,B] of vis){ ctx.moveTo(A.x,A.y); ctx.lineTo(B.x,B.y); } ctx.stroke();

  // —— 截交线投影：可见段实线，被立体挡住的段虚线
  if(section?.pts.length) drawSectionProjection(ctx,M,toEye,false);

}

/* 三个视图的视线方向与视图平面坐标：uv 把世界点映到 (u,v)，u 向右、v 向下 */
/* 纸面方向同样按国标：主视图 X 向左、俯视图 Y 向下、左视图 Y 向右，
   所以主视/俯视的 u 取 −x（u 恒为纸面右向）。dir 是视线方向，跟着取反。 */
const ORTHO_FRAMES={
  front:{label:'主视', en:'FRONT', dir:[0,-1,0], uv:p=>[-p[0],-p[2]]},
  left: {label:'左视', en:'LEFT',  dir:[-1,0,0], uv:p=>[ p[1],-p[2]]},
  top:  {label:'俯视', en:'TOP',   dir:[0,0,-1], uv:p=>[-p[0],p[1]]}
};

/* 画一个正交视图：投影面填充 + 轮廓断线 + 相贯线投影。
   M:(u,v)→像素，sc 为像素/单位（只决定采样密度）。
   三视图卡片和主画布共用这一段，所以「点俯视」看到的就是卡片里那个俯视。 */
function paintOrthoView(ctx, key, M, sc){
  const fr=ORTHO_FRAMES[key];
  const {A,B}=orthoShape(key);

  // 两个投影面合成一次填充：分开填会在叠加处留下一条"假轮廓"
  ctx.beginPath();
  for(const poly of [A.poly,B.poly]){
    poly.forEach((p,i)=>{ const q=M(p[0],p[1]); i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y); });
    ctx.closePath();
  }
  ctx.fillStyle='rgba(104,140,196,.075)';
  ctx.fill();

  // 轮廓：被另一个立体表面挡住的段落直接断开——相贯后该处已无棱线，画虚线反而是错的
  const outline=(poly,other,color,extraHide)=>{
    const pts=[];
    for(let i=0;i<poly.length;i++){
      const a=poly[i], b=poly[(i+1)%poly.length];
      const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])*sc/3.2));
      for(let k=0;k<n;k++){
        const t=k/n, u=a[0]+(b[0]-a[0])*t, v=a[1]+(b[1]-a[1])*t;
        pts.push({u,v,hid:occludedAt(u,v,key,other) || (extraHide ? extraHide(u,v) : false)});
      }
    }
    pts.push(pts[0]);
    let i=0;
    while(i<pts.length-1){
      if(pts[i].hid){ i++; continue; }
      let j=i;
      while(j+1<pts.length-1 && !pts[j+1].hid) j++;
      ctx.beginPath();
      for(let k=i;k<=j+1;k++){ const q=M(pts[k].u,pts[k].v); k===i?ctx.moveTo(q.x,q.y):ctx.lineTo(q.x,q.y); }
      ctx.strokeStyle=color; ctx.lineWidth=1.3;
      ctx.stroke();
      i=j+1;
    }
  };
  outline(A.poly,'B','rgba(150,184,230,.66)');
  /* 主视图里从体的上、下转向轮廓线穿过主体那一段，落在筒的内腔里：
     内腔是空的，occludedAt 只问"在不在对方材料里"，判不到它被挡住，
     于是被当成可见线留了下来——主视图正中就凭空多出两条横线。
     这一段其实被主体的前壁整段遮着，且相贯线已在孔口把界限交代清楚，省略不画。 */
  const hideInMain = (key==='front' && pipe.type==='cylinder')
    ? (u,v)=>Math.abs(u)<=PIPE_A.R+1e-9 && Math.abs(v)<=PIPE_A.H+1e-9
    : null;
  outline(B.poly,'A','rgba(210,180,126,.58)',hideInMain);

  // 孔口：正对筒口时是看得见的棱线（实线），侧看时按国标画虚线
  if(A.bore){
    ctx.beginPath();
    A.bore.forEach((p,i)=>{ const q=M(p[0],p[1]); i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y); });
    ctx.closePath();
    ctx.strokeStyle='rgba(150,184,230,.55)'; ctx.lineWidth=1.1; ctx.stroke();
  }
  if(B && B.bore){
    ctx.beginPath();
    B.bore.forEach((p,i)=>{ const q=M(p[0],p[1]); i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y); });
    ctx.closePath();
    ctx.strokeStyle='rgba(210,180,126,.5)'; ctx.lineWidth=1.1; ctx.stroke();
  }
  if(hollowMain() && key!=='top'){
    const rr=Math.min(PIPE_A.r, PIPE_A.R-0.01);
    ctx.save();
    ctx.setLineDash([3,3.2]);
    ctx.strokeStyle='rgba(150,184,230,.42)'; ctx.lineWidth=1;
    for(const u of [-rr,rr]){
      let pen=false;
      ctx.beginPath();
      for(let i=0;i<=96;i++){
        const v=-PIPE_A.H+2*PIPE_A.H*i/96;
        if(insideSolid(surfPoint3(key,'A',u,v),'B')){ pen=false; continue; }
        const q=M(u,v);
        if(!pen){ ctx.moveTo(q.x,q.y); pen=true; } else ctx.lineTo(q.x,q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // 从体内孔的两条转向轮廓线：平行于从体轴线，被管壁包住，按虚线画
  if(hollowCross() && key!=='left'){
    const rc=Math.min(pipe.r, pipe.R-0.01);
    const offs = key==='front'
      ? [[pipe.e, pipe.z0+rc],[pipe.e, pipe.z0-rc]]
      : [[pipe.e+rc, pipe.z0],[pipe.e-rc, pipe.z0]];
    ctx.save();
    ctx.setLineDash([3,3.2]);
    ctx.strokeStyle='rgba(210,180,126,.40)'; ctx.lineWidth=1;
    for(const [yy,zz] of offs){
      const v = key==='front' ? -zz : yy;
      ctx.beginPath();
      for(let i=0;i<=64;i++){
        const x=-pipe.L+2*pipe.L*i/64;
        const q=M(-x, v);
        i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  for(const p of pipeContacts){
    const q=M(...fr.uv(p));
    ctx.beginPath(); ctx.arc(q.x,q.y,2,0,TAU);
    ctx.fillStyle='#ffeec4'; ctx.fill();
  }
  // 相贯线的投影：先画不可见段（虚线），再画可见段，避免两半重合时被覆盖
  const segs={vis:[],hid:[]};
  const toEye=V.mul(fr.dir,-1);
  for(const c of pipeParts){
    const P=c.pts.map(p=>{ const [u,v]=fr.uv(p); const q=M(u,v); q.vis=surfacesFace(p,toEye,c); return q; });
    if(P.length<2) continue;
    let i=0;
    while(i<P.length-1){
      const vis=P[i].vis; let j=i;
      while(j+1<P.length-1 && P[j+1].vis===vis) j++;
      segs[vis?'vis':'hid'].push(P.slice(i,j+2));
      i=j+1;
    }
  }
  for(const pass of ['hid','vis']){
    const vis = pass==='vis';
    ctx.strokeStyle=vis?'rgba(255,238,196,.96)':'rgba(217,185,120,.34)';
    ctx.lineWidth=vis?1.6:1;
    ctx.setLineDash(vis?[]:[3,3]);
    ctx.shadowBlur=vis?4:0; ctx.shadowColor='rgba(240,205,130,.55)';
    for(const P of segs[pass]){
      ctx.beginPath();
      ctx.moveTo(P[0].x,P[0].y);
      for(let k=1;k<P.length;k++) ctx.lineTo(P[k].x,P[k].y);
      ctx.stroke();
    }
    ctx.setLineDash([]); ctx.shadowBlur=0;
  }
}
/* 三视图（第一角投影） */
const sheet=document.getElementById('sheetCanvas');
const sctx=sheet.getContext('2d');
let sheetSeq=0;                    // 图号：每生成一张图 +1，删存档也不会重号

function drawSheet(){
  const W=1700,H=1202, ctx=sctx;
  ctx.clearRect(0,0,W,H);

  /* —— 纸面 —— */
  const g=ctx.createLinearGradient(0,0,W,H);
  g.addColorStop(0,'#f8f5ec'); g.addColorStop(.55,'#f3efe3'); g.addColorStop(1,'#ece7d9');
  ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  for(let i=0;i<2400;i++){
    ctx.fillStyle=`rgba(120,110,90,${Math.random()*0.02})`;
    ctx.fillRect(Math.random()*W, Math.random()*H, 1.2, 1.2);
  }

  const M=46;
  ctx.strokeStyle='#2c2c26'; ctx.lineWidth=2.4;
  ctx.strokeRect(M,M,W-2*M,H-2*M);
  ctx.lineWidth=1; ctx.strokeStyle='rgba(44,44,38,.32)';
  ctx.strokeRect(M+9,M+9,W-2*M-18,H-2*M-18);

  /* —— 抬头 —— */
  ctx.textAlign='left';
  ctx.fillStyle='#33322b';
  ctx.font='600 23px "Songti SC",Georgia,serif';
  ctx.fillText('三 视 图', M+40, M+64);
  ctx.font='10px ui-monospace,monospace';
  ctx.fillStyle='rgba(51,50,43,.5)';
  ctx.fillText('ORTHOGRAPHIC PROJECTION · FIRST ANGLE', M+40, M+84);

  ctx.textAlign='right';
  ctx.font='11px ui-monospace,monospace';
  ctx.fillStyle='rgba(51,50,43,.55)';
  ctx.fillText(`立体  ${BASE[state.type].name}   ${BASE[state.type].en}`, W-M-40, M+56);
  ctx.fillText(`等比缩放   截面 ${lastCls?.name || "—"}`, W-M-40, M+76);

  /* —— 布局与比例 —— */
  const views=[
    {key:'front',cx:W*0.345,cy:H*0.315},
    {key:'left', cx:W*0.630,cy:H*0.315},
    {key:'top',  cx:W*0.345,cy:H*0.705}
  ];
  for(const v of views){
    const frame=ORTHO_FRAMES[v.key];
    v.label=frame.label+'图';
    v.en=frame.en+' VIEW';
    v.toV=V.mul(frame.dir,-1);
    v.map=p=>{
      const [x,y]=frame.uv(p);
      return [x,-y];
    };
    const pts=solid.verts.map(v.map);
    const xs=pts.map(q=>q[0]), ys=pts.map(q=>q[1]);
    v.minx=Math.min(...xs); v.maxx=Math.max(...xs);
    v.miny=Math.min(...ys); v.maxy=Math.max(...ys);
  }
  const target=330;
  let scale=Infinity;
  for(const v of views) scale=Math.min(scale, target/Math.max(v.maxx-v.minx, v.maxy-v.miny, 1e-6));
  scale*=0.94;
  for(const v of views){ v.hw=(v.maxx-v.minx)*scale/2; v.hh=(v.maxy-v.miny)*scale/2; }

  const [front, side, top] = views;

  /* —— 投影辅助线 —— */
  ctx.save();
  ctx.setLineDash([8,6]); ctx.lineWidth=1;
  ctx.strokeStyle='rgba(150,143,125,.65)';
  ctx.beginPath();
  ctx.moveTo(front.cx+front.hw+8, front.cy);
  ctx.lineTo(side.cx-side.hw-8, side.cy);
  ctx.moveTo(front.cx, front.cy+front.hh+8);
  ctx.lineTo(top.cx, top.cy-top.hh-8);
  ctx.stroke();

  const mx=side.cx, my=top.cy;
  ctx.strokeStyle='rgba(150,143,125,.42)';
  ctx.beginPath();
  ctx.moveTo(side.cx, side.cy+side.hh+8); ctx.lineTo(side.cx, my-6);
  ctx.moveTo(top.cx+top.hw+8, top.cy); ctx.lineTo(mx-6, my);
  ctx.stroke();

  ctx.setLineDash([10,7]);
  ctx.strokeStyle='rgba(150,143,125,.5)';
  ctx.beginPath();
  ctx.moveTo(mx-140, my-140); ctx.lineTo(mx+118, my+118);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font='10px ui-monospace,monospace';
  ctx.fillStyle='rgba(140,132,114,.9)';
  ctx.textAlign='left';
  ctx.fillText('45°', mx+58, my+48);
  ctx.restore();

  /* —— 三视图 —— */
  for(const v of views){
    const kx=(v.minx+v.maxx)/2, ky=(v.miny+v.maxy)/2;
    const T=p=>{
      const q=v.map(p);
      return [v.cx+(q[0]-kx)*scale, v.cy-(q[1]-ky)*scale];
    };

    const {vis,hid}=projectEdges(T,v.toV);

    // 中心线
    ctx.save();
    ctx.strokeStyle='rgba(80,78,66,.26)'; ctx.lineWidth=1;
    ctx.setLineDash([16,5,3,5]);
    ctx.beginPath();
    ctx.moveTo(v.cx-v.hw-16, v.cy); ctx.lineTo(v.cx+v.hw+16, v.cy);
    ctx.moveTo(v.cx, v.cy-v.hh-16); ctx.lineTo(v.cx, v.cy+v.hh+16);
    ctx.stroke();
    ctx.restore();

    // 不可见轮廓
    ctx.save();
    ctx.setLineDash([6,4]);
    ctx.strokeStyle='rgba(74,71,60,.42)'; ctx.lineWidth=1;
    ctx.beginPath();
    for(const [A,B] of hid){ ctx.moveTo(A[0],A[1]); ctx.lineTo(B[0],B[1]); }
    ctx.stroke();
    ctx.restore();

    // 可见轮廓
    ctx.strokeStyle='rgba(36,36,30,.92)'; ctx.lineWidth=1.7;
    ctx.lineJoin='round';
    ctx.beginPath();
    for(const [A,B] of vis){ ctx.moveTo(A[0],A[1]); ctx.lineTo(B[0],B[1]); }
    ctx.stroke();

    if(section?.pts.length){
      drawSectionProjection(ctx,p=>{
        const [x,y]=T(p);
        return {x,y};
      },v.toV,true);
    }

    // 视图名
    ctx.textAlign='center';
    ctx.fillStyle='rgba(36,36,30,.92)';
    ctx.font='600 15px "PingFang SC",sans-serif';
    ctx.fillText(v.label, v.cx, v.cy+Math.max(v.hh,90)+48);
    ctx.font='9px ui-monospace,monospace';
    ctx.fillStyle='rgba(36,36,30,.42)';
    ctx.fillText(v.en, v.cx, v.cy+Math.max(v.hh,90)+64);
  }

  /* —— 标题栏 —— */
  const tw=364, th=152, tx=W-M-30-tw, ty=H-M-30-th;
  ctx.fillStyle='rgba(255,255,255,.34)'; ctx.fillRect(tx,ty,tw,th);
  ctx.strokeStyle='#2c2c26'; ctx.lineWidth=1.6; ctx.strokeRect(tx,ty,tw,th);
  ctx.lineWidth=1; ctx.strokeStyle='rgba(44,44,38,.55)';
  ctx.beginPath();
  ctx.moveTo(tx,ty+50); ctx.lineTo(tx+tw,ty+50);
  ctx.moveTo(tx+tw/2,ty+50); ctx.lineTo(tx+tw/2,ty+th);
  ctx.moveTo(tx,ty+101); ctx.lineTo(tx+tw,ty+101);
  ctx.stroke();

  ctx.textAlign='left';
  ctx.fillStyle='#2c2c26';
  ctx.font='600 16px "PingFang SC",sans-serif';
  ctx.fillText(BASE[state.type].name, tx+16, ty+33);
  ctx.textAlign='right';
  ctx.font='9px ui-monospace,monospace';
  ctx.fillStyle='rgba(44,44,38,.45)';
  ctx.fillText(BASE[state.type].en, tx+tw-16, ty+33);

  const now=new Date();
  const pad2=n=>String(n).padStart(2,'0');
  const dateStr=`${now.getFullYear()}-${pad2(now.getMonth()+1)}-${pad2(now.getDate())}`;
  const cells=[
    ['立体 / SOLID', BASE[state.type].name],
    ['比例 / SCALE', '自适应'],
    ['图号 / NO.', 'SL-'+pad2(++sheetSeq)],
    ['日期 / DATE', dateStr]
  ];
  cells.forEach((c,i)=>{
    const col=i%2, row=Math.floor(i/2);
    const x=tx+16+col*(tw/2), y=ty+50+row*51+20;
    ctx.textAlign='left';
    ctx.font='8px ui-monospace,monospace';
    ctx.fillStyle='rgba(44,44,38,.42)';
    ctx.fillText(c[0], x, y+4);
    ctx.font='12px "PingFang SC",sans-serif';
    ctx.fillStyle='rgba(30,29,24,.92)';
    ctx.fillText(c[1], x, y+26);
  });

  /* —— 脚注 —— */
  ctx.textAlign='left';
  ctx.font='9px ui-monospace,monospace';
  ctx.fillStyle='rgba(44,44,38,.4)';
  ctx.fillText('第一角投影：主视图 = 正对 XOZ 面，侧视图 = 由左向右看，俯视图 = 由上向下看', M+40, H-M-22);
}

document.getElementById('btnSheet').onclick=()=>{
  drawSheet();
  document.getElementById('modal').classList.add('show');
};
document.getElementById('btnCloseModal').onclick=()=>{
  document.getElementById('modal').classList.remove('show');
};
document.getElementById('modal').addEventListener('click',e=>{
  if(e.target.id==='modal') e.target.classList.remove('show');
});
document.getElementById('btnSheetPng').onclick=()=>{
  const a=document.createElement('a');
  a.download=`三视图-${BASE[state.type].name}.png`;
  a.href=sheet.toDataURL('image/png');
  a.click();
};
