// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
const [pw,browsers,source,out,engine='webkit']=process.argv.slice(2);process.env.PLAYWRIGHT_BROWSERS_PATH=browsers;const playwright=await import(pw);await fs.mkdir(out,{recursive:true});
const server=spawn('python3',[new URL('../tools/replay_n64.py',import.meta.url).pathname,'--port','0'],{stdio:['ignore','pipe','pipe']});let browser;
const url=await new Promise((resolve,reject)=>{let text='';server.stdout.on('data',chunk=>{text+=chunk;const match=text.match(/REPLAY_READY (http:\/\/[^\s]+)/);if(match)resolve(match[1]);});server.on('exit',code=>reject(Error('Replay server exited '+code)));setTimeout(()=>reject(Error('Replay server timeout')),10000).unref();});
const result={success:false,engine};
try{
 const {unpackRepro,inflateState}=await import('../n64-repro.js');
 const parsed=await unpackRepro(new Blob([await fs.readFile(path.join(source,'checkpoint.n64repro'))])),raw=Buffer.from(await inflateState(parsed.files['state.gz']));
 const markerOffset=raw.indexOf(Buffer.from('1BAL'));assert.ok(markerOffset>=0,'CC0 guest RAM marker must be in the captured state');
 const guestFrame=raw.readUInt32LE(markerOffset+4);assert.ok(guestFrame>600,'checkpoint must contain advanced guest state');
 browser=await playwright[engine].launch({headless:true});const page=await browser.newPage({acceptDownloads:true,serviceWorkers:'block'});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
 await page.locator('#bundle').setInputFiles(path.resolve(source,'checkpoint.n64repro'));await page.locator('#roms').setInputFiles(['probe.z64','tp1.gb','tp2.gb','tp3.gb','tp4.gb'].map(n=>path.resolve(source,n)));await page.locator('#load').click();await page.waitForFunction(()=>window.replay||window.replayError,null,{timeout:45000});
 assert.equal(await page.evaluate(()=>window.replayError),undefined,await page.locator('#status').textContent());
 const guestWord=()=>page.evaluate(offset=>{const s=replay.api.exportState();return Array.from(s.subarray(offset,offset+8));},markerOffset);
 assert.deepEqual(await guestWord(),Array.from(raw.subarray(markerOffset,markerOffset+8)),'guest RAM frame counter must restore exactly, not reboot');
 result.guestRestoredFrame=guestFrame;result.restored=await page.evaluate(()=>replay.api.diagnostics());await page.locator('#run').click();await page.waitForTimeout(2500);result.after=await page.evaluate(()=>replay.api.diagnostics());assert.ok(result.after.frames-result.restored.frames>60);assert.ok(result.after.video.counters.drawReturned>result.restored.video.counters.drawReturned);assert.equal(result.after.cpu.state.queueInvalid,0);
 result.guestAfterFrame=Buffer.from(await guestWord()).readUInt32LE(4);assert.ok(result.guestAfterFrame>guestFrame+60,'restored guest execution must continue');
 result.replayedInputs=await page.evaluate(()=>replay.events.filter(e=>e.kind==='replay-input').map(e=>e.input));assert.deepEqual(result.replayedInputs,parsed.manifest.run.inputs||[],'saved input changes must reach the core frame callback');
 const capture=await page.evaluate(async()=>{const blob=await replay.api.screenshot(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let lit=0;for(let i=0;i<data.length;i+=4)if(data[i]+data[i+1]+data[i+2]>32)lit++;bitmap.close();return {width:canvas.width,height:canvas.height,lit};});assert.ok(capture.lit>1000);result.image=capture;
 await page.locator('#pause').click();const download=page.waitForEvent('download');await page.locator('#log').click();await(await download).saveAs(path.join(out,'replay.json'));await page.screenshot({path:path.join(out,'replay.png'),fullPage:true});assert.deepEqual(errors,[]);result.success=true;
}catch(error){result.error=error.stack;process.exitCode=1;}finally{await browser?.close();server.kill();await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({success:result.success,error:result.error,output:out}));}
