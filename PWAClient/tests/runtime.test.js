// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import createGB from "../runtime/gb.js";
import {syntheticROM} from "./fixture.js";

test("built WASM runs GB/GBC/SGB, handles PAL01, audio, input and MBC3 RTC battery round trips", async () => {
  const gb = await createGB();
  assert.equal(gb._integral_set_rtc_time(1800000000000000),0);
  for (const options of [{}, {cgb: true}, {cgb: true, rtc: true}, {sgb: true}, {sgb: true, cgb: true}]) {
    gb._integral_set_rtc_time(1800000000000000);
    const rom = syntheticROM(options);
    const pointer = gb._malloc(rom.length);
    gb.HEAPU8.set(rom, pointer);
    const size = gb._integral_load(pointer, rom.length, 48000);
    gb._free(pointer);
    assert.equal(size, options.rtc ? 8240 : 8192);
    assert.equal(gb._integral_model(), options.cgb ? 0x205 : options.sgb ? 0x101 : 2);
    assert.equal(gb._integral_width(), 160);
    assert.equal(gb._integral_height(), 144);
    const save = gb._malloc(size);
    assert.equal(gb._integral_save(save, size), 0);
    assert.ok(gb.HEAPU8.subarray(save, save + 8192).every(value => value === 255));
    if (options.sgb && !options.cgb) {
      assert.equal(gb._integral_booting(), 1);
      gb._integral_frame(0);
      assert.equal(gb._integral_sample_count(), 0);
      for (let frame = 0; frame < 400; frame++) gb._integral_frame(0);
      assert.equal(gb._integral_booting(), 0);
      const pixels = gb.HEAPU8.slice(gb._integral_pixels(), gb._integral_pixels() + 160 * 144 * 4);
      assert.ok(pixels.some((blue, index) => index % 4 === 2 && blue > pixels[index - 2] + 50 && blue > pixels[index - 1] + 50), "SGB PAL01 must colorize the game screen");
    }
    for (let frame = 0; frame < 10; frame++) {
      const elapsed = gb._integral_frame(frame < 5 ? 0 : 1 << 4);
      assert.ok(elapsed > 15 && elapsed < 19, elapsed);
      assert.ok(gb._integral_sample_count() > 700);
    }
    assert.equal(gb._integral_save(save, size), 0);
    const saved = gb.HEAPU8.slice(save, save + size);
    assert.notEqual(saved[0], 255);
    assert.equal(saved[1] & 1, 0); // A button reached the emulated JOYP register.
    assert.equal(gb._integral_restore(save, size - 1), -1);
    assert.equal(gb._integral_restore(save, size), 0);
    gb._free(save);
    gb._integral_close();
  }
});

test("SGB game-provided border switches output to 256x224 after real CHR_TRN and PCT_TRN packets", async () => {
  const gb = await createGB();
  assert.equal(gb._integral_set_rtc_time(1800000000000000),0);
  const rom = syntheticROM({sgb: true, border: true});
  const pointer = gb._malloc(rom.length);
  gb.HEAPU8.set(rom, pointer);
  assert.equal(gb._integral_load(pointer, rom.length, 48000), 8192);
  gb._free(pointer);
  assert.equal(gb._integral_width(), 160);
  for (let frame = 0; frame < 520; frame++) gb._integral_frame(0);
  assert.equal(gb._integral_width(), 256);
  assert.equal(gb._integral_height(), 224);
  const pixels = gb.HEAPU8.slice(gb._integral_pixels(), gb._integral_pixels() + 256 * 224 * 4);
  assert.ok(pixels.subarray(0, 256 * 4).some((value, index) => index % 4 !== 3 && value > 0));
  assert.ok(gb._integral_sample_count() > 700);
  gb._integral_close();
});

test("reset restarts GB/GBC/SGB cartridges while preserving battery RAM and RTC registers", async () => {
  const gb = await createGB();
  assert.equal(gb._integral_set_rtc_time(1800000000000000),0);
  assert.equal(gb._integral_reset(),-1);
  for (const options of [{},{cgb:true},{cgb:true,rtc:true},{sgb:true,border:true}]) {
    gb._integral_set_rtc_time(1800000000000000);
    const rom = syntheticROM({...options,resetMarker:true}), pointer = gb._malloc(rom.length);
    gb.HEAPU8.set(rom,pointer);
    const size = gb._integral_load(pointer,rom.length,48000);gb._free(pointer);
    const save = gb._malloc(size);
    for (let frame=0;frame<(options.sgb?520:10);frame++) gb._integral_frame(0);
    assert.equal(gb._integral_save(save,size),0);
    assert.equal(gb.HEAPU8[save+2],0,"cartridge startup marker must run once");
    gb.HEAPU8[save+17] = 0x6d;
    assert.equal(gb._integral_restore(save,size),0);
    const before = gb.HEAPU8.slice(save,save+size);
    assert.equal(gb._integral_reset(),0);
    assert.equal(gb._integral_sample_count(),0);
    assert.equal(gb._integral_width(),160);
    assert.equal(gb._integral_height(),144);
    assert.equal(gb._integral_booting(),options.sgb?1:0);
    assert.equal(gb._integral_save(save,size),0);
    // The final 8 RTC bytes are the serialization timestamp, not RTC registers.
    assert.deepEqual(gb.HEAPU8.slice(save,save+size-(options.rtc?8:0)),before.slice(0,size-(options.rtc?8:0)));
    let elapsed;
    for (let frame=0;frame<(options.sgb?520:10);frame++) {
      elapsed=gb._integral_frame(0);
      assert.ok(elapsed>0 && elapsed<100,String(elapsed));
    }
    assert.ok(elapsed>15 && elapsed<19,String(elapsed));
    assert.equal(gb._integral_booting(),0);
    assert.ok(gb._integral_sample_count()>700,"audio callback must continue after reset");
    assert.equal(gb._integral_save(save,size),0);
    assert.equal(gb.HEAPU8[save+2],1,"reset must actually restart cartridge code");
    assert.equal(gb.HEAPU8[save+17],0x6d,"existing battery data must survive gameplay after reset");
    if (options.sgb) assert.equal(gb._integral_width(),256,"SGB game border must return after reset");
    gb._free(save);gb._integral_close();
  }
});


test("2SLOT runs both clocks, exchanges real serial bytes and routes input independently of presentation", async () => {
  const gb=await createGB();gb._integral_set_rtc_time(1800000000000000);
  for (const mode of [{},{cgb:true},{sgb:true,border:true}]) {
    gb._integral_set_rtc_time(1800000000000000);
    const saves=[];
    for (let index=0;index<2;index++) {
      const rom=syntheticROM({...mode,resetMarker:true,link:{byte:index?0x3c:0xa5,internal:index===0,pattern:index?0x0f:0xf0}});
      const pointer=gb._malloc(rom.length);gb.HEAPU8.set(rom,pointer);
      const size=index?gb._integral_load_second(pointer,rom.length,48000):gb._integral_load(pointer,rom.length,48000);
      gb._free(pointer);assert.equal(size,8192);saves.push(gb._malloc(size));
    }
    for (let frame=0;frame<(mode.sgb?520:30);frame++) assert.ok(gb._integral_pair_frame(1<<4,0)>0);
    for (let index=0;index<2;index++) assert.equal(gb._integral_save_for(index,saves[index],8192),0);
    const a=gb.HEAPU8.slice(saves[0],saves[0]+8192),b=gb.HEAPU8.slice(saves[1],saves[1]+8192);
    assert.equal(a[3],0x3c);assert.equal(b[3],0xa5);assert.equal(a[4],1);assert.equal(b[4],1);
    assert.notEqual(a[0],255);assert.notEqual(b[0],255);assert.ok(Math.abs(a[0]-b[0])<=1);
    assert.equal(a[1]&1,0);assert.equal(b[1]&1,1);
    assert.ok(gb._integral_sample_count()>700);
    assert.equal(gb._integral_select(0),0);const pixelsA=gb.HEAPU8.slice(gb._integral_pixels(),gb._integral_pixels()+160*144*4);
    assert.equal(gb._integral_select(1),0);const pixelsB=gb.HEAPU8.slice(gb._integral_pixels(),gb._integral_pixels()+160*144*4);
    if (!mode.sgb) assert.notDeepEqual(pixelsA,pixelsB);
    else assert.equal(gb._integral_width(),256);
    for (let frame=0;frame<10;frame++) gb._integral_pair_frame(0,1<<4);
    for (let index=0;index<2;index++) gb._integral_save_for(index,saves[index],8192);
    assert.equal(gb.HEAPU8[saves[0]+1]&1,1);assert.equal(gb.HEAPU8[saves[1]+1]&1,0);
    assert.equal(gb._integral_reset(),0);
    for (let index=0;index<2;index++) {gb._integral_save_for(index,saves[index],8192);assert.equal(gb.HEAPU8[saves[index]+2],0);}
    for (let frame=0;frame<(mode.sgb?520:30);frame++) gb._integral_pair_frame(0,0);
    for (let index=0;index<2;index++) {gb._integral_save_for(index,saves[index],8192);assert.equal(gb.HEAPU8[saves[index]+2],1);gb._free(saves[index]);}
    gb._integral_close();assert.equal(gb._integral_select(1),-1);
  }
});

test('SGB policy and IR delay reach both real cores, survive RESET and preserve CGB priority',async()=>{
 const gb=await createGB();gb._integral_set_rtc_time(1800000000000000);
 function load(options,second=false){const rom=syntheticROM(options),p=gb._malloc(rom.length);gb.HEAPU8.set(rom,p);const size=(second?gb._integral_load_second:gb._integral_load)(p,rom.length,48000);gb._free(p);assert.equal(size,8192);}
 assert.equal(gb._integral_configure(0,64),0);load({sgb:true});assert.equal(gb._integral_model(),2);assert.equal(gb._integral_booting(),0);assert.equal(gb._integral_ir_off_delay(0),64);gb._integral_reset();assert.equal(gb._integral_ir_off_delay(0),64);
 assert.equal(gb._integral_configure(1,0),0);load({sgb:true});assert.equal(gb._integral_model(),0x101);assert.equal(gb._integral_ir_off_delay(0),0);
 assert.equal(gb._integral_configure(0,256),0);load({sgb:true,cgb:true,ir:true});load({cgb:true,ir:true},true);assert.equal(gb._integral_model(),0x205);assert.equal(gb._integral_ir_off_delay(0),256);assert.equal(gb._integral_ir_off_delay(1),256);
 for(const [a,b] of [[2,32],[0,257]])assert.equal(gb._integral_configure(a,b),-1);
 for(let i=0;i<10;i++)assert.ok(gb._integral_pair_frame(0,0)>0);gb._integral_reset();assert.equal(gb._integral_ir_off_delay(1),256);gb._integral_close();
});
