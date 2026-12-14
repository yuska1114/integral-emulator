// SPDX-License-Identifier: GPL-3.0-or-later
// Separate linked runtimes: these are not mutable Emscripten Module overrides.
export const MEMORY_PROFILES=Object.freeze([
 ['A',512,128,1],['B',512,128,0],['C',512,64,1],['D',512,32,1],['E',768,128,1],['F',768,128,0],['E-AS32',768,128,1],['E-AS128',768,128,1],['E-AS512',768,128,1],
].map(([id,memory,stack,growth])=>Object.freeze({id,initialMemory:memory*1048576,stackSize:stack*1048576,allowMemoryGrowth:growth,base:id==='A'?'':id.startsWith('E-AS')?`asyncify-as${id.slice(4)}/`:`memory-${id}/`,...(id.startsWith('E-AS')?{asyncifyStackSize:Number(id.slice(4))*1024,comparisonBase:'E'}:{})})));
export function memoryProfile(id='A'){const profile=MEMORY_PROFILES.find(p=>p.id===id);if(!profile)throw Error('不正なN64メモリ設定です。');return profile;}
export function runtimeURL(id,name){return new URL('./runtime/n64/'+memoryProfile(id).base+name,import.meta.url);}
export function memoryLabel(p){if(p.asyncifyStackSize)return `${p.id}：Asyncify ${p.asyncifyStackSize/1024} KiB（E基準）`;return `${p.id}：${p.initialMemory/1048576} MiB / STACK ${p.stackSize/1048576} MiB / GROWTH ${p.allowMemoryGrowth}`;}
export async function runtimeBuild(id='A'){
 const expected=memoryProfile(id),response=await fetch(runtimeURL(id,'provenance.json'),{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('N64 Runtimeの識別情報を読み込めません。');
 const build=await response.json();
 if(Object.entries(expected).some(([k,v])=>build.memoryProfile?.[k]!==v)||(expected.asyncifyStackSize&&build.build.ASYNCIFY_STACK_SIZE!==expected.asyncifyStackSize)||build.build.INITIAL_MEMORY!==expected.initialMemory||build.build.STACK_SIZE!==expected.stackSize||build.build.ALLOW_MEMORY_GROWTH!==expected.allowMemoryGrowth)throw Error('N64メモリ設定とRuntimeが一致しません。アプリを更新してください。');
 return build;
}
