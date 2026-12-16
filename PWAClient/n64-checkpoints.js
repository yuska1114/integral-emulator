// SPDX-License-Identifier: GPL-3.0-or-later
export class N64Checkpoints {
 constructor({session,metadata,log,status=()=>{},interval=60,limit=10,freezeOnTLB=true,canCapture=()=>true}){
  Object.assign(this,{interval,limit,freezeOnTLB,canCapture});
  this.session=session;this.log=log;this.status=status;this.active=true;this.busy=false;this.inputs=[];this.inputSeq=0;this.held=new Map();this.pending=new Map();this.request=0;this.generation=0;this.frameOffset=0;this.lastKey=0;
  this.worker=new Worker(new URL('./n64-checkpoint-worker.js',import.meta.url),{type:'module'});
  this.worker.onmessage=({data:m})=>{if(m.type==='saved'){this.busy=false;log?.record('checkpoint-stored',m);status(`ステート保存: ${m.nativeFrame??m.frame}f`);}if(m.type==='error'){this.active=false;this.busy=false;log?.record('checkpoint-error',m);status('ステート記録停止: '+m.message,true);}if(m.type==='flushed'){this.pending.get(m.request)?.();this.pending.delete(m.request);}};
  this.worker.postMessage({type:'start',run:{id:session,metadata,created:Date.now(),interval,limit}});
  this.worker.onerror=e=>{this.active=false;this.busy=false;status('ステート記録停止: '+e.message,true);};
 }
 input(player,id,value,frame){const key=player+':'+id;if(this.held.get(key)?.value===value)return;const event={player,id,value,frame,seq:++this.inputSeq,generation:this.generation};this.held.set(key,event);this.inputs.push(event);if(this.inputs.length>20000)this.inputs.shift();}
 capture(api,frame,clock){
  if(!this.active||!this.canCapture(api)||frame%this.interval)return;if(this.freezeOnTLB&&api.diagnostics().cpu.firstTlbFault?.captured){this.log?.sample();this.freeze('first-tlb-fault');return;}
  if(this.busy){this.log?.record('checkpoint-skipped',{frame,reason:'compression/storage busy'});return;}
  this.busy=true;const start=performance.now();
  try{const before=api.status().frames,state=api.exportState(),batteries=Array.from({length:api.checkpointSaveCount||1},(_,i)=>api.save(i)),mempak=api.mempak(),after=api.status().frames;
   const metadata={generation:this.generation,frame,frontendFrame:after,frameBefore:before,serializationMs:performance.now()-start,rawBytes:state.length,clockUS:clock(),inputSeq:this.inputSeq,held:[...this.held.values()],inputs:this.inputs.slice(),status:api.status()};
   const key=this.frameOffset+frame;this.lastKey=key;
   this.worker.postMessage({type:'capture',retentionLimit:this.limit,session:this.session,frame:key,created:Date.now(),state,batteries,mempak,metadata},[state.buffer,...batteries.map(x=>x.buffer),mempak.buffer]);this.log?.record('checkpoint-captured',{frame,generation:this.generation,storageKey:key,serializationMs:metadata.serializationMs,rawBytes:metadata.rawBytes,frameBefore:before,frameAfter:after});
  }catch(error){this.active=false;this.busy=false;this.log?.record('checkpoint-error',error);this.status('ステート記録停止: '+error.message,true);}
 }
 freeze(reason){if(!this.active)return;this.active=false;this.worker.postMessage({type:'freeze',session:this.session,detail:{reason,generation:this.generation,inputs:this.inputs.slice(),inputSeq:this.inputSeq,frozenAt:Date.now()}});this.log?.record('checkpoints-frozen',{reason});this.status('ステート履歴を固定しました。');}
 resumeRecording(){this.active=true;this.worker.postMessage({type:'continue',session:this.session});}
 restart({active=true}={}){this.generation++;this.frameOffset=this.lastKey+1;this.inputs=[];this.held.clear();this.active=active;this.worker.postMessage({type:'restart',session:this.session,generation:this.generation,frozen:!active});}
 flush(){return new Promise((resolve,reject)=>{const id=++this.request,t=setTimeout(()=>{this.pending.delete(id);reject(Error('ステート保存応答なし'));},10000);this.pending.set(id,()=>{clearTimeout(t);resolve();});this.worker.postMessage({type:'flush',request:id});});}
 async end(){this.freeze('exit');try{await this.flush();}finally{this.worker.terminate();}}
}
