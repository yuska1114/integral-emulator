import test from 'node:test';
import assert from 'node:assert/strict';
import createGB from '../runtime/gb.js';
import {syntheticROM} from './fixture.js';

test('real GB WASM: speed, pauses, repeated starts and corrupt anchors preserve elapsed RTC',async()=>{
  const m=await createGB(),base=1800000000000000;
  let now=base;
  const rom=syntheticROM({rtc:true,cgb:true}),r=m._malloc(rom.length);
  m.HEAPU8.set(rom,r);
  assert.equal(m._integral_set_rtc_time(now),0);
  const size=m._integral_load(r,rom.length,48000),p=m._malloc(size);
  for(let frame=0;frame<120;frame++)m._integral_frame(0);
  assert.equal(m._integral_save(p,size),0);
  assert.equal(m.HEAPU8[p+8192],0,'emulated seconds cannot advance real RTC');
  for(let i=0;i<100;i++){
    now+=200000;assert.equal(m._integral_set_rtc_time(now),0);
    assert.equal(m._integral_save(p,size),0);
    m._integral_close();m._integral_set_rtc_time(now);m._integral_load(r,rom.length,48000);
    assert.equal(m._integral_restore(p,size),0);
  }
  now+=40000000;assert.equal(m._integral_set_rtc_time(now),0);
  assert.equal(m._integral_reset(),0);
  assert.equal(m._integral_save(p,size),0);
  assert.equal(m.HEAPU8[p+8192+4],1,'20s in repeated starts + 40s paused = 60s');
  assert.equal(m.HEAPU8[p+8192],0);
  const data=m.HEAPU8.slice(p,p+size);
  new DataView(data.buffer).setBigUint64(size-8,0xffffffffffffffffn,true);
  m.HEAPU8.set(data,p);assert.equal(m._integral_restore(p,size),-2);
  assert.notEqual(m._integral_save(p,size),0);
  assert.deepEqual(m.HEAPU8.slice(p,p+size),data,'invalid source bytes remain intact');
  m._integral_close();
  // A new authority belongs to a new run. Existing future SAV still cannot be repaired.
  assert.equal(m._integral_set_rtc_time(base-1000000),0);
  assert.equal(m._integral_load(r,rom.length,48000),size);
  assert.equal(m._integral_save(p,size),0);
  assert.equal(m._integral_set_rtc_time(base-2000000),-1,'a running core never accepts backwards UTC');
  m._integral_close();m._free(p);m._free(r);
});
