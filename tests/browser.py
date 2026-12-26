"""用 Python Playwright + Chromium 测试本地文件，或指定已发布的站点地址。"""
import sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright


def exercise(page):
    def slider(name, value):
        page.locator('#' + name).evaluate(
            "(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}", value)

    def label(name):
        return page.locator('#' + name).text_content()

    click = page.click
    js = page.evaluate
    assert js("state.tilt === +tilt.value && state.tilt === 54.7")
    page.select_option('#pivotSel', '3')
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
    assert js("state.pivot===3 && pivotSel.value==='3'") and label('stArea') == '0.09'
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
      const mesh=tubeBundle(cam,[0,0,0],[1,0,0],pipe.R,pipe.L,56,24,null,pipe.r);
      const radii=mesh.flatMap(face=>face.pts.map(p=>Math.hypot(p.x,p.y)));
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

    for width, height in [(390,844), (844,390), (768,1024), (1440,900)]:
        page.set_viewport_size(dict(width=width, height=height))
        for mode in ('section','pierce'):
            click('[data-mode='+mode+']')
            assert js("""document.body.scrollWidth<=innerWidth && view.clientWidth>150 &&
                view.clientHeight>150 && (getComputedStyle(document.querySelector('.plane-bar')).display==='none')===
                (state.mode==='pierce')""")
    print('桌面、手机横竖屏、平板布局通过')


if __name__ == '__main__':
    url = sys.argv[1] if len(sys.argv)>1 else (Path(__file__).resolve().parents[1]/'index.html').as_uri()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(color_scheme='light',viewport=dict(width=1440,height=900),accept_downloads=False)
        page.set_default_timeout(5000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*',lambda route: route.continue_()
                   if urlparse(route.request.url).netloc == urlparse(url).netloc else route.abort())
        page.goto(url, timeout=30000)
        exercise(page)
        assert not errors, errors
        browser.close()
