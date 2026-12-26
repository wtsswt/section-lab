'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 以浏览器中的顺序加载无 DOM 依赖的脚本，不复制求解代码。
const context = vm.createContext({});
for (const name of ['geometry', 'sections', 'intersections']) {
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
