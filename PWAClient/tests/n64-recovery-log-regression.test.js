// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {N64Recovery} from '../n64-recovery.js';import {N64Checkpoints} from '../n64-checkpoints.js';
const {points}=JSON.parse(fs.readFileSync(new URL('./fixtures/n64-recovery-6de02f36.json',import.meta.url)));
function harness(initial){
 let now=0,probe=initial;const events=[],jobs=[];
 const e={ready:true,running:true,loaded:{},log:{record:(kind,detail)=>events.push({kind,detail})},pause(){this.running=false;},api:{progress:()=>probe}};
 const r=new N64Recovery(e,{timer:false,config:{pollMS:5000},now:()=>now,visible:()=>true,queue:fn=>{jobs.push(fn);return Promise.resolve();}});e.recovery=r;r.start(true);
 return {e,r,events,jobs,set:(p,ms)=>{probe=p;now=ms;}};
}
test('6de02f36: advancing VI/swap with frozen game task supply is detected and cannot overwrite healthy history',()=>{
 const originalWorker=globalThis.Worker;globalThis.Worker=class{messages=[];postMessage(m){this.messages.push(m);}terminate(){}};
 try{
  const normal=points.find(p=>p.seq===1229),bad=points.find(p=>p.seq===1244),later=points.find(p=>p.seq===1271),f=harness(normal);f.r.tick();
  const cp=new N64Checkpoints({session:'regression',metadata:{},freezeOnTLB:false,canCapture:api=>f.r.canCapture(api.progress())});f.e.checkpoints=cp;
  const api={progress:()=>normal,status:()=>({frames:21660}),exportState:()=>new Uint8Array(32),save:()=>new Uint8Array(8),mempak:()=>new Uint8Array(8)};
  cp.capture(api,21660,()=>0);cp.busy=false;
  f.set(bad,1000);api.progress=()=>bad;cp.capture(api,21780,()=>0);assert.equal(f.r.holdsSAV,true,'protect before the 1-second watchdog or another checkpoint');
  f.set(points.find(p=>p.seq===1257),6000);f.r.tick();f.set(later,11000);f.r.tick();
  assert.equal(f.r.phase,'recovering');assert.equal(f.jobs.length,1);assert.ok(f.events.some(e=>e.kind==='recovery:detected'&&e.detail.kind==='guest-graphics-stalled'));
  for(let frame=22080;frame<=22620;frame+=60)cp.capture(api,frame,()=>0);
  assert.deepEqual(cp.worker.messages.filter(m=>m.type==='capture').map(m=>m.frame),[21660],'none of the ten known post-failure states may replace the healthy state');
 }finally{globalThis.Worker=originalWorker;}
});
test('6de02f36: the old false stable event is impossible while new game graphics remain zero',()=>{
 const restored=points.filter(p=>p.generation===1),f=harness(restored[0]);f.r.manualBegin();f.r.manualRestored({checkpoint:22620});
 restored.forEach((p,i)=>{f.set(p,i*5000);f.r.tick();});
 assert.equal(f.r.holdsSAV,true);assert.equal(f.r.stable,0);assert.equal(f.events.some(e=>e.kind==='recovery:stable'),false);assert.equal(f.r.phase,'recovering');
});
