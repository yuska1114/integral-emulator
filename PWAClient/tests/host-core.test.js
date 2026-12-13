// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {HostCore} from '../host-core.js';
import {hostInput,RTC_ORIGIN} from './host-fixture.js';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('RTC is one explicit Host input: frames cannot accelerate it and HALT has no catch-up',async()=>{
  const core=await HostCore.create(),input=hostInput({rtc:true,cgb:true});
  input.saves[1][8192+16]=0x40;
  const start=input.rtcTargetUnix;
  const initial=core.start(input);
  for(let i=0;i<120;i++)core.step(0,0,start);
  assert.deepEqual(core.checkpoint().rtc,initial.rtc);
  core.step(0,0,start+3600);
  const advanced=core.checkpoint();
  assert.equal(advanced.rtc[0][3],initial.rtc[0][3]+1);
  assert.deepEqual(advanced.rtc[1],initial.rtc[1]);
  const final=core.finish(start+3601);
  for(const save of final.candidates)
    assert.equal(Number(new DataView(save.buffer).getBigUint64(save.length-8,true)),start+3601);
});
test('Fixed Host WASM links two cores, routes distinct inputs and emits native finish candidates',async()=>{
  const c=await HostCore.create(),input=hostInput(),owned=[...input.roms,...input.saves];
  const first=c.start(input);assert.equal(first.frame,0);assert.ok(owned.every(a=>a.every(b=>b===0)));
  let audioSignal=[false,false],frame;
  for(let i=0;i<90;i++){frame=c.step(16,32);for(let role=0;role<2;role++)audioSignal[role]||=frame.audio[role].some(v=>v!==0);}
  assert.deepEqual(audioSignal,[true,true]);assert.equal(frame.sampleRate,48000);assert.ok(frame.frameMs>16&&frame.frameMs<18);
  assert.notDeepEqual(frame.screens[0].pixels,frame.screens[1].pixels);
  const finish=c.finish();assert.equal(finish.report.frame,90);assert.equal(finish.report.serialEvents,8);
  assert.deepEqual(finish.candidates.map(a=>a[3]),[0x5a,0xa5]);assert.deepEqual(finish.candidates.map(a=>a[4]),[1,1]);
  assert.notEqual(finish.candidates[0][1],finish.candidates[1][1]);
  assert.deepEqual(finish.candidates.map(sha),finish.report.saveHashes);assert.equal(c.module._room_host_phase(),0);
  const be=Buffer.alloc(8);be.writeBigUInt64BE(90n);
  assert.equal(finish.report.terminalDigest,sha(Buffer.concat([Buffer.from('gb-runtime-fixed-host-terminal-v1').subarray(0,22),be,Buffer.from(finish.report.pairHash,'hex'),...finish.report.saveHashes.map(s=>Buffer.from(s,'hex'))])));
  assert.throws(()=>c.step());assert.throws(()=>c.finish());
});
test('RTC catch-up and halted RTC use the Desktop memory-only SAV rules',async()=>{
  const c=await HostCore.create();let r=c.start(hostInput({rtc:true,cgb:true}));
  assert.deepEqual(r.rtc[0],[1,1,1,1,1,0,0]);c.step();let f=c.finish();
  assert.equal(f.candidates[0].length,8240);assert.equal(Number(new DataView(f.candidates[0].buffer).getBigUint64(8192+40,true)),RTC_ORIGIN+90061);
  r=c.start(hostInput({rtc:true,halted:true,overflow:true}));assert.deepEqual(r.rtc[0],[1,0,0,0,0,1,1]);c.stop();
  const bad=hostInput({rtc:true});bad.saves=bad.saves.map(s=>s.slice(0,8192));assert.throws(()=>c.start(bad),e=>e.code===-11);
  assert.ok(bad.saves.every(s=>s.every(v=>v===0)));assert.equal(c.module._room_host_phase(),0);
  c.start(hostInput());c.step();assert.equal(c.finish().report.frame,1);
});
test('Host SAV never reaches MEMFS; temporary input and core output are wiped on stop/failure',async()=>{
  const c=await HostCore.create(),m=c.module,writes=[],open=m.FS.open;
  m.FS.open=function(path,flags,...args){if(typeof flags==='string'?/[wa+]/.test(flags):(flags&3)!==0)writes.push(path);return open.call(this,path,flags,...args);};
  c.start(hostInput());c.step();const pixel=m._room_host_pixels(0),audio=m._room_host_audio(0);
  assert.ok(m.HEAPU8.subarray(pixel,pixel+160*144*4).some(v=>v!==0));c.stop();
  assert.ok(m.HEAPU8.subarray(pixel,pixel+160*144*4).every(v=>v===0));assert.ok(m.HEAPU8.subarray(audio,audio+4096).every(v=>v===0));
  assert.ok(writes.length>0);assert.ok(writes.every(p=>['/room-host-a.gb','/room-host-b.gb','/room-host-boot.bin'].includes(p)));
  assert.deepEqual(m.FS.readdir('/').filter(p=>p.startsWith('room-host-')),['room-host-boot.bin']);
  const bad=hostInput();bad.rtcTargetUnix=NaN;assert.throws(()=>c.start(bad));assert.ok([...bad.roms,...bad.saves].every(a=>a.every(v=>v===0)));
  assert.equal(m._room_host_phase(),0);
  // Inspect raw C input allocations before free: native rejection must wipe SAV too.
  const buffers=[new Uint8Array(1),new Uint8Array(1),new Uint8Array(8).fill(90),new Uint8Array(8).fill(165)],p=buffers.map(b=>{const p=m._malloc(b.length);m.HEAPU8.set(b,p);return p;});
  try{assert.notEqual(m._room_host_start(p[0],1,p[1],1,p[2],8,p[3],8,1700000000,32,0),0);for(let i=2;i<4;i++)assert.ok(m.HEAPU8.subarray(p[i],p[i]+8).every(v=>v===0));}finally{p.forEach(a=>m._free(a));c.stop();}
});
test('Repeated sessions are deterministic and invalid button/unfinished terminal cannot leave a running core',async()=>{
  const c=await HostCore.create(),runs=[];
  for(let i=0;i<3;i++){c.start(hostInput());for(let f=0;f<20;f++)c.step(f%2?16:0,32);runs.push(c.finish().report);}
  assert.deepEqual(runs[0],runs[1]);assert.deepEqual(runs[1],runs[2]);
  c.start(hostInput());assert.throws(()=>c.finish());assert.equal(c.module._room_host_phase(),0);
  c.start(hostInput());assert.throws(()=>c.step(256,0));assert.equal(c.module._room_host_phase(),0);
});
