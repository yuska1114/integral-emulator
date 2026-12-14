// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {MEMORY_PROFILES,memoryProfile,runtimeURL} from '../n64-memory.js';
test('browser memory choices match the six native linker profiles',()=>{
 const native=JSON.parse(fs.readFileSync(new URL('../tools/n64/memory-profiles.json',import.meta.url)));assert.deepEqual(MEMORY_PROFILES,native);
 assert.deepEqual(MEMORY_PROFILES.slice(0,6).map(p=>[p.id,p.initialMemory/1048576,p.stackSize/1048576,p.allowMemoryGrowth]),[['A',512,128,1],['B',512,128,0],['C',512,64,1],['D',512,32,1],['E',768,128,1],['F',768,128,0]]);
});
test('memory profile resolution stays within the linked runtime inventory',()=>{
 assert.equal(memoryProfile().id,'A');assert.throws(()=>memoryProfile('../B'));assert.throws(()=>memoryProfile('G'));
 for(const id of 'ABCDEF')assert.ok(runtimeURL(id,'mupen64plus_next_libretro.wasm').pathname.endsWith('/runtime/n64/'+(id==='A'?'':`memory-${id}/`)+'mupen64plus_next_libretro.wasm'));
});
test('alternative runtimes are on-demand cache assets',()=>{
 const worker=fs.readFileSync(new URL('../service-worker.js',import.meta.url),'utf8'),assets=JSON.parse(worker.match(/const ASSETS = (\[.*?\]);/)[1]),optional=JSON.parse(worker.match(/const OPTIONAL_ASSETS = (\[.*?\]);/)[1]);
 assert.equal(optional.length,24);assert.ok(!assets.some(p=>p.includes('/memory-')));for(const id of 'BCDEF')assert.ok(optional.includes(`runtime/n64/memory-${id}/mupen64plus_next_libretro.wasm`));
});

test('Asyncify comparisons preserve E memory settings and use only the requested capacities',()=>{
 const e=memoryProfile('E');for(const kib of [32,128,512]){const p=memoryProfile('E-AS'+kib);for(const key of ['initialMemory','stackSize','allowMemoryGrowth'])assert.equal(p[key],e[key]);assert.equal(p.asyncifyStackSize,kib*1024);assert.equal(p.comparisonBase,'E');}
});
