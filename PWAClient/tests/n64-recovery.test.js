// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {N64Recovery,recoveryConfig,RECOVERY_DEFAULTS} from '../n64-recovery.js';
import {N64Emulator} from '../n64-emulator.js';
function fixture({count=10,config={},fail=0,prepare=async()=>{}}={}){
 let now=0,visible=true,frames=0,gfx=0,present=0,tlb=0;const events=[],restores=[],notices=[];
 const e={loaded:{},ready:true,running:true,faulted:false,log:{id:'one-log',record:(kind,detail)=>events.push({kind,detail})},checkpoints:{active:true,async flush(){},freeze(){this.active=false;},resumeRecording(){this.active=true;}},pause(){this.running=false;},api:{diagnostics:()=>({frames,cpu:{available:true,enabled:true,tlbExceptions:tlb,viTicks:frames},video:{enabled:true,counters:{gfxTasks:gfx,dlistDispatch:gfx,rdpDispatch:0,glideDlistReturned:gfx,glideRdpReturned:0,swapReturned:present,frontendNewFrames:present}}})},async checkpointList(){return Array.from({length:count},(_,i)=>({frame:(count-i)*60,metadata:{frame:(count-i)*60}}));},async restartCheckpoint(options){restores.push(options.frameKey);if(restores.length<=fail)throw Error('invalid state');this.faulted=false;this.ready=true;}};
 const r=new N64Recovery(e,{timer:false,now:()=>now,visible:()=>visible,config,prepare,restored:()=>{e.running=true;},changed:n=>notices.push(n)});e.recovery=r;
 return {e,r,events,restores,notices,setVisible:v=>{visible=v;},advance:(ms=1000,{progress=true,graphics=true,presentation=true,tlbFault=false}={})=>{now+=ms;if(tlbFault)tlb++;if(progress)frames++;if(graphics)gfx++;if(presentation)present++;r.tick();}};
}
async function fault(f){assert.equal(f.r.fault(new Error('controlled fault')),true);await f.r.task;}
test('default settings preserve 60 VI / ten generations and validate configurable limits',()=>{
 assert.equal(RECOVERY_DEFAULTS.checkpointIntervalVI,60);assert.equal(RECOVERY_DEFAULTS.checkpointLimit,10);assert.equal(RECOVERY_DEFAULTS.stableMS,30000);
 assert.equal(recoveryConfig({checkpointIntervalVI:120,checkpointLimit:20}).checkpointLimit,20);
 for(const c of [{checkpointIntervalVI:1},{pollMS:0},{maxConsecutive:11},{stableMS:NaN}])assert.throws(()=>recoveryConfig(c));
});
test('OFF has no automatic recovery and creates no capture requirement',()=>{const f=fixture();f.r.start(false);assert.equal(f.r.fault(Error('fault')),false);f.advance();assert.equal(f.r.holdsSAV,false);assert.deepEqual(f.restores,[]);});
test('repeat faults roll back through distinct pinned states without creating another log',async()=>{
 const f=fixture();f.r.start(true);await fault(f);assert.equal(f.r.phase,'probation');assert.equal(f.r.holdsSAV,true);assert.equal(f.e.checkpoints.active,false);await fault(f);await fault(f);assert.deepEqual(f.restores,[600,540,480]);await fault(f);assert.equal(f.r.phase,'stopped');assert.equal(f.r.holdsSAV,true);assert.equal(f.e.running,false);assert.equal(f.e.log.id,'one-log');assert.equal(f.events.filter(e=>e.kind==='recovery:attempt').length,3);
});
test('stability counts only observed running time and resumes captures and SAV after 30 seconds',async()=>{
 const f=fixture();f.r.start(true);await fault(f);f.advance();for(let i=0;i<29;i++)f.advance();assert.equal(f.r.holdsSAV,true);f.advance();assert.equal(f.r.phase,'normal');assert.equal(f.r.holdsSAV,false);assert.equal(f.e.checkpoints.active,true);assert.equal(f.r.total,1);
});
test('pause, background, and long scheduling gaps neither trigger recovery nor count as stability',async()=>{
 const f=fixture();f.r.start(true);await fault(f);f.advance();f.e.running=false;for(let i=0;i<40;i++)f.advance(1000,{progress:false});assert.equal(f.r.stable,0);f.e.running=true;f.setVisible(false);for(let i=0;i<40;i++)f.advance(1000,{progress:false});f.setVisible(true);f.advance();f.advance(60000);assert.equal(f.r.stable,0);assert.equal(f.restores.length,1);
});
test('total session limit survives successful stabilization',async()=>{
 const f=fixture({config:{maxSession:2,stableMS:1000}});f.r.start(true);for(let i=0;i<2;i++){await fault(f);f.advance();f.advance();assert.equal(f.r.phase,'normal');}await fault(f);assert.deepEqual(f.restores,[600,600]);assert.equal(f.r.phase,'stopped');
});
test('failed state imports try older candidates and stop at the configured bound',async()=>{
 const f=fixture({fail:20});f.r.start(true);await fault(f);assert.deepEqual(f.restores,[600,540,480]);assert.equal(f.r.phase,'stopped');assert.equal(f.r.holdsSAV,true);
});
test('no snapshots or failed authorization stop without rebooting or creating a lease',async()=>{
 for(const options of [{count:0},{prepare:async()=>{throw Error('lease expired');}}]){const f=fixture(options);f.r.start(true);await fault(f);assert.equal(f.r.phase,'stopped');assert.deepEqual(f.restores,[]);assert.equal(f.r.holdsSAV,true);}
});
test('only frame stalls or supplied graphics without presentation trigger rollback',async()=>{
 const f=fixture();f.r.start(true);f.advance();for(let i=0;i<10;i++)f.advance(1000,{progress:false,graphics:false,presentation:false});await f.r.task;assert.equal(f.restores.length,1);
 const g=fixture();g.r.start(true);g.advance();for(let i=0;i<10;i++)g.advance(1000,{presentation:false});await g.r.task;assert.equal(g.restores.length,1);
 const idle=fixture();idle.r.start(true);idle.advance();idle.advance();for(let i=0;i<20;i++)idle.advance(1000,{graphics:false,presentation:false});assert.deepEqual(idle.restores,[]);assert.equal(idle.events.filter(e=>e.kind==='recovery:graphics-idle').length,1);
});
test('duplicate faults are coalesced and a late result cannot resume a stopped session',async()=>{
 let release;const waiting=new Promise(resolve=>{release=resolve;}),f=fixture({prepare:()=>waiting});f.r.start(true);f.r.fault(Error('fault'));f.r.fault(Error('duplicate'));await Promise.resolve();f.r.halt('lease lost');release();await f.r.task;assert.equal(f.r.phase,'stopped');assert.equal(f.e.running,false);assert.deepEqual(f.restores,[]);
});
test('manual recovery keeps quarantine and does not reset the session retry budget',()=>{
 const f=fixture();f.r.start(true);f.r.total=10;f.r.phase='stopped';f.r.manualBegin();f.r.manualRestored();assert.equal(f.r.phase,'probation');assert.equal(f.r.holdsSAV,true);assert.equal(f.r.total,10);
});
test('all public SAV reads reject faulted or probationary runtimes',()=>{
 for(const flags of [{faulted:true},{recovery:{holdsSAV:true}}])assert.throws(()=>N64Emulator.prototype.save.call({ready:true,api:{save:()=>{throw Error('must not be called');}},...flags}),/復旧/);
});


test('a guest TLB anomaly protects history immediately but resumed game graphics clear the suspicion',()=>{
 const f=fixture();f.r.start(true);f.advance();assert.equal(f.r.canCapture(f.e.api.diagnostics()),true);
 f.advance(1000,{graphics:false,tlbFault:true});assert.equal(f.r.holdsSAV,true);assert.equal(f.r.canCapture(f.e.api.diagnostics()),false);assert.equal(f.restores.length,0);
 f.advance();assert.equal(f.r.holdsSAV,false);assert.equal(f.r.canCapture(f.e.api.diagnostics()),true);assert.equal(f.restores.length,0,'a TLB exception by itself is not a reboot trigger');
});
test('frames and swaps without post-restore game work cannot release SAV quarantine and roll back older states',async()=>{
 const f=fixture();f.r.start(true);await fault(f);
 for(let trial=0;trial<3;trial++){
  for(let i=0;i<11;i++)f.advance(1000,{graphics:false});await f.r.task;
 }
 assert.equal(f.r.phase,'stopped');assert.equal(f.r.holdsSAV,true);assert.deepEqual(f.restores,[600,540,480]);assert.equal(f.events.some(e=>e.kind==='recovery:stable'),false);assert.equal(f.e.checkpoints.active,false);
});
test('manual no-picture recovery skips the already attempted newest state',async()=>{
 const f=fixture();f.r.start(true);f.r.manualBegin();f.r.manualRestored({checkpoint:600});
 for(let i=0;i<11;i++)f.advance(1000,{graphics:false});await f.r.task;
 assert.deepEqual(f.restores,[540]);assert.equal(f.r.holdsSAV,true);assert.equal(f.events.some(e=>e.kind==='recovery:stable'),false);
});
test('pre-restore warmup graphics do not prove resumed rendering, and supply alone is insufficient',async()=>{
 const f=fixture();f.r.start(true);f.advance();f.advance();f.r.manualBegin();f.r.manualRestored({checkpoint:600});
 for(let i=0;i<10;i++)f.advance(1000,{graphics:false});assert.equal(f.r.stable,0);assert.equal(f.r.verification.verified,false);
});

test('repeated guest exceptions cannot postpone a graphics-supply failure forever',async()=>{
 const f=fixture();f.r.start(true);f.advance();for(let i=0;i<10;i++)f.advance(1000,{graphics:false,tlbFault:true});await f.r.task;assert.equal(f.restores.length,1);assert.ok(f.events.some(e=>e.kind==='recovery:detected'&&e.detail.kind==='guest-graphics-stalled'));
});

test('missing render probes and invalid progress never prove a healthy capture or recovery',async()=>{
 const f=fixture();f.r.start(true);f.advance();const d=f.e.api.diagnostics();assert.equal(f.r.canCapture({...d,sampleError:{message:'probe failed'}}),false);assert.equal(f.r.canCapture({...d,webgl:{lost:true}}),false);
 f.e.api.diagnostics=()=>({frames:1,video:{enabled:false}});f.r.tick();await f.r.task;assert.equal(f.r.holdsSAV,true);assert.ok(f.events.some(e=>e.kind==='recovery:detected'&&e.detail.kind==='graphics-probe-unavailable'));
});
