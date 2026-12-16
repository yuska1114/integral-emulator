// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
export async function verifyCPUReset(page,selected){
 const results=[];
 await page.locator('#main-screen [data-screen=play]').click();await page.locator('[data-screen=n64]').click();
 await page.waitForFunction(()=>!document.querySelector('#start-n64').disabled);
 await page.locator('#start-n64').click();await page.waitForFunction(()=>__n64Test().emulator.running&&__n64Test().emulator.status().frames>10,null,{timeout:60000});
 for(const target of [selected==='pure_interpreter'?'cached_interpreter':'pure_interpreter',selected]){
  const before=await page.evaluate(()=>{const e=__n64Test().emulator;window.cpuOldFrame=e.canvas;return {cpu:e.activeCPUBackend,session:e.lastSessionID};});
  await page.locator('#open-game-menu').click();await page.locator('#game-n64-logs').click();await page.locator('#n64-cpu-backend').selectOption(target);await page.locator('#n64-log-close').click();
  assert.equal(await page.evaluate(()=>__n64Test().emulator.status().cpuBackend),before.cpu,'selection must not mutate a running CPU');
  await page.locator('#reset-game').click();await page.waitForFunction(()=>__n64Test().emulator.running&&!document.querySelector('#game-menu').open,null,{timeout:60000});
  const boot=await page.evaluate(()=>{const e=__n64Test().emulator;return {status:e.status(),newInstance:e.canvas!==cpuOldFrame,session:e.lastSessionID};});
  assert.equal(boot.status.cpuBackend,target);assert.equal(boot.status.effectiveCoreOptions['mupen64plus-cpucore'],target);assert.equal(boot.newInstance,true);assert.notEqual(boot.session,before.session);
  await page.waitForFunction(f=>__n64Test().emulator.api.frame()>f+90,boot.status.frames,{timeout:60000});
  boot.progress=await page.evaluate(()=>__n64Test().emulator.api.progress());const v=boot.progress.video.counters;assert.ok(v.gfxTasks+v.rdpDispatch>0);assert.ok(v.glideDlistReturned+v.glideRdpReturned>0);results.push(boot);
 }
 await page.locator('#open-game-menu').click();await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible',timeout:45000});
 return results;
}
