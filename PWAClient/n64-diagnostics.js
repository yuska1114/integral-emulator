// SPDX-License-Identifier: GPL-3.0-or-later
import {diagnosticValue,logMetadata} from './n64-log-data.js';
import {VideoProgressTracker} from './n64-video-probe.js';
import {CpuHistoryTracker} from './n64-cpu-probe.js';
export class N64Diagnostics {
  constructor({metadata,snapshot,state=()=>({}),onStatus=()=>{}}){
    this.id=new Date().toISOString().replaceAll(':','-')+'-'+crypto.randomUUID().slice(0,8);this.created=Date.now();
    this.snapshot=snapshot;this.state=state;this.onStatus=onStatus;this.pending=new Map();this.request=0;this.active=true;
    this.videoProgress=new VideoProgressTracker();
    this.cpuHistory=new CpuHistoryTracker();
    this.worker=new Worker(new URL('./n64-log-worker.js',import.meta.url),{type:'module'});
    this.worker.onmessage=({data:m})=>{
      if(m.type==='reply'){const p=this.pending.get(m.request);if(p){clearTimeout(p.timer);this.pending.delete(m.request);m.ok?p.resolve():p.reject(new Error(m.message));}}
      else if(m.type==='storage-error'){this.storageError=m.message;onStatus('端末へのログ保存に失敗: '+m.message,true);}
      else if(m.type==='saved'){this.lastSaved=m.updated;onStatus('診断ログを端末に保存中'+(m.truncatedEvents||m.droppedEvents?'（一部の記録を省略）':''));}
    };
    this.worker.onerror=e=>onStatus('診断ログWorkerのエラー: '+e.message,true);
    this.worker.postMessage({type:'start',session:{id:this.id,created:this.created,metadata:logMetadata(metadata)}});
    this.record('environment',{userAgent:navigator.userAgent,language:navigator.language,viewport:{width:innerWidth,height:innerHeight,scale:globalThis.visualViewport?.scale},screen:{width:screen.width,height:screen.height,pixelRatio:devicePixelRatio},standalone:matchMedia('(display-mode: standalone)').matches,secureContext:isSecureContext});
    this.listeners=[];
    for(const name of ['visibilitychange','pagehide','pageshow','blur','focus','online','offline']){
      const handler=()=>{this.record('lifecycle',{event:name,visibility:document.visibilityState,online:navigator.onLine});if(name==='pagehide'||name==='visibilitychange')this.flush().catch(()=>{});};
      const target=name==='visibilitychange'?document:window;target.addEventListener(name,handler);this.listeners.push([target,name,handler]);
    }
    this.pulse=setInterval(()=>{if(this.active)this.worker.postMessage({type:'pulse',state:{...state(),visibility:document.visibilityState}});},1000);
    this.sampling=setInterval(()=>this.sample(),5000);
  }
  restartRuntime(generation){this.runtimeGeneration=generation;this.videoProgress=new VideoProgressTracker();this.cpuHistory=new CpuHistoryTracker();this.firstFaultKey=null;this.lastFrames=undefined;this.lastFrameChange=performance.now();this.stalled=false;}
  record(kind,detail){if(this.active)this.worker.postMessage({type:'event',kind,detail:diagnosticValue(detail)});}
  sample({fullHistory=false}={}){try{
    const snapshot=this.snapshot(),now=performance.now(),running=this.state().running;
    const fault=snapshot?.cpu?.firstTlbFault,faultKey=fault?.captured?`${fault.ordinal}:${fault.complete}`:null;
    if(faultKey&&faultKey!==this.firstFaultKey){this.firstFaultKey=faultKey;this.record('first-tlb-fault',fault);this.flush().catch(()=>{});}
    this.record('snapshot',{runtimeGeneration:this.runtimeGeneration||0,...snapshot,cpu:this.cpuHistory.update(snapshot?.cpu,{fullHistory}),videoProgress:this.videoProgress.update(snapshot?.video,now,{running})});
    if(!running||snapshot?.frames!==this.lastFrames){this.lastFrameChange=now;this.stalled=false;}
    else if(now-(this.lastFrameChange||now)>10000&&!this.stalled){this.stalled=true;this.record('frame-progress-stalled',{frames:snapshot?.frames,note:'Frontend counter only; not proof of visible progress.'});}
    this.lastFrames=snapshot?.frames;
  }catch(error){this.record('snapshot-error',error);}}
  async mark(){this.record('freeze-marker',{note:'利用者による異常の記録。自動検知ではありません。記録はpause/resumeしません。'});this.sample({fullHistory:true});await this.flush();}
  call(type,extra={}){
    return new Promise((resolve,reject)=>{const request=++this.request,timer=setTimeout(()=>{this.pending.delete(request);reject(new Error('ログ保存の応答がありません。'));},5000);this.pending.set(request,{resolve,reject,timer});this.worker.postMessage({type,request,...extra});});
  }
  flush(){return this.active?this.call('flush'):this.finishing||Promise.resolve();}
  end(reason='exit'){
    if(!this.active)return this.finishing;
    this.record('session-ending',{reason});this.sample();this.active=false;clearInterval(this.pulse);clearInterval(this.sampling);
    for(const [target,name,handler] of this.listeners)target.removeEventListener(name,handler);
    this.finishing=this.call('finish',{reason}).catch(error=>this.onStatus(error.message,true)).finally(()=>{this.worker.terminate();for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(new Error('記録を終了しました。'));}this.pending.clear();});return this.finishing;
  }
}
