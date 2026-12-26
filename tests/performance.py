"""用同一台机器上的 Chromium 比较交互开销，不用墙钟时间作为 CI 断言。"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

# 同时记录输入处理和页面动画回调，以便比较把求解挪入动画帧前后的总开销。
TIMING = """{
  const schedule = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = fn => fn.name !== 'loop' ? schedule(fn) : schedule(t=>{
    const start = performance.now();
    fn(t);
    window.frameWork = performance.now() - start;
  });
}"""
BENCHMARK = """async () => {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const samples = [];
  let solves = 0, paints = 0;
  const paint = render, solve = solvePierce, cut = solveSection;
  render = (...args) => {
    paint(...args);
    paints++;
  };
  solvePierce = (...args) => { solves++; return solve(...args); };
  solveSection = (...args) => { solves++; return cut(...args); };
  const slider = (id, value) => {
    const el = document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new Event('input', {bubbles:true}));
  };
  async function measure(name, action) {
    await frame();
    await frame();
    const times = [];
    for (let i = 0; i < 50; i++) {
      window.frameWork = solves = paints = 0;
      const t = performance.now();
      action(i);
      const input = performance.now() - t;
      await frame();
      if (i >= 10) times.push({ms:window.frameWork+input, solves, paints});
    }
    if(!window.frameWork) throw new Error('未测到动画回调');
    if(times.some(x=>x.paints!==1)) throw new Error(name+' 主画布重绘次数异常');
    const sorted = times.map(x=>x.ms).sort((a,b)=>a-b);
    samples.push({name, median:sorted[19], p90:sorted[35],
                  solves:times.reduce((n,x)=>n+x.solves,0),
                  paints:times.reduce((n,x)=>n+x.paints,0)});
  }
  setSolid('cylinder');
  await measure('圆柱截面 · 每帧 3 次输入', i=>{
    for(let k=0;k<3;k++) slider('tilt', 30+(3*i+k)/10);
  });
  switchMode('pierce');
  slider('pipeR',0.6);
  slider('pipeInner',0.37);
  fastRender = true;
  await measure('双空心管 · 旋转', i=>{state.yaw=40+i;markDirty();});
  fastRender = false;
  await measure('双空心管 · 每帧 1 次输入', i=>slider('pipeZ',i/100));
  await measure('双空心管 · 每帧 3 次输入', i=>{
    for(let k=0;k<3;k++) slider('pipeZ',((3*i+k)%50)/100);
  });
  return samples;
}"""

if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1]
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport=dict(width=390, height=844), device_scale_factor=2,
                                is_mobile=True, has_touch=True)
        page.on('pageerror', lambda e: print(e, file=sys.stderr))
        page.route('https://**/*', lambda route: route.abort())
        page.add_init_script(TIMING)
        page.goto((root/'index.html').as_uri())
        for result in page.evaluate(BENCHMARK):
            print('{name}  中位数 {median:.2f} ms  P90 {p90:.2f} ms  求解 {solves} 次  绘制 {paints} 次'.format(**result))
        browser.close()
