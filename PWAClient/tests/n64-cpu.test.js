// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {CPU_BACKENDS,cpuBackend,verifyCPUBackend,runtimeWithCPU} from '../n64-cpu.js';
test('CPU comparisons are opt-in and reject unsupported backends',()=>{
 assert.equal(cpuBackend().id,'cached_interpreter');assert.equal(cpuBackend('pure_interpreter').id,'pure_interpreter');
 assert.deepEqual(CPU_BACKENDS.map(b=>b.id),['cached_interpreter','pure_interpreter']);
 for(const id of ['','dynarec','dynamic_recompiler','../pure_interpreter',null])assert.throws(()=>cpuBackend(id));
});
test('a fallback or missing core option cannot report pure interpreter success',()=>{
 assert.equal(verifyCPUBackend({'mupen64plus-cpucore':'pure_interpreter'},'pure_interpreter'),'pure_interpreter');
 assert.throws(()=>verifyCPUBackend({'mupen64plus-cpucore':'cached_interpreter'},'pure_interpreter'),/適用されていません/);
 assert.throws(()=>verifyCPUBackend(null,'pure_interpreter'),/適用されていません/);
});
test('runtime logs identify selected CPU while preserving binary and memory identity',()=>{
 const original={settings:{cpu:'cached_interpreter',renderer:'GLideN64'},memoryProfile:{id:'E-AS512'},files:{wasm:'same'},build:{STACK_SIZE:134217728}};
 const pure=runtimeWithCPU(original,'pure_interpreter');assert.equal(pure.cpuBackend,'pure_interpreter');assert.equal(pure.settings.cpu,'pure_interpreter');assert.equal(pure.settings.renderer,'GLideN64');
 assert.equal(pure.memoryProfile,original.memoryProfile);assert.equal(pure.files,original.files);assert.equal(pure.build,original.build);assert.equal(original.settings.cpu,'cached_interpreter');
});
