// SPDX-License-Identifier: GPL-3.0-or-later
// Both backends are compiled into each existing WASM. Select before callMain.
export const CPU_BACKENDS=Object.freeze([
 Object.freeze({id:'cached_interpreter',label:'Cached Interpreter（従来）'}),
 Object.freeze({id:'pure_interpreter',label:'Pure Interpreter（比較用）'}),
]);
export function cpuBackend(id='cached_interpreter'){
 const backend=CPU_BACKENDS.find(b=>b.id===id);if(!backend)throw Error('不正なN64 CPU設定です。');return backend;
}
export function verifyCPUBackend(options,id){
 const expected=cpuBackend(id).id;
 if(options?.['mupen64plus-cpucore']!==expected)throw Error('N64 CPU設定が適用されていません。アプリを更新して再起動してください。');
 return expected;
}
export function runtimeWithCPU(build,id){
 const cpu=cpuBackend(id).id;return {...build,settings:{...build.settings,cpu},cpuBackend:cpu};
}
