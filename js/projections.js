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

const projectionDialog=document.getElementById('projectionDialog');
const largeCanvas=document.getElementById('projectionLarge');
const zoomButton=document.getElementById('zoomProjection');
function setProjectionZoom(zoomed){
  largeCanvas.classList.toggle('zoomed',zoomed);
  zoomButton.setAttribute('aria-pressed',String(zoomed));
  zoomButton.textContent=zoomed?'显示全图':'放大 2×';
  largeCanvas.parentElement.scrollTo(0,0);
}
zoomButton.onclick=()=>setProjectionZoom(!largeCanvas.classList.contains('zoomed'));

function drawLargeProjection(){
  if(!projectionDialog.open) return;
  const pierce=state.mode==='pierce';
  drawProjectionCard('projectionLarge',pierce?orthoBox():secBox(),pierce?paintOrthoView:paintSectionView);
}
document.querySelectorAll('.expand').forEach(button=>{
  button.onclick=()=>{
    document.getElementById('projectionTitle').textContent=document.getElementById('shapeName').textContent+' · 三视图';
    setProjectionZoom(false);
    projectionDialog.showModal();
    drawLargeProjection();
  };
});
document.getElementById('closeProjection').onclick=()=>projectionDialog.close();
new ResizeObserver(drawLargeProjection).observe(largeCanvas);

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

  const large=id==='projectionLarge';
  const pad=large && w>500?24:12, labH=large?25:17;
  gap=Math.max(gap,2*(zr+yr)*labH/(h-2*pad-2*labH));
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

    ctx.font=large?'500 15px system-ui':'500 11px system-ui';
    ctx.fillStyle=palette.secondary;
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
  if(k==='cylinder') return Math.abs(p[2])<=CYL.h && p[0]*p[0]+p[1]*p[1]<=CYL.r*CYL.r+EPS;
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
    drawContact(ctx,projected[0],2.5,!visible(pts[0]),sheet);
    ctx.restore();
    return;
  }
  if(!sheet && pts.length>2){
    ctx.beginPath();
    projected.forEach(({x,y},i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();
    ctx.fillStyle=hexA(palette.cut,.12); ctx.fill();
  }
  const cylinder=solid.key==='cylinder';
  const axialCylinder=cylinder && Math.hypot(toEye[0],toEye[1])<EPS;
  // 侧看端面时弦与可见端边重合，保留端边，避免在实线上叠一层虚线。
  const side=Math.abs(toEye[2])<EPS;
  const segmentCount=pts.length===2 ? 1 : pts.length;
  const flags=pts.map((p,i)=>{
    const next=pts[(i+1)%pts.length];
    const capChord=!section.circle && Math.abs(p[2]-next[2])<EPS &&
      (cylinder ? Math.abs(Math.abs(p[2])-CYL.h)<EPS
                : solid.key==='cone' && Math.abs(p[2]+CONE.h)<EPS);
    if(side && capChord) return null;
    // 沿轴看时，柱壁上的圆弧和近端圆边重合。保留可见圆边，端面弦独立判定。
    if(axialCylinder && section.curve && !capChord &&
       Math.min(p[2]*toEye[2],next[2]*toEye[2])<CYL.h-EPS) return null;
    // 曲线的弦中点落在实体内部，沿曲线使用表面采样点判定。
    return visible(section.curve?p:V.mul(V.add(p,next),0.5));
  });
  for(const vis of [false,true]){
    ctx.beginPath();
    let pen=false;
    for(let i=0;i<segmentCount;i++){
      if(flags[i]!==vis){ pen=false; continue; }
      const a=projected[i], b=projected[(i+1)%pts.length];
      if(!pen) ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      pen=true;
    }
    ctx.setLineDash(vis?[]:[3,3]);
    ctx.strokeStyle=sheet ? (vis?'#99651b':'#8c5136') : (vis?palette.cut:palette.hidden);
    ctx.lineWidth=vis?1.9:1.55;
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
    ctx.strokeStyle=hexA(palette.edge,.85); ctx.lineWidth=1;
    ctx.beginPath(); for(const [A,B] of hid){ ctx.moveTo(A.x,A.y); ctx.lineTo(B.x,B.y); } ctx.stroke();
    ctx.restore();
  }
  ctx.strokeStyle=palette.edge; ctx.lineWidth=1.15; ctx.lineJoin='round';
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

// 卡片和放大图只改变比例，使用与主画布相同的三维轮廓和遮挡算法。
function paintOrthoView(ctx,key,map,scale){
  const frame=ORTHO_FRAMES[key];
  const project=p=>map(...frame.uv(p));
  drawPipeLines(ctx,V.mul(frame.dir,-1),project,scale<75,true,false);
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
  ctx.fillText(`立体  ${solidName()}   ${BASE[state.type].en}`, W-M-40, M+56);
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
  ctx.fillText(solidName(), tx+16, ty+33);
  ctx.textAlign='right';
  ctx.font='9px ui-monospace,monospace';
  ctx.fillStyle='rgba(44,44,38,.45)';
  ctx.fillText(BASE[state.type].en, tx+tw-16, ty+33);

  const now=new Date();
  const pad2=n=>String(n).padStart(2,'0');
  const dateStr=`${now.getFullYear()}-${pad2(now.getMonth()+1)}-${pad2(now.getDate())}`;
  const cells=[
    ['立体 / SOLID', solidName()],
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
  a.download=`三视图-${solidName()}.png`;
  a.href=sheet.toDataURL('image/png');
  a.click();
};
