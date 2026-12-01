// SPDX-License-Identifier: GPL-3.0-or-later
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {HostCore} from '../../PWAClient/host-core.js';
import {hostInput} from '../../PWAClient/tests/host-fixture.js';
const out=path.resolve(process.argv[2]??'dist/gb-room-pwa/phase2-stage1');fs.mkdirSync(out,{recursive:true});
const probe=path.join(out,'host-core-native'),results=[];
for(const [name,options,frames] of [['dmg',{},180],['cgb',{cgb:true},180],['rtc',{cgb:true,rtc:true},180],['rtc-halted',{rtc:true,halted:true,overflow:true},180],['ir',{cgb:true,ir:true},180],['sgb',{sgb:true},420]]){
  const input=hostInput(options),files=[...input.roms,...input.saves].map((bytes,i)=>{const file=path.join(out,`${name}-${i<2?'rom':'sav'}-${i%2}`);fs.writeFileSync(file,bytes);return file;});
  try{
    const nativeRun=spawnSync(probe,[...files,String(input.rtcTargetUnix),String(frames),String(Number(input.sgbDisabled))],{encoding:'utf8',env:{...process.env,INTEGRAL_EMULATOR_GB_RUNTIME_SGB2_BOOT_ROM:path.resolve('runtimes/gb/assets/bootroms/sgb2_boot.bin')}});
    assert.equal(nativeRun.status,0,nativeRun.stderr||nativeRun.stdout);const native=JSON.parse(nativeRun.stdout);
    const core=await HostCore.create();core.start(input);
    for(let frame=0;frame<frames;frame++)core.step(frame%7===0?16:0,frame%11===0?32:0);
    const {report:wasm}=core.finish();
    const fields=Object.keys(native),different=fields.filter(k=>JSON.stringify(native[k])!==JSON.stringify(wasm[k]));
    const behavior=['frame','saveSizes','saveHashes','inputHash','serialHash','irHash','audioHashes','pixelHashes','serialEvents','irEvents','models','rtc'];
    for(const key of behavior)assert.deepEqual(wasm[key],native[key],`${name}: ${key}`);
    assert.ok(wasm.serialEvents>=8,`${name}: actual cable byte exchange`);
    if(options.ir)assert.ok(wasm.irEvents>100,`${name}: actual IR transitions`);
    results.push({name,frames,behaviorMatched:true,allStateMatched:different.length===0,different,native,wasm});
    console.log(`${name}: behavioral parity; state differences: ${different.join(', ')||'none'}`);
  }finally{for(const file of files)fs.rmSync(file,{force:true});}
}
fs.writeFileSync(path.join(out,'parity.json'),JSON.stringify({results},null,2)+'\n');
