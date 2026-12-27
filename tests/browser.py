"""用 Python Playwright + Chromium 测试本地文件，或指定已发布的站点地址。"""
import sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright


def exercise(page):
    def slider(name, value):
        page.locator('#' + name).evaluate(
            """async (el,v)=>{
              el.value=v;
              el.dispatchEvent(new Event('input',{bubbles:true}));
              await new Promise(requestAnimationFrame);
            }""", value)

    def label(name):
        return page.locator('#' + name).text_content()

    click = page.click
    js = page.evaluate
    assert js("state.tilt === +tilt.value && state.tilt === 54.7")
    page.select_option('#pivotSel', '3')
    assert js("pivotLock.checked && off.disabled && state.off===0 && section.area>0")
    # 主动解锁并重建旧存档用例，V3 加负偏移才得到面积约 0.09 的小三角形。
    click('#pivotLock')
    slider('tilt',54.7)
    slider('azim',45)
    slider('off',-.12)
    assert label('stArea') == '0.09'
    click('#saveBtn')
    click('[data-solid=prism]')
    slider('faces', 3)
    slider('tilt', 0)
    click('#saveBtn')
    slider('faces', 9)
    click('[data-i="1"]')
    assert label('shapeName') == '正三棱柱' and label('stVerts') == '3'
    click('[data-i="0"]')
    assert js("state.pivot===3 && pivotSel.value==='3' && !off.disabled && state.off===-.12") and label('stArea') == '0.09'
    print('09/10/23 存档和滑杆通过')

    click('[data-solid=sphere]')
    slider('tilt', 0)
    click('#btnCompare')
    slider('tilt', 90)
    assert js("""()=>{const r=centerShape(compareSec.p2);
        return Math.abs(r.width-2.84)<1e-6 && Math.abs(r.height-2.84)<1e-6}""")
    click('#btnResetAll')
    assert label('btnCompare') == '对比截面' and not js('state.compare')
    slider('tilt', 0)
    slider('off', .2)
    click('#btnSheet')
    # 直接检查图纸主、左视图对应高度的金色实线像素。
    assert js("""()=>[587,1071].every(x=>{
      const y=Math.round(1202*.315-1.575*.2*330*.94/1.732);
      const data=sctx.getImageData(x-100,y-2,200,5).data;
      let hits=0;
      for(let i=0;i<data.length;i+=4)
        if(data[i]-data[i+2]>65 && data[i]<210) hits++;
      return hits>140;
    })""")
    click('#btnCloseModal')
    print('12/13/20 对比、图纸、重置通过')

    # 在当前测试页截获导出名称，避免写入用户下载目录。
    js("""()=>{window.names=[];window.headers=[];
      HTMLAnchorElement.prototype.click=function(){
        if(this.href.startsWith('data:image/png')) names.push(this.download);
      };
      const text=sctx.fillText.bind(sctx);
      sctx.fillText=(label,...args)=>{if(label.includes('截面')) headers.push(label);text(label,...args)};
    }""")
    for solid in ('cylinder', 'cone'):
        click('[data-solid='+solid+']')
        click('#btnPng')
        click('#btnSheet')
        assert js("""lastCls.name.includes('椭圆') && names.at(-1).includes(lastCls.name)
          && headers.at(-1).includes(lastCls.name) && !headers.at(-1).includes('mm')""")
        click('#btnCloseModal')
        slider('tilt', 90)
        assert label('stVerts') == ('4' if solid == 'cylinder' else '3')
    assert '底边 2.12 · 高 2.14' in label('critSize')
    print('14/17/22 图纸及 PNG 标题、底高和顶点数通过')

    click('[data-mode=pierce]')
    slider('mainR', 0)
    click('[data-pipe=cone]')
    click('[data-pipe=cylinder]')
    assert label('mainRVal') == '0.00'
    slider('pipeE', .1)
    assert label('pcName').startswith('两条') and label('pcBranches') == '2'
    slider('pipeE', 0)
    slider('pipeR', 1.2)
    assert '<' not in label('pcRule')
    slider('pipeR', 1.55)
    slider('pipeInner', 1.49)
    # 沿从体轴线看，渲染网格内缘到中心的投影距离应等于实际内孔半径。
    assert js("""()=>{
      const cam={eye:[5,0,0],f:[-1,0,0],r:[0,1,0],u:[0,0,1],ortho:true,cx:0,cy:0,focal:1};
      const mesh=tubeMesh([0,0,0],[1,0,0],pipe.R,pipe.L,56,24,null,pipe.r);
      const radii=mesh.flatMap(face=>face.pts.map(p=>proj(cam,p)).map(p=>Math.hypot(p.x,p.y)));
      return Math.abs(Math.min(...radii)-1.49)<1e-7 && pipeCurves.some(c=>c.cIn && c.Rc===1.49);
    }""")
    assert js("""()=>{render();const before=view.toDataURL();
      document.querySelector('[data-toggle=edges]').click();render();
      return !state.showEdges && before!==view.toDataURL()}""")
    slider('pipeZ', .85)
    click('#btnResetAll')
    assert js("""state.mode==='pierce' && state.showEdges && pipe.R===.62 && pipe.r===0 &&
        pipe.z0===0 && +pipeZ.value===0 && PIPE_A.r===.52 && document.querySelector('[data-pipe=cylinder].on')!==null""")
    assert '∩' in label('shapeName')
    click('[data-pipe=sphere]')
    slider('pipeE', .1)
    assert label('pcName').startswith('四条') and label('pcBranches') == '4'
    click('#btnPng')
    assert js("names.at(-1).startsWith('相贯线') && !names.join().includes('undefined')")
    click('[data-cam=top]')
    page.wait_for_function('!camFly')
    assert js("""()=>{const cam=makeCam(500,500,true),pt=[.1,.4,.3];
        const q=proj(cam,pt),frame=ORTHO_FRAMES.top,[u,v]=frame.uv(pt);
        return V.len(V.sub(cam.f,frame.dir))<1e-6 && Math.abs(q.x-cam.cx-u*cam.focal)<1e-6
          && Math.abs(q.y-cam.cy-v*cam.focal)<1e-6 && projectionRuns([0,0,1]).visibleEdges.some(({owner,pts})=>
            owner==='B' && pts.some(p=>Math.abs(frame.uv(p)[1]-(pipe.e+pipe.R))<1e-6))}""")
    print('06/08/11/15/18/19/21 相贯模式和俯视投影通过')

    click('[data-pipe=cylinder]')
    slider('pipeR', .60)
    slider('pipeInner', .37)
    slider('pipeE', 0)
    assert label('pcBranches') == '8'
    for preset in ('left','top','front'):
        click('[data-cam='+preset+']')
        page.wait_for_function('!camFly')
        assert js("""key=>{
          const cam=makeCam(500,500,true), frame=ORTHO_FRAMES[key];
          const p=[.3,-.4,.25], q=proj(cam,p), [u,v]=frame.uv(p);
          return V.len(V.sub(cam.f,frame.dir))<1e-6 &&
            Math.abs(q.x-cam.cx-u*cam.focal)<1e-6 && Math.abs(q.y-cam.cy-v*cam.focal)<1e-6;
        }""", preset)

    # 画布实际像素须包含当前主题的实线色和虚线色。热切换时保持弹窗打开。
    for width,height in [(1440,900),(390,844)]:
        page.set_viewport_size(dict(width=width,height=height))
        click('#pipeRight .expand')
        for scheme in ('dark','light'):
            previous = js('palette.hidden')
            page.emulate_media(color_scheme=scheme)
            page.wait_for_function("""previous=>{
              if(palette.hidden===previous) return false;
              const colors=[palette.hidden,palette.cut].map(c=>parseInt(c.slice(1),16));
              return [view,ortho,projectionLarge].every(canvas=>{
                const {width:w,height:h}=canvas;
                const data=canvas.getContext('2d').getImageData(0,0,w,h).data;
                const counts=[0,0];
                for(let i=0;i<data.length;i+=4){
                  const rgb=(data[i]<<16)+(data[i+1]<<8)+data[i+2];
                  if(rgb===colors[0]) counts[0]++;
                  if(rgb===colors[1]) counts[1]++;
                  if(counts[0]>5 && counts[1]>5) return true;
                }
                return false;
              });
            }""",arg=previous)
            assert js("palette.hidden===getComputedStyle(document.documentElement).getPropertyValue('--hidden').trim()")
        assert js("projectionDialog.scrollWidth===projectionDialog.clientWidth")
        original=js('projectionLarge.width')
        click('#zoomProjection')
        page.wait_for_function('w=>projectionLarge.width>=w*1.95',arg=original)
        assert js("projectionLarge.parentElement.scrollWidth>projectionLarge.parentElement.clientWidth")
        click('#zoomProjection')
        page.wait_for_function('w=>projectionLarge.width===w',arg=original)
        page.keyboard.press('Escape')
        assert not js('projectionDialog.open')
    print('双空心管视角、画布配色热切换及三视图缩放通过')

    # 第三轮。复查显示取舍与 UI 真实操作路径。
    click('#fullLines')
    assert js("state.fullLines && projectionRuns([0,0,1],true,true).hiddenEdges.length>4")
    click('#btnResetAll')
    assert js("!state.fullLines && !fullLines.checked")
    slider('mainR', 0)
    click('[data-pipe=sphere]')
    slider('pipeR', .70)
    slider('pipeZ', .85)
    assert label('pcName') == '点接触' and label('pcSize') == '接触点 1'
    slider('pipeZ', 0)
    slider('pipeE', .20)
    slider('pipeR', .80)
    assert js("""pipeContacts.length===1 && rayBlocked(pipeContacts[0],[0,0,1])
        && !rayBlocked(pipeContacts[0],[0,1,0])""")
    print('R3-01/05/07 端面接触、完整轮廓与接触点遮挡通过')

    page.set_viewport_size(dict(width=1280,height=720))
    click('[data-pipe=cone]')
    slider('pipeR', 2.4)
    slider('pipeZ', .85)
    slider('pipeE', .60)
    for preset in ('left','front','top','iso'):
        click('[data-cam='+preset+']')
        page.wait_for_function('!camFly')
        assert js("""()=>{
          const cam=makePierceCam();
          const margin=document.querySelector('.stage-head').offsetHeight;
          const maxY=document.getElementById('viewSeg').offsetTop;
          const inFrame=p=>{
            const {x,y}=proj(cam,p);
            return x>0 && x<W && y>=margin-.01 && y<maxY;
          };
          return profileLines(V.mul(cam.f,-1)).every(({at,steps})=>{
            for(let i=0;i<=steps;i++) if(!inFrame(at(i/steps))) return false;
            return true;
          });
        }"""), preset
    page.set_viewport_size(dict(width=844,height=390))
    click('#pipeRight .expand')
    for _ in range(2):
        assert js("projectionDialog.scrollHeight===projectionDialog.clientHeight")
        click('#zoomProjection')
    click('#closeProjection')
    print('R3-11/15 大尺寸圆锥与横屏弹窗通过')

    page.set_viewport_size(dict(width=1440,height=900))
    click('[data-mode=section]')
    click('[data-solid=cylinder]')
    slider('tilt', 0)
    # 俯视图的截面圆与可见轮廓重合，不再叠加颜色跳变的虚线。
    assert js("""()=>[false,true].every(sheet=>{
      const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
      canvas.width=canvas.height=200;
      drawSectionProjection(ctx,([x,y])=>({x:100+90*x,y:100+90*y}),[0,0,1],sheet);
      const pixels=ctx.getImageData(0,0,200,200).data;
      for(let i=3;i<pixels.length;i+=4) if(pixels[i]>50) return false;
      return true;
    })""")
    click('[data-solid=cone]')
    click('#parabolaPreset')
    assert label('secName').startswith('抛物线')
    click('#saveBtn')
    slider('tilt', 63.7)
    assert label('secName').startswith('双曲线')
    click('[data-i="2"]')
    assert label('secName').startswith('抛物线')
    click('#btnAuto')
    page.wait_for_function('state.azim!==28')
    click('#btnAuto')
    click('#saveBtn')
    assert js("""+azim.value===state.azim && vAzim.textContent===state.azim+'°'
        && saved.at(-1).azim===state.azim""")
    print('R3-03/09/13 圆柱俯视、临界倾角读档和方位同步通过')

    click('[data-solid=cube]')
    slider('tilt', 0)
    click('#btnCompare')
    slider('off', 1)
    assert js("""state.compare && section.pts.length===0 && (() => {
      const data=tctx.getImageData(0,0,thumb.width,thumb.height/2).data;
      return data.some((v,i)=>i%4===3 && v>80);
    })()""")
    click('#btnCompare')
    for key,n,name in [('prism',3,'正三棱柱'),('pyramid',9,'正九棱锥')]:
        click('[data-solid='+key+']')
        slider('faces',n)
        click('#btnSheet')
        click('#btnSheetPng')
        assert js('names.at(-1)') == '三视图-'+name+'.png'
        click('#btnCloseModal')
    print('R3-12/14 空截面对比参考与图纸命名通过')

    # R5 棱柱和棱锥覆盖所有底面棱数。每次从默认姿态选点，检查平面过 P 且截面有面积。
    checked = js("""()=>{
      let count=0;
      for(const key of ORDER){
        const variable=key==='prism'||key==='pyramid';
        for(let faces=variable?3:6;faces<=(variable?16:6);faces++){
          state.faces=faces;
          setSolid(key);
          const total=pivotList().length;
          for(let i=1;i<total;i++){
            setSolid(key);
            setPivot(i);
            const {n,d,P}=planeOf();
            if(!state.locked || state.off!==0 || Math.abs(V.dot(n,P)-d)>1e-9 ||
               section.area<=0 || +pivotSel.value!==i) throw Error(key+' / '+i);
            count++;
          }
        }
      }
      return count;
    }""")
    assert checked == 485, checked
    click('[data-solid=cone]')
    page.select_option('#pivotSel', '1')
    assert js("""state.tilt===90 && state.off===0 && pivotLock.checked && off.disabled &&
      !state.auto && section.pts.length===3 && secName.textContent==='三角形'""")
    slider('azim', 135)
    slider('tilt', 63.6)
    assert label('secName') == '相交于一点' and '锥顶' in label('planeStatus')
    slider('tilt', 63.7)
    assert label('secName') == '三角形'
    slider('tilt', 90)
    assert js("""()=>{
      // 主视图底弦与可见底边重合，卡片和导出都不应叠加虚线。
      return [false,true].every(sheet=>{
        const ctx=document.createElement('canvas').getContext('2d');
        const lines=[];
        let start;
        ctx.moveTo=(x,y)=>{start=[x,y]};
        ctx.lineTo=(x,y)=>{if(ctx.getLineDash().length)lines.push([start,[x,y]]);start=[x,y]};
        drawSectionProjection(ctx,p=>({x:-p[0],y:-p[2]}),[0,1,0],sheet);
        return lines.length===1 && Math.abs(lines[0][0][1]-lines[0][1][1])>2;
      });
    }""")
    click('#pivotLock')
    slider('off', .01)
    assert js("!off.disabled && lastCls.name.startsWith('双曲线')")
    click('#pivotLock')
    assert js("off.disabled && state.off===0 && section.pts.length===3")
    click('[data-cam=top]')
    click('#apexPreset')
    page.wait_for_function('state.auto && state.azim>29')
    assert js("""state.yaw===52 && state.pitch===21 && section.pts.length===3 &&
        Math.abs(section.area-2.2684)<1e-8 && section.pts[2][2]===CONE.apex""")
    click('#btnAuto')
    assert js("!state.auto && btnAuto.getAttribute('aria-pressed')==='false'")
    click('#saveBtn')
    click('#parabolaPreset')
    assert js('!pivotLock.checked && !off.disabled && !state.auto && state.pivot===0')
    click('.saved-item:last-child .restore')
    assert js("""off.disabled && pivotLock.checked && state.azim===saved.at(-1).azim &&
      state.pivot===1 && !state.auto && section.pts.length===3""")
    click('.saved-item:last-child .del')
    click('#btnAuto')
    slider('azim',42)
    assert js("!state.auto && state.azim===42 && state.tilt===90 && section.pts.length===3")
    click('#btnAuto')
    click('[data-mode=pierce]')
    click('[data-mode=section]')
    assert js('!state.auto && off.disabled && state.pivot===1 && section.pts.length===3')
    slider('tilt',0)
    assert js('btnAuto.disabled && !state.auto')
    click('[data-solid=pyramid]')
    page.select_option('#pivotSel','1')
    for count in [3,9,16]:
        slider('faces',count)
        assert js('state.locked && pivotOf().p[2]===PYR.apex && section.pts.length===3')
    click('#btnResetAll')
    assert js('!state.locked && !pivotLock.checked && !off.disabled && !state.auto && state.pivot===0')
    print('R5 485 个旋转点、锥顶演示、三视图、手动接管、存档和重置通过')

    for width, height in [(320,568), (390,844), (844,390), (768,1024), (1024,768), (1280,720), (1440,900)]:
        page.set_viewport_size(dict(width=width, height=height))
        for mode in ('section','pierce'):
            click('[data-mode='+mode+']')
            assert js("""document.body.scrollWidth<=innerWidth && view.clientWidth>150 &&
                view.clientHeight>150 && (getComputedStyle(document.querySelector('.plane-bar')).display==='none')===
                (state.mode==='pierce')""")
    print('桌面、手机横竖屏、平板布局通过')


def exercise_sliders(page):
    """模拟手指横向拖动。检查移动中的反馈和松手后的结果，不对机器速度作断言。"""
    js = page.evaluate
    cdp = page.context.new_cdp_session(page)

    def drag(name):
        el = page.locator('#' + name)
        el.evaluate("el=>el.scrollIntoView({block:'center'})")
        box = el.bounding_box()
        y = box['y'] + box['height']/2
        for i in range(9):
            x = box['x'] + box['width']*(.5 + .05*i)
            cdp.send('Input.dispatchTouchEvent', {
                'type': 'touchStart' if i == 0 else 'touchMove',
                'touchPoints': [dict(x=x, y=y)]
            })
        # 抬手前已经到达轨道右侧，数值不能等到 change 才更新。
        assert el.evaluate("el=>(el.value-el.min)/(el.max-el.min)>.85")
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

    page.tap('[data-solid=cone]')
    page.tap('#apexPreset')
    page.wait_for_function('state.auto && state.azim>29')
    assert js('''off.disabled && section.pts.length===3 && view.getBoundingClientRect().top>=-1 &&
        btnAuto.getBoundingClientRect().bottom<=innerHeight''')
    drag('azim')
    assert js('!state.auto && state.locked && section.pts.length===3')
    page.tap('#btnResetAll')
    drag('tilt')
    assert js("state.tilt===+tilt.value && vTilt.textContent===state.tilt.toFixed(1)+'°'")
    page.click('#btnAuto')
    drag('azim')
    assert js("!state.auto && state.azim===+azim.value")
    assert js("""()=>{
      off.value=.1;
      off.dispatchEvent(new Event('input',{bubbles:true}));
      saveBtn.click();
      return saved.at(-1).off===.1 && saved.at(-1).area===solveSection(solid,planeOf()).area;
    }""")
    page.click('[data-mode=pierce]')
    drag('pipeZ')
    assert js("pipe.z0===+pipeZ.value && pipeZVal.textContent===pipe.z0.toFixed(2)")
    assert js("""async ()=>{
      const solve=solvePierce;
      let count=0;
      solvePierce=()=>{count++;solve();};
      try {
        for(const value of [.3,.45,.6]){
          pipeR.value=value;
          pipeR.dispatchEvent(new Event('input',{bubbles:true}));
          if(pipeRVal.textContent!==value.toFixed(2)) return false;
        }
        if(count!==0) return false;
        await new Promise(requestAnimationFrame);
        return count===1 && pipe.R===.6 && shapeMeta.textContent.includes('R₂ 0.60')
          && previewMesh?.parts===pipeParts && pipeMesh(true)===previewMesh;
      } finally { solvePierce=solve; }
    }""")
    # 下一次输入后立即导出。PNG 必须与最终静止画面完全一致。
    js("""()=>{
      HTMLAnchorElement.prototype.click=function(){window.exported=this.href;};
      pipeZ.value=.28;
      pipeZ.dispatchEvent(new Event('input',{bubbles:true}));
      btnPng.click();
    }""")
    page.wait_for_function('!previewUntil && !sliderPending && !dirty')
    assert js("""()=>{
      return layerBuf.A.width===view.width && exported===view.toDataURL()
        && shapeMeta.textContent.includes('z₀ 0.28');
    }""")
    print('触摸滑杆、自动旋转接管、同帧存档、合并求解和即时导出通过')


if __name__ == '__main__':
    url = sys.argv[1] if len(sys.argv)>1 else (Path(__file__).resolve().parents[1]/'index.html').as_uri()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        errors = []

        def run(test, width, height, **options):
            page = browser.new_page(color_scheme='light', viewport=dict(width=width, height=height),
                                    accept_downloads=False, **options)
            page.set_default_timeout(5000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.route('**/*', lambda route: route.continue_()
                       if urlparse(route.request.url).netloc == urlparse(url).netloc else route.abort())
            page.goto(url, timeout=30000)
            test(page)
            page.close()

        run(exercise, 1440, 900)
        run(exercise_sliders, 390, 844, is_mobile=True, has_touch=True, device_scale_factor=2)
        assert not errors, errors
        browser.close()
