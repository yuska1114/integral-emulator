// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
export async function verifyN64GameHealth({page,uploads,output,logOff}){
 const result={};
 async function until(fn,test,ms=65000){const end=Date.now()+ms;while(Date.now()<end){const d=await page.evaluate(fn);if(test(d))return d;await page.waitForTimeout(100);}throw Error('Game health condition timed out');}
 await until(async()=>{const e=__n64Test().emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),s=new CheckpointStore();try{return (await s.list(e.lastSessionID))[0]?.frame||0;}finally{s.db?.close();}},v=>v>=660);
 await page.evaluate(()=>__n64Test().operations);
 result.initial=await page.evaluate(()=>{const d=__n64Test(),e=d.emulator;window.healthTrial={id:e.lastSessionID,log:e.log,worker:e.log?.worker};return {id:e.lastSessionID,lock:d.run.record.lock.game_session_id,profile:e.activeMemoryProfile};});
 const startUploads=uploads.length;
 await page.evaluate(()=>{
  const e=__n64Test().emulator;window.muteRestoredGraphics=true;
  const restore=e.restartCheckpoint;
  e.restartCheckpoint=async function(options){
   const detail=await restore.call(this,options);
   if(window.muteRestoredGraphics){const read=this.api.progress.bind(this.api);this.api.progress=()=>{const d=read(),v={...d.video.counters};for(const k of ['gfxTasks','dlistDispatch','rdpDispatch','glideDlistEntered','glideDlistReturned','glideRdpEntered','glideRdpReturned'])v[k]=0;return {...d,video:{...d.video,counters:v},cpu:{...d.cpu,tlbExceptions:0}};};}
   return detail;
  };
  const read=e.api.progress.bind(e.api),baseline=read();
  e.api.progress=()=>{const d=read(),v={...d.video.counters};for(const k of ['gfxTasks','dlistDispatch','rdpDispatch','glideDlistEntered','glideDlistReturned','glideRdpEntered','glideRdpReturned'])v[k]=baseline.video.counters[k];return {...d,video:{...d.video,counters:v},cpu:{...d.cpu,tlbExceptions:baseline.cpu.tlbExceptions+1}};};
 });
 await until(()=>__n64Test().emulator.recovery.holdsSAV,v=>v===true);
 result.protected=await page.evaluate(async()=>{const e=__n64Test().emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),s=new CheckpointStore();await e.checkpoints.flush();try{return {frames:(await s.list(e.lastSessionID)).map(c=>c.frame),phase:e.recovery.phase,progress:e.api.progress()};}finally{s.db.close();}});
 await until(()=>__n64Test().emulator.recovery.phase,v=>v==='stopped',85000);await page.evaluate(()=>__n64Test().operations);
 result.failed=await page.evaluate(async()=>{const d=__n64Test(),e=d.emulator,{CheckpointStore}=await import('./n64-checkpoint-store.js'),s=new CheckpointStore();try{return {phase:e.recovery.phase,holdsSAV:e.recovery.holdsSAV,stable:e.recovery.stable,total:e.recovery.total,consecutive:e.recovery.consecutive,verification:e.recovery.verification,frames:(await s.list(e.lastSessionID)).map(c=>c.frame),progress:e.api.progress(),sameID:e.lastSessionID===healthTrial.id,sameWorker:e.log?.worker===healthTrial.worker,lock:d.run.record.lock.game_session_id};}finally{s.db.close();}});
 assert.equal(result.failed.holdsSAV,true);assert.equal(result.failed.stable,0);assert.equal(result.failed.total,3);assert.equal(result.failed.consecutive,3);assert.equal(result.failed.verification.verified,false);assert.equal(result.failed.progress.video.counters.gfxTasks,0);assert.ok(result.failed.progress.video.counters.swapReturned>30);assert.deepEqual(result.failed.frames,result.protected.frames);assert.equal(result.failed.sameID,true);assert.equal(result.failed.sameWorker,true);assert.equal(result.failed.lock,result.initial.lock);assert.equal(uploads.length,startUploads,'no SAV PUT during suspicion or false frame progress');
 if(!logOff){result.failureLog=await page.evaluate(async()=>{const e=__n64Test().emulator;await e.log.flush();const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(e.lastSessionID);});const es=result.failureLog.events,attempts=es.filter(e=>e.kind==='recovery:attempt').map(e=>e.detail.checkpoint);assert.equal(es.some(e=>e.kind==='recovery:stable'),false);assert.equal(es.some(e=>e.kind==='recovery:graphics-verified'),false);assert.ok(es.some(e=>e.kind==='recovery:detected'&&e.detail.kind==='guest-graphics-stalled'));assert.ok(es.some(e=>e.kind==='recovery:detected'&&e.detail.kind==='restore-graphics-missing'));assert.equal(attempts.length,3);assert.ok(attempts[0]>attempts[1]&&attempts[1]>attempts[2]);}
 await page.locator('#open-game-menu').click();await page.locator('#restart-n64-checkpoint').click();await page.evaluate(()=>__n64Test().operations);
 assert.match(await page.locator('#status').textContent(),/読込み.*確認中/);assert.equal(await page.evaluate(()=>__n64Test().emulator.recovery.holdsSAV),true);
 await page.evaluate(()=>{window.muteRestoredGraphics=false;});
 await until(()=>__n64Test().emulator.recovery.total,v=>v===4,25000);
 await until(()=>__n64Test().emulator.recovery.verification?.verified,v=>v===true,15000);
 assert.equal(await page.evaluate(()=>__n64Test().emulator.recovery.holdsSAV),true,'verified rendering alone does not skip 30s quarantine');
 result.manualFallback=await page.evaluate(()=>{const e=__n64Test().emulator;return {key:e.recovery.lastRestoredKey,latest:e.recovery.candidates[0]?.frame,total:e.recovery.total,progress:e.api.progress(),memory:e.status().memoryProfile.id};});assert.equal(result.manualFallback.key,result.protected.frames[1],'automatic retry after failed manual restore must skip the newest tried state');assert.equal(result.manualFallback.memory,result.initial.profile);
 await until(()=>__n64Test().emulator.recovery.phase,v=>v==='normal',45000);
 result.successful=await page.evaluate(()=>{const e=__n64Test().emulator;return {stable:e.recovery.stable,holdsSAV:e.recovery.holdsSAV,verified:e.recovery.verification.verified,captureActive:e.checkpoints.active};});assert.ok(result.successful.stable>=30000);assert.equal(result.successful.holdsSAV,false);assert.equal(result.successful.verified,true);assert.equal(result.successful.captureActive,true);
 if(!logOff){result.log=await page.evaluate(async()=>{const e=__n64Test().emulator;await e.log.flush();const {N64LogStore}=await import('./n64-log-store.js');return new N64LogStore().read(e.lastSessionID);});const stable=result.log.events.filter(e=>e.kind==='recovery:stable');assert.equal(stable.length,1);assert.equal(stable[0].detail.gameGraphicsVerified,true);assert.ok(result.log.events.some(e=>e.kind==='recovery:graphics-verified'&&e.seq<stable[0].seq));}
 await page.locator('#open-game-menu').click();await page.screenshot({path:output+'/game-health-verified.png',fullPage:true});await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible',timeout:45000});
 result.final=await page.evaluate(async id=>{const d=__n64Test(),{N64LogStore}=await import('./n64-log-store.js'),{CheckpointStore}=await import('./n64-checkpoint-store.js');return {logs:(await new N64LogStore().list()).length,runs:(await new CheckpointStore().listRuns()).length,server:await d.server.status(),journal:(await d.journal.list()).length};},result.initial.id);assert.equal(result.final.logs,logOff?0:1);assert.equal(result.final.runs,1);assert.equal(result.final.server.active,false);assert.equal(result.final.journal,0);result.success=true;return result;
}
