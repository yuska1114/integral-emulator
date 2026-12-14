// SPDX-License-Identifier: GPL-3.0-or-later
// Real browser/Worker/IndexedDB/download verification, with no ROM or emulator.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {serveDev} from '../tools/dev_server.mjs';
const [playwrightPath,browsersPath,output,engine='webkit']=process.argv.slice(2);
process.env.PLAYWRIGHT_BROWSERS_PATH=browsersPath;
const {chromium,webkit}=await import(playwrightPath);
await fs.mkdir(output,{recursive:true});
const server=await serveDev({port:0,apiOrigin:'http://127.0.0.1:1'});
if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
const url=`http://127.0.0.1:${server.address().port}/integral_emulator_pwa/`;
let browser;const result={engine,romStarted:false,checks:[]};
try{
  browser=await(engine==='webkit'?webkit:chromium).launch({headless:true});
  const context=await browser.newContext({viewport:{width:375,height:667},acceptDownloads:true,serviceWorkers:'block'});const page=await context.newPage();page.setDefaultTimeout(15000);
  await page.route('**/app.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:(await response.text())+'\nglobalThis.__diagnosticTestScreen=value=>{screen=value;};'});});
  let wasmRequests=0;await page.route('**/runtime/n64/*.wasm',route=>{wasmRequests++;return route.abort();});
  await page.goto(url);await page.locator('#login-screen').waitFor({state:'visible'});
  await page.locator('#login-n64-logs').click();await page.locator('#n64-log-dialog').waitFor({state:'visible'});
  const scrollAllowed=await page.evaluate(()=>{__diagnosticTestScreen('game');const event=new Event('touchmove',{bubbles:true,cancelable:true});Object.defineProperty(event,'touches',{value:[{}]});document.querySelector('#n64-log-details').dispatchEvent(event);__diagnosticTestScreen('login');return !event.defaultPrevented;});
  assert.equal(scrollAllowed,true);result.checks.push('log dialog permits single-touch scrolling while game screen is active');
  await page.locator('#n64-log-close').click();
  const id=await page.evaluate(async()=>{
    const {N64Diagnostics}=await import('./n64-diagnostics.js');const {mountN64LogUI}=await import('./n64-log-ui.js');
    const emulator={running:true,ready:true,diagnosticsEnabled:true};
    const log=new N64Diagnostics({metadata:{version:'0.2.5',cartridge:{filename:'synthetic.z64',rom_header_title:'LOG TEST',sha256:'a'.repeat(64),size:4096}},snapshot:()=>({frames:123,frameSource:'frontend',memoryBytes:4096}),state:()=>({running:true})});
    emulator.log=log;emulator.lastLogID=log.id;mountN64LogUI(emulator);window.logHarness={log,emulator};
    log.record('runtime-build',{files:{'core.wasm':'b'.repeat(64)}});log.record('input',{player:0,id:0,value:1});
    log.record('runtime:exception',{message:'synthetic trap',stack:'original_wasm_function@test.wasm:12',token:'must-not-leak'});
    await log.mark();return log.id;
  });
  // Same UI handler as the live header; it must not pause or resume the game.
  await page.locator('#mark-n64-freeze').evaluate(node=>node.click());
  await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>logHarness.emulator.running),true);
  await page.evaluate(()=>logHarness.log.flush());
  const report=await page.evaluate(async id=>{const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(id);},id);
  assert.ok(report.events.some(e=>e.kind==='freeze-marker'));assert.ok(report.events.some(e=>e.kind==='snapshot'));
  assert.equal(report.session.metadata.runtime.files['core.wasm'],'b'.repeat(64));assert.ok(!JSON.stringify(report).includes('must-not-leak'));
  await page.evaluate(async()=>{logHarness.log.record('oversized-test',{messages:Array(64).fill('x'.repeat(24000))});await logHarness.log.flush();});
  const overflow=await page.evaluate(async id=>{const {N64LogStore}=await import('./n64-log-store.js');return (await new N64LogStore().read(id)).session.droppedEvents;},id);
  assert.ok(overflow>0);
  result.checks.push('recording; real Worker/IndexedDB commit; freeze marker leaves running state unchanged; sensitive data omitted; oversized queue event counted');
  // Abrupt page replacement, without graceful end. Already committed logs survive.
  await page.reload();await page.locator('#login-screen').waitFor({state:'visible'});await page.locator('#login-n64-logs').click();
  await page.waitForFunction(id=>document.querySelector('#n64-log-list').value===id,id);
  const downloadPromise=page.waitForEvent('download');await page.locator('#n64-log-download').click();const download=await downloadPromise;
  await download.saveAs(path.join(output,'diagnostic.json'));const saved=JSON.parse(await fs.readFile(path.join(output,'diagnostic.json'),'utf8'));
  assert.equal(saved.session.id,id);assert.ok(saved.events.some(e=>e.detail?.stack==='original_wasm_function@test.wasm:12'));
  result.checks.push('reload without end preserves committed logs; login-free log list; actual JSON download and original error stack');
  // Real retention/rolling-window behavior; metadata survives truncation.
  const retention=await page.evaluate(async()=>{
    const {N64LogStore,LOG_LIMITS}=await import('./n64-log-store.js');const store=new N64LogStore();
    await store.create({id:'retention',created:1,metadata:{cartridge:{title:'RETENTION'}}});
    let seq=0;await store.append('retention',[{seq:++seq,kind:'first-tlb-fault',detail:{available:true,captured:true,complete:true,ordinal:1,address:0,incoming:{pc:0x80012340}}}]);
    for(let b=0;b<105;b++)await store.append('retention',Array.from({length:50},()=>({seq:++seq,kind:'input',detail:{value:1}})));
    await store.append('retention',[{seq:++seq,kind:'first-tlb-fault',detail:{available:true,captured:true,complete:true,ordinal:2,address:4}}]);
    const data=await store.read('retention');if(data.session.metadata.firstTlbFault.incoming.pc!==0x80012340||data.session.metadata.firstTlbFault.ordinal!==1||data.events.some(e=>e.seq===1))throw new Error('Pinned first fault lost or replaced after event trimming');
    await store.remove('retention');return {length:data.events.length,truncated:data.session.truncatedEvents,limit:LOG_LIMITS.events,firstFaultPinned:true};
  });assert.ok(retention.length<=retention.limit);assert.ok(retention.truncated>0);
  assert.equal(retention.firstFaultPinned,true);result.checks.push('rolling event cap; transactional trimming; first TLB fault pinned after original event eviction and later faults');
  await page.locator('#n64-log-delete').click();await page.locator('#n64-log-refresh').click();await page.waitForFunction(()=>!document.querySelector('#n64-log-list').options.length);
  result.checks.push('delete selected log without touching ROM/SAV stores');
  // Exercise the real emulator/iframe/logger wiring with a stub factory. No WASM
  // instance or game executes; errors still travel through the actual runtime.
  await page.locator('#n64-log-close').click();
  await page.route('**/runtime/n64/mupen64plus_next_libretro.js',route=>route.fulfill({contentType:'text/javascript',body:`window.EJS_Runtime=async options=>{window.stubFactoryUsed=true;options.canvas.getContext('webgl2');return {HEAPU8:new Uint8Array(128),FS:{analyzePath:()=>({exists:true}),writeFile:()=>{}},callMain:()=>{},_integral_n64_abi:()=>1,_integral_n64_checkpoint_abi:()=>1,_integral_n64_cpu_probe_abi:()=>1,_integral_n64_first_tlb_abi:()=>1,_integral_n64_first_tlb_ptr:()=>32,_integral_n64_cpu_probe_ptr:()=>32,_integral_n64_cpu_probe_enable:()=>{},_integral_n64_video_probe_abi:()=>1,_integral_n64_video_probe_ptr:()=>32,_integral_n64_video_probe_enable:()=>{},_integral_n64_cart_size:()=>0,_integral_n64_cart_type:()=>0,_get_current_frame_count:()=>2,_get_core_options_json:()=>0,_toggleMainLoop:()=>{},_integral_n64_clear_audio:()=>{}};};`}));
  await page.evaluate(async()=>{
    const {N64Emulator}=await import('./n64-emulator.js');
    const wrap=document.createElement('div');wrap.style.cssText='width:320px;height:240px';const surface=document.createElement('div');wrap.append(surface);document.body.append(wrap);
    const emulator=new N64Emulator(surface,error=>{window.wiringError=error.message;});
    emulator.clock=()=>performance.timeOrigin*1000+performance.now()*1000;emulator.logContext={version:'0.2.5',cartridge:{filename:'no-rom',rom_header_title:'WIRING TEST'}};
    const audio=new AudioContext();emulator.audio=audio;emulator.gain=audio.createGain();emulator.gain.connect(audio.destination);emulator.volume=.5;
    await emulator.load(new Uint8Array(0),new Uint8Array(0));emulator.resume();window.wiringEmulator=emulator;
    const child=emulator.canvas.contentWindow;if(!child.stubFactoryUsed)throw new Error('Stub was not loaded');child.dispatchEvent(new child.ErrorEvent('error',{message:'synthetic wiring trap',error:new child.WebAssembly.RuntimeError('synthetic wiring trap'),filename:'test.wasm',lineno:12}));
    await emulator.log.flush();
  });
  const wiring=await page.evaluate(async()=>{const {N64LogStore}=await import('./n64-log-store.js');return {running:wiringEmulator.running,report:await new N64LogStore().read(wiringEmulator.log.id)};});
  assert.equal(wiring.running,false);assert.ok(wiring.report.events.some(e=>e.kind==='runtime:exception'&&e.detail.message==='synthetic wiring trap'&&e.detail.stack));
  assert.ok(wiring.report.events.some(e=>e.kind==='pause'&&e.detail.reason==='runtime-error'));
  await page.evaluate(async()=>{wiringEmulator.close();await wiringEmulator.logFinishing;});
  result.checks.push('real N64Emulator/runtime error wiring, original stack, explicit pause reason, graceful log finalization; stub factory, no ROM/WASM');
  assert.equal(wasmRequests,0);result.n64WasmRequests=wasmRequests;
  await page.screenshot({path:path.join(output,'logs.png'),fullPage:true});result.success=true;
}catch(error){result.error=error.stack;process.exitCode=1;}
finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));}
