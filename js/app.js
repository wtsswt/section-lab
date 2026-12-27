'use strict';

/* 状态 */
const state = {
  type:'cube', faces:6, mode:'section',
  tilt:54.7, azim:45, off:0,
  pivot:0, locked:false,         // 选点后锁定 h=0，解锁后可从 P 平移
  yaw:52, pitch:21, dist:6.4,
  showEdges:true, showPlane:true, fullLines:false,
  auto:false, compare:false
};
let solid = null, section = null, lastCls = null;
let compareSec = null;
let saved = [];
let dirty = true;
let fastRender = false;   // 拖拽中：降低网格密度
const markDirty = ()=>{ dirty = true; };
// 原生滑杆和读数立即更新。连续输入只在下一次绘制前求解最新值。
let sliderPending=false;
let previewUntil=0;
function flushSlider(){
  if(!sliderPending) return;
  sliderPending=false;
  if(state.mode==='pierce'){
    // 新参数立刻绘制，只有高精度的表面填色等输入停下后再补。
    previewUntil=performance.now()+100;
    refreshPierce();
  }else refresh();
}
// 同一帧内点击保存、对比、导出或切换模式时，先提交最后一次输入。
document.addEventListener('click',flushSlider,true);

/* 旋转点。0 始终为原点，旋转点的编号与存档保持一致。 */
let pivotCache = null;

function pivotList(){
  if(pivotCache) return pivotCache;
  const L = [{label:'中心 · 原点', tag:'CENTER', p:[0,0,0]}];
  if(!solid){ pivotCache=L; return L; }

  if(solid.key==='cone'){
    L.push({label:'锥顶', tag:'APEX', p:[0,0,CONE.apex]});
    L.push({label:'底心', tag:'BASE', p:[0,0,-CONE.h]});
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;
      L.push({label:`底圆 ${i*90}°`, tag:'RIM', p:[CONE.r*Math.cos(a),CONE.r*Math.sin(a),-CONE.h]});
    }
  } else if(solid.key==='cylinder'){
    L.push({label:'上底心', tag:'TOP', p:[0,0,CYL.h]});
    L.push({label:'下底心', tag:'BOT', p:[0,0,-CYL.h]});
    for(const z of [CYL.h,-CYL.h]){
      const pre = z>0 ? '上底圆' : '下底圆';
      for(let i=0;i<4;i++){
        const a=i*Math.PI/2;
        L.push({label:`${pre} ${i*90}°`, tag:'RIM', p:[CYL.r*Math.cos(a),CYL.r*Math.sin(a),z]});
      }
    }
  } else if(solid.key==='sphere'){
    L.push({label:'球顶 +Z', tag:'POLE', p:[0,0,SPH.R]});
    L.push({label:'球底 −Z', tag:'POLE', p:[0,0,-SPH.R]});
    L.push({label:'+X 极点', tag:'POLE', p:[SPH.R,0,0]});
    L.push({label:'−X 极点', tag:'POLE', p:[-SPH.R,0,0]});
    L.push({label:'+Y 极点', tag:'POLE', p:[0,SPH.R,0]});
    L.push({label:'−Y 极点', tag:'POLE', p:[0,-SPH.R,0]});
  } else {
    // 多面体：去重后的真顶点，按 z 从高到低、同高按方位角排，编号 V1…Vn
    const uniq = [];
    for(const p of solid.verts){
      if(uniq.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2])<1e-4)) continue;
      uniq.push(p);
    }
    uniq.sort((a,b)=> b[2]-a[2] || Math.atan2(a[1],a[0])-Math.atan2(b[1],b[0]));
    uniq.forEach((p,i)=>{
      const apex=solid.key==='pyramid' && i===0;
      L.push({label:apex?'锥顶 V1':`顶点 V${i+1}`,tag:apex?'APEX':'VERTEX',p});
    });
  }
  pivotCache=L;
  return L;
}
function invalidatePivots(){ pivotCache=null; }

function pivotOf(){
  const L=pivotList();
  return L[clamp(Math.round(state.pivot)||0,0,L.length-1)];
}

function planeOf(){
  return cuttingPlane(pivotOf().p,state.tilt,state.azim,state.off);
}

function refreshPierce(){
  solvePierce();
  document.querySelectorAll('[data-pipe]').forEach(b=>{
    b.classList.toggle('on', b.dataset.pipe===pipe.type);
  });
  const cls=classifyPierce();
  document.getElementById('pcName').textContent=cls.name;
  document.getElementById('pcRule').textContent=cls.rule;
  document.getElementById('pcSize').textContent=cls.size;
  document.getElementById('pcNote').textContent=cls.note+
    (pipeContacts.length?' 实心点可见，空心点被挡。':'');

  document.getElementById('pcBranches').textContent=pipeCurves.length;
  let zmin=Infinity,zmax=-Infinity,total=0;
  for(const c of pipeCurves) for(const p of c.pts){ if(p[2]<zmin)zmin=p[2]; if(p[2]>zmax)zmax=p[2]; total++; }
  document.getElementById('pcSpan').textContent=pipeCurves.length?(zmax-zmin).toFixed(2):'—';
  document.getElementById('pcPts').textContent=total||'—';

  const geo = pipe.type==='sphere' ? '球' : pipe.type==='cone' ? '圆锥'
            : hollowCross() ? '空心圆柱' : '圆柱';
  const main = hollowMain() ? '空心圆柱' : '圆柱';
  document.getElementById('shapeName').textContent=`${main} ∩ ${geo}`;
  const kMain = hollowMain() ? 'TUBE' : 'CYLINDER';
  const kCross = pipe.type==='sphere' ? 'SPHERE' : pipe.type==='cone' ? 'CONE'
               : hollowCross() ? 'TUBE' : 'CYLINDER';
  document.getElementById('shapeKicker').textContent = `INTERSECTION · ${kMain} × ${kCross}`;
  const wall = hollowMain()
    ? ` · 内孔 r₁ ${PIPE_A.r.toFixed(2)} · 壁厚 ${(PIPE_A.R-PIPE_A.r).toFixed(2)}` : '';
  const wall2 = hollowCross()
    ? ` · 从体内孔 r₂ ${pipe.r.toFixed(2)} · 壁厚 ${(pipe.R-pipe.r).toFixed(2)}` : '';
  document.getElementById('shapeMeta').textContent =
    `主体 R₁ ${PIPE_A.R.toFixed(2)}${wall} · 从体 R₂ ${pipe.R.toFixed(2)}${wall2} · z₀ ${pipe.z0.toFixed(2)} · e ${pipe.e.toFixed(2)}`;

  drawOrtho();
  markDirty();
}
/* UI 构建 */
const ICONS = {
  cube:'<path d="M12 3.2 20 7.4v9.2L12 20.8 4 16.6V7.4z"/><path d="M4.3 7.6 12 11.6l7.7-4"/><path d="M12 11.6v9"/>',
  tetra:'<path d="M12 3.6 20.4 18H3.6z"/><path d="M12 3.6v8.2M3.9 17.6l8.1-5.8M20.1 17.6 12 11.8"/>',
  octa:'<path d="M12 3 20 12l-8 9-8-9z"/><path d="M4 12h16M12 3v18"/>',
  dodeca:'<path d="M12 3.2 20.2 8.9 17.4 18.4H6.6L3.8 8.9z"/><path d="M12 3.2v6.3M20.2 8.9 12 9.5M6.6 18.4 12 9.5M17.4 18.4 12 9.5M3.8 8.9 12 9.5"/>',
  icosa:'<path d="M12 3.4 20.4 17.6H3.6z"/><path d="M7.6 9.4h8.8M12 3.4l-3.4 6M12 3.4l3.4 6M3.6 17.6l4-8.2M20.4 17.6l-4-8.2M8.4 17.6 7.6 9.4M15.6 17.6l.8-8.2"/>',
  cylinder:'<ellipse cx="12" cy="7" rx="7.2" ry="3"/><path d="M4.8 7v10c0 1.66 3.22 3 7.2 3s7.2-1.34 7.2-3V7"/>',
  cone:'<path d="M12 3.4 20 18.4M12 3.4 4 18.4"/><ellipse cx="12" cy="18.4" rx="8" ry="3"/>',
  sphere:'<circle cx="12" cy="12" r="8.4"/><ellipse cx="12" cy="12" rx="8.4" ry="3.1"/><path d="M12 3.6c-4 4-4 12.8 0 16.8M12 3.6c4 4 4 12.8 0 16.8"/>',
  prism:'<path d="M8 4.4h8l3.6 3.3-3.6 3.3H8L4.4 7.7z"/><path d="M4.4 7.7v7.9l3.6 3.2h8l3.6-3.2V7.7"/><path d="M8 11v7.8M16 11v7.8"/>',
  pyramid:'<path d="M12 3.4 3.6 15.9 12 20.6l8.4-4.7z"/><path d="M3.6 15.9h16.8M12 3.4v17.2"/>'
};
const ORDER = ['cube','tetra','octa','dodeca','icosa','cylinder','cone','sphere','prism','pyramid'];

function buildUI(){
  const fill=(box,keys)=>{
    box.innerHTML = keys.map(k=>`
      <button class="solid-btn${state.type===k?' on':''}" data-solid="${k}">
        <svg viewBox="0 0 24 24">${ICONS[k]}</svg>
        <i>${BASE[k].name}</i>
      </button>`).join('');
  };
  fill(document.getElementById('solidGrid'), ORDER);

  document.querySelectorAll('[data-solid]').forEach(b=>{
    b.onclick=()=>{ if(state.type!==b.dataset.solid) setSolid(b.dataset.solid); };
  });
}

function syncTracks(ids){
  for(const id of ids){
    const el=document.getElementById(id);
    el.style.setProperty('--pos',100*(el.value-el.min)/(el.max-el.min)+'%');
  }
}

function syncPlane(){
  const tilt=document.getElementById('tilt');
  const exact=state.type==='cone' && state.tilt===parabolaTilt;
  const step=exact?'any':'0.1';
  if(tilt.step!==step) tilt.step=step;
  tilt.value=state.tilt;
  document.getElementById('azim').value=state.azim;
  document.getElementById('off').value=state.off;
  document.getElementById('vTilt').textContent=state.tilt.toFixed(exact?6:1)+'°';
  document.getElementById('vAzim').textContent=state.azim+'°';
  document.getElementById('vOff').textContent=state.off.toFixed(2);
  syncTracks(['tilt','azim','off']);
}
function syncSliders(){
  syncPlane();
  document.getElementById('faces').value=state.faces;
  document.getElementById('faceVal').textContent=state.faces;
  syncTracks(['faces']);
  syncPivotUI();
}

const pivotSelect=document.getElementById('pivotSel');
const pivotLock=document.getElementById('pivotLock');
const autoButton=document.getElementById('btnAuto');
let autoRemainder=0;

function setAuto(enabled){
  state.auto=enabled && state.tilt>0;
  autoRemainder=0;
  autoButton.classList.toggle('on',state.auto);
  autoButton.setAttribute('aria-pressed',String(state.auto));
  autoButton.textContent=state.auto?'暂停旋转':'自动旋转';
}
function buildPivotUI(){
  const list=pivotList();
  state.pivot=clamp(state.pivot,0,list.length-1);
  pivotSelect.replaceChildren(...list.map((o,i)=>new Option(o.label,i)));
}
function formatCoord(x){
  return x.toFixed(2).replace('-0.00','0.00');
}
function syncPivotUI(){
  const {p,label}=pivotOf();
  pivotSelect.value=String(state.pivot);
  pivotLock.checked=state.locked;
  document.getElementById('off').disabled=state.locked;
  document.getElementById('pivotName').textContent=label;
  document.getElementById('pivotVal').textContent='P ('+p.map(formatCoord).join(', ')+')';
}
function showPlaneHint(cls){
  const apex=solid.key==='cone' && pivotOf().tag==='APEX' && !state.off;
  const horizontal=state.tilt===0;
  autoButton.disabled=horizontal;
  autoButton.title=horizontal?'水平面不随方位角改变，请先增大倾角':'改变方位角 φ，保持观察方向';
  const message=apex && section.pts.length<3 ? cls.rule
    : horizontal ? '水平面不随方位角改变。增大倾角后可旋转。'
    : apex ? '平面经过锥顶 P。改变方位角 φ 可绕锥轴转动三角形，改变倾角 θ 可调整底边长度。'
    : state.locked ? '切割平面始终经过 P。取消勾选后可沿法向平移。'
    : '勾选「始终过 P」可将偏移归零并锁定。拖动画布改变视角，调整方位角转动平面。';
  const hint=document.getElementById('pivotHint');
  if(hint.textContent!==message) hint.textContent=message;
  const status=document.getElementById('planeStatus');
  const text=apex && section.pts.length===1 ? '仅过锥顶，试试 θ = 90°'
    : horizontal ? cls.name+' · 水平面' : cls.name;
  if(status.textContent!==text) status.textContent=text;
}
function setPivot(i){
  setAuto(false);
  state.pivot=clamp(i,0,pivotList().length-1);
  state.off=0;
  state.locked=state.pivot!==0;
  if(state.locked) Object.assign(state,pivotAngles(solid,pivotOf(),state));
  syncSliders();
  refresh();
}

/* 状态刷新 */
/* ---------- 相贯线面板 ---------- */
function buildPipeUI(){
  const box=document.getElementById('pipeGrid');
  box.innerHTML = [['cylinder','圆柱'],['cone','圆锥'],['sphere','球']].map(([k,label])=>`
    <button class="solid-btn${pipe.type===k?' on':''}" data-pipe="${k}">
      <svg viewBox="0 0 24 24">${ICONS[k]}</svg>
      <i>${label}</i>
    </button>`).join('');
  box.querySelectorAll('.solid-btn').forEach(b=>{
    b.classList.toggle('on', b.dataset.pipe===pipe.type);
    b.onclick=()=>setPipeType(b.dataset.pipe);
  });

  document.getElementById('modeSeg').querySelectorAll('button').forEach(b=>{
    b.onclick=()=>switchMode(b.dataset.mode);
  });

  ['mainR','pipeR','pipeInner','pipeZ','pipeE'].forEach(id=>{
    const el=document.getElementById(id);
    el.addEventListener('input',()=>{
      if(id==='mainR') PIPE_A.r=Math.min(+el.value, PIPE_A.R-0.05);
      if(id==='pipeR'){ pipe.R=+el.value; syncCrossLimit(); }
      if(id==='pipeInner') pipe.r=+el.value;
      if(id==='pipeZ') pipe.z0=+el.value;
      if(id==='pipeE') pipe.e=+el.value;
      syncPipeVals();
      sliderPending=true;
    });
  });
  document.getElementById('fullLines').onchange=e=>{
    state.fullLines=e.target.checked;
    drawOrtho();
    markDirty();
  };
  syncCrossLimit();
  syncPipeVals();
}

/* 从体内孔半径必须小于外半径：滑杆上限跟着 R₂ 走，R₂ 调小时把 r₂ 一起压下来，
   否则会得到壁厚为零甚至为负的管子。 */
function crossInnerMax(){ return Math.max(0.10, +(pipe.R-0.06).toFixed(2)); }
function syncCrossLimit(){
  const el=document.getElementById('pipeInner');
  if(!el) return;
  el.max=crossInnerMax();
  if(pipe.r>crossInnerMax()) pipe.r=crossInnerMax();
  el.value=pipe.r;
}

function syncPipeVals(){
  document.getElementById('pipeE').value=pipe.e;
  document.getElementById('pipeZ').value=pipe.z0;
  document.getElementById('mainR').value=PIPE_A.r;
  document.getElementById('mainRVal').textContent=PIPE_A.r.toFixed(2);
  document.getElementById('mainWallVal').textContent=(PIPE_A.R-PIPE_A.r).toFixed(2);
  document.getElementById('mainShapeName').textContent = pipe.type==='cone' ? '实心圆柱'
    : hollowMain() ? '纵向空心圆柱' : '实心圆柱';
  document.getElementById('mainInnerWrap').classList.toggle('hidden-block', pipe.type==='cone');
  syncTracks(['mainR','pipeR','pipeInner','pipeE','pipeZ']);
  document.getElementById('pipeRVal').textContent=pipe.R.toFixed(2);
  document.getElementById('pipeZVal').textContent=pipe.z0.toFixed(2);
  document.getElementById('pipeEVal').textContent=pipe.e.toFixed(2);
  const rc=Math.min(pipe.r, crossInnerMax());
  document.getElementById('pipeInnerVal').textContent=rc.toFixed(2);
  document.getElementById('pipeWallVal').textContent=(pipe.R-rc).toFixed(2);
  document.getElementById('crossInnerWrap').classList.toggle('hidden-block', pipe.type!=='cylinder');
}

function setPipeType(t){
  const prev=pipe.type;
  if(t==='cone' && prev!=='cone') savedMainR=PIPE_A.r;   // 换回圆柱时把主体的空心半径还回去
  pipe.type=t;
  pipe.R = t==='sphere' ? 1.25 : t==='cone' ? 1.90 : PIPE_DEFAULTS.R;
  const rEl=document.getElementById('pipeR');
  rEl.max = t==='cone' ? 2.40 : 1.55;      // 圆锥又细又长，底圆要更大才能穿透主体
  rEl.value=pipe.R;
  // 圆锥只与实心主体相贯：锥面与圆筒内壁那一组不在这里做
  if(t==='cone'){ PIPE_A.r=0; document.getElementById('mainR').value=0; }
  else if(prev==='cone'){ PIPE_A.r=savedMainR; document.getElementById('mainR').value=PIPE_A.r; }
  document.getElementById('pipeGrid').querySelectorAll('.solid-btn').forEach(b=>{
    b.classList.toggle('on', b.dataset.pipe===t);
  });
  document.getElementById('pipeHint').textContent =
    t==='sphere' ? '球心在 (0, e, z₀)。球与柱壁的交线由半径和偏距决定，靠近端面时还需考虑高度。'
    : t==='cone' ? '锥顶在 x = −L 一侧、底圆在 x = +L：R₂ 是底圆半径，锥面沿 +X 方向变粗；主体此时按实心圆柱计算。'
    : '从体轴线沿 x 方向，与主体轴线在 z₀ 高度相交；e ≠ 0 时两轴线错开。把从体空心半径 r₂ 调大，它也成为一根圆筒。';
  syncCrossLimit();
  syncPipeVals();
  refreshPierce();
}

function switchMode(m){
  previewUntil=0;
  if(m!==state.mode) setAuto(false);
  state.mode=m;
  const sec = (m==='section');
  document.getElementById('modeSeg').querySelectorAll('button').forEach(b=>{
    b.classList.toggle('on', b.dataset.mode===m);
  });
  document.getElementById('solidWrap').classList.toggle('hidden-block', !sec);
  document.getElementById('planeWrap').classList.toggle('hidden-block', !sec);
  document.getElementById('planeStatus').classList.toggle('hidden-block', !sec);
  document.getElementById('pipePanel').classList.toggle('hidden-block', sec);
  document.getElementById('secViewWrap').classList.toggle('hidden-block', !sec);
  document.getElementById('secOrthoWrap').classList.toggle('hidden-block', !sec);
  document.getElementById('secStoreWrap').classList.toggle('hidden-block', !sec);
  document.getElementById('pipeRight').classList.toggle('hidden-block', sec);
  document.getElementById('btnCompare').classList.toggle('hidden-block', !sec);
  const bar=document.querySelector('.plane-bar');
  if(bar) bar.classList.toggle('hidden-block', !sec);
  const chipPlane=document.querySelector('[data-toggle="plane"]');
  if(chipPlane) chipPlane.classList.toggle('hidden-block', !sec);

  if(sec){ syncSliders(); refresh(); }
  else refreshPierce();
  resize();
  markDirty();
}

function setSolid(key, resetPlane=true){
  state.type=key;
  solid = buildSolid(key, state.faces);
  invalidatePivots();
  setAuto(false);
  if(resetPlane) Object.assign(state,{pivot:0,locked:false});
  buildPivotUI();
  document.querySelectorAll('[data-solid]').forEach(b=>b.classList.toggle('on', b.dataset.solid===key));

  document.getElementById('conePresets').classList.toggle('hidden-block',key!=='cone');
  // 棱数滑杆只对棱柱 / 棱锥有意义，其余立体整块隐藏，不留灰掉的控件
  const prismatic = (key==='prism'||key==='pyramid');
  document.getElementById('faceWrap').classList.toggle('hidden-block', !prismatic);

  if(resetPlane){
    if(key==='cube'){ state.tilt=54.7; state.azim=45; state.off=0; }
    else if(key==='sphere'){ state.tilt=90; state.azim=0; state.off=0; }
    else { state.tilt=42; state.azim=28; state.off=0; }
  }
  syncSliders();
  refresh();
}

function solidName(){
  if(solid.key==='prism') return '正'+cnNum(solid.faceN)+'棱柱';
  if(solid.key==='pyramid') return '正'+cnNum(solid.faceN)+'棱锥';
  return BASE[solid.key].name;
}

function refresh(){
  if(!solid) return;
  const plane = planeOf();
  section = solveSection(solid, plane);

  // 标题
  const base=BASE[solid.key];
  const name=solidName();
  let meta=`${solid.nv} 个顶点 · ${solid.ne} 条棱 · ${solid.nf} 个面`;
  if(solid.key==='prism' || solid.key==='pyramid'){
    meta+=' · 底面'+polyName(solid.faceN);
  } else if(solid.key==='cylinder'){
    meta=`曲面 · 半径 ${CYL.r} · 高 ${2*CYL.h} · 按高度求交`;
  } else if(solid.key==='cone'){
    meta=`曲面 · 底半径 ${CONE.r} · 高 ${CONE.H} · 按高度求交`;
  } else if(solid.key==='sphere'){
    meta=`曲面 · 半径 ${SPH.R} · 非退化截面为圆`;
  }
  document.getElementById('shapeName').textContent=name;
  document.getElementById('shapeKicker').textContent=base.kicker;
  document.getElementById('shapeMeta').textContent=meta;

  const hasSection = section.pts.length>2;
  const cls = classifySection(solid, plane, section);
  document.getElementById('secName').textContent = cls.name;
  document.getElementById('secLive').textContent = hasSection?'LIVE':'IDLE';
  document.getElementById('secLive').classList.toggle('idle',!hasSection);
  document.getElementById('stPerimeter').textContent = hasSection?section.perim.toFixed(2):'—';
  document.getElementById('stArea').textContent = section.pts.length?section.area.toFixed(2):'—';
  document.getElementById('stVerts').textContent = hasSection?(section.curve?'—':section.pts.length):'—';
  lastCls = cls;
  showPlaneHint(cls);
  document.getElementById('critName').textContent = cls.name;
  document.getElementById('critRule').textContent = cls.rule;
  document.getElementById('critSize').textContent = cls.size;

  // 平面法向提示
  const n = plane.n;
  const nrm = 'n = ('+n.map(formatCoord).join(', ')+')';
  document.getElementById('thumbTag').textContent = nrm;

  document.getElementById('offsetHint').textContent =
    state.locked ? 'h = 0，平面经过旋转点 P。' :
    `从 P 沿法向移动 ${OFFSET_SCALE}h = ${(state.off*OFFSET_SCALE).toFixed(4)}。`;
  document.getElementById('eqLine').textContent =
    n.map((v,i)=>{
      const magnitude=Math.abs(v).toFixed(2);
      const negative=v<0 && magnitude!=='0.00';
      const sign=i ? (negative?' − ':' + ') : (negative?'−':'');
      return sign+magnitude+'xyz'[i];
    }).join('')+' = '+formatCoord(plane.d);

  document.getElementById('footNote').textContent=section.pts.length===1 ? '实心点可见，空心点被挡。'
    : !hasSection ? cls.rule
    : section.circle ? '圆的面积和周长按半径精确计算。'
    : section.curve ? '按曲线采样点与端面弦估算面积和周长。'
    : '按截面顶点计算边长、周长和面积。';
  document.getElementById('saveBtn').disabled=!hasSection;
  document.getElementById('btnCompare').disabled=!hasSection && !state.compare;
  drawThumb();
  drawOrthoSec();
  markDirty();
}

/* 交互 */
let drag=null;
const pointers=new Map();
let pinch=null, tap=null, lastTap=0;

function resetView(){
  camSegSet('iso');
  flyTo(CAM_PRESETS.iso, 320);
}

view.addEventListener('pointerdown',e=>{
  view.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===2){
    const [a,b]=[...pointers.values()];
    pinch={len:Math.hypot(a.x-b.x,a.y-b.y)||1, dist:state.dist};
    drag=null; tap=null;
  }else if(pointers.size===1){
    drag={x:e.clientX,y:e.clientY};
    tap={x:e.clientX,y:e.clientY,t:Date.now(),moved:false};
  }
});
view.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pinch && pointers.size>=2){
    const [a,b]=[...pointers.values()];
    const len=Math.hypot(a.x-b.x,a.y-b.y)||1;
    stopFly();
    fastRender=state.mode==='pierce';
    state.dist = clamp(pinch.dist*pinch.len/len, 3.4, 12);
    markDirty();
    return;
  }
  if(!drag) return;
  const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
  if(tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>10) tap.moved=true;
  drag={x:e.clientX,y:e.clientY};
  stopFly();
  fastRender = state.mode==='pierce';
  state.yaw += dx*0.42;
  state.pitch = clamp(state.pitch - dy*0.36,-90,90);
  camSegSet(null);            // 手动转过之后就不属于任何预设视角了
  markDirty();
});
function endPointer(e){
  pointers.delete(e.pointerId);
  if(pointers.size<2) pinch=null;
  if(pointers.size===1){ const p=[...pointers.values()][0]; drag={x:p.x,y:p.y}; }
  else if(pointers.size===0){
    drag=null;
    // 双击 / 双指点按：复位视角（触摸端没有可靠 dblclick）
    if(fastRender){ fastRender=false; markDirty(); }
    if(tap && !tap.moved && Date.now()-tap.t<300){
      const now=Date.now();
      if(now-lastTap<340) { resetView(); lastTap=0; }
      else lastTap=now;
    }
    tap=null;
  }
}
view.addEventListener('pointerup',endPointer);
view.addEventListener('pointercancel',endPointer);
view.addEventListener('dblclick',resetView);
view.addEventListener('wheel',e=>{
  e.preventDefault();
  stopFly();
  state.dist = clamp(state.dist + Math.sign(e.deltaY)*0.32, 3.4, 12);
  markDirty();
},{passive:false});

document.querySelectorAll('.chip[data-toggle]').forEach(c=>{
  c.onclick=()=>{
    const k=c.dataset.toggle;
    if(k==='edges'){ state.showEdges=!state.showEdges; c.classList.toggle('on',state.showEdges); }
    if(k==='plane'){ state.showPlane=!state.showPlane; c.classList.toggle('on',state.showPlane); }
    markDirty();
  };
});

autoButton.onclick=()=>setAuto(!state.auto);

/* 视角：主视 / 俯视 / 左视 / 立体。都是真的把 3D 相机转过去，所以任何时候
   接着拖都能从当前方向继续转，不会从"平面图"跳回立体。
   立体同时是复位：角度和缩放一起回默认，因此不再单设「复位视角」按钮。 */
/* 国标（第一角）把 +X 定在物体的左向、+Y 定在前向、+Z 定在上向，整页统一按这套走：
   主视从前方（+Y 一侧）看，画面里 X 指向左、Z 指向上、Y 垂直纸面朝观察者；
   俯视从上往下看，X 仍向左、Y 向下（前方）；
   左视从左侧（+X 一侧）看，Y 向右（前方）、Z 向上。
   三个预设只改 yaw/pitch，世界坐标本身不变，所以平面方程、判型、统计都不受影响。 */
const CAM_PRESETS={
  front:{yaw:90, pitch:0},
  top:  {yaw:90, pitch:90},
  left: {yaw:0,  pitch:0},
  iso:  {yaw:52,  pitch:21, dist:6.4}    // 带 dist 的才算复位，其余只改角度
};

function camSegSet(mode){
  document.querySelectorAll('#viewSeg button').forEach(b=>b.classList.toggle('on',b.dataset.cam===mode));
}
document.querySelectorAll('#viewSeg button').forEach(b=>{
  b.onclick=()=>{
    const k=b.dataset.cam;
    camSegSet(k);
    flyTo(CAM_PRESETS[k]||CAM_PRESETS.iso);
  };
});

['tilt','azim','off'].forEach(id=>{
  const el=document.getElementById(id);
  el.addEventListener('input',()=>{
    if(id==='tilt'){
      state.tilt=Math.round(el.value*10)/10;
      if(!state.tilt) setAuto(false);
    }
    if(id==='azim'){
      // 手动定位方位角时，自动旋转不能在下一帧覆盖滑杆值。
      setAuto(false);
      state.azim=+el.value;
    }
    if(id==='off' && !state.locked) state.off=+el.value;
    syncPlane();
    sliderPending=true;
  });
});

function revealPlane(){
  if(matchMedia('(max-width:960px)').matches){
    document.querySelector('.stage-col').scrollIntoView({block:'nearest'});
  }
}
document.getElementById('apexPreset').onclick=()=>{
  // 演示从立体视角开始，避免俯视时把整块三角形看成一条直线。
  stopFly();
  Object.assign(state,CAM_PRESETS.iso,{azim:28});
  camSegSet('iso');
  setPivot(pivotList().findIndex(o=>o.tag==='APEX'));
  setAuto(true);
  revealPlane();
};
document.getElementById('parabolaPreset').onclick=()=>{
  setAuto(false);
  Object.assign(state,{pivot:0,locked:false,off:0,tilt:parabolaTilt});
  syncSliders();
  refresh();
  revealPlane();
};

pivotSelect.onchange=()=>setPivot(+pivotSelect.value);
pivotLock.onchange=()=>{
  state.locked=pivotLock.checked;
  if(state.locked) state.off=0;
  syncSliders();
  refresh();
};

document.getElementById('faces').addEventListener('input',e=>{
  state.faces=+e.target.value;
  document.getElementById('faceVal').textContent=state.faces;
  syncTracks(['faces']);
  // 改棱数时锥顶仍为同一点。底面顶点已改变，明确回到原点。
  if(pivotOf().tag==='VERTEX'){
    Object.assign(state,{pivot:0,locked:false,off:0});
    syncPlane();
  }
  solid=buildSolid(state.type,state.faces);
  invalidatePivots();
  buildPivotUI();
  syncPivotUI();
  sliderPending=true;
});

/* 对比 */
function setCompare(enabled){
  state.compare=enabled;
  compareSec=enabled ? {pts:section.pts,p2:section.p2} : null;
  const btn=document.getElementById('btnCompare');
  btn.classList.toggle('on',enabled);
  btn.textContent=enabled ? '取消对比' : '对比截面';
  btn.disabled=!enabled && section.pts.length<3;
  drawThumb();
  markDirty();
}
document.getElementById('btnCompare').onclick=()=>setCompare(!state.compare);

/* 剖面存储 */
function addSaved(){
  if(!section || section.pts.length<3) return;
  if(saved.length>=8) saved.shift();
  saved.push({
    name:lastCls.name, faces:state.faces, pivot:state.pivot, locked:state.locked,
    solid:solidName(), point:pivotOf().label,
    perim:section.perim, area:section.area, n:section.pts.length,
    tilt:state.tilt, azim:state.azim, off:state.off, type:state.type
  });
  renderSaved();
}
function renderSaved(){
  const box=document.getElementById('savedList');
  document.getElementById('savedCount').textContent=`${saved.length} / 8`;
  if(!saved.length){
    box.innerHTML='<p class="empty-note">还没有存过截面。调整好平面后按上方「记录当前截面」。</p>';
  } else {
    box.innerHTML=saved.map((s,i)=>`
      <div class="saved-item">
        <span class="idx">${String(i+1).padStart(2,'0')}</span>
        <button class="restore" data-i="${i}">
          <span>${s.solid} · ${s.name}</span>
          <small>${s.point} · φ ${s.azim}° · A ${s.area.toFixed(2)}</small>
        </button>
        <button class="del" aria-label="删除第 ${i+1} 条记录" data-del="${i}">×</button>
      </div>`).join('');
  }
  box.querySelectorAll('.saved-item').forEach((el,i)=>{
    el.querySelector('.del').onclick=()=>{
      saved.splice(i,1);
      renderSaved();
    };
    el.querySelector('.restore').onclick=()=>{
      const s=saved[i];
      state.faces=s.faces; state.pivot=s.pivot; state.locked=s.locked;
      state.tilt=s.tilt; state.azim=s.azim; state.off=s.off;
      setSolid(s.type,false);
      revealPlane();
    };
  });
}

/* PNG 导出 */
document.getElementById('btnPng').onclick=()=>{
  const a=document.createElement('a');
  render();
  const mode=state.mode==='section'?'截面':'相贯线';
  const label=state.mode==='section'?lastCls.name:classifyPierce().name;
  a.download=[mode,document.getElementById('shapeName').textContent,label].join('-')+'.png';
  a.href=view.toDataURL('image/png');
  a.click();
};

document.getElementById('btnResetAll').onclick=()=>{
  stopFly();
  previewUntil=0;
  Object.assign(state,CAM_PRESETS.iso,{showEdges:true,showPlane:true});
  setAuto(false);
  document.querySelectorAll('[data-toggle]').forEach(b=>b.classList.add('on'));
  setCompare(false);
  camSegSet('iso');
  if(state.mode==='pierce'){
    state.fullLines=false;
    document.getElementById('fullLines').checked=false;
    Object.assign(pipe,PIPE_DEFAULTS);
    PIPE_A.r=savedMainR=DEFAULT_BORE;
    setPipeType(pipe.type);
  }else{
    state.faces=6;
    setSolid('cube');
  }
};
window.addEventListener('keydown',e=>{
  if(e.key==='Escape') document.getElementById('modal').classList.remove('show');
  if(e.key==='r'||e.key==='R') resetView();
});

document.getElementById('saveBtn').onclick=addSaved;

/* 主循环 */
let last=performance.now();
function loop(t){
  const dt=Math.min(50,t-last); last=t;
  if(previewUntil && performance.now()>=previewUntil){
    previewUntil=0;
    markDirty();
  }
  if(state.auto && state.mode==='section' && !document.getElementById('modal').classList.contains('show') && !projectionDialog.open){
    // 只累计不足一个滑杆步长的时间，求解、显示与存档共用同一角度。
    autoRemainder+=dt;
    const ticks=Math.floor(autoRemainder/5);
    autoRemainder-=ticks*5;
    state.azim=(Math.round(state.azim*10)+ticks)%3600/10;
    syncPlane();
    sliderPending=true;
  }
  flushSlider();
  if(stepFly(t)) dirty=true;
  if(dirty){ dirty=false; render(fastRender || previewUntil>0); }
  requestAnimationFrame(loop);
}

/* 启动 */
buildUI();
buildPipeUI();
setSolid('cube', true);
resize();
new ResizeObserver(()=>{ resize(); drawThumb(); }).observe(document.getElementById('stage'));
const rightPanel=document.querySelectorAll('.app > aside.panel')[1];
if(rightPanel) new ResizeObserver(()=>{ drawOrtho(); drawOrthoSec(); }).observe(rightPanel.querySelector('.panel-scroll'));
window.addEventListener('resize',()=>{ resize(); drawThumb(); drawOrtho(); drawOrthoSec(); });
renderSaved();
requestAnimationFrame(loop);

systemTheme.addEventListener('change',()=>{
  palette=readPalette();
  drawThumb();
  drawOrthoSec();
  drawOrtho();
  drawLargeProjection();
  markDirty();
});
