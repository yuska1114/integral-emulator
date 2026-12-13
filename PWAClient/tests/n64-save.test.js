// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cartridgeSave,transferBattery,transferSave} from '../n64-save.js';
import {inspectROM,digest,SaveJournal,orderSaveRecoveryRecords} from '../storage.js';

test('N64 metadata matches Desktop byte orders without changing the hash identity',async()=>{
  const canonical=new Uint8Array(4096);canonical.set([0x80,0x37,0x12,0x40]);canonical.set(new TextEncoder().encode('PWA N64 TEST'.padEnd(20,' ')),0x20);canonical[0x3e]=0x4a;
  for(const [xor,name] of [[0,'game.z64'],[1,'game.v64'],[3,'game.n64']]){
    const data=canonical.map((_,offset)=>canonical[offset^xor]);
    const rom=await inspectROM({name,size:data.length,arrayBuffer:async()=>data.buffer});
    assert.equal(rom.platform,'n64');assert.equal(rom.region,'JP');assert.equal(rom.rom_header_title,'PWA N64 TEST');assert.equal(rom.sha256,await digest(data));assert.deepEqual(rom.data,data);
  }
  const data=canonical.slice();data[0]=0;
  await assert.rejects(inspectROM({name:'bad.z64',size:data.length,arrayBuffer:async()=>data.buffer}),/バイト順/);
});
test('native EEPROM/SRAM/Flash replacement preserves the server battery tail and byte order',()=>{
  const server=Uint8Array.from({length:131072},(_,i)=>i%251);
  for(const [type,size] of [[0,512],[1,2048],[2,32768],[3,131072]]){
    const content=Uint8Array.from({length:size},(_,i)=>(i*7)&255),result=cartridgeSave(server,type,content);
    assert.deepEqual(result.subarray(0,size),content);assert.deepEqual(result.subarray(size),server.subarray(size));assert.notEqual(result,server);
  }
  assert.throws(()=>cartridgeSave(new Uint8Array(2048),3,new Uint8Array(131072)),/サイズ/);
  assert.deepEqual(cartridgeSave(server,5,new Uint8Array()),server);
});
test('Transfer Pak merges writable RAM and preserves an opaque non-RTC tail',()=>{
  const rom=new Uint8Array(32768);rom[0x147]=3;rom[0x149]=2;
  const source=new Uint8Array(8192+48).fill(0x6a),battery=transferBattery(rom,source),changed=new Uint8Array(8192).fill(0x51);
  const merged=transferSave(battery,changed,null);
  assert.deepEqual(merged.subarray(0,8192),changed);assert.deepEqual(merged.subarray(8192),source.subarray(8192));assert.deepEqual(source,new Uint8Array(8240).fill(0x6a));
  assert.throws(()=>transferBattery(rom,new Uint8Array(8000)),/SAVサイズ/);
  rom[0x147]=0x22;assert.throws(()=>transferBattery(rom,source),/形式/);
});
test('MBC3 RTC retains Desktop/SameBoy fields and rejects missing or invalid clocks without repair',()=>{
  const now=Date.UTC(2026,11,12,0,0,0),rom=new Uint8Array(32768);rom[0x147]=0x10;rom[0x149]=3;
  const save=new Uint8Array(32768+48).fill(0xff),rtc=new Uint8Array(48);rtc[0]=42;rtc[4]=7;rtc[8]=12;rtc[12]=255;rtc[16]=0xc1;rtc.set(rtc.subarray(0,20),20);new DataView(rtc.buffer).setBigUint64(40,BigInt(now/1000)-15n,true);save.set(rtc,32768);
  const battery=transferBattery(rom,save,now);assert.deepEqual(battery.rtc,rtc);assert.equal(battery.ramSize,32768);
  const merged=transferSave(battery,new Uint8Array(32768).fill(0x47),rtc);assert.deepEqual(merged.subarray(32768),rtc);
  assert.throws(()=>transferBattery(rom,save.subarray(0,32768),now),/RTCが不足/);
  const before=save.slice();
  for(const [offset,value] of [[0,60],[1,1],[12,0xff],[16,0x20],[20,60]]){
    const invalid=save.slice();invalid[32768+offset]=value;
    if(offset===12)invalid[32768+offset+1]=1;
    const untouched=invalid.slice();assert.throws(()=>transferBattery(rom,invalid,now),/RTCが不正/);assert.deepEqual(invalid,untouched);
  }
  const future=save.slice();new DataView(future.buffer).setBigUint64(32768+40,BigInt(now/1000)+1n,true);assert.throws(()=>transferBattery(rom,future,now),/RTCが不正/);
  assert.deepEqual(save,before);
  assert.deepEqual(save.subarray(32768),rtc);
});
test('N64 journal durably records its execution mode with all cartridge/GB save bindings',async()=>{
  let stored;const storage={putMany:async(store,records)=>{stored=structuredClone(records);}},journal=new SaveJournal(storage,'account');
  const entries=await Promise.all(['n64','tp1','tp4'].map(async id=>({slot:{save_id:id,filename:id,sha256:'rom-'+id},save:{revision:1,sha256:await digest(new Uint8Array([255]))},data:new Uint8Array([255])})));
  await journal.beginMany(entries,{game_session_id:'lock',fencing_token:1},{executionMode:'N64_RUNTIME_CLIENT'});
  assert.equal(stored.length,3);assert.ok(stored.every(record=>record.executionMode==='N64_RUNTIME_CLIENT'));assert.deepEqual(stored[0].groupSaveIDs,['n64','tp1','tp4']);
});
test('replacement N64 lease uses role order even when IndexedDB sorts GB save IDs first',()=>{
  const ids=['zzz-n64','aaa-gb1','bbb-gb2'];
  const records=ids.map(saveID=>({saveID,groupSaveIDs:ids,executionMode:'N64_RUNTIME_CLIENT'}));
  const shuffled=[records[1],records[2],records[0]];
  assert.deepEqual(orderSaveRecoveryRecords(shuffled).map(record=>record.saveID),ids);
  assert.throws(()=>orderSaveRecoveryRecords(shuffled.slice(0,2)),/組み合わせ/);
  assert.throws(()=>orderSaveRecoveryRecords([{saveID:'gb1'},{saveID:'gb2'}]),/組み合わせ/);
  assert.deepEqual(orderSaveRecoveryRecords([{saveID:'old-gb-single'}]),[{saveID:'old-gb-single'}]);
});
