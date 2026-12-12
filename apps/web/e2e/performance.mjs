import { createRequire } from 'node:module';
import fs from 'node:fs';
const {chromium}=createRequire(new URL("../../../packages/core/package.json", import.meta.url))('playwright-core');
const base = process.env.CLAUDIA_WEB_URL || "http://127.0.0.1:3737";
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1.5,isMobile:true,hasTouch:true});
await page.request.post(base+'/api/auth/login',{data:{pin:process.env.CLAUDIA_TEST_PIN || '2468'}});
const results=[];
try {
 for (const [name,url] of [['peta','/peta'],['harness','/peta/uji-performa?hp=1&semua=1']]) {
  await page.goto(base+url);
  await page.locator('canvas').waitFor();
  if(name==='harness') await page.waitForFunction(()=>Number(document.querySelector('#perf')?.dataset.frames)>60);
  else await page.getByRole('button',{name:'Dosen',exact:false}).first().waitFor();
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const renderStart = name==="harness" ? await page.evaluate(()=>window.__claudiaPerf.frames) : 0;
  const fps=await page.evaluate(()=>new Promise(resolve=>{
   let frames=0;const start=performance.now();
   function tick(now){frames++;if(now-start>=10000)resolve({frames,seconds:(now-start)/1000,fps:frames*1000/(now-start)});else requestAnimationFrame(tick);}
   requestAnimationFrame(tick);
  }));
  results.push({name,...fps,renderFps:name==="harness"?(await page.evaluate(()=>window.__claudiaPerf.frames)-renderStart)/fps.seconds:null,drawCalls:await page.locator('#perf').count()?await page.locator('#perf').getAttribute('data-max'):null});
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
  console.log(results.at(-1));
 }
 if (process.env.CLAUDIA_PERF_REPORT) fs.writeFileSync(process.env.CLAUDIA_PERF_REPORT,JSON.stringify(results,null,2));
 if(results.some(r=>r.fps<30 || Number(r.drawCalls)>30)) process.exitCode=1;
} finally {await browser.close();}
