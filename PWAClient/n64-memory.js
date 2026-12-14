// SPDX-License-Identifier: GPL-3.0-or-later
// Separate linked runtimes: these are not mutable Emscripten Module overrides.
export const MEMORY_PROFILES=Object.freeze([
 ['A',512,128,1],['B',512,128,0],['C',512,64,1],['D',512,32,1],['E',768,128,1],['F',768,128,0],
].map(([id,memory,stack,growth])=>Object.freeze({id,initialMemory:memory*1048576,stackSize:stack*1048576,allowMemoryGrowth:growth,base:id==='A'?'':`memory-${id}/`})));
export function memoryProfile(id='A'){const profile=MEMORY_PROFILES.find(p=>p.id===id);if(!profile)throw Error('不正なN64メモリ設定です。');return profile;}
export function runtimeURL(id,name){return new URL('./runtime/n64/'+memoryProfile(id).base+name,import.meta.url);}
export function memoryLabel(p){return `${p.id}：${p.initialMemory/1048576} MiB / STACK ${p.stackSize/1048576} MiB / GROWTH ${p.allowMemoryGrowth}`;}
export async function runtimeBuild(id='A'){
 const expected=memoryProfile(id),response=await fetch(runtimeURL(id,'provenance.json'));if(!response.ok)throw Error('N64 Runtimeの識別情報を読み込めません。');
 const build=await response.json();
 if(Object.entries(expected).some(([k,v])=>build.memoryProfile?.[k]!==v)||build.build.INITIAL_MEMORY!==expected.initialMemory||build.build.STACK_SIZE!==expected.stackSize||build.build.ALLOW_MEMORY_GROWTH!==expected.allowMemoryGrowth)throw Error('N64メモリ設定とRuntimeが一致しません。アプリを更新してください。');
 return build;
}
