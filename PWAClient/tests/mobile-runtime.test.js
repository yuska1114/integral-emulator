// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';import assert from 'node:assert/strict';
import {MobileEmulator} from '../mobile-emulator.js';import {validateMobileContract} from '../mobile-session.js';import {mobileProbeROM,mobileContract} from './mobile-fixture.js';
globalThis.ResizeObserver=class {observe(){}};
function core(){const e=new MobileEmulator({getContext:()=>({clearRect(){}}),parentElement:{classList:{toggle(){}}}},()=>0,()=>{});e.clock=()=>1800000000000000;e.fitDisplay=()=>{};return e;}
test('Mobile WASM executes serial adapter, virtual DNS and stateful HTTP, audio and battery; reset/restart clean up',async()=>{
  const emulator=core();await emulator.initialize();const raw=await mobileContract(),contract=await validateMobileContract(raw,raw);
  emulator.options={sgbEnabled:false,irOffDelayTicks:64};emulator.loadMobile(mobileProbeROM(),new Uint8Array(8192).fill(255),contract);
  assert.equal(emulator.module._integral_ir_off_delay(0),64);
  for(let i=0;i<2000;i++)emulator.step(0);
  const stats=emulator.stats();console.log('MOBILE_PROBE',stats);
  assert.equal(stats.errors,0);assert.ok(stats.serialBytes>1000);assert.equal(stats.dnsRequests,1);assert.equal(stats.httpRequests,2);assert.equal(stats.matchedResponses,2);
  const save=emulator.save();assert.equal(save[0x10],0x6d);assert.ok(new TextDecoder().decode(save).includes('NINTENDO'));assert.ok(new TextDecoder().decode(save).includes('200 OK'));assert.ok(new TextDecoder().decode(save).includes('42'));
  assert.ok(emulator.module._integral_sample_count()>700);emulator.reset();assert.equal(emulator.save()[0x10],0x6d);
  emulator.close();assert.throws(()=>emulator.module.FS.stat('/mobile'));assert.equal(emulator.ready,false);
  const next=await mobileContract();emulator.loadMobile(mobileProbeROM(),save,await validateMobileContract(next,next));for(let i=0;i<20;i++)emulator.step(0);assert.equal(emulator.stats().errors,0);emulator.close();
});
test('native manifest verification also rejects altered artifact bytes and frees memory files',async()=>{
  const emulator=core();await emulator.initialize();const raw=await mobileContract(),c=await validateMobileContract(raw,raw);c.artifacts[0].bytes[0]^=1;
  assert.throws(()=>emulator.loadMobile(mobileProbeROM(),new Uint8Array(8192),c),/配信契約/);assert.equal(emulator.ready,false);assert.throws(()=>emulator.module.FS.stat('/mobile'));
});
