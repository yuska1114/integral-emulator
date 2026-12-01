// SPDX-License-Identifier: GPL-3.0-or-later
// Local files served through browser request interception; no VPS/API/Relay.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [playwrightPath,output='dist/gb-room-pwa/phase2-stage1']=process.argv.slice(2);
const pw=await import(pathToFileURL(playwrightPath)),root=path.resolve('PWAClient'),results=[];
const oracle=JSON.parse(fs.readFileSync(path.join(output,'parity.json'))).results;
fs.mkdirSync(output,{recursive:true});
for(const name of ['chromium','webkit','firefox']){
 const browser=await pw[name].launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});
 try{
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage(),requests=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());requests.push(url.pathname);
   if(url.origin!=='https://room-host.invalid')return route.abort();
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas width="320" height="144"></canvas>'});
   const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
   if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:'not found'});
   let body=fs.readFileSync(file);
   if(url.pathname==='/host-worker.js')body=Buffer.concat([Buffer.from(`
     const deny=()=>{throw new Error('Host persistence is prohibited');};
     Object.defineProperty(globalThis,'indexedDB',{get:deny});
     Object.defineProperty(globalThis,'caches',{get:deny});
     if(navigator.storage)navigator.storage.getDirectory=deny;
   `),body]);
   return route.fulfill({body,contentType:file.endsWith('.wasm')?'application/wasm':'text/javascript'});
  });
  await page.goto('https://room-host.invalid/');
  const result=await page.evaluate(async()=>{
   const {RoomHostRuntime}=await import('/host-runtime.js'),{hostInput}=await import('/tests/host-fixture.js');
   const runtime=new RoomHostRuntime(),r={sessions:[],userAgent:navigator.userAgent};
   try{
    for(const options of [{},{rtc:true,cgb:true},{sgb:true}]){
     const input=hostInput(options),owned=[...input.roms,...input.saves],start=await runtime.start(input);
     if(!owned.every(a=>a.byteLength===0))throw new Error('Input buffers must transfer, not copy');
     const frames=options.sgb?420:180,t0=performance.now();let signal=[false,false],frame;
     for(let n=0;n<frames;n++){
      frame=await runtime.step(n%7===0?16:0,n%11===0?32:0);
      for(let role=0;role<2;role++)signal[role]||=frame.audio[role].some(v=>v!==0);
     }
     const elapsedMs=performance.now()-t0;
     if(!signal.every(Boolean)||frame.screens.some(s=>s.suppressed))throw new Error('Missing audio/video output');
     const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
     frame.screens.forEach((s,i)=>ctx.putImageData(new ImageData(new Uint8ClampedArray(s.pixels.buffer),s.width,s.height),i*160,0));
     const end=await runtime.finish();if(end.report.serialEvents<8||end.candidates[0][3]!==0x5a||end.candidates[1][3]!==0xa5)throw new Error('Cable transfer failed');
     const pixels=frame.screens.map(s=>new Set(s.pixels.filter((_,i)=>i%4!==3)).size);
     if(!options.cgb&&pixels.some(n=>n<2))throw new Error('Actual patterned pixels required');
     r.sessions.push({options,frames,elapsedMs,emulatedMs:frames*frame.frameMs,signal,pixelValues:pixels,report:end.report,initialFrame:start.frame});
    }
    const bad=hostInput();bad.rtcTargetUnix=NaN;let rejected=false;
    try{await runtime.start(bad);}catch{rejected=true;}
    if(!rejected||!bad.saves.every(s=>s.every(v=>v===0)))throw new Error('Rejected input not wiped');
    await runtime.start(hostInput());await runtime.step();let invalidRejected=false;
    try{await runtime.step(256,0);}catch{invalidRejected=true;}
    if(!invalidRejected)throw new Error('Invalid input accepted');
    await runtime.start(hostInput());await runtime.step();await runtime.stop();
    let stopped=false;try{await runtime.checkpoint();}catch{stopped=true;}
    if(!stopped)throw new Error('Stopped core still usable');
    r.negativeChecks=true;
   }finally{await runtime.close();}
   // Simulate abrupt loss of a worker, then start in a wholly new worker.
   const aborted=new RoomHostRuntime();await aborted.start(hostInput());await aborted.step();aborted.abort(new Error('test termination'));
   const fresh=new RoomHostRuntime();try{const init=await fresh.start(hostInput());if(init.frame!==0)throw new Error('State leaked across worker');await fresh.step();await fresh.finish();r.workerRestart=true;}finally{await fresh.close();}
   return r;
  });
  for(const session of result.sessions){
   const key=session.options.sgb?'sgb':session.options.rtc?'rtc':'dmg';
   assert.deepEqual(session.report,oracle.find(r=>r.name===key).native,`${name}: full Desktop parity (${key})`);
  }
  assert.deepEqual(errors,[]);assert.ok(requests.every(p=>p==='/'||p.endsWith('.js')||p.endsWith('.wasm')),'No Server/Relay/ROM upload');
  await page.screenshot({path:path.join(output,`worker-${name}.png`)});
  results.push({browser:name,...result,requests,errors});console.log(`${name}: worker sessions, cable/RTC/SGB, memory-only, restart PASS`);
 }finally{await browser.close();}
}
fs.writeFileSync(path.join(output,'worker.json'),JSON.stringify({results},null,2)+'\n');
