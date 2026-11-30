// SPDX-License-Identifier: GPL-3.0-or-later
// Secure-context local browser probe for future Phase 2; no PWA Host is enabled.
import fs from 'node:fs';import {pathToFileURL} from 'node:url';
const [modulePath,out]=process.argv.slice(2),pw=await import(pathToFileURL(modulePath)),results=[];
for(const name of ['chromium','webkit']){
 const browser=await pw[name].launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});
 try{
  const page=await browser.newPage();await page.route('https://room-probe.invalid/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><canvas width="160" height="144"></canvas>'}));await page.goto('https://room-probe.invalid/');
  results.push(await page.evaluate(async name=>{
   const r={browser:name,userAgent:navigator.userAgent,secureContext:isSecureContext,decoder:typeof VideoDecoder!=='undefined',encoder:typeof VideoEncoder!=='undefined'};
   if(!r.encoder)return r;
   const config={codec:'avc1.42E01E',width:160,height:144,framerate:30,bitrate:600000,latencyMode:'realtime',avc:{format:'avc'}};
   let encoder;try{
    r.encodeSupported=(await VideoEncoder.isConfigSupported(config)).supported;
    if(!r.encodeSupported)return r;r.chunks=0;r.bytes=0;
    encoder=new VideoEncoder({output:(chunk,meta)=>{r.chunks++;r.bytes+=chunk.byteLength;if(meta.decoderConfig?.description)r.descriptionBytes=meta.decoderConfig.description.byteLength;},error:e=>{r.error=e.message;}});encoder.configure(config);
    const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
    for(let i=0;i<5;i++){ctx.fillStyle=i%2?'#dd2200':'#0033ee';ctx.fillRect(0,0,160,144);const frame=new VideoFrame(canvas,{timestamp:i*33333});encoder.encode(frame,{keyFrame:i===0});frame.close();}
    await Promise.race([encoder.flush(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('encode flush timeout')),5000))]);
    r.success=r.chunks>0&&!r.error;
   }catch(e){r.error=e.message;}finally{encoder?.close();}return r;
  },name));
 }finally{await browser.close();}
}
fs.writeFileSync(out,JSON.stringify(results,null,2));console.log(JSON.stringify(results));
