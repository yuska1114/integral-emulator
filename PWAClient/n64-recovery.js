// SPDX-License-Identifier: GPL-3.0-or-later
// iframe supervisor: it can act only while the browser main event loop responds.
export const RECOVERY_DEFAULTS=Object.freeze({checkpointIntervalVI:60,checkpointLimit:10,pollMS:1000,stallMS:10000,stableMS:30000,maxConsecutive:3,maxSession:10});
export function recoveryConfig(overrides={}){
 const c={...RECOVERY_DEFAULTS,...overrides};
 for(const [k,v] of Object.entries(c))if(!Number.isSafeInteger(v)||v<=0)throw Error('不正な自動復旧設定: '+k);
 // The existing native checkpoint hook reports completed multiples of 60 VI.
 if(c.checkpointIntervalVI%60||c.checkpointLimit>100||c.maxConsecutive>c.checkpointLimit)throw Error('不正なステート保存・復旧上限');
 return Object.freeze(c);
}
const completedChanged=(a,b)=>['glideDlistReturned','glideRdpReturned'].some(k=>Number.isFinite(a?.[k])&&Number.isFinite(b?.[k])&&a[k]!==b[k]);
const suppliedChanged=(a,b)=>['gfxTasks','dlistDispatch','rdpDispatch'].some(k=>Number.isFinite(a?.[k])&&Number.isFinite(b?.[k])&&a[k]!==b[k]);
const gameCompleted=v=>(v?.glideDlistReturned||0)+(v?.glideRdpReturned||0);
export class N64Recovery {
 constructor(emulator,{queue=fn=>Promise.resolve().then(fn),prepare=async()=>{},restored=()=>{},changed=()=>{},visible=()=>!document.hidden,now=()=>performance.now(),config={},timer=true}={}){
  Object.assign(this,{emulator,queue,prepare,restored,changed,visible,now});this.config=recoveryConfig(config);this.stop(false);
  if(timer)this.timer=setInterval(()=>this.tick(),this.config.pollMS);
 }
 get holdsSAV(){return this.blocked===true||!!this.health?.pending;}
 get busy(){return this.phase==='recovering';}
 start(enabled){this.stop(false);this.active=enabled===true;this.phase=this.active?'normal':'off';if(this.active)this.record('armed',{config:this.config,limitation:'iframe requires a responsive main thread'});this.notify();}
 stop(notify=true){this.epoch=(this.epoch||0)+1;this.active=false;this.blocked=false;this.phase='off';this.total=0;this.consecutive=0;this.candidates=null;this.cursor=0;this.handling=false;this.stable=0;this.lastTick=null;this.watch=null;this.health=null;this.verification=null;this.lastRestoredKey=null;this.failedCandidates=new Set();this.text='';if(notify)this.notify();}
 dispose(){this.stop();clearInterval(this.timer);}
 record(kind,detail){this.emulator.log?.record('recovery:'+kind,detail);}
 notify(text=this.text){this.text=text||'';this.changed({phase:this.phase,active:this.active,holdsSAV:this.holdsSAV,total:this.total,consecutive:this.consecutive,stableMS:this.stable,text:this.text});}
 halt(reason,error){
  this.epoch++;this.blocked=true;this.phase='stopped';this.emulator.pause('recovery-stopped');
  this.emulator.checkpoints?.freeze('recovery-stopped');this.record('stopped',{reason,message:error?.message,total:this.total,consecutive:this.consecutive});
  this.notify('自動復旧を停止しました。'+reason+' メニューから手動再走またはEXITを選んでください。');
 }
 fault(error,kind='runtime-exception'){
  if(!this.active)return false;
  if(this.phase==='stopped'||this.handling){this.record('additional-fault',{kind,message:error?.message});return true;}
  if(this.phase==='probation'&&this.lastRestoredKey!==null)this.failedCandidates.add(this.lastRestoredKey);
  this.blocked=true;this.phase='recovering';this.handling=true;this.emulator.faulted=true;this.emulator.pause('auto-recovery');
  this.emulator.checkpoints?.freeze('auto-recovery');this.record('detected',{kind,message:error?.message,stack:error?.stack});
  this.notify('異常を検知しました。保存済みステートから復旧します…');
  const epoch=this.epoch;
  this.task=Promise.resolve(this.queue(()=>this.recover(epoch))).catch(e=>{if(epoch===this.epoch)this.halt('復旧処理を継続できません。',e);}).finally(()=>{if(epoch===this.epoch)this.handling=false;});
  return true;
 }
 async recover(epoch){
  const e=this.emulator,assertCurrent=()=>{if(epoch!==this.epoch||!this.active)throw Error('復旧を中断しました。');};
  try{
   assertCurrent();if(!e.checkpoints||!e.loaded)throw Error('保存済みステートがありません。');
   await e.checkpoints.flush();assertCurrent();
   if(!this.candidates){this.candidates=(await e.checkpointList()).filter(c=>!this.failedCandidates.has(c.frame));this.cursor=0;}
   while(this.cursor<this.candidates.length&&this.consecutive<this.config.maxConsecutive&&this.total<this.config.maxSession){
    assertCurrent();
    // Failed authorization/clock refresh must stop without trying older states.
    await this.prepare();assertCurrent();
    const candidate=this.candidates[this.cursor++];if(this.failedCandidates.has(candidate.frame))continue;this.total++;this.consecutive++;
    const detail={checkpoint:candidate.frame,frame:candidate.metadata.frame,generation:candidate.metadata.generation||0,attempt:this.consecutive,total:this.total};
    this.record('attempt',detail);this.notify(`復旧中：${detail.frame}fのステート（${this.consecutive}/${this.config.maxConsecutive}回）`);
    try{
     await e.restartCheckpoint({frameKey:candidate.frame,keepFrozen:true,assertCurrent});assertCurrent();
     this.phase='probation';this.stable=0;this.lastTick=null;this.watch=null;this.lastRestoredKey=candidate.frame;this.beginVerification();
     this.record('restored',{...detail,stateLoaded:true,gameGraphicsVerified:false});this.notify('ステート読込み完了。ゲーム描画の再開を確認しています（SAV同期保留）。');
     this.restored(detail);return;
    }catch(error){
     assertCurrent();this.phase='recovering';this.failedCandidates.add(candidate.frame);this.record('attempt-failed',{...detail,message:error.message});this.notify('復旧を確認できません。古いステートを試します…');
     e.pause('auto-restore-failed');
    }
   }
   this.halt(this.candidates.length?'復旧回数の上限、または保存履歴の末尾に達しました。':'保存済みステートがありません。');
  }catch(error){if(epoch===this.epoch)this.halt('復旧の準備に失敗しました。',error);}
 }
 manualBegin(){if(this.busy)throw Error('自動復旧中です。');this.epoch++;this.handling=false;this.blocked=true;this.phase='recovering';this.candidates=null;this.cursor=0;this.consecutive=0;this.failedCandidates.clear();this.notify('保存済みステートから再走しています…');}
 manualRestored(detail={}){this.phase='probation';this.stable=0;this.lastTick=null;this.watch=null;this.lastRestoredKey=detail.checkpoint??null;this.beginVerification();this.notify('ステート読込み完了。ゲーム描画の再開を確認しています（SAV同期保留）。');}
 sample(){const api=this.emulator.api;return api.progress?api.progress():api.diagnostics();}
 beginVerification(){
  const d=this.sample();this.health=null;
  this.verification={baseline:d.video?.enabled?{...d.video.counters}:null,elapsed:0,supplied:false,completed:false,presented:false,verified:false};
  this.record('graphics-verification-started',{baseline:this.verification.baseline,checkpoint:this.lastRestoredKey});
 }
 observe(d){
  const v=d?.video?.enabled?d.video.counters:null,c=d?.cpu,tlb=c?.available&&c.enabled?c.tlbExceptions:null;
  if(!v)return null;
  const old=this.health;
  if(!old){this.health={v:{...v},tlb,pending:tlb>0&&!gameCompleted(v)?{elapsed:0,tlb}:null};}
  else{
   const newFault=tlb!==null&&old.tlb!==null&&tlb!==old.tlb;
   if(newFault){const alreadyPending=!!old.pending,elapsed=completedChanged(v,old.v)?0:(old.pending?.elapsed||0);old.pending={elapsed,tlb};if(!alreadyPending){this.record('history-protected',{reason:'guest-tlb-awaiting-graphics',tlbExceptions:tlb,vi:c.viTicks,pc:c.pc,badVAddr:c.badVAddr,graphics:gameCompleted(v)});this.notify('CPU例外後のゲーム描画を確認中です。ステート履歴・SAV同期を保護しています。');}}
   else if(old.pending&&completedChanged(v,old.v)){
    this.record('history-protection-cleared',{reason:'game-graphics-resumed',tlbExceptions:tlb});old.pending=null;this.notify(this.phase==='normal'?'':this.text);
   }
   old.v={...v};if(tlb!==null)old.tlb=tlb;
  }
  return v;
 }
 canCapture(d){
  if(!this.active)return true;
  if(this.blocked||this.phase!=='normal'||d?.sampleError||d?.webgl?.lost)return false;
  const v=this.observe(d);
  return !!v&&!this.health.pending&&gameCompleted(v)>0;
 }

 tick(){
  if(!this.active||!['normal','probation'].includes(this.phase))return;
  const e=this.emulator,now=this.now();
  if(!e.running||!e.ready||!this.visible()){this.lastTick=null;this.watch=null;return;}
  try{
   const d=this.sample();
   if(d.sampleError){this.fault(new Error(d.sampleError.message),'runtime-probe-error');return;}
   if(d.webgl?.lost){this.fault(new Error('WebGL context lost'),'webgl-context-lost');return;}
   const p=this.watch,v=this.observe(d);
   if(!v){this.fault(new Error('描画の監視情報を取得できません。'),'graphics-probe-unavailable');return;}
   if(!p){this.watch={at:now,frames:d.frames,frameAt:now,presentAt:now,graphicsPending:false,v};this.lastTick=now;return;}
   const elapsed=now-this.lastTick;this.lastTick=now;
   // A suspended page/long task is not itself proof that the emulator froze.
   if(elapsed<0||elapsed>this.config.pollMS*3){this.watch=null;return;}
   const advanced=d.frames!==p.frames&&Number.isFinite(d.frames);
   if(advanced)p.frameAt=now;
   const presented=v&&p.v&&(v.frontendNewFrames!==p.v.frontendNewFrames||v.swapReturned!==p.v.swapReturned);
   if(presented){p.presentAt=now;p.graphicsPending=false;p.suspected=false;}
   if(!presented&&v&&p.v&&(v.gfxTasks!==p.v.gfxTasks||v.dlistDispatch!==p.v.dlistDispatch||v.rdpDispatch!==p.v.rdpDispatch))p.graphicsPending=true;
   if(now-p.frameAt>=this.config.stallMS){this.fault(new Error('フレーム進行が停止しました。'),'frame-stalled');return;}
   if(v&&p.v&&now-p.presentAt>=this.config.stallMS){
    if(p.graphicsPending){this.fault(new Error('描画命令の供給に対して画面更新が停止しました。'),'graphics-stalled');return;}
    if(!p.suspected){p.suspected=true;this.record('graphics-idle',{frames:d.frames,note:'No expected graphics work; static scene is not an automatic rollback trigger.'});}
   }
   if(this.health?.pending){
    this.health.pending.elapsed+=elapsed;
    if(this.health.pending.elapsed>=this.config.stallMS){this.fault(new Error('CPU例外後にゲーム描画の供給が再開しません。'),'guest-graphics-stalled');return;}
   }
   if(this.phase==='probation'){
    const q=this.verification;
    if(!q){this.halt('描画再開の検証情報がありません。');return;}
    q.elapsed+=elapsed;
    if(v&&q.baseline){
     q.supplied ||= suppliedChanged(v,q.baseline);
     q.completed ||= completedChanged(v,q.baseline);
     q.presented ||= v.frontendNewFrames!==q.baseline.frontendNewFrames||v.swapReturned!==q.baseline.swapReturned;
    }
    if(!q.verified&&q.supplied&&q.completed&&q.presented){q.verified=true;this.record('graphics-verified',{checkpoint:this.lastRestoredKey,elapsedMS:q.elapsed,graphics:gameCompleted(v)});}
    if(!q.verified){
     if(q.elapsed>=this.config.stallMS){this.fault(new Error('ステート読込み後にゲーム描画の再開を確認できません。'),'restore-graphics-missing');return;}
     this.notify('ステート読込み完了。ゲーム描画の再開を確認しています（SAV同期保留）。');
    }
   }
   if(this.phase==='probation'&&this.verification?.verified&&advanced&&!p.graphicsPending&&!this.health?.pending){
    this.stable+=elapsed;
    if(this.stable>=this.config.stableMS){
     this.blocked=false;this.phase='normal';this.consecutive=0;this.candidates=null;this.cursor=0;this.failedCandidates.clear();this.lastRestoredKey=null;
     e.checkpoints?.resumeRecording();this.record('stable',{runningMS:this.stable,total:this.total,gameGraphicsVerified:true});this.notify('復旧を確認しました。通常のステート記録・SAV同期を再開しました。');
    }else this.notify(`動作確認中：残り${Math.ceil((this.config.stableMS-this.stable)/1000)}秒 · SAV同期保留`);
   }
   p.frames=d.frames;p.v=v;
  }catch(error){this.fault(error,'watchdog-error');}
 }
}
