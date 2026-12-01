// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const [configFile,modulePath]=process.argv.slice(2),config=JSON.parse(fs.readFileSync(configFile)),pw=await import(pathToFileURL(modulePath));
const browser=await pw[config.browser].launch({headless:true,...(config.browser==='chromium'?{channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']}:{})});
const errors=[],requests=[];let host,remote;
async function pageFor(name){
 const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}}),page=await context.newPage();
 await context.addInitScript(()=>{globalThis.roomSaveWrites=0;const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.name==='saves')roomSaveWrites++;return put.apply(this,args);};});
 await context.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(bytes){if(bytes instanceof Uint8Array&&new TextDecoder().decode(bytes.subarray(0,12)).startsWith('N64RUNTIME1 '))globalThis.roomHello={url:this.url,bytes:bytes.slice()};return send.call(this,bytes);};});
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());page.on('request',r=>{if(!new URL(r.url()).pathname.startsWith('/pwa/'))requests.push({user:name,path:new URL(r.url()).pathname,method:r.method()});});
 if(name==='room_remote'&&['no-ack','bad-ack'].includes(config.fault))await context.route('**/room-remote.js',async route=>{const r=await route.fetch();const fault=config.fault==='no-ack'?`if(type===13)return 1;`:`if(type===13){payload=payload.slice();payload[8]^=1;}`;await route.fulfill({response:r,body:(await r.text()).replace('send(type,payload){','send(type,payload){'+fault)});});
 if((name==='room_host'&&['missing-candidate','stale-fence','lost-host-response','late-result'].includes(config.fault))||(name==='room_remote'&&config.fault==='lost-receipt-response')){
  let first=true,attempts=0;await context.route(name==='room_host'?'**/host-finish':'**/terminal-receipt',async route=>{
   let data=route.request().postDataJSON();if(config.fault==='missing-candidate')data.remote_candidate='';if(config.fault==='stale-fence')data.fencing_token++;
   const response=await route.fetch({postData:JSON.stringify(data)});
   attempts++;if(first&&config.fault.startsWith('lost-')||config.fault==='late-result'&&attempts<=4){first=false;await route.abort('failed');}else await route.fulfill({response});
  });
 }
 await context.route('**/room-ui.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:(await response.text()).replace('return {enter,active:','return globalThis.__roomUI = {enter,active:')});});
 await context.route('**/host-worker.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:`const deny=()=>{throw new Error('Host persistence prohibited');};Object.defineProperty(globalThis,'indexedDB',{get:deny});Object.defineProperty(globalThis,'caches',{get:deny});if(navigator.storage)navigator.storage.getDirectory=deny;\n`+await response.text()});});
 await page.goto(config.url+'/pwa/');await page.locator('#username').fill(name);await page.locator('#password').fill(config.password);await page.locator('#login-form button').click();await page.locator('#main-screen').waitFor({state:'visible'});return page;
}
try{
 host=await pageFor('room_host');
 await host.evaluate(async roms=>{
  const {Storage,accountScope,digest}=await import('/pwa/storage.js'),s=JSON.parse(sessionStorage.getItem('integral-pwa-session'));
  const identity=await (await fetch(s.baseURL+'/me',{headers:{Authorization:'Bearer '+s.token}})).json(),scope=accountScope(s.baseURL,identity.server.id,identity.user.id),storage=await new Storage().open();
  for(const r of roms){const data=new Uint8Array(r);await storage.put('roms',{key:JSON.stringify([scope,await digest(data)]),scope,data});}
 },config.roms);
 await host.locator('#main-screen [data-screen=settings]').click();await host.locator('#sgb-mode').selectOption('disable');await host.locator('#ir-release-delay').fill('64');await host.locator('#ir-release-delay').dispatchEvent('change');await host.locator('#settings-screen [data-screen=main]').click();
 await host.locator('#create-room').click();await host.locator('#room-create-screen').waitFor({state:'visible'});
 assert.equal(await host.locator('#room-create-n64').isDisabled(),true);
 assert.equal(requests.some(r=>r.path==='/room-matching/create'),false,'opening CREATE must not allocate a room');
 await host.keyboard.press('Escape');await host.locator('#main-screen').waitFor({state:'visible'});
 await host.locator('#create-room').click();await host.locator('#room-create-screen').waitFor({state:'visible'});await host.screenshot({path:config.output+'/create-menu.png'});
 await host.locator('#room-create-link').click();await host.waitForFunction(()=>__roomUI.debug().room?.creator);
 await host.waitForFunction(()=>__roomUI.debug().room?.users[0]?.slot==='ROM1');
 assert.match(await host.locator('#room-heading').textContent(),/^ROOM CODE [1-9][0-9]{4}$/);
 await host.locator('#room-mode').selectOption(config.mode);await host.waitForFunction(mode=>__roomUI.debug().room.link_mode===mode,config.mode);const code=await host.evaluate(()=>__roomUI.debug().room.room_code);
 if(config.peer==='pwa'){
  // Desktop-style READY is reversible before the peer is ready.
  await host.locator('#room-ready').click();await host.waitForFunction(()=>__roomUI.debug().room.users[0].ready);assert.equal(await host.locator('#room-ready').textContent(),'READY OK');
  await host.locator('#room-ready').click();await host.waitForFunction(()=>!__roomUI.debug().room.users[0].ready);
  await host.locator('#room-chat-input').fill('<b>host chat</b>');await host.locator('#room-chat-input').press('Enter');await host.waitForFunction(()=>document.querySelector('#room-chat-log').textContent.includes('<b>host chat</b>'));assert.equal(await host.locator('#room-chat-log b').count(),0);
  await host.screenshot({path:config.output+'/host-lobby.png',fullPage:true});
  remote=await pageFor('room_remote');await remote.locator('#join-room').click();await remote.locator('#room-join-screen').waitFor({state:'visible'});
  assert.equal(await remote.locator('#room-slot').isVisible(),false);assert.equal(await remote.locator('#room-ready').isVisible(),false);assert.equal(await remote.locator('#room-save-notice').isVisible(),true);
  await remote.locator('#room-code').fill('1234');await remote.locator('#room-code').press('Enter');await remote.waitForFunction(()=>document.querySelector('#room-join-status').classList.contains('error'));
  assert.equal(requests.some(r=>r.user==='room_remote'&&r.path==='/room-matching/join'),false,'invalid code must not be submitted');
  await remote.screenshot({path:config.output+'/join-code.png'});
  await remote.locator('#room-code').fill(code);await remote.locator('#room-code').press('Enter');await remote.locator('#room-screen').waitFor({state:'visible'});await remote.waitForFunction(()=>__roomUI.debug().room?.users[1]?.slot==='ROM1');
  assert.equal(await remote.locator('#room-mode').isDisabled(),true);assert.equal(await remote.locator('#room-slot-value2 #room-slot').count(),1);
  await remote.waitForFunction(()=>document.querySelector('#room-chat-log').textContent.includes('<b>host chat</b>'));
  await remote.locator('#room-chat-input').fill('remote chat');await remote.locator('#room-chat-send').click();await host.waitForFunction(()=>document.querySelector('#room-chat-log').textContent.includes('remote chat'));
  assert.ok(await remote.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'phone layout must not overflow horizontally');
  await remote.screenshot({path:config.output+'/remote-lobby.png',fullPage:true});await remote.locator('#room-ready').click();
 }
 await host.locator('#room-ready').click();await host.waitForFunction(()=>__roomUI.debug().remote?.metrics.frames>60,null,{timeout:45000});
 assert.deepEqual(await host.evaluate(()=>__roomUI.debug().remote.options),{sgbEnabled:false,irOffDelayTicks:64});
 const ticketRejected=await host.evaluate(()=>new Promise(resolve=>{const ws=new WebSocket(roomHello.url);ws.onopen=()=>ws.send(roomHello.bytes);ws.onclose=e=>resolve(e.code===1008);ws.onerror=()=>{};setTimeout(()=>{ws.close();resolve(false);},4000);}));assert.equal(ticketRejected,true);
 if(remote){await remote.waitForFunction(()=>__roomUI.debug().media.metrics.drawn>20,null,{timeout:15000});await remote.keyboard.down('KeyX');await remote.waitForTimeout(200);await remote.keyboard.up('KeyX');await remote.waitForFunction(()=>Number(__roomUI.debug().remote.metrics.appliedFrame)>20);}
 const before=await host.evaluate(()=>__roomUI.debug().remote.metrics.frames);await host.waitForTimeout(config.seconds*1000);
 const checkpoint=await host.evaluate(()=>__roomUI.debug().remote.runtime.checkpoint());assert.ok(checkpoint.serialEvents>=8);
 assert.notEqual(checkpoint.pixelHashes[0],checkpoint.pixelHashes[1],'Host resolves the two distinct local ROMs');
 if(remote){
  const pixelRange=await remote.locator('#room-display').evaluate(c=>{const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let lo=765,hi=0;for(let i=0;i<p.length;i+=4){const x=p[i]+p[i+1]+p[i+2];lo=Math.min(lo,x);hi=Math.max(hi,x);}return hi-lo;});assert.ok(pixelRange>64);
  await remote.evaluate(()=>{const m=__roomUI.debug().media;globalThis.audioProbe=m.audio.createAnalyser();m.gain.connect(audioProbe);});await remote.waitForFunction(()=>{const p=new Float32Array(audioProbe.fftSize);audioProbe.getFloatTimeDomainData(p);return p.some(v=>Math.abs(v)>.0001);});
  const at=checkpoint.frame;await remote.evaluate(()=>__roomUI.debug().remote.ws.close());await host.waitForFunction(()=>!__roomUI.debug().remote.running);await remote.waitForFunction(()=>__roomUI.debug().remote.running,null,{timeout:15000});await host.waitForFunction(n=>__roomUI.debug().remote.metrics.frames>n+30,at,{timeout:15000});
  const beforeHostDrop=await host.evaluate(()=>__roomUI.debug().remote.metrics.frames);await host.evaluate(()=>__roomUI.debug().remote.ws.close());await host.waitForFunction(n=>__roomUI.debug().remote.running&&__roomUI.debug().remote.metrics.frames>n+30,beforeHostDrop,{timeout:20000});await remote.waitForFunction(()=>__roomUI.debug().media.metrics.drawn>30);
  for(const page of [host,remote]){
   await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>!__roomUI.debug().remote.running&&__roomUI.debug().remote.ws.readyState===3);
   await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});await page.locator('#room-resume-display').waitFor({state:'visible'});await page.screenshot({path:config.output+(page===host?'/host-paused.png':'/remote-paused.png')});await page.locator('#room-resume-display').click();await page.waitForFunction(()=>__roomUI.debug().remote.running&&document.querySelector('#room-resume-display').hidden,null,{timeout:15000});
  }
  if(config.fault==='offline'){
   const at=await host.evaluate(()=>__roomUI.debug().remote.metrics.frames);
   await host.context().setOffline(true);await host.waitForFunction(()=>!__roomUI.debug().remote.running);await new Promise(r=>setTimeout(r,1500));await host.context().setOffline(false);
   if(!await host.locator('#room-game-menu').isVisible())await host.locator('#room-menu-open').click();
   await host.locator('#room-reconnect').click();await host.waitForFunction(n=>__roomUI.debug().remote.running&&__roomUI.debug().remote.metrics.frames>n+30,at,{timeout:20000});
  }
 }
 const result=await host.evaluate(()=>({sessionID:__roomUI.debug().remote.session.id,host:{...__roomUI.debug().remote.metrics},encoder:{...__roomUI.debug().remote.encoder.metrics},drawn:__roomUI.debug().media.metrics.drawn,saveWrites:roomSaveWrites}));
 assert.equal(result.saveWrites,0);result.replayedHostTicketRejected=ticketRejected;if(remote)assert.ok(result.host.remoteNonNeutralFrames>0);
 assert.ok(result.host.acks>5&&result.host.pongs>0&&result.encoder.sent>20);assert.ok((checkpoint.frame-before)/config.seconds>45&&(checkpoint.frame-before)/config.seconds<70);
 if(remote)result.remote=await remote.evaluate(()=>({media:{...__roomUI.debug().media.metrics},control:{...__roomUI.debug().remote.metrics}}));
 await host.screenshot({path:config.output+'/host-playing.png'});if(remote)await remote.screenshot({path:config.output+'/remote-playing.png'});
 if(config.fault==='crash'){
  const cdp=await host.context().newCDPSession(host),crashed=new Promise(r=>host.once('crash',r));void cdp.send('Page.crash').catch(()=>{});await Promise.race([crashed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('crash timeout')),5000))]);result.crashed=true;
 }else{
  await host.locator('#room-menu-open').click();
  if(config.finish){
   await host.locator('#room-finish').click();
   if(config.fault==='late-result'){
    await host.waitForFunction(()=>document.querySelector('#room-game-status').classList.contains('error'),null,{timeout:20000});
    assert.equal(await host.evaluate(()=>Boolean(__roomUI.debug().remote.finishResult&&!__roomUI.debug().remote.closed)),true);
    await host.locator('#room-finish').click();result.resultRetry=true;
   }
   if(['no-ack','bad-ack','missing-candidate','stale-fence'].includes(config.fault)){
    await host.waitForFunction(()=>document.querySelector('#room-game-status').classList.contains('error'),null,{timeout:15000});
    result.finishFailed=true;assert.equal(await host.evaluate(()=>document.querySelector('#room-game-status').textContent.startsWith('Trade完了')),false);
    if(['missing-candidate','stale-fence'].includes(config.fault))await host.evaluate(async()=>{const h=__roomUI.debug().remote;h.stopTransport();await h.server.request('POST',h.path('cancel'),{});});
   }else{
    await host.waitForFunction(()=>__roomUI.debug().remote?.closed&&/^(Trade完了|Battleが終了)/.test(document.querySelector('#room-game-status').textContent),null,{timeout:40000});
    result.terminal=await host.locator('#room-game-status').textContent();
    assert.equal(await host.evaluate(()=>__roomUI.debug().remote.finishResult===null),true);
    if(remote)await remote.waitForFunction(()=>__roomUI.debug().remote?.closed&&/^(Trade完了|Battleが終了)/.test(document.querySelector('#room-game-status').textContent),null,{timeout:15000});
   }
  }else{await host.locator('#room-exit').click();await host.locator('#main-screen').waitFor({state:'visible'});}
 }
 assert.deepEqual(errors,[]);assert.ok(!requests.some(r=>r.method==='PUT'));
 if(!config.finish)assert.ok(!requests.some(r=>r.path.endsWith('/host-finish')||r.path.endsWith('/terminal-receipt')));
 if(config.mode==='battle')assert.ok(!requests.some(r=>r.path.endsWith('/host-finish')||r.path.endsWith('/terminal-receipt')));
 result.success=true;result.checkpoint=checkpoint;result.requests=requests;result.errors=errors;fs.writeFileSync(config.output+'/browser.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(error){
 for(const [name,page] of [['host',host],['remote',remote]])if(page){await page.screenshot({path:config.output+'/'+name+'-failed.png'}).catch(()=>{});console.log(name,await page.locator('body').innerText().catch(()=>''));console.log(name+' debug',await page.evaluate(()=>({closed:__roomUI?.debug().remote?.closed,running:__roomUI?.debug().remote?.running,metrics:__roomUI?.debug().remote?.metrics,encoder:__roomUI?.debug().remote?.encoder?.metrics,media:__roomUI?.debug().media?.metrics,config:__roomUI?.debug().remote?.encoder?.config?Array.from(__roomUI.debug().remote.encoder.config):null})).catch(()=>({})));}
 throw error;
}finally{await browser.close();}
