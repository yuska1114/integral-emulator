// SPDX-License-Identifier: GPL-3.0-or-later
import {verifyCPUReset} from './n64-cpu-browser.mjs';
import {verifyN64GameHealth} from './n64-recovery-health-browser.mjs';
import {verifyN64Recovery} from './n64-recovery-browser.mjs';
import {verifyClockRecovery} from './clock-browser.mjs';
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const [configPath,pwPath]=process.argv.slice(2),c=JSON.parse(fs.readFileSync(configPath)),pw=await import(pathToFileURL(pwPath));
const browser=await pw[c.browser].launch({headless:true,...(c.browser==='chromium'?{channel:'chrome',args:['--use-gl=angle','--use-angle=metal','--enable-gpu']}:{})});
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'}),page=await context.newPage(),errors=[],consoleLines=[],uploads=[];let accept=true;
page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>consoleLines.push({type:message.type(),text:message.text()}));page.on('dialog',dialog=>accept?dialog.accept():dialog.dismiss());page.on('request',request=>{if(request.method()==='PUT')uploads.push(request.url());});
await context.route('**/app.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+'\nglobalThis.__n64Test=()=>({run,emulator,n64Emulator,controller,n64Controller,screen,journal,server,settings,operations,maintain,perform,n64Recovery,checkpoint});\n'});});
const result={success:false,browser:c.browser};
try{
 await page.goto(c.url);await page.locator('#username').fill('n64_pwa');await page.locator('#password').fill(c.password);await page.locator('#login-form button').click();await page.locator('#main-screen').waitFor({state:'visible'});
 await page.locator('#main-screen [data-screen=rom]').click();await page.locator('#rom-slots .rom-row').nth(5).getByText('REGISTER',{exact:true}).click();await page.locator('#rom-file').setInputFiles(c.output+'/probe.z64');await page.evaluate(()=>__n64Test().operations);
 const registered=await page.evaluate(async()=>{const d=__n64Test(),slot=(await d.server.slots()).slots.find(slot=>slot.slot===6);const save=await d.server.downloadSave(slot.save_id);return {platform:slot.platform,length:save.data.length,erased:save.data.every(byte=>byte===255)};});assert.deepEqual(registered,{platform:'n64',length:131072,erased:true});result.romRegistration=true;
 await page.locator('#rom-slots .rom-row').nth(5).getByText('DELETE',{exact:true}).click();await page.evaluate(()=>__n64Test().operations);await page.locator('#rom-screen [data-screen=main]').click();
 await page.locator('#main-screen [data-screen=play]').click();await page.locator('[data-screen=n64]').click();await page.locator('#n64-screen').waitFor({state:'visible'});
 await page.locator('#attach-n64-rom').click();await page.locator('#rom-file').setInputFiles(c.output+'/probe.z64');await page.waitForFunction(()=>!document.querySelector('#start-n64').disabled);
 for(let id=1;id<=4;id++){
  await page.locator('#n64-screen details').evaluate(node=>node.open=true);await page.locator('#n64-tp'+id).selectOption(String(id+1));await page.locator('#attach-n64-tp'+id).click();await page.locator('#rom-file').setInputFiles(c.output+'/tp'+id+'.gb');await page.evaluate(()=>__n64Test().operations);
 }
 if(c.recordingOnly||c.memoryProfile||c.cpuBackend||c.recoveryProbe||c.recoveryHealth){
  await page.locator('#n64-prelaunch-logs').click();
  if(c.memoryProfile)await page.locator('#n64-memory-profile').selectOption(c.memoryProfile);
  assert.equal(await page.locator('#n64-cpu-backend').inputValue(),'cached_interpreter');
  if(c.cpuBackend)await page.locator('#n64-cpu-backend').selectOption(c.cpuBackend);
  await page.locator('#n64-log-enabled').setChecked(!c.logOff);
  await page.locator('#n64-checkpoint-enabled').setChecked(!!c.checkpointProbe);
  assert.equal(await page.locator('#n64-log-enabled').isChecked(),!c.logOff);
  assert.equal(await page.locator('#n64-checkpoint-enabled').isChecked(),!!c.checkpointProbe);
  if(c.recoveryProbe||c.recoveryHealth){assert.equal(await page.locator('#n64-rollback-enabled').isChecked(),false);await page.locator('#n64-checkpoint-enabled').uncheck();await page.locator('#n64-rollback-enabled').check();assert.equal(await page.locator('#n64-checkpoint-enabled').isChecked(),true);assert.equal(await page.locator('#n64-checkpoint-enabled').isDisabled(),true);}
  await page.locator('#n64-log-close').click();
 }
 if(c.checkpointProbe)await page.evaluate(()=>__n64Test().n64Emulator.checkpointsEnabled=true);
 await page.locator('#start-n64').click();
 if(c.expectMemoryLimit){
  assert.ok(['B','F'].includes(c.memoryProfile));
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('OOM'),null,{timeout:60000});await page.evaluate(()=>__n64Test().operations);
  await page.evaluate(()=>__n64Test().n64Emulator.logFinishing);
  result.memoryLimit=await page.evaluate(async()=>{const d=__n64Test(),{N64LogStore}=await import('./n64-log-store.js'),log=await new N64LogStore().read(d.n64Emulator.lastSessionID);return {status:document.querySelector('#status').textContent,server:await d.server.status(),runtime:log.session.metadata.runtime,initial:log.events.find(e=>e.kind==='runtime:memory-initialized')?.detail,exceptions:log.events.filter(e=>e.kind==='runtime:exception'),iframes:document.querySelectorAll('.n64-runtime').length};});
  assert.equal(result.memoryLimit.runtime.memoryProfile.id,c.memoryProfile);assert.equal(result.memoryLimit.initial.initialMemoryBytes,(c.memoryProfile==='F'?768:512)*1048576);assert.equal(result.memoryLimit.runtime.build.ALLOW_MEMORY_GROWTH,0);assert.equal(result.memoryLimit.server.active,false);assert.equal(result.memoryLimit.iframes,0);assert.ok(result.memoryLimit.exceptions.some(e=>e.detail.message.includes('OOM')));assert.deepEqual(errors,[]);result.success=true;result.expectedOOM=true;
 }else{
 await page.locator('#game-screen').waitFor({state:'visible',timeout:60000});
 await page.waitForFunction(()=>__n64Test().emulator.running&&__n64Test().emulator.status().frames>10,null,{timeout:45000});
 result.boot=await page.evaluate(()=>__n64Test().emulator.status());
 const expectedCPU=c.cpuBackend||'cached_interpreter';assert.equal(result.boot.cpuBackend,expectedCPU);assert.equal(result.boot.effectiveCoreOptions['mupen64plus-cpucore'],expectedCPU);
 const expectedMemory=c.memoryProfile||'A';assert.equal(result.boot.memoryProfile.id,expectedMemory);assert.equal(result.boot.initialMemoryBytes,(expectedMemory==='E'||expectedMemory==='F'||expectedMemory.startsWith('E-AS')?768:512)*1048576);if(result.boot.memoryProfile.allowMemoryGrowth)assert.ok(result.boot.memoryBytes>=result.boot.initialMemoryBytes);else assert.equal(result.boot.memoryBytes,result.boot.initialMemoryBytes);
 if(c.recoveryHealth){result.health=await verifyN64GameHealth({page,uploads,output:c.output,logOff:c.logOff});assert.deepEqual(errors,[]);result.success=true;}else if(c.recoveryProbe){result.recovery=await verifyN64Recovery({page,uploads,output:c.output,logOff:c.logOff});assert.deepEqual(errors,[]);result.success=true;}else if(c.recordingOnly){
  const expectedEnabled=!c.logOff||!!c.checkpointProbe;
  result.recording=await page.evaluate(()=>{const e=__n64Test().emulator;return {log:!!e.log,checkpoints:!!e.checkpoints,session:e.lastSessionID,video:e.api.diagnostics().video,cpu:e.api.diagnostics().cpu};});
  assert.equal(result.recording.log,!c.logOff);assert.equal(result.recording.checkpoints,!!c.checkpointProbe);
  assert.equal(result.recording.video.enabled,expectedEnabled);assert.equal(result.recording.cpu.enabled,expectedEnabled);
  assert.equal(result.boot.webgl2,true);assert.equal(result.boot.attributes.preserveDrawingBuffer,true);assert.equal(result.boot.effectiveCoreOptions['mupen64plus-43screensize'],'640x480');
  if(c.checkpointProbe){
   let latest=0;for(let attempt=0;attempt<900;attempt++){latest=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return (await new CheckpointStore().list(__n64Test().emulator.lastSessionID))[0]?.frame||0;});if(latest>=660)break;await page.waitForTimeout(100);}assert.ok(latest>=660,'eleven native checkpoints must commit');
   await page.evaluate(async()=>{const e=__n64Test().emulator;e.checkpoints.freeze('acceptance');await e.checkpoints.flush();});
   result.checkpoints=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return new CheckpointStore().list(__n64Test().emulator.lastSessionID);});
   assert.equal(result.checkpoints.length,10);for(let i=1;i<10;i++)assert.equal(result.checkpoints[i-1].frame-result.checkpoints[i].frame,60);
   for(const state of result.checkpoints)assert.equal(state.metadata.frameBefore,state.metadata.frontendFrame);
  }else{
   const f=result.boot.frames;await page.waitForFunction(f=>__n64Test().emulator.status().frames>f+90,f);
  }
  await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);
  await page.locator('.n64-runtime').screenshot({path:c.output+'/recording.png'});
  result.pixel=await page.evaluate(()=>{const canvas=document.querySelector('.n64-runtime').contentDocument.querySelector('canvas'),gl=canvas.getContext('webgl2'),fb=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),pack=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),rgba=new Uint8Array(4);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.readPixels(gl.drawingBufferWidth>>1,gl.drawingBufferHeight>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);return Array.from(rgba);});
  assert.ok(result.pixel.slice(0,3).some(x=>x>0),'guest RDP output must be visible');
  await page.locator('#game-n64-logs').click();
  if(c.checkpointProbe){
   await page.locator('#n64-log-list').selectOption(result.recording.session);await page.waitForFunction(()=>document.querySelector('#n64-checkpoint-list').options.length===10);
   assert.equal(await page.locator('#n64-log-download').isDisabled(),!!c.logOff);assert.equal(await page.locator('#n64-log-delete').isDisabled(),true);
   const downloading=page.waitForEvent('download');await page.locator('#n64-checkpoint-download').click();await(await downloading).saveAs(c.output+'/checkpoint.n64repro');
  }
  await page.locator('#n64-log-close').click();
  if(c.checkpointProbe){
   result.retries=[];
   for(let retry=1;retry<=2;retry++){
    await page.evaluate(async()=>{
     const e=__n64Test().emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),{inflateState}=await import('./n64-repro.js'),store=new CheckpointStore();
     e.pause('retry-test');e.checkpoints.freeze('retry-test');await e.checkpoints.flush();
     const latest=(await store.list(e.lastSessionID))[0],entry=await store.read(e.lastSessionID,latest.frame),raw=await inflateState(new Blob([entry.files['state.gz']]));store.db.close();
     const marker=raw.findIndex((_,i)=>raw[i]===49&&raw[i+1]===66&&raw[i+2]===65&&raw[i+3]===76);if(marker<0)throw Error('guest marker missing');
     window.retryCheck={checkpoint:latest.frame,expected:Array.from(raw.subarray(marker,marker+8)),marker,log:e.log,worker:e.log?.worker,session:e.lastSessionID,iframe:e.canvas,lock:__n64Test().run.record.lock.game_session_id,profile:e.activeMemoryProfile,cpu:e.activeCPUBackend};
     const resume=e.resume;e.resume=function(){retryCheck.actual=Array.from(this.api.exportState().subarray(marker,marker+8));this.resume=resume;return resume.call(this);};
     // A trapped old runtime must not be asked for a battery save during recovery.
     e.api.save=()=>{throw Error('old damaged instance save must not be read');};
     e.memoryProfile='A';e.cpuBackend=e.activeCPUBackend==='pure_interpreter'?'cached_interpreter':'pure_interpreter';
    });
    await page.locator('#restart-n64-checkpoint').click();await page.evaluate(()=>__n64Test().operations);
    const recovered=await page.evaluate(async()=>{const e=__n64Test().emulator,c=retryCheck;return {actual:c.actual,expected:c.expected,session:e.lastSessionID,sameLog:e.log===c.log,sameWorker:e.log?.worker===c.worker,newInstance:e.canvas!==c.iframe,running:e.running,generation:e.checkpoints.generation,profile:e.activeMemoryProfile,expectedProfile:c.profile,cpu:e.activeCPUBackend,expectedCPU:c.cpu,effectiveCPU:e.status().effectiveCoreOptions['mupen64plus-cpucore'],sameLock:__n64Test().run.record.lock.game_session_id===c.lock};});
    assert.deepEqual(recovered.actual,recovered.expected,'guest RAM must rewind exactly');assert.equal(recovered.session,result.recording.session);assert.equal(recovered.sameLog,true);assert.equal(recovered.sameWorker,true);assert.equal(recovered.newInstance,true);assert.equal(recovered.running,true);assert.equal(recovered.sameLock,true);assert.equal(recovered.profile,recovered.expectedProfile);assert.equal(recovered.cpu,recovered.expectedCPU);assert.equal(recovered.effectiveCPU,recovered.expectedCPU);assert.equal(recovered.generation,retry);result.retries.push(recovered);
    let savedGeneration=-1;
    for(let poll=0;poll<300;poll++){
     savedGeneration=await page.evaluate(async()=>{const e=__n64Test().emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),store=new CheckpointStore();try{return (await store.list(e.lastSessionID))[0]?.metadata.generation??-1;}finally{store.db?.close();}});
     if(savedGeneration===retry)break;await page.waitForTimeout(100);
    }
    assert.equal(savedGeneration,retry,'a new native checkpoint must commit after each retry');
    result.retries.at(-1).beforeMenu=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return new CheckpointStore().list(__n64Test().emulator.lastSessionID);});
    await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);
    result.retries.at(-1).afterMenu=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return new CheckpointStore().list(__n64Test().emulator.lastSessionID);});
   }
   await page.evaluate(async()=>{const e=__n64Test().emulator;e.memoryProfile=e.activeMemoryProfile;e.cpuBackend=e.activeCPUBackend;await e.log?.flush();});
   await page.locator('#game-n64-logs').click();
   await page.locator('#n64-log-list').selectOption(result.recording.session);
   await page.waitForFunction(()=>document.querySelector('#n64-checkpoint-list').options[0]?.textContent.includes('再走2'));
   const retryDownloading=page.waitForEvent('download');await page.locator('#n64-checkpoint-download').click();await(await retryDownloading).saveAs(c.output+'/checkpoint-retry.n64repro');
   await page.locator('#n64-log-close').click();
   if(!c.logOff){result.retryLog=await page.evaluate(async()=>{const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(__n64Test().emulator.lastSessionID);});assert.equal(result.retryLog.events.filter(e=>e.kind==='checkpoint-retry-completed').length,2);assert.equal(result.retryLog.events.some(e=>e.kind==='session-ending'),false);for(let i=1;i<result.retryLog.events.length;i++)assert.ok(result.retryLog.events[i].seq>result.retryLog.events[i-1].seq);}
  }else{
   await page.locator('#restart-n64-checkpoint').click();await page.evaluate(()=>__n64Test().operations);assert.match(await page.locator('#status').textContent(),/保存済みステートがありません/);
  }
  await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible'});
  await page.evaluate(async()=>{await __n64Test().emulator.checkpointFinishing;await __n64Test().emulator.logFinishing;});
  result.savedTrials=await page.evaluate(async()=>{const {N64LogStore}=await import('./n64-log-store.js'),{CheckpointStore}=await import('./n64-checkpoint-store.js');return {logs:(await new N64LogStore().list()).length,runs:(await new CheckpointStore().listRuns()).length};});
  if(!c.logOff){result.logMemory=await page.evaluate(async id=>{const {N64LogStore}=await import('./n64-log-store.js');return (await new N64LogStore().read(id)).session.metadata.runtime;},result.recording.session);assert.equal(result.logMemory.cpuBackend,expectedCPU);assert.equal(result.logMemory.settings.cpu,expectedCPU);assert.equal(result.logMemory.memoryProfile.id,expectedMemory);assert.equal(result.logMemory.build.INITIAL_MEMORY,result.boot.initialMemoryBytes);}
  assert.equal(result.savedTrials.logs,c.logOff?0:1);assert.equal(result.savedTrials.runs,c.checkpointProbe?1:0);
  await page.reload();await page.locator('#main-screen').waitFor({state:'visible'});await page.locator('#login-n64-logs').evaluate(button=>button.click());
  assert.equal(await page.locator('#n64-memory-profile').inputValue(),expectedMemory);assert.equal(await page.locator('#n64-cpu-backend').inputValue(),expectedCPU);
  assert.equal(await page.locator('#n64-log-enabled').isChecked(),!c.logOff);assert.equal(await page.locator('#n64-checkpoint-enabled').isChecked(),!!c.checkpointProbe);
  await page.locator('#n64-log-close').click();result.preferencesPersisted=true;if(c.cpuBackend)result.cpuReset=await verifyCPUReset(page,expectedCPU);assert.deepEqual(errors,[]);result.success=true;
 }else{
 if(c.checkpointProbe){
  if(c.tlbProbe){
   await page.waitForFunction(()=>__n64Test().emulator.api.diagnostics().cpu.firstTlbFault.captured&&!__n64Test().emulator.checkpoints.active);
   await page.evaluate(()=>__n64Test().emulator.checkpoints.flush());
   result.checkpointFreeze=await page.evaluate(async()=>{const e=__n64Test().emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),s=new CheckpointStore();return {run:await s.run(e.log.id),frames:(await s.list(e.log.id)).map(x=>x.frame)};});
   assert.equal(result.checkpointFreeze.run.reason,'first-tlb-fault');assert.deepEqual(result.checkpointFreeze.frames,[60]);
   await page.waitForFunction(()=>__n64Test().emulator.api.frame()>300);
   assert.deepEqual(await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return (await new CheckpointStore().list(__n64Test().emulator.log.id)).map(s=>s.frame);}),[60],'fault must freeze the last good state');
  }else{
  let latest=0;for(let attempt=0;attempt<450;attempt++){
   latest=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return (await new CheckpointStore().list(__n64Test().emulator.log.id))[0]?.frame||0;});
   if(latest>=660)break;await page.waitForTimeout(100);
  }if(latest<660){result.checkpointFailure=await page.evaluate(async()=>{const e=__n64Test().emulator;const {N64LogStore}=await import('./n64-log-store.js');return {active:e.checkpoints?.active,busy:e.checkpoints?.busy,enabled:e.checkpointsEnabled,log:await new N64LogStore().read(e.log.id)};});}assert.ok(latest>=660,'eleven checkpoints must actually commit');
  result.checkpoints=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return (await new CheckpointStore().list(__n64Test().emulator.log.id)).map(s=>({frame:s.frame,bytes:s.bytes,serializationMs:s.metadata.serializationMs,frameBefore:s.metadata.frameBefore,frameAfter:s.metadata.frontendFrame}));});
  assert.equal(result.checkpoints.length,10);for(let i=1;i<10;i++)assert.equal(result.checkpoints[i-1].frame-result.checkpoints[i].frame,60);for(const s of result.checkpoints)assert.equal(s.frameBefore,s.frameAfter,'serialization must not advance emulation');
  const inputFrame=await page.evaluate(()=>{const e=__n64Test().emulator;e.input(0,0,1);return e.api.frame();});
  await page.waitForFunction(frame=>__n64Test().emulator.api.frame()>frame+5,inputFrame);await page.evaluate(()=>__n64Test().emulator.input(0,0,0));
  await page.evaluate(async()=>{const e=__n64Test().emulator;e.checkpoints.freeze('acceptance');await e.checkpoints.flush();});
  await page.locator('#open-game-menu').click();await page.locator('#game-n64-logs').click();await page.waitForFunction(()=>document.querySelector('#n64-checkpoint-list').options.length===10);
  await page.locator('#n64-checkpoint-list').selectOption(String(result.checkpoints[0].frame));
  const downloading=page.waitForEvent('download');await page.locator('#n64-checkpoint-download').click();await(await downloading).saveAs(c.output+'/checkpoint.n64repro');
  await page.locator('#n64-log-close').click();await page.locator('#pause').click();await page.waitForFunction(()=>__n64Test().emulator.running);
  }
 }

 result.videoProbe=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().video);
 assert.equal(result.videoProbe.available,true);assert.equal(result.videoProbe.enabled,true);
 if(!c.realROM){
  await page.waitForFunction(()=>{const v=__n64Test().emulator.api.diagnostics().video;return v.counters.rdpDispatch>0&&v.counters.glideRdpReturned>0&&v.counters.drawReturned>0&&v.counters.swapReturned>0&&v.counters.frontendNewFrames>0;});
  result.videoProbe=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().video);
  const log=await page.evaluate(async()=>{const e=__n64Test().emulator;e.log.sample();await e.log.flush();const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(e.log.id);});
  assert.ok(log.events.some(e=>e.kind==='snapshot'&&e.detail.video?.counters.frontendNewFrames>0));result.videoCountersPersisted=true;
  await page.waitForFunction(()=>__n64Test().emulator.api.diagnostics().cpu.history.samples.events.length>0);
  result.cpuProbe=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().cpu);
  assert.equal(result.cpuProbe.available,true);assert.equal(result.cpuProbe.state.valid,1);assert.equal(result.cpuProbe.state.queueInvalid,0);
  assert.ok(result.cpuProbe.counters.dpSignalled>0);assert.ok(result.cpuProbe.history.graphics.events.some(e=>e.kind==='dpSignalled'));
  if(c.irqProbe){assert.ok(result.cpuProbe.counters.cpuInterruptAccepted>0);assert.ok(result.cpuProbe.counters.dpCleared>0);assert.ok(result.cpuProbe.history.graphics.events.some(e=>e.kind==='cpuInterruptAccepted'));}
  if(c.tlbProbe){
   await page.waitForFunction(()=>__n64Test().emulator.api.diagnostics().cpu.counters.tlbException>=2);
   result.firstTlbFault=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().cpu.firstTlbFault);
   const f=result.firstTlbFault;assert.equal(f.captured,true);assert.equal(f.complete,true);assert.equal(f.ordinal,1);assert.equal(f.access,'read');assert.equal(f.address,0);
   assert.equal(f.gpr.find(r=>r.name==='t2').lo,0x12345678);assert.ok(f.instructionWindows.flatMap(w=>w.words).some(w=>w.available&&w.word===0x8c0a0000));
  }
  await page.evaluate(async()=>{const e=__n64Test().emulator;await e.log.mark();});
  const cpuLog=await page.evaluate(async()=>{const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(__n64Test().emulator.log.id);});
  assert.ok(cpuLog.events.some(e=>e.kind==='snapshot'&&e.detail.cpu?.history.graphics.fullRetainedHistory&&e.detail.cpu.history.graphics.events.some(e=>e.kind==='dpSignalled')));result.cpuHistoryPersisted=true;
  if(c.tlbProbe){assert.deepEqual(cpuLog.session.metadata.firstTlbFault,result.firstTlbFault);result.firstTlbFaultPersisted=true;}
 }
 assert.equal(result.boot.webgl2,true);assert.equal(result.boot.attributes.preserveDrawingBuffer,true);assert.equal(result.boot.effectiveCoreOptions['mupen64plus-43screensize'],'640x480');assert.equal(result.boot.effectiveCoreOptions['mupen64plus-EnableCopyColorFromRDRAM'],'False');assert.ok(result.boot.transfer.every(entry=>entry.ready));
 result.lock=await page.evaluate(()=>__n64Test().run.record.lock);assert.equal(result.lock.execution_mode,'N64_RUNTIME_CLIENT');assert.equal(result.lock.save_bindings.length,5);
 if(c.realROM){
  const before=await page.evaluate(()=>__n64Test().emulator.status().frames);await page.waitForTimeout(60000);
  result.realROM=await page.evaluate(()=>({status:__n64Test().emulator.status(),audio:__n64Test().emulator.audio.state}));assert.ok(result.realROM.status.frames-before>1000,'Real emulation must progress for 60 seconds');assert.equal(result.realROM.audio,'running');
  await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);await page.locator('.n64-runtime').screenshot({path:c.output+'/real-rom.png'});
  result.realROM.image=await page.evaluate(async()=>{const blob=await __n64Test().emulator.screenshot(),image=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;let lit=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]+rgba[i+1]+rgba[i+2]>32)lit++;image.close();return {width:canvas.width,height:canvas.height,litPixels:lit};});
  assert.ok(result.realROM.image.litPixels>1000,'Real ROM must render');await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible'});assert.equal(await page.evaluate(async()=> (await __n64Test().journal.list()).length),0);assert.deepEqual(errors,[]);result.success=true;
 }else{
 result.n64ClockSync=await verifyClockRecovery(page,context,'__n64Test');
 result.batteries=await page.evaluate(()=>Array.from({length:5},(_,index)=>{const save=__n64Test().emulator.save(index);return {length:save.length,first:Array.from(save.subarray(0,32)),tail:Array.from(save.subarray(-48))};}));
 assert.ok(result.batteries[0].first.slice(0,8).every(byte=>byte===0x6d),'Guest must write native EEPROM via PIF');
 for(let id=1;id<=4;id++)assert.ok(result.batteries[id].first.every(byte=>byte===0x70+id),'Guest must write each GB RAM via its own Transfer Pak');
 assert.equal(result.batteries[2].tail[0],0x17,'Guest RTC write through Transfer Pak');assert.equal(result.batteries[2].tail[16]&0x40,0x40,'RTC halt must survive');
 const center=()=>page.evaluate(()=>{const canvas=document.querySelector('.n64-runtime').contentDocument.querySelector('canvas'),gl=canvas.getContext('webgl2'),fb=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),pack=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);const rgba=new Uint8Array(4);gl.readPixels(gl.drawingBufferWidth>>1,gl.drawingBufferHeight>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);return Array.from(rgba);});
 result.input=[];
 result.layouts=[];
 for(const size of [{width:375,height:481},{width:667,height:300},{width:390,height:844}]){
  await page.setViewportSize(size);await page.waitForTimeout(120);
  const geometry=await page.evaluate(()=>Array.from(document.querySelectorAll('#n64-controls [data-n64-button],#n64-controls [data-n64-stick]')).map(node=>{const b=node.getBoundingClientRect();return {name:node.dataset.n64Button||'stick',x:b.x,y:b.y,right:b.right,bottom:b.bottom,w:b.width,h:b.height};}));
  for(const box of geometry)assert.ok(box.x>=0&&box.y>=0&&box.right<=size.width+.5&&box.bottom<=size.height+.5,box.name+' outside viewport '+JSON.stringify(size));
  for(let i=0;i<geometry.length;i++)for(let j=i+1;j<geometry.length;j++){const a=geometry[i],b=geometry[j],overlap=Math.max(0,Math.min(a.right,b.right)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y));assert.ok(overlap<1,`${a.name}/${b.name} overlap at ${size.width}x${size.height}`);}
  result.layouts.push({size,geometry});
 }
 for(const [button,mask] of Object.entries({A:0x8000,B:0x4000,Z:0x2000,START:0x1000,UP:0x800,DOWN:0x400,LEFT:0x200,RIGHT:0x100,L:0x20,R:0x10,CUP:8,CDOWN:4,CLEFT:2,CRIGHT:1})){
  await page.locator(`[data-n64-button="${button}"]`).hover();await page.mouse.down();await page.waitForFunction(name=>[...__n64Test().n64Controller.sources.values()].some(value=>value.name===name),button);
  const before=await page.evaluate(()=>__n64Test().emulator.status().frames);await page.waitForFunction(frame=>__n64Test().emulator.status().frames>frame+4,before);
  const rgba=await center(),packed=(((mask&0xff00)>>2)|(mask&0x3f))<<1|1;assert.deepEqual(rgba.slice(0,3).map(value=>value>>3),[(packed>>11)&31,(packed>>6)&31,(packed>>1)&31],button+' actual guest PIF/RDP output');result.input.push({button,rgba});await page.mouse.up();await page.waitForTimeout(80);
 }
 const game=page.frames().find(frame=>new URL(frame.url()).pathname.endsWith('/n64-frame.html'));
 assert.ok(await page.evaluate(()=>Math.abs(__n64Test().server.clock.nowUS()/1000-__n64Test().emulator.canvas.contentWindow.Date.now())<10),'N64 libc uses the server UTC provider');result.serverRTCProvider=true;
 await game.locator('canvas').click();await page.keyboard.down('KeyJ');await page.waitForFunction(()=>__n64Test().n64Controller.sources.has('key-KeyJ'));await page.waitForTimeout(120);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[8,0,0]);await page.keyboard.up('KeyJ');
 await page.keyboard.down('KeyW');await page.keyboard.down('KeyD');await page.waitForTimeout(150);const analog=await center();assert.ok((analog[0]>>3)>16&&(analog[2]>>3)>16,'Guest must see analog X right/Y up');await page.keyboard.up('KeyD');await page.keyboard.up('KeyW');result.iframeKeyboardAndAnalog=true;
 await page.keyboard.press('Escape');await page.locator('#game-menu').waitFor({state:'visible'});await page.locator('#pause').click();await page.waitForFunction(()=>__n64Test().emulator.running);
 await page.evaluate(()=>{window.__testPad={connected:true,mapping:'standard',buttons:Array.from({length:16},(_,i)=>({pressed:i===0})),axes:[0,0,0,0]};navigator.getGamepads=()=>[window.__testPad];});await page.waitForTimeout(150);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[8,0,0]);await page.evaluate(()=>navigator.getGamepads=()=>[]);await page.waitForTimeout(150);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[16,31,16]);result.gamepad=true;
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>!__n64Test().emulator.running);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});await page.locator('#resume-display').tap();await page.waitForFunction(()=>__n64Test().emulator.running);result.backgroundResume=true;
 await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);assert.equal(await page.evaluate(()=>__n64Test().emulator.running),false);
 await page.locator('#take-screenshot').click();await page.evaluate(()=>__n64Test().operations);await page.locator('#save-game').click();await page.evaluate(()=>__n64Test().operations);
 result.saved=await page.evaluate(async()=>{const d=__n64Test();return Promise.all(d.run.slots.map(async slot=>{const save=await d.server.downloadSave(slot.save_id);return {slot:slot.slot,size:save.data.length,first:save.data[0],revision:save.save.revision};}));});assert.equal(result.saved[0].first,0x6d);for(let id=1;id<=4;id++)assert.equal(result.saved[id].first,0x70+id);
 await page.evaluate(()=>{window.__oldN64Frame=__n64Test().emulator.canvas;__n64Test().emulator.diagnosticsEnabled=false;__n64Test().emulator.checkpointsEnabled=false;});await page.locator('#reset-game').click();await page.waitForFunction(()=>__n64Test().emulator.running&&!document.querySelector('#game-menu').open);assert.equal(await page.evaluate(()=>window.__oldN64Frame!==__n64Test().emulator.canvas),true);await page.evaluate(()=>delete window.__oldN64Frame);result.coldReset=true;
 result.videoProbeDisabled=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().video);assert.equal(result.videoProbeDisabled.enabled,false);assert.ok(Object.values(result.videoProbeDisabled.counters).every(n=>n===0));
 result.cpuProbeDisabled=await page.evaluate(()=>__n64Test().emulator.api.diagnostics().cpu);assert.equal(result.cpuProbeDisabled.enabled,false);assert.ok(Object.values(result.cpuProbeDisabled.counters).every(n=>n===0));
 assert.equal(result.cpuProbeDisabled.firstTlbFault.captured,false);
 await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);accept=false;await page.locator('#stop-game').click();assert.equal(await page.locator('#game-screen').isVisible(),true);accept=true;
 await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible'});assert.equal(await page.locator('.n64-runtime').count(),0);assert.equal(await page.evaluate(async()=> (await __n64Test().journal.list()).length),0);
 assert.equal((await page.evaluate(async()=>__n64Test().server.status())).active,false);result.normalExit=true;
 // Simulate losing the old execution lease before a browser reload. Recovery
 // must acquire N64_RUNTIME_CLIENT again, with all five batteries, then release it.
 await page.locator('#start-n64').click();await page.waitForFunction(()=>__n64Test().run?.kind==='n64'&&__n64Test().emulator.running);await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);
 assert.equal(await page.evaluate(async()=> (await __n64Test().journal.list()).length),5);
 await page.evaluate(async()=>{const d=__n64Test();await d.server.stop(d.run.record.lock);});
 await page.reload();await page.locator('#main-screen').waitFor({state:'visible'});await page.evaluate(()=>__n64Test().operations);await page.locator('#login-progress').waitFor({state:'hidden'});await page.waitForFunction(async()=>!(await __n64Test().journal.list()).length);result.recoveryStatus=await page.evaluate(async()=>__n64Test().server.status());assert.equal(result.recoveryStatus.active,false);result.reloadRecoveryWithNewN64Lease=true;
 await page.locator('#main-screen [data-screen=play]').click();await page.locator('[data-screen=n64]').click();await page.evaluate(()=>__n64Test().operations);for(let id=1;id<=4;id++)assert.equal(await page.locator('#n64-tp'+id).inputValue(),String(id+1));result.launchPreset=true;
 await page.locator('#n64-screen [data-screen=play]').click();await page.locator('[data-screen=gb]').click();await page.locator('#game-slot').selectOption('2');await page.locator('#start-game').click();await page.locator('#game-screen').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>__n64Test().run.kind||'gb'),'gb');assert.equal(await page.locator('#display').isVisible(),true);result.gbClockSync=await verifyClockRecovery(page,context,'__n64Test');await page.locator('#open-game-menu').click();await page.locator('#stop-game').click();await page.locator('#gb-screen').waitFor({state:'visible'});result.gbAfterN64=true;
 await page.locator('#slot-count').selectOption('2');await page.locator('#game-slot').selectOption('2');await page.locator('#game-slot2').selectOption('4');await page.locator('#start-game').click();await page.waitForFunction(()=>__n64Test().emulator.running&&__n64Test().run.slots.length===2);result.gbTwoSlotClockSync=await verifyClockRecovery(page,context,'__n64Test');await page.locator('#open-game-menu').click();await page.locator('#stop-game').click();await page.locator('#gb-screen').waitFor({state:'visible'});
 assert.deepEqual(errors,[]);result.success=true;
 }
}
}
}catch(error){result.error=error.stack;result.status=await page.locator('#status').textContent().catch(()=>null);result.failureLog=await page.evaluate(async()=>{const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(__n64Test().emulator.lastSessionID);}).catch(()=>null);result.checkpointUI=await page.locator('#n64-checkpoint-list option').allTextContents().catch(()=>[]);result.latestCheckpoints=await page.evaluate(async()=>{const {CheckpointStore}=await import('./n64-checkpoint-store.js');return new CheckpointStore().list(__n64Test().emulator.lastSessionID);}).catch(()=>null);result.lastState=await page.evaluate(()=>{const d=__n64Test();return {running:d.emulator.running,ready:d.emulator.ready,enabled:d.n64Controller.enabled,sources:[...d.n64Controller.sources],runtime:d.emulator.status?.()};}).catch(()=>null);await page.screenshot({path:c.output+'/failure.png',fullPage:true}).catch(()=>{});process.exitCode=1;}
finally{result.errors=errors;result.console=consoleLines;result.uploads=uploads;fs.writeFileSync(c.output+'/browser.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({success:result.success,error:result.error,status:result.status,output:c.output}));await browser.close();}
