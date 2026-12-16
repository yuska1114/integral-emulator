// SPDX-License-Identifier: GPL-3.0-or-later
// Isolated WASM lifetime, optional diagnostics and opt-in checkpoint capture.
import {memoryProfile,runtimeURL} from './n64-memory.js';
import {cpuBackend,verifyCPUBackend} from './n64-cpu.js';
const runtimeParameters=new URLSearchParams(location.hash.slice(1));
const selectedMemory=memoryProfile(runtimeParameters.get('memory')||'A'),selectedCPU=cpuBackend(runtimeParameters.get('cpu')||'cached_interpreter').id;
let initialMemoryBytes=null,closed=false;
import {cartridgeSave,transferBattery,transferSave} from './n64-save.js';
import {readVideoProbe} from './n64-video-probe.js';
import {readCpuProbe,readCpuHealth} from './n64-cpu-probe.js';
let M,original,transfers=[],audio,sources=new Set(),audioListeners=[],onError=()=>{},gl,record=()=>{},reportingFault=false,scheduledUntil=0,effectiveOptions=null,stateWaiter=null;
const canvas=document.querySelector('canvas'),nativeGet=HTMLCanvasElement.prototype.getContext;
const nativeAudioContext=window.AudioContext,nativeWebkitAudioContext=window.webkitAudioContext;
HTMLCanvasElement.prototype.getContext=function(kind,options){const result=nativeGet.call(this,kind,kind==='webgl2'?{...options,preserveDrawingBuffer:true}:options);if(kind==='webgl2')gl=result;return result;};
function diagnostic(kind,value){try{record(kind,{runtimeMs:performance.now(),...value});}catch{}}
const fault=(error,location={})=>{
  if(closed)return;
  diagnostic('exception',{name:error?.name||'Error',message:error?.message||String(error),stack:error?.stack||'',...location});
  if(!reportingFault){reportingFault=true;onError(Object.assign(error instanceof Error?error:new Error(String(error)),{recoveryKind:location.kind||'runtime-exception'}));}
};
window.addEventListener('error',event=>fault(event.error||event.message,{filename:event.filename,line:event.lineno,column:event.colno}));window.addEventListener('unhandledrejection',event=>fault(event.reason));
const originalConsole={warn:console.warn.bind(console),error:console.error.bind(console)};
for(const level of ['warn','error'])console[level]=(...args)=>{if(args[0]!=='[N64]')diagnostic('console',{level,message:args.map(value=>value?.stack||String(value)).join(' ').slice(0,24000)});originalConsole[level](...args);};
canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();fault(new Error('N64の描画コンテキストが失われました。'),{kind:'webgl-context-lost'});});
for(const type of ['contextmenu','selectstart','dragstart','gesturestart','gesturechange','gestureend','touchmove'])window.addEventListener(type,event=>{if(event.cancelable)event.preventDefault();},{passive:false});
for(const type of ['keydown','keyup'])window.addEventListener(type,event=>{event.preventDefault();event.stopImmediatePropagation();parent.document.querySelector('#n64-controls').dispatchEvent(new parent.KeyboardEvent(type,{code:event.code,repeat:event.repeat,bubbles:true}));},true);
function mkdir(path){if(!M.FS.analyzePath(path).exists)M.FS.mkdir(path);}
function readMemory(pointer,length){if(length&&!pointer)throw new Error('N64の保存領域を確認できません。');return M.HEAPU8.slice(pointer,pointer+length);}
function clearAudio(){for(const source of sources){try{source.stop();source.disconnect();}catch{}}sources.clear();scheduledUntil=0;M?._integral_n64_clear_audio?.();}
window.n64Runtime={
  async load({rom,save,transfer=[],mempak=null,clock,context,gain,error,diagnostic:listener,videoProbeEnabled=false,checkpointFrame}){
    if(M)throw new Error('N64 Runtimeには新しいインスタンスが必要です。');
    // Emscripten's libc time() reads this isolated realm's Date.now(). Keep the
    // parent/browser clocks untouched and use the authenticated UTC provider.
    if(typeof clock!=='function')throw new Error('N64の時刻供給を確認できません。');
    clock();Date.now=()=>Math.floor(clock()/1000);
    onError=error;record=typeof listener==='function'?listener:()=>{};
    diagnostic('load',{cpuBackend:selectedCPU,saveBytes:save?.length||0,transferSlots:transfer.map(e=>e?{romBytes:e.rom?.length,saveBytes:e.save?.length}:null)});
    audio=context;original=new Uint8Array(save).slice();
    if(![0,512,2048,32768,65536,131072].includes(original.length))throw new Error('N64のSAVサイズに対応していません。');
    // The already-unlocked parent context avoids a second iPhone audio gesture.
    const proxy=new Proxy(audio,{get(target,key){
      if(key==='destination')return gain;
      if(key==='close')return ()=>Promise.resolve();
      if(key==='addEventListener')return (type,callback,...args)=>{audioListeners.push([type,callback]);target.addEventListener(type,callback,...args);};
      if(key==='removeEventListener')return (type,callback,...args)=>{audioListeners=audioListeners.filter(entry=>entry[0]!==type||entry[1]!==callback);target.removeEventListener(type,callback,...args);};
      if(key==='createBufferSource')return ()=>{const node=target.createBufferSource(),start=node.start.bind(node);node.start=(...args)=>{const when=args[0]||target.currentTime;scheduledUntil=Math.max(scheduledUntil,when+(node.buffer?.duration||0));return start(...args);};sources.add(node);node.addEventListener('ended',()=>sources.delete(node),{once:true});return node;};
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
    window.AudioContext=function(){return proxy;};window.webkitAudioContext=window.AudioContext;
    await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=runtimeURL(selectedMemory.id,'mupen64plus_next_libretro.js').href;script.onload=resolve;script.onerror=()=>reject(Error('N64 Runtimeを取得できません。ネットワーク接続を確認してください。'));document.head.append(script);});
    if(closed)throw Error('N64 Runtimeは終了しました。');
    M=await window.EJS_Runtime({noInitialRun:true,canvas,integralCheckpointFrame:frame=>checkpointFrame?.(frame),integralStateLoaded:ok=>{M._toggleMainLoop(0);clearAudio();stateWaiter?.(!!ok);},print:message=>diagnostic('stdout',{message:String(message).slice(0,2400)}),printErr:message=>{diagnostic('stderr',{message:String(message).slice(0,2400)});console.warn('[N64]',message);},callbacks:{},parent:document.body,getSavExt:()=>'.srm',locateFile:name=>runtimeURL(selectedMemory.id,name).href,onAbort:reason=>fault(new Error('N64 Runtime: '+reason+(String(reason).includes('OOM')?`（設定${selectedMemory.id}：初期${selectedMemory.initialMemory/1048576} MiB・拡張${selectedMemory.allowMemoryGrowth?'あり':'なし'}でメモリ不足。別の設定で再起動してください。）`:'')))});
    if(closed)throw Error('N64 Runtimeは終了しました。');
    initialMemoryBytes=M.HEAPU8.byteLength;
    if(initialMemoryBytes!==selectedMemory.initialMemory)throw Error('N64 Runtimeの初期メモリ容量が一致しません。');
    diagnostic('memory-initialized',{profile:selectedMemory,initialMemoryBytes});
    if(M._integral_n64_abi?.()!==1)throw new Error('N64 Runtimeのバージョンが一致しません。アプリを更新してください。');
    if(M._integral_n64_video_probe_abi?.()!==1)throw new Error('N64描画計測のバージョンが一致しません。アプリを更新してください。');
    M._integral_n64_video_probe_enable(videoProbeEnabled?1:0);
    if(M._integral_n64_cpu_probe_abi?.()!==1)throw new Error('N64 CPU計測のバージョンが一致しません。アプリを更新してください。');
    M._integral_n64_cpu_probe_enable(videoProbeEnabled?1:0);
    if(M._integral_n64_first_tlb_abi?.()!==1)throw new Error('N64例外計測のバージョンが一致しません。アプリを更新してください。');
    if(M._integral_n64_checkpoint_abi?.()!==1)throw new Error('N64ステート計測のバージョンが一致しません。アプリを更新してください。');
    for(const path of ['/roms','/saves','/system','/transfer'])mkdir(path);
    M.FS.writeFile('/roms/game.z64',new Uint8Array(rom));M.FS.writeFile('/saves/cartridge.sav',original);
    if(mempak){if(mempak.length!==131072)throw new Error('コントローラーパックのサイズが不正です。');M.FS.writeFile('/saves/mempak.bin',new Uint8Array(mempak));}
    const options={'mupen64plus-rdp-plugin':'gliden64','mupen64plus-rsp-plugin':'hle','mupen64plus-cpucore':selectedCPU,'mupen64plus-43screensize':'640x480','mupen64plus-EnableCopyColorFromRDRAM':'False','mupen64plus-alt-map':'True'};
    transfers=transfer.map((entry,id)=>{
      options['mupen64plus-pak'+(id+1)]=entry?'transfer':'memory';
      if(!entry)return null;
      const battery=transferBattery(new Uint8Array(entry.rom),new Uint8Array(entry.save));
      M.FS.writeFile(`/transfer/slot${id+1}.gb`,new Uint8Array(entry.rom));M.FS.writeFile(`/transfer/slot${id+1}.sav`,battery.ram);if(battery.rtc)M.FS.writeFile(`/transfer/slot${id+1}.rtc`,battery.rtc);
      return battery;
    });
    const config={video_driver:'gl',input_driver:'emulatorjs',audio_driver:'rwebaudio',audio_sync:false,video_vsync:true,video_threaded:false,pause_nonactive:false,config_save_on_exit:false,sort_savefiles_enable:false,sort_savefiles_by_content_enable:false,savefile_directory:'/saves',savestate_directory:'/states',system_directory:'/system',video_shader_enable:false,video_font_enable:false,core_options_path:'/core.cfg'};
    M.FS.writeFile('/retroarch.cfg',Object.entries(config).map(([k,v])=>`${k} = "${v}"`).join('\n'));
    M.FS.writeFile('/core.cfg',Object.entries(options).map(([k,v])=>`${k} = "${v}"`).join('\n'));
    M.callMain(['--config','/retroarch.cfg','/roms/game.z64']);
    const start=performance.now();
    while(M._get_current_frame_count()<2){if(performance.now()-start>30000)throw new Error('N64の起動が停止しました。');await new Promise(resolve=>setTimeout(resolve,30));}
    this.pause();
    const optionJSON=M._get_core_options_json?.();effectiveOptions=optionJSON?Object.fromEntries(JSON.parse(M.UTF8ToString(optionJSON)).options.map(option=>[option.key,option.current])):null;
    verifyCPUBackend(effectiveOptions,selectedCPU);
    diagnostic('ready',{...this.diagnostics(),effectiveOptions,renderer:gl?{version:gl.getParameter(gl.VERSION),renderer:gl.getParameter(gl.RENDERER),vendor:gl.getParameter(gl.VENDOR)}:null});
    if(!gl || !(gl instanceof WebGL2RenderingContext))throw new Error('WebGL2が必要です。');
    if(M._integral_n64_cart_size()>original.length)throw new Error('N64 SAVのサイズがカートリッジと一致しません。');
    transfers.forEach((battery,id)=>{if(battery&&(!M._integral_n64_tp_ready(id)||M._integral_n64_tp_size(id)!==battery.ramSize))throw new Error(`${id+1}PのTransfer Pakを読み込めませんでした。`);});
    return this.status();
  },
  status(){const options=M?._get_core_options_json?.();return {cpuBackend:selectedCPU,memoryProfile:selectedMemory,initialMemoryBytes,memoryBytes:M?.HEAPU8?.byteLength,frames:M?._get_current_frame_count(),webgl2:!!gl,attributes:gl?.getContextAttributes(),cartridgeType:M?._integral_n64_cart_type(),transfer:transfers.map((battery,id)=>battery?{ready:!!M._integral_n64_tp_ready(id),size:M._integral_n64_tp_size(id)}:null),effectiveCoreOptions:options?Object.fromEntries(JSON.parse(M.UTF8ToString(options)).options.map(option=>[option.key,option.current])):null};},
  progress(){let frames=null,sampleError=null;try{frames=M?._get_current_frame_count();}catch(error){sampleError={message:error.message};}return {frames,sampleError,video:readVideoProbe(M),cpu:readCpuHealth(M),webgl:{lost:gl?.isContextLost()}};},
  diagnostics(){
    let frames=null,sampleError=null;
    try{frames=M?._get_current_frame_count();}catch(error){sampleError={message:error.message,stack:error.stack};}
    const video=readVideoProbe(M),cpu=readCpuProbe(M);
    return {cpuBackend:selectedCPU,memoryProfile:selectedMemory,initialMemoryBytes,loaded:!!M,frames,frameSource:'frontend',sampleError,memoryBytes:M?.HEAPU8?.byteLength,video,cpu,
      webgl:{available:!!gl,lost:gl?.isContextLost(),width:canvas.width,height:canvas.height,attributes:gl?.getContextAttributes()},
      audio:audio?{state:audio.state,currentTime:audio.currentTime,sampleRate:audio.sampleRate,sources:sources.size,scheduledSeconds:Math.max(0,scheduledUntil-audio.currentTime)}:null,
      capabilities:{cpu:cpu.available,rsp:false,rdp:false,vi:false,nativeMemoryProbe:false,videoPipeline:video.available,cpuInterrupts:cpu.available}};
  },
  input(player,id,value){M?._simulate_input(player,id,value);},
  frame(){return M?._get_current_frame_count();},
  replayInputs(handler){M.integralReplayBeforeFrame=handler;M._integral_n64_replay_enable(handler?1:0);},
  exportState(){return M.EmulatorJSGetState();},
  async importState(bytes){
    if(stateWaiter)throw new Error('ステート読込中です。');
    if(bytes.length<32||bytes.length>32*1024*1024)throw new Error('ステートサイズが不正です。');
    this.pause();M.FS.writeFile('/replay.state',bytes);const path=M.stringToNewUTF8('/replay.state');
    const completion=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{stateWaiter=null;this.pause();reject(new Error('ステート読込タイムアウト'));},20000);stateWaiter=ok=>{clearTimeout(timer);stateWaiter=null;ok?resolve():reject(new Error('ステートの復元に失敗しました。'));};});
    try{try{M._load_state(path,0);}finally{M._free(path);}M._toggleMainLoop(1);await completion;}catch(error){stateWaiter?.(false);await completion.catch(()=>{});throw error;}
  },
  display(mode){canvas.style.imageRendering=mode==='pixelated'?'pixelated':'auto';},
  pause(){try{M?._toggleMainLoop(0);}finally{clearAudio();}},
  resume(){M._integral_n64_clear_audio();M._toggleMainLoop(1);},
  save(index=0){
    if(index===0){const length=M._integral_n64_cart_size();return cartridgeSave(original,M._integral_n64_cart_type(),readMemory(M._integral_n64_cart_ptr(),length));}
    const id=transfers.map((battery,i)=>battery?i:-1).filter(i=>i>=0)[index-1],battery=transfers[id];if(!battery)throw new Error('Transfer Pakの保存先がありません。');
    return transferSave(battery,readMemory(M._integral_n64_tp_ptr(id),battery.ramSize),battery.hasRTC?readMemory(M._integral_n64_tp_rtc(id),48):null);
  },
  mempak(){return readMemory(M._integral_n64_mempak_ptr(),131072);},
  screenshot(){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('N64の画像を取得できません。'))));},
  close(){
    if(closed)return;closed=true;
    try{this.pause();}finally{
      try{clearAudio();}catch{}
      for(const [type,callback] of audioListeners)audio?.removeEventListener(type,callback);audioListeners=[];
      try{gl?.getExtension('WEBGL_lose_context')?.loseContext();}catch{}
      diagnostic('closed',{audioListeners:0,sources:sources.size});record=()=>{};stateWaiter?.(false);stateWaiter=null;onError=()=>{};
      if(M){M.integralCheckpointFrame=null;M.integralStateLoaded=null;M.integralReplayBeforeFrame=null;}
      M=null;original=null;transfers=[];audio=null;gl=null;effectiveOptions=null;sources.clear();
      window.EJS_Runtime=null;window.AudioContext=nativeAudioContext;window.webkitAudioContext=nativeWebkitAudioContext;
      HTMLCanvasElement.prototype.getContext=nativeGet;canvas.width=0;canvas.height=0;Object.assign(console,originalConsole);
    }
  },
};
