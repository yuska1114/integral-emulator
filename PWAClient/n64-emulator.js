// SPDX-License-Identifier: GPL-3.0-or-later
import {memoryProfile} from './n64-memory.js';
import {fitGameCanvas} from './screen.js';
import {N64Diagnostics} from './n64-diagnostics.js';
import {N64Checkpoints} from './n64-checkpoints.js';
import {logMetadata} from './n64-log-data.js';
export class N64Emulator {
  constructor(surface,onError) {
    this.surface=surface;this.onError=onError;this.platform='n64';this.ready=false;this.running=false;this.selectedPlayer=0;this.slotCount=1;
    this.resizeObserver=new ResizeObserver(()=>this.fitDisplay());this.resizeObserver.observe(surface);
  }
  async prepareAudio(volume) {
    if(!this.audio || this.audio.state==='closed'){
      this.audio=new AudioContext({latencyHint:'interactive'});this.gain=this.audio.createGain();this.gain.connect(this.audio.destination);
      this.audio.onstatechange=()=>{if(this.running && this.audio.state!=='running'){this.pause('audio-interrupted');this.onError(new Error('N64の音声出力が中断されました。タップして再開してください。'));}};
    }
    this.volume=volume;this.gain.gain.value=volume;
    await this.audio.resume();
    if(this.audio.state!=='running')throw new Error('音声を有効にするため、もう一度STARTを押してください。');
  }
  async load(rom,save,transfer=[],mempak=null) {
    const restartOf=this.log?.id||null;this.destroyRuntime('runtime-replaced');
    this.activeMemoryProfile=memoryProfile(this.memoryProfile||'A').id;
    let buildError=null;
    if(this.runtimeBuildForProfile)this.runtimeBuild=this.runtimeBuildForProfile(this.activeMemoryProfile).catch(error=>{buildError=error;return {unavailable:error.message};});
    this.inputLog=new Map();this.lastSessionID=null;
    if(this.diagnosticsEnabled!==false){
      try{this.log=new N64Diagnostics({metadata:{...this.logContext,restartOf},snapshot:()=>this.api?.diagnostics?.()||{loaded:false},state:()=>({running:this.running,ready:this.ready}),onStatus:(text,error)=>this.onLogStatus?.(text,error)});this.lastLogID=this.log.id;const log=this.log;this.runtimeBuild?.then(build=>log.record('runtime-build',build)).catch(error=>log.record('runtime-build-error',error));}catch(error){this.onLogStatus?.('診断ログを開始できません: '+error.message,true);}
    }
    const frame=document.createElement('iframe');frame.className='n64-runtime';frame.title='N64画面';frame.width='640';frame.height='480';frame.allow='autoplay';const frameURL=new URL('./n64-frame.html',import.meta.url);if(this.activeMemoryProfile!=='A')frameURL.hash='memory='+this.activeMemoryProfile;frame.src=frameURL.href;
    this.canvas=frame;this.surface.prepend(frame);
    try {
      await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('N64 Runtimeの読み込みがタイムアウトしました。')),45000);frame.onload=()=>{clearTimeout(timeout);frame.contentWindow.n64Runtime?resolve():reject(new Error('N64 Runtimeを読み込めません。'));};frame.onerror=()=>{clearTimeout(timeout);reject(new Error('N64 Runtimeの通信に失敗しました。'));};});
      this.api=frame.contentWindow.n64Runtime;
      this.api.display(this.display||'pixelated');
      await this.runtimeBuild;if(buildError)throw buildError;
      const recorder=this.log;
      this.lastSessionID=recorder?.id||(this.checkpointsEnabled?new Date().toISOString()+'-'+crypto.randomUUID().slice(0,8):null);
      if(this.checkpointsEnabled){this.checkpoints=new N64Checkpoints({session:this.lastSessionID,metadata:logMetadata({...this.logContext,runtime:await this.runtimeBuild}),log:recorder,status:(text,error)=>this.onLogStatus?.(text,error)});}
      const checkpoints=this.checkpoints,api=this.api;api.checkpointSaveCount=1+transfer.filter(Boolean).length;
      await this.api.load({rom,save,transfer,mempak,clock:this.clock,context:this.audio,gain:this.gain,videoProbeEnabled:!!recorder||!!checkpoints,checkpointFrame:frame=>checkpoints?.capture(api,frame,this.clock),diagnostic:(kind,data)=>recorder?.record('runtime:'+kind,data),error:error=>{this.pause('runtime-error');this.onError(new Error(error.message||String(error)));}});
      this.loaded={rom,transfer};this.slotCount=1+transfer.filter(Boolean).length;this.ready=true;this.fitDisplay();this.onStateChange?.();
    } catch(error){this.log?.record('load-error',error);this.destroyRuntime('load-error');throw error;}
  }
  input(player,id,value){
    if(!this.ready)return;this.api.input(player,id,value);
    this.checkpoints?.input(player,id,value,this.api.frame());
    const key=player+':'+id,old=this.inputLog?.get(key),now=performance.now();
    if(!old||old.value!==value){if(id<16||!old||now-old.at>=100){this.inputLog?.set(key,{value,at:now});this.log?.record('input',{player,id,value});}}
  }
  setDisplay(mode){this.display=mode;this.api?.display(mode);}
  status(){return this.api?.status();}
  save(index=0){if(!this.ready)throw new Error('N64の実行が開始されていません。');return this.api.save(index);}
  mempak(){return this.api.mempak();}
  async screenshot(){if(!this.ready)throw new Error('N64の画面がありません。');return this.api.screenshot();}
  async reset(){
    this.log?.record('reset-requested',{});
    const {rom,transfer}=this.loaded,saves=Array.from({length:this.slotCount},(_,index)=>this.save(index)),mempak=this.mempak();let index=1;
    const attached=transfer.map(entry=>entry?{...entry,save:saves[index++]}:null);
    await this.load(rom,saves[0],attached,mempak);
  }
  pause(reason='pause'){this.log?.record('pause',{reason,wasRunning:this.running});this.running=false;try{this.api?.pause();}catch(error){this.log?.record('pause-error',error);}if(this.gain)this.gain.gain.value=0;this.onStateChange?.();}
  resume(){if(!this.ready||this.running)return;this.gain.gain.value=this.volume;this.api.resume();this.running=true;this.log?.record('resume',{});this.onStateChange?.();}
  fitDisplay(){if(this.canvas){fitGameCanvas(this.canvas);const frame=this.surface.parentElement.getBoundingClientRect(),display=this.canvas.getBoundingClientRect();this.surface.parentElement.style.setProperty('--n64-controls-top',`${display.bottom-frame.top+4}px`);this.onGeometry?.();}}
  destroyRuntime(reason='exit'){this.pause(reason);const checkpoints=this.checkpoints;this.checkpoints=null;this.checkpointFinishing=checkpoints?.end().catch(error=>this.onLogStatus?.(error.message,true));const log=this.log;this.log=null;this.logFinishing=log?.end(reason);try{this.api?.close();}catch(error){this.onLogStatus?.('N64終了時のエラー: '+error.message,true);}this.api=null;this.canvas?.remove();this.canvas=null;this.loaded=null;this.ready=false;}
  close(){this.destroyRuntime();this.audio?.close().catch(()=>{});this.audio=null;}
}
