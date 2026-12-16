// SPDX-License-Identifier: GPL-3.0-or-later
import {memoryProfile} from './n64-memory.js';
import {cpuBackend,runtimeWithCPU} from './n64-cpu.js';
import {fitGameCanvas} from './screen.js';
import {N64Diagnostics} from './n64-diagnostics.js';
import {N64Checkpoints} from './n64-checkpoints.js';
import {logMetadata} from './n64-log-data.js';
import {CheckpointStore} from './n64-checkpoint-store.js';
import {inflateState} from './n64-repro.js';
import {RECOVERY_DEFAULTS} from './n64-recovery.js';
const bounded=(promise,ms)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('N64 Runtimeの復元・起動がタイムアウトしました。')),ms);Promise.resolve(promise).then(resolve,reject).finally(()=>clearTimeout(timer));});
export class N64Emulator {
  constructor(surface,onError) {
    this.surface=surface;this.onError=onError;this.platform='n64';this.ready=false;this.running=false;this.selectedPlayer=0;this.slotCount=1;
    this.resizeObserver=new ResizeObserver(()=>this.fitDisplay());this.resizeObserver.observe(surface);
  }
  async prepareAudio(volume) {
    if(this.closing||this.closeError)throw new Error(this.closeError?'N64の終了処理に失敗しました。ページを再読み込みしてください。':'N64の終了処理中です。完了後にSTARTしてください。');
    if(!this.audio || this.audio.state==='closed'){
      this.audio=new AudioContext({latencyHint:'interactive'});this.gain=this.audio.createGain();this.gain.connect(this.audio.destination);
      const context=this.audio;
      this.audio.onstatechange=()=>{if(this.audio===context && this.running && context.state!=='running'){this.pause('audio-interrupted');this.onError(new Error('N64の音声出力が中断されました。タップして再開してください。'));}};
    }
    this.volume=volume;this.gain.gain.value=volume;
    await this.audio.resume();
    if(this.audio.state!=='running')throw new Error('音声を有効にするため、もう一度STARTを押してください。');
  }
  async load(rom,save,transfer=[],mempak=null,{continuation=false}={}) {
    await this.waitForClose();
    const restartOf=this.log?.id||null,disposed=this.destroyRuntime('runtime-replaced',{preserveSession:continuation}),runtimeToken=this.runtimeToken;
    const assertRuntime=()=>{if(this.runtimeToken!==runtimeToken)throw Error('古いN64 Runtimeの応答を破棄しました。');};
    await disposed;assertRuntime();
    if(!continuation){this.recovery?.stop();this.activeRecoveryEnabled=this.rollbackEnabled===true;this.checkpointConfig=this.recovery?.config||RECOVERY_DEFAULTS;}
    this.faulted=false;
    this.activeMemoryProfile=memoryProfile((continuation?this.activeMemoryProfile:this.memoryProfile)||'A').id;
    this.activeCPUBackend=cpuBackend((continuation?this.activeCPUBackend:this.cpuBackend)||'cached_interpreter').id;
    const selectedCPU=this.activeCPUBackend;
    let buildError=null;
    if(this.runtimeBuildForProfile)this.runtimeBuild=this.runtimeBuildForProfile(this.activeMemoryProfile).then(build=>runtimeWithCPU(build,selectedCPU)).catch(error=>{buildError=error;return {unavailable:error.message};});
    this.inputLog=new Map();if(!continuation)this.lastSessionID=null;
    if(!continuation&&this.diagnosticsEnabled!==false){
      try{this.log=new N64Diagnostics({metadata:{...this.logContext,restartOf},snapshot:()=>this.api?.diagnostics?.()||{loaded:false},state:()=>({running:this.running,ready:this.ready}),onStatus:(text,error)=>this.onLogStatus?.(text,error)});this.lastLogID=this.log.id;const log=this.log;this.runtimeBuild?.then(build=>log.record('runtime-build',build)).catch(error=>log.record('runtime-build-error',error));}catch(error){this.onLogStatus?.('診断ログを開始できません: '+error.message,true);}
    }
    const frame=document.createElement('iframe');frame.className='n64-runtime';frame.title='N64画面';frame.width='640';frame.height='480';frame.allow='autoplay';const frameURL=new URL('./n64-frame.html',import.meta.url),parameters=new URLSearchParams();if(this.activeMemoryProfile!=='A')parameters.set('memory',this.activeMemoryProfile);if(selectedCPU!=='cached_interpreter')parameters.set('cpu',selectedCPU);frameURL.hash=parameters.toString();frame.src=frameURL.href;
    this.canvas=frame;this.surface.prepend(frame);
    try {
      await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('N64 Runtimeの読み込みがタイムアウトしました。')),45000);frame.onload=()=>{clearTimeout(timeout);frame.contentWindow.n64Runtime?resolve():reject(new Error('N64 Runtimeを読み込めません。'));};frame.onerror=()=>{clearTimeout(timeout);reject(new Error('N64 Runtimeの通信に失敗しました。'));};});
      assertRuntime();this.api=frame.contentWindow.n64Runtime;
      this.api.display(this.display||'pixelated');
      await this.runtimeBuild;assertRuntime();if(buildError)throw buildError;
      const recorder=this.log;
      if(!continuation)this.lastSessionID=recorder?.id||((this.checkpointsEnabled||this.activeRecoveryEnabled)?new Date().toISOString()+'-'+crypto.randomUUID().slice(0,8):null);
      if(!continuation&&(this.checkpointsEnabled||this.activeRecoveryEnabled)){this.checkpoints=new N64Checkpoints({session:this.lastSessionID,interval:this.checkpointConfig.checkpointIntervalVI,limit:this.checkpointConfig.checkpointLimit,freezeOnTLB:!this.activeRecoveryEnabled,canCapture:api=>!this.activeRecoveryEnabled||(this.running&&!this.faulted&&!this.recovery?.watch?.graphicsPending&&!!this.recovery?.canCapture(api.progress())),metadata:logMetadata({...this.logContext,runtime:await this.runtimeBuild}),log:recorder,status:(text,error)=>this.onLogStatus?.(text,error)});}
      const checkpoints=this.checkpoints,api=this.api;api.checkpointSaveCount=1+transfer.filter(Boolean).length;
      await bounded(this.api.load({rom,save,transfer,mempak,clock:this.clock,context:this.audio,gain:this.gain,videoProbeEnabled:!!recorder||!!checkpoints,checkpointFrame:frame=>checkpoints?.capture(api,frame,this.clock),diagnostic:(kind,data)=>recorder?.record('runtime:'+kind,data),error:error=>{if(this.api===api)this.runtimeFault(error);}}),45000);assertRuntime();
      this.loaded={rom,transfer};this.slotCount=1+transfer.filter(Boolean).length;this.ready=true;this.fitDisplay();this.onStateChange?.();
    } catch(error){if(this.runtimeToken===runtimeToken){this.log?.record('load-error',error);await this.destroyRuntime('load-error',{preserveSession:continuation});}throw error;}
  }
  input(player,id,value){
    if(!this.ready||this.faulted)return;this.api.input(player,id,value);
    this.checkpoints?.input(player,id,value,this.api.frame());
    const key=player+':'+id,old=this.inputLog?.get(key),now=performance.now();
    if(!old||old.value!==value){if(id<16||!old||now-old.at>=100){this.inputLog?.set(key,{value,at:now});this.log?.record('input',{player,id,value});}}
  }
  setDisplay(mode){this.display=mode;this.api?.display(mode);}
  status(){return this.api?.status();}
  save(index=0){if(!this.ready||this.faulted||this.recovery?.holdsSAV)throw new Error('N64の実行が開始されていません。復旧・SAV同期保留中は保存できません。');return this.api.save(index);}
  mempak(){if(!this.ready||this.faulted||this.recovery?.holdsSAV)throw Error('N64の復旧・SAV同期保留中です。');return this.api.mempak();}
  async screenshot(){if(!this.ready)throw new Error('N64の画面がありません。');return this.api.screenshot();}
  async reset(){
    this.log?.record('reset-requested',{});
    const {rom,transfer}=this.loaded,saves=Array.from({length:this.slotCount},(_,index)=>this.save(index)),mempak=this.mempak();let index=1;
    const attached=transfer.map(entry=>entry?{...entry,save:saves[index++]}:null);
    await this.load(rom,saves[0],attached,mempak);
  }
  runtimeFault(source){const error=new Error(source?.message||String(source));error.name=source?.name||'Error';error.stack=source?.stack||error.stack;this.faulted=true;this.pause('runtime-error');if(!this.recovery?.fault(error,source?.recoveryKind||'runtime-exception'))this.onError(error);}
  async checkpointList(){const store=new CheckpointStore();try{return await store.list(this.checkpoints.session);}finally{store.db?.close();}}
  async restartCheckpoint({frameKey=null,keepFrozen=false,assertCurrent=()=>{}}={}){
    if(this.retrying)throw new Error('ステートから再走中です。');
    if(!this.checkpoints||!this.loaded)throw new Error('保存済みステートがありません。起動前にステート記録をONにしてください。');
    this.retrying=true;const loaded=this.loaded,checkpoints=this.checkpoints;
    this.pause('checkpoint-retry');
    try{
      await checkpoints.flush();
      const store=new CheckpointStore();
      let entry;
      try{const latest=frameKey===null?(await store.list(checkpoints.session))[0]:{frame:frameKey};if(latest)entry=await store.read(checkpoints.session,latest.frame);}finally{store.db?.close();}
      if(!entry)throw new Error('保存済みステートがありません。60fごとの保存を待ってから再試行してください。');
      const state=await inflateState(new Blob([entry.files['state.gz']]));
      const saves=Array.from({length:this.slotCount},(_,i)=>entry.files['save'+i+'.sav']);
      if(state.length<32||saves.some(s=>!s)||!entry.files['mempak.bin'])throw new Error('ステートの付随データが不足しています。');
      let i=1;const attached=loaded.transfer.map(t=>t?{...t,save:new Uint8Array(saves[i++])}:null);
      const detail={checkpoint:entry.frame,frame:entry.metadata.frame,generation:checkpoints.generation+1,memoryProfile:this.activeMemoryProfile,cpuBackend:this.activeCPUBackend};
      assertCurrent();checkpoints.freeze('checkpoint-retry');await checkpoints.flush();
      this.log?.sample({fullHistory:true});this.log?.record('checkpoint-retry-requested',detail);await this.log?.flush();
      await this.load(loaded.rom,new Uint8Array(saves[0]),attached,new Uint8Array(entry.files['mempak.bin']),{continuation:true});
      // A partially restored runtime must never supply batteries to the SAV journal.
      this.ready=false;assertCurrent();
      const expected=entry.metadata.status?.effectiveCoreOptions,current=this.api.status().effectiveCoreOptions;
      if(expected&&Object.entries(expected).some(([k,v])=>current?.[k]!==v))throw new Error('ステートとランタイムの設定が一致しません。');
      await this.api.importState(state);assertCurrent();
      // A fresh iframe clears held controls; record their releases on the new timeline.
      checkpoints.restart({active:!keepFrozen});this.log?.restartRuntime(checkpoints.generation);
      for(const held of entry.metadata.held||[])if(held.value){this.api.input(held.player,held.id,0);checkpoints.input(held.player,held.id,0,this.api.frame());}
      this.log?.record('checkpoint-retry-completed',{...detail,restoredFrontendFrame:this.api.frame(),stateLoaded:true,gameGraphicsVerified:false});await this.log?.flush();
      this.ready=true;this.onStateChange?.();return detail;
    }catch(error){this.loaded=loaded;this.pause('checkpoint-retry-failed');this.log?.record('checkpoint-retry-failed',error);await this.log?.flush();throw error;}
    finally{this.retrying=false;}
  }
  pause(reason='pause'){this.log?.record('pause',{reason,wasRunning:this.running});this.running=false;try{this.api?.pause();}catch(error){this.log?.record('pause-error',error);}if(this.gain)this.gain.gain.value=0;this.onStateChange?.();}
  resume(){if(this.faulted)throw Error('異常を検知したN64 Runtimeです。手動再走またはEXITを選んでください。');if(!this.ready||this.running)return;this.gain.gain.value=this.volume;this.api.resume();this.running=true;this.log?.record('resume',{});this.onStateChange?.();}
  fitDisplay(){if(this.canvas){fitGameCanvas(this.canvas);const frame=this.surface.parentElement.getBoundingClientRect(),display=this.canvas.getBoundingClientRect();this.surface.parentElement.style.setProperty('--n64-controls-top',`${display.bottom-frame.top+4}px`);this.onGeometry?.();}}
  waitForClose(){return this.closePromise||Promise.resolve();}
  destroyRuntime(reason='exit',{preserveSession=false}={}){
    this.runtimeToken=(this.runtimeToken||0)+1;this.pause(reason);
    const pending=[this.runtimeFinishing,this.checkpointFinishing,this.logFinishing];
    if(!preserveSession){
      const checkpoints=this.checkpoints;this.checkpoints=null;
      if(checkpoints){this.checkpointFinishing=checkpoints.end().catch(error=>this.onLogStatus?.(error.message,true));pending.push(this.checkpointFinishing);}
      const log=this.log;this.log=null;
      if(log){this.logFinishing=log.end(reason);pending.push(this.logFinishing);}
    }
    try{this.api?.close();}catch(error){this.onLogStatus?.('N64終了時のエラー: '+error.message,true);}
    this.api=null;
    if(this.canvas){this.canvas.onload=null;this.canvas.onerror=null;this.canvas.src='about:blank';this.canvas.remove();}
    this.canvas=null;this.loaded=null;this.ready=false;this.inputLog?.clear();
    this.runtimeFinishing=Promise.all(pending).then(()=>{});return this.runtimeFinishing;
  }
  close(){
    if(this.closePromise&&(this.closing||this.closeError))return this.closePromise;
    this.closing=true;this.onCloseStateChange?.();this.recovery?.stop();
    const audio=this.audio,gain=this.gain;if(audio)audio.onstatechange=null;
    const runtimeDone=this.destroyRuntime();this.audio=null;this.gain=null;
    try{gain?.disconnect();}catch{}
    const audioDone=Promise.resolve().then(()=>audio&&audio.state!=='closed'?audio.close():undefined);
    this.closePromise=Promise.allSettled([runtimeDone,audioDone]).then(results=>{
      const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
      // Yield after teardown; this is an opportunity for GC, not a forced collection.
      return new Promise(resolve=>setTimeout(resolve,0));
    }).catch(error=>{this.closeError=error;throw error;}).finally(()=>{this.closing=false;this.onCloseStateChange?.();});
    this.closePromise.catch(()=>{});return this.closePromise;
  }
}
