// SPDX-License-Identifier: GPL-3.0-or-later
// Isolated WASM lifetime; no diagnostic polling, frame copies or telemetry.
import {cartridgeSave,transferBattery,transferSave} from './n64-save.js';
let M,original,transfers=[],audio,sources=new Set(),audioListeners=[],onError=()=>{},gl;
const canvas=document.querySelector('canvas'),nativeGet=HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext=function(kind,options){const result=nativeGet.call(this,kind,kind==='webgl2'?{...options,preserveDrawingBuffer:true}:options);if(kind==='webgl2')gl=result;return result;};
const fault=error=>onError(error instanceof Error?error:new Error(String(error)));
window.addEventListener('error',event=>fault(event.error||event.message));window.addEventListener('unhandledrejection',event=>fault(event.reason));
canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();fault(new Error('N64の描画コンテキストが失われました。EXITでSAVを保存してください。'));});
for(const type of ['contextmenu','selectstart','dragstart','gesturestart','gesturechange','gestureend','touchmove'])window.addEventListener(type,event=>{if(event.cancelable)event.preventDefault();},{passive:false});
for(const type of ['keydown','keyup'])window.addEventListener(type,event=>{event.preventDefault();event.stopImmediatePropagation();parent.document.querySelector('#n64-controls').dispatchEvent(new parent.KeyboardEvent(type,{code:event.code,repeat:event.repeat,bubbles:true}));},true);
function mkdir(path){if(!M.FS.analyzePath(path).exists)M.FS.mkdir(path);}
function readMemory(pointer,length){if(length&&!pointer)throw new Error('N64の保存領域を確認できません。');return M.HEAPU8.slice(pointer,pointer+length);}
function clearAudio(){for(const source of sources){try{source.stop();source.disconnect();}catch{}}sources.clear();M?._integral_n64_clear_audio?.();}
window.n64Runtime={
  async load({rom,save,transfer=[],mempak=null,clock,context,gain,error}){
    if(M)throw new Error('N64 Runtimeには新しいインスタンスが必要です。');
    // Emscripten's libc time() reads this isolated realm's Date.now(). Keep the
    // parent/browser clocks untouched and use the authenticated UTC provider.
    if(typeof clock!=='function')throw new Error('N64の時刻供給を確認できません。');
    clock();Date.now=()=>Math.floor(clock()/1000);
    onError=error;audio=context;original=new Uint8Array(save).slice();
    if(![0,512,2048,32768,65536,131072].includes(original.length))throw new Error('N64のSAVサイズに対応していません。');
    // The already-unlocked parent context avoids a second iPhone audio gesture.
    const proxy=new Proxy(audio,{get(target,key){
      if(key==='destination')return gain;
      if(key==='close')return ()=>Promise.resolve();
      if(key==='addEventListener')return (type,callback,...args)=>{audioListeners.push([type,callback]);target.addEventListener(type,callback,...args);};
      if(key==='removeEventListener')return (type,callback,...args)=>{audioListeners=audioListeners.filter(entry=>entry[0]!==type||entry[1]!==callback);target.removeEventListener(type,callback,...args);};
      if(key==='createBufferSource')return ()=>{const node=target.createBufferSource();sources.add(node);node.addEventListener('ended',()=>sources.delete(node),{once:true});return node;};
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
    window.AudioContext=function(){return proxy;};window.webkitAudioContext=window.AudioContext;
    M=await window.EJS_Runtime({noInitialRun:true,canvas,print:()=>{},printErr:message=>console.warn('[N64]',message),callbacks:{},parent:document.body,getSavExt:()=>'.srm',locateFile:name=>'runtime/n64/'+name,onAbort:reason=>fault(new Error('N64 Runtime: '+reason))});
    if(M._integral_n64_abi?.()!==1)throw new Error('N64 Runtimeのバージョンが一致しません。アプリを更新してください。');
    for(const path of ['/roms','/saves','/system','/transfer'])mkdir(path);
    M.FS.writeFile('/roms/game.z64',new Uint8Array(rom));M.FS.writeFile('/saves/cartridge.sav',original);
    if(mempak){if(mempak.length!==131072)throw new Error('コントローラーパックのサイズが不正です。');M.FS.writeFile('/saves/mempak.bin',new Uint8Array(mempak));}
    const options={'mupen64plus-rdp-plugin':'gliden64','mupen64plus-rsp-plugin':'hle','mupen64plus-cpucore':'cached_interpreter','mupen64plus-43screensize':'640x480','mupen64plus-EnableCopyColorFromRDRAM':'False','mupen64plus-alt-map':'True'};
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
    if(!gl || !(gl instanceof WebGL2RenderingContext))throw new Error('WebGL2が必要です。');
    if(M._integral_n64_cart_size()>original.length)throw new Error('N64 SAVのサイズがカートリッジと一致しません。');
    transfers.forEach((battery,id)=>{if(battery&&(!M._integral_n64_tp_ready(id)||M._integral_n64_tp_size(id)!==battery.ramSize))throw new Error(`${id+1}PのTransfer Pakを読み込めませんでした。`);});
    return this.status();
  },
  status(){const options=M?._get_core_options_json?.();return {frames:M?._get_current_frame_count(),webgl2:!!gl,attributes:gl?.getContextAttributes(),cartridgeType:M?._integral_n64_cart_type(),transfer:transfers.map((battery,id)=>battery?{ready:!!M._integral_n64_tp_ready(id),size:M._integral_n64_tp_size(id)}:null),effectiveCoreOptions:options?Object.fromEntries(JSON.parse(M.UTF8ToString(options)).options.map(option=>[option.key,option.current])):null};},
  input(player,id,value){M?._simulate_input(player,id,value);},
  display(mode){canvas.style.imageRendering=mode==='pixelated'?'pixelated':'auto';},
  pause(){M?._toggleMainLoop(0);clearAudio();},
  resume(){M._integral_n64_clear_audio();M._toggleMainLoop(1);},
  save(index=0){
    if(index===0){const length=M._integral_n64_cart_size();return cartridgeSave(original,M._integral_n64_cart_type(),readMemory(M._integral_n64_cart_ptr(),length));}
    const id=transfers.map((battery,i)=>battery?i:-1).filter(i=>i>=0)[index-1],battery=transfers[id];if(!battery)throw new Error('Transfer Pakの保存先がありません。');
    return transferSave(battery,readMemory(M._integral_n64_tp_ptr(id),battery.ramSize),battery.hasRTC?readMemory(M._integral_n64_tp_rtc(id),48):null);
  },
  mempak(){return readMemory(M._integral_n64_mempak_ptr(),131072);},
  screenshot(){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('N64の画像を取得できません。'))));},
  close(){this.pause();for(const [type,callback] of audioListeners)audio.removeEventListener(type,callback);audioListeners=[];onError=()=>{};},
};
