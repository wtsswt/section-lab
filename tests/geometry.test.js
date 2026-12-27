'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 以浏览器中的顺序加载无 DOM 依赖的脚本，不复制求解代码。
const context = vm.createContext({});
for (const name of ['geometry', 'sections', 'intersections', 'visibility']) {
  const file = path.join(__dirname, '../js', name + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
}
const {buildSolid, solveSection, classifySection, intersectSolids} = context;
const rad = Math.PI / 180;
const near = (x,y) => assert.ok(Math.abs(x-y)<1e-7, x+' ≠ '+y);

function cut(key, tilt, off=0) {
  const solid = buildSolid(key);
  const plane = {n:[Math.sin(tilt*rad),0,Math.cos(tilt*rad)], d:1.575*off};
  const result = solveSection(solid, plane);
  return {...result, ...classifySection(solid, plane, result)};
}

test('02–04、16、17：边缘、锥顶、底高和非正截面', () => {
  assert.ok(cut('cylinder',45,.92).area>0);
  assert.ok(cut('cone',30,-.78).area>0);
  const offset = cut('cone',90,.01);
  assert.match(offset.name,/双曲线/);
  for (const [x] of offset.pts) near(x,.01575);
  assert.equal(cut('cone',90).size,'底边 2.12 · 高 2.14');
  assert.match(cut('cylinder',1.5,.72).name,/截断/);
  assert.equal(cut('cube',15).name,'四边形');
  assert.equal(cut('cube',0).name,'正四边形');
  assert.equal(cut('cylinder',90).pts.length,4);
  assert.equal(cut('cone',90).pts.length,3);
  near(cut('sphere',0,.5).area,Math.PI*(1.42**2-.7875**2));
});

test('点接触、线接触与无交集', () => {
  assert.equal(cut('sphere',0,1.42/1.575).pts.length,1);
  assert.equal(cut('cylinder',90,.94/1.575).pts.length,2);
  assert.equal(cut('sphere',0,1).pts.length,0);
  assert.equal(cut('cone',0,1.28/1.575).pts.length,1);
});

test('10 种立体，棱柱、棱锥底面 3–16 边', () => {
  for (const key of ['cube','tetra','octa','icosa','dodeca','cone','sphere','cylinder']) {
    assert.ok(cut(key,42).area>0);
  }
  for (let faces=3;faces<=16;faces++) {
    for (const key of ['prism','pyramid']) {
      const result=solveSection(buildSolid(key,faces),{n:[0,0,1],d:0});
      assert.equal(result.pts.length,faces);
    }
  }
});

for (const key of ['cylinder','cone']) {
  test(key+' 扫描：以支撑值独立判断有无截面', () => {
    const solid=buildSolid(key);
    let count=0;
    for (let tilt=0;tilt<=90;tilt+=5) {
      const a=Math.sin(tilt*rad), b=Math.cos(tilt*rad);
      const lo=key==='cylinder'?-.94*a-1.14*b:-1.06*a-.86*b;
      const hi=key==='cylinder'?-lo:Math.max(1.28*b,1.06*a-.86*b);
      for (const azim of [0,45]) {
        const n=[a*Math.cos(azim*rad),a*Math.sin(azim*rad),b];
        for (let i=-100;i<=100;i++) {
          const d=i*.01575;
          const expected=d>lo+1e-6 && d<hi-1e-6;
          const {area}=solveSection(solid,{n,d});
          assert.equal(area>0,expected,[key,tilt,azim,i].join('/'));
          if (expected) count++;
        }
      }
    }
    assert.equal(count,key==='cylinder'?6310:5288);
  });
}

function intersect(type,R,e=0,z0=0,r=0,bore=0) {
  return intersectSolids({R:1,H:1.55,r},{type,R,e,z0,r:bore,L:1.55});
}

test('01、05–07、15：端面、相切、偏交和等径正交', () => {
  const high=intersect('cylinder',1.2,0,.85,.52);
  assert.ok(high.curves.some(c=>c.pieces.some(p=>p.cap===1)));
  assert.ok(high.curves.every(c=>c.closed));
  assert.equal(intersect('sphere',1).curves.length,1);
  assert.equal(intersect('sphere',.8,.2).isolated.length,1);
  assert.equal(intersect('sphere',1.25,.1,0,.52).curves.length,4);
  assert.equal(intersect('cylinder',.62,.1).curves.length,2);
  assert.equal(intersect('cylinder',.62,.5).curves.length,1);
  const equal=intersect('cylinder',1).curves;
  assert.equal(equal.length,2);
  for (const sign of [-1,1]) {
    assert.ok(equal.some(c=>c.closed && c.pts.every(([x,,z])=>Math.abs(z-sign*x)<1e-7)));
  }
});

test('相贯线采样点同时在两实体的有限表面上，包括端面相切', () => {
  for (const type of ['sphere','cylinder','cone']) {
    for (const [R,e,z0] of [[1.2,0,.85],[.76,.41,-.79],[1.55,.11,0],[.62,.2,.3],[1.25,.5,-.4]]) {
      const r=type==='cone'?0:.52;
      const {curves}=intersect(type,R,e,z0,r,.36);
      for (const curve of curves) for (const piece of curve.pieces) {
        for (const [x,y,z] of piece.pts) {
          const rho=Math.hypot(x,y);
          assert.ok(Math.abs(z)<=1.55+1e-8 && rho<=1+1e-8 && rho>=r-1e-8);
          if (piece.cap) near(z,1.55*piece.cap);
          else near(rho,piece.mIn?r:1);
          near(Math.hypot(y-e,z-z0,type==='sphere'?x:0),
            type==='cone'?R*(x+1.55)/3.1:piece.Rc);
        }
      }
    }
  }
});

// 方向均指向观察者。每个用例重建两实体，避免共享上一组的孔径与偏距。
const front=[0,1,0], top=[0,0,1], left=[1,0,0];
function projectPipes(options={}, bore=.52) {
  const {pipe,PIPE_A,PIPE_DEFAULTS}=vm.runInContext('({pipe,PIPE_A,PIPE_DEFAULTS})',context);
  Object.assign(pipe,PIPE_DEFAULTS,options);
  PIPE_A.r=bore;
  context.solvePierce();
  return context.projectionRuns;
}

test('双空心管主视：只在交叉区外画孔壁直虚线，区内保留真实交线', () => {
  const project=projectPipes({R:.60,r:.37});
  const {visible,hidden,hiddenEdges}=project(front);
  assert.equal(hiddenEdges.length,8);
  for(const {owner,pts} of hiddenEdges){
    for(const [x,,z] of pts){
      if(owner==='A'){
        near(Math.abs(x),.52);
        assert.ok(Math.abs(z)>=.60-1e-6);
      }else{
        near(Math.abs(z),.37);
        assert.ok(Math.abs(x)>=1-1e-6);
      }
    }
  }
  // 用两圆方程独立确定主视图每种壁面组合经过的点。
  for(const [rho,r] of [[1,.60],[1,.37],[.52,.60],[.52,.37]]){
    const runs=rho===1 && r===.60 ? visible : hidden;
    for(const sign of [-1,1]){
      assert.ok(runs.some(({pts})=>pts.some(([x,y,z])=>
        Math.abs(x-sign*rho)<1e-6 && Math.abs(y)<1e-6 && Math.abs(z-r)<1e-6)));
    }
  }
  for(const {pts} of visible) for(const [x,y,z] of pts){
    near(Math.hypot(x,y),1);
    near(Math.hypot(y,z),.60);
    assert.ok(y>=-1e-8);
  }
  const plain=project(front,false);
  assert.equal(plain.hiddenEdges.length+plain.visibleEdges.length,0);
  assert.equal(plain.hidden.length,hidden.length);
});

test('俯视与左视：正对管口只描一次圆，孔内没有穿孔直虚线', () => {
  const project=projectPipes({R:.60,r:.37});
  for(const [dir,owner,radii,radial] of [
    [top,'A',[1,.52],([x,y])=>Math.hypot(x,y)],
    [left,'B',[.60,.37],([,y,z])=>Math.hypot(y,z)]
  ]){
    const runs=project(dir);
    assert.equal(runs.visible.length+runs.hidden.length,0);
    const rings=runs.visibleEdges.filter(r=>r.owner===owner);
    assert.equal(rings.length,2);
    for(const r of radii){
      assert.ok(rings.some(({pts})=>pts.every(p=>Math.abs(radial(p)-r)<1e-7)));
    }
    assert.equal(runs.hiddenEdges.length,4);
    for(const {pts} of runs.hiddenEdges) for(const p of pts) assert.ok(radial(p)>=radii[0]-1e-6);
  }
  // 沿孔轴看时，穿过孔腔的射线和穿过材料的射线必须区别对待。
  assert.equal(context.rayBlocked([0,0,.9],top),false);
  assert.equal(context.rayBlocked([.7,0,.9],top),true);
  assert.equal(context.rayBlocked([1.1,0,0],left),false);
  assert.equal(context.rayBlocked([1.1,0,.5],left),true);
});

test('偏交、实心与等径正交：偏交保留远侧，重合的投影只描一次', () => {
  const offset=projectPipes({R:.62,e:.1},0)(front);
  assert.ok(offset.hidden.some(run=>run.pts.some(p=>p[1]<0)));
  assert.ok(offset.visible.some(run=>run.pts.some(p=>p[1]>.1)));
  assert.equal(offset.hiddenEdges.length,0);
  const equal=projectPipes({R:1},0)(front);
  assert.equal(equal.hidden.length,0);
  assert.equal(equal.visible.length,2);
  for(const {pts} of equal.visible) for(const [x,,z] of pts) near(Math.abs(x),Math.abs(z));
});

test('端面截断：圆边完整，保留可见弦，隐藏端面不额外画直虚线', () => {
  const project=projectPipes({R:1.2,r:.9,e:.15,z0:.85});
  const plan=project(top);
  const arcs=[...plan.visibleEdges,...plan.hiddenEdges].filter(run=>run.owner==='A');
  let length=0;
  for(const {pts} of arcs) for(let i=1;i<pts.length;i++){
    length+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);
  }
  assert.ok(Math.abs(length-2*Math.PI*1.52)<.001);
  assert.ok(plan.visible.some(({pts})=>pts.every(p=>Math.abs(p[2]-1.55)<1e-7)));
  assert.equal(plan.hidden.length,0);
  for(const dir of [front,left]){
    const view=project(dir);
    for(const {pts} of [...view.hidden,...view.hiddenEdges]){
      assert.ok(!pts.every(p=>Math.abs(p[2]-1.55)<1e-7));
    }
  }
});

test('同轴球：主、左视的内壁交圆各投影一次，等径相切只留一条直径', () => {
  for(const [R,bore,radius,group,count] of [[1.25,.52,.52,'hidden',2],[1,0,1,'visible',1]]){
    const project=projectPipes({type:'sphere',R},bore);
    for(const dir of [front,left]){
      const axis=dir===front?0:1;
      let length=0;
      for(const {pts} of project(dir)[group]){
        for(let i=1;i<pts.length;i++) length+=Math.abs(pts[i][axis]-pts[i-1][axis]);
      }
      near(length,2*radius*count);
    }
  }
});

test('R3-01/02：端面极点和擦切弦按实际几何独立计数',()=>{
  for(const z of [-.85,.85]){
    const pole=intersect('sphere',.70,0,z);
    assert.equal(pole.isolated.length,1);
    near(pole.isolated[0][2],Math.sign(z)*1.55);
    assert.equal(intersect('sphere',.70,0,z,.52).isolated.length,0);
    for(const e of [0,.01,.15]){
      const {curves}=intersect('cylinder',.70,e,z);
      assert.equal(curves.filter(c=>c.closed).length,2);
      assert.equal(curves.filter(c=>!c.closed && c.tangent).length,1);
      assert.equal(curves.length,3);
    }
  }
  assert.equal(intersect('sphere',1.55).isolated.length,2);
  assert.equal(intersect('cylinder',.70,0,.85,.52).curves.filter(c=>c.tangent).length,2);
});

test('R3-04/05：端面投影补齐，简图和完整隐藏轮廓分开核验',()=>{
  let project=projectPipes({type:'cone',R:1.90},0);
  for(const edges of [true,false]){
    const caps=project(left,edges).hidden.filter(({pts})=>
      pts.every(p=>Math.abs(Math.abs(p[2])-1.55)<1e-7));
    assert.equal(caps.length,2);
    for(const {pts} of caps) assert.ok(Math.abs(Math.abs(pts.at(-1)[1]-pts[0][1])-.286241)<1e-5);
  }
  project=projectPipes({R:.60,r:.37});
  const inBore=run=>run.owner==='B' && run.pts.some(([x,y])=>Math.hypot(x,y)<.52);
  assert.ok(!project(top).hiddenEdges.some(inBore));
  assert.ok(project(top,true,true).hiddenEdges.some(inBore));
  project=projectPipes({R:1.2,z0:-.85},0);
  const chords=project(top,true,true).hidden;
  assert.equal(chords.length,2);
  for(const {pts} of chords) near(Math.abs(pts.at(-1)[0]-pts[0][0]),2*Math.sqrt(.05));
});

test('R3-06：正对管口关闭棱线时，投影总弧长与几何并集一致',()=>{
  const project=projectPipes({R:.60,r:.37});
  for(const [dir,expected] of [[top,4*Math.asin(.60)+2*Math.PI*.52],[left,2*Math.PI*(.60+.37)]]){
    for(const sign of [-1,1]){
      const runs=project(dir.map(x=>x*sign),false);
      let length=0;
      for(const {pts} of runs.hidden) for(let i=1;i<pts.length;i++){
        length+=Math.hypot(...pts[i].map((v,j)=>dir[j]?0:v-pts[i-1][j]));
      }
      assert.equal(runs.visible.length,0);
      assert.ok(Math.abs(length-expected)<.0001);
    }
  }
});

test('R3-08：固定 φ=h=0，正方体的 901 档倾角只有两端是正方形',()=>{
  for(let i=0;i<=900;i++){
    const sec=cut('cube',i/10);
    assert.equal(sec.name==='正四边形',i===0 || i===900,'θ='+i/10);
  }
});

test('R3-09/10：临界倾角可区分相邻截面，真形辅助线长度、中心、垂直性一致',()=>{
  const critical=Math.atan2(2.14,1.06)/rad;
  for(const [tilt,pattern] of [[63.6,/椭圆/],[critical,/抛物线/],[63.7,/双曲线/]]){
    assert.match(cut('cone',tilt).name,pattern);
  }
  for(const sec of [cut('cone',42),cut('cone',critical),cut('cylinder',89.9,.1)]){
    const {major,minor}=sec.axes;
    const delta=({guide:[a,b]})=>[b[0]-a[0],b[1]-a[1]];
    const u=delta(major),v=delta(minor);
    near(Math.hypot(...u),major.len);
    near(Math.hypot(...v),minor.len);
    near(u[0]*v[0]+u[1]*v[1],0);
    for(const j of [0,1]){
      near(major.guide[0][j]+major.guide[1][j],minor.guide[0][j]+minor.guide[1][j]);
    }
  }
});

test('R5 过锥顶旋转：整周 3600 档都固定锥顶，底边端点随方位转动',()=>{
  const cone=buildSolid('cone'), apex=[0,0,1.28];
  for(let step=0;step<3600;step++){
    const phi=step/10;
    const plane=context.cuttingPlane(apex,90,phi);
    const sec=solveSection(cone,plane);
    assert.equal(sec.pts.length,3);
    const [a,b,p]=sec.pts;
    near(a[0],-1.06*Math.sin(phi*rad));
    near(a[1],1.06*Math.cos(phi*rad));
    near(a[2],-.86);
    near(b[0],-a[0]);
    near(b[1],-a[1]);
    near(b[2],-.86);
    near(Math.hypot(...p.map((v,i)=>v-apex[i])),0);
    near(sec.area,1.06*2.14);
    near(sec.p2[0][1],sec.p2[1][1]);
  }
});

test('R5 过锥顶的临界倾角区分点、母线、三角形，解锁平移后可离开锥顶',()=>{
  const cone=buildSolid('cone'), apex=[0,0,1.28];
  const critical=Math.atan2(2.14,1.06)/rad;
  for(const phi of [0,21.3,90,135,270,359.9]){
    for(const [tilt,count] of [[0,1],[42,1],[63.6,1],[critical,2],[63.7,3],[75,3],[90,3]]){
      const plane=context.cuttingPlane(apex,tilt,phi);
      const sec=solveSection(cone,plane);
      assert.equal(sec.pts.length,count,tilt+'/'+phi);
      for(const p of sec.pts) near(p.reduce((v,x,i)=>v+x*plane.n[i],0),plane.d);
      if(count<3) {near(sec.area,0);near(sec.perim,0);}
      else assert.ok(sec.area>0);
    }
    const plane=context.cuttingPlane(apex,90,phi,.01);
    near(plane.d,.01575);
    assert.ok(solveSection(cone,plane).curve);
  }
});

test('R5 真形横轴跨越原分支时连续，始终与截面法向垂直',()=>{
  for(const azim of [0,71,180,275]){
    let prev;
    for(const tilt of [0,25.8,25.9,90]){
      const plane=context.cuttingPlane([0,0,0],tilt,azim);
      const {u,w}=solveSection(buildSolid('cube'),plane);
      const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
      near(dot(u,plane.n),0);
      near(dot(u,w),0);
      if(prev) near(dot(u,prev),1);
      prev=u;
    }
  }
});
