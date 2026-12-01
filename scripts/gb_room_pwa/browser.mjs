// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [configFile,playwrightPath]=process.argv.slice(2),config=JSON.parse(fs.readFileSync(configFile));
const playwright=await import(pathToFileURL(playwrightPath));
const engine=playwright[config.browser],browser=await engine.launch({headless:true,...(config.browser==='chromium'?{channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']}:{})});
const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage();let requests=[];const errors=[];
await context.addInitScript(()=>{const send=WebSocket.prototype.send;WebSocket.prototype.send=function(data){if(data instanceof Uint8Array){const text=new TextDecoder().decode(data);if(text.startsWith('N64RUNTIME1 '))globalThis.__roomHello={url:this.url,data:data.slice()};}return send.call(this,data);};});
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{const u=new URL(r.url());if(!u.pathname.startsWith('/pwa/'))requests.push({path:u.pathname,method:r.method()});});page.on('dialog',d=>d.accept());
await context.route('**/room-ui.js',async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('return {enter,active:','return globalThis.__roomUI = {enter,active:')});});
const result={browser:config.browser,mode:config.mode,abort:config.abort,offline:config.offline,crash:config.crash,auth_expired:config.auth_expired};
try{
 await page.goto(config.url+'/pwa/');await page.locator('#username').fill('room_remote');await page.locator('#password').fill(config.password);await page.locator('#login-form button').click();await page.locator('#main-screen').waitFor({state:'visible'});
 await page.locator('#join-room').click();await page.locator('#room-join-screen').waitFor({state:'visible'});await page.locator('#room-code').fill(config.code);await page.locator('#room-join').click();await page.waitForFunction(()=>document.querySelector('#room-members').textContent.includes('room_remote'));
 await page.locator('#room-ready').click();await page.waitForFunction(()=>globalThis.__roomUI?.debug().remote?.running,null,{timeout:30000});
 await page.waitForFunction(()=>__roomUI.debug().media.metrics.drawn>20,null,{timeout:15000});
 await page.evaluate(()=>{const m=__roomUI.debug().media;globalThis.__roomAudioProbe=m.audio.createAnalyser();m.gain.connect(__roomAudioProbe);});
 await page.waitForFunction(()=>{const samples=new Float32Array(__roomAudioProbe.fftSize);__roomAudioProbe.getFloatTimeDomainData(samples);return samples.some(v=>Math.abs(v)>.0001);});
 result.audioSignal=true;
 result.videoRange=await page.locator('#room-display').evaluate(canvas=>{const p=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let lo=765,hi=0;for(let i=0;i<p.length;i+=4){const v=p[i]+p[i+1]+p[i+2];lo=Math.min(lo,v);hi=Math.max(hi,v);}return hi-lo;});
 assert.ok(result.videoRange>64,'actual decoded game pattern must be visible, not only decode callbacks');
 await page.screenshot({path:config.output+'/playing.png'});
 result.replayedTicketRejected=await page.evaluate(()=>new Promise(resolve=>{const copy=new WebSocket(__roomHello.url);copy.onopen=()=>copy.send(__roomHello.data);copy.onclose=event=>resolve(event.code===1008);copy.onerror=()=>{};setTimeout(()=>{copy.close();resolve(false);},5000);}));
 assert.equal(result.replayedTicketRejected,true);assert.equal(await page.evaluate(()=>__roomUI.debug().remote.running),true);
 assert.equal(await page.locator('#room-touch-controls [data-key="8"]').isVisible(),false);
 assert.equal(await page.locator('#room-touch-controls [data-key="9"]').isVisible(),false);
 await page.keyboard.down('KeyX');await page.waitForTimeout(150);await page.keyboard.up('KeyX');
 await page.waitForFunction(()=>__roomUI.debug().remote.metrics.appliedFrame!=='0',null,{timeout:5000});
 result.before=await page.evaluate(()=>({media:{...__roomUI.debug().media.metrics},control:{...__roomUI.debug().remote.metrics}}));
 if(config.auth_expired){
  await page.evaluate(async()=>{const s=JSON.parse(sessionStorage.getItem('integral-pwa-session'));await fetch(s.baseURL+'/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:'{}'});});
  await page.locator('#login-screen').waitFor({state:'visible',timeout:15000});result.authReturnedToLogin=true;
  await new Promise(resolve=>setTimeout(resolve,27000));
 }else if(config.crash){
  const cdp=await context.newCDPSession(page),crashed=new Promise(resolve=>page.once('crash',resolve));void cdp.send('Page.crash').catch(()=>{});await Promise.race([crashed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('renderer crash timeout')),5000))]);result.rendererCrashed=true;
  await new Promise(resolve=>setTimeout(resolve,29000));
 }else if(config.abort){
  await page.locator('#room-menu-open').click();await page.locator('#room-exit').click();await page.locator('#main-screen').waitFor({state:'visible'});
 }else{
  const before=await page.evaluate(()=>__roomUI.debug().media.metrics.drawn);
  if(config.offline){await context.setOffline(true);await new Promise(resolve=>setTimeout(resolve,1200));await context.setOffline(false);}else await page.evaluate(()=>__roomUI.debug().remote.ws.close());
  await page.waitForFunction(()=>__roomUI.debug().remote.running,null,{timeout:15000});
  await page.waitForFunction(n=>__roomUI.debug().media.metrics.drawn>n+10,before,{timeout:15000});
  result.reconnected=true;
  const manualBefore=await page.evaluate(()=>__roomUI.debug().media.metrics.drawn);
  await page.locator('#room-menu-open').click();await page.locator('#room-reconnect').click();
  await page.waitForFunction(()=>__roomUI.debug().remote.running&&!document.querySelector('#room-game-menu').open,null,{timeout:15000});
  await page.waitForFunction(n=>__roomUI.debug().media.metrics.drawn>n+5,manualBefore,{timeout:15000});
  result.manualReconnect=true;
  await page.waitForFunction(()=>/Trade完了|Battleが終了/.test(document.querySelector('#room-game-status').textContent),null,{timeout:config.frames/50*1000+15000});
  result.terminal=await page.locator('#room-game-status').textContent();
 }
 if(!config.crash)result.after=await page.evaluate(()=>({media:{...__roomUI.debug().media.metrics},control:__roomUI.debug().remote?{...__roomUI.debug().remote.metrics}:null}));
 assert.deepEqual(errors,[]);assert.equal(requests.some(r=>r.method==='PUT'&&r.path.startsWith('/saves/')),false);assert.equal(requests.some(r=>r.path.endsWith('/runtime-snapshots')),false);
 if(config.mode==='battle'&&!config.abort&&!config.crash&&!config.auth_expired){
  await page.locator('#room-exit').click();await page.locator('#main-screen').waitFor({state:'visible'});
  // Phase 2 supports PWA Host rooms. Only N64 remains unsupported here.
  for(const fixture of [{room_type:'n64',room_number:65,creator:false}]){
   await page.route('**/room-matching/current',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({room:{...fixture,users:[]}})}));
   const start=requests.length;await page.locator('#join-room').click();await page.locator('#room-join-screen').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#room-join-status').classList.contains('error'));
   assert.equal(requests.slice(start).some(r=>r.method==='POST'&&(r.path.endsWith('/state')||r.path.endsWith('/start')||r.path.endsWith('/heartbeat'))),false,'unsupported ROOM must remain read-only');
   await page.locator('#room-join-back').click();await page.unroute('**/room-matching/current');
  }
  result.roomIsolation=true;
 }
 result.requests=requests;result.success=true;console.log(JSON.stringify(result));
 if(!config.crash)await page.screenshot({path:config.output+'/browser.png'});
}catch(e){result.error=e.stack;result.status=await page.locator('#room-status').textContent().catch(()=>null);result.gameStatus=await page.locator('#room-game-status').textContent().catch(()=>null);result.pageErrors=errors;result.debug=await page.evaluate(()=>{const d=globalThis.__roomUI?.debug(),m=d?.media;return {hidden:document.hidden,media:m?.metrics,decoder:m?.decoder?.state,queue:m?.decoder?.decodeQueueSize,anchor:m?.anchor,paint:m?.paint,latest:!!m?.latest};}).catch(()=>null);await page.screenshot({path:config.output+'/failure.png'}).catch(()=>{});console.error(JSON.stringify(result));process.exitCode=1;
}finally{fs.writeFileSync(config.output+'/browser.json',JSON.stringify(result,null,2));await browser.close();}
