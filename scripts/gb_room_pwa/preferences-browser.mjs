// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const [configPath,pwPath]=process.argv.slice(2),config=JSON.parse(fs.readFileSync(configPath)),pw=await import(pathToFileURL(pwPath));
const browser=await pw[config.browser].launch({headless:true,...(config.browser==='chromium'?{channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']}:{})});
const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));
await context.route('**/app.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+'\nglobalThis.__prefsDebug=()=>({settings,scope,run,screen});\n'});});
const result={browser:config.browser,version:config.version,success:false};
async function login(name){await page.locator('#username').fill(name);await page.locator('#password').fill(config.password);await page.locator('#login-form button').click();await page.locator('#main-screen').waitFor({state:'visible'});}
async function openGB(){await page.locator('#main-screen [data-screen="play"]').click();await page.locator('#play-screen [data-screen="gb"]').click();await page.locator('#gb-screen').waitFor({state:'visible'});}
async function storedPreference(){return page.evaluate(async()=>{const {Storage}=await import('./storage.js');const s=await new Storage().open();try{return (await s.get('settings',__prefsDebug().scope))?.value.lastGBLaunch;}finally{s.db.close();}});}
async function playAndExit(count){
 await page.locator('#start-game').click();await page.locator('#game-screen').waitFor({state:'visible'});await page.waitForFunction(n=>__prefsDebug().settings.lastGBLaunch?.count===n,count);
 await page.waitForFunction(()=>{const c=document.querySelector('#display'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return p.some((v,i)=>i%4!==3&&v>32);});
 await page.waitForFunction(()=>!document.querySelector('#start-game').disabled);
 await page.locator('#open-game-menu').click();await page.locator('#stop-game').click();await page.locator('#gb-screen').waitFor({state:'visible'});
}
try{
 await page.goto(config.url);await login('prefs_alice');
 await page.locator('#main-screen [data-screen="settings"]').click();await page.locator('#settings-screen').waitFor({state:'visible'});
 assert.equal(await page.locator('#settings-screen #change-password').count(),0);assert.equal(await page.locator('#password-form').count(),1,'required password-change flow stays available');
 assert.equal(await page.locator('#pwa-version').textContent(),config.version);
 const position=await page.evaluate(()=>{const b=document.querySelector('#update-app').getBoundingClientRect(),v=document.querySelector('#pwa-version').getBoundingClientRect();return {right:v.left>=b.right,sameRow:Math.abs((b.top+b.height/2)-(v.top+v.height/2))<2};});assert.deepEqual(position,{right:true,sameRow:true});
 await page.screenshot({path:config.output+'/settings.png',fullPage:true});await page.locator('#settings-screen [data-screen="main"]').click();
 await openGB();assert.equal(await page.locator('#game-slot').inputValue(),'3');
 for(const [slot,file] of [['3','game0.gb'],['6','game1.gb']]){
  await page.locator('#game-slot').selectOption(slot);await page.locator('#attach-rom').click();await page.locator('#rom-file').setInputFiles(config.output+'/'+file);await page.waitForFunction(()=>!document.querySelector('#start-game').disabled);
 }
 await playAndExit(1);assert.equal((await storedPreference()).roms[0].slot,6);
 await page.reload();await page.locator('#main-screen').waitFor({state:'visible'});await openGB();assert.equal(await page.locator('#game-slot').inputValue(),'6');result.singleSlotRestored=true;
 await page.locator('#game-slot').selectOption('3');await page.locator('#gb-screen [data-screen="play"]').click();await page.locator('[data-screen="gb"]').click();await page.locator('#gb-screen').waitFor({state:'visible'});assert.equal(await page.locator('#game-slot').inputValue(),'6','unlaunched edits do not replace the last launched ROM');
 await page.locator('#slot-count').selectOption('2');await page.locator('#game-slot2').selectOption('3');await playAndExit(2);
 await page.reload();await page.locator('#main-screen').waitFor({state:'visible'});await openGB();assert.equal(await page.locator('#slot-count').inputValue(),'2');assert.equal(await page.locator('#game-slot').inputValue(),'6');assert.equal(await page.locator('#game-slot2').inputValue(),'3');result.twoSlotRestored=true;
 await page.screenshot({path:config.output+'/gb-preset.png',fullPage:true});
 await page.locator('#gb-screen [data-screen="play"]').click();await page.locator('#play-screen [data-screen="main"]').click();await page.locator('#logout').click();await page.locator('#login-screen').waitFor({state:'visible'});await login('prefs_bob');await openGB();
 assert.equal(await page.locator('#slot-count').inputValue(),'1');assert.equal(await page.locator('#game-slot').inputValue(),'2');assert.equal(await storedPreference(),undefined);result.accountIsolated=true;
 assert.deepEqual(errors,[]);result.success=true;result.errors=errors;console.log(JSON.stringify(result));
}catch(error){result.error=error.stack;result.status=await page.locator('#status').textContent().catch(()=>null);await page.screenshot({path:config.output+'/failure.png',fullPage:true}).catch(()=>{});console.error(JSON.stringify(result));process.exitCode=1;}
finally{fs.writeFileSync(config.output+'/browser.json',JSON.stringify(result,null,2)+'\n');await browser.close();}
