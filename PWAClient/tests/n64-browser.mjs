// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const [configPath,pwPath]=process.argv.slice(2),c=JSON.parse(fs.readFileSync(configPath)),pw=await import(pathToFileURL(pwPath));
const browser=await pw[c.browser].launch({headless:true,...(c.browser==='chromium'?{channel:'chrome',args:['--use-gl=angle','--use-angle=metal','--enable-gpu']}:{})});
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'}),page=await context.newPage(),errors=[],consoleLines=[],uploads=[];let accept=true;
page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>consoleLines.push({type:message.type(),text:message.text()}));page.on('dialog',dialog=>accept?dialog.accept():dialog.dismiss());page.on('request',request=>{if(request.method()==='PUT')uploads.push(request.url());});
await context.route('**/app.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+'\nglobalThis.__n64Test=()=>({run,emulator,controller,n64Controller,screen,journal,server,settings,operations});\n'});});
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
 await page.locator('#start-n64').click();await page.locator('#game-screen').waitFor({state:'visible',timeout:60000});
 await page.waitForFunction(()=>__n64Test().emulator.running&&__n64Test().emulator.status().frames>10,null,{timeout:45000});
 result.boot=await page.evaluate(()=>__n64Test().emulator.status());
 assert.equal(result.boot.webgl2,true);assert.equal(result.boot.attributes.preserveDrawingBuffer,true);assert.equal(result.boot.effectiveCoreOptions['mupen64plus-43screensize'],'640x480');assert.equal(result.boot.effectiveCoreOptions['mupen64plus-EnableCopyColorFromRDRAM'],'False');assert.ok(result.boot.transfer.every(entry=>entry.ready));
 result.lock=await page.evaluate(()=>__n64Test().run.record.lock);assert.equal(result.lock.execution_mode,'N64_RUNTIME_CLIENT');assert.equal(result.lock.save_bindings.length,5);
 if(c.realROM){
  const before=await page.evaluate(()=>__n64Test().emulator.status().frames);await page.waitForTimeout(60000);
  result.realROM=await page.evaluate(()=>({status:__n64Test().emulator.status(),audio:__n64Test().emulator.audio.state}));assert.ok(result.realROM.status.frames-before>1000,'Real emulation must progress for 60 seconds');assert.equal(result.realROM.audio,'running');
  await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);await page.locator('.n64-runtime').screenshot({path:c.output+'/real-rom.png'});
  result.realROM.image=await page.evaluate(async()=>{const blob=await __n64Test().emulator.screenshot(),image=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;let lit=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]+rgba[i+1]+rgba[i+2]>32)lit++;image.close();return {width:canvas.width,height:canvas.height,litPixels:lit};});
  assert.ok(result.realROM.image.litPixels>1000,'Real ROM must render');await page.locator('#stop-game').click();await page.locator('#n64-screen').waitFor({state:'visible'});assert.equal(await page.evaluate(async()=> (await __n64Test().journal.list()).length),0);assert.deepEqual(errors,[]);result.success=true;
 }else{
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
 const game=page.frames().find(frame=>frame.url().endsWith('/n64-frame.html'));
 assert.ok(await page.evaluate(()=>Math.abs(__n64Test().server.clock.nowUS()/1000-__n64Test().emulator.canvas.contentWindow.Date.now())<10),'N64 libc uses the server UTC provider');result.serverRTCProvider=true;
 await game.locator('canvas').click();await page.keyboard.down('KeyJ');await page.waitForFunction(()=>__n64Test().n64Controller.sources.has('key-KeyJ'));await page.waitForTimeout(120);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[8,0,0]);await page.keyboard.up('KeyJ');
 await page.keyboard.down('KeyW');await page.keyboard.down('KeyD');await page.waitForTimeout(150);const analog=await center();assert.ok((analog[0]>>3)>16&&(analog[2]>>3)>16,'Guest must see analog X right/Y up');await page.keyboard.up('KeyD');await page.keyboard.up('KeyW');result.iframeKeyboardAndAnalog=true;
 await page.keyboard.press('Escape');await page.locator('#game-menu').waitFor({state:'visible'});await page.locator('#pause').click();await page.waitForFunction(()=>__n64Test().emulator.running);
 await page.evaluate(()=>{window.__testPad={connected:true,mapping:'standard',buttons:Array.from({length:16},(_,i)=>({pressed:i===0})),axes:[0,0,0,0]};navigator.getGamepads=()=>[window.__testPad];});await page.waitForTimeout(150);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[8,0,0]);await page.evaluate(()=>navigator.getGamepads=()=>[]);await page.waitForTimeout(150);assert.deepEqual((await center()).slice(0,3).map(value=>value>>3),[16,31,16]);result.gamepad=true;
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>!__n64Test().emulator.running);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});await page.locator('#resume-display').tap();await page.waitForFunction(()=>__n64Test().emulator.running);result.backgroundResume=true;
 await page.locator('#open-game-menu').click();await page.evaluate(()=>__n64Test().operations);assert.equal(await page.evaluate(()=>__n64Test().emulator.running),false);
 await page.locator('#take-screenshot').click();await page.evaluate(()=>__n64Test().operations);await page.locator('#save-game').click();await page.evaluate(()=>__n64Test().operations);
 result.saved=await page.evaluate(async()=>{const d=__n64Test();return Promise.all(d.run.slots.map(async slot=>{const save=await d.server.downloadSave(slot.save_id);return {slot:slot.slot,size:save.data.length,first:save.data[0],revision:save.save.revision};}));});assert.equal(result.saved[0].first,0x6d);for(let id=1;id<=4;id++)assert.equal(result.saved[id].first,0x70+id);
 await page.evaluate(()=>window.__oldN64Frame=__n64Test().emulator.canvas);await page.locator('#reset-game').click();await page.waitForFunction(()=>__n64Test().emulator.running&&!document.querySelector('#game-menu').open);assert.equal(await page.evaluate(()=>window.__oldN64Frame!==__n64Test().emulator.canvas),true);await page.evaluate(()=>delete window.__oldN64Frame);result.coldReset=true;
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
 await page.locator('#n64-screen [data-screen=play]').click();await page.locator('[data-screen=gb]').click();await page.locator('#game-slot').selectOption('2');await page.locator('#start-game').click();await page.locator('#game-screen').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>__n64Test().run.kind||'gb'),'gb');assert.equal(await page.locator('#display').isVisible(),true);await page.locator('#open-game-menu').click();await page.locator('#stop-game').click();await page.locator('#gb-screen').waitFor({state:'visible'});result.gbAfterN64=true;
 assert.deepEqual(errors,[]);result.success=true;
 }
}catch(error){result.error=error.stack;result.status=await page.locator('#status').textContent().catch(()=>null);result.lastState=await page.evaluate(()=>{const d=__n64Test();return {running:d.emulator.running,ready:d.emulator.ready,enabled:d.n64Controller.enabled,sources:[...d.n64Controller.sources],runtime:d.emulator.status?.()};}).catch(()=>null);await page.screenshot({path:c.output+'/failure.png',fullPage:true}).catch(()=>{});process.exitCode=1;}
finally{result.errors=errors;result.console=consoleLines;result.uploads=uploads;fs.writeFileSync(c.output+'/browser.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({success:result.success,error:result.error,status:result.status,output:c.output}));await browser.close();}
