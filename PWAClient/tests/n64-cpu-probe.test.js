// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {CPU_EVENTS,CPU_STATE,CPU_RECORD,readCpuProbe,readCpuHealth,readFirstTlbFault,CpuHistoryTracker} from '../n64-cpu-probe.js';
import {diagnosticValue} from '../n64-log-data.js';
const words=14+18+40+160*16;
function fixture(){
 const HEAPU8=new Uint8Array(words*4+32),data=new DataView(HEAPU8.buffer),set=(i,n)=>data.setUint32(32+i*4,n,true);
 [1,words,1,100,0,0,0,16,64,64,32,18,40,14].forEach((n,i)=>set(i,n));
 set(14+18,1);set(14+18+CPU_STATE.indexOf('cycleCount'),0xfffffff0);
 const module={HEAPU8,_integral_n64_cpu_probe_abi:()=>1,_integral_n64_cpu_probe_ptr:()=>32};return {module,set};
}
test('reads CPU register layout with signed cycle count and bounded, separately retained histories',()=>{
 const {module,set}=fixture();set(4,66);const base=14+18+40;
 for(let j=0;j<64;j++){set(base+j*16,j+1);set(base+j*16+1,CPU_EVENTS.indexOf('gfxReturn'));}
 const out=readCpuProbe(module);assert.equal(out.available,true);assert.equal(out.state.cycleCount,-16);assert.equal(out.history.graphics.events.length,64);
 assert.equal(out.history.graphics.events[0].seq,3);assert.equal(out.history.graphics.events.at(-1).seq,2);assert.equal(out.history.irq.events.length,0);
 assert.equal(out.guestRAMDumpIncluded,false);assert.equal(out.history.graphics.events[0].kind,'gfxReturn');
});
test('invalid CPU ABI, pointers and layout are diagnostic failures rather than unchecked reads',()=>{
 assert.equal(readCpuProbe({}).available,false);
 for(const pointer of [0,1,-4,2**32]){const {module}=fixture();module._integral_n64_cpu_probe_ptr=()=>pointer;assert.equal(readCpuProbe(module).available,false);}
 const {module,set}=fixture();set(8,1024);assert.equal(readCpuProbe(module).available,false);
});
const ring=(written,seq)=>({written,capacity:64,events:seq.map(seq=>({seq,kind:'gfxReturn',pc:0x80001000}))});
test('delta exports omit repeated history while a manual marker restores the retained pre-stop tail',()=>{
 const tracker=new CpuHistoryTracker(),a={available:true,enabled:true,history:{graphics:ring(2,[1,2]),irq:ring(1,[3]),samples:ring(1,[4])}};
 assert.equal(tracker.update(a).history.graphics.events.length,2);
 const b={...a,history:{...a.history,irq:ring(3,[3,5,6])}};
 const normal=tracker.update(b);assert.equal(normal.history.graphics.events.length,0);assert.deepEqual(normal.history.irq.events.map(e=>e.seq),[5,6]);
 assert.deepEqual(tracker.update(b,{fullHistory:true}).history.graphics.events.map(e=>e.seq),[1,2]);
});
test('ring overwrites and 32-bit counter wrap are explicit in interval history',()=>{
 const t=new CpuHistoryTracker();t.update({available:true,history:{irq:ring(0xfffffffe,[1])}});
 const out=t.update({available:true,history:{irq:ring(2,[2,3,4,5])}});assert.equal(out.history.irq.events.length,4);assert.equal(out.history.irq.overwrittenSinceLast,0);
 const large=t.update({available:true,history:{irq:ring(200,[100,101])}});assert.equal(large.history.irq.overwrittenSinceLast,134);
});
test('saved snapshot sanitization preserves CPU history records and all 40 state fields',()=>{
 const {module,set}=fixture();set(4,1);const base=14+18+40;set(base,42);set(base+1,CPU_EVENTS.indexOf('dpCleared'));set(base+5,0x80012340);
 const raw={cpu:new CpuHistoryTracker().update(readCpuProbe(module),{fullHistory:true})};const saved=diagnosticValue(raw);
 assert.equal(saved.cpu.history.graphics.events[0].kind,'dpCleared');assert.equal(saved.cpu.history.graphics.events[0].pc,0x80012340);assert.equal(Object.keys(saved.cpu.state).length,40);
 assert.equal(CPU_RECORD.length,16);
});
function faultFixture(){
 const HEAPU8=new Uint8Array(210*4+32),data=new DataView(HEAPU8.buffer),set=(i,n)=>data.setUint32(32+i*4,n,true);
 [1,210,1,1,1,0,0,4994,10921,162558,1,9].forEach((n,i)=>set(i,n));
 set(12+CPU_STATE.indexOf('pc'),0x80012344);set(52+CPU_STATE.indexOf('epc'),0x80012340);set(92+10*2,0x12345678);
 set(156,0x80012340);set(157,1);set(158,0x8c0a0000);
 return {module:{HEAPU8,_integral_n64_first_tlb_abi:()=>1,_integral_n64_first_tlb_ptr:()=>32},set};
}
test('pinned first fault exposes incoming and adjusted contexts, 64-bit GPR halves and bounded instruction windows',()=>{
 const {module}=faultFixture(),out=readFirstTlbFault(module);assert.equal(out.ordinal,1);assert.equal(out.access,'read');assert.equal(out.address,0);assert.equal(out.incoming.pc,0x80012344);assert.equal(out.vectorEntry.epc,0x80012340);assert.equal(out.gpr[10].lo,0x12345678);assert.equal(out.gpr.length,32);assert.equal(out.instructionWindows[0].words[0].word,0x8c0a0000);assert.equal(out.instructionWindows[0].words[1].word,null);
});
test('first fault reader rejects invalid pointers/layout and distinguishes an unclaimed slot',()=>{
 assert.equal(readFirstTlbFault({}).available,false);
 for(const p of [0,1,-4,2**32]){const {module}=faultFixture();module._integral_n64_first_tlb_ptr=()=>p;assert.equal(readFirstTlbFault(module).available,false);}
 const {module,set}=faultFixture();set(3,0);set(2,0);assert.equal(readFirstTlbFault(module).captured,false);set(1,209);assert.equal(readFirstTlbFault(module).available,false);
});
test('fault instruction words and all registers survive the actual snapshot sanitization depth',()=>{
 const {module}=faultFixture(),fault=readFirstTlbFault(module),snapshot=diagnosticValue({cpu:{firstTlbFault:fault}});
 assert.equal(snapshot.cpu.firstTlbFault.instructionWindows[0].words[0].word,0x8c0a0000);assert.equal(snapshot.cpu.firstTlbFault.gpr.length,32);assert.equal(snapshot.cpu.firstTlbFault.incoming.pc,0x80012344);
});

test('recovery health reads counters without copying histories or guest instruction windows',()=>{
 const {module,set}=fixture();set(14+CPU_EVENTS.indexOf('tlbException'),1);set(14+CPU_EVENTS.indexOf('viTicks'),21712);set(14+18+CPU_STATE.indexOf('pc'),0x80036404);
 const d=readCpuHealth(module);assert.equal(d.available,true);assert.equal(d.enabled,true);assert.equal(d.tlbExceptions,1);assert.equal(d.viTicks,21712);assert.equal(d.pc,0x80036404);assert.equal('history' in d,false);assert.equal('firstTlbFault' in d,false);
 for(const pointer of [0,1,-4,2**32])assert.equal(readCpuHealth({...module,_integral_n64_cpu_probe_ptr:()=>pointer}).available,false);
 set(13,15);assert.equal(readCpuHealth(module).available,false);
});
