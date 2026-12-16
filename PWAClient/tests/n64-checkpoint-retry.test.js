// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {N64Checkpoints} from '../n64-checkpoints.js';
import {N64Emulator} from '../n64-emulator.js';
import {CheckpointStore} from '../n64-checkpoint-store.js';
test('checkpoint storage keys and input sequences stay monotonic after repeated rewinds',()=>{
 const Original=globalThis.Worker;
 globalThis.Worker=class{messages=[];postMessage(m){this.messages.push(m);}terminate(){}};
 try{
  const c=new N64Checkpoints({session:'same-log',metadata:{}}),api={diagnostics:()=>({cpu:{}}),status:()=>({frames:60}),exportState:()=>new Uint8Array(32),save:()=>new Uint8Array(8),mempak:()=>new Uint8Array(8)};
  c.input(0,0,1,50);c.capture(api,600,()=>0);c.busy=false;c.freeze('retry');c.restart();c.input(0,0,0,0);c.capture(api,60,()=>0);c.busy=false;c.freeze('retry');c.restart();c.capture(api,60,()=>0);
  const captures=c.worker.messages.filter(m=>m.type==='capture');assert.deepEqual(captures.map(m=>m.frame),[600,661,722]);assert.deepEqual(captures.map(m=>m.metadata.frame),[600,60,60]);assert.deepEqual(captures.map(m=>m.metadata.generation),[0,1,2]);assert.equal(captures[1].metadata.inputs[0].seq,2);assert.equal(captures[1].metadata.inputs[0].generation,1);assert.equal(captures[2].metadata.held.length,0);assert.equal(c.session,'same-log');
 }finally{globalThis.Worker=Original;}
});
test('missing latest state keeps the current runtime and recording session intact',async()=>{
 const original=CheckpointStore.prototype.list;CheckpointStore.prototype.list=async()=>[];
 const log={id:'same-log',record(){},flush:async()=>{}},cp={session:'same-log',flush:async()=>{},freeze(){throw Error('should not freeze without a checkpoint');}},loaded={rom:new Uint8Array([1]),transfer:[]};
 const e={log,checkpoints:cp,loaded,pause(){},load(){throw Error('must not replace runtime');}};
 try{await assert.rejects(N64Emulator.prototype.restartCheckpoint.call(e),/保存済みステート/);assert.equal(e.log,log);assert.equal(e.checkpoints,cp);assert.equal(e.loaded,loaded);assert.equal(e.retrying,false);}finally{CheckpointStore.prototype.list=original;}
});
test('simultaneous retry request is rejected without touching the active operation',async()=>{
 await assert.rejects(N64Emulator.prototype.restartCheckpoint.call({retrying:true}),/再走中/);
});

test('checkpoint CPU mismatch is rejected before state import or SAV availability',async()=>{
 const oldList=CheckpointStore.prototype.list,oldRead=CheckpointStore.prototype.read;
 const state=await new Response(new Blob([new Uint8Array(32)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
 CheckpointStore.prototype.list=async()=>[{frame:60}];CheckpointStore.prototype.read=async()=>({frame:60,metadata:{frame:60,status:{effectiveCoreOptions:{'mupen64plus-cpucore':'cached_interpreter'}}},files:{'state.gz':state,'save0.sav':new ArrayBuffer(0),'mempak.bin':new ArrayBuffer(131072)}});
 let imported=false;const e={ready:true,slotCount:1,loaded:{rom:new Uint8Array(64),transfer:[]},checkpoints:{session:'same',generation:0,flush:async()=>{},freeze(){}},pause(){},async load(){this.ready=true;this.api={status:()=>({effectiveCoreOptions:{'mupen64plus-cpucore':'pure_interpreter'}}),importState:async()=>{imported=true;}};}};
 try{await assert.rejects(N64Emulator.prototype.restartCheckpoint.call(e),/設定が一致しません/);assert.equal(imported,false);assert.equal(e.ready,false);assert.equal(e.retrying,false);}finally{CheckpointStore.prototype.list=oldList;CheckpointStore.prototype.read=oldRead;}
});

test('failed state import stays unready and cannot expose partial batteries to SAV sync',async()=>{
 const oldList=CheckpointStore.prototype.list,oldRead=CheckpointStore.prototype.read;
 const state=await new Response(new Blob([new Uint8Array(32)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
 CheckpointStore.prototype.list=async()=>[{frame:60}];CheckpointStore.prototype.read=async()=>({frame:60,metadata:{frame:60},files:{'state.gz':state,'save0.sav':new ArrayBuffer(0),'mempak.bin':new ArrayBuffer(131072)}});
 const loaded={rom:new Uint8Array(64),transfer:[]},log={id:'same',sample(){},record(){},flush:async()=>{}},cp={session:'same',generation:0,flush:async()=>{},freeze(){}};
 const e={ready:true,slotCount:1,activeMemoryProfile:'E',loaded,log,checkpoints:cp,pause(){},async load(){this.ready=true;this.api={status:()=>({}),importState:async()=>{throw Error('invalid state');}};}};
 try{await assert.rejects(N64Emulator.prototype.restartCheckpoint.call(e),/invalid state/);assert.equal(e.ready,false);assert.equal(e.log,log);assert.equal(e.loaded,loaded);assert.equal(e.retrying,false);assert.throws(()=>N64Emulator.prototype.save.call(e),/開始されていません/);}finally{CheckpointStore.prototype.list=oldList;CheckpointStore.prototype.read=oldRead;}
});

test('automatic mode ignores ordinary guest TLB faults while capture guards and VI interval remain enforced',()=>{
 const Original=globalThis.Worker;globalThis.Worker=class{messages=[];postMessage(m){this.messages.push(m);}terminate(){}};
 try{
  let allowed=false,reads=0;const api={diagnostics:()=>({cpu:{firstTlbFault:{captured:true}}}),status:()=>({frames:120}),exportState:()=>{reads++;return new Uint8Array(32);},save:()=>new Uint8Array(8),mempak:()=>new Uint8Array(8)};
  const c=new N64Checkpoints({session:'automatic',metadata:{},freezeOnTLB:false,interval:120,limit:20,canCapture:()=>allowed});c.capture(api,120,()=>0);assert.equal(reads,0);allowed=true;c.capture(api,60,()=>0);assert.equal(reads,0);c.capture(api,120,()=>0);assert.equal(reads,1);assert.equal(c.active,true);assert.equal(c.worker.messages.find(m=>m.type==='capture').retentionLimit,20);
  const manual=new N64Checkpoints({session:'manual',metadata:{}});manual.capture(api,60,()=>0);assert.equal(manual.active,false,'legacy diagnostic mode still freezes its first TLB history');assert.equal(reads,1);
 }finally{globalThis.Worker=Original;}
});
