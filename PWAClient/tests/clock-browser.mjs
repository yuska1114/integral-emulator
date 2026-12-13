// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';

// Exercise the real maintenance/error/resume paths while native frames run.
// Only /time is disturbed; lease heartbeats and SAV authority remain available.
export async function verifyClockRecovery(page,context,stateKey){
  await page.evaluate(key=>{
    const d=globalThis[key](),core=d.emulator;
    if(core.platform!=='n64'){
      core.__clockSteps=0;core.__clockOriginalStep=core.step;
      core.step=function(...args){this.__clockSteps++;return this.__clockOriginalStep(...args);};
    }
  },stateKey);
  const state=()=>page.evaluate(key=>{const d=globalThis[key]();return {running:d.emulator.running,healthy:d.server.clock.healthy,frames:d.emulator.platform==='n64'?d.emulator.status().frames:d.emulator.__clockSteps,menu:document.querySelector('#game-menu').open,retryable:d.server.clockSyncError?.retryable};},stateKey);
  const maintenance=()=>page.evaluate(key=>{const d=globalThis[key]();return d.perform(async()=>{d.server.clockSyncDueAt=0;await d.maintain();});},stateKey);
  let mode='delay',requests=0;
  const routeTime=async route=>{
    const index=requests++;
    if(mode==='transport'){await route.fulfill({status:503,contentType:'text/html',body:'temporary time endpoint failure'});return;}
    const response=await route.fetch(),data=await response.json();
    if(mode==='delay')await new Promise(resolve=>setTimeout(resolve,[40,180,220][index%3]));
    if(mode==='stale')data.server_time.unix_time_us-=500000;
    if(mode==='reverse')data.server_time.unix_time_us-=5000000;
    await route.fulfill({response,json:data});
  };
  await context.route('**/time',routeTime);
  const result={};
  try{
    const before=await state();await maintenance();const after=await state();
    assert.ok(after.running&&after.healthy&&!after.menu);assert.ok(after.frames>before.frames);result.framesDuringDelayedSync=after.frames-before.frames;
    mode='transport';await maintenance();const offline=await state();assert.ok(offline.running&&offline.healthy&&!offline.menu);
    const count=requests;await page.waitForTimeout(900);assert.equal(requests,count,'retry timer must prevent request storms');assert.ok((await state()).frames>offline.frames);
    mode='normal';await page.waitForFunction(key=>globalThis[key]().server.clockSyncError===null,stateKey,{timeout:12000});
    assert.ok(requests>count);assert.ok((await state()).running);result.automaticTransportRecovery=true;
    mode='stale';await maintenance();const stale=await state();assert.ok(stale.running&&stale.healthy&&stale.retryable&&!stale.menu);result.staleSampleDidNotPause=true;
    mode='normal';await page.evaluate(key=>globalThis[key]().server.synchronizeClock(),stateKey);
    let uploads=0;const countUploads=request=>{if(request.method()==='PUT')uploads++;};page.on('request',countUploads);
    mode='reverse';await maintenance();page.off('request',countUploads);
    const reversed=await state();assert.equal(reversed.running,false);assert.equal(reversed.healthy,false);assert.equal(reversed.menu,true);assert.equal(uploads,0,'unsafe clock must not trigger a SAV upload');result.majorReversalProtectedSave=true;
    mode='normal';await page.locator('#pause').click();await page.waitForFunction(key=>globalThis[key]().emulator.running,stateKey);
    assert.ok((await state()).healthy);result.resumeAfterTrustedResync=true;
    return result;
  }finally{
    await context.unroute('**/time',routeTime);
    await page.evaluate(key=>{const core=globalThis[key]().emulator;if(core.__clockOriginalStep){core.step=core.__clockOriginalStep;delete core.__clockOriginalStep;}},stateKey);
  }
}
